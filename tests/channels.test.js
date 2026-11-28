const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { EventEmitter } = require("node:events");
const { createAssistant } = require("../src/ai/assistant");
const { createTelegramChannel } = require("../src/channels/telegram");
const { createTelegramBusiness } = require("../src/channels/telegramBusiness");
const { createTelegramAdmin } = require("../src/admin/telegramAdmin");
const { createAccess } = require("../src/admin/access");
const { createSqliteStore } = require("../src/memory/sqliteStore");
const { attachPollingGuard } = require("../src/channels/pollingGuard");
const { memStore, fakeOpenai, catalogProvider, rateProvider, quiet } = require("./helpers");

const OWNER = 1000;
const CONN = "conn1";

function fakeBot() {
  const bot = new EventEmitter();
  bot.sent = [];
  bot.failNext = 0;
  let id = 5000;
  bot.sendMessage = async (chatId, text, opts = {}) => {
    if (bot.failNext > 0) { bot.failNext--; throw new Error("ECONNRESET"); }
    const m = { message_id: ++id, chat: { id: chatId }, text };
    bot.sent.push({ chatId: Number(chatId), text, opts, message_id: m.message_id });
    return m;
  };
  bot.sendChatAction = async () => true;
  bot.getBusinessConnection = async () => ({ id: CONN, user: { id: OWNER }, user_chat_id: OWNER, is_enabled: true, rights: { can_reply: true } });
  bot.answerCallbackQuery = async () => true;
  bot.editMessageText = async () => true;
  return bot;
}

function setup({ env = {}, transcribe = null, openai = fakeOpenai(), phones } = {}) {
  const store = memStore();
  const bot = fakeBot();
  const assistant = createAssistant({ openai, store, log: quiet, getPhones: catalogProvider(phones), getUsdRate: rateProvider() });
  const access = createAccess({ store, env: { ADMIN_TELEGRAM_IDS: "777", ...env }, log: quiet });
  const channel = createTelegramChannel({ bot, assistant, store, transcribe, access, log: process.env.DBG ? console : quiet, retryDelayMs: 1 });
  const business = createTelegramBusiness({ bot, assistant, store, transcribe, access, log: quiet, env: { BUSINESS_MODE: "auto", ...env }, retryDelayMs: 1 });
  const admin = createTelegramAdmin({ bot, store, access, business, channel, log: quiet });
  channel.attach(); business.attach(); admin.attach();
  return { store, bot, assistant, access, channel, business, admin };
}

let mid = 100;
const bizMsg = (text, extra = {}) => ({
  message_id: ++mid, business_connection_id: CONN,
  chat: { id: 42, type: "private", first_name: "Ali" },
  from: { id: 42, first_name: "Ali", username: "ali" }, text, ...extra,
});
const ownerMsg = (text) => bizMsg(text, { from: { id: OWNER, first_name: "Egasi" } });
const plainMsg = (text, extra = {}) => ({ message_id: ++mid, chat: { id: 55, type: "private" }, from: { id: 55, first_name: "Vali", username: "vali" }, text, ...extra });
const adminMsg = (text, from = 777) => ({ message_id: ++mid, chat: { id: from, type: "private" }, from: { id: from }, text });
const toCustomers = (bot) => bot.sent.filter((s) => s.chatId === 42 || s.chatId === 55);

test("Business: telefon savdosi savoliga javob, ikkala tomon tarixga yoziladi", async () => {
  const t = setup();
  await t.business.onBusinessMessage(bizMsg("Assalomu alaykum, Samsung S21 bormi?"));
  const out = toCustomers(t.bot);
  assert.equal(out.length, 1);
  assert.equal(out[0].opts.business_connection_id, CONN); // to'g'ri business ulanishi
  assert.equal(out[0].chatId, 42); // mijoz chat ID (egasiniki emas)
  const c = t.store.getCustomerByKey("business:42");
  const msgs = t.store.getMessages(c.id);
  assert.deepEqual(msgs.map((m) => m.sender), ["customer", "bot"]);
  assert.equal(msgs[0].channel, "business");
  assert.equal(c.username, "ali");
});

