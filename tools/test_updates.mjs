import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { JSDOM, VirtualConsole } from "jsdom";

const read = (file) => readFileSync(new URL("../" + file, import.meta.url), "utf8");
const flush = () => new Promise(resolve => setImmediate(resolve));

async function setup(installed) {
  const virtualConsole = new VirtualConsole();
  const messages = [];
  virtualConsole.on("jsdomError", error => messages.push(error.message));
  const html = read("index.html").replace(/<script src="[^"]+"><\/script>/g, "");
  const dom = new JSDOM(html, { url: "https://quiz.example/Quiz/", runScripts: "outside-only", pretendToBeVisual: true, virtualConsole });
  const w = dom.window;
  const sw = new w.EventTarget();
  const reg = new w.EventTarget();
  const events = [];
  sw.controller = installed ? {} : null;
  reg.active = sw.controller;
  reg.installing = null;
  reg.waiting = null;
  reg.update = async () => { events.push("check"); return reg; };
  sw.register = async (path, opts) => { events.push([path, opts?.updateViaCache]); return reg; };
  Object.defineProperty(w.navigator, "serviceWorker", { value: sw });
  w.scrollTo = () => {};
  w.eval(read("questions.js"));
  w.eval(read("app.js"));
  await flush();
  const $ = id => w.document.getElementById(id);
  const event = name => new w.Event(name);
  const awaiting = () => {
    const installing = new w.EventTarget();
    installing.state = "installing";
    installing.postMessage = data => events.push(data.type);
    reg.installing = installing;
    reg.dispatchEvent(event("updatefound"));
    reg.waiting = installing;
    installing.state = "installed";
    installing.dispatchEvent(event("statechange"));
    return installing;
  };
  const activated = (worker) => {
    sw.controller = worker;
    reg.active = worker;
    reg.waiting = null;
    sw.dispatchEvent(event("controllerchange"));
  };
  const reloads = () => messages.filter(message => /navigation/.test(message)).length;
  return { dom, $, events, awaiting, activated, reloads };
}

{
  const c = await setup(false);
  try {
    assert.equal(c.events[0][1], "none", "check service worker script directly");
    c.activated({});
    assert.equal(c.reloads(), 0, "first install never reloads");
  } finally { c.dom.window.close(); }
}

{
  const c = await setup(true);
  try {
    assert.ok(c.events.includes("check"), "startup checks for a new build");
    c.$("classic-btn").click();
    assert.equal(c.$("quiz").classList.contains("hidden"), false);
    const worker = c.awaiting();
    assert.equal(c.events.includes("QUIZ_PSE_ACTIVATE"), false, "do not activate from an active quiz");
    assert.equal(c.reloads(), 0);
    c.activated(worker); // A second tab may activate while this tab is in a quiz.
    assert.equal(c.reloads(), 0, "controller changes must not interrupt this tab");
    c.$("top-home").click();
    assert.equal(c.reloads(), 1, "apply after returning to Home");
    c.activated({});
    assert.equal(c.reloads(), 1, "only one reload in this page lifetime");
  } finally { c.dom.window.close(); }
}

{
  const c = await setup(true);
  try {
    const worker = c.awaiting();
    assert.equal(c.events.filter(event => event === "QUIZ_PSE_ACTIVATE").length, 1, "ask the waiting worker to activate on Home");
    c.activated(worker);
    assert.equal(c.reloads(), 1, "automatic refresh after the new worker claims the page");
  } finally { c.dom.window.close(); }
}

console.log("✅ Actualisation : première visite, accueil, partie en cours et changement de contrôleur.");

{
  const c = await setup(true);
  try {
    c.dom.window.HTMLMediaElement.prototype.pause = function () {};
    c.dom.window.HTMLMediaElement.prototype.load = function () {};
    c.$("videos-btn").click();
    assert.equal(c.$("videos").classList.contains("hidden"), false);
    assert.equal(c.$("pse-player").hasAttribute("src"), false, "do not preload videos");
    const buttons = [...c.$("pse-playlist").querySelectorAll("button")];
    assert.equal(buttons.length, 15);
    const worker = c.awaiting();
    c.activated(worker);
    assert.equal(c.reloads(), 0, "do not interrupt a video");
    for (const [index, button] of buttons.entries()) {
      button.click();
      assert.equal(c.$("pse-player").getAttribute("src"), "./assets/pse/logi-" + String(index).padStart(2, "0") + ".mp4");
      assert.equal(c.$("pse-playlist").querySelectorAll('[aria-pressed="true"]').length, 1);
    }
    c.$("pse-player").dispatchEvent(new c.dom.window.Event("error"));
    assert.equal(c.$("video-error").classList.contains("hidden"), false);
    c.$("videos-back").click();
    assert.equal(c.$("pse-player").hasAttribute("src"), false, "stop streaming away from the screen");
    assert.equal(c.reloads(), 1);
  } finally { c.dom.window.close(); }
}

console.log("✅ Vidéos : 15 leçons, chargement à la demande, message d’erreur et retour sûr.");
