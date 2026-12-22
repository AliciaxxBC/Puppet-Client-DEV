"use strict";

// Focused coverage for shared interaction/visual UI helpers and the control
// catalogue entries added for Attention Spotlight, Key Confusion and Input Delay.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const root = path.resolve(__dirname, "..");
const read = relative => fs.readFileSync(path.join(root, relative), "utf8");

const catalogueSource = read("Core/Control-Catalogue.js");
const uiSource = read("Features/Visual-Effects-UI.js");

class FakeElement {
  constructor(tag, document) {
    this.tagName = String(tag || "").toUpperCase();
    this.ownerDocument = document || null;
    this.children = [];
    this.parentNode = null;
    this.attributes = {};
    this.dataset = {};
    this.className = "";
    this.textContent = "";
    this.innerHTML = "";
    this.hidden = false;
    this.disabled = false;
    this.checked = false;
    this.type = "";
    this.value = "";
    this.min = "";
    this.max = "";
    this.step = "";
    this.title = "";
    this.listeners = {};
  }
  setAttribute(name, value) {
    this.attributes[String(name)] = String(value);
    if (name === "id") this.id = String(value);
    if (name === "class") this.className = String(value);
  }
  getAttribute(name) {
    return Object.prototype.hasOwnProperty.call(this.attributes, String(name))
      ? this.attributes[String(name)] : null;
  }
  addEventListener(type, handler) {
    if (typeof handler !== "function") return;
    (this.listeners[type] ||= []).push(handler);
  }
  removeEventListener(type, handler) {
    if (this.listeners[type]) this.listeners[type] = this.listeners[type].filter(item => item !== handler);
  }
  dispatch(type, values = {}) {
    const event = {
      type, target: this, currentTarget: this, defaultPrevented: false,
      preventDefault() { this.defaultPrevented = true; },
      stopPropagation() {},
      ...values
    };
    for (const handler of [...(this.listeners[type] || [])]) handler.call(this, event);
    return event;
  }
  append(...nodes) {
    for (const node of nodes) {
      if (!node || typeof node !== "object") continue;
      if (node.parentNode) node.parentNode.removeChild(node);
      node.parentNode = this;
      this.children.push(node);
    }
  }
  appendChild(node) { this.append(node); return node; }
  removeChild(node) {
    const index = this.children.indexOf(node);
    if (index >= 0) this.children.splice(index, 1);
    if (node) node.parentNode = null;
    return node;
  }
  remove() { if (this.parentNode) this.parentNode.removeChild(this); }
}

function makeDocument() {
  const elements = [];
  const head = new FakeElement("head", null);
  const document = {
    head,
    documentElement: new FakeElement("html", null),
    body: new FakeElement("body", null),
    activeElement: null,
    createElement(tag) {
      const node = new FakeElement(tag, document);
      elements.push(node);
      return node;
    }
  };
  return { document, elements };
}

function loadCatalogue() {
  const window = { console };
  const context = vm.createContext({ window, console });
  vm.runInContext(catalogueSource, context, { filename: "Core/Control-Catalogue.js" });
  return window.PuppetClientControlCatalogue;
}

function loadUi() {
  const { document, elements } = makeDocument();
  const window = { console, document };
  const context = vm.createContext({ window, console, document, Object, Array, Math, Number, String, JSON });
  vm.runInContext(uiSource, context, { filename: "Features/Visual-Effects-UI.js" });
  return { window, document, elements };
}

const EXPECTED_NEW_ENTRIES = [
  {
    id: "attention-spotlight",
    title: "Attention Spotlight",
    description: "Illuminate a focused region while the surrounding screen darkens.",
    keywords: ["attention", "spotlight", "light", "illuminate", "focus", "cursor", "follow", "dark", "screen", "visual", "effect"]
  },
  {
    id: "key-confusion",
    title: "Key Confusion",
    description: "Redirect supported movement keys to different actions.",
    keywords: ["key", "keys", "keyboard", "confusion", "remap", "mapping", "swap", "movement", "arrows", "input", "controls"]
  },
  {
    id: "input-delay",
    title: "Input Delay",
    description: "Delay supported keyboard and mouse input on the Puppet.",
    keywords: ["input", "delay", "lag", "latency", "keyboard", "mouse", "timing", "response", "slow", "controls"]
  }
];