test("Business: egasi yozsa shu mijoz OWNER_MODE bo'ladi, bot jim; boshqa mijozga ta'sir qilmaydi", async () => {
  const t = setup();
  await t.business.onBusinessMessage(bizMsg("S21 bormi?"));
  await t.business.onBusinessMessage(ownerMsg("Salom, hozir javob beraman"));
  const c = t.store.getCustomerByKey("business:42");
  assert.equal(c.mode, "OWNER_MODE");
  assert.equal(t.store.getMessages(c.id).at(-1).sender, "owner");

  const before = toCustomers(t.bot).length;
  await t.business.onBusinessMessage(bizMsg("Samsung S21 bormi?")); // mijoz yana so'radi
  assert.equal(toCustomers(t.bot).length, before);
  assert.equal(t.store.getMessages(c.id).at(-1).sender, "customer"); // lekin yozildi

  // Boshqa mijoz
  const other = bizMsg("S21 bormi", { chat: { id: 43, type: "private" }, from: { id: 43, first_name: "Bobur" } });
  await t.business.onBusinessMessage(other);
  assert.equal(t.bot.sent.filter((s) => s.chatId === 43).length, 1);
  assert.equal(t.store.getCustomerByKey("business:43").mode, "BOT_ACTIVE");
});

test("Business: botning o'z xabari egasi xabari deb adashilmaydi", async () => {
  const t = setup();
  await t.business.onBusinessMessage(bizMsg("S21 bormi?"));
  const sent = toCustomers(t.bot)[0];
  // Telegram botning xabarini egasidan kelgandek qaytaradi
  await t.business.onBusinessMessage(bizMsg(sent.text, { message_id: sent.message_id, from: { id: OWNER } }));
  assert.equal(t.store.getCustomerByKey("business:42").mode, "BOT_ACTIVE");
});

test("Business: botni qayta yoqqandan keyin faqat ruxsat etilgan xabarlarga javob", async () => {
  const t = setup();
  await t.business.onBusinessMessage(bizMsg("S21 bormi?"));
  await t.business.onBusinessMessage(ownerMsg("men yozaman"));
  const c = t.store.getCustomerByKey("business:42");
  await t.admin.onCommand(adminMsg(`/bot ${c.id}`));
  assert.equal(t.store.getCustomer(c.id).mode, "BOT_ACTIVE");
  const n = toCustomers(t.bot).length;
  await t.business.onBusinessMessage(bizMsg("S21 uchun g'ilof bormi"));
  await t.business.onBusinessMessage(bizMsg("ertaga ko'rishamiz"));
  assert.equal(toCustomers(t.bot).length, n);
  await t.business.onBusinessMessage(bizMsg("iphone 14 bormi"));
  assert.equal(toCustomers(t.bot).length, n + 1);
});

test("Business: shaxsiy suhbat bazaga yozilmaydi va javob berilmaydi", async () => {
  const t = setup();
  await t.business.onBusinessMessage(bizMsg("Onang qalay, bugun uyga kelasanmi"));
  await t.business.onBusinessMessage(bizMsg("S21 uchun g'ilof bormi"));
  assert.equal(toCustomers(t.bot).length, 0);
  assert.equal(t.store.listCustomers().length, 0);
});

test("Business: egasi noma'lum suhbatda avval yozgan bo'lsa, mijoz OWNER_MODE'da boshlanadi", async () => {
  const t = setup();
  await t.business.onBusinessMessage(ownerMsg("Assalomu alaykum, sizga yordam beraymi"));
  await t.business.onBusinessMessage(bizMsg("Samsung S21 bormi?"));
  assert.equal(toCustomers(t.bot).length, 0);
  assert.equal(t.store.getCustomerByKey("business:42").mode, "OWNER_MODE");
});

test("Business: egasining o'z chati (Saqlangan xabarlar) va ruxsat etilmagan chatlar e'tiborsiz", async () => {
  const t = setup({ env: { BUSINESS_BLOCKED_CHAT_IDS: "42" } });
  await t.business.onBusinessMessage(bizMsg("S21 bormi?"));
  await t.business.onBusinessMessage(bizMsg("S21 bormi?", { chat: { id: OWNER, type: "private" }, from: { id: OWNER } }));
  assert.equal(t.bot.sent.length, 0);
  const t2 = setup({ env: { BUSINESS_ALLOWED_CHAT_IDS: "99" } });
  await t2.business.onBusinessMessage(bizMsg("S21 bormi?"));
  assert.equal(t2.bot.sent.length, 0);
});

