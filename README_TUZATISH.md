MARK AI — TUZATILGAN VERSIYA

Ushbu paket foydalanuvchi yuborgan MARK AI.7z arxividan olingan va testlar bilan tekshirilgan manba kodlariga asoslangan.

Tekshiruv:
- Node.js v22.16.0 muhitida npm test: 69/69 muvaffaqiyatli.
- FORCE_TEST_MODE=true saqlangan AUTO rejimidan ustun turishi testlangan.
- Business negotiation (chegirma/buyurtma) so'rovi jim bloklanmasligi testlangan.
- Suhbatlararo kontekst ajratilishi, katalog eskirishi, can_reply va e'lonlar testlangan.

O'rnatish:
1. Ishlayotgan E:\MARK AI jarayonini Ctrl+C bilan to'xtating.
2. E:\MARK AI papkasini o'chirmang. Uni E:\MARK AI_BACKUP nomiga o'zgartiring.
3. Ushbu ZIP ichidagi MARK AI papkasini E:\MARK AI sifatida oching.
4. Eski E:\MARK AI_BACKUP\.env faylini yangi E:\MARK AI\.env ga nusxalang. .env faylini hech kimga yubormang.
5. Eski E:\MARK AI_BACKUP\data papkasini yangi E:\MARK AI\data bilan almashtiring (yoki avval yangi data papkasini boshqa nomga o'zgartirib, eski data papkasini ko'chiring). Shu bilan sizning eng so'nggi SQLite mijoz yozuvlaringiz saqlanadi.
6. PowerShell:
   Set-Location 'E:\MARK AI'
   npm install
   npm test
7. Faqat testlar o'tgach, dastlab test rejimida ishga tushiring:
   $env:FORCE_TEST_MODE = 'true'
   npm start

MUHIM:
- node_modules ZIPga kiritilmagan; npm install orqali o'rnatiladi.
- .env ZIPga kiritilmagan; eski maxfiy sozlamalaringizni saqlab ko'chiring.
- ZIP ichidagi data papkasi arxivdagi nusxa. Sizning kompyuteringizdagi eng yangi data papkasini BACKUP papkasidan qayta ko'chiring.
- FORCE_TEST_MODE=true bo'lsa, Business mijozlariga avtomatik xabar yuborilmaydi.
- Live Telegram/BILLZ/OpenAI tekshiruvi ushbu avtomatlashtirilgan testlar doirasiga kirmaydi.
- Siz yuborgan PowerShell logidagi tests/handoff.test.js ushbu arxivda mavjud emas. Shu sababli o'sha 15 ta testning aynan mahalliy nusxadagi natijasi bu paket testlari bilan bir xil emas.
