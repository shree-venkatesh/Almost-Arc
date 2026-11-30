// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at https://mozilla.org/MPL/2.0/.

// JS/arcColorWheel.uc.js: Zen's space theme picker mapped like Arc's.
// Run: node --test 'tests/*.test.mjs'

import { test, describe } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";

const SRC = fs.readFileSync(
  path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "JS/arcColorWheel.uc.js"), "utf8");

const PANEL_ID = "PanelUI-zen-gradient-generator";

/**
 * A fake Zen window with the theme picker. opts:
 *   prefs     user pref values
 *   size      the wheel's width and height in CSS px (default 300)
 *   noPicker  true: Zen has no getColorFromPosition (Zen changed)
 *   zen       Zen's own mapping, (x, y) -> rgb (default: white everywhere)
 */
function load(opts = {}) {
  const o = { prefs: {}, size: 300, ...opts };
  const prefs = new Map(Object.entries(o.prefs));
  const observers = {};
  const defaults = new Map();
  const Services = {
    prefs: {
      getDefaultBranch: () => ({ setBoolPref: (k, v) => defaults.set(k, v), setIntPref: (k, v) => defaults.set(k, v) }),
      getBoolPref: (k, d) => (prefs.has(k) ? prefs.get(k) : defaults.has(k) ? defaults.get(k) : d),
      getIntPref: (k, d) => (prefs.has(k) ? prefs.get(k) : defaults.has(k) ? defaults.get(k) : d),
      addObserver: (k, fn) => { observers[k] = fn; },
    },
  };
  // the wheel: a square element, with inline styles recorded
  const style = new Map();
  const wheel = { style: { setProperty: (k, v) => style.set(k, v) } };
  const panel = { id: PANEL_ID, querySelector: sel => (sel === ".zen-theme-picker-gradient" ? wheel : null) };
  const zenCalls = [];
  // Zen's own mapping, simplified: white at the edge whatever the hue
  const ZEN_WHITE = [255, 255, 255];
  const picker = { panel };
  if (!o.noPicker) picker.getColorFromPosition = function (x, y, type) { zenCalls.push([x, y, type]); return o.zen ? o.zen(x, y) : ZEN_WHITE; };
  // Zen places dots and gives each the color at its spot (handleColorPositions), or
  // draws a space's saved dots (createDot)
  const placed = [], created = [];
  picker.handleColorPositions = function (positions) {
    for (const d of positions) placed.push({ ...d.position, color: [...this.getColorFromPosition(d.position.x, d.position.y, d.type)] });
  };
  picker.dots = [];
  picker.createDot = function (color) { created.push(color); };
  if (!o.noTextMethods) Object.assign(picker, zenTextMethods(o));
  const repaints = [];
  picker.onWorkspaceChange = (ws, skip) => repaints.push([ws.uuid, skip]);

  const listeners = {};
  const timers = [];
  const window = {
    gZenThemePicker: picker,
    gZenWorkspaces: { getActiveWorkspace: () => ({ uuid: "s1" }) },
    devicePixelRatio: 1,
    addEventListener: (type, fn) => (listeners[type] ||= []).push(fn),
    windowUtils: { getBoundsWithoutFlushing: () => ({ width: o.size, height: o.size }) },
  };
  const context = {
    window, Services,
    console: { warn() {} },
    setTimeout: fn => timers.push(fn),
    Math, JSON, Error, Number, Array,
  };
  vm.createContext(context);
  vm.runInContext(SRC, context, { filename: "arcColorWheel.uc.js" });

  const fire = (type, ev) => (listeners[type] || []).forEach(fn => fn(ev));
  return {
    picker, wheel, style, zenCalls, repaints, prefs, observers, ZEN_WHITE, placed, created,
    openPicker() { fire("popupshowing", { target: panel }); fire("popupshown", { target: panel }); },
    /** You click a preset swatch: Zen applies it while the click runs. */
    clickPreset(apply, color) {
      fire("click", { target: {
        closest: sel => (sel === "#PanelUI-zen-gradient-generator-color-pages" ? {} : null),
        getAttribute: a => (a === "data-color" && color ? color.join(", ") : null),
      } });
      const result = apply();
      timers.splice(0).forEach(fn => fn());   // the click is over
      return result;
    },
    colorAt(x, y) { return [...picker.getColorFromPosition(x, y, undefined)]; },
  };
}

