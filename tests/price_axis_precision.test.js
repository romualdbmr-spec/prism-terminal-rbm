const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const ROOT = path.join(__dirname, "..");
const home = require(path.join(ROOT, "v190_home.js"));

test("axe des prix : précision dynamique selon le cours", () => {
  const f = home.axisPriceFormat;
  assert.equal(typeof f, "function");
  assert.deepEqual(f(0.12686), { type: "price", precision: 5, minMove: 0.00001 }); // ENA
  assert.deepEqual(f(0.8143), { type: "price", precision: 5, minMove: 0.00001 }); // XRP
  assert.deepEqual(f(0.04714), { type: "price", precision: 5, minMove: 0.00001 }); // HBAR
  assert.deepEqual(f(0.11779), { type: "price", precision: 5, minMove: 0.00001 }); // XLM
  assert.deepEqual(f(1), { type: "price", precision: 3, minMove: 0.001 });
  assert.deepEqual(f(60.95), { type: "price", precision: 3, minMove: 0.001 }); // SOL
  assert.deepEqual(f(99.999), { type: "price", precision: 3, minMove: 0.001 });
  assert.deepEqual(f(100), { type: "price", precision: 2, minMove: 0.01 });
  assert.deepEqual(f(1575.8), { type: "price", precision: 2, minMove: 0.01 }); // ETH
  assert.deepEqual(f(9999.9), { type: "price", precision: 2, minMove: 0.01 });
  assert.deepEqual(f(10000), { type: "price", precision: 1, minMove: 0.1 });
  assert.deepEqual(f(49433.4), { type: "price", precision: 1, minMove: 0.1 }); // BTC
  assert.deepEqual(f(null), { type: "price", precision: 2, minMove: 0.01 });
});

test("axe des prix : prix de référence = cours courant, sinon dernière clôture", () => {
  const ref = home.axisReferencePrice;
  assert.equal(ref([{ c: 0.12 }, { c: 0.12686 }], 0.127), 0.127);
  assert.equal(ref([{ c: 0.12 }, { c: 0.12686 }], null), 0.12686);
  assert.equal(ref([{ close: 60.1 }, { close: 60.95 }], undefined), 60.95);
  assert.equal(ref([], null), null);
});

test("accueil : la série de bougies LWC reçoit le priceFormat dynamique", () => {
  const src = fs.readFileSync(path.join(ROOT, "v190_home.js"), "utf8");
  assert.match(src, /priceFormat: axisPriceFormat\(axisRef\)/);
  assert.match(src, /LWC\.CandlestickSeries/);
});

test("graphique principal et vues doubles : priceFormat dynamique appliqué", () => {
  const src = fs.readFileSync(path.join(ROOT, "app.js"), "utf8");
  assert.match(src, /priceFormat: axisPriceFormat\(closes\[closes\.length - 1\]\)/);
  assert.match(src, /cSeries\.applyOptions\(\{ priceFormat: axisPriceFormat\(/);
  const m = src.match(/function axisPriceFormat\(px\) \{[\s\S]*?\n  \}/);
  assert.ok(m, "axisPriceFormat absent de app.js");
  const ctx = {};
  vm.runInNewContext(m[0] + "\nthis.f = axisPriceFormat;", ctx);
  assert.deepEqual(JSON.parse(JSON.stringify(ctx.f(0.12686))), { type: "price", precision: 5, minMove: 0.00001 });
  assert.equal(ctx.f(60.95).precision, 3);
  assert.equal(ctx.f(1575.8).precision, 2);
  assert.equal(ctx.f(49433.4).precision, 1);
});
