// PRISM Terminal v1.9 (aperçu) — tests du module « Trade en Direct » + micro-polish O6
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const m = require("../v190_live_trade.js");
const m180 = require("../v180_modules.js");

const rd = (f) => fs.readFileSync(path.join(__dirname, "..", f), "utf8");
const near = (a, b, eps) => assert.ok(Math.abs(a - b) <= (eps || 1e-6), a + " ≉ " + b);

function memStore() {
  const map = new Map();
  return { getItem: (k) => (map.has(k) ? map.get(k) : null), setItem: (k, v) => { map.set(k, String(v)); }, keys: () => [...map.keys()] };
}
// Série déterministe en dents de scie autour de 100 (période 12), amplitude ~4
function wave(n, base, amp) {
  const out = [];
  const b = base || 100, a = amp || 4;
  for (let i = 0; i < n; i++) {
    const c = b + a * Math.sin((2 * Math.PI * i) / 12 + 0.2);
    const o = b + a * Math.sin((2 * Math.PI * (i - 1)) / 12 + 0.2);
    out.push({ t: 1700000000000 + i * 14400000, o, h: c + 0.3, l: c - 0.3, c, v: 100 + (i % 5) * 10 });
  }
  return out;
}

// ---------------------------------------------------------------- Pivots
test("pivots fractals : détection déterministe des hauts et bas de la sinusoïde", () => {
  const c = wave(60);
  const p1 = m.findFractalPivots(c, 3);
  const p2 = m.findFractalPivots(c, 3);
  assert.deepEqual(p1, p2);
  assert.ok(p1.highs.length >= 3, "hauts " + p1.highs.length);
  assert.ok(p1.lows.length >= 3, "bas " + p1.lows.length);
  for (const h of p1.highs) for (let j = h.index - 3; j <= h.index + 3; j++) if (j !== h.index) assert.ok(c[h.index].h > c[j].h);
  for (const l of p1.lows) for (let j = l.index - 3; j <= l.index + 3; j++) if (j !== l.index) assert.ok(c[l.index].l < c[j].l);
});

test("pivots : un plateau n'est pas un pivot (inégalité stricte)", () => {
  const c = [];
  for (let i = 0; i < 15; i++) c.push({ t: i, o: 10, h: 11, l: 9, c: 10, v: 1 });
  const p = m.findFractalPivots(c, 3);
  assert.equal(p.highs.length, 0);
  assert.equal(p.lows.length, 0);
});

// ---------------------------------------------------------------- VWAP / volume / seuils ronds
test("VWAP = moyenne des prix typiques pondérée par le volume", () => {
  const c = [
    { t: 1, o: 10, h: 12, l: 9, c: 11, v: 2 },
    { t: 2, o: 11, h: 13, l: 10, c: 12, v: 6 },
  ];
  const tp1 = (12 + 9 + 11) / 3, tp2 = (13 + 10 + 12) / 3;
  near(m.computeVwap(c), (tp1 * 2 + tp2 * 6) / 8);
  assert.equal(m.computeVwap(c.map((x) => Object.assign({}, x, { v: 0 }))), null);
});

test("zone de fort volume : centrée sur la zone où le volume se concentre", () => {
  const c = wave(60, 100, 4);
  // gros volume sur les bougies proches de 100
  const cz = c.map((x) => Object.assign({}, x, { v: Math.abs(x.c - 100) < 1 ? 10000 : 10 }));
  const z = m.computeVolumeZone(cz, 24);
  assert.ok(z && Math.abs(z.price - 100) < 1.5, JSON.stringify(z));
  assert.ok(z.share > 0 && z.share <= 1);
});

test("seuils ronds : pas 1-2-5 × 10^k proche de 1 % du prix", () => {
  assert.equal(m.roundStep(95000), 1000);
  assert.equal(m.roundStep(3400), 50);
  assert.equal(m.roundStep(150), 2);
  assert.equal(m.roundStep(2.3), 0.02);
  assert.equal(m.roundStep(0), null);
  const lv = m.roundLevelsNear(100, 3);
  assert.deepEqual(lv, [97, 98, 99, 101, 102, 103]);
});

// ---------------------------------------------------------------- Nombre de tests
test("nombre de tests : épisodes distincts, bougies consécutives comptées une fois", () => {
  const mk = (l, h) => ({ t: 0, o: (l + h) / 2, h, l, c: (l + h) / 2, v: 1 });
  const c = [mk(90, 95), mk(99, 101), mk(99.5, 100.5), mk(90, 95), mk(100, 102), mk(90, 92)];
  assert.equal(m.countTests(c, 100, 0.2), 2);
  assert.equal(m.countTests(c, 80, 0.2), 0);
});

