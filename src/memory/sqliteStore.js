// Doimiy saqlash (SQLite). Node'ning o'rnatilgan `node:sqlite` moduli ishlatiladi,
// shuning uchun qo'shimcha kutubxona o'rnatish shart emas (Node 22.13+ kerak).
//
// Jadvallar:
//   conversations       har bir mijoz suhbat holati (model, budjet, oxirgi xabarlar)
//   processed_messages  qayta ishlangan xabarlar (takroriy xabarni 2 marta bajarmaslik uchun)
//   handoffs            ESKI: vaqtli "jim turish" belgilari (endi ishlatilmaydi, ma'lumot saqlanib qoladi)
//   customers           mijozlar (Telegram chat ID, username) va ularning rejimi: BOT_ACTIVE | OWNER_MODE
//   messages            yozishmalar tarixi: customer | bot | owner, kanal, tur, matn, vaqt
//   kv                  kichik sozlamalar (masalan, Business rejimi)

const fs = require("node:fs");
const path = require("node:path");
const { DatabaseSync } = require("node:sqlite");

function migrate(db) {
  const { user_version: version } = db.prepare("PRAGMA user_version").get();
  if (version < 1) {
    db.exec(`
      CREATE TABLE IF NOT EXISTS conversations (
        key TEXT PRIMARY KEY,
        state TEXT NOT NULL,
        updated_at INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS processed_messages (
        key TEXT PRIMARY KEY,
        created_at INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS handoffs (
        key TEXT PRIMARY KEY,
        until INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_conversations_updated ON conversations(updated_at);
      CREATE INDEX IF NOT EXISTS idx_processed_created ON processed_messages(created_at);
      PRAGMA user_version = 1;
    `);
  }
  if (version < 2) {
    // Eski jadvallarga TEGILMAYDI: faqat yangilari qo'shiladi.
    db.exec(`
      CREATE TABLE IF NOT EXISTS customers (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        key TEXT NOT NULL UNIQUE,
        channel TEXT NOT NULL CHECK (channel IN ('telegram','business')),
        chat_id TEXT NOT NULL,
        business_connection_id TEXT,
        username TEXT,
        first_name TEXT,
        last_name TEXT,
        mode TEXT NOT NULL DEFAULT 'BOT_ACTIVE' CHECK (mode IN ('BOT_ACTIVE','OWNER_MODE')),
        mode_changed_at INTEGER,
        created_at INTEGER NOT NULL,
        last_message_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_customers_last ON customers(last_message_at);
      CREATE TABLE IF NOT EXISTS messages (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        customer_id INTEGER NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
        sender TEXT NOT NULL CHECK (sender IN ('customer','bot','owner')),
        channel TEXT NOT NULL CHECK (channel IN ('telegram','business')),
        msg_type TEXT NOT NULL DEFAULT 'text',
        text TEXT,
        tg_message_id INTEGER,
        original_ref TEXT,
        note TEXT,
        created_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_messages_customer ON messages(customer_id, id);
      CREATE UNIQUE INDEX IF NOT EXISTS idx_messages_tg ON messages(customer_id, tg_message_id) WHERE tg_message_id IS NOT NULL;
      CREATE TABLE IF NOT EXISTS kv (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL
      );
      -- Eski Business sozlamalari (egasi, rejim, ulanish) yangi kv jadvaliga ko'chiriladi
      INSERT OR IGNORE INTO kv (key, value) SELECT key, state FROM conversations WHERE key LIKE 'business:%';
      PRAGMA user_version = 2;
    `);
  }
  if (version < 3) {
    // Sotib olish ehtimoli (lead) maydonlari. Takrorlanishga chidamli: mavjud ustun qayta qo'shilmaydi.
    const have = new Set(db.prepare("PRAGMA table_info(customers)").all().map((c) => c.name));
    const cols = [
      ["lead_score", "INTEGER NOT NULL DEFAULT 0"],
      ["lead_level", "TEXT NOT NULL DEFAULT 'COLD'"],
      ["lead_signals", "TEXT NOT NULL DEFAULT '[]'"],
      ["lead_interest", "TEXT"],
      ["lead_notified_at", "INTEGER"],
      ["lead_updated_at", "INTEGER"],
    ];
    for (const [name, def] of cols) if (!have.has(name)) db.exec(`ALTER TABLE customers ADD COLUMN ${name} ${def}`);
    db.exec("CREATE INDEX IF NOT EXISTS idx_customers_lead ON customers(lead_level, lead_score); PRAGMA user_version = 3;");
  }
  if (version < 4) {
    // Telegram kanal e'lonlari (bot kanalga admin qilinsa, shu yerga yoziladi)
    db.exec(`
      CREATE TABLE IF NOT EXISTS channel_posts (
        chat_id TEXT NOT NULL,
        message_id INTEGER NOT NULL,
        username TEXT,
        text TEXT,
        marked_sold INTEGER NOT NULL DEFAULT 0,
        updated_at INTEGER NOT NULL,
        PRIMARY KEY (chat_id, message_id)
      );
      CREATE INDEX IF NOT EXISTS idx_channel_user ON channel_posts(username, message_id);
      PRAGMA user_version = 4;
    `);
  }
}

