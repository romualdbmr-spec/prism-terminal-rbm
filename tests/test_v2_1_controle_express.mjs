#!/usr/bin/env node
/*
 * PRISM Terminal v2.1 — Tests de parité du moteur « Contrôle Express » JS avec le Contrôle Express v03
 * (cockpit privé : okx_readonly.compute_position_risk_metrics / compute_proximity_alerts + validation serveur).
 * Usage : node tests/test_v2_1_controle_express.mjs
 */
import { createRequire } from "node:module";
import { spawnSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..");
const require = createRequire(import.meta.url);
const E = require(path.join(root, "v210_ce_engine.js"));

let pass = 0, fail = 0;
const failures = [];
function check(name, ok, detail = "") {
  if (ok) pass++; else { fail++; failures.push(name + (detail ? " — " + detail : "")); }
  if (!ok) console.log("FAIL " + name + (detail ? " — " + detail : ""));
}

const SPECS = { BTC: 0.01, ETH: 0.1, SOL: 1, XRP: 100, ENA: 10 };
const spec = (a, extra = {}) => ({ instId: a + "-USDT-SWAP", instType: "SWAP", ctType: "linear", ctVal: SPECS[a], ctMult: 1.0, ...extra });

// ---------- Cas moteur (kwargs identiques Python / JS) ----------
const metrics = [];
const add = (label, args) => metrics.push({ label, args });

// Valeurs de contrats OKX BTC/ETH/SOL/XRP/ENA
for (const a of Object.keys(SPECS)) {
  const px = { BTC: 90000, ETH: 3000, SOL: 120, XRP: 0.8, ENA: 0.125 }[a];
  add(a + " contrats LONG", { inst_id: a + "-USDT-SWAP", entry_price: px, stop_price: px * 0.99, qty: 5, unit_mode: "contracts", instrument_spec: spec(a), capital_eur: 10000, side: "LONG", is_simulated: true, mark_price: px * 1.001 });
  add(a + " contrats SHORT", { inst_id: a + "-USDT-SWAP", entry_price: px, stop_price: px * 1.01, qty: 3, unit_mode: "contracts", instrument_spec: spec(a), capital_eur: 10000, side: "SHORT", is_simulated: true, mark_price: px * 0.999 });
  add(a + " spot", { inst_id: a + "-USDT", entry_price: px, stop_price: px * 0.985, qty: 0.37, unit_mode: "base", capital_eur: 5000, side: "LONG", is_simulated: true });
}
// ctMult ≠ 1 et inverse
add("ctMult 2", { inst_id: "BTC-USDT-SWAP", entry_price: 90000, stop_price: 89000, qty: 2, unit_mode: "contracts", instrument_spec: spec("BTC", { ctMult: 2 }), capital_eur: 10000 });
add("inverse BTC-USD-SWAP", { inst_id: "BTC-USD-SWAP", entry_price: 100000, stop_price: 99000, qty: 10, unit_mode: "contracts", instrument_spec: { instId: "BTC-USD-SWAP", instType: "SWAP", ctType: "inverse", ctVal: 100, ctMult: 1 }, capital_eur: 10000 });
add("spec indisponible", { inst_id: "DOGE-USDT-SWAP", entry_price: 0.2, stop_price: 0.19, qty: 10, unit_mode: "contracts", capital_eur: 10000, is_simulated: true });
add("repli notionalUsd", { inst_id: "DOGE-USDT-SWAP", entry_price: 0.2, stop_price: 0.19, qty: 10, unit_mode: "contracts", okx_notional_usd: 250, capital_eur: 10000, is_simulated: true });

// Sens du stop
add("LONG stop ≥ entrée", { inst_id: "BTC-USDT-SWAP", entry_price: 90000, stop_price: 90270, qty: 0.001, capital_eur: 100, is_simulated: true });
add("LONG stop = entrée", { inst_id: "BTC-USDT-SWAP", entry_price: 90000, stop_price: 90000, qty: 0.001, capital_eur: 100, side: "LONG" });
add("SHORT stop ≤ entrée", { inst_id: "BTC-USDT-SWAP", entry_price: 90000, stop_price: 89300, qty: 0.001, capital_eur: 100, side: "SHORT", is_simulated: true });
add("SHORT stop = entrée", { inst_id: "BTC-USDT-SWAP", entry_price: 90000, stop_price: 90000, qty: 0.001, capital_eur: 100, side: "SHORT" });
add("LONG stop sous entrée mais ≥ mark", { inst_id: "BTC-USDT-SWAP", entry_price: 90000, stop_price: 89600, qty: 0.001, capital_eur: 100, side: "LONG", mark_price: 89500 });
add("LONG stop = mark", { inst_id: "BTC-USDT-SWAP", entry_price: 90000, stop_price: 89500, qty: 0.001, capital_eur: 100, side: "LONG", mark_price: 89500 });
add("SHORT stop au-dessus entrée mais ≤ mark", { inst_id: "BTC-USDT-SWAP", entry_price: 90000, stop_price: 90400, qty: 0.001, capital_eur: 100, side: "SHORT", mark_price: 90500 });
add("LONG correct", { inst_id: "BTC-USDT-SWAP", entry_price: 90000, stop_price: 89300, qty: 0.001, capital_eur: 100, side: "LONG", mark_price: 90100 });
add("SHORT correct", { inst_id: "BTC-USDT-SWAP", entry_price: 90000, stop_price: 90700, qty: 0.001, capital_eur: 100, side: "SHORT", mark_price: 89900 });
add("mark ≤ 0 ignoré", { inst_id: "BTC-USDT-SWAP", entry_price: 90000, stop_price: 89300, qty: 0.001, capital_eur: 100, side: "LONG", mark_price: 0 });

// Stop absent / nul / négatif
add("stop absent", { inst_id: "BTC-USDT-SWAP", entry_price: 90000, stop_price: null, qty: 0.001, capital_eur: 100, is_simulated: true });
add("stop 0", { inst_id: "BTC-USDT-SWAP", entry_price: 90000, stop_price: 0, qty: 0.001, capital_eur: 100, is_simulated: true });
add("stop négatif", { inst_id: "BTC-USDT-SWAP", entry_price: 90000, stop_price: -5, qty: 0.001, capital_eur: 100, is_simulated: true });
add("stop inconnu", { inst_id: "BTC-USDT-SWAP", entry_price: 90000, stop_price: null, qty: 0.001, capital_eur: 100, stop_unknown: true });

// Stop partiel
for (const cov of [10, 50, 99, 99.9, 99.99, 100]) {
  add("couverture " + cov, { inst_id: "ETH-USDT-SWAP", entry_price: 3000, stop_price: 2950, qty: 0.01, capital_eur: 1000, side: "LONG", stop_partial: cov < 100, stop_coverage_pct: cov });
}
add("partiel + mal placé", { inst_id: "ETH-USDT-SWAP", entry_price: 3000, stop_price: 3050, qty: 0.01, capital_eur: 1000, side: "LONG", stop_partial: true, stop_coverage_pct: 40 });

// Seuils risque / cumul / levier, dont bornes exactes
add("risque > 1 %", { inst_id: "BTC-USDT-SWAP", entry_price: 90000, stop_price: 80000, qty: 0.01, capital_eur: 1000, side: "LONG" });
add("cumul > 3 %", { inst_id: "BTC-USDT-SWAP", entry_price: 90000, stop_price: 89500, qty: 0.001, capital_eur: 100, side: "LONG", existing_cumulative_risk_eur: 2.9 });
add("cumul non borné", { inst_id: "BTC-USDT-SWAP", entry_price: 90000, stop_price: 89500, qty: 0.001, capital_eur: 100, side: "LONG", existing_unbounded_positions: true });
add("levier > 1×", { inst_id: "BTC-USDT-SWAP", entry_price: 90000, stop_price: 89990, qty: 0.01, capital_eur: 100, side: "LONG" });
// Recherche de bornes : quantité telle que levier ≈ 1
for (const q of [0.0012077, 0.00120772, 0.00120773, 0.0012078]) add("levier borne q=" + q, { inst_id: "BTC-USDT-SWAP", entry_price: 90000, stop_price: 89999, qty: q, capital_eur: 100, side: "LONG" });
for (const s of [0, 0.05, 0.1, 0.3, 1]) add("glissement " + s, { inst_id: "SOL-USDT-SWAP", entry_price: 120, stop_price: 118.8, qty: 0.5, capital_eur: 100, slippage_pct: s });
add("frais personnalisés", { inst_id: "SOL-USDT-SWAP", entry_price: 120, stop_price: 118.8, qty: 0.5, capital_eur: 100, fees_rt_pct: 0.2 });
add("frais négatifs -> 0", { inst_id: "SOL-USDT-SWAP", entry_price: 120, stop_price: 118.8, qty: 0.5, capital_eur: 100, fees_rt_pct: -1, slippage_pct: -2 });

// Objectif / R:R
add("objectif LONG", { inst_id: "BTC-USDT-SWAP", entry_price: 90000, stop_price: 89500, qty: 0.001, capital_eur: 100, ref_level_price: 91500 });
add("objectif SHORT", { inst_id: "BTC-USDT-SWAP", entry_price: 90000, stop_price: 90500, qty: 0.001, capital_eur: 100, ref_level_price: 88500, side: "SHORT" });
add("objectif ≤ 0 ignoré", { inst_id: "BTC-USDT-SWAP", entry_price: 90000, stop_price: 89500, qty: 0.001, capital_eur: 100, ref_level_price: 0 });

// Paramètres dégradés (défauts v03)
add("capital ≤ 0 -> défaut", { inst_id: "BTC-USDT-SWAP", entry_price: 90000, stop_price: 89500, qty: 0.001, capital_eur: 0 });
add("fx ≤ 0 -> défaut", { inst_id: "BTC-USDT-SWAP", entry_price: 90000, stop_price: 89500, qty: 0.001, eur_per_usd: -1 });
add("qty négative (abs)", { inst_id: "BTC-USDT-SWAP", entry_price: 90000, stop_price: 89500, qty: -0.001 });
add("qty 0", { inst_id: "BTC-USDT-SWAP", entry_price: 90000, stop_price: 89500, qty: 0 });
add("entrée 0", { inst_id: "BTC-USDT-SWAP", entry_price: 0, stop_price: 89500, qty: 0.001 });
add("side inconnu simulé", { inst_id: "BTC-USDT-SWAP", entry_price: 90000, stop_price: 89500, qty: 0.001, side: "flat", is_simulated: true });
add("side inconnu réel", { inst_id: "BTC-USDT-SWAP", entry_price: 90000, stop_price: 89500, qty: 0.001, side: "flat" });
add("liq price", { inst_id: "BTC-USDT-SWAP", entry_price: 90000, stop_price: 89500, qty: 0.001, liq_price: 45000 });

// Cas aléatoires déterministes
let seed = 20261224;
const rnd = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
const assets = Object.keys(SPECS);
for (let i = 0; i < 400; i++) {
  const a = assets[Math.floor(rnd() * assets.length)];
  const base = { BTC: 88000, ETH: 3100, SOL: 125, XRP: 0.82, ENA: 0.13 }[a];
  const px = base * (0.9 + rnd() * 0.2);
  const swap = rnd() > 0.3;
  const side = rnd() > 0.5 ? "LONG" : "SHORT";
  const args = {
    inst_id: a + (swap ? "-USDT-SWAP" : "-USDT"),
    entry_price: Number(px.toFixed(6)),
    stop_price: rnd() < 0.08 ? null : Number((px * (1 + (rnd() - 0.5) * 0.08)).toFixed(6)),
    qty: swap ? Math.ceil(rnd() * 50) : Number((rnd() * 20).toFixed(4)),
    unit_mode: swap ? "contracts" : "base",
    capital_eur: Number((50 + rnd() * 20000).toFixed(2)),
    eur_per_usd: Number((0.85 + rnd() * 0.15).toFixed(4)),
    slippage_pct: Number((rnd() * 0.5).toFixed(3)),
    existing_cumulative_risk_eur: Number((rnd() * 300).toFixed(2)),
    existing_unbounded_positions: rnd() < 0.05,
    side,
    is_simulated: true,
    mark_price: rnd() < 0.2 ? null : Number((px * (0.97 + rnd() * 0.06)).toFixed(6)),
  };
  if (swap) args.instrument_spec = spec(a);
  if (rnd() < 0.4) args.ref_level_price = Number((px * (0.95 + rnd() * 0.1)).toFixed(6));
  if (rnd() < 0.2) { const c = Number((rnd() * 100).toFixed(1)); args.stop_coverage_pct = c; args.stop_partial = c < 100; }
  add("aléa #" + i, args);
}

// ---------- Cas formulaire ----------
const forms = [];
const F = (label, form) => forms.push({ label, form });
const baseForm = { asset: "BTC", market: "swap", side: "LONG", capitalEur: "100", entryPrice: "90000", currentPrice: "90100", stopPrice: "89500", qty: "0.1", stopCoveragePct: "100", slippagePct: "0.10", eurPerUsd: "0.92", existingCumulativeRiskEur: "0" };
const bf = (o) => Object.assign({}, baseForm, o);
F("conforme potentiel", bf({ qty: "0.05", capitalEur: "1000" }));
F("LONG stop mal placé", bf({ stopPrice: "90270" }));
F("LONG stop ≥ cours", bf({ stopPrice: "89600", currentPrice: "89500" }));
F("SHORT correct", bf({ side: "SHORT", stopPrice: "91000", currentPrice: "89900" }));
F("SHORT stop ≤ cours", bf({ side: "SHORT", stopPrice: "90400", currentPrice: "90500" }));
F("stop vide", bf({ stopPrice: "" }));
F("stop partiel 60 %", bf({ stopCoveragePct: "60" }));
F("virgule décimale", bf({ entryPrice: "90000,5", stopPrice: "89500,25", slippagePct: "0,15" }));
F("entrée manquante", bf({ entryPrice: "" }));
F("taille manquante", bf({ qty: "" }));
F("entrée NaN", bf({ entryPrice: "abc" }));
F("taille NaN", bf({ qty: "NaN" }));
F("entrée Infinity", bf({ entryPrice: "Infinity" }));
F("entrée négative", bf({ entryPrice: "-90000" }));
F("entrée 0", bf({ entryPrice: "0" }));
F("taille négative", bf({ qty: "-1" }));
F("taille 0", bf({ qty: "0" }));
F("stop NaN", bf({ stopPrice: "xyz" }));
F("capital 0", bf({ capitalEur: "0" }));
F("capital négatif", bf({ capitalEur: "-10" }));
F("glissement négatif", bf({ slippagePct: "-0.1" }));
F("risque engagé négatif", bf({ existingCumulativeRiskEur: "-1" }));
F("fx 0", bf({ eurPerUsd: "0" }));
F("couverture > 100", bf({ stopCoveragePct: "120" }));
F("couverture négative", bf({ stopCoveragePct: "-5" }));
F("cours négatif", bf({ currentPrice: "-1" }));
F("cours vide", bf({ currentPrice: "" }));
F("objectif", bf({ targetPrice: "91500", qty: "0.05", capitalEur: "1000" }));
for (const a of assets) {
  F(a + " contrats", bf({ asset: a, entryPrice: "100", stopPrice: "99", currentPrice: "100.5", qty: "2", capitalEur: "10000" }));
  F(a + " spot", bf({ asset: a, market: "spot", entryPrice: "100", stopPrice: "99", currentPrice: "100.5", qty: "2", capitalEur: "10000" }));
  F(a + " spot SHORT", bf({ asset: a, market: "spot", side: "SHORT", entryPrice: "100", stopPrice: "101", currentPrice: "99.5", qty: "2", capitalEur: "10000" }));
}
F("risque engagé 2,5 €", bf({ existingCumulativeRiskEur: "2.5", qty: "0.02", capitalEur: "500" }));
F("cumul non borné", bf({ existingUnbounded: true, qty: "0.02", capitalEur: "500" }));

// ---------- Alertes ----------
const alertsCfg = JSON.parse(readFileSync(path.join(root, "data", "ce_alerts_default.json"), "utf8")).alerts;
const alertCases = [
  { alerts: alertsCfg, prices: { "BTC-USDT-SWAP": 88450, "ETH-USDT-SWAP": 1565, "SOL-USDT-SWAP": 60.2, "XRP-USDT-SWAP": 0.8035, "ENA-USDT-SWAP": 0.1251 } },
  { alerts: alertsCfg, prices: { "BTC-USDT-SWAP": 48500, "XRP-USDT-SWAP": 0.79 } },
  { alerts: alertsCfg, prices: {} },
  { alerts: alertsCfg.map((a) => ({ ...a, level: a.level * 1.003 })), prices: { "BTC-USDT-SWAP": 48500, "ETH-USDT-SWAP": 1560, "SOL-USDT-SWAP": 60, "XRP-USDT-SWAP": 0.8, "ENA-USDT-SWAP": 0.125 } },
];

// ---------- Oracle Python ----------
const payload = [
  ...metrics.map((m) => ({ kind: "metrics", args: m.args })),
  ...forms.map((f) => ({ kind: "form", form: f.form })),
  ...alertCases.map((a) => ({ kind: "alerts", ...a })),
];
const py = spawnSync("python3", [path.join(root, "..", "prism_terminal_v2_1_qa", "tests", "v03_oracle.py")], { input: JSON.stringify(payload), encoding: "utf8", maxBuffer: 64 * 1024 * 1024, env: { ...process.env, PYTHONDONTWRITEBYTECODE: "1" } });
if (py.status !== 0) { console.error(py.stderr); process.exit(2); }
const oracle = JSON.parse(py.stdout);

const camel = (k) => k.replace(/_([a-z])/g, (_, c) => c.toUpperCase());
function jsMetrics(args) {
  const o = {};
  for (const [k, v] of Object.entries(args)) o[camel(k)] = v;
  return E.computePositionRiskMetrics(o);
}
const KEYS = ["instId", "side", "mode", "unitMode", "contracts", "underlyingQty", "ctType", "ctVal", "ctMult", "specSource", "entryPrice", "stopPrice",
  "stopDetected", "stopUnknown", "stopMisplaced", "stopPartial", "stopCoveragePct", "sideChecked", "liqPrice", "refLevelPrice", "notionalUsd", "notionalEur",
  "capitalEur", "capitalUsd", "eurPerUsd", "effectiveLeverage", "feesRtPct", "slippagePct", "feesUsd", "slippageUsd", "grossRiskUsd", "netRiskUsd", "netRiskEur",
  "riskPctCapital", "maxRiskEur1Pct", "maxCumulEur3Pct", "cumulativeRiskEur", "cumulativeRiskPct", "riskBudgetUsagePct", "stopDistancePct", "netRewardUsd",
  "asymmetryRatio", "withinPrismFrame", "frameStatus", "breaches"];
// O3 (audit v2.1) : divergence volontaire et plus stricte que v03 — couverture < 100 % affichée « 99.9 % » au lieu de « 100.0 % ».
let o3Divergences = 0;
function o3LabelOnly(j, p, x) {
  const c = j.stopCoveragePct;
  if (!(j.stopPartial && typeof c === "number" && c < 100 && c >= 99.95)) return false;
  const ok = (x.startsWith("frameStatus:") || x.startsWith("breaches:")) && x.includes("100.0 % couvert") && x.includes("99.9 % couvert") && !String(j.frameStatus).includes("100.0 %");
  if (ok) o3Divergences++;
  return ok;
}
function diff(a, b, keys) {
  const d = [];
  for (const k of keys) if (JSON.stringify(a[k] ?? null) !== JSON.stringify(b[k] ?? null)) d.push(k + ": js=" + JSON.stringify(a[k]) + " py=" + JSON.stringify(b[k]));
  return d;
}

let idx = 0;
const statusCount = {};
for (const m of metrics) {
  const p = oracle[idx++];
  const j = jsMetrics(m.args);
  const d = diff(j, p, KEYS).filter((x) => !o3LabelOnly(j, p, x));
  statusCount[p.frameStatus] = (statusCount[p.frameStatus] || 0) + 1;
  check("[moteur] " + m.label, d.length === 0, d.join(" | "));
}
let formIndet = 0;
for (const f of forms) {
  const p = oracle[idx++];
  const j = E.evaluateForm(f.form);
  if (p.indeterminate) {
    formIndet++;
    check("[formulaire] " + f.label + " → INDÉTERMINÉ · HORS CADRE", j.indeterminate === true && j.frameStatus === "INDÉTERMINÉ · HORS CADRE" && j.withinPrismFrame === false, JSON.stringify(j.frameStatus));
  } else {
    const d = diff(j, p, KEYS);
    check("[formulaire] " + f.label + " → " + p.frameStatus, d.length === 0 && j.indeterminate === false, d.join(" | "));
  }
}
for (let i = 0; i < alertCases.length; i++) {
  const p = oracle[idx++];
  const j = E.computeProximityAlerts(alertCases[i].alerts, alertCases[i].prices);
  const keys = ["id", "instId", "label", "level", "currentPrice", "distanceUsd", "distancePct", "absDistancePct", "position", "severity", "severityLabel", "warnPct", "criticalPct"];
  const d = [];
  if (j.length !== p.length) d.push("longueur");
  p.forEach((pe, k) => d.push(...diff(j[k] || {}, pe, keys)));
  check("[alertes] cas #" + i, d.length === 0, d.join(" | "));
}

// ---------- Contrôles explicites des verdicts attendus (spécification) ----------
const verdict = (o) => E.evaluateForm(bf(o)).frameStatus;
check("[spec] LONG stop ≥ entrée → HORS CADRE · STOP MAL PLACÉ", verdict({ stopPrice: "90000" }).startsWith("HORS CADRE · STOP MAL PLACÉ"));
check("[spec] SHORT stop ≤ entrée → HORS CADRE · STOP MAL PLACÉ", verdict({ side: "SHORT", stopPrice: "89000", currentPrice: "89900" }).startsWith("HORS CADRE · STOP MAL PLACÉ"));
check("[spec] couverture < 100 % → STOP PARTIEL + HORS CADRE", (() => { const r = E.evaluateForm(bf({ stopCoveragePct: "80" })); return r.stopPartial && r.frameStatus.includes("STOP PARTIEL") && !r.withinPrismFrame; })());
check("[spec] champ critique manquant → INDÉTERMINÉ · HORS CADRE", verdict({ entryPrice: "" }) === "INDÉTERMINÉ · HORS CADRE");
check("[spec] valeurs contrats", JSON.stringify(assets.map((a) => E.CONTRACT_SPECS[a + "-USDT-SWAP"].ctVal)) === JSON.stringify([0.01, 0.1, 1, 100, 10]) && assets.every((a) => E.CONTRACT_SPECS[a + "-USDT-SWAP"].ctMult === 1));
check("[spec] conversion BTC 5 contrats = 0,05 BTC", E.evaluateForm(bf({ qty: "5", capitalEur: "100000" })).underlyingQty === 0.05);
check("[spec] conversion XRP 2 contrats = 200 XRP", E.evaluateForm(bf({ asset: "XRP", qty: "2", capitalEur: "100000" })).underlyingQty === 200);
check("[spec] conversion ENA 2 contrats = 20 ENA", E.evaluateForm(bf({ asset: "ENA", qty: "2", capitalEur: "100000" })).underlyingQty === 20);
check("[spec] conversion SOL 2 contrats = 2 SOL", E.evaluateForm(bf({ asset: "SOL", qty: "2", capitalEur: "100000" })).underlyingQty === 2);
check("[spec] conversion ETH 5 contrats = 0,5 ETH", E.evaluateForm(bf({ asset: "ETH", qty: "5", capitalEur: "100000" })).underlyingQty === 0.5);
check("[spec] Spot : taille en unités", E.evaluateForm(bf({ market: "spot", qty: "0.003", capitalEur: "100000" })).underlyingQty === 0.003);
check("[spec] pyRound demi au pair", E.pyRound(0.125, 2) === 0.12 && E.pyRound(0.375, 2) === 0.38 && E.pyRound(2.5, 0) === 2 && E.pyRound(3.5, 0) === 4 && E.pyRound(1.005, 2) === 1.0);


// ---------- Contrôles statiques fichiers v2.1 ----------
const html = readFileSync(path.join(root, "index.html"), "utf8");
const ui = readFileSync(path.join(root, "v210_controle_express.js"), "utf8");
const eng = readFileSync(path.join(root, "v210_ce_engine.js"), "utf8");
const mentions = [
  "PRISM Trading n’est ni affilié, ni sponsorisé, ni approuvé par OKX. OKX est cité uniquement comme source des données.",
  "Le trading de crypto-actifs comporte un risque de perte pouvant aller jusqu’à la totalité du capital.",
  "Ce contenu est informatif et éducatif. Il ne constitue pas un conseil en investissement.",
];
mentions.forEach((m, i) => check("[statique] mention obligatoire #" + (i + 1) + " dans l'onglet", ui.includes(m)));
check("[statique] onglet Contrôle Express présent", html.includes('data-tab="controle-express"') && html.includes('id="tab-controle-express"'));
check("[statique] scripts/css v2.1 référencés", html.includes("v210_ce_engine.js") && html.includes("v210_controle_express.js") && html.includes("v210_controle_express.css"));
check("[statique] version visible v2.1", readFileSync(path.join(root, "v170_ui.js"), "utf8").includes('v170-ver-pill">v2.1<'));
const v21 = ui + eng + readFileSync(path.join(root, "v210_controle_express.css"), "utf8");
check("[statique] 0 nom d'agent interne dans les fichiers v2.1", !/Victor|Aurèle|Aurele|\bPaul\b|Jeanne|Clara|Diana/.test(v21));
check("[statique] 0 URL github.io dans les fichiers v2.1", !/github\.io/.test(v21));
check("[statique] 0 référence à une clé/secret/variable d'environnement", !/API_KEY|SECRET|PASSPHRASE|process\.env|OK-ACCESS|apiKey|secretKey/i.test(v21));
check("[statique] seul endpoint OKX = tickers publics SWAP", (v21.match(/okx\.com[^"'`]*/g) || []).every((u) => u === "okx.com/api/v5/market/tickers?instType=SWAP"));
check("[statique] aucun appel POST/privé", !/method\s*:\s*["']POST|\/api\/v5\/(account|trade|asset)/.test(v21));
check("[statique] localStorage pour les alertes", ui.includes("localStorage"));

// ---------- Correctifs audit Victor v2.1 v01 : O3, O4, R5 ----------
{
  const r = E.evaluateForm(bf({ stopCoveragePct: "99.99" }));
  check("[O3] couverture 99,99 % → HORS CADRE · STOP PARTIEL (99.9 % couvert)", r.frameStatus === "HORS CADRE · STOP PARTIEL (99.9 % couvert)" && r.withinPrismFrame === false, r.frameStatus);
  check("[O3] couverture 99,99 % : aucun libellé « 100.0 % couvert »", !JSON.stringify(r).includes("100.0 % couvert"), JSON.stringify(r.breaches));
  const r2 = E.evaluateForm(bf({ stopCoveragePct: "99.95" }));
  check("[O3] couverture 99,95 % → libellé 99.9 %", r2.frameStatus === "HORS CADRE · STOP PARTIEL (99.9 % couvert)", r2.frameStatus);
  const r3 = E.evaluateForm(bf({ stopCoveragePct: "99.9" }));
  check("[O3] couverture 99,9 % → libellé 99.9 % inchangé", r3.frameStatus === "HORS CADRE · STOP PARTIEL (99.9 % couvert)", r3.frameStatus);
  const r4 = E.evaluateForm(bf({ stopCoveragePct: "60" }));
  check("[O3] couverture 60 % → libellé 60.0 % inchangé", r4.frameStatus === "HORS CADRE · STOP PARTIEL (60.0 % couvert)", r4.frameStatus);
  for (const c of ["99.99", "99.999", "99.96"]) {
    const m = E.computePositionRiskMetrics({ instId: "BTC-USDT-SWAP", entryPrice: 90000, stopPrice: 89500, qty: 1, unitMode: "contracts", instrumentSpec: spec("BTC"), capitalEur: 10000, side: "LONG", isSimulated: true, stopPartial: true, stopCoveragePct: Number(c) });
    check("[O3] moteur couverture " + c + " → jamais « 100.0 % »", !JSON.stringify([m.frameStatus, m.breaches]).includes("100.0 %"), m.frameStatus);
  }
}
{
  for (const [label, v] of [["vide", ""], ["espaces", "   "], ["null", null]]) {
    const r = E.evaluateForm(bf({ capitalEur: v }));
    check("[O4] capital " + label + " → INDÉTERMINÉ · HORS CADRE", r.indeterminate === true && r.frameStatus === "INDÉTERMINÉ · HORS CADRE" && r.withinPrismFrame === false, JSON.stringify(r.frameStatus));
  }
  const absent = bf({}); delete absent.capitalEur;
  const ra = E.evaluateForm(absent);
  check("[O4] capital absent (clé non fournie) → défaut 100 € conservé (parité v03)", ra.indeterminate === false && ra.capitalEur === 100, JSON.stringify([ra.frameStatus, ra.capitalEur]));
  const r100 = E.evaluateForm(bf({ capitalEur: "100" }));
  check("[O4] capital « 100 » saisi → calcul normal", r100.indeterminate === false && r100.capitalEur === 100, r100.frameStatus);
}
{
  const ev = JSON.parse(readFileSync(path.join(root, "data", "ce_economic_events.json"), "utf8"));
  const reopen = ev.events.find((e) => /Réouverture/.test(e.title));
  check("[R5] réouverture US = lundi 28/12/2026 15:30 CET", !!reopen && reopen.datetimeParis === "2026-12-28T15:30:00+01:00", reopen && reopen.datetimeParis);
  const wd = (s) => new Intl.DateTimeFormat("en-US", { weekday: "short", timeZone: "Europe/Paris" }).format(new Date(s));
  check("[R5] aucun événement daté un samedi ou un dimanche pour une séance actions", ev.events.every((e) => !(/NYSE|Nasdaq|Europe/.test(e.title)) || !["Sat", "Sun"].includes(wd(e.datetimeParis))), ev.events.map((e) => e.datetimeParis + " " + wd(e.datetimeParis)).join(", "));
  check("[R5] mention « indicatif — vérifier avant session »", ev.calendarStatus === "indicatif — vérifier avant session");
  check("[R5] source renseignée", typeof ev.source === "string" && ev.source.length > 10);
  check("[R5] mention et source affichées dans l'onglet", ui.includes("v210EventsNote") && ui.includes("eventsMeta.calendarStatus") && ui.includes("eventsMeta.source"));
  check("[O1] invalidation du verdict câblée", ui.includes("Modifié — cliquez sur Vérifier le cadre") && ui.includes('formEl.addEventListener("input"'));
  check("[R2] ui_v140.js en ?v=2.1.0 et v170_ui.js en ?v=2.1.6", html.includes('ui_v140.js?v=2.1.0') && html.includes('v170_ui.js?v=2.1.6'));
}

const summary = { pass, fail, total: pass + fail, metricsCases: metrics.length, formCases: forms.length, formIndeterminate: formIndet, alertCases: alertCases.length, oracleStatusDistribution: statusCount, failures };
writeFileSync(path.join(root, "..", "prism_terminal_v2_1_qa", "tests", "test_v2_1_controle_express_result.json"), JSON.stringify(summary, null, 2) + "\n");
console.log(`\nParité v03 : ${metrics.length} cas moteur + ${forms.length} cas formulaire + ${alertCases.length} cas alertes`);
console.log(`RÉSULTAT : ${pass} PASS / ${fail} FAIL (total ${pass + fail})`);
process.exit(fail ? 1 : 0);
