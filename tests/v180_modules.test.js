// PRISM Terminal v1.8 (aperçu) — tests des 4 modules + question centrale par style
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const m = require("../v180_modules.js");
const core = require("../v170_core.js");

const rd = (f) => fs.readFileSync(path.join(__dirname, "..", f), "utf8");
const near = (a, b, eps) => assert.ok(Math.abs(a - b) <= (eps || 1e-6), a + " ≉ " + b);

function memStore() {
  const map = new Map();
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => { map.set(k, String(v)); },
    removeItem: (k) => { map.delete(k); },
    keys: () => [...map.keys()],
  };
}
function series(n, fn, start) {
  const out = [];
  let c = start || 100;
  for (let i = 0; i < n; i++) { const o = c; c = fn(i, c); out.push({ t: 1000 + i * 14400000, o, h: Math.max(o, c), l: Math.min(o, c), c, v: 1 }); }
  return out;
}

// ---------------------------------------------------------------- Question centrale
test("v1.8 : question centrale définie pour les 5 styles, mot à mot", () => {
  assert.equal(m.STYLE_QUESTIONS.dca, "Combien ai-je réellement versé et payé ?");
  assert.equal(m.STYLE_QUESTIONS.spot, "De quoi dépend réellement mon portefeuille ?");
  assert.equal(m.STYLE_QUESTIONS.swing, "Quelle amplitude mon exposition a-t-elle traversée ?");
  assert.equal(m.STYLE_QUESTIONS.intraday, "Où en suis-je par rapport à mes limites ?");
  assert.equal(m.STYLE_QUESTIONS.scalping, "Combien mon activité me coûte-t-elle ?");
  assert.deepEqual(Object.keys(m.STYLE_QUESTIONS), core.STYLE_ORDER);
  const src = rd("v180_modules.js");
  assert.match(src, /v180StyleQuestion/);
});

// ---------------------------------------------------------------- Seuil de Sommeil
test("Seuil de Sommeil : frais 0,12 % A/R estimés déduits, risque net estimé = perte maximale", () => {
  const r = m.computeSleepThreshold({ maxLossUsdc: 50, price: 50000, atrPct: 0.5, atrMultiple: 2, leverage: 1 });
  assert.equal(r.ok, true);
  near(r.stopDistPct, 1);
  near(r.stopDistAbs, 500);
  near(r.maxNotionalUsdc, 50 / (0.01 + 0.0012));
  near(r.estNetRiskUsdc, 50);
  near(r.estFeesUsdc + r.estMoveLossUsdc, 50);
  assert.ok(r.maxNotionalUsdc < 50 / 0.01, "les frais doivent réduire la taille");
  assert.equal(r.leverageAbovePrism, false);
  assert.match(r.gapNote, /gap nocturne/);
});

test("Seuil de Sommeil : saisies texte avec virgule française acceptées", () => {
  const r = m.computeSleepThreshold({ maxLossUsdc: "50", price: "2 500,5", atrPct: "1,5", atrMultiple: "1,5", leverage: "1" });
  assert.equal(r.ok, true);
  near(r.stopDistPct, 2.25);
});

test("Seuil de Sommeil : levier > 1× signalé factuellement, marge équivalente = taille ÷ levier", () => {
  const r = m.computeSleepThreshold({ maxLossUsdc: 100, price: 100, atrPct: 1, atrMultiple: 1.5, leverage: 3 });
  assert.equal(r.leverageAbovePrism, true);
  near(r.marginEquivUsdc, r.maxNotionalUsdc / 3);
  near(r.estNetRiskUsdc, 100);
});

test("Seuil de Sommeil : données manquantes ou invalides → « Donnée indisponible »", () => {
  for (const bad of [
    { maxLossUsdc: 50, price: null, atrPct: 0.5, atrMultiple: 1.5 },
    { maxLossUsdc: 50, price: 100, atrPct: undefined, atrMultiple: 1.5 },
    { maxLossUsdc: 0, price: 100, atrPct: 0.5, atrMultiple: 1.5 },
    { maxLossUsdc: -5, price: 100, atrPct: 0.5, atrMultiple: 1.5 },
    { maxLossUsdc: 50, price: -1, atrPct: 0.5, atrMultiple: 1.5 },
    { maxLossUsdc: "abc", price: 100, atrPct: 0.5, atrMultiple: 1.5 },
    { maxLossUsdc: 50, price: 100, atrPct: 0, atrMultiple: 1.5 },
    {},
  ]) {
    const r = m.computeSleepThreshold(bad);
    assert.equal(r.ok, false, JSON.stringify(bad));
    assert.match(r.message, /^Donnée indisponible/);
  }
});

