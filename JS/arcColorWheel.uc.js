// ==UserScript==
// @name           Arc-style color wheel for Zen's space themes
// @description    Zen's space theme picker, mapped like Arc's: the angle picks the hue,
//                 and the distance from the center goes from darker to lighter. Like
//                 Arc, the map follows the preset you pick: its saturation all over, its
//                 lightness halfway out, where its dot goes (navy: muted and dark, white:
//                 pastel, red: vivid). Zen's own turns every hue white at the edge (or
//                 grey, for a dot from a preset). Preset swatches still give their exact
//                 color. Saved themes keep their colors (Zen saves the color, not the
//                 map); reopening anchors the map on the first dot where it is. The
//                 wheel itself is left as Zen draws it (a painted one looked bad).
//                 Pref: almost-arc.arc-color-wheel (default true)
// ==/UserScript==

// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

(function () {
  if (window.__arcColorWheel) return;
  window.__arcColorWheel = true;
  // Almost Arc is off in Little Zen windows when almost-arc.little-zen is false
  if (window.document?.documentElement?.hasAttribute?.("zen-little-window") &&
      !Services.prefs.getBoolPref("almost-arc.little-zen", false)) return;

  const PREF = "almost-arc.arc-color-wheel";
  try { Services.prefs.getDefaultBranch("").setBoolPref(PREF, true); } catch (e) {}

  // White text and icons on lighter theme colors (owner, 2026-11-27: go a little further
  // out on the wheel before they turn black). Zen picks dark mode (white text) when white
  // text would contrast more with the theme's main color than black text, with black's
  // opacity lowered by zen.theme.dark-mode-bias (0.3; only where the window can be
  // translucent, e.g. macOS) - ZenGradientGenerator.mjs shouldBeDarkMode, Zen 1.24.3b.
  // This lowers black's opacity by WHITE_BIAS more: 10 (%) moves the switch about 3-8%
  // of the wheel's radius further out. 0 = Zen's own. Applies on every repaint.
  const WHITE_BIAS = "almost-arc.white-text-bias";
  try { Services.prefs.getDefaultBranch("").setIntPref(WHITE_BIAS, 10); } catch (e) {}
  const TEXT_OPACITY = 0.9;      // Zen's kTextOpacity
  function keepWhiteText(picker) {
    if (!picker || picker.__arcWhiteText) return false;
    const zens = picker.shouldBeDarkMode;
    const needed = ["titleColors", "blendColors", "contrastRatio", "compositeOverUnderlay"];
    if (typeof zens !== "function" || needed.some(m => typeof picker[m] !== "function")) return false;
    picker.__arcWhiteText = true;
    picker.shouldBeDarkMode = function (accent, ...rest) {
      const zen = zens.call(this, accent, ...rest);
      try {
        const extra = Math.min(50, Math.max(0, Services.prefs.getIntPref(WHITE_BIAS, 10))) / 100;
        if (zen || !extra || Services.prefs.getBoolPref("zen.theme.use-system-colors", false)) return zen;
        const translucent = !!this.canBeTransparent;
        const bg = translucent ? accent : this.compositeOverUnderlay(accent);
        const titles = this.titleColors(accent);
        const bias = (translucent ? parseFloat(this.darkModeBias) || 0 : 0) + extra;
        const white = this.blendColors(titles.dark, bg, TEXT_OPACITY * 100);
        const black = this.blendColors(titles.light, bg, Math.max(0, TEXT_OPACITY - bias) * 100);
        return this.contrastRatio(bg, white) > this.contrastRatio(bg, black);
      } catch (e) { return zen; }
    };
    return true;
  }
  // At startup (the window's theme is already painted: paint it again with this), and
  // whenever the picker opens, in case Zen made its picker after this script ran.
  function startWhiteText(tries = 0) {
    const picker = window.gZenThemePicker;
    if (!picker) { if (tries < 20) setTimeout(() => startWhiteText(tries + 1), 500); return; }
    if (!keepWhiteText(picker)) return;
    try {
      const ws = window.gZenWorkspaces?.getActiveWorkspace?.();
      if (ws) picker.onWorkspaceChange(ws, true);
    } catch (e) {}
  }
  startWhiteText();
  window.addEventListener("popupshowing", e => {
    if (e.target?.id === "PanelUI-zen-gradient-generator") try { keepWhiteText(window.gZenThemePicker); } catch (err) {}
  }, true);
  Services.prefs.addObserver(WHITE_BIAS, () => {
    try {
      const ws = window.gZenWorkspaces?.getActiveWorkspace?.();
      if (ws) window.gZenThemePicker?.onWorkspaceChange?.(ws, true);
    } catch (e) {}
  });

  if (!Services.prefs.getBoolPref(PREF, true)) return;

  const PANEL_ID = "PanelUI-zen-gradient-generator";
  const PRESETS_ID = "PanelUI-zen-gradient-generator-color-pages";

  // Arc's map, which follows the preset you picked (owner, 2026-11-29, from a recording
  // of Arc's picker: 9 presets, the dot dragged all over after each). In HSL: the angle
  // is the hue; the saturation is the preset's own, the same everywhere on the map (navy
  // 0.16, purple 0.21, white 0.33, blue 0.59, red / orange / yellow 0.7-0.9); the
  // lightness goes up evenly with the distance from the center, t (0 center, 1 the edge
  // of the circle the dots can move in), and is the preset's own at half the radius,
  // where Arc puts the preset's dot: about 0.26 darker at the center and 0.26 lighter at
  // the edge (navy 0.15-0.66, blue 0.33-0.90, white 0.61-0.96). That's the anchor:
  // { s, l } = saturation and lightness at t = 0.5.
  const SPREAD = 0.52, L_MIN = 0.04, L_MAX = 0.97;
  const DEFAULT_ANCHOR = { s: 0.9, l: 0.5 };   // a space with no dots yet: full colors
  let anchor = DEFAULT_ANCHOR;
  const clamp01 = v => Math.min(1, Math.max(0, v));
  function hslToRgb(h, s, l) {   // h in degrees, s and l in 0..1
    const k = n => (n + h / 30) % 12;
    const a = s * Math.min(l, 1 - l);
    const f = n => l - a * Math.max(-1, Math.min(k(n) - 3, 9 - k(n), 1));
    return [f(0), f(8), f(4)].map(v => Math.round(Math.min(255, Math.max(0, v * 255))));
  }
  function rgbToHsl([r, g, b]) {   // -> h in degrees, s and l in 0..1
    r /= 255; g /= 255; b /= 255;
    const max = Math.max(r, g, b), min = Math.min(r, g, b), l = (max + min) / 2, d = max - min;
    if (!d) return { h: 0, s: 0, l };
    const s = d / (1 - Math.abs(2 * l - 1));
    const h = max === r ? ((g - b) / d + 6) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
    return { h: h * 60, s: Math.min(1, s), l };
  }
  const lightnessAt = t => Math.min(L_MAX, Math.max(L_MIN, anchor.l + SPREAD * (t - 0.5)));
  const arcColor = (hue, t) => hslToRgb(hue, anchor.s, lightnessAt(t));
  // The anchor that puts this color at distance t (0.5 for a preset you just picked).
  const anchorFor = (rgb, t = 0.5) => {
    const { s, l } = rgbToHsl(rgb);
    return { s, l: clamp01(l - SPREAD * (t - 0.5)) };
  };

  // A dot's position (its left/top in the wheel, as Zen stores it) -> hue and distance,
  // with Zen's own geometry: the circle the dots can move in is centered in the wheel,
  // with a radius of half its width (ZenGradientGenerator onDotMouseMove).
  function polar(x, y, w, h) {
    const dx = x - w / 2, dy = y - h / 2;
    let hue = Math.atan2(dy, dx) * 180 / Math.PI;
    if (hue < 0) hue += 360;
    return { hue, t: Math.min(Math.hypot(dx, dy) / (w / 2), 1) };
  }

  // Where on the map a color sits: at its own hue's angle (Arc puts a preset's dot there;
  // a grey has no hue, so it keeps the angle it had), at the distance whose lightness
  // matches the color's (the edge for anything lighter, the center for anything darker).
  function arcSpot(angle, rgb, w, h) {
    const { h: hue, s, l } = rgbToHsl(rgb);
    const t = clamp01(0.5 + (l - anchor.l) / SPREAD);
    const a = (s >= 0.08 ? hue : angle) * Math.PI / 180;
    return { x: w / 2 + t * (w / 2) * Math.cos(a), y: h / 2 + t * (w / 2) * Math.sin(a) };
  }
  const near = (a, b) => a.reduce((sum, v, i) => sum + Math.abs(v - b[i]), 0) <= 24;

  const wheelOf = picker => picker?.panel?.querySelector?.(".zen-theme-picker-gradient");
  const sizeOf = el => {
    const r = window.windowUtils.getBoundsWithoutFlushing(el);
    return { w: r.width, h: r.height };
  };

  // A preset swatch keeps its exact color: Zen applies it synchronously in its click
  // handler, so this flag (set before it, cleared after the event) covers just that.
  // Its exact color (data-color, "r, g, b"; Zen paints the first dot with it) becomes
  // the map's anchor.
  let applyingPreset = false, presetColor = null;
  window.addEventListener("click", e => {
    if (!e.target?.closest?.(`#${PRESETS_ID}`)) return;
    applyingPreset = true;
    presetColor = null;
    try {
      const c = String(e.target.getAttribute?.("data-color") ?? "").split(",").map(Number);
      if (c.length === 3 && c.every(v => Number.isFinite(v) && v >= 0 && v <= 255)) presetColor = c;
    } catch (err) {}
    setTimeout(() => { applyingPreset = false; presetColor = null; }, 0);
  }, true);

  // A preset's dots, moved to Arc's spot for their color: the position they'll get -> the
  // position Zen chose (whose color the preset keeps). Only while Zen applies the preset.
  const presetSpots = new Map();
  const spotKey = (x, y) => `${x}|${y}`;

  function install(picker) {
    if (!picker || picker.__arcColorWheel) return;
    const zens = picker.getColorFromPosition;
    if (typeof zens !== "function") return;   // Zen changed: leave its picker alone
    picker.__arcColorWheel = true;
    picker.getColorFromPosition = function (x, y, type) {
      // Zen's own first: it also keeps its internal lightness up to date
      const zen = zens.call(this, ...(presetSpots.get(spotKey(x, y)) || [x, y]), type);
      if (applyingPreset) return zen;
      try {
        const el = wheelOf(this);
        const { w, h } = el ? sizeOf(el) : {};
        if (!w || !h) return zen;
        const { hue, t } = polar(x, y, w, h);
        return arcColor(hue, t);
      } catch (e) {
        return zen;
      }
    };

    // A preset keeps its exact colors; the map is redrawn around the first one (the
    // anchor), and the dots go where the map has their colors: the first at half the
    // radius on its hue, like Arc, so moving a dot afterwards doesn't jump to another
    // color (owner, 2026-11-19).
    const zenPlace = picker.handleColorPositions;
    if (typeof zenPlace === "function") {
      picker.handleColorPositions = function (positions, ...rest) {
        if (!applyingPreset || !Array.isArray(positions)) return zenPlace.call(this, positions, ...rest);
        let moved = positions;
        try {
          const el = wheelOf(this);
          const { w, h } = el ? sizeOf(el) : {};
          if (w && h) {
            const colorOf = d => (d.ID === 0 && presetColor) || zens.call(this, d.position.x, d.position.y, d.type);
            const first = positions.find(d => d?.position && d.ID === 0) || positions.find(d => d?.position);
            if (first) anchor = anchorFor(colorOf(first));
            moved = positions.map(d => {
              if (!d?.position) return d;
              const { x, y } = d.position;
              const spot = arcSpot(polar(x, y, w, h).hue, colorOf(d), w, h);
              presetSpots.set(spotKey(spot.x, spot.y), [x, y]);
              return { ...d, position: spot };
            });
          }
        } catch (e) { moved = positions; presetSpots.clear(); }
        try { return zenPlace.call(this, moved, ...rest); } finally { presetSpots.clear(); }
      };
    }

    // A space's saved dots, drawn again when the picker opens (the first one first). The
    // map is anchored on the first dot's color where it is, so a dot you dragged stays
    // put with its color (Zen saves colors and spots, not the map). One whose saved spot
    // has another color on that map (a preset from before) goes to its color's spot.
    const zenDot = picker.createDot;
    if (typeof zenDot === "function") {
      picker.createDot = function (color, ...rest) {
        try {
          const c = color?.c, pos = color?.position;
          if (!color.isCustom && Array.isArray(c) && pos && Number.isFinite(pos.x) && Number.isFinite(pos.y)) {
            const el = wheelOf(this);
            let { w, h } = el ? sizeOf(el) : {};
            if (!w || !h) w = h = 364;           // not laid out yet: Zen's own size for it
            const { hue, t } = polar(pos.x, pos.y, w, h);
            if (color.isPrimary || !this.dots?.length) anchor = anchorFor(c, t);
            if (!near(arcColor(hue, t), c)) color = { ...color, position: arcSpot(hue, c, w, h) };
          }
        } catch (e) {}
        return zenDot.call(this, color, ...rest);
      };
    }
  }

  // A new picker: back to the default map until the space's first dot (or a preset) sets it.
  window.addEventListener("popupshowing", e => {
    if (e.target?.id !== PANEL_ID) return;
    anchor = DEFAULT_ANCHOR;
    try { install(window.gZenThemePicker); } catch (err) { console.warn("[arcColorWheel]", err); }
  }, true);
})();
