"use strict";

// Focused coverage for the Interface Control Block Wardrobe controller.
// Verifies the real Bondage Club wardrobe and Change Clothes call pathways are
// blocked only while active and only for the SUB's own character, the
// wardrobe button uses the shared blocked-button style and is re-tagged when
// rebuilt, already-open Wardrobe/Appearance screens are closed, BCX-style
// hooks chain cleanly, Block Wardrobe coexists with Block Player Interaction
// on the shared appearance pathway, and hooks/styles/attributes are fully
// removed on disable/destroy.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const root = path.resolve(__dirname, "..");
const read = relative => fs.readFileSync(path.join(root, relative), "utf8");
const wardrobeSource = read("Features/Executors/Interface-Control-Wardrobe.js");
const markerSource = read("Features/Interface-Control-Marker.js");
const silentConsole = { info() {}, warn() {}, error() {}, log() {} };

const HOOK_PATHS = [
  "Player.CanChangeClothesOn",
  "ChatRoomMenuPerformAction",
  "ChatRoomOpenWardrobeScreen",
  "ChatRoomAppearanceLoadCharacter",
  "CharacterAppearanceLoadCharacter",
  "CharacterAppearanceWardrobeLoad",
  "WardrobeOpenCharacter",
  "WardrobeLoad",
  "WardrobeRun",
  "CharacterAppearanceReady",
  "ChatRoomTopMenuSync"
];
const EXPECTED_HOOKS = HOOK_PATHS.length;

class FakeElement {
  constructor(tag, document) {
    this.tagName = String(tag || "").toUpperCase();
    this.ownerDocument = document;
    this.parentNode = null;
    this.attributes = {};
    this.children = [];
    this.textContent = "";
    this._id = "";
  }
  get id() { return this._id; }
  set id(value) {
    const doc = this.ownerDocument;
    if (doc && doc.elements.get(this._id) === this) doc.elements.delete(this._id);
    this._id = String(value || "");
    if (doc && this._id && this.parentNode) doc.elements.set(this._id, this);
  }
  setAttribute(name, value) {
    const key = String(name);
    this.attributes[key] = String(value);
    if (key === "id") this.id = value;
  }
  getAttribute(name) {
    const key = String(name);
    return Object.prototype.hasOwnProperty.call(this.attributes, key)
      ? this.attributes[key] : null;
  }
  hasAttribute(name) { return this.getAttribute(name) !== null; }
  removeAttribute(name) {
    delete this.attributes[String(name)];
  }
  appendChild(child) {
    if (!child) return child;
    if (child.parentNode) child.parentNode.removeChild(child);
    child.parentNode = this;
    this.children.push(child);
    if (child.id && this.ownerDocument) this.ownerDocument.elements.set(child.id, child);
    return child;
  }
  removeChild(child) {
    const index = this.children.indexOf(child);
    if (index >= 0) this.children.splice(index, 1);
    if (child) child.parentNode = null;
    if (child && child.id && this.ownerDocument &&
        this.ownerDocument.elements.get(child.id) === child) {
      this.ownerDocument.elements.delete(child.id);
    }
    return child;
  }
  remove() {
    if (this.parentNode) this.parentNode.removeChild(this);
    else if (this.ownerDocument && this.id &&
        this.ownerDocument.elements.get(this.id) === this) {
      this.ownerDocument.elements.delete(this.id);
    }
  }
}

class FakeDocument {
  constructor() {
    this.elements = new Map();
    this.head = new FakeElement("head", this);
    this.body = new FakeElement("body", this);
    this.documentElement = new FakeElement("html", this);
    this.documentElement.appendChild(this.head);
    this.documentElement.appendChild(this.body);
  }
  createElement(tag) { return new FakeElement(tag, this); }
  getElementById(id) { return this.elements.get(String(id)) || null; }
  addButton(id, className) {
    const button = this.createElement("button");
    button.setAttribute("id", id);
    if (className) button.className = className;
    this.body.appendChild(button);
    this.elements.set(id, button);
    return button;
  }
  removeButton(button) {
    if (button && button.parentNode) button.parentNode.removeChild(button);
    if (button && this.elements.get(button.id) === button) this.elements.delete(button.id);
  }
}

