"use strict";

// Focused coverage for the Perception blocked-button presentation layer:
// Exit/Leave Room, Dress/Wardrobe-Change Clothes and Kneel stay visually white
// and unrestricted while the real Blocked/Limited states and disabled controls
// remain intact. Covers styling, tooltip normalization, fallback cache, Limited
// states, unrelated buttons, recreated buttons, Interface Control marker
// override and immediate disable cleanup.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const root = path.resolve(__dirname, "..");
const read = relative => fs.readFileSync(path.join(root, relative), "utf8");
const buttonsSource = read("Features/Perception-Buttons.js");
const silentConsole = { info() {}, warn() {}, error() {}, log() {} };

function camelDataKey(name) {
  return String(name).replace(/^data-/, "").replace(/-([a-z])/g, (_, letter) => letter.toUpperCase());
}

class FakeElement {
  constructor(tag, doc) {
    this.tagName = String(tag || "").toUpperCase();
    this.ownerDocument = doc;
    this.attributes = new Map();
    this.children = [];
    this.parentNode = null;
    this.dataset = {};
    this.id = "";
    this.disabled = false;
    this._textContent = "";
    this.writeLog = [];
  }
  get textContent() { return this._textContent; }
  set textContent(value) {
    this._textContent = String(value == null ? "" : value);
    this.writeLog.push("textContent");
  }
  setAttribute(name, value) {
    const key = String(name);
    const text = String(value);
    this.attributes.set(key, text);
    if (key === "id") this.id = text;
    if (key.startsWith("data-")) this.dataset[camelDataKey(key)] = text;
    this.writeLog.push("set:" + key);
  }
  getAttribute(name) {
    const key = String(name);
    if (key === "id") return this.id || null;
    if (key.startsWith("data-")) {
      const dataKey = camelDataKey(key);
      if (this.attributes.has(key)) return this.attributes.get(key);
      return this.dataset[dataKey] !== undefined ? String(this.dataset[dataKey]) : null;
    }
    return this.attributes.has(key) ? this.attributes.get(key) : null;
  }
  removeAttribute(name) {
    const key = String(name);
    this.attributes.delete(key);
    if (key.startsWith("data-")) delete this.dataset[camelDataKey(key)];
    this.writeLog.push("remove:" + key);
  }
  appendChild(child) {
    child.parentNode = this;
    this.children.push(child);
    if (child.id) this.ownerDocument._byId.set(child.id, child);
    return child;
  }
  removeChild(child) {
    const index = this.children.indexOf(child);
    if (index >= 0) this.children.splice(index, 1);
    child.parentNode = null;
    return child;
  }
  remove() {
    if (this.parentNode) this.parentNode.removeChild(this);
    if (this.id && this.ownerDocument._byId.get(this.id) === this) {
      this.ownerDocument._byId.delete(this.id);
    }
  }
}

class FakeDocument {
  constructor() {
    this._byId = new Map();
    this.head = new FakeElement("head", this);
    this.body = new FakeElement("body", this);
    this.documentElement = new FakeElement("html", this);
    this.head.parentNode = this.documentElement;
    this.body.parentNode = this.documentElement;
  }
  createElement(tag) {
    const element = new FakeElement(tag, this);
    if (String(tag).toLowerCase() === "style") {
      let styleId = "";
      Object.defineProperty(element, "id", {
        get() { return styleId; },
        set(value) {
          styleId = String(value);
          if (styleId) this.ownerDocument._byId.set(styleId, this);
        }
      });
    }
    return element;
  }
  getElementById(id) {
    return this._byId.get(String(id)) || null;
  }
  register(element) {
    if (element.id) this._byId.set(element.id, element);
    return element;
  }
  removeElement(element) {
    if (element.id && this._byId.get(element.id) === element) this._byId.delete(element.id);
    element.parentNode = null;
  }
}

