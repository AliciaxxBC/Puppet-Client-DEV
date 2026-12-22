"use strict";

// Focused coverage for the Interface Control Block Wardrobe controller.
// Verifies the real BC call pathways are blocked only while active, the
// wardrobe button is tagged red and re-tagged when rebuilt, an open wardrobe
// is closed, and hooks/styles/attributes are fully removed on disable/destroy.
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

function createEnv() {
  const doc = new FakeDocument();
  const hooks = new Map();
  let nextHookId = 0;
  const originals = new Map();
  const calls = {
    chatRoomWardrobe: 0,
    appearanceWardrobe: 0,
    wardrobeOpen: 0,
    wardrobeLoad: 0,
    wardrobeRun: 0,
    topMenuSync: 0,
    wardrobeExit: 0
  };

  function hookList(name) {
    return hooks.get(name) || [];
  }
  function invoke(name, args) {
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
      return original ? original.apply(null, nextArgs || []) : undefined;
    };
    return next(args);
  }
  function install(name, original) {
    originals.set(name, original);
    window[name] = (...args) => invoke(name, args);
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

  install("ChatRoomOpenWardrobeScreen", () => {
    calls.chatRoomWardrobe += 1;
    return "chatroom-opened";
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
  for (const relative of ["Features/Interface-Control-Shared.js", "Features/Interface-Control-Marker.js", "Features/Executors/Interface-Control-Wardrobe.js"]) {
    vm.runInContext(read(relative), context, { filename: relative });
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

  return { window, doc, modApi, calls, hookCount, totalHooks, styles, shared: window.PuppetClientInterfaceControlShared };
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
  assert.equal(env.window.ChatRoomOpenWardrobeScreen(), "chatroom-opened");
  assert.equal(env.window.CharacterAppearanceWardrobeLoad(), "appearance-opened");
  assert.equal(await env.window.WardrobeOpenCharacter(), "wardrobe-opened");
  assert.equal(await env.window.WardrobeLoad(), "wardrobe-loaded");
  assert.equal(env.window.WardrobeRun(), "wardrobe-ran");
  assert.equal(env.calls.chatRoomWardrobe, 1);
  assert.equal(env.calls.appearanceWardrobe, 1);
  assert.equal(env.calls.wardrobeOpen, 1);
  assert.equal(env.calls.wardrobeLoad, 1);
  assert.equal(env.calls.wardrobeRun, 1);
});

test("enabled state blocks the chat-room, appearance and direct wardrobe entry pathways", async () => {
  const env = createEnv();
  const controller = env.window.PuppetClientInterfaceWardrobe.create({ modApi: env.modApi });

  controller.apply(ON);

  assert.equal(env.hookCount("ChatRoomOpenWardrobeScreen"), 1);
  assert.equal(env.hookCount("CharacterAppearanceWardrobeLoad"), 1);
  assert.equal(env.hookCount("WardrobeOpenCharacter"), 1);
  assert.equal(env.hookCount("WardrobeLoad"), 1);
  assert.equal(env.hookCount("WardrobeRun"), 1);
  assert.equal(env.hookCount("ChatRoomTopMenuSync"), 1);

  assert.notEqual(env.window.ChatRoomOpenWardrobeScreen(), "chatroom-opened");
  assert.notEqual(env.window.CharacterAppearanceWardrobeLoad(), "appearance-opened");
  assert.notEqual(await env.window.WardrobeOpenCharacter(), "wardrobe-opened");
  assert.notEqual(await env.window.WardrobeLoad(), "wardrobe-loaded");

  assert.equal(env.calls.chatRoomWardrobe, 0, "chat-room Wardrobe handler never runs");
  assert.equal(env.calls.appearanceWardrobe, 0, "Appearance screen Wardrobe handler never runs");
  assert.equal(env.calls.wardrobeOpen, 0, "Wardrobe screen transition never runs");
  assert.equal(env.calls.wardrobeLoad, 0, "Wardrobe screen load never runs");
});

test("room-menu wardrobe button is marked red and re-tagged after every rebuild", () => {
  const env = createEnv();
  const first = env.doc.addButton("chat-room-menu-Dress", "button chat-room-top-menu-btn");
  first.setAttribute("data-color", "Default");
  const controller = env.window.PuppetClientInterfaceWardrobe.create({ modApi: env.modApi });

  controller.apply(ON);

  assert.equal(first.getAttribute("data-pc-interface-blocked"), "true", "existing button is marked");
  assert.equal(first.getAttribute("data-color"), "Default", "BC's own attributes stay untouched");
  assert.equal(first.className, "button chat-room-top-menu-btn", "BC's own classes stay untouched");
  const styleNodes = env.styles();
  assert.equal(styleNodes.length, 1, "one scoped style node is injected");
  const css = styleNodes[0].textContent;
  assert.match(css, /#chat-room-menu-Dress\[data-pc-interface-blocked="true"\]/);
  assert.match(css, /!important/, "red styling overrides BC button styling");
  assert.match(css, /#f25468|#a80f2b|#ff6579|#bf1331/, "red colour is used");
  assert.equal(env.totalHooks(), 6);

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

test("repeated apply is idempotent and does not duplicate hooks or styles", () => {
  const env = createEnv();
  env.doc.addButton("chat-room-menu-Dress");
  const controller = env.window.PuppetClientInterfaceWardrobe.create({ modApi: env.modApi });

  controller.apply(ON);
  controller.apply({ ...ON });
  controller.apply({ blockLeaving: true, blockWardrobe: true, blockPlayerInteraction: true, blockSelf: true });

  assert.equal(env.hookCount("ChatRoomOpenWardrobeScreen"), 1);
  assert.equal(env.hookCount("ChatRoomTopMenuSync"), 1);
  assert.equal(env.totalHooks(), 6, "no duplicate hooks");
  assert.equal(env.styles().length, 1, "no duplicate style nodes");

  // Unrelated toggle changes keep wardrobe blocking stable.
  const button = env.doc.getElementById("chat-room-menu-Dress");
  controller.apply({ blockLeaving: true, blockWardrobe: true, blockPlayerInteraction: true, blockSelf: true });
  assert.equal(button.getAttribute("data-pc-interface-blocked"), "true");
  assert.equal(env.totalHooks(), 6);
});

test("disable immediately restores normal wardrobe behaviour and removes hooks, style and marker", async () => {
  const env = createEnv();
  const button = env.doc.addButton("chat-room-menu-Dress", "button chat-room-top-menu-btn");
  const controller = env.window.PuppetClientInterfaceWardrobe.create({ modApi: env.modApi });

  controller.apply(ON);
  assert.equal(env.totalHooks(), 6);
  assert.equal(env.styles().length, 1);
  assert.equal(button.getAttribute("data-pc-interface-blocked"), "true");

  controller.apply({ ...ON, blockWardrobe: false });

  assert.equal(env.totalHooks(), 0, "all hooks are removed");
  assert.equal(env.styles().length, 0, "style node is removed");
  assert.equal(button.getAttribute("data-pc-interface-blocked"), null, "red marker is removed");
  assert.equal(env.window.ChatRoomOpenWardrobeScreen(), "chatroom-opened");
  assert.equal(env.window.CharacterAppearanceWardrobeLoad(), "appearance-opened");
  assert.equal(await env.window.WardrobeOpenCharacter(), "wardrobe-opened");
  assert.equal(await env.window.WardrobeLoad(), "wardrobe-loaded");
  assert.equal(env.window.WardrobeRun(), "wardrobe-ran");
  assert.equal(env.calls.chatRoomWardrobe, 1);
  assert.equal(env.calls.appearanceWardrobe, 1);
  assert.equal(env.calls.wardrobeOpen, 1);
  assert.equal(env.calls.wardrobeLoad, 1);
  assert.equal(env.calls.wardrobeRun, 1);
});

test("disable then re-enable installs exactly one hook set and one style node", () => {
  const env = createEnv();
  const button = env.doc.addButton("chat-room-menu-Dress");
  const controller = env.window.PuppetClientInterfaceWardrobe.create({ modApi: env.modApi });

  controller.apply(ON);
  controller.apply(OFF);
  controller.apply(ON);

  assert.equal(env.totalHooks(), 6, "re-enable does not stack hooks");
  assert.equal(env.hookCount("ChatRoomOpenWardrobeScreen"), 1);
  assert.equal(env.styles().length, 1, "re-enable does not stack style nodes");
  assert.equal(button.getAttribute("data-pc-interface-blocked"), "true");
  assert.notEqual(env.window.ChatRoomOpenWardrobeScreen(), "chatroom-opened");
  assert.equal(env.calls.chatRoomWardrobe, 0);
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
  assert.equal(env.window.ChatRoomOpenWardrobeScreen(), "chatroom-opened");

  assert.throws(() => controller.apply(ON), /destroyed/);
  assert.equal(env.totalHooks(), 0, "apply after destroy cannot install hooks");
  assert.equal(env.styles().length, 0, "apply after destroy cannot install styles");
  assert.equal(button.getAttribute("data-pc-interface-blocked"), null);
});

test("controller source has no polling, timers, observers or network traffic", () => {
  for (const forbidden of [
    "setInterval", "setTimeout", "requestAnimationFrame", "MutationObserver",
    "addEventListener", "ServerSend", "ChatRoomChat", "fetch("
  ]) {
    assert.equal(wardrobeSource.includes(forbidden), false,
      "Block Wardrobe controller must not use " + forbidden);
  }
  assert.match(wardrobeSource, /ChatRoomOpenWardrobeScreen/);
  assert.match(wardrobeSource, /CharacterAppearanceWardrobeLoad/);
  assert.match(wardrobeSource, /WardrobeOpenCharacter/);
  assert.match(wardrobeSource, /WardrobeLoad/);
  assert.match(wardrobeSource, /WardrobeRun/);
  assert.match(wardrobeSource, /ChatRoomTopMenuSync/);
  for (const forbidden of [
    "setInterval", "setTimeout", "requestAnimationFrame", "MutationObserver",
    "addEventListener", "ServerSend", "ChatRoomChat", "fetch("
  ]) {
    assert.equal(markerSource.includes(forbidden), false,
      "shared marker helper must not use " + forbidden);
  }
});
