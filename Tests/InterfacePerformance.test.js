"use strict";

// Performance, cleanup and compatibility regression coverage for Interface Control.
// Verifies that the new runtime modules do not add polling, observers, network
// traffic or global click interception, that hooks/styles are installed only
// while a restriction is active, that repeated apply calls are idempotent and
// that disable/clear/destroy remove everything. Also verifies the lazy bundle
// and runtime-2 wiring in scripts/build-config.js once the feature is wired.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const root = path.resolve(__dirname, "..");
const read = relative => fs.readFileSync(path.join(root, relative), "utf8");
const config = require("../scripts/build-config.js");

const SOURCE_FILES = [
  "Features/Interface-Control-Shared.js",
  "Features/Interface-Control-Marker.js",
  "Features/Executors/Interface-Control-Leaving.js",
  "Features/Executors/Interface-Control-Wardrobe.js",
  "Features/Executors/Interface-Control-Interaction.js",
  "Features/Executors/Interface-Control.js"
];
const WORKSPACE_FILE = "Features/Controls/Interface-Control.js";
const RUNTIME_2 = "dist/Puppet-Client.runtime-2.js";
const CONTROL_ID = "interface-control";
const CONTROL_BUNDLE = "dist/Puppet-Client.control-interface-control.js";

function missingSources() {
  return [...SOURCE_FILES, WORKSPACE_FILE].filter(file => !fs.existsSync(path.join(root, file)));
}

function state(overrides = {}) {
  return {
    blockLeaving: false,
    blockWardrobe: false,
    blockPlayerInteraction: false,
    blockSelf: false,
    ...overrides
  };
}

test("Interface Control stays lazy and runtime-2 loads shared, controllers and coordinator in order", t => {
  const missing = missingSources();
  if (missing.length) {
    t.skip("Interface Control source files are not present yet: " + missing.join(", "));
    return;
  }

  const runtime2 = [...config.BUNDLES[RUNTIME_2]];
  const sharedIndex = runtime2.indexOf("Features/Interface-Control-Shared.js");
  const markerIndex = runtime2.indexOf("Features/Interface-Control-Marker.js");
  const leavingIndex = runtime2.indexOf("Features/Executors/Interface-Control-Leaving.js");
  const wardrobeIndex = runtime2.indexOf("Features/Executors/Interface-Control-Wardrobe.js");
  const interactionIndex = runtime2.indexOf("Features/Executors/Interface-Control-Interaction.js");
  const coordinatorIndex = runtime2.indexOf("Features/Executors/Interface-Control.js");
  assert.ok(sharedIndex >= 0,
    "scripts/build-config.js has not wired Features/Interface-Control-Shared.js into runtime-2 yet");
  assert.ok(markerIndex >= 0,
    "scripts/build-config.js has not wired Features/Interface-Control-Marker.js into runtime-2 yet");
  assert.ok(leavingIndex >= 0,
    "scripts/build-config.js has not wired the Block Leaving controller into runtime-2 yet");
  assert.ok(wardrobeIndex >= 0,
    "scripts/build-config.js has not wired the Block Wardrobe controller into runtime-2 yet");
  assert.ok(interactionIndex >= 0,
    "scripts/build-config.js has not wired the Block Player Interaction controller into runtime-2 yet");
  assert.ok(coordinatorIndex >= 0,
    "scripts/build-config.js has not wired the Interface Control coordinator into runtime-2 yet");
  assert.ok(sharedIndex < markerIndex && markerIndex < leavingIndex && markerIndex < wardrobeIndex &&
    markerIndex < interactionIndex && markerIndex < coordinatorIndex,
    "the shared model and marker helper must load before every Interface Control controller and the coordinator");
  assert.ok(leavingIndex < coordinatorIndex && wardrobeIndex < coordinatorIndex &&
    interactionIndex < coordinatorIndex,
    "the three controllers must load before the Interface Control coordinator");
  assert.ok(coordinatorIndex > runtime2.indexOf("Core/Puppet-Features.js"),
    "the coordinator must load after the Puppet feature composer");

  const bundlePath = config.CONTROL_BUNDLES[CONTROL_ID];
  assert.equal(bundlePath, CONTROL_BUNDLE,
    "scripts/build-config.js has not registered the lazy control-interface-control bundle yet");
  assert.equal(config.OPTIONAL_BUNDLES.includes(bundlePath), true,
    "the Interface Control workspace bundle must stay lazy");
  assert.equal(config.REQUIRED_BUNDLES.includes(bundlePath), false,
    "the Interface Control workspace bundle must not join startup");
  assert.deepEqual([...config.BUNDLES[bundlePath]], [WORKSPACE_FILE],
    "the Interface Control control bundle must contain only its workspace module");
  assert.equal(runtime2.includes(WORKSPACE_FILE), false,
    "the workspace module must not load eagerly in runtime-2");
});

