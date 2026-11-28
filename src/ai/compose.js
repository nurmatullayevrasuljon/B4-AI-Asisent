// Mijozga javob tuzish. Narx, mavjudlik va xususiyatlar FAQAT katalogdan olinadi va
// tayyor shablonlarga qo'yiladi: AI hech qachon son yozmaydi.
// Narx faqat aniq variant va ishonchli taklif bo'lsa ko'rsatiladi; so'm, qoldiq va IMEI mijozga chiqmaydi.

const { parseMemory, colorLabel, colorKey } = require("../billz/search");

const MIN_UNITS_FOR_RANGE = 2;

const stepFor = (usd) => (usd < 500 ? 10 : usd < 1500 ? 50 : 100);

function roundRangeUsd(minUsd, maxUsd) {
  const s = stepFor(maxUsd);
  return { min: Math.floor(minUsd / s) * s, max: Math.ceil(maxUsd / s) * s, step: s };
}

// Diapazon ko'rsatishga arziydimi: kamida 2 ta variant va narxlar bir-biridan yetarli farq qilsin
function buildRange(priced) {
  if (priced.length < MIN_UNITS_FOR_RANGE) return null;
  // Turli xotira/rang/batareya holatidagi qurilmalarni bitta narx diapazoniga qo'shmang.
  // Test yordamchilarida phone maydoni bo'lmasligi mumkin; production natijasida esa tekshiramiz.
  const withPhone = priced.filter((x) => x.phone);
  if (withPhone.length) {
    const signatures = new Set(withPhone.map(({ phone }) => {
      const memory = parseMemory(phone.memory).storage || "";
      const color = colorKey(phone.color || "");
      const battery = String(phone.battery || "").toLowerCase().replace(/\s+/g, "");
      return `${memory}|${color}|${battery}`;
    }));
    if (signatures.size > 1) return null;
  }
  const values = priced.map((x) => x.usd);
  const r = roundRangeUsd(Math.min(...values), Math.max(...values));
  if (r.max - r.min < 2 * r.step) return null;
  return r;
}

// Aniq narx faqat bitta katalog varianti va barcha faol do'kon takliflari bir xil bo'lsa ko'rsatiladi.
function exactUnitPrice(priced) {
  if (!Array.isArray(priced) || priced.length !== 1) return null;
  const item = priced[0];
  if (!item.phone || !Number.isFinite(item.usd)) return null;
  const offers = (item.phone.offers || []).filter((o) => Number(o.quantity) > 0 && Number(o.price) > 0);
  if (!offers.length) return null;
  const signatures = new Set(offers.map((o) => `${String(o.currency || "").toUpperCase()}|${Number(o.price)}`));
  if (signatures.size !== 1) return null;
  const currency = String(offers[0].currency || "").toUpperCase();
  if (currency !== "USD" && currency !== "UZS") return null;
  return { usd: item.usd, approximate: currency === "UZS" };
}

function formatUsd(value) {
  return Number(value).toFixed(2).replace(/\.00$/, "").replace(/(\.\d)0$/, "$1");
}

// ---- Matn yordamchilari ----
const WORDS = { pro: "Pro", max: "Max", plus: "Plus", ultra: "Ultra", mini: "Mini", fe: "FE", note: "Note", promax: "Pro Max" };
function displayModel(text) {
  return String(text || "")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/\b(\d{1,3})promax\b/gi, "$1 Pro Max")
    .replace(/\b(\d{1,3})pro\b/gi, "$1 Pro")
    .replace(/\b(\d{1,3})plus\b/gi, "$1 Plus")
    .replace(/\b([A-Za-z])\s(?=\d)/g, "$1") // "S 23+" -> "S23+"
    .split(" ")
    .map((w) => {
      const l = w.toLowerCase();
      if (WORDS[l]) return WORDS[l];
      return /\d/.test(w) ? w.toUpperCase() : w.charAt(0).toUpperCase() + w.slice(1).toLowerCase();
    })
    .join(" ");
}
function displayBrand(brand) {
  const l = String(brand || "").toLowerCase();
  if (l === "iphone" || l === "apple") return "iPhone";
  return l ? l.charAt(0).toUpperCase() + l.slice(1) : "";
}
function modelTitle(brand, model) {
  const b = displayBrand(brand);
  const m = displayModel(model);
  // "iPhone 15 Pro" -> brend ikki marta yozilmasin
  return m.toLowerCase().startsWith(b.toLowerCase()) ? m : `${b} ${m}`.trim();
}

