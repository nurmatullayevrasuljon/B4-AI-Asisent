// Mijozning sotib olish ehtimolini (lead) baholash va yuqori ehtimolli mijozni egasiga uzatish.
//
// Baholash QOIDALARGA asoslangan (tushunarli va qo'shimcha AI xarajatisiz): har bir "belgi"
// (masalan: aniq model, narx so'radi, do'konga kelmoqchi) mijoz uchun BIR MARTA hisoblanadi.
//   COLD < 30 <= WARM < LEAD_HOT_SCORE(55) <= HOT
// HOT bo'lganda: egasiga xabar (sabablari bilan), suhbat egasiga uzatiladi (OWNER_MODE).

const { norm, hasPhoneSignal } = require("../guard/gate");
const { modelTitle } = require("../ai/compose");

const SIGNALS = {
  model: { w: 12, label: "aniq telefon modelini aytdi" },
  inStock: { w: 10, label: "so'ragan modeli omborda bor" },
  storage: { w: 8, label: "xotira hajmini aytdi" },
  color: { w: 4, label: "rang so'radi" },
  budget: { w: 10, label: "budjetini aytdi" },
  priceAsk: { w: 12, label: "narx so'radi" },
  exactPrice: { w: 10, label: "aniq narxni so'radi" },
  buyIntent: { w: 45, label: "sotib olish / buyurtma niyatini bildirdi" },
  visit: { w: 35, label: "do'konga kelmoqchi yoki manzil so'radi" },
  payment: { w: 14, label: "to'lov shartlarini so'radi" },
  negotiation: { w: 14, label: "narx kelishmoqchi / chegirma so'radi" },
  delivery: { w: 10, label: "yetkazib berishni so'radi" },
  urgency: { w: 15, label: "shoshilyapti (bugun / hozir)" },
  tradein: { w: 8, label: "eski telefonini almashtirmoqchi" },
  notInStock: { w: -15, label: "so'ragan modeli omborda yo'q" },
  channelPost: { w: 15, label: "kanaldagi e'lon bo'yicha so'radi" },
  availAsk: { w: 6, label: "telefon turibdimi/sotildimi deb so'radi" },
  contactRequest: { w: 45, label: "egasi bilan bog'lanishga rozi bo'ldi" },
};
const ENGAGE_PER_MSG = 3;
const ENGAGE_MAX = 12;

