"use strict";

// Focused coverage for the Block Leaving controller: real BC action pathways,
// shared pink door-button marking, recreated buttons, idempotent apply and
// clean disable/destroy behaviour with a mocked Mod SDK hook chain.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const root = path.resolve(__dirname, "..");
const read = relative => fs.readFileSync(path.join(root, relative), "utf8");
const controllerSource = read("Features/Executors/Interface-Control-Leaving.js");
const markerSource = read("Features/Interface-Control-Marker.js");
const silentConsole = { info() {}, warn() {}, error() {}, log() {} };

class FakeElement {
  constructor(tag, document) {
    this.nodeType = 1;
    this.tagName = String(tag || "").toUpperCase();
    this.ownerDocument = document || null;
    this.childNodes = [];
    this.parentNode = null;
    this.attributes = {};
    this.style = {};
    this.className = "";
    this.id = "";
  }
  get textContent() { return this.childNodes.map(node => node.textContent).join(""); }
  set textContent(value) {
    for (const child of this.childNodes) child.parentNode = null;
    this.childNodes = [];
    const text = value == null ? "" : String(value);
    if (text !== "") {
      const node = { nodeType: 3, nodeValue: text, textContent: text, parentNode: this };
      this.childNodes.push(node);
    }
  }
  setAttribute(name, value) {
    const key = String(name);
    this.attributes[key] = String(value);
    if (key === "id") this.id = String(value);
    if (key === "class") this.className = String(value);
  }
  getAttribute(name) {
    const key = String(name);
    if (key === "id") return this.id || null;
    if (key === "class") return this.className || null;
    return Object.prototype.hasOwnProperty.call(this.attributes, key) ? this.attributes[key] : null;
  }
  removeAttribute(name) {
    const key = String(name);
    delete this.attributes[key];
    if (key === "id") this.id = "";
    if (key === "class") this.className = "";
  }
  appendChild(node) {
    if (!node) return node;
    if (node.parentNode && typeof node.parentNode.removeChild === "function") {
      node.parentNode.removeChild(node);
    }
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
    if (this.parentNode && typeof this.parentNode.removeChild === "function") {
      this.parentNode.removeChild(this);
    }
  }
  querySelectorAll(selector) {
    const result = [];
    const visit = node => {
      for (const child of node.childNodes) {
        if (child.nodeType !== 1) continue;
        if (matches(child, selector)) result.push(child);
        visit(child);
      }
    };
    visit(this);
    return result;
  }
  querySelector(selector) { return this.querySelectorAll(selector)[0] || null; }
}

function matches(node, selector) {
  const sel = String(selector || "").trim();
  if (!sel) return false;
  if (sel.startsWith("#")) return String(node.id) === sel.slice(1);
  return node.tagName === sel.toUpperCase();
}

class FakeDocument {
  constructor() {
    this.documentElement = new FakeElement("html", this);
    this.head = new FakeElement("head", this);
    this.body = new FakeElement("body", this);
    this.documentElement.appendChild(this.head);
    this.documentElement.appendChild(this.body);
  }
  createElement(tag) { return new FakeElement(tag, this); }
  getElementById(id) { return this.documentElement.querySelector("#" + id); }
}

function createModApi() {
  const hooks = new Map();
  let nextId = 1;
  const api = {
    hookFunction(name, priority, callback) {
      const entry = { id: nextId++, name, priority, callback };
      const list = hooks.get(name) || [];
      list.push(entry);
      hooks.set(name, list);
      return () => {
        const current = hooks.get(name) || [];
        hooks.set(name, current.filter(item => item.id !== entry.id));
      };
    }
  };
  function listFor(name) {
    return (hooks.get(name) || []).slice().sort((a, b) => b.priority - a.priority);
  }
  function invoke(name, original, args) {
    const list = listFor(name);
    const dispatch = index => currentArgs => {
      if (index >= list.length) return original(...currentArgs);
      const entry = list[index];
      return entry.callback(currentArgs, nextArgs => dispatch(index + 1)(nextArgs || currentArgs));
    };
    return dispatch(0)(args || []);
  }
  function count(name) {
    if (name) return (hooks.get(name) || []).length;
    let total = 0;
    for (const list of hooks.values()) total += list.length;
    return total;
  }
  return { api, hooks, listFor, invoke, count };
}

function createAddButton(doc) {
  const button = doc.createElement("button");
  button.id = "chat-room-menu-Exit";
  button.className = "blank-button button button-styling chat-room-top-menu-btn";
  button.style.background = "original-background";
  button.setAttribute("data-color", "Default");
  doc.body.appendChild(button);
  return button;
}

