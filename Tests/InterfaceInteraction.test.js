"use strict";

// Focused coverage for Interface Control — Block Player Interaction and the
// Also Block Self option. Loads the real shared model and interaction
// controller in a Node VM with a Mod SDK-compatible hook harness and verifies
// the verified Bondage Club pathways, identity checks, lazy hook lifecycle,
// immediate Also Block Self updates, fail-closed errors and cleanup.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const root = path.resolve(__dirname, "..");
const read = relative => fs.readFileSync(path.join(root, relative), "utf8");

const sharedSource = read("Features/Interface-Control-Shared.js");
const interactionSource = read("Features/Executors/Interface-Control-Interaction.js");
const silentConsole = { info() {}, warn() {}, error() {}, log() {} };

const OFF = Object.freeze({
  blockLeaving: false,
  blockWardrobe: false,
  blockPlayerInteraction: false,
  blockSelf: false
});
const ONLY_INTERACTION = Object.freeze({
  blockLeaving: false,
  blockWardrobe: false,
  blockPlayerInteraction: true,
  blockSelf: false
});
const WITH_SELF = Object.freeze({
  blockLeaving: false,
  blockWardrobe: false,
  blockPlayerInteraction: true,
  blockSelf: true
});

function createHookApi(overrides = {}) {
  const hooks = new Map();
  const calls = [];
  let nextId = 0;

  function hookFunction(name, priority, callback) {
    if (typeof name !== "string" || !name) throw new Error("Expected function name");
    if (typeof priority !== "number") throw new Error("Expected priority number");
    if (typeof callback !== "function") throw new Error("Expected hook function");
    if (typeof overrides.beforeHook === "function") overrides.beforeHook(name);
    const id = ++nextId;
    const list = hooks.get(name) || [];
    list.push({ id, priority, callback });
    list.sort((a, b) => b.priority - a.priority);
    hooks.set(name, list);
    return () => {
      const current = hooks.get(name) || [];
      const index = current.findIndex(item => item.id === id);
      if (index >= 0) current.splice(index, 1);
      if (current.length === 0) hooks.delete(name);
    };
  }

  // Mirrors BC Mod SDK ordering: higher priority runs first; next(args)
  // forwards to the next hook and finally to the original function.
  function invoke(name, args, original) {
    const list = (hooks.get(name) || []).slice();
    let runner = a => {
      calls.push({ name, args: Array.isArray(a) ? a.slice() : a });
      return typeof original === "function" ? original(...a) : undefined;
    };
    for (let index = list.length - 1; index >= 0; index -= 1) {
      const callback = list[index].callback;
      const downstream = runner;
      runner = a => callback(a, nextArgs => {
        if (!Array.isArray(nextArgs)) {
          throw new Error("Mod SDK next hook requires an args array");
        }
        return downstream(nextArgs);
      });
    }
    return runner(args);
  }

  function hookNames() {
    return [...hooks.keys()].sort();
  }

  function hookIds() {
    return [...hooks.values()].flat().map(item => item.id).sort((a, b) => a - b);
  }

  return { api: { hookFunction }, hooks, calls, invoke, hookNames, hookIds };
}

function createCharacter(memberNumber, name, extra = {}) {
  return {
    MemberNumber: memberNumber,
    ID: memberNumber,
    Name: name,
    Nickname: name,
    ...extra
  };
}

function createHarness(overrides = {}) {
  const hookApi = createHookApi(overrides);
  const player = createCharacter(1, "Sub", {
    ID: 0,
    IsPlayer() { return true; }
  });
  const other = createCharacter(2, "Other", {
    IsPlayer() { return false; }
  });
  const otherTwo = createCharacter(3, "OtherTwo", {
    IsPlayer() { return false; }
  });
  const originalCalls = [];
  const original = name => (...args) => {
    originalCalls.push({ name, args });
    return "original:" + name;
  };
  const window = {
    console: silentConsole,
    Player: player,
    InnerWidth: 1920,
    ChatRoomCharacterViewClickCharacter: original("ChatRoomCharacterViewClickCharacter"),
    ChatRoomFocusCharacter: original("ChatRoomFocusCharacter"),
    InformationSheetLoadCharacter: original("InformationSheetLoadCharacter"),
    ChatRoomAppearanceLoadCharacter: original("ChatRoomAppearanceLoadCharacter"),
    ContextualMenu: {
      show: original("ContextualMenu.show")
    }
  };
  window.window = window;
  const context = vm.createContext({ window, console: silentConsole });
  vm.runInContext(sharedSource, context, { filename: "Features/Interface-Control-Shared.js" });
  vm.runInContext(interactionSource, context, { filename: "Features/Executors/Interface-Control-Interaction.js" });
  const factory = window.PuppetClientInterfaceInteraction;
  const controller = factory.create({ modApi: hookApi.api });
  return { window, context, hookApi, originalCalls, factory, controller, player, other, otherTwo };
}

