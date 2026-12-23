const test = require("node:test");
const assert = require("node:assert/strict");
const core = require("../v160_core.js");

test("v160_core expose la version 1.6.1 et la signature conforme", () => {
  assert.equal(core.VERSION, "1.6.1");
  assert.match(core.SIGNATURE, /Comprendre avant d'agir/);
  assert.match(core.SIGNATURE, /0 signal/);
});

test("computePositionMetrics calcule risque, R/R et distance SL -> Liquidation (LONG et SHORT)", () => {
  const longMetrics = core.computePositionMetrics({
    instId: "AAA-USDT-SWAP",
    side: "LONG",
    entry: 100,
    stop: 92,
    tp: 106,
    margin: 1000,
    leverage: 10,
    liq: 91.2,
  }, { currentPrice: 98, atr: 5 });

  assert.equal(longMetrics.sizeUsdc, 10000);
  assert.ok(Math.abs(longMetrics.entryToStopPct - 8) < 1e-6);
  // (92 - 91.2) / 92 * 100 = 0.869565... % -> danger (< 2 %)
  assert.ok(Math.abs(longMetrics.stopToLiqPct - 0.869565217) < 1e-4);
  assert.equal(longMetrics.stopLiqSeverity, "danger");
  assert.ok(Math.abs(longMetrics.riskUsdc - 800) < 1e-6);
  assert.ok(Math.abs(longMetrics.rewardUsdc - 600) < 1e-6);
  assert.ok(Math.abs(longMetrics.rr - 0.75) < 1e-6);
  assert.ok(Math.abs(longMetrics.latentPnlUsdc - (-200)) < 1e-6);
  assert.ok(Math.abs(longMetrics.latentRoePct - (-20)) < 1e-6);
  // |98 - 92| / 5 = 1.2 -> intermediaire
  assert.equal(longMetrics.atrMeter.valid, true);
  assert.equal(longMetrics.atrMeter.zone, "intermediaire");

  const shortMetrics = core.computePositionMetrics({
    instId: "BBB-USDT-SWAP",
    side: "SHORT",
    entry: 100,
    stop: 105,
    tp: 85,
    margin: 500,
    leverage: 4,
    liq: 112,
  });

  assert.equal(shortMetrics.sizeUsdc, 2000);
  // (112 - 105) / 105 * 100 = 6.6667 % -> ok (>= 4 %)
  assert.ok(Math.abs(shortMetrics.stopToLiqPct - 6.666666) < 1e-4);
  assert.equal(shortMetrics.stopLiqSeverity, "ok");
  assert.ok(Math.abs(shortMetrics.riskUsdc - 100) < 1e-6);
  assert.ok(Math.abs(shortMetrics.rewardUsdc - 300) < 1e-6);
  assert.ok(Math.abs(shortMetrics.rr - 3) < 1e-6);
});

test("computePortfolioRiskSummary agrège exposition, risque cumulé et corrélation (Long, Short, Mixte)", () => {
  const allLong = core.computePortfolioRiskSummary({
    "A-USDT-SWAP": { side: "LONG", entry: 10, stop: 9, tp: 12, margin: 100, leverage: 5, liq: 8.85 },
    "B-USDT-SWAP": { side: "LONG", entry: 20, stop: 19, tp: 24, margin: 200, leverage: 5, liq: 18.4 },
    "C-USDT-SWAP": { side: "LONG", entry: 50, stop: 48, tp: 55, margin: 100, leverage: 2, liq: 40 },
  }, { riskCapUsdc: 100 });

  assert.equal(allLong.count, 3);
  assert.equal(allLong.longCount, 3);
  assert.equal(allLong.shortCount, 0);
  assert.equal(allLong.totalMarginUsdc, 400);
  assert.equal(allLong.totalExposureUsdc, 1700);
  // A: 50, B: 50, C: 8 -> 108 USDC
  assert.ok(Math.abs(allLong.totalRiskUsdc - 108) < 1e-6);
  assert.equal(allLong.overCap, true);
  assert.equal(allLong.correlation.concentrationPct, 100);
  assert.match(allLong.correlation.summary, /3\/3 Long/);
  assert.equal(allLong.dangerSlLiqCount, 1); // A: (9-8.85)/9 = 1.67%
  assert.equal(allLong.warnSlLiqCount, 1);   // B: (19-18.4)/19 = 3.16%

  const mixed = core.computePortfolioRiskSummary([
    { instId: "A-USDT-SWAP", side: "LONG", entry: 100, stop: 95, margin: 100, leverage: 1 },
    { instId: "B-USDT-SWAP", side: "SHORT", entry: 100, stop: 105, margin: 100, leverage: 1 },
  ]);
  assert.equal(mixed.correlation.dominantSide, "MIXTE");
  assert.equal(mixed.correlation.concentrationPct, 50);
  assert.match(mixed.correlation.summary, /Équilibré/);
});

test("simulateMarketShock simule En cours, Stop touché, Liquidation atteinte et Objectif atteint", () => {
  const positions = {
    "L1-USDT-SWAP": { side: "LONG", entry: 100, stop: 94, tp: 104, margin: 100, leverage: 10, liq: 91 },
    "S1-USDT-SWAP": { side: "SHORT", entry: 100, stop: 106, tp: 95, margin: 100, leverage: 5, liq: 118 },
  };

  // Choc -3 % : L1 en cours (-30 USDC), S1 en cours (+15 USDC)
  const s3 = core.simulateMarketShock(positions, -3);
  assert.equal(s3.openCount, 2);
  assert.ok(Math.abs(s3.totalSimulatedPnlUsdc - (-15)) < 1e-6);

  // Choc -7 % : L1 stop touché à 94 (-60 USDC), S1 TP atteint à 95 (+25 USDC)
  const s7 = core.simulateMarketShock(positions, -7);
  assert.equal(s7.stoppedCount, 1);
  assert.equal(s7.tpCount, 1);
  assert.ok(Math.abs(s7.totalSimulatedPnlUsdc - (-35)) < 1e-6);

  // Choc -15 % : L1 liquidé (-100 USDC = -marge), S1 TP atteint (+25 USDC)
  const s15 = core.simulateMarketShock(positions, -15);
  assert.equal(s15.liquidatedCount, 1);
  assert.equal(s15.tpCount, 1);
  assert.ok(Math.abs(s15.totalSimulatedPnlUsdc - (-75)) < 1e-6);
  assert.ok(Math.abs(s15.marginImpactPct - (-37.5)) < 1e-6);

  // Choc +5 % : L1 TP atteint (+40 USDC), S1 en cours (-25 USDC)
  const sp5 = core.simulateMarketShock(positions, 5);
  assert.equal(sp5.tpCount, 1);
  assert.equal(sp5.openCount, 1);
  assert.ok(Math.abs(sp5.totalSimulatedPnlUsdc - 15) < 1e-6);
});

test("computeAtrNoiseMeter classe correctement les 3 zones et gère les divisions par 0 / valeurs nulles", () => {
  const z1 = core.computeAtrNoiseMeter(100, 98, 3); // 2/3 = 0.667
  assert.equal(z1.valid, true);
  assert.equal(z1.zone, "bruit");

  const z2 = core.computeAtrNoiseMeter(100, 97, 2); // 3/2 = 1.5
  assert.equal(z2.valid, true);
  assert.equal(z2.zone, "intermediaire");

  const z3 = core.computeAtrNoiseMeter(100, 94, 2); // 6/2 = 3.0
  assert.equal(z3.valid, true);
  assert.equal(z3.zone, "hors_bruit");

  const badZero = core.computeAtrNoiseMeter(100, 95, 0);
  assert.equal(badZero.valid, false);
  assert.equal(badZero.ratio, null);

  const badNull = core.computeAtrNoiseMeter(100, null, 2);
  assert.equal(badNull.valid, false);
});

test("computeRobustnessScore distingue une structure robuste d'une structure tendue et gère 0 position", () => {
  const empty = core.computeRobustnessScore({});
  assert.equal(empty.score, null);
  assert.equal(empty.tier, "aucune");

  const robust = core.computeRobustnessScore([
    { instId: "BTC-USDT-SWAP", side: "LONG", entry: 50000, stop: 48000, tp: 55000, margin: 1000, leverage: 1 },
    { instId: "ETH-USDT-SWAP", side: "SHORT", entry: 2000, stop: 2080, tp: 1800, margin: 1000, leverage: 1 },
  ], {
    riskCapUsdc: 100,
    atrByInst: { "BTC-USDT-SWAP": 800, "ETH-USDT-SWAP": 30 },
  });
  assert.equal(robust.criteria.length, 4);
  assert.ok(robust.score >= 85, "Score attendu >= 85, reçu " + robust.score);
  assert.equal(robust.tier, "robuste");

  const fragile = core.computeRobustnessScore([
    { instId: "X-USDT-SWAP", side: "LONG", entry: 10, stop: 9.2, tp: 10.5, margin: 4000, leverage: 10, liq: 9.13 },
    { instId: "Y-USDT-SWAP", side: "LONG", entry: 20, stop: 18.5, tp: 21, margin: 1000, leverage: 10, liq: 18.2 },
  ], {
    riskCapUsdc: 100,
    atrByInst: { "X-USDT-SWAP": 1.2, "Y-USDT-SWAP": 2.0 },
  });
  assert.ok(fragile.score <= 25, "Score attendu <= 25, reçu " + fragile.score);
});

test("Cas limites : positions sans SL/TP/liq, valeurs invalides, filtrage Journal", () => {
  const noSl = core.computePositionMetrics({
    instId: "NO-SL-SWAP",
    side: "LONG",
    entry: 100,
    margin: 500,
    leverage: 3,
  });
  assert.equal(noSl.stop, null);
  assert.equal(noSl.stopToLiqPct, null);
  assert.equal(noSl.stopLiqSeverity, "none");
  assert.equal(noSl.riskUsdc, null);
  assert.equal(noSl.rr, null);

  assert.equal(core.normalizePosition("BAD", { entry: 0 }), null);
  assert.equal(core.normalizePosition("BAD", { entry: -5 }), null);

  const journal = [
    { id: "1", status: "ouvert" },
    { id: "2" },
    { id: "3", status: "cloture" },
    { id: "4", status: "Clôturé" },
  ];
  const all = core.filterJournalEntries(journal, "all");
  assert.equal(all.total, 4);
  assert.equal(all.ouverts, 2);
  assert.equal(all.clotures, 2);
  assert.equal(all.items.length, 4);
  assert.equal(core.filterJournalEntries(journal, "ouvert").items.length, 2);
  assert.equal(core.filterJournalEntries(journal, "cloture").items.length, 2);
});

test("Conformité PRISM v1.6 : 0 terme de conseil/signal, 0 URL github.io, 0 donnée personnelle dans v160_core.js et v160_ui.js", () => {
  const fs = require("node:fs");
  const path = require("node:path");
  const files = ["../v160_core.js", "../v160_ui.js"];
  const forbidden = [
    /\bacheter\b/i,
    /\bvendre\b/i,
    /\brenforcer\b/i,
    /déplacer le stop/i,
    /github\.io/i,
    /eaf96270165bcd01/,
    /4584\.79/,
  ];
  for (const rel of files) {
    const txt = fs.readFileSync(path.join(__dirname, rel), "utf8");
    for (const re of forbidden) {
      assert.equal(re.test(txt), false, "Motif interdit " + re + " trouvé dans " + rel);
    }
  }
});

// ---------------------------------------------------------------------------
// v1.6.1 — correctifs audit Victor R4 / R5
// ---------------------------------------------------------------------------
test("R5 : position sans stop comptée explicitement et signalée (risque non borné, exclu du cumul)", () => {
  const m = core.computePositionMetrics({ instId: "NS-USDT-SWAP", side: "LONG", entry: 100, margin: 100, leverage: 1 });
  assert.equal(m.stopMissing, true);
  assert.equal(m.stopWrongSide, false);
  assert.equal(m.riskUnbounded, true);
  assert.equal(m.riskUsdc, null);
  assert.equal(m.riskNetUsdc, null);

  const s = core.computePortfolioRiskSummary({
    "A-USDT-SWAP": { side: "LONG", entry: 100, stop: 95, margin: 100, leverage: 1 },
    "NS-USDT-SWAP": { side: "LONG", entry: 100, margin: 100, leverage: 1 },
  });
  assert.equal(s.positionsWithoutStop, 1);
  assert.ok(Math.abs(s.totalRiskUsdc - 5) < 1e-9);
  const a = s.alerts.find((x) => x.key === "noStop");
  assert.ok(a);
  assert.equal(a.text, "1 position(s) sans stop — risque non borné (exclu du cumul)");
});

test("R5 : stop du mauvais côté exposé (stopWrongSide) au lieu d'un 0 silencieux, LONG et SHORT", () => {
  const longWrong = core.computePositionMetrics({ instId: "LW-USDT-SWAP", side: "LONG", entry: 100, stop: 105, margin: 100, leverage: 1 });
  assert.equal(longWrong.stopWrongSide, true);
  assert.equal(longWrong.riskUsdc, null);
  assert.equal(longWrong.riskNetUsdc, null);
  const shortWrong = core.computePositionMetrics({ instId: "SW-USDT-SWAP", side: "SHORT", entry: 100, stop: 95, margin: 100, leverage: 1 });
  assert.equal(shortWrong.stopWrongSide, true);
  assert.equal(shortWrong.riskUsdc, null);
  const shortOk = core.computePositionMetrics({ instId: "SO-USDT-SWAP", side: "SHORT", entry: 100, stop: 105, margin: 100, leverage: 1 });
  assert.equal(shortOk.stopWrongSide, false);
  assert.ok(Math.abs(shortOk.riskUsdc - 5) < 1e-9);

  const s = core.computePortfolioRiskSummary({ "LW-USDT-SWAP": { side: "LONG", entry: 100, stop: 100, margin: 100, leverage: 1 } });
  assert.equal(s.positionsStopWrongSide, 1);
  assert.equal(s.totalRiskUsdc, 0);
  assert.ok(s.alerts.some((x) => x.key === "stopWrongSide" && /mauvais côté/.test(x.text)));
});

test("R5 : frais estimés 0,06 %/côté (0,12 % A/R) intégrés au risque net estimé", () => {
  assert.equal(core.FEE_RATE_PER_SIDE, 0.0006);
  assert.equal(core.FEE_RATE_ROUND_TRIP, 0.0012);
  const m = core.computePositionMetrics({ instId: "F-USDT-SWAP", side: "LONG", entry: 100, stop: 90, margin: 1000, leverage: 1 });
  assert.equal(m.sizeUsdc, 1000);
  assert.ok(Math.abs(m.riskUsdc - 100) < 1e-9);
  assert.ok(Math.abs(m.feesEstUsdc - 1.2) < 1e-9);
  assert.ok(Math.abs(m.riskNetUsdc - 101.2) < 1e-9);

  const s = core.computePortfolioRiskSummary({
    "A-USDT-SWAP": { side: "LONG", entry: 10, stop: 9, margin: 100, leverage: 5 },
    "B-USDT-SWAP": { side: "LONG", entry: 20, stop: 19, margin: 200, leverage: 5 },
  });
  // brut 50 + 50 = 100 ; frais 0,12 % × (500 + 1000) = 1,8
  assert.ok(Math.abs(s.totalRiskUsdc - 100) < 1e-9);
  assert.ok(Math.abs(s.totalFeesEstUsdc - 1.8) < 1e-9);
  assert.ok(Math.abs(s.totalRiskNetUsdc - 101.8) < 1e-9);
  assert.equal(s.riskNetLabel, "Risque cumulé estimé (frais 0,12 % A/R inclus, hors glissement)");
  assert.equal(s.overCap, true); // 101,8 > plafond par défaut 100, alors que le brut est égal au plafond
});

test("R5 : rappel du cadre PRISM 1 % / trade · 3 % cumulé à côté du plafond paramétrable", () => {
  const s = core.computePortfolioRiskSummary({});
  assert.equal(s.riskCapUsdc, 100);
  assert.equal(s.riskFrameworkLabel, "Cadre PRISM : 1 % / trade · 3 % cumulé");
  const fs = require("node:fs");
  const path = require("node:path");
  const ui = fs.readFileSync(path.join(__dirname, "../v160_ui.js"), "utf8");
  assert.ok(ui.includes("Cadre PRISM : 1 % / trade · 3 % cumulé"));
  assert.ok(ui.includes("Risque cumulé estimé (frais 0,12 % A/R inclus, hors glissement)"));
});

test("R4 : détection levier > 1× et libellé « Levier > 1× (limite PRISM) » par position et en récapitulatif", () => {
  const lev = core.computePositionMetrics({ instId: "L-USDT-SWAP", side: "LONG", entry: 100, stop: 95, margin: 100, leverage: 10 });
  assert.equal(lev.leverageAboveLimit, true);
  assert.equal(lev.leverageAlertLabel, "Levier > 1× (limite PRISM)");
  const spot = core.computePositionMetrics({ instId: "S-USDT-SWAP", side: "LONG", entry: 100, stop: 95, margin: 100, leverage: 1 });
  assert.equal(spot.leverageAboveLimit, false);
  assert.equal(spot.leverageAlertLabel, null);

  const s = core.computePortfolioRiskSummary({
    "L-USDT-SWAP": { side: "LONG", entry: 100, stop: 95, margin: 100, leverage: 10 },
    "S-USDT-SWAP": { side: "LONG", entry: 100, stop: 95, margin: 100, leverage: 1 },
  });
  assert.equal(s.positionsLeverageAbove1, 1);
  assert.deepEqual(s.leverageAbove1InstIds, ["L-USDT-SWAP"]);
  assert.ok(s.alerts.some((x) => x.key === "leverage" && x.text.includes("Levier > 1× (limite PRISM)")));

  const fs = require("node:fs");
  const path = require("node:path");
  const ui = fs.readFileSync(path.join(__dirname, "../v160_ui.js"), "utf8");
  assert.ok(ui.includes("Levier > 1× (limite PRISM)"));
  assert.ok(ui.includes("renderAlertsHtml(summary)"));
});

test("Conformité v1.6.1 : mentions obligatoires mot à mot, 0 github.io, 0 clé privée dans les fichiers modifiés", () => {
  const fs = require("node:fs");
  const path = require("node:path");
  const rd = (f) => fs.readFileSync(path.join(__dirname, "..", f), "utf8");
  const html = rd("index.html");
  for (const notice of [
    "Le trading de crypto-actifs comporte un risque de perte pouvant aller jusqu'à la totalité du capital.",
    "Ce contenu est informatif et éducatif. Il ne constitue pas un conseil en investissement.",
    "PRISM Trading n'est ni affilié, ni sponsorisé, ni approuvé par OKX. OKX est cité uniquement comme source des données.",
    "0 VIP • 0 lien affilié • 0 signal",
  ]) {
    assert.ok(html.includes(notice), "Mention manquante : " + notice);
  }
  for (const f of ["index.html", "app.js", "cloud_sync_v140.js", "v160_core.js", "v160_ui.js"]) {
    const txt = rd(f);
    assert.equal(/github\.io/i.test(txt), false, "github.io dans " + f);
    assert.equal(/service_role/i.test(txt) && !/jamais de clé service_role/.test(txt), false, "service_role dans " + f);
  }
});
