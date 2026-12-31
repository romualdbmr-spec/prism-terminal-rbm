(() => {
  "use strict";

  // =========================================================================
  // CONSTANTS & STATE
  // =========================================================================
  const OKX_REST = "https://www.okx.com/api/v5";
  const OKX_WS = "wss://ws.okx.com/ws/v5/public";
  const CORE_ASSETS = ["BTC-USDT-SWAP", "ENA-USDT-SWAP", "XRP-USDT-SWAP"];
  const STORAGE_KEYS = {
    theme: "prism_v02_theme",
    checklist: "prism_v02_checklist",
    openPos: "prism_v02_open_pos",
    macro: "prism_v02_macro",
    journal: "prism_v02_journal",
    positions: "prism_v03_positions",
    favorites: "prism_v04_favorites",
    drawings: "prism_v03_drawings",
    flags: "prism_v052_flags",
    watchLevels: "prism_v052_watch_levels",
    wlPrefs: "prism_v052_wl_prefs",
    uiMode: "prism_v080_mode",
    privateSetups: "prism_v080_private_setups",
    closedTrades: "prism_v100_closed_trades",
    oiHistory: "prism_v100_oi_history"
  };

  const state = {
    instId: "BTC-USDT-SWAP",
    tf: "15m",
    theme: localStorage.getItem(STORAGE_KEYS.theme) || "dark",
    candles: [],           // full array for active instId & tf
    mtf: { "15m": [], "1H": [], "4H": [], "1D": [], "1W": [] },
    fundingHistory: [],
    fundingAvg7Pct: null,
    freqHistHorizon: 3,
    freqHistCache: {},
    latestFreqHist: null,
    freqHistReqSeq: 0,
    candles1D: [],
    candles1W: [],
    macro: {
      cot: null,
      cotMode: "",
      stablecoins: null,
      stableMode: "",
      etf: null,
      etfMode: "",
      loaded: false
    },
    corrCandles: {},       // instId -> 1H candles for Pearson correlation
    ticker: null,
    funding: null,
    latestRsi: null,
    latestAtrRank4h: null,
    latestMtfEvals: null,
    latestMtfSummary: "—",
    latestRiskSummary: { riskEur: null, rr: null },
    latestSR: { resistances: [], supports: [] },
    latestTech: null,
    latestCopilotText: "",
    div: { regular: false, hidden: false, last: null, count: 0 },
    drawMode: null,        // null | "hline" | "trendline"
    drawPendingPoint: null,
    layers: { bb: true, ema: true, sr: true, sessions: true, retLevels: true },
    ws: null,
    wsConnected: false,
    externalFeedActive: false,
    coldTrainingActive: false,
    wsPingTimer: null,
    wsReconnectTimer: null,
    restFallbackTimer: null,
    replay: {
      active: false,
      index: 180,
      playing: false,
      timer: null,
      speedMs: 900
    }
  };

  // Charts & series handles
  let mainChart = null;
  let rsiChart = null;
  let candleSeries = null;
  let bbUpperSeries = null;
  let bbMidSeries = null;
  let bbLowerSeries = null;
  let ema20Series = null;
  let ema50Series = null;
  let ema200Series = null;
  let sessionSeries = null;
  let rsiSeries = null;
  let srPriceLines = [];
  let retLevelPriceLines = [];
  let positionPriceLines = [];
  let drawingHLineHandles = [];
  let drawingTrendSeries = [];
  let isSyncingTime = false;
  let divSeries = [];

  // =========================================================================
  // FORMATTERS & TIMEZONE HELPERS (Europe/Paris & America/New_York)
  // =========================================================================
  const fmtParisFull = new Intl.DateTimeFormat("fr-FR", {
    timeZone: "Europe/Paris",
    day: "2-digit", month: "2-digit", year: "2-digit",
    hour: "2-digit", minute: "2-digit", second: "2-digit"
  });
  const fmtParisShort = new Intl.DateTimeFormat("fr-FR", {
    timeZone: "Europe/Paris",
    day: "2-digit", month: "2-digit",
    hour: "2-digit", minute: "2-digit"
  });
  const fmtParisParts = new Intl.DateTimeFormat("en-US", {
    timeZone: "Europe/Paris",
    hour12: false, hour: "2-digit", minute: "2-digit"
  });
  const fmtNYParts = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/New_York",
    hour12: false, weekday: "short", hour: "2-digit", minute: "2-digit"
  });


  const fmtAxisTime = new Intl.DateTimeFormat("fr-FR", { timeZone: "Europe/Paris", hour: "2-digit", minute: "2-digit" });
  const fmtAxisDay = new Intl.DateTimeFormat("fr-FR", { timeZone: "Europe/Paris", day: "numeric", month: "short" });
  const fmtAxisMonth = new Intl.DateTimeFormat("fr-FR", { timeZone: "Europe/Paris", month: "short", year: "numeric" });
  const fmtCrosshair = new Intl.DateTimeFormat("fr-FR", { timeZone: "Europe/Paris", weekday: "short", day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" });
  function parisTick(time, tickType) {
    const d = new Date(Number(time) * 1000);
    if (tickType === 0 || tickType === 1) return fmtAxisMonth.format(d);
    if (tickType === 2) return fmtAxisDay.format(d);
    return fmtAxisTime.format(d);
  }
  function parisCrosshair(time) { return fmtCrosshair.format(new Date(Number(time) * 1000)); }

  // Précision de l'axe des prix : sous 1 → 5 décimales, 1–100 → 3, 100–10 000 → 2, ≥ 10 000 → 1.
  function axisPriceFormat(px) {
    const a = Math.abs(Number(px));
    let precision = 2;
    if (Number.isFinite(a) && a > 0) {
      if (a < 1) precision = 5;
      else if (a < 100) precision = 3;
      else if (a < 10000) precision = 2;
      else precision = 1;
    }
    return { type: "price", precision: precision, minMove: Math.pow(10, -precision) };
  }

  function pricePrecision(px) {
    if (!Number.isFinite(px) || px === 0) return 2;
    if (px >= 1000) return 1;
    if (px >= 10) return 2;
    if (px >= 1) return 4;
    const a = Math.abs(px);
    if (a >= 0.1) return 4;
    if (a >= 0.01) return 5;
    if (a >= 0.0001) return 6;
    if (a >= 0.000001) return 8;
    return 10;
  }

  function fmtPx(px) {
    if (!Number.isFinite(px)) return "—";
    const d = pricePrecision(px);
    return px.toLocaleString("fr-FR", { minimumFractionDigits: d, maximumFractionDigits: d });
  }

  function fmtNum(v, d = 2) {
    if (!Number.isFinite(v)) return "—";
    return v.toLocaleString("fr-FR", { minimumFractionDigits: d, maximumFractionDigits: d });
  }

  // Exact session detection from FILTRE_HORAIRE_v4_3.pine
  // Priority: Ouverture US (NY Mon-Fri 09:30-11:30) > Après-midi US (NY Mon-Fri 11:30-16:00)
  //         > Europe (Paris 09:00-15:30) > Asie (Paris 01:00-09:00) > Nuit (Paris 22:00-01:00)
  function getSessionInfo(tsMs) {
    const dt = new Date(tsMs);
    const pParts = Object.fromEntries(fmtParisParts.formatToParts(dt).map(p => [p.type, p.value]));
    const nyParts = Object.fromEntries(fmtNYParts.formatToParts(dt).map(p => [p.type, p.value]));

    const pH = parseInt(pParts.hour, 10) % 24;
    const pM = parseInt(pParts.minute, 10);
    const minFR = pH * 60 + pM;

    const nyH = parseInt(nyParts.hour, 10) % 24;
    const nyM = parseInt(nyParts.minute, 10);
    const minNY = nyH * 60 + nyM;
    const wdNY = nyParts.weekday; // Mon, Tue, Wed, Thu, Fri, Sat, Sun
    const isWeekdayNY = ["Mon", "Tue", "Wed", "Thu", "Fri"].includes(wdNY);

    if (isWeekdayNY && minNY >= 570 && minNY < 690) {
      return { id: 1, name: "Ouverture US", color: "rgba(95, 168, 255, 0.72)" };
    }
    if (isWeekdayNY && minNY >= 690 && minNY < 960) {
      return { id: 2, name: "Après-midi US", color: "rgba(56, 189, 248, 0.50)" };
    }
    if (minFR >= 540 && minFR < 930) {
      return { id: 3, name: "Europe", color: "rgba(34, 197, 94, 0.45)" };
    }
    if (minFR >= 60 && minFR < 540) {
      return { id: 4, name: "Asie", color: "rgba(255, 180, 84, 0.45)" };
    }
    if (minFR >= 1320 || minFR < 60) {
      return { id: 5, name: "Nuit", color: "rgba(148, 163, 184, 0.30)" };
    }
    return { id: 0, name: "Hors plage", color: "rgba(148, 163, 184, 0.15)" };
  }

  // =========================================================================
  // TECHNICAL INDICATORS (EXACT PRISM RULES)
  // =========================================================================
  function calcSMA(values, period) {
    const out = new Array(values.length).fill(null);
    let sum = 0;
    for (let i = 0; i < values.length; i++) {
      sum += values[i];
      if (i >= period) sum -= values[i - period];
      if (i >= period - 1) out[i] = sum / period;
    }
    return out;
  }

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

  function calcBB(closes, period = 20, mult = 2) {
    const mid = calcSMA(closes, period);
    const upper = new Array(closes.length).fill(null);
    const lower = new Array(closes.length).fill(null);
    for (let i = period - 1; i < closes.length; i++) {
      let variance = 0;
      for (let j = i - period + 1; j <= i; j++) {
        const d = closes[j] - mid[i];
        variance += d * d;
      }
      const sd = Math.sqrt(variance / period);
      upper[i] = mid[i] + mult * sd;
      lower[i] = mid[i] - mult * sd;
    }
    return { upper, mid, lower };
  }

  // Wilder's RSI (exact TradingView ta.rsi)
  function calcRSI(closes, period = 14) {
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
    out[period] = avgLoss === 0 ? 100 : 100 - 100 / (1 + avgGain / avgLoss);
    for (let i = period + 1; i < closes.length; i++) {
      const diff = closes[i] - closes[i - 1];
      const gain = diff > 0 ? diff : 0;
      const loss = diff < 0 ? -diff : 0;
      avgGain = (avgGain * (period - 1) + gain) / period;
      avgLoss = (avgLoss * (period - 1) + loss) / period;
      out[i] = avgLoss === 0 ? 100 : 100 - 100 / (1 + avgGain / avgLoss);
    }
    return out;
  }

  function calcMACD(closes, fast = 12, slow = 26, signal = 9) {
    const emaFast = calcEMA(closes, fast);
    const emaSlow = calcEMA(closes, slow);
    const macd = closes.map((_, i) =>
      emaFast[i] !== null && emaSlow[i] !== null ? emaFast[i] - emaSlow[i] : null
    );
    const validMacd = [];
    const validIdx = [];
    for (let i = 0; i < macd.length; i++) {
      if (macd[i] !== null) { validMacd.push(macd[i]); validIdx.push(i); }
    }
    const sigRaw = calcEMA(validMacd, signal);
    const sigLine = new Array(closes.length).fill(null);
    const hist = new Array(closes.length).fill(null);
    for (let k = 0; k < validIdx.length; k++) {
      const idx = validIdx[k];
      if (sigRaw[k] !== null) {
        sigLine[idx] = sigRaw[k];
        hist[idx] = macd[idx] - sigRaw[k];
      }
    }
    return { macd, sigLine, hist };
  }

  function detectPivots(candles, piv = 5) {
    const highs = [];
    const lows = [];
    for (let i = piv; i < candles.length - piv; i++) {
      let isHigh = true, isLow = true;
      for (let j = i - piv; j <= i + piv; j++) {
        if (j === i) continue;
        if (candles[j].high >= candles[i].high) isHigh = false;
        if (candles[j].low <= candles[i].low) isLow = false;
      }
      if (isHigh) highs.push({ index: i, price: candles[i].high });
      if (isLow) lows.push({ index: i, price: candles[i].low });
    }
    return { highs, lows };
  }

  // Strict S/R separation & deduplication (v0.3):
  // Resistances strictly > lastPrice (R1 closest, R2 next),
  // Supports strictly < lastPrice (S1 closest, S2 next),
  // Deduplicated with minimum 0.15% spacing and distinct formatted price.
  function computeSRLevels(candles, piv = 5, minSpacingRatio = 0.0015) {
    if (!candles || candles.length < 20) return { resistances: [], supports: [] };
    const lastPrice = candles[candles.length - 1].close;
    if (!Number.isFinite(lastPrice) || lastPrice <= 0) return { resistances: [], supports: [] };

    const { highs, lows } = detectPivots(candles, piv);
    const allPrices = [...highs.map(p => p.price), ...lows.map(p => p.price)]
      .filter(p => Number.isFinite(p) && p > 0);

    const eps = lastPrice * 0.0005;
    const resRaw = allPrices.filter(p => p > lastPrice + eps).sort((a, b) => a - b);
    const supRaw = allPrices.filter(p => p < lastPrice - eps).sort((a, b) => b - a);

    const dedupe = (sortedArr) => {
      const out = [];
      for (const p of sortedArr) {
        if (out.length === 0) {
          out.push(p);
        } else {
          const prev = out[out.length - 1];
          const gapRatio = Math.abs(p - prev) / lastPrice;
          if (gapRatio >= minSpacingRatio && fmtPx(p) !== fmtPx(prev)) {
            out.push(p);
          }
        }
        if (out.length >= 2) break;
      }
      return out;
    };

    return {
      resistances: dedupe(resRaw),
      supports: dedupe(supRaw)
    };
  }

  // Rang centile ATR 14 sur bougies 4H fermées (fenêtre 180, minimum 100 bougies).
  // Même calcul que l'ancien module retiré ; sert uniquement au pilier Momentum / Volatilité
  // de l'Indice de Pression PRISM · 4 piliers (v120.js). Aucun canal ni état affiché.
  function calcAtrRank4h(candles4h) {
    const ATR_LEN = 14;
    const PCT_WIN = 180;
    const PCT_MIN = 100;
    const ALPHA = 1.0 / ATR_LEN;

    // Use closed candles only (exclude very last still-forming candle if live)
    const bars = candles4h.length > 2 ? candles4h.slice(0, -1) : candles4h;
    if (bars.length < PCT_MIN) {
      return { ready: false, pct: null };
    }

    const atrArr = new Array(bars.length).fill(null);
    let atrR = null;
    let lastPct = null;

    for (let i = 0; i < bars.length; i++) {
      const b = bars[i];
      const tr = i === 0
        ? (b.high - b.low)
        : Math.max(b.high - b.low, Math.abs(b.high - bars[i - 1].close), Math.abs(b.low - bars[i - 1].close));
      atrR = atrR === null ? tr : (1 - ALPHA) * atrR + ALPHA * tr;
      atrArr[i] = atrR;

      // Strict ATR rank over PCT_WIN
      const m = Math.min(i + 1, PCT_WIN);
      let pct = null;
      if (m >= PCT_MIN) {
        let cnt = 0;
        for (let j = 1; j < m; j++) {
          if (atrArr[i - j] < atrR) cnt++;
        }
        pct = cnt / (m - 1);
      }
      lastPct = pct;
    }

    return { ready: true, pct: lastPct };
  }

  // Exact RETOURNEMENT_MTF_v3.pine + SYNTHESE_MTF_v5_6.pine on a candle series
  function evalMTFSeries(candles) {
    if (!candles || candles.length < 60) {
      return { trend: "n.d.", trendClass: "neutral", rsi: null, stateCode: -1, stateLabel: "n.d. (historique court)", conf: null, inv: null };
    }
    // Use confirmed/closed bars (exclude forming bar)
    const bars = candles.length > 2 ? candles.slice(0, -1) : candles;
    const closes = bars.map(c => c.close);
    const ema20 = calcEMA(closes, 20);
    const ema50 = calcEMA(closes, 50);
    const ema200 = calcEMA(closes, 200);
    const sma200 = calcSMA(closes, 200);
    const rsiArr = calcRSI(closes, 14);
    const { macd, sigLine, hist } = calcMACD(closes, 12, 26, 9);

    const last = bars.length - 1;
    const c = closes[last];
    const e20 = ema20[last], e50 = ema50[last], e200 = ema200[last], s200 = sma200[last];
    const r = rsiArr[last];

    // Synthèse MTF v5.6 trend
    let trend = "Mixte", trendClass = "neutral";
    if (e20 !== null && e50 !== null) {
      const ref200 = s200 !== null ? s200 : e50;
      if (c > e20 && e20 > e50 && c > ref200) { trend = "Haussier"; trendClass = "bull"; }
      else if (c < e20 && e20 < e50 && c < ref200) { trend = "Baissier"; trendClass = "bear"; }
    }

    // Retournement MTF v3 (PIV = 3)
    const { highs, lows } = detectPivots(bars, 3);
    const lastPh = highs.length >= 1 ? highs[highs.length - 1] : null;
    const prevPh = highs.length >= 2 ? highs[highs.length - 2] : null;
    const lastPl = lows.length >= 1 ? lows[lows.length - 1] : null;
    const prevPl = lows.length >= 2 ? lows[lows.length - 2] : null;

    const divBull = !!(lastPl && prevPl && lastPl.price < prevPl.price && (
      (rsiArr[lastPl.index] !== null && rsiArr[prevPl.index] !== null && rsiArr[lastPl.index] > rsiArr[prevPl.index]) ||
      (macd[lastPl.index] !== null && macd[prevPl.index] !== null && macd[lastPl.index] > macd[prevPl.index])
    ));
    const divBear = !!(lastPh && prevPh && lastPh.price > prevPh.price && (
      (rsiArr[lastPh.index] !== null && rsiArr[prevPh.index] !== null && rsiArr[lastPh.index] < rsiArr[prevPh.index]) ||
      (macd[lastPh.index] !== null && macd[prevPh.index] !== null && macd[lastPh.index] < macd[prevPh.index])
    ));

    const bosBull = !!(lastPh && c > lastPh.price);
    const bosBear = !!(lastPl && c < lastPl.price);
    const macdBull = macd[last] !== null && sigLine[last] !== null && macd[last] > sigLine[last];
    const macdBear = macd[last] !== null && sigLine[last] !== null && macd[last] < sigLine[last];

    let rsiLow = Infinity, rsiHigh = -Infinity;
    for (let j = Math.max(0, last - 9); j <= last; j++) {
      if (rsiArr[j] !== null) {
        if (rsiArr[j] < rsiLow) rsiLow = rsiArr[j];
        if (rsiArr[j] > rsiHigh) rsiHigh = rsiArr[j];
      }
    }
    const rsiLeaveOs = r !== null && rsiLow < 30 && r >= 30;
    const rsiLeaveOb = r !== null && rsiHigh > 70 && r <= 70;
    const histUp = hist[last] !== null && hist[last - 1] !== null && hist[last] > hist[last - 1];
    const histDown = hist[last] !== null && hist[last - 1] !== null && hist[last] < hist[last - 1];

    const closeAbove20 = e20 !== null && c > e20;
    const closeAbove50 = e50 !== null && c > e50;
    const closeBelow20 = e20 !== null && c < e20;
    const closeBelow50 = e50 !== null && c < e50;

    let code = -1, conf = null, inv = null;
    // Garde historique fidèle à RETOURNEMENT_MTF_v3.pine (minBarsEma200 = 400)
    if (bars.length >= 400 && e200 !== null && e50 !== null && e20 !== null) {
      let regime = 3;
      if (e20 < e50 && e50 < e200 && c < e50) regime = 1;
      else if (e20 > e50 && e50 > e200 && c > e50) regime = 2;
      const side = regime === 3 ? (e50 < e200 ? 1 : 2) : regime;

      if (side === 1) {
        conf = lastPh ? lastPh.price : null;
        inv = lastPl ? lastPl.price : null;
        const confirme = bosBull && closeAbove50 && macdBull;
        const score = (bosBull ? 1 : 0) + (closeAbove50 ? 1 : 0) + (divBull ? 1 : 0) + (macdBull && rsiLeaveOs ? 1 : 0);
        const probable = !confirme && score >= 2;
        const rebond = !confirme && !probable && (closeAbove20 || rsiLeaveOs || histUp);
        code = confirme ? 4 : probable ? 3 : rebond ? 2 : 1;
      } else {
        conf = lastPl ? lastPl.price : null;
        inv = lastPh ? lastPh.price : null;
        const confirme = bosBear && closeBelow50 && macdBear;
        const score = (bosBear ? 1 : 0) + (closeBelow50 ? 1 : 0) + (divBear ? 1 : 0) + (macdBear && rsiLeaveOb ? 1 : 0);
        const probable = !confirme && score >= 2;
        const repli = !confirme && !probable && (closeBelow20 || rsiLeaveOb || histDown);
        code = confirme ? 8 : probable ? 7 : repli ? 6 : 5;
      }
    }

    const LABELS = {
      1: "baissier",
      2: "rebond en cours",
      3: "retourn. haussier probable",
      4: "retourn. haussier confirmé",
      5: "haussier",
      6: "repli en cours",
      7: "retourn. baissier probable",
      8: "retourn. baissier confirmé",
      "-1": "n.d. (historique court)"
    };

    return {
      trend,
      trendClass,
      rsi: r,
      stateCode: code,
      stateLabel: LABELS[code] || "incomplet",
      conf,
      inv
    };
  }

  // Pearson correlation on log returns
  function calcPearsonCorrelation(candlesA, candlesB) {
    if (!candlesA || !candlesB || candlesA.length < 30 || candlesB.length < 30) return null;
    const mapB = new Map(candlesB.map(c => [c.time, c.close]));
    const pairs = [];
    for (const a of candlesA) {
      if (mapB.has(a.time)) pairs.push([a.close, mapB.get(a.time)]);
    }
    if (pairs.length < 25) return null;
    const retA = [], retB = [];
    for (let i = 1; i < pairs.length; i++) {
      retA.push(Math.log(pairs[i][0] / pairs[i - 1][0]));
      retB.push(Math.log(pairs[i][1] / pairs[i - 1][1]));
    }
    const n = retA.length;
    const meanA = retA.reduce((s, x) => s + x, 0) / n;
    const meanB = retB.reduce((s, x) => s + x, 0) / n;
    let num = 0, denA = 0, denB = 0;
    for (let i = 0; i < n; i++) {
      const da = retA[i] - meanA;
      const db = retB[i] - meanB;
      num += da * db;
      denA += da * da;
      denB += db * db;
    }
    if (denA === 0 || denB === 0) return null;
    return num / Math.sqrt(denA * denB);
  }

  // =========================================================================
  // OKX PUBLIC REST & WEBSOCKET
  // =========================================================================
  function parseOkxCandleRow(row) {
    return {
      time: Math.floor(Number(row[0]) / 1000),
      open: Number(row[1]),
      high: Number(row[2]),
      low: Number(row[3]),
      close: Number(row[4]),
      volume: Number(row[5]),
      confirm: row[8] !== undefined ? String(row[8]) : undefined
    };
  }

  // v2.0.1 : 10m = agrégation exacte de 2 bougies 5m OKX (module v201_tf.js). Les autres unités sont natives.
  const TF201 = (typeof window !== "undefined" && window.PrismV201Tf) ? window.PrismV201Tf : null;
  function tfSourceBar(tf) { return TF201 ? TF201.sourceBar(tf) : (tf === "10m" ? "5m" : tf); }
  function tfIsAggregated(tf) { return tf === "10m" && !!TF201; }
  state.src5m = [];
  state.src5mKey = "";

  function remember10mSource(instId, tf) {
    if (tfIsAggregated(tf) && fetchOkxCandles._last10mSource && fetchOkxCandles._last10mSource.instId === instId) {
      state.src5m = fetchOkxCandles._last10mSource.src.slice();
      state.src5mKey = instId + "|" + tf;
    }
  }

  function applyTfAggregation(tf, src) {
    if (!tfIsAggregated(tf)) return src;
    return TF201.aggregate10m(src, { format: "app", timeUnit: "s" });
  }

  async function fetchOkxCandlesRaw(instId, bar, pages = 1) {
    const url1 = `${OKX_REST}/market/candles?instId=${encodeURIComponent(instId)}&bar=${encodeURIComponent(bar)}&limit=300`;
    const r1 = await fetch(url1);
    const j1 = await r1.json();
    if (j1.code !== "0" || !Array.isArray(j1.data)) {
      throw new Error(j1.msg || "Erreur OKX candles");
    }
    let rows = j1.data.map(parseOkxCandleRow);

    if (pages > 1 && rows.length >= 250) {
      const oldestMs = rows[rows.length - 1].time * 1000;
      const url2 = `${OKX_REST}/market/history-candles?instId=${encodeURIComponent(instId)}&bar=${encodeURIComponent(bar)}&after=${oldestMs}&limit=200`;
      try {
        const r2 = await fetch(url2);
        const j2 = await r2.json();
        if (j2.code === "0" && Array.isArray(j2.data)) {
          rows = rows.concat(j2.data.map(parseOkxCandleRow));
        }
      } catch (_) { /* keep page 1 */ }
    }

    // Sort ascending & deduplicate by timestamp
    const byTime = new Map();
    for (const c of rows) byTime.set(c.time, c);
    return Array.from(byTime.values()).sort((a, b) => a.time - b.time);
  }

  async function fetchOkxCandles(instId, tf, pages = 1) {
    if (!tfIsAggregated(tf)) return fetchOkxCandlesRaw(instId, tf, pages);
    // 10m : 2× plus de bougies 5m (≈ 300 + 200) pour conserver ~250 bougies 10m.
    const src = await fetchOkxCandlesRaw(instId, "5m", Math.max(2, pages));
    fetchOkxCandles._last10mSource = { instId, src };
    return applyTfAggregation("10m", src);
  }

  async function fetchOkxCandlesDeep(instId, bar, targetClosed = 1000, seedCandles = []) {
    const byTime = new Map();
    if (Array.isArray(seedCandles)) {
      for (const c of seedCandles) {
        if (c && Number.isFinite(c.time)) byTime.set(c.time, c);
      }
    }
    if (byTime.size === 0) {
      const initial = await fetchOkxCandles(instId, bar, 1);
      for (const c of initial) byTime.set(c.time, c);
    }
    let extraPages = 0;
    while (byTime.size < targetClosed + 1 && extraPages < 4) {
      let oldestSec = Infinity;
      for (const t of byTime.keys()) { if (t < oldestSec) oldestSec = t; }
      if (!Number.isFinite(oldestSec)) break;
      const oldestMs = oldestSec * 1000;
      const url = `${OKX_REST}/market/history-candles?instId=${encodeURIComponent(instId)}&bar=${encodeURIComponent(bar)}&after=${oldestMs}&limit=300`;
      try {
        const res = await fetch(url);
        const json = await res.json();
        if (json.code !== "0" || !Array.isArray(json.data) || json.data.length === 0) break;
        const parsed = json.data.map(parseOkxCandleRow);
        const beforeSize = byTime.size;
        for (const c of parsed) byTime.set(c.time, c);
        extraPages += 1;
        if (byTime.size === beforeSize || parsed.length < 50) break;
      } catch (_) {
        break;
      }
    }
    return Array.from(byTime.values()).sort((a, b) => a.time - b.time);
  }

  function fmtSignedPctNeutral(v) {
    if (!Number.isFinite(v)) return "—";
    return (v > 0 ? "+" : "") + fmtNum(v, 2) + " %";
  }

  function renderHistoricalFrequencyResult(res) {
    const regimeEl = document.getElementById("freqHistRegime");
    const bodyEl = document.getElementById("freqHistBody");
    const discEl = document.getElementById("freqHistDisclaimer");
    if (!regimeEl || !bodyEl || !discEl) return;

    if (!res) {
      regimeEl.textContent = "Chargement de l'historique…";
      bodyEl.innerHTML = '<div class="freq-hist-empty">Analyse des bougies fermées OKX en cours…</div>';
      return;
    }

    discEl.textContent = res.disclaimer;

    if (res.status === "unsupported_tf") {
      regimeEl.textContent = `UT active : ${res.tf} · Horizon : ${res.horizon} bougies`;
      bodyEl.innerHTML = '<div class="freq-hist-empty">Disponible uniquement sur les unités de temps 15m, 1H, 4H et 1D.</div>';
      return;
    }

    if (res.status === "insufficient_history" || res.status === "regime_undefined") {
      regimeEl.textContent = `UT active : ${res.tf} · Horizon : ${res.horizon} bougies`;
      bodyEl.innerHTML = `<div class="freq-hist-empty">${
        res.status === "regime_undefined"
          ? "Régime indéterminé sur la dernière bougie fermée (EMA 20 = EMA 50)."
          : "Historique fermé insuffisant sur cette unité de temps."
      }</div>`;
      return;
    }

    regimeEl.textContent = `${res.regime.label} · ${res.tf} · H = ${res.horizon} bougies`;

    if (res.status === "insufficient_sample" || !res.sufficient) {
      // Garde-fou strict PRISM : N < 30 => AUCUN pourcentage, AUCUNE médiane, AUCUN Q25–Q75
      bodyEl.innerHTML = `<div class="freq-hist-empty">Échantillon insuffisant (N = ${res.n})</div>`;
      return;
    }

    const eqRow = res.equalCount > 0
      ? `<div class="freq-hist-row"><span>Clôtures égales (= 0)</span><strong>${fmtNum(res.equalPct, 1)} % (${res.equalCount})</strong></div>`
      : "";

    bodyEl.innerHTML = `
      <div class="freq-hist-row"><span>Occurrences retenues (N)</span><strong>${res.n}</strong></div>
      <div class="freq-hist-row"><span>Clôtures plus hautes (IC 95 % Wilson)</span><strong>${fmtNum(res.upPct, 1)} % <span class="freq-ci">[${fmtNum(res.wilsonLowPct, 1)} % – ${fmtNum(res.wilsonHighPct, 1)} %]</span></strong></div>
      <div class="freq-hist-row"><span>Clôtures plus basses</span><strong>${fmtNum(res.downPct, 1)} %</strong></div>
      ${eqRow}
      <div class="freq-hist-row"><span>Médiane (${res.horizon} bougies)</span><strong>${fmtSignedPctNeutral(res.medianPct)}</strong></div>
      <div class="freq-hist-row"><span>Dispersion Q25 – Q75</span><strong>${fmtSignedPctNeutral(res.q25Pct)} à ${fmtSignedPctNeutral(res.q75Pct)}</strong></div>
    `;
  }

  async function refreshHistoricalFrequency(instId, tf, seedCandles) {
    const FH = window.PrismFreqHist;
    if (!FH) return;
    const H = state.freqHistHorizon === 5 ? 5 : 3;

    if (!FH.ALLOWED_TFS_MS[tf]) {
      const res = FH.computeHistoricalFrequency([], tf, H);
      state.latestFreqHist = res;
      renderHistoricalFrequencyResult(res);
      generateCopilotAnalysis();
      return;
    }

    const cacheKey = `${instId}|${tf}`;
    if (Array.isArray(state.freqHistCache[cacheKey]) && state.freqHistCache[cacheKey].length > 0) {
      const res = FH.computeHistoricalFrequency(state.freqHistCache[cacheKey], tf, H);
      state.latestFreqHist = res;
      renderHistoricalFrequencyResult(res);
      generateCopilotAnalysis();
      return;
    }

    const reqSeq = ++state.freqHistReqSeq;
    state.latestFreqHist = null;
    renderHistoricalFrequencyResult(null);

    try {
      const deepCandles = await fetchOkxCandlesDeep(instId, tf, 1000, seedCandles);
      if (reqSeq !== state.freqHistReqSeq || state.instId !== instId || state.tf !== tf) return;
      state.freqHistCache[cacheKey] = deepCandles;
      const res = FH.computeHistoricalFrequency(deepCandles, tf, state.freqHistHorizon === 5 ? 5 : 3);
      state.latestFreqHist = res;
      renderHistoricalFrequencyResult(res);
      generateCopilotAnalysis();
    } catch (_) {
      if (reqSeq !== state.freqHistReqSeq) return;
      const res = FH.computeHistoricalFrequency(seedCandles || [], tf, state.freqHistHorizon === 5 ? 5 : 3);
      state.latestFreqHist = res;
      renderHistoricalFrequencyResult(res);
    }
  }

  async function fetchOkxTicker(instId) {
    const res = await fetch(`${OKX_REST}/market/ticker?instId=${encodeURIComponent(instId)}`);
    const json = await res.json();
    if (json.code === "0" && json.data && json.data[0]) return json.data[0];
    return null;
  }

  async function fetchOkxFunding(instId) {
    if (!instId || !instId.endsWith("-SWAP")) return null;
    const res = await fetch(`${OKX_REST}/public/funding-rate?instId=${encodeURIComponent(instId)}`);
    const json = await res.json();
    if (json.code === "0" && json.data && json.data[0]) return json.data[0];
    return null;
  }

  async function fetchOkxFundingHistory(instId) {
    if (!instId || !instId.endsWith("-SWAP")) return [];
    const res = await fetch(`${OKX_REST}/public/funding-rate-history?instId=${encodeURIComponent(instId)}&limit=60`);
    const json = await res.json();
    if (json.code === "0" && Array.isArray(json.data)) {
      return json.data.map(d => ({
        ratePct: Number(d.realizedRate ?? d.fundingRate) * 100,
        time: Number(d.fundingTime)
      })).filter(d => Number.isFinite(d.ratePct) && Number.isFinite(d.time)).reverse();
    }
    return [];
  }

  // Libellé de source OKX selon l'instrument chargé :
  // *-SWAP = contrat perpétuel ; BASE-QUOTE (ex. BTC-USDT) = spot ; BASE-QUOTE-AAMMJJ = contrat à terme.
  function okxSourceLabel(instId, suffix) {
    const id = String(instId || "").toUpperCase();
    const parts = id.split("-");
    let mid = "OKX";
    if (/-SWAP$/.test(id)) mid = /-USDT-SWAP$/.test(id) ? "OKX · perpétuel USDT (SWAP)" : "OKX · perpétuel (SWAP)";
    else if (parts.length === 2 && parts[0] && parts[1]) mid = "OKX · spot";
    else if (parts.length === 3 && parts[0] && parts[1] && /^\d{6}$/.test(parts[2])) mid = "OKX · contrat à terme";
    return "Source : " + mid + (suffix === undefined ? " · temps réel" : suffix);
  }
  window.__PRISM_RECALC_RISK__ = recalcRisk;
  window.__PRISM_OKX_SOURCE_LABEL__ = (instId) => okxSourceLabel(instId === undefined ? state.instId : instId);

  function setWsBadge(mode, text) {
    const badge = document.getElementById("wsBadge");
    const label = document.getElementById("wsText");
    if (badge) badge.className = "badge ws-badge" + (mode ? " " + mode : "");
    if (label) label.textContent = text;
    try { window.dispatchEvent(new Event("prism:active-source")); } catch (_) {}
  }

  function disconnectWS() {
    if (state.wsPingTimer) { clearInterval(state.wsPingTimer); state.wsPingTimer = null; }
    if (state.wsReconnectTimer) { clearTimeout(state.wsReconnectTimer); state.wsReconnectTimer = null; }
    if (state.restFallbackTimer) { clearInterval(state.restFallbackTimer); state.restFallbackTimer = null; }
    if (state.ws) {
      try { state.ws.onclose = null; state.ws.close(); } catch (_) {}
      state.ws = null;
    }
    state.wsConnected = false;
  }

  function startRestFallback() {
    if (state.restFallbackTimer) return;
    state.restFallbackTimer = setInterval(async () => {
      if (state.replay.active || state.externalFeedActive || state.coldTrainingActive || state.wsConnected) return;
      try {
        const [tk, candles] = await Promise.all([
          fetchOkxTicker(state.instId),
          fetchOkxCandles(state.instId, state.tf, 1)
        ]);
        if (tk) updateTickerUI(tk);
        if (candles.length) {
          remember10mSource(state.instId, state.tf);
          state.candles = candles;
          renderChartsFromCandles(state.candles);
        }
      } catch (_) {}
    }, 8000);
  }

  async function resyncAndReconnect(reason) {
    if (state.replay.active || state.externalFeedActive || state.coldTrainingActive) return;
    setWsBadge("error", "Reconnexion…");
    try {
      const [tk, candles] = await Promise.all([fetchOkxTicker(state.instId), fetchOkxCandles(state.instId, state.tf, 1)]);
      if (tk) updateTickerUI(tk);
      if (candles && candles.length && state.candles.length) {
        remember10mSource(state.instId, state.tf);
        const firstNew = candles[0].time;
        const kept = state.candles.filter(cd => cd.time < firstNew);
        state.candles = kept.concat(candles).slice(-520);
        renderChartsFromCandles(state.candles, false);
      }
    } catch (_) {}
    connectWS();
  }

  function startWsWatchdog() {
    if (state.wsWatchdog) return;
    state.wsWatchdog = setInterval(() => {
      if (document.hidden || state.replay.active) return;
      if (state.ws && Date.now() - (state.wsLastMsg || 0) > 35000) resyncAndReconnect("watchdog");
    }, 10000);
    const onResume = () => {
      if (document.hidden || state.replay.active || state.externalFeedActive || state.coldTrainingActive) return;
      if (!state.ws || state.ws.readyState !== WebSocket.OPEN || Date.now() - (state.wsLastMsg || 0) > 5000) resyncAndReconnect("resume");
    };
    document.addEventListener("visibilitychange", onResume);
    window.addEventListener("pageshow", onResume);
    window.addEventListener("online", onResume);
    window.addEventListener("focus", onResume);
  }

  function connectWS() {
    startWsWatchdog();
    disconnectWS();
    if (state.replay.active) {
      setWsBadge("", "Pause · Replay");
      return;
    }
    if (state.externalFeedActive || state.coldTrainingActive) {
      return;
    }
    setWsBadge("", "Connexion OKX…");
    let ws;
    try {
      ws = new WebSocket(OKX_WS);
    } catch (_) {
      setWsBadge("error", "Polling REST");
      startRestFallback();
      return;
    }
    state.ws = ws;

    ws.onopen = () => {
      state.wsConnected = true;
      state.wsLastMsg = Date.now();
      if (state.restFallbackTimer) { clearInterval(state.restFallbackTimer); state.restFallbackTimer = null; }
      setWsBadge("live", okxSourceLabel(state.instId));
      const subMsg = {
        op: "subscribe",
        args: [
          { channel: "tickers", instId: state.instId },
          { channel: "candle" + tfSourceBar(state.tf), instId: state.instId }
        ]
      };
      ws.send(JSON.stringify(subMsg));
      state.wsPingTimer = setInterval(() => {
        if (ws.readyState === WebSocket.OPEN) ws.send("ping");
      }, 20000);
    };

    ws.onmessage = (ev) => {
      if (state.replay.active || state.externalFeedActive || state.coldTrainingActive) return;
      state.wsLastMsg = Date.now();
      if (ev.data === "pong") return;
      let msg;
      try { msg = JSON.parse(ev.data); } catch (_) { return; }
      if (!msg.arg || !Array.isArray(msg.data) || !msg.data.length) return;

      state.wsLastMsg = Date.now();
      if (msg.arg.channel === "tickers") {
        state.pendingTicker = msg.data[0];
        if (!state.tickerTimer) {
          state.tickerTimer = setTimeout(() => {
            state.tickerTimer = null;
            if (state.pendingTicker) updateTickerUI(state.pendingTicker);
          }, 300);
        }
      } else if (msg.arg.channel === "candle" + tfSourceBar(state.tf)) {
        let bar = parseOkxCandleRow(msg.data[0]);
        if (!state.candles.length) return;
        if (tfIsAggregated(state.tf)) {
          // Mise à jour 5m -> ré-agrégation 10m (upsert sans doublon, tri strictement croissant).
          if (state.src5mKey !== state.instId + "|" + state.tf) return;
          const short = { t: bar.time * 1000, o: bar.open, h: bar.high, l: bar.low, c: bar.close, v: bar.volume, confirm: bar.confirm };
          state.src5m = TF201.upsertSource(state.src5m.map(c => ({ t: c.time * 1000, o: c.open, h: c.high, l: c.low, c: c.close, v: c.volume, confirm: c.confirm })), short, 1100)
            .map(c => ({ time: Math.floor(c.t / 1000), open: c.o, high: c.h, low: c.l, close: c.c, volume: c.v, confirm: c.confirm === undefined ? undefined : String(c.confirm) }));
          const agg = applyTfAggregation("10m", state.src5m);
          if (!agg.length) return;
          bar = agg[agg.length - 1];
          const prevLast = state.candles[state.candles.length - 1];
          if (bar.time < prevLast.time) return; // mise à jour tardive d'une tranche passée : ignorée
          if (bar.time > prevLast.time) {
            // nouvelle tranche : remplacer l'historique agrégé complet pour rester cohérent
            state.candles = agg.slice(-520);
            renderChartsFromCandles(state.candles, false);
            return;
          }
        }
        const last = state.candles[state.candles.length - 1];
        if (bar.time === last.time) {
          state.candles[state.candles.length - 1] = bar;
          candleSeries.update(bar);
        } else if (bar.time > last.time) {
          state.candles.push(bar);
          if (state.candles.length > 520) state.candles.shift();
          renderChartsFromCandles(state.candles, false);
        }
      }
    };

    ws.onerror = () => {
      state.wsConnected = false;
      setWsBadge("error", "Polling REST");
      startRestFallback();
    };

    ws.onclose = () => {
      state.wsConnected = false;
      if (state.replay.active || state.externalFeedActive || state.coldTrainingActive || state.ws !== ws) return;
      setWsBadge("error", "Reconnexion…");
      startRestFallback();
      state.wsReconnectTimer = setTimeout(connectWS, 5000);
    };
  }

  // =========================================================================
  // CHARTS INITIALIZATION & RENDERING (Lightweight Charts v4.2.1)
  // =========================================================================
  function getChartColors() {
    const light = state.theme === "light";
    return {
      bg: light ? "#FFFFFF" : "#0B111A",
      text: light ? "#182230" : "#93A4B8",
      grid: light ? "rgba(24, 34, 48, 0.08)" : "rgba(36, 52, 75, 0.45)",
      border: light ? "#CBD5E1" : "#24344B",
      up: light ? "#087F5B" : "#22C55E",
      down: light ? "#B83A49" : "#F87171",
      bbEdge: light ? "rgba(109, 40, 217, 0.72)" : "rgba(167, 139, 250, 0.65)",
      bbMid: light ? "rgba(109, 40, 217, 0.45)" : "rgba(167, 139, 250, 0.35)",
      ema20: light ? "#036887" : "#38BDF8",
      ema50: light ? "#925A08" : "#FFB454",
      ema200: light ? "#9D174D" : "#EC94AB"
    };
  }


  const _lwcMarkersMap = typeof WeakMap !== "undefined" ? new WeakMap() : null;
  function setLwcMarkers(series, markers) {
    if (!series) return;
    const LWC = window.LightweightCharts;
    if (LWC && typeof LWC.createSeriesMarkers === "function") {
      let plugin = _lwcMarkersMap ? _lwcMarkersMap.get(series) : null;
      if (!plugin) {
        plugin = LWC.createSeriesMarkers(series, Array.isArray(markers) ? markers : []);
        if (_lwcMarkersMap) _lwcMarkersMap.set(series, plugin);
      } else {
        plugin.setMarkers(Array.isArray(markers) ? markers : []);
      }
      return;
    }
    if (typeof series.setMarkers === "function") {
      series.setMarkers(Array.isArray(markers) ? markers : []);
    }
  }
  function addLwcSeries(chart, typeName, opts) {
    const LWC = window.LightweightCharts;
    if (chart && typeof chart.addSeries === "function" && LWC && LWC[typeName]) {
      return chart.addSeries(LWC[typeName], opts);
    }
    const legacy = {
      CandlestickSeries: "addCandlestickSeries",
      LineSeries: "addLineSeries",
      HistogramSeries: "addHistogramSeries",
      AreaSeries: "addAreaSeries",
    }[typeName];
    if (chart && legacy && typeof chart[legacy] === "function") {
      return chart[legacy](opts);
    }
    throw new Error("Unsupported LightweightCharts series type: " + typeName);
  }

  function initCharts() {
    const LWC = window.LightweightCharts;
    const c = getChartColors();
    const mainEl = document.getElementById("mainChart");
    const rsiEl = document.getElementById("rsiChart");

    mainChart = LWC.createChart(mainEl, {
      layout: { background: { color: c.bg }, textColor: c.text, fontSize: 11, attributionLogo: false },
      grid: { vertLines: { color: c.grid }, horzLines: { color: c.grid } },
      crosshair: { mode: LWC.CrosshairMode.Normal },
      rightPriceScale: { borderColor: c.border, scaleMargins: { top: 0.08, bottom: 0.12 } },
      timeScale: { borderColor: c.border, timeVisible: true, secondsVisible: false, tickMarkFormatter: parisTick },
      localization: { locale: "fr-FR", timeFormatter: parisCrosshair },
      handleScroll: { mouseWheel: true, pressedMouseMove: true, horzTouchDrag: true, vertTouchDrag: true },
      handleScale: { axisPressedMouseMove: { time: true, price: true }, axisDoubleClickReset: { time: true, price: true }, mouseWheel: true, pinch: true }
    });
    // v0.5.1 : déverrouille l'auto-échelle dès un glissement vertical (doigt/souris), sinon LWC bloque le déplacement vertical
    (() => {
      let sx = 0, sy = 0, down = false, unlocked = false;
      mainEl.addEventListener("pointerdown", (e) => { if (state.drawMode) return; down = true; unlocked = false; sx = e.clientX; sy = e.clientY; }, { capture: true, passive: true });
      mainEl.addEventListener("pointermove", (e) => {
        if (!down || unlocked || state.drawMode) return;
        const dy = Math.abs(e.clientY - sy), dx = Math.abs(e.clientX - sx);
        if (dy > 4 && dy >= dx * 0.6) { unlocked = true; try { mainChart.priceScale("right").applyOptions({ autoScale: false }); } catch (_) {} }
      }, { capture: true, passive: true });
      const up = () => { down = false; };
      mainEl.addEventListener("pointerup", up, { capture: true, passive: true });
      mainEl.addEventListener("pointercancel", up, { capture: true, passive: true });
    })();

    candleSeries = addLwcSeries(mainChart, "CandlestickSeries", {
      upColor: "#22C55E",
      downColor: "#F87171",
      borderUpColor: "#22C55E",
      borderDownColor: "#F87171",
      wickUpColor: "#22C55E",
      wickDownColor: "#F87171"
    });

    // Session subtle bottom bar (Filtre horaire v4.3)
    sessionSeries = addLwcSeries(mainChart, "HistogramSeries", {
      priceScaleId: "sessions",
      priceFormat: { type: "volume" },
      lastValueVisible: false,
      priceLineVisible: false
    });
    mainChart.priceScale("sessions").applyOptions({
      scaleMargins: { top: 0.94, bottom: 0 },
      visible: false
    });

    bbUpperSeries = addLwcSeries(mainChart, "LineSeries", { color: "rgba(167, 139, 250, 0.65)", lineWidth: 1, lastValueVisible: false, priceLineVisible: false });
    bbMidSeries = addLwcSeries(mainChart, "LineSeries", { color: "rgba(167, 139, 250, 0.35)", lineWidth: 1, lineStyle: 2, lastValueVisible: false, priceLineVisible: false });
    bbLowerSeries = addLwcSeries(mainChart, "LineSeries", { color: "rgba(167, 139, 250, 0.65)", lineWidth: 1, lastValueVisible: false, priceLineVisible: false });

    ema20Series = addLwcSeries(mainChart, "LineSeries", { color: "#38BDF8", lineWidth: 1.5, lastValueVisible: false, priceLineVisible: false });
    ema50Series = addLwcSeries(mainChart, "LineSeries", { color: "#FFB454", lineWidth: 1.5, lastValueVisible: false, priceLineVisible: false });
    ema200Series = addLwcSeries(mainChart, "LineSeries", { color: "#EC94AB", lineWidth: 1.8, lastValueVisible: false, priceLineVisible: false });

    // RSI Chart (RSI Couleurs v4.2)
    rsiChart = LWC.createChart(rsiEl, {
      layout: { background: { color: c.bg }, textColor: c.text, fontSize: 11, attributionLogo: false },
      grid: { vertLines: { color: c.grid }, horzLines: { color: c.grid } },
      crosshair: { mode: LWC.CrosshairMode.Normal },
      rightPriceScale: { borderColor: c.border, scaleMargins: { top: 0.1, bottom: 0.1 } },
      timeScale: { borderColor: c.border, timeVisible: true, secondsVisible: false, tickMarkFormatter: parisTick },
      localization: { locale: "fr-FR", timeFormatter: parisCrosshair }
    });

    rsiSeries = addLwcSeries(rsiChart, "LineSeries", {
      lineWidth: 2,
      autoscaleInfoProvider: () => ({ priceRange: { minValue: 5, maxValue: 95 } }),
      priceFormat: { type: "price", precision: 1, minMove: 0.1 },
      lastValueVisible: true,
      priceLineVisible: false
    });
    rsiSeries.createPriceLine({ price: 70, color: "rgba(224, 138, 0, 0.55)", lineWidth: 1, lineStyle: 2, axisLabelVisible: true, title: "70" });
    rsiSeries.createPriceLine({ price: 50, color: "rgba(147, 164, 184, 0.35)", lineWidth: 1, lineStyle: 3, axisLabelVisible: false });
    rsiSeries.createPriceLine({ price: 30, color: "rgba(224, 138, 0, 0.55)", lineWidth: 1, lineStyle: 2, axisLabelVisible: true, title: "30" });

    // Sync time scales
    // Synchro anti-boucle (v0.3.4) : tolérance + verrou relâché à la frame suivante
    const syncRange = (src, dst, range) => {
      if (isSyncingTime || !range) return;
      const cur = dst.timeScale().getVisibleLogicalRange();
      if (cur && Math.abs(cur.from - range.from) <= 0.05 && Math.abs(cur.to - range.to) <= 0.05) return;
      isSyncingTime = true;
      try { dst.timeScale().setVisibleLogicalRange(range); } finally { isSyncingTime = false; }
    };
    mainChart.timeScale().subscribeVisibleLogicalRangeChange((range) => syncRange(mainChart, rsiChart, range));
    rsiChart.timeScale().subscribeVisibleLogicalRangeChange((range) => syncRange(rsiChart, mainChart, range));

    // OHLC hover readout
    mainChart.subscribeCrosshairMove((param) => {
      const el = document.getElementById("ohlcHover");
      if (!param || !param.seriesData) return;
      const bar = param.seriesData.get(candleSeries);
      if (bar) {
        el.textContent = `O ${fmtPx(bar.open)} · H ${fmtPx(bar.high)} · B ${fmtPx(bar.low)} · C ${fmtPx(bar.close)}`;
      }
    });

    // Manual drawing pointer handler (works cleanly with iPad touch, Apple Pencil, and Desktop)
    let drawPtrDown = null;
    mainEl.addEventListener("pointerdown", (e) => {
      if (!state.drawMode) return;
      drawPtrDown = { x: e.clientX, y: e.clientY };
    });
    mainEl.addEventListener("pointerup", (e) => {
      if (!state.drawMode || !drawPtrDown) return;
      const dist = Math.hypot(e.clientX - drawPtrDown.x, e.clientY - drawPtrDown.y);
      drawPtrDown = null;
      if (dist > 10) return; // ignore pan/drag gestures
      const rect = mainEl.getBoundingClientRect();
      handleChartDrawPoint(e.clientX - rect.left, e.clientY - rect.top);
    });

    // Responsive ResizeObserver
    const ro = new ResizeObserver(() => {
      if (mainEl.clientWidth > 0 && mainEl.clientHeight > 0) {
        mainChart.applyOptions({ width: mainEl.clientWidth, height: mainEl.clientHeight });
      }
      if (rsiEl.clientWidth > 0 && rsiEl.clientHeight > 0) {
        rsiChart.applyOptions({ width: rsiEl.clientWidth, height: rsiEl.clientHeight });
      }
    });
    ro.observe(mainEl);
    ro.observe(rsiEl);
  }

  function applyChartTheme() {
    if (!mainChart || !rsiChart) return;
    const c = getChartColors();
    const opts = {
      layout: { background: { color: c.bg }, textColor: c.text },
      grid: { vertLines: { color: c.grid }, horzLines: { color: c.grid } },
      rightPriceScale: { borderColor: c.border },
      timeScale: { borderColor: c.border }
    };
    mainChart.applyOptions(opts);
    rsiChart.applyOptions(opts);
    try {
      if (candleSeries) candleSeries.applyOptions({ upColor: c.up, downColor: c.down, borderUpColor: c.up, borderDownColor: c.down, wickUpColor: c.up, wickDownColor: c.down });
      if (bbUpperSeries) bbUpperSeries.applyOptions({ color: c.bbEdge });
      if (bbMidSeries) bbMidSeries.applyOptions({ color: c.bbMid });
      if (bbLowerSeries) bbLowerSeries.applyOptions({ color: c.bbEdge });
      if (ema20Series) ema20Series.applyOptions({ color: c.ema20 });
      if (ema50Series) ema50Series.applyOptions({ color: c.ema50 });
      if (ema200Series) ema200Series.applyOptions({ color: c.ema200 });
    } catch (_) {}
  }

  function clearSRLines() {
    for (const pl of srPriceLines) {
      try { candleSeries.removePriceLine(pl); } catch (_) {}
    }
    srPriceLines = [];
  }

  function renderChartsFromCandles(candles, fit = true) {
    if (!candles || !candles.length) return;
    const closes = candles.map(c => c.close);
    candleSeries.applyOptions({
      priceFormat: axisPriceFormat(closes[closes.length - 1])
    });

    candleSeries.setData(candles);

    // Bollinger Bands (20, 2) & EMA 20/50/200 (always computed for Copilote PRISM)
    const bb = calcBB(closes, 20, 2);
    const e20 = calcEMA(closes, 20);
    const e50 = calcEMA(closes, 50);
    const e200 = calcEMA(closes, 200);
    const lastIdx = closes.length - 1;
    state.latestTech = {
      lastClose: closes[lastIdx],
      bbUpper: bb.upper[lastIdx],
      bbMid: bb.mid[lastIdx],
      bbLower: bb.lower[lastIdx],
      ema20: e20[lastIdx],
      ema50: e50[lastIdx],
      ema200: e200[lastIdx]
    };

    if (state.layers.bb) {
      bbUpperSeries.setData(candles.map((c, i) => bb.upper[i] !== null ? { time: c.time, value: bb.upper[i] } : null).filter(Boolean));
      bbMidSeries.setData(candles.map((c, i) => bb.mid[i] !== null ? { time: c.time, value: bb.mid[i] } : null).filter(Boolean));
      bbLowerSeries.setData(candles.map((c, i) => bb.lower[i] !== null ? { time: c.time, value: bb.lower[i] } : null).filter(Boolean));
    } else {
      bbUpperSeries.setData([]); bbMidSeries.setData([]); bbLowerSeries.setData([]);
    }

    if (state.layers.ema) {
      ema20Series.setData(candles.map((c, i) => e20[i] !== null ? { time: c.time, value: e20[i] } : null).filter(Boolean));
      ema50Series.setData(candles.map((c, i) => e50[i] !== null ? { time: c.time, value: e50[i] } : null).filter(Boolean));
      ema200Series.setData(candles.map((c, i) => e200[i] !== null ? { time: c.time, value: e200[i] } : null).filter(Boolean));
    } else {
      ema20Series.setData([]); ema50Series.setData([]); ema200Series.setData([]);
    }

    // Pivots S/R auto (strictly separated & deduplicated v0.3)
    clearSRLines();
    if (state.layers.sr && candles.length >= 20) {
      const sr = computeSRLevels(candles, 5, 0.0015);
      state.latestSR = sr;
      sr.resistances.forEach((px, idx) => {
        srPriceLines.push(candleSeries.createPriceLine({
          price: px,
          color: "#F87171",
          axisLabelColor: "#F87171",
          axisLabelTextColor: "#06131F",
          lineWidth: 1,
          lineStyle: 2,
          axisLabelVisible: true,
          title: idx === 0 ? "R1" : "R2"
        }));
      });
      sr.supports.forEach((px, idx) => {
        srPriceLines.push(candleSeries.createPriceLine({
          price: px,
          color: "#22C55E",
          axisLabelColor: "#22C55E",
          axisLabelTextColor: "#06131F",
          lineWidth: 1,
          lineStyle: 2,
          axisLabelVisible: true,
          title: idx === 0 ? "S1" : "S2"
        }));
      });
    } else {
      state.latestSR = { resistances: [], supports: [] };
    }

    // Sessions overlay (Filtre horaire v4.3)
    if (state.layers.sessions) {
      const sData = candles.map(c => {
        const s = getSessionInfo(c.time * 1000);
        return { time: c.time, value: 1, color: s.color };
      });
      sessionSeries.setData(sData);
    } else {
      sessionSeries.setData([]);
    }

    // RSI (14) Couleurs v4.2: #E08A00 if >=70 or <=30, #8A949F otherwise
    const rsiArr = calcRSI(closes, 14);
    const rsiPoints = [];
    for (let i = 0; i < candles.length; i++) {
      const v = rsiArr[i];
      if (v !== null) {
        const col = (v >= 70 || v <= 30) ? "#E08A00" : "#8A949F";
        rsiPoints.push({ time: candles[i].time, value: v, color: col });
      } else {
        rsiPoints.push({ time: candles[i].time });
      }
    }
    rsiSeries.setData(rsiPoints);
    renderRsiDivergences(candles, rsiArr);

    const lastRsi = rsiPoints.length ? rsiPoints[rsiPoints.length - 1].value : null;
    state.latestRsi = lastRsi;
    const rsiEl = document.getElementById("rsiReadout");
    rsiEl.textContent = lastRsi !== null ? fmtNum(lastRsi, 1) : "—";
    rsiEl.style.color = (lastRsi !== null && (lastRsi >= 70 || lastRsi <= 30)) ? "#E08A00" : "var(--text)";

    const lastBar = candles[candles.length - 1];
    document.getElementById("ohlcHover").textContent =
      `O ${fmtPx(lastBar.open)} · H ${fmtPx(lastBar.high)} · B ${fmtPx(lastBar.low)} · C ${fmtPx(lastBar.close)}`;

    if (fit) {
      isSyncingTime = true;
      try { rsiChart.timeScale().fitContent(); mainChart.timeScale().fitContent(); } finally { isSyncingTime = false; }
      const lr = mainChart.timeScale().getVisibleLogicalRange();
      if (lr) { isSyncingTime = true; try { rsiChart.timeScale().setVisibleLogicalRange(lr); } finally { isSyncingTime = false; } }
    }
    if (typeof window.__prismUpdateV120 === "function") window.__prismUpdateV120();
  }

  // =========================================================================
  // UI UPDATES: TICKER, MTF, FUNDING, SESSIONS, RISK, CORR, MACRO, JOURNAL
  // =========================================================================
  function updateTickerUI(tk) {
    if (state.externalFeedActive || state.coldTrainingActive) return;
    if (tk && tk.instId && state.instId && String(tk.instId) !== String(state.instId)) return;
    state.ticker = tk;
    const last = Number(tk.last);
    const open24 = Number(tk.open24h);
    const chgPct = open24 > 0 ? ((last - open24) / open24) * 100 : 0;

    document.getElementById("livePrice").textContent = fmtPx(last) + " $";
    const chgEl = document.getElementById("liveChg");
    chgEl.textContent = (chgPct >= 0 ? "+" : "") + fmtNum(chgPct, 2) + "%";
    chgEl.className = "ticker-chg " + (chgPct >= 0 ? "up" : "down");

    // Pre-fill entry price if empty
    const entryInput = document.getElementById("calcEntry");
    if (!entryInput.value) {
      entryInput.value = last;
      const stopInput = document.getElementById("calcStop");
      const tpInput = document.getElementById("calcTp");
      if (!stopInput.value) stopInput.value = Number((last * 0.985).toFixed(pricePrecision(last)));
      if (!tpInput.value) tpInput.value = Number((last * 1.03).toFixed(pricePrecision(last)));
      recalcRisk();
    }
    updatePositionLiveMetrics();
  }

  function updateAtrRank4h(candles4h) {
    state.latestAtrRank4h = calcAtrRank4h(candles4h);
    updateRadarUI();
  }

  function renderRetMtfChartLines(activeEval) {
    if (!candleSeries) return;
    for (const pl of retLevelPriceLines) {
      try { candleSeries.removePriceLine(pl); } catch (_) {}
    }
    retLevelPriceLines = [];
    if (!state.layers.retLevels || !activeEval) return;
    if (Number.isFinite(activeEval.conf)) {
      retLevelPriceLines.push(candleSeries.createPriceLine({
        price: activeEval.conf,
        color: "#60A5FA",
        lineWidth: 1,
        lineStyle: LightweightCharts.LineStyle.Dashed,
        axisLabelVisible: true,
        title: "Conf. RET v3"
      }));
    }
    if (Number.isFinite(activeEval.inv)) {
      retLevelPriceLines.push(candleSeries.createPriceLine({
        price: activeEval.inv,
        color: "#F59E0B",
        axisLabelColor: "#F59E0B",
        axisLabelTextColor: "#06131F",
        lineWidth: 1,
        lineStyle: LightweightCharts.LineStyle.Dotted,
        axisLabelVisible: true,
        title: "Inval. RET v3"
      }));
    }
  }

  function updateMTFUI(mtfMap) {
    const tfs = ["15m", "1H", "4H", "1D", "1W"];
    const tbody = document.getElementById("mtfTableBody");
    tbody.innerHTML = "";
    const coreTrends = [];
    const rows = {};
    let activeEval = null;
    const activeTfLbl = tfs.includes(state.tf) ? state.tf : "15m";

    for (const tf of tfs) {
      const ev = evalMTFSeries(mtfMap[tf] || []);
      rows[tf] = ev;
      if (tf === "15m" || tf === "1H" || tf === "4H") coreTrends.push(ev.trend);
      if (tf === activeTfLbl) activeEval = ev;

      const tr = document.createElement("tr");
      if (tf === activeTfLbl) tr.className = "active-tf-row";
      const rsiStr = ev.rsi !== null ? fmtNum(ev.rsi, 1) : "—";
      const rsiStyle = (ev.rsi !== null && (ev.rsi >= 70 || ev.rsi <= 30)) ? 'style="color:#E08A00;font-weight:700"' : "";
      tr.innerHTML = `
        <td><strong>${tf}</strong></td>
        <td><span class="status-tag ${ev.trendClass}">${ev.trend}</span></td>
        <td ${rsiStyle}>${rsiStr}</td>
        <td>${ev.stateLabel}</td>
      `;
      tbody.appendChild(tr);
    }

    const allBull = coreTrends.every(t => t === "Haussier");
    const allBear = coreTrends.every(t => t === "Baissier");
    const badge = document.getElementById("mtfGlobalBadge");
    if (allBull) {
      badge.textContent = "Aligné Haussier (3/3)";
      badge.className = "status-tag bull";
      state.latestMtfSummary = "Aligné Haussier (3/3)";
    } else if (allBear) {
      badge.textContent = "Aligné Baissier (3/3)";
      badge.className = "status-tag bear";
      state.latestMtfSummary = "Aligné Baissier (3/3)";
    } else {
      badge.textContent = "Mixte / Transition";
      badge.className = "status-tag warn";
      state.latestMtfSummary = `Mixte (${coreTrends.join("/")})`;
    }

    const tfLblEl = document.getElementById("retActiveTf");
    if (tfLblEl) tfLblEl.textContent = activeTfLbl;
    if (activeEval) {
      document.getElementById("retConf").textContent = activeEval.conf ? fmtPx(activeEval.conf) : "—";
      document.getElementById("retInv").textContent = activeEval.inv ? fmtPx(activeEval.inv) : "—";
    }
    state.latestMtfEvals = { trends: coreTrends, rows, activeTf: activeTfLbl, allBull, allBear, activeEval };
    renderRetMtfChartLines(activeEval);
    updateRadarUI();
  }

  function updateFundingUI(fr) {
    state.funding = fr;
    if (!fr) {
      const valEl = document.getElementById("fundingVal");
      const badge = document.getElementById("fundingAlertBadge");
      const nextEl = document.getElementById("fundingNext");
      const fill = document.getElementById("fundingBarFill");
      if (valEl) { valEl.textContent = "— (Spot)"; valEl.style.color = "var(--text-muted)"; }
      if (badge) { badge.textContent = "Spot (sans funding)"; badge.className = "status-tag neutral"; }
      if (nextEl) nextEl.textContent = "—";
      if (fill) fill.style.width = "0%";
      renderFundingHistogram();
      updateRadarUI();
      return;
    }
    const ratePct = Number(fr.fundingRate) * 100;
    const absPct = Math.abs(ratePct);
    const valEl = document.getElementById("fundingVal");
    valEl.textContent = (ratePct >= 0 ? "+" : "") + fmtNum(ratePct, 4) + "\u00a0%";

    const badge = document.getElementById("fundingAlertBadge");
    if (absPct >= 0.05) {
      badge.textContent = "ALERTE EXTRÊME (≥0,05%)";
      badge.className = "status-tag danger";
      valEl.style.color = "var(--red)";
    } else if (absPct >= 0.025) {
      badge.textContent = "Élevé";
      badge.className = "status-tag warn";
      valEl.style.color = "var(--amber)";
    } else {
      badge.textContent = "Normal (±0,01%)";
      badge.className = "status-tag ok";
      valEl.style.color = "var(--text)";
    }

    // Countdown to next 8h settlement
    const nextMs = Number(fr.fundingTime);
    if (Number.isFinite(nextMs)) {
      const diffMin = Math.max(0, Math.round((nextMs - Date.now()) / 60000));
      const h = Math.floor(diffMin / 60);
      const m = diffMin % 60;
      document.getElementById("fundingNext").textContent = `${h}h ${String(m).padStart(2, "0")}m (${fmtParisShort.format(new Date(nextMs))})`;
    }

    // Visual bar (-0.10% to +0.10% mapped to 0..100%)
    const clamped = Math.max(-0.10, Math.min(0.10, ratePct));
    const fill = document.getElementById("fundingBarFill");
    const pctWidth = (Math.abs(clamped) / 0.10) * 50;
    fill.style.width = pctWidth + "%";
    fill.style.left = clamped >= 0 ? "50%" : (50 - pctWidth) + "%";
    fill.style.background = absPct >= 0.05 ? "var(--red)" : absPct >= 0.025 ? "var(--amber)" : "var(--accent)";
    renderFundingHistogram();
    updateRadarUI();
  }

  function renderFundingHistogram() {
    const canvas = document.getElementById("fundingHistCanvas");
    const wrap = document.getElementById("fundingHistWrap");
    const spotMsg = document.getElementById("fundingSpotMsg");
    const avgEl = document.getElementById("fundingAvg7");
    const lastEl = document.getElementById("fundingLastSettled");
    if (!canvas || !wrap) return;

    const isSwap = state.instId && state.instId.endsWith("-SWAP");
    const hist = Array.isArray(state.fundingHistory) ? state.fundingHistory : [];

    if (!isSwap) {
      if (spotMsg) spotMsg.classList.remove("hidden");
      if (avgEl) avgEl.textContent = "—";
      if (lastEl) lastEl.textContent = "—";
      state.fundingAvg7Pct = null;
      const ctx = canvas.getContext("2d");
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      return;
    }
    if (spotMsg) spotMsg.classList.add("hidden");

    const last21 = hist.slice(-21);
    const avg7 = last21.length ? last21.reduce((s, d) => s + d.ratePct, 0) / last21.length : null;
    state.fundingAvg7Pct = avg7;
    if (avgEl) avgEl.textContent = avg7 !== null ? ((avg7 >= 0 ? "+" : "") + fmtNum(avg7, 4) + " %") : "—";

    const latestSettled = hist.length ? hist[hist.length - 1] : null;
    if (lastEl) {
      if (latestSettled) {
        const d = new Date(latestSettled.time);
        const parisStr = (window.PrismLotB && window.PrismLotB.formatParisTimeHM)
          ? window.PrismLotB.formatParisTimeHM(d.getTime())
          : new Intl.DateTimeFormat("fr-FR", { timeZone: "Europe/Paris", hour: "2-digit", minute: "2-digit", hour12: false }).format(d) + " Paris";
        lastEl.textContent = `${latestSettled.ratePct >= 0 ? "+" : ""}${fmtNum(latestSettled.ratePct, 4)} % (${parisStr})`;
      } else {
        lastEl.textContent = "—";
      }
    }

    const rect = wrap.getBoundingClientRect();
    const W = Math.max(220, rect.width || 300);
    const H = Math.max(60, rect.height || 82);
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.round(W * dpr);
    canvas.height = Math.round(H * dpr);
    const ctx = canvas.getContext("2d");
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, W, H);

    if (!hist.length) return;
    const show05 = Boolean(document.getElementById("toggleFund05")?.checked);
    const maxData = Math.max(...hist.map(d => Math.abs(d.ratePct)), 0.015);
    const yLim = Math.max(show05 ? 0.058 : 0.018, maxData * 1.18);
    const padX = 6, padY = 8;
    const midY = H / 2;
    const scaleY = (H / 2 - padY) / yLim;

    ctx.strokeStyle = "rgba(148, 163, 184, 0.45)";
    ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(padX, midY); ctx.lineTo(W - padX, midY); ctx.stroke();

    const drawRef = (pct, col, lbl) => {
      for (const sgn of [1, -1]) {
        const y = midY - sgn * pct * scaleY;
        if (y < 2 || y > H - 2) continue;
        ctx.save();
        ctx.setLineDash([3, 3]);
        ctx.strokeStyle = col;
        ctx.lineWidth = 1;
        ctx.beginPath(); ctx.moveTo(padX, y); ctx.lineTo(W - padX, y); ctx.stroke();
        ctx.restore();
        ctx.fillStyle = col;
        ctx.font = "600 9px ui-monospace, monospace";
        ctx.textAlign = "right";
        ctx.fillText((sgn > 0 ? "+" : "-") + lbl, W - padX - 2, y - 2);
      }
    };
    drawRef(0.01, "rgba(148, 163, 184, 0.75)", "0,01%");
    if (show05) drawRef(0.05, "rgba(248, 113, 113, 0.75)", "0,05%");

    const plotW = W - padX * 2;
    const step = plotW / hist.length;
    const barW = Math.max(2, step - 1.5);
    hist.forEach((d, i) => {
      const x = padX + i * step + 0.5;
      const h = Math.max(1.5, Math.abs(d.ratePct) * scaleY);
      const y = d.ratePct >= 0 ? midY - h : midY;
      ctx.fillStyle = Math.abs(d.ratePct) >= 0.05
        ? "#F87171"
        : d.ratePct >= 0.01
          ? "#F59E0B"
          : d.ratePct <= -0.01
            ? "#2DD4BF"
            : "#60A5FA";
      ctx.fillRect(x, y, barW, h);
    });
  }

  function updateClockAndSession() {
    const now = Date.now();
    document.getElementById("parisClock").textContent = fmtParisFull.format(new Date(now)) + " Paris";
    const sess = getSessionInfo(now);
    document.getElementById("sessionBadge").textContent = "Session : " + sess.name;
    document.getElementById("sessionDetailBadge").textContent = sess.name;
    document.querySelectorAll(".session-item").forEach(el => {
      el.classList.toggle("active", Number(el.dataset.sess) === sess.id);
    });
    renderMacroStrip();
    updateRadarUI();
  }

  // =========================================================================
  // v0.3: RADAR OBJECTIF DE CONDITIONS PRISM (LECTURE FACTUELLE UNIQUEMENT)
  // =========================================================================
  function setRadarDot(id, cls) {
    const el = document.getElementById(id);
    if (!el) return;
    el.className = "rdot" + (cls ? " " + cls : "");
  }

  function updateRadarUI() {
    const mtf = state.latestMtfEvals;
    const fr = state.funding;
    const sess = getSessionInfo(Date.now());

    // 1. Alignement MTF (15m / 1H / 4H)
    const c1Bull = Boolean(mtf && mtf.allBull);
    const c1Bear = Boolean(mtf && mtf.allBear);
    const mtfVal = !mtf ? "—" : c1Bull ? "3/3 Haussier" : c1Bear ? "3/3 Baissier" : "Mixte";

    // 3. Retournement MTF v3 (confirmé/probable ou rebond/repli dans le sens du biais)
    const code = mtf && mtf.activeEval ? mtf.activeEval.stateCode : -1;
    const c3Bull = [2, 3, 4, 5].includes(code);
    const c3Bear = [1, 6, 7, 8].includes(code);
    const retVal = mtf && mtf.activeEval ? mtf.activeEval.stateLabel : "—";

    // 4. Funding Rate normal (|funding| < 0,05%)
    const absFr = fr ? Math.abs(Number(fr.fundingRate) * 100) : null;
    const c4Ok = absFr !== null && absFr < 0.05;
    const fundVal = absFr === null ? "—" : (c4Ok ? "Normal" : "Extrême ≥0,05%");

    // 5. Session active (Europe / Ouverture US / Après-midi US)
    const c5Ok = [1, 2, 3].includes(sess.id);
    const sessVal = sess.name;

    const bullScore = (c1Bull ? 1 : 0) + (c3Bull ? 1 : 0) + (c4Ok ? 1 : 0) + (c5Ok ? 1 : 0);
    const bearScore = (c1Bear ? 1 : 0) + (c3Bear ? 1 : 0) + (c4Ok ? 1 : 0) + (c5Ok ? 1 : 0);

    const bullBadge = document.getElementById("radarBullScore");
    const bearBadge = document.getElementById("radarBearScore");
    if (bullBadge) bullBadge.textContent = `H ${bullScore}/4`;
    if (bearBadge) bearBadge.textContent = `B ${bearScore}/4`;

    setRadarDot("rdBullMtf", c1Bull ? "bull-on" : "");
    setRadarDot("rdBearMtf", c1Bear ? "bear-on" : "");
    setRadarDot("rdBullRet", c3Bull ? "bull-on" : "");
    setRadarDot("rdBearRet", c3Bear ? "bear-on" : "");
    setRadarDot("rdBullFund", c4Ok ? "bull-on" : "");
    setRadarDot("rdBearFund", c4Ok ? "bear-on" : "");
    setRadarDot("rdBullSess", c5Ok ? "bull-on" : "");
    setRadarDot("rdBearSess", c5Ok ? "bear-on" : "");

    const setTxt = (id, txt) => { const el = document.getElementById(id); if (el) el.textContent = txt; };
    setTxt("rvMtf", mtfVal);
    setTxt("rvRet", retVal);
    setTxt("rvFund", fundVal);
    setTxt("rvSess", sessVal);
  }

  // =========================================================================
  // v0.3: MA POSITION SUR LE GRAPHIQUE (100% LECTURE SEULE, PAR ACTIF)
  // =========================================================================
  function getSavedPositions() {
    try { return JSON.parse(localStorage.getItem(STORAGE_KEYS.positions) || "{}"); }
    catch (_) { return {}; }
  }

  function savePositions(map) {
    localStorage.setItem(STORAGE_KEYS.positions, JSON.stringify(map));
    if (typeof updateAnalysesPosBadge === "function") updateAnalysesPosBadge();
    if (document.getElementById("tab-analyses")?.classList.contains("active") && typeof refreshPositionsDiagnostics === "function") {
      refreshPositionsDiagnostics();
    }
    try {
      window.dispatchEvent(new CustomEvent("prism:positions-updated", { detail: { count: Object.keys(map || {}).length } }));
    } catch (_) {}
  }

  window.__prismRefreshPositions = function () {
    if (typeof updateAnalysesPosBadge === "function") updateAnalysesPosBadge();
    if (typeof loadPositionInputsForAsset === "function") loadPositionInputsForAsset();
    if (typeof renderPositionOnChart === "function") renderPositionOnChart();
    if (document.getElementById("tab-analyses")?.classList.contains("active") && typeof refreshPositionsDiagnostics === "function") {
      refreshPositionsDiagnostics();
    }
  };

  function clearPositionLines() {
    for (const pl of positionPriceLines) {
      try { candleSeries.removePriceLine(pl); } catch (_) {}
    }
    positionPriceLines = [];
  }

  function renderPositionOnChart() {
    clearPositionLines();
    const map = getSavedPositions();
    const pos = map[state.instId] || null;
    const badge = document.getElementById("posChartBadge");
    const shortcut = document.getElementById("jumpPosBtn");

    const riskBadgeEl = document.getElementById("chartRiskBadge");
    if (!pos || !Number.isFinite(pos.entry) || pos.entry <= 0) {
      if (badge) { badge.textContent = "Aucune"; badge.className = "status-tag neutral"; }
      if (shortcut) { shortcut.classList.remove("has-pos"); shortcut.textContent = "📍 Position"; }
      if (riskBadgeEl) riskBadgeEl.classList.add("hidden");
      updatePositionLiveMetrics();
      if (typeof updateExpressCheckUI === "function") updateExpressCheckUI();
      return;
    }

    positionPriceLines.push(candleSeries.createPriceLine({
      price: pos.entry,
      color: "#38BDF8",
      lineWidth: 2,
      lineStyle: 0,
      axisLabelVisible: true,
      title: pos.side === "SHORT" ? "ENTRÉE (S)" : "ENTRÉE (L)"
    }));

    if (Number.isFinite(pos.stop) && pos.stop > 0) {
      positionPriceLines.push(candleSeries.createPriceLine({
        price: pos.stop,
        color: "#F87171",
        axisLabelColor: "#F87171",
        axisLabelTextColor: "#06131F",
        lineWidth: 2,
        lineStyle: 2,
        axisLabelVisible: true,
        title: "STOP"
      }));
    }

    if (Number.isFinite(pos.tp) && pos.tp > 0) {
      positionPriceLines.push(candleSeries.createPriceLine({
        price: pos.tp,
        color: "#22C55E",
        axisLabelColor: "#22C55E",
        axisLabelTextColor: "#06131F",
        lineWidth: 2,
        lineStyle: 2,
        axisLabelVisible: true,
        title: "TP"
      }));
    }

    if (Number.isFinite(pos.liq) && pos.liq > 0) {
      positionPriceLines.push(candleSeries.createPriceLine({
        price: pos.liq,
        color: "#A855F7",
        lineWidth: 1,
        lineStyle: 3,
        axisLabelVisible: true,
        title: "LIQ"
      }));
    }

    if (badge) {
      badge.textContent = pos.side === "SHORT" ? "Short affiché" : "Long affiché";
      badge.className = "status-tag " + (pos.side === "SHORT" ? "bear" : "bull");
    }
    if (shortcut) {
      shortcut.classList.add("has-pos");
      shortcut.textContent = pos.side === "SHORT" ? "📍 Position (S)" : "📍 Position (L)";
    }
    if (riskBadgeEl && window.PrismLotB && window.PrismLotB.computePositionRisk) {
      const declaredCap = typeof getDeclaredCapitalEur === "function" ? getDeclaredCapitalEur() : null;
      const rInfo = window.PrismLotB.computePositionRisk(pos, 100, declaredCap);
      const parts = [];
      if (rInfo.riskUsdc !== null) {
        parts.push(`Risque stop : ${fmtNum(rInfo.riskUsdc, 2)} USDC / ${rInfo.ceilingEur} € (${Math.round(rInfo.pctOfCeiling)} %)`);
      } else if (rInfo.stopDistPct !== null) {
        parts.push(`Dist. stop : ${fmtNum(rInfo.stopDistPct, 2)} %`);
      }
      if (rInfo.rr !== null) {
        parts.push(`R/R 1:${fmtNum(rInfo.rr, 2)}`);
      }
      if (rInfo.leverageAlert) {
        parts.push(`⚠️ Levier > 1× (limite PRISM)`);
      }
      if (parts.length) {
        riskBadgeEl.textContent = parts.join(" · ");
        riskBadgeEl.classList.toggle("over-cap", Boolean(rInfo.overCeiling || rInfo.leverageAlert));
        riskBadgeEl.classList.remove("hidden");
      } else {
        riskBadgeEl.classList.add("hidden");
      }
    }
    updatePositionLiveMetrics();
    if (typeof updateExpressCheckUI === "function") updateExpressCheckUI();
  }

  function loadPositionInputsForAsset() {
    const map = getSavedPositions();
    const pos = map[state.instId] || null;
    document.getElementById("posSide").value = pos ? pos.side : "LONG";
    document.getElementById("posEntry").value = pos && Number.isFinite(pos.entry) ? pos.entry : "";
    document.getElementById("posStop").value = pos && Number.isFinite(pos.stop) ? pos.stop : "";
    document.getElementById("posTp").value = pos && Number.isFinite(pos.tp) ? pos.tp : "";
    document.getElementById("posMargin").value = pos && Number.isFinite(pos.margin) ? pos.margin : "";
    const levEl = document.getElementById("posLev");
    const liqEl = document.getElementById("posLiq");
    if (levEl) levEl.value = pos && Number.isFinite(pos.leverage) ? pos.leverage : "1";
    if (liqEl) liqEl.value = pos && Number.isFinite(pos.liq) ? pos.liq : "";
    renderPositionOnChart();
  }

  function updatePositionLiveMetrics() {
    const deltaEl = document.getElementById("posLiveDelta");
    const rrEl = document.getElementById("posLiveRR");
    if (!deltaEl || !rrEl) return;

    const pos = getSavedPositions()[state.instId] || null;
    if (!pos || !Number.isFinite(pos.entry) || pos.entry <= 0) {
      deltaEl.textContent = "—";
      deltaEl.className = "";
      rrEl.textContent = "—";
      return;
    }

    const last = state.ticker ? Number(state.ticker.last)
      : (state.candles.length ? state.candles[state.candles.length - 1].close : null);

    if (Number.isFinite(last) && last > 0) {
      const dir = pos.side === "SHORT" ? -1 : 1;
      const deltaPct = dir * ((last - pos.entry) / pos.entry) * 100;
      deltaEl.textContent = (deltaPct >= 0 ? "+" : "") + fmtNum(deltaPct, 2) + " %";
      deltaEl.className = deltaPct >= 0 ? "pos-delta-up" : "pos-delta-down";
    } else {
      deltaEl.textContent = "—";
      deltaEl.className = "";
    }

    const stopDist = (Number.isFinite(pos.stop) && pos.stop > 0) ? Math.abs(pos.entry - pos.stop) : 0;
    const tpDist = (Number.isFinite(pos.tp) && pos.tp > 0) ? Math.abs(pos.tp - pos.entry) : 0;
    let rrText = "—";
    if (stopDist > 0 && tpDist > 0) {
      rrText = "1 : " + fmtNum(tpDist / stopDist, 2);
      if (Number.isFinite(last) && last > 0) {
        const dir = pos.side === "SHORT" ? -1 : 1;
        const curR = (dir * (last - pos.entry)) / stopDist;
        rrText += ` (${curR >= 0 ? "+" : ""}${fmtNum(curR, 2)} R)`;
      }
    } else if (stopDist > 0 && Number.isFinite(last) && last > 0) {
      const dir = pos.side === "SHORT" ? -1 : 1;
      const curR = (dir * (last - pos.entry)) / stopDist;
      rrText = `${curR >= 0 ? "+" : ""}${fmtNum(curR, 2)} R`;
    }
    rrEl.textContent = rrText;
  }

  // =========================================================================
  // v0.3: TRACÉ MANUEL AU DOIGT / APPLE PENCIL (LOCALSTORAGE PAR ACTIF)
  // =========================================================================
  function getSavedDrawingsMap() {
    try { return JSON.parse(localStorage.getItem(STORAGE_KEYS.drawings) || "{}"); }
    catch (_) { return {}; }
  }

  function saveDrawingsMap(map) {
    localStorage.setItem(STORAGE_KEYS.drawings, JSON.stringify(map));
  }

  function getAssetDrawings(instId = state.instId) {
    const map = getSavedDrawingsMap();
    const list = map[instId];
    return Array.isArray(list) ? list : [];
  }

  function setAssetDrawings(items, instId = state.instId) {
    const map = getSavedDrawingsMap();
    map[instId] = items;
    saveDrawingsMap(map);
  }

  function clearManualDrawingsFromChart() {
    for (const pl of drawingHLineHandles) {
      try { candleSeries.removePriceLine(pl); } catch (_) {}
    }
    drawingHLineHandles = [];
    for (const s of drawingTrendSeries) {
      try { mainChart.removeSeries(s); } catch (_) {}
    }
    drawingTrendSeries = [];
  }

  function updateDrawToolbarUI() {
    const items = getAssetDrawings();
    const hBtn = document.getElementById("drawHlineBtn");
    const tBtn = document.getElementById("drawTrendBtn");
    const zBtn = document.getElementById("drawZoneBtn");
    const stEl = document.getElementById("drawStatus");
    const wrap = document.getElementById("mainChartWrap");

    if (hBtn) hBtn.classList.toggle("active", state.drawMode === "hline");
    if (tBtn) tBtn.classList.toggle("active", state.drawMode === "trendline");
    if (zBtn) zBtn.classList.toggle("active", state.drawMode === "zone");
    if (wrap) wrap.classList.toggle("draw-mode-active", state.drawMode !== null);

    if (stEl) {
      if (state.drawMode === "hline") {
        stEl.textContent = "Touchez le graphique pour poser la ligne…";
        stEl.classList.add("hint");
      } else if (state.drawMode === "trendline") {
        stEl.textContent = state.drawPendingPoint
          ? "Point 2/2 : touchez le graphique…"
          : "Point 1/2 : touchez le graphique…";
        stEl.classList.add("hint");
      } else if (state.drawMode === "zone") {
        stEl.textContent = state.drawPendingPoint
          ? "Borne 2/2 : touchez la seconde limite de prix…"
          : "Borne 1/2 : touchez la première limite de prix…";
        stEl.classList.add("hint");
      } else {
        stEl.textContent = items.length <= 1 ? `${items.length} tracé` : `${items.length} tracés`;
        stEl.classList.remove("hint");
      }
    }
  }

  function setDrawMode(mode) {
    state.drawMode = (state.drawMode === mode) ? null : mode;
    state.drawPendingPoint = null;
    updateDrawToolbarUI();
  }

  function renderManualDrawings() {
    clearManualDrawingsFromChart();
    const items = getAssetDrawings();

    for (const item of items) {
      if (item.type === "hline" && Number.isFinite(item.price)) {
        const pl = candleSeries.createPriceLine({
          price: item.price,
          color: "#F59E0B",
          axisLabelColor: "#F59E0B",
          axisLabelTextColor: "#06131F",
          lineWidth: 2,
          lineStyle: 0,
          axisLabelVisible: true,
          title: "Niv."
        });
        drawingHLineHandles.push(pl);
      } else if (item.type === "zone" && Number.isFinite(item.p1Price) && Number.isFinite(item.p2Price)) {
        const hi = Math.max(item.p1Price, item.p2Price);
        const lo = Math.min(item.p1Price, item.p2Price);
        drawingHLineHandles.push(candleSeries.createPriceLine({
          price: hi, color: "rgba(56, 189, 248, 0.75)", lineWidth: 1, lineStyle: 2, axisLabelVisible: true, title: "Zone H"
        }));
        drawingHLineHandles.push(candleSeries.createPriceLine({
          price: lo, color: "rgba(56, 189, 248, 0.75)", lineWidth: 1, lineStyle: 2, axisLabelVisible: true, title: "Zone B"
        }));
      } else if (item.type === "trendline" && item.p1 && item.p2) {
        const pts = [item.p1, item.p2].sort((a, b) => a.time - b.time);
        if (pts[0].time < pts[1].time && Number.isFinite(pts[0].price) && Number.isFinite(pts[1].price)) {
          try {
            const ls = addLwcSeries(mainChart, "LineSeries", {
              color: "#E879F9",
              lineWidth: 2,
              lastValueVisible: false,
              priceLineVisible: false,
              crosshairMarkerVisible: false
            });
            ls.setData([
              { time: pts[0].time, value: pts[0].price },
              { time: pts[1].time, value: pts[1].price }
            ]);
            drawingTrendSeries.push(ls);
          } catch (_) {}
        }
      }
    }
    if (typeof renderZoneOverlays === "function") renderZoneOverlays();
    updateDrawToolbarUI();
  }

  function resolveTimeFromX(localX) {
    if (mainChart) {
      const ct = mainChart.timeScale().coordinateToTime(localX);
      if (typeof ct === "number") return ct;
      const logical = mainChart.timeScale().coordinateToLogical(localX);
      if (typeof logical === "number" && state.candles.length) {
        const idx = Math.max(0, Math.min(state.candles.length - 1, Math.round(logical)));
        return state.candles[idx].time;
      }
    }
    if (state.candles.length) {
      return state.candles[state.candles.length - 1].time;
    }
    return Math.floor(Date.now() / 1000);
  }

  function handleChartDrawPoint(localX, localY) {
    if (!state.drawMode) return;
    const price = candleSeries.coordinateToPrice(localY);
    if (!Number.isFinite(price) || price <= 0) return;

    if (state.drawMode === "hline") {
      const items = getAssetDrawings();
      items.push({ id: String(Date.now()), type: "hline", price });
      setAssetDrawings(items);
      state.drawMode = null;
      state.drawPendingPoint = null;
      renderManualDrawings();
      return;
    }

    if (state.drawMode === "trendline") {
      const t = resolveTimeFromX(localX);
      if (!state.drawPendingPoint) {
        state.drawPendingPoint = { time: t, price };
        updateDrawToolbarUI();
      } else {
        let p1 = state.drawPendingPoint;
        let p2 = { time: t, price };
        if (p1.time === p2.time) {
          const step = state.candles.length >= 2
            ? Math.max(60, state.candles[state.candles.length - 1].time - state.candles[state.candles.length - 2].time)
            : 900;
          p2 = { time: p2.time + step, price: p2.price };
        }
        const sorted = [p1, p2].sort((a, b) => a.time - b.time);
        const items = getAssetDrawings();
        items.push({ id: String(Date.now()), type: "trendline", p1: sorted[0], p2: sorted[1] });
        setAssetDrawings(items);
        state.drawMode = null;
        state.drawPendingPoint = null;
        renderManualDrawings();
      }
    } else if (state.drawMode === "zone") {
      if (!state.drawPendingPoint) {
        state.drawPendingPoint = { price };
        updateDrawToolbarUI();
      } else {
        const items = getAssetDrawings();
        items.push({ id: String(Date.now()), type: "zone", p1Price: state.drawPendingPoint.price, p2Price: price });
        setAssetDrawings(items);
        state.drawMode = null;
        state.drawPendingPoint = null;
        renderManualDrawings();
      }
    }
  }

  function undoLastDrawing() {
    if (state.drawPendingPoint) {
      state.drawPendingPoint = null;
      updateDrawToolbarUI();
      return;
    }
    const items = getAssetDrawings();
    if (!items.length) return;
    items.pop();
    setAssetDrawings(items);
    renderManualDrawings();
  }

  function clearAllDrawingsForAsset() {
    state.drawMode = null;
    state.drawPendingPoint = null;
    setAssetDrawings([]);
    renderManualDrawings();
  }

  // =========================================================================
  // v0.5: BLOCS GRATUITS (0 €) — COT CFTC, ARGENT ENTRANT, MÈCHE MÉDIANE, SWEEP 1D, FVG 1W
  // =========================================================================
  const CFTC_COT_URL = "https://publicreporting.cftc.gov/resource/gpe5-46if.json?$where=market_and_exchange_names=%27BITCOIN%20-%20CHICAGO%20MERCANTILE%20EXCHANGE%27&$order=report_date_as_yyyy_mm_dd%20DESC&$limit=2";
  const DEFILLAMA_STABLES_URL = "https://stablecoins.llama.fi/stablecoincharts/all";
  const MACRO_SNAPSHOT_URL = "data/macro_snapshot.json?v=0.5";

  function fmtDateFr(isoStr) {
    if (!isoStr || typeof isoStr !== "string") return "n.d.";
    const m = isoStr.match(/^(\d{4})-(\d{2})-(\d{2})/);
    return m ? `${m[3]}/${m[2]}/${m[1]}` : isoStr;
  }

  function fmtSignedInt(n) {
    if (!Number.isFinite(n)) return "n.d.";
    const r = Math.round(n);
    return (r > 0 ? "+" : "") + r.toLocaleString("fr-FR");
  }

  function fmtUsdCompact(usd) {
    if (!Number.isFinite(usd)) return "n.d.";
    const abs = Math.abs(usd);
    const sign = usd < 0 ? "−" : "";
    if (abs >= 1e9) return `${sign}${fmtNum(abs / 1e9, 2)} Md$`;
    if (abs >= 1e6) return `${sign}${fmtNum(abs / 1e6, 1)} M$`;
    return `${sign}${Math.round(abs).toLocaleString("fr-FR")} $`;
  }

  function fmtSignedUsdM(millions) {
    if (!Number.isFinite(millions)) return "n.d.";
    const sign = millions > 0 ? "+" : millions < 0 ? "−" : "";
    const abs = Math.abs(millions);
    if (abs >= 1000) return `${sign}${fmtNum(abs / 1000, 2)} Md$`;
    return `${sign}${fmtNum(abs, 1)} M$`;
  }

  async function fetchJsonWithTimeout(url, timeoutMs) {
    const ctrl = typeof AbortController !== "undefined" ? new AbortController() : null;
    const timer = ctrl ? setTimeout(() => ctrl.abort(), timeoutMs) : null;
    try {
      const res = await fetch(url, ctrl ? { signal: ctrl.signal } : undefined);
      if (!res.ok) throw new Error("HTTP " + res.status);
      return await res.json();
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  function parseCftcRows(rows) {
    if (!Array.isArray(rows) || rows.length === 0) return null;
    const r0 = rows[0];
    const amLong = Number(r0.asset_mgr_positions_long);
    const amShort = Number(r0.asset_mgr_positions_short);
    if (!Number.isFinite(amLong) || !Number.isFinite(amShort)) return null;
    const amNet = amLong - amShort;
    const r1 = rows[1] || null;
    let prevAmNet = null;
    let chgNet = null;
    let prevReportDate = null;
    if (r1 && Number.isFinite(Number(r1.asset_mgr_positions_long)) && Number.isFinite(Number(r1.asset_mgr_positions_short))) {
      prevAmNet = Number(r1.asset_mgr_positions_long) - Number(r1.asset_mgr_positions_short);
      chgNet = amNet - prevAmNet;
      prevReportDate = String(r1.report_date_as_yyyy_mm_dd || "").slice(0, 10) || null;
    } else if (Number.isFinite(Number(r0.change_in_asset_mgr_long)) && Number.isFinite(Number(r0.change_in_asset_mgr_short))) {
      chgNet = Number(r0.change_in_asset_mgr_long) - Number(r0.change_in_asset_mgr_short);
    }
    const oi = Number(r0.open_interest_all);
    return {
      reportDate: String(r0.report_date_as_yyyy_mm_dd || "").slice(0, 10),
      prevReportDate,
      market: r0.market_and_exchange_names || "BITCOIN - CHICAGO MERCANTILE EXCHANGE",
      amLong,
      amShort,
      amNet,
      prevAmNet,
      chgNet,
      openInterest: Number.isFinite(oi) ? oi : null,
      source: "CFTC TFF (CME Bitcoin Futures)"
    };
  }

  function parseDefiLlamaStables(arr) {
    if (!Array.isArray(arr) || arr.length < 8) return null;
    const getUsd = (d) => Number(d?.totalCirculatingUSD?.peggedUSD ?? d?.totalCirculating?.peggedUSD);
    const last = arr[arr.length - 1];
    const prev7 = arr[arr.length - 8];
    const totalUsd = getUsd(last);
    const prev7Usd = getUsd(prev7);
    if (!Number.isFinite(totalUsd) || !Number.isFinite(prev7Usd) || prev7Usd <= 0) return null;
    const diff7dUsd = totalUsd - prev7Usd;
    const pct7d = (diff7dUsd / prev7Usd) * 100;
    const toIso = (ts) => {
      const n = Number(ts);
      return Number.isFinite(n) && n > 0 ? new Date(n * 1000).toISOString().slice(0, 10) : "";
    };
    return {
      date: toIso(last.date),
      prev7Date: toIso(prev7.date),
      totalUsd,
      prev7Usd,
      diff7dUsd,
      pct7d,
      source: "DefiLlama Stablecoins"
    };
  }

  async function fetchMacroData() {
    const [snapRes, cftcRes, llamaRes] = await Promise.allSettled([
      fetchJsonWithTimeout(MACRO_SNAPSHOT_URL, 6000),
      fetchJsonWithTimeout(CFTC_COT_URL, 8000),
      fetchJsonWithTimeout(DEFILLAMA_STABLES_URL, 10000)
    ]);
    const snap = snapRes.status === "fulfilled" && snapRes.value && typeof snapRes.value === "object" ? snapRes.value : null;

    // 1. COT CFTC (live preferred, fallback snapshot)
    const liveCot = cftcRes.status === "fulfilled" ? parseCftcRows(cftcRes.value) : null;
    if (liveCot) {
      state.macro.cot = liveCot;
      state.macro.cotMode = "live";
    } else if (snap && snap.cot && Number.isFinite(Number(snap.cot.amLong)) && Number.isFinite(Number(snap.cot.amShort))) {
      state.macro.cot = snap.cot;
      state.macro.cotMode = "snapshot";
    } else {
      state.macro.cot = null;
      state.macro.cotMode = "unavailable";
    }

    // 2. Stablecoins DefiLlama (live preferred, fallback snapshot)
    const liveStables = llamaRes.status === "fulfilled" ? parseDefiLlamaStables(llamaRes.value) : null;
    if (liveStables) {
      state.macro.stablecoins = liveStables;
      state.macro.stableMode = "live";
    } else if (snap && snap.stablecoins && Number.isFinite(Number(snap.stablecoins.totalUsd)) && Number.isFinite(Number(snap.stablecoins.pct7d))) {
      state.macro.stablecoins = snap.stablecoins;
      state.macro.stableMode = "snapshot";
    } else {
      state.macro.stablecoins = null;
      state.macro.stableMode = "unavailable";
    }

    // 3. ETF BTC Spot US (dated build snapshot, never fabricated)
    if (snap && snap.etf && snap.etf.date && Number.isFinite(Number(snap.etf.dailyNetFlowM))) {
      state.macro.etf = snap.etf;
      state.macro.etfMode = "snapshot";
    } else {
      state.macro.etf = null;
      state.macro.etfMode = "unavailable";
    }

    state.macro.loaded = true;
    generateCopilotAnalysis();
  }

  // Bloc 2 : Règle de la mèche médiane (1W / 1D)
  function computeMedianWick(candles, currentPrice, tfLabel) {
    if (!Array.isArray(candles) || candles.length < 2) return null;
    const endIdx = candles.length - 2; // dernières bougies clôturées
    const startIdx = Math.max(0, endIdx - 12);
    for (let i = endIdx; i >= startIdx; i--) {
      const c = candles[i];
      if (!c) continue;
      const o = Number(c.open), h = Number(c.high), l = Number(c.low), cl = Number(c.close);
      if (![o, h, l, cl].every(Number.isFinite)) continue;
      const range = h - l;
      if (range <= 0) continue;
      const bodyTop = Math.max(o, cl);
      const bodyBot = Math.min(o, cl);
      const upperWick = h - bodyTop;
      const lowerWick = bodyBot - l;
      const upperRatio = upperWick / range;
      const lowerRatio = lowerWick / range;
      const bestRatio = Math.max(upperRatio, lowerRatio);
      if (bestRatio < 0.35) continue;
      const side = upperRatio >= lowerRatio ? "upper" : "lower";
      const mid = side === "upper" ? (h - upperWick / 2) : (l + lowerWick / 2);
      let held = null;
      if (Number.isFinite(currentPrice) && currentPrice > 0) {
        held = side === "upper" ? currentPrice < mid : currentPrice > mid;
      }
      return {
        tf: tfLabel || "",
        side,
        mid,
        wickPct: Math.round(bestRatio * 100),
        candleTime: c.time || null,
        high: h,
        low: l,
        held
      };
    }
    return null;
  }

  // Bloc 3 : Repère « prise de stop puis clôture » (sweep journalier 1D)
  function computeDailySweep(candles1D, currentPrice) {
    if (!Array.isArray(candles1D) || candles1D.length < 3) return null;
    const endIdx = candles1D.length - 2; // bougies 1D clôturées
    const startIdx = Math.max(1, endIdx - 4); // 5 dernières bougies 1D clôturées
    for (let i = endIdx; i >= startIdx; i--) {
      const c = candles1D[i];
      const prev = candles1D[i - 1];
      if (!c || !prev) continue;
      const o = Number(c.open), h = Number(c.high), l = Number(c.low), cl = Number(c.close);
      const ph = Number(prev.high), pl = Number(prev.low);
      if (![o, h, l, cl, ph, pl].every(Number.isFinite)) continue;
      if (l < pl && cl > o) {
        const breakLevel = h;
        let broken = Number.isFinite(currentPrice) && currentPrice > breakLevel;
        for (let j = i + 1; j < candles1D.length && !broken; j++) {
          if (Number(candles1D[j]?.high) > breakLevel) broken = true;
        }
        return { type: "bull", candleTime: c.time || null, sweptLevel: pl, sweepLow: l, breakLevel, broken, close: cl };
      }
      if (h > ph && cl < o) {
        const breakLevel = l;
        let broken = Number.isFinite(currentPrice) && currentPrice < breakLevel;
        for (let j = i + 1; j < candles1D.length && !broken; j++) {
          if (Number(candles1D[j]?.low) < breakLevel) broken = true;
        }
        return { type: "bear", candleTime: c.time || null, sweptLevel: ph, sweepHigh: h, breakLevel, broken, close: cl };
      }
    }
    return null;
  }

  // Bloc 5 : Rappel anti-FOMO (FVG hebdomadaire 1W)
  function computeWeeklyFVG(candles1W, currentPrice) {
    if (!Array.isArray(candles1W) || candles1W.length < 4) {
      return { unfilled: [], active: null, nearest: null, strongPush: false };
    }
    const lastClosedIdx = candles1W.length - 2;
    const found = [];
    for (let i = 2; i <= lastClosedIdx; i++) {
      const cPrev2 = candles1W[i - 2];
      const cMid = candles1W[i - 1];
      const cCur = candles1W[i];
      if (!cPrev2 || !cMid || !cCur) continue;
      const p2h = Number(cPrev2.high), p2l = Number(cPrev2.low);
      const ch = Number(cCur.high), cl = Number(cCur.low);
      if (![p2h, p2l, ch, cl].every(Number.isFinite)) continue;
      if (cl > p2h) {
        found.push({ type: "bull", low: p2h, high: cl, idx: i, time: cMid.time || null });
      } else if (ch < p2l) {
        found.push({ type: "bear", low: ch, high: p2l, idx: i, time: cMid.time || null });
      }
    }
    // Filter out completely filled FVGs
    const unfilled = found.filter((fvg) => {
      for (let j = fvg.idx + 1; j <= lastClosedIdx; j++) {
        const b = candles1W[j];
        if (!b) continue;
        if (fvg.type === "bull" && Number(b.low) <= fvg.low) return false;
        if (fvg.type === "bear" && Number(b.high) >= fvg.high) return false;
      }
      return true;
    });

    // Check strong recent push on last closed or current weekly candle (>= 5 %)
    let strongPush = false;
    for (const idx of [lastClosedIdx, candles1W.length - 1]) {
      const w = candles1W[idx];
      if (w && Number(w.open) > 0 && Number.isFinite(Number(w.close))) {
        const movePct = Math.abs(Number(w.close) - Number(w.open)) / Number(w.open) * 100;
        if (movePct >= 5) strongPush = true;
      }
    }

    let active = null;
    let nearest = null;
    if (Number.isFinite(currentPrice) && currentPrice > 0 && unfilled.length > 0) {
      let bestDist = Infinity;
      for (let k = unfilled.length - 1; k >= 0; k--) {
        const f = unfilled[k];
        const inside = currentPrice >= f.low && currentPrice <= f.high;
        const distLow = Math.abs(currentPrice - f.low) / currentPrice;
        const distHigh = Math.abs(currentPrice - f.high) / currentPrice;
        const minDist = inside ? 0 : Math.min(distLow, distHigh);
        const near = !inside && minDist <= 0.01;
        if ((inside || near) && !active) {
          active = { ...f, inside, near };
        }
        if (minDist < bestDist) {
          bestDist = minDist;
          nearest = { ...f, inside, near, distPct: minDist * 100 };
        }
      }
    }
    return { unfilled, active, nearest, strongPush };
  }

  // Expose pure v0.5 helpers for automated verification
  window.__prismRefreshJournal = renderJournal;

  function clearCryptoOverlayLines() {
    for (const pl of retLevelPriceLines) { try { candleSeries.removePriceLine(pl); } catch (_) {} }
    retLevelPriceLines = [];
    for (const pl of positionPriceLines) { try { candleSeries.removePriceLine(pl); } catch (_) {} }
    positionPriceLines = [];
    if (typeof lotbNivPriceLines !== "undefined" && Array.isArray(lotbNivPriceLines)) {
      for (const pl of lotbNivPriceLines) { try { candleSeries.removePriceLine(pl); } catch (_) {} }
      lotbNivPriceLines = [];
    }
  }

  window.__PRISM_V120_BRIDGE__ = {
    getChart: () => mainChart,
    getRsiChart: () => rsiChart,
    getCandleSeries: () => candleSeries,
    getState: () => state,
    setWsBadge: (cls, text) => setWsBadge(cls, text),
    suspendOkxFeed: (badgeText) => {
      state.externalFeedActive = true;
      disconnectWS();
      clearCryptoOverlayLines();
      setWsBadge("", badgeText || "Hors flux OKX (pédag.)");
    },
    resumeOkxFeed: () => {
      state.externalFeedActive = false;
      if (!state.coldTrainingActive && !state.replay.active) connectWS();
    },
    setColdTraining: (active, badgeText) => {
      state.coldTrainingActive = !!active;
      if (state.coldTrainingActive) {
        disconnectWS();
        clearCryptoOverlayLines();
        setWsBadge("", badgeText || "Entraînement à froid");
      } else if (!state.externalFeedActive && !state.replay.active) {
        connectWS();
      }
    },
    renderCandlesFull: (candles, fit, opts) => {
      if (opts && opts.clearCryptoLines) clearCryptoOverlayLines();
      renderChartsFromCandles(candles, fit !== false);
    }
  };

  window.__PRISM_V05__ = {
    computeMedianWick,
    computeDailySweep,
    computeWeeklyFVG,
    parseCftcRows,
    parseDefiLlamaStables,
    getState: () => ({
      instId: state.instId,
      tf: state.tf,
      macro: state.macro,
      candles1DLen: state.candles1D.length,
      candles1WLen: state.candles1W.length,
      latestCopilotText: state.latestCopilotText
    })
  };

  // =========================================================================
  // v0.3: COPILOTE PRISM (SYNTHÈSE OBJECTIVE 1 CLIC, 0 €, ZÉRO CONSEIL)
  // =========================================================================
  function generateCopilotAnalysis() {
    const outEl = document.getElementById("copilotOutput");
    const timeEl = document.getElementById("copilotTime");
    if (!outEl) return;

    const now = Date.now();
    const nowStr = fmtParisFull.format(new Date(now));
    if (timeEl) {
      timeEl.textContent = fmtParisShort.format(new Date(now)) + " Paris";
      timeEl.className = "status-tag ok";
    }

    const lastPx = state.ticker ? Number(state.ticker.last)
      : (state.latestTech ? state.latestTech.lastClose : null);
    const mtf = state.latestMtfEvals;
    const tech = state.latestTech;
    const sr = state.latestSR || { resistances: [], supports: [] };
    const fr = state.funding;
    const sess = getSessionInfo(now);
    const pos = getSavedPositions()[state.instId] || null;

    // 1. Tendance & structure
    const trendBullets = [];
    if (mtf) {
      const mtfLabel = mtf.allBull ? "Aligné Haussier (3/3 : 15m/1H/4H)"
        : mtf.allBear ? "Aligné Baissier (3/3 : 15m/1H/4H)"
        : `Mixte (${mtf.trends.join(" / ")})`;
      trendBullets.push(`Alignement MTF : ${mtfLabel}.`);
    } else {
      trendBullets.push("Alignement MTF : données en cours de chargement.");
    }
    if (mtf && mtf.activeEval) {
      const ev = mtf.activeEval;
      let retTxt = `Retournement MTF v3 (${state.tf}) : ${ev.stateLabel}`;
      if (ev.conf || ev.inv) {
        retTxt += ` (conf. ${ev.conf ? fmtPx(ev.conf) : "—"} · inv. ${ev.inv ? fmtPx(ev.inv) : "—"})`;
      }
      trendBullets.push(retTxt + ".");
    }

    // v0.5: Mèche médiane (1W & 1D), Sweep 1D, FVG 1W
    const c1DSrc = (state.replay.active && state.tf === "1D")
      ? state.candles.slice(0, state.replay.index + 1)
      : state.candles1D;
    const c1WSrc = state.candles1W;
    const wick1W = computeMedianWick(c1WSrc, lastPx, "1W");
    const wick1D = computeMedianWick(c1DSrc, lastPx, "1D");
    const sweep1D = computeDailySweep(c1DSrc, lastPx);
    const fvg1W = computeWeeklyFVG(c1WSrc, lastPx);

    if (wick1W) {
      const sideTxt = wick1W.side === "upper" ? "mèche haute" : "mèche basse";
      const stTxt = wick1W.held === null ? "prix n.d." : (wick1W.held ? "rejet tenu" : "rejet invalidé");
      trendBullets.push(`Mèche médiane 1W : ${sideTxt} (${wick1W.wickPct} %) · milieu ${fmtPx(wick1W.mid)} → ${stTxt}.`);
    } else {
      trendBullets.push("Mèche médiane 1W : aucune grande mèche de rejet (≥ 35 %) récente.");
    }
    if (wick1D) {
      const sideTxt = wick1D.side === "upper" ? "mèche haute" : "mèche basse";
      const stTxt = wick1D.held === null ? "prix n.d." : (wick1D.held ? "rejet tenu" : "rejet invalidé");
      trendBullets.push(`Mèche médiane 1D : ${sideTxt} (${wick1D.wickPct} %) · milieu ${fmtPx(wick1D.mid)} → ${stTxt}.`);
    } else {
      trendBullets.push("Mèche médiane 1D : aucune grande mèche de rejet (≥ 35 %) récente.");
    }
    if (sweep1D) {
      if (sweep1D.type === "bull") {
        trendBullets.push(`Sweep 1D (prise de stop) : prise du bas veille (${fmtPx(sweep1D.sweptLevel)}) puis clôture verte · repère sommet ${fmtPx(sweep1D.breakLevel)} (${sweep1D.broken ? "cassé au-dessus" : "en attente de cassure"}).`);
      } else {
        trendBullets.push(`Sweep 1D (prise de stop) : prise du haut veille (${fmtPx(sweep1D.sweptLevel)}) puis clôture rouge · repère creux ${fmtPx(sweep1D.breakLevel)} (${sweep1D.broken ? "cassé en dessous" : "en attente de cassure"}).`);
      }
    } else {
      trendBullets.push("Sweep 1D (prise de stop) : aucun sweep détecté sur les 5 dernières bougies 1D clôturées.");
    }
    if (fvg1W.active) {
      const f = fvg1W.active;
      const dirTxt = f.type === "bull" ? "haussier" : "baissier";
      trendBullets.push(`FVG hebdomadaire (1W) : prix ${f.inside ? "dans" : "au contact du"} FVG ${dirTxt} ${fmtPx(f.low)} – ${fmtPx(f.high)}.`);
    } else if (fvg1W.nearest) {
      const f = fvg1W.nearest;
      const dirTxt = f.type === "bull" ? "haussier" : "baissier";
      trendBullets.push(`FVG hebdomadaire (1W) : plus proche non comblé (${dirTxt}) ${fmtPx(f.low)} – ${fmtPx(f.high)} (écart ${fmtNum(f.distPct, 1)} %).`);
    } else {
      trendBullets.push("FVG hebdomadaire (1W) : aucun écart hebdo non comblé détecté.");
    }

    // 2. Niveaux clés
    const levelBullets = [];
    if (Number.isFinite(lastPx) && lastPx > 0) {
      const r1 = sr.resistances[0];
      const s1 = sr.supports[0];
      const r1Txt = r1 ? `${fmtPx(r1)} (+${fmtNum(((r1 - lastPx) / lastPx) * 100, 2)} %)` : "non détectée";
      const s1Txt = s1 ? `${fmtPx(s1)} (${fmtNum(((s1 - lastPx) / lastPx) * 100, 2)} %)` : "non détecté";
      levelBullets.push(`Pivots dédoublonnés : R1 à ${r1Txt} · S1 à ${s1Txt}.`);

      if (tech && tech.bbUpper && tech.bbMid && tech.bbLower) {
        let bbPos = "au centre des bandes";
        if (lastPx > tech.bbUpper) bbPos = "au-dessus de la bande haute";
        else if (lastPx < tech.bbLower) bbPos = "sous la bande basse";
        else if (lastPx >= tech.bbMid) bbPos = "dans la moitié supérieure (entre médiane et haute)";
        else bbPos = "dans la moitié inférieure (entre basse et médiane)";
        levelBullets.push(`Bollinger (20, 2) : prix ${bbPos} (H ${fmtPx(tech.bbUpper)} / M ${fmtPx(tech.bbMid)} / B ${fmtPx(tech.bbLower)}).`);
      }

      if (tech) {
        const emaParts = [];
        if (tech.ema20) emaParts.push(`EMA20 ${lastPx >= tech.ema20 ? "au-dessus" : "en dessous"} (${fmtPx(tech.ema20)})`);
        if (tech.ema50) emaParts.push(`EMA50 ${lastPx >= tech.ema50 ? "au-dessus" : "en dessous"} (${fmtPx(tech.ema50)})`);
        if (tech.ema200) emaParts.push(`EMA200 ${lastPx >= tech.ema200 ? "au-dessus" : "en dessous"} (${fmtPx(tech.ema200)})`);
        if (emaParts.length) levelBullets.push("Moyennes mobiles : " + emaParts.join(" · ") + ".");
      }
    } else {
      levelBullets.push("Prix live en attente de chargement.");
    }

    // 2b. Repères de prix (indicateurs) triés autour du prix actuel
    const plSrc = state.replay.active ? state.candles.slice(0, state.replay.index + 1) : state.candles;
    let atr14 = null;
    if (plSrc.length > 15) {
      let a = null;
      for (let i = 1; i < plSrc.length; i++) {
        const cc = plSrc[i], pc = plSrc[i - 1].close;
        const tr = Math.max(cc.high - cc.low, Math.abs(cc.high - pc), Math.abs(cc.low - pc));
        if (i <= 14) { a = (a || 0) + tr / 14; } else { a = (a * 13 + tr) / 14; }
      }
      atr14 = a;
    }
    const raw = [];
    const addL = (name, px, kind) => { if (Number.isFinite(px) && px > 0) raw.push({ name, px, kind: kind || "ind" }); };
    (sr.resistances || []).forEach((p, i) => addL("R" + (i + 1), p));
    (sr.supports || []).forEach((p, i) => addL("S" + (i + 1), p));
    if (tech) { addL("BB Haute", tech.bbUpper); addL("BB Méd.", tech.bbMid); addL("BB Basse", tech.bbLower); addL("EMA 20", tech.ema20); addL("EMA 50", tech.ema50); addL("EMA 200", tech.ema200); }
    if (mtf && mtf.activeEval) { addL("Conf. Retournement", mtf.activeEval.conf); addL("Inval. Retournement", mtf.activeEval.inv); }
    if (wick1W) addL("Mèche médiane 1W", wick1W.mid);
    if (wick1D) addL("Mèche médiane 1D", wick1D.mid);
    if (sweep1D) addL(sweep1D.type === "bull" ? "Sweep 1D sommet" : "Sweep 1D creux", sweep1D.breakLevel);
    if (fvg1W.active) { addL("FVG 1W haut", fvg1W.active.high); addL("FVG 1W bas", fvg1W.active.low); }
    const ladderAbove = [], ladderBelow = [];
    if (Number.isFinite(lastPx) && lastPx > 0) {
      if (atr14) { addL("Repère +1 ATR", lastPx + atr14, "atr1"); addL("Repère +2 ATR", lastPx + 2 * atr14, "atr2"); addL("Repère -1 ATR", lastPx - atr14, "atr1"); addL("Repère -2 ATR", lastPx - 2 * atr14, "atr2"); }
      const merged = new Map();
      for (const l of raw) {
        const key = fmtPx(l.px);
        if (key === fmtPx(lastPx)) continue;
        if (merged.has(key)) { const m = merged.get(key); if (!m.names.includes(l.name)) m.names.push(l.name); if (l.kind === "ind") m.kind = "ind"; }
        else merged.set(key, { names: [l.name], px: l.px, kind: l.kind });
      }
      for (const m of merged.values()) {
        const pct = ((m.px - lastPx) / lastPx) * 100;
        const row = { name: m.names.join(" + "), px: m.px, pct, kind: m.kind };
        (m.px > lastPx ? ladderAbove : ladderBelow).push(row);
      }
      ladderAbove.sort((a, b) => a.px - b.px);
      ladderBelow.sort((a, b) => b.px - a.px);
    }
    const plDot = (r, up) => r.kind === "atr1" ? "⚪" : r.kind === "atr2" ? "🟠" : (up ? "🔴" : "🟢");
    const plLine = (r, up) => `${plDot(r, up)} ${r.name} : ${fmtPx(r.px)} (${r.pct >= 0 ? "+" : ""}${fmtNum(r.pct, 2)} %)`;

    // 3. Points de vigilance
    const vigItems = []; // { text, cls }
    if (state.latestRsi !== null) {
      if (state.latestRsi >= 70) vigItems.push({ text: `RSI (14) en zone haute : ${fmtNum(state.latestRsi, 1)} (≥ 70).`, cls: "vig-warn" });
      else if (state.latestRsi <= 30) vigItems.push({ text: `RSI (14) en zone basse : ${fmtNum(state.latestRsi, 1)} (≤ 30).`, cls: "vig-warn" });
    }
    if (fr) {
      const ratePct = Number(fr.fundingRate) * 100;
      if (Math.abs(ratePct) >= 0.05) {
        vigItems.push({ text: `Funding Rate extrême : ${ratePct >= 0 ? "+" : ""}${fmtNum(ratePct, 4)} % / 8 h (≥ ±0,05 %).`, cls: "vig-danger" });
      }
    }
    if (sess.id === 5 || sess.id === 0) {
      vigItems.push({ text: `Session calme (${sess.name}) : liquidité souvent plus faible.`, cls: "vig-warn" });
    }
    const upcomingMacro = getMacroEvents().filter(e => e.ts >= now - 1800000 && e.ts <= now + 86400000);
    if (upcomingMacro.length > 0) {
      const nextEv = upcomingMacro.sort((a, b) => a.ts - b.ts)[0];
      vigItems.push({ text: `Annonce éco < 24 h saisie : ${nextEv.type} (${fmtParisShort.format(new Date(nextEv.ts))} Paris).`, cls: "vig-danger" });
    }
    // v0.5: Rappel anti-FOMO sur FVG hebdomadaire (1W)
    if (fvg1W.active) {
      const f = fvg1W.active;
      const dirTxt = f.type === "bull" ? "haussier" : "baissier";
      vigItems.push({
        text: `Rappel anti-FOMO (FVG 1W ${dirTxt}) : prix ${f.inside ? "dans" : "au contact de"} l'écart hebdo ${fmtPx(f.low)} – ${fmtPx(f.high)}${fvg1W.strongPush ? " après forte poussée" : ""} → vérification express (risque au stop vs plafond ~100 €, levier 1×).`,
        cls: "vig-warn"
      });
    }

    // Check traced position stop risk if margin + stop entered, or calculator risk > 100€
    let posEstRisk = null;
    if (pos && Number.isFinite(pos.entry) && Number.isFinite(pos.stop) && Number.isFinite(pos.margin) && pos.margin > 0) {
      const stopPct = Math.abs(pos.entry - pos.stop) / pos.entry;
      posEstRisk = pos.margin * stopPct;
      if (posEstRisk > 100) {
        vigItems.push({ text: `Risque estimé sur la position tracée (sans levier additionnel) : ${fmtNum(posEstRisk, 2)} € (> plafond 100 €).`, cls: "vig-danger" });
      }
    }
    if (state.latestRiskSummary.riskEur !== null && state.latestRiskSummary.riskEur > 100) {
      vigItems.push({ text: `Calculateur de risque : perte nette estimée selon vos hypothèses au-dessus du plafond 100 € (${fmtNum(state.latestRiskSummary.riskEur, 2)} €, frais et glissement compris).`, cls: "vig-danger" });
    }
    if (vigItems.length === 0) {
      vigItems.push({ text: "Aucun point de vigilance particulier sur les critères actifs (RSI, Funding, Session, Annonces, Plafond 100 €).", cls: "vig-ok" });
    }

    // 4. Synthèse position affichée
    if (state.div.last) {
      trendBullets.push(`Dernière divergence RSI (${state.tf}) : ${state.div.last.type} le ${fmtParisShort.format(new Date(state.div.last.time * 1000))} Paris (il y a ${state.div.last.barsAgo} bougies).`);
    } else {
      trendBullets.push(`Divergence RSI (${state.tf}) : aucune détectée sur les filtres actifs.`);
    }
    const posBullets = [];
    if (pos && Number.isFinite(pos.entry) && pos.entry > 0) {
      const dir = pos.side === "SHORT" ? -1 : 1;
      posBullets.push(`Position ${pos.side === "SHORT" ? "Short" : "Long"} tracée · Entrée ${fmtPx(pos.entry)}${pos.stop ? " · Stop " + fmtPx(pos.stop) : ""}${pos.tp ? " · TP " + fmtPx(pos.tp) : ""}.`);
      if (Number.isFinite(lastPx) && lastPx > 0) {
        const deltaPct = dir * ((lastPx - pos.entry) / pos.entry) * 100;
        posBullets.push(`Écart actuel au prix live (${fmtPx(lastPx)}) : ${deltaPct >= 0 ? "+" : ""}${fmtNum(deltaPct, 2)} %.`);
      }
      if (Number.isFinite(pos.stop) && pos.stop > 0) {
        const stopPct = (Math.abs(pos.entry - pos.stop) / pos.entry) * 100;
        let stopLine = `Distance Entrée → Stop : ${fmtNum(stopPct, 2)} %`;
        if (Number.isFinite(pos.tp) && pos.tp > 0) {
          const rr = Math.abs(pos.tp - pos.entry) / Math.abs(pos.entry - pos.stop);
          stopLine += ` · R/R cible 1 : ${fmtNum(rr, 2)}`;
        }
        if (Number.isFinite(lastPx) && lastPx > 0) {
          const curR = (dir * (lastPx - pos.entry)) / Math.abs(pos.entry - pos.stop);
          stopLine += ` (actuel ${curR >= 0 ? "+" : ""}${fmtNum(curR, 2)} R)`;
        }
        posBullets.push(stopLine + ".");
      }
    } else {
      posBullets.push("Aucune simulation tracée sur cet actif (saisissable dans Garde-fou → Ma simulation graphique).");
    }

    // 5. Flux & positionnement macro (0 € : COT CFTC + Argent entrant)
    const macroItems = []; // { text, dot }
    const cot = state.macro.cot;
    if (cot && Number.isFinite(Number(cot.amLong)) && Number.isFinite(Number(cot.amShort))) {
      const amNet = Number(cot.amLong) - Number(cot.amShort);
      const chgNet = Number.isFinite(Number(cot.chgNet)) ? Number(cot.chgNet) : null;
      const modeTag = state.macro.cotMode === "live" ? "CFTC live" : "snapshot CFTC";
      const chgTxt = chgNet !== null ? ` · var. net ${fmtSignedInt(chgNet)} vs préc.` : "";
      const oiTxt = Number.isFinite(Number(cot.openInterest)) ? ` · OI ${Math.round(Number(cot.openInterest)).toLocaleString("fr-FR")}` : "";
      let cotDot = "n";
      if (amNet > 0 && (chgNet === null || chgNet > 0)) cotDot = "g";
      else if (amNet < 0 && (chgNet === null || chgNet < 0)) cotDot = "r";
      else if (amNet !== 0) cotDot = "o";
      macroItems.push({
        text: `Rapport COT CFTC (CME BTC · Asset Managers · ${fmtDateFr(cot.reportDate)}) : Long ${Math.round(Number(cot.amLong)).toLocaleString("fr-FR")} · Short ${Math.round(Number(cot.amShort)).toLocaleString("fr-FR")} · Net ${fmtSignedInt(amNet)}${chgTxt}${oiTxt} (${modeTag}).`,
        dot: cotDot
      });
    } else if (!state.macro.loaded) {
      macroItems.push({ text: "Rapport COT CFTC (CME BTC) : chargement en cours…", dot: "n" });
    } else {
      macroItems.push({ text: "Rapport COT CFTC (CME BTC) : non disponible.", dot: "n" });
    }

    const st = state.macro.stablecoins;
    const etf = state.macro.etf;
    if (st || etf) {
      const parts = [];
      if (st && Number.isFinite(Number(st.totalUsd)) && Number.isFinite(Number(st.pct7d))) {
        const sSign = Number(st.pct7d) > 0 ? "+" : "";
        const dSign = Number(st.diff7dUsd) > 0 ? "+" : "";
        const sTag = state.macro.stableMode === "live" ? "DefiLlama live" : "DefiLlama snapshot";
        parts.push(`Stablecoins (${fmtDateFr(st.date)}) : ${fmtUsdCompact(Number(st.totalUsd))} · 7 j ${dSign}${fmtUsdCompact(Number(st.diff7dUsd))} (${sSign}${fmtNum(Number(st.pct7d), 2)} %, ${sTag})`);
      } else {
        parts.push("Stablecoins 7 j : non disponible");
      }
      if (etf && etf.date && Number.isFinite(Number(etf.dailyNetFlowM))) {
        const d5Txt = Number.isFinite(Number(etf.fiveDayNetFlowM))
          ? ` · 5 séances (${etf.fiveDayRange || "récent"}) : ${fmtSignedUsdM(Number(etf.fiveDayNetFlowM))}`
          : "";
        parts.push(`ETF BTC Spot US (${fmtDateFr(etf.date)}) : ${fmtSignedUsdM(Number(etf.dailyNetFlowM))}${d5Txt} (Farside Investors)`);
      } else {
        parts.push("ETF BTC Spot US : non disponible");
      }
      let flowDot = "n";
      const stPos = st && Number(st.pct7d) > 0;
      const stNeg = st && Number(st.pct7d) < 0;
      const etfDayPos = etf && Number(etf.dailyNetFlowM) > 0;
      const etfDayNeg = etf && Number(etf.dailyNetFlowM) < 0;
      const etf5Pos = etf && Number.isFinite(Number(etf.fiveDayNetFlowM)) ? Number(etf.fiveDayNetFlowM) > 0 : etfDayPos;
      const etf5Neg = etf && Number.isFinite(Number(etf.fiveDayNetFlowM)) ? Number(etf.fiveDayNetFlowM) < 0 : etfDayNeg;
      if (stPos && etfDayPos && etf5Pos) flowDot = "g";
      else if (stNeg && etfDayNeg && etf5Neg) flowDot = "r";
      else if (st || etf) flowDot = "o";
      macroItems.push({
        text: "Argent entrant : " + parts.join(" | ") + ".",
        dot: flowDot
      });
    } else if (!state.macro.loaded) {
      macroItems.push({ text: "Argent entrant (Stablecoins + ETF BTC) : chargement en cours…", dot: "n" });
    } else {
      macroItems.push({ text: "Argent entrant (Stablecoins + ETF BTC) : non disponible.", dot: "n" });
    }

    const EMO = { g: "🟢", o: "🟠", r: "🔴", n: "⚪" };
    const dotOf = (t) => {
      if (t.startsWith("Alignement MTF")) return t.includes("Aligné Haussier") ? "g" : t.includes("Aligné Baissier") ? "r" : t.includes("chargement") ? "n" : "o";
      if (t.startsWith("Retournement")) return t.includes("haussier confirmé") ? "g" : t.includes("baissier confirmé") ? "r" : /repli|rebond|probable/.test(t) ? "o" : "n";
      if (t.startsWith("Dernière divergence")) return t.includes("Bull") ? "g" : "r";
      if (t.startsWith("Divergence RSI")) return "n";
      if (t.startsWith("Bollinger")) return (t.includes("au-dessus de la bande haute") || t.includes("sous la bande basse")) ? "o" : "g";
      if (t.startsWith("Moyennes")) { const up = (t.match(/au-dessus/g) || []).length, dn = (t.match(/en dessous/g) || []).length; return up === 3 ? "g" : dn === 3 ? "r" : "o"; }
      if (t.startsWith("Écart actuel")) { const m = t.match(/: ([+-]?)(\d+),(\d+) %/); if (!m) return "n"; if (m[2] === "0" && Number(m[3]) < 10) return "o"; return m[1] === "-" ? "r" : "g"; }
      if (t.startsWith("Mèche médiane")) {
        if (t.includes("aucune grande mèche")) return "n";
        if (t.includes("mèche basse") && t.includes("rejet tenu")) return "g";
        if (t.includes("mèche haute") && t.includes("rejet invalidé")) return "g";
        if (t.includes("mèche haute") && t.includes("rejet tenu")) return "r";
        if (t.includes("mèche basse") && t.includes("rejet invalidé")) return "r";
        return "o";
      }
      if (t.startsWith("Sweep 1D")) {
        if (t.includes("aucun sweep")) return "n";
        if (t.includes("clôture verte") && t.includes("cassé au-dessus")) return "g";
        if (t.includes("clôture rouge") && t.includes("cassé en dessous")) return "r";
        return "o";
      }
      if (t.startsWith("FVG hebdomadaire")) {
        if (t.includes("aucun écart")) return "n";
        if (t.includes("prix dans") || t.includes("au contact")) return "o";
        return "n";
      }
      if (t.startsWith("Distance Entrée")) { const m = t.match(/actuel ([+-]?\d+,\d+) R/); if (m && Number(m[1].replace(",", ".")) <= -0.7) return "r"; return "n"; }
      return "n";
    };
    const vigDot = (v) => v.cls === "vig-ok" ? "g" : v.cls === "vig-danger" ? "r" : "o";
    const liHtml = (t, d) => {
      const i = t.indexOf(" : ");
      const body = i > 0 ? `<span class="cop-k">${escHtml(t.slice(0, i))}</span>${escHtml(t.slice(i))}` : escHtml(t);
      return `<li class="cop cop-${d}"><span class="cop-dot">${EMO[d]}</span><span>${body}</span></li>`;
    };
    const escHtml = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
    outEl.innerHTML = `
      <div class="copilot-sec">
        <h3>1. Tendance &amp; structure</h3>
        <ul class="cop-list">${trendBullets.map(b => liHtml(b, dotOf(b))).join("")}</ul>
      </div>
      <div class="copilot-sec">
        <h3>2. Repères de prix (tes indicateurs)</h3>
        <div class="pl-wrap" id="priceLadder">
          <div class="pl-head">🔴 Au-dessus du prix</div>
          ${ladderAbove.slice().reverse().map(r => `<div class="pl-row up" data-px="${r.px}"><span>${plDot(r, true)}</span><span class="pl-name">${escHtml(r.name)}</span><span class="pl-px">${fmtPx(r.px)}</span><span class="pl-pct">+${fmtNum(r.pct, 2)} %</span></div>`).join("")}
          <div class="pl-now"><span>🔵 Prix actuel</span><span>${Number.isFinite(lastPx) ? fmtPx(lastPx) : "—"}</span></div>
          <div class="pl-head">🟢 En dessous du prix</div>
          ${ladderBelow.map(r => `<div class="pl-row dn" data-px="${r.px}"><span>${plDot(r, false)}</span><span class="pl-name">${escHtml(r.name)}</span><span class="pl-px">${fmtPx(r.px)}</span><span class="pl-pct">${fmtNum(r.pct, 2)} %</span></div>`).join("")}
          <div class="pl-hint">Touchez une ligne pour copier son prix · ATR 14 de l'UT affichée</div>
        </div>
        <ul class="cop-list">${levelBullets.filter(b => !b.startsWith("Pivots")).map(b => liHtml(b, dotOf(b))).join("")}</ul>
      </div>
      <div class="copilot-sec">
        <h3>3. Points de vigilance</h3>
        <ul class="cop-list">${vigItems.map(v => liHtml(v.text, vigDot(v))).join("")}</ul>
      </div>
      <div class="copilot-sec">
        <h3>4. Position affichée</h3>
        <ul class="cop-list">${posBullets.map(b => liHtml(b, dotOf(b))).join("")}</ul>
      </div>
      <div class="copilot-sec">
        <h3>5. Flux &amp; positionnement macro (0 €)</h3>
        <ul class="cop-list">${macroItems.map(m => liHtml(m.text, m.dot)).join("")}</ul>
      </div>
    `;

    state.latestCopilotText = [
      `COPILOTE PRISM — ${state.instId} (${state.tf}) · ${nowStr} Paris`,
      "",
      "1. TENDANCE & STRUCTURE",
      ...trendBullets.map(b => EMO[dotOf(b)] + " " + b),
      "",
      "2. REPÈRES DE PRIX (TES INDICATEURS)",
      "Au-dessus du prix :",
      ...ladderAbove.map(r => plLine(r, true)),
      `🔵 Prix actuel : ${Number.isFinite(lastPx) ? fmtPx(lastPx) : "—"}`,
      "En dessous du prix :",
      ...ladderBelow.map(r => plLine(r, false)),
      ...levelBullets.filter(b => !b.startsWith("Pivots")).map(b => EMO[dotOf(b)] + " " + b),
      "",
      "3. POINTS DE VIGILANCE",
      ...vigItems.map(v => EMO[vigDot(v)] + " " + v.text),
      "",
      "4. POSITION AFFICHÉE",
      ...posBullets.map(b => EMO[dotOf(b)] + " " + b),
      "",
      "5. RETOURNEMENT MTF (v3 · 5 UT) & FUNDING RATE (v2)",
      ...(["15m", "1H", "4H", "1D", "1W"].map(u => {
        const r = mtf && mtf.rows ? mtf.rows[u] : null;
        return r ? `• ${u} : ${r.stateLabel} (RSI ${r.rsi !== null ? fmtNum(r.rsi, 1) : "—"} · Conf. ${r.conf ? fmtPx(r.conf) : "—"} · Inval. ${r.inv ? fmtPx(r.inv) : "—"})` : `• ${u} : —`;
      })),
      state.instId.endsWith("-SWAP") && fr
        ? `• Funding v2 : ${(Number(fr.fundingRate) * 100 >= 0 ? "+" : "") + fmtNum(Number(fr.fundingRate) * 100, 4)} % / 8 h · Moy. 7 j : ${state.fundingAvg7Pct !== null ? ((state.fundingAvg7Pct >= 0 ? "+" : "") + fmtNum(state.fundingAvg7Pct, 4) + " %") : "—"}`
        : "• Funding v2 : Réservé aux contrats Perp (SWAP)",
      (() => {
        const fh = state.latestFreqHist;
        if (!fh) return "• Fréquence historique constatée : chargement…";
        if (fh.status === "unsupported_tf") return `• Fréquence historique constatée (${fh.tf}) : disponible sur 15m, 1H, 4H et 1D.`;
        if (fh.status === "insufficient_sample") return `• Fréquence historique constatée (${fh.tf}, H=${fh.horizon}, ${fh.regime ? fh.regime.label : "—"}) : Échantillon insuffisant (N=${fh.n}) — ${fh.disclaimer}`;
        if (fh.status === "ok" && fh.sufficient) {
          const eqTxt = fh.equalCount > 0 ? ` · égales ${fmtNum(fh.equalPct, 1)} %` : "";
          return `• Fréquence historique constatée (${fh.tf}, H=${fh.horizon}, ${fh.regime.label}) : N=${fh.n} · +hautes ${fmtNum(fh.upPct, 1)} % [IC95 ${fmtNum(fh.wilsonLowPct, 1)}–${fmtNum(fh.wilsonHighPct, 1)} %] · +basses ${fmtNum(fh.downPct, 1)} %${eqTxt} · médiane ${fmtSignedPctNeutral(fh.medianPct)} (Q25–Q75 : ${fmtSignedPctNeutral(fh.q25Pct)} à ${fmtSignedPctNeutral(fh.q75Pct)}) — ${fh.disclaimer}`;
        }
        return `• Fréquence historique constatée (${fh.tf}) : non déterminée — ${fh.disclaimer}`;
      })(),
      "",
      "6. FLUX & POSITIONNEMENT MACRO (0 €)",
      ...macroItems.map(m => EMO[m.dot] + " " + m.text),
      "",
      "🟢 Aligné / RAS · 🟠 Attention / filtre · 🔴 Baissier / alerte · ⚪ Neutre",
      "Synthèse objective à 0 € · aucun conseil d'achat ni de vente."
    ].join("\n");
  }

  // =========================================================================
  // v0.3.1: DIVERGENCES RSI (logique TradingView : pivots RSI 5/5, plage 5–60)
  // =========================================================================
  function detectRsiDivergences(candles, rsiArr, L = 5, R = 5, rMin = 5, rMax = 60) {
    const out = [];
    let prevLow = null, prevHigh = null;
    for (let i = L; i < rsiArr.length - R; i++) {
      const v = rsiArr[i];
      if (v === null) continue;
      let isLow = true, isHigh = true;
      for (let k = i - L; k <= i + R; k++) {
        if (k === i) continue;
        const w = rsiArr[k];
        if (w === null) { isLow = false; isHigh = false; break; }
        if (w <= v) isLow = false;
        if (w >= v) isHigh = false;
      }
      if (isLow) {
        if (prevLow) {
          const gap = i - prevLow.i;
          if (gap >= rMin && gap <= rMax) {
            const pl = candles[prevLow.i].low, cl = candles[i].low;
            if (v > prevLow.v && cl < pl) out.push({ type: "Bull", hidden: false, a: prevLow, b: { i, v } });
            else if (v < prevLow.v && cl > pl) out.push({ type: "H Bull", hidden: true, a: prevLow, b: { i, v } });
          }
        }
        prevLow = { i, v };
      }
      if (isHigh) {
        if (prevHigh) {
          const gap = i - prevHigh.i;
          if (gap >= rMin && gap <= rMax) {
            const ph = candles[prevHigh.i].high, ch = candles[i].high;
            if (v < prevHigh.v && ch > ph) out.push({ type: "Bear", hidden: false, a: prevHigh, b: { i, v } });
            else if (v > prevHigh.v && ch < ph) out.push({ type: "H Bear", hidden: true, a: prevHigh, b: { i, v } });
          }
        }
        prevHigh = { i, v };
      }
    }
    return out;
  }

  function clearDivSeries() {
    for (const s of divSeries) { try { rsiChart.removeSeries(s); } catch (_) {} }
    divSeries = [];
  }

  function renderRsiDivergences(candles, rsiArr) {
    clearDivSeries();
    const all = detectRsiDivergences(candles, rsiArr);
    const shown = all.filter(d => d.hidden ? state.div.hidden : state.div.regular);
    const markers = [];
    for (const d of shown) {
      const bull = d.type.includes("Bull");
      const col = d.hidden ? (bull ? "rgba(34,197,94,0.6)" : "rgba(239,68,68,0.6)") : (bull ? "#22c55e" : "#ef4444");
      const ls = addLwcSeries(rsiChart, "LineSeries", { color: col, lineWidth: 2, lineStyle: d.hidden ? 2 : 0, priceLineVisible: false, lastValueVisible: false, crosshairMarkerVisible: false, priceScaleId: "right" });
      ls.setData([{ time: candles[d.a.i].time, value: d.a.v }, { time: candles[d.b.i].time, value: d.b.v }]);
      divSeries.push(ls);
      const pedLabel = d.hidden ? (bull ? "Div. cachée H" : "Div. cachée B") : (bull ? "Div. haussière" : "Div. baissière");
      markers.push({ time: candles[d.b.i].time, position: bull ? "belowBar" : "aboveBar", color: col, shape: "circle", text: pedLabel });
    }
    markers.sort((x, y) => x.time - y.time);
    setLwcMarkers(rsiSeries, markers);
    const last = shown.length ? shown.reduce((m, d) => d.b.i > m.b.i ? d : m, shown[0]) : null;
    state.div.count = shown.length;
    state.div.last = last ? { type: last.type, time: candles[last.b.i].time, barsAgo: candles.length - 1 - last.b.i } : null;
    const el = document.getElementById("divLastBadge");
    if (el) {
      if (!state.div.regular && !state.div.hidden) {
        el.textContent = "Divergences RSI : désactivées";
        el.className = "div-last";
      } else if (state.div.last) {
        const lbl = state.div.last.type.includes("Bull") ? "haussière" : "baissière";
        el.textContent = `Dernière div. (${lbl}) : il y a ${state.div.last.barsAgo} bougies`;
        el.className = "div-last " + (state.div.last.type.includes("Bull") ? "bull" : "bear");
      } else { el.textContent = "Dernière div. : aucune"; el.className = "div-last"; }
    }
  }

  function rerenderCurrent() {
    const src = state.replay.active ? state.candles.slice(0, state.replay.index + 1) : state.candles;
    renderChartsFromCandles(src, false);
  }

  // =========================================================================
  // v0.4: PLEIN ÉCRAN, RECENTRER, FAVORIS, SAUVEGARDE JSON
  // =========================================================================
  function recenterCharts() {
    for (const ch of [mainChart, rsiChart]) {
      try { ch.priceScale("right").applyOptions({ autoScale: true }); ch.timeScale().scrollToRealTime(); } catch (_) {}
    }
  }

  function toggleFullscreenChart(force) {
    const ws = document.querySelector(".workspace");
    const on = typeof force === "boolean" ? force : !ws.classList.contains("chart-full");
    ws.classList.toggle("chart-full", on);
    const btn = document.getElementById("fullscreenBtn");
    btn.classList.toggle("active", on);
    btn.textContent = on ? "⛶ Quitter plein écran" : "⛶ Plein écran";
    requestAnimationFrame(() => {
      const m = document.getElementById("mainChart"), r = document.getElementById("rsiChart");
      if (m.clientWidth) mainChart.applyOptions({ width: m.clientWidth, height: m.clientHeight });
      if (r.clientWidth) rsiChart.applyOptions({ width: r.clientWidth, height: r.clientHeight });
    });
  }

  function getFavorites() {
    try { const v = JSON.parse(localStorage.getItem(STORAGE_KEYS.favorites) || "[]"); return Array.isArray(v) ? v.filter(x => typeof x === "string") : []; }
    catch (_) { return []; }
  }
  function saveFavorites(list) { localStorage.setItem(STORAGE_KEYS.favorites, JSON.stringify(list)); }

  function renderFavorites() {
    const box = document.getElementById("favPills");
    if (!box) return;
    box.innerHTML = "";
    for (const inst of getFavorites()) {
      if (CORE_ASSETS.includes(inst)) continue;
      const b = document.createElement("button");
      b.className = "pill fav-pill" + (inst === state.instId ? " active" : "");
      b.dataset.inst = inst;
      b.innerHTML = '<span></span><span class="fav-x" title="Retirer des favoris">×</span>';
      b.firstChild.textContent = inst.split("-")[0];
      b.addEventListener("click", (e) => {
        if (e.target.classList.contains("fav-x")) {
          e.stopPropagation();
          saveFavorites(getFavorites().filter(x => x !== inst));
          renderFavorites();
          return;
        }
        loadAssetAndTimeframe(inst, state.tf);
      });
      box.appendChild(b);
    }
    const star = document.getElementById("favStarBtn");
    if (star) {
      const isCore = CORE_ASSETS.includes(state.instId);
      const on = isCore || getFavorites().includes(state.instId);
      star.textContent = on ? "★" : "☆";
      star.classList.toggle("on", on);
      star.disabled = isCore;
    }
  }

  function toggleFavoriteCurrent() {
    if (CORE_ASSETS.includes(state.instId)) return;
    const favs = getFavorites();
    saveFavorites(favs.includes(state.instId) ? favs.filter(x => x !== state.instId) : favs.concat(state.instId));
    renderFavorites();
  }

  function exportBackup() {
    const data = {};
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k && k.startsWith("prism_")) data[k] = localStorage.getItem(k);
    }
    const payload = { app: "PRISM Terminal", version: "0.5.5", exportedAt: new Date().toISOString(), data };
    const d = new Date();
    const ymd = d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");
    downloadBlob("prism-terminal-backup-" + ymd + ".json", JSON.stringify(payload, null, 2), "application/json");
    setBackupStatus("Sauvegarde téléchargée", "ok");
  }

  function setBackupStatus(txt, cls) {
    const el = document.getElementById("backupStatus");
    if (el) { el.textContent = txt; el.className = "status-tag " + (cls || "neutral"); }
  }

  function importBackupText(text) {
    let obj;
    try { obj = JSON.parse(text); } catch (_) { setBackupStatus("Fichier invalide", "danger"); return false; }
    if (!obj || typeof obj !== "object" || obj.app !== "PRISM Terminal" || !obj.data || typeof obj.data !== "object") {
      setBackupStatus("Fichier non reconnu", "danger"); return false;
    }
    const entries = Object.entries(obj.data).filter(([k, v]) => k.startsWith("prism_") && typeof v === "string");
    if (!entries.length) { setBackupStatus("Sauvegarde vide", "warn"); return false; }
    for (const [k, v] of entries) localStorage.setItem(k, v);
    // v1.6.2 (R2) : horodate les positions restaurées et lève leurs éventuels tombstones locaux.
    if (entries.some(([k]) => k === STORAGE_KEYS.positions)) {
      const cs = window.PrismCloudSync || window.PRISMCloudSync;
      if (cs && typeof cs.markPositionsImported === "function") {
        try { cs.markPositionsImported(Object.keys(getSavedPositions())); } catch (_) {}
      }
    }
    state.theme = localStorage.getItem(STORAGE_KEYS.theme) || state.theme;
    document.documentElement.setAttribute("data-theme", state.theme);
    applyChartTheme();
    try { initChecklist(); } catch (_) {}
    renderMacroList();
    renderJournal();
    const savedOpenPos = JSON.parse(localStorage.getItem(STORAGE_KEYS.openPos) || "[]");
    document.querySelectorAll(".open-pos-chk").forEach(chk => { chk.checked = savedOpenPos.includes(chk.value); });
    renderCorrelationMatrix();
    loadPositionInputsForAsset();
    renderManualDrawings();
    renderFavorites();
    if (typeof window.__prismRefreshV052 === "function") window.__prismRefreshV052();
    setBackupStatus("Sauvegarde restaurée", "ok");
    return true;
  }

  // =========================================================================
  // GARDE-FOU: CHECKLIST, RISK, CORRELATION, MACRO
  // =========================================================================
  function initChecklist() {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEYS.checklist) || "{}");
    const boxes = document.querySelectorAll("#checklistContainer input[type=checkbox]");
    const updateScore = () => {
      const stateObj = {};
      let checked = 0;
      boxes.forEach(b => {
        stateObj[b.dataset.chk] = b.checked;
        if (b.checked) checked++;
      });
      localStorage.setItem(STORAGE_KEYS.checklist, JSON.stringify(stateObj));
      const scoreEl = document.getElementById("checklistScore");
      scoreEl.textContent = `${checked} / ${boxes.length}`;
      scoreEl.className = "status-tag " + (checked === boxes.length ? "ok" : checked >= 4 ? "warn" : "neutral");
    };
    boxes.forEach(b => {
      b.checked = Boolean(saved[b.dataset.chk]);
      b.addEventListener("change", updateScore);
    });
    document.getElementById("resetChecklistBtn").addEventListener("click", () => {
      boxes.forEach(b => { b.checked = false; });
      updateScore();
    });
    updateScore();
  }

  // Affichage du levier : valeur exacte (1,5× reste « 1,5× »), sans arrondi à l'unité.
  function fmtLevExact(v) {
    if (!Number.isFinite(v)) return "—";
    return v.toLocaleString("fr-FR", { maximumFractionDigits: 4 });
  }

  // Arrondi au centime supérieur, sans effet des erreurs binaires (100,20 reste 100,20).
  function ceilCentime(v) {
    const c = v * 100;
    const n = Math.round(c);
    if (Math.abs(c - n) < 1e-6) return n / 100;
    return Math.ceil(c) / 100;
  }

  // Bornes de saisie : levier de 1× à 50×, glissement de 0 à 5 %.
  function clampCalcInput(el, min, max) {
    if (!el || el.value === "" || el.value === null) return;
    const n = Number(el.value);
    if (!Number.isFinite(n)) return;
    const c = Math.min(max, Math.max(min, n));
    if (c !== n) el.value = String(c);
  }

  function recalcRisk() {
    const side = document.getElementById("calcSide").value;
    const margin = Number(document.getElementById("calcMargin").value);
    const levEl = document.getElementById("calcLev");
    const slipEl = document.getElementById("calcSlip");
    clampCalcInput(levEl, 1, 50);
    clampCalcInput(slipEl, 0, 5);
    const lev = Number(levEl.value);
    const entry = Number(document.getElementById("calcEntry").value);
    const stop = Number(document.getElementById("calcStop").value);
    const tp = Number(document.getElementById("calcTp").value);
    const slipPct = slipEl ? Number(slipEl.value) : 0;

    const badge = document.getElementById("riskAlertBadge");
    const levAlert = document.getElementById("riskLevAlert");
    const horsCadre = lev > 1;
    badge.style.whiteSpace = horsCadre ? "normal" : "";
    // Alerte orange « Hors cadre PRISM (levier > 1×) », visible dans tous les cas dès que le levier dépasse 1×.
    const levMsg = "Hors cadre PRISM (levier > 1×) · Levier " + fmtLevExact(lev) + "×"
      + (lev >= 2 ? " · Le levier amplifie les pertes ; une liquidation peut survenir avant le stop." : "");
    const setLevAlert = (badgeCarriesIt) => {
      if (!levAlert) return;
      if (horsCadre && !badgeCarriesIt) {
        levAlert.hidden = false;
        levAlert.textContent = levMsg;
        levAlert.className = "status-tag warn";
      } else {
        levAlert.hidden = true;
        levAlert.textContent = "";
      }
    };
    const clearNet = () => {
      const n = document.getElementById("resNetRiskEur");
      if (n) n.textContent = "—";
      const s = document.getElementById("resSlip");
      if (s) s.textContent = "—";
    };
    if (!(margin > 0 && lev >= 1 && entry > 0 && stop > 0) || !(slipPct >= 0)) {
      badge.textContent = "Saisie incomplète";
      badge.className = "status-tag neutral";
      setLevAlert(false);
      state.latestRiskSummary = { riskEur: null, rr: null };
      clearNet();
      return;
    }

    const stopValid = side === "LONG" ? stop < entry : stop > entry;
    const notional = margin * lev;
    const stopDistPct = Math.abs(entry - stop) / entry;
    // Exact PRISM formula: marge × levier × |entrée - stop| / entrée
    const riskEur = notional * stopDistPct;
    const feesEur = notional * 0.0012; // 0.06% × 2 (CHECKLIST_AVANT_TRADE_v3_6.pine)
    const slipEur = notional * (slipPct / 100); // glissement aller-retour, saisi en %
    // Perte nette estimée selon vos hypothèses : brut + frais A/R 0,12 % + glissement aller-retour
    const netRiskEur = riskEur + feesEur + slipEur;

    let rr = null;
    if (tp > 0) {
      const tpDist = side === "LONG" ? (tp - entry) : (entry - tp);
      const slDist = Math.abs(entry - stop);
      if (tpDist > 0 && slDist > 0) rr = tpDist / slDist;
    }

    // Le plafond 100 € se juge sur la perte nette (frais et glissement compris).
    state.latestRiskSummary = { riskEur: netRiskEur, grossRiskEur: riskEur, rr };

    document.getElementById("resRiskEur").textContent = fmtNum(riskEur, 2) + " €";
    document.getElementById("resStopPct").textContent = fmtNum(stopDistPct * 100, 2) + " %";
    document.getElementById("resNotional").textContent = fmtNum(notional, 0) + " €";
    document.getElementById("resRR").textContent = rr !== null ? "1 : " + fmtNum(rr, 2) : "—";
    document.getElementById("resFees").textContent = fmtNum(feesEur, 2) + " €";
    const slipOut = document.getElementById("resSlip");
    if (slipOut) slipOut.textContent = fmtNum(slipEur, 2) + " € (" + fmtNum(slipPct, 2) + " % aller-retour)";
    const netOut = document.getElementById("resNetRiskEur");
    if (netOut) netOut.textContent = fmtNum(netRiskEur, 2) + " €";

    const capEl = document.getElementById("resCapStatus");
    let green = false;
    if (!stopValid) {
      badge.textContent = "Stop incohérent";
      badge.className = "status-tag danger";
      capEl.textContent = side === "LONG" ? "Stop doit être < Entrée" : "Stop doit être > Entrée";
      capEl.style.color = "var(--red)";
    } else if (netRiskEur > 100) {
      badge.textContent = "DÉPASSE 100 €";
      badge.className = "status-tag danger";
      // Dépassement arrondi au centime supérieur : jamais « 0,00 € de trop », jamais « 100,00 € » si dépassement.
      const overEur = Math.max(ceilCentime(netRiskEur - 100), 0.01);
      let shownNet = ceilCentime(netRiskEur);
      if (!(shownNet > 100)) shownNet = 100.01;
      if (netOut) netOut.textContent = fmtNum(shownNet, 2) + " €";
      capEl.textContent = "ALERTE > 100 € (" + fmtNum(overEur, 2) + " € de trop, frais et glissement compris)";
      capEl.style.color = "var(--red)";
    } else {
      badge.textContent = "Conforme ≤ 100 €";
      badge.className = "status-tag ok";
      capEl.textContent = "OK · Marge restante " + fmtNum(100 - netRiskEur, 2) + " € (frais et glissement compris)";
      capEl.style.color = "var(--green)";
      green = true;
    }
    if (horsCadre) {
      if (green) {
        // Le badge vert « Conforme » est remplacé par l'alerte orange.
        badge.textContent = "Hors cadre PRISM (levier > 1×)";
        badge.className = "status-tag warn";
        setLevAlert(true);
      } else {
        setLevAlert(false);
      }
      if (green) {
        // Pas de « OK » quand le levier sort du cadre PRISM.
        capEl.textContent = capEl.textContent.replace(/^OK · /, "Plafond 100 € respecté · ");
        capEl.style.color = "var(--amber)";
      }
      capEl.textContent += " · " + levMsg;
    } else {
      setLevAlert(false);
    }
  }

  async function refreshCorrelationMatrix() {
    try {
      const results = await Promise.all(
        CORE_ASSETS.map(a => fetchOkxCandles(a, "1H", 1).then(c => [a, c.slice(-125)]))
      );
      for (const [a, c] of results) state.corrCandles[a] = c;
      renderCorrelationMatrix();
    } catch (_) {
      document.getElementById("corrTableBody").innerHTML = '<tr><td colspan="4">Indisponible</td></tr>';
    }
  }

  function renderCorrelationMatrix() {
    const shortName = id => id.split("-")[0];
    const tbody = document.getElementById("corrTableBody");
    tbody.innerHTML = "";
    const matrix = {};

    for (const a of CORE_ASSETS) {
      matrix[a] = {};
      const tr = document.createElement("tr");
      let html = `<td><strong>${shortName(a)}</strong></td>`;
      for (const b of CORE_ASSETS) {
        const r = a === b ? 1 : calcPearsonCorrelation(state.corrCandles[a], state.corrCandles[b]);
        matrix[a][b] = r;
        const cls = a === b ? "" : (r !== null && Math.abs(r) >= 0.85 ? "corr-very-high" : r !== null && Math.abs(r) >= 0.70 ? "corr-high" : "");
        html += `<td class="${cls}">${r !== null ? fmtNum(r, 2) : "—"}</td>`;
      }
      tr.innerHTML = html;
      tbody.appendChild(tr);
    }

    // Check open positions vs active asset
    const openPos = Array.from(document.querySelectorAll(".open-pos-chk:checked")).map(el => el.value);
    localStorage.setItem(STORAGE_KEYS.openPos, JSON.stringify(openPos));

    const warnings = [];
    if (CORE_ASSETS.includes(state.instId)) {
      for (const p of openPos) {
        if (p === state.instId) continue;
        const r = matrix[state.instId]?.[p];
        if (r !== null && Math.abs(r) > 0.70) {
          warnings.push(`${shortName(state.instId)} / ${shortName(p)} : r = ${fmtNum(r, 2)} (> 0,70)`);
        }
      }
    }

    const alertBox = document.getElementById("corrAlertBox");
    const badge = document.getElementById("corrWarnBadge");
    if (warnings.length) {
      alertBox.textContent = "⚠ Forte corrélation avec tes positions ouvertes : " + warnings.join(" · ") + " (risque de cumul).";
      alertBox.classList.remove("hidden");
      badge.textContent = "Corrélation > 0,70";
      badge.className = "status-tag warn";
    } else {
      alertBox.classList.add("hidden");
      badge.textContent = "RAS";
      badge.className = "status-tag ok";
    }
  }

  // Macro reminders (user-editable, zero invented dates)
  function getMacroEvents() {
    try { return JSON.parse(localStorage.getItem(STORAGE_KEYS.macro) || "[]"); }
    catch (_) { return []; }
  }

  function saveMacroEvents(list) {
    localStorage.setItem(STORAGE_KEYS.macro, JSON.stringify(list));
    renderMacroList();
    renderMacroStrip();
  }

  function renderMacroList() {
    const ul = document.getElementById("macroList");
    const list = getMacroEvents().sort((a, b) => a.ts - b.ts);
    ul.innerHTML = "";
    if (!list.length) {
      ul.innerHTML = '<li class="small-muted">Aucun rappel macro saisi.</li>';
      return;
    }
    for (const ev of list) {
      const li = document.createElement("li");
      li.innerHTML = `<span><strong>${ev.type}</strong> · ${fmtParisShort.format(new Date(ev.ts))} Paris</span>
        <button class="btn-mini danger" data-del-macro="${ev.id}">×</button>`;
      ul.appendChild(li);
    }
    ul.querySelectorAll("[data-del-macro]").forEach(btn => {
      btn.addEventListener("click", () => {
        saveMacroEvents(getMacroEvents().filter(e => e.id !== btn.dataset.delMacro));
      });
    });
  }

  function renderMacroStrip() {
    const now = Date.now();
    const upcoming = getMacroEvents()
      .filter(e => e.ts >= now - 15 * 60000 && e.ts <= now + 24 * 3600000)
      .sort((a, b) => a.ts - b.ts);
    const el = document.getElementById("macroSummary");
    if (!upcoming.length) {
      el.textContent = "Aucune annonce saisie dans les 24 h (vérifier calendrier officiel)";
      el.style.color = "var(--text-muted)";
      return;
    }
    const next = upcoming[0];
    const diffMin = Math.round((next.ts - now) / 60000);
    const countdown = diffMin <= 0 ? "EN COURS" : `dans ${Math.floor(diffMin / 60)}h${String(diffMin % 60).padStart(2, "0")}`;
    el.textContent = `⚠ ${next.type} à ${fmtParisShort.format(new Date(next.ts))} Paris (${countdown})`;
    el.style.color = "var(--amber)";
  }

  // =========================================================================
  // JOURNAL EN 1 CLIC
  // =========================================================================
  function getJournal() {
    try { return JSON.parse(localStorage.getItem(STORAGE_KEYS.journal) || "[]"); }
    catch (_) { return []; }
  }

  function saveJournal(list) {
    localStorage.setItem(STORAGE_KEYS.journal, JSON.stringify(list));
    renderJournal();
  }

  function renderJournal() {
    const list = getJournal();
    document.getElementById("journalCountBadge").textContent = String(list.length);
    const box = document.getElementById("journalList");
    const filterMode = window.__prismJournalStatusFilter || "all";
    const visibleList = (window.PrismV160Core && typeof window.PrismV160Core.filterJournalEntries === "function")
      ? window.PrismV160Core.filterJournalEntries(list, filterMode).items
      : list;
    try {
      window.dispatchEvent(new CustomEvent("prism:journal-updated", { detail: { total: list.length } }));
    } catch (_) {}
    if (!visibleList.length) {
      box.textContent = "";
      const emptyP = document.createElement("p");
      emptyP.className = "empty-msg";
      emptyP.textContent = list.length ? "Aucune entrée dans ce filtre." : "Aucune entrée enregistrée pour le moment.";
      box.appendChild(emptyP);
      return;
    }
    box.textContent = "";
    for (const item of visibleList) {
      const statusNorm = (item && String(item.status || "ouvert").toLowerCase() === "cloture") ? "cloture" : "ouvert";
      const div = document.createElement("div");
      div.className = "journal-entry" + (statusNorm === "cloture" ? " is-cloture" : "");
      const J = (v) => (v === undefined || v === null ? "" : String(v));
      const head = document.createElement("div");
      head.className = "journal-entry-head";
      const headSpan = document.createElement("span");
      headSpan.textContent = J(item.action) + " · " + J(item.side) + " · " + J(item.instId).split("-")[0] + " (" + J(item.tf) + ")";
      const stBadge = document.createElement("span");
      stBadge.className = "v160-journal-status-badge " + (statusNorm === "cloture" ? "v160-journal-status-cloture" : "v160-journal-status-ouvert");
      stBadge.textContent = statusNorm === "cloture" ? "Clôturé" : "Ouvert";
      headSpan.appendChild(stBadge);
      const actionsWrap = document.createElement("div");
      actionsWrap.className = "v160-journal-head-actions";
      const toggleBtn = document.createElement("button");
      toggleBtn.type = "button";
      toggleBtn.className = "btn-mini";
      toggleBtn.title = statusNorm === "cloture" ? "Repasser en Ouvert" : "Marquer Clôturé";
      toggleBtn.textContent = statusNorm === "cloture" ? "Rouvrir" : "Clôturer";
      toggleBtn.dataset.toggleStatusJ = String(item.id || "");
      toggleBtn.dataset.nextStatus = statusNorm === "cloture" ? "ouvert" : "cloture";
      const delBtn = document.createElement("button");
      delBtn.className = "btn-mini danger";
      delBtn.title = "Supprimer";
      delBtn.textContent = "×";
      delBtn.dataset.delJ = String(item.id || "");
      actionsWrap.appendChild(toggleBtn);
      actionsWrap.appendChild(delBtn);
      head.appendChild(headSpan);
      head.appendChild(actionsWrap);
      const meta = document.createElement("div");
      meta.className = "journal-entry-meta";
      meta.textContent = J(item.dateParis) + " · Px " + J(item.price) + " · RSI " + J(item.rsi) + " · " + J(item.mtf) + " · FR " + J(item.funding) + " · Risque " + J(item.riskEur) + " · R/R " + J(item.rr);
      const reasonP = document.createElement("p");
      reasonP.className = "journal-entry-reason";
      reasonP.textContent = J(item.reason);
      div.appendChild(head);
      div.appendChild(meta);
      div.appendChild(reasonP);
      if (item.thumb && typeof item.thumb === "string" && item.thumb.startsWith("data:image/")) {
        const tw = document.createElement("div");
        tw.className = "journal-thumb-wrap";
        const img = document.createElement("img");
        img.className = "journal-thumb";
        img.src = item.thumb;
        img.alt = "Capture graphique " + item.instId;
        const dl = document.createElement("a");
        dl.className = "btn-mini";
        dl.href = item.thumb;
        dl.download = ("prism_" + String(item.instId || "") + "_" + String(item.id || "") + ".jpg").replace(/[^A-Za-z0-9_.-]/g, "_");
        dl.textContent = "⬇ Télécharger capture";
        tw.appendChild(img);
        tw.appendChild(dl);
        div.appendChild(tw);
      }
      box.appendChild(div);
    }
    box.querySelectorAll("[data-toggle-status-j]").forEach(btn => {
      btn.addEventListener("click", () => {
        const entryId = String(btn.dataset.toggleStatusJ || "");
        const nextSt = btn.dataset.nextStatus === "cloture" ? "cloture" : "ouvert";
        if (window.PrismCloudSync && typeof window.PrismCloudSync.updateJournalStatus === "function") {
          window.PrismCloudSync.updateJournalStatus(entryId, nextSt).catch(() => {});
        } else {
          const current = getJournal();
          for (const e of current) {
            if (String(e.id) === entryId) { e.status = nextSt; break; }
          }
          saveJournal(current);
        }
      });
    });
    box.querySelectorAll("[data-del-j]").forEach(btn => {
      btn.addEventListener("click", () => {
        const current = getJournal();
        const target = current.find(e => String(e.id) === String(btn.dataset.delJ));
        saveJournal(current.filter(e => String(e.id) !== String(btn.dataset.delJ)));
        if (target && target.cloudId && window.PrismCloudSync && typeof window.PrismCloudSync.deleteFromCloud === "function" && window.PrismCloudSync.getSyncKey().length >= 24) {
          window.PrismCloudSync.deleteFromCloud(target.cloudId).catch(() => {});
        }
      });
    });
  }

  function downloadBlob(filename, content, mime) {
    const blob = new Blob([content], { type: mime });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = filename;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }

  // =========================================================================
  // MODE REPLAY / BACKTEST VISUEL
  // =========================================================================
  function enterReplay() {
    if (state.candles.length < 80) return;
    state.replay.active = true;
    state.replay.playing = false;
    state.replay.index = Math.max(60, Math.floor(state.candles.length * 0.65));
    disconnectWS();
    setWsBadge("", "Pause · Replay");

    const slider = document.getElementById("replaySlider");
    slider.min = "60";
    slider.max = String(state.candles.length - 1);
    slider.value = String(state.replay.index);

    document.getElementById("replayBar").classList.remove("hidden");
    document.getElementById("replayToggleBtn").classList.add("active");
    renderReplayFrame();
  }

  function exitReplay() {
    stopReplayTimer();
    state.replay.active = false;
    document.getElementById("replayBar").classList.add("hidden");
    document.getElementById("replayToggleBtn").classList.remove("active");
    renderChartsFromCandles(state.candles, true);
    updateMTFUI(state.mtf);
    updateAtrRank4h(state.mtf["4H"]);
    if (typeof updateLotBUI === "function") updateLotBUI();
    connectWS();
  }

  function stopReplayTimer() {
    if (state.replay.timer) { clearInterval(state.replay.timer); state.replay.timer = null; }
    state.replay.playing = false;
    document.getElementById("replayPlayBtn").textContent = "▶ Play";
  }

  function renderReplayFrame() {
    const slice = (window.PrismV070 && window.PrismV070.sliceReplayCandles)
      ? window.PrismV070.sliceReplayCandles(state.candles, state.replay.index)
      : state.candles.slice(0, state.replay.index + 1);
    const bar = slice[slice.length - 1];
    document.getElementById("replaySlider").value = String(state.replay.index);
    document.getElementById("replayInfo").textContent =
      `Bougie ${state.replay.index + 1} / ${state.candles.length} · ${fmtParisShort.format(new Date(bar.time * 1000))} Paris · Clôture ${fmtPx(bar.close)}`;

    renderChartsFromCandles(slice, false);
    if (state.tf === "4H") {
      updateAtrRank4h(slice);
    }
    // Also update current TF row in MTF view using replay slice
    const filt = (arr) => (window.PrismV070 && window.PrismV070.filterCandlesUpToTime)
      ? window.PrismV070.filterCandlesUpToTime(arr, bar.time)
      : (arr || []);
    const replayMtf = { ...state.mtf, [state.tf]: slice };
    updateMTFUI(replayMtf);
    if (typeof updateLotBUI === "function") {
      updateLotBUI({
        main: slice,
        mtf1H: state.tf === "1H" ? slice : filt(state.mtf["1H"]),
        mtf4H: state.tf === "4H" ? slice : filt(state.mtf["4H"]),
        c1D: state.tf === "1D" ? slice : filt(state.candles1D)
      });
    }
    const copPane = document.getElementById("tab-copilot");
    if (copPane && copPane.classList.contains("active")) generateCopilotAnalysis();
  }

  function stepReplay() {
    if (!state.replay.active) return;
    if (state.replay.index >= state.candles.length - 1) {
      stopReplayTimer();
      return;
    }
    state.replay.index++;
    renderReplayFrame();
  }

  // =========================================================================
  // MAIN DATA LOADER
  // =========================================================================
  async function loadAssetAndTimeframe(instId, tf) {
    if (state.replay.active) exitReplay();
    state.instId = instId;
    state.tf = tf;

    // Update active pill highlights
    document.querySelectorAll("#assetPills .pill").forEach(p => {
      p.classList.toggle("active", p.dataset.inst === instId);
    });
    document.querySelectorAll("#tfPills .pill").forEach(p => {
      p.classList.toggle("active", p.dataset.tf === tf);
    });
    const tfNote = document.getElementById("tf201Note");
    if (tfNote) tfNote.classList.toggle("hidden", tf !== "10m");

    // Clear entry input on asset switch so live price pre-fills cleanly
    document.getElementById("calcEntry").value = "";
    document.getElementById("calcStop").value = "";
    document.getElementById("calcTp").value = "";

    setWsBadge("", "Chargement OKX…");
    try {
      const [mainC, c15, c1h, c4h, c1d, c1w, tk, fr, frHist] = await Promise.all([
        fetchOkxCandles(instId, tf, 2),
        tf === "15m" ? Promise.resolve(null) : fetchOkxCandles(instId, "15m", 2),
        tf === "1H" ? Promise.resolve(null) : fetchOkxCandles(instId, "1H", 2),
        tf === "4H" ? Promise.resolve(null) : fetchOkxCandles(instId, "4H", 2),
        tf === "1D" ? Promise.resolve(null) : fetchOkxCandles(instId, "1D", 2).catch(() => []),
        fetchOkxCandles(instId, "1W", 2).catch(() => []),
        fetchOkxTicker(instId),
        fetchOkxFunding(instId),
        fetchOkxFundingHistory(instId).catch(() => [])
      ]);

      state.candles = mainC;
      if (tfIsAggregated(tf) && fetchOkxCandles._last10mSource && fetchOkxCandles._last10mSource.instId === instId) {
        state.src5m = fetchOkxCandles._last10mSource.src.slice();
        state.src5mKey = instId + "|" + tf;
      } else {
        state.src5m = [];
        state.src5mKey = "";
      }
      TF201 && TF201.writeMainTfPref(window.localStorage, tf);
      state.candles1D = tf === "1D" ? mainC : (c1d || []);
      state.candles1W = c1w || [];
      state.fundingHistory = frHist || [];
      state.mtf = {
        "15m": tf === "15m" ? mainC : (c15 || []),
        "1H": tf === "1H" ? mainC : (c1h || []),
        "4H": tf === "4H" ? mainC : (c4h || []),
        "1D": state.candles1D,
        "1W": state.candles1W
      };

      renderChartsFromCandles(state.candles, true);
      loadPositionInputsForAsset();
      renderManualDrawings();
      renderFavorites();
      if (tk) updateTickerUI(tk);
      updateFundingUI(fr);
      if (typeof window.__prismIngestActiveAsset === "function") window.__prismIngestActiveAsset(instId, state.candles1D, fr);
      updateAtrRank4h(state.mtf["4H"]);
      updateMTFUI(state.mtf);
      if (typeof window.__prismUpdateV060 === "function") window.__prismUpdateV060();
      if (typeof window.__prismUpdateV080OnAssetLoad === "function") window.__prismUpdateV080OnAssetLoad();
      if (typeof window.__prismUpdateV120 === "function") window.__prismUpdateV120();
      renderCorrelationMatrix();
      generateCopilotAnalysis();
      refreshHistoricalFrequency(instId, tf, mainC);
      connectWS();
    } catch (err) {
      setWsBadge("error", "Erreur OKX");
      console.error("OKX load error:", err);
    }
  }

  // =========================================================================
  // EVENT BINDINGS & BOOTSTRAP
  // =========================================================================
  function bindEvents() {
    // Asset pills
    document.querySelectorAll("#assetPills .pill").forEach(btn => {
      btn.addEventListener("click", () => loadAssetAndTimeframe(btn.dataset.inst, state.tf));
    });

    // Custom asset input
    document.getElementById("customAssetForm").addEventListener("submit", (e) => {
      e.preventDefault();
      let raw = document.getElementById("customAssetInput").value.trim().toUpperCase();
      if (!raw) return;
      if (!raw.includes("-")) raw = raw + "-USDT-SWAP";
      loadAssetAndTimeframe(raw, state.tf);
    });

    // Timeframe pills
    document.querySelectorAll("#tfPills .pill").forEach(btn => {
      btn.addEventListener("click", () => loadAssetAndTimeframe(state.instId, btn.dataset.tf));
    });

    // Layer toggles
    document.getElementById("toggleRetLevels")?.addEventListener("change", (e) => {
      state.layers.retLevels = e.target.checked;
      renderRetMtfChartLines(state.latestMtfEvals ? state.latestMtfEvals.activeEval : null);
    });
    document.getElementById("toggleFund05")?.addEventListener("change", () => {
      renderFundingHistogram();
    });
    document.querySelectorAll("#freqHorizonPills .pill").forEach(btn => {
      btn.addEventListener("click", () => {
        const h = Number(btn.dataset.h) === 5 ? 5 : 3;
        if (state.freqHistHorizon === h) return;
        state.freqHistHorizon = h;
        document.querySelectorAll("#freqHorizonPills .pill").forEach(p => {
          p.classList.toggle("active", Number(p.dataset.h) === h);
        });
        refreshHistoricalFrequency(state.instId, state.tf, state.candles);
      });
    });
    const toggleMap = { toggleBB: "bb", toggleEMA: "ema", toggleSR: "sr", toggleSessions: "sessions" };
    Object.entries(toggleMap).forEach(([elId, key]) => {
      document.getElementById(elId).addEventListener("change", (e) => {
        state.layers[key] = e.target.checked;
        const src = state.replay.active ? state.candles.slice(0, state.replay.index + 1) : state.candles;
        renderChartsFromCandles(src, false);
      });
    });

    // Sidebar tabs
    const switchTab = (tabName) => {
      document.querySelectorAll(".side-tab").forEach(t => {
        const active = t.dataset.tab === tabName;
        t.classList.toggle("active", active);
        t.setAttribute("aria-selected", String(active));
      });
      document.querySelectorAll(".tab-pane").forEach(p => {
        p.classList.toggle("active", p.id === "tab-" + tabName);
      });
    };
    document.querySelectorAll(".side-tab").forEach(btn => {
      btn.addEventListener("click", () => {
        switchTab(btn.dataset.tab);
        if (btn.dataset.tab === "copilot") generateCopilotAnalysis();
      });
    });

    // Divergences RSI toggles
    document.getElementById("divToggleBtn").addEventListener("click", (e) => {
      state.div.regular = !state.div.regular; e.currentTarget.classList.toggle("active", state.div.regular); e.currentTarget.setAttribute("aria-pressed", state.div.regular ? "true" : "false"); rerenderCurrent();
    });
    document.getElementById("divHiddenBtn").addEventListener("click", (e) => {
      state.div.hidden = !state.div.hidden; e.currentTarget.classList.toggle("active", state.div.hidden); rerenderCurrent();
    });

    // Copier un prix de l'échelle
    document.getElementById("copilotOutput").addEventListener("click", async (e) => {
      const row = e.target.closest && e.target.closest(".pl-row");
      if (!row) return;
      const txt = fmtPx(Number(row.dataset.px)).replace(/\s/g, "");
      try { await navigator.clipboard.writeText(txt); } catch (_) {}
      row.style.outline = "1px solid var(--accent)"; setTimeout(() => { row.style.outline = ""; }, 700);
    });

    // v0.4 controls
    document.getElementById("recenterBtn").addEventListener("click", recenterCharts);
    document.getElementById("fullscreenBtn").addEventListener("click", () => toggleFullscreenChart());
    document.getElementById("favStarBtn").addEventListener("click", toggleFavoriteCurrent);
    document.getElementById("backupExportBtn").addEventListener("click", exportBackup);
    document.getElementById("backupImportBtn").addEventListener("click", () => document.getElementById("backupFileInput").click());
    document.getElementById("backupFileInput").addEventListener("change", (e) => {
      const file = e.target.files && e.target.files[0];
      if (!file) return;
      const rd = new FileReader();
      rd.onload = () => { importBackupText(String(rd.result || "")); e.target.value = ""; };
      rd.onerror = () => setBackupStatus("Lecture impossible", "danger");
      rd.readAsText(file);
    });
    renderFavorites();

    // Copilote PRISM buttons
    document.getElementById("copilotRunBtn").addEventListener("click", generateCopilotAnalysis);
    document.getElementById("copilotCopyBtn").addEventListener("click", async () => {
      if (!state.latestCopilotText) generateCopilotAnalysis();
      const btn = document.getElementById("copilotCopyBtn");
      try {
        await navigator.clipboard.writeText(state.latestCopilotText);
        btn.textContent = "✓ Copié";
        setTimeout(() => { btn.textContent = "📋 Copier"; }, 1600);
      } catch (_) {
        const ta = document.createElement("textarea");
        ta.value = state.latestCopilotText;
        document.body.appendChild(ta);
        ta.select();
        document.execCommand("copy");
        document.body.removeChild(ta);
        btn.textContent = "✓ Copié";
        setTimeout(() => { btn.textContent = "📋 Copier"; }, 1600);
      }
    });
    document.getElementById("openMacroTabBtn").addEventListener("click", () => {
      switchTab("guard");
      document.getElementById("macroDatetime").focus();
    });

    // Quick jump to Position card
    document.getElementById("jumpPosBtn").addEventListener("click", () => {
      switchTab("guard");
      document.getElementById("posEntry").focus();
    });

    // Position on Chart controls
    document.getElementById("posFillLiveBtn").addEventListener("click", () => {
      const live = state.ticker ? Number(state.ticker.last)
        : (state.candles.length ? state.candles[state.candles.length - 1].close : null);
      if (Number.isFinite(live) && live > 0) {
        document.getElementById("posEntry").value = live;
      }
    });
    document.getElementById("posApplyBtn").addEventListener("click", () => {
      const side = document.getElementById("posSide").value;
      const entry = Number(document.getElementById("posEntry").value);
      const stopVal = document.getElementById("posStop").value;
      const tpVal = document.getElementById("posTp").value;
      const marginVal = document.getElementById("posMargin").value;
      const levVal = document.getElementById("posLev")?.value || "1";
      const liqVal = document.getElementById("posLiq")?.value || "";
      if (!Number.isFinite(entry) || entry <= 0) return;
      const map = getSavedPositions();
      map[state.instId] = {
        side,
        entry,
        stop: stopVal !== "" && Number.isFinite(Number(stopVal)) ? Number(stopVal) : null,
        tp: tpVal !== "" && Number.isFinite(Number(tpVal)) ? Number(tpVal) : null,
        margin: marginVal !== "" && Number.isFinite(Number(marginVal)) ? Number(marginVal) : null,
        leverage: levVal !== "" && Number.isFinite(Number(levVal)) && Number(levVal) > 0 ? Number(levVal) : 1,
        liq: liqVal !== "" && Number.isFinite(Number(liqVal)) && Number(liqVal) > 0 ? Number(liqVal) : null
      };
      savePositions(map);
      renderPositionOnChart();
      // v1.6.1 (R2) : horodate la position et lève une éventuelle suppression locale (tombstone).
      if (window.PrismCloudSync && typeof window.PrismCloudSync.markPositionSaved === "function") {
        window.PrismCloudSync.markPositionSaved(state.instId);
      }
      if (window.PrismCloudSync && typeof window.PrismCloudSync.pushPositionToCloud === "function" && window.PrismCloudSync.getSyncKey().length >= 24) {
        window.PrismCloudSync.pushPositionToCloud(state.instId, map[state.instId]).catch(() => {});
      }
    });
    document.getElementById("posClearBtn").addEventListener("click", () => {
      const map = getSavedPositions();
      const removedInst = state.instId;
      delete map[removedInst];
      savePositions(map);
      loadPositionInputsForAsset();
      // v1.6.1 (R1/R2) : tombstone local même hors-ligne, pour ne pas réimporter la position.
      if (window.PrismCloudSync && typeof window.PrismCloudSync.markPositionDeleted === "function") {
        window.PrismCloudSync.markPositionDeleted(removedInst);
      }
      if (window.PrismCloudSync && typeof window.PrismCloudSync.deletePositionFromCloud === "function" && window.PrismCloudSync.getSyncKey().length >= 24) {
        window.PrismCloudSync.deletePositionFromCloud(removedInst).catch(() => {});
      }
    });

    // Manual Drawing toolbar controls
    document.getElementById("drawHlineBtn").addEventListener("click", () => setDrawMode("hline"));
    document.getElementById("drawTrendBtn").addEventListener("click", () => setDrawMode("trendline"));
    document.getElementById("drawUndoBtn").addEventListener("click", undoLastDrawing);
    document.getElementById("drawClearBtn").addEventListener("click", clearAllDrawingsForAsset);
    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape" && state.drawMode !== null) {
        setDrawMode(null);
      }
    });

    // Theme toggle
    const applyTheme = () => {
      document.documentElement.setAttribute("data-theme", state.theme);
      const tBtn = document.getElementById("themeToggleBtn");
      if (tBtn) tBtn.textContent = state.theme === "dark" ? "☀️" : "🌙";
      try { localStorage.setItem(STORAGE_KEYS.theme, state.theme); } catch (_) {}
      applyChartTheme();
    };
    window.PRISM_SET_THEME = (nextTheme) => {
      state.theme = nextTheme === "light" ? "light" : "dark";
      applyTheme();
    };
    document.getElementById("themeToggleBtn").addEventListener("click", () => {
      state.theme = state.theme === "dark" ? "light" : "dark";
      applyTheme();
    });
    applyTheme();

    // Risk calculator inputs
    ["calcSide", "calcMargin", "calcLev", "calcEntry", "calcStop", "calcTp", "calcSlip"].forEach(id => {
      document.getElementById(id).addEventListener("input", recalcRisk);
    });
    document.getElementById("fillLiveEntryBtn").addEventListener("click", () => {
      if (state.ticker) {
        document.getElementById("calcEntry").value = Number(state.ticker.last);
        recalcRisk();
      }
    });

    // Open positions correlation checkboxes
    const savedOpenPos = JSON.parse(localStorage.getItem(STORAGE_KEYS.openPos) || "[]");
    document.querySelectorAll(".open-pos-chk").forEach(chk => {
      chk.checked = savedOpenPos.includes(chk.value);
      chk.addEventListener("change", renderCorrelationMatrix);
    });

    // Macro events form
    document.getElementById("macroForm").addEventListener("submit", (e) => {
      e.preventDefault();
      const type = document.getElementById("macroType").value;
      const dtVal = document.getElementById("macroDatetime").value;
      if (!dtVal) return;
      const ts = new Date(dtVal).getTime();
      if (!Number.isFinite(ts)) return;
      const list = getMacroEvents();
      list.push({ id: String(Date.now()), type, ts });
      saveMacroEvents(list);
      document.getElementById("macroDatetime").value = "";
    });

    // Journal form
    document.getElementById("journalForm").addEventListener("submit", (e) => {
      e.preventDefault();
      const reason = document.getElementById("jReason").value.trim();
      if (!reason) return;
      const list = getJournal();
      const entry = {
        id: String(Date.now()),
        dateParis: fmtParisFull.format(new Date()),
        instId: state.instId,
        tf: state.tf,
        action: document.getElementById("jAction").value,
        side: document.getElementById("jSide").value,
        price: state.ticker ? fmtPx(Number(state.ticker.last)) : "—",
        rsi: state.latestRsi !== null ? fmtNum(state.latestRsi, 1) : "—",
        mtf: state.latestMtfSummary,
        funding: state.funding ? fmtNum(Number(state.funding.fundingRate) * 100, 4) + "%" : "—",
        riskEur: state.latestRiskSummary.riskEur !== null ? fmtNum(state.latestRiskSummary.riskEur, 2) + "€" : "—",
        rr: state.latestRiskSummary.rr !== null ? "1:" + fmtNum(state.latestRiskSummary.rr, 2) : "—",
        reason
      };
      list.unshift(entry);
      saveJournal(list);
      if (window.PrismCloudSync && typeof window.PrismCloudSync.pushEntryToCloud === "function" && window.PrismCloudSync.getSyncKey().length >= 24) {
        window.PrismCloudSync.pushEntryToCloud(entry).catch(() => {});
      }
      document.getElementById("jReason").value = "";
    });

    // Journal exports
    document.getElementById("exportJsonBtn").addEventListener("click", () => {
      downloadBlob("prism_journal.json", JSON.stringify(getJournal(), null, 2), "application/json");
    });
    document.getElementById("exportCsvBtn").addEventListener("click", () => {
      const rows = getJournal();
      const header = ["dateParis", "instId", "tf", "action", "side", "price", "rsi", "mtf", "funding", "riskEur", "rr", "reason"];
      const esc = v => '"' + String(v ?? "").replace(/"/g, '""') + '"';
      const csv = [header.join(","), ...rows.map(r => header.map(k => esc(r[k])).join(","))].join("\n");
      downloadBlob("prism_journal.csv", csv, "text/csv;charset=utf-8");
    });

    // Replay controls
    document.getElementById("replayToggleBtn").addEventListener("click", () => {
      if (state.replay.active) exitReplay();
      else enterReplay();
    });
    document.getElementById("replayExitBtn").addEventListener("click", exitReplay);
    document.getElementById("replayStepBtn").addEventListener("click", stepReplay);
    document.getElementById("replaySlider").addEventListener("input", (e) => {
      state.replay.index = Number(e.target.value);
      renderReplayFrame();
    });
    document.getElementById("replayPlayBtn").addEventListener("click", () => {
      if (state.replay.playing) {
        stopReplayTimer();
      } else {
        state.replay.playing = true;
        document.getElementById("replayPlayBtn").textContent = "⏸ Pause";
        state.replay.timer = setInterval(stepReplay, state.replay.speedMs);
      }
    });
    document.getElementById("replaySpeed").addEventListener("change", (e) => {
      state.replay.speedMs = Number(e.target.value);
      if (state.replay.playing) {
        clearInterval(state.replay.timer);
        state.replay.timer = setInterval(stepReplay, state.replay.speedMs);
      }
    });
  }

  // =========================================================================
  // v0.5.2: BULLES OKX (CANVAS HiDPI) + LISTES TRADINGVIEW & 4 COMPLÉMENTS
  // =========================================================================
  const STABLE_BASES = new Set(["USDT", "USDC", "DAI", "FDUSD", "TUSD", "PYUSD", "USDG", "USDE", "EURT", "USDP", "USTC", "AEUR", "EURC"]);
  const FLAG_CYCLE = [null, "red", "orange", "green"];

  const v052 = {
    view: "chart", // "chart" | "bubbles"
    watchlists: null,
    activeListId: "principale",
    wlSearch: "",
    wlFlagFilter: "all",
    wlSortKey: "chg24h", // "chg24h" | "volUsd" | "funding" | "distHB"
    wlSortDir: "desc",
    tickers: { SWAP: [], SPOT: [] },
    tickerMap: new Map(), // instId -> normalized item
    tickersUpdatedAt: { SWAP: 0, SPOT: 0 },
    btcChg24h: { SWAP: 0, SPOT: 0 },
    btcRet7d: null,
    candle1DCache: new Map(), // instId -> { ts, ret7d, sweep, wick }
    fundingCache: new Map(),  // instId -> { ts, ratePct }
    enrichInFlight: false,
    cryptoSwapIds: null,
    iconCache: new Map(),
    iconRedrawScheduled: false,
    tfChgCache: new Map(),
    tfLoadToken: 0,
    volRatioCache: new Map(),
    volRatioToken: 0,
    bubbles: {
      market: "SWAP",
      scope: "top100", // "top50" | "top100" | "all" | "lists" | "flags"
      tf: "1D", // "5m" | "15m" | "1H" | "4H" | "1D" | "1W" | "1M"
      mode: "bubbles", // "bubbles" | "table"
      tableSortKey: "chg",
      tableSortDir: "desc",
      sizeBy: "chg",  // "chg" | "vol" | "vsbtc" | "funding"
      liquidOnly: false,
      fullscreen: false,
      longPressTimer: null,
      longPressTriggered: false,
      toastTimer: null,
      fundingLoadToken: 0,
      search: "",
      nodes: [],
      rafId: null,
      simFrames: 0,
      hovered: null,
      pointerDownPos: null
    }
  };

  function getFlags() {
    try { return JSON.parse(localStorage.getItem(STORAGE_KEYS.flags) || "{}"); } catch (_) { return {}; }
  }
  function saveFlags(obj) {
    localStorage.setItem(STORAGE_KEYS.flags, JSON.stringify(obj));
  }
  function getFlag(instId) {
    const flags = getFlags();
    return flags[instId] || flags[baseFromInst(instId)] || null;
  }
  function cycleFlag(instId) {
    const flags = getFlags();
    const cur = flags[instId] || null;
    const next = FLAG_CYCLE[(FLAG_CYCLE.indexOf(cur) + 1) % FLAG_CYCLE.length];
    if (next) flags[instId] = next;
    else delete flags[instId];
    saveFlags(flags);
    renderActiveWatch();
    renderWatchlistRows();
    if (v052.view === "bubbles") rebuildBubbles();
  }

  function getWatchLevels() {
    try { return JSON.parse(localStorage.getItem(STORAGE_KEYS.watchLevels) || "{}"); } catch (_) { return {}; }
  }
  function saveWatchLevels(obj) {
    localStorage.setItem(STORAGE_KEYS.watchLevels, JSON.stringify(obj));
  }
  function setWatchLevel(instId, level) {
    const map = getWatchLevels();
    const num = Number(level);
    if (Number.isFinite(num) && num > 0) map[instId] = { level: num, updatedAt: Date.now() };
    else delete map[instId];
    saveWatchLevels(map);
    renderActiveWatch();
    renderWatchlistRows();
  }

  function loadWlPrefs() {
    try {
      const p = JSON.parse(localStorage.getItem(STORAGE_KEYS.wlPrefs) || "{}");
      if (p.activeListId) v052.activeListId = p.activeListId;
      if (p.wlSortKey) v052.wlSortKey = p.wlSortKey;
      if (p.wlSortDir) v052.wlSortDir = p.wlSortDir;
      if (p.wlFlagFilter) v052.wlFlagFilter = p.wlFlagFilter;
    } catch (_) {}
  }
  function saveWlPrefs() {
    localStorage.setItem(STORAGE_KEYS.wlPrefs, JSON.stringify({
      activeListId: v052.activeListId,
      wlSortKey: v052.wlSortKey,
      wlSortDir: v052.wlSortDir,
      wlFlagFilter: v052.wlFlagFilter
    }));
  }

  function baseFromInst(instId) {
    return String(instId || "").split("-")[0].toUpperCase();
  }

  function isFuturesInst(id) {
    return /_UM_|-\d{6}$/.test(String(id || "")) && !String(id).endsWith("-SWAP");
  }

  function futuresTvLabel(instId) {
    const wl = v052.watchlists;
    if (wl) for (const l of wl.lists) {
      const lab = l.tvLabels && l.tvLabels[instId];
      if (lab) return String(lab).split(":").pop();
    }
    return instId;
  }

  async function fetchOkxFuturesTickers() {
    const res = await fetch(OKX_REST + "/market/tickers?instType=FUTURES");
    const json = await res.json();
    if (json.code !== "0" || !Array.isArray(json.data)) return;
    for (const t of json.data) {
      const last = Number(t.last);
      if (!Number.isFinite(last) || last <= 0) continue;
      const open24h = Number(t.open24h), high24h = Number(t.high24h), low24h = Number(t.low24h);
      const distHighPct = high24h > 0 ? ((last - high24h) / high24h) * 100 : null;
      const distLowPct = low24h > 0 ? ((last - low24h) / low24h) * 100 : null;
      v052.tickerMap.set(t.instId, {
        instId: t.instId, base: String(t.instId).split("-")[0], quote: "USD", market: "FUTURES",
        last, open24h, high24h, low24h,
        chg24h: open24h > 0 ? ((last - open24h) / open24h) * 100 : 0,
        volUsd: (Number(t.volCcy24h) || 0) * last,
        distHighPct, distLowPct,
        distHB: (distHighPct !== null && distLowPct !== null) ? Math.min(Math.abs(distHighPct), Math.abs(distLowPct)) : null
      });
    }
    v052.futuresTickersAt = Date.now();
  }

  function normalizeTvSymbol(raw, defaultMarket) {
    let s = String(raw || "").trim().toUpperCase();
    if (!s) return null;
    if (s.includes(":")) s = s.split(":").pop();
    if (isFuturesInst(s)) return s;
    if (s.includes("-USDT-SWAP") || s.includes("-USDC-SWAP") || s.includes("-USDT") || s.includes("-USDC")) {
      return s;
    }
    const isPerp = s.endsWith(".P") || s.endsWith("PERP") || defaultMarket === "SWAP";
    s = s.replace(/\.P$/, "").replace(/PERP$/, "");
    let quote = "USDT";
    if (s.endsWith("USDC")) { quote = "USDC"; s = s.slice(0, -4); }
    else if (s.endsWith("USDT")) { quote = "USDT"; s = s.slice(0, -4); }
    else if (s.endsWith("USD")) { quote = "USDT"; s = s.slice(0, -3); }
    if (!s) return null;
    return isPerp ? `${s}-${quote}-SWAP` : `${s}-${quote}`;
  }

  function fmtCompactUsd(n) {
    if (!Number.isFinite(n) || n <= 0) return "—";
    if (n >= 1e9) return (n / 1e9).toFixed(2).replace(".", ",") + " Md$";
    if (n >= 1e6) return (n / 1e6).toFixed(1).replace(".", ",") + " M$";
    if (n >= 1e3) return (n / 1e3).toFixed(0) + " k$";
    return n.toFixed(0) + " $";
  }

  function fmtPctSigned(n, dec) {
    if (!Number.isFinite(n)) return "—";
    const d = dec ?? 2;
    return (n >= 0 ? "+" : "") + n.toFixed(d).replace(".", ",") + "%";
  }

  async function loadWatchlistsJson() {
    const fallback = {
      source: "TradingView",
      defaultListId: "principale",
      lists: [
        {
          id: "principale",
          name: "Liste principale",
          market: "SWAP",
          symbols: ["BTC-USDT-SWAP", "ETH-USDT-SWAP", "SOL-USDT-SWAP", "ENA-USDT-SWAP", "XRP-USDT-SWAP", "BNB-USDT-SWAP", "SUI-USDT-SWAP", "DOGE-USDT-SWAP"]
        }
      ]
    };
    try {
      const res = await fetch("watchlists_tv.json?v=0.5.3", { cache: "no-store" });
      if (!res.ok) throw new Error("HTTP " + res.status);
      const data = await res.json();
      if (data && Array.isArray(data.lists) && data.lists.length) {
        v052.watchlists = data;
      } else {
        v052.watchlists = fallback;
      }
    } catch (_) {
      v052.watchlists = fallback;
    }
    const ids = v052.watchlists.lists.map(l => l.id);
    if (!ids.includes(v052.activeListId)) {
      v052.activeListId = v052.watchlists.defaultListId || ids[0];
    }
    renderWatchlistTabs();
  }

  function getAllWatchlistSymbols() {
    const set = new Set();
    if (!v052.watchlists) return set;
    for (const l of v052.watchlists.lists) {
      for (const raw of (l.symbols || [])) {
        const norm = normalizeTvSymbol(raw, l.market || "SWAP");
        if (norm) set.add(norm);
      }
    }
    return set;
  }

  const TRADFI_FALLBACK_DENY = new Set([
    "NVDA", "TSLA", "MSTR", "CRCL", "QQQ", "TQQQ", "SOXL", "SOXS", "SNDK",
    "SKHYNIX", "SKHY", "SPCX", "ANTHROPIC", "ANTHROP", "KORU", "MU", "GOOGL",
    "AMD", "AAPL", "MSFT", "AMZN", "META", "NFLX", "COIN", "XAU", "XAG", "CL", "SNXX", "O"
  ]);

  async function ensureCryptoSwapSet() {
    if (v052.cryptoSwapIds) return v052.cryptoSwapIds;
    try {
      const res = await fetch(`${OKX_REST}/public/instruments?instType=SWAP`);
      const json = await res.json();
      if (json.code === "0" && Array.isArray(json.data) && json.data.length) {
        const set = new Set();
        for (const d of json.data) {
          if (d.instCategory === "1" && d.instId) set.add(d.instId);
        }
        if (set.size > 50) {
          v052.cryptoSwapIds = set;
          return set;
        }
      }
    } catch (_) {}
    return null;
  }

  async function fetchOkxAllTickers(market) {
    const mkt = market === "SPOT" ? "SPOT" : "SWAP";
    const [res, cryptoSwapSet] = await Promise.all([
      fetch(`${OKX_REST}/market/tickers?instType=${mkt}`),
      mkt === "SWAP" ? ensureCryptoSwapSet() : Promise.resolve(null)
    ]);
    const json = await res.json();
    if (json.code !== "0" || !Array.isArray(json.data)) return [];

    // Prefer USDT over USDC per base currency; pure OKX cryptos only (instCategory === "1" on SWAP)
    const byBase = new Map();
    for (const t of json.data) {
      const instId = t.instId || "";
      const parts = instId.split("-");
      if (mkt === "SWAP" && (parts.length !== 3 || parts[2] !== "SWAP")) continue;
      if (mkt === "SPOT" && parts.length !== 2) continue;
      const base = parts[0];
      const quote = parts[1];
      if (quote !== "USDT" && quote !== "USDC") continue;
      if (STABLE_BASES.has(base)) continue;
      if (mkt === "SWAP") {
        if (cryptoSwapSet) {
          if (!cryptoSwapSet.has(instId)) continue;
        } else if (TRADFI_FALLBACK_DENY.has(base)) {
          continue;
        }
      } else if (TRADFI_FALLBACK_DENY.has(base)) {
        continue;
      }

      const last = Number(t.last);
      const open24h = Number(t.open24h);
      const high24h = Number(t.high24h);
      const low24h = Number(t.low24h);
      if (!Number.isFinite(last) || last <= 0) continue;

      const chg24h = (Number.isFinite(open24h) && open24h > 0) ? ((last - open24h) / open24h) * 100 : 0;
      const volCcy = Number(t.volCcy24h) || 0;
      // OKX SWAP volCcy24h is in base currency; OKX SPOT volCcy24h is in quote (USDT/USDC)
      const volUsd = mkt === "SWAP" ? volCcy * last : volCcy;
      const distHighPct = (Number.isFinite(high24h) && high24h > 0) ? ((last - high24h) / high24h) * 100 : null;
      const distLowPct = (Number.isFinite(low24h) && low24h > 0) ? ((last - low24h) / low24h) * 100 : null;
      const distHB = (distHighPct !== null && distLowPct !== null)
        ? Math.min(Math.abs(distHighPct), Math.abs(distLowPct))
        : null;

      const item = {
        instId,
        base,
        quote,
        market: mkt,
        last,
        open24h,
        high24h,
        low24h,
        chg24h,
        volUsd,
        distHighPct,
        distLowPct,
        distHB
      };

      const existing = byBase.get(base);
      if (!existing || (existing.quote === "USDC" && quote === "USDT")) {
        byBase.set(base, item);
      }
    }

    const list = Array.from(byBase.values()).sort((a, b) => b.volUsd - a.volUsd);
    v052.tickers[mkt] = list;
    v052.tickersUpdatedAt[mkt] = Date.now();
    for (const item of list) v052.tickerMap.set(item.instId, item);
    const btc = byBase.get("BTC");
    if (btc) v052.btcChg24h[mkt] = btc.chg24h;
    return list;
  }

  function analyze1DCache(instId, candles1D) {
    if (!Array.isArray(candles1D) || candles1D.length < 3) return null;
    const lastPx = candles1D[candles1D.length - 1].close;
    const refIdx = Math.max(0, candles1D.length - 8);
    const refPx = candles1D[refIdx].close;
    const ret7d = refPx > 0 ? ((lastPx - refPx) / refPx) * 100 : null;
    const sweep = computeDailySweep(candles1D, lastPx);
    const wick = computeMedianWick(candles1D, lastPx, "1D");
    const entry = { ts: Date.now(), ret7d, sweep, wick };
    v052.candle1DCache.set(instId, entry);
    if (baseFromInst(instId) === "BTC" && Number.isFinite(ret7d)) {
      v052.btcRet7d = ret7d;
    }
    return entry;
  }

  window.__prismIngestActiveAsset = function (instId, candles1D, fr) {
    if (candles1D && candles1D.length) analyze1DCache(instId, candles1D);
    if (fr && fr.fundingRate !== undefined) {
      v052.fundingCache.set(instId, { ts: Date.now(), ratePct: Number(fr.fundingRate) * 100 });
    }
    renderActiveWatch();
    renderWatchlistRows();
  };

  async function enrichWatchlistSymbols(instIds) {
    if (v052.enrichInFlight || !instIds.length) return;
    v052.enrichInFlight = true;
    const now = Date.now();
    const targets = ["BTC-USDT-SWAP", ...instIds].filter((v, i, a) => a.indexOf(v) === i);
    const need1D = targets.filter(id => {
      const c = v052.candle1DCache.get(id);
      return !c || (now - c.ts) > 600000;
    }).slice(0, 18);
    const needFund = targets.filter(id => {
      if (!id.endsWith("-SWAP")) return false;
      const c = v052.fundingCache.get(id);
      return !c || (now - c.ts) > 300000;
    }).slice(0, 18);

    const runPool = async (items, fn, conc) => {
      let idx = 0;
      const workers = Array.from({ length: Math.min(conc, items.length) }, async () => {
        while (idx < items.length) {
          const id = items[idx++];
          try { await fn(id); } catch (_) {}
        }
      });
      await Promise.all(workers);
    };

    try {
      if (instIds.some(isFuturesInst) && (!v052.futuresTickersAt || (Date.now() - v052.futuresTickersAt) > 25000)) {
        try { await fetchOkxFuturesTickers(); renderWatchlistRows(); } catch (_) {}
      }
      if (instIds.some(id => !id.endsWith("-SWAP") && !isFuturesInst(id)) && !(v052.tickers && v052.tickers.SPOT && v052.tickers.SPOT.length)) {
        try { await fetchOkxAllTickers("SPOT"); renderWatchlistRows(); } catch (_) {}
      }
      await runPool(needFund, async (id) => {
        const fr = await fetchOkxFunding(id);
        if (fr && fr.fundingRate !== undefined) {
          v052.fundingCache.set(id, { ts: Date.now(), ratePct: Number(fr.fundingRate) * 100 });
        }
      }, 3);
      renderWatchlistRows();

      await runPool(need1D, async (id) => {
        const res = await fetch(`${OKX_REST}/market/candles?instId=${encodeURIComponent(id)}&bar=1D&limit=12`);
        const json = await res.json();
        if (json.code === "0" && Array.isArray(json.data) && json.data.length >= 3) {
          const candles = json.data.map(r => ({
            time: Math.floor(Number(r[0]) / 1000),
            open: Number(r[1]),
            high: Number(r[2]),
            low: Number(r[3]),
            close: Number(r[4]),
            volume: Number(r[5])
          })).reverse();
          analyze1DCache(id, candles);
        }
      }, 3);
      renderWatchlistRows();
    } finally {
      v052.enrichInFlight = false;
    }
  }

  function renderWatchlistTabs() {
    const wrap = document.getElementById("tvListTabs");
    if (!wrap || !v052.watchlists) return;
    wrap.innerHTML = "";
    for (const l of v052.watchlists.lists) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "wl-list-pill" + (l.id === v052.activeListId ? " active" : "");
      btn.textContent = l.name;
      btn.addEventListener("click", () => {
        v052.activeListId = l.id;
        saveWlPrefs();
        renderWatchlistTabs();
        renderWatchlistRows();
        const syms = getCurrentListSymbols();
        enrichWatchlistSymbols(syms);
      });
      wrap.appendChild(btn);
    }
  }

  function getCurrentListSymbols() {
    if (!v052.watchlists) return [];
    const listObj = v052.watchlists.lists.find(l => l.id === v052.activeListId) || v052.watchlists.lists[0];
    if (!listObj) return [];
    return (listObj.symbols || []).map(s => normalizeTvSymbol(s, listObj.market || "SWAP")).filter(Boolean);
  }

  function openQuickLevelForm(instId) {
    const form = document.getElementById("awQuickForm");
    const symEl = document.getElementById("awQuickSymbol");
    const inp = document.getElementById("awQuickLevel");
    if (!form || !symEl || !inp) return;
    form.dataset.instId = instId;
    symEl.textContent = baseFromInst(instId);
    const existing = getWatchLevels()[instId];
    inp.value = existing && existing.level ? String(existing.level) : "";
    form.classList.remove("hidden");
    inp.focus();
  }

  function renderActiveWatch() {
    const box = document.getElementById("activeWatchList");
    const countEl = document.getElementById("activeWatchCount");
    if (!box) return;
    const flags = getFlags();
    const levels = getWatchLevels();
    const allIds = Array.from(new Set([...Object.keys(flags), ...Object.keys(levels)]));
    if (countEl) countEl.textContent = String(allIds.length);

    if (!allIds.length) {
      box.innerHTML = '<p class="empty-msg">Épingle un drapeau couleur ou saisis un niveau de surveillance pour suivre la distance en % en temps réel.</p>';
      return;
    }

    box.innerHTML = "";
    const colorOrder = { red: 1, orange: 2, green: 3 };
    allIds.sort((a, b) => (colorOrder[flags[a]] || 9) - (colorOrder[flags[b]] || 9) || a.localeCompare(b));

    for (const instId of allIds) {
      const tk = v052.tickerMap.get(instId);
      const px = tk ? tk.last : (state.instId === instId && state.ticker ? Number(state.ticker.last) : null);
      const lvlObj = levels[instId];
      const flag = flags[instId] || null;

      const row = document.createElement("div");
      row.className = "aw-row";
      row.addEventListener("click", () => {
        setMainView("chart");
        loadAssetAndTimeframe(instId, state.tf);
      });

      const left = document.createElement("div");
      left.className = "aw-left";

      const fBtn = document.createElement("button");
      fBtn.type = "button";
      fBtn.className = "flag-btn";
      fBtn.title = "Changer de drapeau";
      fBtn.innerHTML = `<span class="fdot ${flag || "none"}"></span>`;
      fBtn.addEventListener("click", (e) => { e.stopPropagation(); cycleFlag(instId); });

      const sym = document.createElement("span");
      sym.className = "aw-sym";
      sym.textContent = baseFromInst(instId);

      const pxSpan = document.createElement("span");
      pxSpan.className = "aw-px";
      pxSpan.textContent = px ? fmtPx(px) : "—";

      left.append(fBtn, sym, pxSpan);

      const right = document.createElement("div");
      right.className = "aw-right";

      if (lvlObj && Number.isFinite(lvlObj.level)) {
        const lvlPill = document.createElement("button");
        lvlPill.type = "button";
        lvlPill.className = "aw-lvl-pill";
        lvlPill.title = "Modifier le niveau manuel";
        lvlPill.textContent = "Niv " + fmtPx(lvlObj.level);
        lvlPill.addEventListener("click", (e) => { e.stopPropagation(); openQuickLevelForm(instId); });

        const distSpan = document.createElement("span");
        if (px && px > 0) {
          const distPct = ((lvlObj.level - px) / px) * 100;
          distSpan.className = "aw-dist " + (Math.abs(distPct) <= 1 ? "near" : distPct >= 0 ? "up" : "down");
          distSpan.textContent = fmtPctSigned(distPct, 2);
          distSpan.title = "Distance du prix actuel au niveau saisi";
        } else {
          distSpan.className = "aw-dist";
          distSpan.textContent = "—";
        }

        const delBtn = document.createElement("button");
        delBtn.type = "button";
        delBtn.className = "aw-del";
        delBtn.title = "Retirer ce niveau";
        delBtn.textContent = "✕";
        delBtn.addEventListener("click", (e) => { e.stopPropagation(); setWatchLevel(instId, null); });

        right.append(lvlPill, distSpan, delBtn);
      } else {
        const addLvlBtn = document.createElement("button");
        addLvlBtn.type = "button";
        addLvlBtn.className = "btn-mini";
        addLvlBtn.textContent = "+ Niveau";
        addLvlBtn.addEventListener("click", (e) => { e.stopPropagation(); openQuickLevelForm(instId); });
        right.append(addLvlBtn);
      }

      row.append(left, right);
      box.appendChild(row);
    }
  }

  function renderWatchlistRows() {
    const container = document.getElementById("wlRows");
    if (!container) return;
    const symbols = getCurrentListSymbols();
    if (!symbols.length) {
      container.innerHTML = '<p class="empty-msg">Liste vide.</p>';
      return;
    }

    const flags = getFlags();
    const levels = getWatchLevels();
    const q = v052.wlSearch.trim().toUpperCase();

    let rows = symbols.map(instId => {
      const tk = v052.tickerMap.get(instId);
      const isFut = isFuturesInst(instId);
      const isSpot = !instId.endsWith("-SWAP") && !isFut;
      const mkt = isFut ? "FUTURES" : (isSpot ? "SPOT" : "SWAP");
      const base = baseFromInst(instId);
      const chg24h = tk ? tk.chg24h : null;
      const btcChg = v052.btcChg24h[mkt];
      const rs24 = (base !== "BTC" && Number.isFinite(chg24h) && Number.isFinite(btcChg)) ? (chg24h - btcChg) : null;
      const c1d = v052.candle1DCache.get(instId);
      const rs7d = (base !== "BTC" && c1d && Number.isFinite(c1d.ret7d) && Number.isFinite(v052.btcRet7d))
        ? (c1d.ret7d - v052.btcRet7d)
        : null;
      const fundObj = v052.fundingCache.get(instId);
      const fundingPct = fundObj ? fundObj.ratePct : null;

      return {
        instId,
        base,
        mkt,
        flag: flags[instId] || null,
        hasLevel: Boolean(levels[instId]),
        last: tk ? tk.last : null,
        chg24h,
        volUsd: tk ? tk.volUsd : null,
        distHighPct: tk ? tk.distHighPct : null,
        distLowPct: tk ? tk.distLowPct : null,
        distHB: tk ? tk.distHB : null,
        fundingPct,
        rs24,
        rs7d,
        sweep: c1d ? c1d.sweep : null,
        wick: c1d ? c1d.wick : null
      };
    });

    if (q) rows = rows.filter(r => r.base.includes(q) || r.instId.includes(q));
    if (v052.wlFlagFilter !== "all") rows = rows.filter(r => r.flag === v052.wlFlagFilter);

    const dir = v052.wlSortDir === "asc" ? 1 : -1;
    const key = v052.wlSortKey;
    rows.sort((a, b) => {
      const av = key === "funding" ? a.fundingPct : a[key];
      const bv = key === "funding" ? b.fundingPct : b[key];
      const aOk = Number.isFinite(av);
      const bOk = Number.isFinite(bv);
      if (!aOk && !bOk) return a.base.localeCompare(b.base);
      if (!aOk) return 1;
      if (!bOk) return -1;
      return (av - bv) * dir;
    });

    if (!rows.length) {
      container.innerHTML = '<p class="empty-msg">Aucun actif ne correspond au filtre.</p>';
      return;
    }

    container.innerHTML = "";
    for (const r of rows) {
      const el = document.createElement("div");
      el.className = "wl-row" + (r.instId === state.instId ? " active-asset" : "");
      el.addEventListener("click", () => {
        setMainView("chart");
        loadAssetAndTimeframe(r.instId, state.tf);
      });

      const top = document.createElement("div");
      top.className = "wl-row-top";

      const idDiv = document.createElement("div");
      idDiv.className = "wl-row-id";

      const fBtn = document.createElement("button");
      fBtn.type = "button";
      fBtn.className = "flag-btn";
      fBtn.title = "Drapeau couleur (clic pour changer)";
      fBtn.innerHTML = `<span class="fdot ${r.flag || "none"}"></span>`;
      fBtn.addEventListener("click", (e) => { e.stopPropagation(); cycleFlag(r.instId); });

      const symSpan = document.createElement("span");
      symSpan.className = "wl-sym";
      symSpan.textContent = r.mkt === "FUTURES" ? futuresTvLabel(r.instId) : r.base;

      const mktSpan = document.createElement("span");
      mktSpan.className = "wl-mkt";
      mktSpan.textContent = r.mkt === "SWAP" ? "Perp" : (r.mkt === "FUTURES" ? "Fut" : "Spot");

      const tgtBtn = document.createElement("button");
      tgtBtn.type = "button";
      tgtBtn.className = "wl-target-btn" + (r.hasLevel ? " has-lvl" : "");
      tgtBtn.title = "Définir un niveau de surveillance active";
      tgtBtn.textContent = "🎯";
      tgtBtn.addEventListener("click", (e) => { e.stopPropagation(); openQuickLevelForm(r.instId); });

      idDiv.append(fBtn, symSpan, mktSpan, tgtBtn);

      const pxDiv = document.createElement("div");
      pxDiv.className = "wl-row-px";
      const pxS = document.createElement("span");
      pxS.className = "wl-price";
      pxS.textContent = r.last ? fmtPx(r.last) : "—";
      const chgS = document.createElement("span");
      chgS.className = "wl-chg " + (Number.isFinite(r.chg24h) ? (r.chg24h >= 0 ? "up" : "down") : "");
      chgS.textContent = fmtPctSigned(r.chg24h, 2);
      pxDiv.append(pxS, chgS);

      top.append(idDiv, pxDiv);

      const meta = document.createElement("div");
      meta.className = "wl-row-meta";

      const badges = document.createElement("div");
      badges.className = "wl-badges";

      if (r.base !== "BTC" && Number.isFinite(r.rs24)) {
        const rsB = document.createElement("span");
        rsB.className = "wl-rs-badge " + (r.rs24 >= 0 ? "up" : "down");
        const rs7Txt = Number.isFinite(r.rs7d) ? ` · 7j ${fmtPctSigned(r.rs7d, 1)}` : "";
        rsB.textContent = `vs BTC ${fmtPctSigned(r.rs24, 1)}${rs7Txt}`;
        rsB.title = "Force relative face au Bitcoin (24h et 7j)";
        badges.appendChild(rsB);
      }

      if (Number.isFinite(r.fundingPct) && Math.abs(r.fundingPct) >= 0.03) {
        const fb = document.createElement("span");
        fb.className = "wl-ctx-badge fund";
        fb.textContent = (r.fundingPct >= 0 ? "F+ " : "F- ") + fmtPctSigned(r.fundingPct, 3);
        fb.title = "Funding extrême (|funding| ≥ 0,03 %)";
        badges.appendChild(fb);
      }

      if (r.sweep) {
        const sb = document.createElement("span");
        sb.className = "wl-ctx-badge " + (r.sweep.type === "bull" ? "sweep-bull" : "sweep-bear");
        sb.textContent = r.sweep.type === "bull" ? "Sweep 1D ▲" : "Sweep 1D ▼";
        sb.title = "Prise de stop journalière détectée sur les 5 dernières bougies 1D";
        badges.appendChild(sb);
      }

      if (r.wick) {
        const wb = document.createElement("span");
        wb.className = "wl-ctx-badge wick";
        wb.textContent = r.wick.side === "lower" ? "Mèche 1D ▼" : "Mèche 1D ▲";
        wb.title = `Mèche médiane 1D (${r.wick.wickPct} %) · milieu ${fmtPx(r.wick.mid)}`;
        badges.appendChild(wb);
      }

      const stats = document.createElement("div");
      stats.className = "wl-row-stats";
      const statParts = [];
      if (Number.isFinite(r.volUsd)) statParts.push("V " + fmtCompactUsd(r.volUsd));
      if (Number.isFinite(r.fundingPct)) statParts.push("F " + fmtPctSigned(r.fundingPct, 3));
      if (Number.isFinite(r.distHighPct) && Number.isFinite(r.distLowPct)) {
        const nearerHigh = Math.abs(r.distHighPct) <= Math.abs(r.distLowPct);
        statParts.push(nearerHigh ? ("H " + fmtPctSigned(r.distHighPct, 1)) : ("B " + fmtPctSigned(r.distLowPct, 1)));
      }
      stats.textContent = statParts.join(" · ");

      meta.append(badges, stats);
      el.append(top, meta);
      container.appendChild(el);
    }
  }

  // =========================================================================
  // BULLES OKX ENGINE (Crypto Bubbles style: Dark Glass + Neon Rim + Logos + Multi-UT)
  // =========================================================================
  // Logos OKX verifies (HTTP 200) le 19/12/2026 : aucun appel vers une icone absente
  const OKX_ICON_OK = new Set("0G 1INCH 2Z A AAOI AAPL AAVE ACH ACT ACU ADA ADBE AEHR AERO AEVO AGLD AIXBT ALAB ALGO ALLO AMAT AMD AMZN ANIME ANTHROPIC APE API3 APLD APP APR APT AR ARB ARG ARKM ARM ARX ASML ASP ASTER ASTR ASTS AT ATH ATOM AUCTION AUDM AVAX AVGO AVNT AXS AXTI AZTEC BABY BABYDOGE BANANA BAND BARD BASED BAT BB BCH BE BEAT BERA BETH BICO BIGTIME BILL BIO BLEND BLUR BMNR BNB BNT BOME BONK BOT BRETT BREV BRKB BRL1 BSB BSP BTC BX BZ CAP CARDS CAT CATI CBRS CC CELO CELR CETUS CFG CFX CGNX CHIP CHZ CIEN CITY CL COAI COHR COIN COMP CORE COST CRCL CRDO CRM CRO CRV CRWD CRWV CSCO CSPR CTC CVC CVX CXMT DASH DEGEN DELL DGB DKNG DNA DOGE DOGS DOOD DOS DOT DRAM DYDX EDEN EDGE EGLD EIGEN ENA ENJ ENS ENSO ESP ETC ETH ETHFI ETHW EURC EWJ EWT EWY EWZ F FARTCOIN FET FIL FLNC FLOKI FLOW FLR FLUID FLY FOGO FWDI G GALA GALFT GAS GEV GIGGLE GLM GLW GME GMT GMX GOAT GOOGL GPS GRASS GRT GRVT H HBAR HIMS HMSTR HOME HOOD HPE HUMA HYPE HYUNDAI IBM ICP ID ILV IMX INFQ INIT INJ INTC INTW IOST IOTA IREN IRYS ISRG IWM JCT JELLYJELLY JITOSOL JNJ JOE JP225 JTO JUP KAIA KAITO KAT KGEN KIOXIA KITE KLAC KMNO KNC KO KORU KR200 KSM LA LAB LAT LAYER LDO LEO LIGHT LINEA LINK LIT LITE LLY LPT LQTY LRC LRCX LSK LTC LUNA LUNR LYTE MAGIC MANA MASK ME MEGA MEME MENGO MERL MET META METIS MEW MINA MINIMAX MMT MON MOODENG MOONSHOT MORPHO MOVE MRVL MSFT MSTR MU MUBARAK MUU MVLL NBIS NEAR NEIRO NEO NES NET NFLX NFT NG NIGHT NMR NOK NOT NOW NVDA O OFC OKB OKSOL OKTA OL OMI ON ONDO ONDS ONE ONT OP OPENAI OPG OPN ORBS ORCL ORDER ORDI OSCR OUST PANW PARTI PAXG PENDLE PENG PENGU PEOPLE PEPE PHA PI PIEVERSE PIPPIN PIXEL PLTR PLUME PNUT POET POL POPCAT POPMART POR PROMPT PROS PROVE PUMP PYTH PYUSD QCOM QNT QQQ QTUM RAM RAVE RAY RDDT RDW RE RECALL RENDER RESOLV RIOT RIVER RIVN RKLB RLS RLUSD ROBO ROK RON RPL RSR S SAFE SAHARA SAMSUNG SAND SAPIEN SATS SCR SEI SENT SHAZ SHELL SHIB SHLD SHOP SIGN SIMO SKDD SKHY SKHYNIX SKL SKUU SKY SLP SMCI SMH SNDK SNOW SNT SNX SNXX SOFTBANK SOL SONIC SONY SOON SOPH SOXL SOXS SPACE SPCX SPK SPURS SPX SPY SQQQ SSV STABLE STETH STRC STRK STX SUI SUSHI SWFTC SYRUP T TAO TER THETA TIA TMF TNSR TOSHI TQQQ TRA TRB TRIA TRUMP TRUST TRUTH TRX TSEM TSLA TSM TTMI TTWO TURBO TWLO UB UMA UNH UNI UNITREE UP URNM USAR USAT USD1 USDC USDG USDS USDT USELESS USO UVXY VANA VELO VINE VIRTUAL VRT VVV W WAL WAXP WCT WDC WEN WET WIF WIN WLD WLFI WOO XAAOI XAAPL XADBE XAG XALAB XAMAT XAMD XAMZN XAPLD XAPP XARM XASML XASTS XAU XAUT XAVGO XBE XBI XBMNR XBOT XBSP XBX XCBRS XCH XCIEN XCOHR XCOIN XCRCL XCRM XCRWD XCRWV XCSCO XCU XDELL XDKNG XEWY XGEV XGLW XGME XGOOGL XHIMS XHOOD XHPE XIAOMI XIBM XINTC XIREN XISRG XIWM XJNJ XKLAC XKO XLE XLITE XLLY XLM XLRCX XMETA XMRVL XMSFT XMSTR XMU XNBIS XNFLX XNOW XNVDA XOKTA XON XONDS XORCL XPD XPL XPLTR XPOPMART XPT XQCOM XQQQ XRDDT XRIVN XRKLB XROK XRP XSHAZ XSKHY XSMCI XSMH XSNDK XSNOW XSOXL XSPCX XSPY XSTRC XTER XTQQQ XTSLA XTSM XTTWO XTWLO XTZ XUNH XUSAR XVRT XWDC XWEN XXIAOMI XXLE XZM YB YFI YGG ZAMA ZBCN ZBT ZEC ZEN ZENT ZETA ZHIPU ZIL ZK ZKP ZM ZORA ZRO ZRX".split(" "));

  function getCryptoIconUrl(base) {
    return `https://static.okx.com/cdn/oksupport/asset/currency/icon/${String(base || "").toLowerCase()}.png`;
  }

  function scheduleIconRedraw() {
    if (v052.iconRedrawScheduled || v052.view !== "bubbles" || v052.bubbles.mode !== "bubbles") return;
    v052.iconRedrawScheduled = true;
    requestAnimationFrame(() => {
      v052.iconRedrawScheduled = false;
      if (v052.view === "bubbles" && v052.bubbles.mode === "bubbles") drawBubblesFrame();
    });
  }

  function getCachedCryptoIcon(base) {
    const key = String(base || "").toUpperCase();
    let entry = v052.iconCache.get(key);
    if (entry) return entry;
    if (!OKX_ICON_OK.has(key)) {
      entry = { img: null, status: "err" };
      v052.iconCache.set(key, entry);
      return entry;
    }
    const img = new Image();
    img.crossOrigin = "anonymous";
    entry = { img, status: "loading" };
    v052.iconCache.set(key, entry);
    img.onload = () => { entry.status = "ok"; scheduleIconRedraw(); };
    img.onerror = () => { entry.status = "err"; };
    img.src = getCryptoIconUrl(key);
    return entry;
  }

  function getBubbleChg(item) {
    const tf = v052.bubbles.tf;
    if (tf === "1D") return item.chg24h;
    const cached = v052.tfChgCache.get(tf + ":" + item.instId);
    if (cached && Number.isFinite(cached.chg)) return cached.chg;
    return item.chg24h;
  }

  function showBubbleToast(msg) {
    const el = document.getElementById("bubblesToast");
    if (!el) return;
    el.textContent = msg;
    el.classList.remove("hidden");
    if (v052.bubbles.toastTimer) clearTimeout(v052.bubbles.toastTimer);
    v052.bubbles.toastTimer = setTimeout(() => el.classList.add("hidden"), 1700);
  }

  function getBtcBubbleChg() {
    const mkt = v052.bubbles.market;
    const btcInst = mkt === "SPOT" ? "BTC-USDT" : "BTC-USDT-SWAP";
    const btcItem = v052.tickerMap.get(btcInst);
    if (btcItem) return getBubbleChg(btcItem);
    return v052.btcChg24h[mkt] || 0;
  }

  function getBubbleMetric(item) {
    const mode = v052.bubbles.sizeBy;
    const rawChg = getBubbleChg(item);
    if (mode === "vsbtc") {
      const btcChg = getBtcBubbleChg();
      const rel = item.base === "BTC" ? 0 : (rawChg - btcChg);
      return { value: rel, rawChg, kind: "vsbtc", ready: true };
    }
    if (mode === "picvol") {
      const c = v052.volRatioCache.get(item.instId);
      const ok = c && Number.isFinite(c.ratio);
      return { value: ok ? c.ratio : 0, rawChg: item.chg24h, kind: "picvol", ready: ok };
    }
    if (mode === "funding") {
      const f = v052.fundingCache.get(item.instId);
      const val = f && Number.isFinite(f.ratePct) ? f.ratePct : null;
      return { value: val ?? 0, rawChg, kind: "funding", ready: val !== null };
    }
    return { value: rawChg, rawChg, kind: mode, ready: true };
  }

  async function loadVolRatioForItems(items) {
    if (!items.length) return;
    const token = ++v052.volRatioToken;
    const now = Date.now();
    const needed = items.slice(0, 100).filter(it => {
      const c = v052.volRatioCache.get(it.instId);
      return !c || (now - c.ts) > 600000;
    });
    if (!needed.length) return;
    let idx = 0, done = 0;
    const workers = Array.from({ length: Math.min(5, needed.length) }, async () => {
      while (idx < needed.length) {
        if (v052.volRatioToken !== token || v052.view !== "bubbles") return;
        const it = needed[idx++];
        try {
          const res = await fetch(`${OKX_REST}/market/candles?instId=${encodeURIComponent(it.instId)}&bar=1D&limit=8`);
          const json = await res.json();
          if (json.code === "0" && Array.isArray(json.data) && json.data.length >= 4) {
            const prev = json.data.slice(1, 8).map(r => Number(r[7])).filter(v => Number.isFinite(v) && v > 0);
            const avg = prev.length ? prev.reduce((s, v) => s + v, 0) / prev.length : 0;
            const ratio = avg > 0 && it.volUsd > 0 ? it.volUsd / avg : null;
            v052.volRatioCache.set(it.instId, { ts: Date.now(), ratio, avg7: avg });
          }
        } catch (_) {}
        done++;
        if (done % 12 === 0 && v052.volRatioToken === token && v052.view === "bubbles") renderBubblesOrTable();
      }
    });
    await Promise.all(workers);
    if (v052.volRatioToken === token && v052.view === "bubbles") renderBubblesOrTable();
  }

  async function loadFundingForBubbleItems(items) {
    if (v052.bubbles.market !== "SWAP" || !items.length) return;
    const token = ++v052.bubbles.fundingLoadToken;
    const now = Date.now();
    const slice = items.slice(0, 100);
    const needed = slice.filter(it => {
      if (!it.instId.endsWith("-SWAP")) return false;
      const c = v052.fundingCache.get(it.instId);
      return !c || (now - c.ts) > 300000;
    });
    if (!needed.length) return;

    let idx = 0;
    let done = 0;
    const workers = Array.from({ length: Math.min(5, needed.length) }, async () => {
      while (idx < needed.length) {
        if (v052.bubbles.fundingLoadToken !== token || v052.view !== "bubbles") return;
        const it = needed[idx++];
        try {
          const fr = await fetchOkxFunding(it.instId);
          if (fr && fr.fundingRate !== undefined) {
            v052.fundingCache.set(it.instId, { ts: Date.now(), ratePct: Number(fr.fundingRate) * 100 });
          }
        } catch (_) {}
        done++;
        if (done % 12 === 0 && v052.bubbles.fundingLoadToken === token && v052.view === "bubbles") {
          renderBubblesOrTable();
        }
      }
    });
    await Promise.all(workers);
    if (v052.bubbles.fundingLoadToken === token && v052.view === "bubbles") {
      renderBubblesOrTable();
    }
  }

  async function loadMultiTfChangesForItems(items, tf) {
    if (tf === "1D" || !items.length) return;
    const token = ++v052.tfLoadToken;
    const ttl = (tf === "1W" || tf === "1M") ? 300000 : 60000;
    const now = Date.now();
    // Cap at 100 items on non-1D TFs to remain polite to OKX public rate limits
    const slice = items.slice(0, 100);
    const needed = slice.filter(it => {
      const c = v052.tfChgCache.get(tf + ":" + it.instId);
      return !c || (now - c.ts) > ttl;
    });
    if (!needed.length) return;

    let idx = 0;
    let completed = 0;
    const workers = Array.from({ length: Math.min(5, needed.length) }, async () => {
      while (idx < needed.length) {
        if (v052.tfLoadToken !== token || v052.view !== "bubbles") return;
        const it = needed[idx++];
        try {
          const res = await fetch(`${OKX_REST}/market/candles?instId=${encodeURIComponent(it.instId)}&bar=${encodeURIComponent(tf)}&limit=2`);
          const json = await res.json();
          if (json.code === "0" && Array.isArray(json.data) && json.data.length) {
            const c0 = json.data[0];
            const openPx = Number(c0[1]);
            const closePx = Number(c0[4]);
            if (Number.isFinite(openPx) && openPx > 0 && Number.isFinite(closePx)) {
              const chg = ((closePx - openPx) / openPx) * 100;
              v052.tfChgCache.set(tf + ":" + it.instId, { ts: Date.now(), chg });
            }
          }
        } catch (_) {}
        completed++;
        if (completed % 12 === 0 && v052.tfLoadToken === token && v052.view === "bubbles") {
          renderBubblesOrTable();
        }
      }
    });
    await Promise.all(workers);
    if (v052.tfLoadToken === token && v052.view === "bubbles") {
      renderBubblesOrTable();
    }
  }

  function getFilteredBubbleItems() {
    const b = v052.bubbles;
    let all = v052.tickers[b.market] || [];
    if (b.liquidOnly) all = all.filter(it => it.volUsd >= 10000000);
    let items = all;

    if (b.scope === "top50") {
      items = all.slice(0, 50);
    } else if (b.scope === "top100") {
      items = all.slice(0, 100);
    } else if (b.scope === "lists") {
      const wlBases = new Set(Array.from(getAllWatchlistSymbols()).map(baseFromInst));
      items = all.filter(it => wlBases.has(it.base));
    } else if (b.scope === "flags") {
      const flags = getFlags();
      const flaggedBases = new Set(Object.keys(flags).map(baseFromInst));
      items = all.filter(it => Boolean(flags[it.instId]) || flaggedBases.has(it.base));
    }

    const q = b.search.trim().toUpperCase();
    if (q) {
      items = items.filter(it => it.base.includes(q) || it.instId.includes(q));
    }
    return items;
  }

  function renderBubblesOrTable() {
    const canvas = document.getElementById("bubblesCanvas");
    const tableWrap = document.getElementById("bubblesTableWrap");
    const modeBtn = document.getElementById("bubblesModeBtn");
    const isTable = v052.bubbles.mode === "table";
    if (canvas) canvas.classList.toggle("hidden", isTable);
    if (tableWrap) tableWrap.classList.toggle("hidden", !isTable);
    if (modeBtn) modeBtn.textContent = isTable ? "🫧 Bulles" : "☰ Liste";

    if (isTable) {
      if (v052.bubbles.rafId) {
        cancelAnimationFrame(v052.bubbles.rafId);
        v052.bubbles.rafId = null;
      }
      renderBubblesTable();
    } else {
      rebuildBubbles();
    }
  }

  function renderBubblesTable() {
    const tbody = document.getElementById("bubblesTableBody");
    const emptyEl = document.getElementById("bubblesEmpty");
    const statsEl = document.getElementById("bubblesStats");
    const tfLbl = document.getElementById("bubblesTableTfLbl");
    if (!tbody) return;

    const items = getFilteredBubbleItems().map(it => { const vr = v052.volRatioCache.get(it.instId); return { ...it, chg: getBubbleChg(it), volRatio: vr && Number.isFinite(vr.ratio) ? vr.ratio : null }; });
    const upCount = items.filter(x => x.chg >= 0).length;
    const upPct = items.length ? Math.round((upCount / items.length) * 100) : 0;
    if (tfLbl) tfLbl.textContent = v052.bubbles.tf;
    if (statsEl) statsEl.textContent = `${items.length} cryptos · ${upPct}% vert · ${v052.bubbles.tf}`;

    if (!items.length) {
      tbody.innerHTML = "";
      if (emptyEl) emptyEl.classList.remove("hidden");
      return;
    }
    if (emptyEl) emptyEl.classList.add("hidden");

    const k = v052.bubbles.tableSortKey;
    const dir = v052.bubbles.tableSortDir === "asc" ? 1 : -1;
    items.sort((a, b) => ((a[k] ?? 0) - (b[k] ?? 0)) * dir);

    const flags = getFlags();
    tbody.innerHTML = "";
    items.forEach((it, idx) => {
      const tr = document.createElement("tr");
      tr.addEventListener("click", () => {
        setMainView("chart");
        loadAssetAndTimeframe(it.instId, state.tf);
      });

      const tdRank = document.createElement("td");
      tdRank.textContent = String(idx + 1);

      const tdSym = document.createElement("td");
      const symCell = document.createElement("div");
      symCell.className = "bt-sym-cell";

      const flag = flags[it.instId] || null;
      const fBtn = document.createElement("button");
      fBtn.type = "button";
      fBtn.className = "flag-btn";
      fBtn.innerHTML = `<span class="fdot ${flag || "none"}"></span>`;
      fBtn.addEventListener("click", (e) => { e.stopPropagation(); cycleFlag(it.instId); renderBubblesTable(); });

      const iconImg = document.createElement("img");
      iconImg.className = "bt-icon";
      iconImg.alt = it.base;
      iconImg.loading = "lazy";
      iconImg.src = getCryptoIconUrl(it.base);
      iconImg.onerror = () => { iconImg.style.display = "none"; };

      const nameSpan = document.createElement("span");
      nameSpan.textContent = it.base;
      const mktTag = document.createElement("span");
      mktTag.className = "wl-mkt";
      mktTag.textContent = it.market === "SWAP" ? "Perp" : "Spot";

      symCell.append(fBtn, iconImg, nameSpan, mktTag);
      tdSym.appendChild(symCell);

      const tdPx = document.createElement("td");
      tdPx.className = "num";
      tdPx.textContent = fmtPx(it.last);

      const tdChg = document.createElement("td");
      tdChg.className = "num " + (it.chg >= 0 ? "bt-chg-up" : "bt-chg-down");
      tdChg.textContent = fmtPctSigned(it.chg, 2);

      const tdVol = document.createElement("td");
      tdVol.className = "num";
      tdVol.textContent = fmtCompactUsd(it.volUsd);

      const tdAct = document.createElement("td");
      const openBtn = document.createElement("button");
      openBtn.type = "button";
      openBtn.className = "btn-mini";
      openBtn.textContent = "Graphique →";
      tdAct.appendChild(openBtn);

      const tdVr = document.createElement("td");
      tdVr.className = "num";
      tdVr.textContent = Number.isFinite(it.volRatio) ? "×" + it.volRatio.toFixed(2).replace(".", ",") : "—";
      const tdDh = document.createElement("td");
      tdDh.className = "num";
      tdDh.textContent = fmtPctSigned(it.distHighPct, 2);
      tr.append(tdRank, tdSym, tdPx, tdChg, tdVol, tdVr, tdDh, tdAct);
      tbody.appendChild(tr);
    });
  }

  function rebuildBubbles() {
    const canvas = document.getElementById("bubblesCanvas");
    const stage = document.getElementById("bubblesStage");
    const emptyEl = document.getElementById("bubblesEmpty");
    const statsEl = document.getElementById("bubblesStats");
    if (!canvas || !stage) return;

    const rect = stage.getBoundingClientRect();
    const W = Math.max(300, rect.width);
    const H = Math.max(240, rect.height);
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.round(W * dpr);
    canvas.height = Math.round(H * dpr);

    const rawItems = getFilteredBubbleItems();
    const items = rawItems.map(it => {
      const m = getBubbleMetric(it);
      return { ...it, chg: m.rawChg, metricVal: m.value, metricKind: m.kind, metricReady: m.ready };
    });
    const mode = v052.bubbles.sizeBy;
    const upCount = mode === "picvol"
      ? items.filter(x => x.metricReady && x.metricVal >= 2).length
      : mode === "funding"
      ? items.filter(x => x.metricVal < 0).length
      : items.filter(x => x.metricVal >= 0).length;
    const upPct = items.length ? Math.round((upCount / items.length) * 100) : 0;
    const modeLbl = mode === "picvol" ? "Pic vol vs moy. 7j · constat objectif" : mode === "vsbtc" ? `vs BTC · ${v052.bubbles.tf}`
      : mode === "funding" ? "Funding"
      : mode === "vol" ? `Vol · ${v052.bubbles.tf}`
      : v052.bubbles.tf;
    const liqLbl = v052.bubbles.liquidOnly ? " · >10M$" : "";
    if (statsEl) {
      statsEl.textContent = `${items.length} cryptos · ${upPct}% ${mode === "funding" ? "nég" : mode === "picvol" ? "≥×2" : "vert"} · ${modeLbl}${liqLbl}`;
    }

    if (!items.length) {
      v052.bubbles.nodes = [];
      if (emptyEl) emptyEl.classList.remove("hidden");
      const ctx = canvas.getContext("2d");
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, W, H);
      return;
    }
    if (emptyEl) emptyEl.classList.add("hidden");

    // Compute bubble radii to fill the full rectangular viewport densely (Crypto Bubbles style)
    const sizeBy = v052.bubbles.sizeBy;
    const scores = items.map(it => {
      if (sizeBy === "vol") return Math.pow(Math.max(it.volUsd, 1), 0.34);
      if (sizeBy === "picvol") return it.metricReady ? Math.pow(Math.min(it.metricVal, 8) + 0.3, 0.9) : 0.5;
      if (sizeBy === "funding") return Math.pow(Math.min(Math.abs(it.metricVal), 0.12) * 100 + 0.4, 0.78);
      return Math.pow(Math.min(Math.abs(it.metricVal), 45) + 1.0, 0.72);
    });
    const minS = Math.min(...scores);
    const maxS = Math.max(...scores, minS + 0.001);

    const n = items.length;
    const areaBudget = W * H * (n > 220 ? 0.56 : n > 110 ? 0.62 : 0.66);
    const rawRadii = scores.map(s => {
      const norm = (s - minS) / (maxS - minS);
      return 15 + norm * 42;
    });
    const rawArea = rawRadii.reduce((acc, r) => acc + Math.PI * r * r, 0);
    const scale = Math.sqrt(areaBudget / Math.max(rawArea, 1));
    const minR = n > 250 ? 11 : n > 120 ? 16 : 19;
    const maxR = n > 250 ? 44 : n > 120 ? 54 : 66;

    const flags = getFlags();

    // Deterministic spread across a rectangular grid matching viewport aspect ratio (edge-to-edge)
    const cols = n === 1 ? 1 : Math.max(1, Math.min(n, Math.ceil(Math.sqrt(n * (W / H)))));
    const rows = Math.max(1, Math.ceil(n / cols));
    const cellW = W / cols;
    const cellH = H / rows;

    // Interleave large and smaller bubbles across cells so big bubbles don't clump in one spot
    const sorted = items.map((it, idx) => ({
      item: it,
      r: Math.max(minR, Math.min(maxR, rawRadii[idx] * scale))
    })).sort((a, b) => b.r - a.r);

    const slotOrder = Array.from({ length: n }, (_, i) => i);
    // Deterministic hash permutation so layout is stable across refreshes & well-distributed
    slotOrder.sort((a, b) => ((a * 2654435761) >>> 0) - ((b * 2654435761) >>> 0));

    const nodes = sorted.map((entry, i) => {
      const slot = slotOrder[i];
      const col = slot % cols;
      const row = Math.floor(slot / cols);
      const jitterX = n <= 2 ? 0 : (((i * 73) % 100) / 100 - 0.5) * cellW * 0.35;
      const jitterY = n <= 2 ? 0 : (((i * 137) % 100) / 100 - 0.5) * cellH * 0.35;
      const x = Math.max(entry.r + 3, Math.min(W - entry.r - 3, (col + 0.5) * cellW + jitterX));
      const y = Math.max(entry.r + 3, Math.min(H - entry.r - 3, (row + 0.5) * cellH + jitterY));
      if (entry.r >= 19) getCachedCryptoIcon(entry.item.base);
      return {
        ...entry.item,
        r: entry.r,
        flag: flags[entry.item.instId] || flags[entry.item.base] || null,
        x,
        y,
        vx: 0,
        vy: 0
      };
    });

    // Strict zero-overlap edge-to-edge relaxation
    runBubblePhysicsStep(nodes, W, H, 55, true);
    v052.bubbles.nodes = nodes;
    v052.bubbles.simFrames = 36;
    startBubbleLoop();
  }

  function runBubblePhysicsStep(nodes, W, H, iterations, relaxOnly) {
    const pad = 2.5;
    const n = nodes.length;
    for (let it = 0; it < iterations; it++) {
      if (!relaxOnly) {
        // Very light damping only (no circular center collapse, keeps full-screen edge-to-edge spread)
        for (let i = 0; i < n; i++) {
          const a = nodes[i];
          a.vx *= 0.82;
          a.vy *= 0.82;
          a.x += a.vx;
          a.y += a.vy;
        }
      }
      for (let i = 0; i < n; i++) {
        const a = nodes[i];
        for (let j = i + 1; j < n; j++) {
          const b = nodes[j];
          const dx = b.x - a.x;
          const dy = b.y - a.y;
          const minDist = a.r + b.r + pad;
          const d2 = dx * dx + dy * dy;
          if (d2 < minDist * minDist) {
            const d = Math.sqrt(d2) || 0.01;
            const overlap = (minDist - d) * 0.52;
            const nx = dx / d;
            const ny = dy / d;
            a.x -= nx * overlap;
            a.y -= ny * overlap;
            b.x += nx * overlap;
            b.y += ny * overlap;
          }
        }
      }
      for (let i = 0; i < n; i++) {
        const a = nodes[i];
        const m = a.r + 3;
        if (a.x < m) a.x = m;
        else if (a.x > W - m) a.x = W - m;
        if (a.y < m) a.y = m;
        else if (a.y > H - m) a.y = H - m;
      }
    }
  }

  function drawBubblesFrame() {
    const canvas = document.getElementById("bubblesCanvas");
    const stage = document.getElementById("bubblesStage");
    if (!canvas || !stage) return;
    const rect = stage.getBoundingClientRect();
    const W = Math.max(300, rect.width);
    const H = Math.max(240, rect.height);
    const dpr = Math.min(window.devicePixelRatio || 1, 2);

    const ctx = canvas.getContext("2d");
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, W, H);

    const nodes = v052.bubbles.nodes;
    const hovered = v052.bubbles.hovered;
    const isLight = state.theme === "light";

    for (let i = 0; i < nodes.length; i++) {
      const b = nodes[i];
      const isFunding = b.metricKind === "funding";
      const isPicVol = b.metricKind === "picvol";
      const val = Number.isFinite(b.metricVal) ? b.metricVal : b.chg;
      const absV = Math.abs(val);
      const isNeutral = isPicVol ? !b.metricReady : isFunding ? (!b.metricReady || absV < 0.0025) : (absV < 0.05);
      // In Funding mode: negative funding (shorts pay longs) -> cyan/green; positive funding (longs pay shorts) -> amber/red
      const isGreenTone = isPicVol ? (b.chg >= 0) : isFunding ? (val < 0) : (val >= 0);
      const intensity = isPicVol
        ? Math.min(1, 0.25 + (val >= 2 ? 0.5 : 0) + Math.min(val, 5) / 10)
        : isFunding
        ? Math.min(1, 0.32 + absV / 0.05)
        : Math.min(1, 0.30 + absV / 16);

      // Dark-glass interior with luminous neon inner rim (Crypto Bubbles signature look)
      const grad = ctx.createRadialGradient(b.x, b.y, b.r * 0.15, b.x, b.y, b.r);
      if (isNeutral) {
        grad.addColorStop(0, isLight ? "rgba(71,85,105,0.85)" : "rgba(18, 24, 32, 0.92)");
        grad.addColorStop(0.75, isLight ? "rgba(100,116,139,0.75)" : "rgba(38, 48, 62, 0.85)");
        grad.addColorStop(1, "rgba(148, 163, 184, 0.55)");
      } else if (isGreenTone) {
        grad.addColorStop(0, isLight ? "rgba(15, 36, 22, 0.88)" : "rgba(6, 16, 10, 0.93)");
        grad.addColorStop(0.62, isFunding
          ? `rgba(10, 52, 48, ${(0.75 + intensity * 0.18).toFixed(2)})`
          : `rgba(12, 54, 24, ${(0.75 + intensity * 0.18).toFixed(2)})`);
        grad.addColorStop(0.88, isFunding
          ? `rgba(45, 212, 191, ${(0.36 + intensity * 0.30).toFixed(2)})`
          : `rgba(34, 197, 94, ${(0.36 + intensity * 0.30).toFixed(2)})`);
        grad.addColorStop(1, isFunding
          ? `rgba(45, 245, 210, ${(0.55 + intensity * 0.32).toFixed(2)})`
          : `rgba(74, 255, 80, ${(0.55 + intensity * 0.32).toFixed(2)})`);
      } else {
        const highAmber = isFunding && absV < 0.03;
        grad.addColorStop(0, isLight ? "rgba(40, 14, 18, 0.88)" : (highAmber ? "rgba(24, 14, 6, 0.93)" : "rgba(18, 6, 10, 0.93)"));
        grad.addColorStop(0.62, highAmber
          ? `rgba(72, 40, 10, ${(0.75 + intensity * 0.18).toFixed(2)})`
          : `rgba(64, 14, 22, ${(0.75 + intensity * 0.18).toFixed(2)})`);
        grad.addColorStop(0.88, highAmber
          ? `rgba(245, 158, 11, ${(0.38 + intensity * 0.28).toFixed(2)})`
          : `rgba(239, 68, 68, ${(0.36 + intensity * 0.30).toFixed(2)})`);
        grad.addColorStop(1, highAmber
          ? `rgba(251, 191, 36, ${(0.58 + intensity * 0.28).toFixed(2)})`
          : `rgba(255, 59, 92, ${(0.55 + intensity * 0.32).toFixed(2)})`);
      }

      ctx.beginPath();
      ctx.arc(b.x, b.y, b.r, 0, Math.PI * 2);
      ctx.fillStyle = grad;
      ctx.fill();

      // Subtle outer neon halo ring + crisp glowing rim
      ctx.lineWidth = hovered === b ? 2.8 : (isPicVol && val >= 2 ? 3.2 : (b.r >= 32 ? 2.0 : 1.4));
      if (isPicVol && val >= 2 && !isNeutral) { ctx.shadowColor = isGreenTone ? "#39ff14" : "#ff3355"; ctx.shadowBlur = 12; }
      ctx.strokeStyle = hovered === b
        ? "#FFFFFF"
        : isNeutral
          ? "rgba(148, 163, 184, 0.75)"
          : isGreenTone
            ? (isFunding ? "#2dd4bf" : (intensity > 0.65 ? "#4dff3b" : "#34d399"))
            : (isFunding && absV < 0.03 ? "#fbbf24" : (intensity > 0.65 ? "#ff3b5c" : "#fb7185"));
      ctx.stroke();
      ctx.shadowBlur = 0;

      // Flag indicator dot (top-right rim if flagged)
      if (b.flag && b.r >= 15) {
        const fx = b.x + b.r * 0.56;
        const fy = b.y - b.r * 0.56;
        ctx.beginPath();
        ctx.arc(fx, fy, Math.max(3.2, b.r * 0.095), 0, Math.PI * 2);
        ctx.fillStyle = b.flag === "red" ? "#EF4444" : b.flag === "orange" ? "#F59E0B" : "#22C55E";
        ctx.fill();
        ctx.lineWidth = 1.2;
        ctx.strokeStyle = "#FFFFFF";
        ctx.stroke();
      }

      // Real circular crypto logo (or crisp initial fallback) above ticker
      const showLogo = b.r >= 22;
      if (showLogo) {
        const ir = Math.max(6.5, Math.min(16, b.r * 0.25));
        const iy = b.y - b.r * 0.44;
        const iconEntry = getCachedCryptoIcon(b.base);

        ctx.save();
        ctx.beginPath();
        ctx.arc(b.x, iy, ir, 0, Math.PI * 2);
        ctx.clip();
        if (iconEntry && iconEntry.status === "ok" && iconEntry.img.complete && iconEntry.img.naturalWidth > 0) {
          ctx.fillStyle = "rgba(15, 23, 42, 0.85)";
          ctx.fillRect(b.x - ir, iy - ir, ir * 2, ir * 2);
          ctx.drawImage(iconEntry.img, b.x - ir, iy - ir, ir * 2, ir * 2);
        } else {
          // Clean subtle circular initial badge fallback
          ctx.fillStyle = isGreenTone ? "rgba(34, 197, 94, 0.28)" : "rgba(239, 68, 68, 0.28)";
          ctx.fillRect(b.x - ir, iy - ir, ir * 2, ir * 2);
          ctx.fillStyle = "#FFFFFF";
          ctx.font = `700 ${Math.max(8, Math.floor(ir * 1.15))}px -apple-system, BlinkMacSystemFont, Inter, sans-serif`;
          ctx.textAlign = "center";
          ctx.textBaseline = "middle";
          ctx.fillText(b.base.slice(0, 1), b.x, iy + 0.5);
        }
        ctx.restore();

        // Crisp subtle ring around the circular logo
        ctx.beginPath();
        ctx.arc(b.x, iy, ir, 0, Math.PI * 2);
        ctx.lineWidth = 0.8;
        ctx.strokeStyle = "rgba(255, 255, 255, 0.35)";
        ctx.stroke();
      }

      // Ticker + metric typography with dynamic ctx.measureText chord fitting (never grazes rim)
      if (b.r >= 13) {
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        const symY = showLogo ? (b.y + b.r * 0.08) : (b.r >= 18 ? b.y - b.r * 0.14 : b.y);
        const symDy = Math.abs(symY - b.y);
        const maxSymW = Math.max(10, 2 * Math.sqrt(Math.max(1, b.r * b.r - symDy * symDy)) * 0.80);

        let symLabel = b.base;
        let symSize = Math.max(7, Math.min(19, Math.floor(b.r * 0.36)));
        ctx.font = `700 ${symSize}px -apple-system, BlinkMacSystemFont, "SF Pro Text", Inter, sans-serif`;
        while (ctx.measureText(symLabel).width > maxSymW && symSize > 6.5) {
          symSize -= 0.5;
          ctx.font = `700 ${symSize}px -apple-system, BlinkMacSystemFont, "SF Pro Text", Inter, sans-serif`;
        }
        while (symLabel.length > 3 && ctx.measureText(symLabel + "…").width > maxSymW && ctx.measureText(symLabel).width > maxSymW) {
          symLabel = symLabel.slice(0, -1);
        }
        if (symLabel !== b.base && ctx.measureText(symLabel).width > maxSymW) {
          symLabel = symLabel.slice(0, -1) + "…";
        } else if (symLabel !== b.base) {
          symLabel = symLabel + "…";
        }
        ctx.fillStyle = "#FFFFFF";
        ctx.fillText(symLabel, b.x, symY);

        if (b.r >= 18) {
          const pctY = showLogo ? (b.y + b.r * 0.44) : (b.y + b.r * 0.28);
          const pctDy = Math.abs(pctY - b.y);
          const maxPctW = Math.max(10, 2 * Math.sqrt(Math.max(1, b.r * b.r - pctDy * pctDy)) * 0.82);

          let pctStr;
          if (isPicVol) {
            pctStr = b.metricReady ? "×" + val.toFixed(1).replace(".", ",") : "…";
          } else if (isFunding) {
            if (!b.metricReady) pctStr = "…";
            else {
              const dec = b.r >= 26 ? 3 : 2;
              pctStr = (val >= 0 ? "+" : "") + val.toFixed(dec).replace(".", ",") + "%";
            }
          } else {
            pctStr = (val >= 0 ? "+" : "") + val.toFixed(1).replace(".", ",") + "%";
          }

          let pctSize = Math.max(6.5, Math.min(13.5, Math.floor(b.r * 0.25)));
          ctx.font = `600 ${pctSize}px ui-monospace, SFMono-Regular, Menlo, monospace`;
          while (ctx.measureText(pctStr).width > maxPctW && pctSize > 6) {
            pctSize -= 0.5;
            ctx.font = `600 ${pctSize}px ui-monospace, SFMono-Regular, Menlo, monospace`;
          }
          ctx.fillStyle = "rgba(255, 255, 255, 0.92)";
          ctx.fillText(pctStr, b.x, pctY);
        }
      }
    }
  }

  function startBubbleLoop() {
    if (v052.bubbles.rafId) cancelAnimationFrame(v052.bubbles.rafId);
    const step = () => {
      if (v052.view !== "bubbles" || v052.bubbles.mode !== "bubbles") {
        v052.bubbles.rafId = null;
        return;
      }
      const stage = document.getElementById("bubblesStage");
      if (!stage) return;
      const rect = stage.getBoundingClientRect();
      const W = Math.max(300, rect.width);
      const H = Math.max(240, rect.height);
      if (v052.bubbles.simFrames > 0) {
        runBubblePhysicsStep(v052.bubbles.nodes, W, H, 1, true);
        v052.bubbles.simFrames--;
      }
      drawBubblesFrame();
      if (v052.bubbles.simFrames > 0) {
        v052.bubbles.rafId = requestAnimationFrame(step);
      } else {
        v052.bubbles.rafId = null;
      }
    };
    v052.bubbles.rafId = requestAnimationFrame(step);
  }

  function hitTestBubble(x, y) {
    const nodes = v052.bubbles.nodes;
    for (let i = nodes.length - 1; i >= 0; i--) {
      const b = nodes[i];
      const dx = x - b.x;
      const dy = y - b.y;
      if (dx * dx + dy * dy <= b.r * b.r) return b;
    }
    return null;
  }

  function showBubbleTooltip(b, clientX, clientY) {
    const tip = document.getElementById("bubblesTooltip");
    const stage = document.getElementById("bubblesStage");
    if (!tip || !stage) return;
    if (!b) { tip.classList.add("hidden"); return; }
    const rect = stage.getBoundingClientRect();
    const x = Math.min(rect.width - 190, Math.max(10, clientX - rect.left + 14));
    const y = Math.min(rect.height - 95, Math.max(10, clientY - rect.top + 14));
    tip.style.left = x + "px";
    tip.style.top = y + "px";
    const vr = v052.volRatioCache.get(b.instId);
    const extraLine = b.metricKind === "picvol"
      ? `Vol 24h vs moy 7j : <strong>${vr && Number.isFinite(vr.ratio) ? "×" + vr.ratio.toFixed(2).replace(".", ",") : "…"}</strong><br>Dist haut 24h : <strong>${fmtPctSigned(b.distHighPct, 2)}</strong><br><span style="opacity:.7">Pic vol vs moy. 7j · constat objectif</span><br>`
      : b.metricKind === "vsbtc"
      ? `vs BTC (${v052.bubbles.tf}) : <strong style="color:${b.metricVal >= 0 ? "#4ade80" : "#fb7185"}">${fmtPctSigned(b.metricVal, 2)}</strong><br>`
      : b.metricKind === "funding"
        ? `Funding : <strong>${b.metricReady ? fmtPctSigned(b.metricVal, 4) : "…"}</strong><br>`
        : "";
    tip.innerHTML =
      `<strong>${b.base}</strong> <span style="opacity:.7">(${b.market === "SWAP" ? "Perp" : "Spot"} · ${v052.bubbles.tf})</span><br>` +
      `Prix : <strong>${fmtPx(b.last)}</strong> · Var : <strong style="color:${b.chg >= 0 ? "#4ade80" : "#fb7185"}">${fmtPctSigned(b.chg, 2)}</strong><br>` +
      extraLine +
      `Volume 24h : <strong>${fmtCompactUsd(b.volUsd)}</strong><br>` +
      `<span style="opacity:.75">Tap : graphique · Appui long : drapeau</span>`;
    tip.classList.remove("hidden");
  }

  function setMainView(view) {
    v052.view = view === "bubbles" ? "bubbles" : "chart";
    const bubblesView = document.getElementById("bubblesView");
    const workspace = document.querySelector(".workspace");
    if (bubblesView) bubblesView.classList.toggle("hidden", v052.view !== "bubbles");
    if (workspace) workspace.classList.toggle("hidden", v052.view === "bubbles");

    document.querySelectorAll("#viewSwitch .pill").forEach(p => {
      p.classList.toggle("active", p.dataset.view === v052.view);
    });

    if (v052.view !== "bubbles" && v052.bubbles.fullscreen) {
      v052.bubbles.fullscreen = false;
      document.getElementById("app")?.classList.remove("bubbles-fullscreen");
      const fsBtn = document.getElementById("bubblesFsBtn");
      if (fsBtn) fsBtn.textContent = "⛶";
    }
    if (v052.view === "bubbles") {
      ensureTickersFresh(v052.bubbles.market).then(() => {
        renderBubblesOrTable();
        if (v052.bubbles.tf !== "1D") loadMultiTfChangesForItems(getFilteredBubbleItems(), v052.bubbles.tf);
      });
    } else {
      if (v052.bubbles.rafId) {
        cancelAnimationFrame(v052.bubbles.rafId);
        v052.bubbles.rafId = null;
      }
      requestAnimationFrame(() => {
        const mEl = document.getElementById("mainChart");
        const rEl = document.getElementById("rsiChart");
        if (mainChart && mEl) mainChart.applyOptions({ width: mEl.clientWidth, height: mEl.clientHeight });
        if (rsiChart && rEl) rsiChart.applyOptions({ width: rEl.clientWidth, height: rEl.clientHeight });
      });
    }
  }

  async function ensureTickersFresh(market, force) {
    const mkt = market === "SPOT" ? "SPOT" : "SWAP";
    if (!force && v052.tickers[mkt].length && (Date.now() - v052.tickersUpdatedAt[mkt]) < 25000) {
      return v052.tickers[mkt];
    }
    try {
      await fetchOkxAllTickers(mkt);
    } catch (e) {
      console.error("OKX tickers error:", e);
    }
    renderActiveWatch();
    renderWatchlistRows();
    return v052.tickers[mkt];
  }

  window.__prismRefreshV052 = function () {
    loadWlPrefs();
    renderWatchlistTabs();
    renderActiveWatch();
    renderWatchlistRows();
    if (v052.view === "bubbles") renderBubblesOrTable();
  };

  function initV052Modules() {
    loadWlPrefs();

    document.querySelectorAll("#viewSwitch .pill").forEach(btn => {
      btn.addEventListener("click", () => setMainView(btn.dataset.view));
    });

    const openBubblesBtn = document.getElementById("wlOpenBubblesBtn");
    if (openBubblesBtn) {
      openBubblesBtn.addEventListener("click", () => {
        v052.bubbles.scope = "lists";
        document.querySelectorAll("#bubblesScopePills .pill").forEach(p => {
          p.classList.toggle("active", p.dataset.scope === "lists");
        });
        setMainView("bubbles");
      });
    }

    const awAddBtn = document.getElementById("awAddCurrentBtn");
    const awForm = document.getElementById("awQuickForm");
    const awCancel = document.getElementById("awQuickCancel");
    if (awAddBtn) awAddBtn.addEventListener("click", () => openQuickLevelForm(state.instId));
    if (awCancel && awForm) awCancel.addEventListener("click", () => awForm.classList.add("hidden"));
    if (awForm) {
      awForm.addEventListener("submit", (e) => {
        e.preventDefault();
        const instId = awForm.dataset.instId || state.instId;
        const val = Number(document.getElementById("awQuickLevel").value);
        if (Number.isFinite(val) && val > 0) {
          setWatchLevel(instId, val);
          awForm.classList.add("hidden");
        }
      });
    }

    const wlSearch = document.getElementById("wlSearchInput");
    if (wlSearch) {
      wlSearch.addEventListener("input", (e) => {
        v052.wlSearch = e.target.value;
        renderWatchlistRows();
      });
    }
    document.querySelectorAll("#wlFlagFilters .wl-ff").forEach(btn => {
      btn.classList.toggle("active", btn.dataset.flag === v052.wlFlagFilter);
      btn.addEventListener("click", () => {
        v052.wlFlagFilter = btn.dataset.flag;
        saveWlPrefs();
        document.querySelectorAll("#wlFlagFilters .wl-ff").forEach(b => b.classList.toggle("active", b.dataset.flag === v052.wlFlagFilter));
        renderWatchlistRows();
      });
    });

    const updateSortButtonsUI = () => {
      document.querySelectorAll("#wlSortBar .wl-sort-btn").forEach(btn => {
        const active = btn.dataset.sort === v052.wlSortKey;
        btn.classList.toggle("active", active);
        const label = btn.dataset.sort === "chg24h" ? "Var 24h"
          : btn.dataset.sort === "volUsd" ? "Volume"
          : btn.dataset.sort === "funding" ? "Funding" : "Dist H/B";
        btn.innerHTML = active ? `${label} <span class="sdir">${v052.wlSortDir === "desc" ? "↓" : "↑"}</span>` : label;
      });
    };
    updateSortButtonsUI();
    document.querySelectorAll("#wlSortBar .wl-sort-btn").forEach(btn => {
      btn.addEventListener("click", () => {
        const k = btn.dataset.sort;
        if (v052.wlSortKey === k) v052.wlSortDir = v052.wlSortDir === "desc" ? "asc" : "desc";
        else { v052.wlSortKey = k; v052.wlSortDir = k === "distHB" ? "asc" : "desc"; }
        saveWlPrefs();
        updateSortButtonsUI();
        renderWatchlistRows();
      });
    });

    const wlRefreshBtn = document.getElementById("wlRefreshBtn");
    if (wlRefreshBtn) {
      wlRefreshBtn.addEventListener("click", () => {
        ensureTickersFresh("SWAP", true).then(() => enrichWatchlistSymbols(getCurrentListSymbols()));
      });
    }

    document.querySelectorAll(".side-tab[data-tab='lists']").forEach(btn => {
      btn.addEventListener("click", () => {
        ensureTickersFresh("SWAP").then(() => enrichWatchlistSymbols(getCurrentListSymbols()));
      });
    });

    // Bulles OKX toolbar controls: Market, Multi-UT, Scope, Size, Search, Refresh, Mode (Bubbles/Table)
    document.querySelectorAll("#bubblesMarketPills .pill").forEach(btn => {
      btn.addEventListener("click", () => {
        v052.bubbles.market = btn.dataset.market;
        document.querySelectorAll("#bubblesMarketPills .pill").forEach(p => p.classList.toggle("active", p.dataset.market === v052.bubbles.market));
        if (v052.bubbles.market === "SPOT" && v052.bubbles.sizeBy === "funding") {
          v052.bubbles.sizeBy = "chg";
          document.querySelectorAll("#bubblesSizePills .pill").forEach(p => p.classList.toggle("active", p.dataset.size === "chg"));
          showBubbleToast("Funding réservé au mode Perp — retour sur Var");
        }
        ensureTickersFresh(v052.bubbles.market).then(() => {
          renderBubblesOrTable();
          if (v052.bubbles.tf !== "1D") loadMultiTfChangesForItems(getFilteredBubbleItems(), v052.bubbles.tf);
          if (v052.bubbles.sizeBy === "funding") loadFundingForBubbleItems(getFilteredBubbleItems());
          if (v052.bubbles.sizeBy === "picvol") loadVolRatioForItems(getFilteredBubbleItems());
        });
      });
    });

    document.querySelectorAll("#bubblesTfPills .pill").forEach(btn => {
      btn.addEventListener("click", () => {
        v052.bubbles.tf = btn.dataset.btf;
        document.querySelectorAll("#bubblesTfPills .pill").forEach(p => p.classList.toggle("active", p.dataset.btf === v052.bubbles.tf));
        renderBubblesOrTable();
        if (v052.bubbles.tf !== "1D") {
          loadMultiTfChangesForItems(getFilteredBubbleItems(), v052.bubbles.tf);
        }
      });
    });

    document.querySelectorAll("#bubblesScopePills .pill").forEach(btn => {
      btn.addEventListener("click", () => {
        v052.bubbles.scope = btn.dataset.scope;
        document.querySelectorAll("#bubblesScopePills .pill").forEach(p => p.classList.toggle("active", p.dataset.scope === v052.bubbles.scope));
        renderBubblesOrTable();
        if (v052.bubbles.sizeBy === "picvol") loadVolRatioForItems(getFilteredBubbleItems());
        if (v052.bubbles.tf !== "1D") loadMultiTfChangesForItems(getFilteredBubbleItems(), v052.bubbles.tf);
      });
    });

    document.querySelectorAll("#bubblesSizePills .pill").forEach(btn => {
      btn.addEventListener("click", () => {
        const nextMode = btn.dataset.size;
        if (nextMode === "funding" && v052.bubbles.market !== "SWAP") {
          v052.bubbles.market = "SWAP";
          document.querySelectorAll("#bubblesMarketPills .pill").forEach(p => p.classList.toggle("active", p.dataset.market === "SWAP"));
          showBubbleToast("Mode Funding · passage en Perp OKX");
        }
        v052.bubbles.sizeBy = nextMode;
        document.querySelectorAll("#bubblesSizePills .pill").forEach(p => p.classList.toggle("active", p.dataset.size === v052.bubbles.sizeBy));
        ensureTickersFresh(v052.bubbles.market).then(() => {
          renderBubblesOrTable();
          if (nextMode === "funding") loadFundingForBubbleItems(getFilteredBubbleItems());
          if (nextMode === "picvol") loadVolRatioForItems(getFilteredBubbleItems());
        });
      });
    });

    const liqBtn = document.getElementById("bubblesLiquidBtn");
    if (liqBtn) {
      liqBtn.addEventListener("click", () => {
        v052.bubbles.liquidOnly = !v052.bubbles.liquidOnly;
        liqBtn.classList.toggle("active", v052.bubbles.liquidOnly);
        renderBubblesOrTable();
        if (v052.bubbles.sizeBy === "funding") loadFundingForBubbleItems(getFilteredBubbleItems());
        if (v052.bubbles.sizeBy === "picvol") loadVolRatioForItems(getFilteredBubbleItems());
      });
    }

    const fsBtn = document.getElementById("bubblesFsBtn");
    if (fsBtn) {
      fsBtn.addEventListener("click", () => {
        v052.bubbles.fullscreen = !v052.bubbles.fullscreen;
        document.getElementById("app")?.classList.toggle("bubbles-fullscreen", v052.bubbles.fullscreen);
        fsBtn.textContent = v052.bubbles.fullscreen ? "✕ Quitter" : "⛶";
        requestAnimationFrame(() => {
          if (v052.bubbles.mode === "bubbles") rebuildBubbles();
        });
      });
    }

    const bSearch = document.getElementById("bubblesSearch");
    if (bSearch) {
      bSearch.addEventListener("input", (e) => {
        v052.bubbles.search = e.target.value;
        renderBubblesOrTable();
      });
    }

    const bRefresh = document.getElementById("bubblesRefreshBtn");
    if (bRefresh) {
      bRefresh.addEventListener("click", () => {
        v052.tfChgCache.clear();
        ensureTickersFresh(v052.bubbles.market, true).then(() => {
          renderBubblesOrTable();
          if (v052.bubbles.tf !== "1D") loadMultiTfChangesForItems(getFilteredBubbleItems(), v052.bubbles.tf);
        });
      });
    }

    const bModeBtn = document.getElementById("bubblesModeBtn");
    if (bModeBtn) {
      bModeBtn.addEventListener("click", () => {
        v052.bubbles.mode = v052.bubbles.mode === "bubbles" ? "table" : "bubbles";
        renderBubblesOrTable();
      });
    }

    document.querySelectorAll(".bubbles-table th[data-bsort]").forEach(th => {
      th.addEventListener("click", () => {
        const k = th.dataset.bsort;
        if (v052.bubbles.tableSortKey === k) {
          v052.bubbles.tableSortDir = v052.bubbles.tableSortDir === "desc" ? "asc" : "desc";
        } else {
          v052.bubbles.tableSortKey = k;
          v052.bubbles.tableSortDir = "desc";
        }
        renderBubblesTable();
      });
    });

    // Canvas hover, tap (open chart), long-press 450ms & right-click (flag cycle)
    const canvas = document.getElementById("bubblesCanvas");
    if (canvas) {
      const applyBubbleFlag = (hit) => {
        if (!hit) return;
        cycleFlag(hit.instId);
        const f = getFlag(hit.instId);
        const lbl = f === "red" ? "🔴 Drapeau rouge"
          : f === "orange" ? "🟠 Drapeau orange"
          : f === "green" ? "🟢 Drapeau vert"
          : "⚪ Drapeau retiré";
        showBubbleToast(`${hit.base} · ${lbl}`);
      };
      const cancelLongPress = () => {
        if (v052.bubbles.longPressTimer) {
          clearTimeout(v052.bubbles.longPressTimer);
          v052.bubbles.longPressTimer = null;
        }
      };

      canvas.addEventListener("pointermove", (e) => {
        const down = v052.bubbles.pointerDownPos;
        if (down && Math.hypot(e.clientX - down.x, e.clientY - down.y) > 12) {
          cancelLongPress();
        }
        const rect = canvas.getBoundingClientRect();
        const hit = hitTestBubble(e.clientX - rect.left, e.clientY - rect.top);
        if (hit !== v052.bubbles.hovered) {
          v052.bubbles.hovered = hit;
          drawBubblesFrame();
        }
        showBubbleTooltip(hit, e.clientX, e.clientY);
      });
      canvas.addEventListener("pointerleave", () => {
        cancelLongPress();
        v052.bubbles.hovered = null;
        showBubbleTooltip(null);
        drawBubblesFrame();
      });
      canvas.addEventListener("pointercancel", () => {
        cancelLongPress();
        v052.bubbles.pointerDownPos = null;
      });
      canvas.addEventListener("pointerdown", (e) => {
        if (e.button === 2) return;
        v052.bubbles.pointerDownPos = { x: e.clientX, y: e.clientY };
        v052.bubbles.longPressTriggered = false;
        cancelLongPress();
        const rect = canvas.getBoundingClientRect();
        const hit = hitTestBubble(e.clientX - rect.left, e.clientY - rect.top);
        if (hit) {
          v052.bubbles.longPressTimer = setTimeout(() => {
            v052.bubbles.longPressTimer = null;
            v052.bubbles.longPressTriggered = true;
            applyBubbleFlag(hit);
          }, 450);
        }
      });
      canvas.addEventListener("pointerup", (e) => {
        if (e.button === 2) return;
        cancelLongPress();
        const down = v052.bubbles.pointerDownPos;
        v052.bubbles.pointerDownPos = null;
        if (v052.bubbles.longPressTriggered) {
          v052.bubbles.longPressTriggered = false;
          return;
        }
        if (!down) return;
        if (Math.hypot(e.clientX - down.x, e.clientY - down.y) > 14) return;
        const rect = canvas.getBoundingClientRect();
        const hit = hitTestBubble(e.clientX - rect.left, e.clientY - rect.top);
        if (hit) {
          showBubbleTooltip(null);
          setMainView("chart");
          loadAssetAndTimeframe(hit.instId, state.tf);
        }
      });
      canvas.addEventListener("contextmenu", (e) => {
        e.preventDefault();
        cancelLongPress();
        const rect = canvas.getBoundingClientRect();
        const hit = hitTestBubble(e.clientX - rect.left, e.clientY - rect.top);
        if (hit) applyBubbleFlag(hit);
      });
    }

    window.addEventListener("resize", () => {
      if (v052.view === "bubbles" && v052.bubbles.mode === "bubbles") rebuildBubbles();
    });

    loadWatchlistsJson().then(() => {
      ensureTickersFresh("SWAP").then(() => {
        renderActiveWatch();
        renderWatchlistRows();
      });
    });

    setInterval(() => {
      if (document.hidden) return;
      if (v052.view === "bubbles") {
        ensureTickersFresh(v052.bubbles.market, true).then(() => renderBubblesOrTable());
      } else {
        const listsActive = document.getElementById("tab-lists")?.classList.contains("active");
        if (listsActive) ensureTickersFresh("SWAP", true);
      }
    }, 30000);
  }

  // v0.5.4 : IMPORT PRIVÉ DE POSITION PAR FRAGMENT D'URL (#pos=...) — jamais envoyé au serveur ni stocké dans le dépôt
  function importPositionFromHash() {
    try {
      const h = window.location.hash || "";
      if (!h.startsWith("#pos=")) return null;
      const raw = h.slice(5);
      let txt = null;
      try { txt = decodeURIComponent(raw); JSON.parse(txt); }
      catch (_) {
        let b = raw.replace(/-/g, "+").replace(/_/g, "/");
        while (b.length % 4) b += "=";
        txt = decodeURIComponent(escape(atob(b)));
      }
      let data = JSON.parse(txt);
      if (!Array.isArray(data)) data = [data];
      const map = getSavedPositions();
      const importedInstIds = [];
      let first = null;
      const okTf = ["1m","3m","5m","10m","15m","1H","4H","1D","1W"];
      for (const p of data) {
        if (!p || typeof p.instId !== "string" || !/^[A-Z0-9_\-]{3,40}$/.test(p.instId)) continue;
        const entry = Number(p.entry);
        if (!Number.isFinite(entry) || entry <= 0) continue;
        const num = (v) => (v !== undefined && v !== null && v !== "" && Number.isFinite(Number(v))) ? Number(v) : null;
        map[p.instId] = { side: String(p.side || "LONG").toUpperCase() === "SHORT" ? "SHORT" : "LONG", entry, stop: num(p.stop), tp: num(p.tp), margin: num(p.margin), leverage: num(p.leverage !== undefined ? p.leverage : p.lev) || 1, liq: num(p.liq) };
        importedInstIds.push(p.instId);
        if (!first) first = { instId: p.instId, tf: okTf.includes(p.tf) ? p.tf : null };
      }
      if (first) savePositions(map);
      // v1.6.1 (R2) : horodate les positions importées et lève une éventuelle suppression locale.
      if (first && window.PrismCloudSync && typeof window.PrismCloudSync.markPositionSaved === "function") {
        importedInstIds.forEach((id) => window.PrismCloudSync.markPositionSaved(id));
      }
      return first;
    } catch (e) {
      console.warn("Import #pos= ignoré", e && e.message);
      return null;
    } finally {
      if ((window.location.hash || "").startsWith("#pos=")) {
        history.replaceState(null, "", location.pathname + location.search);
      }
    }
  }

  function showPosImportToast(msg) {
    const el = document.createElement("div");
    el.id = "posImportToast";
    el.textContent = msg;
    el.style.cssText = "position:fixed;left:50%;bottom:24px;transform:translateX(-50%);background:rgba(15,23,42,.92);color:#E2E8F0;border:1px solid #38BDF8;padding:8px 14px;border-radius:10px;font-size:13px;z-index:9999;pointer-events:none";
    document.body.appendChild(el);
    setTimeout(() => el.remove(), 3500);
  }


  // =========================================================================
  // v0.6.0: NIVEAUX & BIAIS NATIF, DOUBLE GRAPHIQUE 4H+15m SYNCHRONISÉ, ZONES DE PRIX
  // =========================================================================
  let lotbNivPriceLines = [];
  let dualMode = false;
  let dualChart4H = null, dualSeries4H = null, dualEma20_4H = null, dualEma50_4H = null;
  let dualChart15m = null, dualSeries15m = null, dualEma20_15m = null, dualEma50_15m = null;
  let dualInitialized = false;

  function renderZoneOverlays() {
    const layer = document.getElementById("zoneOverlayLayer");
    if (!layer || !candleSeries) return;
    layer.innerHTML = "";
    const items = getAssetDrawings().filter(x => x.type === "zone" && Number.isFinite(x.p1Price) && Number.isFinite(x.p2Price));
    for (const z of items) {
      const hi = Math.max(z.p1Price, z.p2Price);
      const lo = Math.min(z.p1Price, z.p2Price);
      const y1 = candleSeries.priceToCoordinate(hi);
      const y2 = candleSeries.priceToCoordinate(lo);
      if (y1 === null || y2 === null || !Number.isFinite(y1) || !Number.isFinite(y2)) continue;
      const top = Math.min(y1, y2);
      const h = Math.max(2, Math.abs(y2 - y1));
      const div = document.createElement("div");
      div.className = "zone-band";
      div.style.top = top + "px";
      div.style.height = h + "px";
      const lbl = document.createElement("span");
      lbl.className = "zone-band-label";
      lbl.textContent = `Zone ${fmtPx(lo)} – ${fmtPx(hi)}`;
      div.appendChild(lbl);
      layer.appendChild(div);
    }
  }

  function clearLotBNiveauxLines() {
    for (const pl of lotbNivPriceLines) {
      try { candleSeries.removePriceLine(pl); } catch (_) {}
    }
    lotbNivPriceLines = [];
  }

  function renderLotBNiveauxOverlay(nivRes) {
    clearLotBNiveauxLines();
    const enabled = Boolean(document.getElementById("toggleLotBNiveaux")?.checked);
    const btn = document.getElementById("lotbToggleNivBtn");
    if (btn) btn.textContent = enabled ? "Masquer du graph." : "Afficher sur graph.";
    if (!enabled || !nivRes || !Array.isArray(nivRes.allLevels) || !candleSeries) return;
    for (const lv of nivRes.allLevels) {
      if (!Number.isFinite(lv.price) || lv.price <= 0) continue;
      lotbNivPriceLines.push(candleSeries.createPriceLine({
        price: lv.price,
        color: lv.color || "#82B1FF",
        lineWidth: lv.type === "pdh" || lv.type === "pdl" ? 2 : 1,
        lineStyle: lv.dotted ? 3 : 2,
        axisLabelVisible: true,
        title: lv.label
      }));
    }
  }

  function updateLotBUI(override) {
    const LB = window.PrismLotB;
    if (!LB) return;

    const cMain = (override && override.main) ? override.main : (state.candles || []);
    const c1H = (override && override.mtf1H) ? override.mtf1H : ((state.mtf && state.mtf["1H"]) || []);
    const c4H = (override && override.mtf4H) ? override.mtf4H : ((state.mtf && state.mtf["4H"]) || []);
    const c1D = (override && override.c1D) ? override.c1D : (state.candles1D || []);

    // 1. BIAIS 60 v4.4
    const b60 = LB.computeBiais60(cMain, c1H, state.tf);
    const setText = (id, txt) => { const el = document.getElementById(id); if (el) el.textContent = txt; };
    const bBadge = document.getElementById("lotbBiaisBadge");
    if (bBadge) {
      bBadge.textContent = b60.bias.label;
      bBadge.className = "status-tag " + (b60.bias.code === 1 ? "bull" : b60.bias.code === -1 ? "bear" : "neutral");
    }
    setText("lotbBiaisVal", b60.bias.label);
    setText("lotbBiaisCmp", b60.comparison);
    setText("lotbBiaisAdx", b60.bias.adx !== null ? fmtNum(b60.bias.adx, 1) : "n.d.");
    setText("lotbBiaisEr", b60.bias.er !== null ? fmtNum(b60.bias.er, 3) : "n.d.");
    setText("lotbBiaisChart", b60.chart.label);
    setText("lotbBiaisTime", b60.biasTimeParis + " Paris");

    // 2. CONSTATS 4H v4.3
    const c4 = LB.computeConstats4H(c4H);
    const c4Badge = document.getElementById("lotbConstatsVolBadge");
    if (c4Badge) {
      c4Badge.textContent = c4.volHigh === 1 ? "Vol élevé" : c4.volHigh === 0 ? "Vol normal" : "n.d.";
      c4Badge.className = "status-tag " + (c4.volHigh === 1 ? "warn" : "neutral");
    }
    setText("lotbC4hBar", c4.available ? `${c4.barStartParis} → ${c4.barEndParis}` : "n.d.");
    setText("lotbC4hVol", c4.volText);
    setText("lotbC4hEma", c4.emaRelation);
    setText("lotbC4hCloseEma", c4.closeEmaRelation);
    setText("lotbC4hAdx", c4.adxText);

    // 3. NIVEAUX v4.9
    const niv = LB.computeNiveaux(cMain, c1D);
    state.latestLotBNiveaux = niv;
    setText("lotbNivPdh", niv.pdh !== null ? fmtPx(niv.pdh) : "n.d.");
    setText("lotbNivPdl", niv.pdl !== null ? fmtPx(niv.pdl) : "n.d.");
    setText("lotbNivMonth", niv.prevMonthClose !== null ? `${fmtPx(niv.prevMonthClose)} (${niv.prevMonthLabel})` : "n.d.");
    setText("lotbNivRounds", niv.roundLevels.length ? niv.roundLevels.map(r => fmtPx(r.price)).join(" / ") : "n.d.");
    const nivList = document.getElementById("lotbNivPivotsList");
    if (nivList) {
      const pivRows = niv.allLevels.filter(l => l.type === "pivot_high" || l.type === "pivot_low").slice(0, 8);
      if (!pivRows.length) {
        nivList.innerHTML = '<p class="empty-msg">Aucun pivot 10/10 confirmé sur cette fenêtre.</p>';
      } else {
        nivList.innerHTML = pivRows.map(l =>
          `<div class="lotb-lvl-row"><span class="lotb-lvl-lbl"><span class="lotb-lvl-dot" style="background:${l.color}"></span>${l.label}</span><span class="lotb-lvl-price">${fmtPx(l.price)}</span><span class="lotb-lvl-side">${l.side}</span></div>`
        ).join("");
      }
    }
    renderLotBNiveauxOverlay(niv);

    // 4. PANNEAU INDICATEURS v4.3
    const pan = LB.computePanneauIndicateurs(cMain, state.tf);
    const pBadge = document.getElementById("lotbPanRsiBadge");
    if (pBadge) {
      pBadge.textContent = pan.rsiZone;
      pBadge.className = "status-tag " + (pan.rsiZone === "zone haute" || pan.rsiZone === "zone basse" ? "warn" : "neutral");
    }
    setText("lotbPanRsi", pan.rsi !== null ? `${fmtNum(pan.rsi, 1)} (${pan.rsiZone})` : "n.d.");
    setText("lotbPanEma", pan.emaRelation);
    setText("lotbPanAtr", pan.atrPct !== null ? fmtNum(pan.atrPct, 2) + " %" : "n.d.");
    setText("lotbPanAtrRank", pan.atrRankPct !== null ? fmtNum(pan.atrRankPct, 0) + " %" : "n.d.");
    setText("lotbPanSma", pan.distSma200Pct !== null ? (pan.distSma200Pct >= 0 ? "+" : "") + fmtNum(pan.distSma200Pct, 2) + " %" : "n.d.");
    setText("lotbPanCross", "Dernier croisement EMA 20/50 : " + pan.lastCrossText);

    // 5. RSI COULEURS v4.3 & Rebond check
    const rsiC = LB.computeRsiCouleurs(cMain);
    const reb = LB.computeRebondCheck(cMain);
    const rBadge = document.getElementById("lotbRsiDivBadge");
    if (rBadge) {
      rBadge.textContent = rsiC.lastDivergence ? rsiC.lastDivergence.type : "RAS";
      rBadge.className = "status-tag " + (rsiC.lastDivergence ? (rsiC.lastDivergence.type === "Div H" ? "bull" : "bear") : "neutral");
    }
    setText("lotbRsiZone", rsiC.lastRsi !== null ? `${fmtNum(rsiC.lastRsi, 1)} · ${rsiC.zone}` : "n.d.");
    setText("lotbRsiLastDiv", rsiC.lastDivergence ? `${rsiC.lastDivergence.type} (${rsiC.lastDivergence.timeParis})` : "Aucune sur fenêtre");
    setText("lotbRebondState", reb.etat);
  }

  function initDualChartsIfNeeded() {
    if (dualInitialized) return;
    const LWC = window.LightweightCharts;
    const el4H = document.getElementById("dualChart4H");
    const el15m = document.getElementById("dualChart15m");
    if (!LWC || !el4H || !el15m) return;
    const c = getChartColors();
    const mkOpts = (el) => ({
      width: Math.max(200, el.clientWidth || 320),
      height: Math.max(180, el.clientHeight || 320),
      layout: { background: { color: c.bg }, textColor: c.text, fontSize: 11, attributionLogo: false },
      grid: { vertLines: { color: c.grid }, horzLines: { color: c.grid } },
      crosshair: { mode: LWC.CrosshairMode.Normal },
      rightPriceScale: { borderColor: c.border },
      timeScale: { borderColor: c.border, timeVisible: true, secondsVisible: false }
    });

    dualChart4H = LWC.createChart(el4H, mkOpts(el4H));
    dualSeries4H = addLwcSeries(dualChart4H, "CandlestickSeries", {
      upColor: "#26A69A", downColor: "#EF5350", borderVisible: false, wickUpColor: "#26A69A", wickDownColor: "#EF5350"
    });
    dualEma20_4H = addLwcSeries(dualChart4H, "LineSeries", { color: "#38BDF8", lineWidth: 1, priceLineVisible: false, lastValueVisible: false });
    dualEma50_4H = addLwcSeries(dualChart4H, "LineSeries", { color: "#F59E0B", lineWidth: 1, priceLineVisible: false, lastValueVisible: false });

    dualChart15m = LWC.createChart(el15m, mkOpts(el15m));
    dualSeries15m = addLwcSeries(dualChart15m, "CandlestickSeries", {
      upColor: "#26A69A", downColor: "#EF5350", borderVisible: false, wickUpColor: "#26A69A", wickDownColor: "#EF5350"
    });
    dualEma20_15m = addLwcSeries(dualChart15m, "LineSeries", { color: "#38BDF8", lineWidth: 1, priceLineVisible: false, lastValueVisible: false });
    dualEma50_15m = addLwcSeries(dualChart15m, "LineSeries", { color: "#F59E0B", lineWidth: 1, priceLineVisible: false, lastValueVisible: false });

    dualChart4H.subscribeCrosshairMove((p) => {
      const el = document.getElementById("dual4hOhlc");
      if (!el || !p || !p.seriesData) return;
      const bar = p.seriesData.get(dualSeries4H);
      if (bar) el.textContent = `O ${fmtPx(bar.open)} · H ${fmtPx(bar.high)} · B ${fmtPx(bar.low)} · C ${fmtPx(bar.close)}`;
    });
    dualChart15m.subscribeCrosshairMove((p) => {
      const el = document.getElementById("dual15mOhlc");
      if (!el || !p || !p.seriesData) return;
      const bar = p.seriesData.get(dualSeries15m);
      if (bar) el.textContent = `O ${fmtPx(bar.open)} · H ${fmtPx(bar.high)} · B ${fmtPx(bar.low)} · C ${fmtPx(bar.close)}`;
    });

    const ro = new ResizeObserver(() => {
      if (!dualMode) return;
      if (dualChart4H && el4H.clientWidth > 0 && el4H.clientHeight > 0) dualChart4H.resize(el4H.clientWidth, el4H.clientHeight);
      if (dualChart15m && el15m.clientWidth > 0 && el15m.clientHeight > 0) dualChart15m.resize(el15m.clientWidth, el15m.clientHeight);
    });
    ro.observe(el4H);
    ro.observe(el15m);
    dualInitialized = true;
  }

  function updateDualCharts() {
    if (!dualMode) return;
    initDualChartsIfNeeded();
    if (!dualInitialized || !window.PrismLotB) return;

    const fillPane = (candles, cSeries, e20Series, e50Series, ohlcId) => {
      if (!Array.isArray(candles) || !candles.length) return;
      cSeries.setData(candles.map(x => ({ time: x.time, open: x.open, high: x.high, low: x.low, close: x.close })));
      try { cSeries.applyOptions({ priceFormat: axisPriceFormat(candles[candles.length - 1].close) }); } catch (_) {}
      const closes = candles.map(x => x.close);
      const e20 = window.PrismLotB.calcEMA(closes, 20);
      const e50 = window.PrismLotB.calcEMA(closes, 50);
      e20Series.setData(candles.map((x, i) => e20[i] !== null ? { time: x.time, value: e20[i] } : null).filter(Boolean));
      e50Series.setData(candles.map((x, i) => e50[i] !== null ? { time: x.time, value: e50[i] } : null).filter(Boolean));
      const last = candles[candles.length - 1];
      const el = document.getElementById(ohlcId);
      if (el && last) el.textContent = `${state.instId.replace("-USDT-SWAP", "")} · C ${fmtPx(last.close)}`;
    };

    fillPane((state.mtf && state.mtf["4H"]) || [], dualSeries4H, dualEma20_4H, dualEma50_4H, "dual4hOhlc");
    fillPane((state.mtf && state.mtf["15m"]) || [], dualSeries15m, dualEma20_15m, dualEma50_15m, "dual15mOhlc");
    try { dualChart4H.timeScale().fitContent(); } catch (_) {}
    try { dualChart15m.timeScale().fitContent(); } catch (_) {}
  }

  function setDualChartMode(on) {
    dualMode = Boolean(on);
    const mainWrap = document.getElementById("mainChartWrap");
    const dualWrap = document.getElementById("dualChartsWrap");
    const btn = document.getElementById("dualChartBtn");
    if (mainWrap) mainWrap.classList.toggle("hidden", dualMode);
    if (dualWrap) dualWrap.classList.toggle("hidden", !dualMode);
    if (btn) {
      btn.classList.toggle("active", dualMode);
      btn.textContent = dualMode ? "▢ 1 graphique" : "⊞ Double 4H+15m";
    }
    if (dualMode) {
      requestAnimationFrame(() => {
        initDualChartsIfNeeded();
        const el4H = document.getElementById("dualChart4H");
        const el15m = document.getElementById("dualChart15m");
        if (dualChart4H && el4H && el4H.clientWidth > 0) dualChart4H.resize(el4H.clientWidth, el4H.clientHeight);
        if (dualChart15m && el15m && el15m.clientWidth > 0) dualChart15m.resize(el15m.clientWidth, el15m.clientHeight);
        updateDualCharts();
      });
    } else if (mainChart) {
      requestAnimationFrame(() => {
        const mw = document.getElementById("mainChart");
        if (mw && mw.clientWidth > 0) mainChart.resize(mw.clientWidth, mw.clientHeight);
        renderZoneOverlays();
      });
    }
  }

  function initV060Bindings() {
    document.getElementById("drawZoneBtn")?.addEventListener("click", () => setDrawMode("zone"));
    document.getElementById("dualChartBtn")?.addEventListener("click", () => setDualChartMode(!dualMode));
    document.getElementById("toggleLotBNiveaux")?.addEventListener("change", () => renderLotBNiveauxOverlay(state.latestLotBNiveaux));
    document.getElementById("lotbToggleNivBtn")?.addEventListener("click", () => {
      const cb = document.getElementById("toggleLotBNiveaux");
      if (cb) { cb.checked = !cb.checked; renderLotBNiveauxOverlay(state.latestLotBNiveaux); }
    });
    document.getElementById("toggleLotBRsi")?.addEventListener("change", (e) => {
      const show = Boolean(e.target.checked);
      document.getElementById("rsiHeaderBar")?.classList.toggle("hidden", !show);
      document.getElementById("rsiChartWrap")?.classList.toggle("hidden", !show);
    });
    if (mainChart) {
      mainChart.timeScale().subscribeVisibleTimeRangeChange(() => renderZoneOverlays());
    }
  }

  window.__prismUpdateV060 = function () {
    updateLotBUI();
    updateDualCharts();
    renderZoneOverlays();
    updateExpressCheckUI();
    refreshDerivativesOKX();
  };

  // =========================================================================
  // v0.7.0: SYNC QR LOCAL, CONTRÔLE EXPRESS 4 PTS, DÉRIVÉS OKX, CAPTURE JOURNAL
  // =========================================================================
  function collectLocalSyncData() {
    let flags = {};
    try { flags = JSON.parse(localStorage.getItem(STORAGE_KEYS.flags) || "{}"); } catch (_) {}
    let favs = [];
    try { favs = JSON.parse(localStorage.getItem(STORAGE_KEYS.favorites) || "[]"); } catch (_) {}
    return {
      positions: getSavedPositions(),
      drawings: getSavedDrawingsMap(),
      favorites: favs,
      flags,
      journal: getJournal(),
      mode: getUiMode(),
      privateSetups: getPrivateSetups(),
      closedTrades: getClosedTrades()
    };
  }

  function applySyncData(data) {
    if (!data || typeof data !== "object") return false;
    if (data.positions && typeof data.positions === "object") {
      const mergedPos = Object.assign({}, getSavedPositions(), data.positions);
      savePositions(mergedPos);
      // v1.6.2 (R2) : horodate les positions importées via #sync= et lève leurs éventuels tombstones locaux.
      const csSync = window.PrismCloudSync || window.PRISMCloudSync;
      if (csSync && typeof csSync.markPositionsImported === "function") {
        try { csSync.markPositionsImported(Object.keys(data.positions)); } catch (_) {}
      }
    }
    if (data.drawings && typeof data.drawings === "object") {
      const mergedDraw = Object.assign({}, getSavedDrawingsMap(), data.drawings);
      saveDrawingsMap(mergedDraw);
    }
    if (Array.isArray(data.favorites) && data.favorites.length) {
      let existing = [];
      try { existing = JSON.parse(localStorage.getItem(STORAGE_KEYS.favorites) || "[]"); } catch (_) {}
      const uniq = Array.from(new Set([...existing, ...data.favorites]));
      localStorage.setItem(STORAGE_KEYS.favorites, JSON.stringify(uniq));
    }
    if (data.flags && typeof data.flags === "object") {
      let existingF = {};
      try { existingF = JSON.parse(localStorage.getItem(STORAGE_KEYS.flags) || "{}"); } catch (_) {}
      localStorage.setItem(STORAGE_KEYS.flags, JSON.stringify(Object.assign({}, existingF, data.flags)));
    }
    if (Array.isArray(data.journal) && data.journal.length) {
      const existingJ = getJournal();
      const seenIds = new Set(existingJ.map(x => x.id));
      const mergedJ = [...existingJ];
      for (const item of data.journal) {
        if (item && item.id && !seenIds.has(item.id)) {
          mergedJ.push({
            id: String(item.id),
            action: "SYNC",
            side: item.side || "NEUTRE",
            instId: item.instId || state.instId,
            tf: state.tf,
            dateParis: item.ts || "Sync",
            price: item.price || "—",
            rsi: "—", mtf: "—", funding: "—", riskEur: "—", rr: "—",
            reason: item.reason || "Importé via #sync="
          });
        }
      }
      saveJournal(mergedJ);
    }
    if (data.mode === "debutant" || data.mode === "pro") {
      applyUiMode(data.mode);
    }
    if (Array.isArray(data.privateSetups) && data.privateSetups.length) {
      const existingS = getPrivateSetups();
      const byId = new Map(existingS.map(s => [s.id, s]));
      for (const s of data.privateSetups) {
        if (s && s.id) byId.set(String(s.id), s);
      }
      savePrivateSetups(Array.from(byId.values()));
    }
    loadPositionInputsForAsset();
    renderManualDrawings();
    renderFavorites();
    updateExpressCheckUI();
    if (Array.isArray(data.closedTrades) && data.closedTrades.length) {
      const existingCT = getClosedTrades();
      const byId = new Map(existingCT.map(t => [t.id, t]));
      for (const t of data.closedTrades) {
        if (t && t.id && !byId.has(String(t.id))) byId.set(String(t.id), t);
      }
      saveClosedTrades(Array.from(byId.values()));
    }
    if (typeof renderPrivateSetupsList === "function") renderPrivateSetupsList();
    if (typeof renderPerfTab === "function") renderPerfTab();
    return true;
  }

  function importSyncFromHash() {
    const V = window.PrismV070;
    if (!V) return false;
    const h = window.location.hash || "";
    if (!h.startsWith("#sync=")) return false;
    try {
      const res = V.decodeSyncPayload(h);
      if (res.ok) {
        applySyncData(res.data);
        showPosImportToast("Données locales synchronisées depuis #sync=");
        return true;
      }
    } finally {
      if ((window.location.hash || "").startsWith("#sync=")) {
        history.replaceState(null, "", location.pathname + location.search);
      }
    }
    return false;
  }

  function openSyncModal() {
    const V = window.PrismV070;
    const modal = document.getElementById("syncModal");
    if (!V || !modal) return;
    const enc = V.encodeSyncPayload(collectLocalSyncData());
    const base = location.origin + location.pathname;
    const fullUrl = base + enc.hash;
    const linkEl = document.getElementById("syncLinkInput");
    const statusEl = document.getElementById("syncQrStatus");
    const canvas = document.getElementById("syncQrCanvas");
    const msgEl = document.getElementById("syncImportMsg");
    if (linkEl) linkEl.value = fullUrl;
    if (msgEl) msgEl.textContent = "";
    if (canvas) {
      try {
        const qr = V.renderQRToCanvas(canvas, fullUrl, 220);
        if (statusEl) {
          statusEl.textContent = `QR local v${qr.version} (${qr.size}×${qr.size}) · ${fullUrl.length} car.${enc.truncated ? " · compacté" : ""}`;
        }
      } catch (err) {
        if (statusEl) statusEl.textContent = "Données trop grandes pour QR : utilise le bouton Copier.";
      }
    }
    modal.classList.remove("hidden");
  }

  function getDeclaredCapitalEur() {
    const inp = document.getElementById("guardCapitalInput");
    if (inp && inp.value !== "") {
      const v = Number(inp.value);
      if (Number.isFinite(v) && v >= 100) return v;
    }
    try {
      const saved = Number(localStorage.getItem("prism_capital_eur"));
      if (Number.isFinite(saved) && saved >= 100) return saved;
    } catch (_) {}
    return null;
  }

  function updateExpressCheckUI() {
    const V = window.PrismV070;
    if (!V) return;
    const allPos = getSavedPositions();
    const curPos = allPos[state.instId] || null;
    const macroEvents = typeof getMacroEvents === "function" ? getMacroEvents() : [];
    const capitalEur = getDeclaredCapitalEur();
    const res = V.computeExpressCheck({
      currentPos: curPos,
      currentInstId: state.instId,
      allPositions: allPos,
      macroEvents,
      nowMs: Date.now(),
      ceilingEur: 100,
      capitalEur
    });
    const applyRow = (id, item) => {
      const el = document.getElementById(id);
      if (!el || !item) return;
      el.textContent = item.label;
      el.className = "express-v " + item.status;
    };
    applyRow("expRiskVal", res.risk);
    applyRow("expRrVal", res.rr);
    applyRow("expCorrVal", res.correlation);
    applyRow("expMacroVal", res.macro);
    applyRow("expLevVal", res.leverage);

    const badge = document.getElementById("expGlobalBadge");
    if (badge) {
      const statuses = [res.risk.status, res.rr.status, res.correlation.status, res.macro.status, res.leverage ? res.leverage.status : "neutral"];
      if (res.leverage && res.leverage.vetoActive) { badge.textContent = "Veto levier > 1×"; badge.className = "status-tag bear"; }
      else if (statuses.includes("danger")) { badge.textContent = "Plafond dépassé"; badge.className = "status-tag bear"; }
      else if (statuses.includes("warn")) { badge.textContent = "Point d'attention"; badge.className = "status-tag warn"; }
      else if (statuses.every(s => s === "ok")) { badge.textContent = "4/4 conformes"; badge.className = "status-tag bull"; }
      else { badge.textContent = "Règles à vérifier"; badge.className = "status-tag neutral"; }
    }
  }

  function fmtCompactUsd(val) {
    if (!Number.isFinite(val)) return "n.d.";
    if (val >= 1e9) return (val / 1e9).toFixed(2) + " Md$";
    if (val >= 1e6) return (val / 1e6).toFixed(2) + " M$";
    if (val >= 1e3) return (val / 1e3).toFixed(1) + " k$";
    return val.toFixed(0) + " $";
  }

  async function refreshDerivativesOKX() {
    const V = window.PrismV070;
    const instId = state.instId;
    const setT = (id, txt) => { const el = document.getElementById(id); if (el) el.textContent = txt; };
    const isSwap = instId && instId.endsWith("-SWAP");
    const lastPx = state.ticker ? Number(state.ticker.last) : (state.candles.length ? state.candles[state.candles.length - 1].close : NaN);

    // Funding info already fetched in state.funding
    const fRate = state.funding ? Number(state.funding.fundingRate ?? state.funding.rate) : NaN;
    const fNext = state.funding ? Number(state.funding.fundingTime ?? state.funding.nextFundingTime ?? state.funding.nextTime) : NaN;
    if (Number.isFinite(fRate)) {
      const pct = fRate * 100;
      setT("derivFundingNow", (pct >= 0 ? "+" : "") + fmtNum(pct, 4) + " %");
      setT("derivFundingNext", Number.isFinite(fNext) && fNext > 0 ? (window.PrismLotB ? window.PrismLotB.formatParisTimeHM(fNext) : "—") : "—");
    } else {
      setT("derivFundingNow", isSwap ? "n.d." : "Spot (sans funding)");
      setT("derivFundingNext", "—");
    }

    try {
      const [oiResp, bookResp, bookCtVal] = await Promise.all([
        isSwap ? fetch(`${OKX_REST}/public/open-interest?instType=SWAP&instId=${encodeURIComponent(instId)}`).then(r => r.json()).catch(() => null) : Promise.resolve(null),
        fetch(`${OKX_REST}/market/books?instId=${encodeURIComponent(instId)}&sz=20`).then(r => r.json()).catch(() => null),
        // Correctif ctVal v02 : spécification { ctVal, ctMult } pour tout dérivé, null si indisponible.
        getOkxContractSpec(instId)
      ]);

      let liveOiUsd = null;
      if (oiResp && oiResp.code === "0" && Array.isArray(oiResp.data) && oiResp.data[0]) {
        const oiCcy = Number(oiResp.data[0].oiCcy);
        const oi = Number(oiResp.data[0].oi);
        const apiOiUsd = Number(oiResp.data[0].oiUsd);
        liveOiUsd = Number.isFinite(apiOiUsd) && apiOiUsd > 0 ? apiOiUsd : ((Number.isFinite(oiCcy) && Number.isFinite(lastPx)) ? oiCcy * lastPx : null);
        setT("derivOiCcy", Number.isFinite(oiCcy) ? fmtNum(oiCcy, 0) + " " + instId.split("-")[0] : (Number.isFinite(oi) ? fmtNum(oi, 0) + " cts" : "n.d."));
        setT("derivOiUsd", Number.isFinite(liveOiUsd) ? fmtCompactUsd(liveOiUsd) : "n.d.");
      } else {
        setT("derivOiCcy", isSwap ? "Indisponible" : "Spot (sans OI)");
        setT("derivOiUsd", "—");
      }
      if (typeof refreshAdvancedOrderFlowOKX === "function") {
        refreshAdvancedOrderFlowOKX(instId, liveOiUsd, lastPx);
      }

      if (V && bookResp && bookResp.code === "0" && Array.isArray(bookResp.data) && bookResp.data[0]) {
        const ob = V.analyzeOrderBook(bookResp.data[0], { instId, ctVal: bookCtVal ? bookCtVal.ctVal : null, ctMult: bookCtVal ? bookCtVal.ctMult : null });
        if (ob.valid) {
          setT("derivSpread", ob.spreadPct !== null ? fmtNum(ob.spreadPct, 4) + " %" : "n.d.");
          const bBar = document.getElementById("derivBidBar");
          const aBar = document.getElementById("derivAskBar");
          if (bBar) bBar.style.width = ob.bidPct.toFixed(1) + "%";
          if (aBar) aBar.style.width = ob.askPct.toFixed(1) + "%";
          setT("derivBidPctLbl", `Bid ${ob.bidPct.toFixed(1)} % (${fmtBookNotionalUsd(ob.totalBidUsd)})`);
          setT("derivAskPctLbl", `Ask ${ob.askPct.toFixed(1)} % (${fmtBookNotionalUsd(ob.totalAskUsd)})`);
          const imbBadge = document.getElementById("derivImbBadge");
          if (imbBadge) {
            const diff = ob.bidPct - 50;
            imbBadge.textContent = Math.abs(diff) < 5 ? "Équilibré" : (diff > 0 ? "Dominance Bid" : "Dominance Ask");
            imbBadge.className = "status-tag " + (Math.abs(diff) < 5 ? "neutral" : (diff > 0 ? "bull" : "bear"));
          }
          const renderWalls = (elId, walls) => {
            const el = document.getElementById(elId);
            if (!el) return;
            el.innerHTML = walls.map(w => `<div class="wall-row"><span>${fmtPx(w.price)}</span><strong>${fmtBookNotionalUsd(w.notional)}</strong></div>`).join("");
          };
          renderWalls("derivBidWalls", ob.topBids);
          renderWalls("derivAskWalls", ob.topAsks);
        }
      }
      setT("derivUpdated", window.PrismLotB ? window.PrismLotB.formatParisTimeHM(Date.now()) : "Paris");
    } catch (_) {
      setT("derivUpdated", "Erreur réseau");
    }
  }

  function captureChartToJournal() {
    let dataUrl = null;
    try {
      let srcCanvas = null;
      if (mainChart && typeof mainChart.takeScreenshot === "function") {
        srcCanvas = mainChart.takeScreenshot();
      } else {
        srcCanvas = document.querySelector("#mainChart canvas");
      }
      if (srcCanvas && srcCanvas.width > 0 && srcCanvas.height > 0) {
        const maxW = 640;
        const scale = Math.min(1, maxW / srcCanvas.width);
        const tmp = document.createElement("canvas");
        tmp.width = Math.round(srcCanvas.width * scale);
        tmp.height = Math.round(srcCanvas.height * scale);
        const ctx = tmp.getContext("2d");
        ctx.fillStyle = "#0B111A";
        ctx.fillRect(0, 0, tmp.width, tmp.height);
        ctx.drawImage(srcCanvas, 0, 0, tmp.width, tmp.height);
        dataUrl = tmp.toDataURL("image/jpeg", 0.68);
      }
    } catch (_) {}

    const lastPx = state.ticker ? Number(state.ticker.last) : (state.candles.length ? state.candles[state.candles.length - 1].close : NaN);
    const biaisTxt = document.getElementById("lotbBiaisVal")?.textContent || "—";
    const rsiTxt = document.getElementById("rsiReadout")?.textContent || "—";
    const entry = {
      id: String(Date.now()),
      action: "CAPTURE",
      side: "NEUTRE",
      instId: state.instId,
      tf: state.tf,
      dateParis: window.PrismLotB ? window.PrismLotB.formatParisDateTime(Math.floor(Date.now() / 1000)) + " Paris" : "Paris",
      price: Number.isFinite(lastPx) ? fmtPx(lastPx) : "—",
      rsi: rsiTxt,
      mtf: biaisTxt,
      funding: document.getElementById("fundingVal")?.textContent || "—",
      riskEur: "—",
      rr: "—",
      reason: `Capture graphique ${state.instId} (${state.tf}) · Biais 60 : ${biaisTxt} · RSI : ${rsiTxt}`,
      thumb: dataUrl
    };

    const list = getJournal();
    list.unshift(entry);
    // Keep at most 8 thumbnails to protect iPad localStorage quota
    let thumbCount = 0;
    for (const item of list) {
      if (item.thumb) {
        thumbCount++;
        if (thumbCount > 8) delete item.thumb;
      }
    }
    saveJournal(list);
    document.querySelector('.side-tab[data-tab="journal"]')?.click();
    showPosImportToast("Capture enregistrée dans le journal local");
  }

  function initV070Bindings() {
    document.getElementById("syncModalBtn")?.addEventListener("click", openSyncModal);
    document.getElementById("syncModalClose")?.addEventListener("click", () => document.getElementById("syncModal")?.classList.add("hidden"));
    document.getElementById("syncModalBackdrop")?.addEventListener("click", () => document.getElementById("syncModal")?.classList.add("hidden"));
    document.getElementById("syncCopyBtn")?.addEventListener("click", async () => {
      const inp = document.getElementById("syncLinkInput");
      if (!inp) return;
      try {
        await navigator.clipboard.writeText(inp.value);
        showPosImportToast("Lien #sync= copié");
      } catch (_) {
        inp.select();
        document.execCommand("copy");
        showPosImportToast("Lien #sync= copié");
      }
    });
    document.getElementById("syncImportBtn")?.addEventListener("click", () => {
      const V = window.PrismV070;
      const inp = document.getElementById("syncImportInput");
      const msg = document.getElementById("syncImportMsg");
      if (!V || !inp) return;
      const res = V.decodeSyncPayload(inp.value);
      if (!res.ok) {
        if (msg) msg.textContent = res.error;
        return;
      }
      applySyncData(res.data);
      if (msg) msg.textContent = "Import réussi !";
      document.getElementById("syncModal")?.classList.add("hidden");
      showPosImportToast("Données locales synchronisées");
    });

    document.getElementById("replayBack50Btn")?.addEventListener("click", () => {
      if (!state.replay.active) return;
      state.replay.index = Math.max(60, state.replay.index - 50);
      renderReplayFrame();
    });
    document.getElementById("derivRefreshBtn")?.addEventListener("click", refreshDerivativesOKX);
    document.getElementById("captureJournalBtn")?.addEventListener("click", captureChartToJournal);
    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape") document.getElementById("syncModal")?.classList.add("hidden");
    });
  }



  // =========================================================================
  // v0.8.0: MODE DÉBUTANT / PRO, LEXIQUE, ONGLET « MES SETUPS »
  // =========================================================================
  let setupPriceLines = [];
  let activePlottedSetupId = null;
  let dailyReadingsCache = { ts: 0, items: [] };
  const livePriceByInst = {};

  function getUiMode() {
    const saved = localStorage.getItem(STORAGE_KEYS.uiMode);
    return saved === "debutant" ? "debutant" : "pro";
  }

  function applyUiMode(mode) {
    const m = mode === "debutant" ? "debutant" : "pro";
    localStorage.setItem(STORAGE_KEYS.uiMode, m);
    document.body.classList.toggle("mode-debutant", m === "debutant");
    const guideBar = document.getElementById("beginnerGuideBar");
    if (guideBar) guideBar.classList.toggle("hidden", m !== "debutant");

    document.querySelectorAll("#modeSwitch .pill").forEach((btn) => {
      btn.classList.toggle("active", btn.dataset.mode === m);
    });

    // If switching to Débutant while on a hidden advanced tab, jump cleanly to "Mes setups"
    if (m === "debutant") {
      const activeTab = document.querySelector(".side-tab.active")?.dataset?.tab;
      if (["lotb", "deriv", "lists", "copilot"].includes(activeTab)) {
        document.querySelector('.side-tab[data-tab="setups"]')?.click();
      }
      // Ensure chart view is active (Bulles OKX hidden in beginner mode)
      const bubbles = document.getElementById("bubblesView");
      if (bubbles && !bubbles.classList.contains("hidden")) {
        document.querySelector('#viewSwitch .pill[data-view="chart"]')?.click();
      }
    }
    setTimeout(() => { window.dispatchEvent(new Event("resize")); }, 50);
  }

  function openGlossaryTerm(termKey) {
    const V8 = window.PrismV080;
    const pop = document.getElementById("glossaryPopover");
    if (!V8 || !pop) return;
    const entry = V8.GLOSSARY_FR[termKey];
    if (!entry) return;
    const t = document.getElementById("glossaryPopTitle");
    const s = document.getElementById("glossaryPopShort");
    const d = document.getElementById("glossaryPopDetail");
    if (t) t.textContent = entry.term;
    if (s) s.textContent = entry.short;
    if (d) d.textContent = entry.detail;
    pop.classList.remove("hidden");
  }

  function getPrivateSetups() {
    try {
      const arr = JSON.parse(localStorage.getItem(STORAGE_KEYS.privateSetups) || "[]");
      return Array.isArray(arr) ? arr : [];
    } catch (_) {
      return [];
    }
  }

  function savePrivateSetups(list) {
    localStorage.setItem(STORAGE_KEYS.privateSetups, JSON.stringify(Array.isArray(list) ? list : []));
    updateSetupsCountBadge();
  }

  function updateSetupsCountBadge() {
    const el = document.getElementById("setupsCountBadge");
    if (el) el.textContent = String(getPrivateSetups().length);
  }

  function escapeHtmlV080(str) {
    return String(str || "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function clearSetupLines() {
    if (candleSeries && setupPriceLines.length) {
      for (const pl of setupPriceLines) {
        try { candleSeries.removePriceLine(pl); } catch (_) {}
      }
    }
    setupPriceLines = [];
    const clrBtn = document.getElementById("setupClearPlotBtn");
    if (clrBtn) clrBtn.classList.toggle("hidden", !activePlottedSetupId);
  }

  function plotSetupOnChart(setup) {
    clearSetupLines();
    if (!setup || !candleSeries) return;
    if (setup.instId !== state.instId) return;

    const zMin = Number(setup.zoneMin);
    const zMax = setup.zoneMax !== null && setup.zoneMax !== undefined ? Number(setup.zoneMax) : null;
    const inv = Number(setup.invalidation);
    const tp = Number(setup.target);

    if (Number.isFinite(zMin) && zMin > 0) {
      setupPriceLines.push(candleSeries.createPriceLine({
        price: zMin,
        color: "#F59E0B",
        lineWidth: 2,
        lineStyle: 1,
        axisLabelVisible: true,
        title: Number.isFinite(zMax) && zMax > 0 ? "SETUP ZONE MIN" : "SETUP ZONE"
      }));
    }
    if (Number.isFinite(zMax) && zMax > 0 && zMax !== zMin) {
      setupPriceLines.push(candleSeries.createPriceLine({
        price: zMax,
        color: "#F59E0B",
        lineWidth: 1,
        lineStyle: 1,
        axisLabelVisible: true,
        title: "SETUP ZONE MAX"
      }));
    }
    if (Number.isFinite(inv) && inv > 0) {
      setupPriceLines.push(candleSeries.createPriceLine({
        price: inv,
        color: "#FB7185",
        lineWidth: 2,
        lineStyle: 3,
        axisLabelVisible: true,
        title: "SETUP INVAL."
      }));
    }
    if (Number.isFinite(tp) && tp > 0) {
      setupPriceLines.push(candleSeries.createPriceLine({
        price: tp,
        color: "#34D399",
        lineWidth: 2,
        lineStyle: 3,
        axisLabelVisible: true,
        title: "SETUP OBJ."
      }));
    }
    const clrBtn = document.getElementById("setupClearPlotBtn");
    if (clrBtn) clrBtn.classList.remove("hidden");
  }

  function getWatchedSetupPairs() {
    let favs = [];
    try { favs = JSON.parse(localStorage.getItem(STORAGE_KEYS.favorites) || "[]"); } catch (_) {}
    const merged = [state.instId, ...CORE_ASSETS, ...(Array.isArray(favs) ? favs : []), "ETH-USDT-SWAP", "SOL-USDT-SWAP"];
    const uniq = [];
    for (const p of merged) {
      if (typeof p === "string" && p.includes("-") && !uniq.includes(p)) uniq.push(p);
      if (uniq.length >= 5) break;
    }
    return uniq;
  }

  async function refreshDailyReading(force) {
    const V8 = window.PrismV080;
    const container = document.getElementById("dailyReadingList");
    if (!V8 || !container) return;

    const now = Date.now();
    if (!force && dailyReadingsCache.items.length > 0 && (now - dailyReadingsCache.ts) < 60000) {
      renderDailyReadingCards(dailyReadingsCache.items);
      return;
    }

    container.innerHTML = '<div class="daily-empty">Chargement de la lecture factuelle OKX…</div>';
    const pairs = getWatchedSetupPairs();

    const results = await Promise.all(pairs.map(async (instId) => {
      try {
        if (instId === state.instId && state.mtf && state.mtf["4H"]?.length && state.mtf["1H"]?.length && state.mtf["15m"]?.length) {
          const reading = V8.computeDailyReading({
            instId,
            candles4H: state.mtf["4H"],
            candles1H: state.mtf["1H"],
            candles15m: state.mtf["15m"],
            ticker: state.ticker,
            funding: state.funding,
            nowMs: now
          });
          if (Number.isFinite(reading.lastPrice)) livePriceByInst[instId] = reading.lastPrice;
          return reading;
        }
        const [c4h, c1h, c15, tk, fund] = await Promise.all([
          fetchOkxCandles(instId, "4H", 1).catch(() => []),
          fetchOkxCandles(instId, "1H", 1).catch(() => []),
          fetchOkxCandles(instId, "15m", 1).catch(() => []),
          fetchOkxTicker(instId).catch(() => null),
          fetchOkxFunding(instId).catch(() => null)
        ]);
        const reading = V8.computeDailyReading({
          instId,
          candles4H: c4h,
          candles1H: c1h,
          candles15m: c15,
          ticker: tk,
          funding: fund,
          nowMs: now
        });
        if (Number.isFinite(reading.lastPrice)) livePriceByInst[instId] = reading.lastPrice;
        return reading;
      } catch (_) {
        return null;
      }
    }));

    const items = results.filter(Boolean);
    dailyReadingsCache = { ts: Date.now(), items };
    renderDailyReadingCards(items);
    renderPrivateSetupsList();
  }

  function renderDailyReadingCards(items) {
    const V8 = window.PrismV080;
    const container = document.getElementById("dailyReadingList");
    if (!V8 || !container) return;
    if (!items || !items.length) {
      container.innerHTML = '<div class="daily-empty">Impossible de charger les données OKX pour le moment. Clique sur « Actualiser ».</div>';
      return;
    }

    const tfClass = (t) => t === "Haussier" ? "bull" : (t === "Baissier" ? "bear" : "");
    container.innerHTML = items.map((r) => {
      const px = r.lastPrice !== null ? V8.formatSmartPrice(r.lastPrice) : "—";
      return `<div class="daily-card" data-inst="${escapeHtmlV080(r.instId)}">
        <div class="daily-card-head">
          <div class="daily-pair">
            <span>${escapeHtmlV080(r.symbol)}</span>
            <span class="daily-price">${escapeHtmlV080(px)}</span>
          </div>
          <span class="status-tag ${escapeHtmlV080(r.readabilityClass)}">${escapeHtmlV080(r.readability)}</span>
        </div>
        <div class="daily-tf-row">
          <span class="tf-chip ${tfClass(r.trends["4H"])}">4H : ${escapeHtmlV080(r.trends["4H"])}</span>
          <span class="tf-chip ${tfClass(r.trends["1H"])}">1H : ${escapeHtmlV080(r.trends["1H"])}</span>
          <span class="tf-chip ${tfClass(r.trends["15m"])}">15m : ${escapeHtmlV080(r.trends["15m"])}</span>
        </div>
        <ul class="daily-lines">
          ${r.summaryLines.map(line => "<li>" + escapeHtmlV080(line) + "</li>").join("")}
        </ul>
        <div class="daily-actions">
          <button type="button" class="btn-mini primary daily-prefill-btn" data-inst="${escapeHtmlV080(r.instId)}">Pré-remplir un scénario</button>
          <button type="button" class="btn-mini daily-chart-btn" data-inst="${escapeHtmlV080(r.instId)}">Voir le graphique</button>
        </div>
      </div>`;
    }).join("");

    container.querySelectorAll(".daily-chart-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        const inst = btn.dataset.inst;
        if (inst) loadAssetAndTimeframe(inst, state.tf);
      });
    });

    container.querySelectorAll(".daily-prefill-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        const inst = btn.dataset.inst;
        const item = items.find(x => x.instId === inst);
        if (!item) return;
        prefillSetupFormFromReading(item);
      });
    });
  }

  function prefillSetupFormFromReading(reading) {
    const V8 = window.PrismV080;
    if (!V8 || !reading) return;
    const isBear = reading.trends["4H"] === "Baissier" && reading.trends["1H"] === "Baissier";
    const dir = isBear ? "BAISSIER" : "HAUSSIER";
    const px = reading.lastPrice;
    const low = reading.levels.lowZone;
    const high = reading.levels.highZone;

    const setVal = (id, val) => {
      const el = document.getElementById(id);
      if (el) el.value = val;
    };

    setVal("setupEditId", "");
    setVal("setupInstInput", reading.instId);
    setVal("setupDirInput", dir);
    if (Number.isFinite(px)) {
      setVal("setupZoneMinInput", V8.formatSmartPrice(px));
      setVal("setupZoneMaxInput", "");
      if (dir === "HAUSSIER") {
        const inv = Number.isFinite(reading.levels.invalidationBull) && reading.levels.invalidationBull < px
          ? reading.levels.invalidationBull : px * 0.97;
        const tp = Number.isFinite(high) && high > px ? high : px * 1.06;
        setVal("setupInvInput", V8.formatSmartPrice(inv));
        setVal("setupTargetInput", V8.formatSmartPrice(tp));
      } else {
        const inv = Number.isFinite(reading.levels.invalidationBear) && reading.levels.invalidationBear > px
          ? reading.levels.invalidationBear : px * 1.03;
        const tp = Number.isFinite(low) && low < px ? low : px * 0.94;
        setVal("setupInvInput", V8.formatSmartPrice(inv));
        setVal("setupTargetInput", V8.formatSmartPrice(tp));
      }
    }
    setVal("setupNoteInput", "Pré-rempli depuis niveaux 4H observés — à ajuster");
    document.getElementById("setupFormTitle").textContent = "Nouveau scénario privé";
    document.getElementById("setupCancelEditBtn")?.classList.add("hidden");
    updateSetupFormPreview();
    document.getElementById("privateSetupFormCard")?.scrollIntoView({ behavior: "smooth", block: "start" });
  }

  function readSetupFormDraft() {
    let inst = String(document.getElementById("setupInstInput")?.value || state.instId).trim().toUpperCase();
    if (inst && !inst.includes("-")) inst = inst + "-USDT-SWAP";
    return {
      id: document.getElementById("setupEditId")?.value || "",
      instId: inst,
      direction: document.getElementById("setupDirInput")?.value || "HAUSSIER",
      zoneMin: document.getElementById("setupZoneMinInput")?.value,
      zoneMax: document.getElementById("setupZoneMaxInput")?.value,
      invalidation: document.getElementById("setupInvInput")?.value,
      target: document.getElementById("setupTargetInput")?.value,
      riskBudgetEur: document.getElementById("setupRiskInput")?.value || 50,
      note: document.getElementById("setupNoteInput")?.value || ""
    };
  }

  function updateSetupFormPreview() {
    const V8 = window.PrismV080;
    if (!V8) return;
    const draft = readSetupFormDraft();
    const m = V8.computePrivateSetupMetrics(draft, {
      ceilingEur: 100,
      existingPositions: getSavedPositions()
    });

    const setT = (id, txt) => { const el = document.getElementById(id); if (el) el.textContent = txt; };
    setT("setupPrevStopDist", m.stopDistPct !== null ? m.stopDistPct.toFixed(2) + " %" : "—");
    setT("setupPrevMaxSize", m.maxPositionNotionalEur !== null
      ? (m.maxPositionNotionalEur.toFixed(0) + " € (" + m.maxPositionUnits.toFixed(m.maxPositionUnits >= 10 ? 1 : 4) + " u.)")
      : "—");
    setT("setupPrevRr", m.rr !== null ? "1 : " + m.rr.toFixed(2) : "—");

    const setPill = (id, chk, shortLabel) => {
      const el = document.getElementById(id);
      if (!el || !chk) return;
      el.className = "chk-pill " + chk.status;
      el.title = chk.label;
      el.textContent = shortLabel;
    };
    setPill("setupChkRisk", m.checks.risk, "Risque : " + (m.checks.risk.status === "ok" ? "OK" : "> 100 €"));
    setPill("setupChkRr", m.checks.rr, m.rr !== null ? "R/R 1:" + m.rr.toFixed(1) : "R/R n.d.");
    setPill("setupChkCoh", m.checks.coherence, m.coherent ? "Cohérent" : "À vérifier");
    setPill("setupChkCorr", m.checks.correlation, m.checks.correlation.status === "ok" ? "Exposition OK" : "Exposition !");

    const badge = document.getElementById("setupFormGlobalBadge");
    if (badge) {
      badge.textContent = m.globalLabel;
      badge.className = "status-tag " + (m.globalStatus === "ok" ? "bull" : (m.globalStatus === "danger" ? "bear" : (m.globalStatus === "warn" ? "warn" : "neutral")));
    }
  }

  function renderPrivateSetupsList() {
    const V8 = window.PrismV080;
    const listEl = document.getElementById("privateSetupsList");
    if (!V8 || !listEl) return;
    const setups = getPrivateSetups();
    updateSetupsCountBadge();

    if (!setups.length) {
      listEl.innerHTML = '<div class="daily-empty">Aucun scénario privé enregistré. Utilise le formulaire ci-dessus ou le bouton « Pré-remplir » d\'une lecture du jour.</div>';
      return;
    }

    const activePx = state.ticker && Number.isFinite(Number(state.ticker.last))
      ? Number(state.ticker.last)
      : (state.candles.length ? state.candles[state.candles.length - 1].close : NaN);
    if (Number.isFinite(activePx)) livePriceByInst[state.instId] = activePx;

    const existingPos = getSavedPositions();
    listEl.innerHTML = setups.map((s) => {
      const m = V8.computePrivateSetupMetrics(s, { ceilingEur: 100, existingPositions: existingPos });
      const curPx = livePriceByInst[s.instId];
      const prox = V8.computeSetupProximity(s, curPx);
      const isPlotted = activePlottedSetupId === s.id;
      const dirTag = s.direction === "BAISSIER"
        ? '<span class="status-tag bear">Baissier</span>'
        : '<span class="status-tag bull">Haussier</span>';
      const zoneTxt = (Number.isFinite(Number(s.zoneMax)) && Number(s.zoneMax) > 0)
        ? V8.formatSmartPrice(Number(s.zoneMin)) + " – " + V8.formatSmartPrice(Number(s.zoneMax))
        : V8.formatSmartPrice(Number(s.zoneMin));

      return `<div class="setup-item ${isPlotted ? "plotted" : ""}" data-id="${escapeHtmlV080(s.id)}">
        <div class="setup-item-head">
          <div class="setup-item-title">
            <span>${escapeHtmlV080(s.instId.replace("-USDT-SWAP", ""))}</span>
            ${dirTag}
          </div>
          <span class="prox-badge ${escapeHtmlV080(prox.status)}">${escapeHtmlV080(prox.label)}</span>
        </div>
        <div class="setup-metrics-grid">
          <div><span>Zone</span><strong>${escapeHtmlV080(zoneTxt)}</strong></div>
          <div><span>Invalidation</span><strong>${escapeHtmlV080(V8.formatSmartPrice(Number(s.invalidation)))}</strong></div>
          <div><span>Objectif</span><strong>${escapeHtmlV080(V8.formatSmartPrice(Number(s.target)))}</strong></div>
          <div><span>Budget risque</span><strong>${escapeHtmlV080(String(s.riskBudgetEur))} €</strong></div>
          <div><span>Taille max</span><strong>${m.maxPositionNotionalEur !== null ? m.maxPositionNotionalEur.toFixed(0) + " €" : "—"}</strong></div>
          <div><span>R/R · Contrôle</span><strong>${m.rr !== null ? "1:" + m.rr.toFixed(2) : "—"} · ${m.okCount}/4</strong></div>
        </div>
        ${s.note ? '<p class="setup-note">' + escapeHtmlV080(s.note) + "</p>" : ""}
        <div class="setup-item-actions">
          <button type="button" class="btn-mini primary setup-plot-btn" data-id="${escapeHtmlV080(s.id)}">${isPlotted ? "Masquer du graphique" : "Tracer sur le graphique"}</button>
          <button type="button" class="btn-mini setup-edit-btn" data-id="${escapeHtmlV080(s.id)}">Modifier</button>
          <button type="button" class="btn-mini danger setup-del-btn" data-id="${escapeHtmlV080(s.id)}">Supprimer</button>
        </div>
      </div>`;
    }).join("");

    listEl.querySelectorAll(".setup-plot-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        const id = btn.dataset.id;
        if (activePlottedSetupId === id) {
          activePlottedSetupId = null;
          clearSetupLines();
          renderPrivateSetupsList();
          return;
        }
        const setup = getPrivateSetups().find(x => x.id === id);
        if (!setup) return;
        activePlottedSetupId = id;
        if (setup.instId !== state.instId) {
          loadAssetAndTimeframe(setup.instId, state.tf);
        } else {
          plotSetupOnChart(setup);
        }
        renderPrivateSetupsList();
        showPosImportToast("Scénario tracé sur le graphique");
      });
    });

    listEl.querySelectorAll(".setup-edit-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        const setup = getPrivateSetups().find(x => x.id === btn.dataset.id);
        if (!setup) return;
        const setVal = (id, v) => { const el = document.getElementById(id); if (el) el.value = v; };
        setVal("setupEditId", setup.id);
        setVal("setupInstInput", setup.instId);
        setVal("setupDirInput", setup.direction);
        setVal("setupZoneMinInput", setup.zoneMin);
        setVal("setupZoneMaxInput", setup.zoneMax ?? "");
        setVal("setupInvInput", setup.invalidation);
        setVal("setupTargetInput", setup.target);
        setVal("setupRiskInput", setup.riskBudgetEur);
        setVal("setupNoteInput", setup.note || "");
        document.getElementById("setupFormTitle").textContent = "Modifier le scénario privé";
        document.getElementById("setupCancelEditBtn")?.classList.remove("hidden");
        updateSetupFormPreview();
        document.getElementById("privateSetupFormCard")?.scrollIntoView({ behavior: "smooth", block: "start" });
      });
    });

    listEl.querySelectorAll(".setup-del-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        const id = btn.dataset.id;
        const next = getPrivateSetups().filter(x => x.id !== id);
        if (activePlottedSetupId === id) {
          activePlottedSetupId = null;
          clearSetupLines();
        }
        savePrivateSetups(next);
        renderPrivateSetupsList();
      });
    });
  }

  window.__prismUpdateV080OnAssetLoad = function () {
    const instInput = document.getElementById("setupInstInput");
    if (instInput && !document.getElementById("setupEditId")?.value) {
      instInput.value = state.instId;
    }
    if (state.ticker && Number.isFinite(Number(state.ticker.last))) {
      livePriceByInst[state.instId] = Number(state.ticker.last);
    }
    if (activePlottedSetupId) {
      const setup = getPrivateSetups().find(x => x.id === activePlottedSetupId);
      if (setup && setup.instId === state.instId) {
        plotSetupOnChart(setup);
      } else {
        clearSetupLines();
      }
    }
    renderPrivateSetupsList();
  };

  function initV080Bindings() {
    // 1. Mode Débutant / Pro toggle
    document.querySelectorAll("#modeSwitch .pill").forEach((btn) => {
      btn.addEventListener("click", () => applyUiMode(btn.dataset.mode));
    });
    applyUiMode(getUiMode());

    // 2. Beginner 3-step guided buttons
    document.querySelectorAll(".step-chip").forEach((btn) => {
      btn.addEventListener("click", () => {
        const step = btn.dataset.guideStep;
        document.querySelector('.side-tab[data-tab="setups"]')?.click();
        if (step === "1" || step === "2") {
          document.getElementById("dailyReadingCard")?.scrollIntoView({ behavior: "smooth", block: "start" });
        } else if (step === "3") {
          document.getElementById("privateSetupFormCard")?.scrollIntoView({ behavior: "smooth", block: "start" });
          document.getElementById("setupRiskInput")?.focus();
        }
      });
    });

    // 3. Glossary pills & inline terms
    document.addEventListener("click", (e) => {
      const pill = e.target.closest(".glossary-pill, .inline-term");
      if (pill && pill.dataset.term) {
        e.preventDefault();
        openGlossaryTerm(pill.dataset.term);
        return;
      }
      const pop = document.getElementById("glossaryPopover");
      if (pop && !pop.classList.contains("hidden") && !pop.contains(e.target)) {
        pop.classList.add("hidden");
      }
    });
    document.getElementById("glossaryPopClose")?.addEventListener("click", () => {
      document.getElementById("glossaryPopover")?.classList.add("hidden");
    });
    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape") document.getElementById("glossaryPopover")?.classList.add("hidden");
    });

    // 4. Tab "Mes setups" activation & refresh
    document.querySelector('.side-tab[data-tab="setups"]')?.addEventListener("click", () => {
      refreshDailyReading(false);
      updateSetupFormPreview();
      renderPrivateSetupsList();
    });
    document.getElementById("dailyReadingRefreshBtn")?.addEventListener("click", () => refreshDailyReading(true));
    document.getElementById("setupClearPlotBtn")?.addEventListener("click", () => {
      activePlottedSetupId = null;
      clearSetupLines();
      renderPrivateSetupsList();
    });

    // 5. Private setup form live preview & submit
    const form = document.getElementById("privateSetupForm");
    if (form) {
      form.addEventListener("input", updateSetupFormPreview);
      form.addEventListener("change", updateSetupFormPreview);
      form.addEventListener("submit", (e) => {
        e.preventDefault();
        const V8 = window.PrismV080;
        if (!V8) return;
        const draft = readSetupFormDraft();
        const normalized = V8.normalizePrivateSetup(draft);
        if (!Number.isFinite(normalized.zoneMin) || !Number.isFinite(normalized.invalidation) || !Number.isFinite(normalized.target)) {
          showPosImportToast("Renseigne la zone, l'invalidation et l'objectif");
          return;
        }
        const list = getPrivateSetups();
        const idx = draft.id ? list.findIndex(x => x.id === draft.id) : -1;
        if (idx >= 0) {
          normalized.id = draft.id;
          list[idx] = normalized;
        } else {
          list.unshift(normalized);
        }
        savePrivateSetups(list);
        form.reset();
        document.getElementById("setupEditId").value = "";
        document.getElementById("setupInstInput").value = state.instId;
        document.getElementById("setupRiskInput").value = "50";
        document.getElementById("setupFormTitle").textContent = "Nouveau scénario privé";
        document.getElementById("setupCancelEditBtn")?.classList.add("hidden");
        updateSetupFormPreview();
        renderPrivateSetupsList();
        if (activePlottedSetupId === normalized.id && normalized.instId === state.instId) {
          plotSetupOnChart(normalized);
        }
        showPosImportToast("Scénario privé enregistré en local");
      });
    }

    document.getElementById("setupCancelEditBtn")?.addEventListener("click", () => {
      document.getElementById("privateSetupForm")?.reset();
      document.getElementById("setupEditId").value = "";
      document.getElementById("setupInstInput").value = state.instId;
      document.getElementById("setupRiskInput").value = "50";
      document.getElementById("setupFormTitle").textContent = "Nouveau scénario privé";
      document.getElementById("setupCancelEditBtn")?.classList.add("hidden");
      updateSetupFormPreview();
    });

    updateSetupsCountBadge();
    updateSetupFormPreview();
    renderPrivateSetupsList();
  }



  // =========================================================================
  // v0.9.0 — ONGLET ANALYSES (FICHE CRYPTO, SANTÉ PORTEFEUILLE, POSITIONS)
  // =========================================================================
  let analysisTargetInst = null;
  let latestCryptoAnalysis = null;
  let latestPositionsDiagnostics = [];
  let latestPortfolioHealth = null;
  let analysisReqSeq = 0;
  let posDiagReqSeq = 0;

  async function copyTextWithFallback(text, btnEl, defaultLabel) {
    if (!text) return;
    let copied = false;
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(text);
        copied = true;
      }
    } catch (_) {
      copied = false;
    }
    if (!copied) {
      try {
        const ta = document.createElement("textarea");
        ta.value = text;
        ta.setAttribute("readonly", "");
        ta.style.position = "fixed";
        ta.style.left = "-9999px";
        document.body.appendChild(ta);
        ta.select();
        copied = document.execCommand("copy");
        document.body.removeChild(ta);
      } catch (_) {
        copied = false;
      }
    }
    if (btnEl) {
      btnEl.textContent = copied ? "✓ Copié" : "Copie manuelle";
      setTimeout(() => { btnEl.textContent = defaultLabel; }, 1800);
    }
    if (copied && typeof showPosImportToast === "function") {
      showPosImportToast("Copié dans le presse-papiers");
    }
  }

  function getAnalysisPairChoices() {
    const defaults = ["BTC-USDT-SWAP", "ENA-USDT-SWAP", "XRP-USDT-SWAP", "ETH-USDT-SWAP", "SOL-USDT-SWAP"];
    let favs = [];
    try { favs = JSON.parse(localStorage.getItem(STORAGE_KEYS.favorites) || "[]"); } catch (_) {}
    const posKeys = Object.keys(getSavedPositions() || {});
    const all = [state.instId, ...defaults, ...(Array.isArray(favs) ? favs : []), ...posKeys]
      .filter((s) => typeof s === "string" && s.trim().length > 0)
      .map((s) => s.trim().toUpperCase());
    return Array.from(new Set(all)).slice(0, 10);
  }

  function renderAnalysisPairPills() {
    const bar = document.getElementById("analysisPairPills");
    if (!bar) return;
    const target = analysisTargetInst || state.instId;
    const choices = getAnalysisPairChoices();
    bar.innerHTML = choices.map((inst) => {
      const sym = inst.split("-")[0];
      const active = inst === target ? " active" : "";
      return `<button type="button" class="analysis-pair-pill${active}" data-inst="${escapeHtmlV080(inst)}">${escapeHtmlV080(sym)}</button>`;
    }).join("");
  }

  async function refreshCryptoAnalysis(instOverride) {
    const V9 = window.PrismV090;
    const body = document.getElementById("cryptoAnalysisBody");
    if (!V9 || !body) return;

    const instId = (instOverride || analysisTargetInst || state.instId || "BTC-USDT-SWAP").toUpperCase();
    analysisTargetInst = instId;
    renderAnalysisPairPills();

    const seq = ++analysisReqSeq;
    body.innerHTML = '<div class="daily-empty">Chargement de la fiche OKX pour ' + escapeHtmlV080(instId.split("-")[0]) + '…</div>';

    const isSwap = instId.endsWith("-SWAP");
    try {
      const [c4h, c1h, c15, ticker, funding, oiResp, bookResp, bookCtVal] = await Promise.all([
        fetchOkxCandles(instId, "4H", 1).catch(() => []),
        fetchOkxCandles(instId, "1H", 1).catch(() => []),
        fetchOkxCandles(instId, "15m", 1).catch(() => []),
        fetchOkxTicker(instId).catch(() => null),
        isSwap ? fetchOkxFunding(instId).catch(() => null) : Promise.resolve(null),
        isSwap ? fetch(`${OKX_REST}/public/open-interest?instType=SWAP&instId=${encodeURIComponent(instId)}`).then((r) => r.json()).catch(() => null) : Promise.resolve(null),
        fetch(`${OKX_REST}/market/books?instId=${encodeURIComponent(instId)}&sz=20`).then((r) => r.json()).catch(() => null),
        // Correctif ctVal v02 : spécification { ctVal, ctMult } pour tout dérivé, null si indisponible.
        getOkxContractSpec(instId)
      ]);
      if (seq !== analysisReqSeq) return;

      const openInterest = (oiResp && oiResp.code === "0" && Array.isArray(oiResp.data) && oiResp.data[0]) ? oiResp.data[0] : null;
      const orderBook = (bookResp && bookResp.code === "0" && Array.isArray(bookResp.data) && bookResp.data[0]) ? bookResp.data[0] : null;

      const a = V9.computeCryptoAnalysis({
        instId,
        candles4H: c4h,
        candles1H: c1h,
        candles15m: c15,
        ticker,
        funding,
        openInterest,
        orderBook,
        ctVal: bookCtVal ? bookCtVal.ctVal : null,
        ctMult: bookCtVal ? bookCtVal.ctMult : null,
        nowMs: Date.now()
      });
      latestCryptoAnalysis = a;

      const tfClass = (t) => t === "Haussier" ? "bull" : (t === "Baissier" ? "bear" : "");
      const chgCls = a.change24hPct !== null ? (a.change24hPct >= 0 ? "up" : "down") : "";
      const chgTxt = a.change24hPct !== null ? ((a.change24hPct >= 0 ? "+" : "") + V9.formatFrNum(a.change24hPct, 2) + " % / 24h") : "";
      const rangePct = a.levels4H.rangePositionPct !== null ? Math.round(a.levels4H.rangePositionPct) : null;
      const fTxt = a.derivatives.fundingRatePct !== null
        ? ((a.derivatives.fundingRatePct >= 0 ? "+" : "") + V9.formatFrNum(a.derivatives.fundingRatePct, 4) + " %")
        : (a.isSwap ? "n.d." : "Spot");
      const oiTxt = a.derivatives.oiUsd !== null
        ? V9.formatCompactUsd(a.derivatives.oiUsd)
        : (a.derivatives.oiContracts !== null ? V9.formatFrNum(a.derivatives.oiContracts, 0) + " cts" : (a.isSwap ? "n.d." : "Spot"));
      const ob = a.derivatives.orderBook;
      const wallsHtml = ob && ob.valid
        ? `<div class="analysis-walls-grid">
            <div class="analysis-wall-col">
              <h4>Murs Bid (${Math.round(ob.bidPct)} %)</h4>
              ${ob.topBids.map((w) => `<div class="analysis-wall-row bid"><span>${escapeHtmlV080(V9.formatSmartPrice(w.price))}</span><strong>${escapeHtmlV080(fmtBookNotionalUsd(w.notional))}</strong></div>`).join("")}
            </div>
            <div class="analysis-wall-col">
              <h4>Murs Ask (${Math.round(ob.askPct)} %)</h4>
              ${ob.topAsks.map((w) => `<div class="analysis-wall-row ask"><span>${escapeHtmlV080(V9.formatSmartPrice(w.price))}</span><strong>${escapeHtmlV080(fmtBookNotionalUsd(w.notional))}</strong></div>`).join("")}
            </div>
          </div>`
        : "";

      body.innerHTML = `
        <div class="analysis-header-row">
          <div class="analysis-title-block">
            <span class="analysis-symbol">${escapeHtmlV080(a.symbol)}</span>
            <span class="analysis-price">${escapeHtmlV080(V9.formatSmartPrice(a.lastPrice))}</span>
            ${chgTxt ? `<span class="analysis-chg ${chgCls}">${escapeHtmlV080(chgTxt)}</span>` : ""}
          </div>
          <span class="status-tag ${escapeHtmlV080(a.alignmentClass)}">${escapeHtmlV080(a.alignment)}</span>
        </div>

        <div class="daily-tf-row" style="margin-bottom:10px;">
          <span class="tf-chip ${tfClass(a.trends["4H"])}">4H : ${escapeHtmlV080(a.trends["4H"])}</span>
          <span class="tf-chip ${tfClass(a.trends["1H"])}">1H : ${escapeHtmlV080(a.trends["1H"])}</span>
          <span class="tf-chip ${tfClass(a.trends["15m"])}">15m : ${escapeHtmlV080(a.trends["15m"])}</span>
        </div>

        <div class="analysis-summary-box">
          <div class="analysis-summary-title">Synthèse en français clair · ${escapeHtmlV080(a.updatedParis)}</div>
          <ul class="analysis-summary-list">
            ${a.summaryLines.map((l) => `<li>${escapeHtmlV080(l)}</li>`).join("")}
          </ul>
        </div>
        ${typeof buildAnalysisFlowLineHtml === "function" ? buildAnalysisFlowLineHtml(a.instId) : ""}

        <div class="analysis-kpi-grid">
          <div class="analysis-kpi-box">
            <div class="analysis-kpi-lbl">Volume 15m vs moy. 20</div>
            <div class="analysis-kpi-val">${a.volume.ratio !== null ? escapeHtmlV080(V9.formatFrNum(a.volume.ratio, 2) + "×") : "n.d."}</div>
            <div class="analysis-kpi-sub">${escapeHtmlV080(a.volume.label)}</div>
          </div>
          <div class="analysis-kpi-box">
            <div class="analysis-kpi-lbl">Volatilité</div>
            <div class="analysis-kpi-val">${escapeHtmlV080(a.volatility.level)}</div>
            <div class="analysis-kpi-sub">${a.volatility.amplitude24hPct !== null ? "Amp. 24h : " + escapeHtmlV080(V9.formatFrNum(a.volatility.amplitude24hPct, 1) + " %") : (a.volatility.atrPct !== null ? "ATR 1H : " + escapeHtmlV080(V9.formatFrNum(a.volatility.atrPct, 2) + " %") : "—")}</div>
          </div>
          <div class="analysis-kpi-box">
            <div class="analysis-kpi-lbl">Funding OKX</div>
            <div class="analysis-kpi-val">${escapeHtmlV080(fTxt)}</div>
            <div class="analysis-kpi-sub">${a.isSwap ? "Prochain : " + escapeHtmlV080(a.derivatives.nextFundingParis) : "Paire Spot"}</div>
          </div>
          <div class="analysis-kpi-box">
            <div class="analysis-kpi-lbl">Open Interest &amp; Carnet</div>
            <div class="analysis-kpi-val">${escapeHtmlV080(oiTxt)}</div>
            <div class="analysis-kpi-sub">${ob && ob.valid ? escapeHtmlV080(ob.dominance) : "Carnet n.d."}</div>
          </div>
        </div>

        ${rangePct !== null ? `
        <div class="analysis-kpi-box" style="margin-bottom:8px;">
          <div class="analysis-kpi-lbl">Niveaux clés observés (range 4H) · Prix à <strong>${rangePct} %</strong> du range</div>
          <div class="range-bar-wrap">
            <div class="range-bar-track"><div class="range-bar-fill" style="width:${rangePct}%;"></div></div>
            <div class="range-bar-labels">
              <span>Bas 4H : ${escapeHtmlV080(V9.formatSmartPrice(a.levels4H.low))}</span>
              <span>Haut 4H : ${escapeHtmlV080(V9.formatSmartPrice(a.levels4H.high))}</span>
            </div>
          </div>
        </div>` : ""}
        ${wallsHtml}
      `;
    } catch (_) {
      if (seq !== analysisReqSeq) return;
      body.innerHTML = '<div class="daily-empty">Impossible de charger les données OKX pour le moment. Clique sur « Actualiser ».</div>';
    }
  }

  function updateAnalysesPosBadge() {
    const map = getSavedPositions() || {};
    const count = Object.values(map).filter((p) => p && Number.isFinite(Number(p.entry)) && Number(p.entry) > 0).length;
    const badge = document.getElementById("analysesPosBadge");
    if (badge) badge.textContent = String(count);
  }

  async function refreshPositionsDiagnostics() {
    const V9 = window.PrismV090;
    const healthBody = document.getElementById("portfolioHealthBody");
    const riskBadge = document.getElementById("portfolioRiskBadge");
    const listEl = document.getElementById("positionsDiagList");
    if (!V9 || !healthBody || !listEl) return;

    updateAnalysesPosBadge();
    const map = getSavedPositions() || {};
    const entries = Object.entries(map)
      .map(([instId, pos]) => Object.assign({}, pos, { instId: (pos && pos.instId) || instId }))
      .filter((p) => p && Number.isFinite(Number(p.entry)) && Number(p.entry) > 0);

    const seq = ++posDiagReqSeq;
    if (entries.length === 0) {
      latestPositionsDiagnostics = [];
      latestPortfolioHealth = V9.computePortfolioHealth([], { ceilingEur: 100 });
      if (riskBadge) {
        riskBadge.textContent = "Aucune position";
        riskBadge.className = "status-tag neutral";
      }
      healthBody.innerHTML = `
        <div class="portfolio-empty-cta">
          <div>Aucune position ouverte enregistrée en local sur cet appareil.</div>
          <button type="button" id="jumpAddPositionBtn" class="btn-primary">+ Enregistrer une position</button>
        </div>
      `;
      listEl.innerHTML = '<div class="daily-empty">Enregistre une position dans l’onglet Garde-fou pour afficher son diagnostic en direct.</div>';
      document.getElementById("jumpAddPositionBtn")?.addEventListener("click", () => {
        document.querySelector('.side-tab[data-tab="guard"]')?.click();
        setTimeout(() => document.getElementById("posEntry")?.focus(), 80);
      });
      return;
    }

    listEl.innerHTML = '<div class="daily-empty">Calcul du diagnostic en direct sur OKX…</div>';

    const diagnostics = await Promise.all(entries.map(async (pos) => {
      const instId = String(pos.instId || "").toUpperCase();
      const isSwap = instId.endsWith("-SWAP");
      const [ticker, c4h, c1h, c15, funding] = await Promise.all([
        fetchOkxTicker(instId).catch(() => null),
        fetchOkxCandles(instId, "4H", 1).catch(() => []),
        fetchOkxCandles(instId, "1H", 1).catch(() => []),
        fetchOkxCandles(instId, "15m", 1).catch(() => []),
        isSwap ? fetchOkxFunding(instId).catch(() => null) : Promise.resolve(null)
      ]);
      const lastPrice = ticker && Number.isFinite(Number(ticker.last))
        ? Number(ticker.last)
        : (c15.length ? Number(c15[c15.length - 1].close) : null);
      const trends = {
        "4H": V9.detectCandleTrend(c4h),
        "1H": V9.detectCandleTrend(c1h),
        "15m": V9.detectCandleTrend(c15)
      };
      const fundingRate = funding ? Number(funding.fundingRate ?? funding.rate) : null;
      const nextFundingTime = funding ? Number(funding.fundingTime ?? funding.nextFundingTime ?? funding.nextTime) : null;

      return V9.computePositionDiagnostic(pos, { lastPrice, trends, fundingRate, nextFundingTime }, { ceilingEur: 100 });
    }));

    if (seq !== posDiagReqSeq) return;

    latestPositionsDiagnostics = diagnostics;
    const health = V9.computePortfolioHealth(diagnostics, { ceilingEur: 100 });
    latestPortfolioHealth = health;

    if (riskBadge) {
      riskBadge.textContent = health.riskStatus;
      riskBadge.className = "status-tag " + health.riskStatusClass;
    }

    const totalPnlTxt = health.totalPnlUsdc !== null
      ? ((health.totalPnlUsdc >= 0 ? "+" : "") + V9.formatFrNum(health.totalPnlUsdc, 2) + " USDC")
      : "n.d.";
    const totalPnlCls = health.totalPnlUsdc !== null ? (health.totalPnlUsdc >= 0 ? "up" : "down") : "";
    const fund24Txt = (health.funding24hUsdc >= 0 ? "+" : "") + V9.formatFrNum(health.funding24hUsdc, 2) + " USDC";
    const fund24Sub = health.funding24hUsdc < 0 ? "Coût estimé (payé)" : (health.funding24hUsdc > 0 ? "Crédit estimé (reçu)" : "Neutre");

    healthBody.innerHTML = `
      <div class="portfolio-health-grid">
        <div class="analysis-kpi-box">
          <div class="analysis-kpi-lbl">Positions ouvertes</div>
          <div class="analysis-kpi-val">${health.positionCount} (${health.longCount} L / ${health.shortCount} S)</div>
          <div class="analysis-kpi-sub">Marge : ${escapeHtmlV080(V9.formatFrNum(health.totalMarginUsdc, 2))} USDC</div>
        </div>
        <div class="analysis-kpi-box">
          <div class="analysis-kpi-lbl">Exposition notionnelle</div>
          <div class="analysis-kpi-val">${escapeHtmlV080(V9.formatFrNum(health.totalNotionalUsdc, 2))} USDC</div>
          <div class="analysis-kpi-sub">Latent : <span class="analysis-chg ${totalPnlCls}">${escapeHtmlV080(totalPnlTxt)}</span></div>
        </div>
        <div class="analysis-kpi-box">
          <div class="analysis-kpi-lbl">Risque cumulé au stop</div>
          <div class="analysis-kpi-val">${escapeHtmlV080(V9.formatFrNum(health.totalRiskUsdc, 2))} USDC / ${health.ceilingEur} €</div>
          <div class="analysis-kpi-sub">${Math.round(health.riskPctOfCeiling)} % du plafond</div>
        </div>
        <div class="analysis-kpi-box">
          <div class="analysis-kpi-lbl">Funding estimé / 24 h</div>
          <div class="analysis-kpi-val">${escapeHtmlV080(fund24Txt)}</div>
          <div class="analysis-kpi-sub">${escapeHtmlV080(fund24Sub)}</div>
        </div>
      </div>
      <ul class="portfolio-corr-list">
        ${health.correlationNotes.map((n) => `<li>${escapeHtmlV080(n)}</li>`).join("")}
      </ul>
    `;

    const tfClass = (t) => t === "Haussier" ? "bull" : (t === "Baissier" ? "bear" : "");
    listEl.innerHTML = diagnostics.map((d, idx) => {
      const pnlCls = d.roePct !== null ? (d.roePct >= 0 ? "up" : "down") : "";
      const pnlTxt = d.pnlUsdc !== null
        ? `${d.pnlUsdc >= 0 ? "+" : ""}${V9.formatFrNum(d.pnlUsdc, 2)} USDC (${d.roePct >= 0 ? "+" : ""}${V9.formatFrNum(d.roePct, 2)} %)`
        : (d.roePct !== null ? `${d.roePct >= 0 ? "+" : ""}${V9.formatFrNum(d.roePct, 2)} % ROE` : "n.d.");
      const stopTxt = d.distStopPct !== null ? V9.formatFrNum(d.distStopPct, 2) + " %" : "Non défini";
      const liqTxt = d.distLiqPct !== null ? V9.formatFrNum(d.distLiqPct, 2) + " %" : "Non définie";
      const tpTxt = d.distTpPct !== null ? V9.formatFrNum(d.distTpPct, 2) + " %" : "Non défini";
      const f8Txt = d.funding8hUsdc !== null
        ? `${d.funding8hUsdc >= 0 ? "+" : ""}${V9.formatFrNum(d.funding8hUsdc, 2)} USDC (${d.fundingDirection})`
        : "n.d.";
      const riskTxt = d.riskUsdc !== null
        ? `${V9.formatFrNum(d.riskUsdc, 2)} USDC / ${d.ceilingEur} €`
        : "Stop/marge manquant";

      return `
        <div class="pos-diag-card" data-diag-idx="${idx}">
          <div class="pos-diag-head">
            <div class="pos-diag-title">
              <span>${escapeHtmlV080(d.symbol)}</span>
              <span class="status-tag ${d.side === "SHORT" ? "bear" : "bull"}">${escapeHtmlV080(d.side)} ${escapeHtmlV080(V9.formatFrNum(d.leverage, 1))}×</span>
              <span class="status-tag ${escapeHtmlV080(d.riskStatusClass)}">${escapeHtmlV080(d.riskStatus)}</span>
            </div>
            <div class="pos-diag-pnl ${pnlCls}">${escapeHtmlV080(pnlTxt)}</div>
          </div>

          <div class="pos-diag-meta">
            <div>Entrée : <strong>${escapeHtmlV080(V9.formatSmartPrice(d.entry))}</strong> · Prix : <strong>${escapeHtmlV080(V9.formatSmartPrice(d.lastPrice))}</strong></div>
            <div>Risque stop : <strong>${escapeHtmlV080(riskTxt)}</strong></div>
            <div>Funding / 8 h : <strong>${escapeHtmlV080(f8Txt)}</strong></div>
            <div>Alignement : <span class="status-tag ${escapeHtmlV080(d.marketAlignmentClass)}">${escapeHtmlV080(d.marketAlignment)}</span></div>
          </div>

          <div class="pos-diag-distances">
            <div class="dist-pill ${d.stopAlert !== "none" ? escapeHtmlV080(d.stopAlert) : ""}">
              <span class="dist-lbl">Dist. Stop</span>
              <span class="dist-val">${escapeHtmlV080(stopTxt)}</span>
            </div>
            <div class="dist-pill ${d.liqAlert !== "none" ? escapeHtmlV080(d.liqAlert) : ""}">
              <span class="dist-lbl">Dist. Liquidation</span>
              <span class="dist-val">${escapeHtmlV080(liqTxt)}</span>
            </div>
            <div class="dist-pill">
              <span class="dist-lbl">Dist. Objectif TP</span>
              <span class="dist-val">${escapeHtmlV080(tpTxt)}</span>
            </div>
          </div>

          <div class="daily-tf-row">
            <span class="tf-chip ${tfClass(d.trends["4H"])}">4H : ${escapeHtmlV080(d.trends["4H"])}</span>
            <span class="tf-chip ${tfClass(d.trends["1H"])}">1H : ${escapeHtmlV080(d.trends["1H"])}</span>
            <span class="tf-chip ${tfClass(d.trends["15m"])}">15m : ${escapeHtmlV080(d.trends["15m"])}</span>
          </div>

          <div class="pos-diag-actions">
            <button type="button" class="btn-mini pos-diag-open-btn" data-inst="${escapeHtmlV080(d.instId)}">📈 Graphique</button>
            <button type="button" class="btn-mini pos-diag-copy-btn" data-diag-idx="${idx}">📋 Copier</button>
            <button type="button" class="btn-mini primary pos-diag-close-toggle" data-inst="${escapeHtmlV080(d.instId)}">✓ Clôturer</button>
          </div>
          <div class="pos-close-box hidden" data-close-box="${escapeHtmlV080(d.instId)}">
            <div class="pos-close-grid">
              <label><span>Prix de sortie</span><input type="number" step="any" class="pos-close-px" value="${Number.isFinite(d.lastPrice) ? escapeHtmlV080(String(d.lastPrice)) : ""}"></label>
              <label><span>Frais (USDC)</span><input type="number" step="any" class="pos-close-fee" value="0"></label>
            </div>
            <div class="btn-row">
              <button type="button" class="btn-mini primary pos-close-confirm" data-inst="${escapeHtmlV080(d.instId)}">Valider la clôture → Perf</button>
              <button type="button" class="btn-mini pos-close-cancel" data-inst="${escapeHtmlV080(d.instId)}">Annuler</button>
            </div>
          </div>
        </div>
      `;
    }).join("");

    listEl.querySelectorAll(".pos-diag-open-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        const inst = btn.dataset.inst;
        if (inst) loadAssetAndTimeframe(inst, state.tf);
      });
    });

    listEl.querySelectorAll(".pos-diag-copy-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        const idx = Number(btn.dataset.diagIdx);
        const diag = latestPositionsDiagnostics[idx];
        if (!diag) return;
        const txt = V9.formatPositionDiagnosticText(diag, latestPortfolioHealth, Date.now());
        copyTextWithFallback(txt, btn, "📋 Copier");
      });
    });

    listEl.querySelectorAll(".pos-diag-close-toggle").forEach((btn) => {
      btn.addEventListener("click", () => {
        const inst = btn.dataset.inst;
        const box = listEl.querySelector(`.pos-close-box[data-close-box="${inst}"]`);
        if (box) box.classList.toggle("hidden");
      });
    });

    listEl.querySelectorAll(".pos-close-cancel").forEach((btn) => {
      btn.addEventListener("click", () => {
        const inst = btn.dataset.inst;
        const box = listEl.querySelector(`.pos-close-box[data-close-box="${inst}"]`);
        if (box) box.classList.add("hidden");
      });
    });

    listEl.querySelectorAll(".pos-close-confirm").forEach((btn) => {
      btn.addEventListener("click", () => {
        const V10 = window.PrismV100;
        const inst = btn.dataset.inst;
        if (!V10 || !inst) return;
        const box = listEl.querySelector(`.pos-close-box[data-close-box="${inst}"]`);
        const exitPx = Number(box?.querySelector(".pos-close-px")?.value);
        const feeUsd = Number(box?.querySelector(".pos-close-fee")?.value || 0);
        if (!Number.isFinite(exitPx) || exitPx <= 0) return;
        const map = getSavedPositions() || {};
        const pos = map[inst];
        if (!pos) return;
        const closed = V10.buildClosedTradeFromPosition(Object.assign({}, pos, { instId: inst }), exitPx, feeUsd, Date.now(), "Clôturé depuis Analyses");
        if (!closed) return;
        const list = getClosedTrades();
        list.push(closed);
        saveClosedTrades(list);
        delete map[inst];
        savePositions(map);
        // v1.6.1 (R1) : suppression Cloud + tombstone local, sinon la synchro suivante réimporte la position clôturée.
        const cloudApi = window.PRISMCloudSync || window.PrismCloudSync;
        if (cloudApi && typeof cloudApi.markPositionDeleted === "function") {
          cloudApi.markPositionDeleted(inst);
        }
        if (cloudApi && typeof cloudApi.deletePositionFromCloud === "function" && cloudApi.getSyncKey().length >= 24) {
          cloudApi.deletePositionFromCloud(inst).catch(() => {});
        }
        loadPositionInputsForAsset();
        updateExpressCheckUI();
        refreshPositionsDiagnostics();
        if (typeof renderPerfTab === "function") renderPerfTab();
        showPosImportToast(`Position ${inst.split("-")[0]} clôturée et archivée dans Perf`);
      });
    });
  }

  function initV090Bindings() {
    updateAnalysesPosBadge();
    renderAnalysisPairPills();

    document.getElementById("analysisPairPills")?.addEventListener("click", (e) => {
      const btn = e.target.closest && e.target.closest(".analysis-pair-pill");
      if (!btn || !btn.dataset.inst) return;
      refreshCryptoAnalysis(btn.dataset.inst);
    });

    document.getElementById("analysisRefreshBtn")?.addEventListener("click", () => {
      refreshCryptoAnalysis(analysisTargetInst || state.instId);
    });

    document.getElementById("analysisCopyBtn")?.addEventListener("click", (e) => {
      const V9 = window.PrismV090;
      if (!V9 || !latestCryptoAnalysis) return;
      const txt = V9.formatCryptoAnalysisText(latestCryptoAnalysis, Date.now());
      copyTextWithFallback(txt, e.currentTarget, "📋 Copier la fiche");
    });

    document.getElementById("positionsDiagRefreshBtn")?.addEventListener("click", () => {
      refreshPositionsDiagnostics();
    });

    document.querySelector('.side-tab[data-tab="analyses"]')?.addEventListener("click", () => {
      refreshCryptoAnalysis(analysisTargetInst || state.instId);
      refreshPositionsDiagnostics();
    });
  }

  // =========================================================================
  // v1.0.0 : PERFORMANCE PRO, IMPORT CSV OKX & FLUX D'ORDRES AVANCÉ
  // =========================================================================
  const ctValCache = {};
  const latestOrderFlow = {};

  function getClosedTrades() {
    try {
      const arr = JSON.parse(localStorage.getItem(STORAGE_KEYS.closedTrades) || "[]");
      return Array.isArray(arr) ? arr : [];
    } catch (_) {
      return [];
    }
  }

  function saveClosedTrades(list) {
    localStorage.setItem(STORAGE_KEYS.closedTrades, JSON.stringify(Array.isArray(list) ? list : []));
    updatePerfCountBadge();
  }

  function updatePerfCountBadge() {
    const el = document.getElementById("perfCountBadge");
    if (el) el.textContent = String(getClosedTrades().length);
  }

  function getOiHistoryMap() {
    try {
      const obj = JSON.parse(localStorage.getItem(STORAGE_KEYS.oiHistory) || "{}");
      return obj && typeof obj === "object" && !Array.isArray(obj) ? obj : {};
    } catch (_) {
      return {};
    }
  }

  function recordOiSnapshot(instId, oiUsd, price) {
    if (!instId || !Number.isFinite(oiUsd) || oiUsd <= 0) return [];
    const map = getOiHistoryMap();
    const list = Array.isArray(map[instId]) ? map[instId] : [];
    const now = Date.now();
    const last = list[list.length - 1];
    // Avoid spamming identical points < 15s apart unless OI actually moved
    if (!last || (now - last.ts) >= 15000 || Math.abs(last.oiUsd - oiUsd) / oiUsd > 0.0001) {
      list.push({ ts: now, oiUsd: Number(oiUsd.toFixed(2)), price: Number.isFinite(price) ? price : null });
      if (list.length > 60) list.splice(0, list.length - 60);
      map[instId] = list;
      try { localStorage.setItem(STORAGE_KEYS.oiHistory, JSON.stringify(map)); } catch (_) {}
    }
    return list;
  }

  // Correctif ctVal v02 (proposition, non appliquée) : spécification de contrat.
  // Spot : ctVal = 1 exact (la taille est en devise de base), aucun appel.
  // Dérivé (-SWAP, ou FUTURES hors -SWAP : X-Perp, datés) : ctVal et ctMult lus sur
  // /public/instruments (instType=SWAP ou instType=FUTURES). Absent, invalide ou erreur : null.
  // Jamais de repli silencieux à 1 sur un dérivé.
  function okxPositiveNumber(x) {
    const v = (typeof x === "number") ? x : ((typeof x === "string" && x.trim() !== "") ? Number(x) : NaN);
    return (Number.isFinite(v) && v > 0) ? v : null;
  }

  function okxContractInstType(instId) {
    const id = String(instId || "").trim().toUpperCase();
    if (!id) return null;
    if (id.endsWith("-SWAP")) return "SWAP";
    if (/_UM[_-]|-\d{6}$/.test(id)) return "FUTURES";
    return null;
  }

  async function getOkxContractSpec(instId) {
    const t = okxContractInstType(instId);
    if (!t) return { ctVal: 1, ctMult: 1, ctType: "spot" };
    const id = String(instId).trim().toUpperCase();
    if (ctValCache[id]) return ctValCache[id];
    try {
      const r = await fetch(`${OKX_REST}/public/instruments?instType=${t}&instId=${encodeURIComponent(id)}`).then(x => x.json());
      const row = r?.data?.[0];
      const ctVal = okxPositiveNumber(row?.ctVal);
      const multRaw = row?.ctMult;
      const ctMult = (multRaw === undefined || multRaw === null || multRaw === "") ? 1 : okxPositiveNumber(multRaw);
      if (r?.code === "0" && row && String(row.instId || id).toUpperCase() === id && ctVal !== null && ctMult !== null) {
        const spec = { ctVal, ctMult, ctType: String(row.ctType || "") };
        ctValCache[id] = spec;
        return spec;
      }
    } catch (_) {}
    return null;
  }

  async function getOkxCtValStrict(instId) {
    const spec = await getOkxContractSpec(instId);
    return spec ? spec.ctVal : null;
  }

  // Affichage d'un notionnel de carnet : "n.d." si indisponible, sinon format compact existant.
  function fmtBookNotionalUsd(v) {
    if (v === null || v === undefined || !Number.isFinite(Number(v))) return "n.d.";
    return fmtCompactUsd(v);
  }

  // Correctif ctVal v02 : spot -> 1 ; dérivé -> ctVal valide, sinon null (plus de repli à 1).
  async function getOkxCtVal(instId) {
    return getOkxCtValStrict(instId);
  }

  function buildAnalysisFlowLineHtml(instId) {
    const V10 = window.PrismV100;
    const f = latestOrderFlow[instId];
    if (!V10 || !f) return "";
    const parts = [];
    if (f.cvd && f.cvd.valid) {
      // Correctif ctVal v03 (R1) : notionnel indisponible (null) -> « n.d. », jamais « +0.00 $ ». Un vrai 0 reste « +0.00 $ ».
      const deltaTxt = (f.cvd.notionalUnavailable === true || f.cvd.netDeltaUsd === null || f.cvd.netDeltaUsd === undefined)
        ? "n.d."
        : `${f.cvd.netDeltaUsd >= 0 ? "+" : ""}${V10.formatCompactUsd(f.cvd.netDeltaUsd)}`;
      parts.push(`CVD (100 tr.) : ${deltaTxt} (${f.cvd.buyPct.toFixed(0)} % acheteurs)`);
    }
    if (f.liq && f.liq.valid) {
      // Correctif ctVal v03 (R1) : notionnel indisponible (null) -> « n.d. », jamais « 0.00 $ ». Un vrai 0 reste « 0.00 $ ».
      const liqTxt = (f.liq.notionalUnavailable === true || f.liq.totalLiqUsd === null || f.liq.totalLiqUsd === undefined)
        ? "n.d."
        : V10.formatCompactUsd(f.liq.totalLiqUsd);
      parts.push(`Liq. récentes : ${liqTxt} (Longs ${f.liq.longPct.toFixed(0)} %)`);
    }
    if (parts.length === 0) return "";
    return `<div class="analysis-flow-line"><strong>Flux d'ordres OKX :</strong> ${escapeHtmlV080(parts.join(" · "))}</div>`;
  }

  async function refreshAdvancedOrderFlowOKX(instId, liveOiUsd, lastPx) {
    const V10 = window.PrismV100;
    if (!V10 || !instId) return;
    const isSwap = instId.endsWith("-SWAP");
    // Correctif ctVal v02 : les FUTURES hors -SWAP (X-Perp, datés) sont des dérivés, pas du spot.
    const derivType = okxContractInstType(instId);
    const isDeriv = derivType !== null;
    const uly = instId.replace(/-SWAP$/i, "");
    const setT = (id, txt) => { const el = document.getElementById(id); if (el) el.textContent = txt; };

    // 1. Record & render OI History (100 % real CORS-safe OKX snapshots)
    const oiPts = (isSwap && Number.isFinite(liveOiUsd) && liveOiUsd > 0)
      ? recordOiSnapshot(instId, liveOiUsd, lastPx)
      : (getOiHistoryMap()[instId] || []);
    const oiSummary = V10.computeOiHistorySummary(oiPts);
    const oiPctEl = document.getElementById("derivOiHistPct");
    const oiRegEl = document.getElementById("derivOiRegime");
    const oiChartEl = document.getElementById("derivOiHistChart");
    if (oiPctEl) {
      if (oiSummary.valid && oiSummary.pointsCount >= 2) {
        const sign = oiSummary.oiChangePct >= 0 ? "+" : "";
        oiPctEl.textContent = `${sign}${oiSummary.oiChangePct.toFixed(2)} % (${oiSummary.pointsCount} pts)`;
        oiPctEl.className = "status-tag " + (oiSummary.oiChangePct > 0.05 ? "bull" : (oiSummary.oiChangePct < -0.05 ? "bear" : "neutral"));
      } else {
        oiPctEl.textContent = isSwap ? `${oiSummary.pointsCount} pt` : (isDeriv ? "n.d." : "Spot");
        oiPctEl.className = "status-tag neutral";
      }
    }
    if (oiRegEl) {
      oiRegEl.textContent = isSwap ? oiSummary.regimeLabel : (isDeriv ? "Historique Open Interest non chargé pour ce contrat FUTURES." : "Paire Spot (sans Open Interest dérivés).");
      oiRegEl.className = "oi-regime-pill " + (isSwap ? oiSummary.regimeTone : "");
    }
    if (oiChartEl) {
      oiChartEl.innerHTML = oiSummary.values.length >= 2
        ? V10.renderSparklineSvg(oiSummary.values, { height: 76, ariaLabel: "Historique Open Interest OKX" })
        : '<div class="svg-empty">Courbe tracée dès 2 relevés OKX (clique sur Actualiser ou laisse ouvert).</div>';
    }

    // 2. Fetch ctVal, recent trades (CVD), and recent liquidations (SWAP)
    try {
      const [spec, tradesResp, liqResp] = await Promise.all([
        getOkxContractSpec(instId),
        fetch(`${OKX_REST}/market/trades?instId=${encodeURIComponent(instId)}&limit=100`).then(r => r.json()).catch(() => null),
        isSwap
          ? fetch(`${OKX_REST}/public/liquidation-orders?instType=SWAP&state=filled&uly=${encodeURIComponent(uly)}&limit=40`).then(r => r.json()).catch(() => null)
          : (derivType === "FUTURES"
            ? fetch(`${OKX_REST}/public/liquidation-orders?instType=FUTURES&state=filled&instFamily=${encodeURIComponent(instId.trim().toUpperCase().replace(/-\d{6}$/, ""))}&limit=40`).then(r => r.json()).catch(() => null)
            : Promise.resolve(null))
      ]);
      const flowOpts = { instId, ctMult: spec ? spec.ctMult : null };
      const flowCtVal = spec ? spec.ctVal : null;
      // Une réponse FUTURES peut couvrir plusieurs échéances de la même famille : ne garder que l'instrument affiché.
      let liqData = liqResp?.code === "0" && Array.isArray(liqResp.data) ? liqResp.data : [];
      if (derivType === "FUTURES") {
        const want = instId.trim().toUpperCase();
        liqData = liqData.filter(b => b && String(b.instId || "").toUpperCase() === want);
      }

      const cvd = V10.computeCvdFromTrades(tradesResp?.code === "0" ? tradesResp.data : [], flowCtVal, flowOpts);
      const liq = V10.computeLiquidationsSummary(liqData, flowCtVal, flowOpts);
      latestOrderFlow[instId] = { cvd, liq, oiSummary, ts: Date.now() };

      // Render CVD
      const cvdBadge = document.getElementById("derivCvdBadge");
      const cvdBuyBar = document.getElementById("derivCvdBuyBar");
      const cvdSellBar = document.getElementById("derivCvdSellBar");
      const cvdChart = document.getElementById("derivCvdChart");
      if (cvd.valid) {
        if (cvdBadge) {
          cvdBadge.textContent = cvd.statusLabel;
          cvdBadge.className = "status-tag " + (cvd.buyPct >= 58 ? "bull" : (cvd.sellPct >= 58 ? "bear" : "neutral"));
        }
        if (cvdBuyBar) cvdBuyBar.style.width = cvd.buyPct.toFixed(1) + "%";
        if (cvdSellBar) cvdSellBar.style.width = cvd.sellPct.toFixed(1) + "%";
        setT("derivCvdBuyLbl", `Acheteurs ${cvd.buyPct.toFixed(1)} % (${fmtBookNotionalUsd(cvd.buyVolUsd)})`);
        setT("derivCvdSellLbl", `Vendeurs ${cvd.sellPct.toFixed(1)} % (${fmtBookNotionalUsd(cvd.sellVolUsd)})`);
        setT("derivCvdDelta", cvd.netDeltaUsd === null ? "n.d." : (cvd.netDeltaUsd >= 0 ? "+" : "") + V10.formatCompactUsd(cvd.netDeltaUsd));
        setT("derivCvdVol", fmtBookNotionalUsd(cvd.totalVolUsd));
        if (cvdChart) {
          cvdChart.innerHTML = cvd.notionalUnavailable
            ? '<div class="svg-empty">Notionnel indisponible (ctVal non disponible) : courbe CVD non tracée.</div>'
            : V10.renderSparklineSvg(cvd.series.map(p => p.cumDelta), { height: 76, includeZero: true, ariaLabel: "Courbe CVD OKX" });
        }
      } else {
        if (cvdBadge) { cvdBadge.textContent = "Indisponible"; cvdBadge.className = "status-tag neutral"; }
        setT("derivCvdDelta", "—");
        setT("derivCvdVol", "—");
        if (cvdChart) cvdChart.innerHTML = '<div class="svg-empty">Donnée indisponible pour cette paire.</div>';
      }

      // Render Liquidations
      const liqBadge = document.getElementById("derivLiqBadge");
      const liqLongBar = document.getElementById("derivLiqLongBar");
      const liqShortBar = document.getElementById("derivLiqShortBar");
      const liqList = document.getElementById("derivLiqLevels");
      if (liq.valid) {
        if (liqBadge) {
          liqBadge.textContent = liq.dominantLabel;
          liqBadge.className = "status-tag " + (liq.longPct >= 60 ? "bear" : (liq.shortPct >= 60 ? "bull" : "neutral"));
        }
        if (liqLongBar) liqLongBar.style.width = liq.longPct.toFixed(1) + "%";
        if (liqShortBar) liqShortBar.style.width = liq.shortPct.toFixed(1) + "%";
        setT("derivLiqLongLbl", `Longs liquidés : ${fmtBookNotionalUsd(liq.longLiqUsd)} (${liq.longCount})`);
        setT("derivLiqShortLbl", `Shorts liquidés : ${fmtBookNotionalUsd(liq.shortLiqUsd)} (${liq.shortCount})`);
        if (liqList) {
          liqList.innerHTML = liq.recentLevels.map(lv => {
            const tStr = window.PrismLotB ? window.PrismLotB.formatParisTimeHM(lv.ts) : "";
            return `<div class="liq-row">
              <span class="liq-side ${lv.posSide === "LONG" ? "long" : "short"}">${lv.posSide}</span>
              <span>${fmtPx(lv.price)}</span>
              <strong>${fmtBookNotionalUsd(lv.usd)}</strong>
              <span class="perf-trade-meta">${escapeHtmlV080(tStr)}</span>
            </div>`;
          }).join("");
        }
      } else {
        if (liqBadge) { liqBadge.textContent = isDeriv ? "Aucune récente" : "Spot"; liqBadge.className = "status-tag neutral"; }
        setT("derivLiqLongLbl", isDeriv ? "Longs liquidés : n.d." : "Longs liquidés : 0 $");
        setT("derivLiqShortLbl", isDeriv ? "Shorts liquidés : n.d." : "Shorts liquidés : 0 $");
        if (liqList) liqList.innerHTML = `<p class="empty-msg">${isDeriv ? "Aucune liquidation récente renvoyée par OKX pour cet instrument." : "Paire Spot (sans liquidations de dérivés)."}</p>`;
      }
    } catch (_) {
      // Silent neutral fallback, zero console errors
    }
  }

  function renderPerfTab() {
    const V10 = window.PrismV100;
    if (!V10) return;
    updatePerfCountBadge();
    const trades = getClosedTrades();
    const stats = V10.computeClosedTradesStats(trades);
    const setT = (id, txt) => { const el = document.getElementById(id); if (el) el.textContent = txt; };

    setT("perfCountVal", String(stats.count));
    setT("perfWinRateVal", stats.count > 0 ? `${stats.winRatePct.toFixed(1)} % (${stats.wins}G/${stats.losses}P)` : "—");
    const pnlEl = document.getElementById("perfNetPnlVal");
    if (pnlEl) {
      pnlEl.textContent = `${stats.netPnlUsd >= 0 ? "+" : ""}${stats.netPnlUsd.toFixed(2)} USDC`;
      pnlEl.style.color = stats.netPnlUsd > 0 ? "#22c55e" : (stats.netPnlUsd < 0 ? "#ef4444" : "");
    }
    setT("perfPfVal", stats.profitFactorLabel);
    setT("perfDdVal", stats.maxDrawdownUsd > 0 ? `-${stats.maxDrawdownUsd.toFixed(2)} USDC${stats.maxDrawdownPct > 0 ? ` (-${stats.maxDrawdownPct.toFixed(1)} %)` : ""}` : "0,00 USDC");
    setT("perfExpVal", stats.count > 0
      ? `${stats.expectancyUsd >= 0 ? "+" : ""}${stats.expectancyUsd.toFixed(2)} $${stats.avgRMultiple !== null ? ` · ${stats.avgRMultiple >= 0 ? "+" : ""}${stats.avgRMultiple.toFixed(2)} R` : ""}`
      : "—");
    setT("perfAvgWlVal", stats.count > 0 ? `+${stats.avgWinUsd.toFixed(1)} $ / ${stats.avgLossUsd.toFixed(1)} $` : "—");
    setT("perfBestWorstVal", (stats.bestTrade && stats.worstTrade)
      ? `+${stats.bestTrade.pnlUsd.toFixed(1)} $ / ${stats.worstTrade.pnlUsd.toFixed(1)} $`
      : "—");

    const pfBadge = document.getElementById("perfPfBadge");
    if (pfBadge) {
      pfBadge.textContent = `PF ${stats.profitFactorLabel}`;
      const cls = stats.profitFactor === null ? (stats.grossProfitUsd > 0 ? "bull" : "neutral")
        : (stats.profitFactor >= 1.5 ? "bull" : (stats.profitFactor >= 1 ? "warn" : "bear"));
      pfBadge.className = "status-tag " + cls;
    }

    const eqVals = stats.equityCurve.map(p => p.equity);
    const eqRange = document.getElementById("perfEquityRange");
    if (eqRange) {
      eqRange.textContent = stats.count > 0
        ? `Min ${Math.min(...eqVals).toFixed(1)} $ · Max ${Math.max(...eqVals).toFixed(1)} $`
        : "—";
    }
    const eqBox = document.getElementById("perfEquityChart");
    if (eqBox) {
      eqBox.innerHTML = stats.count >= 2
        ? V10.renderSparklineSvg(eqVals, { height: 92, includeZero: true, ariaLabel: "Courbe d'équité cumulée" })
        : '<div class="svg-empty">Ajoute ou importe au moins 2 trades clôturés pour tracer la courbe d’équité.</div>';
    }

    const breakEl = document.getElementById("perfBreakdown");
    if (breakEl) {
      if (stats.count === 0) {
        breakEl.innerHTML = "";
      } else {
        const sideRow = `<div class="perf-break-row">
          <span class="perf-chip ${stats.bySide.LONG.netPnlUsd >= 0 ? "bull" : "bear"}">LONG : ${stats.bySide.LONG.count} (${stats.bySide.LONG.winRatePct.toFixed(0)} % · ${stats.bySide.LONG.netPnlUsd >= 0 ? "+" : ""}${stats.bySide.LONG.netPnlUsd.toFixed(1)} $)</span>
          <span class="perf-chip ${stats.bySide.SHORT.netPnlUsd >= 0 ? "bull" : "bear"}">SHORT : ${stats.bySide.SHORT.count} (${stats.bySide.SHORT.winRatePct.toFixed(0)} % · ${stats.bySide.SHORT.netPnlUsd >= 0 ? "+" : ""}${stats.bySide.SHORT.netPnlUsd.toFixed(1)} $)</span>
        </div>`;
        const symRow = `<div class="perf-break-row">` + stats.bySymbol.slice(0, 6).map(s =>
          `<span class="perf-chip ${s.netPnlUsd >= 0 ? "bull" : "bear"}">${escapeHtmlV080(s.symbol)} : ${s.count} (${s.netPnlUsd >= 0 ? "+" : ""}${s.netPnlUsd.toFixed(1)} $)</span>`
        ).join("") + `</div>`;
        breakEl.innerHTML = sideRow + symRow;
      }
    }

    const listEl = document.getElementById("perfTradesList");
    if (listEl) {
      if (trades.length === 0) {
        listEl.innerHTML = '<div class="daily-empty">Aucun trade clôturé enregistré. Clôture une position ouverte depuis l’onglet Analyses, ajoute un trade ou importe un CSV OKX.</div>';
      } else {
        const sorted = [...trades].sort((a, b) => (b.closedAt || 0) - (a.closedAt || 0));
        listEl.innerHTML = sorted.map(t => {
          const pnl = Number(t.pnlUsd || 0);
          const cls = pnl >= 0 ? "bull" : "bear";
          const rTxt = (t.riskEur && t.riskEur > 0) ? ` · ${(pnl / t.riskEur >= 0 ? "+" : "")}${(pnl / t.riskEur).toFixed(2)}R` : "";
          const dt = V10.formatParisDateTime(t.closedAt);
          return `<div class="perf-trade-row">
            <div class="perf-trade-main">
              <div class="perf-trade-title">
                <span>${escapeHtmlV080((t.instId || "").split("-")[0])}</span>
                <span class="status-tag ${t.side === "SHORT" ? "bear" : "bull"}">${escapeHtmlV080(t.side)}</span>
              </div>
              <div class="perf-trade-meta">${escapeHtmlV080(dt)}${t.note ? " · " + escapeHtmlV080(t.note) : ""}</div>
            </div>
            <div class="perf-trade-right">
              <span class="perf-pnl ${cls}">${pnl >= 0 ? "+" : ""}${pnl.toFixed(2)} $${escapeHtmlV080(rTxt)}</span>
              <button type="button" class="btn-mini perf-del-btn" data-del-id="${escapeHtmlV080(t.id)}" title="Supprimer ce trade">✕</button>
            </div>
          </div>`;
        }).join("");

        listEl.querySelectorAll(".perf-del-btn").forEach((btn) => {
          btn.addEventListener("click", () => {
            const id = btn.dataset.delId;
            const next = getClosedTrades().filter(t => String(t.id) !== String(id));
            saveClosedTrades(next);
            renderPerfTab();
          });
        });
      }
    }

  }

  function initV100Bindings() {
    updatePerfCountBadge();
    renderPerfTab();

    document.querySelector('.side-tab[data-tab="perf"]')?.addEventListener("click", () => {
      renderPerfTab();
    });

    document.getElementById("perfAddToggleBtn")?.addEventListener("click", () => {
      const form = document.getElementById("perfManualForm");
      if (!form) return;
      form.classList.toggle("hidden");
      const instEl = document.getElementById("perfInstInput");
      if (instEl && state.instId) instEl.value = state.instId;
    });

    document.getElementById("perfAddCancelBtn")?.addEventListener("click", () => {
      document.getElementById("perfManualForm")?.classList.add("hidden");
    });

    document.getElementById("perfManualForm")?.addEventListener("submit", (e) => {
      e.preventDefault();
      const V10 = window.PrismV100;
      if (!V10) return;
      const tr = V10.normalizeClosedTrade({
        id: "ct_" + Date.now(),
        instId: document.getElementById("perfInstInput")?.value || state.instId,
        side: document.getElementById("perfSideInput")?.value || "LONG",
        entry: document.getElementById("perfEntryInput")?.value || null,
        exit: document.getElementById("perfExitInput")?.value || null,
        pnlUsd: document.getElementById("perfPnlInput")?.value,
        riskEur: document.getElementById("perfRiskInput")?.value || null,
        note: document.getElementById("perfNoteInput")?.value || "",
        closedAt: Date.now(),
        source: "manual"
      });
      if (!tr) return;
      const list = getClosedTrades();
      list.push(tr);
      saveClosedTrades(list);
      e.target.reset();
      e.target.classList.add("hidden");
      renderPerfTab();
    });

    document.getElementById("perfImportCsvBtn")?.addEventListener("click", () => {
      document.getElementById("perfCsvFileInput")?.click();
    });

    document.getElementById("perfCsvFileInput")?.addEventListener("change", (e) => {
      const V10 = window.PrismV100;
      const file = e.target.files && e.target.files[0];
      const statusEl = document.getElementById("perfImportStatus");
      if (!V10 || !file) return;
      const reader = new FileReader();
      reader.onload = () => {
        const res = V10.parseOkxCsv(String(reader.result || ""), getClosedTrades());
        if (res.error) {
          if (statusEl) { statusEl.textContent = "Import CSV : " + res.error; statusEl.classList.remove("hidden"); }
          return;
        }
        const merged = getClosedTrades().concat(res.imported);
        saveClosedTrades(merged);
        if (statusEl) {
          statusEl.textContent = `${res.imported.length} trade(s) importé(s)${res.duplicates ? ` · ${res.duplicates} doublon(s) ignoré(s)` : ""}${res.skipped ? ` · ${res.skipped} ligne(s) ignorée(s)` : ""}.`;
          statusEl.classList.remove("hidden");
        }
        renderPerfTab();
      };
      reader.readAsText(file);
      e.target.value = "";
    });

    document.getElementById("perfExportCsvBtn")?.addEventListener("click", () => {
      const V10 = window.PrismV100;
      if (!V10) return;
      const csv = V10.exportClosedTradesCsv(getClosedTrades());
      const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = "prism_performance_" + new Date().toISOString().slice(0, 10) + ".csv";
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    });

    document.getElementById("perfCopyBtn")?.addEventListener("click", (e) => {
      const V10 = window.PrismV100;
      if (!V10) return;
      const stats = V10.computeClosedTradesStats(getClosedTrades());
      const txt = V10.formatPerfSummaryText(stats, Date.now());
      copyTextWithFallback(txt, e.currentTarget, "📋 Bilan");
    });

    document.getElementById("perfClearAllBtn")?.addEventListener("click", () => {
      if (getClosedTrades().length === 0) return;
      saveClosedTrades([]);
      renderPerfTab();
    });


    const guardCapEl = document.getElementById("guardCapitalInput");
    if (guardCapEl) {
      try {
        const savedCap = localStorage.getItem("prism_capital_eur");
        if (savedCap && Number.isFinite(Number(savedCap)) && Number(savedCap) >= 100) {
          guardCapEl.value = savedCap;
        }
      } catch (_) {}
      const syncCap = () => {
        const v = Number(guardCapEl.value);
        try {
          if (Number.isFinite(v) && v >= 100) localStorage.setItem("prism_capital_eur", String(v));
          else localStorage.removeItem("prism_capital_eur");
        } catch (_) {}
        renderPositionOnChart();
        updateExpressCheckUI();
      };
      guardCapEl.addEventListener("input", syncCap);
      guardCapEl.addEventListener("change", syncCap);
    }
  }

  // Boot
  document.addEventListener("DOMContentLoaded", () => {
    initCharts();
    initChecklist();
    renderMacroList();
    renderJournal();
    bindEvents();
    initV052Modules();
    initV060Bindings();
    initV070Bindings();
    initV080Bindings();
    initV090Bindings();
    initV100Bindings();
    importSyncFromHash();
    updateClockAndSession();
    setInterval(updateClockAndSession, 1000);

    // v2.0.1 : restaure l'unité de temps choisie (préférence locale), défaut 15m inchangé.
    const savedTf = TF201 ? TF201.readMainTfPref(window.localStorage) : null;
    if (savedTf) state.tf = savedTf;

    const posImport = importPositionFromHash();
    if (posImport) {
      loadAssetAndTimeframe(posImport.instId, posImport.tf || state.tf);
      showPosImportToast("Position enregistrée en local sur cet appareil");
    } else {
      loadAssetAndTimeframe(state.instId, state.tf);
    }
    fetchMacroData();
    refreshCorrelationMatrix();
    setInterval(refreshCorrelationMatrix, 120000);
  });
})();
