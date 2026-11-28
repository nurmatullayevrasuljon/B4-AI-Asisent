// Telefon qidiruvi: brend, model, xotira va budjet bo'yicha.
// Faqat katalogdagi haqiqiy ma'lumotlar ishlatiladi; hech narsa o'ylab topilmaydi.

const { normalizeKey } = require("./catalog");

const AROUND_TOLERANCE = 0.2; // "atrofida" = budjetning 20%

// Mijoz yozishi mumkin bo'lgan brend variantlari -> katalogdagi brend kalitlari
const BRAND_ALIASES = [
  { words: ["iphone", "iphon", "ifon", "ayfon", "apple", "айфон"], primary: ["iphone"], family: ["iphone"] },
  { words: ["samsung", "samsun", "samsug", "galaxy", "самсунг"], primary: ["samsung"], family: ["samsung"] },
  { words: ["redmi", "редми"], primary: ["redmi"], family: ["redmi", "poco", "xiaomi", "mi"] },
  { words: ["poco", "поко"], primary: ["poco"], family: ["redmi", "poco", "xiaomi", "mi"] },
  { words: ["xiaomi", "mi", "сяоми", "ксиоми"], primary: ["xiaomi", "mi", "redmi", "poco"], family: ["redmi", "poco", "xiaomi", "mi"] },
  { words: ["honor", "хонор"], primary: ["honor"], family: ["honor"] },
];

function resolveBrands(brandText, knownBrandKeys = []) {
  const key = normalizeKey(brandText);
  if (!key) return null;

  for (const entry of BRAND_ALIASES) {
    if (entry.words.some((w) => normalizeKey(w) === key)) {
      return { primary: new Set(entry.primary), family: new Set(entry.family) };
    }
  }
  if (knownBrandKeys.includes(key)) {
    return { primary: new Set([key]), family: new Set([key]) };
  }
  return null; // brend tanilmadi  chaqiruvchi buni hisobga olishi kerak
}

// "Note 14 Pro", "NOT 14PRO", "note14pro" -> "not14pro"
function modelKey(text) {
  return String(text || "")
    .toLowerCase()
    .replace(/\+/g, "plus")
    .replace(/iphone|samsung|galaxy|redmi|xiaomi|poco|honor|apple/g, "")
    .replace(/\b\d+\s*\/\s*\d+\s*(gb|tb|гб)?/g, "") // "8/256GB"
    .replace(/\b\d{2,4}\s*(gb|tb|гб|тб)\b/g, "") // "128GB"
    .replace(/\b(5g|4g|lte|dual ?sim|dual|sim)\b/g, "")
    .replace(/note/g, "not")
    .replace(/[^a-z0-9]/g, "").replace(/^ip(?=\d)/, "");
}

// "256GB" -> {storage:256}, "256/8GB" -> {storage:256, ram:8}, "12/256GB" -> {storage:256, ram:12}
function parseMemory(text) {
  const raw = String(text || "").toLowerCase();
  const isTb = /tb/.test(raw);
  const nums = (raw.match(/\d+/g) || []).map(Number);
  if (!nums.length) return { storage: null, ram: null };
  const sorted = [...nums].sort((a, b) => b - a);
  const storage = isTb && nums.length === 1 ? nums[0] * 1024 : sorted[0];
  const ram = nums.length > 1 ? sorted[sorted.length - 1] : null;
  return { storage, ram };
}

// Telefon haqiqatan turgan do'konlardagi eng arzon narx
function bestOffer(phone) {
  const priced = phone.offers.filter((o) => o.price && o.currency === "UZS");
  if (!priced.length) return null;
  return priced.reduce((a, b) => (b.price < a.price ? b : a));
}

function budgetRange(budgetUzs, mode) {
  if (!budgetUzs) return null;
  if (mode === "max") return { min: 0, max: budgetUzs };
  return {
    min: Math.round(budgetUzs * (1 - AROUND_TOLERANCE)),
    max: Math.round(budgetUzs * (1 + AROUND_TOLERANCE)),
  };
}

function groupPhones(phones) {
  const groups = new Map();
  for (const p of phones) {
    const offer = bestOffer(p);
    if (!offer) continue;
    const mem = parseMemory(p.memory);
    const gKey = `${normalizeKey(p.brand)}|${modelKey(p.name)}|${mem.storage}|${mem.ram}`;
    if (!groups.has(gKey)) {
      groups.set(gKey, {
        brand: p.brand,
        name: p.name,
        memory: p.memory,
        count: 0,
        priceMin: Infinity,
        priceMax: 0,
        variants: [],
      });
    }
    const g = groups.get(gKey);
    g.count += 1;
    g.priceMin = Math.min(g.priceMin, offer.price);
    g.priceMax = Math.max(g.priceMax, offer.price);
    g.variants.push({
      color: p.color,
      battery: p.battery,
      region: p.region,
      price: offer.price,
      shop: offer.shop,
    });
  }
  return [...groups.values()];
}

