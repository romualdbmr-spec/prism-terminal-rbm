/* =========================================================================
 * PRISM Terminal — Refonte UI/UX v1.4.1 (Audit UX/UI & WCAG)
 * - 4 espaces réellement autonomes en haut : Aujourd'hui · Marché · S'entraîner · Discipline
 * - Accueil Aujourd'hui épuré : Routine du jour, Prochaine annonce, Journal rapide, Ouvrir le graphique
 * - Mode Focus : 1 seul bouton Quitter Focus, panneau Discipline rétractable (fermé par défaut,
 *   barre basse discrète, ouverture auto si limite personnelle dépassée)
 * - Préférence de thème à 3 choix : Sombre / Clair / Système (prefers-color-scheme)
 * - Groupe d'actions globales discret en haut à droite (☁ Synchro · Thème · ⚙ Sync locale)
 * - Ergonomie iPhone : menu Indicateurs · X actifs ▾, 16px mini sur champs/textes, cibles >= 44px
 * ========================================================================= */
(function () {
  "use strict";

  const STORAGE_THEME_PREF_KEY = "prism_v141_theme_pref";
  const STORAGE_LEGACY_THEME_KEY = "prism_v140_theme";
  const STORAGE_SPACE_KEY = "prism_v140_space";

  const SPACES = [
    {
      id: "today",
      label: "Aujourd'hui",
      shortLabel: "Aujourd'hui",
      hint: "Routine du jour · Prochaine annonce · Journal rapide",
      tabs: ["calendar", "copilot", "prism", "controle-express"],
      defaultTab: "calendar",
      quickSubs: [
        { id: "v140QuickComp", label: "Comparateur 08h30→20h30", targetTab: "journal", scrollTo: "#jmMorningStatus" }
      ],
      icon: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41"/></svg>'
    },
    {
      id: "market",
      label: "Marché",
      shortLabel: "Marché",
      hint: "Graphique PRISM & Multi-actifs · Niveaux & biais · Dérivés · Listes",
      tabs: ["prism", "observatoire", "lotb", "deriv", "lists", "controle-express"],
      defaultTab: "prism",
      quickSubs: [],
      icon: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 3v18h18"/><path d="m19 9-5 5-4-4-3 3"/></svg>'
    },
    {
      id: "train",
      label: "S'entraîner",
      shortLabel: "S'entraîner",
      hint: "Entraînement à froid · Simulateur frais & glissement · Performance",
      tabs: ["perf", "observatoire", "prism", "controle-express"],
      defaultTab: "perf",
      quickSubs: [
        { id: "v140QuickFee", label: "Frais & glissement", targetTab: "prism", scrollTo: "#rsSlipNum" }
      ],
      icon: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="5"/><circle cx="12" cy="12" r="1.5"/></svg>'
    },
    {
      id: "discipline",
      label: "Discipline",
      shortLabel: "Discipline",
      hint: "Garde-fou · Pause 15 min · Journal · Mes setups & Analyses",
      tabs: ["guard", "journal", "setups", "analyses", "controle-express"],
      defaultTab: "guard",
      quickSubs: [],
      icon: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/><path d="m9 12 2 2 4-4"/></svg>'
    }
  ];

  const stateV140 = {
    space: "today",
    focus: false,
    focusDrawerOpen: false,
    prevSpace: "market",
    prevTab: "prism",
    prevChecklistHidden: false,
    themePref: "dark" // "dark" | "light" | "system"
  };

  function safeGet(key, fallback) {
    try {
      const v = localStorage.getItem(key);
      return v !== null ? v : fallback;
    } catch (_) {
      return fallback;
    }
  }

  function safeSet(key, value) {
    try {
      localStorage.setItem(key, value);
    } catch (_) {}
  }

  function getParisTimeShort() {
    try {
      return new Intl.DateTimeFormat("fr-FR", {
        timeZone: "Europe/Paris",
        day: "2-digit",
        month: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
        hour12: false
      }).format(new Date()) + " Paris";
    } catch (_) {
      return new Date().toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" });
    }
  }

  // =========================================================================
  // THÈME 3 CHOIX : SOMBRE / CLAIR / SYSTÈME
  // =========================================================================
  const colorSchemeMQ = window.matchMedia ? window.matchMedia("(prefers-color-scheme: light)") : null;

  function resolveEffectiveTheme(pref) {
    if (pref === "light") return "light";
    if (pref === "dark") return "dark";
    return colorSchemeMQ && colorSchemeMQ.matches ? "light" : "dark";
  }

  function applyThemePref(pref) {
    const valid = ["dark", "light", "system"].includes(pref) ? pref : "dark";
    stateV140.themePref = valid;
    safeSet(STORAGE_THEME_PREF_KEY, valid);

    const effective = resolveEffectiveTheme(valid);
    safeSet(STORAGE_LEGACY_THEME_KEY, effective);

    if (typeof window.PRISM_SET_THEME === "function") {
      window.PRISM_SET_THEME(effective);
    } else {
      document.documentElement.setAttribute("data-theme", effective);
    }

    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) {
      meta.setAttribute("content", effective === "light" ? "#F5F7FA" : "#0B1018");
    }

    document.querySelectorAll("[data-v141-theme-opt]").forEach((btn) => {
      const active = btn.dataset.v141ThemeOpt === valid;
      btn.classList.toggle("active", active);
      btn.setAttribute("aria-pressed", active ? "true" : "false");
    });

    const themeIconMap = { dark: "☾", light: "☀", system: "◐" };
    const themeLblMap = { dark: "Sombre", light: "Clair", system: "Système" };
    document.querySelectorAll(".v141-theme-cycle-btn").forEach((b) => {
      b.textContent = themeIconMap[valid] + " " + themeLblMap[valid];
      b.setAttribute("aria-label", "Thème actuel : " + themeLblMap[valid] + " (cliquer pour changer)");
    });
  }

  function clickSideTab(tabName) {
    const btn = document.querySelector('.side-tab[data-tab="' + tabName + '"]');
    if (btn) btn.click();
  }

  function updateChecklistVisibility(show) {
    const bar = document.getElementById("morningChecklistBar");
    if (!bar) return;
    bar.classList.toggle("hidden", !show);
    const mcPill = document.getElementById("v140McQuickPill");
    if (mcPill) {
      mcPill.setAttribute("aria-expanded", show ? "true" : "false");
    }
  }

  function updateColdTrainVisibility(show) {
    const panel = document.getElementById("coldTrainPanel");
    if (!panel) return;
    const isHidden = panel.classList.contains("hidden");
    if (show && isHidden) {
      const tgl = document.getElementById("coldTrainToggleBtn");
      if (tgl) tgl.click();
      else panel.classList.remove("hidden");
    } else if (!show && !isHidden) {
      const tgl = document.getElementById("coldTrainToggleBtn");
      if (tgl) tgl.click();
      else panel.classList.add("hidden");
      const srcBar = document.getElementById("v130AssetSourceBar");
      if (srcBar && /Entraînement à froid/i.test(srcBar.textContent || "")) {
        srcBar.classList.add("hidden");
      }
    }
  }

  // =========================================================================
  // ACCUEIL AUJOURD'HUI ÉPURÉ (Routine + Prochaine annonce + Journal + Graphique)
  // =========================================================================
  function buildTodayHome() {
    if (document.getElementById("v141TodayHome")) return;
    const workspace = document.querySelector(".workspace");
    if (!workspace) return;

    const section = document.createElement("section");
    section.id = "v141TodayHome";
    section.className = "v141-today-home";
    section.setAttribute("aria-label", "Accueil Aujourd'hui");

    // Header
    const head = document.createElement("div");
    head.className = "v141-today-head";
    const titleWrap = document.createElement("div");
    const h1 = document.createElement("h1");
    h1.className = "v141-today-title";
    h1.textContent = "Aujourd'hui";
    const sub = document.createElement("p");
    sub.className = "v141-today-sub";
    sub.id = "v141TodayDateSub";
    sub.textContent = "Préparation quotidienne · Aucun signal automatique";
    titleWrap.appendChild(h1);
    titleWrap.appendChild(sub);

    const openChartBtn = document.createElement("button");
    openChartBtn.type = "button";
    openChartBtn.id = "v141OpenChartBtn";
    openChartBtn.className = "v141-open-chart-btn";
    openChartBtn.textContent = "Ouvrir le graphique →";
    openChartBtn.addEventListener("click", () => applySpace("market"));

    head.appendChild(titleWrap);
    head.appendChild(openChartBtn);
    section.appendChild(head);

    // Slot for Morning Checklist (moved cleanly inside Today or kept right above)
    const routineSlot = document.createElement("div");
    routineSlot.id = "v141RoutineSlot";
    routineSlot.className = "v141-routine-slot";
    section.appendChild(routineSlot);

    // 2-column grid for Prochaine annonce + Journal rapide
    const grid = document.createElement("div");
    grid.className = "v141-today-grid";

    // Card 1: Prochaine annonce macro
    const macroCard = document.createElement("div");
    macroCard.className = "card v141-today-card";
    macroCard.id = "v141TodayMacroCard";
    const macroHead = document.createElement("div");
    macroHead.className = "card-head";
    const macroH2 = document.createElement("h2");
    macroH2.textContent = "Prochaine annonce macro";
    const macroBadge = document.createElement("span");
    macroBadge.id = "v141TodayMacroBadge";
    macroBadge.className = "status-tag neutral";
    macroBadge.textContent = "Calendrier officiel";
    macroHead.appendChild(macroH2);
    macroHead.appendChild(macroBadge);

    const macroBody = document.createElement("p");
    macroBody.id = "v141TodayNextMacroText";
    macroBody.className = "v141-today-card-body";
    macroBody.textContent = "Chargement du calendrier macro…";

    const macroActions = document.createElement("div");
    macroActions.className = "v141-today-card-actions";

    const addCalBtn = document.createElement("button");
    addCalBtn.type = "button";
    addCalBtn.id = "v141TodayAddCalBtn";
    addCalBtn.className = "btn-mini";
    addCalBtn.textContent = "+ Ajouter au calendrier";
    addCalBtn.addEventListener("click", () => {
      const form = document.getElementById("v130EconAddForm");
      const toggle = document.getElementById("v141ToggleEconAddBtn");
      const calPane = document.getElementById("tab-calendar");
      clickSideTab("calendar");
      if (form && form.classList.contains("hidden") && toggle) {
        toggle.click();
      }
      if (calPane) calPane.scrollIntoView({ behavior: "smooth", block: "start" });
    });

    const seeCalBtn = document.createElement("button");
    seeCalBtn.type = "button";
    seeCalBtn.className = "btn-mini";
    seeCalBtn.textContent = "Voir le calendrier";
    seeCalBtn.addEventListener("click", () => {
      clickSideTab("calendar");
      const calCard = document.getElementById("v130EconCard");
      if (calCard) calCard.scrollIntoView({ behavior: "smooth", block: "start" });
    });

    macroActions.appendChild(addCalBtn);
    macroActions.appendChild(seeCalBtn);
    macroCard.appendChild(macroHead);
    macroCard.appendChild(macroBody);
    macroCard.appendChild(macroActions);

    // Card 2: Journal rapide
    const journalCard = document.createElement("div");
    journalCard.className = "card v141-today-card";
    journalCard.id = "v141TodayJournalCard";
    const jHead = document.createElement("div");
    jHead.className = "card-head";
    const jH2 = document.createElement("h2");
    jH2.textContent = "Journal de discipline";
    const jSyncPill = document.createElement("span");
    jSyncPill.id = "v141TodaySyncPill";
    jSyncPill.className = "badge v141-sync-pill";
    jSyncPill.dataset.syncState = "local";
    jSyncPill.textContent = "Sur cet appareil uniquement";
    jHead.appendChild(jH2);
    jHead.appendChild(jSyncPill);

    const jBody = document.createElement("p");
    jBody.id = "v141TodayJournalText";
    jBody.className = "v141-today-card-body";
    jBody.textContent = "Consigne ton contexte, tes règles du jour ou une observation à froid.";

    const jActions = document.createElement("div");
    jActions.className = "v141-today-card-actions";
    const addNoteBtn = document.createElement("button");
    addNoteBtn.type = "button";
    addNoteBtn.id = "v141TodayAddNoteBtn";
    addNoteBtn.className = "btn-mini primary";
    addNoteBtn.textContent = "+ Ajouter une note";
    addNoteBtn.addEventListener("click", () => {
      openJournalPrefilled(false);
    });
    const openDiscBtn = document.createElement("button");
    openDiscBtn.type = "button";
    openDiscBtn.className = "btn-mini";
    openDiscBtn.textContent = "Ouvrir Discipline";
    openDiscBtn.addEventListener("click", () => applySpace("discipline"));

    jActions.appendChild(addNoteBtn);
    jActions.appendChild(openDiscBtn);
    journalCard.appendChild(jHead);
    journalCard.appendChild(jBody);
    journalCard.appendChild(jActions);

    grid.appendChild(macroCard);
    grid.appendChild(journalCard);
    section.appendChild(grid);

    workspace.parentNode.insertBefore(section, workspace);
  }

  function refreshTodaySummary() {
    const dateSub = document.getElementById("v141TodayDateSub");
    if (dateSub) {
      try {
        const dStr = new Intl.DateTimeFormat("fr-FR", {
          timeZone: "Europe/Paris",
          weekday: "long",
          day: "numeric",
          month: "long",
          year: "numeric"
        }).format(new Date());
        dateSub.textContent = dStr.charAt(0).toUpperCase() + dStr.slice(1) + " · Routine & préparation personnelle";
      } catch (_) {}
    }

    // Next macro event preview from #v130EconList
    const nextMacroEl = document.getElementById("v141TodayNextMacroText");
    const nextMacroBadge = document.getElementById("v141TodayMacroBadge");
    if (nextMacroEl) {
      const firstRow = document.querySelector("#v130EconList .econ-item, #v130EconList .v130-econ-item, #v130EconList > div");
      const alertBadge = document.getElementById("v130EconAlertBadge");
      if (firstRow && (firstRow.innerText || firstRow.textContent)) {
        const cleanParts = (firstRow.innerText || firstRow.textContent).split(/\n+/).map((x) => x.trim()).filter(Boolean);
        nextMacroEl.textContent = cleanParts.join(" · ").slice(0, 200);
      } else {
        nextMacroEl.textContent = "Aucune annonce majeure imminente détectée dans le calendrier chargé.";
      }
      if (nextMacroBadge && alertBadge) {
        nextMacroBadge.textContent = (alertBadge.textContent || "Calendrier officiel").trim();
      }
    }

    // Journal count preview
    const jText = document.getElementById("v141TodayJournalText");
    const jCount = document.getElementById("journalCountBadge");
    if (jText && jCount) {
      const n = parseInt(jCount.textContent || "0", 10) || 0;
      jText.textContent = n > 0
        ? (n + " entrée(s) dans ton journal local. Ajoute une note de préparation ou une observation.")
        : "Aucune note aujourd'hui. Commence par consigner ton contexte ou tes règles du jour.";
    }

    if (window.PrismCloudSync && typeof window.PrismCloudSync.refreshSyncBadges === "function") {
      window.PrismCloudSync.refreshSyncBadges();
    }
  }

  // =========================================================================
  // OBSERVATION PRÉ-REMPLIE (SANS ENREGISTREMENT AUTOMATIQUE)
  // =========================================================================
  function openJournalPrefilled(withMarketContext) {
    if (stateV140.focus) setFocusMode(false);
    applySpace("discipline");
    clickSideTab("journal");

    const jAction = document.getElementById("jAction");
    const jSide = document.getElementById("jSide");
    const jReason = document.getElementById("jReason");

    if (jAction) jAction.value = "Observation";
    if (jSide) jSide.value = "NEUTRE";

    if (withMarketContext && jReason) {
      const activeAssetBtn = document.querySelector("#assetPills .pill.active, #nonCryptoAssetPills .pill.active");
      const asset = activeAssetBtn ? (activeAssetBtn.dataset.inst || activeAssetBtn.textContent || "BTC").trim() : "BTC-USDT-SWAP";
      const activeTfBtn = document.querySelector("#tfPills .pill.active");
      const tf = activeTfBtn ? (activeTfBtn.dataset.tf || activeTfBtn.textContent || "15m").trim() : "15m";
      const livePxEl = document.getElementById("livePrice");
      const px = livePxEl ? (livePxEl.textContent || "—").trim() : "—";
      const stamp = getParisTimeShort();
      const prefix = "[Observation · " + asset + " · " + tf + " · Prix " + px + " · " + stamp + "] ";
      jReason.value = prefix;
    }

    if (jReason) {
      setTimeout(() => {
        jReason.scrollIntoView({ behavior: "smooth", block: "center" });
        jReason.focus();
        if (typeof jReason.setSelectionRange === "function") {
          const len = jReason.value.length;
          jReason.setSelectionRange(len, len);
        }
      }, 90);
    }
  }

  // =========================================================================
  // NAVIGATION DES 4 ESPACES
  // =========================================================================
  function applySpace(spaceId, opts) {
    const options = opts || {};
    const cfg = SPACES.find((s) => s.id === spaceId) || SPACES[0];
    stateV140.space = cfg.id;
    safeSet(STORAGE_SPACE_KEY, cfg.id);

    document.body.classList.remove(
      "v141-space-today",
      "v141-space-market",
      "v141-space-train",
      "v141-space-discipline"
    );
    document.body.classList.add("v141-space-" + cfg.id);

    // 1. Mettre à jour les boutons d'espace (desktop + mobile)
    document.querySelectorAll(".v140-space-btn, .v140-mnav-btn").forEach((b) => {
      const active = b.dataset.space === cfg.id;
      b.classList.toggle("active", active);
      b.setAttribute("aria-current", active ? "page" : "false");
    });

    const hintEl = document.getElementById("v140SpaceHint");
    if (hintEl) hintEl.textContent = cfg.hint;

    // 2. Filtrer les sous-onglets de la sidebar
    const allowed = new Set(cfg.tabs);
    document.querySelectorAll(".side-tab").forEach((t) => {
      t.classList.toggle("v140-sub-hidden", !allowed.has(t.dataset.tab));
    });

    // 3. Injecter / afficher les raccourcis rapides de l'espace actif
    const sideTabsNav = document.querySelector(".side-tabs");
    if (sideTabsNav) {
      sideTabsNav.querySelectorAll(".v140-quick-sub").forEach((el) => el.remove());
      cfg.quickSubs.forEach((qs) => {
        const btn = document.createElement("button");
        btn.type = "button";
        btn.id = qs.id;
        btn.className = "v140-quick-sub";
        btn.textContent = qs.label;
        btn.addEventListener("click", () => {
          sideTabsNav.querySelectorAll(".v140-quick-sub").forEach((q) => q.classList.remove("active"));
          btn.classList.add("active");
          clickSideTab(qs.targetTab);
          if (qs.scrollTo) {
            setTimeout(() => {
              const target = document.querySelector(qs.scrollTo);
              if (target) {
                const card = target.closest(".card, .v130-mirror-card") || target;
                card.scrollIntoView({ behavior: "smooth", block: "start" });
              }
            }, 60);
          }
        });
        sideTabsNav.appendChild(btn);
      });
    }

    // 4. Activer l'onglet par défaut de l'espace lors d'un changement d'espace
    if (!options.keepTab) {
      clickSideTab(cfg.defaultTab);
    }

    // 5. Adapter les bandeaux contextuels selon l'espace (hors Mode Focus)
    if (!stateV140.focus) {
      const sessionsBar = document.getElementById("v130WorldSessionsBar");
      if (sessionsBar) {
        sessionsBar.style.display = cfg.id === "market" ? "" : "none";
      }
      const mcBar = document.getElementById("morningChecklistBar");
      const routineSlot = document.getElementById("v141RoutineSlot");
      const appShell = document.getElementById("app");
      if (mcBar && routineSlot && appShell) {
        if (cfg.id === "today") {
          if (mcBar.parentNode !== routineSlot) routineSlot.appendChild(mcBar);
          updateChecklistVisibility(true);
        } else {
          if (mcBar.parentNode === routineSlot) {
            const cold = document.getElementById("coldTrainPanel");
            if (cold && cold.parentNode) cold.parentNode.insertBefore(mcBar, cold);
          }
          updateChecklistVisibility(false);
        }
      } else {
        updateChecklistVisibility(cfg.id === "today");
      }
      updateColdTrainVisibility(cfg.id === "train");
    }

    if (cfg.id === "today") {
      refreshTodaySummary();
    }

    setTimeout(() => window.dispatchEvent(new Event("resize")), 80);
  }

  // =========================================================================
  // MODE FOCUS (1 seul Quitter Focus + Panneau Discipline rétractable)
  // =========================================================================
  function isPersonalLimitExceeded() {
    const doneBanner = document.getElementById("guardSessionDoneBanner");
    if (doneBanner && !doneBanner.classList.contains("hidden")) return true;
    const lockBanner = document.getElementById("guardLockBanner");
    if (lockBanner && !lockBanner.classList.contains("hidden")) return true;
    const statusBadge = document.getElementById("guardDailyStatusBadge") || document.getElementById("guardStatusBadge");
    if (statusBadge && /bloqué|limite|dépassé|pause|terminée/i.test(statusBadge.textContent || "")) return true;
    return false;
  }

  function setFocusDrawer(open) {
    stateV140.focusDrawerOpen = Boolean(open);
    document.body.classList.toggle("v141-focus-drawer-open", stateV140.focusDrawerOpen);
    const toggleBtn = document.getElementById("v141FocusGuardToggle");
    if (toggleBtn) {
      toggleBtn.setAttribute("aria-expanded", stateV140.focusDrawerOpen ? "true" : "false");
      toggleBtn.classList.toggle("active", stateV140.focusDrawerOpen);
    }
    setTimeout(() => window.dispatchEvent(new Event("resize")), 90);
  }

  function setFocusMode(enable) {
    const focusBtn = document.getElementById("v140FocusBtn");
    if (enable && !stateV140.focus) {
      stateV140.prevSpace = stateV140.space;
      stateV140.prevTab = document.querySelector(".side-tab.active")?.dataset?.tab || "prism";
      const mcBar = document.getElementById("morningChecklistBar");
      stateV140.prevChecklistHidden = mcBar ? mcBar.classList.contains("hidden") : true;

      // S'assurer que morningChecklistBar est hors routineSlot
      if (mcBar && mcBar.parentNode && mcBar.parentNode.id === "v141RoutineSlot") {
        const cold = document.getElementById("coldTrainPanel");
        if (cold && cold.parentNode) cold.parentNode.insertBefore(mcBar, cold);
      }

      stateV140.focus = true;
      document.body.classList.add("v140-focus-mode");
      updateChecklistVisibility(false);
      clickSideTab("guard");

      // Panneau latéral fermé par défaut en Focus, ouvert auto si limite dépassée
      setFocusDrawer(isPersonalLimitExceeded());

      if (focusBtn) {
        focusBtn.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M18 6 6 18M6 6l12 12"/></svg><span>Quitter Focus</span>';
        focusBtn.setAttribute("aria-pressed", "true");
      }
    } else if (!enable && stateV140.focus) {
      stateV140.focus = false;
      stateV140.focusDrawerOpen = false;
      document.body.classList.remove("v140-focus-mode", "v141-focus-drawer-open");
      if (focusBtn) {
        focusBtn.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="7"/><circle cx="12" cy="12" r="2"/></svg><span>Focus</span>';
        focusBtn.setAttribute("aria-pressed", "false");
      }
      applySpace(stateV140.prevSpace === "today" ? "market" : stateV140.prevSpace, { keepTab: true });
      clickSideTab(stateV140.prevTab);
    }
    setTimeout(() => window.dispatchEvent(new Event("resize")), 90);
  }

  // =========================================================================
  // MENU INDICATEURS MOBILE (Indicateurs · X actifs ▾)
  // =========================================================================
  function initMobileIndicatorsDropdown() {
    const toolbar = document.querySelector(".chart-toolbar");
    const layerToggles = document.getElementById("layerToggles");
    if (!toolbar || !layerToggles || document.getElementById("v141MobileIndBtn")) return;

    const btn = document.createElement("button");
    btn.type = "button";
    btn.id = "v141MobileIndBtn";
    btn.className = "v141-mobile-ind-btn";
    btn.setAttribute("aria-expanded", "false");

    function updateCount() {
      const checks = document.querySelectorAll('#layerToggles input[type="checkbox"], #smcLayerBar input[type="checkbox"]');
      let activeCount = 0;
      checks.forEach((c) => { if (c.checked) activeCount++; });
      const expanded = btn.getAttribute("aria-expanded") === "true";
      btn.textContent = "Indicateurs · " + activeCount + " actifs " + (expanded ? "▴" : "▾");
    }

    btn.addEventListener("click", () => {
      const willOpen = !document.body.classList.contains("v141-ind-panel-open");
      document.body.classList.toggle("v141-ind-panel-open", willOpen);
      btn.setAttribute("aria-expanded", willOpen ? "true" : "false");
      updateCount();
    });

    document.querySelectorAll('#layerToggles input[type="checkbox"], #smcLayerBar input[type="checkbox"]').forEach((c) => {
      c.addEventListener("change", updateCount);
    });

    toolbar.insertBefore(btn, layerToggles);
    updateCount();
  }

  // =========================================================================
  // GROUPE D'ACTIONS GLOBALES DISCRET (☁ Synchro · Thème 3 choix · ⚙ Sync locale)
  // =========================================================================
  function buildGlobalActionsGroup() {
    const wrap = document.createElement("div");
    wrap.className = "v141-global-actions";
    wrap.setAttribute("aria-label", "Actions globales");

    // 1. Bouton Cloud Sync discret + popover
    const cloudWrap = document.createElement("div");
    cloudWrap.className = "v141-cloud-wrap";

    const cloudBtn = document.createElement("button");
    cloudBtn.type = "button";
    cloudBtn.id = "v141CloudHeaderBtn";
    cloudBtn.className = "v141-icon-btn";
    cloudBtn.dataset.syncState = "local";
    cloudBtn.title = "Synchronisation cloud du journal";
    cloudBtn.setAttribute("aria-expanded", "false");
    cloudBtn.setAttribute("aria-label", "État de synchronisation cloud");
    cloudBtn.innerHTML = '<span aria-hidden="true">☁</span><span class="v141-cloud-badge"></span>';

    const popover = document.createElement("div");
    popover.id = "v141CloudPopover";
    popover.className = "v141-cloud-popover hidden";
    popover.setAttribute("role", "dialog");
    popover.setAttribute("aria-label", "Synchronisation du journal");

    const popHead = document.createElement("div");
    popHead.className = "v141-pop-head";
    const popTitle = document.createElement("strong");
    popTitle.id = "v141CloudPopoverStatus";
    popTitle.textContent = "Sur cet appareil uniquement";
    popHead.appendChild(popTitle);

    const popDetail = document.createElement("p");
    popDetail.id = "v141CloudPopoverDetail";
    popDetail.className = "v141-pop-detail";
    popDetail.textContent = "Tes entrées restent enregistrées localement sur cet appareil.";

    const popBtns = document.createElement("div");
    popBtns.className = "v141-pop-btns";

    const syncNowBtn = document.createElement("button");
    syncNowBtn.type = "button";
    syncNowBtn.className = "btn-mini primary";
    syncNowBtn.textContent = "Synchroniser maintenant";
    syncNowBtn.addEventListener("click", () => {
      const realBtn = document.getElementById("prismCloudSyncBtn");
      if (realBtn) realBtn.click();
    });

    const settingsBtn = document.createElement("button");
    settingsBtn.type = "button";
    settingsBtn.className = "btn-mini";
    settingsBtn.textContent = "Paramètres de synchro";
    settingsBtn.addEventListener("click", () => {
      popover.classList.add("hidden");
      cloudBtn.setAttribute("aria-expanded", "false");
      if (stateV140.focus) setFocusMode(false);
      applySpace("discipline");
      clickSideTab("journal");
      setTimeout(() => {
        const card = document.getElementById("prismCloudSyncCard");
        if (card) card.scrollIntoView({ behavior: "smooth", block: "center" });
      }, 90);
    });

    popBtns.appendChild(syncNowBtn);
    popBtns.appendChild(settingsBtn);
    popover.appendChild(popHead);
    popover.appendChild(popDetail);
    popover.appendChild(popBtns);

    cloudBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      const willOpen = popover.classList.contains("hidden");
      popover.classList.toggle("hidden", !willOpen);
      cloudBtn.setAttribute("aria-expanded", willOpen ? "true" : "false");
    });

    document.addEventListener("click", (e) => {
      if (!cloudWrap.contains(e.target) && !popover.classList.contains("hidden")) {
        popover.classList.add("hidden");
        cloudBtn.setAttribute("aria-expanded", "false");
      }
    });

    cloudWrap.appendChild(cloudBtn);
    cloudWrap.appendChild(popover);

    // 2. Sélecteur de thème 3 choix : Sombre / Clair / Système
    const themeSeg = document.createElement("div");
    themeSeg.className = "v141-theme-seg";
    themeSeg.setAttribute("role", "group");
    themeSeg.setAttribute("aria-label", "Préférence de thème");

    [
      { id: "dark", label: "☾", title: "Mode Sombre (Obsidienne)" },
      { id: "light", label: "☀", title: "Mode Clair" },
      { id: "system", label: "◐", title: "Suivre le système" }
    ].forEach((opt) => {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "v141-theme-opt";
      b.dataset.v141ThemeOpt = opt.id;
      b.title = opt.title;
      b.setAttribute("aria-label", opt.title);
      b.textContent = opt.label;
      b.addEventListener("click", () => applyThemePref(opt.id));
      themeSeg.appendChild(b);
    });

    // 3. Réglages / Sync QR locale (déclenche la modale #syncModal existante)
    const qrBtn = document.createElement("button");
    qrBtn.type = "button";
    qrBtn.id = "v141LocalSyncBtn";
    qrBtn.className = "v141-icon-btn";
    qrBtn.title = "Synchronisation locale iPad ↔ iPhone (QR code) & réglages";
    qrBtn.setAttribute("aria-label", "Synchronisation locale par QR code");
    qrBtn.textContent = "⚙";
    qrBtn.addEventListener("click", () => {
      const origBtn = document.getElementById("syncModalBtn");
      if (origBtn) origBtn.click();
    });

    wrap.appendChild(cloudWrap);
    wrap.appendChild(themeSeg);
    wrap.appendChild(qrBtn);
    return wrap;
  }

  // =========================================================================
  // INITIALISATION PRINCIPALE v1.4.1
  // =========================================================================
  function initUIv140() {
    const appShell = document.getElementById("app");
    const topbar = document.querySelector(".topbar");
    const statusGroup = document.querySelector(".status-group");
    if (!appShell || !topbar || !statusGroup) return;

    // 1. Bouton Mode Focus dans la barre Marché (unique bouton Quitter Focus)
    const focusBtn = document.createElement("button");
    focusBtn.type = "button";
    focusBtn.id = "v140FocusBtn";
    focusBtn.className = "v140-focus-btn";
    focusBtn.title = "Mode Focus : graphique plein écran + panneau Garde-fou rétractable";
    focusBtn.setAttribute("aria-pressed", "false");
    focusBtn.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="7"/><circle cx="12" cy="12" r="2"/></svg><span>Focus</span>';
    focusBtn.addEventListener("click", () => setFocusMode(!stateV140.focus));
    statusGroup.appendChild(focusBtn);

    // 2. Barre principale des 4 grands espaces TOUT EN HAUT (avant .topbar)
    const spaceBar = document.createElement("div");
    spaceBar.id = "v140SpaceBar";
    spaceBar.className = "v140-space-bar";

    const brandMini = document.createElement("div");
    brandMini.className = "v141-space-brand";
    brandMini.innerHTML = '<img src="logo-prism.svg" alt="" width="24" height="24"><span>PRISM <strong>v2.1</strong></span>';

    const spacesNav = document.createElement("nav");
    spacesNav.className = "v140-spaces-nav";
    spacesNav.setAttribute("aria-label", "Espaces PRISM");
    spacesNav.innerHTML = SPACES.map(
      (s) =>
        '<button type="button" class="v140-space-btn" data-space="' +
        s.id +
        '">' +
        s.icon +
        "<span>" +
        s.label +
        "</span></button>"
    ).join("");

    const spaceRight = document.createElement("div");
    spaceRight.className = "v140-space-meta";
    const hintSpan = document.createElement("span");
    hintSpan.id = "v140SpaceHint";
    hintSpan.className = "v140-space-hint";
    spaceRight.appendChild(hintSpan);
    spaceRight.appendChild(buildGlobalActionsGroup());

    spaceBar.appendChild(brandMini);
    spaceBar.appendChild(spacesNav);
    spaceBar.appendChild(spaceRight);

    appShell.insertBefore(spaceBar, topbar);

    // 3. En-tête mobile compact (logo + cycle thème + cloud + QR)
    const mobHeader = document.createElement("div");
    mobHeader.id = "v141MobileHeader";
    mobHeader.className = "v141-mobile-header";
    const mobLeft = document.createElement("div");
    mobLeft.className = "v141-mob-brand";
    mobLeft.innerHTML = '<img src="logo-prism.svg" alt="PRISM" width="26" height="26"><span>PRISM Terminal</span>';
    const mobRight = document.createElement("div");
    mobRight.className = "v141-mob-actions";
    const mobThemeBtn = document.createElement("button");
    mobThemeBtn.type = "button";
    mobThemeBtn.className = "btn-mini v141-theme-cycle-btn";
    mobThemeBtn.addEventListener("click", () => {
      const order = ["dark", "light", "system"];
      const next = order[(order.indexOf(stateV140.themePref) + 1) % order.length];
      applyThemePref(next);
    });
    const mobSyncBtn = document.createElement("button");
    mobSyncBtn.type = "button";
    mobSyncBtn.className = "btn-mini";
    mobSyncBtn.setAttribute("aria-label", "Synchronisation journal");
    mobSyncBtn.textContent = "☁";
    mobSyncBtn.addEventListener("click", () => {
      applySpace("discipline");
      clickSideTab("journal");
    });
    mobRight.appendChild(mobSyncBtn);
    mobRight.appendChild(mobThemeBtn);
    mobHeader.appendChild(mobLeft);
    mobHeader.appendChild(mobRight);
    appShell.insertBefore(mobHeader, topbar);

    // 4. Construire l'accueil Aujourd'hui épuré
    buildTodayHome();

    // 5. Bandeau du panneau Discipline rétractable en Mode Focus (SANS doublon Quitter Focus)
    const sidebar = document.querySelector(".sidebar");
    if (sidebar) {
      const focusBanner = document.createElement("div");
      focusBanner.className = "v140-focus-banner";
      const banTitle = document.createElement("span");
      banTitle.textContent = "Garde-fou · Discipline";
      const closeDrawerBtn = document.createElement("button");
      closeDrawerBtn.type = "button";
      closeDrawerBtn.id = "v141CloseFocusDrawer";
      closeDrawerBtn.className = "btn-mini";
      closeDrawerBtn.textContent = "✕ Replier";
      closeDrawerBtn.addEventListener("click", () => setFocusDrawer(false));
      focusBanner.appendChild(banTitle);
      focusBanner.appendChild(closeDrawerBtn);
      sidebar.insertBefore(focusBanner, sidebar.firstChild);
    }

    // 6. Barre basse discrète du Mode Focus (Garde-fous actifs · + Observation)
    const focusDock = document.createElement("div");
    focusDock.id = "v141FocusDock";
    focusDock.className = "v141-focus-dock";
    focusDock.setAttribute("aria-label", "Commandes rapides Mode Focus");

    const guardToggle = document.createElement("button");
    guardToggle.type = "button";
    guardToggle.id = "v141FocusGuardToggle";
    guardToggle.className = "v141-focus-dock-btn";
    guardToggle.setAttribute("aria-expanded", "false");
    guardToggle.textContent = "🛡 Garde-fous actifs";
    guardToggle.addEventListener("click", () => setFocusDrawer(!stateV140.focusDrawerOpen));

    const focusObsBtn = document.createElement("button");
    focusObsBtn.type = "button";
    focusObsBtn.id = "v141FocusObsBtn";
    focusObsBtn.className = "v141-focus-dock-btn";
    focusObsBtn.textContent = "+ Observation";
    focusObsBtn.addEventListener("click", () => openJournalPrefilled(true));

    const focusPauseBtn = document.createElement("button");
    focusPauseBtn.type = "button";
    focusPauseBtn.id = "v141FocusPauseBtn";
    focusPauseBtn.className = "v141-focus-dock-btn v141-pause-btn";
    focusPauseBtn.title = "Déclencher ou ouvrir la pause de décompression (15 min)";
    focusPauseBtn.textContent = "⏸ Pause";
    focusPauseBtn.addEventListener("click", () => {
      setFocusDrawer(true);
      clickSideTab("guard");
      const stopBtn = document.getElementById("guardStopHitBtn");
      const cdBox = document.getElementById("guardCooldownBox");
      if (cdBox && cdBox.classList.contains("hidden") && stopBtn) {
        stopBtn.click();
      }
      setTimeout(() => {
        const card = document.getElementById("guardDailyCard");
        if (card) card.scrollIntoView({ behavior: "smooth", block: "start" });
      }, 60);
    });

    focusDock.appendChild(guardToggle);
    focusDock.appendChild(focusPauseBtn);
    focusDock.appendChild(focusObsBtn);
    document.body.appendChild(focusDock);

    const doneBanner = document.getElementById("guardSessionDoneBanner");
    if (doneBanner && typeof MutationObserver !== "undefined") {
      const doneObs = new MutationObserver(() => {
        if (stateV140.focus && isPersonalLimitExceeded() && !stateV140.focusDrawerOpen) {
          setFocusDrawer(true);
        }
      });
      doneObs.observe(doneBanner, { attributes: true, attributeFilter: ["class"] });
    }

    // Observer auto-ouverture du panneau Focus si une limite personnelle est dépassée
    const lockBanner = document.getElementById("guardLockBanner");
    if (lockBanner && typeof MutationObserver !== "undefined") {
      const lockObs = new MutationObserver(() => {
        if (stateV140.focus && isPersonalLimitExceeded() && !stateV140.focusDrawerOpen) {
          setFocusDrawer(true);
        }
      });
      lockObs.observe(lockBanner, { attributes: true, attributeFilter: ["class"] });
    }

    // 7. Bouton "+ Consigner une observation" dans Marché
    const mktNoteBtn = document.getElementById("v141MarketNoteBtn");
    if (mktNoteBtn) {
      mktNoteBtn.addEventListener("click", () => openJournalPrefilled(true));
    }

    // 8. Menu mobile Indicateurs · X actifs ▾
    initMobileIndicatorsDropdown();

    // 9. Barre de navigation mobile fixe en bas (<= 768px)
    const mobileNav = document.createElement("nav");
    mobileNav.id = "v140MobileNav";
    mobileNav.className = "v140-mobile-nav";
    mobileNav.setAttribute("aria-label", "Navigation principale mobile");
    mobileNav.innerHTML = SPACES.map(
      (s) =>
        '<button type="button" class="v140-mnav-btn" data-space="' +
        s.id +
        '">' +
        s.icon +
        "<span>" +
        s.shortLabel +
        "</span></button>"
    ).join("");
    document.body.appendChild(mobileNav);

    // 10. Écouteurs des 4 espaces (desktop + mobile)
    document.querySelectorAll(".v140-space-btn, .v140-mnav-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        if (stateV140.focus) setFocusMode(false);
        applySpace(btn.dataset.space);
      });
    });

    // Retirer l'état actif des quick-subs si un vrai side-tab est cliqué
    document.querySelectorAll(".side-tab").forEach((tabBtn) => {
      tabBtn.addEventListener("click", () => {
        document.querySelectorAll(".v140-quick-sub").forEach((q) => q.classList.remove("active"));
      });
    });

    // Touche Escape pour quitter le Mode Focus
    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape" && stateV140.focus) {
        setFocusMode(false);
      }
    });

    // 11. Initialiser le thème 3 choix (Sombre / Clair / Système)
    const savedPref = safeGet(STORAGE_THEME_PREF_KEY, null) || safeGet(STORAGE_LEGACY_THEME_KEY, "dark");
    applyThemePref(savedPref);
    if (colorSchemeMQ && typeof colorSchemeMQ.addEventListener === "function") {
      colorSchemeMQ.addEventListener("change", () => {
        if (stateV140.themePref === "system") applyThemePref("system");
      });
    }

    // 12. Espace initial : Aujourd'hui (ou dernier espace sauvegardé)
    const initialSpace = safeGet(STORAGE_SPACE_KEY, "today");
    applySpace(SPACES.some((s) => s.id === initialSpace) ? initialSpace : "today");

    // Rafraîchir le résumé Aujourd'hui une fois les scripts macro/journal chargés
    setTimeout(refreshTodaySummary, 350);

    // Exposer un hook propre sur window
    window.PRISM_UI_V140 = {
      applySpace,
      setFocusMode,
      setFocusDrawer,
      setThemePref: applyThemePref,
      openJournalPrefilled,
      refreshTodaySummary,
      getState: () => ({
        ...stateV140,
        theme: document.documentElement.getAttribute("data-theme")
      })
    };
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", initUIv140);
  } else {
    initUIv140();
  }
})();
