// Telegram serveriga ulanishni tekshiradi (IPv4, IPv6 va oddiy usulda).
// Bot tokeni hech qachon ekranga chiqarilmaydi.
require("dotenv").config();
const https = require("node:https");
const dns = require("node:dns").promises;

const token = process.env.TELEGRAM_BOT_TOKEN;
if (!token) {
  console.error("XATO: .env faylida TELEGRAM_BOT_TOKEN topilmadi.");
  process.exit(1);
}

function call(method, family) {
  return new Promise((resolve) => {
    const t0 = Date.now();
    const req = https.request(
      { hostname: "api.telegram.org", path: `/bot${token}/${method}`, method: "GET", family, timeout: 10000 },
      (res) => {
        let body = "";
        res.on("data", (c) => (body += c));
        res.on("end", () => {
          try {
            resolve({ ok: true, ms: Date.now() - t0, status: res.statusCode, json: JSON.parse(body) });
          } catch {
            resolve({ ok: false, ms: Date.now() - t0, error: `javob noto'g'ri (HTTP ${res.statusCode})` });
          }
        });
      }
    );
    req.on("timeout", () => req.destroy(Object.assign(new Error("timeout"), { code: "ETIMEDOUT (10 soniya)" })));
    req.on("error", (e) => resolve({ ok: false, ms: Date.now() - t0, error: e.code || "noma'lum xato" }));
    req.end();
  });
}

function show(label, r) {
  if (!r.ok) return console.log(`${label} XATO: ${r.error} (${r.ms} ms)`);
  if (r.json && r.json.ok) return console.log(`${label} OK: @${r.json.result.username} (${r.ms} ms)`);
  if (r.status === 401) return console.log(`${label} TOKEN NOTO'G'RI yoki bekor qilingan. .env dagi token yangilanganmi?`);
  console.log(`${label} Telegram javobi: HTTP ${r.status}`);
}

(async () => {
  try {
    const addrs = await dns.lookup("api.telegram.org", { all: true });
    console.log("api.telegram.org manzillari:", addrs.map((a) => `${a.address} (IPv${a.family})`).join(", "));
  } catch (e) {
    console.log("DNS XATO:", e.code || e.message, "(domen nomi topilmadi: internet yoki DNS muammosi)");
  }

  const results = { 4: [], 6: [], auto: [] };
  for (let i = 1; i <= 3; i++) {
    for (const [name, fam] of [["4", 4], ["6", 6], ["auto", undefined]]) {
      const r = await call("getMe", fam);
      results[name].push(r.ok && r.json && r.json.ok);
      if (i === 1) show(`${name === "auto" ? "Oddiy usul " : `IPv${name}       `}  1-urinish:`, r);
    }
  }
  console.log("\nUch urinish natijasi (nechtasi ishladi):");
  console.log(`  IPv4: ${results[4].filter(Boolean).length}/3`);
  console.log(`  IPv6: ${results[6].filter(Boolean).length}/3`);
  console.log(`  Oddiy usul: ${results.auto.filter(Boolean).length}/3`);

  const best = await call("getWebhookInfo", 4);
  if (best.ok && best.json && best.json.ok) {
    console.log(`\nWebhook: ${best.json.result.url ? "O'RNATILGAN (polling bilan to'qnashadi!)" : "o'rnatilmagan (to'g'ri)"}`);
  }
})();
