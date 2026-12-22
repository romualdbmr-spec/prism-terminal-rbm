/**
 * PRISM Terminal — Module v0.8.0 (0 EUR, 100 % local, outil pédagogique)
 * 1. Lexique pédagogique en français clair (Mode Débutant / Pro)
 * 2. Lecture factuelle du jour (constats objectifs MTF 4H/1H/15m, volatilité, funding, zones observées)
 * 3. Mes scénarios privés : calculs de risque en €, taille max, R/R, contrôle 4 points, proximité prix
 *
 * Règle stricte : aucun signal d'achat/vente, aucune prévision, aucun conseil en investissement.
 */
(function (root, factory) {
  if (typeof module === "object" && module.exports) {
    module.exports = factory();
  } else {
    root.PrismV080 = factory();
  }
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  const PEDAGOGICAL_NOTICE = "Constats factuels et outil pédagogique — aucun conseil en investissement.";

  const BANNED_SIGNAL_PATTERNS = [
    /\bacheter\b/i,
    /\bvendre\b/i,
    /signal\s+d['’]achat/i,
    /signal\s+de\s+vente/i,
    /\bpr[eé]vision\b/i,
    /\brecommandation\b/i
  ];

  function containsBannedSignalWords(text) {
    const s = String(text || "");
    return BANNED_SIGNAL_PATTERNS.some((rx) => rx.test(s));
  }

  // ==========================================================================
  // 1. LEXIQUE PÉDAGOGIQUE (FRANÇAIS SIMPLE)
  // ==========================================================================
  const GLOSSARY_FR = {
    funding: {
      term: "Funding (Frais de financement)",
      short: "Frais échangés toutes les 8 h entre positions haussières et baissières.",
      detail: "Sur les contrats perpétuels OKX, un taux positif signifie que les positions haussières versent des frais aux positions baissières toutes les 8 h (et inversement s'il est négatif). L'heure du prochain règlement est affichée en heure de Paris."
    },
    levier: {
      term: "Levier",
      short: "Multiplicateur qui augmente la taille exposée et le risque.",
      detail: "Un levier ×5 ou ×10 multiplie d'autant les variations de prix sur ta marge. Plus le levier est élevé, plus le prix de liquidation se rapproche de ton prix d'entrée."
    },
    stop: {
      term: "Stop / Seuil d'invalidation",
      short: "Prix limite où ton scénario n'est plus valable.",
      detail: "Fixer un seuil d'invalidation avant d'agir permet de calculer à l'avance la perte maximale en euros si le marché part dans l'autre sens."
    },
    liquidation: {
      term: "Liquidation",
      short: "Prix auquel la plateforme clôture de force une position.",
      detail: "Si ta marge ne suffit plus à couvrir la perte latente, l'exchange ferme la position automatiquement. Ton seuil d'invalidation doit toujours rester bien avant la liquidation."
    },
    open_interest: {
      term: "Open Interest (Intérêt ouvert)",
      short: "Montant total des contrats perpétuels actuellement ouverts.",
      detail: "Une hausse de l'Open Interest indique que de nouveaux capitaux entrent sur les contrats perpétuels ; une baisse indique que des positions se referment."
    },
    rr: {
      term: "Ratio Gain / Risque (R/R)",
      short: "Rapport entre l'objectif visé et la perte acceptée.",
      detail: "Exemple : un ratio de 1 : 2,0 signifie que la distance jusqu'à ton objectif est deux fois plus grande que la distance jusqu'à ton seuil d'invalidation."
    },
    lotb: {
      term: "Niveaux & biais",
      short: "5 lectures techniques objectives sur clôtures confirmées.",
      detail: "Regroupe le Biais 1H (60m), les constats de volume 4H, les niveaux de prix clés, les zones RSI et le filtre horaire en heure de Paris. Ce sont des constats factuels, jamais des ordres."
    },
    volatilite: {
      term: "Volatilité",
      short: "Amplitude habituelle des variations de prix.",
      detail: "Mesurée ici par l'ATR % (variation moyenne par bougie). Plus la volatilité est forte, plus les mouvements sont rapides et plus les marges de sécurité doivent être larges."
    }
  };

  // ==========================================================================
  // UTILITAIRES MATH & FORMATAGE (EUROPE/PARIS)
  // ==========================================================================
  function formatParisHM(ms) {
    if (!Number.isFinite(ms) || ms <= 0) return "—";
    try {
      const d = new Date(ms);
      return new Intl.DateTimeFormat("fr-FR", {
        timeZone: "Europe/Paris",
        hour: "2-digit",
        minute: "2-digit",
        hour12: false
      }).format(d);
    } catch (_) {
      return "—";
    }
  }

  function formatSmartPrice(px) {
    if (!Number.isFinite(px)) return "—";
    const abs = Math.abs(px);
    if (abs >= 1000) return px.toFixed(1);
    if (abs >= 10) return px.toFixed(2);
    if (abs >= 1) return px.toFixed(3);
    if (abs >= 0.01) return px.toFixed(5);
    return px.toFixed(7);
  }

  function calcEmaSeries(values, period) {
    if (!Array.isArray(values) || values.length < period || period <= 0) return [];
    const k = 2 / (period + 1);
    let ema = 0;
    for (let i = 0; i < period; i++) ema += values[i];
    ema /= period;
    const out = [ema];
    for (let i = period; i < values.length; i++) {
      ema = values[i] * k + ema * (1 - k);
      out.push(ema);
    }
    return out;
  }

  function detectCandleTrend(candles) {
    if (!Array.isArray(candles) || candles.length < 22) return "Neutre";
    // Use closed candles (drop last candle if we have plenty, else keep all)
    const closed = candles.length > 25 ? candles.slice(0, -1) : candles;
    const closes = closed.map((c) => Number(c.close)).filter(Number.isFinite);
    if (closes.length < 21) return "Neutre";

    const fastP = closes.length >= 55 ? 20 : 9;
    const slowP = closes.length >= 55 ? 50 : 21;
    const emaFast = calcEmaSeries(closes, fastP);
    const emaSlow = calcEmaSeries(closes, slowP);
    if (!emaFast.length || !emaSlow.length) return "Neutre";

    const f = emaFast[emaFast.length - 1];
    const s = emaSlow[emaSlow.length - 1];
    const last = closes[closes.length - 1];
    const spreadPct = s > 0 ? ((f - s) / s) * 100 : 0;

    if (last > f && f > s && spreadPct >= 0.12) return "Haussier";
    if (last < f && f < s && spreadPct <= -0.12) return "Baissier";
    return "Neutre";
  }

  function calcAtrPct(candles, period) {
    const p = period || 14;
    if (!Array.isArray(candles) || candles.length < p + 2) return null;
    const closed = candles.slice(0, -1);
    const start = Math.max(1, closed.length - p);
    let sumTr = 0;
    let count = 0;
    for (let i = start; i < closed.length; i++) {
      const c = closed[i];
      const prev = closed[i - 1];
      if (!c || !prev) continue;
      const h = Number(c.high), l = Number(c.low), pc = Number(prev.close);
      if (!Number.isFinite(h) || !Number.isFinite(l) || !Number.isFinite(pc)) continue;
      const tr = Math.max(h - l, Math.abs(h - pc), Math.abs(l - pc));
      sumTr += tr;
      count++;
    }
    if (!count) return null;
    const lastClose = Number(closed[closed.length - 1].close);
    if (!Number.isFinite(lastClose) || lastClose <= 0) return null;
    return ((sumTr / count) / lastClose) * 100;
  }

  // ==========================================================================
  // 2. LECTURE FACTUELLE DU JOUR (100 % CONSTATS OBJECTIFS)
  // ==========================================================================
  function computeDailyReading(opts) {
    const o = opts || {};
    const instId = String(o.instId || "BTC-USDT-SWAP");
    const c4h = Array.isArray(o.candles4H) ? o.candles4H : [];
    const c1h = Array.isArray(o.candles1H) ? o.candles1H : [];
    const c15 = Array.isArray(o.candles15m) ? o.candles15m : [];
    const ticker = o.ticker || null;
    const funding = o.funding || null;

    const trend4H = detectCandleTrend(c4h);
    const trend1H = detectCandleTrend(c1h);
    const trend15m = detectCandleTrend(c15);

    const lastFromCandles = c15.length
      ? Number(c15[c15.length - 1].close)
      : (c1h.length ? Number(c1h[c1h.length - 1].close) : (c4h.length ? Number(c4h[c4h.length - 1].close) : NaN));
    const lastPrice = ticker && Number.isFinite(Number(ticker.last)) ? Number(ticker.last) : lastFromCandles;

    const atr4hPct = calcAtrPct(c4h, 14);
    const atr15mPct = calcAtrPct(c15, 14);
    const volPct = Number.isFinite(atr4hPct) ? atr4hPct : atr15mPct;

    let range24hPct = null;
    if (ticker && Number.isFinite(Number(ticker.high24h)) && Number.isFinite(Number(ticker.low24h)) && Number(ticker.low24h) > 0) {
      range24hPct = ((Number(ticker.high24h) - Number(ticker.low24h)) / Number(ticker.low24h)) * 100;
    }

    // Readability badge
    const allBull = trend4H === "Haussier" && trend1H === "Haussier" && trend15m === "Haussier";
    const allBear = trend4H === "Baissier" && trend1H === "Baissier" && trend15m === "Baissier";
    const isVolatile = (Number.isFinite(atr4hPct) && atr4hPct >= 3.5) || (Number.isFinite(range24hPct) && range24hPct >= 9.0);

    let readability = "Mixte";
    let readabilityClass = "warn";
    if (isVolatile) {
      readability = "Volatil";
      readabilityClass = "warn";
    } else if (allBull || allBear) {
      readability = "Aligné";
      readabilityClass = allBull ? "bull" : "bear";
    }

    // Observed key levels from recent 4H closed candles (fallback 1H)
    const refCandles = c4h.length >= 10 ? c4h.slice(-25, -1) : (c1h.length >= 10 ? c1h.slice(-30, -1) : c15.slice(-30, -1));
    let highZone = null;
    let lowZone = null;
    if (refCandles.length > 0) {
      const highs = refCandles.map((c) => Number(c.high)).filter(Number.isFinite);
      const lows = refCandles.map((c) => Number(c.low)).filter(Number.isFinite);
      if (highs.length) highZone = Math.max.apply(null, highs);
      if (lows.length) lowZone = Math.min.apply(null, lows);
    }
    const midLevel = (Number.isFinite(highZone) && Number.isFinite(lowZone)) ? (highZone + lowZone) / 2 : null;
    const buffer = (Number.isFinite(highZone) && Number.isFinite(lowZone)) ? (highZone - lowZone) * 0.08 : 0;
    const invalidationBull = Number.isFinite(lowZone) ? Math.max(0, lowZone - buffer) : null;
    const invalidationBear = Number.isFinite(highZone) ? highZone + buffer : null;

    // Funding
    const fRate = funding && Number.isFinite(Number(funding.fundingRate ?? funding.rate))
      ? Number(funding.fundingRate ?? funding.rate) * 100
      : null;
    const fNextMs = funding && Number.isFinite(Number(funding.fundingTime ?? funding.nextFundingTime ?? funding.nextTime))
      ? Number(funding.fundingTime ?? funding.nextFundingTime ?? funding.nextTime)
      : null;
    const nextFundingParis = formatParisHM(fNextMs);

    const fundingText = fRate !== null
      ? ((fRate >= 0 ? "+" : "") + fRate.toFixed(4) + " %" + (nextFundingParis !== "—" ? " (règlement " + nextFundingParis + " Paris)" : ""))
      : "indisponible";

    const volText = Number.isFinite(volPct)
      ? ("ATR " + volPct.toFixed(2) + " %" + (Number.isFinite(range24hPct) ? " · amplitude 24 h : " + range24hPct.toFixed(1) + " %" : ""))
      : "données insuffisantes";

    const alignmentDesc = allBull
      ? "alignement haussier 4H / 1H / 15m"
      : (allBear ? "alignement baissier 4H / 1H / 15m" : "unités de temps non alignées");

    const line1 = "Tendance observée : 4H " + trend4H + ", 1H " + trend1H + ", 15m " + trend15m + " (" + alignmentDesc + ").";
    const line2 = "Volatilité : " + volText + " · Funding : " + fundingText + ".";
    const line3 = (Number.isFinite(lowZone) && Number.isFinite(highZone))
      ? ("Niveaux clés observés (4H) : zone basse " + formatSmartPrice(lowZone) + " · zone haute " + formatSmartPrice(highZone) + " · prix actuel " + formatSmartPrice(lastPrice) + ".")
      : ("Prix actuel observé : " + formatSmartPrice(lastPrice) + " (historique insuffisant pour borner les zones 4H).");

    return {
      instId,
      symbol: instId.replace("-USDT-SWAP", "").replace("-USDT", ""),
      lastPrice: Number.isFinite(lastPrice) ? lastPrice : null,
      trends: { "4H": trend4H, "1H": trend1H, "15m": trend15m },
      readability,
      readabilityClass,
      volatilityPct: Number.isFinite(volPct) ? volPct : null,
      range24hPct: Number.isFinite(range24hPct) ? range24hPct : null,
      fundingPct: fRate,
      nextFundingParis,
      levels: {
        highZone,
        lowZone,
        midLevel,
        invalidationBull,
        invalidationBear
      },
      summaryLines: [line1, line2, line3],
      notice: PEDAGOGICAL_NOTICE
    };
  }

  // ==========================================================================
  // 3. MES SCÉNARIOS PRIVÉS (CALCULS, CONTRÔLE 4 POINTS, PROXIMITÉ)
  // ==========================================================================
  function normalizePrivateSetup(raw) {
    const r = raw || {};
    const instId = String(r.instId || "BTC-USDT-SWAP").trim().toUpperCase();
    const direction = String(r.direction || "HAUSSIER").toUpperCase() === "BAISSIER" ? "BAISSIER" : "HAUSSIER";
    const zoneMin = Number(r.zoneMin);
    const zoneMaxRaw = (r.zoneMax !== "" && r.zoneMax !== null && r.zoneMax !== undefined) ? Number(r.zoneMax) : null;
    const zoneMax = (zoneMaxRaw !== null && Number.isFinite(zoneMaxRaw) && zoneMaxRaw > 0) ? zoneMaxRaw : null;
    const invalidation = Number(r.invalidation);
    const target = Number(r.target);
    const riskBudgetEur = Number(r.riskBudgetEur);
    return {
      id: String(r.id || ("setup_" + Date.now() + "_" + Math.floor(Math.random() * 1000))),
      instId,
      direction,
      zoneMin: Number.isFinite(zoneMin) && zoneMin > 0 ? zoneMin : NaN,
      zoneMax,
      invalidation: Number.isFinite(invalidation) && invalidation > 0 ? invalidation : NaN,
      target: Number.isFinite(target) && target > 0 ? target : NaN,
      riskBudgetEur: Number.isFinite(riskBudgetEur) && riskBudgetEur > 0 ? riskBudgetEur : 50,
      note: String(r.note || "").trim().slice(0, 140),
      updatedAt: Number.isFinite(Number(r.updatedAt)) ? Number(r.updatedAt) : Date.now()
    };
  }

  function calcOpenPositionRisk(pos) {
    if (!pos) return 0;
    const entry = Number(pos.entry);
    const stop = Number(pos.stop);
    const margin = Number(pos.margin);
    const lev = Number.isFinite(Number(pos.leverage)) && Number(pos.leverage) > 0 ? Number(pos.leverage) : 1;
    if (!Number.isFinite(entry) || entry <= 0 || !Number.isFinite(stop) || stop <= 0 || !Number.isFinite(margin) || margin <= 0) return 0;
    return margin * lev * (Math.abs(entry - stop) / entry);
  }

  function computePrivateSetupMetrics(rawSetup, opts) {
    const s = normalizePrivateSetup(rawSetup);
    const o = opts || {};
    const ceilingEur = Number.isFinite(o.ceilingEur) && o.ceilingEur > 0 ? o.ceilingEur : 100;
    const existingPositions = (o.existingPositions && typeof o.existingPositions === "object") ? o.existingPositions : {};

    // Compute reference entry price (midpoint if range provided)
    let zLow = s.zoneMin;
    let zHigh = s.zoneMax;
    if (Number.isFinite(zLow) && Number.isFinite(zHigh) && zHigh < zLow) {
      const tmp = zLow; zLow = zHigh; zHigh = tmp;
    }
    const entryRef = (Number.isFinite(zLow) && Number.isFinite(zHigh))
      ? (zLow + zHigh) / 2
      : zLow;

    const hasEntry = Number.isFinite(entryRef) && entryRef > 0;
    const hasStop = Number.isFinite(s.invalidation) && s.invalidation > 0;
    const hasTarget = Number.isFinite(s.target) && s.target > 0;

    // Coherence check
    let coherent = false;
    let coherenceLabel = "Données incomplètes";
    let coherenceStatus = "neutral";

    if (hasEntry && hasStop && hasTarget) {
      if (s.direction === "HAUSSIER") {
        if (s.invalidation >= entryRef) {
          coherenceLabel = "Invalidation doit être sous la zone (Haussier)";
          coherenceStatus = "danger";
        } else if (s.target <= entryRef) {
          coherenceLabel = "Objectif doit être au-dessus de la zone (Haussier)";
          coherenceStatus = "danger";
        } else {
          coherent = true;
          coherenceLabel = "Sens, invalidation et objectif cohérents";
          coherenceStatus = "ok";
        }
      } else {
        if (s.invalidation <= entryRef) {
          coherenceLabel = "Invalidation doit être au-dessus de la zone (Baissier)";
          coherenceStatus = "danger";
        } else if (s.target >= entryRef) {
          coherenceLabel = "Objectif doit être sous la zone (Baissier)";
          coherenceStatus = "danger";
        } else {
          coherent = true;
          coherenceLabel = "Sens, invalidation et objectif cohérents";
          coherenceStatus = "ok";
        }
      }
    } else if (hasEntry && hasStop) {
      const validDir = (s.direction === "HAUSSIER" && s.invalidation < entryRef) ||
                       (s.direction === "BAISSIER" && s.invalidation > entryRef);
      if (!validDir) {
        coherenceLabel = "Seuil d'invalidation inversé par rapport au sens";
        coherenceStatus = "danger";
      } else {
        coherenceLabel = "Objectif manquant";
        coherenceStatus = "warn";
      }
    }

    const stopDistAbs = (hasEntry && hasStop) ? Math.abs(entryRef - s.invalidation) : null;
    const stopDistPct = (stopDistAbs !== null && entryRef > 0) ? (stopDistAbs / entryRef) * 100 : null;
    const targetDistAbs = (hasEntry && hasTarget) ? Math.abs(s.target - entryRef) : null;
    const targetDistPct = (targetDistAbs !== null && entryRef > 0) ? (targetDistAbs / entryRef) * 100 : null;

    let maxPositionNotionalEur = null;
    let maxPositionUnits = null;
    if (stopDistPct !== null && stopDistPct > 0 && Number.isFinite(s.riskBudgetEur) && s.riskBudgetEur > 0) {
      maxPositionNotionalEur = s.riskBudgetEur / (stopDistPct / 100);
      maxPositionUnits = maxPositionNotionalEur / entryRef;
    }

    let rr = null;
    if (coherent && stopDistAbs > 0 && targetDistAbs > 0) {
      rr = targetDistAbs / stopDistAbs;
    }

    // Check 1: Risk budget vs cap (100 €)
    let riskStatus = "ok";
    let riskLabel = s.riskBudgetEur.toFixed(0) + " € / " + ceilingEur + " € (sous plafond)";
    if (s.riskBudgetEur > ceilingEur) {
      riskStatus = "danger";
      riskLabel = s.riskBudgetEur.toFixed(0) + " € > plafond " + ceilingEur + " €";
    }

    // Check 2: R/R >= 2
    let rrStatus = "neutral";
    let rrLabel = "n.d.";
    if (rr !== null) {
      if (rr >= 2) {
        rrStatus = "ok";
        rrLabel = "1 : " + rr.toFixed(2) + " (≥ 2,0)";
      } else if (rr >= 1.5) {
        rrStatus = "warn";
        rrLabel = "1 : " + rr.toFixed(2) + " (< 2,0)";
      } else {
        rrStatus = "danger";
        rrLabel = "1 : " + rr.toFixed(2) + " (< 1,5)";
      }
    }

    // Check 4: Correlation & cumulative exposure with local open positions
    let existingRisk = 0;
    const sameSideAssets = [];
    const targetSide = s.direction === "BAISSIER" ? "SHORT" : "LONG";
    for (const [sym, pos] of Object.entries(existingPositions)) {
      if (!pos || !Number.isFinite(Number(pos.entry)) || Number(pos.entry) <= 0) continue;
      existingRisk += calcOpenPositionRisk(pos);
      const pSide = String(pos.side || "LONG").toUpperCase() === "SHORT" ? "SHORT" : "LONG";
      if (pSide === targetSide) sameSideAssets.push(sym.replace("-USDT-SWAP", ""));
    }
    const projectedTotalRisk = existingRisk + s.riskBudgetEur;
    let corrStatus = "ok";
    let corrLabel = "Exposition projetée : " + projectedTotalRisk.toFixed(0) + " € / " + ceilingEur + " €";
    if (projectedTotalRisk > ceilingEur) {
      corrStatus = "danger";
      corrLabel = "Risque cumulé projeté " + projectedTotalRisk.toFixed(0) + " € > " + ceilingEur + " €";
    } else if (sameSideAssets.length > 0) {
      corrStatus = "warn";
      corrLabel = "Déjà exposé même sens (" + sameSideAssets.join(", ") + ") · " + projectedTotalRisk.toFixed(0) + " €";
    }

    const checks = {
      risk: { status: riskStatus, label: riskLabel },
      rr: { status: rrStatus, label: rrLabel },
      coherence: { status: coherenceStatus, label: coherenceLabel },
      correlation: { status: corrStatus, label: corrLabel, projectedTotalRisk, sameSideAssets }
    };

    const statuses = [riskStatus, rrStatus, coherenceStatus, corrStatus];
    const okCount = statuses.filter((x) => x === "ok").length;
    let globalStatus = "neutral";
    let globalLabel = okCount + "/4 conformes";
    if (statuses.includes("danger")) {
      globalStatus = "danger";
      globalLabel = "Alerte garde-fou (" + okCount + "/4)";
    } else if (statuses.includes("warn")) {
      globalStatus = "warn";
      globalLabel = "À affiner (" + okCount + "/4)";
    } else if (okCount === 4) {
      globalStatus = "ok";
      globalLabel = "4/4 conformes";
    }

    return {
      valid: coherent && maxPositionNotionalEur !== null,
      entryRef: hasEntry ? entryRef : null,
      zoneLow: Number.isFinite(zLow) ? zLow : null,
      zoneHigh: Number.isFinite(zHigh) ? zHigh : null,
      stopDistAbs,
      stopDistPct,
      targetDistAbs,
      targetDistPct,
      maxPositionNotionalEur,
      maxPositionUnits,
      rr,
      coherent,
      checks,
      okCount,
      globalStatus,
      globalLabel
    };
  }

  function computeSetupProximity(rawSetup, currentPrice) {
    const s = normalizePrivateSetup(rawSetup);
    const px = Number(currentPrice);
    if (!Number.isFinite(px) || px <= 0 || !Number.isFinite(s.zoneMin)) {
      return { status: "unknown", label: "Prix indisponible", distPct: null };
    }

    // 1. Check invalidation crossed
    if (Number.isFinite(s.invalidation)) {
      if (s.direction === "HAUSSIER" && px <= s.invalidation) {
        const d = ((s.invalidation - px) / s.invalidation) * 100;
        return { status: "invalidated", label: "Seuil d'invalidation franchi", distPct: d };
      }
      if (s.direction === "BAISSIER" && px >= s.invalidation) {
        const d = ((px - s.invalidation) / s.invalidation) * 100;
        return { status: "invalidated", label: "Seuil d'invalidation franchi", distPct: d };
      }
    }

    // 2. Check target reached
    if (Number.isFinite(s.target)) {
      if (s.direction === "HAUSSIER" && px >= s.target) {
        return { status: "target_reached", label: "Objectif atteint", distPct: 0 };
      }
      if (s.direction === "BAISSIER" && px <= s.target) {
        return { status: "target_reached", label: "Objectif atteint", distPct: 0 };
      }
    }

    // 3. Check watched zone
    let zLow = s.zoneMin;
    let zHigh = Number.isFinite(s.zoneMax) ? s.zoneMax : s.zoneMin;
    if (zHigh < zLow) { const t = zLow; zLow = zHigh; zHigh = t; }

    // For a single price point, treat ±0.35% around the price as "in zone"
    const tol = zLow === zHigh ? zLow * 0.0035 : 0;
    if (px >= zLow - tol && px <= zHigh + tol) {
      return { status: "in_zone", label: "Dans la zone surveillée", distPct: 0 };
    }

    const nearestEdge = px < zLow ? zLow : zHigh;
    const distPct = (Math.abs(px - nearestEdge) / px) * 100;

    if (distPct <= 1.5) {
      return {
        status: "near",
        label: "Proche de la zone (" + distPct.toFixed(2) + " %)",
        distPct
      };
    }

    return {
      status: "waiting",
      label: "En attente (à " + distPct.toFixed(2) + " %)",
      distPct
    };
  }

  return {
    PEDAGOGICAL_NOTICE,
    GLOSSARY_FR,
    containsBannedSignalWords,
    formatParisHM,
    formatSmartPrice,
    detectCandleTrend,
    calcAtrPct,
    computeDailyReading,
    normalizePrivateSetup,
    computePrivateSetupMetrics,
    computeSetupProximity
  };
});
