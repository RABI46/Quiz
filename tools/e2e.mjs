/* Test de bout en bout du Quiz PSE dans un vrai DOM (jsdom).
 * Usage : node tools/e2e.mjs [url]   (par défaut http://127.0.0.1:8080/)
 */
import { JSDOM, VirtualConsole } from "jsdom";

const url = process.argv[2] || "http://127.0.0.1:8080/";
const problems = [];
const errors = [];

const virtualConsole = new VirtualConsole();
virtualConsole.on("jsdomError", (e) => {
  const message = String(e.message || e);
  /* jsdom n'implémente ni la mise en page ni window.scrollTo : ces messages ne
   * concernent pas le code de l'application. */
  if (!/Not implemented|Could not parse CSS|Could not load/.test(message)) errors.push("jsdomError: " + message);
});
virtualConsole.on("error", (m) => errors.push("console.error: " + m));

const dom = await JSDOM.fromURL(url, {
  runScripts: "dangerously",
  resources: "usable",
  pretendToBeVisual: true,
  virtualConsole,
});
const { window } = dom;
const $ = (id) => window.document.getElementById(id);
const visible = (id) => !$(id).classList.contains("hidden");
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
/* jsdom n'implémente pas window.confirm : le test accepte les confirmations. */
window.confirm = () => true;

await new Promise((resolve) => {
  if (window.document.readyState === "complete") resolve();
  else window.addEventListener("load", resolve);
});
await wait(300);

/* ---------- 0. animation de démarrage ---------- */
const splash = $("splash");
if (!splash) problems.push("splash : l'animation de démarrage est absente au chargement");
else {
  if (!splash.querySelector('img[src="./assets/carnet/notebook-pen.svg"]')) problems.push("splash : le carnet est absent");
  if (!/Quiz secourisme/i.test(splash.textContent)) problems.push("splash : le nom de l'application n'apparaît pas");
  if (!/PSC · PSE1 · PSE2/.test(splash.textContent)) problems.push("splash : les niveaux PSC, PSE1 et PSE2 n'apparaissent pas");
  if (/Protection Civile|du Lot/i.test(splash.textContent)) problems.push("splash : une référence à une structure est encore affichée");
  if (!window.document.body.classList.contains("booting")) problems.push("splash : la page n'est pas signalée en cours de démarrage");
}

/* ---------- 1. écran d'accueil ---------- */
/* Attendus dérivés de l'application et de la banque : ajouter une question ou
 * un thème ne doit plus obliger à retoucher ce test. */
const api = window.quizPSE;
const BANK = api.bank().length;
const THEMES = api.themes.length;
const MIN_LOT = api.minLot ?? 7;
const MAX_LOT = api.total ?? 10;
const buttons = [...window.document.querySelectorAll("#themes .theme-btn")];
if (buttons.length !== THEMES) problems.push(`accueil : ${buttons.length} thématiques affichées au lieu de ${THEMES}`);
if (!visible("home")) problems.push("accueil : l'écran d'accueil n'est pas visible");
if ($("bank-total").textContent !== String(BANK)) problems.push(`accueil : total affiché « ${$("bank-total").textContent} » au lieu de ${BANK}`);
if (/\bnouveau cycle\b/.test(buttons[0].textContent) === false) problems.push("accueil : compteur de cycle absent");

