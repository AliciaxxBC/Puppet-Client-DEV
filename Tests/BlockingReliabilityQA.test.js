"use strict";

// Independent QA coverage for real action prevention:
// - Interface Control Block Wardrobe / Change Clothes on a BC-like call graph
//   (top menu Dress -> ChatRoomOpenWardrobeScreen -> ChatRoomAppearanceLoadCharacter
//   -> CharacterAppearanceLoadCharacter, Appearance Wardrobe button -> Wardrobe
//   open/load/run, Accept via CharacterAppearanceReady, self-only identity).
// - Block Leaving on a BC-like call graph including slow-leave processing on
//   ChatRoomRun, direct keybinding path, unrelated menu actions and forced
//   exits that must still call ChatRoomLeave.
// - Position Controller Position Lock on BC-like PoseSetActive routes, direct
//   pose calls, other-character preservation, Safeword and own internal apply.
// - Enable/disable transitions, repeated apply, rollback on partial hook
//   failure, destroy cleanup, BCX-style hook chain compatibility and no new
//   timers/listeners/observers/network traffic.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const root = path.resolve(__dirname, "..");
const read = relative => fs.readFileSync(path.join(root, relative), "utf8");
const sharedSource = read("Features/Interface-Control-Shared.js");
const markerSource = read("Features/Interface-Control-Marker.js");
const leavingSource = read("Features/Executors/Interface-Control-Leaving.js");
const wardrobeSource = read("Features/Executors/Interface-Control-Wardrobe.js");
const interactionSource = read("Features/Executors/Interface-Control-Interaction.js");
const positionSharedSource = read("Features/Position-Controller-Shared.js");
const positionTransitionSource = read("Features/Position-Transition.js");
const positionExecutorSource = read("Features/Executors/Position-Controller.js");
const silentConsole = { info() {}, warn() {}, error() {}, log() {} };

function stripComments(source) {
  return String(source)
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/(^|[^:])\/\/[^\n]*/g, "$1");
}

function plain(value) {
  return value === undefined ? undefined : JSON.parse(JSON.stringify(value));
}