function createSqliteStore(dbPath, { now = () => Date.now(), log = console } = {}) {
  if (dbPath !== ":memory:") fs.mkdirSync(path.dirname(dbPath), { recursive: true });

  const db = new DatabaseSync(dbPath);
  db.exec("PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL; PRAGMA busy_timeout = 5000;");
  migrate(db);

  const q = {
    get: db.prepare("SELECT state FROM conversations WHERE key = ?"),
    set: db.prepare(
      "INSERT INTO conversations (key, state, updated_at) VALUES (?, ?, ?) " +
        "ON CONFLICT(key) DO UPDATE SET state = excluded.state, updated_at = excluded.updated_at"
    ),
    del: db.prepare("DELETE FROM conversations WHERE key = ?"),
    mark: db.prepare("INSERT OR IGNORE INTO processed_messages (key, created_at) VALUES (?, ?)"),
    setHandoff: db.prepare(
      "INSERT INTO handoffs (key, until) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET until = excluded.until"
    ),
    getHandoff: db.prepare("SELECT until FROM handoffs WHERE key = ?"),
    delHandoff: db.prepare("DELETE FROM handoffs WHERE key = ?"),
    purgeConv: db.prepare("DELETE FROM conversations WHERE updated_at < ? AND key NOT LIKE 'business:%'"),
    purgeProcessed: db.prepare("DELETE FROM processed_messages WHERE created_at < ?"),
    purgeHandoffs: db.prepare("DELETE FROM handoffs WHERE until < ?"),
    purgeMessages: db.prepare("DELETE FROM messages WHERE created_at < ?"),
    custByKey: db.prepare("SELECT * FROM customers WHERE key = ?"),
    custById: db.prepare("SELECT * FROM customers WHERE id = ?"),
    custInsert: db.prepare(
      "INSERT INTO customers (key, channel, chat_id, business_connection_id, username, first_name, last_name, created_at, last_message_at) " +
        "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)"
    ),
    custUpdate: db.prepare(
      "UPDATE customers SET business_connection_id = COALESCE(?, business_connection_id), username = COALESCE(?, username), " +
        "first_name = COALESCE(?, first_name), last_name = COALESCE(?, last_name) WHERE id = ?"
    ),
    custTouch: db.prepare("UPDATE customers SET last_message_at = ? WHERE id = ?"),
    custMode: db.prepare("UPDATE customers SET mode = ?, mode_changed_at = ? WHERE id = ?"),
    msgInsert: db.prepare(
      "INSERT OR IGNORE INTO messages (customer_id, sender, channel, msg_type, text, tg_message_id, original_ref, note, created_at) " +
        "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)"
    ),
    msgHasTg: db.prepare("SELECT sender FROM messages WHERE customer_id = ? AND tg_message_id = ?"),
    kvGet: db.prepare("SELECT value FROM kv WHERE key = ?"),
    kvSet: db.prepare("INSERT INTO kv (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value"),
    kvDel: db.prepare("DELETE FROM kv WHERE key = ?"),
  };

  const MODES = new Set(["BOT_ACTIVE", "OWNER_MODE"]);
  const clean = (v, n = 100) => (v === undefined || v === null || v === "" ? null : String(v).slice(0, n));

  return {
    async get(key) {
      const row = q.get.get(key);
      if (!row) return null;
      try {
        return JSON.parse(row.state);
      } catch {
        log.error("Suhbat holati o'qilmadi (buzilgan yozuv), yangi suhbat boshlanadi.");
        return null;
      }
    },

    async set(key, value) {
      q.set.run(key, JSON.stringify(value), now());
    },

    async delete(key) {
      q.del.run(key);
    },

    // true  xabar yangi; false  avval qayta ishlangan (takroriy)
    async markProcessed(key) {
      return q.mark.run(key, now()).changes === 1;
    },

    async setHandoff(key, untilMs) {
      q.setHandoff.run(key, untilMs);
    },

    // Faol bo'lsa tugash vaqtini (ms), aks holda null qaytaradi
    async getHandoff(key) {
      const row = q.getHandoff.get(key);
      if (!row) return null;
      if (row.until <= now()) {
        q.delHandoff.run(key);
        return null;
      }
      return row.until;
    },

    async clearHandoff(key) {
      q.delHandoff.run(key);
    },

    // Eski ma'lumotlarni o'chirish (mijoz ma'lumotini faqat kerak muddatda saqlash)
    purge({ conversationsBefore, processedBefore, messagesBefore = null }) {
      const a = q.purgeConv.run(conversationsBefore).changes;
      const b = q.purgeProcessed.run(processedBefore).changes;
      const c = q.purgeHandoffs.run(now()).changes;
      const d = messagesBefore ? q.purgeMessages.run(messagesBefore).changes : 0;
      return { conversations: a, processed: b, handoffs: c, messages: d };
    },

    // ---- Mijozlar va yozishmalar ----

    // Mijozni topadi yoki yaratadi. Rejim (BOT_ACTIVE/OWNER_MODE) mavjud mijozda O'ZGARMAYDI.
    upsertCustomer({ channel, chatId, username, firstName, lastName, businessConnectionId, initialMode = "BOT_ACTIVE" }) {
      const key = `${channel}:${chatId}`;
      let row = q.custByKey.get(key);
      const t = now();
      if (!row) {
        q.custInsert.run(
          key, channel, String(chatId), clean(businessConnectionId, 200), clean(username), clean(firstName), clean(lastName), t, t
        );
        row = q.custByKey.get(key);
        if (initialMode !== "BOT_ACTIVE" && MODES.has(initialMode)) {
          q.custMode.run(initialMode, t, row.id);
          row = q.custById.get(row.id);
        }
      } else {
        q.custUpdate.run(clean(businessConnectionId, 200), clean(username), clean(firstName), clean(lastName), row.id);
        row = q.custById.get(row.id);
      }
      return row;
    },

    getCustomerByKey(key) {
      return q.custByKey.get(key) || null;
    },

    getCustomer(id) {
      return q.custById.get(Number(id)) || null;
    },

    setCustomerMode(id, mode) {
      if (!MODES.has(mode)) throw new Error("Noto'g'ri rejim");
      const row = q.custById.get(Number(id));
      if (!row) return null;
      if (row.mode !== mode) q.custMode.run(mode, now(), row.id);
      return q.custById.get(row.id);
    },

    // Xabarni yozadi. inserted=false bo'lsa, bu xabar avval yozilgan (takroriy).
    addMessage({ customerId, sender, channel, type = "text", text = null, tgMessageId = null, originalRef = null, note = null }) {
      const res = q.msgInsert.run(
        customerId,
        sender,
        channel,
        String(type).slice(0, 20),
        text === null || text === undefined ? null : String(text).slice(0, 4000),
        tgMessageId === null || tgMessageId === undefined ? null : Number(tgMessageId),
        clean(originalRef, 200),
        clean(note, 200),
        now()
      );
      const inserted = res.changes === 1;
      if (inserted) q.custTouch.run(now(), customerId);
      return { inserted, id: inserted ? Number(res.lastInsertRowid) : null };
    },

    // Bu Telegram xabar ID'si kim tomonidan yozilganini qaytaradi (yoki null)
    messageSender(customerId, tgMessageId) {
      const row = q.msgHasTg.get(customerId, Number(tgMessageId));
      return row ? row.sender : null;
    },

    listCustomers({ limit = 50, offset = 0, search = "", level = null, sortByLead = false } = {}) {
      const lim = Math.min(Math.max(Number(limit) || 50, 1), 200);
      const off = Math.max(Number(offset) || 0, 0);
      const lvl = ["COLD", "WARM", "HOT"].includes(level) ? level : null;
      const term = `%${String(search || "").replace(/[%_]/g, "").toLowerCase().slice(0, 50)}%`;
      const rows = db
        .prepare(
          "SELECT c.*, " +
            "(SELECT text FROM messages m WHERE m.customer_id = c.id ORDER BY m.id DESC LIMIT 1) AS last_text, " +
            "(SELECT COUNT(*) FROM messages m WHERE m.customer_id = c.id) AS message_count " +
            "FROM customers c " +
            "WHERE (? = '%%' OR LOWER(COALESCE(c.username,'') || ' ' || COALESCE(c.first_name,'') || ' ' || COALESCE(c.last_name,'') || ' ' || c.chat_id) LIKE ?) " +
            "AND (? IS NULL OR c.lead_level = ?) " +
            (sortByLead ? "ORDER BY c.lead_score DESC, c.last_message_at DESC " : "ORDER BY c.last_message_at DESC ") +
            "LIMIT ? OFFSET ?"
        )
        .all(term, term, lvl, lvl, lim, off);
      return rows;
    },

    // Eng so'nggi `limit` xabar, eskidan yangiga qarab. `beforeId` bilan oldingi sahifa olinadi.
    getMessages(customerId, { limit = 50, beforeId = null } = {}) {
      const lim = Math.min(Math.max(Number(limit) || 50, 1), 200);
      const rows = beforeId
        ? db.prepare("SELECT * FROM messages WHERE customer_id = ? AND id < ? ORDER BY id DESC LIMIT ?").all(customerId, Number(beforeId), lim)
        : db.prepare("SELECT * FROM messages WHERE customer_id = ? ORDER BY id DESC LIMIT ?").all(customerId, lim);
      return rows.reverse();
    },

    // ---- Sotib olish ehtimoli (lead) ----
    countCustomerMessages(customerId) {
      return db.prepare("SELECT COUNT(*) AS n FROM messages WHERE customer_id = ? AND sender = 'customer'").get(customerId).n;
    },

    updateLead(id, { score, level, signals, interest = undefined, notifiedAt = undefined }) {
      const row = q.custById.get(Number(id));
      if (!row) return null;
      db.prepare(
        "UPDATE customers SET lead_score = ?, lead_level = ?, lead_signals = ?, lead_interest = ?, lead_notified_at = ?, lead_updated_at = ? WHERE id = ?"
      ).run(
        Math.round(score),
        level,
        JSON.stringify(signals),
        interest === undefined ? row.lead_interest : interest === null ? null : JSON.stringify(interest),
        notifiedAt === undefined ? row.lead_notified_at : notifiedAt,
        now(),
        row.id
      );
      return q.custById.get(row.id);
    },

    // ---- Kanal e'lonlari ----
    upsertChannelPost({ chatId, username = null, messageId, text, markedSold = false }) {
      db.prepare(
        "INSERT INTO channel_posts (chat_id, message_id, username, text, marked_sold, updated_at) VALUES (?, ?, ?, ?, ?, ?) " +
          "ON CONFLICT(chat_id, message_id) DO UPDATE SET username = COALESCE(excluded.username, username), text = excluded.text, " +
          "marked_sold = excluded.marked_sold, updated_at = excluded.updated_at"
      ).run(String(chatId), Number(messageId), clean(username, 64), String(text || "").slice(0, 4000), markedSold ? 1 : 0, now());
    },
    getChannelPost({ chatId = null, username = null, messageId }) {
      if (chatId !== null && chatId !== undefined) {
        const r = db.prepare("SELECT * FROM channel_posts WHERE chat_id = ? AND message_id = ?").get(String(chatId), Number(messageId));
        if (r) return r;
      }
      if (username) {
        return db.prepare("SELECT * FROM channel_posts WHERE LOWER(username) = LOWER(?) AND message_id = ?").get(String(username), Number(messageId)) || null;
      }
      return null;
    },

    // ---- Kichik sozlamalar (kv) ----
    kvGet(key) {
      const row = q.kvGet.get(key);
      if (!row) return null;
      try {
        return JSON.parse(row.value);
      } catch {
        return null;
      }
    },
    kvSet(key, value) {
      q.kvSet.run(key, JSON.stringify(value));
    },
    kvDelete(key) {
      q.kvDel.run(key);
    },

    // Zaxira nusxa (bazaning to'liq, izchil nusxasi)
    backupTo(destPath) {
      fs.mkdirSync(path.dirname(destPath), { recursive: true });
      db.exec(`VACUUM INTO '${destPath.replace(/'/g, "''")}'`);
    },

    // Hamma "jim turish" belgilarini olib tashlaydi (nechta o'chirilganini qaytaradi)
    async clearAllHandoffs() {
      return db.prepare("DELETE FROM handoffs").run().changes;
    },

    close() {
      db.close();
    },
  };
}

module.exports = { createSqliteStore };
