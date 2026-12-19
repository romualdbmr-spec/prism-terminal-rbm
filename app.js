(() => {
  "use strict";

  // =========================================================================
  // CONSTANTS & STATE
  // =========================================================================
  const OKX_REST = "https://www.okx.com/api/v5";
  const OKX_WS = "wss://ws.okx.com:8443/ws/v5/public";
  const CORE_ASSETS = ["BTC-USDT-SWAP", "ENA-USDT-SWAP", "XRP-USDT-SWAP"];
  const STORAGE_KEYS = {
    theme: "prism_v02_theme",
    checklist: "prism_v02_checklist",
    openPos: "prism_v02_open_pos",
    macro: "prism_v02_macro",
    journal: "prism_v02_journal",
    positions: "prism_v03_positions",
    favorites: "prism_v04_favorites",
    drawings: "prism_v03_drawings"
  };

  const state = {
    instId: "BTC-USDT-SWAP",
    tf: "15m",
    theme: localStorage.getItem(STORAGE_KEYS.theme) || "dark",
    candles: [],           // full array for active instId & tf
    mtf: { "15m": [], "1H": [], "4H": [] },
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
    latestN55: null,
    latestMtfEvals: null,
    latestMtfSummary: "—",
    latestRiskSummary: { riskEur: null, rr: null },
    latestSR: { resistances: [], supports: [] },
    latestTech: null,
    latestCopilotText: "",
    div: { regular: true, hidden: false, last: null, count: 0 },
    drawMode: null,        // null | "hline" | "trendline"
    drawPendingPoint: null,
    layers: { bb: true, ema: true, sr: true, sessions: true },
    ws: null,
    wsConnected: false,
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

  function pricePrecision(px) {
    if (!Number.isFinite(px) || px === 0) return 2;
    if (px >= 1000) return 1;
    if (px >= 10) return 2;
    if (px >= 1) return 4;
    return 4;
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

  // Exact ÉTAT N55 4H v1.4d (ETAT_SYSTEME_4H_v1_4d.pine)
  function calcN55State(candles4h) {
    const N_ENTREE = 55;
    const N_SORTIE = 27;
    const ATR_LEN = 14;
    const PCT_WIN = 180;
    const PCT_MIN = 100;
    const VMAX = 0.50;
    const STOP_K = 2.0;
    const ALPHA = 1.0 / ATR_LEN;

    // Use closed candles only (exclude very last still-forming candle if live)
    const bars = candles4h.length > 2 ? candles4h.slice(0, -1) : candles4h;
    if (bars.length < PCT_MIN) {
      return { ready: false, status: "Amorçage (<100 bougies 4H)", pos: 0, sig: 0, pct: null, entree: null, stopPx: null, upc: null, dnc: null, ux: null, dx: null };
    }

    const atrArr = new Array(bars.length).fill(null);
    let atrR = null;
    let sig = 0, pos = 0;
    let entree = null, stopPx = null, cible = null, distance = null;
    let lastPct = null, lastUpc = null, lastDnc = null, lastUx = null, lastDx = null;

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

      // Channels from [1..N] prior bars
      let upc = null, dnc = null, ux = null, dx = null;
      if (i >= N_ENTREE) {
        upc = -Infinity; dnc = Infinity;
        for (let j = i - N_ENTREE; j < i; j++) {
          if (bars[j].high > upc) upc = bars[j].high;
          if (bars[j].low < dnc) dnc = bars[j].low;
        }
      }
      if (i >= N_SORTIE) {
        ux = Infinity; dx = -Infinity;
        for (let j = i - N_SORTIE; j < i; j++) {
          if (bars[j].low < ux) ux = bars[j].low;
          if (bars[j].high > dx) dx = bars[j].high;
        }
      }
      lastUpc = upc; lastDnc = dnc; lastUx = ux; lastDx = dx;

      // Execute pending target at open
      if (cible !== null) {
        pos = cible;
        entree = pos === 0 ? null : b.open;
        stopPx = pos === 0 ? null : entree - pos * distance;
        cible = null;
        distance = null;
      }

      // Stop check on closed bar
      if ((pos === 1 && stopPx !== null && b.low <= stopPx) || (pos === -1 && stopPx !== null && b.high >= stopPx)) {
        pos = 0;
        entree = null;
        stopPx = null;
      }

      // Channel exit & entry signal
      if ((sig === 1 && ux !== null && b.close < ux) || (sig === -1 && dx !== null && b.close > dx)) {
        sig = 0;
      }
      if (sig === 0 && pct !== null && pct <= VMAX && upc !== null && dnc !== null) {
        if (b.close > upc) sig = 1;
        else if (b.close < dnc) sig = -1;
      }

      if (pos !== sig) {
        const d = STOP_K * atrR;
        cible = sig;
        distance = sig === 0 ? null : d;
      }
    }

    const posLabel = pos === 1 ? "Long" : pos === -1 ? "Court" : "À plat";
    return {
      ready: true,
      status: posLabel,
      pos,
      sig,
      pct: lastPct,
      entree,
      stopPx,
      upc: lastUpc,
      dnc: lastDnc,
      ux: lastUx,
      dx: lastDx
    };
  }

  // Exact RETOURNEMENT_MTF_v3.pine + SYNTHESE_MTF_v5_6.pine on a candle series
  function evalMTFSeries(candles) {
    if (!candles || candles.length < 60) {
      return { trend: "n.d.", trendClass: "neutral", rsi: null, stateCode: -1, stateLabel: "historique court", conf: null, inv: null };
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
    if (e200 !== null && e50 !== null && e20 !== null) {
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
      "-1": "historique court"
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
      volume: Number(row[5])
    };
  }

  async function fetchOkxCandles(instId, bar, pages = 1) {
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

  async function fetchOkxTicker(instId) {
    const res = await fetch(`${OKX_REST}/market/ticker?instId=${encodeURIComponent(instId)}`);
    const json = await res.json();
    if (json.code === "0" && json.data && json.data[0]) return json.data[0];
    return null;
  }

  async function fetchOkxFunding(instId) {
    const res = await fetch(`${OKX_REST}/public/funding-rate?instId=${encodeURIComponent(instId)}`);
    const json = await res.json();
    if (json.code === "0" && json.data && json.data[0]) return json.data[0];
    return null;
  }

  function setWsBadge(mode, text) {
    const badge = document.getElementById("wsBadge");
    const label = document.getElementById("wsText");
    badge.className = "badge ws-badge" + (mode ? " " + mode : "");
    label.textContent = text;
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
      if (state.replay.active || state.wsConnected) return;
      try {
        const [tk, candles] = await Promise.all([
          fetchOkxTicker(state.instId),
          fetchOkxCandles(state.instId, state.tf, 1)
        ]);
        if (tk) updateTickerUI(tk);
        if (candles.length) {
          state.candles = candles;
          renderChartsFromCandles(state.candles);
        }
      } catch (_) {}
    }, 8000);
  }

  async function resyncAndReconnect(reason) {
    if (state.replay.active) return;
    setWsBadge("error", "Reconnexion…");
    try {
      const [tk, candles] = await Promise.all([fetchOkxTicker(state.instId), fetchOkxCandles(state.instId, state.tf, 1)]);
      if (tk) updateTickerUI(tk);
      if (candles && candles.length && state.candles.length) {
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
      if (document.hidden || state.replay.active) return;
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
      setWsBadge("live", "En direct · OKX");
      const subMsg = {
        op: "subscribe",
        args: [
          { channel: "tickers", instId: state.instId },
          { channel: "candle" + state.tf, instId: state.instId }
        ]
      };
      ws.send(JSON.stringify(subMsg));
      state.wsPingTimer = setInterval(() => {
        if (ws.readyState === WebSocket.OPEN) ws.send("ping");
      }, 20000);
    };

    ws.onmessage = (ev) => {
      if (state.replay.active) return;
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
      } else if (msg.arg.channel === "candle" + state.tf) {
        const bar = parseOkxCandleRow(msg.data[0]);
        if (!state.candles.length) return;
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
      if (state.replay.active || state.ws !== ws) return;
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
      text: light ? "#334155" : "#93A4B8",
      grid: light ? "rgba(148, 163, 184, 0.20)" : "rgba(36, 52, 75, 0.45)",
      border: light ? "#CBD5E1" : "#24344B"
    };
  }

  function initCharts() {
    const LWC = window.LightweightCharts;
    const c = getChartColors();
    const mainEl = document.getElementById("mainChart");
    const rsiEl = document.getElementById("rsiChart");

    mainChart = LWC.createChart(mainEl, {
      layout: { background: { color: c.bg }, textColor: c.text, fontSize: 11 },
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

    candleSeries = mainChart.addCandlestickSeries({
      upColor: "#22C55E",
      downColor: "#F87171",
      borderUpColor: "#22C55E",
      borderDownColor: "#F87171",
      wickUpColor: "#22C55E",
      wickDownColor: "#F87171"
    });

    // Session subtle bottom bar (Filtre horaire v4.3)
    sessionSeries = mainChart.addHistogramSeries({
      priceScaleId: "sessions",
      priceFormat: { type: "volume" },
      lastValueVisible: false,
      priceLineVisible: false
    });
    mainChart.priceScale("sessions").applyOptions({
      scaleMargins: { top: 0.94, bottom: 0 },
      visible: false
    });

    bbUpperSeries = mainChart.addLineSeries({ color: "rgba(167, 139, 250, 0.65)", lineWidth: 1, lastValueVisible: false, priceLineVisible: false });
    bbMidSeries = mainChart.addLineSeries({ color: "rgba(167, 139, 250, 0.35)", lineWidth: 1, lineStyle: 2, lastValueVisible: false, priceLineVisible: false });
    bbLowerSeries = mainChart.addLineSeries({ color: "rgba(167, 139, 250, 0.65)", lineWidth: 1, lastValueVisible: false, priceLineVisible: false });

    ema20Series = mainChart.addLineSeries({ color: "#38BDF8", lineWidth: 1.5, lastValueVisible: false, priceLineVisible: false });
    ema50Series = mainChart.addLineSeries({ color: "#FFB454", lineWidth: 1.5, lastValueVisible: false, priceLineVisible: false });
    ema200Series = mainChart.addLineSeries({ color: "#EC94AB", lineWidth: 1.8, lastValueVisible: false, priceLineVisible: false });

    // RSI Chart (RSI Couleurs v4.2)
    rsiChart = LWC.createChart(rsiEl, {
      layout: { background: { color: c.bg }, textColor: c.text, fontSize: 11 },
      grid: { vertLines: { color: c.grid }, horzLines: { color: c.grid } },
      crosshair: { mode: LWC.CrosshairMode.Normal },
      rightPriceScale: { borderColor: c.border, scaleMargins: { top: 0.1, bottom: 0.1 } },
      timeScale: { borderColor: c.border, timeVisible: true, secondsVisible: false, tickMarkFormatter: parisTick },
      localization: { locale: "fr-FR", timeFormatter: parisCrosshair }
    });

    rsiSeries = rsiChart.addLineSeries({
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
    const prec = pricePrecision(closes[closes.length - 1]);
    candleSeries.applyOptions({
      priceFormat: { type: "price", precision: prec, minMove: Math.pow(10, -prec) }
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
          color: "rgba(248, 113, 113, 0.60)",
          lineWidth: 1,
          lineStyle: 2,
          axisLabelVisible: true,
          title: idx === 0 ? "R1" : "R2"
        }));
      });
      sr.supports.forEach((px, idx) => {
        srPriceLines.push(candleSeries.createPriceLine({
          price: px,
          color: "rgba(34, 197, 94, 0.60)",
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
  }

  // =========================================================================
  // UI UPDATES: TICKER, N55, MTF, FUNDING, SESSIONS, RISK, CORR, MACRO, JOURNAL
  // =========================================================================
  function updateTickerUI(tk) {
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

  function updateN55UI(candles4h) {
    const n = calcN55State(candles4h);
    state.latestN55 = n;
    const badge = document.getElementById("n55PosBadge");
    badge.textContent = n.status;
    badge.className = "status-tag " + (n.pos === 1 ? "bull" : n.pos === -1 ? "bear" : "neutral");

    document.getElementById("n55Pos").textContent = n.status;
    document.getElementById("n55Break").textContent = n.sig === 1 ? "Haute (Long)" : n.sig === -1 ? "Basse (Court)" : "Aucune";
    document.getElementById("n55RefStop").textContent =
      (n.pos !== 0 && n.entree && n.stopPx) ? `${fmtPx(n.entree)} / ${fmtPx(n.stopPx)}` : "—";
    document.getElementById("n55AtrRank").textContent =
      n.pct !== null ? `${fmtNum(n.pct * 100, 1)} % (${n.pct <= 0.5 ? "≤50% OK" : ">50% filtré"})` : "n.d.";
    document.getElementById("n55Chan55").textContent =
      (n.upc && n.dnc) ? `${fmtPx(n.upc)} / ${fmtPx(n.dnc)}` : "—";
    document.getElementById("n55Chan27").textContent =
      (n.ux && n.dx) ? `${fmtPx(n.ux)} / ${fmtPx(n.dx)}` : "—";
    updateRadarUI();
  }

  function updateMTFUI(mtfMap) {
    const tfs = ["15m", "1H", "4H"];
    const tbody = document.getElementById("mtfTableBody");
    tbody.innerHTML = "";
    const trends = [];
    let activeEval = null;

    for (const tf of tfs) {
      const ev = evalMTFSeries(mtfMap[tf] || []);
      trends.push(ev.trend);
      if (tf === state.tf || (tf === "15m" && !activeEval)) activeEval = ev;

      const tr = document.createElement("tr");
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

    const allBull = trends.every(t => t === "Haussier");
    const allBear = trends.every(t => t === "Baissier");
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
      state.latestMtfSummary = `Mixte (${trends.join("/")})`;
    }

    if (activeEval) {
      document.getElementById("retConf").textContent = activeEval.conf ? fmtPx(activeEval.conf) : "—";
      document.getElementById("retInv").textContent = activeEval.inv ? fmtPx(activeEval.inv) : "—";
    }
    state.latestMtfEvals = { trends, allBull, allBear, activeEval };
    updateRadarUI();
  }

  function updateFundingUI(fr) {
    state.funding = fr;
    if (!fr) return;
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
    updateRadarUI();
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
    const n55 = state.latestN55;
    const fr = state.funding;
    const sess = getSessionInfo(Date.now());

    // 1. Alignement MTF (15m / 1H / 4H)
    const c1Bull = Boolean(mtf && mtf.allBull);
    const c1Bear = Boolean(mtf && mtf.allBear);
    const mtfVal = !mtf ? "—" : c1Bull ? "3/3 Haussier" : c1Bear ? "3/3 Baissier" : "Mixte";

    // 2. État N55 4H (Long/Court actif et rang ATR <= 50%)
    const atrOk = Boolean(n55 && n55.pct !== null && n55.pct <= 0.5);
    const c2Bull = Boolean(n55 && n55.pos === 1 && atrOk);
    const c2Bear = Boolean(n55 && n55.pos === -1 && atrOk);
    const n55Val = !n55 ? "—" : (n55.pos === 0 ? "Neutre" : (n55.status + (atrOk ? " · ATR OK" : " · ATR >50%")));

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

    const bullScore = (c1Bull ? 1 : 0) + (c2Bull ? 1 : 0) + (c3Bull ? 1 : 0) + (c4Ok ? 1 : 0) + (c5Ok ? 1 : 0);
    const bearScore = (c1Bear ? 1 : 0) + (c2Bear ? 1 : 0) + (c3Bear ? 1 : 0) + (c4Ok ? 1 : 0) + (c5Ok ? 1 : 0);

    const bullBadge = document.getElementById("radarBullScore");
    const bearBadge = document.getElementById("radarBearScore");
    if (bullBadge) bullBadge.textContent = `H ${bullScore}/5`;
    if (bearBadge) bearBadge.textContent = `B ${bearScore}/5`;

    setRadarDot("rdBullMtf", c1Bull ? "bull-on" : "");
    setRadarDot("rdBearMtf", c1Bear ? "bear-on" : "");
    setRadarDot("rdBullN55", c2Bull ? "bull-on" : "");
    setRadarDot("rdBearN55", c2Bear ? "bear-on" : "");
    setRadarDot("rdBullRet", c3Bull ? "bull-on" : "");
    setRadarDot("rdBearRet", c3Bear ? "bear-on" : "");
    setRadarDot("rdBullFund", c4Ok ? "bull-on" : "");
    setRadarDot("rdBearFund", c4Ok ? "bear-on" : "");
    setRadarDot("rdBullSess", c5Ok ? "bull-on" : "");
    setRadarDot("rdBearSess", c5Ok ? "bear-on" : "");

    const setTxt = (id, txt) => { const el = document.getElementById(id); if (el) el.textContent = txt; };
    setTxt("rvMtf", mtfVal);
    setTxt("rvN55", n55Val);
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
  }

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

    if (!pos || !Number.isFinite(pos.entry) || pos.entry <= 0) {
      if (badge) { badge.textContent = "Aucune"; badge.className = "status-tag neutral"; }
      if (shortcut) { shortcut.classList.remove("has-pos"); shortcut.textContent = "📍 Position"; }
      updatePositionLiveMetrics();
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
        lineWidth: 2,
        lineStyle: 2,
        axisLabelVisible: true,
        title: "TP"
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
    updatePositionLiveMetrics();
  }

  function loadPositionInputsForAsset() {
    const map = getSavedPositions();
    const pos = map[state.instId] || null;
    document.getElementById("posSide").value = pos ? pos.side : "LONG";
    document.getElementById("posEntry").value = pos && Number.isFinite(pos.entry) ? pos.entry : "";
    document.getElementById("posStop").value = pos && Number.isFinite(pos.stop) ? pos.stop : "";
    document.getElementById("posTp").value = pos && Number.isFinite(pos.tp) ? pos.tp : "";
    document.getElementById("posMargin").value = pos && Number.isFinite(pos.margin) ? pos.margin : "";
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
    const stEl = document.getElementById("drawStatus");
    const wrap = document.getElementById("mainChartWrap");

    if (hBtn) hBtn.classList.toggle("active", state.drawMode === "hline");
    if (tBtn) tBtn.classList.toggle("active", state.drawMode === "trendline");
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
          lineWidth: 2,
          lineStyle: 0,
          axisLabelVisible: true,
          title: "Niv."
        });
        drawingHLineHandles.push(pl);
      } else if (item.type === "trendline" && item.p1 && item.p2) {
        const pts = [item.p1, item.p2].sort((a, b) => a.time - b.time);
        if (pts[0].time < pts[1].time && Number.isFinite(pts[0].price) && Number.isFinite(pts[1].price)) {
          try {
            const ls = mainChart.addLineSeries({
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
    const n55 = state.latestN55;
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
    if (n55) {
      const atrTxt = n55.pct !== null ? `rang ATR ${fmtNum(n55.pct * 100, 1)} % (${n55.pct <= 0.5 ? "≤50 % OK" : ">50 % filtré"})` : "rang ATR n.d.";
      trendBullets.push(`État N55 4H : ${n55.status} — ${atrTxt}.`);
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
    if (n55) { addL("N55 Canal 55 haut", n55.upc); addL("N55 Canal 55 bas", n55.dnc); }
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
      vigItems.push({ text: `Calculateur de risque au-dessus du plafond 100 € (${fmtNum(state.latestRiskSummary.riskEur, 2)} €).`, cls: "vig-danger" });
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
      posBullets.push("Aucune position tracée sur cet actif (saisissable dans Garde-fou → Ma position sur le graphique).");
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
      if (t.startsWith("État N55")) return (t.includes(">50") || t.includes("À plat") || t.includes("Neutre")) ? "o" : (t.includes("Long") || t.includes("Haussier")) ? "g" : (t.includes("Court") || t.includes("Baissier")) ? "r" : "o";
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
      "5. FLUX & POSITIONNEMENT MACRO (0 €)",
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
      const ls = rsiChart.addLineSeries({ color: col, lineWidth: 2, lineStyle: d.hidden ? 2 : 0, priceLineVisible: false, lastValueVisible: false, crosshairMarkerVisible: false, priceScaleId: "right" });
      ls.setData([{ time: candles[d.a.i].time, value: d.a.v }, { time: candles[d.b.i].time, value: d.b.v }]);
      divSeries.push(ls);
      markers.push({ time: candles[d.b.i].time, position: bull ? "belowBar" : "aboveBar", color: col, shape: bull ? "arrowUp" : "arrowDown", text: d.type });
    }
    markers.sort((x, y) => x.time - y.time);
    rsiSeries.setMarkers(markers);
    const last = shown.length ? shown.reduce((m, d) => d.b.i > m.b.i ? d : m, shown[0]) : null;
    state.div.count = shown.length;
    state.div.last = last ? { type: last.type, time: candles[last.b.i].time, barsAgo: candles.length - 1 - last.b.i } : null;
    const el = document.getElementById("divLastBadge");
    if (el) {
      if (state.div.last) {
        el.textContent = `Dernière div : ${state.div.last.type} (il y a ${state.div.last.barsAgo} bougies)`;
        el.className = "div-last " + (state.div.last.type.includes("Bull") ? "bull" : "bear");
      } else { el.textContent = "Dernière div : —"; el.className = "div-last"; }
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
    const payload = { app: "PRISM Terminal", version: "0.4", exportedAt: new Date().toISOString(), data };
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

  function recalcRisk() {
    const side = document.getElementById("calcSide").value;
    const margin = Number(document.getElementById("calcMargin").value);
    const lev = Number(document.getElementById("calcLev").value);
    const entry = Number(document.getElementById("calcEntry").value);
    const stop = Number(document.getElementById("calcStop").value);
    const tp = Number(document.getElementById("calcTp").value);

    const badge = document.getElementById("riskAlertBadge");
    if (!(margin > 0 && lev >= 1 && entry > 0 && stop > 0)) {
      badge.textContent = "Saisie incomplète";
      badge.className = "status-tag neutral";
      return;
    }

    const stopValid = side === "LONG" ? stop < entry : stop > entry;
    const notional = margin * lev;
    const stopDistPct = Math.abs(entry - stop) / entry;
    // Exact PRISM formula: marge × levier × |entrée - stop| / entrée
    const riskEur = notional * stopDistPct;
    const feesEur = notional * 0.0012; // 0.06% × 2 (CHECKLIST_AVANT_TRADE_v3_6.pine)

    let rr = null;
    if (tp > 0) {
      const tpDist = side === "LONG" ? (tp - entry) : (entry - tp);
      const slDist = Math.abs(entry - stop);
      if (tpDist > 0 && slDist > 0) rr = tpDist / slDist;
    }

    state.latestRiskSummary = { riskEur, rr };

    document.getElementById("resRiskEur").textContent = fmtNum(riskEur, 2) + " €";
    document.getElementById("resStopPct").textContent = fmtNum(stopDistPct * 100, 2) + " %";
    document.getElementById("resNotional").textContent = fmtNum(notional, 0) + " €";
    document.getElementById("resRR").textContent = rr !== null ? "1 : " + fmtNum(rr, 2) : "—";
    document.getElementById("resFees").textContent = fmtNum(feesEur, 2) + " €";

    const capEl = document.getElementById("resCapStatus");
    if (!stopValid) {
      badge.textContent = "Stop incohérent";
      badge.className = "status-tag danger";
      capEl.textContent = side === "LONG" ? "Stop doit être < Entrée" : "Stop doit être > Entrée";
      capEl.style.color = "var(--red)";
    } else if (riskEur > 100) {
      badge.textContent = "DÉPASSE 100 €";
      badge.className = "status-tag danger";
      capEl.textContent = "ALERTE > 100 € (" + fmtNum(riskEur - 100, 2) + " € de trop)";
      capEl.style.color = "var(--red)";
    } else {
      badge.textContent = "Conforme ≤ 100 €";
      badge.className = "status-tag ok";
      capEl.textContent = "OK · Marge restante " + fmtNum(100 - riskEur, 2) + " €";
      capEl.style.color = "var(--green)";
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
    if (!list.length) {
      box.innerHTML = '<p class="empty-msg">Aucune entrée enregistrée pour le moment.</p>';
      return;
    }
    box.innerHTML = "";
    for (const item of list) {
      const div = document.createElement("div");
      div.className = "journal-entry";
      div.innerHTML = `
        <div class="journal-entry-head">
          <span>${item.action} · ${item.side} · ${item.instId.split("-")[0]} (${item.tf})</span>
          <button class="btn-mini danger" data-del-j="${item.id}" title="Supprimer">×</button>
        </div>
        <div class="journal-entry-meta">${item.dateParis} · Px ${item.price} · RSI ${item.rsi} · ${item.mtf} · FR ${item.funding} · Risque ${item.riskEur} · R/R ${item.rr}</div>
        <p class="journal-entry-reason"></p>
      `;
      div.querySelector(".journal-entry-reason").textContent = item.reason;
      box.appendChild(div);
    }
    box.querySelectorAll("[data-del-j]").forEach(btn => {
      btn.addEventListener("click", () => {
        saveJournal(getJournal().filter(e => e.id !== btn.dataset.delJ));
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
    updateN55UI(state.mtf["4H"]);
    connectWS();
  }

  function stopReplayTimer() {
    if (state.replay.timer) { clearInterval(state.replay.timer); state.replay.timer = null; }
    state.replay.playing = false;
    document.getElementById("replayPlayBtn").textContent = "▶ Play";
  }

  function renderReplayFrame() {
    const slice = state.candles.slice(0, state.replay.index + 1);
    const bar = slice[slice.length - 1];
    document.getElementById("replaySlider").value = String(state.replay.index);
    document.getElementById("replayInfo").textContent =
      `Bougie ${state.replay.index + 1} / ${state.candles.length} · ${fmtParisShort.format(new Date(bar.time * 1000))} Paris · Clôture ${fmtPx(bar.close)}`;

    renderChartsFromCandles(slice, false);
    if (state.tf === "4H") {
      updateN55UI(slice);
    }
    // Also update current TF row in MTF view using replay slice
    const replayMtf = { ...state.mtf, [state.tf]: slice };
    updateMTFUI(replayMtf);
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

    // Clear entry input on asset switch so live price pre-fills cleanly
    document.getElementById("calcEntry").value = "";
    document.getElementById("calcStop").value = "";
    document.getElementById("calcTp").value = "";

    setWsBadge("", "Chargement OKX…");
    try {
      const [mainC, c15, c1h, c4h, c1d, c1w, tk, fr] = await Promise.all([
        fetchOkxCandles(instId, tf, tf === "4H" || tf === "1H" ? 2 : 1),
        tf === "15m" ? Promise.resolve(null) : fetchOkxCandles(instId, "15m", 1),
        tf === "1H" ? Promise.resolve(null) : fetchOkxCandles(instId, "1H", 2),
        tf === "4H" ? Promise.resolve(null) : fetchOkxCandles(instId, "4H", 2),
        tf === "1D" ? Promise.resolve(null) : fetchOkxCandles(instId, "1D", 1).catch(() => []),
        fetchOkxCandles(instId, "1W", 1).catch(() => []),
        fetchOkxTicker(instId),
        fetchOkxFunding(instId)
      ]);

      state.candles = mainC;
      state.mtf = {
        "15m": tf === "15m" ? mainC : c15,
        "1H": tf === "1H" ? mainC : c1h,
        "4H": tf === "4H" ? mainC : c4h
      };
      state.candles1D = tf === "1D" ? mainC : (c1d || []);
      state.candles1W = c1w || [];

      renderChartsFromCandles(state.candles, true);
      loadPositionInputsForAsset();
      renderManualDrawings();
      renderFavorites();
      if (tk) updateTickerUI(tk);
      if (fr) updateFundingUI(fr);
      updateN55UI(state.mtf["4H"]);
      updateMTFUI(state.mtf);
      renderCorrelationMatrix();
      generateCopilotAnalysis();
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
      state.div.regular = !state.div.regular; e.currentTarget.classList.toggle("active", state.div.regular); rerenderCurrent();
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
      if (!Number.isFinite(entry) || entry <= 0) return;
      const map = getSavedPositions();
      map[state.instId] = {
        side,
        entry,
        stop: stopVal !== "" && Number.isFinite(Number(stopVal)) ? Number(stopVal) : null,
        tp: tpVal !== "" && Number.isFinite(Number(tpVal)) ? Number(tpVal) : null,
        margin: marginVal !== "" && Number.isFinite(Number(marginVal)) ? Number(marginVal) : null
      };
      savePositions(map);
      renderPositionOnChart();
    });
    document.getElementById("posClearBtn").addEventListener("click", () => {
      const map = getSavedPositions();
      delete map[state.instId];
      savePositions(map);
      loadPositionInputsForAsset();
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
      document.getElementById("themeToggleBtn").textContent = state.theme === "dark" ? "☀️" : "🌙";
      localStorage.setItem(STORAGE_KEYS.theme, state.theme);
      applyChartTheme();
    };
    document.getElementById("themeToggleBtn").addEventListener("click", () => {
      state.theme = state.theme === "dark" ? "light" : "dark";
      applyTheme();
    });
    applyTheme();

    // Risk calculator inputs
    ["calcSide", "calcMargin", "calcLev", "calcEntry", "calcStop", "calcTp"].forEach(id => {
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

  // Boot
  document.addEventListener("DOMContentLoaded", () => {
    initCharts();
    initChecklist();
    renderMacroList();
    renderJournal();
    bindEvents();
    updateClockAndSession();
    setInterval(updateClockAndSession, 1000);

    loadAssetAndTimeframe(state.instId, state.tf);
    fetchMacroData();
    refreshCorrelationMatrix();
    setInterval(refreshCorrelationMatrix, 120000);
  });
})();