function makeHookHarness() {
  const map = new Map();
  let nextId = 0;
  function hookFunction(name, priority, callback) {
    if (typeof name !== "string" || !name) throw new Error("Invalid hook name.");
    if (typeof priority !== "number") throw new Error("Invalid hook priority.");
    if (typeof callback !== "function") throw new Error("Invalid hook callback.");
    const entry = { id: ++nextId, priority, callback };
    const list = map.get(name) || [];
    list.push(entry);
    list.sort((a, b) => b.priority - a.priority || a.id - b.id);
    map.set(name, list);
    return () => {
      const current = map.get(name) || [];
      map.set(name, current.filter(item => item.id !== entry.id));
    };
  }
  function dispatch(name, args, original) {
    const list = (map.get(name) || []).slice();
    const run = (index, currentArgs) => {
      if (index >= list.length) return original(...currentArgs);
      const entry = list[index];
      return entry.callback(currentArgs, nextArgs => run(index + 1, nextArgs));
    };
    return run(0, args);
  }
  const count = name => (map.get(name) || []).length;
  return { hookFunction, dispatch, count };
}

function createEnv() {
  const document = new FakeDocument();
  const hooks = makeHookHarness();
  const menuState = { Exit: "Blocked", Dress: "Blocked", Kneel: "Blocked", Cut: "Blocked" };
  const text = {
    MenuExit: "Leave this chat room",
    MenuDress: "Dress your character",
    MenuKneel: "Kneel down / Stand up",
    MenuCut: "Cut messages"
  };
  const window = {
    console: silentConsole,
    document,
    TextGet: key => text[key] || key
  };
  window.window = window;
  const context = vm.createContext({ window, console: silentConsole, document });
  vm.runInContext(buttonsSource, context, { filename: "Features/Perception-Buttons.js" });
  const API = window.PuppetClientPerceptionButtons;
  assert.ok(API, "buttons helper registered");

  for (const name of ["Exit", "Dress", "Kneel", "Cut"]) {
    const button = new FakeElement("button", document);
    button.setAttribute("id", "chat-room-menu-" + name);
    button.setAttribute("name", name);
    document.register(button);
    document.body.appendChild(button);
  }

  const originalVisualState = menuId => {
    const state = menuState[menuId] || "Default";
    let hoverText = text["Menu" + menuId] || "";
    if (state === "Blocked" && menuId === "Dress") hoverText = "You are restrained";
    return { image: "Icons/Rectangle/" + menuId + ".png", state, hoverText };
  };
  window.ChatRoomMenuButtonVisualState = (...args) =>
    hooks.dispatch("ChatRoomMenuButtonVisualState", args, originalVisualState);
  function syncTopMenu() {
    return hooks.dispatch("ChatRoomTopMenuSync", [], () => {
      for (const name of ["Exit", "Dress", "Kneel", "Cut"]) {
        const button = document.getElementById("chat-room-menu-" + name);
        if (!button) continue;
        const state = window.ChatRoomMenuButtonVisualState(name);
        button.setAttribute("data-color", state.state);
        if (state.state === "Blocked") {
          button.setAttribute("aria-disabled", "true");
          button.disabled = true;
        } else {
          button.setAttribute("aria-disabled", "false");
          if (state.state === "Default") button.disabled = false;
        }
      }
      return "synced";
    });
  }
  const controller = API.create({ modApi: { hookFunction: hooks.hookFunction }, root: window });
  assert.equal(typeof controller.apply, "function");
  assert.equal(typeof controller.destroy, "function");

  return {
    window, document, context, hooks, menuState, text, API, controller,
    syncTopMenu,
    button(name) { return document.getElementById("chat-room-menu-" + name); },
    styleNode() { return document.getElementById(API.STYLE_ID); }
  };
}

