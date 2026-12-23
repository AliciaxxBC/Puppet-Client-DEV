"use strict";

// Independent QA coverage for the shared Puppet Client blocked-button visual
// identity. Verifies that the shared marker builds scoped, static CSS with an
// opaque exact #FF83E6 inset fill and the existing same-pink glow, does not
// override the button background or layout, keeps the style/tag lifecycle
// truthful, and that the Leaving/Wardrobe controllers delegate to the marker.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const root = path.resolve(__dirname, "..");
const read = relative => fs.readFileSync(path.join(root, relative), "utf8");
const markerSource = read("Features/Interface-Control-Marker.js");
const leavingSource = read("Features/Executors/Interface-Control-Leaving.js");
const wardrobeSource = read("Features/Executors/Interface-Control-Wardrobe.js");
const controlSource = read("Features/Controls/Interface-Control.js");
const sharedSource = read("Features/Interface-Control-Shared.js");
const silentConsole = { info() {}, warn() {}, error() {}, log() {} };

function stripComments(source) {
  return String(source)
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/(^|[^:])\/\/[^\n]*/g, "$1");
}

class FakeNode {
  constructor(tag, doc) {
    this.tagName = String(tag || "").toUpperCase();
    this.ownerDocument = doc || null;
    this.childNodes = [];
    this.parentNode = null;
    this.attributes = Object.create(null);
    this.style = {};
    this.textContent = "";
    this._id = "";
    this.setAttributeCalls = 0;
    this.removeAttributeCalls = 0;
  }
  get id() { return this._id; }
  set id(value) { this._id = String(value == null ? "" : value); }
  setAttribute(name, value) {
    this.setAttributeCalls += 1;
    const key = String(name);
    this.attributes[key] = String(value);
    if (key === "id") this._id = String(value);
  }
  getAttribute(name) {
    const key = String(name);
    if (key === "id") return this._id || null;
    return Object.prototype.hasOwnProperty.call(this.attributes, key)
      ? this.attributes[key] : null;
  }
  removeAttribute(name) {
    this.removeAttributeCalls += 1;
    const key = String(name);
    delete this.attributes[key];
    if (key === "id") this._id = "";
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
    const button = this.createElement("div");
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
  return window.PuppetClientInterfaceMarker;
}

function parseRules(css) {
  const rules = [];
  const pattern = /([^{}]+)\{([^{}]*)\}/g;
  let match;
  while ((match = pattern.exec(css))) {
    const declarations = match[2].split(";").map(part => part.trim()).filter(Boolean);
    rules.push({ selector: match[1].trim(), declarations });
  }
  return rules;
}

function parseRgba(css) {
  const colors = [];
  const pattern = /rgba\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*,\s*([0-9.]+)\s*\)/g;
  let match;
  while ((match = pattern.exec(css))) {
    colors.push({
      r: Number(match[1]), g: Number(match[2]), b: Number(match[3]), a: Number(match[4])
    });
  }
  return colors;
}

const VARIANTS = [
  { variant: "leaving", buttonId: "chat-room-menu-Exit", styleId: "pc-interface-leaving-style", flag: "data-pc-interface-leaving" },
  { variant: "wardrobe", buttonId: "chat-room-menu-Dress", styleId: "pc-interface-wardrobe-style", flag: "data-pc-interface-wardrobe" }
];