test("Business: takroriy xabar ikki marta qayta ishlanmaydi", async () => {
  const t = setup();
  const m = bizMsg("S21 bormi?");
  await t.business.onBusinessMessage(m);
  await t.business.onBusinessMessage({ ...m });
  assert.equal(toCustomers(t.bot).length, 1);
  assert.equal(t.store.getMessages(t.store.getCustomerByKey("business:42").id).filter((x) => x.sender === "customer").length, 1);
});

test("Business TEST rejimi: mijozga yuborilmaydi, egasiga loyiha keladi", async () => {
  const t = setup({ env: { BUSINESS_MODE: "test" } });
  await t.business.onConnection({ id: CONN, user: { id: OWNER }, user_chat_id: OWNER, is_enabled: true, rights: { can_reply: true } });
  t.bot.sent.length = 0;
  await t.business.onBusinessMessage(bizMsg("S21 bormi?"));
  assert.equal(toCustomers(t.bot).length, 0);
  assert.ok(t.bot.sent.some((s) => s.chatId === OWNER && /Javob loyihasi/.test(s.text)));
});

test("FORCE_TEST_MODE=true saqlangan AUTO rejimidan ham ustun turadi", async () => {
  const t = setup({ env: { FORCE_TEST_MODE: "true" } });
  t.store.kvSet("business:mode", { value: "auto" });
  await t.business.onConnection({ id: CONN, user: { id: OWNER }, user_chat_id: OWNER, is_enabled: true, rights: { can_reply: true } });
  t.bot.sent.length = 0;
  await t.business.onBusinessMessage(bizMsg("S21 bormi?"));
  assert.equal(toCustomers(t.bot).length, 0);
  assert.ok(t.bot.sent.some((s) => s.chatId === OWNER && /Javob loyihasi/.test(s.text)));
});

test("Business: Telegram vaqtinchalik xatosi (ECONNRESET) — qayta urinish bilan yuboriladi", async () => {
  const t = setup();
  t.bot.failNext = 1;
  await t.business.onBusinessMessage(bizMsg("S21 bormi?"));
  assert.equal(toCustomers(t.bot).length, 1);
  t.bot.failNext = 5; // butunlay ishlamasa ham yiqilmaydi
  await t.business.onBusinessMessage(bizMsg("iphone 14 bormi"));
  assert.ok(true);
});

test("Oddiy Telegram: javob, yozuv, OWNER_MODE va takror", async () => {
  const t = setup();
  const m = plainMsg("Samsung S21 bormi?");
  await t.channel.onMessage(m);
  await t.channel.onMessage({ ...m });
  assert.equal(t.bot.sent.filter((s) => s.chatId === 55).length, 1);
  const c = t.store.getCustomerByKey("telegram:55");
  assert.equal(c.channel, "telegram");
  assert.deepEqual(t.store.getMessages(c.id).map((x) => x.sender), ["customer", "bot"]);

  await t.admin.onCommand(adminMsg(`/owner ${c.id}`));
  await t.channel.onMessage(plainMsg("S21 narxi qancha"));
  assert.equal(t.bot.sent.filter((s) => s.chatId === 55).length, 1);
  assert.ok(t.bot.sent.some((s) => s.chatId === 777 && /OWNER_MODE/.test(s.text))); // egasiga xabar
});