function invokeAll(h, expectOriginal = true) {
  const results = {};
  const before = h.originalCalls.length;
  results.click = h.hookApi.invoke("ChatRoomCharacterViewClickCharacter", [h.other], h.window.ChatRoomCharacterViewClickCharacter);
  results.focus = h.hookApi.invoke("ChatRoomFocusCharacter", [h.other], h.window.ChatRoomFocusCharacter);
  results.profile = h.hookApi.invoke("InformationSheetLoadCharacter", [h.other], h.window.InformationSheetLoadCharacter);
  results.appearance = h.hookApi.invoke("ChatRoomAppearanceLoadCharacter", [h.other], h.window.ChatRoomAppearanceLoadCharacter);
  results.menu = h.hookApi.invoke("ContextualMenu.show", ["character", { character: h.other }, {}], h.window.ContextualMenu.show);
  results.originalCalls = h.originalCalls.length - before;
  if (expectOriginal) assert.ok(results.originalCalls > 0, "original actions still run");
  return results;
}

test("interaction controller exposes a frozen factory and installs nothing while inactive", () => {
  const h = createHarness();
  assert.ok(h.factory && typeof h.factory.create === "function");
  assert.equal(Object.isFrozen(h.factory), true);
  assert.equal(typeof h.controller.apply, "function");
  assert.equal(typeof h.controller.destroy, "function");

  h.controller.apply(OFF);
  assert.deepEqual(h.hookApi.hookNames(), [], "no hooks before enabling");

  const click = h.hookApi.invoke("ChatRoomCharacterViewClickCharacter", [h.other], h.window.ChatRoomCharacterViewClickCharacter);
  assert.equal(click, "original:ChatRoomCharacterViewClickCharacter");
  const focus = h.hookApi.invoke("ChatRoomFocusCharacter", [h.other], h.window.ChatRoomFocusCharacter);
  assert.equal(focus, "original:ChatRoomFocusCharacter");
  h.controller.apply({ blockLeaving: true, blockWardrobe: true, blockPlayerInteraction: false, blockSelf: true });
  assert.deepEqual(h.hookApi.hookNames(), [], "other Interface Control restrictions do not install interaction hooks");
  h.controller.destroy();
});

