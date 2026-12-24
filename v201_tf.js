/**
 * PRISM Terminal v2.0.1 — Unités de temps courtes du graphique des trades : 1m, 3m, 5m (natif OKX)
 * et 10m (agrégation exacte de 2 bougies 5m OKX, tranches alignées sur 10 minutes UTC).
 * Module pur (aucune requête réseau, aucun DOM) partagé par app.js, v190_home.js et v190_live_trade.js.
 * 0 signal, 0 conseil, 0 clé API.
 */
(function (root, factory) {
  "use strict";
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.PrismV201Tf = factory();
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  const VERSION = "2.0.1";
  /** Unités du graphique principal (ordre chronologique). */
  const MAIN_TIMEFRAMES = Object.freeze(["1m", "3m", "5m", "10m", "15m", "1H", "4H", "1D"]);
  /** Unités des vues Vue d'ensemble / Trade en Direct (ordre chronologique). */
  const VIEW_TIMEFRAMES = Object.freeze(["1m", "3m", "5m", "10m", "15m", "1H", "4H", "1D"]);
  /** Unité OKX réellement demandée (REST bar= / canal WS candle…) pour une unité affichée. */
  const SOURCE_BAR = Object.freeze({ "1m": "1m", "3m": "3m", "5m": "5m", "10m": "5m", "15m": "15m", "30m": "30m", "1H": "1H", "4H": "4H", "1D": "1D", "1W": "1W" });
  const TF_MS = Object.freeze({ "1m": 60000, "3m": 180000, "5m": 300000, "10m": 600000, "15m": 900000, "30m": 1800000, "1H": 3600000, "4H": 14400000, "1D": 86400000 });
  const TEN_MIN_MS = 600000;
  const FIVE_MIN_MS = 300000;
  const AGG_NOTE = "(2×5m)";
  const MAIN_TF_PREF_KEY = "prism_v201_main_tf";

  function isAggregated(tf) { return tf === "10m"; }
  function sourceBar(tf) { return SOURCE_BAR[tf] || tf; }
  function isKnownMainTf(tf) { return MAIN_TIMEFRAMES.indexOf(tf) >= 0; }

  function num(v) {
    if (v === null || v === undefined || v === "" || typeof v === "boolean") return null;
    const n = Number(v);
    return Number.isFinite(n) ? n : null;
  }

  /**
   * Normalise une bougie source au format court { t(ms), o, h, l, c, v, confirm? }.
   * Accepte le format app.js { time(s), open, high, low, close, volume, confirm } et le format { t, o, h, l, c, v }.
   */
  function normalizeSource(c, timeUnit) {
    if (!c || typeof c !== "object") return null;
    let t, o, h, l, cl, v;
    if (c.time !== undefined && c.open !== undefined) {
      t = num(c.time); o = num(c.open); h = num(c.high); l = num(c.low); cl = num(c.close); v = num(c.volume);
      if (t !== null && timeUnit !== "ms") t = t * 1000;
    } else {
      t = num(c.t); o = num(c.o); h = num(c.h); l = num(c.l); cl = num(c.c); v = num(c.v);
      if (t !== null && timeUnit === "s") t = t * 1000;
    }
    if (t === null || o === null || h === null || l === null || cl === null) return null;
    if (!(o > 0 && h > 0 && l > 0 && cl > 0) || h < l) return null;
    let confirm;
    if (c.confirm !== undefined) confirm = (c.confirm === true || String(c.confirm) === "1") ? 1 : 0;
    return { t: Math.round(t), o, h, l, c: cl, v: v !== null && v >= 0 ? v : 0, confirm };
  }

  function bucketOf(tsMs) { return Math.floor(tsMs / TEN_MIN_MS) * TEN_MIN_MS; }

  /**
   * Agrège des bougies 5m en bougies 10m alignées UTC.
   * opts.format : "short" ({t ms,o,h,l,c,v}) | "app" ({time s,open,high,low,close,volume})
   * opts.timeUnit : unité des horodatages source si ambigu ("s" pour app.js, défaut "ms" pour format court)
   * Retour : tableau trié strictement croissant, sans doublon, sans NaN.
   * Chaque bougie porte agg: { parts, partial, missingFirst } (métadonnée descriptive).
   */
  function aggregate10m(candles5m, opts) {
    const o = opts || {};
    const fmt = o.format === "app" ? "app" : "short";
    const byT = new Map();
    for (const raw of (Array.isArray(candles5m) ? candles5m : [])) {
      const c = normalizeSource(raw, o.timeUnit || (fmt === "app" ? "s" : "ms"));
      if (!c) continue;
      byT.set(c.t, c); // dédoublonnage : dernière valeur reçue pour un même horodatage 5m
    }
    const src = Array.from(byT.values()).sort((a, b) => a.t - b.t);
    const buckets = new Map();
    for (const c of src) {
      const b = bucketOf(c.t);
      if (!buckets.has(b)) buckets.set(b, []);
      buckets.get(b).push(c);
    }
    const out = [];
    for (const b of Array.from(buckets.keys()).sort((x, y) => x - y)) {
      const parts = buckets.get(b);
      const first = parts[0];
      const last = parts[parts.length - 1];
      let hi = -Infinity, lo = Infinity, vol = 0;
      for (const p of parts) { if (p.h > hi) hi = p.h; if (p.l < lo) lo = p.l; vol += p.v; }
      const hasFirst = first.t === b;
      const hasSecond = parts.some((p) => p.t === b + FIVE_MIN_MS);
      const secondConfirmed = parts.some((p) => p.t === b + FIVE_MIN_MS && p.confirm === 1);
      const partial = !(hasFirst && hasSecond && (secondConfirmed || last.confirm === undefined));
      const candle = {
        t: b, o: first.o, h: hi, l: lo, c: last.c, v: Math.round(vol * 1e8) / 1e8,
        agg: { parts: parts.length, partial, missingFirst: !hasFirst },
      };
      if (last.confirm !== undefined) candle.confirm = partial ? 0 : 1;
      if (![candle.o, candle.h, candle.l, candle.c, candle.v].every(Number.isFinite)) continue;
      if (fmt === "app") {
        const a = { time: Math.floor(b / 1000), open: candle.o, high: candle.h, low: candle.l, close: candle.c, volume: candle.v, agg: candle.agg };
        if (candle.confirm !== undefined) a.confirm = String(candle.confirm);
        out.push(a);
      } else {
        out.push(candle);
      }
    }
    return out;
  }

  /**
   * Fusionne une mise à jour 5m (REST ou WS) dans un historique 5m existant, sans doublon, tri croissant.
   * candle : format court {t,o,h,l,c,v} ; existing : même format.
   */
  function upsertSource(existing, candle, maxLen) {
    const c = normalizeSource(candle, "ms");
    const arr = (Array.isArray(existing) ? existing : []).slice();
    if (!c) return arr;
    let idx = arr.length;
    while (idx > 0 && Number(arr[idx - 1].t) > c.t) idx--;
    if (idx > 0 && Number(arr[idx - 1].t) === c.t) arr[idx - 1] = Object.assign({}, arr[idx - 1], c);
    else arr.splice(idx, 0, c);
    if (maxLen && arr.length > maxLen) arr.splice(0, arr.length - maxLen);
    return arr;
  }

  /** Vérifie tri strictement croissant + absence de NaN (utilitaire de contrôle). */
  function isStrictlySortedClean(list, fmt) {
    const key = fmt === "app" ? "time" : "t";
    const vals = fmt === "app" ? ["open", "high", "low", "close", "volume"] : ["o", "h", "l", "c", "v"];
    for (let i = 0; i < list.length; i++) {
      const c = list[i];
      if (!Number.isFinite(c[key])) return false;
      for (const k of vals) if (!Number.isFinite(c[k])) return false;
      if (i > 0 && !(c[key] > list[i - 1][key])) return false;
    }
    return true;
  }

  function readMainTfPref(storage) {
    try {
      const v = storage && storage.getItem(MAIN_TF_PREF_KEY);
      return isKnownMainTf(v) ? v : null;
    } catch (_) { return null; }
  }
  function writeMainTfPref(storage, tf) {
    try { if (storage && isKnownMainTf(tf)) storage.setItem(MAIN_TF_PREF_KEY, tf); } catch (_) {}
  }

  return {
    VERSION, MAIN_TIMEFRAMES, VIEW_TIMEFRAMES, SOURCE_BAR, TF_MS, AGG_NOTE, MAIN_TF_PREF_KEY,
    isAggregated, sourceBar, isKnownMainTf, bucketOf, aggregate10m, upsertSource, isStrictlySortedClean,
    readMainTfPref, writeMainTfPref,
  };
});
