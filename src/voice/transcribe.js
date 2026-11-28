// Ovozli xabarni matnga aylantirish (OpenAI speech-to-text).
// Telegram fayl havolasida bot tokeni bor, shuning uchun havola hech qachon logga yozilmaydi.
// Asosiy model ishlamasa, avtomatik zaxira model (whisper-1) sinab ko'riladi.

const { toFile } = require("openai");

const MAX_BYTES = 10 * 1024 * 1024;
const FALLBACK_MODEL = "whisper-1";
const PROMPT =
  "Do'kon mijozi telefon haqida o'zbek yoki rus tilida so'rayapti. Masalan: \"Assalomu alaykum, Samsung S21 bormi?\", " +
  "\"айфон 15 про сколько стоит\", \"256 lik qora rangi bormi\", \"necha pul turadi\". " +
  "Brendlar: iPhone, Samsung, Redmi, Xiaomi, Poco, Honor. Narx dollar yoki so'mda: 200 dollar, 5 million. Xotira: 64, 128, 256, 512 GB.";
const TOO_LONG_NOTICE = "Ovozli xabar juda uzun. Iltimos, qisqaroq yuboring yoki yozib yuboring.";

class VoiceError extends Error {
  constructor(message, userMessage) {
    super(message);
    this.userMessage = userMessage || null; // mijozga ko'rsatsa bo'ladigan xabar
  }
}

const describe = (error) => `${error.status ? `HTTP ${error.status}: ` : ""}${String(error.message).slice(0, 300)}`;

function createTranscriber({ openai, bot, env = process.env, log = console }) {
  const primary = env.TRANSCRIBE_MODEL || "gpt-4o-transcribe";
  const models = [...new Set([primary, FALLBACK_MODEL])];
  const language = env.TRANSCRIBE_LANGUAGE || "";
  const maxSeconds = Number(env.VOICE_MAX_SECONDS) || 120;

  async function download(fileId) {
    const url = await bot.getFileLink(fileId); // tokenli havola: logga yozilmaydi
    const response = await fetch(url, { signal: AbortSignal.timeout(20000) });
    if (!response.ok) throw new VoiceError(`Ovoz fayli yuklab olinmadi: HTTP ${response.status}`);
    const declared = Number(response.headers.get("content-length") || 0);
    if (declared > MAX_BYTES) throw new VoiceError("Ovoz fayli juda katta", TOO_LONG_NOTICE);
    const buffer = Buffer.from(await response.arrayBuffer());
    if (buffer.length > MAX_BYTES) throw new VoiceError("Ovoz fayli juda katta", TOO_LONG_NOTICE);
    return buffer;
  }

  // Modellarni va til sozlamalarini ketma-ket sinaydi; birinchi muvaffaqiyatli natijani qaytaradi
  async function recognize(buffer) {
    const languages = language ? [language, ""] : [""];
    const failures = [];

    for (const model of models) {
      for (const lang of languages) {
        try {
          const file = await toFile(buffer, "voice.ogg", { type: "audio/ogg" });
          const params = { file, model, prompt: PROMPT };
          if (lang) params.language = lang;
          const result = await openai.audio.transcriptions.create(params);
          if (failures.length) log.error(`Transkripsiya "${model}" bilan bajarildi. Oldingi urinishlar: ${failures.join(" | ")}`);
          return String((result && result.text) || "");
        } catch (error) {
          failures.push(`${model}${lang ? `/${lang}` : ""}: ${describe(error)}`);
          // Kalit yoki hisob muammosi: boshqa model ham ishlamaydi
          if (error.status === 401 || error.status === 429) {
            throw new VoiceError(`OpenAI rad etdi (${describe(error)})`);
          }
        }
      }
    }
    throw new VoiceError(`Hamma urinish muvaffaqiyatsiz: ${failures.join(" | ")}`);
  }

  // voice: Telegram'ning voice obyekti ({file_id, duration, ...})
  return async function transcribe(voice) {
    if (!voice || !voice.file_id) throw new VoiceError("Ovoz ma'lumoti yo'q");
    if (voice.duration && voice.duration > maxSeconds) {
      throw new VoiceError(`Ovoz uzunligi ${voice.duration}s (chegara ${maxSeconds}s)`, TOO_LONG_NOTICE);
    }

    const text = (await recognize(await download(voice.file_id))).trim().slice(0, 1000);
    if (!text) {
      throw new VoiceError("Bo'sh transkripsiya", "Ovozli xabarni tushuna olmadim. Iltimos, yozib yuboring.");
    }
    log.log(`Ovozli xabar matnga aylantirildi (${voice.duration || "?"}s).`);
    return text;
  };
}

module.exports = { createTranscriber, VoiceError };