test("blocked Leave Room, Wardrobe/Change Clothes and Kneel buttons stay visually normal white with real restrictions intact", () => {
  const env = createEnv();
  const { API } = env;
  assert.deepEqual(Array.from(API.BUTTON_IDS), [
    "chat-room-menu-Exit", "chat-room-menu-Dress", "chat-room-menu-Kneel"
  ]);
  env.syncTopMenu();
  for (const name of ["Exit", "Dress", "Kneel"]) {
    const button = env.button(name);
    assert.equal(button.getAttribute("data-color"), "Blocked");
    assert.equal(button.disabled, true, name + " real disabled state exists before Perception");
    assert.equal(button.getAttribute("aria-disabled"), "true");
    assert.equal(button.getAttribute(API.NORMAL_ATTR), null);
  }
  assert.equal(env.styleNode(), null);

  env.controller.apply(true);
  assert.equal(env.hooks.count("ChatRoomMenuButtonVisualState"), 1);
  assert.equal(env.hooks.count("ChatRoomTopMenuSync"), 1);
  const style = env.styleNode();
  assert.ok(style, "one scoped style node exists while active");
  assert.equal(documentStyleCount(env), 1, "style node is not duplicated");
  const css = style.textContent;
  for (const id of API.BUTTON_IDS) {
    assert.ok(css.includes("body #" + id + '[data-pc-perception-normal="true"]'),
      "normal-white selector covers " + id);
  }
  assert.ok(css.includes("--button-color:white !important"));
  assert.ok(css.includes("--disabled-color:white !important"));
  assert.ok(css.includes("--hover-color:#dedede !important"));
  assert.ok(css.includes("background-color:white !important"));
  assert.ok(css.includes("background-color:#dedede !important"));
  assert.ok(css.includes("box-shadow:none !important"), "also hides Interface Control blocked-pink marker");
  assert.ok(css.includes("border:unset !important"));
  for (const id of API.BUTTON_IDS) {
    assert.ok(css.includes("body #" + id + '[data-pc-perception-normal="true"]:focus-visible'),
      "normal keyboard focus halo rule covers " + id);
  }
  assert.ok(css.includes(":focus-visible{box-shadow:0 0 0 3px white !important;}"),
    "normal keyboard focus halo is preserved");
  assert.equal(css.includes("chat-room-menu-Cut"), false, "unrelated buttons are never styled");

  for (const name of ["Exit", "Dress", "Kneel"]) {
    const button = env.button(name);
    assert.equal(button.getAttribute(API.NORMAL_ATTR), "true", name + " receives local normal tag");
    assert.equal(button.getAttribute("data-color"), "Blocked", name + " real visual state attribute is preserved");
    assert.equal(button.disabled, true, name + " stays disabled so the real restriction still blocks");
    assert.equal(button.getAttribute("aria-disabled"), "true");
  }
  const cut = env.button("Cut");
  assert.equal(cut.getAttribute(API.NORMAL_ATTR), null, "unrelated Cut button is untouched");

  // Tooltips are normalized locally without changing the real Blocked state.
  const dress = env.window.ChatRoomMenuButtonVisualState("Dress");
  assert.equal(dress.state, "Blocked", "Dress real blocked state remains authoritative");
  assert.equal(dress.hoverText, "Dress your character", "blocked reason tooltip is hidden");
  assert.equal(dress.image, "Icons/Rectangle/Dress.png");
  assert.equal(env.window.ChatRoomMenuButtonVisualState("Exit").hoverText, "Leave this chat room");
  assert.equal(env.window.ChatRoomMenuButtonVisualState("Kneel").hoverText, "Kneel down / Stand up");
  assert.equal(env.window.ChatRoomMenuButtonVisualState("Cut").hoverText, "Cut messages",
    "unrelated blocked tooltip behavior is preserved");

  // Idempotent apply/sync does not duplicate hooks, styles or attribute writes.
  env.controller.apply(true);
  assert.equal(env.hooks.count("ChatRoomMenuButtonVisualState"), 1);
  assert.equal(env.hooks.count("ChatRoomTopMenuSync"), 1);
  assert.equal(documentStyleCount(env), 1);
  const exitWrites = env.button("Exit").writeLog.filter(entry => entry === "set:data-pc-perception-normal").length;
  env.syncTopMenu();
  env.syncTopMenu();
  assert.equal(env.button("Exit").writeLog.filter(entry => entry === "set:data-pc-perception-normal").length,
    exitWrites, "tag is not rewritten when already present");

  // Steady-state sync uses cached button references and adds no DOM lookups.
  let lookups = 0;
  const getById = env.document.getElementById.bind(env.document);
  env.document.getElementById = id => {
    if (String(id).startsWith("chat-room-menu-")) lookups += 1;
    return getById(id);
  };
  env.syncTopMenu();
  env.document.getElementById = getById;
  assert.equal(lookups, 4, "steady-state button sync adds no per-frame DOM lookups");

  // Covered Limited states (yellow, e.g. forced AllFours slows Exit or Kneel
  // requires struggle) also stay normal white; only Default loses the tag.
  env.menuState.Exit = "Limited";
  env.menuState.Kneel = "Limited";
  env.syncTopMenu();
  assert.equal(env.button("Exit").getAttribute(API.NORMAL_ATTR), "true", "Limited Exit stays visually normal white");
  assert.equal(env.button("Exit").getAttribute("data-color"), "Limited", "real Limited Exit state is preserved");
  assert.equal(env.button("Exit").getAttribute("aria-disabled"), "false");
  assert.equal(env.button("Kneel").getAttribute(API.NORMAL_ATTR), "true", "Limited Kneel stays visually normal white");
  assert.equal(env.button("Kneel").getAttribute("data-color"), "Limited", "real Limited Kneel state is preserved");
  assert.equal(env.window.ChatRoomMenuButtonVisualState("Exit").hoverText, "Leave this chat room");
  assert.equal(env.window.ChatRoomMenuButtonVisualState("Kneel").hoverText, "Kneel down / Stand up");
  env.menuState.Kneel = "Default";
  env.syncTopMenu();
  assert.equal(env.button("Exit").getAttribute(API.NORMAL_ATTR), "true", "still Limited Exit stays tagged");
  assert.equal(env.button("Kneel").getAttribute(API.NORMAL_ATTR), null, "Default state is not tagged");
  assert.equal(env.button("Dress").getAttribute(API.NORMAL_ATTR), "true", "still blocked Dress stays white");
  assert.equal(env.button("Dress").disabled, true);
  assert.equal(env.window.ChatRoomMenuButtonVisualState("Dress").state, "Blocked");

  // Recreated blocked buttons are picked up by the next sync.
  const oldExit = env.button("Exit");
  env.document.removeElement(oldExit);
  const newExit = new FakeElement("button", env.document);
  newExit.setAttribute("id", "chat-room-menu-Exit");
  newExit.setAttribute("data-color", "Blocked");
  newExit.setAttribute("aria-disabled", "true");
  newExit.disabled = true;
  env.document.register(newExit);
  env.document.body.appendChild(newExit);
  env.menuState.Exit = "Blocked";
  env.syncTopMenu();
  assert.equal(newExit.getAttribute(API.NORMAL_ATTR), "true", "recreated blocked button is tagged");
  assert.equal(oldExit.getAttribute(API.NORMAL_ATTR), null, "detached old button is untagged");

  // Interface Control blocked marker attribute remains untouched; our stronger
  // selector wins visually while Perception is active.
  const markerStyle = new FakeElement("style", env.document);
  markerStyle.setAttribute("id", "pc-interface-leaving-style");
  markerStyle.textContent = "#chat-room-menu-Exit[data-pc-interface-blocked=\"true\"]{box-shadow:inset 0 0 0 999px #FFADF2 !important}";
  env.document.head.appendChild(markerStyle);
  newExit.setAttribute("data-pc-interface-blocked", "true");
  assert.ok(env.styleNode().textContent.includes("body #chat-room-menu-Exit[data-pc-perception-normal=\"true\"]"),
    "Perception selector has higher specificity than the Interface Control marker");

  // Disabling removes every local tag, the style node and both hooks immediately.
  env.controller.apply(false);
  assert.equal(env.hooks.count("ChatRoomMenuButtonVisualState"), 0);
  assert.equal(env.hooks.count("ChatRoomTopMenuSync"), 0);
  assert.equal(env.styleNode(), null);
  assert.equal(env.document.getElementById("pc-interface-leaving-style"), markerStyle,
    "Interface Control marker style is left to its own lifecycle");
  for (const name of ["Exit", "Dress", "Kneel"]) {
    const button = env.button(name);
    const blocked = name !== "Kneel";
    assert.equal(button.getAttribute(API.NORMAL_ATTR), null, name + " tag removed on disable");
    assert.equal(button.getAttribute("data-color"), blocked ? "Blocked" : "Default",
      name + " real visual state restored on disable");
    assert.equal(button.disabled, blocked, name + " real disabled state restored on disable");
    assert.equal(button.getAttribute("aria-disabled"), blocked ? "true" : "false");
  }
  assert.equal(newExit.getAttribute("data-pc-interface-blocked"), "true");
  assert.equal(env.window.ChatRoomMenuButtonVisualState("Dress").hoverText, "You are restrained",
    "real blocked tooltip returns immediately");
  assert.equal(env.window.ChatRoomMenuButtonVisualState("Exit").state, "Blocked",
    "real button state remains untouched");
  assert.equal(env.window.ChatRoomMenuButtonVisualState("Kneel").state, "Default",
    "non-blocked states are never changed");

  // Re-enable then destroy cleans up everything, including on repeated calls.
  env.controller.apply(true);
  assert.equal(env.hooks.count("ChatRoomMenuButtonVisualState"), 1);
  assert.equal(documentStyleCount(env), 1);
  env.controller.destroy();
  assert.equal(env.hooks.count("ChatRoomMenuButtonVisualState"), 0);
  assert.equal(env.hooks.count("ChatRoomTopMenuSync"), 0);
  assert.equal(documentStyleCount(env), 0);
  for (const name of ["Exit", "Dress", "Kneel"]) {
    assert.equal(env.button(name).getAttribute(API.NORMAL_ATTR), null);
  }
  env.controller.destroy();
  env.controller.apply(true);
  assert.equal(env.hooks.count("ChatRoomMenuButtonVisualState"), 0, "destroyed controller stays inactive");
});

