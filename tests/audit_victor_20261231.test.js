// Corrections de l'audit du Terminal en ligne (31/12/2026) — contrôles statiques.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const ROOT = path.join(__dirname, "..");
const rd = (f) => fs.readFileSync(path.join(ROOT, f), "utf8");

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

// --- 1. Calculateur « Plafond 100 € » ---
test("Plafond 100 € : levier 1× par défaut, cadre PRISM ≤ 1× rappelé", () => {
  const html = rd("index.html");
  const m = html.match(/<input id="calcLev"[^>]*>/);
  assert.ok(m, "champ calcLev absent");
  assert.match(m[0], /value="1"/);
  assert.doesNotMatch(m[0], /value="5"/);
  assert.match(html, /id="calcLevNote"[^>]*>Par défaut 1×\. Cadre PRISM : levier ≤ 1×\./);
});

test("Plafond 100 € : perte nette = brut + frais 0,12 % A/R + glissement, plafond jugé sur le net", () => {
  const app = rd("app.js");
  const src = extract(app, "recalcRisk");
  assert.match(src, /const feesEur = notional \* 0\.0012;/);
  assert.match(src, /const slipEur = notional \* \(slipPct \/ 100\);/);
  assert.match(src, /const netRiskEur = riskEur \+ feesEur \+ slipEur;/);
  assert.match(src, /else if \(netRiskEur > 100\)/);
  assert.doesNotMatch(src, /else if \(riskEur > 100\)/);
  assert.match(src, /riskEur: netRiskEur/);
  const html = rd("index.html");
  assert.match(html, /id="calcSlip"/);
  assert.match(html, /Perte nette estimée selon vos hypothèses \(frais et glissement compris\)/);
  assert.match(html, /Plafond 100 € \(frais et glissement compris\)/);
});

test("Plafond 100 € : calcul numérique (frais et glissement compris)", () => {
  // Reproduit la formule : notionnel = marge × levier ; brut = notionnel × |entrée − stop| / entrée.
  const calc = (margin, lev, entry, stop, slipPct) => {
    const notional = margin * lev;
    const gross = notional * Math.abs(entry - stop) / entry;
    const fees = notional * 0.0012;
    const slip = notional * (slipPct / 100);
    return { gross, net: gross + fees + slip };
  };
  const a = calc(1000, 1, 100, 90.2, 0);
  assert.ok(Math.abs(a.gross - 98) < 1e-9);
  assert.ok(Math.abs(a.net - 99.2) < 1e-9 && a.net <= 100);
  const b = calc(1000, 1, 100, 90.1, 0);
  assert.ok(Math.abs(b.gross - 99) < 1e-9 && b.gross <= 100, "brut sous le plafond");
  assert.ok(Math.abs(b.net - 100.2) < 1e-9 && b.net > 100, "net au-dessus du plafond");
  const c = calc(1000, 1, 100, 90.2, 0.05);
  assert.ok(Math.abs(c.net - 99.7) < 1e-9);
});

