/* =========================================================================
 * PRISM Terminal v1.5 — Socle mathématique, validation des données & traçabilité
 * - Séparation stricte LIVE OKX vs SIMULATEUR FICTIF
 * - Bougies closes par défaut (confirm === "1"), détection des trous et cours figés
 *   sans remplissage artificiel
 * - Module 1 : Régime & Concentration de volatilité (ATR%, VR 24h log, même heure UTC, N_eq)
 * - Module 2 : Bêta glissant & « Écart au modèle BTC » (α, β, R², ε_t hors-échantillon, Sans une journée)
 * - Module 3 : Labo / Académie (« Une bougie, deux histoires », « Anatomie du risque & liquidation » fictif)
 * - 0 signal • 0 cible • 0 recommandation • 0 URL externe
 * ========================================================================= */
(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) {
    module.exports = api;
  }
  if (root) {
    root.PRISM_V150_CORE = api;
  }
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  const METHOD_VERSION = "v1.5.0";

  const MANDATORY_NOTICES = Object.freeze([
    "Le trading de crypto-actifs comporte un risque de perte pouvant aller jusqu'à la totalité du capital.",
    "Ce contenu est informatif et éducatif. Il ne constitue pas un conseil en investissement.",
    "PRISM Trading n'est ni affilié, ni sponsorisé, ni approuvé par OKX. OKX est cité uniquement comme source des données.",
    "0 VIP • 0 lien affilié • 0 signal"
  ]);

  const DEFAULT_FEE_PER_SIDE_PCT = 0.06; // Référence PRISM : 0,06 % par côté (~0,12 % A/R)

  // -------------------------------------------------------------------------
  // Utilitaires temps (Europe/Paris UTC+1 + UTC)
  // -------------------------------------------------------------------------
  function formatParisAndUtc(tsSec) {
    if (!Number.isFinite(tsSec) || tsSec <= 0) {
      return { paris: "Indisponible", utc: "Indisponible", isoUtc: null };
    }
    const d = new Date(tsSec * 1000);
    let paris = "";
    try {
      const pFmt = new Intl.DateTimeFormat("fr-FR", {
        timeZone: "Europe/Paris",
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
        hour12: false
      });
      paris = pFmt.format(d) + " (Paris)";
    } catch (_) {
      paris = d.toISOString().slice(0, 16).replace("T", " ") + " (UTC)";
    }
    const iso = d.toISOString();
    const utc = iso.slice(8, 10) + "/" + iso.slice(5, 7) + "/" + iso.slice(0, 4) + " " + iso.slice(11, 16) + " UTC";
    return { paris, utc, isoUtc: iso };
  }

  function formatAgeLabel(ageSec) {
    if (!Number.isFinite(ageSec) || ageSec < 0) return "Indisponible";
    if (ageSec < 60) return Math.round(ageSec) + " s";
    if (ageSec < 3600) return Math.round(ageSec / 60) + " min";
    const h = Math.floor(ageSec / 3600);
    const m = Math.round((ageSec % 3600) / 60);
    return h + " h " + (m < 10 ? "0" : "") + m;
  }

  function barToSeconds(bar) {
    const map = {
      "1m": 60,
      "5m": 300,
      "15m": 900,
      "30m": 1800,
      "1H": 3600,
      "4H": 14400,
      "1D": 86400,
      "1Dutc": 86400
    };
    return map[bar] || 3600;
  }

  // -------------------------------------------------------------------------
  // Socle commun de validation des données (sans remplissage artificiel)
  // -------------------------------------------------------------------------
  function filterClosedCandles(rawCandles, barSec, nowSec) {
    if (!Array.isArray(rawCandles)) return [];
    const now = Number.isFinite(nowSec) ? nowSec : Math.floor(Date.now() / 1000);
    const step = Number.isFinite(barSec) && barSec > 0 ? barSec : 3600;
    const byTime = new Map();

    for (const c of rawCandles) {
      if (!c || !Number.isFinite(c.time)) continue;
      const o = Number(c.open);
      const h = Number(c.high);
      const l = Number(c.low);
      const cl = Number(c.close);
      if (![o, h, l, cl].every(Number.isFinite)) continue;
      if (o <= 0 || h <= 0 || l <= 0 || cl <= 0) continue;
      if (h < l || h < Math.max(o, cl) - 1e-12 || l > Math.min(o, cl) + 1e-12) continue;

      // Bougies closes par défaut : confirm === "1" si présent, sinon clôture échue
      let isClosed = false;
      if (c.confirm !== undefined && c.confirm !== null && String(c.confirm) !== "") {
        isClosed = String(c.confirm) === "1";
      } else {
        isClosed = (c.time + step) <= now;
      }
      if (!isClosed) continue;

      byTime.set(c.time, {
        time: c.time,
        open: o,
        high: h,
        low: l,
        close: cl,
        volume: Number.isFinite(Number(c.volume)) ? Number(c.volume) : 0,
        confirm: "1"
      });
    }

    return Array.from(byTime.values()).sort((a, b) => a.time - b.time);
  }

  function validateCandles(rawCandles, options) {
    const opts = options || {};
    const bar = opts.bar || "1H";
    const barSec = opts.barSec || barToSeconds(bar);
    const minRequired = Number.isFinite(opts.minRequired) ? opts.minRequired : 20;
    const maxStaleSec = Number.isFinite(opts.maxStaleSec) ? opts.maxStaleSec : barSec * 3;
    const nowSec = Number.isFinite(opts.nowSec) ? opts.nowSec : Math.floor(Date.now() / 1000);
    const source = opts.source || "OKX";
    const mode = opts.mode === "FICTIF" ? "FICTIF" : "LIVE";

    const closed = filterClosedCandles(rawCandles, barSec, nowSec);
    const n = closed.length;

    let gaps = 0;
    let missingBars = 0;
    let flatBars = 0;
    let frozenRuns = 0;
    let consecutiveFlat = 0;

    for (let i = 0; i < n; i++) {
      const c = closed[i];
      const isFlat = (c.high === c.low && c.open === c.close);
      if (isFlat) {
        flatBars += 1;
        consecutiveFlat += 1;
        if (consecutiveFlat === 3) frozenRuns += 1;
      } else {
        consecutiveFlat = 0;
      }
      if (i > 0) {
        const dt = c.time - closed[i - 1].time;
        if (dt > barSec * 1.1) {
          gaps += 1;
          missingBars += Math.max(1, Math.round(dt / barSec) - 1);
        }
      }
    }

    const lastCloseSec = n > 0 ? closed[n - 1].time + barSec : null;
    const ageSec = lastCloseSec !== null ? Math.max(0, nowSec - lastCloseSec) : null;
    const isStale = mode === "LIVE" && ageSec !== null && ageSec > maxStaleSec;

    let status = "ok";
    const warnings = [];
    if (n < minRequired) {
      status = "insufficient";
      warnings.push("Données insuffisantes (" + n + "/" + minRequired + " bougies closes requises).");
    }
    if (gaps > 0) {
      if (status === "ok") status = "degraded";
      warnings.push(gaps + " trou(s) détecté(s) (" + missingBars + " bougie(s) manquante(s), aucun remplissage artificiel).");
    }
    if (frozenRuns > 0 || (n > 0 && flatBars / n > 0.15)) {
      if (status === "ok") status = "degraded";
      warnings.push("Cours figés détectés (" + flatBars + " bougie(s) plate(s)).");
    }
    if (isStale) {
      if (status === "ok") status = "stale";
      warnings.push("Données anciennes (âge : " + formatAgeLabel(ageSec) + ").");
    }

    const tsFmt = formatParisAndUtc(lastCloseSec);

    return {
      candles: closed,
      status,
      warnings,
      trace: {
        source,
        mode,
        bar,
        barSec,
        n,
        N: Array.isArray(rawCandles) ? rawCandles.length : 0,
        minRequired,
        gaps,
        missingBars,
        flatBars,
        frozenRuns,
        lastCloseSec,
        lastCloseParis: tsFmt.paris,
        lastCloseUtc: tsFmt.utc,
        ageSec,
        ageLabel: mode === "FICTIF" ? "Jeu fictif local" : formatAgeLabel(ageSec),
        methodVersion: METHOD_VERSION
      }
    };
  }

  // -------------------------------------------------------------------------
  // Utilitaires statistiques
  // -------------------------------------------------------------------------
  function computePercentileExclCurrent(currentValue, historicalValues) {
    if (!Number.isFinite(currentValue) || !Array.isArray(historicalValues)) {
      return { percentile: null, N: 0, below: 0, equal: 0 };
    }
    const valid = historicalValues.filter(Number.isFinite);
    const N = valid.length;
    if (N === 0) return { percentile: null, N: 0, below: 0, equal: 0 };
    let below = 0;
    let equal = 0;
    for (let i = 0; i < N; i++) {
      if (valid[i] < currentValue) below += 1;
      else if (valid[i] === currentValue) equal += 1;
    }
    const percentile = 100 * (below + 0.5 * equal) / N;
    return { percentile, N, below, equal };
  }

  function computeATR14(candles, period) {
    const p = Number.isFinite(period) && period >= 2 ? period : 14;
    if (!Array.isArray(candles) || candles.length < p + 1) return [];
    const trs = [];
    for (let i = 1; i < candles.length; i++) {
      const cur = candles[i];
      const prev = candles[i - 1];
      const tr = Math.max(
        cur.high - cur.low,
        Math.abs(cur.high - prev.close),
        Math.abs(cur.low - prev.close)
      );
      trs.push({ time: cur.time, tr, close: cur.close });
    }
    const out = [];
    let atr = 0;
    for (let i = 0; i < trs.length; i++) {
      if (i < p) {
        atr += trs[i].tr;
        if (i === p - 1) {
          atr /= p;
          out.push({
            time: trs[i].time,
            atr,
            atrPct: 100 * atr / trs[i].close,
            close: trs[i].close
          });
        }
      } else {
        // Lissage de Wilder
        atr = ((atr * (p - 1)) + trs[i].tr) / p;
        out.push({
          time: trs[i].time,
          atr,
          atrPct: 100 * atr / trs[i].close,
          close: trs[i].close
        });
      }
    }
    return out;
  }

  // -------------------------------------------------------------------------
  // MODULE 1 — Régime & Concentration de volatilité
  // -------------------------------------------------------------------------
  function computeVarianceClock(closed1HCandles) {
    if (!Array.isArray(closed1HCandles) || closed1HCandles.length < 25) {
      return {
        status: "insufficient",
        vr24hPct: null,
        nEq: null,
        top1SharePct: null,
        top3SharePct: null,
        bars: [],
        N: Array.isArray(closed1HCandles) ? closed1HCandles.length : 0
      };
    }
    // 25 dernières bougies 1H closes => 24 rendements logarithmiques
    const slice = closed1HCandles.slice(-25);
    const items = [];
    let sumR2 = 0;
    for (let i = 1; i < slice.length; i++) {
      const prev = slice[i - 1];
      const cur = slice[i];
      // Ne pas enjamber un trou > 1H
      if (cur.time - prev.time > 3600 * 1.1) {
        return {
          status: "degraded",
          reason: "Trou détecté dans les 24 dernières bougies 1H closes.",
          vr24hPct: null,
          nEq: null,
          top1SharePct: null,
          top3SharePct: null,
          bars: [],
          N: slice.length - 1
        };
      }
      const r = Math.log(cur.close / prev.close);
      const r2 = r * r;
      sumR2 += r2;
      const d = new Date(cur.time * 1000);
      const hourUtc = d.getUTCHours();
      items.push({
        time: cur.time,
        hourUtc,
        labelUtc: (hourUtc < 10 ? "0" : "") + hourUtc + "h",
        r,
        rPct: r * 100,
        r2
      });
    }

    const vr24hPct = 100 * Math.sqrt(sumR2);
    if (sumR2 <= 1e-18) {
      return {
        status: "degraded",
        reason: "Variance nulle sur les 24 dernières heures (cours figés).",
        vr24hPct: 0,
        nEq: null,
        top1SharePct: null,
        top3SharePct: null,
        bars: items.map(it => Object.assign({}, it, { weight: 0, weightPct: 0 })),
        N: items.length
      };
    }

    let sumW2 = 0;
    const bars = items.map(it => {
      const w = it.r2 / sumR2;
      sumW2 += w * w;
      return Object.assign({}, it, { weight: w, weightPct: w * 100 });
    });

    const nEq = sumW2 > 0 ? 1 / sumW2 : null;
    const sortedW = bars.map(b => b.weightPct).sort((a, b) => b - a);
    const top1SharePct = sortedW[0] || 0;
    const top3SharePct = (sortedW[0] || 0) + (sortedW[1] || 0) + (sortedW[2] || 0);

    return {
      status: "ok",
      vr24hPct,
      nEq,
      top1SharePct,
      top3SharePct,
      bars,
      N: bars.length
    };
  }

  function computeSameUtcHourRangePercentile(closed1HCandles) {
    if (!Array.isArray(closed1HCandles) || closed1HCandles.length < 48) {
      return {
        status: "insufficient",
        cutoffHourUtc: null,
        currentRangePct: null,
        percentile: null,
        N: 0,
        historicalRanges: []
      };
    }

    // Regrouper par jour UTC (YYYY-MM-DD)
    const byDay = new Map();
    for (const c of closed1HCandles) {
      const d = new Date(c.time * 1000);
      const dayKey = d.toISOString().slice(0, 10);
      const hUtc = d.getUTCHours();
      if (!byDay.has(dayKey)) byDay.set(dayKey, []);
      byDay.get(dayKey).push({ hourUtc: hUtc, open: c.open, high: c.high, low: c.low, close: c.close });
    }

    const days = Array.from(byDay.keys()).sort();
    const currentDayKey = days[days.length - 1];
    const currentBars = byDay.get(currentDayKey).sort((a, b) => a.hourUtc - b.hourUtc);
    const cutoffHourUtc = currentBars[currentBars.length - 1].hourUtc;

    function windowRangePct(bars, maxHour) {
      const subset = bars.filter(b => b.hourUtc <= maxHour);
      if (subset.length === 0) return null;
      const firstOpen = subset[0].open;
      if (!(firstOpen > 0)) return null;
      let hi = -Infinity;
      let lo = Infinity;
      for (const b of subset) {
        if (b.high > hi) hi = b.high;
        if (b.low < lo) lo = b.low;
      }
      return 100 * (hi - lo) / firstOpen;
    }

    const currentRangePct = windowRangePct(currentBars, cutoffHourUtc);
    const historicalRanges = [];
    for (let i = 0; i < days.length - 1; i++) {
      const dBars = byDay.get(days[i]).sort((a, b) => a.hourUtc - b.hourUtc);
      // Exiger au moins la moitié des heures attendues dans la fenêtre [0..cutoffHourUtc]
      const expected = cutoffHourUtc + 1;
      const inWin = dBars.filter(b => b.hourUtc <= cutoffHourUtc);
      if (inWin.length < Math.max(1, Math.ceil(expected * 0.75))) continue;
      const rPct = windowRangePct(dBars, cutoffHourUtc);
      if (Number.isFinite(rPct)) {
        historicalRanges.push({ day: days[i], rangePct: rPct });
      }
    }

    const pctRes = computePercentileExclCurrent(
      currentRangePct,
      historicalRanges.map(x => x.rangePct)
    );

    return {
      status: historicalRanges.length >= 5 ? "ok" : "insufficient",
      currentDayUtc: currentDayKey,
      cutoffHourUtc,
      windowLabelUtc: "00h → " + (cutoffHourUtc < 9 ? "0" : "") + (cutoffHourUtc + 1) + "h UTC",
      currentRangePct,
      percentile: pctRes.percentile,
      N: pctRes.N,
      historicalRanges
    };
  }

  function computeVolatilityRegime(raw1HCandles, raw1DCandles, options) {
    const opts = options || {};
    const val1H = validateCandles(raw1HCandles, {
      bar: "1H",
      minRequired: 48,
      nowSec: opts.nowSec,
      source: opts.source || "OKX",
      mode: opts.mode || "LIVE"
    });
    const val1D = validateCandles(raw1DCandles, {
      bar: "1D",
      minRequired: 16,
      nowSec: opts.nowSec,
      source: opts.source || "OKX",
      mode: opts.mode || "LIVE"
    });

    const atrSeries = computeATR14(val1D.candles, 14);
    const latestAtr = atrSeries.length > 0 ? atrSeries[atrSeries.length - 1] : null;
    const atrHistExclCurrent = atrSeries.length > 1
      ? atrSeries.slice(0, -1).map(x => x.atrPct)
      : [];
    const atrPctile = latestAtr
      ? computePercentileExclCurrent(latestAtr.atrPct, atrHistExclCurrent)
      : { percentile: null, N: 0 };

    const varianceClock = computeVarianceClock(val1H.candles);
    const intradaySameHour = computeSameUtcHourRangePercentile(val1H.candles);

    return {
      atr14Pct: latestAtr ? latestAtr.atrPct : null,
      atr14Abs: latestAtr ? latestAtr.atr : null,
      atr14Close: latestAtr ? latestAtr.close : null,
      atr14Percentile: atrPctile.percentile,
      atr14HistN: atrPctile.N,
      varianceClock,
      intradaySameHour,
      validation1H: val1H,
      validation1D: val1D
    };
  }

  // -------------------------------------------------------------------------
  // MODULE 2 — Bêta glissant & « Écart au modèle BTC »
  // -------------------------------------------------------------------------
  function olsRegression(xs, ys) {
    const n = Math.min(xs.length, ys.length);
    if (n < 3) return { status: "insufficient", n };
    let sumX = 0;
    let sumY = 0;
    for (let i = 0; i < n; i++) {
      sumX += xs[i];
      sumY += ys[i];
    }
    const meanX = sumX / n;
    const meanY = sumY / n;

    let varX = 0;
    let varY = 0;
    let covXY = 0;
    for (let i = 0; i < n; i++) {
      const dx = xs[i] - meanX;
      const dy = ys[i] - meanY;
      varX += dx * dx;
      varY += dy * dy;
      covXY += dx * dy;
    }

    if (varX <= 1e-12) {
      return {
        status: "suspended",
        reason: "Variance du BTC quasi nulle sur la fenêtre : calcul suspendu.",
        n,
        beta: null,
        alpha: null,
        r2: null
      };
    }

    const beta = covXY / varX;
    const alpha = meanY - beta * meanX;
    const r2 = varY > 1e-18 ? (covXY * covXY) / (varX * varY) : 0;

    return {
      status: "ok",
      n,
      beta,
      alpha,
      r2: Math.max(0, Math.min(1, r2)),
      meanX,
      meanY,
      varX,
      varY
    };
  }

  function computeRollingBetaAndResidual(rawAssetCandles, rawBtcCandles, options) {
    const opts = options || {};
    const windowSize = Number.isFinite(opts.window) && opts.window >= 10 ? Math.floor(opts.window) : 30;
    const bar = opts.bar || "1D";
    const barSec = barToSeconds(bar);

    const valA = validateCandles(rawAssetCandles, {
      bar,
      barSec,
      minRequired: windowSize + 2,
      nowSec: opts.nowSec,
      source: opts.source || "OKX",
      mode: opts.mode || "LIVE"
    });
    const valB = validateCandles(rawBtcCandles, {
      bar,
      barSec,
      minRequired: windowSize + 2,
      nowSec: opts.nowSec,
      source: opts.source || "OKX",
      mode: opts.mode || "LIVE"
    });

    // Synchroniser par timestamp exact
    const mapB = new Map();
    for (const c of valB.candles) mapB.set(c.time, c);
    const aligned = [];
    for (const cA of valA.candles) {
      const cB = mapB.get(cA.time);
      if (cB) aligned.push({ time: cA.time, a: cA, b: cB });
    }

    // ATR antérieur sur BTC pour qualifier les chocs BTC (descriptif uniquement)
    const btcAtrSeries = computeATR14(aligned.map(x => x.b), 14);
    const btcAtrByTime = new Map();
    for (const it of btcAtrSeries) btcAtrByTime.set(it.time, it.atr);

    // Rendements logarithmiques synchronisés (sans sauter de trou > 1.1 * barSec)
    const returns = [];
    for (let i = 1; i < aligned.length; i++) {
      const prev = aligned[i - 1];
      const cur = aligned[i];
      if (cur.time - prev.time > barSec * 1.1) continue;
      const rA = Math.log(cur.a.close / prev.a.close);
      const rB = Math.log(cur.b.close / prev.b.close);
      const prevAtrB = btcAtrByTime.get(prev.time);
      const absMoveB = Math.abs(cur.b.close - prev.b.close);
      let btcShock = "normal";
      if (Number.isFinite(prevAtrB) && prevAtrB > 0 && absMoveB > 2 * prevAtrB) {
        btcShock = cur.b.close >= prev.b.close ? "positif" : "négatif";
      }
      returns.push({
        time: cur.time,
        dayUtc: new Date(cur.time * 1000).toISOString().slice(0, 10),
        rA,
        rB,
        rAPct: rA * 100,
        rBPct: rB * 100,
        btcShock
      });
    }

    if (returns.length < windowSize + 1) {
      return {
        status: "insufficient",
        reason: "Observations synchronisées insuffisantes (" + returns.length + "/" + (windowSize + 1) + ").",
        window: windowSize,
        N: returns.length,
        latest: null,
        withoutOneDay: null,
        points: [],
        validationAsset: valA,
        validationBtc: valB
      };
    }

    // Fenêtre d'estimation strictement antérieure [end - windowSize .. end - 1]
    // Observation hors-échantillon t = returns[returns.length - 1]
    const obsT = returns[returns.length - 1];
    const estWindow = returns.slice(returns.length - 1 - windowSize, returns.length - 1);
    const xs = estWindow.map(p => p.rB);
    const ys = estWindow.map(p => p.rA);
    const fit = olsRegression(xs, ys);

    if (fit.status !== "ok") {
      return {
        status: fit.status,
        reason: fit.reason || "Régression impossible.",
        window: windowSize,
        N: estWindow.length,
        latest: null,
        withoutOneDay: null,
        points: estWindow,
        validationAsset: valA,
        validationBtc: valB
      };
    }

    // Résidu hors-échantillon : ε_t = r_{A,t} - α_{t-1} - β_{t-1} * r_{B,t}
    const residualT = obsT.rA - fit.alpha - fit.beta * obsT.rB;

    // Bouton pédagogique « Sans une journée » : retirer la séance au |r_B| le plus extrême
    let maxIdx = 0;
    for (let i = 1; i < estWindow.length; i++) {
      if (Math.abs(estWindow[i].rB) > Math.abs(estWindow[maxIdx].rB)) {
        maxIdx = i;
      }
    }
    const removedPoint = estWindow[maxIdx];
    const reducedWindow = estWindow.filter((_, idx) => idx !== maxIdx);
    const fitReduced = olsRegression(
      reducedWindow.map(p => p.rB),
      reducedWindow.map(p => p.rA)
    );
    const residualReduced = fitReduced.status === "ok"
      ? obsT.rA - fitReduced.alpha - fitReduced.beta * obsT.rB
      : null;

    // Comptage descriptif des chocs BTC dans la fenêtre (positifs vs négatifs)
    const shockStats = {
      positif: estWindow.filter(p => p.btcShock === "positif").length,
      negatif: estWindow.filter(p => p.btcShock === "négatif").length
    };

    return {
      status: "ok",
      window: windowSize,
      N: estWindow.length,
      nonIndependenceNote: "Les fenêtres glissantes se recouvrent : les estimations successives ne sont pas indépendantes.",
      latest: {
        beta: fit.beta,
        alpha: fit.alpha,
        alphaPct: fit.alpha * 100,
        r2: fit.r2,
        residualT,
        residualTPct: residualT * 100,
        obsT
      },
      withoutOneDay: {
        removedPoint,
        status: fitReduced.status,
        beta: fitReduced.beta,
        alpha: fitReduced.alpha,
        alphaPct: fitReduced.alpha !== null ? fitReduced.alpha * 100 : null,
        r2: fitReduced.r2,
        deltaBeta: fitReduced.beta !== null ? fitReduced.beta - fit.beta : null,
        residualT: residualReduced,
        residualTPct: residualReduced !== null ? residualReduced * 100 : null,
        N: reducedWindow.length
      },
      shockStats,
      points: estWindow,
      obsT,
      validationAsset: valA,
      validationBtc: valB
    };
  }

  // -------------------------------------------------------------------------
  // MODULE 3a — Labo / Académie : « Une bougie, deux histoires »
  // -------------------------------------------------------------------------
  function analyzeSubCandles(subCandles) {
    if (!Array.isArray(subCandles) || subCandles.length < 2) {
      return { status: "insufficient", N: 0 };
    }
    const open = subCandles[0].open;
    const close = subCandles[subCandles.length - 1].close;
    let high = -Infinity;
    let low = Infinity;
    let highIdx = 0;
    let lowIdx = 0;
    let pathLen = 0;

    for (let i = 0; i < subCandles.length; i++) {
      const c = subCandles[i];
      if (c.high > high) { high = c.high; highIdx = i; }
      if (c.low < low) { low = c.low; lowIdx = i; }
      if (i > 0) {
        pathLen += Math.abs(c.close - subCandles[i - 1].close);
      }
    }

    const netMove = Math.abs(close - open);
    const range = high - low;
    const order = highIdx < lowIdx ? "Haut d'abord, puis Bas" : (lowIdx < highIdx ? "Bas d'abord, puis Haut" : "Simultané");
    const tortuosity = netMove > 1e-12 ? pathLen / netMove : null;

    return {
      status: "ok",
      N: subCandles.length,
      open,
      high,
      low,
      close,
      rangePct: open > 0 ? 100 * range / open : 0,
      highIdx,
      lowIdx,
      order,
      pathLen,
      netMove,
      tortuosity
    };
  }

  function buildFictiveCandleStories() {
    // Deux parcours 1m strictement fictifs (base 100) produisant EXACTEMENT la même bougie 1H :
    // O = 100.0, H = 103.0, L = 97.5, C = 101.2
    const n = 60;
    function interp(anchors) {
      const pts = [];
      for (let m = 0; m < n; m++) {
        let seg = 0;
        while (seg < anchors.length - 2 && m > anchors[seg + 1][0]) seg++;
        const [t0, v0] = anchors[seg];
        const [t1, v1] = anchors[seg + 1];
        const ratio = t1 === t0 ? 0 : (m - t0) / (t1 - t0);
        const val = v0 + (v1 - v0) * Math.max(0, Math.min(1, ratio));
        pts.push(Number(val.toFixed(3)));
      }
      return pts;
    }

    // Histoire A : chute d'abord à 97.5 (min 14), puis remontée à 103.0 (min 46), clôture 101.2
    const pathA = interp([[0, 100.0], [14, 97.5], [30, 100.4], [46, 103.0], [59, 101.2]]);
    // Histoire B : hausse d'abord à 103.0 (min 12), puis chute à 97.5 (min 42), clôture 101.2
    const pathB = interp([[0, 100.0], [12, 103.0], [28, 99.8], [42, 97.5], [59, 101.2]]);

    function toSubCandles(prices) {
      return prices.map((p, i) => {
        const prev = i === 0 ? prices[0] : prices[i - 1];
        return {
          minute: i,
          open: prev,
          high: Math.max(prev, p),
          low: Math.min(prev, p),
          close: p
        };
      });
    }

    const subA = toSubCandles(pathA);
    const subB = toSubCandles(pathB);
    return {
      mode: "FICTIF",
      ohlc: { open: 100.0, high: 103.0, low: 97.5, close: 101.2 },
      storyA: { label: "Histoire A · Bas d'abord (−2,5 %), puis rebond", subCandles: subA, stats: analyzeSubCandles(subA) },
      storyB: { label: "Histoire B · Haut d'abord (+3,0 %), puis purge", subCandles: subB, stats: analyzeSubCandles(subB) }
    };
  }

  // -------------------------------------------------------------------------
  // MODULE 3b — Labo / Académie : « Anatomie du risque & liquidation » (FICTIF)
  // -------------------------------------------------------------------------
  function simulateRiskAnatomy(params) {
    const p = params || {};
    const entryPrice = 100; // Actif strictement fictif base 100
    const capitalEur = Math.max(100, Number(p.capitalEur) || 1000);
    const riskBudgetEur = Math.max(1, Number(p.riskBudgetEur) || 10);
    const riskBudgetPct = 100 * riskBudgetEur / capitalEur;
    const exposureEur = Math.max(10, Number(p.exposureEur) || 1000);
    const leverage = Math.max(1, Math.min(10, Number(p.leverage) || 1));
    const side = p.side === "short" ? "short" : "long";
    const feePerSidePct = Number.isFinite(Number(p.feePerSidePct)) ? Math.max(0, Number(p.feePerSidePct)) : DEFAULT_FEE_PER_SIDE_PCT;
    const slippagePct = Number.isFinite(Number(p.slippagePct)) ? Math.max(0, Number(p.slippagePct)) : 0.05;
    const maintMarginRate = Number.isFinite(Number(p.maintMarginRate)) ? Math.max(0.001, Number(p.maintMarginRate)) : 0.005; // 0,5 %

    const initialMarginEur = exposureEur / leverage;
    const maintMarginEur = exposureEur * maintMarginRate;
    const feesRoundTripEur = exposureEur * (2 * feePerSidePct / 100);
    // Glissement aller-retour (entrée + sortie) : compté 2× sur l'exposition
    const slippageRoundTripPct = 2 * slippagePct;
    const slippageEur = exposureEur * (slippageRoundTripPct / 100);
    const frictionsEur = feesRoundTripEur + slippageEur;

    // Distance pédagogique estimée au seuil de maintenance (jamais annoncée comme exacte)
    // En modèle isolé simplifié : perte tolérée avant seuil de maintenance ≈ marge initiale - marge de maintenance
    // Ex. Long 10× / 0,5 % maintenance => (1/10 - 0,005) = 9,5 %
    const estMaintMovePct = Math.max(0, ((1 / leverage) - maintMarginRate) * 100);
    const estMaintPrice = side === "long"
      ? entryPrice * (1 - estMaintMovePct / 100)
      : entryPrice * (1 + estMaintMovePct / 100);

    // 4 chocs symétriques obligatoires : -10 %, -5 %, +5 %, +10 %
    const shockPcts = [-10, -5, 5, 10];
    const shocks = shockPcts.map(shockPct => {
      const exitPrice = entryPrice * (1 + shockPct / 100);
      const directionalMove = side === "long" ? (shockPct / 100) : (-shockPct / 100);
      const grossPnlEur = exposureEur * directionalMove;
      const netPnlEur = grossPnlEur - frictionsEur;
      const remainingMargin = initialMarginEur + netPnlEur;
      const maintBreached = remainingMargin <= maintMarginEur;

      return {
        shockPct,
        exitPrice: Number(exitPrice.toFixed(2)),
        grossPnlEur: maintBreached ? null : Number(grossPnlEur.toFixed(2)),
        netPnlEur: maintBreached ? null : Number(netPnlEur.toFixed(2)),
        netPnlPctCapital: maintBreached ? null : Number((100 * netPnlEur / capitalEur).toFixed(2)),
        exceedsRiskBudget: maintBreached ? true : (netPnlEur < -riskBudgetEur),
        maintBreached,
        statusLabel: maintBreached
          ? "Seuil de maintenance franchi — calcul interrompu (estimation pédagogique)"
          : (netPnlEur < -riskBudgetEur ? "Perte supérieure au budget défini" : "Dans le budget défini")
      };
    });

    const warnings = [];
    if (leverage > 1) {
      warnings.push("Cadre PRISM : levier ≤ 1×. Le levier " + leverage + "× est affiché uniquement en simulateur fictif pour illustrer la réduction de marge et le risque de liquidation.");
    }
    if (riskBudgetPct > 1) {
      warnings.push("Budget de perte (" + riskBudgetPct.toFixed(2) + " % du capital) supérieur au repère PRISM (≤ 1 % / trade).");
    }

    return {
      mode: "FICTIF",
      assetLabel: "Actif fictif (base 100)",
      entryPrice,
      capitalEur,
      riskBudgetEur,
      riskBudgetPct: Number(riskBudgetPct.toFixed(2)),
      exposureEur,
      leverage,
      side,
      feePerSidePct,
      feesRoundTripPct: Number((2 * feePerSidePct).toFixed(4)),
      slippagePct,
      slippageRoundTripPct,
      slippageNote: "Glissement aller-retour (entrée + sortie) : " + slippagePct + " % par côté, soit " + slippageRoundTripPct + " % au total.",
      maintMarginRatePct: Number((maintMarginRate * 100).toFixed(2)),
      initialMarginEur: Number(initialMarginEur.toFixed(2)),
      maintMarginEur: Number(maintMarginEur.toFixed(2)),
      feesRoundTripEur: Number(feesRoundTripEur.toFixed(2)),
      slippageEur: Number(slippageEur.toFixed(2)),
      frictionsEur: Number(frictionsEur.toFixed(2)),
      estMaintMovePct: Number(estMaintMovePct.toFixed(2)),
      estMaintPrice: Number(estMaintPrice.toFixed(2)),
      shocks,
      warnings,
      pedagogicalNotes: [
        "À exposition constante, augmenter le levier réduit la marge initiale et rapproche le seuil de maintenance, sans modifier la perte brute avant liquidation.",
        "En cas de gap ou de glissement, la perte réelle peut dépasser le budget de risque : un stop au marché ne garantit jamais le prix de sortie.",
        "Le seuil de liquidation réel dépend du prix de référence du contrat, des paliers de maintenance et des règles de la plateforme : l'estimation affichée n'est jamais exacte."
      ]
    };
  }

  // Normalisation d'un identifiant d'instrument OKX saisi librement (ex. "ena" -> "ENA-USDT")
  function normalizeOkxInstId(input) {
    if (input === null || input === undefined) return null;
    const s = String(input).trim().toUpperCase().replace(/\s+/g, "").replace(/[\/_]/g, "-");
    if (!s) return null;
    if (!/^[A-Z0-9]{1,15}(-[A-Z0-9]{2,10}(-SWAP)?)?$/.test(s)) return null;
    if (s.indexOf("-") === -1) return s + "-USDT";
    return s;
  }

  // Convertit un instrument du graphique principal (ex. "ENA-USDT-SWAP") en paire spot OKX
  function chartInstToSpot(inst) {
    const n = normalizeOkxInstId(inst);
    if (!n) return null;
    return n.replace(/-SWAP$/, "");
  }

  return {
    normalizeOkxInstId,
    chartInstToSpot,
    METHOD_VERSION,
    MANDATORY_NOTICES,
    DEFAULT_FEE_PER_SIDE_PCT,
    formatParisAndUtc,
    formatAgeLabel,
    barToSeconds,
    filterClosedCandles,
    validateCandles,
    computePercentileExclCurrent,
    computeATR14,
    computeVarianceClock,
    computeSameUtcHourRangePercentile,
    computeVolatilityRegime,
    olsRegression,
    computeRollingBetaAndResidual,
    analyzeSubCandles,
    buildFictiveCandleStories,
    simulateRiskAnatomy
  };
});