class FakeElement {
  constructor(tag, doc) {
    this.tagName = String(tag || "").toUpperCase();
    this.ownerDocument = doc || null;
    this.childNodes = [];
    this.parentNode = null;
    this.attributes = Object.create(null);
    this.style = {};
    this.textContent = "";
    this._id = "";
  }
  get id() { return this._id; }
  set id(value) { this._id = String(value == null ? "" : value); }
  setAttribute(name, value) {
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
    this.documentElement = new FakeElement("html", this);
    this.head = new FakeElement("head", this);
    this.body = new FakeElement("body", this);
    this.documentElement.appendChild(this.head);
    this.documentElement.appendChild(this.body);
  }
  createElement(tag) { return new FakeElement(tag, this); }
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

function createHookRegistry() {
  const hooks = new Map();
  let sequence = 0;
  let failName = null;
  function hookFunction(name, priority, callback) {
    if (failName && name === failName) throw new Error("simulated hook failure: " + name);
    const entry = { id: ++sequence, name, priority, callback };
    const list = hooks.get(name) || [];
    list.push(entry);
    hooks.set(name, list);
    return () => {
      const current = hooks.get(name) || [];
      const index = current.indexOf(entry);
      if (index >= 0) current.splice(index, 1);
      if (current.length === 0) hooks.delete(name);
    };
  }
  function listFor(name) {
    return (hooks.get(name) || []).slice().sort((a, b) => b.priority - a.priority || a.id - b.id);
  }
  function invoke(name, args, fallback, receiver) {
    const list = listFor(name);
    let runner = a => fallback ? fallback.apply(receiver === undefined ? null : receiver, a) : undefined;
    for (let index = list.length - 1; index >= 0; index -= 1) {
      const callback = list[index].callback;
      const downstream = runner;
      runner = a => callback(a, nextArgs => {
        if (!Array.isArray(nextArgs)) {
          throw new Error("Mod SDK next hook requires an array of arguments");
        }
        return downstream(nextArgs);
      });
    }
    return runner(args || []);
  }
  function count(name) {
    if (name !== undefined) return (hooks.get(name) || []).length;
    let total = 0;
    for (const list of hooks.values()) total += list.length;
    return total;
  }
  function names() {
    return [...hooks.keys()].filter(name => (hooks.get(name) || []).length > 0).sort();
  }
  return {
    api: { hookFunction },
    invoke,
    count,
    names,
    listFor,
    failOn(name) { failName = name; },
    clearFail() { failName = null; }
  };
}

function installPath(target, dottedName, value) {
  const parts = String(dottedName).split(".");
  const key = parts.pop();
  let holder = target;
  for (const part of parts) holder = holder[part];
  holder[key] = value;
}

// ---- Interface Control game environment -------------------------------

const INTERFACE_OFF = Object.freeze({
  blockLeaving: false, blockWardrobe: false,
  blockPlayerInteraction: false, blockSelf: false
});

function createInterfaceEnv() {
  const doc = new FakeDocument();
  const registry = createHookRegistry();
  const log = [];
  const state = { slowTimer: 0, slowStop: false, time: 0, slow: false };
  const background = { timers: 0, listeners: 0, observers: 0, network: 0 };
  const player = {
    ID: 0,
    MemberNumber: 1001,
    IsPlayer() { return true; },
    IsRestrained() { return false; },
    IsSlow() { return state.slow; },
    CanInteract() { return true; }
  };
  const other = {
    ID: 1,
    MemberNumber: 2002,
    IsPlayer() { return false; },
    AllowItem: true,
    CanInteract() { return true; }
  };
  const window = {
    console: silentConsole,
    document: doc,
    Player: player,
    Promise,
    CurrentScreen: "ChatRoom",
    CharacterAppearanceSelection: null,
    setTimeout(...args) { background.timers += 1; return setTimeout(...args); },
    setInterval(...args) { background.timers += 1; return setInterval(...args); },
    addEventListener() { background.listeners += 1; },
    MutationObserver: function MutationObserver() { background.observers += 1; },
    fetch() { background.network += 1; throw new Error("network is not allowed"); },
    OnlineGameAllowChange() { return true; },
    LogQuery() { return false; },
    ServerSend(type) { log.push("send:" + type); }
  };
  window.window = window;
  window.PuppetClientModSDK = { api: registry.api };

  function install(name, impl) {
    installPath(window, name, function (...args) {
      return registry.invoke(name, args, impl, this);
    });
  }

  // Realistic BC call graph for clothes, wardrobe and room exit actions.
  player.CanChangeClothesOn = function (C) { return this === C; };
  install("Player.CanChangeClothesOn", function (C) {
    if (this.IsPlayer && this.IsPlayer() && C && C.IsPlayer && C.IsPlayer()) {
      return !C.IsRestrained() && window.OnlineGameAllowChange() &&
        !window.LogQuery("BlockChange", "Rule");
    }
    return this.CanInteract && this.CanInteract() && C && C.MemberNumber != null && C.AllowItem;
  });
  player.CanChangeOwnClothes = function () {
    return this.CanChangeClothesOn(this);
  };

  install("ChatRoomMenuPerformAction", function (action) {
    switch (action) {
      case "Exit": return window.ChatRoomAttemptLeave();
      case "Dress": return window.ChatRoomOpenWardrobeScreen();
      case "Kneel": return "kneel";
      case "Cut": return "cut";
      default: return "unhandled:" + action;
    }
  });
  install("ChatRoomOpenWardrobeScreen", function () {
    log.push("open-wardrobe-handler");
    if (window.Player.CanChangeOwnClothes()) window.ChatRoomAppearanceLoadCharacter(window.Player);
    return "wardrobe-screen-handler";
  });
  install("ChatRoomAppearanceLoadCharacter", function (C) {
    log.push("appearance-request:" + (C === player ? "self" : "other"));
    return window.CharacterAppearanceLoadCharacter(C, () => {});
  });
  install("CharacterAppearanceLoadCharacter", function (C, resultCallback) {
    log.push("appearance-editor:" + (C === player ? "self" : "other"));
    window.CharacterAppearanceSelection = C;
    window.CharacterAppearanceBackup = "backup";
    window.CharacterAppearanceResultCallback = resultCallback || (() => {});
    window.CurrentScreen = "Appearance";
    return "appearance-editor";
  });
  install("CharacterAppearanceReady", function (C) {
    log.push("appearance-commit:" + (C === player ? "self" : "other"));
    window.CurrentScreen = "ChatRoom";
    return "appearance-ready";
  });
  install("CharacterAppearanceExit", function () {
    log.push("appearance-exit");
    window.CurrentScreen = "ChatRoom";
    return "appearance-exit";
  });
  install("CharacterAppearanceWardrobeLoad", function (C) {
    log.push("wardrobe-button");
    return window.WardrobeOpenCharacter(C);
  });
  install("WardrobeOpenCharacter", function (C) {
    log.push("wardrobe-open:" + (C === player ? "self" : "other"));
    window.WardrobeSelection = C;
    return window.WardrobeLoad();
  });
  install("WardrobeLoad", function () {
    log.push("wardrobe-load");
    window.CurrentScreen = "Wardrobe";
    return Promise.resolve("wardrobe-loaded");
  });
  install("WardrobeRun", function () {
    log.push("wardrobe-run");
    return "wardrobe-run";
  });
  window.WardrobeExit = function () {
    log.push("wardrobe-exit");
    window.CurrentScreen = "ChatRoom";
  };

  install("ChatRoomCanLeave", function () {
    if (player.IsRestrained()) return false;
    return true;
  });
  install("ChatRoomLeave", function () {
    log.push("leave");
    state.slowTimer = 0;
    window.CurrentScreen = "ChatSearch";
    return "left";
  });
  install("ChatRoomAttemptLeave", function () {
    if (!window.ChatRoomCanLeave()) return false;
    if (window.Player.IsSlow()) {
      if (state.slowTimer !== 0) {
        log.push("slow-leave-cancel");
        state.slowTimer = 0;
      } else {
        log.push("slow-leave-start");
        state.slowTimer = state.time + 5000;
      }
    } else {
      window.ChatRoomLeave();
    }
    return "attempted";
  });
  install("ChatRoomProcessSlowLeave", function () {
    if (state.slowTimer === 0) return;
    if (!window.ChatRoomCanLeave()) {
      log.push("slow-leave-interrupt");
      state.slowTimer = 0;
    } else if (state.slowStop) {
      state.slowTimer = 0;
    } else if (!window.Player.IsSlow() || state.time >= state.slowTimer) {
      window.ChatRoomLeave();
    }
  });
  install("ChatRoomRun", function () {
    return window.ChatRoomProcessSlowLeave();
  });
  install("ChatRoomTopMenuSync", function () {
    const topMenu = {
      exitBlocked: !window.ChatRoomCanLeave(),
      dressBlocked: !window.Player.CanChangeOwnClothes()
    };
    window.topMenu = topMenu;
    log.push("top-menu-sync");
    return topMenu;
  });
  install("ChatRoomCharacterViewClickCharacter", function (C) {
    log.push("click:" + (C === player ? "self" : "other"));
    return window.ChatRoomFocusCharacter(C);
  });
  install("ChatRoomFocusCharacter", function (C) {
    log.push("focus:" + (C === player ? "self" : "other"));
    return "focused";
  });
  install("InformationSheetLoadCharacter", function () {
    log.push("profile");
    return "profile";
  });
  window.ContextualMenu = {};
  install("ContextualMenu.show", function (type) {
    log.push("context-menu:" + type);
    return "context-menu";
  });

  const context = vm.createContext({
    window, document: doc, console: silentConsole,
    Promise, Math, JSON, Object, Array, String, Number, Boolean, Set, Map, Date
  });
  for (const [filename, source] of [
    ["Features/Interface-Control-Shared.js", sharedSource],
    ["Features/Interface-Control-Marker.js", markerSource],
    ["Features/Executors/Interface-Control-Leaving.js", leavingSource],
    ["Features/Executors/Interface-Control-Wardrobe.js", wardrobeSource],
    ["Features/Executors/Interface-Control-Interaction.js", interactionSource]
  ]) {
    vm.runInContext(source, context, { filename });
  }
  const api = { modApi: registry.api };
  const controllers = {
    leaving: window.PuppetClientInterfaceLeaving.create(api),
    wardrobe: window.PuppetClientInterfaceWardrobe.create(api),
    interaction: window.PuppetClientInterfaceInteraction.create(api)
  };
  const exitButton = doc.addButton("chat-room-menu-Exit");
  const dressButton = doc.addButton("chat-room-menu-Dress");

  function setAll(next) {
    controllers.leaving.apply(next);
    controllers.wardrobe.apply(next);
    controllers.interaction.apply(next);
  }
  function clearLog() { log.length = 0; }
  function resetWorld() {
    window.CurrentScreen = "ChatRoom";
    state.slowTimer = 0;
    state.slowStop = false;
    state.slow = false;
    window.CharacterAppearanceSelection = null;
  }
  function destroyAll() {
    controllers.leaving.destroy();
    controllers.wardrobe.destroy();
    controllers.interaction.destroy();
  }
  return {
    window, doc, registry, controllers, state, log, background,
    player, other, exitButton, dressButton,
    setAll, clearLog, resetWorld, destroyAll,
    stateOf: overrides => ({ ...INTERFACE_OFF, ...overrides })
  };
}

// ---- Position Controller environment -----------------------------------

const POSE_CATALOGUE = Object.freeze([
  { Name: "BaseUpper", Category: "BodyUpper", AllowMenu: true },
  { Name: "Yoked", Category: "BodyUpper", AllowMenu: true },
  { Name: "OverTheHead", Category: "BodyUpper", AllowMenu: true },
  { Name: "BackBoxTie", Category: "BodyUpper", AllowMenu: true },
  { Name: "BackCuffs", Category: "BodyUpper", AllowMenu: true },
  { Name: "BaseLower", Category: "BodyLower", AllowMenu: true },
  { Name: "LegsClosed", Category: "BodyLower", AllowMenu: true },
  { Name: "Kneel", Category: "BodyLower", AllowMenu: true },
  { Name: "KneelingSpread", Category: "BodyLower", AllowMenu: true },
  { Name: "AllFours", Category: "BodyFull", AllowMenuTransient: true }
]);
const POSE_RECORD = Object.fromEntries(POSE_CATALOGUE.map(entry => [entry.Name, entry]));

function createPositionEnv() {
  const registry = createHookRegistry();
  const document = {
    body: { appendChild() {}, removeChild() {} },
    documentElement: { appendChild() {}, removeChild() {} },
    head: { appendChild() {}, removeChild() {} },
    createElement() {
      return { style: {}, hidden: false, textContent: "", id: "", className: "", children: [], setAttribute() {}, appendChild() {}, remove() {}, addEventListener() {} };
    },
    getElementById() { return null; }
  };
  const player = {
    MemberNumber: 1,
    Name: "Sub",
    IsPlayer() { return true; },
    ActivePoseMapping: { BodyUpper: "BaseUpper", BodyLower: "BaseLower" },
    PoseMapping: { BodyUpper: "BaseUpper", BodyLower: "BaseLower" },
    get ActivePose() { return Object.values(this.PoseMapping); },
    AllowedActivePoseMapping: {},
    ExtensionSettings: {}
  };
  const other = {
    MemberNumber: 77,
    Name: "Other",
    IsPlayer() { return false; },
    ActivePoseMapping: { BodyUpper: "BaseUpper", BodyLower: "BaseLower" },
    PoseMapping: { BodyUpper: "BaseUpper", BodyLower: "BaseLower" },
    get ActivePose() { return Object.values(this.PoseMapping); }
  };
  const events = { poseCalls: [], syncCalls: [], refreshCalls: [], routeCalls: [] };
  const background = { timers: 0, listeners: 0, observers: 0 };
  const window = {
    console: silentConsole,
    document,
    Player: player,
    CurrentScreen: "ChatRoom",
    Date,
    Promise,
    Math, JSON, Object, Array, String, Number, Boolean, Set, Map, RegExp,
    setTimeout(...args) { background.timers += 1; return setTimeout(...args); },
    setInterval(...args) { background.timers += 1; return setInterval(...args); },
    addEventListener() { background.listeners += 1; },
    MutationObserver: function MutationObserver() { background.observers += 1; },
    PoseFemale3DCG: plain(POSE_CATALOGUE),
    PoseAvailable(character, category, poseName) {
      if (character !== player) return true;
      const pose = POSE_RECORD[poseName];
      if (!pose || pose.Category !== category) return false;
      const allowed = character.AllowedActivePoseMapping || {};
      const list = allowed[category];
      return !Array.isArray(list) || list.includes(poseName);
    },
    PoseCategoryAvailable() { return true; },
    PoseCanChangeUnaidedStatus() { return 3; },
    ChatRoomOwnerPresenceRule() { return false; },
    ServerSend(type, payload) {
      events.syncCalls.push({ type, payload: plain(payload) });
    }
  };
  window.window = window;

  function install(name, impl) {
    installPath(window, name, function (...args) {
      return registry.invoke(name, args, impl, this);
    });
  }

  install("CharacterRefresh", function (C) {
    if (C === player) events.refreshCalls.push(plain(C.PoseMapping));
  });
  install("PoseSetActive", function (C, poseName, forceChange) {
    events.poseCalls.push({ target: C === player ? "player" : "other", poseName: poseName == null ? null : poseName });
    if (!C) return;
    const before = JSON.stringify(C.ActivePoseMapping);
    if (poseName == null) {
      C.ActivePoseMapping = { BodyUpper: "BaseUpper", BodyLower: "BaseLower" };
    } else {
      const pose = POSE_RECORD[poseName];
      if (!pose) return;
      if (pose.Category === "BodyFull" || forceChange === true) {
        C.ActivePoseMapping = { [pose.Category]: pose.Name };
      } else {
        delete C.ActivePoseMapping.BodyFull;
        C.ActivePoseMapping[pose.Category] = pose.Name;
      }
      if (C.ActivePoseMapping.BodyFull) {
        delete C.ActivePoseMapping.BodyUpper;
        delete C.ActivePoseMapping.BodyLower;
      } else {
        C.ActivePoseMapping.BodyUpper ??= "BaseUpper";
        C.ActivePoseMapping.BodyLower ??= "BaseLower";
      }
    }
    if (JSON.stringify(before) !== JSON.stringify(C.ActivePoseMapping)) {
      C.PoseMapping = { ...C.ActivePoseMapping };
      window.CharacterRefresh(C, false);
    }
  });

  window.DialogSelfMenuMapping = { Pose: {} };
  install("DialogSelfMenuMapping.Pose._ClickButton", function (mapping, C) {
    events.routeCalls.push("pose-menu");
    window.PoseSetActive(C, "BackCuffs");
    return "pose-menu";
  });
  install("ChatRoomToggleKneel", function () {
    events.routeCalls.push("toggle-kneel");
    window.PoseSetActive(window.Player, "Kneel");
    return "toggle-kneel";
  });
  install("ChatRoomAttemptStandMinigameEnd", function () {
    events.routeCalls.push("stand-minigame");
    window.PoseSetActive(window.Player, "BaseLower", true);
    return "stand-minigame";
  });
  install("ChatRoomKneelStandAssist", function (C) {
    events.routeCalls.push("assist");
    window.PoseSetActive(C, "Kneel");
    return "assist";
  });
  install("ChatRoomSafewordRevert", function () {
    events.routeCalls.push("safeword");
    window.PoseSetActive(window.Player, null);
    return "safeword";
  });

  window.PuppetClientModSDK = { api: registry.api };
  window.PuppetClientAccountStore = {
    memberNumber: "1",
    getRelationshipRecord() { return { parent: { memberNumber: "2", bondId: "bond-qa" } }; },
    getImposedControl() { return null; }
  };
  window.PuppetClientControls = {
    imposedRelationshipFor(store, actor) {
      return String(actor) === "2"
        ? { ok: true, relationshipId: "rel-qa" }
        : { ok: false, code: "NOT_TETHERED" };
    }
  };
  let capturedModule = null;
  window.PuppetClientPuppetFeatures = {
    registerModule(definition) { capturedModule = definition; }
  };

  const context = vm.createContext({
    window, document, console: silentConsole, Date, Promise,
    Math, JSON, Object, Array, String, Number, Boolean, Set, Map, RegExp
  });
  for (const [filename, source] of [
    ["Features/Position-Controller-Shared.js", positionSharedSource],
    ["Features/Position-Transition.js", positionTransitionSource],
    ["Features/Executors/Position-Controller.js", positionExecutorSource]
  ]) {
    vm.runInContext(source, context, { filename });
  }
  assert.ok(capturedModule, "Position Controller registers its Puppet feature module");
  assert.equal(capturedModule.id, "position-controller");

  const commands = new Map();
  const puppet = {
    registerCommand(name, handler, metadata) {
      commands.set(name, { handler, metadata });
      return () => {
        const current = commands.get(name);
        if (current && current.handler === handler) commands.delete(name);
      };
    },
    registerPresenceProvider() { return () => {}; },
    announce() {}
  };
  const cleanup = capturedModule.register(puppet);
  assert.equal(typeof cleanup, "function", "Position Controller returns its cleanup function");

  let revision = 0;
  function runCommand(name, payload, contextOverrides = {}) {
    const entry = commands.get(name);
    assert.ok(entry, "command is registered: " + name);
    revision += 1;
    const commandContext = {
      puppeteerId: "2",
      relationshipId: "rel-qa",
      controlRevision: revision,
      operationId: "op-qa-" + revision,
      requestId: "req-qa-" + revision,
      controlPayload: {},
      ...contextOverrides
    };
    return entry.handler(payload, commandContext);
  }
  function poseMap(character) { return plain((character || player).PoseMapping); }
  return {
    window, registry, player, other, events, background, commands,
    runCommand, cleanup, poseMap,
    set(payload) { return runCommand("positionController.set", payload); },
    get() { return runCommand("positionController.get", {}); },
    stop() { cleanup(); }
  };
}

// ---- Tests -------------------------------------------------------------

test("Block Wardrobe prevents real wardrobe and Change Clothes pathways, then restores them", async () => {
  const env = createInterfaceEnv();
  const { window, player, other, doc, registry, controllers, log } = env;
  const off = env.stateOf();
  const on = env.stateOf({ blockWardrobe: true });
  assert.equal(registry.count(), 0, "no hooks exist before any restriction is enabled");

  // Disabled: the real-like routes reach the game.
  assert.equal(player.CanChangeOwnClothes(), true);
  window.ChatRoomMenuPerformAction("Dress");
  assert.equal(window.CurrentScreen, "Appearance");
  assert.ok(log.includes("appearance-editor:self"));
  env.resetWorld();
  env.clearLog();
  await window.CharacterAppearanceWardrobeLoad(player);
  assert.equal(window.CurrentScreen, "Wardrobe");
  assert.ok(log.includes("wardrobe-load"));

  controllers.wardrobe.apply(on);
  assert.deepEqual(registry.names(), [
    "CharacterAppearanceLoadCharacter",
    "CharacterAppearanceReady",
    "CharacterAppearanceWardrobeLoad",
    "ChatRoomAppearanceLoadCharacter",
    "ChatRoomMenuPerformAction",
    "ChatRoomOpenWardrobeScreen",
    "ChatRoomTopMenuSync",
    "Player.CanChangeClothesOn",
    "WardrobeLoad",
    "WardrobeOpenCharacter",
    "WardrobeRun"
  ], "all verified wardrobe/change-clothes hooks are installed once");
  for (const name of registry.names()) assert.equal(registry.count(name), 1);

  env.resetWorld();
  env.clearLog();

  // Game permission check is truthful and self-only.
  assert.equal(player.CanChangeClothesOn(player), false, "self clothes change is denied");
  assert.equal(player.CanChangeOwnClothes(), false, "own clothes permission is denied");
  assert.equal(player.CanChangeClothesOn(other), true, "changing another character is not blocked by wardrobe");

  // Top menu Dress button / action dispatcher path.
  const menuResult = window.ChatRoomMenuPerformAction("Dress");
  assert.equal(menuResult, undefined, "Dress action is consumed before the game handler");
  assert.equal(window.CurrentScreen, "ChatRoom");
  assert.equal(log.includes("open-wardrobe-handler"), false);
  assert.equal(log.includes("appearance-editor:self"), false);

  // Direct chat-room wardrobe handler and Change Clothes (appearance) paths.
  assert.equal(window.ChatRoomOpenWardrobeScreen(), undefined);
  assert.equal(window.ChatRoomAppearanceLoadCharacter(player), undefined);
  assert.equal(window.CharacterAppearanceLoadCharacter(player, () => {}), undefined);
  assert.equal(window.CurrentScreen, "ChatRoom");
  assert.equal(log.includes("appearance-editor:self"), false);
  assert.equal(window.ChatRoomAppearanceLoadCharacter(other), "appearance-editor",
    "other-character appearance editor stays available while Block Player Interaction is off");
  assert.equal(log.includes("appearance-editor:other"), true);
  env.resetWorld();
  env.clearLog();

  // Appearance screen Wardrobe button and Wardrobe screen open/load/run.
  assert.equal(window.CharacterAppearanceWardrobeLoad(player), undefined);
  const openPromise = window.WardrobeOpenCharacter(player);
  assert.ok(openPromise && typeof openPromise.then === "function");
  const loadPromise = window.WardrobeLoad();
  assert.ok(loadPromise && typeof loadPromise.then === "function");
  await Promise.all([openPromise, loadPromise]);
  assert.equal(window.CurrentScreen, "ChatRoom");
  assert.equal(log.includes("wardrobe-load"), false);
  assert.equal(log.includes("wardrobe-open:self"), false);

  // The Appearance editor Accept path (Change Clothes commit) is blocked.
  assert.equal(window.CharacterAppearanceReady(player), undefined);
  assert.equal(log.includes("appearance-commit:self"), false);
  assert.equal(window.CharacterAppearanceReady(other), "appearance-ready");
  assert.equal(log.includes("appearance-commit:other"), true);

  // Already-open Appearance/Change Clothes editor closes when the block turns on.
  controllers.wardrobe.apply(off);
  env.resetWorld();
  env.clearLog();
  window.ChatRoomAppearanceLoadCharacter(player);
  assert.equal(window.CurrentScreen, "Appearance");
  controllers.wardrobe.apply(on);
  assert.equal(window.CurrentScreen, "ChatRoom", "open Change Clothes editor is closed");
  assert.ok(log.includes("appearance-exit"));

  // Already-open Wardrobe screen closes when the block turns on.
  controllers.wardrobe.apply(off);
  env.resetWorld();
  window.CurrentScreen = "Wardrobe";
  controllers.wardrobe.apply(on);
  assert.equal(window.CurrentScreen, "ChatRoom", "open Wardrobe screen is closed");

  // The shared pink marker is applied to the Dress button only and BC's own
  // menu state reflects the real hook result.
  window.ChatRoomTopMenuSync();
  assert.equal(window.topMenu.dressBlocked, true);
  assert.equal(window.topMenu.exitBlocked, false);
  assert.equal(env.dressButton.getAttribute("data-pc-interface-blocked"), "true");
  assert.equal(env.exitButton.getAttribute("data-pc-interface-blocked"), null);
  assert.equal(doc.styles().length, 1);
  assert.ok(doc.getElementById("pc-interface-wardrobe-style"));
  const style = doc.getElementById("pc-interface-wardrobe-style").textContent;
  assert.equal(/background\s*:/.test(style), false, "original Dress button background is preserved");

  // Repeated apply is idempotent.
  controllers.wardrobe.apply(on);
  assert.equal(registry.count(), 11, "no duplicate hooks after repeated apply");
  assert.equal(doc.styles().length, 1, "no duplicate style node");

  // Unrelated actions keep working while Block Wardrobe is active.
  assert.equal(window.ChatRoomMenuPerformAction("Cut"), "cut");
  env.clearLog();
  assert.equal(window.ChatRoomMenuPerformAction("Exit"), "attempted");
  assert.ok(log.includes("leave"), "Block Wardrobe does not affect room leaving");
  env.resetWorld();
  env.clearLog();

  // Disable restores every route and removes every hook/tag/style.
  controllers.wardrobe.apply(off);
  assert.equal(registry.count(), 0, "all wardrobe hooks are removed on disable");
  assert.equal(doc.styles().length, 0, "style node is removed on disable");
  assert.equal(env.dressButton.getAttribute("data-pc-interface-blocked"), null);
  window.ChatRoomTopMenuSync();
  assert.equal(window.topMenu.dressBlocked, false);
  assert.equal(player.CanChangeOwnClothes(), true);
  window.ChatRoomMenuPerformAction("Dress");
  assert.equal(window.CurrentScreen, "Appearance");
  env.resetWorld();
  env.clearLog();
  await window.CharacterAppearanceWardrobeLoad(player);
  assert.equal(window.CurrentScreen, "Wardrobe");
  assert.ok(log.includes("wardrobe-load"));

  env.destroyAll();
});

test("Block Wardrobe and Block Player Interaction coexist on the shared appearance route", () => {
  const env = createInterfaceEnv();
  const { window, player, other, registry, controllers } = env;
  const off = env.stateOf();
  const wardrobe = env.stateOf({ blockWardrobe: true });
  const interaction = env.stateOf({ blockPlayerInteraction: true, blockSelf: false });
  const both = env.stateOf({ blockWardrobe: true, blockPlayerInteraction: true, blockSelf: false });

  env.resetWorld();
  env.clearLog();
  controllers.wardrobe.apply(wardrobe);
  assert.equal(registry.count("ChatRoomAppearanceLoadCharacter"), 1);
  assert.equal(window.ChatRoomAppearanceLoadCharacter(player), undefined,
    "wardrobe blocks the SUB's own appearance editor");
  assert.equal(window.ChatRoomAppearanceLoadCharacter(other), "appearance-editor",
    "wardrobe alone leaves other-character appearance to interaction");

  env.resetWorld();
  controllers.interaction.apply(interaction);
  assert.equal(registry.count("ChatRoomAppearanceLoadCharacter"), 2,
    "both controllers own one hook on the shared pathway");
  env.resetWorld();
  env.clearLog();
  assert.equal(window.ChatRoomAppearanceLoadCharacter(other), undefined,
    "interaction blocks another character's appearance editor");
  assert.equal(window.ChatRoomAppearanceLoadCharacter(player), undefined,
    "wardrobe still blocks the SUB's own appearance editor");
  assert.equal(env.log.includes("appearance-editor"), false);

  controllers.wardrobe.apply(off);
  env.resetWorld();
  assert.equal(window.ChatRoomAppearanceLoadCharacter(player), "appearance-editor",
    "interaction alone leaves self appearance usable while Also Block Self is off");
  env.resetWorld();
  assert.equal(window.ChatRoomAppearanceLoadCharacter(other), undefined);

  controllers.interaction.apply(off);
  env.resetWorld();
  assert.equal(window.ChatRoomAppearanceLoadCharacter(player), "appearance-editor");
  env.resetWorld();
  assert.equal(window.ChatRoomAppearanceLoadCharacter(other), "appearance-editor");
  assert.equal(registry.count(), 0);
  controllers.wardrobe.apply(env.stateOf({ blockWardrobe: true }));
  controllers.interaction.apply(env.stateOf({ blockPlayerInteraction: true, blockSelf: false }));
  assert.equal(registry.count("ChatRoomAppearanceLoadCharacter"), 2);
  assert.equal(registry.count("ChatRoomFocusCharacter"), 1);
  assert.equal(registry.count("Player.CanChangeClothesOn"), 1);
  controllers.wardrobe.apply(off);
  controllers.interaction.apply(off);
  env.destroyAll();
});

test("Block Leaving blocks room exit and pending slow-leave while forced exits still work", () => {
  const env = createInterfaceEnv();
  const { window, player, state, registry, controllers, log } = env;
  const off = env.stateOf();
  const on = env.stateOf({ blockLeaving: true });

  controllers.leaving.apply(on);
  assert.deepEqual(registry.names(), [
    "ChatRoomAttemptLeave", "ChatRoomCanLeave", "ChatRoomMenuPerformAction", "ChatRoomTopMenuSync"
  ]);
  assert.equal(registry.count(), 4);

  // Visible Exit button state and every direct SUB route.
  window.ChatRoomTopMenuSync();
  assert.equal(window.topMenu.exitBlocked, true, "BC-visible exit state reflects the block");
  assert.equal(env.exitButton.getAttribute("data-pc-interface-blocked"), "true");
  assert.equal(window.ChatRoomCanLeave(), false);
  assert.equal(window.ChatRoomMenuPerformAction("Exit"), false);
  assert.equal(window.ChatRoomAttemptLeave(), false, "keybinding/direct leave attempt is blocked");
  assert.equal(window.CurrentScreen, "ChatRoom");
  assert.equal(log.includes("leave"), false, "ChatRoomLeave never runs for the blocked SUB");
  assert.equal(window.ChatRoomMenuPerformAction("Cut"), "cut", "unrelated menu actions work");
  assert.equal(window.ChatRoomMenuPerformAction("Kneel"), "kneel");

  // A slow leave that started before enabling is interrupted on the next room frame.
  controllers.leaving.apply(off);
  env.resetWorld();
  env.clearLog();
  state.slow = true;
  assert.equal(window.ChatRoomAttemptLeave(), "attempted");
  assert.ok(log.includes("slow-leave-start"), "slow leave was pending before the block");
  assert.equal(state.slowTimer > 0, true);
  controllers.leaving.apply(on);
  env.clearLog();
  window.ChatRoomRun();
  assert.ok(log.includes("slow-leave-interrupt"), "pending slow leave is interrupted");
  assert.equal(state.slowTimer, 0);
  state.time += 20000;
  window.ChatRoomRun();
  assert.equal(log.includes("leave"), false);
  assert.equal(window.CurrentScreen, "ChatRoom");

  // Server/forced exits call ChatRoomLeave directly and must keep working.
  env.clearLog();
  assert.equal(window.ChatRoomLeave(), "left");
  assert.ok(log.includes("leave"));
  assert.equal(window.CurrentScreen, "ChatSearch");

  // BCX-style pre-existing hook on ChatRoomCanLeave is chained, not destroyed.
  env.resetWorld();
  env.clearLog();
  let bcxHookCalls = 0;
  const removeBcx = window.PuppetClientModSDK.api.hookFunction(
    "ChatRoomCanLeave", 150, (args, next) => { bcxHookCalls += 1; return next(args); });
  // Higher priority than ours: BCX runs first, calls next and our hook blocks.
  assert.equal(window.ChatRoomCanLeave(), false);
  assert.equal(bcxHookCalls, 1, "pre-existing BCX hook still runs and chains into ours");
  assert.equal(registry.count("ChatRoomCanLeave"), 2, "both hook entries exist");
  assert.equal(window.ChatRoomAttemptLeave(), false);

  // Disabling removes only our hooks and restores normal leaving and slow leave.
  controllers.leaving.apply(off);
  assert.equal(registry.count("ChatRoomCanLeave"), 1, "only the BCX hook remains");
  assert.equal(registry.count(), 1);
  window.ChatRoomTopMenuSync();
  assert.equal(window.topMenu.exitBlocked, false);
  assert.equal(env.exitButton.getAttribute("data-pc-interface-blocked"), null);
  assert.equal(env.doc.styles().length, 0);
  const bcxBeforeAllowedCheck = bcxHookCalls;
  assert.equal(window.ChatRoomCanLeave(), true);
  assert.equal(bcxHookCalls, bcxBeforeAllowedCheck + 1, "BCX hook chains normally after disable");
  env.resetWorld();
  env.clearLog();
  state.slow = false;
  assert.equal(window.ChatRoomMenuPerformAction("Exit"), "attempted");
  assert.equal(window.CurrentScreen, "ChatSearch");
  assert.ok(log.includes("leave"), "normal exit works after disable");
  env.resetWorld();
  env.clearLog();
  state.slow = true;
  window.ChatRoomAttemptLeave();
  state.time += 6000;
  window.ChatRoomRun();
  assert.ok(log.includes("leave"), "normal slow-leave completion works after disable");
  removeBcx();
  assert.equal(registry.count(), 0);
  env.destroyAll();
});

test("Interface controllers roll back partial hooks, reject apply after destroy and add no background work", () => {
  // Rollback cases for each controller.
  for (const scenario of [
    { name: "Leaving", create: env => env.controllers.leaving, failAt: "ChatRoomMenuPerformAction", state: env => env.stateOf({ blockLeaving: true }) },
    { name: "Wardrobe", create: env => env.controllers.wardrobe, failAt: "WardrobeLoad", state: env => env.stateOf({ blockWardrobe: true }) },
    { name: "Interaction", create: env => env.controllers.interaction, failAt: "InformationSheetLoadCharacter", state: env => env.stateOf({ blockPlayerInteraction: true, blockSelf: false }) }
  ]) {
    const env = createInterfaceEnv();
    const controller = scenario.create(env);
    const on = scenario.state(env);
    env.registry.failOn(scenario.failAt);
    assert.throws(() => controller.apply(on), /simulated hook failure/,
      scenario.name + " fails closed when a hook cannot be installed");
    assert.equal(env.registry.count(), 0, scenario.name + " removes earlier hooks after a partial failure");
    assert.equal(env.doc.styles().length, 0, scenario.name + " leaves no style node after rollback");
    assert.equal(env.exitButton.getAttribute("data-pc-interface-blocked"), null);
    assert.equal(env.dressButton.getAttribute("data-pc-interface-blocked"), null);
    env.registry.clearFail();
    controller.apply(on);
    assert.ok(env.registry.count() > 0, scenario.name + " installs normally after the failure is gone");
    controller.apply(on);
    controller.destroy();
    assert.equal(env.registry.count(), 0, scenario.name + " destroy removes every hook");
    assert.equal(env.doc.styles().length, 0);
    assert.throws(() => controller.apply(on), /destroyed/i, scenario.name + " rejects apply after destroy");
    controller.destroy();
    assert.equal(env.background.timers, 0);
    assert.equal(env.background.listeners, 0);
    assert.equal(env.background.observers, 0);
    assert.equal(env.background.network, 0);
    env.destroyAll();
  }

  // BCX-style hook on Player.CanChangeClothesOn is preserved through enable/disable.
  const env = createInterfaceEnv();
  let bcxCalls = 0;
  const removeBcx = env.window.PuppetClientModSDK.api.hookFunction(
    "Player.CanChangeClothesOn", 100, (args, next) => { bcxCalls += 1; return next(args); });
  env.controllers.wardrobe.apply(env.stateOf({ blockWardrobe: true }));
  assert.equal(env.player.CanChangeOwnClothes(), false);
  assert.equal(bcxCalls, 1, "BCX hook chains before the blocking hook");
  env.controllers.wardrobe.apply(env.stateOf());
  assert.equal(env.player.CanChangeOwnClothes(), true);
  assert.equal(bcxCalls, 2, "BCX hook still runs after the restriction is disabled");
  assert.equal(env.registry.count(), 1, "the BCX hook itself is not removed");
  removeBcx();
  assert.equal(env.registry.count(), 0);

  // No timers, observers, DOM listeners or network APIs in the blocking runtime.
  const forbidden = [
    /\bsetTimeout\s*\(/, /\bsetInterval\s*\(/, /\brequestAnimationFrame\s*\(/,
    /\bMutationObserver\b/, /\baddEventListener\s*\(/, /\bServerSend\s*\(/,
    /\bChatRoomChat\b/, /\bChatRoomMessage\b/, /\bfetch\s*\(/, /\bXMLHttpRequest\b/,
    /\bWebSocket\b/, /\binnerHTML\b/
  ];
  for (const [file, source] of [
    ["Features/Interface-Control-Marker.js", markerSource],
    ["Features/Executors/Interface-Control-Leaving.js", leavingSource],
    ["Features/Executors/Interface-Control-Wardrobe.js", wardrobeSource],
    ["Features/Executors/Interface-Control-Interaction.js", interactionSource]
  ]) {
    const code = stripComments(source);
    for (const pattern of forbidden) {
      assert.equal(pattern.test(code), false, file + " must not use " + pattern);
    }
  }
  env.destroyAll();
});

test("Position Lock blocks real manual and direct pose routes, preserves other targets and releases on Safeword", () => {
  const env = createPositionEnv();
  const { window, registry, player, other, events, poseMap } = env;
  const positionHookNames = [
    "PoseSetActive",
    "DialogSelfMenuMapping.Pose._ClickButton",
    "ChatRoomToggleKneel",
    "ChatRoomAttemptStandMinigameEnd",
    "ChatRoomKneelStandAssist",
    "CharacterRefresh",
    "ChatRoomSafewordRevert"
  ];
  assert.deepEqual(registry.names(), positionHookNames.slice().sort(),
    "Position Controller owns exactly its seven hooks");
  for (const name of positionHookNames) assert.equal(registry.count(name), 1);

  const locked = env.set({
    upperPose: "Yoked", lowerPose: "BaseLower", fullPose: null, lockEnabled: true
  });
  assert.equal(locked.lockEnabled, true);
  assert.equal(locked.lockState, "active");
  assert.deepEqual(poseMap(player), { BodyUpper: "Yoked", BodyLower: "BaseLower" });
  assert.equal(locked.availability.upper.Yoked.available, true);
  assert.equal(events.syncCalls.filter(call => call.type === "ChatRoomCharacterPoseUpdate").length, 1,
    "applying the lock sends one pose sync");

  const poseCallsBefore = events.poseCalls.length;
  const refreshBefore = events.refreshCalls.length;
  const syncBefore = events.syncCalls.length;

  // Every manual UI route is blocked before the game action executes.
  assert.equal(window.DialogSelfMenuMapping.Pose._ClickButton({}, player, { Category: "BodyUpper", Name: "BackCuffs" }), undefined);
  assert.equal(window.ChatRoomToggleKneel(), undefined);
  assert.equal(window.ChatRoomAttemptStandMinigameEnd(), undefined);
  assert.equal(window.ChatRoomKneelStandAssist(player), undefined);
  assert.equal(events.routeCalls.length, 0, "no blocked route reaches the game handler");
  assert.equal(events.poseCalls.length, poseCallsBefore);
  assert.equal(events.refreshCalls.length, refreshBefore);
  assert.equal(events.syncCalls.length, syncBefore);
  assert.deepEqual(poseMap(player), { BodyUpper: "Yoked", BodyLower: "BaseLower" });

  // Named direct PoseSetActive calls (BCX pose commands, scripts) on the Player are stopped.
  assert.equal(window.PoseSetActive(player, "OverTheHead"), undefined);
  assert.equal(window.PoseSetActive(player, "AllFours", true), undefined);
  assert.equal(events.poseCalls.length, poseCallsBefore);
  assert.deepEqual(poseMap(player), { BodyUpper: "Yoked", BodyLower: "BaseLower" });

  // BC's room/NPC null reset (for example the maid event) reaches the game
  // function, and CharacterRefresh reconciliation restores the locked pose.
  const resetStart = events.poseCalls.length;
  assert.equal(window.PoseSetActive(player, null), undefined);
  assert.ok(events.poseCalls.length > resetStart, "null reset reaches the game function");
  assert.deepEqual(poseMap(player), { BodyUpper: "Yoked", BodyLower: "BaseLower" },
    "locked pose is reconciled after the null reset");

  // Other characters and other routes are not affected by the Player-targeted lock.
  const otherStart = events.poseCalls.length;
  assert.equal(window.ChatRoomKneelStandAssist(other), "assist");
  assert.deepEqual(poseMap(other), { BodyUpper: "BaseUpper", BodyLower: "Kneel" });
  assert.equal(window.PoseSetActive(other, "Yoked"), undefined);
  assert.deepEqual(poseMap(other), { BodyUpper: "Yoked", BodyLower: "Kneel" });
  assert.equal(events.poseCalls.length, otherStart + 2);

  // Pre-existing BCX-style hooks: higher priority chains into ours and is kept;
  // a lower priority hook is skipped while the Player action is blocked.
  let higherCalls = 0;
  let lowerCalls = 0;
  const removeHigher = window.PuppetClientModSDK.api.hookFunction(
    "PoseSetActive", 150, (args, next) => { higherCalls += 1; return next(args); });
  const removeLower = window.PuppetClientModSDK.api.hookFunction(
    "PoseSetActive", 50, (args, next) => { lowerCalls += 1; return next(args); });
  window.PoseSetActive(player, "BackCuffs");
  assert.equal(higherCalls, 1, "higher-priority existing hook remains in the chain");
  assert.equal(lowerCalls, 0, "blocked Player pose does not reach lower hooks or the game");
  assert.deepEqual(poseMap(player), { BodyUpper: "Yoked", BodyLower: "BaseLower" });

  // The Puppeteer's own lock update still applies through internalApply.
  const changed = env.set({ upperPose: "BackBoxTie", lockEnabled: true });
  assert.equal(changed.lockEnabled, true);
  assert.equal(changed.lockState, "active");
  assert.deepEqual(poseMap(player), { BodyUpper: "BackBoxTie", BodyLower: "BaseLower" },
    "Position Controller can still change its own locked pose");

  // Unlock restores manual routes and the BCX hook chain.
  const lowerBeforeUnlock = lowerCalls;
  const unlocked = env.set({ lockEnabled: false });
  assert.equal(unlocked.lockEnabled, false);
  assert.equal(unlocked.lockState, "disabled");
  assert.equal(window.ChatRoomToggleKneel(), "toggle-kneel");
  assert.deepEqual(poseMap(player), { BodyUpper: "BackBoxTie", BodyLower: "Kneel" });
  assert.equal(lowerCalls, lowerBeforeUnlock + 1, "lower-priority hook runs again after unlock");
  assert.equal(events.routeCalls.filter(item => item === "toggle-kneel").length, 1);

  // Re-lock, then verify native Safeword release is never blocked.
  const relocked = env.set({ upperPose: "BackCuffs", lockEnabled: true });
  assert.equal(relocked.lockEnabled, true);
  assert.equal(window.PoseSetActive(player, "Yoked"), undefined, "locked again");
  assert.equal(window.ChatRoomSafewordRevert(), "safeword");
  assert.deepEqual(poseMap(player), { BodyUpper: "BaseUpper", BodyLower: "BaseLower" },
    "Safeword can restore the default pose while the lock was active");
  assert.equal(env.get().lockEnabled, false, "Safeword releases the lock");

  // Cleanup removes all Position hooks; direct pose changes work afterwards.
  env.stop();
  removeHigher();
  removeLower();
  for (const name of positionHookNames) {
    assert.equal(registry.count(name), 0, "executor cleanup removes " + name);
  }
  assert.equal(registry.count(), 0, "no position hooks remain after cleanup");
  window.PoseSetActive(player, "Yoked");
  assert.equal(poseMap(player).BodyUpper, "Yoked");
  assert.equal(env.background.timers, 0);
  assert.equal(env.background.listeners, 0);
  assert.equal(env.background.observers, 0);
});