// ---------------------------------------------------------------- S/R global
test("S/R : 3 résistances au-dessus, 3 supports en dessous, triés par proximité, sources libellées", () => {
  const c = wave(120);
  const price = c[c.length - 1].c;
  const r = m.computeSupportResistance(c, price, "4H");
  assert.equal(r.ok, true);
  assert.ok(r.resistances.length > 0 && r.resistances.length <= 3);
  assert.ok(r.supports.length > 0 && r.supports.length <= 3);
  for (let i = 0; i < r.resistances.length; i++) {
    assert.ok(r.resistances[i].price > price);
    if (i) assert.ok(r.resistances[i].price > r.resistances[i - 1].price);
  }
  for (let i = 0; i < r.supports.length; i++) {
    assert.ok(r.supports[i].price < price);
    if (i) assert.ok(r.supports[i].price < r.supports[i - 1].price);
  }
  const labels = r.resistances.concat(r.supports).map((l) => l.label).join(" | ");
  assert.match(labels, /Pivot 4H|VWAP|Zone volume|Seuil rond/);
  for (const l of r.resistances.concat(r.supports)) {
    assert.ok(Number.isInteger(l.tests) && l.tests >= 0);
    near(l.distPct, (l.price - price) / price * 100, 1e-9);
    near(l.distAtr, Math.abs(l.price - price) / r.atr, 1e-9);
  }
});

test("S/R : déduplication — aucun couple de niveaux retenus plus proche que la tolérance n'est séparé au sein d'un même côté ; niveaux fusionnés listent leurs sources", () => {
  const c = wave(120);
  const r = m.computeSupportResistance(c, c[c.length - 1].c, "1H");
  const all = r.resistances.concat(r.supports);
  for (let i = 0; i < all.length; i++) for (let j = i + 1; j < all.length; j++) assert.ok(Math.abs(all[i].price - all[j].price) > r.mergeTolerance * 0.5);
  near(r.mergeTolerance, r.atr * 0.25);
  assert.ok(all.some((l) => l.sources.length >= 1));
});

test("S/R : les 4 unités acceptées, unité inconnue → 4H", () => {
  const c = wave(80);
  for (const tf of ["15m", "1H", "4H", "1D"]) assert.equal(m.computeSupportResistance(c, 100, tf).tf, tf);
  assert.equal(m.computeSupportResistance(c, 100, "1W").tf, "4H");
});

test("S/R : entrées invalides / NaN / historique insuffisant", () => {
  assert.equal(m.computeSupportResistance([], null, "4H").ok, false);
  assert.equal(m.computeSupportResistance(wave(5), 100, "4H").ok, false);
  assert.equal(m.computeSupportResistance(wave(50), NaN, "4H").ok, true); // repli : dernière clôture
  assert.equal(m.computeSupportResistance(wave(50), -5, "4H").ok, true);
  const flat = [];
  for (let i = 0; i < 30; i++) flat.push({ t: i, o: 10, h: 10, l: 10, c: 10, v: 1 });
  assert.equal(m.computeSupportResistance(flat, 10, "4H").ok, false);
  const dirty = wave(50).concat([{ t: 1, o: NaN, h: 1, l: 1, c: 1 }, null, "x"]);
  assert.equal(m.computeSupportResistance(dirty, 100, "4H").candles, 50);
});

test("parseOkxCandles : bougie en cours (confirm=0) exclue, tri chronologique", () => {
  const rows = [["3000", "3", "4", "2", "3.5", "10", "0", "0", "0"], ["1000", "1", "2", "0.5", "1.5", "5", "0", "0", "1"], ["2000", "2", "3", "1", "2.5", "7", "0", "0", "1"]];
  const c = m.parseOkxCandles(rows);
  assert.deepEqual(c.map((x) => x.t), [1000, 2000]);
  assert.equal(m.parseOkxCandles(rows, true).length, 3);
  assert.deepEqual(m.parseOkxCandles(null), []);
});

// ---------------------------------------------------------------- Thermomètre
test("thermomètre Long : écart brut et net (frais 0,12 % A/R), USDC", () => {
  const th = m.computePositionThermometer({ side: "LONG", entry: 100, stop: 95, tp: 110, sizeUsdc: 1000 }, 102, 2, 1000);
  assert.equal(th.ok, true);
  near(th.grossPct, 2);
  near(th.netPct, 1.88);
  near(th.grossUsdc, 20);
  near(th.feesUsdc, 1.2);
  near(th.netUsdc, 18.8);
  near(th.stop.distFromPricePct, (102 - 95) / 102 * 100);
  near(th.stop.distFromPriceAtr, 7 / 2);
  near(th.stop.riskUsdc, 1000 * (0.05 + 0.0012));
  near(th.stop.riskPctOfCapital, 5.12);
  assert.equal(th.stop.riskAbovePerTrade, true);
  near(th.tp.ratioTpStop, 10 / 5);
  near(th.effectiveLeverage, 1);
  assert.equal(th.effectiveLeverageAbovePrism, false);
});

test("thermomètre Short : sens inversé", () => {
  const th = m.computePositionThermometer({ side: "SHORT", entry: 100, stop: 104, tp: 92, sizeUsdc: 500 }, 98, 1, 1000);
  near(th.grossPct, 2);
  near(th.netPct, 1.88);
  near(th.netUsdc, 500 * 0.0188);
  near(th.stop.distFromPricePct, (104 - 98) / 98 * 100);
  near(th.stop.riskUsdc, 500 * (0.04 + 0.0012));
  near(th.tp.ratioTpStop, 8 / 4);
  near(th.effectiveLeverage, 0.5);
  const up = m.computePositionThermometer({ side: "SHORT", entry: 100, sizeUsdc: 500 }, 103, 1, 1000);
  near(up.grossPct, -3);
  assert.equal(up.stop.hasStop, false);
});

