require("dotenv").config();

const BASE = "https://api-admin.billz.ai";
const H = {
  "Content-Type": "application/json",
  "platform-id": "7d4a4c38-dd84-4902-b744-0488b80a4c01",
};
const SECRET = /barcode|sku|imei|serial/i;

function mask(v) {
  if (Array.isArray(v)) return v.map(mask);
  if (v && typeof v === "object") {
    const o = {};
    for (const [k, x] of Object.entries(v)) o[k] = SECRET.test(k) ? "XXX" : mask(x);
    return o;
  }
  return v;
}

(async () => {
  const login = await fetch(`${BASE}/v1/auth/login`, {
    method: "POST",
    headers: H,
    body: JSON.stringify({ secret_token: process.env.BILLZ_API_KEY }),
  });
  const token = (await login.json()).data?.access_token;
  if (!token) return console.log("Login muvaffaqiyatsiz, HTTP", login.status);

  const queries =
    process.argv.length > 2
      ? process.argv.slice(2)
      : ["", "iphone", "samsung", "xiaomi", "redmi", "poco", "note"];
  let shown = false;

  for (const q of queries) {
    const params = new URLSearchParams({
      page: "1",
      limit: "5",
      include_empty_stocks: "true",
    });
    if (q) params.set("search", q);

    const r = await fetch(`${BASE}/v2/products?${params}`, {
      headers: { ...H, Authorization: `Bearer ${token}` },
    });
    const data = await r.json().catch(() => ({}));
    const list = data.products || [];

    console.log(
      `\n"${q || "(bo'sh)"}" -> HTTP ${r.status}, count=${data.count}, javob kalitlari: ${Object.keys(data).join(",")}`
    );
    list.forEach((p) => console.log("  -", p.name));

    if (list.length && !shown) {
      shown = true;
      console.log("\nBIRINCHI MAHSULOT TUZILMASI (maskalangan):");
      console.log(JSON.stringify(mask(list[0]), null, 2));
    }
  }
})();
