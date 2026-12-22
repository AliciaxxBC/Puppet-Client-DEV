"use strict";

// Focused coverage for the redesigned Input Scrambler: shared probability
// model, typed-change detection, input eligibility, Puppet executor lifecycle
// and the simple toggle + percentage control workspace.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const root = path.resolve(__dirname, "..");
const read = relative => fs.readFileSync(path.join(root, relative), "utf8");
const sharedSource = read("Features/Input-Scrambler-Shared.js");
const executorSource = read("Features/Executors/Input-Scrambler.js");
const controlSource = read("Features/Controls/Input-Scrambler.js");
const uiSource = read("Features/Visual-Effects-UI.js");

const silentConsole = { info() {}, log() {}, warn() {}, error() {} };

function plain(value) {
  return JSON.parse(JSON.stringify(value));
}

function seededRandom(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6D2B79F5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

class FakeElement {
  constructor(tag, document) {
    this.tagName = String(tag || "").toUpperCase();
    this.nodeName = this.tagName;
    this.nodeType = 1;
    this.ownerDocument = document || null;
    this.children = [];
    this.childNodes = this.children;
    this.parentNode = null;
    this.parentElement = null;
    this.attributes = {};
    this.dataset = {};
    this.className = "";
    this.id = "";
    this.textContent = "";
    this.hidden = false;
    this.disabled = false;
    this.readOnly = false;
    this.checked = false;
    this.type = "";
    this.value = "";
    this.min = "";
    this.max = "";
    this.step = "";
    this.title = "";
    this.selectionStart = null;
    this.selectionEnd = null;
    this.selectionDirection = "none";
    this.style = {};
    this.listeners = {};
    this.classList = {
      contains: name => this.className.split(/\s+/).filter(Boolean).includes(name),
      add: name => {
        if (!this.classList.contains(name)) {
          this.className = this.className ? this.className + " " + name : name;
        }
      },
      remove: name => {
        this.className = this.className.split(/\s+/).filter(item => item && item !== name).join(" ");
      }
    };
  }
  setAttribute(name, value) {
    this.attributes[String(name)] = String(value);
    if (name === "id") this.id = String(value);
    if (name === "class") this.className = String(value);
    if (name === "type") this.type = String(value);
  }
  getAttribute(name) {
    return Object.prototype.hasOwnProperty.call(this.attributes, String(name))
      ? this.attributes[String(name)] : null;
  }
  hasAttribute(name) {
    return Object.prototype.hasOwnProperty.call(this.attributes, String(name));
  }
  addEventListener(type, handler) {
    if (typeof handler !== "function") return;
    (this.listeners[type] ||= []).push(handler);
  }
  removeEventListener(type, handler) {
    if (this.listeners[type]) {
      this.listeners[type] = this.listeners[type].filter(item => item !== handler);
    }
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
  dispatchEvent(event) {
    if (!event || typeof event !== "object") return true;
    if (!event.target) event.target = this;
    const type = event.type;
    for (const handler of [...(this.listeners[type] || [])]) handler.call(this, event);
    if (event.bubbles && this.ownerDocument && typeof this.ownerDocument.dispatch === "function") {
      this.ownerDocument.dispatch(type, event);
    }
    return true;
  }
  append(...nodes) {
    for (const node of nodes) {
      if (!node || typeof node !== "object") continue;
      if (node.parentNode) node.parentNode.removeChild(node);
      node.parentNode = this;
      node.parentElement = this;
      this.children.push(node);
    }
  }
  appendChild(node) { this.append(node); return node; }
  removeChild(node) {
    const index = this.children.indexOf(node);
    if (index >= 0) this.children.splice(index, 1);
    if (node) { node.parentNode = null; node.parentElement = null; }
    return node;
  }
  remove() { if (this.parentNode) this.parentNode.removeChild(this); }
  setSelectionRange(start, end, direction) {
    this.selectionStart = start;
    this.selectionEnd = end;
    if (direction === "forward" || direction === "backward") this.selectionDirection = direction;
  }
}

function makeDocument() {
  const listeners = {};
  const document = {
    listeners,
    head: null,
    body: null,
    documentElement: null,
    activeElement: null,
    createElement(tag) { return new FakeElement(tag, document); },
    addEventListener(type, handler) {
      if (typeof handler !== "function") return;
      (listeners[type] ||= []).push(handler);
    },
    removeEventListener(type, handler) {
      if (listeners[type]) listeners[type] = listeners[type].filter(item => item !== handler);
    },
    dispatch(type, event) {
      for (const handler of [...(listeners[type] || [])]) handler(event);
      return event;
    },
    getElementById() { return null; }
  };
  document.head = new FakeElement("head", document);
  document.body = new FakeElement("body", document);
  document.documentElement = new FakeElement("html", document);
  return document;
}

function createEnv() {
  const document = makeDocument();
  const window = { console: silentConsole, document };
  window.window = window;
  const sandbox = {
    window, console: silentConsole, document,
    Object, Array, Math, Number, String, Boolean, JSON, RegExp, Date,
    Map, Set, WeakMap, WeakSet,
    setTimeout, clearTimeout
  };
  const context = vm.createContext(sandbox);
  return { window, document, context };
}

function loadShared() {
  const env = createEnv();
  vm.runInContext(sharedSource, env.context, { filename: "Features/Input-Scrambler-Shared.js" });
  env.SHARED = env.window.PuppetClientInputScramblerShared;
  return env;
}

function loadExecutor() {
  const env = createEnv();
  const commands = new Map();
  const modules = [];
  env.window.PuppetClientPuppetFeatures = {
    registerModule(definition) { modules.push(definition); return () => {}; }
  };
  vm.runInContext(sharedSource, env.context, { filename: "Features/Input-Scrambler-Shared.js" });
  vm.runInContext(executorSource, env.context, { filename: "Features/Executors/Input-Scrambler.js" });
  const puppet = {
    registerCommand(name, handler, metadata) {
      commands.set(name, { handler, metadata });
      return () => {
        if (commands.get(name)?.handler === handler) commands.delete(name);
      };
    }
  };
  return { ...env, commands, modules, puppet, SHARED: env.window.PuppetClientInputScramblerShared };
}

function loadControl() {
  const env = createEnv();
  const registrations = [];
  env.window.PuppetClientControlPanel = {
    registerControl(definition) { registrations.push(definition); return () => {}; }
  };
  env.document.head.appendChild = env.document.head.append.bind(env.document.head);
  vm.runInContext(sharedSource, env.context, { filename: "Features/Input-Scrambler-Shared.js" });
  vm.runInContext(uiSource, env.context, { filename: "Features/Visual-Effects-UI.js" });
  vm.runInContext(controlSource, env.context, { filename: "Features/Controls/Input-Scrambler.js" });
  return { ...env, registrations, SHARED: env.window.PuppetClientInputScramblerShared };
}

function walk(node, visit) {
  if (!node || typeof node !== "object") return;
  visit(node);
  for (const child of node.children || []) walk(child, visit);
}

function findByClass(node, className) {
  const found = [];
  walk(node, item => {
    if (String(item.className || "").split(/\s+/).includes(className)) found.push(item);
  });
  return found;
}

function makeChatInput(document, { id = "InputChat", value = "", type = "text" } = {}) {
  const input = new FakeElement("textarea", document);
  input.id = id;
  input.setAttribute("id", id);
  input.type = type;
  input.value = value;
  input.selectionStart = value.length;
  input.selectionEnd = value.length;
  return input;
}

function dispatchInput(env, input, values = {}) {
  return env.document.dispatch("input", {
    type: "input", target: input, inputType: "insertText",
    isComposing: false, defaultPrevented: false, ...values
  });
}

function typeCharacters(env, input, text) {
  for (const char of text) {
    input.selectionStart = input.value.length;
    input.selectionEnd = input.value.length;
    input.value += char;
    input.selectionStart = input.value.length;
    input.selectionEnd = input.value.length;
    dispatchInput(env, input);
  }
}

function assertScrambledVersionOf(original, actual) {
  assert.equal(actual.length, original.length, "length is preserved");
  for (let i = 0; i < original.length; i += 1) {
    const source = original[i];
    if (/[A-Za-z]/.test(source)) {
      assert.match(actual[i], /[A-Za-z]/, "letter replaced by a letter");
      assert.notEqual(actual[i], source, "replacement differs from the typed letter");
      assert.equal(/[A-Z]/.test(actual[i]), /[A-Z]/.test(source), "case is preserved");
    } else {
      assert.equal(actual[i], source, "non-letter stays unchanged");
    }
  }
}

// ---- Shared model ---------------------------------------------------------

test("shared defaults, lenient and strict validation and explanations", () => {
  const { SHARED } = loadShared();
  assert.equal(SHARED.CONTROL_ID, "input-scrambler");
  assert.deepEqual(plain(SHARED.inputScramblerDefaults()), { enabled: false, chance: 10 });
  assert.deepEqual(plain(SHARED.sanitiseInputScrambler(null)), { enabled: false, chance: 10 });
  assert.deepEqual(plain(SHARED.sanitiseInputScrambler({ enabled: true, chance: 63.4 })), { enabled: true, chance: 63 });
  assert.deepEqual(plain(SHARED.sanitiseInputScrambler({ enabled: 1, chance: 999 })), { enabled: false, chance: 100 });
  assert.deepEqual(plain(SHARED.sanitiseInputScrambler({ chance: -5 })), { enabled: false, chance: 0 });
  assert.deepEqual(plain(SHARED.sanitiseInputScrambler({ enabled: true, preset: "light", mappings: [{ from: "KeyW", to: "KeyS" }] })),
    { enabled: true, chance: 10 }, "legacy mapping fields are dropped");

  assert.deepEqual(plain(SHARED.normaliseInputScrambler({ enabled: true, chance: 10 })), { enabled: true, chance: 10 });
  assert.deepEqual(plain(SHARED.normaliseInputScrambler({ enabled: false, chance: 0 })), { enabled: false, chance: 0 });
  assert.deepEqual(plain(SHARED.normaliseInputScrambler({ enabled: true, chance: 100 })), { enabled: true, chance: 100 });
  assert.equal(SHARED.normaliseInputScrambler({ enabled: true, chance: 10, preset: "light" }), null);
  assert.equal(SHARED.normaliseInputScrambler({ enabled: true }), null);
  assert.equal(SHARED.normaliseInputScrambler({ enabled: true, chance: 10.5 }), null);
  assert.equal(SHARED.normaliseInputScrambler({ enabled: true, chance: 101 }), null);
  assert.equal(SHARED.normaliseInputScrambler({ enabled: true, chance: -1 }), null);
  assert.equal(SHARED.normaliseInputScrambler({ enabled: true, chance: "10" }), null);
  assert.equal(SHARED.normaliseInputScrambler({ enabled: 1, chance: 10 }), null);
  assert.equal(SHARED.normaliseInputScrambler([]), null);

  assert.equal(SHARED.chanceExplanation(0), "0% chance: Eligible letters are not changed.");
  assert.equal(SHARED.chanceExplanation(10), "10% chance: Approximately one out of every ten eligible letters is replaced with a random letter.");
  assert.equal(SHARED.chanceExplanation(50), "50% chance: Approximately half of eligible letters are replaced with a random letter.");
  assert.equal(SHARED.chanceExplanation(100), "100% chance: Every eligible letter is replaced with a random letter.");
  assert.equal(SHARED.chanceExplanation(30), "30% chance: About 30 out of every 100 eligible letters are replaced with a random letter.");
});

test("probability behaviour: 0%, 10%, 50% and 100% substitution rates", () => {
  const { SHARED } = loadShared();
  const source = "abcdefghij".repeat(200);
  assert.equal(SHARED.scrambleInputText(source, 0, seededRandom(1)), source, "0% leaves letters unchanged");

  const countChanged = (chance, seed) => {
    const rng = seededRandom(seed);
    const result = SHARED.scrambleInputText(source, chance, rng);
    let changed = 0;
    for (let i = 0; i < source.length; i += 1) {
      if (result[i] !== source[i]) changed += 1;
    }
    return changed / source.length;
  };
  const ten = countChanged(10, 1234);
  assert.ok(ten > 0.075 && ten < 0.125, "10% produces about 10% substitutions, got " + ten);
  const fifty = countChanged(50, 9876);
  assert.ok(fifty > 0.46 && fifty < 0.54, "50% produces about 50% substitutions, got " + fifty);
  const hundred = SHARED.scrambleInputText("AbCdEf GhIj! 123", 100, seededRandom(55));
  assertScrambledVersionOf("AbCdEf GhIj! 123", hundred);

  const letters = new Set();
  const rng = seededRandom(7);
  for (let i = 0; i < 200; i += 1) {
    const picked = SHARED.randomReplacementLetter("a", rng);
    assert.match(picked, /^[a-z]$/);
    assert.notEqual(picked, "a");
    letters.add(picked);
  }
  assert.ok(letters.size > 12, "replacement letters vary");
  assert.match(SHARED.randomReplacementLetter("Z", rng), /^[A-Z]$/);
  assert.notEqual(SHARED.randomReplacementLetter("Z", rng), "Z");
});

test("typed-change detection scrambles insertions only and keeps other edits intact", () => {
  const { SHARED } = loadShared();
  const always = () => 0; // lowest random value: always selected at 100%, first candidate otherwise
  const append = SHARED.scrambleTypedChange("hello ", "hello w", 100, seededRandom(11));
  assert.equal(append.changed, true);
  assert.equal(append.prefix, 6);
  assert.equal(append.inserted, "w");
  assert.equal(append.suffix, 0);
  assert.equal(append.scrambled.length, 1);
  assert.notEqual(append.scrambled, "w");
  assert.equal(append.value, "hello " + append.scrambled);

  const deleted = SHARED.scrambleTypedChange("hello w", "hello ", 100, always);
  assert.equal(deleted.changed, false);
  assert.equal(deleted.inserted, "");
  assert.equal(deleted.value, "hello ");

  const unchanged = SHARED.scrambleTypedChange("same", "same", 100, always);
  assert.equal(unchanged.changed, false);

  const replaced = SHARED.scrambleTypedChange("abc", "aXc", 100, seededRandom(3));
  assert.equal(replaced.changed, true);
  assert.equal(replaced.prefix, 1);
  assert.equal(replaced.suffix, 1);
  assert.equal(replaced.inserted, "X");
  assert.match(replaced.value, /^a[A-Za-z]c$/);
  assert.notEqual(replaced.value[1], "X");

  const pasted = SHARED.scrambleTypedChange("", "hi!", 100, seededRandom(9));
  assert.equal(pasted.changed, true);
  assert.equal(pasted.inserted, "hi!");
  assertScrambledVersionOf("hi!", pasted.value);

  const zero = SHARED.scrambleTypedChange("hello ", "hello w", 0, always);
  assert.equal(zero.changed, false);
  assert.equal(zero.value, "hello w");

  const punctuation = SHARED.scrambleTypedChange("", "123 !?", 100, always);
  assert.equal(punctuation.changed, false);
  assert.equal(punctuation.value, "123 !?");
});

test("eligible input rules accept only the game chat input", () => {
  const { SHARED } = loadShared();
  const { document } = createEnv();
  const input = makeChatInput(document);
  assert.equal(SHARED.isEligibleChatInput(input), true);
  assert.equal(SHARED.isEligibleChatInput(makeChatInput(document, { id: "InputSearch" })), false);
  assert.equal(SHARED.isEligibleChatInput(null), false);
  assert.equal(SHARED.isEligibleChatInput({ id: "InputChat", tagName: "DIV" }), false);
  assert.equal(SHARED.isEligibleChatInput(makeChatInput(document, { type: "password" })), false);
  const disabled = makeChatInput(document);
  disabled.disabled = true;
  assert.equal(SHARED.isEligibleChatInput(disabled), false);
  const readOnly = makeChatInput(document);
  readOnly.readOnly = true;
  assert.equal(SHARED.isEligibleChatInput(readOnly), false);
  const marked = makeChatInput(document);
  marked.setAttribute("data-pc-no-input-scrambler", "");
  assert.equal(SHARED.isEligibleChatInput(marked), false);
  const panel = new FakeElement("div", document);
  panel.id = "pc-puppeteer";
  const insidePanel = makeChatInput(document);
  panel.appendChild(insidePanel);
  assert.equal(SHARED.isEligibleChatInput(insidePanel), false);
  const feature = new FakeElement("section", document);
  feature.className = "pc-feature ve-feature";
  const insideFeature = makeChatInput(document);
  feature.appendChild(insideFeature);
  assert.equal(SHARED.isEligibleChatInput(insideFeature), false);
  assert.equal(SHARED.isComposingEvent({ isComposing: true }), true);
  assert.equal(SHARED.isComposingEvent({ keyCode: 229 }), true);
  assert.equal(SHARED.isComposingEvent({ isComposing: false }), false);
});

// ---- Executor -------------------------------------------------------------

test("executor registers validated commands and applies 100% scrambling to typed chat input", () => {
  const env = loadExecutor();
  assert.equal(env.modules.length, 1);
  assert.equal(env.modules[0].id, "input-scrambler");
  const cleanup = env.modules[0].register(env.puppet);
  for (const action of ["set", "clear", "get"]) {
    const name = "input-scrambler." + action;
    assert.ok(env.commands.has(name), name + " registered");
    assert.equal(env.commands.get(name).metadata.controlId, "input-scrambler");
    assert.equal(env.commands.get(name).metadata.action, action);
  }
  assert.deepEqual(plain(env.commands.get("input-scrambler.get").handler()), { enabled: false, chance: 10 });
  assert.throws(() => env.commands.get("input-scrambler.set").handler({ enabled: true, chance: 101 }), /settings are invalid/);
  assert.throws(() => env.commands.get("input-scrambler.set").handler({ enabled: true, chance: 10, mappings: [] }), /settings are invalid/);
  assert.throws(() => env.commands.get("input-scrambler.set").handler(null), /settings are invalid/);

  const applied = env.commands.get("input-scrambler.set").handler({ enabled: true, chance: 100 });
  assert.deepEqual(plain(applied), { enabled: true, chance: 100 });

  const input = makeChatInput(env.document);
  env.document.dispatch("focusin", { type: "focusin", target: input });
  const typed = "Hello there! 123 xyz";
  typeCharacters(env, input, typed);
  assertScrambledVersionOf(typed, input.value);
  assert.equal(input.selectionStart, input.value.length, "caret follows the scrambled text");
  cleanup();
});

test("executor announces substituted text with a marked bubbling input event and does not loop", () => {
  const env = loadExecutor();
  const cleanup = env.modules[0].register(env.puppet);
  env.commands.get("input-scrambler.set").handler({ enabled: true, chance: 100 });
  const input = makeChatInput(env.document);
  env.document.dispatch("focusin", { type: "focusin", target: input });

  const seen = [];
  input.addEventListener("input", event => {
    seen.push({
      type: event.type,
      value: input.value,
      marked: event.__pcInputScramblerSynthetic === true,
      bubbles: event.bubbles === true
    });
  });

  typeCharacters(env, input, "Ab");
  assert.equal(seen.length, 2, "each substituted letter dispatches one game-side input event");
  assert.equal(seen.every(item => item.type === "input"), true);
  assert.equal(seen.every(item => item.marked === true), true, "synthetic event carries the executor marker");
  assert.equal(seen.every(item => item.bubbles === true), true, "synthetic input event bubbles");
  assert.equal(seen[1].value, input.value, "game listeners see the substituted value");
  assert.equal(input.value.length, 2, "no extra characters appear from the synthetic event");
  assertScrambledVersionOf("Ab", input.value);
  assert.equal((env.document.listeners.input || []).length, 1, "synthetic event never duplicates listeners");

  // A listener that reacts to the event without changing the value does not
  // trigger a second scramble pass or a mutation loop.
  const stable = input.value;
  input.dispatchEvent({ type: "input", bubbles: true, target: input, __pcInputScramblerSynthetic: true });
  assert.equal(input.value, stable);
  cleanup();
});

test("executor leaves 0% unchanged and restores normal typing immediately when disabled", () => {
  const env = loadExecutor();
  const cleanup = env.modules[0].register(env.puppet);
  const input = makeChatInput(env.document);
  env.document.dispatch("focusin", { type: "focusin", target: input });
  env.commands.get("input-scrambler.set").handler({ enabled: true, chance: 0 });
  typeCharacters(env, input, "Hello");
  assert.equal(input.value, "Hello", "0% leaves every character unchanged");

  env.commands.get("input-scrambler.set").handler({ enabled: true, chance: 100 });
  typeCharacters(env, input, "ab");
  assert.equal(input.value.slice(0, 5), "Hello", "text typed at 0% stays unchanged");
  assertScrambledVersionOf("ab", input.value.slice(5));

  env.commands.get("input-scrambler.set").handler({ enabled: false, chance: 100 });
  for (const type of ["input", "focusin", "compositionstart", "compositionend"]) {
    assert.equal((env.document.listeners[type] || []).length, 0, type + " listener removed when disabled");
  }
  const frozen = input.value;
  typeCharacters(env, input, "cd");
  assert.equal(input.value, frozen + "cd", "disabled typing is unchanged immediately");

  env.commands.get("input-scrambler.set").handler({ enabled: true, chance: 100 });
  env.document.dispatch("focusin", { type: "focusin", target: input });
  typeCharacters(env, input, "e");
  assert.equal(input.value.length, frozen.length + 3);
  assert.notEqual(input.value[input.value.length - 1], "e", "re-enabled typing scrambles again");
  cleanup();
  assert.equal(env.commands.size, 0, "cleanup unregisters commands");
});

test("executor skips unrelated inputs, PC inputs, password fields and IME composition", () => {
  const env = loadExecutor();
  const cleanup = env.modules[0].register(env.puppet);
  env.commands.get("input-scrambler.set").handler({ enabled: true, chance: 100 });

  const other = makeChatInput(env.document, { id: "InputSearch" });
  env.document.dispatch("focusin", { type: "focusin", target: other });
  typeCharacters(env, other, "search");
  assert.equal(other.value, "search", "unrelated inputs are untouched");

  const password = makeChatInput(env.document, { type: "password" });
  env.document.dispatch("focusin", { type: "focusin", target: password });
  typeCharacters(env, password, "secret");
  assert.equal(password.value, "secret", "password fields are untouched");

  const panel = new FakeElement("div", env.document);
  panel.id = "pc-puppeteer";
  const panelInput = makeChatInput(env.document);
  panel.appendChild(panelInput);
  env.document.dispatch("focusin", { type: "focusin", target: panelInput });
  typeCharacters(env, panelInput, "settings");
  assert.equal(panelInput.value, "settings", "Puppet Client inputs are untouched");

  const input = makeChatInput(env.document);
  env.document.dispatch("focusin", { type: "focusin", target: input });
  typeCharacters(env, input, "ok ");
  const before = input.value;
  env.document.dispatch("compositionstart", { type: "compositionstart", target: input });
  input.value = before + "ni";
  const composingEvent = dispatchInput(env, input, { isComposing: true });
  assert.equal(composingEvent.defaultPrevented, false, "input events are never cancelled");
  env.document.dispatch("compositionend", { type: "compositionend", target: input });
  assert.equal(input.value, before + "ni", "IME composition is not scrambled");
  typeCharacters(env, input, "z");
  assert.notEqual(input.value[input.value.length - 1], "z", "typing after composition scrambles");
  assert.equal(input.value.length, before.length + 3);
  cleanup();
});

test("executor handles paste, selection insertion, non-letters and no duplicate listeners", () => {
  const env = loadExecutor();
  const cleanup = env.modules[0].register(env.puppet);
  env.commands.get("input-scrambler.set").handler({ enabled: true, chance: 100 });
  const input = makeChatInput(env.document, { value: "ab" });
  env.document.dispatch("focusin", { type: "focusin", target: input });

  // Paste appends several characters in one input event.
  input.value = "abhello";
  input.selectionStart = input.value.length;
  input.selectionEnd = input.value.length;
  dispatchInput(env, input, { inputType: "insertFromPaste" });
  assert.equal(input.value.slice(0, 2), "ab", "existing text is not re-scrambled");
  assertScrambledVersionOf("hello", input.value.slice(2));

  // Insert one letter in the middle of existing text.
  const middle = makeChatInput(env.document, { value: "ac" });
  env.document.dispatch("focusin", { type: "focusin", target: middle });
  middle.value = "abc";
  middle.selectionStart = 2;
  middle.selectionEnd = 2;
  dispatchInput(env, middle);
  assert.equal(middle.value.length, 3);
  assert.equal(middle.value[0], "a");
  assert.equal(middle.value[2], "c");
  assert.notEqual(middle.value[1], "b");
  assert.equal(middle.selectionStart, 2, "caret stays after the inserted character");

  // Non-letter insertions are unchanged and undo events are skipped.
  const plainInput = makeChatInput(env.document);
  env.document.dispatch("focusin", { type: "focusin", target: plainInput });
  typeCharacters(env, plainInput, "!");
  assert.equal(plainInput.value, "!");
  plainInput.value = "re";
  dispatchInput(env, plainInput, { inputType: "historyRedo" });
  assert.equal(plainInput.value, "re", "history redo is not scrambled");

  // Repeated set commands and reconnect-style reinstall do not duplicate listeners.
  const countListeners = () => ["input", "focusin", "compositionstart", "compositionend"]
    .map(type => (env.document.listeners[type] || []).length);
  assert.deepEqual(countListeners(), [1, 1, 1, 1]);
  env.commands.get("input-scrambler.set").handler({ enabled: true, chance: 50 });
  env.commands.get("input-scrambler.set").handler({ enabled: true, chance: 25 });
  assert.deepEqual(countListeners(), [1, 1, 1, 1], "configuration updates never add listeners");

  cleanup();
  assert.deepEqual(countListeners(), [0, 0, 0, 0]);
  const cleanupAgain = env.modules[0].register(env.puppet);
  env.commands.get("input-scrambler.set").handler({ enabled: true, chance: 100 });
  assert.deepEqual(countListeners(), [1, 1, 1, 1], "reinstall attaches one listener set");
  cleanupAgain();
  assert.deepEqual(countListeners(), [0, 0, 0, 0]);
});

// ---- Control workspace ----------------------------------------------------

function createControlHarness(participant = { id: "2", label: "Puppet", bonded: true }, initialSettings = {}) {
  const loaded = loadControl();
  const definition = loaded.registrations.find(item => item.id === "input-scrambler");
  assert.ok(definition, "control registered");
  const workspace = new FakeElement("div", loaded.document);
  const settings = new Map();
  const sent = [];
  const responses = [];
  const selections = [];
  const statuses = [];
  let selected = participant;
  const context = {
    getSelectedParticipant: () => selected,
    sendCommand(command, payload, id) {
      sent.push({ command, payload: plain(payload), id });
      return "req-" + sent.length;
    },
    onResponse(fn) { responses.push(fn); return () => {}; },
    onSelectionChange(fn) { selections.push(fn); return () => {}; },
    onParticipantStatus(fn) { statuses.push(fn); return () => {}; },
    getSetting(key, fallback, id) {
      const slot = String(id) + ":" + key;
      return settings.has(slot) ? plain(settings.get(slot)) : fallback;
    },
    setSetting(key, value, id) {
      settings.set(String(id) + ":" + key, plain(value));
    },
    getControlStatus() { return null; },
    getControlState() { return null; }
  };
  for (const [slot, value] of Object.entries(initialSettings)) {
    settings.set(slot, plain(value));
  }
  const cleanup = definition.mount(context, workspace);
  const rootNode = workspace.children[0];
  const checkbox = (() => {
    let found = null;
    walk(rootNode, node => { if (!found && node.tagName === "INPUT" && node.type === "checkbox") found = node; });
    return found;
  })();
  const range = (() => {
    let found = null;
    walk(rootNode, node => { if (!found && node.tagName === "INPUT" && node.type === "range") found = node; });
    return found;
  })();
  return { ...loaded, definition, context, workspace, rootNode, checkbox, range, settings, sent, responses, selections, statuses, cleanup, setSelected: next => { selected = next; } };
}

test("control exposes exact catalogue metadata and one toggle, one slider, explanation and preview", () => {
  const harness = createControlHarness();
  const { definition, rootNode } = harness;
  assert.equal(definition.title, "Input Scrambler");
  assert.equal(definition.description, "Randomly replace typed chat letters based on a chance percentage.");
  assert.deepEqual(plain(definition.keywords), ["input", "scrambler", "scramble", "typing", "keyboard", "chance", "probability", "random", "letters", "chat", "controls"]);
  assert.equal(typeof definition.mount, "function");

  const checkboxes = [];
  const ranges = [];
  let allText = "";
  walk(rootNode, node => {
    if (node.tagName === "INPUT" && node.type === "checkbox") checkboxes.push(node);
    if (node.tagName === "INPUT" && node.type === "range") ranges.push(node);
    if (node.tagName !== "STYLE" && node.tagName !== "SCRIPT" && typeof node.textContent === "string") {
      allText += " " + node.textContent;
    }
  });
  assert.equal(checkboxes.length, 1, "exactly one ON/OFF toggle");
  assert.equal(ranges.length, 1, "exactly one percentage slider");
  assert.equal(harness.checkbox.checked, false);
  assert.equal(harness.range.value, "10");
  assert.match(allText, /10% chance: Approximately one out of every ten eligible letters/);
  assert.match(allText, /Try again/);
  assert.equal(/mapping|remap|original key|replacement key/i.test(allText), false, "no manual mapping interface remains");

  const readout = findByClass(rootNode, "ve-is-readout-value")[0];
  assert.equal(readout.textContent, "10%");
  const preview = findByClass(rootNode, "ve-is-scrambled")[0];
  assert.ok(preview && typeof preview.textContent === "string" && preview.textContent.length > 0);
  harness.cleanup();
});

test("control toggle, slider, preview, response and reset persist and send only configuration", () => {
  const harness = createControlHarness();
  const { checkbox, range, sent, responses, settings } = harness;
  const SAMPLE = "Hello there, this is a small secret message.";

  checkbox.checked = true;
  checkbox.dispatch("change");
  assert.deepEqual(sent[0], { command: "input-scrambler.set", payload: { enabled: true, chance: 10 }, id: "2" });
  assert.deepEqual(plain(settings.get("2:state")), { enabled: true, chance: 10 });

  range.value = "100";
  range.dispatch("input");
  range.dispatch("change");
  const last = sent[sent.length - 1];
  assert.deepEqual(last, { command: "input-scrambler.set", payload: { enabled: true, chance: 100 }, id: "2" });
  assert.equal(findByClass(harness.rootNode, "ve-is-readout-value")[0].textContent, "100%");
  const explanation = findByClass(harness.rootNode, "ve-is-explanation")[0];
  assert.match(explanation.textContent, /Every eligible letter is replaced/);
  const scrambled = findByClass(harness.rootNode, "ve-is-scrambled")[0].textContent;
  assertScrambledVersionOf(SAMPLE, scrambled);

  range.value = "0";
  range.dispatch("input");
  range.dispatch("change");
  assert.deepEqual(sent[sent.length - 1].payload, { enabled: true, chance: 0 });
  assert.equal(findByClass(harness.rootNode, "ve-is-scrambled")[0].textContent, SAMPLE, "0% preview is unchanged");
  assert.match(explanation.textContent, /not changed/);

  const countBefore = sent.length;
  range.value = "50";
  range.dispatch("input");
  assert.equal(sent.length, countBefore, "dragging the slider does not send on every input step");
  range.dispatch("change");
  assert.equal(sent.length, countBefore + 1, "releasing the slider sends one configuration update");

  responses[0]({
    from: "2", command: "input-scrambler.set", requestId: "req-" + sent.length,
    status: "ok", result: { enabled: true, chance: 50 }
  });
  const status = findByClass(harness.rootNode, "ve-status")[0];
  assert.match(status.textContent, /Puppet confirmed: Input Scrambler is active/);

  let resetButton = null;
  walk(harness.rootNode, node => {
    if (!resetButton && node.tagName === "BUTTON" && node.textContent === "Reset to defaults") resetButton = node;
  });
  assert.ok(resetButton, "reset button exists");
  resetButton.dispatch("click");
  assert.deepEqual(sent[sent.length - 1].payload, { enabled: false, chance: 10 });
  assert.equal(checkbox.checked, false);
  assert.equal(range.value, "10");
  assert.deepEqual(plain(settings.get("2:state")), { enabled: false, chance: 10 });

  let tryAgain = null;
  walk(harness.rootNode, node => {
    if (!tryAgain && node.tagName === "BUTTON" && node.textContent === "Try again") tryAgain = node;
  });
  assert.ok(tryAgain, "preview re-roll button exists");
  const countBeforePreview = sent.length;
  tryAgain.dispatch("click");
  assert.equal(sent.length, countBeforePreview, "preview never sends commands");

  const savedOnClose = plain(settings.get("2:state"));
  harness.cleanup();
  assert.deepEqual(plain(settings.get("2:state")), savedOnClose, "closing saves the local draft");
  assert.equal(harness.workspace.children.length, 0, "workspace is cleaned up");
});

test("control loads saved state and disables editing when the Puppet tether is not verified", () => {
  const restored = createControlHarness(
    { id: "2", label: "Saved Puppet", bonded: true },
    { "2:state": { enabled: true, chance: 65 } }
  );
  assert.equal(restored.checkbox.checked, true, "saved enabled state is restored");
  assert.equal(restored.range.value, "65", "saved chance is restored");
  assert.equal(findByClass(restored.rootNode, "ve-is-readout-value")[0].textContent, "65%");
  assert.match(findByClass(restored.rootNode, "ve-is-explanation")[0].textContent, /65% chance: About 65 out of every 100/);
  restored.cleanup();

  const unbonded = createControlHarness({ id: "6", label: "Offline Puppet", bonded: false });
  assert.equal(unbonded.checkbox.disabled, true, "toggle disabled without a verified tether");
  assert.equal(unbonded.range.disabled, true, "slider disabled without a verified tether");
  const info = findByClass(unbonded.rootNode, "ve-info")[0];
  assert.match(info.textContent, /Selected Puppet: Offline Puppet/);
  unbonded.cleanup();
});

test("control tolerates missing participants and optional context callbacks", () => {
  const loaded = loadControl();
  const definition = loaded.registrations[0];
  const workspace = new FakeElement("div", loaded.document);
  const cleanup = definition.mount({
    getSelectedParticipant: () => null,
    sendCommand: () => "x",
    getSetting: () => null,
    setSetting: () => {}
  }, workspace);
  assert.equal(workspace.children.length, 1);
  cleanup();
  assert.equal(workspace.children.length, 0);
});