function createEnv(options = {}) {
  const doc = new FakeDocument();
  const hooks = new Map();
  let nextHookId = 0;
  const originals = new Map();
  const markerOptions = [];
  const calls = {
    chatRoomWardrobe: 0,
    appearanceWardrobe: 0,
    wardrobeOpen: 0,
    wardrobeLoad: 0,
    wardrobeRun: 0,
    topMenuSync: 0,
    wardrobeExit: 0,
    canChangeClothesOn: 0,
    menuAction: 0,
    lastMenuAction: null,
    chatAppearance: 0,
    appearanceLoad: 0,
    appearanceReady: 0,
    appearanceExit: 0,
    lastAppearanceExit: null
  };

  function hookList(name) {
    return hooks.get(name) || [];
  }
  function invoke(name, args, receiver) {
    const list = hookList(name)
      .slice()
      .sort((left, right) => right.priority - left.priority);
    let index = 0;
    const next = nextArgs => {
      if (index < list.length) {
        const entry = list[index];
        index += 1;
        return entry.callback(nextArgs, next);
      }
      const original = originals.get(name);
      return original ? original.apply(receiver || window, nextArgs || []) : undefined;
    };
    return next(args);
  }
  function install(name, original) {
    originals.set(name, original);
    const parts = String(name).split(".");
    const key = parts.pop();
    let target = window;
    for (const part of parts) target = target[part];
    target[key] = function (...args) {
      return invoke(name, args, this === undefined ? window : this);
    };
  }

  const window = {
    console: silentConsole,
    document: doc,
    CurrentScreen: "ChatRoom",
    Promise,
    WardrobeExit() {
      calls.wardrobeExit += 1;
      window.CurrentScreen = "ChatRoom";
    }
  };
  window.window = window;

  const other = { ID: 1, MemberNumber: 2002, IsPlayer() { return false; } };
  const player = { ID: 0, MemberNumber: 1001, IsPlayer() { return true; } };
  window.Player = player;
  window.CharacterAppearanceSelection = player;
  window.CharacterAppearanceExit = character => {
    calls.appearanceExit += 1;
    calls.lastAppearanceExit = character;
    window.CurrentScreen = "ChatRoom";
  };

  install("Player.CanChangeClothesOn", function () {
    calls.canChangeClothesOn += 1;
    return true;
  });
  player.CanChangeOwnClothes = function () {
    return this.CanChangeClothesOn(this);
  };
  install("ChatRoomMenuPerformAction", action => {
    calls.menuAction += 1;
    calls.lastMenuAction = action;
    return "menu:" + action;
  });
  install("ChatRoomOpenWardrobeScreen", () => {
    calls.chatRoomWardrobe += 1;
    return "chatroom-opened";
  });
  install("ChatRoomAppearanceLoadCharacter", () => {
    calls.chatAppearance += 1;
    return "chat-appearance-opened";
  });
  install("CharacterAppearanceLoadCharacter", () => {
    calls.appearanceLoad += 1;
    return "appearance-loaded";
  });
  install("CharacterAppearanceWardrobeLoad", () => {
    calls.appearanceWardrobe += 1;
    return "appearance-opened";
  });
  install("WardrobeOpenCharacter", () => {
    calls.wardrobeOpen += 1;
    return Promise.resolve("wardrobe-opened");
  });
  install("WardrobeLoad", () => {
    calls.wardrobeLoad += 1;
    return Promise.resolve("wardrobe-loaded");
  });
  install("WardrobeRun", () => {
    calls.wardrobeRun += 1;
    return "wardrobe-ran";
  });
  install("CharacterAppearanceReady", () => {
    calls.appearanceReady += 1;
    return "appearance-ready";
  });
  install("ChatRoomTopMenuSync", () => {
    calls.topMenuSync += 1;
    return "synced";
  });

  const modApi = {
    hookFunction(name, priority, callback) {
      const id = ++nextHookId;
      const list = hookList(name);
      list.push({ id, priority, callback });
      hooks.set(name, list);
      return () => {
        const current = hookList(name);
        hooks.set(name, current.filter(entry => entry.id !== id));
      };
    }
  };

  const context = vm.createContext({
    window,
    console: silentConsole,
    document: doc,
    Promise,
    JSON,
    Object,
    Math,
    Date
  });
  for (const relative of ["Features/Interface-Control-Shared.js", "Features/Interface-Control-Marker.js"]) {
    vm.runInContext(read(relative), context, { filename: relative });
  }
  const realMarker = window.PuppetClientInterfaceMarker;
  window.PuppetClientInterfaceMarker = Object.freeze({
    create(opts) {
      markerOptions.push(opts);
      return realMarker.create(opts);
    }
  });
  vm.runInContext(read("Features/Executors/Interface-Control-Wardrobe.js"), context, {
    filename: "Features/Executors/Interface-Control-Wardrobe.js"
  });
  if (options.interaction) {
    vm.runInContext(read("Features/Executors/Interface-Control-Interaction.js"), context, {
      filename: "Features/Executors/Interface-Control-Interaction.js"
    });
  }

  function hookCount(name) {
    return hookList(name).length;
  }
  function totalHooks() {
    let total = 0;
    for (const list of hooks.values()) total += list.length;
    return total;
  }
  function styles() {
    return doc.documentElement.children
      .flatMap(node => node.children || [])
      .filter(node => node.tagName === "STYLE" && node.id === "pc-interface-wardrobe-style");
  }

  return {
    window, doc, modApi, calls, hookCount, totalHooks, styles, markerOptions,
    shared: window.PuppetClientInterfaceControlShared,
    player, other
  };
}

