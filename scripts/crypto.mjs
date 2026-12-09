/**
 * Збирає дані крипторинку та кладе їх у crypto/crypto.json поруч зі сторінкою.
 * Запускається у GitHub Actions — на сервері, тому ліміти браузера й CORS тут не діють.
 *
 * Якщо якесь джерело не відповіло, його попередні дані зберігаються,
 * щоб один збій не стирав монету чи показник зі сторінки.
 */
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";

const OUT = "crypto/crypto.json";

/* group: "port" — активи портфеля, "ref" — ринкові орієнтири.
   id — ідентифікатор CoinGecko; sym — як підписуємо на сторінці. */
const COINS = [
  { id: "bitcoin",            sym: "BTC",  group: "ref" },
  { id: "ethereum",           sym: "ETH",  group: "ref" },
  { id: "ripple",             sym: "XRP",  group: "port" },
  { id: "cardano",            sym: "ADA",  group: "port" },
  { id: "hedera-hashgraph",   sym: "HBAR", group: "port" },
  { id: "litecoin",           sym: "LTC",  group: "port" },
  { id: "dogecoin",           sym: "DOGE", group: "port" },
  { id: "shiba-inu",          sym: "SHIB", group: "port" },
  { id: "uniswap",            sym: "UNI",  group: "port" },
  { id: "decentraland",       sym: "MANA", group: "port" },
  { id: "the-graph",          sym: "GRT",  group: "port" },
  { id: "the-sandbox",        sym: "SAND", group: "port" },
  { id: "trust-wallet-token", sym: "TWT",  group: "port" },
];

const prev = (() => {
  try { return JSON.parse(readFileSync(OUT, "utf8")); }
  catch { return { coins: [], global: null, fng: null, uah: null }; }
})();

async function get(url, label) {
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      const r = await fetch(url, {
        headers: { "User-Agent": "kurs-crypto/1.0 (+https://protosdn.github.io/kurs/crypto/)" },
        signal: AbortSignal.timeout(25000),
      });
      if (!r.ok) throw new Error("HTTP " + r.status);
      return await r.json();
    } catch (e) {
      console.warn(`${label}: спроба ${attempt} не вдалася — ${e.message}`);
      if (attempt === 3) return null;
      await new Promise((res) => setTimeout(res, 3000 * attempt));
    }
  }
}

const num = (v) => {
  const n = typeof v === "number" ? v : parseFloat(v);
  return Number.isFinite(n) ? n : null;
};

/* Спарклайн від CoinGecko — 168 годинних точок за 7 днів.
   Для лінії на екрані шириною ~120px стільки не потрібно: проріджуємо. */
function thin(arr, want = 56) {
  if (!Array.isArray(arr)) return null;
  const pts = arr.map(num).filter((x) => x !== null && x > 0);
  if (pts.length < 8) return null;
  if (pts.length <= want) return pts.map((x) => +x.toPrecision(6));
  const step = (pts.length - 1) / (want - 1);
  const out = [];
  for (let i = 0; i < want; i++) out.push(+pts[Math.round(i * step)].toPrecision(6));
  return out;
}

const keepCoin = (sym) => prev.coins?.find((c) => c.sym === sym) || null;

/* ---------- Ціни й показники монет ---------- */
async function coins() {
  const ids = COINS.map((c) => c.id).join(",");
  const d = await get(
    "https://api.coingecko.com/api/v3/coins/markets?vs_currency=usd&ids=" + ids +
      "&order=market_cap_desc&sparkline=true&price_change_percentage=24h,7d,30d&precision=full",
    "CoinGecko · ціни"
  );
  const rows = Array.isArray(d) ? d : [];
  const byId = new Map(rows.map((x) => [x.id, x]));

  const missing = [];
  const out = COINS.map((want) => {
    const x = byId.get(want.id);
    const price = x ? num(x.current_price) : null;
    if (!x || !price) {
      missing.push(want.id);
      const old = keepCoin(want.sym);
      return old ? { ...old, group: want.group } : null;
    }
    return {
      id: want.id,
      sym: want.sym,
      group: want.group,
      name: x.name || want.sym,
      price,
      chg24: num(x.price_change_percentage_24h_in_currency),
      chg7: num(x.price_change_percentage_7d_in_currency),
      chg30: num(x.price_change_percentage_30d_in_currency),
      cap: num(x.market_cap),
      rank: num(x.market_cap_rank),
      vol: num(x.total_volume),
      ath: num(x.ath),
      athChg: num(x.ath_change_percentage),
      spark: thin(x.sparkline_in_7d?.price),
    };
  }).filter(Boolean);

  if (missing.length) console.warn("Не прийшли дані по id: " + missing.join(", "));
  return out;
}

/* ---------- Загальний ринок ---------- */
async function global_() {
  const d = await get("https://api.coingecko.com/api/v3/global", "CoinGecko · ринок");
  const g = d?.data;
  const cap = num(g?.total_market_cap?.usd);
  if (!cap) return prev.global;
  return {
    cap,
    vol: num(g?.total_volume?.usd),
    capChg24: num(g?.market_cap_change_percentage_24h_usd),
    btc: num(g?.market_cap_percentage?.btc),
    eth: num(g?.market_cap_percentage?.eth),
  };
}

/* ---------- Індекс страху і жадібності ---------- */
async function fng() {
  const d = await get("https://api.alternative.me/fng/?limit=1", "Fear & Greed");
  const row = d?.data?.[0];
  const value = num(row?.value);
  if (value === null) return prev.fng;
  return { value, cls: row?.value_classification || null };
}

/* ---------- Курс долара НБУ, щоб сторінка працювала без rates.json ---------- */
async function uah() {
  const d = await get(
    "https://bank.gov.ua/NBUStatService/v1/statdirectory/exchange?valcode=usd&json",
    "НБУ · долар"
  );
  const row = Array.isArray(d) ? d[0] : null;
  const rate = num(row?.rate);
  if (!rate || rate <= 0) return prev.uah;
  return { rate, date: row.exchangedate || null };
}

/* ---------- Збірка ---------- */
const [list, market, index, dollar] = await Promise.all([coins(), global_(), fng(), uah()]);

if (!list.length) {
  console.error("Немає ні свіжих цін, ні попередніх даних — файл не перезаписую.");
  process.exit(1);
}

const next = {
  updated: new Date().toISOString(),
  global: market,
  fng: index,
  uah: dollar,
  coins: list,
};

/* updated змінюється щоразу, тому для порівняння його прибираємо:
   інакше кожен запуск давав би коміт. */
const stable = (o) => JSON.stringify({ ...o, updated: null });
if (stable(next) === stable(prev)) {
  console.log("Дані не змінилися — коміту не буде.");
  writeFileSync("/tmp/unchanged", "1");
} else {
  mkdirSync("crypto", { recursive: true });
  writeFileSync(OUT, JSON.stringify(next, null, 1) + "\n");
  console.log(`Записано: монет — ${list.length}, ринок — ${market ? "є" : "немає"}, F&G — ${index ? index.value : "немає"}, USD/UAH — ${dollar ? dollar.rate : "немає"}`);
  for (const c of list) console.log(`  ${c.sym}: $${c.price} (24г ${c.chg24 === null ? "—" : c.chg24.toFixed(2) + "%"}${c.spark ? ", лінія " + c.spark.length : ", без лінії"})`);
}
