var VERSION = "2";

/* Дані збирає GitHub Actions у crypto.json двічі на годину. Сторінка спершу
   малює їх (щоб відкривалася миттєво й працювала без мережі), а тоді тихо
   підтягує живі ціни напряму з CoinGecko. Якщо живий запит не вдався —
   лишаються дані з файлу, без помилок на екрані. */

/* Перелік монет задано тут, а не лише в crypto.json: якщо склад змінюється,
   сторінка одразу показує новий, не чекаючи наступного збору даних. */
var CG_LIST = ["bitcoin","ethereum","ripple","cardano","litecoin","dogecoin",
               "shiba-inu","uniswap","decentraland","the-graph","the-sandbox","trust-wallet-token"];
var CG_IDS = CG_LIST.join(",");
var K_QTY = "crypto-qty-v1", K_TAB = "crypto-tab-v1", K_SORT = "crypto-sort-v1";

var DATA = { updated:null, global:null, fng:null, uah:null, coins:[] };
var qty = {}, tab = "market", sortBy = "cap", live = false, opened = {};

function $(id){ return document.getElementById(id); }
function store(k,v){ try{ localStorage.setItem(k,v); }catch(e){} }
function recall(k){ try{ return localStorage.getItem(k); }catch(e){ return null; } }

/* ---------- числа ---------- */
function fmt(x,d){ return x.toLocaleString("uk-UA",{minimumFractionDigits:d,maximumFractionDigits:d}); }
/* Ціна без хвостових нулів: $2,34 замість $2,340, але й без зайвої точності. */
function fmtMax(x,d){ return x.toLocaleString("uk-UA",{minimumFractionDigits:Math.min(2,d),maximumFractionDigits:d}); }

/* Дрібні монети (SHIB) — показуємо три значущі цифри, а не чотири нулі. */
function digits(x){
  var a = Math.abs(x);
  if(a >= 1000) return 0;
  if(a >= 100) return 2;
  if(a >= 1) return 3;
  if(a >= 0.01) return 4;
  if(a === 0) return 2;
  return Math.min(12, -Math.floor(Math.log10(a)) + 2);
}
function usd(x){ return x === null || x === undefined ? "—" : "$" + fmtMax(x, digits(x)); }
function uah(x){
  if(x === null || x === undefined || !DATA.uah) return "";
  var v = x * DATA.uah.rate;
  return fmtMax(v, digits(v)) + " ₴";
}
function big(x){
  if(x === null || x === undefined) return "—";
  var a = Math.abs(x);
  if(a >= 1e12) return "$" + fmt(x/1e12, 2) + " трлн";
  if(a >= 1e9)  return "$" + fmt(x/1e9, 1) + " млрд";
  if(a >= 1e6)  return "$" + fmt(x/1e6, 1) + " млн";
  return usd(x);
}
function cls(x){ return x === null || x === undefined ? "flat" : (x > 0.05 ? "up" : (x < -0.05 ? "down" : "flat")); }
function pct(x){
  if(x === null || x === undefined) return "—";
  var s = x > 0.05 ? "+" : (x < -0.05 ? "−" : "");
  return s + fmt(Math.abs(x), 2) + "%";
}
function esc(s){ return String(s).replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;").replace(/"/g,"&quot;"); }

/* ---------- спарклайн ---------- */
function spark(pts, trend){
  if(!pts || pts.length < 8) return "";
  var min = Math.min.apply(null, pts), max = Math.max.apply(null, pts);
  var span = max - min || Math.abs(max) || 1;
  var d = "";
  for(var i=0;i<pts.length;i++){
    var x = (i / (pts.length - 1)) * 100;
    var y = 26 - ((pts[i] - min) / span) * 24;
    d += (i ? " " : "") + x.toFixed(2) + "," + y.toFixed(2);
  }
  var color = trend > 0.05 ? "var(--jade)" : (trend < -0.05 ? "var(--rose)" : "var(--paper-dim)");
  return '<svg viewBox="0 0 100 28" preserveAspectRatio="none" aria-hidden="true">' +
    '<polyline points="' + d + '" fill="none" stroke="' + color +
    '" stroke-width="1.5" stroke-linejoin="round" stroke-linecap="round" vector-effect="non-scaling-stroke"/></svg>';
}

/* ---------- індекс страху і жадібності ---------- */
function fngName(v){
  if(v <= 24) return "екстремальний страх";
  if(v <= 44) return "страх";
  if(v <= 55) return "нейтрально";
  if(v <= 75) return "жадібність";
  return "екстремальна жадібність";
}

