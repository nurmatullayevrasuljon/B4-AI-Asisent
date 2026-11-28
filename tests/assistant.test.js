const test = require("node:test");
const assert = require("node:assert");
const { createAssistant } = require("../src/ai/assistant");
const { fakeOpenai, CATALOG, RATE, catalogProvider, rateProvider, unit, quiet } = require("./helpers");

function make(opts = {}) {
  const openai = opts.openai || fakeOpenai();
  const a = createAssistant({
    openai, log: quiet,
    getPhones: opts.getPhones || catalogProvider(),
    getUsdRate: opts.getUsdRate || rateProvider(),
  });
  return { a, openai };
}
const ask = (a, text, extra = {}) => a.handleMessage({ channel: "telegram", userId: 1, text, ...extra });

test("S21: faqat aniq S21 variantlari; xotira tanlanmaguncha umumiy narx aytilmaydi", async () => {
  const { a } = make();
  const r = await ask(a, "Assalomu alaykum, Samsung S21 bormi?");
  assert.match(r.reply, /Va alaykum assalom/);
  assert.match(r.reply, /128GB, 256GB/);
  assert.match(r.reply, /Qaysi xotira/);
  assert.doesNotMatch(r.reply, /150–250 dollar|300|400|FE|Ultra/i);
  assert.doesNotMatch(r.reply, /so'm/i);
});

test("turli xotira/rangdagi mahsulotlar narxi bitta diapazonga birlashtirilmaydi", async () => {
  const { a } = make({ getUsdRate: rateProvider(RATE * 2) }); // kurs 2x -> dollar narxlari 2x kam
  const r = await ask(a, "S21 bormi");
  assert.match(r.reply, /Qaysi xotira/);
  assert.doesNotMatch(r.reply, /dollar|\$/);
});

test("bitta aniq variant va yagona narx taklifi bo'lsa BILLZ narxi ko'rsatiladi", async () => {
  const { a } = make();
  const r = await ask(a, "Samsung S21 Ultra bormi");
  assert.match(r.reply, /\$400/);
  assert.doesNotMatch(r.reply, /so'm|\\d{5,}/);
});

test("aniq model yo'q bo'lsa 'bor' demaydi, yaqin modellarni narxsiz aytadi", async () => {
  const { a } = make({ getPhones: catalogProvider(CATALOG.filter((p) => p.name !== "S21")) });
  const r = await ask(a, "S21 bormi");
  assert.match(r.reply, /S21 FE|S21 ULTRA/i);
  assert.match(r.reply, /yo'q/);
  assert.doesNotMatch(r.reply, /dollar|\$/);
});

test("mahsulot umuman yo'q", async () => {
  const { a } = make({ getPhones: catalogProvider([]) });
  const r = await ask(a, "Samsung S21 bormi");
  assert.match(r.reply, /mavjud emas/);
});

test("so'ralgan xotira yo'q bo'lsa, mavjud xotiralar aytiladi", async () => {
  const { a } = make();
  const r = await ask(a, "Samsung S21 512 bormi");
  assert.match(r.reply, /512GB.*yo'q/);
  assert.match(r.reply, /128GB, 256GB/);
});

test("so'm yoki katta son mijozga hech qachon chiqmaydi", async () => {
  const { a } = make();
  for (const t of ["Samsung S21 bormi", "iphone 14 qancha", "Samsung A54 narxi", "A54 256 qancha"]) {
    const r = await ask(a, t);
    assert.ok(!r.reply || !/so'm|\d{5,}|\d \d{3}/.test(r.reply), r.reply);
  }
});

test("kurs yo'q: narx taxmin qilinmaydi, egasi aniqlashtiradi", async () => {
  const { a } = make({ getUsdRate: async () => { throw new Error("tarmoq"); } });
  const r = await ask(a, "Samsung S21 bormi");
  assert.match(r.reply, /Aniq narxni do'kon egasi tasdiqlashi kerak/);
  assert.doesNotMatch(r.reply, /dollar|\$/);
});

test("eski (24 soatdan oshgan) kurs ishonchsiz hisoblanadi", async () => {
  const old = async () => ({ rate: RATE, fetchedAt: Date.now() - 30 * 3600 * 1000, stale: true });
  const { a } = make({ getUsdRate: old });
  const r = await ask(a, "Samsung S21 bormi");
  assert.match(r.reply, /Aniq narxni do'kon egasi tasdiqlashi kerak/);
});

test("Billz xatosi yoki eskirgan katalog: mavjudlik va'da qilinmaydi", async () => {
  for (const gp of [async () => { throw new Error("ECONNRESET"); }, catalogProvider(CATALOG, true)]) {
    const { a } = make({ getPhones: gp });
    const r = await ask(a, "Samsung S21 bormi");
    assert.match(r.reply, /do'kon egasi bilan alohida tekshirish kerak/i);
    assert.doesNotMatch(r.reply, /bor\b.*dollar/);
    assert.ok(r.ownerNote);
  }
});

test("aksessuar, shaxsiy va IMEI xabarlari jim; chegirma/buyurtma esa egaga uzatiladi", async () => {
  const { a, openai } = make();
  for (const t of ["S21 uchun g'ilof bormi", "AirPods bormi", "Bugun kechqurun ko'rishamizmi", "bu telefonning imei raqami nima", "Salom"]) {
    const r = await ask(a, t);
    assert.equal(r.reply, null, t);
    assert.ok(r.silent, t);
  }
  const discount = await ask(a, "S21 ni chegirma qilib bering");
  assert.match(discount.reply, /do'kon egasi tasdiqlashi kerak/);
  assert.ok(discount.ownerNote);
  const buy = await ask(a, "iphone 14 ni olaman, zakaz beraman");
  assert.match(buy.reply, /do'kon egasi tasdiqlashi kerak/);
  assert.ok(buy.ownerNote);
  assert.equal(openai.calls.length, 2);
});

test("AI 'telefon emas' desa ham jim (ikkinchi qatlam)", async () => {
  const { a } = make({ openai: fakeOpenai({ intent: "general" }) });
  assert.equal((await ask(a, "Samsung S21 bormi")).reply, null);
  const b = make({ openai: fakeOpenai({ negotiation: true }) });
  const r = await ask(b.a, "Samsung S21 bormi");
  assert.match(r.reply, /do'kon egasi tasdiqlashi kerak/);
  assert.ok(r.ownerNote);
});

test("OpenAI xatosi: xato ko'tariladi (kanal jim turadi), server yiqilmaydi", async () => {
  const bad = { responses: { create: async () => { throw new Error("ECONNRESET"); } } };
  const { a } = make({ openai: bad });
  await assert.rejects(() => ask(a, "S21 bormi"));
});

test("oldingi xabar hisobga olinadi; salomlashuv takrorlanmaydi", async () => {
  const { a } = make();
  const r1 = await ask(a, "Assalomu alaykum, Samsung S21 bormi?");
  assert.match(r1.reply, /alaykum/);
  const r2 = await ask(a, "256 lik bormi");
  assert.ok(r2.reply);
  assert.doesNotMatch(r2.reply, /alaykum|Salom/);
});

test("ovozdan olingan matn ham xuddi shunday tekshiriladi", async () => {
  const { a } = make();
  const ok = await ask(a, "samsung s21 bormi", { viaVoice: true });
  assert.match(ok.reply, /Qaysi xotira/);
  assert.doesNotMatch(ok.reply, /dollar|\$/);
  const bad = await ask(a, "mm ha xo'p keyin gaplashamiz", { viaVoice: true });
  assert.equal(bad.reply, null);
});

test("ruscha savolga ruscha javob", async () => {
  const { a } = make();
  const r = await ask(a, "Есть самсунг S21?");
  assert.match(r.reply, /объём памяти/);
  assert.doesNotMatch(r.reply, /долларов/);
});





test("bir mahsulot uchun do'kon narxlari farq qilsa bot eng arzonini o'zboshimchalik bilan tanlamaydi", async () => {
  const phone = unit(88, "SAMSUNG", "S21 ULTRA", "256GB", "qora", 400 * RATE);
  phone.offers.push({ shop: "B", quantity: 1, price: 450 * RATE, currency: "UZS" });
  const { a } = make({ getPhones: catalogProvider([phone]) });
  const r = await ask(a, "Samsung S21 Ultra bormi", { userId: 88 });
  assert.doesNotMatch(r.reply, /\$400|\$450/);
  assert.match(r.reply, /Aniq narxni do'kon egasi tasdiqlashi kerak/);
  assert.ok(r.ownerNote);
});



test("mos qurilmalar ichida narxi yo'q birlik bo'lsa, mavjud narxni to'liq deb ko'rsatmaydi", async () => {
  const priced = unit(89, "SAMSUNG", "S21 ULTRA", "256GB", "qora", 400 * RATE);
  const unpriced = unit(90, "SAMSUNG", "S21 ULTRA", "256GB", "qora", null);
  const { a } = make({ getPhones: catalogProvider([priced, unpriced]) });
  const r = await ask(a, "Samsung S21 Ultra bormi", { userId: 90 });
  assert.doesNotMatch(r.reply, /\$400/);
  assert.match(r.reply, /Aniq narxni do'kon egasi tasdiqlashi kerak/);
});

test("iPhone 15, 15 Pro va 15 Pro Max katalogda alohida aniqlanadi", async () => {
  const phones = [
    unit(101, "IPHONE", "15", "128GB", "yashil", 469 * RATE, { battery: "80%" }),
    unit(102, "IPHONE", "15 PRO", "128GB", "qora", 599 * RATE, { battery: "90%" }),
    unit(103, "IPHONE", "15 PRO MAX", "256GB", "ko'k", 699 * RATE, { battery: "92%" }),
  ];
  const { a } = make({ getPhones: catalogProvider(phones) });
  const base = await ask(a, "iPhone 15 bormi", { userId: 101 });
  assert.match(base.reply, /iPhone 15/);
  assert.doesNotMatch(base.reply, /Pro Max|15 Pro/);

  const pro = await ask(a, "iPhone 15 Pro bormi", { userId: 102 });
  assert.match(pro.reply, /iPhone 15 Pro/);
  assert.doesNotMatch(pro.reply, /Pro Max/);

  const max = await ask(a, "iPhone 15 Pro Max bormi", { userId: 103 });
  assert.match(max.reply, /iPhone 15 Pro Max/);
  const compact = await ask(a, "iphone 15promax bormi", { userId: 104 });
  assert.match(compact.reply, /iPhone 15 Pro Max/);
});

test("128GB, rang, chegirma va qachon savollari oldingi iPhone 15 kontekstini saqlaydi", async () => {
  const phones = [
    unit(201, "IPHONE", "15", "128GB", "yashil", 469 * RATE, { battery: "80%" }),
    unit(202, "IPHONE", "15", "256GB", "qora", 499 * RATE, { battery: "88%" }),
  ];
  const { a } = make({ getPhones: catalogProvider(phones) });
  const first = await ask(a, "iPhone 15 bormi", { userId: 202 });
  assert.match(first.reply, /iPhone 15/);

  const storage = await ask(a, "128 gb kerak", { userId: 202 });
  assert.match(storage.reply, /iPhone 15/);
  assert.match(storage.reply, /128GB/);

  const follow = await ask(a, "buchi bormi?", { userId: 202 });
  assert.match(follow.reply, /iPhone 15/);

  const color = await ask(a, "yashili bormi", { userId: 202 });
  assert.match(color.reply, /Ha, yashil rangi bor/);
  assert.match(color.reply, /iPhone 15/);
  assert.match(color.reply, /taxminan \$469/);

  const discount = await ask(a, "chegirmadagi", { userId: 202 });
  assert.match(discount.reply, /do'kon egasi tasdiqlashi kerak/);
  assert.ok(discount.ownerNote);

  const when = await ask(a, "qachon?", { userId: 202 });
  assert.match(when.reply, /Aniq vaqtni ayta olmayman/);
  assert.doesNotMatch(when.reply, /tez orada|bugun|ertaga/);
});



test("AI noto'g'ri model qaytarsa, mijoz yozgan model ustun turadi", async () => {
  const phones = [
    unit(501, "IPHONE", "15", "128GB", "yashil", 469 * RATE),
    unit(502, "IPHONE", "15 PRO", "128GB", "qora", 599 * RATE),
    unit(503, "IPHONE", "15 PRO MAX", "256GB", "ko'k", 699 * RATE),
  ];
  const { a } = make({
    openai: fakeOpenai({ brand: "iPhone", model: "15 Pro" }),
    getPhones: catalogProvider(phones),
  });
  const r = await ask(a, "iPhone 15 Pro Max bormi", { userId: 505 });
  assert.match(r.reply, /iPhone 15 Pro Max/);
  assert.doesNotMatch(r.reply, /iPhone 15 Pro\\b(?! Max)/);
});

test("mavjud bo'lmagan iPhone modeli boshqa model sifatida ko'rsatilmaydi", async () => {
  const phones = [unit(301, "IPHONE", "15", "128GB", "yashil", 469 * RATE)];
  const { a } = make({ getPhones: catalogProvider(phones) });
  const r = await ask(a, "iPhone 16 bormi", { userId: 303 });
  assert.match(r.reply, /iPhone 16/);
  assert.match(r.reply, /mavjud emas/);
  assert.doesNotMatch(r.reply, /iPhone 15 bor/);
});



test("parallel ikki mijozning suhbat konteksti bir-biriga aralashmaydi", async () => {
  const phones = [
    unit(401, "IPHONE", "15", "128GB", "yashil", 469 * RATE),
    unit(402, "SAMSUNG", "S21", "128GB", "qora", 150 * RATE),
  ];
  const { a } = make({ getPhones: catalogProvider(phones) });
  const [one, two] = await Promise.all([
    ask(a, "iPhone 15 bormi", { userId: 401 }),
    ask(a, "Samsung S21 bormi", { userId: 402 }),
  ]);
  assert.match(one.reply, /iPhone 15/);
  assert.doesNotMatch(one.reply, /Samsung/);
  assert.match(two.reply, /Samsung S21/);
  assert.doesNotMatch(two.reply, /iPhone/);

  const [oneFollow, twoFollow] = await Promise.all([
    ask(a, "128 gb kerak", { userId: 401 }),
    ask(a, "qora rangi bormi", { userId: 402 }),
  ]);
  assert.match(oneFollow.reply, /iPhone 15/);
  assert.doesNotMatch(oneFollow.reply, /Samsung/);
  assert.match(twoFollow.reply, /Samsung S21/);
  assert.doesNotMatch(twoFollow.reply, /iPhone/);
});

test("faqat oddiy Telegramda salomga javob beriladi", async () => {
  const { a } = make();
  assert.match((await ask(a, "Salom", { allowGreeting: true })).reply, /MARK AI/);
  assert.equal((await ask(a, "Salom")).reply, null);
});

test("dollar budjeti: faqat brend nomlari, narx yo'q", async () => {
  const { a } = make();
  const r = await a.handleMessage({ channel: "telegram", userId: 9, text: "telefon kerak 200 dollar atrofida" });
  assert.ok(r.reply);
  assert.doesNotMatch(r.reply, /dollar|\$/);
});
