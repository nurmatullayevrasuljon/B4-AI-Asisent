require("dotenv").config();
const { getCatalog } = require("../src/billz/catalog");

const count = (arr, fn) => {
  const m = {};
  arr.forEach((x) => {
    const k = fn(x);
    m[k] = (m[k] || 0) + 1;
  });
  return Object.entries(m).sort((a, b) => b[1] - a[1]);
};

(async () => {
  const t0 = Date.now();
  const { items, stale } = await getCatalog();
  console.log(`Katalog yuklandi: ${items.length} ta, ${Date.now() - t0} ms, eskirgan: ${stale}`);

  const phones = items.filter((p) => p.kind === "phone");
  const uncertain = items.filter((p) => p.kind === "uncertain");
  const phonesInStock = phones.filter((p) => p.inStock);

  console.log("\n=== TASNIF ===");
  count(items, (p) => p.kind).forEach(([k, v]) => console.log(`  ${k}: ${v}`));
  console.log(`  Telefonlardan qoldig'i bor: ${phonesInStock.length}`);
  console.log(
    `  Qoldig'i bor, lekin narxi yo'q telefonlar: ${phonesInStock.filter((p) => p.offers.every((o) => o.price === null)).length}`
  );
  console.log(
    `  Narx valyutasi UZS emas telefonlar: ${phonesInStock.filter((p) => p.offers.some((o) => o.currency && o.currency !== "UZS")).length}`
  );

  console.log("\n=== TELEFON BRENDLARI (qoldig'i borlar) ===");
  count(phonesInStock, (p) => p.brand || "(brendsiz)").forEach(([k, v]) => console.log(`  ${k}: ${v}`));

  console.log("\n=== NOANIQ mahsulotlar (tavsiya qilinmaydi) ===");
  uncertain.slice(0, 15).forEach((p) => console.log("  -", p.brand || "-", "|", p.name, "|", p.memory || "xotirasiz"));

  console.log("\n=== categories: telefonlarda va boshqalarda ===");
  console.log("  Telefonlardan categories to'ldirilgani:", phones.filter((p) => p.categories.length).length, "/", phones.length);
  console.log("  Boshqalardan categories to'ldirilgani:", items.filter((p) => p.kind !== "phone" && p.categories.length).length, "/", items.length - phones.length);
  const sample = phones.find((p) => p.categories.length);
  const sampleOther = items.find((p) => p.kind === "other" && p.categories.length);
  console.log("  Telefon categories namunasi:", JSON.stringify(sample ? sample.categories : null));
  console.log("  Aksessuar categories namunasi:", JSON.stringify(sampleOther ? sampleOther.categories : null));

  console.log("\n=== BIR XIL NOMLI TELEFONLAR (ko'p donalilar, top 8) ===");
  count(phonesInStock, (p) => `${p.brand} ${p.name} ${p.memory}`).slice(0, 8).forEach(([k, v]) => console.log(`  ${k}: ${v} dona`));

  console.log("\n=== NARXLAR (qoldig'i bor telefonlar, namuna 12) ===");
  phonesInStock.slice(0, 12).forEach((p) => {
    const o = p.offers[0];
    console.log(`  ${p.brand} ${p.name} ${p.memory} | ${o.shop} | ${o.price} ${o.currency} | rang: ${p.color || "-"}`);
  });
})().catch((e) => {
  console.error("XATO:", e.message);
  process.exit(1);
});
