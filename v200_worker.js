/**
 * PRISM Terminal v2.0 (Tech 2026) — Web Worker de calcul dédié + repli synchrone transparent.
 * Déporte hors du thread principal :
 * - Détection / clustering Supports & Résistances multi-UT (parité exacte v1.9)
 * - ATR et ATR%
 * - Corrélation stricte sur 1 période exacte (règle O3) + matrice de corrélation
 * - Statistiques descriptives (volume relatif vs moyenne 20, régime de volatilité, dispersion)
 * 0 signal, 0 conseil, 0 appel réseau, 0 accès DOM.
 */
(function (root, factory) {
  "use strict";
  const api = factory();
  if (typeof module === "object" && module.exports) {
    module.exports = api;
  } else if (typeof window !== "undefined") {
    root.PrismV200Worker = api;
  } else if (typeof self !== "undefined" && typeof self.postMessage === "function") {
    self.PrismV200Worker = api;
    self.onmessage = function (ev) {
      const msg = ev && ev.data ? ev.data : {};
      const id = msg.id;
      try {
        const result = api.executeTask(msg.op, msg.payload);
        self.postMessage({ id, ok: true, result });
      } catch (err) {
        self.postMessage({ id, ok: false, error: err && err.message ? err.message : String(err) });
      }
    };
  }
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  const VERSION = "2.0.0";
  // v2.0.1 : unités courtes acceptées pour l'étiquette des pivots S/R (1m / 3m / 5m / 10m).
  const TIMEFRAMES = Object.freeze(["1m", "3m", "5m", "10m", "15m", "1H", "4H", "1D"]);
  const PIVOT_K = 3;
  const MERGE_ATR_FRACTION = 0.25;
  const TEST_TOL_ATR_FRACTION = 0.1;
  const MIN_CORR_RETURNS = 10;

  function toNum(v) {
    if (v === null || v === undefined || v === "" || typeof v === "boolean") return null;
    const n = typeof v === "string" ? Number(v.replace(/\s/g, "").replace(",", ".")) : Number(v);
    return Number.isFinite(n) ? n : null;
  }
  function posNum(v) {
    const n = toNum(v);
    return n !== null && n > 0 ? n : null;
  }
  function normalizeTf(tf) {
    return TIMEFRAMES.indexOf(tf) >= 0 ? tf : "4H";
  }

  function cleanCandles(candles) {
    if (!Array.isArray(candles)) return [];
    return candles
      .filter((x) => x && Number.isFinite(x.t) && Number.isFinite(x.h) && Number.isFinite(x.l) && Number.isFinite(x.c) && x.h >= x.l)
      .slice()
      .sort((a, b) => a.t - b.t);
  }

  function computeAtr(candles, period) {
    const c = cleanCandles(candles);
    const p = period || 14;
    if (c.length < p + 1) return null;
    const trs = [];
    for (let i = 1; i < c.length; i++) {
      trs.push(Math.max(c[i].h - c[i].l, Math.abs(c[i].h - c[i - 1].c), Math.abs(c[i].l - c[i - 1].c)));
    }
    let atr = 0;
    for (let i = 0; i < p; i++) atr += trs[i];
    atr /= p;
    for (let i = p; i < trs.length; i++) atr = (atr * (p - 1) + trs[i]) / p;
    return atr > 0 ? atr : null;
  }

  function computeAtrPct(candles, priceInput, period) {
    const c = cleanCandles(candles);
    const atr = computeAtr(c, period || 14);
    const price = posNum(priceInput) || (c.length ? posNum(c[c.length - 1].c) : null);
    if (atr === null || price === null) return null;
    return (atr / price) * 100;
  }

  function findFractalPivots(candles, k) {
    const c = cleanCandles(candles);
    const K = k || PIVOT_K;
    const highs = [];
    const lows = [];
    for (let i = K; i < c.length - K; i++) {
      let isHigh = true;
      let isLow = true;
      for (let j = i - K; j <= i + K; j++) {
        if (j === i) continue;
        if (!(c[i].h > c[j].h)) isHigh = false;
        if (!(c[i].l < c[j].l)) isLow = false;
      }
      if (isHigh) highs.push({ index: i, t: c[i].t, price: c[i].h });
      if (isLow) lows.push({ index: i, t: c[i].t, price: c[i].l });
    }
    return { highs, lows };
  }

  function computeVwap(candles) {
    const c = cleanCandles(candles);
    let pv = 0;
    let vv = 0;
    for (const x of c) {
      pv += ((x.h + x.l + x.c) / 3) * (x.v || 0);
      vv += (x.v || 0);
    }
    return vv > 0 ? pv / vv : null;
  }

  function computeVolumeZone(candles, bins) {
    const c = cleanCandles(candles);
    const B = bins || 24;
    if (c.length < 5) return null;
    let lo = Infinity;
    let hi = -Infinity;
    let tot = 0;
    for (const x of c) {
      lo = Math.min(lo, x.l);
      hi = Math.max(hi, x.h);
      tot += (x.v || 0);
    }
    if (!(hi > lo) || !(tot > 0)) return null;
    const step = (hi - lo) / B;
    const vol = new Array(B).fill(0);
    for (const x of c) {
      const xv = x.v || 0;
      if (!(xv > 0)) continue;
      if (x.h === x.l) {
        vol[Math.min(B - 1, Math.floor((x.l - lo) / step))] += xv;
        continue;
      }
      const a = Math.max(0, Math.floor((x.l - lo) / step));
      const b = Math.min(B - 1, Math.floor((x.h - lo) / step));
      for (let i = a; i <= b; i++) {
        const bl = lo + i * step;
        const bh = bl + step;
        const overlap = Math.max(0, Math.min(x.h, bh) - Math.max(x.l, bl));
        vol[i] += (xv * overlap) / (x.h - x.l);
      }
    }
    let best = 0;
    for (let i = 1; i < B; i++) if (vol[i] > vol[best] + 1e-12) best = i;
    return {
      price: lo + (best + 0.5) * step,
      low: lo + best * step,
      high: lo + (best + 1) * step,
      share: vol[best] / tot,
    };
  }

  function roundStep(price) {
    const p = posNum(price);
    if (p === null) return null;
    const target = p * 0.01;
    const e = Math.floor(Math.log10(target));
    let best = null;
    for (const m of [1, 2, 5, 10]) {
      const s = m * Math.pow(10, e);
      if (best === null || Math.abs(Math.log(s / target)) < Math.abs(Math.log(best / target))) best = s;
    }
    return best;
  }

  function roundLevelsNear(price, span) {
    const p = posNum(price);
    const step = roundStep(p);
    if (p === null || step === null) return [];
    const out = [];
    const kMin = Math.ceil((p - span) / step);
    const kMax = Math.floor((p + span) / step);
    for (let k = kMin; k <= kMax; k++) {
      const lv = k * step;
      if (lv > 0 && Math.abs(lv - p) > 1e-12) out.push(Number(lv.toPrecision(12)));
    }
    return out;
  }

  function countTests(candles, level, tol) {
    const c = cleanCandles(candles);
    let n = 0;
    let inside = false;
    for (const x of c) {
      const hit = x.l <= level + tol && x.h >= level - tol;
      if (hit && !inside) n++;
      inside = hit;
    }
    return n;
  }

  function computeSupportResistance(candlesInput, priceInput, tf, opts) {
    const o = opts || {};
    const tfN = normalizeTf(tf);
    const c = cleanCandles(candlesInput);
    let price = posNum(priceInput);
    if (price === null && c.length) price = c[c.length - 1].c;
    if (price === null) return { ok: false, message: "Donnée indisponible — prix live manquant.", resistances: [], supports: [] };
    if (c.length < 2 * PIVOT_K + 2) return { ok: false, message: "Donnée indisponible — historique de bougies insuffisant.", resistances: [], supports: [], price };
    let atr = computeAtr(c, 14);
    if (atr === null) atr = c.reduce((s, x) => s + (x.h - x.l), 0) / c.length;
    if (!(atr > 0)) return { ok: false, message: "Donnée indisponible — ATR non calculable.", resistances: [], supports: [], price };
    const tfLbl = tfN;
    const raw = [];
    const piv = findFractalPivots(c, PIVOT_K);
    for (const h of piv.highs) raw.push({ price: h.price, source: "Pivot " + tfLbl, kind: "pivot", prio: 1 });
    for (const l of piv.lows) raw.push({ price: l.price, source: "Pivot " + tfLbl, kind: "pivot", prio: 1 });
    const vwap = computeVwap(c);
    if (vwap !== null) raw.push({ price: vwap, source: "VWAP", kind: "vwap", prio: 2 });
    const vz = computeVolumeZone(c, 24);
    if (vz !== null) raw.push({ price: vz.price, source: "Zone volume", kind: "volume", prio: 3 });
    const span = Math.max(atr * 12, price * 0.03);
    for (const r of roundLevelsNear(price, span)) raw.push({ price: r, source: "Seuil rond", kind: "round", prio: 4 });

    const tol = atr * MERGE_ATR_FRACTION;
    raw.sort((a, b) => a.price - b.price || a.prio - b.prio);
    const clusters = [];
    for (const lv of raw) {
      const last = clusters[clusters.length - 1];
      if (last && lv.price - last.anchor <= tol) last.items.push(lv);
      else clusters.push({ anchor: lv.price, items: [lv] });
    }
    const testTol = atr * TEST_TOL_ATR_FRACTION;
    const levels = clusters.map((cl) => {
      const items = cl.items.slice().sort((a, b) => a.prio - b.prio || a.price - b.price);
      const rep = items[0];
      const sources = [];
      for (const it of items) if (sources.indexOf(it.source) < 0) sources.push(it.source);
      const tests = countTests(c, rep.price, testTol);
      const distPct = ((rep.price - price) / price) * 100;
      return {
        price: rep.price,
        sources,
        label: sources.join(" + "),
        tests,
        distPct,
        distAtr: Math.abs(rep.price - price) / atr,
        mergedCount: items.length,
      };
    });
    const resistances = levels.filter((l) => l.price > price).sort((a, b) => a.price - b.price).slice(0, 3);
    const supports = levels.filter((l) => l.price < price).sort((a, b) => b.price - a.price).slice(0, 3);
    return {
      ok: true,
      tf: tfN,
      price,
      atr,
      atrPct: (atr / price) * 100,
      candles: c.length,
      windowFrom: c[0].t,
      windowTo: c[c.length - 1].t,
      pivotHighs: piv.highs.length,
      pivotLows: piv.lows.length,
      vwap,
      volumeZone: vz,
      mergeTolerance: tol,
      levelsCount: levels.length,
      resistances,
      supports,
      priceSource: o.priceSource || null,
    };
  }

  function pearson(x, y) {
    const n = Math.min(x.length, y.length);
    if (n < 3) return null;
    let sx = 0;
    let sy = 0;
    for (let i = 0; i < n; i++) { sx += x[i]; sy += y[i]; }
    const mx = sx / n;
    const my = sy / n;
    let sxy = 0;
    let dx = 0;
    let dy = 0;
    for (let i = 0; i < n; i++) {
      const a = x[i] - mx;
      const b = y[i] - my;
      sxy += a * b;
      dx += a * a;
      dy += b * b;
    }
    if (dx <= 0 || dy <= 0) return null;
    return Math.max(-1, Math.min(1, sxy / Math.sqrt(dx * dy)));
  }

  /** O3 : corrélation stricte sur rendements espacés d'exactement 1 période. */
  function correlationByTime(a, b) {
    const ca = cleanCandles(a);
    const cb = cleanCandles(b);
    const infer = (c) => {
      let p = null;
      for (let i = 1; i < c.length; i++) {
        const d = c[i].t - c[i - 1].t;
        if (d > 0 && (p === null || d < p)) p = d;
      }
      return p;
    };
    const pa = infer(ca);
    const pb = infer(cb);
    const period = pa === null ? pb : (pb === null ? pa : Math.min(pa, pb));
    const rets = (c) => {
      const m = new Map();
      for (let i = 1; i < c.length; i++) {
        if (!(c[i - 1].c > 0)) continue;
        if (period !== null && Math.abs((c[i].t - c[i - 1].t) - period) > period * 1e-6) continue;
        m.set(c[i].t, c[i].c / c[i - 1].c - 1);
      }
      return m;
    };
    const ra = rets(ca);
    const rb = rets(cb);
    const x = [];
    const y = [];
    for (const [t, r] of ra.entries()) {
      if (rb.has(t)) { x.push(r); y.push(rb.get(t)); }
    }
    if (x.length < MIN_CORR_RETURNS) return { corr: null, n: x.length, insufficient: true };
    const c = pearson(x, y);
    return { corr: c, n: x.length, insufficient: c === null };
  }

  /** Matrice de corrélation stricte (O3) pour un dictionnaire { symbol: candles[] }. */
  function computeCorrelationMatrix(seriesMap) {
    const keys = Object.keys(seriesMap || {});
    const matrix = {};
    for (const a of keys) {
      matrix[a] = {};
      for (const b of keys) {
        if (a === b) matrix[a][b] = { corr: 1, n: cleanCandles(seriesMap[a]).length, insufficient: false };
        else if (matrix[b] && matrix[b][a]) matrix[a][b] = matrix[b][a];
        else matrix[a][b] = correlationByTime(seriesMap[a], seriesMap[b]);
      }
    }
    return { keys, matrix };
  }

  /** Indicateurs descriptifs de la chaîne : ATR%, volume relatif vs moyenne 20, régime de volatilité, dispersion. */
  function computeStatsSummary(candlesInput, priceInput) {
    const c = cleanCandles(candlesInput);
    if (!c.length) return { ok: false, atrPct: null, relVolume20: null, volatilityRegime: "Indisponible", dispersionPct: null };
    const price = posNum(priceInput) || c[c.length - 1].c;
    const atr = computeAtr(c, 14);
    const atrPct = atr !== null && price > 0 ? (atr / price) * 100 : null;
    const tail20 = c.slice(-20);
    const avgVol20 = tail20.reduce((s, x) => s + (x.v || 0), 0) / tail20.length;
    const lastVol = c[c.length - 1].v || 0;
    const relVolume20 = avgVol20 > 0 ? lastVol / avgVol20 : null;
    const rets = [];
    for (let i = Math.max(1, c.length - 20); i < c.length; i++) {
      if (c[i - 1].c > 0) rets.push((c[i].c / c[i - 1].c - 1) * 100);
    }
    let dispersionPct = null;
    if (rets.length >= 2) {
      const mean = rets.reduce((s, x) => s + x, 0) / rets.length;
      const variance = rets.reduce((s, x) => s + Math.pow(x - mean, 2), 0) / rets.length;
      dispersionPct = Math.sqrt(variance);
    }
    let volatilityRegime = "Indisponible";
    if (atrPct !== null) {
      volatilityRegime = atrPct < 0.8 ? "Calme" : atrPct < 2.0 ? "Modéré" : "Élevé";
    }
    return { ok: true, atr, atrPct, relVolume20, volatilityRegime, dispersionPct };
  }

  function executeTask(op, payload) {
    const p = payload || {};
    if (op === "sr") return computeSupportResistance(p.candles, p.price, p.tf, p.opts);
    if (op === "atr") return computeAtr(p.candles, p.period);
    if (op === "atrPct") return computeAtrPct(p.candles, p.price, p.period);
    if (op === "corr") return correlationByTime(p.a, p.b);
    if (op === "corrMatrix") return computeCorrelationMatrix(p.seriesMap);
    if (op === "stats") return computeStatsSummary(p.candles, p.price);
    throw new Error("Opération worker inconnue : " + String(op));
  }

  /**
   * Client asynchrone avec Web Worker dédié et repli synchrone transparent (parité mathématique exacte).
   */
  function createComputeClient(options) {
    const cfg = options || {};
    const WorkerCtor = cfg.WorkerCtor !== undefined ? cfg.WorkerCtor : (typeof Worker !== "undefined" ? Worker : null);
    const scriptUrl = cfg.scriptUrl || "./v200_worker.js";
    const timeoutMs = Number(cfg.timeoutMs) || 5000;

    let worker = null;
    let workerFailed = false;
    let seq = 0;
    const pending = new Map();

    function ensureWorker() {
      if (worker || workerFailed || !WorkerCtor) return worker;
      try {
        worker = new WorkerCtor(scriptUrl);
        worker.onmessage = (ev) => {
          const d = ev && ev.data ? ev.data : {};
          const entry = pending.get(d.id);
          if (!entry) return;
          pending.delete(d.id);
          if (entry.timer) clearTimeout(entry.timer);
          if (d.ok) entry.resolve({ ok: true, result: d.result, via: "worker" });
          else entry.resolve({ ok: false, error: d.error || "Worker error", via: "worker" });
        };
        worker.onerror = () => {
          workerFailed = true;
          try { worker.terminate(); } catch (_) {}
          worker = null;
          for (const [id, entry] of pending.entries()) {
            pending.delete(id);
            if (entry.timer) clearTimeout(entry.timer);
            try {
              const res = executeTask(entry.op, entry.payload);
              entry.resolve({ ok: true, result: res, via: "sync" });
            } catch (e) {
              entry.resolve({ ok: false, error: e.message || String(e), via: "sync" });
            }
          }
        };
      } catch (_) {
        workerFailed = true;
        worker = null;
      }
      return worker;
    }

    function compute(op, payload) {
      const w = ensureWorker();
      if (!w) {
        try {
          return Promise.resolve({ ok: true, result: executeTask(op, payload), via: "sync" });
        } catch (err) {
          return Promise.resolve({ ok: false, error: err && err.message ? err.message : String(err), via: "sync" });
        }
      }
      const id = ++seq;
      return new Promise((resolve) => {
        const timer = setTimeout(() => {
          if (!pending.has(id)) return;
          pending.delete(id);
          try {
            resolve({ ok: true, result: executeTask(op, payload), via: "sync" });
          } catch (err) {
            resolve({ ok: false, error: err && err.message ? err.message : String(err), via: "sync" });
          }
        }, timeoutMs);
        pending.set(id, { resolve, timer, op, payload });
        try {
          w.postMessage({ id, op, payload });
        } catch (_) {
          pending.delete(id);
          clearTimeout(timer);
          workerFailed = true;
          try {
            resolve({ ok: true, result: executeTask(op, payload), via: "sync" });
          } catch (err) {
            resolve({ ok: false, error: err && err.message ? err.message : String(err), via: "sync" });
          }
        }
      });
    }

    function terminate() {
      if (worker) {
        try { worker.terminate(); } catch (_) {}
        worker = null;
      }
      pending.clear();
    }

    return { compute, terminate, isUsingWorker: () => !!worker && !workerFailed };
  }

  let sharedClient = null;
  function getSharedClient() {
    if (!sharedClient) sharedClient = createComputeClient();
    return sharedClient;
  }

  return {
    VERSION,
    computeAtr,
    computeAtrPct,
    computeSupportResistance,
    correlationByTime,
    computeCorrelationMatrix,
    computeStatsSummary,
    executeTask,
    createComputeClient,
    getSharedClient,
  };
});