const OFF = Object.freeze({
  blockLeaving: false,
  blockWardrobe: false,
  blockPlayerInteraction: false,
  blockSelf: false
});
const ON = Object.freeze({
  blockLeaving: false,
  blockWardrobe: true,
  blockPlayerInteraction: false,
  blockSelf: false
});

test("Block Wardrobe controller requires the Mod SDK and returns apply/destroy", () => {
  const env = createEnv();
  const factory = env.window.PuppetClientInterfaceWardrobe;
  assert.ok(factory && typeof factory.create === "function", "controller factory is registered");
  assert.throws(() => factory.create(), /Mod SDK is unavailable/);
  assert.throws(() => factory.create({ modApi: {} }), /Mod SDK is unavailable/);
  const controller = factory.create({ modApi: env.modApi });
  assert.equal(typeof controller.apply, "function");
  assert.equal(typeof controller.destroy, "function");
});

test("inactive state installs no hooks, styles or button markers and leaves every pathway working", async () => {
  const env = createEnv();
  const button = env.doc.addButton("chat-room-menu-Dress", "button chat-room-top-menu-btn");
  const controller = env.window.PuppetClientInterfaceWardrobe.create({ modApi: env.modApi });

  controller.apply(env.shared.defaults());

  assert.equal(env.totalHooks(), 0, "no hooks while the restriction is off");
  assert.equal(env.styles().length, 0, "no style node while the restriction is off");
  assert.equal(button.getAttribute("data-pc-interface-blocked"), null, "button is not marked");
  assert.equal(env.window.Player.CanChangeClothesOn(env.window.Player), true);
  assert.equal(env.window.Player.CanChangeOwnClothes(), true);
  assert.equal(env.window.ChatRoomMenuPerformAction("Dress"), "menu:Dress");
  assert.equal(env.window.ChatRoomOpenWardrobeScreen(), "chatroom-opened");
  assert.equal(env.window.ChatRoomAppearanceLoadCharacter(env.window.Player), "chat-appearance-opened");
  assert.equal(env.window.CharacterAppearanceLoadCharacter(env.window.Player), "appearance-loaded");
  assert.equal(env.window.CharacterAppearanceWardrobeLoad(), "appearance-opened");
  assert.equal(await env.window.WardrobeOpenCharacter(), "wardrobe-opened");
  assert.equal(await env.window.WardrobeLoad(), "wardrobe-loaded");
  assert.equal(env.window.WardrobeRun(), "wardrobe-ran");
  assert.equal(env.window.CharacterAppearanceReady(env.window.Player), "appearance-ready");
  assert.equal(env.calls.canChangeClothesOn, 2);
  assert.equal(env.calls.menuAction, 1);
  assert.equal(env.calls.chatRoomWardrobe, 1);
  assert.equal(env.calls.chatAppearance, 1);
  assert.equal(env.calls.appearanceLoad, 1);
  assert.equal(env.calls.appearanceWardrobe, 1);
  assert.equal(env.calls.wardrobeOpen, 1);
  assert.equal(env.calls.wardrobeLoad, 1);
  assert.equal(env.calls.wardrobeRun, 1);
  assert.equal(env.calls.appearanceReady, 1);
});

