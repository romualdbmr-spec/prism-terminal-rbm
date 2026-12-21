/* PRISM Terminal v1.1.0 — Discipline & Préparation locale
 * 100 % local, lecture seule OKX, zéro signal d'achat/vente, 0 €.
 * Modules :
 *   1. Garde-fou : plafonds du jour, minuteur anti-revenge, jauge « Séance terminée », réflexion « Pourquoi maintenant ? »
 *   2. Mes setups : Plan matinal « Si… alors… » verrouillable par date
 *   3. Journal : Bulletin du soir « Processus » (/4) + historique 7 jours indépendant du PnL
 *   4. Barre du haut : chronomètre de session discret + pastille de fenêtre horaire (Europe/Paris)
 *   5. Bandeau Macro : Radar holistique (3 repères hors-crypto éditables)
 */
(function (root, factory) {
  if (typeof module === "object" && module.exports) {
    module.exports = factory();
  } else {
    root.PrismV110 = factory();
  }
}(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  const VERSION = "1.1.0";

  const KEYS = {
    guardDaily: "prism_v110_guard_daily",
    guardWhyNow: "prism_v110_guard_why_now",
    morningPlans: "prism_v110_morning_plans",
    dailyReport: "prism_v110_daily_report_cards",
    holisticRadar: "prism_v110_holistic_radar",
    screenSession: "prism_v110_screen_session_sec"
  };

  // --- Helpers de date Europe/Paris ---
  function getParisParts(date) {
    const d = date instanceof Date ? date : new Date(date || Date.now());
    const fmt = new Intl.DateTimeFormat("fr-CA", {
      timeZone: "Europe/Paris",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false
    });
    const parts = {};
    for (const p of fmt.formatToParts(d)) {
      if (p.type !== "literal") parts[p.type] = p.value;
    }
    const hour = Number(parts.hour === "24" ? 0 : parts.hour);
    const minute = Number(parts.minute || 0);
    return {
      dateStr: parts.year + "-" + parts.month + "-" + parts.day,
      timeStr: String(hour).padStart(2, "0") + ":" + String(minute).padStart(2, "0"),
      hour,
      minute
    };
  }

  function getTodayParis() {
    return getParisParts(new Date()).dateStr;
  }

  // --- 4. Pastille de fenêtre horaire (Europe/Paris) ---
  function getTimeWindowInfo(date) {
    const p = getParisParts(date || new Date());
    const mins = p.hour * 60 + p.minute;
    if (mins >= 7 * 60 && mins < 9 * 60) {
      return { id: "premarket", label: "Pré-marché", tone: "info", time: p.timeStr };
    }
    if (mins >= 9 * 60 && mins < 12 * 60) {
      return { id: "eu", label: "Session EU", tone: "ok", time: p.timeStr };
    }
    if (mins >= 12 * 60 && mins < 13 * 60) {
      return { id: "lunch", label: "Pause midi 12h–13h", tone: "warn", time: p.timeStr };
    }
    if (mins >= 13 * 60 && mins < 15 * 60 + 30) {
      return { id: "preus", label: "Pré-US", tone: "info", time: p.timeStr };
    }
    if (mins >= 15 * 60 + 30 && mins < 17 * 60) {
      return { id: "usopen", label: "Ouverture US 15h30", tone: "accent", time: p.timeStr };
    }
    if (mins >= 17 * 60 && mins < 22 * 60) {
      return { id: "close", label: "Clôture", tone: "neutral", time: p.timeStr };
    }
    return { id: "offhours", label: "Hors fenêtre", tone: "neutral", time: p.timeStr };
  }

  function formatScreenTime(totalSec) {
    const sec = Math.max(0, Math.floor(Number(totalSec) || 0));
    const hrs = Math.floor(sec / 3600);
    const mins = Math.floor((sec % 3600) / 60);
    if (hrs > 0) {
      return hrs + "h" + String(mins).padStart(2, "0");
    }
    return String(mins).padStart(2, "0") + "m";
  }

  function formatCountdown(ms) {
    const totalSec = Math.max(0, Math.ceil((Number(ms) || 0) / 1000));
    const m = Math.floor(totalSec / 60);
    const s = totalSec % 60;
    return String(m).padStart(2, "0") + ":" + String(s).padStart(2, "0");
  }

  // --- Safe JSON storage helpers ---
  function readJson(key, fallback) {
    try {
      const raw = localStorage.getItem(key);
      if (!raw) return fallback;
      const parsed = JSON.parse(raw);
      return parsed && typeof parsed === "object" ? parsed : fallback;
    } catch (_) {
      return fallback;
    }
  }

  function writeJson(key, val) {
    try {
      localStorage.setItem(key, JSON.stringify(val));
    } catch (_) {
      // quota or private mode
    }
  }

  function escHtml(str) {
    return String(str || "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  // --- 1. Garde-fou : Plafonds du jour, Décompression anti-revenge, Pourquoi maintenant ? ---
  function defaultGuardState(today) {
    return {
      date: today || getTodayParis(),
      maxLossEur: 100,
      maxTrades: 3,
      todayLossEur: 0,
      todayTrades: 0,
      cooldownMin: 15,
      cooldownEndTs: 0,
      cooldownDurationMs: 15 * 60 * 1000
    };
  }

  function loadGuardState() {
    const today = getTodayParis();
    const raw = readJson(KEYS.guardDaily, null);
    const base = defaultGuardState(today);
    if (!raw) return base;
    const merged = Object.assign({}, base, raw);
    // Reset quotidien automatique des compteurs du jour (en conservant les plafonds & durée réglée)
    if (merged.date !== today) {
      merged.date = today;
      merged.todayLossEur = 0;
      merged.todayTrades = 0;
      merged.cooldownEndTs = 0;
      writeJson(KEYS.guardDaily, merged);
    }
    return merged;
  }

  function evaluateSessionStatus(st) {
    const maxLoss = Math.max(0, Number(st.maxLossEur) || 0);
    const maxTrades = Math.max(0, Number(st.maxTrades) || 0);
    const curLoss = Math.max(0, Number(st.todayLossEur) || 0);
    const curTrades = Math.max(0, Number(st.todayTrades) || 0);
    const lossReached = maxLoss > 0 && curLoss >= maxLoss;
    const tradesReached = maxTrades > 0 && curTrades >= maxTrades;
    const reasons = [];
    if (lossReached) reasons.push("Plafond de perte du jour atteint (" + curLoss.toFixed(0) + " € / " + maxLoss.toFixed(0) + " €)");
    if (tradesReached) reasons.push("Nombre max de trades atteint (" + curTrades + " / " + maxTrades + ")");
    return {
      sessionDone: lossReached || tradesReached,
      lossReached,
      tradesReached,
      lossPct: maxLoss > 0 ? Math.min(100, (curLoss / maxLoss) * 100) : 0,
      tradesPct: maxTrades > 0 ? Math.min(100, (curTrades / maxTrades) * 100) : 0,
      reasons
    };
  }

  function initGuardModule() {
    const maxLossEl = document.getElementById("guardMaxLossEur");
    const maxTradesEl = document.getElementById("guardMaxTrades");
    const todayLossEl = document.getElementById("guardTodayLoss");
    const todayTradesEl = document.getElementById("guardTodayTrades");
    const cooldownMinEl = document.getElementById("guardCooldownMin");
    const stopHitBtn = document.getElementById("guardStopHitBtn");
    const addTradeBtn = document.getElementById("guardAddTradeBtn");
    const resetDayBtn = document.getElementById("guardResetDayBtn");
    const cooldownBox = document.getElementById("guardCooldownBox");
    const cooldownDisplay = document.getElementById("guardCooldownDisplay");
    const cooldownBar = document.getElementById("guardCooldownBar");
    const cooldownCancelBtn = document.getElementById("guardCooldownCancelBtn");
    const doneBanner = document.getElementById("guardSessionDoneBanner");
    const doneReason = document.getElementById("guardSessionDoneReason");
    const statusBadge = document.getElementById("guardDailyStatusBadge");
    const lossGaugeFill = document.getElementById("guardLossGaugeFill");
    const lossGaugeLabel = document.getElementById("guardLossGaugeLabel");
    const tradesGaugeFill = document.getElementById("guardTradesGaugeFill");
    const tradesGaugeLabel = document.getElementById("guardTradesGaugeLabel");

    if (!maxLossEl || !stopHitBtn) return;

    let state = loadGuardState();
    let timerId = null;

    function syncInputsFromState() {
      maxLossEl.value = String(state.maxLossEur);
      maxTradesEl.value = String(state.maxTrades);
      todayLossEl.value = String(state.todayLossEur);
      todayTradesEl.value = String(state.todayTrades);
      cooldownMinEl.value = String(state.cooldownMin);
    }

    function renderGuard() {
      const ev = evaluateSessionStatus(state);
      if (lossGaugeFill) {
        lossGaugeFill.style.width = ev.lossPct.toFixed(1) + "%";
        lossGaugeFill.className = "guard-gauge-fill " + (ev.lossReached ? "danger" : ev.lossPct >= 70 ? "warn" : "ok");
      }
      if (lossGaugeLabel) {
        lossGaugeLabel.textContent = Number(state.todayLossEur || 0).toFixed(0) + " € / " + Number(state.maxLossEur || 0).toFixed(0) + " €";
      }
      if (tradesGaugeFill) {
        tradesGaugeFill.style.width = ev.tradesPct.toFixed(1) + "%";
        tradesGaugeFill.className = "guard-gauge-fill " + (ev.tradesReached ? "danger" : ev.tradesPct >= 70 ? "warn" : "ok");
      }
      if (tradesGaugeLabel) {
        tradesGaugeLabel.textContent = String(state.todayTrades || 0) + " / " + String(state.maxTrades || 0);
      }

      if (doneBanner) {
        doneBanner.classList.toggle("hidden", !ev.sessionDone);
      }
      if (doneReason) {
        doneReason.textContent = ev.reasons.join(" · ");
      }
      if (statusBadge) {
        if (ev.sessionDone) {
          statusBadge.textContent = "Séance terminée";
          statusBadge.className = "status-tag danger";
        } else if (state.cooldownEndTs > Date.now()) {
          statusBadge.textContent = "Décompression";
          statusBadge.className = "status-tag warn";
        } else {
          statusBadge.textContent = "Actif (" + state.date + ")";
          statusBadge.className = "status-tag ok";
        }
      }
    }

    function tickCooldown() {
      const now = Date.now();
      const remaining = (Number(state.cooldownEndTs) || 0) - now;
      if (remaining > 0) {
        if (cooldownBox) cooldownBox.classList.remove("hidden");
        if (cooldownDisplay) cooldownDisplay.textContent = formatCountdown(remaining);
        const total = Math.max(1000, Number(state.cooldownDurationMs) || (state.cooldownMin * 60 * 1000));
        const pct = Math.max(0, Math.min(100, ((total - remaining) / total) * 100));
        if (cooldownBar) cooldownBar.style.width = pct.toFixed(1) + "%";
      } else {
        if (state.cooldownEndTs) {
          state.cooldownEndTs = 0;
          writeJson(KEYS.guardDaily, state);
        }
        if (cooldownBox) cooldownBox.classList.add("hidden");
        if (timerId) {
          clearInterval(timerId);
          timerId = null;
        }
      }
      renderGuard();
    }

    function startCooldownLoop() {
      if (timerId) clearInterval(timerId);
      tickCooldown();
      if (state.cooldownEndTs > Date.now()) {
        timerId = setInterval(tickCooldown, 500);
      }
    }

    function saveFromInputs() {
      state.date = getTodayParis();
      state.maxLossEur = Math.max(0, Number(maxLossEl.value) || 0);
      state.maxTrades = Math.max(0, Math.floor(Number(maxTradesEl.value) || 0));
      state.todayLossEur = Math.max(0, Number(todayLossEl.value) || 0);
      state.todayTrades = Math.max(0, Math.floor(Number(todayTradesEl.value) || 0));
      state.cooldownMin = Math.max(1, Math.min(120, Math.floor(Number(cooldownMinEl.value) || 15)));
      writeJson(KEYS.guardDaily, state);
      renderGuard();
    }

    [maxLossEl, maxTradesEl, todayLossEl, todayTradesEl, cooldownMinEl].forEach(function (el) {
      el.addEventListener("input", saveFromInputs);
      el.addEventListener("change", saveFromInputs);
    });

    stopHitBtn.addEventListener("click", function () {
      saveFromInputs();
      const mins = Math.max(1, Math.min(120, Number(state.cooldownMin) || 15));
      state.cooldownDurationMs = mins * 60 * 1000;
      state.cooldownEndTs = Date.now() + state.cooldownDurationMs;
      writeJson(KEYS.guardDaily, state);
      startCooldownLoop();
    });

    if (addTradeBtn) {
      addTradeBtn.addEventListener("click", function () {
        state.todayTrades = (Number(state.todayTrades) || 0) + 1;
        todayTradesEl.value = String(state.todayTrades);
        writeJson(KEYS.guardDaily, state);
        renderGuard();
      });
    }

    if (cooldownCancelBtn) {
      cooldownCancelBtn.addEventListener("click", function () {
        state.cooldownEndTs = 0;
        writeJson(KEYS.guardDaily, state);
        tickCooldown();
      });
    }

    if (resetDayBtn) {
      resetDayBtn.addEventListener("click", function () {
        state.date = getTodayParis();
        state.todayLossEur = 0;
        state.todayTrades = 0;
        state.cooldownEndTs = 0;
        writeJson(KEYS.guardDaily, state);
        syncInputsFromState();
        tickCooldown();
      });
    }

    syncInputsFromState();
    startCooldownLoop();
  }

  // --- 1b. Champ de réflexion « Pourquoi maintenant ? » avant validation check-list ---
  function initWhyNowModule() {
    const inputEl = document.getElementById("guardWhyNowInput");
    const hintEl = document.getElementById("guardWhyNowHint");
    const validateBtn = document.getElementById("guardValidateChecklistBtn");
    const verdictEl = document.getElementById("guardChecklistVerdict");
    const resetBtn = document.getElementById("resetChecklistBtn");

    if (!inputEl || !validateBtn) return;

    const saved = readJson(KEYS.guardWhyNow, { text: "", validatedAt: "" });
    inputEl.value = saved.text || "";

    function updateWhyNowUI(showBlockMessage) {
      const txt = (inputEl.value || "").trim();
      const boxes = document.querySelectorAll("#checklistContainer input[type=checkbox]");
      let checked = 0;
      boxes.forEach(function (b) { if (b.checked) checked++; });

      const hasText = txt.length >= 3;
      if (hintEl) {
        if (!hasText) {
          hintEl.textContent = showBlockMessage
            ? "Validation bloquée : explique brièvement « Pourquoi maintenant ? » (au moins 3 caractères)."
            : "Obligatoire avant de valider la check-list pré-entrée.";
          hintEl.className = "why-now-hint " + (showBlockMessage ? "danger" : "warn");
        } else {
          hintEl.textContent = "Réflexion renseignée (" + txt.length + " car.) — prêt pour validation.";
          hintEl.className = "why-now-hint ok";
        }
      }

      validateBtn.setAttribute("aria-disabled", hasText ? "false" : "true");
      validateBtn.classList.toggle("is-blocked", !hasText);

      if (!hasText && verdictEl && !showBlockMessage) {
        verdictEl.textContent = "En attente de « Pourquoi maintenant ? »";
        verdictEl.className = "why-now-verdict neutral";
      }
      return { hasText, checked, total: boxes.length };
    }

    inputEl.addEventListener("input", function () {
      writeJson(KEYS.guardWhyNow, { text: inputEl.value, validatedAt: "" });
      updateWhyNowUI(false);
    });

    document.querySelectorAll("#checklistContainer input[type=checkbox]").forEach(function (b) {
      b.addEventListener("change", function () { updateWhyNowUI(false); });
    });

    validateBtn.addEventListener("click", function () {
      const st = updateWhyNowUI(true);
      if (!st.hasText) {
        if (verdictEl) {
          verdictEl.textContent = "Bloqué : renseigne d'abord « Pourquoi maintenant ? »";
          verdictEl.className = "why-now-verdict danger";
        }
        inputEl.focus();
        return;
      }
      const nowP = getParisParts(new Date());
      const stamp = nowP.dateStr + " à " + nowP.timeStr;
      writeJson(KEYS.guardWhyNow, { text: inputEl.value.trim(), validatedAt: stamp });
      if (verdictEl) {
        if (st.checked === st.total) {
          verdictEl.textContent = "Check-list validée (" + st.checked + "/" + st.total + ") le " + stamp;
          verdictEl.className = "why-now-verdict ok";
        } else {
          verdictEl.textContent = "Réflexion enregistrée (" + st.checked + "/" + st.total + " cases cochées) le " + stamp;
          verdictEl.className = "why-now-verdict warn";
        }
      }
    });

    if (resetBtn) {
      resetBtn.addEventListener("click", function () {
        inputEl.value = "";
        writeJson(KEYS.guardWhyNow, { text: "", validatedAt: "" });
        if (verdictEl) {
          verdictEl.textContent = "Check-list réinitialisée.";
          verdictEl.className = "why-now-verdict neutral";
        }
        updateWhyNowUI(false);
      });
    }

    updateWhyNowUI(false);
    if (saved.validatedAt && (saved.text || "").trim().length >= 3 && verdictEl) {
      verdictEl.textContent = "Dernière validation : " + saved.validatedAt;
      verdictEl.className = "why-now-verdict ok";
    }
  }

  // --- 2. Onglet Mes setups : Plan matinal « Si… alors… » verrouillable par date ---
  function initMorningPlanModule() {
    const dateInput = document.getElementById("mpDateInput");
    const scenarioEl = document.getElementById("mpScenario");
    const invalidationEl = document.getElementById("mpInvalidation");
    const avoidEl = document.getElementById("mpAvoidHours");
    const lockBtn = document.getElementById("mpLockBtn");
    const statusBadge = document.getElementById("mpStatusBadge");
    const lockMeta = document.getElementById("mpLockMeta");

    if (!dateInput || !scenarioEl || !lockBtn) return;

    const today = getTodayParis();
    dateInput.value = today;

    function getAllPlans() {
      return readJson(KEYS.morningPlans, {});
    }

    function getPlanForDate(d) {
      const all = getAllPlans();
      return all[d] || { scenario: "", invalidation: "", avoidHours: "", locked: false, lockedAt: "" };
    }

    function savePlanForDate(d, plan) {
      const all = getAllPlans();
      all[d] = plan;
      writeJson(KEYS.morningPlans, all);
    }

    function renderPlan(d) {
      const plan = getPlanForDate(d);
      scenarioEl.value = plan.scenario || "";
      invalidationEl.value = plan.invalidation || "";
      avoidEl.value = plan.avoidHours || "";

      const locked = Boolean(plan.locked);
      scenarioEl.disabled = locked;
      invalidationEl.disabled = locked;
      avoidEl.disabled = locked;

      if (statusBadge) {
        statusBadge.textContent = locked ? "Verrouillé" : "Modifiable";
        statusBadge.className = "status-tag " + (locked ? "ok" : "neutral");
      }
      lockBtn.textContent = locked ? "🔓 Déverrouiller" : "🔒 Verrouiller le plan";
      if (lockMeta) {
        lockMeta.textContent = locked && plan.lockedAt
          ? "Plan verrouillé le " + plan.lockedAt + " (heure de Paris)."
          : "Plan du " + d + " — sauvegardé localement par date.";
      }
    }

    function persistFields() {
      const d = dateInput.value || getTodayParis();
      const cur = getPlanForDate(d);
      if (cur.locked) return;
      cur.scenario = scenarioEl.value;
      cur.invalidation = invalidationEl.value;
      cur.avoidHours = avoidEl.value;
      savePlanForDate(d, cur);
    }

    [scenarioEl, invalidationEl, avoidEl].forEach(function (el) {
      el.addEventListener("input", persistFields);
    });

    dateInput.addEventListener("change", function () {
      renderPlan(dateInput.value || getTodayParis());
    });

    lockBtn.addEventListener("click", function () {
      const d = dateInput.value || getTodayParis();
      const cur = getPlanForDate(d);
      if (!cur.locked) {
        cur.scenario = scenarioEl.value;
        cur.invalidation = invalidationEl.value;
        cur.avoidHours = avoidEl.value;
        cur.locked = true;
        const p = getParisParts(new Date());
        cur.lockedAt = p.dateStr + " à " + p.timeStr;
      } else {
        cur.locked = false;
        cur.lockedAt = "";
      }
      savePlanForDate(d, cur);
      renderPlan(d);
    });

    renderPlan(today);
  }

  // --- 3. Onglet Journal : Bulletin du soir « Processus » (Daily Report Card /4, 7 jours) ---
  const DRC_CRITERIA = [
    { key: "plan", short: "Plan", label: "Plan préparé" },
    { key: "risk", short: "Risque", label: "Risque respecté" },
    { key: "norevenge", short: "0 rev.", label: "Zéro clic de revanche" },
    { key: "cutoff", short: "Coupure", label: "Coupure respectée" }
  ];

  function computeDrcScore(entry) {
    if (!entry) return 0;
    let s = 0;
    for (const c of DRC_CRITERIA) {
      if (entry[c.key]) s++;
    }
    return s;
  }

  function initDailyReportCardModule() {
    const dateEl = document.getElementById("drcDateInput");
    const scoreBadge = document.getElementById("drcScoreBadge");
    const mindsetEl = document.getElementById("drcMindset");
    const saveBtn = document.getElementById("drcSaveBtn");
    const saveHint = document.getElementById("drcSaveHint");
    const historyEl = document.getElementById("drcHistoryList");
    const boxes = document.querySelectorAll("#dailyReportCard input[data-drc]");

    if (!dateEl || !scoreBadge || !historyEl) return;

    const today = getTodayParis();
    dateEl.value = today;

    function getAllCards() {
      return readJson(KEYS.dailyReport, {});
    }

    function readCurrentForm() {
      const obj = {
        plan: false,
        risk: false,
        norevenge: false,
        cutoff: false,
        mindset: (mindsetEl ? mindsetEl.value : "").trim(),
        updatedAt: getParisParts(new Date()).timeStr
      };
      boxes.forEach(function (b) {
        obj[b.dataset.drc] = Boolean(b.checked);
      });
      obj.score = computeDrcScore(obj);
      return obj;
    }

    function updateScoreBadge(score) {
      scoreBadge.textContent = score + " / 4";
      scoreBadge.className = "status-tag " + (score === 4 ? "ok" : score >= 2 ? "warn" : "neutral");
    }

    function renderHistory() {
      const all = getAllCards();
      const dates = Object.keys(all).sort().reverse().slice(0, 7);
      if (dates.length === 0) {
        historyEl.innerHTML = '<p class="empty-msg">Aucun bulletin enregistré sur les 7 derniers jours.</p>';
        return;
      }
      historyEl.innerHTML = dates.map(function (d) {
        const e = all[d] || {};
        const sc = computeDrcScore(e);
        const cls = sc === 4 ? "ok" : sc >= 2 ? "warn" : "danger";
        const pills = DRC_CRITERIA.map(function (c) {
          return '<span class="drc-crit-pill ' + (e[c.key] ? "on" : "off") + '" title="' + escHtml(c.label) + '">' + (e[c.key] ? "✓ " : "· ") + escHtml(c.short) + "</span>";
        }).join("");
        const note = e.mindset ? '<div class="drc-hist-mindset">' + escHtml(e.mindset) + "</div>" : "";
        return (
          '<div class="drc-hist-item">' +
            '<div class="drc-hist-top">' +
              '<span class="drc-hist-date">' + escHtml(d) + "</span>" +
              '<span class="status-tag ' + cls + '">' + sc + " / 4</span>" +
            "</div>" +
            '<div class="drc-hist-pills">' + pills + "</div>" +
            note +
          "</div>"
        );
      }).join("");
    }

    function loadDate(d) {
      const all = getAllCards();
      const cur = all[d] || { plan: false, risk: false, norevenge: false, cutoff: false, mindset: "" };
      boxes.forEach(function (b) {
        b.checked = Boolean(cur[b.dataset.drc]);
      });
      if (mindsetEl) mindsetEl.value = cur.mindset || "";
      updateScoreBadge(computeDrcScore(cur));
      if (saveHint) saveHint.textContent = all[d] ? "Bulletin enregistré pour le " + d + "." : "Non encore enregistré pour le " + d + ".";
    }

    function saveCurrent(showFeedback) {
      const d = dateEl.value || getTodayParis();
      const entry = readCurrentForm();
      const all = getAllCards();
      all[d] = entry;
      writeJson(KEYS.dailyReport, all);
      updateScoreBadge(entry.score);
      renderHistory();
      if (saveHint && showFeedback) {
        saveHint.textContent = "Enregistré (" + d + " · " + entry.score + "/4) à " + entry.updatedAt + ".";
      }
    }

    boxes.forEach(function (b) {
      b.addEventListener("change", function () {
        updateScoreBadge(computeDrcScore(readCurrentForm()));
      });
    });

    if (saveBtn) {
      saveBtn.addEventListener("click", function () {
        saveCurrent(true);
      });
    }

    dateEl.addEventListener("change", function () {
      loadDate(dateEl.value || getTodayParis());
    });

    loadDate(today);
    renderHistory();
  }

  // --- 4. Barre du haut : Chronomètre de session + Pastille horaire ---
  function initTopbarDisciplineModule() {
    const timeEl = document.getElementById("screenTimeText");
    const badgeEl = document.getElementById("screenTimeBadge");
    const winBadge = document.getElementById("timeWindowBadge");
    const winText = document.getElementById("timeWindowText");

    let elapsedSec = 0;
    try {
      elapsedSec = Math.max(0, Number(sessionStorage.getItem(KEYS.screenSession) || 0) || 0);
    } catch (_) {
      elapsedSec = 0;
    }

    function renderScreenTime() {
      if (timeEl) timeEl.textContent = formatScreenTime(elapsedSec);
    }

    function renderTimeWindow() {
      if (!winBadge || !winText) return;
      const info = getTimeWindowInfo(new Date());
      winText.textContent = info.label;
      winBadge.className = "badge window-badge tone-" + info.tone;
      winBadge.title = "Fenêtre horaire Paris (" + info.time + ") : " + info.label;
    }

    renderScreenTime();
    renderTimeWindow();

    setInterval(function () {
      if (typeof document !== "undefined" && document.hidden) return;
      elapsedSec += 1;
      try { sessionStorage.setItem(KEYS.screenSession, String(elapsedSec)); } catch (_) {}
      renderScreenTime();
    }, 1000);

    setInterval(renderTimeWindow, 15000);

    if (badgeEl) {
      badgeEl.addEventListener("dblclick", function () {
        elapsedSec = 0;
        try { sessionStorage.setItem(KEYS.screenSession, "0"); } catch (_) {}
        renderScreenTime();
      });
    }
  }

  // --- 5. Bandeau Macro : Radar holistique (3 repères hors-crypto éditables) ---
  const DEFAULT_RADAR = [
    { id: "us10y", label: "Taux US 10 ans", note: "~4,98 % · PCE 23/12" },
    { id: "boj", label: "Banque du Japon", note: "Taux 1,5 % · yen surveillé" },
    { id: "gold_opex", label: "Or / Options", note: "Or BC +42 % · Opt. BTC 25/12" }
  ];

  function loadRadarItems() {
    const saved = readJson(KEYS.holisticRadar, null);
    if (Array.isArray(saved) && saved.length === 3) {
      return saved.map(function (it, idx) {
        return {
          id: it.id || DEFAULT_RADAR[idx].id,
          label: String(it.label || DEFAULT_RADAR[idx].label).trim() || DEFAULT_RADAR[idx].label,
          note: String(it.note || "").trim()
        };
      });
    }
    return DEFAULT_RADAR.map(function (x) { return Object.assign({}, x); });
  }

  function initHolisticRadarModule() {
    const listEl = document.getElementById("holisticRadarItems");
    const editBtn = document.getElementById("holisticRadarEditBtn");
    const editorEl = document.getElementById("holisticRadarEditor");
    const saveBtn = document.getElementById("holisticRadarSaveBtn");
    const cancelBtn = document.getElementById("holisticRadarCancelBtn");

    if (!listEl || !editorEl) return;

    let items = loadRadarItems();

    function renderChips() {
      listEl.innerHTML = items.map(function (it, idx) {
        return (
          '<button type="button" class="radar-chip" data-radar-idx="' + idx + '" title="Cliquer pour modifier ce repère hors-crypto">' +
            '<span class="radar-chip-label">' + escHtml(it.label) + "</span>" +
            '<span class="radar-chip-val">' + escHtml(it.note || "—") + "</span>" +
          "</button>"
        );
      }).join("");

      listEl.querySelectorAll(".radar-chip").forEach(function (btn) {
        btn.addEventListener("click", function () {
          openEditor(Number(btn.dataset.radarIdx));
        });
      });
    }

    function openEditor(focusIdx) {
      items.forEach(function (it, idx) {
        const lIn = document.getElementById("radarLabel" + idx);
        const nIn = document.getElementById("radarNote" + idx);
        if (lIn) lIn.value = it.label;
        if (nIn) nIn.value = it.note;
      });
      editorEl.classList.remove("hidden");
      const target = document.getElementById("radarNote" + (Number.isInteger(focusIdx) ? focusIdx : 0));
      if (target) target.focus();
    }

    function closeEditor() {
      editorEl.classList.add("hidden");
    }

    function saveEditor() {
      items = items.map(function (it, idx) {
        const lIn = document.getElementById("radarLabel" + idx);
        const nIn = document.getElementById("radarNote" + idx);
        return {
          id: it.id,
          label: (lIn ? lIn.value : it.label).trim() || DEFAULT_RADAR[idx].label,
          note: (nIn ? nIn.value : it.note).trim()
        };
      });
      writeJson(KEYS.holisticRadar, items);
      renderChips();
      closeEditor();
    }

    if (editBtn) {
      editBtn.addEventListener("click", function () {
        if (editorEl.classList.contains("hidden")) openEditor(0);
        else closeEditor();
      });
    }
    if (saveBtn) saveBtn.addEventListener("click", saveEditor);
    if (cancelBtn) cancelBtn.addEventListener("click", closeEditor);

    editorEl.addEventListener("keydown", function (e) {
      if (e.key === "Enter") {
        e.preventDefault();
        saveEditor();
      } else if (e.key === "Escape") {
        closeEditor();
      }
    });

    renderChips();
  }

  function initAll() {
    initTopbarDisciplineModule();
    initHolisticRadarModule();
    initGuardModule();
    initWhyNowModule();
    initMorningPlanModule();
    initDailyReportCardModule();
  }

  if (typeof document !== "undefined") {
    if (document.readyState === "loading") {
      document.addEventListener("DOMContentLoaded", initAll);
    } else {
      initAll();
    }
  }

  return {
    VERSION,
    KEYS,
    getParisParts,
    getTimeWindowInfo,
    formatScreenTime,
    formatCountdown,
    evaluateSessionStatus,
    computeDrcScore,
    DEFAULT_RADAR,
    initAll
  };
}));
