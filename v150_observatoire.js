/* =========================================================================
 * PRISM Terminal v1.5 — Interface Observatoire & Labo / Académie
 * - 4 modules : Régime & Concentration de volatilité, Bêta & Écart au modèle BTC,
 *   Labo / Académie (Une bougie deux histoires + Anatomie du risque fictif),
 *   Studio Export PNG 1-clic « État observé du marché »
 * - Séparation stricte LIVE OKX vs SIMULATEUR FICTIF avec badge visible partout
 * - Fiche de traçabilité (ⓘ) sur chaque module
 * - 4 mentions conformité obligatoires mot à mot dans le pied de page
 * ========================================================================= */
(function () {
  "use strict";

  const OKX_REST = "https://www.okx.com/api/v5";

  // Appel réseau public OKX (lecture seule, sans clé) avec délai d'expiration et repli clair
  async function fetchWithTimeout(url, timeoutMs = 8000) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetch(url, { signal: controller.signal });
      if (!res.ok) throw new Error("L’API publique OKX a répondu avec une erreur (HTTP " + res.status + "). Données indisponibles pour le moment, réessayez plus tard.");
      return res;
    } catch (err) {
      if (err && err.name === "AbortError") {
        throw new Error("Délai dépassé : l’API publique OKX n’a pas répondu en " + Math.round(timeoutMs / 1000) + " s. Vérifiez votre connexion puis réessayez.");
      }
      if (err && /HTTP \d+/.test(err.message || "")) throw err;
      throw new Error("Connexion impossible à l’API publique OKX (erreur réseau). Vérifiez votre connexion puis réessayez.");
    } finally {
      clearTimeout(timer);
    }
  }
  const CORE = window.PRISM_V150_CORE;
  if (!CORE) return;

  const ASSETS_MAIN = [
    "BTC-USDT", "ETH-USDT", "SOL-USDT", "BNB-USDT",
    "XRP-USDT", "ADA-USDT", "AVAX-USDT", "LINK-USDT", "DOGE-USDT",
    "ENA-USDT", "SUI-USDT", "TON-USDT", "ARB-USDT", "PEPE-USDT"
  ];
  const ASSETS_ALTS = [
    "ETH-USDT", "SOL-USDT", "BNB-USDT",
    "XRP-USDT", "ADA-USDT", "AVAX-USDT", "LINK-USDT", "DOGE-USDT",
    "ENA-USDT", "SUI-USDT", "TON-USDT", "ARB-USDT", "PEPE-USDT"
  ];
  function optionsWith(list, current) {
    const l = list.slice();
    if (current && l.indexOf(current) === -1) l.unshift(current);
    return l;
  }
  function freeInputHtml(id) {
    return '<div class="v150-control-group v150-free"><label for="' + id + '">Autre paire OKX</label><div class="v150-free-row"><input type="text" id="' + id + '" inputmode="text" autocapitalize="characters" autocomplete="off" spellcheck="false" placeholder="Ex. ENA, HYPE, PEPE…"><button type="button" class="v150-btn" id="' + id + 'Ok">OK</button></div></div>';
  }

  // État strictement séparé entre flux LIVE OKX et SIMULATEUR FICTIF
  const liveState = {
    instId: "BTC-USDT",
    altId: "ETH-USDT",
    betaWindow: 30,
    withoutOneDay: false,
    volResult: null,
    betaResult: null,
    recent1HCandles: [],
    selectedCandleIdx: -1,
    liveSubCandles: null,
    loadingVol: false,
    loadingBeta: false,
    loadingSub: false,
    errorVol: null,
    errorBeta: null,
    errorSub: null
  };

  const fictifState = {
    labSubTab: "candle", // "candle" | "risk"
    candleSourceMode: "FICTIF", // "FICTIF" | "LIVE"
    candleStory: "A", // "A" | "B"
    candleMinute: 60,
    risk: {
      side: "long",
      capitalEur: 1000,
      riskBudgetEur: 10,
      exposureEur: 1000,
      leverage: 1,
      feePerSidePct: CORE.DEFAULT_FEE_PER_SIDE_PCT,
      slippagePct: 0.05,
      maintMarginRate: 0.005
    }
  };

  const uiState = {
    activeModule: "vol", // "vol" | "beta" | "lab" | "png"
    pngFormat: "16:9",   // "16:9" | "4:5" | "9:16"
    initialized: false
  };

  // -------------------------------------------------------------------------
  // Helpers DOM & Formatage
  // -------------------------------------------------------------------------
  function esc(str) {
    return String(str == null ? "" : str)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function fmtNum(v, dec) {
    if (!Number.isFinite(v)) return "Indisponible";
    return v.toFixed(dec == null ? 2 : dec).replace(".", ",");
  }

  function fmtSigned(v, dec, suffix) {
    if (!Number.isFinite(v)) return "Indisponible";
    const s = v > 0 ? "+" : "";
    return s + v.toFixed(dec == null ? 2 : dec).replace(".", ",") + (suffix || "");
  }

  // -------------------------------------------------------------------------
  // Client OKX public dédié (bougies closes uniquement par v150_core)
  // -------------------------------------------------------------------------
  function parseOkxRow(row) {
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

  async function fetchOkxCandlesRaw(instId, bar, pages) {
    const numPages = Math.max(1, Math.min(3, pages || 1));
    const url1 = OKX_REST + "/market/candles?instId=" + encodeURIComponent(instId) + "&bar=" + encodeURIComponent(bar) + "&limit=300";
    const r1 = await fetchWithTimeout(url1);
    const j1 = await r1.json();
    if (j1.code !== "0" || !Array.isArray(j1.data) || j1.data.length === 0) {
      if (j1.code === "51001" || j1.code === "51000" || (j1.code === "0" && Array.isArray(j1.data))) {
        throw new Error("Paire « " + instId + " » introuvable sur l’API publique OKX.");
      }
      throw new Error(j1.msg ? "Paire « " + instId + " » introuvable sur l’API publique OKX (" + j1.msg + ")." : "Erreur API publique OKX");
    }
    let rows = j1.data.map(parseOkxRow);

    for (let p = 1; p < numPages; p++) {
      if (rows.length === 0) break;
      const oldestMs = rows[rows.length - 1].time * 1000;
      const urlP = OKX_REST + "/market/history-candles?instId=" + encodeURIComponent(instId) + "&bar=" + encodeURIComponent(bar) + "&after=" + oldestMs + "&limit=300";
      try {
        const rp = await fetchWithTimeout(urlP);
        const jp = await rp.json();
        if (jp.code !== "0" || !Array.isArray(jp.data) || jp.data.length === 0) break;
        rows = rows.concat(jp.data.map(parseOkxRow));
      } catch (_) {
        break;
      }
    }
    return rows;
  }

  async function fetchOkx1mForHour(instId, hourStartSec) {
    // 1 seul appel OKX 1m : 60 barres entre hourStartSec et hourStartSec + 3600
    const afterMs = (hourStartSec + 3600) * 1000;
    const beforeMs = (hourStartSec - 60) * 1000;
    const url = OKX_REST + "/market/history-candles?instId=" + encodeURIComponent(instId) +
      "&bar=1m&after=" + afterMs + "&before=" + beforeMs + "&limit=65";
    const res = await fetchWithTimeout(url);
    const json = await res.json();
    if (json.code !== "0" || !Array.isArray(json.data)) {
      throw new Error(json.msg || "Erreur API OKX 1m");
    }
    const parsed = json.data.map(parseOkxRow)
      .filter(c => c.time >= hourStartSec && c.time < hourStartSec + 3600)
      .sort((a, b) => a.time - b.time);
    return parsed;
  }

  // -------------------------------------------------------------------------
  // Composant réutilisable : Badge LIVE / FICTIF & Fiche de traçabilité (ⓘ)
  // -------------------------------------------------------------------------
  function renderModeBadge(mode, extraStatus) {
    const isLive = mode === "LIVE";
    let html = '<span class="v150-mode-badge ' + (isLive ? "live" : "fictif") + '">' +
      (isLive ? "● LIVE OKX" : "◆ SIMULATEUR FICTIF") + "</span>";
    if (extraStatus && extraStatus !== "ok") {
      const cls = extraStatus === "insufficient" ? "err" : "warn";
      const lbl = extraStatus === "insufficient" ? "Données insuffisantes" :
        (extraStatus === "stale" ? "Données anciennes" :
          (extraStatus === "suspended" ? "Calcul suspendu" : "Données dégradées"));
      html += '<span class="v150-status-pill ' + cls + '">' + esc(lbl) + "</span>";
    }
    return html;
  }

  function renderTraceability(trace, horizonLabel, extraNotes) {
    if (!trace) return "";
    const statusMap = { ok: "OK", degraded: "Dégradé", insufficient: "Insuffisant", stale: "Périmé" };
    const st = statusMap[trace.status || "ok"] || "OK";
    const warningsHtml = (trace.warnings && trace.warnings.length > 0)
      ? '<div class="v150-warn-box" style="margin-top:8px">' + trace.warnings.map(w => esc(w)).join("<br>") + "</div>"
      : "";
    const extraHtml = extraNotes
      ? '<p style="margin:6px 0 0;color:var(--text-muted)">' + esc(extraNotes) + "</p>"
      : "";

    return '<details class="v150-trace-details">' +
      '<summary><span>ⓘ Traçabilité &amp; qualité des données</span><span>' + esc(trace.source) + ' · ' + esc(trace.methodVersion) + '</span></summary>' +
      '<div class="v150-trace-grid">' +
      '<div class="v150-trace-item"><span>Source / Mode</span><strong>' + esc(trace.source) + " (" + esc(trace.mode) + ")</strong></div>" +
      '<div class="v150-trace-item"><span>Horizon / Résolution</span><strong>' + esc(horizonLabel || trace.bar) + "</strong></div>" +
      '<div class="v150-trace-item"><span>Observations closes (n / N)</span><strong>' + esc(trace.n) + " / " + esc(trace.N) + "</strong></div>" +
      '<div class="v150-trace-item"><span>Dernière clôture (Paris)</span><strong>' + esc(trace.lastCloseParis) + "</strong></div>" +
      '<div class="v150-trace-item"><span>Dernière clôture (UTC)</span><strong>' + esc(trace.lastCloseUtc) + "</strong></div>" +
      '<div class="v150-trace-item"><span>Âge / Trous / Plates</span><strong>' + esc(trace.ageLabel) + " · " + esc(trace.gaps) + " trou(s) · " + esc(trace.flatBars) + " plate(s)</strong></div>" +
      '<div class="v150-trace-item"><span>État / Version méthode</span><strong>' + esc(st) + " · " + esc(trace.methodVersion) + "</strong></div>" +
      "</div>" + warningsHtml + extraHtml + "</details>";
  }

  // -------------------------------------------------------------------------
  // MODULE 1 : Régime & Concentration de volatilité (LIVE OKX)
  // -------------------------------------------------------------------------
  async function loadVolatilityModule() {
    liveState.loadingVol = true;
    liveState.errorVol = null;
    renderActiveModule();
    try {
      // 2 pages 1H (~500-600 bougies ≈ 20-25 jours pour même heure UTC) + 1 page 1D (~300 jours)
      const [raw1H, raw1D] = await Promise.all([
        fetchOkxCandlesRaw(liveState.instId, "1H", 2),
        fetchOkxCandlesRaw(liveState.instId, "1D", 1)
      ]);
      const res = CORE.computeVolatilityRegime(raw1H, raw1D, { source: "OKX (public)", mode: "LIVE" });
      liveState.volResult = res;
      liveState.recent1HCandles = res.validation1H.candles.slice(-24);
      if (liveState.recent1HCandles.length > 0 && liveState.selectedCandleIdx < 0) {
        liveState.selectedCandleIdx = liveState.recent1HCandles.length - 1;
      }
    } catch (err) {
      liveState.errorVol = err && err.message ? err.message : "Impossible de joindre l’API publique OKX.";
    } finally {
      liveState.loadingVol = false;
      renderActiveModule();
    }
  }

  function buildVarianceClockSvg(vc) {
    if (!vc || vc.status !== "ok" || !vc.bars.length) {
      return '<div class="v150-warn-box">Horloge de variance indisponible (' + esc(vc && vc.reason ? vc.reason : "données insuffisantes") + ").</div>";
    }
    const W = 680;
    const H = 200;
    const padL = 44;
    const padR = 14;
    const padT = 18;
    const padB = 34;
    const innerW = W - padL - padR;
    const innerH = H - padT - padB;
    const maxW = Math.max(10, ...vc.bars.map(b => b.weightPct));
    const step = innerW / vc.bars.length;
    const barW = Math.max(6, step - 4);

    let svg = '<svg viewBox="0 0 ' + W + " " + H + '" role="img" aria-label="Horloge de variance sur 24 bougies horaires closes">';
    // Lignes repères
    [0, 0.5, 1].forEach(frac => {
      const val = maxW * frac;
      const y = padT + innerH * (1 - frac);
      svg += '<line x1="' + padL + '" y1="' + y.toFixed(1) + '" x2="' + (W - padR) + '" y2="' + y.toFixed(1) + '" stroke="var(--border)" stroke-dasharray="3 3"/>';
      svg += '<text x="' + (padL - 6) + '" y="' + (y + 4).toFixed(1) + '" text-anchor="end" font-size="10">' + val.toFixed(0) + '%</text>';
    });

    vc.bars.forEach((b, idx) => {
      const x = padL + idx * step + 2;
      const h = (b.weightPct / maxW) * innerH;
      const y = padT + innerH - h;
      const fill = b.weightPct >= 15 ? "var(--amber)" : "var(--accent)";
      svg += '<rect x="' + x.toFixed(1) + '" y="' + y.toFixed(1) + '" width="' + barW.toFixed(1) + '" height="' + Math.max(1, h).toFixed(1) + '" rx="2" fill="' + fill + '">' +
        "<title>" + esc(b.labelUtc) + " UTC · " + fmtNum(b.weightPct, 1) + " % de la variance 24h (rendement " + fmtSigned(b.rPct, 2, " %") + ")</title></rect>";
      if (idx % 3 === 0 || idx === vc.bars.length - 1) {
        svg += '<text x="' + (x + barW / 2).toFixed(1) + '" y="' + (H - 12) + '" text-anchor="middle" font-size="10">' + esc(b.labelUtc) + "</text>";
      }
    });
    svg += "</svg>";
    return svg;
  }

  function renderVolatilityPanel() {
    const r = liveState.volResult;
    const overallStatus = r ? r.validation1H.status : "ok";
    const assetOpts = optionsWith(ASSETS_MAIN, liveState.instId).map(a =>
      '<option value="' + esc(a) + '"' + (a === liveState.instId ? " selected" : "") + ">" + esc(a) + "</option>"
    ).join("");

    let bodyHtml = "";
    if (liveState.loadingVol) {
      bodyHtml = '<p class="v150-question">Chargement des bougies closes OKX (' + esc(liveState.instId) + ")…</p>";
    } else if (liveState.errorVol) {
      bodyHtml = '<div class="v150-warn-box">Erreur flux OKX : ' + esc(liveState.errorVol) + "</div>";
    } else if (r) {
      const vc = r.varianceClock;
      const intra = r.intradaySameHour;
      const trace1H = Object.assign({}, r.validation1H.trace, {
        status: r.validation1H.status,
        warnings: r.validation1H.warnings
      });

      bodyHtml =
        '<div class="v150-stats">' +
        '<div class="v150-stat"><small>ATR% (14 jours clos)</small><strong>' + (r.atr14Pct !== null ? fmtNum(r.atr14Pct, 2) + " %" : "Indisponible") + '</strong><span class="v150-stat-sub">Percentile hist. (hors cours) : ' + (r.atr14Percentile !== null ? fmtNum(r.atr14Percentile, 0) + "e (N=" + r.atr14HistN + ")" : "—") + "</span></div>" +
        '<div class="v150-stat"><small>Volatilité réalisée 24h (log)</small><strong>' + (vc.vr24hPct !== null ? fmtNum(vc.vr24hPct, 2) + " %" : "Indisponible") + '</strong><span class="v150-stat-sub">Horloge N_eq : ' + (vc.nEq !== null ? fmtNum(vc.nEq, 1) + " / 24 h (Top 3 : " + fmtNum(vc.top3SharePct, 0) + " %)" : "—") + "</span></div>" +
        '<div class="v150-stat"><small>Amplitude ' + esc(intra.windowLabelUtc || "00h→h UTC") + '</small><strong>' + (intra.currentRangePct !== null ? fmtNum(intra.currentRangePct, 2) + " %" : "Indisponible") + '</strong><span class="v150-stat-sub">Rang à heure UTC égale : ' + (intra.percentile !== null ? fmtNum(intra.percentile, 0) + "e (N=" + intra.N + " j)" : "N insuffisant") + "</span></div>" +
        "</div>" +
        '<figure class="v150-figure">' + buildVarianceClockSvg(vc) + "</figure>" +
        '<p class="v150-lesson"><strong>Lecture factuelle :</strong> Un N_eq proche de 24 indique une volatilité répartie sur toute la journée ; un N_eq bas (ex. ≤ 6) montre que quelques heures concentrent l’essentiel de la variance observée. Un percentile historique décrit le passé observé et n’est jamais une probabilité future.</p>' +
        '<details class="v150-trace-details"><summary><span>Calcul et limites</span><span>Formules v1.5</span></summary>' +
        '<p style="margin:6px 0 0;color:var(--text-muted)">ATR%_t = 100 × ATR14_t / C_t (Wilder sur bougies 1D closes). VR_24h = 100 × √(Σ r_i²) avec r_i = ln(C_i / C_{i-1}) sur 24 bougies 1H closes. Concentration : w_i = r_i² / Σr_j² et N_eq = 1 / Σw_i². Amplitude du jour comparée uniquement aux séances historiques arrêtées à la même heure UTC (00h → h UTC), percentile calculé hors observation courante avec gestion des égalités P(x) = 100 × (N_&lt;x + 0,5 N_=x) / N.</p></details>' +
        renderTraceability(trace1H, "1H (24h & historique même heure UTC) + 1D (ATR14)", "Bougies closes uniquement (confirm=1). Aucun remplissage des trous.");
    } else {
      bodyHtml = '<p class="v150-question">Cliquez sur « Actualiser OKX » pour charger les bougies closes.</p>';
    }

    return '<section class="v150-panel" aria-label="Régime et concentration de volatilité">' +
      '<div class="v150-panel-head"><h3>1 · Régime &amp; Concentration de volatilité</h3><div class="v150-badge-row">' + renderModeBadge("LIVE", overallStatus) + "</div></div>" +
      '<p class="v150-question">La volatilité observée sur les 24 dernières heures est-elle diffuse ou concentrée sur quelques bougies horaires ?</p>' +
      '<div class="v150-controls">' +
      '<div class="v150-control-group"><label for="v150VolAsset">Instrument (OKX Spot)</label><select id="v150VolAsset">' + assetOpts + "</select></div>" + freeInputHtml("v150VolFree") +
      '<button type="button" class="v150-btn primary" id="v150VolRefreshBtn">↻ Actualiser OKX</button>' +
      "</div>" +
      bodyHtml +
      "</section>";
  }

  // -------------------------------------------------------------------------
  // MODULE 2 : Bêta glissant & « Écart au modèle BTC » (LIVE OKX)
  // -------------------------------------------------------------------------
  async function loadBetaModule() {
    liveState.loadingBeta = true;
    liveState.errorBeta = null;
    renderActiveModule();
    try {
      const [rawAlt, rawBtc] = await Promise.all([
        fetchOkxCandlesRaw(liveState.altId, "1D", 1),
        fetchOkxCandlesRaw("BTC-USDT", "1D", 1)
      ]);
      liveState.betaResult = CORE.computeRollingBetaAndResidual(rawAlt, rawBtc, {
        bar: "1D",
        window: liveState.betaWindow,
        source: "OKX (public)",
        mode: "LIVE"
      });
    } catch (err) {
      liveState.errorBeta = err && err.message ? err.message : "Impossible de charger les séries OKX.";
    } finally {
      liveState.loadingBeta = false;
      renderActiveModule();
    }
  }

  function buildBetaScatterSvg(res, withoutOneDay) {
    if (!res || res.status !== "ok" || !res.points.length) {
      return '<div class="v150-warn-box">' + esc(res && res.reason ? res.reason : "Données insuffisantes pour le nuage de points.") + "</div>";
    }
    const W = 680;
    const H = 220;
    const padL = 48;
    const padR = 18;
    const padT = 16;
    const padB = 30;
    const innerW = W - padL - padR;
    const innerH = H - padT - padB;

    const allPts = res.points.concat([res.obsT]);
    const maxAbsX = Math.max(0.02, ...allPts.map(p => Math.abs(p.rB))) * 1.15;
    const maxAbsY = Math.max(0.02, ...allPts.map(p => Math.abs(p.rA))) * 1.15;
    const mapX = x => padL + ((x + maxAbsX) / (2 * maxAbsX)) * innerW;
    const mapY = y => padT + innerH - ((y + maxAbsY) / (2 * maxAbsY)) * innerH;

    let svg = '<svg viewBox="0 0 ' + W + " " + H + '" role="img" aria-label="Nuage des rendements quotidiens actif contre BTC">';
    // Axes 0
    svg += '<line x1="' + padL + '" y1="' + mapY(0).toFixed(1) + '" x2="' + (W - padR) + '" y2="' + mapY(0).toFixed(1) + '" stroke="var(--border)"/>';
    svg += '<line x1="' + mapX(0).toFixed(1) + '" y1="' + padT + '" x2="' + mapX(0).toFixed(1) + '" y2="' + (H - padB) + '" stroke="var(--border)"/>';

    // Droite de régression active
    const activeFit = (withoutOneDay && res.withoutOneDay && res.withoutOneDay.status === "ok")
      ? res.withoutOneDay
      : res.latest;
    if (activeFit && Number.isFinite(activeFit.beta) && Number.isFinite(activeFit.alpha)) {
      const x1 = -maxAbsX;
      const y1 = activeFit.alpha + activeFit.beta * x1;
      const x2 = maxAbsX;
      const y2 = activeFit.alpha + activeFit.beta * x2;
      svg += '<line x1="' + mapX(x1).toFixed(1) + '" y1="' + mapY(y1).toFixed(1) + '" x2="' + mapX(x2).toFixed(1) + '" y2="' + mapY(y2).toFixed(1) + '" stroke="var(--accent)" stroke-width="2"/>';
    }

    // Points de la fenêtre d'estimation
    const removedTime = res.withoutOneDay && res.withoutOneDay.removedPoint ? res.withoutOneDay.removedPoint.time : null;
    res.points.forEach(p => {
      const isRemoved = withoutOneDay && p.time === removedTime;
      const fill = isRemoved ? "var(--red)" : "var(--text-muted)";
      const opacity = isRemoved ? "0.35" : "0.75";
      svg += '<circle cx="' + mapX(p.rB).toFixed(1) + '" cy="' + mapY(p.rA).toFixed(1) + '" r="' + (isRemoved ? 5.5 : 3.5) + '" fill="' + fill + '" opacity="' + opacity + '">' +
        "<title>" + esc(p.dayUtc) + " · BTC " + fmtSigned(p.rBPct, 2, " %") + " · Actif " + fmtSigned(p.rAPct, 2, " %") + (isRemoved ? " (retirée)" : "") + "</title></circle>";
    });

    // Dernière observation hors-échantillon t
    const ot = res.obsT;
    svg += '<circle cx="' + mapX(ot.rB).toFixed(1) + '" cy="' + mapY(ot.rA).toFixed(1) + '" r="6" fill="var(--amber)" stroke="var(--bg)" stroke-width="1.5">' +
      "<title>Dernière séance close (" + esc(ot.dayUtc) + ") · BTC " + fmtSigned(ot.rBPct, 2, " %") + " · Actif " + fmtSigned(ot.rAPct, 2, " %") + "</title></circle>";

    svg += '<text x="' + (W / 2) + '" y="' + (H - 6) + '" text-anchor="middle" font-size="10">Rendement journalier BTC-USDT (ln) · Point orange = dernière séance hors-échantillon</text>';
    svg += "</svg>";
    return svg;
  }

  function renderBetaPanel() {
    const r = liveState.betaResult;
    const altOpts = optionsWith(ASSETS_ALTS, liveState.altId).map(a =>
      '<option value="' + esc(a) + '"' + (a === liveState.altId ? " selected" : "") + ">" + esc(a) + "</option>"
    ).join("");

    let bodyHtml = "";
    if (liveState.loadingBeta) {
      bodyHtml = '<p class="v150-question">Calcul de la régression hors-échantillon (' + esc(liveState.altId) + " vs BTC-USDT)…</p>";
    } else if (liveState.errorBeta) {
      bodyHtml = '<div class="v150-warn-box">Erreur flux OKX : ' + esc(liveState.errorBeta) + "</div>";
    } else if (r && r.status === "ok") {
      const useSans = liveState.withoutOneDay && r.withoutOneDay && r.withoutOneDay.status === "ok";
      const cur = useSans ? r.withoutOneDay : r.latest;
      const traceA = Object.assign({}, r.validationAsset.trace, {
        status: r.validationAsset.status,
        warnings: r.validationAsset.warnings
      });

      const removedNote = useSans && r.withoutOneDay.removedPoint
        ? "Séance retirée : " + r.withoutOneDay.removedPoint.dayUtc + " (BTC " + fmtSigned(r.withoutOneDay.removedPoint.rBPct, 2, " %") + ") · Δβ = " + fmtSigned(r.withoutOneDay.deltaBeta, 2, "")
        : "Fenêtre complète (" + r.N + " séances closes antérieures à t).";

      bodyHtml =
        '<div class="v150-stats">' +
        '<div class="v150-stat"><small>Bêta (β_{t-1}) &amp; Constante (α_{t-1})</small><strong>β = ' + fmtNum(cur.beta, 2) + '</strong><span class="v150-stat-sub">α = ' + fmtSigned(cur.alphaPct, 3, " %/j") + "</span></div>" +
        '<div class="v150-stat"><small>Qualité d’ajustement (R²)</small><strong>' + fmtNum(cur.r2 * 100, 1) + ' %</strong><span class="v150-stat-sub">N = ' + esc(useSans ? r.withoutOneDay.N : r.N) + " · Chocs BTC : +" + r.shockStats.positif + " / −" + r.shockStats.negatif + "</span></div>" +
        '<div class="v150-stat"><small>Écart au modèle BTC (ε_t)</small><strong>' + fmtSigned(cur.residualTPct, 2, " %") + '</strong><span class="v150-stat-sub">Séance ' + esc(r.obsT.dayUtc) + " (hors-échantillon)</span></div>" +
        "</div>" +
        '<figure class="v150-figure">' + buildBetaScatterSvg(r, useSans) + "</figure>" +
        '<p class="v150-lesson"><strong>Sensibilité :</strong> ' + esc(removedNote) + " " + esc(r.nonIndependenceNote) + "</p>" +
        '<details class="v150-trace-details"><summary><span>Calcul et limites</span><span>Formules v1.5</span></summary>' +
        '<p style="margin:6px 0 0;color:var(--text-muted)">Régression OLS sur rendements logarithmiques synchronisés antérieurs à t : β = Cov(r_A, r_B) / Var(r_B), α = mean(r_A) − β·mean(r_B), ε_t = r_{A,t} − α_{t-1} − β_{t-1}·r_{B,t}. Calcul suspendu si Var(r_B) ≈ 0. Les chocs BTC (|C_t − C_{t-1}| &gt; 2×ATR_{t-1}) sont strictement descriptifs. Un écart au modèle BTC ne constitue jamais un classement d’opportunités.</p></details>' +
        renderTraceability(traceA, "1D · Fenêtre " + r.window + " séances (synchronisée avec BTC-USDT)", r.nonIndependenceNote);
    } else if (r) {
      bodyHtml = '<div class="v150-warn-box">' + esc(r.reason || "Calcul impossible.") + "</div>";
    } else {
      bodyHtml = '<p class="v150-question">Cliquez sur « Calculer » pour charger les séries 1D closes.</p>';
    }

    return '<section class="v150-panel" aria-label="Bêta glissant et écart au modèle BTC">' +
      '<div class="v150-panel-head"><h3>2 · Bêta glissant &amp; « Écart au modèle BTC »</h3><div class="v150-badge-row">' + renderModeBadge("LIVE", r ? r.status : "ok") + "</div></div>" +
      '<p class="v150-question">Combien une seule journée extrême peut-elle déplacer le bêta glissant d’un actif face au BTC ?</p>' +
      '<div class="v150-controls">' +
      '<div class="v150-control-group"><label for="v150BetaAsset">Actif comparé à BTC-USDT</label><select id="v150BetaAsset">' + altOpts + "</select></div>" + freeInputHtml("v150BetaFree") +
      '<div class="v150-control-group"><label for="v150BetaWin">Fenêtre (séances closes)</label><select id="v150BetaWin"><option value="30"' + (liveState.betaWindow === 30 ? " selected" : "") + '>30 jours</option><option value="60"' + (liveState.betaWindow === 60 ? " selected" : "") + ">60 jours</option></select></div>" +
      '<button type="button" class="v150-btn" id="v150SansJourBtn" aria-pressed="' + (liveState.withoutOneDay ? "true" : "false") + '">✂ Sans une journée</button>' +
      '<button type="button" class="v150-btn primary" id="v150BetaRefreshBtn">↻ Actualiser</button>' +
      "</div>" +
      bodyHtml +
      "</section>";
  }

  // -------------------------------------------------------------------------
  // MODULE 3 : Espace Labo / Académie (gabarit Observatoire-v15.html)
  // -------------------------------------------------------------------------
  async function loadLiveSubCandles() {
    if (!liveState.recent1HCandles.length) {
      await loadVolatilityModule();
    }
    const idx = Math.max(0, Math.min(liveState.recent1HCandles.length - 1, liveState.selectedCandleIdx));
    const candle = liveState.recent1HCandles[idx];
    if (!candle) return;
    liveState.loadingSub = true;
    liveState.errorSub = null;
    renderActiveModule();
    try {
      const subs = await fetchOkx1mForHour(liveState.instId, candle.time);
      liveState.liveSubCandles = { candle, subs, stats: CORE.analyzeSubCandles(subs) };
      fictifState.candleMinute = subs.length || 60;
    } catch (err) {
      liveState.errorSub = err && err.message ? err.message : "Erreur lors de l’appel OKX 1m.";
    } finally {
      liveState.loadingSub = false;
      renderActiveModule();
    }
  }

  function buildCandleStoriesSvg(ohlc, subCandles, revealCount) {
    const W = 680;
    const H = 220;
    const padL = 56;
    const padR = 20;
    const padT = 18;
    const padB = 28;
    const innerH = H - padT - padB;

    const minP = ohlc.low;
    const maxP = ohlc.high;
    const span = Math.max(1e-9, maxP - minP);
    const mapY = p => padT + innerH - ((p - minP) / span) * innerH;

    let svg = '<svg viewBox="0 0 ' + W + " " + H + '" role="img" aria-label="Bougie horaire et trajectoire minute par minute">';
    // Repères High / Low
    svg += '<line x1="' + padL + '" y1="' + mapY(maxP).toFixed(1) + '" x2="' + (W - padR) + '" y2="' + mapY(maxP).toFixed(1) + '" stroke="var(--border)" stroke-dasharray="3 3"/>';
    svg += '<line x1="' + padL + '" y1="' + mapY(minP).toFixed(1) + '" x2="' + (W - padR) + '" y2="' + mapY(minP).toFixed(1) + '" stroke="var(--border)" stroke-dasharray="3 3"/>';
    svg += '<text x="' + (padL - 6) + '" y="' + (mapY(maxP) + 4).toFixed(1) + '" text-anchor="end" font-size="10">' + fmtNum(maxP, 2) + "</text>";
    svg += '<text x="' + (padL - 6) + '" y="' + (mapY(minP) + 4).toFixed(1) + '" text-anchor="end" font-size="10">' + fmtNum(minP, 2) + "</text>";

    // Silhouette de la bougie 1H à gauche
    const cx = padL + 36;
    const bodyTop = mapY(Math.max(ohlc.open, ohlc.close));
    const bodyBot = mapY(Math.min(ohlc.open, ohlc.close));
    const up = ohlc.close >= ohlc.open;
    const cColor = up ? "var(--green)" : "var(--red)";
    svg += '<line x1="' + cx + '" y1="' + mapY(maxP).toFixed(1) + '" x2="' + cx + '" y2="' + mapY(minP).toFixed(1) + '" stroke="' + cColor + '" stroke-width="2"/>';
    svg += '<rect x="' + (cx - 12) + '" y="' + bodyTop.toFixed(1) + '" width="24" height="' + Math.max(3, bodyBot - bodyTop).toFixed(1) + '" fill="' + cColor + '" rx="2"/>';
    svg += '<text x="' + cx + '" y="' + (H - 8) + '" text-anchor="middle" font-size="10">Bougie 1H</text>';

    // Trajectoire 1m à droite
    const startX = padL + 90;
    const pathW = W - padR - startX;
    const count = Math.max(1, Math.min(subCandles.length, revealCount));
    const pts = [];
    for (let i = 0; i < count; i++) {
      const x = startX + (i / Math.max(1, subCandles.length - 1)) * pathW;
      const y = mapY(subCandles[i].close);
      pts.push(x.toFixed(1) + "," + y.toFixed(1));
    }
    if (pts.length > 1) {
      svg += '<polyline fill="none" stroke="var(--accent)" stroke-width="2.2" points="' + pts.join(" ") + '"/>';
    }
    const lastPt = subCandles[count - 1];
    if (lastPt) {
      const lx = startX + ((count - 1) / Math.max(1, subCandles.length - 1)) * pathW;
      svg += '<circle cx="' + lx.toFixed(1) + '" cy="' + mapY(lastPt.close).toFixed(1) + '" r="4.5" fill="var(--amber)"/>';
    }
    svg += '<text x="' + (startX + pathW / 2).toFixed(1) + '" y="' + (H - 8) + '" text-anchor="middle" font-size="10">Trajectoire 1 minute révélée : ' + count + " / " + subCandles.length + " min</text>";
    svg += "</svg>";
    return svg;
  }

  function renderLabCandleSub() {
    const isLiveMode = fictifState.candleSourceMode === "LIVE";
    let ohlc;
    let subs;
    let stats;
    let traceObj;

    if (isLiveMode) {
      const live = liveState.liveSubCandles;
      if (live && live.subs && live.subs.length >= 2) {
        ohlc = live.candle;
        subs = live.subs;
        stats = live.stats;
        const ts = CORE.formatParisAndUtc(live.candle.time + 3600);
        traceObj = {
          source: "OKX (1 appel 1m)",
          mode: "LIVE",
          bar: "1m",
          n: subs.length,
          N: 60,
          gaps: Math.max(0, 60 - subs.length),
          flatBars: 0,
          lastCloseParis: ts.paris,
          lastCloseUtc: ts.utc,
          ageLabel: "Bougie 1H sélectionnée",
          methodVersion: CORE.METHOD_VERSION,
          status: subs.length >= 50 ? "ok" : "degraded",
          warnings: []
        };
      }
    } else {
      const demo = CORE.buildFictiveCandleStories();
      const chosen = fictifState.candleStory === "A" ? demo.storyA : demo.storyB;
      ohlc = demo.ohlc;
      subs = chosen.subCandles;
      stats = chosen.stats;
      traceObj = {
        source: "Jeu pédagogique local (base 100)",
        mode: "FICTIF",
        bar: "1m (synthétique)",
        n: 60,
        N: 60,
        gaps: 0,
        flatBars: 0,
        lastCloseParis: "Donnée fictive",
        lastCloseUtc: "Donnée fictive",
        ageLabel: "Jeu fictif local",
        methodVersion: CORE.METHOD_VERSION,
        status: "ok",
        warnings: []
      };
    }

    const candleOptions = liveState.recent1HCandles.map((c, idx) => {
      const ts = CORE.formatParisAndUtc(c.time);
      return '<option value="' + idx + '"' + (idx === liveState.selectedCandleIdx ? " selected" : "") + ">" +
        esc(ts.paris) + " (O:" + fmtNum(c.open, 1) + " C:" + fmtNum(c.close, 1) + ")</option>";
    }).join("");

    let controlsHtml = '<div class="v150-controls">' +
      '<button type="button" class="v150-btn" id="v150CandleModeFictif" aria-pressed="' + (!isLiveMode ? "true" : "false") + '">◆ Jeu pédagogique FICTIF</button>' +
      '<button type="button" class="v150-btn" id="v150CandleModeLive" aria-pressed="' + (isLiveMode ? "true" : "false") + '">● Disséquer 1 bougie OKX (1 appel 1m)</button>';

    if (!isLiveMode) {
      controlsHtml +=
        '<button type="button" class="v150-btn" id="v150StoryABtn" aria-pressed="' + (fictifState.candleStory === "A" ? "true" : "false") + '">Histoire A (Bas d’abord)</button>' +
        '<button type="button" class="v150-btn" id="v150StoryBBtn" aria-pressed="' + (fictifState.candleStory === "B" ? "true" : "false") + '">Histoire B (Haut d’abord)</button>';
    } else {
      controlsHtml +=
        '<div class="v150-control-group"><label for="v150CandleSelect">Bougie 1H close (' + esc(liveState.instId) + ')</label><select id="v150CandleSelect">' + (candleOptions || "<option>Charger d’abord OKX</option>") + "</select></div>" +
        '<button type="button" class="v150-btn primary" id="v150DissectBtn">🔍 Disséquer (1 appel 1m)</button>';
    }
    controlsHtml += "</div>";

    let contentHtml = "";
    if (isLiveMode && liveState.loadingSub) {
      contentHtml = '<p class="v150-question">Chargement des 60 sous-bougies 1m depuis OKX…</p>';
    } else if (isLiveMode && liveState.errorSub) {
      contentHtml = '<div class="v150-warn-box">' + esc(liveState.errorSub) + "</div>";
    } else if (ohlc && subs && stats) {
      const maxMin = subs.length;
      const curMin = Math.max(2, Math.min(maxMin, fictifState.candleMinute));
      contentHtml =
        '<div class="v150-stats">' +
        '<div class="v150-stat"><small>Ordre des extrêmes</small><strong>' + esc(stats.order) + '</strong><span class="v150-stat-sub">Haut min ' + stats.highIdx + " · Bas min " + stats.lowIdx + "</span></div>" +
        '<div class="v150-stat"><small>Amplitude totale (H − L)</small><strong>' + fmtNum(stats.rangePct, 2) + ' %</strong><span class="v150-stat-sub">O ' + fmtNum(ohlc.open, 2) + " → C " + fmtNum(ohlc.close, 2) + "</span></div>" +
        '<div class="v150-stat"><small>Chemin parcouru / Mouvement net</small><strong>' + (stats.tortuosity !== null ? fmtNum(stats.tortuosity, 1) + "×" : "—") + '</strong><span class="v150-stat-sub">' + esc(stats.N) + " sous-bougies 1m</span></div>" +
        "</div>" +
        '<figure class="v150-figure">' + buildCandleStoriesSvg(ohlc, subs, curMin) + "</figure>" +
        '<div class="v150-controls"><div class="v150-control-group"><label for="v150CandleMinSlider">Révéler la trajectoire minute par minute <output id="v150CandleMinOut">' + curMin + " / " + maxMin + ' min</output></label><input type="range" id="v150CandleMinSlider" min="2" max="' + maxMin + '" value="' + curMin + '"></div></div>' +
        '<p class="v150-lesson"><strong>Leçon :</strong> Une bougie OHLC résume quatre prix mais masque totalement l’ordre chronologique entre le plus haut et le plus bas. Deux parcours opposés produisent exactement le même dessin final.</p>' +
        '<details class="v150-trace-details"><summary><span>Calcul et limites</span><span>Méthode v1.5</span></summary>' +
        '<p style="margin:6px 0 0;color:var(--text-muted)">En mode FICTIF, les deux histoires A et B partagent exactement O=100, H=103, L=97,5, C=101,2. En mode LIVE OKX, un seul appel API 1m (60 barres) dissèque la bougie 1H sélectionnée sans surcharger le navigateur.</p></details>' +
        renderTraceability(traceObj, isLiveMode ? "1H disséquée en 1m (60 barres)" : "Bougie fictive base 100 (60 pas)", null);
    } else {
      contentHtml = '<p class="v150-question">Sélectionnez une bougie 1H close puis cliquez sur « Disséquer (1 appel 1m) ».</p>';
    }

    return '<div class="v150-panel-head"><h3>3A · Une bougie, deux histoires</h3><div class="v150-badge-row">' + renderModeBadge(isLiveMode ? "LIVE" : "FICTIF", "ok") + "</div></div>" +
      '<p class="v150-question">Une même bougie horaire peut-elle raconter deux trajets intrabougies opposés ?</p>' +
      controlsHtml + contentHtml;
  }

  function buildRiskShocksSvg(sim) {
    const W = 680;
    const H = 190;
    const padL = 62;
    const padR = 20;
    const padT = 18;
    const padB = 34;
    const innerW = W - padL - padR;
    const innerH = H - padT - padB;
    const zeroY = padT + innerH / 2;

    const maxAbs = Math.max(
      sim.riskBudgetEur * 1.5,
      sim.exposureEur * 0.12,
      ...sim.shocks.map(s => Math.abs(s.netPnlEur || 0))
    );

    let svg = '<svg viewBox="0 0 ' + W + " " + H + '" role="img" aria-label="Résultat simulé sur quatre chocs symétriques">';
    svg += '<line x1="' + padL + '" y1="' + zeroY.toFixed(1) + '" x2="' + (W - padR) + '" y2="' + zeroY.toFixed(1) + '" stroke="var(--border-strong)"/>';

    // Ligne du budget de perte (-riskBudgetEur)
    const budgetY = zeroY + (sim.riskBudgetEur / maxAbs) * (innerH / 2);
    svg += '<line x1="' + padL + '" y1="' + budgetY.toFixed(1) + '" x2="' + (W - padR) + '" y2="' + budgetY.toFixed(1) + '" stroke="var(--amber)" stroke-dasharray="4 3"/>';
    svg += '<text x="' + (W - padR) + '" y="' + (budgetY - 4).toFixed(1) + '" text-anchor="end" font-size="10" fill="var(--amber)">Budget −' + fmtNum(sim.riskBudgetEur, 0) + ' € (' + fmtNum(sim.riskBudgetPct, 2) + '%)</text>';

    const slotW = innerW / sim.shocks.length;
    const barW = Math.min(72, slotW * 0.48);

    sim.shocks.forEach((s, idx) => {
      const cx = padL + slotW * idx + slotW / 2;
      if (s.maintBreached) {
        svg += '<rect x="' + (cx - barW / 2).toFixed(1) + '" y="' + zeroY.toFixed(1) + '" width="' + barW.toFixed(1) + '" height="' + (innerH / 2 - 4).toFixed(1) + '" fill="var(--red-bg)" stroke="var(--red)" stroke-dasharray="4 2" rx="3"/>';
        svg += '<text x="' + cx.toFixed(1) + '" y="' + (zeroY + 26).toFixed(1) + '" text-anchor="middle" font-size="10" fill="var(--red)">Seuil franchi</text>';
      } else {
        const h = (Math.abs(s.netPnlEur) / maxAbs) * (innerH / 2);
        const y = s.netPnlEur >= 0 ? zeroY - h : zeroY;
        const fill = s.netPnlEur >= 0 ? "var(--green)" : "var(--red)";
        svg += '<rect x="' + (cx - barW / 2).toFixed(1) + '" y="' + y.toFixed(1) + '" width="' + barW.toFixed(1) + '" height="' + Math.max(2, h).toFixed(1) + '" fill="' + fill + '" rx="3"/>';
        const lblY = s.netPnlEur >= 0 ? y - 5 : y + h + 12;
        svg += '<text x="' + cx.toFixed(1) + '" y="' + lblY.toFixed(1) + '" text-anchor="middle" font-size="10">' + fmtSigned(s.netPnlEur, 1, " €") + "</text>";
      }
      svg += '<text x="' + cx.toFixed(1) + '" y="' + (H - 8) + '" text-anchor="middle" font-size="11">Choc ' + (s.shockPct > 0 ? "+" : "") + s.shockPct + "%</text>";
    });
    svg += "</svg>";
    return svg;
  }

  function renderLabRiskSub() {
    const r = fictifState.risk;
    const sim = CORE.simulateRiskAnatomy(r);
    const traceFictif = {
      source: "Simulateur pédagogique local (actif fictif base 100)",
      mode: "FICTIF",
      bar: "4 chocs symétriques (−10 / −5 / +5 / +10 %)",
      n: 4,
      N: 4,
      gaps: 0,
      flatBars: 0,
      lastCloseParis: "Donnée fictive",
      lastCloseUtc: "Donnée fictive",
      ageLabel: "Jeu fictif local",
      methodVersion: CORE.METHOD_VERSION,
      status: "ok",
      warnings: []
    };

    const warnHtml = sim.warnings.length
      ? '<div class="v150-warn-box">' + sim.warnings.map(w => esc(w)).join("<br>") + "</div>"
      : "";

    const rowsHtml = sim.shocks.map(s =>
      "<tr>" +
      "<td><strong>" + (s.shockPct > 0 ? "+" : "") + s.shockPct + " %</strong> (prix " + fmtNum(s.exitPrice, 2) + ")</td>" +
      "<td>" + (s.maintBreached ? '<span class="v150-shock-breach">Interrompu</span>' : fmtSigned(s.netPnlEur, 2, " €")) + "</td>" +
      "<td>" + (s.maintBreached ? '<span class="v150-shock-breach">—</span>' : fmtSigned(s.netPnlPctCapital, 2, " % cap.")) + "</td>" +
      "<td>" + esc(s.statusLabel) + "</td>" +
      "</tr>"
    ).join("");

    return '<div class="v150-panel-head"><h3>3B · Anatomie du risque &amp; liquidation (base 100)</h3><div class="v150-badge-row">' + renderModeBadge("FICTIF", "ok") + "</div></div>" +
      '<p class="v150-question">À exposition constante, qu’est-ce que le levier change vraiment : la perte ou la distance au seuil de maintenance ?</p>' +
      warnHtml +
      '<div class="v150-controls">' +
      '<div class="v150-control-group"><label for="v150RiskSide">Sens (fictif)</label><select id="v150RiskSide"><option value="long"' + (r.side === "long" ? " selected" : "") + '>Long (hausse)</option><option value="short"' + (r.side === "short" ? " selected" : "") + ">Short (baisse)</option></select></div>" +
      '<div class="v150-control-group"><label for="v150RiskCap">Capital (€)</label><input type="number" id="v150RiskCap" min="100" step="100" value="' + esc(r.capitalEur) + '"></div>' +
      '<div class="v150-control-group"><label for="v150RiskBudget">Budget perte (€ · ' + fmtNum(sim.riskBudgetPct, 2) + ' % cap.)</label><input type="number" id="v150RiskBudget" min="1" step="5" value="' + esc(r.riskBudgetEur) + '"></div>' +
      '<div class="v150-control-group"><label for="v150RiskExp">Exposition (€)</label><input type="number" id="v150RiskExp" min="50" step="100" value="' + esc(r.exposureEur) + '"></div>' +
      '<div class="v150-control-group"><label for="v150RiskLev">Levier fictif (cadre PRISM ≤ 1×) <output id="v150RiskLevOut">' + esc(r.leverage) + '×</output></label><input type="range" id="v150RiskLev" min="1" max="10" step="1" value="' + esc(r.leverage) + '"></div>' +
      '<div class="v150-control-group"><label for="v150RiskSlip">Glissement estimé par côté (%) <output id="v150RiskSlipOut">' + fmtNum(r.slippagePct, 2) + ' %</output></label><input type="range" id="v150RiskSlip" min="0" max="0.5" step="0.05" value="' + esc(r.slippagePct) + '"></div>' +
      "</div>" +
      '<div class="v150-stats">' +
      '<div class="v150-stat"><small>Marge initiale (exposition / levier)</small><strong>' + fmtNum(sim.initialMarginEur, 2) + ' €</strong><span class="v150-stat-sub">Seuil maintenance (' + fmtNum(sim.maintMarginRatePct, 2) + ' %) : ' + fmtNum(sim.maintMarginEur, 2) + " €</span></div>" +
      '<div class="v150-stat"><small>Frictions (0,06 %/côté + glissement aller-retour)</small><strong>' + fmtNum(sim.frictionsEur, 2) + ' €</strong><span class="v150-stat-sub">Frais A/R : ' + fmtNum(sim.feesRoundTripEur, 2) + " € · Glissement aller-retour (entrée + sortie) : " + fmtNum(sim.slippageEur, 2) + " €</span></div>" +
      '<div class="v150-stat"><small>Distance estimée au seuil (non exacte)</small><strong>' + fmtNum(sim.estMaintMovePct, 2) + ' %</strong><span class="v150-stat-sub">Repère fictif ≈ ' + fmtNum(sim.estMaintPrice, 2) + " (base 100)</span></div>" +
      "</div>" +
      '<figure class="v150-figure">' + buildRiskShocksSvg(sim) + "</figure>" +
      '<table class="v150-shock-table"><thead><tr><th>Choc symétrique</th><th>Résultat net (frais incl.)</th><th>% du capital</th><th>État pédagogique</th></tr></thead><tbody>' + rowsHtml + "</tbody></table>" +
      '<p class="v150-lesson"><strong>À retenir :</strong> ' + esc(sim.pedagogicalNotes[0]) + " " + esc(sim.pedagogicalNotes[1]) + "</p>" +
      '<details class="v150-trace-details"><summary><span>Calcul et limites</span><span>Modèle fictif v1.5</span></summary>' +
      '<p style="margin:6px 0 0;color:var(--text-muted)">' + esc(sim.pedagogicalNotes[2]) + " Frais alignés sur la référence PRISM : 0,06 % par côté (~0,12 % aller-retour) + glissement aller-retour (entrée + sortie) paramétrable, compté à l’entrée et à la sortie. Dès que le seuil de maintenance est franchi, la simulation interrompt le calcul du résultat final.</p></details>" +
      renderTraceability(traceFictif, "Actif fictif base 100 · 4 chocs symétriques", "Cadre PRISM : levier ≤ 1× et risque ≤ 1 %/trade.");
  }

  function renderLabPanel() {
    const isCandle = fictifState.labSubTab === "candle";
    return '<section class="v150-panel" aria-label="Espace Labo et Académie">' +
      '<div class="v150-subtabs">' +
      '<button type="button" class="v150-btn" id="v150LabSubCandle" aria-pressed="' + (isCandle ? "true" : "false") + '">🕯 Une bougie, deux histoires</button>' +
      '<button type="button" class="v150-btn" id="v150LabSubRisk" aria-pressed="' + (!isCandle ? "true" : "false") + '">⚖ Anatomie du risque &amp; liquidation (FICTIF)</button>' +
      "</div>" +
      (isCandle ? renderLabCandleSub() : renderLabRiskSub()) +
      "</section>";
  }

  // -------------------------------------------------------------------------
  // MODULE 4 : Export PNG 1-clic « État observé du marché » (100 % local)
  // -------------------------------------------------------------------------
  function getCanvasDims(format) {
    if (format === "4:5") return { w: 1080, h: 1350, label: "Instagram / X (4:5)" };
    if (format === "9:16") return { w: 1080, h: 1920, label: "TikTok / Shorts / Reels (9:16)" };
    return { w: 1920, h: 1080, label: "YouTube / Paysage (16:9)" };
  }

  function drawObservedStateCanvas(canvas) {
    if (!canvas) return;
    const dims = getCanvasDims(uiState.pngFormat);
    canvas.width = dims.w;
    canvas.height = dims.h;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const r = liveState.volResult;
    const hasLive = Boolean(r && r.validation1H && r.validation1H.candles.length > 0);
    const nowFmt = CORE.formatParisAndUtc(Math.floor(Date.now() / 1000));
    const pad = Math.round(dims.w * 0.055);
    const isPortrait = dims.h > dims.w;

    // Fond sombre PRISM
    ctx.fillStyle = "#0B111A";
    ctx.fillRect(0, 0, dims.w, dims.h);

    // Cadre subtil
    ctx.strokeStyle = "#24344B";
    ctx.lineWidth = 3;
    ctx.strokeRect(pad * 0.5, pad * 0.5, dims.w - pad, dims.h - pad);

    // En-tête
    ctx.fillStyle = "#5FA8FF";
    ctx.font = "700 " + (isPortrait ? 28 : 30) + "px ui-monospace, monospace";
    ctx.fillText("PRISM TRADING · OBSERVATOIRE v1.5", pad, pad + 32);

    ctx.fillStyle = "#E6EDF5";
    ctx.font = "700 " + (isPortrait ? 58 : 66) + "px system-ui, -apple-system, sans-serif";
    ctx.fillText("État observé du marché", pad, pad + (isPortrait ? 110 : 114));

    ctx.fillStyle = "#93A4B8";
    ctx.font = "500 " + (isPortrait ? 28 : 30) + "px ui-monospace, monospace";
    const metaLine = liveState.instId + " · Spot OKX (données publiques)" + (hasLive ? "" : " · DONNÉES INDISPONIBLES");
    ctx.fillText(metaLine, pad, pad + (isPortrait ? 158 : 162));

    // Horodatages Paris + UTC
    const obsParis = hasLive ? r.validation1H.trace.lastCloseParis : "Indisponible";
    const obsUtc = hasLive ? r.validation1H.trace.lastCloseUtc : "Indisponible";
    ctx.fillStyle = "#93A4B8";
    ctx.font = "400 " + (isPortrait ? 22 : 24) + "px ui-monospace, monospace";
    ctx.fillText("Dernière clôture observée : " + obsParis + " | " + obsUtc, pad, pad + (isPortrait ? 202 : 204));
    ctx.fillText("Carte générée le : " + nowFmt.paris + " | " + nowFmt.utc, pad, pad + (isPortrait ? 236 : 238));

    // Cartes métriques
    const metrics = hasLive ? [
      {
        label: "ATR% (14 jours clos)",
        value: r.atr14Pct !== null ? fmtNum(r.atr14Pct, 2) + " %" : "Indisponible",
        sub: r.atr14Percentile !== null ? "Rang hist. (hors cours) : " + fmtNum(r.atr14Percentile, 0) + "e (N=" + r.atr14HistN + ")" : "N insuffisant"
      },
      {
        label: "Volatilité réalisée 24h (log)",
        value: r.varianceClock.vr24hPct !== null ? fmtNum(r.varianceClock.vr24hPct, 2) + " %" : "Indisponible",
        sub: "24 bougies 1H closes"
      },
      {
        label: "Concentration (Horloge N_eq)",
        value: r.varianceClock.nEq !== null ? fmtNum(r.varianceClock.nEq, 1) + " / 24 h" : "Indisponible",
        sub: r.varianceClock.top3SharePct !== null ? "Top 3 heures : " + fmtNum(r.varianceClock.top3SharePct, 0) + " % de la variance" : "—"
      },
      {
        label: "Amplitude " + (r.intradaySameHour.windowLabelUtc || "00h→h UTC"),
        value: r.intradaySameHour.currentRangePct !== null ? fmtNum(r.intradaySameHour.currentRangePct, 2) + " %" : "Indisponible",
        sub: r.intradaySameHour.percentile !== null ? "Même heure UTC : " + fmtNum(r.intradaySameHour.percentile, 0) + "e (N=" + r.intradaySameHour.N + " j)" : "N insuffisant"
      }
    ] : [
      { label: "ATR% (14 jours)", value: "Indisponible", sub: "Actualisez l'onglet Volatilité" },
      { label: "Volatilité 24h", value: "Indisponible", sub: "Aucune donnée OKX chargée" },
      { label: "Horloge N_eq", value: "Indisponible", sub: "Aucune donnée fictive substituée" },
      { label: "Amplitude UTC", value: "Indisponible", sub: "—" }
    ];

    const cols = isPortrait ? 1 : 2;
    const gap = 24;
    const startY = pad + (isPortrait ? 280 : 280);
    const cardW = (dims.w - pad * 2 - gap * (cols - 1)) / cols;
    const cardH = isPortrait ? 170 : 185;

    metrics.forEach((m, i) => {
      const col = i % cols;
      const row = Math.floor(i / cols);
      const x = pad + col * (cardW + gap);
      const y = startY + row * (cardH + gap);

      ctx.fillStyle = "#152030";
      ctx.fillRect(x, y, cardW, cardH);
      ctx.strokeStyle = "#24344B";
      ctx.lineWidth = 2;
      ctx.strokeRect(x, y, cardW, cardH);

      ctx.fillStyle = "#93A4B8";
      ctx.font = "600 " + (isPortrait ? 24 : 24) + "px system-ui, -apple-system, sans-serif";
      ctx.fillText(m.label, x + 26, y + 46);

      ctx.fillStyle = "#E6EDF5";
      ctx.font = "700 " + (isPortrait ? 52 : 54) + "px ui-monospace, monospace";
      ctx.fillText(m.value, x + 26, y + 112);

      ctx.fillStyle = "#FFB454";
      ctx.font = "500 " + (isPortrait ? 22 : 22) + "px ui-monospace, monospace";
      ctx.fillText(m.sub, x + 26, y + 150);
    });

    // Pied de carte : signature & mentions obligatoires (zéro URL publique)
    const footY = dims.h - pad - (isPortrait ? 165 : 130);
    ctx.strokeStyle = "#24344B";
    ctx.beginPath();
    ctx.moveTo(pad, footY - 22);
    ctx.lineTo(dims.w - pad, footY - 22);
    ctx.stroke();

    ctx.fillStyle = "#77E1D1";
    ctx.font = "700 " + (isPortrait ? 30 : 30) + "px system-ui, -apple-system, sans-serif";
    ctx.fillText("Comprendre avant d'agir.   ·   0 VIP • 0 lien affilié • 0 signal", pad, footY + 18);

    ctx.fillStyle = "#93A4B8";
    ctx.font = "400 " + (isPortrait ? 20 : 21) + "px system-ui, -apple-system, sans-serif";
    ctx.fillText(CORE.MANDATORY_NOTICES[1], pad, footY + 58);
    ctx.fillText(CORE.MANDATORY_NOTICES[0], pad, footY + 90);
    ctx.fillText(CORE.MANDATORY_NOTICES[2], pad, footY + 122);
  }

  function renderPngPanel() {
    const dims = getCanvasDims(uiState.pngFormat);
    const hasLive = Boolean(liveState.volResult && liveState.volResult.validation1H.candles.length > 0);
    return '<section class="v150-panel" aria-label="Export PNG État observé du marché">' +
      '<div class="v150-panel-head"><h3>4 · Export PNG 1-clic « État observé du marché »</h3><div class="v150-badge-row">' + renderModeBadge("LIVE", hasLive ? "ok" : "insufficient") + "</div></div>" +
      '<p class="v150-question">Générez une carte horodatée 100 % locale (sans serveur ni URL publique) prête pour YouTube, X, Instagram et TikTok.</p>' +
      '<div class="v150-controls">' +
      '<button type="button" class="v150-btn" data-v150-fmt="16:9" aria-pressed="' + (uiState.pngFormat === "16:9" ? "true" : "false") + '">16:9 · YouTube</button>' +
      '<button type="button" class="v150-btn" data-v150-fmt="4:5" aria-pressed="' + (uiState.pngFormat === "4:5" ? "true" : "false") + '">4:5 · Instagram / X</button>' +
      '<button type="button" class="v150-btn" data-v150-fmt="9:16" aria-pressed="' + (uiState.pngFormat === "9:16" ? "true" : "false") + '">9:16 · TikTok / Shorts</button>' +
      '<button type="button" class="v150-btn primary" id="v150DownloadPngBtn">⬇ Télécharger PNG (' + esc(dims.w + "×" + dims.h) + ")</button>" +
      "</div>" +
      '<div class="v150-png-preview-wrap"><canvas id="v150ExportCanvas" aria-label="Aperçu de la carte État observé du marché"></canvas></div>' +
      '<p class="v150-lesson"><strong>Traçabilité intégrée :</strong> La carte inclut systématiquement la source OKX, l’heure de Paris + UTC, la fenêtre statistique, l’état des données et les mentions pédagogiques permanentes, sans aucune URL publique.</p>' +
      "</section>";
  }

  // -------------------------------------------------------------------------
  // Rendu global & gestion des événements
  // -------------------------------------------------------------------------
  function renderLegalFooter() {
    return '<footer class="v150-legal-footer" aria-label="Mentions légales et garde-fous PRISM">' +
      "<strong>Mentions obligatoires &amp; cadre PRISM Trading :</strong>" +
      "<ul>" + CORE.MANDATORY_NOTICES.map(n => "<li>" + esc(n) + "</li>").join("") + "</ul>" +
      "</footer>";
  }

  function renderActiveModule() {
    const root = document.getElementById("v150ObservatoireRoot");
    if (!root) return;

    const navItems = [
      { id: "vol", num: "01", title: "Volatilité & Horloge" },
      { id: "beta", num: "02", title: "Bêta & Écart BTC" },
      { id: "lab", num: "03", title: "Labo / Académie" },
      { id: "png", num: "04", title: "Export PNG" }
    ];

    const navHtml = '<nav class="v150-nav" aria-label="Modules Observatoire v1.5">' +
      navItems.map(it =>
        '<button type="button" class="v150-nav-btn" data-v150-mod="' + it.id + '" aria-pressed="' + (uiState.activeModule === it.id ? "true" : "false") + '">' +
        "<small>" + it.num + "</small>" + esc(it.title) + "</button>"
      ).join("") + "</nav>";

    let panelHtml = "";
    if (uiState.activeModule === "vol") panelHtml = renderVolatilityPanel();
    else if (uiState.activeModule === "beta") panelHtml = renderBetaPanel();
    else if (uiState.activeModule === "lab") panelHtml = renderLabPanel();
    else panelHtml = renderPngPanel();

    root.innerHTML =
      '<div class="v150-shell">' +
      '<div class="v150-header">' +
      '<div class="v150-title-wrap"><h2>Observatoire &amp; Labo PRISM · v1.6.0</h2><p>Observation factuelle, traçabilité complète et simulateurs pédagogiques · Zéro signal</p></div>' +
      '<button type="button" class="v150-btn v150-guide-toggle" id="v150GuideToggle" aria-expanded="' + (uiState.guideOpen ? "true" : "false") + '"><span class="v150-guide-badge" aria-hidden="true">?</span> Guide rapide (4 étapes)</button>' +
      "</div>" +
      navHtml +
      renderGuide() +
      panelHtml +
      renderLegalFooter() +
      "</div>";

    bindModuleEvents(root);
    bindGuide(root);

    if (uiState.activeModule === "png") {
      drawObservedStateCanvas(document.getElementById("v150ExportCanvas"));
    }
  }

  // Guide rapide (4 étapes) — parcours pédagogique, zéro signal
  const GUIDE_STEPS = [
    { mod: "vol", title: "Régime de volatilité", body: "La paire suit automatiquement la crypto affichée sur le graphique principal. Tu peux aussi taper n’importe quelle paire OKX en champ libre (ex. ENA, HYPE). Lecture en 10 secondes : l’ATR% donne l’amplitude moyenne récente, l’Horloge N_eq indique si la volatilité est concentrée sur quelques heures ou répartie, et l’Amplitude depuis 00h UTC situe la séance du jour." },
    { mod: "beta", title: "Corrélation & Bêta", body: "Mesure si un actif suit le Bitcoin ou évolue à part. Regarde toujours le nombre de points (N) et le R² avant d’interpréter : les fenêtres glissantes se chevauchent et ne sont pas indépendantes, un bêta seul ne suffit pas." },
    { mod: "lab", title: "Simulateur fictif (Cadre PRISM)", body: "Teste à froid une taille, un stop et un levier en mode FICTIF, avec frais réalistes (0,06 %/côté) et glissement aller-retour (entrée + sortie). Le cadre PRISM fixe le levier à ≤ 1× : c’est un entraînement pédagogique, sans aucun signal." },
    { mod: "png", title: "Export PNG horodaté", body: "Exporte une carte propre avec la source publique OKX, l’heure Paris/UTC et les mentions légales intégrées, pour tes notes ou ton journal." }
  ];
  function renderGuide() {
    if (!uiState.guideOpen) return "";
    const i = Math.max(0, Math.min(3, uiState.guideStep || 0));
    const st = GUIDE_STEPS[i];
    const dots = GUIDE_STEPS.map((g, k) => '<button type="button" class="v150-guide-step' + (k === i ? " is-active" : "") + '" data-v150-guide-step="' + k + '" aria-current="' + (k === i ? "step" : "false") + '">' + (k + 1) + ". " + esc(g.title) + "</button>").join("");
    return '<section class="v150-guide" aria-label="Guide rapide">' +
      '<div class="v150-guide-steps">' + dots + "</div>" +
      '<p class="v150-guide-count">Étape ' + (i + 1) + " / 4</p>" +
      '<h3>' + esc(st.title) + "</h3><p>" + esc(st.body) + "</p>" +
      '<div class="v150-guide-actions">' +
      '<button type="button" class="v150-btn" id="v150GuidePrev"' + (i === 0 ? " disabled" : "") + '>← Précédent</button>' +
      '<button type="button" class="v150-btn" id="v150GuideNext"' + (i === 3 ? " disabled" : "") + '>Suivant →</button>' +
      '<button type="button" class="v150-btn" id="v150GuideClose">Fermer le guide</button>' +
      "</div></section>";
  }
  function guideGo(step) {
    uiState.guideStep = Math.max(0, Math.min(3, step));
    uiState.activeModule = GUIDE_STEPS[uiState.guideStep].mod;
    renderActiveModule();
    if (uiState.activeModule === "vol" && !liveState.volResult && !liveState.loadingVol) loadVolatilityModule();
    else if (uiState.activeModule === "beta" && !liveState.betaResult && !liveState.loadingBeta) loadBetaModule();
  }
  function bindGuide(root) {
    const t = root.querySelector("#v150GuideToggle");
    if (t) t.addEventListener("click", () => { uiState.guideOpen = !uiState.guideOpen; if (uiState.guideOpen) guideGo(uiState.guideStep || 0); else renderActiveModule(); });
    const pv = root.querySelector("#v150GuidePrev"); if (pv) pv.addEventListener("click", () => guideGo((uiState.guideStep || 0) - 1));
    const nx = root.querySelector("#v150GuideNext"); if (nx) nx.addEventListener("click", () => guideGo((uiState.guideStep || 0) + 1));
    const cl = root.querySelector("#v150GuideClose"); if (cl) cl.addEventListener("click", () => { uiState.guideOpen = false; renderActiveModule(); });
    root.querySelectorAll("[data-v150-guide-step]").forEach(b => b.addEventListener("click", () => guideGo(Number(b.dataset.v150GuideStep))));
  }

  function bindFreeInput(root, id, onValid) {
    const input = root.querySelector("#" + id);
    const ok = root.querySelector("#" + id + "Ok");
    if (!input) return;
    const go = () => {
      const n = CORE.normalizeOkxInstId(input.value);
      if (!n) { input.setAttribute("aria-invalid", "true"); input.focus(); return; }
      onValid(n);
    };
    input.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); go(); } });
    if (ok) ok.addEventListener("click", go);
  }

  // Synchro automatique avec la crypto affichée sur le graphique principal
  let lastChartInst = null;
  function readChartInst() {
    const active = document.querySelector("#assetPills .pill.active");
    return active && active.dataset ? active.dataset.inst || null : null;
  }
  function syncWithChart() {
    const raw = readChartInst();
    if (!raw || raw === lastChartInst) return;
    lastChartInst = raw;
    const spot = CORE.chartInstToSpot(raw);
    if (!spot || spot === liveState.instId) return;
    liveState.manualInst = false;
    liveState.instId = spot;
    liveState.volResult = null;
    liveState.liveSubCandles = null;
    liveState.selectedCandleIdx = -1;
    liveState.recent1HCandles = [];
    const obsVisible = document.getElementById("v150ObservatoireRoot");
    if (obsVisible && obsVisible.offsetParent !== null && uiState.activeModule === "vol") loadVolatilityModule();
    else renderActiveModule();
  }
  function initChartSync() {
    const pills = document.getElementById("assetPills");
    if (pills && typeof MutationObserver === "function") {
      new MutationObserver(syncWithChart).observe(pills, { subtree: true, childList: true, attributes: true, attributeFilter: ["class"] });
    }
    setInterval(syncWithChart, 3000);
    lastChartInst = null;
    syncWithChart();
  }

  function bindModuleEvents(root) {
    root.querySelectorAll("[data-v150-mod]").forEach(btn => {
      btn.addEventListener("click", () => {
        uiState.activeModule = btn.dataset.v150Mod;
        renderActiveModule();
        if (uiState.activeModule === "vol" && !liveState.volResult && !liveState.loadingVol) {
          loadVolatilityModule();
        } else if (uiState.activeModule === "beta" && !liveState.betaResult && !liveState.loadingBeta) {
          loadBetaModule();
        }
      });
    });

    // Module 1
    const volAsset = root.querySelector("#v150VolAsset");
    if (volAsset) {
      volAsset.addEventListener("change", () => {
        liveState.instId = volAsset.value;
        liveState.manualInst = true;
        liveState.liveSubCandles = null;
        liveState.selectedCandleIdx = -1;
        loadVolatilityModule();
      });
    }
    bindFreeInput(root, "v150VolFree", (id) => {
      liveState.instId = id; liveState.manualInst = true;
      liveState.liveSubCandles = null; liveState.selectedCandleIdx = -1;
      loadVolatilityModule();
    });
    bindFreeInput(root, "v150BetaFree", (id) => { liveState.altId = id; loadBetaModule(); });
    const volRefresh = root.querySelector("#v150VolRefreshBtn");
    if (volRefresh) volRefresh.addEventListener("click", loadVolatilityModule);

    // Module 2
    const betaAsset = root.querySelector("#v150BetaAsset");
    if (betaAsset) {
      betaAsset.addEventListener("change", () => {
        liveState.altId = betaAsset.value;
        loadBetaModule();
      });
    }
    const betaWin = root.querySelector("#v150BetaWin");
    if (betaWin) {
      betaWin.addEventListener("change", () => {
        liveState.betaWindow = Number(betaWin.value) || 30;
        loadBetaModule();
      });
    }
    const sansBtn = root.querySelector("#v150SansJourBtn");
    if (sansBtn) {
      sansBtn.addEventListener("click", () => {
        liveState.withoutOneDay = !liveState.withoutOneDay;
        renderActiveModule();
      });
    }
    const betaRefresh = root.querySelector("#v150BetaRefreshBtn");
    if (betaRefresh) betaRefresh.addEventListener("click", loadBetaModule);

    // Module 3
    const subCandle = root.querySelector("#v150LabSubCandle");
    if (subCandle) subCandle.addEventListener("click", () => { fictifState.labSubTab = "candle"; renderActiveModule(); });
    const subRisk = root.querySelector("#v150LabSubRisk");
    if (subRisk) subRisk.addEventListener("click", () => { fictifState.labSubTab = "risk"; renderActiveModule(); });

    const modeFictif = root.querySelector("#v150CandleModeFictif");
    if (modeFictif) modeFictif.addEventListener("click", () => { fictifState.candleSourceMode = "FICTIF"; fictifState.candleMinute = 60; renderActiveModule(); });
    const modeLive = root.querySelector("#v150CandleModeLive");
    if (modeLive) {
      modeLive.addEventListener("click", () => {
        fictifState.candleSourceMode = "LIVE";
        renderActiveModule();
        if (!liveState.recent1HCandles.length && !liveState.loadingVol) loadVolatilityModule();
      });
    }
    const storyA = root.querySelector("#v150StoryABtn");
    if (storyA) storyA.addEventListener("click", () => { fictifState.candleStory = "A"; renderActiveModule(); });
    const storyB = root.querySelector("#v150StoryBBtn");
    if (storyB) storyB.addEventListener("click", () => { fictifState.candleStory = "B"; renderActiveModule(); });
    const candleSel = root.querySelector("#v150CandleSelect");
    if (candleSel) candleSel.addEventListener("change", () => { liveState.selectedCandleIdx = Number(candleSel.value); });
    const dissectBtn = root.querySelector("#v150DissectBtn");
    if (dissectBtn) dissectBtn.addEventListener("click", loadLiveSubCandles);
    const minSlider = root.querySelector("#v150CandleMinSlider");
    if (minSlider) {
      minSlider.addEventListener("input", () => {
        fictifState.candleMinute = Number(minSlider.value) || 60;
        renderActiveModule();
      });
    }

    // Module 3B (Anatomie du risque fictif)
    const bindRiskInput = (sel, key, parseFn) => {
      const el = root.querySelector(sel);
      if (!el) return;
      el.addEventListener("change", () => {
        fictifState.risk[key] = parseFn(el.value);
        renderActiveModule();
      });
      if (el.type === "range") {
        el.addEventListener("input", () => {
          fictifState.risk[key] = parseFn(el.value);
          renderActiveModule();
        });
      }
    };
    bindRiskInput("#v150RiskSide", "side", v => v === "short" ? "short" : "long");
    bindRiskInput("#v150RiskCap", "capitalEur", v => Math.max(100, Number(v) || 1000));
    bindRiskInput("#v150RiskBudget", "riskBudgetEur", v => Math.max(1, Number(v) || 10));
    bindRiskInput("#v150RiskExp", "exposureEur", v => Math.max(50, Number(v) || 1000));
    bindRiskInput("#v150RiskLev", "leverage", v => Math.max(1, Math.min(10, Number(v) || 1)));
    bindRiskInput("#v150RiskSlip", "slippagePct", v => Math.max(0, Number(v) || 0));

    // Module 4 (Export PNG)
    root.querySelectorAll("[data-v150-fmt]").forEach(btn => {
      btn.addEventListener("click", () => {
        uiState.pngFormat = btn.dataset.v150Fmt;
        renderActiveModule();
      });
    });
    const dlBtn = root.querySelector("#v150DownloadPngBtn");
    if (dlBtn) {
      dlBtn.addEventListener("click", () => {
        const canvas = document.getElementById("v150ExportCanvas");
        if (!canvas) return;
        drawObservedStateCanvas(canvas);
        const link = document.createElement("a");
        const fmtSlug = uiState.pngFormat.replace(":", "x");
        link.download = "etat-observe-marche-PRISM-" + liveState.instId + "-" + fmtSlug + ".png";
        link.href = canvas.toDataURL("image/png");
        link.click();
      });
    }
  }

  function initObservatoireV150() {
    if (uiState.initialized) return;
    const root = document.getElementById("v150ObservatoireRoot");
    if (!root) return;
    uiState.initialized = true;
    renderActiveModule();

    // Charger les données OKX à la première ouverture de l'onglet Observatoire
    const obsTabBtn = document.querySelector('.side-tab[data-tab="observatoire"]');
    if (obsTabBtn) {
      obsTabBtn.addEventListener("click", () => {
        if (!liveState.volResult && !liveState.loadingVol) {
          loadVolatilityModule();
        }
      });
    }
  }

  function bootV150() {
    initObservatoireV150();
    try { initChartSync(); } catch (_) { /* synchro facultative */ }
  }
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", bootV150);
  } else {
    bootV150();
  }
})();
