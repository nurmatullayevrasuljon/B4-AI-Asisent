const { createSqliteStore } = require("../src/memory/sqliteStore");

const quiet = { log() {}, error() {} };
const memStore = () => createSqliteStore(":memory:", { log: quiet });

// OpenAI o'rniga: xabarni oddiy qoidalar bilan tuzilgan JSONga aylantiradi
function fakeOpenai(overrides = {}) {
  const calls = [];
  return {
    calls,
    responses: {
      async create({ input }) {
        const { current_message: m } = JSON.parse(input);
        calls.push(m);
        const low = m.toLowerCase();
        const model = (low.match(/\b(s\d{2}(?:\s?fe|\s?ultra)?|a\d{2}|(?:iphone\s*)?1[0-7](?:\s*(?:pro\s*max|promax|pro|plus|mini))?)\b/) || [""])[0].replace(/iphone\s*/i, "").toUpperCase();
        const brand = /samsung|s\d{2}/.test(low) ? "Samsung" : /iphone|\d{2}\s?pro/.test(low) ? "iPhone" : "";
        const storage = (low.match(/\b(64|128|256|512)\b/) || [null])[0];
        const out = {
          intent: model || brand || storage || /narx|qancha|pul|dollar/.test(low) || /\boq|qora|ko'k|rang/.test(low) || /telefon|bormi|rang/.test(low) ? "product" : "general",
          brand, model, storage_gb: storage ? Number(storage) : null, color: (low.match(/\b(oq|qora|ko'k|yashil|qizil)/) || [""])[0],
          budget_amount: null, budget_currency: "USD", budget_mode: "around",
          cheapest: false, asks_discount: false, negotiation: false, accessory: false, uses_previous_context: !model && !brand,
          ...overrides,
        };
        const b = low.match(/(\d+)\s?(dollar|\$)/);
        if (b) out.budget_amount = Number(b[1]);
        const p2 = low.match(/(\d{2,4})\s?pul/); // "150pulim": valyuta aytilmagan (AI "UZS" deb qaytaradi)
        if (p2) { out.budget_amount = Number(p2[1]); out.budget_currency = "UZS"; }
        return { output_text: JSON.stringify(out) };
      },
    },
  };
}

const unit = (id, brand, name, memory, color, priceUzs, extra = {}) => ({
  id, kind: "phone", brand, name, memory, color, battery: extra.battery || null, inStock: true,
  offers: [{ shop: "A", quantity: 1, price: priceUzs, currency: extra.currency || "UZS" }],
});

const RATE = 12000;
const CATALOG = [
  unit(1, "SAMSUNG", "S21", "128GB", "qora", 150 * RATE),
  unit(2, "SAMSUNG", "S21", "256GB", "ko'k", 250 * RATE),
  unit(3, "SAMSUNG", "S21 FE", "128GB", "oq", 300 * RATE),
  unit(4, "SAMSUNG", "S21 ULTRA", "256GB", "qora", 400 * RATE),
  unit(5, "IPHONE", "14", "128GB", "qora", 500 * RATE, { battery: "91%" }),
  unit(6, "SAMSUNG", "A54", "128GB", "qora", 200 * RATE),
  unit(7, "SAMSUNG", "A54", "256GB", "qora", 400 * RATE),
];

const catalogProvider = (phones = CATALOG, stale = false) => async () => ({ phones, fetchedAt: Date.now(), stale });
const rateProvider = (rate = RATE, stale = false) => async () => ({ rate, fetchedAt: Date.now(), stale });

module.exports = { quiet, memStore, fakeOpenai, CATALOG, RATE, catalogProvider, rateProvider, unit };
