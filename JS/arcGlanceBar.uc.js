// ==UserScript==
// @name           Peek toolbar, like Arc
// @description    While a Glance (Zen's peek, e.g. a link opened from a pinned tab) is open,
//                 Zen fades the page behind it, but our toolbar stayed bright. Like Arc,
//                 the toolbar now fades with the rest of the background, and the peek card
//                 gets its own small toolbar on top: back, forward, reload, copy link and
//                 the page's address (click it for Zen's address bar, like the URL pill).
//                 Pref: almost-arc.glance-bar (default true)
// ==/UserScript==

// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

(function () {
  if (window.__arcGlanceBar) return;
  window.__arcGlanceBar = true;
  // Almost Arc is off in Little Zen windows when almost-arc.little-zen is false
  if (window.document?.documentElement?.hasAttribute?.("zen-little-window") &&
      !Services.prefs.getBoolPref("almost-arc.little-zen", false)) return;

  const PREF = "almost-arc.glance-bar";
  try { Services.prefs.getDefaultBranch("").setBoolPref(PREF, true); } catch (e) {}
  const enabled = () => { try { return Services.prefs.getBoolPref(PREF, true); } catch (e) { return true; } };

  const XHTML = "http://www.w3.org/1999/xhtml";
  const ROOT_ATTR = "arc-glance";
  const BAR = "arc-glance-bar";

  // Zen (ZenGlanceManager.mjs, Zen 1.24.3b): the peek is its own tab ([zen-glance-tab]),
  // selected while open; its .browserSidebarContainer gets .zen-glance-overlay, and the
  // card is that container's .browserContainer (Zen appends its close / expand / split
  // buttons there). The parent page's container gets .zen-glance-background (opacity 0.3).
  function glanceOf(tab) {
    if (!tab?.hasAttribute?.("zen-glance-tab")) return null;
    const browser = tab.linkedBrowser;
    const overlay = browser?.closest?.(".browserSidebarContainer");
    if (!overlay?.classList?.contains("zen-glance-overlay")) return null;
    const card = browser.closest(".browserContainer");
    const stack = browser.closest(".browserStack");
    if (!card || !stack) return null;
    return { tab, browser, card, stack };
  }

  // The page's address as the URL pill shows it (Zen's trimming), split host / rest
  function addressOf(browser) {
    let spec = "";
    try {
      const uri = browser.currentURI;
      if (uri && uri.spec !== "about:blank") spec = uri.displaySpec || uri.spec;
    } catch (e) {}
    if (!spec) return { host: "", rest: "", full: "" };
    let text = spec;
    try { if (gURLBar?._trimValue) text = gURLBar._trimValue(spec); } catch (e) {}
    const m = text.match(/^([^/?#]*)(.*)$/);
    return { host: m ? m[1] : text, rest: m ? m[2] : "", full: spec };
  }

  // The toolbar's own icons (Zen's), so the peek's buttons look the same. Zen's copy-link
  // button is an <hbox> with an <image class="urlbar-icon"> (ZenSiteDataPanel.sys.mjs),
  // not a toolbarbutton: 1.3.2-beta.2 looked for .toolbarbutton-icon there, found none
  // and fell back to Firefox's link icon (owner, 2026-11-29)
  function iconOf(selector, fallback) {
    try {
      const el = document.querySelector(selector);
      const img = el && getComputedStyle(el).listStyleImage;
      // (not our "copied" checkmark, if the toolbar's copy button happens to show it)
      if (img && img !== "none" && !img.includes("check.svg")) return img;
    } catch (e) {}
    return `url("${fallback}")`;
  }

  function button(kind, label, icon, onClick) {
    const b = document.createElementNS(XHTML, "button");
    b.className = `arc-glance-btn arc-glance-${kind}`;
    b.setAttribute("aria-label", label);
    b.title = label;
    const i = document.createElementNS(XHTML, "span");
    i.className = "arc-glance-icon";
    i.style.setProperty("--arc-glance-icon", icon);
    b.append(i);
    b.addEventListener("click", e => {
      if (e.button !== 0) return;
      e.preventDefault();
      e.stopPropagation();
      try { onClick(); } catch (err) { console.warn("[arcGlanceBar]", err); }
    });
    return b;
  }

  // Commands act on the selected tab, which is the peek while it's open
  const run = id => document.getElementById(id)?.doCommand();

  function build(g) {
    let bar = g.card.querySelector(`:scope > .${BAR}`);
    if (bar) return bar;
    bar = document.createElementNS(XHTML, "div");
    bar.className = BAR;
    const nav = document.createElementNS(XHTML, "div");
    nav.className = "arc-glance-nav";
    nav.append(
      button("back", "Back", iconOf("#back-button .toolbarbutton-icon", "chrome://browser/skin/back.svg"), () => run("Browser:Back")),
      button("forward", "Forward", iconOf("#forward-button .toolbarbutton-icon", "chrome://browser/skin/forward.svg"), () => run("Browser:Forward")),
      button("reload", "Reload", iconOf("#reload-button .toolbarbutton-icon", "chrome://global/skin/icons/reload.svg"), () => run("Browser:Reload")),
    );
    const copy = button("copy", "Copy link", iconOf("#zen-copy-url-button image", "chrome://browser/skin/zen-icons/link.svg"), () => {
      run("cmd_zenCopyCurrentURL");
      copy.setAttribute("arc-copied", "true");
      clearTimeout(copy._arcTimer);
      copy._arcTimer = setTimeout(() => copy.removeAttribute("arc-copied"), 1500);
    });
    const url = document.createElementNS(XHTML, "div");
    url.className = "arc-glance-url";
    url.setAttribute("role", "button");
    const host = document.createElementNS(XHTML, "span");
    host.className = "arc-host";
    const rest = document.createElementNS(XHTML, "span");
    rest.className = "arc-path";
    const text = document.createElementNS(XHTML, "span");
    text.className = "arc-url-text";
    text.append(host, rest);
    url.append(text);
    // like the URL pill: Zen's floating address bar (same as Cmd+L)
    url.addEventListener("mousedown", e => {
      if (e.button !== 0) return;
      e.preventDefault();
      e.stopPropagation();
      run("Browser:OpenLocation");
    });
    const address = document.createElementNS(XHTML, "div");
    address.className = "arc-glance-address";
    address.append(copy, url);
    bar.append(nav, address);
    g.stack.before(bar);
    return bar;
  }

  function update(g, bar) {
    const a = addressOf(g.browser);
    bar.querySelector(".arc-host").textContent = a.host;
    bar.querySelector(".arc-path").textContent = a.rest;
    bar.querySelector(".arc-glance-url").title = a.full;
    bar.querySelector(".arc-glance-back").disabled = !g.browser.canGoBack;
    bar.querySelector(".arc-glance-forward").disabled = !g.browser.canGoForward;
    // the same color as the toolbar (arcToolbarTint samples the selected page: the peek)
    const wrap = document.getElementById("zen-appcontent-navbar-wrapper");
    const bg = wrap?.style.getPropertyValue("--arc-bar-bg");
    if (bg) bar.style.setProperty("--arc-bar-bg", bg); else bar.style.removeProperty("--arc-bar-bg");
    const tone = wrap?.getAttribute("arc-tone");
    if (tone) bar.setAttribute("arc-tone", tone); else bar.removeAttribute("arc-tone");
  }

  let current = null;
  function sync() {
    const on = enabled();
    // bars left in a card that's no longer a peek (expanded to a tab, closed), or all of them when off
    for (const bar of document.querySelectorAll(`.${BAR}`)) {
      if (!on || !bar.closest(".browserSidebarContainer")?.classList.contains("zen-glance-overlay")) bar.remove();
    }
    const g = on ? glanceOf(gBrowser.selectedTab) : null;
    document.documentElement.toggleAttribute(ROOT_ATTR, !!g);
    if (!g) { current = null; return; }
    current = g;
    update(g, build(g));
  }
  // Zen sets the classes after selecting the tab, and finishes the opening animation later
  const later = () => { sync(); setTimeout(sync, 60); setTimeout(sync, 450); };

  function init() {
    if (!window.gBrowser?.tabContainer) return false;
    const tc = gBrowser.tabContainer;
    tc.addEventListener("TabSelect", later);
    tc.addEventListener("GlanceOpen", later);
    tc.addEventListener("GlanceClose", later);
    gBrowser.addTabsProgressListener({
      onLocationChange(browser) { if (current && browser === current.browser) later(); },
      onStateChange(browser) { if (current && browser === current.browser) sync(); },
    });
    // the toolbar's color changes after the page is sampled
    const wrap = document.getElementById("zen-appcontent-navbar-wrapper");
    if (wrap) new MutationObserver(() => { if (current) sync(); })
      .observe(wrap, { attributes: true, attributeFilter: ["style", "arc-tone"] });
    try { Services.prefs.addObserver(PREF, () => sync()); } catch (e) {}
    sync();
    return true;
  }

  if (!init()) {
    let tries = 0;
    const t = setInterval(() => { if (init() || ++tries > 20) clearInterval(t); }, 500);
  }
})();
