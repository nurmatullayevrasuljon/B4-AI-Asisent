// Mijoz xabarini tuzilgan ma'lumotga aylantiradi (brend, model, budjet va h.k.).
// AI faqat tushunadi; narx va qoldiqni u hal qilmaydi.

const SYSTEM = `Sen telefon do'konida mijoz xabarini tahlil qilasan.
Faqat bitta JSON obyekt qaytar, boshqa matn yozma.

Format:
{"intent":"product","brand":"","model":"","storage_gb":null,"color":"","budget_amount":null,"budget_currency":"UZS","budget_mode":"around","cheapest":false,"asks_discount":false,"negotiation":false,"accessory":false,"uses_previous_context":false}

Qoidalar:
- intent: telefon, model, narx, budjet, qoldiq, chegirma yoki tavsiya haqida bo'lsa "product". Salomlashish va boshqa gaplar uchun "general".
- brand: mijoz aytgan brend (iPhone, Samsung, Redmi, Xiaomi, Poco, Honor...). Aytilmagan bo'lsa bo'sh.
- model: brendsiz model nomi, masalan "15 Pro Max", "S24 Ultra", "Note 14 Pro". Oldingi xabarga tayanib aytilsa ham, to'liq model nomini yoz. Aytilmagan bo'lsa bo'sh.
- storage_gb: xotira hajmi GB da (masalan 256). Aytilmagan bo'lsa null.
- color: mijoz so'ragan/aytgan rang o'zbekcha (oq, qora, ko'k, yashil, qizil, binafsha, pushti, oltin, kulrang...). "Oq rangi bormi", "Oqi kerak", faqat "oq" desa ham shu rang. Qo'shimchali shakllarni ham tani: "qorasidan bormi", "oqi", "ko'kidan" = qora / oq / ko'k. Aytilmagan bo'lsa bo'sh.
- budget_amount: son. "7 mln", "7 million", "yetti million" = 7000000 (UZS). "600 dollar", "600$" = 600 (USD). "bir yarim million" = 1500000 (UZS).
- budget_currency: "UZS" yoki "USD". Valyuta aytilmagan kichik son (masalan "150pulim bor", "200 ga") telefon uchun dollar: amount=150, currency=USD.
- budget_mode: "max" — "gacha", "oshmasin", "dan oshmasa". "around" — "atrofida", "taxminan" yoki aniq aytilmagan bo'lsa.
- cheapest: "eng arzon" so'ralsa true.
- asks_discount: chegirma, skidka yoki "arzonroq qilib bering" so'ralsa true.
- negotiation: chegirma, narx kelishish, buyurtma berish, to'lov, rassrochka, yetkazib berish haqida bo'lsa true.
- accessory: aksessuar (quloqchin, g'ilof, zaryadka, soat va h.k.) haqida bo'lsa true.
- intent "product" faqat TELEFON sotib olish haqida bo'lsin. Shaxsiy yoki do'konga aloqasiz gaplar "general".
- uses_previous_context: xabar oldingi gapga tayanib tursa true (masalan faqat budjet aytilgan yoki "boshqa rangi bormi"). Mustaqil yangi savol bo'lsa false.
- Aytilmagan narsani o'ylab topma.
- voice_transcript true bo'lsa, matn ovozdan avtomatik olingan va xato bo'lishi mumkin: noaniq model yoki budjetni taxmin qilma, o'sha maydonni bo'sh qoldir.`;

function extractJson(text) {
  const raw = String(text || "")
    .trim()
    .replace(/^```(?:json)?/i, "")
    .replace(/```$/, "")
    .trim();
  const start = raw.indexOf("{");
  const end = raw.lastIndexOf("}");
  if (start < 0 || end <= start) return null;
  try {
    return JSON.parse(raw.slice(start, end + 1));
  } catch {
    return null;
  }
}

function sanitize(o) {
  const text = (v) => String(v ?? "").trim().slice(0, 40);
  const currency = String(o.budget_currency || "UZS").toUpperCase() === "USD" ? "USD" : "UZS";

  let amount = Number(o.budget_amount);
  if (!Number.isFinite(amount) || amount <= 0) amount = null;
  // "150pulim bor" kabi kichik son (so'm/mln aytilmagan) telefon uchun dollar hisoblanadi
  let curr = currency;
  if (amount !== null && curr === "UZS" && amount >= 30 && amount <= 5000) curr = "USD";
  // Telefon uchun mantiqsiz budjetlar e'tiborga olinmaydi
  if (amount !== null && curr === "UZS" && amount < 100000) amount = null;
  if (amount !== null && curr === "USD" && amount > 5000) amount = null;

  let storage = Number(o.storage_gb);
  if (!Number.isInteger(storage) || storage <= 0 || storage > 2048) storage = null;

  return {
    intent: o.intent === "product" ? "product" : "general",
    brand: text(o.brand),
    model: text(o.model),
    storageGb: storage,
    color: text(o.color),
    budgetAmount: amount,
    budgetCurrency: curr,
    budgetMode: o.budget_mode === "max" ? "max" : "around",
    cheapest: o.cheapest === true,
    asksDiscount: o.asks_discount === true,
    negotiation: o.negotiation === true,
    accessory: o.accessory === true,
    usesPreviousContext: o.uses_previous_context === true,
  };
}

async function understandMessage(openai, { model, message, previous, history, viaVoice = false }) {
  const response = await openai.responses.create({
    model,
    instructions: SYSTEM,
    input: JSON.stringify({
      current_message: message,
      voice_transcript: viaVoice,
      previous_request: previous,
      recent_history: history,
    }),
  });

  const parsed = extractJson(response.output_text);
  return parsed ? sanitize(parsed) : null;
}

module.exports = { understandMessage, extractJson, sanitize };
