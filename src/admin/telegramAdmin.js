// Egasi uchun Telegram boshqaruvi. FAQAT admin (ADMIN_TELEGRAM_IDS yoki tasdiqlangan Business egasi)
// ishlata oladi; boshqalarga bot umuman javob bermaydi.

const { levelBadge, interestText, SIGNALS } = require("../lead/leads");

const PAGE = 8;
const MODE_LABEL = { BOT_ACTIVE: "🤖 bot", OWNER_MODE: "🧑‍💼 egasi" };
const SENDER_ICON = { customer: "👤", bot: "🤖", owner: "🧑‍💼" };

const HELP =
  "MARK AI boshqaruvi:\n" +
  "/mijozlar [qidiruv] — mijozlar ro'yxati (🔥 yuqori / 🌤 o'rta / ❄️ past ehtimol)\n" +
  "/qiziqqanlar — sotib olish ehtimoli yuqori (🔥) mijozlar\n" +
  "/tarix <id> — mijoz yozishmalari\n" +
  "/owner <id> — suhbatni o'zingiz olasiz (bot jim)\n" +
  "/bot <id> — botni shu mijozda qayta yoqish\n" +
  "/javob <id> <matn> — mijozga javob yuborish (OWNER_MODE yoqiladi)\n" +
  "/auto, /test — Business rejimi (mijozga yuborish / faqat sizga loyiha)\n" +
  "/holat — umumiy holat";

const fmtTime = (ms) => new Date(ms).toISOString().slice(5, 16).replace("T", " ");
const nameOf = (c) => [c.first_name, c.last_name].filter(Boolean).join(" ") || (c.username ? `@${c.username}` : `chat ${c.chat_id}`);
const chan = (c) => (c.channel === "business" ? "Business" : "Telegram");