test("thermomètre : stop franchi, stop du côté opposé, entrées invalides", () => {
  const crossed = m.computePositionThermometer({ side: "LONG", entry: 100, stop: 95, sizeUsdc: 100 }, 94, 1, 1000);
  assert.equal(crossed.stop.crossed, true);
  const wrong = m.computePositionThermometer({ side: "LONG", entry: 100, stop: 105, sizeUsdc: 100 }, 101, 1, 1000);
  assert.equal(wrong.stop.stopOnCorrectSide, false);
  assert.equal(wrong.stop.riskUsdc, null);
  for (const bad of [null, undefined, "", "abc", NaN, 0, -1]) {
    assert.equal(m.computePositionThermometer({ side: "LONG", entry: bad }, 100, 1, 100).ok, false);
    assert.equal(m.computePositionThermometer({ side: "LONG", entry: 100 }, bad, 1, 100).ok, false);
  }
  const noSize = m.computePositionThermometer({ side: "LONG", entry: "100", stop: "98" }, "101", null, null);
  assert.equal(noSize.ok, true);
  assert.equal(noSize.netUsdc, null);
  assert.equal(noSize.stop.riskUsdc, null);
  assert.equal(noSize.effectiveLeverage, null);
  assert.equal(noSize.stop.distFromPriceAtr, null);
});

// ---------------------------------------------------------------- Cadre de risque
const P = (instId, o) => m.normalizeJournalPosition(instId, Object.assign({ side: "LONG", entry: 100, stop: 99, margin: 100, leverage: 1 }, o || {}));

test("cadre : cas dans le cadre → inFrame, aucune alerte de dépassement", () => {
  const f = m.computeRiskFrame([P("BTC-USDT-SWAP", { stop: 99.5, margin: 500 })], 1000, {});
  // risque = 500 × (0,5 % + 0,12 %) = 3,1 → 0,31 %
  near(f.rows[0].riskUsdc, 3.1);
  near(f.cumulativeRiskPct, 0.31);
  assert.equal(f.exceeded, false);
  assert.equal(f.inFrame, true);
});

test("cadre : alerte risque > 1 % / trade", () => {
  const f = m.computeRiskFrame([P("ETH-USDT-SWAP", { stop: 95, margin: 500 })], 1000, {});
  assert.equal(f.exceeded, true);
  assert.equal(f.inFrame, false);
  assert.ok(f.alerts.some((a) => /1 % \/ trade/.test(a.text)));
});

test("cadre : alerte risque cumulé > 3 %", () => {
  const list = [P("BTC-USDT-SWAP", { stop: 98.5, margin: 900 }), P("ETH-USDT-SWAP", { stop: 98.5, margin: 900 }), P("SOL-USDT-SWAP", { stop: 98.5, margin: 900 })];
  const f = m.computeRiskFrame(list, 5000, {});
  // chaque risque = 900 × 1,62 % = 14,58 → 0,29 % ; cumul 0,87 % → pas de dépassement
  assert.ok(f.cumulativeRiskPct < 3);
  const f2 = m.computeRiskFrame(list, 1000, {});
  assert.ok(f2.cumulativeRiskPct > 3);
  assert.ok(f2.alerts.some((a) => /3 % cumulé/.test(a.text)));
  assert.equal(f2.inFrame, false);
});

test("cadre : alerte levier effectif > 1× (position et cumulé)", () => {
  const f = m.computeRiskFrame([P("BTC-USDT-SWAP", { stop: 99.9, margin: 1500 })], 1000, {});
  assert.ok(f.alerts.some((a) => /levier effectif 1,50× > 1×/.test(a.text)), JSON.stringify(f.alerts));
  assert.equal(f.inFrame, false);
  const g = m.computeRiskFrame([P("BTC-USDT-SWAP", { stop: 99.9, margin: 600 }), P("ETH-USDT-SWAP", { stop: 99.9, margin: 600 })], 1000, {});
  assert.ok(g.alerts.some((a) => /cumulé .*1,20× > 1×/.test(a.text)), JSON.stringify(g.alerts));
});

test("cadre : capital absent / nul / NaN → non vérifiable, jamais « dans le cadre »", () => {
  for (const cap of [null, "", 0, "abc", NaN, -10]) {
    const f = m.computeRiskFrame([P("BTC-USDT-SWAP")], cap, {});
    assert.equal(f.inFrame, false);
    assert.equal(f.cumulativeRiskPct, null);
    assert.ok(f.alerts.some((a) => /Capital/.test(a.text)));
  }
});

test("cadre : position sans stop → non calculable, jamais « dans le cadre »", () => {
  const f = m.computeRiskFrame([P("BTC-USDT-SWAP", { stop: null, margin: 100 })], 1000, {});
  assert.equal(f.positionsWithoutStop, 1);
  assert.equal(f.inFrame, false);
});

