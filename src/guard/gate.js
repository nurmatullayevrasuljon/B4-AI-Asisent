// Backend filtri: AI'ga yuborishdan OLDIN xabar telefon savdosiga tegishli ekanini tekshiradi.
// Ishonchli aniqlanmasa, bot JIM turadi. AI promptiga ishonilmaydi.

const norm = (text) =>
  String(text || "")
    .toLowerCase()
    .replace(/[ʻʼ’‘`´]/g, "'")
    .replace(/ё/g, "е")
    .replace(/\s+/g, " ")
    .trim();

// Aksessuar va boshqa tovarlar -> egasi javob beradi
const ACCESSORY = /quloqchin|naushnik|наушник|airpods?|aerpods|buds\b|pods\b|g'?ilof|gilof|чехол|chehol|\bcase\b|zaryad|зарядк|adapter|адаптер|kabel|кабель|cable|power ?bank|павербанк|himoya ?(oyna|plyonka)|steklo|стекло|plyonka|пленк|\bsoat|smart ?watch|watch\b|часы|aksessuar|аксессуар|kolonka|колонк|\bmouse\b|sichqoncha|klaviatura|planshet|ipad|tablet|планшет|noutbuk|ноутбук|laptop|macbook/;

// Narx kelishish, chegirma, buyurtma, to'lov, yetkazish -> egasi javob beradi
const NEGOTIATION =
  /chegirma|skidka|скидк|arzonroq|arzon ?qil|pastroq ?qil|tushirib|tushiring|kelishamiz|kelishib|kelishay|торг|oxirgi ?narx|so'?nggi ?narx|последн\w* ?цен|bo'?lib ?to'?la|nasiya|rassrochka|рассрочк|kredit|кредит|buyurtma|zakaz|заказ|bron\b|брон|to'?lov|tolov|оплат|предоплат|olaman\b|olib ?ketaman|olib ?qo'?yaman|беру\b|возьму|оформ|yetkazib|dostavka|доставк|kafolat|гарантия|obmen|almashtir|обмен|trade ?in/;

// IMEI/seriya so'rovi -> hech qachon avtomatik
const SENSITIVE = /imei|imek|imey|seriya|serial|серийн|имей|имек/;

const BRAND =
  /iphone|\biph\b|ayfon|ifon|айфон|apple|samsung|samsun|samsug|самсунг|galaxy|redmi|редми|xiaomi|сяоми|ксиоми|poco|поко|honor|хонор|realme|oppo|vivo|tecno|infinix|huawei|pixel|nokia|oneplus|телефон|telefon|telifon|smartfon|смартфон|mobil/;

// Model ko'rinishlari: s21, a54, note 14, 15 pro max, 13 mini, z flip
const MODEL = [
  /\b(s|a|m|f|z|j)\s?-?\d{1,2}\s?(fe|ultra|plus|\+|5g)?\b/,
  /\bnote\s?\d{1,2}/,
  /\b(1[0-7]|[6-9]|x[rs]?)\s?(pro\s?max|promax|pro|plus|\+|mini|ultra)\b/,
  /\bz\s?(flip|fold)/,
  /\b(se|xr|xs)\b/,
];

const ASK_WORDS =
  /bormi|bor ?mi|bor\b|mavjud|qancha|necha|narx|turadi|so'?m\b|\bsum\b|dollar|\$|usd|mln|million|budjet|byudjet|есть|сколько|цена|стоит|наличи|нужен|нужна|kerak|olmoqchi|sotib|xotira|\d\s?gb|гб|память|rang|цвет|batareya|batareyka|akkum|аккум|состояни|yomkost|holati|sifati|originalmi|yangimi|ishlatilgan|новый|б\/у|sotildi|sotilgan|qoldimi|turibdimi|продан|осталс/;

const STORAGE = /\b(16|32|64|128|256|512|1024|1)\s?(gb|гб|tb|тб)?\b/;
const COLOR = /qora|oq\b|ko'?k|qizil|kulrang|oltin|yashil|pushti|binafsha|black|white|blue|red|gold|silver|green|titan|чёрн|черн|бел|син|золот|сер/;

const GREETING = /^(assalomu alaykum|assalom|salom|salam|hello|hi\b|hey|привет|здравствуйте|здраствуйте|добрый|доброе|ассалому|ассалом|салом|hayrli)/;

const CONTEXT_TTL_MS = 24 * 60 * 60 * 1000;

function hasPhoneSignal(t) {
  return BRAND.test(t) || MODEL.some((r) => r.test(t));
}

/**
 * classify(text, { hasContext })
 * -> { allow: boolean, category, reason }
 * category: phone | followup | greeting | accessory | negotiation | sensitive | unrelated | empty
 * greeting allow=false; kanal xohlasa o'zi javob beradi (faqat oddiy Telegram).
 */
function classify(text, { hasContext = false } = {}) {
  const t = norm(text);
  if (!t) return { allow: false, category: "empty", reason: "bo'sh xabar" };

  if (SENSITIVE.test(t)) return { allow: false, category: "sensitive", reason: "IMEI/seriya so'rovi" };
  if (ACCESSORY.test(t)) return { allow: false, category: "accessory", reason: "aksessuar yoki boshqa tovar" };

  // const phone = hasPhoneSignal(t);
  const BUDGET_SIGNAL = /(?:\d{2,4}\s*(?:\$|usd|dollar)|\$\s*\d{2,4}|\d{1,3}\s*(?:mln|million))/i;

  const BUYING_INTENT = /qanaqa telefon|qanday telefon|telefon kerak|telefon olmoqchi|telefon olaman|telefon olsam|telefon bormi|telefonlar bormi|smartfon kerak|mobil telefon/i;

  const phone =
    hasPhoneSignal(t) ||
    BUDGET_SIGNAL.test(t) ||
    BUYING_INTENT.test(t);
  // Chegirma/buyurtma so'rovi telefon modeli bilan yoki mavjud suhbat kontekstida bo'lsa,
  // uni jim bloklamaymiz: assistant xavfsiz javob beradi va egaga tasdiqlash uchun uzatadi.
  if (NEGOTIATION.test(t)) {
    if (phone || hasContext) return { allow: true, category: "negotiation", reason: "telefon bo'yicha egaga uzatiladigan so'rov" };
    return { allow: false, category: "negotiation", reason: "mahsulot konteksti aniqlanmadi" };
  }
  if (phone) return { allow: true, category: "phone", reason: "telefon belgisi bor" };

  if (hasContext && t.length <= 120 && (ASK_WORDS.test(t) || STORAGE.test(t) || COLOR.test(t) || /\d/.test(t) || /qachon|когда|javob|xabar/.test(t))) {
    return { allow: true, category: "followup", reason: "oldingi telefon suhbatining davomi" };
  }

  if (GREETING.test(t) && t.length <= 40) return { allow: false, category: "greeting", reason: "faqat salomlashish" };

  return { allow: false, category: "unrelated", reason: "telefon savdosiga aloqasi aniqlanmadi" };
}

const isContextFresh = (state, now = Date.now()) =>
  !!state && !!(state.brand || state.model) && typeof state.lastAt === "number" && now - state.lastAt < CONTEXT_TTL_MS;

module.exports = { classify, norm, isContextFresh, hasPhoneSignal, CONTEXT_TTL_MS };
