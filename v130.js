/* PRISM Terminal v1.3.0 — Modules pédagogiques & gestion du risque (100 % local, 0 €, zéro signal)
 * 1. Simulateur de risque étendu : frais A/R configurables, marge de glissement, taille ajustée, R:R brut/net
 * 2. Check-list Matin (3 voyants, horodatée, reset quotidien, liaison auto calendrier macro < 24 h)
 * 3. Comparateur Journal « 08h30 vs 20h30 » (instantané matin vs constat soir & discipline)
 * 4. Corrélation de Pearson sur la Superposition multi-actifs (bandeau pédagogique si |r| >= 0,75)
 * 5. Sélecteur de classes d'actifs (Crypto OKX / Forex / Indices / Matières premières, flux publics + repli transparent)
 * 6. Calendrier économique interactif (US / Europe / Japon, Fort / Moyen, compte à rebours)
 * 7. Budget de risque hebdomadaire / mensuel (suivi Journal & protection du capital)
 * 8. Horloge des séances mondiales (heure de Paris : Asie, Londres, New York + chevauchement Londres–NY)
 * 9. Mode « Entraînement à froid » (masquage bougies futures, +1/+5/Play, scénario pédagogique, journal)
 * Universel : navigateur (window.PrismV130) et Node (module.exports) pour tests unitaires.
 */