const uniq = (arr) => [...new Set(arr.filter(Boolean))];
const list = (arr) => arr.join(", ");
const storageLabel = (n) => (n >= 1024 ? `${n / 1024}TB` : `${n}GB`);

function colorsOf(units) {
  return uniq(units.map((u) => String(u.color || "").trim().toLowerCase())).slice(0, 6);
}
function batteryRange(units) {
  if (!units.length || units.some((u) => !String(u.battery || "").trim())) return null;
  const nums = units.map((u) => Number(String(u.battery).replace(/[^\d.]/g, ""))).filter((n) => n > 0 && n <= 100);
  const unique = [...new Set(nums.map((n) => Math.round(n)))];
  // Turli qurilmalarning batareya foizlarini bitta oraliqqa aylantirmaymiz.
  if (nums.length !== units.length || unique.length !== 1) return null;
  return `${unique[0]}%`;
}

const pick = (variants, seed) => variants[Math.abs(seed) % variants.length];

// ---- Matnlar (uz / ru) ----
const T = {
  uz: {
    greetReply: (s) => (/assalom|ассалом/i.test(s) ? "Va alaykum assalom! 😊 " : "Salom! 😊 "),
    range: (name, a, b, seed) =>
      pick(
        [
          `${name} modellari bizda taxminan ${a}–${b} dollar oralig'ida bor.`,
          `${name} bor, narxlari taxminan ${a}–${b} dollar atrofida.`,
          `${name} mavjud. Taxminiy narx oralig'i ${a}–${b} dollar.`,
        ],
        seed
      ),
    haveNoPrice: (name) => `${name} bor. Aniq narxni do'kon egasi tasdiqlashi kerak.`,
    none: (name) => `Afsuski, ${name} hozir bizda mavjud emas.`,
    noneRelated: (name, rel) => `Aniq ${name} hozir yo'q, lekin ${list(rel)} bor. Ular haqida ma'lumot kerakmi?`,
    noStorage: (name, st, have) => `${name} bor, lekin ${st} xotirali varianti hozir yo'q. Mavjud xotira: ${list(have)}. Qaysi biri mos?`,
    brandUnknown: "Bunday brend hozir bizda yo'q.",
    askModel: "Qaysi modeli sizga kerak?",
    askBoth: "Qaysi telefon modeli kerak? Masalan: iPhone 15 yoki Samsung S21.",
    budgetBrands: (b) => `Budjetingizga mos telefonlar bor (${list(b)}). Qaysi brend yoki model ma'qul?`,
    budgetNone: "Budjetingiz bo'yicha variantlarni aniqlashtirib beraman.",
    askStorage: (st) => `Qaysi xotira hajmi kerak (${list(st)})?`,
    askColor: "Qaysi rang sizga ma'qul?",
    askGeneric: "Qaysi variant sizni qiziqtiradi?",
    askContact: "Buyurtma yoki aniq narx uchun do'kon egasi siz bilan bog'lansinmi?",
    yesColor: (col) => `Ha, ${col} rangi bor.`,
    budgetFit: (name, a, b) => `Budjetingizga ${name} ning mos variantlari bor, taxminan ${a}–${b} dollar.`,
    budgetOne: (name) => `Budjetingizga yaqin ${name} varianti bor. Aniq narxni do'kon egasi tasdiqlashi kerak.`,
    budgetOver: (name, a, b) => `${name} narxlari taxminan ${a}–${b} dollar, bu sizning budjetingizdan biroz yuqori.`,
    budgetOverOne: (name) => `${name} bor, lekin narxi budjetingizdan yuqori bo'lishi mumkin. Aniq narxni do'kon egasi tasdiqlashi kerak.`,
    budgetAlts: (alts) => `Budjetingizga ${list(alts)} kabi modellar bor. Ularni ko'rsatamizmi?`,
    budgetNoAlts: "Budjetingizga mos variantni do'kon egasi aniqlashtirib beradi.",
    repeatNudge: "Aniqroq yordam berishim uchun model, xotira yoki rangni yozing. Xohlasangiz, do'kon egasi siz bilan bog'lansin.",
    repeatRange: (a, b) => `Yuqorida aytganimdek, narxlar taxminan ${a}–${b} dollar. Aniq narxni do'kon egasi tasdiqlab beradi. U siz bilan bog'lansinmi?`,
    colorMissing: (name, col, have) => `${name} bor, lekin ${col} rangi hozir yo'q. Mavjud ranglar: ${list(have)}. Qaysi biri mos?`,
    colors: (c) => `Ranglari: ${list(c)}.`,
    chAvailable: (title, spec) => `Ha, e'londagi ${title}${spec ? ` (${spec})` : ""} hozir omborda ko'rinyapti. 😊`,
    chOther: (title, spec, vars) => `Aynan e'londagi ${title}${spec ? ` (${spec})` : ""} omborda ko'rinmayapti, lekin shu modelning boshqa varianti bor: ${list(vars)}. Aniq variantni do'kon egasi tasdiqlashi kerak.`,
    chNone: (title, spec) => `${title}${spec ? ` (${spec})` : ""} ombor ma'lumotida hozir ko'rinmayapti. Aniq holatni do'kon egasi tasdiqlashi kerak.`,
    chBuy: "Buyurtma shartlari va yakuniy narxni do'kon egasi tasdiqlashi kerak.",
    chSoldPost: (title) => `E'londa ${title} sotilgan deb belgilangan. Shu modelning boshqa variantlarini aytaymi?`,
    storages: (s) => `Xotira: ${list(s)}.`,
    battery: (b) => `Batareya holati: ${b}.`,
    exactPrice: "Aniq narxni do'kon egasi tasdiqlashi kerak.",
    price: (amount, approximate) => `Narxi ${approximate ? "taxminan " : ""}$${amount}.`,
    unavailable: "Hozir ombor ma'lumotini ishonchli tekshira olmadim. Mavjudlikni do'kon egasi bilan alohida tekshirish kerak.",
  },
  ru: {
    greetReply: () => "Здравствуйте! 😊 ",
    range: (name, a, b) => `${name} есть, ориентировочно ${a}–${b} долларов.`,
    haveNoPrice: (name) => `${name} есть. Точную цену должен подтвердить владелец магазина.`,
    none: (name) => `К сожалению, ${name} сейчас нет в наличии.`,
    noneRelated: (name, rel) => `Именно ${name} сейчас нет, но есть ${list(rel)}. Рассказать подробнее?`,
    noStorage: (name, st, have) => `${name} есть, но версии на ${st} сейчас нет. В наличии: ${list(have)}. Какая подойдёт?`,
    brandUnknown: "Такого бренда сейчас нет.",
    askModel: "Какая модель вам нужна?",
    askBoth: "Какая модель нужна? Например: iPhone 15 или Samsung S21.",
    budgetBrands: (b) => `Под ваш бюджет есть телефоны (${list(b)}). Какой бренд или модель интересует?`,
    budgetNone: "Варианты под ваш бюджет уточню.",
    askStorage: (st) => `Какой объём памяти нужен (${list(st)})?`,
    askColor: "Какой цвет предпочитаете?",
    askGeneric: "Какой вариант вас интересует?",
    askContact: "Для заказа или точной цены владелец магазина свяжется с вами?",
    yesColor: (col) => `Да, цвет ${col} есть.`,
    budgetFit: (name, a, b) => `Под ваш бюджет есть ${name}, примерно ${a}–${b} долларов.`,
    budgetOne: (name) => `Есть ${name} близко к вашему бюджету. Точную цену должен подтвердить владелец магазина.`,
    budgetOver: (name, a, b) => `${name} стоит примерно ${a}–${b} долларов, это немного выше вашего бюджета.`,
    budgetOverOne: (name) => `${name} есть, но цена может быть выше вашего бюджета. Точную цену должен подтвердить владелец магазина.`,
    budgetAlts: (alts) => `Под ваш бюджет есть ${list(alts)}. Показать?`,
    budgetNoAlts: "Вариант под ваш бюджет уточнит владелец магазина.",
    repeatNudge: "Чтобы помочь точнее, напишите модель, память или цвет. Если хотите, владелец магазина свяжется с вами.",
    repeatRange: (a, b) => `Как я уже писал, цены примерно ${a}–${b} долларов. Точную цену подтвердит владелец магазина. Связаться с вами?`,
    colorMissing: (name, col, have) => `${name} есть, но цвета ${col} сейчас нет. В наличии: ${list(have)}. Какой подойдёт?`,
    colors: (c) => `Цвета: ${list(c)}.`,
    chAvailable: (title, spec) => `Да, ${title}${spec ? ` (${spec})` : ""} из объявления сейчас есть на складе. 😊`,
    chOther: (title, spec, vars) => `Именно ${title}${spec ? ` (${spec})` : ""} из объявления на складе не видно, но есть другие варианты: ${list(vars)}. Точный вариант должен подтвердить владелец магазина.`,
    chNone: (title, spec) => `${title}${spec ? ` (${spec})` : ""} сейчас не видно в данных склада. Точный статус должен подтвердить владелец магазина.`,
    chBuy: "Условия заказа и окончательную цену должен подтвердить владелец магазина.",
    chSoldPost: (title) => `В объявлении ${title} отмечен как проданный. Рассказать о других вариантах?`,
    storages: (s) => `Память: ${list(s)}.`,
    battery: (b) => `Состояние батареи: ${b}.`,
    exactPrice: "Точную цену должен подтвердить владелец магазина.",
    price: (amount, approximate) => `Цена ${approximate ? "примерно " : ""}$${amount}.`,
    unavailable: "Сейчас не могу надёжно проверить наличие. Наличие нужно отдельно подтвердить у владельца магазина.",
  },
};

