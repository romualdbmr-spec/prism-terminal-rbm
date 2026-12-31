// Test du nouvel onglet « Indicateurs » (copie de test, 27/12/2026)
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const rd = (f) => fs.readFileSync(path.join(__dirname, "..", f), "utf8");

test("index.html charge le module et la feuille de style de l'onglet Indicateurs", () => {
  const html = rd("index.html");
  assert.match(html, /prism_indicateurs_onglet_v01\.css/);
  assert.match(html, /prism_indicateurs_onglet_v01\.js/);
});

test("le module se charge sans DOM bloquant et expose le registre extensible", () => {
  const src = rd("prism_indicateurs_onglet_v01.js");
  const sandbox = { window: {}, document: { readyState: "loading", addEventListener() {} }, console };
  sandbox.window.window = sandbox.window;
  vm.createContext(sandbox);
  vm.runInContext(src, sandbox);
  const api = sandbox.window.PrismIndicateurs;
  assert.ok(api, "window.PrismIndicateurs absent");
  for (const fn of ["register", "list", "familles", "setActive", "isActive", "open", "sync"]) assert.equal(typeof api[fn], "function", fn);
});

test("les indicateurs existants sont reliés à leurs contrôles d'origine", () => {
  const src = rd("prism_indicateurs_onglet_v01.js");
  for (const id of ["toggleEMA", "toggleBB", "toggleSR", "toggleSessions", "toggleRetLevels", "toggleLotBNiveaux", "toggleLotBRsi",
    "toggleSmcLiq", "toggleSmcFvg", "toggleSmcBos", "toggleSmcInv", "divToggleBtn", "divHiddenBtn"]) {
    assert.ok(src.includes('"' + id + '"'), "contrôle non relié : " + id);
    assert.ok(rd("index.html").includes('id="' + id + '"'), "contrôle absent de index.html : " + id);
  }
  for (const sel of ["#derivOiCard", "#derivCvdCard", "#derivBookCard", "#derivLiqCard", "#fundingV2Card", "#prismPullbackCtx", "#v120PressureCard"]) {
    assert.ok(src.includes(sel), "panneau non relié : " + sel);
  }
});

test("interface prévue pour les futurs modules : compute, paramètres, affichage", () => {
  const src = rd("prism_indicateurs_onglet_v01.js");
  assert.match(src, /parametresParDefaut/);
  assert.match(src, /compute/);
  assert.match(src, /affichage/);
  assert.match(src, /prism:indicateur-change/);
});

test("aucun calcul d'indicateur dans le nouveau module, aucun mot interdit", () => {
  const src = rd("prism_indicateurs_onglet_v01.js") + rd("prism_indicateurs_onglet_v01.css");
  assert.doesNotMatch(src, /\bsignal/i);
  assert.doesNotMatch(src, /github\.io/i);
  assert.doesNotMatch(src, /astra|victor|jeanne/i);
  assert.doesNotMatch(src, /\b(acheter|vendre)\b/i);
});