test("button presentation fails safely on hook install errors and rolls back", () => {
  const env = createEnv();
  let calls = 0;
  const failingModApi = {
    hookFunction(name, priority, callback) {
      calls += 1;
      if (calls === 2) throw new Error("second hook failed");
      return env.hooks.hookFunction(name, priority, callback);
    }
  };
  const controller = env.API.create({ modApi: failingModApi, root: env.window });
  assert.throws(() => controller.apply(true), /second hook failed/);
  assert.equal(env.hooks.count(), 0, "first hook rolled back");
  assert.equal(env.styleNode(), null, "no style node left behind");
  for (const name of ["Exit", "Dress", "Kneel"]) {
    assert.equal(env.button(name).getAttribute(env.API.NORMAL_ATTR), null);
  }
  assert.throws(() => env.API.create({}), /Mod SDK is unavailable/);
  controller.destroy();

  // A fallback tooltip is not cached while TextGet is unavailable; a later
  // localized TextGet is picked up on the next sync.
  const late = createEnv();
  const originalTextGet = late.window.TextGet;
  late.window.TextGet = undefined;
  late.controller.apply(true);
  late.syncTopMenu();
  assert.equal(late.window.ChatRoomMenuButtonVisualState("Dress").hoverText, "Dress your character",
    "fallback tooltip still hides the restriction reason");
  late.window.TextGet = key => key === "MenuDress" ? "Habiller" : originalTextGet(key);
  late.syncTopMenu();
  assert.equal(late.window.ChatRoomMenuButtonVisualState("Dress").hoverText, "Habiller",
    "fallback tooltip was not cached permanently");
  late.controller.destroy();
});