// Zen's text color decision (ZenGradientGenerator.mjs, Zen 1.24.3b), on macOS (translucent)
function zenTextMethods(o) {
  const lum = ([r, g, b]) => [r, g, b].map(v => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; })
    .reduce((sum, v, i) => sum + v * [0.2126, 0.7152, 0.0722][i], 0);
  return {
    canBeTransparent: o.translucent ?? true,
    darkModeBias: "0.3",
    blendColors(a, b, pct) { const p = pct / 100; return a.map((v, i) => Math.round(v * p + b[i] * (1 - p))); },
    contrastRatio(a, b) { const x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); },
    titleColors(acc) { return { light: this.blendColors(acc, [0, 0, 0], 12), dark: this.blendColors(acc, [255, 255, 255], 12) }; },
    compositeOverUnderlay(rgb) { return this.blendColors(rgb, [255, 255, 255], 50); },
    shouldBeDarkMode(acc) {
      const bg = this.canBeTransparent ? acc : this.compositeOverUnderlay(acc);
      const t = this.titleColors(acc);
      const bias = this.canBeTransparent ? parseFloat(this.darkModeBias) || 0 : 0;
      return this.contrastRatio(bg, this.blendColors(t.dark, bg, 90)) > this.contrastRatio(bg, this.blendColors(t.light, bg, (0.9 - bias) * 100));
    },
  };
}

// a color still has a hue (not white, grey or black)
const hued = ([r, g, b]) => Math.max(r, g, b) - Math.min(r, g, b) > 40;
const brightness = ([r, g, b]) => (r + g + b) / 3;
function hsl([r, g, b]) {
  r /= 255; g /= 255; b /= 255;
  const max = Math.max(r, g, b), min = Math.min(r, g, b), l = (max + min) / 2, d = max - min;
  if (!d) return { h: 0, s: 0, l };
  const h = max === r ? ((g - b) / d + 6) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return { h: h * 60, s: d / (1 - Math.abs(2 * l - 1)), l };
}
const hueGap = (a, b) => Math.abs(((a - b + 540) % 360) - 180);
// the wheel is 300 x 300: center (150, 150), the dots move within a radius of 150
const at = (deg, t) => [150 + t * 150 * Math.cos(deg * Math.PI / 180), 150 + t * 150 * Math.sin(deg * Math.PI / 180)];
// Zen's first page of presets (= Arc's), data-color
const NAVY = [102, 103, 137], RED = [242, 94, 107], WHITE = [242, 234, 228], BLUE = [108, 186, 217];
/** Pick a preset whose first color is `color`; Zen gives it the spot (x, y) (any). */
function pickPreset(z, color, dots = [{ ID: 0, position: { x: 190, y: 150 } }]) {
  z.clickPreset(() => z.picker.handleColorPositions(dots), color);
}

describe("Arc's color map", () => {
  test("the angle is the hue: red right, then clockwise yellow, green, blue", () => {
    const z = load();
    z.openPicker();
    for (const [deg, want] of [[0, 0], [60, 60], [120, 120], [240, 240], [300, 300]]) {
      const { h } = hsl(z.colorAt(...at(deg, 0.5)));
      assert.ok(hueGap(h, want) < 3, `${deg} degrees: hue ${h}`);
    }
  });

  test("a space with no dots yet: full colors halfway out, dark at the center, light at the edge", () => {
    const z = load();
    z.openPicker();
    const [r, g, b] = z.colorAt(...at(0, 0.5));
    assert.ok(r > 220 && g < 40 && b < 40, String([r, g, b]));
    assert.ok(hsl(z.colorAt(150, 150)).l < 0.3, String(z.colorAt(150, 150)));
    const edge = [0, 90, 180, 270].map(d => z.colorAt(...at(d, 1)));
    for (const c of edge) assert.ok(hued(c) && hsl(c).l > 0.7 && Math.min(...c) < 230, `light, not white: ${c}`);
    assert.equal(new Set(edge.map(String)).size, 4, "a different color in each direction");
  });

  test("going out along one angle only gets lighter", () => {
    const z = load();
    z.openPicker();
    let last = -1;
    for (let d = 0; d <= 150; d += 15) {
      const b = brightness(z.colorAt(150 + d, 150));
      assert.ok(b > last, `at ${d}px: ${b} after ${last}`);
      last = b;
    }
  });

  test("Zen's own mapping still runs first (it keeps Zen's lightness bookkeeping)", () => {
    const z = load();
    z.openPicker();
    z.colorAt(10, 20);
    assert.deepEqual(z.zenCalls, [[10, 20, undefined]]);
  });

  test("a preset swatch keeps its exact color; the wheel is Arc's again right after", () => {
    const z = load();
    z.openPicker();
    assert.deepEqual(z.clickPreset(() => z.colorAt(300, 150), RED), z.ZEN_WHITE);
    assert.notDeepEqual(z.colorAt(300, 150), z.ZEN_WHITE);
  });
});

