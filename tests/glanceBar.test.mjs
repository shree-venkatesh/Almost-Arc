// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// JS/arcGlanceBar.uc.js: while a peek (Zen's Glance) is open, the toolbar fades
// (:root[arc-glance]) and the peek card gets its own toolbar.
// Run: node --test 'tests/*.test.mjs'

import { test, describe } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";

const SRC = fs.readFileSync(
  path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "JS/arcGlanceBar.uc.js"), "utf8");

class El {
  constructor(tag) {
    this.tagName = tag; this.children = []; this.parentNode = null; this.attrs = new Map();
    this.listeners = new Map(); this.textContent = ""; this.title = ""; this.disabled = false;
    const props = new Map();
    this.style = {
      props,
      setProperty: (k, v) => props.set(k, v),
      getPropertyValue: k => props.get(k) || "",
      removeProperty: k => props.delete(k),
    };
    const self = this;
    this.classList = {
      contains: c => self.classes().includes(c),
      add: c => { if (!self.classes().includes(c)) self.className = [...self.classes(), c].join(" "); },
      remove: c => { self.className = self.classes().filter(x => x !== c).join(" "); },
    };
  }
  classes() { return (this.getAttribute("class") || "").split(/\s+/).filter(Boolean); }
  get className() { return this.getAttribute("class") || ""; }
  set className(v) { this.setAttribute("class", v); }
  setAttribute(k, v) { this.attrs.set(k, String(v)); }
  getAttribute(k) { return this.attrs.has(k) ? this.attrs.get(k) : null; }
  removeAttribute(k) { this.attrs.delete(k); }
  hasAttribute(k) { return this.attrs.has(k); }
  toggleAttribute(k, on) { if (on) this.setAttribute(k, ""); else this.removeAttribute(k); }
  get id() { return this.getAttribute("id"); }
  append(...kids) { for (const k of kids) { k.remove(); k.parentNode = this; this.children.push(k); } }
  before(k) { const p = this.parentNode; k.remove(); k.parentNode = p; p.children.splice(p.children.indexOf(this), 0, k); }
  remove() { if (this.parentNode) { const c = this.parentNode.children; c.splice(c.indexOf(this), 1); this.parentNode = null; } }
  matches(sel) {
    if (sel.startsWith("#")) return this.id === sel.slice(1);
    if (!sel.startsWith(".") || /\s/.test(sel)) return false;
    return sel.slice(1).split(".").every(c => this.classes().includes(c));
  }
  closest(sel) { for (let e = this; e; e = e.parentNode) if (e.matches(sel)) return e; return null; }
  all() { return this.children.flatMap(c => [c, ...c.all()]); }
  querySelector(sel) {
    const scoped = sel.match(/^:scope > (.+)$/);
    if (scoped) return this.children.find(c => c.matches(scoped[1])) || null;
    return this.all().find(e => e.matches(sel)) || null;
  }
  querySelectorAll(sel) { return this.all().filter(e => e.matches(sel)); }
  addEventListener(t, fn) { (this.listeners.get(t) || this.listeners.set(t, []).get(t)).push(fn); }
  dispatch(type, extra = {}) {
    const e = { type, target: this, button: 0, preventDefault() {}, stopPropagation() {}, ...extra };
    for (let n = this; n; n = n.parentNode) for (const fn of n.listeners.get(type) || []) fn(e);
    return e;
  }
}

const el = (tag, cls) => { const e = new El(tag); if (cls) e.className = cls; return e; };

/** A tab with its browser in Zen's deck: container > browserContainer > browserStack > browser */
function makeTab(panels, { glance = false, url = "https://example.com/a/b?c=1" } = {}) {
  const container = el("hbox", "browserSidebarContainer");
  const card = el("vbox", "browserContainer");
  const stack = el("stack", "browserStack");
  const browser = el("browser");
  browser.currentURI = { spec: url, displaySpec: url };
  browser.canGoBack = false;
  browser.canGoForward = false;
  stack.append(browser); card.append(stack); container.append(card); panels.append(container);
  const tab = el("tab");
  if (glance) tab.setAttribute("zen-glance-tab", "true");
  tab.linkedBrowser = browser;
  return { tab, container, card, stack, browser };
}

