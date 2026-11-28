require("dotenv").config();

const BASE = "https://api-admin.billz.ai";
const H = {
  "Content-Type": "application/json",
  "platform-id": "7d4a4c38-dd84-4902-b744-0488b80a4c01",
};

(async () => {
  const login = await fetch(`${BASE}/v1/auth/login`, {
    method: "POST",
    headers: H,
    body: JSON.stringify({ secret_token: process.env.BILLZ_API_KEY }),
  });
  const token = (await login.json()).data?.access_token;
  if (!token) return console.log("Login muvaffaqiyatsiz, HTTP", login.status);

  const q = process.argv[2] || "redmi";
  const params = new URLSearchParams({
    page: "1",
    limit: "3",
    search: q,
    include_empty_stocks: "true",
  });
  const r = await fetch(`${BASE}/v2/products?${params}`, {
    headers: { ...H, Authorization: `Bearer ${token}` },
  });
  const data = await r.json();

  console.log("HTTP:", r.status, "| jami (count):", data.count);
  console.log("Maydonlar:", Object.keys(data.products?.[0] || {}));
  console.log(JSON.stringify(data.products?.[0], null, 2));
})();