// ---------------------------------------------------------------- Positions Journal (lecture seule)
test("positions : lecture de prism_v03_positions sans modifier le schéma, démo exclue, taille = marge × levier", () => {
  const map = {
    "BTC-USDT-SWAP": { side: "LONG", entry: 90000, stop: 88000, tp: 95000, margin: 200, leverage: 2 },
    "ETH-USDT-SWAP": { side: "short", entry: 3000, stop: 3100, sizeUsdc: 150 },
    "SOL-USDT-SWAP": { side: "LONG", entry: 150, isDemo: true },
    "XRP-USDT-SWAP": { side: "LONG", entry: "abc" },
  };
  const before = JSON.stringify(map);
  const list = m.readOpenPositions(map, []);
  assert.equal(JSON.stringify(map), before);
  assert.equal(list.length, 2);
  assert.equal(list[0].sizeUsdc, 400);
  assert.equal(list[1].side, "SHORT");
  assert.equal(list[1].sizeUsdc, 150);
  assert.deepEqual(m.readOpenPositions(null, null), []);
  assert.deepEqual(m.readOpenPositions([1, 2], "x"), []);
});

test("positions : entrées de journal « ouvert » avec entrée numérique ajoutées, clôturées ignorées", () => {
  const j = [
    { id: "1", instId: "SOL-USDT-SWAP", status: "ouvert", entry: 150, stop: 145 },
    { id: "2", instId: "XRP-USDT-SWAP", status: "cloture", entry: 2 },
    { id: "3", instId: "BTC-USDT-SWAP", status: "ouvert", price: "90 000" },
  ];
  const list = m.readOpenPositions({ "BTC-USDT-SWAP": { entry: 90000 } }, j);
  assert.deepEqual(list.map((p) => p.instId), ["BTC-USDT-SWAP", "SOL-USDT-SWAP"]);
});

test("simulation : étiquetée « Simulation pédagogique », actif sur liste blanche", () => {
  const s = m.buildSimulation({ instId: "<img src=x>", side: "short", entry: "100", stop: "105", sizeUsdc: "2000" });
  assert.equal(s.instId, "BTC-USDT-SWAP");
  assert.equal(s.label, "Simulation pédagogique");
  assert.equal(s.side, "SHORT");
  assert.equal(s.stop, 105);
});

