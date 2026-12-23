/**
 * PRISM Terminal v1.6.1 — Interface Risque cumulé, Stress-Test, Mètre ATR, Score de Robustesse & Filtre Journal
 *
 * 100 % descriptif, 0 signal, 0 conseil en investissement.
 * Comprendre avant d'agir · 0 VIP • 0 lien affilié • 0 signal
 */
(function () {
  "use strict";

  const POS_STORAGE_KEY = "prism_v03_positions";
  const CAP_STORAGE_KEY = "prism_v160_risk_cap_usdc";
  const OKX_API_BASE = "https://www.okx.com";

  const uiState = {
    shockPct: -5,
    atrTf: "15m",
    pricesByInst: {},
    atrByInst: {},
    lastFetchLabel: "—",
    loadingMarket: false,
    journalFilter: "all",
  };

  function getCore() {
    return window.PrismV160Core || null;
  }

  function esc(s) {
    return String(s === undefined || s === null ? "" : s)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function fmtUsdc(v) {
    if (v === null || v === undefined || !Number.isFinite(v)) return "—";
    const abs = Math.abs(v);
    const str = abs.toLocaleString("fr-FR", { minimumFractionDigits: 0, maximumFractionDigits: abs >= 100 ? 0 : 2 });
    return (v < 0 ? "−" : "") + str + " USDC";
  }

  function fmtSignedUsdc(v) {
    if (v === null || v === undefined || !Number.isFinite(v)) return "—";
    const abs = Math.abs(v);
    const str = abs.toLocaleString("fr-FR", { minimumFractionDigits: 0, maximumFractionDigits: abs >= 100 ? 0 : 2 });
    return (v > 0 ? "+" : (v < 0 ? "−" : "")) + str + " USDC";
  }

  function fmtPct(v, signed) {
    if (v === null || v === undefined || !Number.isFinite(v)) return "—";
    const abs = Math.abs(v).toFixed(2).replace(".", ",");
    if (signed) return (v > 0 ? "+" : (v < 0 ? "−" : "")) + abs + " %";
    return (v < 0 ? "−" : "") + abs + " %";
  }

  function fmtPx(v) {
    if (v === null || v === undefined || !Number.isFinite(v)) return "—";
    if (v >= 1000) return v.toLocaleString("fr-FR", { maximumFractionDigits: 2 });
    if (v >= 1) return v.toLocaleString("fr-FR", { maximumFractionDigits: 4 });
    return v.toLocaleString("fr-FR", { maximumFractionDigits: 5 });
  }

  function readPositionsMap() {
    try {
      const raw = localStorage.getItem(POS_STORAGE_KEY) || "{}";
      const parsed = JSON.parse(raw);
      return (parsed && typeof parsed === "object" && !Array.isArray(parsed)) ? parsed : {};
    } catch (_) {
      return {};
    }
  }

  function readRiskCap() {
    try {
      const n = Number(localStorage.getItem(CAP_STORAGE_KEY));
      return Number.isFinite(n) && n > 0 ? n : 100;
    } catch (_) {
      return 100;
    }
  }

  function saveRiskCap(val) {
    const n = Number(val);
    if (Number.isFinite(n) && n > 0) {
      try { localStorage.setItem(CAP_STORAGE_KEY, String(n)); } catch (_) {}
      return n;
    }
    return readRiskCap();
  }

  async function fetchJsonWithTimeout(url, timeoutMs) {
    const ctrl = typeof AbortController === "function" ? new AbortController() : null;
    const timer = ctrl ? setTimeout(() => ctrl.abort(), timeoutMs || 7000) : null;
    try {
      const res = await fetch(url, ctrl ? { signal: ctrl.signal } : undefined);
      if (!res.ok) throw new Error("HTTP " + res.status);
      return await res.json();
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  function computeSimpleAtr14(okxRows) {
    if (!Array.isArray(okxRows) || okxRows.length < 15) return null;
    // OKX returns newest first; filter closed candles (confirm === "1") and sort oldest -> newest
    const closed = okxRows
      .filter((r) => Array.isArray(r) && r.length >= 5 && (r[8] === undefined || String(r[8]) === "1"))
      .map((r) => ({
        t: Number(r[0]),
        h: Number(r[2]),
        l: Number(r[3]),
        c: Number(r[4]),
      }))
      .filter((c) => Number.isFinite(c.h) && Number.isFinite(c.l) && Number.isFinite(c.c))
      .sort((a, b) => a.t - b.t);
    if (closed.length < 15) return null;
    let sumTr = 0;
    const start = closed.length - 14;
    for (let i = start; i < closed.length; i++) {
      const cur = closed[i];
      const prevC = closed[i - 1].c;
      const tr = Math.max(cur.h - cur.l, Math.abs(cur.h - prevC), Math.abs(cur.l - prevC));
      sumTr += tr;
    }
    return sumTr / 14;
  }

  async function refreshMarketDataForPositions() {
    const map = readPositionsMap();
    const insts = Object.keys(map);
    if (!insts.length || uiState.loadingMarket) {
      renderAll();
      return;
    }
    uiState.loadingMarket = true;
    renderAll();
    try {
      const bar = uiState.atrTf === "4H" ? "4H" : "15m";
      await Promise.all(insts.map(async (instId) => {
        try {
          const [tk, candles] = await Promise.all([
            fetchJsonWithTimeout(OKX_API_BASE + "/api/v5/market/ticker?instId=" + encodeURIComponent(instId), 7000),
            fetchJsonWithTimeout(OKX_API_BASE + "/api/v5/market/candles?instId=" + encodeURIComponent(instId) + "&bar=" + encodeURIComponent(bar) + "&limit=30", 7000),
          ]);
          const last = tk && tk.data && tk.data[0] ? Number(tk.data[0].last) : NaN;
          if (Number.isFinite(last) && last > 0) uiState.pricesByInst[instId] = last;
          const atr = candles && Array.isArray(candles.data) ? computeSimpleAtr14(candles.data) : null;
          if (atr !== null && Number.isFinite(atr) && atr > 0) uiState.atrByInst[instId] = atr;
        } catch (_) {
          // Graceful offline / timeout fallback
        }
      }));
      try {
        uiState.lastFetchLabel = new Intl.DateTimeFormat("fr-FR", {
          timeZone: "Europe/Paris",
          hour: "2-digit",
          minute: "2-digit",
          hour12: false,
        }).format(new Date()) + " (Paris)";
      } catch (_) {
        uiState.lastFetchLabel = "actualisé";
      }
    } finally {
      uiState.loadingMarket = false;
      renderAll();
    }
  }

  function ensureContainers() {
    const analysesTab = document.getElementById("tab-analyses");
    if (analysesTab && !document.getElementById("v160RiskPanel")) {
      const panel = document.createElement("div");
      panel.id = "v160RiskPanel";
      panel.className = "card v160-panel";
      const healthCard = document.getElementById("portfolioHealthCard");
      if (healthCard && healthCard.parentNode === analysesTab) {
        analysesTab.insertBefore(panel, healthCard);
      } else {
        analysesTab.appendChild(panel);
      }
    }

    const guardTab = document.getElementById("tab-guard");
    if (guardTab && !document.getElementById("v160GuardBanner")) {
      const banner = document.createElement("div");
      banner.id = "v160GuardBanner";
      banner.className = "card v160-panel";
      guardTab.insertBefore(banner, guardTab.firstChild);
    }

    const journalList = document.getElementById("journalList");
    if (journalList && !document.getElementById("v160JournalFilterBar")) {
      const bar = document.createElement("div");
      bar.id = "v160JournalFilterBar";
      bar.className = "v160-journal-filter-bar";
      bar.setAttribute("role", "group");
      bar.setAttribute("aria-label", "Filtrer le journal par statut");
      journalList.parentNode.insertBefore(bar, journalList);
    }
  }

  function renderJournalFilterBar() {
    const bar = document.getElementById("v160JournalFilterBar");
    const core = getCore();
    if (!bar || !core) return;
    let list = [];
    try {
      list = JSON.parse(localStorage.getItem("prism_v02_journal") || "[]");
      if (!Array.isArray(list)) list = [];
    } catch (_) { list = []; }

    const counts = core.filterJournalEntries(list, "all");
    const current = window.__prismJournalStatusFilter || uiState.journalFilter || "all";

    bar.innerHTML = [
      '<button type="button" class="v160-journal-filter-btn' + (current === "all" ? " active" : "") + '" data-jfilter="all">Toutes (' + counts.total + ')</button>',
      '<button type="button" class="v160-journal-filter-btn' + (current === "ouvert" ? " active" : "") + '" data-jfilter="ouvert">Ouvertes (' + counts.ouverts + ')</button>',
      '<button type="button" class="v160-journal-filter-btn' + (current === "cloture" ? " active" : "") + '" data-jfilter="cloture">Clôturées (' + counts.clotures + ')</button>',
    ].join("");

    bar.querySelectorAll("[data-jfilter]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const mode = btn.dataset.jfilter || "all";
        uiState.journalFilter = mode;
        window.__prismJournalStatusFilter = mode;
        if (typeof window.__prismRefreshJournal === "function") {
          window.__prismRefreshJournal();
        }
        renderJournalFilterBar();
      });
    });
  }

  // v1.6.1 (R4/R5) : alertes descriptives — levier > 1×, positions sans stop, stop du mauvais côté.
  function renderAlertsHtml(summary) {
    const alerts = Array.isArray(summary && summary.alerts) ? summary.alerts : [];
    if (!alerts.length) return "";
    return '<ul class="v160-alert-list" aria-label="Alertes descriptives du risque cumulé">' + alerts.map((a) => {
      const cls = a.severity === "danger" ? "v160-alert-danger" : "v160-alert-warn";
      return '<li class="v160-alert ' + cls + '">⚠ ' + esc(a.text) + '</li>';
    }).join("") + '</ul>';
  }

  function renderGuardBanner(summary, robustness) {
    const el = document.getElementById("v160GuardBanner");
    if (!el) return;
    if (summary.count === 0) {
      el.innerHTML = [
        '<div class="card-head"><h2>Bandeau Risque &amp; Liquidation · v1.6</h2><span class="v160-badge v160-badge-neutral">0 position</span></div>',
        '<p class="card-note">Aucune position ouverte enregistrée. Active la synchro Cloud ou enregistre une position pour activer le suivi en direct.</p>',
      ].join("");
      return;
    }

    const alertBadge = summary.dangerSlLiqCount > 0
      ? '<span class="v160-badge v160-badge-danger">⚠ ' + summary.dangerSlLiqCount + ' SL &lt; 2 % liq.</span>'
      : (summary.warnSlLiqCount > 0
        ? '<span class="v160-badge v160-badge-warn">Vigilance SL &lt; 4 % liq.</span>'
        : '<span class="v160-badge v160-badge-ok">Marges SL/liq. OK</span>');

    el.innerHTML = [
      '<div class="card-head"><h2>Bandeau Risque &amp; Liquidation · v1.6</h2>' + alertBadge + '</div>',
      '<div class="v160-kpi-grid">',
      '  <div class="v160-kpi"><span class="v160-kpi-label">Exposition</span><span class="v160-kpi-val">' + esc(fmtUsdc(summary.totalExposureUsdc)) + '</span><span class="v160-kpi-sub">Marge : ' + esc(fmtUsdc(summary.totalMarginUsdc)) + '</span></div>',
      '  <div class="v160-kpi ' + (summary.overCap ? "is-danger" : "is-ok") + '"><span class="v160-kpi-label">' + esc(summary.riskNetLabel || "Risque cumulé estimé (frais 0,12 % A/R inclus, hors glissement)") + '</span><span class="v160-kpi-val">' + esc(fmtUsdc(summary.totalRiskNetUsdc)) + '</span><span class="v160-kpi-sub">Brut SL : ' + esc(fmtUsdc(summary.totalRiskUsdc)) + ' · Frais est. : ' + esc(fmtUsdc(summary.totalFeesEstUsdc)) + ' · Plafond : ' + esc(fmtUsdc(summary.riskCapUsdc)) + ' · ' + esc(summary.riskFrameworkLabel || "Cadre PRISM : 1 % / trade · 3 % cumulé") + '</span></div>',
      '  <div class="v160-kpi"><span class="v160-kpi-label">Corrélation</span><span class="v160-kpi-val">' + esc(summary.correlation.concentrationPct + " %") + '</span><span class="v160-kpi-sub">' + esc(summary.correlation.summary) + '</span></div>',
      '  <div class="v160-kpi"><span class="v160-kpi-label">Robustesse</span><span class="v160-kpi-val">' + (robustness.score !== null ? (robustness.score + " / 100") : "—") + '</span><span class="v160-kpi-sub">' + esc(robustness.tier) + '</span></div>',
      '</div>',
      renderAlertsHtml(summary),
      '<p class="card-note">Détail par position, simulateur Stress-Test et mètre ATR disponibles dans l\u2019onglet <strong>Analyses</strong>.</p>',
    ].join("");
  }

  function renderRiskPanel(summary, shockRes, robustness) {
    const el = document.getElementById("v160RiskPanel");
    const core = getCore();
    if (!el || !core) return;

    const hasCloud = Boolean(window.PrismCloudSync && window.PrismCloudSync.getSyncKey().length >= 24);
    const cloudBtnHtml = hasCloud
      ? '<button type="button" id="v160SyncPosBtn" class="btn-mini primary">☁ Synchro Cloud</button>'
      : '<span class="v160-badge v160-badge-neutral">Local uniquement</span>';

    const headerHtml = [
      '<div class="card-head">',
      '  <h2>Risque cumulé, Stress-Test &amp; Robustesse · v1.6</h2>',
      '  <div class="v160-head-actions">',
      '    ' + cloudBtnHtml,
      '    <button type="button" id="v160RefreshMarketBtn" class="btn-mini">' + (uiState.loadingMarket ? "…" : "↻ OKX") + '</button>',
      '  </div>',
      '</div>',
    ].join("");

    if (summary.count === 0) {
      el.innerHTML = headerHtml +
        '<p class="card-note">Aucune position ouverte détectée. Utilise la synchro Cloud (onglet Journal) ou un lien <code>#pos=</code> pour afficher le bandeau risque, le stress-test choc marché, le mètre ATR et le score de robustesse.</p>' +
        '<div class="v160-footer-note">' + esc(core.SIGNATURE) + '</div>';
      bindPanelEvents();
      return;
    }

    const kpiHtml = [
      '<div class="v160-kpi-grid">',
      '  <div class="v160-kpi">',
      '    <span class="v160-kpi-label">Exposition totale</span>',
      '    <span class="v160-kpi-val">' + esc(fmtUsdc(summary.totalExposureUsdc)) + '</span>',
      '    <span class="v160-kpi-sub">' + summary.count + ' position(s) ouverte(s)</span>',
      '  </div>',
      '  <div class="v160-kpi">',
      '    <span class="v160-kpi-label">Marge engagée</span>',
      '    <span class="v160-kpi-val">' + esc(fmtUsdc(summary.totalMarginUsdc)) + '</span>',
      '    <span class="v160-kpi-sub">Relevé OKX : ' + esc(uiState.lastFetchLabel) + '</span>',
      '  </div>',
      '  <div class="v160-kpi ' + (summary.overCap ? "is-danger" : "is-ok") + '">',
      '    <span class="v160-kpi-label">' + esc(summary.riskNetLabel || "Risque cumulé estimé (frais 0,12 % A/R inclus, hors glissement)") + '</span>',
      '    <span class="v160-kpi-val">' + esc(fmtUsdc(summary.totalRiskNetUsdc)) + '</span>',
      '    <span class="v160-kpi-sub">Brut aux stops : ' + esc(fmtUsdc(summary.totalRiskUsdc)) + ' · Frais est. 0,12 % A/R : ' + esc(fmtUsdc(summary.totalFeesEstUsdc)) + '</span>',
      '    <span class="v160-kpi-sub">' + (summary.overCap ? ("Au-dessus du plafond (" + fmtUsdc(summary.riskCapUsdc) + ")") : ("Dans le plafond (" + fmtUsdc(summary.riskCapUsdc) + ")")) + ' · ' + summary.positionsWithRisk + '/' + summary.count + ' position(s) comptée(s) dans le cumul</span>',
      '  </div>',
      '  <div class="v160-kpi ' + (summary.correlation.concentrationPct >= 90 && summary.count >= 2 ? "is-warn" : "") + '">',
      '    <span class="v160-kpi-label">Corrélation directionnelle</span>',
      '    <span class="v160-kpi-val">' + esc(summary.correlation.concentrationPct + " %") + '</span>',
      '    <span class="v160-kpi-sub">' + esc(summary.correlation.summary) + '</span>',
      '  </div>',
      '</div>',
      '<div class="v160-cap-row">',
      '  <span>Plafond de risque de référence (constat uniquement) · <strong>' + esc(summary.riskFrameworkLabel || "Cadre PRISM : 1 % / trade · 3 % cumulé") + '</strong> :</span>',
      '  <span class="v160-cap-input-wrap">',
      '    <input type="number" id="v160RiskCapInput" class="v160-cap-input" min="1" step="10" value="' + esc(summary.riskCapUsdc) + '" aria-label="Plafond de risque en USDC"> USDC',
      '    <button type="button" id="v160AtrTfToggle" class="btn-mini" title="Basculer l\u2019horizon ATR (15m / 4H)">ATR ' + esc(uiState.atrTf) + '</button>',
      '  </span>',
      '</div>',
      renderAlertsHtml(summary),
    ].join("");

    // Per-position rows
    const posRowsHtml = summary.items.map((it) => {
      const sevClass = it.stopLiqSeverity === "danger" ? "sev-danger" : (it.stopLiqSeverity === "warn" ? "sev-warn" : "");
      let slLiqBadge = '<span class="v160-badge v160-badge-neutral">SL/Liq : n/a</span>';
      if (it.stopToLiqPct !== null) {
        const bCls = it.stopLiqSeverity === "danger" ? "v160-badge-danger" : (it.stopLiqSeverity === "warn" ? "v160-badge-warn" : "v160-badge-ok");
        const prefix = it.stopLiqSeverity === "danger" ? "⚠ Alerte " : "";
        slLiqBadge = '<span class="v160-badge ' + bCls + '">' + prefix + 'SL → Liq : ' + esc(fmtPct(it.stopToLiqPct, false)) + '</span>';
      }

      let atrHtml = '<span class="v160-badge v160-badge-neutral">ATR indisponible</span>';
      if (it.atrMeter && it.atrMeter.valid) {
        const aCls = it.atrMeter.zone === "bruit" ? "v160-badge-danger" : (it.atrMeter.zone === "intermediaire" ? "v160-badge-warn" : "v160-badge-ok");
        atrHtml = '<span class="v160-badge ' + aCls + '">' + esc(it.atrMeter.ratio.toFixed(2).replace(".", ",")) + '× ATR · ' + esc(it.atrMeter.label) + '</span>';
      }

      return [
        '<div class="v160-pos-row ' + sevClass + '">',
        '  <div class="v160-pos-top">',
        '    <span class="v160-pos-title">' + esc(it.instId.replace("-USDT-SWAP", "")) + ' · ' + esc(it.side) + ' ' + esc(it.leverage) + '×' +
          (it.leverageAboveLimit ? ' <span class="v160-badge v160-badge-warn">⚠ ' + esc(it.leverageAlertLabel || "Levier > 1× (limite PRISM)") + '</span>' : '') +
          (it.stopMissing ? ' <span class="v160-badge v160-badge-danger">⚠ Sans stop — risque non borné</span>' : '') +
          (it.stopWrongSide ? ' <span class="v160-badge v160-badge-danger">⚠ Stop du mauvais côté — risque non borné par ce stop</span>' : '') +
        '</span>',
        '    <div>' + slLiqBadge + '</div>',
        '  </div>',
        '  <div class="v160-pos-metrics">',
        '    <span>Entrée : <strong>' + esc(fmtPx(it.entry)) + '</strong></span>',
        '    <span>SL : <strong>' + esc(fmtPx(it.stop)) + '</strong> (' + esc(fmtPct(it.entryToStopPct, false)) + ')</span>',
        '    <span>Liq. : <strong>' + esc(fmtPx(it.liq)) + '</strong></span>',
        '    <span>Risque SL brut : <strong>' + (it.riskUnbounded ? 'non borné' : esc(fmtUsdc(it.riskUsdc))) + '</strong></span>',
        '    <span>Frais est. 0,12 % A/R : <strong>' + esc(fmtUsdc(it.feesEstUsdc)) + '</strong></span>',
        '    <span>Risque net est. : <strong>' + (it.riskUnbounded ? 'non borné' : esc(fmtUsdc(it.riskNetUsdc))) + '</strong></span>',
        '    <span>Ratio G/R : <strong>' + (it.rr !== null ? esc(it.rr.toFixed(2).replace(".", ",")) : "—") + '</strong></span>',
        '    <span>Prix OKX : <strong>' + esc(fmtPx(it.currentPrice)) + '</strong></span>',
        '  </div>',
        '  <div style="margin-top:6px;">' + atrHtml + '</div>',
        '</div>',
      ].join("");
    }).join("");

    // Stress-test section
    const presets = [-15, -10, -5, -3, 5];
    const presetBtns = presets.map((p) => {
      const lbl = (p > 0 ? "+" : "−") + Math.abs(p) + " %";
      const act = uiState.shockPct === p ? " active" : "";
      return '<button type="button" class="v160-shock-btn' + act + '" data-shock="' + p + '">' + lbl + '</button>';
    }).join("");

    const shockItemsHtml = shockRes.items.map((it) => {
      const stCls = it.statusCode === "liquidated" ? "v160-badge-danger"
        : (it.statusCode === "stopped" ? "v160-badge-warn"
          : (it.statusCode === "tp" ? "v160-badge-ok" : "v160-badge-neutral"));
      return [
        '<div class="v160-shock-item">',
        '  <span><strong>' + esc(it.instId.replace("-USDT-SWAP", "")) + '</strong> (' + esc(it.side) + ') · Px simulé : ' + esc(fmtPx(it.shockedPrice)) + '</span>',
        '  <span><span class="v160-badge ' + stCls + '">' + esc(it.statusLabel) + '</span> <strong>' + esc(fmtSignedUsdc(it.simulatedPnlUsdc)) + '</strong></span>',
        '</div>',
      ].join("");
    }).join("");

    const stressHtml = [
      '<div class="v160-section-box">',
      '  <h3 class="v160-section-title"><span>Simulateur « Stress-Test Choc Marché »</span><span>Choc : ' + esc((uiState.shockPct > 0 ? "+" : "") + uiState.shockPct + " %") + '</span></h3>',
      '  <div class="v160-shock-controls">' + presetBtns + '</div>',
      '  <div class="v160-slider-row">',
      '    <span>−30 %</span>',
      '    <input type="range" id="v160ShockSlider" min="-30" max="20" step="1" value="' + esc(uiState.shockPct) + '" aria-label="Amplitude du choc marché en pourcentage">',
      '    <span>+20 %</span>',
      '  </div>',
      '  <div class="v160-shock-summary">',
      '    <span>PnL cumulé simulé : <strong>' + esc(fmtSignedUsdc(shockRes.totalSimulatedPnlUsdc)) + '</strong></span>',
      '    <span>Impact marge totale : <strong>' + esc(fmtPct(shockRes.marginImpactPct, true)) + '</strong></span>',
      '    <span>' + shockRes.openCount + ' en cours · ' + shockRes.stoppedCount + ' stop · ' + shockRes.liquidatedCount + ' liq.</span>',
      '  </div>',
      '  <div class="v160-shock-list">' + shockItemsHtml + '</div>',
      '</div>',
    ].join("");

    // Robustness score section
    const scoreColor = robustness.score >= 75 ? "#10B981" : (robustness.score >= 50 ? "#38BDF8" : (robustness.score >= 25 ? "#F59E0B" : "#EF4444"));
    const criteriaHtml = robustness.criteria.map((c) => [
      '<div class="v160-criterion">',
      '  <div class="v160-criterion-head"><span>' + esc(c.label) + '</span><span>' + c.score + ' / ' + c.max + '</span></div>',
      '  <div class="v160-criterion-detail">' + esc(c.detail) + '</div>',
      '</div>',
    ].join("")).join("");

    const scoreHtml = [
      '<div class="v160-section-box">',
      '  <div class="v160-score-header">',
      '    <div><h3 class="v160-section-title" style="margin:0;">Score de Robustesse (constat descriptif)</h3><span class="v160-kpi-sub">' + esc(robustness.summary) + '</span></div>',
      '    <span class="v160-score-num" style="color:' + scoreColor + ';">' + robustness.score + '<span style="font-size:13px;color:#94A3B8;"> / 100</span></span>',
      '  </div>',
      '  <div class="v160-score-bar"><div class="v160-score-fill" style="width:' + Math.max(2, robustness.score) + '%;background:' + scoreColor + ';"></div></div>',
      '  <div class="v160-criteria-grid">' + criteriaHtml + '</div>',
      '</div>',
    ].join("");

    el.innerHTML = headerHtml + kpiHtml + '<div class="v160-pos-list">' + posRowsHtml + '</div>' + stressHtml + scoreHtml +
      '<div class="v160-footer-note">' + esc(core.SIGNATURE) + ' · Constat descriptif pur · frais estimés 0,06 %/côté (0,12 % A/R) inclus dans le risque net, hors glissement.</div>';

    bindPanelEvents();
  }

  function bindPanelEvents() {
    const refreshBtn = document.getElementById("v160RefreshMarketBtn");
    if (refreshBtn) {
      refreshBtn.addEventListener("click", () => { refreshMarketDataForPositions(); });
    }
    const syncBtn = document.getElementById("v160SyncPosBtn");
    if (syncBtn && window.PrismCloudSync && typeof window.PrismCloudSync.syncPositionsNow === "function") {
      syncBtn.addEventListener("click", async () => {
        syncBtn.textContent = "…";
        try {
          await window.PrismCloudSync.syncPositionsNow();
          await refreshMarketDataForPositions();
        } catch (_) {
          syncBtn.textContent = "Erreur";
        }
      });
    }
    const capInput = document.getElementById("v160RiskCapInput");
    if (capInput) {
      capInput.addEventListener("change", () => {
        saveRiskCap(capInput.value);
        renderAll();
      });
    }
    const atrToggle = document.getElementById("v160AtrTfToggle");
    if (atrToggle) {
      atrToggle.addEventListener("click", () => {
        uiState.atrTf = uiState.atrTf === "15m" ? "4H" : "15m";
        uiState.atrByInst = {};
        refreshMarketDataForPositions();
      });
    }
    document.querySelectorAll("#v160RiskPanel [data-shock]").forEach((btn) => {
      btn.addEventListener("click", () => {
        uiState.shockPct = Number(btn.dataset.shock) || 0;
        renderAll();
      });
    });
    const slider = document.getElementById("v160ShockSlider");
    if (slider) {
      slider.addEventListener("input", () => {
        uiState.shockPct = Number(slider.value) || 0;
        renderAll();
      });
    }
  }

  function renderAll() {
    const core = getCore();
    if (!core) return;
    ensureContainers();
    const map = readPositionsMap();
    const opts = {
      pricesByInst: uiState.pricesByInst,
      atrByInst: uiState.atrByInst,
      riskCapUsdc: readRiskCap(),
    };
    const summary = core.computePortfolioRiskSummary(map, opts);
    const shockRes = core.simulateMarketShock(map, uiState.shockPct, opts);
    const robustness = core.computeRobustnessScore(map, opts);

    renderRiskPanel(summary, shockRes, robustness);
    renderGuardBanner(summary, robustness);
    renderJournalFilterBar();
  }

  window.PrismV160UI = {
    renderAll,
    refreshMarketDataForPositions,
  };

  window.addEventListener("prism:positions-updated", () => {
    renderAll();
    refreshMarketDataForPositions();
  });
  window.addEventListener("prism:journal-updated", () => {
    renderJournalFilterBar();
  });

  document.addEventListener("DOMContentLoaded", () => {
    ensureContainers();
    renderAll();
    refreshMarketDataForPositions();
  });
})();
