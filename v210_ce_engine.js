/*
 * PRISM Terminal v2.1 — Moteur « Contrôle Express » (parité stricte avec le Contrôle Express v03
 * du cockpit privé : compute_position_risk_metrics / resolve_contract_quantities / compute_proximity_alerts).
 * 100 % calcul local dans le navigateur. 0 clé API, 0 compte, 0 ordre, 0 signal.
 * Module pur : aucune dépendance DOM (utilisable sous Node pour les tests de parité).
 */
(function (root) {
  "use strict";

  var LIMITS = Object.freeze({
    maxRiskPctPerPos: 1.0,
    maxCumulativeRiskPct: 3.0,
    maxEffectiveLeverage: 1.0,
    defaultFeesRtPct: 0.12,
    defaultSlippagePct: 0.10,
    defaultEurPerUsd: 0.92,
    defaultCapitalEur: 100.0
  });

  // Valeurs de contrat OKX USDT-SWAP linéaires (ctVal), multiplicateur ctMult = 1.
  var CONTRACT_SPECS = Object.freeze({
    "BTC-USDT-SWAP": Object.freeze({ instId: "BTC-USDT-SWAP", instType: "SWAP", ctType: "linear", ctVal: 0.01, ctMult: 1, ctValCcy: "BTC" }),
    "ETH-USDT-SWAP": Object.freeze({ instId: "ETH-USDT-SWAP", instType: "SWAP", ctType: "linear", ctVal: 0.1, ctMult: 1, ctValCcy: "ETH" }),
    "SOL-USDT-SWAP": Object.freeze({ instId: "SOL-USDT-SWAP", instType: "SWAP", ctType: "linear", ctVal: 1, ctMult: 1, ctValCcy: "SOL" }),
    "XRP-USDT-SWAP": Object.freeze({ instId: "XRP-USDT-SWAP", instType: "SWAP", ctType: "linear", ctVal: 100, ctMult: 1, ctValCcy: "XRP" }),
    "ENA-USDT-SWAP": Object.freeze({ instId: "ENA-USDT-SWAP", instType: "SWAP", ctType: "linear", ctVal: 10, ctMult: 1, ctValCcy: "ENA" })
  });

  var ASSETS = Object.freeze(["BTC", "ETH", "SOL", "XRP", "ENA"]);

  function isNum(x) { return typeof x === "number" && isFinite(x); }

  // Équivalent de _safe_float
  function safeFloat(val, dflt) {
    if (dflt === undefined) dflt = 0.0;
    if (val === null || val === undefined || val === "") return dflt;
    if (typeof val === "boolean") return dflt;
    var f = Number(val);
    return isFinite(f) ? f : dflt;
  }
  // Équivalent de _safe_optional_float
  function safeOptFloat(val) {
    if (val === null || val === undefined || val === "") return null;
    if (typeof val === "boolean") return null;
    var f = Number(val);
    return isFinite(f) ? f : null;
  }
  // Équivalent de round() Python : arrondi au pair le plus proche sur la valeur binaire EXACTE du flottant.
  var ROUND_BUF = new DataView(new ArrayBuffer(8));
  function exactDecimal(x) {
    // x > 0 fini ; retourne {digits, scale} tel que x = digits × 10^-scale (BigInt)
    ROUND_BUF.setFloat64(0, x);
    var hi = ROUND_BUF.getUint32(0), lo = ROUND_BUF.getUint32(4);
    var exp = (hi >>> 20) & 0x7ff;
    var mant = (BigInt(hi & 0xfffff) << 32n) | BigInt(lo);
    var e2;
    if (exp === 0) { e2 = -1074; } else { mant |= 1n << 52n; e2 = exp - 1075; }
    if (e2 >= 0) return { digits: mant << BigInt(e2), scale: 0 };
    var k = -e2;
    return { digits: mant * (5n ** BigInt(k)), scale: k };
  }
  function pyRound(x, n) {
    if (x === null || x === undefined || typeof x !== "number" || !isFinite(x)) return x;
    if (x === 0) return x;
    var neg = x < 0;
    var d = exactDecimal(Math.abs(x));
    var digits = d.digits, scale = d.scale;
    var q, rem, div;
    if (scale <= n) { q = digits * (10n ** BigInt(n - scale)); rem = 0n; div = 1n; }
    else {
      div = 10n ** BigInt(scale - n);
      q = digits / div;
      rem = digits % div;
    }
    if (rem !== 0n) {
      var twice = rem * 2n;
      if (twice > div || (twice === div && q % 2n === 1n)) q += 1n;
    }
    var v = Number(q) / Math.pow(10, n);
    return neg ? -v : v;
  }
  // Formatage façon f"{x:g}" de Python
  function gfmt(x) {
    if (x === 0) return "0";
    var s = Number(x).toPrecision(6);
    var e = "";
    var ei = s.indexOf("e");
    if (ei >= 0) { e = s.slice(ei); s = s.slice(0, ei); }
    if (s.indexOf(".") >= 0) s = s.replace(/0+$/, "").replace(/\.$/, "");
    return s + e;
  }
  // O3 audit v2.1 : une couverture < 100 % ne doit jamais s'afficher « 100.0 % » (ex. 99,99 %).
  function fmtCoverage(coverage) {
    if (coverage === null) return "?";
    if (coverage < 100.0 && coverage >= 99.95) return "99.9";
    var t = fmtFixed(coverage, 1);
    if (coverage < 100.0 && Number(t) >= 100.0) return "99.9";
    return t;
  }

  function fmtFixed(x, n) {
    return pyRound(x, n).toFixed(n);
  }

  function resolveContractQuantities(instId, rawQty, entryPrice, instrumentSpec, unitMode, okxNotionalUsd, markPrice) {
    var qtyAbs = Math.abs(safeFloat(rawQty, 0.0));
    var entry = safeFloat(entryPrice, 0.0);
    var mark = markPrice ? safeFloat(markPrice, entry) : entry;
    var up = String(instId).toUpperCase();
    var isSwap = up.slice(-5) === "-SWAP" || (instrumentSpec !== null && instrumentSpec !== undefined &&
      (instrumentSpec.instType === "SWAP" || instrumentSpec.instType === "FUTURES"));
    var base = String(instId).split("-")[0];

    if (unitMode === "base" || !isSwap) {
      return {
        unitMode: "base",
        contracts: null,
        underlyingQty: qtyAbs,
        notionalUsd: entry > 0 ? qtyAbs * entry : 0.0,
        ctType: !isSwap ? "spot" : (instrumentSpec ? (instrumentSpec.ctType || "linear") : "linear"),
        ctVal: instrumentSpec ? (instrumentSpec.ctVal === undefined ? null : instrumentSpec.ctVal) : null,
        ctMult: instrumentSpec ? (instrumentSpec.ctMult === undefined ? null : instrumentSpec.ctMult) : null,
        specSource: "base_units",
        specAvailable: true
      };
    }
    if (instrumentSpec !== null && instrumentSpec !== undefined) {
      var ctVal = safeFloat(instrumentSpec.ctVal, 0.0);
      var ctMult = safeFloat(instrumentSpec.ctMult, 1.0);
      var ctType = String(instrumentSpec.ctType || "").toLowerCase();
      if (!ctType) ctType = up.slice(-9) === "-USD-SWAP" ? "inverse" : "linear";
      if (ctVal > 0 && ctMult > 0) {
        var underlying, notional;
        if (ctType === "inverse") {
          notional = qtyAbs * ctVal * ctMult;
          underlying = entry > 0 ? notional / entry : 0.0;
        } else {
          underlying = qtyAbs * ctVal * ctMult;
          notional = entry > 0 ? underlying * entry : 0.0;
        }
        return { unitMode: "contracts", contracts: qtyAbs, underlyingQty: underlying, notionalUsd: notional,
          ctType: ctType, ctVal: ctVal, ctMult: ctMult, specSource: "okx_instruments", specAvailable: true };
      }
    }
    if (okxNotionalUsd !== null && okxNotionalUsd !== undefined && okxNotionalUsd > 0) {
      var refPx = mark > 0 ? mark : entry;
      return { unitMode: "contracts", contracts: qtyAbs, underlyingQty: refPx > 0 ? okxNotionalUsd / refPx : 0.0,
        notionalUsd: okxNotionalUsd, ctType: up.slice(-9) === "-USD-SWAP" ? "inverse" : "linear",
        ctVal: null, ctMult: null, specSource: "okx_notional_usd", specAvailable: true };
    }
    return { unitMode: "contracts", contracts: qtyAbs, underlyingQty: null, notionalUsd: null, ctType: "unknown",
      ctVal: null, ctMult: null, specSource: "unavailable", specAvailable: false };
  }

  /**
   * Portage fidèle de compute_position_risk_metrics (v03). p = mêmes noms de paramètres que Python (camelCase).
   */
  function computePositionRiskMetrics(p) {
    p = p || {};
    var instId = p.instId;
    var entry = safeFloat(p.entryPrice, 0.0);
    var stop = safeOptFloat(p.stopPrice);
    if (stop !== null && stop <= 0) stop = null;
    var ref = safeOptFloat(p.refLevelPrice);
    if (ref !== null && ref <= 0) ref = null;
    var liq = safeOptFloat(p.liqPrice);
    if (liq !== null && liq <= 0) liq = null;

    var fx = safeFloat(p.eurPerUsd === undefined ? LIMITS.defaultEurPerUsd : p.eurPerUsd, LIMITS.defaultEurPerUsd);
    if (fx <= 0) fx = LIMITS.defaultEurPerUsd;
    var capEur = safeFloat(p.capitalEur === undefined ? LIMITS.defaultCapitalEur : p.capitalEur, LIMITS.defaultCapitalEur);
    if (capEur <= 0) capEur = LIMITS.defaultCapitalEur;
    var capUsd = capEur / fx;

    var feesPct = Math.max(0.0, safeFloat(p.feesRtPct === undefined ? LIMITS.defaultFeesRtPct : p.feesRtPct, LIMITS.defaultFeesRtPct));
    var slipPct = Math.max(0.0, safeFloat(p.slippagePct === undefined ? LIMITS.defaultSlippagePct : p.slippagePct, LIMITS.defaultSlippagePct));

    var isSimulated = Boolean(p.isSimulated);
    var existingUnbounded = Boolean(p.existingUnboundedPositions);
    var existingCum = p.existingCumulativeRiskEur === undefined ? 0.0 : p.existingCumulativeRiskEur;
    var stopUnknown = Boolean(p.stopUnknown);
    var stopPartial = Boolean(p.stopPartial);

    var qi = resolveContractQuantities(instId, p.qty, entry,
      p.instrumentSpec === undefined ? null : p.instrumentSpec,
      p.unitMode === undefined ? "base" : p.unitMode,
      p.okxNotionalUsd === undefined ? null : p.okxNotionalUsd,
      p.markPrice === undefined ? null : p.markPrice);

    var underlyingQty = qi.underlyingQty;
    var notionalUsd = qi.notionalUsd;
    var notionalEur = notionalUsd !== null ? notionalUsd * fx : null;
    var effectiveLeverage = (notionalUsd !== null && capUsd > 0) ? notionalUsd / capUsd : null;

    var feesUsd = notionalUsd !== null ? notionalUsd * (feesPct / 100.0) : null;
    var slippageUsd = notionalUsd !== null ? notionalUsd * (slipPct / 100.0) : null;
    var frictionUsd = (feesUsd !== null && slippageUsd !== null) ? feesUsd + slippageUsd : null;

    var grossRiskUsd = null, netRiskUsd = null, netRiskEur = null, riskPctCapital = null, stopDistancePct = null;
    var cumulativeRiskEur = null, cumulativeRiskPct = null;

    var sideNorm = String(p.side || "").trim().toUpperCase();
    if (sideNorm !== "LONG" && sideNorm !== "SHORT") sideNorm = isSimulated ? "LONG" : "";
    var markRef = safeOptFloat(p.markPrice);
    if (markRef !== null && markRef <= 0) markRef = null;
    var stopMisplaced = false;
    var misplacedReasons = [];
    if (stop !== null && entry > 0) {
      if (sideNorm === "LONG") {
        if (stop >= entry) misplacedReasons.push("LONG : stop " + gfmt(stop) + " ≥ entrée " + gfmt(entry));
        if (markRef !== null && stop >= markRef) misplacedReasons.push("LONG : stop " + gfmt(stop) + " ≥ mark " + gfmt(markRef));
      } else if (sideNorm === "SHORT") {
        if (stop <= entry) misplacedReasons.push("SHORT : stop " + gfmt(stop) + " ≤ entrée " + gfmt(entry));
        if (markRef !== null && stop <= markRef) misplacedReasons.push("SHORT : stop " + gfmt(stop) + " ≤ mark " + gfmt(markRef));
      }
      stopMisplaced = misplacedReasons.length > 0;
    }
    var coverage = safeOptFloat(p.stopCoveragePct);

    if (stop !== null && entry > 0 && underlyingQty !== null && underlyingQty > 0 && notionalUsd !== null && frictionUsd !== null) {
      if (qi.ctType === "inverse") grossRiskUsd = notionalUsd * (Math.abs(entry - stop) / entry);
      else grossRiskUsd = Math.abs(entry - stop) * underlyingQty;
      netRiskUsd = grossRiskUsd + frictionUsd;
      netRiskEur = netRiskUsd * fx;
      riskPctCapital = capEur > 0 ? (netRiskEur / capEur) * 100.0 : null;
      stopDistancePct = (Math.abs(entry - stop) / entry) * 100.0;
      if (!existingUnbounded) {
        cumulativeRiskEur = existingCum + netRiskEur;
        cumulativeRiskPct = capEur > 0 ? (cumulativeRiskEur / capEur) * 100.0 : null;
      }
    }

    var grossRewardUsd = null, netRewardUsd = null, asymmetryRatio = null;
    if (ref !== null && entry > 0 && underlyingQty !== null && underlyingQty > 0 && notionalUsd !== null && frictionUsd !== null) {
      if (qi.ctType === "inverse") grossRewardUsd = notionalUsd * (Math.abs(ref - entry) / entry);
      else grossRewardUsd = Math.abs(ref - entry) * underlyingQty;
      netRewardUsd = Math.max(0.0, grossRewardUsd - frictionUsd);
      if (netRiskUsd !== null && netRiskUsd > 0) asymmetryRatio = netRewardUsd / netRiskUsd;
    }

    var breaches = [];
    if (!qi.specAvailable) breaches.push("Spécification contrat SWAP indisponible (taille réelle non vérifiable)");
    if (stop === null) {
      if (stopUnknown) breaches.push("STOP INCONNU (erreur lecture ordres algo) : risque non vérifiable");
      else breaches.push("Aucun stop réel détecté (risque non borné)");
    }
    if (stopMisplaced) breaches.push("STOP MAL PLACÉ (côté incohérent) : " + misplacedReasons.join(" ; "));
    if (stop !== null && stopPartial) {
      var covTxt = fmtCoverage(coverage);
      breaches.push("STOP PARTIEL (" + covTxt + " % couvert) : partie non couverte au risque non borné");
    }
    if (riskPctCapital !== null && riskPctCapital > LIMITS.maxRiskPctPerPos + 1e-9) {
      breaches.push("Risque position " + fmtFixed(riskPctCapital, 2) + " % > plafond PRISM " + fmtFixed(LIMITS.maxRiskPctPerPos, 0) + " %");
    }
    if (existingUnbounded) breaches.push("Cumul non borné (au moins une position ouverte sans stop)");
    else if (cumulativeRiskPct !== null && cumulativeRiskPct > LIMITS.maxCumulativeRiskPct + 1e-9) {
      breaches.push("Risque cumulé " + fmtFixed(cumulativeRiskPct, 2) + " % > plafond PRISM " + fmtFixed(LIMITS.maxCumulativeRiskPct, 0) + " %");
    }
    if (effectiveLeverage !== null && effectiveLeverage > LIMITS.maxEffectiveLeverage + 1e-9) {
      breaches.push("Levier effectif " + fmtFixed(effectiveLeverage, 2) + "x > plafond PRISM " + fmtFixed(LIMITS.maxEffectiveLeverage, 0) + "x");
    }

    var within = breaches.length === 0 && stop !== null && riskPctCapital !== null && !stopMisplaced && !stopPartial && !stopUnknown;
    var frameStatus;
    if (stop === null && stopUnknown) frameStatus = "HORS CADRE · STOP INCONNU (erreur lecture ordres algo)";
    else if (stop === null) frameStatus = "HORS CADRE · AUCUN STOP DÉTECTÉ";
    else if (stopMisplaced) frameStatus = "HORS CADRE · STOP MAL PLACÉ (côté incohérent)";
    else if (stopPartial) frameStatus = "HORS CADRE · STOP PARTIEL (" + fmtCoverage(coverage) + " % couvert)";
    else if (!within) frameStatus = "HORS CADRE PRISM";
    else frameStatus = "CONFORME AU CADRE PRISM";

    var maxRiskEur1 = capEur * (LIMITS.maxRiskPctPerPos / 100.0);
    var maxCumulEur3 = capEur * (LIMITS.maxCumulativeRiskPct / 100.0);
    var budget = (netRiskEur !== null && maxRiskEur1 > 0) ? (netRiskEur / maxRiskEur1) * 100.0 : null;
    var side = p.side === undefined ? "" : p.side;

    return {
      instId: instId,
      side: side,
      mode: isSimulated ? "CAS SIMULÉ PÉDAGOGIQUE" : "POSITION RÉELLE",
      unitMode: qi.unitMode,
      contracts: qi.contracts !== null ? pyRound(qi.contracts, 6) : null,
      underlyingQty: underlyingQty !== null ? pyRound(underlyingQty, 8) : null,
      ctType: qi.ctType,
      ctVal: qi.ctVal,
      ctMult: qi.ctMult,
      specSource: qi.specSource,
      entryPrice: pyRound(entry, 6),
      stopPrice: stop !== null ? pyRound(stop, 6) : null,
      stopDetected: stop !== null,
      stopUnknown: Boolean(stopUnknown && stop === null),
      stopMisplaced: stopMisplaced,
      stopPartial: Boolean(stopPartial && stop !== null),
      stopCoveragePct: (coverage !== null && stop !== null) ? pyRound(coverage, 2) : null,
      sideChecked: sideNorm || null,
      liqPrice: liq !== null ? pyRound(liq, 6) : null,
      refLevelPrice: ref !== null ? pyRound(ref, 6) : null,
      notionalUsd: notionalUsd !== null ? pyRound(notionalUsd, 2) : null,
      notionalEur: notionalEur !== null ? pyRound(notionalEur, 2) : null,
      capitalEur: pyRound(capEur, 2),
      capitalUsd: pyRound(capUsd, 2),
      eurPerUsd: pyRound(fx, 4),
      effectiveLeverage: effectiveLeverage !== null ? pyRound(effectiveLeverage, 3) : null,
      feesRtPct: pyRound(feesPct, 3),
      slippagePct: pyRound(slipPct, 3),
      feesUsd: feesUsd !== null ? pyRound(feesUsd, 4) : null,
      slippageUsd: slippageUsd !== null ? pyRound(slippageUsd, 4) : null,
      grossRiskUsd: grossRiskUsd !== null ? pyRound(grossRiskUsd, 4) : null,
      netRiskUsd: netRiskUsd !== null ? pyRound(netRiskUsd, 4) : null,
      netRiskEur: netRiskEur !== null ? pyRound(netRiskEur, 4) : null,
      riskPctCapital: riskPctCapital !== null ? pyRound(riskPctCapital, 3) : null,
      maxRiskEur1Pct: pyRound(maxRiskEur1, 2),
      maxCumulEur3Pct: pyRound(maxCumulEur3, 2),
      cumulativeRiskEur: cumulativeRiskEur !== null ? pyRound(cumulativeRiskEur, 4) : null,
      cumulativeRiskPct: cumulativeRiskPct !== null ? pyRound(cumulativeRiskPct, 3) : null,
      riskBudgetUsagePct: budget !== null ? pyRound(budget, 1) : null,
      stopDistancePct: stopDistancePct !== null ? pyRound(stopDistancePct, 3) : null,
      netRewardUsd: netRewardUsd !== null ? pyRound(netRewardUsd, 4) : null,
      asymmetryRatio: asymmetryRatio !== null ? pyRound(asymmetryRatio, 2) : null,
      withinPrismFrame: within,
      frameStatus: frameStatus,
      breaches: breaches
    };
  }

  /* ---------- Saisie formulaire (validation stricte, équivalent serveur /api/controle-express/simulate) ---------- */

  var INVALID_MSG = "Paramètres numériques invalides ou hors bornes";

  // Équivalent de _parse_finite_float. Retourne {ok, value} ; lève via ok=false.
  function parseFinite(val, required, dflt) {
    if (val === null || val === undefined || val === "") {
      if (required) return { ok: false };
      return { ok: true, value: dflt };
    }
    if (typeof val === "boolean") return { ok: false };
    var s = typeof val === "string" ? val.trim().replace(/\s/g, "").replace(",", ".") : val;
    if (s === "") { if (required) return { ok: false }; return { ok: true, value: dflt }; }
    var f = Number(s);
    if (!isFinite(f)) return { ok: false };
    return { ok: true, value: f };
  }

  function indeterminate(reasons) {
    return {
      indeterminate: true,
      frameStatus: "INDÉTERMINÉ · HORS CADRE",
      withinPrismFrame: false,
      breaches: reasons && reasons.length ? reasons : [INVALID_MSG],
      error: INVALID_MSG
    };
  }

  /**
   * Entrée formulaire :
   *  asset: "BTC".."ENA" ; market: "swap" | "spot" ; side: "LONG"|"SHORT"
   *  capitalEur, entryPrice, currentPrice (cours actuel, facultatif mais recommandé), stopPrice,
   *  qty, stopCoveragePct (défaut 100), targetPrice (facultatif), slippagePct (défaut 0,10),
   *  feesRtPct (défaut 0,12), eurPerUsd (défaut 0,92), existingCumulativeRiskEur (risque déjà engagé, en EUR, défaut 0),
   *  existingUnbounded (bool)
   */
  function evaluateForm(f) {
    f = f || {};
    var reasons = [];
    var asset = String(f.asset || "BTC").toUpperCase();
    if (ASSETS.indexOf(asset) < 0) reasons.push("Actif non reconnu");
    var market = String(f.market || "swap").toLowerCase();
    if (market !== "swap" && market !== "spot") reasons.push("Mode de marché invalide");
    var instId = market === "spot" ? asset + "-USDT" : asset + "-USDT-SWAP";
    var unitMode = market === "spot" ? "base" : "contracts";

    var sideRaw = String(f.side === undefined || f.side === null || f.side === "" ? "LONG" : f.side).trim().toUpperCase();
    var side = (sideRaw === "LONG" || sideRaw === "SHORT") ? sideRaw : "LONG";

    var entry = parseFinite(f.entryPrice, true);
    var stop = parseFinite(f.stopPrice, false, null);
    var qty = parseFinite(f.qty, true);
    var ref = parseFinite(f.targetPrice, false, null);
    var cur = parseFinite(f.currentPrice, false, null);
    var fx = parseFinite(f.eurPerUsd, false, LIMITS.defaultEurPerUsd);
    // O4 audit v2.1 : capital vidé (chaîne vide) => INDÉTERMINÉ, jamais de substitution silencieuse à 100 €.
    var capBlank = f.capitalEur === null || (typeof f.capitalEur === "string" && f.capitalEur.trim() === "");
    var cap = capBlank ? { ok: false } : parseFinite(f.capitalEur, false, LIMITS.defaultCapitalEur);
    var fees = parseFinite(f.feesRtPct, false, LIMITS.defaultFeesRtPct);
    var slip = parseFinite(f.slippagePct, false, LIMITS.defaultSlippagePct);
    var existEur = parseFinite(f.existingCumulativeRiskEur, false, 0.0);
    var cov = parseFinite(f.stopCoveragePct, false, 100.0);

    if (!entry.ok) reasons.push("Prix d'entrée manquant ou invalide");
    if (!qty.ok) reasons.push("Taille (quantité) manquante ou invalide");
    if (!stop.ok) reasons.push("Stop invalide (non numérique)");
    if (!ref.ok) reasons.push("Objectif invalide (non numérique)");
    if (!cur.ok) reasons.push("Cours actuel invalide (non numérique)");
    if (!fx.ok) reasons.push("Taux EUR/USD invalide");
    if (!cap.ok) reasons.push("Capital invalide");
    if (!fees.ok) reasons.push("Frais invalides");
    if (!slip.ok) reasons.push("Glissement invalide");
    if (!existEur.ok) reasons.push("Risque déjà engagé invalide");
    if (!cov.ok) reasons.push("Couverture du stop invalide");
    if (reasons.length) return indeterminate(reasons);

    var existingRiskEur = existEur.value === null ? 0.0 : existEur.value;
    if (
      entry.value === null || entry.value <= 0 || entry.value > 1e12 ||
      qty.value === null || Math.abs(qty.value) <= 0 || Math.abs(qty.value) > 1e12 ||
      fx.value === null || fx.value <= 0 ||
      cap.value === null || cap.value <= 0 ||
      fees.value === null || fees.value < 0 ||
      slip.value === null || slip.value < 0 ||
      existEur.value === null || existEur.value < 0
    ) {
      if (entry.value !== null && entry.value <= 0) reasons.push("Prix d'entrée ≤ 0");
      if (qty.value !== null && Math.abs(qty.value) <= 0) reasons.push("Taille nulle");
      if (qty.value !== null && qty.value < 0) reasons.push("Taille négative");
      if (cap.value !== null && cap.value <= 0) reasons.push("Capital ≤ 0");
      if (slip.value !== null && slip.value < 0) reasons.push("Glissement négatif");
      if (existEur.value !== null && existEur.value < 0) reasons.push("Risque déjà engagé négatif");
      if (fx.value !== null && fx.value <= 0) reasons.push("Taux EUR/USD ≤ 0");
      return indeterminate(reasons);
    }
    if (qty.value < 0) return indeterminate(["Taille négative"]);
    if (cov.value !== null && (cov.value < 0 || cov.value > 100)) return indeterminate(["Couverture du stop hors bornes (0 à 100 %)"]);
    if (cur.value !== null && cur.value < 0) return indeterminate(["Cours actuel négatif"]);

    var spec = null;
    if (unitMode === "contracts") spec = CONTRACT_SPECS[instId] || null;

    var coverage = cov.value === null ? 100.0 : cov.value;
    var res = computePositionRiskMetrics({
      instId: instId,
      entryPrice: entry.value,
      stopPrice: stop.value,
      qty: qty.value,
      refLevelPrice: ref.value,
      eurPerUsd: fx.value,
      capitalEur: cap.value,
      feesRtPct: fees.value,
      slippagePct: slip.value,
      existingCumulativeRiskEur: existingRiskEur,
      existingUnboundedPositions: Boolean(f.existingUnbounded),
      instrumentSpec: spec,
      unitMode: unitMode,
      markPrice: cur.value,
      side: side,
      isSimulated: true,
      stopPartial: coverage < 100.0,
      stopCoveragePct: coverage
    });
    res.indeterminate = false;
    res.asset = asset;
    res.market = market;
    res.currentPrice = cur.value;
    res.existingCumulativeRiskEur = existingRiskEur;
    // Objectif du mauvais côté : information éducative, sans effet sur le verdict
    res.targetSideWarning = null;
    if (ref.value !== null && ref.value > 0) {
      if (side === "LONG" && ref.value <= entry.value) res.targetSideWarning = "Objectif ≤ entrée en LONG : ratio gain/risque non pertinent.";
      if (side === "SHORT" && ref.value >= entry.value) res.targetSideWarning = "Objectif ≥ entrée en SHORT : ratio gain/risque non pertinent.";
    }
    return res;
  }

  /* ---------- Alertes de proximité (portage de compute_proximity_alerts) ---------- */
  function computeProximityAlerts(alertsConfig, pricesByInst) {
    var results = [];
    (alertsConfig || []).forEach(function (item) {
      var instId = String(item.instId || "").trim();
      var level = safeFloat(item.level, 0.0);
      var warnPct = Math.max(0.05, safeFloat(item.warnPct, 1.0));
      var criticalPct = Math.max(0.01, safeFloat(item.criticalPct, 0.5));
      var current = Object.prototype.hasOwnProperty.call(pricesByInst || {}, instId) ? pricesByInst[instId] : null;
      var base = { id: item.id || "", instId: instId, label: item.label || "Seuil", level: level, currentPrice: current,
        warnPct: warnPct, criticalPct: criticalPct, note: item.note || "" };
      if (current === null || current === undefined || current <= 0 || level <= 0) {
        results.push(Object.assign(base, { distanceUsd: null, distancePct: null, absDistancePct: null,
          position: "INDISPONIBLE", severity: "INCONNU", severityLabel: "Prix indisponible" }));
        return;
      }
      var diffUsd = current - level;
      var diffPct = (diffUsd / level) * 100.0;
      var absPct = Math.abs(diffPct);
      var sev, lab;
      if (absPct <= criticalPct) { sev = "CRITIQUE"; lab = "CRITIQUE (< " + fmtFixed(criticalPct, 2) + " %)"; }
      else if (absPct <= warnPct) { sev = "PROCHE"; lab = "PROCHE (< " + fmtFixed(warnPct, 2) + " %)"; }
      else { sev = "NORMAL"; lab = "VEILLE"; }
      results.push(Object.assign(base, {
        distanceUsd: pyRound(diffUsd, 6), distancePct: pyRound(diffPct, 3), absDistancePct: pyRound(absPct, 3),
        position: diffUsd >= 0 ? "AU-DESSUS" : "AU-DESSOUS", severity: sev, severityLabel: lab }));
    });
    results.sort(function (a, b) {
      var an = a.absDistancePct === null, bn = b.absDistancePct === null;
      if (an !== bn) return an ? 1 : -1;
      return (a.absDistancePct || 9999.0) - (b.absDistancePct || 9999.0);
    });
    return results;
  }

  var api = {
    LIMITS: LIMITS,
    CONTRACT_SPECS: CONTRACT_SPECS,
    ASSETS: ASSETS,
    pyRound: pyRound,
    resolveContractQuantities: resolveContractQuantities,
    computePositionRiskMetrics: computePositionRiskMetrics,
    evaluateForm: evaluateForm,
    computeProximityAlerts: computeProximityAlerts
  };
  root.PrismControleExpressEngine = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})(typeof globalThis !== "undefined" ? globalThis : this);
