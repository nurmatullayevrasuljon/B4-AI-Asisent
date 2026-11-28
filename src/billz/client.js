// Billz API bilan past darajadagi aloqa: token keshi, timeout, qayta urinish.
// Tokenlar va kalitlar hech qachon logga yozilmaydi.

const BASE_URL = process.env.BILLZ_BASE_URL || "https://api-admin.billz.ai";
const PLATFORM_ID =
  process.env.BILLZ_PLATFORM_ID || "7d4a4c38-dd84-4902-b744-0488b80a4c01";

const TOKEN_TTL_MS = 25 * 60 * 1000; // 401 kelsa baribir yangilanadi
const REQUEST_TIMEOUT_MS = 15000;

const baseHeaders = {
  "Content-Type": "application/json",
  "platform-id": PLATFORM_ID,
};

let tokenCache = { token: null, expiresAt: 0 };
let tokenPromise = null;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function fetchWithTimeout(url, options) {
  return fetch(url, { ...options, signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) });
}

async function login() {
  if (!process.env.BILLZ_API_KEY) {
    throw new Error("BILLZ_API_KEY .env faylida topilmadi.");
  }

  const response = await fetchWithTimeout(`${BASE_URL}/v1/auth/login`, {
    method: "POST",
    headers: baseHeaders,
    body: JSON.stringify({ secret_token: process.env.BILLZ_API_KEY }),
  });

  const data = await response.json().catch(() => ({}));
  const token = data?.data?.access_token;

  if (!response.ok || !token) {
    throw new Error(`Billz login muvaffaqiyatsiz: HTTP ${response.status}`);
  }

  tokenCache = { token, expiresAt: Date.now() + TOKEN_TTL_MS };
  return token;
}

async function getToken(force = false) {
  if (!force && tokenCache.token && Date.now() < tokenCache.expiresAt) {
    return tokenCache.token;
  }
  // Bir vaqtda ko'p so'rov kelsa, login bitta marta bajariladi
  if (!tokenPromise) {
    tokenPromise = login().finally(() => {
      tokenPromise = null;
    });
  }
  return tokenPromise;
}

/**
 * Billz'ga GET so'rov. 401 bo'lsa tokenni yangilab 1 marta qayta urinadi,
 * 5xx yoki tarmoq xatosida 2 marta qayta urinadi.
 */
async function billzGet(path, params = {}, { retries = 2 } = {}) {
  const query = new URLSearchParams(params).toString();
  const url = `${BASE_URL}${path}${query ? `?${query}` : ""}`;

  let lastError;
  let forceToken = false;

  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      const token = await getToken(forceToken);
      forceToken = false;

      const response = await fetchWithTimeout(url, {
        headers: { ...baseHeaders, Authorization: `Bearer ${token}` },
      });

      if (response.status === 401) {
        forceToken = true;
        lastError = new Error("Billz: 401 (token yangilanadi)");
        continue;
      }

      if (response.status >= 500) {
        lastError = new Error(`Billz: HTTP ${response.status}`);
        await sleep(500 * (attempt + 1));
        continue;
      }

      const data = await response.json().catch(() => null);

      if (!response.ok || data === null) {
        throw new Error(`Billz so'rov xatosi: HTTP ${response.status}`);
      }

      return data;
    } catch (error) {
      lastError = error;
      if (/HTTP 4\d\d/.test(error.message) && !/401/.test(error.message)) {
        throw error; // 4xx qayta urinish bilan tuzalmaydi
      }
      await sleep(500 * (attempt + 1));
    }
  }

  throw lastError || new Error("Billz so'rovi noma'lum sabab bilan bajarilmadi.");
}

module.exports = { billzGet };
