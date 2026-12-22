"use strict";

// Focused coverage for the standalone Chat Scrambler: shared schema and
// scrambling styles, real chat-DOM helpers, the local Puppet executor and the
// control workspace preview/persistence flow.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const root = path.resolve(__dirname, "..");
const read = relative => fs.readFileSync(path.join(root, relative), "utf8");

const sharedSource = read("Features/Chat-Scrambler-Shared.js");
const executorSource = read("Features/Executors/Chat-Scrambler.js");
const controlSource = read("Features/Controls/Chat-Scrambler.js");
const uiSource = read("Features/Visual-Effects-UI.js");

const plain = value => value === undefined ? undefined : JSON.parse(JSON.stringify(value));
const silentConsole = { info() {}, warn() {}, error() {}, log() {} };

class FakeText {
  constructor(value, document) {
    this.nodeType = 3;
    this.nodeValue = String(value == null ? "" : value);
    this.ownerDocument = document || null;
    this.parentNode = null;
  }
  get textContent() { return this.nodeValue; }
  set textContent(value) { this.nodeValue = String(value == null ? "" : value); }
}

class FakeElement {
  constructor(tag, document) {
    this.nodeType = 1;
    this.tagName = String(tag || "").toUpperCase();
    this.ownerDocument = document || null;
    this.childNodes = [];
    this.parentNode = null;
    this.attributes = {};
    this.dataset = {};
    this.style = {};
    this.className = "";
    this.listeners = {};
    this.id = "";
    this.hidden = false;
    this.disabled = false;
    this.checked = false;
    this.type = "";
    this.value = "";
    this.title = "";
    this.name = "";
    this.maxLength = 0;
    this.open = false;
  }
  get classList() {
    const self = this;
    const names = () => String(self.className || "").split(/\s+/).filter(Boolean);
    return {
      contains: name => names().includes(String(name)),
      add(...items) {
        const set = new Set(names());
        for (const item of items) set.add(String(item));
        self.className = [...set].join(" ");
      },
      remove(...items) {
        const set = new Set(names());
        for (const item of items) set.delete(String(item));
        self.className = [...set].join(" ");
      },
      get length() { return names().length; },
      item(index) { return names()[index] || null; }
    };
  }
  get children() { return this.childNodes.filter(node => node.nodeType === 1); }
  get textContent() { return this.childNodes.map(node => node.textContent).join(""); }
  set textContent(value) {
    for (const child of this.childNodes) child.parentNode = null;
    this.childNodes = [];
    const text = value == null ? "" : String(value);
    if (text !== "") this.appendChild(new FakeText(text, this.ownerDocument));
  }
  setAttribute(name, value) {
    const key = String(name);
    const text = String(value);
    this.attributes[key] = text;
    if (key === "class") this.className = text;
    if (key === "id") this.id = text;
  }
  getAttribute(name) {
    const key = String(name);
    if (key === "class") return this.className || null;
    if (key === "id") return this.id || null;
    return Object.prototype.hasOwnProperty.call(this.attributes, key) ? this.attributes[key] : null;
  }
  hasAttribute(name) { return this.getAttribute(name) !== null; }
  appendChild(node) {
    if (!node) return node;
    if (node.parentNode && typeof node.parentNode.removeChild === "function") {
      node.parentNode.removeChild(node);
    }
    node.parentNode = this;
    this.childNodes.push(node);
    return node;
  }
  append(...nodes) {
    for (const node of nodes) {
      if (node === null || node === undefined || node === false) continue;
      this.appendChild(typeof node === "string" ? new FakeText(node, this.ownerDocument) : node);
    }
  }
  replaceChildren(...nodes) {
    for (const child of this.childNodes) child.parentNode = null;
    this.childNodes = [];
    this.append(...nodes);
  }
  removeChild(node) {
    const index = this.childNodes.indexOf(node);
    if (index >= 0) this.childNodes.splice(index, 1);
    if (node) node.parentNode = null;
    return node;
  }
  remove() {
    if (this.parentNode && typeof this.parentNode.removeChild === "function") {
      this.parentNode.removeChild(this);
    }
  }
  contains(node) {
    let current = node;
    while (current) {
      if (current === this) return true;
      current = current.parentNode || null;
    }
    return false;
  }
  addEventListener(type, handler) {
    if (typeof handler !== "function") return;
    (this.listeners[type] || (this.listeners[type] = [])).push(handler);
  }
  removeEventListener(type, handler) {
    if (!this.listeners[type]) return;
    this.listeners[type] = this.listeners[type].filter(item => item !== handler);
  }
  dispatch(type, values) {
    const event = {
      type,
      target: this,
      currentTarget: this,
      defaultPrevented: false,
      preventDefault() { this.defaultPrevented = true; },
      stopPropagation() {},
      stopImmediatePropagation() {},
      ...(values || {})
    };
    for (const handler of [...(this.listeners[type] || [])]) handler.call(this, event);
    return event;
  }
  click() { return this.dispatch("click"); }
  matches(selector) {
    const sel = String(selector || "").trim();
    if (!sel) return false;
    if (sel.startsWith("#")) return String(this.id) === sel.slice(1);
    if (sel.startsWith(".")) return this.classList.contains(sel.slice(1));
    return this.tagName === sel.toUpperCase();
  }
  querySelectorAll(selector) {
    const result = [];
    const visit = node => {
      for (const child of node.childNodes) {
        if (child.nodeType !== 1) continue;
        if (child.matches(selector)) result.push(child);
        visit(child);
      }
    };
    visit(this);
    return result;
  }
  querySelector(selector) { return this.querySelectorAll(selector)[0] || null; }
}

class FakeDocument {
  constructor() {
    this.listeners = {};
    this.documentElement = new FakeElement("html", this);
    this.head = new FakeElement("head", this);
    this.body = new FakeElement("body", this);
    this.documentElement.appendChild(this.head);
    this.documentElement.appendChild(this.body);
    this.activeElement = null;
    this.visibilityState = "visible";
  }
  createElement(tag) { return new FakeElement(tag, this); }
  createTextNode(text) { return new FakeText(text, this); }
  getElementById(id) { return this.documentElement.querySelector("#" + id); }
  querySelector(selector) { return this.documentElement.querySelector(selector); }
  querySelectorAll(selector) { return this.documentElement.querySelectorAll(selector); }
  addEventListener(type, handler) {
    if (typeof handler !== "function") return;
    (this.listeners[type] || (this.listeners[type] = [])).push(handler);
  }
  removeEventListener(type, handler) {
    if (!this.listeners[type]) return;
    this.listeners[type] = this.listeners[type].filter(item => item !== handler);
  }
}

