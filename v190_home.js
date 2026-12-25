/**
 * PRISM Terminal v1.9 (aperçu local) — Nouvel accueil « écran partagé » (onglet Vue d'ensemble).
 * Colonne gauche : « Mes trades en cours » (positions ouvertes du Journal, lecture seule) + Watchlist PRISM OKX en direct.
 * Panneau droit : grand prix, graphique bougies SVG épuré avec Supports / Résistances automatiques et lignes
 * Entrée / Stop-loss / Objectif du trade suivi, barre « Analyser avant d'agir ».
 * 0 signal, 0 ordre, 0 clé API, 0 logo tiers. Stockage propre : prism_v190_* uniquement.
 */
(function (root, factory) {
  "use strict";
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.PrismV190Home = factory();
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  const VERSION = "1.9.0";
  const HOME_PREFS_KEY = "prism_v190_home_prefs";
  const WATCHLIST = Object.freeze([
    { instId: "BTC-USDT-SWAP", symbol: "BTC", name: "Bitcoin" },
    { instId: "ETH-USDT-SWAP", symbol: "ETH", name: "Ethereum" },
    { instId: "SOL-USDT-SWAP", symbol: "SOL", name: "Solana" },
    { instId: "XRP-USDT-SWAP", symbol: "XRP", name: "XRP" },
    { instId: "ENA-USDT-SWAP", symbol: "ENA", name: "Ethena" },
    { instId: "XLM-USDT-SWAP", symbol: "XLM", name: "Stellar" },
    { instId: "HBAR-USDT-SWAP", symbol: "HBAR", name: "Hedera" },
    { instId: "BNB-USDT-SWAP", symbol: "BNB", name: "BNB" },
    { instId: "DOGE-USDT-SWAP", symbol: "DOGE", name: "Dogecoin" },
    { instId: "ADA-USDT-SWAP", symbol: "ADA", name: "Cardano" },
    { instId: "LINK-USDT-SWAP", symbol: "LINK", name: "Chainlink" },
  ]);
  // v2.0.1 : unités courtes 1m / 3m / 5m (natif OKX) et 10m (2×5m agrégé), ordre chronologique.
  const TIMEFRAMES = Object.freeze(["1m", "3m", "5m", "10m", "15m", "1H", "4H", "1D"]);
  const TF_LABELS = Object.freeze({ "1m": "1m", "3m": "3m", "5m": "5m", "10m": "10m", "15m": "15m", "1H": "1H", "4H": "4H", "1D": "1J" });
  const TF201 = () => (typeof globalThis !== "undefined" && globalThis.PrismV201Tf) ? globalThis.PrismV201Tf : null;
  const CHART_BARS = 90;
  const SUBVIEWS = Object.freeze([
    { id: "apercu", label: "Aperçu PRISM" },
    { id: "live", label: "Trade en Direct" },
    { id: "sleep", label: "Seuil de Sommeil" },
    { id: "nontrades", label: "Non-Trades" },
    { id: "radar", label: "Radar BTC" },
  ]);

  function esc(s) {
    return String(s === undefined || s === null ? "" : s)
      .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
  }
  function toNum(v) {
    if (v === null || v === undefined || v === "" || typeof v === "boolean") return null;
    const n = typeof v === "string" ? Number(v.replace(/\s/g, "").replace(",", ".")) : Number(v);
    return Number.isFinite(n) ? n : null;
  }
  function isWatched(id) { return WATCHLIST.some((a) => a.instId === id); }
  function normalizeTf(tf) { return TIMEFRAMES.indexOf(tf) >= 0 ? tf : "4H"; }
  function fmtNum(v, d) {
    const n = toNum(v);
    if (n === null) return "—";
    const dd = d === undefined ? 2 : d;
    return n.toLocaleString("fr-FR", { minimumFractionDigits: dd, maximumFractionDigits: dd });
  }
  function pxDecimals(v) { const a = Math.abs(v); return a >= 1000 ? 1 : a >= 100 ? 2 : a >= 1 ? 3 : a >= 0.01 ? 5 : 6; }
  function fmtPx(v) { const n = toNum(v); return n === null ? "—" : fmtNum(n, pxDecimals(n)); }
  // Précision de l'axe des prix (Lightweight Charts) : sous 1 → 5 décimales, 1–100 → 3, 100–10 000 → 2, ≥ 10 000 → 1.
  function axisPriceFormat(price) {
    const n = toNum(price);
    const a = n === null ? NaN : Math.abs(n);
    let precision = 2;
    if (Number.isFinite(a) && a > 0) {
      if (a < 1) precision = 5;
      else if (a < 100) precision = 3;
      else if (a < 10000) precision = 2;
      else precision = 1;
    }
    return { type: "price", precision, minMove: Math.pow(10, -precision) };
  }
  function axisReferencePrice(bars, live) {
    const l = toNum(live);
    if (l !== null && l > 0) return l;
    if (Array.isArray(bars)) {
      for (let i = bars.length - 1; i >= 0; i--) {
        const b = bars[i] || {};
        const c = toNum(b.close !== undefined ? b.close : b.c);
        if (c !== null && c > 0) return c;
      }
    }
    return null;
  }
  function fmtSignedPct(v) {
    const n = toNum(v);
    if (n === null) return "—";
    if (Math.abs(n) < 0.005) return "0,00 %";
    return (n > 0 ? "+" : "−") + fmtNum(Math.abs(n), 2) + " %";
  }
  function fmtSigned(v, d) {
    const n = toNum(v);
    if (n === null) return "—";
    if (Math.abs(n) < 0.5 * Math.pow(10, -(d || 2))) return fmtNum(0, d || 2);
    return (n > 0 ? "+" : "−") + fmtNum(Math.abs(n), d || 2);
  }

  /** Ligne ticker OKX → { instId, last, open24h, changePct, changeAbs, high24h, low24h }. */
  function parseTicker(row) {
    if (!row || typeof row !== "object") return null;
    const instId = String(row.instId || "");
    const last = toNum(row.last), open = toNum(row.open24h);
    if (!instId || last === null || last <= 0) return null;
    const changeAbs = open !== null && open > 0 ? last - open : null;
    return { instId, last, open24h: open, changeAbs, changePct: changeAbs !== null ? changeAbs / open * 100 : null, high24h: toNum(row.high24h), low24h: toNum(row.low24h), ts: toNum(row.ts) };
  }

  /**
   * Géométrie du graphique bougies (SVG). candles : bougies clôturées + éventuellement la bougie en cours.
   * levels : [{ price, kind: 'res'|'sup'|'entry'|'stop'|'tp', label }]
   */
  function buildChartGeometry(candlesInput, levelsInput, opts) {
    const o = opts || {};
    const W = o.width || 900, H = o.height || 420;
    const padR = o.padRight || 196, padT = 14, padB = 26, padL = 8;
    const all = (Array.isArray(candlesInput) ? candlesInput : []).filter((c) => c && [c.o, c.h, c.l, c.c].every((x) => typeof x === "number" && Number.isFinite(x) && x > 0));
    const candles = all.slice(-CHART_BARS);
    if (candles.length < 2) return { ok: false, W, H };
    const levels = (Array.isArray(levelsInput) ? levelsInput : []).filter((l) => l && typeof l.price === "number" && Number.isFinite(l.price) && l.price > 0);
    let lo = Infinity, hi = -Infinity;
    for (const c of candles) { lo = Math.min(lo, c.l); hi = Math.max(hi, c.h); }
    const span0 = hi - lo || hi * 0.01;
    // niveaux inclus s'ils restent dans une marge raisonnable (≤ 60 % de l'amplitude visible au-delà)
    const inRange = levels.filter((l) => l.price >= lo - span0 * 0.6 && l.price <= hi + span0 * 0.6);
    for (const l of inRange) { lo = Math.min(lo, l.price); hi = Math.max(hi, l.price); }
    const pad = (hi - lo) * 0.05 || hi * 0.005;
    lo -= pad; hi += pad;
    const plotW = W - padL - padR, plotH = H - padT - padB;
    const y = (p) => padT + (hi - p) / (hi - lo) * plotH;
    const step = plotW / candles.length;
    const bw = Math.max(1.5, Math.min(14, step * 0.66));
    const bars = candles.map((c, i) => {
      const cx = padL + step * (i + 0.5);
      const up = c.c >= c.o;
      const top = y(Math.max(c.o, c.c)), bot = y(Math.min(c.o, c.c));
      return { x: cx - bw / 2, cx, w: bw, yTop: top, h: Math.max(1, bot - top), wickTop: y(c.h), wickBot: y(c.l), up, t: c.t };
    });
    const grid = [];
    for (let i = 0; i <= 4; i++) { const p = lo + (hi - lo) * i / 4; grid.push({ price: p, y: y(p) }); }
    // étiquettes : anti-chevauchement vertical (écart minimal 15 px), ordre de priorité entrée/stop/objectif puis S/R
    const lv = inRange.map((l) => Object.assign({}, l, { y: y(l.price), labelY: y(l.price) })).sort((a, b) => a.y - b.y);
    let prev = -Infinity;
    for (const l of lv) { if (l.labelY - prev < 17) l.labelY = prev + 17; prev = l.labelY; }
    const shift = lv.length ? Math.max(0, lv[lv.length - 1].labelY - (H - padB)) : 0;
    if (shift) for (const l of lv) l.labelY -= shift;
    const ticks = [];
    const nt = Math.min(o.maxTicks || 6, candles.length);
    for (let i = 0; i < nt; i++) { const idx = Math.round(i * (candles.length - 1) / Math.max(1, nt - 1)); ticks.push({ x: bars[idx].cx, t: candles[idx].t }); }
    return { ok: true, W, H, padL, padR, padT, padB, plotW, plotH, lo, hi, bars, grid, levels: lv, ticks, hiddenLevels: levels.length - inRange.length, x1: padL, x2: W - padR };
  }

  /** Lignes à tracer : S/R automatiques + Entrée / Stop / Objectif du trade suivi sur cet actif. */
  function buildChartLevels(sr, trade, livePrice, fmt) {
    const out = [];
    const price = toNum(livePrice);
    const pctTxt = (p) => price ? fmtSignedPct((p - price) / price * 100) : "";
    if (sr && sr.ok) {
      sr.resistances.forEach((r, i) => out.push({ kind: "res", price: r.price, tag: "R" + (i + 1), label: pctTxt(r.price) + " · " + fmtNum(r.distAtr, 1) + "× ATR" }));
      sr.supports.forEach((r, i) => out.push({ kind: "sup", price: r.price, tag: "S" + (i + 1), label: pctTxt(r.price) + " · " + fmtNum(r.distAtr, 1) + "× ATR" }));
    }
    if (trade && price) {
      const dir = String(trade.side).toUpperCase() === "SHORT" ? -1 : 1;
      const sim = trade.source === "simulation";
      const pre = sim ? "Sim. " : "";
      if (toNum(trade.entry) > 0) out.push({ kind: "entry", price: Number(trade.entry), tag: pre + "Entrée", label: fmtSignedPct(dir * (price - trade.entry) / trade.entry * 100) });
      if (toNum(trade.stop) > 0) out.push({ kind: "stop", price: Number(trade.stop), tag: pre + "Stop", label: fmtSignedPct((trade.stop - price) / price * 100) });
      if (toNum(trade.tp) > 0) out.push({ kind: "tp", price: Number(trade.tp), tag: pre + "Objectif", label: fmtSignedPct((trade.tp - price) / price * 100) });
    }
    return out;
  }

  function readHomePrefs(store) {
    if (!store) return {};
    try { const p = JSON.parse(store.getItem(HOME_PREFS_KEY) || "{}"); return p && typeof p === "object" && !Array.isArray(p) ? p : {}; } catch (_) { return {}; }
  }
  function writeHomePrefs(store, p) {
    if (!store) return false;
    try { store.setItem(HOME_PREFS_KEY, JSON.stringify(p || {})); return true; } catch (_) { return false; }
  }

  /** R3 — Mention de légende pour les niveaux (S/R, entrée, stop, objectif) situés hors de l'échelle visible. */
  function hiddenLevelsLabel(n) {
    const k = toNum(n);
    if (k === null || k <= 0) return "";
    const i = Math.round(k);
    return i + (i === 1 ? " niveau hors échelle" : " niveaux hors échelle");
  }

  /**
   * O2 / R3 — Légende du graphique : une entrée de légende (Entrée, Stop-loss, Objectif) n'apparaît que si la
   * ligne correspondante est réellement tracée (présente parmi les niveaux visibles). Ajoute « N niveau(x) hors échelle ».
   */
  function buildLegendItems(sr, trade, drawnLevels, hiddenLevels) {
    const drawn = new Set((Array.isArray(drawnLevels) ? drawnLevels : []).map((l) => l && l.kind));
    const out = [];
    if (sr && sr.ok) out.push({ cls: "res", text: "Résistances R1–R3" }, { cls: "sup", text: "Supports S1–S3" });
    if (trade && typeof trade === "object") {
      const sim = trade.source === "simulation";
      if (drawn.has("entry")) out.push({ cls: "entry", text: sim ? "Entrée (simulation)" : "Entrée" });
      if (trade.stop && drawn.has("stop")) out.push({ cls: "stop", text: sim ? "Stop-loss (simulation)" : "Stop-loss" });
      if (trade.tp && drawn.has("tp")) out.push({ cls: "tp", text: sim ? "Objectif (simulation)" : "Objectif" });
    }
    const hl = hiddenLevelsLabel(hiddenLevels);
    if (hl) out.push({ cls: "hidden", text: hl });
    return out;
  }

  /** R1 — Libellé du stop sur la carte « Mes trades en cours ». */
  function tradeStopLabel(th) {
    if (!th || !th.ok || !th.stop || !th.stop.hasStop) return "Aucun stop enregistré";
    if (th.stop.stopOnCorrectSide !== true) return "Stop invalide (mauvais côté)";
    if (th.stop.crossed) return "Stop atteint / franchi";
    return "Stop à " + fmtNum(th.stop.distFromPricePct, 2) + " %";
  }

  const api = { VERSION, HOME_PREFS_KEY, WATCHLIST, TIMEFRAMES, TF_LABELS, SUBVIEWS, CHART_BARS, esc, toNum, isWatched, normalizeTf, fmtNum, fmtPx, axisPriceFormat, axisReferencePrice, fmtSignedPct, fmtSigned, parseTicker, buildChartGeometry, buildChartLevels, readHomePrefs, writeHomePrefs,
    hiddenLevelsLabel, buildLegendItems, tradeStopLabel };

  // ================================================================== UI
  function installUi(api) {
    const L = () => window.PrismV190LiveTrade || null;
    const S = { instId: "BTC-USDT-SWAP", tf: "4H", wlOpen: true };
    // R2 : *At = heure de dernière réception RÉUSSIE ; *Fail = dernier appel en échec (ancienne donnée conservée).
    const D = { tickers: {}, candles: {}, srCandles: {}, srCache: {}, tickersAt: null, candlesAt: {}, srCandlesAt: {}, tickersFail: false, candlesFail: {}, srCandlesFail: {}, lastAttemptAt: null, loading: false, error: null, wsState: "connecting" };
    let lwcChart = null, lwcSeries = null, lwcRo = null, lwcKey = "";
    let unsubWsTickers = null, unsubWsCandle = null, unsubWsStatus = null, wsRenderTimer = null;
    function getWs() { return typeof window !== "undefined" && window.PrismV200Ws ? window.PrismV200Ws : null; }
    function getWorker() { return typeof window !== "undefined" && window.PrismV200Worker ? window.PrismV200Worker : null; }
    function destroyLwc() {
      if (lwcRo) { try { lwcRo.disconnect(); } catch (_) {} lwcRo = null; }
      if (lwcChart) { try { lwcChart.remove(); } catch (_) {} lwcChart = null; }
      lwcSeries = null;
      lwcKey = "";
    }
    const esc = api.esc;
    function store() { try { return window.localStorage; } catch (_) { return null; } }
    const prefs = api.readHomePrefs(store());
    if (api.isWatched(prefs.instId)) S.instId = prefs.instId;
    S.tf = api.normalizeTf(prefs.tf);
    if (prefs.wlOpen === false) S.wlOpen = false;
    function save() { api.writeHomePrefs(store(), { instId: S.instId, tf: S.tf, wlOpen: S.wlOpen }); }

    async function fetchJson(url) {
      const ctrl = typeof AbortController !== "undefined" ? new AbortController() : null;
      const t = ctrl ? setTimeout(() => ctrl.abort(), 7000) : null;
      try { const r = await fetch(url, ctrl ? { signal: ctrl.signal } : undefined); if (!r.ok) throw new Error("HTTP " + r.status); return await r.json(); }
      finally { if (t) clearTimeout(t); }
    }
    const BASE = "https://www.okx.com/api/v5/market";
    const src5m = {}; // ck -> bougies 5m sources (10m uniquement), pour le flux WS
    async function loadCandles(instId, tf, keepOpen) {
      const lt = L();
      const m = TF201();
      if (tf === "10m" && m && lt) {
        // 10m : 200 bougies 5m récentes + 200 plus anciennes (history-candles) -> ~200 bougies 10m.
        const q = "instId=" + encodeURIComponent(instId) + "&bar=5m&limit=200";
        const j1 = await fetchJson(BASE + "/candles?" + q);
        let rows = (j1 && Array.isArray(j1.data)) ? j1.data.slice() : [];
        if (rows.length) {
          const oldest = rows.reduce((mn, r) => Math.min(mn, Number(r[0])), Infinity);
          try {
            const j2 = await fetchJson(BASE + "/history-candles?" + q + "&after=" + oldest);
            if (j2 && Array.isArray(j2.data)) rows = rows.concat(j2.data);
          } catch (_) { /* page 1 conservée */ }
        }
        const src = lt.parseOkxCandles(rows, keepOpen);
        src5m[instId + "|10m|" + (keepOpen ? "k" : "c")] = src;
        const aggOut = m.aggregate10m(src, { format: "short" });
        // S/R (keepOpen=false) : exclure une bougie 10m en cours incomplète, comme la bougie ouverte native.
        if (!keepOpen && aggOut.length && aggOut[aggOut.length - 1].agg && aggOut[aggOut.length - 1].agg.partial) aggOut.pop();
        return aggOut;
      }
      const j = await fetchJson(BASE + "/candles?instId=" + encodeURIComponent(instId) + "&bar=" + encodeURIComponent(tf) + "&limit=200");
      return lt ? lt.parseOkxCandles(j && j.data, keepOpen) : [];
    }
    function selection() {
      const lt = L();
      if (!lt || typeof lt.getSelection !== "function") return { sel: null, journal: [], capital: "" };
      try { return lt.getSelection(); } catch (_) { return { sel: null, journal: [], capital: "" }; }
    }
    async function refresh(force) {
      if (D.loading) return;
      if (!force && D.lastAttemptAt && Date.now() - D.lastAttemptAt < 20000) return;
      D.loading = true;
      const sel = selection();
      const ids = new Set(api.WATCHLIST.map((a) => a.instId));
      sel.journal.forEach((p) => ids.add(p.instId));
      ids.add(S.instId);
      const jobs = [];
      jobs.push(fetchJson(BASE + "/tickers?instType=SWAP").then((j) => {
        let got = 0;
        for (const row of (j && j.data) || []) { const t = api.parseTicker(row); if (t && ids.has(t.instId)) { D.tickers[t.instId] = t; got++; } }
        if (got > 0) { D.tickersAt = Date.now(); D.tickersFail = false; } else D.tickersFail = true;
      }).catch(() => { D.tickersFail = true; }));
      const ck = S.instId + "|" + S.tf;
      jobs.push(loadCandles(S.instId, S.tf, true).then((c) => {
        if (c.length) { D.candles[ck] = c; D.candlesAt[ck] = Date.now(); D.candlesFail[ck] = false; } else D.candlesFail[ck] = true;
      }).catch(() => { D.candlesFail[ck] = true; }));
      jobs.push(loadCandles(S.instId, S.tf, false).then((c) => {
        if (c.length) { D.srCandles[ck] = c; D.srCandlesAt[ck] = Date.now(); D.srCandlesFail[ck] = false; } else D.srCandlesFail[ck] = true;
      }).catch(() => { D.srCandlesFail[ck] = true; }));
      await Promise.allSettled(jobs);
      D.loading = false;
      D.lastAttemptAt = Date.now();
      D.error = Object.keys(D.tickers).length ? null : "Données publiques OKX indisponibles pour le moment.";
      render();
    }

    function freshness() {
      const lt = L();
      const ck = S.instId + "|" + S.tf;
      const items = [
        { hasData: Object.keys(D.tickers).length > 0, receivedAt: D.tickersAt, failed: D.tickersFail === true },
        { hasData: (D.candles[ck] || []).length > 0, receivedAt: D.candlesAt[ck], failed: D.candlesFail[ck] === true },
        { hasData: (D.srCandles[ck] || []).length > 0, receivedAt: D.srCandlesAt[ck], failed: D.srCandlesFail[ck] === true },
      ];
      if (lt && typeof lt.freshnessStatus === "function") return lt.freshnessStatus(items);
      return { stale: false, lastSuccessAt: D.tickersAt, text: "" };
    }
    function fluxPillHtml() {
      const ws = getWs();
      const st = D.wsState || "connecting";
      const label = ws ? ws.statusLabel(st) : (st === "live" ? "Flux direct OKX" : st === "offline" ? "Hors ligne" : "Mode secours REST");
      return '<span class="v200-flux-pill ' + esc(st) + '" data-v200-flux="' + esc(st) + '">' + esc(label) + '</span>';
    }
    function freshnessNote() {
      const pill = fluxPillHtml() + " ";
      if (D.error) return pill + esc(D.error);
      const fr = freshness();
      if (fr.stale) return pill + '<strong class="v190h-stale">' + esc(fr.text) + ' (Paris)</strong> · variation 24 h';
      if (D.wsState === "offline" && fr.lastSuccessAt) {
        return pill + '<strong class="v190h-stale">Données non actualisées depuis ' + esc(timeParis(fr.lastSuccessAt)) + ' (Paris)</strong> · variation 24 h';
      }
      if (fr.lastSuccessAt) return pill + "Actualisé " + esc(timeParis(fr.lastSuccessAt)) + " (Paris) · variation 24 h";
      return pill + "Chargement des prix publics OKX…";
    }
    function livePrice(instId) { const t = D.tickers[instId]; return t ? t.last : null; }
    function chgCls(v) { return v === null || v === undefined ? "flat" : v > 0 ? "up" : v < 0 ? "down" : "flat"; }
    function timeParis(ms) { try { return new Intl.DateTimeFormat("fr-FR", { timeZone: "Europe/Paris", hour: "2-digit", minute: "2-digit" }).format(new Date(ms)); } catch (_) { return ""; } }
    function tickLabel(t, tf) {
      try {
        const o = tf === "1D" ? { timeZone: "Europe/Paris", day: "2-digit", month: "2-digit" } : { timeZone: "Europe/Paris", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" };
        return new Intl.DateTimeFormat("fr-FR", o).format(new Date(t)).replace(",", "");
      } catch (_) { return ""; }
    }
    function badge(sym) { return '<span class="v190h-badge" aria-hidden="true">' + esc(String(sym || "").slice(0, 4)) + '</span>'; }
    function privacy() { try { return localStorage.getItem("prism_v170_privacy_mode") === "1"; } catch (_) { return false; } }
    function priv(t) { return privacy() ? "••••" : t; }

    // ------------------------------------------------ Colonne gauche
    function tradesHtml() {
      const lt = L();
      const s = selection();
      const rows = s.journal;
      let body;
      if (!rows.length) {
        body = '<div class="v190h-empty"><p>Aucun trade ouvert enregistré dans le Journal.</p><button type="button" class="v190h-btn" data-v190h-sim>Tester une simulation pédagogique</button></div>';
      } else {
        body = '<ul class="v190h-trades">' + rows.map((p) => {
          const px = livePrice(p.instId);
          const th = lt && px ? lt.computePositionThermometer(p, px, null, lt.toNum(s.capital)) : null;
          const net = th && th.ok ? th.netPct : null;
          const netU = th && th.ok ? th.netUsdc : null;
          const stopTxt = api.tradeStopLabel(th);
          const active = s.sel && s.sel.key === p.key;
          return '<li><button type="button" class="v190h-trade' + (active ? " active" : "") + '" data-v190h-trade="' + esc(p.key) + '" aria-pressed="' + (active ? "true" : "false") + '">' +
            badge(p.symbol) +
            '<span class="v190h-trade-main"><strong>' + esc(p.symbol) + '</strong> <span class="v190h-side">' + (p.side === "SHORT" ? "Short" : "Long") + '</span>' +
            '<small>' + esc(stopTxt) + ' · entrée ' + esc(fmtPx(p.entry)) + '</small></span>' +
            '<span class="v190h-trade-pnl"><strong class="' + chgCls(net) + '">' + esc(api.fmtSignedPct(net)) + '</strong><small>' + (netU === null ? (px ? "taille —" : "prix —") : esc(priv(api.fmtSigned(netU, 2) + " USDC"))) + '</small></span>' +
            '</button></li>';
        }).join("") + '</ul><p class="v190h-note">Écart net frais 0,12 % A/R inclus · constat descriptif</p>';
      }
      return '<section class="v190h-card v190h-mytrades" aria-label="Mes trades en cours"><div class="v190h-card-head"><h3>Mes trades en cours</h3><span class="v190h-count">' + rows.length + '</span></div>' + body + '</section>';
    }
    function watchlistHtml() {
      const s = selection();
      const rows = api.WATCHLIST.map((a) => {
        const t = D.tickers[a.instId];
        const active = a.instId === S.instId;
        return '<li><button type="button" class="v190h-wl-row' + (active ? " active" : "") + '" data-v190h-asset="' + esc(a.instId) + '" aria-pressed="' + (active ? "true" : "false") + '">' +
          badge(a.symbol) + '<span class="v190h-wl-name"><strong>' + esc(a.symbol) + '</strong><small>' + esc(a.name) + '</small></span>' +
          '<span class="v190h-wl-px"><strong>' + esc(t ? fmtPx(t.last) : "—") + '</strong><small class="' + chgCls(t ? t.changePct : null) + '">' + esc(t ? api.fmtSignedPct(t.changePct) : "—") + '</small></span>' +
          '</button></li>';
      }).join("");
      return '<section class="v190h-card v190h-watch" aria-label="Watchlist PRISM OKX en direct"><div class="v190h-card-head"><h3>Watchlist PRISM <span class="v190h-sub">OKX en direct</span></h3>' +
        '<button type="button" class="v190h-fold" data-v190h-fold aria-expanded="' + (S.wlOpen ? "true" : "false") + '">' + (S.wlOpen ? "Replier" : "Déplier") + '</button></div>' +
        '<ul class="v190h-wl' + (S.wlOpen ? "" : " folded") + '">' + rows + '</ul>' +
        '<p class="v190h-note">' + freshnessNote() + '</p></section>';
    }

    // ------------------------------------------------ Panneau droit
    function chartGeometry(candles, levels) {
      const narrow = typeof window !== "undefined" && window.innerWidth < 900;
      return api.buildChartGeometry(candles, levels, narrow ? { width: 460, height: 440, padRight: 176, maxTicks: 3 } : { width: 900, height: 420 });
    }
    function chartSvg(g, live) {
      if (!g.ok) return '<div class="v190h-chart-empty">Donnée indisponible — bougies publiques OKX en cours de chargement.</div>';
      const parts = ['<svg class="v190h-svg" viewBox="0 0 ' + g.W + " " + g.H + '" preserveAspectRatio="xMidYMid meet" role="img" aria-label="Graphique bougies ' + esc(S.instId) + " " + esc(S.tf) + ' avec supports, résistances et niveaux du trade suivi">'];
      for (const gr of g.grid) {
        parts.push('<line class="v190h-grid" x1="' + g.x1 + '" x2="' + g.x2 + '" y1="' + gr.y.toFixed(1) + '" y2="' + gr.y.toFixed(1) + '"/>');
        if (!g.levels.some((l) => Math.abs(l.labelY - gr.y) < 14)) parts.push('<text class="v190h-axis" x="' + (g.x2 + 6) + '" y="' + (gr.y + 4).toFixed(1) + '">' + esc(fmtPx(gr.price)) + '</text>');
      }
      for (const b of g.bars) {
        const cls = b.up ? "up" : "down";
        parts.push('<line class="v190h-wick ' + cls + '" x1="' + b.cx.toFixed(1) + '" x2="' + b.cx.toFixed(1) + '" y1="' + b.wickTop.toFixed(1) + '" y2="' + b.wickBot.toFixed(1) + '"/>');
        parts.push('<rect class="v190h-candle ' + cls + '" x="' + b.x.toFixed(1) + '" y="' + b.yTop.toFixed(1) + '" width="' + b.w.toFixed(1) + '" height="' + b.h.toFixed(1) + '"/>');
      }
      for (const l of g.levels) {
        parts.push('<line class="v190h-lvl ' + esc(l.kind) + '" x1="' + g.x1 + '" x2="' + g.x2 + '" y1="' + l.y.toFixed(1) + '" y2="' + l.y.toFixed(1) + '"/>');
        if (Math.abs(l.labelY - l.y) > 1) parts.push('<line class="v190h-lbl-link ' + esc(l.kind) + '" x1="' + g.x2 + '" x2="' + (g.x2 + 5) + '" y1="' + l.y.toFixed(1) + '" y2="' + l.labelY.toFixed(1) + '"/>');
        parts.push('<text class="v190h-lbl ' + esc(l.kind) + '" x="' + (g.x2 + 6) + '" y="' + (l.labelY + 4).toFixed(1) + '"><tspan class="v190h-lbl-tag">' + esc(l.tag) + '</tspan> ' + esc(l.label) + '</text>');
      }
      if (live) {
        const yy = g.padT + (g.hi - live) / (g.hi - g.lo) * g.plotH;
        if (yy >= g.padT && yy <= g.H - g.padB) {
          parts.push('<line class="v190h-live" x1="' + g.x1 + '" x2="' + g.x2 + '" y1="' + yy.toFixed(1) + '" y2="' + yy.toFixed(1) + '"/>');
        }
      }
      for (const t of g.ticks) parts.push('<text class="v190h-axis v190h-tick" x="' + t.x.toFixed(1) + '" y="' + (g.H - 8) + '" text-anchor="middle">' + esc(tickLabel(t.t, S.tf)) + '</text>');
      parts.push("</svg>");
      return parts.join("");
    }

    function canUseLwc() {
      if (typeof window === "undefined" || !window.LightweightCharts) return false;
      const LWC = window.LightweightCharts;
      return typeof LWC.createChart === "function" && !!LWC.CandlestickSeries;
    }

    function lwcThemeColors() {
      const isLight = typeof document !== "undefined" && document.documentElement && document.documentElement.getAttribute("data-theme") === "light";
      return isLight
        ? { bg: "#FFFFFF", text: "#334155", grid: "rgba(15, 23, 42, 0.06)", border: "rgba(15, 23, 42, 0.14)", up: "#16A34A", down: "#DC2626" }
        : { bg: "#0E1621", text: "#CBD5E1", grid: "rgba(148, 163, 184, 0.08)", border: "rgba(148, 163, 184, 0.18)", up: "#22C55E", down: "#F87171" };
    }

    function lwcLevelStyle(kind) {
      if (kind === "res") return { color: "#EF4444", lineStyle: 2, lineWidth: 1 };
      if (kind === "sup") return { color: "#10B981", lineStyle: 2, lineWidth: 1 };
      if (kind === "entry") return { color: "#3B82F6", lineStyle: 0, lineWidth: 2 };
      if (kind === "stop") return { color: "#DC2626", lineStyle: 0, lineWidth: 2 };
      if (kind === "tp") return { color: "#059669", lineStyle: 0, lineWidth: 2 };
      return { color: "#64748B", lineStyle: 2, lineWidth: 1 };
    }

    function mountLwcHomeChart(root, candles, drawnLevels) {
      destroyLwc();
      if (!canUseLwc() || !candles || candles.length < 2) return false;
      const host = root.querySelector("#v200HomeLwcCanvas");
      if (!host) return false;
      const LWC = window.LightweightCharts;
      const c = lwcThemeColors();
      const width = Math.max(260, host.clientWidth || 640);
      const height = Math.max(300, host.clientHeight || 360);
      try {
        const chart = LWC.createChart(host, {
          width,
          height,
          layout: { background: { color: c.bg }, textColor: c.text, fontSize: 11, attributionLogo: false },
          grid: { vertLines: { color: c.grid }, horzLines: { color: c.grid } },
          crosshair: { mode: LWC.CrosshairMode ? LWC.CrosshairMode.Normal : 0 },
          rightPriceScale: { borderColor: c.border, scaleMargins: { top: 0.08, bottom: 0.08 } },
          timeScale: { borderColor: c.border, timeVisible: true, secondsVisible: false },
          localization: { locale: "fr-FR" },
          handleScroll: { mouseWheel: true, pressedMouseMove: true, horzTouchDrag: true, vertTouchDrag: false },
          handleScale: { mouseWheel: true, pinch: true, axisPressedMouseMove: { time: true, price: true } },
        });
        const axisRef = axisReferencePrice(candles.slice(-api.CHART_BARS), (D.tickers[S.instId] || {}).last);
        const series = chart.addSeries(LWC.CandlestickSeries, {
          upColor: c.up,
          downColor: c.down,
          borderUpColor: c.up,
          borderDownColor: c.down,
          wickUpColor: c.up,
          wickDownColor: c.down,
          priceFormat: axisPriceFormat(axisRef),
        });
        const bars = candles.slice(-api.CHART_BARS).map((b) => ({
          time: Math.floor(b.t / 1000),
          open: b.o,
          high: b.h,
          low: b.l,
          close: b.c,
        }));
        series.setData(bars);
        for (const lv of drawnLevels || []) {
          const st = lwcLevelStyle(lv.kind);
          series.createPriceLine({
            price: lv.price,
            color: st.color,
            lineWidth: st.lineWidth,
            lineStyle: st.lineStyle,
            axisLabelVisible: true,
            title: lv.tag,
          });
        }
        chart.timeScale().fitContent();
        const ohlcEl = root.querySelector("#v200HomeLwcOhlc");
        const setOhlc = (bar) => {
          if (!ohlcEl || !bar) return;
          ohlcEl.textContent = "O " + fmtPx(bar.open) + " · H " + fmtPx(bar.high) + " · B " + fmtPx(bar.low) + " · C " + fmtPx(bar.close);
        };
        if (bars.length) setOhlc(bars[bars.length - 1]);
        chart.subscribeCrosshairMove((param) => {
          if (!param || !param.seriesData) return;
          const bar = param.seriesData.get(series);
          if (bar) setOhlc(bar);
        });
        if (typeof ResizeObserver !== "undefined") {
          lwcRo = new ResizeObserver(() => {
            if (!lwcChart || !host.isConnected) return;
            const w = host.clientWidth;
            const h = host.clientHeight;
            if (w > 40 && h > 40) lwcChart.resize(w, h);
          });
          lwcRo.observe(host);
        }
        lwcChart = chart;
        lwcSeries = series;
        lwcKey = S.instId + "|" + S.tf;
        return true;
      } catch (_) {
        destroyLwc();
        return false;
      }
    }

    function scheduleWorkerSr(ck, srC, live, tf) {
      const wk = getWorker();
      if (!wk || !srC || srC.length < 8) return;
      const lastT = srC[srC.length - 1].t;
      const sig = ck + "|" + lastT + "|" + (live ? Math.round(live * 100) : 0);
      if (D.srCache[ck] && D.srCache[ck].sig === sig) return;
      wk.getSharedClient().compute("sr", { candles: srC, price: live, tf }).then((res) => {
        if (res && res.ok && res.result) {
          D.srCache[ck] = { sig, value: res.result };
        }
      }).catch(() => {});
    }

    function rightHtml() {
      const lt = L();
      const a = api.WATCHLIST.find((x) => x.instId === S.instId) || { symbol: S.instId.split("-")[0], name: S.instId };
      const t = D.tickers[S.instId];
      const live = t ? t.last : null;
      const candles = D.candles[S.instId + "|" + S.tf] || [];
      const srC = D.srCandles[S.instId + "|" + S.tf] || [];
      const ckSr = S.instId + "|" + S.tf;
      scheduleWorkerSr(ckSr, srC, live, S.tf);
      const cachedSr = D.srCache[ckSr] ? D.srCache[ckSr].value : null;
      const sr = cachedSr || (lt ? lt.computeSupportResistance(srC, live, S.tf) : null);
      const s = selection();
      const trade = s.sel && s.sel.instId === S.instId ? s.sel : (s.journal.find((p) => p.instId === S.instId) || null);
      const levels = api.buildChartLevels(sr, trade, live);
      const tfBtns = api.TIMEFRAMES.map((tf) => '<button type="button" class="v190h-tf' + (tf === S.tf ? " active" : "") + '" data-v190h-tf="' + tf + '" aria-pressed="' + (tf === S.tf ? "true" : "false") + '">' + esc(api.TF_LABELS[tf]) + '</button>').join("");
      const legend = [];
      const tradeNote = trade ? '<span class="v190h-trade-chip">' + esc(trade.source === "simulation" ? "Simulation pédagogique" : "Trade en cours") + " · " + esc(trade.symbol) + " " + (trade.side === "SHORT" ? "Short" : "Long") + '</span>' : "";
      const head = '<div class="v190h-head">' + badge(a.symbol) +
        '<div class="v190h-head-id"><strong>' + esc(a.name) + '</strong><small>' + esc(a.symbol) + ' · perpétuel USDT · OKX</small></div>' +
        '<div class="v190h-head-px"><strong>' + esc(live ? fmtPx(live) : "—") + '</strong>' +
        '<span class="' + chgCls(t ? t.changePct : null) + '">' + esc(t ? api.fmtSignedPct(t.changePct) : "—") + ' <small>' + esc(t && t.changeAbs !== null ? "(" + api.fmtSigned(t.changeAbs, pxDecimals(t.last)) + ")" : "") + '</small> 24 h</span></div>' +
        '<div class="v190h-tfs" role="group" aria-label="Unité de temps du graphique">' + tfBtns + '</div></div>';
      const geo = chartGeometry(candles, levels);
      const drawn = geo.ok ? geo.levels : [];
      for (const it of api.buildLegendItems(sr, trade, drawn, geo.ok ? geo.hiddenLevels : 0)) legend.push('<span' + (it.cls === "hidden" ? ' class="v190h-legend-hidden"' : "") + '><i class="' + esc(it.cls) + '"></i>' + esc(it.text) + '</span>');
      const useLwc = canUseLwc() && candles.length >= 2;
      const chartInner = useLwc
        ? '<div class="v200-lwc-wrap"><div class="v200-lwc-ohlc"><span id="v200HomeLwcOhlc">Survoler le graphique pour lire O · H · B · C</span><span>Lightweight Charts 5.4 · Zoom &amp; survol</span></div><div id="v200HomeLwcCanvas" class="v200-lwc-canvas" role="img" aria-label="Graphique bougies interactif ' + esc(S.instId) + ' ' + esc(S.tf) + '"></div></div>'
        : chartSvg(geo, live);
      const chart = '<div class="v190h-chart">' + chartInner + '</div>' +
        '<div class="v190h-legend">' + legend.join("") + (S.tf === "10m" ? '<span class="v190h-tf-note" title="Bougies 10 min agrégées exactement à partir de 2 bougies 5 min OKX">10m (2×5m)</span>' : "") + tradeNote + (sr && !sr.ok ? '<span>' + esc(sr.message) + '</span>' : "") + '</div>';
      const bar = '<div class="v190h-analyse"><div class="v190h-analyse-title"><strong>Analyser avant d\'agir</strong><small>Outils descriptifs PRISM · 0 signal · 0 ordre</small></div>' +
        '<div class="v190h-subviews" role="tablist" aria-label="Sous-vues Analyser avant d\'agir">' + api.SUBVIEWS.map((v) => '<button type="button" class="v190h-sub' + (v.id === "apercu" ? " active" : "") + '" data-v190h-sub="' + v.id + '">' + esc(v.label) + '</button>').join("") + '</div></div>';
      return head + chart + bar;
    }

    function render() {
      const root = document.getElementById("v190Home");
      if (!root) return;
      root.innerHTML = '<div class="v190h-left">' + tradesHtml() + watchlistHtml() + '</div><div class="v190h-right">' + rightHtml() + '</div>';
      bind(root);
      const ck = S.instId + "|" + S.tf;
      const candles = D.candles[ck] || [];
      if (canUseLwc() && candles.length >= 2) {
        const lt = L();
        const t = D.tickers[S.instId];
        const live = t ? t.last : null;
        const srC = D.srCandles[ck] || [];
        const sr = (D.srCache[ck] && D.srCache[ck].value) || (lt ? lt.computeSupportResistance(srC, live, S.tf) : null);
        const s = selection();
        const trade = s.sel && s.sel.instId === S.instId ? s.sel : (s.journal.find((p) => p.instId === S.instId) || null);
        const levels = api.buildChartLevels(sr, trade, live);
        const geo = chartGeometry(candles, levels);
        const mounted = mountLwcHomeChart(root, candles, geo.ok ? geo.levels : []);
        if (!mounted) {
          const box = root.querySelector(".v190h-chart");
          if (box) box.innerHTML = chartSvg(geo, live);
        }
      } else {
        destroyLwc();
      }
    }

    function goSub(id) {
      const ui = window.PrismV170UI;
      const scrollTo = (el) => { if (el) setTimeout(() => el.scrollIntoView({ behavior: "smooth", block: "start" }), 80); };
      if (id === "apercu") { const ov = document.getElementById("v170-pane-overview"); scrollTo(ov ? ov.querySelector(".v170-asset-bar") || document.getElementById("v190Home").nextElementSibling : null); return; }
      const lt = L();
      if (id === "live") {
        if (ui) ui.setActiveTab("guard");
        if (lt && typeof lt.selectAsset === "function" && lt.ASSETS.some((x) => x.instId === S.instId)) lt.selectAsset(S.instId);
        scrollTo(document.getElementById("v190LiveTrade"));
      } else if (id === "sleep") { if (ui) ui.setActiveTab("analyses"); scrollTo(document.getElementById("v180Sleep")); }
      else if (id === "nontrades") { if (ui) ui.setActiveTab("guard"); scrollTo(document.getElementById("v180NonTrades")); }
      else if (id === "radar") { if (ui) ui.setActiveTab("analyses"); scrollTo(document.getElementById("v180Radar")); }
    }

    function bind(root) {
      root.querySelectorAll("[data-v190h-asset]").forEach((b) => b.addEventListener("click", () => {
        const id = b.dataset.v190hAsset;
        if (!api.isWatched(id)) return;
        S.instId = id; save();
        const lt = L();
        if (lt && typeof lt.selectAsset === "function") lt.selectAsset(id);
        syncWsCandleSub(); render(); refresh(true);
      }));
      root.querySelectorAll("[data-v190h-trade]").forEach((b) => b.addEventListener("click", () => {
        const lt = L();
        const key = b.dataset.v190hTrade;
        const p = selection().journal.find((x) => x.instId && x.key === key);
        if (!p) return;
        if (lt && typeof lt.selectPosition === "function") lt.selectPosition(key);
        S.instId = p.instId; save();
        render(); refresh(true);
      }));
      const sim = root.querySelector("[data-v190h-sim]");
      if (sim) sim.addEventListener("click", () => {
        const lt = L();
        if (lt && typeof lt.openSimulation === "function") lt.openSimulation(S.instId);
        const ui = window.PrismV170UI;
        if (ui) ui.setActiveTab("guard");
        const el = document.getElementById("v190LiveTrade");
        if (el) setTimeout(() => el.scrollIntoView({ behavior: "smooth", block: "start" }), 80);
      });
      root.querySelectorAll("[data-v190h-tf]").forEach((b) => b.addEventListener("click", () => { S.tf = api.normalizeTf(b.dataset.v190hTf); save(); syncWsCandleSub(); render(); refresh(true); }));
      const fold = root.querySelector("[data-v190h-fold]");
      if (fold) fold.addEventListener("click", () => { S.wlOpen = !S.wlOpen; save(); render(); });
      root.querySelectorAll("[data-v190h-sub]").forEach((b) => b.addEventListener("click", () => goSub(b.dataset.v190hSub)));
    }

    function ensure() {
      const pane = document.getElementById("v170-pane-overview");
      if (!pane || document.getElementById("v190Home")) return;
      const el = document.createElement("div");
      el.id = "v190Home";
      el.className = "v190h";
      pane.insertBefore(el, pane.firstChild);
      render();
      refresh(true);
    }
    let scheduled = false;
    function schedule() {
      if (scheduled) return;
      scheduled = true;
      requestAnimationFrame(() => { scheduled = false; ensure(); });
    }
    function syncWsCandleSub() {
      const ws = getWs();
      if (!ws) return;
      if (unsubWsCandle) { try { unsubWsCandle(); } catch (_) {} unsubWsCandle = null; }
      const mgr = ws.getSharedManager();
      const targetInst = S.instId;
      const targetTf = S.tf;
      const m201 = TF201();
      const agg10 = targetTf === "10m" && !!m201;
      const subTf = agg10 ? "5m" : targetTf; // 10m : abonnement au canal natif candle5m
      unsubWsCandle = mgr.subscribeCandle(targetInst, subTf, (ev, receivedAt) => {
        if (!ev || ev.instId !== S.instId || S.tf !== targetTf || ev.tf !== subTf || !ev.candle) return;
        if (agg10) {
          const ckA = S.instId + "|10m";
          const kSrc = ckA + "|k";
          if (!src5m[kSrc]) return;
          src5m[kSrc] = m201.upsertSource(src5m[kSrc], ev.candle, 440);
          const agg = m201.aggregate10m(src5m[kSrc], { format: "short" });
          if (!agg.length) return;
          const prev = D.candles[ckA] || [];
          if (prev.length && agg[agg.length - 1].t < prev[prev.length - 1].t) return;
          D.candles[ckA] = agg;
          D.candlesAt[ckA] = receivedAt;
          D.candlesFail[ckA] = false;
          const lastA = agg[agg.length - 1];
          if (lwcSeries && lwcKey === ckA) {
            try { lwcSeries.update({ time: Math.floor(lastA.t / 1000), open: lastA.o, high: lastA.h, low: lastA.l, close: lastA.c }); } catch (_) {}
          }
          return;
        }
        const ck = S.instId + "|" + S.tf;
        const arr = D.candles[ck];
        if (arr && arr.length) {
          const last = arr[arr.length - 1];
          if (ev.candle.t === last.t) arr[arr.length - 1] = ev.candle;
          else if (ev.candle.t > last.t) {
            arr.push(ev.candle);
            if (arr.length > 220) arr.shift();
          }
          D.candlesAt[ck] = receivedAt;
          D.candlesFail[ck] = false;
          if (lwcSeries && lwcKey === ck) {
            try {
              lwcSeries.update({
                time: Math.floor(ev.candle.t / 1000),
                open: ev.candle.o,
                high: ev.candle.h,
                low: ev.candle.l,
                close: ev.candle.c,
              });
            } catch (_) {}
          }
        }
      });
    }

    function initHomeWs() {
      const ws = getWs();
      if (!ws) return;
      const mgr = ws.getSharedManager();
      const ids = api.WATCHLIST.map((a) => a.instId);
      unsubWsStatus = mgr.onStatus((st) => {
        const prev = D.wsState;
        D.wsState = st.status;
        if (prev !== st.status) {
          const root = document.getElementById("v190Home");
          if (root) {
            root.querySelectorAll("[data-v200-flux]").forEach((el) => {
              el.className = "v200-flux-pill " + st.status;
              el.setAttribute("data-v200-flux", st.status);
              el.textContent = st.label;
            });
          }
          if (st.status === "rest") refresh(true);
          if (st.status === "offline") render();
        }
      });
      unsubWsTickers = mgr.subscribeTickers(ids, (ticker, receivedAt) => {
        D.tickers[ticker.instId] = ticker;
        D.tickersAt = receivedAt;
        D.tickersFail = false;
        D.error = null;
        if (!wsRenderTimer) {
          wsRenderTimer = setTimeout(() => {
            wsRenderTimer = null;
            const root = document.getElementById("v190Home");
            if (!root) return;
            const activeT = D.tickers[S.instId];
            if (activeT) {
              const pxEl = root.querySelector(".v190h-head-px strong");
              if (pxEl) pxEl.textContent = fmtPx(activeT.last);
            }
            root.querySelectorAll("[data-v190h-asset]").forEach((btn) => {
              const t = D.tickers[btn.dataset.v190hAsset];
              if (!t) return;
              const strong = btn.querySelector(".v190h-wl-px strong");
              const small = btn.querySelector(".v190h-wl-px small");
              if (strong) strong.textContent = fmtPx(t.last);
              if (small) { small.textContent = api.fmtSignedPct(t.changePct); small.className = chgCls(t.changePct); }
            });
          }, 400);
        }
      });
      syncWsCandleSub();
    }

    function boot() {
      ensure();
      initHomeWs();
      new MutationObserver(schedule).observe(document.body, { childList: true, subtree: true });
      window.addEventListener("prism:positions-updated", () => setTimeout(render, 0));
      window.addEventListener("prism:journal-updated", () => setTimeout(render, 0));
      // Theme switch observer to re-theme LWC chart cleanly
      if (typeof document !== "undefined" && document.documentElement) {
        new MutationObserver(() => { if (lwcChart) render(); }).observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
      }
      setInterval(() => {
        if (!document.hidden && D.wsState !== "live") refresh(true);
      }, 30000);
    }
    Object.assign(api, { ensure, refresh, render });
    if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", () => setTimeout(boot, 0));
    else setTimeout(boot, 0);
  }

  if (typeof window !== "undefined" && typeof document !== "undefined") installUi(api);
  return api;
});