test("enabled state blocks the wardrobe and Change Clothes pathways for the SUB only", async () => {
  const env = createEnv();
  const controller = env.window.PuppetClientInterfaceWardrobe.create({ modApi: env.modApi });

  controller.apply(ON);

  for (const hookPath of HOOK_PATHS) {
    assert.equal(env.hookCount(hookPath), 1, hookPath + " hook is installed once");
  }
  assert.equal(env.totalHooks(), EXPECTED_HOOKS);

  // BC's own clothes-change permission gate is blocked for self only.
  assert.equal(env.window.Player.CanChangeClothesOn(env.window.Player), false);
  assert.equal(env.window.Player.CanChangeOwnClothes(), false);
  assert.equal(env.calls.canChangeClothesOn, 0, "BC's clothes permission check never runs for self");
  assert.equal(env.window.Player.CanChangeClothesOn(env.other), true);
  assert.equal(env.calls.canChangeClothesOn, 1, "changing another character's clothes stays available");

  // The top-menu Dress action is stopped, unrelated actions still run.
  assert.notEqual(env.window.ChatRoomMenuPerformAction("Dress"), "menu:Dress");
  assert.equal(env.calls.menuAction, 0);
  assert.equal(env.window.ChatRoomMenuPerformAction("Exit"), "menu:Exit");
  assert.equal(env.calls.menuAction, 1);

  // Chat-room wardrobe handler and appearance editor entry.
  assert.notEqual(env.window.ChatRoomOpenWardrobeScreen(), "chatroom-opened");
  assert.equal(env.calls.chatRoomWardrobe, 0, "chat-room Wardrobe handler never runs");
  assert.notEqual(env.window.ChatRoomAppearanceLoadCharacter(env.window.Player), "chat-appearance-opened");
  assert.equal(env.calls.chatAppearance, 0, "self appearance editor is never opened from the chat room");
  assert.equal(env.window.ChatRoomAppearanceLoadCharacter(env.other), "chat-appearance-opened");
  assert.equal(env.calls.chatAppearance, 1, "other characters stay available under Block Wardrobe");

  // Underlying Appearance screen loader for Change Clothes.
  assert.notEqual(env.window.CharacterAppearanceLoadCharacter(env.window.Player), "appearance-loaded");
  assert.equal(env.calls.appearanceLoad, 0, "Appearance screen loader never runs for the SUB");
  assert.equal(env.window.CharacterAppearanceLoadCharacter(env.other), "appearance-loaded");
  assert.equal(env.calls.appearanceLoad, 1);

  // Appearance screen Wardrobe button and Wardrobe screen transitions.
  assert.notEqual(env.window.CharacterAppearanceWardrobeLoad(), "appearance-opened");
  assert.equal(env.calls.appearanceWardrobe, 0);
  assert.notEqual(await env.window.WardrobeOpenCharacter(), "wardrobe-opened");
  assert.equal(env.calls.wardrobeOpen, 0);
  assert.notEqual(await env.window.WardrobeLoad(), "wardrobe-loaded");
  assert.equal(env.calls.wardrobeLoad, 0);

  // Final guard for an already-open Appearance editor (Accept).
  assert.notEqual(env.window.CharacterAppearanceReady(env.window.Player), "appearance-ready");
  assert.equal(env.calls.appearanceReady, 0, "SUB cannot commit appearance changes");
  assert.equal(env.window.CharacterAppearanceReady(env.other), "appearance-ready");
  assert.equal(env.calls.appearanceReady, 1, "other-character appearance approval stays available");
});

test("an already-open Appearance editor for the SUB is closed on enable and cannot commit changes", () => {
  const env = createEnv();
  env.window.CurrentScreen = "Appearance";
  env.window.CharacterAppearanceSelection = env.window.Player;
  const controller = env.window.PuppetClientInterfaceWardrobe.create({ modApi: env.modApi });

  controller.apply(ON);

  assert.equal(env.calls.appearanceExit, 1, "CharacterAppearanceExit is called on enable");
  assert.equal(env.calls.lastAppearanceExit, env.window.Player);
  assert.equal(env.window.CurrentScreen, "ChatRoom");

  // If some pathway re-enters the Appearance screen, Accept is blocked and the
  // editor exits without saving.
  env.window.CurrentScreen = "Appearance";
  env.window.CharacterAppearanceSelection = env.window.Player;
  assert.notEqual(env.window.CharacterAppearanceReady(env.window.Player), "appearance-ready");
  assert.equal(env.calls.appearanceReady, 0);
  assert.equal(env.calls.appearanceExit, 2);
  assert.equal(env.window.CurrentScreen, "ChatRoom");

  // Another character's appearance editor is not touched by Block Wardrobe.
  env.window.CurrentScreen = "Appearance";
  env.window.CharacterAppearanceSelection = env.other;
  assert.equal(env.window.CharacterAppearanceReady(env.other), "appearance-ready");
  assert.equal(env.calls.appearanceReady, 1);
  assert.equal(env.calls.appearanceExit, 2);

  // Enabling while editing another character does not close that editor.
  const otherEnv = createEnv();
  otherEnv.window.CurrentScreen = "Appearance";
  otherEnv.window.CharacterAppearanceSelection = otherEnv.other;
  const otherController = otherEnv.window.PuppetClientInterfaceWardrobe.create({ modApi: otherEnv.modApi });
  otherController.apply(ON);
  assert.equal(otherEnv.calls.appearanceExit, 0);
  assert.equal(otherEnv.window.CurrentScreen, "Appearance");
});