test("Limited Exit and Kneel states stay visually white while unrelated Limited buttons and real state remain untouched", () => {
  const env = createEnv();
  env.menuState.Exit = "Limited";
  env.menuState.Kneel = "Limited";
  env.menuState.Cut = "Limited";
  env.menuState.Dress = "Default";
  env.syncTopMenu();
  assert.equal(env.button("Exit").getAttribute("data-color"), "Limited");
  assert.equal(env.button("Kneel").getAttribute("data-color"), "Limited");
  assert.equal(env.button("Cut").getAttribute("data-color"), "Limited");
  env.controller.apply(true);
  env.syncTopMenu();
  assert.equal(env.button("Exit").getAttribute(env.API.NORMAL_ATTR), "true");
  assert.equal(env.button("Kneel").getAttribute(env.API.NORMAL_ATTR), "true");
  assert.equal(env.button("Cut").getAttribute(env.API.NORMAL_ATTR), null,
    "unrelated Limited Cut button is untouched");
  assert.equal(env.button("Dress").getAttribute(env.API.NORMAL_ATTR), null,
    "Default Dress button is not tagged");
  assert.equal(env.button("Exit").getAttribute("data-color"), "Limited");
  assert.equal(env.button("Kneel").getAttribute("data-color"), "Limited");
  assert.equal(env.button("Exit").disabled, false);
  assert.equal(env.button("Kneel").disabled, false);
  assert.equal(env.button("Exit").getAttribute("aria-disabled"), "false");

  // Immediate cleanup restores the real Limited/yellow appearance.
  env.controller.apply(false);
  for (const name of ["Exit", "Kneel"]) {
    assert.equal(env.button(name).getAttribute(env.API.NORMAL_ATTR), null, name + " tag removed on disable");
    assert.equal(env.button(name).getAttribute("data-color"), "Limited", name + " real Limited state restored");
  }
  assert.equal(env.styleNode(), null);
  env.controller.destroy();
});

