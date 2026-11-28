// Billz katalogini to'liq yuklab, keshlab, telefonlarni ishonchli belgilar
// bo'yicha ajratadi. IMEI, barcode va sku bu moduldan CHIQARILMAYDI.

const { billzGet } = require("./client");

const PAGE_LIMIT = 200;
const MAX_PAGES = 50; // cheksiz tsikldan himoya
const CACHE_TTL_MS = 10 * 60 * 1000;

let cache = { items: null, fetchedAt: 0 };
let loadingPromise = null;

function customField(product, systemName) {
  const found = (product.custom_fields || []).find(
    (f) => f.custom_field_system_name === systemName
  );
  const value = found ? String(found.custom_field_value ?? "").trim() : "";
  return value || null;
}

// "15PRO MAX" va "15 pro max" bir xil kalitga aylanadi: "15promax"
function normalizeKey(text) {
  return String(text || "")
    .toLowerCase()
    .replace(/[\s\-_./]+/g, "");
}

/**
 * phone      IMEI ham, XOTIRA ham bor (ishonchli telefon)
 * uncertain  faqat bittasi bor yoki planshet belgisi bor (tavsiya qilinmaydi)
 * other      aksessuar va boshqa mahsulotlar
 */
function classify(product) {
  const hasImei = !!customField(product, "IMEI");
  const hasMemory = !!customField(product, "XOTIRA");

  if (hasImei && hasMemory) {
    const label = `${product.brand_name || ""} ${product.name || ""}`.toLowerCase();
    if (/planshet|ipad|tablet/.test(label)) return "uncertain";
    return "phone";
  }
  if (hasImei || hasMemory) return "uncertain";
  return "other";
}

function buildShopOffers(product) {
  const prices = product.shop_prices || [];
  const stocks = product.shop_measurement_values || [];

  // Narx faqat telefon haqiqatan mavjud bo'lgan do'kon bo'yicha olinadi
  return stocks
    .map((s) => {
      const qty = Number(s.active_measurement_value) || 0;
      const priceRow = prices.find((p) => p.shop_id === s.shop_id);
      const price = priceRow ? Number(priceRow.retail_price) : NaN;
      return {
        shopId: s.shop_id,
        shop: s.shop_name,
        quantity: qty,
        price: Number.isFinite(price) && price > 0 ? price : null,
        currency: priceRow ? String(priceRow.retail_currency || "").toUpperCase() : "",
      };
    })
    .filter((o) => o.quantity > 0);
}

function normalizeProduct(product) {
  const offers = buildShopOffers(product);
  return {
    id: product.id,
    kind: classify(product),
    brand: String(product.brand_name || "").trim(),
    name: String(product.name || "").trim(),
    key: normalizeKey(product.name),
    memory: customField(product, "XOTIRA"),
    color: customField(product, "RANG"),
    region: customField(product, "DAVLATI"),
    battery: customField(product, "YOMKOST"),
    categories: product.categories || [],
    offers,
    inStock: offers.length > 0,
  };
}

async function fetchAllProducts() {
  const byId = new Map();
  let total = null;

  for (let page = 1; page <= MAX_PAGES; page++) {
    const data = await billzGet("/v2/products", {
      page: String(page),
      limit: String(PAGE_LIMIT),
      include_empty_stocks: "true",
    });

    const list = data.products || [];
    if (total === null) total = Number(data.count) || 0;

    const before = byId.size;
    list.forEach((p) => byId.set(p.id, p));

    if (!list.length || byId.size === before) break;
    if (total && byId.size >= total) break;
  }

  if (total && byId.size < total) {
    // Qisman katalogni yangi deb ko'rsatish noto'g'ri "mavjud emas" yoki noto'g'ri variantga olib keladi.
    // Xatoga o'tamiz: getCatalog eski nusxani stale=true bilan qaytaradi, assistant esa va'da bermaydi.
    throw new Error(`Billz katalogi to'liq olinmadi (${byId.size}/${total}).`);
  }

  return [...byId.values()].map(normalizeProduct);
}

/**
 * Katalogni qaytaradi. Yangilash muvaffaqiyatsiz bo'lsa, eski nusxa
 * `stale: true` bilan qaytadi  chaqiruvchi buni yangi ma'lumotdek ko'rsatmasligi kerak.
 */
async function getCatalog({ forceRefresh = false } = {}) {
  const fresh = cache.items && Date.now() - cache.fetchedAt < CACHE_TTL_MS;
  if (fresh && !forceRefresh) {
    return { items: cache.items, fetchedAt: cache.fetchedAt, stale: false };
  }

  if (!loadingPromise) {
    loadingPromise = fetchAllProducts()
      .then((items) => {
        cache = { items, fetchedAt: Date.now() };
      })
      .finally(() => {
        loadingPromise = null;
      });
  }

  try {
    await loadingPromise;
    return { items: cache.items, fetchedAt: cache.fetchedAt, stale: false };
  } catch (error) {
    console.error("Billz katalogni yangilash xatosi:", error.message);
    if (cache.items) {
      return { items: cache.items, fetchedAt: cache.fetchedAt, stale: true };
    }
    throw error;
  }
}

async function getPhones({ inStockOnly = true } = {}) {
  const catalog = await getCatalog();
  const phones = catalog.items.filter(
    (p) => p.kind === "phone" && (!inStockOnly || p.inStock)
  );
  return { phones, fetchedAt: catalog.fetchedAt, stale: catalog.stale };
}

module.exports = { getCatalog, getPhones, normalizeProduct, normalizeKey, classify };
