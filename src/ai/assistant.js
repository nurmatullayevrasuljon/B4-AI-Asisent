// MARK AI suhbat yadrosi. Platformadan mustaqil: adapterlar handleMessage() ni chaqiradi.
//
// Tartib (har bir bosqich "jim turish"ga olib kelishi mumkin):
//   1. Backend filtri (gate): telefon savdosiga tegishli emasmi -> JIM
//   2. AI xabarni tushunadi (faqat tuzilgan ma'lumot qaytaradi)
//   3. AI ham "telefon", "kelishuv emas", "aksessuar emas" desa davom etadi
//   4. Katalog (Billz) + ishonchli kurs -> dollar diapazoni
//   5. Javob shablonlardan tuziladi (AI son yozmaydi), oxirida xavfsizlik tekshiruvi

const { understandMessage } = require("./understand");
const { composeReply, composeChannelReply, detectLang, leaksSensitive, displayBrand, modelTitle, T } = require("./compose");
const { classify, isContextFresh, hasPhoneSignal, norm } = require("../guard/gate");
const { searchModelUnits, searchPostUnits, unitPriceUsd, colorKey, colorLabel, modelKey } = require("../billz/search");
const { parsePost } = require("../channel/post");
const { textSignals } = require("../lead/leads");
const { createMemoryStore } = require("../memory/memoryStore");

const HISTORY_LIMIT = 10;
const RATE_MAX_AGE_MS = 24 * 60 * 60 * 1000; // bundan eski kurs "ishonchsiz" hisoblanadi
const BUDGET_TOLERANCE = 0.2;

const GREETING_REPLY =
  "Assalomu alaykum! Men MARK AI yordamchisiman. Telefon modelini yozing, masalan: iPhone 15 yoki Samsung S21.";

const emptyState = () => ({ brand: "", model: "", storageGb: null, color: "", budgetUsd: null, budgetMode: "around", pending: "", lastPost: null, lastSig: "", repeat: 0, history: [], lastAt: 0 });

const EXPLICIT_BRAND = /\b(?:iphone|apple|ayfon|ifon|samsung|samsun\w*|galaxy|redmi|xiaomi|poco|honor|xonor|realme|oppo|vivo|tecno|infinix|huawei|pixel|nokia|oneplus|motorola)\b/i;

function explicitModelTokens(message) {
  const value = norm(message);
  const found = [];
  const add = (items) => { for (const item of items) if (item && !found.includes(item)) found.push(item); };

  // iPhone oilasi: oddiy raqam ham faqat iPhone/Apple brendi aniq aytilganda model sanaladi.
  if (/\b(?:iphone|apple|ayfon|ifon)\b/.test(value)) {
    add([...value.matchAll(/\b(?:iphone|apple|ayfon|ifon)\s*(\d{1,3}(?:\s*(?:pro\s*max|promax|pro|plus|mini|ultra))?)/g)].map((m) => m[1]));
    add([...value.matchAll(/\b(xr|xs|se)\b/g)].map((m) => m[1]));
  }
  // Samsung S/A/M seriyalari, Note, Honor X seriyasi va brendsiz Pro/Max kabi model yozuvlari.
  add([...value.matchAll(/\b([samfzj]\s*-?\s*\d{1,3}(?:\s*(?:fe|ultra|plus|pro\s*max|promax|pro|\+))?)(?=$|\s|[^\w])/g)].map((m) => m[1]));
  add([...value.matchAll(/\b(z\s*(?:flip|fold)\s*\d{0,1})\b/g)].map((m) => m[1]));
  if (EXPLICIT_BRAND.test(value)) {
    add([...value.matchAll(/\b(?:samsung|galaxy|redmi|xiaomi|poco|honor|xonor|realme|oppo|vivo|tecno|infinix|huawei|pixel|nokia|oneplus|motorola)\s+([a-z]?\d{1,3}[a-z]?(?:\s*(?:pro\s*max|promax|pro|plus|mini|ultra|fe|\+))?)(?!\s*(?:gb|tb|гб|тб))/g)].map((m) => m[1]));
  }
  add([...value.matchAll(/\b(note\s*\d{1,3}(?:\s*(?:pro|plus))?)\b/g)].map((m) => m[1]));
  add([...value.matchAll(/\b(x\d{1,3}[a-z]?)\b/g)].map((m) => m[1]));
  add([...value.matchAll(/\b(\d{1,3}\s*(?:pro\s*max|promax|pro|plus|mini|ultra|fe|\+))(?=$|\s|[^\w])/g)].map((m) => m[1]));

  return found.map((item) => item.trim());
}

