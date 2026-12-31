/**
 * PRISM Terminal v1.7 — Interface réorganisée en 5 onglets clairs (PC / iPad / iPhone)
 * 100 % descriptif, 0 signal, 0 conseil en investissement, 0 exécution d'ordre.
 * Comprendre avant d'agir · 0 VIP • 0 lien affilié • 0 signal
 */
(function () {
  "use strict";

  const POS_STORAGE_KEY = "prism_v03_positions";
  const JOURNAL_STORAGE_KEY = "prism_v03_journal";
  const CAP_STORAGE_KEY = "prism_v160_risk_cap_usdc";
  const PRIVACY_STORAGE_KEY = "prism_v170_privacy_mode";
  const ACTIVE_TAB_KEY = "prism_v170_active_tab";
  const STYLE_STORAGE_KEY = "prism_v170_trading_style";
  const OKX_API_BASE = "https://www.okx.com";

  const TABS = [
    {
      id: "overview",
      num: "1",
      label: "Vue d'ensemble & Indicateurs",
      short: "Indicateurs",
      icon: "📊",
      subtitle: "Mesurez la température du marché en 5 secondes (constat descriptif pur, 0 signal).",
    },
    {
      id: "guard",
      num: "2",
      label: "Garde-Fou & Positions",
      short: "Garde-Fou",
      icon: "🛡",
      subtitle: "Encadrez vos positions synchronisées, le risque net (frais 0,12 % A/R + glissement + funding) et votre journal.",
    },
    {
      id: "analyses",
      num: "3",
      label: "Analyses & Stress-Test",
      short: "Stress-Test",
      icon: "🧪",
      subtitle: "Testez la résistance de vos positions face à un choc marché, au bruit ATR et sur 100 points.",
    },
    {
      id: "bot",
      num: "4",
      label: "Bot & Garde-Fous",
      short: "Bot (LS)",
      icon: "🔒",
      subtitle: "Transparence totale sur le cadre PRISM — lecture seule, statut arrêté, zéro exécution d'ordre.",
    },
    {
      id: "guide",
      num: "5",
      label: "Guide Facile",
      short: "Guide",
      icon: "🧭",
      subtitle: "Prenez en main PRISM en 3 minutes grâce au parcours pas-à-pas et au lexique sans jargon.",
    },
  ];

  const state = {
    activeTab: "overview",
    selectedInstId: "BTC-USDT-SWAP",
    privacyMode: false,
    tradingStyle: "swing",
    classicChart: false,
    isFallback: false,
    loadingMarket: false,
    lastFetchParis: "—",
    lastSuccessAt: null, // O2 v2.0 : horodatage de la dernière réception REST réussie
    fluxOffline: false, // O2 v2.0 : coupure réseau / flux WS hors ligne
    openHelps: {},
    candlesByInstAndTf: {},
    fallbackSnapshot: null,
    shockPct: -10,
    atrTf: "15m",
    journalFilter: "all",
    syncNotice: "",
  };

  function getCore170() { return window.PrismV170Core || null; }
  function getCore160() { return window.PrismV160Core || null; }
  function getCloudSync() { return window.PrismCloudSync || window.PRISMCloudSync || null; }
  function getStyleCfg() {
    const core = getCore170();
    if (!core || !core.TRADING_STYLES) return { id: "swing", label: "Swing (4H–1J)", shortLabel: "Swing", horizons: "4H · 1J", focusNote: "", costLabel: "", highlightTfs: ["4H", "1D"], hidePerpNoise: false, defaultAtrTf: "4H", guideLines: [] };
    return core.TRADING_STYLES[state.tradingStyle] || core.TRADING_STYLES.swing;
  }

  function esc(s) {
    return String(s === undefined || s === null ? "" : s)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function parisNowStr() {
    try {
      return new Intl.DateTimeFormat("fr-FR", {
        timeZone: "Europe/Paris",
        hour: "2-digit",
        minute: "2-digit",
        second: "2-digit",
      }).format(new Date()) + " Paris";
    } catch (_) {
      const d = new Date();
      return String(d.getHours()).padStart(2, "0") + ":" + String(d.getMinutes()).padStart(2, "0") + " Paris";
    }
  }

  function fmtPx(v) {
    if (v === null || v === undefined || !Number.isFinite(v)) return "—";
    if (v >= 1000) return v.toLocaleString("fr-FR", { maximumFractionDigits: 2 }) + " $";
    if (v >= 1) return v.toLocaleString("fr-FR", { maximumFractionDigits: 3 }) + " $";
    return v.toLocaleString("fr-FR", { maximumFractionDigits: 4 }) + " $";
  }

  function fmtPct(v, signed) {
    if (v === null || v === undefined || !Number.isFinite(v)) return "—";
    const abs = Math.abs(v).toFixed(2).replace(".", ",");
    if (signed) return (v > 0 ? "+" : (v < 0 ? "−" : "")) + abs + " %";
    return (v < 0 ? "−" : "") + abs + " %";
  }

  /** v1.7.6 : classe de couleur d'une valeur signée — vert émeraude si strictement positive (constat descriptif, 0 signal). */
  function signedToneCls(v) {
    if (state.privacyMode) return "";
    if (v === null || v === undefined || !Number.isFinite(Number(v))) return "";
    return Number(v) > 0 ? "v170-pos-val" : (Number(v) < 0 ? "v170-neg-val" : "");
  }

  function fmtUsdc(v, signed) {
    if (state.privacyMode) return "•••• USDC";
    if (v === null || v === undefined || !Number.isFinite(v)) return "—";
    const abs = Math.abs(v);
    const str = abs.toLocaleString("fr-FR", { minimumFractionDigits: 0, maximumFractionDigits: abs >= 100 ? 0 : 2 });
    if (signed) return (v > 0 ? "+" : (v < 0 ? "−" : "")) + str + " USDC";
    return (v < 0 ? "−" : "") + str + " USDC";
  }

  // B2 : espace de stockage séparé pour l'exemple fictif « Lucas » (jamais mélangé aux positions réelles,
  // jamais lu par la synchronisation cloud qui ne connaît que prism_v03_positions).
  const DEMO_POS_KEY = "prism_v175_lucas_demo_positions";
  const DEMO_JOURNAL_KEY = "prism_v175_lucas_demo_journal";

  function readMapKey(key) {
    try {
      const parsed = JSON.parse(localStorage.getItem(key) || "{}");
      return (parsed && typeof parsed === "object" && !Array.isArray(parsed)) ? parsed : {};
    } catch (_) { return {}; }
  }
  function readListKey(key) {
    try {
      const parsed = JSON.parse(localStorage.getItem(key) || "[]");
      return Array.isArray(parsed) ? parsed : [];
    } catch (_) { return []; }
  }
  function writeKey(key, value) {
    try { localStorage.setItem(key, JSON.stringify(value)); } catch (_) {}
  }

  /**
   * Migration héritée : d'anciennes versions écrivaient l'exemple « Lucas » (isDemo) dans prism_v03_positions
   * et prism_v03_journal. On déplace ces entrées vers l'espace démo séparé, sans toucher aux entrées réelles
   * et sans aucun appel cloud ni tombstone.
   */
  function migrateLegacyDemo() {
    const core = getCore170();
    if (!core || typeof core.stripDemoPositions !== "function") return;
    try {
      const raw = readMapKey(POS_STORAGE_KEY);
      const sp = core.stripDemoPositions(raw);
      if (Object.keys(sp.demo).length > 0) {
        const demo = Object.assign({}, sp.demo, readMapKey(DEMO_POS_KEY));
        writeKey(DEMO_POS_KEY, demo);
        localStorage.setItem(POS_STORAGE_KEY, JSON.stringify(sp.real));
      }
      const j = readJournalList();
      const dj = j.filter((e) => e && e.isDemo);
      if (dj.length > 0) {
        const ids = new Set(readListKey(DEMO_JOURNAL_KEY).map((e) => String(e && e.id)));
        writeKey(DEMO_JOURNAL_KEY, readListKey(DEMO_JOURNAL_KEY).concat(dj.filter((e) => !ids.has(String(e.id)))));
        localStorage.setItem(JOURNAL_STORAGE_KEY, JSON.stringify(j.filter((e) => !(e && e.isDemo))));
      }
    } catch (_) {}
  }

  function readDemoPositionsMap() { return readMapKey(DEMO_POS_KEY); }
  function readDemoJournalList() { return readListKey(DEMO_JOURNAL_KEY); }

  function readPositionsMap() {
    const parsed = readMapKey(POS_STORAGE_KEY);
    const out = {};
    for (const [k, v] of Object.entries(parsed)) { if (!(v && v.isDemo)) out[k] = v; }
    return out;
  }

  /** Positions affichées : les réelles si présentes ; sinon l'exemple fictif s'il est chargé (lecture seule démo). */
  function isDemoShown() {
    return Object.keys(readPositionsMap()).length === 0 && Object.keys(readDemoPositionsMap()).length > 0;
  }
  function readDisplayedPositionsMap() {
    return isDemoShown() ? readDemoPositionsMap() : readPositionsMap();
  }
  function readDisplayedJournalList() {
    const real = readJournalList().filter((e) => !(e && e.isDemo));
    return readDemoJournalList().concat(real);
  }

  function writePositionsMap(map) {
    try { localStorage.setItem(POS_STORAGE_KEY, JSON.stringify(map || {})); } catch (_) {}
    window.dispatchEvent(new CustomEvent("prism:positions-updated"));
  }

  function readJournalList() {
    try {
      const raw = localStorage.getItem(JOURNAL_STORAGE_KEY) || "[]";
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed : [];
    } catch (_) {
      return [];
    }
  }

  function writeJournalList(list) {
    try { localStorage.setItem(JOURNAL_STORAGE_KEY, JSON.stringify(Array.isArray(list) ? list : [])); } catch (_) {}
    window.dispatchEvent(new CustomEvent("prism:journal-updated"));
  }

  function readRiskCap() {
    try {
      const n = Number(localStorage.getItem(CAP_STORAGE_KEY));
      return Number.isFinite(n) && n > 0 ? n : 100;
    } catch (_) {
      return 100;
    }
  }

  function saveRiskCap(v) {
    const n = Number(v);
    if (Number.isFinite(n) && n > 0) {
      try { localStorage.setItem(CAP_STORAGE_KEY, String(n)); } catch (_) {}
    }
  }

  function hasDemoPositions() {
    return Object.keys(readDemoPositionsMap()).length > 0 || readDemoJournalList().length > 0;
  }

  function loadLucasDemo() {
    const core = getCore170();
    if (!core) return;
    migrateLegacyDemo();
    const res = core.loadLucasDemoIsolated(readMapKey(POS_STORAGE_KEY));
    // Écriture UNIQUEMENT dans l'espace démo séparé : prism_v03_positions / prism_v03_journal ne sont pas modifiés.
    writeKey(DEMO_POS_KEY, res.demo);
    writeKey(DEMO_JOURNAL_KEY, res.journal);
    const realCount = Object.keys(readPositionsMap()).length;
    state.syncNotice = realCount > 0
      ? "Exemple fictif « Lucas » chargé dans un espace séparé (100 % local, jamais synchronisé). Vos " + realCount + " position(s) réelle(s) sont conservées intactes et restent affichées ; l'exemple s'affichera dès qu'aucune position réelle n'est enregistrée."
      : "Exemple fictif « Lucas » chargé (3 positions pédagogiques, 100 % local, jamais synchronisé).";
    renderAll();
  }

  function clearLucasDemo() {
    migrateLegacyDemo();
    // Supprime UNIQUEMENT l'espace démo séparé ; les positions et le journal réels ne sont jamais touchés.
    try { localStorage.removeItem(DEMO_POS_KEY); localStorage.removeItem(DEMO_JOURNAL_KEY); } catch (_) {}
    state.syncNotice = "Exemple fictif « Lucas » effacé (vos positions réelles sont intactes).";
    renderAll();
  }

  /** Retrait d'une position affichée (démo : local uniquement, jamais de suppression cloud ni de tombstone). */
  async function removePositionFromUi(instId) {
    const core = getCore170();
    const demoShown = isDemoShown();
    const res = core.removeDisplayedPosition(instId, readMapKey(POS_STORAGE_KEY), readDemoPositionsMap(), demoShown);
    if (res.removedDemo || !res.cloudDelete) {
      if (demoShown) writeKey(DEMO_POS_KEY, res.demo);
      else localStorage.setItem(POS_STORAGE_KEY, JSON.stringify(res.real));
      return { cloud: false };
    }
    const cs = getCloudSync();
    if (cs && typeof cs.deletePosition === "function") {
      try { await cs.deletePosition(instId); } catch (_) {}
    }
    const cur = readMapKey(POS_STORAGE_KEY);
    delete cur[instId];
    localStorage.setItem(POS_STORAGE_KEY, JSON.stringify(cur));
    return { cloud: true };
  }

  async function fetchJsonWithTimeout(url, timeoutMs) {
    const ctrl = typeof AbortController === "function" ? new AbortController() : null;
    const timer = ctrl ? setTimeout(() => ctrl.abort(), timeoutMs || 6500) : null;
    try {
      const res = await fetch(url, ctrl ? { signal: ctrl.signal } : undefined);
      if (!res.ok) throw new Error("HTTP " + res.status);
      return await res.json();
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  async function refreshMarketData() {
    const core = getCore170();
    if (!core || state.loadingMarket) return;
    state.loadingMarket = true;
    renderHeader();

    const tasks = [];
    for (const asset of core.WATCHLIST) {
      for (const tf of core.TIMEFRAMES) {
        const limit = tf === "1D" ? 95 : 40;
        const url = OKX_API_BASE + "/api/v5/market/candles?instId=" + encodeURIComponent(asset.instId) + "&bar=" + encodeURIComponent(tf) + "&limit=" + limit;
        tasks.push({ instId: asset.instId, tf, url });
      }
    }

    let okCount = 0;
    const nextMap = {};
    // Batches de 6 requêtes pour rester poli envers l'API publique OKX
    for (let i = 0; i < tasks.length; i += 6) {
      const batch = tasks.slice(i, i + 6);
      const settled = await Promise.allSettled(
        batch.map(async (t) => {
          const json = await fetchJsonWithTimeout(t.url, 6500);
          const candles = core.parseOkxCandles(json && json.data);
          return { instId: t.instId, tf: t.tf, candles };
        })
      );
      for (const r of settled) {
        if (r.status === "fulfilled" && r.value.candles.length >= 15) {
          if (!nextMap[r.value.instId]) nextMap[r.value.instId] = {};
          nextMap[r.value.instId][r.value.tf] = r.value.candles;
          okCount++;
        }
      }
    }

    if (okCount >= 4) {
      state.candlesByInstAndTf = nextMap;
      state.isFallback = false;
      state.lastSuccessAt = Date.now();
      state.fallbackSnapshot = null;
    } else {
      state.isFallback = true;
      state.fallbackSnapshot = core.getFallbackMarketSnapshot();
    }

    state.lastFetchParis = parisNowStr();
    state.loadingMarket = false;
    renderAll();
  }

  function getAssetMetrics(instId) {
    const core = getCore170();
    if (!core) return null;
    if (!state.isFallback && state.candlesByInstAndTf[instId]) {
      return core.computeAssetIndicators(state.candlesByInstAndTf[instId]);
    }
    const snap = state.fallbackSnapshot || core.getFallbackMarketSnapshot();
    return snap.assets[instId] || snap.assets["BTC-USDT-SWAP"];
  }

  function getHeatmapData() {
    const core = getCore170();
    if (!core) return { timeframes: [], rows: [], compressedCells: 0, expansionCells: 0, totalCells: 0 };
    if (!state.isFallback && Object.keys(state.candlesByInstAndTf).length > 0) {
      return core.buildMultiTfHeatmap(state.candlesByInstAndTf, core.WATCHLIST);
    }
    const snap = state.fallbackSnapshot || core.getFallbackMarketSnapshot();
    const rows = core.WATCHLIST.map((a) => {
      const m = snap.assets[a.instId] || snap.assets["BTC-USDT-SWAP"];
      const cells = m.compressionByTf || {};
      const scores = core.TIMEFRAMES.map((tf) => cells[tf] && cells[tf].score).filter((x) => Number.isFinite(x));
      const avg = scores.length ? Math.round(scores.reduce((s, v) => s + v, 0) / scores.length) : null;
      return {
        instId: a.instId,
        symbol: a.symbol,
        name: a.name,
        price: m.price,
        change24hPct: m.change24hPct,
        pressureScore: m.pressure ? m.pressure.score : null,
        regime: m.regime,
        avgCompression: avg,
        cells,
      };
    });
    let comp = 0;
    let exp = 0;
    let tot = 0;
    for (const r of rows) {
      for (const tf of core.TIMEFRAMES) {
        if (r.cells[tf] && r.cells[tf].score !== null) {
          tot++;
          if (r.cells[tf].state === "Compression") comp++;
          if (r.cells[tf].state === "Expansion") exp++;
        }
      }
    }
    return { timeframes: core.TIMEFRAMES.slice(), rows, compressedCells: comp, expansionCells: exp, totalCells: tot };
  }

  function getPricesAndAtrForPositions() {
    const core = getCore170();
    const pricesByInst = {};
    const atrByInst = {};
    if (!core) return { pricesByInst, atrByInst };
    for (const a of core.WATCHLIST) {
      const m = getAssetMetrics(a.instId);
      if (!m) continue;
      if (m.price !== null) pricesByInst[a.instId] = m.price;
      const atrObj = state.atrTf === "4H" ? m.atr4h : m.atr15m;
      if (atrObj && atrObj.atr !== null) atrByInst[a.instId] = atrObj.atr;
    }
    return { pricesByInst, atrByInst };
  }

  function renderHelpBox(key) {
    const core = getCore170();
    if (!core || !state.openHelps[key] || !core.INDICATOR_EXPLAINERS[key]) return "";
    const info = core.INDICATOR_EXPLAINERS[key];
    return '<div class="v170-help-box"><strong>Ce que ça ne dit PAS :</strong> ' + esc(info.not) + '</div>';
  }

  /** O2 v2.0 : la pastille historique suit l'état hors ligne du navigateur / du flux WS. */
  function isFluxOffline() {
    if (typeof navigator !== "undefined" && navigator.onLine === false) return true;
    if (state.fluxOffline) return true;
    try {
      if (window.PrismV200Ws && typeof window.PrismV200Ws.getSharedManager === "function") {
        return window.PrismV200Ws.getSharedManager().getState().status === "offline";
      }
    } catch (_) {}
    return false;
  }

  function parisHm(ms) {
    try {
      return new Intl.DateTimeFormat("fr-FR", { timeZone: "Europe/Paris", hour: "2-digit", minute: "2-digit" }).format(new Date(ms));
    } catch (_) { return ""; }
  }

  function offlineSourceText() {
    if (state.lastSuccessAt) return "Hors ligne · Données non actualisées depuis " + parisHm(state.lastSuccessAt) + " (Paris)";
    if (state.isFallback && state.lastFetchParis !== "—") return "Hors ligne · État dégradé (repli local)";
    return "Hors ligne · Données publiques OKX indisponibles";
  }

  function okxLiveSourceLabel(instId) {
    if (typeof window.__PRISM_OKX_SOURCE_LABEL__ === "function") {
      try { return instId === undefined ? window.__PRISM_OKX_SOURCE_LABEL__() : window.__PRISM_OKX_SOURCE_LABEL__(instId); } catch (_) {}
    }
    return "Source : OKX · temps réel";
  }

  function headerSource() {
    const fluxOff = isFluxOffline();
    const srcCls = (state.isFallback || fluxOff) ? "is-degraded" : "is-live";
    const srcTxt = fluxOff
      ? offlineSourceText()
      : state.loadingMarket
      ? "Actualisation OKX…"
      : (state.isFallback ? "État dégradé · Données d’exemple · pédagogique · pas de cotation en direct · " + state.lastFetchParis : okxLiveSourceLabel() + " · " + state.lastFetchParis);

    let active = window.__PRISM_ACTIVE_SOURCE__ || null;
    if (!active) {
      const bridge = window.__PRISM_V120_BRIDGE__;
      const appState = bridge && typeof bridge.getState === "function" ? bridge.getState() : null;
      if (appState && appState.replay && appState.replay.active) {
        active = { kind: "replay", label: okxLiveSourceLabel().replace(/ · temps réel$/, "") + " · données historiques · Replay" };
      }
    }
    let headerCls = srcCls;
    let headerTxt = srcTxt;
    if (active && active.label) {
      headerTxt = active.label;
      headerCls = active.kind === "demo" ? "is-degraded" : "is-historical";
      if (typeof navigator !== "undefined" && navigator.onLine === false) headerTxt += " · Hors ligne";
    }
    return { cls: headerCls, txt: headerTxt, cryptoTxt: srcTxt };
  }

  function renderHeader() {
    const el = document.getElementById("v170Header");
    if (!el) return;
    const source = headerSource();
    el.innerHTML = [
      '<div class="v170-brand">',
      '  <img src="logo-prism.svg" alt="PRISM">',
      '  <div>',
      '    <div class="v170-brand-title">PRISM Terminal <span class="v170-ver-pill">v2.1</span></div>',
      '    <div class="v170-brand-sub">Comprendre avant d\'agir · 0 VIP • 0 lien affilié • 0 signal</div>',
      '  </div>',
      '</div>',
      '<div class="v170-header-actions">',
      '  <span class="v170-source-pill ' + source.cls + '" data-crypto-source="' + esc(source.cryptoTxt) + '" style="max-width:100%;white-space:normal;overflow-wrap:anywhere;">' + esc(source.txt) + '</span>',
      '  <div class="v170-style-seg" role="group" aria-label="Style et horizon d\'observation">',
      '    <span class="v170-style-seg-lbl">Style / Horizon</span>',
      '    <button type="button" class="v170-style-btn' + (state.tradingStyle === "dca" ? " active" : "") + '" data-v170-style="dca">DCA</button>',
      '    <button type="button" class="v170-style-btn' + (state.tradingStyle === "spot" ? " active" : "") + '" data-v170-style="spot">Spot</button>',
      '    <button type="button" class="v170-style-btn' + (state.tradingStyle === "swing" ? " active" : "") + '" data-v170-style="swing">Swing</button>',
      '    <button type="button" class="v170-style-btn' + (state.tradingStyle === "intraday" ? " active" : "") + '" data-v170-style="intraday">Intraday</button>',
      '    <button type="button" class="v170-style-btn' + (state.tradingStyle === "scalping" ? " active" : "") + '" data-v170-style="scalping">Scalping</button>',
      '  </div>',
      '  <button type="button" id="v170PrivacyBtn" class="v170-btn sm' + (state.privacyMode ? " active" : "") + '" aria-pressed="' + (state.privacyMode ? "true" : "false") + '">' + (state.privacyMode ? "🙈 Vie privée : ON" : "👁 Mode Vie privée") + '</button>',
      '  <button type="button" id="v170ClassicBtn" class="v170-btn sm' + (state.classicChart ? " active" : "") + '">' + (state.classicChart ? "← Retour v1.7" : "📈 Graphique complet") + '</button>',
      '  <button type="button" id="v170ThemeBtn" class="v170-btn sm" aria-label="Basculer le thème">☀ / ☾</button>',
      '</div>',
    ].join("");

    el.querySelectorAll("[data-v170-style]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const nextStyle = btn.dataset.v170Style;
        if (!["dca", "spot", "swing", "intraday", "scalping"].includes(nextStyle)) return;
        state.tradingStyle = nextStyle;
        const cfg = getStyleCfg();
        if (cfg && cfg.defaultAtrTf) state.atrTf = cfg.defaultAtrTf;
        try { localStorage.setItem(STYLE_STORAGE_KEY, nextStyle); } catch (_) {}
        renderAll();
      });
    });
    const privBtn = document.getElementById("v170PrivacyBtn");
    if (privBtn) {
      privBtn.addEventListener("click", () => {
        state.privacyMode = !state.privacyMode;
        try { localStorage.setItem(PRIVACY_STORAGE_KEY, state.privacyMode ? "1" : "0"); } catch (_) {}
        renderAll();
      });
    }
    const classicBtn = document.getElementById("v170ClassicBtn");
    if (classicBtn) {
      classicBtn.addEventListener("click", () => {
        state.classicChart = !state.classicChart;
        document.body.classList.toggle("v170-show-classic", state.classicChart);
        renderHeader();
        // v1.7.6 : repartir du haut de page à chaque bascule.
        try { window.scrollTo(0, 0); } catch (_) {}
        // Le graphique classique a été initialisé masqué (display:none) : forcer un recalcul de taille.
        if (state.classicChart) {
          try { window.dispatchEvent(new Event("resize")); } catch (_) {}
          setTimeout(() => { try { window.dispatchEvent(new Event("resize")); } catch (_) {} }, 250);
        }
      });
    }
    const themeBtn = document.getElementById("v170ThemeBtn");
    if (themeBtn) {
      themeBtn.addEventListener("click", () => {
        const html = document.documentElement;
        const next = html.getAttribute("data-theme") === "light" ? "dark" : "light";
        html.setAttribute("data-theme", next);
      });
    }
  }

  function renderTabs() {
    const desk = document.getElementById("v170TabsWrap");
    const mob = document.getElementById("v170MobileBar");
    const current = TABS.find((t) => t.id === state.activeTab) || TABS[0];

    if (desk) {
      const btns = TABS.map((t) => {
        const act = t.id === state.activeTab ? " active" : "";
        return '<button type="button" class="v170-tab-btn' + act + '" data-v170-tab="' + t.id + '" role="tab" aria-selected="' + (act ? "true" : "false") + '"><span class="v170-tab-num">' + t.num + '</span><span>' + esc(t.label) + '</span></button>';
      }).join("");
      desk.innerHTML = [
        '<div class="v170-tabs" role="tablist">' + btns + '</div>',
        '<div class="v170-tab-subtitle">',
        '  <span>' + esc(current.subtitle) + '</span>',
        '  <span class="v170-badge neutral">100 % descriptif · 0 signal · 0 exécution</span>',
        '</div>',
      ].join("");
    }

    if (mob) {
      mob.innerHTML = TABS.map((t) => {
        const act = t.id === state.activeTab ? " active" : "";
        return '<button type="button" class="v170-m-btn' + act + '" data-v170-tab="' + t.id + '"><span class="v170-m-ico">' + t.icon + '</span><span>' + esc(t.short) + '</span></button>';
      }).join("");
    }

    document.querySelectorAll("[data-v170-tab]").forEach((btn) => {
      btn.addEventListener("click", () => {
        setActiveTab(btn.dataset.v170Tab);
      });
    });
  }

  function setActiveTab(tabId) {
    if (!TABS.some((t) => t.id === tabId)) return;
    state.activeTab = tabId;
    try { localStorage.setItem(ACTIVE_TAB_KEY, tabId); } catch (_) {}
    const apply = () => {
      renderTabs();
      document.querySelectorAll(".v170-pane").forEach((p) => {
        p.classList.toggle("active", p.id === "v170-pane-" + tabId);
      });
    };
    const reduceMotion = typeof window !== "undefined" && window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (typeof document !== "undefined" && typeof document.startViewTransition === "function" && !reduceMotion) {
      try {
        document.startViewTransition(apply);
      } catch (_) {
        apply();
      }
    } else {
      apply();
    }
    window.scrollTo({ top: 0, behavior: reduceMotion ? "auto" : "smooth" });
  }

  // -------------------------------------------------------------------------
  // ONGLET 1 : VUE D'ENSEMBLE & INDICATEURS
  // -------------------------------------------------------------------------
  function renderOverviewPane() {
    const pane = document.getElementById("v170-pane-overview");
    const core = getCore170();
    if (!pane || !core) return;

    const m = getAssetMetrics(state.selectedInstId);
    const hm = getHeatmapData();
    const assetObj = core.WATCHLIST.find((a) => a.instId === state.selectedInstId) || core.WATCHLIST[0];
    const exp = core.INDICATOR_EXPLAINERS;
    const stCfg = getStyleCfg();

    const degradedBanner = state.isFallback
      ? '<div class="v170-banner warn"><span><strong>État dégradé :</strong> l\'API publique OKX ne répond pas pour le moment. Les chiffres affichés sont un <strong>repli pédagogique local</strong> (pas du temps réel).</span><button type="button" id="v170RetryOkxBtn" class="v170-btn sm">↻ Réessayer OKX</button></div>'
      : "";

    const assetPills = core.WATCHLIST.map((a) => {
      const act = a.instId === state.selectedInstId ? " active" : "";
      return '<button type="button" class="v170-asset-pill' + act + '" data-v170-asset="' + a.instId + '">' + esc(a.symbol) + '</button>';
    }).join("");

    const chgCls = m && m.change24hPct !== null ? (m.change24hPct >= 0 ? "ok" : "danger") : "neutral";
    const dataBadge = isFluxOffline()
      ? '<span class="v170-badge warn">Hors ligne</span>'
      : state.isFallback
      ? '<span class="v170-badge warn">Données d’exemple · pédagogique · pas de cotation en direct</span>'
      : '<span class="v170-badge ok">' + esc(okxLiveSourceLabel(state.selectedInstId)) + '</span>';

    const rangeRows = (m && Array.isArray(m.rangePositions) ? m.rangePositions : []).map((r) => {
      const pct = r.pct !== null ? r.pct : 0;
      return [
        '<div class="v170-range-row">',
        '  <span><strong>' + esc(r.label) + '</strong></span>',
        '  <div class="v170-bar-track" aria-label="Position dans le range ' + esc(r.label) + '"><div class="v170-bar-fill" style="width:' + pct + '%;"></div></div>',
        '  <span style="text-align:right;font-weight:700;">' + (r.pct !== null ? r.pct + " %" : "—") + '</span>',
        '</div>',
        '<div style="font-size:11.5px;color:var(--v17-muted);margin-top:-8px;">Historique sur ' + (r.barsUsed || 0) + ' barres · 0 % = bas du range, 100 % = haut du range</div>',
      ].join("");
    }).join("");

    const hmRows = hm.rows.map((row) => {
      const isSel = row.instId === state.selectedInstId;
      const cellsHtml = hm.timeframes.map((tf) => {
        const c = row.cells[tf] || { score: null, state: "Neutre", level: "neutral", atrPct: null, lookbackBars: 30 };
        const cls = c.level === "compression" ? "compression" : (c.level === "expansion" ? "expansion" : "neutral");
        const atrTxt = c.atrPct !== null ? "ATR " + c.atrPct.toFixed(2).replace(".", ",") + " %" : "—";
        return '<td><div class="v170-hm-cell ' + cls + '"><span>' + esc(c.state) + '</span><small>' + (c.score !== null ? c.score + "/100 · " : "") + esc(atrTxt) + '</small></div></td>';
      }).join("");
      return [
        '<tr data-v170-hm-row="' + esc(row.instId) + '" style="cursor:pointer;' + (isSel ? "outline:1px solid var(--v17-accent);" : "") + '">',
        '  <td><strong>' + esc(row.symbol) + '</strong> <span style="color:var(--v17-muted);font-size:12.5px;">' + esc(row.name) + '</span><div style="font-size:12px;color:var(--v17-muted);">' + esc(fmtPx(row.price)) + '</div></td>',
        cellsHtml,
        '  <td><span class="v170-badge neutral">' + esc(row.regime ? row.regime.label : "Neutre") + '</span></td>',
        '</tr>',
      ].join("");
    }).join("");

    pane.innerHTML = [
      degradedBanner,
      '<div class="v170-banner info"><span><strong>Profil d\'observation : ' + esc(stCfg.label) + ' (' + esc(stCfg.horizons) + ')</strong> — ' + esc(stCfg.focusNote) + '</span><span class="v170-badge neutral">Descriptif uniquement · 0 recommandation de style</span></div>',
      '<div class="v170-asset-bar">',
      '  <div class="v170-asset-pills">' + assetPills + '</div>',
      '  <div class="v170-live-strip">',
      '    ' + dataBadge,
      '    <span class="v170-badge info">Calcul local PRISM</span>',
      '    <span class="v170-price-big">' + esc(assetObj.symbol) + ' ' + esc(fmtPx(m && m.price)) + '</span>',
      '    <span class="v170-badge ' + chgCls + '">24h : ' + esc(fmtPct(m && m.change24hPct, true)) + '</span>',
      '    <button type="button" id="v170RefreshBtn" class="v170-btn sm">↻ Actualiser</button>',
      '  </div>',
      '</div>',

      // 4 INDICATEURS PRINCIPAUX PRISM
      '<div class="v170-grid-4">',
      '  <div class="v170-card">',
      '    <div class="v170-card-head"><h2 class="v170-card-title">' + esc(exp.pressure.title) + '</h2><button type="button" class="v170-help-btn' + (state.openHelps.pressure ? " open" : "") + '" data-v170-help="pressure" aria-label="Explication Indice de volatilité et d’activité">?</button></div>',
      '    <p class="v170-card-short">' + esc(exp.pressure.short) + '</p>',
      '    <div class="v170-kpi-val">' + (m && m.pressure && m.pressure.score !== null ? m.pressure.score + '<span style="font-size:15px;color:var(--v17-muted);"> / 100</span>' : "—") + '</div>',
      '    <div class="v170-tag-row"><span class="v170-badge ' + "neutral" + '">' + esc(m && m.pressure ? m.pressure.label : "—") + '</span><span class="v170-badge neutral">Calcul local</span></div>',
      renderHelpBox("pressure"),
      '  </div>',

      '  <div class="v170-card">',
      '    <div class="v170-card-head"><h2 class="v170-card-title">' + esc(exp.atr.title) + '</h2><button type="button" class="v170-help-btn' + (state.openHelps.atr ? " open" : "") + '" data-v170-help="atr" aria-label="Explication ATR">?</button></div>',
      '    <p class="v170-card-short">' + esc(exp.atr.short) + '</p>',
      '    <div class="v170-kpi-val">' + esc(fmtPct(m && m.atr15m ? m.atr15m.atrPct : null, false)) + ' <span style="font-size:14px;color:var(--v17-muted);">15m</span></div>',
      '    <div class="v170-kpi-sub">ATR% 4H : <strong>' + esc(fmtPct(m && m.atr4h ? m.atr4h.atrPct : null, false)) + '</strong> · historique sur 14 barres</div>',
      renderHelpBox("atr"),
      '  </div>',

      '  <div class="v170-card">',
      '    <div class="v170-card-head"><h2 class="v170-card-title">' + esc(exp.relVol.title) + '</h2><button type="button" class="v170-help-btn' + (state.openHelps.relVol ? " open" : "") + '" data-v170-help="relVol" aria-label="Explication Volume relatif">?</button></div>',
      '    <p class="v170-card-short">' + esc(exp.relVol.short) + '</p>',
      '    <div class="v170-kpi-val">' + (m && m.relVol && m.relVol.ratio !== null ? "×" + m.relVol.ratio.toFixed(2).replace(".", ",") : "—") + '</div>',
      '    <div class="v170-tag-row"><span class="v170-badge info">' + esc(m && m.relVol ? m.relVol.label : "—") + '</span><span class="v170-badge neutral">Historique 20 barres</span></div>',
      renderHelpBox("relVol"),
      '  </div>',

      '  <div class="v170-card">',
      '    <div class="v170-card-head"><h2 class="v170-card-title">' + esc(exp.regime.title) + '</h2><button type="button" class="v170-help-btn' + (state.openHelps.regime ? " open" : "") + '" data-v170-help="regime" aria-label="Explication Régime">?</button></div>',
      '    <p class="v170-card-short">' + esc(exp.regime.short) + '</p>',
      '    <div class="v170-kpi-val">' + esc(m && m.regime ? m.regime.label : "Neutre") + '</div>',
      '    <div class="v170-kpi-sub">Dispersion (20 barres) : <strong>' + esc(fmtPct(m && m.dispersion ? m.dispersion.stdPct : null, false)) + '</strong> (' + esc(m && m.dispersion ? m.dispersion.label : "—") + ')</div>',
      renderHelpBox("regime"),
      '  </div>',
      '</div>',

      // 2 INDICATEURS COMPLÉMENTAIRES (RATIO DE KAUFMAN + REPÈRE RANGE 7j/30j/90j)
      '<div class="v170-grid-2">',
      '  <div class="v170-card">',
      '    <div class="v170-card-head"><h2 class="v170-card-title">' + esc(exp.kaufman.title) + '</h2><button type="button" class="v170-help-btn' + (state.openHelps.kaufman ? " open" : "") + '" data-v170-help="kaufman" aria-label="Explication Kaufman">?</button></div>',
      '    <p class="v170-card-short">' + esc(exp.kaufman.short) + '</p>',
      '    <div style="display:flex;align-items:baseline;justify-content:space-between;gap:12px;margin-bottom:10px;">',
      '      <span class="v170-kpi-val">' + (m && m.kaufman && m.kaufman.pct !== null ? m.kaufman.pct + " %" : "—") + '</span>',
      '      <span class="v170-badge neutral">' + esc(m && m.kaufman ? ((m.kaufman.reading2D && m.kaufman.reading2D.label) || m.kaufman.label) : "—") + '</span>',
      '    </div>',
      '    <div class="v170-bar-track"><div class="v170-bar-fill" style="width:' + (m && m.kaufman && m.kaufman.pct !== null ? m.kaufman.pct : 0) + '%;"></div></div>',
      '    <div class="v170-kpi-sub">0 % = marché très haché · 100 % = parcours régulier · historique sur 20 barres</div>',
      renderHelpBox("kaufman"),
      '  </div>',

      '  <div class="v170-card">',
      '    <div class="v170-card-head"><h2 class="v170-card-title">' + esc(exp.rangePos.title) + '</h2><button type="button" class="v170-help-btn' + (state.openHelps.rangePos ? " open" : "") + '" data-v170-help="rangePos" aria-label="Explication Range">?</button></div>',
      '    <p class="v170-card-short">' + esc(exp.rangePos.short) + '</p>',
      '    <div class="v170-range-list">' + rangeRows + '</div>',
      renderHelpBox("rangePos"),
      '  </div>',
      '</div>',

      (state.tradingStyle === "intraday" || state.tradingStyle === "scalping") ? '<div class="v170-card" style="margin-bottom:18px;"><h2 class="v170-card-title">Profil horaire 24h (heure de Paris) &amp; Coût cumulé</h2><p class="v170-card-short">Séances majeures : Asie 01h–09h · Londres 09h–17h30 · Chevauchement Londres–NY 14h30–17h30 · New York 14h30–21h.' + (state.tradingStyle === "scalping" ? ' Rappel factuel Scalping : 10 A/R ≈ 1,20 % de frais bruts hors spread et glissement (0 incitation au surtrading).' : '') + '</p><div class="v170-tag-row"><span class="v170-badge neutral">Asie 01h–09h</span><span class="v170-badge info">Londres 09h–17h30</span><span class="v170-badge warn">Chevauchement 14h30–17h30</span><span class="v170-badge info">New York 14h30–21h</span></div></div>' : "",
      // HEATMAP MULTI-UT DE COMPRESSION
      '<div class="v170-card">',
      '  <div class="v170-card-head">',
      '    <div>',
      '      <h2 class="v170-card-title">' + esc(exp.heatmap.title) + '</h2>',
      '      <p class="v170-card-short" style="margin-bottom:6px;">' + esc(exp.heatmap.short) + '</p>',
      '    </div>',
      '    <button type="button" class="v170-help-btn' + (state.openHelps.heatmap ? " open" : "") + '" data-v170-help="heatmap" aria-label="Explication Heatmap">?</button>',
      '  </div>',
      '  <div class="v170-tag-row" style="margin-bottom:12px;">',
      '    <span class="v170-badge neutral">Compression (' + hm.compressedCells + ')</span>',
      '    <span class="v170-badge info">Neutre (' + Math.max(0, hm.totalCells - hm.compressedCells - hm.expansionCells) + ')</span>',
      '    <span class="v170-badge neutral">Expansion (' + hm.expansionCells + ')</span>',
      '    <span class="v170-badge neutral">Calcul local · historique sur 30 barres · Cliquer une ligne pour détailler</span>',
      '  </div>',
      '  <div class="v170-heatmap-wrap">',
      '    <table class="v170-heatmap-table">',
      '      <thead><tr><th>Actif</th><th>15m</th><th>1H</th><th>4H</th><th>1J</th><th>Régime</th></tr></thead>',
      '      <tbody>' + hmRows + '</tbody>',
      '    </table>',
      '  </div>',
      renderHelpBox("heatmap"),
      '</div>',
    ].join("");

    pane.querySelectorAll("[data-v170-asset]").forEach((b) => {
      b.addEventListener("click", () => {
        state.selectedInstId = b.dataset.v170Asset;
        renderOverviewPane();
      });
    });
    pane.querySelectorAll("[data-v170-hm-row]").forEach((tr) => {
      tr.addEventListener("click", () => {
        state.selectedInstId = tr.dataset.v170HmRow;
        renderOverviewPane();
      });
    });
    pane.querySelectorAll("[data-v170-help]").forEach((b) => {
      b.addEventListener("click", () => {
        const k = b.dataset.v170Help;
        state.openHelps[k] = !state.openHelps[k];
        renderOverviewPane();
      });
    });
    const refBtn = document.getElementById("v170RefreshBtn");
    if (refBtn) refBtn.addEventListener("click", () => refreshMarketData());
    const retryBtn = document.getElementById("v170RetryOkxBtn");
    if (retryBtn) retryBtn.addEventListener("click", () => refreshMarketData());
  }

  // -------------------------------------------------------------------------
  // ONGLET 2 : GARDE-FOU & POSITIONS
  // -------------------------------------------------------------------------
  function renderGuardPane() {
    const pane = document.getElementById("v170-pane-guard");
    const core160 = getCore160();
    const core170 = getCore170();
    if (!pane || !core160 || !core170) return;

    const map = readDisplayedPositionsMap();
    const demoShown = isDemoShown();
    const cap = readRiskCap();
    const mkt = getPricesAndAtrForPositions();
    const summary = core160.computePortfolioRiskSummary(map, {
      pricesByInst: mkt.pricesByInst,
      atrByInst: mkt.atrByInst,
      riskCapUsdc: cap,
    });
    const demoActive = hasDemoPositions();
    const stCfg = getStyleCfg();

    const alertHtml = [];
    if (summary.itemsWithoutStop > 0) {
      alertHtml.push('<div class="v170-banner danger"><span><strong>⚠ ALERTE BLOQUANTE — Stop manquant :</strong> ' + summary.itemsWithoutStop + ' position(s) sans stop — risque non borné (exclu du cumul). Ajoutez un stop avant tout suivi.</span></div>');
    }
    if (summary.itemsStopWrongSide > 0) {
      alertHtml.push('<div class="v170-banner danger"><span><strong>⚠ ALERTE BLOQUANTE — Stop mal placé :</strong> ' + summary.itemsStopWrongSide + ' position(s) avec stop du mauvais côté du prix d\'entrée.</span></div>');
    }
    if (summary.itemsLeverageAbove1 > 0) {
      alertHtml.push('<div class="v170-banner danger"><span><strong>🔴 Levier &gt; 1× (limite PRISM) :</strong> ' + summary.itemsLeverageAbove1 + ' position(s) au-delà de 1× (' + esc(summary.leverageAbove1InstIds.map((id) => id.replace("-USDT-SWAP", "")).join(", ")) + '). Le cadre PRISM fixe le levier maximal à 1×.</span></div>');
    }
    if (summary.overCap) {
      alertHtml.push('<div class="v170-banner warn"><span><strong>Plafond de risque dépassé :</strong> risque net estimé ' + esc(fmtUsdc(summary.totalRiskNetUsdc, false)) + ' supérieur au plafond configuré (' + esc(fmtUsdc(cap, false)) + ').</span></div>');
    }

    const posCards = summary.items.length === 0
      ? '<div class="v170-card" style="text-align:center;padding:28px;"><p style="margin:0 0 12px;color:var(--v17-muted);">Aucune position enregistrée pour le moment.</p><button type="button" class="v170-btn primary" data-v170-load-demo>🧪 Charger l\'exemple fictif (Lucas)</button></div>'
      : summary.items.map((p) => {
          const dangerCls = (p.leverageAboveLimit || p.stopMissing || p.stopWrongSide) ? " is-danger" : "";
          const badges = [
            '<span class="v170-badge ' + (p.side === "LONG" ? "info" : "warn") + '">' + esc(p.side) + '</span>',
            '<span class="v170-badge ' + (p.leverageAboveLimit ? "danger" : ((!p.stopMissing && !p.stopWrongSide) ? "ok" : "neutral")) + '">' + (p.leverageAboveLimit ? "🔴 Levier " + p.leverage + "× — Levier > 1× (limite PRISM)" : "Levier " + p.leverage + "×") + '</span>',
          ];
          if (p.stopMissing) badges.push('<span class="v170-badge danger">⚠ Sans stop (risque non borné)</span>');
          if (p.stopWrongSide) badges.push('<span class="v170-badge danger">⚠ Stop du mauvais côté</span>');
          const rawPos = map[p.instId];
          if (demoShown || (rawPos && rawPos.isDemo)) badges.push('<span class="v170-badge info">Exemple fictif</span>');

          return [
            '<div class="v170-pos-card' + dangerCls + '">',
            '  <div class="v170-pos-top">',
            '    <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;"><strong>' + esc(p.instId.replace("-USDT-SWAP", "")) + '</strong> ' + badges.join(" ") + '</div>',
            '    <button type="button" class="v170-btn sm danger-outline" data-v170-del-pos="' + esc(p.instId) + '"' + (demoShown ? ' data-v170-del-demo="1"' : '') + '>Clôturer / Retirer</button>',
            '  </div>',
            '  <div class="v170-pos-meta">',
            '    <span>Entrée : <strong>' + esc(fmtPx(p.entry)) + '</strong></span>',
            '    <span>Stop : <strong>' + esc(fmtPx(p.stop)) + '</strong></span>',
            stCfg.hidePerpNoise ? '' : '    <span>Liquidation : <strong>' + esc(fmtPx(p.liq)) + '</strong></span>',
            '    <span>Marge : <strong>' + esc(fmtUsdc(p.margin, false)) + '</strong></span>',
            '    <span>Risque net (frais 0,12 % A/R) : <strong>' + esc(fmtUsdc(p.riskNetUsdc, false)) + '</strong></span>',
            stCfg.hidePerpNoise ? '    <span>Mode Spot : <strong>bruit perpétuel masqué</strong></span>' : '    <span>Distance SL → Liq. : <strong>' + esc(fmtPct(p.stopToLiqPct, false)) + '</strong></span>',
            '  </div>',
            '</div>',
          ].join("");
        }).join("");

    // Journal Ouvert / Clôturé
    const journalAll = readDisplayedJournalList();
    const jFiltered = core160.filterJournalEntries(journalAll, state.journalFilter);
    const jRows = jFiltered.items.length === 0
      ? '<p style="color:var(--v17-muted);font-size:13.5px;margin:8px 0 0;">Aucune entrée de journal dans ce filtre.</p>'
      : jFiltered.items.slice(0, 12).map((entry) => {
          const st = core160.normalizeJournalStatus(entry.status);
          const isOpen = st === "ouvert";
          return [
            '<div class="v170-pos-card" style="margin-bottom:8px;">',
            '  <div class="v170-pos-top" style="margin-bottom:4px;">',
            '    <div><strong>' + esc((entry.instId || "Note").replace("-USDT-SWAP", "")) + '</strong> <span class="v170-badge ' + (isOpen ? "ok" : "neutral") + '">' + (isOpen ? "Ouvert" : "Clôturé") + '</span></div>',
            '    <button type="button" class="v170-btn sm" data-v170-toggle-j="' + esc(entry.id || "") + '">' + (isOpen ? "Marquer Clôturé" : "Rouvrir") + '</button>',
            '  </div>',
            '  <div style="font-size:13.5px;color:var(--v17-muted);">' + esc(entry.note || "—") + '</div>',
            '</div>',
          ].join("");
        }).join("");

    pane.innerHTML = [
      state.syncNotice ? '<div class="v170-banner info"><span>' + esc(state.syncNotice) + '</span></div>' : "",
      '<div class="v170-card" style="margin-bottom:18px;">',
      '  <div class="v170-card-head">',
      '    <div><h2 class="v170-card-title">Actions rapides &amp; Synchro Cloud (PC ↔ iPad)</h2><p class="v170-card-short" style="margin-bottom:0;">Testez en 1 clic avec l\'exemple fictif ou synchronisez vos positions (anti-réimport des clôtures et horodatage préservés).</p></div>',
      '  </div>',
      '  <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap;margin-top:12px;">',
      '    <button type="button" class="v170-btn primary" data-v170-load-demo>🧪 Charger l\'exemple fictif (Lucas)</button>',
      demoActive ? '<button type="button" class="v170-btn danger-outline" data-v170-clear-demo>🗑 Effacer l\'exemple fictif</button>' : "",
      '    <button type="button" id="v170CloudSyncNowBtn" class="v170-btn">☁ Synchroniser PC ↔ iPad</button>',
      '    <button type="button" id="v170CloudCfgBtn" class="v170-btn">⚙ Configurer Cloud</button>',
      '    <label style="display:inline-flex;align-items:center;gap:8px;font-size:13.5px;color:var(--v17-muted);margin-left:auto;">Plafond risque (USDC) : <input id="v170RiskCapInput" type="number" min="1" step="10" value="' + esc(cap) + '" style="width:92px;min-height:40px;padding:0 8px;border-radius:8px;border:1px solid var(--v17-border-strong);background:var(--v17-surface-2);color:var(--v17-text);font-size:15px;"></label>',
      '  </div>',
      '</div>',

      '<div class="v170-alert-stack">' + alertHtml.join("") + '</div>',

      '<div class="v170-banner info">',
      '  <span><strong>Fiche Coût &amp; Risque :</strong> ' + esc(stCfg.costLabel || core170.COST_RISK_LABEL) + '</span>',
      '  <span class="v170-badge info">' + esc(summary.riskFrameworkLabel) + '</span>',
      '</div>',

      '<div class="v170-grid-4">',
      '  <div class="v170-card"><h3 class="v170-card-title">Positions ouvertes</h3><p class="v170-card-short">Nombre de positions suivies localement ou via Cloud.</p><div class="v170-kpi-val">' + summary.count + '</div></div>',
      '  <div class="v170-card"><h3 class="v170-card-title">Exposition totale</h3><p class="v170-card-short">Somme des tailles exposées (marge × levier).</p><div class="v170-kpi-val">' + esc(fmtUsdc(summary.totalExposureUsdc, false)) + '</div><div class="v170-kpi-sub">Marge engagée : ' + esc(fmtUsdc(summary.totalMarginUsdc, false)) + '</div></div>',
      '  <div class="v170-card"><h3 class="v170-card-title">Risque cumulé net</h3><p class="v170-card-short">Risque estimé si le stop est touché, frais estimés 0,12 % A/R inclus — hors glissement &amp; funding (comptés à part, comme estimations, dans la fiche Coût estimé d\'aller-retour ci-dessus).</p><div class="v170-kpi-val" style="color:' + (summary.overCap ? "var(--v17-danger)" : "var(--v17-ok)") + ';">' + esc(fmtUsdc(summary.totalRiskNetUsdc, false)) + '</div><div class="v170-kpi-sub">Dont frais A/R estimés : ' + esc(fmtUsdc(summary.totalFeesEstUsdc, false)) + '</div></div>',
      '  <div class="v170-card"><h3 class="v170-card-title">Corrélation directionnelle</h3><p class="v170-card-short">Répartition Long / Short de vos positions actives.</p><div class="v170-kpi-val">' + esc((summary.correlation && summary.correlation.dominantSide) ? (summary.correlation.concentrationPct + " % " + summary.correlation.dominantSide) : "Neutre") + '</div><div class="v170-kpi-sub">' + summary.longCount + ' LONG · ' + summary.shortCount + ' SHORT</div></div>',
      '</div>',

      '<div class="v170-card" style="margin-bottom:18px;">',
      '  <h2 class="v170-card-title">Mes positions &amp; distances liquidation</h2>',
      '  <p class="v170-card-short">Chaque ligne contrôle le stop, le levier (limite 1×), les frais 0,12 % A/R et la marge de sécurité avant liquidation.</p>',
      posCards,
      '  <form id="v170AddPosForm" style="margin-top:16px;padding-top:14px;border-top:1px solid var(--v17-border);">',
      '    <strong style="font-size:14px;">Ajouter / mettre à jour une position (local + synchro)</strong>',
      '    <div class="v170-form-grid">',
      '      <label class="v170-field">Actif<select name="instId">' + core170.WATCHLIST.map((a) => '<option value="' + a.instId + '">' + a.symbol + '</option>').join("") + '</select></label>',
      '      <label class="v170-field">Sens<select name="side"><option value="LONG">LONG</option><option value="SHORT">SHORT</option></select></label>',
      '      <label class="v170-field">Entrée ($)<input name="entry" type="number" step="any" required placeholder="47200"></label>',
      '      <label class="v170-field">Stop ($)<input name="stop" type="number" step="any" placeholder="46100"></label>',
      '      <label class="v170-field">Marge (USDC)<input name="margin" type="number" step="any" required placeholder="500"></label>',
      '      <label class="v170-field">Levier (≤ 1× PRISM)<input name="leverage" type="number" step="0.5" min="1" value="1"></label>',
      '    </div>',
      '    <div style="margin-top:12px;"><button type="submit" class="v170-btn primary">Enregistrer la position</button></div>',
      '  </form>',
      '</div>',

      '<div class="v170-card">',
      '  <div class="v170-card-head">',
      '    <div><h2 class="v170-card-title">Journal — Statut Ouvert / Clôturé</h2><p class="v170-card-short">Suivez vos notes de discipline et basculez leur statut en 1 clic (' + jFiltered.ouverts + ' ouvert(s) · ' + jFiltered.clotures + ' clôturé(s)).</p></div>',
      '    <div style="display:flex;gap:6px;flex-wrap:wrap;">',
      '      <button type="button" class="v170-btn sm' + (state.journalFilter === "all" ? " active" : "") + '" data-v170-jf="all">Toutes (' + jFiltered.total + ')</button>',
      '      <button type="button" class="v170-btn sm' + (state.journalFilter === "ouvert" ? " active" : "") + '" data-v170-jf="ouvert">Ouvertes (' + jFiltered.ouverts + ')</button>',
      '      <button type="button" class="v170-btn sm' + (state.journalFilter === "cloture" ? " active" : "") + '" data-v170-jf="cloture">Clôturées (' + jFiltered.clotures + ')</button>',
      '    </div>',
      '  </div>',
      jRows,
      '</div>',
    ].join("");

    pane.querySelectorAll("[data-v170-load-demo]").forEach((b) => b.addEventListener("click", loadLucasDemo));
    pane.querySelectorAll("[data-v170-clear-demo]").forEach((b) => b.addEventListener("click", clearLucasDemo));

    const capEl = document.getElementById("v170RiskCapInput");
    if (capEl) {
      capEl.addEventListener("change", () => {
        saveRiskCap(capEl.value);
        renderGuardPane();
        renderAnalysesPane();
      });
    }

    const syncBtn = document.getElementById("v170CloudSyncNowBtn");
    if (syncBtn) {
      syncBtn.addEventListener("click", async () => {
        const cs = getCloudSync();
        if (cs && typeof cs.syncPositionsNow === "function") {
          syncBtn.textContent = "☁ Synchronisation…";
          try {
            await cs.syncPositionsNow();
            state.syncNotice = "Synchronisation Cloud terminée à " + parisNowStr() + ".";
          } catch (_) {
            state.syncNotice = "Cloud non configuré — cliquez sur « Configurer Cloud » pour relier PC et iPad.";
          }
        } else {
          state.syncNotice = "Stockage local actif (configurez le Cloud pour relier PC et iPad).";
        }
        renderGuardPane();
      });
    }

    const cfgBtn = document.getElementById("v170CloudCfgBtn");
    if (cfgBtn) {
      cfgBtn.addEventListener("click", () => {
        const cs = getCloudSync();
        if (cs && typeof cs.openSettingsModal === "function") {
          cs.openSettingsModal();
        } else {
          const legacyBtn = document.getElementById("cloudSyncSettingsBtn");
          if (legacyBtn) legacyBtn.click();
        }
      });
    }

    pane.querySelectorAll("[data-v170-del-pos]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const instId = btn.dataset.v170DelPos;
        await removePositionFromUi(instId);
        renderAll();
      });
    });

    const form = document.getElementById("v170AddPosForm");
    if (form) {
      form.addEventListener("submit", (e) => {
        e.preventDefault();
        const fd = new FormData(form);
        const instId = String(fd.get("instId") || "BTC-USDT-SWAP");
        const side = String(fd.get("side") || "LONG");
        const entry = Number(fd.get("entry"));
        const stopRaw = fd.get("stop");
        const stop = stopRaw !== "" && stopRaw !== null ? Number(stopRaw) : null;
        const margin = Number(fd.get("margin"));
        const leverage = Math.max(1, Number(fd.get("leverage")) || 1);
        if (!Number.isFinite(entry) || entry <= 0 || !Number.isFinite(margin) || margin <= 0) return;

        const cur = readPositionsMap();
        cur[instId] = { side, entry, stop, margin, leverage, updatedAt: Date.now() };
        writePositionsMap(cur);
        const cs = getCloudSync();
        if (cs && typeof cs.markPositionSaved === "function") {
          try { cs.markPositionSaved(instId); } catch (_) {}
        }
        state.syncNotice = "Position " + instId.replace("-USDT-SWAP", "") + " enregistrée.";
        renderAll();
      });
    }

    pane.querySelectorAll("[data-v170-jf]").forEach((b) => {
      b.addEventListener("click", () => {
        state.journalFilter = b.dataset.v170Jf;
        renderGuardPane();
      });
    });

    pane.querySelectorAll("[data-v170-toggle-j]").forEach((b) => {
      b.addEventListener("click", () => {
        const id = b.dataset.v170ToggleJ;
        const demoList = readDemoJournalList();
        const dIdx = demoList.findIndex((x) => String(x.id || "") === id);
        if (dIdx >= 0) {
          const curD = core160.normalizeJournalStatus(demoList[dIdx].status);
          demoList[dIdx].status = curD === "ouvert" ? "cloture" : "ouvert";
          writeKey(DEMO_JOURNAL_KEY, demoList);
          renderGuardPane();
          return;
        }
        const list = readJournalList();
        const idx = list.findIndex((x) => String(x.id || "") === id);
        if (idx >= 0) {
          const curSt = core160.normalizeJournalStatus(list[idx].status);
          list[idx].status = curSt === "ouvert" ? "cloture" : "ouvert";
          list[idx].statusUpdatedAt = Date.now();
          writeJournalList(list);
          renderGuardPane();
        }
      });
    });
  }

  // -------------------------------------------------------------------------
  // ONGLET 3 : ANALYSES & STRESS-TEST
  // -------------------------------------------------------------------------
  function renderAnalysesPane() {
    const pane = document.getElementById("v170-pane-analyses");
    const core160 = getCore160();
    const core170 = getCore170();
    if (!pane || !core160 || !core170) return;

    const map = readDisplayedPositionsMap();
    const cap = readRiskCap();
    const mkt = getPricesAndAtrForPositions();
    const opts = { pricesByInst: mkt.pricesByInst, atrByInst: mkt.atrByInst, riskCapUsdc: cap };
    const summary = core160.computePortfolioRiskSummary(map, opts);
    const shockRes = core160.simulateMarketShock(map, state.shockPct, opts);
    const robustness = core160.computeRobustnessScore(map, opts);
    const nTrades = summary.count;

    const sampleBanner = nTrades < 10
      ? '<div class="v170-banner warn"><span><strong>Échantillon analysé : N = ' + nTrades + ' position(s)</strong> — Échantillon faible (N &lt; 10) : lecture strictement pédagogique et descriptive.</span></div>'
      : '<div class="v170-banner info"><span><strong>Échantillon analysé : N = ' + nTrades + ' positions</strong></span></div>';

    if (nTrades === 0) {
      pane.innerHTML = [
        '<div class="v170-banner warn"><span><strong>' + esc(core170.STRESS_TEST_DISCLAIMER) + '</strong></span></div>',
        sampleBanner,
        '<div class="v170-card" style="text-align:center;padding:32px;">',
        '  <h2 class="v170-card-title" style="margin-bottom:8px;">Aucune position à simuler pour le moment</h2>',
        '  <p class="v170-card-short">Chargez en 1 clic l\'exemple fictif « Lucas » pour tester immédiatement le Stress-Test, le Mètre ATR et le Score de Robustesse.</p>',
        '  <button type="button" class="v170-btn primary" data-v170-load-demo>🧪 Charger l\'exemple fictif (Lucas)</button>',
        '</div>',
      ].join("");
      pane.querySelectorAll("[data-v170-load-demo]").forEach((b) => b.addEventListener("click", loadLucasDemo));
      return;
    }

    const presets = [-30, -20, -10, -5, 5, 10, 20];
    const presetHtml = presets.map((p) => {
      const lbl = (p > 0 ? "+" : "−") + Math.abs(p) + " %";
      return '<button type="button" class="v170-btn sm' + (state.shockPct === p ? " active" : "") + '" data-v170-shock="' + p + '">' + lbl + '</button>';
    }).join("");

    const shockRows = shockRes.items.map((it) => {
      const cls = it.statusCode === "liquidated" ? "danger" : (it.statusCode === "stopped" ? "warn" : (it.statusCode === "tp" ? "ok" : "neutral"));
      return [
        '<div class="v170-pos-card" style="display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap;">',
        '  <span><strong>' + esc(it.instId.replace("-USDT-SWAP", "")) + '</strong> (' + esc(it.side) + ') · Prix simulé : ' + esc(fmtPx(it.shockedPrice)) + '</span>',
        '  <span><span class="v170-badge ' + cls + '">' + esc(it.statusLabel) + '</span> <strong class="' + signedToneCls(it.simulatedPnlUsdc) + '">' + esc(fmtUsdc(it.simulatedPnlUsdc, true)) + '</strong></span>',
        '</div>',
      ].join("");
    }).join("");

    const atrRows = summary.items.map((p) => {
      const nm = p.atrMeter || { zone: "unknown", label: "Indisponible", ratio: null };
      const cls = nm.zone === "noise" ? "danger" : (nm.zone === "border" ? "warn" : (nm.zone === "clear" ? "ok" : "neutral"));
      return [
        '<div class="v170-pos-card" style="display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap;">',
        '  <span><strong>' + esc(p.instId.replace("-USDT-SWAP", "")) + '</strong> · Distance stop : ' + esc(fmtPct(p.entryToStopPct, false)) + '</span>',
        '  <span><span class="v170-badge ' + cls + '">' + esc(nm.label) + (nm.ratio !== null ? " (" + nm.ratio.toFixed(2).replace(".", ",") + "× ATR " + state.atrTf + ")" : "") + '</span></span>',
        '</div>',
      ].join("");
    }).join("");

    const scoreColor = (robustness.score !== null && robustness.score >= 70) ? "var(--v17-ok)" : "var(--v17-accent)"; // v1.7.6 : vert émeraude si score élevé ≥ 70 (descriptif, 0 signal)
    const criteriaCards = robustness.criteria.map((c) => {
      const critOk = Number.isFinite(c.score) && Number.isFinite(c.max) && c.max > 0 && (c.score / c.max) >= 0.7;
      return [
      '<div class="v170-pos-card' + (critOk ? " v170-crit-ok" : "") + '" style="margin-bottom:0;">',
      '  <div style="display:flex;justify-content:space-between;font-weight:700;margin-bottom:4px;"><span>' + esc(c.label) + (critOk ? ' <span class="v170-badge ok">✓ Validé</span>' : '') + '</span><span class="' + (critOk ? "v170-crit-score" : "") + '">' + c.score + ' / ' + c.max + '</span></div>',
      '  <div style="font-size:13px;color:var(--v17-muted);">' + esc(c.detail) + '</div>',
      '</div>',
      ].join("");
    }).join("");

    pane.innerHTML = [
      '<div class="v170-banner warn"><span><strong>' + esc(core170.STRESS_TEST_DISCLAIMER) + '</strong></span></div>',
      sampleBanner,

      // BLOC 1 : STRESS-TEST CHOC MARCHÉ
      '<div class="v170-card" style="margin-bottom:18px;">',
      '  <div class="v170-card-head"><div><h2 class="v170-card-title">1. Simulateur Stress-Test Choc Marché (' + (state.shockPct > 0 ? "+" : "−") + Math.abs(state.shockPct) + ' %)</h2><p class="v170-card-short">Simulez un décalage brutal simultané sur toutes vos positions pour voir quels stops ou liquidations se déclenchent.</p></div></div>',
      '  <div class="v170-shock-btns">' + presetHtml + '</div>',
      '  <input id="v170ShockSlider" class="v170-slider" type="range" min="-30" max="20" step="1" value="' + esc(state.shockPct) + '" aria-label="Amplitude du choc marché">',
      '  <div class="v170-grid-3" style="margin-top:14px;">',
      '    <div class="v170-pos-card" style="margin:0;"><div style="font-size:12.5px;color:var(--v17-muted);">PnL cumulé simulé</div><div class="v170-kpi-val ' + signedToneCls(shockRes.totalSimulatedPnlUsdc) + '" style="font-size:22px;">' + esc(fmtUsdc(shockRes.totalSimulatedPnlUsdc, true)) + '</div></div>',
      '    <div class="v170-pos-card" style="margin:0;"><div style="font-size:12.5px;color:var(--v17-muted);">Impact sur marge totale</div><div class="v170-kpi-val ' + signedToneCls(shockRes.marginImpactPct) + '" style="font-size:22px;">' + esc(fmtPct(shockRes.marginImpactPct, true)) + '</div></div>',
      '    <div class="v170-pos-card" style="margin:0;"><div style="font-size:12.5px;color:var(--v17-muted);">Issue des positions (N = ' + nTrades + ')</div><div style="font-size:15px;font-weight:700;margin-top:6px;">' + shockRes.openCount + ' en cours · ' + shockRes.stoppedCount + ' stop · ' + shockRes.liquidatedCount + ' liq.</div></div>',
      '  </div>',
      '  <div style="margin-top:12px;">' + shockRows + '</div>',
      '</div>',

      // BLOC 2 : MÈTRE ATR
      '<div class="v170-card" style="margin-bottom:18px;">',
      '  <div class="v170-card-head">',
      '    <div><h2 class="v170-card-title">2. Mètre ATR (' + esc(state.atrTf) + ') — Dans le bruit ou hors bruit ?</h2><p class="v170-card-short">Compare la distance de votre stop à l\'amplitude normale d\'une bougie (historique sur 14 barres).</p></div>',
      '    <button type="button" id="v170AtrTfBtn" class="v170-btn sm">Basculer ' + (state.atrTf === "15m" ? "→ 4H" : "→ 15m") + '</button>',
      '  </div>',
      atrRows,
      '</div>',

      // BLOC 3 : SCORE DE ROBUSTESSE
      '<div class="v170-card">',
      '  <div class="v170-card-head">',
      '    <div><h2 class="v170-card-title">3. Score de Robustesse (/100)</h2><p class="v170-card-short">Évaluation purement descriptive de la solidité structurelle de vos positions sur 4 critères simples.</p></div>',
      '    <div class="v170-score-big" style="color:' + scoreColor + ';">' + robustness.score + '<span style="font-size:16px;color:var(--v17-muted);"> / 100</span></div>',
      '  </div>',
      '  <div class="v170-bar-track" style="height:12px;margin-bottom:14px;"><div class="v170-bar-fill" style="width:' + Math.max(2, robustness.score) + '%;background:' + scoreColor + ';"></div></div>',
      '  <div class="v170-grid-2">' + criteriaCards + '</div>',
      '</div>',
    ].join("");

    pane.querySelectorAll("[data-v170-shock]").forEach((b) => {
      b.addEventListener("click", () => {
        state.shockPct = Number(b.dataset.v170Shock) || 0;
        renderAnalysesPane();
      });
    });
    const slider = document.getElementById("v170ShockSlider");
    if (slider) {
      slider.addEventListener("input", () => {
        state.shockPct = Number(slider.value) || 0;
        renderAnalysesPane();
      });
    }
    const atrBtn = document.getElementById("v170AtrTfBtn");
    if (atrBtn) {
      atrBtn.addEventListener("click", () => {
        state.atrTf = state.atrTf === "15m" ? "4H" : "15m";
        renderAnalysesPane();
      });
    }
  }

  // -------------------------------------------------------------------------
  // ONGLET 4 : BOT & GARDE-FOUS (LECTURE SEULE)
  // -------------------------------------------------------------------------
  function renderBotPane() {
    const pane = document.getElementById("v170-pane-bot");
    const core = getCore170();
    if (!pane || !core) return;
    const spec = core.BOT_READONLY_SPEC;

    const locksHtml = spec.locks.map((lk) => [
      '<div class="v170-card">',
      '  <div class="v170-card-head"><h3 class="v170-card-title">' + esc(lk.title) + '</h3><span class="v170-badge info">' + esc(lk.value) + '</span></div>',
      '  <p class="v170-card-short" style="margin-bottom:0;">' + esc(lk.detail) + '</p>',
      '</div>',
    ].join("")).join("");

    const pipeHtml = spec.pipeline.map((st) => [
      '<div class="v170-pipe-step">',
      '  <span class="v170-pipe-num">' + esc(st.step) + '</span>',
      '  <h3 class="v170-card-title" style="margin-bottom:6px;">' + esc(st.title) + '</h3>',
      '  <p class="v170-card-short" style="margin-bottom:0;">' + esc(st.detail) + '</p>',
      '</div>',
    ].join("")).join("");

    pane.innerHTML = [
      '<div class="v170-banner danger"><span><strong>🔒 ' + esc(spec.readonlyBanner) + '</strong></span><span>Zéro bouton d\'exécution · Zéro clé API stockée</span></div>',

      '<div class="v170-card" style="margin-bottom:18px;">',
      '  <div class="v170-card-head">',
      '    <div>',
      '      <h2 class="v170-card-title">Statut du cadre automatisé ' + esc(spec.name) + '</h2>',
      '      <p class="v170-card-short" style="margin-bottom:0;">Vue strictement informative et pédagogique sur l\'état du module de contrôle.</p>',
      '    </div>',
      '    <span class="v170-badge danger">' + esc(spec.statusLabel) + '</span>',
      '  </div>',
      '  <p style="margin:14px 0 8px;font-size:14.5px;">' + esc(spec.statusDetail) + '</p>',
      '  <div style="font-size:12.5px;color:var(--v17-muted);" id="v170BotStatusLine">Statut du bot : <strong>figé à l\'arrêt (bloqué depuis le 04/12/2026)</strong> · lecture seule</div>',
      '  <div style="font-size:12.5px;color:var(--v17-muted);" id="v170BotMarketReadLine">Dernière lecture marché OKX (affichage du terminal, sans lien avec le statut du bot) : <strong>' + esc(state.lastFetchParis !== "—" ? state.lastFetchParis : "—") + '</strong></div>',
      '</div>',

      '<h2 style="font-size:16px;margin:0 0 12px;">Les 4 verrous du cadre de risque PRISM</h2>',
      '<div class="v170-grid-4">' + locksHtml + '</div>',

      '<div class="v170-card">',
      '  <h2 class="v170-card-title">Comment fonctionne le circuit PRISM (4 étapes)</h2>',
      '  <p class="v170-card-short">De la lecture publique OKX jusqu\'au contrôle du garde-fou : la décision reste toujours 100 % humaine.</p>',
      '  <div class="v170-pipeline">' + pipeHtml + '</div>',
      '</div>',
    ].join("");
  }

  // -------------------------------------------------------------------------
  // ONGLET 5 : GUIDE FACILE
  // -------------------------------------------------------------------------
  function renderGuidePane() {
    const pane = document.getElementById("v170-pane-guide");
    const core = getCore170();
    if (!pane || !core) return;

    const stCfg = getStyleCfg();
    const styleGuideLines = (stCfg.guideLines || []).map((line) => '<p style="margin:4px 0;font-size:13.5px;">' + esc(line) + '</p>').join("");
    const stepsHtml = core.GUIDE_STEPS.map((st) => [
      '<div class="v170-card v170-step-card">',
      '  <div>',
      '    <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:8px;"><span class="v170-badge info">Étape ' + st.num + '</span><span style="font-size:12px;color:var(--v17-muted);">⏱ ' + esc(st.duration) + '</span></div>',
      '    <h3 class="v170-card-title" style="margin-bottom:6px;">' + esc(st.title) + '</h3>',
      '    <p class="v170-card-short" style="margin-bottom:0;">' + esc(st.summary) + '</p>',
      '  </div>',
      '  <div><button type="button" class="v170-btn primary" data-v170-jump="' + esc(st.targetTab) + '">' + esc(st.cta) + ' →</button></div>',
      '</div>',
    ].join("")).join("");

    const lexHtml = core.LEXICON_ITEMS.map((lx) => [
      '<div class="v170-card v170-lex-card">',
      '  <h4>' + esc(lx.term) + '</h4>',
      '  <p class="v170-lex-simple">' + esc(lx.simple) + '</p>',
      '  <p class="v170-lex-analogy"><strong>Image du quotidien :</strong> ' + esc(lx.analogy) + '</p>',
      '</div>',
    ].join("")).join("");

    const noticesHtml = core.MANDATORY_NOTICES.map((n) => '<p style="margin:4px 0;">• ' + esc(n) + '</p>').join("");

    pane.innerHTML = [
      '<div class="v170-card" style="margin-bottom:18px;">',
      '  <div class="v170-card-head">',
      '    <div><h2 class="v170-card-title">Comprendre PRISM Terminal en 3 minutes</h2><p class="v170-card-short" style="margin-bottom:0;">Suivez ces 4 étapes simples — chaque bouton vous ouvre directement le bon outil.</p></div>',
      '    <button type="button" class="v170-btn primary" data-v170-guide-demo>🧪 Lancer la démo fictive (Lucas)</button>',
      '  </div>',
      '</div>',
      '<div class="v170-banner info" style="display:block;"><strong>Votre mémo rapide — Profil ' + esc(stCfg.label) + ' (' + esc(stCfg.horizons) + ') :</strong><div style="margin-top:6px;">' + styleGuideLines + '</div></div>',
      '<div class="v170-grid-4">' + stepsHtml + '</div>',

      '<h2 style="font-size:16px;margin:6px 0 12px;">Lexique sans jargon (Traducteur PRISM)</h2>',
      '<div class="v170-grid-3">' + lexHtml + '</div>',

      '<div class="v170-card">',
      '  <h2 class="v170-card-title">Cadre légal &amp; engagements PRISM</h2>',
      '  <p class="v170-card-short">' + esc(core.SIGNATURE) + '</p>',
      '  <div style="font-size:13.5px;color:var(--v17-muted);">' + noticesHtml + '</div>',
      '</div>',
    ].join("");

    pane.querySelectorAll("[data-v170-jump]").forEach((b) => {
      b.addEventListener("click", () => setActiveTab(b.dataset.v170Jump));
    });
    const demoBtn = pane.querySelector("[data-v170-guide-demo]");
    if (demoBtn) {
      demoBtn.addEventListener("click", () => {
        loadLucasDemo();
        setActiveTab("guard");
      });
    }
  }

  function renderAll() {
    renderHeader();
    renderTabs();
    renderOverviewPane();
    renderGuardPane();
    renderAnalysesPane();
    renderBotPane();
    renderGuidePane();
  }

  function mountShell() {
    if (document.getElementById("v170Shell")) return;
    try {
      state.privacyMode = localStorage.getItem(PRIVACY_STORAGE_KEY) === "1";
      const savedStyle = localStorage.getItem(STYLE_STORAGE_KEY);
      if (savedStyle && ["dca", "spot", "swing", "intraday", "scalping"].includes(savedStyle)) state.tradingStyle = savedStyle;
      const savedTab = localStorage.getItem(ACTIVE_TAB_KEY);
      if (savedTab && TABS.some((t) => t.id === savedTab)) state.activeTab = savedTab;
    } catch (_) {}

    const shell = document.createElement("div");
    shell.id = "v170Shell";
    shell.innerHTML = [
      '<header id="v170Header" class="v170-header"></header>',
      '<nav id="v170TabsWrap" class="v170-tabs-wrap" aria-label="Navigation principale PRISM v1.7"></nav>',
      '<main class="v170-main">',
      '  <section id="v170-pane-overview" class="v170-pane"></section>',
      '  <section id="v170-pane-guard" class="v170-pane"></section>',
      '  <section id="v170-pane-analyses" class="v170-pane"></section>',
      '  <section id="v170-pane-bot" class="v170-pane"></section>',
      '  <section id="v170-pane-guide" class="v170-pane"></section>',
      '</main>',
      '<nav id="v170MobileBar" class="v170-mobile-bar" aria-label="Navigation mobile PRISM v1.7"></nav>',
    ].join("");

    document.body.insertBefore(shell, document.body.firstChild);
    document.body.classList.add("v170-active");

    renderAll();
    document.querySelectorAll(".v170-pane").forEach((p) => {
      p.classList.toggle("active", p.id === "v170-pane-" + state.activeTab);
    });
  }

  window.PrismV170UI = {
    setActiveTab,
    loadLucasDemo,
    clearLucasDemo,
    removePositionFromUi,
    migrateLegacyDemo,
    getPricesAndAtrForPositions,
    // v1.8 : accès lecture seule pour les modules v180 (Seuil de Sommeil, Radar).
    getMarketInfo180: function (instId) {
      const m = getAssetMetrics(instId);
      if (!m) return null;
      return { price: m.price, atr15m: m.atr15m, atr4h: m.atr4h, isFallback: state.isFallback };
    },
    getCandlesByInstAndTf: function () {
      return { isFallback: state.isFallback, candles: state.isFallback ? {} : state.candlesByInstAndTf };
    },
    isDemoShown,
    readDisplayedPositionsMap,
    refreshMarketData,
    renderAll,
  };

  window.addEventListener("prism:positions-updated", () => {
    if (document.getElementById("v170Shell")) {
      renderGuardPane();
      renderAnalysesPane();
    }
  });

  window.addEventListener("prism:journal-updated", () => {
    if (document.getElementById("v170Shell")) {
      renderGuardPane();
    }
  });

  // B2 : garde-fou cloud — toute entrée isDemo résiduelle est déplacée hors de prism_v03_positions
  // avant chaque synchronisation ou suppression cloud (ni push, ni tombstone pour l'exemple fictif).
  function installCloudDemoGuard() {
    const cs = getCloudSync();
    if (!cs || cs.__prismDemoGuard) return;
    cs.__prismDemoGuard = true;
    ["syncNow", "syncPositionsNow", "pullPositionsFromCloud"].forEach((fn) => {
      if (typeof cs[fn] !== "function") return;
      const orig = cs[fn].bind(cs);
      cs[fn] = function () { migrateLegacyDemo(); return orig.apply(null, arguments); };
    });
    ["pushPositionToCloud"].forEach((fn) => {
      if (typeof cs[fn] !== "function") return;
      const orig = cs[fn].bind(cs);
      cs[fn] = function (instId, pos) {
        if (pos && pos.isDemo) return Promise.resolve({ ok: false, reason: "demo_excluded" });
        return orig(instId, pos);
      };
    });
    ["deletePosition", "deletePositionFromCloud", "markPositionDeleted"].forEach((fn) => {
      if (typeof cs[fn] !== "function") return;
      const orig = cs[fn].bind(cs);
      cs[fn] = function (instId) {
        const id = String(instId || "").trim().toUpperCase();
        const raw = readMapKey(POS_STORAGE_KEY);
        if (raw[id] && raw[id].isDemo) {
          return Promise.resolve({ ok: false, reason: "demo_excluded" });
        }
        return orig(instId);
      };
    });
  }
  installCloudDemoGuard();

  migrateLegacyDemo();
  document.addEventListener("DOMContentLoaded", () => {
    migrateLegacyDemo();
    mountShell();
    refreshMarketData();
    // O2 v2.0 : synchroniser la pastille d'en-tête avec la coupure réseau / le statut du flux WS.
    window.addEventListener("prism:active-source", () => {
      const pill = document.querySelector("#v170Header .v170-source-pill");
      if (!pill) return;
      const source = headerSource();
      pill.className = "v170-source-pill " + source.cls;
      pill.textContent = source.txt;
      pill.setAttribute("data-crypto-source", source.cryptoTxt);
    });
    const syncFlux = (offline) => { state.fluxOffline = offline === true; renderHeader(); renderOverviewPane(); };
    window.addEventListener("offline", () => syncFlux(true));
    window.addEventListener("online", () => { syncFlux(false); refreshMarketData(); });
    if (window.PrismV200Ws && typeof window.PrismV200Ws.getSharedManager === "function") {
      window.PrismV200Ws.getSharedManager().onStatus((st) => {
        state.fluxOffline = !!(st && st.status === "offline");
        renderHeader();
        renderOverviewPane();
      });
    }
  });
})();