test("Block Player Interaction blocks other players on every verified pathway, with Also Block Self OFF", () => {
  const h = createHarness();
  h.controller.apply(ONLY_INTERACTION);
  assert.deepEqual(h.hookApi.hookNames(), [
    "ChatRoomAppearanceLoadCharacter",
    "ChatRoomCharacterViewClickCharacter",
    "ChatRoomFocusCharacter",
    "ContextualMenu.show",
    "InformationSheetLoadCharacter"
  ], "all five owned hooks are installed");

  for (const list of h.hookApi.hooks.values()) {
    for (const item of list) assert.equal(item.priority, 100, "hooks run before game/BCX default handlers");
  }

  const before = h.originalCalls.length;
  assert.equal(h.hookApi.invoke("ChatRoomCharacterViewClickCharacter", [h.other, 0, 0, 1, 10, 10], h.window.ChatRoomCharacterViewClickCharacter), true, "left-click/tap on another sprite is consumed");
  assert.equal(h.hookApi.invoke("ChatRoomFocusCharacter", [h.other], h.window.ChatRoomFocusCharacter), undefined, "focus is not opened");
  assert.equal(h.hookApi.invoke("InformationSheetLoadCharacter", [h.other], h.window.InformationSheetLoadCharacter), undefined, "profile is not opened");
  assert.equal(h.hookApi.invoke("ChatRoomAppearanceLoadCharacter", [h.other], h.window.ChatRoomAppearanceLoadCharacter), undefined, "other appearance editor is not opened");
  assert.equal(h.hookApi.invoke("ContextualMenu.show", ["character", { character: h.other }, {}], h.window.ContextualMenu.show), false, "character context menu is not shown");
  assert.equal(h.originalCalls.length, before, "no blocked pathway reaches the game implementation");

  // Self remains available while Also Block Self is OFF.
  assert.equal(h.hookApi.invoke("ChatRoomCharacterViewClickCharacter", [h.player, 0, 0, 1, 10, 10], h.window.ChatRoomCharacterViewClickCharacter), "original:ChatRoomCharacterViewClickCharacter");
  assert.equal(h.hookApi.invoke("ChatRoomFocusCharacter", [h.player], h.window.ChatRoomFocusCharacter), "original:ChatRoomFocusCharacter");
  assert.equal(h.hookApi.invoke("InformationSheetLoadCharacter", [h.player], h.window.InformationSheetLoadCharacter), "original:InformationSheetLoadCharacter");
  assert.equal(h.hookApi.invoke("ContextualMenu.show", ["character", { character: h.player }, {}], h.window.ContextualMenu.show), "original:ContextualMenu.show");

  // Own appearance loading stays under Block Wardrobe even with interaction on.
  assert.equal(h.hookApi.invoke("ChatRoomAppearanceLoadCharacter", [h.player], h.window.ChatRoomAppearanceLoadCharacter), "original:ChatRoomAppearanceLoadCharacter");

  // Chat and non-character calls are untouched; every other player is blocked.
  assert.equal(h.hookApi.invoke("ContextualMenu.show", ["chatMessage", { messageElement: {} }, {}], h.window.ContextualMenu.show), "original:ContextualMenu.show");
  assert.equal(h.hookApi.invoke("ChatRoomFocusCharacter", [h.otherTwo], h.window.ChatRoomFocusCharacter), undefined, "a second other player is blocked too");
  assert.equal(h.hookApi.invoke("ChatRoomCharacterViewClickCharacter", [h.otherTwo], h.window.ChatRoomCharacterViewClickCharacter), true);
  assert.equal(h.hookApi.invoke("ChatRoomFocusCharacter", [null], h.window.ChatRoomFocusCharacter), "original:ChatRoomFocusCharacter");
  assert.equal(h.hookApi.invoke("ChatRoomFocusCharacter", ["not-a-character"], h.window.ChatRoomFocusCharacter), "original:ChatRoomFocusCharacter");
  assert.equal(h.hookApi.invoke("ContextualMenu.show", ["character", null, {}], h.window.ContextualMenu.show), "original:ContextualMenu.show");
  h.controller.destroy();
});

test("Also Block Self takes effect immediately without reinstalling hooks", () => {
  const h = createHarness();
  h.controller.apply(ONLY_INTERACTION);
  const idsBefore = h.hookApi.hookIds();
  const countBefore = h.hookApi.hookIds().length;

  h.controller.apply(WITH_SELF);
  assert.deepEqual(h.hookApi.hookIds(), idsBefore, "same hook registrations are kept");
  assert.equal(h.hookApi.hookIds().length, countBefore, "no duplicate hooks");

  const before = h.originalCalls.length;
  assert.equal(h.hookApi.invoke("ChatRoomCharacterViewClickCharacter", [h.player, 0, 0, 1, 10, 10], h.window.ChatRoomCharacterViewClickCharacter), true);
  assert.equal(h.hookApi.invoke("ChatRoomFocusCharacter", [h.player], h.window.ChatRoomFocusCharacter), undefined);
  assert.equal(h.hookApi.invoke("InformationSheetLoadCharacter", [h.player], h.window.InformationSheetLoadCharacter), undefined);
  assert.equal(h.hookApi.invoke("ContextualMenu.show", ["character", { character: h.player }, {}], h.window.ContextualMenu.show), false);
  assert.equal(h.originalCalls.length, before, "own character pathways are blocked");
  // Other players stay blocked.
  assert.equal(h.hookApi.invoke("ChatRoomCharacterViewClickCharacter", [h.other], h.window.ChatRoomCharacterViewClickCharacter), true);
  assert.equal(h.hookApi.invoke("ContextualMenu.show", ["character", { character: h.other }, {}], h.window.ContextualMenu.show), false);
  // Own appearance/wardrobe control remains independent for Block Wardrobe.
  assert.equal(h.hookApi.invoke("ChatRoomAppearanceLoadCharacter", [h.player], h.window.ChatRoomAppearanceLoadCharacter), "original:ChatRoomAppearanceLoadCharacter");

  // Turning Also Block Self back off restores own character interaction with
  // the same hook registrations.
  h.controller.apply(ONLY_INTERACTION);
  assert.deepEqual(h.hookApi.hookIds(), idsBefore);
  assert.equal(h.hookApi.invoke("ChatRoomCharacterViewClickCharacter", [h.player], h.window.ChatRoomCharacterViewClickCharacter), "original:ChatRoomCharacterViewClickCharacter");
  assert.equal(h.hookApi.invoke("ChatRoomFocusCharacter", [h.player], h.window.ChatRoomFocusCharacter), "original:ChatRoomFocusCharacter");
  h.controller.destroy();
});