function startZen(opts = {}) {
  const prefs = new Map(Object.entries(opts.prefs || {}));
  const defaults = new Map();
  const root = el("html");
  const tabs = el("tabs");
  const panels = el("tabpanels");
  const navWrap = el("div"); navWrap.setAttribute("id", "zen-appcontent-navbar-wrapper");
  root.append(navWrap, tabs, panels);
  const commands = [];
  for (const id of ["Browser:Back", "Browser:Forward", "Browser:Reload", "Browser:OpenLocation", "cmd_zenCopyCurrentURL"]) {
    const c = el("command"); c.setAttribute("id", id); c.doCommand = () => commands.push(id); root.append(c);
  }
  const progress = [];
  const prefObservers = [];
  const parent = makeTab(panels);
  const gBrowser = {
    selectedTab: parent.tab,
    tabContainer: tabs,
    addTabsProgressListener: l => progress.push(l),
  };
  const document = {
    documentElement: root,
    createElementNS: (_ns, tag) => new El(tag),
    getElementById: id => root.all().find(e => e.id === id) || null,
    querySelector: sel => root.querySelector(sel),
    querySelectorAll: sel => root.querySelectorAll(sel),
  };
  const window = { gBrowser };
  window.window = window;
  const Services = {
    prefs: {
      getDefaultBranch: () => ({ setBoolPref: (k, v) => defaults.set(k, v) }),
      getBoolPref: (k, d) => (prefs.has(k) ? prefs.get(k) : defaults.has(k) ? defaults.get(k) : d),
      addObserver: (_k, fn) => prefObservers.push(fn),
    },
  };
  const timers = [];
  vm.runInNewContext(SRC, {
    window, document, gBrowser, Services, console: { warn() {} },
    gURLBar: { _trimValue: s => s.replace(/^https:\/\//, "") },
    getComputedStyle: () => ({ listStyleImage: "none" }),
    MutationObserver: class { observe() {} },
    setTimeout: (fn) => { timers.push(fn); return timers.length; },
    clearTimeout: () => {}, setInterval: () => 0, clearInterval: () => {},
  });
  const flush = () => { while (timers.length) timers.shift()(); };

  // Zen opening a peek from the parent tab: selects the peek's tab, then marks its container
  function openGlance(url) {
    const g = makeTab(panels, { glance: true, url });
    parent.tab.append(g.tab); tabs.append(parent.tab);
    gBrowser.selectedTab = g.tab;
    g.tab.dispatch("TabSelect");
    g.container.classList.add("zen-glance-overlay");
    parent.container.classList.add("zen-glance-background");
    flush();
    g.card.setAttribute("has-finished-animation", "true");
    g.tab.dispatch("GlanceOpen");
    flush();
    return g;
  }
  function closeGlance(g) {
    g.container.classList.remove("zen-glance-overlay");
    parent.container.classList.remove("zen-glance-background");
    gBrowser.selectedTab = parent.tab;
    parent.tab.dispatch("TabSelect");
    g.tab.dispatch("GlanceClose");
    flush();
  }
  const setPref = (k, v) => { prefs.set(k, v); for (const fn of prefObservers) fn(); flush(); };
  return { root, navWrap, parent, gBrowser, commands, progress, openGlance, closeGlance, setPref, flush };
}

const barOf = g => g.card.querySelector(":scope > .arc-glance-bar");

describe("arcGlanceBar: peeks like Arc", () => {
  test("no peek: the toolbar isn't faded and nothing is added", () => {
    const z = startZen();
    assert.equal(z.root.hasAttribute("arc-glance"), false);
    assert.equal(z.root.querySelectorAll(".arc-glance-bar").length, 0);
  });

  test("an open peek fades the toolbar and gets its own bar above the page", () => {
    const z = startZen();
    const g = z.openGlance("https://news.example.org/story/42");
    assert.equal(z.root.hasAttribute("arc-glance"), true);
    const bar = barOf(g);
    assert.ok(bar, "bar in the peek card");
    assert.equal(g.card.children.indexOf(bar), g.card.children.indexOf(g.stack) - 1, "right above the page");
    assert.equal(bar.querySelector(".arc-host").textContent, "news.example.org");
    assert.equal(bar.querySelector(".arc-path").textContent, "/story/42");
    assert.equal(bar.querySelector(".arc-glance-url").title, "https://news.example.org/story/42");
    assert.equal(z.root.querySelectorAll(".arc-glance-bar").length, 1, "only one");
  });

  test("buttons run the browser's commands on the peek (the selected tab)", () => {
    const z = startZen();
    const g = z.openGlance("https://a.example/");
    const bar = barOf(g);
    bar.querySelector(".arc-glance-back").dispatch("click");
    bar.querySelector(".arc-glance-forward").dispatch("click");
    bar.querySelector(".arc-glance-reload").dispatch("click");
    bar.querySelector(".arc-glance-url").dispatch("mousedown");
    assert.deepEqual(z.commands, ["Browser:Back", "Browser:Forward", "Browser:Reload", "Browser:OpenLocation"]);
  });

  test("copy link uses Zen's link icon, not Firefox's", () => {
    const z = startZen();
    const g = z.openGlance("https://a.example/");
    const icon = barOf(g).querySelector(".arc-glance-copy").children[0];
    assert.equal(icon.style.getPropertyValue("--arc-glance-icon"), 'url("chrome://browser/skin/zen-icons/link.svg")');
  });

  test("copy link copies and shows a checkmark", () => {
    const z = startZen();
    const g = z.openGlance("https://a.example/");
    const copy = barOf(g).querySelector(".arc-glance-copy");
    copy.dispatch("click");
    assert.deepEqual(z.commands, ["cmd_zenCopyCurrentURL"]);
    assert.equal(copy.hasAttribute("arc-copied"), true);
    z.flush();
    assert.equal(copy.hasAttribute("arc-copied"), false, "the checkmark goes away");
  });

  test("back / forward follow the peek's history; navigating updates the address", () => {
    const z = startZen();
    const g = z.openGlance("https://a.example/one");
    const bar = barOf(g);
    assert.equal(bar.querySelector(".arc-glance-back").disabled, true);
    assert.equal(bar.querySelector(".arc-glance-forward").disabled, true);
    g.browser.currentURI = { spec: "https://a.example/two", displaySpec: "https://a.example/two" };
    g.browser.canGoBack = true;
    for (const l of z.progress) l.onLocationChange(g.browser);
    z.flush();
    assert.equal(bar.querySelector(".arc-path").textContent, "/two");
    assert.equal(bar.querySelector(".arc-glance-back").disabled, false);
    assert.equal(bar.querySelector(".arc-glance-forward").disabled, true);
  });

  test("the bar takes the toolbar's sampled color", () => {
    const z = startZen();
    z.navWrap.style.setProperty("--arc-bar-bg", "rgb(20 20 20)");
    z.navWrap.setAttribute("arc-tone", "dark");
    const g = z.openGlance("https://a.example/");
    const bar = barOf(g);
    assert.equal(bar.style.getPropertyValue("--arc-bar-bg"), "rgb(20 20 20)");
    assert.equal(bar.getAttribute("arc-tone"), "dark");
  });

  test("closing the peek brings the toolbar back and removes the bar", () => {
    const z = startZen();
    const g = z.openGlance("https://a.example/");
    z.closeGlance(g);
    assert.equal(z.root.hasAttribute("arc-glance"), false);
    assert.equal(barOf(g), null);
  });

  test("a peek expanded into a normal tab loses the bar", () => {
    const z = startZen();
    const g = z.openGlance("https://a.example/");
    g.tab.removeAttribute("zen-glance-tab");
    g.container.classList.remove("zen-glance-overlay");
    g.tab.dispatch("TabSelect");
    z.flush();
    assert.equal(z.root.hasAttribute("arc-glance"), false);
    assert.equal(barOf(g), null);
  });

  test("a peek tab that isn't shown as a peek yet gets nothing", () => {
    const z = startZen();
    const g = makeTab(z.parent.container.parentNode, { glance: true });
    z.gBrowser.selectedTab = g.tab;
    z.parent.tab.dispatch("TabSelect");
    z.flush();
    assert.equal(z.root.hasAttribute("arc-glance"), false);
    assert.equal(barOf(g), null);
  });

  test("pref off: Zen's own peek (nothing faded, no bar), and switching it off removes the bar", () => {
    const off = startZen({ prefs: { "almost-arc.glance-bar": false } });
    const g1 = off.openGlance("https://a.example/");
    assert.equal(off.root.hasAttribute("arc-glance"), false);
    assert.equal(barOf(g1), null);

    const z = startZen();
    const g = z.openGlance("https://a.example/");
    assert.ok(barOf(g));
    z.setPref("almost-arc.glance-bar", false);
    assert.equal(z.root.hasAttribute("arc-glance"), false);
    assert.equal(barOf(g), null);
  });
});