test("Interface Control source avoids timers, observers, network traffic and global click listeners", () => {
  const missing = SOURCE_FILES.filter(file => !fs.existsSync(path.join(root, file)));
  assert.deepEqual(missing, [], "Interface Control executor/shared source files must exist");

  const forbidden = [
    [/\bsetInterval\s*\(/, "setInterval polling"],
    [/\bsetTimeout\s*\(/, "setTimeout scheduling"],
    [/\brequestAnimationFrame\s*\(/, "animation-frame polling"],
    [/\bMutationObserver\b/, "MutationObserver"],
    [/\bServerSend\s*\(/, "ServerSend network call"],
    [/\bfetch\s*\(/, "fetch network call"],
    [/\bXMLHttpRequest\b/, "XMLHttpRequest"],
    [/\bWebSocket\b/, "WebSocket"],
    [/\baddEventListener\s*\(/, "DOM event listener registration"],
    [/\binnerHTML\b/, "innerHTML assignment"],
    [/\beval\s*\(/, "eval"],
    [/\bnew\s+Function\s*\(/, "new Function"]
  ];

  for (const file of SOURCE_FILES) {
    const source = read(file);
    assert.doesNotThrow(() => new vm.Script(source, { filename: file }), file + " parses");
    for (const [pattern, label] of forbidden) {
      assert.equal(pattern.test(source), false, file + " must not use " + label);
    }
  }

  const leaving = read("Features/Executors/Interface-Control-Leaving.js");
  const wardrobe = read("Features/Executors/Interface-Control-Wardrobe.js");
  const interaction = read("Features/Executors/Interface-Control-Interaction.js");
  const coordinator = read("Features/Executors/Interface-Control.js");

  // Each controller owns its hooks and exposes apply/destroy.
  for (const [name, source] of [
    ["Leaving", leaving], ["Wardrobe", wardrobe], ["Interaction", interaction]
  ]) {
    assert.ok(source.includes("hookFunction"), name + " controller uses the Mod SDK hook API");
    assert.ok(source.includes("create(env)") || source.includes("function create(env)"),
      name + " controller exposes create(env)");
    assert.ok(source.includes("destroy"), name + " controller exposes cleanup");
    assert.ok(source.includes("apply("), name + " controller exposes apply(state)");
  }

  // Verified BC hook paths used for enforcement and visual feedback.
  for (const hookPath of [
    "ChatRoomCanLeave", "ChatRoomAttemptLeave", "ChatRoomMenuPerformAction", "ChatRoomTopMenuSync"
  ]) {
    assert.ok(leaving.includes('"' + hookPath + '"'), "Block Leaving uses " + hookPath);
  }
  for (const hookPath of [
    "ChatRoomOpenWardrobeScreen", "CharacterAppearanceWardrobeLoad", "WardrobeOpenCharacter",
    "WardrobeLoad", "WardrobeRun", "ChatRoomTopMenuSync"
  ]) {
    assert.ok(wardrobe.includes('"' + hookPath + '"'), "Block Wardrobe uses " + hookPath);
  }
  for (const hookPath of [
    "ChatRoomCharacterViewClickCharacter", "ChatRoomFocusCharacter",
    "ContextualMenu.show", "InformationSheetLoadCharacter", "ChatRoomAppearanceLoadCharacter"
  ]) {
    assert.ok(interaction.includes('"' + hookPath + '"'), "Block Player Interaction uses " + hookPath);
  }
  assert.equal(interaction.includes('"ChatRoomMapViewClick", ('), false,
    "Block Player Interaction does not hook the captured ChatRoomMapViewClick reference");

  // Chat targeting helpers stay unhooked so ordinary chat interaction is preserved.
  assert.equal(interaction.includes('"ChatRoomSetTarget"'), false,
    "Block Player Interaction must not hook ordinary chat whisper targeting");
  assert.equal(interaction.includes('"ChatRoomMessageNameClick"'), false,
    "Block Player Interaction must not hook chat log name clicks");

  // Identity must use BC member/player data, never display names.
  assert.ok(interaction.includes("IsPlayer"), "interaction identity checks IsPlayer()");
  assert.ok(interaction.includes("MemberNumber"), "interaction identity checks MemberNumber");
  assert.equal(/CharacterNickname|\.Name\b/.test(interaction), false,
    "interaction identity must not rely on display names");

  // No extra chat or hidden-message traffic from the coordinator or controllers.
  for (const [file, source] of [...SOURCE_FILES.map(f => [f, read(f)])]) {
    assert.equal(/ChatRoomChat|ChatRoomMessage|ServerSend|Puppet\.send|transport/i.test(
      source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/[^\n]*/g, "")),
    false, file + " must not send chat or transport packets");
  }
  assert.ok(coordinator.includes("interface-control.set") &&
    coordinator.includes("interface-control.clear") &&
    coordinator.includes("interface-control.get"),
    "coordinator registers set/clear/get commands");
});

function createDocument() {
  const byId = new Map();
  function makeNode(tag) {
    return {
      tagName: String(tag).toUpperCase(),
      id: "",
      textContent: "",
      attributes: Object.create(null),
      children: [],
      parentNode: null,
      setAttribute(name, value) {
        this.attributes[String(name)] = String(value);
      },
      getAttribute(name) {
        const key = String(name);
        return Object.prototype.hasOwnProperty.call(this.attributes, key)
          ? this.attributes[key] : null;
      },
      removeAttribute(name) {
        delete this.attributes[String(name)];
      },
      appendChild(child) {
        if (!child) return child;
        if (child.parentNode) {
          const index = child.parentNode.children.indexOf(child);
          if (index >= 0) child.parentNode.children.splice(index, 1);
        }
        child.parentNode = this;
        this.children.push(child);
        if (child.id) byId.set(child.id, child);
        return child;
      },
      remove() {
        if (this.parentNode) {
          const index = this.parentNode.children.indexOf(this);
          if (index >= 0) this.parentNode.children.splice(index, 1);
          this.parentNode = null;
        }
        if (this.id && byId.get(this.id) === this) byId.delete(this.id);
      }
    };
  }
  const documentElement = makeNode("html");
  const head = makeNode("head");
  const body = makeNode("body");
  documentElement.appendChild(head);
  documentElement.appendChild(body);
  const doc = {
    documentElement,
    head,
    body,
    createElement(tag) { return makeNode(tag); },
    getElementById(id) {
      const node = byId.get(String(id));
      if (!node) return null;
      if (node.id !== String(id)) return null;
      return node;
    },
    addButton(id) {
      const button = makeNode("button");
      button.id = id;
      body.appendChild(button);
      return button;
    },
    removeButton(id) {
      const node = doc.getElementById(id);
      if (node) node.remove();
    },
    styleNodes() {
      const found = [];
      const visit = node => {
        for (const child of node.children) {
          if (child.tagName === "STYLE") found.push(child);
          visit(child);
        }
      };
      visit(documentElement);
      return found;
    }
  };
  return doc;
}

function createHookHarness() {
  const map = new Map();
  let nextId = 0;
  function hookFunction(name, priority, callback) {
    if (typeof name !== "string" || !name) throw new Error("Invalid hook name.");
    if (typeof priority !== "number") throw new Error("Invalid hook priority.");
    if (typeof callback !== "function") throw new Error("Invalid hook callback.");
    const id = ++nextId;
    const list = map.get(name) || [];
    list.push({ id, priority, callback });
    list.sort((a, b) => b.priority - a.priority || a.id - b.id);
    map.set(name, list);
    return () => {
      const current = map.get(name) || [];
      map.set(name, current.filter(entry => entry.id !== id));
    };
  }
  function count(name) {
    if (name) return (map.get(name) || []).length;
    let total = 0;
    for (const list of map.values()) total += list.length;
    return total;
  }
  function paths() {
    return [...map.entries()]
      .filter(([, list]) => list.length > 0)
      .map(([name]) => name)
      .sort();
  }
  function run(name, args = []) {
    const list = (map.get(name) || []).slice();
    if (!list.length) throw new Error("No hook installed for " + name);
    let originalCalled = false;
    function dispatch(index, currentArgs) {
      if (index >= list.length) {
        originalCalled = true;
        return "original:" + name;
      }
      const entry = list[index];
      return entry.callback(currentArgs, nextArgs => {
        if (!Array.isArray(nextArgs)) throw new Error("next() requires an args array for " + name);
        return dispatch(index + 1, nextArgs);
      });
    }
    const result = dispatch(0, args);
    return { result, originalCalled };
  }
  return { hookFunction, count, paths, run };
}

function createRuntime() {
  const hooks = createHookHarness();
  const document = createDocument();
  const logs = [];
  const player = { MemberNumber: 1, ID: 0, Name: "Sub", IsPlayer: () => true };
  const window = {
    document,
    Player: player,
    ChatRoomCharacter: [player],
    CurrentScreen: "ChatRoom",
    console: {
      info: (...parts) => logs.push(parts.join(" ")),
      warn: (...parts) => logs.push(parts.join(" ")),
      error: (...parts) => logs.push(parts.join(" ")),
      log: (...parts) => logs.push(parts.join(" "))
    }
  };
  window.window = window;
  window.PuppetClientModSDK = { api: { hookFunction: hooks.hookFunction } };
  const context = vm.createContext({ window, console: window.console });

  for (const file of ["Core/Puppet-Features.js", ...SOURCE_FILES]) {
    vm.runInContext(read(file), context, { filename: file });
  }

  const commands = new Map();
  const puppet = {
    registerCommand(name, handler, metadata = {}) {
      if (commands.has(name)) throw new Error("Duplicate command: " + name);
      commands.set(name, { handler, metadata });
      return () => commands.delete(name);
    },
    invoke(name, payload) {
      const entry = commands.get(name);
      if (!entry) throw new Error("Unknown command: " + name);
      return entry.handler(payload);
    }
  };

  const composition = window.PuppetClientPuppetFeatures.compose(puppet);
  const installed = composition.find(item => item.id === "interface-control");
  assert.ok(installed, "interface-control module is registered");
  assert.equal(installed.installed, true,
    "interface-control module installed: " + JSON.stringify(installed));

  return { window, document, hooks, commands, puppet, player, logs };
}

test("Interface Control VM lifecycle: lazy hooks, idempotency, Also Block Self and full cleanup", () => {
  const missing = SOURCE_FILES.filter(file => !fs.existsSync(path.join(root, file)));
  assert.deepEqual(missing, [], "Interface Control executor/shared source files must exist");

  const runtime = createRuntime();
  const { window, document, hooks, commands, puppet, player } = runtime;

  // Registered commands carry control metadata for the generic state/sync path.
  assert.deepEqual([...commands.keys()].sort(), [
    "interface-control.clear", "interface-control.get", "interface-control.set"
  ]);
  const setMeta = commands.get("interface-control.set").metadata;
  assert.equal(setMeta.controlId, "interface-control");
  assert.equal(setMeta.action, "set");
  assert.deepEqual(JSON.parse(JSON.stringify(setMeta.defaultPayload)), state());

  // Default state: no hooks, no style nodes, no DOM attributes.
  assert.equal(hooks.count(), 0, "no hooks are installed while every restriction is off");
  assert.equal(document.styleNodes().length, 0, "no style nodes exist while inactive");
  assert.deepEqual(JSON.parse(JSON.stringify(puppet.invoke("interface-control.get"))), state());

  const exitButton = document.addButton("chat-room-menu-Exit");
  const dressButton = document.addButton("chat-room-menu-Dress");

  // ---- Block Leaving ---------------------------------------------------
  const leavingState = puppet.invoke("interface-control.set", state({ blockLeaving: true }));
  assert.equal(leavingState.blockLeaving, true);
  assert.deepEqual(hooks.paths(), [
    "ChatRoomAttemptLeave", "ChatRoomCanLeave", "ChatRoomMenuPerformAction", "ChatRoomTopMenuSync"
  ]);
  assert.equal(hooks.count(), 4, "four hooks exist for Block Leaving");
  assert.equal(document.styleNodes().length, 1, "one scoped style node exists");
  assert.equal(document.styleNodes()[0].id, "pc-interface-leaving-style");

  let call = hooks.run("ChatRoomCanLeave", []);
  assert.equal(call.result, false, "ChatRoomCanLeave returns false while blocked");
  assert.equal(call.originalCalled, false, "original leave check does not run while blocked");
  call = hooks.run("ChatRoomAttemptLeave", []);
  assert.equal(call.result, false);
  assert.equal(call.originalCalled, false, "direct leave action is blocked");
  call = hooks.run("ChatRoomMenuPerformAction", ["Exit"]);
  assert.equal(call.result, false);
  assert.equal(call.originalCalled, false, "Exit menu action is blocked");
  call = hooks.run("ChatRoomMenuPerformAction", ["Dress"]);
  assert.equal(call.originalCalled, true, "other menu actions pass through");

  call = hooks.run("ChatRoomTopMenuSync", []);
  assert.equal(call.originalCalled, true, "top menu still syncs normally");
  assert.equal(exitButton.getAttribute("data-pc-interface-blocked"), "true",
    "door button is marked with Puppet Client blocked styling");
  assert.equal(dressButton.getAttribute("data-pc-interface-blocked"), null,
    "wardrobe button stays untouched when only Block Leaving is on");

  // Recreated menu button is re-tagged and no duplicate style/hook is added.
  document.removeButton("chat-room-menu-Exit");
  const recreatedExit = document.addButton("chat-room-menu-Exit");
  hooks.run("ChatRoomTopMenuSync", []);
  assert.equal(recreatedExit.getAttribute("data-pc-interface-blocked"), "true",
    "recreated door button is tagged again");
  assert.equal(hooks.count(), 4, "repeated sync does not duplicate hooks");
  assert.equal(document.styleNodes().length, 1, "repeated sync does not duplicate style nodes");
  puppet.invoke("interface-control.set", state({ blockLeaving: true }));
  assert.equal(hooks.count(), 4, "repeated identical set is idempotent");
  assert.equal(document.styleNodes().length, 1);

  // ---- Block Wardrobe --------------------------------------------------
  const wardrobeState = puppet.invoke("interface-control.set", state({ blockWardrobe: true }));
  assert.equal(wardrobeState.blockLeaving, false);
  assert.equal(recreatedExit.getAttribute("data-pc-interface-blocked"), null,
    "door button tag is removed when Block Leaving is disabled");
  assert.equal(document.getElementById("pc-interface-leaving-style"), null,
    "leaving style node is removed when disabled");
  assert.deepEqual(hooks.paths(), [
    "CharacterAppearanceLoadCharacter", "CharacterAppearanceReady",
    "CharacterAppearanceWardrobeLoad", "ChatRoomAppearanceLoadCharacter",
    "ChatRoomMenuPerformAction", "ChatRoomOpenWardrobeScreen", "ChatRoomTopMenuSync",
    "Player.CanChangeClothesOn", "WardrobeLoad", "WardrobeOpenCharacter", "WardrobeRun"
  ]);
  assert.equal(hooks.count(), 11, "eleven hooks exist for Block Wardrobe");
  assert.equal(document.styleNodes().length, 1);
  assert.equal(document.styleNodes()[0].id, "pc-interface-wardrobe-style");

  for (const path of [
    "ChatRoomOpenWardrobeScreen", "CharacterAppearanceWardrobeLoad"
  ]) {
    call = hooks.run(path, []);
    assert.equal(call.originalCalled, false, path + " is blocked before the game handler");
    assert.equal(call.result, undefined);
  }
  for (const path of ["WardrobeOpenCharacter", "WardrobeLoad"]) {
    call = hooks.run(path, [{}]);
    assert.equal(call.originalCalled, false, path + " is blocked before opening the screen");
    assert.ok(call.result && typeof call.result.then === "function",
      path + " returns a resolved promise to async callers");
  }
  call = hooks.run("WardrobeRun", []);
  assert.equal(call.originalCalled, true, "WardrobeRun passes through outside the Wardrobe screen");
  let exitCalls = 0;
  window.WardrobeExit = () => {
    exitCalls += 1;
    window.CurrentScreen = "ChatRoom";
  };
  window.CurrentScreen = "Wardrobe";
  call = hooks.run("WardrobeRun", []);
  assert.equal(call.originalCalled, false, "WardrobeRun stops rendering while leaving the screen");
  assert.equal(exitCalls, 1, "an already-open Wardrobe screen is closed when blocking starts");
  assert.equal(window.CurrentScreen, "ChatRoom");
  call = hooks.run("Player.CanChangeClothesOn", [player]);
  assert.equal(call.result, false, "self clothing changes report unavailable while blocked");
  call = hooks.run("ChatRoomMenuPerformAction", ["Dress"]);
  assert.equal(call.originalCalled, false, "Dress menu action is blocked while Block Wardrobe is on");
  call = hooks.run("ChatRoomAppearanceLoadCharacter", [player]);
  assert.equal(call.originalCalled, false, "self appearance load is blocked while Block Wardrobe is on");

  hooks.run("ChatRoomTopMenuSync", []);
  assert.equal(dressButton.getAttribute("data-pc-interface-blocked"), "true",
    "wardrobe button is marked with Puppet Client blocked styling");
  assert.equal(recreatedExit.getAttribute("data-pc-interface-blocked"), null);
  hooks.run("ChatRoomTopMenuSync", []);
  assert.equal(hooks.count(), 11);
  assert.equal(document.styleNodes().length, 1, "repeated sync does not duplicate wardrobe styles");
  puppet.invoke("interface-control.set", state({ blockWardrobe: true }));
  assert.equal(hooks.count(), 11, "repeated identical set is idempotent");

  // ---- Block Player Interaction ---------------------------------------
  puppet.invoke("interface-control.set", state({ blockPlayerInteraction: true, blockSelf: false }));
  assert.equal(dressButton.getAttribute("data-pc-interface-blocked"), null,
    "wardrobe button tag is removed when Block Wardrobe is disabled");
  assert.equal(document.getElementById("pc-interface-wardrobe-style"), null,
    "wardrobe style node is removed when disabled");
  assert.deepEqual(hooks.paths(), [
    "ChatRoomAppearanceLoadCharacter", "ChatRoomCharacterViewClickCharacter", "ChatRoomFocusCharacter",
    "ContextualMenu.show", "InformationSheetLoadCharacter"
  ]);
  assert.equal(hooks.count(), 5, "five hooks exist for Block Player Interaction");
  assert.equal(hooks.paths().includes("ChatRoomMapViewClick"), false,
    "no ineffective captured-reference map click hook is installed");
  assert.equal(document.styleNodes().length, 0, "Block Player Interaction needs no style node");

  // Spoofed display name must not make another player count as self.
  const otherWithSameName = { MemberNumber: 2, ID: 1, Name: "Sub", IsPlayer: () => false };
  const selfByMember = { MemberNumber: 1, ID: 5, Name: "OtherLabel", IsPlayer: () => false };
  const selfByFlag = { MemberNumber: 99, ID: 3, Name: "Sub", IsPlayer: () => true };

  call = hooks.run("ChatRoomCharacterViewClickCharacter", [otherWithSameName]);
  assert.equal(call.result, true);
  assert.equal(call.originalCalled, false, "clicking another player is blocked");
  call = hooks.run("ChatRoomFocusCharacter", [otherWithSameName]);
  assert.equal(call.originalCalled, false, "focusing another player is blocked, including map-view clicks");
  call = hooks.run("ContextualMenu.show", ["character", { character: otherWithSameName }, {}]);
  assert.equal(call.result, false);
  assert.equal(call.originalCalled, false, "context menu for another player is blocked");
  call = hooks.run("ContextualMenu.show", ["chatMessage", { messageElement: {} }, {}]);
  assert.equal(call.originalCalled, true, "unrelated context menus pass through");
  call = hooks.run("InformationSheetLoadCharacter", [otherWithSameName]);
  assert.equal(call.originalCalled, false, "another player's profile is blocked");
  call = hooks.run("ChatRoomAppearanceLoadCharacter", [otherWithSameName]);
  assert.equal(call.originalCalled, false, "another player's appearance screen is blocked");

  // Also Block Self OFF: own character stays selectable through every pathway.
  for (const selfCandidate of [player, selfByMember, selfByFlag]) {
    call = hooks.run("ChatRoomCharacterViewClickCharacter", [selfCandidate]);
    assert.equal(call.originalCalled, true, "self click passes through with Also Block Self off");
    call = hooks.run("ChatRoomFocusCharacter", [selfCandidate]);
    assert.equal(call.originalCalled, true, "self focus passes through with Also Block Self off");
    call = hooks.run("InformationSheetLoadCharacter", [selfCandidate]);
    assert.equal(call.originalCalled, true, "own profile passes through with Also Block Self off");
    call = hooks.run("ContextualMenu.show", ["character", { character: selfCandidate }, {}]);
    assert.equal(call.originalCalled, true, "self context menu passes through with Also Block Self off");
  }
  call = hooks.run("ChatRoomAppearanceLoadCharacter", [selfByMember]);
  assert.equal(call.originalCalled, true, "own appearance loading is independent of player interaction");

  // Also Block Self ON takes effect immediately without reinstalling hooks.
  puppet.invoke("interface-control.set", state({ blockPlayerInteraction: true, blockSelf: true }));
  assert.equal(hooks.count(), 5, "turning Also Block Self on keeps the same five hooks");
  assert.deepEqual(hooks.paths(), [
    "ChatRoomAppearanceLoadCharacter", "ChatRoomCharacterViewClickCharacter", "ChatRoomFocusCharacter",
    "ContextualMenu.show", "InformationSheetLoadCharacter"
  ]);
  for (const selfCandidate of [player, selfByMember, selfByFlag]) {
    call = hooks.run("ChatRoomCharacterViewClickCharacter", [selfCandidate]);
    assert.equal(call.originalCalled, false, "self click is blocked with Also Block Self on");
    call = hooks.run("ChatRoomFocusCharacter", [selfCandidate]);
    assert.equal(call.originalCalled, false, "self focus is blocked with Also Block Self on");
    call = hooks.run("InformationSheetLoadCharacter", [selfCandidate]);
    assert.equal(call.originalCalled, false, "own profile is blocked with Also Block Self on");
    call = hooks.run("ContextualMenu.show", ["character", { character: selfCandidate }, {}]);
    assert.equal(call.result, false);
    assert.equal(call.originalCalled, false, "self context menu is blocked with Also Block Self on");
  }
  call = hooks.run("ChatRoomCharacterViewClickCharacter", [otherWithSameName]);
  assert.equal(call.result, true, "other players stay blocked with Also Block Self on");
  call = hooks.run("ChatRoomFocusCharacter", [otherWithSameName]);
  assert.equal(call.originalCalled, false);
  call = hooks.run("ChatRoomAppearanceLoadCharacter", [selfByMember]);
  assert.equal(call.originalCalled, true,
    "Block Player Interaction itself does not block own appearance when Block Wardrobe is off");

  // Also Block Self OFF again takes effect immediately.
  puppet.invoke("interface-control.set", state({ blockPlayerInteraction: true, blockSelf: false }));
  call = hooks.run("ChatRoomCharacterViewClickCharacter", [selfByMember]);
  assert.equal(call.originalCalled, true, "own character is clickable again immediately");
  call = hooks.run("ChatRoomCharacterViewClickCharacter", [otherWithSameName]);
  assert.equal(call.result, true, "other players remain blocked");

  // ---- All restrictions at once ---------------------------------------
  puppet.invoke("interface-control.set", state({
    blockLeaving: true, blockWardrobe: true, blockPlayerInteraction: true, blockSelf: true
  }));
  assert.equal(hooks.count(), 20, "all three restrictions add up to twenty owned hooks (4 Leaving, 11 Wardrobe, 5 Interaction)");
  assert.equal(hooks.count("ChatRoomTopMenuSync"), 2,
    "Leaving and Wardrobe each own one top-menu sync hook");
  assert.equal(document.styleNodes().length, 2, "leaving and wardrobe each own one style node");
  call = hooks.run("ChatRoomTopMenuSync", []);
  assert.equal(call.originalCalled, true);
  assert.equal(recreatedExit.getAttribute("data-pc-interface-blocked"), "true");
  assert.equal(dressButton.getAttribute("data-pc-interface-blocked"), "true");
  assert.equal(hooks.run("ChatRoomCanLeave", []).result, false);
  assert.equal(hooks.run("ChatRoomCharacterViewClickCharacter", [selfByMember]).result, true);
  assert.equal(hooks.run("ChatRoomCharacterViewClickCharacter", [otherWithSameName]).result, true);

  // ---- Clear restores everything --------------------------------------
  const cleared = puppet.invoke("interface-control.clear");
  assert.deepEqual(JSON.parse(JSON.stringify(cleared)), state());
  assert.equal(hooks.count(), 0, "clear removes every hook");
  assert.equal(document.styleNodes().length, 0, "clear removes every style node");
  assert.equal(recreatedExit.getAttribute("data-pc-interface-blocked"), null);
  assert.equal(dressButton.getAttribute("data-pc-interface-blocked"), null);
  assert.equal(commands.size, 3, "commands remain registered until the module unmounts");

  // ---- Invalid payloads fail closed -----------------------------------
  assert.throws(() => puppet.invoke("interface-control.set", { blockLeaving: true }),
    /invalid/i, "missing fields are rejected");
  assert.throws(() => puppet.invoke("interface-control.set", state({ blockSelf: "yes" })),
    /invalid/i, "non-boolean fields are rejected");
  assert.throws(() => puppet.invoke("interface-control.set", null), /invalid/i);
  assert.equal(hooks.count(), 0, "rejected payloads install no hooks");

  puppet.invoke("interface-control.set", state({ blockLeaving: true }));
  assert.equal(hooks.count(), 4);
  assert.throws(() => puppet.invoke("interface-control.set", { blockLeaving: true }),
    /invalid/i);
  assert.equal(hooks.count(), 4, "a rejected update keeps the previously applied restriction");
  assert.equal(puppet.invoke("interface-control.get").blockLeaving, true);
  puppet.invoke("interface-control.set", state({ blockLeaving: true, blockWardrobe: true }));
  assert.equal(hooks.count(), 15, "Leaving and Wardrobe together own 4 + 11 hooks");

  // ---- Destroy / unmount cleanup --------------------------------------
  window.PuppetClientPuppetFeatures.stop();
  assert.equal(hooks.count(), 0, "module unmount destroys controllers and removes all hooks");
  assert.equal(document.styleNodes().length, 0, "module unmount removes all style nodes");
  assert.equal(recreatedExit.getAttribute("data-pc-interface-blocked"), null);
  assert.equal(dressButton.getAttribute("data-pc-interface-blocked"), null);
  assert.equal(commands.size, 0, "module unmount unregisters all commands");
});