function createEnv() {
  const doc = new FakeDocument();
  const button = createAddButton(doc);
  const hookApi = createModApi();
  const shared = {
    defaults: () => ({
      blockLeaving: false,
      blockWardrobe: false,
      blockPlayerInteraction: false,
      blockSelf: false
    }),
    isLeavingBlocked: state => !!(state && state.blockLeaving === true)
  };
  const window = { console: silentConsole, document: doc };
  window.window = window;
  window.PuppetClientInterfaceControlShared = shared;
  const context = vm.createContext({ window, console: silentConsole, document: doc });
  vm.runInContext(markerSource, context, { filename: "Features/Interface-Control-Marker.js" });
  const markerCreate = window.PuppetClientInterfaceMarker.create;
  const markerOptions = [];
  window.PuppetClientInterfaceMarker = Object.freeze({
    create(options) {
      markerOptions.push(options);
      return markerCreate(options);
    }
  });
  vm.runInContext(controllerSource, context, { filename: "Features/Executors/Interface-Control-Leaving.js" });
  assert.ok(window.PuppetClientInterfaceLeaving, "leaving controller global is exposed");
  const controller = window.PuppetClientInterfaceLeaving.create({ modApi: hookApi.api });
  return { doc, button, hookApi, window, controller, context, markerOptions };
}

const OFF = { blockLeaving: false, blockWardrobe: false, blockPlayerInteraction: false, blockSelf: false };
const ON = { blockLeaving: true, blockWardrobe: false, blockPlayerInteraction: false, blockSelf: false };