// Owner, 2026-11-29: in Arc, each preset brings up its own wheel, for colors around its
// tone. Measured in a recording of Arc's picker: the preset's saturation everywhere, its
// lightness at half the radius, about 0.26 darker at the center and lighter at the edge.
describe("the map follows the preset you pick", () => {
  test("navy: muted, darker colors all over (Arc: saturation 0.16, lightness 0.15 to 0.66)", () => {
    const z = load();
    z.openPicker();
    pickPreset(z, NAVY);
    for (const deg of [0, 60, 120, 180, 240, 300]) {
      for (const t of [0.2, 0.5, 0.8]) {
        const { s } = hsl(z.colorAt(...at(deg, t)));
        assert.ok(Math.abs(s - 0.15) < 0.04, `${deg} degrees, ${t}: saturation ${s}`);
      }
    }
    assert.ok(hsl(z.colorAt(150, 150)).l < 0.25, "dark center");
    const edge = hsl(z.colorAt(...at(90, 1))).l;
    assert.ok(edge > 0.65 && edge < 0.78, `edge ${edge}`);
  });

  test("red: vivid colors all over", () => {
    const z = load();
    z.openPicker();
    pickPreset(z, RED);
    for (const deg of [60, 120, 240]) assert.ok(hsl(z.colorAt(...at(deg, 0.4))).s > 0.8, `${deg}`);
  });

  test("white: pale colors all over, even at the center (Arc: lightness 0.61 to 0.96)", () => {
    const z = load();
    z.openPicker();
    pickPreset(z, WHITE);
    const center = hsl(z.colorAt(150, 150)), edge = hsl(z.colorAt(...at(120, 1)));
    assert.ok(center.l > 0.6 && center.l < 0.72, `center ${center.l}`);
    assert.ok(edge.l > 0.94, `edge ${edge.l}`);
    assert.ok(Math.abs(center.s - hsl(WHITE).s) < 0.03, "the preset's saturation");
  });

  test("the preset's dot goes halfway out on its own hue, with its exact color; moving it there doesn't jump", () => {
    const z = load({ zen: () => [10, 20, 30] });
    z.openPicker();
    pickPreset(z, BLUE);   // Zen put it 40 px right of the center (angle 0)
    const p = z.placed[0];
    const want = at(hsl(BLUE).h, 0.5);
    assert.ok(Math.hypot(p.x - want[0], p.y - want[1]) < 0.5, `${p.x}, ${p.y} vs ${want}`);
    assert.deepEqual(p.color, [10, 20, 30], "Zen's color while the preset applies (Zen then paints data-color)");
    const moved = z.colorAt(p.x, p.y);
    assert.ok(moved.every((v, i) => Math.abs(v - BLUE[i]) <= 2), `${moved} vs ${BLUE}`);
  });

  test("a preset's other dots keep their colors, placed by their lightness on the new map", () => {
    const z = load({ zen: (x, y) => (y > 150 ? [250, 245, 240] : y < 150 ? [0, 0, 0] : RED) });
    z.openPicker();
    pickPreset(z, RED, [{ ID: 0, position: { x: 190, y: 150 } }, { ID: 1, position: { x: 150, y: 190 } }, { ID: 2, position: { x: 150, y: 110 } }]);
    assert.deepEqual(z.placed[1].color, [250, 245, 240]);
    assert.ok(Math.hypot(z.placed[1].x - 150, z.placed[1].y - 150) > 149, "very light: the edge");
    assert.ok(Math.hypot(z.placed[2].x - 150, z.placed[2].y - 150) < 0.01, "black: the center");
  });

  test("dots you move yourself are placed where you put them", () => {
    const z = load({ zen: () => RED });
    z.openPicker();
    z.picker.handleColorPositions([{ ID: 0, position: { x: 190, y: 150 } }]);
    assert.deepEqual([z.placed[0].x, z.placed[0].y], [190, 150]);
    assert.notDeepEqual(z.placed[0].color, RED, "the map's color");
  });
});

