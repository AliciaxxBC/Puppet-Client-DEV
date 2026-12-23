"use strict";

// Focused coverage for the shared Puppet Client blocked-button visual identity:
// a scoped, static, translucent pink/raspberry + purple inset treatment that
// preserves the original game button, truthful style/tag lifecycle, legacy
// styleText fallback and accurate Interface Control workspace wording.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const root = path.resolve(__dirname, "..");
const read = relative => fs.readFileSync(path.join(root, relative), "utf8");
const markerSource = read("Features/Interface-Control-Marker.js");
const controlSource = read("Features/Controls/Interface-Control.js");
const silentConsole = { info() {}, warn() {}, error() {}, log() {} };

const VARIANTS = [
  {
    variant: "leaving",
    styleId: "pc-interface-leaving-style",
    buttonId: "chat-room-menu-Exit",
    styleFlag: "data-pc-interface-leaving"
  },
  {
    variant: "wardrobe",
    styleId: "pc-interface-wardrobe-style",
    buttonId: "chat-room-menu-Dress",
    styleFlag: "data-pc-interface-wardrobe"
  }
];

class FakeNode {
  constructor(tag, doc) {
    this.tagName = String(tag || "").toUpperCase();
    this.ownerDocument = doc;
    this.childNodes = [];
    this.parentNode = null;
    this.attributes = Object.create(null);
    this.style = {};
    this.textContent = "";
    this.id = "";
  }
  appendChild(node) {
    if (!node) return node;
    if (node.parentNode) node.parentNode.removeChild(node);
    node.parentNode = this;
    this.childNodes.push(node);
    return node;
  }
  removeChild(node) {
    const index = this.childNodes.indexOf(node);
    if (index >= 0) this.childNodes.splice(index, 1);
    if (node) node.parentNode = null;
    return node;
  }
  remove() {
    if (this.parentNode) this.parentNode.removeChild(this);
  }
  setAttribute(name, value) {
    const key = String(name);
    this.attributes[key] = String(value);
    if (key === "id") this.id = String(value);
  }
  getAttribute(name) {
    const key = String(name);
    return Object.prototype.hasOwnProperty.call(this.attributes, key) ? this.attributes[key] : null;
  }
  removeAttribute(name) {
    delete this.attributes[String(name)];
  }
}

class FakeDocument {
  constructor() {
    this.documentElement = new FakeNode("html", this);
    this.head = new FakeNode("head", this);
    this.body = new FakeNode("body", this);
    this.documentElement.appendChild(this.head);
    this.documentElement.appendChild(this.body);
  }
  createElement(tag) { return new FakeNode(tag, this); }
  getElementById(id) {
    const target = String(id || "");
    if (!target) return null;
    const visit = node => {
      if (node.id === target) return node;
      for (const child of node.childNodes) {
        if (!child.tagName) continue;
        const found = visit(child);
        if (found) return found;
      }
      return null;
    };
    return visit(this.documentElement);
  }
  addButton(id) {
    const button = new FakeNode("div", this);
    button.id = id;
    this.body.appendChild(button);
    return button;
  }
  styles() {
    return this.head.childNodes.filter(node => node.tagName === "STYLE");
  }
}

function loadMarker(doc) {
  const window = { document: doc, console: silentConsole };
  window.window = window;
  const context = vm.createContext({ window, document: doc, console: silentConsole });
  vm.runInContext(markerSource, context, { filename: "Features/Interface-Control-Marker.js" });
  assert.ok(window.PuppetClientInterfaceMarker, "marker helper is exposed");
  assert.equal(typeof window.PuppetClientInterfaceMarker.create, "function", "create() is exposed");
  return window.PuppetClientInterfaceMarker;
}

function ruleSelectors(css) {
  return [...css.matchAll(/([^{}]+)\{/g)].map(match => match[1].trim());
}

function parseColors(css) {
  const result = [];
  const pattern = /rgba\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*,\s*([0-9.]+)\s*\)/g;
  let match;
  while ((match = pattern.exec(css))) {
    result.push({
      r: Number(match[1]),
      g: Number(match[2]),
      b: Number(match[3]),
      a: Number(match[4])
    });
  }
  return result;
}

function hue(color) {
  const r = color.r / 255;
  const g = color.g / 255;
  const b = color.b / 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const delta = max - min;
  if (delta === 0) return 0;
  let value;
  if (max === r) value = ((g - b) / delta) % 6;
  else if (max === g) value = (b - r) / delta + 2;
  else value = (r - g) / delta + 4;
  value *= 60;
  if (value < 0) value += 360;
  return value;
}

