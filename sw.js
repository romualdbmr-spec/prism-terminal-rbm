/**
 * PRISM Terminal v2.0 (Tech 2026) — Service Worker PWA.
 * - Shell statique (HTML/CSS/JS/vendor/icônes) : network-first avec repli cache hors-ligne.
 * - RÈGLE STRICTE : toutes les requêtes API / données financières OKX (okx.com, /api/, /v5/, wss://)
 *   et toute requête cross-origin sont STRICTEMENT network-only (jamais mises en cache,
 *   jamais servies périmées depuis le cache SW).
 */
(function (root) {
  "use strict";

  const CACHE_NAME = "prism-terminal-shell-v2.1.0";
  const CACHE_PREFIX = "prism-terminal-shell-";
  const SHELL_ASSETS = Object.freeze([
    "./",
    "./index.html",
    "./manifest.webmanifest",
    "./logo-prism.svg",
    "./icon-192.png",
    "./icon-512.png",
    "./styles.css",
    "./ui_v140.css",
    "./v150_observatoire.css",
    "./v160_ui.css",
    "./v170_ui.css",
    "./v190_live_trade.css",
    "./v190_home.css",
    "./v200_modern.css",
    "./v210_controle_express.css",
    "./vendor/lightweight-charts.standalone.production.js",
    "./app.js",
    "./v170_core.js",
    "./v170_ui.js",
    "./v180_modules.js",
    "./v190_live_trade.js",
    "./v190_home.js",
    "./v200_ws.js",
    "./v200_worker.js",
    "./v201_tf.js",
    "./v210_ce_engine.js",
    "./v210_controle_express.js",
  ]);

  /**
   * Classification déterministe d'une requête :
   * retourne "network-only" pour tout flux financier / OKX / API / cross-origin / non-GET,
   * et "network-first" uniquement pour les ressources statiques du shell même origine.
   */
  function classifyRequest(urlStr, method, selfOrigin) {
    const m = String(method || "GET").toUpperCase();
    if (m !== "GET") return "network-only";
    let parsed;
    try {
      parsed = new URL(urlStr, selfOrigin || "https://localhost");
    } catch (_) {
      return "network-only";
    }
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return "network-only";
    const host = parsed.hostname.toLowerCase();
    if (host === "okx.com" || host.endsWith(".okx.com")) return "network-only";
    const path = parsed.pathname.toLowerCase();
    if (path.indexOf("/api/") >= 0 || path.indexOf("/v5/") >= 0 || path.indexOf("/market/") >= 0) {
      return "network-only";
    }
    if (selfOrigin && parsed.origin !== selfOrigin) return "network-only";
    if (path.endsWith(".json") && path.indexOf("macro_snapshot") >= 0) return "network-only";
    return "network-first";
  }

  if (typeof module === "object" && module.exports) {
    module.exports = { CACHE_NAME, CACHE_PREFIX, SHELL_ASSETS, classifyRequest };
    return;
  }

  if (typeof self === "undefined" || typeof self.addEventListener !== "function") return;

  self.addEventListener("install", (event) => {
    event.waitUntil(
      caches.open(CACHE_NAME).then((cache) =>
        Promise.allSettled(SHELL_ASSETS.map((asset) => cache.add(asset)))
      ).then(() => self.skipWaiting())
    );
  });

  self.addEventListener("activate", (event) => {
    event.waitUntil(
      caches.keys().then((keys) =>
        Promise.all(
          keys
            .filter((k) => k.indexOf(CACHE_PREFIX) === 0 && k !== CACHE_NAME)
            .map((k) => caches.delete(k))
        )
      ).then(() => self.clients.claim())
    );
  });

  self.addEventListener("fetch", (event) => {
    const req = event.request;
    const policy = classifyRequest(req.url, req.method, self.location ? self.location.origin : "");
    if (policy === "network-only") {
      // Strictly bypass SW cache for OKX / API / financial data
      event.respondWith(fetch(req));
      return;
    }

    event.respondWith(
      fetch(req)
        .then((resp) => {
          if (resp && resp.ok && resp.type === "basic") {
            const copy = resp.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(req, copy)).catch(() => {});
          }
          return resp;
        })
        .catch(() => caches.match(req, { ignoreSearch: true }))
    );
  });
})(typeof self !== "undefined" ? self : this);
