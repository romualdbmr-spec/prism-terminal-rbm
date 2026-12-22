/* =========================================================================
 * PRISM Terminal — Refonte UI/UX v1.4.0
 * - 4 grands espaces : Aujourd'hui · Marché · S'entraîner · Discipline
 * - Sous-onglets filtrés sans casser aucun ID ni script v1.3.0
 * - Bascule Mode Sombre / Clair avec persistance localStorage (try/catch)
 * - Mode Focus (Graphique + 3 voyants Check-list + Garde-fou)
 * - Barre de navigation mobile fixe en bas (<= 768px)
 * ========================================================================= */
(function () {
  "use strict";

  const STORAGE_THEME_KEY = "prism_v140_theme";
  const STORAGE_SPACE_KEY = "prism_v140_space";

  const SPACES = [
    {
      id: "today",
      label: "Aujourd'hui",
      shortLabel: "Aujourd'hui",
      hint: "Check-list Matin · Horloge Paris · Calendrier 2027 · Comparateur · Copilote",
      tabs: ["calendar", "copilot", "prism"],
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
      tabs: ["prism", "lotb", "deriv", "lists"],
      defaultTab: "prism",
      quickSubs: [],
      icon: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 3v18h18"/><path d="m19 9-5 5-4-4-3 3"/></svg>'
    },
    {
      id: "train",
      label: "S'entraîner",
      shortLabel: "S'entraîner",
      hint: "Entraînement à froid · Simulateur frais & glissement · Performance",
      tabs: ["perf", "prism"],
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
      tabs: ["guard", "journal", "setups", "analyses"],
      defaultTab: "guard",
      quickSubs: [],
      icon: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/><path d="m9 12 2 2 4-4"/></svg>'
    }
  ];

  const stateV140 = {
    space: "today",
    focus: false,
    prevSpace: "today",
    prevTab: "calendar",
    prevChecklistHidden: false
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
    } catch (_) {
      // Stockage local indisponible (mode privé strict) : ignoré sans erreur
    }
  }

  function syncThemeUI() {
    const theme = document.documentElement.getAttribute("data-theme") === "light" ? "light" : "dark";
    const btn = document.getElementById("themeToggleBtn");
    if (btn) {
      btn.innerHTML = theme === "dark" ? "☀️ <span>Clair</span>" : "🌙 <span>Sombre</span>";
      btn.setAttribute("aria-pressed", theme === "light" ? "true" : "false");
    }
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) {
      meta.setAttribute("content", theme === "light" ? "#F6F8FB" : "#0B1018");
    }
    safeSet(STORAGE_THEME_KEY, theme);
  }

  function clickSideTab(tabName) {
    const btn = document.querySelector('.side-tab[data-tab="' + tabName + '"]');
    if (btn) btn.click();
  }

  function updateChecklistVisibility(show) {
    const bar = document.getElementById("morningChecklistBar");
    if (!bar) return;
    if (show) {
      bar.classList.remove("hidden");
    } else {
      bar.classList.add("hidden");
    }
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

  function applySpace(spaceId, opts) {
    const options = opts || {};
    const cfg = SPACES.find((s) => s.id === spaceId) || SPACES[0];
    stateV140.space = cfg.id;
    safeSet(STORAGE_SPACE_KEY, cfg.id);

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
        sessionsBar.style.display = (cfg.id === "today" || cfg.id === "market") ? "" : "none";
      }
      updateChecklistVisibility(cfg.id === "today");
      updateColdTrainVisibility(cfg.id === "train");
    }

    // 6. Redimensionner le graphique proprement
    setTimeout(() => window.dispatchEvent(new Event("resize")), 80);
  }

  function setFocusMode(enable) {
    const focusBtn = document.getElementById("v140FocusBtn");
    if (enable && !stateV140.focus) {
      stateV140.prevSpace = stateV140.space;
      stateV140.prevTab = document.querySelector(".side-tab.active")?.dataset?.tab || "prism";
      const mcBar = document.getElementById("morningChecklistBar");
      stateV140.prevChecklistHidden = mcBar ? mcBar.classList.contains("hidden") : true;

      stateV140.focus = true;
      document.body.classList.add("v140-focus-mode");
      updateChecklistVisibility(true);
      clickSideTab("guard");
      if (focusBtn) {
        focusBtn.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M18 6 6 18M6 6l12 12"/></svg><span>Quitter Focus</span>';
        focusBtn.setAttribute("aria-pressed", "true");
      }
    } else if (!enable && stateV140.focus) {
      stateV140.focus = false;
      document.body.classList.remove("v140-focus-mode");
      if (focusBtn) {
        focusBtn.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="7"/><circle cx="12" cy="12" r="2"/></svg><span>Focus</span>';
        focusBtn.setAttribute("aria-pressed", "false");
      }
      applySpace(stateV140.prevSpace, { keepTab: true });
      clickSideTab(stateV140.prevTab);
      updateChecklistVisibility(!stateV140.prevChecklistHidden);
    }
    setTimeout(() => window.dispatchEvent(new Event("resize")), 90);
  }

  function initUIv140() {
    const appShell = document.getElementById("app");
    const topbar = document.querySelector(".topbar");
    const statusGroup = document.querySelector(".status-group");
    if (!appShell || !topbar || !statusGroup) return;

    // 1. Bouton Mode Focus dans le header
    const focusBtn = document.createElement("button");
    focusBtn.type = "button";
    focusBtn.id = "v140FocusBtn";
    focusBtn.className = "v140-focus-btn";
    focusBtn.title = "Mode Focus : graphique + 3 voyants Check-list + Garde-fou";
    focusBtn.setAttribute("aria-pressed", "false");
    focusBtn.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="7"/><circle cx="12" cy="12" r="2"/></svg><span>Focus</span>';
    focusBtn.addEventListener("click", () => setFocusMode(!stateV140.focus));

    const themeBtn = document.getElementById("themeToggleBtn");
    if (themeBtn && themeBtn.parentNode === statusGroup) {
      statusGroup.insertBefore(focusBtn, themeBtn);
    } else {
      statusGroup.appendChild(focusBtn);
    }

    // Synchroniser le libellé du bouton thème (sombre par défaut, bascule 1 clic)
    const savedV140Theme = safeGet(STORAGE_THEME_KEY, null);
    if (savedV140Theme === "light" && document.documentElement.getAttribute("data-theme") !== "light" && themeBtn) {
      themeBtn.click();
    }
    if (themeBtn) {
      themeBtn.addEventListener("click", () => setTimeout(syncThemeUI, 15));
    }
    syncThemeUI();

    // 2. Barre des 4 grands espaces (Desktop / iPad)
    const spaceBar = document.createElement("div");
    spaceBar.id = "v140SpaceBar";
    spaceBar.className = "v140-space-bar";
    spaceBar.innerHTML =
      '<nav class="v140-spaces-nav" aria-label="Espaces PRISM">' +
      SPACES.map(
        (s) =>
          '<button type="button" class="v140-space-btn" data-space="' +
          s.id +
          '">' +
          s.icon +
          "<span>" +
          s.label +
          "</span></button>"
      ).join("") +
      "</nav>" +
      '<div class="v140-space-meta">' +
      '<span id="v140SpaceHint" class="v140-space-hint"></span>' +
      '<button type="button" id="v140McQuickPill" class="v140-mc-pill" title="Afficher ou masquer la Check-list Matin"><span class="mc-dot" data-state="amber"></span>Check-list Matin</button>' +
      "</div>";

    topbar.insertAdjacentElement("afterend", spaceBar);

    // 3. Bandeau d'en-tête discret dans la sidebar en Mode Focus
    const sidebar = document.querySelector(".sidebar");
    if (sidebar) {
      const focusBanner = document.createElement("div");
      focusBanner.className = "v140-focus-banner";
      focusBanner.innerHTML =
        '<span>Mode Focus · Garde-fou actif</span><button type="button" id="v140ExitFocusInline" class="btn-mini">Quitter Focus</button>';
      sidebar.insertBefore(focusBanner, sidebar.firstChild);
      const exitInline = document.getElementById("v140ExitFocusInline");
      if (exitInline) exitInline.addEventListener("click", () => setFocusMode(false));
    }

    // 4. Barre de navigation mobile fixe en bas (<= 768px)
    const mobileNav = document.createElement("nav");
    mobileNav.id = "v140MobileNav";
    mobileNav.className = "v140-mobile-nav";
    mobileNav.setAttribute("aria-label", "Navigation mobile PRISM");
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

    // 5. Écouteurs des 4 espaces (desktop + mobile)
    document.querySelectorAll(".v140-space-btn, .v140-mnav-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        if (stateV140.focus) setFocusMode(false);
        applySpace(btn.dataset.space);
      });
    });

    // Bouton rapide Check-list Matin
    const mcQuick = document.getElementById("v140McQuickPill");
    if (mcQuick) {
      mcQuick.addEventListener("click", () => {
        const bar = document.getElementById("morningChecklistBar");
        if (bar) updateChecklistVisibility(bar.classList.contains("hidden"));
      });
    }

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

    // Espace initial : Aujourd'hui (ou dernier espace sauvegardé)
    const initialSpace = safeGet(STORAGE_SPACE_KEY, "today");
    applySpace(SPACES.some((s) => s.id === initialSpace) ? initialSpace : "today");

    // Exposer un petit hook de test propre sur window
    window.PRISM_UI_V140 = {
      applySpace,
      setFocusMode,
      getState: () => ({ ...stateV140, theme: document.documentElement.getAttribute("data-theme") })
    };
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", initUIv140);
  } else {
    initUIv140();
  }
})();
