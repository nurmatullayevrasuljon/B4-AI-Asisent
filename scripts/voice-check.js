// OpenAI hisobingizda ovozni matnga aylantirish ishlaydimi va qaysi model/til
// sozlamasi ishlaydi: shuni aniqlaydi. Telegram kerak emas.
require("dotenv").config();
const OpenAI = require("openai");

if (!process.env.OPENAI_API_KEY) {
  console.error("XATO: .env faylida OPENAI_API_KEY topilmadi.");
  process.exit(1);
}

// 2 soniyalik oddiy ovoz (WAV, 16 kHz, mono) yaratadi
function makeWav(seconds = 2) {
  const rate = 16000;
  const n = rate * seconds;
  const buf = Buffer.alloc(44 + n * 2);
  buf.write("RIFF", 0); buf.writeUInt32LE(36 + n * 2, 4); buf.write("WAVE", 8);
  buf.write("fmt ", 12); buf.writeUInt32LE(16, 16); buf.writeUInt16LE(1, 20); buf.writeUInt16LE(1, 22);
  buf.writeUInt32LE(rate, 24); buf.writeUInt32LE(rate * 2, 28); buf.writeUInt16LE(2, 32); buf.writeUInt16LE(16, 34);
  buf.write("data", 36); buf.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i++) buf.writeInt16LE(Math.round(8000 * Math.sin((2 * Math.PI * 440 * i) / rate)), 44 + i * 2);
  return buf;
}

(async () => {
  const openai = new OpenAI({ apiKey: process.env.OPENAI_API_KEY });
  const wav = makeWav();
  const cases = [
    ["gpt-4o-transcribe", "uz"],
    ["gpt-4o-transcribe", ""],
    ["gpt-4o-mini-transcribe", "uz"],
    ["gpt-4o-mini-transcribe", ""],
    ["whisper-1", "uz"],
    ["whisper-1", ""],
  ];

  console.log("OpenAI ovoz tekshiruvi (har biri taxminan 2 soniyalik sinov ovozi, juda arzon):\n");
  for (const [model, lang] of cases) {
    const label = `${model} | til: ${lang || "avto"}`.padEnd(46);
    try {
      const file = await OpenAI.toFile(wav, "test.wav", { type: "audio/wav" });
      const params = { file, model };
      if (lang) params.language = lang;
      await openai.audio.transcriptions.create(params);
      console.log(`${label} ISHLAYDI`);
    } catch (e) {
      console.log(`${label} XATO -> ${e.status ? `HTTP ${e.status}: ` : ""}${String(e.message).slice(0, 160)}`);
    }
  }
})();
