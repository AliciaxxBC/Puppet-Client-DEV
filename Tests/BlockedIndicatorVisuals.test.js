"use strict";

// Focused coverage for the shared Puppet Client blocked-button visual identity:
// a scoped, static, opaque exact #FF83E6 inset fill with the existing
// same-pink glow and shadow structure, truthful style/tag lifecycle, legacy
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

test("blocked marker builds a scoped, lightweight exact #FF83E6 treatment for Leaving and Wardrobe", () => {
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
    assert.equal(/background\s*:/i.test(css), false, "the background property is not overridden");
    assert.equal(/background-image/i.test(css), false, "the background-image property is not overridden");
    assert.equal(/\bfilter\s*:/i.test(css), false, "no filter effect is used");
    assert.equal(/animation|transition|@keyframes|backdrop-filter/i.test(css), false, "treatment is static CSS only");
    assert.equal(/\b(red|crimson|firebrick|orange|green)\b/i.test(css), false, "no semantic red/green/orange colours");
    assert.equal(/(?:^|[;{])\s*(?:display|position|width|height|opacity|color|border)\s*:/i.test(css), false,
      "button layout, text colour and border are not changed");
    assert.equal(/linear-gradient|radial-gradient/i.test(css), false, "no gradient is introduced");
    assert.equal(css.includes("inset 0 0 0 999px #FF83E6"), true,
      "opaque exact #FF83E6 inset fill is present: " + spec.variant);
    assert.equal(css.includes("inset 0 0 0 1px #FF83E6"), true,
      "the existing 1px inset ring uses the exact pink");
    assert.match(css, /,0 0 10px rgba\(255, 131, 230, 0\.37\)!important/,
      "the existing soft glow uses the exact #FF83E6 RGB at its existing opacity");
    assert.equal((css.match(/!important/g) || []).length, 2, "only the base and hover box-shadow need !important");

    const base = "#" + spec.buttonId + '[data-pc-interface-blocked="true"]';
    const expected = base + "{box-shadow:inset 0 0 0 999px #FF83E6,inset 0 0 0 999px #FF83E6,inset 0 0 0 1px #FF83E6,0 0 10px rgba(255, 131, 230, 0.37)!important}" +
      base + ":hover{box-shadow:inset 0 0 0 999px #FF83E6,inset 0 0 0 999px #FF83E6,inset 0 0 0 1px #FF83E6,0 0 14px rgba(255, 131, 230, 0.44)!important}";
    assert.equal(css, expected, "marker emits the exact opaque #FF83E6 CSS and existing shadow structure");
    assert.equal((css.match(/#FF83E6/g) || []).length, 6, "fill and ring use only exact #FF83E6 hex");
    const rules = ruleSelectors(css);
    assert.equal(rules.length, 2, "base and hover rules only");
    for (const selector of rules) {
      assert.ok(selector === base || selector === base + ":hover",
        "every selector is scoped to the blocked button: " + selector);
    }

    const colors = parseColors(css);
    assert.equal(colors.length, 2, "only the base and hover glow colours use alpha");
    assert.deepEqual(colors.map(color => [color.r, color.g, color.b]), [[255, 131, 230], [255, 131, 230]],
      "glow colour is the exact #FF83E6 RGB");
    assert.deepEqual(colors.map(color => color.a), [0.37, 0.44],
      "existing glow alpha values are preserved");
  }
});

test("Leaving and Wardrobe use the exact same #FF83E6 blocked pink and rule structure", () => {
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
  const normalise = text => text.replace(/#chat-room-menu-(?:Exit|Dress)/g, "#button");
  assert.equal(normalise(css.leaving), normalise(css.wardrobe),
    "both variants use identical blocked pink rule structure and colours");
  assert.notEqual(css.leaving, css.wardrobe, "each variant remains scoped to its own button");
  for (const variant of ["leaving", "wardrobe"]) {
    assert.ok(css[variant].includes("#FF83E6"), variant + " uses the exact blocked pink");
    assert.match(css[variant], /:hover\{box-shadow:inset 0 0 0 999px #FF83E6,/);
  }
  assert.match(css.leaving, /#chat-room-menu-Exit\[data-pc-interface-blocked="true"\]/);
  assert.match(css.wardrobe, /#chat-room-menu-Dress\[data-pc-interface-blocked="true"\]/);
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
