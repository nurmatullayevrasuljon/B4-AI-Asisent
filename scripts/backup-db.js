require("dotenv").config();
const fs = require("node:fs");
const path = require("node:path");
const { createSqliteStore } = require("../src/memory/sqliteStore");

const dbPath = process.env.DB_PATH || path.join(__dirname, "..", "data", "markai.db");
const dir = path.join(path.dirname(dbPath), "backups");
const KEEP = 14;

if (!fs.existsSync(dbPath)) {
  console.error("Baza fayli topilmadi:", dbPath);
  process.exit(1);
}

const stamp = new Date().toISOString().replace(/[:T]/g, "-").slice(0, 16);
const dest = path.join(dir, `markai-${stamp}.db`);

const store = createSqliteStore(dbPath);
store.backupTo(dest);
store.close();
console.log("Zaxira nusxa yaratildi:", dest);

// Eng oxirgi 14 ta nusxa qoladi
const old = fs.readdirSync(dir).filter((f) => /^markai-.*\.db$/.test(f)).sort().slice(0, -KEEP);
old.forEach((f) => fs.unlinkSync(path.join(dir, f)));
if (old.length) console.log(`${old.length} ta eski nusxa o'chirildi.`);
