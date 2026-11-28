// Mijoz rejimini bazada o'zgartirish (server TO'XTATILGAN holatda ishlating).
//   node scripts/set-mode.js <mijoz-id | hammasi> <BOT_ACTIVE | OWNER_MODE>
// Mijoz ID'sini /mijozlar buyrug'i yoki shu skriptni argumentsiz ishga tushirib ko'rasiz.
const path = require("node:path");
// dotenv kerak emas: Node o'zi .env ni o'qiy oladi (faqat DB_PATH uchun kerak bo'lishi mumkin)
try {
  process.loadEnvFile(path.join(__dirname, "..", ".env"));
} catch {
  /* .env yo'q bo'lsa ham davom etadi */
}
const { createSqliteStore } = require("../src/memory/sqliteStore");

const store = createSqliteStore(process.env.DB_PATH || path.join(__dirname, "..", "data", "markai.db"));
const [target, mode] = process.argv.slice(2);
const all = store.listCustomers({ limit: 200 });

if (!target || !mode) {
  console.log("Mijozlar:");
  for (const c of all) console.log(`  #${c.id}  ${c.mode.padEnd(10)}  ${c.lead_level}  ${c.channel}:${c.chat_id}  ${c.username ? "@" + c.username : ""}`);
  console.log("\nFoydalanish: node scripts/set-mode.js <id|hammasi> <BOT_ACTIVE|OWNER_MODE>");
  process.exit(0);
}
if (!["BOT_ACTIVE", "OWNER_MODE"].includes(mode)) {
  console.error("Rejim BOT_ACTIVE yoki OWNER_MODE bo'lishi kerak.");
  process.exit(1);
}
const ids = target === "hammasi" ? all.map((c) => c.id) : [Number(target)];
for (const id of ids) {
  const c = store.setCustomerMode(id, mode);
  console.log(c ? `#${c.id} -> ${c.mode}` : `#${id}: topilmadi`);
}
store.close();
