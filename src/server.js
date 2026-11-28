require("dotenv").config();

const crypto = require("node:crypto");
const express = require("express");
const OpenAI = require("openai");
const TelegramBot = require("node-telegram-bot-api");

const { createAssistant } = require("./ai/assistant");
const { createTelegramChannel } = require("./channels/telegram");
const { createTelegramBusiness } = require("./channels/telegramBusiness");
const { createTranscriber } = require("./voice/transcribe");
const { getCatalog, normalizeKey } = require("./billz/catalog");
const path = require("node:path");
const { createSqliteStore } = require("./memory/sqliteStore");

const DB_PATH = process.env.DB_PATH || path.join(__dirname, "..", "data", "markai.db");
const RETENTION_DAYS = Number(process.env.RETENTION_DAYS) || 90;
const MESSAGE_RETENTION_DAYS = Number(process.env.MESSAGE_RETENTION_DAYS) || 365;

// 1. Majburiy sozlamalarni tekshirish
if (!process.env.OPENAI_API_KEY) {
  console.error("XATO: .env faylida OPENAI_API_KEY topilmadi!");
  process.exit(1);
}

const openai = new OpenAI({ apiKey: process.env.OPENAI_API_KEY });
const store = createSqliteStore(DB_PATH);
const assistant = createAssistant({ openai, store });

// Kutilmagan xatolar botni to'xtatib qo'ymasin
process.on("unhandledRejection", (reason) => {
  console.error("Ushlanmagan xato (promise):", reason && reason.message ? reason.message : reason);
});
process.on("uncaughtException", (error) => {
  // Tarmoq xatolari (ECONNRESET va h.k.) serverni to'xtatmasin
  console.error("Ushlanmagan xato:", error.code ? `[${error.code}] ${error.message}` : error.message);
});

// 2. Telegram
const { createAccess } = require("./admin/access");
const { createTelegramAdmin } = require("./admin/telegramAdmin");
const { createWebPanel } = require("./admin/webPanel");
const { attachPollingGuard } = require("./channels/pollingGuard");

const access = createAccess({ store });
const { createLeadTracker } = require("./lead/leads");
const leads = createLeadTracker({ store, access });
let bot = null;
if (!process.env.TELEGRAM_BOT_TOKEN) {
  console.error("DIQQAT: TELEGRAM_BOT_TOKEN .env faylida topilmadi. Telegram bot ishga tushmadi.");
} else {
  bot = new TelegramBot(process.env.TELEGRAM_BOT_TOKEN, {
    polling: { interval: 1000, params: { timeout: 30 } },
    request: { agentOptions: { family: 4 } },
  });
  attachPollingGuard(bot);
  const transcribe = createTranscriber({ openai, bot });
  const channel = createTelegramChannel({ bot, assistant, store, transcribe, access, leads });
  const business = createTelegramBusiness({ bot, assistant, store, transcribe, access, leads });
  channel.attach();
  require("./channel/post").attachChannelCollector(bot, { store });
  business.attach();
  createTelegramAdmin({ bot, store, access, business, channel }).attach();
  if (access.adminIds().size === 0) {
    console.error("DIQQAT: ADMIN_TELEGRAM_IDS sozlanmagan va Business egasi hali ulanmagan: admin buyruqlari hech kimga ochiq emas.");
  }
  console.log("MARK AI: Telegram bot ishga tushdi.");
  if (business.getMode() === "test") {
    console.log("DIQQAT: Business TEST rejimida: mijozlarga javob YUBORILMAYDI, faqat egasiga loyiha keladi. FORCE_TEST_MODE=true saqlangan auto rejimini ham bloklaydi.");
  }

  // Diagnostika: qanday yangilanishlar kelayotganini ko'rsatadi (xabar matni chiqarilmaydi)
  const originalProcessUpdate = bot.processUpdate.bind(bot);
  bot.processUpdate = (update) => {
    console.log("Telegram yangilanishi keldi:", Object.keys(update).filter((k) => k !== "update_id").join(", "));
    return originalProcessUpdate(update);
  };
  bot.getMe()
    .then((me) => console.log(`Telegram: bot @${me.username} ulangan.`))
    .catch((e) => console.error("Telegram getMe xatosi:", e.message));
  // node-telegram-bot-api'da metod nomi getWebHookInfo (katta H). Pollingda bu faqat diagnostika.
  const getHook = bot.getWebHookInfo || bot.getWebhookInfo;
  if (typeof getHook === "function") {
    getHook.call(bot)
      .then((w) => console.log(`Telegram: kutilayotgan yangilanishlar soni: ${w.pending_update_count}${w.last_error_message ? `, oxirgi xato: ${w.last_error_message}` : ""}`))
      .catch(() => {});
  }
}

