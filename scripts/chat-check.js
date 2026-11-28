require("dotenv").config();
const readline = require("node:readline");
const OpenAI = require("openai");
const { createAssistant } = require("../src/ai/assistant");

if (!process.env.OPENAI_API_KEY) {
  console.error("XATO: .env faylida OPENAI_API_KEY topilmadi.");
  process.exit(1);
}

const openai = new OpenAI({ apiKey: process.env.OPENAI_API_KEY });
const assistant = createAssistant({ openai });

console.log("MARK AI terminal sinovi. Mijoz kabi yozing. Chiqish: exit | Suhbatni tozalash: /reset\n");

const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
const ask = () => rl.question("Mijoz > ", async (line) => {
  const text = line.trim();
  if (text.toLowerCase() === "exit") return rl.close();
  if (text === "/reset") {
    await assistant.reset("terminal", "tester");
    console.log("(suhbat tozalandi)\n");
    return ask();
  }
  try {
    const r = await assistant.handleMessage({ channel: "terminal", userId: "tester", text });
    console.log(`\nMARK AI > ${r.reply}`);
    if (r.usedFallback) console.log("[AI javobidagi narx tasdiqlanmadi, xavfsiz javob ishlatildi]");
    console.log("");
  } catch (e) {
    console.error("XATO:", e.message, "\n");
  }
  ask();
});
ask();
