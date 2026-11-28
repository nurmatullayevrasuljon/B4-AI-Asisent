require("dotenv").config();
const { getPhones } = require("../src/billz/catalog");
const { searchPhones } = require("../src/billz/search");
const { usdToUzs } = require("../src/currency");

// Ishlatish: node scripts/search-check.js --brand redmi --usd 200
//            node scripts/search-check.js --brand iphone --model "15 pro" --usd 600
//            node scripts/search-check.js --brand iphone --cheapest
function args() {
  const out = {};
  const a = process.argv.slice(2);
  for (let i = 0; i < a.length; i++) {
    if (a[i].startsWith("--")) {
      const key = a[i].slice(2);
      const next = a[i + 1];
      if (next === undefined || next.startsWith("--")) out[key] = true;
      else {
        out[key] = next;
        i++;
      }
    }
  }
  return out;
}

const fmt = (n) => n.toLocaleString("en-US").replace(/,/g, " ");

function show(title, groups) {
  console.log(`\n${title}: ${groups.length} ta`);
  groups.forEach((g) => {
    const range = g.priceMin === g.priceMax ? fmt(g.priceMin) : `${fmt(g.priceMin)} - ${fmt(g.priceMax)}`;
    console.log(`  * ${g.brand} ${g.name} ${g.memory} | ${g.count} dona | ${range} so'm`);
    g.variants.slice(0, 4).forEach((v) =>
      console.log(`      rang: ${v.color || "-"}, batareya: ${v.battery || "-"}, ${fmt(v.price)} so'm, ${v.shop}`)
    );
  });
}

(async () => {
  const a = args();
  const { phones, stale } = await getPhones();

  let budgetUzs = null;
  if (a.usd) {
    const r = await usdToUzs(Number(a.usd));
    budgetUzs = r.uzs;
    console.log(`Budjet: ${a.usd}$ = ${fmt(budgetUzs)} so'm (kurs ${r.rate}${r.stale ? ", ESKIRGAN" : ""})`);
  } else if (a.uzs) {
    budgetUzs = Number(a.uzs);
    console.log(`Budjet: ${fmt(budgetUzs)} so'm`);
  }

  const query = {
    brandText: a.brand || "",
    modelText: a.model || "",
    storageGb: a.storage ? Number(a.storage) : null,
    budgetUzs,
    budgetMode: a.max ? "max" : "around",
    cheapest: !!a.cheapest,
  };
  console.log("So'rov:", JSON.stringify(query), "| katalog eskirgan:", stale);

  const r = searchPhones(phones, query);
  if (r.brandUnknown) console.log("\nDIQQAT: brend katalogda tanilmadi.");
  show("MOS KELGANLAR", r.matches);
  show("MODEL BOR, LEKIN BUDJETDAN TASHQARIDA", r.overBudget);
  show("YAQIN VARIANTLAR", r.related);
  show("BUDJETGA MOS MUQOBILLAR", r.alternatives);
})().catch((e) => {
  console.error("XATO:", e.message);
  process.exit(1);
});