function loadScript(context, relative, transform) {
  const source = transform ? transform(read(relative)) : read(relative);
  vm.runInContext(source, context, { filename: relative });
}

function seededRng(seed) {
  let state = (seed >>> 0) || 1;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

function loadShared(document) {
  const window = { console: silentConsole, document };
  const context = vm.createContext({ window, console: silentConsole, document });
  loadScript(context, "Features/Chat-Scrambler-Shared.js");
  return window.PuppetClientChatScramblerShared;
}

function makeRow(doc, options) {
  const opts = options || {};
  const type = opts.type || "Chat";
  const legacy = opts.legacy === true;
  const name = opts.name || "Alice";
  let text = opts.text === undefined ? "Hello there!" : opts.text;
  const row = doc.createElement("div");
  row.className = "ChatMessage ChatMessage" + type +
    (opts.extraClass ? " " + opts.extraClass : "");
  row.setAttribute("data-time", "12:00");
  row.setAttribute("data-sender", "123");
  if (!legacy) {
    const meta = doc.createElement("div");
    meta.className = "chat-room-metadata";
    const time = doc.createElement("time");
    time.className = "chat-room-time";
    time.textContent = "12:00";
    const sender = doc.createElement("span");
    sender.className = "chat-room-sender";
    sender.textContent = "123";
    meta.append(time, sender);
    row.append(meta);
  }
  if (type === "Chat") {
    const nameButton = doc.createElement("button");
    nameButton.className = "blank-button button HideOnPopup ChatMessageName";
    nameButton.textContent = name;
    row.append(nameButton);
    row.append(doc.createTextNode(": "));
  }
  if (type === "Whisper") {
    row.append(doc.createTextNode("WhisperTo "));
    const nameButton = doc.createElement("button");
    nameButton.className = "blank-button button HideOnPopup ChatMessageName";
    nameButton.textContent = name;
    row.append(nameButton);
    row.append(doc.createTextNode(": "));
  }
  if (type === "Emote") text = "*" + text + "*";
  if (type === "Action") text = "(" + text + ")";
  if (legacy) {
    row.append(doc.createTextNode(text));
    return row;
  }
  const span = doc.createElement("span");
  span.className = "chat-room-message-content";
  span.setAttribute("msgid", opts.msgid || "m1");
  span.textContent = text;
  row.append(span);
  return row;
}

function createExecutorEnv(options) {
  const opts = options || {};
  const doc = new FakeDocument();
  let log = null;
  if (opts.withLog !== false) {
    log = doc.createElement("div");
    log.id = "TextAreaChatLog";
    log.className = "scroll-box";
    doc.body.appendChild(log);
  }
  const input = doc.createElement("textarea");
  input.id = "InputChat";
  input.value = opts.inputValue || "hello";
  doc.body.appendChild(input);
  const observers = [];
  class FakeMutationObserver {
    constructor(callback) {
      this.callback = callback;
      this.target = null;
      this.options = null;
      this.disconnected = false;
      observers.push(this);
    }
    observe(target, options) {
      this.target = target;
      this.options = options || {};
      this.disconnected = false;
    }
    disconnect() { this.disconnected = true; }
  }
  const window = {
    console: silentConsole,
    document: doc,
    MutationObserver: FakeMutationObserver
  };
  let capturedModule = null;
  window.PuppetClientPuppetFeatures = {
    registerModule(definition) { capturedModule = definition; }
  };
  const context = vm.createContext({
    window, console: silentConsole, document: doc, MutationObserver: FakeMutationObserver
  });
  loadScript(context, "Features/Chat-Scrambler-Shared.js");
  loadScript(context, "Features/Executors/Chat-Scrambler.js");
  const SHARED = window.PuppetClientChatScramblerShared;
  assert.ok(capturedModule, "executor registers its Puppet feature module");
  const commands = new Map();
  const puppet = {
    registerCommand(name, handler, metadata) {
      commands.set(name, { handler, metadata });
      return () => { commands.delete(name); };
    }
  };
  const cleanup = capturedModule.register(puppet);
  const set = payload => commands.get("chat-scrambler.set").handler(payload);
  const clear = () => commands.get("chat-scrambler.clear").handler();
  const get = () => commands.get("chat-scrambler.get").handler();
  const logObserver = target => {
    const wanted = target === undefined ? log : target;
    return observers.find(observer => observer.target === wanted &&
      observer.options && observer.options.characterData === true && !observer.disconnected) || null;
  };
  const bodyObserver = () => observers.find(observer => observer.target === doc.body &&
    observer.options && observer.options.childList === true && !observer.options.subtree && !observer.disconnected) || null;
  return {
    doc, log, input, observers, commands, window, SHARED, cleanup, set, clear, get,
    logObserver, bodyObserver, FakeMutationObserver, module: capturedModule
  };
}

const strongConfig = {
  enabled: true,
  style: "symbols",
  intensity: 100,
  preset: "custom",
  customSymbols: "!@#$%&?*"
};

function whitespaceMask(value) {
  return Array.from(value).map(ch => /\s/.test(ch) ? "1" : "0").join("");
}

test("shared defaults, lenient sanitising, strict validation and presets", () => {
  const doc = new FakeDocument();
  const S = loadShared(doc);
  assert.equal(S.CONTROL_ID, "chat-scrambler");
  assert.equal(S.CHAT_LOG_ID, "TextAreaChatLog");
  assert.deepEqual(plain(S.STYLES), ["character", "partial", "words", "symbols", "progressive", "custom"]);
  assert.deepEqual(plain(S.PRESETS), ["subtle", "light", "unreadable", "glitched", "chaos", "custom"]);
  assert.deepEqual(plain(S.chatScramblerDefaults()), {
    enabled: false, style: "character", intensity: 35, preset: "custom", customSymbols: "!@#$%&?*"
  });

  assert.deepEqual(plain(S.sanitiseChatScrambler({
    enabled: 1, style: "nope", intensity: 999, customSymbols: " a b ", preset: "chaos"
  })), {
    enabled: false, style: "character", intensity: 100, preset: "chaos", customSymbols: "ab"
  });
  assert.equal(S.sanitiseChatScrambler({ style: "symbols", intensity: 85 }).preset, "unreadable");
  assert.equal(S.sanitiseChatScrambler({ style: "partial", intensity: 40 }).preset, "light");
  assert.equal(S.sanitiseChatScrambler({ style: "progressive", intensity: 65 }).preset, "glitched");
  assert.equal(S.sanitiseChatScrambler({ style: "character", intensity: 20 }).preset, "subtle");
  assert.equal(S.sanitiseChatScrambler({ style: "partial", intensity: 20 }).preset, "custom");
  const fallback = S.sanitiseChatScrambler({ style: "custom", intensity: 50, preset: "custom", customSymbols: "   " });
  assert.equal(fallback.preset, "custom");
  assert.equal(fallback.customSymbols, S.DEFAULT_CUSTOM_SYMBOLS);
  assert.equal(S.sanitiseChatScrambler({ customSymbols: 42 }).customSymbols, S.DEFAULT_CUSTOM_SYMBOLS);
  assert.equal(S.sanitiseChatScrambler({ customSymbols: "x".repeat(80) }).customSymbols.length, 32);
  // Explicit custom stays custom; named presets only survive when they match.
  assert.equal(S.sanitiseChatScrambler({ style: "character", intensity: 20, preset: "custom" }).preset, "custom");
  assert.equal(S.sanitiseChatScrambler({ style: "character", intensity: 20, preset: "chaos" }).preset, "subtle");

  const valid = { enabled: true, style: "partial", intensity: 40, preset: "light", customSymbols: "!?*" };
  assert.deepEqual(plain(S.normaliseChatScrambler(valid)), valid);
  assert.deepEqual(plain(S.normaliseChatScrambler({ ...valid, enabled: false })), { ...valid, enabled: false });
  const invalidCases = [
    null,
    [],
    { ...valid, enabled: "yes" },
    { ...valid, style: "unknown" },
    { ...valid, intensity: 40.5 },
    { ...valid, intensity: -1 },
    { ...valid, intensity: 101 },
    { ...valid, intensity: "40" },
    { ...valid, preset: "unknown" },
    { ...valid, customSymbols: "" },
    { ...valid, customSymbols: "a b" },
    { ...valid, customSymbols: "x".repeat(33) },
    { ...valid, extra: true },
    (() => { const copy = { ...valid }; delete copy.preset; return copy; })()
  ];
  for (const value of invalidCases) {
    assert.equal(S.normaliseChatScrambler(value), null, "invalid payload rejected: " + JSON.stringify(value));
  }
  assert.equal(S.matchNamedPreset("symbols", 85), "unreadable");
  assert.equal(S.matchNamedPreset("symbols", 84), "custom");

  const subtle = S.applyPreset(S.chatScramblerDefaults(), "subtle");
  assert.deepEqual(plain(subtle), {
    enabled: false, style: "character", intensity: 20, preset: "subtle", customSymbols: "!@#$%&?*"
  });
  const custom = S.applyPreset(subtle, "custom");
  assert.equal(custom.preset, "custom");
  assert.equal(custom.style, "character");
  assert.equal(custom.intensity, 20);
  const triple = S.applyPreset(custom, "glitched");
  assert.equal(triple.style, "progressive");
  assert.equal(triple.intensity, 65);
  assert.equal(triple.preset, "glitched");
  assert.equal(S.applyPreset(triple, "missing").preset, "glitched");
});

test("every scrambling style is distinct, length-preserving and respects whitespace and intensity", () => {
  const doc = new FakeDocument();
  const S = loadShared(doc);
  const sample = "Hello there, this is a secret message!";
  const words = sample.split(/\s+/).reduce((count, part) => count + part.length, 0);
  assert.ok(words > 20);

  for (const style of S.STYLES) {
    const zero = { enabled: true, style, intensity: 0, preset: "custom", customSymbols: "###" };
    assert.equal(S.scrambleText(sample, zero, seededRng(7)), sample, style + " at 0% leaves text unchanged");
    const cfg = { enabled: true, style, intensity: 60, preset: "custom", customSymbols: "###" };
    const out = S.scrambleText(sample, cfg, seededRng(42));
    assert.equal(typeof out, "string");
    assert.equal(Array.from(out).length, Array.from(sample).length, style + " keeps length");
    assert.equal(whitespaceMask(out), whitespaceMask(sample), style + " keeps whitespace");
    assert.notEqual(out, sample, style + " changes the sample at 60%");
  }

  // Character Distortion at 100%: every letter/digit changes, punctuation stays.
  const characterSample = "Ab3, z!";
  const character = S.scrambleText(characterSample, {
    enabled: true, style: "character", intensity: 100, preset: "chaos", customSymbols: "###"
  }, seededRng(3));
  Array.from(characterSample).forEach((ch, index) => {
    const outCh = Array.from(character)[index];
    if (/[A-Za-z0-9]/.test(ch)) {
      assert.notEqual(outCh, ch, "character replaces " + ch);
      assert.match(outCh, /[A-Za-z0-9@#$%&*+=?]/);
    } else {
      assert.equal(outCh, ch, "character keeps punctuation " + ch);
    }
  });

  // Symbol Corruption at 100%: every non-whitespace character changes.
  const symbolsSample = "Hello, world!";
  const symbolPool = Array.from("!@#$%^&*()_+-=[]{};:'\",.<>/?~`|\\░▒▓█▄▀■□◆◇※");
  const symbolsOut = S.scrambleText(symbolsSample, {
    enabled: true, style: "symbols", intensity: 100, preset: "unreadable", customSymbols: "###"
  }, seededRng(5));
  Array.from(symbolsSample).forEach((ch, index) => {
    const outCh = Array.from(symbolsOut)[index];
    if (/\s/.test(ch)) assert.equal(outCh, ch);
    else {
      assert.notEqual(outCh, ch);
      assert.ok(symbolPool.includes(outCh), "symbol result comes from symbol pool: " + outCh);
    }
  });

  // Custom at 100%: every non-whitespace character becomes one of the custom symbols.
  const customOut = S.scrambleText("Hi there!", {
    enabled: true, style: "custom", intensity: 100, preset: "custom", customSymbols: "###"
  }, seededRng(9));
  assert.equal(customOut, "##" + " " + "#####" + "#");

  // Progressive at 100%: readable start, corrupted end.
  const progressiveOut = S.scrambleText("abcdefghij", {
    enabled: true, style: "progressive", intensity: 100, preset: "glitched", customSymbols: "###"
  }, seededRng(11));
  assert.equal(Array.from(progressiveOut)[0], "a");
  assert.notEqual(Array.from(progressiveOut)[9], "j");
  assert.notEqual(progressiveOut, "abcdefghij");

  // Word Scrambling at 100%: each word of length >= 2 changes, whitespace stays.
  const wordOut = S.scrambleText("Hello world again", {
    enabled: true, style: "words", intensity: 100, preset: "custom", customSymbols: "###"
  }, seededRng(13));
  const before = "Hello world again".split(" ");
  const after = wordOut.split(" ");
  assert.equal(after.length, before.length);
  before.forEach((word, index) => {
    assert.notEqual(after[index], word, "word scrambled: " + word);
    assert.equal(after[index].length, word.length);
  });
  assert.equal(S.scrambleText("I a", { style: "words", intensity: 100, preset: "custom", customSymbols: "###" }, seededRng(2)), "I a",
    "single-letter words are kept");

  // Partial Corruption at 40%: corrupts some but not all characters.
  const partial = S.scrambleText(sample, {
    enabled: true, style: "partial", intensity: 40, preset: "custom", customSymbols: "###"
  }, seededRng(17));
  const partialChanges = Array.from(partial).filter((ch, index) => ch !== Array.from(sample)[index]).length;
  assert.ok(partialChanges > 0 && partialChanges < Array.from(sample).length, "partial corrupts a subset");

  // Presets change actual behaviour: Subtle corrupts fewer characters than Complete Chaos.
  const subtle = S.applyPreset(S.chatScramblerDefaults(), "subtle");
  const chaos = S.applyPreset(S.chatScramblerDefaults(), "chaos");
  const subtleOut = S.scrambleText(sample, subtle, seededRng(21));
  const chaosOut = S.scrambleText(sample, chaos, seededRng(21));
  const countChanged = out => Array.from(out).filter((ch, index) => ch !== Array.from(sample)[index]).length;
  assert.ok(countChanged(subtleOut) < countChanged(chaosOut), "Subtle is lighter than Complete Chaos");
  assert.equal(countChanged(chaosOut), Array.from(sample).filter(ch => /[A-Za-z0-9]/.test(ch)).length);

  // Randomness is driven exclusively by the injected rng.
  const rngCalls = [];
  S.scrambleText("test", chaos, () => { rngCalls.push(1); return 0.01; });
  assert.ok(rngCalls.length >= 4, "scrambling uses only the injected rng");
});

test("chat DOM helpers target message text only and keep names, metadata, controls and non-dialogue rows", () => {
  const doc = new FakeDocument();
  const S = loadShared(doc);

  // R133 chat row: metadata, reply popup, name button and content span.
  const modern = makeRow(doc, { text: "Hello there!" });
  const popup = doc.createElement("div");
  popup.className = "chat-room-message-popup";
  const replyButton = doc.createElement("button");
  replyButton.className = "blank-button";
  replyButton.textContent = "Reply";
  popup.append(replyButton);
  modern.append(popup);
  assert.equal(S.isEligibleMessageRow(modern), true);
  const modernNodes = S.collectMessageTextNodes(modern);
  assert.equal(modernNodes.length, 1);
  assert.equal(modernNodes[0].nodeValue, "Hello there!");

  // R113 chat row: no content span, direct text nodes after the name button.
  const legacy = makeRow(doc, { legacy: true, text: "Old style message" });
  const legacyNodes = S.collectMessageTextNodes(legacy);
  assert.equal(legacyNodes.length, 1);
  assert.equal(legacyNodes[0].nodeValue, "Old style message");

  // R113 whisper row: "WhisperTo" label and sender name stay untouched.
  const whisper = makeRow(doc, { type: "Whisper", legacy: true, text: "Secret words" });
  const whisperNodes = S.collectMessageTextNodes(whisper);
  assert.equal(whisperNodes.length, 1);
  assert.equal(whisperNodes[0].nodeValue, "Secret words");

  // Emote and Action rows keep their text; R133 wraps it in a content span.
  const emote = makeRow(doc, { type: "Emote", text: "waves hello" });
  assert.equal(S.collectMessageTextNodes(emote)[0].nodeValue, "*waves hello*");
  const legacyEmote = makeRow(doc, { type: "Emote", legacy: true, text: "nods" });
  assert.equal(S.collectMessageTextNodes(legacyEmote)[0].nodeValue, "*nods*");
  const action = makeRow(doc, { type: "Action", text: "sits down" });
  assert.equal(S.collectMessageTextNodes(action)[0].nodeValue, "(sits down)");

  // Nested interactive content inside the content span is skipped.
  const linked = makeRow(doc, { text: "Look " });
  const content = linked.querySelector(".chat-room-message-content");
  content.replaceChildren(doc.createTextNode("Visit "));
  const link = doc.createElement("a");
  link.href = "https://example.invalid";
  link.textContent = "site";
  content.append(link, doc.createTextNode(" now"));
  const linkedNodes = S.collectMessageTextNodes(linked);
  assert.deepEqual(Array.from(linkedNodes, node => node.nodeValue), ["Visit ", " now"]);

  // Ineligible rows are skipped entirely.
  const local = makeRow(doc, { extraClass: "ChatMessageLocalMessage ChatMessageNonDialogue", text: "local" });
  const server = makeRow(doc, { extraClass: "ChatMessageServerMessage ChatMessageNonDialogue", text: "server" });
  const separator = doc.createElement("div");
  separator.className = "ChatMessage ChatMessageAction chat-room-sep";
  separator.append(doc.createTextNode("sep"));
  const plainDiv = doc.createElement("div");
  plainDiv.append(doc.createTextNode("plain"));
  for (const row of [local, server, separator, plainDiv]) {
    assert.equal(S.isEligibleMessageRow(row), false);
    assert.equal(Array.from(S.collectMessageTextNodes(row)).length, 0);
  }

  // Empty and connector text is not eligible content.
  assert.equal(S.isEligibleTextContent(""), false);
  assert.equal(S.isEligibleTextContent("   "), false);
  assert.equal(S.isEligibleTextContent(": "), false);
  assert.equal(S.isEligibleTextContent("WhisperTo"), false);
  assert.equal(S.isEligibleTextContent("hi"), true);

  const log = doc.createElement("div");
  log.id = "TextAreaChatLog";
  doc.body.appendChild(log);
  assert.equal(S.findChatLog(doc), log);
  const emptyDoc = new FakeDocument();
  assert.equal(S.findChatLog(emptyDoc), null);
  assert.equal(S.findChatLog(null), null);
});

test("executor scrambles existing and new messages, restores originals and never touches chat input", () => {
  const env = createExecutorEnv();
  const { doc, log, SHARED } = env;
  const existingChat = makeRow(doc, { name: "Mistress", text: "Hello there!" });
  const existingEmote = makeRow(doc, { type: "Emote", text: "smiles slowly" });
  const existingLocal = makeRow(doc, { extraClass: "ChatMessageLocalMessage ChatMessageNonDialogue", text: "local" });
  log.append(existingChat, existingEmote, existingLocal);

  const chatText = existingChat.querySelector(".chat-room-message-content").childNodes[0];
  const emoteText = existingEmote.querySelector(".chat-room-message-content").childNodes[0];
  const localText = existingLocal.querySelector(".chat-room-message-content").childNodes[0];
  const originalChat = chatText.nodeValue;
  const originalEmote = emoteText.nodeValue;
  const originalLocal = localText.nodeValue;
  const nameText = existingChat.querySelector(".ChatMessageName").textContent;

  assert.equal(env.commands.size, 3, "set, clear and get commands are registered");
  assert.equal(env.commands.get("chat-scrambler.set").metadata.controlId, "chat-scrambler");
  assert.equal(env.commands.get("chat-scrambler.set").metadata.action, "set");
  assert.deepEqual(plain(env.commands.get("chat-scrambler.set").metadata.defaultPayload), plain(SHARED.chatScramblerDefaults()));

  const applied = env.set(strongConfig);
  assert.deepEqual(plain(applied), strongConfig);
  assert.equal(env.get().style, "symbols");
  assert.notEqual(env.get(), env.get(), "get returns a fresh clone");

  assert.notEqual(chatText.nodeValue, originalChat, "existing chat message scrambled");
  assert.notEqual(emoteText.nodeValue, originalEmote, "existing emote scrambled");
  assert.equal(chatText.nodeValue.length, originalChat.length);
  assert.equal(whitespaceMask(chatText.nodeValue), whitespaceMask(originalChat));
  assert.equal(existingChat.querySelector(".ChatMessageName").textContent, nameText, "sender name untouched");
  assert.equal(existingChat.querySelector(".chat-room-metadata").textContent, "12:00123", "timestamps untouched");
  assert.equal(localText.nodeValue, originalLocal, "local addon message untouched");
  assert.equal(env.input.value, "hello", "chat input untouched");
  assert.equal(doc.activeElement, null);

  // Input events and game send paths are not hooked.
  assert.equal(env.observers.filter(observer => observer.target === env.input).length, 0);

  // Dynamically appended row is scrambled by the log observer.
  const logObserver = env.logObserver();
  assert.ok(logObserver, "log MutationObserver is attached");
  assert.equal(logObserver.options.childList, true);
  assert.equal(logObserver.options.subtree, true);
  assert.equal(logObserver.options.characterData, true);
  assert.ok(env.bodyObserver(), "body observer watches for a recreated chat log");

  const fresh = makeRow(doc, { name: "Bob", text: "Fresh message" });
  log.appendChild(fresh);
  logObserver.callback([{ type: "childList", target: log, addedNodes: [fresh] }]);
  const freshText = fresh.querySelector(".chat-room-message-content").childNodes[0];
  assert.notEqual(freshText.nodeValue, "Fresh message");
  assert.equal(freshText.nodeValue.length, "Fresh message".length);

  // Game updates an existing text node: the new text is treated as the new original.
  chatText.nodeValue = "Brand new text";
  logObserver.callback([{ type: "characterData", target: chatText }]);
  assert.notEqual(chatText.nodeValue, "Brand new text");
  assert.equal(chatText.nodeValue.length, "Brand new text".length);

  // Our own write seen as a characterData mutation is ignored: no loop, no double scramble.
  const ownValue = chatText.nodeValue;
  logObserver.callback([
    { type: "characterData", target: chatText },
    { type: "childList", target: log, addedNodes: [chatText] }
  ]);
  assert.equal(chatText.nodeValue, ownValue, "own write is not re-scrambled");

  // A changed text node inside an added subtree is also processed.
  const addedRow = makeRow(doc, { legacy: true, text: "Legacy row" });
  log.appendChild(addedRow);
  logObserver.callback([{ type: "childList", target: log, addedNodes: [addedRow] }]);
  const addedText = addedRow.childNodes[addedRow.childNodes.length - 1];
  assert.equal(addedText.nodeType, 3);
  assert.notEqual(addedText.nodeValue, "Legacy row");
  assert.equal(addedRow.childNodes[addedRow.childNodes.length - 3].textContent, "Alice", "legacy sender name untouched");
  assert.equal(addedRow.childNodes[addedRow.childNodes.length - 2].nodeValue, ": ", "legacy separator untouched");

  // Changing the style while enabled re-scrambles tracked nodes from their originals.
  const nextConfig = { enabled: true, style: "custom", intensity: 100, preset: "custom", customSymbols: "###" };
  env.set(nextConfig);
  const expectedChat = Array.from("Brand new text").map(ch => /\s/.test(ch) ? ch : "#").join("");
  assert.equal(chatText.nodeValue, expectedChat, "re-scrambled from stored original with the new style");
  assert.equal(env.observers.filter(observer => observer.target === log && !observer.disconnected).length, 1,
    "config updates never duplicate the log observer (initial enable)");
  assert.equal(env.observers.filter(observer => observer.target === doc.body && !observer.disconnected).length, 1,
    "config updates never duplicate the body observer");

  const appliedAgain = env.set(nextConfig);
  assert.deepEqual(plain(appliedAgain), nextConfig);
  assert.equal(chatText.nodeValue, expectedChat);
  assert.equal(env.observers.filter(observer => !observer.disconnected).length, 2, "no extra observers on repeated set");

  // Shorthand property API still works when enabled.
  assert.throws(() => env.set({ enabled: true, style: "bogus", intensity: 10, preset: "custom", customSymbols: "!" }),
    /Chat Scrambler settings are invalid/);
  assert.equal(chatText.nodeValue, expectedChat, "invalid settings leave current state intact");
  assert.deepEqual(plain(env.get()), plain(nextConfig));

  // Disabling restores exact original text.
  const cleared = env.clear();
  assert.equal(cleared.enabled, false);
  assert.equal(cleared.style, "character");
  assert.equal(cleared.intensity, 35);
  assert.equal(cleared.preset, "custom");
  assert.equal(chatText.nodeValue, "Brand new text", "latest original restored");
  assert.equal(emoteText.nodeValue, originalEmote, "original emote restored");
  assert.equal(freshText.nodeValue, "Fresh message");
  assert.equal(addedText.nodeValue, "Legacy row");
  assert.equal(localText.nodeValue, originalLocal);
  assert.equal(env.logObserver(), null, "log observer disconnected after disable");
  assert.equal(env.bodyObserver(), null, "body observer disconnected after disable");

  // Re-enabling after clear works and does not reuse stale originals.
  env.set(strongConfig);
  assert.notEqual(chatText.nodeValue, "Brand new text");
  env.cleanup();
  assert.equal(chatText.nodeValue, "Brand new text", "cleanup restores the display");
  assert.equal(env.commands.size, 0, "cleanup unregisters commands");
  assert.equal(env.observers.some(observer => !observer.disconnected), false, "cleanup disconnects every observer");
  assert.equal(env.input.value, "hello");
});

test("executor waits for the chat log and handles a recreated chat log without duplicate observers", () => {
  const env = createExecutorEnv({ withLog: false });
  const { doc } = env;
  assert.equal(doc.getElementById("TextAreaChatLog"), null);
  env.set(strongConfig);
  const bodyWatcher = env.bodyObserver();
  assert.ok(bodyWatcher, "body childList observer waits for the chat log");
  assert.equal(bodyWatcher.options.subtree, undefined, "waiting observer stays shallow and cheap");

  const log = doc.createElement("div");
  log.id = "TextAreaChatLog";
  log.className = "scroll-box";
  const row = makeRow(doc, { text: "First message" });
  log.appendChild(row);
  doc.body.appendChild(log);
  bodyWatcher.callback([{ type: "childList", target: doc.body, addedNodes: [log] }]);

  const text = row.querySelector(".chat-room-message-content").childNodes[0];
  assert.notEqual(text.nodeValue, "First message", "existing row processed when the log appears");
  const firstLogObserver = env.logObserver(log);
  assert.ok(firstLogObserver, "log observer attached once the log exists");

  // Room change: a new chat log replaces the old one.
  log.remove();
  const newLog = doc.createElement("div");
  newLog.id = "TextAreaChatLog";
  const newRow = makeRow(doc, { text: "Second room" });
  newLog.appendChild(newRow);
  doc.body.appendChild(newLog);
  env.bodyObserver().callback([{ type: "childList", target: doc.body, addedNodes: [newLog] }]);
  const newText = newRow.querySelector(".chat-room-message-content").childNodes[0];
  assert.notEqual(newText.nodeValue, "Second room", "row in recreated log is scrambled");
  assert.equal(firstLogObserver.disconnected, true, "old log observer disconnected");
  assert.equal(env.observers.filter(observer => observer.target === newLog && !observer.disconnected).length, 1);
  assert.equal(env.observers.filter(observer => observer.target === doc.body && !observer.disconnected).length, 1);

  env.clear();
  assert.equal(newText.nodeValue, "Second room", "recreated log restored on disable");
});

test("executor ignores rows outside the chat log and handles missing MutationObserver safely", () => {
  const doc = new FakeDocument();
  const log = doc.createElement("div");
  log.id = "TextAreaChatLog";
  doc.body.appendChild(log);
  const outside = doc.createElement("div");
  outside.className = "ChatMessage ChatMessageChat";
  const outsideSpan = doc.createElement("span");
  outsideSpan.className = "chat-room-message-content";
  outsideSpan.textContent = "Outside row";
  outside.append(outsideSpan);
  doc.body.appendChild(outside);

  const window = { console: silentConsole, document: doc };
  window.PuppetClientPuppetFeatures = { registerModule(definition) { window.__module = definition; } };
  const context = vm.createContext({ window, console: silentConsole, document: doc });
  loadScript(context, "Features/Chat-Scrambler-Shared.js");
  loadScript(context, "Features/Executors/Chat-Scrambler.js");
  const commands = new Map();
  const cleanup = window.__module.register({
    registerCommand(name, handler, meta) {
      commands.set(name, handler);
      return () => commands.delete(name);
    }
  });
  assert.doesNotThrow(() => commands.get("chat-scrambler.set").call(null, strongConfig));
  assert.equal(outsideSpan.childNodes[0].nodeValue, "Outside row", "rows outside #TextAreaChatLog are not touched");
  cleanup();
  assert.equal(commands.size, 0);
});

function createControlEnv(initialSettings) {
  const doc = new FakeDocument();
  const workspace = doc.createElement("div");
  doc.body.appendChild(workspace);
  const window = { console: silentConsole, document: doc };
  let registration = null;
  window.PuppetClientControlPanel = {
    registerControl(definition) {
      registration = definition;
      return () => true;
    }
  };
  const context = vm.createContext({ window, console: silentConsole, document: doc });
  loadScript(context, "Features/Visual-Effects-UI.js");
  loadScript(context, "Features/Chat-Scrambler-Shared.js");
  loadScript(context, "Features/Controls/Chat-Scrambler.js");
  assert.ok(registration, "control registers with the control panel");

  const settings = new Map(Object.entries(initialSettings || {}));
  let peer = { id: "2", label: "Sub", bonded: true };
  const selectionListeners = [];
  const responseListeners = [];
  const statusListeners = [];
  const sent = [];
  let requestCounter = 0;
  const ctx = {
    getSelectedParticipant: () => peer,
    getParticipants: () => [peer],
    sendCommand(command, payload, participantId) {
      const requestId = "req-" + (++requestCounter);
      sent.push({ command, payload: plain(payload), participantId, requestId });
      return requestId;
    },
    onResponse(fn) {
      responseListeners.push(fn);
      return () => {
        const index = responseListeners.indexOf(fn);
        if (index >= 0) responseListeners.splice(index, 1);
      };
    },
    onSelectionChange(fn) {
      selectionListeners.push(fn);
      return () => {
        const index = selectionListeners.indexOf(fn);
        if (index >= 0) selectionListeners.splice(index, 1);
      };
    },
    onParticipantStatus(fn) {
      statusListeners.push(fn);
      return () => {
        const index = statusListeners.indexOf(fn);
        if (index >= 0) statusListeners.splice(index, 1);
      };
    },
    getSetting(key, fallback, id) {
      const mapKey = String(id) + ":" + key;
      return settings.has(mapKey) ? plain(settings.get(mapKey)) : fallback;
    },
    setSetting(key, value, id) {
      settings.set(String(id) + ":" + key, plain(value));
    },
    getControlStatus() { return null; },
    getControlState() { return null; }
  };
  const cleanup = registration.mount(ctx, workspace);
  const q = selector => workspace.querySelectorAll(selector);
  const buttonByText = text => q(".pc-button").find(button => button.textContent === text) || null;
  return {
    doc, workspace, window, registration, ctx, settings, sent, selectionListeners,
    responseListeners, statusListeners, cleanup, q, buttonByText,
    setPeer(next) { peer = next; }
  };
}

test("control registers the exact catalogue metadata and offers simple style, intensity, preset and preview controls", () => {
  const env = createControlEnv();
  const definition = env.registration;
  assert.equal(definition.id, "chat-scrambler");
  assert.equal(definition.title, "Chat Scrambler");
  assert.equal(definition.description, "Scramble how chat messages look on the Puppet's screen only.");
  assert.deepEqual(Array.from(definition.keywords), [
    "chat", "scrambler", "scramble", "message", "text", "display", "visual", "read", "glitch", "corrupt", "symbols"
  ]);
  assert.equal(typeof definition.mount, "function");
  for (const keyword of definition.keywords) {
    assert.ok(controlSource.includes(JSON.stringify(keyword)), "control source keeps keyword " + keyword);
  }

  const root = env.q(".pc-chat-scrambler-control")[0];
  assert.ok(root, "workspace root is mounted");
  assert.equal(root.getAttribute("data-control-id"), "chat-scrambler");
  assert.equal(env.q(".ve-toggle").length, 1, "one enable toggle");
  assert.equal(env.q(".ve-select").length, 1, "one style select");
  assert.equal(env.q(".ve-range").length, 1, "one intensity slider");
  const segments = env.q(".ve-segment").map(button => button.textContent);
  assert.deepEqual(segments, ["Subtle", "Light Corruption", "Unreadable", "Glitched", "Complete Chaos", "Custom"]);

  const originalLines = env.q(".ve-cs-line--original");
  const scrambledLines = env.q(".ve-cs-line--scrambled");
  assert.equal(originalLines.length, 3);
  assert.equal(scrambledLines.length, 3);
  assert.equal(originalLines[0].textContent, "Mistress: Hello! Can you hear me clearly?");
  assert.equal(originalLines[1].textContent, "Puppet: Please untie me right now…");
  assert.equal(originalLines[2].textContent, "*tries to wriggle free*");
  assert.ok(scrambledLines[0].textContent.startsWith("Mistress: "), "sender names stay visible in preview");
  assert.ok(scrambledLines[1].textContent.startsWith("Puppet: "));
  assert.equal(env.q(".ve-cs-custom-field")[0].hidden, true, "custom symbols hidden unless Custom style is selected");
  assert.equal(env.statusListeners.length, 1);
  assert.equal(env.responseListeners.length, 1);
  assert.equal(env.selectionListeners.length, 1);

  // Selecting a preset changes the actual style/intensity, preview and payload.
  env.buttonByText("Complete Chaos").dispatch("click");
  assert.equal(env.sent.length, 1);
  assert.deepEqual(env.sent[0].payload, {
    enabled: false, style: "character", intensity: 100, preset: "chaos", customSymbols: "!@#$%&?*"
  });
  assert.equal(env.sent[0].command, "chat-scrambler.set");
  assert.equal(env.sent[0].participantId, "2");
  assert.deepEqual(plain(env.settings.get("2:state")), env.sent[0].payload, "state saved locally for the selected Puppet");
  assert.notEqual(scrambledLines[0].textContent, originalLines[0].textContent, "preview reflects the preset");
  assert.ok(scrambledLines[0].textContent.startsWith("Mistress: "));
  assert.ok(scrambledLines[2].textContent.startsWith("*") && scrambledLines[2].textContent.endsWith("*"));
  const chaosPressed = env.q(".ve-segment").find(button => button.textContent === "Complete Chaos");
  assert.equal(chaosPressed.getAttribute("aria-pressed"), "true");

  // Enable toggle sends the enabled state and the status confirms on response.
  const toggle = env.q(".ve-toggle")[0];
  toggle.checked = true;
  toggle.dispatch("change");
  assert.equal(env.sent.length, 2);
  assert.equal(env.sent[1].payload.enabled, true);
  assert.equal(env.q(".ve-cs-preview-caption")[0].textContent.includes("Live preview"), true);
  const statusNode = env.q(".ve-status")[0];
  assert.match(statusNode.textContent, /Applying Chat Scrambler/);
  env.responseListeners[0]({
    from: "2", command: "chat-scrambler.set", requestId: env.sent[1].requestId,
    status: "ok", result: env.sent[1].payload
  });
  assert.match(statusNode.textContent, /Puppet confirmed: Chat Scrambler is active/);
  env.responseListeners[0]({
    from: "2", command: "chat-scrambler.set", requestId: "stale", status: "ok"
  });
  assert.match(statusNode.textContent, /Puppet confirmed: Chat Scrambler is active/, "stale response ignored");

  // Queued and failed responses are reported honestly.
  env.q(".ve-toggle")[0].checked = false;
  env.q(".ve-toggle")[0].dispatch("change");
  assert.equal(env.sent.length, 3);
  env.responseListeners[0]({ from: "2", command: "chat-scrambler.set", requestId: env.sent[2].requestId, status: "queued" });
  assert.match(statusNode.textContent, /pending delivery/i);
  env.q(".ve-toggle")[0].checked = true;
  env.q(".ve-toggle")[0].dispatch("change");
  const failedRequest = env.sent[3];
  env.responseListeners[0]({
    from: "2", command: "chat-scrambler.set", requestId: failedRequest.requestId,
    status: "error", error: { message: "Puppet refused" }
  });
  assert.match(statusNode.textContent, /Puppet refused/);
  assert.equal(statusNode.dataset.tone, "error");
});

test("control custom symbols, intensity and reset update preview and saved state", () => {
  const env = createControlEnv();
  const q = env.q;
  const originalLines = q(".ve-cs-line--original");
  const scrambledLines = q(".ve-cs-line--scrambled");

  // Style select switches to Custom and reveals the custom symbols field.
  const select = q(".ve-select")[0];
  select.value = "custom";
  select.dispatch("change");
  assert.equal(env.sent.length, 1);
  assert.equal(env.sent[0].payload.style, "custom");
  assert.equal(env.sent[0].payload.preset, "custom");
  assert.equal(q(".ve-cs-custom-field")[0].hidden, false);

  // Custom symbols change the preview text and the payload.
  const customInput = q(".ve-cs-custom-input")[0];
  customInput.value = "###";
  customInput.dispatch("change");
  assert.equal(env.sent.length, 2);
  assert.equal(env.sent[1].payload.customSymbols, "###");
  assert.equal(env.sent[1].payload.style, "custom");
  assert.equal(env.sent[1].payload.intensity, 35);
  assert.equal(scrambledLines[0].textContent.startsWith("Mistress: "), true);

  // Intensity slider to 100% with custom style makes every non-space character a custom symbol.
  const range = q(".ve-range")[0];
  range.value = "100";
  range.dispatch("input");
  assert.equal(env.sent.length, 2, "input event previews without sending a hidden message");
  assert.notEqual(scrambledLines[0].textContent, originalLines[0].textContent);
  range.dispatch("change");
  assert.equal(env.sent.length, 3);
  assert.equal(env.sent[2].payload.intensity, 100);
  const expected = "Mistress: " + Array.from("Hello! Can you hear me clearly?")
    .map(ch => /\s/.test(ch) ? ch : "#").join("");
  assert.equal(scrambledLines[0].textContent, expected, "preview uses the same custom scramble as the executor");

  // Intensity 0% leaves the preview equal to the original text.
  range.value = "0";
  range.dispatch("input");
  range.dispatch("change");
  assert.equal(scrambledLines[0].textContent, originalLines[0].textContent);
  assert.equal(env.sent[env.sent.length - 1].payload.intensity, 0);
  assert.equal(scrambledLines[1].textContent, originalLines[1].textContent);

  // Preset selection restores the style controls and hides the custom field.
  env.buttonByText("Subtle").dispatch("click");
  assert.equal(env.q(".ve-cs-custom-field")[0].hidden, true);
  const subtle = env.sent[env.sent.length - 1].payload;
  assert.deepEqual(subtle, {
    enabled: false, style: "character", intensity: 20, preset: "subtle", customSymbols: "###"
  });
  assert.equal(q(".ve-range")[0].value, "20");

  // Reshuffle preview keeps original text intact and changes the scrambled text.
  env.buttonByText("Complete Chaos").dispatch("click");
  const before = scrambledLines.map(line => line.textContent);
  env.buttonByText("Reshuffle preview").dispatch("click");
  const after = scrambledLines.map(line => line.textContent);
  assert.notDeepEqual(after, before, "Reshuffle preview generates a new random result");
  assert.deepEqual(originalLines.map(line => line.textContent), [
    "Mistress: Hello! Can you hear me clearly?",
    "Puppet: Please untie me right now…",
    "*tries to wriggle free*"
  ]);

  // Reset to defaults restores defaults locally and sends them.
  env.buttonByText("Reset to defaults").dispatch("click");
  const defaults = {
    enabled: false, style: "character", intensity: 35, preset: "custom", customSymbols: "!@#$%&?*"
  };
  assert.deepEqual(env.sent[env.sent.length - 1].payload, defaults);
  assert.equal(q(".ve-toggle")[0].checked, false);
  assert.equal(q(".ve-range")[0].value, "35");
  assert.equal(q(".ve-cs-preview-caption")[0].textContent.includes("Preview — not active"), true);
  assert.deepEqual(plain(env.settings.get("2:state")), defaults);
});

test("control persists per Puppet, handles unbonded selection and cleans up listeners", () => {
  const env = createControlEnv({
    "2:state": { enabled: true, style: "symbols", intensity: 85, preset: "unreadable", customSymbols: "!?*" }
  });
  const q = env.q;
  // Saved state for the bonded Puppet is restored on open.
  assert.equal(q(".ve-toggle")[0].checked, true);
  assert.equal(q(".ve-select")[0].value, "symbols");
  assert.equal(q(".ve-range")[0].value, "85");
  const pressed = q(".ve-segment").find(button => button.getAttribute("aria-pressed") === "true");
  assert.equal(pressed.textContent, "Unreadable");
  assert.equal(env.sent.length, 0, "opening the control does not send hidden messages");

  // Selecting an unbonded Puppet loads its own (empty) state and disables edits.
  env.setPeer({ id: "3", label: "Other", bonded: false });
  env.selectionListeners[0]({ id: "3", label: "Other", bonded: false });
  assert.equal(q(".ve-toggle")[0].checked, false);
  assert.equal(q(".ve-toggle")[0].disabled, true);
  assert.equal(q(".ve-range")[0].disabled, true);
  assert.equal(q(".ve-select")[0].disabled, true);
  const info = q(".ve-info").map(node => node.textContent).join(" ");
  assert.match(info, /Selected Puppet: Other/);
  assert.match(info, /Tether not verified/);
  assert.match(q(".ve-status")[0].textContent, /tether is not verified/i);
  assert.equal(q(".ve-cs-preview-caption")[0].textContent.includes("Preview — not active"), true);
  const reshuffle = env.buttonByText("Reshuffle preview");
  assert.ok(reshuffle, "preview reshuffle button exists");
  assert.equal(reshuffle.disabled, false, "local preview stays available without a verified tether");
  const sentBeforePreview = env.sent.length;
  reshuffle.dispatch("click");
  assert.equal(env.sent.length, sentBeforePreview, "preview sends nothing");
  assert.equal(q(".ve-cs-line--scrambled")[0].textContent.length > 0, true, "preview still renders without a tether");

  // Returning to the bonded Puppet reloads its saved state and re-enables edits.
  env.setPeer({ id: "2", label: "Sub", bonded: true });
  env.selectionListeners[0]({ id: "2", label: "Sub", bonded: true });
  assert.equal(q(".ve-toggle")[0].checked, true);
  assert.equal(q(".ve-toggle")[0].disabled, false);
  assert.equal(q(".ve-range")[0].disabled, false);
  assert.equal(q(".ve-range")[0].value, "85");

  // Cleanup removes subscriptions, saves and removes the workspace root.
  env.cleanup();
  assert.equal(env.selectionListeners.length, 0);
  assert.equal(env.responseListeners.length, 0);
  assert.equal(env.statusListeners.length, 0);
  assert.equal(env.workspace.querySelectorAll(".pc-chat-scrambler-control").length, 0);
  assert.deepEqual(plain(env.settings.get("2:state")).intensity, 85);
});