test("blocked-button CSS is scoped, uses exact opaque #FF83E6 pink and never changes backgrounds or layout", () => {
  for (const spec of VARIANTS) {
    const doc = new FakeDocument();
    const button = doc.addButton(spec.buttonId);
    const other = doc.addButton(spec.buttonId === "chat-room-menu-Exit"
      ? "chat-room-menu-Dress" : "chat-room-menu-Exit");
    const marker = loadMarker(doc);
    const handle = marker.create({
      styleId: spec.styleId,
      buttonId: spec.buttonId,
      attribute: "data-pc-interface-blocked",
      styleFlag: spec.flag,
      variant: spec.variant,
      styleText: "#x{background:red!important}"
    });

    assert.equal(doc.styles().length, 0, "create() does not touch the DOM");
    assert.equal(button.getAttribute("data-pc-interface-blocked"), null);
    handle.sync();
    const style = doc.getElementById(spec.styleId);
    assert.ok(style && style.parentNode === doc.head, "owned style node is attached to head");
    assert.equal(style.getAttribute(spec.flag), "true");
    assert.equal(button.getAttribute("data-pc-interface-blocked"), "true");
    assert.equal(other.getAttribute("data-pc-interface-blocked"), null,
      "the other chat-room button is never tagged by this marker");

    const css = style.textContent;
    assert.equal(css.includes("#x"), false, "variant CSS replaces any legacy styleText");
    const rules = parseRules(css);
    assert.ok(rules.length >= 2, "base and hover rules exist");
    const target = "#" + spec.buttonId + '[data-pc-interface-blocked="true"]';
    for (const rule of rules) {
      assert.ok(rule.selector === target || rule.selector === target + ":hover",
        "every selector is scoped to the tagged button: " + rule.selector);
      const properties = rule.declarations.map(part => part.split(":")[0].trim().toLowerCase());
      for (const forbidden of [
        "background", "background-color", "background-image",
        "filter", "backdrop-filter", "animation", "transition",
        "opacity", "display", "position", "width", "height", "transform"
      ]) {
        assert.equal(properties.includes(forbidden), false,
          spec.variant + " must not change " + forbidden + " on the original button");
      }
      assert.ok(properties.includes("box-shadow"), "the tint is a box-shadow layer");
    }

    const expected = target + "{box-shadow:inset 0 0 0 999px #FF83E6,inset 0 0 0 999px #FF83E6,inset 0 0 0 1px #FF83E6,0 0 10px rgba(255, 131, 230, 0.37)!important}" +
      target + ":hover{box-shadow:inset 0 0 0 999px #FF83E6,inset 0 0 0 999px #FF83E6,inset 0 0 0 1px #FF83E6,0 0 14px rgba(255, 131, 230, 0.44)!important}";
    assert.equal(css, expected, "exact opaque #FF83E6 base and hover CSS with the existing shadow structure");
    assert.ok(css.includes("inset 0 0 0 999px #FF83E6"), "opaque exact #FF83E6 inset fill is used");
    assert.ok(/\binset 0 0 0 1px #FF83E6\b/.test(css), "the existing thin inset edge uses exact #FF83E6");
    assert.equal(/linear-gradient|radial-gradient/.test(css), false, "no gradient replaces the button");
    assert.equal(/(?:^|[;{])box-shadow:[^;}]*999px\s+rgba\(/i.test(css), false,
      "the visible fill is not translucent");
    assert.equal((css.match(/#FF83E6/g) || []).length, 6, "fill and ring use only exact #FF83E6 hex");

    const colors = parseRgba(css);
    assert.equal(colors.length, 2, "only the base and hover glow colours use rgba");
    for (const color of colors) {
      assert.deepEqual([color.r, color.g, color.b], [255, 131, 230],
        spec.variant + " glow uses the exact #FF83E6 RGB");
      assert.ok(color.a > 0 && color.a < 1, "the existing glow keeps translucent alpha");
    }
    assert.deepEqual(colors.map(color => color.a), [0.37, 0.44],
      "the existing glow alpha values are preserved");
    assert.equal(/rgba\(\s*255\s*,\s*0\s*,\s*0/.test(css), false, "no pure red");
    assert.equal(/\b(?:red|green|orange)\b/i.test(stripComments(css)), false, "no semantic status colour names");
  }
});

test("blocked marker lifecycle is truthful and cheap: lazy, cached, retags recreated buttons, releases everything", () => {
  const doc = new FakeDocument();
  const button = doc.addButton("chat-room-menu-Exit");
  const marker = loadMarker(doc);
  const handle = marker.create({
    styleId: "pc-interface-leaving-style",
    buttonId: "chat-room-menu-Exit",
    attribute: "data-pc-interface-blocked",
    styleFlag: "data-pc-interface-leaving",
    variant: "leaving"
  });

  handle.sync();
  const style = doc.getElementById("pc-interface-leaving-style");
  assert.ok(style);
  const buttonAttributesAfterFirst = button.setAttributeCalls;
  const styleTextWrites = style.setAttributeCalls;
  handle.sync();
  handle.sync();
  assert.equal(button.setAttributeCalls, buttonAttributesAfterFirst,
    "cached sync does not rewrite the tag while it is attached and valid");
  assert.equal(style.setAttributeCalls, styleTextWrites, "cached sync leaves the style untouched");
  assert.equal(doc.styles().length, 1, "repeated sync never duplicates the style node");

  // A recreated button replaces the old one on the next sync.
  const oldButton = button;
  doc.body.removeChild(oldButton);
  const recreated = doc.addButton("chat-room-menu-Exit");
  handle.sync();
  assert.equal(recreated.getAttribute("data-pc-interface-blocked"), "true",
    "recreated chat-room button is tagged again");
  assert.equal(oldButton.getAttribute("data-pc-interface-blocked"), null,
    "a replaced detached button is untagged so no stale marker remains");
  assert.equal(doc.styles().length, 1);

  handle.release();
  assert.equal(recreated.getAttribute("data-pc-interface-blocked"), null, "tag removed");
  assert.equal(doc.getElementById("pc-interface-leaving-style"), null, "style node removed");
  handle.release();
  assert.equal(doc.styles().length, 0, "repeated release is safe");

  // Legacy styleText is only a fallback when no valid variant is supplied.
  const legacy = doc.addButton("legacy-button");
  const legacyHandle = marker.create({
    styleId: "legacy-style",
    buttonId: "legacy-button",
    attribute: "data-pc-interface-blocked",
    styleText: "#legacy-button[data-pc-interface-blocked=\"true\"]{box-shadow:none}"
  });
  legacyHandle.sync();
  assert.equal(legacy.getAttribute("data-pc-interface-blocked"), "true");
  assert.ok(doc.getElementById("legacy-style").textContent.includes("box-shadow:none"));
  legacyHandle.release();
});

test("Leaving and Wardrobe delegate blocked-button styling to the shared marker only", () => {
  for (const [name, source, variant] of [
    ["Leaving", leavingSource, "leaving"],
    ["Wardrobe", wardrobeSource, "wardrobe"]
  ]) {
    const code = stripComments(source);
    assert.ok(new RegExp('variant:\\s*"' + variant + '"').test(code),
      name + " selects the shared \"" + variant + "\" marker variant");
    assert.equal(/styleText\s*:/.test(code), false, name + " must not pass its own CSS text");
    assert.equal(/linear-gradient|rgba?\(|hsla?\(|box-shadow\s*:/.test(code), false,
      name + " must not duplicate blocked-button colours or shadows");
  }
  const workspaceCode = stripComments(controlSource);
  assert.equal(/\bturns red\b/i.test(workspaceCode), false, "workspace no longer promises red styling");
  assert.ok(workspaceCode.includes("highlighted in Puppet Client pink"),
    "workspace explains the shared pink blocked highlight");
});

test("visual marker adds no background work, observers, listeners, filters or network access", () => {
  const code = stripComments(markerSource);
  const forbidden = [
    /\bsetTimeout\s*\(/, /\bsetInterval\s*\(/, /\brequestAnimationFrame\s*\(/,
    /\bMutationObserver\b/, /\baddEventListener\s*\(/, /\bServerSend\s*\(/,
    /\bfetch\s*\(/, /\bXMLHttpRequest\b/, /\bWebSocket\b/, /\binnerHTML\b/,
    /\bbackdrop-filter\b/, /\bfilter\s*:/, /\banimation\s*:/, /\btransition\s*:/
  ];
  for (const pattern of forbidden) {
    assert.equal(pattern.test(code), false, "marker must not use " + pattern);
  }
});

test("Leaving controller only tags and styles the button while the restriction is active", () => {
  const doc = new FakeDocument();
  const exitButton = doc.addButton("chat-room-menu-Exit");
  const dressButton = doc.addButton("chat-room-menu-Dress");
  let hookId = 0;
  const hooks = new Map();
  const api = {
    hookFunction(name, priority, callback) {
      const entry = { id: ++hookId, name, priority, callback };
      const list = hooks.get(name) || [];
      list.push(entry);
      hooks.set(name, list);
      return () => {
        const current = hooks.get(name) || [];
        hooks.set(name, current.filter(item => item.id !== entry.id));
      };
    }
  };
  function totalHooks() {
    let total = 0;
    for (const list of hooks.values()) total += list.length;
    return total;
  }
  function run(name, args, fallback) {
    const list = (hooks.get(name) || []).slice().sort((a, b) => b.priority - a.priority || a.id - b.id);
    let next = fallback || (() => undefined);
    for (let i = list.length - 1; i >= 0; i -= 1) {
      const callback = list[i].callback;
      const previous = next;
      next = currentArgs => callback(currentArgs, previous);
    }
    return next(args || []);
  }
  const window = {
    console: silentConsole, document: doc, Player: { ID: 0, IsPlayer: () => true },
    ChatRoomCanLeave: () => true,
    ChatRoomAttemptLeave: () => true,
    ChatRoomMenuPerformAction: () => true,
    ChatRoomTopMenuSync: () => {
      window.lastTopMenu = { exitBlocked: !run("ChatRoomCanLeave", [], () => true) };
      return window.lastTopMenu;
    }
  };
  window.window = window;
  const context = vm.createContext({ window, document: doc, console: silentConsole, Promise });
  vm.runInContext(sharedSource, context, { filename: "Features/Interface-Control-Shared.js" });
  vm.runInContext(markerSource, context, { filename: "Features/Interface-Control-Marker.js" });
  vm.runInContext(leavingSource, context, { filename: "Features/Executors/Interface-Control-Leaving.js" });
  const controller = window.PuppetClientInterfaceLeaving.create({ modApi: api });

  const off = { blockLeaving: false, blockWardrobe: false, blockPlayerInteraction: false, blockSelf: false };
  controller.apply(off);
  assert.equal(totalHooks(), 0);
  assert.equal(doc.styles().length, 0);
  assert.equal(exitButton.getAttribute("data-pc-interface-blocked"), null);

  controller.apply({ ...off, blockLeaving: true });
  run("ChatRoomTopMenuSync", [], window.ChatRoomTopMenuSync);
  assert.equal(window.lastTopMenu.exitBlocked, true, "BC-visible exit state reflects the real block");
  assert.equal(exitButton.getAttribute("data-pc-interface-blocked"), "true");
  assert.equal(dressButton.getAttribute("data-pc-interface-blocked"), null);
  const style = doc.getElementById("pc-interface-leaving-style");
  assert.ok(style && doc.styles().length === 1);
  assert.equal(doc.styles().filter(node => node.id === "pc-interface-wardrobe-style").length, 0);

  controller.apply({ ...off, blockLeaving: false });
  assert.equal(totalHooks(), 0, "all hooks removed when disabled");
  assert.equal(doc.styles().length, 0, "style node removed when disabled");
  assert.equal(exitButton.getAttribute("data-pc-interface-blocked"), null, "tag removed when disabled");
  run("ChatRoomTopMenuSync", [], window.ChatRoomTopMenuSync);
  assert.equal(window.lastTopMenu.exitBlocked, false, "normal exit state returns after disable");
  controller.destroy();
});