function modelMentionedInMessage(message, candidate) {
  const key = modelKey(candidate);
  return !!key && explicitModelTokens(message).some((token) => modelKey(token) === key);
}

// Bot "egasi bog'lansinmi?" deb so'ragandan keyingi qisqa javoblar
const YES = /^(ha|xa|haa|xaa|ha mayli|mayli|xop|xo'p|ok|okey|albatta|bo'ladi|bog'lansin|bog'lang|bog'lan|да|ага|давайте|хорошо|конечно)\b/;
const NO = /^(yo'q|yoq|kerak emas|shart emas|hozir emas|нет|не надо|не нужно)/;
// "shu telefon sotildimi", "bu bormi" kabi e'longa ishora
const POST_REF = /(^|\s)(shu|bu|ushbu|aynan|этот|эта|это|тот)(\s|$)|sotildi|sotilgan|qoldimi|turibdimi|продан|осталс|^(hali |hozir )?(bor ?mi|bormi|bormikan|bor|есть)\??$/;

function createAssistant({
  openai,
  store = createMemoryStore(),
  getPhones = (...a) => require("../billz/catalog").getPhones(...a),
  getUsdRate = (...a) => require("../currency").getUsdRate(...a),
  model = process.env.OPENAI_MODEL || "gpt-4.1-mini",
  now = () => Date.now(),
  log = console,
} = {}) {
  const silent = (reason, extra = {}) => ({ reply: null, silent: reason, ...extra });

  // Ishonchli kurs yoki null (hech qachon taxmin qilinmaydi)
  async function reliableRate() {
    try {
      const r = await getUsdRate();
      if (r && r.rate > 0 && (!r.stale || now() - r.fetchedAt < RATE_MAX_AGE_MS)) return r.rate;
    } catch (error) {
      log.error("Valyuta kursi xatosi:", error.message);
    }
    return null;
  }

  async function run({ channel, userId, text, viaVoice = false, allowGreeting = false }, facts) {
    const key = `${channel}:${userId}`;
    const message = String(text || "").trim();
    if (!message) return silent("bo'sh xabar");

    const state = { ...emptyState(), ...((await store.get(key)) || {}) };
    const fresh = isContextFresh(state, now());
    if (fresh) Object.assign(facts, { brand: state.brand, model: state.model, storageGb: state.storageGb, color: state.color, budgetUsd: state.budgetUsd });

    if (fresh && state.lastPost) Object.assign(facts, { channelPost: true, channelStatus: state.lastPost.status });

    // 0. Bot "egasi bog'lansinmi?" deb so'ragan bo'lsa: "ha" -> egasiga uzatish signali
    if (fresh && state.pending === "contact") {
      const t = norm(message);
      if (t.length <= 40 && (YES.test(t) || NO.test(t))) {
        const wants = YES.test(t);
        if (wants) facts.contactRequested = true;
        state.pending = "";
        await store.set(key, { ...state, lastAt: now() });
        return silent(
          wants ? "mijoz egasi bilan bog'lanishga rozi" : "mijoz bog'lanishni xohlamadi",
          wants ? { ownerNote: `Mijoz ${modelTitle(state.brand, state.model)} bo'yicha do'kon egasi bilan bog'lanishga rozilik berdi. O'zingiz javob bering.` } : {}
        );
      }
      if (t.length <= 40 && /qachon|когда|javob|xabar/.test(t)) {
        return { reply: "Hozircha egaga murojaat yuborilmadi. Agar do'kon egasi siz bilan bog'lanishini xohlasangiz, roziligingizni bildiring.", silent: null };
      }
    }

    // Chegirma/buyurtma bo'yicha egaga uzatilgan so'rovning vaqtini so'rasa, vaqt va'da qilmaymiz.
    if (fresh && state.pending === "owner_review" && /qachon|когда|javob|xabar|yozadi/.test(norm(message))) {
      const reply = detectLang(message) === "ru"
        ? "Точное время ответа назвать не могу: условия должен подтвердить владелец магазина."
        : "Aniq vaqtni ayta olmayman. Chegirma yoki buyurtma shartlarini do'kon egasi tasdiqlashi kerak.";
      state.history.push({ user: message.slice(0, 300), assistant: reply.slice(0, 300) });
      state.history = state.history.slice(-HISTORY_LIMIT);
      state.lastAt = now();
      await store.set(key, state);
      return { reply, silent: null };
    }

    // 1. Backend filtri
    const gate = classify(message, { hasContext: fresh });
    facts.gate = gate.category;
    if (!gate.allow) {
      if (gate.category === "greeting" && allowGreeting) return { reply: GREETING_REPLY, silent: null };
      return silent(`${gate.category}: ${gate.reason}`);
    }

    // 1b. "Shu telefon sotildimi?": oldingi kanal e'loniga ishora (modelni qayta aytmasa)
    if (fresh && state.lastPost && !hasPhoneSignal(norm(message)) && POST_REF.test(norm(message))) {
      return answerPost({ post: { ...state.lastPost.parsed, text: "" }, parsed: state.lastPost.parsed, state, key, message, facts });
    }

    // 2. AI tushunishi
    let u = await understandMessage(openai, {
      model,
      message,
      previous: { brand: fresh ? state.brand : "", model: fresh ? state.model : "", storage_gb: fresh ? state.storageGb : null, color: fresh ? state.color : "", budget_usd: fresh ? state.budgetUsd : null },
      history: fresh ? state.history.slice(-4) : [],
      viaVoice,
    });
    // Suhbat davomida budjet yoki rang aytilgan bo'lsa ("150pulim bor", "qorasidan bormi"), AI adashsa ham bu telefon savdosi
    const nMsg = norm(message);
    const mBud = nMsg.match(/\b(\d{2,4})\s?(\$|dollar|usd|pul\w*)/);
    if (u && u.intent !== "product" && fresh && gate.category === "followup" && !u.negotiation && !u.accessory) {
      // Qisqa kontekst savollari (xotira, rang, batareya, narx, "bu-chi?") AI intent flagiga qaramay davomiy savol.
      u = { ...u, intent: "product", usesPreviousContext: true };
    }
    if (u && !u.budgetAmount && mBud && Number(mBud[1]) >= 30 && Number(mBud[1]) <= 5000) {
      u = { ...u, budgetAmount: Number(mBud[1]), budgetCurrency: "USD" };
    }

    // 3. AI va backend filtri natijasini birlashtirish
    if (!u) return silent("AI xabarni tushunmadi");

    // Aksessuar so'rovlari telefon qidiruvi sifatida qabul qilinmaydi
    if (u.accessory) return silent("AI: aksessuar");

    // Backend xabarni telefon savdosi deb aniqlagan bo'lsa,
    // AI noto'g'ri general deb belgilasa ham davom etamiz.
    if (
      ["phone", "followup", "negotiation"].includes(gate.category) &&
      u.intent !== "product"
    ) {
      u = { ...u, intent: "product" };
    }

    if (u.intent !== "product") return silent("AI: telefon savdosi emas");

    const lang = detectLang(message);
    // Qisqa davomiy savollarda kontekstni faqat AI flagiga bog'l vab qo'ymaymiz.
    const ctx = fresh && (u.usesPreviousContext || gate.category === "followup" || gate.category === "negotiation");
    const explicitModels = explicitModelTokens(message);
    const explicitBrand = EXPLICIT_BRAND.test(norm(message));
    const followupOnly = gate.category === "followup" || (gate.category === "negotiation" && explicitModels.length === 0);
    const brand = ctx && followupOnly && !explicitBrand ? state.brand : (u.brand || (ctx ? state.brand : ""));
    const sameBrand = !state.brand || !brand || norm(brand) === norm(state.brand);
    const aiModel = u.model && modelMentionedInMessage(message, u.model) ? u.model : "";
    const modelText = aiModel || (explicitModels.length === 1 ? explicitModels[0] : "") || (ctx && sameBrand ? state.model : "");
    const storageGb = u.storageGb || (ctx ? state.storageGb : null);
    // Rang: AI aytsa shu; aytmasa xabarning o'zidan ("qorasidan bormi" -> qora); bo'lmasa oldingi tanlov
    const msgColor = colorKey(message);
    // "Qanday ranglar bor?" — umumiy savol: oldin tanlangan rang filtri olib tashlanadi, ro'yxat ko'rsatiladi
    const asksColorList = /ranglar|qanday rang|qaysi rang|какие цвета|какого цвета/.test(norm(message)) && !msgColor && !u.color;
    const color = u.color || (msgColor ? colorLabel(msgColor) : "") || (ctx && !asksColorList ? state.color : "");
    const asksModelList = /qanday model|qanaqa model|qaysi model|qanday telefon|qanaqa telefon|nimalar bor|qanday modell/.test(norm(message));

    const effectiveModel = asksModelList ? "" : modelText;
    Object.assign(facts, { brand: asksModelList ? "" : brand, model: effectiveModel, storageGb: asksModelList ? null : storageGb, color: asksModelList ? "" : color });

    // Chegirma, oxirgi narx yoki buyurtma: katalog narxidan chegirma hisoblamaymiz.
    // So'rovni egaga uzatamiz va mijozga javob vaqti/narxini va'da qilmaymiz.
    if (gate.category === "negotiation" || u.negotiation || u.asksDiscount) {
      const title = modelText ? modelTitle(brand, modelText) : (brand || "telefon");
      const details = [
        storageGb ? `${storageGb}GB` : "",
        color ? colorLabel(colorKey(color)) : "",
      ].filter(Boolean);
      const item = `${title}${details.length ? ` (${details.join(", ")})` : ""}`;
      const reply = lang === "ru"
        ? `Понял. По ${item} скидку или условия заказа должен подтвердить владелец магазина. Я не могу обещать скидку или окончательную цену.`
        : `Tushundim. ${item} bo'yicha chegirma yoki buyurtma shartlarini do'kon egasi tasdiqlashi kerak. Hozircha chegirma yoki yakuniy narxni va'da qila olmayman.`;
      const ownerNote = `Mijoz ${item} bo'yicha chegirma/narx kelishish yoki buyurtma so'ramoqda. Yakuniy narx va shartlarni tasdiqlang.`;
      Object.assign(state, {
        brand, model: modelText, storageGb, color,
        pending: "owner_review",
        lastSig: "", repeat: 0, lastAt: now(),
      });
      state.history.push({ user: message.slice(0, 300), assistant: reply.slice(0, 300) });
      state.history = state.history.slice(-HISTORY_LIMIT);
      await store.set(key, state);
      return { reply, silent: null, ownerNote };
    }

    // 4. Katalog (Billz). Ma'lumot yo'q yoki eski bo'lsa, mavjudlik haqida va'da berilmaydi.
    let phonesResult;
    try {
      phonesResult = await getPhones();
    } catch (error) {
      log.error("Billz katalogini olish xatosi:", error.message);
      phonesResult = null;
    }
    const unavailable = !phonesResult || phonesResult.stale;
    if (unavailable) {
      const reply = T[lang].unavailable;
      return { reply, silent: null, ownerNote: `Katalog ma'lumoti yo'q yoki eskirgan: "${brand} ${modelText}" haqida mijozga javob berilmadi.`, unavailable: true };
    }

    const rate = await reliableRate();

    // Budjet (dollarda): so'mdagi budjet faqat ishonchli kurs bo'lsa aylantiriladi
    let budgetUsd = null;
    let noRate = false;
    if (u.budgetAmount) {
      if (u.budgetCurrency === "USD") budgetUsd = u.budgetAmount;
      else if (rate) budgetUsd = u.budgetAmount / rate;
      else noRate = true;
    } else if (ctx) {
      budgetUsd = state.budgetUsd;
    }

    facts.budgetUsd = budgetUsd;
    // Model so'ralganda budjet faqat shu xabarda aytilgan bo'lsa javobga ta'sir qiladi (har javobda takrorlanmasin)
    const newBudget = u.budgetAmount ? budgetUsd : null;
    const request = { brand: asksModelList ? "" : brand, model: effectiveModel, storageGb: asksModelList ? null : storageGb, budgetUsd: newBudget || budgetUsd, colorAsked: !!msgColor, alternatives: [] };
    if (modelText && newBudget && rate !== undefined) {
      // Budjetga mos BOSHQA modellar (faqat nomlari, narxsiz), budjetga eng yaqinlaridan boshlab
      const cands = [];
      for (const p of phonesResult.phones) {
        if (!p.inStock || modelKey(p.name) === modelKey(modelText)) continue;
        const usd = unitPriceUsd(p, rate);
        if (usd !== null && usd <= newBudget * 1.05) cands.push({ title: modelTitle(p.brand, p.name), usd });
      }
      cands.sort((a, b) => b.usd - a.usd);
      request.alternatives = [...new Set(cands.map((c) => c.title))].slice(0, 3);
    }
    const firstReply = state.history.length === 0;
    const seed = state.history.length + String(userId).length;

    let composed;
    if (modelText) {
      const search = searchModelUnits(phonesResult.phones, { brandText: brand, modelText, storageGb, colorText: color, rate });
      // Narxlar so'mda, lekin kurs yo'q -> hech qanday narx hisoblanmaydi
      const needsRate = search.matched.some((p) => !unitPriceUsd(p, rate)) && !rate;
      facts.modelFound = search.exact.length > 0 && !search.brandUnknown;
      facts.modelMissing = !facts.modelFound;
      composed = composeReply({ message, lang, firstReply, seed, request, search, noRate: needsRate || noRate });
    } else if (budgetUsd) {
      const lo = budgetUsd * (1 - BUDGET_TOLERANCE), hi = u.budgetMode === "max" ? budgetUsd : budgetUsd * (1 + BUDGET_TOLERANCE);
      const pool = phonesResult.phones.filter((p) => p.inStock).filter((p) => {
        const usd = unitPriceUsd(p, rate);
        return usd !== null && usd <= hi && (u.budgetMode === "max" || usd >= lo);
      });
      // const brands = [...new Set(pool.map((p) => displayBrand(p.brand)))].slice(0, 4);
      // composed = composeReply({ message, lang, firstReply, seed, request, budgetBrands: brands, noRate });
      const options = pool
        .map((p) => {
          const usd = unitPriceUsd(p, rate);

          return {
            title: modelTitle(p.brand, p.name),
            usd,
          };
        })
        .filter((p) => p.title && Number.isFinite(p.usd))
        .sort((a, b) => b.usd - a.usd)
        .filter((item, index, array) =>
          array.findIndex((x) => norm(x.title) === norm(item.title)) === index
        )
        .slice(0, 5)
        .map((p) => `${p.title} — $${Math.round(p.usd)}`);

      composed = composeReply({
        message,
        lang,
        firstReply,
        seed,
        request,
        budgetBrands: options,
        noRate,
      });
    } else if (!brand) {
      return { reply: lang === "ru" ? T.ru.askBoth : T.uz.askBoth, silent: null };
    } else {
      composed = composeReply({ message, lang, firstReply, seed, request });
    }

    // Mazmuni bir xil javobni takrorlamaymiz (matn aylantirilgan bo'lsa ham): 1-marta qisqa eslatma, 2-marta jim va egasiga xabar
    const sigNow = [brand, modelText, storageGb || "", color || "", composed.sig || ""].join("|");
    let repeat = composed.sig && state.lastSig === sigNow ? (state.repeat || 0) + 1 : 0;
    if (repeat >= 2) {
      state.repeat = repeat;
      await store.set(key, state);
      return silent("mijoz bir xil savolni takrorlayapti", { ownerNote: "Mijoz bir xil savolni takrorlayapti, bot aylanib qolmasligi uchun jim turdi. O'zingiz javob bering." });
    }
    if (repeat === 1) {
      composed = { text: composed.range ? T[lang].repeatRange(composed.range.min, composed.range.max) : T[lang].repeatNudge, ownerNote: composed.ownerNote, asked: "contact", sig: composed.sig };
    }

    // 5. Oxirgi himoya
    if (leaksSensitive(composed.text)) {
      log.error("Javobda taqiqlangan ma'lumot (so'm/katta son) topildi: javob yuborilmadi.");
      return silent("xavfsizlik tekshiruvi", { ownerNote: "Bot javobi xavfsizlik tekshiruvidan o'tmadi, o'zingiz javob bering." });
    }

    Object.assign(state, { brand, model: modelText, storageGb, color, budgetUsd, budgetMode: u.budgetMode, pending: composed.asked || "", lastPost: null, lastSig: sigNow, repeat, lastAt: now() });
    state.history.push({ user: message.slice(0, 300), assistant: composed.text.slice(0, 300) });
    state.history = state.history.slice(-HISTORY_LIMIT);
    await store.set(key, state);

    return { reply: composed.text, silent: null, ownerNote: composed.ownerNote };
  }

  // Kanal e'loni (forward yoki havola) bo'yicha: bor / boshqa variant / ko'rinmayapti
  async function answerPost({ post, parsed, state, key, message, facts, wantsBuy = false }) {
    if (!parsed || !parsed.valid) {
      return silent("kanal e'loni tushunilmadi", { ownerNote: "Mijoz kanal e'lonini yubordi, lekin telefon sifatida tushunilmadi. O'zingiz ko'ring." });
    }
    if (classify(`${parsed.title}`, {}).category === "accessory") return silent("kanal e'loni: aksessuar");

    Object.assign(facts, { brand: parsed.brand, model: parsed.model, storageGb: parsed.storageGb, color: parsed.color ? colorLabel(colorKey(parsed.color)) : "", channelPost: true });
    const lang = detectLang(message || "");

    let phonesResult;
    try {
      phonesResult = await getPhones();
    } catch (error) {
      log.error("Billz katalogini olish xatosi:", error.message);
      phonesResult = null;
    }
    if (!phonesResult || phonesResult.stale) {
      return { reply: T[lang].unavailable, silent: null, ownerNote: `Katalog yo'q yoki eskirgan: e'londagi ${modelTitle(parsed.brand, parsed.model)} haqida javob berilmadi.`, unavailable: true };
    }

    const r = searchPostUnits(phonesResult.phones, parsed);
    facts.channelStatus = parsed.sold ? "sold_post" : r.status;
    facts.modelFound = r.status === "available" || r.status === "other_variant";
    facts.modelMissing = r.status === "none";

    const composed = composeChannelReply({ lang, post: parsed, status: r.status, variants: r.variants, wantsBuy });
    if (leaksSensitive(composed.text)) return silent("xavfsizlik tekshiruvi");

    Object.assign(state, {
      brand: parsed.brand,
      model: parsed.model,
      storageGb: parsed.storageGb || null,
      color: parsed.color ? colorLabel(colorKey(parsed.color)) : "",
      pending: composed.asked || "",
      lastSig: "",
      repeat: 0,
      lastPost: { status: facts.channelStatus, parsed: { valid: true, title: parsed.title, brand: parsed.brand, model: parsed.model, ramGb: parsed.ramGb, storageGb: parsed.storageGb, color: parsed.color, batteryPercent: parsed.batteryPercent, sold: parsed.sold } },
      lastAt: now(),
    });
    state.history.push({ user: `[kanal e'loni] ${parsed.title}`.slice(0, 300), assistant: composed.text.slice(0, 300) });
    state.history = state.history.slice(-HISTORY_LIMIT);
    await store.set(key, state);
    return { reply: composed.text, silent: null, ownerNote: composed.ownerNote };
  }

  async function handleChannelPost({ channel, userId, post, text = "" }) {
    const facts = {};
    const key = `${channel}:${userId}`;
    const state = { ...emptyState(), ...((await store.get(key)) || {}) };
    const parsed = parsePost(post.text);
    if (post.sold) parsed.sold = true;
    const wantsBuy = textSignals(text || "").has("buyIntent");
    const result = await answerPost({ post, parsed, state, key, message: text, facts, wantsBuy });
    return { ...result, facts };
  }

  // Natijaga `facts` qo'shiladi: sotib olish ehtimolini baholash uchun (model, xotira, budjet, omborda bor-yo'qligi)
  async function handleMessage(args) {
    const facts = {};
    const result = await run(args, facts);
    return { ...result, facts };
  }

  async function reset(channel, userId) {
    await store.delete(`${channel}:${userId}`);
  }

  return { handleMessage, handleChannelPost, reset };
}

module.exports = { createAssistant, GREETING_REPLY };
