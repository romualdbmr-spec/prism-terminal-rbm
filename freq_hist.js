/* PRISM Terminal v0.5.5 — Fréquence historique constatée (lecture seule, strictement descriptif)
 * Garde-fous méthodologiques Victor :
 * - Bougies fermées uniquement (exclusion bougie en cours)
 * - Préchauffage >= 100 premières barres, exclusion des H dernières barres fermées
 * - Régimes figés : EMA 20 > EMA 50 / EMA 20 < EMA 50 (inégalités strictes) × RSI 14 Wilder (<=30 / 30–70 / >=70)
 * - Horizon figé H = 3 ou H = 5, échantillonnage non chevauchant (saut t + H)
 * - Continuité temporelle exacte : ts[t + H] - ts[t] === H * tfMs
 * - Seuil minimal strict N >= 30 (en dessous : aucun pourcentage, aucune médiane, aucun Q25–Q75)
 * - IC 95 % de Wilson, variations === 0 traitées séparément (jamais comptées en hausse)
 */
(function (root, factory) {
  const api = factory();
  if (typeof module !== "undefined" && module.exports) {
    module.exports = api;
  }
  if (root && typeof root === "object") {
    root.PrismFreqHist = api;
  }
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  const ALLOWED_TFS_MS = Object.freeze({
    "15m": 15 * 60 * 1000,
    "1H": 60 * 60 * 1000,
    "4H": 4 * 60 * 60 * 1000,
    "1D": 24 * 60 * 60 * 1000
  });
  const ALLOWED_HORIZONS = Object.freeze([3, 5]);
  const MIN_SAMPLE_SIZE = 30;
  const WARMUP_BARS = 100;
  const EMA_FAST = 20;
  const EMA_SLOW = 50;
  const RSI_PERIOD = 14;
  const WILSON_Z_95 = 1.959963984540054;

  function calcEMA(values, period) {
    const out = new Array(values.length).fill(null);
    if (values.length < period) return out;
    let sum = 0;
    for (let i = 0; i < period; i++) sum += values[i];
    let prev = sum / period;
    out[period - 1] = prev;
    const k = 2 / (period + 1);
    for (let i = period; i < values.length; i++) {
      prev = values[i] * k + prev * (1 - k);
      out[i] = prev;
    }
    return out;
  }

  function calcRSIWilder(closes, period = RSI_PERIOD) {
    const out = new Array(closes.length).fill(null);
    if (closes.length <= period) return out;
    let gainSum = 0, lossSum = 0;
    for (let i = 1; i <= period; i++) {
      const diff = closes[i] - closes[i - 1];
      if (diff >= 0) gainSum += diff;
      else lossSum -= diff;
    }
    let avgGain = gainSum / period;
    let avgLoss = lossSum / period;
    out[period] = avgLoss === 0 ? (avgGain === 0 ? 50 : 100) : 100 - 100 / (1 + avgGain / avgLoss);
    for (let i = period + 1; i < closes.length; i++) {
      const diff = closes[i] - closes[i - 1];
      const gain = diff > 0 ? diff : 0;
      const loss = diff < 0 ? -diff : 0;
      avgGain = (avgGain * (period - 1) + gain) / period;
      avgLoss = (avgLoss * (period - 1) + loss) / period;
      out[i] = avgLoss === 0 ? (avgGain === 0 ? 50 : 100) : 100 - 100 / (1 + avgGain / avgLoss);
    }
    return out;
  }

  function wilsonCI95(k, n) {
    if (!Number.isFinite(k) || !Number.isFinite(n) || n <= 0 || k < 0 || k > n) {
      return { lowPct: null, highPct: null };
    }
    const z = WILSON_Z_95;
    const z2 = z * z;
    const p = k / n;
    const denom = 1 + z2 / n;
    const center = (p + z2 / (2 * n)) / denom;
    const half = (z * Math.sqrt((p * (1 - p) + z2 / (4 * n)) / n)) / denom;
    return {
      lowPct: k === 0 ? 0 : Math.max(0, center - half) * 100,
      highPct: k === n ? 100 : Math.min(1, center + half) * 100
    };
  }

  function quantileSorted(sorted, q) {
    if (!sorted.length) return null;
    if (sorted.length === 1) return sorted[0];
    const pos = (sorted.length - 1) * q;
    const lo = Math.floor(pos);
    const hi = Math.ceil(pos);
    const frac = pos - lo;
    return sorted[lo] + (sorted[hi] - sorted[lo]) * frac;
  }

  function classifyRegime(ema20, ema50, rsi14) {
    if (!Number.isFinite(ema20) || !Number.isFinite(ema50) || !Number.isFinite(rsi14)) return null;
    if (ema20 === ema50) return null; // inégalité stricte obligatoire
    const trend = ema20 > ema50 ? "EMA_GT" : "EMA_LT";
    let rsiZone;
    let rsiLabel;
    if (rsi14 <= 30) {
      rsiZone = "RSI_LE_30";
      rsiLabel = "RSI ≤ 30";
    } else if (rsi14 >= 70) {
      rsiZone = "RSI_GE_70";
      rsiLabel = "RSI ≥ 70";
    } else {
      rsiZone = "RSI_30_70";
      rsiLabel = "RSI 30–70";
    }
    const trendLabel = trend === "EMA_GT" ? "EMA 20 > EMA 50" : "EMA 20 < EMA 50";
    return {
      key: trend + "|" + rsiZone,
      trend,
      rsiZone,
      label: trendLabel + " · " + rsiLabel
    };
  }

  function toMs(ts) {
    const num = Number(ts);
    if (!Number.isFinite(num) || num <= 0) return NaN;
    return num > 1e12 ? Math.round(num) : Math.round(num * 1000);
  }

  function isValidCandle(c) {
    if (!c || typeof c !== "object") return false;
    const tMs = toMs(c.time);
    if (!Number.isFinite(tMs) || tMs <= 0) return false;
    const cl = Number(c.close);
    if (!Number.isFinite(cl) || cl <= 0) return false;
    if (c.open !== undefined && (!Number.isFinite(Number(c.open)) || Number(c.open) <= 0)) return false;
    if (c.high !== undefined && (!Number.isFinite(Number(c.high)) || Number(c.high) <= 0)) return false;
    if (c.low !== undefined && (!Number.isFinite(Number(c.low)) || Number(c.low) <= 0)) return false;
    return true;
  }

  function formatParisDayMonth(ms, includeYear) {
    const opts = includeYear
      ? { timeZone: "Europe/Paris", day: "2-digit", month: "2-digit", year: "2-digit" }
      : { timeZone: "Europe/Paris", day: "2-digit", month: "2-digit" };
    return new Intl.DateTimeFormat("fr-FR", opts).format(new Date(ms));
  }

  function buildDisclaimer(windowStartMs, windowEndMs, totalClosedBars) {
    if (!Number.isFinite(windowStartMs) || !Number.isFinite(windowEndMs) || !totalClosedBars) {
      return "Constat historique brut (hors frais, glissement et funding) — pas une probabilité future, pas un signal.";
    }
    const yStart = new Intl.DateTimeFormat("en-US", { timeZone: "Europe/Paris", year: "numeric" }).format(new Date(windowStartMs));
    const yEnd = new Intl.DateTimeFormat("en-US", { timeZone: "Europe/Paris", year: "numeric" }).format(new Date(windowEndMs));
    const diffYear = yStart !== yEnd;
    const d1 = formatParisDayMonth(windowStartMs, diffYear);
    const d2 = formatParisDayMonth(windowEndMs, diffYear);
    return `Constat historique brut (hors frais, glissement et funding) du ${d1} au ${d2} (${totalClosedBars} bougies) — pas une probabilité future, pas un signal.`;
  }

  function computeHistoricalFrequency(rawCandles, tf, horizon = 3) {
    const H = Number(horizon);
    if (!ALLOWED_HORIZONS.includes(H)) {
      throw new Error("Horizon non autorisé (uniquement H = 3 ou H = 5).");
    }
    const tfMs = ALLOWED_TFS_MS[tf];
    if (!tfMs) {
      return {
        status: "unsupported_tf",
        sufficient: false,
        tf,
        horizon: H,
        n: 0,
        regime: null,
        totalClosedBars: 0,
        windowStartMs: null,
        windowEndMs: null,
        disclaimer: buildDisclaimer(null, null, 0),
        upCount: 0, downCount: 0, equalCount: 0,
        upPct: null, downPct: null, equalPct: null,
        wilsonLowPct: null, wilsonHighPct: null,
        medianPct: null, q25Pct: null, q75Pct: null
      };
    }

    if (!Array.isArray(rawCandles) || rawCandles.length < 2) {
      return {
        status: "insufficient_history",
        sufficient: false,
        tf,
        horizon: H,
        n: 0,
        regime: null,
        totalClosedBars: 0,
        windowStartMs: null,
        windowEndMs: null,
        disclaimer: buildDisclaimer(null, null, 0),
        upCount: 0, downCount: 0, equalCount: 0,
        upPct: null, downPct: null, equalPct: null,
        wilsonLowPct: null, wilsonHighPct: null,
        medianPct: null, q25Pct: null, q75Pct: null
      };
    }

    // 1. Exclure la bougie en cours (la plus récente), trier/dédoublonner et filtrer NaN/<=0
    const closedRaw = rawCandles.slice(0, -1);
    const byTs = new Map();
    for (let i = 0; i < closedRaw.length; i++) {
      const c = closedRaw[i];
      if (!isValidCandle(c)) continue;
      const tMs = toMs(c.time);
      byTs.set(tMs, { timeMs: tMs, close: Number(c.close) });
    }
    const closed = Array.from(byTs.values()).sort((a, b) => a.timeMs - b.timeMs);
    const totalClosedBars = closed.length;
    const windowStartMs = totalClosedBars > 0 ? closed[0].timeMs : null;
    const windowEndMs = totalClosedBars > 0 ? closed[totalClosedBars - 1].timeMs : null;
    const disclaimer = buildDisclaimer(windowStartMs, windowEndMs, totalClosedBars);

    if (totalClosedBars <= WARMUP_BARS + H) {
      return {
        status: "insufficient_history",
        sufficient: false,
        tf,
        horizon: H,
        n: 0,
        regime: null,
        totalClosedBars,
        windowStartMs,
        windowEndMs,
        disclaimer,
        upCount: 0, downCount: 0, equalCount: 0,
        upPct: null, downPct: null, equalPct: null,
        wilsonLowPct: null, wilsonHighPct: null,
        medianPct: null, q25Pct: null, q75Pct: null
      };
    }

    const closes = closed.map(c => c.close);
    const tsMs = closed.map(c => c.timeMs);
    const ema20 = calcEMA(closes, EMA_FAST);
    const ema50 = calcEMA(closes, EMA_SLOW);
    const rsi14 = calcRSIWilder(closes, RSI_PERIOD);

    const lastIdx = totalClosedBars - 1;
    const currentRegime = classifyRegime(ema20[lastIdx], ema50[lastIdx], rsi14[lastIdx]);
    if (!currentRegime) {
      return {
        status: "regime_undefined",
        sufficient: false,
        tf,
        horizon: H,
        n: 0,
        regime: null,
        totalClosedBars,
        windowStartMs,
        windowEndMs,
        disclaimer,
        upCount: 0, downCount: 0, equalCount: 0,
        upPct: null, downPct: null, equalPct: null,
        wilsonLowPct: null, wilsonHighPct: null,
        medianPct: null, q25Pct: null, q75Pct: null
      };
    }

    // 2. Balayage non chevauchant : exclure >= 100 premières barres et H dernières barres fermées
    const maxT = totalClosedBars - 1 - H;
    let t = WARMUP_BARS;
    const returnsPct = [];
    let upCount = 0;
    let downCount = 0;
    let equalCount = 0;

    while (t <= maxT) {
      const reg = classifyRegime(ema20[t], ema50[t], rsi14[t]);
      if (!reg || reg.key !== currentRegime.key) {
        t += 1;
        continue;
      }

      // Continuité temporelle exacte : ts[t + H] - ts[t] === H * tfMs et chaque pas === tfMs
      let continuous = (tsMs[t + H] - tsMs[t]) === H * tfMs;
      if (continuous) {
        for (let j = 0; j < H; j++) {
          if (tsMs[t + j + 1] - tsMs[t + j] !== tfMs) {
            continuous = false;
            break;
          }
        }
      }
      if (!continuous) {
        t += 1;
        continue;
      }

      const c0 = closes[t];
      const cH = closes[t + H];
      const pct = ((cH - c0) / c0) * 100;
      returnsPct.push(pct);
      if (cH > c0) upCount += 1;
      else if (cH < c0) downCount += 1;
      else equalCount += 1;

      // Saut non chevauchant de H barres
      t += H;
    }

    const n = returnsPct.length;
    if (n < MIN_SAMPLE_SIZE) {
      return {
        status: "insufficient_sample",
        sufficient: false,
        tf,
        horizon: H,
        n,
        regime: currentRegime,
        totalClosedBars,
        windowStartMs,
        windowEndMs,
        disclaimer,
        upCount: 0, downCount: 0, equalCount: 0,
        upPct: null, downPct: null, equalPct: null,
        wilsonLowPct: null, wilsonHighPct: null,
        medianPct: null, q25Pct: null, q75Pct: null
      };
    }

    const sorted = returnsPct.slice().sort((a, b) => a - b);
    const ci = wilsonCI95(upCount, n);
    return {
      status: "ok",
      sufficient: true,
      tf,
      horizon: H,
      n,
      regime: currentRegime,
      totalClosedBars,
      windowStartMs,
      windowEndMs,
      disclaimer,
      upCount,
      downCount,
      equalCount,
      upPct: (upCount / n) * 100,
      downPct: (downCount / n) * 100,
      equalPct: (equalCount / n) * 100,
      wilsonLowPct: ci.lowPct,
      wilsonHighPct: ci.highPct,
      medianPct: quantileSorted(sorted, 0.5),
      q25Pct: quantileSorted(sorted, 0.25),
      q75Pct: quantileSorted(sorted, 0.75)
    };
  }

  return {
    ALLOWED_TFS_MS,
    ALLOWED_HORIZONS,
    MIN_SAMPLE_SIZE,
    WARMUP_BARS,
    calcEMA,
    calcRSIWilder,
    wilsonCI95,
    quantileSorted,
    classifyRegime,
    computeHistoricalFrequency,
    buildDisclaimer
  };
});