/* ---------- завантаження ---------- */
function load(){
  fetch("crypto.json?t=" + Date.now(), { cache:"no-store" })
    .then(function(r){ if(!r.ok) throw new Error("HTTP " + r.status); return r.json(); })
    .then(function(j){
      if(j && j.coins && j.coins.length){
        DATA = j;
        DATA.coins = j.coins.filter(function(c){ return CG_LIST.indexOf(c.id) > -1; });
        pruneQty();
      }
      draw();
    })
    .catch(function(){ draw(); })
    .then(refresh);
}

/* Живі ціни напряму з CoinGecko. Доповнює дані з файлу, не замінює їх. */
function refresh(){
  var btn = $("reloadBtn");
  if(btn){ btn.disabled = true; btn.textContent = "…"; }
  return fetch("https://api.coingecko.com/api/v3/coins/markets?vs_currency=usd&ids=" + CG_IDS +
      "&order=market_cap_desc&sparkline=false&price_change_percentage=24h,7d,30d&precision=full",
      { cache:"no-store" })
    .then(function(r){ if(!r.ok) throw new Error("HTTP " + r.status); return r.json(); })
    .then(function(rows){
      if(!Array.isArray(rows) || !rows.length) throw new Error("порожньо");
      var byId = {};
      for(var i=0;i<rows.length;i++) byId[rows[i].id] = rows[i];
      var hit = 0;
      for(var j=0;j<DATA.coins.length;j++){
        var c = DATA.coins[j], x = byId[c.id];
        if(!x || !(x.current_price > 0)) continue;
        hit++;
        c.price = x.current_price;
        c.name  = x.name || c.name;
        c.cap   = x.market_cap;
        c.vol   = x.total_volume;
        c.rank  = x.market_cap_rank;
        c.ath   = x.ath;
        c.athChg = x.ath_change_percentage;
        if(x.price_change_percentage_24h_in_currency !== null) c.chg24 = x.price_change_percentage_24h_in_currency;
        if(x.price_change_percentage_7d_in_currency !== null)  c.chg7  = x.price_change_percentage_7d_in_currency;
        if(x.price_change_percentage_30d_in_currency !== null) c.chg30 = x.price_change_percentage_30d_in_currency;
      }
      if(!hit) throw new Error("не зійшлися id");
      live = true;
      DATA.updated = new Date().toISOString();
      draw();
    })
    .catch(function(){ /* тихо: на екрані лишаються дані з файлу */ })
    .then(function(){
      if(btn){ btn.disabled = false; btn.textContent = "Оновити"; }
    });
}

/* ---------- верхній рядок про свіжість ---------- */
function drawWhen(){
  var el = $("whenLine");
  if(!DATA.updated){ el.textContent = "дані не завантажилися — перевір мережу й онови сторінку"; return; }
  var t = new Date(DATA.updated);
  var old = (Date.now() - t.getTime()) > 3 * 3600 * 1000;
  var time = t.toLocaleString("uk-UA", { hour:"2-digit", minute:"2-digit" });
  var day = t.toLocaleString("uk-UA", { day:"2-digit", month:"2-digit" });
  var head = live ? "живі ціни" : "дані зі сховища";
  var when = live ? time : time + " · " + day;
  var rate = DATA.uah ? " · долар НБУ " + fmt(DATA.uah.rate, 2) + " ₴" : "";
  el.innerHTML = esc(head) + ', <b class="' + (old ? "stale" : "") + '">' + esc(when) + "</b>" + esc(rate);
}

/* ---------- ринок ---------- */
function drawMarket(){
  var g = DATA.global;
  $("mCap").textContent = g ? big(g.cap) : "—";
  var chg = $("mCapChg");
  chg.textContent = g ? pct(g.capChg24) : "";
  chg.className = "delta num " + (g ? cls(g.capChg24) : "flat");
  $("mVol").textContent = g && g.vol ? "обіг за добу " + big(g.vol) : "";
  $("mBtc").textContent = g && g.btc !== null ? fmt(g.btc, 1) + "%" : "—";
  $("mEth").textContent = g && g.eth !== null ? fmt(g.eth, 1) + "%" : "—";

  var f = DATA.fng;
  $("mFng").textContent = f ? f.value + " · " + fngName(f.value) : "—";
  $("mFngDot").style.left = (f ? Math.max(1, Math.min(99, f.value)) : 50) + "%";
}

function sortCoins(list){
  var k = sortBy === "24" ? "chg24" : (sortBy === "7" ? "chg7" : "cap");
  return list.slice().sort(function(a,b){
    var x = a[k], y = b[k];
    if(x === null || x === undefined) return 1;
    if(y === null || y === undefined) return -1;
    return y - x;
  });
}