function documentStyleCount(env) {
  if (env.document.getElementById(env.API.STYLE_ID)) return 1;
  let count = 0;
  for (const child of env.document.head.children) {
    if (child.id === env.API.STYLE_ID) count += 1;
  }
  return count;
}

test("Interface Control restrictions still block actions while Perception keeps all covered buttons visually white", () => {
  const env = createEnv();
  for (const file of [
    "Features/Interface-Control-Shared.js",
    "Features/Interface-Control-Marker.js",
    "Features/Executors/Interface-Control-Leaving.js",
    "Features/Executors/Interface-Control-Wardrobe.js"
  ]) {
    vm.runInContext(read(file), env.context, { filename: file });
  }

  let canLeave = true;
  let canChangeClothes = true;
  let kneelBlocked = true;
  let left = 0;
  let wardrobeOpened = 0;
  let kneelActions = 0;
  const own = { MemberNumber: 1001 };
  const other = { MemberNumber: 2002 };
  const hooks = env.hooks;

  env.window.ChatRoomCanLeave = (...args) =>
    hooks.dispatch("ChatRoomCanLeave", args, () => canLeave);
  env.window.ChatRoomAttemptLeave = (...args) =>
    hooks.dispatch("ChatRoomAttemptLeave", args, () => {
      if (!env.window.ChatRoomCanLeave()) return false;
      left += 1;
      return true;
    });
  env.window.Player = {
    ...own,
    CanChangeClothesOn(...args) {
      return hooks.dispatch("Player.CanChangeClothesOn", args,
        target => canChangeClothes && !!target);
    },
    CanChangeOwnClothes() { return this.CanChangeClothesOn(this); },
    IsKneeling() { return false; },
    IsStanding() { return true; }
  };
  env.window.ChatRoomOpenWardrobeScreen = (...args) =>
    hooks.dispatch("ChatRoomOpenWardrobeScreen", args, () => {
      if (env.window.Player.CanChangeOwnClothes()) wardrobeOpened += 1;
    });
  env.window.ChatRoomToggleKneel = (...args) =>
    hooks.dispatch("ChatRoomToggleKneel", args, () => {
      if (!kneelBlocked) kneelActions += 1;
    });
  env.window.ChatRoomMenuPerformAction = (...args) =>
    hooks.dispatch("ChatRoomMenuPerformAction", args, action => {
      if (action === "Exit") env.window.ChatRoomAttemptLeave();
      else if (action === "Dress") env.window.ChatRoomOpenWardrobeScreen();
      else if (action === "Kneel") env.window.ChatRoomToggleKneel();
    });

  const modApi = { hookFunction: hooks.hookFunction };
  const leaving = env.window.PuppetClientInterfaceLeaving.create({ modApi });
  const wardrobe = env.window.PuppetClientInterfaceWardrobe.create({ modApi });
  leaving.apply({ blockLeaving: true, blockWardrobe: false, blockPlayerInteraction: false, blockSelf: false });
  wardrobe.apply({ blockLeaving: true, blockWardrobe: true, blockPlayerInteraction: false, blockSelf: false });

  // Real restrictions make all four covered button names Blocked and the two
  // Interface Control buttons carry their blocked-pink marker attribute.
  env.menuState.Exit = "Blocked";
  env.menuState.Dress = "Blocked";
  env.menuState.Kneel = "Blocked";
  env.syncTopMenu();
  assert.equal(env.button("Exit").getAttribute("data-color"), "Blocked");
  assert.equal(env.button("Exit").getAttribute("data-pc-interface-blocked"), "true");
  assert.equal(env.button("Dress").getAttribute("data-color"), "Blocked");
  assert.equal(env.button("Dress").getAttribute("data-pc-interface-blocked"), "true");
  assert.equal(env.button("Kneel").getAttribute("data-color"), "Blocked");

  env.controller.apply(true);
  env.syncTopMenu();
  for (const name of ["Exit", "Dress", "Kneel"]) {
    const button = env.button(name);
    assert.equal(button.getAttribute(env.API.NORMAL_ATTR), "true", name + " is visually normal locally");
    assert.equal(button.disabled, true, name + " real disabled state is preserved");
    assert.equal(button.getAttribute("aria-disabled"), "true");
  }
  assert.equal(env.button("Exit").getAttribute("data-pc-interface-blocked"), "true",
    "Interface Control marker stays owned by Interface Control and is overridden visually by stronger CSS");
  assert.equal(env.button("Dress").getAttribute("data-pc-interface-blocked"), "true");

  // Actual restrictions still genuinely block every action while Perception is active.
  assert.equal(env.window.ChatRoomCanLeave(), false);
  env.window.ChatRoomAttemptLeave();
  env.window.ChatRoomMenuPerformAction("Exit");
  assert.equal(left, 0, "Leave Room stays blocked");
  assert.equal(env.window.Player.CanChangeOwnClothes(), false);
  assert.equal(env.window.Player.CanChangeClothesOn(own), false);
  assert.equal(env.window.Player.CanChangeClothesOn(other), true,
    "other characters keep their own clothes-change permission");
  env.window.ChatRoomMenuPerformAction("Dress");
  assert.equal(wardrobeOpened, 0, "Wardrobe / Change Clothes stays blocked");
  env.window.ChatRoomMenuPerformAction("Kneel");
  env.window.ChatRoomToggleKneel();
  assert.equal(kneelActions, 0, "Kneel restriction stays enforced");

  // Disabling Perception immediately restores the real blocked visual state; restrictions remain enforced.
  env.controller.apply(false);
  for (const name of ["Exit", "Dress", "Kneel"]) {
    const button = env.button(name);
    assert.equal(button.getAttribute(env.API.NORMAL_ATTR), null);
    assert.equal(button.getAttribute("data-color"), "Blocked");
    assert.equal(button.disabled, true);
  }
  assert.equal(env.styleNode(), null);
  env.window.ChatRoomMenuPerformAction("Exit");
  env.window.ChatRoomMenuPerformAction("Dress");
  env.window.ChatRoomMenuPerformAction("Kneel");
  assert.equal(left, 0);
  assert.equal(wardrobeOpened, 0);
  assert.equal(kneelActions, 0);

  // Lifting the restrictions restores normal actions once both features are off.
  env.controller.destroy();
  leaving.destroy();
  wardrobe.destroy();
  canLeave = true;
  canChangeClothes = true;
  kneelBlocked = false;
  env.menuState.Exit = "Default";
  env.menuState.Dress = "Default";
  env.menuState.Kneel = "Default";
  env.syncTopMenu();
  env.window.ChatRoomCanLeave = () => true;
  env.window.ChatRoomAttemptLeave = () => { left += 1; return true; };
  env.window.ChatRoomMenuPerformAction("Exit");
  assert.equal(left, 1, "normal Leave Room works again");
});