// ---------------------------------------------------------------- Non-Trades
test("Non-Trades : création, motif normalisé, note bornée", () => {
  const r = m.createNonTradeEntry({ instId: "SOL-USDT-SWAP", priceAtObs: "150,2", reason: "FOMO", note: "x".repeat(500) }, 1000);
  assert.equal(r.ok, true);
  assert.equal(r.entry.symbol, "SOL");
  near(r.entry.priceAtObs, 150.2);
  assert.equal(r.entry.note.length, 200);
  assert.equal(r.entry.review, null);
  const r2 = m.createNonTradeEntry({ instId: "BTC-USDT-SWAP", priceAtObs: 1, reason: "<b>inconnu</b>" }, 1);
  assert.equal(r2.entry.reason, "Autre");
  assert.equal(m.createNonTradeEntry({ instId: "DOGE-USDT-SWAP", priceAtObs: 1 }).ok, false);
  const r3 = m.createNonTradeEntry({ instId: "BTC-USDT-SWAP", priceAtObs: null });
  assert.equal(r3.ok, false);
  assert.match(r3.error, /Donnée indisponible/);
});

test("Non-Trades : ajout, relecture, révélation et retrait sans mutation de la liste d'origine", () => {
  const e = m.createNonTradeEntry({ instId: "ETH-USDT-SWAP", priceAtObs: 2500, reason: "Doute" }, 5).entry;
  const l0 = [];
  const l1 = m.addNonTrade(l0, e);
  assert.equal(l0.length, 0);
  assert.equal(l1.length, 1);
  const l2 = m.setNonTradeReview(l1, e.id, "yes");
  assert.equal(l2[0].review, "yes");
  assert.equal(l1[0].review, null);
  const l3 = m.markRevealed(l2, e.id);
  assert.equal(l3[0].revealed, true);
  assert.equal(m.removeNonTrade(l3, e.id).length, 0);
  const s = m.summarizeNonTrades(l2);
  assert.deepEqual([s.count, s.reviewed, s.respected], [1, 1, 1]);
});