test("Oddiy Telegram: aksessuar/shaxsiy/rasm jim; chegirma so'rovi javob va egaga xabar beradi", async () => {
  const t = setup();
  for (const x of ["quloqchin bormi", "ertaga kelaman"]) await t.channel.onMessage(plainMsg(x));
  await t.channel.onMessage(plainMsg("S21 ni chegirma qiling"));
  await t.channel.onMessage(plainMsg(undefined, { text: undefined, photo: [{}] }));
  assert.equal(t.bot.sent.filter((s) => s.chatId === 55).length, 1);
  assert.match(t.bot.sent.find((s) => s.chatId === 55).text, /do'kon egasi tasdiqlashi kerak/);
  assert.ok(t.bot.sent.some((s) => s.chatId === 777 && /chegirma/.test(s.text)));
  const broken = setup({ openai: { responses: { create: async () => { throw new Error("ECONNRESET"); } } } });
  await broken.channel.onMessage(plainMsg("S21 bormi"));
  assert.equal(broken.bot.sent.filter((s) => s.chatId === 55).length, 0);
  assert.ok(broken.bot.sent.some((s) => s.chatId === 777));
});

test("Ovozli xabar: matn tarixga yoziladi va javob beriladi; tushunarsiz ovozga javob yo'q; xato to'xtatmaydi", async () => {
  const texts = ["samsung s21 bormi", "hmm ha mayli", null];
  const t = setup({ transcribe: async () => { const x = texts.shift(); if (!x) throw new Error("OpenAI 429"); return x; } });
  const voice = () => plainMsg(undefined, { text: undefined, voice: { file_id: "f", file_unique_id: "u" + mid, duration: 3 } });
  await t.channel.onMessage(voice());
  assert.equal(t.bot.sent.filter((s) => s.chatId === 55).length, 1);
  const c = t.store.getCustomerByKey("telegram:55");
  const first = t.store.getMessages(c.id)[0];
  assert.equal(first.msg_type, "voice");
  assert.equal(first.text, "samsung s21 bormi");
  assert.ok(first.original_ref);
  await t.channel.onMessage(voice());
  await t.channel.onMessage(voice());
  assert.equal(t.bot.sent.filter((s) => s.chatId === 55).length, 1);
});

test("Admin: oddiy foydalanuvchi buyruqlarni ishlata olmaydi", async () => {
  const t = setup();
  await t.channel.onMessage(plainMsg("S21 bormi"));
  const c = t.store.getCustomerByKey("telegram:55");
  const sentBefore = t.bot.sent.length;
  await t.admin.onCommand(adminMsg(`/owner ${c.id}`, 55));
  await t.admin.onCommand(adminMsg(`/mijozlar`, 55));
  await t.admin.onCommand(adminMsg(`/javob ${c.id} salom`, 55));
  await t.admin.onCommand(adminMsg(`/auto`, 55));
  assert.equal(t.store.getCustomer(c.id).mode, "BOT_ACTIVE");
  assert.equal(t.bot.sent.length, sentBefore);
  assert.equal(t.store.kvGet("business:mode"), null);
  // tugma ham ishlamaydi
  await t.admin.onCallback({ id: "1", from: { id: 55 }, data: `o:${c.id}`, message: { chat: { id: 55 }, message_id: 1 } });
  assert.equal(t.store.getCustomer(c.id).mode, "BOT_ACTIVE");
});

test("Admin: tugma va /javob ishlaydi, javob 'owner' sifatida yoziladi", async () => {
  const t = setup();
  await t.channel.onMessage(plainMsg("S21 bormi"));
  const c = t.store.getCustomerByKey("telegram:55");
  await t.admin.onCallback({ id: "1", from: { id: 777 }, data: `o:${c.id}`, message: { chat: { id: 777 }, message_id: 1 } });
  assert.equal(t.store.getCustomer(c.id).mode, "OWNER_MODE");
  await t.admin.onCommand(adminMsg(`/javob ${c.id} Ha, bor. Keling.`));
  const last = t.store.getMessages(c.id).at(-1);
  assert.equal(last.sender, "owner");
  assert.ok(t.bot.sent.some((s) => s.chatId === 55 && /Keling/.test(s.text)));
  await t.admin.onCommand(adminMsg(`/mijozlar`));
  await t.admin.onCommand(adminMsg(`/tarix ${c.id}`));
});

test("Business egasi (ulanish orqali tasdiqlangan) admin hisoblanadi", async () => {
  const t = setup();
  await t.business.onConnection({ id: CONN, user: { id: OWNER }, user_chat_id: OWNER, is_enabled: true, rights: { can_reply: true } });
  assert.ok(t.access.isAdmin(OWNER));
  assert.ok(!t.access.isAdmin(42));
});

test("Holat server qayta ishga tushganda saqlanadi (fayl bazasi)", async () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "mark-")), "t.db");
  let s = createSqliteStore(file, { log: quiet });
  const c = s.upsertCustomer({ channel: "business", chatId: 42, username: "ali" });
  s.addMessage({ customerId: c.id, sender: "customer", channel: "business", text: "S21 bormi", tgMessageId: 1 });
  s.setCustomerMode(c.id, "OWNER_MODE");
  s.close();
  s = createSqliteStore(file, { log: quiet });
  const again = s.getCustomerByKey("business:42");
  assert.equal(again.mode, "OWNER_MODE");
  assert.equal(s.getMessages(again.id).length, 1);
  // upsert rejimni qaytarib yubormaydi
  assert.equal(s.upsertCustomer({ channel: "business", chatId: 42 }).mode, "OWNER_MODE");
  s.close();
});

