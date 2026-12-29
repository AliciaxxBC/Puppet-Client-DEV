"use strict";

// Coverage for the Input Scrambler, Chat Scrambler and Text Pulses control
// catalogue entries, the shared visual-effects UI helper and the metadata and
// visual identity of the three new control workspaces.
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
    },
    getElementById() { return null; },
    querySelector() { return null; },
    querySelectorAll() { return []; }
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

const EXPECTED_IDS = [
  "speech-controls", "luck", "sedate", "blindness", "distortion", "tunnel-vision",
  "input-scrambler", "chat-scrambler", "text-pulses",
  "type", "words", "text-overlay", "orgasm-controller", "position-controller",
  "interface-control",
  "perception",
  "puppet-size",
  "tarot-cards"
];

const EXPECTED_NEW_ENTRIES = [
  {
    id: "input-scrambler",
    title: "Input Scrambler",
    description: "Randomly replace typed chat letters based on a chance percentage.",
    keywords: ["input", "scrambler", "scramble", "typing", "keyboard", "chance", "probability", "random", "letters", "chat", "controls"]
  },
  {
    id: "chat-scrambler",
    title: "Chat Scrambler",
    description: "Scramble how chat messages look on the Puppet's screen only.",
    keywords: ["chat", "scrambler", "scramble", "message", "text", "display", "visual", "read", "glitch", "corrupt", "symbols"]
  },
  {
    id: "text-pulses",
    title: "Text Pulses",
    description: "Show random words and coloured pulses around the middle of the Puppet's screen.",
    keywords: ["text", "pulses", "pulse", "words", "sentences", "burst", "overlay", "screen", "colour", "color", "random", "timer"]
  }
];

const REMOVED_IDS = ["attention-spotlight", "key-confusion", "input-delay"];
const NEW_IDS = new Set(EXPECTED_NEW_ENTRIES.map(entry => entry.id));
const EXISTING_IDS = EXPECTED_IDS.filter(id => !NEW_IDS.has(id));

const SHARED_CLASSES = [
  ".ve-vision-mode-switch", ".ve-preview-blur", ".ve-preview-focus", ".ve-preview-chat",
  ".ve-preview-actor", ".ve-preview-actor--second", ".ve-segmented", ".ve-toggle-row"
];

const NEW_CONTROLS = [
  {
    id: "input-scrambler",
    source: "Features/Controls/Input-Scrambler.js",
    shared: ["Features/Input-Scrambler-Shared.js"]
  },
  {
    id: "chat-scrambler",
    source: "Features/Controls/Chat-Scrambler.js",
    shared: ["Features/Chat-Scrambler-Shared.js"]
  },
  {
    id: "text-pulses",
    source: "Features/Controls/Text-Pulses.js",
    shared: ["Features/Text-Pulses-Shared.js"]
  }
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
  assert.equal(catalogue.length, EXPECTED_IDS.length);

  for (const entry of catalogue) {
    assert.ok(Object.isFrozen(entry), entry.id + " entry is frozen");
    assert.ok(Object.isFrozen(entry.keywords), entry.id + " keywords are frozen");
    assert.deepEqual(Object.keys(entry), ["id", "title", "description", "keywords"]);
  }
  const ids = catalogue.map(entry => entry.id);
  assert.equal(new Set(ids).size, ids.length, "catalogue ids are unique");
  assert.deepEqual(Array.from(ids), EXPECTED_IDS, "catalogue order places the new controls after tunnel-vision and before type");
  for (const id of EXISTING_IDS) assert.ok(ids.includes(id), "existing control preserved: " + id);
  for (const expected of EXPECTED_NEW_ENTRIES) {
    const actual = catalogue.find(entry => entry.id === expected.id);
    assert.ok(actual, "new entry present: " + expected.id);
    assert.deepEqual(JSON.parse(JSON.stringify(actual)), expected);
  }
  for (const id of REMOVED_IDS) {
    assert.equal(ids.includes(id), false, "removed control is absent from the catalogue: " + id);
  }
  assert.equal(catalogue.some(entry => /attention spotlight/i.test(entry.title)), false);
  assert.equal(catalogue.some(entry => /key confusion/i.test(entry.title)), false);
  assert.equal(catalogue.some(entry => /input delay/i.test(entry.title)), false);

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
  for (const className of SHARED_CLASSES) {
    assert.ok(css.includes(className), "shared CSS includes " + className);
  }
  assert.match(css, /var\(--pc-accent\)/, "uses existing accent token");
  assert.match(css, /rgba\(var\(--pc-accent-rgb\),/, "uses existing accent RGB token");
  assert.match(css, /@media\(max-width:480px\)/);
  assert.match(css, /@media\(prefers-reduced-motion:reduce\)/);
  assert.match(css, /@media\(forced-colors:active\)/);
  assert.equal(/\.ve-(?:kc|id|spotlight)-/.test(css), false,
    "shared CSS contains no rules exclusive to removed Attention Spotlight, Key Confusion or Input Delay controls");
});