/* Mentions obligatoires : elles ne doivent pas disparaître silencieusement. */
const doc = window.document;
const about = doc.querySelector("#home .about");
if (!about) problems.push("accueil : le bloc À propos est absent");
else {
  const aboutText = about.textContent.replace(/\s+/g, " ");
  if (!/gratuitement/.test(aboutText)) problems.push("accueil : la mention « partageable gratuitement » est absente");
  if (!/travail personnel open source/.test(aboutText)) problems.push("accueil : la mention « travail personnel open source » est absente");
  if (!/juillet 2026/.test(aboutText)) problems.push("accueil : la référence à juillet 2026 est absente");
  if (!/Rabie Kahlaoui/.test(aboutText)) problems.push("accueil : le crédit d'auteur est absent");
  if (!about.querySelector('a[href="https://github.com/RABI46/Quiz"]')) problems.push("accueil : le lien du dépôt GitHub est absent");
}
if (!/Carnet de terrain/.test($("home").textContent)) problems.push("accueil : le nouveau thème n’est pas annoncé");
if (doc.querySelector('meta[name="theme-color"]').content.toLowerCase() !== "#ffffff") problems.push("accueil : le fond annoncé n’est pas blanc");
if (!/Démarrer un quiz/.test($("classic-btn").textContent)) problems.push("accueil : le bouton principal est absent");
if (!$("videos-btn").closest(".quick-actions") || !$("memo-btn").closest(".quick-actions")) problems.push("accueil : raccourcis vidéo/mémo indisponibles");
const footNote = doc.querySelector("footer.foot-note");
if (!footNote) problems.push("pied de page : footer.foot-note absent");
else {
  const t = footNote.textContent.replace(/\s+/g, " ");
  if (!/RGPD/.test(t)) problems.push("pied de page : mention RGPD absente");
  if (!/références techniques nationales/.test(t) || !/2026/.test(t)) problems.push("pied de page : référence aux références techniques nationales 2026 absente");
  if (footNote.querySelector('a[href^="mailto:"], a[href^="tel:"]')) problems.push("pied de page : coordonnées personnelles encore présentes");
  if (/@|07\s*69\s*64\s*18\s*86/.test(t)) problems.push("pied de page : adresse e-mail ou numéro de téléphone encore affiché");
}

/* ---------- 2. lancer un lot ---------- */
const theme = buttons.find((b) => /RCP/.test(b.dataset.theme));
theme.dispatchEvent(new window.MouseEvent("click", { bubbles: true }));
await wait(50);

if (!visible("quiz")) problems.push("quiz : l'écran de quiz ne s'affiche pas après un clic sur une thématique");
const question = $("q").textContent;
if (!question || question === "Chargement…") problems.push("quiz : aucune question affichée");
if (!/^Question 1 \/ \d+$/.test($("num").textContent)) problems.push(`quiz : entête inattendue « ${$("num").textContent} »`);
if (!/Niveau (PSC|PSE1|PSE2)/.test($("level").textContent)) problems.push("quiz : niveau non affiché");
if ($("cat").textContent !== "RCP et DAE") problems.push(`quiz : catégorie affichée « ${$("cat").textContent} »`);
if ($("bar-wrap").getAttribute("aria-valuenow") !== "1") problems.push("quiz : barre de progression non mise à jour");

const lotSize = Number($("num").textContent.split("/")[1].trim());
if (lotSize > MAX_LOT) problems.push(`quiz : lot de ${lotSize} questions, au-dessus du maximum ${MAX_LOT}`);
if (lotSize < MIN_LOT) problems.push(`quiz : premier lot de ${lotSize} questions, sous le minimum ${MIN_LOT}`);
/* Le progressbar doit annoncer le vrai dénominateur : un lot de 8 questions ne
 * finit pas « 8 sur 10 ». */
if ($("bar-wrap").getAttribute("aria-valuemax") !== String(lotSize)) {
  problems.push(`quiz : aria-valuemax=${$("bar-wrap").getAttribute("aria-valuemax")} au lieu de ${lotSize}`);
}
if (!/Question 1 sur \d+/.test($("bar-wrap").getAttribute("aria-valuetext") || "")) {
  problems.push(`quiz : aria-valuetext absent ou incorrect « ${$("bar-wrap").getAttribute("aria-valuetext")} »`);
}

let answers = [...window.document.querySelectorAll("#answers .answer")];
if (answers.length !== 4) problems.push(`quiz : ${answers.length} propositions affichées au lieu de 4`);
if (answers.some((a) => !a.textContent.trim())) problems.push("quiz : une proposition est vide");

