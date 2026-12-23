import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const CORE = require("../v150_core.js");

const REPO_DIR = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");

// ---------------------------------------------------------------------------
// 1. Socle commun de validation des données
// ---------------------------------------------------------------------------
test("Validation exclut bougies non closes, détecte trous et cours figés sans remplissage", () => {
  const base = 1766448000; // 2025-12-23 00:00:00 UTC
  const raw = [];
  for (let i = 0; i < 24; i++) {
    if (i === 10) continue; // Trou volontaire d'1 bougie
    const flat = i >= 15 && i <= 17; // 3 bougies plates consécutives
    raw.push({
      time: base + i * 3600,
      open: 100,
      high: flat ? 100 : 102,
      low: flat ? 100 : 99,
      close: flat ? 100 : 101,
      volume: 10,
      confirm: i === 23 ? "0" : "1" // dernière bougie en cours -> doit être exclue
    });
  }

  const res = CORE.validateCandles(raw, { bar: "1H", minRequired: 20, nowSec: base + 23 * 3600 + 600 });
  assert.equal(res.candles.length, 22, "Doit exclure la bougie ouverte et ne pas remplir le trou");
  assert.equal(res.trace.gaps, 1, "Doit détecter exactement 1 trou");
  assert.equal(res.trace.missingBars, 1, "Doit compter 1 bougie manquante");
  assert.equal(res.trace.flatBars, 3, "Doit détecter 3 bougies plates");
  assert.equal(res.trace.frozenRuns, 1, "Doit détecter 1 séquence figée");
  assert.equal(res.status, "degraded");
  assert.ok(res.trace.lastCloseParis.includes("Paris"), "Horodatage Paris requis");
  assert.ok(res.trace.lastCloseUtc.includes("UTC"), "Horodatage UTC requis");
  assert.equal(res.trace.methodVersion, "v1.5.0");
});

// ---------------------------------------------------------------------------
// 2. Module 1 — Volatilité, ATR%, VR_24h, Percentile hors cours, Horloge N_eq
// ---------------------------------------------------------------------------
test("Percentile exclut l'observation courante et gère les égalités (0.5 * N_=x)", () => {
  // Hist = [1, 2, 2, 3], current = 2 => below=1, equal=2 => 100*(1 + 0.5*2)/4 = 50
  const p = CORE.computePercentileExclCurrent(2, [1, 2, 2, 3]);
  assert.equal(p.N, 4);
  assert.equal(p.below, 1);
  assert.equal(p.equal, 2);
  assert.equal(p.percentile, 50);
});

test("ATR% et VR_24h sur séries déterministes", () => {
  const base = 1765000000;
  // 20 bougies 1D avec H=105, L=95, C=100 => TR=10 constant => ATR14=10, ATR%=10%
  const daily = [];
  for (let i = 0; i < 20; i++) {
    daily.push({ time: base + i * 86400, open: 100, high: 105, low: 95, close: 100, confirm: "1" });
  }
  const atrSeries = CORE.computeATR14(daily, 14);
  assert.ok(atrSeries.length > 0);
  const last = atrSeries[atrSeries.length - 1];
  assert.ok(Math.abs(last.atr - 10) < 1e-9);
  assert.ok(Math.abs(last.atrPct - 10) < 1e-9);

  // Horloge de variance : 24 rendements égaux (+1% log) => N_eq = 24, VR_24h = 100 * sqrt(24 * 0.01^2) = sqrt(24) %
  const hourlyEq = [];
  let px = 100;
  for (let i = 0; i < 25; i++) {
    hourlyEq.push({ time: base + i * 3600, open: px, high: px * 1.01, low: px * 0.99, close: px, confirm: "1" });
    px = px * Math.exp(0.01);
  }
  const vcEq = CORE.computeVarianceClock(hourlyEq);
  assert.equal(vcEq.status, "ok");
  assert.ok(Math.abs(vcEq.nEq - 24) < 1e-6, "N_eq doit valoir 24 si variance uniforme");
  assert.ok(Math.abs(vcEq.vr24hPct - Math.sqrt(24)) < 1e-6);

  // Horloge de variance : 100 % de la variance dans 1 seule heure => N_eq = 1
  const hourlyOne = [];
  for (let i = 0; i < 25; i++) {
    const c = i >= 12 ? 105 : 100;
    hourlyOne.push({ time: base + i * 3600, open: c, high: c, low: c, close: c, confirm: "1" });
  }
  const vcOne = CORE.computeVarianceClock(hourlyOne);
  assert.equal(vcOne.status, "ok");
  assert.ok(Math.abs(vcOne.nEq - 1) < 1e-6, "N_eq doit valoir 1 si 1 seule heure porte toute la variance");
});

