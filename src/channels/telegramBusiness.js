// Telegram Business adapteri: mijozlar SIZNING Telegram akkauntingizga (lichkaga) yozadi,
// bot esa "Business > Chatbots" ulanishi orqali sizning nomingizdan javob beradi.
//
// Rejimlar (butun Business uchun):
//   TEST   javob mijozga yuborilmaydi, faqat sizga "javob loyihasi" sifatida keladi (standart)
//   AUTO   javob mijozga yuboriladi
// Har bir mijozda alohida holat: BOT_ACTIVE | OWNER_MODE.
//   Siz suhbatda o'zingiz yozsangiz -> shu mijoz OWNER_MODE'ga o'tadi va bot jim turadi.
//   Bot faqat siz /bot <id> (yoki admin paneldagi tugma) bilan qaytarganingizda gapiradi.
//
// Maxfiylik: telefon savdosiga aloqasi aniqlanmagan NOMA'LUM suhbatlar bazaga yozilmaydi
// va ularga javob berilmaydi (shaxsiy yozishmalaringiz himoyalangan).

const { splitMessage, messageType, LEAD_ACK } = require("./telegram");
const { classify, hasPhoneSignal, norm } = require("../guard/gate");
const { parseIds } = require("../admin/access");
const { resolveIncoming, parsePost } = require("../channel/post");

const RATE_WINDOW_MS = 60 * 1000;
const RATE_MAX_MESSAGES = 8;
const HOUR_MS = 60 * 60 * 1000;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const KEYS = {
  conn: (id) => `business:connection:${id}`,
  owner: "business:owner",
  mode: "business:mode",
  ownerTouched: (chatId) => `business:ownertouched:${chatId}`,
};

const displayName = (from) => [from && from.first_name, from && from.last_name].filter(Boolean).join(" ") || (from && from.username) || "Mijoz";
const clip = (text, n) => (text.length > n ? `${text.slice(0, n)}...` : text);

function canReplyFrom(conn) {
  if (conn.rights && typeof conn.rights === "object") return conn.rights.can_reply === true;
  if (typeof conn.can_reply === "boolean") return conn.can_reply;
  return false; // ruxsat noma'lum bo'lsa xavfsizlik uchun yuborishni taqiqlaymiz
}

function toRecord(conn) {
  return {
    id: conn.id,
    ownerUserId: conn.user && conn.user.id,
    ownerChatId: conn.user_chat_id,
    enabled: conn.is_enabled === true,
    canReply: canReplyFrom(conn),
  };
}