const EXISTING_IDS = [
  "speech-controls", "luck", "sedate", "blindness", "distortion", "tunnel-vision",
  "type", "words", "text-overlay", "orgasm-controller", "position-controller"
];

const NEW_CLASSES = [
  ".ve-vision-mode-switch",
  ".ve-kc-presets", ".ve-kc-mapping-list", ".ve-kc-mapping-row", ".ve-kc-mapping-copy",
  ".ve-key-chip", ".ve-kc-arrow", ".ve-kc-preview", ".ve-kc-preview-grid",
  ".ve-kc-preview-key", ".ve-kc-preview-result", ".ve-kc-conflict",
  ".ve-id-readout", ".ve-id-preview", ".ve-id-timeline", ".ve-id-timeline-bar",
  ".ve-id-timeline-marker", ".ve-id-timeline-marker--input", ".ve-id-timeline-marker--output",
  ".ve-id-test-button", ".ve-id-live", ".ve-id-safety",
  ".ve-spotlight-light", ".ve-spotlight-shadow", ".ve-preview-blur"
];

function extractRuleHeaders(css) {
  const headers = [];
  let buffer = "";
  let depth = 0;
  let quote = null;
  for (let index = 0; index < css.length; index += 1) {
    const char = css[index];
    if (quote) {
      if (char === "\\") {
        index += 1;
        continue;
      }
      if (char === quote) quote = null;
      continue;
    }
    if (char === "\"" || char === "'") {
      quote = char;
      continue;
    }
    if (char === "{") {
      const header = buffer.trim();
      if (header) headers.push({ header, depth });
      buffer = "";
      depth += 1;
    } else if (char === "}") {
      buffer = "";
      depth = Math.max(0, depth - 1);
    } else {
      buffer += char;
    }
  }
  return headers;
}

test("control catalogue preserves existing entries and places the three new standalone controls in order", () => {
  const catalogue = loadCatalogue();
  assert.ok(Array.isArray(catalogue));
  assert.ok(Object.isFrozen(catalogue));
  assert.equal(catalogue.length, EXISTING_IDS.length + EXPECTED_NEW_ENTRIES.length);

  for (const entry of catalogue) {
    assert.ok(Object.isFrozen(entry), entry.id + " entry is frozen");
    assert.ok(Object.isFrozen(entry.keywords), entry.id + " keywords are frozen");
    assert.deepEqual(Object.keys(entry), ["id", "title", "description", "keywords"]);
  }
  const ids = catalogue.map(entry => entry.id);
  assert.equal(new Set(ids).size, ids.length, "catalogue ids are unique");
  for (const id of EXISTING_IDS) assert.ok(ids.includes(id), "existing control preserved: " + id);
  for (const expected of EXPECTED_NEW_ENTRIES) {
    const actual = catalogue.find(entry => entry.id === expected.id);
    assert.ok(actual, "new entry present: " + expected.id);
    assert.deepEqual(JSON.parse(JSON.stringify(actual)), expected);
  }

  const tunnelIndex = ids.indexOf("tunnel-vision");
  const spotlightIndex = ids.indexOf("attention-spotlight");
  const keyIndex = ids.indexOf("key-confusion");
  const delayIndex = ids.indexOf("input-delay");
  const typeIndex = ids.indexOf("type");
  assert.ok(tunnelIndex < spotlightIndex && spotlightIndex < keyIndex &&
    keyIndex < delayIndex && delayIndex < typeIndex,
  "new controls sit after tunnel-vision and before type");

  assert.equal(ids.some(id => /focus[-_]?blur/i.test(id)), false,
    "Focus Blur must not be a standalone catalogue entry");
  assert.equal(catalogue.some(entry => /focus blur/i.test(entry.title)), false,
    "Focus Blur must not appear as a separate card");
});