function detectLang(text) {
  const s = String(text || "");
  if (/[ўқғҳ]/i.test(s)) return "uz";
  return /[а-яё]/i.test(s) ? "ru" : "uz";
}

/**
 * input:
 *  message, lang, firstReply (bu suhbatdagi birinchi javobmi), seed
 *  request: { brand, model, storageGb, budgetUsd }
 *  search:  searchModelUnits natijasi (model so'ralganda)
 *  budgetBrands: budjet bo'yicha brendlar (model yo'q bo'lsa)
 *  noRate: so'mdagi narxni dollarga aylantirib bo'lmadi
 * Qaytaradi: { text, ownerNote }
 */
function composeReply({ message = "", lang = "uz", firstReply = false, seed = 0, request = {}, search = null, budgetBrands = null, noRate = false }) {
  const t = T[lang] || T.uz;
  const m = String(message).toLowerCase();
  const asksColor = /rang|цвет|color/.test(m);
  const asksBattery = /batareya|akkum|аккум|battery|yomkost|состояни/.test(m);
  const asksStorage = /xotira|память|\bgb\b/.test(m);
  const asksExact = /aniq ?narx|точн\w* ?цен/.test(m);
  const greet = firstReply && /^(assalom|salom|salam|hello|hi\b|привет|здравств|ассалом|салом)/i.test(m.trim()) ? t.greetReply(m) : "";
  const done = (text, ownerNote = null, asked = "") => ({ text: greet + text, ownerNote, asked });

  // Model so'ralmagan
  if (!search) {
    if (request.budgetUsd) {
      if (budgetBrands && budgetBrands.length) return done(t.budgetBrands(budgetBrands));
      return done(t.budgetNone, "Mijoz budjet bo'yicha so'radi, mos variantni o'zingiz aniqlang.");
    }
    return done(request.brand ? t.askModel : t.askBoth);
  }

  const name = modelTitle(search.brandName || request.brand, request.model);

  if (search.brandUnknown) return done(t.brandUnknown);
  if (!search.exact.length) {
    return done(search.related.length ? t.noneRelated(name, search.related) : t.none(name));
  }
  if (request.storageGb && !search.exact.some((p) => parseMemory(p.memory).storage === request.storageGb)) {
    return done(t.noStorage(name, storageLabel(request.storageGb), search.storages.map(storageLabel)), null, "storage");
  }
  if (search.colorMissing) {
    return done(t.colorMissing(name, colorLabel(search.wantColor), search.colors), null, "color");
  }

  // Tanlangan variantni nomga qo'shamiz: "Samsung S21 (oq, 128GB)"
  const picked = [search.wantColor ? colorLabel(search.wantColor) : "", request.storageGb ? storageLabel(request.storageGb) : ""].filter(Boolean);
  const label = picked.length ? `${name} (${picked.join(", ")})` : name;

  const units = search.matched.map((p) => ({ color: p.color, battery: p.battery }));
  const parts = [];
  // Narxlar to'liq bo'lmasa (ayrim mos birliklarda narx yo'q), diapazon yoki aniq narx chiqarmaymiz.
  const pricesComplete = search.matched.length > 0 && search.priced.length === search.matched.length;
  const range = noRate || !pricesComplete ? null : buildRange(search.priced);
  const exactPrice = noRate || search.matched.length !== 1 || !pricesComplete ? null : exactUnitPrice(search.priced);
  let ownerNote = null;
  let askedAlready = false;

  // Mijoz rangni so'ragan va bor bo'lsa: avval to'g'ridan-to'g'ri javob
  if (search.wantColor && search.matched.length && (asksColor || request.colorAsked)) parts.push(t.yesColor(colorLabel(search.wantColor)));

  const budget = request.budgetUsd;
  if (budget && !noRate && search.priced.length) {
    // Mijoz budjet aytgan: shu budjetga mosligini aytamiz
    const fit = search.priced.filter((x) => x.usd <= budget * 1.05);
    if (fit.length >= 2 && buildRange(fit)) {
      const r = buildRange(fit);
      parts.push(t.budgetFit(label, r.min, r.max));
    } else if (fit.length >= 1) {
      parts.push(t.budgetOne(label));
      ownerNote = `${label}: mijoz budjeti ≈ $${Math.round(budget)}, shu budjetga yaqin variant bor. Narxni aniqlang.`;
    } else {
      const r = buildRange(search.priced);
      parts.push(r ? t.budgetOver(label, r.min, r.max) : t.budgetOverOne(label));
      parts.push(request.alternatives && request.alternatives.length ? t.budgetAlts(request.alternatives) : t.budgetNoAlts);
      askedAlready = true; // alternativalar taklifi o'zi savol: ustiga yana savol qo'shilmaydi
      ownerNote = `${label}: mijoz budjeti ≈ $${Math.round(budget)}, undan yuqori. Kelishish mumkinmi, o'zingiz hal qiling.`;
    }
  } else if (exactPrice) {
    parts.push(`${label}: ${t.price(formatUsd(exactPrice.usd), exactPrice.approximate)}`);
  } else if (range) {
    parts.push(t.range(label, range.min, range.max, seed));
  } else {
    parts.push(t.haveNoPrice(label));
    ownerNote = `${label} bo'yicha narxni tasdiqlash kerak (${noRate ? "ishonchli kurs mavjud emas" : "variant yoki do'kon takliflari bir xil emas"}).`;
  }

  if (asksStorage && search.storages.length) parts.push(t.storages(search.storages.map(storageLabel)));
  if (asksColor && !search.wantColor && search.colors.length) parts.push(t.colors(search.colors));
  if (asksBattery) {
    const b = batteryRange(units);
    if (b) parts.push(t.battery(b));
  }
  if (asksExact && !exactPrice && !range) parts.push(t.exactPrice);

  // Keyingi savol: hali aytilmagan narsani so'raymiz, hammasi aniq bo'lsa egasiga bog'lashni taklif qilamiz
  let asked = "contact";
  if (askedAlready) {
    // "Ha" desa, egasi alternativalarni ko'rsatadi: bog'lanish so'rovi sifatida qabul qilinadi
  } else if (!request.storageGb && search.storages.length > 1) {
    parts.push(t.askStorage(search.storages.map(storageLabel)));
    asked = "storage";
  } else if (!search.wantColor && search.colors.length > 1) {
    parts.push(t.askColor);
    asked = "color";
  } else {
    parts.push(t.askContact);
  }

  const out = done(parts.join(" "), ownerNote, asked);
  out.range = range;
  out.exactPrice = exactPrice;
  // Javob mazmunining imzosi: bir xil imzo ketma-ket kelsa, bot aylanib qolayotganini bilamiz
  out.sig = [asked, range ? `${range.min}-${range.max}` : "", asksColor ? "c" : "", asksBattery ? "b" : "", asksStorage ? "s" : "", asksExact ? "e" : "", budget ? "$" : "", search.wantColor || ""].join("|");
  return out;
}