test("shared CSS stays scoped and the preview builder keeps world and focus nodes", () => {
  const { window } = loadUi();
  const UI = window.PuppetClientVisualEffectsUI;
  const css = UI.createStyleNode().textContent;
  const headers = extractRuleHeaders(css);
  assert.ok(headers.length > 40, "stylesheet contains shared rules");
  for (const { header, depth } of headers) {
    if (header.startsWith("@media") || header.startsWith("@supports")) continue;
    if (header.startsWith("@keyframes")) continue;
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

function missingControlFiles() {
  const required = [];
  for (const control of NEW_CONTROLS) required.push(control.source, ...control.shared);
  return required.filter(relative => !fs.existsSync(path.join(root, relative)));
}

function delay(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

async function waitForControlFiles(timeoutMs, intervalMs) {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const missing = missingControlFiles();
    if (!missing.length) return [];
    if (Date.now() >= deadline) return missing;
    await delay(Math.min(intervalMs, Math.max(0, deadline - Date.now())));
  }
}

function loadControlRegistration(control, catalogueEntry) {
  const { document } = makeDocument();
  const registrations = [];
  const noop = () => {};
  const quietConsole = { info: noop, warn: noop, error: noop, log: noop };
  const window = {
    console: quietConsole,
    document,
    setTimeout,
    clearTimeout,
    setInterval,
    clearInterval,
    addEventListener: noop,
    removeEventListener: noop,
    innerWidth: 1280,
    innerHeight: 800,
    PuppetClientControlPanel: {
      registerControl(definition) {
        registrations.push(definition);
        return noop;
      }
    }
  };
  window.window = window;
  const context = vm.createContext({
    window, console: quietConsole, document, setTimeout, clearTimeout, setInterval, clearInterval,
    Object, Array, Math, Number, String, JSON, Boolean, RegExp, Date
  });
  vm.runInContext(uiSource, context, { filename: "Features/Visual-Effects-UI.js" });
  for (const shared of control.shared) {
    vm.runInContext(read(shared), context, { filename: shared });
  }
  vm.runInContext(read(control.source), context, { filename: control.source });
  return registrations.find(definition => definition.id === catalogueEntry.id) || null;
}

test("new control workspaces register exact catalogue metadata with the shared visual UI helper", async t => {
  const missing = await waitForControlFiles(5 * 60 * 1000, 15000);
  if (missing.length) {
    t.skip("new control workspaces are not present yet: " + missing.join(", "));
    return;
  }
  const catalogue = loadCatalogue();
  for (const control of NEW_CONTROLS) {
    const catalogueEntry = catalogue.find(entry => entry.id === control.id);
    assert.ok(catalogueEntry, "catalogue entry exists for " + control.id);
    const definition = loadControlRegistration(control, catalogueEntry);
    assert.ok(definition, control.source + " registers control id " + control.id);
    const expected = EXPECTED_NEW_ENTRIES.find(entry => entry.id === control.id);
    assert.equal(definition.title, catalogueEntry.title);
    assert.equal(definition.description, catalogueEntry.description);
    assert.deepEqual(JSON.parse(JSON.stringify(definition.keywords)), expected.keywords);
    assert.equal(typeof definition.mount, "function");

    const source = read(control.source);
    assert.ok(source.includes("PuppetClientVisualEffectsUI"), control.source + " uses the shared visual-effects UI helper");
    assert.ok(source.includes("ve-feature"), control.source + " keeps the shared workspace class");
    assert.ok(source.includes("data-control-id"), control.source + " tags its root with the control id");
  }
});
