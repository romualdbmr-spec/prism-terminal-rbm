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
