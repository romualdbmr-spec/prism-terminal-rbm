/**
 * PRISM Terminal v1.7 — Moteur d'indicateurs descriptifs, Heatmap Multi-UT de Compression,
 * Ratio de Kaufman, Repères de Range (7j/30j/90j), Architecture Bot (lecture seule) et Guide Facile.
 *
 * 100 % descriptif, 0 signal, 0 conseil en investissement, 0 exécution d'ordre.
 * Comprendre avant d'agir · 0 VIP • 0 lien affilié • 0 signal
 */
(function (root, factory) {
  if (typeof module === "object" && module.exports) {
    module.exports = factory();
  } else {
    root.PrismV170Core = factory();
  }
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  const VERSION = "1.7.0";
  const SIGNATURE = "Comprendre avant d'agir · 0 VIP • 0 lien affilié • 0 signal";
  const STRESS_TEST_DISCLAIMER = "Simulation hypothétique sur données passées/fictives — ne préjuge pas des performances futures.";
  const COST_RISK_LABEL = "Coût aller-retour estimé : 0,06 %/côté (0,12 % A/R) + glissement + funding";

  const MANDATORY_NOTICES = Object.freeze([
    "Le trading de crypto-actifs comporte un risque de perte pouvant aller jusqu’à la totalité du capital.",
    "Ce contenu est informatif et éducatif. Il ne constitue pas un conseil en investissement.",
    "PRISM Trading n’est ni affilié, ni sponsorisé, ni approuvé par OKX. OKX est cité uniquement comme source des données.",
    "0 VIP • 0 lien affilié • 0 signal",
  ]);

  const WATCHLIST = Object.freeze([
    { instId: "BTC-USDT-SWAP", symbol: "BTC", name: "Bitcoin" },
    { instId: "ETH-USDT-SWAP", symbol: "ETH", name: "Ethereum" },
    { instId: "SOL-USDT-SWAP", symbol: "SOL", name: "Solana" },
    { instId: "XRP-USDT-SWAP", symbol: "XRP", name: "XRP" },
    { instId: "ENA-USDT-SWAP", symbol: "ENA", name: "Ethena" },
    { instId: "AVAX-USDT-SWAP", symbol: "AVAX", name: "Avalanche" },
  ]);

  const TIMEFRAMES = Object.freeze(["15m", "1H", "4H", "1D"]);

  const STYLE_ORDER = Object.freeze(["dca", "spot", "swing", "intraday", "scalping"]);

  const TRADING_STYLES = Object.freeze({
    dca: {
      id: "dca",
      label: "DCA (Investissement régulier)",
      shortLabel: "DCA",
      horizons: "1J · 1S",
      focusNote: "Vue DCA : repères 30 j / 90 j, drawdown depuis le plus haut et frais spot (bruit perpétuel/funding/liquidation masqué).",
      costLabel: "Frais spot estimés : 0,06 %/côté (0,12 % A/R) + glissement (sans funding perpétuel)",
      highlightTfs: ["1D"],
      hidePerpNoise: true,
      defaultAtrTf: "4H",
      guideLines: [
        "1. Regardez le Repère de range 30 j / 90 j et le drawdown historique pour situer le prix actuel sans regarder le bruit 15m.",
        "2. Dans Garde-Fou & Positions, le bruit perpétuel (funding et liquidation) est masqué pour suivre calmement votre exposition et vos frais spot.",
        "3. Le Stress-Test (−20 % / −30 %) aide à mesurer l'impact d'une baisse prolongée sur le capital total engagé.",
      ],
    },
    spot: {
      id: "spot",
      label: "Spot / Long terme",
      shortLabel: "Spot",
      horizons: "1J · 1S",
      focusNote: "Vue Spot : repères 30 j / 90 j, drawdown, volatilité journalière et frais spot (bruit perpétuel masqué).",
      costLabel: "Frais spot estimés : 0,06 %/côté (0,12 % A/R) + glissement (sans funding perpétuel)",
      highlightTfs: ["4H", "1D"],
      hidePerpNoise: true,
      defaultAtrTf: "4H",
      guideLines: [
        "1. Regardez en priorité le Repère de range 30 j / 90 j et la colonne 1J de la Heatmap pour lire la volatilité journalière.",
        "2. Dans Garde-Fou & Positions, le bruit perpétuel (funding et liquidation) est masqué pour lire clairement votre exposition, votre drawdown et vos frais spot.",
        "3. Utilisez le Stress-Test (−20 % / −30 %) pour vérifier que votre portefeuille supporte une secousse sans pression émotionnelle.",
      ],
    },
    swing: {
      id: "swing",
      label: "Swing (4H–1J)",
      shortLabel: "Swing",
      horizons: "4H · 1J",
      focusNote: "Vue Swing : horizons 4H / 1J, Heatmap Multi-UT de compression, coût A/R + funding 7 j, Garde-Fou et Stress-Test.",
      costLabel: "Coût aller-retour estimé : 0,06 %/côté (0,12 % A/R) + glissement + funding 7 j",
      highlightTfs: ["4H", "1D"],
      hidePerpNoise: false,
      defaultAtrTf: "4H",
      guideLines: [
        "1. Observez les colonnes 4H et 1J de la Heatmap Multi-UT et l'ATR% 4H pour situer le régime de volatilité (Compression · Neutre · Expansion).",
        "2. Dans Garde-Fou & Positions, vérifiez le risque net (0,12 % A/R + funding 7 j), la limite PRISM ≤ 1× et la distance SL → Liquidation.",
        "3. Lancez le Stress-Test choc marché et le Mètre ATR 4H pour vérifier que vos stops restent hors du bruit normal.",
      ],
    },
    intraday: {
      id: "intraday",
      label: "Intraday (15m–1H)",
      shortLabel: "Intraday",
      horizons: "15m · 1H",
      focusNote: "Vue Intraday : Indice de volatilité et d’activité, ATR% 15m, Ratio de Kaufman croisé avec l'amplitude ATR%, profil horaire 24h Paris et coût A/R.",
      costLabel: "Coût aller-retour estimé : 0,06 %/côté (0,12 % A/R) + glissement (impact direct en intraday)",
      highlightTfs: ["15m", "1H"],
      hidePerpNoise: false,
      defaultAtrTf: "15m",
      guideLines: [
        "1. Vérifiez d'abord l'Indice de volatilité et d’activité · ATR, volume, dispersion, l'ATR% 15m et le Ratio de Kaufman (un score bas signale un marché haché).",
        "2. Gardez un œil sur le profil horaire 24h (heure de Paris : Londres 09h–17h30, New York 14h30–21h) et sur le coût aller-retour 0,12 % + glissement.",
        "3. Contrôlez dans Analyses que votre stop dépasse bien le bruit ATR 15m avant toute observation de séance.",
      ],
    },
    scalping: {
      id: "scalping",
      label: "Scalping (court terme)",
      shortLabel: "Scalping",
      horizons: "15m · Micro",
      focusNote: "Vue Scalping : micro-volatilité 15m, coût estimé A/R (spread + frais 0,12 % + glissement), Ratio de Kaufman et rappel factuel des frais cumulés.",
      costLabel: "Coût estimé A/R : spread + frais 0,12 % A/R + glissement (rappel factuel : 10 A/R ≈ 1,20 % hors spread/glissement)",
      highlightTfs: ["15m"],
      hidePerpNoise: false,
      defaultAtrTf: "15m",
      guideLines: [
        "1. Sur très court terme, comparez l'ATR% 15m au coût estimé d'un aller-retour (spread + 0,12 % de frais + glissement).",
        "2. Observez le Ratio de Kaufman : un marché haché (< 25 %) multiplie les faux mouvements et l'usure par les frais.",
        "3. Rappel factuel (0 incitation au surtrading) : 10 allers-retours représentent déjà ~1,20 % de frais bruts avant même le spread et le glissement.",
      ],
    },
  });


  const INDICATOR_EXPLAINERS = Object.freeze({
    pressure: {
      title: "Indice de volatilité et d’activité · ATR, volume, dispersion (/100)",
      short: "Thermomètre mêlant amplitude ATR% (15 min 35 %, 4 h 25 %), activité des volumes (volume relatif 25 %) et dispersion des prix (15 %). Distinct de l’« Indice de Pression PRISM · 4 piliers ».",
      not: "Pas un signal d'achat ou de vente : mesure uniquement l'intensité actuelle des mouvements.",
    },
    atr: {
      title: "ATR% (15 min & 4H)",
      short: "Amplitude moyenne d'une bougie en % du prix (historique sur 14 barres).",
      not: "Pas un signal d'achat ou de vente : l'ATR mesure la taille des mouvements, jamais leur direction.",
    },
    relVol: {
      title: "Volume relatif vs moyenne 20",
      short: "Compare le dernier volume clôturé à la moyenne historique sur 20 barres (×1,0 = habituel).",
      not: "Pas un signal d'achat ou de vente : un volume élevé existe autant en hausse qu'en baisse.",
    },
    regime: {
      title: "Régime de volatilité & Dispersion",
      short: "Décrit le climat actuel (Compression, Neutre, Expansion) et l'écart moyen sur 20 barres.",
      not: "Pas un signal d'achat ou de vente : sert à adapter sa vigilance au bruit ambiant.",
    },
    kaufman: {
      title: "Efficacité du mouvement (Kaufman)",
      short: "Ratio 0–100 % sur 20 barres distinguant un mouvement régulier d'un marché haché.",
      not: "Pas un signal d'achat ou de vente : indique seulement si le parcours récent est fluide ou erratique.",
    },
    rangePos: {
      title: "Repère de position dans le range",
      short: "Situe le prix actuel entre le plus bas (0 %) et le plus haut (100 %) sur 7 j, 30 j et 90 j.",
      not: "Pas un signal d'achat ou de vente : constat purement historique sur la fenêtre affichée.",
    },
    heatmap: {
      title: "Heatmap Multi-UT de Compression",
      short: "États strictement descriptifs (Compression · Neutre · Expansion) sur 4 horizons et 6 actifs.",
      not: "Pas un signal d'achat ou de vente : la compression ne prédit jamais le sens d'un mouvement futur.",
    },
  });

  const BOT_READONLY_SPEC = Object.freeze({
    name: "PRISM",
    readonlyBanner: "Lecture seule — aucun ordre, aucune action OKX",
    statusCode: "STOPPED",
    statusLabel: "Arrêté (0 position, 0 trade)",
    statusDetail: "Le module automatisé est arrêté. Ce terminal n'envoie aucun ordre, ne détient aucune clé privée et ne gère aucun fonds.",
    locks: Object.freeze([
      {
        id: "leverage",
        title: "Levier max ≤ 1×",
        value: "1× max",
        detail: "Alerte rouge explicite dès qu'une position dépasse 1× : « Levier > 1× (limite PRISM) ».",
      },
      {
        id: "risk-trade",
        title: "Risque max / trade",
        value: "1 % max",
        detail: "Chaque position doit comporter un stop borné intégrant les frais 0,12 % A/R + glissement + funding.",
      },
      {
        id: "risk-cumul",
        title: "Risque cumulé max",
        value: "3 % max",
        detail: "Le cumul des risques ouverts est plafonné pour contenir l'exposition globale en cas de choc.",
      },
      {
        id: "independent-check",
        title: "Contrôle indépendant du risque",
        value: "Séparé",
        detail: "Stop manquant, stop du mauvais côté et distance liquidation sont vérifiés indépendamment de toute lecture marché.",
      },
    ]),
    pipeline: Object.freeze([
      {
        step: "1",
        title: "Données publiques OKX",
        detail: "Lecture seule des bougies OHLCV (15m, 1H, 4H, 1J), sans aucune clé privée.",
      },
      {
        step: "2",
        title: "Calcul local PRISM",
        detail: "Calcul dans votre navigateur : Pression, ATR%, Kaufman, Range, Heatmap Multi-UT.",
      },
      {
        step: "3",
        title: "Contrôle Garde-Fou",
        detail: "Vérification des 4 verrous PRISM, coût 0,12 % A/R + glissement + funding, Stress-Test.",
      },
      {
        step: "4",
        title: "Décision humaine uniquement",
        detail: "Aucun bouton d'armement ni d'exécution : vous restez seul maître de vos choix.",
      },
    ]),
  });

  const GUIDE_STEPS = Object.freeze([
    {
      num: 1,
      title: "Lire les indicateurs PRISM en 5 secondes",
      duration: "45 sec",
      summary: "Observez l'Indice de volatilité et d’activité, l'ATR%, le Ratio de Kaufman, le Range 7j/30j/90j et la Heatmap Multi-UT (Compression · Neutre · Expansion).",
      targetTab: "overview",
      cta: "Ouvrir Vue d'ensemble",
    },
    {
      num: 2,
      title: "Encadrer le risque dans Garde-Fou & Positions",
      duration: "1 min",
      summary: "Cliquez sur « Charger l'exemple fictif (Lucas) » en 1 clic pour visualiser l'alerte levier > 1×, les frais 0,12 % A/R + funding et la synchro cloud.",
      targetTab: "guard",
      cta: "Ouvrir Garde-Fou",
    },
    {
      num: 3,
      title: "Simuler un choc marché avant qu'il n'arrive",
      duration: "45 sec",
      summary: "Testez un choc de −30 % à +20 %, vérifiez si votre stop est hors du bruit ATR (15m/4H) et lisez le Score de Robustesse sur 100.",
      targetTab: "analyses",
      cta: "Ouvrir Analyses & Stress-Test",
    },
    {
      num: 4,
      title: "Vérifier les 4 verrous du Bot (lecture seule)",
      duration: "30 sec",
      summary: "Consultez le statut transparent « Arrêté (0 position, 0 trade) » et les 4 verrous PRISM : levier ≤ 1×, 1 % / trade, 3 % cumulé, contrôle indépendant.",
      targetTab: "bot",
      cta: "Ouvrir Bot (lecture seule)",
    },
  ]);

  const LEXICON_ITEMS = Object.freeze([
    {
      term: "Indice de volatilité et d’activité · ATR, volume, dispersion",
      simple: "Le thermomètre de volatilité et d’activité du marché (0 à 100), distinct de l’Indice de Pression PRISM · 4 piliers.",
      analogy: "Comme un bulletin météo avant de sortir : il indique la force du vent, jamais quelle direction prendre.",
    },
    {
      term: "ATR% (Amplitude moyenne)",
      simple: "La taille moyenne d'une bougie en % du prix.",
      analogy: "La hauteur habituelle des vagues : un stop trop proche risque d'être touché par le simple clapot normal.",
    },
    {
      term: "Ratio de Kaufman (Efficacité)",
      simple: "Mesure si le prix avance en ligne droite (proche de 100 %) ou en zigzag haché (proche de 0 %).",
      analogy: "Un trajet sur autoroute fluide (80 %) contre un trajet en ville plein d'allers-retours (15 %).",
    },
    {
      term: "Compression · Neutre · Expansion",
      simple: "Les 3 états descriptifs de la volatilité dans la Heatmap Multi-UT.",
      analogy: "Compression = resserrement des amplitudes ; Neutre = rythme habituel ; Expansion = amplitudes élargies.",
    },
    {
      term: "Liquidation & Levier",
      simple: "Le prix où la plateforme ferme une position à levier ; plus le levier monte, plus ce seuil est proche.",
      analogy: "À 1×, vous roulez à vitesse normale. Au-dessus de 1×, chaque secousse est multipliée — d'où la limite PRISM ≤ 1×.",
    },
    {
      term: "Coût A/R (0,12 %) + glissement + funding",
      simple: "Les frais d'ouverture/clôture (0,06 %/côté), l'écart d'exécution et le financement périodique des perpétuels.",
      analogy: "Le péage et le carburant d'un trajet : les compter à l'avance évite les mauvaises surprises sur le risque net.",
    },
  ]);

  function toNum(v) {
    if (v === null || v === undefined || v === "") return null;
    const n = Number(v);
    return Number.isFinite(n) ? n : null;
  }

  function clamp(v, min, max) {
    return Math.max(min, Math.min(max, v));
  }

  function parseOkxCandles(rows) {
    if (!Array.isArray(rows) || rows.length === 0) return [];
    const parsed = [];
    for (const r of rows) {
      if (!Array.isArray(r) || r.length < 6) continue;
      if (r[8] !== undefined && String(r[8]) !== "1") continue;
      const t = toNum(r[0]);
      const o = toNum(r[1]);
      const h = toNum(r[2]);
      const l = toNum(r[3]);
      const c = toNum(r[4]);
      const v = toNum(r[5]);
      if (t === null || o === null || h === null || l === null || c === null || c <= 0) continue;
      parsed.push({ t, o, h, l, c, v: v !== null && v >= 0 ? v : 0 });
    }
    parsed.sort((a, b) => a.t - b.t);
    return parsed;
  }

  function computeAtrPct(candles, period) {
    const p = Math.max(2, Number(period) || 14);
    if (!Array.isArray(candles) || candles.length < p + 1) {
      return { atr: null, atrPct: null, lastClose: null, lookbackBars: p };
    }
    const start = candles.length - p;
    let sumTr = 0;
    for (let i = start; i < candles.length; i++) {
      const cur = candles[i];
      const prev = candles[i - 1];
      const tr = Math.max(
        cur.h - cur.l,
        Math.abs(cur.h - prev.c),
        Math.abs(cur.l - prev.c)
      );
      sumTr += tr;
    }
    const atr = sumTr / p;
    const lastClose = candles[candles.length - 1].c;
    const atrPct = lastClose > 0 ? (atr / lastClose) * 100 : null;
    return { atr, atrPct, lastClose, lookbackBars: p };
  }

  function computeRelativeVolume(candles, period) {
    const p = Math.max(2, Number(period) || 20);
    if (!Array.isArray(candles) || candles.length < p + 1) {
      return { ratio: null, lastVol: null, avgVol: null, label: "Indisponible", lookbackBars: p };
    }
    const lastVol = candles[candles.length - 1].v;
    const slice = candles.slice(candles.length - 1 - p, candles.length - 1);
    const sum = slice.reduce((acc, c) => acc + (c.v || 0), 0);
    const avgVol = sum / slice.length;
    if (avgVol <= 0) {
      return { ratio: null, lastVol, avgVol: 0, label: "Indisponible", lookbackBars: p };
    }
    const ratio = lastVol / avgVol;
    let label = "Neutre";
    if (ratio < 0.7) label = "Faible";
    else if (ratio >= 1.8) label = "Élevé";
    else if (ratio >= 1.25) label = "Soutenu";
    return { ratio, lastVol, avgVol, label, lookbackBars: p };
  }

  function computeDispersion(candles, period) {
    const p = Math.max(5, Number(period) || 20);
    if (!Array.isArray(candles) || candles.length < p) {
      return { stdPct: null, rangePct: null, label: "Indisponible", lookbackBars: p };
    }
    const slice = candles.slice(candles.length - p);
    const mean = slice.reduce((s, c) => s + c.c, 0) / p;
    if (mean <= 0) return { stdPct: null, rangePct: null, label: "Indisponible", lookbackBars: p };
    const variance = slice.reduce((s, c) => s + Math.pow(c.c - mean, 2), 0) / p;
    const stdPct = (Math.sqrt(variance) / mean) * 100;
    let hi = -Infinity;
    let lo = Infinity;
    for (const c of slice) {
      if (c.h > hi) hi = c.h;
      if (c.l < lo) lo = c.l;
    }
    const rangePct = ((hi - lo) / mean) * 100;
    let label = "Modérée";
    if (stdPct < 0.6) label = "Resserrement";
    else if (stdPct >= 2.2) label = "Large";
    return { stdPct, rangePct, label, lookbackBars: p };
  }


  /**
   * Lecture 2D du Ratio de Kaufman × amplitude ATR% (4 cases descriptives, 0 signal).
   * Le Kaufman mesure l'efficacité du trajet, pas son amplitude : on le croise donc avec l'ATR%.
   */
  function classifyKaufmanAmplitude(kaufmanPct, atrPct, amplitudeThreshold) {
    const k = toNum(kaufmanPct);
    const a = toNum(atrPct);
    const thr = toNum(amplitudeThreshold) === null ? 0.6 : Number(amplitudeThreshold);
    if (k === null || a === null) return { label: "Indisponible", direct: null, ample: null, threshold: thr };
    const direct = k >= 50;
    const ample = a >= thr;
    let label;
    if (direct && !ample) label = "Progression régulière et limitée";
    else if (direct && ample) label = "Mouvement ample et direct";
    else if (!direct && !ample) label = "Oscillations limitées";
    else label = "Agitation importante";
    return { label, direct, ample, threshold: thr };
  }

  /**
   * Efficacité du mouvement — Ratio de Kaufman (0–100 %) sur N barres (défaut 20).
   * Formule : |Clôture_t − Clôture_{t-N}| / Σ|Clôture_i − Clôture_{i-1}|
   * Distingue un mouvement régulier d'un marché haché. 100 % descriptif, 0 signal.
   */
  function computeKaufmanEfficiency(candles, period) {
    const p = Math.max(2, Number(period) || 20);
    if (!Array.isArray(candles) || candles.length < p + 1) {
      return { pct: null, label: "Indisponible", tone: "neutral", lookbackBars: p };
    }
    const startIdx = candles.length - 1 - p;
    const netChange = Math.abs(candles[candles.length - 1].c - candles[startIdx].c);
    let pathSum = 0;
    for (let i = startIdx + 1; i < candles.length; i++) {
      pathSum += Math.abs(candles[i].c - candles[i - 1].c);
    }
    const pct = pathSum > 0 ? Math.round(clamp((netChange / pathSum) * 100, 0, 100)) : 0;
    let label = "Intermédiaire";
    let tone = "info";
    if (pct < 25) {
      label = "Marché haché";
      tone = "warn";
    } else if (pct >= 55) {
      label = "Mouvement régulier";
      tone = "ok";
    }
    return { pct, label, tone, lookbackBars: p };
  }

  /**
   * Repère de position dans le range historique sur 7 j / 30 j / 90 j (mini-jauges 0–100 %).
   * Constat purement historique sur N barres (0 % = bas de la fenêtre, 100 % = haut).
   */
  function computeRangePositions(dailyCandles) {
    const windows = [
      { key: "7j", days: 7, label: "7 jours" },
      { key: "30j", days: 30, label: "30 jours" },
      { key: "90j", days: 90, label: "90 jours" },
    ];
    const list = Array.isArray(dailyCandles) ? dailyCandles : [];
    const lastClose = list.length ? list[list.length - 1].c : null;
    return windows.map((w) => {
      if (lastClose === null || list.length < 2) {
        return { key: w.key, label: w.label, pct: null, low: null, high: null, barsUsed: 0 };
      }
      const slice = list.slice(-Math.min(w.days, list.length));
      let hi = -Infinity;
      let lo = Infinity;
      for (const c of slice) {
        if (c.h > hi) hi = c.h;
        if (c.l < lo) lo = c.l;
      }
      const span = hi - lo;
      const pct = span > 0 ? Math.round(clamp(((lastClose - lo) / span) * 100, 0, 100)) : 50;
      return {
        key: w.key,
        label: w.label,
        pct,
        low: lo,
        high: hi,
        barsUsed: slice.length,
      };
    });
  }

  /**
   * Score de Compression de Volatilité (0–100, historique sur N barres).
   * États strictement nommés : « Compression », « Neutre », « Expansion » (0 flèche, 0 prédiction).
   */
  function computeCompressionScore(candles) {
    if (!Array.isArray(candles) || candles.length < 25) {
      return { score: null, state: "Neutre", level: "unknown", atrPct: null, lookbackBars: 0 };
    }
    const lookbackBars = Math.min(30, candles.length);
    const shortAtr = computeAtrPct(candles, 7);
    const longAtr = computeAtrPct(candles, 21);
    const dispShort = computeDispersion(candles, 10);
    const dispLong = computeDispersion(candles, lookbackBars);

    if (shortAtr.atrPct === null || longAtr.atrPct === null || longAtr.atrPct <= 0) {
      return { score: null, state: "Neutre", level: "unknown", atrPct: shortAtr.atrPct, lookbackBars };
    }

    const atrRatio = shortAtr.atrPct / longAtr.atrPct;
    const atrComp = clamp((1.35 - atrRatio) / 0.85, 0, 1);

    const bbShort = dispShort.stdPct !== null ? dispShort.stdPct * 4 : null;
    const bbLong = dispLong.stdPct !== null && dispLong.stdPct > 0 ? dispLong.stdPct * 4 : null;
    let bbComp = 0.5;
    if (bbShort !== null && bbLong !== null && bbLong > 0) {
      bbComp = clamp((1.35 - (bbShort / bbLong)) / 0.85, 0, 1);
    }

    const slice14 = candles.slice(candles.length - 14);
    let sumTr = 0;
    let hi = -Infinity;
    let lo = Infinity;
    for (let i = 0; i < slice14.length; i++) {
      const cur = slice14[i];
      const prevC = i > 0 ? slice14[i - 1].c : cur.o;
      sumTr += Math.max(cur.h - cur.l, Math.abs(cur.h - prevC), Math.abs(cur.l - prevC));
      if (cur.h > hi) hi = cur.h;
      if (cur.l < lo) lo = cur.l;
    }
    const span = hi - lo;
    let chopComp = 0.5;
    if (span > 0 && sumTr > 0) {
      const chop = (100 * Math.log10(sumTr / span)) / Math.log10(14);
      chopComp = clamp((chop - 32) / 36, 0, 1);
    }

    const score = Math.round(clamp((atrComp * 0.45 + bbComp * 0.30 + chopComp * 0.25) * 100, 0, 100));

    let state = "Neutre";
    let level = "neutral";
    if (score >= 60) {
      state = "Compression";
      level = "compression";
    } else if (score <= 36) {
      state = "Expansion";
      level = "expansion";
    }

    return {
      score,
      state,
      level,
      atrPct: shortAtr.atrPct,
      lookbackBars,
    };
  }

  /**
   * Régime de volatilité descriptif : Compression / Neutre / Expansion.
   */
  function computeVolatilityRegime(atrPct15m, atrPct4h, relVolRatio, compressionScore) {
    if (atrPct15m === null && atrPct4h === null && compressionScore === null) {
      return {
        code: "neutral",
        label: "Neutre",
        tone: "neutral",
        description: "En attente des données publiques OKX.",
      };
    }
    const a15 = atrPct15m !== null ? atrPct15m : 0.4;
    const a4h = atrPct4h !== null ? atrPct4h : 1.5;
    const rv = relVolRatio !== null ? relVolRatio : 1.0;
    const comp = compressionScore !== null ? compressionScore : 50;

    if (a15 >= 1.0 || a4h >= 3.0 || rv >= 1.8 || comp <= 36) {
      return {
        code: "expansion",
        label: "Expansion",
        tone: "danger",
        description: "Amplitudes élargies ou volumes nettement au-dessus de la moyenne 20 barres.",
      };
    }
    if (comp >= 60 && a15 < 0.75) {
      return {
        code: "compression",
        label: "Compression",
        tone: "warn",
        description: "Amplitudes resserrées par rapport à l'historique sur 30 barres.",
      };
    }
    return {
      code: "neutral",
      label: "Neutre",
      tone: "info",
      description: "Volatilité et volumes dans leurs repères habituels.",
    };
  }

  function computePressureIndex(params) {
    const p = params || {};
    const a15 = toNum(p.atrPct15m);
    const a4h = toNum(p.atrPct4h);
    const rv = toNum(p.relVolRatio);
    const disp = toNum(p.dispersionPct);

    if (a15 === null && a4h === null && rv === null && disp === null) {
      return { score: null, label: "Indisponible", tone: "neutral" };
    }

    const s15 = a15 !== null ? clamp((a15 / 1.4) * 100, 0, 100) : 45;
    const s4h = a4h !== null ? clamp((a4h / 3.8) * 100, 0, 100) : 45;
    const sRv = rv !== null ? clamp(((rv - 0.3) / 2.2) * 100, 0, 100) : 45;
    const sDisp = disp !== null ? clamp((disp / 2.6) * 100, 0, 100) : 45;

    const score = Math.round(clamp(s15 * 0.35 + s4h * 0.25 + sRv * 0.25 + sDisp * 0.15, 0, 100));

    let label = "Neutre";
    let tone = "info";
    if (score < 32) {
      label = "Calme";
      tone = "ok";
    } else if (score >= 72) {
      label = "Élevée";
      tone = "danger";
    } else if (score >= 55) {
      label = "Soutenue";
      tone = "warn";
    }
    return { score, label, tone };
  }

  function computeAssetIndicators(candlesByTf) {
    const map = candlesByTf || {};
    const c15 = Array.isArray(map["15m"]) ? map["15m"] : [];
    const c1h = Array.isArray(map["1H"]) ? map["1H"] : [];
    const c4h = Array.isArray(map["4H"]) ? map["4H"] : [];
    const c1d = Array.isArray(map["1D"]) ? map["1D"] : [];

    const atr15 = computeAtrPct(c15, 14);
    const atr4h = computeAtrPct(c4h, 14);
    const relVol15 = computeRelativeVolume(c15, 20);
    const disp15 = computeDispersion(c15, 20);
    const kaufman = computeKaufmanEfficiency(c15.length >= 21 ? c15 : c1h, 20);
    kaufman.reading2D = classifyKaufmanAmplitude(kaufman.pct, atr15.atrPct !== null ? atr15.atrPct : atr4h.atrPct);
    const rangePositions = computeRangePositions(c1d);
    const comp15 = computeCompressionScore(c15);
    const comp1h = computeCompressionScore(c1h);
    const comp4h = computeCompressionScore(c4h);
    const comp1d = computeCompressionScore(c1d);

    const lastCandle = c15.length ? c15[c15.length - 1] : (c4h.length ? c4h[c4h.length - 1] : null);
    const first24h = c1h.length >= 24 ? c1h[c1h.length - 24] : (c1d.length >= 2 ? c1d[c1d.length - 2] : null);
    const price = lastCandle ? lastCandle.c : null;
    const change24hPct = (price !== null && first24h && first24h.c > 0)
      ? ((price - first24h.c) / first24h.c) * 100
      : null;

    const pressure = computePressureIndex({
      atrPct15m: atr15.atrPct,
      atrPct4h: atr4h.atrPct,
      relVolRatio: relVol15.ratio,
      dispersionPct: disp15.stdPct,
    });

    const regime = computeVolatilityRegime(
      atr15.atrPct,
      atr4h.atrPct,
      relVol15.ratio,
      comp4h.score !== null ? comp4h.score : comp15.score
    );

    return {
      price,
      change24hPct,
      pressure,
      atr15m: atr15,
      atr4h,
      relVol: relVol15,
      dispersion: disp15,
      kaufman,
      rangePositions,
      regime,
      compressionByTf: {
        "15m": comp15,
        "1H": comp1h,
        "4H": comp4h,
        "1D": comp1d,
      },
    };
  }

  function buildMultiTfHeatmap(candlesByInstAndTf, watchlist) {
    const list = Array.isArray(watchlist) && watchlist.length ? watchlist : WATCHLIST;
    const rows = [];
    let compressedCells = 0;
    let expansionCells = 0;
    let totalCells = 0;

    for (const asset of list) {
      const tfMap = (candlesByInstAndTf && candlesByInstAndTf[asset.instId]) || {};
      const cells = {};
      let sumScore = 0;
      let countScore = 0;
      for (const tf of TIMEFRAMES) {
        const comp = computeCompressionScore(tfMap[tf] || []);
        cells[tf] = comp;
        if (comp.score !== null) {
          sumScore += comp.score;
          countScore++;
          totalCells++;
          if (comp.state === "Compression") compressedCells++;
          if (comp.state === "Expansion") expansionCells++;
        }
      }
      const avgCompression = countScore > 0 ? Math.round(sumScore / countScore) : null;
      const ind = computeAssetIndicators(tfMap);
      rows.push({
        instId: asset.instId,
        symbol: asset.symbol,
        name: asset.name,
        price: ind.price,
        change24hPct: ind.change24hPct,
        pressureScore: ind.pressure.score,
        regime: ind.regime,
        avgCompression,
        cells,
      });
    }

    return {
      timeframes: TIMEFRAMES.slice(),
      rows,
      compressedCells,
      expansionCells,
      totalCells,
    };
  }

  function getLucasDemoPositions() {
    const now = Date.now();
    return {
      "BTC-USDT-SWAP": {
        side: "LONG",
        entry: 47200,
        stop: 46100,
        tp: 49500,
        liq: 24000,
        margin: 1200,
        leverage: 1,
        note: "Exemple fictif Lucas — levier 1× conforme au cadre PRISM",
        updatedAt: now,
        isDemo: true,
      },
      "ETH-USDT-SWAP": {
        side: "LONG",
        entry: 2480,
        stop: 2410,
        tp: 2640,
        liq: 1260,
        margin: 900,
        leverage: 1,
        note: "Exemple fictif Lucas — stop encadré",
        updatedAt: now,
        isDemo: true,
      },
      "SOL-USDT-SWAP": {
        side: "LONG",
        entry: 132,
        stop: 126,
        tp: 146,
        liq: 71,
        margin: 500,
        leverage: 2,
        note: "Exemple fictif Lucas — levier 2× pour illustrer l'alerte limite PRISM",
        updatedAt: now,
        isDemo: true,
      },
    };
  }

  function getLucasDemoJournal() {
    const iso = new Date().toISOString();
    return [
      {
        id: "demo-lucas-1",
        date: iso,
        instId: "BTC-USDT-SWAP",
        side: "LONG",
        status: "ouvert",
        note: "Cas fictif Lucas : contrôle du risque cumulé et de la distance au bruit ATR 4H avant séance.",
        isDemo: true,
      },
      {
        id: "demo-lucas-2",
        date: iso,
        instId: "ETH-USDT-SWAP",
        side: "LONG",
        status: "ouvert",
        note: "Cas fictif Lucas : vérification du stop et du coût aller-retour 0,12 % + glissement + funding.",
        isDemo: true,
      },
      {
        id: "demo-lucas-3",
        date: iso,
        instId: "SOL-USDT-SWAP",
        side: "LONG",
        status: "cloture",
        note: "Cas fictif Lucas (clôturé) : retour d'expérience sur l'impact du levier 2× en stress-test −10 %.",
        isDemo: true,
      },
    ];
  }

  function getFallbackMarketSnapshot() {
    const mkRanges = (p7, p30, p90) => [
      { key: "7j", label: "7 jours", pct: p7, low: null, high: null, barsUsed: 7 },
      { key: "30j", label: "30 jours", pct: p30, low: null, high: null, barsUsed: 30 },
      { key: "90j", label: "90 jours", pct: p90, low: null, high: null, barsUsed: 90 },
    ];
    return {
      isFallback: true,
      sourceLabel: "État dégradé — API publique OKX indisponible (données pédagogiques de repli)",
      assets: {
        "BTC-USDT-SWAP": {
          price: 47200, change24hPct: 0.4,
          pressure: { score: 42, label: "Neutre", tone: "info" },
          atr15m: { atr: 185, atrPct: 0.39, lookbackBars: 14 },
          atr4h: { atr: 710, atrPct: 1.50, lookbackBars: 14 },
          relVol: { ratio: 0.92, label: "Neutre", lookbackBars: 20 },
          dispersion: { stdPct: 0.85, rangePct: 2.1, label: "Modérée", lookbackBars: 20 },
          kaufman: { pct: 34, label: "Intermédiaire", tone: "info", lookbackBars: 20 },
          rangePositions: mkRanges(58, 46, 62),
          regime: { code: "compression", label: "Compression", tone: "warn", description: "Amplitudes resserrées (repli hors-ligne)." },
          compressionByTf: {
            "15m": { score: 66, state: "Compression", level: "compression", atrPct: 0.39, lookbackBars: 30 },
            "1H": { score: 71, state: "Compression", level: "compression", atrPct: 0.62, lookbackBars: 30 },
            "4H": { score: 76, state: "Compression", level: "compression", atrPct: 1.50, lookbackBars: 30 },
            "1D": { score: 52, state: "Neutre", level: "neutral", atrPct: 3.10, lookbackBars: 30 },
          },
        },
        "ETH-USDT-SWAP": {
          price: 2480, change24hPct: -0.3,
          pressure: { score: 48, label: "Neutre", tone: "info" },
          atr15m: { atr: 13.4, atrPct: 0.54, lookbackBars: 14 },
          atr4h: { atr: 48, atrPct: 1.94, lookbackBars: 14 },
          relVol: { ratio: 1.08, label: "Neutre", lookbackBars: 20 },
          dispersion: { stdPct: 1.12, rangePct: 2.8, label: "Modérée", lookbackBars: 20 },
          kaufman: { pct: 22, label: "Marché haché", tone: "warn", lookbackBars: 20 },
          rangePositions: mkRanges(44, 39, 51),
          regime: { code: "neutral", label: "Neutre", tone: "info", description: "Amplitudes habituelles (repli hors-ligne)." },
          compressionByTf: {
            "15m": { score: 52, state: "Neutre", level: "neutral", atrPct: 0.54, lookbackBars: 30 },
            "1H": { score: 61, state: "Compression", level: "compression", atrPct: 0.88, lookbackBars: 30 },
            "4H": { score: 64, state: "Compression", level: "compression", atrPct: 1.94, lookbackBars: 30 },
            "1D": { score: 49, state: "Neutre", level: "neutral", atrPct: 3.80, lookbackBars: 30 },
          },
        },
        "SOL-USDT-SWAP": {
          price: 132, change24hPct: 1.2,
          pressure: { score: 61, label: "Soutenue", tone: "warn" },
          atr15m: { atr: 1.05, atrPct: 0.80, lookbackBars: 14 },
          atr4h: { atr: 3.4, atrPct: 2.58, lookbackBars: 14 },
          relVol: { ratio: 1.38, label: "Soutenu", lookbackBars: 20 },
          dispersion: { stdPct: 1.65, rangePct: 4.1, label: "Modérée", lookbackBars: 20 },
          kaufman: { pct: 61, label: "Mouvement régulier", tone: "ok", lookbackBars: 20 },
          rangePositions: mkRanges(74, 62, 55),
          regime: { code: "neutral", label: "Neutre", tone: "info", description: "Activité soutenue (repli hors-ligne)." },
          compressionByTf: {
            "15m": { score: 34, state: "Expansion", level: "expansion", atrPct: 0.80, lookbackBars: 30 },
            "1H": { score: 44, state: "Neutre", level: "neutral", atrPct: 1.25, lookbackBars: 30 },
            "4H": { score: 51, state: "Neutre", level: "neutral", atrPct: 2.58, lookbackBars: 30 },
            "1D": { score: 62, state: "Compression", level: "compression", atrPct: 4.90, lookbackBars: 30 },
          },
        },
        "XRP-USDT-SWAP": {
          price: 1.42, change24hPct: -0.6,
          pressure: { score: 36, label: "Neutre", tone: "info" },
          atr15m: { atr: 0.006, atrPct: 0.42, lookbackBars: 14 },
          atr4h: { atr: 0.022, atrPct: 1.55, lookbackBars: 14 },
          relVol: { ratio: 0.81, label: "Neutre", lookbackBars: 20 },
          dispersion: { stdPct: 0.72, rangePct: 1.9, label: "Modérée", lookbackBars: 20 },
          kaufman: { pct: 28, label: "Intermédiaire", tone: "info", lookbackBars: 20 },
          rangePositions: mkRanges(39, 48, 42),
          regime: { code: "compression", label: "Compression", tone: "warn", description: "Amplitudes resserrées (repli hors-ligne)." },
          compressionByTf: {
            "15m": { score: 68, state: "Compression", level: "compression", atrPct: 0.42, lookbackBars: 30 },
            "1H": { score: 74, state: "Compression", level: "compression", atrPct: 0.70, lookbackBars: 30 },
            "4H": { score: 76, state: "Compression", level: "compression", atrPct: 1.55, lookbackBars: 30 },
            "1D": { score: 56, state: "Neutre", level: "neutral", atrPct: 3.40, lookbackBars: 30 },
          },
        },
        "ENA-USDT-SWAP": {
          price: 0.58, change24hPct: 2.1,
          pressure: { score: 69, label: "Soutenue", tone: "warn" },
          atr15m: { atr: 0.006, atrPct: 1.03, lookbackBars: 14 },
          atr4h: { atr: 0.018, atrPct: 3.10, lookbackBars: 14 },
          relVol: { ratio: 1.62, label: "Soutenu", lookbackBars: 20 },
          dispersion: { stdPct: 2.10, rangePct: 5.4, label: "Modérée", lookbackBars: 20 },
          kaufman: { pct: 64, label: "Mouvement régulier", tone: "ok", lookbackBars: 20 },
          rangePositions: mkRanges(81, 67, 49),
          regime: { code: "expansion", label: "Expansion", tone: "danger", description: "Amplitudes élargies (repli hors-ligne)." },
          compressionByTf: {
            "15m": { score: 26, state: "Expansion", level: "expansion", atrPct: 1.03, lookbackBars: 30 },
            "1H": { score: 34, state: "Expansion", level: "expansion", atrPct: 1.60, lookbackBars: 30 },
            "4H": { score: 42, state: "Neutre", level: "neutral", atrPct: 3.10, lookbackBars: 30 },
            "1D": { score: 47, state: "Neutre", level: "neutral", atrPct: 6.20, lookbackBars: 30 },
          },
        },
        "AVAX-USDT-SWAP": {
          price: 24.5, change24hPct: 0.1,
          pressure: { score: 31, label: "Calme", tone: "ok" },
          atr15m: { atr: 0.08, atrPct: 0.33, lookbackBars: 14 },
          atr4h: { atr: 0.31, atrPct: 1.27, lookbackBars: 14 },
          relVol: { ratio: 0.74, label: "Neutre", lookbackBars: 20 },
          dispersion: { stdPct: 0.58, rangePct: 1.6, label: "Resserrement", lookbackBars: 20 },
          kaufman: { pct: 19, label: "Marché haché", tone: "warn", lookbackBars: 20 },
          rangePositions: mkRanges(50, 41, 37),
          regime: { code: "compression", label: "Compression", tone: "warn", description: "Amplitudes resserrées (repli hors-ligne)." },
          compressionByTf: {
            "15m": { score: 72, state: "Compression", level: "compression", atrPct: 0.33, lookbackBars: 30 },
            "1H": { score: 79, state: "Compression", level: "compression", atrPct: 0.59, lookbackBars: 30 },
            "4H": { score: 69, state: "Compression", level: "compression", atrPct: 1.27, lookbackBars: 30 },
            "1D": { score: 61, state: "Compression", level: "compression", atrPct: 2.90, lookbackBars: 30 },
          },
        },
      },
    };
  }

  // =========================================================================
  // v1.7.5 — 5 briques : « Sous la bougie », « Crash-Test de la Nuit »,
  // « Check-list Anti-FOMO », « Compteur Caché de Frais & Bruit », carte « État observé du marché »
  // 100 % descriptif / pédagogique, 0 signal, 0 conseil.
  // =========================================================================

  const SOUS_LA_BOUGIE_DEMO = Object.freeze({
    badge: "Exemple pédagogique",
    capitalEur: 10000,
    btcEur: 3000,
    ethEur: 2000,
    cashEur: 5000,
    personalLimitEur: 180,
    btcOhlc: Object.freeze({ open: 100, high: 101.5, low: 96, close: 100 }),
    ethOhlc: Object.freeze({ open: 100, high: 101.5, low: 94, close: 100 }),
    btcLowMinute: 15,
    maxOffsetMin: 40,
    message: "Deux bougies identiques peuvent cacher un risque du simple au double.",
  });

  function interpPath(anchors, n) {
    const pts = [];
    for (let m = 0; m < n; m++) {
      let seg = 0;
      while (seg < anchors.length - 2 && m > anchors[seg + 1][0]) seg++;
      const [t0, v0] = anchors[seg];
      const [t1, v1] = anchors[seg + 1];
      const r = t1 === t0 ? 0 : Math.max(0, Math.min(1, (m - t0) / (t1 - t0)));
      pts.push(v0 + (v1 - v0) * r);
    }
    return pts;
  }

  function ohlcOfPath(path) {
    return { open: path[0], high: Math.max.apply(null, path), low: Math.min.apply(null, path), close: path[path.length - 1] };
  }

  /**
   * « Sous la bougie » : deux histoires intra-bougie, mêmes bougies horaires BTC et ETH (O = C = 100),
   * seul le décalage temporel entre les creux BTC et ETH change.
   */
  function buildSousLaBougie(offsetMin) {
    const d = SOUS_LA_BOUGIE_DEMO;
    const off = Math.round(clamp(toNum(offsetMin) === null ? 0 : Number(offsetMin), 0, d.maxOffsetMin));
    const n = 60;
    const lb = d.btcLowMinute;
    const le = lb + off;
    const btcHighMin = lb + 22;
    const ethHighMin = Math.max(3, le - 10) === le ? 3 : Math.max(3, le - 10);
    const btc = interpPath([[0, 100], [lb, 96], [btcHighMin, 101.5], [59, 100]], n);
    const ethAnchors = ethHighMin < le
      ? [[0, 100], [ethHighMin, 101.5], [le, 94], [59, 100]]
      : [[0, 100], [le, 94], [Math.min(58, le + 12), 101.5], [59, 100]];
    const eth = interpPath(ethAnchors, n);

    const pnl = [];
    let worst = 0;
    let worstMinute = 0;
    for (let m = 0; m < n; m++) {
      const v = d.btcEur * (btc[m] / 100 - 1) + d.ethEur * (eth[m] / 100 - 1);
      pnl.push(v);
      if (-v > worst) { worst = -v; worstMinute = m; }
    }
    const maxLatentLossEur = Math.round(worst);
    return {
      offsetMin: off,
      minutes: n,
      btcPath: btc,
      ethPath: eth,
      pnlPath: pnl,
      btcOhlc: ohlcOfPath(btc),
      ethOhlc: ohlcOfPath(eth),
      btcLowMinute: lb,
      ethLowMinute: le,
      closePnlEur: Math.round(pnl[n - 1]),
      maxLatentLossEur,
      worstMinute,
      personalLimitEur: d.personalLimitEur,
      limitExceeded: maxLatentLossEur > d.personalLimitEur,
      limitLabel: maxLatentLossEur > d.personalLimitEur ? "Limite personnelle dépassée" : "Limite personnelle respectée",
    };
  }

  const NIGHT_SHOCKS = Object.freeze([-35, -20, -10, -5, 5, 10, 20]);
  const MAINT_MARGIN_RATE = 0.005;

  /**
   * « Crash-Test de la Nuit » : choc symétrique appliqué au portefeuille fourni (positions locales ou exemple Lucas).
   * Dès que le seuil de maintenance (prix de liquidation) est franchi, le calcul de cette position est interrompu
   * (perte plafonnée à la marge, pas d'extrapolation au-delà).
   */
  function simulateNightCrashTest(positionsInput, shockPctInput, opts) {
    const options = opts && typeof opts === "object" ? opts : {};
    const prices = options.pricesByInst && typeof options.pricesByInst === "object" ? options.pricesByInst : {};
    const shock = toNum(shockPctInput) === null ? 0 : clamp(Number(shockPctInput), -90, 90);
    const list = [];
    if (positionsInput && typeof positionsInput === "object") {
      const entries = Array.isArray(positionsInput) ? positionsInput.map((p) => [p && p.instId, p]) : Object.entries(positionsInput);
      for (const [id, raw] of entries) {
        if (!raw || typeof raw !== "object") continue;
        const entry = toNum(raw.entry);
        if (entry === null || entry <= 0) continue;
        const margin = toNum(raw.margin);
        const lev = toNum(raw.leverage) !== null ? Math.max(1, Number(raw.leverage)) : 1;
        list.push({
          instId: String(id || raw.instId || "").toUpperCase(),
          side: String(raw.side || "LONG").toUpperCase() === "SHORT" ? "SHORT" : "LONG",
          entry, margin, leverage: lev,
          size: margin !== null ? margin * lev : toNum(raw.sizeUsdc),
          stop: toNum(raw.stop),
          liq: toNum(raw.liq),
          isDemo: Boolean(raw.isDemo),
        });
      }
    }
    let total = 0;
    let interrupted = 0;
    let stopped = 0;
    let invalidStops = 0;
    const items = list.map((p) => {
      const live = toNum(prices[p.instId]);
      const base = live !== null && live > 0 ? live : p.entry;
      const shocked = Math.max(0, base * (1 + shock / 100));
      const adverseDown = p.side === "LONG";
      let liqPx = p.liq;
      if (liqPx === null && p.margin !== null && p.size) {
        const frac = Math.max(0, 1 / p.leverage - MAINT_MARGIN_RATE);
        liqPx = adverseDown ? p.entry * (1 - frac) : p.entry * (1 + frac);
      }
      const liqHit = liqPx !== null && (adverseDown ? shocked <= liqPx : shocked >= liqPx);
      // R2 : un stop placé du mauvais côté du prix d'entrée (LONG : stop ≥ entrée ; SHORT : stop ≤ entrée) est invalide.
      const stopInvalid = p.stop !== null && (adverseDown ? p.stop >= p.entry : p.stop <= p.entry);
      const stopHit = !liqHit && !stopInvalid && p.stop !== null && (adverseDown ? shocked <= p.stop : shocked >= p.stop);
      let pnl = null;
      let status = "En cours";
      let code = "open";
      if (liqHit) {
        pnl = p.margin !== null ? -p.margin : (p.size !== null ? -p.size : null);
        status = "Seuil de maintenance franchi — calcul interrompu";
        code = "interrupted";
        interrupted++;
      } else if (stopHit) {
        const px = p.stop;
        pnl = p.size !== null ? ((adverseDown ? px - p.entry : p.entry - px) / p.entry) * p.size : null;
        status = "Stop touché";
        code = "stopped";
        stopped++;
      } else if (p.size !== null) {
        pnl = ((adverseDown ? shocked - p.entry : p.entry - shocked) / p.entry) * p.size;
        if (p.margin !== null && pnl < -p.margin) pnl = -p.margin;
        if (stopInvalid) {
          status = STOP_INVALID_LABEL + " — non pris en compte dans la simulation";
          code = "stop_invalid";
          invalidStops++;
        }
      } else if (stopInvalid) {
        status = STOP_INVALID_LABEL + " — non pris en compte dans la simulation";
        code = "stop_invalid";
        invalidStops++;
      }
      if (pnl !== null) total += pnl;
      const distStopPct = p.stop !== null && shocked > 0 ? (Math.abs(shocked - p.stop) / shocked) * 100 : null;
      const distLiqPct = liqPx !== null && shocked > 0 ? (Math.abs(shocked - liqPx) / shocked) * 100 : null;
      const stopCrossed = !stopInvalid && p.stop !== null && (adverseDown ? shocked <= p.stop : shocked >= p.stop);
      return {
        instId: p.instId, side: p.side, basePrice: base, shockedPrice: shocked,
        stop: p.stop, liq: liqPx, distStopPct: stopInvalid ? null : distStopPct, distLiqPct, stopCrossed, stopInvalid,
        pnl, status, code, isDemo: p.isDemo,
      };
    });
    return {
      shockPct: shock,
      count: items.length,
      items,
      totalPnl: total,
      interruptedCount: interrupted,
      stoppedCount: stopped,
      invalidStopCount: invalidStops,
      stopHypothesis: NIGHT_STOP_HYPOTHESIS,
      badge: "Simulation locale",
    };
  }

  const ANTI_FOMO_ITEMS = Object.freeze([
    { id: "risk", label: "Risque max en € sous mon plafond personnel" },
    { id: "stop", label: "Stop-loss défini avant d'entrer" },
    { id: "macro", label: "Vérification d'annonce macro ou grosse échéance d'options dans les 24 h" },
    { id: "style", label: "Cohérent avec mon style / horizon choisi" },
  ]);

  function summarizeAntiFomo(checked) {
    const c = checked && typeof checked === "object" ? checked : {};
    const missing = ANTI_FOMO_ITEMS.filter((it) => !c[it.id]);
    const done = ANTI_FOMO_ITEMS.length - missing.length;
    return {
      done,
      total: ANTI_FOMO_ITEMS.length,
      complete: missing.length === 0,
      summary: missing.length === 0 ? "4/4 vérifié" : done + "/4 vérifié — points restant à vérifier : " + missing.length,
      missing: missing.map((m) => m.label),
    };
  }

  /**
   * « Compteur Caché de Frais & Bruit » : coût cumulé des allers-retours sur 1 mois (52/12 semaines) et 1 an (52 semaines).
   */
  function computeHiddenFeeCounter(params) {
    const p = params || {};
    const rt = Math.max(0, toNum(p.roundTripsPerWeek) || 0);
    const size = Math.max(0, toNum(p.avgSizeUsdc) || 0);
    const feePct = Math.max(0, toNum(p.feeRoundTripPct) === null ? 0.12 : Number(p.feeRoundTripPct));
    const extraPct = Math.max(0, toNum(p.extraPct) || 0);
    const capital = toNum(p.capitalUsdc);
    const perRtFees = size * feePct / 100;
    const perRtExtra = size * extraPct / 100;
    const mk = (weeks) => {
      const n = rt * weeks;
      const fees = n * perRtFees;
      const extra = n * perRtExtra;
      const total = fees + extra;
      return {
        roundTrips: n,
        feesUsdc: fees,
        extraUsdc: extra,
        totalUsdc: total,
        pctOfCapital: capital !== null && capital > 0 ? (total / capital) * 100 : null,
      };
    };
    return {
      roundTripsPerWeek: rt,
      avgSizeUsdc: size,
      feeRoundTripPct: feePct,
      extraPct,
      capitalUsdc: capital,
      month: mk(52 / 12),
      year: mk(52),
    };
  }

  const MARKET_CARD_TITLE = "État observé du marché — PRISM";
  // B1 (audit pré-publication) : le pied de la carte PNG reprend mot à mot les 4 mentions obligatoires.
  const MARKET_CARD_NOTICES = MANDATORY_NOTICES;
  const MARKET_CARD_FOOTER = MANDATORY_NOTICES.join(" · ");
  const NIGHT_STOP_HYPOTHESIS = "Hypothèse : exécution exacte au stop (hors gap ou glissement nocturne).";
  const STOP_INVALID_LABEL = "Stop invalide (mauvais côté)";

  // B2 (audit pré-publication) : exemple fictif « Lucas » isolé dans un espace de stockage séparé.
  const LUCAS_DEMO_POS_KEY = "prism_v175_lucas_demo_positions";
  const LUCAS_DEMO_JOURNAL_KEY = "prism_v175_lucas_demo_journal";

  function isDemoEntry(x) { return Boolean(x && typeof x === "object" && x.isDemo); }
  function cloneJson(x) { return JSON.parse(JSON.stringify(x === undefined ? null : x)); }

  /** Retire toute entrée isDemo d'une carte de positions réelles (sans modifier les autres). */
  function stripDemoPositions(map) {
    const out = {};
    const demo = {};
    if (map && typeof map === "object" && !Array.isArray(map)) {
      for (const [k, v] of Object.entries(map)) { if (isDemoEntry(v)) demo[k] = v; else out[k] = v; }
    }
    return { real: out, demo };
  }

  /**
   * Charge l'exemple fictif : écrit UNIQUEMENT dans l'espace démo séparé.
   * La carte des positions réelles est renvoyée strictement inchangée (aucun écrasement possible).
   */
  function loadLucasDemoIsolated(realMap) {
    const demo = {};
    for (const [k, v] of Object.entries(getLucasDemoPositions())) demo[k] = Object.assign({}, cloneJson(v), { isDemo: true });
    const journal = getLucasDemoJournal().map((e) => Object.assign({}, cloneJson(e), { isDemo: true }));
    return { real: cloneJson(realMap && typeof realMap === "object" ? realMap : {}), demo, journal };
  }

  /** Efface l'exemple fictif : vide uniquement l'espace démo ; les positions réelles restent intactes. */
  function clearLucasDemoIsolated(realMap) {
    return { real: cloneJson(realMap && typeof realMap === "object" ? realMap : {}), demo: {}, journal: [] };
  }

  /**
   * Retrait d'une position affichée. Si la position affichée est démo, seul l'espace démo est modifié
   * et cloudDelete vaut false (jamais d'appel cloud ni de tombstone).
   */
  function removeDisplayedPosition(instId, realMap, demoMap, demoShown) {
    const id = String(instId || "");
    const real = cloneJson(realMap && typeof realMap === "object" ? realMap : {});
    const demo = cloneJson(demoMap && typeof demoMap === "object" ? demoMap : {});
    if (demoShown && Object.prototype.hasOwnProperty.call(demo, id)) {
      delete demo[id];
      return { real, demo, cloudDelete: false, removedDemo: true };
    }
    if (Object.prototype.hasOwnProperty.call(real, id) && isDemoEntry(real[id])) {
      delete real[id];
      return { real, demo, cloudDelete: false, removedDemo: true };
    }
    const existed = Object.prototype.hasOwnProperty.call(real, id);
    delete real[id];
    return { real, demo, cloudDelete: existed, removedDemo: false };
  }

  return {
    VERSION,
    SIGNATURE,
    STRESS_TEST_DISCLAIMER,
    COST_RISK_LABEL,
    MANDATORY_NOTICES,
    WATCHLIST,
    TIMEFRAMES,
    STYLE_ORDER,
    TRADING_STYLES,
    INDICATOR_EXPLAINERS,
    BOT_READONLY_SPEC,
    GUIDE_STEPS,
    LEXICON_ITEMS,
    parseOkxCandles,
    computeAtrPct,
    computeRelativeVolume,
    computeDispersion,
    computeKaufmanEfficiency,
    classifyKaufmanAmplitude,
    computeRangePositions,
    computeCompressionScore,
    computeVolatilityRegime,
    computePressureIndex,
    computeAssetIndicators,
    buildMultiTfHeatmap,
    getLucasDemoPositions,
    getLucasDemoJournal,
    getFallbackMarketSnapshot: function () {
      const snap = getFallbackMarketSnapshot();
      Object.values(snap.assets).forEach((a) => { if (a.kaufman) a.kaufman.reading2D = classifyKaufmanAmplitude(a.kaufman.pct, a.atr15m ? a.atr15m.atrPct : null); });
      return snap;
    },
    SOUS_LA_BOUGIE_DEMO,
    NIGHT_SHOCKS,
    ANTI_FOMO_ITEMS,
    MARKET_CARD_TITLE,
    MARKET_CARD_FOOTER,
    MARKET_CARD_NOTICES,
    NIGHT_STOP_HYPOTHESIS,
    STOP_INVALID_LABEL,
    LUCAS_DEMO_POS_KEY,
    LUCAS_DEMO_JOURNAL_KEY,
    stripDemoPositions,
    loadLucasDemoIsolated,
    clearLucasDemoIsolated,
    removeDisplayedPosition,
    buildSousLaBougie,
    simulateNightCrashTest,
    summarizeAntiFomo,
    computeHiddenFeeCounter,
  };
});
