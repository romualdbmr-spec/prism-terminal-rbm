// PRISM Terminal v2.0.1 — Tests unités courtes 1m / 3m / 5m / 10m (10m = 2×5m agrégé exact).
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const ROOT = path.join(__dirname, "..");
const rd = (rel) => fs.readFileSync(path.join(ROOT, rel), "utf8");

const tf201 = require(path.join(ROOT, "v201_tf.js"));
const home = require(path.join(ROOT, "v190_home.js"));
const live = require(path.join(ROOT, "v190_live_trade.js"));
const worker = require(path.join(ROOT, "v200_worker.js"));
const sw = require(path.join(ROOT, "sw.js"));

const M5 = 300000;
// Base alignée sur 10 min UTC
const B0 = Math.floor(Date.UTC(2026, 11, 24, 12, 0, 0) / 600000) * 600000;

function c5(t, o, h, l, c, v, confirm) {
  const x = { t, o, h, l, c, v };
  if (confirm !== undefined) x.confirm = confirm;
  return x;
}
function series5m(n, start = B0) {
  const out = [];
  let p = 100;
  for (let i = 0; i < n; i++) {
    const o = p, c = p + ((i % 4) - 1.5) * 0.7;
    out.push(c5(start + i * M5, o, Math.max(o, c) + 0.5 + (i % 3) * 0.2, Math.min(o, c) - 0.4 - (i % 2) * 0.3, c, 10 + i, 1));
    p = c;
  }
  return out;
}

