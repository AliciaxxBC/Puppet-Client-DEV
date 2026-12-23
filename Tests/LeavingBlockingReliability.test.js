"use strict";

// Independent route and compatibility coverage for Block Leaving. The mock
// game mirrors upstream Bondage Club master (ChatRoom.js, KeybindingDefaults.js):
// - ChatRoomCanLeave gates the Exit button, ChatRoomAttemptLeave and
//   ChatRoomProcessSlowLeave (called every ChatRoomRun).
// - ChatRoomAttemptLeave is called by the Exit menu action and directly by the
//   "chatroom_leave" keybinding (Shift+Escape).
// - ChatRoomLeave clears the room and is also called by server kicks, Safeword
//   relocation, leash relocation and forced room changes.
// Tests prove SUB routes are stopped before ChatRoomLeave runs, forced exits
// still work, and a pre-existing BCX-style hook chain is preserved.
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

const OFF = { blockLeaving: false, blockWardrobe: false, blockPlayerInteraction: false, blockSelf: false };
const ON = { blockLeaving: true, blockWardrobe: false, blockPlayerInteraction: false, blockSelf: false };

function createEnv() {
  const doc = new FakeDocument();
  const button = doc.createElement("button");
  button.id = "chat-room-menu-Exit";
  button.className = "blank-button button chat-room-top-menu-btn";
  button.style.background = "original-background";
  doc.body.appendChild(button);

  const hookApi = createModApi();
  const window = { console: silentConsole, document: doc };
  window.window = window;
  window.PuppetClientInterfaceControlShared = {
    isLeavingBlocked: state => !!(state && state.blockLeaving === true)
  };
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
  const controller = window.PuppetClientInterfaceLeaving.create({ modApi: hookApi.api });

  // Mock Bondage Club room state machine mirroring upstream master.
  const game = {
    left: 0,
    slowTimer: 0,
    slowStarted: 0,
    slowCancelled: 0,
    now: 1000
  };
  const base = {
    canLeave: () => true,
    leave: () => {
      game.left += 1;
      game.slowTimer = 0;
      return "left";
    },
    attemptLeave: () => {
      if (!hookApi.invoke("ChatRoomCanLeave", base.canLeave, [])) return "blocked";
      if (game.slowTimer !== 0) {
        game.slowTimer = 0;
        game.slowCancelled += 1;
        return "slow-cancelled";
      }
      if (game.now >= game.slowTimer) {
        game.slowTimer = game.now + 5000;
        game.slowStarted += 1;
        return "slow-started";
      }
      return "slow-started";
    },
    slowProcess: () => {
      if (game.slowTimer === 0) return "idle";
      if (!hookApi.invoke("ChatRoomCanLeave", base.canLeave, [])) {
        game.slowTimer = 0;
        game.slowCancelled += 1;
        return "interrupted";
      }
      if (game.now > game.slowTimer) {
        base.leave();
        return "left";
      }
      return "waiting";
    },
    menuPerformAction: action => {
      if (action === "Exit") {
        hookApi.invoke("ChatRoomAttemptLeave", base.attemptLeave, []);
        return "exit";
      }
      return "menu:" + action;
    },
    topMenuSync: () => "synced"
  };

  function menuAction(action) {
    return hookApi.invoke("ChatRoomMenuPerformAction", base.menuPerformAction, [action, {}]);
  }
  function attemptLeave() {
    return hookApi.invoke("ChatRoomAttemptLeave", base.attemptLeave, []);
  }
  function slowProcess() {
    return base.slowProcess();
  }
  function canLeave() {
    return hookApi.invoke("ChatRoomCanLeave", base.canLeave, []);
  }
  function topMenuSync() {
    return hookApi.invoke("ChatRoomTopMenuSync", base.topMenuSync, []);
  }

  return { doc, button, hookApi, window, controller, markerOptions, game, base, menuAction, attemptLeave, slowProcess, canLeave, topMenuSync };
}

test("SUB-initiated leave routes are stopped before ChatRoomLeave runs while blocked", () => {
  const env = createEnv();
  const { controller, game, menuAction, attemptLeave, canLeave, hookApi } = env;
  controller.apply(ON);

  assert.equal(canLeave(), false, "ChatRoomCanLeave reports blocked");
  assert.equal(menuAction("Exit"), false, "top-menu Exit action is consumed");
  assert.equal(attemptLeave(), false, "keybinding/direct ChatRoomAttemptLeave is consumed");
  assert.equal(game.left, 0, "ChatRoomLeave never runs");
  assert.equal(game.slowStarted, 0, "slow leave never starts");
  assert.equal(hookApi.count("ChatRoomLeave"), 0, "ChatRoomLeave is not hooked so forced exits stay possible");
});

test("an already pending slow leave is interrupted on the next room frame and cannot complete", () => {
  const env = createEnv();
  const { controller, game, slowProcess, attemptLeave, menuAction } = env;

  // Slow leave starts before the restriction is enabled.
  assert.equal(attemptLeave(), "slow-started");
  assert.equal(game.slowStarted, 1);
  assert.equal(game.left, 0);
  controller.apply(ON);

  // Even after the slow timer expires, ChatRoomProcessSlowLeave checks
  // ChatRoomCanLeave first and cancels instead of leaving.
  game.now += 60000;
  assert.equal(slowProcess(), "interrupted");
  assert.equal(game.slowTimer, 0);
  assert.equal(game.slowCancelled, 1);
  assert.equal(game.left, 0);
  assert.equal(menuAction("Exit"), false);
  assert.equal(game.left, 0);
});

