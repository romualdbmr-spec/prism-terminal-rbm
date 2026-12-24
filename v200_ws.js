/**
 * PRISM Terminal v2.0 (Tech 2026) — Flux temps réel OKX WebSocket public (port 443).
 * Endpoint officiel 2026 : wss://ws.okx.com/ws/v5/public
 * - Reconnexion automatique avec backoff exponentiel + jitter, heartbeat ping/pong.
 * - Gestion visibilitychange + online/offline, repli REST propre si WS indisponible.
 * - Règle de fraîcheur R2 : horodatage strictement à la dernière réception réussie,
 *   jamais de faux horodatage (« Données non actualisées depuis HH:MM (Paris) »).
 * - Enregistrement non bloquant du Service Worker PWA (sw.js).
 * 0 signal, 0 conseil, 0 clé API, 0 appel cloud/tracking.
 */
(function (root, factory) {
  "use strict";
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.PrismV200Ws = factory();
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  const VERSION = "2.0.0";
  const OKX_WS_URL = "wss://ws.okx.com/ws/v5/public";
  const DEFAULT_BASE_BACKOFF_MS = 1000;
  const DEFAULT_MAX_BACKOFF_MS = 30000;
  const PING_INTERVAL_MS = 20000;
  const PONG_TIMEOUT_MS = 32000;

  const STATUS_LABELS = Object.freeze({
    live: "Flux direct OKX",
    rest: "Mode secours REST",
    offline: "Hors ligne",
    connecting: "Connexion OKX…",
  });

  function toNum(v) {
    if (v === null || v === undefined || v === "" || typeof v === "boolean") return null;
    const n = Number(v);
    return Number.isFinite(n) ? n : null;
  }

  /** Backoff exponentiel plafonné avec jitter optionnel (0..1 pour tests déterministes). */
  function computeBackoffMs(attempt, baseMs, maxMs, rand) {
    const a = Math.max(0, Math.floor(Number(attempt) || 0));
    const b = Math.max(100, Number(baseMs) || DEFAULT_BASE_BACKOFF_MS);
    const m = Math.max(b, Number(maxMs) || DEFAULT_MAX_BACKOFF_MS);
    const exp = Math.min(m, b * Math.pow(2, a));
    const r = typeof rand === "number" && Number.isFinite(rand) ? Math.max(0, Math.min(1, rand)) : Math.random();
    const jitter = Math.round(exp * 0.2 * r);
    return Math.min(m, Math.round(exp + jitter));
  }

  /** HH:MM en heure de Paris (Europe/Paris). */
  function formatHmParis(ms) {
    if (!Number.isFinite(ms) || ms <= 0) return "";
    try {
      return new Intl.DateTimeFormat("fr-FR", {
        timeZone: "Europe/Paris",
        hour: "2-digit",
        minute: "2-digit",
        hour12: false,
      }).format(new Date(ms));
    } catch (_) {
      return "";
    }
  }

  /** Libellé discret d'état du flux. */
  function statusLabel(state) {
    return STATUS_LABELS[state] || STATUS_LABELS.connecting;
  }

  /**
   * R2 — Statut de fraîcheur strict :
   * - Jamais de faux horodatage.
   * - En coupure / échec avec donnée antérieure : « Données non actualisées depuis HH:MM (Paris) ».
   * - Sans donnée du tout : « Données publiques OKX indisponibles ».
   */
  function formatFreshnessStatus(opts) {
    const o = opts || {};
    const wsState = STATUS_LABELS[o.wsState] ? o.wsState : "connecting";
    const hasData = o.hasData === true;
    const failed = o.failed === true;
    const lastSuccessAt = Number.isFinite(o.lastSuccessAt) && o.lastSuccessAt > 0 ? o.lastSuccessAt : null;
    const badge = statusLabel(wsState);

    if (!hasData) {
      if (failed || wsState === "offline") {
        return { wsState, badge, stale: true, hasData: false, lastSuccessAt: null, text: "Données publiques OKX indisponibles" };
      }
      return { wsState, badge, stale: false, hasData: false, lastSuccessAt: null, text: "Chargement des prix publics OKX…" };
    }

    if (failed || wsState === "offline") {
      const hm = lastSuccessAt ? formatHmParis(lastSuccessAt) : "";
      const text = hm
        ? "Données non actualisées depuis " + hm + " (Paris)"
        : "Données non actualisées";
      return { wsState, badge, stale: true, hasData: true, lastSuccessAt, text };
    }

    const hm = lastSuccessAt ? formatHmParis(lastSuccessAt) : "";
    const text = hm ? "Actualisé " + hm + " (Paris)" : "Données publiques OKX";
    return { wsState, badge, stale: false, hasData: true, lastSuccessAt, text };
  }

  /** Parse une ligne ticker WebSocket OKX -> { instId, last, open24h, changePct, changeAbs, high24h, low24h, ts }. */
  function parseWsTicker(row) {
    if (!row || typeof row !== "object") return null;
    const instId = String(row.instId || "");
    const last = toNum(row.last);
    const open = toNum(row.open24h);
    if (!instId || last === null || last <= 0) return null;
    const changeAbs = open !== null && open > 0 ? last - open : null;
    const changePct = open !== null && open > 0 ? ((last - open) / open) * 100 : null;
    return {
      instId,
      last,
      open24h: open,
      changeAbs,
      changePct,
      high24h: toNum(row.high24h),
      low24h: toNum(row.low24h),
      ts: toNum(row.ts) || Date.now(),
    };
  }

  /** Parse une ligne bougie WebSocket OKX -> { t, o, h, l, c, v, confirm }. */
  function parseWsCandle(row) {
    if (!Array.isArray(row) || row.length < 5) return null;
    const t = toNum(row[0]);
    const o = toNum(row[1]);
    const h = toNum(row[2]);
    const l = toNum(row[3]);
    const c = toNum(row[4]);
    const v = toNum(row[5]) || 0;
    if (t === null || o === null || h === null || l === null || c === null) return null;
    return { t, o, h, l, c, v, confirm: String(row[8] || "0") === "1" };
  }

  /**
   * Gestionnaire WebSocket public OKX partagé (injectable pour tests unitaires).
   */
  function createWsManager(options) {
    const cfg = options || {};
    const url = cfg.url || OKX_WS_URL;
    const WebSocketCtor = cfg.WebSocketCtor || (typeof WebSocket !== "undefined" ? WebSocket : null);
    const nowFn = typeof cfg.now === "function" ? cfg.now : () => Date.now();
    const setTimer = cfg.setTimeout || (typeof setTimeout !== "undefined" ? setTimeout : null);
    const clearTimer = cfg.clearTimeout || (typeof clearTimeout !== "undefined" ? clearTimeout : null);
    const setInt = cfg.setInterval || (typeof setInterval !== "undefined" ? setInterval : null);
    const clearInt = cfg.clearInterval || (typeof clearInterval !== "undefined" ? clearInterval : null);

    let ws = null;
    let status = "connecting"; // "connecting" | "live" | "rest" | "offline"
    let attempt = 0;
    let reconnectTimer = null;
    let pingTimer = null;
    let lastMsgAt = null;
    let lastSuccessAt = null;
    let destroyed = false;
    let paused = false;

    const tickerSubs = new Map(); // instId -> Set<cb>
    const candleSubs = new Map(); // "instId|tf" -> Set<cb>
    const statusListeners = new Set();
    const sentSubs = new Set(); // "channel|instId"

    function emitStatus(next) {
      if (status === next) return;
      status = next;
      for (const cb of statusListeners) {
        try { cb({ status, label: statusLabel(status), lastSuccessAt, attempt }); } catch (_) {}
      }
    }

    function sendJson(obj) {
      if (!ws || ws.readyState !== 1) return false;
      try { ws.send(JSON.stringify(obj)); return true; } catch (_) { return false; }
    }

    function syncSubscriptions() {
      if (!ws || ws.readyState !== 1) return;
      const wanted = new Map();
      for (const instId of tickerSubs.keys()) {
        wanted.set("tickers|" + instId, { channel: "tickers", instId });
      }
      for (const key of candleSubs.keys()) {
        const parts = key.split("|");
        if (parts.length === 2) {
          const ch = "candle" + parts[1];
          wanted.set(ch + "|" + parts[0], { channel: ch, instId: parts[0] });
        }
      }
      const toSub = [];
      const toUnsub = [];
      for (const [k, arg] of wanted.entries()) {
        if (!sentSubs.has(k)) { toSub.push(arg); sentSubs.add(k); }
      }
      for (const k of Array.from(sentSubs)) {
        if (!wanted.has(k)) {
          const idx = k.indexOf("|");
          toUnsub.push({ channel: k.slice(0, idx), instId: k.slice(idx + 1) });
          sentSubs.delete(k);
        }
      }
      if (toUnsub.length) sendJson({ op: "unsubscribe", args: toUnsub });
      if (toSub.length) sendJson({ op: "subscribe", args: toSub });
    }

    function clearTimers() {
      if (reconnectTimer && clearTimer) { clearTimer(reconnectTimer); reconnectTimer = null; }
      if (pingTimer && clearInt) { clearInt(pingTimer); pingTimer = null; }
    }

    function scheduleReconnect(reasonOffline) {
      if (destroyed) return;
      clearTimers();
      if (paused) return;
      const isNavOffline = typeof navigator !== "undefined" && navigator.onLine === false;
      emitStatus(reasonOffline || isNavOffline ? "offline" : "rest");
      if (isNavOffline) return;
      const delay = computeBackoffMs(attempt, cfg.baseBackoffMs, cfg.maxBackoffMs, cfg.rand);
      attempt += 1;
      if (setTimer) {
        reconnectTimer = setTimer(() => {
          reconnectTimer = null;
          connect();
        }, delay);
      }
    }

    function handleMessage(raw) {
      lastMsgAt = nowFn();
      if (raw === "pong") return;
      let msg;
      try { msg = JSON.parse(raw); } catch (_) { return; }
      if (!msg || !msg.arg || !Array.isArray(msg.data) || !msg.data.length) return;
      const ch = String(msg.arg.channel || "");
      const instId = String(msg.arg.instId || "");
      const receivedAt = nowFn();

      if (ch === "tickers") {
        const parsed = parseWsTicker(msg.data[0]);
        if (!parsed) return;
        lastSuccessAt = receivedAt; // O4 : seulement après validation réussie
        const cbs = tickerSubs.get(parsed.instId);
        if (cbs) {
          for (const cb of cbs) { try { cb(parsed, receivedAt); } catch (_) {} }
        }
      } else if (ch.indexOf("candle") === 0) {
        const tf = ch.slice(6);
        const parsed = parseWsCandle(msg.data[0]);
        if (!parsed) return;
        lastSuccessAt = receivedAt; // O4 : seulement après validation réussie
        const cbs = candleSubs.get(instId + "|" + tf);
        if (cbs) {
          for (const cb of cbs) { try { cb({ instId, tf, candle: parsed }, receivedAt); } catch (_) {} }
        }
      }
    }

    function connect() {
      if (destroyed || paused) return;
      if (!WebSocketCtor) {
        emitStatus("rest");
        return;
      }
      if (typeof navigator !== "undefined" && navigator.onLine === false) {
        emitStatus("offline");
        return;
      }
      clearTimers();
      if (ws) {
        try { ws.onopen = ws.onmessage = ws.onerror = ws.onclose = null; ws.close(); } catch (_) {}
        ws = null;
      }
      sentSubs.clear();
      emitStatus(attempt === 0 ? "connecting" : "rest");
      let sock;
      try {
        sock = new WebSocketCtor(url);
      } catch (_) {
        scheduleReconnect(false);
        return;
      }
      ws = sock;
      sock.onopen = () => {
        if (ws !== sock || destroyed) return;
        attempt = 0;
        lastMsgAt = nowFn();
        emitStatus("live");
        syncSubscriptions();
        if (setInt) {
          pingTimer = setInt(() => {
            if (ws !== sock) return;
            if (lastMsgAt && nowFn() - lastMsgAt > PONG_TIMEOUT_MS) {
              try { sock.close(); } catch (_) {}
              return;
            }
            if (sock.readyState === 1) {
              try { sock.send("ping"); } catch (_) {}
            }
          }, PING_INTERVAL_MS);
        }
      };
      sock.onmessage = (ev) => {
        if (ws !== sock || destroyed) return;
        handleMessage(ev && ev.data);
      };
      sock.onerror = () => {
        if (ws !== sock || destroyed) return;
        emitStatus(typeof navigator !== "undefined" && navigator.onLine === false ? "offline" : "rest");
      };
      sock.onclose = () => {
        if (ws !== sock || destroyed) return;
        ws = null;
        sentSubs.clear();
        scheduleReconnect(false);
      };
    }

    function subscribeTickers(instIds, cb) {
      const list = Array.isArray(instIds) ? instIds : [instIds];
      for (const id of list) {
        if (!id) continue;
        if (!tickerSubs.has(id)) tickerSubs.set(id, new Set());
        tickerSubs.get(id).add(cb);
      }
      if (!ws && !reconnectTimer && !paused && !destroyed) connect();
      else syncSubscriptions();
      return () => {
        for (const id of list) {
          const s = tickerSubs.get(id);
          if (s) { s.delete(cb); if (!s.size) tickerSubs.delete(id); }
        }
        syncSubscriptions();
      };
    }

    function subscribeCandle(instId, tf, cb) {
      const key = instId + "|" + tf;
      if (!candleSubs.has(key)) candleSubs.set(key, new Set());
      candleSubs.get(key).add(cb);
      if (!ws && !reconnectTimer && !paused && !destroyed) connect();
      else syncSubscriptions();
      return () => {
        const s = candleSubs.get(key);
        if (s) { s.delete(cb); if (!s.size) candleSubs.delete(key); }
        syncSubscriptions();
      };
    }

    function onStatus(cb) {
      statusListeners.add(cb);
      try { cb({ status, label: statusLabel(status), lastSuccessAt, attempt }); } catch (_) {}
      return () => statusListeners.delete(cb);
    }

    function handleVisibility(hidden) {
      paused = hidden === true;
      if (paused) {
        if (reconnectTimer && clearTimer) { clearTimer(reconnectTimer); reconnectTimer = null; }
      } else if (!ws || ws.readyState !== 1) {
        attempt = 0;
        connect();
      }
    }

    function handleOnlineChange(online) {
      if (!online) {
        clearTimers();
        if (ws) { try { ws.close(); } catch (_) {} ws = null; }
        emitStatus("offline");
      } else {
        attempt = 0;
        connect();
      }
    }

    function destroy() {
      destroyed = true;
      clearTimers();
      if (ws) {
        try { ws.onopen = ws.onmessage = ws.onerror = ws.onclose = null; ws.close(); } catch (_) {}
        ws = null;
      }
      tickerSubs.clear();
      candleSubs.clear();
      statusListeners.clear();
      sentSubs.clear();
    }

    return {
      url,
      connect,
      destroy,
      subscribeTickers,
      subscribeCandle,
      onStatus,
      handleVisibility,
      handleOnlineChange,
      getState: () => ({ status, label: statusLabel(status), lastSuccessAt, lastMsgAt, attempt }),
    };
  }

  function registerServiceWorker() {
    if (typeof window === "undefined" || typeof navigator === "undefined") return;
    if (!("serviceWorker" in navigator)) return;
    if (window.location && !/^https?:$/.test(window.location.protocol)) return;
    const reg = () => {
      try {
        navigator.serviceWorker.register("./sw.js", { scope: "./" }).catch(() => {});
      } catch (_) {}
    };
    if (document.readyState === "complete") reg();
    else window.addEventListener("load", reg, { once: true });
  }

  let sharedManager = null;
  function getSharedManager() {
    if (!sharedManager) {
      sharedManager = createWsManager();
      if (typeof document !== "undefined") {
        document.addEventListener("visibilitychange", () => sharedManager.handleVisibility(document.hidden));
      }
      if (typeof window !== "undefined") {
        window.addEventListener("online", () => sharedManager.handleOnlineChange(true));
        window.addEventListener("offline", () => sharedManager.handleOnlineChange(false));
      }
    }
    return sharedManager;
  }

  if (typeof window !== "undefined" && typeof document !== "undefined") {
    registerServiceWorker();
  }

  return {
    VERSION,
    OKX_WS_URL,
    STATUS_LABELS,
    computeBackoffMs,
    formatHmParis,
    statusLabel,
    formatFreshnessStatus,
    parseWsTicker,
    parseWsCandle,
    createWsManager,
    getSharedManager,
    registerServiceWorker,
  };
});
