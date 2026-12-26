/*!
 * PRISM Terminal — module « Contexte de pullback v02.1 » (descriptif), PRÊT À INTÉGRER, NON DÉPLOYÉ.
 * Conforme à SPEC_INDICATEUR_CONTEXTE_PULLBACK_v02_1.md
 * (sha256 3c2435266f306b4d62273a94270f18acd73a7fbd51d459d068676c6678950674).
 * Purement descriptif : 0 signal, 0 flèche, 0 cible de prix, 0 alerte, 0 conseil.
 * Données : bougies publiques OKX (REST /api/v5/market/candles), volume = vol_ccy (row[6]), bougies confirmées seulement (row[8] === "1").
 * Aucune dépendance. Expose window.PrismPullbackContexteV021 (navigateur) ou module.exports (Node, tests).
 */
(function (root) {
  "use strict";

  var WARMUP = 200;
  var DAY_MS = 86400000;
  var SEUIL_EXT = 1.5;
  var OKX_REST = "https://www.okx.com/api/v5";

  var MENTION = "Mesure descriptive historique — pas une prévision, pas un signal.";
  var VOL_PREV_SEUL = "Percée 20 bougies à volume inférieur à la percée précédente (sans extension) — fréquence non affichée. Mesure descriptive historique — pas une prévision, pas un signal.";
  var MENTIONS = [
    "Le trading de crypto-actifs comporte un risque de perte pouvant aller jusqu'à la totalité du capital.",
    "Ce contenu est informatif et éducatif. Il ne constitue pas un conseil en investissement.",
    "PRISM Trading n'est ni affilié, ni sponsorisé, ni approuvé par OKX. OKX est cité uniquement comme source des données.",
    "0 VIP • 0 lien affilié • 0 signal"
  ];

  var FROZEN = {
    BTC: { pullback: "40,8 %", base: "37,9 %", echec: "59,2 %", ema20_ctx: "29,9 %", ema20_base: "45,5 %", poursuite: "49,5 %", ech_med: "0,391 %", ech_p90: "1,258 %", sous_012: "24,2 %", sous_024: "46,9 %" },
    ETH: { pullback: "39,0 %", base: "37,3 %", echec: "61,0 %", ema20_ctx: "29,0 %", ema20_base: "45,3 %", poursuite: "49,9 %", ech_med: "0,537 %", ech_p90: "1,699 %", sous_012: "17,9 %", sous_024: "36,0 %" }
  };

  function finite(x) { return typeof x === "number" && isFinite(x); }

  function ema(c, n) {
    var out = new Array(c.length).fill(NaN);
    if (c.length < n) return out;
    var a = 2.0 / (n + 1), s = 0;
    for (var k = 0; k < n; k++) s += c[k];
    out[n - 1] = s / n;
    for (var i = n; i < c.length; i++) out[i] = a * c[i] + (1 - a) * out[i - 1];
    return out;
  }

  function atrWilder(h, l, c, n) {
    n = n || 14;
    var N = c.length, out = new Array(N).fill(NaN);
    if (N === 0) return out;
    var tr = [h[0] - l[0]];
    for (var i = 1; i < N; i++) tr.push(Math.max(h[i] - l[i], Math.abs(h[i] - c[i - 1]), Math.abs(l[i] - c[i - 1])));
    if (N <= n) return out;
    var s = 0;
    for (var j = 1; j <= n; j++) s += tr[j];
    out[n] = s / n;
    for (var t = n + 1; t < N; t++) out[t] = (out[t - 1] * (n - 1) + tr[t]) / n;
    return out;
  }

  function vwapDaily(ts, h, l, c, v) {
    var out = new Array(c.length).fill(NaN), spv = 0, sv = 0, cur = null;
    for (var i = 0; i < c.length; i++) {
      var d = Math.floor(ts[i] / DAY_MS);
      if (d !== cur) { cur = d; spv = 0; sv = 0; }
      var vi = finite(v[i]) ? v[i] : 0;
      spv += (h[i] + l[i] + c[i]) / 3.0 * vi;
      sv += vi;
      if (sv > 0) out[i] = spv / sv;
    }
    return out;
  }

  /** Ligne OKX brute [ts, o, h, l, c, vol, volCcy, volCcyQuote, confirm] -> objet. vol_ccy = row[6]. */
  function parseOkxRow(row) {
    if (!Array.isArray(row) || row.length < 7) return null;
    var vc = row[6] === "" || row[6] === null || row[6] === undefined ? NaN : Number(row[6]);
    return {
      ts: Number(row[0]), open: Number(row[1]), high: Number(row[2]), low: Number(row[3]), close: Number(row[4]),
      vol_ccy: vc, confirm: row[8] !== undefined ? String(row[8]) : "1"
    };
  }

  function normalizeCandles(input) {
    var arr = [];
    (input || []).forEach(function (k) {
      var c = Array.isArray(k) ? parseOkxRow(k) : k;
      if (!c) return;
      var cf = c.confirm;
      if (!(cf === undefined || cf === true || String(cf) === "1")) return; // bougie en cours écartée
      arr.push({ ts: Number(c.ts !== undefined ? c.ts : c.time * 1000), open: Number(c.open), high: Number(c.high),
        low: Number(c.low), close: Number(c.close),
        vol_ccy: (c.vol_ccy === undefined || c.vol_ccy === null) ? NaN : Number(c.vol_ccy) });
    });
    var byTs = {};
    arr.forEach(function (c) { byTs[c.ts] = c; });
    return Object.keys(byTs).map(function (k) { return byTs[k]; }).sort(function (a, b) { return a.ts - b.ts; });
  }

  // R1 (audit du 26/12/2026) : formes exactes uniquement, après retrait d'un éventuel préfixe d'exchange.
  var PERP_BTC = ["BTC-USDT-SWAP", "BTCUSDT.P"];
  var PERP_ETH = ["ETH-USDT-SWAP", "ETHUSDT.P"];

  function normalizeAsset(inst) {
    var s = String(inst === undefined || inst === null ? "" : inst).trim().toUpperCase();
    var k = s.indexOf(":");
    if (k >= 0) s = s.slice(k + 1).trim();
    if (PERP_BTC.indexOf(s) >= 0) return "BTC";
    if (PERP_ETH.indexOf(s) >= 0) return "ETH";
    return null;
  }

  function normalizeTf(tf) {
    var s = String(tf || "").trim().toLowerCase();
    if (s === "15" || s === "15m" || s === "15min") return "15m";
    if (s === "240" || s === "4h") return "4h";
    return s;
  }

  function computeSeries(ts, o, h, l, c, v, vwapEnabled) {
    var N = c.length;
    var e20 = ema(c, 20), e50 = ema(c, 50), atr = atrWilder(h, l, c, 14), vw = vwapDaily(ts, h, l, c, v);
    var bu = new Array(N).fill(false), bd = new Array(N).fill(false);
    for (var t = 20; t < N; t++) {
      var mh = -Infinity, ml = Infinity;
      for (var q = t - 20; q < t; q++) { if (h[q] > mh) mh = h[q]; if (l[q] < ml) ml = l[q]; }
      bu[t] = h[t] > mh;
      bd[t] = l[t] < ml;
    }
    var rows = [];
    for (var i = 0; i < N; i++) {
      var atrOk = finite(atr[i]) && atr[i] > 0;
      var warm = i >= WARMUP && atrOk && finite(e20[i]) && finite(e50[i]);
      var trend = 0;
      if (warm) trend = c[i] > e50[i] ? 1 : (c[i] < e50[i] ? -1 : 0);
      var vwOk = finite(vw[i]);
      var d20 = warm ? (c[i] - e20[i]) / atr[i] : null;
      var d50 = warm ? (c[i] - e50[i]) / atr[i] : null;
      var dvw = (warm && vwOk) ? (c[i] - vw[i]) / atr[i] : null;
      var extE = false, extV = false, volp = false;
      if (warm && trend !== 0) {
        if (trend === 1) { extE = d20 >= SEUIL_EXT; extV = vwOk && dvw >= SEUIL_EXT; }
        else { extE = -d20 >= SEUIL_EXT; extV = vwOk && -dvw >= SEUIL_EXT; }
        extV = !!(extV && vwapEnabled);
        var brk = trend === 1 ? bu[i] : bd[i];
        if (brk && finite(v[i])) {
          var p = -1;
          for (var r = i - 1; r >= i - 20; r--) {
            if (r < 20) break;
            if (trend === 1 ? bu[r] : bd[r]) { p = r; break; }
          }
          if (p >= 0 && finite(v[p]) && v[i] < v[p]) volp = true;
        }
      }
      rows.push({ i: i, evaluable: warm, trend: trend, d_ema20: d20, d_ema50: d50, d_vwap: dvw, vwap_ok: vwOk,
        ext_ema20: !!extE, ext_vwap: !!extV, vol_prev: !!volp });
    }
    return rows;
  }

  function badgeExtension(asset, ref, qualif) {
    var f = FROZEN[asset];
    var nom = "Contexte d'extension (" + ref + ")" + (qualif ? " + percée à volume décroissant" : "");
    return nom + ". Pullback = retour adverse d'au moins 1 ATR dans les 4 bougies suivantes : "
      + f.pullback + " historiquement (2022–2026), base en tendance " + f.base + ". "
      + "Pas de pullback ≥ 1 ATR dans " + f.echec + " des cas. "
      + "Retour jusqu'à l'EMA20 : " + f.ema20_ctx + " sous contexte, contre " + f.ema20_base + " en tendance. "
      + "La poursuite dans le sens de la tendance dépasse le retour dans " + f.poursuite + " des cas ; "
      + "si le pullback échoue, poursuite médiane " + f.ech_med + ", P90 " + f.ech_p90 + ". "
      + "Frais aller-retour 0,12 % + glissement ; seuil de stress 0,24 % ; le retour maximal reste sous 0,12 % dans "
      + f.sous_012 + " des cas et sous 0,24 % dans " + f.sous_024 + " des cas ; "
      + "maximum mesuré après coup, non capturable en temps réel. " + MENTION;
  }

  function describe(row, inst, tf) {
    var asset = normalizeAsset(inst), tfn = normalizeTf(tf);
    var inScope = asset !== null && tfn === "15m";
    var out = { in_scope: inScope, asset: asset, tf: tfn, badges: 0, famille: null, frequence_affichee: false,
      titre: "", texte: "", detail: "",
      distances: { ema20: row.d_ema20, ema50: row.d_ema50, vwap: row.d_vwap }, mentions: MENTIONS.slice() };
    if (!inScope) {
      out.famille = "distances_seules";
      out.texte = "Distances factuelles uniquement : aucune fréquence historique hors BTC-USDT-SWAP / ETH-USDT-SWAP en 15m.";
      return out;
    }
    if (!row.evaluable) {
      out.famille = "non_evaluable";
      out.texte = "Non évaluable : historique court (moins de 200 bougies) ou ATR indisponible.";
      return out;
    }
    var ext = row.ext_ema20 || row.ext_vwap;
    if (ext) {
      var ref = (row.ext_ema20 && row.ext_vwap) ? "EMA20 + VWAP" : (row.ext_ema20 ? "EMA20" : "VWAP");
      out.badges = 1; out.famille = "extension"; out.frequence_affichee = true;
      out.titre = "Contexte d'extension (" + ref + ")" + (row.vol_prev ? " + percée à volume décroissant" : "");
      out.detail = badgeExtension(asset, ref, row.vol_prev);
      out.texte = out.titre;
    } else if (row.vol_prev) {
      out.badges = 1; out.famille = "vol_prev_seul"; out.frequence_affichee = false;
      out.titre = "Percée à volume décroissant (seule)";
      out.texte = VOL_PREV_SEUL; out.detail = VOL_PREV_SEUL;
    } else {
      out.famille = "aucun";
      out.texte = "Aucun contexte d'extension ni percée à volume décroissant sur la dernière bougie clôturée.";
    }
    return out;
  }

  /** candles : lignes OKX brutes ou objets. Évalue la dernière bougie clôturée uniquement. */
  function evaluate(candles, inst, tf, opts) {
    opts = opts || {};
    var vwapEnabled = opts.vwapContextEnabled !== false; // Terminal : vol_ccy natif OKX, donc actif
    var cc = normalizeCandles(candles);
    if (!cc.length) {
      var d0 = describe({ evaluable: false, d_ema20: null, d_ema50: null, d_vwap: null, ext_ema20: false, ext_vwap: false, vol_prev: false }, inst, tf);
      d0.n_closed = 0;
      return d0;
    }
    var rows = computeSeries(cc.map(function (k) { return k.ts; }), cc.map(function (k) { return k.open; }),
      cc.map(function (k) { return k.high; }), cc.map(function (k) { return k.low; }),
      cc.map(function (k) { return k.close; }), cc.map(function (k) { return k.vol_ccy; }), vwapEnabled);
    var d = describe(rows[rows.length - 1], inst, tf);
    d.n_closed = cc.length;
    d.last = rows[rows.length - 1];
    d.last_ts = cc[cc.length - 1].ts;
    return d;
  }

  function fmtDist(x) {
    if (x === null || x === undefined || !isFinite(x)) return "n.d.";
    return (x > 0 ? "+" : "") + x.toFixed(2).replace(".", ",") + " ATR";
  }

  function esc(s) {
    return String(s).replace(/[&<>"']/g, function (ch) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch];
    });
  }

  /** Rendu HTML sobre (texte uniquement, aucune couleur directionnelle, aucune flèche). */
  function renderHtml(d, inst, tf) {
    var h = '<div class="prism-pullback-ctx" data-famille="' + esc(d.famille) + '" role="status">';
    h += '<div class="ppc-head">PRISM · Contexte pullback v02.1 <span class="ppc-scope">' + esc(inst || "") + " · " + esc(tf || "") + "</span></div>";
    h += '<table class="ppc-dist"><tbody>';
    h += "<tr><td>Distance EMA20</td><td>" + esc(fmtDist(d.distances.ema20)) + "</td></tr>";
    h += "<tr><td>Distance EMA50</td><td>" + esc(fmtDist(d.distances.ema50)) + "</td></tr>";
    h += "<tr><td>Distance VWAP UTC (vol_ccy)</td><td>" + esc(fmtDist(d.distances.vwap)) + "</td></tr>";
    h += "</tbody></table>";
    if (d.badges === 1) {
      h += '<div class="ppc-badge"><div class="ppc-badge-title">' + esc(d.titre) + "</div>";
      h += '<div class="ppc-badge-detail">' + esc(d.detail) + "</div></div>";
    } else {
      h += '<div class="ppc-note">' + esc(d.texte) + "</div>";
    }
    h += '<div class="ppc-mentions">' + d.mentions.map(function (m) { return "<p>" + esc(m) + "</p>"; }).join("") + "</div>";
    h += "</div>";
    return h;
  }

  /** Charge les bougies publiques OKX (300 max) et renvoie la description. Aucune clé, aucun compte. */
  function fetchAndEvaluate(instId, bar, fetchImpl) {
    var f = fetchImpl || (typeof fetch !== "undefined" ? fetch : null);
    if (!f) return Promise.reject(new Error("fetch indisponible"));
    var url = OKX_REST + "/market/candles?instId=" + encodeURIComponent(instId) + "&bar=" + encodeURIComponent(bar) + "&limit=300";
    return f(url).then(function (r) { return r.json(); }).then(function (j) {
      if (!j || j.code !== "0" || !Array.isArray(j.data)) throw new Error((j && j.msg) || "Erreur OKX candles");
      return evaluate(j.data, instId, bar);
    });
  }

  function mount(container, instId, bar, fetchImpl) {
    if (!container) return Promise.resolve(null);
    return fetchAndEvaluate(instId, bar, fetchImpl).then(function (d) {
      container.innerHTML = renderHtml(d, instId, bar);
      return d;
    }).catch(function () {
      container.innerHTML = '<div class="prism-pullback-ctx"><div class="ppc-note">Contexte indisponible : données OKX publiques non reçues.</div></div>';
      return null;
    });
  }

  var api = { evaluate: evaluate, computeSeries: computeSeries, parseOkxRow: parseOkxRow, renderHtml: renderHtml,
    fetchAndEvaluate: fetchAndEvaluate, mount: mount, normalizeAsset: normalizeAsset, normalizeTf: normalizeTf,
    MENTIONS: MENTIONS, VOL_PREV_SEUL: VOL_PREV_SEUL, VERSION: "v02.1" };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  if (root) root.PrismPullbackContexteV021 = api;
})(typeof window !== "undefined" ? window : (typeof globalThis !== "undefined" ? globalThis : null));
