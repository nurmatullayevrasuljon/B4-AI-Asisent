const test = require("node:test");
const assert = require("node:assert");
const { EventEmitter } = require("node:events");
const { createAssistant } = require("../src/ai/assistant");
const { createTelegramBusiness } = require("../src/channels/telegramBusiness");
const { createTelegramChannel } = require("../src/channels/telegram");
const { createAccess } = require("../src/admin/access");
const { createLeadTracker } = require("../src/lead/leads");
const { parsePost } = require("../src/channel/post");
const { searchPostUnits } = require("../src/billz/search");
const { memStore, fakeOpenai, catalogProvider, rateProvider, quiet, unit, RATE } = require("./helpers");

const POST = (priceLine) => `#Xonor X9d Yangide😍  👉smartfonni korish uchun👈

📊8/256GB
🔋 8000H/A
🛡Bor
⚙️ideal
🖌Qizil
${priceLine}

O’zbekiston bo’ylab yetkazib berish bepull
👉BUYURTMA BERISH👈
📞📻90-840-20-02`;

const CAT = [unit(1, "HONOR", "X9D", "8/256GB", "qizil", 190 * RATE)];

function setup(phones = CAT) {
  const store = memStore();
  const bot = new EventEmitter();
  bot.sent = [];
  let id = 4000;
  bot.sendMessage = async (c, t, o) => { bot.sent.push({ chatId: Number(c), text: t, opts: o }); return { message_id: ++id }; };
  bot.sendChatAction = async () => true;
  bot.getBusinessConnection = async () => ({ id: "c1", user: { id: 1000 }, user_chat_id: 1000, is_enabled: true, rights: { can_reply: true } });
  const assistant = createAssistant({ openai: fakeOpenai(), store, log: quiet, getPhones: catalogProvider(phones), getUsdRate: rateProvider() });
  const access = createAccess({ store, env: { ADMIN_TELEGRAM_IDS: "777" }, log: quiet });
  const leads = createLeadTracker({ store, access, env: {}, log: quiet });
  const business = createTelegramBusiness({ bot, assistant, store, access, leads, log: quiet, env: { BUSINESS_MODE: "auto" }, retryDelayMs: 1 });
  const channel = createTelegramChannel({ bot, assistant, store, access, leads, log: quiet, retryDelayMs: 1 });
  return { store, bot, business, channel };
}
let mid = 0;
const bizReply = (text, postText) => ({
  message_id: ++mid, business_connection_id: "c1", chat: { id: 42, type: "private" }, from: { id: 42, first_name: "Ali" },
  text, reply_to_message: { message_id: 1, photo: [{}], caption: postText },
});
const toCust = (bot) => bot.sent.filter((s) => s.chatId === 42);

test("imlo xatosi va emoji: 'Xonor X9d Yangide😍' -> Honor X9d", () => {
  const p = parsePost(POST("🔸349💵"));
  assert.deepEqual([p.brand, p.model, p.storageGb, p.color], ["Honor", "X9d", 256, "Qizil"]);
});

test("mijoz e'longa 'Bormi' deb javob (reply) yozdi: bot e'lon bo'yicha omborni tekshiradi", async () => {
  const t = setup();
  await t.business.onBusinessMessage(bizReply("Bormi", POST("🔸190💵")));
  const r = toCust(t.bot);
  assert.equal(r.length, 1);
  assert.match(r[0].text, /Honor X9d.*omborda ko'rinyapti/i);
});

test("e'londa 'Sotildi$' yozilgan bo'lsa: 'sotilgan deb belgilangan'", async () => {
  const t = setup();
  await t.business.onBusinessMessage(bizReply("Bormi", POST("🔸 Sotildi$💰")));
  assert.match(toCust(t.bot)[0].text, /sotilgan deb belgilangan/);
});

test("e'lon omborda yo'q (boshqa model): 'ko'rinmayapti', egasiga 'Tasdiqlang'", async () => {
  const t = setup([unit(2, "SAMSUNG", "S21", "128GB", "qora", 150 * RATE)]);
  await t.business.onBusinessMessage(bizReply("Bormi", POST("🔸190💵")));
  assert.match(toCust(t.bot)[0].text, /ko'rinmayapti/);
  assert.ok(t.bot.sent.some((s) => s.chatId === 777 && /Tasdiqlang/.test(s.text)));
});

test("e'londan keyin shunchaki 'Bormi' desa ham o'sha e'lon haqida deb tushunadi", async () => {
  const t = setup();
  await t.channel.onMessage({
    message_id: ++mid, chat: { id: 55, type: "private" }, from: { id: 55, first_name: "Vali" },
    forward_origin: { type: "channel", chat: { id: -100, username: "b4mobile", title: "B4", type: "channel" }, message_id: 5, date: 1 },
    photo: [{}], caption: POST("🔸190💵"),
  });
  await t.channel.onMessage({ message_id: ++mid, chat: { id: 55, type: "private" }, from: { id: 55, first_name: "Vali" }, text: "Bormi" });
  const r = t.bot.sent.filter((s) => s.chatId === 55);
  assert.equal(r.length, 2);
  assert.match(r[1].text, /omborda ko'rinyapti/);
});


test("Telegram e'lonidagi batareya foizi Billz variantiga mos tekshiriladi", () => {
  const parsed = parsePost("#iPhone 15\n128GB\nBatareya: 80%\n🖌 Green\n469$");
  assert.equal(parsed.batteryPercent, 80);
  assert.equal(parsed.storageGb, 128);
  assert.equal(parsed.color, "Green");

  const phones = [
    unit(11, "IPHONE", "15", "128GB", "green", 469 * RATE, { battery: "80%" }),
    unit(12, "IPHONE", "15", "128GB", "green", 459 * RATE, { battery: "90%" }),
  ];
  const exact = searchPostUnits(phones, parsed);
  assert.equal(exact.status, "available");
  assert.equal(exact.exact.length, 1);

  const wrongBattery = searchPostUnits(phones, { ...parsed, batteryPercent: 85 });
  assert.equal(wrongBattery.status, "other_variant");
});


test("e'lon bo'yicha sotib olish niyatida bot vaqt va'da qilmaydi va egaga tasdiqlash yuboradi", async () => {
  const t = setup();
  await t.business.onBusinessMessage(bizReply("olaman", POST("🔸190💵")));
  const customerReply = toCust(t.bot)[0];
  assert.match(customerReply.text, /buyurtma shartlari/i);
  assert.doesNotMatch(customerReply.text, /tez orada|soon/i);
  assert.ok(t.bot.sent.some((s) => s.chatId === 777 && /buyurtma.*tasdiqlang/i.test(s.text)));
});
