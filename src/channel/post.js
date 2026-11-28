// Telegram kanal e'lonini (masalan: "#Samsung S 23+ / 📊8/256GB / 🖌Green / 🔸349💵") tushunish.
// Manbalar: mijoz kanaldan FORWARD qilgan xabar, t.me havolasi, yoki bot admin bo'lgan kanalning o'z postlari.

const BRANDS = ["samsung", "iphone", "apple", "xiaomi", "redmi", "poco", "honor", "realme", "oppo", "vivo", "tecno", "infinix", "huawei", "google", "pixel", "nokia", "oneplus", "motorola", "zte"];

// Kanal egalari ko'p yozadigan imlo xatolari: "Xonor" -> Honor va h.k.
const BRAND_ALIAS = { xonor: "Honor", honer: "Honor", hanor: "Honor", honor: "Honor", ayfon: "iPhone", iphon: "iPhone", ifon: "iPhone", samsunq: "Samsung", samsug: "Samsung", sasmung: "Samsung", redme: "Redmi", xiomi: "Xiaomi", ksiaomi: "Xiaomi" };
// Sarlavhada model tugab, e'lon so'zlari boshlanadigan joy
const TITLE_STOP = /^(yangi\w*|new\w*|ideal|sotildi\w*|sotilgan|smartfon\w*|korish|ko'rish|uchun|chegirma|narxi)$/i;

function cleanTitle(raw) {
  const tokens = String(raw || "")
    .replace(/[^\p{L}\p{N}\s+.\-]/gu, " ") // emoji va belgilar olib tashlanadi
    .split(/\s+/)
    .filter(Boolean);
  const out = [];
  for (const tok of tokens) {
    if (TITLE_STOP.test(tok) && out.length >= 2) break;
    out.push(tok);
    if (out.length >= 6) break;
  }
  if (out.length) out[0] = BRAND_ALIAS[out[0].toLowerCase()] || out[0];
  return out.join(" ");
}

const strip = (s) => String(s || "").replace(/[\uFE0F\u200B]/g, "");

function parsePost(text) {
  const raw = strip(text);
  if (!raw.trim()) return { valid: false };

  // Sarlavha: birinchi #hashtag qatori ("#Samsung  S 23+")
  let title = "";
  const h = raw.match(/#\s*([^\n#]{2,60})/);
  if (h) title = cleanTitle(h[1]);
  if (!title) {
    const brandLine = raw.split("\n").find((l) => BRANDS.some((b) => l.toLowerCase().includes(b)));
    if (brandLine) title = cleanTitle(brandLine);
  }

  let brand = "";
  let model = "";
  if (title) {
    const parts = title.split(" ");
    brand = parts[0];
    model = parts.slice(1).join(" ").trim();
    // "iPhone14" yoki faqat model yozilgan bo'lsa
    if (!model && /^iphone\d/i.test(brand)) {
      model = brand.replace(/^iphone/i, "");
      brand = "iPhone";
    }
  }

  let ramGb = null;
  let storageGb = null;
  const mem = raw.match(/(\d{1,2})\s*\/\s*(\d{2,4})\s*(gb|tb|гб)?/i);
  if (mem) {
    ramGb = Number(mem[1]);
    storageGb = Number(mem[2]);
    if (/tb/i.test(mem[3] || "") || storageGb <= 4) storageGb *= 1024;
  } else {
    const one = raw.match(/(\d{2,4})\s*(gb|гб)\b/i);
    if (one) storageGb = Number(one[1]);
  }

  const colorLine = raw.match(/🖌\s*([^\n]+)/) || raw.match(/\b(?:rang|цвет|color)\s*[:\-]\s*([^\n]+)/i);
  const color = colorLine ? colorLine[1].trim().slice(0, 30) : "";

  // Batareya foizi: "80%", "🔋80%" yoki "Batareya: 80%".
  // 8000mAh kabi sig'im qiymatlari foiz sifatida qabul qilinmaydi.
  const batteryMatch =
    raw.match(/(?:batareya|battery|akkum(?:ulyator)?|акб|состояни\w*)\s*[:\-]?\s*(\d{1,3})\s*%/i) ||
    raw.match(/🔋\s*(\d{1,3})\s*%/);
  const batteryPercent = batteryMatch ? Number(batteryMatch[1]) : null;

  const price = raw.match(/(\d{2,4})\s*💵/) || raw.match(/🔸\s*(\d{2,4})/) || raw.match(/(\d{2,4})\s*\$/);
  const priceUsd = price ? Number(price[1]) : null;

  const sold = /sotildi|sotilgan|продан|\bsold\b/i.test(raw);

  return { valid: !!(brand && model), title, brand, model, ramGb, storageGb, color, batteryPercent, priceUsd, sold };
}

// Mijoz xabaridan: kanaldan forward qilinganmi? Qaytaradi { text, post }
function forwardChannel(msg) {
  const fo = msg.forward_origin;
  if (fo && fo.type === "channel" && fo.chat) {
    return { chatId: fo.chat.id, username: fo.chat.username || null, title: fo.chat.title || null, messageId: fo.message_id || null };
  }
  const fc = msg.forward_from_chat;
  if (fc && fc.type === "channel") {
    return { chatId: fc.id, username: fc.username || null, title: fc.title || null, messageId: msg.forward_from_message_id || null };
  }
  return null;
}

function extractIncoming(msg) {
  const own = typeof msg.text === "string" ? msg.text : "";
  const cap = typeof msg.caption === "string" ? msg.caption : "";
  const fwd = forwardChannel(msg);
  if (fwd && (own || cap)) return { text: "", post: { source: "forward", ...fwd, text: own || cap } };

  // Mijoz e'longa JAVOB (reply) sifatida yozgan: "Bormi" -> e'lon shu xabarning ichida
  const rep = msg.reply_to_message;
  if (rep && (own || cap)) {
    const repText = (typeof rep.text === "string" ? rep.text : "") || (typeof rep.caption === "string" ? rep.caption : "");
    if (repText && parsePost(repText).valid) {
      return { text: own || cap, post: { source: "reply", ...(forwardChannel(rep) || {}), text: repText } };
    }
  }
  return { text: own || cap, post: null };
}

// "https://t.me/b4mobile/1234" -> { username, messageId } (yopiq kanal t.me/c/... o'qilmaydi)
function parseTmeLink(text) {
  const m = String(text || "").match(/(?:https?:\/\/)?t\.me\/([A-Za-z][A-Za-z0-9_]{3,31})\/(\d{1,9})/i);
  if (!m) return null;
  return { username: m[1], messageId: Number(m[2]) };
}

const decode = (s) =>
  s
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#0?39;/g, "'")
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)));