function createTelegramBusiness({ bot, assistant, store, transcribe = null, access = null, leads = null, fetchImpl = globalThis.fetch, log = console, now = () => Date.now(), env = process.env, retryDelayMs = 1000 }) {
  const queues = new Map();
  const hits = new Map();
  const sentByBot = new Set(); // yuborilgan xabarlar (yozuvdan oldin kelib qolsa ham egasi deb adashmaslik uchun)
  const allowed = new Set(parseIds(env.BUSINESS_ALLOWED_CHAT_IDS).map(String)); // bo'sh = hammasi (filtr bilan)
  const blocked = new Set(parseIds(env.BUSINESS_BLOCKED_CHAT_IDS).map(String));
  const autoTakeover = env.OWNER_AUTO_TAKEOVER !== "false";
  // "Egasi bu suhbatda yozgan" belgisi shu muddatdan keyin eskiradi (eski suhbatlar botni abadiy jim qilmasin)
  const ownerTouchTtlMs = (Number(env.OWNER_TOUCH_TTL_HOURS) || 72) * 60 * 60 * 1000;
  const voiceFromNewChats = env.BUSINESS_VOICE_FROM_NEW_CHATS !== "false";

  const getMode = () => {
    // Favqulodda xavfsizlik kaliti: FORCE_TEST_MODE=true saqlangan "auto" rejimidan ham ustun.
    if (String(env.FORCE_TEST_MODE || "").toLowerCase() === "true") return "test";
    const saved = store.kvGet(KEYS.mode);
    if (saved && (saved.value === "auto" || saved.value === "test")) return saved.value;
    return env.BUSINESS_MODE === "auto" ? "auto" : "test";
  };

  const notify = (text, opts) => (access ? access.notifyAdmins(bot, text, opts) : Promise.resolve());

  // Ulanish egasini eslab qoladi: business_connection yangilanishi o'tkazib yuborilgan bo'lsa ham
  // (masalan, bot ulanishdan keyin ishga tushgan bo'lsa), egasi admin sifatida tanib olinadi.
  function rememberOwner(rec) {
    if (rec && rec.ownerUserId !== undefined && !store.kvGet(KEYS.owner)) {
      store.kvSet(KEYS.owner, { userId: rec.ownerUserId, chatId: rec.ownerChatId, connectionId: rec.id });
    }
  }

  function getConnection(id) {
    const saved = store.kvGet(KEYS.conn(id));
    if (saved) {
      rememberOwner(saved);
      return Promise.resolve(saved);
    }
    return Promise.resolve(bot.getBusinessConnection(id))
      .then((c) => {
        const rec = toRecord(c);
        store.kvSet(KEYS.conn(id), rec);
        rememberOwner(rec);
        return rec;
      })
      .catch((error) => {
        log.error("Business ulanishi ma'lumotini olib bo'lmadi:", error.message);
        return null;
      });
  }

  function rateLimited(key) {
    const t = now();
    const recent = (hits.get(key) || []).filter((x) => t - x < RATE_WINDOW_MS);
    recent.push(t);
    hits.set(key, recent);
    return recent.length > RATE_MAX_MESSAGES;
  }

  // Mijozga business_connection_id bilan yuboradi va "bot" sifatida yozadi
  async function sendToCustomer(customer, connId, text, sender = "bot") {
    for (const chunk of splitMessage(text)) {
      let sent = null;
      for (let attempt = 0; attempt < 2 && !sent; attempt++) {
        try {
          sent = await bot.sendMessage(customer.chat_id, chunk, { business_connection_id: connId });
        } catch (error) {
          log.error("Mijozga yuborish xatosi:", error.message);
          if (attempt === 0) await sleep(retryDelayMs);
        }
      }
      if (!sent) return false;
      sentByBot.add(`${customer.chat_id}:${sent.message_id}`);
      store.addMessage({ customerId: customer.id, sender, channel: "business", type: "text", text: chunk, tgMessageId: sent.message_id });
    }
    return true;
  }

  const customerKey = (chatId) => `business:${chatId}`;

  async function handleOwnerMessage(msg, conn, connId, chatId) {
    if (sentByBot.has(`${chatId}:${msg.message_id}`)) return; // botning o'z xabari
    const existing = store.getCustomerByKey(customerKey(chatId));
    if (existing && store.messageSender(existing.id, msg.message_id) === "bot") return;

    if (!existing) {
      // Noma'lum suhbat: matn saqlanmaydi, faqat "egasi bu suhbatda yozgan" belgisi
      if (autoTakeover) store.kvSet(KEYS.ownerTouched(chatId), { t: now() });
      return;
    }
    const type = messageType(msg);
    store.addMessage({
      customerId: existing.id,
      sender: "owner",
      channel: "business",
      type,
      text: typeof msg.text === "string" ? msg.text : typeof msg.caption === "string" ? msg.caption : null,
      tgMessageId: msg.message_id,
    });
    if (autoTakeover && existing.mode !== "OWNER_MODE") {
      store.setCustomerMode(existing.id, "OWNER_MODE");
      log.log("[business] egasi suhbatda yozdi: shu mijoz OWNER_MODE'ga o'tdi (bot jim).");
    }
  }

  async function processBusinessMessage(msg) {
    const connId = msg.business_connection_id;
    const chatId = msg.chat && msg.chat.id;
    if (!connId || chatId === undefined) return;

    const conn = await getConnection(connId);
    if (!conn || !conn.enabled) {
      log.log("[business] ulanish topilmadi yoki o'chirilgan: xabar e'tiborsiz qoldirildi.");
      return;
    }
    if (chatId === conn.ownerUserId) return; // "Saqlangan xabarlar"

    // Egasining o'z xabari
    if (msg.from && msg.from.id === conn.ownerUserId) return handleOwnerMessage(msg, conn, connId, chatId);
    if (msg.from && msg.from.is_bot) return;

    // Ruxsat qoidalari
    const idStr = String(chatId);
    if (blocked.has(idStr) || (allowed.size && !allowed.has(idStr))) return;

    if (!(await store.markProcessed(`tgb:${connId}:${chatId}:${msg.message_id}`))) return;

    let customer = store.getCustomerByKey(customerKey(chatId));
    const type = messageType(msg);
    const incoming = await resolveIncoming(msg, { store, fetchImpl });
    let text = incoming.text.trim();
    const post = incoming.post; // kanal e'loni (forward yoki havola), bo'lmasa null
    let viaVoice = false;
    let originalRef = null;
    let note = null;
    const name = displayName(msg.from);

    // OWNER_MODE: AI ham, ovozni matnga aylantirish ham ishlamaydi. Faqat tarixga yoziladi.
    const ownerMode = customer && customer.mode === "OWNER_MODE";

    if (!text && msg.voice) {
      originalRef = msg.voice.file_unique_id || msg.voice.file_id;
      const canTranscribe = transcribe && !ownerMode && (customer || voiceFromNewChats);
      if (canTranscribe) {
        try {
          text = await transcribe(msg.voice);
          viaVoice = true;
        } catch (error) {
          log.error("Ovozni matnga aylantirish xatosi:", error.message);
          note = "transkripsiya muvaffaqiyatsiz";
          if (customer) await notify(`🎤 ${name} ovozli xabar yubordi, lekin matnga aylantirib bo'lmadi. O'zingiz javob bering.`, { tag: `voice:${chatId}`, everyMs: 5 * 60 * 1000 });
        }
      }
    }

    // Noma'lum suhbat: telefon savdosi belgisi bo'lmasa, bazaga yozilmaydi va javob berilmaydi
    // Telefon haqida kelishuv/buyurtma xabari (masalan "iphone 14 ni olaman") bot javob bermasa ham
    // eng qimmat xabar: yozib olinadi va egasiga ko'rsatiladi.
    if (!customer) {
      const postOk = !!post && parsePost(post.text).valid;
      if (!text && !postOk) return;
      if (!postOk) {
        const g = classify(text, { hasContext: false });
        const salesTalk = g.category === "negotiation" && hasPhoneSignal(norm(text));
        if (!g.allow && !salesTalk) return;
      }
    }

    const touchedRec = !customer ? store.kvGet(KEYS.ownerTouched(chatId)) : null;
    const touched = !!(autoTakeover && touchedRec && now() - touchedRec.t < ownerTouchTtlMs);
    customer = store.upsertCustomer({
      channel: "business",
      chatId,
      username: msg.from && msg.from.username,
      firstName: (msg.from && msg.from.first_name) || (msg.chat && msg.chat.first_name),
      lastName: (msg.from && msg.from.last_name) || (msg.chat && msg.chat.last_name),
      businessConnectionId: connId,
      // Egasi bu suhbatda avval yozgan bo'lsa, bot darhol jim turadi
      initialMode: touched ? "OWNER_MODE" : "BOT_ACTIVE",
    });

    const logged = store.addMessage({
      customerId: customer.id,
      sender: "customer",
      channel: "business",
      type,
      text: post ? post.text : text || null,
      tgMessageId: msg.message_id,
      originalRef,
      note: post ? "kanal e'loni" : note,
    });
    if (!logged.inserted) return;

    if (customer.mode === "OWNER_MODE") {
      log.log(`[business] #${customer.id} OWNER_MODE: bot bu suhbatda jim turibdi (qaytarish: /mijozlar yoki node scripts/set-mode.js ${customer.id} BOT_ACTIVE).`);
      if (leads && text) await leads.track({ bot, customer, text, quiet: true }).catch((e) => log.error("Lead xatosi:", e.message));
      return;
    }
    if (!text && !post) return; // rasm, fayl, tushunilmagan ovoz: egasi o'zi ko'radi
    if (rateLimited(`${connId}:${chatId}`)) return;

    const mode = getMode();
    log.log(`[business] #${customer.id} mijoz xabari qabul qilindi. Rejim: ${mode}.`);
    Promise.resolve(bot.sendChatAction(chatId, "typing", { business_connection_id: connId })).catch(() => {});

    let result;
    try {
      result = post
        ? await assistant.handleChannelPost({ channel: "tgb", userId: chatId, post, text })
        : await assistant.handleMessage({ channel: "tgb", userId: chatId, text, viaVoice, allowGreeting: false });
    } catch (error) {
      log.error("Business AI xatosi:", error.message);
      await notify(`⚠️ ${name} ga javob berilmadi (texnik xato). O'zingiz javob bering:\n${clip(text, 300)}`, { tag: `err:${chatId}`, everyMs: HOUR_MS });
      return;
    }

    if (result.silent) {
      log.log(`[business] #${customer.id} bot jim turdi (${String(result.silent).slice(0, 80)}).`);
      store.addMessage({ customerId: customer.id, sender: "bot", channel: "business", type: "silent", text: null, note: String(result.silent).slice(0, 190) });
    }
    if (result.ownerNote) await notify(`ℹ️ ${name}: ${result.ownerNote}\n/tarix ${customer.id}`, { tag: `note:${chatId}`, everyMs: 5 * 60 * 1000 });

    // Sotib olish ehtimoli: yuqori bo'lsa suhbat egasiga uzatiladi (javobdan oldin hisoblanadi)
    let leadAck = false;
    if (leads) {
      try {
        const lead = await leads.track({ bot, customer, text: text || (post ? "[kanal e'lonini yubordi]" : ""), facts: result.facts });
        leadAck = lead.ack && !result.reply;
      } catch (error) {
        log.error("Lead baholash xatosi:", error.message);
      }
    }
    if (leadAck && mode === "auto" && conn.canReply) {
      await sendToCustomer(customer, connId, LEAD_ACK);
      return;
    }
    if (!result.reply) return;

    if (mode === "test") {
      store.addMessage({ customerId: customer.id, sender: "bot", channel: "business", type: "draft", text: result.reply, note: "TEST: mijozga yuborilmadi" });
      await notify(`🧪 TEST. ${name} yozdi:\n${clip(text, 500)}\n\n🤖 Javob loyihasi:\n${result.reply}\n\n(Mijozga hech narsa yuborilmadi. Avtomatik rejim: /auto)`);
      return;
    }
    if (!conn.canReply) {
      await notify('⚠️ Bot sizning nomingizdan javob yuborish huquqiga ega emas. Telegram: Sozlamalar > Business > Chatbots da "Reply to messages" ni yoqing.', { tag: `noreply:${connId}`, everyMs: HOUR_MS });
      return;
    }
    const ok = await sendToCustomer(customer, connId, result.reply);
    log.log(`[business] #${customer.id} mijozga javob yuborildi: ${ok ? "muvaffaqiyatli" : "XATO"}.`);
    if (!ok) await notify(`⚠️ ${name} ga javob YUBORILMADI. O'zingiz javob bering:\n${clip(text, 300)}`);
  }

  // Bir suhbat xabarlari ketma-ket ishlanadi
  function onBusinessMessage(msg) {
    if (!msg || !msg.chat) return Promise.resolve();
    const key = `${msg.business_connection_id}:${msg.chat.id}`;
    const previous = queues.get(key) || Promise.resolve();
    const next = previous
      .then(() => processBusinessMessage(msg))
      .catch((error) => log.error("Business xabarini qayta ishlash xatosi:", error.message))
      .finally(() => {
        if (queues.get(key) === next) queues.delete(key);
      });
    queues.set(key, next);
    return next;
  }

  async function onConnection(conn) {
    const rec = toRecord(conn);
    store.kvSet(KEYS.conn(rec.id), rec);
    if (rec.ownerUserId !== undefined) {
      store.kvSet(KEYS.owner, { userId: rec.ownerUserId, chatId: rec.ownerChatId, connectionId: rec.id });
    }
    if (!rec.enabled) {
      await notify("Business ulanishi o'chirildi. Bot endi suhbatlaringizga aralashmaydi.");
      return;
    }
    const mode = getMode();
    let text = `✅ MARK AI Business'ga ulandi.\nRejim: ${mode === "auto" ? "AVTOMATIK" : "TEST (javoblar faqat sizga keladi)"}.\nBuyruqlar: /yordam`;
    if (!rec.canReply) text += '\n⚠️ Javob berish huquqi berilmagan: Business > Chatbots da "Reply to messages" ni yoqing.';
    await notify(text);
  }

  // Admin paneldan "javob" yuborish uchun
  async function sendAsOwner(customer, text) {
    const connId = customer.business_connection_id;
    if (!connId) return false;
    const conn = await getConnection(connId);
    if (!conn || !conn.enabled || !conn.canReply) return false;
    return sendToCustomer(customer, connId, text, "owner");
  }

  function attach() {
    bot.on("business_connection", (conn) => onConnection(conn).catch((e) => log.error("Business ulanish xatosi:", e.message)));
    bot.on("business_message", onBusinessMessage);
  }

  return { attach, onBusinessMessage, onConnection, sendAsOwner, getMode, KEYS };
}

module.exports = { createTelegramBusiness, KEYS };
