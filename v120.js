/* PRISM Terminal v1.2.0 — Modules interactifs pédagogiques (100 % local, zéro signal)
 * 1. Simulateur de risque interactif (curseurs + saisie directe, risque USDC, R:R, invalidation)
 * 2. Indice de Pression PRISM cliquable (score 0–100 + 4 piliers dépliables avec sparkline 7 j)
 * 3. Superposition multi-actifs (Base 100 : BTC, ETH, Nasdaq, DXY, Taux réels US 10A FRED DFII10)
 * 4. Calques Chartisme & SMC activables à la carte (Liquidité/Sweep, FVG, BOS/CHoCH, Invalidation)
 * 5. Bulles pédagogiques « Comprendre en 1 clic » (Ce que ça mesure + Ce qui l'invalide)
 */
(() => {
  "use strict";

  const VERSION = "1.4.0";
  const OKX_REST = "https://www.okx.com/api/v5";

  const $ = (id) => document.getElementById(id);
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
  const fmtFr = (v, dec = 2) => {
    if (v === null || v === undefined || !Number.isFinite(Number(v))) return "—";
    return Number(v).toLocaleString("fr-FR", {
      minimumFractionDigits: dec,
      maximumFractionDigits: dec
    });
  };
  const fmtPxSmart = (px) => {
    const n = Number(px);
    if (!Number.isFinite(n) || n <= 0) return "—";
    if (n >= 1000) return fmtFr(n, 1) + " $";
    if (n >= 10) return fmtFr(n, 2) + " $";
    if (n >= 1) return fmtFr(n, 3) + " $";
    return fmtFr(n, 4) + " $";
  };
  const escHtml = (s) => String(s == null ? "" : s)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");

  function getBridge() {
    return window.__PRISM_V120_BRIDGE__ || null;
  }

  const v120State = {
    macroSnapshot: null,
    smc: {
      liq: false,
      fvg: false,
      bos: false,
      inv: false,
      priceLines: [],
      lastInvalidation: null,
      lastSummary: "Lecture pédagogique · Activer un calque SMC"
    },
    pressureOpenPillar: null,
    multiAssetCorr: {
      title: "Corrélation de Pearson sur rendements",
      measures: "Mesure entre −1 et +1 le degré de co-mouvement quotidien des rendements de deux actifs sur la fenêtre affichée. Au-delà de |r| ≥ 0,75, deux positions dans le même sens cumulent presque le même risque.",
      invalidates: "Une corrélation passée n'est pas figée : en période de choc spécifique à un actif ou de stress de liquidité, les corrélations peuvent converger vers +1 ou se rompre brusquement."
    },
    multiAsset: {
      active: { btc: true, eth: true, nasdaq: true, dxy: false, dfii10: false },
      horizon: 14,
      okxDaily: { btc: [], eth: [] },
      loading: false,
      hoverIdx: null
    },
    riskSeededInst: null
  };

  // -------------------------------------------------------------------------
  // MODULE 5 : BULLES PÉDAGOGIQUES « COMPRENDRE EN 1 CLIC »
  // -------------------------------------------------------------------------
  const HELP_CATALOG = {
    pressure: {
      title: "Indice de Pression PRISM (0–100)",
      measures: "Synthèse pédagogique de 4 piliers publics (Structure/Tendance, Momentum/Volatilité, Levier/Flux OKX publics, Macro/Taux réels) pour situer le niveau de tension du contexte, sans donner de signal.",
      invalidates: "Un changement brusque de régime (annonce macro majeure, cassure de structure Daily ou pic soudain de volatilité/funding) rend obsolète le score précédent."
    },
    riskSim: {
      title: "Simulateur de risque interactif",
      measures: "Estime avant toute réflexion la perte maximale théorique au stop en USDC (marge × levier × |entrée − stop| / entrée), le ratio Gain/Risque et l'écart au seuil d'invalidation.",
      invalidates: "Un gap de marché, un glissement (slippage) élevé, les frais/funding ou un stop non garanti peuvent entraîner une perte supérieure à la simulation."
    },
    multiAsset: {
      title: "Superposition multi-actifs (Base 100)",
      measures: "Compare sur une même échelle (Base 100 au début de la fenêtre) l'évolution relative de BTC, ETH, Nasdaq, DXY et des taux réels US 10 ans (FRED DFII10) pour observer les couplages ou découplages.",
      invalidates: "Les horaires de cotation diffèrent (crypto 24/7 vs marchés traditionnels ouvrés) et une corrélation passée peut se rompre brutalement lors d'un choc spécifique."
    },
    smcLayers: {
      title: "Calques Chartisme & SMC (lecture pédagogique)",
      measures: "Repère de façon déterministe sur les bougies chargées les zones de liquidité/sweeps, déséquilibres FVG, cassures de structure (BOS/CHoCH) et un seuil d'invalidation de lecture.",
      invalidates: "Une clôture franche au-delà du seuil d'invalidation ou un changement d'unité de temps modifie immédiatement la lecture structurelle ; ces calques ne sont jamais des signaux."
    },
    radar: {
      title: "Radar conditions PRISM",
      measures: "Compte objectivement combien de filtres de contexte (MTF, volatilité ATR, Retournement, Funding, Session) sont alignés dans un sens ou dans l'autre.",
      invalidates: "Un score élevé ne garantit aucun mouvement futur : un événement macro ou une perte de liquidité peut retourner l'ensemble des critères en quelques bougies."
    },
    n55: {
      title: "ÉTAT N55 · 4H (v1.4d)",
      measures: "Suit le canal de Donchian 55/27 sur bougies 4H fermées filtré par le rang centile ATR 14 (≤ 50 %) afin d'identifier les phases de compression ou d'expansion.",
      invalidates: "Un rang ATR supérieur à 50 % (volatilité déjà étendue) ou une réintégration immédiate dans le canal invalide la lecture de cassure."
    },
    mtf: {
      title: "Retournement MTF (v3 · 5 UT)",
      measures: "Observe l'alignement des EMA 20/50/200, du RSI 14, du MACD et des pivots 3/3 sur 5 unités de temps clôturées (15m à 1W).",
      invalidates: "Une divergence entre unités courtes (15m/1H) et longues (4H/1D) ou le franchissement du seuil d'invalidation affiché annule la lecture."
    },
    funding: {
      title: "Funding Rate (v2 · 8 h)",
      measures: "Taux périodique échangé entre acheteurs et vendeurs sur les contrats perpétuels OKX publics ; mesure le déséquilibre de levier du marché.",
      invalidates: "Un funding neutre n'exclut pas un mouvement violent issu du marché spot, et un funding extrême peut persister longtemps en tendance forte."
    },
    freqHist: {
      title: "Fréquence historique constatée",
      measures: "Recense de manière neutre la proportion de situations passées comparables sur les bougies fermées OKX à horizon 3 ou 5 bougies (hors frais/glissement).",
      invalidates: "Un échantillon trop faible (N < 30) ou un changement de régime de marché rend toute fréquence passée non extrapolable."
    },
    sessions: {
      title: "Filtre horaire · Sessions (v4.3)",
      measures: "Situe l'heure actuelle de Paris par rapport aux fenêtres de liquidité mondiale (Asie, Europe, Ouverture US, Après-midi US, Nuit).",
      invalidates: "Les jours fériés américains/européens ou les annonces hors horaires habituels modifient fortement la liquidité réelle d'une session."
    },
    rsi: {
      title: "RSI (14) Couleurs · v4.3",
      measures: "Oscillateur de momentum borné entre 0 et 100 sur 14 périodes ; met en orange les zones extrêmes (≥ 70 ou ≤ 30) et repère les divergences.",
      invalidates: "En tendance forte, un RSI peut rester longtemps en zone extrême sans retournement ; une divergence non confirmée par le prix reste invalide."
    }
  };

  let activePopover = null;
  let activePopoverTrigger = null;
  let activePopoverPinned = false;
  let hoverCloseTimer = null;

  function ensurePopoverEl() {
    if (activePopover) return activePopover;
    const el = document.createElement("div");
    el.id = "prismHelpPopover";
    el.className = "prism-help-popover hidden";
    el.setAttribute("role", "tooltip");
    el.innerHTML = [
      '<div class="php-head">',
      '  <strong class="php-title"></strong>',
      '  <button type="button" class="php-close" aria-label="Fermer l\'aide">✕</button>',
      '</div>',
      '<div class="php-section">',
      '  <span class="php-label">Ce que ça mesure</span>',
      '  <p class="php-measures"></p>',
      '</div>',
      '<div class="php-section">',
      '  <span class="php-label php-label-inv">Ce qui l\'invalide</span>',
      '  <p class="php-invalidates"></p>',
      '</div>'
    ].join("");
    document.body.appendChild(el);
    el.querySelector(".php-close").addEventListener("click", (e) => {
      e.stopPropagation();
      hideHelpPopover();
    });
    el.addEventListener("mouseenter", () => {
      if (hoverCloseTimer) { clearTimeout(hoverCloseTimer); hoverCloseTimer = null; }
    });
    el.addEventListener("mouseleave", () => {
      scheduleHideHelpPopover();
    });
    activePopover = el;
    return el;
  }

  function positionHelpPopover(trigger, pop) {
    const rect = trigger.getBoundingClientRect();
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const popW = Math.min(310, vw - 20);
    pop.style.width = popW + "px";
    pop.style.left = "10px";
    pop.style.top = "10px";
    const popH = pop.offsetHeight || 160;

    let left = rect.left + rect.width / 2 - popW / 2;
    left = clamp(left, 10, Math.max(10, vw - popW - 10));

    let top = rect.bottom + 8;
    if (top + popH > vh - 10) {
      top = Math.max(10, rect.top - popH - 8);
    }
    pop.style.left = Math.round(left) + "px";
    pop.style.top = Math.round(top) + "px";
  }

  function showHelpPopover(trigger, key, pinned = false) {
    const info = HELP_CATALOG[key];
    if (!info) return;
    if (hoverCloseTimer) { clearTimeout(hoverCloseTimer); hoverCloseTimer = null; }
    const pop = ensurePopoverEl();
    pop.querySelector(".php-title").textContent = info.title;
    pop.querySelector(".php-measures").textContent = info.measures;
    pop.querySelector(".php-invalidates").textContent = info.invalidates;
    pop.classList.remove("hidden");
    activePopoverTrigger = trigger;
    if (pinned) activePopoverPinned = true;
    positionHelpPopover(trigger, pop);
  }

  function hideHelpPopover() {
    if (hoverCloseTimer) { clearTimeout(hoverCloseTimer); hoverCloseTimer = null; }
    if (activePopover) activePopover.classList.add("hidden");
    activePopoverTrigger = null;
    activePopoverPinned = false;
  }

  function scheduleHideHelpPopover() {
    if (activePopoverPinned) return;
    if (hoverCloseTimer) clearTimeout(hoverCloseTimer);
    hoverCloseTimer = setTimeout(() => { if (!activePopoverPinned) hideHelpPopover(); }, 180);
  }

  function initHelpTooltips() {
    document.querySelectorAll("[data-prism-help]").forEach((btn) => {
      if (btn.dataset.helpBound === "1") return;
      btn.dataset.helpBound = "1";
      const key = btn.dataset.prismHelp;
      btn.addEventListener("click", (e) => {
        e.preventDefault();
        e.stopPropagation();
        if (activePopover && !activePopover.classList.contains("hidden") && activePopoverTrigger === btn && activePopoverPinned) {
          hideHelpPopover();
        } else {
          showHelpPopover(btn, key, true);
        }
      });
      btn.addEventListener("mouseenter", () => {
        if (window.matchMedia && window.matchMedia("(hover: hover)").matches && !activePopoverPinned) {
          showHelpPopover(btn, key, false);
        }
      });
      btn.addEventListener("mouseleave", () => {
        if (window.matchMedia && window.matchMedia("(hover: hover)").matches) {
          scheduleHideHelpPopover();
        }
      });
      btn.addEventListener("focus", () => {
        if (!activePopoverPinned) showHelpPopover(btn, key, false);
      });
    });

    document.addEventListener("click", (e) => {
      if (!activePopover || activePopover.classList.contains("hidden")) return;
      if (activePopover.contains(e.target)) return;
      if (activePopoverTrigger && activePopoverTrigger.contains(e.target)) return;
      hideHelpPopover();
    });
    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape") hideHelpPopover();
    });
    window.addEventListener("resize", () => {
      if (activePopover && !activePopover.classList.contains("hidden") && activePopoverTrigger) {
        positionHelpPopover(activePopoverTrigger, activePopover);
      }
    });
  }

  // -------------------------------------------------------------------------
  // MODULE 4 : CALQUES CHARTISME & SMC ACTIVABLES À LA CARTE
  // -------------------------------------------------------------------------
  function detectSwingPivots(candles, left = 3, right = 3) {
    const highs = [];
    const lows = [];
    if (!candles || candles.length < left + right + 1) return { highs, lows };
    for (let i = left; i < candles.length - right; i++) {
      let isHigh = true;
      let isLow = true;
      for (let j = i - left; j <= i + right; j++) {
        if (j === i) continue;
        if (candles[j].high >= candles[i].high) isHigh = false;
        if (candles[j].low <= candles[i].low) isLow = false;
        if (!isHigh && !isLow) break;
      }
      if (isHigh) highs.push({ idx: i, time: candles[i].time, price: candles[i].high });
      if (isLow) lows.push({ idx: i, time: candles[i].time, price: candles[i].low });
    }
    return { highs, lows };
  }

  function computeSmcAnalysis(candles) {
    const res = {
      liquidity: { highPool: null, lowPool: null, sweeps: [] },
      fvgs: [],
      structure: { events: [], trend: "Neutre", lastEvent: null },
      invalidation: null
    };
    if (!candles || candles.length < 25) return res;

    const closed = candles.slice(0, -1);
    const last = closed[closed.length - 1];
    const { highs, lows } = detectSwingPivots(closed, 3, 3);

    const recentHighs = highs.slice(-6);
    const recentLows = lows.slice(-6);
    if (recentHighs.length) {
      res.liquidity.highPool = recentHighs.reduce((a, b) => (b.price > a.price ? b : a));
    }
    if (recentLows.length) {
      res.liquidity.lowPool = recentLows.reduce((a, b) => (b.price < a.price ? b : a));
    }

    const sweepStart = Math.max(10, closed.length - 40);
    for (let i = sweepStart; i < closed.length; i++) {
      const c = closed[i];
      const priorHigh = highs.filter(p => p.idx < i - 1).slice(-1)[0];
      const priorLow = lows.filter(p => p.idx < i - 1).slice(-1)[0];
      if (priorHigh && c.high > priorHigh.price && c.close < priorHigh.price) {
        res.liquidity.sweeps.push({ time: c.time, side: "bear", price: c.high, label: "Sweep H" });
      } else if (priorLow && c.low < priorLow.price && c.close > priorLow.price) {
        res.liquidity.sweeps.push({ time: c.time, side: "bull", price: c.low, label: "Sweep B" });
      }
    }
    res.liquidity.sweeps = res.liquidity.sweeps.slice(-4);

    const fvgStart = Math.max(2, closed.length - 80);
    for (let i = fvgStart; i < closed.length; i++) {
      const c0 = closed[i - 2];
      const c2 = closed[i];
      if (c0.high < c2.low) {
        const low = c0.high;
        const high = c2.low;
        if ((high - low) / last.close < 0.0012) continue;
        let filled = false;
        for (let k = i + 1; k < closed.length; k++) {
          if (closed[k].low <= low) { filled = true; break; }
        }
        if (!filled) res.fvgs.push({ type: "bull", low, high, time: closed[i - 1].time });
      }
      if (c0.low > c2.high) {
        const low = c2.high;
        const high = c0.low;
        if ((high - low) / last.close < 0.0012) continue;
        let filled = false;
        for (let k = i + 1; k < closed.length; k++) {
          if (closed[k].high >= high) { filled = true; break; }
        }
        if (!filled) res.fvgs.push({ type: "bear", low, high, time: closed[i - 1].time });
      }
    }
    res.fvgs = res.fvgs.slice(-2);

    let trend = 0;
    let lastSwingH = null;
    let lastSwingL = null;
    const hMap = new Map(highs.map(h => [h.idx, h]));
    const lMap = new Map(lows.map(l => [l.idx, l]));

    for (let i = 0; i < closed.length; i++) {
      if (hMap.has(i)) lastSwingH = hMap.get(i);
      if (lMap.has(i)) lastSwingL = lMap.get(i);
      const c = closed[i];
      if (lastSwingH && i > lastSwingH.idx + 3 && c.close > lastSwingH.price) {
        const kind = trend === -1 ? "CHoCH ↑" : "BOS ↑";
        res.structure.events.push({ time: c.time, kind, side: "bull", price: lastSwingH.price });
        trend = 1;
        lastSwingH = null;
      } else if (lastSwingL && i > lastSwingL.idx + 3 && c.close < lastSwingL.price) {
        const kind = trend === 1 ? "CHoCH ↓" : "BOS ↓";
        res.structure.events.push({ time: c.time, kind, side: "bear", price: lastSwingL.price });
        trend = -1;
        lastSwingL = null;
      }
    }
    res.structure.events = res.structure.events.slice(-6);
    res.structure.trend = trend === 1 ? "Haussière" : trend === -1 ? "Baissière" : "Neutre";
    res.structure.lastEvent = res.structure.events[res.structure.events.length - 1] || null;

    const lastH = highs.length ? highs[highs.length - 1].price : null;
    const lastL = lows.length ? lows[lows.length - 1].price : null;
    if (trend === 1 && lastL) {
      res.invalidation = { price: lastL, side: "bull", label: "Inval. structure H (pédag.)" };
    } else if (trend === -1 && lastH) {
      res.invalidation = { price: lastH, side: "bear", label: "Inval. structure B (pédag.)" };
    } else if (lastL && lastH) {
      const dL = Math.abs(last.close - lastL);
      const dH = Math.abs(lastH - last.close);
      res.invalidation = dL <= dH
        ? { price: lastL, side: "neutral", label: "Inval. bas récent (pédag.)" }
        : { price: lastH, side: "neutral", label: "Inval. haut récent (pédag.)" };
    }

    return res;
  }

  const _v120MarkersMap = typeof WeakMap !== "undefined" ? new WeakMap() : null;
  function setSeriesMarkersV5(series, markers) {
    if (!series) return;
    const LWC = typeof window !== "undefined" ? window.LightweightCharts : null;
    if (LWC && typeof LWC.createSeriesMarkers === "function") {
      let plugin = _v120MarkersMap ? _v120MarkersMap.get(series) : null;
      if (!plugin) {
        plugin = LWC.createSeriesMarkers(series, Array.isArray(markers) ? markers : []);
        if (_v120MarkersMap) _v120MarkersMap.set(series, plugin);
      } else {
        plugin.setMarkers(Array.isArray(markers) ? markers : []);
      }
      return;
    }
    if (typeof series.setMarkers === "function") series.setMarkers(Array.isArray(markers) ? markers : []);
  }

  function clearSmcOverlays() {
    const bridge = getBridge();
    const series = bridge ? bridge.getCandleSeries() : null;
    if (series) {
      for (const pl of v120State.smc.priceLines) {
        try { series.removePriceLine(pl); } catch (_) {}
      }
      try { setSeriesMarkersV5(series, []); } catch (_) {}
    }
    v120State.smc.priceLines = [];
  }

  function renderSmcOverlays() {
    clearSmcOverlays();
    const bridge = getBridge();
    const statusEl = $("smcStatusText");
    if (!bridge) return;
    const series = bridge.getCandleSeries();
    const st = bridge.getState();
    const candles = st && st.candles ? st.candles : [];
    const smc = computeSmcAnalysis(candles);

    const mtfInv = st && st.latestMtfEvals && st.latestMtfEvals.activeEval && st.latestMtfEvals.activeEval.inv
      ? Number(st.latestMtfEvals.activeEval.inv) : null;
    v120State.smc.lastInvalidation = mtfInv || (smc.invalidation ? smc.invalidation.price : null);

    if (!series || !candles.length) {
      if (statusEl) statusEl.textContent = "Lecture pédagogique · En attente des bougies OKX…";
      return;
    }

    const markers = [];
    const activeLabels = [];

    if (v120State.smc.liq) {
      activeLabels.push("Liquidité");
      if (smc.liquidity.highPool) {
        v120State.smc.priceLines.push(series.createPriceLine({
          price: smc.liquidity.highPool.price,
          color: "rgba(255, 180, 84, 0.80)",
          lineWidth: 1,
          lineStyle: 2,
          axisLabelVisible: true,
          title: "Liq. H (pédag.)"
        }));
      }
      if (smc.liquidity.lowPool) {
        v120State.smc.priceLines.push(series.createPriceLine({
          price: smc.liquidity.lowPool.price,
          color: "rgba(56, 189, 248, 0.80)",
          lineWidth: 1,
          lineStyle: 2,
          axisLabelVisible: true,
          title: "Liq. B (pédag.)"
        }));
      }
      for (const sw of smc.liquidity.sweeps) {
        markers.push({
          time: sw.time,
          position: sw.side === "bear" ? "aboveBar" : "belowBar",
          color: sw.side === "bear" ? "#FFB454" : "#38BDF8",
          shape: "circle",
          text: sw.label
        });
      }
    }

    if (v120State.smc.fvg) {
      activeLabels.push("FVG (" + smc.fvgs.length + ")");
      smc.fvgs.forEach((g, idx) => {
        const col = g.type === "bull" ? "rgba(34, 197, 94, 0.65)" : "rgba(248, 113, 113, 0.65)";
        const tag = (g.type === "bull" ? "FVG+ #" : "FVG- #") + (idx + 1);
        v120State.smc.priceLines.push(series.createPriceLine({
          price: g.high,
          color: col,
          lineWidth: 1,
          lineStyle: 3,
          axisLabelVisible: true,
          title: tag + " H (pédag.)"
        }));
        v120State.smc.priceLines.push(series.createPriceLine({
          price: g.low,
          color: col,
          lineWidth: 1,
          lineStyle: 3,
          axisLabelVisible: false,
          title: tag + " B"
        }));
      });
    }

    if (v120State.smc.bos) {
      activeLabels.push("Structure " + smc.structure.trend);
      for (const ev of smc.structure.events) {
        markers.push({
          time: ev.time,
          position: ev.side === "bull" ? "belowBar" : "aboveBar",
          color: ev.side === "bull" ? "#22C55E" : "#F87171",
          shape: ev.side === "bull" ? "arrowUp" : "arrowDown",
          text: ev.kind
        });
      }
    }

    if (v120State.smc.inv && v120State.smc.lastInvalidation) {
      activeLabels.push("Inval. " + fmtPxSmart(v120State.smc.lastInvalidation));
      v120State.smc.priceLines.push(series.createPriceLine({
        price: v120State.smc.lastInvalidation,
        color: "#F59E0B",
        axisLabelColor: "#F59E0B",
        axisLabelTextColor: "#06131F",
        lineWidth: 2,
        lineStyle: 1,
        axisLabelVisible: true,
        title: "Seuil d'invalidation (pédag.)"
      }));
    }

    if (markers.length) {
      markers.sort((a, b) => a.time - b.time);
      try { setSeriesMarkersV5(series, markers); } catch (_) {}
    }

    const summary = activeLabels.length
      ? "Lecture pédagogique · " + activeLabels.join(" · ")
      : "Lecture pédagogique · Activer un calque SMC";
    v120State.smc.lastSummary = summary;
    if (statusEl) statusEl.textContent = summary;
  }

  function initSmcControls() {
    const map = [
      ["toggleSmcLiq", "liq"],
      ["toggleSmcFvg", "fvg"],
      ["toggleSmcBos", "bos"],
      ["toggleSmcInv", "inv"]
    ];
    map.forEach(([id, key]) => {
      const el = $(id);
      if (!el) return;
      el.addEventListener("change", () => {
        v120State.smc[key] = el.checked;
        renderSmcOverlays();
      });
    });
  }

  // -------------------------------------------------------------------------
  // MODULE 2 : INDICE DE PRESSION PRISM CLIQUABLE (0–100 + 4 PILIERS)
  // -------------------------------------------------------------------------
  function buildSparklineSvg(values, color) {
    if (!values || values.length < 2) {
      return '<span class="small-muted">Historique 7 j en attente</span>';
    }
    const w = 132;
    const h = 30;
    const pad = 3;
    const min = Math.min(...values);
    const max = Math.max(...values);
    const span = max - min || 1;
    const pts = values.map((v, i) => {
      const x = pad + (i / (values.length - 1)) * (w - pad * 2);
      const y = h - pad - ((v - min) / span) * (h - pad * 2);
      return x.toFixed(1) + "," + y.toFixed(1);
    }).join(" ");
    return '<svg class="v120-spark" viewBox="0 0 ' + w + ' ' + h + '" width="' + w + '" height="' + h + '" aria-hidden="true">'
      + '<polyline fill="none" stroke="' + color + '" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" points="' + pts + '" />'
      + '</svg>';
  }

  function computePressureIndex() {
    const bridge = getBridge();
    const st = bridge ? bridge.getState() : null;
    const c1d = st && st.candles1D && st.candles1D.length ? st.candles1D : [];
    const lastCloses7 = c1d.slice(-7).map(c => Number(c.close));

    let p1Score = 50;
    let p1Detail = "Données MTF en cours de chargement.";
    const p1Series = [];
    if (st && st.latestMtfEvals) {
      const mtf = st.latestMtfEvals;
      p1Score = (mtf.allBull || mtf.allBear) ? 76 : 56;
      const dir = mtf.allBull ? "alignée haussière" : mtf.allBear ? "alignée baissière" : "mixte / en transition";
      p1Detail = "Structure " + dir + " (" + ((mtf.trends || []).join(" / ") || "MTF") + "). Plus les unités convergent, plus la pression directionnelle est marquée.";
    }
    if (lastCloses7.length >= 2) {
      const base = lastCloses7[0] || 1;
      lastCloses7.forEach((v, i) => {
        const chg = ((v - base) / base) * 100;
        p1Series.push(Math.round(clamp(50 + chg * 4 + (i === lastCloses7.length - 1 ? (p1Score - 50) * 0.4 : 0), 15, 92)));
      });
    } else {
      p1Series.push(52, 54, 53, 56, 55, 58, p1Score);
    }

    let p2Score = 55;
    let p2Detail = "Mesure la compression de volatilité (rang ATR 4H) et la tension du RSI 14.";
    const rsi = st && st.latestRsi != null ? Number(st.latestRsi) : null;
    const atrPct = st && st.latestN55 && st.latestN55.pct != null ? Number(st.latestN55.pct) * 100 : null;
    if (atrPct !== null || rsi !== null) {
      const compTerm = atrPct !== null ? clamp(100 - atrPct, 10, 95) : 55;
      const rsiTerm = rsi !== null ? clamp(Math.abs(rsi - 50) * 2.2 + 25, 20, 90) : 50;
      p2Score = Math.round(compTerm * 0.65 + rsiTerm * 0.35);
      p2Detail = "Rang ATR 4H : " + (atrPct !== null ? fmtFr(atrPct, 1) + " %" : "n.d.") + " · RSI 14 : " + (rsi !== null ? fmtFr(rsi, 1) : "n.d.") + ". Une volatilité comprimée accumule de l'énergie avant expansion.";
    }
    const p2Series = [];
    if (c1d.length >= 8) {
      c1d.slice(-7).forEach((bar) => {
        const rngPct = bar.close > 0 ? ((bar.high - bar.low) / bar.close) * 100 : 2;
        p2Series.push(Math.round(clamp(85 - rngPct * 8, 20, 92)));
      });
    } else {
      p2Series.push(60, 62, 58, 64, 61, 63, p2Score);
    }

    let p3Score = 50;
    let p3Detail = "Suit le taux de funding public OKX (8 h) et sa moyenne 7 jours pour évaluer la tension du levier.";
    const frPct = st && st.funding && st.funding.fundingRate != null ? Number(st.funding.fundingRate) * 100 : null;
    const frAvg7 = st && st.fundingAvg7Pct != null ? Number(st.fundingAvg7Pct) : null;
    if (frPct !== null) {
      p3Score = Math.round(clamp(35 + Math.abs(frPct) * 1200 + (frAvg7 !== null ? Math.abs(frAvg7) * 500 : 0), 20, 95));
      p3Detail = "Funding OKX public : " + fmtFr(frPct, 4) + " % (moy. 7 j : " + (frAvg7 !== null ? fmtFr(frAvg7, 4) + " %" : "n.d.") + "). Un funding élevé traduit un levier déséquilibré.";
    }
    const p3Series = [];
    if (st && st.fundingHistory && st.fundingHistory.length >= 7) {
      const step = Math.max(1, Math.floor(st.fundingHistory.length / 7));
      for (let i = 0; i < 7; i++) {
        const item = st.fundingHistory[Math.min(st.fundingHistory.length - 1, i * step)];
        const val = Math.abs(Number(item.fundingRate || 0)) * 100;
        p3Series.push(Math.round(clamp(35 + val * 1400, 20, 95)));
      }
      p3Series.reverse();
    } else {
      p3Series.push(44, 46, 48, 45, 49, 51, p3Score);
    }

    let p4Score = 68;
    let p4Source = "FRED DFII10 & Yahoo Finance (relevé daté)";
    let p4Detail = "Taux réels US 10 ans élevés = conditions financières restrictives pour les actifs risqués.";
    const p4Series = [];
    const ms = v120State.macroSnapshot && v120State.macroSnapshot.macroSeries;
    if (ms && ms.dfii10 && ms.dfii10.points && ms.dfii10.points.length) {
      const pts = ms.dfii10.points.slice(-7);
      const lastDfii = pts[pts.length - 1].value;
      const dxyLast = ms.dxy && ms.dxy.points.length ? ms.dxy.points[ms.dxy.points.length - 1].value : null;
      p4Score = Math.round(clamp(20 + lastDfii * 19 + (dxyLast ? (dxyLast - 100) * 1.2 : 0), 15, 95));
      p4Source = "FRED DFII10 (" + ms.dfii10.asOf + ") · DXY (" + (ms.dxy ? ms.dxy.asOf : "—") + ")";
      p4Detail = "Taux réel US 10 ans à " + fmtFr(lastDfii, 2) + " %" + (dxyLast ? " et DXY à " + fmtFr(dxyLast, 2) : "") + ". Plus les taux réels et le dollar sont hauts, plus la pression macro pèse sur la liquidité.";
      pts.forEach(p => p4Series.push(p.value));
    } else {
      p4Series.push(2.81, 2.80, 2.79, 2.78, 2.77, 2.81, 2.84);
    }

    const pillars = [
      {
        id: "structure",
        name: "Structure / Tendance",
        score: p1Score,
        color: "#5FA8FF",
        source: "OKX public (" + (st ? st.instId : "BTC-USDT-SWAP") + " · MTF live)",
        explain: p1Detail,
        series7d: p1Series,
        unitLabel: "pts (7 j)"
      },
      {
        id: "momentum",
        name: "Momentum / Volatilité",
        score: p2Score,
        color: "#FFB454",
        source: "OKX public (ATR 4H + RSI 14 live)",
        explain: p2Detail,
        series7d: p2Series,
        unitLabel: "indice (7 j)"
      },
      {
        id: "leverage",
        name: "Levier / Flux OKX publics",
        score: p3Score,
        color: "#EC94AB",
        source: "API publique OKX (Funding 8 h · non affilié)",
        explain: p3Detail,
        series7d: p3Series,
        unitLabel: "tension (7 j)"
      },
      {
        id: "macro",
        name: "Macro / Taux réels",
        score: p4Score,
        color: "#22C55E",
        source: p4Source,
        explain: p4Detail,
        series7d: p4Series,
        unitLabel: "DFII10 % (7 obs.)"
      }
    ];

    const globalScore = Math.round(pillars.reduce((acc, p) => acc + p.score, 0) / pillars.length);
    let regime = "Neutre / Calme";
    let regimeCls = "neutral";
    if (globalScore >= 72) { regime = "Tension élevée"; regimeCls = "bear"; }
    else if (globalScore >= 58) { regime = "Compression / Tension modérée"; regimeCls = "warn"; }
    else if (globalScore <= 38) { regime = "Détente"; regimeCls = "bull"; }

    return { globalScore, regime, regimeCls, pillars };
  }

  function renderPressureCard() {
    const scoreEl = $("v120PressureScore");
    const badgeEl = $("v120PressureRegime");
    const fillEl = $("v120PressureGaugeFill");
    const listEl = $("v120PressurePillars");
    if (!scoreEl || !listEl) return;

    const bridge = getBridge();
    const st = bridge ? bridge.getState() : null;
    const hasLive = Boolean(st && ((st.candles1D && st.candles1D.length > 0) || st.latestMtfEvals || st.latestRsi != null || st.funding != null));
    const data = computePressureIndex();
    if (!hasLive) {
      scoreEl.textContent = "— / 100";
      if (badgeEl) {
        badgeEl.textContent = "Donnée indisponible";
        badgeEl.className = "status-tag neutral";
      }
      if (fillEl) fillEl.style.width = "0%";
      return;
    }
    scoreEl.textContent = data.globalScore + " / 100";
    if (badgeEl) {
      badgeEl.textContent = data.regime;
      badgeEl.className = "status-tag " + data.regimeCls;
    }
    if (fillEl) {
      fillEl.style.width = clamp(data.globalScore, 0, 100) + "%";
    }

    listEl.innerHTML = data.pillars.map((p) => {
      const isOpen = v120State.pressureOpenPillar === p.id;
      const firstV = p.series7d[0];
      const lastV = p.series7d[p.series7d.length - 1];
      const diff = (lastV !== undefined && firstV !== undefined) ? lastV - firstV : 0;
      const diffTxt = (diff >= 0 ? "+" : "") + fmtFr(diff, p.id === "macro" ? 2 : 0);
      return [
        '<div class="v120-pillar ' + (isOpen ? "open" : "") + '" data-pillar="' + p.id + '">',
        '  <button type="button" class="v120-pillar-btn" data-pillar-toggle="' + p.id + '" aria-expanded="' + (isOpen ? "true" : "false") + '">',
        '    <span class="v120-pillar-dot" style="background:' + p.color + '"></span>',
        '    <span class="v120-pillar-name">' + escHtml(p.name) + '</span>',
        '    <span class="v120-pillar-bar"><span style="width:' + p.score + '%;background:' + p.color + '"></span></span>',
        '    <strong class="v120-pillar-score">' + p.score + '</strong>',
        '    <span class="v120-pillar-chev">' + (isOpen ? "▾" : "▸") + '</span>',
        '  </button>',
        '  <div class="v120-pillar-drawer ' + (isOpen ? "" : "hidden") + '">',
        '    <div class="v120-pillar-meta"><span class="v120-pillar-src">Source : ' + escHtml(p.source) + '</span></div>',
        '    <p class="v120-pillar-exp">' + escHtml(p.explain) + '</p>',
        '    <div class="v120-pillar-hist">',
        '      <div><div class="small-muted">Évolution 7 j (' + escHtml(p.unitLabel) + ')</div><strong class="v120-pillar-delta">' + diffTxt + '</strong></div>',
        '      ' + buildSparklineSvg(p.series7d, p.color),
        '    </div>',
        '  </div>',
        '</div>'
      ].join("");
    }).join("");

    listEl.querySelectorAll("[data-pillar-toggle]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const pid = btn.dataset.pillarToggle;
        v120State.pressureOpenPillar = (v120State.pressureOpenPillar === pid) ? null : pid;
        renderPressureCard();
      });
    });
  }

  // -------------------------------------------------------------------------
  // MODULE 1 : SIMULATEUR DE RISQUE INTERACTIF
  // -------------------------------------------------------------------------
  function seedRiskSimulatorFromLive(force = false) {
    const bridge = getBridge();
    const st = bridge ? bridge.getState() : null;
    if (!st) return;
    const tickerInst = st.ticker && st.ticker.instId ? String(st.ticker.instId) : "";
    const tickerMatches = !tickerInst || !st.instId || tickerInst === String(st.instId);
    const tickerPx = (tickerMatches && st.ticker && st.ticker.last) ? Number(st.ticker.last) : null;
    const candlePx = (st.candles && st.candles.length) ? Number(st.candles[st.candles.length - 1].close)
      : (st.latestTech && st.latestTech.lastClose ? Number(st.latestTech.lastClose) : null);
    const lastPx = (tickerPx && Number.isFinite(tickerPx) && tickerPx > 0) ? tickerPx
      : ((candlePx && Number.isFinite(candlePx) && candlePx > 0) ? candlePx : null);
    if (!lastPx || !Number.isFinite(lastPx) || lastPx <= 0) return;

    const instChanged = v120State.riskSeededInst !== st.instId;
    if (!force && !instChanged) return;
    v120State.riskSeededInst = st.instId;

    const dec = lastPx >= 1000 ? 1 : lastPx >= 10 ? 2 : 4;
    const entryEl = $("rsEntryNum");
    const entryRng = $("rsEntryRange");
    const stopEl = $("rsStopNum");
    const stopRng = $("rsStopRange");
    const targetEl = $("rsTargetNum");
    const targetRng = $("rsTargetRange");
    if (!entryEl || !stopEl) return;

    const minPx = Number((lastPx * 0.85).toFixed(dec));
    const maxPx = Number((lastPx * 1.15).toFixed(dec));
    const step = dec >= 4 ? 0.0001 : dec === 2 ? 0.01 : 1;

    [entryRng, stopRng, targetRng].forEach((r) => {
      if (!r) return;
      r.min = String(minPx);
      r.max = String(maxPx);
      r.step = String(step);
    });

    const entryVal = Number(lastPx.toFixed(dec));
    const stopVal = Number((lastPx * 0.98).toFixed(dec));
    const targetVal = Number((lastPx * 1.04).toFixed(dec));

    entryEl.value = String(entryVal);
    if (entryRng) entryRng.value = String(entryVal);
    stopEl.value = String(stopVal);
    if (stopRng) stopRng.value = String(stopVal);
    if (targetEl) targetEl.value = String(targetVal);
    if (targetRng) targetRng.value = String(targetVal);

    recalcRiskSimulator();
  }

  function recalcRiskSimulator() {
    const entry = Number($("rsEntryNum") ? $("rsEntryNum").value : 0);
    const stop = Number($("rsStopNum") ? $("rsStopNum").value : 0);
    const targetEnabled = $("rsTargetToggle") ? $("rsTargetToggle").checked : true;
    const target = Number($("rsTargetNum") ? $("rsTargetNum").value : 0);
    const margin = Number($("rsMarginNum") ? $("rsMarginNum").value : 0);
    const leverage = Number($("rsLevNum") ? $("rsLevNum").value : 1);
    const capital = Number($("rsCapitalNum") ? $("rsCapitalNum").value : 5000);
    const maxRiskUsdc = Number($("rsMaxRiskNum") ? $("rsMaxRiskNum").value : 50);
    const feeRoundTripPct = Number($("rsFeeNum") ? $("rsFeeNum").value : 0.12);
    const slippagePct = Number($("rsSlipNum") ? $("rsSlipNum").value : 0);

    const outGross = $("rsOutGrossUsdc");
    const outFees = $("rsOutFeesUsdc");
    const outRisk = $("rsOutRiskUsdc");
    const outAdjSize = $("rsOutAdjSize");
    const outEffLev = $("rsOutEffLev");
    const outPct = $("rsOutStopPct");
    const outRR = $("rsOutRR");
    const outInv = $("rsOutInvDist");
    const slipNoteEl = $("rsSlipNote");
    const alertsEl = $("rsAlerts");
    if (!outRisk) return;

    const V13 = window.PrismV130;
    const res = V13 ? V13.computeRiskSimulation({
      entry, stop, target, targetEnabled, margin, leverage,
      capital, maxRiskUsdc, feeRoundTripPct, slippagePct
    }) : null;

    if (!res || !res.valid) {
      [outGross, outFees, outRisk, outAdjSize, outEffLev, outPct, outRR, outInv].forEach((el) => {
        if (el) el.textContent = "—";
      });
      if (alertsEl && res && res.error) {
        alertsEl.innerHTML = '<div class="v120-alert warn">' + escHtml(res.error) + '</div>';
      }
      return;
    }

    if (outGross) outGross.textContent = fmtFr(res.grossLoss, 2) + " USDC";
    if (outFees) {
      outFees.textContent = fmtFr(res.feesUsdc, 2) + " USDC" + (res.slippagePct > 0 ? " (+ " + fmtFr(res.slippageUsdc, 2) + " gliss.)" : "");
    }
    const pctSuffix = res.netLossPctOfCapital !== null
      ? " (" + fmtFr(res.netLossPctOfCapital, 2) + " % cap.)"
      : " (" + fmtFr(res.netLossPctOfMargin, 2) + " % marge)";
    outRisk.textContent = fmtFr(res.netLoss, 2) + " USDC" + pctSuffix;
    outRisk.className = (res.netLoss > 100 || (res.netLossPctOfCapital !== null && res.netLossPctOfCapital > 1))
      ? "v120-kpi-val warn" : "v120-kpi-val ok";

    if (outAdjSize) {
      outAdjSize.textContent = res.adjustedSizeUsdc > 0
        ? (fmtFr(res.adjustedSizeUsdc, 0) + " USDC (" + fmtFr(res.adjustedLeverage, 2) + "×)")
        : "—";
    }
    if (outEffLev) {
      outEffLev.textContent = fmtFr(res.effectiveLeverage, 2) + "×";
      outEffLev.className = res.effectiveLeverage > 1.0001 ? "v120-kpi-val warn" : "v120-kpi-val ok";
    }
    if (outPct) outPct.textContent = fmtFr(res.stopPct, 2) + " %";

    if (outRR) {
      if (res.targetInverted) {
        outRR.textContent = "— (objectif inversé)";
      } else if (res.rrGross !== null) {
        outRR.textContent = fmtFr(res.rrGross, 2) + " R brut / " + (res.rrNet !== null ? fmtFr(res.rrNet, 2) + " R net" : "—");
      } else {
        outRR.textContent = targetEnabled ? "Stop = entrée" : "Optionnel";
      }
    }

    if (slipNoteEl) slipNoteEl.textContent = res.slippageNote;

    const invPx = v120State.smc.lastInvalidation;
    if (outInv) {
      if (invPx && invPx > 0 && entry > 0) {
        const invPct = ((invPx - entry) / entry) * 100;
        outInv.textContent = fmtPxSmart(invPx) + " (" + (invPct >= 0 ? "+" : "") + fmtFr(invPct, 2) + " %)";
      } else {
        outInv.textContent = "En attente du graphique";
      }
    }

    if (alertsEl) {
      if (res.warnings.length) {
        alertsEl.innerHTML = res.warnings.map((w) =>
          '<div class="v120-alert ' + escHtml(w.level) + '">' + escHtml(w.text) + '</div>'
        ).join("");
      } else {
        alertsEl.innerHTML = '<div class="v120-alert ok">Simulation dans les repères pédagogiques (perte nette ≤ 100 USDC, levier effectif ≤ 1×). Outil de calcul seul, aucun conseil.</div>';
      }
    }
  }

  function initRiskSimulator() {
    const pairs = [
      ["rsEntryNum", "rsEntryRange"],
      ["rsStopNum", "rsStopRange"],
      ["rsTargetNum", "rsTargetRange"],
      ["rsMarginNum", "rsMarginRange"],
      ["rsLevNum", "rsLevRange"]
    ];
    pairs.forEach(([numId, rngId]) => {
      const numEl = $(numId);
      const rngEl = $(rngId);
      if (numEl && rngEl) {
        rngEl.addEventListener("input", () => {
          numEl.value = rngEl.value;
          recalcRiskSimulator();
        });
        numEl.addEventListener("input", () => {
          const v = Number(numEl.value);
          if (Number.isFinite(v) && v >= Number(rngEl.min) && v <= Number(rngEl.max)) {
            rngEl.value = String(v);
          }
          recalcRiskSimulator();
        });
      }
    });

    ["rsCapitalNum", "rsMaxRiskNum", "rsFeeNum", "rsSlipNum"].forEach((id) => {
      const el = $(id);
      if (el) el.addEventListener("input", recalcRiskSimulator);
    });

    document.querySelectorAll("[data-fee-preset]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const val = btn.dataset.feePreset;
        if ($("rsFeeNum")) $("rsFeeNum").value = val;
        document.querySelectorAll("[data-fee-preset]").forEach((b) => b.classList.toggle("active", b === btn));
        recalcRiskSimulator();
      });
    });

    const tgl = $("rsTargetToggle");
    if (tgl) {
      tgl.addEventListener("change", () => {
        const box = $("rsTargetControls");
        if (box) box.classList.toggle("is-disabled", !tgl.checked);
        recalcRiskSimulator();
      });
    }

    const syncBtn = $("rsSyncLiveBtn");
    if (syncBtn) {
      syncBtn.addEventListener("click", () => seedRiskSimulatorFromLive(true));
    }

    recalcRiskSimulator();
  }

  // -------------------------------------------------------------------------
  // MODULE 3 : SUPERPOSITION MULTI-ACTIFS (BASE 100)
  // -------------------------------------------------------------------------
  const MA_META = {
    btc: { label: "BTC", color: "#FFB454", unit: "$", live: true },
    eth: { label: "ETH", color: "#5FA8FF", unit: "$", live: true },
    nasdaq: { label: "Nasdaq", color: "#22C55E", unit: "pts", live: false },
    dxy: { label: "DXY", color: "#EC94AB", unit: "pts", live: false },
    dfii10: { label: "Taux réels 10A", color: "#A78BFA", unit: "%", live: false }
  };

  async function fetchOkxDailySeries(instId) {
    try {
      const url = OKX_REST + "/market/candles?instId=" + encodeURIComponent(instId) + "&bar=1Dutc&limit=30";
      const resp = await fetch(url);
      if (!resp.ok) return [];
      const json = await resp.json();
      if (!json || !Array.isArray(json.data)) return [];
      return json.data
        .map(row => ({
          date: new Date(Number(row[0])).toISOString().slice(0, 10),
          value: Number(row[4])
        }))
        .filter(p => Number.isFinite(p.value))
        .sort((a, b) => a.date.localeCompare(b.date));
    } catch (_) {
      return [];
    }
  }

  async function loadMultiAssetData() {
    if (v120State.multiAsset.loading) return;
    v120State.multiAsset.loading = true;
    try {
      const [snapRes, btcSeries, ethSeries] = await Promise.all([
        fetch("data/macro_snapshot.json?v=" + VERSION).then(r => r.ok ? r.json() : null).catch(() => null),
        fetchOkxDailySeries("BTC-USDT-SWAP"),
        fetchOkxDailySeries("ETH-USDT-SWAP")
      ]);
      if (snapRes) v120State.macroSnapshot = snapRes;
      if (btcSeries.length) v120State.multiAsset.okxDaily.btc = btcSeries;
      if (ethSeries.length) v120State.multiAsset.okxDaily.eth = ethSeries;
    } finally {
      v120State.multiAsset.loading = false;
      renderMultiAssetChart();
      renderPressureCard();
    }
  }

  function getSeriesMap(key) {
    if (key === "btc") return v120State.multiAsset.okxDaily.btc || [];
    if (key === "eth") return v120State.multiAsset.okxDaily.eth || [];
    const ms = v120State.macroSnapshot && v120State.macroSnapshot.macroSeries;
    if (ms && ms[key] && Array.isArray(ms[key].points)) return ms[key].points;
    return [];
  }

  function buildAlignedMultiAsset() {
    const activeKeys = Object.keys(MA_META).filter(k => v120State.multiAsset.active[k]);
    const allDatesSet = new Set();
    const maps = {};
    activeKeys.forEach((k) => {
      const arr = getSeriesMap(k);
      const m = new Map(arr.map(p => [p.date, p.value]));
      maps[k] = m;
      arr.forEach(p => allDatesSet.add(p.date));
    });
    const allDates = Array.from(allDatesSet).sort().slice(-v120State.multiAsset.horizon);
    if (allDates.length < 2) return { dates: [], series: [] };

    const series = activeKeys.map((k) => {
      const m = maps[k];
      const raw = [];
      let lastKnown = null;
      const fullArr = getSeriesMap(k);
      for (const p of fullArr) {
        if (p.date <= allDates[0]) lastKnown = p.value;
      }
      for (const d of allDates) {
        if (m.has(d)) lastKnown = m.get(d);
        raw.push(lastKnown);
      }
      const base = raw.find(v => v !== null && v !== 0);
      const norm = raw.map(v => (v !== null && base ? (v / base) * 100 : null));
      return { key: k, meta: MA_META[k], raw, norm };
    }).filter(s => s.norm.some(v => v !== null));

    return { dates: allDates, series };
  }

  function renderMultiAssetChart() {
    const wrap = $("v120MultiAssetChart");
    const tip = $("v120MultiAssetTooltip");
    const srcEl = $("v120MultiAssetSources");
    if (!wrap) return;

    const { dates, series } = buildAlignedMultiAsset();
    if (!dates.length || !series.length) {
      wrap.innerHTML = '<div class="daily-empty">Sélectionne au moins un actif ou attends le chargement des séries publiques…</div>';
      return;
    }

    const W = 420;
    const H = 165;
    const padL = 36;
    const padR = 10;
    const padT = 12;
    const padB = 22;
    const innerW = W - padL - padR;
    const innerH = H - padT - padB;

    const allVals = [];
    series.forEach(s => s.norm.forEach(v => { if (v !== null) allVals.push(v); }));
    let minV = Math.min(99.5, ...allVals);
    let maxV = Math.max(100.5, ...allVals);
    const padV = Math.max(0.5, (maxV - minV) * 0.12);
    minV -= padV;
    maxV += padV;

    const xOf = (i) => padL + (i / Math.max(1, dates.length - 1)) * innerW;
    const yOf = (v) => padT + innerH - ((v - minV) / (maxV - minV)) * innerH;

    const gridTicks = [minV, 100, maxV];
    const gridSvg = gridTicks.map((tv) => {
      const y = yOf(tv);
      const isBase = Math.abs(tv - 100) < 0.01;
      return '<line x1="' + padL + '" y1="' + y.toFixed(1) + '" x2="' + (W - padR) + '" y2="' + y.toFixed(1)
        + '" stroke="' + (isBase ? "rgba(147,164,184,0.45)" : "rgba(147,164,184,0.16)")
        + '" stroke-dasharray="' + (isBase ? "4 3" : "2 3") + '" />'
        + '<text x="' + (padL - 4) + '" y="' + (y + 3).toFixed(1) + '" text-anchor="end" fill="#93A4B8" font-size="9" font-family="monospace">' + tv.toFixed(1) + '</text>';
    }).join("");

    const linesSvg = series.map((s) => {
      const pts = s.norm
        .map((v, i) => (v !== null ? xOf(i).toFixed(1) + "," + yOf(v).toFixed(1) : null))
        .filter(Boolean)
        .join(" ");
      return '<polyline fill="none" stroke="' + s.meta.color + '" stroke-width="2" stroke-linejoin="round" stroke-linecap="round" points="' + pts + '" />';
    }).join("");

    const hoverIdx = v120State.multiAsset.hoverIdx !== null
      ? clamp(v120State.multiAsset.hoverIdx, 0, dates.length - 1)
      : dates.length - 1;
    const hx = xOf(hoverIdx);

    const dotsSvg = series.map((s) => {
      const v = s.norm[hoverIdx];
      if (v === null) return "";
      return '<circle cx="' + hx.toFixed(1) + '" cy="' + yOf(v).toFixed(1) + '" r="3.5" fill="' + s.meta.color + '" stroke="#0B111A" stroke-width="1.2" />';
    }).join("");

    const xLabels = [0, Math.floor((dates.length - 1) / 2), dates.length - 1]
      .filter((v, idx, arr) => arr.indexOf(v) === idx)
      .map(i => '<text x="' + xOf(i).toFixed(1) + '" y="' + (H - 5) + '" text-anchor="' + (i === 0 ? "start" : i === dates.length - 1 ? "end" : "middle") + '" fill="#93A4B8" font-size="9" font-family="monospace">' + dates[i].slice(5) + '</text>')
      .join("");

    wrap.innerHTML = '<svg id="v120MaSvg" class="v120-ma-svg" viewBox="0 0 ' + W + ' ' + H + '" preserveAspectRatio="none" role="img" aria-label="Superposition multi-actifs base 100">'
      + gridSvg
      + linesSvg
      + '<line x1="' + hx.toFixed(1) + '" y1="' + padT + '" x2="' + hx.toFixed(1) + '" y2="' + (H - padB) + '" stroke="rgba(230,237,245,0.4)" stroke-width="1" stroke-dasharray="3 2" />'
      + dotsSvg
      + xLabels
      + '</svg>';

    if (tip) {
      const d = dates[hoverIdx];
      const rows = series.map((s) => {
        const nv = s.norm[hoverIdx];
        const rv = s.raw[hoverIdx];
        const pct = nv !== null ? nv - 100 : null;
        const rawTxt = rv !== null ? (s.meta.unit === "$" ? fmtPxSmart(rv) : fmtFr(rv, 2) + " " + s.meta.unit) : "—";
        const pctTxt = pct !== null ? (pct >= 0 ? "+" : "") + fmtFr(pct, 2) + " %" : "—";
        return '<span class="v120-ma-chip"><i style="background:' + s.meta.color + '"></i><strong>' + s.meta.label + '</strong> ' + (nv !== null ? fmtFr(nv, 1) : "—") + ' (' + pctTxt + ' · ' + rawTxt + ')</span>';
      }).join("");
      tip.innerHTML = '<div class="v120-ma-date">Date : <strong>' + escHtml(d) + '</strong> (curseur synchronisé)</div><div class="v120-ma-chips">' + rows + '</div>';
    }

    const svgEl = $("v120MaSvg");
    if (svgEl) {
      const updateFromClientX = (clientX) => {
        const rect = svgEl.getBoundingClientRect();
        const rel = clamp((clientX - rect.left) / Math.max(1, rect.width), 0, 1);
        const svgX = rel * W;
        const ratio = clamp((svgX - padL) / innerW, 0, 1);
        const idx = Math.round(ratio * (dates.length - 1));
        if (idx !== v120State.multiAsset.hoverIdx) {
          v120State.multiAsset.hoverIdx = idx;
          renderMultiAssetChart();
        }
      };
      svgEl.addEventListener("mousemove", (e) => updateFromClientX(e.clientX));
      svgEl.addEventListener("click", (e) => updateFromClientX(e.clientX));
      svgEl.addEventListener("touchmove", (e) => {
        if (e.touches && e.touches[0]) updateFromClientX(e.touches[0].clientX);
      }, { passive: true });
    }

    const corrBanner = $("v120MaCorrBanner");
    if (corrBanner && window.PrismV130 && typeof window.PrismV130.computePearsonCorrelation === "function") {
      if (series.length >= 2) {
        const primary = series[0];
        const highAlerts = [];
        const pills = [];
        for (let i = 1; i < series.length; i++) {
          const other = series[i];
          const corr = window.PrismV130.computePearsonCorrelation(primary.raw, other.raw);
          if (corr.valid) {
            const sign = corr.r >= 0 ? "+" : "";
            const rFmt = sign + fmtFr(corr.r, 2);
            pills.push('<span class="v130-corr-pill ' + (corr.highCorrelation ? "is-high" : "") + '">' + escHtml(primary.meta.label + " / " + other.meta.label) + ' : r = ' + escHtml(rFmt) + '</span>');
            if (corr.highCorrelation) {
              highAlerts.push(
                '<div class="v130-corr-warn">'
                + '<span>⚠️ <strong>Corrélation élevée (' + escHtml(primary.meta.label + " / " + other.meta.label) + ' : r = ' + escHtml(rFmt) + ')</strong> : deux positions dans le même sens cumulent presque le même risque.</span>'
                + '<button type="button" class="prism-help-btn" data-prism-help="multiAssetCorr" aria-label="Comprendre la corrélation élevée">?</button>'
                + '</div>'
              );
            }
          }
        }
        if (highAlerts.length || pills.length) {
          corrBanner.classList.remove("hidden");
          corrBanner.innerHTML = highAlerts.join("") + (pills.length ? '<div class="v130-corr-pills">' + pills.join("") + '</div>' : "");
        } else {
          corrBanner.classList.add("hidden");
          corrBanner.innerHTML = "";
        }
      } else {
        corrBanner.classList.add("hidden");
        corrBanner.innerHTML = "";
      }
    }

    if (srcEl) {
      const ms = v120State.macroSnapshot && v120State.macroSnapshot.macroSeries;
      const parts = [];
      if (v120State.multiAsset.active.btc || v120State.multiAsset.active.eth) {
        parts.push("BTC/ETH : API publique OKX (live, non affilié)");
      }
      if (v120State.multiAsset.active.nasdaq && ms && ms.nasdaq) {
        parts.push("Nasdaq : Yahoo Finance (" + ms.nasdaq.asOf + ")");
      }
      if (v120State.multiAsset.active.dxy && ms && ms.dxy) {
        parts.push("DXY : Yahoo Finance (" + ms.dxy.asOf + ")");
      }
      if (v120State.multiAsset.active.dfii10 && ms && ms.dfii10) {
        parts.push("Taux réels US 10A : FRED DFII10 (" + ms.dfii10.asOf + ")");
      }
      srcEl.textContent = "Sources publiques vérifiées : " + (parts.join(" · ") || "—");
    }
  }

  function initMultiAssetControls() {
    document.querySelectorAll("[data-ma-asset]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const key = btn.dataset.maAsset;
        const activeCount = Object.values(v120State.multiAsset.active).filter(Boolean).length;
        if (v120State.multiAsset.active[key] && activeCount <= 1) return;
        v120State.multiAsset.active[key] = !v120State.multiAsset.active[key];
        btn.classList.toggle("active", v120State.multiAsset.active[key]);
        btn.setAttribute("aria-pressed", v120State.multiAsset.active[key] ? "true" : "false");
        v120State.multiAsset.hoverIdx = null;
        renderMultiAssetChart();
      });
    });

    document.querySelectorAll("[data-ma-horizon]").forEach((btn) => {
      btn.addEventListener("click", () => {
        v120State.multiAsset.horizon = Number(btn.dataset.maHorizon) || 14;
        document.querySelectorAll("[data-ma-horizon]").forEach(b => b.classList.toggle("active", b === btn));
        v120State.multiAsset.hoverIdx = null;
        renderMultiAssetChart();
      });
    });
  }

  // -------------------------------------------------------------------------
  // HOOK & BOOTSTRAP
  // -------------------------------------------------------------------------
  window.__prismUpdateV120 = function () {
    renderSmcOverlays();
    seedRiskSimulatorFromLive(false);
    recalcRiskSimulator();
    renderPressureCard();
  };

  window.__PRISM_V120__ = {
    version: VERSION,
    computeSmcAnalysis,
    computePressureIndex,
    renderSmcOverlays,
    renderPressureCard,
    renderMultiAssetChart,
    recalcRiskSimulator,
    getState: () => v120State
  };

  function boot() {
    initHelpTooltips();
    initSmcControls();
    initRiskSimulator();
    initMultiAssetControls();
    renderPressureCard();
    loadMultiAssetData();
    setTimeout(() => {
      if (typeof window.__prismUpdateV120 === "function") window.__prismUpdateV120();
    }, 1200);
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", boot);
  } else {
    boot();
  }
})();
