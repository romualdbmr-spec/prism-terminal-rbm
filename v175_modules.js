/**
 * PRISM Terminal v1.7.5 — 5 briques pédagogiques :
 * « Sous la bougie », « Crash-Test de la Nuit », « Check-list Anti-FOMO »,
 * « Compteur Caché de Frais & Bruit », carte « État observé du marché » (export PNG local).
 * 100 % descriptif, 0 signal, 0 conseil en investissement.
 */
(function () {
  "use strict";

  const POS_KEY = "prism_v03_positions";
  const FOMO_KEY = "prism_v175_antifomo";
  const S = {
    candleOffset: 0,
    nightShock: -20,
    fees: { rt: 10, size: 1000, fee: 0.12, spread: 0.04, funding: 0.03, capital: 10000 },
    cardUrl: null,
    cardBytes: 0,
  };

  const core = () => window.PrismV170Core || null;

  function esc(s) {
    return String(s === undefined || s === null ? "" : s)
      .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
  }
  function privacy() {
    try { return localStorage.getItem("prism_v170_privacy_mode") === "1"; } catch (_) { return false; }
  }
  function num(v, d) {
    if (v === null || v === undefined || !Number.isFinite(Number(v))) return "—";
    return Number(v).toLocaleString("fr-FR", { minimumFractionDigits: d || 0, maximumFractionDigits: d === undefined ? 0 : d });
  }
  function eur(v, signed) {
    if (privacy()) return "•••• €";
    if (v === null || v === undefined || !Number.isFinite(v)) return "—";
    const s = num(Math.abs(v), Math.abs(v) < 100 && Math.abs(v) % 1 ? 2 : 0);
    if (signed) return (v > 0 ? "+" : v < 0 ? "−" : "") + s + " €";
    return (v < 0 ? "−" : "") + s + " €";
  }
  // R1 : le Crash-Test de la Nuit est libellé en USDC (cohérent avec le reste du terminal).
  function usdcSigned(v) {
    if (privacy()) return "•••• USDC";
    if (v === null || v === undefined || !Number.isFinite(v)) return "—";
    const s = num(Math.abs(v), Math.abs(v) < 100 && Math.abs(v) % 1 ? 2 : 0);
    return (v > 0 ? "+" : v < 0 ? "−" : "") + s + " USDC";
  }
  /** v1.7.6 : vert émeraude sur un résultat simulé strictement positif (constat descriptif, 0 signal). */
  function toneCls(v) {
    if (privacy()) return "";
    if (v === null || v === undefined || !Number.isFinite(Number(v))) return "";
    return Number(v) > 0 ? "v170-pos-val" : (Number(v) < 0 ? "v170-neg-val" : "");
  }
  function usdc(v) {
    if (privacy()) return "•••• USDC";
    if (v === null || v === undefined || !Number.isFinite(v)) return "—";
    return num(v, Math.abs(v) < 100 ? 2 : 0) + " USDC";
  }
  function pct(v, d) {
    if (v === null || v === undefined || !Number.isFinite(v)) return "—";
    return num(v, d === undefined ? 2 : d) + " %";
  }
  function readKeyMap(key) {
    try {
      const p = JSON.parse(localStorage.getItem(key) || "{}");
      return p && typeof p === "object" && !Array.isArray(p) ? p : {};
    } catch (_) { return {}; }
  }
  function readPositions() {
    const p = readKeyMap(POS_KEY);
    const out = {};
    for (const [k, v] of Object.entries(p)) { if (!(v && v.isDemo)) out[k] = v; }
    return out;
  }
  // B2 : l'exemple fictif chargé vit dans un espace séparé.
  function readDemoPositions() { return readKeyMap("prism_v175_lucas_demo_positions"); }

  // B3 : prix courants (live OKX ou repli signalé), identiques à ceux de l'onglet Analyses.
  function currentPrices() {
    const ui = window.PrismV170UI;
    if (ui && typeof ui.getPricesAndAtrForPositions === "function") {
      try { return ui.getPricesAndAtrForPositions().pricesByInst || {}; } catch (_) {}
    }
    const out = {};
    const c = core();
    if (c) {
      const snap = c.getFallbackMarketSnapshot();
      for (const a of c.WATCHLIST) { const m = snap.assets[a.instId]; if (m && Number.isFinite(m.price)) out[a.instId] = m.price; }
    }
    return out;
  }
  function readFomo() {
    try { return JSON.parse(localStorage.getItem(FOMO_KEY) || "{}") || {}; } catch (_) { return {}; }
  }

  // ---------------------------------------------------------------- SVG helpers
  function linePath(vals, x0, y0, w, h, vmin, vmax) {
    const span = vmax - vmin || 1;
    return vals.map((v, i) => {
      const x = x0 + (i / (vals.length - 1)) * w;
      const y = y0 + h - ((v - vmin) / span) * h;
      return (i ? "L" : "M") + x.toFixed(1) + " " + y.toFixed(1);
    }).join(" ");
  }

  function candleGlyph(ohlc, x, label) {
    // Bougie horaire : corps O→C, mèche H→L. Échelle commune 93–103.
    const top = 30, hgt = 118;
    const y = (v) => top + hgt - ((v - 93) / 10) * hgt;
    const bodyTop = Math.min(y(ohlc.open), y(ohlc.close));
    const bodyH = Math.max(3, Math.abs(y(ohlc.open) - y(ohlc.close)));
    return [
      '<g transform="translate(' + x + ',0)">',
      '<text x="26" y="18" text-anchor="middle" class="v175-svg-lbl">' + esc(label) + ' 1H</text>',
      '<line x1="26" y1="' + y(ohlc.high).toFixed(1) + '" x2="26" y2="' + y(ohlc.low).toFixed(1) + '" stroke="#94A3B8" stroke-width="2"/>',
      '<rect x="13" y="' + bodyTop.toFixed(1) + '" width="26" height="' + bodyH.toFixed(1) + '" rx="2" fill="#64748B" stroke="#CBD5E1"/>',
      '<text x="26" y="166" text-anchor="middle" class="v175-svg-sub">O ' + ohlc.open.toFixed(1).replace(".", ",") + ' · H ' + ohlc.high.toFixed(1).replace(".", ",") + '</text>',
      '<text x="26" y="180" text-anchor="middle" class="v175-svg-sub">L ' + ohlc.low.toFixed(1).replace(".", ",") + ' · C ' + ohlc.close.toFixed(1).replace(".", ",") + '</text>',
      '</g>',
    ].join("");
  }

  function storySvg(story, title) {
    const W = 540, H = 196;
    const px0 = 124, pw = 400, py0 = 28, ph = 84;
    const all = story.btcPath.concat(story.ethPath);
    const vmin = Math.min.apply(null, all) - 0.4, vmax = Math.max.apply(null, all) + 0.4;
    const pnlMin = Math.min(-260, Math.min.apply(null, story.pnlPath) - 10);
    const qy0 = 134, qh = 46;
    const limitY = qy0 + qh - ((-story.personalLimitEur - pnlMin) / (0 - pnlMin)) * qh;
    return [
      '<svg viewBox="0 0 ' + W + ' ' + H + '" class="v175-svg" role="img" aria-label="' + esc(title) + ' : bougies horaires BTC et ETH identiques, parcours internes">',
      candleGlyph(story.btcOhlc, 0, "BTC"),
      candleGlyph(story.ethOhlc, 56, "ETH"),
      '<line x1="114" y1="10" x2="114" y2="186" stroke="#334155"/>',
      '<text x="' + px0 + '" y="16" class="v175-svg-lbl">' + esc(title) + ' · parcours minute</text>',
      '<path d="' + linePath(story.btcPath, px0, py0, pw, ph, vmin, vmax) + '" fill="none" stroke="#F59E0B" stroke-width="2"/>',
      '<path d="' + linePath(story.ethPath, px0, py0, pw, ph, vmin, vmax) + '" fill="none" stroke="#38BDF8" stroke-width="2"/>',
      '<text x="' + (px0 + pw) + '" y="' + (py0 + ph + 13) + '" text-anchor="end" class="v175-svg-sub"><tspan fill="#F59E0B">BTC</tspan> · <tspan fill="#38BDF8">ETH</tspan> — creux BTC min ' + story.btcLowMinute + ', creux ETH min ' + story.ethLowMinute + '</text>',
      '<text x="' + px0 + '" y="' + (qy0 - 3) + '" class="v175-svg-sub">Résultat latent du portefeuille fictif (€)</text>',
      '<path d="' + linePath(story.pnlPath, px0, qy0, pw, qh, pnlMin, 0) + '" fill="none" stroke="#E2E8F0" stroke-width="1.8"/>',
      '<line x1="' + px0 + '" y1="' + limitY.toFixed(1) + '" x2="' + (px0 + pw) + '" y2="' + limitY.toFixed(1) + '" stroke="#94A3B8" stroke-dasharray="4 4"/>',
      '<text x="' + (px0 + pw) + '" y="' + (limitY - 3).toFixed(1) + '" text-anchor="end" class="v175-svg-sub">Limite personnelle ' + (privacy() ? "••••" : "180 €") + '</text>',
      '</svg>',
    ].join("");
  }

  // ---------------------------------------------------------------- 1. Sous la bougie
  function renderCandle() {
    const c = core();
    const d = c.SOUS_LA_BOUGIE_DEMO;
    const a = c.buildSousLaBougie(0);
    const b = c.buildSousLaBougie(16);
    const cur = c.buildSousLaBougie(S.candleOffset);
    const card = (st, name) => [
      '<div class="v175-story">',
      '<div class="v175-story-head"><strong>' + esc(name) + '</strong><span class="v170-badge neutral">Décalage des creux : ' + st.offsetMin + ' min</span></div>',
      storySvg(st, name),
      '<div class="v175-story-kpis">',
      '<span>Perte latente max : <strong>' + eur(st.maxLatentLossEur) + '</strong></span>',
      '<span>À la clôture : <strong>' + eur(st.closePnlEur) + '</strong></span>',
      '<span class="v170-badge neutral">' + esc(st.limitLabel) + '</span>',
      '</div></div>',
    ].join("");
    return [
      '<div class="v170-card v175-block" id="v175Candle">',
      '<div class="v170-card-head"><div><h2 class="v170-card-title">Sous la bougie — Une bougie, deux histoires</h2>',
      '<p class="v170-card-short">Deux bougies horaires identiques (même ouverture, haut, bas, clôture) peuvent cacher deux parcours internes très différents.</p></div>',
      '<span class="v170-badge neutral">' + esc(d.badge) + '</span></div>',
      '<div class="v175-demo-strip"><span>Portefeuille fictif : <strong>' + eur(d.capitalEur) + '</strong></span><span>BTC <strong>' + eur(d.btcEur) + '</strong></span><span>ETH <strong>' + eur(d.ethEur) + '</strong></span><span>Liquidités <strong>' + eur(d.cashEur) + '</strong></span><span>Limite personnelle <strong>' + eur(d.personalLimitEur) + '</strong></span></div>',
      '<div class="v175-scenarios">',
      '<button type="button" class="v170-btn sm' + (S.candleOffset === 0 ? " active" : "") + '" data-v175-scn="0">Scénario A · creux simultanés</button>',
      '<button type="button" class="v170-btn sm' + (S.candleOffset === 16 ? " active" : "") + '" data-v175-scn="16">Scénario B · creux décalés</button>',
      '</div>',
      '<label class="v175-slider-lbl" for="v175CandleSlider">Décalage temporel entre les creux BTC et ETH : <strong id="v175CandleOffset">' + cur.offsetMin + ' min</strong></label>',
      '<input type="range" id="v175CandleSlider" class="v170-slider" min="0" max="' + d.maxOffsetMin + '" step="1" value="' + cur.offsetMin + '">',
      '<div class="v175-live" id="v175CandleLive">Parcours choisi : perte latente max <strong>' + eur(cur.maxLatentLossEur) + '</strong> · ' + esc(cur.limitLabel) + ' (' + eur(cur.personalLimitEur) + ') · clôture ' + eur(cur.closePnlEur) + '</div>',
      '<div class="v170-grid-2 v175-stories">' + card(a, "Scénario A") + card(b, "Scénario B") + '</div>',
      '<div class="v170-banner info v175-lesson"><span><strong>' + esc(d.message) + '</strong> Scénario A : ' + eur(a.maxLatentLossEur) + ' (' + esc(a.limitLabel.toLowerCase()) + ') · Scénario B : ' + eur(b.maxLatentLossEur) + ' (' + esc(b.limitLabel.toLowerCase()) + '). Exemple pédagogique fictif, 0 signal.</span></div>',
      '</div>',
    ].join("");
  }

  function bindCandle(root) {
    root.querySelectorAll("[data-v175-scn]").forEach((b) => b.addEventListener("click", () => {
      S.candleOffset = Number(b.dataset.v175Scn) || 0;
      refreshAnalysesModules();
    }));
    const sl = root.querySelector("#v175CandleSlider");
    if (sl) sl.addEventListener("input", () => {
      S.candleOffset = Number(sl.value) || 0;
      const cur = core().buildSousLaBougie(S.candleOffset);
      const o = root.querySelector("#v175CandleOffset");
      if (o) o.textContent = cur.offsetMin + " min";
      const live = root.querySelector("#v175CandleLive");
      if (live) live.innerHTML = 'Parcours choisi : perte latente max <strong>' + eur(cur.maxLatentLossEur) + '</strong> · ' + esc(cur.limitLabel) + ' (' + eur(cur.personalLimitEur) + ') · clôture ' + eur(cur.closePnlEur);
      root.querySelectorAll("[data-v175-scn]").forEach((b) => b.classList.toggle("active", Number(b.dataset.v175Scn) === S.candleOffset));
    });
  }

  // ---------------------------------------------------------------- 2. Crash-Test de la Nuit
  function nightData() {
    const map = readPositions();
    const useDemo = Object.keys(map).length === 0;
    const demoStored = readDemoPositions();
    const src = useDemo ? (Object.keys(demoStored).length ? demoStored : core().getLucasDemoPositions()) : map;
    const pricesByInst = currentPrices();
    return { useDemo, pricesByInst, res: core().simulateNightCrashTest(src, S.nightShock, { pricesByInst }) };
  }

  function nightBody() {
    const { useDemo, res, pricesByInst } = nightData();
    const fromCurrent = res.items.length > 0 && res.items.every((it) => Number.isFinite(Number(pricesByInst[it.instId])) && Number(pricesByInst[it.instId]) > 0);
    const rows = res.items.map((it) => [
      '<div class="v170-pos-card v175-night-row">',
      '<span><strong>' + esc(it.instId.replace("-USDT-SWAP", "")) + '</strong> (' + esc(it.side) + ') · Prix simulé : ' + esc(num(it.shockedPrice, it.shockedPrice < 10 ? 3 : 2)) + ' $</span>',
      '<span>Distance au stop : <strong>' + (it.stopInvalid ? "stop invalide (mauvais côté)" : it.stopCrossed ? "stop franchi" : pct(it.distStopPct)) + '</strong></span>',
      '<span>Distance liquidation : <strong>' + (it.code === "interrupted" ? "seuil franchi" : pct(it.distLiqPct)) + '</strong></span>',
      '<span class="v170-badge neutral">' + esc(it.status) + '</span>',
      '<strong class="' + toneCls(it.pnl) + '">' + usdcSigned(it.pnl) + '</strong>',
      '</div>',
    ].join("")).join("");
    return [
      '<div class="v175-demo-strip"><span>Impact estimé total : <strong class="' + toneCls(res.totalPnl) + '">' + usdcSigned(res.totalPnl) + '</strong></span>',
      '<span>Choc : <strong>' + (res.shockPct > 0 ? "+" : res.shockPct < 0 ? "−" : "") + Math.abs(res.shockPct) + ' %</strong></span>',
      '<span>' + res.count + ' position(s) · ' + res.stoppedCount + ' stop touché · ' + res.interruptedCount + ' seuil de maintenance franchi</span>',
      useDemo ? '<span class="v170-badge neutral">Exemple fictif (Lucas) — aucune position enregistrée</span>' : '',
      '<span class="v170-badge neutral">' + (fromCurrent ? "Choc appliqué au prix courant de chaque actif" : "Prix courant indisponible pour au moins un actif : repli sur son prix d'entrée") + '</span>',
      '</div>',
      rows,
      '<p class="v170-card-short" style="margin-top:8px;">' + esc(res.stopHypothesis || core().NIGHT_STOP_HYPOTHESIS) + ' Montants en USDC.</p>',
      res.invalidStopCount ? '<div class="v170-banner warn"><span>' + res.invalidStopCount + ' position(s) : Stop invalide (mauvais côté) — le stop n\'est pas pris en compte dans la simulation.</span></div>' : '',
      res.interruptedCount ? '<div class="v170-banner warn"><span>' + res.interruptedCount + ' position(s) : seuil de maintenance franchi — le calcul est interrompu pour ces positions (perte plafonnée à la marge, aucune extrapolation).</span></div>' : '',
    ].join("");
  }

  function renderNight() {
    const presets = core().NIGHT_SHOCKS;
    return [
      '<div class="v170-card v175-block" id="v175Night">',
      '<div class="v170-card-head"><div><h2 class="v170-card-title">Crash-Test de la Nuit</h2>',
      '<p class="v170-card-short">Et si le marché bougeait fortement pendant que vous dormez ? Chocs symétriques de −35 % à +20 %, impact estimé, distance au stop et liquidation.</p></div>',
      '<span class="v170-badge neutral">Simulation locale</span></div>',
      '<div class="v170-banner warn"><span><strong>' + esc(core().STRESS_TEST_DISCLAIMER) + '</strong></span></div>',
      '<div class="v175-scenarios">' + presets.map((p) => '<button type="button" class="v170-btn sm' + (S.nightShock === p ? " active" : "") + '" data-v175-night="' + p + '">' + (p > 0 ? "+" : "−") + Math.abs(p) + ' %</button>').join("") + '</div>',
      '<input type="range" id="v175NightSlider" class="v170-slider" min="-35" max="20" step="1" value="' + S.nightShock + '" aria-label="Choc du Crash-Test de la Nuit en pourcentage">',
      '<div id="v175NightBody">' + nightBody() + '</div>',
      '</div>',
    ].join("");
  }

  function bindNight(root) {
    const upd = () => {
      const body = root.querySelector("#v175NightBody");
      if (body) body.innerHTML = nightBody();
      root.querySelectorAll("[data-v175-night]").forEach((b) => b.classList.toggle("active", Number(b.dataset.v175Night) === S.nightShock));
    };
    root.querySelectorAll("[data-v175-night]").forEach((b) => b.addEventListener("click", () => {
      S.nightShock = Number(b.dataset.v175Night) || 0;
      const sl = root.querySelector("#v175NightSlider");
      if (sl) sl.value = String(S.nightShock);
      upd();
    }));
    const sl = root.querySelector("#v175NightSlider");
    if (sl) sl.addEventListener("input", () => { S.nightShock = Number(sl.value) || 0; upd(); });
  }

  // ---------------------------------------------------------------- 4. Compteur de frais
  function feesBody() {
    const f = S.fees;
    const r = core().computeHiddenFeeCounter({
      roundTripsPerWeek: f.rt, avgSizeUsdc: f.size, feeRoundTripPct: f.fee,
      extraPct: (Number(f.spread) || 0) + (Number(f.funding) || 0), capitalUsdc: f.capital,
    });
    const line = (lbl, x) => '<div class="v170-pos-card v175-fee-row"><strong>' + lbl + '</strong><span>' + num(x.roundTrips, 0) + ' allers-retours</span><span>Frais : <strong>' + usdc(x.feesUsdc) + '</strong></span><span>Total avec estimation spread + funding : <strong>' + usdc(x.totalUsdc) + '</strong></span><span>' + (x.pctOfCapital !== null ? pct(x.pctOfCapital) + " du capital" : "—") + '</span></div>';
    return line("Sur 1 mois", r.month) + line("Sur 1 an", r.year);
  }

  function renderFees() {
    const f = S.fees;
    const inp = (id, lbl, val, step) => '<label class="v170-field">' + lbl + '<input type="number" min="0" step="' + step + '" id="' + id + '" value="' + esc(val) + '"></label>';
    return [
      '<div class="v170-card v175-block" id="v175Fees">',
      '<div class="v170-card-head"><div><h2 class="v170-card-title">Compteur Caché de Frais &amp; Bruit (1 an)</h2>',
      '<p class="v170-card-short">Visualisez le coût estimé d\'aller-retour cumulé selon votre fréquence, sur 1 mois et sur 1 an.</p></div>',
      '<span class="v170-badge neutral">Estimation</span></div>',
      '<div class="v175-fee-grid">',
      inp("v175FeeRt", "Allers-retours par semaine", f.rt, "1"),
      inp("v175FeeSize", "Taille moyenne (USDC)", f.size, "50"),
      inp("v175FeePct", "Coût estimé d'aller-retour — frais (%)", f.fee, "0.01"),
      inp("v175FeeCapital", "Capital de référence (USDC)", f.capital, "100"),
      inp("v175FeeSpread", "Spread + glissement estimés par A/R (%) — Estimation", f.spread, "0.01"),
      inp("v175FeeFunding", "Funding estimé par A/R (%) — Estimation", f.funding, "0.01"),
      '</div>',
      '<div id="v175FeesBody" style="margin-top:12px;">' + feesBody() + '</div>',
      '<p class="v170-card-short" style="margin:10px 0 0;">Montants estimés tant qu\'aucune exécution effective n\'est vérifiée. Rappel factuel : la fréquence multiplie les coûts (0 incitation au surtrading).</p>',
      '</div>',
    ].join("");
  }

  function bindFees(root) {
    const map = { v175FeeRt: "rt", v175FeeSize: "size", v175FeePct: "fee", v175FeeCapital: "capital", v175FeeSpread: "spread", v175FeeFunding: "funding" };
    Object.keys(map).forEach((id) => {
      const el = root.querySelector("#" + id);
      if (el) el.addEventListener("input", () => {
        S.fees[map[id]] = Number(el.value) || 0;
        const body = root.querySelector("#v175FeesBody");
        if (body) body.innerHTML = feesBody();
      });
    });
  }

  // ---------------------------------------------------------------- 3. Check-list Anti-FOMO
  function fomoSummaryHtml() {
    const s = core().summarizeAntiFomo(readFomo());
    return '<div class="v175-fomo-summary"><span class="v170-badge neutral">' + esc(s.summary) + '</span>' +
      (s.missing.length ? '<ul>' + s.missing.map((m) => '<li>' + esc(m) + '</li>').join("") + '</ul>' : '<span>Les 4 points factuels ont été vérifiés.</span>') + '</div>';
  }

  function renderFomo() {
    const checked = readFomo();
    return [
      '<div class="v170-card v175-block" id="v175Fomo">',
      '<div class="v170-card-head"><div><h2 class="v170-card-title">Check-list Anti-FOMO (30 secondes)</h2>',
      '<p class="v170-card-short">4 vérifications factuelles avant d\'agir : un simple récapitulatif calme, sans aucune indication d\'achat ou de vente.</p></div>',
      '<button type="button" class="v170-btn sm" id="v175FomoReset">Réinitialiser</button></div>',
      '<div class="v175-fomo-list">',
      core().ANTI_FOMO_ITEMS.map((it, i) => '<label class="v175-check"><input type="checkbox" data-v175-fomo="' + it.id + '"' + (checked[it.id] ? " checked" : "") + '><span><strong>' + (i + 1) + '.</strong> ' + esc(it.label) + '</span></label>').join(""),
      '</div>',
      '<div id="v175FomoSummary">' + fomoSummaryHtml() + '</div>',
      '</div>',
    ].join("");
  }

  function bindFomo(root) {
    root.querySelectorAll("[data-v175-fomo]").forEach((cb) => cb.addEventListener("change", () => {
      const c = readFomo();
      c[cb.dataset.v175Fomo] = cb.checked;
      try { localStorage.setItem(FOMO_KEY, JSON.stringify(c)); } catch (_) {}
      const s = root.querySelector("#v175FomoSummary");
      if (s) s.innerHTML = fomoSummaryHtml();
    }));
    const rst = root.querySelector("#v175FomoReset");
    if (rst) rst.addEventListener("click", () => {
      try { localStorage.removeItem(FOMO_KEY); } catch (_) {}
      root.querySelectorAll("[data-v175-fomo]").forEach((cb) => { cb.checked = false; });
      const s = root.querySelector("#v175FomoSummary");
      if (s) s.innerHTML = fomoSummaryHtml();
    });
  }

  // ---------------------------------------------------------------- 5. Carte « État observé du marché »
  function renderCardBlock() {
    return [
      '<div class="v170-card v175-block" id="v175Card">',
      '<div class="v170-card-head"><div><h2 class="v170-card-title">Carte « État observé du marché »</h2>',
      '<p class="v170-card-short">Génère localement une image PNG sobre et horodatée (Paris + UTC) des indicateurs descriptifs de l\'actif sélectionné.</p></div></div>',
      '<div class="v175-scenarios"><button type="button" class="v170-btn primary" id="v175CardBtn">🖼 Générer la carte PNG</button>',
      '<a class="v170-btn" id="v175CardDl" download="prism_etat_observe_du_marche.png" hidden>⬇ Télécharger le PNG</a></div>',
      '<div id="v175CardPreview" class="v175-card-preview"></div>',
      '</div>',
    ].join("");
  }

  function parisStamp() {
    const d = new Date();
    const p = new Intl.DateTimeFormat("fr-FR", { timeZone: "Europe/Paris", day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" }).format(d);
    const u = new Intl.DateTimeFormat("fr-FR", { timeZone: "UTC", hour: "2-digit", minute: "2-digit" }).format(d);
    return p + " (heure de Paris) · " + u + " UTC";
  }

  function gatherCardData() {
    const c = core();
    const active = document.querySelector("#v170-pane-overview [data-v170-asset].active");
    const instId = active ? active.dataset.v170Asset : "BTC-USDT-SWAP";
    const asset = c.WATCHLIST.find((a) => a.instId === instId) || c.WATCHLIST[0];
    const srcPill = document.querySelector("#v170Header .v170-source-pill");
    const srcTxt = srcPill ? (srcPill.getAttribute("data-crypto-source") || srcPill.textContent.trim()) : "—";
    const degraded = /dégradé/i.test(srcTxt);
    const stamp = (srcTxt.match(/\d{2}:\d{2}:\d{2}/) || ["—"])[0];
    // Lecture des valeurs affichées pour garantir la cohérence avec l'écran
    const pane = document.getElementById("v170-pane-overview");
    const cards = pane ? pane.querySelectorAll(".v170-grid-4 .v170-card") : [];
    const val = (i) => cards[i] ? (cards[i].querySelector(".v170-kpi-val") || {}).textContent || "—" : "—";
    const sub = (i) => cards[i] ? ((cards[i].querySelector(".v170-kpi-sub") || {}).textContent || "") : "";
    const kCard = pane ? pane.querySelector(".v170-grid-2 .v170-card") : null;
    const kVal = kCard ? ((kCard.querySelector(".v170-kpi-val") || {}).textContent || "—") : "—";
    const kLbl = kCard ? ((kCard.querySelector(".v170-badge") || {}).textContent || "") : "";
    const hm = pane ? pane.querySelectorAll(".v170-heatmap-table tbody tr") : [];
    let row = null;
    hm.forEach((tr) => { if (tr.dataset.v170HmRow === instId) row = tr; });
    const hmCells = row ? Array.from(row.querySelectorAll(".v170-hm-cell")).map((el, i) => ({ tf: ["15m", "1H", "4H", "1J"][i], state: (el.querySelector("span") || {}).textContent || "—", detail: (el.querySelector("small") || {}).textContent || "" })) : [];
    const counts = pane ? Array.from(pane.querySelectorAll(".v170-badge")).map((b) => b.textContent.trim()).filter((s) => /^(Compression|Neutre|Expansion) \(\d+\)$/.test(s)) : [];
    return {
      asset, degraded, stamp, srcTxt,
      pressure: val(0).replace(/\s+/g, " ").trim(),
      pressureLabel: cards[0] ? ((cards[0].querySelector(".v170-badge") || {}).textContent || "") : "",
      atr15: val(1).replace(/\s*15m\s*$/, "").trim(),
      atr4h: (sub(1).match(/ATR% 4H : ([^·]+)/) || [null, "—"])[1].trim(),
      relVol: val(2).trim(),
      regime: val(3).trim(),
      kaufman: kVal.trim(), kaufmanLabel: kLbl.trim(),
      hmCells, counts,
    };
  }

  function drawCard() {
    const d = gatherCardData();
    const cv = document.createElement("canvas");
    cv.width = 1200; cv.height = 850;
    const g = cv.getContext("2d");
    g.fillStyle = "#0B1220"; g.fillRect(0, 0, 1200, 850);
    g.strokeStyle = "#334155"; g.lineWidth = 2; g.strokeRect(24, 24, 1152, 802);
    g.fillStyle = "#F1F5F9"; g.font = "700 40px -apple-system, Segoe UI, Roboto, sans-serif";
    g.fillText(core().MARKET_CARD_TITLE, 60, 92);
    g.fillStyle = "#94A3B8"; g.font = "400 22px -apple-system, Segoe UI, Roboto, sans-serif";
    g.fillText(d.asset.name + " (" + d.asset.symbol + "-USDT-SWAP) · Source : données publiques OKX · " + (d.degraded ? "État dégradé (repli local)" : "Source : OKX · perpétuel USDT (SWAP) · temps réel"), 60, 132);
    g.fillText("Générée le " + parisStamp() + " · Dernière actualisation : " + d.stamp + " Paris", 60, 164);
    g.strokeStyle = "#1E293B"; g.beginPath(); g.moveTo(60, 188); g.lineTo(1140, 188); g.stroke();

    const box = (x, y, w, h, title, value, sub) => {
      g.fillStyle = "#111B2E"; g.fillRect(x, y, w, h);
      g.strokeStyle = "#334155"; g.strokeRect(x, y, w, h);
      g.fillStyle = "#94A3B8"; g.font = "600 19px -apple-system, Segoe UI, Roboto, sans-serif"; g.fillText(title, x + 18, y + 32);
      g.fillStyle = "#E2E8F0"; g.font = "700 40px -apple-system, Segoe UI, Roboto, sans-serif"; g.fillText(value, x + 18, y + 84);
      g.fillStyle = "#94A3B8"; g.font = "400 17px -apple-system, Segoe UI, Roboto, sans-serif"; g.fillText(sub || "", x + 18, y + 114);
    };
    box(60, 210, 350, 140, "Indice de volatilité et d’activité (/100)", d.pressure, (d.pressureLabel ? d.pressureLabel + " · " : "") + "constat descriptif");
    box(425, 210, 350, 140, "ATR% 15 min · 4H", d.atr15 + " · " + d.atr4h, "historique sur 14 barres");
    box(790, 210, 350, 140, "Ratio de Kaufman (0–100 %)", d.kaufman, d.kaufmanLabel);
    box(60, 366, 350, 110, "Volume relatif vs moyenne 20", d.relVol, "historique sur 20 barres");
    box(425, 366, 715, 110, "Régime de volatilité", d.regime, "Compression · Neutre · Expansion — descriptif uniquement");

    g.fillStyle = "#F1F5F9"; g.font = "700 22px -apple-system, Segoe UI, Roboto, sans-serif";
    g.fillText("Heatmap Multi-UT — " + d.asset.symbol, 60, 520);
    d.hmCells.forEach((c, i) => {
      const x = 60 + i * 200;
      g.fillStyle = "#111B2E"; g.fillRect(x, 536, 186, 70);
      g.strokeStyle = "#334155"; g.strokeRect(x, 536, 186, 70);
      g.fillStyle = "#94A3B8"; g.font = "600 16px -apple-system, Segoe UI, Roboto, sans-serif"; g.fillText(c.tf, x + 14, 558);
      g.fillStyle = "#E2E8F0"; g.font = "700 22px -apple-system, Segoe UI, Roboto, sans-serif"; g.fillText(c.state, x + 14, 588);
    });
    g.fillStyle = "#94A3B8"; g.font = "400 18px -apple-system, Segoe UI, Roboto, sans-serif";
    g.fillText("Ensemble des actifs suivis — " + d.counts.join(" · "), 60, 636);
    g.fillText("Fraîcheur des données : " + (d.degraded ? "état dégradé — API publique OKX indisponible" : "actualisées à " + d.stamp + " (heure de Paris)"), 60, 658);
    g.strokeStyle = "#1E293B"; g.beginPath(); g.moveTo(60, 666); g.lineTo(1140, 666); g.stroke();
    // B1 : les 4 mentions obligatoires, mot à mot, une par ligne.
    const notices = core().MARKET_CARD_NOTICES || core().MANDATORY_NOTICES;
    g.fillStyle = "#CBD5E1"; g.font = "600 19px -apple-system, Segoe UI, Roboto, sans-serif";
    notices.forEach((n, i) => { g.fillText("• " + n, 60, 700 + i * 30); });
    return cv;
  }

  function bindCard(root) {
    const btn = root.querySelector("#v175CardBtn");
    if (!btn) return;
    btn.addEventListener("click", () => {
      const cv = drawCard();
      const url = cv.toDataURL("image/png");
      S.cardUrl = url;
      S.cardBytes = Math.round((url.length - url.indexOf(",") - 1) * 0.75);
      const dl = root.querySelector("#v175CardDl");
      if (dl) { dl.href = url; dl.hidden = false; dl.download = "prism_etat_observe_du_marche_" + gatherCardData().asset.symbol + ".png"; }
      const prev = root.querySelector("#v175CardPreview");
      if (prev) prev.innerHTML = '<img src="' + url + '" alt="Carte État observé du marché — PRISM" id="v175CardImg">';
    });
  }

  // ---------------------------------------------------------------- Injection
  function inject(paneId, id, html, binder) {
    const pane = document.getElementById(paneId);
    if (!pane || document.getElementById(id)) return;
    const wrap = document.createElement("div");
    wrap.innerHTML = html;
    const node = wrap.firstElementChild;
    pane.appendChild(node);
    binder(node);
  }

  function refreshAnalysesModules() {
    ["v175Night", "v175Candle", "v175Fees", "v175Fomo"].forEach((id) => { const el = document.getElementById(id); if (el) el.remove(); });
    ensureModules();
  }

  function ensureModules() {
    if (!core() || !document.getElementById("v170Shell")) return;
    inject("v170-pane-guard", "v175Fomo", renderFomo(), bindFomo);
    inject("v170-pane-analyses", "v175Night", renderNight(), bindNight);
    inject("v170-pane-analyses", "v175Candle", renderCandle(), bindCandle);
    inject("v170-pane-guard", "v175Fees", renderFees(), bindFees);
    inject("v170-pane-overview", "v175Card", renderCardBlock(), bindCard);
    // Kaufman 2D sur les données de repli (snapshot) si non calculé
    const kb = document.querySelector("#v170-pane-overview .v170-grid-2 .v170-card .v170-badge");
    if (kb && /Marché haché|Mouvement régulier|Intermédiaire/.test(kb.textContent)) {
      // libellé 1D hérité : on le neutralise si la lecture 2D n'a pas été calculée
      kb.classList.remove("ok", "warn", "danger");
      kb.classList.add("neutral");
    }
  }

  let scheduled = false;
  function schedule() {
    if (scheduled) return;
    scheduled = true;
    requestAnimationFrame(() => { scheduled = false; ensureModules(); });
  }

  function boot() {
    ensureModules();
    const shell = document.getElementById("v170Shell");
    if (shell) new MutationObserver(schedule).observe(shell, { childList: true, subtree: true });
    else new MutationObserver(() => { if (document.getElementById("v170Shell")) { boot(); } }).observe(document.body, { childList: true });
    // Mode Vie privée : recalculer les modules pour masquer/afficher les montants
    document.addEventListener("click", (e) => {
      if (e.target && e.target.closest && e.target.closest("#v170PrivacyBtn")) setTimeout(refreshAnalysesModules, 0);
    });
  }

  window.PrismV175Modules = { ensureModules, drawCard, getCardBytes: () => S.cardBytes };

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", () => setTimeout(boot, 0));
  else setTimeout(boot, 0);
})();