/**
 * Kanal e'loni bo'yicha javob. status: available | other_variant | none | sold_post
 * Narx aytilmaydi (e'londa mijoz o'zi ko'rgan); faqat "bor/yo'q" va keyingi qadam.
 */
function composeChannelReply({ lang = "uz", post, status, variants = [], wantsBuy = false }) {
  const t = T[lang] || T.uz;
  const title = modelTitle(post.brand, post.model);
  const spec = [post.storageGb ? (post.ramGb ? `${post.ramGb}/${post.storageGb}GB` : storageLabel(post.storageGb)) : "", post.color ? colorLabel(colorKey(post.color)) || post.color : "", post.batteryPercent ? `${post.batteryPercent}% batareya` : ""]
    .filter(Boolean)
    .join(", ");
  let text;
  let ownerNote = null;
  let asked = "";
  if (post.sold) {
    text = t.chSoldPost(title);
  } else if (status === "available") {
    text = t.chAvailable(title, spec);
    if (wantsBuy) {
      text += ` ${t.chBuy}`;
      ownerNote = `Mijoz ${title}${spec ? ` (${spec})` : ""} bo'yicha buyurtma bermoqchi. Buyurtma va narx shartlarini tasdiqlang.`;
    }
    else {
      text += ` ${t.askContact}`;
      asked = "contact";
    }
  } else if (status === "other_variant") {
    text = t.chOther(title, spec, variants);
    ownerNote = `E'londagi ${title}${spec ? ` (${spec})` : ""}: aynan shu variant omborda ko'rinmayapti, boshqa variantlar bor. Tasdiqlang.`;
  } else {
    text = t.chNone(title, spec);
    ownerNote = `E'londagi ${title}${spec ? ` (${spec})` : ""} omborda ko'rinmayapti (sotilgan bo'lishi mumkin). Tasdiqlang.`;
  }
  return { text, ownerNote, asked };
}

// Oxirgi himoya: mijozga ketadigan matnda so'm yoki katta son (IMEI, so'mdagi narx) bo'lmasin
function leaksSensitive(text) {
  const s = String(text);
  if (/so'?m\b|сум\b|uzs/i.test(s)) return true;
  const nums = (s.match(/\d{1,3}(?:[ \u00a0\u202f.,]\d{3})+|\d{5,}/g) || []).map((x) => Number(x.replace(/\D/g, "")));
  return nums.some((n) => n >= 10000);
}

module.exports = { composeReply, composeChannelReply, displayBrand, roundRangeUsd, buildRange, exactUnitPrice, formatUsd, leaksSensitive, detectLang, modelTitle, displayModel, T, parseMemory };
