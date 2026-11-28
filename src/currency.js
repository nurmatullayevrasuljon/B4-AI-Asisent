// O'zbekiston Markaziy bankidan USD/UZS kursi. Keshlanadi.
// CBU ishlamasa, eski kurs `stale: true` bilan qaytadi; hech qachon kurs o'ylab topilmaydi.

const CBU_URL = "https://cbu.uz/uz/arkhiv-kursov-valyut/json/USD/";
const TTL_MS = 60 * 60 * 1000;

let cache = { rate: null, fetchedAt: 0 };

async function getUsdRate() {
  if (cache.rate && Date.now() - cache.fetchedAt < TTL_MS) {
    return { rate: cache.rate, fetchedAt: cache.fetchedAt, stale: false };
  }

  try {
    const response = await fetch(CBU_URL, { signal: AbortSignal.timeout(10000) });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const data = await response.json();
    const rate = Number(data?.[0]?.Rate);
    if (!Number.isFinite(rate) || rate <= 0) throw new Error("kurs formati noto'g'ri");
    cache = { rate, fetchedAt: Date.now() };
    return { rate, fetchedAt: cache.fetchedAt, stale: false };
  } catch (error) {
    console.error("CBU kursini olish xatosi:", error.message);
    if (cache.rate) return { rate: cache.rate, fetchedAt: cache.fetchedAt, stale: true };
    throw new Error("Dollar kursini olib bo'lmadi.");
  }
}

async function usdToUzs(amountUsd) {
  const { rate, stale } = await getUsdRate();
  return { uzs: Math.round(amountUsd * rate), rate, stale };
}

module.exports = { getUsdRate, usdToUzs };