test("Comparaison intrajournalière à la même tranche horaire UTC", () => {
  // 8 jours UTC complets (00h..23h) + jour courant arrêté à 10h UTC
  const startUtc = Date.UTC(2026, 11, 10, 0, 0, 0) / 1000;
  const candles = [];
  for (let d = 0; d < 9; d++) {
    const maxH = d === 8 ? 10 : 23;
    for (let h = 0; h <= maxH; h++) {
      // Sur les 8 jours historiques : amplitude 00h->10h = (d+1)%, mais 11h->23h monte à 20%
      const amp = h <= 10 ? (d === 8 ? 4.5 : (d + 1)) : 20;
      candles.push({
        time: startUtc + d * 86400 + h * 3600,
        open: 100,
        high: 100 + amp,
        low: 100,
        close: 100 + amp * 0.5,
        confirm: "1"
      });
    }
  }
  const res = CORE.computeSameUtcHourRangePercentile(candles);
  assert.equal(res.status, "ok");
  assert.equal(res.cutoffHourUtc, 10);
  assert.equal(res.N, 8);
  // Jour courant = 4.5 %, historiques [1,2,3,4,5,6,7,8] => 4 en dessous sur 8 => 50e percentile
  assert.ok(Math.abs(res.currentRangePct - 4.5) < 1e-6);
  assert.equal(res.percentile, 50);
});

// ---------------------------------------------------------------------------
// 3. Module 2 — Bêta glissant, α, R², ε_t hors-échantillon, Sans une journée
// ---------------------------------------------------------------------------
test("Bêta glissant retrouve exactement α, β, R²=1 et résidu hors-échantillon ε_t", () => {
  const base = Date.UTC(2026, 9, 1, 0, 0, 0) / 1000;
  const btc = [];
  const alt = [];
  let pB = 100;
  let pA = 100;
  const trueAlpha = 0.002;
  const trueBeta = 1.5;

  // 35 jours : 34 rendements (30 fenêtre + 1 obs t)
  for (let i = 0; i < 35; i++) {
    btc.push({ time: base + i * 86400, open: pB, high: pB * 1.02, low: pB * 0.98, close: pB, confirm: "1" });
    alt.push({ time: base + i * 86400, open: pA, high: pA * 1.02, low: pA * 0.98, close: pA, confirm: "1" });
    const rB = ((i % 7) - 3) * 0.01; // rendements variés entre -3% et +3%
    // Dernier pas (i === 33 -> obs t) : on ajoute un écart idiosyncratique exact de +0.015 (+1.5%)
    const extraShock = i === 33 ? 0.015 : 0;
    const rA = trueAlpha + trueBeta * rB + extraShock;
    pB *= Math.exp(rB);
    pA *= Math.exp(rA);
  }

  const res = CORE.computeRollingBetaAndResidual(alt, btc, { bar: "1D", window: 30, nowSec: base + 40 * 86400 });
  assert.equal(res.status, "ok");
  assert.equal(res.N, 30);
  assert.ok(Math.abs(res.latest.beta - trueBeta) < 1e-9);
  assert.ok(Math.abs(res.latest.alpha - trueAlpha) < 1e-9);
  assert.ok(Math.abs(res.latest.r2 - 1) < 1e-9);
  assert.ok(Math.abs(res.latest.residualT - 0.015) < 1e-9, "Résidu hors-échantillon ε_t exact");
  assert.equal(res.withoutOneDay.N, 29, "Sans une journée retire exactement 1 séance");
  assert.ok(res.nonIndependenceNote.length > 10);
});

test("Garde-fou Var(BTC) ≈ 0 suspend proprement le calcul du bêta", () => {
  const base = Date.UTC(2026, 9, 1, 0, 0, 0) / 1000;
  const btc = [];
  const alt = [];
  for (let i = 0; i < 35; i++) {
    btc.push({ time: base + i * 86400, open: 100, high: 100, low: 100, close: 100, confirm: "1" });
    alt.push({ time: base + i * 86400, open: 100 + i, high: 101 + i, low: 99 + i, close: 100 + i, confirm: "1" });
  }
  const res = CORE.computeRollingBetaAndResidual(alt, btc, { bar: "1D", window: 30, nowSec: base + 40 * 86400 });
  assert.equal(res.status, "suspended");
});

// ---------------------------------------------------------------------------
// 4. Module 3 — Labo / Académie (Une bougie deux histoires & Anatomie du risque)
// ---------------------------------------------------------------------------
test("Une bougie, deux histoires : même OHLC exact, ordres d'extrêmes opposés", () => {
  const demo = CORE.buildFictiveCandleStories();
  assert.equal(demo.mode, "FICTIF");
  assert.equal(demo.storyA.stats.open, demo.storyB.stats.open);
  assert.equal(demo.storyA.stats.high, demo.storyB.stats.high);
  assert.equal(demo.storyA.stats.low, demo.storyB.stats.low);
  assert.equal(demo.storyA.stats.close, demo.storyB.stats.close);
  assert.notEqual(demo.storyA.stats.order, demo.storyB.stats.order);
});

