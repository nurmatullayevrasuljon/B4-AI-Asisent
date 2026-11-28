// Egasi uchun oddiy veb-panel: mijozlar ro'yxati, yozishmalar tarixi, rejimni almashtirish.
// Barcha /admin/api/* so'rovlari ADMIN_API_KEY (x-api-key sarlavhasi) bilan himoyalangan.
// Sahifaning o'zida (public/admin.html) hech qanday maxfiy ma'lumot yo'q.

const crypto = require("node:crypto");
const path = require("node:path");
const express = require("express");
const { SIGNALS } = require("../lead/leads");

function createWebPanel({ store, env = process.env, now = () => Date.now() }) {
  const router = express.Router();
  const fails = new Map(); // ip -> [vaqtlar]: kalitni taxmin qilishdan himoya

  const tooMany = (ip) => (fails.get(ip) || []).filter((t) => now() - t < 15 * 60 * 1000).length >= 10;
  const addFail = (ip) => fails.set(ip, [...(fails.get(ip) || []).filter((t) => now() - t < 15 * 60 * 1000), now()]);

  function auth(req, res, next) {
    const expected = env.ADMIN_API_KEY;
    if (!expected) return res.status(503).json({ success: false, error: "Panel o'chiq: ADMIN_API_KEY sozlanmagan." });
    const ip = req.ip || "?";
    if (tooMany(ip)) return res.status(429).json({ success: false, error: "Juda ko'p noto'g'ri urinish. Keyinroq urinib ko'ring." });
    const given = crypto.createHash("sha256").update(String(req.get("x-api-key") || "")).digest();
    const wanted = crypto.createHash("sha256").update(expected).digest();
    if (!crypto.timingSafeEqual(given, wanted)) {
      addFail(ip);
      return res.status(401).json({ success: false, error: "Ruxsat yo'q." });
    }
    next();
  }

  const safeCustomer = (c) => ({
    id: c.id,
    channel: c.channel,
    chatId: c.chat_id,
    username: c.username,
    name: [c.first_name, c.last_name].filter(Boolean).join(" ") || null,
    mode: c.mode,
    lastMessageAt: c.last_message_at,
    lastText: c.last_text || null,
    messageCount: c.message_count,
    lead: {
      score: c.lead_score,
      level: c.lead_level,
      reasons: (() => {
        try { return JSON.parse(c.lead_signals || "[]").filter((k) => SIGNALS[k] && SIGNALS[k].w > 0).map((k) => SIGNALS[k].label); } catch { return []; }
      })(),
      interest: (() => {
        try { return c.lead_interest ? JSON.parse(c.lead_interest) : null; } catch { return null; }
      })(),
    },
  });

  router.get("/", (req, res) => {
    res.set("Content-Security-Policy", "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; connect-src 'self'");
    res.set("Cache-Control", "no-store");
    res.sendFile(path.join(__dirname, "..", "..", "public", "admin.html"));
  });
  router.get("/admin.js", (req, res) => res.sendFile(path.join(__dirname, "..", "..", "public", "admin.js")));

  router.use("/api", auth, express.json({ limit: "10kb" }));

  router.get("/api/customers", (req, res) => {
    const rows = store.listCustomers({ limit: req.query.limit, offset: req.query.offset, search: req.query.q, level: req.query.level, sortByLead: req.query.sort === "lead" });
    res.json({ success: true, customers: rows.map(safeCustomer) });
  });

  router.get("/api/customers/:id/messages", (req, res) => {
    const c = store.getCustomer(req.params.id);
    if (!c) return res.status(404).json({ success: false, error: "Mijoz topilmadi." });
    const rows = store.getMessages(c.id, { limit: req.query.limit, beforeId: req.query.before });
    res.json({
      success: true,
      customer: safeCustomer(c),
      messages: rows.map((m) => ({ id: m.id, sender: m.sender, channel: m.channel, type: m.msg_type, text: m.text, note: m.note, at: m.created_at })),
    });
  });

  router.post("/api/customers/:id/mode", (req, res) => {
    const mode = req.body && req.body.mode;
    if (mode !== "BOT_ACTIVE" && mode !== "OWNER_MODE") return res.status(400).json({ success: false, error: "mode: BOT_ACTIVE yoki OWNER_MODE." });
    const c = store.setCustomerMode(req.params.id, mode);
    if (!c) return res.status(404).json({ success: false, error: "Mijoz topilmadi." });
    res.json({ success: true, customer: safeCustomer(c) });
  });

  return router;
}

module.exports = { createWebPanel };
