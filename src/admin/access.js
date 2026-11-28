// Admin identifikatsiyasi. Admin = .env dagi ADMIN_TELEGRAM_IDS ro'yxati
// + Telegram Business ulanishi orqali tasdiqlangan do'kon egasi.
// Oddiy foydalanuvchi admin buyruqlarini ishlata olmaydi.

function parseIds(value) {
  return String(value || "")
    .split(/[,\s]+/)
    .map((x) => x.trim())
    .filter((x) => /^-?\d+$/.test(x))
    .map(Number);
}

function createAccess({ store, env = process.env, log = console, now = () => Date.now() }) {
  const lastNotice = new Map();

  function adminIds() {
    const ids = new Set(parseIds(env.ADMIN_TELEGRAM_IDS));
    const owner = store.kvGet("business:owner");
    if (owner && Number.isFinite(Number(owner.userId))) ids.add(Number(owner.userId));
    return ids;
  }

  const isAdmin = (userId) => userId !== undefined && userId !== null && adminIds().has(Number(userId));

  async function notifyAdmins(bot, text, { tag = null, everyMs = 0, markup = null } = {}) {
    if (tag) {
      const last = lastNotice.get(tag);
      if (last !== undefined && now() - last < everyMs) return;
      lastNotice.set(tag, now());
    }
    for (const id of adminIds()) {
      try {
        await bot.sendMessage(id, String(text).slice(0, 3900), markup ? { reply_markup: markup } : undefined);
      } catch (error) {
        log.error("Adminga xabar yuborib bo'lmadi:", error.message);
      }
    }
  }

  return { adminIds, isAdmin, notifyAdmins };
}

module.exports = { createAccess, parseIds };
