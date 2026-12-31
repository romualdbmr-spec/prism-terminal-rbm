/* PRISM Terminal — menu compact iPhone en mode graphique complet */
(function () {
  "use strict";
  var mq = window.matchMedia("(max-width: 768px)");

  function $(sel, root) { return (root || document).querySelector(sel); }
  function $all(sel, root) { return Array.prototype.slice.call((root || document).querySelectorAll(sel)); }

  function clickSel(sel) {
    var el = $(sel);
    if (el) el.click();
  }

  function construire() {
    if (document.getElementById("prismIphoneMenu")) return;
    var barre = $(".chart-toolbar");
    var workspace = $("main.workspace");
    if (!workspace || !workspace.parentNode) return;
    var box = document.createElement("div");
    box.id = "prismIphoneMenu";
    box.className = "prism-iphone-menu";
    box.innerHTML =
      '<button type="button" id="prismIphoneMenuBtn" class="prism-iphone-menu-btn" aria-expanded="false" aria-controls="prismIphoneMenuPanel">☰ Menu</button>' +
      '<div id="prismIphoneMenuPanel" class="prism-iphone-menu-panel" hidden>' +
        '<p class="prism-iphone-menu-titre">Espaces</p>' +
        '<div class="prism-iphone-menu-grille" role="group" aria-label="Espaces">' +
          '<button type="button" data-prism-space="today">Aujourd’hui</button>' +
          '<button type="button" data-prism-space="market">Marché</button>' +
          '<button type="button" data-prism-space="train">S’entraîner</button>' +
          '<button type="button" data-prism-space="discipline">Discipline</button>' +
        '</div>' +
        '<p class="prism-iphone-menu-titre">Vue</p>' +
        '<div class="prism-iphone-menu-grille" role="group" aria-label="Vue principale">' +
          '<button type="button" data-prism-view="chart">Graphique</button>' +
          '<button type="button" data-prism-view="bubbles">Bulles</button>' +
        '</div>' +
        '<div class="prism-iphone-menu-grille" role="group" aria-label="Replay">' +
          '<button type="button" id="prismIphoneReplay">⏮ Replay</button>' +
          '<button type="button" id="prismIphoneInd">Indicateurs</button>' +
        '</div>' +
        '<p class="prism-iphone-menu-titre">Mode</p>' +
        '<div class="prism-iphone-menu-grille" role="group" aria-label="Mode d’affichage">' +
          '<button type="button" data-prism-mode="debutant">Débutant</button>' +
          '<button type="button" data-prism-mode="pro">Pro</button>' +
        '</div>' +
      '</div>';
    workspace.parentNode.insertBefore(box, workspace);

    var btn = $("#prismIphoneMenuBtn");
    var panel = $("#prismIphoneMenuPanel");
    function fermer() {
      panel.hidden = true;
      btn.setAttribute("aria-expanded", "false");
    }
    function ouvrir() {
      panel.hidden = false;
      btn.setAttribute("aria-expanded", "true");
      majEtats();
    }
    btn.addEventListener("click", function () {
      if (panel.hidden) ouvrir(); else fermer();
    });
    panel.addEventListener("click", function (ev) {
      var t = ev.target.closest("button");
      if (!t) return;
      if (t.dataset.prismSpace) {
        clickSel('.v140-mnav-btn[data-space="' + t.dataset.prismSpace + '"]');
        fermer();
      } else if (t.dataset.prismView) {
        clickSel('#viewSwitch [data-view="' + t.dataset.prismView + '"]');
        fermer();
      } else if (t.dataset.prismMode) {
        clickSel('#modeSwitch [data-mode="' + t.dataset.prismMode + '"]');
        majEtats();
      } else if (t.id === "prismIphoneReplay") {
        clickSel("#replayToggleBtn");
        fermer();
      } else if (t.id === "prismIphoneInd") {
        var ind = document.getElementById("prismIndChartBtn");
        if (ind) ind.click();
        else {
          var tab = document.getElementById("prismIndTabBtn");
          if (tab) tab.click();
        }
        fermer();
      }
    });
    document.addEventListener("keydown", function (ev) {
      if (ev.key === "Escape") fermer();
    });
  }

  function actif(sel) {
    var el = $(sel);
    return !!(el && el.classList.contains("active"));
  }

  function majEtats() {
    $all("[data-prism-view]").forEach(function (b) {
      b.classList.toggle("actif", actif('#viewSwitch [data-view="' + b.dataset.prismView + '"]'));
    });
    $all("[data-prism-mode]").forEach(function (b) {
      b.classList.toggle("actif", actif('#modeSwitch [data-mode="' + b.dataset.prismMode + '"]'));
    });
    $all("[data-prism-space]").forEach(function (b) {
      b.classList.toggle("actif", actif('.v140-space-btn[data-space="' + b.dataset.prismSpace + '"], .v140-mnav-btn[data-space="' + b.dataset.prismSpace + '"]'));
    });
    var replay = $("#prismIphoneReplay");
    var src = $("#replayToggleBtn");
    if (replay && src) replay.classList.toggle("actif", src.classList.contains("active") || src.getAttribute("aria-pressed") === "true");
  }

  function majVisibilite() {
    var box = document.getElementById("prismIphoneMenu");
    if (!box) return;
    var montrer = mq.matches && document.body.classList.contains("v170-show-classic");
    box.hidden = !montrer;
    if (!montrer) {
      var panel = document.getElementById("prismIphoneMenuPanel");
      var btn = document.getElementById("prismIphoneMenuBtn");
      if (panel) panel.hidden = true;
      if (btn) btn.setAttribute("aria-expanded", "false");
    }
  }

  function demarrer() {
    construire();
    majVisibilite();
    if (mq.addEventListener) mq.addEventListener("change", majVisibilite);
    else if (mq.addListener) mq.addListener(majVisibilite);
    new MutationObserver(majVisibilite).observe(document.body, { attributes: true, attributeFilter: ["class"] });
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", demarrer);
  else demarrer();
})();
