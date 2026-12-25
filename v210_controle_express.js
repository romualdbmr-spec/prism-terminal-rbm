/*
 * PRISM Terminal v2.1 — Onglet « Contrôle Express » (interface).
 * Données : cours publics OKX SWAP (GET /api/v5/market/tickers?instType=SWAP) uniquement.
 * 0 clé API · 0 compte · 0 ordre · 0 signal · 0 conseil. Alertes sauvegardées en localStorage.
 */
(function () {
  "use strict";
  var E = window.PrismControleExpressEngine;
  if (!E) return;

  var TICKERS_URL = "https://www.okx.com/api/v5/market/tickers?instType=SWAP";
  var LS_ALERTS = "prism_v21_ce_alerts";
  var LS_FORM = "prism_v21_ce_form";
  var ASSETS = E.ASSETS;
  var MENTIONS = [
    "PRISM Trading n'est ni affilié, ni sponsorisé, ni approuvé par OKX. OKX est cité uniquement comme source des données.",
    "Le trading de crypto-actifs comporte un risque de perte pouvant aller jusqu'à la totalité du capital.",
    "Ce contenu est informatif et éducatif. Il ne constitue pas un conseil en investissement."
  ];

  var prices = {};       // instId -> { last, ts }
  var pricesAt = null;   // Date de réception
  var pricesState = "loading"; // loading | live | offline
  var defaultAlerts = [];
  var alerts = [];
  var events = [];
  var eventsMeta = { calendarStatus: "", source: "" };
  var refreshTimer = null;

  function $(id) { return document.getElementById(id); }
  function esc(s) {
    return String(s === null || s === undefined ? "" : s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }
  function fmtNum(x, maxDec) {
    if (x === null || x === undefined || !isFinite(x)) return "—";
    var dec = maxDec;
    if (dec === undefined) {
      var a = Math.abs(x);
      dec = a >= 1000 ? 2 : a >= 10 ? 3 : a >= 1 ? 4 : 5;
    }
    return Number(x).toLocaleString("fr-FR", { minimumFractionDigits: Math.min(2, dec), maximumFractionDigits: dec });
  }
  // O3 audit v2.1 : couverture < 100 % jamais affichée « 100,0 % » (ex. 99,99 %).
  function covDisplay(c) {
    if (c === null || c === undefined || !isFinite(c)) return c;
    return (c < 100 && c >= 99.95) ? 99.9 : c;
  }
  function fmtPct(x, d) { return (x === null || x === undefined || !isFinite(x)) ? "—" : fmtNum(x, d === undefined ? 2 : d) + " %"; }
  function parisTime(d, withDate) {
    try {
      var opts = { timeZone: "Europe/Paris", hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false };
      if (withDate) { opts.day = "2-digit"; opts.month = "2-digit"; opts.year = "numeric"; }
      return new Intl.DateTimeFormat("fr-FR", opts).format(d);
    } catch (e) { return d.toISOString(); }
  }
  function parisShort(d) {
    try {
      return new Intl.DateTimeFormat("fr-FR", { timeZone: "Europe/Paris", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false }).format(d).replace(",", "");
    } catch (e) { return d.toISOString(); }
  }
  function lsGet(k) { try { return JSON.parse(localStorage.getItem(k) || "null"); } catch (e) { return null; } }
  function lsSet(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} }
  function lsDel(k) { try { localStorage.removeItem(k); } catch (e) {} }

  /* ---------------- Structure ---------------- */
  function field(id, label, attrs, hint) {
    return '<label class="v210-field" for="' + id + '"><span class="v210-lbl">' + label + '</span>' +
      '<input id="' + id + '" class="v210-input" ' + attrs + ' inputmode="decimal" autocomplete="off" />' +
      (hint ? '<span class="v210-hint">' + hint + '</span>' : '') + '</label>';
  }

  function buildMarkup() {
    var assetOpts = ASSETS.map(function (a) { return '<option value="' + a + '">' + a + '</option>'; }).join("");
    return '' +
    '<section class="v210-ce" aria-labelledby="v210Title">' +
      '<header class="v210-head">' +
        '<div><h2 id="v210Title" class="v210-title">Contrôle Express <span class="v210-pill">v2.1</span></h2>' +
        '<p class="v210-sub">Vérifier le cadre de risque PRISM avant d\'agir · Comprendre avant d\'agir · 0 ordre · 0 signal</p></div>' +
        '<div class="v210-head-badges"><span class="v210-badge">Données publiques OKX</span><span class="v210-badge">100 % local</span></div>' +
      '</header>' +

      '<article class="v210-card" id="v210PricesCard">' +
        '<div class="v210-card-h"><h3>Cours OKX SWAP en direct</h3>' +
          '<div class="v210-row-actions"><span class="v210-stamp" id="v210Stamp">Chargement…</span>' +
          '<button type="button" class="v210-btn" id="v210Refresh">↻ Actualiser</button></div></div>' +
        '<div class="v210-prices" id="v210Prices"></div>' +
        '<div class="v210-offline hidden" id="v210Offline" role="status">Cours OKX publics indisponibles (hors ligne ou réseau bloqué). Saisissez un prix manuel de simulation ci-dessous.</div>' +
        '<div class="v210-manual"><label class="v210-check"><input type="checkbox" id="v210ManualOn" /> Prix manuel de simulation</label>' +
          '<select id="v210ManualAsset" class="v210-input v210-mini" aria-label="Actif du prix manuel">' + assetOpts + '</select>' +
          '<input id="v210ManualPx" class="v210-input v210-mini" inputmode="decimal" placeholder="Prix manuel" aria-label="Prix manuel de simulation" />' +
          '<button type="button" class="v210-btn v210-btn-ghost" id="v210ManualClear">Effacer</button></div>' +
      '</article>' +

      '<div class="v210-grid2">' +
      '<article class="v210-card" id="v210CalcCard">' +
        '<div class="v210-card-h"><h3>Calculateur Contrôle Express PRISM</h3><span class="v210-badge">Cas simulé pédagogique</span></div>' +
        '<div class="v210-seg" role="radiogroup" aria-label="Mode de marché">' +
          '<button type="button" class="v210-seg-btn active" data-market="swap" role="radio" aria-checked="true">Contrats OKX SWAP</button>' +
          '<button type="button" class="v210-seg-btn" data-market="spot" role="radio" aria-checked="false">Spot</button></div>' +
        '<form id="v210Form" class="v210-form" novalidate autocomplete="off">' +
          '<label class="v210-field" for="v210Asset"><span class="v210-lbl">Actif</span><select id="v210Asset" class="v210-input">' + assetOpts + '</select><span class="v210-hint" id="v210SpecHint"></span></label>' +
          '<div class="v210-field"><span class="v210-lbl">Sens</span><div class="v210-seg v210-seg-side" role="radiogroup" aria-label="Sens">' +
            '<button type="button" class="v210-seg-btn active" data-side="LONG" role="radio" aria-checked="true">LONG</button>' +
            '<button type="button" class="v210-seg-btn" data-side="SHORT" role="radio" aria-checked="false">SHORT</button></div></div>' +
          field("v210Capital", "Capital de référence (€)", 'type="text" value="100"') +
          field("v210Entry", "Prix d'entrée", 'type="text" placeholder="ex. 90 000"') +
          field("v210Current", "Cours actuel", 'type="text" placeholder="cours OKX en direct"') +
          field("v210Stop", "Prix du stop", 'type="text"') +
          field("v210Qty", "Taille", 'type="text"', "") +
          field("v210Coverage", "Couverture du stop (%)", 'type="text" value="100"') +
          field("v210Target", "Objectif (facultatif)", 'type="text"', "Ratio gain/risque éducatif") +
          field("v210Slip", "Glissement (%)", 'type="text" value="0.10"', "Frais aller-retour : 0,12 %") +
          field("v210Existing", "Risque déjà engagé, autres positions (€)", 'type="text" value="0"') +
          field("v210Fx", "Taux € par $", 'type="text" value="0.92"') +
          '<label class="v210-check v210-span2"><input type="checkbox" id="v210Unbounded" /> Une autre position ouverte est sans stop (cumul non borné)</label>' +
        '</form>' +
        '<div class="v210-actions"><button type="button" class="v210-btn v210-btn-primary" id="v210Compute">Vérifier le cadre</button>' +
          '<button type="button" class="v210-btn v210-btn-ghost" id="v210UseLive">Reprendre le cours en direct</button>' +
          '<button type="button" class="v210-btn v210-btn-ghost" id="v210ResetForm">Réinitialiser</button></div>' +
      '</article>' +

      '<article class="v210-card" id="v210ResultCard" aria-live="polite">' +
        '<div class="v210-card-h"><h3>Verdict</h3></div>' +
        '<div id="v210Result"><p class="v210-muted">Renseignez l\'entrée, le stop et la taille, puis touchez « Vérifier le cadre ».</p></div>' +
        '<div class="v210-limits"><strong>Cadre PRISM :</strong> risque net ≤ 1 % par position (frais A/R 0,12 % + glissement inclus) · risque cumulé ≤ 3 % · levier effectif ≤ 1× · stop présent, du bon côté et couvrant 100 %.</div>' +
      '</article>' +
      '</div>' +

      '<article class="v210-card" id="v210AlertsCard">' +
        '<div class="v210-card-h"><h3>Alertes de proximité</h3>' +
          '<button type="button" class="v210-btn v210-btn-ghost" id="v210AlertsReset">Réinitialiser les seuils</button></div>' +
        '<p class="v210-muted">Constat objectif de distance entre le cours et un seuil observé · sans signal ni conseil. Seuils ajustables au doigt, sauvegardés sur cet appareil.</p>' +
        '<div id="v210Alerts" class="v210-alerts"></div>' +
      '</article>' +

      '<article class="v210-card" id="v210EventsCard">' +
        '<div class="v210-card-h"><h3>Annonces économiques · 24 h</h3><span class="v210-stamp" id="v210EventsStamp"></span></div>' +
        '<div class="v210-warn">⚠ Autour de ces horaires (heure de Paris), la volatilité et les écarts de prix peuvent augmenter fortement ; les stops peuvent être exécutés avec glissement.</div>' +
        '<div id="v210Events"></div>' +
        '<p class="v210-muted v210-cal-note" id="v210EventsNote"></p>' +
      '</article>' +

      '<footer class="v210-legal" id="v210Legal">' +
        '<div><strong>Comprendre avant d\'agir · 0 VIP • 0 lien affilié • 0 signal</strong></div>' +
        MENTIONS.map(function (m) { return '<div>' + esc(m) + '</div>'; }).join("") +
      '</footer>' +
    '</section>';
  }

  /* ---------------- Cours ---------------- */
  var manual = { on: false, asset: "BTC", px: null };

  function effectivePrice(asset) {
    if (manual.on && manual.asset === asset && manual.px !== null && manual.px > 0) return { px: manual.px, src: "manuel" };
    var t = prices[asset + "-USDT-SWAP"];
    return t ? { px: t.last, src: "okx" } : { px: null, src: "none" };
  }

  function renderPrices() {
    var box = $("v210Prices");
    if (!box) return;
    box.innerHTML = ASSETS.map(function (a) {
      var e = effectivePrice(a);
      var t = prices[a + "-USDT-SWAP"];
      var chg = "";
      if (t && t.open > 0) {
        var c = (t.last - t.open) / t.open * 100;
        chg = '<span class="v210-chg ' + (c >= 0 ? "up" : "down") + '">' + (c >= 0 ? "+" : "") + fmtNum(c, 2) + ' % / 24 h</span>';
      }
      return '<button type="button" class="v210-price" data-asset="' + a + '" aria-label="Utiliser le cours ' + a + '">' +
        '<span class="v210-price-sym">' + a + '<small>-USDT-SWAP</small></span>' +
        '<span class="v210-price-val">' + (e.px !== null ? fmtNum(e.px) : "—") + (e.src === "manuel" ? ' <em class="v210-man">manuel</em>' : '') + '</span>' + chg + '</button>';
    }).join("");
    var st = $("v210Stamp");
    if (pricesState === "live" && pricesAt) st.textContent = "Relevé " + parisTime(pricesAt, true) + " (heure de Paris)";
    else if (pricesState === "offline") st.textContent = "Hors ligne" + (pricesAt ? " · dernier relevé " + parisTime(pricesAt, true) : "");
    else st.textContent = "Chargement…";
    $("v210Offline").classList.toggle("hidden", pricesState !== "offline");
  }

  function fetchPrices() {
    pricesState = pricesAt ? pricesState : "loading";
    var ctrl = typeof AbortController !== "undefined" ? new AbortController() : null;
    var to = setTimeout(function () { if (ctrl) ctrl.abort(); }, 8000);
    return fetch(TICKERS_URL, ctrl ? { signal: ctrl.signal, cache: "no-store" } : { cache: "no-store" })
      .then(function (r) { if (!r.ok) throw new Error("HTTP " + r.status); return r.json(); })
      .then(function (j) {
        if (!j || j.code !== "0" || !Array.isArray(j.data)) throw new Error("réponse OKX invalide");
        var next = {};
        j.data.forEach(function (t) {
          var id = String(t.instId || "");
          if (ASSETS.some(function (a) { return id === a + "-USDT-SWAP"; })) {
            var last = Number(t.last);
            if (isFinite(last) && last > 0) next[id] = { last: last, open: Number(t.open24h) || 0, ts: Number(t.ts) || Date.now() };
          }
        });
        if (!Object.keys(next).length) throw new Error("aucun cours suivi");
        prices = next;
        pricesAt = new Date();
        pricesState = "live";
      })
      .catch(function () { pricesState = "offline"; })
      .then(function () {
        clearTimeout(to);
        renderPrices();
        renderAlerts();
        syncCurrentFromLive(false);
      });
  }

  function syncCurrentFromLive(force) {
    var cur = $("v210Current");
    if (!cur) return;
    if (!force && cur.dataset.touched === "1") return;
    var e = effectivePrice($("v210Asset").value);
    var before = cur.value;
    if (e.px !== null) { cur.value = String(e.px); cur.dataset.src = e.src; }
    else if (force) cur.value = "";
    if (cur.value !== before && typeof invalidateVerdict === "function") invalidateVerdict();
  }

  /* ---------------- Calculateur ---------------- */
  var market = "swap";
  var side = "LONG";

  function updateSpecHint() {
    var a = $("v210Asset").value;
    var spec = E.CONTRACT_SPECS[a + "-USDT-SWAP"];
    if (market === "swap") {
      $("v210SpecHint").textContent = "1 contrat = " + fmtNum(spec.ctVal, 4) + " " + a + " · multiplicateur " + spec.ctMult;
      document.querySelector('label[for="v210Qty"] .v210-lbl').textContent = "Taille (contrats)";
    } else {
      $("v210SpecHint").textContent = "Spot : taille en unités de " + a;
      document.querySelector('label[for="v210Qty"] .v210-lbl').textContent = "Taille (" + a + ")";
    }
  }

  function readForm() {
    return {
      asset: $("v210Asset").value,
      market: market,
      side: side,
      capitalEur: $("v210Capital").value,
      entryPrice: $("v210Entry").value,
      currentPrice: $("v210Current").value,
      stopPrice: $("v210Stop").value,
      qty: $("v210Qty").value,
      stopCoveragePct: $("v210Coverage").value,
      targetPrice: $("v210Target").value,
      slippagePct: $("v210Slip").value,
      eurPerUsd: $("v210Fx").value,
      existingCumulativeRiskEur: $("v210Existing").value,
      existingUnbounded: $("v210Unbounded").checked
    };
  }

  function verdictClass(r) {
    if (r.indeterminate) return "indet";
    return r.withinPrismFrame ? "ok" : "bad";
  }

  function kv(label, val) { return '<div class="v210-kv"><span>' + label + '</span><strong>' + val + '</strong></div>'; }

  function renderResult(r) {
    var box = $("v210Result");
    var html = '<div class="v210-verdict ' + verdictClass(r) + '" id="v210Verdict" data-status="' + esc(r.frameStatus) + '">' + esc(r.frameStatus) + '</div>';
    if (r.stopPartial) html += '<div class="v210-flag" id="v210PartialFlag">STOP PARTIEL (' + fmtNum(covDisplay(r.stopCoveragePct), 1) + ' % couvert)</div>';
    if (r.breaches && r.breaches.length) {
      html += '<ul class="v210-breaches" id="v210Breaches">' + r.breaches.map(function (b) { return '<li>' + esc(b) + '</li>'; }).join("") + '</ul>';
    }
    if (!r.indeterminate) {
      var unit = r.unitMode === "contracts"
        ? fmtNum(r.contracts, 6) + " contrat(s) × " + fmtNum(r.ctVal, 4) + " = " + fmtNum(r.underlyingQty, 8) + " " + r.asset
        : fmtNum(r.underlyingQty, 8) + " " + r.asset + " (Spot)";
      html += '<div class="v210-kvs">' +
        kv("Sens vérifié", esc(r.sideChecked || "—")) +
        kv("Taille réelle", unit) +
        kv("Notionnel", r.notionalUsd === null ? "—" : fmtNum(r.notionalUsd, 2) + " $ · " + fmtNum(r.notionalEur, 2) + " €") +
        kv("Levier effectif", r.effectiveLeverage === null ? "—" : fmtNum(r.effectiveLeverage, 3) + "×") +
        kv("Distance du stop", fmtPct(r.stopDistancePct, 3)) +
        kv("Risque brut", r.grossRiskUsd === null ? "—" : fmtNum(r.grossRiskUsd, 4) + " $") +
        kv("Frais A/R (" + fmtNum(r.feesRtPct, 2) + " %)", r.feesUsd === null ? "—" : fmtNum(r.feesUsd, 4) + " $") +
        kv("Glissement (" + fmtNum(r.slippagePct, 2) + " %)", r.slippageUsd === null ? "—" : fmtNum(r.slippageUsd, 4) + " $") +
        kv("Risque net", r.netRiskEur === null ? "—" : fmtNum(r.netRiskEur, 4) + " € · " + fmtPct(r.riskPctCapital, 3) + " du capital") +
        kv("Plafond 1 %", fmtNum(r.maxRiskEur1Pct, 2) + " €") +
        kv("Risque cumulé", r.cumulativeRiskEur === null ? "non borné" : fmtNum(r.cumulativeRiskEur, 4) + " € · " + fmtPct(r.cumulativeRiskPct, 3)) +
        kv("Plafond cumulé 3 %", fmtNum(r.maxCumulEur3Pct, 2) + " €") +
        kv("Couverture du stop", r.stopCoveragePct === null ? "—" : fmtPct(r.stopPartial ? covDisplay(r.stopCoveragePct) : r.stopCoveragePct, 1)) +
        (r.refLevelPrice !== null ? kv("Ratio gain/risque net (éducatif)", r.asymmetryRatio === null ? "—" : fmtNum(r.asymmetryRatio, 2) + " R") : "") +
      '</div>';
      if (r.currentPrice === null) html += '<p class="v210-muted">Cours actuel non renseigné : le sens du stop n\'est vérifié que par rapport à l\'entrée.</p>';
      if (r.targetSideWarning) html += '<p class="v210-muted">' + esc(r.targetSideWarning) + '</p>';
    }
    html += '<p class="v210-muted v210-note">Cas simulé pédagogique · constat objectif, sans signal ni conseil.</p>';
    box.innerHTML = html;
  }

  // O1 audit v2.1 : toute modification d'un champ du calculateur invalide immédiatement l'ancien verdict.
  var verdictShown = false;
  var STALE_MSG = "Modifié — cliquez sur Vérifier le cadre";
  function invalidateVerdict() {
    var box = $("v210Result");
    if (!box || !verdictShown) return;
    verdictShown = false;
    box.innerHTML = '<div class="v210-verdict stale" id="v210Verdict" data-status="' + esc(STALE_MSG) + '">' + esc(STALE_MSG) + '</div>' +
      '<p class="v210-muted v210-note">Les valeurs ont changé depuis la dernière vérification : l\'ancien verdict n\'est plus valable.</p>';
  }

  function compute(save) {
    var r = E.evaluateForm(readForm());
    renderResult(r);
    verdictShown = true;
    if (save !== false) lsSet(LS_FORM, Object.assign(readForm(), { currentTouched: $("v210Current").dataset.touched === "1" }));
    return r;
  }

  /* ---------------- Alertes ---------------- */
  function sanitizeAlerts(list) {
    if (!Array.isArray(list)) return null;
    var out = [];
    defaultAlerts.forEach(function (d) {
      var s = list.filter(function (x) { return x && x.id === d.id; })[0];
      var a = Object.assign({}, d);
      if (s) {
        var lv = Number(s.level), w = Number(s.warnPct), c = Number(s.criticalPct);
        if (isFinite(lv) && lv > 0) a.level = lv;
        if (isFinite(w) && w > 0) a.warnPct = w;
        if (isFinite(c) && c > 0) a.criticalPct = c;
      }
      out.push(a);
    });
    return out;
  }

  function priceMap() {
    var m = {};
    ASSETS.forEach(function (a) { var e = effectivePrice(a); if (e.px !== null) m[a + "-USDT-SWAP"] = e.px; });
    return m;
  }

  function renderAlerts() {
    var box = $("v210Alerts");
    if (!box || !alerts.length) return;
    var res = E.computeProximityAlerts(alerts, priceMap());
    var order = {};
    alerts.forEach(function (a, i) { order[a.id] = i; });
    res.sort(function (a, b) { return order[a.id] - order[b.id]; });
    var editing = document.activeElement && box.contains(document.activeElement);
    if (editing) {
      res.forEach(function (r) {
        var row = box.querySelector('[data-alert="' + r.id + '"]');
        if (!row) return;
        var st = row.querySelector(".v210-alert-state");
        if (st) st.outerHTML = alertState(r);
      });
      return;
    }
    box.innerHTML = res.map(function (r) {
      var a = alerts.filter(function (x) { return x.id === r.id; })[0];
      var sym = r.instId.split("-")[0];
      return '<div class="v210-alert" data-alert="' + esc(r.id) + '">' +
        '<div class="v210-alert-top"><strong>' + esc(sym) + '</strong><span class="v210-alert-label">' + esc(r.label) + '</span>' + alertState(r) + '</div>' +
        '<div class="v210-alert-ctl">' +
          stepper(r.id, "level", "Seuil", a.level, stepFor(a.level)) +
          stepper(r.id, "warnPct", "Proche ≤ %", a.warnPct, 0.1) +
          stepper(r.id, "criticalPct", "Critique ≤ %", a.criticalPct, 0.1) +
        '</div></div>';
    }).join("");
  }
  function alertState(r) {
    var cls = r.severity === "CRITIQUE" ? "crit" : r.severity === "PROCHE" ? "warn" : r.severity === "NORMAL" ? "ok" : "na";
    var d = r.distancePct === null ? "cours indisponible" : (r.distancePct >= 0 ? "+" : "") + fmtNum(r.distancePct, 2) + " % · cours " + fmtNum(r.currentPrice) + " · " + r.position.toLowerCase();
    return '<span class="v210-alert-state ' + cls + '"><b>' + esc(r.severityLabel) + '</b> <small>' + esc(d) + '</small></span>';
  }
  function stepFor(level) {
    var a = Math.abs(level);
    return a >= 1000 ? 50 : a >= 100 ? 5 : a >= 1 ? 0.5 : 0.001;
  }
  function stepper(id, key, label, val, step) {
    return '<div class="v210-stepper"><span class="v210-lbl">' + label + '</span><div class="v210-step-row">' +
      '<button type="button" class="v210-step" data-id="' + esc(id) + '" data-key="' + key + '" data-dir="-1" data-step="' + step + '" aria-label="Diminuer ' + label + '">−</button>' +
      '<input class="v210-input v210-step-in" inputmode="decimal" data-id="' + esc(id) + '" data-key="' + key + '" value="' + esc(val) + '" aria-label="' + label + '" />' +
      '<button type="button" class="v210-step" data-id="' + esc(id) + '" data-key="' + key + '" data-dir="1" data-step="' + step + '" aria-label="Augmenter ' + label + '">+</button>' +
      '</div></div>';
  }
  function setAlertValue(id, key, value) {
    var a = alerts.filter(function (x) { return x.id === id; })[0];
    if (!a) return;
    var v = Number(String(value).replace(",", ".").replace(/\s/g, ""));
    if (!isFinite(v) || v <= 0) return;
    a[key] = Math.round(v * 1e6) / 1e6;
    lsSet(LS_ALERTS, alerts);
  }

  /* ---------------- Annonces ---------------- */
  function renderEvents() {
    var box = $("v210Events");
    if (!box) return;
    var now = new Date();
    var h24 = new Date(now.getTime() + 24 * 3600e3);
    var past = new Date(now.getTime() - 2 * 3600e3);
    var h72 = new Date(now.getTime() + 72 * 3600e3);
    var in24 = [], next = [];
    events.forEach(function (ev) {
      var d = new Date(ev.datetimeParis);
      if (isNaN(d.getTime())) return;
      var item = Object.assign({ d: d }, ev);
      if (d >= past && d <= h24) in24.push(item);
      else if (d > h24 && d <= h72) next.push(item);
    });
    in24.sort(function (a, b) { return a.d - b.d; });
    next.sort(function (a, b) { return a.d - b.d; });
    $("v210EventsStamp").textContent = "Au " + parisTime(now, true) + " (heure de Paris)";
    function li(ev) {
      var done = ev.d < now;
      var imp = String(ev.impact || "Moyen");
      return '<li class="v210-event' + (done ? " past" : "") + '"><span class="v210-ev-time">' + esc(parisShort(ev.d)) + '</span>' +
        '<span class="v210-ev-reg">' + esc(ev.region) + '</span>' +
        '<span class="v210-ev-title">' + esc(ev.title) + (done ? ' <small>(passé)</small>' : '') + '<small class="v210-ev-note">' + esc(ev.note) + '</small></span>' +
        '<span class="v210-ev-imp ' + (imp === "Élevé" ? "high" : "mid") + '">' + esc(imp) + '</span></li>';
    }
    var html = in24.length ? '<ul class="v210-events">' + in24.map(li).join("") + '</ul>'
      : '<p class="v210-muted">Aucune annonce répertoriée dans les prochaines 24 h.</p>';
    if (next.length) html += '<details class="v210-next"><summary>Prochains repères (24 à 72 h)</summary><ul class="v210-events">' + next.map(li).join("") + '</ul></details>';
    box.innerHTML = html;
    var note = $("v210EventsNote");
    if (note) {
      var parts = [];
      if (eventsMeta.calendarStatus) parts.push("Calendrier " + eventsMeta.calendarStatus + ".");
      if (eventsMeta.source) parts.push("Source : " + eventsMeta.source);
      note.textContent = parts.join(" ");
    }
  }

  /* ---------------- Init ---------------- */
  function restoreForm() {
    var s = lsGet(LS_FORM);
    if (!s) return;
    var map = { capitalEur: "v210Capital", entryPrice: "v210Entry", stopPrice: "v210Stop", qty: "v210Qty", stopCoveragePct: "v210Coverage",
      targetPrice: "v210Target", slippagePct: "v210Slip", eurPerUsd: "v210Fx", existingCumulativeRiskEur: "v210Existing" };
    Object.keys(map).forEach(function (k) { if (typeof s[k] === "string") $(map[k]).value = s[k]; });
    if (ASSETS.indexOf(s.asset) >= 0) $("v210Asset").value = s.asset;
    if (s.market === "spot" || s.market === "swap") market = s.market;
    if (s.side === "SHORT" || s.side === "LONG") side = s.side;
    $("v210Unbounded").checked = Boolean(s.existingUnbounded);
    if (s.currentTouched && typeof s.currentPrice === "string") { $("v210Current").value = s.currentPrice; $("v210Current").dataset.touched = "1"; }
    syncSegs();
  }
  function syncSegs() {
    document.querySelectorAll("#tab-controle-express [data-market]").forEach(function (b) {
      var on = b.dataset.market === market; b.classList.toggle("active", on); b.setAttribute("aria-checked", String(on));
    });
    document.querySelectorAll("#tab-controle-express [data-side]").forEach(function (b) {
      var on = b.dataset.side === side; b.classList.toggle("active", on); b.setAttribute("aria-checked", String(on));
    });
  }

  function bind() {
    $("v210Refresh").addEventListener("click", function () { fetchPrices(); renderEvents(); });
    $("v210Prices").addEventListener("click", function (e) {
      var b = e.target.closest(".v210-price"); if (!b) return;
      if ($("v210Asset").value !== b.dataset.asset) invalidateVerdict();
      $("v210Asset").value = b.dataset.asset;
      $("v210Current").dataset.touched = "";
      updateSpecHint(); syncCurrentFromLive(true);
    });
    $("v210ManualOn").addEventListener("change", function (e) { manual.on = e.target.checked; manual.px = parseManual(); renderPrices(); renderAlerts(); syncCurrentFromLive(false); });
    $("v210ManualAsset").addEventListener("change", function (e) { manual.asset = e.target.value; renderPrices(); renderAlerts(); syncCurrentFromLive(false); });
    $("v210ManualPx").addEventListener("input", function () { manual.px = parseManual(); renderPrices(); renderAlerts(); syncCurrentFromLive(false); });
    $("v210ManualClear").addEventListener("click", function () { manual.on = false; manual.px = null; $("v210ManualOn").checked = false; $("v210ManualPx").value = ""; renderPrices(); renderAlerts(); syncCurrentFromLive(false); });

    document.querySelectorAll("#tab-controle-express [data-market]").forEach(function (b) {
      b.addEventListener("click", function () { if (market !== b.dataset.market) invalidateVerdict(); market = b.dataset.market; syncSegs(); updateSpecHint(); });
    });
    document.querySelectorAll("#tab-controle-express [data-side]").forEach(function (b) {
      b.addEventListener("click", function () { if (side !== b.dataset.side) invalidateVerdict(); side = b.dataset.side; syncSegs(); });
    });
    $("v210Asset").addEventListener("change", function () { invalidateVerdict(); $("v210Current").dataset.touched = ""; updateSpecHint(); syncCurrentFromLive(true); });
    $("v210Current").addEventListener("input", function () { $("v210Current").dataset.touched = "1"; });
    var formEl = $("v210Form");
    formEl.addEventListener("input", function (e) { if (e.target && e.target.id !== "v210Compute") invalidateVerdict(); });
    formEl.addEventListener("change", function (e) { if (e.target && e.target.tagName === "SELECT") invalidateVerdict(); });
    $("v210Compute").addEventListener("click", function () { compute(); });
    $("v210Form").addEventListener("submit", function (e) { e.preventDefault(); compute(); });
    $("v210UseLive").addEventListener("click", function () { $("v210Current").dataset.touched = ""; syncCurrentFromLive(true); });
    $("v210ResetForm").addEventListener("click", function () {
      lsDel(LS_FORM);
      ["v210Entry", "v210Stop", "v210Qty", "v210Target"].forEach(function (id) { $(id).value = ""; });
      $("v210Capital").value = "100"; $("v210Coverage").value = "100"; $("v210Slip").value = "0.10"; $("v210Existing").value = "0"; $("v210Fx").value = "0.92";
      $("v210Unbounded").checked = false; market = "swap"; side = "LONG"; $("v210Asset").value = "BTC";
      $("v210Current").dataset.touched = ""; syncSegs(); updateSpecHint(); syncCurrentFromLive(true);
      $("v210Result").innerHTML = '<p class="v210-muted">Renseignez l\'entrée, le stop et la taille, puis touchez « Vérifier le cadre ».</p>';
      verdictShown = false;
    });

    var ab = $("v210Alerts");
    ab.addEventListener("click", function (e) {
      var b = e.target.closest(".v210-step"); if (!b) return;
      var a = alerts.filter(function (x) { return x.id === b.dataset.id; })[0]; if (!a) return;
      var key = b.dataset.key;
      var st = key === "level" ? stepFor(a.level) : 0.1;
      setAlertValue(a.id, key, Number(a[key]) + Number(b.dataset.dir) * st);
      var inp = ab.querySelector('.v210-step-in[data-id="' + a.id + '"][data-key="' + key + '"]');
      if (inp) inp.value = a[key];
      renderAlerts();
    });
    ab.addEventListener("change", function (e) {
      var inp = e.target.closest(".v210-step-in"); if (!inp) return;
      setAlertValue(inp.dataset.id, inp.dataset.key, inp.value);
      renderAlerts();
    });
    $("v210AlertsReset").addEventListener("click", function () {
      alerts = defaultAlerts.map(function (a) { return Object.assign({}, a); });
      lsDel(LS_ALERTS);
      renderAlerts();
    });

    document.querySelectorAll('.side-tab[data-tab="controle-express"]').forEach(function (b) {
      b.addEventListener("click", function () { renderEvents(); if (!refreshTimer) startAuto(); });
    });
  }
  function parseManual() {
    var v = Number(String($("v210ManualPx").value).replace(",", ".").replace(/\s/g, ""));
    return isFinite(v) && v > 0 ? v : null;
  }
  function startAuto() {
    refreshTimer = setInterval(function () {
      var pane = $("tab-controle-express");
      if (pane && pane.classList.contains("active") && !document.hidden) fetchPrices();
    }, 15000);
  }

  function syncOpenClass() {
    var pane = $("tab-controle-express");
    document.body.classList.toggle("v210-ce-open", Boolean(pane && pane.classList.contains("active")));
  }

  function init() {
    var pane = $("tab-controle-express");
    if (!pane) return;
    syncOpenClass();
    new MutationObserver(syncOpenClass).observe(pane, { attributes: true, attributeFilter: ["class"] });
    pane.innerHTML = buildMarkup();
    Promise.all([
      fetch("data/ce_alerts_default.json", { cache: "no-store" }).then(function (r) { return r.json(); }).catch(function () { return { alerts: [] }; }),
      fetch("data/ce_economic_events.json", { cache: "no-store" }).then(function (r) { return r.json(); }).catch(function () { return { events: [] }; })
    ]).then(function (arr) {
      defaultAlerts = (arr[0] && arr[0].alerts) || [];
      alerts = sanitizeAlerts(lsGet(LS_ALERTS)) || defaultAlerts.map(function (a) { return Object.assign({}, a); });
      events = (arr[1] && arr[1].events) || [];
      eventsMeta = { calendarStatus: String((arr[1] && arr[1].calendarStatus) || ""), source: String((arr[1] && arr[1].source) || "") };
      restoreForm();
      updateSpecHint();
      bind();
      renderPrices();
      renderAlerts();
      renderEvents();
      fetchPrices();
      startAuto();
      pane.dataset.ready = "1";
    });
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();
})();
