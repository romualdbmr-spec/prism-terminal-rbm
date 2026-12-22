/* ============================================================================
 * PRISM Terminal — Module Niveaux & biais natif (v0.6.0)
 * Portage fidèle des 5 indicateurs Pine v5 gelés Niveaux & biais :
 *   1. BIAIS 60 v4.4
 *   2. NIVEAUX v4.9
 *   3. CONSTATS 4H v4.3
 *   4. PANNEAU INDICATEURS v4.3
 *   5. RSI COULEURS v4.3
 * + Règle « rebond en cours » = 0 (PREENREGISTREMENT_v1.md)
 * + Calcul mathématique du risque au stop (garde-fou plafond 100 €)
 * Lecture strictement objective / descriptive · zéro signal d'achat ou de vente.
 * ============================================================================ */
(function (root, factory) {
  if (typeof module === "object" && module.exports) {
    module.exports = factory();
  } else {
    root.PrismLotB = factory();
  }
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  const TF_SECONDS = {
    "1m": 60,
    "3m": 180,
    "5m": 300,
    "15m": 900,
    "30m": 1800,
    "1H": 3600,
    "2H": 7200,
    "4H": 14400,
    "6H": 21600,
    "12H": 43200,
    "1D": 86400,
    "1W": 604800
  };

  function isNum(v) {
    return typeof v === "number" && Number.isFinite(v);
  }

  function sanitizeCandles(candles, closedOnly) {
    if (!Array.isArray(candles) || candles.length === 0) return [];
    const clean = [];
    for (let i = 0; i < candles.length; i++) {
      const c = candles[i];
      if (!c) continue;
      const t = Number(c.time);
      const o = Number(c.open);
      const h = Number(c.high);
      const l = Number(c.low);
      const cl = Number(c.close);
      const v = c.volume === undefined || c.volume === null ? NaN : Number(c.volume);
      if (!isNum(t) || !isNum(o) || !isNum(h) || !isNum(l) || !isNum(cl)) continue;
      clean.push({
        time: t,
        open: o,
        high: h,
        low: l,
        close: cl,
        volume: isNum(v) ? v : null,
        confirm: c.confirm
      });
    }
    if (!closedOnly) return clean;
    const hasConfirmFlag = clean.some(c => c.confirm !== undefined);
    if (hasConfirmFlag) {
      return clean.filter(c => c.confirm === "1" || c.confirm === 1 || c.confirm === true);
    }
    // OKX REST returns the currently forming candle as the last item
    return clean.length > 1 ? clean.slice(0, -1) : clean;
  }

  function formatParisDateTime(tsSec) {
    if (!isNum(tsSec)) return "n.d.";
    const ms = tsSec > 1e12 ? tsSec : tsSec * 1000;
    try {
      const parts = new Intl.DateTimeFormat("fr-FR", {
        timeZone: "Europe/Paris",
        day: "2-digit",
        month: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
        hour12: false
      }).formatToParts(new Date(ms));
      const get = (t) => (parts.find(p => p.type === t) || {}).value || "00";
      return get("day") + "/" + get("month") + " " + get("hour") + ":" + get("minute");
    } catch (_) {
      return "n.d.";
    }
  }

  function formatParisTimeHM(tsSecOrMs) {
    if (!isNum(tsSecOrMs)) return "n.d.";
    const ms = tsSecOrMs > 1e12 ? tsSecOrMs : tsSecOrMs * 1000;
    try {
      return new Intl.DateTimeFormat("fr-FR", {
        timeZone: "Europe/Paris",
        hour: "2-digit",
        minute: "2-digit",
        hour12: false
      }).format(new Date(ms)) + " Paris";
    } catch (_) {
      return "n.d.";
    }
  }

  // ---- Math primitives (Pine v5 exact) ----

  function calcSMA(arr, len) {
    const out = new Array(arr.length).fill(null);
    if (len < 1 || arr.length < len) return out;
    for (let i = len - 1; i < arr.length; i++) {
      let sum = 0;
      let ok = true;
      for (let k = 0; k < len; k++) {
        const v = arr[i - k];
        if (!isNum(v)) { ok = false; break; }
        sum += v;
      }
      if (ok) out[i] = sum / len;
    }
    return out;
  }

  function calcEMA(arr, len) {
    const out = new Array(arr.length).fill(null);
    if (len < 1 || arr.length < len) return out;
    const alpha = 2 / (len + 1);
    let prev = null;
    for (let i = 0; i < arr.length; i++) {
      const v = arr[i];
      if (!isNum(v)) continue;
      if (prev === null) {
        if (i >= len - 1) {
          let sum = 0;
          let ok = true;
          for (let k = 0; k < len; k++) {
            if (!isNum(arr[i - k])) { ok = false; break; }
            sum += arr[i - k];
          }
          if (ok) {
            prev = sum / len;
            out[i] = prev;
          }
        }
      } else {
        prev = alpha * v + (1 - alpha) * prev;
        out[i] = prev;
      }
    }
    return out;
  }

  function calcRMA(arr, len) {
    const out = new Array(arr.length).fill(null);
    if (len < 1 || arr.length < len) return out;
    let prev = null;
    for (let i = 0; i < arr.length; i++) {
      const v = arr[i];
      if (!isNum(v)) continue;
      if (prev === null) {
        if (i >= len - 1) {
          let sum = 0;
          let ok = true;
          for (let k = 0; k < len; k++) {
            if (!isNum(arr[i - k])) { ok = false; break; }
            sum += arr[i - k];
          }
          if (ok) {
            prev = sum / len;
            out[i] = prev;
          }
        }
      } else {
        prev = (prev * (len - 1) + v) / len;
        out[i] = prev;
      }
    }
    return out;
  }

  function calcStdevBiased(arr, len) {
    const out = new Array(arr.length).fill(null);
    if (len < 1 || arr.length < len) return out;
    for (let i = len - 1; i < arr.length; i++) {
      let sum = 0;
      let ok = true;
      for (let k = 0; k < len; k++) {
        const v = arr[i - k];
        if (!isNum(v)) { ok = false; break; }
        sum += v;
      }
      if (!ok) continue;
      const mean = sum / len;
      let sq = 0;
      for (let k = 0; k < len; k++) {
        const d = arr[i - k] - mean;
        sq += d * d;
      }
      out[i] = Math.sqrt(sq / len);
    }
    return out;
  }

  function calcATR(candles, len) {
    const n = candles.length;
    const tr = new Array(n).fill(null);
    for (let i = 0; i < n; i++) {
      const c = candles[i];
      if (i === 0) {
        tr[i] = c.high - c.low;
      } else {
        const pc = candles[i - 1].close;
        tr[i] = Math.max(c.high - c.low, Math.abs(c.high - pc), Math.abs(c.low - pc));
      }
    }
    return calcRMA(tr, len);
  }

  function calcDMI(candles, diLen, adxLen) {
    const n = candles.length;
    const tr = new Array(n).fill(0);
    const plusDM = new Array(n).fill(0);
    const minusDM = new Array(n).fill(0);
    for (let i = 0; i < n; i++) {
      if (i === 0) {
        tr[i] = candles[i].high - candles[i].low;
      } else {
        const up = candles[i].high - candles[i - 1].high;
        const down = candles[i - 1].low - candles[i].low;
        plusDM[i] = (up > down && up > 0) ? up : 0;
        minusDM[i] = (down > up && down > 0) ? down : 0;
        const pc = candles[i - 1].close;
        tr[i] = Math.max(candles[i].high - candles[i].low, Math.abs(candles[i].high - pc), Math.abs(candles[i].low - pc));
      }
    }
    const trur = calcRMA(tr, diLen);
    const rPlus = calcRMA(plusDM, diLen);
    const rMinus = calcRMA(minusDM, diLen);
    const diP = new Array(n).fill(null);
    const diM = new Array(n).fill(null);
    const dx = new Array(n).fill(null);
    for (let i = 0; i < n; i++) {
      if (!isNum(trur[i]) || !isNum(rPlus[i]) || !isNum(rMinus[i])) continue;
      const p = trur[i] > 0 ? (100 * rPlus[i]) / trur[i] : 0;
      const m = trur[i] > 0 ? (100 * rMinus[i]) / trur[i] : 0;
      diP[i] = p;
      diM[i] = m;
      const s = p + m;
      dx[i] = s === 0 ? 0 : (100 * Math.abs(p - m)) / s;
    }
    const adx = calcRMA(dx, adxLen);
    return { diP, diM, adx };
  }

  function calcRSI(src, len) {
    const n = src.length;
    const out = new Array(n).fill(null);
    if (len < 1 || n <= len) return out;
    const gains = new Array(n).fill(null);
    const losses = new Array(n).fill(null);
    for (let i = 1; i < n; i++) {
      if (!isNum(src[i]) || !isNum(src[i - 1])) continue;
      const diff = src[i] - src[i - 1];
      gains[i] = diff > 0 ? diff : 0;
      losses[i] = diff < 0 ? -diff : 0;
    }
    const avgG = calcRMA(gains, len);
    const avgL = calcRMA(losses, len);
    for (let i = 0; i < n; i++) {
      if (!isNum(avgG[i]) || !isNum(avgL[i])) continue;
      if (avgL[i] === 0) out[i] = avgG[i] === 0 ? 50 : 100;
      else if (avgG[i] === 0) out[i] = 0;
      else {
        const rs = avgG[i] / avgL[i];
        out[i] = 100 - 100 / (1 + rs);
      }
    }
    return out;
  }

  function calcPercentRank(arr, len) {
    const n = arr.length;
    const out = new Array(n).fill(null);
    if (len < 1 || n <= len) return out;
    for (let i = len; i < n; i++) {
      const cur = arr[i];
      if (!isNum(cur)) continue;
      let ok = true;
      let count = 0;
      for (let j = 1; j <= len; j++) {
        const v = arr[i - j];
        if (!isNum(v)) { ok = false; break; }
        if (v <= cur) count++;
      }
      if (ok) out[i] = (count / len) * 100;
    }
    return out;
  }

  // ==========================================================================
  // 1. BIAIS 60 v4.4
  // ==========================================================================
  function evalRegimeSeries(candles, opts) {
    const erLength = opts.erLength || 20;
    const erThresh = opts.erThresh !== undefined ? opts.erThresh : 0.30;
    const fastLen = opts.fastLen || 21;
    const slowLen = opts.slowLen || 50;
    const slopeLb = opts.slopeLb || 5;
    const useADX = opts.useADX !== undefined ? opts.useADX : true;
    const diLen = opts.diLen || 14;
    const adxLen = opts.adxLen || 14;
    const adxThresh = opts.adxThresh !== undefined ? opts.adxThresh : 25.0;

    const n = candles.length;
    if (n === 0) {
      return { code: 0, label: "n.d.", er: null, adx: null, ready: false, emaFast: null, emaSlow: null, time: null };
    }
    const closes = candles.map(c => c.close);
    const emaFast = calcEMA(closes, fastLen);
    const emaSlow = calcEMA(closes, slowLen);
    const { adx } = calcDMI(candles, diLen, adxLen);
    const amorce = Math.max(erLength, slowLen + slopeLb, useADX ? diLen + adxLen : 0);

    const i = n - 1;
    let er = null;
    if (i >= erLength) {
      const dist = Math.abs(closes[i] - closes[i - erLength]);
      let path = 0;
      let complete = true;
      for (let k = 0; k < erLength; k++) {
        if (!isNum(closes[i - k]) || !isNum(closes[i - k - 1])) { complete = false; break; }
        path += Math.abs(closes[i - k] - closes[i - k - 1]);
      }
      if (complete && path > 0) er = dist / path;
    }

    const rFast = emaFast[i];
    const rFastPrev = i >= slopeLb ? emaFast[i - slopeLb] : null;
    const rSlow = emaSlow[i];
    const rAdx = adx[i];

    const ready = i >= amorce && isNum(er) && isNum(rFastPrev) && isNum(rFast) && isNum(rSlow) && (!useADX || isNum(rAdx));
    const erOK = isNum(er) && Math.round(er * 1e12) > Math.round(erThresh * 1e12);
    const filtre = ready && erOK && (!useADX || rAdx > adxThresh);
    const hausse = filtre && rFast > rSlow && rFast > rFastPrev;
    const baisse = filtre && rFast < rSlow && rFast < rFastPrev;
    const code = hausse ? 1 : baisse ? -1 : 0;
    const label = !ready ? "n.d." : (code === 1 ? "Tendance haussière" : code === -1 ? "Tendance baissière" : "Critères non réunis");

    return {
      code,
      label,
      er,
      adx: rAdx,
      ready,
      emaFast: rFast,
      emaSlow: rSlow,
      time: candles[i].time
    };
  }

  function computeBiais60(chartCandles, htfCandles, tf, opts) {
    const o = opts || {};
    const closedOnly = o.closedOnly !== undefined ? o.closedOnly : true;
    const cChart = sanitizeCandles(chartCandles, closedOnly);
    const cHtf = sanitizeCandles(htfCandles, closedOnly);

    const sec = TF_SECONDS[tf] || 900;
    const secCible = 3600;
    const sameTf = sec === secCible;
    const compatible = sec <= secCible && (secCible % sec === 0);

    const chartReg = evalRegimeSeries(cChart, o);
    const htfReg = sameTf ? chartReg : evalRegimeSeries(cHtf, o);

    let comparison = "n.d.";
    if (sameTf) {
      comparison = "Même unité";
    } else if (!compatible) {
      comparison = "Unité > 60 min";
    } else if (!htfReg.ready || !chartReg.ready) {
      comparison = "n.d.";
    } else if (htfReg.code === 0 || chartReg.code === 0) {
      comparison = "Direction absente";
    } else if (htfReg.code === chartReg.code) {
      comparison = "Même direction";
    } else {
      comparison = "Directions opposées";
    }

    return {
      version: "v4.4",
      tf: tf || "15m",
      compatible,
      sameTf,
      bias: htfReg,
      chart: chartReg,
      comparison,
      biasTimeParis: formatParisDateTime(htfReg.time),
      chartTimeParis: formatParisDateTime(chartReg.time)
    };
  }

  // ==========================================================================
  // 2. NIVEAUX v4.9
  // ==========================================================================
  function pasAuto(p) {
    if (!isNum(p) || p <= 0) return null;
    const e = Math.pow(10, Math.floor(Math.log10(p)));
    if (!isNum(e) || e <= 0) return null;
    const m = Math.round((p / e) * 1e14);
    if (m >= 1e15) return e * 2;
    if (m >= 5e14) return e;
    if (m >= 2e14) return e / 2;
    return e / 5;
  }

  function computeNiveaux(candles, candles1D, opts) {
    const o = opts || {};
    const closedOnly = o.closedOnly !== undefined ? o.closedOnly : true;
    const len = o.len || 10;
    const nLvl = o.nLvl || 4;
    const showD = o.showD !== undefined ? o.showD : true;
    const showM = o.showM !== undefined ? o.showM : true;
    const showR = o.showR !== undefined ? o.showR : true;
    const rStep = o.rStep || 0;

    const c = sanitizeCandles(candles, closedOnly);
    const cD = sanitizeCandles(candles1D, closedOnly);

    if (c.length === 0) {
      return {
        version: "v4.9",
        close: null,
        closeTimeParis: "n.d.",
        pivotsHigh: [],
        pivotsLow: [],
        pdh: null,
        pdl: null,
        prevDayParis: "n.d.",
        prevMonthClose: null,
        prevMonthLabel: null,
        roundLevels: [],
        allLevels: []
      };
    }

    const lastClose = c[c.length - 1].close;
    const lastTime = c[c.length - 1].time;

    const pivotsHigh = [];
    const pivotsLow = [];
    for (let i = 2 * len; i < c.length; i++) {
      const p = i - len;
      const phVal = c[p].high;
      const plVal = c[p].low;
      let isPH = true;
      let isPL = true;
      for (let k = p - len; k <= p + len; k++) {
        if (k === p) continue;
        if (c[k].high >= phVal && k < p) { /* Pine pivothigh: strictly > right, >= left */ }
        if (k < p ? c[k].high > phVal : c[k].high >= phVal) isPH = false;
        if (k < p ? c[k].low < plVal : c[k].low <= plVal) isPL = false;
        if (!isPH && !isPL) break;
      }
      if (isPH) {
        pivotsHigh.unshift({ price: phVal, time: c[p].time, timeParis: formatParisDateTime(c[p].time), kind: "Sommet" });
        if (pivotsHigh.length > nLvl) pivotsHigh.pop();
      }
      if (isPL) {
        pivotsLow.unshift({ price: plVal, time: c[p].time, timeParis: formatParisDateTime(c[p].time), kind: "Creux" });
        if (pivotsLow.length > nLvl) pivotsLow.pop();
      }
    }

    let pdh = null;
    let pdl = null;
    let prevDayParis = "n.d.";
    if (showD && cD.length >= 1) {
      const prevD = cD[cD.length - 1];
      pdh = prevD.high;
      pdl = prevD.low;
      prevDayParis = formatParisDateTime(prevD.time);
    }

    // Previous calendar month close from daily candles
    let prevMonthClose = null;
    let prevMonthLabel = null;
    if (showM && cD.length >= 2) {
      const lastD = new Date(lastTime * 1000);
      const curKey = lastD.getUTCFullYear() * 12 + lastD.getUTCMonth();
      const targetKey = curKey - 1;
      for (let i = cD.length - 1; i >= 0; i--) {
        const dt = new Date(cD[i].time * 1000);
        const k = dt.getUTCFullYear() * 12 + dt.getUTCMonth();
        if (k === targetKey) {
          prevMonthClose = cD[i].close;
          const mm = String(dt.getUTCMonth() + 1).padStart(2, "0");
          prevMonthLabel = mm + "/" + dt.getUTCFullYear();
          break;
        }
      }
    }

    const roundLevels = [];
    if (showR && isNum(lastClose) && lastClose > 0) {
      const step = rStep > 0 ? rStep : pasAuto(lastClose);
      if (isNum(step) && step > 0) {
        const base = Math.floor(lastClose / step) * step;
        const next = base + step;
        if (base > 0) roundLevels.push({ price: Number(base.toPrecision(10)), kind: "Rond" });
        roundLevels.push({ price: Number(next.toPrecision(10)), kind: "Rond" });
      }
    }

    const sideLabel = (y) => !isNum(lastClose) ? "n.d." : (y > lastClose ? "au-dessus" : y < lastClose ? "au-dessous" : "sur clôture");
    const allLevels = [];

    for (const p of pivotsHigh) {
      allLevels.push({
        type: "pivot_high",
        price: p.price,
        color: p.price > lastClose ? "#EC94AB" : p.price < lastClose ? "#82B1FF" : "#B7C4D5",
        label: "Sommet " + p.timeParis,
        side: sideLabel(p.price)
      });
    }
    for (const p of pivotsLow) {
      allLevels.push({
        type: "pivot_low",
        price: p.price,
        color: p.price > lastClose ? "#EC94AB" : p.price < lastClose ? "#82B1FF" : "#B7C4D5",
        label: "Creux " + p.timeParis,
        side: sideLabel(p.price)
      });
    }
    if (isNum(pdh) && pdh > 0) {
      allLevels.push({ type: "pdh", price: pdh, color: "#FFB454", label: "Haut D préc.", side: sideLabel(pdh) });
    }
    if (isNum(pdl) && pdl > 0) {
      allLevels.push({ type: "pdl", price: pdl, color: "#FFB454", label: "Bas D préc.", side: sideLabel(pdl) });
    }
    if (isNum(prevMonthClose) && prevMonthClose > 0) {
      allLevels.push({
        type: "prev_month",
        price: prevMonthClose,
        color: "#C8B6EA",
        label: "Clôture mois " + prevMonthLabel,
        side: sideLabel(prevMonthClose),
        dotted: true
      });
    }
    for (const r of roundLevels) {
      allLevels.push({ type: "round", price: r.price, color: "#B7C4D5", label: "Rond", side: sideLabel(r.price) });
    }
    allLevels.sort((a, b) => b.price - a.price);

    return {
      version: "v4.9",
      close: lastClose,
      closeTimeParis: formatParisDateTime(lastTime),
      pivotsHigh,
      pivotsLow,
      pdh,
      pdl,
      prevDayParis,
      prevMonthClose,
      prevMonthLabel,
      roundLevels,
      allLevels
    };
  }

  // ==========================================================================
  // 3. CONSTATS 4H v4.3
  // ==========================================================================
  function computeConstats4H(candles4H, opts) {
    const o = opts || {};
    const closedOnly = o.closedOnly !== undefined ? o.closedOnly : true;
    const volN = o.volN || 20;
    const volK = o.volK !== undefined ? o.volK : 2.0;
    const emaF = o.emaF || 20;
    const emaS = o.emaS || 50;
    const adxLen = o.adxLen || 14;
    const adxRef = o.adxRef !== undefined ? o.adxRef : 25.0;

    const c = sanitizeCandles(candles4H, closedOnly);
    if (c.length === 0) {
      return {
        version: "v4.3",
        available: false,
        barStartParis: "n.d.",
        barEndParis: "n.d.",
        volHigh: null,
        volZ: null,
        volText: "n.d.",
        emaShort: null,
        emaLong: null,
        emaRelation: "n.d.",
        closeEmaRelation: "n.d.",
        adx: null,
        adxText: "n.d."
      };
    }

    const i = c.length - 1;
    const vols = c.map(x => (isNum(x.volume) && x.volume >= 0) ? x.volume : null);
    const closes = c.map(x => x.close);
    const smaV = calcSMA(vols, volN);
    const sdV = calcStdevBiased(vols, volN);
    const emaShortArr = calcEMA(closes, emaF);
    const emaLongArr = calcEMA(closes, emaS);
    const { adx: adxArr } = calcDMI(c, adxLen, adxLen);

    let volHigh = null;
    let volZ = null;
    const curV = vols[i];
    const mu = i >= 1 ? smaV[i - 1] : null;
    const sd = i >= 1 ? sdV[i - 1] : null;
    if (isNum(curV) && isNum(mu) && isNum(sd)) {
      const seuil = mu + volK * sd;
      const refVol = Math.max(Math.abs(curV), Math.abs(seuil));
      const facteur = refVol > 0 ? Math.pow(10, 13 - Math.floor(Math.log10(refVol))) : 1.0;
      volHigh = Math.round(curV * facteur) > Math.round(seuil * facteur) ? 1 : 0;
      volZ = sd > 0 ? (curV - mu) / sd : null;
    }

    const volText = volHigh === null
      ? "n.d."
      : (volHigh === 1 ? "Oui" : "Non") + (volZ === null ? " · σ nul, z n.d." : " · z " + volZ.toFixed(2));

    const rel = (x, y) => (!isNum(x) || !isNum(y)) ? "n.d." : (x > y ? "Au-dessus" : x < y ? "Au-dessous" : "Égalité");
    const eShort = emaShortArr[i];
    const eLong = emaLongArr[i];
    const force = adxArr[i];

    let adxText = "n.d.";
    if (isNum(force)) {
      const rounded1 = Math.round(force * 10) / 10;
      const precis = (force > adxRef && rounded1 <= adxRef) || (force <= adxRef && rounded1 > adxRef);
      const valStr = precis ? force.toFixed(4) : force.toFixed(1);
      adxText = valStr + (force > adxRef ? " > " : " ≤ ") + adxRef;
    }

    return {
      version: "v4.3",
      available: true,
      barStartParis: formatParisDateTime(c[i].time),
      barEndParis: formatParisDateTime(c[i].time + 14400),
      volHigh,
      volZ,
      volText,
      emaShort: eShort,
      emaLong: eLong,
      emaRelation: rel(eShort, eLong),
      closeEmaRelation: rel(c[i].close, eShort),
      adx: force,
      adxText
    };
  }

  // ==========================================================================
  // 4. PANNEAU INDICATEURS v4.3
  // ==========================================================================
  function computePanneauIndicateurs(candles, tf, opts) {
    const o = opts || {};
    const closedOnly = o.closedOnly !== undefined ? o.closedOnly : true;
    const periodeRsi = o.periodeRsi || 14;
    const haut = o.haut !== undefined ? o.haut : 70.0;
    const bas = o.bas !== undefined ? o.bas : 30.0;
    const pRapide = o.pRapide || 20;
    const pLente = o.pLente || 50;
    const pAtr = o.pAtr || 24;
    const pSma = o.pSma || 200;

    const c = sanitizeCandles(candles, closedOnly);
    if (c.length === 0) {
      return {
        version: "v4.3",
        rsi: null,
        rsiZone: "n.d.",
        emaRelation: "n.d.",
        lastCrossText: "n.d. sur cet historique",
        lastCrossDir: 0,
        atrPct: null,
        atrRankPct: null,
        atrWindowBars: 0,
        distSma200Pct: null,
        closeTimeParis: "n.d."
      };
    }

    const closes = c.map(x => x.close);
    const rsiArr = calcRSI(closes, periodeRsi);
    const emaF = calcEMA(closes, pRapide);
    const emaS = calcEMA(closes, pLente);
    const atrArr = calcATR(c, pAtr);
    const smaArr = calcSMA(closes, pSma);
    const atrPctArr = closes.map((cl, idx) => (cl > 0 && isNum(atrArr[idx])) ? (100 * atrArr[idx]) / cl : null);

    const sec = TF_SECONDS[tf] || 900;
    const fen = Math.max(20, Math.min(2880, Math.round((30 * 86400) / sec)));
    const rankArr = calcPercentRank(atrPctArr, fen);

    let lastCrossDir = 0;
    let lastCrossBar = null;
    let lastCrossTime = null;
    for (let i = 1; i < c.length; i++) {
      if (isNum(emaF[i - 1]) && isNum(emaS[i - 1]) && isNum(emaF[i]) && isNum(emaS[i])) {
        if (emaF[i - 1] <= emaS[i - 1] && emaF[i] > emaS[i]) {
          lastCrossDir = 1;
          lastCrossBar = i;
          lastCrossTime = c[i].time;
        } else if (emaF[i - 1] >= emaS[i - 1] && emaF[i] < emaS[i]) {
          lastCrossDir = -1;
          lastCrossBar = i;
          lastCrossTime = c[i].time;
        }
      }
    }

    const i = c.length - 1;
    const r = rsiArr[i];
    const rsiZone = !isNum(r) ? "n.d." : (r >= haut ? "zone haute" : r <= bas ? "zone basse" : "zone médiane");
    const cmp = (x, y) => (!isNum(x) || !isNum(y)) ? "n.d." : (x > y ? "Au-dessus" : x < y ? "Au-dessous" : "Égalité");
    const lastCrossText = lastCrossBar === null
      ? "n.d. sur cet historique"
      : (lastCrossDir === 1 ? "Rapide passée au-dessus" : "Rapide passée au-dessous") +
        " · " + (i - lastCrossBar) + " barre(s) · " + formatParisDateTime(lastCrossTime);
    const sma = smaArr[i];
    const distSma200Pct = (isNum(sma) && sma > 0) ? (100 * (c[i].close - sma)) / sma : null;

    return {
      version: "v4.3",
      rsi: r,
      rsiZone,
      emaRelation: cmp(emaF[i], emaS[i]),
      lastCrossText,
      lastCrossDir,
      atrPct: atrPctArr[i],
      atrRankPct: rankArr[i],
      atrWindowBars: fen,
      distSma200Pct,
      closeTimeParis: formatParisDateTime(c[i].time)
    };
  }

  // ==========================================================================
  // 5. RSI COULEURS v4.3 (avec divergences strictes Div H / Div B)
  // ==========================================================================
  function computeRsiCouleurs(candles, opts) {
    const o = opts || {};
    const closedOnly = o.closedOnly !== undefined ? o.closedOnly : true;
    const periodeRsi = o.periodeRsi || 14;
    const haut = o.haut !== undefined ? o.haut : 70.0;
    const bas = o.bas !== undefined ? o.bas : 30.0;
    const divPiv = o.divPiv || 5;
    const divMin = o.divMin || 5;
    const divMax = o.divMax || 60;

    const c = sanitizeCandles(candles, closedOnly);
    const closes = c.map(x => x.close);
    const rsi = calcRSI(closes, periodeRsi);
    const divergences = [];

    let dvPlPrix = null, dvPlRsi = null, dvPlBar = null;
    let dvPhPrix = null, dvPhRsi = null, dvPhBar = null;

    for (let i = 2 * divPiv; i < c.length; i++) {
      const bP = i - divPiv;
      const cL = c[bP].low;
      const cH = c[bP].high;
      let creux = true;
      let sommet = true;
      for (let k = i - 2 * divPiv; k <= i; k++) {
        if (k === bP) continue;
        if (c[k].low <= cL) creux = false;
        if (c[k].high >= cH) sommet = false;
        if (!creux && !sommet) break;
      }
      const rP = rsi[bP];
      if (creux) {
        const eP = dvPlBar !== null ? bP - dvPlBar : 0;
        if (dvPlPrix !== null && isNum(dvPlRsi) && isNum(rP) && eP >= divMin && eP <= divMax && cL < dvPlPrix && rP > dvPlRsi) {
          divergences.push({
            type: "Div H",
            label: "Divergence haussière (constat)",
            fromBar: dvPlBar,
            toBar: bP,
            fromTime: c[dvPlBar].time,
            toTime: c[bP].time,
            fromRsi: dvPlRsi,
            toRsi: rP,
            priceFrom: dvPlPrix,
            priceTo: cL,
            timeParis: formatParisDateTime(c[bP].time)
          });
        }
        dvPlPrix = cL;
        dvPlRsi = rP;
        dvPlBar = bP;
      }
      if (sommet) {
        const eH = dvPhBar !== null ? bP - dvPhBar : 0;
        if (dvPhPrix !== null && isNum(dvPhRsi) && isNum(rP) && eH >= divMin && eH <= divMax && cH > dvPhPrix && rP < dvPhRsi) {
          divergences.push({
            type: "Div B",
            label: "Divergence baissière (constat)",
            fromBar: dvPhBar,
            toBar: bP,
            fromTime: c[dvPhBar].time,
            toTime: c[bP].time,
            fromRsi: dvPhRsi,
            toRsi: rP,
            priceFrom: dvPhPrix,
            priceTo: cH,
            timeParis: formatParisDateTime(c[bP].time)
          });
        }
        dvPhPrix = cH;
        dvPhRsi = rP;
        dvPhBar = bP;
      }
    }

    const lastRsi = rsi.length ? rsi[rsi.length - 1] : null;
    const zone = !isNum(lastRsi) ? "n.d." : (lastRsi >= haut ? "Zone haute (≥" + haut + ")" : lastRsi <= bas ? "Zone basse (≤" + bas + ")" : "Zone médiane");

    return {
      version: "v4.3",
      rsiSeries: rsi,
      lastRsi,
      zone,
      divergences,
      lastDivergence: divergences.length ? divergences[divergences.length - 1] : null
    };
  }

  // ==========================================================================
  // 6. RÈGLE « REBOND EN COURS » = 0 (PREENREGISTREMENT_v1.md)
  // ==========================================================================
  function computeRebondCheck(candles, opts) {
    const o = opts || {};
    const closedOnly = o.closedOnly !== undefined ? o.closedOnly : true;
    const dropPct = o.dropPct !== undefined ? o.dropPct : 0.05; // 5 % par défaut
    const lookback = o.lookback || 24;
    const holdBars = o.holdBars || 3;
    const pivLen = o.pivLen || 3;

    const c = sanitizeCandles(candles, closedOnly);
    if (c.length < lookback + pivLen * 2 + 1) {
      return { rebondEnCours: 0, etat: "Historique insuffisant", dropEpisode: false };
    }

    let episodeOpen = -1;
    let h0Idx = -1;
    let lowVal = Infinity;
    let lowIdx = -1;
    let confirmed = false;

    for (let t = lookback; t < c.length; t++) {
      // Cherche le plus haut des 24 dernières barres
      let maxH = -Infinity;
      let maxHIdx = t;
      for (let k = t - lookback + 1; k <= t; k++) {
        if (c[k].high > maxH) { maxH = c[k].high; maxHIdx = k; }
      }
      const drop = maxH > 0 ? (maxH - c[t].low) / maxH : 0;

      if (episodeOpen < 0 && drop >= dropPct) {
        episodeOpen = t;
        h0Idx = maxHIdx;
        lowVal = c[t].low;
        lowIdx = t;
        confirmed = false;
      } else if (episodeOpen >= 0) {
        if (t - episodeOpen > 72) {
          episodeOpen = -1;
          confirmed = false;
          continue;
        }
        if (c[t].low < lowVal) {
          lowVal = c[t].low;
          lowIdx = t;
        }
        const lowHeld = (t - lowIdx) >= holdBars;
        // Dernier pivot haut 3/3 confirmé avec indice >= h0Idx
        let lastPivotHigh = null;
        for (let p = Math.max(h0Idx, pivLen); p <= t - pivLen; p++) {
          let isP = true;
          for (let k = p - pivLen; k <= p + pivLen; k++) {
            if (k === p) continue;
            if (c[k].high >= c[p].high) { isP = false; break; }
          }
          if (isP) lastPivotHigh = c[p].high;
        }
        if (lowHeld && lastPivotHigh !== null && c[t].close > lastPivotHigh) {
          confirmed = true;
          episodeOpen = -1;
        } else {
          confirmed = false;
        }
      }
    }

    // Règle explicite : en cours de chute ou sans confirmation complète, rebondEnCours = 0
    return {
      rebondEnCours: confirmed ? 1 : 0,
      etat: confirmed ? "Cassure de structure confirmée (constat)" : (episodeOpen >= 0 ? "Chute en cours · rebond non confirmé (0)" : "Aucun épisode de chute (0)"),
      dropEpisode: episodeOpen >= 0
    };
  }

  // ==========================================================================
  // 7. GARDE-FOU RISQUE AU STOP (PLAFOND 100 €)
  // ==========================================================================
  function computePositionRisk(pos, ceilingEur, capitalEur) {
    let baseCap = 100;
    let capEur = null;
    if (ceilingEur && typeof ceilingEur === "object") {
      if (isNum(ceilingEur.ceilingEur) && Number(ceilingEur.ceilingEur) > 0) baseCap = Number(ceilingEur.ceilingEur);
      if (isNum(ceilingEur.capitalEur) && Number(ceilingEur.capitalEur) > 0) capEur = Number(ceilingEur.capitalEur);
    } else {
      if (isNum(ceilingEur) && Number(ceilingEur) > 0) baseCap = Number(ceilingEur);
      if (isNum(capitalEur) && Number(capitalEur) > 0) capEur = Number(capitalEur);
    }
    if (capEur === null && pos && isNum(pos.capitalEur) && Number(pos.capitalEur) > 0) {
      capEur = Number(pos.capitalEur);
    }
    const cap = capEur !== null ? Number(Math.min(capEur * 0.01, baseCap).toFixed(2)) : baseCap;

    if (!pos || !isNum(pos.entry) || Number(pos.entry) <= 0) {
      return {
        valid: false,
        riskUsdc: null,
        pctOfCeiling: null,
        overCeiling: false,
        rr: null,
        stopDistPct: null,
        ceilingEur: cap,
        baseCeilingEur: baseCap,
        capitalEur: capEur,
        leverage: 1,
        notionalUsdc: null,
        effectiveLeverage: null,
        leverageAlert: false,
        leverageWarning: null
      };
    }
    const entry = Number(pos.entry);
    const stop = isNum(pos.stop) && Number(pos.stop) > 0 ? Number(pos.stop) : null;
    const tp = isNum(pos.tp) && Number(pos.tp) > 0 ? Number(pos.tp) : null;
    const margin = isNum(pos.margin) && Number(pos.margin) > 0 ? Number(pos.margin) : null;
    const leverage = isNum(pos.leverage) && Number(pos.leverage) > 0 ? Number(pos.leverage) : 1;

    const stopDist = stop !== null ? Math.abs(entry - stop) : null;
    const stopDistPct = stopDist !== null ? (stopDist / entry) * 100 : null;
    const tpDist = tp !== null ? Math.abs(tp - entry) : null;
    const rr = (stopDist !== null && stopDist > 0 && tpDist !== null && tpDist > 0) ? tpDist / stopDist : null;

    const notionalUsdc = margin !== null ? margin * leverage : null;
    const effectiveLeverage = (capEur !== null && notionalUsdc !== null)
      ? Number((notionalUsdc / capEur).toFixed(4))
      : leverage;
    const leverageAlert = leverage > 1 || (effectiveLeverage !== null && effectiveLeverage > 1);
    const maxLevSeen = Math.max(leverage, effectiveLeverage || leverage);
    const leverageWarning = leverageAlert
      ? "Levier effectif > 1× (" + Number(maxLevSeen.toFixed(2)) + "×) — limite PRISM au-dessus de 1×"
      : null;

    let riskUsdc = null;
    let pctOfCeiling = null;
    let overCeiling = false;
    if (margin !== null && stopDist !== null) {
      riskUsdc = margin * leverage * (stopDist / entry);
      pctOfCeiling = (riskUsdc / cap) * 100;
      overCeiling = riskUsdc > cap;
    }

    return {
      valid: true,
      riskUsdc,
      pctOfCeiling,
      overCeiling,
      rr,
      stopDistPct,
      ceilingEur: cap,
      baseCeilingEur: baseCap,
      capitalEur: capEur,
      leverage,
      notionalUsdc,
      effectiveLeverage,
      leverageAlert,
      leverageWarning
    };
  }

  return {
    TF_SECONDS,
    sanitizeCandles,
    formatParisDateTime,
    formatParisTimeHM,
    calcSMA,
    calcEMA,
    calcRMA,
    calcStdevBiased,
    calcATR,
    calcDMI,
    calcRSI,
    calcPercentRank,
    pasAuto,
    computeBiais60,
    computeNiveaux,
    computeConstats4H,
    computePanneauIndicateurs,
    computeRsiCouleurs,
    computeRebondCheck,
    computePositionRisk
  };
});
