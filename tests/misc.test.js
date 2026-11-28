const test = require("node:test");
const assert = require("node:assert");
const express = require("express");
const { classify } = require("../src/guard/gate");
const { roundRangeUsd, buildRange, leaksSensitive } = require("../src/ai/compose");
const { createTranscriber } = require("../src/voice/transcribe");
const { createWebPanel } = require("../src/admin/webPanel");
const { memStore, quiet } = require("./helpers");

test("gate: telefon savdosi / aksessuar / kelishuv / shaxsiy", () => {
  const cases = [
    ["Samsung S21 bormi?", false, "phone"], ["iphone 15 pro max qancha", false, "phone"], ["Есть айфон 13?", false, "phone"],
    ["S21 uchun g'ilof", false, "accessory"], ["quloqchin bormi", false, "accessory"], ["чехол на айфон", false, "accessory"],
    ["chegirma bo'ladimi iphone 13", false, "negotiation"], ["iphone 14 ni olaman", false, "negotiation"], ["nasiyaga berasizmi s21", false, "negotiation"],
    ["telefon imei raqami", false, "sensitive"], ["bugun uchrashamizmi", false, "unrelated"], ["Assalomu alaykum", false, "greeting"],
    ["256 lik bormi", true, "followup"], ["256 lik bormi", false, "unrelated"], ["rasm tashla", true, "unrelated"],
  ];
  for (const [text, ctx, cat] of cases) assert.equal(classify(text, { hasContext: ctx }).category, cat, text);
  assert.equal(classify("chegirma bo'ladimi iphone 13", {}).allow, true);
  assert.equal(classify("chegirmadagi", { hasContext: true }).allow, true);
  assert.equal(classify("chegirmadagi", {}).allow, false);
});

test("diapazon yaxlitlash: 10/50/100 qadam, faqat yetarli farqda ko'rsatiladi", () => {
  assert.deepEqual(roundRangeUsd(152, 243), { min: 150, max: 250, step: 10 });
  assert.deepEqual(roundRangeUsd(620, 880), { min: 600, max: 900, step: 50 });
  assert.equal(buildRange([{ usd: 200 }]), null);
  assert.equal(buildRange([{ usd: 152 }, { usd: 153 }]), null);
  assert.deepEqual(buildRange([{ usd: 152 }, { usd: 243 }]), { min: 150, max: 250, step: 10 });
});

test("so'm va katta sonlar ushlanadi", () => {
  assert.ok(leaksSensitive("narxi 2 400 000 so'm"));
  assert.ok(leaksSensitive("imei 356938035643809"));
  assert.ok(!leaksSensitive("taxminan 150–250 dollar, 256GB"));
});

test("ovoz: yuklab olish + transkripsiya, zaxira model, token logga chiqmaydi", async () => {
  const logs = [];
  const realFetch = global.fetch;
  global.fetch = async () => ({ ok: true, headers: { get: () => "1000" }, arrayBuffer: async () => new ArrayBuffer(1000) });
  const calls = [];
  const openai = { audio: { transcriptions: { create: async (p) => { calls.push(p.model); if (p.model === "gpt-4o-transcribe") { const e = new Error("model yo'q"); e.status = 404; throw e; } return { text: "  Samsung S21 bormi  " }; } } } };
  const bot = { getFileLink: async () => "https://api.telegram.org/file/botSECRET-TOKEN/voice.ogg" };
  const tr = createTranscriber({ openai, bot, env: {}, log: { log: (...a) => logs.push(a.join(" ")), error: (...a) => logs.push(a.join(" ")) } });
  try {
    assert.equal(await tr({ file_id: "x", duration: 4 }), "Samsung S21 bormi");
    assert.deepEqual(calls, ["gpt-4o-transcribe", "whisper-1"]);
    assert.ok(!logs.join(" ").includes("SECRET-TOKEN"));
    await assert.rejects(() => tr({ file_id: "x", duration: 999 }));
    openai.audio.transcriptions.create = async () => ({ text: "" });
    await assert.rejects(() => tr({ file_id: "x", duration: 3 }));
  } finally { global.fetch = realFetch; }
});

test("veb-panel: kalitsiz kirish yo'q, kalit bilan ro'yxat/tarix/rejim", async () => {
  const store = memStore();
  const c = store.upsertCustomer({ channel: "telegram", chatId: 5, username: "u" });
  store.addMessage({ customerId: c.id, sender: "customer", channel: "telegram", text: "S21 bormi", tgMessageId: 1 });
  const app = express();
  app.use("/admin", createWebPanel({ store, env: { ADMIN_API_KEY: "sir-kalit" } }));
  const srv = app.listen(0);
  const base = `http://127.0.0.1:${srv.address().port}/admin`;
  try {
    assert.equal((await fetch(`${base}/api/customers`)).status, 401);
    assert.equal((await fetch(`${base}/api/customers`, { headers: { "x-api-key": "xato" } })).status, 401);
    const H = { "x-api-key": "sir-kalit", "Content-Type": "application/json" };
    const list = await (await fetch(`${base}/api/customers`, { headers: H })).json();
    assert.equal(list.customers[0].chatId, "5");
    const hist = await (await fetch(`${base}/api/customers/${c.id}/messages`, { headers: H })).json();
    assert.equal(hist.messages[0].sender, "customer");
    const r = await fetch(`${base}/api/customers/${c.id}/mode`, { method: "POST", headers: H, body: JSON.stringify({ mode: "OWNER_MODE" }) });
    assert.equal((await r.json()).customer.mode, "OWNER_MODE");
    assert.equal((await fetch(`${base}/api/customers/${c.id}/mode`, { method: "POST", headers: H, body: JSON.stringify({ mode: "HACK" }) })).status, 400);
    const page = await fetch(`${base}/`);
    assert.equal(page.status, 200);
    assert.ok(!(await page.text()).includes("sir-kalit"));
  } finally { srv.close(); }
  // Kalit sozlanmagan bo'lsa panel yopiq
  const app2 = express();
  app2.use("/admin", createWebPanel({ store, env: {} }));
  const s2 = app2.listen(0);
  try { assert.equal((await fetch(`http://127.0.0.1:${s2.address().port}/admin/api/customers`)).status, 503); } finally { s2.close(); }
});


test("BILLZ sahifalashida katalog to'liq kelmasa, qisman katalog yangi deb berilmaydi", async () => {
  const clientPath = require.resolve("../src/billz/client");
  const catalogPath = require.resolve("../src/billz/catalog");
  const clientModule = require(clientPath);
  const originalBillzGet = clientModule.billzGet;
  const originalCatalogModule = require.cache[catalogPath];
  let calls = 0;

  clientModule.billzGet = async () => {
    calls += 1;
    return calls === 1 ? { products: [{ id: "only-one" }], count: 2 } : { products: [], count: 2 };
  };
  delete require.cache[catalogPath];
  const catalog = require(catalogPath);
  const oldError = console.error;
  console.error = () => {};
  try {
    await assert.rejects(() => catalog.getCatalog(), /katalogi to'liq olinmadi/);
    assert.equal(calls, 2);
  } finally {
    console.error = oldError;
    clientModule.billzGet = originalBillzGet;
    delete require.cache[catalogPath];
    if (originalCatalogModule) require.cache[catalogPath] = originalCatalogModule;
  }
});
