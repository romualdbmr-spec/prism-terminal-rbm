/* PRISM Terminal v0.9.0 — Fiche d'analyse par crypto, Santé du portefeuille & Diagnostic positions en cours
 * 100 % factuel et pédagogique : aucun signal d'achat/vente ni conseil en investissement.
 * Universel : navigateur (window.PrismV090) et Node (module.exports) pour tests unitaires.
 */
(function (root, factory) {
  if (typeof module === "object" && module.exports) {
    module.exports = factory();
  } else {
    root.PrismV090 = factory();
  }
}(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  const DISCLAIMER_FR = "Constats factuels et outil pédagogique — aucun conseil en investissement.";

  // =========================================================================
  // 1. GARDE-FOU CONFORMITÉ AMF / PÉDAGOGIE (ZÉRO MOT INTERDIT)
  // =========================================================================
  const BANNED_SIGNAL_WORDS = [
    /\bacheter\b/i,
    /\bvendre\b/i,
    /\bachat\b/i,
    /\bvente\b/i,
    /\bcl[ôo]turer\s+maintenant\b/i,
    /\bsignal\s+d['’]achat\b/i,
    /\bsignal\s+de\s+vente\b/i,
    /\bpr[ée]vision(s)?\b/i,
    /\brecommandation(s)?\b/i,
    /\brecommand[ée](e|s)?\b/i,
    /\bconseil\s+d['’]achat\b/i,
    /\bconseil\s+de\s+vente\b/i,
    /\bentrer\s+maintenant\b/i,
    /\bsortir\s+maintenant\b/i,
    /\bprendre\s+position\b/i,
    /\bouvrir\s+un\s+(long|short)\b/i
  ];

  function containsBannedSignalWords(text) {
    const s = String(text || "");
    return BANNED_SIGNAL_WORDS.some((re) => re.test(s));
  }

  // =========================================================================
  // 2. FORMATAGE & UTILITAIRES (HEURE DE PARIS)
  // =========================================================================
  function formatParisHM(ms) {
    const n = Number(ms);
    if (!Number.isFinite(n) || n <= 0) return "—";
    try {
      const parts = new Intl.DateTimeFormat("fr-FR", {
        timeZone: "Europe/Paris",
        hour: "2-digit",
        minute: "2-digit",
        hour12: false
      }).formatToParts(new Date(n));
      const h = (parts.find((p) => p.type === "hour") || {}).value || "00";
      const m = (parts.find((p) => p.type === "minute") || {}).value || "00";
      return h + "h" + m + " Paris";
    } catch (_) {
      return "—";
    }
  }

  function formatParisDateTime(ms) {
    const n = Number(ms);
    if (!Number.isFinite(n) || n <= 0) return "—";
    try {
      const parts = new Intl.DateTimeFormat("fr-FR", {
        timeZone: "Europe/Paris",
        day: "2-digit",
        month: "2-digit",
        year: "numeric",
        hour: "2-digit",
        minute: "2-digit",
        hour12: false
      }).formatToParts(new Date(n));
      const g = (t) => (parts.find((p) => p.type === t) || {}).value || "00";
      return g("day") + "/" + g("month") + "/" + g("year") + " " + g("hour") + "h" + g("minute") + " Paris";
    } catch (_) {
      return "—";
    }
  }

  function formatFrNum(val, decimals) {
    const n = Number(val);
    if (!Number.isFinite(n)) return "—";
    const d = Number.isFinite(decimals) ? decimals : 2;
    return n.toFixed(d).replace(".", ",");
  }

  function formatSmartPrice(px) {
    const n = Number(px);
    if (!Number.isFinite(n)) return "—";
    const abs = Math.abs(n);
    if (abs >= 1000) return formatFrNum(n, 1);
    if (abs >= 10) return formatFrNum(n, 2);
    if (abs >= 1) return formatFrNum(n, 3);
    if (abs >= 0.01) return formatFrNum(n, 4);
    return formatFrNum(n, 6);
  }

  function formatCompactUsd(val) {
    const n = Number(val);
    if (!Number.isFinite(n)) return "n.d.";
    const abs = Math.abs(n);
    if (abs >= 1e9) return formatFrNum(n / 1e9, 2) + " Md$";
    if (abs >= 1e6) return formatFrNum(n / 1e6, 2) + " M$";
    if (abs >= 1e3) return formatFrNum(n / 1e3, 1) + " k$";
    return formatFrNum(n, 0) + " $";
  }

  function symbolOf(instId) {
    const s = String(instId || "").trim().toUpperCase();
    return s ? s.split("-")[0] : "—";
  }

  // =========================================================================
  // 3. CALCULS TECHNIQUES FACTUELS (TENDANCE, VOLUME, VOLATILITÉ, CARNET)
  // =========================================================================
  function calcEmaSeries(values, period) {
    if (!Array.isArray(values) || values.length < period) return [];
    const k = 2 / (period + 1);
    let ema = 0;
    for (let i = 0; i < period; i++) ema += values[i];
    ema /= period;
    const out = new Array(values.length).fill(null);
    out[period - 1] = ema;
    for (let i = period; i < values.length; i++) {
      ema = values[i] * k + ema * (1 - k);
      out[i] = ema;
    }
    return out;
  }

  function detectCandleTrend(candles) {
    if (!Array.isArray(candles) || candles.length < 25) return "Neutre";
    const closes = candles.map((c) => Number(c.close)).filter(Number.isFinite);
    if (closes.length < 25) return "Neutre";
    const ema20 = calcEmaSeries(closes, 20);
    const ema50 = closes.length >= 55 ? calcEmaSeries(closes, 50) : null;
    const last = closes[closes.length - 1];
    const e20 = ema20[ema20.length - 1];
    const e50 = ema50 ? ema50[ema50.length - 1] : null;
    if (!Number.isFinite(e20)) return "Neutre";
    if (Number.isFinite(e50)) {
      const gap = Math.abs(e20 - e50) / (last || 1);
      if (gap < 0.0012) return "Neutre";
      if (last > e20 && e20 > e50) return "Haussier";
      if (last < e20 && e20 < e50) return "Baissier";
      return "Neutre";
    }
    const diffPct = (last - e20) / (e20 || 1);
    if (diffPct > 0.0025) return "Haussier";
    if (diffPct < -0.0025) return "Baissier";
    return "Neutre";
  }

  function calcAtrPct(candles, period) {
    const p = period || 14;
    if (!Array.isArray(candles) || candles.length < p + 2) return null;
    const trs = [];
    for (let i = 1; i < candles.length; i++) {
      const h = Number(candles[i].high);
      const l = Number(candles[i].low);
      const pc = Number(candles[i - 1].close);
      if (!Number.isFinite(h) || !Number.isFinite(l) || !Number.isFinite(pc)) continue;
      trs.push(Math.max(h - l, Math.abs(h - pc), Math.abs(l - pc)));
    }
    if (trs.length < p) return null;
    const recent = trs.slice(-p);
    const atr = recent.reduce((a, b) => a + b, 0) / recent.length;
    const lastClose = Number(candles[candles.length - 1].close);
    if (!Number.isFinite(lastClose) || lastClose <= 0) return null;
    return (atr / lastClose) * 100;
  }

  function calcVolumeRatio(candles, period, nowMs, barSec) {
    const p = period || 20;
    if (!Array.isArray(candles) || candles.length < p + 1) {
      return { ratio: null, lastVolume: null, avgVolume: null, label: "Indisponible" };
    }
    let idx = candles.length - 1;
    // Si la dernière bougie est encore en cours de formation (< barSec), on prend la dernière bougie clôturée
    const lastTime = Number(candles[idx].time);
    const span = barSec || 900;
    if (
      candles.length >= p + 2 &&
      Number.isFinite(nowMs) &&
      Number.isFinite(lastTime) &&
      lastTime > 0 &&
      (nowMs / 1000 - lastTime) >= 0 &&
      (nowMs / 1000 - lastTime) < span
    ) {
      idx = candles.length - 2;
    }
    const lastVol = Number(candles[idx].volume);
    const slice = candles.slice(idx - p, idx).map((c) => Number(c.volume)).filter((v) => Number.isFinite(v) && v >= 0);
    if (!Number.isFinite(lastVol) || slice.length < Math.min(10, p)) {
      return { ratio: null, lastVolume: null, avgVolume: null, label: "Indisponible" };
    }
    const avg = slice.reduce((a, b) => a + b, 0) / slice.length;
    if (avg <= 0) {
      return { ratio: null, lastVolume: lastVol, avgVolume: 0, label: "Indisponible" };
    }
    const ratio = lastVol / avg;
    let label = "Normal";
    if (ratio >= 2.5) label = "Pic de volume";
    else if (ratio >= 1.5) label = "Soutenu";
    else if (ratio < 0.7) label = "Calme";
    return { ratio, lastVolume: lastVol, avgVolume: avg, label };
  }

  // Correctif ctVal v02 (proposition, non appliquée) : classification de l'instrument et multiplicateur.
  // - instId absent : multiplicateur 1, statut "non_precise" (compatibilité avec un appel sans option).
  // - "-SWAP" linéaire (USDT/USDC) : prix x taille x ctVal x ctMult.
  // - "-USD-SWAP" inverse : taille x ctVal x ctMult (ctVal en USD par contrat), parts et murs classés sur la taille.
  // - FUTURES hors "-SWAP" (X-Perp "..._UM_XPERP-...", datés "..._UM-AAMMJJ" linéaires, datés "...-USD-AAMMJJ" inverses) : dérivés.
  // - sinon : spot, multiplicateur 1.
  // - dérivé dont ctVal (ou ctMult) est absent / invalide, ou FUTURES de forme inconnue : notionnel indisponible (null).
  function toPositiveNumber(x) {
    const v = (typeof x === "number") ? x : ((typeof x === "string" && x.trim() !== "") ? Number(x) : NaN);
    return (Number.isFinite(v) && v > 0) ? v : null;
  }

  function classifyContractInst(instId) {
    const id = (instId === null || instId === undefined) ? "" : String(instId).trim().toUpperCase();
    if (!id) return { id, cls: "non_precise" };
    if (id.endsWith("-SWAP")) return { id, cls: /-USD-SWAP$/.test(id) ? "swap_inverse" : "swap_lineaire" };
    if (/_UM[_-]/.test(id)) return { id, cls: "futures_lineaire" };
    if (/^[A-Z0-9]+-USD-\d{6}$/.test(id)) return { id, cls: "futures_inverse" };
    if (/-\d{6}$/.test(id)) return { id, cls: "futures_inconnu" };
    return { id, cls: "spot" };
  }

  function resolveBookCtMultiplier(instId, ctVal, ctMult) {
    const c = classifyContractInst(instId);
    if (c.cls === "non_precise" || c.cls === "spot") {
      return { kind: c.cls, mult: 1, available: true, inverse: false };
    }
    if (c.cls === "futures_inconnu") {
      return { kind: "futures_forme_inconnue", mult: null, available: false, inverse: false };
    }
    const inverse = (c.cls === "swap_inverse" || c.cls === "futures_inverse");
    const v = toPositiveNumber(ctVal);
    const mGiven = !(ctMult === undefined || ctMult === null || ctMult === "");
    const m = mGiven ? toPositiveNumber(ctMult) : 1;
    if (v === null || m === null) {
      return { kind: c.cls + "_ctval_indisponible", mult: null, available: false, inverse };
    }
    return { kind: c.cls, mult: v * m, available: true, inverse };
  }

  function parseOrderBookSummary(book, opts) {
    const op = opts || {};
    const m = resolveBookCtMultiplier(op.instId, op.ctVal, op.ctMult);
    const na = !m.available;
    const meta = { ctValApplied: m.mult, notionalUnavailable: na, notionalStatus: m.kind };
    const invalid = () => Object.assign({ valid: false, bidPct: null, askPct: null, dominance: "Indisponible", topBids: [], topAsks: [] }, meta);
    if (!book || !Array.isArray(book.bids) || !Array.isArray(book.asks)) return invalid();
    const parseSide = (rows) => rows
      .map((r) => {
        const price = Number(r[0]);
        const size = Number(r[1]);
        if (!Number.isFinite(price) || !Number.isFinite(size) || price <= 0 || size <= 0) return null;
        return { price, size, rawNotional: m.inverse ? size : price * size, notional: na ? null : (m.inverse ? size : price * size) * m.mult };
      })
      .filter(Boolean);

    const bids = parseSide(book.bids);
    const asks = parseSide(book.asks);
    const rawBid = bids.reduce((s, r) => s + r.rawNotional, 0);
    const rawAsk = asks.reduce((s, r) => s + r.rawNotional, 0);
    const sum = rawBid + rawAsk;
    if (sum <= 0) return invalid();
    const bidPct = (rawBid / sum) * 100;
    const askPct = 100 - bidPct;
    const diff = bidPct - 50;
    const dominance = Math.abs(diff) < 5 ? "Équilibré" : (diff > 0 ? "Dominance Bid" : "Dominance Ask");
    const strip = (x) => ({ price: x.price, size: x.size, notional: x.notional });
    const topBids = bids.slice().sort((a, b) => b.rawNotional - a.rawNotional).slice(0, 3).map(strip);
    const topAsks = asks.slice().sort((a, b) => b.rawNotional - a.rawNotional).slice(0, 3).map(strip);
    return Object.assign({ valid: true, bidPct, askPct, totalBidUsd: na ? null : rawBid * m.mult, totalAskUsd: na ? null : rawAsk * m.mult, dominance, topBids, topAsks }, meta);
  }

  // =========================================================================
  // 4. SECTION A — FICHE D'ANALYSE PAR CRYPTO (100 % FACTUELLE)
  // =========================================================================
  function computeCryptoAnalysis(opts) {
    const o = opts || {};
    const instId = String(o.instId || "BTC-USDT-SWAP").trim().toUpperCase();
    const symbol = symbolOf(instId);
    const isSwap = instId.endsWith("-SWAP");
    const c4h = Array.isArray(o.candles4H) ? o.candles4H : [];
    const c1h = Array.isArray(o.candles1H) ? o.candles1H : [];
    const c15 = Array.isArray(o.candles15m) ? o.candles15m : [];
    const ticker = o.ticker || null;
    const funding = o.funding || null;
    const oi = o.openInterest || null;
    const nowMs = Number.isFinite(Number(o.nowMs)) ? Number(o.nowMs) : Date.now();

    const trend4H = detectCandleTrend(c4h);
    const trend1H = detectCandleTrend(c1h);
    const trend15m = detectCandleTrend(c15);

    const lastFromCandles = c15.length
      ? Number(c15[c15.length - 1].close)
      : (c1h.length ? Number(c1h[c1h.length - 1].close) : (c4h.length ? Number(c4h[c4h.length - 1].close) : NaN));
    const lastPrice = ticker && Number.isFinite(Number(ticker.last)) ? Number(ticker.last) : lastFromCandles;
    const validPrice = Number.isFinite(lastPrice) && lastPrice > 0 ? lastPrice : null;

    // Variation 24h & amplitude 24h
    const open24h = ticker && Number.isFinite(Number(ticker.open24h)) && Number(ticker.open24h) > 0
      ? Number(ticker.open24h) : null;
    const high24h = ticker && Number.isFinite(Number(ticker.high24h)) && Number(ticker.high24h) > 0
      ? Number(ticker.high24h) : null;
    const low24h = ticker && Number.isFinite(Number(ticker.low24h)) && Number(ticker.low24h) > 0
      ? Number(ticker.low24h) : null;

    const change24hPct = (validPrice !== null && open24h !== null)
      ? ((validPrice - open24h) / open24h) * 100 : null;
    const amplitude24hPct = (high24h !== null && low24h !== null && low24h > 0)
      ? ((high24h - low24h) / low24h) * 100 : null;

    // Volume 15m vs moyenne 20 périodes
    const volume = calcVolumeRatio(c15, 20, nowMs, 900);

    // Volatilité (ATR 14 sur 1H ou 15m + amplitude 24h)
    const atrPct = calcAtrPct(c1h.length >= 16 ? c1h : c15, 14);
    let volatilityLevel = "Modérée";
    let volatilityClass = "neutral";
    if ((atrPct !== null && atrPct >= 2.2) || (amplitude24hPct !== null && amplitude24hPct >= 7.0)) {
      volatilityLevel = "Élevée";
      volatilityClass = "warn";
    } else if ((atrPct !== null && atrPct < 0.8) && (amplitude24hPct === null || amplitude24hPct < 3.0)) {
      volatilityLevel = "Calme";
      volatilityClass = "bull";
    }

    // Alignement multi-unités
    let alignment = "Mixte";
    let alignmentClass = "neutral";
    if (volatilityLevel === "Élevée" && ((atrPct !== null && atrPct >= 2.8) || (amplitude24hPct !== null && amplitude24hPct >= 8.5))) {
      alignment = "Volatil";
      alignmentClass = "warn";
    } else if (trend4H === trend1H && trend1H === trend15m && trend4H !== "Neutre") {
      alignment = "Aligné";
      alignmentClass = trend4H === "Haussier" ? "bull" : "bear";
    } else if (trend4H === trend1H && trend4H !== "Neutre") {
      alignment = "Aligné";
      alignmentClass = trend4H === "Haussier" ? "bull" : "bear";
    }

    // Niveaux clés observés (range 4H sur 30 bougies)
    const recent4H = c4h.slice(-30);
    let high4H = null;
    let low4H = null;
    let rangePositionPct = null;
    if (recent4H.length >= 3) {
      const highs = recent4H.map((c) => Number(c.high)).filter(Number.isFinite);
      const lows = recent4H.map((c) => Number(c.low)).filter(Number.isFinite);
      if (highs.length) high4H = Math.max.apply(null, highs);
      if (lows.length) low4H = Math.min.apply(null, lows);
      if (validPrice !== null && high4H !== null && low4H !== null && high4H > low4H) {
        rangePositionPct = Math.max(0, Math.min(100, ((validPrice - low4H) / (high4H - low4H)) * 100));
      }
    }

    // Funding OKX
    const rawRate = funding ? Number(funding.fundingRate ?? funding.rate) : NaN;
    const fundingRate = Number.isFinite(rawRate) ? rawRate : null;
    const fundingRatePct = fundingRate !== null ? fundingRate * 100 : null;
    const nextFundingMs = funding ? Number(funding.fundingTime ?? funding.nextFundingTime ?? funding.nextTime) : NaN;
    const nextFundingParis = Number.isFinite(nextFundingMs) && nextFundingMs > 0 ? formatParisHM(nextFundingMs) : "—";

    // Open Interest
    const oiContracts = oi && Number.isFinite(Number(oi.oi)) ? Number(oi.oi) : null;
    const oiCcy = oi && Number.isFinite(Number(oi.oiCcy)) ? Number(oi.oiCcy) : null;
    const oiUsd = (oiCcy !== null && validPrice !== null) ? oiCcy * validPrice : null;

    // Carnet d'ordres (murs Bid / Ask)
    const orderBook = parseOrderBookSummary(o.orderBook, { instId, ctVal: o.ctVal, ctMult: o.ctMult });

    // Synthèse en 3 phrases en français clair (100 % factuelle, zéro mot interdit)
    const line1Parts = [];
    if (trend4H === trend1H && trend1H === trend15m && trend4H !== "Neutre") {
      line1Parts.push("Sur " + symbol + ", la structure est " + trend4H.toLowerCase() + "e sur 4H, 1H et 15m (alignement " + alignment + ")");
    } else {
      line1Parts.push("Sur " + symbol + ", la structure affiche 4H " + trend4H.toLowerCase() + ", 1H " + trend1H.toLowerCase() + " et 15m " + trend15m.toLowerCase() + " (régime " + alignment + ")");
    }
    if (rangePositionPct !== null && low4H !== null && high4H !== null) {
      line1Parts.push("avec un prix situé à " + Math.round(rangePositionPct) + " % du range 4H observé (" + formatSmartPrice(low4H) + " à " + formatSmartPrice(high4H) + ").");
    } else {
      line1Parts.push("sur les dernières bougies OKX disponibles.");
    }
    const line1 = line1Parts.join(", ");

    const volPart = volume.ratio !== null
      ? "Le volume de la dernière bougie clôturée 15m représente " + formatFrNum(volume.ratio, 2) + "× sa moyenne 20 périodes (" + volume.label.toLowerCase() + ")"
      : "Le volume 15m est en cours de consolidation";
    const ampPart = amplitude24hPct !== null
      ? "amplitude 24 h de " + formatFrNum(amplitude24hPct, 1) + " %"
      : (atrPct !== null ? "ATR 1H de " + formatFrNum(atrPct, 2) + " %" : "mesure en cours");
    const chgPart = change24hPct !== null
      ? ", variation 24 h de " + (change24hPct >= 0 ? "+" : "") + formatFrNum(change24hPct, 2) + " %"
      : "";
    const line2 = volPart + ", dans une volatilité " + volatilityLevel.toLowerCase() + " (" + ampPart + chgPart + ").";

    let line3;
    if (isSwap) {
      const fTxt = fundingRatePct !== null
        ? "funding à " + (fundingRatePct >= 0 ? "+" : "") + formatFrNum(fundingRatePct, 4) + " % (échéance " + nextFundingParis + ")"
        : "funding indisponible";
      const oiTxt = oiUsd !== null
        ? "Open Interest de " + formatCompactUsd(oiUsd)
        : (oiContracts !== null ? "Open Interest de " + formatFrNum(oiContracts, 0) + " contrats" : "Open Interest non renseigné");
      const obTxt = orderBook.valid
        ? "carnet " + orderBook.dominance.toLowerCase() + " (" + Math.round(orderBook.bidPct) + " % Bid / " + Math.round(orderBook.askPct) + " % Ask)"
        : "carnet non disponible";
      line3 = "Côté dérivés OKX : " + fTxt + ", " + oiTxt + " et " + obTxt + ".";
    } else {
      const obTxt = orderBook.valid
        ? "Le carnet spot OKX montre un équilibre " + orderBook.dominance.toLowerCase() + " (" + Math.round(orderBook.bidPct) + " % Bid / " + Math.round(orderBook.askPct) + " % Ask)."
        : "Paire spot OKX sans funding ni Open Interest.";
      line3 = obTxt;
    }

    return {
      instId,
      symbol,
      isSwap,
      lastPrice: validPrice,
      change24hPct,
      amplitude24hPct,
      trends: { "4H": trend4H, "1H": trend1H, "15m": trend15m },
      alignment,
      alignmentClass,
      volume,
      volatility: { atrPct, amplitude24hPct, level: volatilityLevel, levelClass: volatilityClass },
      levels4H: { low: low4H, high: high4H, rangePositionPct },
      derivatives: {
        fundingRate,
        fundingRatePct,
        nextFundingParis,
        oiContracts,
        oiCcy,
        oiUsd,
        orderBook
      },
      summaryLines: [line1, line2, line3],
      updatedParis: formatParisHM(nowMs),
      disclaimer: DISCLAIMER_FR
    };
  }

  // =========================================================================
  // 5. SECTION C — DIAGNOSTIC EN DIRECT D'UNE POSITION EN COURS
  // =========================================================================
  function computePositionDiagnostic(rawPos, marketData, opts) {
    const p = rawPos || {};
    const m = marketData || {};
    const o = opts || {};
    const ceilingEur = Number.isFinite(Number(o.ceilingEur)) && Number(o.ceilingEur) > 0 ? Number(o.ceilingEur) : 100;

    const instId = String(p.instId || "").trim().toUpperCase();
    const symbol = symbolOf(instId);
    const side = String(p.side || "LONG").toUpperCase() === "SHORT" ? "SHORT" : "LONG";
    const dir = side === "SHORT" ? -1 : 1;

    const entry = Number(p.entry);
    const stop = Number(p.stop);
    const tp = Number(p.tp);
    const liq = Number(p.liq);
    const margin = Number(p.margin);
    const levRaw = Number(p.leverage);

    const validEntry = Number.isFinite(entry) && entry > 0 ? entry : null;
    const validStop = Number.isFinite(stop) && stop > 0 ? stop : null;
    const validTp = Number.isFinite(tp) && tp > 0 ? tp : null;
    const validLiq = Number.isFinite(liq) && liq > 0 ? liq : null;
    const validMargin = Number.isFinite(margin) && margin > 0 ? margin : null;
    const leverage = Number.isFinite(levRaw) && levRaw > 0 ? levRaw : 1;
    const notionalUsdc = validMargin !== null ? validMargin * leverage : null;

    const lastPxRaw = Number(m.lastPrice);
    const lastPrice = Number.isFinite(lastPxRaw) && lastPxRaw > 0 ? lastPxRaw : null;

    // Gain / perte latent (USDC & ROE % sur marge)
    let priceDeltaPct = null;
    let roePct = null;
    let pnlUsdc = null;
    if (validEntry !== null && lastPrice !== null) {
      priceDeltaPct = dir * ((lastPrice - validEntry) / validEntry) * 100;
      roePct = priceDeltaPct * leverage;
      if (notionalUsdc !== null) {
        pnlUsdc = notionalUsdc * (priceDeltaPct / 100);
      }
    }

    // Distances clés (% par rapport au prix actuel ; positif = marge restante avant le niveau)
    let distStopPct = null;
    let stopAlert = "none";
    if (validStop !== null && lastPrice !== null) {
      distStopPct = dir * ((lastPrice - validStop) / lastPrice) * 100;
      if (distStopPct <= 1.5) stopAlert = "danger";
      else if (distStopPct <= 3.5) stopAlert = "warn";
      else stopAlert = "ok";
    }

    let distLiqPct = null;
    let liqAlert = "none";
    if (validLiq !== null && lastPrice !== null) {
      distLiqPct = dir * ((lastPrice - validLiq) / lastPrice) * 100;
      if (distLiqPct <= 3.0) liqAlert = "danger";
      else if (distLiqPct <= 6.0) liqAlert = "warn";
      else liqAlert = "ok";
    }

    let distTpPct = null;
    if (validTp !== null && lastPrice !== null) {
      distTpPct = dir * ((validTp - lastPrice) / lastPrice) * 100;
    }

    // Coût estimé du funding / 8 h et / 24 h (négatif = payé, positif = reçu)
    const fRaw = Number(m.fundingRate);
    const fundingRate = Number.isFinite(fRaw) ? fRaw : null;
    let funding8hUsdc = null;
    let funding24hUsdc = null;
    let fundingDirection = "n.d.";
    if (fundingRate !== null && notionalUsdc !== null) {
      // Sur perpétuels OKX : taux > 0 => les longs paient les shorts
      funding8hUsdc = -dir * notionalUsdc * fundingRate;
      if (Math.abs(funding8hUsdc) < 1e-9) funding8hUsdc = 0;
      funding24hUsdc = funding8hUsdc * 3;
      fundingDirection = funding8hUsdc < 0 ? "payé" : (funding8hUsdc > 0 ? "reçu" : "neutre");
    }

    // Alignement marché (15m / 1H / 4H) vs sens de la position
    const trends = {
      "4H": (m.trends && m.trends["4H"]) || "Neutre",
      "1H": (m.trends && m.trends["1H"]) || "Neutre",
      "15m": (m.trends && m.trends["15m"]) || "Neutre"
    };
    const expected = side === "LONG" ? "Haussier" : "Baissier";
    const opposite = side === "LONG" ? "Baissier" : "Haussier";
    const tfArr = [trends["4H"], trends["1H"], trends["15m"]];
    const alignedCount = tfArr.filter((t) => t === expected).length;
    const againstCount = tfArr.filter((t) => t === opposite).length;

    let marketAlignment = "Mitigé";
    let marketAlignmentClass = "warn";
    if (alignedCount >= 2 && againstCount === 0) {
      marketAlignment = "Dans le sens";
      marketAlignmentClass = "bull";
    } else if (againstCount >= 2 && alignedCount === 0) {
      marketAlignment = "À contre-tendance";
      marketAlignmentClass = "bear";
    }

    // Risque au stop face au plafond 100 €
    let riskUsdc = null;
    let riskPctOfCeiling = null;
    let riskStatus = "Stop ou marge manquant";
    let riskStatusClass = "warn";
    if (notionalUsdc !== null && validEntry !== null && validStop !== null) {
      riskUsdc = notionalUsdc * (Math.abs(validEntry - validStop) / validEntry);
      riskPctOfCeiling = (riskUsdc / ceilingEur) * 100;
      if (riskUsdc > ceilingEur) {
        riskStatus = "Hors plafond";
        riskStatusClass = "bear";
      } else if (riskUsdc >= ceilingEur * 0.8) {
        riskStatus = "À surveiller";
        riskStatusClass = "warn";
      } else {
        riskStatus = "Dans le cadre";
        riskStatusClass = "bull";
      }
    }

    return {
      instId,
      symbol,
      side,
      entry: validEntry,
      stop: validStop,
      tp: validTp,
      liq: validLiq,
      margin: validMargin,
      leverage,
      notionalUsdc,
      lastPrice,
      priceDeltaPct,
      roePct,
      pnlUsdc,
      distStopPct,
      stopAlert,
      distLiqPct,
      liqAlert,
      distTpPct,
      fundingRate,
      funding8hUsdc,
      funding24hUsdc,
      fundingDirection,
      nextFundingParis: m.nextFundingTime ? formatParisHM(m.nextFundingTime) : "—",
      trends,
      marketAlignment,
      marketAlignmentClass,
      riskUsdc,
      riskPctOfCeiling,
      riskStatus,
      riskStatusClass,
      ceilingEur,
      disclaimer: DISCLAIMER_FR
    };
  }

  // =========================================================================
  // 6. SECTION B — VUE GLOBALE « SANTÉ DU PORTEFEUILLE »
  // =========================================================================
  function computePortfolioHealth(diagnostics, opts) {
    const list = Array.isArray(diagnostics) ? diagnostics.filter(Boolean) : [];
    const o = opts || {};
    const ceilingEur = Number.isFinite(Number(o.ceilingEur)) && Number(o.ceilingEur) > 0 ? Number(o.ceilingEur) : 100;

    if (list.length === 0) {
      return {
        positionCount: 0,
        longCount: 0,
        shortCount: 0,
        totalMarginUsdc: 0,
        totalNotionalUsdc: 0,
        totalPnlUsdc: 0,
        totalRiskUsdc: 0,
        riskPctOfCeiling: 0,
        riskStatus: "Aucune position",
        riskStatusClass: "neutral",
        funding8hUsdc: 0,
        funding24hUsdc: 0,
        missingStopCount: 0,
        correlationNotes: ["Aucune position enregistrée en local sur cet appareil."],
        ceilingEur,
        disclaimer: DISCLAIMER_FR
      };
    }

    let longCount = 0;
    let shortCount = 0;
    let totalMarginUsdc = 0;
    let totalNotionalUsdc = 0;
    let totalPnlUsdc = 0;
    let hasPnl = false;
    let totalRiskUsdc = 0;
    let missingStopCount = 0;
    let funding8hUsdc = 0;
    let funding24hUsdc = 0;

    for (const d of list) {
      if (d.side === "SHORT") shortCount++;
      else longCount++;
      if (Number.isFinite(d.margin)) totalMarginUsdc += d.margin;
      if (Number.isFinite(d.notionalUsdc)) totalNotionalUsdc += d.notionalUsdc;
      if (Number.isFinite(d.pnlUsdc)) { totalPnlUsdc += d.pnlUsdc; hasPnl = true; }
      if (Number.isFinite(d.riskUsdc)) totalRiskUsdc += d.riskUsdc;
      else missingStopCount++;
      if (Number.isFinite(d.funding8hUsdc)) funding8hUsdc += d.funding8hUsdc;
      if (Number.isFinite(d.funding24hUsdc)) funding24hUsdc += d.funding24hUsdc;
    }

    const riskPctOfCeiling = (totalRiskUsdc / ceilingEur) * 100;
    let riskStatus = "Dans le cadre";
    let riskStatusClass = "bull";
    if (totalRiskUsdc > ceilingEur) {
      riskStatus = "Hors plafond";
      riskStatusClass = "bear";
    } else if (totalRiskUsdc >= ceilingEur * 0.8 || missingStopCount > 0) {
      riskStatus = "À surveiller";
      riskStatusClass = "warn";
    }

    const correlationNotes = [];
    if (longCount >= 2) {
      correlationNotes.push(longCount + " positions longues simultanées (exposition corrélée à la hausse).");
    }
    if (shortCount >= 2) {
      correlationNotes.push(shortCount + " positions courtes simultanées (exposition corrélée à la baisse).");
    }
    if (list.length >= 2 && totalRiskUsdc > 0) {
      const top = list
        .filter((d) => Number.isFinite(d.riskUsdc))
        .sort((a, b) => b.riskUsdc - a.riskUsdc)[0];
      if (top && (top.riskUsdc / totalRiskUsdc) > 0.7) {
        const sharePct = Math.round((top.riskUsdc / totalRiskUsdc) * 100);
        correlationNotes.push("Concentration du risque : " + top.symbol + " représente " + sharePct + " % du risque cumulé au stop.");
      }
    }
    if (missingStopCount > 0) {
      correlationNotes.push(missingStopCount + " position(s) sans stop ou sans marge renseignée.");
    }
    if (correlationNotes.length === 0) {
      correlationNotes.push("Exposition individuelle sans cumul directionnel multiple.");
    }

    return {
      positionCount: list.length,
      longCount,
      shortCount,
      totalMarginUsdc,
      totalNotionalUsdc,
      totalPnlUsdc: hasPnl ? totalPnlUsdc : null,
      totalRiskUsdc,
      riskPctOfCeiling,
      riskStatus,
      riskStatusClass,
      funding8hUsdc,
      funding24hUsdc,
      missingStopCount,
      correlationNotes,
      ceilingEur,
      disclaimer: DISCLAIMER_FR
    };
  }

  // =========================================================================
  // 7. EXPORTS TEXTE 1-CLIC (POUR JOURNAL OU PARTAGE DANS LE CHAT)
  // =========================================================================
  function formatCryptoAnalysisText(analysis, nowMs) {
    if (!analysis) return "";
    const ts = formatParisDateTime(Number.isFinite(Number(nowMs)) ? Number(nowMs) : Date.now());
    const lines = [
      "=== PRISM · Fiche d'analyse " + analysis.instId + " (" + ts + ") ===",
      "Prix OKX : " + formatSmartPrice(analysis.lastPrice) + (analysis.change24hPct !== null ? " (" + (analysis.change24hPct >= 0 ? "+" : "") + formatFrNum(analysis.change24hPct, 2) + " % / 24h)" : ""),
      "Structure : 4H " + analysis.trends["4H"] + " | 1H " + analysis.trends["1H"] + " | 15m " + analysis.trends["15m"] + " — Alignement : " + analysis.alignment,
      "Volume 15m : " + (analysis.volume.ratio !== null ? formatFrNum(analysis.volume.ratio, 2) + "× moy. 20 (" + analysis.volume.label + ")" : "Indisponible"),
      "Volatilité : " + analysis.volatility.level + (analysis.volatility.amplitude24hPct !== null ? " (amplitude 24h " + formatFrNum(analysis.volatility.amplitude24hPct, 1) + " %)" : ""),
      "Range 4H observé : " + formatSmartPrice(analysis.levels4H.low) + " à " + formatSmartPrice(analysis.levels4H.high) + (analysis.levels4H.rangePositionPct !== null ? " (" + Math.round(analysis.levels4H.rangePositionPct) + " % du range)" : "")
    ];
    if (analysis.isSwap) {
      const fStr = analysis.derivatives.fundingRatePct !== null
        ? (analysis.derivatives.fundingRatePct >= 0 ? "+" : "") + formatFrNum(analysis.derivatives.fundingRatePct, 4) + " % (échéance " + analysis.derivatives.nextFundingParis + ")"
        : "n.d.";
      const oiStr = analysis.derivatives.oiUsd !== null ? formatCompactUsd(analysis.derivatives.oiUsd) : "n.d.";
      lines.push("Dérivés OKX : Funding " + fStr + " | Open Interest " + oiStr);
    }
    if (analysis.derivatives.orderBook && analysis.derivatives.orderBook.valid) {
      const ob = analysis.derivatives.orderBook;
      lines.push("Carnet OKX : " + ob.dominance + " (" + Math.round(ob.bidPct) + " % Bid / " + Math.round(ob.askPct) + " % Ask)");
    }
    lines.push("Synthèse :");
    for (const s of (analysis.summaryLines || [])) lines.push("- " + s);
    lines.push("Note : " + DISCLAIMER_FR);
    return lines.join("\n");
  }

  function formatPositionDiagnosticText(diag, portfolio, nowMs) {
    if (!diag) return "";
    const ts = formatParisDateTime(Number.isFinite(Number(nowMs)) ? Number(nowMs) : Date.now());
    const pnlStr = diag.pnlUsdc !== null
      ? (diag.pnlUsdc >= 0 ? "+" : "") + formatFrNum(diag.pnlUsdc, 2) + " USDC (" + (diag.roePct >= 0 ? "+" : "") + formatFrNum(diag.roePct, 2) + " % ROE)"
      : (diag.roePct !== null ? (diag.roePct >= 0 ? "+" : "") + formatFrNum(diag.roePct, 2) + " % ROE" : "n.d.");
    const fStr = diag.funding8hUsdc !== null
      ? (diag.funding8hUsdc >= 0 ? "+" : "") + formatFrNum(diag.funding8hUsdc, 2) + " USDC / 8h (" + diag.fundingDirection + ")"
      : "n.d.";
    const riskStr = diag.riskUsdc !== null
      ? formatFrNum(diag.riskUsdc, 2) + " USDC / " + diag.ceilingEur + " € (" + diag.riskStatus + ")"
      : diag.riskStatus;

    const lines = [
      "=== PRISM · Diagnostic position " + diag.instId + " " + diag.side + " (" + ts + ") ===",
      "Entrée : " + formatSmartPrice(diag.entry) + " | Prix OKX : " + formatSmartPrice(diag.lastPrice) + " | Levier : " + formatFrNum(diag.leverage, 1) + "×",
      "Latent : " + pnlStr,
      "Distances : Stop " + (diag.distStopPct !== null ? formatFrNum(diag.distStopPct, 2) + " %" : "non défini")
        + " | Liq. " + (diag.distLiqPct !== null ? formatFrNum(diag.distLiqPct, 2) + " %" : "non définie")
        + " | Objectif " + (diag.distTpPct !== null ? formatFrNum(diag.distTpPct, 2) + " %" : "non défini"),
      "Funding estimé : " + fStr,
      "Alignement marché : " + diag.marketAlignment + " (4H " + diag.trends["4H"] + " | 1H " + diag.trends["1H"] + " | 15m " + diag.trends["15m"] + ")",
      "Risque au stop : " + riskStr
    ];

    if (portfolio && portfolio.positionCount > 0) {
      lines.push(
        "Santé portefeuille (" + portfolio.positionCount + " pos.) : Marge " + formatFrNum(portfolio.totalMarginUsdc, 2)
        + " USDC | Risque cumulé " + formatFrNum(portfolio.totalRiskUsdc, 2) + " USDC (" + portfolio.riskStatus
        + ") | Funding 24h " + (portfolio.funding24hUsdc >= 0 ? "+" : "") + formatFrNum(portfolio.funding24hUsdc, 2) + " USDC"
      );
    }
    lines.push("Note : " + DISCLAIMER_FR);
    return lines.join("\n");
  }

  return {
    DISCLAIMER_FR,
    containsBannedSignalWords,
    formatParisHM,
    formatParisDateTime,
    formatFrNum,
    formatSmartPrice,
    formatCompactUsd,
    detectCandleTrend,
    calcAtrPct,
    calcVolumeRatio,
    parseOrderBookSummary,
    resolveBookCtMultiplier,
    classifyContractInst,
    computeCryptoAnalysis,
    computePositionDiagnostic,
    computePortfolioHealth,
    formatCryptoAnalysisText,
    formatPositionDiagnosticText
  };
}));