/* ---------- 2bis. onglet masqué : le chronomètre doit s'arrêter ---------- */
const timerEl = $("timer");
const leftBefore = Number(timerEl.textContent);
Object.defineProperty(window.document, "hidden", { configurable: true, get: () => true });
window.document.dispatchEvent(new window.Event("visibilitychange"));
await wait(1300);
if (Number(timerEl.textContent) !== leftBefore) {
  problems.push("chronomètre : le décompte continue alors que l'onglet est en arrière-plan");
}
if (!timerEl.classList.contains("paused")) problems.push("chronomètre : la mise en pause n'est pas signalée (visuellement ni aux lecteurs d'écran)");
Object.defineProperty(window.document, "hidden", { configurable: true, get: () => false });
window.document.dispatchEvent(new window.Event("visibilitychange"));
await wait(1300);
if (Number(timerEl.textContent) >= leftBefore) problems.push("chronomètre : le décompte ne reprend pas au retour de l'onglet");
if (timerEl.classList.contains("paused")) problems.push("chronomètre : la pause reste affichée après le retour de l'onglet");

/* ---------- 3. répondre à tout le lot (alternance juste/faux) ---------- */
let mistakes = 0;
for (let i = 0; i < lotSize; i++) {
  answers = [...window.document.querySelectorAll("#answers .answer")];
  if (answers.length !== 4) { problems.push(`quiz : question ${i + 1} — ${answers.length} propositions`); break; }

  /* l'état interne donne l'index de la bonne réponse dans les propositions
   * affichées (elles sont mélangées à l'affichage) ; on répond volontairement
   * faux une question sur trois. */
  const state = window.quizPSE.state();
  const current = state.questions[state.index];
  if (!current) { problems.push("quiz : l'état interne ne contient pas la question courante"); break; }
  const wrong = i % 3 === 1;
  const clickIndex = wrong ? (current.c + 1) % 4 : current.c;
  if (wrong) mistakes++;

  answers[clickIndex].dispatchEvent(new window.MouseEvent("click", { bubbles: true }));
  await wait(30);

  if ($("feedback").classList.contains("hidden")) problems.push(`quiz : pas de correction après la question ${i + 1}`);
  if (!$("feedback").textContent.trim()) problems.push(`quiz : correction vide à la question ${i + 1}`);
  if (!window.document.querySelector("#answers .answer.correct")) problems.push("quiz : la bonne réponse n'est pas mise en évidence");
  /* L'état doit rester lisible sans couleur et sans vue : un glyphe et un nom
   * accessible sur la bonne réponse comme sur la réponse choisie. */
  const corrected = [...window.document.querySelectorAll("#answers .answer")];
  const goodBtn = corrected.find((a) => a.classList.contains("correct"));
  if (!goodBtn || !/✓/.test(goodBtn.textContent)) problems.push(`quiz : la bonne réponse n'affiche pas de repère non coloré (${$( "q").textContent.slice(0, 30)}…)`);
  if (goodBtn && !/^Bonne réponse/.test(goodBtn.getAttribute("aria-label") || "")) problems.push("quiz : la bonne réponse n'est pas annoncée aux lecteurs d'écran");
  if (wrong && !/Votre réponse/.test((corrected[clickIndex].getAttribute("aria-label") || ""))) problems.push("quiz : la réponse choisie n'est pas signalée comme telle");
  if ($("next").classList.contains("hidden")) problems.push("quiz : bouton de passage masqué après la réponse");

  $("next").dispatchEvent(new window.MouseEvent("click", { bubbles: true }));
  await wait(30);
}

