// PRISM Terminal v2.0 (Tech 2026) — Suite de tests dédiée
// Couvre : Lightweight Charts 5.4.0, OKX WS port 443 + reconnexion + fallback + R2 fraîcheur,
// parité Web Worker / fallback synchrone (incl. O3), Service Worker network-only OKX,
// CSS 2026 (@layer, OKLCH, color-mix, @container, content-visibility, View Transitions), conformité Victor.
"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.join(__dirname, "..");
const rd = (rel) => fs.readFileSync(path.join(ROOT, rel), "utf8");

const wsMod = require(path.join(ROOT, "v200_ws.js"));
const workerMod = require(path.join(ROOT, "v200_worker.js"));
const swMod = require(path.join(ROOT, "sw.js"));
const liveTradeMod = require(path.join(ROOT, "v190_live_trade.js"));
const homeMod = require(path.join(ROOT, "v190_home.js"));

function makeSyntheticCandles(count, startPrice, stepMs) {
  const out = [];
  const dt = stepMs || 14400000;
  let t = 1766000000000;
  let p = startPrice || 95000;
  for (let i = 0; i < count; i++) {
    const wave = Math.sin(i * 0.45) * 420 + Math.cos(i * 0.19) * 260;
    const o = p;
    const c = Math.max(10, p + wave * 0.15 + ((i % 3) - 1) * 85);
    const h = Math.max(o, c) + 180 + (i % 5) * 35;
    const l = Math.max(5, Math.min(o, c) - 170 - (i % 4) * 30);
    const v = 1000 + (i % 7) * 350;
    out.push({ t, o, h, l, c, v });
    p = c;
    t += dt;
  }
  return out;
}

// ============================================================================
// 1. Lightweight Charts 5.4.0
// ============================================================================
test("LW Charts 5.4.0 : bundle vendored local en 5.4.0 avec API v5", () => {
  const vendor = rd("vendor/lightweight-charts.standalone.production.js");
  assert.match(vendor, /Lightweight Charts™ v5\.4\.0/);
  assert.match(vendor, /version:function\(\)\{return"5\.4\.0"\}/);
  assert.match(vendor, /CandlestickSeries:/);
  assert.match(vendor, /LineSeries:/);
  assert.match(vendor, /HistogramSeries:/);
  assert.match(vendor, /createSeriesMarkers:/);
});