describe("a space's saved dots", () => {
  test("a dot you dragged away from the preset's spot stays put, and its map comes back", () => {
    const z = load();
    z.openPicker();
    pickPreset(z, NAVY);
    const spot = at(200, 0.85), c = z.colorAt(...spot), other = z.colorAt(...at(30, 0.3));
    // reopened later: Zen draws the saved dots again
    z.openPicker();
    z.picker.createDot({ c, position: { x: spot[0], y: spot[1] }, isPrimary: true }, true);
    assert.deepEqual(z.created[0].position, { x: spot[0], y: spot[1] });
    const again = z.colorAt(...at(30, 0.3));
    assert.ok(again.every((v, i) => Math.abs(v - other[i]) <= 2), `navy's map again: ${again} vs ${other}`);
  });

  test("a saved dot on another hue's angle (a preset from before) is turned to its own, same distance", () => {
    const z = load();
    z.openPicker();
    z.picker.createDot({ c: RED, position: { x: 150, y: 190 }, isPrimary: true }, true);   // red, but below the center
    const d = z.created[0];
    const want = at(hsl(RED).h, 40 / 150);
    assert.ok(Math.hypot(d.position.x - want[0], d.position.y - want[1]) < 0.5, JSON.stringify(d.position));
    assert.deepEqual(d.c, RED);
    assert.equal(d.isPrimary, true);
  });

  test("the next space starts from its own first dot, not the last preset", () => {
    const z = load();
    z.openPicker();
    pickPreset(z, NAVY);
    z.openPicker();
    assert.ok(hsl(z.colorAt(...at(120, 0.5))).s > 0.8, "no dots yet: full colors");
  });

  test("custom colors (no spot on the wheel) are left alone", () => {
    const z = load();
    z.openPicker();
    const color = { c: "#123456", isCustom: true };
    z.picker.createDot(color, true);
    assert.equal(z.created[0], color);
  });
});

describe("the wheel itself", () => {
  // Owner, 2026-11-17: a painted wheel looked bad. Zen draws its own, untouched.
  test("is left as Zen draws it", () => {
    const z = load();
    z.openPicker();
    assert.equal(z.style.size, 0);
  });
});

describe("switched off", () => {
  test("pref almost-arc.arc-color-wheel off: Zen's picker untouched", () => {
    const z = load({ prefs: { "almost-arc.arc-color-wheel": false } });
    z.openPicker();
    assert.deepEqual(z.colorAt(150, 150), z.ZEN_WHITE);
    assert.equal(z.style.size, 0);
  });

  test("Zen changed its picker: nothing breaks", () => {
    const z = load({ noPicker: true });
    assert.doesNotThrow(() => z.openPicker());
    assert.equal(z.picker.getColorFromPosition, undefined);
  });
});

describe("white text on lighter theme colors", () => {
  // Owner, 2026-11-27: go a little further out before the text and icons turn black.
  // [140, 140, 84] (an olive): black text with Zen's rule, white with 10 more bias.
  const MID = [140, 140, 84];
  test("a color where Zen turns the text black keeps it white", () => {
    const z = load();
    assert.equal(z.picker.shouldBeDarkMode(MID), true);
    const zen = load({ prefs: { "almost-arc.white-text-bias": 0 } });
    assert.equal(zen.picker.shouldBeDarkMode(MID), false);
  });

  test("light colors still get black text", () => {
    const z = load();
    assert.equal(z.picker.shouldBeDarkMode([240, 235, 200]), false);
    assert.equal(z.picker.shouldBeDarkMode([255, 255, 255]), false);
  });

  test("dark colors stay white", () => {
    const z = load();
    assert.equal(z.picker.shouldBeDarkMode([40, 30, 80]), true);
  });

  test("the window is repainted at startup and when the setting changes", () => {
    const z = load();
    assert.deepEqual(z.repaints, [["s1", true]]);
    z.prefs.set("almost-arc.white-text-bias", 20);
    z.observers["almost-arc.white-text-bias"]();
    assert.equal(z.repaints.length, 2);
  });

  test("works with the Arc color wheel off, and leaves an older Zen alone", () => {
    const z = load({ prefs: { "almost-arc.arc-color-wheel": false } });
    assert.equal(z.picker.shouldBeDarkMode(MID), true);
    const old = load({ noTextMethods: true });
    assert.equal(old.picker.shouldBeDarkMode, undefined);
  });
});