test("Relecture à l'aveugle : évolution observée descriptive, indisponible si prix manquant", () => {
  const e = { priceAtObs: 100 };
  const ev = m.observedEvolution(e, 110);
  assert.equal(ev.ok, true);
  near(ev.changePct, 10);
  near(m.observedEvolution(e, 95).changePct, -5);
  assert.equal(m.observedEvolution(e, null).ok, false);
  assert.match(m.observedEvolution(e, undefined).message, /Donnée indisponible/);
  const src = rd("v180_modules.js");
  assert.match(src, /Révéler l\\'?évolution observée/);
  assert.match(src, /Mode « Relecture à l\\'?aveugle »/);
});

test("Non-Trades : stockage isolé prism_v180_*, exemple fictif séparé, positions réelles intactes", () => {
  const st = memStore();
  const real = JSON.stringify({ "BTC-USDT-SWAP": { side: "LONG", entry: 60000, margin: 500 } });
  st.setItem("prism_v03_positions", real);
  const e = m.createNonTradeEntry({ instId: "BTC-USDT-SWAP", priceAtObs: 60000, reason: "FOMO" }, 9).entry;
  assert.equal(m.writeJson(m.NONTRADES_KEY, m.addNonTrade(m.readList(m.NONTRADES_KEY, st), e), st), true);
  m.writeJson(m.NONTRADES_DEMO_KEY, m.getDemoNonTrades(1e12), st);
  assert.equal(st.getItem("prism_v03_positions"), real);
  assert.equal(m.readList(m.NONTRADES_KEY, st).length, 1);
  assert.equal(m.readList(m.NONTRADES_DEMO_KEY, st).length, 3);
  for (const d of m.readList(m.NONTRADES_DEMO_KEY, st)) assert.equal(d.isDemo, true);
  assert.equal(m.readList(m.NONTRADES_KEY, st).some((x) => x.isDemo), false);
  // garde : aucune écriture hors prism_v180_*
  assert.equal(m.writeJson("prism_v03_positions", {}, st), false);
  assert.equal(st.getItem("prism_v03_positions"), real);
  for (const k of st.keys()) assert.ok(k === "prism_v03_positions" || k.startsWith("prism_v180_"), k);
});

test("Non-Trades : le module n'écrit jamais dans prism_v03_* et n'appelle jamais le cloud", () => {
  const src = rd("v180_modules.js");
  assert.equal(/localStorage\.(setItem|removeItem)\(\s*["']prism_v03/.test(src), false);
  assert.equal(/deletePosition|pushPosition|syncNow|tombstone/i.test(src), false);
  assert.equal(/fetch\(/.test(src), false, "le module doit rester hors ligne");
  const keys = src.match(/["']prism_[a-z0-9_]+["']/g) || [];
  for (const k of keys) {
    const key = k.slice(1, -1);
    assert.ok(key.startsWith("prism_v180_") || key === "prism_v03_positions" || key === "prism_v175_lucas_demo_positions" || key === "prism_v170_privacy_mode" || key === "prism_v170_trading_style", "clé inattendue " + key);
  }
});

// ---------------------------------------------------------------- Radar
test("Radar : Pearson parfait = 1, inverse = −1", () => {
  near(m.pearson([1, 2, 3, 4], [2, 4, 6, 8]), 1);
  near(m.pearson([1, 2, 3, 4], [-1, -2, -3, -4]), -1);
});

test("Radar Fausse Diversification : corrélations, médiane et part en bloc avec BTC", () => {
  const btc = series(40, (i, c) => c * (1 + 0.01 * Math.sin(i * 1.3) + 0.004 * Math.cos(i * 0.7)));
  const clone = btc.map((k) => ({ ...k, c: k.c * 2 }));
  const inverse = series(40, (i, c) => c * (1 - 0.01 * Math.sin(i * 1.3) - 0.004 * Math.cos(i * 0.7)));
  const candles = {
    "BTC-USDT-SWAP": { "4H": btc },
    "ETH-USDT-SWAP": { "4H": clone },
    "SOL-USDT-SWAP": { "4H": clone },
    "ENA-USDT-SWAP": { "4H": inverse },
  };
  const holdings = ["BTC-USDT-SWAP", "ETH-USDT-SWAP", "SOL-USDT-SWAP", "ENA-USDT-SWAP"].map((instId) => ({ instId, weight: 1 }));
  const r = m.computeDiversificationRadar(holdings, candles, "4H");
  assert.equal(r.ok, true);
  near(r.rows[1].corr, 1, 1e-9);
  near(r.rows[3].corr, -1, 1e-9);
  near(r.medianCorr, 1, 1e-9);
  near(r.blockSharePct, 75, 1e-9);
  assert.equal(r.highCount, 3);
  assert.ok(r.alerts.some((a) => /3 actifs ont une corrélation élevée/.test(a)));
});

test("Radar : historique insuffisant ou absent → « Indéterminé — historique insuffisant »", () => {
  const btc = series(40, (i, c) => c * (1 + 0.01 * Math.sin(i)));
  const short = btc.slice(0, 6);
  const r = m.computeDiversificationRadar([{ instId: "ETH-USDT-SWAP", weight: 1 }], { "BTC-USDT-SWAP": { "4H": btc }, "ETH-USDT-SWAP": { "4H": short } }, "4H");
  assert.equal(r.ok, false);
  assert.equal(r.medianCorr, null);
  assert.equal(r.blockSharePct, null);
  assert.match(r.message, /Indéterminé — historique insuffisant/);
  const r2 = m.computeDiversificationRadar([{ instId: "SOL-USDT-SWAP", weight: 1 }], {}, "1D");
  assert.equal(r2.rows[0].insufficient, true);
  assert.match(r2.message, /Indéterminé/);
  const mixed = m.computeDiversificationRadar([{ instId: "BTC-USDT-SWAP", weight: 1 }, { instId: "XRP-USDT-SWAP", weight: 1 }], { "BTC-USDT-SWAP": { "4H": btc } }, "4H");
  assert.equal(mixed.unknownCount, 1);
  assert.ok(mixed.alerts.some((a) => /Indéterminé — historique insuffisant pour XRP/.test(a)));
  const empty = m.computeDiversificationRadar([], {}, "4H");
  assert.equal(empty.ok, false);
});

test("Radar : pondération par exposition (marge × levier)", () => {
  assert.equal(m.positionExposure({ margin: 500, leverage: 2 }), 1000);
  assert.equal(m.positionExposure({ margin: 300 }), 300);
  assert.equal(m.positionExposure({ sizeUsdc: 250 }), 250);
  assert.equal(m.positionExposure(null), 0);
  const btc = series(40, (i, c) => c * (1 + 0.01 * Math.sin(i * 1.3)));
  const inv = series(40, (i, c) => c * (1 - 0.01 * Math.sin(i * 1.3)));
  const r = m.computeDiversificationRadar([{ instId: "ETH-USDT-SWAP", weight: 300 }, { instId: "ENA-USDT-SWAP", weight: 100 }], { "BTC-USDT-SWAP": { "4H": btc }, "ETH-USDT-SWAP": { "4H": btc }, "ENA-USDT-SWAP": { "4H": inv } }, "4H");
  near(r.blockSharePct, 75, 1e-9);
});

// ---------------------------------------------------------------- Révélateur P01–P05
test("P01 : 100 € puis 50 € → coût moyen réel 66,67 € ; frais totaux 2 € → 67,33 €", () => {
  const a = m.p01DcaAverage(0);
  assert.equal(a.realAverage.toFixed(2), "66.67");
  assert.equal(a.naiveAverage, 75);
  assert.equal(m.p01DcaAverage(2).averageWithFees.toFixed(2), "67.33");
  assert.equal(m.p01DcaAverage(99).feesTotal, 2);
});

test("P02 : −50 % puis +50 % = 75 € ; −20 % exige +25 % pour revenir à l'équilibre", () => {
  const a = m.p02PercentTrap(50);
  near(a.afterDrop, 50);
  near(a.sameRebound, 75);
  near(a.neededPct, 100);
  near(m.p02PercentTrap(20).neededPct, 25);
  assert.equal(m.p02PercentTrap(95).dropPct, 80);
  assert.equal(m.p02PercentTrap(1).dropPct, 10);
});

test("P03 : 10 unités → 2 € vs 10 € ; 12 unités → Indéterminé — profondeur insuffisante (carnet B)", () => {
  const a = m.p03Compare(10);
  near(a.A.costRt, 2);
  near(a.B.costRt, 10);
  near(m.p03Compare(2).B.costRt, 0.4);
  const b = m.p03Compare(12);
  assert.equal(b.A.ok, true);
  near(b.A.costRt, 4.4);
  assert.equal(b.B.ok, false);
  assert.equal(b.B.message, "Indéterminé — profondeur insuffisante");
});

test("P04 : Kaufman = 0 pour les deux trajets, amplitude ×50", () => {
  const r = m.p04Kaufman2D();
  near(r.kaufmanA, 0);
  near(r.kaufmanB, 0);
  near(r.ampA, 0.1, 1e-9);
  near(r.ampB, 5);
  near(r.ampRatio, 50, 1e-9);
});

test("P05 : 45 € + 8 € = 53 € > 50 € → dépassée de 3 € quel que soit le résultat (+31 / −31)", () => {
  const g = m.p05OutcomeBias("gain");
  const l = m.p05OutcomeBias("loss");
  assert.equal(g.netShock, 53);
  assert.equal(g.exceededBy, 3);
  assert.equal(l.exceededBy, 3);
  assert.equal(g.ruleRespected, false);
  assert.equal(g.outcome, 31);
  assert.equal(l.outcome, -31);
});

test("Codes Vidéo : normalisation P01–P05 et lecture de ?code=", () => {
  assert.equal(m.normalizeCode("p01"), "P01");
  assert.equal(m.normalizeCode(" P5 "), "P05");
  assert.equal(m.normalizeCode("P-03"), "P03");
  assert.equal(m.normalizeCode("P06"), null);
  assert.equal(m.normalizeCode("<script>"), null);
  assert.equal(m.codeFromSearch("?code=P04"), "P04");
  assert.equal(m.codeFromSearch("?x=1&code=p2"), "P02");
  assert.equal(m.codeFromSearch(""), null);
  assert.deepEqual(Object.keys(m.CODES), ["P01", "P02", "P03", "P04", "P05"]);
});

// ---------------------------------------------------------------- Sécurité & conformité
test("XSS : esc() neutralise &, <, >, guillemets et apostrophes", () => {
  assert.equal(m.esc("<img src=x onerror=alert(1)>\"'&"), "&lt;img src=x onerror=alert(1)&gt;\&quot;&#39;&amp;");
  const src = rd("v180_modules.js");
  const esc = src.slice(src.indexOf("function esc(s)"), src.indexOf("function esc(s)") + 300);
  assert.match(esc, /replace\(\/'\/g, "&#39;"\)/);
  // toute donnée utilisateur (note, motif, symbole) passe par esc()
  assert.match(src, /esc\(e\.note\)/);
  assert.match(src, /esc\(e\.reason\)/);
  assert.match(src, /esc\(e\.symbol\)/);
});

test("Conformité v1.8 : 0 signal, vocabulaire « estimé », mentions obligatoires mot à mot, cache ?v=1.8.0", () => {
  const forbidden = [/\bacheter\b/i, /\bvendre\b/i, /\brenforcer\b/i, /surachat/i, /survente/i, /coût réel/i, /github\.io/i, /\b(Victor|Paul|Inès|Aurèle|Astra)\b/];
  const src = rd("v180_modules.js");
  for (const re of forbidden) assert.equal(re.test(src), false, "motif interdit " + re);
  assert.match(src, /Coût estimé/);
  assert.match(src, /Risque net estimé/);
  assert.match(src, /0,12 % A\/R estimés/);
  assert.deepEqual([...m.MANDATORY_NOTICES], [...core.MANDATORY_NOTICES]);
  const html = rd("index.html");
  for (const n of core.MANDATORY_NOTICES) assert.ok(html.includes(n), "mention manquante : " + n);
  assert.match(html, /v180_modules\.js\?v=1\.9\.0/);
  assert.match(html, /v170_ui\.css\?v=1\.8\.0/);
  const ui = rd("v170_ui.js");
  assert.match(ui, /getMarketInfo180/);
  assert.match(ui, /getCandlesByInstAndTf/);
});

test("Palette v1.7.6 préservée : vert émeraude et badges neutres intacts", () => {
  const css = rd("v170_ui.css");
  assert.match(css, /--v17-ok: #0F8A5F/);
  assert.match(css, /#ECFDF5/);
  const v180 = css.slice(css.indexOf("v1.8 (aperçu)"));
  assert.ok(v180.length > 100);
  assert.equal(/\.v170-hm-cell|compression|expansion/i.test(v180), false);
});

// ---------------------------------------------------------------- Audit risques v01 : R1, O1, O2, O4
test("R1 Seuil de Sommeil : sonde perte 5 000 / ATR 0,05 % / 1× ATR → taille ≈ 2 941 176 USDC, levier effectif > 1×", () => {
  const r = m.computeSleepThreshold({ maxLossUsdc: 5000, capitalUsdc: 1000, price: 50000, atrPct: 0.05, atrMultiple: 1, leverage: 1 });
  assert.equal(r.ok, true);
  near(r.maxNotionalUsdc, 5000 / (0.0005 + 0.0012), 1e-6);
  assert.equal(Math.round(r.maxNotionalUsdc), 2941176);
  assert.equal(r.leverageAbovePrism, false, "levier saisi = 1×");
  assert.equal(r.effectiveLeverageAbovePrism, true);
  near(r.effectiveLeverage, r.maxNotionalUsdc / 1000);
  assert.equal(r.lossAbovePerTradeFrame, true);
  const src = rd("v180_modules.js");
  assert.match(src, /Levier effectif &gt; 1× \(limite PRISM\)/);
  // la ligne verte n'est affichée que si capital connu ET levier effectif ≤ 1× ET levier saisi ≤ 1×
  assert.match(src, /const inFrame = !r\.leverageAbovePrism && r\.capitalMissing === false && r\.effectiveLeverageAbovePrism === false && r\.lossAbovePerTradeFrame !== true;/);
  assert.match(src, /if \(inFrame\) \{/);
});

test("R1 Seuil de Sommeil : cas normal dans le cadre (capital 10 000, perte 50 → levier effectif ≤ 1×, perte ≤ 1 %)", () => {
  const r = m.computeSleepThreshold({ maxLossUsdc: 50, capitalUsdc: 10000, price: 50000, atrPct: 0.5, atrMultiple: 2, leverage: 1 });
  assert.equal(r.capitalMissing, false);
  assert.equal(r.effectiveLeverageAbovePrism, false);
  assert.ok(r.effectiveLeverage <= 1);
  assert.equal(r.lossAbovePerTradeFrame, false);
  near(r.riskPerTradeLimitUsdc, 100);
});

test("R1 Seuil de Sommeil : levier saisi < 1 rejeté/borné à 1×, marge équivalente jamais > taille", () => {
  for (const lev of [0.5, 0.1, "0,5", 0, -3]) {
    const r = m.computeSleepThreshold({ maxLossUsdc: 50, capitalUsdc: 10000, price: 50000, atrPct: 0.5, atrMultiple: 2, leverage: lev });
    assert.equal(r.leverage, 1, "levier " + lev);
    assert.ok(r.marginEquivUsdc <= r.maxNotionalUsdc + 1e-9);
    near(r.marginEquivUsdc, r.maxNotionalUsdc);
  }
  const r05 = m.computeSleepThreshold({ maxLossUsdc: 50, capitalUsdc: 10000, price: 50000, atrPct: 0.5, atrMultiple: 2, leverage: 0.5 });
  assert.equal(r05.leverageInputBelowMin, true);
  const r1 = m.computeSleepThreshold({ maxLossUsdc: 50, capitalUsdc: 10000, price: 50000, atrPct: 0.5, atrMultiple: 2, leverage: 1 });
  assert.equal(r1.leverageInputBelowMin, false);
  const src = rd("v180_modules.js");
  assert.match(src, /id="v180SleepLev" min="1"/);
  assert.equal(/id="v180SleepLev" min="0\.1"/.test(src), false);
  assert.match(src, /id="v180SleepCapital" min="1" step="100"/);
});

test("R1 Seuil de Sommeil : perte > 1 % du capital → alerte cadre 1 % / trade ; rappel « 1 % / trade · 3 % cumulé »", () => {
  const over = m.computeSleepThreshold({ maxLossUsdc: 150, capitalUsdc: 10000, price: 50000, atrPct: 5, atrMultiple: 1, leverage: 1 });
  assert.equal(over.lossAbovePerTradeFrame, true);
  near(over.lossShareOfCapitalPct, 1.5);
  const exact = m.computeSleepThreshold({ maxLossUsdc: 100, capitalUsdc: 10000, price: 50000, atrPct: 5, atrMultiple: 1, leverage: 1 });
  assert.equal(exact.lossAbovePerTradeFrame, false, "exactement 1 % reste dans le cadre");
  assert.match(over.frameNote, /1 % \/ trade · 3 % cumulé/);
  const src = rd("v180_modules.js");
  assert.match(src, /Perte maximale saisie &gt; 1 % du capital/);
  assert.match(src, /Cadre PRISM : 1 % \/ trade · 3 % cumulé/);
});

test("R1 Seuil de Sommeil : capital absent, nul ou invalide → levier effectif non vérifiable (jamais « dans le cadre »)", () => {
  for (const cap of [undefined, null, "", 0, -100, "abc", Infinity]) {
    const r = m.computeSleepThreshold({ maxLossUsdc: 50, capitalUsdc: cap, price: 50000, atrPct: 0.5, atrMultiple: 2, leverage: 1 });
    assert.equal(r.ok, true);
    assert.equal(r.capitalMissing, true, String(cap));
    assert.equal(r.effectiveLeverage, null);
    assert.equal(r.effectiveLeverageAbovePrism, null);
    assert.equal(r.lossAbovePerTradeFrame, null);
  }
  const fr = m.computeSleepThreshold({ maxLossUsdc: 50, capitalUsdc: "10 000", price: 50000, atrPct: 0.5, atrMultiple: 2, leverage: 1 });
  assert.equal(fr.capitalUsdc, 10000);
});

test("O1 Radar : une bougie manquante ne produit pas de rendement sur 2 périodes", () => {
  const H4 = 14400000;
  const full = series(40, (i, c) => c * (1 + 0.01 * Math.sin(i * 1.3) + 0.004 * Math.cos(i * 0.7)));
  const holed = full.filter((_, i) => i !== 10 && i !== 25);
  const rf = m.returnsByTime(full);
  const rh = m.returnsByTime(holed);
  assert.equal(rf.size, 39);
  // 2 trous → 2 rendements multi-périodes écartés : 37 − 2 = 35
  assert.equal(rh.size, 35);
  assert.equal(rh.has(full[11].t), false, "rendement sur 2 périodes après le trou écarté");
  assert.equal(rh.has(full[26].t), false);
  for (const [t, r] of rh.entries()) near(r, rf.get(t), 1e-12);
  assert.equal(m.inferPeriod(holed), H4);
  // la corrélation avec trous reste calculée uniquement sur des rendements d'1 période
  const btc = full;
  const c = m.correlationWithBtc(holed.map((k) => ({ ...k, c: k.c * 2 })), btc);
  assert.equal(c.n, 35);
  near(c.corr, 1, 1e-9);
});

test("O2 Relecture à l'aveugle : verdict figé une fois l'évolution révélée", () => {
  const e = m.createNonTradeEntry({ instId: "SOL-USDT-SWAP", priceAtObs: 150, reason: "FOMO" }, 7).entry;
  let l = m.addNonTrade([], e);
  l = m.setNonTradeReview(l, e.id, "yes");
  assert.equal(l[0].review, "yes");
  l = m.markRevealed(l, e.id);
  const after = m.setNonTradeReview(l, e.id, "no");
  assert.equal(after[0].review, "yes", "le verdict ne doit plus changer après révélation");
  assert.equal(after[0].revealed, true);
  const src = rd("v180_modules.js");
  assert.match(src, /Verdict verrouillé/);
});

test("O4 Non-Trades : readList revalide les entrées stockées et ignore les entrées corrompues", () => {
  const st = memStore();
  const good = m.createNonTradeEntry({ instId: "BTC-USDT-SWAP", priceAtObs: 60000, reason: "FOMO" }, 11).entry;
  const stored = [
    good,
    Object.assign({}, good, { id: "x1", instId: "DOGE-USDT-SWAP" }),
    Object.assign({}, good, { id: "x2", priceAtObs: "abc" }),
    Object.assign({}, good, { id: "x3", priceAtObs: -5 }),
    Object.assign({}, good, { id: "x4", priceAtObs: 0 }),
    Object.assign({}, good, { id: "x5", priceAtObs: null }),
    Object.assign({}, good, { id: "x6", priceAtObs: "<img src=x onerror=alert(1)>" }),
    Object.assign({}, good, { id: "x7", instId: "__proto__" }),
    Object.assign({}, good, { id: "x8", priceAtObs: Infinity }),
    null, 42, "texte",
    Object.assign({}, good, { id: "x9", priceAtObs: "150,5" }),
  ];
  st.setItem(m.NONTRADES_KEY, JSON.stringify(stored));
  const l = m.readList(m.NONTRADES_KEY, st);
  assert.deepEqual(l.map((e) => e.id), [good.id, "x9"]);
  st.setItem(m.NONTRADES_DEMO_KEY, JSON.stringify(m.getDemoNonTrades(1e12)));
  assert.equal(m.readList(m.NONTRADES_DEMO_KEY, st).length, 3, "l'exemple fictif reste valide");
});
