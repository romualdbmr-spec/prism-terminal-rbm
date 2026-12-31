// Relecture R1 (31/12/2026) : le test APPELLE la vraie fonction recalcRisk de app.js,
// exécutée sur un DOM minimal (bouchon), sans réécrire la formule.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const ROOT = path.join(__dirname, "..");
const app = fs.readFileSync(path.join(ROOT, "app.js"), "utf8");
const html = fs.readFileSync(path.join(ROOT, "index.html"), "utf8");

function extract(src, name) {
  const i = src.indexOf("function " + name + "(");
  assert.ok(i >= 0, "fonction absente : " + name);
  let depth = 0;
  for (let k = src.indexOf("{", i); k < src.length; k++) {
    if (src[k] === "{") depth++;
    else if (src[k] === "}") { depth--; if (depth === 0) return src.slice(i, k + 1); }
  }
  throw new Error("fin introuvable");
}

function makeCalc(vals) {
  const ids = ["calcSide", "calcMargin", "calcLev", "calcEntry", "calcStop", "calcTp", "calcSlip",
    "riskAlertBadge", "riskLevAlert", "resRiskEur", "resStopPct", "resNotional", "resRR", "resFees",
    "resSlip", "resNetRiskEur", "resCapStatus"];
  const els = {};
  for (const id of ids) {
    assert.ok(html.includes('id="' + id + '"'), "élément absent de index.html : " + id);
    els[id] = { value: "", textContent: "", className: "", hidden: false, style: {} };
  }
  els.riskLevAlert.hidden = true;
  const defaults = { calcSide: "LONG", calcMargin: "1000", calcLev: "1", calcEntry: "100", calcStop: "90.2", calcTp: "", calcSlip: "0" };
  for (const [k, v] of Object.entries({ ...defaults, ...vals })) els[k].value = String(v);
  const document = { getElementById: (id) => els[id] || null };
  const state = { latestRiskSummary: { riskEur: null, rr: null } };
  const src = ["fmtNum", "fmtLevExact", "ceilCentime", "clampCalcInput", "recalcRisk"].map((n) => extract(app, n)).join("\n");
  const ctx = { document, state };
  vm.createContext(ctx);
  vm.runInContext(src + "\nthis.__recalc = recalcRisk;", ctx);
  return {
    els,
    run(next) {
      if (next) for (const [k, v] of Object.entries(next)) els[k].value = String(v);
      ctx.__recalc(); // appel de la vraie recalcRisk
      const a = els.riskLevAlert;
      return {
        badge: els.riskAlertBadge.textContent,
        badgeClass: els.riskAlertBadge.className,
        alert: a.hidden ? null : a.textContent,
        alertClass: a.hidden ? null : a.className,
        cap: els.resCapStatus.textContent,
        net: els.resNetRiskEur.textContent,
        lev: els.calcLev.value,
        slip: els.calcSlip.value,
      };
    },
  };
}
const noGreen = (r) => {
  assert.doesNotMatch(r.badgeClass, /\bok\b/, "badge vert : " + r.badgeClass);
  assert.notEqual(r.badge, "Conforme ≤ 100 €");
};
const orangeShown = (r) => {
  const inBadge = r.badge === "Hors cadre PRISM (levier > 1×)" && /\bwarn\b/.test(r.badgeClass);
  const inAlert = r.alert !== null && r.alert.startsWith("Hors cadre PRISM (levier > 1×)") && /\bwarn\b/.test(r.alertClass);
  assert.ok(inBadge || inAlert, "alerte orange absente : " + JSON.stringify(r));
};

test("R1 : recalcRisk réelle à 1× → badge vert « Conforme ≤ 100 € », pas d'alerte levier", () => {
  const r = makeCalc({ calcLev: "1" }).run();
  assert.equal(r.badge, "Conforme ≤ 100 €");
  assert.match(r.badgeClass, /\bok\b/);
  assert.equal(r.alert, null);
  assert.equal(r.net, "99,20 €");
});