test("room-menu wardrobe button uses the shared blocked style and is re-tagged after every rebuild", () => {
  const env = createEnv();
  const first = env.doc.addButton("chat-room-menu-Dress", "button chat-room-top-menu-btn");
  first.setAttribute("data-color", "Default");
  const controller = env.window.PuppetClientInterfaceWardrobe.create({ modApi: env.modApi });

  controller.apply(ON);

  assert.equal(env.markerOptions.length, 1);
  const markerOptions = env.markerOptions[0];
  assert.equal(markerOptions.variant, "wardrobe", "the shared wardrobe variant is requested");
  assert.equal(markerOptions.styleId, "pc-interface-wardrobe-style");
  assert.equal(markerOptions.buttonId, "chat-room-menu-Dress");
  assert.equal(markerOptions.attribute, "data-pc-interface-blocked");
  assert.equal(Object.prototype.hasOwnProperty.call(markerOptions, "styleText"), false,
    "the controller no longer passes a local solid-colour stylesheet");

  assert.equal(first.getAttribute("data-pc-interface-blocked"), "true", "existing button is marked");
  assert.equal(first.getAttribute("data-color"), "Default", "BC's own attributes stay untouched");
  assert.equal(first.className, "button chat-room-top-menu-btn", "BC's own classes stay untouched");
  const styleNodes = env.styles();
  assert.equal(styleNodes.length, 1, "one scoped style node is injected");
  const css = styleNodes[0].textContent;
  assert.match(css, /#chat-room-menu-Dress\[data-pc-interface-blocked="true"\]/);
  assert.match(css, /box-shadow:/, "the shared translucent tint is applied through box-shadow");
  assert.equal(/background\s*:/.test(css), false, "the original button background is preserved");
  assert.equal(/linear-gradient/.test(css), false, "the shared style does not replace BC gradients");
  assert.equal(env.totalHooks(), EXPECTED_HOOKS);

  // The game rebuilds the top menu (old button removed, new button created).
  env.doc.removeButton(first);
  const second = env.doc.addButton("chat-room-menu-Dress", "button chat-room-top-menu-btn");
  assert.equal(second.getAttribute("data-pc-interface-blocked"), null);

  env.window.ChatRoomTopMenuSync();

  assert.equal(second.getAttribute("data-pc-interface-blocked"), "true", "recreated button is re-tagged");
  assert.equal(env.styles().length, 1, "style node is reused, not duplicated");
  assert.equal(env.calls.topMenuSync, 1, "the game's top-menu sync still runs");
});

test("an already open Wardrobe screen is closed when the block becomes active", () => {
  const env = createEnv();
  const controller = env.window.PuppetClientInterfaceWardrobe.create({ modApi: env.modApi });
  env.window.CurrentScreen = "Wardrobe";

  controller.apply(ON);

  assert.equal(env.calls.wardrobeExit, 1, "WardrobeExit is called once on enable");
  assert.equal(env.window.CurrentScreen, "ChatRoom");

  // If some pathway re-enters the Wardrobe screen, WardrobeRun closes it
  // without running the Wardrobe screen's own run handler.
  env.window.CurrentScreen = "Wardrobe";
  env.window.WardrobeRun();
  assert.equal(env.calls.wardrobeExit, 2);
  assert.equal(env.calls.wardrobeRun, 0, "WardrobeRun original never runs while blocked");
  assert.equal(env.window.CurrentScreen, "ChatRoom");

  // Once outside the Wardrobe screen the normal run handler is left alone.
  env.window.WardrobeRun();
  assert.equal(env.calls.wardrobeRun, 1);
});

test("closing a Wardrobe preview overlay that returns to Appearance also closes the self Appearance editor", () => {
  const env = createEnv();
  let previewOpen = true;
  let exitCalls = 0;
  env.window.WardrobeExit = () => {
    exitCalls += 1;
    if (previewOpen) {
      previewOpen = false;
      return;
    }
    env.window.CurrentScreen = "Appearance";
    env.window.CharacterAppearanceSelection = env.window.Player;
  };
  env.window.CurrentScreen = "Wardrobe";
  env.window.WardrobeSelection = env.window.Player;
  env.window.CharacterAppearanceSelection = env.window.Player;
  const controller = env.window.PuppetClientInterfaceWardrobe.create({ modApi: env.modApi });

  controller.apply(ON);

  assert.equal(exitCalls, 2, "preview dismissal and wardrobe exit complete in one enable pass");
  assert.equal(env.calls.appearanceExit, 1, "self Appearance editor closes after returning to Appearance");
  assert.equal(env.calls.lastAppearanceExit, env.window.Player);
  assert.equal(env.window.CurrentScreen, "ChatRoom");

  // A blocked pathway that reopens Wardrobe with a preview also returns to
  // Appearance and closes the self editor inside the WardrobeRun hook.
  previewOpen = true;
  exitCalls = 0;
  env.window.CurrentScreen = "Wardrobe";
  assert.equal(env.window.WardrobeRun(), undefined);
  assert.equal(exitCalls, 2);
  assert.equal(env.calls.appearanceExit, 2);
  assert.equal(env.calls.wardrobeRun, 0, "WardrobeRun original still never runs while blocked");
  assert.equal(env.window.CurrentScreen, "ChatRoom");
});

test("repeated apply is idempotent and does not duplicate hooks or styles", () => {
  const env = createEnv();
  env.doc.addButton("chat-room-menu-Dress");
  const controller = env.window.PuppetClientInterfaceWardrobe.create({ modApi: env.modApi });

  controller.apply(ON);
  controller.apply({ ...ON });
  controller.apply({ blockLeaving: true, blockWardrobe: true, blockPlayerInteraction: true, blockSelf: true });

  assert.equal(env.hookCount("ChatRoomOpenWardrobeScreen"), 1);
  assert.equal(env.hookCount("CharacterAppearanceLoadCharacter"), 1);
  assert.equal(env.hookCount("ChatRoomTopMenuSync"), 1);
  assert.equal(env.totalHooks(), EXPECTED_HOOKS, "no duplicate hooks");
  assert.equal(env.styles().length, 1, "no duplicate style nodes");

  // Unrelated toggle changes keep wardrobe blocking stable.
  const button = env.doc.getElementById("chat-room-menu-Dress");
  controller.apply({ blockLeaving: true, blockWardrobe: true, blockPlayerInteraction: true, blockSelf: true });
  assert.equal(button.getAttribute("data-pc-interface-blocked"), "true");
  assert.equal(env.totalHooks(), EXPECTED_HOOKS);
  assert.equal(env.markerOptions.length, 1, "marker helper is created once per controller");
});

test("disable immediately restores normal wardrobe and Change Clothes behaviour and removes hooks, style and marker", async () => {
  const env = createEnv();
  const button = env.doc.addButton("chat-room-menu-Dress", "button chat-room-top-menu-btn");
  const controller = env.window.PuppetClientInterfaceWardrobe.create({ modApi: env.modApi });

  controller.apply(ON);
  assert.equal(env.totalHooks(), EXPECTED_HOOKS);
  assert.equal(env.styles().length, 1);
  assert.equal(button.getAttribute("data-pc-interface-blocked"), "true");

  controller.apply({ ...ON, blockWardrobe: false });

  assert.equal(env.totalHooks(), 0, "all hooks are removed");
  assert.equal(env.styles().length, 0, "style node is removed");
  assert.equal(button.getAttribute("data-pc-interface-blocked"), null, "blocked marker is removed");
  assert.equal(env.window.Player.CanChangeClothesOn(env.window.Player), true);
  assert.equal(env.window.Player.CanChangeOwnClothes(), true);
  assert.equal(env.window.ChatRoomMenuPerformAction("Dress"), "menu:Dress");
  assert.equal(env.window.ChatRoomOpenWardrobeScreen(), "chatroom-opened");
  assert.equal(env.window.ChatRoomAppearanceLoadCharacter(env.window.Player), "chat-appearance-opened");
  assert.equal(env.window.CharacterAppearanceLoadCharacter(env.window.Player), "appearance-loaded");
  assert.equal(env.window.CharacterAppearanceWardrobeLoad(), "appearance-opened");
  assert.equal(await env.window.WardrobeOpenCharacter(), "wardrobe-opened");
  assert.equal(await env.window.WardrobeLoad(), "wardrobe-loaded");
  assert.equal(env.window.WardrobeRun(), "wardrobe-ran");
  assert.equal(env.window.CharacterAppearanceReady(env.window.Player), "appearance-ready");
  assert.equal(env.calls.canChangeClothesOn, 2);
  assert.equal(env.calls.menuAction, 1);
  assert.equal(env.calls.chatRoomWardrobe, 1);
  assert.equal(env.calls.chatAppearance, 1);
  assert.equal(env.calls.appearanceLoad, 1);
  assert.equal(env.calls.appearanceWardrobe, 1);
  assert.equal(env.calls.wardrobeOpen, 1);
  assert.equal(env.calls.wardrobeLoad, 1);
  assert.equal(env.calls.wardrobeRun, 1);
  assert.equal(env.calls.appearanceReady, 1);
});

test("disable then re-enable installs exactly one hook set and one style node", () => {
  const env = createEnv();
  const button = env.doc.addButton("chat-room-menu-Dress");
  const controller = env.window.PuppetClientInterfaceWardrobe.create({ modApi: env.modApi });

  controller.apply(ON);
  controller.apply(OFF);
  controller.apply(ON);

  assert.equal(env.totalHooks(), EXPECTED_HOOKS, "re-enable does not stack hooks");
  for (const hookPath of HOOK_PATHS) {
    assert.equal(env.hookCount(hookPath), 1, hookPath + " stays installed once");
  }
  assert.equal(env.styles().length, 1, "re-enable does not stack style nodes");
  assert.equal(button.getAttribute("data-pc-interface-blocked"), "true");
  assert.equal(env.window.Player.CanChangeClothesOn(env.window.Player), false);
  assert.notEqual(env.window.ChatRoomOpenWardrobeScreen(), "chatroom-opened");
  assert.notEqual(env.window.ChatRoomAppearanceLoadCharacter(env.window.Player), "chat-appearance-opened");
  assert.notEqual(env.window.CharacterAppearanceLoadCharacter(env.window.Player), "appearance-loaded");
  assert.equal(env.calls.chatRoomWardrobe, 0);
  assert.equal(env.calls.chatAppearance, 0);
  assert.equal(env.calls.appearanceLoad, 0);
});

test("destroy cleans everything and rejects later apply calls like the other controllers", () => {
  const env = createEnv();
  const button = env.doc.addButton("chat-room-menu-Dress");
  const controller = env.window.PuppetClientInterfaceWardrobe.create({ modApi: env.modApi });

  controller.apply(ON);
  controller.destroy();
  controller.destroy();

  assert.equal(env.totalHooks(), 0);
  assert.equal(env.styles().length, 0);
  assert.equal(button.getAttribute("data-pc-interface-blocked"), null);
  assert.equal(env.window.Player.CanChangeOwnClothes(), true);
  assert.equal(env.window.ChatRoomOpenWardrobeScreen(), "chatroom-opened");
  assert.equal(env.window.ChatRoomAppearanceLoadCharacter(env.window.Player), "chat-appearance-opened");
  assert.equal(env.window.CharacterAppearanceLoadCharacter(env.window.Player), "appearance-loaded");

  assert.throws(() => controller.apply(ON), /destroyed/);
  assert.equal(env.totalHooks(), 0, "apply after destroy cannot install hooks");
  assert.equal(env.styles().length, 0, "apply after destroy cannot install styles");
  assert.equal(button.getAttribute("data-pc-interface-blocked"), null);
});

test("BCX-style existing hooks chain cleanly and only the restricted action is stopped", () => {
  const env = createEnv();
  const controller = env.window.PuppetClientInterfaceWardrobe.create({ modApi: env.modApi });
  const externalCalls = [];
  let lateCalls = 0;
  env.modApi.hookFunction("ChatRoomAppearanceLoadCharacter", 150, (args, next) => {
    externalCalls.push("chatAppearance");
    return next(args);
  });
  env.modApi.hookFunction("Player.CanChangeClothesOn", 150, (args, next) => {
    externalCalls.push("clothes:" + (args && args[0] === env.window.Player ? "self" : "other"));
    return next(args);
  });
  env.modApi.hookFunction("CharacterAppearanceLoadCharacter", 50, (args, next) => {
    lateCalls += 1;
    return next(args);
  });

  controller.apply(ON);

  // A higher-priority external hook runs first, then Puppet Client blocks
  // before the game function executes.
  assert.equal(env.window.ChatRoomAppearanceLoadCharacter(env.window.Player), undefined);
  assert.equal(env.calls.chatAppearance, 0);
  assert.equal(env.window.Player.CanChangeClothesOn(env.window.Player), false);
  assert.equal(env.calls.canChangeClothesOn, 0);
  assert.equal(env.window.CharacterAppearanceLoadCharacter(env.window.Player), undefined);
  assert.equal(env.calls.appearanceLoad, 0);
  assert.equal(lateCalls, 0, "lower-priority hooks do not run after Puppet Client blocks the action");

  // Allowed paths still traverse both the external and Puppet Client hooks and
  // reach the original game function.
  assert.equal(env.window.ChatRoomAppearanceLoadCharacter(env.other), "chat-appearance-opened");
  assert.equal(env.calls.chatAppearance, 1);
  assert.equal(env.window.Player.CanChangeClothesOn(env.other), true);
  assert.equal(env.calls.canChangeClothesOn, 1);
  assert.equal(env.window.CharacterAppearanceLoadCharacter(env.other), "appearance-loaded");
  assert.equal(env.calls.appearanceLoad, 1);
  assert.equal(lateCalls, 1);
  assert.deepEqual(externalCalls, ["chatAppearance", "clothes:self", "chatAppearance", "clothes:other"]);

  // Disabling removes only Puppet Client's hooks; the external hooks still
  // chain and normal behaviour returns.
  controller.apply(OFF);
  assert.equal(env.window.ChatRoomAppearanceLoadCharacter(env.window.Player), "chat-appearance-opened");
  assert.equal(env.window.Player.CanChangeClothesOn(env.window.Player), true);
  assert.equal(env.window.CharacterAppearanceLoadCharacter(env.window.Player), "appearance-loaded");
  assert.equal(env.calls.chatAppearance, 2);
  assert.equal(env.calls.canChangeClothesOn, 2);
  assert.equal(env.calls.appearanceLoad, 2);
  assert.equal(lateCalls, 2);
});

test("Block Wardrobe coexists with Block Player Interaction on the appearance editor pathway", () => {
  const env = createEnv({ interaction: true });
  const wardrobe = env.window.PuppetClientInterfaceWardrobe.create({ modApi: env.modApi });
  const interaction = env.window.PuppetClientInterfaceInteraction.create({ modApi: env.modApi });
  const OFF_STATE = env.shared.defaults();
  const WARDROBE_ONLY = { ...OFF_STATE, blockWardrobe: true };
  const INTERACTION_ONLY = { ...OFF_STATE, blockPlayerInteraction: true };
  const BOTH_ON = { ...OFF_STATE, blockWardrobe: true, blockPlayerInteraction: true };

  wardrobe.apply(WARDROBE_ONLY);
  interaction.apply(WARDROBE_ONLY);
  assert.equal(env.hookCount("ChatRoomAppearanceLoadCharacter"), 1);
  assert.equal(env.window.ChatRoomAppearanceLoadCharacter(env.window.Player), undefined);
  assert.equal(env.calls.chatAppearance, 0, "Wardrobe blocks the SUB's own appearance editor");
  assert.equal(env.window.ChatRoomAppearanceLoadCharacter(env.other), "chat-appearance-opened");
  assert.equal(env.calls.chatAppearance, 1, "other characters stay available when Interaction is off");

  interaction.apply(BOTH_ON);
  assert.equal(env.hookCount("ChatRoomAppearanceLoadCharacter"), 2,
    "both controllers own one hook on the shared pathway");
  assert.equal(env.window.ChatRoomAppearanceLoadCharacter(env.window.Player), undefined);
  assert.equal(env.calls.chatAppearance, 1);
  assert.equal(env.window.ChatRoomAppearanceLoadCharacter(env.other), undefined);
  assert.equal(env.calls.chatAppearance, 1);
  assert.equal(env.window.Player.CanChangeClothesOn(env.other), true,
    "Block Wardrobe does not block clothes changes on others");

  // Turning Wardrobe off keeps Block Player Interaction working for others and
  // releases the SUB's own character.
  wardrobe.apply(INTERACTION_ONLY);
  interaction.apply(INTERACTION_ONLY);
  assert.equal(env.hookCount("ChatRoomAppearanceLoadCharacter"), 1);
  assert.equal(env.window.ChatRoomAppearanceLoadCharacter(env.window.Player), "chat-appearance-opened");
  assert.equal(env.calls.chatAppearance, 2);
  assert.equal(env.window.ChatRoomAppearanceLoadCharacter(env.other), undefined);
  assert.equal(env.calls.chatAppearance, 2);

  // Both off: no hooks remain and both characters load normally.
  wardrobe.apply(OFF_STATE);
  interaction.apply(OFF_STATE);
  assert.equal(env.totalHooks(), 0);
  assert.equal(env.window.ChatRoomAppearanceLoadCharacter(env.window.Player), "chat-appearance-opened");
  assert.equal(env.window.ChatRoomAppearanceLoadCharacter(env.other), "chat-appearance-opened");
  assert.equal(env.calls.chatAppearance, 4);
});

test("controller source has no polling, timers, observers, local solid-colour styles or network traffic", () => {
  const forbidden = [
    "setInterval", "setTimeout", "requestAnimationFrame", "MutationObserver",
    "addEventListener", "ServerSend", "ChatRoomChat", "fetch("
  ];
  for (const item of forbidden) {
    assert.equal(wardrobeSource.includes(item), false,
      "Block Wardrobe controller must not use " + item);
  }
  for (const hookPath of HOOK_PATHS) {
    assert.ok(wardrobeSource.includes('"' + hookPath + '"'),
      "Block Wardrobe uses hook " + hookPath);
  }
  assert.match(wardrobeSource, /variant:\s*"wardrobe"/);
  assert.equal(wardrobeSource.includes("STYLE_TEXT"), false,
    "the controller must not own a local stylesheet");
  assert.equal(wardrobeSource.includes("#f25468"), false, "the old red solid gradient is gone");
  assert.equal(wardrobeSource.includes("#a80f2b"), false, "the old dark red gradient is gone");
  for (const item of forbidden) {
    assert.equal(markerSource.includes(item), false,
      "shared marker helper must not use " + item);
  }
});
