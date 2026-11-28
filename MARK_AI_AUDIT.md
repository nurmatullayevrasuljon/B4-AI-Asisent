# MARK AI — texnik audit va tuzatishlar hisoboti

Sana: 2026-11-15

## Natija

Loyiha manba kodi tekshirildi, savdo mantiqidagi xavfli holatlar tuzatildi va regressiya testlari kengaytirildi. Audit davomida `.env` ochilmadi yoki o'zgartirilmadi. Telegram mijozlariga xabar yuborilmadi, production deploy qilinmadi.

## Tuzatilgan muammolar

1. **Chegirma/buyurtma so'rovlari** — avvalgi gate bu xabarlarni jim bloklardi. Endi mahsulot konteksti mavjud bo'lsa, mijozga chegirma va yakuniy shartlarni do'kon egasi tasdiqlashi kerakligi aytiladi; egasiga tasdiqlash uchun xabar uzatiladi.
2. **Davomiy savollar** — `128GB`, rang, batareya, `bu-chi?`, `qachon?` kabi qisqa xabarlar alohida mijozning oldingi kontekstiga bog'lanadi. `qachon?` uchun vaqt va'da qilinmaydi.
3. **Modelni tekshirish** — AI chiqargan model joriy xabardagi model tokenlari bilan solishtiriladi. iPhone 15, 15 Pro va 15 Pro Max alohida ajratiladi; `15promax` yozilishi ham qabul qilinadi. AI boshqa modelni qaytarsa, mijoz yozgan aniq model ustun turadi.
4. **Narxlar** — faqat bitta mos katalog birligi va uning faol BILLZ takliflari bir xil narxda bo'lsa, narx ko'rsatiladi. Bir nechta mos birlik, turli rang/xotira/batareya yoki do'konlar narxi farq qilsa, narx diapazoni o'zboshimchalik bilan tuzilmaydi; egadan tasdiq so'raladi.
5. **Valyuta** — USD va UZS kodlari normallashtiriladi. UZS narxi faqat ishonchli USD kursi bilan aylantiriladi; kurs yo'q yoki eskirgan bo'lsa narx ko'rsatilmaydi.
6. **Batareya** — forward qilingan e'lon matnidan `Batareya 80%`, `🔋80%` formatlari olinadi va BILLZ'dagi batareya ko'rsatkichi bilan solishtiriladi. Turli qurilmalarning batareya foizlari bitta diapazonga birlashtirilmaydi.
7. **BILLZ sahifalash** — API `count` ko'rsatgan katalog to'liq kelmasa, qisman natija yangi katalog sifatida qaytarilmaydi; xatoga o'tiladi va mavjudlik tasdiqlanmaydi.
8. **Telegram Business ruxsatlari** — `can_reply` noma'lum yoki false bo'lsa, bot mijoz nomidan xabar yubormaydi. Egasining qo'lda yuboradigan javobi ham ruxsat tekshiruvidan o'tadi.
9. **Xavfsiz test rejimi** — `FORCE_TEST_MODE=true` saqlangan SQLite `auto` rejimidan ham ustun turadi. Bu eski bazada `auto` saqlangan bo'lsa ham tasodifiy mijoz xabarlarini to'sadi.
10. **Va'dalar** — "tez orada yozadi" kabi kafolatsiz matnlar olib tashlandi. Egasi tasdiqlashi kerakligi aytiladi, javob vaqti o'ylab topilmaydi.

## O'zgartirilgan fayllar

- `src/ai/assistant.js`
- `src/ai/compose.js`
- `src/guard/gate.js`
- `src/billz/search.js`
- `src/billz/catalog.js`
- `src/channel/post.js`
- `src/channels/telegramBusiness.js`
- `src/channels/telegram.js`
- `src/server.js`
- `tests/assistant.test.js`
- `tests/channels.test.js`
- `tests/dialog.test.js`
- `tests/helpers.js`
- `tests/misc.test.js`
- `tests/regress.test.js`
- `tests/replypost.test.js`
- `.env.example`
- `package.json`
- `package-lock.json`

## Tekshiruv natijalari

- `npm test`: **69 ta test o'tdi, 0 ta xato**.
- `node --check`: **39 ta JavaScript fayl sintaksisi tekshirildi, 0 ta xato**.
- `npm ls --depth=0`: muvaffaqiyatli.
- `data/markai.db`: SQLite `integrity_check = ok`, schema version 4.
- `data/markai.backup.db`: SQLite `integrity_check = ok`, schema version 4.
- Mavjud ma'lumotlar bazalari audit davomida tozalanmadi yoki migratsiya qilinmadi.

Testlarda BILLZ, OpenAI va Telegram javoblari mock orqali sinovdan o'tkazildi. Haqiqiy BILLZ hisobiga yoki Telegram mijozlariga real API so'rovlari yuborilmadi.

## Hali bajarilmagan / tashqi tekshiruv talab qiladigan ishlar

1. **Rasm-only e'lonlar:** OpenAI Vision integratsiyasi loyihada yo'q. Matnli forward va caption ishlaydi; faqat rasm yuborilganda model/xususiyatlarni avtomatik o'qish kafolatlanmaydi.
2. **Live BILLZ:** haqiqiy API kaliti bilan autentifikatsiya, sahifalash, ombor qoldig'i va narx maydonlari do'kon hisobida tekshirilishi kerak.
3. **Live Telegram Business:** botning Business ulanishi, `can_reply` ruxsati va egaga xabar yetib borishi real akkauntda TEST rejimida tekshirilishi kerak.
4. **Production:** avtomatik mijoz javoblari faqat egasi test natijalarini tasdiqlagandan keyin `/auto` orqali yoqilishi kerak.

## Windows PowerShell'da xavfsiz ishga tushirish

1. Eski `E:\MARK AI` papkasini zaxiralang. Yangi ZIP'ni `E:\MARK AI` ga oching.
2. Eski papkadagi `.env` faylini yangi papkaga o'zingiz nusxalang. ZIP ichiga maxfiy `.env` kiritilmagan.
3. PowerShell:

```powershell
Set-Location "E:\MARK AI"
node --version
npm install
npm test
$env:FORCE_TEST_MODE = "true"
npm start
```

`FORCE_TEST_MODE=true` saqlangan bazadagi `auto` holatidan ham ustun turadi. Botni Telegram'da egasi sifatida ochib `/test` yuboring. Bu test rejimini SQLite'ga ham saqlaydi. Keyin serverni `Ctrl+C` bilan to'xtating va:

```powershell
Remove-Item Env:FORCE_TEST_MODE -ErrorAction SilentlyContinue
npm start
```

Endi saqlangan `/test` rejimi davom etadi. Mijozlarga avtomatik javob yuborish uchun faqat ichki sinovlar tugab, egasi ruxsat berganidan keyin Telegram'da `/auto` yuboring.

## Paket tarkibi

ZIP ichida loyiha manba kodi, testlar, `package-lock.json`, `.env.example` va mavjud `data` SQLite fayllari saqlangan. `node_modules` qayta o'rnatish uchun chiqarib tashlangan. Haqiqiy `.env` maxfiy kalitlarni himoya qilish uchun ZIP'ga kiritilmagan.