// 3. HTTP server
const app = express();
app.use(express.json({ limit: "100kb" }));

// Ichki API'lar faqat maxsus kalit bilan ochiladi
function requireAdminKey(req, res, next) {
  const expected = process.env.ADMIN_API_KEY;
  if (!expected) {
    return res.status(503).json({ success: false, error: "API o'chirilgan: ADMIN_API_KEY sozlanmagan." });
  }
  const given = Buffer.from(String(req.get("x-api-key") || ""));
  const wanted = Buffer.from(expected);
  if (given.length !== wanted.length || !crypto.timingSafeEqual(given, wanted)) {
    return res.status(401).json({ success: false, error: "Ruxsat yo'q." });
  }
  next();
}

app.use("/admin", createWebPanel({ store }));

app.get("/api/health", (req, res) => {
  res.json({ status: "ok", project: "MARK AI", message: "MARK AI serveri ishlayapti!" });
});

app.post("/api/chat", requireAdminKey, async (req, res) => {
  try {
    const message = req.body?.message;
    if (typeof message !== "string" || !message.trim() || message.length > 1000) {
      return res.status(400).json({ success: false, error: "Xabar matnini yuboring (1000 belgigacha)." });
    }
    const userId = String(req.body?.userId || "admin").slice(0, 64);
    const result = await assistant.handleMessage({ channel: "api", userId, text: message });
    res.json({ success: true, project: "MARK AI", reply: result.reply, silent: result.silent || null });
  } catch (error) {
    console.error("AI xatosi:", error.message);
    res.status(500).json({ success: false, error: "AI javobini olishda xatolik yuz berdi." });
  }
});

// Katalogdan qidirish (IMEI, barcode va sku chiqarilmaydi)
app.get("/api/products", requireAdminKey, async (req, res) => {
  try {
    const q = normalizeKey(req.query.search);
    if (!q) {
      return res.status(400).json({ success: false, error: "Mahsulot nomini kiriting (?search=...)." });
    }
    const { items, fetchedAt, stale } = await getCatalog();
    const found = items.filter((p) => normalizeKey(`${p.brand}${p.name}`).includes(q));
    res.json({
      success: true,
      count: found.length,
      stale,
      fetchedAt,
      products: found.slice(0, 50).map((p) => ({
        brand: p.brand,
        name: p.name,
        type: p.kind,
        memory: p.memory,
        color: p.color,
        battery: p.battery,
        inStock: p.inStock,
        offers: p.offers.map((o) => ({ shop: o.shop, quantity: o.quantity, price: o.price, currency: o.currency })),
      })),
    });
  } catch (error) {
    console.error("Katalog xatosi:", error.message);
    res.status(500).json({ success: false, error: "Billz bilan ishlashda xatolik yuz berdi." });
  }
});

// Eski suhbat va xabar yozuvlarini tozalash (kuniga bir marta)
const DAY_MS = 24 * 60 * 60 * 1000;
function purgeOldData() {
  try {
    store.purge({ conversationsBefore: Date.now() - RETENTION_DAYS * DAY_MS, processedBefore: Date.now() - 7 * DAY_MS, messagesBefore: Date.now() - MESSAGE_RETENTION_DAYS * DAY_MS });
  } catch (error) {
    console.error("Eski ma'lumotlarni tozalash xatosi:", error.message);
  }
}
purgeOldData();
setInterval(purgeOldData, DAY_MS).unref();

const PORT = process.env.PORT || 3000;
const server = app.listen(PORT, () => {
  console.log(`MARK AI ishga tushdi: http://localhost:${PORT}`);
});

// To'g'ri to'xtatish (Ctrl+C)
function shutdown() {
  console.log("MARK AI to'xtatilmoqda...");
  if (bot) bot.stopPolling().catch(() => {});
  server.close(() => { store.close(); process.exit(0); });
  setTimeout(() => process.exit(0), 3000).unref();
}
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