function createTelegramAdmin({ bot, store, access, business = null, channel = null, log = console, env = process.env }) {
  const say = (chatId, text, opts) => Promise.resolve(bot.sendMessage(chatId, String(text).slice(0, 4000), opts)).catch((e) => log.error("Admin javobi yuborilmadi:", e.message));

  function listView(offset = 0, search = "", level = null) {
    const rows = store.listCustomers({ limit: PAGE + 1, offset, search, level, sortByLead: !!level });
    const more = rows.length > PAGE;
    const page = rows.slice(0, PAGE);
    if (!page.length) return { text: level === "HOT" ? "Hozircha sotib olish ehtimoli yuqori mijoz yo'q." : "Mijozlar topilmadi.", markup: undefined };
    const text = page
      .map((c) => `${levelBadge(c.lead_level)} #${c.id} ${nameOf(c)} [${chan(c)}] ${MODE_LABEL[c.mode]} · ${c.lead_score}/100\n   ${fmtTime(c.last_message_at)} · ${(c.last_text || "").slice(0, 50)}`)
      .join("\n");
    const keyboard = page.map((c) => [{ text: `#${c.id} ${nameOf(c)}`.slice(0, 40), callback_data: `v:${c.id}` }]);
    const nav = [];
    if (offset > 0) nav.push({ text: "⬅️", callback_data: `${level === "HOT" ? "h" : "l"}:${Math.max(offset - PAGE, 0)}` });
    if (more) nav.push({ text: "➡️", callback_data: `${level === "HOT" ? "h" : "l"}:${offset + PAGE}` });
    if (nav.length) keyboard.push(nav);
    return { text, markup: { inline_keyboard: keyboard } };
  }

  function customerView(id) {
    const c = store.getCustomer(id);
    if (!c) return { text: "Mijoz topilmadi." };
    const msgs = store.getMessages(c.id, { limit: 15 });
    let body = msgs
      .map((m) => {
        const content = m.text ? m.text : `[${m.msg_type}]`;
        return `${SENDER_ICON[m.sender]} ${fmtTime(m.created_at)}${m.msg_type === "draft" ? " (loyiha)" : ""}${m.msg_type === "silent" ? ` (bot jim: ${m.note || "sabab yo'q"})` : ""}: ${content}`.slice(0, 400);
      })
      .join("\n");
    while (body.length > 3300) body = body.slice(body.indexOf("\n") + 1);
    let interest = null;
    try { interest = c.lead_interest ? JSON.parse(c.lead_interest) : null; } catch { interest = null; }
    let sig = [];
    try { sig = JSON.parse(c.lead_signals || "[]"); } catch { sig = []; }
    const why = sig.filter((k) => SIGNALS[k] && SIGNALS[k].w > 0).map((k) => SIGNALS[k].label).join("; ");
    const head =
      `#${c.id} ${nameOf(c)}${c.username ? ` @${c.username}` : ""} [${chan(c)}]\nRejim: ${MODE_LABEL[c.mode]}\n` +
      `${levelBadge(c.lead_level)} Sotib olish ehtimoli: ${c.lead_level} (${c.lead_score}/100)\n` +
      (interestText(interest) ? `📱 ${interestText(interest)}\n` : "") +
      (why ? `📌 ${why}\n` : "") + "\n";
    const markup = {
      inline_keyboard: [
        [c.mode === "OWNER_MODE" ? { text: "🤖 Botni yoqish", callback_data: `b:${c.id}` } : { text: "🧑‍💼 Men o'zim yozaman", callback_data: `o:${c.id}` }],
        [{ text: "🔄 Yangilash", callback_data: `v:${c.id}` }, { text: "📋 Ro'yxat", callback_data: "l:0" }],
      ],
    };
    return { text: head + (body || "(xabarlar yo'q)"), markup };
  }

  async function sendToCustomer(c, text) {
    if (c.channel === "business") return business ? business.sendAsOwner(c, text) : false;
    try {
      const sent = await bot.sendMessage(c.chat_id, text);
      store.addMessage({ customerId: c.id, sender: "owner", channel: "telegram", type: "text", text, tgMessageId: sent.message_id });
      return true;
    } catch (error) {
      log.error("Mijozga yuborib bo'lmadi:", error.message);
      return false;
    }
  }

  async function onCommand(msg) {
    if (!msg || !msg.chat || msg.chat.type !== "private" || typeof msg.text !== "string") return;
    if (!msg.from || !access.isAdmin(msg.from.id)) return; // oddiy foydalanuvchi: hech narsa
    const m = msg.text.trim().match(/^\/(\w+)(?:@\w+)?(?:\s+([\s\S]*))?$/);
    if (!m) return;
    const cmd = m[1].toLowerCase();
    const rest = (m[2] || "").trim();
    const chatId = msg.chat.id;

    switch (cmd) {
      case "yordam":
      case "admin":
      case "help":
        return say(chatId, HELP);
      case "mijozlar": {
        const v = listView(0, rest);
        return say(chatId, v.text, v.markup ? { reply_markup: v.markup } : undefined);
      }
      case "qiziqqanlar": {
        const v = listView(0, "", "HOT");
        return say(chatId, v.text, v.markup ? { reply_markup: v.markup } : undefined);
      }
      case "tarix": {
        const v = customerView(rest.split(/\s+/)[0]);
        return say(chatId, v.text, v.markup ? { reply_markup: v.markup } : undefined);
      }
      case "owner":
      case "bot": {
        const c = store.setCustomerMode(rest.split(/\s+/)[0], cmd === "owner" ? "OWNER_MODE" : "BOT_ACTIVE");
        if (!c) return say(chatId, "Mijoz topilmadi. /mijozlar");
        return say(chatId, cmd === "owner" ? `🧑‍💼 #${c.id} ${nameOf(c)}: suhbat sizda, bot jim.` : `🤖 #${c.id} ${nameOf(c)}: bot yana faol (faqat telefon savdosi savollariga javob beradi).`);
      }
      case "javob": {
        const idText = rest.split(/\s+/)[0];
        const text = rest.slice(idText.length).trim();
        const c = store.getCustomer(idText);
        if (!c || !text) return say(chatId, "Format: /javob <id> <matn>");
        store.setCustomerMode(c.id, "OWNER_MODE");
        const ok = await sendToCustomer(c, text);
        return say(chatId, ok ? `✅ Yuborildi (#${c.id}). Suhbat OWNER_MODE'da.` : "⚠️ Yuborib bo'lmadi.");
      }
      case "auto":
      case "test": {
        store.kvSet("business:mode", { value: cmd });
        return say(chatId, cmd === "auto" ? "✅ AVTOMATIK rejim: bot Business mijozlariga javob yuboradi." : "🧪 TEST rejimi: javoblar mijozga yuborilmaydi, faqat sizga keladi.");
      }
      case "holat": {
        const mode = business ? business.getMode() : "-";
        const owner = store.kvGet("business:owner");
        const conn = owner && owner.connectionId ? store.kvGet(`business:connection:${owner.connectionId}`) : null;
        const all = store.listCustomers({ limit: 200 });
        const ownerCount = all.filter((c) => c.mode === "OWNER_MODE").length;
        return say(
          chatId,
          `Business rejimi: ${mode === "auto" ? "AVTOMATIK" : "TEST"}\nBusiness ulanishi: ${conn ? (conn.enabled ? "faol" : "o'chirilgan") : "topilmadi"}\nJavob berish huquqi: ${conn ? (conn.canReply ? "bor" : "YO'Q") : "-"}\nMijozlar: ${all.length} (OWNER_MODE: ${ownerCount})`
        );
      }
      default:
    }
  }

  async function onCallback(query) {
    if (!query || !query.from || !access.isAdmin(query.from.id) || !query.message) {
      if (query && query.id) Promise.resolve(bot.answerCallbackQuery(query.id)).catch(() => {});
      return;
    }
    const [kind, arg] = String(query.data || "").split(":");
    let view = null;
    if (kind === "l") view = listView(Number(arg) || 0);
    else if (kind === "h") view = listView(Number(arg) || 0, "", "HOT");
    else if (kind === "v") view = customerView(arg);
    else if (kind === "o" || kind === "b") {
      const c = store.setCustomerMode(arg, kind === "o" ? "OWNER_MODE" : "BOT_ACTIVE");
      view = c ? customerView(c.id) : { text: "Mijoz topilmadi." };
    }
    Promise.resolve(bot.answerCallbackQuery(query.id)).catch(() => {});
    if (!view) return;
    try {
      await bot.editMessageText(view.text.slice(0, 4000), { chat_id: query.message.chat.id, message_id: query.message.message_id, reply_markup: view.markup });
    } catch (error) {
      if (!/not modified/i.test(error.message)) log.error("Admin tugmasi xatosi:", error.message);
    }
  }

  function attach() {
    bot.on("message", (msg) => onCommand(msg).catch((e) => log.error("Admin buyrug'i xatosi:", e.message)));
    bot.on("callback_query", (q) => onCallback(q).catch((e) => log.error("Admin tugmasi xatosi:", e.message)));
  }

  return { attach, onCommand, onCallback };
}

module.exports = { createTelegramAdmin };