test("Anatomie du risque (FICTIF base 100) : frais 0,06 %/côté, 4 chocs symétriques, seuil 10× / 0,5% = 9,5%", () => {
  const sim10 = CORE.simulateRiskAnatomy({
    side: "long",
    capitalEur: 1000,
    riskBudgetEur: 10,
    exposureEur: 1000,
    leverage: 10,
    slippagePct: 0.05
  });
  assert.equal(sim10.mode, "FICTIF");
  assert.equal(sim10.entryPrice, 100);
  assert.equal(sim10.feePerSidePct, 0.06);
  assert.equal(sim10.feesRoundTripEur, 1.2); // 0.12% de 1000 €
  assert.equal(sim10.estMaintMovePct, 9.5); // Long 10x / 0.5% maintenance = 9.5%
  assert.equal(sim10.shocks.length, 4);
  assert.deepEqual(sim10.shocks.map(s => s.shockPct), [-10, -5, 5, 10]);

  const shockM10 = sim10.shocks.find(s => s.shockPct === -10);
  assert.equal(shockM10.maintBreached, true, "Choc -10 % doit franchir le seuil de maintenance à 10×");
  assert.equal(shockM10.netPnlEur, null, "Calcul du résultat final interrompu si seuil franchi");

  // Exposition constante (1000 €) : perte nette sur -5 % identique à 5× et 10×
  const sim5 = CORE.simulateRiskAnatomy({
    side: "long",
    capitalEur: 1000,
    riskBudgetEur: 10,
    exposureEur: 1000,
    leverage: 5,
    slippagePct: 0.05
  });
  const m5At5x = sim5.shocks.find(s => s.shockPct === -5);
  const m5At10x = sim10.shocks.find(s => s.shockPct === -5);
  assert.equal(m5At5x.netPnlEur, m5At10x.netPnlEur, "À exposition constante, la perte avant liquidation est identique");
  assert.ok(sim10.warnings.some(w => w.includes("levier ≤ 1×")), "Rappel du cadre PRISM levier ≤ 1× obligatoire");
});

// ---------------------------------------------------------------------------
// 5. Audit statique conformité Victor (0 terme interdit, 4 mentions mot à mot, 0 github.io)
// ---------------------------------------------------------------------------
test("Conformité Victor : 4 mentions mot à mot présentes, 0 terme interdit, 0 URL github.io", () => {
  const prodFiles = [
    "v150_core.js",
    "v150_observatoire.js",
    "v150_observatoire.css",
    "index.html",
    "ui_v140.js"
  ];

  const forbiddenPatterns = [
    /objectif\s+3\s+atr/i,
    /potentiel\s+restant/i,
    /80\s*%\s+du\s+mouvement/i,
    /levier\s+s[ûu]r/i,
    /runFastBacktest/i,
    /github\.io/i
  ];

  for (const rel of prodFiles) {
    const content = fs.readFileSync(path.join(REPO_DIR, rel), "utf8");
    for (const rx of forbiddenPatterns) {
      assert.equal(rx.test(content), false, "Terme interdit trouvé dans " + rel + " : " + rx);
    }
  }

  const coreText = fs.readFileSync(path.join(REPO_DIR, "v150_core.js"), "utf8");
  const expectedNotices = [
    "Le trading de crypto-actifs comporte un risque de perte pouvant aller jusqu'à la totalité du capital.",
    "Ce contenu est informatif et éducatif. Il ne constitue pas un conseil en investissement.",
    "PRISM Trading n'est ni affilié, ni sponsorisé, ni approuvé par OKX. OKX est cité uniquement comme source des données.",
    "0 VIP • 0 lien affilié • 0 signal"
  ];
  for (const notice of expectedNotices) {
    assert.ok(coreText.includes(notice), "Mention obligatoire manquante mot à mot : " + notice);
  }
});

// R1 — glissement aller-retour (entrée + sortie)
test("R1 : glissement compté aller-retour (entrée + sortie) = 2 × glissement par côté", () => {
  const sim = CORE.simulateRiskAnatomy({ side: "long", capitalEur: 1000, riskBudgetEur: 10, exposureEur: 1000, leverage: 1, slippagePct: 0.05 });
  assert.equal(sim.slippageRoundTripPct, 0.1);
  assert.equal(sim.slippageEur, 1); // 2 × 0,05 % de 1000 € = 1,00 €
  assert.equal(sim.frictionsEur, 2.2); // 1,20 € frais A/R + 1,00 € glissement A/R
  assert.ok(sim.slippageNote.includes("aller-retour (entrée + sortie)"));
  const zero = CORE.simulateRiskAnatomy({ exposureEur: 1000, slippagePct: 0 });
  assert.equal(zero.slippageEur, 0);
});

test("Normalisation des paires OKX saisies librement", () => {
  assert.equal(CORE.normalizeOkxInstId("ena"), "ENA-USDT");
  assert.equal(CORE.normalizeOkxInstId(" ENA "), "ENA-USDT");
  assert.equal(CORE.normalizeOkxInstId("ENA-USDT"), "ENA-USDT");
  assert.equal(CORE.normalizeOkxInstId("ena-usdt-swap"), "ENA-USDT-SWAP");
  assert.equal(CORE.normalizeOkxInstId(""), null);
  assert.equal(CORE.normalizeOkxInstId("<script>"), null);
  assert.equal(CORE.chartInstToSpot("SOL-USDT-SWAP"), "SOL-USDT");
});