function hsvSaturation(color) {
  const r = color.r / 255;
  const g = color.g / 255;
  const b = color.b / 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  return max === 0 ? 0 : (max - min) / max;
}

function lightness(color) {
  const max = Math.max(color.r, color.g, color.b) / 255;
  const min = Math.min(color.r, color.g, color.b) / 255;
  return (max + min) / 2;
}

test("blocked marker builds a scoped, lightweight pink/raspberry and purple treatment for Leaving and Wardrobe", () => {
  for (const spec of VARIANTS) {
    const doc = new FakeDocument();
    const button = doc.addButton(spec.buttonId);
    const other = doc.addButton(spec.buttonId === "chat-room-menu-Exit"
      ? "chat-room-menu-Dress" : "chat-room-menu-Exit");
    const marker = loadMarker(doc);
    const handle = marker.create({
      styleId: spec.styleId,
      styleText: ".legacy-rule{color:red}",
      buttonId: spec.buttonId,
      attribute: "data-pc-interface-blocked",
      styleFlag: spec.styleFlag,
      variant: spec.variant
    });

    assert.equal(doc.getElementById(spec.styleId), null, "create() touches no DOM");
    assert.equal(button.getAttribute("data-pc-interface-blocked"), null, "button is untagged before sync");
    assert.equal(doc.styles().length, 0, "no style node exists before it is needed");

    handle.sync();
    const style = doc.getElementById(spec.styleId);
    assert.ok(style, "style node exists after sync: " + spec.variant);
    assert.equal(style.parentNode, doc.head, "style node is owned by the document head");
    assert.equal(style.tagName, "STYLE");
    assert.equal(style.getAttribute(spec.styleFlag), "true", "owned style flag is set");
    assert.equal(button.getAttribute("data-pc-interface-blocked"), "true", "target button is tagged");
    assert.equal(other.getAttribute("data-pc-interface-blocked"), null, "other blocked-button slot is untouched");
    assert.equal(doc.styles().length, 1, "one owned style node per marker");

    const css = style.textContent;
    assert.equal(css.includes(".legacy-rule"), false, "variant CSS replaces legacy styleText");
    assert.equal(/background\s*:/i.test(css), false, "original button background is not replaced");
    assert.equal(/background-image/i.test(css), false, "original button background image is not replaced");
    assert.equal(/\bfilter\s*:/i.test(css), false, "no filter effect is used");
    assert.equal(/animation|transition|@keyframes|backdrop-filter/i.test(css), false, "treatment is static CSS only");
    assert.equal(/#[0-9a-f]{3,8}\b/i.test(css), false, "treatment uses translucent rgba values, not solid hex fills");
    assert.equal(/\b(red|crimson|firebrick|orange|green)\b/i.test(css), false, "no semantic red/green/orange colours");
    assert.equal(/(?:^|[;{])\s*(?:display|position|width|height|opacity|color|border)\s*:/i.test(css), false,
      "button layout, text colour and border are not changed");
    assert.match(css, /box-shadow:inset 0 0 0 999px /, "translucent inset tint layers are present");
    assert.match(css, /inset 0 0 0 1px rgba\(/, "thin pink edge accent is present");
    assert.match(css, /,0 0 10px rgba\(/, "restrained soft glow is present");
    assert.equal((css.match(/!important/g) || []).length, 2, "only the base and hover box-shadow need !important");

    const base = "#" + spec.buttonId + '[data-pc-interface-blocked="true"]';
    const rules = ruleSelectors(css);
    assert.equal(rules.length, 2, "base and hover rules only");
    for (const selector of rules) {
      assert.ok(selector === base || selector === base + ":hover",
        "every selector is scoped to the blocked button: " + selector);
    }

    const colors = parseColors(css);
    assert.ok(colors.length >= 8, "palette uses translucent rgba colours");
    const pinks = colors.filter(color =>
      color.r >= 190 && color.b >= 100 && color.g < 110 &&
      hue(color) >= 305 && hue(color) <= 345);
    const purples = colors.filter(color =>
      color.b > color.r && color.r > color.g && color.b >= 180 &&
      hue(color) >= 250 && hue(color) <= 300);
    assert.ok(pinks.length >= 4, "pink/raspberry tints are present: " + spec.variant);
    assert.ok(purples.length >= 2, "subtle purple overlay tints are present: " + spec.variant);
    for (const color of colors) {
      assert.ok(color.a > 0 && color.a < 1, "every tint is translucent");
      const value = hue(color);
      assert.ok(value >= 250 && value <= 345,
        "colour stays in the pink/purple range (hue " + value.toFixed(1) + ")");
    }

    // Lock the deeper, richer raspberry-magenta direction (Task 39): pale or
    // washed-out tints and edges must not satisfy the blocked-button palette.
    const roles = {
      glass: colors[0], shade: colors[1], edge: colors[2], glow: colors[3],
      hoverGlass: colors[4], hoverShade: colors[5], hoverEdge: colors[6], hoverGlow: colors[7]
    };
    for (const role of ["glass", "glow", "hoverGlass", "hoverGlow"]) {
      const color = roles[role];
      assert.ok(lightness(color) <= 0.50,
        spec.variant + " " + role + " is deep (lightness " + lightness(color).toFixed(2) + ")");
      assert.ok(hsvSaturation(color) >= 0.85,
        spec.variant + " " + role + " is richly saturated (HSV S " + hsvSaturation(color).toFixed(2) + ")");
    }
    for (const role of ["edge", "hoverEdge"]) {
      const color = roles[role];
      assert.ok(lightness(color) <= 0.68,
        spec.variant + " " + role + " is a rich ring, not pale (lightness " + lightness(color).toFixed(2) + ")");
      assert.ok(hsvSaturation(color) >= 0.65,
        spec.variant + " " + role + " keeps saturated raspberry-pink colour (HSV S " + hsvSaturation(color).toFixed(2) + ")");
    }
    for (const role of ["shade", "hoverShade"]) {
      const color = roles[role];
      assert.ok(color.b > color.r && color.r > color.g, spec.variant + " " + role + " is aubergine-purple");
      assert.ok(lightness(color) <= 0.46,
        spec.variant + " " + role + " is deep aubergine (lightness " + lightness(color).toFixed(2) + ")");
      assert.ok(hsvSaturation(color) >= 0.70,
        spec.variant + " " + role + " is saturated purple (HSV S " + hsvSaturation(color).toFixed(2) + ")");
    }
  }
});

test("Leaving and Wardrobe share one visual language with a restrained variant accent", () => {
  const css = {};
  for (const spec of VARIANTS) {
    const doc = new FakeDocument();
    doc.addButton(spec.buttonId);
    const handle = loadMarker(doc).create({
      styleId: spec.styleId,
      buttonId: spec.buttonId,
      attribute: "data-pc-interface-blocked",
      variant: spec.variant
    });
    handle.sync();
    css[spec.variant] = doc.getElementById(spec.styleId).textContent;
    handle.release();
    assert.equal(doc.styles().length, 0, "release removes the style after the variant check");
  }
  const normalise = text => text
    .replace(/#chat-room-menu-(?:Exit|Dress)/g, "#button")
    .replace(/rgba\([^)]*\)/g, "rgba()");
  assert.equal(normalise(css.leaving), normalise(css.wardrobe),
    "both variants use identical scoped rule structure");
  assert.notEqual(css.leaving, css.wardrobe, "each variant has a restrained accent");
  assert.match(css.leaving, /:hover\{box-shadow:inset 0 0 0 999px /);
  assert.match(css.wardrobe, /:hover\{box-shadow:inset 0 0 0 999px /);
});

test("blocked marker stays truthful: lazy style, fast cached sync, retagging and complete release", () => {
  const doc = new FakeDocument();
  const button = doc.addButton("chat-room-menu-Exit");
  const handle = loadMarker(doc).create({
    styleId: "pc-interface-leaving-style",
    buttonId: "chat-room-menu-Exit",
    attribute: "data-pc-interface-blocked",
    styleFlag: "data-pc-interface-leaving",
    variant: "leaving"
  });

  assert.equal(doc.styles().length, 0, "loading and create() do not create a style node");
  assert.equal(button.getAttribute("data-pc-interface-blocked"), null, "create() does not tag the button");

  handle.ensureStyle();
  assert.equal(doc.styles().length, 1, "ensureStyle prepares only the CSS");
  assert.equal(button.getAttribute("data-pc-interface-blocked"), null, "ensureStyle does not tag the button");

  handle.sync();
  assert.equal(button.getAttribute("data-pc-interface-blocked"), "true");

  let lookups = 0;
  const originalGet = doc.getElementById.bind(doc);
  doc.getElementById = id => { lookups += 1; return originalGet(id); };
  handle.sync();
  handle.sync();
  assert.equal(lookups, 0, "repeated sync reuses the attached tagged button and style without DOM lookups");
  doc.getElementById = originalGet;

  button.remove();
  const recreated = doc.addButton("chat-room-menu-Exit");
  handle.sync();
  assert.equal(button.getAttribute("data-pc-interface-blocked"), null, "detached old button is untagged");
  assert.equal(recreated.getAttribute("data-pc-interface-blocked"), "true", "recreated button is re-tagged");
  assert.equal(doc.styles().length, 1, "re-tagging does not duplicate the style node");

  handle.release();
  assert.equal(recreated.getAttribute("data-pc-interface-blocked"), null, "release removes the tag");
  assert.equal(doc.styles().length, 0, "release removes the style node");
  assert.equal(doc.getElementById("pc-interface-leaving-style"), null, "style node is gone from the document");
  assert.doesNotThrow(() => handle.release(), "release is idempotent");
  assert.equal(doc.styles().length, 0);
});

test("marker keeps legacy styleText fallback only when no valid variant is supplied", () => {
  const doc = new FakeDocument();
  const button = doc.addButton("chat-room-menu-Exit");
  const marker = loadMarker(doc);

  const legacy = marker.create({
    styleId: "legacy-style",
    styleText: "#legacy{opacity:.5}",
    buttonId: "chat-room-menu-Exit",
    attribute: "data-pc-interface-blocked"
  });
  legacy.ensureStyle();
  const legacyStyle = doc.getElementById("legacy-style");
  assert.ok(legacyStyle, "legacy style node exists");
  assert.equal(legacyStyle.textContent, "#legacy{opacity:.5}", "legacy styleText is preserved without a variant");
  legacy.release();

  const both = marker.create({
    styleId: "variant-style",
    styleText: "#legacy{opacity:.5}",
    buttonId: "chat-room-menu-Exit",
    attribute: "data-pc-interface-blocked",
    variant: "leaving"
  });
  both.sync();
  const variantStyle = doc.getElementById("variant-style");
  assert.ok(variantStyle, "variant style node exists");
  assert.equal(variantStyle.textContent.includes("#legacy"), false, "valid variant wins over legacy styleText");
  assert.match(variantStyle.textContent, /box-shadow:/);
  assert.equal(button.getAttribute("data-pc-interface-blocked"), "true");
  both.release();
  assert.equal(doc.styles().length, 0);
});

test("marker adds no background work and Interface Control no longer describes blocked buttons as red", () => {
  assert.doesNotThrow(() => new vm.Script(markerSource, { filename: "Features/Interface-Control-Marker.js" }));
  const forbidden = [
    [/\bsetInterval\s*\(/, "setInterval"],
    [/\bsetTimeout\s*\(/, "setTimeout"],
    [/\brequestAnimationFrame\s*\(/, "requestAnimationFrame"],
    [/\bMutationObserver\b/, "MutationObserver"],
    [/\baddEventListener\s*\(/, "DOM event listener"],
    [/\binnerHTML\b/, "innerHTML"],
    [/\bfetch\s*\(/, "fetch"],
    [/\bXMLHttpRequest\b/, "XMLHttpRequest"],
    [/\bWebSocket\b/, "WebSocket"],
    [/\beval\s*\(/, "eval"],
    [/\bnew\s+Function\s*\(/, "new Function"]
  ];
  for (const [pattern, label] of forbidden) {
    assert.equal(pattern.test(markerSource), false, "marker source must not use " + label);
  }
  assert.equal(/\bturns red\b/i.test(controlSource), false, "workspace no longer says buttons turn red");
  assert.equal(/\bred\b/i.test(controlSource), false, "workspace wording contains no red colour claim");
  assert.ok(controlSource.includes("The door button is highlighted in Puppet Client pink while blocked."));
  assert.ok(controlSource.includes("The wardrobe button is highlighted in Puppet Client pink while blocked."));
  assert.ok(controlSource.includes("\"Block Leaving\""), "Block Leaving card stays present");
  assert.ok(controlSource.includes("\"Block Wardrobe\""), "Block Wardrobe card stays present");
});