// ---------------------------------------------------------------- Stockage isolé
test("stockage : préférences uniquement sous prism_v190_prefs", () => {
  const st = memStore();
  st.setItem("prism_v180_prefs", "{}");
  st.setItem("prism_v03_positions", "{}");
  assert.equal(m.writePrefs(st, { tf: "1H" }), true);
  assert.deepEqual(m.readPrefs(st), { tf: "1H" });
  assert.deepEqual(st.keys().sort(), ["prism_v03_positions", "prism_v180_prefs", "prism_v190_prefs"]);
  const src = rd("v190_live_trade.js");
  assert.doesNotMatch(src, /setItem\(\s*["'](?!prism_v190_)/);
  assert.doesNotMatch(src, /localStorage\.setItem/);
  assert.equal(m.PREFS_KEY, "prism_v190_prefs");
});

// ---------------------------------------------------------------- Barre
test("barre de positionnement : points bornés entre 0 et 100", () => {
  const c = wave(120);
  const sr = m.computeSupportResistance(c, 100, "4H");
  const th = m.computePositionThermometer({ side: "LONG", entry: 99, stop: 97, tp: 104, sizeUsdc: 100 }, 100, sr.atr, 1000);
  const bar = m.buildPositionBar(th, sr);
  assert.ok(bar.points.length >= 4);
  for (const p of bar.points) assert.ok(p.x >= 0 && p.x <= 100);
  assert.equal(m.buildPositionBar({ ok: false }, sr), null);
});

// ---------------------------------------------------------------- Contexte
test("corrélation BTC : identique = 1, historique insuffisant = indéterminé", () => {
  const c = wave(80);
  const r = m.correlationByTime(c, c);
  near(r.corr, 1, 1e-9);
  assert.equal(m.correlationByTime(c.slice(0, 5), c.slice(0, 5)).corr, null);
});

test("fenêtres 24 h : horaires fixes déterministes, heure de Paris, annonces manuelles seulement", () => {
  // 24/12/2026 14:00 Paris = 13:00 UTC
  const now = Date.UTC(2026, 11, 24, 13, 0);
  const w = m.upcomingWindows(now, [{ type: "CPI US", ts: now + 3600000 }, { type: "Vieux", ts: now - 7200000 }, { type: "<b>x</b>", ts: now + 1000 }]);
  assert.ok(w.windows.some((x) => x.kind === "us-open" && /15:30$/.test(x.paris)), JSON.stringify(w.windows));
  assert.ok(w.windows.some((x) => x.kind === "opt-weekly" && /09:00$/.test(x.paris)), JSON.stringify(w.windows));
  for (const x of w.windows) assert.ok(x.ts > now && x.ts <= now + 86400000);
  assert.equal(w.manualMacro.length, 2);
  // heure d'été US : 15/07/2027 10:00 UTC → ouverture 13:30 UTC = 15:30 Paris
  const s = m.upcomingWindows(Date.UTC(2027, 6, 15, 10, 0), []);
  assert.ok(s.windows.some((x) => x.kind === "us-open" && /15:30$/.test(x.paris)), JSON.stringify(s.windows));
});

// ---------------------------------------------------------------- Sécurité / conformité
test("esc() : échappement XSS complet", () => {
  assert.equal(m.esc("<img src=x onerror=\"a\"&'>"), "&lt;img src=x onerror=&quot;a&quot;&amp;&#39;&gt;");
  const src = rd("v190_live_trade.js");
  assert.doesNotMatch(src, /innerHTML\s*=\s*[^;]*\b(instId|label)\b(?![^;]*esc)/);
});

test("conformité : 0 URL github.io, 0 nom interne, 0 clé API, mentions obligatoires", () => {
  for (const f of ["v190_live_trade.js", "v190_live_trade.css", "index.html"]) {
    const s = rd(f);
    assert.doesNotMatch(s, /github\.io/i, f);
    assert.doesNotMatch(s, /victor|aurèle|aurele|paul —|lucas le|astra/i, f);
  }
  const s = rd("v190_live_trade.js");
  assert.doesNotMatch(s, /api[_-]?key|secret|passphrase|OK-ACCESS/i);
  assert.doesNotMatch(s, /\bachetez\b|\bvendez\b/i);
  assert.equal(m.MANDATORY_NOTICES.length, 4);
  assert.match(rd("index.html"), /v190_live_trade\.js/);
});

test("formatage FR : distances signées + / −", () => {
  assert.equal(m.fmtSignedPct(1.234), "+1,23 %");
  assert.equal(m.fmtSignedPct(-0.5), "−0,50 %");
  assert.equal(m.fmtSignedPct(0), "0,00 %");
});

// ---------------------------------------------------------------- O6 (Seuil de Sommeil v1.8)
test("O6 : ligne verte masquée si perte maximale > 1 % du capital même avec levier effectif ≤ 1×", () => {
  const r = m180.computeSleepThreshold({ maxLossUsdc: 15, capitalUsdc: 1000, price: 100, atrPct: 1, atrMultiple: 2, leverage: 1 });
  assert.equal(r.ok, true);
  assert.equal(r.lossAbovePerTradeFrame, true);
  assert.equal(r.effectiveLeverageAbovePrism, false);
  const src = rd("v180_modules.js");
  assert.match(src, /const inFrame = !r\.leverageAbovePrism && r\.capitalMissing === false && r\.effectiveLeverageAbovePrism === false && r\.lossAbovePerTradeFrame !== true;/);
  const ok = m180.computeSleepThreshold({ maxLossUsdc: 5, capitalUsdc: 1000, price: 100, atrPct: 1, atrMultiple: 2, leverage: 1 });
  assert.equal(ok.lossAbovePerTradeFrame, false);
});

// ---------------------------------------------------------------- v1.9 accueil écran partagé
const home = require("../v190_home.js");

test("accueil : watchlist PRISM = 11 actifs OKX (BTC, ETH, SOL, XRP, ENA, XLM, HBAR, BNB, DOGE, ADA, LINK)", () => {
  assert.deepEqual(home.WATCHLIST.map((a) => a.symbol), ["BTC", "ETH", "SOL", "XRP", "ENA", "XLM", "HBAR", "BNB", "DOGE", "ADA", "LINK"]);
  for (const a of home.WATCHLIST) assert.ok(m.ASSETS.some((x) => x.instId === a.instId), a.instId + " absent de Trade en Direct");
  assert.equal(home.isWatched("BTC-USDT-SWAP"), true);
  assert.equal(home.isWatched("<img src=x>"), false);
});

test("accueil : ticker OKX → prix, variation 24 h en % et en valeur ; entrées invalides", () => {
  const t = home.parseTicker({ instId: "BTC-USDT-SWAP", last: "48500", open24h: "47200", high24h: "49000", low24h: "47000" });
  near(t.changeAbs, 1300);
  near(t.changePct, 1300 / 47200 * 100);
  assert.equal(home.parseTicker({ instId: "X", last: "abc" }), null);
  assert.equal(home.parseTicker(null), null);
  assert.equal(home.parseTicker({ instId: "X", last: "10" }).changePct, null);
  assert.equal(home.fmtSignedPct(2.5), "+2,50 %");
  assert.equal(home.fmtSignedPct(-1), "−1,00 %");
});

test("accueil : sélection d'unité 15m / 1H / 4H / 1D (1J), inconnue → 4H", () => {
  // v2.0.1 : unités courtes ajoutées, unités historiques conservées dans l'ordre chronologique.
  assert.deepEqual(home.TIMEFRAMES, ["1m", "3m", "5m", "10m", "15m", "1H", "4H", "1D"]);
  assert.equal(home.TF_LABELS["1D"], "1J");
  assert.equal(home.normalizeTf("1W"), "4H");
});

test("accueil : tracé S/R — lignes R1–R3 / S1–S3 avec étiquette « ±X,XX % · N× ATR »", () => {
  const c = wave(120);
  const price = c[c.length - 1].c;
  const sr = m.computeSupportResistance(c, price, "4H");
  const lv = home.buildChartLevels(sr, null, price);
  assert.ok(lv.some((l) => l.kind === "res" && l.tag === "R1"));
  assert.ok(lv.some((l) => l.kind === "sup" && l.tag === "S1"));
  for (const l of lv) assert.match(l.label, /^[+−]\d+,\d{2} % · \d+,\d× ATR$/);
  assert.ok(!lv.some((l) => ["entry", "stop", "tp"].includes(l.kind)));
});

test("accueil : trade en cours → lignes Entrée / Stop-loss / Objectif avec distance en %", () => {
  const c = wave(120);
  const price = 100;
  const sr = m.computeSupportResistance(c, price, "4H");
  const lv = home.buildChartLevels(sr, { side: "LONG", entry: 98, stop: 95, tp: 104, source: "journal" }, price);
  const e = lv.find((l) => l.kind === "entry"), s = lv.find((l) => l.kind === "stop"), tp = lv.find((l) => l.kind === "tp");
  assert.equal(e.tag, "Entrée"); near(e.price, 98); assert.equal(e.label, "+2,04 %");
  assert.equal(s.tag, "Stop"); assert.equal(s.label, "−5,00 %");
  assert.equal(tp.tag, "Objectif"); assert.equal(tp.label, "+4,00 %");
  const sim = home.buildChartLevels(sr, { side: "SHORT", entry: 101, stop: 103, source: "simulation" }, price);
  assert.equal(sim.find((l) => l.kind === "entry").tag, "Sim. Entrée");
  assert.equal(sim.find((l) => l.kind === "entry").label, "+0,99 %");
  assert.ok(!sim.some((l) => l.kind === "tp"));
  const none = home.buildChartLevels(sr, { side: "LONG", entry: null, stop: "abc" }, price);
  assert.ok(!none.some((l) => ["entry", "stop", "tp"].includes(l.kind)));
});

test("accueil : géométrie bougies — bougies bornées, niveaux dans le tracé, étiquettes sans chevauchement", () => {
  const c = wave(150);
  const price = c[c.length - 1].c;
  const sr = m.computeSupportResistance(c, price, "4H");
  const lv = home.buildChartLevels(sr, { side: "LONG", entry: price * 0.99, stop: price * 0.97, tp: price * 1.02 }, price);
  for (const opts of [{ width: 900, height: 420 }, { width: 460, height: 440, padRight: 176, maxTicks: 3 }]) {
    const g = home.buildChartGeometry(c, lv, opts);
    assert.equal(g.ok, true);
    assert.equal(g.bars.length, home.CHART_BARS);
    for (const b of g.bars) { assert.ok(b.x >= 0 && b.x + b.w <= g.x2 + 1e-6); assert.ok(b.wickTop >= 0 && b.wickBot <= g.H); }
    const ys = g.levels.map((l) => l.labelY).sort((a, b) => a - b);
    for (let i = 1; i < ys.length; i++) assert.ok(ys[i] - ys[i - 1] >= 17 - 1e-9);
    for (const l of g.levels) assert.ok(l.y >= g.padT - 1e-6 && l.y <= g.H - g.padB + 1e-6);
    assert.ok(g.ticks.length <= (opts.maxTicks || 6));
  }
  assert.equal(home.buildChartGeometry([], [], {}).ok, false);
  assert.equal(home.buildChartGeometry(null, null, {}).ok, false);
});

test("accueil : sous-vues « Analyser avant d'agir » et stockage isolé prism_v190_home_prefs", () => {
  assert.deepEqual(home.SUBVIEWS.map((v) => v.label), ["Aperçu PRISM", "Trade en Direct", "Seuil de Sommeil", "Non-Trades", "Radar BTC"]);
  const st = memStore();
  home.writeHomePrefs(st, { instId: "ETH-USDT-SWAP", tf: "1H" });
  assert.deepEqual(st.keys(), ["prism_v190_home_prefs"]);
  assert.equal(home.readHomePrefs(st).tf, "1H");
});

test("accueil : conformité — scripts chargés, « Mes trades en cours », « Analyser avant d'agir », 0 TradingView, 0 github.io, 0 nom interne, 0 CTA de trading", () => {
  const html = rd("index.html");
  assert.match(html, /v190_home\.js/);
  assert.match(html, /v190_home\.css/);
  const src = rd("v190_home.js");
  assert.match(src, /Mes trades en cours/);
  assert.match(src, /Tester une simulation pédagogique/);
  assert.match(src, /Analyser avant d'agir/);
  for (const f of ["v190_home.js", "v190_home.css", "v190_live_trade.js"]) {
    const s = rd(f);
    assert.doesNotMatch(s, /tradingview/i, f);
    assert.doesNotMatch(s, /github\.io/i, f);
    assert.doesNotMatch(s, /victor|aurèle|aurele|astra/i, f);
  }
  assert.doesNotMatch(src, />\s*(Trader|Acheter|Vendre|Buy|Sell)\s*</i);
  assert.doesNotMatch(src, /localStorage\.setItem/);
  assert.equal(home.esc("<b>&\"'"), "&lt;b&gt;&amp;&quot;&#39;");
});

test("accueil : API Trade en Direct exposée pour la sélection d'actif / trade", () => {
  const src = rd("v190_live_trade.js");
  for (const fn of ["selectAsset", "selectPosition", "openSimulation", "getSelection"]) assert.match(src, new RegExp("function " + fn + "\\("));
});

// ================================================================ Correctifs audit risques v01 (R1–R3, O1–O3)
const homeAudit = require("../v190_home.js");

// ---------------------------------------------------------------- R1
test("R1 — thermomètre : Long entrée 100 / stop 105 / prix 110 → « Stop invalide (mauvais côté) », jamais de distance", () => {
  const th = m.computePositionThermometer({ side: "LONG", entry: 100, stop: 105, sizeUsdc: 100 }, 110, 1, 1000);
  assert.equal(th.stop.stopOnCorrectSide, false);
  assert.equal(m.stopDistanceLabel(th.stop), "Stop invalide (mauvais côté)");
  assert.equal(m.stopDistanceLabel(th.stop, "Stop à"), "Stop invalide (mauvais côté)");
  assert.doesNotMatch(m.stopDistanceLabel(th.stop, "Stop à"), /\d/);
  const src = rd("v190_live_trade.js");
  assert.match(src, /stopBad \? 'Stop enregistré' : 'Distance restante jusqu\\'au stop'/);
  assert.match(src, /esc\(api\.stopDistanceLabel\(th\.stop\)\)/);
  assert.doesNotMatch(src, /Stop côté opposé/);
});

test("R1 — Short entrée 100 / stop 95 → « Stop invalide (mauvais côté) » ; carte accueil identique", () => {
  const sh = m.computePositionThermometer({ side: "SHORT", entry: 100, stop: 95, sizeUsdc: 100 }, 98, 1, 1000);
  assert.equal(sh.stop.stopOnCorrectSide, false);
  assert.equal(m.stopDistanceLabel(sh.stop, "Stop à"), "Stop invalide (mauvais côté)");
  assert.equal(homeAudit.tradeStopLabel(sh), "Stop invalide (mauvais côté)");
  const lg = m.computePositionThermometer({ side: "LONG", entry: 100, stop: 105 }, 110, 1, 1000);
  assert.equal(homeAudit.tradeStopLabel(lg), "Stop invalide (mauvais côté)");
  // cas valides inchangés
  const ok = m.computePositionThermometer({ side: "LONG", entry: 100, stop: 95 }, 110, 1, 1000);
  assert.equal(m.stopDistanceLabel(ok.stop), m.fmtNum((110 - 95) / 110 * 100, 2) + " %");
  assert.equal(homeAudit.tradeStopLabel(ok), "Stop à " + m.fmtNum((110 - 95) / 110 * 100, 2) + " %");
  const crossed = m.computePositionThermometer({ side: "LONG", entry: 100, stop: 95 }, 94, 1, 1000);
  assert.equal(homeAudit.tradeStopLabel(crossed), "Stop atteint / franchi");
  assert.equal(homeAudit.tradeStopLabel(m.computePositionThermometer({ side: "LONG", entry: 100 }, 110, 1, 1000)), "Aucun stop enregistré");
  assert.equal(homeAudit.tradeStopLabel(null), "Aucun stop enregistré");
  assert.match(rd("v190_home.js"), /const stopTxt = api\.tradeStopLabel\(th\);/);
});

// ---------------------------------------------------------------- R2
test("R2 — fraîcheur : échec OKX conservant l'ancien horodatage + « Données non actualisées depuis HH:MM » (Paris)", () => {
  const t0 = Date.UTC(2026, 11, 24, 13, 5, 0); // 14:05 Paris (UTC+1)
  const ok = m.freshnessStatus([{ hasData: true, receivedAt: t0, failed: false }]);
  assert.equal(ok.stale, false);
  assert.equal(ok.lastSuccessAt, t0);
  const bad = m.freshnessStatus([{ hasData: true, receivedAt: t0, failed: true }]);
  assert.equal(bad.stale, true);
  assert.equal(bad.since, t0);
  assert.equal(bad.text, "Données non actualisées depuis 14:05");
  // plusieurs données : on retient la plus ancienne donnée conservée non actualisée
  const mix = m.freshnessStatus([
    { hasData: true, receivedAt: t0 + 600000, failed: false },
    { hasData: true, receivedAt: t0 + 300000, failed: true },
    { hasData: true, receivedAt: t0, failed: true },
  ]);
  assert.equal(mix.text, "Données non actualisées depuis 14:05");
  // échec sans donnée conservée : pas de mention « depuis » (message d'indisponibilité)
  assert.equal(m.freshnessStatus([{ hasData: false, receivedAt: null, failed: true }]).stale, false);
  assert.equal(m.freshnessStatus([]).lastSuccessAt, null);
  // heure d'hiver : UTC+1 ; contrôle du format HH:MM
  assert.equal(m.fmtHmParis(Date.UTC(2026, 11, 24, 22, 30)), "23:30");
});

test("R2 — code : aucun horodatage global réécrit à chaque tentative (fetchedAt supprimé), réception horodatée au succès", () => {
  for (const f of ["v190_live_trade.js", "v190_home.js"]) {
    const s = rd(f);
    assert.doesNotMatch(s, /fetchedAt/, f);
    assert.match(s, /lastAttemptAt/, f);
  }
  const live = rd("v190_live_trade.js");
  assert.match(live, /data\.liveAt\[id\] = Date\.now\(\)/);
  assert.match(live, /data\.candlesAt\[k\] = Date\.now\(\)/);
  const home = rd("v190_home.js");
  assert.match(home, /D\.tickersAt = Date\.now\(\)/);
  assert.match(home, /D\.candlesAt\[ck\] = Date\.now\(\)/);
  assert.match(home, /freshnessNote\(\)/);
});

// ---------------------------------------------------------------- R3
test("R3 — stop / objectif hors échelle : « N niveau(x) hors échelle » dans la légende", () => {
  const candles = wave(90, 100, 3);
  const g1 = homeAudit.buildChartGeometry(candles, [{ kind: "stop", price: 40, tag: "Stop", label: "" }], {});
  assert.equal(g1.hiddenLevels, 1);
  assert.equal(homeAudit.hiddenLevelsLabel(g1.hiddenLevels), "1 niveau hors échelle");
  const g2 = homeAudit.buildChartGeometry(candles, [{ kind: "stop", price: 40 }, { kind: "tp", price: 400 }], {});
  assert.equal(g2.hiddenLevels, 2);
  assert.equal(homeAudit.hiddenLevelsLabel(2), "2 niveaux hors échelle");
  assert.equal(homeAudit.hiddenLevelsLabel(0), "");
  const items = homeAudit.buildLegendItems({ ok: true }, { source: "journal", stop: 40, tp: 101 }, g1.levels, g1.hiddenLevels);
  assert.ok(items.some((i) => i.text === "1 niveau hors échelle"), JSON.stringify(items));
  assert.match(rd("v190_home.js"), /api\.buildLegendItems\(sr, trade, drawn, geo\.ok \? geo\.hiddenLevels : 0\)/);
});

// ---------------------------------------------------------------- O1
test("O1 — Journal : lecture de prism_v02_journal (clé réelle) en complément de prism_v03_positions", () => {
  assert.equal(m.JOURNAL_KEY, "prism_v02_journal");
  assert.equal(m.POS_KEY, "prism_v03_positions");
  assert.doesNotMatch(rd("v190_live_trade.js"), /prism_v03_journal/);
  const list = m.readOpenPositions({}, [
    { id: "j1", instId: "SOL-USDT-SWAP", entry: 150, stop: 145, status: "ouvert" },
    { id: "j2", instId: "XRP-USDT-SWAP", entry: 2, status: "cloture" },
  ]);
  assert.deepEqual(list.map((p) => p.instId), ["SOL-USDT-SWAP"]);
  assert.equal(list[0].key, "jr:j1");
});

// ---------------------------------------------------------------- O2
test("O2 — légende accueil : « Entrée (simulation) » seulement si une ligne d'entrée est réellement tracée", () => {
  const sim = { source: "simulation", entry: null, stop: null, tp: null };
  const none = homeAudit.buildLegendItems({ ok: true }, sim, [{ kind: "res" }, { kind: "sup" }], 0);
  assert.ok(!none.some((i) => /Entrée/.test(i.text)), JSON.stringify(none));
  const withEntry = homeAudit.buildLegendItems({ ok: true }, Object.assign({}, sim, { entry: 100 }), [{ kind: "res" }, { kind: "entry" }], 0);
  assert.ok(withEntry.some((i) => i.text === "Entrée (simulation)"));
  // entrée hors échelle : non tracée ⇒ pas dans la légende, mais mention « hors échelle »
  const candles = wave(90, 100, 3);
  const g = homeAudit.buildChartGeometry(candles, [{ kind: "entry", price: 10 }], {});
  assert.equal(g.hiddenLevels, 1);
  const hid = homeAudit.buildLegendItems({ ok: true }, Object.assign({}, sim, { entry: 10 }), g.levels, g.hiddenLevels);
  assert.ok(!hid.some((i) => /Entrée/.test(i.text)));
  assert.ok(hid.some((i) => i.text === "1 niveau hors échelle"));
  const real = homeAudit.buildLegendItems({ ok: false }, { source: "journal", stop: 95 }, [{ kind: "entry" }, { kind: "stop" }], 0);
  assert.deepEqual(real.map((i) => i.text), ["Entrée", "Stop-loss"]);
  assert.doesNotMatch(rd("v190_home.js"), /if \(trade\) legend\.push/);
});

// ---------------------------------------------------------------- O3
test("O3 — correlationByTime : rendements uniquement entre bougies espacées d'exactement 1 période", () => {
  const H = 14400000;
  const a = [], b = [];
  for (let i = 0; i < 60; i++) {
    const c = 100 + 3 * Math.sin(i / 3) + (i % 4) * 0.4;
    a.push({ t: 1700000000000 + i * H, o: c, h: c + 1, l: c - 1, c, v: 1 });
    b.push({ t: 1700000000000 + i * H, o: c, h: c + 1, l: c - 1, c: c * (1 + 0.001 * ((i * 7) % 5)), v: 1 });
  }
  const full = m.correlationByTime(a, b);
  assert.equal(full.n, 59);
  // bougie manquante dans b (indice 30) : le rendement qui saute 2 périodes est exclu des deux séries
  const bGap = b.filter((_, i) => i !== 30);
  const gap = m.correlationByTime(a, bGap);
  assert.equal(gap.n, 57, "n=" + gap.n);
  // vérification directe : Pearson sur les seuls rendements d'exactement 1 période, alignés par horodatage de fin
  const rets1 = (c) => { const mp = new Map(); for (let i = 1; i < c.length; i++) if (c[i].t - c[i - 1].t === H) mp.set(c[i].t, c[i].c / c[i - 1].c - 1); return mp; };
  const ra = rets1(a), rb = rets1(bGap);
  const x = [], y = [];
  for (const [t, r] of ra) if (rb.has(t)) { x.push(r); y.push(rb.get(t)); }
  assert.equal(x.length, 57);
  near(gap.corr, m.pearson(x, y), 1e-12);
});