(function (root, factory) {
  if (typeof module === "object" && module.exports) {
    module.exports = factory();
  } else {
    root.PrismV130 = factory();
  }
}(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  const VERSION = "1.4.0";
  const OKX_NON_AFFILIATION = "PRISM Trading n’est ni affilié, ni sponsorisé, ni approuvé par OKX. OKX est cité uniquement comme source des données.";
  const RISK_WARNING = "Le trading de crypto-actifs comporte un risque de perte pouvant aller jusqu’à la totalité du capital.";
  const EDUCATIONAL_NOTICE = "Ce contenu est informatif et éducatif. Il ne constitue pas un conseil en investissement.";

  const STORAGE = {
    checklist: "prism_v130_morning_checklist",
    mirror: "prism_v130_journal_mirror",
    budget: "prism_v130_risk_budget",
    journal: "prism_v02_journal",
    econManual: "prism_v130_econ_manual"
  };

  function safeStorageGet(key, fallback) {
    try {
      if (typeof localStorage === "undefined") return fallback;
      const val = localStorage.getItem(key);
      return val !== null ? val : fallback;
    } catch (_) {
      return fallback;
    }
  }

  function safeStorageSet(key, value) {
    try {
      if (typeof localStorage === "undefined") return false;
      localStorage.setItem(key, value);
      return true;
    } catch (_) {
      return false;
    }
  }

  function safeStorageRemove(key) {
    try {
      if (typeof localStorage === "undefined") return false;
      localStorage.removeItem(key);
      return true;
    } catch (_) {
      return false;
    }
  }

  function clamp(v, lo, hi) {
    return Math.max(lo, Math.min(hi, v));
  }

  function safeNum(v, fallback) {
    if (v === null || v === undefined || v === "") return fallback;
    const n = Number(v);
    return Number.isFinite(n) ? n : fallback;
  }

  function fmtFr(v, dec) {
    const d = dec === undefined ? 2 : dec;
    if (v === null || v === undefined || !Number.isFinite(Number(v))) return "—";
    return Number(v).toLocaleString("fr-FR", {
      minimumFractionDigits: d,
      maximumFractionDigits: d
    });
  }

  function fmtPx(px) {
    const n = Number(px);
    if (!Number.isFinite(n) || n <= 0) return "—";
    if (n >= 1000) return fmtFr(n, 1);
    if (n >= 10) return fmtFr(n, 2);
    if (n >= 1) return fmtFr(n, 4);
    return fmtFr(n, 5);
  }

  function escHtml(s) {
    return String(s == null ? "" : s)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function getParisDateKey(nowMs) {
    const d = new Date(nowMs || Date.now());
    const parts = new Intl.DateTimeFormat("en-CA", {
      timeZone: "Europe/Paris",
      year: "numeric",
      month: "2-digit",
      day: "2-digit"
    }).formatToParts(d);
    const map = {};
    parts.forEach((p) => { map[p.type] = p.value; });
    return map.year + "-" + map.month + "-" + map.day;
  }

  function getParisDateTimeStr(nowMs) {
    const d = new Date(nowMs || Date.now());
    return new Intl.DateTimeFormat("fr-FR", {
      timeZone: "Europe/Paris",
      day: "2-digit",
      month: "2-digit",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit"
    }).format(d) + " (Paris)";
  }

  // =========================================================================
  // 1. SIMULATEUR DE RISQUE : FRAIS A/R, GLISSEMENT, TAILLE AJUSTÉE, R:R NET
  // =========================================================================
  function computeRiskSimulation(params) {
    const p = params || {};
    const entry = safeNum(p.entry, 0);
    const stop = safeNum(p.stop, 0);
    const targetEnabled = p.targetEnabled !== false;
    const target = safeNum(p.target, 0);
    const margin = safeNum(p.margin, 0);
    const leverage = safeNum(p.leverage, 1);
    const capital = safeNum(p.capital, 0);
    const maxRiskUsdc = Math.max(0, safeNum(p.maxRiskUsdc, capital > 0 ? Math.min(capital * 0.01, 100) : 50));
    const feeRoundTripPct = clamp(safeNum(p.feeRoundTripPct, 0.12), 0, 10);
    const slippagePct = clamp(safeNum(p.slippagePct, 0), 0, 10);

    if (entry <= 0 || stop <= 0 || margin < 0 || leverage < 1 || capital < 0) {
      return {
        valid: false,
        error: "Paramètres invalides : entrée > 0, stop > 0, marge ≥ 0, levier ≥ 1×.",
        warnings: []
      };
    }

    const stopDiff = Math.abs(entry - stop);
    const stopPctRatio = stopDiff / entry;
    const stopPct = stopPctRatio * 100;
    const notional = margin * leverage;
    const grossLoss = notional * stopPctRatio;
    const feesUsdc = notional * (feeRoundTripPct / 100);
    const slippageUsdc = notional * (slippagePct / 100);
    const netLoss = grossLoss + feesUsdc + slippageUsdc;

    const netLossPctOfCapital = capital > 0 ? (netLoss / capital) * 100 : null;
    const netLossPctOfMargin = margin > 0 ? (netLoss / margin) * 100 : 0;
    const effectiveLeverage = capital > 0 ? notional / capital : leverage;

    const totalLossRate = stopPctRatio + (feeRoundTripPct / 100) + (slippagePct / 100);
    const adjustedSizeUsdc = (totalLossRate > 0 && maxRiskUsdc > 0) ? (maxRiskUsdc / totalLossRate) : 0;
    const adjustedLeverage = capital > 0 ? (adjustedSizeUsdc / capital) : 0;

    let rrGross = null;
    let rrNet = null;
    let grossGain = null;
    let netGain = null;
    let targetInverted = false;
    if (targetEnabled && target > 0 && stopDiff > 0) {
      if ((target - entry) * (entry - stop) > 0) {
        const rewardDiff = Math.abs(target - entry);
        const rewardPctRatio = rewardDiff / entry;
        rrGross = rewardDiff / stopDiff;
        grossGain = notional * rewardPctRatio;
        netGain = grossGain - feesUsdc - slippageUsdc;
        rrNet = netLoss > 0 ? (netGain / netLoss) : null;
      } else {
        targetInverted = true;
      }
    }

    const warnings = [];
    if (stopDiff === 0) {
      warnings.push({
        level: "warn",
        text: "Prix du stop identique au prix d'entrée (écart 0 %) : seuls les frais et le glissement s'appliquent ; définis un stop distinct pour calculer la taille et le ratio R:R."
      });
    }
    if (targetInverted) {
      warnings.push({
        level: "warn",
        text: "Objectif inversé par rapport au stop : l'objectif se trouve du côté perdant. Ratio R:R non calculable (—)."
      });
    }
    if (netLoss > 100) {
      warnings.push({
        level: "warn",
        text: "Repère pédagogique : perte nette estimée selon vos hypothèses, au stop (" + fmtFr(netLoss, 2) + " USDC) supérieure au plafond courant de 100 USDC."
      });
    }
    if (capital > 0 && netLossPctOfCapital > 1.0) {
      warnings.push({
        level: "warn",
        text: "Repère pédagogique : perte nette estimée selon vos hypothèses (" + fmtFr(netLossPctOfCapital, 2) + " % du capital) supérieure au repère prudent de 1,00 %."
      });
    }
    if (effectiveLeverage > 1.0001 || leverage > 1) {
      const refLev = Math.max(leverage, effectiveLeverage);
      const liqApprox = 100 / refLev;
      warnings.push({
        level: "danger",
        text: "Levier effectif > 1× interdit dans le cadre PRISM (usage pédagogique uniquement) — levier constaté " + fmtFr(refLev, 2) + "× : risque de liquidation accru (marge théoriquement absorbée vers ~" + fmtFr(liqApprox, 1) + " % de mouvement défavorable, hors funding)."
      });
    }

    const slippageNote = slippagePct === 0
      ? "Hors glissement (marge de glissement réglée à 0 %)"
      : "Inclut une marge de glissement estimée de " + fmtFr(slippagePct, 2) + " % (" + fmtFr(slippageUsdc, 2) + " USDC)";

    return {
      valid: true,
      error: null,
      entry,
      stop,
      stopDiff,
      stopPct,
      notional,
      grossLoss,
      feesUsdc,
      feeRoundTripPct,
      slippagePct,
      slippageUsdc,
      netLoss,
      netLossPctOfCapital,
      netLossPctOfMargin,
      capital,
      maxRiskUsdc,
      totalLossRate,
      adjustedSizeUsdc,
      adjustedLeverage,
      effectiveLeverage,
      rrGross,
      rrNet,
      targetInverted,
      grossGain,
      netGain,
      slippageNote,
      warnings
    };
  }

  // =========================================================================
  // 2. CORRÉLATION DE PEARSON SUR RENDEMENTS (SUPERPOSITION MULTI-ACTIFS)
  // =========================================================================
  function computePearsonCorrelation(seriesA, seriesB) {
    if (!Array.isArray(seriesA) || !Array.isArray(seriesB)) {
      return { valid: false, r: null, pairsCount: 0, highCorrelation: false, direction: "neutral" };
    }
    const len = Math.min(seriesA.length, seriesB.length);
    const retA = [];
    const retB = [];

    for (let i = 1; i < len; i++) {
      const a0 = seriesA[i - 1];
      const a1 = seriesA[i];
      const b0 = seriesB[i - 1];
      const b1 = seriesB[i];
      if (
        a0 !== null && a1 !== null && b0 !== null && b1 !== null &&
        Number.isFinite(Number(a0)) && Number.isFinite(Number(a1)) &&
        Number.isFinite(Number(b0)) && Number.isFinite(Number(b1)) &&
        Number(a0) !== 0 && Number(b0) !== 0
      ) {
        retA.push((Number(a1) - Number(a0)) / Math.abs(Number(a0)));
        retB.push((Number(b1) - Number(b0)) / Math.abs(Number(b0)));
      }
    }

    const n = retA.length;
    if (n < 4) {
      return { valid: false, r: null, pairsCount: n, highCorrelation: false, direction: "neutral" };
    }

    const meanA = retA.reduce((s, x) => s + x, 0) / n;
    const meanB = retB.reduce((s, x) => s + x, 0) / n;

    let num = 0;
    let denA = 0;
    let denB = 0;
    for (let i = 0; i < n; i++) {
      const da = retA[i] - meanA;
      const db = retB[i] - meanB;
      num += da * db;
      denA += da * da;
      denB += db * db;
    }

    const denom = Math.sqrt(denA * denB);
    if (!Number.isFinite(denom) || denom <= 1e-12) {
      return { valid: false, r: null, pairsCount: n, highCorrelation: false, direction: "neutral" };
    }

    const r = clamp(num / denom, -1, 1);
    return {
      valid: true,
      r: Number(r.toFixed(4)),
      pairsCount: n,
      highCorrelation: Math.abs(r) >= 0.75,
      direction: r >= 0 ? "positive" : "negative"
    };
  }

  // =========================================================================
  // 3. HORLOGE DES SÉANCES MONDIALES (EUROPE / PARIS)
  // =========================================================================
  function computeWorldSessions(nowInput) {
    const d = nowInput ? new Date(nowInput) : new Date();
    const parts = new Intl.DateTimeFormat("en-GB", {
      timeZone: "Europe/Paris",
      weekday: "short",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hour12: false
    }).formatToParts(d);
    const map = {};
    parts.forEach((p) => { map[p.type] = p.value; });

    const wd = map.weekday || "Mon";
    const isWeekend = wd === "Sat" || wd === "Sun";
    const h = Number(map.hour || 0) % 24;
    const m = Number(map.minute || 0);
    const mins = h * 60 + m;

    const defs = [
      { id: "asia", label: "Asie (Tokyo)", hoursLabel: "01h00–09h00", startMin: 60, endMin: 540 },
      { id: "london", label: "Londres", hoursLabel: "09h00–17h30", startMin: 540, endMin: 1050 },
      { id: "ny", label: "New York", hoursLabel: "14h30–21h00", startMin: 870, endMin: 1260 }
    ];

    const sessions = defs.map((s) => {
      const open = !isWeekend && mins >= s.startMin && mins < s.endMin;
      return {
        id: s.id,
        label: s.label,
        hoursLabel: s.hoursLabel,
        open,
        statusLabel: isWeekend ? "Fermée (week-end)" : (open ? "Ouverte" : "Fermée")
      };
    });

    const overlapActive = !isWeekend && mins >= 870 && mins < 1050;
    const overlapNote = overlapActive
      ? "Chevauchement Londres–New York actif (14h30–17h30 Paris) · Volatilité accrue"
      : (isWeekend
        ? "Marchés traditionnels fermés (week-end) · Crypto 24/7"
        : "Prochain chevauchement Londres–NY : 14h30–17h30 (heure de Paris)");

    return {
      parisTimeStr: String(map.hour).padStart(2, "0") + ":" + String(map.minute).padStart(2, "0") + ":" + String(map.second).padStart(2, "0"),
      parisDateStr: getParisDateKey(d.getTime()),
      weekday: wd,
      isWeekend,
      sessions,
      overlapActive,
      overlapNote
    };
  }

  // =========================================================================
  // 4. CALENDRIER ÉCONOMIQUE INTERACTIF (DATES OFFICIELLES VÉRIFIÉES + MANUEL)
  // =========================================================================
  const OFFICIAL_ECONOMIC_EVENTS = [
    {
      id: "off-bls-nfp-2027-01-08",
      title: "Emploi non agricole US (NFP déc. 2026) & Chômage",
      zone: "US",
      zoneLabel: "États-Unis",
      impact: "HIGH",
      impactLabel: "Fort",
      isoParis: "2027-01-08T14:30:00+01:00",
      source: "U.S. Bureau of Labor Statistics (BLS)",
      sourceUrl: "https://www.bls.gov/schedule/2027/01_sched_list.htm",
      note: "Calendrier officiel BLS (08h30 EST / 14h30 Paris) — spreads souvent élargis autour de la publication."
    },
    {
      id: "off-bls-cpi-2027-01-13",
      title: "Inflation US — IPC / CPI (déc. 2026)",
      zone: "US",
      zoneLabel: "États-Unis",
      impact: "HIGH",
      impactLabel: "Fort",
      isoParis: "2027-01-13T14:30:00+01:00",
      source: "U.S. Bureau of Labor Statistics (BLS)",
      sourceUrl: "https://www.bls.gov/schedule/2027/01_sched_list.htm",
      note: "Calendrier officiel BLS (08h30 EST / 14h30 Paris) — indicateur clé d'inflation américaine."
    },
    {
      id: "off-bls-ppi-2027-01-14",
      title: "Prix à la production US — PPI (déc. 2026)",
      zone: "US",
      zoneLabel: "États-Unis",
      impact: "MEDIUM",
      impactLabel: "Moyen",
      isoParis: "2027-01-14T14:30:00+01:00",
      source: "U.S. Bureau of Labor Statistics (BLS)",
      sourceUrl: "https://www.bls.gov/schedule/2027/01_sched_list.htm",
      note: "Calendrier officiel BLS (08h30 EST / 14h30 Paris)."
    },
    {
      id: "off-fomc-2027-01-27",
      title: "Décision de taux FOMC (Réserve fédérale US)",
      zone: "US",
      zoneLabel: "États-Unis",
      impact: "HIGH",
      impactLabel: "Fort",
      isoParis: "2027-01-27T20:00:00+01:00",
      source: "Federal Reserve (FOMC)",
      sourceUrl: "https://www.federalreserve.gov/monetarypolicy/fomccalendars.htm",
      note: "Calendrier officiel Fed (14h00 EST / 20h00 Paris ; conférence de presse à 20h30 Paris)."
    },
    {
      id: "off-ecb-2027-02-04",
      title: "Décision de politique monétaire BCE",
      zone: "EU",
      zoneLabel: "Europe",
      impact: "HIGH",
      impactLabel: "Fort",
      isoParis: "2027-02-04T14:15:00+01:00",
      source: "Banque centrale européenne (BCE)",
      sourceUrl: "https://www.ecb.europa.eu/press/calendars/mgcgc/html/index.en.html",
      note: "Calendrier officiel BCE (communiqué à 14h15 Paris, conférence de presse à 14h45 Paris)."
    },
    {
      id: "off-bls-nfp-2027-02-05",
      title: "Emploi non agricole US (NFP janv. 2027) & Chômage",
      zone: "US",
      zoneLabel: "États-Unis",
      impact: "HIGH",
      impactLabel: "Fort",
      isoParis: "2027-02-05T14:30:00+01:00",
      source: "U.S. Bureau of Labor Statistics (BLS)",
      sourceUrl: "https://www.bls.gov/schedule/2027/02_sched_list.htm",
      note: "Calendrier officiel BLS (08h30 EST / 14h30 Paris)."
    },
    {
      id: "off-bls-cpi-2027-02-11",
      title: "Inflation US — IPC / CPI (janv. 2027)",
      zone: "US",
      zoneLabel: "États-Unis",
      impact: "HIGH",
      impactLabel: "Fort",
      isoParis: "2027-02-11T14:30:00+01:00",
      source: "U.S. Bureau of Labor Statistics (BLS)",
      sourceUrl: "https://www.bls.gov/schedule/2027/02_sched_list.htm",
      note: "Calendrier officiel BLS (08h30 EST / 14h30 Paris)."
    },
    {
      id: "off-bls-ppi-2027-02-12",
      title: "Prix à la production US — PPI (janv. 2027)",
      zone: "US",
      zoneLabel: "États-Unis",
      impact: "MEDIUM",
      impactLabel: "Moyen",
      isoParis: "2027-02-12T14:30:00+01:00",
      source: "U.S. Bureau of Labor Statistics (BLS)",
      sourceUrl: "https://www.bls.gov/schedule/2027/02_sched_list.htm",
      note: "Calendrier officiel BLS (08h30 EST / 14h30 Paris)."
    },
    {
      id: "off-bls-nfp-2027-03-05",
      title: "Emploi non agricole US (NFP févr. 2027) & Chômage",
      zone: "US",
      zoneLabel: "États-Unis",
      impact: "HIGH",
      impactLabel: "Fort",
      isoParis: "2027-03-05T14:30:00+01:00",
      source: "U.S. Bureau of Labor Statistics (BLS)",
      sourceUrl: "https://www.bls.gov/schedule/2027/03_sched_list.htm",
      note: "Calendrier officiel BLS (08h30 EST / 14h30 Paris)."
    },
    {
      id: "off-bls-cpi-2027-03-10",
      title: "Inflation US — IPC / CPI (févr. 2027)",
      zone: "US",
      zoneLabel: "États-Unis",
      impact: "HIGH",
      impactLabel: "Fort",
      isoParis: "2027-03-10T14:30:00+01:00",
      source: "U.S. Bureau of Labor Statistics (BLS)",
      sourceUrl: "https://www.bls.gov/schedule/2027/03_sched_list.htm",
      note: "Calendrier officiel BLS (08h30 EST / 14h30 Paris)."
    },
    {
      id: "off-fomc-2027-03-17",
      title: "Décision de taux FOMC (Réserve fédérale US)",
      zone: "US",
      zoneLabel: "États-Unis",
      impact: "HIGH",
      impactLabel: "Fort",
      isoParis: "2027-03-17T19:00:00+01:00",
      source: "Federal Reserve (FOMC)",
      sourceUrl: "https://www.federalreserve.gov/monetarypolicy/fomccalendars.htm",
      note: "Calendrier officiel Fed (14h00 EDT / 19h00 Paris après passage à l'heure d'été US du 14/03/2027)."
    },
    {
      id: "off-ecb-2027-03-18",
      title: "Décision de politique monétaire BCE",
      zone: "EU",
      zoneLabel: "Europe",
      impact: "HIGH",
      impactLabel: "Fort",
      isoParis: "2027-03-18T14:15:00+01:00",
      source: "Banque centrale européenne (BCE)",
      sourceUrl: "https://www.ecb.europa.eu/press/calendars/mgcgc/html/index.en.html",
      note: "Calendrier officiel BCE (communiqué à 14h15 Paris, conférence de presse à 14h45 Paris)."
    }
  ];

  function getDefaultEconomicEvents(nowMs) {
    const refNow = Number.isFinite(Number(nowMs)) ? Number(nowMs) : Date.now();
    return OFFICIAL_ECONOMIC_EVENTS
      .map((ev) => Object.assign({}, ev, { timestampMs: Date.parse(ev.isoParis) }))
      .filter((ev) => Number.isFinite(ev.timestampMs) && ev.timestampMs > refNow);
  }

  function formatCountdown(deltaMs) {
    if (deltaMs <= 0) return "En cours / passé";
    const totalMin = Math.floor(deltaMs / 60000);
    const days = Math.floor(totalMin / 1440);
    const hours = Math.floor((totalMin % 1440) / 60);
    const mins = totalMin % 60;
    if (days > 0) return "dans " + days + "j " + hours + "h";
    if (hours > 0) return "dans " + hours + "h " + String(mins).padStart(2, "0") + "m";
    return "dans " + Math.max(1, mins) + " min";
  }

  function filterEconomicEvents(events, opts) {
    const o = opts || {};
    const zone = o.zone || "ALL";
    const impact = o.impact || "ALL";
    const nowMs = o.nowMs || Date.now();
    return (Array.isArray(events) ? events : [])
      .filter((ev) => (zone === "ALL" || ev.zone === zone))
      .filter((ev) => (impact === "ALL" || ev.impact === impact))
      .sort((a, b) => a.timestampMs - b.timestampMs)
      .map((ev) => {
        const deltaMs = ev.timestampMs - nowMs;
        return Object.assign({}, ev, {
          deltaMs,
          within24h: deltaMs > 0 && deltaMs <= 24 * 3600 * 1000,
          countdownLabel: formatCountdown(deltaMs),
          parisTimeLabel: getParisDateTimeStr(ev.timestampMs)
        });
      });
  }

  function hasHighImpactWithin24h(events, nowMs) {
    const now = nowMs || Date.now();
    const matches = (Array.isArray(events) ? events : []).filter((ev) => {
      const delta = ev.timestampMs - now;
      return ev.impact === "HIGH" && delta > 0 && delta <= 24 * 3600 * 1000;
    });
    return {
      active: matches.length > 0,
      count: matches.length,
      events: matches
    };
  }

  // =========================================================================
  // 5. BUDGET DE RISQUE HEBDOMADAIRE / MENSUEL
  // =========================================================================
  function getIsoWeekKey(dateMs) {
    const d = new Date(dateMs);
    const utc = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
    const dayNum = utc.getUTCDay() || 7;
    utc.setUTCDate(utc.getUTCDate() + 4 - dayNum);
    const yearStart = new Date(Date.UTC(utc.getUTCFullYear(), 0, 1));
    const weekNo = Math.ceil((((utc - yearStart) / 86400000) + 1) / 7);
    return utc.getUTCFullYear() + "-W" + String(weekNo).padStart(2, "0");
  }

  function getMonthKey(dateMs) {
    return getParisDateKey(dateMs).slice(0, 7);
  }

  function parseLossFromEntry(entry) {
    if (!entry || typeof entry !== "object") return 0;
    if (Number.isFinite(Number(entry.lossEur)) && Number(entry.lossEur) > 0) {
      return Number(entry.lossEur);
    }
    if (Number.isFinite(Number(entry.pnlEur)) && Number(entry.pnlEur) < 0) {
      return Math.abs(Number(entry.pnlEur));
    }
    if (typeof entry.riskEur === "string") {
      const m = entry.riskEur.replace(",", ".").match(/-?\d+(\.\d+)?/);
      if (m && entry.action === "Sortie") {
        const val = Number(m[0]);
        if (Number.isFinite(val) && val > 0 && /perte|stop|sl/i.test(String(entry.reason || ""))) {
          return val;
        }
      }
    }
    return 0;
  }

  function computeRiskBudgetStatus(params) {
    const p = params || {};
    const nowMs = p.nowMs || Date.now();
    const capitalEur = Math.max(0, safeNum(p.capitalEur, 5000));
    const weeklyLimitEur = Math.max(0, safeNum(p.weeklyLimitEur, 150));
    const monthlyLimitEur = Math.max(0, safeNum(p.monthlyLimitEur, 300));
    const entries = Array.isArray(p.entries) ? p.entries : [];

    const curWeek = getIsoWeekKey(nowMs);
    const curMonth = getMonthKey(nowMs);

    let weeklyUsedEur = 0;
    let monthlyUsedEur = 0;

    entries.forEach((e) => {
      const ts = safeNum(e.ts || e.timestampMs, null) || (e.id && Number(String(e.id).split("-")[0])) || nowMs;
      const loss = parseLossFromEntry(e);
      if (loss <= 0) return;
      if (getIsoWeekKey(ts) === curWeek) weeklyUsedEur += loss;
      if (getMonthKey(ts) === curMonth) monthlyUsedEur += loss;
    });

    weeklyUsedEur = Number(weeklyUsedEur.toFixed(2));
    monthlyUsedEur = Number(monthlyUsedEur.toFixed(2));

    const weeklyPct = weeklyLimitEur > 0 ? (weeklyUsedEur / weeklyLimitEur) * 100 : 0;
    const monthlyPct = monthlyLimitEur > 0 ? (monthlyUsedEur / monthlyLimitEur) * 100 : 0;
    const weeklyLimitPctOfCapital = capitalEur > 0 ? (weeklyLimitEur / capitalEur) * 100 : 0;
    const monthlyLimitPctOfCapital = capitalEur > 0 ? (monthlyLimitEur / capitalEur) * 100 : 0;

    const weeklyReached = weeklyLimitEur > 0 && weeklyUsedEur >= weeklyLimitEur;
    const monthlyReached = monthlyLimitEur > 0 && monthlyUsedEur >= monthlyLimitEur;
    const pauseRecommended = weeklyReached || monthlyReached;

    let statusMessage = "Budget de risque sous contrôle — protection du capital active.";
    if (monthlyReached) {
      statusMessage = "Budget atteint — pause recommandée (plafond mensuel atteint : " + fmtFr(monthlyUsedEur, 2) + " € / " + fmtFr(monthlyLimitEur, 2) + " €).";
    } else if (weeklyReached) {
      statusMessage = "Budget atteint — pause recommandée (plafond hebdomadaire atteint : " + fmtFr(weeklyUsedEur, 2) + " € / " + fmtFr(weeklyLimitEur, 2) + " €).";
    } else if (weeklyPct >= 75 || monthlyPct >= 75) {
      statusMessage = "Attention pédagogique : plus de 75 % d'un budget de risque déjà consommé.";
    }

    return {
      capitalEur,
      weeklyUsedEur,
      weeklyLimitEur,
      weeklyRemainingEur: Math.max(0, Number((weeklyLimitEur - weeklyUsedEur).toFixed(2))),
      weeklyPct: Number(weeklyPct.toFixed(1)),
      weeklyLimitPctOfCapital: Number(weeklyLimitPctOfCapital.toFixed(2)),
      weeklyReached,
      monthlyUsedEur,
      monthlyLimitEur,
      monthlyRemainingEur: Math.max(0, Number((monthlyLimitEur - monthlyUsedEur).toFixed(2))),
      monthlyPct: Number(monthlyPct.toFixed(1)),
      monthlyLimitPctOfCapital: Number(monthlyLimitPctOfCapital.toFixed(2)),
      monthlyReached,
      pauseRecommended,
      statusMessage
    };
  }

  // =========================================================================
  // 6. MODE « ENTRAÎNEMENT À FROID » (ÉVALUATION FACTUELLE DU SCÉNARIO)
  // =========================================================================
  function evaluateColdTrainingScenario(scenario, revealedCandles) {
    const s = scenario || {};
    const entry = safeNum(s.entryPrice, 0);
    const inv = safeNum(s.invalidationPrice, 0);
    const bias = s.bias || "HAUSSIER";
    const candles = Array.isArray(revealedCandles) ? revealedCandles : [];

    if (entry <= 0 || inv <= 0 || !candles.length) {
      return { valid: false, invalidationTouched: false, touchedAtIndex: -1, maxFavorablePct: 0, maxAdversePct: 0 };
    }

    const stopDistPct = (Math.abs(entry - inv) / entry) * 100;
    let invalidationTouched = false;
    let touchedAtIndex = -1;
    let maxFav = 0;
    let maxAdv = 0;

    for (let i = 0; i < candles.length; i++) {
      const c = candles[i];
      const hi = safeNum(c.high, entry);
      const lo = safeNum(c.low, entry);
      if (bias === "HAUSSIER") {
        if (!invalidationTouched && lo <= inv) {
          invalidationTouched = true;
          touchedAtIndex = i;
        }
        maxFav = Math.max(maxFav, ((hi - entry) / entry) * 100);
        maxAdv = Math.max(maxAdv, ((entry - lo) / entry) * 100);
      } else if (bias === "BAISSIER") {
        if (!invalidationTouched && hi >= inv) {
          invalidationTouched = true;
          touchedAtIndex = i;
        }
        maxFav = Math.max(maxFav, ((entry - lo) / entry) * 100);
        maxAdv = Math.max(maxAdv, ((hi - entry) / entry) * 100);
      } else {
        maxFav = Math.max(maxFav, (Math.abs(hi - entry) / entry) * 100);
        maxAdv = Math.max(maxAdv, (Math.abs(entry - lo) / entry) * 100);
      }
    }

    return {
      valid: true,
      stopDistPct: Number(stopDistPct.toFixed(2)),
      invalidationTouched,
      touchedAtIndex,
      maxFavorablePct: Number(maxFav.toFixed(2)),
      maxAdversePct: Number(maxAdv.toFixed(2)),
      candlesEvaluated: candles.length
    };
  }

  // =========================================================================
  // 7. CATALOGUE CLASSES D'ACTIFS & GÉNÉRATEUR REPLI TRANSPARENT
  // =========================================================================
  const ASSET_CLASSES = {
    crypto: {
      label: "Crypto",
      source: "API publique OKX (temps réel, lecture seule)",
      legal: OKX_NON_AFFILIATION,
      assets: [
        { id: "BTC-USDT-SWAP", label: "BTC", name: "Bitcoin (OKX)", unit: "$" },
        { id: "ETH-USDT-SWAP", label: "ETH", name: "Ethereum (OKX)", unit: "$" },
        { id: "SOL-USDT-SWAP", label: "SOL", name: "Solana (OKX)", unit: "$" },
        { id: "XRP-USDT-SWAP", label: "XRP", name: "XRP (OKX)", unit: "$" },
        { id: "ENA-USDT-SWAP", label: "ENA", name: "Ethena (OKX)", unit: "$" }
      ]
    },
    forex: {
      label: "Forex",
      source: "Frankfurter / BCE (taux journaliers publics, gratuit sans clé)",
      assets: [
        { id: "FX:EURUSD", label: "EUR/USD", name: "Euro / Dollar US", base: "EUR", quote: "USD", seedPx: 1.0845, vol: 0.0032, unit: "" },
        { id: "FX:USDJPY", label: "USD/JPY", name: "Dollar US / Yen", base: "USD", quote: "JPY", seedPx: 151.40, vol: 0.0042, unit: "¥" },
        { id: "FX:GBPUSD", label: "GBP/USD", name: "Livre Sterling / Dollar US", base: "GBP", quote: "USD", seedPx: 1.2715, vol: 0.0036, unit: "" }
      ]
    },
    indices: {
      label: "Indices",
      source: "Flux public indices (Yahoo Finance / repli pédagogique transparent)",
      assets: [
        { id: "IDX:SP500", label: "S&P 500", name: "S&P 500 (US)", yahoo: "^GSPC", seedPx: 5985.0, vol: 0.0075, unit: "pts" },
        { id: "IDX:NDX", label: "Nasdaq 100", name: "Nasdaq 100 (US)", yahoo: "^NDX", seedPx: 21180.0, vol: 0.0105, unit: "pts" },
        { id: "IDX:CAC40", label: "CAC 40", name: "CAC 40 (Euronext Paris)", yahoo: "^FCHI", seedPx: 7420.0, vol: 0.0080, unit: "pts" }
      ]
    },
    commodities: {
      label: "Matières premières",
      source: "Flux public matières premières (Yahoo Finance / repli pédagogique transparent)",
      assets: [
        { id: "CMD:XAUUSD", label: "Or XAU/USD", name: "Or spot (XAU/USD)", yahoo: "GC=F", seedPx: 2645.0, vol: 0.0068, unit: "$" },
        { id: "CMD:WTI", label: "Pétrole WTI", name: "Pétrole brut WTI", yahoo: "CL=F", seedPx: 71.20, vol: 0.0145, unit: "$" }
      ]
    }
  };

  function generateDemoAssetCandles(assetDef, count) {
    const n = count || 120;
    const seedPx = assetDef && assetDef.seedPx ? assetDef.seedPx : 100;
    const vol = assetDef && assetDef.vol ? assetDef.vol : 0.008;
    const idStr = String((assetDef && assetDef.id) || "DEMO");
    let hash = 2166136261;
    for (let i = 0; i < idStr.length; i++) {
      hash ^= idStr.charCodeAt(i);
      hash = Math.imul(hash, 16777619);
    }
    function nextRand() {
      hash ^= hash << 13;
      hash ^= hash >>> 17;
      hash ^= hash << 5;
      return ((hash >>> 0) % 10000) / 10000;
    }

    const nowSec = Math.floor(Date.now() / 1000);
    const stepSec = 86400;
    const startSec = nowSec - n * stepSec;
    const out = [];
    let px = seedPx * 0.96;

    for (let i = 0; i < n; i++) {
      const drift = (nextRand() - 0.485) * vol * 2;
      const open = px;
      const close = Math.max(open * 0.5, open * (1 + drift));
      const wickUp = Math.abs(nextRand()) * vol * 0.8;
      const wickDn = Math.abs(nextRand()) * vol * 0.8;
      const high = Math.max(open, close) * (1 + wickUp);
      const low = Math.min(open, close) * (1 - wickDn);
      out.push({
        time: startSec + i * stepSec,
        open: Number(open.toFixed(4)),
        high: Number(high.toFixed(4)),
        low: Number(low.toFixed(4)),
        close: Number(close.toFixed(4))
      });
      px = close;
    }
    return out;
  }

  // =========================================================================
  // CONTRÔLEURS NAVIGATEUR (DOM)
  // =========================================================================
  if (typeof window !== "undefined" && typeof document !== "undefined") {
    const $ = (id) => document.getElementById(id);

    function loadManualEconomicEvents() {
      try {
        const raw = JSON.parse(safeStorageGet(STORAGE.econManual, "[]") || "[]");
        return Array.isArray(raw) ? raw.filter((e) => e && Number.isFinite(Number(e.timestampMs))) : [];
      } catch (_) {
        return [];
      }
    }

    function saveManualEconomicEvents(list) {
      safeStorageSet(STORAGE.econManual, JSON.stringify((Array.isArray(list) ? list : []).slice(0, 50)));
    }

    function getAllEconomicEvents(nowMs) {
      const ref = Number.isFinite(Number(nowMs)) ? Number(nowMs) : Date.now();
      const official = getDefaultEconomicEvents(ref);
      const manual = loadManualEconomicEvents().filter((ev) => ev.timestampMs > ref);
      return official.concat(manual).sort((a, b) => a.timestampMs - b.timestampMs);
    }

    const uiState = {
      assetClass: "crypto",
      activeNonCryptoAsset: null,
      activeNonCryptoCandles: null,
      economicEvents: getAllEconomicEvents(Date.now()),
      econZone: "ALL",
      econImpact: "ALL",
      cold: {
        active: false,
        allCandles: [],
        assetLabel: "Crypto · BTC",
        assetUnit: "$",
        cursorIdx: 0,
        timer: null,
        scenario: null
      }
    };

    function getBridge() {
      return window.__PRISM_V120_BRIDGE__ || null;
    }

    const ACTIVE_SOURCE_LABELS = {
      crypto: "Source : OKX · temps réel",
      forex: "Source : BCE via Frankfurter · clôtures journalières",
      demo: "Données d’exemple · pédagogique · pas de cotation en direct"
    };
    uiState.nonCryptoDemo = false;

    function publishActiveSource() {
      let kind = uiState.assetClass === "crypto" ? "crypto"
        : (uiState.assetClass === "forex" && !uiState.nonCryptoDemo ? "forex" : "demo");
      let label = kind === "crypto" && typeof window.__PRISM_OKX_SOURCE_LABEL__ === "function"
        ? window.__PRISM_OKX_SOURCE_LABEL__() : ACTIVE_SOURCE_LABELS[kind];
      if (uiState.cold.active) {
        if (uiState.cold.demoData) {
          kind = "demo";
          label = ACTIVE_SOURCE_LABELS.demo;
        } else if (kind === "crypto") {
          label = typeof window.__PRISM_OKX_SOURCE_LABEL__ === "function"
            ? window.__PRISM_OKX_SOURCE_LABEL__().replace(/ · temps réel$/, "") + " · données historiques · entraînement"
            : "Source : OKX · données historiques · entraînement";
        }
      }
      window.__PRISM_ACTIVE_SOURCE__ = kind === "crypto" && !uiState.cold.active
        ? null : { kind: kind, label: label };
      try { window.dispatchEvent(new Event("prism:active-source")); } catch (_) {}
    }

    function getLivePriceAndInst() {
      const br = getBridge();
      const st = br ? br.getState() : null;
      if (uiState.assetClass !== "crypto" && uiState.activeNonCryptoAsset) {
        const pxText = $("livePrice") ? $("livePrice").textContent.replace(/[^\d.,-]/g, "").replace(",", ".") : "";
        return {
          inst: uiState.activeNonCryptoAsset.label,
          price: safeNum(pxText, uiState.activeNonCryptoAsset.seedPx || 0)
        };
      }
      const inst = (st && st.instId) ? st.instId.split("-")[0] : "BTC";
      const px = (st && st.ticker && Number(st.ticker.last))
        || (st && st.latestTech && Number(st.latestTech.lastClose))
        || 0;
      return { inst, price: px };
    }

    function readJournalList() {
      try {
        return JSON.parse(safeStorageGet(STORAGE.journal, "[]") || "[]");
      } catch (_) {
        return [];
      }
    }

    function appendToMainJournal(entry) {
      const list = readJournalList();
      const full = Object.assign({
        id: String(Date.now()) + "-" + Math.floor(Math.random() * 1000),
        ts: Date.now(),
        dateParis: getParisDateTimeStr(Date.now()),
        instId: getLivePriceAndInst().inst,
        tf: "15m",
        price: fmtPx(getLivePriceAndInst().price),
        rsi: "—",
        mtf: "—",
        funding: "—",
        riskEur: "—",
        rr: "—"
      }, entry);
      list.unshift(full);
      safeStorageSet(STORAGE.journal, JSON.stringify(list));
      if (window.PrismCloudSync && typeof window.PrismCloudSync.pushEntryToCloud === "function" && window.PrismCloudSync.getSyncKey().length >= 24) {
        window.PrismCloudSync.pushEntryToCloud(full).catch(() => {});
      }
      const badge = $("journalCountBadge");
      if (badge) badge.textContent = String(list.length);
      if (typeof window.__prismRefreshJournal === "function") {
        window.__prismRefreshJournal();
      } else {
        const jl = $("journalList");
        if (jl) {
          const empty = jl.querySelector(".empty-msg");
          if (empty) empty.remove();
          const div = document.createElement("div");
          div.className = "journal-entry";
          div.innerHTML = '<div class="journal-entry-head"><span>' + escHtml(full.action + " · " + full.side + " · " + full.instId) + '</span></div>'
            + '<div class="journal-entry-meta">' + escHtml(full.dateParis + " · Px " + full.price + " · Risque " + full.riskEur) + '</div>'
            + '<p class="journal-entry-reason">' + escHtml(full.reason) + '</p>';
          jl.prepend(div);
        }
      }
      renderRiskBudget();
      return full;
    }

    // -----------------------------------------------------------------------
    // UI A : HORLOGE DES SÉANCES MONDIALES (PARIS)
    // -----------------------------------------------------------------------
    function renderWorldSessions() {
      const bar = $("v130WorldSessionsBar");
      if (!bar) return;
      const ws = computeWorldSessions(new Date());
      const clockEl = $("wsParisClock");
      if (clockEl) clockEl.textContent = ws.parisTimeStr + " · Paris";

      ws.sessions.forEach((s) => {
        const el = $("wsSess_" + s.id);
        if (!el) return;
        el.classList.toggle("is-open", s.open);
        el.classList.toggle("is-closed", !s.open);
        const stEl = el.querySelector(".ws-sess-state");
        if (stEl) stEl.textContent = s.open ? "Ouverte" : "Fermée";
      });

      const ovEl = $("wsOverlapBadge");
      if (ovEl) {
        // Visible seulement les jours ouvrés, pendant que Londres et New York sont toutes deux ouvertes.
        const showOverlap = Boolean(ws.overlapActive) && !ws.isWeekend;
        ovEl.hidden = !showOverlap;
        ovEl.classList.toggle("is-active", showOverlap);
        ovEl.textContent = "⚡ Chevauchement Londres–NY actif (14h30–17h30)";
        ovEl.title = ws.overlapNote;
      }
    }

    // -----------------------------------------------------------------------
    // UI B : CHECK-LIST MATIN INTÉGRÉE (3 VOYANTS + RESET QUOTIDIEN)
    // -----------------------------------------------------------------------
    const LIGHT_CYCLE = ["green", "amber", "red"];
    const LIGHT_LABELS = {
      unset: "À renseigner",
      unavailable: "Donnée indisponible",
      green: "Validé",
      amber: "Vigilance",
      red: "Alerte"
    };

    function isPressureAvailable() {
      const pScoreEl = $("v120PressureScore");
      const raw = (pScoreEl && pScoreEl.textContent ? pScoreEl.textContent : "").trim();
      return /\d+/.test(raw) && !raw.startsWith("—") && !raw.startsWith("--");
    }

    function loadMorningChecklist() {
      const today = getParisDateKey(Date.now());
      uiState.economicEvents = getAllEconomicEvents(Date.now());
      const macroAlert = hasHighImpactWithin24h(uiState.economicEvents, Date.now());
      const def = {
        dateKey: today,
        updatedAt: null,
        macro: macroAlert.active ? "amber" : "unset",
        macroAuto: macroAlert.active,
        pressure: "unset",
        mindset: "unset"
      };
      try {
        const raw = JSON.parse(safeStorageGet(STORAGE.checklist, "null") || "null");
        if (raw && raw.dateKey === today) {
          if (macroAlert.active && (raw.macro === "green" || raw.macro === "unset") && !raw.macroManualOverride) {
            raw.macro = "amber";
            raw.macroAuto = true;
          } else if (!macroAlert.active && raw.macroAuto && !raw.macroManualOverride) {
            raw.macro = "unset";
            raw.macroAuto = false;
          }
          return raw;
        }
      } catch (_) {}
      safeStorageSet(STORAGE.checklist, JSON.stringify(def));
      return def;
    }

    function saveMorningChecklist(data) {
      data.updatedAt = getParisDateTimeStr(Date.now());
      safeStorageSet(STORAGE.checklist, JSON.stringify(data));
      renderMorningChecklist();
    }

    function renderMorningChecklist() {
      const data = loadMorningChecklist();
      const macroAlert = hasHighImpactWithin24h(uiState.economicEvents, Date.now());
      const pressureAvail = isPressureAvailable();

      const effStates = {
        macro: data.macro || "unset",
        pressure: pressureAvail ? (data.pressure || "unset") : "unavailable",
        mindset: data.mindset || "unset"
      };

      ["macro", "pressure", "mindset"].forEach((key) => {
        const val = effStates[key];
        const btn = document.querySelector('[data-mc-light="' + key + '"]');
        if (btn) {
          btn.dataset.state = val;
          const badge = btn.querySelector(".mc-state-pill");
          if (badge) {
            if (key === "macro" && val === "unset") badge.textContent = "À vérifier";
            else badge.textContent = LIGHT_LABELS[val] || "À renseigner";
          }
        }
      });

      const autoNote = $("mcMacroAutoNote");
      if (autoNote) {
        if (macroAlert.active) {
          const nextEv = macroAlert.events[0];
          autoNote.textContent = "Calendrier macro : " + macroAlert.count + " annonce(s) Fort impact < 24 h (ex. " + nextEv.title + " · " + formatCountdown(nextEv.timestampMs - Date.now()) + ").";
          autoNote.classList.remove("hidden");
        } else {
          autoNote.textContent = "Calendrier macro : aucune annonce Fort impact < 24 h · Cliquer pour confirmer la lecture.";
        }
      }

      const pScoreEl = $("v120PressureScore");
      const mcPressNote = $("mcPressureLiveNote");
      if (mcPressNote) {
        if (!pressureAvail) {
          mcPressNote.textContent = "Indice de Pression PRISM · 4 piliers : donnée indisponible (— / 100) · Validation impossible sans flux actif.";
        } else {
          const scoreTxt = (pScoreEl.textContent || "—").trim();
          mcPressNote.textContent = "Indice de Pression PRISM · 4 piliers actuel : " + (scoreTxt.includes("/ 100") ? scoreTxt : scoreTxt + " / 100") + " · Mesure d'intensité sans direction.";
        }
      }

      const tsEl = $("mcTimestamp");
      if (tsEl) {
        tsEl.textContent = data.updatedAt ? ("Horodaté : " + data.updatedAt) : ("Séance du " + data.dateKey + " (réinitialisé à chaque nouvelle journée)");
      }

      const states = [effStates.macro, effStates.pressure, effStates.mindset];
      let worst = "unset";
      if (states.includes("red")) worst = "red";
      else if (states.includes("amber")) worst = "amber";
      else if (states.includes("unavailable")) worst = "unavailable";
      else if (states.includes("unset")) worst = "unset";
      else if (states.every((st) => st === "green") && pressureAvail) worst = "green";

      const topDot = $("mcTopbarDot");
      if (topDot) topDot.dataset.state = worst;
      const quickDot = document.querySelector("#v140McQuickPill .mc-dot");
      if (quickDot) quickDot.dataset.state = worst;

      const statusEl = $("mcGlobalStatus");
      if (statusEl) {
        statusEl.dataset.state = worst;
        if (worst === "red") {
          statusEl.textContent = "Alerte active — prudence maximale / pas de précipitation";
        } else if (worst === "amber") {
          statusEl.textContent = "Vigilance (orange) — contexte à surveiller avant toute décision";
        } else if (worst === "unavailable") {
          statusEl.textContent = "Donnée indisponible — Indice PRISM en attente";
        } else if (worst === "unset") {
          statusEl.textContent = "À renseigner — vérifie tes repères avant la séance";
        } else {
          statusEl.textContent = "3 repères vérifiés — Préparation complétée";
        }
      }

      const mirSum = $("jmChecklistPreview");
      if (mirSum) {
        mirSum.textContent = "Macro: " + (effStates.macro === "unset" ? "À vérifier" : LIGHT_LABELS[effStates.macro])
          + " · Indice PRISM: " + LIGHT_LABELS[effStates.pressure]
          + " · Forme: " + LIGHT_LABELS[effStates.mindset];
      }

      if (window.PRISM_UI_V140 && typeof window.PRISM_UI_V140.refreshTodaySummary === "function") {
        window.PRISM_UI_V140.refreshTodaySummary();
      }
    }

    function initMorningChecklist() {
      const toggleBtn = $("mcToggleBtn");
      const bar = $("morningChecklistBar");
      const closeBtn = $("mcCloseBtn");
      if (toggleBtn && bar) {
        toggleBtn.addEventListener("click", () => {
          const willOpen = bar.classList.contains("hidden");
          bar.classList.toggle("hidden", !willOpen);
          toggleBtn.classList.toggle("active", willOpen);
          renderMorningChecklist();
        });
      }
      if (closeBtn && bar && toggleBtn) {
        closeBtn.addEventListener("click", () => {
          bar.classList.add("hidden");
          toggleBtn.classList.remove("active");
        });
      }

      document.querySelectorAll("[data-mc-light]").forEach((btn) => {
        btn.addEventListener("click", () => {
          const key = btn.dataset.mcLight;
          if (key === "pressure" && !isPressureAvailable()) {
            renderMorningChecklist();
            return;
          }
          const data = loadMorningChecklist();
          const curIdx = LIGHT_CYCLE.indexOf(data[key]);
          data[key] = curIdx === -1 ? "green" : LIGHT_CYCLE[(curIdx + 1) % LIGHT_CYCLE.length];
          if (key === "macro") data.macroManualOverride = true;
          saveMorningChecklist(data);
        });
      });

      const econToggleBtn = $("v141ToggleEconAddBtn");
      const econForm = $("v130EconAddForm");
      if (econToggleBtn && econForm) {
        econToggleBtn.addEventListener("click", () => {
          const willOpen = econForm.classList.contains("hidden");
          econForm.classList.toggle("hidden", !willOpen);
          econToggleBtn.setAttribute("aria-expanded", willOpen ? "true" : "false");
          econToggleBtn.textContent = willOpen ? "− Masquer le formulaire" : "+ Ajouter au calendrier";
        });
      }

      const archBtn = $("mcArchiveJournalBtn");
      if (archBtn) {
        archBtn.addEventListener("click", () => {
          const data = loadMorningChecklist();
          const pAvail = isPressureAvailable();
          const pLbl = pAvail ? (LIGHT_LABELS[data.pressure] || "À renseigner") : "Donnée indisponible";
          const reason = "Routine du jour (" + data.dateKey + ") — Macro : " + (data.macro === "unset" ? "À vérifier" : (LIGHT_LABELS[data.macro] || "À vérifier"))
            + " | Indice PRISM : " + pLbl
            + " | Forme & règles : " + (LIGHT_LABELS[data.mindset] || "À renseigner") + ".";
          appendToMainJournal({
            action: "Observation",
            side: "NEUTRE",
            reason
          });
          const hint = $("mcArchiveHint");
          if (hint) {
            hint.textContent = "✓ Archivée dans le Journal du jour (" + getParisDateTimeStr(Date.now()) + ").";
          }
        });
      }

      const pScoreEl = $("v120PressureScore");
      if (pScoreEl && typeof MutationObserver !== "undefined") {
        const obs = new MutationObserver(() => renderMorningChecklist());
        obs.observe(pScoreEl, { childList: true, characterData: true, subtree: true });
      }

      renderMorningChecklist();
    }

    // -----------------------------------------------------------------------
    // UI C : COMPARATEUR JOURNAL « 08h30 vs 20h30 »
    // -----------------------------------------------------------------------
    function loadMirrorList() {
      try {
        return JSON.parse(safeStorageGet(STORAGE.mirror, "[]") || "[]");
      } catch (_) {
        return [];
      }
    }

    function saveMirrorList(list) {
      safeStorageSet(STORAGE.mirror, JSON.stringify(list.slice(0, 30)));
      renderJournalMirror();
    }

    function renderJournalMirror() {
      const list = loadMirrorList();
      const today = getParisDateKey(Date.now());
      const todayRec = list.find((r) => r.dateKey === today);

      const morningBadge = $("jmMorningStatus");
      if (morningBadge) {
        if (todayRec && todayRec.morning) {
          morningBadge.textContent = "Figé à " + todayRec.morning.savedAt;
          morningBadge.className = "status-tag bull";
        } else {
          morningBadge.textContent = "Non figé";
          morningBadge.className = "status-tag neutral";
        }
      }

      const eveningBadge = $("jmEveningStatus");
      if (eveningBadge) {
        if (todayRec && todayRec.evening) {
          eveningBadge.textContent = "Clôturé · " + todayRec.evening.discipline;
          eveningBadge.className = todayRec.evening.discipline === "Oui" ? "status-tag bull" : "status-tag neutral";
        } else {
          eveningBadge.textContent = "En attente (20h30)";
          eveningBadge.className = "status-tag neutral";
        }
      }

      const histBox = $("jmHistoryList");
      if (!histBox) return;
      if (!list.length) {
        histBox.innerHTML = '<p class="empty-msg">Aucun miroir 08h30 vs 20h30 enregistré pour le moment.</p>';
        return;
      }

      histBox.innerHTML = list.slice(0, 7).map((r) => {
        const m = r.morning || {};
        const e = r.evening || null;
        return '<div class="jm-history-item">'
          + '<div class="jm-hist-head"><strong>' + escHtml(r.dateKey) + ' · ' + escHtml(m.asset || "—") + '</strong>'
          + '<span class="status-tag ' + (e ? (e.discipline === "Oui" ? "bull" : "bear") : "neutral") + '">'
          + escHtml(e ? ("Discipline : " + e.discipline) : "Matin figé") + '</span></div>'
          + '<div class="jm-hist-cols">'
          + '<div><span class="jm-col-lbl">08h30 · Plan du matin</span><p>'
          + 'Biais : <strong>' + escHtml(m.bias || "—") + '</strong> · Réf : ' + escHtml(m.refPrice || "—")
          + (m.invalidation ? ' · Inval : ' + escHtml(m.invalidation) : '') + '<br>'
          + '<span class="small-muted">' + escHtml(m.checklist || "") + '</span><br>'
          + escHtml(m.note || "—") + '</p></div>'
          + '<div><span class="jm-col-lbl">20h30 · Constat du soir</span><p>'
          + (e
            ? ('Prix soir : <strong>' + escHtml(e.eveningPrice || "—") + '</strong> · Processus : <strong>' + escHtml(e.discipline) + '</strong><br>' + escHtml(e.note || "—"))
            : '<span class="small-muted">Clôture du soir non encore enregistrée.</span>')
          + '</p></div></div></div>';
      }).join("");
    }

    function initJournalMirror() {
      const seedBtn = $("jmFillLiveBtn");
      if (seedBtn) {
        seedBtn.addEventListener("click", () => {
          const live = getLivePriceAndInst();
          if ($("jmAssetInput")) $("jmAssetInput").value = live.inst;
          if ($("jmRefPriceInput") && live.price > 0) $("jmRefPriceInput").value = String(Number(live.price.toFixed(2)));
        });
      }

      const morningBtn = $("jmSaveMorningBtn");
      if (morningBtn) {
        morningBtn.addEventListener("click", () => {
          const today = getParisDateKey(Date.now());
          const live = getLivePriceAndInst();
          const cl = loadMorningChecklist();
          const asset = ($("jmAssetInput") && $("jmAssetInput").value.trim()) || live.inst;
          const refPrice = ($("jmRefPriceInput") && $("jmRefPriceInput").value.trim()) || fmtPx(live.price);
          const bias = ($("jmBiasSelect") && $("jmBiasSelect").value) || "Neutre (observation)";
          const invalidation = ($("jmInvInput") && $("jmInvInput").value.trim()) || "";
          const note = ($("jmMorningNote") && $("jmMorningNote").value.trim()) || "Plan matinal figé sans biais d'exécution.";
          const checklist = "Macro: " + LIGHT_LABELS[cl.macro] + " · Tension: " + LIGHT_LABELS[cl.pressure] + " · Forme: " + LIGHT_LABELS[cl.mindset];

          const list = loadMirrorList();
          let rec = list.find((r) => r.dateKey === today);
          if (!rec) {
            rec = { dateKey: today, morning: null, evening: null };
            list.unshift(rec);
          }
          rec.morning = {
            savedAt: getParisDateTimeStr(Date.now()),
            asset,
            refPrice,
            bias,
            invalidation,
            checklist,
            note
          };
          saveMirrorList(list);
          if ($("jmFeedback")) $("jmFeedback").textContent = "✓ Plan du matin figé (08h30) — 0 ordre, pure note pédagogique.";
        });
      }

      const eveningBtn = $("jmSaveEveningBtn");
      if (eveningBtn) {
        eveningBtn.addEventListener("click", () => {
          const today = getParisDateKey(Date.now());
          const live = getLivePriceAndInst();
          const eveningPrice = ($("jmEveningPriceInput") && $("jmEveningPriceInput").value.trim()) || fmtPx(live.price);
          const discipline = ($("jmDisciplineSelect") && $("jmDisciplineSelect").value) || "Oui";
          const note = ($("jmEveningNote") && $("jmEveningNote").value.trim()) || "Bilan à froid enregistré.";

          const list = loadMirrorList();
          let rec = list.find((r) => r.dateKey === today);
          if (!rec) {
            rec = {
              dateKey: today,
              morning: {
                savedAt: "Non figé",
                asset: live.inst,
                refPrice: "—",
                bias: "—",
                invalidation: "",
                checklist: "",
                note: "—"
              },
              evening: null
            };
            list.unshift(rec);
          }
          rec.evening = {
            savedAt: getParisDateTimeStr(Date.now()),
            eveningPrice,
            discipline,
            note
          };
          saveMirrorList(list);
          appendToMainJournal({
            action: "Observation",
            side: "NEUTRE",
            instId: (rec.morning && rec.morning.asset) || live.inst,
            reason: "Miroir 08h30 vs 20h30 (" + today + ") — Discipline : " + discipline + " · Constat soir : " + note
          });
          if ($("jmFeedback")) $("jmFeedback").textContent = "✓ Constat du soir enregistré et archivé dans le Journal.";
        });
      }

      renderJournalMirror();
    }

    // -----------------------------------------------------------------------
    // UI D : CALENDRIER ÉCONOMIQUE INTERACTIF
    // -----------------------------------------------------------------------
    function renderEconomicCalendar() {
      const box = $("v130EconList");
      if (!box) return;
      const nowMs = Date.now();
      uiState.economicEvents = getAllEconomicEvents(nowMs);
      const filtered = filterEconomicEvents(uiState.economicEvents, {
        zone: uiState.econZone,
        impact: uiState.econImpact,
        nowMs
      });

      const alert = hasHighImpactWithin24h(uiState.economicEvents, nowMs);
      const badge = $("v130EconAlertBadge");
      if (badge) {
        badge.textContent = alert.active ? (alert.count + " Fort < 24 h") : "Calme (< 24 h)";
        badge.className = alert.active ? "status-tag bear" : "status-tag bull";
      }

      if (!filtered.length) {
        box.innerHTML = '<p class="empty-msg">Aucune annonce officielle ou manuelle ne correspond aux filtres sélectionnés. Utilise le formulaire ci-dessus ou consulte les liens officiels (Fed, BCE, BLS, Eurostat).</p>';
        return;
      }

      box.innerHTML = filtered.map((ev) => {
        const impCls = ev.impact === "HIGH" ? "econ-imp-high" : "econ-imp-med";
        const soonBadge = ev.within24h ? '<span class="econ-soon-pill">&lt; 24 h · Voyant macro orange</span>' : "";
        const srcHtml = ev.sourceUrl
          ? '<a class="econ-src-link" href="' + escHtml(ev.sourceUrl) + '" target="_blank" rel="noopener noreferrer">' + escHtml(ev.source) + ' ↗</a>'
          : escHtml(ev.source);
        const delBtn = ev.isManual
          ? '<button type="button" class="econ-del-btn" data-econ-del="' + escHtml(ev.id) + '" title="Supprimer cette annonce manuelle">✕</button>'
          : "";
        return '<div class="econ-item ' + (ev.within24h ? "is-soon" : "") + '">'
          + '<div class="econ-head">'
          + '<span class="econ-zone">' + escHtml(ev.zoneLabel) + '</span>'
          + '<span class="econ-imp ' + impCls + '">Impact ' + escHtml(ev.impactLabel) + '</span>'
          + '<span class="econ-countdown">' + escHtml(ev.countdownLabel) + delBtn + '</span>'
          + '</div>'
          + '<div class="econ-title">' + escHtml(ev.title) + '</div>'
          + '<div class="econ-meta">' + escHtml(ev.parisTimeLabel) + ' · ' + srcHtml + '</div>'
          + '<div class="econ-note">' + escHtml(ev.note) + ' ' + soonBadge + '</div>'
          + '</div>';
      }).join("");

      box.querySelectorAll("[data-econ-del]").forEach((btn) => {
        btn.addEventListener("click", () => {
          const id = btn.dataset.econDel;
          const next = loadManualEconomicEvents().filter((e) => e.id !== id);
          saveManualEconomicEvents(next);
          renderEconomicCalendar();
          renderMorningChecklist();
        });
      });
    }

    function initEconomicCalendar() {
      const addForm = $("v130EconAddForm");
      if (addForm) {
        addForm.addEventListener("submit", (e) => {
          e.preventDefault();
          const title = ($("econAddTitle") ? $("econAddTitle").value : "").trim();
          const zone = $("econAddZone") ? $("econAddZone").value : "US";
          const impact = $("econAddImpact") ? $("econAddImpact").value : "HIGH";
          const dtVal = $("econAddDateTime") ? $("econAddDateTime").value : "";
          const ts = Date.parse(dtVal);
          if (!title || !Number.isFinite(ts)) return;
          const zoneLabels = { US: "États-Unis", EU: "Europe", JP: "Japon" };
          const list = loadManualEconomicEvents();
          list.push({
            id: "man-" + Date.now() + "-" + Math.floor(Math.random() * 1000),
            title,
            zone,
            zoneLabel: zoneLabels[zone] || zone,
            impact,
            impactLabel: impact === "HIGH" ? "Fort" : "Moyen",
            timestampMs: ts,
            source: "Ajout manuel utilisateur",
            note: "Événement saisi manuellement dans le terminal local.",
            isManual: true
          });
          saveManualEconomicEvents(list);
          if ($("econAddTitle")) $("econAddTitle").value = "";
          renderEconomicCalendar();
          renderMorningChecklist();
        });
      }
      document.querySelectorAll("[data-econ-zone]").forEach((btn) => {
        btn.addEventListener("click", () => {
          uiState.econZone = btn.dataset.econZone || "ALL";
          document.querySelectorAll("[data-econ-zone]").forEach((b) => b.classList.toggle("active", b === btn));
          renderEconomicCalendar();
        });
      });

      document.querySelectorAll("[data-econ-impact]").forEach((btn) => {
        btn.addEventListener("click", () => {
          uiState.econImpact = btn.dataset.econImpact || "ALL";
          document.querySelectorAll("[data-econ-impact]").forEach((b) => b.classList.toggle("active", b === btn));
          renderEconomicCalendar();
        });
      });

      const topEconBtn = $("econShortcutBtn");
      if (topEconBtn) {
        topEconBtn.addEventListener("click", () => {
          const tabBtn = document.querySelector('.side-tab[data-tab="calendar"]');
          if (tabBtn) tabBtn.click();
        });
      }

      renderEconomicCalendar();
    }

    // -----------------------------------------------------------------------
    // UI E : BUDGET DE RISQUE HEBDO / MENSUEL
    // -----------------------------------------------------------------------
    function loadBudgetConfig() {
      const def = { capitalEur: 5000, weeklyLimitEur: 150, monthlyLimitEur: 300, manualLosses: [] };
      try {
        const raw = JSON.parse(safeStorageGet(STORAGE.budget, "null") || "null");
        if (raw && typeof raw === "object") return Object.assign(def, raw);
      } catch (_) {}
      return def;
    }

    function saveBudgetConfig(cfg) {
      safeStorageSet(STORAGE.budget, JSON.stringify(cfg));
      renderRiskBudget();
    }

    function renderRiskBudget() {
      const card = $("v130RiskBudgetCard");
      if (!card) return;
      const cfg = loadBudgetConfig();
      const combinedEntries = readJournalList().concat(cfg.manualLosses || []);
      const st = computeRiskBudgetStatus({
        capitalEur: cfg.capitalEur,
        weeklyLimitEur: cfg.weeklyLimitEur,
        monthlyLimitEur: cfg.monthlyLimitEur,
        entries: combinedEntries,
        nowMs: Date.now()
      });

      const setVal = (id, val) => { const el = $(id); if (el && document.activeElement !== el) el.value = String(val); };
      setVal("rbCapitalInput", cfg.capitalEur);
      setVal("rbWeeklyInput", cfg.weeklyLimitEur);
      setVal("rbMonthlyInput", cfg.monthlyLimitEur);

      if ($("rbWeeklyMeta")) {
        $("rbWeeklyMeta").textContent = fmtFr(st.weeklyUsedEur, 2) + " € / " + fmtFr(st.weeklyLimitEur, 2) + " € (" + fmtFr(st.weeklyPct, 1) + " % · plafond " + fmtFr(st.weeklyLimitPctOfCapital, 2) + " % du capital)";
      }
      if ($("rbMonthlyMeta")) {
        $("rbMonthlyMeta").textContent = fmtFr(st.monthlyUsedEur, 2) + " € / " + fmtFr(st.monthlyLimitEur, 2) + " € (" + fmtFr(st.monthlyPct, 1) + " % · plafond " + fmtFr(st.monthlyLimitPctOfCapital, 2) + " % du capital)";
      }
      if ($("rbWeeklyBar")) {
        $("rbWeeklyBar").style.width = Math.min(100, st.weeklyPct) + "%";
        $("rbWeeklyBar").dataset.level = st.weeklyReached ? "danger" : (st.weeklyPct >= 75 ? "warn" : "ok");
      }
      if ($("rbMonthlyBar")) {
        $("rbMonthlyBar").style.width = Math.min(100, st.monthlyPct) + "%";
        $("rbMonthlyBar").dataset.level = st.monthlyReached ? "danger" : (st.monthlyPct >= 75 ? "warn" : "ok");
      }
      const alertBox = $("rbAlertBox");
      if (alertBox) {
        alertBox.className = "v120-alert " + (st.pauseRecommended ? "danger" : ((st.weeklyPct >= 75 || st.monthlyPct >= 75) ? "warn" : "ok"));
        alertBox.textContent = st.statusMessage;
      }
    }

    function initRiskBudget() {
      ["rbCapitalInput", "rbWeeklyInput", "rbMonthlyInput"].forEach((id) => {
        const el = $(id);
        if (!el) return;
        el.addEventListener("input", () => {
          const cfg = loadBudgetConfig();
          cfg.capitalEur = Math.max(0, safeNum($("rbCapitalInput") ? $("rbCapitalInput").value : 5000, 5000));
          cfg.weeklyLimitEur = Math.max(0, safeNum($("rbWeeklyInput") ? $("rbWeeklyInput").value : 150, 150));
          cfg.monthlyLimitEur = Math.max(0, safeNum($("rbMonthlyInput") ? $("rbMonthlyInput").value : 300, 300));
          saveBudgetConfig(cfg);
        });
      });

      const logBtn = $("rbLogLossBtn");
      if (logBtn) {
        logBtn.addEventListener("click", () => {
          const val = safeNum($("rbLogLossInput") ? $("rbLogLossInput").value : 0, 0);
          if (val <= 0) return;
          appendToMainJournal({
            action: "Sortie",
            side: "NEUTRE",
            lossEur: val,
            riskEur: fmtFr(val, 2) + " €",
            reason: "Perte enregistrée dans le suivi Budget de risque (" + fmtFr(val, 2) + " €)."
          });
          if ($("rbLogLossInput")) $("rbLogLossInput").value = "";
          renderRiskBudget();
        });
      }

      const resetBtn = $("rbResetDemoBtn");
      if (resetBtn) {
        resetBtn.addEventListener("click", () => {
          const cfg = loadBudgetConfig();
          cfg.manualLosses = [];
          saveBudgetConfig(cfg);
        });
      }

      renderRiskBudget();
    }

    // -----------------------------------------------------------------------
    // UI F : SÉLECTEUR DE CLASSES D'ACTIFS (CRYPTO / FOREX / INDICES / MAT. 1ères)
    // -----------------------------------------------------------------------
    async function loadNonCryptoAsset(clsKey, assetDef) {
      uiState.assetClass = clsKey;
      uiState.activeNonCryptoAsset = assetDef;
      uiState.nonCryptoDemo = clsKey !== "forex";
      publishActiveSource();

      const srcBar = $("v130AssetSourceBar");
      const br = getBridge();
      const cs = br ? br.getCandleSeries() : null;
      const chart = br ? br.getChart() : null;

      // A-3 : suspendre immédiatement le flux OKX (WS + REST + overlays BTC) avant chargement
      if (br && typeof br.suspendOkxFeed === "function") {
        br.suspendOkxFeed(ACTIVE_SOURCE_LABELS[clsKey === "forex" ? "forex" : "demo"]);
      }

      let candles = null;
      let isDemoFallback = false;
      let exactSource = ASSET_CLASSES[clsKey].source;

      if (clsKey === "forex" && assetDef.base && assetDef.quote) {
        try {
          const end = new Date();
          const start = new Date(end.getTime() - 120 * 86400 * 1000);
          const sStr = start.toISOString().slice(0, 10);
          const eStr = end.toISOString().slice(0, 10);
          const url = "https://api.frankfurter.dev/v1/" + sStr + ".." + eStr + "?from=" + assetDef.base + "&to=" + assetDef.quote;
          const resp = await fetch(url);
          if (resp.ok) {
            const json = await resp.json();
            if (json && json.rates) {
              const dates = Object.keys(json.rates).sort();
              const built = [];
              let prev = null;
              dates.forEach((dt) => {
                const v = Number(json.rates[dt][assetDef.quote]);
                if (!Number.isFinite(v)) return;
                const open = prev !== null ? prev : v;
                const high = Math.max(open, v);
                const low = Math.min(open, v);
                built.push({
                  time: Math.floor(new Date(dt + "T00:00:00Z").getTime() / 1000),
                  open: Number(open.toFixed(5)),
                  high: Number(high.toFixed(5)),
                  low: Number(low.toFixed(5)),
                  close: Number(v.toFixed(5))
                });
                prev = v;
              });
              if (built.length >= 10) {
                candles = built;
                exactSource = "Frankfurter / BCE — Clôtures journalières BCE (sans intraday), flux public gratuit";
              }
            }
          }
        } catch (_) {}
      }

      if (!candles) {
        candles = generateDemoAssetCandles(assetDef, 120);
        isDemoFallback = true;
        exactSource = "Données pédagogiques (hors flux OKX) — flux public tiers indisponible en direct";
      }

      // Guard against race if user switched back to crypto while fetch was pending
      if (uiState.assetClass !== clsKey || uiState.activeNonCryptoAsset !== assetDef) return;

      uiState.activeNonCryptoCandles = candles;
      uiState.nonCryptoDemo = isDemoFallback;

      if (br && typeof br.setWsBadge === "function") {
        br.setWsBadge("", ACTIVE_SOURCE_LABELS[isDemoFallback ? "demo" : "forex"]);
      }

      if (br && typeof br.renderCandlesFull === "function" && candles.length) {
        br.renderCandlesFull(candles, true, { clearCryptoLines: true });
      } else if (cs && candles.length) {
        cs.setData(candles);
        if (chart) chart.timeScale().fitContent();
      }

      const last = candles[candles.length - 1];
      const prev = candles[candles.length - 2] || last;
      const chgPct = prev.close ? ((last.close - prev.close) / prev.close) * 100 : 0;

      if ($("livePrice")) $("livePrice").textContent = fmtPx(last.close) + (assetDef.unit ? (" " + assetDef.unit) : "");
      if ($("liveChg")) {
        $("liveChg").textContent = (chgPct >= 0 ? "+" : "") + fmtFr(chgPct, 2) + " %";
        $("liveChg").className = "ticker-chg " + (chgPct >= 0 ? "up" : "down");
      }

      if (srcBar) {
        srcBar.classList.remove("hidden");
        srcBar.innerHTML = '<strong>' + escHtml(ASSET_CLASSES[clsKey].label + " · " + assetDef.name) + '</strong>'
          + ' <span class="' + (isDemoFallback ? 'v130-demo-badge' : 'v130-live-badge') + '">' + escHtml(ACTIVE_SOURCE_LABELS[isDemoFallback ? "demo" : "forex"]) + '</span>'
          + ' <span class="v130-src-text">' + (isDemoFallback ? '' : 'Sans intraday · ') + 'Lecture seule, 0 signal.</span>';
      }
      publishActiveSource();

      // Also update risk simulator entry/stop reference
      if ($("rsEntryNum") && last.close > 0) {
        $("rsEntryNum").value = String(Number(last.close.toFixed(last.close >= 100 ? 1 : 4)));
        $("rsStopNum").value = String(Number((last.close * 0.98).toFixed(last.close >= 100 ? 1 : 4)));
        if ($("rsTargetNum")) $("rsTargetNum").value = String(Number((last.close * 1.04).toFixed(last.close >= 100 ? 1 : 4)));
        if (window.__PRISM_V120__ && typeof window.__PRISM_V120__.recalcRiskSimulator === "function") {
          window.__PRISM_V120__.recalcRiskSimulator();
        }
      }
    }

    function initAssetClassSelector() {
      const clsBtns = document.querySelectorAll("[data-asset-class]");
      const nonCryptoPills = $("nonCryptoAssetPills");
      const cryptoPills = $("assetPills");
      const customForm = $("customAssetForm");
      const srcBar = $("v130AssetSourceBar");

      clsBtns.forEach((btn) => {
        btn.addEventListener("click", () => {
          const clsKey = btn.dataset.assetClass || "crypto";
          clsBtns.forEach((b) => b.classList.toggle("active", b === btn));
          uiState.assetClass = clsKey;

          if (clsKey === "crypto") {
            uiState.activeNonCryptoAsset = null;
            uiState.activeNonCryptoCandles = null;
            uiState.nonCryptoDemo = false;
            publishActiveSource();
            const br = getBridge();
            if (br && typeof br.resumeOkxFeed === "function") br.resumeOkxFeed();
            if (cryptoPills) cryptoPills.classList.remove("hidden");
            if (customForm) customForm.classList.remove("hidden");
            if (nonCryptoPills) nonCryptoPills.classList.add("hidden");
            if (srcBar) {
              srcBar.classList.remove("hidden");
              srcBar.innerHTML = '<strong>Crypto</strong> <span class="v130-live-badge">' + escHtml(typeof window.__PRISM_OKX_SOURCE_LABEL__ === "function" ? window.__PRISM_OKX_SOURCE_LABEL__() : "Source : OKX · temps réel") + '</span> <span class="v130-live-badge">Lecture seule</span> <span class="v130-src-text">' + escHtml(OKX_NON_AFFILIATION) + '</span>';
            }
            const activeCrypto = document.querySelector("#assetPills .pill.active") || document.querySelector("#assetPills .pill");
            if (activeCrypto) activeCrypto.click();
          } else {
            if (cryptoPills) cryptoPills.classList.add("hidden");
            if (customForm) customForm.classList.add("hidden");
            if (nonCryptoPills) {
              nonCryptoPills.classList.remove("hidden");
              const assets = ASSET_CLASSES[clsKey].assets;
              nonCryptoPills.innerHTML = assets.map((a, idx) =>
                '<button type="button" class="pill ' + (idx === 0 ? "active" : "") + '" data-nc-id="' + escHtml(a.id) + '">' + escHtml(a.label) + '</button>'
              ).join("");
              nonCryptoPills.querySelectorAll("[data-nc-id]").forEach((pBtn, idx) => {
                pBtn.addEventListener("click", () => {
                  nonCryptoPills.querySelectorAll("[data-nc-id]").forEach((x) => x.classList.toggle("active", x === pBtn));
                  loadNonCryptoAsset(clsKey, assets[idx]);
                });
              });
              loadNonCryptoAsset(clsKey, assets[0]);
            }
          }
        });
      });
    }

    // -----------------------------------------------------------------------
    // UI G : MODE « ENTRAÎNEMENT À FROID » (ENRICHISSEMENT REPLAY, 0 BACKTEST)
    // -----------------------------------------------------------------------
    function stopColdPlay() {
      if (uiState.cold.timer) {
        clearInterval(uiState.cold.timer);
        uiState.cold.timer = null;
      }
      const playBtn = $("coldPlayBtn");
      if (playBtn) playBtn.textContent = "▶ Play";
    }

    function getSourceCandlesForCold() {
      if (uiState.assetClass !== "crypto" && uiState.activeNonCryptoAsset && Array.isArray(uiState.activeNonCryptoCandles) && uiState.activeNonCryptoCandles.length >= 20) {
        const clsLabel = (ASSET_CLASSES[uiState.assetClass] && ASSET_CLASSES[uiState.assetClass].label) || uiState.assetClass;
        return {
          candles: uiState.activeNonCryptoCandles.map((c) => ({
            time: c.time,
            open: Number(c.open),
            high: Number(c.high),
            low: Number(c.low),
            close: Number(c.close)
          })),
          assetLabel: clsLabel + " · " + uiState.activeNonCryptoAsset.name,
          assetUnit: uiState.activeNonCryptoAsset.unit || ""
        };
      }
      const br = getBridge();
      const st = br ? br.getState() : null;
      if (st && Array.isArray(st.candles) && st.candles.length >= 20) {
        const shortInst = st.instId ? st.instId.split("-")[0] : "BTC";
        return {
          candles: st.candles.map((c) => ({
            time: c.time,
            open: Number(c.open),
            high: Number(c.high),
            low: Number(c.low),
            close: Number(c.close)
          })),
          assetLabel: "Crypto · " + shortInst + " (OKX)",
          assetUnit: "$"
        };
      }
      return {
        candles: generateDemoAssetCandles({ id: "COLD-BTC", seedPx: 45300, vol: 0.012 }, 120),
        assetLabel: "Crypto · BTC (démo)",
        assetUnit: "$"
      };
    }

    function renderColdChartSlice(fitChart) {
      const br = getBridge();
      const cs = br ? br.getCandleSeries() : null;
      const all = uiState.cold.allCandles;
      if (!all.length) return;
      const idx = clamp(uiState.cold.cursorIdx, 15, all.length);
      uiState.cold.cursorIdx = idx;
      const visible = all.slice(0, idx);
      const hiddenCount = all.length - idx;

      // m1 : recalculer/tronquer EMA, BB, S/R et RSI strictement sur les bougies révélées (zéro fuite future)
      if (br && typeof br.renderCandlesFull === "function") {
        br.renderCandlesFull(visible, fitChart !== false, { clearCryptoLines: true });
      } else if (cs) {
        cs.setData(visible);
      }

      const cur = visible[visible.length - 1];
      const unitSuffix = uiState.cold.assetUnit ? (" " + uiState.cold.assetUnit) : "";
      if ($("livePrice")) $("livePrice").textContent = fmtPx(cur.close) + unitSuffix;
      if ($("coldStatusInfo")) {
        $("coldStatusInfo").textContent = uiState.cold.assetLabel + " · Bougie " + idx + " / " + all.length + " · " + hiddenCount + " future(s) masquée(s) · Clôture : " + fmtPx(cur.close) + unitSuffix;
      }

      if (uiState.cold.scenario && idx > uiState.cold.scenario.startIdx) {
        const revealed = all.slice(uiState.cold.scenario.startIdx, idx);
        const ev = evaluateColdTrainingScenario(uiState.cold.scenario, revealed);
        const resEl = $("coldRevealResult");
        if (resEl && ev.valid) {
          resEl.classList.remove("hidden");
          resEl.innerHTML = '<strong>Constat à froid (' + ev.candlesEvaluated + ' bougie(s) révélée(s)) :</strong> '
            + (ev.invalidationTouched
              ? '<span class="cold-tag-warn">Seuil d\'invalidation touché à la bougie +' + (ev.touchedAtIndex + 1) + '</span>'
              : '<span class="cold-tag-ok">Seuil d\'invalidation non touché</span>')
            + ' · Excursions : +' + fmtFr(ev.maxFavorablePct, 2) + ' % / −' + fmtFr(ev.maxAdversePct, 2) + ' % (observation pédagogique seule).';
        }
      }
    }

    function enterColdTraining() {
      stopColdPlay();
      const br = getBridge();
      const src = getSourceCandlesForCold();
      uiState.cold.active = true;
      uiState.cold.demoData = src.assetLabel === "Crypto · BTC (démo)";
      uiState.cold.allCandles = src.candles;
      uiState.cold.assetLabel = src.assetLabel;
      uiState.cold.assetUnit = src.assetUnit;
      uiState.cold.cursorIdx = Math.max(20, Math.floor(uiState.cold.allCandles.length * 0.6));
      uiState.cold.scenario = null;

      if (br && typeof br.setColdTraining === "function") {
        br.setColdTraining(true, "Entraînement à froid · " + src.assetLabel);
      }
      publishActiveSource();

      const srcBar = $("v130AssetSourceBar");
      if (srcBar) {
        srcBar.classList.remove("hidden");
        srcBar.innerHTML = '<strong>Entraînement à froid · ' + escHtml(src.assetLabel) + '</strong>'
          + ' <span class="v130-demo-badge">Bougies &amp; indicateurs tronqués au présent</span>'
          + ' <span class="v130-src-text">Zéro donnée future, 0 backtest, 0 argent réel.</span>';
      }

      const panel = $("coldTrainPanel");
      if (panel) panel.classList.remove("hidden");
      const btn = $("coldTrainToggleBtn");
      if (btn) btn.classList.add("active");
      if ($("coldRevealResult")) $("coldRevealResult").classList.add("hidden");

      const cur = uiState.cold.allCandles[uiState.cold.cursorIdx - 1];
      if (cur && $("coldInvInput")) {
        $("coldInvInput").value = String(Number((cur.close * 0.985).toFixed(cur.close >= 100 ? 1 : 4)));
      }
      renderColdChartSlice(true);
    }

    function exitColdTraining() {
      stopColdPlay();
      uiState.cold.active = false;
      const panel = $("coldTrainPanel");
      if (panel) panel.classList.add("hidden");
      const btn = $("coldTrainToggleBtn");
      if (btn) btn.classList.remove("active");
      const br = getBridge();
      if (br && typeof br.setColdTraining === "function") {
        br.setColdTraining(false);
      }
      if (br && typeof br.renderCandlesFull === "function" && uiState.cold.allCandles.length) {
        br.renderCandlesFull(uiState.cold.allCandles, true, { clearCryptoLines: uiState.assetClass !== "crypto" });
      }
      if (uiState.assetClass !== "crypto" && uiState.activeNonCryptoAsset) {
        loadNonCryptoAsset(uiState.assetClass, uiState.activeNonCryptoAsset);
      }
      publishActiveSource();
    }

    function initColdTraining() {
      const tgl = $("coldTrainToggleBtn");
      if (tgl) {
        tgl.addEventListener("click", () => {
          if (uiState.cold.active) exitColdTraining();
          else enterColdTraining();
        });
      }
      if ($("coldExitBtn")) $("coldExitBtn").addEventListener("click", exitColdTraining);
      if ($("coldStep1Btn")) {
        $("coldStep1Btn").addEventListener("click", () => {
          uiState.cold.cursorIdx = Math.min(uiState.cold.allCandles.length, uiState.cold.cursorIdx + 1);
          renderColdChartSlice();
        });
      }
      if ($("coldStep5Btn")) {
        $("coldStep5Btn").addEventListener("click", () => {
          uiState.cold.cursorIdx = Math.min(uiState.cold.allCandles.length, uiState.cold.cursorIdx + 5);
          renderColdChartSlice();
        });
      }
      if ($("coldRevealAllBtn")) {
        $("coldRevealAllBtn").addEventListener("click", () => {
          stopColdPlay();
          uiState.cold.cursorIdx = uiState.cold.allCandles.length;
          renderColdChartSlice();
        });
      }
      if ($("coldResetBtn")) {
        $("coldResetBtn").addEventListener("click", enterColdTraining);
      }
      if ($("coldPlayBtn")) {
        $("coldPlayBtn").addEventListener("click", () => {
          if (uiState.cold.timer) {
            stopColdPlay();
          } else {
            $("coldPlayBtn").textContent = "⏸ Pause";
            uiState.cold.timer = setInterval(() => {
              if (uiState.cold.cursorIdx >= uiState.cold.allCandles.length) {
                stopColdPlay();
                return;
              }
              uiState.cold.cursorIdx += 1;
              renderColdChartSlice();
            }, 600);
          }
        });
      }
      if ($("coldLockScenarioBtn")) {
        $("coldLockScenarioBtn").addEventListener("click", () => {
          const cur = uiState.cold.allCandles[uiState.cold.cursorIdx - 1];
          if (!cur) return;
          const bias = ($("coldBiasSelect") && $("coldBiasSelect").value) || "HAUSSIER";
          const inv = safeNum($("coldInvInput") ? $("coldInvInput").value : 0, 0);
          const riskUsdc = Math.max(0, safeNum($("coldRiskInput") ? $("coldRiskInput").value : 30, 30));
          const stopDistPct = inv > 0 ? (Math.abs(cur.close - inv) / cur.close) * 100 : 0;
          uiState.cold.scenario = {
            startIdx: uiState.cold.cursorIdx,
            entryPrice: cur.close,
            invalidationPrice: inv,
            bias,
            riskUsdc,
            stopDistPct
          };
          if ($("coldScenarioSummary")) {
            $("coldScenarioSummary").textContent = "Scénario figé (0 ordre réel) : " + bias + " · Réf " + fmtPx(cur.close)
              + " · Inval " + fmtPx(inv) + " (" + fmtFr(stopDistPct, 2) + " %) · Risque simulé " + fmtFr(riskUsdc, 2) + " USDC. Avance maintenant les bougies.";
          }
        });
      }
      if ($("coldSaveJournalBtn")) {
        $("coldSaveJournalBtn").addEventListener("click", () => {
          const disc = ($("coldDisciplineSelect") && $("coldDisciplineSelect").value) || "Oui";
          const note = ($("coldDisciplineNote") && $("coldDisciplineNote").value.trim()) || "Exercice d'entraînement à froid terminé.";
          const sc = uiState.cold.scenario;
          const scTxt = sc ? (sc.bias + " · Réf " + fmtPx(sc.entryPrice) + " · Inval " + fmtPx(sc.invalidationPrice) + " · Risque simulé " + fmtFr(sc.riskUsdc, 2) + " USDC") : "Observation libre";
          appendToMainJournal({
            action: "Observation",
            side: "NEUTRE",
            riskEur: sc ? (fmtFr(sc.riskUsdc, 2) + " USDC (simulé)") : "0 €",
            reason: "Entraînement à froid — Discipline : " + disc + " | " + scTxt + " | Note : " + note
          });
          if ($("coldScenarioSummary")) {
            $("coldScenarioSummary").textContent = "✓ Auto-évaluation d'entraînement à froid enregistrée dans le Journal.";
          }
        });
      }
    }

    function bootV130() {
      renderWorldSessions();
      setInterval(renderWorldSessions, 1000);
      initMorningChecklist();
      initJournalMirror();
      initEconomicCalendar();
      initRiskBudget();
      initAssetClassSelector();
      initColdTraining();
      setInterval(renderEconomicCalendar, 60000);
    }

    if (document.readyState === "loading") {
      document.addEventListener("DOMContentLoaded", bootV130);
    } else {
      bootV130();
    }
  }

  return {
    VERSION,
    OKX_NON_AFFILIATION,
    RISK_WARNING,
    EDUCATIONAL_NOTICE,
    ASSET_CLASSES,
    computeRiskSimulation,
    computePearsonCorrelation,
    computeWorldSessions,
    OFFICIAL_ECONOMIC_EVENTS,
    getDefaultEconomicEvents,
    filterEconomicEvents,
    hasHighImpactWithin24h,
    computeRiskBudgetStatus,
    evaluateColdTrainingScenario,
    generateDemoAssetCandles
  };
}));