test("unrelated room menu actions still run while leaving is blocked", () => {
  const env = createEnv();
  const { controller, menuAction } = env;
  controller.apply(ON);
  assert.equal(menuAction("Kneel"), "menu:Kneel");
  assert.equal(menuAction("Dress"), "menu:Dress");
  assert.equal(menuAction("Icons"), "menu:Icons");
  assert.equal(menuAction(undefined), "menu:undefined");
});

test("disabling restores normal leaving, slow leave completion and the keybinding route", () => {
  const env = createEnv();
  const { controller, game, menuAction, attemptLeave, slowProcess, canLeave } = env;
  controller.apply(ON);
  assert.equal(menuAction("Exit"), false);
  assert.equal(attemptLeave(), false);
  assert.equal(game.left, 0);

  controller.apply(OFF);
  assert.equal(canLeave(), true);
  assert.equal(menuAction("Exit"), "exit");
  assert.equal(game.slowStarted, 1, "Exit starts a normal slow leave again");
  assert.equal(game.left, 0);

  // Slow leave completes once its timer expires and the block stays off.
  game.now += 60000;
  assert.equal(slowProcess(), "left");
  assert.equal(game.left, 1);

  // Keybinding route leaves immediately when not slowed.
  game.slowTimer = 0;
  controller.apply(ON);
  controller.apply(OFF);
  assert.equal(attemptLeave(), "slow-started");
  game.slowTimer = 0;
});

test("forced exits (server kick, Safeword, leash/BCX relocation) still call ChatRoomLeave while blocked", () => {
  const env = createEnv();
  const { controller, game, base } = env;
  controller.apply(ON);
  assert.equal(game.left, 0);

  // Server kick / invalid room / Safeword / forced relocation paths call
  // ChatRoomLeave directly and are intentionally not intercepted.
  assert.equal(base.leave(), "left");
  assert.equal(base.leave(), "left");
  assert.equal(game.left, 2);
  assert.equal(base.canLeave(), true, "the base game function is unchanged");
});

test("pre-existing BCX-style ChatRoomCanLeave and ChatRoomTopMenuSync hooks are preserved", () => {
  const env = createEnv();
  const { controller, button, doc, hookApi, canLeave, topMenuSync, game } = env;

  let bcxCanLeaveCalls = 0;
  let bcxSyncCalls = 0;
  const removeBcxCanLeave = hookApi.api.hookFunction("ChatRoomCanLeave", 6, (args, next) => {
    bcxCanLeaveCalls += 1;
    return next(args);
  });
  const removeBcxSync = hookApi.api.hookFunction("ChatRoomTopMenuSync", 6, (args, next) => {
    bcxSyncCalls += 1;
    const result = next(args);
    if (button.getAttribute("data-bcx-block-leaving-room") !== "true") {
      button.setAttribute("data-bcx-block-leaving-room", "true");
    }
    return result;
  });

  controller.apply(ON);
  assert.deepEqual(hookApi.listFor("ChatRoomCanLeave").map(hook => hook.priority), [100, 6]);
  assert.deepEqual(hookApi.listFor("ChatRoomTopMenuSync").map(hook => hook.priority), [6, 0]);

  // Our priority-100 gate stops blocked leaves before the BCX hook runs.
  assert.equal(canLeave(), false);
  assert.equal(bcxCanLeaveCalls, 0);

  // Both top-menu hooks still run: BCX adds its attribute and Puppet Client
  // adds its own data attribute without overwriting BCX's.
  assert.equal(topMenuSync(), "synced");
  assert.equal(bcxSyncCalls, 1);
  assert.equal(button.getAttribute("data-bcx-block-leaving-room"), "true");
  assert.equal(button.getAttribute("data-pc-interface-blocked"), "true");

  controller.apply(OFF);
  assert.equal(hookApi.count("ChatRoomCanLeave"), 1, "only Puppet Client's hook is removed");
  assert.equal(hookApi.count("ChatRoomTopMenuSync"), 1);
  assert.equal(canLeave(), true);
  assert.equal(bcxCanLeaveCalls, 1, "BCX hook keeps working after disable");
  assert.equal(button.getAttribute("data-pc-interface-blocked"), null);
  assert.equal(button.getAttribute("data-bcx-block-leaving-room"), "true");
  assert.equal(doc.getElementById("pc-interface-leaving-style"), null);
  assert.equal(game.left, 0);

  removeBcxCanLeave();
  removeBcxSync();
});

test("repeated enable/disable cycles keep one hook set and truthful button marking", () => {
  const env = createEnv();
  const { controller, button, doc, hookApi, markerOptions } = env;

  controller.apply(ON);
  controller.apply(ON);
  assert.equal(hookApi.count(), 4);
  assert.equal(button.getAttribute("data-pc-interface-blocked"), "true");
  assert.ok(doc.getElementById("pc-interface-leaving-style"));

  controller.apply(OFF);
  controller.apply(OFF);
  assert.equal(hookApi.count(), 0);
  assert.equal(button.getAttribute("data-pc-interface-blocked"), null);
  assert.equal(doc.getElementById("pc-interface-leaving-style"), null);

  controller.apply(ON);
  assert.equal(hookApi.count(), 4);
  assert.equal(button.getAttribute("data-pc-interface-blocked"), "true");
  assert.ok(doc.getElementById("pc-interface-leaving-style"));
  assert.equal(markerOptions.length, 1, "one shared marker instance is reused across cycles");
  assert.equal(markerOptions[0].variant, "leaving");
  assert.equal(markerOptions[0].styleText, undefined);
});
