// Oddiy Telegram bot (mijoz botga to'g'ridan-to'g'ri yozadi).
// Vazifalari: xabarni qabul qilish, takrorni to'xtatish, yozib borish (customer/bot),
// OWNER_MODE'da jim turish, ovozni matnga aylantirish va javob yuborish.
// Suhbat mantig'i assistant.handleMessage() da.

const { resolveIncoming } = require("../channel/post");

const MAX_MESSAGE_LEN = 4000; // Telegram limiti 4096
const RATE_WINDOW_MS = 60 * 1000;
const RATE_MAX_MESSAGES = 8;
const OWNER_NOTICE_EVERY_MS = 5 * 60 * 1000;
const LEAD_ACK = "Rahmat! So'rovingiz qabul qilindi. Yakuniy narx va shartlarni do'kon egasi tasdiqlaydi. 😊";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function splitMessage(text) {
  if (text.length <= MAX_MESSAGE_LEN) return [text];
  const chunks = [];
  let rest = text;
  while (rest.length > MAX_MESSAGE_LEN) {
    let cut = rest.lastIndexOf("\n", MAX_MESSAGE_LEN);
    if (cut < MAX_MESSAGE_LEN / 2) cut = MAX_MESSAGE_LEN;
    chunks.push(rest.slice(0, cut));
    rest = rest.slice(cut).trimStart();
  }
  if (rest) chunks.push(rest);
  return chunks;
}

function messageType(msg) {
  if (typeof msg.text === "string") return "text";
  if (msg.voice) return "voice";
  if (msg.audio) return "audio";
  if (msg.video_note) return "video_note";
  if (msg.photo) return "photo";
  if (msg.video) return "video";
  if (msg.document) return "document";
  if (msg.sticker) return "sticker";
  return "other";
}

const fullName = (from) => [from && from.first_name, from && from.last_name].filter(Boolean).join(" ") || (from && from.username) || "Mijoz";

