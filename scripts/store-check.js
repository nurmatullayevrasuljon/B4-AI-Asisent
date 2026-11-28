const fs = require("node:fs");
const path = require("node:path");
const { createSqliteStore } = require("../src/memory/sqliteStore");

(async () => {
  const file = path.join(__dirname, "..", "data", "_check.db");
  for (const f of [file, file + "-wal", file + "-shm"]) if (fs.existsSync(f)) fs.unlinkSync(f);

  let s = createSqliteStore(file);
  await s.set("telegram:1", { model: "15 Pro", budgetUzs: 7200000 });
  console.log("1. Yozildi: telegram:1 -> 15 Pro, 7 200 000");
  s.close();

  s = createSqliteStore(file); // server qayta ishga tushganini taqlid qiladi
  const state = await s.get("telegram:1");
  console.log("2. Qayta ochilgandan keyin o'qildi:", JSON.stringify(state));
  console.log("   Xotira saqlandi:", state && state.model === "15 Pro" ? "HA" : "YO'Q");

  const first = await s.markProcessed("telegram:1:100");
  const second = await s.markProcessed("telegram:1:100");
  console.log("3. Takroriy xabar:", first === true && second === false ? "ikkinchisi to'xtatildi (to'g'ri)" : "XATO");

  await s.setHandoff("telegram:1", Date.now() + 60000);
  console.log("4. Inson javob bergan belgisi faol:", (await s.getHandoff("telegram:1")) ? "HA" : "YO'Q");

  s.backupTo(path.join(__dirname, "..", "data", "_check-backup.db"));
  const b = createSqliteStore(path.join(__dirname, "..", "data", "_check-backup.db"));
  console.log("5. Zaxira nusxadan o'qildi:", (await b.get("telegram:1")) ? "HA" : "YO'Q");
  b.close();
  s.close();

  for (const f of [file, file + "-wal", file + "-shm", path.join(__dirname, "..", "data", "_check-backup.db")]) {
    if (fs.existsSync(f)) fs.unlinkSync(f);
  }
  console.log("\nSinov fayllari tozalandi.");
})();