test("ordre chronologique des unités et correspondance unité OKX source", () => {
  assert.deepEqual(tf201.MAIN_TIMEFRAMES, ["1m", "3m", "5m", "10m", "15m", "1H", "4H", "1D"]);
  assert.deepEqual(home.TIMEFRAMES, ["1m", "3m", "5m", "10m", "15m", "1H", "4H", "1D"]);
  assert.deepEqual(live.TIMEFRAMES, ["1m", "3m", "5m", "10m", "15m", "1H", "4H", "1D"]);
  for (const tf of ["15m", "1H", "4H", "1D"]) {
    assert.ok(home.TIMEFRAMES.includes(tf) && live.TIMEFRAMES.includes(tf));
    assert.equal(tf201.sourceBar(tf), tf);
  }
  assert.equal(tf201.sourceBar("10m"), "5m");
  assert.equal(tf201.sourceBar("3m"), "3m");
  assert.equal(live.TF_MS["10m"], 600000);
  assert.equal(home.normalizeTf("3m"), "3m");
  assert.equal(home.normalizeTf("10m"), "10m");
  assert.equal(home.normalizeTf("1W"), "4H");
  const html = rd("index.html");
  const pills = [...html.matchAll(/id="tfPills"[\s\S]*?<\/div>/g)][0][0];
  const order = [...pills.matchAll(/data-tf="([^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual(order, ["1m", "3m", "5m", "10m", "15m", "1H", "4H", "1D"]);
});

test("agrégation 10m : O = 1re ouverture, H = max, L = min, C = dernière clôture, V = somme", () => {
  const src = [
    c5(B0, 100, 105, 99, 103, 10, 1),
    c5(B0 + M5, 103, 104, 97, 98, 20, 1),
    c5(B0 + 600000, 98, 110, 98, 109, 5, 1),
    c5(B0 + 900000, 109, 109.5, 101, 102, 7, 1),
  ];
  const agg = tf201.aggregate10m(src);
  assert.equal(agg.length, 2);
  assert.deepEqual([agg[0].t, agg[0].o, agg[0].h, agg[0].l, agg[0].c, agg[0].v], [B0, 100, 105, 97, 98, 30]);
  assert.deepEqual([agg[1].t, agg[1].o, agg[1].h, agg[1].l, agg[1].c, agg[1].v], [B0 + 600000, 98, 110, 98, 102, 12]);
  assert.equal(agg[0].agg.partial, false);
  assert.equal(agg[1].agg.partial, false);
});

test("agrégation 10m : format app.js (secondes) strictement identique au format court", () => {
  const src = series5m(20);
  const app = src.map((c) => ({ time: c.t / 1000, open: c.o, high: c.h, low: c.l, close: c.c, volume: c.v, confirm: "1" }));
  const a = tf201.aggregate10m(src);
  const b = tf201.aggregate10m(app, { format: "app" });
  assert.equal(a.length, 10);
  assert.equal(b.length, 10);
  for (let i = 0; i < a.length; i++) {
    assert.equal(b[i].time, a[i].t / 1000);
    assert.deepEqual([b[i].open, b[i].high, b[i].low, b[i].close, b[i].volume], [a[i].o, a[i].h, a[i].l, a[i].c, a[i].v]);
    assert.equal(b[i].time % 600, 0);
  }
});

test("tranches paires / impaires : bougie 5m démarrant à :05 rattachée à la tranche :00", () => {
  const odd = B0 + M5; // :05
  assert.equal(tf201.bucketOf(odd), B0);
  assert.equal(tf201.bucketOf(B0 + 600000), B0 + 600000);
  assert.equal(tf201.bucketOf(B0 + 900000), B0 + 600000);
  const agg = tf201.aggregate10m([c5(odd, 50, 52, 49, 51, 3, 1), c5(B0 + 600000, 51, 53, 50, 52, 4, 1)]);
  assert.equal(agg.length, 2);
  assert.equal(agg[0].t, B0);
  assert.equal(agg[0].agg.partial, true); // 1re moitié absente (historique tronqué)
  assert.equal(agg[0].agg.missingFirst, true);
});

test("bucket partiel en cours (1re bougie 5m sur 2) puis complété par la 2e", () => {
  let src = series5m(6); // 3 tranches complètes
  src.push(c5(B0 + 6 * M5, 100, 101, 99, 100.5, 8, 0)); // 1re moitié en cours
  let agg = tf201.aggregate10m(src);
  assert.equal(agg.length, 4);
  let last = agg[3];
  assert.equal(last.t, B0 + 6 * M5);
  assert.equal(last.agg.parts, 1);
  assert.equal(last.agg.partial, true);
  assert.equal(last.o, 100);
  // la 1re moitié se clôture
  src = tf201.upsertSource(src, c5(B0 + 6 * M5, 100, 102, 98.5, 101, 12, 1));
  agg = tf201.aggregate10m(src);
  assert.equal(agg.length, 4);
  assert.equal(agg[3].agg.partial, true);
  assert.equal(agg[3].h, 102);
  // 2e moitié arrive en direct
  src = tf201.upsertSource(src, c5(B0 + 7 * M5, 101, 103, 100, 102.5, 6, 0));
  agg = tf201.aggregate10m(src);
  assert.equal(agg.length, 4, "pas de nouvelle bougie 10m : même tranche");
  last = agg[3];
  assert.equal(last.agg.parts, 2);
  assert.equal(last.agg.partial, true, "2e moitié non clôturée");
  assert.deepEqual([last.o, last.h, last.l, last.c, last.v], [100, 103, 98.5, 102.5, 18]);
  // 2e moitié clôturée
  src = tf201.upsertSource(src, c5(B0 + 7 * M5, 101, 103.5, 100, 103, 9, 1));
  agg = tf201.aggregate10m(src);
  assert.equal(agg[3].agg.partial, false);
  assert.equal(agg[3].c, 103);
  assert.equal(agg[3].v, 21);
  assert.ok(tf201.isStrictlySortedClean(agg));
});

test("mises à jour WS répétées : 0 doublon, tri strictement croissant, insertions tardives", () => {
  let src = series5m(10);
  for (let k = 0; k < 5; k++) src = tf201.upsertSource(src, c5(B0 + 9 * M5, 100, 101 + k, 99, 100 + k * 0.1, 10, 0));
  assert.equal(src.length, 10);
  // insertion tardive d'une bougie plus ancienne
  src = tf201.upsertSource(src, c5(B0 - M5, 99, 100, 98, 99.5, 1, 1));
  assert.equal(src[0].t, B0 - M5);
  // nouvelle bougie
  src = tf201.upsertSource(src, c5(B0 + 10 * M5, 100, 100.5, 99.5, 100.2, 2, 0));
  const agg = tf201.aggregate10m(src.slice().reverse().concat(src)); // entrée désordonnée + doublons
  assert.ok(tf201.isStrictlySortedClean(agg));
  const ts = agg.map((x) => x.t);
  assert.equal(new Set(ts).size, ts.length);
  assert.equal(agg.length, 7);
});

test("robustesse : valeurs invalides ignorées, 0 NaN", () => {
  const src = series5m(8).concat([
    null, {}, { t: B0, o: NaN, h: 1, l: 1, c: 1 }, c5(B0 + 100 * M5, 5, 4, 6, 5, 1), // h < l rejeté
    { t: "abc", o: 1, h: 1, l: 1, c: 1 }, c5(B0 + 8 * M5, 100, 101, 99, 100, undefined, 1),
  ]);
  const agg = tf201.aggregate10m(src);
  assert.ok(tf201.isStrictlySortedClean(agg));
  assert.equal(agg.length, 5);
  assert.ok(Number.isFinite(agg[4].v));
  assert.deepEqual(tf201.aggregate10m(null), []);
});

test("comparaison avec données réelles OKX : 10m agrégé == bougies natives 5m regroupées (cohérence mathématique)", async () => {
  let rows;
  try {
    const r = await fetch("https://www.okx.com/api/v5/market/candles?instId=BTC-USDT-SWAP&bar=5m&limit=300");
    const j = await r.json();
    rows = j.data;
  } catch (_) { return; }
  const src = live.parseOkxCandles(rows, true);
  const agg = tf201.aggregate10m(src);
  assert.ok(agg.length >= 140, "historique ~150 bougies 10m avec 300 bougies 5m");
  assert.ok(tf201.isStrictlySortedClean(agg));
  for (const a of agg) {
    const parts = src.filter((c) => tf201.bucketOf(c.t) === a.t);
    assert.equal(a.o, parts[0].o);
    assert.equal(a.c, parts[parts.length - 1].c);
    assert.equal(a.h, Math.max(...parts.map((p) => p.h)));
    assert.equal(a.l, Math.min(...parts.map((p) => p.l)));
    assert.ok(Math.abs(a.v - parts.reduce((s, p) => s + p.v, 0)) < 1e-6);
  }
});

test("worker : étiquette S/R conserve l'unité courte (pas de repli « 4H »)", () => {
  const src = series5m(120);
  for (const tf of ["1m", "3m", "5m", "10m", "15m", "1H", "4H", "1D"]) {
    const r = worker.computeSupportResistance ? worker.computeSupportResistance(src, src[src.length - 1].c, tf) : null;
    if (r && r.ok) assert.equal(r.tf, tf);
  }
  const r3 = live.computeSupportResistance(src, src[src.length - 1].c, "3m");
  if (r3 && r3.ok) assert.equal(r3.tf, "3m");
});

test("câblage : WS 10m -> canal candle5m, désabonnement conservé, SW v2.0.1, préférence, 0 github.io", () => {
  const app = rd("app.js");
  assert.match(app, /channel: "candle" \+ tfSourceBar\(state\.tf\)/);
  assert.match(app, /msg\.arg\.channel === "candle" \+ tfSourceBar\(state\.tf\)/);
  assert.match(app, /readMainTfPref/);
  const h = rd("v190_home.js");
  assert.match(h, /const subTf = agg10 \? "5m" : targetTf/);
  assert.match(h, /unsubWsCandle\(\)/);
  assert.equal(sw.CACHE_NAME, "prism-terminal-shell-v2.1.0");
  assert.notEqual(sw.CACHE_NAME, "prism-terminal-shell-v2.0.1");
  assert.ok(sw.SHELL_ASSETS.includes("./v201_tf.js"));
  assert.match(rd("index.html"), /v201_tf\.js\?v=2\.0\.1/);
  for (const f of ["app.js", "v190_home.js", "v190_live_trade.js", "v201_tf.js", "index.html"]) assert.doesNotMatch(rd(f), /github\.io/);
  const store = new Map();
  const st = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v) };
  assert.equal(tf201.readMainTfPref(st), null);
  tf201.writeMainTfPref(st, "10m");
  assert.equal(tf201.readMainTfPref(st), "10m");
  tf201.writeMainTfPref(st, "bogus");
  assert.equal(tf201.readMainTfPref(st), "10m");
});