test("R1 : recalcRisk réelle à 2× → alerte orange « Hors cadre PRISM (levier > 1×) », aucun vert", () => {
  // marge 300 × 2 = 600 de notionnel ; stop 90,2 → brut 58,80 + frais 0,72 = 59,52 ≤ 100
  const r = makeCalc({ calcMargin: "300", calcLev: "2" }).run();
  assert.equal(r.badge, "Hors cadre PRISM (levier > 1×)");
  assert.match(r.badgeClass, /\bwarn\b/);
  noGreen(r);
  orangeShown(r);
  assert.match(r.cap, /Le levier amplifie les pertes ; une liquidation peut survenir avant le stop\./);
});

test("R1 : 1,5× → hors cadre, valeur exacte « 1,5× » (pas « 2× »), sans phrase liquidation", () => {
  const r = makeCalc({ calcMargin: "300", calcLev: "1.5" }).run();
  noGreen(r);
  orangeShown(r);
  assert.match(r.cap, /Levier 1,5×/);
  assert.doesNotMatch(r.cap, /Levier 2×/);
  assert.doesNotMatch(r.cap, /liquidation/);
});

test("R1 : 5× et 10× sous le plafond → jamais de badge vert", () => {
  for (const lev of ["5", "10"]) {
    const r = makeCalc({ calcMargin: "50", calcLev: lev }).run();
    noGreen(r);
    orangeShown(r);
    assert.match(r.cap, /liquidation/);
  }
});

test("R1 : stop incohérent à 2× → l'alerte hors cadre reste affichée", () => {
  const r = makeCalc({ calcMargin: "300", calcLev: "2", calcStop: "105" }).run();
  assert.equal(r.badge, "Stop incohérent");
  noGreen(r);
  orangeShown(r);
  assert.match(r.cap, /Stop doit être < Entrée/);
  assert.match(r.cap, /Hors cadre PRISM \(levier > 1×\)/);
  assert.match(r.alert, /liquidation/);
});

test("R1 : stop incohérent à 1× → pas d'alerte levier", () => {
  const r = makeCalc({ calcLev: "1", calcStop: "105" }).run();
  assert.equal(r.badge, "Stop incohérent");
  assert.equal(r.alert, null);
  assert.doesNotMatch(r.cap, /Hors cadre/);
});

test("R1 : dépassement du plafond à 2× → badge rouge « DÉPASSE 100 € » et alerte orange visible", () => {
  const r = makeCalc({ calcLev: "2", calcStop: "90.1" }).run();
  assert.equal(r.badge, "DÉPASSE 100 €");
  orangeShown(r);
});

test("R1 : saisie incomplète à 3× → alerte orange visible", () => {
  const r = makeCalc({ calcLev: "3", calcEntry: "" }).run();
  assert.equal(r.badge, "Saisie incomplète");
  orangeShown(r);
});

test("R2 : dépassement minime → ni « 100,00 € » ni « 0,00 € de trop »", () => {
  // net = 100,001 € : brut 98,801 + frais 1,20
  const r = makeCalc({ calcStop: String(100 - 9.8801) }).run();
  assert.equal(r.badge, "DÉPASSE 100 €");
  assert.notEqual(r.net, "100,00 €");
  assert.doesNotMatch(r.cap, /\(0,00 € de trop/);
  assert.match(r.cap, /\(0,01 € de trop/);
  // dépassement normal inchangé : net 100,20 €
  const b = makeCalc({ calcStop: "90.1" }).run();
  assert.equal(b.net, "100,20 €");
  assert.match(b.cap, /\(0,20 € de trop/);
});

test("R3 : bornes — levier limité à 50× (minimum 1×), glissement limité à 5 % (minimum 0)", () => {
  const c = makeCalc({ calcLev: "100" });
  let r = c.run();
  assert.equal(r.lev, "50");
  r = c.run({ calcLev: "0.5" });
  assert.equal(r.lev, "1");
  r = c.run({ calcLev: "1", calcSlip: "9" });
  assert.equal(r.slip, "5");
  r = c.run({ calcSlip: "-2" });
  assert.equal(r.slip, "0");
});

test("Glissement aller-retour annoncé dans le libellé et l'aide", () => {
  assert.match(html, /<label for="calcSlip">Glissement estimé aller-retour \(%\)<\/label>/);
  assert.match(html, /id="calcSlipNote"[^>]*>Compté aller-retour \(entrée et sortie\)/);
  assert.match(html, /<input id="calcLev"[^>]*min="1"[^>]*max="50"/);
  assert.match(html, /<input id="calcSlip"[^>]*min="0"[^>]*max="5"/);
});