test("LW Charts 5.4.0 : 0 appel v4 legacy dans app.js et v120.js", () => {
  const app = rd("app.js");
  const v120 = rd("v120.js");
  assert.equal(/\.add(Candlestick|Line|Histogram|Area|Bar|Baseline)Series\(/.test(app), false, "Appel v4 add*Series restant dans app.js");
  assert.equal(/rsiSeries\.setMarkers\(/.test(app), false, "Appel v4 rsiSeries.setMarkers restant dans app.js");
  assert.match(app, /chart\.addSeries\(LWC\[typeName\]/);
  assert.match(app, /LWC\.createSeriesMarkers/);
  const v120Clean = v120.replace('if (typeof series.setMarkers === "function") series.setMarkers(Array.isArray(markers) ? markers : []);', "");
  assert.equal(/series\.setMarkers\(/.test(v120Clean), false, "Appel v4 direct series.setMarkers restant dans v120.js");
  assert.match(v120, /LWC\.createSeriesMarkers/);
});

test("LW Charts 5.4.0 : accueil v190_home.js intègre LWC 5.4 + createPriceLine + repli SVG + R3", () => {
  const home = rd("v190_home.js");
  assert.match(home, /LWC\.CandlestickSeries/);
  assert.match(home, /series\.createPriceLine\(/);
  assert.match(home, /chartSvg\(geo, live\)/);
  assert.equal(homeMod.hiddenLevelsLabel(1), "1 niveau hors échelle");
  assert.equal(homeMod.hiddenLevelsLabel(3), "3 niveaux hors échelle");
});

// ============================================================================
// 2. Flux temps réel OKX WebSocket port 443 + reconnexion + fallback + R2
// ============================================================================
test("OKX WS port 443 : endpoint officiel 2026 et 0 référence au port 8443", () => {
  assert.equal(wsMod.OKX_WS_URL, "wss://ws.okx.com/ws/v5/public");
  for (const f of ["app.js", "v200_ws.js", "v190_home.js", "v190_live_trade.js"]) {
    assert.equal(/:8443/.test(rd(f)), false, "Ancien port 8443 trouvé dans " + f);
  }
});

test("OKX WS : backoff exponentiel croissant et plafonné", () => {
  const b0 = wsMod.computeBackoffMs(0, 1000, 30000, 0);
  const b1 = wsMod.computeBackoffMs(1, 1000, 30000, 0);
  const b2 = wsMod.computeBackoffMs(2, 1000, 30000, 0);
  const b9 = wsMod.computeBackoffMs(9, 1000, 30000, 0.5);
  assert.equal(b0, 1000);
  assert.equal(b1, 2000);
  assert.equal(b2, 4000);
  assert.equal(b9, 30000);
});

test("OKX WS : cycle complet connexion -> live -> ticks/bougies -> coupure -> fallback REST -> reconnexion -> offline", () => {
  const sockets = [];
  const timers = [];
  let now = 1766580000000;

  class MockWS {
    constructor(url) {
      this.url = url;
      this.readyState = 0;
      this.sent = [];
      sockets.push(this);
    }
    send(msg) { this.sent.push(msg); }
    close() {
      this.readyState = 3;
      if (this.onclose) this.onclose();
    }
    triggerOpen() {
      this.readyState = 1;
      if (this.onopen) this.onopen();
    }
    triggerMsg(data) {
      if (this.onmessage) this.onmessage({ data });
    }
  }

  const statuses = [];
  const tickers = [];
  const candles = [];
  const mgr = wsMod.createWsManager({
    WebSocketCtor: MockWS,
    now: () => now,
    setTimeout: (fn, ms) => { const id = timers.length + 1; timers.push({ id, fn, ms, cleared: false }); return id; },
    clearTimeout: (id) => { const t = timers.find((x) => x.id === id); if (t) t.cleared = true; },
    setInterval: () => 999,
    clearInterval: () => {},
    rand: 0,
  });

  mgr.onStatus((s) => statuses.push(s.status));
  mgr.subscribeTickers(["BTC-USDT-SWAP"], (t, ts) => tickers.push({ t, ts }));
  mgr.subscribeCandle("BTC-USDT-SWAP", "4H", (c, ts) => candles.push({ c, ts }));

  assert.equal(sockets.length, 1);
  assert.equal(sockets[0].url, "wss://ws.okx.com/ws/v5/public");

  sockets[0].triggerOpen();
  assert.equal(mgr.getState().status, "live");
  assert.equal(mgr.getState().label, "Flux direct OKX");
  assert.ok(sockets[0].sent.some((s) => s.includes("tickers") && s.includes("candle4H")));

  now += 5000;
  sockets[0].triggerMsg(JSON.stringify({
    arg: { channel: "tickers", instId: "BTC-USDT-SWAP" },
    data: [{ instId: "BTC-USDT-SWAP", last: "96250.5", open24h: "95000", ts: String(now) }],
  }));
  sockets[0].triggerMsg(JSON.stringify({
    arg: { channel: "candle4H", instId: "BTC-USDT-SWAP" },
    data: [[String(now), "96000", "96400", "95900", "96250.5", "1234", "0", "0", "0"]],
  }));

  assert.equal(tickers.length, 1);
  assert.equal(tickers[0].t.last, 96250.5);
  assert.equal(tickers[0].ts, now);
  assert.equal(candles.length, 1);
  assert.equal(candles[0].c.candle.c, 96250.5);

  sockets[0].close();
  assert.equal(mgr.getState().status, "rest");
  assert.equal(mgr.getState().label, "Mode secours REST");
  assert.equal(timers.length, 1);
  assert.equal(timers[0].ms, 1000);

  timers[0].fn();
  assert.equal(sockets.length, 2);
  sockets[1].triggerOpen();
  assert.equal(mgr.getState().status, "live");

  mgr.handleOnlineChange(false);
  assert.equal(mgr.getState().status, "offline");
  assert.equal(mgr.getState().label, "Hors ligne");

  mgr.handleVisibility(true);
  mgr.handleVisibility(false);
  mgr.destroy();
});

test("OKX WS — Règle de fraîcheur R2 stricte (jamais de faux horodatage)", () => {
  const ts = Date.UTC(2026, 11, 24, 13, 42, 0); // 14:42 Europe/Paris (UTC+1)
  const fresh = wsMod.formatFreshnessStatus({ wsState: "live", hasData: true, failed: false, lastSuccessAt: ts });
  assert.equal(fresh.stale, false);
  assert.equal(fresh.badge, "Flux direct OKX");
  assert.equal(fresh.text, "Actualisé 14:42 (Paris)");

  const staleOffline = wsMod.formatFreshnessStatus({ wsState: "offline", hasData: true, failed: true, lastSuccessAt: ts });
  assert.equal(staleOffline.stale, true);
  assert.equal(staleOffline.badge, "Hors ligne");
  assert.equal(staleOffline.text, "Données non actualisées depuis 14:42 (Paris)");
  assert.equal(staleOffline.lastSuccessAt, ts);

  const noData = wsMod.formatFreshnessStatus({ wsState: "offline", hasData: false, failed: true, lastSuccessAt: null });
  assert.equal(noData.stale, true);
  assert.equal(noData.lastSuccessAt, null);
  assert.equal(noData.text, "Données publiques OKX indisponibles");
});

// ============================================================================
// 3. Web Worker de calcul : parité mathématique exacte + fallback synchrone
// ============================================================================
test("Web Worker : parité mathématique exacte 1:1 avec v190_live_trade (S/R, ATR, O3 corrélation)", () => {
  const candles = makeSyntheticCandles(80, 95000, 14400000);
  const price = candles[candles.length - 1].c;

  const atrRef = liveTradeMod.computeAtr(candles, 14);
  const atrWk = workerMod.computeAtr(candles, 14);
  assert.equal(atrWk, atrRef);

  const srRef = liveTradeMod.computeSupportResistance(candles, price, "4H");
  const srWk = workerMod.computeSupportResistance(candles, price, "4H");
  assert.deepEqual(srWk, srRef);

  // Test O3 : bougie manquante -> rendements sur 2 périodes écartés (N = 39 -> 37)
  const a = makeSyntheticCandles(40, 95000, 14400000);
  const b = makeSyntheticCandles(40, 3200, 14400000);
  const bWithGap = b.filter((_, idx) => idx !== 20);
  const corrFullRef = liveTradeMod.correlationByTime(a, b);
  const corrFullWk = workerMod.correlationByTime(a, b);
  assert.deepEqual(corrFullWk, corrFullRef);
  assert.equal(corrFullWk.n, 39);

  const corrGapRef = liveTradeMod.correlationByTime(a, bWithGap);
  const corrGapWk = workerMod.correlationByTime(a, bWithGap);
  assert.deepEqual(corrGapWk, corrGapRef);
  assert.equal(corrGapWk.n, 37);
});

test("Web Worker : client avec MockWorker (via: worker) et fallback synchrone (via: sync) identiques", async () => {
  const candles = makeSyntheticCandles(60, 95000, 14400000);
  const price = candles[candles.length - 1].c;

  class MockWorker {
    constructor() { this.onmessage = null; this.onerror = null; }
    postMessage(msg) {
      setTimeout(() => {
        const result = workerMod.executeTask(msg.op, msg.payload);
        if (this.onmessage) this.onmessage({ data: { id: msg.id, ok: true, result } });
      }, 5);
    }
    terminate() {}
  }

  const clientWorker = workerMod.createComputeClient({ WorkerCtor: MockWorker });
  const clientSync = workerMod.createComputeClient({ WorkerCtor: null });

  const [rW, rS, stW, stS] = await Promise.all([
    clientWorker.compute("sr", { candles, price, tf: "4H" }),
    clientSync.compute("sr", { candles, price, tf: "4H" }),
    clientWorker.compute("stats", { candles, price }),
    clientSync.compute("stats", { candles, price }),
  ]);

  assert.equal(rW.ok, true);
  assert.equal(rW.via, "worker");
  assert.equal(rS.ok, true);
  assert.equal(rS.via, "sync");
  assert.deepEqual(rW.result, rS.result);
  assert.deepEqual(stW.result, stS.result);
  assert.ok(Number.isFinite(stW.result.atrPct));
  assert.ok(Number.isFinite(stW.result.relVolume20));
  clientWorker.terminate();
  clientSync.terminate();
});

test("Web Worker : matrice de corrélation symétrique et diagonale = 1", () => {
  const btc = makeSyntheticCandles(30, 95000, 14400000);
  const eth = makeSyntheticCandles(30, 3200, 14400000);
  const m = workerMod.computeCorrelationMatrix({ BTC: btc, ETH: eth });
  assert.equal(m.matrix.BTC.BTC.corr, 1);
  assert.equal(m.matrix.ETH.ETH.corr, 1);
  assert.equal(m.matrix.BTC.ETH.corr, m.matrix.ETH.BTC.corr);
});

// ============================================================================
// 4. Service Worker PWA (strictement network-only pour OKX)
// ============================================================================
test("Service Worker sw.js : politique STRICTEMENT network-only pour OKX et API financières", () => {
  const origin = "https://prism.local";
  assert.equal(swMod.classifyRequest("https://www.okx.com/api/v5/market/tickers?instType=SWAP", "GET", origin), "network-only");
  assert.equal(swMod.classifyRequest("https://www.okx.com/api/v5/market/candles?instId=BTC-USDT-SWAP", "GET", origin), "network-only");
  assert.equal(swMod.classifyRequest("wss://ws.okx.com/ws/v5/public", "GET", origin), "network-only");
  assert.equal(swMod.classifyRequest("https://okx.com/api/v5/public/funding-rate", "GET", origin), "network-only");
  assert.equal(swMod.classifyRequest("https://prism.local/api/prices", "GET", origin), "network-only");
  assert.equal(swMod.classifyRequest("https://prism.local/data/macro_snapshot.json", "GET", origin), "network-only");
  assert.equal(swMod.classifyRequest("https://prism.local/index.html", "POST", origin), "network-only");
  assert.equal(swMod.classifyRequest("https://other-host.example/app.js", "GET", origin), "network-only");

  assert.equal(swMod.classifyRequest("https://prism.local/index.html", "GET", origin), "network-first");
  assert.equal(swMod.classifyRequest("https://prism.local/v200_modern.css", "GET", origin), "network-first");
  assert.equal(swMod.classifyRequest("https://prism.local/vendor/lightweight-charts.standalone.production.js", "GET", origin), "network-first");
});

// ============================================================================
// 5. CSS moderne natif 2026 & View Transitions API
// ============================================================================
test("CSS 2026 (v200_modern.css) & View Transitions (v170_ui.js) & câblage index.html", () => {
  const css = rd("v200_modern.css");
  assert.match(css, /@layer\s+prism-tokens/);
  assert.match(css, /oklch\(/);
  assert.match(css, /color-mix\(in oklch/);
  assert.match(css, /@container\s+/);
  assert.match(css, /container-type:\s*inline-size/);
  assert.match(css, /content-visibility:\s*auto/);
  assert.match(css, /::view-transition-old\(root\)/);
  assert.match(css, /prefers-reduced-motion:\s*reduce/);

  const v170 = rd("v170_ui.js");
  assert.match(v170, /document\.startViewTransition/);
  assert.match(v170, /prefers-reduced-motion:\s*reduce/);

  const html = rd("index.html");
  assert.match(html, /v200_modern\.css/);
  assert.match(html, /v200_ws\.js/);
  assert.match(html, /v200_worker\.js/);
});

// ============================================================================
// 6. Conformité Victor globale sur les nouveaux fichiers v2.0
// ============================================================================
test("Conformité Victor v2.0 : 0 github.io, 0 signal, 0 nom d'agent interne, 0 tracking", () => {
  for (const f of ["v200_ws.js", "v200_worker.js", "v200_modern.css", "sw.js"]) {
    const src = rd(f);
    assert.equal(/github\.io/i.test(src), false, "github.io trouvé dans " + f);
    assert.equal(/acheter maintenant|vendre maintenant|signal d'achat|signal de vente/i.test(src), false, "Signal trouvé dans " + f);
    assert.equal(/google-analytics|gtag|mixpanel|segment\.io|sentry\.io/i.test(src), false, "Tracking trouvé dans " + f);
  }
});

// ============================================================================
// 7. Correctifs audit v2.0 v01 : R1, R2, O1, O2, O3, O4
// ============================================================================
const CLIENT_FILES = fs.readdirSync(ROOT)
  .filter((f) => /\.(html|js|css|webmanifest|json)$/.test(f))
  .concat(fs.readdirSync(path.join(ROOT, "vendor")).map((f) => "vendor/" + f))
  .concat(fs.existsSync(path.join(ROOT, "data")) ? fs.readdirSync(path.join(ROOT, "data")).map((f) => "data/" + f) : []);

test("R1 audit v2.0 : 0 nom d'agent interne dans les fichiers client (HTML/JS/CSS/JSON)", () => {
  const names = /\b(Victor|Aur[eè]le|Paul|Camille|Clara|In[eè]s|Marc|Hugo|Mathilde|Astra|Lucas le)\b/i;
  const hits = [];
  for (const f of CLIENT_FILES) {
    const lines = rd(f).split("\n");
    lines.forEach((l, i) => { if (names.test(l)) hits.push(f + ":" + (i + 1)); });
  }
  assert.deepEqual(hits, []);
  assert.match(rd("v200_worker.js"), /\(règle O3\)/);
});

test("R2 audit v2.0 : cache-busting ?v=2.0.0 sur tous les scripts/CSS v2.0 et repli cache SW ignoreSearch", () => {
  const html = rd("index.html");
  // Fichiers v2.0 non modifiés en v2.0.1 : restent en ?v=2.0.0
  for (const f of [
    "vendor/lightweight-charts.standalone.production.js", "v200_ws.js",
  ]) {
    const esc = f.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    assert.match(html, new RegExp('<script src="' + esc + '\\?v=2\\.0\\.0"></script>'), f + " sans ?v=2.0.0");
  }
  // R1 audit v2.0.1 : fichiers modifiés en v2.0.1, ?v=2.0.1 exigé (et plus aucun ?v=2.0.0)
  for (const f of ["v190_home.js", "v200_worker.js"]) {
    const esc = f.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    assert.match(html, new RegExp('<script src="' + esc + '\\?v=2\\.0\\.1"></script>'), f + " sans ?v=2.0.1");
  }
  assert.match(html, /<link rel="stylesheet" href="v200_modern\.css\?v=2\.0\.1">/);
  for (const f of ["app.js", "v190_live_trade.js", "v190_home.js", "v200_worker.js", "v200_modern.css"]) {
    assert.equal(html.includes('"' + f + '?v=2.0.0"'), false, f + " encore chargé en ?v=2.0.0");
  }
  // R2 audit v2.1 : fichiers modifiés en v2.1, ?v=2.1.0 exigé (et plus aucune ancienne version)
  for (const f of ["v130.js", "v170_core.js", "v170_ui.js", "v175_modules.js"]) {
    assert.ok(html.includes('<script src="' + f + '?v=2.1.3"><\/script>'), f + " sans ?v=2.1.3");
  }
  for (const f of ["app.js", "v120.js", "v190_live_trade.js"]) {
    assert.ok(html.includes('<script src="' + f + '?v=2.1.4"><\/script>'), f + " sans ?v=2.1.4");
  }
  assert.equal(html.includes('"v170_ui.js?v=2.0.0"'), false, "v170_ui.js encore chargé en ?v=2.0.0");
  assert.match(html, /<script src="ui_v140\.js\?v=2\.1\.0"><\/script>/, "ui_v140.js sans ?v=2.1.0");
  assert.equal(html.includes('"ui_v140.js?v=1.7.6"'), false, "ui_v140.js encore chargé en ?v=1.7.6");
  // Aucun script local ne doit être chargé sans version
  const scripts = [...html.matchAll(/<script src="([^"?]+)(\?[^"]*)?"><\/script>/g)].filter((m) => !/^https?:/.test(m[1]));
  assert.ok(scripts.length >= 20);
  assert.deepEqual(scripts.filter((m) => !m[2]).map((m) => m[1]), []);
  const sw = rd("sw.js");
  assert.match(sw, /caches\.match\(req, \{ ignoreSearch: true \}\)/);
  assert.equal(/caches\.match\(req\)/.test(sw), false);
});

test("O1 audit v2.0 : badge d'en-tête v2.1 (adapté v2.1, anciennes versions rejetées)", () => {
  assert.match(rd("v170_ui.js"), /v170-ver-pill">v2\.1<\/span>/);
  assert.equal(/v170-ver-pill">v2\.0</.test(rd("v170_ui.js")), false);
  assert.equal(/v170-ver-pill">v1\.9</.test(rd("v170_ui.js")), false);
});

test("O2 audit v2.0 : pastille d'en-tête v1.7 synchronisée avec l'état hors ligne", () => {
  const s = rd("v170_ui.js");
  assert.match(s, /function isFluxOffline\(\)/);
  assert.match(s, /window\.addEventListener\("offline"/);
  assert.match(s, /getState\(\)\.status === "offline"/);
  assert.match(s, /Hors ligne · Données non actualisées depuis /);
  assert.match(s, /const srcCls = \(state\.isFallback \|\| fluxOff\) \? "is-degraded" : "is-live"/);
});

test("O3 audit v2.0 : bougies OHLC S/R rafraîchies toutes les 60 s même en mode wsLive", () => {
  const s = rd("v190_live_trade.js");
  assert.match(s, /const OHLC_REFRESH_WS_LIVE_MS = 60000;/);
  assert.match(s, /if \(Date\.now\(\) - lastOhlcRefreshAt >= OHLC_REFRESH_WS_LIVE_MS\) \{ lastOhlcRefreshAt = Date\.now\(\); refreshData\(true\); \}/);
  assert.equal(/if \(!document\.hidden && !wsLive\) refreshData\(true\);/.test(s), false);
});

test("O4 audit v2.0 : lastSuccessAt mis à jour seulement après validation du ticker/de la bougie WS", () => {
  const sockets = [];
  let now = 1766580000000;
  class MockWS {
    constructor() { this.readyState = 0; sockets.push(this); }
    send() {}
    close() { this.readyState = 3; if (this.onclose) this.onclose(); }
    triggerOpen() { this.readyState = 1; if (this.onopen) this.onopen(); }
    triggerMsg(data) { if (this.onmessage) this.onmessage({ data }); }
  }
  const mgr = wsMod.createWsManager({
    WebSocketCtor: MockWS, now: () => now,
    setTimeout: () => 1, clearTimeout: () => {}, setInterval: () => 2, clearInterval: () => {}, rand: 0,
  });
  const got = [];
  mgr.subscribeTickers(["BTC-USDT-SWAP"], (t) => got.push(t));
  mgr.subscribeCandle("BTC-USDT-SWAP", "15m", (c) => got.push(c));
  sockets[0].triggerOpen();
  assert.equal(mgr.getState().lastSuccessAt, null);

  // Ticker invalide (prix absent / <= 0) : pas de succès
  now += 1000;
  sockets[0].triggerMsg(JSON.stringify({ arg: { channel: "tickers", instId: "BTC-USDT-SWAP" }, data: [{ instId: "BTC-USDT-SWAP", last: "abc" }] }));
  sockets[0].triggerMsg(JSON.stringify({ arg: { channel: "tickers", instId: "BTC-USDT-SWAP" }, data: [{ instId: "BTC-USDT-SWAP", last: "0" }] }));
  // Bougie invalide
  sockets[0].triggerMsg(JSON.stringify({ arg: { channel: "candle15m", instId: "BTC-USDT-SWAP" }, data: [["x", "1", "2"]] }));
  // Canal inconnu
  sockets[0].triggerMsg(JSON.stringify({ arg: { channel: "books5", instId: "BTC-USDT-SWAP" }, data: [{ a: 1 }] }));
  assert.equal(got.length, 0);
  assert.equal(mgr.getState().lastSuccessAt, null);

  now += 1000;
  const tOk = now;
  sockets[0].triggerMsg(JSON.stringify({ arg: { channel: "tickers", instId: "BTC-USDT-SWAP" }, data: [{ instId: "BTC-USDT-SWAP", last: "48500", open24h: "48000", ts: String(now) }] }));
  assert.equal(got.length, 1);
  assert.equal(mgr.getState().lastSuccessAt, tOk);

  now += 1000;
  sockets[0].triggerMsg(JSON.stringify({ arg: { channel: "tickers", instId: "BTC-USDT-SWAP" }, data: [{ instId: "BTC-USDT-SWAP", last: "-5" }] }));
  assert.equal(mgr.getState().lastSuccessAt, tOk, "un ticker invalide ne doit pas avancer lastSuccessAt");

  now += 1000;
  const cOk = now;
  sockets[0].triggerMsg(JSON.stringify({ arg: { channel: "candle15m", instId: "BTC-USDT-SWAP" }, data: [[String(now), "48000", "48600", "47900", "48510", "12", "0", "0", "1"]] }));
  assert.equal(got.length, 2);
  assert.equal(mgr.getState().lastSuccessAt, cOk);
  mgr.destroy();
});
