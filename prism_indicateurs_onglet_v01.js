/*!
 * PRISM Terminal — Onglet « Indicateurs » (v01, 27/12/2026)
 * Liste les indicateurs déjà présents dans le terminal, rangés par familles,
 * avec une case à cocher (synchronisée avec les contrôles existants) et une aide « ? ».
 * Ne recalcule aucun indicateur : il pilote uniquement les contrôles et panneaux existants.
 * Registre extensible : window.PrismIndicateurs.register(definition).
 * Interface prévue pour les futurs modules : id, nom, famille, parametresParDefaut,
 * compute(candles, params, extras), affichage.
 */
(function () {
  "use strict";
  if (window.PrismIndicateurs && window.PrismIndicateurs.__v) return;

  var FAMILLES = [
    { id: "tendance", nom: "Tendance" },
    { id: "momentum", nom: "Momentum" },
    { id: "volatilite", nom: "Volatilité" },
    { id: "volume", nom: "Volume et flux" },
    { id: "structure", nom: "Structure" },
    { id: "derives", nom: "Dérivés" },
    { id: "temps", nom: "Temps et sessions" },
    { id: "risque", nom: "Risque" },
    { id: "autres", nom: "Autres" }
  ];

  var registre = [];
  var etatsModules = {}; // état local des futurs modules (id -> bool)
  var masques = {};      // panneaux masqués par l'onglet (id -> true)

  function $(sel, root) { return (root || document).querySelector(sel); }
  function $$(sel, root) { return Array.prototype.slice.call((root || document).querySelectorAll(sel)); }

  // ---------- Adaptateurs vers les contrôles existants ----------
  function adaptCase(ctrlId) {
    return {
      disponible: function () { return !!document.getElementById(ctrlId); },
      lire: function () { var el = document.getElementById(ctrlId); return !!(el && el.checked); },
      ecrire: function (v) {
        var el = document.getElementById(ctrlId);
        if (!el || el.checked === !!v) return;
        el.checked = !!v;
        el.dispatchEvent(new Event("change", { bubbles: true }));
      }
    };
  }

  function adaptBouton(btnId) {
    function actif(el) {
      if (el.hasAttribute("aria-pressed")) return el.getAttribute("aria-pressed") === "true";
      return el.classList.contains("active");
    }
    return {
      disponible: function () { return !!document.getElementById(btnId); },
      lire: function () { var el = document.getElementById(btnId); return !!el && actif(el); },
      ecrire: function (v) {
        var el = document.getElementById(btnId);
        if (!el || actif(el) === !!v) return;
        el.click();
      }
    };
  }

  function espaceMarche() {
    var b = document.querySelector('.v140-space-btn[data-space="market"], [data-space="market"]');
    var side = $(".sidebar");
    if (b && side && side.offsetParent === null) b.click();
  }

  function ouvrirOngletLateral(tab) {
    espaceMarche();
    var b = document.querySelector('.side-tab[data-tab="' + tab + '"]');
    if (b) b.click();
  }

  function adaptPanneau(tab, selecteurs, opts) {
    opts = opts || {};
    var cle = selecteurs.join("|");
    function cibles() {
      var out = [];
      selecteurs.forEach(function (s) { $$(s).forEach(function (e) { out.push(e); }); });
      return out;
    }
    return {
      panneau: true,
      disponible: function () { return cibles().length > 0; },
      lire: function () { return !masques[cle]; },
      ecrire: function (v) {
        var els = cibles();
        if (v) {
          delete masques[cle];
          els.forEach(function (e) { e.classList.remove("prism-ind-masque"); if (opts.attributHidden) e.hidden = false; });
          if (tab) ouvrirOngletLateral(tab);
          else if (opts.espaceMarche) espaceMarche();
          var first = els[0];
          if (first && first.scrollIntoView) setTimeout(function () { first.scrollIntoView({ behavior: "smooth", block: opts.bloc || "start" }); }, 60);
          if (first) { first.classList.add("prism-ind-flash"); setTimeout(function () { first.classList.remove("prism-ind-flash"); }, 1600); }
        } else {
          masques[cle] = true;
          els.forEach(function (e) { e.classList.add("prism-ind-masque"); });
        }
      }
    };
  }

  // ---------- Indicateurs existants ----------
  var EXISTANTS = [
    // Tendance
    { id: "ema", nom: "EMA 20/50/200", famille: "tendance", type: "Couche sur le prix",
      lien: adaptCase("toggleEMA"), parametresParDefaut: { periodes: [20, 50, 200] },
      affichage: { type: "courbe", cible: "prix" },
      aide: { mesure: "Trois moyennes mobiles exponentielles des clôtures, sur 20, 50 et 200 bougies. Elles lissent le prix pour montrer la direction moyenne à court, moyen et long terme.",
        lecture: "Des moyennes inclinées et rangées dans le même ordre indiquent une tendance régulière. Un prix qui passe souvent d'un côté à l'autre des moyennes indique plutôt un marché sans direction nette.",
        limites: "Les moyennes suivent le prix avec retard. Dans un marché qui hésite, elles se croisent souvent sans que cela annonce quoi que ce soit." } },
    { id: "retournement-mtf", nom: "Retournement MTF v3 · Conf./Inval.", famille: "tendance", type: "Lignes sur le prix",
      lien: adaptCase("toggleRetLevels"), parametresParDefaut: { unites: 5 },
      affichage: { type: "courbe", cible: "prix" },
      aide: { mesure: "Les lignes « Seuil de confirmation » et « Invalidation » du module Retournement MTF, qui compare 5 unités de temps. Le détail du constat est dans l'onglet PRISM.",
        lecture: "La ligne de confirmation marque le niveau dont le franchissement en clôture confirmerait le changement de sens étudié. La ligne d'invalidation marque le niveau qui rendrait ce constat caduc.",
        limites: "Ce sont des repères de lecture sur bougies fermées. Ils décrivent une situation, sans rien prédire." } },
    { id: "biais-60", nom: "BIAIS 60 · v4.4", famille: "tendance", type: "Panneau · onglet Niveaux & biais",
      lien: adaptPanneau("lotb", ["#lotbBiaisCard"]), affichage: { type: "tableau", cible: "panneau" },
      aide: { mesure: "Un résumé de la direction du marché sur l'unité 1 h, calculé sur la dernière bougie clôturée, avec l'ADX et le ratio d'efficacité (ER) comme mesures de force.",
        lecture: "Le sens dominant constaté sur les bougies passées est affiché. Un ADX au-dessus de 25 ou un ER au-dessus de 0,30 décrivent un mouvement plus directionnel ; en dessous, un marché plus hésitant.",
        limites: "Ce sens dominant dépend de l'unité de temps choisie : 1 h et 4 h peuvent donner des lectures différentes." } },

    // Momentum
    { id: "rsi-couleurs", nom: "RSI Couleurs · v4.3", famille: "momentum", type: "Panneau sous le graphique",
      lien: adaptCase("toggleLotBRsi"), parametresParDefaut: { periode: 14 },
      affichage: { type: "panneau", cible: "separe" },
      aide: { mesure: "Le RSI (14) compare l'ampleur des hausses et des baisses récentes, sur une échelle de 0 à 100. Les couleurs aident à repérer les zones hautes et basses.",
        lecture: "Au-dessus de 70, les hausses ont dominé récemment ; sous 30, ce sont les baisses. Entre les deux, l'équilibre est plus neutre.",
        limites: "Dans une tendance forte, le RSI peut rester longtemps en zone haute ou basse. Il ne dit pas quand le mouvement va s'arrêter." } },
    { id: "divergences-rsi", nom: "Divergences RSI régulières", famille: "momentum", type: "Marqueurs sur le graphique",
      lien: adaptBouton("divToggleBtn"), affichage: { type: "marqueurs", cible: "prix" },
      aide: { mesure: "Les cas où le prix et le RSI ne vont pas dans le même sens entre deux pivots confirmés : par exemple un prix qui fait un plus bas alors que le RSI fait un plus bas moins profond.",
        lecture: "Une divergence montre que l'élan du mouvement faiblit par rapport au prix. Elle se lit comme un constat, une fois les pivots confirmés.",
        limites: "Une divergence peut durer longtemps ou disparaître sans suite. Seuls les pivots confirmés sont pris en compte, donc la lecture arrive avec un léger retard." } },
    { id: "divergences-rsi-cachees", nom: "Divergences RSI cachées", famille: "momentum", type: "Marqueurs sur le graphique",
      lien: adaptBouton("divHiddenBtn"), affichage: { type: "marqueurs", cible: "prix" },
      aide: { mesure: "Une variante des divergences, dite « cachée », observée surtout pendant une tendance : le prix fait un creux plus haut alors que le RSI fait un creux plus bas, ou l'inverse sur les sommets.",
        lecture: "Elle décrit une pause dans une tendance en cours, où le RSI se détend plus que le prix.",
        limites: "Elle est plus difficile à lire que la divergence régulière et dépend du bon repérage de la tendance." } },

    // Volatilité
    { id: "bollinger", nom: "Bandes de Bollinger (20, 2)", famille: "volatilite", type: "Couche sur le prix",
      lien: adaptCase("toggleBB"), parametresParDefaut: { periode: 20, ecartsTypes: 2 },
      affichage: { type: "courbe", cible: "prix" },
      aide: { mesure: "Une moyenne mobile sur 20 bougies, entourée de deux bandes placées à 2 écarts-types. L'écart entre les bandes mesure l'agitation récente du prix.",
        lecture: "Des bandes qui s'écartent indiquent une volatilité qui augmente ; des bandes qui se resserrent, un marché plus calme.",
        limites: "Le prix peut longer une bande pendant longtemps. Toucher une bande ne veut pas dire que le prix va revenir vers la moyenne." } },
    { id: "constats-4h", nom: "CONSTATS 4H · v4.3", famille: "volatilite", type: "Panneau · onglet Niveaux & biais",
      lien: adaptPanneau("lotb", ["#lotbConstatsCard"]), affichage: { type: "tableau", cible: "panneau" },
      aide: { mesure: "Des constats sur la dernière bougie 4 h fermée : volume comparé à sa moyenne, position des EMA 20 et 50, position de la clôture par rapport à l'EMA 20, et ADX.",
        lecture: "« Vol > moy. 20 + 2σ » indique un volume inhabituellement élevé par rapport aux 20 bougies précédentes. Les autres lignes situent le prix par rapport à ses moyennes.",
        limites: "Un volume élevé montre de l'activité, pas une direction. Les constats ne sont mis à jour qu'à la fermeture d'une bougie 4 h." } },

    // Volume et flux
    { id: "cvd", nom: "Flux d'ordres · CVD", famille: "volume", type: "Panneau · onglet Dérivés",
      lien: adaptPanneau("deriv", ["#derivCvdCard"]), affichage: { type: "panneau", cible: "panneau" },
      aide: { mesure: "Le CVD (delta de volume cumulé) additionne la différence entre le volume acheté et le volume vendu sur les 100 derniers échanges publics OKX.",
        lecture: "Un delta positif signifie que les achats au prix demandé ont dominé l'échantillon ; un delta négatif, que ce sont les ventes.",
        limites: "L'échantillon est court (100 échanges) et change vite. Il décrit l'activité récente, sans indiquer la suite." } },
    { id: "indice-pression", nom: "Indice de Pression PRISM · 4 piliers", famille: "volume", type: "Panneau · onglet PRISM",
      lien: adaptPanneau("prism", ["#v120PressureCard"]), affichage: { type: "panneau", cible: "panneau" },
      aide: { mesure: "Mesure l’intensité des tensions du marché, à partir de quatre piliers : Structure/Tendance, Momentum/Volatilité, Levier/Flux OKX publics et Macro/Taux réels. À distinguer de l’« Indice de volatilité et d’activité · ATR, volume, dispersion ».",
        lecture: "Une valeur haute veut dire plus de tension, une valeur basse un marché plus calme. Les quatre piliers montrent ce qui pèse dans le résultat.",
        limites: "Il n’indique pas si le prix va monter ou descendre." } },
    { id: "contexte-pullback", nom: "Contexte de pullback", famille: "volume", type: "Bloc sous le graphique",
      lien: adaptPanneau(null, ["#prismPullbackCtx"], { attributHidden: true, espaceMarche: true, bloc: "nearest" }), affichage: { type: "tableau", cible: "sous-graphique" },
      aide: { mesure: "Un bloc descriptif qui situe le prix par rapport à l'EMA 20, l'EMA 50 et le VWAP du jour, avec le volume, pour BTC et ETH en 15 minutes.",
        lecture: "Il indique si le prix s'est éloigné de ses moyennes ou du VWAP, et si le volume accompagne ce mouvement.",
        limites: "Disponible seulement pour BTC-USDT-SWAP et ETH-USDT-SWAP en 15 minutes. Purement descriptif." } },

    // Structure
    { id: "pivots-sr", nom: "Pivots S/R", famille: "structure", type: "Lignes sur le prix",
      lien: adaptCase("toggleSR"), affichage: { type: "courbe", cible: "prix" },
      aide: { mesure: "Des supports et résistances tirés des pivots : des sommets et des creux où le prix a changé de sens.",
        lecture: "Un support est une zone où les baisses se sont arrêtées dans le passé ; une résistance, une zone où les hausses se sont arrêtées.",
        limites: "Ces niveaux sont des zones approximatives, pas des barrières exactes. Le prix peut les traverser." } },
    { id: "niveaux-v49", nom: "Niveaux & biais · NIVEAUX v4.9", famille: "structure", type: "Repères sur le prix",
      lien: adaptCase("toggleLotBNiveaux"), affichage: { type: "courbe", cible: "prix" },
      aide: { mesure: "Des repères de prix connus : le plus haut et le plus bas de la veille (PDH, PDL), la clôture du mois précédent, des chiffres ronds et des pivots.",
        lecture: "Ils servent de points de repère pour situer le prix actuel par rapport aux séances précédentes.",
        limites: "Ce sont des niveaux de référence, souvent surveillés, mais le prix ne réagit pas toujours à leur approche." } },
    { id: "liquidite-sweep", nom: "Liquidité / Sweep", famille: "structure", type: "Zones sur le prix",
      lien: adaptCase("toggleSmcLiq"), affichage: { type: "zones", cible: "prix" },
      aide: { mesure: "Les zones où plusieurs sommets ou creux proches ont été formés, et les « sweeps » : une mèche qui dépasse brièvement ces zones avant que la bougie ne clôture de l'autre côté.",
        lecture: "Ces zones marquent des endroits où des ordres étaient probablement regroupés. Un sweep montre que le prix y est passé rapidement.",
        limites: "Lecture pédagogique sur bougies fermées. L'emplacement réel des ordres n'est pas visible." } },
    { id: "fvg", nom: "Fair Value Gaps (FVG)", famille: "structure", type: "Zones sur le prix",
      lien: adaptCase("toggleSmcFvg"), affichage: { type: "zones", cible: "prix" },
      aide: { mesure: "Les « trous de prix » laissés par un mouvement rapide : un espace entre la mèche d'une bougie et celle de la bougie située deux rangs plus loin.",
        lecture: "Seuls les trous non encore comblés sont affichés. Ils marquent une zone que le prix a traversée vite.",
        limites: "Un trou peut rester ouvert longtemps ou ne jamais être revisité. Lecture pédagogique." } },
    { id: "bos-choch", nom: "BOS / CHoCH", famille: "structure", type: "Marqueurs sur le prix",
      lien: adaptCase("toggleSmcBos"), affichage: { type: "marqueurs", cible: "prix" },
      aide: { mesure: "Les cassures de structure : BOS quand le prix dépasse un sommet ou un creux dans le sens de la structure en cours, CHoCH quand il casse dans le sens opposé.",
        lecture: "BOS décrit la poursuite de la structure ; CHoCH décrit un possible changement de structure.",
        limites: "Le repérage dépend de la définition des pivots. Une cassure peut être suivie d'un retour en arrière. Lecture pédagogique." } },
    { id: "invalidation-smc", nom: "Invalidation structurelle", famille: "structure", type: "Ligne sur le prix",
      lien: adaptCase("toggleSmcInv"), affichage: { type: "courbe", cible: "prix" },
      aide: { mesure: "Le niveau structurel dont le franchissement en clôture rendrait caduque la lecture de structure en cours.",
        lecture: "Il sert à savoir à partir de quel prix la structure observée ne tient plus.",
        limites: "C'est un repère de lecture, recalculé selon la structure. Lecture pédagogique." } },

    // Dérivés
    { id: "funding", nom: "Funding Rate · 8 h", famille: "derives", type: "Panneau · onglet PRISM",
      lien: adaptPanneau("prism", ["#fundingV2Card"]), affichage: { type: "panneau", cible: "panneau" },
      aide: { mesure: "Le taux de financement des contrats perpétuels OKX, échangé toutes les 8 heures entre positions longues et courtes.",
        lecture: "Un taux positif signifie que les positions longues paient les courtes, signe d'une demande plus forte côté long ; un taux négatif, l'inverse.",
        limites: "Le taux varie selon la plateforme et peut changer vite. Des repères comme ±0,01 % ou ±0,05 % sont indicatifs." } },
    { id: "open-interest", nom: "Open Interest", famille: "derives", type: "Panneau · onglet Dérivés",
      lien: adaptPanneau("deriv", ["#derivOiCard", "#derivOiHistCard"]), affichage: { type: "panneau", cible: "panneau" },
      aide: { mesure: "Le nombre total de contrats à terme encore ouverts sur OKX, en contrats et en dollars estimés, avec son historique récent.",
        lecture: "Un open interest qui monte indique que de nouvelles positions s'ouvrent ; s'il baisse, des positions se ferment.",
        limites: "Il ne dit pas qui a raison entre acheteurs et vendeurs. Les relevés d'historique sont collectés localement et peuvent être incomplets au début." } },
    { id: "murs-carnet", nom: "Carnet d'ordres · Murs", famille: "derives", type: "Panneau · onglet Dérivés",
      lien: adaptPanneau("deriv", ["#derivBookCard"]), affichage: { type: "tableau", cible: "panneau" },
      aide: { mesure: "Les plus gros ordres en attente dans le carnet OKX (top 20), côté acheteurs (bid) et côté vendeurs (ask), et l'équilibre entre les deux côtés.",
        lecture: "Un mur est un ordre nettement plus gros que les autres à un niveau de prix. La barre montre la part des acheteurs et des vendeurs.",
        limites: "Les ordres du carnet peuvent être retirés à tout moment. Un mur visible n'est pas forcément un mur réel." } },
    { id: "liquidations", nom: "Liquidations récentes", famille: "derives", type: "Panneau · onglet Dérivés",
      lien: adaptPanneau("deriv", ["#derivLiqCard"]), affichage: { type: "tableau", cible: "panneau" },
      aide: { mesure: "Les positions à effet de levier fermées de force récemment par OKX, séparées entre positions longues et courtes.",
        lecture: "Beaucoup de longs liquidés accompagnent souvent une baisse rapide ; beaucoup de shorts liquidés, une hausse rapide.",
        limites: "Les données publiques de liquidation peuvent être partielles. Elles décrivent ce qui s'est passé, pas ce qui va suivre." } },

    // Temps et sessions
    { id: "sessions", nom: "Sessions horaires", famille: "temps", type: "Zones sur le prix",
      lien: adaptCase("toggleSessions"), affichage: { type: "zones", cible: "prix" },
      aide: { mesure: "Les grandes plages horaires de marché (Asie, Europe, États-Unis), affichées sur le graphique à l'heure de Paris.",
        lecture: "Elles permettent de voir à quel moment de la journée un mouvement s'est produit, car l'activité varie selon les sessions.",
        limites: "Les horaires sont indicatifs et décalés lors des changements d'heure. Le marché crypto fonctionne 24 h/24." } },

    // Risque
    { id: "simulateur-risque", nom: "Simulateur de risque", famille: "risque", type: "Panneau · onglet PRISM",
      lien: adaptPanneau("prism", ["#v120RiskSimCard"]), affichage: { type: "tableau", cible: "panneau" },
      aide: { mesure: "Un calculateur pédagogique : à partir d'un capital, d'un risque choisi et d'une distance, il estime la taille de position correspondante, frais compris.",
        lecture: "Plus la distance choisie est grande, plus la taille de position calculée pour un même risque est petite.",
        limites: "C'est une simulation. Les frais, le glissement réel et les mouvements brusques peuvent donner un résultat différent." } }
  ];

  // ---------- Registre extensible ----------
  function normaliser(def) {
    if (!def || typeof def !== "object") throw new Error("Indicateur : définition manquante");
    var id = String(def.id || "").trim();
    if (!id) throw new Error("Indicateur : id manquant");
    var fam = def.famille || def.family || "autres";
    if (!FAMILLES.some(function (f) { return f.id === fam; })) {
      FAMILLES.push({ id: fam, nom: def.familleNom || fam });
    }
    var aide = def.aide || def.help || {};
    return {
      id: id,
      nom: def.nom || def.name || id,
      famille: fam,
      type: def.type || libelleAffichage(def.affichage || def.display),
      parametresParDefaut: def.parametresParDefaut || def.defaultParams || def.params || {},
      compute: typeof def.compute === "function" ? def.compute : null,
      affichage: def.affichage || def.display || null,
      aide: {
        mesure: aide.mesure || aide.measures || "",
        lecture: aide.lecture || aide.read || "",
        limites: aide.limites || aide.limits || ""
      },
      lien: def.lien || null,
      futur: !def.lien,
      actifParDefaut: !!def.actifParDefaut
    };
  }

  function libelleAffichage(a) {
    if (!a) return "Module";
    var t = typeof a === "string" ? a : a.type;
    var noms = { courbe: "Courbe sur le prix", panneau: "Panneau séparé", zones: "Zones", marqueurs: "Marqueurs", tableau: "Tableau" };
    return noms[t] || "Module";
  }

  function register(def) {
    var d = normaliser(def);
    var i = registre.findIndex(function (x) { return x.id === d.id; });
    if (i >= 0) registre[i] = d; else registre.push(d);
    if (d.futur && !(d.id in etatsModules)) etatsModules[d.id] = d.actifParDefaut;
    rendre();
    return d;
  }

  function trouver(id) { return registre.filter(function (x) { return x.id === id; })[0] || null; }

  function estActif(d) {
    if (d.lien) return !!d.lien.lire();
    return !!etatsModules[d.id];
  }

  function definirActif(id, v) {
    var d = trouver(id);
    if (!d) return false;
    if (d.lien) d.lien.ecrire(!!v);
    else {
      etatsModules[d.id] = !!v;
      try {
        document.dispatchEvent(new CustomEvent("prism:indicateur-change", { detail: { id: d.id, actif: !!v, parametres: d.parametresParDefaut } }));
      } catch (e) {}
    }
    synchroniser();
    return true;
  }

  // ---------- Interface ----------
  var panneauEl = null;

  function echapper(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }

  function construireOnglet() {
    var nav = $(".side-tabs");
    var sidebar = $(".sidebar");
    if (!nav || !sidebar || document.getElementById("tab-indicateurs")) return;
    var btn = document.createElement("button");
    btn.type = "button";
    btn.className = "side-tab prism-ind-tab";
    btn.dataset.tab = "indicateurs";
    btn.setAttribute("role", "tab");
    btn.setAttribute("aria-selected", "false");
    btn.id = "prismIndTabBtn";
    btn.innerHTML = 'Indicateurs <span class="count-pill" id="prismIndCount">0</span>';
    var ref = nav.querySelector('.side-tab[data-tab="prism"]');
    if (ref && ref.nextSibling) nav.insertBefore(btn, ref.nextSibling); else nav.appendChild(btn);

    panneauEl = document.createElement("div");
    panneauEl.className = "tab-pane prism-ind-pane";
    panneauEl.id = "tab-indicateurs";
    panneauEl.setAttribute("role", "tabpanel");
    panneauEl.setAttribute("aria-label", "Indicateurs");
    sidebar.appendChild(panneauEl);

    btn.addEventListener("click", function () { ouvrirPanneauIndicateurs(); });
    garderOngletVisible(btn);
  }

  function garderOngletVisible(btn) {
    // Les espaces (ui_v140) masquent les onglets hors de leur liste : l'onglet Indicateurs reste visible partout.
    var montrer = function () { if (btn.classList.contains("v140-sub-hidden")) btn.classList.remove("v140-sub-hidden"); };
    montrer();
    new MutationObserver(montrer).observe(btn, { attributes: true, attributeFilter: ["class"] });
    var nav = $(".side-tabs");
    if (nav) new MutationObserver(function () {
      if (!btn.isConnected) {
        var ref = nav.querySelector('.side-tab[data-tab="prism"]');
        if (ref && ref.nextSibling) nav.insertBefore(btn, ref.nextSibling); else nav.appendChild(btn);
      }
      montrer();
    }).observe(nav, { childList: true });
  }

  function ouvrirPanneauIndicateurs() {
    espaceMarche();
    $$(".side-tab").forEach(function (t) {
      var a = t.dataset.tab === "indicateurs";
      t.classList.toggle("active", a);
      t.setAttribute("aria-selected", String(a));
    });
    $$(".tab-pane").forEach(function (p) { p.classList.toggle("active", p.id === "tab-indicateurs"); });
    $$(".v140-quick-sub").forEach(function (q) { q.classList.remove("active"); });
    synchroniser();
    var side = $(".sidebar");
    if (side && panneauEl && window.matchMedia && window.matchMedia("(max-width: 900px)").matches) {
      panneauEl.scrollIntoView({ behavior: "smooth", block: "start" });
    }
  }

  function construireBoutonGraphique() {
    var barre = $(".chart-toolbar");
    if (!barre || document.getElementById("prismIndChartBtn")) return;
    var b = document.createElement("button");
    b.type = "button";
    b.id = "prismIndChartBtn";
    b.className = "prism-ind-chart-btn";
    b.setAttribute("aria-controls", "tab-indicateurs");
    b.innerHTML = '<span aria-hidden="true">☰</span> Indicateurs';
    var meta = barre.querySelector(".chart-meta");
    if (meta) barre.insertBefore(b, meta); else barre.appendChild(b);
    b.addEventListener("click", function () { ouvrirPanneauIndicateurs(); });
  }

  function rendre() {
    if (!panneauEl) return;
    var html = '<div class="prism-ind-head"><h2>Indicateurs</h2><span class="prism-ind-sub">Cochez pour afficher · « ? » pour comprendre</span></div>' +
      '<p class="prism-ind-note">Chaque indicateur décrit le marché. Lecture pédagogique, sur bougies fermées lorsque c\'est indiqué.</p>';
    FAMILLES.forEach(function (f) {
      var items = registre.filter(function (d) { return d.famille === f.id; });
      if (!items.length) return;
      html += '<section class="prism-ind-fam" data-famille="' + echapper(f.id) + '"><h3>' + echapper(f.nom) + ' <span class="prism-ind-fam-n">' + items.length + '</span></h3><ul>';
      items.forEach(function (d) {
        var dispo = !d.lien || d.lien.disponible();
        html += '<li class="prism-ind-row" data-ind="' + echapper(d.id) + '">' +
          '<label class="prism-ind-label"><input type="checkbox" class="prism-ind-check" data-ind="' + echapper(d.id) + '"' + (dispo ? "" : " disabled") + '>' +
          '<span class="prism-ind-nom">' + echapper(d.nom) + '<small>' + echapper(d.type || "") + (dispo ? "" : " · indisponible") + '</small></span></label>' +
          '<button type="button" class="prism-ind-help" data-ind="' + echapper(d.id) + '" aria-expanded="false" aria-label="Comprendre : ' + echapper(d.nom) + '">?</button>' +
          '<div class="prism-ind-aide" hidden>' +
          '<p><strong>Ce qu\'il mesure</strong> ' + echapper(d.aide.mesure) + '</p>' +
          '<p><strong>Comment le lire</strong> ' + echapper(d.aide.lecture) + '</p>' +
          '<p><strong>Ses limites</strong> ' + echapper(d.aide.limites) + '</p>' +
          '</div></li>';
      });
      html += "</ul></section>";
    });
    panneauEl.innerHTML = html;

    $$(".prism-ind-check", panneauEl).forEach(function (c) {
      c.addEventListener("change", function () { definirActif(c.dataset.ind, c.checked); });
    });
    $$(".prism-ind-help", panneauEl).forEach(function (b) {
      b.addEventListener("click", function () {
        var row = b.closest(".prism-ind-row");
        var aide = row && row.querySelector(".prism-ind-aide");
        if (!aide) return;
        var ouvrir = aide.hidden;
        $$(".prism-ind-aide", panneauEl).forEach(function (a) { a.hidden = true; });
        $$(".prism-ind-help", panneauEl).forEach(function (x) { x.setAttribute("aria-expanded", "false"); x.classList.remove("open"); });
        if (ouvrir) { aide.hidden = false; b.setAttribute("aria-expanded", "true"); b.classList.add("open"); }
      });
    });
    synchroniser();
  }

  function synchroniser() {
    if (!panneauEl) return;
    var n = 0;
    registre.forEach(function (d) {
      var c = panneauEl.querySelector('.prism-ind-check[data-ind="' + d.id + '"]');
      var actif = estActif(d);
      if (actif) n++;
      if (c && c.checked !== actif) c.checked = actif;
      var row = panneauEl.querySelector('.prism-ind-row[data-ind="' + d.id + '"]');
      if (row) row.classList.toggle("actif", actif);
    });
    var pill = document.getElementById("prismIndCount");
    if (pill) pill.textContent = String(n);
  }

  function init() {
    construireOnglet();
    construireBoutonGraphique();
    EXISTANTS.forEach(function (d) { registre.push(normaliser(d)); });
    rendre();
    // Synchronisation inverse : tout changement fait depuis les contrôles existants se reflète ici.
    document.addEventListener("change", function () { setTimeout(synchroniser, 0); }, true);
    document.addEventListener("click", function () { setTimeout(synchroniser, 0); }, true);
    setInterval(synchroniser, 1500);
  }

  window.PrismIndicateurs = {
    __v: "01",
    register: register,
    list: function () { return registre.map(function (d) { return { id: d.id, nom: d.nom, famille: d.famille, actif: estActif(d), futur: d.futur }; }); },
    familles: function () { return FAMILLES.slice(); },
    setActive: definirActif,
    isActive: function (id) { var d = trouver(id); return d ? estActif(d) : null; },
    open: ouvrirPanneauIndicateurs,
    sync: synchroniser
  };

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init); else init();
})();