function rowHtml(c){
  var det = [
    ["за 7 днів", '<span class="' + cls(c.chg7) + '">' + pct(c.chg7) + "</span>"],
    ["за 30 днів", '<span class="' + cls(c.chg30) + '">' + pct(c.chg30) + "</span>"],
    ["капіталізація", big(c.cap)],
    ["місце в ринку", c.rank ? "№" + c.rank : "—"],
    ["обіг за добу", big(c.vol)],
    ["від максимуму", c.athChg === null || c.athChg === undefined ? "—" : pct(c.athChg)]
  ];
  var dl = "";
  for(var i=0;i<det.length;i++) dl += "<div><dt>" + det[i][0] + "</dt><dd>" + det[i][1] + "</dd></div>";

  var u = uah(c.price);
  return '<div class="row' + (opened[c.sym] ? " open" : "") + '" data-sym="' + c.sym + '" role="button" tabindex="0">' +
    '<div class="sym">' + esc(c.sym) + "<small>" + esc(c.name || "") + "</small></div>" +
    '<div class="spark">' + spark(c.spark, c.chg7) + "</div>" +
    '<div class="pr"><div class="p num">' + usd(c.price) + "</div>" +
      '<div class="d num ' + cls(c.chg24) + '">' + pct(c.chg24) + "</div>" +
      (u ? '<div class="uah num">' + u + "</div>" : "") + "</div>" +
    '<div class="more"><dl>' + dl + "</dl></div>" +
    "</div>";
}

function drawList(){
  var port = [], ref = [];
  for(var i=0;i<DATA.coins.length;i++){
    (DATA.coins[i].group === "ref" ? ref : port).push(DATA.coins[i]);
  }
  var a = sortCoins(port), b = sortCoins(ref), ha = "", hb = "";
  for(var j=0;j<a.length;j++) ha += rowHtml(a[j]);
  for(var k=0;k<b.length;k++) hb += rowHtml(b[k]);
  $("listPort").innerHTML = ha;
  $("listRef").innerHTML = hb;
  $("hPort").style.display = a.length ? "" : "none";
}

/* ---------- портфель ---------- */
function loadQty(){
  try{ qty = JSON.parse(recall(K_QTY) || "{}") || {}; }catch(e){ qty = {}; }
}

/* Монети портфеля — усі, крім ринкових орієнтирів (BTC, ETH). */
function portCoins(){
  return DATA.coins.filter(function(c){ return c.group !== "ref"; });
}

/* Якщо монету прибрали зі списку, її стара кількість більше не повинна
   підсумовуватись — інакше підсумок рахував би те, чого на екрані немає. */
function pruneQty(){
  var keep = {}, list = portCoins(), changed = false;
  for(var i=0;i<list.length;i++) keep[list[i].sym] = 1;
  for(var sym in qty){ if(!keep[sym]){ delete qty[sym]; changed = true; } }
  if(changed) store(K_QTY, JSON.stringify(qty));
}
function parseQty(s){
  var n = parseFloat(String(s).replace(/\s/g,"").replace(",", "."));
  return Number.isFinite(n) && n > 0 ? n : 0;
}

function portTotals(){
  var now = 0, ago24 = 0, ago7 = 0, any = false;
  for(var i=0;i<DATA.coins.length;i++){
    var c = DATA.coins[i], q = qty[c.sym];
    if(!q || !(c.price > 0)) continue;
    any = true;
    var v = q * c.price;
    now += v;
    ago24 += (c.chg24 === null || c.chg24 === undefined) ? v : q * (c.price / (1 + c.chg24/100));
    ago7  += (c.chg7  === null || c.chg7  === undefined) ? v : q * (c.price / (1 + c.chg7/100));
  }
  return { any:any, now:now, d24:now - ago24, p24:ago24 ? (now/ago24 - 1) * 100 : null,
           d7:now - ago7, p7:ago7 ? (now/ago7 - 1) * 100 : null };
}

/* Перерахунок сум без перемальовування полів вводу: інакше з'їжджав би курсор
   у тому полі, яке зараз редагують. Частки оновлюємо в усіх рядках одразу —
   бо нова кількість змінює знаменник для кожного активу. */