test("visual-effects UI helper is idempotent and keeps its exported API", () => {
  const { window, document } = loadUi();
  const first = window.PuppetClientVisualEffectsUI;
  assert.ok(first);
  assert.ok(Object.isFrozen(first));
  vm.runInContext(uiSource, vm.createContext({ window, console, document, Object, Array, Math, Number, String, JSON }),
    { filename: "Features/Visual-Effects-UI.js" });
  assert.equal(window.PuppetClientVisualEffectsUI, first, "reloading does not replace the singleton");

  const api = ["createStyleNode", "make", "card", "toggle", "slider", "segmented", "select", "details", "button", "previewStage", "status", "info"];
  for (const name of api) {
    assert.equal(typeof first[name], "function", "UI helper exports " + name);
  }

  const style = first.createStyleNode();
  assert.ok(style);
  assert.equal(style.getAttribute("data-ve-styles"), "true");
  const css = style.textContent;
  for (const className of NEW_CLASSES) {
    assert.ok(css.includes(className), "shared CSS includes " + className);
  }
  assert.match(css, /var\(--pc-accent\)/, "uses existing accent token");
  assert.match(css, /rgba\(var\(--pc-accent-rgb\),/, "uses existing accent RGB token");
  assert.match(css, /@media\(max-width:480px\)/);
  assert.match(css, /@media\(prefers-reduced-motion:reduce\)/);
  assert.match(css, /@media\(forced-colors:active\)/);
});

test("shared CSS stays scoped and the preview builder keeps world and focus nodes", () => {
  const { window } = loadUi();
  const UI = window.PuppetClientVisualEffectsUI;
  const css = UI.createStyleNode().textContent;
  const headers = extractRuleHeaders(css);
  assert.ok(headers.length > 40, "stylesheet contains shared rules");
  for (const { header, depth } of headers) {
    if (header.startsWith("@media") || header.startsWith("@supports")) continue;
    const selectors = header.split(",").map(part => part.trim()).filter(Boolean);
    assert.ok(selectors.length > 0, "rule has a selector");
    for (const selector of selectors) {
      assert.ok(selector.includes(".ve-") || selector.includes("#pc-puppeteer"),
        "unscoped selector at depth " + depth + ": " + selector);
    }
  }

  const preview = UI.previewStage({ label: "Live preview", caption: "Preview — not active" });
  assert.ok(preview.section && preview.stage && preview.scene && preview.world && preview.focus && preview.captionEl);
  assert.equal(preview.world.className, "ve-preview-world");
  assert.equal(preview.focus.hidden, true);
  assert.equal(preview.stage.getAttribute("aria-label"), "Live preview");
  assert.equal(preview.captionEl.textContent, "Preview — not active");
});

test("segmented and status helpers remain interactive and complete", () => {
  const { window } = loadUi();
  const UI = window.PuppetClientVisualEffectsUI;
  let last = null;
  const control = UI.segmented({
    label: "Mode",
    options: [{ value: "a", label: "A" }, { value: "b", label: "B" }],
    value: "a",
    onChange: value => { last = value; }
  });
  assert.equal(control.buttons.length, 2);
  assert.equal(control.buttons[0].button.getAttribute("aria-pressed"), "true");
  control.buttons[1].button.dispatch("click");
  assert.equal(last, "b");
  assert.equal(control.buttons[1].button.getAttribute("aria-pressed"), "true");
  assert.equal(control.buttons[0].button.getAttribute("aria-pressed"), "false");

  const status = UI.status();
  status.set("Waiting", "pending");
  assert.equal(status.node.textContent, "Waiting");
  assert.equal(status.node.dataset.tone, "pending");
});
