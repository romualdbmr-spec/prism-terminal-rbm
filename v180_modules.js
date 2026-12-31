/**
 * PRISM Terminal v1.8 (aperçu local) — 4 modules + question centrale par style :
 *  1. Calculateur inversé « Seuil de Sommeil »
 *  2. Journal des « Non-Trades » (Anti-FOMO) + Relecture à l'aveugle
 *  3. Radar de « Fausse Diversification »
 *  4. Codes Vidéo directs « PRISM Révélateur » (P01 à P05)
 * 100 % descriptif, 0 signal, 0 conseil en investissement, 0 exécution d'ordre.
 * Stockage : clés dédiées prism_v180_* uniquement (aucune donnée réelle ni cloud touchée).
 */
(function (root, factory) {
  "use strict";
  if (typeof module === "object" && module.exports) {
    module.exports = factory();
  } else {
    root.PrismV180Modules = factory();
  }
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  const VERSION = "1.8.0";
  const FEE_RT_RATE = 0.0012; // frais 0,12 % A/R estimés
  const PRISM_RISK_PER_TRADE = 0.01; // cadre PRISM : 1 % du capital par trade
  const PRISM_RISK_CUMUL = 0.03; // cadre PRISM : 3 % cumulé
  const FRAME_NOTE = "Cadre PRISM : 1 % / trade · 3 % cumulé · levier ≤ 1×";
  const NONTRADES_KEY = "prism_v180_nontrades";
  const NONTRADES_DEMO_KEY = "prism_v180_nontrades_demo";
  const PREFS_KEY = "prism_v180_prefs";
  const REVEAL_KEY = "prism_v180_revelateur_answers";
  const POS_KEY = "prism_v03_positions";
  const DEMO_POS_KEY = "prism_v175_lucas_demo_positions";

  const STYLE_QUESTIONS = Object.freeze({
    dca: "Combien ai-je réellement versé et payé ?",
    spot: "De quoi dépend réellement mon portefeuille ?",
    swing: "Quelle amplitude mon exposition a-t-elle traversée ?",
    intraday: "Où en suis-je par rapport à mes limites ?",
    scalping: "Combien mon activité me coûte-t-elle ?",
  });
  const STYLE_LABELS = Object.freeze({ dca: "DCA", spot: "Spot", swing: "Swing", intraday: "Intraday", scalping: "Scalping" });

  const NONTRADE_REASONS = Object.freeze([
    "FOMO",
    "Stop dans le bruit",
    "Levier > 1×",
    "Doute",
    "Hors horaire",
    "Autre",
  ]);

  const ASSETS = Object.freeze([
    { instId: "BTC-USDT-SWAP", symbol: "BTC" },
    { instId: "ETH-USDT-SWAP", symbol: "ETH" },
    { instId: "SOL-USDT-SWAP", symbol: "SOL" },
    { instId: "XRP-USDT-SWAP", symbol: "XRP" },
    { instId: "ENA-USDT-SWAP", symbol: "ENA" },
    { instId: "AVAX-USDT-SWAP", symbol: "AVAX" },
  ]);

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
    if (v === null || v === undefined || v === "") return null;
    if (typeof v === "string") v = v.replace(/\s/g, "").replace(",", ".");
    const n = Number(v);
    return Number.isFinite(n) ? n : null;
  }
  function num(v, d) {
    if (v === null || v === undefined || !Number.isFinite(Number(v))) return "—";
    const dd = d === undefined ? 2 : d;
    return Number(v).toLocaleString("fr-FR", { minimumFractionDigits: dd, maximumFractionDigits: dd });
  }
  function fmtPx(v) {
    if (v === null || v === undefined || !Number.isFinite(v)) return "—";
    return num(v, v >= 1000 ? 1 : (v >= 10 ? 2 : 4));
  }
  function fmtUsdc(v, signed) {
    if (v === null || v === undefined || !Number.isFinite(v)) return "—";
    const a = Math.abs(v);
    const s = num(a, a < 100 ? 2 : 0);
    if (signed) return (v > 0 ? "+" : v < 0 ? "−" : "") + s + " USDC";
    return (v < 0 ? "−" : "") + s + " USDC";
  }
  function fmtPct(v, d, signed) {
    if (v === null || v === undefined || !Number.isFinite(v)) return "—";
    if (signed) return (v > 0 ? "+" : v < 0 ? "−" : "") + num(Math.abs(v), d === undefined ? 2 : d) + " %";
    return num(v, d === undefined ? 2 : d) + " %";
  }
  function fmtEurFictif(v, d) {
    if (v === null || v === undefined || !Number.isFinite(v)) return "—";
    return num(v, d === undefined ? 2 : d) + " €";
  }
  function symbolOf(instId) {
    const a = ASSETS.find((x) => x.instId === instId);
    return a ? a.symbol : String(instId || "").split("-")[0];
  }
  function parisStamp(ts) {
    try {
      return new Date(ts || Date.now()).toLocaleString("fr-FR", { timeZone: "Europe/Paris", day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" }) + " (Paris)";
    } catch (_) { return ""; }
  }

  // ------------------------------------------------------------------ Stockage isolé (prism_v180_* uniquement)
  function storage() {
    try { return typeof localStorage !== "undefined" ? localStorage : null; } catch (_) { return null; }
  }
  function readJson(key, fallback, store) {
    const st = store || storage();
    if (!st || key.indexOf("prism_v180_") !== 0) return fallback;
    try {
      const raw = st.getItem(key);
      if (raw === null || raw === undefined) return fallback;
      const p = JSON.parse(raw);
      return p === null || p === undefined ? fallback : p;
    } catch (_) { return fallback; }
  }
  function writeJson(key, value, store) {
    const st = store || storage();
    if (!st || key.indexOf("prism_v180_") !== 0) return false; // garde : jamais d'écriture hors prism_v180_*
    try { st.setItem(key, JSON.stringify(value)); return true; } catch (_) { return false; }
  }
  function readList(key, store) {
    const v = readJson(key, [], store);
    if (!Array.isArray(v)) return [];
    // O4 : revalidation des entrées chargées (actif autorisé, prix fini strictement positif)
    return v.filter((e) => e && typeof e === "object" && isValidStoredNonTrade(e));
  }
  function isValidStoredNonTrade(e) {
    if (!e || typeof e !== "object") return false;
    if (!ASSETS.some((a) => a.instId === e.instId)) return false;
    const px = typeof e.priceAtObs === "number" ? e.priceAtObs : (typeof e.priceAtObs === "string" ? toNum(e.priceAtObs) : null);
    return px !== null && Number.isFinite(px) && px > 0;
  }

  // ================================================================== 1. Seuil de Sommeil
  /**
   * Calculateur inversé : à partir d'une perte maximale acceptable, déduit la taille maximale
   * de position compatible avec une distance de stop de k × ATR, frais 0,12 % A/R estimés déduits.
   * Descriptif pur (0 signal).
   */
  function computeSleepThreshold(input) {
    const p = input || {};
    const maxLoss = toNum(p.maxLossUsdc);
    const price = toNum(p.price);
    const atrPct = toNum(p.atrPct);
    const mult = toNum(p.atrMultiple);
    const lev = toNum(p.leverage);
    const cap = toNum(p.capitalUsdc);
    const missing = [];
    if (maxLoss === null || maxLoss <= 0) missing.push("perte maximale acceptable");
    if (price === null || price <= 0) missing.push("prix");
    if (atrPct === null || atrPct <= 0) missing.push("ATR %");
    if (mult === null || mult <= 0) missing.push("multiple d'ATR");
    if (missing.length) {
      return { ok: false, missing, message: "Donnée indisponible — " + missing.join(", ") + " manquant" + (missing.length > 1 ? "s" : "") + "." };
    }
    // R1 : levier saisi borné à 1× minimum (un levier < 1 produirait une marge supérieure à la taille)
    const leverageInputBelowMin = lev !== null && lev < 1;
    const leverage = lev === null || lev < 1 ? 1 : lev;
    const stopDistPct = mult * atrPct;
    const stopDistAbs = price * stopDistPct / 100;
    const lossFrac = stopDistPct / 100;
    const maxNotional = maxLoss / (lossFrac + FEE_RT_RATE);
    const estFees = maxNotional * FEE_RT_RATE;
    const estMoveLoss = maxNotional * lossFrac;
    const marginEquiv = maxNotional / leverage;
    const qty = maxNotional / price;
    return {
      ok: true,
      maxLossUsdc: maxLoss,
      price,
      atrPct,
      atrMultiple: mult,
      leverage,
      leverageInputBelowMin,
      leverageAbovePrism: leverage > 1,
      capitalUsdc: cap !== null && cap > 0 ? cap : null,
      capitalMissing: !(cap !== null && cap > 0),
      effectiveLeverage: cap !== null && cap > 0 ? maxNotional / cap : null,
      effectiveLeverageAbovePrism: cap !== null && cap > 0 ? maxNotional > cap : null,
      riskPerTradeLimitUsdc: cap !== null && cap > 0 ? cap * PRISM_RISK_PER_TRADE : null,
      lossAbovePerTradeFrame: cap !== null && cap > 0 ? maxLoss > cap * PRISM_RISK_PER_TRADE : null,
      lossShareOfCapitalPct: cap !== null && cap > 0 ? maxLoss / cap * 100 : null,
      frameNote: FRAME_NOTE,
      stopDistPct,
      stopDistAbs,
      maxNotionalUsdc: maxNotional,
      marginEquivUsdc: marginEquiv,
      qtyUnits: qty,
      estFeesUsdc: estFees,
      estMoveLossUsdc: estMoveLoss,
      estNetRiskUsdc: estFees + estMoveLoss,
      gapNote: "Rappel : en cas de gap nocturne (prix qui saute le stop sans échange à ce niveau), la perte observée peut dépasser la perte maximale saisie. Ce calcul suppose une sortie exactement au stop, hors glissement et funding.",
    };
  }

  // ================================================================== 2. Non-Trades + Relecture à l'aveugle
  function sanitizeText(s, max) {
    return String(s === undefined || s === null ? "" : s).replace(/[\u0000-\u001f]/g, " ").trim().slice(0, max || 200);
  }
  function createNonTradeEntry(input, now) {
    const p = input || {};
    const instId = ASSETS.some((a) => a.instId === p.instId) ? p.instId : null;
    const price = toNum(p.priceAtObs);
    if (!instId) return { ok: false, error: "Actif inconnu." };
    if (price === null || price <= 0) return { ok: false, error: "Donnée indisponible — prix observé manquant." };
    const reason = NONTRADE_REASONS.includes(p.reason) ? p.reason : "Autre";
    const ts = Number.isFinite(now) ? now : Date.now();
    return {
      ok: true,
      entry: {
        id: "nt_" + ts.toString(36) + "_" + Math.random().toString(36).slice(2, 7),
        instId,
        symbol: symbolOf(instId),
        priceAtObs: price,
        observedAt: ts,
        reason,
        note: sanitizeText(p.note, 200),
        review: null,
        revealed: false,
      },
    };
  }
  function addNonTrade(list, entry) {
    const arr = Array.isArray(list) ? list.slice() : [];
    if (entry && typeof entry === "object") arr.unshift(entry);
    return arr;
  }
  function removeNonTrade(list, id) {
    return (Array.isArray(list) ? list : []).filter((e) => !(e && String(e.id) === String(id)));
  }
  function setNonTradeReview(list, id, respected) {
    return (Array.isArray(list) ? list : []).map((e) => {
      if (!e || String(e.id) !== String(id)) return e;
      if (e.revealed === true) return e; // O2 : verdict figé une fois l'évolution révélée
      const r = respected === true || respected === "yes" ? "yes" : (respected === false || respected === "no" ? "no" : "unsure");
      return Object.assign({}, e, { review: r, reviewedAt: Date.now() });
    });
  }
  function markRevealed(list, id) {
    return (Array.isArray(list) ? list : []).map((e) => (e && String(e.id) === String(id) ? Object.assign({}, e, { revealed: true }) : e));
  }
  /** Évolution observée depuis l'observation (constat descriptif, jamais un jugement). */
  function observedEvolution(entry, currentPrice) {
    const p0 = entry ? toNum(entry.priceAtObs) : null;
    const p1 = toNum(currentPrice);
    if (p0 === null || p0 <= 0 || p1 === null || p1 <= 0) return { ok: false, message: "Donnée indisponible — prix actuel manquant." };
    return { ok: true, priceThen: p0, priceNow: p1, changePct: (p1 - p0) / p0 * 100, changeAbs: p1 - p0 };
  }
  function summarizeNonTrades(list) {
    const arr = Array.isArray(list) ? list : [];
    const byReason = {};
    let reviewed = 0, respected = 0;
    for (const e of arr) {
      if (!e) continue;
      byReason[e.reason] = (byReason[e.reason] || 0) + 1;
      if (e.review) { reviewed++; if (e.review === "yes") respected++; }
    }
    return { count: arr.length, byReason, reviewed, respected };
  }
  /** Exemple fictif éducatif isolé (clé séparée prism_v180_nontrades_demo). */
  function getDemoNonTrades(now) {
    const t = Number.isFinite(now) ? now : Date.now();
    const day = 86400000;
    return [
      { id: "demo_nt_1", instId: "SOL-USDT-SWAP", symbol: "SOL", priceAtObs: 150, priceAfter: 141.3, observedAt: t - 8 * day, reason: "FOMO", note: "Exemple fictif éducatif — envie d'entrer après une forte hausse", review: null, revealed: false, isDemo: true },
      { id: "demo_nt_2", instId: "ETH-USDT-SWAP", symbol: "ETH", priceAtObs: 2500, priceAfter: 2562.5, observedAt: t - 7 * day, reason: "Stop dans le bruit", note: "Exemple fictif éducatif — stop prévu à moins de 1 ATR", review: null, revealed: false, isDemo: true },
      { id: "demo_nt_3", instId: "ENA-USDT-SWAP", symbol: "ENA", priceAtObs: 0.62, priceAfter: 0.6014, observedAt: t - 3 * day, reason: "Doute", note: "Exemple fictif éducatif — informations contradictoires", review: null, revealed: false, isDemo: true },
    ];
  }

  // ================================================================== 3. Radar de Fausse Diversification
  const MIN_RETURNS = 12;
  const HIGH_CORR = 0.7;

  /** Période d'une série = plus petit écart strictement positif entre horodatages consécutifs. */
  function inferPeriod(candles) {
    let period = null;
    if (!Array.isArray(candles)) return null;
    for (let i = 1; i < candles.length; i++) {
      const a = candles[i - 1], b = candles[i];
      if (!a || !b) continue;
      const d = Number(b.t) - Number(a.t);
      if (Number.isFinite(d) && d > 0 && (period === null || d < period)) period = d;
    }
    return period;
  }
  /**
   * Rendements simples alignés sur l'horodatage de fin.
   * O1 : seuls les rendements entre deux bougies espacées d'exactement 1 période sont retenus
   * (une bougie manquante ne doit pas produire un rendement sur 2 périodes ou plus).
   */
  function returnsByTime(candles, periodMs) {
    const out = new Map();
    if (!Array.isArray(candles)) return out;
    const period = Number.isFinite(periodMs) && periodMs > 0 ? periodMs : inferPeriod(candles);
    for (let i = 1; i < candles.length; i++) {
      const a = candles[i - 1], b = candles[i];
      if (!a || !b || !(a.c > 0) || !Number.isFinite(b.c)) continue;
      if (period !== null) {
        const d = Number(b.t) - Number(a.t);
        if (!Number.isFinite(d) || Math.abs(d - period) > period * 1e-6) continue;
      }
      out.set(b.t, b.c / a.c - 1);
    }
    return out;
  }
  function pearson(x, y) {
    const n = Math.min(x.length, y.length);
    if (n < 3) return null;
    let sx = 0, sy = 0;
    for (let i = 0; i < n; i++) { sx += x[i]; sy += y[i]; }
    const mx = sx / n, my = sy / n;
    let num_ = 0, dx = 0, dy = 0;
    for (let i = 0; i < n; i++) { const a = x[i] - mx, b = y[i] - my; num_ += a * b; dx += a * a; dy += b * b; }
    if (dx <= 0 || dy <= 0) return null;
    return Math.max(-1, Math.min(1, num_ / Math.sqrt(dx * dy)));
  }
  function correlationWithBtc(assetCandles, btcCandles) {
    // période commune : le plus petit écart observé sur les deux séries
    const pa = inferPeriod(assetCandles), pb = inferPeriod(btcCandles);
    const period = pa === null ? pb : (pb === null ? pa : Math.min(pa, pb));
    const ra = returnsByTime(assetCandles, period);
    const rb = returnsByTime(btcCandles, period);
    const x = [], y = [];
    for (const [t, r] of ra.entries()) {
      if (rb.has(t)) { x.push(r); y.push(rb.get(t)); }
    }
    if (x.length < MIN_RETURNS) return { corr: null, n: x.length, insufficient: true };
    const c = pearson(x, y);
    return { corr: c, n: x.length, insufficient: c === null };
  }
  function median(vals) {
    const v = vals.filter((x) => Number.isFinite(x)).slice().sort((a, b) => a - b);
    if (!v.length) return null;
    const m = Math.floor(v.length / 2);
    return v.length % 2 ? v[m] : (v[m - 1] + v[m]) / 2;
  }
  function positionExposure(p) {
    if (!p || typeof p !== "object") return 0;
    const m = toNum(p.margin);
    const lev = toNum(p.leverage);
    if (m !== null && m > 0) return m * (lev !== null && lev > 0 ? lev : 1);
    const s = toNum(p.sizeUsdc);
    return s !== null && s > 0 ? s : 0;
  }
  /**
   * holdings : [{ instId, weight }] ; candlesByInst : { instId: { "4H": [...], "1D": [...] } }
   */
  function computeDiversificationRadar(holdings, candlesByInst, tf) {
    const timeframe = tf === "1D" ? "1D" : "4H";
    const hs = (Array.isArray(holdings) ? holdings : []).filter((h) => h && h.instId);
    const total = hs.reduce((s, h) => s + (toNum(h.weight) > 0 ? toNum(h.weight) : 0), 0);
    const candles = candlesByInst || {};
    const btc = candles["BTC-USDT-SWAP"] ? candles["BTC-USDT-SWAP"][timeframe] : null;
    const rows = hs.map((h) => {
      const w = toNum(h.weight) > 0 ? toNum(h.weight) : 0;
      const share = total > 0 ? w / total : (hs.length ? 1 / hs.length : 0);
      let res;
      if (h.instId === "BTC-USDT-SWAP") {
        const n = Array.isArray(btc) ? Math.max(0, btc.length - 1) : 0;
        res = n >= MIN_RETURNS ? { corr: 1, n, insufficient: false } : { corr: null, n, insufficient: true };
      } else {
        const c = candles[h.instId] ? candles[h.instId][timeframe] : null;
        res = btc && c ? correlationWithBtc(c, btc) : { corr: null, n: 0, insufficient: true };
      }
      return { instId: h.instId, symbol: symbolOf(h.instId), weight: w, share, corr: res.corr, n: res.n, insufficient: res.insufficient };
    });
    if (!rows.length) return { ok: false, timeframe, rows, message: "Aucune position ni actif sélectionné.", medianCorr: null, blockSharePct: null, highCount: 0, alerts: [] };
    const known = rows.filter((r) => !r.insufficient);
    const unknown = rows.filter((r) => r.insufficient);
    const med = known.length ? median(known.map((r) => r.corr)) : null;
    let block = 0, knownShare = 0;
    for (const r of known) { knownShare += r.share; if (r.corr > HIGH_CORR) block += r.share; }
    const highCount = known.filter((r) => r.corr > HIGH_CORR && r.instId !== "BTC-USDT-SWAP").length + (known.some((r) => r.instId === "BTC-USDT-SWAP") ? 1 : 0);
    const alerts = [];
    if (unknown.length) alerts.push("Indéterminé — historique insuffisant pour " + unknown.map((r) => r.symbol).join(", ") + " (moins de " + MIN_RETURNS + " rendements communs avec BTC).");
    const highAssets = known.filter((r) => r.corr > HIGH_CORR);
    if (highAssets.length >= 2) alerts.push("Constat descriptif : " + highAssets.length + " actifs ont une corrélation élevée avec BTC (> 0,70) sur " + timeframe + " — ils ont historiquement eu tendance à bouger en bloc avec Bitcoin.");
    return {
      ok: known.length > 0,
      timeframe,
      rows,
      medianCorr: med,
      medianCorrPct: med === null ? null : med * 100,
      blockSharePct: known.length ? block * 100 : null,
      coveredSharePct: knownShare * 100,
      highCount: highAssets.length,
      unknownCount: unknown.length,
      alerts,
      message: known.length ? "" : "Indéterminé — historique insuffisant",
    };
  }

  // ================================================================== 4. Codes Vidéo PRISM Révélateur
  const CODES = Object.freeze({
    P01: { code: "P01", style: "DCA", title: "Le piège du prix moyen" },
    P02: { code: "P02", style: "Spot", title: "Le piège des pourcentages" },
    P03: { code: "P03", style: "Scalping", title: "Même prix, même spread, profondeur différente" },
    P04: { code: "P04", style: "Swing", title: "Deux trajets identiques au ratio de Kaufman" },
    P05: { code: "P05", style: "Intraday", title: "Biais de résultat — Relecture à l'aveugle" },
  });
  function normalizeCode(raw) {
    const s = String(raw || "").trim().toUpperCase().replace(/[\s\-_]/g, "");
    const m = s.match(/^P0?([1-5])$/);
    return m ? "P0" + m[1] : null;
  }
  function codeFromSearch(search) {
    try {
      const q = new URLSearchParams(String(search || ""));
      return normalizeCode(q.get("code"));
    } catch (_) { return null; }
  }

  /** P01 : deux versements de 100 € fictifs à 100 € puis 50 €. feesTotal = frais totaux (0 → 2 €). */
  function p01DcaAverage(feesTotal) {
    const f = Math.max(0, Math.min(2, toNum(feesTotal) || 0));
    const paid = 200, units = 100 / 100 + 100 / 50;
    return { paid, units, naiveAverage: 75, realAverage: paid / units, averageWithFees: (paid + f) / units, feesTotal: f, arithmeticMean: (100 + 50) / 2 };
  }
  /** P02 : baisse de d % (10 → 80) puis rebond. */
  function p02PercentTrap(dropPct) {
    const d = Math.max(10, Math.min(80, toNum(dropPct) === null ? 50 : toNum(dropPct))) / 100;
    const afterDrop = 100 * (1 - d);
    const sameRebound = afterDrop * (1 + d);
    const neededPct = (1 / (1 - d) - 1) * 100;
    return { dropPct: d * 100, afterDrop, sameRebound, neededPct, lossAfterSameRebound: 100 - sameRebound };
  }
  /** P03 : carnets fictifs. A : 10 unités au meilleur prix puis 10 à +0,50 ; B : 2 au meilleur puis 8 à +0,50 (10 au total). */
  const P03_BOOKS = Object.freeze({
    A: Object.freeze([{ qty: 10, extra: 0 }, { qty: 10, extra: 0.5 }]),
    B: Object.freeze([{ qty: 2, extra: 0 }, { qty: 8, extra: 0.5 }]),
  });
  const P03_BASE_RT_PER_UNIT = 0.2; // coût de base aller-retour estimé par unité (spread + frais), identique
  function p03BookCost(book, qty) {
    const q = Math.max(0, toNum(qty) || 0);
    const levels = P03_BOOKS[book] || P03_BOOKS.A;
    let remaining = q, extraOneWay = 0;
    for (const lv of levels) {
      const take = Math.min(remaining, lv.qty);
      extraOneWay += take * lv.extra;
      remaining -= take;
      if (remaining <= 1e-9) break;
    }
    if (remaining > 1e-9) return { ok: false, book, qty: q, message: "Indéterminé — profondeur insuffisante" };
    const base = P03_BASE_RT_PER_UNIT * q;
    return { ok: true, book, qty: q, baseCost: base, slippageRt: extraOneWay * 2, costRt: base + extraOneWay * 2 };
  }
  function p03Compare(qty) {
    return { A: p03BookCost("A", qty), B: p03BookCost("B", qty) };
  }
  /** P04 : trajets 100 → 100,10 → 100 et 100 → 105 → 100. */
  function kaufmanOfPath(path) {
    if (!Array.isArray(path) || path.length < 2) return null;
    let sum = 0;
    for (let i = 1; i < path.length; i++) sum += Math.abs(path[i] - path[i - 1]);
    return sum > 0 ? Math.abs(path[path.length - 1] - path[0]) / sum : 0;
  }
  function p04Kaufman2D() {
    const a = [100, 100.1, 100], b = [100, 105, 100];
    const ampA = Math.max.apply(null, a) - Math.min.apply(null, a);
    const ampB = Math.max.apply(null, b) - Math.min.apply(null, b);
    return { pathA: a, pathB: b, kaufmanA: kaufmanOfPath(a), kaufmanB: kaufmanOfPath(b), ampA, ampB, ampRatio: ampA > 0 ? ampB / ampA : null };
  }
  /** P05 : limite 50 €, choc 45 € + frais estimés 8 € = 53 €. */
  function p05OutcomeBias(outcome) {
    const limit = 50, shockLoss = 45, fees = 8;
    const net = shockLoss + fees;
    const res = outcome === "loss" || outcome === -31 ? -31 : 31;
    return { limit, shockLoss, fees, netShock: net, exceededBy: Math.max(0, net - limit), ruleRespected: net <= limit, outcome: res };
  }

  const api = {
    VERSION, FEE_RT_RATE, NONTRADES_KEY, NONTRADES_DEMO_KEY, PREFS_KEY, REVEAL_KEY,
    STYLE_QUESTIONS, STYLE_LABELS, NONTRADE_REASONS, ASSETS, CODES, MANDATORY_NOTICES, MIN_RETURNS, HIGH_CORR,
    esc, toNum, normalizeCode, codeFromSearch,
    readJson, writeJson, readList,
    computeSleepThreshold,
    createNonTradeEntry, addNonTrade, removeNonTrade, setNonTradeReview, markRevealed, observedEvolution, summarizeNonTrades, getDemoNonTrades,
    pearson, correlationWithBtc, returnsByTime, inferPeriod, isValidStoredNonTrade,
    PRISM_RISK_PER_TRADE, PRISM_RISK_CUMUL, FRAME_NOTE, computeDiversificationRadar, positionExposure, median,
    p01DcaAverage, p02PercentTrap, p03BookCost, p03Compare, p04Kaufman2D, kaufmanOfPath, p05OutcomeBias,
  };


  // ------------------------------------------------------------------ UI
  function installUi(api) {
    const S = {
      sleep: { maxLoss: 50, capital: 1000, instId: "BTC-USDT-SWAP", atrTf: "15m", mult: 1.5, lev: 1, manualPrice: "", manualAtr: "" },
      blind: false,
      showDemoNt: false,
      radar: { source: "auto", tf: "4H", quick: ["BTC-USDT-SWAP", "ETH-USDT-SWAP", "SOL-USDT-SWAP", "ENA-USDT-SWAP"] },
      code: null,
      p01Fee: 0, p02Drop: 50, p02Mode: "same", p03Qty: 10, p03HideDepth: false, p04Scale: "individual",
      p05Judged: false, p05Outcome: "gain",
    };
    const prefs = api.readJson(PREFS_KEY, {});
    if (prefs && typeof prefs === "object") {
      S.blind = prefs.blind === true;
      if (prefs.sleep && typeof prefs.sleep === "object") Object.assign(S.sleep, prefs.sleep);
      if (S.sleep.capital === undefined || S.sleep.capital === null) S.sleep.capital = 1000;
      { const lv = api.toNum(S.sleep.lev); if (lv !== null && lv < 1) S.sleep.lev = 1; } // R1 : levier ≥ 1×
    }
    function savePrefs() {
      api.writeJson(PREFS_KEY, { blind: S.blind, sleep: S.sleep });
    }
    function privacy() { try { return localStorage.getItem("prism_v170_privacy_mode") === "1"; } catch (_) { return false; } }
    function priv(txt) { return privacy() ? "••••" : txt; }
    const esc = api.esc;

    function uiApi() { return window.PrismV170UI || null; }
    function readMap(key) {
      try { const p = JSON.parse(localStorage.getItem(key) || "{}"); return p && typeof p === "object" && !Array.isArray(p) ? p : {}; } catch (_) { return {}; }
    }
    function marketInfo(instId) {
      const ui = uiApi();
      if (ui && typeof ui.getMarketInfo180 === "function") { try { return ui.getMarketInfo180(instId); } catch (_) {} }
      return null;
    }
    function candlesMap() {
      const ui = uiApi();
      if (ui && typeof ui.getCandlesByInstAndTf === "function") { try { return ui.getCandlesByInstAndTf(); } catch (_) {} }
      return { isFallback: true, candles: {} };
    }
    function currentPrice(instId) {
      const ui = uiApi();
      if (ui && typeof ui.getPricesAndAtrForPositions === "function") {
        try { const v = ui.getPricesAndAtrForPositions().pricesByInst[instId]; if (Number.isFinite(v)) return v; } catch (_) {}
      }
      return null;
    }
    function STYLE_QUESTIONS_HAS(s) { return Object.prototype.hasOwnProperty.call(api.STYLE_QUESTIONS, s); }
    function activeStyle() {
      const b = document.querySelector(".v170-style-btn.active[data-v170-style]");
      if (b && STYLE_QUESTIONS_HAS(b.dataset.v170Style)) return b.dataset.v170Style;
      try { const s = localStorage.getItem("prism_v170_trading_style"); if (STYLE_QUESTIONS_HAS(s)) return s; } catch (_) {}
      return "swing";
    }

    // ------------------------------------------------ Question centrale + accès codes
    function ensureStyleQuestion() {
      const header = document.getElementById("v170Header");
      if (!header) return;
      const st = activeStyle();
      let el = document.getElementById("v180StyleQuestion");
      if (!el) {
        el = document.createElement("div");
        el.id = "v180StyleQuestion";
        el.className = "v180-style-question";
        header.insertAdjacentElement("afterend", el);
      }
      const html = [
        '<div class="v180-sq-main"><span class="v180-sq-lbl">Question centrale · ' + esc(api.STYLE_LABELS[st]) + '</span>',
        '<span class="v180-sq-q">« ' + esc(api.STYLE_QUESTIONS[st]) + ' »</span></div>',
        '<div class="v180-code-access" role="search" aria-label="Codes Vidéo PRISM Révélateur">',
        '  <label for="v180CodeInput" class="v180-code-lbl">Code vidéo</label>',
        '  <input type="text" id="v180CodeInput" class="v180-code-input" placeholder="P01" maxlength="6" autocomplete="off" aria-label="Saisir un code vidéo P01 à P05">',
        '  <button type="button" class="v170-btn sm" id="v180CodeGo">Ouvrir</button>',
        '  <span class="v180-code-chips">' + Object.keys(api.CODES).map((c) => '<button type="button" class="v180-chip" data-v180-code="' + c + '" title="' + esc(api.CODES[c].title) + '">' + c + '</button>').join("") + '</span>',
        '  <span class="v180-code-err" id="v180CodeErr" role="status"></span>',
        '</div>',
      ].join("");
      if (el.dataset.html !== html) {
        const focused = document.activeElement && document.activeElement.id === "v180CodeInput";
        const prevVal = focused ? document.activeElement.value : "";
        el.innerHTML = html;
        el.dataset.html = html;
        bindCodeAccess(el);
        if (focused) { const inp = el.querySelector("#v180CodeInput"); if (inp) { inp.value = prevVal; inp.focus(); } }
      }
    }
    function tryOpenCode(raw, errEl) {
      const c = api.normalizeCode(raw);
      if (!c) { if (errEl) errEl.textContent = "Code inconnu — essayez P01 à P05."; return false; }
      if (errEl) errEl.textContent = "";
      openCode(c);
      return true;
    }
    function bindCodeAccess(root) {
      const inp = root.querySelector("#v180CodeInput");
      const err = root.querySelector("#v180CodeErr");
      const go = root.querySelector("#v180CodeGo");
      if (go && inp) go.addEventListener("click", () => tryOpenCode(inp.value, err));
      if (inp) inp.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); tryOpenCode(inp.value, err); } });
      root.querySelectorAll("[data-v180-code]").forEach((b) => b.addEventListener("click", () => openCode(b.dataset.v180Code)));
    }

    // ------------------------------------------------ Module 1 : Seuil de Sommeil
    function sleepInputs() {
      const info = marketInfo(S.sleep.instId);
      const live = info && !info.isFallback;
      let price = null, atrPct = null, src = "";
      const mp = api.toNum(S.sleep.manualPrice), ma = api.toNum(S.sleep.manualAtr);
      if (mp !== null && mp > 0) { price = mp; src = "saisie manuelle"; }
      else if (info && Number.isFinite(info.price)) { price = info.price; src = live ? "live OKX" : "repli hors ligne"; }
      const atrObj = info ? (S.sleep.atrTf === "4H" ? info.atr4h : info.atr15m) : null;
      let atrSrc = "";
      if (ma !== null && ma > 0) { atrPct = ma; atrSrc = "saisie manuelle"; }
      else if (atrObj && Number.isFinite(atrObj.atrPct)) { atrPct = atrObj.atrPct; atrSrc = live ? "live OKX" : "repli hors ligne"; }
      return { price, atrPct, src, atrSrc, live };
    }
    function sleepBody() {
      const si = sleepInputs();
      const r = api.computeSleepThreshold({ maxLossUsdc: S.sleep.maxLoss, capitalUsdc: S.sleep.capital, price: si.price, atrPct: si.atrPct, atrMultiple: S.sleep.mult, leverage: S.sleep.lev });
      const srcLine = '<div class="v180-src">Prix : ' + (si.price === null ? '<strong>Donnée indisponible</strong>' : esc(fmtPx(si.price)) + ' (' + esc(si.src) + ')') +
        ' · ATR % ' + esc(S.sleep.atrTf) + ' : ' + (si.atrPct === null ? '<strong>Donnée indisponible</strong>' : esc(num(si.atrPct, 2)) + ' % (' + esc(si.atrSrc) + ')') + '</div>';
      if (!r.ok) return srcLine + '<div class="v170-banner info" style="display:block;margin-top:10px;"><strong>' + esc(r.message) + '</strong> — complétez la saisie manuelle ci-dessus.</div>';
      const banners = [];
      if (r.capitalMissing) {
        banners.push('<div class="v170-banner info" style="display:block;margin-top:10px;"><strong>Capital (USDC) non renseigné</strong> — levier effectif (taille ÷ capital) non vérifiable. Saisissez un capital pour contrôler la limite PRISM de 1×.</div>');
      }
      if (r.effectiveLeverageAbovePrism === true) {
        banners.push('<div class="v170-banner danger" style="display:block;margin-top:10px;"><strong>Levier effectif &gt; 1× (limite PRISM)</strong> — taille maximale de position ' + esc(priv(fmtUsdc(r.maxNotionalUsdc))) + ' supérieure au capital ' + esc(priv(fmtUsdc(r.capitalUsdc))) + ' (levier effectif ' + esc(num(r.effectiveLeverage, 2)) + '×).</div>');
      }
      if (r.leverageAbovePrism) {
        banners.push('<div class="v170-banner warn" style="display:block;margin-top:10px;"><strong>Constat factuel :</strong> levier saisi ' + esc(num(r.leverage, 1)) + '× &gt; 1× — hors du cadre PRISM (levier ≤ 1×). La taille ci-dessous reste exprimée en exposition notionnelle.</div>');
      }
      if (r.leverageInputBelowMin) {
        banners.push('<div class="v170-banner info" style="display:block;margin-top:10px;">Levier saisi inférieur à 1× : ramené à 1× (minimum du cadre PRISM).</div>');
      }
      if (r.lossAbovePerTradeFrame === true) {
        banners.push('<div class="v170-banner warn" style="display:block;margin-top:10px;"><strong>Perte maximale saisie &gt; 1 % du capital</strong> — ' + esc(priv(fmtUsdc(r.maxLossUsdc))) + ' représente ' + esc(num(r.lossShareOfCapitalPct, 2)) + ' % du capital ' + esc(priv(fmtUsdc(r.capitalUsdc))) + ' (limite 1 % / trade = ' + esc(priv(fmtUsdc(r.riskPerTradeLimitUsdc))) + ').</div>');
      }
      // Ligne verte uniquement si levier saisi ≤ 1×, capital connu et levier effectif ≤ 1×
      // O6 : ligne verte masquée aussi si la perte maximale saisie dépasse 1 % du capital
      const inFrame = !r.leverageAbovePrism && r.capitalMissing === false && r.effectiveLeverageAbovePrism === false && r.lossAbovePerTradeFrame !== true;
      if (inFrame) {
        banners.push('<div class="v180-ok-line">✓ Levier ' + esc(num(r.leverage, 1)) + '× — dans le cadre PRISM (≤ 1×) · levier effectif ' + esc(num(r.effectiveLeverage, 2)) + '×</div>');
      }
      const levAlert = banners.join("");
      const effTxt = r.capitalMissing ? "Capital non renseigné" : esc(num(r.effectiveLeverage, 2)) + "×";
      return srcLine + [
        '<div class="v180-kpis">',
        '  <div class="v180-kpi"><span>Distance de stop estimée (' + esc(num(r.atrMultiple, 1)) + '× ATR)</span><strong>' + esc(num(r.stopDistPct, 2)) + ' %</strong><small>' + esc(fmtPx(r.stopDistAbs)) + ' $ depuis le prix observé</small></div>',
        '  <div class="v180-kpi accent"><span>Taille maximale de position compatible</span><strong>' + esc(priv(fmtUsdc(r.maxNotionalUsdc))) + '</strong><small>exposition notionnelle · ≈ ' + esc(num(r.qtyUnits, r.qtyUnits < 1 ? 4 : 3)) + ' ' + esc(symbolOf(S.sleep.instId)) + '</small></div>',
        '  <div class="v180-kpi"><span>Coût estimé (frais 0,12 % A/R estimés)</span><strong>' + esc(priv(fmtUsdc(r.estFeesUsdc))) + '</strong><small>déduit de la perte maximale</small></div>',
        '  <div class="v180-kpi"><span>Perte nette estimée selon vos hypothèses · risque net estimé au stop (frais 0,12 % A/R inclus, hors glissement)</span><strong>' + esc(priv(fmtUsdc(r.estNetRiskUsdc))) + '</strong><small>mouvement ' + esc(priv(fmtUsdc(r.estMoveLossUsdc))) + ' + coût estimé</small></div>',
        '  <div class="v180-kpi"><span>Marge équivalente au levier saisi</span><strong>' + esc(priv(fmtUsdc(r.marginEquivUsdc))) + '</strong><small>taille ÷ levier</small></div>',
        '  <div class="v180-kpi' + (r.effectiveLeverageAbovePrism === true ? " v180-kpi-alert" : "") + '"><span>Levier effectif (taille ÷ capital)</span><strong>' + (r.capitalMissing ? '<span class="v180-indet">Capital non renseigné</span>' : esc(num(r.effectiveLeverage, 2)) + '×') + '</strong><small>' + (r.capitalMissing ? 'saisissez le capital (USDC)' : 'capital ' + esc(priv(fmtUsdc(r.capitalUsdc))) + ' · limite PRISM 1×') + '</small></div>',
        '</div>',
        '<div class="v180-frame-note"><strong>' + esc(r.frameNote) + '</strong></div>',
        levAlert,
        '<p class="v180-note">' + esc(r.gapNote) + '</p>',
        '<p class="v180-note">Lecture descriptive : ce calcul traduit une limite personnelle en taille compatible avec le bruit ATR observé. Il ne constitue ni un signal ni un conseil.</p>',
      ].join("");
    }
    function renderSleep() {
      const opt = (v, cur, lbl) => '<option value="' + esc(v) + '"' + (String(v) === String(cur) ? " selected" : "") + '>' + esc(lbl) + '</option>';
      return [
        '<div class="v170-card v175-block v180-block" id="v180Sleep">',
        '<div class="v170-card-head"><div><h2 class="v170-card-title">Seuil de Sommeil — calculateur inversé</h2>',
        '<p class="v170-card-short">Partez de la perte maximale qui ne vous empêche pas de dormir, et lisez la taille de position compatible avec une distance de stop hors du bruit ATR (frais 0,12 % A/R estimés déduits).</p></div>',
        '<span class="v170-badge neutral">Descriptif · 0 signal</span></div>',
        '<div class="v180-form">',
        '  <label>Perte maximale acceptable (USDC)<input type="number" id="v180SleepLoss" min="0" step="1" value="' + esc(S.sleep.maxLoss) + '" inputmode="decimal"></label>',
        '  <label>Capital (USDC)<input type="number" id="v180SleepCapital" min="1" step="100" value="' + esc(S.sleep.capital === undefined || S.sleep.capital === null ? "" : S.sleep.capital) + '" inputmode="decimal"></label>',
        '  <label>Actif<select id="v180SleepAsset">' + api.ASSETS.map((a) => opt(a.instId, S.sleep.instId, a.symbol)).join("") + '</select></label>',
        '  <label>ATR de référence<select id="v180SleepTf">' + opt("15m", S.sleep.atrTf, "ATR % 15 min") + opt("4H", S.sleep.atrTf, "ATR % 4 h") + '</select></label>',
        '  <label>Multiple d\'ATR<select id="v180SleepMult">' + [1, 1.5, 2, 2.5, 3].map((m) => opt(m, S.sleep.mult, num(m, 1) + "× ATR")).join("") + '</select></label>',
        '  <label>Levier (cadre PRISM ≤ 1×)<input type="number" id="v180SleepLev" min="1" step="0.1" value="' + esc(S.sleep.lev) + '" inputmode="decimal"></label>',
        '  <label>Prix manuel (si hors ligne)<input type="text" id="v180SleepPrice" placeholder="auto" value="' + esc(S.sleep.manualPrice) + '" inputmode="decimal"></label>',
        '  <label>ATR % manuel (si hors ligne)<input type="text" id="v180SleepAtr" placeholder="auto" value="' + esc(S.sleep.manualAtr) + '" inputmode="decimal"></label>',
        '</div>',
        '<div id="v180SleepBody">' + sleepBody() + '</div>',
        '</div>',
      ].join("");
    }
    function bindSleep(root) {
      const refresh = () => { const b = root.querySelector("#v180SleepBody"); if (b) b.innerHTML = sleepBody(); savePrefs(); };
      const on = (id, ev, fn) => { const el = root.querySelector("#" + id); if (el) el.addEventListener(ev, () => { fn(el.value); refresh(); }); };
      on("v180SleepLoss", "input", (v) => { S.sleep.maxLoss = v; });
      on("v180SleepCapital", "input", (v) => { S.sleep.capital = v; });
      on("v180SleepAsset", "change", (v) => { if (api.ASSETS.some((a) => a.instId === v)) S.sleep.instId = v; });
      on("v180SleepTf", "change", (v) => { S.sleep.atrTf = v === "4H" ? "4H" : "15m"; });
      on("v180SleepMult", "change", (v) => { S.sleep.mult = v; });
      on("v180SleepLev", "change", (v) => { const n = api.toNum(v); if (n !== null && n < 1) { S.sleep.lev = 1; const el = root.querySelector("#v180SleepLev"); if (el) el.value = "1"; } });
      on("v180SleepLev", "input", (v) => { S.sleep.lev = v; });
      on("v180SleepPrice", "input", (v) => { S.sleep.manualPrice = v; });
      on("v180SleepAtr", "input", (v) => { S.sleep.manualAtr = v; });
    }

    // ------------------------------------------------ Module 3 : Radar
    function radarHoldings() {
      const real = readMap(POS_KEY);
      const realList = Object.entries(real).filter(([, p]) => p && !p.isDemo);
      const demo = readMap(DEMO_POS_KEY);
      const demoList = Object.entries(demo);
      let src = S.radar.source;
      if (src === "auto") src = realList.length ? "positions" : (demoList.length ? "demo" : "quick");
      if (src === "positions" && !realList.length) src = "quick";
      if (src === "demo" && !demoList.length) src = "quick";
      if (src === "positions" || src === "demo") {
        const list = src === "positions" ? realList : demoList;
        return { src, holdings: list.map(([instId, p]) => ({ instId, weight: api.positionExposure(p) || 1 })) };
      }
      return { src: "quick", holdings: S.radar.quick.map((instId) => ({ instId, weight: 1 })) };
    }
    function radarBody() {
      const h = radarHoldings();
      const cm = candlesMap();
      const res = api.computeDiversificationRadar(h.holdings, cm.isFallback ? {} : cm.candles, S.radar.tf);
      const srcLbl = h.src === "positions" ? "Positions enregistrées" : (h.src === "demo" ? "Exemple fictif « Lucas » (isolé)" : "Sélection rapide (poids égaux)");
      const head = '<div class="v180-src">Source : <strong>' + esc(srcLbl) + '</strong> · rendements ' + esc(S.radar.tf) + (cm.isFallback ? ' · <strong>historique OKX indisponible (repli)</strong>' : ' · bougies OKX chargées') + '</div>';
      if (!res.rows.length) return head + '<p class="v180-note">' + esc(res.message) + '</p>';
      const gauge = (val, label, sub) => {
        const w = val === null ? 0 : Math.max(0, Math.min(100, val));
        return '<div class="v180-gauge-wrap"><div class="v180-gauge-head"><span>' + esc(label) + '</span><strong>' + (val === null ? 'Indéterminé' : esc(num(val, 0)) + ' %') + '</strong></div>' +
          '<div class="v180-gauge" role="meter" aria-valuemin="0" aria-valuemax="100" aria-valuenow="' + Math.round(w) + '" aria-label="' + esc(label) + '"><div class="v180-gauge-fill" style="width:' + w.toFixed(1) + '%"></div></div>' +
          (sub ? '<small>' + esc(sub) + '</small>' : '') + '</div>';
      };
      const rows = res.rows.map((r) => '<tr><td><strong>' + esc(r.symbol) + '</strong></td><td>' + esc(num(r.share * 100, 0)) + ' %</td><td>' +
        (r.insufficient ? '<span class="v170-badge neutral">Indéterminé — historique insuffisant</span>' : '<span>' + esc(num(r.corr, 2)) + '</span>' + (r.corr > api.HIGH_CORR ? ' <span class="v170-badge neutral">élevée (&gt; 0,70)</span>' : '')) +
        '</td><td>' + esc(String(r.n)) + '</td></tr>').join("");
      return head + [
        '<div class="v180-gauges">',
        gauge(res.medianCorrPct, "Corrélation médiane avec Bitcoin", res.medianCorr === null ? "" : "médiane des corrélations de Pearson calculables"),
        gauge(res.blockSharePct, "Part du portefeuille qui bouge en bloc avec BTC", res.blockSharePct === null ? "" : "pondération des actifs à corrélation > 0,70" + (res.coveredSharePct < 99.5 ? " (sur " + num(res.coveredSharePct, 0) + " % couverts)" : "")),
        '</div>',
        res.medianCorr === null ? '<div class="v170-banner info" style="display:block;margin-top:10px;"><strong>Indéterminé — historique insuffisant</strong></div>' : '',
        '<div class="v180-table-wrap"><table class="v180-table"><thead><tr><th>Actif</th><th>Poids</th><th>Corrélation avec BTC (' + esc(S.radar.tf) + ')</th><th>Rendements</th></tr></thead><tbody>' + rows + '</tbody></table></div>',
        res.alerts.map((a) => '<div class="v170-banner ' + (/^Indéterminé/.test(a) ? "info" : "warn") + '" style="display:block;margin-top:8px;">' + esc(a) + '</div>').join(""),
        '<p class="v180-note">Inventaire des inconnues : une corrélation passée ne décrit pas les chocs futurs ; les dépendances aux plateformes et au carnet ne sont pas mesurées ici. Constat descriptif, 0 signal.</p>',
      ].join("");
    }
    function renderRadar() {
      const real = Object.values(readMap(POS_KEY)).filter((p) => p && !p.isDemo).length;
      const demo = Object.keys(readMap(DEMO_POS_KEY)).length;
      const srcBtn = (k, lbl, dis) => '<button type="button" class="v170-btn sm' + (radarHoldings().src === k ? " active" : "") + '" data-v180-radar-src="' + k + '"' + (dis ? " disabled" : "") + '>' + esc(lbl) + '</button>';
      return [
        '<div class="v170-card v175-block v180-block" id="v180Radar">',
        '<div class="v170-card-head"><div><h2 class="v170-card-title">Radar de Fausse Diversification</h2>',
        '<p class="v170-card-short">Plusieurs cryptos peuvent cacher un seul risque : mesure de la corrélation historique de chaque actif avec Bitcoin et de la part du portefeuille qui a bougé en bloc avec lui.</p></div>',
        '<span class="v170-badge neutral">Descriptif · 0 signal</span></div>',
        '<div class="v175-scenarios">' + srcBtn("positions", "Mes positions (" + real + ")", !real) + srcBtn("demo", "Exemple fictif Lucas", !demo) + srcBtn("quick", "Sélection rapide") +
        '<span class="v180-sep"></span><button type="button" class="v170-btn sm' + (S.radar.tf === "4H" ? " active" : "") + '" data-v180-radar-tf="4H">4 h</button><button type="button" class="v170-btn sm' + (S.radar.tf === "1D" ? " active" : "") + '" data-v180-radar-tf="1D">1 jour</button></div>',
        '<div class="v180-quick">' + api.ASSETS.map((a) => '<label class="v180-qchip"><input type="checkbox" data-v180-quick="' + a.instId + '"' + (S.radar.quick.includes(a.instId) ? " checked" : "") + '> ' + esc(a.symbol) + '</label>').join("") + '</div>',
        '<div id="v180RadarBody">' + radarBody() + '</div>',
        '</div>',
      ].join("");
    }
    function rerenderRadar() {
      const el = document.getElementById("v180Radar");
      if (!el) return;
      const wrap = document.createElement("div");
      wrap.innerHTML = renderRadar();
      const node = wrap.firstElementChild;
      el.replaceWith(node);
      bindRadar(node);
    }
    function bindRadar(root) {
      root.querySelectorAll("[data-v180-radar-src]").forEach((b) => b.addEventListener("click", () => { S.radar.source = b.dataset.v180RadarSrc; rerenderRadar(); }));
      root.querySelectorAll("[data-v180-radar-tf]").forEach((b) => b.addEventListener("click", () => { S.radar.tf = b.dataset.v180RadarTf === "1D" ? "1D" : "4H"; rerenderRadar(); }));
      root.querySelectorAll("[data-v180-quick]").forEach((cb) => cb.addEventListener("change", () => {
        const id = cb.dataset.v180Quick;
        S.radar.quick = cb.checked ? S.radar.quick.concat(S.radar.quick.includes(id) ? [] : [id]) : S.radar.quick.filter((x) => x !== id);
        S.radar.source = "quick";
        rerenderRadar();
      }));
    }

    // ------------------------------------------------ Module 2 : Non-Trades
    function ntListHtml(list, demo, blind) {
      if (!list.length) return '<p class="v180-note">' + (demo ? "Aucun exemple chargé." : "Aucun non-trade enregistré pour le moment. Le bouton ci-dessus fige l'actif, le prix observé et votre motif.") + '</p>';
      return '<div class="v180-nt-list">' + list.map((e) => {
        const cur = demo && Number.isFinite(e.priceAfter) ? e.priceAfter : currentPrice(e.instId);
        const evo = api.observedEvolution(e, cur);
        const showEvo = !blind || e.revealed;
        const locked = blind && e.revealed === true; // O2 : verdict figé après révélation
        const dis = locked ? " disabled aria-disabled=\"true\"" : "";
        const rv = (k, lbl) => '<button type="button" class="v170-btn sm' + (e.review === k ? " active" + (k === "yes" ? " v180-ok-btn" : "") : "") + '" data-v180-review="' + esc(e.id) + '" data-v180-review-val="' + k + '" data-v180-demo="' + (demo ? "1" : "0") + '"' + dis + '>' + lbl + '</button>';
        const reviewTxt = e.review === "yes" ? '<span class="v180-ok-line inline">✓ discipline respectée (selon ma relecture)</span>' : (e.review === "no" ? 'discipline non respectée (selon ma relecture)' : (e.review === "unsure" ? 'je ne sais pas' : 'aucune relecture notée'));
        return [
          '<div class="v180-nt' + (demo ? " demo" : "") + '">',
          '  <div class="v180-nt-top"><strong>' + esc(e.symbol) + '</strong> <span class="v170-badge info">' + esc(e.reason) + '</span>' + (demo ? ' <span class="v170-badge neutral">Exemple fictif éducatif</span>' : '') + '<span class="v180-nt-date">' + esc(parisStamp(e.observedAt)) + '</span></div>',
          '  <div class="v180-nt-line">Prix observé au moment T : <strong>' + esc(fmtPx(e.priceAtObs)) + '</strong></div>',
          e.note ? '  <div class="v180-nt-note">« ' + esc(e.note) + ' »</div>' : '',
          blind && locked ? '  <div class="v180-nt-review v180-nt-locked"><span>Ma relecture (verrouillée après révélation) :</span> ' + reviewTxt + ' <span class="v170-badge neutral">🔒 Verdict verrouillé</span></div>'
          : blind ? '  <div class="v180-nt-review"><span>Ma discipline était-elle respectée ?</span>' + rv("yes", "Oui") + rv("no", "Non") + rv("unsure", "Je ne sais pas") + (e.review === "yes" ? ' <span class="v180-ok-line inline">✓ Relecture notée</span>' : '') + '</div>' : (e.review ? '  <div class="v180-nt-line">Relecture : ' + (e.review === "yes" ? '<span class="v180-ok-line inline">✓ discipline respectée (selon ma relecture)</span>' : (e.review === "no" ? 'discipline non respectée (selon ma relecture)' : 'je ne sais pas')) + '</div>' : ''),
          '  <div class="v180-nt-evo">' + (showEvo
            ? (evo.ok ? 'Évolution observée depuis T : prix ' + (demo ? 'fictif ultérieur' : 'actuel') + ' <strong>' + esc(fmtPx(evo.priceNow)) + '</strong> · <strong class="' + (evo.changePct > 0 ? "v170-pos-val" : "") + '">' + esc(fmtPct(evo.changePct, 2, true)) + '</strong> <small>(constat, sans jugement)</small>' : esc(evo.message))
            : '<span class="v180-masked">Prix actuel et écart depuis l\'observation masqués (relecture à l\'aveugle)</span> <button type="button" class="v170-btn sm" data-v180-reveal="' + esc(e.id) + '" data-v180-demo="' + (demo ? "1" : "0") + '">Révéler l\'évolution observée</button>') + '</div>',
          demo ? '' : '  <button type="button" class="v180-nt-del" data-v180-nt-del="' + esc(e.id) + '" aria-label="Retirer ce non-trade">Retirer</button>',
          '</div>',
        ].join("");
      }).join("") + '</div>';
    }
    function ntBody() {
      const list = api.readList(NONTRADES_KEY);
      const demo = S.showDemoNt ? api.readList(NONTRADES_DEMO_KEY) : [];
      const sum = api.summarizeNonTrades(list);
      return [
        '<div class="v180-nt-toolbar">',
        '  <label class="v180-toggle"><input type="checkbox" id="v180BlindToggle"' + (S.blind ? " checked" : "") + '> Mode « Relecture à l\'aveugle »</label>',
        '  <span class="v170-badge neutral">' + sum.count + ' non-trade' + (sum.count > 1 ? "s" : "") + ' · ' + sum.reviewed + ' relu' + (sum.reviewed > 1 ? "s" : "") + '</span>',
        '</div>',
        S.blind ? '<div class="v170-banner info" style="display:block;margin-bottom:10px;">Relecture à l\'aveugle : le résultat est masqué pour relire uniquement votre raisonnement initial.</div>' : '',
        ntListHtml(list, false, S.blind),
        demo.length ? '<h3 class="v180-sub">Exemple fictif éducatif (isolé, jamais mélangé à vos entrées)</h3>' + ntListHtml(demo, true, S.blind) : '',
      ].join("");
    }
    function renderNonTrades() {
      const price = currentPrice(S.sleep.instId);
      return [
        '<div class="v170-card v175-block v180-block" id="v180NonTrades">',
        '<div class="v170-card-head"><div><h2 class="v170-card-title">Journal des « Non-Trades » (Anti-FOMO)</h2>',
        '<p class="v170-card-short">Gardez la trace des séances où vous avez hésité puis laissé passer, avec votre motif. Plus tard, relisez votre raisonnement à l\'aveugle, sans connaître la suite.</p></div>',
        '<span class="v170-badge neutral">100 % local · jamais synchronisé</span></div>',
        '<div class="v180-form">',
        '  <label>Actif<select id="v180NtAsset">' + api.ASSETS.map((a) => '<option value="' + a.instId + '"' + (a.instId === S.sleep.instId ? " selected" : "") + '>' + esc(a.symbol) + '</option>').join("") + '</select></label>',
        '  <label>Motif<select id="v180NtReason">' + api.NONTRADE_REASONS.map((r) => '<option value="' + esc(r) + '">' + esc(r) + '</option>').join("") + '</select></label>',
        '  <label>Prix observé (vide = prix actuel)<input type="text" id="v180NtPrice" placeholder="' + esc(price === null ? "Donnée indisponible" : "auto") + '" inputmode="decimal"></label>',
        '  <label class="wide">Note courte<input type="text" id="v180NtNote" maxlength="200" placeholder="Pourquoi ai-je laissé passer ?"></label>',
        '</div>',
        '<div class="v175-scenarios"><button type="button" class="v170-btn primary" id="v180NtAdd">✋ J\'ai hésité mais j\'ai laissé passer</button>',
        '<button type="button" class="v170-btn sm" id="v180NtDemo">' + (S.showDemoNt ? "Masquer l'exemple fictif éducatif" : "Voir l'exemple fictif éducatif") + '</button>',
        '<span class="v180-code-err" id="v180NtErr" role="status"></span></div>',
        '<div id="v180NtBody">' + ntBody() + '</div>',
        '</div>',
      ].join("");
    }
    function refreshNt() { const b = document.getElementById("v180NtBody"); if (b) { b.innerHTML = ntBody(); bindNtBody(b); } }
    function ntKey(demo) { return demo ? NONTRADES_DEMO_KEY : NONTRADES_KEY; }
    function bindNtBody(b) {
      if (!b) return;
      const t = b.querySelector("#v180BlindToggle");
      if (t) t.addEventListener("change", () => { S.blind = t.checked; savePrefs(); refreshNt(); });
      b.querySelectorAll("[data-v180-review]").forEach((btn) => btn.addEventListener("click", () => {
        const k = ntKey(btn.dataset.v180Demo === "1");
        const cur = api.readList(k).find((x) => x && String(x.id) === String(btn.dataset.v180Review));
        if (btn.disabled || (cur && cur.revealed === true && S.blind)) return; // O2
        api.writeJson(k, api.setNonTradeReview(api.readList(k), btn.dataset.v180Review, btn.dataset.v180ReviewVal));
        refreshNt();
      }));
      b.querySelectorAll("[data-v180-reveal]").forEach((btn) => btn.addEventListener("click", () => {
        const k = ntKey(btn.dataset.v180Demo === "1");
        api.writeJson(k, api.markRevealed(api.readList(k), btn.dataset.v180Reveal));
        refreshNt();
      }));
      b.querySelectorAll("[data-v180-nt-del]").forEach((btn) => btn.addEventListener("click", () => {
        api.writeJson(NONTRADES_KEY, api.removeNonTrade(api.readList(NONTRADES_KEY), btn.dataset.v180NtDel));
        refreshNt();
      }));
    }
    function bindNonTrades(root) {
      const add = root.querySelector("#v180NtAdd");
      if (add) add.addEventListener("click", () => {
        const instId = root.querySelector("#v180NtAsset").value;
        const manual = api.toNum(root.querySelector("#v180NtPrice").value);
        const price = manual !== null ? manual : currentPrice(instId);
        const r = api.createNonTradeEntry({ instId, priceAtObs: price, reason: root.querySelector("#v180NtReason").value, note: root.querySelector("#v180NtNote").value });
        const err = root.querySelector("#v180NtErr");
        if (!r.ok) { if (err) err.textContent = r.error; return; }
        if (err) err.textContent = "";
        api.writeJson(NONTRADES_KEY, api.addNonTrade(api.readList(NONTRADES_KEY), r.entry));
        root.querySelector("#v180NtNote").value = "";
        root.querySelector("#v180NtPrice").value = "";
        refreshNt();
      });
      const demo = root.querySelector("#v180NtDemo");
      if (demo) demo.addEventListener("click", () => {
        S.showDemoNt = !S.showDemoNt;
        if (S.showDemoNt && !api.readList(NONTRADES_DEMO_KEY).length) api.writeJson(NONTRADES_DEMO_KEY, api.getDemoNonTrades());
        demo.textContent = S.showDemoNt ? "Masquer l'exemple fictif éducatif" : "Voir l'exemple fictif éducatif";
        refreshNt();
      });
      bindNtBody(root.querySelector("#v180NtBody"));
    }

    // ------------------------------------------------ Module 4 : Révélateur
    function codeNav() {
      return '<div class="v180-code-nav">' + Object.keys(api.CODES).map((c) => '<button type="button" class="v180-chip' + (S.code === c ? " active" : "") + '" data-v180-modal-code="' + c + '">' + c + ' · ' + esc(api.CODES[c].style) + '</button>').join("") + '</div>';
    }
    function expHtml() {
      return S.code === "P01" ? p01Html() : S.code === "P02" ? p02Html() : S.code === "P03" ? p03Html() : S.code === "P04" ? p04Html() : p05Html();
    }
    function p01Html() {
      const r = api.p01DcaAverage(S.p01Fee);
      return [
        '<p class="v180-exp-q">Deux versements de 100 € fictifs : le premier à 100 €, le second à 50 €. Le prix moyen est-il de 75 € ?</p>',
        '<div class="v180-kpis"><div class="v180-kpi"><span>Moyenne des prix (intuition)</span><strong>(100 + 50) / 2 = 75 €</strong></div>',
        '<div class="v180-kpi"><span>Unités obtenues</span><strong>' + esc(num(r.units, 0)) + '</strong><small>1 + 2 unités</small></div>',
        '<div class="v180-kpi accent"><span>Coût moyen réel hors frais</span><strong>' + esc(fmtEurFictif(r.realAverage)) + '</strong><small>200 € / 3 unités</small></div>',
        '<div class="v180-kpi accent"><span>Coût moyen avec frais</span><strong>' + esc(fmtEurFictif(r.averageWithFees)) + '</strong><small>frais totaux ' + esc(fmtEurFictif(r.feesTotal)) + '</small></div></div>',
        '<label class="v175-slider-lbl" for="v180P01Fee">Frais totaux ajoutés : <strong>' + esc(fmtEurFictif(S.p01Fee)) + '</strong> (0 à 2 €, soit 0 à 1 € par versement)</label>',
        '<input type="range" id="v180P01Fee" class="v170-slider" min="0" max="2" step="0.5" value="' + S.p01Fee + '">',
        '<p class="v180-note">À montant fixe, le versement fait au prix le plus bas obtient plus d\'unités : le coût moyen réel est une moyenne pondérée par les unités, pas la moyenne des prix.</p>',
      ].join("");
    }
    function p02Html() {
      const r = api.p02PercentTrap(S.p02Drop);
      return [
        '<p class="v180-exp-q">Une baisse de ' + esc(num(r.dropPct, 0)) + ' % puis une hausse de même pourcentage : revient-on au départ ?</p>',
        '<div class="v175-scenarios"><button type="button" class="v170-btn sm' + (S.p02Mode === "same" ? " active" : "") + '" data-v180-p02-mode="same">Même pourcentage</button><button type="button" class="v170-btn sm' + (S.p02Mode === "back" ? " active" : "") + '" data-v180-p02-mode="back">Revenir au départ</button></div>',
        '<div class="v180-kpis"><div class="v180-kpi"><span>Départ fictif</span><strong>100 €</strong></div>',
        '<div class="v180-kpi"><span>Après −' + esc(num(r.dropPct, 0)) + ' %</span><strong>' + esc(fmtEurFictif(r.afterDrop)) + '</strong></div>',
        S.p02Mode === "same"
          ? '<div class="v180-kpi accent"><span>Puis +' + esc(num(r.dropPct, 0)) + ' % (même pourcentage)</span><strong>' + esc(fmtEurFictif(r.sameRebound)) + '</strong><small>il manque ' + esc(fmtEurFictif(r.lossAfterSameRebound)) + ' pour revenir à 100 €</small></div>'
          : '<div class="v180-kpi accent"><span>Hausse nécessaire pour revenir à 100 €</span><strong>+' + esc(num(r.neededPct, 2)) + ' %</strong><small>depuis ' + esc(fmtEurFictif(r.afterDrop)) + '</small></div>',
        '</div>',
        '<label class="v175-slider-lbl" for="v180P02Drop">Baisse initiale : <strong>−' + esc(num(r.dropPct, 0)) + ' %</strong></label>',
        '<input type="range" id="v180P02Drop" class="v170-slider" min="10" max="80" step="5" value="' + S.p02Drop + '">',
        '<p class="v180-note">Les pourcentages ne s\'additionnent pas : la hausse se calcule sur un montant déjà réduit.</p>',
      ].join("");
    }
    function bookSvg(book, qty) {
      const levels = book === "A" ? [{ q: 10, l: "meilleur prix" }, { q: 10, l: "+0,50" }] : [{ q: 2, l: "meilleur prix" }, { q: 8, l: "+0,50" }];
      const maxQ = 12;
      let y = 30;
      const parts = ['<svg viewBox="0 0 260 120" class="v180-book" role="img" aria-label="Carnet fictif ' + book + '">', '<text x="8" y="18" class="v180-svg-t">Carnet ' + book + ' (fictif)</text>'];
      let cum = 0;
      levels.forEach((lv, i) => {
        const w = S.p03HideDepth ? 120 : Math.max(8, lv.q / maxQ * 150);
        const filled = Math.max(0, Math.min(lv.q, qty - cum));
        cum += lv.q;
        parts.push('<rect x="8" y="' + y + '" width="' + w + '" height="26" rx="4" fill="' + (i === 0 ? "#0284C7" : "#4F46E5") + '" opacity="0.85"></rect>');
        if (!S.p03HideDepth && filled > 0) parts.push('<rect x="8" y="' + y + '" width="' + Math.max(2, filled / maxQ * 150) + '" height="26" rx="4" fill="#0F172A" opacity="0.18"></rect>');
        parts.push('<text x="' + (w + 14) + '" y="' + (y + 17) + '" class="v180-svg-s">' + (S.p03HideDepth ? "? unités" : lv.q + " unités") + ' · ' + lv.l + '</text>');
        y += 36;
      });
      parts.push("</svg>");
      return parts.join("");
    }
    function p03Html() {
      const r = api.p03Compare(S.p03Qty);
      const cell = (x) => x.ok ? '<strong>' + esc(fmtEurFictif(x.costRt)) + '</strong><small>base ' + esc(fmtEurFictif(x.baseCost)) + ' + effet de profondeur ' + esc(fmtEurFictif(x.slippageRt)) + '</small>' : '<strong class="v180-indet">' + esc(x.message) + '</strong><small>le carnet fictif ne contient pas ' + esc(num(x.qty, 0)) + ' unités</small>';
      return [
        '<p class="v180-exp-q">Même prix affiché, même spread, mêmes frais : pourquoi le coût aller-retour estimé diffère-t-il ?</p>',
        '<div class="v180-books">' + bookSvg("A", S.p03Qty) + bookSvg("B", S.p03Qty) + '</div>',
        '<div class="v180-kpis"><div class="v180-kpi accent"><span>Coût aller-retour estimé · Carnet A · ' + esc(num(S.p03Qty, 0)) + ' unités</span>' + cell(r.A) + '</div>',
        '<div class="v180-kpi accent"><span>Coût aller-retour estimé · Carnet B · ' + esc(num(S.p03Qty, 0)) + ' unités</span>' + cell(r.B) + '</div></div>',
        '<label class="v175-slider-lbl" for="v180P03Qty">Quantité : <strong>' + esc(num(S.p03Qty, 0)) + ' unités</strong></label>',
        '<input type="range" id="v180P03Qty" class="v170-slider" min="2" max="12" step="1" value="' + S.p03Qty + '">',
        '<div class="v175-scenarios"><button type="button" class="v170-btn sm' + (S.p03HideDepth ? " active" : "") + '" id="v180P03Hide">' + (S.p03HideDepth ? "Afficher la profondeur" : "Masquer la profondeur du carnet") + '</button></div>',
        '<p class="v180-note">Inventaire des inconnues : quand la quantité dépasse la profondeur connue, le coût devient « Indéterminé » plutôt qu\'un chiffre inventé.</p>',
      ].join("");
    }
    function pathSvg(path, label, common, color) {
      const amp = Math.max.apply(null, path) - Math.min.apply(null, path);
      const lo = common ? 99.5 : Math.min.apply(null, path) - amp * 0.35;
      const hi = common ? 105.5 : Math.max.apply(null, path) + amp * 0.35;
      const xs = [40, 150, 260];
      const y = (v) => 122 - (v - lo) / (hi - lo) * 92;
      const pts = path.map((v, i) => xs[i] + "," + y(v).toFixed(1)).join(" ");
      return '<svg viewBox="0 0 300 140" class="v180-book" role="img" aria-label="' + esc(label) + '"><text x="8" y="16" class="v180-svg-t">' + esc(label) + '</text><polyline points="' + pts + '" fill="none" stroke="' + color + '" stroke-width="3"></polyline>' +
        path.map((v, i) => '<circle cx="' + xs[i] + '" cy="' + y(v).toFixed(1) + '" r="4" fill="' + color + '"></circle><text x="' + xs[i] + '" y="' + (y(v) - 9).toFixed(1) + '" text-anchor="middle" class="v180-svg-s">' + esc(num(v, v % 1 ? 2 : 0)) + '</text>').join("") + '</svg>';
    }
    function p04Html() {
      const r = api.p04Kaufman2D();
      const common = S.p04Scale === "common";
      return [
        '<p class="v180-exp-q">Deux trajets qui partent de 100 et reviennent à 100 : se ressemblent-ils vraiment ?</p>',
        '<div class="v175-scenarios"><button type="button" class="v170-btn sm' + (!common ? " active" : "") + '" data-v180-p04="individual">Échelles individuelles</button><button type="button" class="v170-btn sm' + (common ? " active" : "") + '" data-v180-p04="common">Échelle commune</button></div>',
        '<div class="v180-books">' + pathSvg(r.pathA, "Trajet A : 100 → 100,10 → 100", common, "#0284C7") + pathSvg(r.pathB, "Trajet B : 100 → 105 → 100", common, "#4F46E5") + '</div>',
        '<div class="v180-kpis"><div class="v180-kpi"><span>Ratio de Kaufman · A</span><strong>' + esc(num(r.kaufmanA, 2)) + '</strong></div>',
        '<div class="v180-kpi"><span>Ratio de Kaufman · B</span><strong>' + esc(num(r.kaufmanB, 2)) + '</strong></div>',
        '<div class="v180-kpi accent"><span>Amplitude des clôtures · A</span><strong>' + esc(num(r.ampA, 2)) + '</strong></div>',
        '<div class="v180-kpi accent"><span>Amplitude des clôtures · B</span><strong>' + esc(num(r.ampB, 2)) + '</strong><small>×' + esc(num(r.ampRatio, 0)) + ' par rapport à A</small></div></div>',
        '<p class="v180-note">Lecture 2D : le ratio de Kaufman mesure l\'efficacité directionnelle d\'un trajet, pas son amplitude. Deux trajets à 0 peuvent avoir des amplitudes très différentes ; une échelle individuelle masque cet écart.</p>',
      ].join("");
    }
    function p05Html() {
      const r = api.p05OutcomeBias(S.p05Outcome);
      if (!S.p05Judged) {
        return [
          '<p class="v180-exp-q">Avant la séance, la limite personnelle fictive était de 50 €, frais inclus. Sous choc simulé : perte de 45 € + frais estimés 8 €. La règle a-t-elle été respectée ?</p>',
          '<p class="v180-note">Le résultat de la séance est masqué : formulez votre jugement avant de le découvrir.</p>',
          '<div class="v175-scenarios"><button type="button" class="v170-btn primary" id="v180P05Judge">J\'ai noté mon jugement — révéler le résultat</button></div>',
        ].join("");
      }
      return [
        '<div class="v180-kpis"><div class="v180-kpi"><span>Limite personnelle fictive</span><strong>' + esc(fmtEurFictif(r.limit, 0)) + '</strong></div>',
        '<div class="v180-kpi"><span>Perte sous choc + frais estimés</span><strong>' + esc(fmtEurFictif(r.shockLoss, 0)) + ' + ' + esc(fmtEurFictif(r.fees, 0)) + ' = ' + esc(fmtEurFictif(r.netShock, 0)) + '</strong></div>',
        '<div class="v180-kpi accent"><span>Risque net estimé vs limite</span><strong>Dépassée de ' + esc(fmtEurFictif(r.exceededBy, 0)) + '</strong></div>',
        '<div class="v180-kpi"><span>Résultat révélé de la séance</span><strong class="' + (r.outcome > 0 ? "v170-pos-val" : "") + '">' + (r.outcome > 0 ? "+" : "−") + esc(fmtEurFictif(Math.abs(r.outcome), 0)) + '</strong></div></div>',
        '<div class="v175-scenarios"><button type="button" class="v170-btn sm' + (S.p05Outcome === "gain" ? " active" : "") + '" data-v180-p05="gain">Résultat +31 €</button><button type="button" class="v170-btn sm' + (S.p05Outcome === "loss" ? " active" : "") + '" data-v180-p05="loss">Résultat −31 €</button><button type="button" class="v170-btn sm" id="v180P05Reset">Masquer à nouveau</button></div>',
        '<div class="v170-banner warn" style="display:block;"><strong>Constat :</strong> la limite était dépassée de ' + esc(fmtEurFictif(r.exceededBy, 0)) + ' dans les deux cas, que la séance finisse à +31 € ou à −31 €. Le résultat ne dit pas si la règle a été respectée (biais de résultat).</div>',
      ].join("");
    }
    function modalHtml() {
      const c = api.CODES[S.code];
      return [
        '<div class="v180-modal-card" role="dialog" aria-modal="true" aria-labelledby="v180ModalTitle">',
        '<div class="v180-modal-head"><div><div class="v180-modal-kicker">PRISM Révélateur · ' + esc(c.code) + ' · ' + esc(c.style) + '</div><h2 id="v180ModalTitle">' + esc(c.title) + '</h2></div>',
        '<button type="button" class="v170-btn sm" id="v180ModalClose" aria-label="Fermer">✕ Fermer</button></div>',
        codeNav(),
        '<div class="v180-fictif"><span class="v170-badge neutral">Exemple fictif éducatif · montants en €</span></div>',
        '<div class="v180-exp" id="v180ExpBody">' + expHtml() + '</div>',
        '<div class="v180-modal-notices">' + api.MANDATORY_NOTICES.map((n) => '<p>• ' + esc(n) + '</p>').join("") + '</div>',
        '</div>',
      ].join("");
    }
    function ensureModal() {
      let m = document.getElementById("v180Modal");
      if (!m) {
        m = document.createElement("div");
        m.id = "v180Modal";
        m.className = "v180-modal";
        m.hidden = true;
        document.body.appendChild(m);
        m.addEventListener("click", (e) => { if (e.target === m) closeCode(); });
        document.addEventListener("keydown", (e) => { if (e.key === "Escape" && !m.hidden) closeCode(); });
      }
      return m;
    }
    function renderModal() {
      const m = ensureModal();
      if (!S.code) { m.hidden = true; m.innerHTML = ""; document.body.classList.remove("v180-modal-open"); return; }
      m.innerHTML = modalHtml();
      m.hidden = false;
      document.body.classList.add("v180-modal-open");
      bindModal(m);
    }
    function refreshExp(m) {
      const body = m.querySelector("#v180ExpBody");
      if (!body) return;
      body.innerHTML = expHtml();
      bindExp(m);
    }
    function bindModal(m) {
      const close = m.querySelector("#v180ModalClose");
      if (close) close.addEventListener("click", closeCode);
      m.querySelectorAll("[data-v180-modal-code]").forEach((b) => b.addEventListener("click", () => openCode(b.dataset.v180ModalCode)));
      bindExp(m);
    }
    function bindExp(m) {
      const re = () => refreshExp(m);
      const p01 = m.querySelector("#v180P01Fee");
      if (p01) p01.addEventListener("input", () => { S.p01Fee = Number(p01.value) || 0; re(); const s = m.querySelector("#v180P01Fee"); if (s) s.focus(); });
      const p02 = m.querySelector("#v180P02Drop");
      if (p02) p02.addEventListener("input", () => { S.p02Drop = Number(p02.value) || 50; re(); const s = m.querySelector("#v180P02Drop"); if (s) s.focus(); });
      m.querySelectorAll("[data-v180-p02-mode]").forEach((b) => b.addEventListener("click", () => { S.p02Mode = b.dataset.v180P02Mode; re(); }));
      const p03 = m.querySelector("#v180P03Qty");
      if (p03) p03.addEventListener("input", () => { S.p03Qty = Number(p03.value) || 2; re(); const s = m.querySelector("#v180P03Qty"); if (s) s.focus(); });
      const p03h = m.querySelector("#v180P03Hide");
      if (p03h) p03h.addEventListener("click", () => { S.p03HideDepth = !S.p03HideDepth; re(); });
      m.querySelectorAll("[data-v180-p04]").forEach((b) => b.addEventListener("click", () => { S.p04Scale = b.dataset.v180P04; re(); }));
      const judge = m.querySelector("#v180P05Judge");
      if (judge) judge.addEventListener("click", () => { S.p05Judged = true; re(); });
      const reset = m.querySelector("#v180P05Reset");
      if (reset) reset.addEventListener("click", () => { S.p05Judged = false; re(); });
      m.querySelectorAll("[data-v180-p05]").forEach((b) => b.addEventListener("click", () => { S.p05Outcome = b.dataset.v180P05; re(); }));
    }
    function openCode(code) {
      const c = api.normalizeCode(code);
      if (!c) return false;
      S.code = c;
      renderModal();
      return true;
    }
    function closeCode() { S.code = null; renderModal(); }

    // ------------------------------------------------ Guide : bloc codes
    function ensureGuideCodes() {
      const pane = document.getElementById("v170-pane-guide");
      if (!pane || document.getElementById("v180GuideCodes")) return;
      const el = document.createElement("div");
      el.id = "v180GuideCodes";
      el.className = "v170-card v175-block v180-block";
      el.innerHTML = '<div class="v170-card-head"><div><h2 class="v170-card-title">Codes Vidéo PRISM Révélateur</h2><p class="v170-card-short">Un code cité dans une vidéo ouvre directement l\'expérience correspondante (données fictives éducatives, hors ligne).</p></div><span class="v170-badge neutral">P01 – P05</span></div>' +
        '<div class="v180-guide-codes">' + Object.keys(api.CODES).map((c) => '<button type="button" class="v180-guide-code" data-v180-code="' + c + '"><strong>' + c + '</strong><span>' + esc(api.CODES[c].style) + '</span><small>' + esc(api.CODES[c].title) + '</small></button>').join("") + '</div>';
      pane.appendChild(el);
      el.querySelectorAll("[data-v180-code]").forEach((b) => b.addEventListener("click", () => openCode(b.dataset.v180Code)));
    }

    // ------------------------------------------------ Injection
    function inject(paneId, id, html, binder) {
      const pane = document.getElementById(paneId);
      if (!pane || document.getElementById(id)) return;
      const wrap = document.createElement("div");
      wrap.innerHTML = html;
      const node = wrap.firstElementChild;
      pane.appendChild(node);
      binder(node);
    }
    function ensureModules() {
      if (!document.getElementById("v170Shell")) return;
      ensureStyleQuestion();
      inject("v170-pane-analyses", "v180Sleep", renderSleep(), bindSleep);
      inject("v170-pane-analyses", "v180Radar", renderRadar(), bindRadar);
      inject("v170-pane-guard", "v180NonTrades", renderNonTrades(), bindNonTrades);
      ensureGuideCodes();
    }
    let scheduled = false;
    function schedule() {
      if (scheduled) return;
      scheduled = true;
      requestAnimationFrame(() => {
        scheduled = false;
        ensureModules();
        const ae = document.activeElement;
        const sb = document.getElementById("v180SleepBody");
        if (sb && !(ae && ae.closest && ae.closest("#v180Sleep"))) sb.innerHTML = sleepBody();
        const rb = document.getElementById("v180RadarBody");
        if (rb && !(ae && ae.closest && ae.closest("#v180Radar"))) rb.innerHTML = radarBody();
      });
    }
    let urlHandled = false;
    function handleUrlCode() {
      if (urlHandled) return;
      urlHandled = true;
      const c = api.codeFromSearch(window.location.search) || api.normalizeCode(String(window.location.hash || "").replace(/^#/, ""));
      if (c) openCode(c);
    }
    function boot() {
      ensureModules();
      const shell = document.getElementById("v170Shell");
      if (shell) {
        new MutationObserver(schedule).observe(shell, { childList: true, subtree: true });
        handleUrlCode();
      } else {
        const mo = new MutationObserver(() => {
          const s = document.getElementById("v170Shell");
          if (s) { mo.disconnect(); ensureModules(); handleUrlCode(); new MutationObserver(schedule).observe(s, { childList: true, subtree: true }); }
        });
        mo.observe(document.body, { childList: true });
      }
      window.addEventListener("prism:positions-updated", () => setTimeout(rerenderRadar, 0));
    }
    Object.assign(api, { ensureModules, openCode, closeCode });
    if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", () => setTimeout(boot, 0));
    else setTimeout(boot, 0);
  }

  // ================================================================== Interface (navigateur uniquement)
  if (typeof window !== "undefined" && typeof document !== "undefined") {
    installUi(api);
  }
  return api;
});