function sortGroups(groups, { budgetUzs, cheapest }) {
  const dist = (g) => Math.abs(g.priceMin - budgetUzs);
  if (cheapest || !budgetUzs) return groups.sort((a, b) => a.priceMin - b.priceMin);
  return groups.sort((a, b) => dist(a) - dist(b) || a.priceMin - b.priceMin);
}

/**
 * query: { brandText, modelText, storageGb, budgetUzs, budgetMode: "around"|"max", cheapest, limit }
 * Natija:
 *   matches       so'rovga to'liq mos guruhlar
 *   overBudget    model bor, lekin narxi budjetdan tashqarida (narx yashirilmaydi)
 *   related       yaqin variantlar (masalan "15 Pro" o'rniga "15 Pro Max", boshqa xotira)
 *   alternatives  budjetga mos muqobillar
 *   brandUnknown  brend matni berilgan, lekin katalogda tanilmadi
 */
function searchPhones(phones, query = {}) {
  const limit = query.limit || 5;
  const inStock = phones.filter((p) => p.inStock && bestOffer(p));
  const knownBrands = [...new Set(inStock.map((p) => normalizeKey(p.brand)))];

  const brands = resolveBrands(query.brandText, knownBrands);
  const brandUnknown = !!query.brandText && !brands;

  const range = budgetRange(query.budgetUzs, query.budgetMode);
  const inRange = (p) => {
    if (!range) return true;
    const price = bestOffer(p).price;
    return price >= range.min && price <= range.max;
  };
  const sortOpts = { budgetUzs: query.budgetUzs, cheapest: query.cheapest };

  let pool = inStock;
  if (brands) pool = pool.filter((p) => brands.primary.has(normalizeKey(p.brand)));

  const result = { matches: [], overBudget: [], related: [], alternatives: [], brandUnknown };
  const qModel = modelKey(query.modelText);

  let candidates = pool;
  let related = [];
  if (qModel) {
    candidates = pool.filter((p) => modelKey(p.name) === qModel);
    related = pool.filter((p) => {
      const k = modelKey(p.name);
      return k !== qModel && k.startsWith(qModel);
    });
  }

  if (query.storageGb) {
    const sameStorage = (p) => parseMemory(p.memory).storage === query.storageGb;
    related = related.concat(candidates.filter((p) => !sameStorage(p)));
    candidates = candidates.filter(sameStorage);
  }

  const matched = candidates.filter(inRange);
  result.matches = sortGroups(groupPhones(matched), sortOpts).slice(0, limit);

  if (!result.matches.length) {
    if (qModel && range && candidates.length) {
      result.overBudget = sortGroups(groupPhones(candidates), sortOpts).slice(0, limit);
    }
    result.related = sortGroups(groupPhones(related), sortOpts).slice(0, limit);

    if (range) {
      const wide = brands ? inStock.filter((p) => brands.family.has(normalizeKey(p.brand))) : inStock;
      const exclude = new Set(candidates.map((p) => p.id));
      const alt = wide.filter((p) => !exclude.has(p.id) && inRange(p));
      result.alternatives = sortGroups(groupPhones(alt), sortOpts).slice(0, limit);
    }
  }

  return result;
}

// ---- Ranglar: oq / white / белый -> bitta kalit ----
const COLOR_RULES = [
  ["white", /(^|[^a-z])(oq|oqi|oqini|oqidan|oqqa|oqish|white|bel)([^a-z]|$)|белый|белая|белого/],
  ["black", /qora|black|chorn|chyorn|чёрн|черн|midnight|space ?gr/],
  ["blue", /kok|blue|синий|голуб|navy/],
  ["green", /yashil|green|зелен|зелён/],
  ["red", /qizil|(^|[^a-z])red([^a-z]|$)|красн/],
  ["purple", /binafsha|purple|violet|lavender|lilac|фиолет/],
  ["pink", /pushti|pink|розов/],
  ["gold", /oltin|gold|золот/],
  ["silver", /kumush|silver|серебр/],
  ["gray", /kulrang|gr[ae]y|серый|graphite/],
  ["titan", /titan/],
  ["yellow", /sariq|yellow|жёлт|желт/],
  ["orange", /orange|apelsin|оранж/],
];
const COLOR_UZ = { white: "oq", black: "qora", blue: "ko'k", green: "yashil", red: "qizil", purple: "binafsha", pink: "pushti", gold: "oltin", silver: "kumush", gray: "kulrang", titan: "titan", yellow: "sariq", orange: "to'q sariq" };

