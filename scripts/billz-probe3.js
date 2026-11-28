require("dotenv").config();

const BASE = "https://api-admin.billz.ai";
const H = {
  "Content-Type": "application/json",
  "platform-id": "7d4a4c38-dd84-4902-b744-0488b80a4c01",
};

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const fieldOf = (p, sysName) =>
  (p.custom_fields || []).find((f) => f.custom_field_system_name === sysName);
const has = (p, sysName) => {
  const f = fieldOf(p, sysName);
  return !!f && String(f.custom_field_value || "").trim() !== "";
};
const stock = (p) =>
  (p.shop_measurement_values || []).reduce(
    (s, x) => s + (Number(x.active_measurement_value) || 0),
    0
  );
const tally = (arr, fn) => {
  const m = {};
  arr.forEach((p) => {
    const k = fn(p);
    m[k] = (m[k] || 0) + 1;
  });
  return Object.entries(m).sort((a, b) => b[1] - a[1]);
};

(async () => {
  const login = await fetch(`${BASE}/v1/auth/login`, {
    method: "POST",
    headers: H,
    body: JSON.stringify({ secret_token: process.env.BILLZ_API_KEY }),
  });
  const token = (await login.json()).data?.access_token;
  if (!token) return console.log("Login muvaffaqiyatsiz, HTTP", login.status);

  const LIMIT = 200;
  const all = new Map();
  let total = null;

  for (let page = 1; page <= 20; page++) {
    const params = new URLSearchParams({
      page: String(page),
      limit: String(LIMIT),
      include_empty_stocks: "true",
    });
    const r = await fetch(`${BASE}/v2/products?${params}`, {
      headers: { ...H, Authorization: `Bearer ${token}` },
    });
    const data = await r.json().catch(() => ({}));
    if (!r.ok) {
      console.log("Sahifa", page, "HTTP", r.status, JSON.stringify(data).slice(0, 200));
      break;
    }
    const list = data.products || [];
    if (total === null) total = data.count;
    const before = all.size;
    list.forEach((p) => all.set(p.id, p));
    console.log(
      `sahifa ${page}: qaytdi ${list.length}, yangi ${all.size - before}, yig'ildi ${all.size}/${total}`
    );
    if (!list.length || all.size >= total || all.size === before) break;
    await sleep(300);
  }

  const items = [...all.values()];
  console.log("\n=== UMUMIY ===");
  console.log("Jami mahsulot:", items.length);
  console.log("IMEI maydoni to'ldirilgan:", items.filter((p) => has(p, "IMEI")).length);
  console.log("XOTIRA maydoni to'ldirilgan:", items.filter((p) => has(p, "XOTIRA")).length);
  console.log(
    "IMEI ham, XOTIRA ham yo'q:",
    items.filter((p) => !has(p, "IMEI") && !has(p, "XOTIRA")).length
  );
  console.log("Qoldig'i > 0:", items.filter((p) => stock(p) > 0).length);
  console.log("categories bo'sh emas:", items.filter((p) => (p.categories || []).length).length);

  console.log("\n=== BRENDLAR (top 25) ===");
  tally(items, (p) => p.brand_name || "(brendsiz)")
    .slice(0, 25)
    .forEach(([k, v]) => console.log(`  ${k}: ${v}`));

  console.log("\n=== product_type_id TAQSIMOTI ===");
  tally(items, (p) => p.product_type_id || "(yo'q)").forEach(([id, n]) => {
    const sample = items
      .filter((p) => (p.product_type_id || "(yo'q)") === id)
      .slice(0, 4)
      .map((p) => p.name)
      .join(" | ");
    console.log(`  ${id.slice(0, 8)}...: ${n} ta, masalan: ${sample}`);
  });

  console.log("\n=== custom_fields NOMLARI (qiymatsiz) ===");
  const names = {};
  items.forEach((p) =>
    (p.custom_fields || []).forEach((f) => {
      names[f.custom_field_system_name] = (names[f.custom_field_system_name] || 0) + 1;
    })
  );
  Object.entries(names)
    .sort((a, b) => b[1] - a[1])
    .forEach(([k, v]) => console.log(`  ${k}: ${v}`));

  console.log("\n=== IMEI va XOTIRA YO'Q mahsulotlardan namuna (aksessuarmi?) ===");
  items
    .filter((p) => !has(p, "IMEI") && !has(p, "XOTIRA"))
    .slice(0, 20)
    .forEach((p) => console.log("  -", p.brand_name || "-", "|", p.name));

  console.log("\n=== IMEI BOR mahsulotlardan namuna (brend | nom | xotira | qoldiq) ===");
  items
    .filter((p) => has(p, "IMEI"))
    .slice(0, 20)
    .forEach((p) => {
      const mem = fieldOf(p, "XOTIRA");
      console.log("  -", p.brand_name || "-", "|", p.name, "|", mem ? mem.custom_field_value : "-", "|", stock(p));
    });

  console.log("\n=== IMEI BOR, lekin brend IPHONE emas (namuna) ===");
  items
    .filter((p) => has(p, "IMEI") && String(p.brand_name || "").toUpperCase() !== "IPHONE")
    .slice(0, 20)
    .forEach((p) => console.log("  -", p.brand_name || "-", "|", p.name));
})();
