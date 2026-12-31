/**
 * PRISM Terminal v1.9 (aperçu local) — Module « Trade en Direct ».
 * Constat factuel pur en temps réel : prochains supports / résistances (pivots fractals, VWAP,
 * zone de fort volume, seuils ronds) sur bougies publiques OKX, thermomètre de position
 * (frais 0,12 % A/R inclus), cadre de risque PRISM (1 % / trade · 3 % cumulé · levier effectif ≤ 1×)
 * et contexte de marché descriptif.
 * 0 signal d'achat/vente, 0 conseil, 0 ordre, 0 clé API côté navigateur.
 * Lecture seule de prism_v03_positions / prism_v02_journal / prism_v02_macro (schéma inchangé).
 * Stockage propre v1.9 : clés prism_v190_* uniquement.
 */
(function (root, factory) {
  "use strict";
  if (typeof module === "object" && module.exports) {
    module.exports = factory();
  } else {
    root.PrismV190LiveTrade = factory();
  }
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  const VERSION = "1.9.0";
  const FEE_RT_RATE = 0.0012; // frais 0,12 % A/R estimés
  const PRISM_RISK_PER_TRADE = 0.01;
  const PRISM_RISK_CUMUL = 0.03;
  const FRAME_NOTE = "Cadre PRISM : 1 % / trade · 3 % cumulé · levier effectif ≤ 1×";
  const PREFS_KEY = "prism_v190_prefs";
  const POS_KEY = "prism_v03_positions";
  const JOURNAL_KEY = "prism_v02_journal"; // O1 : clé réelle du Journal PRISM (app.js)
  const MACRO_KEY = "prism_v02_macro";
  // v2.0.1 : unités courtes 1m / 3m / 5m (natif OKX) et 10m (2×5m agrégé), ordre chronologique.
  const TIMEFRAMES = Object.freeze(["1m", "3m", "5m", "10m", "15m", "1H", "4H", "1D"]);
  const TF_LABELS = Object.freeze({ "1m": "1 min", "3m": "3 min", "5m": "5 min", "10m": "10 min (2×5m)", "15m": "15 min", "1H": "1 h", "4H": "4 h", "1D": "1 jour" });
  const TF_MS = Object.freeze({ "1m": 60000, "3m": 180000, "5m": 300000, "10m": 600000, "15m": 900000, "1H": 3600000, "4H": 14400000, "1D": 86400000 });
  const TF201 = () => (typeof globalThis !== "undefined" && globalThis.PrismV201Tf) ? globalThis.PrismV201Tf : null;
  const ASSETS = Object.freeze([
    { instId: "BTC-USDT-SWAP", symbol: "BTC" },
    { instId: "ETH-USDT-SWAP", symbol: "ETH" },
    { instId: "SOL-USDT-SWAP", symbol: "SOL" },
    { instId: "XRP-USDT-SWAP", symbol: "XRP" },
    { instId: "ENA-USDT-SWAP", symbol: "ENA" },
    { instId: "AVAX-USDT-SWAP", symbol: "AVAX" },
    { instId: "XLM-USDT-SWAP", symbol: "XLM" },
    { instId: "HBAR-USDT-SWAP", symbol: "HBAR" },
    { instId: "BNB-USDT-SWAP", symbol: "BNB" },
    { instId: "DOGE-USDT-SWAP", symbol: "DOGE" },
    { instId: "ADA-USDT-SWAP", symbol: "ADA" },
    { instId: "LINK-USDT-SWAP", symbol: "LINK" },
  ]);
  const PIVOT_K = 3; // fractale : 3 bougies de chaque côté
  const MERGE_ATR_FRACTION = 0.25; // déduplication : niveaux à moins de 0,25 × ATR
  const TEST_TOL_ATR_FRACTION = 0.1; // un « test » = mèche à moins de 0,10 × ATR du niveau
  const MIN_CORR_RETURNS = 10;
  const HIGH_CORR = 0.7;
  const SIM_LABEL = "Simulation pédagogique";
  const STOP_INVALID_LABEL = "Stop invalide (mauvais côté)";
  const COST_NOTE = "Écart net frais 0,12 % A/R estimés inclus ; glissement, funding et gaps non inclus (la perte réelle peut dépasser l'estimation).";
  const MANDATORY_NOTICES = Object.freeze([
    "Le trading de crypto-actifs comporte un risque de perte pouvant aller jusqu’à la totalité du capital.",
    "Ce contenu est informatif et éducatif. Il ne constitue pas un conseil en investissement.",
    "PRISM Trading n’est ni affilié, ni sponsorisé, ni approuvé par OKX. OKX est cité uniquement comme source des données.",
    "0 VIP • 0 lien affilié • 0 signal",
  ]);

  // ------------------------------------------------------------------ Utils
  function esc(s) {
    return String(s === undefined || s === null ? "" : s)
      .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
  }
  function toNum(v) {
    if (v === null || v === undefined || v === "" || typeof v === "boolean") return null;
    if (typeof v === "string") v = v.replace(/\s/g, "").replace(",", ".");
    const n = Number(v);
    return Number.isFinite(n) ? n : null;
  }
  function posNum(v) { const n = toNum(v); return n !== null && n > 0 ? n : null; }
  function normalizeSide(s) { return String(s || "LONG").trim().toUpperCase() === "SHORT" ? "SHORT" : "LONG"; }
  function normalizeTf(tf) { return TIMEFRAMES.indexOf(tf) >= 0 ? tf : "4H"; }
  function symbolOf(instId) { return String(instId || "").split("-")[0] || String(instId || ""); }
  function isKnownAsset(instId) { return ASSETS.some((a) => a.instId === instId); }

  /** Bougies OKX brutes → [{t,o,h,l,c,v}] triées, bougie en cours (confirm = 0) exclue. */
  function parseOkxCandles(rows, includeOpen) {
    if (!Array.isArray(rows)) return [];
    const out = [];
    for (const r of rows) {
      if (!Array.isArray(r) || r.length < 6) continue;
      if (!includeOpen && r[8] !== undefined && String(r[8]) !== "1") continue;
      const t = toNum(r[0]), o = toNum(r[1]), h = toNum(r[2]), l = toNum(r[3]), c = toNum(r[4]), v = toNum(r[5]);
      if (t === null || o === null || h === null || l === null || c === null) continue;
      if (!(o > 0 && h > 0 && l > 0 && c > 0) || h < l) continue;
      out.push({ t, o, h, l, c, v: v !== null && v >= 0 ? v : 0 });
    }
    out.sort((a, b) => a.t - b.t);
    return out;
  }
  function cleanCandles(candles) {
    return (Array.isArray(candles) ? candles : []).filter((c) => c && typeof c === "object" &&
      [c.t, c.o, c.h, c.l, c.c].every((x) => typeof x === "number" && Number.isFinite(x)) && c.h >= c.l && c.l > 0)
      .map((c) => ({ t: c.t, o: c.o, h: c.h, l: c.l, c: c.c, v: typeof c.v === "number" && Number.isFinite(c.v) && c.v > 0 ? c.v : 0 }))
      .sort((a, b) => a.t - b.t);
  }

  // ------------------------------------------------------------------ Stockage isolé prism_v190_*
  function readPrefs(store) {
    if (!store) return {};
    try { const p = JSON.parse(store.getItem(PREFS_KEY) || "{}"); return p && typeof p === "object" && !Array.isArray(p) ? p : {}; } catch (_) { return {}; }
  }
  function writePrefs(store, prefs) {
    if (!store || PREFS_KEY.indexOf("prism_v190_") !== 0) return false;
    try { store.setItem(PREFS_KEY, JSON.stringify(prefs && typeof prefs === "object" ? prefs : {})); return true; } catch (_) { return false; }
  }

  // ================================================================== 1. Positions (lecture seule)
  /** Normalise une position du Journal (prism_v03_positions) sans modifier le schéma. */
  function normalizeJournalPosition(instId, raw) {
    if (!raw || typeof raw !== "object" || raw.isDemo) return null;
    const id = String(instId || raw.instId || "").trim().toUpperCase();
    const entry = posNum(raw.entry);
    if (!/^[A-Z0-9_\-]{3,40}$/.test(id) || entry === null) return null;
    const margin = posNum(raw.margin);
    const levRaw = toNum(raw.leverage !== undefined ? raw.leverage : raw.lev);
    const leverage = levRaw !== null && levRaw > 0 ? levRaw : 1;
    const explicit = posNum(raw.sizeUsdc !== undefined ? raw.sizeUsdc : raw.size_usdc);
    const sizeUsdc = explicit !== null ? explicit : (margin !== null ? margin * leverage : null);
    return {
      key: "pos:" + id, instId: id, symbol: symbolOf(id), side: normalizeSide(raw.side), entry,
      stop: posNum(raw.stop), tp: posNum(raw.tp), sizeUsdc, leverage, source: "journal", label: "Position du Journal",
    };
  }
  /**
   * positionsMap : objet prism_v03_positions ; journalList : tableau prism_v02_journal.
   * Les entrées du journal marquées « ouvert » qui portent un prix d'entrée numérique sont ajoutées
   * si aucune position du même actif n'existe déjà.
   */
  function readOpenPositions(positionsMap, journalList) {
    const out = [];
    const seen = new Set();
    if (positionsMap && typeof positionsMap === "object" && !Array.isArray(positionsMap)) {
      for (const [k, v] of Object.entries(positionsMap)) {
        const p = normalizeJournalPosition(k, v);
        if (p) { out.push(p); seen.add(p.instId); }
      }
    }
    if (Array.isArray(journalList)) {
      for (const e of journalList) {
        if (!e || typeof e !== "object" || e.isDemo) continue;
        const st = String(e.status || "ouvert").trim().toLowerCase();
        if (st === "cloture" || st === "clôturé" || st === "closed") continue;
        const id = String(e.instId || "").trim().toUpperCase();
        const entry = posNum(e.entry !== undefined ? e.entry : e.entryPrice);
        if (!id || entry === null || seen.has(id)) continue;
        const p = normalizeJournalPosition(id, Object.assign({}, e, { entry }));
        if (p) { p.key = "jr:" + String(e.id || id); p.source = "journal-entry"; out.push(p); seen.add(id); }
      }
    }
    return out;
  }
  /** Position de simulation pédagogique saisie à la volée. */
  function buildSimulation(sim) {
    const s = sim || {};
    const id = isKnownAsset(s.instId) ? s.instId : "BTC-USDT-SWAP";
    return {
      key: "sim", instId: id, symbol: symbolOf(id), side: normalizeSide(s.side),
      entry: posNum(s.entry), stop: posNum(s.stop), tp: posNum(s.tp), sizeUsdc: posNum(s.sizeUsdc),
      leverage: 1, source: "simulation", label: SIM_LABEL,
    };
  }

  // ================================================================== 2. Supports / Résistances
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

  /** Pivots fractals déterministes : haut (bas) strictement supérieur (inférieur) aux K bougies de chaque côté. */
  function findFractalPivots(candles, k) {
    const c = cleanCandles(candles);
    const K = k || PIVOT_K;
    const highs = [], lows = [];
    for (let i = K; i < c.length - K; i++) {
      let isHigh = true, isLow = true;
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
    let pv = 0, vv = 0;
    for (const x of c) { pv += ((x.h + x.l + x.c) / 3) * x.v; vv += x.v; }
    return vv > 0 ? pv / vv : null;
  }

  /** Zone de fort volume : prix central du casier le plus chargé (profil de volume, 24 casiers, volume réparti sur [l, h]). */
  function computeVolumeZone(candles, bins) {
    const c = cleanCandles(candles);
    const B = bins || 24;
    if (c.length < 5) return null;
    let lo = Infinity, hi = -Infinity, tot = 0;
    for (const x of c) { lo = Math.min(lo, x.l); hi = Math.max(hi, x.h); tot += x.v; }
    if (!(hi > lo) || !(tot > 0)) return null;
    const step = (hi - lo) / B;
    const vol = new Array(B).fill(0);
    for (const x of c) {
      if (!(x.v > 0)) continue;
      if (x.h === x.l) { vol[Math.min(B - 1, Math.floor((x.l - lo) / step))] += x.v; continue; }
      const a = Math.max(0, Math.floor((x.l - lo) / step)), b = Math.min(B - 1, Math.floor((x.h - lo) / step));
      for (let i = a; i <= b; i++) {
        const bl = lo + i * step, bh = bl + step;
        const overlap = Math.max(0, Math.min(x.h, bh) - Math.max(x.l, bl));
        vol[i] += x.v * overlap / (x.h - x.l);
      }
    }
    let best = 0;
    for (let i = 1; i < B; i++) if (vol[i] > vol[best] + 1e-12) best = i;
    return { price: lo + (best + 0.5) * step, low: lo + best * step, high: lo + (best + 1) * step, share: vol[best] / tot };
  }

  /** Pas des seuils ronds : 1-2-5 × 10^k le plus proche de 1 % du prix. */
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
    const kMin = Math.ceil((p - span) / step), kMax = Math.floor((p + span) / step);
    for (let k = kMin; k <= kMax; k++) { const lv = k * step; if (lv > 0 && Math.abs(lv - p) > 1e-12) out.push(Number(lv.toPrecision(12))); }
    return out;
  }

  /** Nombre de tests : épisodes distincts où une mèche approche le niveau à ± tolérance. */
  function countTests(candles, level, tol) {
    const c = cleanCandles(candles);
    let n = 0, inside = false;
    for (const x of c) {
      const hit = x.l <= level + tol && x.h >= level - tol;
      if (hit && !inside) n++;
      inside = hit;
    }
    return n;
  }

  /**
   * Calcule les 3 prochaines résistances et 3 prochains supports.
   * candles : bougies clôturées de l'unité choisie ; price : prix live ; tf : unité.
   */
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
      const distPct = (rep.price - price) / price * 100;
      return {
        price: rep.price, sources, label: sources.join(" + "), tests,
        distPct, distAtr: Math.abs(rep.price - price) / atr, mergedCount: items.length,
      };
    });
    const resistances = levels.filter((l) => l.price > price).sort((a, b) => a.price - b.price).slice(0, 3);
    const supports = levels.filter((l) => l.price < price).sort((a, b) => b.price - a.price).slice(0, 3);
    return {
      ok: true, tf: tfN, price, atr, atrPct: atr / price * 100, candles: c.length,
      windowFrom: c[0].t, windowTo: c[c.length - 1].t,
      pivotHighs: piv.highs.length, pivotLows: piv.lows.length, vwap, volumeZone: vz,
      mergeTolerance: tol, levelsCount: levels.length, resistances, supports,
      priceSource: o.priceSource || null,
    };
  }

  // ================================================================== 3. Thermomètre de position
  /**
   * Écart entrée → prix live, frais 0,12 % A/R inclus, distances au stop et à l'objectif,
   * risque estimé au stop selon vos hypothèses, levier effectif.
   */
  function computePositionThermometer(pos, priceInput, atrAbs, capitalInput) {
    const p = pos || {};
    const price = posNum(priceInput);
    const entry = posNum(p.entry);
    const side = normalizeSide(p.side);
    const dir = side === "SHORT" ? -1 : 1;
    const missing = [];
    if (entry === null) missing.push("prix d'entrée");
    if (price === null) missing.push("prix live");
    if (missing.length) return { ok: false, missing, message: "Donnée indisponible — " + missing.join(", ") + " manquant" + (missing.length > 1 ? "s" : "") + "." };
    const size = posNum(p.sizeUsdc);
    const capital = posNum(capitalInput);
    const atr = posNum(atrAbs);
    const grossPct = dir * (price - entry) / entry * 100;
    const netPct = grossPct - FEE_RT_RATE * 100;
    const grossUsdc = size !== null ? size * grossPct / 100 : null;
    const feesUsdc = size !== null ? size * FEE_RT_RATE : null;
    const netUsdc = size !== null ? grossUsdc - feesUsdc : null;

    const stop = posNum(p.stop);
    let stopInfo = { hasStop: false };
    if (stop !== null) {
      const stopOnCorrectSide = dir === 1 ? stop < entry : stop > entry;
      const distFromPricePct = dir * (price - stop) / price * 100; // > 0 : stop pas encore atteint
      const stopDistEntryPct = Math.abs(entry - stop) / entry * 100;
      const riskUsdc = size !== null && stopOnCorrectSide ? size * (stopDistEntryPct / 100 + FEE_RT_RATE) : null;
      stopInfo = {
        hasStop: true, stop, stopOnCorrectSide,
        crossed: distFromPricePct <= 0,
        distFromPricePct, distFromPriceAbs: Math.abs(price - stop),
        distFromPriceAtr: atr !== null ? Math.abs(price - stop) / atr : null,
        stopDistEntryPct,
        riskUsdc,
        riskPctOfCapital: riskUsdc !== null && capital !== null ? riskUsdc / capital * 100 : null,
        riskAbovePerTrade: riskUsdc !== null && capital !== null ? riskUsdc > capital * PRISM_RISK_PER_TRADE : null,
      };
    }
    const tp = posNum(p.tp);
    let tpInfo = { hasTp: false };
    if (tp !== null) {
      const tpOnCorrectSide = dir === 1 ? tp > entry : tp < entry;
      const tpDistEntry = Math.abs(tp - entry);
      const stopDistEntry = stop !== null ? Math.abs(entry - stop) : null;
      tpInfo = {
        hasTp: true, tp, tpOnCorrectSide,
        distFromPricePct: dir * (tp - price) / price * 100,
        distFromPriceAtr: atr !== null ? Math.abs(tp - price) / atr : null,
        ratioTpStop: stopDistEntry !== null && stopDistEntry > 0 ? tpDistEntry / stopDistEntry : null,
      };
    }
    const effLev = size !== null && capital !== null ? size / capital : null;
    return {
      ok: true, side, entry, price, sizeUsdc: size, capitalUsdc: capital, atr,
      grossPct, netPct, grossUsdc, feesUsdc, netUsdc,
      stop: stopInfo, tp: tpInfo,
      effectiveLeverage: effLev,
      effectiveLeverageAbovePrism: effLev !== null ? effLev > 1 + 1e-12 : null,
      costNote: COST_NOTE,
    };
  }

  /**
   * Cadre de risque PRISM sur l'ensemble des positions ouvertes du Journal (+ simulation si fournie).
   * positions : [{...}] normalisées ; priceByInst : { instId: prix } (prix live, sinon entrée).
   */
  function computeRiskFrame(positions, capitalInput, priceByInst) {
    const capital = posNum(capitalInput);
    const list = Array.isArray(positions) ? positions.filter((p) => p && typeof p === "object") : [];
    const prices = priceByInst || {};
    const rows = list.map((p) => {
      const px = posNum(prices[p.instId]);
      const th = computePositionThermometer(p, px !== null ? px : p.entry, null, capital);
      const size = posNum(p.sizeUsdc);
      return {
        key: p.key, instId: p.instId, symbol: p.symbol || symbolOf(p.instId), side: normalizeSide(p.side), source: p.source,
        sizeUsdc: size,
        hasStop: th.ok ? th.stop.hasStop : false,
        stopInvalid: th.ok && th.stop.hasStop ? !th.stop.stopOnCorrectSide : false,
        riskUsdc: th.ok && th.stop.hasStop ? th.stop.riskUsdc : null,
        riskPctOfCapital: th.ok && th.stop.hasStop ? th.stop.riskPctOfCapital : null,
        effectiveLeverage: size !== null && capital !== null ? size / capital : null,
      };
    });
    const alerts = [];
    let totalRisk = 0, riskKnown = 0, totalSize = 0, sizeKnown = 0, noStop = 0;
    for (const r of rows) {
      if (r.riskUsdc !== null) { totalRisk += r.riskUsdc; riskKnown++; } else noStop++;
      if (r.sizeUsdc !== null) { totalSize += r.sizeUsdc; sizeKnown++; }
    }
    const cumulPct = capital !== null && riskKnown > 0 ? totalRisk / capital * 100 : null;
    const portfolioLev = capital !== null && sizeKnown > 0 ? totalSize / capital : null;
    if (capital === null) alerts.push({ level: "info", text: "Capital (USDC) non renseigné — risque en % du capital, risque cumulé et levier effectif non vérifiables." });
    for (const r of rows) {
      const tag = (r.source === "simulation" ? SIM_LABEL + " " : "") + r.symbol + " " + (r.side === "SHORT" ? "Short" : "Long");
      if (!r.hasStop) alerts.push({ level: "info", text: tag + " : aucun stop enregistré — risque au stop non calculable." });
      else if (r.stopInvalid) alerts.push({ level: "warn", text: tag + " : stop du côté opposé au sens de la position — risque au stop non calculable." });
      else if (r.sizeUsdc === null) alerts.push({ level: "info", text: tag + " : taille (USDC) non renseignée — risque au stop non calculable." });
      if (r.riskPctOfCapital !== null && r.riskAbovePerTrade !== false && r.riskPctOfCapital > 1 + 1e-9) {
        alerts.push({ level: "warn", text: tag + " : risque au stop " + fmtNum(r.riskPctOfCapital, 2) + " % du capital > 1 % / trade (limite PRISM)." });
      }
      if (r.effectiveLeverage !== null && r.effectiveLeverage > 1 + 1e-12) {
        alerts.push({ level: "danger", text: tag + " : levier effectif " + fmtNum(r.effectiveLeverage, 2) + "× > 1× (limite PRISM)." });
      }
    }
    if (cumulPct !== null && cumulPct > 3 + 1e-9) alerts.push({ level: "warn", text: "Risque cumulé au stop " + fmtNum(cumulPct, 2) + " % du capital > 3 % cumulé (limite PRISM)." });
    if (portfolioLev !== null && rows.length > 1 && portfolioLev > 1 + 1e-12) alerts.push({ level: "danger", text: "Levier effectif cumulé (somme des tailles ÷ capital) " + fmtNum(portfolioLev, 2) + "× > 1× (limite PRISM)." });
    const exceeded = alerts.some((a) => a.level !== "info");
    const complete = capital !== null && rows.length > 0 && noStop === 0;
    return {
      capitalUsdc: capital, rows, alerts, exceeded,
      totalRiskUsdc: riskKnown > 0 ? totalRisk : null, cumulativeRiskPct: cumulPct,
      totalSizeUsdc: sizeKnown > 0 ? totalSize : null, portfolioEffectiveLeverage: portfolioLev,
      positionsWithoutStop: noStop,
      inFrame: complete && !exceeded,
      frameNote: FRAME_NOTE,
    };
  }

  /** Points de la barre de positionnement (positions en % de la largeur). */
  function buildPositionBar(th, sr) {
    if (!th || !th.ok) return null;
    const pts = [{ key: "price", label: "Prix live", price: th.price }, { key: "entry", label: "Entrée", price: th.entry }];
    if (th.stop.hasStop) pts.push({ key: "stop", label: "Stop", price: th.stop.stop });
    if (th.tp.hasTp) pts.push({ key: "tp", label: "Objectif", price: th.tp.tp });
    if (sr && sr.ok) {
      sr.supports.forEach((s, i) => pts.push({ key: "s" + (i + 1), label: "S" + (i + 1), price: s.price }));
      sr.resistances.forEach((s, i) => pts.push({ key: "r" + (i + 1), label: "R" + (i + 1), price: s.price }));
    }
    let lo = Math.min.apply(null, pts.map((p) => p.price)), hi = Math.max.apply(null, pts.map((p) => p.price));
    if (!(hi > lo)) { lo = lo * 0.995; hi = hi * 1.005; }
    const pad = (hi - lo) * 0.06;
    lo -= pad; hi += pad;
    const points = pts.map((p) => Object.assign({}, p, { x: Math.max(0, Math.min(100, (p.price - lo) / (hi - lo) * 100)) }));
    // Anti-chevauchement des libellés : deux rangées au-dessus (niveaux) et deux en dessous (stop / entrée / objectif)
    for (const below of [false, true]) {
      const grp = points.filter((p) => (["entry", "stop", "tp"].indexOf(p.key) >= 0) === below).sort((a, b) => a.x - b.x);
      let lastX = [-Infinity, -Infinity];
      for (const p of grp) {
        let row = 0;
        if (p.x - lastX[0] < 9) row = (p.x - lastX[1] < 9) ? (lastX[0] <= lastX[1] ? 0 : 1) : 1;
        p.row = row;
        lastX[row] = p.x;
      }
    }
    return { lo, hi, points };
  }

  // ================================================================== 4. Contexte
  function pearson(x, y) {
    const n = Math.min(x.length, y.length);
    if (n < 3) return null;
    let sx = 0, sy = 0;
    for (let i = 0; i < n; i++) { sx += x[i]; sy += y[i]; }
    const mx = sx / n, my = sy / n;
    let sxy = 0, dx = 0, dy = 0;
    for (let i = 0; i < n; i++) { const a = x[i] - mx, b = y[i] - my; sxy += a * b; dx += a * a; dy += b * b; }
    if (dx <= 0 || dy <= 0) return null;
    return Math.max(-1, Math.min(1, sxy / Math.sqrt(dx * dy)));
  }
  /** Corrélation de Pearson des rendements simples sur bougies de même horodatage. */
  function correlationByTime(a, b) {
    const ca = cleanCandles(a), cb = cleanCandles(b);
    // O3 : période = plus petit écart strictement positif observé sur les deux séries ; seuls les rendements
    // entre deux bougies espacées d'exactement 1 période sont retenus (bougie manquante ⇒ rendement ignoré).
    const infer = (c) => { let p = null; for (let i = 1; i < c.length; i++) { const d = c[i].t - c[i - 1].t; if (d > 0 && (p === null || d < p)) p = d; } return p; };
    const pa = infer(ca), pb = infer(cb);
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
    const ra = rets(ca), rb = rets(cb);
    const x = [], y = [];
    for (const [t, r] of ra.entries()) if (rb.has(t)) { x.push(r); y.push(rb.get(t)); }
    if (x.length < MIN_CORR_RETURNS) return { corr: null, n: x.length, insufficient: true };
    const c = pearson(x, y);
    return { corr: c, n: x.length, insufficient: c === null };
  }

  function parisParts(ms) {
    const f = new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Paris", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", weekday: "short", hour12: false });
    const o = {};
    for (const p of f.formatToParts(new Date(ms))) o[p.type] = p.value;
    return { y: +o.year, m: +o.month, d: +o.day, h: (+o.hour) % 24, mi: +o.minute, wd: o.weekday };
  }
  /** Instant UTC correspondant à une heure murale dans un fuseau. */
  function zonedTimeToUtc(y, m, d, h, mi, tz) {
    let guess = Date.UTC(y, m - 1, d, h, mi);
    for (let i = 0; i < 3; i++) {
      const f = new Intl.DateTimeFormat("en-GB", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false });
      const o = {};
      for (const p of f.formatToParts(new Date(guess))) o[p.type] = p.value;
      const asUtc = Date.UTC(+o.year, +o.month - 1, +o.day, (+o.hour) % 24, +o.minute);
      guess += Date.UTC(y, m - 1, d, h, mi) - asUtc;
    }
    return guess;
  }
  function fmtParis(ms) {
    const p = parisParts(ms);
    const wd = { Mon: "lun.", Tue: "mar.", Wed: "mer.", Thu: "jeu.", Fri: "ven.", Sat: "sam.", Sun: "dim." }[p.wd] || p.wd;
    const z = (n) => String(n).padStart(2, "0");
    return wd + " " + z(p.d) + "/" + z(p.m) + " " + z(p.h) + ":" + z(p.mi);
  }
  /**
   * Fenêtres récurrentes déterministes (horaires fixes, aucun chiffre inventé) dans les 24 h :
   * ouverture US (15:30 New York → heure de Paris), échéance quotidienne des options (08:00 UTC),
   * échéance hebdomadaire du vendredi. + annonces macro saisies manuellement (prism_v02_macro), lecture seule.
   */
  function upcomingWindows(nowMs, macroEvents) {
    const now = Number.isFinite(nowMs) ? nowMs : Date.now();
    const end = now + 86400000;
    const out = [];
    for (let dayOff = -1; dayOff <= 2; dayOff++) {
      const base = new Date(now + dayOff * 86400000);
      const y = base.getUTCFullYear(), m = base.getUTCMonth() + 1, d = base.getUTCDate();
      const nyOpen = zonedTimeToUtc(y, m, d, 9, 30, "America/New_York");
      const wdNy = new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", weekday: "short" }).format(new Date(nyOpen));
      if (nyOpen > now && nyOpen <= end && wdNy !== "Sat" && wdNy !== "Sun") out.push({ ts: nyOpen, label: "Ouverture de la séance actions US (9 h 30 New York)", kind: "us-open" });
      const opt = Date.UTC(y, m - 1, d, 8, 0);
      if (opt > now && opt <= end) {
        const friday = new Date(opt).getUTCDay() === 5;
        out.push({ ts: opt, label: friday ? "Échéance hebdomadaire des options crypto (vendredi 08:00 UTC)" : "Échéance quotidienne des options crypto (08:00 UTC)", kind: friday ? "opt-weekly" : "opt-daily" });
      }
    }
    const manual = [];
    if (Array.isArray(macroEvents)) {
      for (const e of macroEvents) {
        if (!e || typeof e !== "object") continue;
        const ts = toNum(e.ts);
        if (ts !== null && ts >= now - 1800000 && ts <= end) manual.push({ ts, label: String(e.type || "Annonce").slice(0, 60), kind: "macro-manual" });
      }
    }
    out.sort((a, b) => a.ts - b.ts);
    manual.sort((a, b) => a.ts - b.ts);
    return { windows: out.map((w) => Object.assign({}, w, { paris: fmtParis(w.ts) })), manualMacro: manual.map((w) => Object.assign({}, w, { paris: fmtParis(w.ts) })) };
  }

  // ------------------------------------------------------------------ Formatage
  function fmtNum(v, d) {
    if (v === null || v === undefined || !Number.isFinite(Number(v))) return "—";
    const dd = d === undefined ? 2 : d;
    return Number(v).toLocaleString("fr-FR", { minimumFractionDigits: dd, maximumFractionDigits: dd });
  }
  function fmtPx(v) {
    const n = toNum(v);
    if (n === null) return "—";
    const a = Math.abs(n);
    const d = a >= 1000 ? 1 : a >= 100 ? 2 : a >= 1 ? 3 : a >= 0.01 ? 5 : 6;
    return fmtNum(n, d);
  }
  function fmtSignedPct(v, d) {
    const n = toNum(v);
    if (n === null) return "—";
    const dd = d === undefined ? 2 : d;
    if (Math.abs(n) < 0.5 * Math.pow(10, -dd)) return fmtNum(0, dd) + " %";
    return (n > 0 ? "+" : "−") + fmtNum(Math.abs(n), dd) + " %";
  }
  function fmtUsdc(v) { const n = toNum(v); return n === null ? "—" : fmtNum(n, 2) + " USDC"; }
  function fmtSignedUsdc(v) {
    const n = toNum(v);
    if (n === null) return "—";
    if (Math.abs(n) < 0.005) return "0,00 USDC";
    return (n > 0 ? "+" : "−") + fmtNum(Math.abs(n), 2) + " USDC";
  }

  /**
   * R1 — Libellé de la distance au stop. Si le stop est du mauvais côté de l'entrée
   * (Long : stop ≥ entrée ; Short : stop ≤ entrée), on n'affiche jamais de distance : « Stop invalide (mauvais côté) ».
   * prefix : « Stop à » (carte accueil) ou "" (thermomètre, valeur seule).
   */
  function stopDistanceLabel(stopInfo, prefix) {
    const st = stopInfo || {};
    if (!st.hasStop) return "Aucun stop enregistré";
    if (st.stopOnCorrectSide !== true) return STOP_INVALID_LABEL;
    if (st.crossed) return "Stop atteint / franchi";
    const d = toNum(st.distFromPricePct);
    if (d === null) return "—";
    return (prefix ? prefix + " " : "") + fmtNum(d, 2) + " %";
  }

  function fmtHmParis(ms) {
    const n = toNum(ms);
    if (n === null) return "";
    try { return new Intl.DateTimeFormat("fr-FR", { timeZone: "Europe/Paris", hour: "2-digit", minute: "2-digit" }).format(new Date(n)); } catch (_) { return ""; }
  }

  /**
   * R2 — Fraîcheur des données publiques OKX.
   * items : [{ hasData, receivedAt, failed }] — receivedAt = heure de la dernière réception RÉUSSIE de cette donnée.
   * Si au moins un appel a échoué alors qu'une ancienne donnée est conservée ⇒ stale, avec l'horodatage
   * de la plus ancienne donnée conservée non actualisée (« Données non actualisées depuis HH:MM », heure de Paris).
   */
  function freshnessStatus(items) {
    const list = (Array.isArray(items) ? items : []).filter((x) => x && typeof x === "object");
    const kept = list.filter((x) => x.hasData && toNum(x.receivedAt) !== null);
    const stale = kept.filter((x) => x.failed === true);
    if (stale.length) {
      const since = Math.min.apply(null, stale.map((x) => toNum(x.receivedAt)));
      return { stale: true, since, lastSuccessAt: since, text: "Données non actualisées depuis " + fmtHmParis(since) };
    }
    const last = kept.length ? Math.max.apply(null, kept.map((x) => toNum(x.receivedAt))) : null;
    return { stale: false, since: null, lastSuccessAt: last, text: "" };
  }

  const api = {
    VERSION, FEE_RT_RATE, PRISM_RISK_PER_TRADE, PRISM_RISK_CUMUL, FRAME_NOTE, PREFS_KEY, POS_KEY, JOURNAL_KEY, MACRO_KEY,
    TIMEFRAMES, TF_LABELS, TF_MS, ASSETS, PIVOT_K, SIM_LABEL, COST_NOTE, MANDATORY_NOTICES, HIGH_CORR,
    esc, toNum, normalizeSide, normalizeTf, symbolOf,
    parseOkxCandles, cleanCandles, readPrefs, writePrefs,
    normalizeJournalPosition, readOpenPositions, buildSimulation,
    computeAtr, findFractalPivots, computeVwap, computeVolumeZone, roundStep, roundLevelsNear, countTests, computeSupportResistance,
    computePositionThermometer, computeRiskFrame, buildPositionBar,
    pearson, correlationByTime, upcomingWindows, fmtParis,
    STOP_INVALID_LABEL, stopDistanceLabel, fmtHmParis, freshnessStatus,
    fmtNum, fmtPx, fmtSignedPct, fmtUsdc, fmtSignedUsdc,
  };

  // ================================================================== Interface (navigateur uniquement)
  function installUi(api) {
    const S = {
      tf: "4H", selectedKey: null, capital: "",
      sim: { instId: "BTC-USDT-SWAP", side: "LONG", entry: "", stop: "", tp: "", sizeUsdc: "" },
      simOpen: false,
    };
    // R2 : liveAt / candlesAt = heure de dernière réception RÉUSSIE par donnée ; *Fail = dernier appel en échec.
    const data = { candles: {}, live: {}, liveAt: {}, candlesAt: {}, liveFail: {}, candlesFail: {}, lastAttemptAt: null, loading: false, error: null };
    const esc = api.esc;
    function store() { try { return window.localStorage; } catch (_) { return null; } }
    const prefs = api.readPrefs(store());
    if (prefs && typeof prefs === "object") {
      S.tf = api.normalizeTf(prefs.tf);
      if (typeof prefs.capital === "string" || typeof prefs.capital === "number") S.capital = String(prefs.capital);
      if (prefs.sim && typeof prefs.sim === "object") {
        for (const k of ["side", "entry", "stop", "tp", "sizeUsdc"]) if (typeof prefs.sim[k] === "string") S.sim[k] = prefs.sim[k];
        if (api.ASSETS.some((a) => a.instId === prefs.sim.instId)) S.sim.instId = prefs.sim.instId;
      }
      if (typeof prefs.selectedKey === "string") S.selectedKey = prefs.selectedKey;
      S.simOpen = prefs.simOpen === true;
    }
    function savePrefs() { api.writePrefs(store(), { tf: S.tf, capital: S.capital, sim: S.sim, selectedKey: S.selectedKey, simOpen: S.simOpen }); }
    function privacy() { try { return localStorage.getItem("prism_v170_privacy_mode") === "1"; } catch (_) { return false; } }
    function priv(t) { return privacy() ? "••••" : t; }
    function readJsonLs(key, fb) { try { const p = JSON.parse(localStorage.getItem(key) || "null"); return p === null ? fb : p; } catch (_) { return fb; } }

    function journalPositions() {
      return api.readOpenPositions(readJsonLs(api.POS_KEY, {}), readJsonLs(api.JOURNAL_KEY, []));
    }
    function currentSelection() {
      const jp = journalPositions();
      let sel = jp.find((p) => p.key === S.selectedKey) || null;
      if (!sel && S.selectedKey !== "sim" && jp.length && !S.simOpen) sel = jp[0];
      if (!sel) sel = api.buildSimulation(S.sim);
      return { sel, jp };
    }

    // ------------------------------------------------ Données publiques OKX (aucune clé)
    async function fetchJson(url, ms) {
      const ctrl = typeof AbortController !== "undefined" ? new AbortController() : null;
      const t = ctrl ? setTimeout(() => ctrl.abort(), ms || 7000) : null;
      try { const r = await fetch(url, ctrl ? { signal: ctrl.signal } : undefined); if (!r.ok) throw new Error("HTTP " + r.status); return await r.json(); }
      finally { if (t) clearTimeout(t); }
    }
    const BASE = "https://www.okx.com/api/v5/market";
    async function loadCandles(instId, tf) {
      const m = TF201();
      if (tf === "10m" && m) {
        // 10m : 300 bougies 5m -> 150 bougies 10m clôturées (agrégation exacte, tranches 10 min UTC).
        const j5 = await fetchJson(BASE + "/candles?instId=" + encodeURIComponent(instId) + "&bar=5m&limit=300");
        const closed5 = api.parseOkxCandles(j5 && j5.data); // bougie 5m en cours exclue
        const agg = m.aggregate10m(closed5, { format: "short" });
        if (agg.length && agg[agg.length - 1].agg && agg[agg.length - 1].agg.partial) agg.pop();
        return agg;
      }
      const j = await fetchJson(BASE + "/candles?instId=" + encodeURIComponent(instId) + "&bar=" + encodeURIComponent(tf) + "&limit=300");
      return api.parseOkxCandles(j && j.data);
    }
    async function loadLive(instId) {
      const j = await fetchJson(BASE + "/ticker?instId=" + encodeURIComponent(instId));
      const row = j && Array.isArray(j.data) ? j.data[0] : null;
      const px = row ? api.toNum(row.last) : null;
      return px !== null && px > 0 ? { price: px, ts: api.toNum(row.ts) } : null;
    }
    let lastLoadKey = "";
    async function refreshData(force) {
      const { sel, jp } = currentSelection();
      const insts = new Set([sel.instId, "BTC-USDT-SWAP"]);
      jp.forEach((p) => insts.add(p.instId));
      const key = [...insts].sort().join(",") + "|" + S.tf;
      if (data.loading) return;
      if (!force && key === lastLoadKey && data.lastAttemptAt && Date.now() - data.lastAttemptAt < 25000) return;
      data.loading = true;
      const jobs = [];
      const putCandles = (k) => (c) => {
        if (c.length) { data.candles[k] = c; data.candlesAt[k] = Date.now(); data.candlesFail[k] = false; }
        else data.candlesFail[k] = true; // réponse vide : ancienne donnée conservée, horodatage inchangé
      };
      for (const id of insts) {
        jobs.push(loadLive(id).then((v) => { if (v) { data.live[id] = v; data.liveAt[id] = Date.now(); data.liveFail[id] = false; } else data.liveFail[id] = true; })
          .catch(() => { data.liveFail[id] = true; }));
        jobs.push(loadCandles(id, S.tf).then(putCandles(id + "|" + S.tf)).catch(() => { data.candlesFail[id + "|" + S.tf] = true; }));
        if (S.tf !== "4H") jobs.push(loadCandles(id, "4H").then(putCandles(id + "|4H")).catch(() => { data.candlesFail[id + "|4H"] = true; }));
      }
      await Promise.allSettled(jobs);
      data.loading = false;
      data.lastAttemptAt = Date.now();
      lastLoadKey = key;
      data.error = !data.live[sel.instId] && !(data.candles[sel.instId + "|" + S.tf] || []).length ? "Données publiques OKX indisponibles pour le moment." : null;
      rerenderBody();
    }

    function contextMetrics(instId) {
      const ui = window.PrismV170UI;
      const core = window.PrismV170Core;
      if (!ui || !core || typeof ui.getCandlesByInstAndTf !== "function") return null;
      try {
        const cm = ui.getCandlesByInstAndTf();
        if (cm.isFallback || !cm.candles || !cm.candles[instId]) return { fallback: true };
        const m = core.computeAssetIndicators(cm.candles[instId]);
        return { fallback: false, m, candles4h: cm.candles };
      } catch (_) { return null; }
    }

    // ------------------------------------------------ Rendu
    function fmtTimeParis(ms) { try { return new Intl.DateTimeFormat("fr-FR", { timeZone: "Europe/Paris", hour: "2-digit", minute: "2-digit", second: "2-digit" }).format(new Date(ms)); } catch (_) { return ""; } }

    function srTable(title, rows, cls) {
      if (!rows.length) return '<div class="v190-sr-block"><h4 class="v190-h4">' + esc(title) + '</h4><p class="v180-note">Aucun niveau détecté de ce côté du prix sur la fenêtre observée.</p></div>';
      const body = rows.map((l, i) => '<tr><td><span class="v190-lvl ' + cls + '">' + (cls === "res" ? "R" : "S") + (i + 1) + '</span></td>' +
        '<td>' + esc(l.label) + '</td><td class="num"><strong>' + esc(api.fmtPx(l.price)) + '</strong></td>' +
        '<td class="num">' + esc(api.fmtSignedPct(l.distPct)) + '</td><td class="num">' + esc(api.fmtNum(l.distAtr, 1)) + '× ATR</td>' +
        '<td class="num">' + esc(String(l.tests)) + ' test' + (l.tests > 1 ? "s" : "") + '</td></tr>').join("");
      return '<div class="v190-sr-block"><h4 class="v190-h4">' + esc(title) + '</h4><div class="v180-table-wrap"><table class="v180-table v190-table"><thead><tr><th>Niv.</th><th>Source</th><th>Prix</th><th>Distance</th><th>En ATR</th><th>Historique</th></tr></thead><tbody>' + body + '</tbody></table></div></div>';
    }

    function barHtml(bar) {
      if (!bar) return "";
      const mk = bar.points.map((p) => {
        const cls = p.key === "price" ? "price" : p.key === "entry" ? "entry" : p.key === "stop" ? "stop" : p.key === "tp" ? "tp" : p.key.charAt(0);
        const below = ["entry", "stop", "tp"].indexOf(p.key) >= 0;
        return '<span class="v190-bar-pt ' + cls + (below ? " below" : "") + (p.row ? " row1" : "") + '" style="left:' + p.x.toFixed(2) + '%" title="' + esc(p.label + " " + api.fmtPx(p.price)) + '"><i></i><b>' + esc(p.label) + '</b></span>';
      }).join("");
      return '<div class="v190-bar-wrap" aria-label="Positionnement du prix actuel entre le stop, l\'entrée et les niveaux proches"><div class="v190-bar">' + mk + '</div>' +
        '<div class="v190-bar-scale"><span>' + esc(api.fmtPx(bar.lo)) + '</span><span>' + esc(api.fmtPx(bar.hi)) + '</span></div></div>';
    }

    function bodyHtml() {
      const { sel, jp } = currentSelection();
      const isSim = sel.source === "simulation";
      const tf = S.tf;
      const candles = data.candles[sel.instId + "|" + tf] || [];
      const liveObj = data.live[sel.instId];
      const live = liveObj ? liveObj.price : (candles.length ? candles[candles.length - 1].c : null);
      const priceSrc = liveObj ? "live OKX" : (candles.length ? "dernière bougie clôturée" : "indisponible");
      const sr = api.computeSupportResistance(candles, live, tf);
      const atrAbs = sr.ok ? sr.atr : api.computeAtr(candles, 14);
      const capital = api.toNum(S.capital);
      const th = api.computePositionThermometer(sel, live, atrAbs, capital);

      // R2 : fraîcheur réelle des données affichées (prix live + bougies de l'actif suivi)
      const fr = api.freshnessStatus([
        { hasData: !!liveObj, receivedAt: data.liveAt[sel.instId], failed: data.liveFail[sel.instId] === true },
        { hasData: candles.length > 0, receivedAt: data.candlesAt[sel.instId + "|" + tf], failed: data.candlesFail[sel.instId + "|" + tf] === true },
      ]);
      const wsMod = typeof window !== "undefined" && window.PrismV200Ws ? window.PrismV200Ws : null;
      const wsSt = wsMod ? wsMod.getSharedManager().getState() : null;
      const fluxPill = wsSt ? ' <span class="v200-flux-pill ' + esc(wsSt.status) + '">' + esc(wsSt.label) + '</span>' : '';
      const freshHtml = fluxPill + (fr.stale
        ? ' · <strong class="v190-stale">' + esc(fr.text) + ' (Paris)</strong>'
        : (wsSt && wsSt.status === "offline" && fr.lastSuccessAt
          ? ' · <strong class="v190-stale">Données non actualisées depuis ' + esc(api.fmtHmParis(fr.lastSuccessAt)) + ' (Paris)</strong>'
          : (fr.lastSuccessAt ? ' · actualisé ' + esc(fmtTimeParis(fr.lastSuccessAt)) + ' (Paris)' : '')));

      // Cadre de risque : positions du Journal ; la simulation s'y ajoute si elle est affichée et complète
      const priceByInst = {};
      for (const [k, v] of Object.entries(data.live)) priceByInst[k] = v.price;
      const frameList = jp.slice();
      if (isSim && sel.entry !== null) frameList.push(sel);
      const frame = api.computeRiskFrame(frameList, capital, priceByInst);

      const head = '<div class="v180-src">Actif suivi : <strong>' + esc(sel.symbol) + '</strong> · ' + esc(sel.side === "SHORT" ? "Short" : "Long") +
        ' · <span class="v190-tag' + (isSim ? " sim" : "") + '">' + esc(isSim ? api.SIM_LABEL : "Position du Journal") + '</span>' +
        ' · Prix ' + (live === null ? '<strong>Donnée indisponible</strong>' : '<strong>' + esc(api.fmtPx(live)) + '</strong> (' + esc(priceSrc) + ')') +
        freshHtml + '</div>' +
        (data.error ? '<div class="v170-banner info" style="display:block;margin-top:8px;">' + esc(data.error) + '</div>' : '');

      // Supports / résistances
      let srHtml;
      if (!sr.ok) srHtml = '<div class="v170-banner info" style="display:block;margin-top:10px;"><strong>' + esc(sr.message) + '</strong></div>';
      else srHtml = '<div class="v180-src">Unité ' + esc(api.TF_LABELS[tf]) + ' · ' + sr.candles + ' bougies clôturées · ATR(14) ' + esc(api.fmtPx(sr.atr)) + ' (' + esc(api.fmtNum(sr.atrPct, 2)) + ' %)' +
        ' · VWAP fenêtre ' + esc(api.fmtPx(sr.vwap)) + (sr.volumeZone ? ' · zone de fort volume ≈ ' + esc(api.fmtPx(sr.volumeZone.price)) : '') +
        ' · pivots fractals (3 bougies de chaque côté) : ' + sr.pivotHighs + ' hauts / ' + sr.pivotLows + ' bas · niveaux regroupés à moins de 0,25 × ATR</div>' +
        '<div class="v190-sr-grid">' + srTable("3 prochaines résistances (au-dessus du prix)", sr.resistances, "res") + srTable("3 prochains supports (en dessous du prix)", sr.supports, "sup") + '</div>';

      // Thermomètre
      let thHtml;
      if (!th.ok) thHtml = '<div class="v170-banner info" style="display:block;margin-top:10px;"><strong>' + esc(th.message) + '</strong>' + (isSim ? ' — renseignez la simulation pédagogique ci-dessus.' : '') + '</div>';
      else {
        const k = [];
        k.push('<div class="v190-kpi"><span>Écart brut depuis l\'entrée</span><strong class="' + (th.grossPct > 0 ? "pos" : th.grossPct < 0 ? "neg" : "") + '">' + esc(api.fmtSignedPct(th.grossPct)) + '</strong><small>entrée ' + esc(api.fmtPx(th.entry)) + ' → prix ' + esc(api.fmtPx(th.price)) + '</small></div>');
        k.push('<div class="v190-kpi"><span>Écart net (frais 0,12 % A/R inclus)</span><strong class="' + (th.netPct > 0 ? "pos" : th.netPct < 0 ? "neg" : "") + '">' + esc(api.fmtSignedPct(th.netPct)) + '</strong><small>' + (th.netUsdc === null ? 'taille non renseignée' : esc(priv(api.fmtSignedUsdc(th.netUsdc))) + ' · frais estimés ' + esc(priv(api.fmtUsdc(th.feesUsdc)))) + '</small></div>');
        if (th.stop.hasStop) {
          const stopBad = th.stop.stopOnCorrectSide !== true;
          k.push('<div class="v190-kpi' + (th.stop.crossed || stopBad ? " alert" : "") + '"><span>' + (stopBad ? 'Stop enregistré' : 'Distance restante jusqu\'au stop') + '</span><strong>' + esc(api.stopDistanceLabel(th.stop)) + '</strong><small>stop ' + esc(api.fmtPx(th.stop.stop)) + (th.stop.distFromPriceAtr !== null ? ' · ' + esc(api.fmtNum(th.stop.distFromPriceAtr, 1)) + '× ATR ' + esc(tf) : '') + '</small></div>');
          k.push('<div class="v190-kpi' + (th.stop.riskAbovePerTrade === true ? " alert" : "") + '"><span>Perte nette estimée selon vos hypothèses · risque estimé au stop (frais 0,12 % A/R inclus, hors glissement)</span><strong>' + (th.stop.riskUsdc === null ? (th.stop.stopOnCorrectSide ? 'Taille non renseignée' : api.STOP_INVALID_LABEL) : esc(priv(api.fmtUsdc(th.stop.riskUsdc)))) + '</strong><small>' + (th.stop.riskPctOfCapital === null ? (capital === null || !(capital > 0) ? 'capital non renseigné' : '—') : esc(api.fmtNum(th.stop.riskPctOfCapital, 2)) + ' % du capital · limite 1 % / trade') + '</small></div>');
        } else {
          k.push('<div class="v190-kpi"><span>Distance restante jusqu\'au stop</span><strong>Aucun stop enregistré</strong><small>risque au stop non calculable</small></div>');
        }
        if (th.tp.hasTp) {
          k.push('<div class="v190-kpi"><span>Distance jusqu\'à l\'objectif</span><strong>' + esc(api.fmtSignedPct(th.tp.distFromPricePct)) + '</strong><small>objectif ' + esc(api.fmtPx(th.tp.tp)) + (th.tp.distFromPriceAtr !== null ? ' · ' + esc(api.fmtNum(th.tp.distFromPriceAtr, 1)) + '× ATR' : '') + '</small></div>');
          k.push('<div class="v190-kpi"><span>Ratio distance objectif / distance stop</span><strong>' + (th.tp.ratioTpStop === null ? '—' : esc(api.fmtNum(th.tp.ratioTpStop, 2))) + '</strong><small>mesuré depuis l\'entrée · descriptif</small></div>');
        }
        k.push('<div class="v190-kpi' + (th.effectiveLeverageAbovePrism === true ? " alert" : "") + '"><span>Levier effectif (taille ÷ capital)</span><strong>' + (th.effectiveLeverage === null ? (th.sizeUsdc === null ? 'Taille non renseignée' : 'Capital non renseigné') : esc(api.fmtNum(th.effectiveLeverage, 2)) + '×') + '</strong><small>' + (th.sizeUsdc === null ? '—' : 'taille ' + esc(priv(api.fmtUsdc(th.sizeUsdc)))) + ' · limite PRISM 1×</small></div>');
        k.push('<div class="v190-kpi' + (frame.cumulativeRiskPct !== null && frame.cumulativeRiskPct > 3 ? " alert" : "") + '"><span>Risque cumulé au stop (' + frame.rows.length + ' position' + (frame.rows.length > 1 ? "s" : "") + (isSim ? ', simulation incluse' : '') + ')</span><strong>' + (frame.totalRiskUsdc === null ? '—' : esc(priv(api.fmtUsdc(frame.totalRiskUsdc)))) + '</strong><small>' + (frame.cumulativeRiskPct === null ? (capital === null || !(capital > 0) ? 'capital non renseigné' : 'aucun stop calculable') : esc(api.fmtNum(frame.cumulativeRiskPct, 2)) + ' % du capital · limite 3 % cumulé') + '</small></div>');
        const alerts = frame.alerts.map((a) => '<div class="v170-banner ' + esc(a.level) + '" style="display:block;margin-top:8px;">' + esc(a.text) + '</div>').join("");
        const okLine = frame.inFrame ? '<div class="v180-ok-line">✓ Risque au stop, risque cumulé et levier effectif dans le cadre PRISM</div>' : '';
        thHtml = '<div class="v190-kpis">' + k.join("") + '</div>' + barHtml(api.buildPositionBar(th, sr)) +
          '<div class="v180-frame-note"><strong>' + esc(frame.frameNote) + '</strong></div>' + alerts + okLine +
          '<p class="v180-note">' + esc(api.COST_NOTE) + '</p>';
      }

      // Contexte
      const ctx = contextMetrics(sel.instId);
      let ctxHtml;
      if (!ctx || ctx.fallback || !ctx.m) ctxHtml = '<div class="v170-banner info" style="display:block;margin-top:8px;"><strong>Donnée indisponible</strong> — indicateurs de contexte en attente des bougies live OKX.</div>';
      else {
        const m = ctx.m;
        const pr = m.pressure && Number.isFinite(m.pressure.score) ? api.fmtNum(m.pressure.score, 0) + " / 100" : "—";
        const a15 = m.atr15m && Number.isFinite(m.atr15m.atrPct) ? api.fmtNum(m.atr15m.atrPct, 2) + " %" : "—";
        const rv = m.relVol && Number.isFinite(m.relVol.ratio) ? api.fmtNum(m.relVol.ratio, 2) + "×" : "—";
        const rg = m.regime && m.regime.label ? m.regime.label : "—";
        const dp = m.dispersion && Number.isFinite(m.dispersion.stdPct) ? api.fmtNum(m.dispersion.stdPct, 2) + " %" : "—";
        let corrTxt = "—", corrNote = "";
        if (sel.instId === "BTC-USDT-SWAP") { corrTxt = "1,00"; corrNote = "référence"; }
        else {
          const ca = data.candles[sel.instId + "|4H"] || (tf === "4H" ? candles : []);
          const cb = data.candles["BTC-USDT-SWAP|4H"] || [];
          const cr = api.correlationByTime(ca, cb);
          corrTxt = cr.corr === null ? "Indéterminé" : api.fmtNum(cr.corr, 2);
          corrNote = "4 h · N = " + cr.n + " rendements";
        }
        ctxHtml = '<div class="v190-kpis">' +
          '<div class="v190-kpi"><span>Indice de volatilité et d’activité · ATR, volume, dispersion</span><strong>' + esc(pr) + '</strong><small>intensité, sans direction</small></div>' +
          '<div class="v190-kpi"><span>ATR % 15 min</span><strong>' + esc(a15) + '</strong><small>amplitude moyenne récente</small></div>' +
          '<div class="v190-kpi"><span>Volume relatif vs moyenne 20</span><strong>' + esc(rv) + '</strong><small>15 min</small></div>' +
          '<div class="v190-kpi"><span>Régime de volatilité</span><strong>' + esc(rg) + '</strong><small>constat descriptif</small></div>' +
          '<div class="v190-kpi"><span>Dispersion</span><strong>' + esc(dp) + '</strong><small>écart-type des rendements 15 min</small></div>' +
          '<div class="v190-kpi"><span>Corrélation avec BTC</span><strong>' + esc(corrTxt) + '</strong><small>' + esc(corrNote) + '</small></div>' +
          '</div>';
        if (jp.length > 1) {
          const high = [];
          for (const p of jp) {
            if (p.instId === "BTC-USDT-SWAP") continue;
            const cr = api.correlationByTime(data.candles[p.instId + "|4H"] || [], data.candles["BTC-USDT-SWAP|4H"] || []);
            if (cr.corr !== null && cr.corr > api.HIGH_CORR) high.push(p.symbol + " (" + api.fmtNum(cr.corr, 2) + ")");
          }
          const btcOpen = jp.some((p) => p.instId === "BTC-USDT-SWAP");
          if (high.length >= (btcOpen ? 1 : 2)) ctxHtml += '<div class="v170-banner info" style="display:block;margin-top:8px;">Rappel : ' + high.length + ' position' + (high.length > 1 ? "s" : "") + ' ouverte' + (high.length > 1 ? "s" : "") + ' fortement corrélée' + (high.length > 1 ? "s" : "") + ' à BTC sur 4 h (&gt; 0,70) : ' + esc(high.join(", ")) + (btcOpen ? ', avec une position BTC ouverte' : '') + ' — ces positions peuvent bouger ensemble.</div>';
        }
      }
      const uw = api.upcomingWindows(Date.now(), readJsonLs(api.MACRO_KEY, []));
      const winHtml = '<div class="v190-windows"><h4 class="v190-h4">Fenêtres à surveiller sous 24 h (horaires fixes, heure de Paris)</h4>' +
        (uw.windows.length ? '<ul>' + uw.windows.map((w) => '<li><strong>' + esc(w.paris) + '</strong> · ' + esc(w.label) + '</li>').join("") + '</ul>' : '<p class="v180-note">Aucune fenêtre récurrente dans les 24 h.</p>') +
        '<h4 class="v190-h4">Annonces macro saisies manuellement</h4>' +
        (uw.manualMacro.length ? '<ul>' + uw.manualMacro.map((w) => '<li><strong>' + esc(w.paris) + '</strong> · ' + esc(w.label) + '</li>').join("") + '</ul>' : '<p class="v180-note">Aucune annonce macro saisie pour les 24 h à venir (aucune date n\'est inventée : ajoutez les annonces vérifiées dans le calendrier macro).</p>') +
        '</div>';

      return head +
        '<section class="v190-sec"><h3 class="v190-h3">1 · Prochains supports &amp; résistances (' + esc(api.TF_LABELS[tf]) + ')</h3>' + srHtml + '</section>' +
        '<section class="v190-sec"><h3 class="v190-h3">2 · Thermomètre de la position &amp; cadre de risque PRISM</h3>' + thHtml + '</section>' +
        '<section class="v190-sec"><h3 class="v190-h3">3 · Contexte live de marché · ' + esc(sel.symbol) + '</h3>' + ctxHtml + winHtml + '</section>' +
        '<p class="v180-note">Constat factuel en temps réel : niveaux calculés mécaniquement sur les bougies publiques OKX, sans prédiction. 0 signal d\'achat ou de vente, 0 conseil, 0 ordre.</p>' +
        '<ul class="v190-notices">' + api.MANDATORY_NOTICES.map((n) => '<li>' + esc(n) + '</li>').join("") + '</ul>';
    }

    function controlsHtml() {
      const { sel, jp } = currentSelection();
      const isSim = sel.source === "simulation";
      const opt = (v, cur, lbl) => '<option value="' + esc(v) + '"' + (String(v) === String(cur) ? " selected" : "") + '>' + esc(lbl) + '</option>';
      const posOpts = jp.map((p) => opt(p.key, sel.key, p.symbol + " · " + (p.side === "SHORT" ? "Short" : "Long") + " · entrée " + api.fmtPx(p.entry))).join("");
      const srcSel = '<label>Position suivie<select id="v190Source">' + posOpts + opt("sim", isSim ? "sim" : sel.key, api.SIM_LABEL + (jp.length ? "" : " (aucune position ouverte dans le Journal)")) + '</select></label>';
      const tfBtns = api.TIMEFRAMES.map((t) => '<button type="button" class="v170-btn sm' + (t === S.tf ? " active" : "") + '" data-v190-tf="' + t + '" aria-pressed="' + (t === S.tf ? "true" : "false") + '">' + esc(api.TF_LABELS[t]) + '</button>').join("");
      const simForm = isSim ? [
        '<div class="v190-sim" id="v190SimForm">',
        '<div class="v190-sim-title"><span class="v190-tag sim">' + esc(api.SIM_LABEL) + '</span> Saisie à la volée, non enregistrée dans le Journal et jamais synchronisée.</div>',
        '<div class="v190-form">',
        '<label>Actif<select id="v190SimAsset">' + api.ASSETS.map((a) => opt(a.instId, S.sim.instId, a.symbol)).join("") + '</select></label>',
        '<label>Sens<select id="v190SimSide">' + opt("LONG", S.sim.side, "Long") + opt("SHORT", S.sim.side, "Short") + '</select></label>',
        '<label>Prix d\'entrée<input type="text" id="v190SimEntry" inputmode="decimal" value="' + esc(S.sim.entry) + '"></label>',
        '<label>Stop<input type="text" id="v190SimStop" inputmode="decimal" value="' + esc(S.sim.stop) + '"></label>',
        '<label>Objectif (optionnel)<input type="text" id="v190SimTp" inputmode="decimal" value="' + esc(S.sim.tp) + '"></label>',
        '<label>Taille (USDC)<input type="text" id="v190SimSize" inputmode="decimal" value="' + esc(S.sim.sizeUsdc) + '"></label>',
        '</div>',
        '<button type="button" class="v170-btn sm" id="v190SimFromLive">Reprendre le prix live comme entrée</button>',
        '</div>',
      ].join("") : "";
      return '<div class="v190-controls">' + srcSel +
        '<label>Capital (USDC)<input type="text" id="v190Capital" inputmode="decimal" value="' + esc(S.capital) + '" placeholder="ex. 1000"></label>' +
        '<div class="v190-tf" role="group" aria-label="Unité de temps des supports et résistances"><span class="v190-tf-lbl">Unité S/R</span>' + tfBtns + '</div>' +
        '<button type="button" class="v170-btn sm" id="v190Refresh">Actualiser</button>' +
        '</div>' + simForm;
    }

    function renderCard() {
      return [
        '<div class="v170-card v175-block v180-block v190-block" id="v190LiveTrade">',
        '<div class="v170-card-head"><div><h2 class="v170-card-title">Trade en Direct <span class="v170-badge neutral">v1.9</span></h2>',
        '<p class="v170-card-short">Suivi factuel en temps réel de vos positions ouvertes du Journal (synchronisées PC / iPad / iPhone) ou d\'une simulation pédagogique : prochains supports et résistances, thermomètre de position et cadre de risque PRISM.</p></div>',
        '<span class="v170-badge neutral">Descriptif · 0 signal</span></div>',
        '<div id="v190Controls">' + controlsHtml() + '</div>',
        '<div id="v190Body">' + bodyHtml() + '</div>',
        '</div>',
      ].join("");
    }

    function rerenderBody() {
      const b = document.getElementById("v190Body");
      if (b) b.innerHTML = bodyHtml();
    }
    function rerenderControls() {
      const c = document.getElementById("v190Controls");
      if (!c) return;
      c.innerHTML = controlsHtml();
      bindControls(c);
    }
    function bindControls(root) {
      const src = root.querySelector("#v190Source");
      if (src) src.addEventListener("change", () => {
        if (src.value === "sim") { S.selectedKey = "sim"; S.simOpen = true; }
        else { S.selectedKey = src.value; S.simOpen = false; }
        savePrefs(); rerenderControls(); rerenderBody(); refreshData(false);
      });
      const cap = root.querySelector("#v190Capital");
      if (cap) cap.addEventListener("input", () => { S.capital = cap.value; savePrefs(); rerenderBody(); });
      root.querySelectorAll("[data-v190-tf]").forEach((b) => b.addEventListener("click", () => { S.tf = api.normalizeTf(b.dataset.v190Tf); savePrefs(); rerenderControls(); rerenderBody(); refreshData(false); }));
      const rf = root.querySelector("#v190Refresh");
      if (rf) rf.addEventListener("click", () => refreshData(true));
      const bindSim = (id, key, ev) => { const el = root.querySelector("#" + id); if (el) el.addEventListener(ev || "input", () => { S.sim[key] = el.value; savePrefs(); rerenderBody(); }); };
      bindSim("v190SimAsset", "instId", "change");
      bindSim("v190SimSide", "side", "change");
      bindSim("v190SimEntry", "entry");
      bindSim("v190SimStop", "stop");
      bindSim("v190SimTp", "tp");
      bindSim("v190SimSize", "sizeUsdc");
      const assetSel = root.querySelector("#v190SimAsset");
      if (assetSel) assetSel.addEventListener("change", () => refreshData(false));
      const fl = root.querySelector("#v190SimFromLive");
      if (fl) fl.addEventListener("click", () => {
        const lv = data.live[S.sim.instId];
        if (lv) { S.sim.entry = String(lv.price); savePrefs(); const e = root.querySelector("#v190SimEntry"); if (e) e.value = S.sim.entry; rerenderBody(); }
      });
    }

    function ensureModule() {
      const pane = document.getElementById("v170-pane-guard");
      if (!pane || document.getElementById("v190LiveTrade")) return;
      const wrap = document.createElement("div");
      wrap.innerHTML = renderCard();
      const node = wrap.firstElementChild;
      pane.insertBefore(node, pane.firstChild);
      bindControls(node.querySelector("#v190Controls"));
      refreshData(true);
    }
    let scheduled = false;
    function schedule() {
      if (scheduled) return;
      scheduled = true;
      requestAnimationFrame(() => {
        scheduled = false;
        ensureModule();
        const ae = document.activeElement;
        if (!(ae && ae.closest && ae.closest("#v190LiveTrade"))) { /* pas de reconstruction pendant la saisie */ }
        const ctl = document.getElementById("v190Controls");
        if (ctl && !(ae && ae.closest && ctl.contains(ae))) {
          const before = ctl.dataset.sig || "";
          const sig = journalPositions().map((p) => p.key + p.entry + p.stop + p.sizeUsdc).join(";");
          if (sig !== before) { ctl.dataset.sig = sig; rerenderControls(); rerenderBody(); }
        }
      });
    }
    function boot() {
      ensureModule();
      const shell = document.getElementById("v170Shell");
      const attach = (s) => new MutationObserver(schedule).observe(s, { childList: true, subtree: true });
      if (shell) attach(shell);
      else {
        const mo = new MutationObserver(() => { const s = document.getElementById("v170Shell"); if (s) { mo.disconnect(); ensureModule(); attach(s); } });
        mo.observe(document.body, { childList: true });
      }
      window.addEventListener("prism:positions-updated", () => setTimeout(() => { rerenderControls(); rerenderBody(); refreshData(false); }, 0));
      window.addEventListener("prism:journal-updated", () => setTimeout(() => { rerenderControls(); rerenderBody(); }, 0));
      if (typeof window !== "undefined" && window.PrismV200Ws) {
        const mgr = window.PrismV200Ws.getSharedManager();
        let wsTickDebounce = null;
        mgr.subscribeTickers(api.ASSETS.map((a) => a.instId), (ticker, receivedAt) => {
          data.live[ticker.instId] = { price: ticker.last, ts: receivedAt };
          data.liveAt[ticker.instId] = receivedAt;
          data.liveFail[ticker.instId] = false;
          data.error = null;
          if (!wsTickDebounce) {
            wsTickDebounce = setTimeout(() => { wsTickDebounce = null; rerenderBody(); }, 800);
          }
        });
        mgr.onStatus((st) => {
          if (st.status === "rest") refreshData(true);
          if (st.status === "offline") rerenderBody();
        });
      }
      // O3 v2.0 : en mode flux direct (wsLive), les prix suivent WS tickers, mais les bougies OHLC
      // (supports / résistances) sont quand même rechargées toutes les 60 s pour suivre chaque clôture 15m/1H.
      const OHLC_REFRESH_WS_LIVE_MS = 60000;
      let lastOhlcRefreshAt = Date.now();
      setInterval(() => {
        if (document.hidden) return;
        const wsLive = typeof window !== "undefined" && window.PrismV200Ws && window.PrismV200Ws.getSharedManager().getState().status === "live";
        if (!wsLive) { lastOhlcRefreshAt = Date.now(); refreshData(true); return; }
        if (Date.now() - lastOhlcRefreshAt >= OHLC_REFRESH_WS_LIVE_MS) { lastOhlcRefreshAt = Date.now(); refreshData(true); }
      }, 30000);
    }
    /** v1.9 accueil : sélection d'actif depuis la watchlist (position du Journal si ouverte, sinon simulation pédagogique). */
    function selectAsset(instId) {
      if (!api.ASSETS.some((a) => a.instId === instId)) return false;
      ensureModule();
      const jp = journalPositions();
      const pos = jp.find((p) => p.instId === instId);
      if (pos) { S.selectedKey = pos.key; S.simOpen = false; }
      else {
        S.selectedKey = "sim"; S.simOpen = true;
        if (S.sim.instId !== instId) { S.sim.instId = instId; S.sim.entry = ""; S.sim.stop = ""; S.sim.tp = ""; }
      }
      savePrefs(); rerenderControls(); rerenderBody(); refreshData(false);
      return true;
    }
    /** v1.9 accueil : charge un trade en cours précis du Journal (clé « pos:INST »). */
    function selectPosition(key) {
      ensureModule();
      const pos = journalPositions().find((p) => p.key === key);
      if (!pos) return false;
      S.selectedKey = pos.key; S.simOpen = false;
      savePrefs(); rerenderControls(); rerenderBody(); refreshData(false);
      return true;
    }
    /** v1.9 accueil : ouvre la simulation pédagogique. */
    function openSimulation(instId) {
      ensureModule();
      S.selectedKey = "sim"; S.simOpen = true;
      if (api.ASSETS.some((a) => a.instId === instId) && S.sim.instId !== instId) { S.sim.instId = instId; S.sim.entry = ""; S.sim.stop = ""; S.sim.tp = ""; }
      savePrefs(); rerenderControls(); rerenderBody(); refreshData(false);
      return true;
    }
    /** v1.9 accueil : trade actuellement suivi (lecture seule, copie). */
    function getSelection() { const c = currentSelection(); return { sel: Object.assign({}, c.sel), journal: c.jp.map((p) => Object.assign({}, p)), capital: S.capital, tf: S.tf }; }
    function setTf(tf) { S.tf = api.normalizeTf(tf); savePrefs(); rerenderControls(); rerenderBody(); refreshData(false); }
    Object.assign(api, { ensureModule, refreshData, selectAsset, selectPosition, openSimulation, getSelection, setTf, getTf: () => S.tf });
    if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", () => setTimeout(boot, 0));
    else setTimeout(boot, 0);
  }

  if (typeof window !== "undefined" && typeof document !== "undefined") {
    installUi(api);
  }
  return api;
});
