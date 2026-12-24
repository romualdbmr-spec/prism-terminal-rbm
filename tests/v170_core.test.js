const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const core = require("../v170_core.js");
const core160 = require("../v160_core.js");

function makeSyntheticCandles(count, startPrice, step, amp) {
  const out = [];
  let p = startPrice;
  for (let i = 0; i < count; i++) {
    const o = p;
    const delta = (i % 2 === 0 ? 1 : -1) * step;
    const c = Math.max(1, o + delta);
    const h = Math.max(o, c) + amp;
    const l = Math.max(0.5, Math.min(o, c) - amp);
    out.push({ t: 1700000000000 + i * 900000, o, h, l, c, v: 100 + (i % 5) * 10 });
    p = c;
  }
  return out;
}

test("v170_core expose la version 1.7.0, les 6 actifs et les 4 horizons", () => {
  assert.equal(core.VERSION, "1.7.0");
  assert.equal(core.WATCHLIST.length, 6);
  assert.deepEqual(core.TIMEFRAMES, ["15m", "1H", "4H", "1D"]);
});

test("Ratio de Kaufman distingue mouvement régulier vs marché haché (0-100 %)", () => {
  // Mouvement quasi linéaire -> proche 100 %
  const smooth = [];
  for (let i = 0; i < 25; i++) {
    const c = 100 + i * 2;
    smooth.push({ t: i, o: c - 1, h: c + 1, l: c - 2, c, v: 100 });
  }
  const kSmooth = core.computeKaufmanEfficiency(smooth, 20);
  assert.equal(kSmooth.pct, 100);
  assert.equal(kSmooth.label, "Mouvement régulier");
  assert.equal(kSmooth.lookbackBars, 20);

  // Zigzag haché -> proche 0 %
  const choppy = makeSyntheticCandles(25, 100, 3, 1);
  const kChop = core.computeKaufmanEfficiency(choppy, 20);
  assert.ok(kChop.pct <= 15);
  assert.equal(kChop.label, "Marché haché");
});

test("Repère de position dans le range (7j / 30j / 90j) renvoie 0-100 % sans surachat/survente", () => {
  const daily = [];
  for (let i = 0; i < 90; i++) {
    daily.push({ t: i, o: 100, h: 120, l: 80, c: i === 89 ? 110 : 100, v: 500 });
  }
  const ranges = core.computeRangePositions(daily);
  assert.equal(ranges.length, 3);
  assert.equal(ranges[0].key, "7j");
  assert.equal(ranges[0].pct, 75);
  assert.equal(ranges[0].barsUsed, 7);
  assert.equal(ranges[2].barsUsed, 90);
});

test("Heatmap Multi-UT utilise uniquement les 3 états autorisés : Compression, Neutre, Expansion", () => {
  const allowed = new Set(["Compression", "Neutre", "Expansion"]);
  const candles = makeSyntheticCandles(35, 47000, 50, 120);
  const map = { "BTC-USDT-SWAP": { "15m": candles, "1H": candles, "4H": candles, "1D": candles } };
  const hm = core.buildMultiTfHeatmap(map, [core.WATCHLIST[0]]);
  assert.equal(hm.rows.length, 1);
  for (const tf of core.TIMEFRAMES) {
    const cell = hm.rows[0].cells[tf];
    assert.ok(allowed.has(cell.state), "État non autorisé : " + cell.state);
    assert.ok(cell.lookbackBars > 0);
  }
});

test("Exemple fictif Lucas s'intègre avec v160_core et déclenche l'alerte levier > 1x", () => {
  const pos = core.getLucasDemoPositions();
  const summary = core160.computePortfolioRiskSummary(pos);
  assert.equal(summary.count, 3);
  assert.equal(summary.positionsLeverageAbove1, 1);
  assert.deepEqual(summary.leverageAbove1InstIds, ["SOL-USDT-SWAP"]);
});

test("Bot lecture seule : bandeau exact, statut Arrêté (0 position, 0 trade), 4 verrous", () => {
  assert.equal(core.BOT_READONLY_SPEC.readonlyBanner, "Lecture seule — aucun ordre, aucune action OKX");
  assert.equal(core.BOT_READONLY_SPEC.statusLabel, "Arrêté (0 position, 0 trade)");
  assert.equal(core.BOT_READONLY_SPEC.locks.length, 4);
  assert.equal(core.BOT_READONLY_SPEC.pipeline.length, 4);
});

test("Conformité stricte v1.7 : 0 signal, 0 surachat/survente, 0 github.io, 0 nom interne, mentions statiques", () => {
  const rd = (f) => fs.readFileSync(path.join(__dirname, "..", f), "utf8");
  const forbidden = [
    /\bacheter\b/i,
    /\bvendre\b/i,
    /\brenforcer\b/i,
    /déplacer le stop/i,
    /surachat/i,
    /survente/i,
    /breakout imminent/i,
    /potentiel restant/i,
    /github\.io/i,
    /\b(Victor|Paul|Inès|Aurèle|Astra)\b/,
  ];
  for (const f of ["v170_core.js", "v170_ui.js", "v170_ui.css"]) {
    const txt = rd(f);
    for (const re of forbidden) {
      assert.equal(re.test(txt), false, "Motif interdit " + re + " trouvé dans " + f);
    }
  }
  const html = rd("index.html");
  for (const notice of core.MANDATORY_NOTICES) {
    assert.ok(html.includes(notice), "Mention statique manquante dans index.html : " + notice);
  }
  assert.equal(/github\.io/i.test(html), false, "github.io trouvé dans index.html");
});