test("identity uses BC player data, not names, position or sprite order", () => {
  const h = createHarness();
  h.controller.apply(ONLY_INTERACTION);

  // Remote player with the same display name as the SUB is still blocked.
  const impostor = createCharacter(9, "Sub", { IsPlayer() { return false; } });
  assert.equal(h.hookApi.invoke("ChatRoomFocusCharacter", [impostor], h.window.ChatRoomFocusCharacter), undefined);
  assert.equal(h.hookApi.invoke("ChatRoomCharacterViewClickCharacter", [impostor], h.window.ChatRoomCharacterViewClickCharacter), true);

  // Member number match identifies self even when IsPlayer is absent.
  const selfByMember = { MemberNumber: 1, Name: "Different Name" };
  assert.equal(h.hookApi.invoke("ChatRoomFocusCharacter", [selfByMember], h.window.ChatRoomFocusCharacter), "original:ChatRoomFocusCharacter");

  // Local ID === 0 identifies self on BC player characters.
  const selfById = { ID: 0, Name: "Whatever" };
  assert.equal(h.hookApi.invoke("ChatRoomFocusCharacter", [selfById], h.window.ChatRoomFocusCharacter), "original:ChatRoomFocusCharacter");

  // Strict identity comparison to the Player object itself.
  const selfObject = { MemberNumber: 1, IsPlayer() { return true; } };
  assert.equal(h.hookApi.invoke("ChatRoomFocusCharacter", [selfObject], h.window.ChatRoomFocusCharacter), "original:ChatRoomFocusCharacter");

  // With Also Block Self on, identity still blocks the same self object.
  h.controller.apply(WITH_SELF);
  assert.equal(h.hookApi.invoke("ChatRoomFocusCharacter", [h.player], h.window.ChatRoomFocusCharacter), undefined);
  assert.equal(h.hookApi.invoke("ChatRoomFocusCharacter", [selfByMember], h.window.ChatRoomFocusCharacter), undefined);
  assert.equal(h.hookApi.invoke("ChatRoomFocusCharacter", [selfById], h.window.ChatRoomFocusCharacter), undefined);
  h.controller.destroy();
});

test("map-view character clicks end at the hooked ChatRoomFocusCharacter without an ineffective map hook", () => {
  const h = createHarness();
  h.controller.apply(ONLY_INTERACTION);

  // BC stores ChatRoomMapViewClick in ChatRoomViews.Map at startup, so a Mod
  // SDK global hook on that function never fires. Map clicks call
  // ChatRoomFocusCharacter(C), which is hooked and consumes the selection.
  assert.equal(h.hookApi.hookNames().includes("ChatRoomMapViewClick"), false,
    "no ineffective captured-reference hook is installed");
  assert.equal(h.hookApi.invoke("ChatRoomFocusCharacter", [h.other], h.window.ChatRoomFocusCharacter), undefined,
    "map-view character focus for another player is blocked");
  assert.equal(h.hookApi.invoke("ChatRoomFocusCharacter", [h.player], h.window.ChatRoomFocusCharacter), "original:ChatRoomFocusCharacter",
    "own map-view character focus passes while Also Block Self is off");
  h.controller.apply(WITH_SELF);
  assert.equal(h.hookApi.invoke("ChatRoomFocusCharacter", [h.player], h.window.ChatRoomFocusCharacter), undefined,
    "own map-view character focus is blocked with Also Block Self on");
  h.controller.destroy();
});