function createTelegramChannel({ bot, assistant, store, transcribe = null, access = null, leads = null, fetchImpl = globalThis.fetch, log = console, now = () => Date.now(), retryDelayMs = 1000 }) {
  const queues = new Map();
  const hits = new Map();

  function rateLimited(chatId) {
    const t = now();
    const recent = (hits.get(chatId) || []).filter((x) => t - x < RATE_WINDOW_MS);
    recent.push(t);
    hits.set(chatId, recent);
    return recent.length > RATE_MAX_MESSAGES;
  }

  const notify = (text, opts) => (access ? access.notifyAdmins(bot, text, opts) : Promise.resolve());

  // Xabarni yuboradi (1 marta qayta urinadi) va tarixga "bot" sifatida yozadi
  async function sendAndLog(customer, text, note = null) {
    for (const chunk of splitMessage(text)) {
      let sent = null;
      for (let attempt = 0; attempt < 2 && !sent; attempt++) {
        try {
          sent = await bot.sendMessage(customer.chat_id, chunk);
        } catch (error) {
          log.error("Telegram yuborish xatosi:", error.message);
          if (attempt === 0) await sleep(retryDelayMs);
        }
      }
      if (!sent) return false;
      store.addMessage({ customerId: customer.id, sender: "bot", channel: "telegram", type: "text", text: chunk, tgMessageId: sent.message_id, note });
    }
    return true;
  }

  async function processMessage(msg) {
    const chatId = msg.chat.id;
    const type = messageType(msg);

    const customer = store.upsertCustomer({
      channel: "telegram",
      chatId,
      username: msg.from && msg.from.username,
      firstName: msg.from && msg.from.first_name,
      lastName: msg.from && msg.from.last_name,
    });

    // Ovozli xabar -> matn
    const incoming = await resolveIncoming(msg, { store, fetchImpl });
    let text = incoming.text.trim();
    const post = incoming.post; // kanal e'loni (forward yoki havola), bo'lmasa null
    let viaVoice = false;
    let note = null;
    let originalRef = null;
    if (!text && msg.voice) {
      originalRef = msg.voice.file_unique_id || msg.voice.file_id;
      if (customer.mode === "OWNER_MODE" || !transcribe) {
        note = customer.mode === "OWNER_MODE" ? "owner_mode: ovoz o'qilmadi" : "transkripsiya o'chirilgan";
      } else {
        try {
          text = await transcribe(msg.voice);
          viaVoice = true;
        } catch (error) {
          log.error("Ovozni matnga aylantirish xatosi:", error.message);
          note = "transkripsiya muvaffaqiyatsiz";
        }
      }
    }

    const logged = store.addMessage({
      customerId: customer.id,
      sender: "customer",
      channel: "telegram",
      type,
      text: post ? post.text : text || null,
      tgMessageId: msg.message_id,
      originalRef,
      note: post ? "kanal e'loni" : note,
    });
    if (!logged.inserted) return; // takroriy

    const who = fullName(msg.from);

    // Egasi suhbatni o'z qo'liga olgan: bot jim, egasiga xabar beriladi
    if (customer.mode === "OWNER_MODE") {
      if (leads && text) await leads.track({ bot, customer, text, quiet: true }).catch((e) => log.error("Lead xatosi:", e.message));
      await notify(`💬 ${who} yozdi (OWNER_MODE, bot jim).\nJavob: /javob ${customer.id} <matn>\nBotni qaytarish: /bot ${customer.id}`, {
        tag: `owner:${customer.id}`,
        everyMs: OWNER_NOTICE_EVERY_MS,
      });
      return;
    }

    if (!text && !post) {
      if (type === "voice") {
        await notify(`🎤 ${who} ovozli xabar yubordi, lekin matnga aylantirib bo'lmadi. O'zingiz ko'rib chiqing: /tarix ${customer.id}`, { tag: `voice:${customer.id}`, everyMs: OWNER_NOTICE_EVERY_MS });
      }
      return; // rasm, fayl, stiker va h.k.: bot jim
    }

    if (/^\/start(@\w+)?(\s|$)/.test(text)) {
      await assistant.reset("telegram", chatId);
      await sendAndLog(customer, require("../ai/assistant").GREETING_REPLY);
      return;
    }
    if (text.startsWith("/")) return;
    if (rateLimited(chatId)) return;

    Promise.resolve(bot.sendChatAction(chatId, "typing")).catch(() => {});

    let result;
    try {
      result = post
        ? await assistant.handleChannelPost({ channel: "telegram", userId: chatId, post, text })
        : await assistant.handleMessage({ channel: "telegram", userId: chatId, text, viaVoice, allowGreeting: true });
    } catch (error) {
      log.error("Telegram AI xatosi:", error.message);
      await notify(`⚠️ ${who} ga javob berilmadi (texnik xato). O'zingiz javob bering: /javob ${customer.id} <matn>`, { tag: `err:${customer.id}`, everyMs: 60 * 60 * 1000 });
      return;
    }

    if (result.silent) {
      log.log(`Telegram: bot jim turdi (${String(result.silent).slice(0, 80)}).`);
      store.addMessage({ customerId: customer.id, sender: "bot", channel: "telegram", type: "silent", text: null, note: String(result.silent).slice(0, 190) });
    }
    if (result.reply) {
      const ok = await sendAndLog(customer, result.reply);
      if (!ok) await notify(`⚠️ ${who} ga javob YUBORILMADI. O'zingiz yozing: /javob ${customer.id} <matn>`);
    }
    // Sotib olish ehtimoli: yuqori bo'lsa suhbat egasiga uzatiladi
    if (leads) {
      try {
        const lead = await leads.track({ bot, customer, text: text || (post ? "[kanal e'lonini yubordi]" : ""), facts: result.facts });
        if (lead.ack && !result.reply) await sendAndLog(customer, LEAD_ACK, "lead: egasiga uzatildi");
      } catch (error) {
        log.error("Lead baholash xatosi:", error.message);
      }
    }
    if (result.ownerNote) await notify(`ℹ️ ${who}: ${result.ownerNote}\n/tarix ${customer.id}`, { tag: `note:${customer.id}`, everyMs: OWNER_NOTICE_EVERY_MS });
  }

  // Bir mijozning xabarlari ketma-ket ishlanadi
  function onMessage(msg) {
    if (!msg || !msg.chat || msg.chat.type !== "private") return Promise.resolve();
    if (msg.from && msg.from.is_bot) return Promise.resolve();
    // Adminning boshqaruv buyruqlari mijoz xabari emas: yozilmaydi va botga yuborilmaydi
    if (access && typeof msg.text === "string" && /^\/(?!start(@\w+)?(\s|$))/.test(msg.text) && access.isAdmin(msg.from && msg.from.id)) {
      return Promise.resolve();
    }

    const chatId = msg.chat.id;
    const previous = queues.get(chatId) || Promise.resolve();
    const next = previous
      .then(async () => {
        const key = `telegram:${chatId}:${msg.message_id}`;
        if (msg.message_id !== undefined && !(await store.markProcessed(key))) return;
        await processMessage(msg);
      })
      .catch((error) => log.error("Telegram xabarini qayta ishlash xatosi:", error.message))
      .finally(() => {
        if (queues.get(chatId) === next) queues.delete(chatId);
      });
    queues.set(chatId, next);
    return next;
  }

  function attach() {
    bot.on("message", onMessage);
  }

  return { attach, onMessage, sendAndLog };
}

module.exports = { createTelegramChannel, splitMessage, messageType, LEAD_ACK };