function colorKey(text) {
  const t = String(text || "").toLowerCase().replace(/[ʻʼ’‘`'´]/g, "").trim();
  if (!t) return "";
  for (const [key, rx] of COLOR_RULES) if (rx.test(t)) return key;
  return "";
}
const colorLabel = (key) => COLOR_UZ[key] || key;

// ---- Dollar asosidagi qidiruv (mijozga ko'rsatiladigan javoblar uchun) ----

// Telefon turgan do'konlardagi eng arzon narx, DOLLARDA. Kurs yo'q bo'lsa va narx so'mda bo'lsa -> null.
function unitPriceUsd(phone, rate) {
  let best = null;
  for (const o of phone.offers || []) {
    if (!(o.quantity > 0) || !(o.price > 0)) continue;
    let usd = null;
    const currency = String(o.currency || "").toUpperCase();
    if (currency === "USD") usd = o.price;
    else if (currency === "UZS" && rate > 0) usd = o.price / rate;
    if (usd !== null && (best === null || usd < best)) best = usd;
  }
  return best;
}

/**
 * Faqat so'ralgan modelning ANIQ mos variantlari. S21 so'ralsa, S21 FE/Ultra/Plus aralashmaydi
 * (ular faqat `related` ro'yxatida nom sifatida chiqadi, narxsiz).
 */
function searchModelUnits(phones, { brandText, modelText, storageGb, colorText = "", rate = null }) {
  const inStock = phones.filter((p) => p.inStock);
  const known = [...new Set(inStock.map((p) => normalizeKey(p.brand)))];
  const brands = resolveBrands(brandText, known);
  const brandUnknown = !!brandText && !brands;
  const pool = brands ? inStock.filter((p) => brands.primary.has(normalizeKey(p.brand))) : brandUnknown ? [] : inStock;
  const qModel = modelKey(modelText);

  const exact = qModel ? pool.filter((p) => modelKey(p.name) === qModel) : [];
  const related = [];
  if (qModel) {
    for (const p of pool) {
      const k = modelKey(p.name);
      if (k !== qModel && k.startsWith(qModel) && !related.includes(p.name.trim())) related.push(p.name.trim());
    }
  }
  const storages = [...new Set(exact.map((p) => parseMemory(p.memory).storage).filter(Boolean))].sort((a, b) => a - b);
  const byStorage = storageGb ? exact.filter((p) => parseMemory(p.memory).storage === storageGb) : exact;
  const wantColor = colorKey(colorText);
  const matched = wantColor ? byStorage.filter((p) => colorKey(p.color) === wantColor) : byStorage;
  const colors = [...new Set(byStorage.map((p) => colorKey(p.color)).filter(Boolean))].map(colorLabel);
  const colorMissing = !!wantColor && byStorage.length > 0 && matched.length === 0;
  const priced = matched.map((p) => ({ phone: p, usd: unitPriceUsd(p, rate) })).filter((x) => x.usd !== null);

  return { brandUnknown, pool, exact, matched, priced, related: related.slice(0, 4), storages, colors, colorMissing, wantColor, brandName: exact[0] ? exact[0].brand : "" };
}

/**
 * Kanal e'loni (parsePost natijasi) omborda bormi? Billz'dagi HAQIQIY qoldiq bo'yicha:
 *   available     aynan shu model + xotira (+ rang) omborda bor
 *   other_variant shu model bor, lekin boshqa rang yoki xotirada
 *   none          shu model omborda ko'rinmayapti (sotilgan bo'lishi mumkin)
 */
function batteryPercent(value) {
  const n = Number(String(value || "").replace(/[^\d.]/g, ""));
  return Number.isFinite(n) && n > 0 && n <= 100 ? Math.round(n) : null;
}

function searchPostUnits(phones, post) {
  const inStock = phones.filter((p) => p.inStock);
  const known = [...new Set(inStock.map((p) => normalizeKey(p.brand)))];
  const brands = resolveBrands(post.brand, known);
  const pool = brands ? inStock.filter((p) => brands.primary.has(normalizeKey(p.brand))) : [];
  const qModel = modelKey(post.model);
  const sameModel = qModel ? pool.filter((p) => modelKey(p.name) === qModel) : [];
  const wantColor = colorKey(post.color);
  const wantBattery = Number(post.batteryPercent) > 0 && Number(post.batteryPercent) <= 100 ? Number(post.batteryPercent) : null;
  const fits = (p) =>
    (!post.storageGb || parseMemory(p.memory).storage === post.storageGb) &&
    (!wantColor || colorKey(p.color) === wantColor) &&
    (!wantBattery || batteryPercent(p.battery) === wantBattery);
  const exact = sameModel.filter(fits);
  const status = exact.length ? "available" : sameModel.length ? "other_variant" : "none";
  const variants = [...new Set(sameModel.map((p) => [
    parseMemory(p.memory).storage ? parseMemory(p.memory).storage + "GB" : "",
    colorLabel(colorKey(p.color)),
    batteryPercent(p.battery) ? `${batteryPercent(p.battery)}%` : "",
  ].filter(Boolean).join(" ")).filter(Boolean))].slice(0, 5);
  return { status, exact, sameModel, variants };
}

module.exports = { searchPhones, searchModelUnits, searchPostUnits, colorKey, colorLabel, unitPriceUsd, parseMemory, modelKey, resolveBrands, bestOffer, groupPhones, batteryPercent };
