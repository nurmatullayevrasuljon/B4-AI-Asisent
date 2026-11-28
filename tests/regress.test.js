const test = require("node:test");
const assert = require("node:assert");
const { EventEmitter } = require("node:events");
const { createAssistant } = require("../src/ai/assistant");
const { createTelegramBusiness } = require("../src/channels/telegramBusiness");
const { createAccess } = require("../src/admin/access");
const { classify } = require("../src/guard/gate");
const { memStore, fakeOpenai, catalogProvider, rateProvider, quiet } = require("./helpers");

const OWNER = 1000;
function setup(env, nowFn) {
  const store = memStore();
  const bot = new EventEmitter();
  bot.sent = [];
  bot.sendMessage = async (c, t, o) => { bot.sent.push({ chatId: Number(c), text: t, opts: o }); return { message_id: bot.sent.length + 8000 }; };
  bot.sendChatAction = async () => true;
  bot.getBusinessConnection = async () => ({ id: "c1", user: { id: OWNER }, user_chat_id: OWNER, is_enabled: true, rights: { can_reply: true } });
  const assistant = createAssistant({ openai: fakeOpenai(), store, log: quiet, getPhones: catalogProvider(), getUsdRate: rateProvider() });
  const access = createAccess({ store, env: {}, log: quiet });
  const business = createTelegramBusiness({ bot, assistant, store, access, log: quiet, env: { BUSINESS_MODE: "auto", ...env }, retryDelayMs: 1, now: nowFn });
  return { store, bot, business };
}
let mid = 0;
const m = (text, from, chat = 42) => ({ message_id: ++mid, business_connection_id: "c1", chat: { id: chat, type: "private" }, from: { id: from }, text });

test("OWNER_AUTO_TAKEOVER=false: egasi avval yozgan bo'lsa ham bot yangi savolga javob beradi", async () => {
  const t = setup({ OWNER_AUTO_TAKEOVER: "false" });
  await t.business.onBusinessMessage(m("Salom, yordam beraymi", OWNER));
  await t.business.onBusinessMessage(m("Samsung S21 bormi?", 42));
  assert.ok(t.bot.sent.some((s) => s.chatId === 42));
  assert.equal(t.store.getCustomerByKey("business:42").mode, "BOT_ACTIVE");
});

test("egasi yozganiga 72 soatdan oshsa, belgi eskiradi", async () => {
  let clock = Date.now();
  const t = setup({}, () => clock);
  await t.business.onBusinessMessage(m("Salom, yordam beraymi", OWNER));
  clock += 80 * 3600 * 1000;
  await t.business.onBusinessMessage(m("Samsung S21 bormi?", 42));
  assert.ok(t.bot.sent.some((s) => s.chatId === 42));
});

test("egasi yaqinda yozgan bo'lsa (72 soat ichida) bot jim turadi", async () => {
  const t = setup({});
  await t.business.onBusinessMessage(m("Salom, yordam beraymi", OWNER));
  await t.business.onBusinessMessage(m("Samsung S21 bormi?", 42));
  assert.equal(t.bot.sent.filter((s) => s.chatId === 42).length, 0);
  assert.equal(t.store.getCustomerByKey("business:42").mode, "OWNER_MODE");
});

test("IMEI so'rovi (so'zlashuv imlosida ham) avtomatik javobsiz", () => {
  for (const x of ["s10 5g imekasi qanaqa", "imei raqami bormi", "имей какой", "seriya raqami"]) {
    assert.equal(classify(x, {}).category, "sensitive", x);
  }
});


test("Business can_reply noma'lum bo'lsa mijozga yuborish xavfsiz bloklanadi", async () => {
  const t = setup({ BUSINESS_MODE: "auto" });
  t.bot.getBusinessConnection = async () => ({ id: "c1", user: { id: OWNER }, user_chat_id: OWNER, is_enabled: true });
  await t.business.onBusinessMessage(m("Samsung S21 bormi?", 42));
  assert.equal(t.bot.sent.filter((x) => x.chatId === 42).length, 0);
  assert.ok(t.bot.sent.some((x) => x.chatId === OWNER && /huquqiga ega emas/i.test(x.text)));
});