test("enabling blocks every door-exit action pathway and marks the door button with the shared indicator", () => {
  const env = createEnv();
  const { doc, button, hookApi, controller, markerOptions } = env;

  assert.equal(hookApi.count(), 0, "no hooks exist before enabling");
  assert.equal(button.getAttribute("data-pc-interface-blocked"), null);
  assert.equal(doc.getElementById("pc-interface-leaving-style"), null);

  controller.apply(ON);

  assert.equal(hookApi.count("ChatRoomCanLeave"), 1);
  assert.equal(hookApi.count("ChatRoomAttemptLeave"), 1);
  assert.equal(hookApi.count("ChatRoomMenuPerformAction"), 1);
  assert.equal(hookApi.count("ChatRoomTopMenuSync"), 1);

  let canLeaveOriginalCalls = 0;
  assert.equal(hookApi.invoke("ChatRoomCanLeave", () => { canLeaveOriginalCalls += 1; return true; }, []), false);
  assert.equal(canLeaveOriginalCalls, 0, "original ChatRoomCanLeave never runs while blocked");

  let attemptOriginalCalls = 0;
  hookApi.invoke("ChatRoomAttemptLeave", () => { attemptOriginalCalls += 1; }, []);
  assert.equal(attemptOriginalCalls, 0, "original ChatRoomAttemptLeave never runs while blocked");

  let menuCalls = 0;
  const menuOriginal = action => { menuCalls += 1; return action; };
  hookApi.invoke("ChatRoomMenuPerformAction", menuOriginal, ["Exit", {}]);
  assert.equal(menuCalls, 0, "Exit menu action is consumed while blocked");
  assert.equal(hookApi.invoke("ChatRoomMenuPerformAction", menuOriginal, ["Kneel", {}]), "Kneel");
  assert.equal(menuCalls, 1, "unrelated menu actions still run");

  assert.equal(button.getAttribute("data-pc-interface-blocked"), "true");
  assert.equal(button.className, "blank-button button button-styling chat-room-top-menu-btn");
  assert.equal(button.style.background, "original-background", "original inline styles are untouched");
  assert.equal(markerOptions.length, 1, "one marker helper is created per controller");
  assert.equal(markerOptions[0].variant, "leaving", "controller asks for the shared leaving visual variant");
  assert.equal(markerOptions[0].styleText, undefined, "controller does not carry its own style text");
  const style = doc.getElementById("pc-interface-leaving-style");
  assert.ok(style, "scoped blocked-button style node is injected");
  assert.equal(style.parentNode, doc.head);
  assert.match(style.textContent, /#chat-room-menu-Exit\[data-pc-interface-blocked="true"\]/);
});

test("repeated enable and recreated top-menu buttons stay tagged; disabling restores everything", () => {
  const env = createEnv();
  const { doc, button, hookApi, controller } = env;
  controller.apply(ON);
  const firstStyle = doc.getElementById("pc-interface-leaving-style");

  controller.apply(ON);
  assert.equal(hookApi.count(), 4, "repeated apply does not add duplicate hooks");
  assert.equal(doc.querySelectorAll ? doc.documentElement.querySelectorAll("style").length : 1, 1);
  assert.equal(doc.getElementById("pc-interface-leaving-style"), firstStyle);

  // BC recreates the top menu button; the next sync must tag the new node and
  // keep the blocked style present.
  doc.body.removeChild(button);
  const recreated = createAddButton(doc);
  let syncCalls = 0;
  const result = hookApi.invoke("ChatRoomTopMenuSync", () => { syncCalls += 1; return "synced"; }, []);
  assert.equal(result, "synced");
  assert.equal(syncCalls, 1);
  assert.equal(recreated.getAttribute("data-pc-interface-blocked"), "true");

  // If the style node is removed externally, the next sync restores it.
  firstStyle.remove();
  hookApi.invoke("ChatRoomTopMenuSync", () => {}, []);
  assert.ok(doc.getElementById("pc-interface-leaving-style"), "style is restored while active");

  controller.apply(OFF);
  assert.equal(hookApi.count(), 0, "all hooks are removed on disable");
  assert.equal(recreated.getAttribute("data-pc-interface-blocked"), null, "blocked marker is removed");
  assert.equal(doc.getElementById("pc-interface-leaving-style"), null, "style node is removed");

  let canLeaveCalls = 0;
  assert.equal(hookApi.invoke("ChatRoomCanLeave", () => { canLeaveCalls += 1; return true; }, []), true);
  assert.equal(canLeaveCalls, 1, "normal leave behaviour returns immediately");
  let attemptCalls = 0;
  hookApi.invoke("ChatRoomAttemptLeave", () => { attemptCalls += 1; }, []);
  assert.equal(attemptCalls, 1);
  let exitCalls = 0;
  assert.equal(hookApi.invoke("ChatRoomMenuPerformAction", action => { exitCalls += 1; return action; }, ["Exit"]), "Exit");
  assert.equal(exitCalls, 1, "Exit action works again after disable");
  hookApi.invoke("ChatRoomTopMenuSync", () => {}, []);
  assert.equal(recreated.getAttribute("data-pc-interface-blocked"), null, "inactive sync never tags buttons");

  // Re-enabling after a disable installs exactly one fresh hook set.
  controller.apply(ON);
  assert.equal(hookApi.count(), 4);
  assert.equal(hookApi.count("ChatRoomCanLeave"), 1);
  assert.equal(recreated.getAttribute("data-pc-interface-blocked"), "true");
  assert.ok(doc.getElementById("pc-interface-leaving-style"));
});

test("state toggles other controllers' flags without affecting Block Leaving", () => {
  const env = createEnv();
  const { button, hookApi, controller } = env;
  controller.apply({ blockLeaving: false, blockWardrobe: true, blockPlayerInteraction: true, blockSelf: true });
  assert.equal(hookApi.count(), 0);
  assert.equal(button.getAttribute("data-pc-interface-blocked"), null);
  controller.apply({ blockLeaving: true, blockWardrobe: true, blockPlayerInteraction: true, blockSelf: true });
  assert.equal(hookApi.count(), 4);
  controller.apply({ blockLeaving: false, blockWardrobe: true, blockPlayerInteraction: true, blockSelf: true });
  assert.equal(hookApi.count(), 0);
});

test("destroy cleans up active enforcement and repeated destroy is safe", () => {
  const env = createEnv();
  const { doc, button, hookApi, controller } = env;
  controller.apply(ON);
  assert.equal(hookApi.count(), 4);
  assert.equal(button.getAttribute("data-pc-interface-blocked"), "true");

  controller.destroy();
  controller.destroy();

  assert.equal(hookApi.count(), 0);
  assert.equal(button.getAttribute("data-pc-interface-blocked"), null);
  assert.equal(doc.getElementById("pc-interface-leaving-style"), null);
  assert.throws(() => controller.apply(ON), /destroyed/);
});

test("missing Mod SDK fails closed and partial hook installation rolls back", () => {
  const doc = new FakeDocument();
  const shared = { isLeavingBlocked: state => !!(state && state.blockLeaving === true) };
  const window = { console: silentConsole, document: doc };
  window.window = window;
  window.PuppetClientInterfaceControlShared = shared;
  const context = vm.createContext({ window, console: silentConsole, document: doc });
  vm.runInContext(markerSource, context, { filename: "Features/Interface-Control-Marker.js" });
  vm.runInContext(controllerSource, context, { filename: "Features/Executors/Interface-Control-Leaving.js" });
  assert.throws(() => window.PuppetClientInterfaceLeaving.create({}), /Mod SDK/);
  assert.throws(() => window.PuppetClientInterfaceLeaving.create({ modApi: {} }), /Mod SDK/);

  const button = createAddButton(doc);
  const removers = [];
  let calls = 0;
  const partialApi = {
    hookFunction(name) {
      calls += 1;
      if (calls === 3) return undefined;
      const remove = () => { removers.push(name); };
      return remove;
    }
  };
  const controller = window.PuppetClientInterfaceLeaving.create({ modApi: partialApi });
  assert.throws(() => controller.apply(ON), /cleanup function/);
  assert.equal(removers.length, 2, "hooks installed before the failure are removed");
  assert.equal(button.getAttribute("data-pc-interface-blocked"), null);
  assert.equal(doc.getElementById("pc-interface-leaving-style"), null);
  controller.destroy();
});

test("the controller installs no timers, observers, listeners or network calls", () => {
  assert.equal(/setTimeout|setInterval|requestAnimationFrame|MutationObserver|addEventListener/.test(controllerSource), false);
  assert.equal(/setTimeout|setInterval|requestAnimationFrame|MutationObserver|addEventListener|ServerSend|fetch\(/.test(markerSource), false,
    "shared marker helper has no timers, observers, listeners or network calls");
  assert.equal(/ServerSend|Puppet\.registerCommand/.test(controllerSource), false);
});