// Ommaviy kanal postini t.me embed sahifasidan o'qiydi (faqat ochiq kanallar; xato bo'lsa null)
async function fetchEmbedPost({ username, messageId }, { fetchImpl = globalThis.fetch, timeoutMs = 5000 } = {}) {
  try {
    const url = `https://t.me/${encodeURIComponent(username)}/${Number(messageId)}?embed=1&mode=tme`;
    const res = await fetchImpl(url, { signal: AbortSignal.timeout(timeoutMs), headers: { "user-agent": "Mozilla/5.0" } });
    if (!res.ok) return null;
    const html = await res.text();
    const m = html.match(/<div class="tgme_widget_message_text[^"]*"[^>]*>([\s\S]*?)<\/div>/);
    if (!m) return null;
    const text = decode(m[1].replace(/<br\s*\/?>/gi, "\n").replace(/<[^>]+>/g, "")).trim();
    return text || null;
  } catch {
    return null;
  }
}

// Mijoz xabarini tahlil qiladi: forward qilingan e'lon yoki t.me havolasi bo'lsa `post` qaytaradi.
// text = mijozning O'Z so'zlari (e'lon matni emas).
async function resolveIncoming(msg, { store = null, fetchImpl = globalThis.fetch } = {}) {
  const inc = extractIncoming(msg);
  if (inc.post) {
    const p = inc.post;
    if (store && p.messageId) {
      const row = store.getChannelPost({ chatId: p.chatId, username: p.username, messageId: p.messageId });
      if (row && row.marked_sold) p.sold = true;
    }
    return inc;
  }
  const link = parseTmeLink(inc.text);
  if (link) {
    let row = store ? store.getChannelPost({ username: link.username, messageId: link.messageId }) : null;
    let text = row ? row.text : null;
    if (!text) text = await fetchEmbedPost(link, { fetchImpl });
    if (text) {
      const rest = inc.text.replace(/(?:https?:\/\/)?t\.me\/[A-Za-z][A-Za-z0-9_]{3,31}\/\d{1,9}\S*/i, "").trim();
      return { text: rest, post: { source: "link", username: link.username, messageId: link.messageId, text, sold: !!(row && row.marked_sold) } };
    }
  }
  return inc;
}

// Bot admin bo'lgan kanaldagi postlarni bazaga yozadi (havolalarni aniqlash va "sotildi" belgisi uchun)
function attachChannelCollector(bot, { store, env = process.env, log = console }) {
  const only = String(env.CHANNEL_IDS || "").split(/[,\s]+/).filter(Boolean);
  const save = (p) => {
    try {
      if (!p || !p.chat) return;
      if (only.length && !only.includes(String(p.chat.id)) && !only.includes(String(p.chat.username || ""))) return;
      const text = p.text || p.caption || "";
      if (!text) return;
      store.upsertChannelPost({ chatId: p.chat.id, username: p.chat.username || null, messageId: p.message_id, text, markedSold: parsePost(text).sold });
    } catch (error) {
      log.error("Kanal postini saqlash xatosi:", error.message);
    }
  };
  bot.on("channel_post", save);
  bot.on("edited_channel_post", save);
  return { save };
}

module.exports = { resolveIncoming, attachChannelCollector, parsePost, extractIncoming, forwardChannel, parseTmeLink, fetchEmbedPost, BRANDS };
