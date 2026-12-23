/**
 * PRISM Terminal v1.6.1 — Core de calcul pur (0 DOM, 0 réseau, 100 % descriptif, 0 signal)
 *
 * Modules couverts :
 * 1. Normalisation des positions & métriques par position (exposition, risque au stop, R/R, distance SL → Liquidation)
 * 2. Résumé de risque cumulé & corrélation directionnelle du portefeuille
 * 3. Simulateur « Stress-Test Choc Marché » (chocs % rapides ou curseur libre)
 * 4. Mètre de bruit ATR (ratio |Prix - SL| / ATR)
 * 5. Score de Robustesse (/100) en 4 critères transparents (25 pts chacun)
 * 6. Filtrage & comptage statut Journal (ouvert / cloture)
 *
 * Comprendre avant d'agir · 0 VIP • 0 lien affilié • 0 signal
 */
(function (root, factory) {
  if (typeof module === "object" && module.exports) {
    module.exports = factory();
  } else {
    root.PrismV160Core = factory();
  }
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  const VERSION = "1.6.1";
  // v1.6.1 (R5) : frais taker estimés 0,06 % par côté = 0,12 % aller-retour de la taille notionnelle.
  const FEE_RATE_PER_SIDE = 0.0006;
  const FEE_RATE_ROUND_TRIP = 0.0012;
  const RISK_FRAMEWORK_LABEL = "Cadre PRISM : 1 % / trade · 3 % cumulé";
  const LEVERAGE_ALERT_LABEL = "Levier > 1× (limite PRISM)";
  const SIGNATURE = "Comprendre avant d'agir · 0 VIP • 0 lien affilié • 0 signal";
  const DEFAULT_RISK_CAP_USDC = 100;

  function toNum(v) {
    if (v === null || v === undefined || v === "") return null;
    if (typeof v === "number") return Number.isFinite(v) ? v : null;
    if (typeof v === "string") {
      const cleaned = v.replace(/\s+/g, "").replace(",", ".");
      if (!cleaned) return null;
      const n = Number(cleaned);
      return Number.isFinite(n) ? n : null;
    }
    return null;
  }

  function toPosNum(v) {
    const n = toNum(v);
    return n !== null && n > 0 ? n : null;
  }

  function normalizeSide(side) {
    return String(side || "LONG").trim().toUpperCase() === "SHORT" ? "SHORT" : "LONG";
  }

  function normalizeJournalStatus(status) {
    const s = String(status || "ouvert").trim().toLowerCase();
    return (s === "cloture" || s === "clôturé" || s === "cloturee" || s === "closed") ? "cloture" : "ouvert";
  }

  function normalizePosition(instId, raw) {
    if (!raw || typeof raw !== "object") return null;
    const id = String(instId || raw.instId || raw.inst_id || "").trim().toUpperCase();
    const entry = toPosNum(raw.entry);
    if (!id || entry === null) return null;

    const side = normalizeSide(raw.side);
    const stop = toPosNum(raw.stop);
    const tp = toPosNum(raw.tp);
    const margin = toPosNum(raw.margin);
    const leverageRaw = toPosNum(raw.leverage !== undefined ? raw.leverage : raw.lev);
    const leverage = leverageRaw !== null ? leverageRaw : 1;
    const liq = toPosNum(raw.liq);
    const tf = String(raw.tf || "15m").trim() || "15m";
    const explicitSize = toPosNum(raw.sizeUsdc !== undefined ? raw.sizeUsdc : raw.size_usdc);
    const sizeUsdc = explicitSize !== null ? explicitSize : (margin !== null ? margin * leverage : null);

    return {
      instId: id,
      side,
      entry,
      stop,
      tp,
      margin,
      leverage,
      liq,
      tf,
      sizeUsdc,
    };
  }

  function normalizePositionsList(positionsInput) {
    const out = [];
    if (!positionsInput) return out;
    if (Array.isArray(positionsInput)) {
      for (const item of positionsInput) {
        const p = normalizePosition(item && (item.instId || item.inst_id), item);
        if (p) out.push(p);
      }
      return out;
    }
    if (typeof positionsInput === "object") {
      for (const key of Object.keys(positionsInput)) {
        const p = normalizePosition(key, positionsInput[key]);
        if (p) out.push(p);
      }
    }
    return out;
  }

  /**
   * Mètre de bruit ATR : compare |Prix - SL| à l'ATR fourni.
   * Classification factuelle :
   * - < 1,0× ATR : dans le bruit
   * - 1,0–2,0× ATR : zone intermédiaire
   * - ≥ 2,0× ATR : hors bruit immédiat
   */
  function computeAtrNoiseMeter(price, stop, atr) {
    const px = toPosNum(price);
    const sl = toPosNum(stop);
    const a = toPosNum(atr);
    if (px === null || sl === null || a === null) {
      return {
        valid: false,
        ratio: null,
        distancePrice: (px !== null && sl !== null) ? Math.abs(px - sl) : null,
        distancePct: (px !== null && sl !== null) ? (Math.abs(px - sl) / px) * 100 : null,
        zone: "inconnu",
        label: "ATR ou stop indisponible",
      };
    }

    const distancePrice = Math.abs(px - sl);
    const distancePct = (distancePrice / px) * 100;
    const ratio = distancePrice / a;

    let zone = "hors_bruit";
    let label = "≥ 2,0× ATR (hors bruit immédiat)";
    if (ratio < 1.0) {
      zone = "bruit";
      label = "< 1,0× ATR (dans le bruit)";
    } else if (ratio < 2.0) {
      zone = "intermediaire";
      label = "1,0–2,0× ATR (zone intermédiaire)";
    }

    return {
      valid: true,
      ratio,
      distancePrice,
      distancePct,
      zone,
      label,
    };
  }

  /**
   * Calcule les métriques descriptives d'une position normalisée.
   */
  function computePositionMetrics(posInput, opts) {
    const options = opts && typeof opts === "object" ? opts : {};
    const pos = normalizePosition(posInput && (posInput.instId || posInput.inst_id), posInput);
    if (!pos) return null;

    const currentPrice = toPosNum(options.currentPrice);
    const refPrice = currentPrice !== null ? currentPrice : pos.entry;
    const atr = toPosNum(options.atr);

    let entryToStopPct = null;
    if (pos.stop !== null) {
      entryToStopPct = (Math.abs(pos.entry - pos.stop) / pos.entry) * 100;
    }

    // Distance SL -> Liquidation (% positif = SL avant liquidation, % négatif = SL au-delà de la liquidation)
    let stopToLiqPct = null;
    let stopLiqSeverity = "none";
    if (pos.stop !== null && pos.liq !== null) {
      if (pos.side === "LONG") {
        stopToLiqPct = ((pos.stop - pos.liq) / pos.stop) * 100;
      } else {
        stopToLiqPct = ((pos.liq - pos.stop) / pos.stop) * 100;
      }
      if (stopToLiqPct < 2) {
        stopLiqSeverity = "danger";
      } else if (stopToLiqPct < 4) {
        stopLiqSeverity = "warn";
      } else {
        stopLiqSeverity = "ok";
      }
    }

    // v1.6.1 (R5) : transparence — stop absent / stop du mauvais côté ne sont plus un 0 silencieux.
    const hasStop = pos.stop !== null;
    let stopWrongSide = false;
    if (hasStop) {
      stopWrongSide = pos.side === "LONG" ? pos.stop >= pos.entry : pos.stop <= pos.entry;
    }
    const stopMissing = !hasStop;

    let riskUsdc = null;
    if (hasStop && !stopWrongSide && pos.sizeUsdc !== null) {
      riskUsdc = pos.side === "LONG"
        ? ((pos.entry - pos.stop) / pos.entry) * pos.sizeUsdc
        : ((pos.stop - pos.entry) / pos.entry) * pos.sizeUsdc;
    }

    // Frais estimés aller-retour (0,12 % de la taille notionnelle), hors glissement.
    const feesEstUsdc = pos.sizeUsdc !== null ? pos.sizeUsdc * FEE_RATE_ROUND_TRIP : null;
    const riskNetUsdc = riskUsdc !== null ? riskUsdc + (feesEstUsdc !== null ? feesEstUsdc : 0) : null;
    const riskUnbounded = stopMissing || stopWrongSide;
    const leverageAboveLimit = pos.leverage > 1;

    let rewardUsdc = null;
    if (pos.tp !== null && pos.sizeUsdc !== null) {
      if (pos.side === "LONG") {
        rewardUsdc = pos.tp > pos.entry ? ((pos.tp - pos.entry) / pos.entry) * pos.sizeUsdc : 0;
      } else {
        rewardUsdc = pos.tp < pos.entry ? ((pos.entry - pos.tp) / pos.entry) * pos.sizeUsdc : 0;
      }
    }

    let rr = null;
    if (riskUsdc !== null && riskUsdc > 0 && rewardUsdc !== null) {
      rr = rewardUsdc / riskUsdc;
    }

    let latentPnlUsdc = null;
    let latentRoePct = null;
    if (currentPrice !== null && pos.sizeUsdc !== null) {
      const deltaPct = pos.side === "LONG"
        ? (currentPrice - pos.entry) / pos.entry
        : (pos.entry - currentPrice) / pos.entry;
      latentPnlUsdc = deltaPct * pos.sizeUsdc;
      if (pos.margin !== null && pos.margin > 0) {
        latentRoePct = (latentPnlUsdc / pos.margin) * 100;
      }
    }

    const atrMeter = computeAtrNoiseMeter(refPrice, pos.stop, atr);

    return {
      instId: pos.instId,
      side: pos.side,
      entry: pos.entry,
      stop: pos.stop,
      tp: pos.tp,
      margin: pos.margin,
      leverage: pos.leverage,
      liq: pos.liq,
      tf: pos.tf,
      sizeUsdc: pos.sizeUsdc,
      currentPrice,
      refPrice,
      entryToStopPct,
      stopToLiqPct,
      stopLiqSeverity,
      riskUsdc,
      feesEstUsdc,
      riskNetUsdc,
      stopMissing,
      stopWrongSide,
      riskUnbounded,
      leverageAboveLimit,
      leverageAlertLabel: leverageAboveLimit ? LEVERAGE_ALERT_LABEL : null,
      rewardUsdc,
      rr,
      latentPnlUsdc,
      latentRoePct,
      atr,
      atrMeter,
    };
  }

  /**
   * Résumé de risque cumulé & corrélation directionnelle sur toutes les positions ouvertes.
   */
  function computePortfolioRiskSummary(positionsInput, opts) {
    const options = opts && typeof opts === "object" ? opts : {};
    const pricesByInst = options.pricesByInst && typeof options.pricesByInst === "object" ? options.pricesByInst : {};
    const atrByInst = options.atrByInst && typeof options.atrByInst === "object" ? options.atrByInst : {};
    const capRaw = toPosNum(options.riskCapUsdc);
    const riskCapUsdc = capRaw !== null ? capRaw : DEFAULT_RISK_CAP_USDC;

    const normalized = normalizePositionsList(positionsInput);
    const items = [];
    let longCount = 0;
    let shortCount = 0;
    let totalExposureUsdc = 0;
    let totalMarginUsdc = 0;
    let totalRiskUsdc = 0;
    let positionsWithRisk = 0;
    let dangerSlLiqCount = 0;
    let warnSlLiqCount = 0;
    let positionsWithoutStop = 0;
    let positionsStopWrongSide = 0;
    let positionsRiskUnknownSize = 0;
    let positionsLeverageAbove1 = 0;
    let totalFeesEstUsdc = 0;
    let totalRiskNetUsdc = 0;
    const leverageAbove1InstIds = [];
    const withoutStopInstIds = [];
    const stopWrongSideInstIds = [];

    for (const pos of normalized) {
      const m = computePositionMetrics(pos, {
        currentPrice: pricesByInst[pos.instId],
        atr: atrByInst[pos.instId],
      });
      if (!m) continue;
      items.push(m);
      if (m.side === "LONG") longCount++;
      else shortCount++;
      if (m.sizeUsdc !== null) totalExposureUsdc += m.sizeUsdc;
      if (m.margin !== null) totalMarginUsdc += m.margin;
      if (m.riskUsdc !== null) {
        totalRiskUsdc += m.riskUsdc;
        positionsWithRisk++;
        totalRiskNetUsdc += m.riskNetUsdc !== null ? m.riskNetUsdc : m.riskUsdc;
        if (m.feesEstUsdc !== null) totalFeesEstUsdc += m.feesEstUsdc;
      } else if (m.stop !== null && !m.stopWrongSide) {
        // Stop valide mais taille/marge inconnue : risque non chiffrable.
        positionsRiskUnknownSize++;
      }
      if (m.stopMissing) {
        positionsWithoutStop++;
        withoutStopInstIds.push(m.instId);
      }
      if (m.stopWrongSide) {
        positionsStopWrongSide++;
        stopWrongSideInstIds.push(m.instId);
      }
      if (m.leverageAboveLimit) {
        positionsLeverageAbove1++;
        leverageAbove1InstIds.push(m.instId);
      }
      if (m.stopLiqSeverity === "danger") dangerSlLiqCount++;
      else if (m.stopLiqSeverity === "warn") warnSlLiqCount++;
    }

    const count = items.length;
    let dominantSide = "NEUTRE";
    let concentrationPct = 0;
    let summary = "Aucune position ouverte";

    if (count > 0) {
      if (longCount === count) {
        dominantSide = "LONG";
        concentrationPct = 100;
        summary = longCount + "/" + count + " Long · Concentration 100 % haussière";
      } else if (shortCount === count) {
        dominantSide = "SHORT";
        concentrationPct = 100;
        summary = shortCount + "/" + count + " Short · Concentration 100 % baissière";
      } else if (longCount > shortCount) {
        dominantSide = "LONG";
        concentrationPct = Math.round((longCount / count) * 100);
        summary = longCount + " Long / " + shortCount + " Short · Concentration " + concentrationPct + " % haussière";
      } else if (shortCount > longCount) {
        dominantSide = "SHORT";
        concentrationPct = Math.round((shortCount / count) * 100);
        summary = longCount + " Long / " + shortCount + " Short · Concentration " + concentrationPct + " % baissière";
      } else {
        dominantSide = "MIXTE";
        concentrationPct = 50;
        summary = longCount + " Long / " + shortCount + " Short · Équilibré (50 % / 50 %)";
      }
    }

    const riskVsCapRatio = riskCapUsdc > 0 ? totalRiskNetUsdc / riskCapUsdc : null;

    const alerts = [];
    if (positionsWithoutStop > 0) {
      alerts.push({
        key: "noStop",
        severity: "danger",
        count: positionsWithoutStop,
        instIds: withoutStopInstIds,
        text: positionsWithoutStop + " position(s) sans stop — risque non borné (exclu du cumul)",
      });
    }
    if (positionsStopWrongSide > 0) {
      alerts.push({
        key: "stopWrongSide",
        severity: "danger",
        count: positionsStopWrongSide,
        instIds: stopWrongSideInstIds,
        text: positionsStopWrongSide + " position(s) avec stop du mauvais côté de l'entrée — risque non borné par ce stop (exclu du cumul)",
      });
    }
    if (positionsRiskUnknownSize > 0) {
      alerts.push({
        key: "unknownSize",
        severity: "warn",
        count: positionsRiskUnknownSize,
        instIds: [],
        text: positionsRiskUnknownSize + " position(s) sans marge/taille — risque au stop non chiffrable (exclu du cumul)",
      });
    }
    if (positionsLeverageAbove1 > 0) {
      alerts.push({
        key: "leverage",
        severity: "warn",
        count: positionsLeverageAbove1,
        instIds: leverageAbove1InstIds,
        text: LEVERAGE_ALERT_LABEL + " — " + positionsLeverageAbove1 + " position(s) concernée(s)",
      });
    }

    return {
      count,
      longCount,
      shortCount,
      totalExposureUsdc,
      totalMarginUsdc,
      totalRiskUsdc,
      totalFeesEstUsdc,
      totalRiskNetUsdc,
      riskNetLabel: "Risque cumulé estimé (frais 0,12 % A/R inclus, hors glissement)",
      positionsWithRisk,
      positionsWithoutStop,
      positionsStopWrongSide,
      positionsRiskUnknownSize,
      positionsLeverageAbove1,
      leverageAbove1InstIds,
      alerts,
      riskCapUsdc,
      riskFrameworkLabel: RISK_FRAMEWORK_LABEL,
      riskVsCapRatio,
      overCap: totalRiskNetUsdc > riskCapUsdc,
      dangerSlLiqCount,
      warnSlLiqCount,
      correlation: {
        dominantSide,
        concentrationPct,
        summary,
      },
      items,
    };
  }

  /**
   * Simulateur « Stress-Test Choc Marché » : applique un choc uniforme (ex. -5 %, -10 %, +5 %)
   * à l'ensemble des positions ouvertes et calcule le statut et le PnL simulé.
   */
  function simulateMarketShock(positionsInput, shockPctInput, opts) {
    const options = opts && typeof opts === "object" ? opts : {};
    const pricesByInst = options.pricesByInst && typeof options.pricesByInst === "object" ? options.pricesByInst : {};
    const shockNum = toNum(shockPctInput);
    const shockPct = shockNum !== null ? Math.max(-99, Math.min(500, shockNum)) : 0;

    const normalized = normalizePositionsList(positionsInput);
    const items = [];
    let totalSimulatedPnlUsdc = 0;
    let totalMarginUsdc = 0;
    let openCount = 0;
    let stoppedCount = 0;
    let liquidatedCount = 0;
    let tpCount = 0;

    for (const pos of normalized) {
      const livePx = toPosNum(pricesByInst[pos.instId]);
      const basePrice = livePx !== null ? livePx : pos.entry;
      const shockedPrice = Math.max(0, basePrice * (1 + shockPct / 100));

      let statusCode = "open";
      let statusLabel = "En cours";

      if (pos.side === "LONG") {
        if (pos.liq !== null && shockedPrice <= pos.liq) {
          statusCode = "liquidated";
          statusLabel = "Liquidation atteinte";
        } else if (pos.stop !== null && shockedPrice <= pos.stop) {
          statusCode = "stopped";
          statusLabel = "Stop touché";
        } else if (pos.tp !== null && shockedPrice >= pos.tp) {
          statusCode = "tp";
          statusLabel = "Objectif atteint";
        }
      } else {
        if (pos.liq !== null && shockedPrice >= pos.liq) {
          statusCode = "liquidated";
          statusLabel = "Liquidation atteinte";
        } else if (pos.stop !== null && shockedPrice >= pos.stop) {
          statusCode = "stopped";
          statusLabel = "Stop touché";
        } else if (pos.tp !== null && shockedPrice <= pos.tp) {
          statusCode = "tp";
          statusLabel = "Objectif atteint";
        }
      }

      let execPrice = shockedPrice;
      if (statusCode === "stopped" && pos.stop !== null) execPrice = pos.stop;
      else if (statusCode === "tp" && pos.tp !== null) execPrice = pos.tp;
      else if (statusCode === "liquidated" && pos.liq !== null) execPrice = pos.liq;

      let simulatedPnlUsdc = null;
      if (statusCode === "liquidated") {
        if (pos.margin !== null) {
          simulatedPnlUsdc = -pos.margin;
        } else if (pos.sizeUsdc !== null) {
          simulatedPnlUsdc = -pos.sizeUsdc;
        }
      } else if (pos.sizeUsdc !== null) {
        const deltaPct = pos.side === "LONG"
          ? (execPrice - pos.entry) / pos.entry
          : (pos.entry - execPrice) / pos.entry;
        simulatedPnlUsdc = deltaPct * pos.sizeUsdc;
        // En isolé, la perte ne dépasse pas la marge engagée
        if (pos.margin !== null && simulatedPnlUsdc < -pos.margin) {
          simulatedPnlUsdc = -pos.margin;
        }
      }

      if (statusCode === "liquidated") liquidatedCount++;
      else if (statusCode === "stopped") stoppedCount++;
      else if (statusCode === "tp") tpCount++;
      else openCount++;

      if (simulatedPnlUsdc !== null) totalSimulatedPnlUsdc += simulatedPnlUsdc;
      if (pos.margin !== null) totalMarginUsdc += pos.margin;

      items.push({
        instId: pos.instId,
        side: pos.side,
        basePrice,
        shockedPrice,
        execPrice,
        statusCode,
        statusLabel,
        simulatedPnlUsdc,
        margin: pos.margin,
        leverage: pos.leverage,
      });
    }

    const marginImpactPct = totalMarginUsdc > 0 ? (totalSimulatedPnlUsdc / totalMarginUsdc) * 100 : null;

    return {
      shockPct,
      count: items.length,
      openCount,
      stoppedCount,
      liquidatedCount,
      tpCount,
      totalSimulatedPnlUsdc,
      totalMarginUsdc,
      marginImpactPct,
      items,
    };
  }

  /**
   * Score de Robustesse (/100) — 4 critères transparents de 25 pts chacun.
   * Constat purement descriptif, sans signal ni conseil.
   */
  function computeRobustnessScore(positionsInput, opts) {
    const summary = computePortfolioRiskSummary(positionsInput, opts);
    if (summary.count === 0) {
      return {
        score: null,
        maxScore: 100,
        tier: "aucune",
        summary: "Aucune position ouverte à évaluer.",
        criteria: [],
      };
    }

    const items = summary.items;

    // (a) Levier & risque vs plafond (25 pts = 12 levier + 13 risque)
    let maxLev = 1;
    for (const it of items) {
      if (it.leverage > maxLev) maxLev = it.leverage;
    }
    let levPts = 0;
    if (maxLev <= 1) levPts = 12;
    else if (maxLev <= 2) levPts = 9;
    else if (maxLev <= 3) levPts = 6;
    else if (maxLev <= 5) levPts = 3;
    else levPts = 0;

    let riskPts = 0;
    let riskDetail = "";
    if (summary.positionsWithRisk === 0) {
      riskPts = 0;
      riskDetail = "aucun stop renseigné";
    } else {
      const ratio = summary.totalRiskUsdc / summary.riskCapUsdc;
      if (ratio <= 1) riskPts = 13;
      else if (ratio <= 2) riskPts = 9;
      else if (ratio <= 5) riskPts = 5;
      else if (ratio <= 10) riskPts = 2;
      else riskPts = 0;
      riskDetail = Math.round(summary.totalRiskUsdc) + " USDC vs plafond " + Math.round(summary.riskCapUsdc) + " USDC";
    }
    const c1Score = levPts + riskPts;
    const c1Detail = "Levier max " + maxLev + "× · Risque cumulé " + riskDetail + ".";

    // (b) Marge de sécurité SL -> Liquidation (25 pts)
    const slLiqValues = items.map((it) => it.stopToLiqPct).filter((v) => v !== null);
    let c2Score = 0;
    let c2Detail = "";
    if (maxLev <= 1 && slLiqValues.length === 0) {
      c2Score = 25;
      c2Detail = "Levier 1× sans liquidation rapprochée.";
    } else if (slLiqValues.length === 0) {
      c2Score = 5;
      c2Detail = "Stop ou prix de liquidation non renseigné sur les positions à levier.";
    } else {
      const minSlLiq = Math.min.apply(null, slLiqValues);
      if (minSlLiq >= 10) c2Score = 25;
      else if (minSlLiq >= 5) c2Score = 20;
      else if (minSlLiq >= 4) c2Score = 15;
      else if (minSlLiq >= 2) c2Score = 8;
      else if (minSlLiq >= 1) c2Score = 3;
      else c2Score = 0;
      c2Detail = "Écart minimal SL → Liquidation : " + minSlLiq.toFixed(2).replace(".", ",") + " %.";
    }

    // (c) Ratio Gain / Risque (25 pts)
    const rrValues = items.map((it) => it.rr).filter((v) => v !== null && Number.isFinite(v));
    let c3Score = 0;
    let c3Detail = "";
    if (rrValues.length === 0) {
      c3Score = 8;
      c3Detail = "Objectif (TP) ou stop non renseigné : ratio R/R non calculable.";
    } else {
      const minRr = Math.min.apply(null, rrValues);
      const avgRr = rrValues.reduce((a, b) => a + b, 0) / rrValues.length;
      if (avgRr >= 2.0 && minRr >= 1.5) c3Score = 25;
      else if (avgRr >= 1.5 && minRr >= 1.0) c3Score = 20;
      else if (avgRr >= 1.0 && minRr >= 0.8) c3Score = 14;
      else if (avgRr >= 1.0) c3Score = 10;
      else if (avgRr >= 0.7) c3Score = 6;
      else c3Score = 2;
      c3Detail = "R/R minimal : " + minRr.toFixed(2).replace(".", ",") + " · R/R moyen : " + avgRr.toFixed(2).replace(".", ",") + ".";
    }

    // (d) Marge bruit ATR & diversification directionnelle (25 pts = 13 ATR + 12 diversification)
    const atrRatios = items
      .map((it) => (it.atrMeter && it.atrMeter.valid ? it.atrMeter.ratio : null))
      .filter((v) => v !== null);
    let atrPts = 6;
    let atrDetail = "ATR non disponible";
    if (atrRatios.length > 0) {
      const minAtrRatio = Math.min.apply(null, atrRatios);
      if (minAtrRatio >= 2.0) atrPts = 13;
      else if (minAtrRatio >= 1.5) atrPts = 10;
      else if (minAtrRatio >= 1.0) atrPts = 7;
      else atrPts = 2;
      atrDetail = "Distance SL min " + minAtrRatio.toFixed(2).replace(".", ",") + "× ATR";
    }

    let divPts = 8;
    if (summary.count === 1) {
      divPts = 8;
    } else {
      const conc = summary.correlation.concentrationPct;
      if (conc <= 60) divPts = 12;
      else if (conc <= 75) divPts = 8;
      else if (conc <= 90) divPts = 4;
      else divPts = 1;
    }
    const c4Score = atrPts + divPts;
    const c4Detail = atrDetail + " · " + summary.correlation.summary + ".";

    const totalScore = c1Score + c2Score + c3Score + c4Score;
    let tier = "fragile";
    let tierLabel = "Structure fragile (forte sensibilité au risque)";
    if (totalScore >= 75) {
      tier = "robuste";
      tierLabel = "Structure robuste (marges et diversification élevées)";
    } else if (totalScore >= 50) {
      tier = "modere";
      tierLabel = "Structure intermédiaire (points de vigilance identifiés)";
    } else if (totalScore >= 25) {
      tier = "tendu";
      tierLabel = "Structure tendue (exposition ou écarts courts)";
    }

    return {
      score: totalScore,
      maxScore: 100,
      tier,
      summary: tierLabel,
      criteria: [
        { key: "leverageRisk", label: "Levier & risque vs plafond", score: c1Score, max: 25, detail: c1Detail },
        { key: "stopLiqMargin", label: "Marge SL → Liquidation", score: c2Score, max: 25, detail: c2Detail },
        { key: "rewardRisk", label: "Ratio gain / risque", score: c3Score, max: 25, detail: c3Detail },
        { key: "atrDiversification", label: "Bruit ATR & diversification", score: c4Score, max: 25, detail: c4Detail },
      ],
    };
  }

  /**
   * Filtrage et comptage des entrées du Journal par statut (ouvert / cloture).
   */
  function filterJournalEntries(entries, filterStatus) {
    const list = Array.isArray(entries) ? entries : [];
    const mode = String(filterStatus || "all").trim().toLowerCase();
    let ouverts = 0;
    let clotures = 0;
    const filtered = [];

    for (const item of list) {
      const st = normalizeJournalStatus(item && item.status);
      if (st === "cloture") clotures++;
      else ouverts++;

      if (mode === "all" || mode === "toutes" || mode === "") {
        filtered.push(item);
      } else if (mode === "ouvert" || mode === "ouvertes") {
        if (st === "ouvert") filtered.push(item);
      } else if (mode === "cloture" || mode === "cloturees" || mode === "clôturées") {
        if (st === "cloture") filtered.push(item);
      }
    }

    return {
      total: list.length,
      ouverts,
      clotures,
      items: filtered,
    };
  }

  return {
    VERSION,
    SIGNATURE,
    DEFAULT_RISK_CAP_USDC,
    FEE_RATE_PER_SIDE,
    FEE_RATE_ROUND_TRIP,
    RISK_FRAMEWORK_LABEL,
    LEVERAGE_ALERT_LABEL,
    toNum,
    normalizeSide,
    normalizeJournalStatus,
    normalizePosition,
    normalizePositionsList,
    computeAtrNoiseMeter,
    computePositionMetrics,
    computePortfolioRiskSummary,
    simulateMarketShock,
    computeRobustnessScore,
    filterJournalEntries,
  };
});