test("Eski bazadan migratsiya: eski ma'lumotlar yo'qolmaydi", async () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "mark-")), "old.db");
  const { DatabaseSync } = require("node:sqlite");
  const raw = new DatabaseSync(file);
  raw.exec(`CREATE TABLE conversations (key TEXT PRIMARY KEY, state TEXT NOT NULL, updated_at INTEGER NOT NULL);
    CREATE TABLE processed_messages (key TEXT PRIMARY KEY, created_at INTEGER NOT NULL);
    CREATE TABLE handoffs (key TEXT PRIMARY KEY, until INTEGER NOT NULL);
    INSERT INTO conversations VALUES ('telegram:1','{"model":"S21"}',1), ('business:owner','{"userId":1000,"chatId":1000,"connectionId":"c"}',1);
    PRAGMA user_version = 1;`);
  raw.close();
  const s = createSqliteStore(file, { log: quiet });
  assert.equal((await s.get("telegram:1")).model, "S21");
  assert.equal(s.kvGet("business:owner").userId, 1000);
  s.close();
});

test("Polling xatolari: server yiqilmaydi, log spam bo'lmaydi, ketma-ket xatoda qayta ishga tushadi", async () => {
  const bot = new EventEmitter();
  const logs = [];
  let restarts = 0;
  bot.stopPolling = async () => {};
  bot.startPolling = async () => { restarts++; };
  attachPollingGuard(bot, { log: { log() {}, error: (...a) => logs.push(a.join(" ")) }, restartAfter: 3, baseDelayMs: 1 });
  for (let i = 0; i < 6; i++) bot.emit("polling_error", Object.assign(new Error("read ECONNRESET"), { code: "ECONNRESET" }));
  assert.equal(logs.length, 1);
  assert.match(logs[0], /ECONNRESET/);
  await new Promise((r) => setTimeout(r, 30));
  assert.ok(restarts >= 1);
});

test("Tokenlar logga yozilmaydi (kanallar matn/token chiqarmaydi)", async () => {
  const logs = [];
  const log = { log: (...a) => logs.push(a.join(" ")), error: (...a) => logs.push(a.join(" ")) };
  const store = memStore(); const bot = fakeBot();
  const assistant = createAssistant({ openai: fakeOpenai(), store, log: quiet, getPhones: catalogProvider(), getUsdRate: rateProvider() });
  const business = createTelegramBusiness({ bot, assistant, store, log, env: { BUSINESS_MODE: "auto" }, retryDelayMs: 1 });
  business.attach();
  await business.onBusinessMessage(bizMsg("Samsung S21 bormi? maxfiy-matn-123"));
  assert.ok(!logs.join("\n").includes("maxfiy-matn-123"));
});

test("ADMIN_TELEGRAM_IDS bo'sh bo'lsa ham Business egasi o'zi tanib olinadi va TEST loyihasi unga yetadi", async () => {
  const store = memStore();
  const bot = fakeBot();
  const assistant = createAssistant({ openai: fakeOpenai(), store, log: quiet, getPhones: catalogProvider(), getUsdRate: rateProvider() });
  const access = createAccess({ store, env: {}, log: quiet });
  const business = createTelegramBusiness({ bot, assistant, store, access, log: quiet, env: { BUSINESS_MODE: "test" }, retryDelayMs: 1 });
  assert.ok(!access.isAdmin(OWNER));
  await business.onBusinessMessage(bizMsg("Samsung S21 bormi?")); // business_connection yangilanishisiz
  assert.ok(access.isAdmin(OWNER));
  assert.ok(bot.sent.some((s) => s.chatId === OWNER && /Javob loyihasi/.test(s.text)));
  assert.equal(bot.sent.filter((s) => s.chatId === 42).length, 0);
});