test("Style / Horizon expose les 5 profils descriptifs (dca, spot, swing, intraday, scalping)", () => {
  assert.deepEqual(core.STYLE_ORDER, ["dca", "spot", "swing", "intraday", "scalping"]);
  for (const k of core.STYLE_ORDER) {
    assert.ok(core.TRADING_STYLES[k], "Profil manquant : " + k);
    assert.equal(core.TRADING_STYLES[k].guideLines.length, 3);
  }
  assert.equal(core.TRADING_STYLES.dca.hidePerpNoise, true);
  assert.equal(core.TRADING_STYLES.spot.hidePerpNoise, true);
  assert.equal(core.TRADING_STYLES.swing.hidePerpNoise, false);
});

test("Sous la bougie : bougies 1H identiques, clôture 0 €, perte latente 240 € vs 120 €", () => {
  const a = core.buildSousLaBougie(0);
  const b = core.buildSousLaBougie(16);
  assert.deepEqual(a.btcOhlc, b.btcOhlc);
  assert.deepEqual(a.ethOhlc, b.ethOhlc);
  assert.equal(a.closePnlEur, 0);
  assert.equal(b.closePnlEur, 0);
  assert.equal(a.maxLatentLossEur, 240);
  assert.equal(b.maxLatentLossEur, 120);
  assert.equal(a.limitExceeded, true);
  assert.equal(b.limitExceeded, false);
  assert.equal(core.SOUS_LA_BOUGIE_DEMO.badge, "Exemple pédagogique");
});

test("Crash-Test de la Nuit : chocs symétriques et interruption au seuil de maintenance", () => {
  assert.deepEqual(core.NIGHT_SHOCKS, [-35, -20, -10, -5, 5, 10, 20]);
  const pos = { "X-USDT-SWAP": { side: "LONG", entry: 100, margin: 100, leverage: 5, liq: 80.5 } };
  const r = core.simulateNightCrashTest(pos, -35);
  assert.equal(r.items[0].code, "interrupted");
  assert.equal(r.items[0].pnl, -100);
  assert.equal(r.badge, "Simulation locale");
  const up = core.simulateNightCrashTest(core.getLucasDemoPositions(), 10);
  assert.equal(up.count, 3);
});

test("Check-list Anti-FOMO : 4 points, récapitulatif calme", () => {
  assert.equal(core.ANTI_FOMO_ITEMS.length, 4);
  assert.equal(core.summarizeAntiFomo({ risk: true, stop: true, macro: true, style: true }).summary, "4/4 vérifié");
  const s = core.summarizeAntiFomo({ risk: true });
  assert.equal(s.done, 1);
  assert.equal(s.missing.length, 3);
});

test("Compteur Caché de Frais : 1 mois et 1 an", () => {
  const r = core.computeHiddenFeeCounter({ roundTripsPerWeek: 10, avgSizeUsdc: 1000, feeRoundTripPct: 0.12, capitalUsdc: 10000 });
  assert.ok(Math.abs(r.year.feesUsdc - 624) < 1e-9);
  assert.ok(Math.abs(r.month.feesUsdc - 52) < 1e-9);
  assert.ok(Math.abs(r.year.pctOfCapital - 6.24) < 1e-9);
});

test("Kaufman 2D : 4 libellés croisés avec l'amplitude ATR%", () => {
  assert.equal(core.classifyKaufmanAmplitude(70, 0.3).label, "Progression régulière et limitée");
  assert.equal(core.classifyKaufmanAmplitude(70, 1.0).label, "Mouvement ample et direct");
  assert.equal(core.classifyKaufmanAmplitude(20, 0.3).label, "Oscillations limitées");
  assert.equal(core.classifyKaufmanAmplitude(20, 1.0).label, "Agitation importante");
});

test("Vocabulaire et carte : « coût estimé d'aller-retour », titre « État observé du marché — PRISM »", () => {
  const fs = require("node:fs");
  const path = require("node:path");
  for (const f of ["v170_core.js", "v170_ui.js", "v175_modules.js", "index.html"]) {
    const txt = fs.readFileSync(path.join(__dirname, "..", f), "utf8");
    assert.equal(/coût réel/i.test(txt), false, "« coût réel » dans " + f);
    assert.equal(/github\.io/i.test(txt), false, "github.io dans " + f);
    assert.equal(/\b(Victor|Paul|Inès|Aurèle|Astra)\b/.test(txt), false, "nom interne dans " + f);
  }
  assert.equal(core.MARKET_CARD_TITLE, "État observé du marché — PRISM");
  // B1 : le pied de carte reprend mot à mot les 4 mentions obligatoires.
  assert.deepEqual(core.MARKET_CARD_NOTICES, core.MANDATORY_NOTICES);
  for (const n of core.MANDATORY_NOTICES) assert.ok(core.MARKET_CARD_FOOTER.includes(n));
  const html = fs.readFileSync(path.join(__dirname, "..", "index.html"), "utf8");
  assert.ok(html.includes("v175_modules.js"));
});