const RX = {
  buyIntent: /sotib ?olaman|sotib ?olmoqchi|olmoqchiman|olaman\b|olib ?ketaman|olib ?qo'?yaman|bron\b|брон|zakaz|buyurtma|заказ|беру\b|возьму|хочу купить|оформ/,
  visit: /kelaman|kelsam|kelib ?(ko'?raman|ketaman)|do'?kon(ga|ingiz)|manzil|lokatsiya|location|qayerda|adres|адрес|где (вы|находитесь)|приеду|подъеду|заеду|soat nechagacha|ish vaqti|ochiqmisiz|boraman|borsam|bormoqchi/,
  payment: /to'?lov|tolov|nasiya|rassrochka|рассрочк|kredit|кредит|karta|naqd|оплат|предоплат|bo'?lib ?to'?la|payme|click\b|uzum/,
  negotiation: /chegirma|skidka|скидк|arzonroq|kelishamiz|kelishib|торг|oxirgi ?narx|so'?nggi ?narx|pastroq|tushir/,
  delivery: /yetkazib|dostavka|доставк|курьер/,
  urgency: /bugun|hozir\b|hoziroq|ertaga|shoshil|tezroq|срочно|сегодня|завтра|сейчас/,
  tradein: /almashtir|obmen|обмен|trade ?in|eski telefon|старый телефон/,
  priceAsk: /qancha|necha ?pul|narx|turadi|цена|сколько|стоит|\$|dollar|mln|million/,
  exactPrice: /aniq ?narx|точн\w* ?цен|oxirgi ?narx/,
  color: /\brang|цвет|qora|oq\b|ko'?k\b|qizil|kulrang|oltin|yashil|pushti|black|white|blue|titan/,
  availAsk: /sotildi|sotilgan|qoldimi|turibdimi|bormi|продан|осталс|в наличии|есть\b/,
  budget: /\d+\s?(dollar|\$|usd|mln|million|ming)|byudjet|budjet|бюджет/,
};

function textSignals(text) {
  const t = norm(text);
  const out = new Set();
  for (const [key, rx] of Object.entries(RX)) if (rx.test(t)) out.add(key);
  if (hasPhoneSignal(t)) out.add("model");
  return out;
}

function factSignals(facts = {}) {
  const out = new Set();
  if (facts.model) out.add("model");
  // Kanal e'lonidagi xotira va rang mijozning o'z so'zi emas: ball bermaydi (faqat mijoz o'zi aytsa, matndan olinadi)
  if (facts.storageGb && !facts.channelPost) out.add("storage");
  if (facts.budgetUsd) out.add("budget");
  if (facts.color && !facts.channelPost) out.add("color");
  if (facts.channelPost) out.add("channelPost");
  if (facts.contactRequested) out.add("contactRequest");
  if (facts.modelFound) out.add("inStock");
  if (facts.modelMissing) out.add("notInStock");
  return out;
}

function levelFor(score, hot) {
  return score >= hot ? "HOT" : score >= 30 ? "WARM" : "COLD";
}

function computeScore(signalKeys, customerMessages) {
  let score = 0;
  for (const k of signalKeys) score += (SIGNALS[k] && SIGNALS[k].w) || 0;
  score += Math.min(Math.max(customerMessages - 1, 0) * ENGAGE_PER_MSG, ENGAGE_MAX);
  return Math.max(0, Math.min(100, score));
}

// Ball qayerdan chiqqanini ko'rsatadi: [{label, points}]
function breakdown(signalKeys, customerMessages) {
  const rows = [...signalKeys].filter((k) => SIGNALS[k]).map((k) => ({ label: SIGNALS[k].label, points: SIGNALS[k].w }));
  const engage = Math.min(Math.max(customerMessages - 1, 0) * ENGAGE_PER_MSG, ENGAGE_MAX);
  if (engage > 0) rows.push({ label: "suhbat davom etmoqda", points: engage });
  return rows.sort((a, b) => b.points - a.points);
}

const parse = (v, fallback) => {
  try {
    return v ? JSON.parse(v) : fallback;
  } catch {
    return fallback;
  }
};

function interestText(interest) {
  if (!interest) return "";
  return [interest.title, interest.storageGb ? `${interest.storageGb}GB` : "", interest.budgetUsd ? `budjet ≈ $${Math.round(interest.budgetUsd / 10) * 10}` : ""].filter(Boolean).join(" · ");
}

const clip = (t, n) => (t && t.length > n ? `${t.slice(0, n)}…` : t || "");
const nameOf = (c) => [c.first_name, c.last_name].filter(Boolean).join(" ") || (c.username ? `@${c.username}` : `chat ${c.chat_id}`);

function levelBadge(level) {
  return level === "HOT" ? "🔥" : level === "WARM" ? "🌤" : "❄️";
}

function createLeadTracker({ store, access = null, env = process.env, log = console, now = () => Date.now() }) {
  const hotScore = Number(env.LEAD_HOT_SCORE) || 55;
  const autoHandoff = env.LEAD_AUTO_HANDOFF !== "false";
  const sendAck = env.LEAD_ACK_MESSAGE !== "false";

  /**
   * Mijoz xabaridan keyin chaqiriladi. facts: assistant.handleMessage() qaytargan ma'lumot.
   * quiet=true (OWNER_MODE): ball yangilanadi, lekin egasiga qayta xabar yuborilmaydi.
   * Qaytaradi: { score, level, justHot, handedOff, ack }
   */
  async function track({ bot = null, customer, text, facts = {}, quiet = false }) {
    const fresh = store.getCustomer(customer.id) || customer;
    const keys = new Set(parse(fresh.lead_signals, []));
    for (const k of textSignals(text)) keys.add(k);
    for (const k of factSignals(facts)) keys.add(k);
    // Model bor/yo'q belgisi bir-biriga zid bo'lmasin: oxirgi holat hisobga olinadi
    if (facts.modelFound) keys.delete("notInStock");
    if (facts.modelMissing) keys.delete("inStock");

    const count = store.countCustomerMessages(fresh.id);
    const score = computeScore(keys, count);
    const level = levelFor(score, hotScore);

    const prev = parse(fresh.lead_interest, {});
    const interest = {
      title: facts.model ? modelTitle(facts.brand, facts.model) : prev.title || "",
      storageGb: facts.storageGb || prev.storageGb || null,
      budgetUsd: facts.budgetUsd || prev.budgetUsd || null,
    };

    const justHot = level === "HOT" && fresh.lead_level !== "HOT";
    const updated = store.updateLead(fresh.id, {
      score,
      level,
      signals: [...keys],
      interest,
      notifiedAt: justHot && !quiet ? now() : undefined,
    });

    let handedOff = false;
    let ack = false;
    if (justHot && !quiet) {
      if (autoHandoff && updated.mode !== "OWNER_MODE") {
        store.setCustomerMode(updated.id, "OWNER_MODE");
        handedOff = true;
      }
      ack = sendAck && handedOff;
      if (access && bot) {
        const rows = breakdown(keys, count);
        const raw = rows.reduce((a, r) => a + r.points, 0);
        const statusLine =
          facts.channelStatus === "available" ? "✅ omborda BOR"
          : facts.channelStatus === "other_variant" ? "⚠️ aynan shu variant ko'rinmayapti, boshqa varianti bor"
          : facts.channelStatus === "none" ? "❌ omborda ko'rinmayapti (sotilgan bo'lishi mumkin)"
          : facts.channelStatus === "sold_post" ? "❌ e'londa sotilgan deb belgilangan"
          : "";
        const lines = [
          "🔥 Mijoz sotib olishga tayyor ko'rinadi",
          `👤 ${nameOf(updated)}${updated.username ? ` (@${updated.username})` : ""} · ${updated.channel === "business" ? "Telegram Business" : "Telegram bot"}`,
          interestText(interest) ? `📱 Qiziqishi: ${interestText(interest)}` : null,
          facts.channelPost ? `📣 Kanal e'loni bo'yicha so'radi${statusLine ? `: ${statusLine}` : ""}` : null,
          `💬 Oxirgi xabar: «${clip(text, 200)}»`,
          "",
          `📊 Qiziqish balli: ${score}/100${raw > 100 ? ` (jami ${raw}, eng ko'pi 100)` : ""}. Bu foiz emas: qoidalar bo'yicha ball, ${hotScore} dan yuqori = 🔥`,
          ...rows.map((r) => `   ${r.points >= 0 ? "+" : ""}${r.points}  ${r.label}`),
          "",
          handedOff ? "✅ Suhbat sizga uzatildi: bot endi bu mijozga javob bermaydi." : "ℹ️ Bot hali ham javob berishi mumkin.",
          `Tarix: /tarix ${updated.id}`,
        ].filter((l) => l !== null);
        await access.notifyAdmins(bot, lines.join("\n"), {
          markup: { inline_keyboard: [[{ text: "📜 Tarix", callback_data: `v:${updated.id}` }, { text: "🤖 Botni yoqish", callback_data: `b:${updated.id}` }]] },
        });
      }
    }
    return { score, level, justHot, handedOff, ack, signals: [...keys] };
  }

  return { track, hotScore };
}

module.exports = { createLeadTracker, textSignals, factSignals, computeScore, breakdown, levelFor, levelBadge, interestText, SIGNALS };
