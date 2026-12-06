// ==UserScript==
// @name           Saved space themes
// @description    A "Saved themes" row in Zen's space theme picker, under the preset
//                 colors: + saves the theme of the space you're editing (its colors,
//                 opacity and grain) under a name, a click on a saved one puts it on
//                 that space, and right-click renames, updates or deletes it, or exports
//                 them all to a file / imports a file's (added to yours) for another
//                 computer. Kept in <profile>/almost-arc-themes.json, shared by every
//                 window and space.
//                 Pref: almost-arc.saved-themes (default true; restart Zen)
// ==/UserScript==

// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

(function () {
  if (window.__arcSavedThemes) return;
  window.__arcSavedThemes = true;
  // Almost Arc is off in Little Zen windows when almost-arc.little-zen is false
  if (window.document?.documentElement?.hasAttribute?.("zen-little-window") &&
      !Services.prefs.getBoolPref("almost-arc.little-zen", false)) return;

  const PREF = "almost-arc.saved-themes";
  try { Services.prefs.getDefaultBranch("").setBoolPref(PREF, true); } catch (e) {}
  if (!Services.prefs.getBoolPref(PREF, true)) return;

  const PANEL_ID = "PanelUI-zen-gradient-generator";
  const PRESETS_ID = "PanelUI-zen-gradient-generator-color-pages";
  const ROW_ID = "arc-saved-themes";
  const MAX_THEMES = 40;
  const MAX_NAME = 40;
  const HTML = "http://www.w3.org/1999/xhtml";
  const file = () => PathUtils.join(PathUtils.profileDir, "almost-arc-themes.json");

  // ---- the saved file ----
  // { v: 1, themes: [{ id, name, theme: Zen's space theme }] }. Zen's theme:
  // { type: "gradient", gradientColors: [{ c, isCustom, algorithm, isPrimary,
  // lightness, position, type }], opacity, texture, textureType }
  // (ZenGradientGenerator.mjs getTheme / updateCurrentWorkspace, Zen 1.24.3b).
  // Only those fields are kept, with the types Zen gives them.
  const CSS_COLOR = /^(#[0-9a-f]{3,8}|(rgba?|hsla?)\([0-9.,%\s/-]{1,60}\))$/i;
  const num = (v, d) => (typeof v === "number" && Number.isFinite(v) ? v : d);
  const str = (v, max = 40) => (typeof v === "string" && v.length <= max ? v : undefined);
  function cleanColor(d) {
    if (!d || typeof d !== "object") return null;
    let c;
    if (Array.isArray(d.c) && d.c.length >= 3 && d.c.slice(0, 3).every(n => typeof n === "number" && Number.isFinite(n))) {
      c = d.c.slice(0, 3).map(n => Math.round(Math.min(255, Math.max(0, n))));
    } else if (d.isCustom && typeof d.c === "string" && CSS_COLOR.test(d.c.trim())) {
      c = d.c.trim();
    } else return null;
    const out = { c, isCustom: typeof c === "string", isPrimary: d.isPrimary === true };
    const algorithm = str(d.algorithm); if (algorithm !== undefined) out.algorithm = algorithm;
    if (typeof d.lightness === "number" || typeof d.lightness === "string") {
      const l = Number(d.lightness);
      if (Number.isFinite(l)) out.lightness = d.lightness;
    }
    const p = d.position;
    if (p && Number.isFinite(p.x) && Number.isFinite(p.y)) out.position = { x: p.x, y: p.y };
    const type = str(d.type); if (type !== undefined) out.type = type;
    return out;
  }
  function cleanTheme(t) {
    if (!t || typeof t !== "object") return null;
    const colors = Array.isArray(t.gradientColors) ? t.gradientColors.slice(0, 8).map(cleanColor).filter(Boolean) : [];
    return {
      type: "gradient",
      gradientColors: colors,
      opacity: Math.min(1, Math.max(0, num(t.opacity, 0.5))),
      texture: Math.min(1, Math.max(0, num(t.texture, 0))),
      ...(str(t.textureType) !== undefined ? { textureType: t.textureType } : {}),
    };
  }
  const cleanName = n => (typeof n === "string" ? n.replace(/[\u0000-\u001f\u007f]/g, "").trim().slice(0, MAX_NAME) : "");
  function clean(data) {
    const themes = [];
    const ids = new Set();
    for (const s of Array.isArray(data?.themes) ? data.themes : []) {
      const theme = cleanTheme(s?.theme);
      const id = typeof s?.id === "string" && /^[a-z0-9]{8,32}$/.test(s.id) ? s.id : newId();
      if (!theme || ids.has(id)) continue;
      ids.add(id);
      themes.push({ id, name: cleanName(s.name) || "Theme", theme });
      if (themes.length >= MAX_THEMES) break;
    }
    return { v: 1, themes };
  }
  function newId() {
    let s = "";
    for (let i = 0; i < 16; i++) s += Math.floor(Math.random() * 16).toString(16);
    return s;
  }

  // Two themes are the same if they look the same: colors, opacity, grain. Dot
  // positions and lightness don't count (Zen and the color wheel move dots around
  // when the picker opens, without changing their colors).
  const colorKey = c => (Array.isArray(c) ? c.join(",") : String(c).toLowerCase().replace(/\s/g, ""));
  function looksSame(a, b) {
    a = cleanTheme(a); b = cleanTheme(b);
    if (!a || !b) return false;
    return a.gradientColors.map(d => colorKey(d.c)).join("|") === b.gradientColors.map(d => colorKey(d.c)).join("|")
      && Math.abs(a.opacity - b.opacity) < 0.002
      && Math.abs(a.texture - b.texture) < 0.002
      && (a.textureType ?? "") === (b.textureType ?? "");
  }

  // A swatch's background: the theme's colors, laid out like Zen's 3-dot presets.
  function preview(theme) {
    const cols = (cleanTheme(theme)?.gradientColors || []).map(d => (Array.isArray(d.c) ? `rgb(${d.c.join(", ")})` : d.c));
    if (!cols.length) return "";
    if (cols.length === 1) return cols[0];
    if (cols.length === 2) return `linear-gradient(135deg, ${cols[0]}, ${cols[1]})`;
    return `radial-gradient(circle at 0% 0%, ${cols[0]}, transparent 100%), radial-gradient(circle at 100% 0%, ${cols[1]}, transparent 100%), linear-gradient(to top, ${cols[2]} 0%, ${cols[2]} 100%)`;
  }

  let store = { v: 1, themes: [] };
  let writing = Promise.resolve();
  let broken = false;             // the file couldn't be read: never write over it
  async function load() {
    await writing;
    try {
      if (!(await IOUtils.exists(file()))) { store = { v: 1, themes: [] }; return; }
      try {
        store = clean(await IOUtils.readJSON(file()));
        broken = false;
      } catch (e) {
        // unreadable: keep it aside rather than overwrite it
        console.error("[arcSavedThemes] couldn't read", file(), e);
        broken = true;
        await IOUtils.move(file(), `${file()}.broken-${Date.now()}`).then(() => { broken = false; store = { v: 1, themes: [] }; }, () => {});
      }
    } catch (e) { console.error("[arcSavedThemes] load failed", e); }
  }
  function save() {
    if (broken) return writing;
    const data = JSON.parse(JSON.stringify(store));
    writing = writing.then(() => IOUtils.writeJSON(file(), data, { tmpPath: `${file()}.tmp` }))
      .catch(e => console.error("[arcSavedThemes] couldn't save", e));
    return writing;
  }

  // ---- the space being edited ----
  const picker = () => window.gZenThemePicker;
  const space = () => { try { return picker()?.workspaceBeingEdited || null; } catch (e) { return null; } };

  // Put a saved theme on the space, the way Zen's own picker does (updateCurrentWorkspace)
  // and tab undo does: set it, save the space, repaint and redraw the picker's dots.
  function apply(saved) {
    const ws = space(), p = picker();
    if (!ws || !p) return;
    const theme = cleanTheme(saved.theme);
    if (!theme) return;
    ws.theme = JSON.parse(JSON.stringify(theme));
    try { const algo = theme.gradientColors[0]?.algorithm; if (algo) p.useAlgo = algo; } catch (e) {}
    try { window.gZenWorkspaces?.saveWorkspace?.(ws); } catch (e) { console.error("[arcSavedThemes]", e); }
    try { p.onWorkspaceChange?.(ws); } catch (e) { console.error("[arcSavedThemes]", e); }
    try {
      if (ws.uuid !== window.gZenWorkspaces?.activeWorkspace) {
        p.invalidateGradientCache?.(ws.uuid);
        Services.obs.notifyObservers(null, "zen-space-gradient-update");
      }
    } catch (e) {}
    render();
  }

  // ---- export / import (owner, 2026-11-29: to use them on another computer) ----
  // A file like the saved one ({ v: 1, themes: [...] }), so the profile's own file can be
  // imported too. Importing adds the file's themes after yours (not replacing them),
  // skips any that look the same as one you have, and stops at MAX_THEMES. The file is
  // someone else's input: size-checked and read through clean(), like the saved file.
  const MAX_IMPORT_BYTES = 1024 * 1024;
  let notice = null;              // a short message shown in the name label
  function tell(text) {
    notice = text;
    showName(null);
    setTimeout(() => { if (notice === text) { notice = null; showName(null); } }, 4000);
  }
  function pickFile(save, fileName = "Almost Arc themes.json") {
    return new Promise(resolve => {
      try {
        const FP = Ci.nsIFilePicker;
        const fp = Cc["@mozilla.org/filepicker;1"].createInstance(FP);
        fp.init(window.browsingContext, save ? "Export saved themes" : "Import themes", save ? FP.modeSave : FP.modeOpen);
        fp.appendFilter("Themes", "*.json");
        fp.appendFilters(FP.filterAll);
        if (save) { fp.defaultString = fileName; fp.defaultExtension = "json"; }
        fp.open(r => resolve(r !== FP.returnCancel && fp.file ? fp.file.path : null));
      } catch (e) { console.error("[arcSavedThemes] file picker", e); resolve(null); }
    });
  }
  // From a swatch: just that theme (owner, 2026-11-29); from elsewhere in the row: all.
  async function exportThemes() {
    const one = menuFor;
    await load();
    const themes = one ? store.themes.filter(t => t.id === one.id) : store.themes;
    if (!themes.length) { tell(one ? "That theme is gone" : "No saved themes to export"); return; }
    const fileName = one ? `${one.name.replace(/[\\/:*?"<>|]/g, "-").replace(/^\.+/, "") || "Theme"}.json` : undefined;
    const path = await pickFile(true, fileName);
    if (!path) return;
    try {
      await IOUtils.writeJSON(path, { v: 1, themes: JSON.parse(JSON.stringify(themes)) });
      tell(one ? `Exported ${one.name}` : `Exported ${themes.length} theme${themes.length === 1 ? "" : "s"}`);
    } catch (e) { console.error("[arcSavedThemes] export", e); tell("Couldn't export"); }
  }
  async function importThemes() {
    const path = await pickFile(false);
    if (!path) return;
    let incoming;
    try {
      const { size } = await IOUtils.stat(path);
      if (!(size <= MAX_IMPORT_BYTES)) throw new Error(`too big: ${size}`);
      incoming = clean(await IOUtils.readJSON(path)).themes;
    } catch (e) { console.error("[arcSavedThemes] import", e); tell("Couldn't read that file"); return; }
    await load();                    // add to what's saved now (another window may have saved some)
    if (broken) { tell("Couldn't import"); return; }
    let added = 0, full = false;
    for (const t of incoming) {
      if (store.themes.some(s => looksSame(s.theme, t.theme))) continue;
      if (store.themes.length >= MAX_THEMES) { full = true; break; }
      store.themes.push({ id: newId(), name: t.name, theme: t.theme });
      added++;
    }
    if (added) save();
    render();
    tell(!incoming.length ? "No themes in that file"
      : added ? `Imported ${added} theme${added === 1 ? "" : "s"}${full ? " (list full)" : ""}`
      : full ? "The list is full" : "You have these already");
  }

  // ---- the row ----
  let row = null, list = null, nameLabel = null, nameInput = null, menu = null;
  let menuFor = null;             // the saved theme the context menu is about (null: the row)
  let renaming = null;            // the saved theme being renamed

  function el(tag, attrs = {}, html = false) {
    const e = html ? document.createElementNS(HTML, tag) : document.createXULElement(tag);
    for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
    return e;
  }

  function build(panel) {
    const pages = panel.querySelector(`#${PRESETS_ID}`);
    const pagesRow = pages?.parentNode;
    if (!pagesRow?.parentNode) return false;   // Zen changed: leave its picker alone

    row = el("vbox", { id: ROW_ID });
    const head = el("hbox", { class: "arc-saved-themes-head", align: "center" });
    const title = el("label", { class: "arc-saved-themes-title", value: "Saved themes" });
    nameLabel = el("label", { class: "arc-saved-themes-name", crop: "end", flex: "1" });
    nameInput = el("input", { class: "arc-saved-themes-rename", type: "text", maxlength: String(MAX_NAME), hidden: "true" }, true);
    head.append(title, nameLabel, nameInput);
    list = el("div", { class: "arc-saved-themes-list", role: "listbox", "aria-label": "Saved themes" }, true);
    row.append(head, list);
    pagesRow.after(row);

    menu = el("menupopup", { id: "arc-saved-themes-menu" });
    const item = (id, label, fn) => {
      const m = el("menuitem", { id, label });
      m.addEventListener("command", () => { if (menuFor) fn(menuFor); });
      menu.append(m);
    };
    item("arc-saved-themes-apply", "Use this theme", apply);
    item("arc-saved-themes-rename", "Rename…", startRename);
    item("arc-saved-themes-update", "Replace with current colors", replaceWithCurrent);
    menu.append(el("menuseparator", { class: "arc-saved-themes-for-one" }));
    item("arc-saved-themes-delete", "Delete", remove);
    menu.append(el("menuseparator", { class: "arc-saved-themes-for-one" }));
    // these two work on the whole list, also from an empty one (a new computer)
    for (const [id, label, fn] of [["arc-saved-themes-export", "Export saved themes…", exportThemes],
                                   ["arc-saved-themes-import", "Import themes…", importThemes]]) {
      const m = el("menuitem", { id, label });
      m.addEventListener("command", () => { fn().catch(e => console.error("[arcSavedThemes]", e)); });
      menu.append(m);
    }
    row.append(menu);
    // Zen listens for popupshowing / popuphidden on the whole panel without checking
    // the target, so the menu's own would look like the picker opening and closing
    // (which saves the space and forgets which one is being edited): keep them in here.
    for (const t of ["popupshowing", "popupshown", "popuphiding", "popuphidden"]) {
      menu.addEventListener(t, e => { if (e.target === menu) e.stopPropagation(); });
    }

    list.addEventListener("pointerdown", onDragStart);
    list.addEventListener("pointermove", onDragMove);
    list.addEventListener("pointerup", e => onDragEnd(e, true));
    list.addEventListener("pointercancel", e => onDragEnd(e, false));
    list.addEventListener("click", onListClick);
    row.addEventListener("contextmenu", onContextMenu);
    list.addEventListener("keydown", onListKey);
    list.addEventListener("mouseover", e => showName(swatchTheme(e.target)));
    list.addEventListener("mouseout", () => showName(null));
    nameInput.addEventListener("keydown", e => {
      if (e.key === "Enter") { e.preventDefault(); endRename(true); }
      else if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); endRename(false); }
    });
    nameInput.addEventListener("blur", () => endRename(true));
    return true;
  }

  const swatchOf = t => t?.closest?.(".arc-saved-theme");
  const swatchTheme = t => {
    const id = swatchOf(t)?.getAttribute("data-id");
    return id ? store.themes.find(s => s.id === id) || null : null;
  };
  const current = () => store.themes.find(s => looksSame(s.theme, space()?.theme)) || null;

  function showName(saved) {
    if (!nameLabel) return;
    const s = saved || current();
    nameLabel.setAttribute("value", !saved && notice ? notice : s ? s.name : "");
  }

  function render() {
    if (!list) return;
    while (list.firstChild) list.firstChild.remove();
    const cur = current();
    for (const s of store.themes) {
      const b = el("button", { class: "arc-saved-theme", "data-id": s.id, title: s.name, "aria-label": s.name, role: "option" }, true);
      const bg = preview(s.theme);
      if (bg) b.style.setProperty("background", bg);
      else b.setAttribute("default", "true");   // no colors: Zen's default theme
      b.setAttribute("aria-selected", s === cur ? "true" : "false");
      if (s === cur) b.setAttribute("selected", "true");
      list.append(b);
    }
    if (store.themes.length < MAX_THEMES) {
      const add = el("button", { class: "arc-saved-themes-add", title: "Save this theme", "aria-label": "Save this theme" }, true);
      add.textContent = "+";
      list.append(add);
    }
    showName(null);
  }

  // ---- drag a swatch to reorder (owner, 2026-11-29) ----
  // Pointer events, not HTML drag and drop (inside Zen's panel that would drag the
  // window / start a link drag): press a swatch, move it 4+ px and it follows the pointer
  // through the list (the others shift around it); let go and the new order is saved.
  // The click a drag ends with is swallowed, so dropping doesn't also apply the theme.
  const DRAG_PX = 4;
  const SLIDE_MS = 150;
  let drag = null;               // { el, id, x, y, grabX, grabY, pointerId, moving }
  let swallowClick = false;
  function onDragStart(e) {
    swallowClick = false;
    if (e.button !== 0 || renaming) return;
    const sw = swatchOf(e.target);
    if (!sw) return;
    const r = sw.getBoundingClientRect();
    drag = { el: sw, id: sw.getAttribute("data-id"), x: e.clientX, y: e.clientY,
             grabX: e.clientX - r.left, grabY: e.clientY - r.top, pointerId: e.pointerId, moving: false };
  }
  // The dragged swatch sits under the pointer, wherever its slot in the list is now
  // (owner, 2026-11-29: 1.3.3-beta.1 only jumped it from slot to slot)
  function follow(e) {
    const el = drag.el;
    el.style.translate = "";
    const r = el.getBoundingClientRect();
    el.style.translate = `${e.clientX - drag.grabX - r.left}px ${e.clientY - drag.grabY - r.top}px`;
  }
  // The others slide to their new places instead of jumping (measure, move, play back)
  function moveSliding(ref) {
    const others = [...list.children].filter(o => o !== drag.el);
    const first = new Map(others.map(o => [o, o.getBoundingClientRect()]));
    list.insertBefore(drag.el, ref);
    for (const o of others) {
      const a = first.get(o);
      o.style.transition = "none";
      o.style.translate = "";
      const b = o.getBoundingClientRect();
      const dx = a.left - b.left, dy = a.top - b.top;
      if (!dx && !dy) { o.style.transition = ""; continue; }
      o.style.translate = `${dx}px ${dy}px`;
      o.getBoundingClientRect();     // apply it before the transition starts
      o.style.transition = `translate ${SLIDE_MS}ms ease`;
      o.style.translate = "";
    }
  }
  function onDragMove(e) {
    if (!drag || e.pointerId !== drag.pointerId) return;
    if (!drag.moving) {
      if (Math.hypot(e.clientX - drag.x, e.clientY - drag.y) < DRAG_PX) return;
      drag.moving = true;
      drag.el.setAttribute("dragging", "true");
      drag.el.style.transition = "none";
      try { list.setPointerCapture(e.pointerId); } catch (err) {}
    }
    e.preventDefault();
    // the nearest other swatch: go before it, or after it if the pointer is past its middle
    let best = null, bestD = Infinity;
    for (const o of list.querySelectorAll(".arc-saved-theme")) {
      if (o === drag.el) continue;
      const r = o.getBoundingClientRect();
      const cx = r.left + r.width / 2, cy = r.top + r.height / 2;
      const d = Math.hypot(e.clientX - cx, e.clientY - cy);
      if (d < bestD) { bestD = d; best = { o, after: e.clientX > cx }; }
    }
    if (best) {
      const ref = best.after ? best.o.nextSibling : best.o;
      if (ref !== drag.el && ref !== drag.el.nextSibling) moveSliding(ref);
    }
    follow(e);
  }
  async function onDragEnd(e, drop) {
    if (!drag || e.pointerId !== drag.pointerId) return;
    const d = drag;
    drag = null;
    if (!d.moving) return;
    swallowClick = true;
    d.el.removeAttribute("dragging");
    try { list.releasePointerCapture(e.pointerId); } catch (err) {}
    if (!drop) { render(); return; }
    // glide into its slot, then redraw
    d.el.style.transition = `translate ${SLIDE_MS}ms ease`;
    d.el.style.translate = "";
    const order = [...list.querySelectorAll(".arc-saved-theme")].map(b => b.getAttribute("data-id"));
    await load();                    // another window may have changed them since
    const pos = new Map(order.map((id, i) => [id, i]));
    const before = store.themes.map(t => t.id).join();
    // the dragged order; any theme this list didn't show (saved elsewhere) keeps its place at the end
    store.themes.sort((a, b) => (pos.has(a.id) ? pos.get(a.id) : 1e9) - (pos.has(b.id) ? pos.get(b.id) : 1e9));
    if (store.themes.map(t => t.id).join() !== before) save();
    setTimeout(render, SLIDE_MS);
  }

  function onListClick(e) {
    if (swallowClick) { swallowClick = false; return; }
    if (e.button !== 0) return;
    if (e.target?.closest?.(".arc-saved-themes-add")) { saveCurrent(); return; }
    const s = swatchTheme(e.target);
    if (s) apply(s);
  }
  // On a swatch: its items, then export / import. Anywhere else in the row (+, the gaps,
  // an empty list): export / import only.
  function onContextMenu(e) {
    if (e.target?.closest?.(".arc-saved-themes-rename")) return;   // the rename box: its own menu
    const s = swatchTheme(e.target);
    e.preventDefault();
    e.stopPropagation();
    menuFor = s;
    for (const m of menu.children) {
      const forOne = (m.id && !/-(export|import)$/.test(m.id)) || m.getAttribute("class") === "arc-saved-themes-for-one";
      if (forOne && !s) m.setAttribute("hidden", "true"); else m.removeAttribute("hidden");
    }
    const exp = menu.querySelector("#arc-saved-themes-export");
    exp?.setAttribute("label", s ? "Export this theme…" : "Export saved themes…");
    if (store.themes.length) exp?.removeAttribute("disabled"); else exp?.setAttribute("disabled", "true");
    menu.openPopupAtScreen(e.screenX, e.screenY, true, e);
  }
  function onListKey(e) {
    const s = swatchTheme(e.target);
    if (!s) return;
    if (e.key === "Delete" || e.key === "Backspace") { e.preventDefault(); remove(s); }
    else if (e.key === "F2") { e.preventDefault(); startRename(s); }
  }

  function nextName() {
    const used = new Set(store.themes.map(s => s.name));
    for (let n = store.themes.length + 1; ; n++) if (!used.has(`Theme ${n}`)) return `Theme ${n}`;
  }

  async function saveCurrent() {
    const theme = cleanTheme(space()?.theme);
    if (!theme) return;
    await load();                    // another window may have saved some since
    const same = store.themes.find(s => looksSame(s.theme, theme));
    if (same) { render(); startRename(same); return; }
    if (store.themes.length >= MAX_THEMES) { render(); return; }
    const s = { id: newId(), name: nextName(), theme };
    store.themes.push(s);
    save();
    render();
    startRename(s);                  // type a name right away (Enter keeps it)
  }

  async function replaceWithCurrent(saved) {
    const theme = cleanTheme(space()?.theme);
    if (!theme) return;
    await load();
    const s = store.themes.find(t => t.id === saved.id);
    if (!s) { render(); return; }
    s.theme = theme;
    save();
    render();
  }

  async function remove(saved) {
    await load();
    const i = store.themes.findIndex(t => t.id === saved.id);
    if (i < 0) { render(); return; }
    store.themes.splice(i, 1);
    save();
    render();
  }

  function startRename(saved) {
    if (!nameInput) return;
    renaming = saved.id;
    nameLabel.setAttribute("hidden", "true");
    nameInput.removeAttribute("hidden");
    nameInput.value = saved.name;
    nameInput.focus();
    nameInput.select();
  }
  async function endRename(keep) {
    if (!renaming) return;
    const id = renaming;
    renaming = null;
    const name = cleanName(nameInput.value);
    nameInput.setAttribute("hidden", "true");
    nameLabel.removeAttribute("hidden");
    if (keep && name) {
      await load();
      const s = store.themes.find(t => t.id === id);
      if (s && s.name !== name) { s.name = name; save(); }
    }
    render();
  }

  window.addEventListener("popupshowing", e => {
    if (e.target?.id !== PANEL_ID) return;
    try {
      if (!row && !build(e.target)) return;
      render();                      // what this window knows, then the file's
      load().then(render, () => {});
    } catch (err) { console.error("[arcSavedThemes]", err); }
  }, true);
  window.addEventListener("popuphidden", e => {
    if (e.target?.id === PANEL_ID && renaming) endRename(true);
  }, true);
  // Zen redraws the picker on every change to the space: keep the selected swatch right
  window.addEventListener("mouseup", e => {
    if (row && e.target?.closest?.(`#${PANEL_ID}`)) setTimeout(render, 250);
  }, true);
})();