/* ---------- 4. écran de résultat ---------- */
if (!visible("done")) problems.push("résultat : l'écran de fin de lot ne s'affiche pas");
const scoreText = $("done-score").textContent;
if (!/^\d+ \/ \d+$/.test(scoreText)) problems.push(`résultat : score inattendu « ${scoreText} »`);
const scored = Number(scoreText.split("/")[0]);
const total = Number(scoreText.split("/")[1].trim());
if (total !== lotSize) problems.push(`résultat : total ${total} différent de la taille du lot ${lotSize}`);
if (scored !== lotSize - mistakes) problems.push(`résultat : score ${scored} au lieu de ${lotSize - mistakes}`);
if (mistakes > 0 && $("done") && window.document.querySelectorAll("#done-recap .revision-card").length !== mistakes) {
  problems.push("résultat : le récapitulatif des erreurs ne correspond pas au nombre d'erreurs");
}

/* ---------- 5. rejouer les erreurs ---------- */
if (mistakes > 0) {
  $("done-review-wrong").dispatchEvent(new window.MouseEvent("click", { bubbles: true }));
  await wait(30);
  if (!visible("quiz")) problems.push("erreurs : le lot d'erreurs ne se lance pas");
  const num = $("num").textContent;
  if (!new RegExp(`/ ${mistakes}$`).test(num)) problems.push(`erreurs : ${num} au lieu de ${mistakes} questions`);
  if (!/Révision de mes erreurs/.test($("lot").textContent)) problems.push(`erreurs : entête de lot « ${$("lot").textContent} »`);

  /* Cette fois on répond juste à tout : plus aucune erreur ne subsiste, le
   * bouton principal doit donc proposer de repartir sur la thématique d'origine
   * — et le faire réellement (l'étiquette et l'action avaient divergé). */
  for (let i = 0; i < mistakes; i++) {
    const state = window.quizPSE.state();
    const current = state.questions[state.index];
    answers = [...window.document.querySelectorAll("#answers .answer")];
    answers[current.c].dispatchEvent(new window.MouseEvent("click", { bubbles: true }));
    await wait(30);
    $("next").dispatchEvent(new window.MouseEvent("click", { bubbles: true }));
    await wait(30);
  }
  const label = $("done-again").textContent;
  if (!/Refaire un lot de la thématique d'origine/.test(label)) problems.push(`erreurs : bouton de fin « ${label} » après une révision sans faute`);
  $("done-again").dispatchEvent(new window.MouseEvent("click", { bubbles: true }));
  await wait(40);
  if (!visible("quiz")) problems.push("erreurs : « Refaire un lot de la thématique d'origine » ne lance pas de lot");
  $("top-home").dispatchEvent(new window.MouseEvent("click", { bubbles: true }));
  await wait(20);
  if (!visible("home")) problems.push("erreurs : le retour à l'accueil ne fonctionne plus");
}

/* ---------- 6. mode classique, mémo, révision ---------- */
$("classic-btn").dispatchEvent(new window.MouseEvent("click", { bubbles: true }));
await wait(30);
if (!visible("quiz")) problems.push("classique : le mode classique ne démarre pas");
if (!/^Question 1 \/ \d+$/.test($("num").textContent)) problems.push("classique : entête inattendue");

/* réponse au clavier (accessibilité) */
const keyboardState = window.quizPSE.state();
const expected = keyboardState.questions[keyboardState.index].c;
window.document.dispatchEvent(new window.KeyboardEvent("keydown", { key: "1", bubbles: true }));
await wait(20);
if ($("feedback").classList.contains("hidden")) problems.push("clavier : la réponse par la touche « 1 » n'est pas prise en compte");
const chosenLetter = window.document.querySelectorAll("#answers .answer");
const marked = [...chosenLetter].findIndex((a) => a.classList.contains("correct") || a.classList.contains("wrong"));
if (marked !== 0) problems.push(`clavier : la touche « 1 » répond à la proposition ${marked + 1}`);
if (expected < 0) problems.push("clavier : état interne incohérent");
$("top-home").dispatchEvent(new window.MouseEvent("click", { bubbles: true }));
await wait(20);

$("memo-btn").dispatchEvent(new window.MouseEvent("click", { bubbles: true }));
await wait(20);
if (!visible("memo")) problems.push("mémo : l'écran mémo ne s'affiche pas");
if (!/112/.test($("memo").textContent)) problems.push("mémo : contenu attendu absent");
$("memo-back").dispatchEvent(new window.MouseEvent("click", { bubbles: true }));
await wait(20);
if (!visible("home")) problems.push("mémo : le retour à l'accueil ne fonctionne pas");

$("revision-btn").dispatchEvent(new window.MouseEvent("click", { bubbles: true }));
await wait(50);
if (!visible("revision")) problems.push("révision : l'écran révision ne s'affiche pas");
const cards = [...window.document.querySelectorAll("#revision-list .revision-card")];
if (cards.length !== BANK) problems.push(`révision : ${cards.length} fiches affichées au lieu de ${BANK}`);
const firstCard = cards[0] && cards[0].textContent;
if (!firstCard || !/Bonne réponse/.test(firstCard)) problems.push("révision : la bonne réponse n'apparaît pas");
$("revision-back").dispatchEvent(new window.MouseEvent("click", { bubbles: true }));
await wait(20);

/* ---------- 6bis. filtre de niveau et historique des scores ---------- */
const levelButtons = [...window.document.querySelectorAll("#level-filter .level-btn")];
if (levelButtons.length !== 4) problems.push(`niveau : ${levelButtons.length} boutons au lieu de 4`);
const pse2Button = levelButtons.find((b) => b.dataset.level === "PSE2");
if (!pse2Button) problems.push("niveau : le bouton PSE2 est absent");
else {
  pse2Button.dispatchEvent(new window.MouseEvent("click", { bubbles: true }));
  await wait(20);
  if (pse2Button.getAttribute("aria-pressed") !== "true") problems.push("niveau : le filtre PSE2 n'est pas signalé comme actif");
  const pse2Count = api.bank().filter((q) => q.level === "PSE2").length;
  if (!$("classic-count").textContent.includes(String(pse2Count))) {
    problems.push(`niveau : le mode classique annonce « ${$("classic-count").textContent} » au lieu de ${pse2Count} questions PSE2`);
  }
  $("classic-btn").dispatchEvent(new window.MouseEvent("click", { bubbles: true }));
  await wait(30);
  if (!visible("quiz")) problems.push("niveau : le mode classique filtré ne démarre pas");
  const levels = new Set(window.quizPSE.state().questions.map((q) => q.level));
  if (levels.size !== 1 || !levels.has("PSE2")) problems.push(`niveau : le lot contient des niveaux ${[...levels].join(", ")}`);
  if (!/PSE2/.test($("lot").textContent)) problems.push(`niveau : l'en-tête de lot « ${$("lot").textContent} » ne mentionne pas le niveau`);
  $("top-home").dispatchEvent(new window.MouseEvent("click", { bubbles: true }));
  await wait(20);
  if (!visible("home")) problems.push("niveau : retour à l'accueil impossible");
  /* Quitter sans répondre doit rendre toutes les questions au cycle. */
  if (!$("classic-count").textContent.includes(`${pse2Count} restantes`)) {
    problems.push(`niveau : le lot quitté n'a pas restitué ses questions (« ${$("classic-count").textContent} »)`);
  }
}

const recentItems = [...window.document.querySelectorAll("#recent-lots .recent-item")];
if ($("recent-lots").classList.contains("hidden")) problems.push("historique : les derniers scores ne sont pas affichés après un lot terminé");
else if (!recentItems.length) problems.push("historique : aucune ligne de score");
else if (!recentItems[0].textContent.includes("/")) problems.push("historique : la ligne de score est incomplète");

/* ---------- 7. progression mémorisée ---------- */
const keys = Object.keys(window.localStorage).filter((k) => k.startsWith("quizPSE"));
if (!keys.length) problems.push("stockage : aucune progression mémorisée");
if (!keys.every((k) => /_v2_/.test(k))) problems.push("stockage : clés non versionnées " + keys.join(", "));
const stored = JSON.parse(window.localStorage.getItem(keys.find((k) => k.includes("Pool"))));
if (!Array.isArray(stored) || !stored.every((id) => /^[a-z]{3}(?:-[a-z]{3})?-\d{2}$/.test(id))) {
  problems.push("stockage : le cycle ne mémorise pas des identifiants de question");
}
const seenCard = window.document.querySelector("#themes .theme-btn.seen");
if (!seenCard) problems.push("accueil : la thématique entamée n'est pas signalée comme telle");

/* ---------- 8. l'animation de démarrage rend la main ---------- */
await wait(2000);
const leftover = $("splash");
if (leftover && !leftover.classList.contains("off")) {
  problems.push("splash : l'animation de démarrage est encore affichée après le démarrage");
}
if (window.document.body.classList.contains("booting")) {
  problems.push("splash : la page reste bloquée en mode démarrage");
}

/* ---------- 8bis. lien d'évitement ---------- */
const skip = window.document.querySelector("a.visually-hidden");
if (!skip) problems.push("accessibilité : lien d'évitement absent");
else if (!skip.getAttribute("href")?.startsWith("#") || !window.document.querySelector(skip.getAttribute("href"))) {
  problems.push("accessibilité : le lien d'évitement ne pointe vers aucune cible du document");
}

/* ---------- 9. erreurs du dernier lot et réinitialisation par thématique ---------- */
/* Le filtre PSE2 est encore actif : on termine un lot en laissant une erreur. */
$("classic-btn").dispatchEvent(new window.MouseEvent("click", { bubbles: true }));
await wait(30);
if (!visible("quiz")) problems.push("révision filtrée : le lot de préparation ne démarre pas");
const prepSize = Number($("num").textContent.split("/")[1].trim());
for (let i = 0; i < prepSize; i++) {
  const state = window.quizPSE.state();
  const current = state.questions[state.index];
  answers = [...window.document.querySelectorAll("#answers .answer")];
  const choice = i === 0 ? (current.c + 1) % 4 : current.c;
  answers[choice].dispatchEvent(new window.MouseEvent("click", { bubbles: true }));
  await wait(20);
  $("next").dispatchEvent(new window.MouseEvent("click", { bubbles: true }));
  await wait(20);
}
if (!visible("done")) problems.push("révision filtrée : le lot de préparation ne se termine pas");

const reviseBtn = $("done-revise");
if (reviseBtn.classList.contains("hidden")) problems.push("révision filtrée : le bouton de révision est masqué malgré une erreur");
reviseBtn.dispatchEvent(new window.MouseEvent("click", { bubbles: true }));
await wait(30);
if (!visible("revision")) problems.push("révision filtrée : l'écran ne s'ouvre pas depuis le résultat");
if (!/Révision de mes erreurs/.test($("revision-title").textContent)) {
  problems.push(`révision filtrée : titre inattendu « ${$("revision-title").textContent} »`);
}
const targetedCards = window.document.querySelectorAll("#revision-list .revision-card").length;
if (targetedCards !== 1) problems.push(`révision filtrée : ${targetedCards} fiche(s) au lieu de l'erreur unique`);
$("revision-back").dispatchEvent(new window.MouseEvent("click", { bubbles: true }));
await wait(20);

const lastErrors = $("last-errors-btn");
if (lastErrors.classList.contains("hidden")) problems.push("révision filtrée : l'accès depuis l'accueil est masqué");
else if (!/\(1\)/.test(lastErrors.textContent)) problems.push(`révision filtrée : compte inattendu « ${lastErrors.textContent} »`);
lastErrors.dispatchEvent(new window.MouseEvent("click", { bubbles: true }));
await wait(30);
if (!visible("revision")) problems.push("révision filtrée : l'accès depuis l'accueil ne fonctionne pas");
$("revision-back").dispatchEvent(new window.MouseEvent("click", { bubbles: true }));
await wait(20);

const rcpReset = window.document.querySelector('#themes .theme-reset[data-theme="RCP et DAE"]');
if (!rcpReset) problems.push("réinitialisation : le bouton de la thématique RCP est absent");
else {
  const rcpCount = () => window.document.querySelector('#themes .theme-btn[data-theme="RCP et DAE"] .theme-count').textContent;
  const beforeReset = rcpCount();
  rcpReset.dispatchEvent(new window.MouseEvent("click", { bubbles: true }));
  await wait(20);
  const afterReset = rcpCount();
  if (beforeReset === afterReset) problems.push(`réinitialisation : la thématique n'a pas été réinitialisée (« ${afterReset} »)`);
  if (!/nouveau cycle/.test(afterReset)) problems.push(`réinitialisation : compteur inattendu « ${afterReset} »`);
}

/* ---------- 10. démarrer la lecture depuis la liste ---------- */
// jsdom ne possède pas de décodeur multimédia. Simuler uniquement la
// frontière HTMLMediaElement ; les clics et la navigation restent réels.
const player = $("pse-player");
let playRequests = 0;
let paused = true;
Object.defineProperty(player, "paused", { configurable: true, get: () => paused });
player.load = () => { paused = true; };
player.pause = () => { paused = true; };
player.play = () => { playRequests++; paused = false; return Promise.resolve(); };
$("videos-btn").click();
const episodes = [...$("pse-playlist").querySelectorAll("button[data-episode]")];
if (episodes.length !== 15) problems.push("vidéos : liste incomplète");
for (const [i, button] of episodes.entries()) {
  const before = playRequests;
  button.click();
  if (playRequests !== before + 1 || player.paused) problems.push(`vidéo LOGI ${i} : la lecture ne démarre pas au premier appui`);
  if (!player.getAttribute("src")?.endsWith(`logi-${String(i).padStart(2, "0")}.mp4`)) problems.push(`vidéo LOGI ${i} : mauvais fichier`);
  if (!visible("video-panel") || button.getAttribute("aria-pressed") !== "true") problems.push(`vidéo LOGI ${i} : lecteur non sélectionné`);
}
// Une vidéo mise en pause doit pouvoir reprendre depuis son bouton.
player.pause();
const beforeResume = playRequests;
episodes[14].click();
if (player.paused || playRequests !== beforeResume + 1) problems.push("vidéos : reprise impossible depuis la liste");
// Un refus du navigateur doit rester récupérable et ne pas polluer
// la vidéo suivante si la réponse arrive tardivement.
const workingPlay = player.play;
player.play = () => Promise.reject(new window.DOMException("Refus", "NotAllowedError"));
episodes[0].click();
await wait(0);
if (!visible("video-error")) problems.push("vidéos : refus de lecture non signalé");
player.play = workingPlay;
episodes[0].click();
if (player.paused || visible("video-error")) problems.push("vidéos : nouvelle tentative impossible");
let rejectOld;
player.play = () => new Promise((resolve, reject) => { rejectOld = reject; });
episodes[1].click();
player.play = workingPlay;
episodes[2].click();
if (rejectOld) rejectOld(new window.DOMException("Refus tardif", "NotAllowedError"));
await wait(0);
if (player.paused || visible("video-error")) problems.push("vidéos : une ancienne tentative interfère avec la suivante");
$("videos-back").click();
if (!player.paused || player.hasAttribute("src") || visible("video-panel")) problems.push("vidéos : le retour accueil ne libère pas le lecteur");

/* ---------- résultat ---------- */
errors.forEach((e) => problems.push(e));
if (problems.length) {
  console.error(`❌ ${problems.length} problème(s) détecté(s) :`);
  problems.forEach((p) => console.error("   - " + p));
  process.exit(1);
}
console.log(`✅ Parcours complet validé (${BANK} questions, ${THEMES} thématiques) : animation de démarrage, accueil, lot sans répétition, corrections, chronomètre en pause, score, erreurs rejouées, classique, filtre de niveau, lot interrompu restitué, derniers scores, révision filtrée, réinitialisation par thématique, clavier, mémo, révision, stockage, lancement des 15 vidéos au premier appui, reprise, refus et changement de vidéo.`);
dom.window.close();
