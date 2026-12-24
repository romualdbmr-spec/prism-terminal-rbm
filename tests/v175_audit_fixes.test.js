// PRISM Terminal v1.7 / v1.7.5 — tests des correctifs de l'audit pré-publication (B1–B3, R1–R6)
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const core = require("../v170_core.js");

const rd = (f) => fs.readFileSync(path.join(__dirname, "..", f), "utf8");

test("B1 : la carte PNG dessine les 4 mentions obligatoires mot à mot et le canvas est agrandi", () => {
  assert.equal(core.MANDATORY_NOTICES.length, 4);
  assert.ok(core.MANDATORY_NOTICES[0].includes("jusqu'à la totalité du capital"));
  assert.ok(core.MANDATORY_NOTICES[2].includes("ni affilié, ni sponsorisé, ni approuvé par OKX"));
  assert.deepEqual([...core.MARKET_CARD_NOTICES], [...core.MANDATORY_NOTICES]);
  const m = rd("v175_modules.js");
  assert.match(m, /core\(\)\.MARKET_CARD_NOTICES \|\| core\(\)\.MANDATORY_NOTICES/);
  assert.match(m, /notices\.forEach\(\(n, i\) => \{ g\.fillText\("• " \+ n/);
  assert.match(m, /cv\.height = 850/);
  assert.equal(/MARKET_CARD_FOOTER/.test(m), false, "ancien pied raccourci encore utilisé");
});

test("B2 : loadLucasDemoIsolated n'altère jamais les positions réelles BTC/ETH/SOL", () => {
  const real = {
    "BTC-USDT-SWAP": { side: "LONG", entry: 60000, stop: 58000, margin: 500, leverage: 1, updatedAt: 1 },
    "ETH-USDT-SWAP": { side: "SHORT", entry: 3000, stop: 3100, margin: 300, leverage: 1, updatedAt: 2 },
    "SOL-USDT-SWAP": { side: "LONG", entry: 150, stop: 140, margin: 200, leverage: 1, updatedAt: 3 },
  };
  const before = JSON.stringify(real);
  const r = core.loadLucasDemoIsolated(real);
  assert.equal(JSON.stringify(real), before, "l'entrée ne doit pas être mutée");
  assert.deepEqual(r.real, real);
  assert.equal(Object.keys(r.demo).length, 3);
  for (const v of Object.values(r.demo)) assert.equal(v.isDemo, true);
  assert.notEqual(r.demo["BTC-USDT-SWAP"].entry, 60000);
});

test("B2 : clearLucasDemoIsolated ne vide que l'espace démo", () => {
  const real = { "BTC-USDT-SWAP": { side: "LONG", entry: 60000, margin: 500 } };
  const r = core.clearLucasDemoIsolated(real);
  assert.deepEqual(r.real, real);
  assert.deepEqual(r.demo, {});
  assert.deepEqual(r.journal, []);
});

test("B2 : retirer une position démo ne touche pas les réelles et n'autorise aucune suppression cloud", () => {
  const real = { "BTC-USDT-SWAP": { side: "LONG", entry: 60000, margin: 500 } };
  const demo = core.loadLucasDemoIsolated({}).demo;
  const r = core.removeDisplayedPosition("BTC-USDT-SWAP", real, demo, true);
  assert.equal(r.cloudDelete, false);
  assert.equal(r.removedDemo, true);
  assert.deepEqual(r.real, real);
  assert.equal(r.demo["BTC-USDT-SWAP"], undefined);
  assert.ok(r.demo["ETH-USDT-SWAP"]);
  // résidu hérité isDemo dans la carte réelle : suppression locale sans cloud
  const legacy = { "ETH-USDT-SWAP": { side: "LONG", entry: 2480, isDemo: true }, "SOL-USDT-SWAP": { side: "LONG", entry: 150 } };
  const r2 = core.removeDisplayedPosition("ETH-USDT-SWAP", legacy, {}, false);
  assert.equal(r2.cloudDelete, false);
  assert.deepEqual(Object.keys(r2.real), ["SOL-USDT-SWAP"]);
  // vraie position : suppression cloud autorisée (comportement v1.6.1 inchangé)
  const r3 = core.removeDisplayedPosition("BTC-USDT-SWAP", real, demo, false);
  assert.equal(r3.cloudDelete, true);
  assert.deepEqual(r3.real, {});
});

test("B2 : stripDemoPositions sépare les résidus isDemo sans toucher aux réelles", () => {
  const sp = core.stripDemoPositions({ A: { isDemo: true }, B: { entry: 1 } });
  assert.deepEqual(Object.keys(sp.demo), ["A"]);
  assert.deepEqual(Object.keys(sp.real), ["B"]);
});

test("B2 : l'interface stocke l'exemple dans un espace séparé et n'appelle jamais le cloud pour une démo", () => {
  const ui = rd("v170_ui.js");
  assert.match(ui, /prism_v175_lucas_demo_positions/);
  const load = ui.slice(ui.indexOf("function loadLucasDemo()"), ui.indexOf("function clearLucasDemo()"));
  assert.equal(/writePositionsMap|POS_STORAGE_KEY, JSON/.test(load), false, "loadLucasDemo ne doit pas écrire les positions réelles");
  assert.equal(/writeJournalList/.test(load), false);
  const clear = ui.slice(ui.indexOf("function clearLucasDemo()"), ui.indexOf("async function removePositionFromUi"));
  assert.equal(/writePositionsMap|writeJournalList/.test(clear), false);
  assert.match(clear, /removeItem\(DEMO_POS_KEY\)/);
  const del = ui.slice(ui.indexOf('pane.querySelectorAll("[data-v170-del-pos]")'), ui.indexOf('pane.querySelectorAll("[data-v170-del-pos]")') + 400);
  assert.match(del, /removePositionFromUi\(instId\)/);
  assert.equal(/cs\.deletePosition/.test(del), false);
  assert.match(ui, /installCloudDemoGuard/);
  assert.equal(core.LUCAS_DEMO_POS_KEY, "prism_v175_lucas_demo_positions");
});

test("B3 : le Crash-Test de la Nuit part du prix courant transmis", () => {
  const pos = { "BTC-USDT-SWAP": { side: "LONG", entry: 47200, stop: 46100, margin: 1200, leverage: 1 } };
  const fromEntry = core.simulateNightCrashTest(pos, -5, {});
  const fromCurrent = core.simulateNightCrashTest(pos, -5, { pricesByInst: { "BTC-USDT-SWAP": 50000 } });
  assert.equal(fromEntry.items[0].basePrice, 47200);
  assert.equal(fromCurrent.items[0].basePrice, 50000);
  assert.ok(Math.abs(fromCurrent.items[0].shockedPrice - 47500) < 1e-6);
  // +300 USDC depuis 50 000 contre une perte depuis l'entrée
  assert.ok(fromCurrent.items[0].pnl > 0);
  assert.ok(fromEntry.items[0].pnl < 0);
  const lucas = core.getLucasDemoPositions();
  const a = core.simulateNightCrashTest(lucas, -5, {}).totalPnl;
  const b = core.simulateNightCrashTest(lucas, -5, { pricesByInst: { "BTC-USDT-SWAP": 50000, "ETH-USDT-SWAP": 2700, "SOL-USDT-SWAP": 150 } }).totalPnl;
  assert.notEqual(Math.round(a * 100), Math.round(b * 100));
  const m = rd("v175_modules.js");
  assert.match(m, /simulateNightCrashTest\(src, S\.nightShock, \{ pricesByInst \}\)/);
  assert.equal(/simulateNightCrashTest\(src, S\.nightShock, \{\}\)/.test(m), false);
  assert.match(m, /ui\.getPricesAndAtrForPositions\(\)/);
});

test("R1 : Crash-Test libellé en USDC", () => {
  const m = rd("v175_modules.js");
  const night = m.slice(m.indexOf("// ---------------------------------------------------------------- 2. Crash-Test de la Nuit"), m.indexOf("function renderNight"));
  assert.equal(/eur\(/.test(night), false);
  assert.match(night, /usdcSigned\(it\.pnl\)/);
  assert.match(night, /usdcSigned\(res\.totalPnl\)/);
});

test("R2 : stop du mauvais côté classé « Stop invalide (mauvais côté) », sans plafonnement au stop", () => {
  const long = core.simulateNightCrashTest({ "BTC-USDT-SWAP": { side: "LONG", entry: 100, stop: 110, margin: 100, leverage: 1 } }, -5, { pricesByInst: { "BTC-USDT-SWAP": 100 } });
  const it = long.items[0];
  assert.equal(it.stopInvalid, true);
  assert.equal(it.code, "stop_invalid");
  assert.match(it.status, /^Stop invalide \(mauvais côté\)/);
  assert.equal(it.stopCrossed, false);
  assert.ok(Math.abs(it.pnl - (-5)) < 1e-9, "PnL calculé au prix choqué, pas au stop (+10)");
  assert.equal(long.stoppedCount, 0);
  assert.equal(long.invalidStopCount, 1);
  const short = core.simulateNightCrashTest({ "ETH-USDT-SWAP": { side: "SHORT", entry: 100, stop: 90, margin: 100, leverage: 1 } }, 5, {});
  assert.equal(short.items[0].code, "stop_invalid");
  const ok = core.simulateNightCrashTest({ "BTC-USDT-SWAP": { side: "LONG", entry: 100, stop: 97, margin: 100, leverage: 1 } }, -5, {});
  assert.equal(ok.items[0].code, "stopped");
  assert.equal(core.NIGHT_STOP_HYPOTHESIS, "Hypothèse : exécution exacte au stop (hors gap ou glissement nocturne).");
  assert.match(rd("v175_modules.js"), /NIGHT_STOP_HYPOTHESIS/);
});

test("R3 : onglet Bot — « bloqué depuis le 04/12/2026 », heure de lecture OKX séparée du statut", () => {
  const ui = rd("v170_ui.js");
  assert.match(ui, /Statut du bot : <strong>figé à l\\'arrêt \(bloqué depuis le 04\/12\/2026\)<\/strong>/);
  assert.match(ui, /Dernière lecture marché OKX/);
  assert.equal(/Statut vérifié en lecture seule · Horodatage/.test(ui), false);
});

test("R4 : esc() échappe l'apostrophe dans v170_ui.js et v175_modules.js", () => {
  for (const f of ["v170_ui.js", "v175_modules.js"]) {
    const src = rd(f);
    const esc = src.slice(src.indexOf("function esc(s)"), src.indexOf("function esc(s)") + 300);
    assert.match(esc, /replace\(\/'\/g, "&#39;"\)/, f);
  }
});

test("R5 : couleurs neutres sur Régime « Expansion » et badge Kaufman", () => {
  const ui = rd("v170_ui.js");
  assert.match(ui, /<span class="v170-badge neutral">' \+ esc\(row\.regime \? row\.regime\.label/);
  assert.equal(/v170-badge ' \+ esc\(m && m\.kaufman \? m\.kaufman\.tone/.test(ui), false);
  const css = rd("v170_ui.css");
  const exp = css.slice(css.indexOf(".v170-hm-cell.expansion"), css.indexOf(".v170-hm-cell.expansion") + 200);
  assert.equal(/danger/.test(exp), false);
  const comp = css.slice(css.indexOf(".v170-hm-cell.compression"), css.indexOf(".v170-hm-cell.compression") + 200);
  assert.equal(/warn/.test(comp), false);
});

test("R6 : risque cumulé net harmonisé avec la fiche Coût estimé d'aller-retour", () => {
  const ui = rd("v170_ui.js");
  assert.match(ui, /hors glissement &amp; funding \(comptés à part, comme estimations, dans la fiche Coût estimé d\\'aller-retour ci-dessus\)/);
});