test("disabling Block Player Interaction or clearing state removes every hook and restores game behaviour", () => {
  const h = createHarness();
  h.controller.apply(WITH_SELF);
  assert.equal(h.hookApi.hookNames().length, 5);

  // Another restriction being active must not keep interaction hooks alive.
  h.controller.apply({ blockLeaving: true, blockWardrobe: true, blockPlayerInteraction: false, blockSelf: true });
  assert.deepEqual(h.hookApi.hookNames(), [], "all hooks removed when interaction is disabled");
  assert.equal(h.hookApi.invoke("ChatRoomCharacterViewClickCharacter", [h.other], h.window.ChatRoomCharacterViewClickCharacter), "original:ChatRoomCharacterViewClickCharacter");
  assert.equal(h.hookApi.invoke("ChatRoomFocusCharacter", [h.other], h.window.ChatRoomFocusCharacter), "original:ChatRoomFocusCharacter");
  assert.equal(h.hookApi.invoke("ContextualMenu.show", ["character", { character: h.other }, {}], h.window.ContextualMenu.show), "original:ContextualMenu.show");
  assert.equal(h.hookApi.invoke("InformationSheetLoadCharacter", [h.other], h.window.InformationSheetLoadCharacter), "original:InformationSheetLoadCharacter");

  // Repeated apply is idempotent (no duplicate hook registrations).
  h.controller.apply(ONLY_INTERACTION);
  h.controller.apply(ONLY_INTERACTION);
  h.controller.apply(WITH_SELF);
  assert.equal(h.hookApi.hookIds().length, 5, "no duplicate hooks after repeated apply");

  // Destroy removes hooks and prevents later applies from re-installing.
  h.controller.destroy();
  h.controller.destroy();
  assert.deepEqual(h.hookApi.hookNames(), []);
  assert.throws(() => h.controller.apply(WITH_SELF), /destroyed/);
  assert.deepEqual(h.hookApi.hookNames(), [], "destroyed controller cannot reinstall hooks");
  assert.equal(h.hookApi.invoke("ChatRoomFocusCharacter", [h.other], h.window.ChatRoomFocusCharacter), "original:ChatRoomFocusCharacter");
});

test("missing Mod SDK or hook failure fails closed and rolls back partial hooks", () => {
  const h = createHarness();
  assert.throws(() => h.factory.create({}), /Mod SDK is unavailable/);
  assert.throws(() => h.factory.create({ modApi: {} }), /Mod SDK is unavailable/);
  assert.throws(() => h.factory.create({ modApi: { hookFunction: null } }), /Mod SDK is unavailable/);

  let installs = 0;
  const failing = createHarness({
    beforeHook(name) {
      installs += 1;
      if (name === "ChatRoomFocusCharacter") throw new Error("SDK hook failed");
    }
  });
  assert.throws(() => failing.controller.apply(ONLY_INTERACTION), /SDK hook failed/);
  assert.deepEqual(failing.hookApi.hookNames(), [], "hooks installed before the failure are removed");
  assert.equal(failing.hookApi.invoke("ChatRoomFocusCharacter", [failing.other], failing.window.ChatRoomFocusCharacter), "original:ChatRoomFocusCharacter");
  assert.equal(installs, 2);

  // A hook that returns no cleanup function also fails closed.
  const broken = createHarness();
  broken.controller.destroy();
  const contextBroken = vm.createContext({ window: broken.window, console: silentConsole });
  broken.window.PuppetClientInterfaceInteraction = undefined;
  vm.runInContext(interactionSource, contextBroken, { filename: "Features/Executors/Interface-Control-Interaction.js" });
  const controller = broken.window.PuppetClientInterfaceInteraction.create({
    modApi: { hookFunction: () => null }
  });
  assert.throws(() => controller.apply(ONLY_INTERACTION), /cleanup function/);
  controller.destroy();
});

test("interaction controller is local, event-driven and free of timers, observers, DOM listeners or network traffic", () => {
  const source = interactionSource;
  assert.equal(/\bsetInterval\s*\(/.test(source), false, "no polling interval");
  assert.equal(/\bsetTimeout\s*\(/.test(source), false, "no timers");
  assert.equal(/requestAnimationFrame|cancelAnimationFrame/.test(source), false, "no animation loop");
  assert.equal(/MutationObserver/.test(source), false, "no DOM observer");
  assert.equal(/addEventListener|onclick|onmousedown|oncontextmenu/.test(source), false, "no global DOM click interception");
  assert.equal(/ServerSend|PuppetClientTransport|fetch\s*\(|XMLHttpRequest/.test(source), false, "no network or hidden-message traffic");
  assert.equal(/querySelector|getElementById|document\./.test(source), false, "no DOM queries");
  assert.ok(source.includes("hookFunction"), "uses owned Mod SDK hooks");
  assert.ok(source.includes("ChatRoomCharacterViewClickCharacter"));
  assert.ok(source.includes("ChatRoomFocusCharacter"));
  assert.ok(source.includes("ContextualMenu.show"));
  assert.ok(source.includes("InformationSheetLoadCharacter"));
  assert.ok(source.includes("ChatRoomAppearanceLoadCharacter"));
});