function updateResults(){
  var t = portTotals();
  $("pTotal").textContent = t.any ? usd(t.now) : "—";
  $("pTotalUah").textContent = t.any ? (uah(t.now) || "") : "впиши кількість монет нижче";

  function setCell(id, delta, p){
    var el = $(id);
    if(!t.any){ el.textContent = "—"; el.className = "v num flat"; return; }
    el.textContent = pct(p) + "  " + (delta >= 0 ? "+" : "−") + fmt(Math.abs(delta), 2) + " $";
    el.className = "v num " + cls(p);
  }
  setCell("pChg24", t.d24, t.p24);
  setCell("pChg7", t.d7, t.p7);

  var price = {};
  for(var i=0;i<DATA.coins.length;i++) price[DATA.coins[i].sym] = DATA.coins[i].price;

  var rows = $("listQty").querySelectorAll(".qty");
  for(var j=0;j<rows.length;j++){
    var inp = rows[j].querySelector("input");
    if(!inp) continue;
    var sym = inp.getAttribute("data-sym");
    var q = qty[sym] || 0, p = price[sym];
    var v = q && p ? q * p : 0;
    rows[j].querySelector(".res .v").textContent = v ? usd(v) : "—";
    rows[j].querySelector(".res .s").textContent = v && t.now
      ? fmt(v / t.now * 100, 1) + "%" + (uah(v) ? " · " + uah(v) : "") : "";
  }
  return t;
}

function drawPort(){
  var t = portTotals();
  var h = "", list = portCoins();
  for(var i=0;i<list.length;i++){
    var c = list[i], q = qty[c.sym] || 0, v = q && c.price ? q * c.price : 0;
    var share = v && t.now ? fmt(v / t.now * 100, 1) + "%" : "";
    h += '<div class="qty">' +
      '<div class="sym">' + esc(c.sym) + "<small>" + usd(c.price) + "</small></div>" +
      '<input inputmode="decimal" autocomplete="off" data-sym="' + c.sym + '" value="' +
        (q ? esc(String(q)) : "") + '" aria-label="Кількість ' + esc(c.sym) + '" placeholder="0">' +
      '<div class="res"><div class="v">' + (v ? usd(v) : "—") + "</div>" +
        '<div class="s">' + (v ? esc(share) + (uah(v) ? " · " + uah(v) : "") : "") + "</div></div>" +
      "</div>";
  }
  $("listQty").innerHTML = h;
  updateResults();
}

function draw(){
  drawWhen();
  drawMarket();
  drawList();
  drawPort();
}

/* ---------- перемикачі ---------- */
function setTab(t){
  tab = t; store(K_TAB, t);
  $("tabMarket").className = t === "market" ? "on" : "";
  $("tabPort").className = t === "port" ? "on" : "";
  $("marketView").className = t === "market" ? "" : "hide";
  $("portView").className = t === "port" ? "" : "hide";
  $("marketPlate").className = "screen" + (t === "market" ? "" : " hide");
  $("portPlate").className = "screen" + (t === "port" ? "" : " hide");
}
function setSort(s){
  sortBy = s; store(K_SORT, s);
  $("sortCap").className = s === "cap" ? "on" : "";
  $("sort24").className = s === "24" ? "on" : "";
  $("sort7").className = s === "7" ? "on" : "";
  drawList();
}

/* ---------- події ---------- */
$("tabMarket").onclick = function(){ setTab("market"); };
$("tabPort").onclick = function(){ setTab("port"); };
$("sortCap").onclick = function(){ setSort("cap"); };
$("sort24").onclick = function(){ setSort("24"); };
$("sort7").onclick = function(){ setSort("7"); };
$("reloadBtn").onclick = function(){ refresh(); };

/* Розкриття рядка: слухаємо контейнер, бо рядки перемальовуються. */
function rowToggle(e){
  var row = e.target.closest ? e.target.closest(".row") : null;
  if(!row) return;
  var sym = row.getAttribute("data-sym");
  opened[sym] = !opened[sym];
  row.className = "row" + (opened[sym] ? " open" : "");
}
$("listPort").addEventListener("click", rowToggle);
$("listRef").addEventListener("click", rowToggle);
function rowKey(e){
  if(e.key === "Enter" || e.key === " "){ e.preventDefault(); rowToggle(e); }
}
$("listPort").addEventListener("keydown", rowKey);
$("listRef").addEventListener("keydown", rowKey);

/* Кількість монет: зберігаємо одразу й перераховуємо всі суми. */
$("listQty").addEventListener("input", function(e){
  var inp = e.target;
  if(!inp || inp.tagName !== "INPUT") return;
  var sym = inp.getAttribute("data-sym"), v = parseQty(inp.value);
  if(v) qty[sym] = v; else delete qty[sym];
  store(K_QTY, JSON.stringify(qty));
  updateResults();
});

$("clearBtn").onclick = function(){
  qty = {}; store(K_QTY, "{}"); drawPort();
};

/* ---------- старт ---------- */
loadQty();
setTab(recall(K_TAB) === "port" ? "port" : "market");
setSort(recall(K_SORT) === "24" ? "24" : (recall(K_SORT) === "7" ? "7" : "cap"));
var verEl = document.querySelector(".ver");
if(verEl) verEl.textContent = "версія " + VERSION;
load();
