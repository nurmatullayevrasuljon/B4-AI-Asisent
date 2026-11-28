const test = require("node:test");
const assert = require("node:assert");
const { createAssistant } = require("../src/ai/assistant");
const { fakeOpenai, catalogProvider, rateProvider, unit, quiet, RATE } = require("./helpers");

const CAT = [
  unit(1, "SAMSUNG", "S21", "128GB", "oq", 160 * RATE),
  unit(2, "SAMSUNG", "S21", "128GB", "qora", 190 * RATE),
  unit(3, "SAMSUNG", "S21", "128GB", "purple", 240 * RATE),
  unit(4, "SAMSUNG", "A12", "64GB", "qora", 100 * RATE),
  unit(5, "REDMI", "9", "64GB", "ko'k", 120 * RATE),
  unit(6, "SAMSUNG", "A32", "128GB", "oq", 140 * RATE),
];
// AI rangni umuman qaytarmasa ham (color: "") backend o'zi aniqlashi kerak
const mk = (overrides = {}) => createAssistant({ openai: fakeOpenai({ color: "", ...overrides }), log: quiet, getPhones: catalogProvider(CAT), getUsdRate: rateProvider() });
const ask = (a, text) => a.handleMessage({ channel: "telegram", userId: 1, text });

test("skrinshotdagi suhbat: har savolga o'ziga mos javob, bir xil shablon takrorlanmaydi", async () => {
  const a = mk();
  const r1 = await ask(a, "Assalomu alaykum, Samsung S21 bormi?");
  assert.match(r1.reply, /Va alaykum assalom/);
  assert.match(r1.reply, /Qaysi rang/);
  assert.doesNotMatch(r1.reply, /dollar|\$/);

  // "150pulim bor topsa bo'ladimi": budjet 150$ (valyutasiz) -> S21 narxi undan yuqori + budjetga mos boshqa modellar (narxsiz)
  const r2 = await ask(a, "150pulim bor topsa bo'ladimi");
  assert.match(r2.reply, /budjetingizdan.*yuqori/);
  assert.match(r2.reply, /Samsung A32|Redmi 9|Samsung A12/);
  assert.doesNotMatch(r2.reply, /\\b(100|120|140)\\b/);
  assert.doesNotMatch(r2.reply, /\b(100|120|140)\b/); // boshqa modellarning narxi aytilmaydi
  assert.notEqual(r2.reply, r1.reply);

  // "qorasidan bormi": rang backend tomonidan aniqlanadi, aniq javob
  const r3 = await ask(a, "qorasidan bormi");
  assert.match(r3.reply, /Ha, qora rangi bor/);
  assert.match(r3.reply, /\(qora\)/);
  assert.doesNotMatch(r3.reply, /oq|purple/);

  // "qanday ranglar bor ozi": ranglar ro'yxati
  const r4 = await ask(a, "qanday ranglar bor ozi");
  assert.match(r4.reply, /Ranglari?:.*oq.*qora.*purple|Ranglari?:.*(oq|qora|purple)/);
});

test("budjet yetsa: budjetga mos variantlar diapazoni", async () => {
  const a = mk();
  await ask(a, "Samsung S21 bormi");
  const r = await ask(a, "200 dollarim bor");
  assert.match(r.reply, /Budjetingizga yaqin Samsung S21 varianti bor/);
  assert.doesNotMatch(r.reply, /dollar|\$/);
});

test("mazmuni bir xil savol takrorlanganda: 1-marta eslatma, 2-marta jim (aylanib qolmaydi)", async () => {
  const a = mk();
  const r1 = await ask(a, "Samsung S21 bormi");
  const r2 = await ask(a, "narxi qancha");
  assert.match(r1.reply, /Qaysi rang/);
  assert.match(r2.reply, /aniqroq yordam berishim uchun/i);
  const r3 = await ask(a, "narxi qancha");
  assert.equal(r3.reply, null);
  assert.match(r3.silent, /takrorlayapti/);
  assert.ok(r3.ownerNote);
});

test("oq rangi: 'oqi kerak' ham tanib olinadi", async () => {
  const a = mk();
  await ask(a, "Samsung S21 bormi");
  const r = await ask(a, "Oqi kerak menga");
  assert.match(r.reply, /\(oq\)/);
  assert.doesNotMatch(r.reply, /purple|qora/);
});
