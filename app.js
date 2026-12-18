/* Quiz secourisme — logique de l'application
 *
 * Principes :
 *  - les questions sont identifiées par un identifiant stable (champ « id »),
 *    jamais par leur texte ;
 *  - un lot de 10 questions ne contient jamais deux fois la même question ;
 *  - la progression est lue d'abord dans les profils, avec repli sur localStorage.
 */
(function () {
  "use strict";

  var TOTAL = 10;          /* taille visée d'un lot (et d'un cycle complet) */
  var MIN_LOT = 7;         /* un lot peut descendre jusque-là pour finir un cycle pile */
  var TIME = 30;
  var LETTERS = ["A", "B", "C", "D"];
  var REVIEW = "Révision de mes erreurs";
  var LEVELS = ["tous", "PSC", "PSE1", "PSE2"];
  var levelKey = "quizPSELevel_v2_classique";
  var pendingKeyBase = "quizPSELot_v2_";
  var scoresKey = "quizPSEScores_v2_lots";
  var errorsKey = "quizPSEErrors_v2_lot";
  var MAX_SCORES = 20;
  var applyUpdateWhenIdle = function () {};

  /* Les 9 thématiques « socle » : elles forment aussi le mode classique. */
  var CLASSIC = [
    "Attitude et comportement",
    "Urgences vitales",
    "RCP et DAE",
    "Obstruction des voies aériennes",
    "Évaluation neurologique",
    "Hémorragies et pansements",
    "Position latérale de sécurité",
    "Malaises et affections",
    "Traumatismes et brûlures"
  ];

  var THEMES = [
    { cat: "Attitude et comportement", icon: "🛡️" },
    { cat: "Urgences vitales", icon: "🚨" },
    { cat: "RCP et DAE", icon: "❤️" },
    { cat: "Obstruction des voies aériennes", icon: "🫁" },
    { cat: "Évaluation neurologique", icon: "🧠" },
    { cat: "Hémorragies et pansements", icon: "🩸" },
    { cat: "Position latérale de sécurité", icon: "↩️" },
    { cat: "Malaises et affections", icon: "⚕️" },
    { cat: "Traumatismes et brûlures", icon: "🔥" },
    { cat: "Traumatisme du rachis et immobilisation", icon: "🦴" },
    { cat: "Matériel et oxygénothérapie", icon: "🧰" }
  ];

  /* ---------- état ---------- */
  var qs = [];
  var cur = 0;
  var left = TIME;
  var timer = null;
  var answered = false;
  var currentTheme = "";
  var reviewOrigin = "";      /* thématique d'origine quand on rejoue ses erreurs */
  var score = 0;
  var history = [];
  var levelFilter = "tous";   /* filtre de niveau appliqué au mode classique */
  var pending = null;        /* lot en cours : questions non posées à restituer */

  /* ---------- utilitaires ---------- */
  function $(id) { return document.getElementById(id); }

  function esc(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, function (m) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#039;" }[m];
    });
  }

  function shuffle(a) {
    for (var i = a.length - 1; i > 0; i--) {
      var j = Math.floor(Math.random() * (i + 1));
      var t = a[i]; a[i] = a[j]; a[j] = t;
    }
    return a;
  }

  /* Accès protégé au stockage : un mode privé ou saturé ne doit pas casser l'application. */
  function storeGet(key) {
    try { return window.localStorage.getItem(key); } catch (e) { return null; }
  }
  function storeSet(key, value) {
    try { window.localStorage.setItem(key, value); } catch (e) { /* ignoré */ }
  }
  function storeRemove(key) {
    try { window.localStorage.removeItem(key); } catch (e) { /* ignoré */ }
  }
  function storeKeys() {
    try {
      var out = [];
      for (var i = 0; i < window.localStorage.length; i++) out.push(window.localStorage.key(i));
      return out;
    } catch (e) { return []; }
  }

  function poolKey(mode) { return "quizPSEPool_v2_" + mode; }
  function seenKey(mode) { return "quizPSEPrevious_v2_" + mode; }

  function readJSON(key, fallback) {
    var raw = storeGet(key);
    if (!raw) return fallback;
    try {
      var v = JSON.parse(raw);
      return v == null ? fallback : v;
    } catch (e) { return fallback; }
  }

  /* ---------- banque de questions ---------- */
  function getBank() {
    var bank = (typeof QUESTION_BANK !== "undefined") ? QUESTION_BANK : window.QUESTION_BANK;
    if (!Array.isArray(bank)) return [];
    return bank.filter(function (item) {
      return item && item.id && item.q && Array.isArray(item.opts) &&
        item.opts.length === 4 && typeof item.c === "number" &&
        item.c >= 0 && item.c < item.opts.length;
    });
  }

  /* Un mode est soit une thématique, soit « classique », éventuellement suivi
   * du niveau choisi (« classique:PSE2 ») : la clé de cycle distingue donc
   * proprement les progressions par niveau. */
  function parseMode(mode) {
    if (mode.indexOf("classique:") === 0) return { theme: "classique", level: mode.slice(10) };
    return { theme: mode, level: "tous" };
  }

  function bankFor(mode) {
    var bank = getBank();
    var m = parseMode(mode);
    if (m.level !== "tous") {
      /* Un niveau choisi couvre toutes les thématiques de ce niveau : le PSE2
       * n'existe que dans deux thématiques, hors du socle des neuf. */
      bank = bank.filter(function (q) { return q.level === m.level; });
    } else if (m.theme === "classique") {
      bank = bank.filter(function (q) { return CLASSIC.indexOf(q.cat) !== -1; });
    } else {
      bank = bank.filter(function (q) { return q.cat === m.theme; });
    }
    return bank;
  }

  function countsByTheme() {
    var counts = {};
    getBank().forEach(function (q) { counts[q.cat] = (counts[q.cat] || 0) + 1; });
    return counts;
  }

  /* Libellé lisible du mode courant : le même mot partout (en-tête de lot,
   * écran de résultat), pour qu'ils ne divergent jamais. */
  function modeLabel(mode) {
    if (mode === REVIEW) return REVIEW;
    var m = parseMode(mode);
    if (m.theme === "classique") {
      return m.level === "tous" ? "Mode classique" : m.level + " · toutes thématiques";
    }
    return mode || "Quiz";
  }

  /* ---------- navigation entre les écrans ---------- */
  function show(id) {
    ["home", "memo", "revision", "quiz", "done", "videos"].forEach(function (x) {
      var el = $(x);
      if (el) el.classList.toggle("hidden", x !== id);
    });
    /* L'écran de résultat a déjà ses propres boutons : le bouton « Accueil »
     * de l'en-tête n'y a rien à faire. */
    $("top-home").classList.toggle("hidden", id === "home" || id === "done");
  }

  function goHome() {
    closeVideo();
    stopTimer();
    /* Quitter un lot en cours remet dans le cycle les questions qui n'ont pas
     * été posées : rien n'est consommé sans avoir été affiché. */
    if ($("quiz") && !$("quiz").classList.contains("hidden")) abortLot();
    show("home");
    buildThemes();
    window.scrollTo(0, 0);
    applyUpdateWhenIdle();
  }

  /* ---------- les 15 vidéos de révision PSE ---------- */
  var VIDEO_TITLES = [
    "Les quatre regards", "Sécuriser l’intervention",
    "Repérer de nombreuses victimes", "Arrêter l’hémorragie",
    "Libérer les voies aériennes", "Réanimer une victime",
    "Maintenir les voies aériennes libres", "Limiter une détresse vitale",
    "Choisir la position d’attente", "Prendre en charge une plaie",
    "Prendre en charge une brûlure", "Prendre en charge un traumatisme",
    "Prendre en charge un malaise", "Les atteintes circonstancielles",
    "Surveiller et transporter la victime"
  ];

  function closeVideo() {
    var player = $("pse-player");
    if (player.hasAttribute("src")) {
      player.pause();
      player.removeAttribute("src");
      player.load();
    }
    $("video-panel").classList.add("hidden");
    $("video-error").classList.add("hidden");
    $("pse-playlist").querySelectorAll('[aria-pressed="true"]').forEach(function (btn) {
      btn.setAttribute("aria-pressed", "false");
    });
  }

  function showVideos() {
    var list = $("pse-playlist");
    if (!list.childElementCount) {
      VIDEO_TITLES.forEach(function (title, i) {
        var item = document.createElement("li");
        var btn = document.createElement("button");
        btn.type = "button";
        btn.className = "secondary";
        btn.textContent = "LOGI " + String(i).padStart(2, "0") + " · " + title;
        btn.dataset.episode = String(i);
        btn.setAttribute("aria-pressed", "false");
        item.appendChild(btn);
        list.appendChild(item);
      });
    }
    show("videos");
    window.scrollTo(0, 0);
    $("videos-title").focus();
  }

  function selectVideo(event) {
    var btn = event.target.closest("button[data-episode]");
    if (!btn) return;
    var episode = Number(btn.dataset.episode);
    if (!Number.isInteger(episode) || episode < 0 || episode >= VIDEO_TITLES.length) return;
    var player = $("pse-player");
    if (btn.getAttribute("aria-pressed") !== "true" || player.error) {
      closeVideo();
      btn.setAttribute("aria-pressed", "true");
      $("video-title").textContent = btn.textContent;
      $("video-panel").classList.remove("hidden");
      player.src = "./assets/pse/logi-" + String(episode).padStart(2, "0") + ".mp4";
      player.load();
    }
    $("video-title").focus();
  }

  /* ---------- écran d'accueil ---------- */
  function buildThemes() {
    var counts = countsByTheme();
    var host = $("themes");
    if (!host) return;
    host.innerHTML = "";

    THEMES.forEach(function (theme) {
      var total = counts[theme.cat] || 0;
      if (!total) return;
      var pool = readPool(theme.cat);
      var remaining = pool.length;
      var row = document.createElement("div");
      row.className = "theme-row";

      var btn = document.createElement("button");
      btn.type = "button";
      btn.className = "theme-btn" + (total > remaining ? " seen" : "");
      btn.dataset.theme = theme.cat;
      btn.setAttribute("aria-label", theme.cat + " : " + total + " questions, " + remaining + " restantes dans le cycle");
      btn.innerHTML =
        '<span class="theme-icon" aria-hidden="true">' + theme.icon + "</span>" +
        '<span class="theme-text">' +
        '<span class="theme-name">' + esc(theme.cat) + "</span>" +
        '<span class="theme-count"><strong>' + total + " questions</strong> · " +
        (remaining ? remaining + " restantes" : "nouveau cycle") + "</span>" +
        "</span>" +
        '<span class="theme-arrow" aria-hidden="true">›</span>';

      /* Réinitialisation limitée à cette thématique, à côté du bouton de
       * lancement pour ne pas l'alourdir. */
      var reset = document.createElement("button");
      reset.type = "button";
      reset.className = "theme-reset";
      reset.dataset.theme = theme.cat;
      reset.title = "Réinitialiser la progression : " + theme.cat;
      reset.setAttribute("aria-label", "Réinitialiser la progression de la thématique " + theme.cat);
      reset.innerHTML = '<span aria-hidden="true">♻️</span>';

      row.appendChild(btn);
      row.appendChild(reset);
      host.appendChild(row);
    });

    var classicKey = classicMode();
    var classicTotal = bankFor(classicKey).length;
    var classicRemaining = readPool(classicKey).length;
    $("classic-count").innerHTML = "<strong>" + classicTotal + " questions</strong> · " +
      (classicRemaining ? classicRemaining + " restantes" : "nouveau cycle");

    var total = getBank().length;
    $("bank-total").textContent = total;
    $("bank-themes").textContent = THEMES.filter(function (t) { return counts[t.cat]; }).length;
    renderRecent();
    renderLastErrors();
  }

  function readPool(mode) {
    var bank = bankFor(mode);
    var valid = {};
    bank.forEach(function (q) { valid[q.id] = true; });
    var pool = readJSON(poolKey(mode), []);
    if (!Array.isArray(pool)) return [];
    /* Un identifiant ne doit jamais compter deux fois dans un cycle, même si
     * le stockage a été altéré ou vient d'une version antérieure. */
    var unique = {};
    return pool.filter(function (id) {
      if (!valid[id] || unique[id]) return false;
      unique[id] = true;
      return true;
    });
  }

  function writePool(mode, pool, previousIds) {
    storeSet(poolKey(mode), JSON.stringify(pool));
    storeSet(seenKey(mode), JSON.stringify(previousIds || []));
  }

  /* ---------- filtre de niveau du mode classique ---------- */
  function normalizeLevel(level) {
    return LEVELS.indexOf(level) === -1 ? "tous" : level;
  }

  function classicMode() {
    return levelFilter === "tous" ? "classique" : "classique:" + levelFilter;
  }

  function setLevel(level) {
    levelFilter = normalizeLevel(level);
    storeSet(levelKey, levelFilter);
    renderLevelFilter();
    buildThemes();
  }

  function renderLevelFilter() {
    var host = $("level-filter");
    if (!host) return;
    Array.prototype.forEach.call(host.querySelectorAll(".level-btn"), function (btn) {
      btn.setAttribute("aria-pressed", btn.dataset.level === levelFilter ? "true" : "false");
    });
  }

  /* ---------- historique local des scores ---------- */
  function readScores() {
    var list = readJSON(scoresKey, []);
    if (!Array.isArray(list)) return [];
    return list.filter(function (s) {
      return s && typeof s.score === "number" && typeof s.size === "number" && s.size > 0;
    });
  }

  function saveScore(mode, value, size) {
    var list = readScores();
    list.unshift({ mode: mode, score: value, size: size, at: Date.now() });
    storeSet(scoresKey, JSON.stringify(list.slice(0, MAX_SCORES)));
  }

  /* ---------- erreurs du dernier lot ---------- */
  function saveErrors(mode, ids) {
    if (!ids || !ids.length) { storeRemove(errorsKey); return; }
    storeSet(errorsKey, JSON.stringify({ mode: mode, ids: ids.slice(0, 50) }));
  }

  function readErrors() {
    var saved = readJSON(errorsKey, null);
    if (!saved || !Array.isArray(saved.ids)) return null;
    var valid = {};
    getBank().forEach(function (q) { valid[q.id] = true; });
    var ids = saved.ids.filter(function (id) { return valid[id]; });
    return ids.length ? { mode: saved.mode, ids: ids } : null;
  }

  function renderLastErrors() {
    var btn = $("last-errors-btn");
    if (!btn) return;
    var last = readErrors();
    btn.classList.toggle("hidden", !last);
    btn.textContent = last
      ? "🎯 Réviser les erreurs du dernier lot (" + last.ids.length + ")"
      : "🎯 Réviser les erreurs du dernier lot";
  }

  function renderRecent() {
    var host = $("recent-lots");
    if (!host) return;
    var list = readScores().slice(0, 5);
    if (!list.length) {
      host.classList.add("hidden");
      host.innerHTML = "";
      return;
    }
    host.classList.remove("hidden");
    host.innerHTML = '<h2 class="section-title">📈 Vos derniers lots</h2><ul class="recent-list">' +
      list.map(function (s) {
        return '<li class="recent-item"><span>' + esc(modeLabel(s.mode)) + "</span><b>" +
          s.score + " / " + s.size + "</b><span>" + Math.round(s.score / s.size * 100) + " %</span></li>";
      }).join("") + "</ul>";
  }

  /* ---------- lot en cours ---------- *
   * Le cycle est écrit dès le tirage (la suite est décidée à l'avance), mais le
   * lot est mémorisé : s'il est interrompu, ses questions non posées y sont
   * réinjectées. Auparavant, quitter après la première question en consommait
   * neuf qui n'avaient jamais été affichées.
   */
  function commitLot() {
    if (!pending) return;
    storeRemove(pendingKeyBase + pending.mode);
    pending = null;
  }

  function abortLot() {
    if (!pending) return;
    var lot = pending;
    pending = null;
    storeRemove(pendingKeyBase + lot.mode);

    var answered = {};
    history.forEach(function (h) { answered[h.q.id] = true; });
    var answeredIds = lot.chosen.filter(function (id) { return answered[id]; });
    var unanswered = lot.chosen.filter(function (id) { return !answered[id]; });

    var pool = readPool(lot.mode);
    var known = {};
    pool.forEach(function (id) { known[id] = true; });
    var restored = pool.slice();
    unanswered.forEach(function (id) {
      if (known[id]) return;
      known[id] = true;
      restored.push(id);
    });
    writePool(lot.mode, restored, answeredIds);
  }

  /* Un rechargement en plein lot (mobile, fermeture d'onglet) ne doit pas
   * perdre les questions non posées : le lot mémorisé retourne au cycle. */
  function restoreInterruptedLots() {
    storeKeys().forEach(function (key) {
      if (key.indexOf(pendingKeyBase) !== 0) return;
      var mode = key.slice(pendingKeyBase.length);
      var lot = readJSON(key, null);
      storeRemove(key);
      if (!lot || !Array.isArray(lot.chosen) || !mode) return;

      var valid = {};
      bankFor(mode).forEach(function (q) { valid[q.id] = true; });
      var pool = readPool(mode);
      var known = {};
      pool.forEach(function (id) { known[id] = true; });
      var restored = pool.slice();
      lot.chosen.forEach(function (id) {
        if (!valid[id] || known[id]) return;
        known[id] = true;
        restored.push(id);
      });
      writePool(mode, restored, []);
    });
  }

  function resetTheme(theme) {
    if (!theme) return;
    if (!window.confirm("Effacer la progression de « " + theme + " » ?\n\n" +
      "Cette thématique repartira d'un cycle complet.")) return;
    storeRemove(poolKey(theme));
    storeRemove(seenKey(theme));
    storeRemove(pendingKeyBase + theme);
    if (pending && pending.mode === theme) pending = null;
    buildThemes();
    announce(theme + " : progression réinitialisée.");
  }

  function resetHistory() {
    /* Supprimer tout l'historique est irréversible : on demande confirmation
     * avant d'effacer, et non l'inverse. */
    if (!window.confirm("Effacer la progression enregistrée sur cet appareil ?\n\n" +
      "Chaque thématique repartira d'un cycle complet. Cette action est définitive.")) return;
    /* Une seule expression couvre aussi les cycles filtrés par niveau
     * (« classique:PSE2 ») et les lots en cours. */
    storeKeys().forEach(function (key) {
      if (/^quizPSE(Pool|Previous|Lot)_v2_/.test(key)) storeRemove(key);
    });
    pending = null;
    storeRemove(scoresKey);
    storeRemove(errorsKey);
    buildThemes();
    alert("Historique des questions réinitialisé : chaque thématique repart d'un cycle complet.");
  }

  /* ---------- tirage d'un lot ---------- *
   * Un « cycle » parcourt toutes les questions de la thématique une seule
   * fois. La taille des lots s'adapte pour que le cycle tombe juste :
   * chaque lot contient entre 7 et 10 questions (10 pour les grandes
   * thématiques) et aucune question n'est reposée avant la fin du cycle.
   * Un nouveau cycle commence par les questions qui n'étaient pas dans le
   * lot précédent.
   */
  function lotSize(remaining) {
    if (remaining <= TOTAL) return Math.max(1, remaining);
    /* Choisit la plus grande taille de lot (10 → 7) qui laisse une fin de
     * cycle d'au moins MIN_LOT questions. Sans cela, 241 questions donnaient
     * 24 lots de 10 puis un lot final d'une seule question. */
    for (var size = TOTAL; size >= MIN_LOT; size--) {
      var lots = Math.ceil(remaining / size);
      var last = remaining - size * (lots - 1);
      if (last >= MIN_LOT) return size;
    }
    /* Aucune taille ne convient (banque très courte) : repli sur la règle
     * historique, qui autorise un dernier lot court. */
    return Math.min(remaining, Math.max(MIN_LOT, Math.ceil(remaining / Math.ceil(remaining / TOTAL))));
  }

  function drawQuestions(mode) {
    var bank = bankFor(mode);
    if (bank.length < 4) return null;

    var byId = {};
    bank.forEach(function (q) { byId[q.id] = q; });

    var pool = readPool(mode);
    var previous = readJSON(seenKey(mode), []);
    if (!Array.isArray(previous)) previous = [];

    if (!pool.length) {
      /* Nouveau cycle : toutes les questions du thème, celles du lot
       * précédent reléguées en fin de cycle. */
      var previousSet = {};
      previous.forEach(function (id) { previousSet[id] = true; });
      var others = shuffle(bank.filter(function (q) { return !previousSet[q.id]; })
        .map(function (q) { return q.id; }));
      var last = shuffle(bank.filter(function (q) { return previousSet[q.id]; })
        .map(function (q) { return q.id; }));
      pool = others.concat(last);
    }

    var size = lotSize(pool.length);
    var chosenIds = pool.slice(0, size);
    var poolRest = pool.slice(size);

    /* Sécurité : jamais deux fois la même question dans un lot. */
    var seen = {};
    chosenIds = chosenIds.filter(function (id) {
      if (seen[id]) return false;
      seen[id] = true;
      return true;
    });

    writePool(mode, poolRest, chosenIds);
    /* Le lot reste « en cours » tant qu'il n'est pas terminé : c'est ce qui
     * permet de restituer au cycle les questions non posées en cas d'abandon. */
    pending = { mode: mode, chosen: chosenIds };
    storeSet(pendingKeyBase + mode, JSON.stringify(pending));
    return chosenIds.map(function (id) { return byId[id]; }).filter(Boolean);
  }

  function startQuiz(mode) {
    var bank = bankFor(mode);
    if (!bank.length) { alert("Aucune question trouvée pour cette thématique."); return; }
    if (bank.length < 4) { alert("Cette thématique ne contient pas assez de questions."); return; }

    var drawn = drawQuestions(mode);
    if (!drawn || !drawn.length) { alert("Impossible de composer un lot de questions."); return; }

    currentTheme = mode;
    reviewOrigin = "";
    score = 0;
    history = [];
    qs = drawn.map(function (item) {
      var options = item.opts.map(function (text, i) { return { text: text, ok: i === item.c }; });
      shuffle(options);
      return {
        id: item.id,
        cat: item.cat,
        level: item.level || "PSE1",
        q: item.q,
        opts: options.map(function (o) { return o.text; }),
        c: options.findIndex(function (o) { return o.ok; }),
        e: item.e || ""
      };
    });
    cur = 0;
    show("quiz");
    render();
  }

  /* ---------- illustration ---------- */
  function illustrationFor(question) {
    var cat = String(question.cat || "").toLowerCase();
    var text = String(question.q || "").toLowerCase();
    var icon = "✚", title = "SECOURS", sub = question.level || "PSE/PSC";
    if (cat.indexOf("hémorrag") !== -1 || text.indexOf("saign") !== -1 || text.indexOf("garrot") !== -1) {
      icon = "🩸"; title = "HÉMORRAGIE"; sub = "COMPRIMER · ALERTER";
    } else if (cat.indexOf("rcp") !== -1 || cat.indexOf("dae") !== -1 || text.indexOf("défibr") !== -1) {
      icon = "♥"; title = "RÉANIMATION"; sub = "RCP · DAE";
    } else if (cat.indexOf("obstruction") !== -1 || text.indexOf("étouff") !== -1) {
      icon = "🫁"; title = "VOIES AÉRIENNES"; sub = "DÉSOBSTRUCTION";
    } else if (cat.indexOf("neurolog") !== -1 || cat.indexOf("avc") !== -1 || text.indexOf("avpu") !== -1) {
      icon = "🧠"; title = "NEUROLOGIE"; sub = "ÉVALUATION";
    } else if (cat.indexOf("position latérale") !== -1 || text.indexOf("pls") !== -1) {
      icon = "↻"; title = "PLS"; sub = "POSITION DE SÉCURITÉ";
    } else if (cat.indexOf("malaise") !== -1 || text.indexOf("avc") !== -1 || text.indexOf("hypoglyc") !== -1) {
      icon = "⚕"; title = "MALAISE"; sub = "RECONNAÎTRE · ALERTER";
    } else if (cat.indexOf("brûl") !== -1 || text.indexOf("brûl") !== -1) {
      icon = "🔥"; title = "BRÛLURE"; sub = "REFROIDIR · PROTÉGER";
    } else if (cat.indexOf("rachis") !== -1 || cat.indexOf("immobilisation") !== -1 || text.indexOf("rachis") !== -1) {
      icon = "🦴"; title = "RACHIS"; sub = "IMMOBILISER";
    } else if (cat.indexOf("traumatis") !== -1 || text.indexOf("fracture") !== -1) {
      icon = "🩹"; title = "TRAUMATISME"; sub = "PROTÉGER · IMMOBILISER";
    } else if (cat.indexOf("matériel") !== -1 || text.indexOf("oxyg") !== -1) {
      icon = "O₂"; title = "MATÉRIEL"; sub = "OXYGÉNOTHÉRAPIE";
    } else if (cat.indexOf("attitude") !== -1 || text.indexOf("danger") !== -1 || text.indexOf("balisage") !== -1) {
      icon = "🛡"; title = "PROTECTION"; sub = "SÉCURISER · ALERTER";
    }
    var escSvg = function (v) {
      return String(v).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
    };
    return '<svg viewBox="0 0 760 170" role="img" aria-label="' + escSvg(title) + '">' +
      '<defs><linearGradient id="ig" x1="0" x2="1"><stop offset="0" stop-color="#e0433a"/>' +
      '<stop offset="1" stop-color="#f3c969"/></linearGradient>' +
      '<radialGradient id="rg"><stop stop-color="#ffffff22"/><stop offset="1" stop-color="#ffffff00"/></radialGradient></defs>' +
      '<rect width="760" height="170" fill="#0b2418"/>' +
      '<circle cx="650" cy="30" r="145" fill="url(#rg)"/>' +
      '<circle cx="120" cy="150" r="110" fill="#f3c96914"/>' +
      '<rect x="28" y="28" width="114" height="114" rx="28" fill="url(#ig)" opacity=".95"/>' +
      '<text x="85" y="103" text-anchor="middle" class="ill-main">' + escSvg(icon) + "</text>" +
      '<text x="175" y="72" class="ill-label">' + escSvg(title) + "</text>" +
      '<text x="175" y="102" fill="#fbf5e9" font-size="24" font-weight="800" font-family="system-ui,sans-serif">' + escSvg(sub) + "</text>" +
      '<path d="M175 121h430" stroke="#ffffff22"/>' +
      '<circle cx="625" cy="121" r="5" fill="#e0433a"/>' +
      '<circle cx="645" cy="121" r="5" fill="#e0433a" opacity=".55"/>' +
      '<circle cx="665" cy="121" r="5" fill="#e0433a" opacity=".25"/></svg>';
  }

  /* ---------- rendu d'une question ---------- */
  function announce(message) {
    var live = $("live");
    if (live) live.textContent = message;
  }

  function render() {
    if (!qs.length || !qs[cur]) { goHome(); return; }
    answered = false;
    stopTimer();

    var q = qs[cur];
    $("num").textContent = "Question " + (cur + 1) + " / " + qs.length;
    $("lot").textContent = modeLabel(currentTheme);
    $("bar").style.width = ((cur + 1) / qs.length * 100) + "%";
    $("bar-wrap").setAttribute("aria-valuenow", String(cur + 1));
    /* Les lots font 7 à 10 questions : le maximum doit suivre la taille réelle
     * du lot, sinon l'annonce « 8 sur 10 » ment à la fin d'un lot de 8. */
    $("bar-wrap").setAttribute("aria-valuemax", String(qs.length));
    $("bar-wrap").setAttribute("aria-valuetext", "Question " + (cur + 1) + " sur " + qs.length);
    $("cat").textContent = q.cat;
    $("level").textContent = "Niveau " + q.level;
    $("q").textContent = q.q;
    try { $("illustration").innerHTML = illustrationFor(q); }
    catch (e) { $("illustration").innerHTML = ""; }

    var feedback = $("feedback");
    feedback.className = "feedback hidden";
    feedback.innerHTML = "";
    $("next").classList.add("hidden");

    var host = $("answers");
    host.innerHTML = "";
    q.opts.forEach(function (text, i) {
      var btn = document.createElement("button");
      btn.type = "button";
      btn.className = "answer";
      btn.innerHTML = '<span class="letter" aria-hidden="true">' + LETTERS[i] + "</span><span>" + esc(text) + "</span>";
      btn.addEventListener("click", function () { answer(i); });
      host.appendChild(btn);
    });

    left = TIME;
    $("timer").classList.remove("paused");
    tick();
    startTimer();

    announce("Question " + (cur + 1) + " sur " + qs.length + ". " + q.q);
  }

  /* ---------- chronomètre ---------- *
   * Le décompte est arrêté dès que l'onglet passe en arrière-plan : les
   * minuteurs sont ralentis par le navigateur, et la question se fermait toute
   * seule sur un « temps écoulé » infligé hors écran. Le décompte reprend où il
   * s'était arrêté, sans pénalité. */
  function stopTimer() {
    if (timer) { clearInterval(timer); timer = null; }
  }

  function startTimer() {
    stopTimer();
    if (left <= 0) return;
    timer = setInterval(function () {
      left--;
      tick();
      if (left <= 0) {
        stopTimer();
        answer(-1);
      }
    }, 1000);
  }

  function pauseTimer() {
    if (!timer) return;
    var t = $("timer");
    if (t) { t.classList.add("paused"); t.setAttribute("aria-label", "Chronomètre en pause"); }
    stopTimer();
  }

  function resumeTimer() {
    var quizVisible = $("quiz") && !$("quiz").classList.contains("hidden");
    var t = $("timer");
    if (t) t.classList.remove("paused");
    if (quizVisible && !answered && !timer) { tick(); startTimer(); }
  }

  function tick() {
    var t = $("timer");
    t.textContent = left;
    t.classList.toggle("warn", left <= 10);
    t.setAttribute("aria-label", "Temps restant : " + left + " secondes");
  }

  /* ---------- réponse ---------- */
  function answer(choice) {
    if (answered) return;
    answered = true;
    stopTimer();

    var q = qs[cur];
    var buttons = $("answers").querySelectorAll(".answer");
    Array.prototype.forEach.call(buttons, function (btn, i) {
      btn.disabled = true;
      /* Le bon/mauvais état est porté par la couleur, par un glyphe ET par le
       * nom accessible : un lecteur d'écran et un daltonien doivent voir la
       * même chose qu'un œil valide. */
      var label = LETTERS[i] + ". " + q.opts[i];
      if (i === q.c) {
        btn.classList.add("correct");
        btn.innerHTML += '<span class="mark" aria-hidden="true">✓</span>';
        label = "Bonne réponse — " + label;
      } else if (i === choice) {
        btn.classList.add("wrong");
        btn.innerHTML += '<span class="mark" aria-hidden="true">✗</span>';
        label = "Votre réponse (incorrecte) — " + label;
      } else {
        btn.classList.add("void");
        label = "Non choisie — " + label;
      }
      btn.setAttribute("aria-label", label);
    });

    var good = choice === q.c;
    if (good) score++;
    history.push({ q: q, ok: good, chosen: choice });

    var feedback = $("feedback");
    if (good) {
      feedback.className = "feedback good";
      feedback.innerHTML = "<b>✅ Bonne réponse.</b> " + esc(q.e);
      announce("Bonne réponse. " + q.e);
    } else if (choice === -1) {
      feedback.className = "feedback bad";
      feedback.innerHTML = "<b>⏰ Temps écoulé.</b> Bonne réponse : <b>" + esc(q.opts[q.c]) + "</b><br>" + esc(q.e);
      announce("Temps écoulé. La bonne réponse était : " + q.opts[q.c]);
    } else {
      feedback.className = "feedback bad";
      feedback.innerHTML = "<b>❌ Mauvaise réponse.</b> Bonne réponse : <b>" + esc(q.opts[q.c]) + "</b><br>" + esc(q.e);
      announce("Mauvaise réponse. La bonne réponse était : " + q.opts[q.c]);
    }
    feedback.classList.remove("hidden");

    var next = $("next");
    next.textContent = cur < qs.length - 1 ? "Question suivante →" : "🏁 Voir le résultat";
    next.classList.remove("hidden");
    next.focus();
  }

  function nextQuestion() {
    cur++;
    if (cur >= qs.length) { commitLot(); showResult(); return; }
    render();
    window.scrollTo(0, 0);
  }

  /* ---------- fin de lot ---------- */
  function showResult() {
    stopTimer();
    var percent = Math.round(score / qs.length * 100);
    saveScore(currentTheme, score, qs.length);
    $("done-theme").textContent = currentTheme === REVIEW && reviewOrigin
      ? modeLabel(REVIEW) + " · " + modeLabel(reviewOrigin)
      : modeLabel(currentTheme);
    /* « Thématique : Niveau PSE2… » n'avait pas de sens pour un lot filtré. */
    $("done-label").textContent = currentTheme === REVIEW ? "Mode"
      : parseMode(currentTheme).level !== "tous" ? "Niveau" : "Thématique";
    $("done-score").textContent = score + " / " + qs.length;
    $("done-percent").textContent = percent + " % de bonnes réponses";

    var wrong = history.filter(function (h) { return !h.ok; });
    var hasWrong = wrong.length > 0;
    saveErrors(currentTheme, wrong.map(function (h) { return h.q.id; }));
    var reviewing = currentTheme === REVIEW;
    var recap = $("done-recap");
    if (!hasWrong) {
      recap.innerHTML = '<p class="done-perfect">Sans faute, bravo ! 🎉</p>';
    } else {
      recap.innerHTML = "<h3 class=\"section-title\">À revoir (" + wrong.length + ")</h3>" +
        wrong.map(function (h) {
          return '<article class="revision-card"><div class="r-theme">' + esc(h.q.cat) + "</div><h3>" +
            esc(h.q.q) + '</h3><div class="r-answer"><b>Bonne réponse :</b> ' + esc(h.q.opts[h.q.c]) +
            "</div><p>" + esc(h.q.e) + "</p></article>";
        }).join("");
    }

    $("done-again").textContent = reviewing
      ? (hasWrong ? "🔁 Rejouer les questions encore ratées"
                  : "🔁 Refaire un lot de la thématique d'origine")
      : "🔁 Refaire un lot de cette thématique";
    var reviewWrong = $("done-review-wrong");
    reviewWrong.classList.toggle("hidden", !hasWrong);
    var revise = $("done-revise");
    revise.classList.toggle("hidden", !hasWrong);
    revise.textContent = "📖 Revoir les explications (" + wrong.length + ")";

    announce("Lot terminé. Score : " + score + " sur " + qs.length + ".");
    $("bar").style.width = "100%";
    $("bar-wrap").setAttribute("aria-valuenow", String(qs.length));
    $("bar-wrap").setAttribute("aria-valuetext", "Lot terminé : " + score + " bonnes réponses sur " + qs.length);
    show("done");
    window.scrollTo(0, 0);
  }

  /* Rejoue uniquement les questions ratées. La thématique d'origine est
   * mémorisée : une fois les erreurs corrigées, « Refaire un lot » ramène au
   * thème plutôt qu'à l'accueil. */
  function replayMistakes() {
    var wrong = history.filter(function (h) { return !h.ok; });
    if (!wrong.length) return;
    if (currentTheme !== REVIEW) reviewOrigin = currentTheme;
    currentTheme = REVIEW;
    score = 0;
    history = [];
    qs = shuffle(wrong.map(function (h) { return h.q; })).map(function (q) {
      var options = q.opts.map(function (text, i) { return { text: text, ok: i === q.c }; });
      shuffle(options);
      return {
        id: q.id, cat: q.cat, level: q.level, q: q.q,
        opts: options.map(function (o) { return o.text; }),
        c: options.findIndex(function (o) { return o.ok; }),
        e: q.e
      };
    });
    cur = 0;
    show("quiz");
    render();
    window.scrollTo(0, 0);
  }

  /* ---------- mode révision ---------- */
  function showRevision(onlyIds) {
    stopTimer();
    var bank = getBank();
    var targeted = false;
    if (Array.isArray(onlyIds) && onlyIds.length) {
      var keep = {};
      onlyIds.forEach(function (id) { keep[id] = true; });
      bank = bank.filter(function (q) { return keep[q.id]; });
      targeted = bank.length > 0;
    }
    var list = $("revision-list");
    list.innerHTML = "";
    var groups = {};
    bank.forEach(function (q) {
      var key = q.cat || "PSE1";
      if (!groups[key]) groups[key] = [];
      groups[key].push(q);
    });
    Object.keys(groups).sort(function (a, b) { return a.localeCompare(b, "fr"); }).forEach(function (theme) {
      var title = document.createElement("h3");
      title.className = "section-title";
      title.textContent = theme + " (" + groups[theme].length + (groups[theme].length > 1 ? " questions)" : " question)");
      list.appendChild(title);
      groups[theme].forEach(function (q) {
        var card = document.createElement("article");
        card.className = "revision-card";
        card.innerHTML = '<div class="r-theme">' + esc(theme) + " · Niveau " + esc(q.level || "PSE1") + "</div>" +
          "<h3>" + esc(q.q) + "</h3>" +
          '<div class="r-answer"><b>Bonne réponse :</b> ' + esc(q.opts[q.c]) + "</div>" +
          "<p>" + esc(q.e || "") + "</p>";
        list.appendChild(card);
      });
    });
    $("revision-title").textContent = targeted ? "📖 Révision de mes erreurs" : "📖 Mode révision";
    $("revision-count").textContent = bank.length;
    /* Accord du libellé : « Les 1 questions » était visible en révision filtrée. */
    $("revision-sub").textContent = bank.length === 1
      ? (targeted ? "question ratée du dernier lot, avec sa bonne réponse et l'explication."
                  : "question, avec sa bonne réponse et l'explication.")
      : (targeted ? "questions ratées du dernier lot, avec leurs bonnes réponses et les explications."
                  : "questions, avec leurs bonnes réponses et les explications.");
    show("revision");
    window.scrollTo(0, 0);
  }

  /* ---------- fiche mémo ---------- */
  function showMemo() {
    stopTimer();
    show("memo");
    window.scrollTo(0, 0);
  }

  /* ---------- accès pour les tests automatisés (tools/test_lot.mjs) ---------- */
  if (typeof window !== "undefined") {
    window.quizPSE = {
      total: TOTAL,
      minLot: MIN_LOT,
      /* Taille réellement appliquée à un lot restant : les outils de contrôle
       * l'utilisent au lieu de recopier la formule. */
      lotSize: lotSize,
      themes: THEMES.map(function (t) { return t.cat; }),
      classic: CLASSIC.slice(),
      bank: getBank,
      draw: function (mode) { return (drawQuestions(mode) || []).map(function (q) { return q.id; }); },
      state: function () {
        return {
          theme: currentTheme,
          index: cur,
          score: score,
          size: qs.length,
          questions: qs.map(function (q) {
            return { id: q.id, q: q.q, cat: q.cat, level: q.level, opts: q.opts, c: q.c };
          })
        };
      },
      clear: function () {
        storeKeys().forEach(function (key) {
          if (/^quizPSE(Pool|Previous|Lot)_v2_/.test(key)) storeRemove(key);
        });
        storeRemove(scoresKey);
        storeRemove(errorsKey);
        pending = null;
      },
      keys: function () { return storeKeys().filter(function (k) { return /^quizPSE/.test(k); }); }
    };
  }

  /* ---------- animation de démarrage ---------- *
   * L'écran de démarrage reprend l'emblème de secourisme : le disque orange
   * se pose, les triangles se tracent, le nom s'affiche, puis
   * la page reprend la main. L'animation est purement décorative : elle ne
   * bloque jamais l'application (durée maximale garantie) et disparaît d'un
   * simple appui, d'une touche ou dès que « réduire les animations » est
   * demandé par l'utilisateur.
   */
  var SPLASH_MIN = 1400;   /* durée minimale à l'écran, en ms */
  var SPLASH_MAX = 2400;   /* au-delà, l'application reprend la main */
  var splashStart = 0;
  var splashTimers = [];

  function hideSplash() {
    var splash = $("splash");
    if (!splash || splash.classList.contains("off")) return;
    splashTimers.forEach(clearTimeout);
    splashTimers = [];
    splash.classList.add("off");
    window.removeEventListener("keydown", hideSplash);
    document.body.classList.remove("booting");
    document.body.classList.add("reveal");
    setTimeout(function () {
      if (splash.parentNode) splash.parentNode.removeChild(splash);
    }, 460);
  }

  function showSplash() {
    var splash = $("splash");
    if (!splash) return;

    var reduce = false;
    try {
      reduce = !!(window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches);
    } catch (e) { /* pas de matchMedia : on garde l'animation */ }
    if (reduce) {
      if (splash.parentNode) splash.parentNode.removeChild(splash);
      return;
    }

    /* Les tracés se dessinent à la longueur réelle du trait : on la mesure
     * quand le navigateur sait le faire (repli dans styles.css sinon). */
    Array.prototype.forEach.call(splash.querySelectorAll(".sp-trace"), function (path) {
      try {
        if (typeof path.getTotalLength !== "function") return;
        var len = Math.ceil(path.getTotalLength());
        if (len > 0) path.style.setProperty("--trace", len);
      } catch (e) { /* longueur de repli */ }
    });

    splashStart = Date.now();
    document.body.classList.add("booting");
    splash.addEventListener("click", hideSplash);
    splash.addEventListener("touchstart", hideSplash, { passive: true });
    window.addEventListener("keydown", hideSplash);
    splashTimers.push(setTimeout(hideSplash, SPLASH_MAX));   /* filet de sécurité */

    /* L'animation se termine, puis on laisse la place : au plus tôt après
     * SPLASH_MIN, au plus tard à SPLASH_MAX. */
    if (document.readyState === "complete") {
      splashTimers.push(setTimeout(hideSplash, SPLASH_MIN));
    } else {
      window.addEventListener("load", function () {
        splashTimers.push(setTimeout(hideSplash, Math.max(0, SPLASH_MIN - (Date.now() - splashStart))));
      }, { once: true });
    }
  }

  /* ---------- initialisation ---------- */
  function migrateOldStorage() {
    var renamedThemes = {
      "Attitude & Comportement": "Attitude et comportement",
      "Urgences Vitales": "Urgences vitales",
      "RCP & DAE": "RCP et DAE",
      "Obstruction des Voies Aériennes": "Obstruction des voies aériennes",
      "Évaluation Neurologique": "Évaluation neurologique",
      "Hémorragie & Pansements": "Hémorragies et pansements",
      "Position Latérale de Secours": "Position latérale de sécurité",
      "Malaises & Affections": "Malaises et affections",
      "Traumatismes & Brûlures": "Traumatismes et brûlures",
      "Traumatisme Rachis & Immobilisation": "Traumatisme du rachis et immobilisation",
      "Matériel & Oxygénothérapie": "Matériel et oxygénothérapie"
    };

    /* Les versions précédentes mémorisaient des textes de questions (clés non
     * versionnées). On les supprime une fois pour toutes, sans jamais toucher
     * aux clés actuelles de la version 2. */
    storeKeys().forEach(function (key) {
      if (/^quizPSE(Pool|Previous)_(?!v2_)/.test(key)) storeRemove(key);
    });

    /* Migration douce des cycles déjà vus lorsque le nom visible d'une
     * thématique a été officialisé. Les identifiants de questions restent les
     * mêmes : on recopie donc les clés v2 existantes vers le nouveau libellé
     * puis on supprime l'ancien, sans perdre la progression locale. */
    Object.keys(renamedThemes).forEach(function (legacy) {
      var modern = renamedThemes[legacy];
      ["Pool", "Previous"].forEach(function (kind) {
        var oldKey = "quizPSE" + kind + "_v2_" + legacy;
        var newKey = "quizPSE" + kind + "_v2_" + modern;
        var oldValue = storeGet(oldKey);
        var newValue = storeGet(newKey);
        if (oldValue && !newValue) storeSet(newKey, oldValue);
        if (oldValue) storeRemove(oldKey);
      });
    });
  }

  function bindEvents() {
    document.addEventListener("click", function (e) {
      var resetBtn = e.target.closest("#themes .theme-reset");
      if (resetBtn) {
        e.preventDefault();
        resetTheme(resetBtn.dataset.theme || "");
        return;
      }
      var btn = e.target.closest("#themes .theme-btn");
      if (!btn) return;
      e.preventDefault();
      try { startQuiz(btn.dataset.theme || ""); }
      catch (err) {
        console.error(err);
        alert("Erreur lors du lancement du quiz : " + (err && err.message ? err.message : "erreur JavaScript"));
      }
    });

    $("classic-btn").addEventListener("click", function () { startQuiz(classicMode()); });
    var levelHost = $("level-filter");
    if (levelHost) {
      levelHost.addEventListener("click", function (e) {
        var btn = e.target.closest(".level-btn");
        if (!btn) return;
        e.preventDefault();
        setLevel(btn.dataset.level || "tous");
      });
    }
    $("top-home").addEventListener("click", goHome);
    $("videos-btn").addEventListener("click", showVideos);
    $("videos-back").addEventListener("click", goHome);
    $("pse-playlist").addEventListener("click", selectVideo);
    $("pse-player").addEventListener("error", function () {
      if ($("pse-player").hasAttribute("src")) $("video-error").classList.remove("hidden");
    });
    $("memo-btn").addEventListener("click", showMemo);
    $("memo-back").addEventListener("click", goHome);
    $("revision-btn").addEventListener("click", showRevision);
    $("revision-back").addEventListener("click", goHome);
    $("reset-btn").addEventListener("click", resetHistory);
    $("next").addEventListener("click", nextQuestion);
    $("done-again").addEventListener("click", function () {
      if (currentTheme === REVIEW) {
        /* En révision, le bouton promet de rejouer : on rejoue vraiment les
         * questions encore ratées, sinon on repart sur la thématique d'origine. */
        var stillWrong = history.some(function (h) { return !h.ok; });
        if (stillWrong) { replayMistakes(); return; }
        if (!reviewOrigin) { goHome(); return; }
        startQuiz(reviewOrigin);
        return;
      }
      startQuiz(currentTheme);
    });
    $("done-review-wrong").addEventListener("click", replayMistakes);
    $("done-revise").addEventListener("click", function () {
      showRevision(history.filter(function (h) { return !h.ok; }).map(function (h) { return h.q.id; }));
    });
    $("last-errors-btn").addEventListener("click", function () {
      var last = readErrors();
      if (last) showRevision(last.ids);
    });
    $("done-home").addEventListener("click", goHome);

    /* Le chronomètre suit la visibilité de l'onglet : une question ne doit pas
     * se corriger toute seule pendant que l'application est en arrière-plan. */
    document.addEventListener("visibilitychange", function () {
      if (document.hidden) pauseTimer();
      else resumeTimer();   /* retour : on reprend le décompte où il s'était arrêté */
    });

    /* Réponses au clavier : 1-4 ou A-D. */
    document.addEventListener("keydown", function (e) {
      if ($("quiz").classList.contains("hidden") || answered) return;
      var key = e.key.toUpperCase();
      var index = ["1", "2", "3", "4"].indexOf(key);
      if (index === -1) index = LETTERS.indexOf(key);
      if (index === -1 || index >= qs[cur].opts.length) return;
      var buttons = $("answers").querySelectorAll(".answer");
      if (buttons[index]) { e.preventDefault(); answer(index); }
    });
  }

  function init() {
    showSplash();
    levelFilter = normalizeLevel(storeGet(levelKey));
    restoreInterruptedLots();
    migrateOldStorage();
    renderLevelFilter();
    buildThemes();
    bindEvents();
    setupAppUpdates();
  }

  /* Contrôle au démarrage, au retour au premier plan et périodiquement.
   * Une version prête ne recharge que l'accueil, jamais le quiz ni son score. */
  function setupAppUpdates() {
    var serviceWorker = navigator.serviceWorker;
    if (!serviceWorker) return;
    var current = serviceWorker.controller;
    var reg, requested, pendingReload = false, reloading = false;
    var lastCheck = -Infinity;

    applyUpdateWhenIdle = function () {
      if (document.hidden || $("home").classList.contains("hidden") || reloading) return;
      var note = $("update-note");
      if (pendingReload) {
        reloading = true;
        note.classList.remove("hidden");
        window.location.reload();
        return;
      }
      var waiting = reg && reg.waiting;
      if (current && waiting && waiting !== requested) {
        requested = waiting;
        note.classList.remove("hidden");
        waiting.postMessage({ type: "QUIZ_PSE_ACTIVATE" });
      }
    };

    function check(force) {
      if (!reg || document.hidden || !navigator.onLine) return;
      var now = Date.now();
      if (!force && now - lastCheck < 60000) return;
      lastCheck = now;
      reg.update().catch(function () { /* l'ancienne version reste utilisable */ });
    }

    serviceWorker.addEventListener("controllerchange", function () {
      var next = serviceWorker.controller;
      if (!next || next === current) return;
      if (current) pendingReload = true;
      current = next;
      applyUpdateWhenIdle();
    });

    serviceWorker.register("./sw.js", { updateViaCache: "none" }).then(function (registration) {
      reg = registration;
      reg.addEventListener("updatefound", function () {
        var worker = reg.installing;
        if (!worker) return;
        worker.addEventListener("statechange", function () {
          if (worker.state === "installed") applyUpdateWhenIdle();
        });
      });
      applyUpdateWhenIdle();
      check(false);
      document.addEventListener("visibilitychange", function () {
        if (!document.hidden) {
          applyUpdateWhenIdle();
          check(false);
        }
      });
      window.addEventListener("online", function () { check(true); });
      window.setInterval(function () { check(false); }, 15 * 60 * 1000);
    }).catch(function () { /* l'application reste utilisable sans service worker */ });
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})();
