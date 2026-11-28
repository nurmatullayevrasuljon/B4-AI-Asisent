// Telegram polling xatolari (ECONNRESET, ETIMEDOUT, 502...) vaqtinchalik: server to'xtamaydi.
// Kutubxona xatodan keyin o'zi qayta urinadi; biz esa logni jimjit qilamiz (spam bo'lmasin)
// va ketma-ket xatolar ko'payganda pollingni kutish bilan qayta ishga tushiramiz.

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function attachPollingGuard(bot, { log = console, now = () => Date.now(), restartAfter = 5, maxDelayMs = 60000, baseDelayMs = 2000 } = {}) {
  let consecutive = 0;
  let lastErrorAt = 0;
  let restarting = false;

  async function restart() {
    restarting = true;
    const delay = Math.min(maxDelayMs, baseDelayMs * 2 ** Math.min(consecutive - restartAfter, 5));
    try {
      await bot.stopPolling();
      await sleep(delay);
      await bot.startPolling({ restart: false });
      log.log(`Telegram: polling qayta ishga tushirildi (${Math.round(delay / 1000)}s kutildi).`);
    } catch (error) {
      log.error("Telegram pollingni qayta ishga tushirish xatosi:", error.message);
    } finally {
      restarting = false;
    }
  }

  bot.on("polling_error", (error) => {
    const t = now();
    consecutive = t - lastErrorAt > 60000 ? 1 : consecutive + 1; // 1 daqiqa xatosiz o'tsa, hisob yangilanadi
    lastErrorAt = t;

    const code = error.code || (error.cause && error.cause.code) || "";
    const hint = /409/.test(error.message)
      ? " (bot boshqa joyda ham ishlayapti: bitta token bilan faqat bitta nusxa polling qila oladi)"
      : "";
    // Birinchi xato va keyin har 20-xato logga yoziladi
    if (consecutive === 1 || consecutive % 20 === 0) {
      log.error(`Telegram ulanish xatosi${code ? ` [${code}]` : ""} (ketma-ket: ${consecutive}):`, String(error.message).slice(0, 200) + hint);
    }
    if (consecutive >= restartAfter && consecutive % restartAfter === 0 && !restarting) restart();
  });

  bot.on("error", (error) => log.error("Telegram umumiy xatosi:", String(error && error.message).slice(0, 200)));

  return { get consecutive() { return consecutive; } };
}

module.exports = { attachPollingGuard };