// --- 2. Indice de Pression ---
test("Indice de Pression : formulations neutres et badge de régime neutre", () => {
  const v = rd("v120.js");
  assert.doesNotMatch(v, /pression directionnelle/);
  assert.doesNotMatch(v, /accumule de l'énergie avant expansion/);
  assert.match(v, /regimeCls = "neutral";/);
  assert.doesNotMatch(v, /regimeCls = "(bear|bull|warn)"/);
});

test("Deux indices distincts : « 4 piliers » et « volatilité et d’activité »", () => {
  assert.match(rd("index.html"), /<h2>Indice de Pression PRISM · 4 piliers<\/h2>/);
  assert.match(rd("v120.js"), /title: "Indice de Pression PRISM · 4 piliers \(0–100\)"/);
  assert.match(rd("prism_indicateurs_onglet_v01.js"), /nom: "Indice de Pression PRISM · 4 piliers"/);
  assert.match(rd("v170_core.js"), /title: "Indice de volatilité et d’activité · ATR, volume, dispersion \(\/100\)"/);
  assert.doesNotMatch(rd("v170_core.js"), /title: "Indice de Pression PRISM/);
  assert.doesNotMatch(rd("v190_live_trade.js"), /<span>Indice de Pression PRISM<\/span>/);
  for (const f of ["index.html", "v120.js", "v130.js", "v170_core.js", "v170_ui.js", "v175_modules.js", "v190_live_trade.js", "prism_indicateurs_onglet_v01.js"]) {
    assert.doesNotMatch(rd(f), /Indice de [Pp]ression PRISM(?! · 4 piliers)/, f + " : nom ambigu restant");
  }
});

// --- 3. BIAIS ---
test("Onglet Indicateurs : « biais » remplacé par « sens dominant constaté sur les bougies passées »", () => {
  const s = rd("prism_indicateurs_onglet_v01.js");
  assert.match(s, /Le sens dominant constaté sur les bougies passées est affiché\./);
  assert.doesNotMatch(s, /Le biais indique/);
});

// --- 4. Perte nette ---
test("Perte nette estimée selon vos hypothèses : libellé présent sur les deux résultats", () => {
  assert.match(rd("v190_live_trade.js"), /<span>Perte nette estimée selon vos hypothèses · risque estimé au stop \(frais 0,12 % A\/R inclus, hors glissement\)<\/span>/);
  assert.match(rd("v180_modules.js"), /<span>Perte nette estimée selon vos hypothèses · risque net estimé au stop \(frais 0,12 % A\/R inclus, hors glissement\)<\/span>/);
  assert.match(rd("v130.js"), /perte nette estimée selon vos hypothèses \(/);
});

// --- 5. Source ---
test("Source OKX : perpétuel USDT (SWAP) ou spot selon l'instrument", () => {
  const f = new Function(extract(rd("app.js"), "okxSourceLabel") + "; return okxSourceLabel;")();
  assert.equal(f("BTC-USDT-SWAP"), "Source : OKX · perpétuel USDT (SWAP) · temps réel");
  assert.equal(f("ETH-USDT-SWAP"), "Source : OKX · perpétuel USDT (SWAP) · temps réel");
  assert.equal(f("BTC-USDT"), "Source : OKX · spot · temps réel");
  assert.equal(f("btc-usdc"), "Source : OKX · spot · temps réel");
  assert.equal(f("BTC-USD-SWAP"), "Source : OKX · perpétuel (SWAP) · temps réel");
  const app = rd("app.js");
  assert.doesNotMatch(app, /setWsBadge\("live", "Source : OKX · temps réel"\)/);
  assert.doesNotMatch(rd("v170_ui.js"), /"Source : OKX · temps réel · "/);
  assert.doesNotMatch(rd("v170_ui.js"), /<span class="v170-badge ok">Source : OKX · temps réel<\/span>/);
});

// --- 7. N55 ---
test("N55 : code inactif retiré, radar toujours sur 4", () => {
  for (const f of ["app.js", "v120.js", "index.html"]) assert.doesNotMatch(rd(f), /n55/i, f);
  const app = rd("app.js");
  assert.match(app, /const bullScore = \(c1Bull \? 1 : 0\) \+ \(c3Bull \? 1 : 0\) \+ \(c4Ok \? 1 : 0\) \+ \(c5Ok \? 1 : 0\);/);
  assert.match(app, /bullScore}\/4/);
  assert.match(app, /bearScore}\/4/);
  assert.match(rd("v120.js"), /st\.latestAtrRank4h/);
});

// --- 8. Cache ---
test("Service worker : cache prism-terminal-shell-v2.1.5 et scripts modifiés en ?v=2.1.5", () => {
  assert.match(rd("sw.js"), /const CACHE_NAME = "prism-terminal-shell-v2\.1\.5";/);
  const html = rd("index.html");
  for (const f of ["app.js", "v120.js", "v130.js", "v170_core.js", "v170_ui.js", "v175_modules.js", "v180_modules.js", "v190_live_trade.js"]) {
    assert.ok(html.includes('<script src="' + f + '?v=2.1.5"></script>'), f);
  }
  assert.ok(html.includes('prism_indicateurs_onglet_v01.js?v=ind-v01.3"'));
});

// --- Conformité générale ---
test("Conformité : 0 github.io ajouté, 0 nom interne, mentions du Terminal intactes", () => {
  const names = /\b(Victor|Aur[eè]le|Astra)\b/i;
  for (const f of ["app.js", "index.html", "v120.js", "v130.js", "v170_core.js", "v170_ui.js", "v175_modules.js", "v180_modules.js", "v190_live_trade.js", "prism_indicateurs_onglet_v01.js", "sw.js"]) {
    assert.doesNotMatch(rd(f), /github\.io/, f);
    assert.doesNotMatch(rd(f), names, f);
  }
  const html = rd("index.html");
  for (const n of [
    "Ce contenu est informatif et éducatif. Il ne constitue pas un conseil en investissement.",
    "Le trading de crypto-actifs comporte un risque de perte pouvant aller jusqu’à la totalité du capital.",
    "PRISM Trading n’est ni affilié, ni sponsorisé, ni approuvé par OKX. OKX est cité uniquement comme source des données.",
  ]) assert.ok(html.includes(n), n);
});
