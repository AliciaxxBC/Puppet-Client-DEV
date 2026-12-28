"use strict";

// Focused performance, idle-cost, registration and message-hygiene checks for
// Task 54 Puppet Size (Puppet Client custom height assets):
// - runtime files stay event-driven with no polling, timers, rAF, observers or
//   network calls; the workspace has only its single bounded debounce helper;
// - module-level registration adds the hidden PuppetClient_Height group and
//   24 assets exactly once, survives an AssetLoadAll reset that leaves BC's
//   AssetMap/AssetGroupMap stale, and cleans up its temporary hook;
// - the priority-1000 height hook is cheap for unrelated characters and PC
//   wearers, adds only the PC delta, and never refreshes, writes or syncs;
// - rapid full-range 24-value changes refresh/write/sync/message once each;
// - duplicate intents, clean unlock and repeated lock toggling stay bounded
//   and never duplicate assets, items or hooks;
// - snapshot/createSize reads are cheap and never mutate game state;
// - unavailable registration leaves zero idle work;
// - executor cleanup removes hooks, commands, presence and owned items.
//
// These are deterministic Node VM/mock measurements, not live browser or game
// benchmarks. Workspace drag coalescing is covered in Tests/PuppetSizeUI.test.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const root = path.resolve(__dirname, "..");
const read = relative => fs.readFileSync(path.join(root, relative), "utf8");
const silentConsole = { info() {}, warn() {}, error() {}, log() {} };

const ASSET_FAMILY = "Female3DCG";
const ASSET_GROUP = "PuppetClient_Height";
const MARKER_ASSET = "PuppetClient_Height_M150";
const ZERO_ASSET = "PuppetClient_Height_0";

const FILES = Object.freeze({
  shared: "Features/Puppet-Size-Shared.js",
  bc: "Features/Puppet-Size-BC.js",
  executor: "Features/Executors/Puppet-Size.js",
  control: "Features/Controls/Puppet-Size.js"
});

function msSince(start) {
  return Number(process.hrtime.bigint() - start) / 1e6;
}

function round6(value) {
  const rounded = Math.round(value * 1e6) / 1e6;
  return rounded === 0 ? 0 : rounded;
}

function createEnv(options = {}) {
  const hooks = new Map();
  let hookSeq = 0;
  let hookInstalls = 0;
  let refreshCalls = 0;
  let syncCalls = 0;
  let itemUpdateCalls = 0;
  let writeCalls = 0;
  let removeCalls = 0;
  let canvasCalls = 0;
  let assetGroupAddCalls = 0;
  let assetAddCalls = 0;
  let registrationFailure = options.failRegistration === true;

  const groups = new Map();
  const catalog = new Map();
  const liveGroups = [];
  const liveAssets = [];
  const assetKey = (group, name) => String(group) + "/" + String(name);

  function createBaseGroup(name, def = {}) {
    const group = {
      Family: ASSET_FAMILY,
      Name: name,
      Description: name,
      Asset: [],
      Category: def.Category == null ? "Appearance" : def.Category,
      IsDefault: def.Default == null ? true : def.Default,
      AllowNone: def.AllowNone == null ? true : def.AllowNone,
      AllowCustomize: def.AllowCustomize == null ? true : def.AllowCustomize,
      Random: def.Random == null ? true : def.Random,
      Clothing: def.Clothing == null ? false : def.Clothing,
      BodyCosplay: false
    };
    groups.set(name, group);
    liveGroups.push(group);
    return group;
  }

  function createBaseAsset(group, name, zoom) {
    const asset = {
      Name: name,
      Group: group,
      Visible: true,
      Random: false,
      Value: 0,
      ZoomModifier: zoom == null ? 1 : zoom,
      Difficulty: 0,
      DefaultColor: [],
      Layer: []
    };
    group.Asset.push(asset);
    catalog.set(assetKey(group.Name, name), asset);
    liveAssets.push(asset);
    return asset;
  }

  function loadBaseWorld() {
    const heightGroup = createBaseGroup("Height");
    for (let value = 900; value <= 1000; value += 10) {
      const name = "H" + String(value).padStart(4, "0");
      createBaseAsset(heightGroup, name, value / 1000);
    }
    const clothesGroup = createBaseGroup("Clothes");
    createBaseAsset(clothesGroup, "Shirt", 1);
    return heightGroup;
  }

  function AssetGroupAdd(family, groupDef) {
    assetGroupAddCalls += 1;
    if (registrationFailure) throw new Error("simulated registration failure");
    const name = groupDef && typeof groupDef.Group === "string" ? groupDef.Group : null;
    if (!name) throw new Error("missing group name");
    if (liveGroups.some(group => group && group.Name === name)) {
      throw new Error("duplicate group: " + name);
    }
    const group = {
      Family: family,
      Name: name,
      Description: name,
      Asset: [],
      Category: groupDef.Category == null ? "Appearance" : groupDef.Category,
      IsDefault: groupDef.Default == null ? true : groupDef.Default,
      IsRestraint: groupDef.IsRestraint == null ? false : groupDef.IsRestraint,
      AllowNone: groupDef.AllowNone == null ? true : groupDef.AllowNone,
      AllowCustomize: groupDef.AllowCustomize == null ? true : groupDef.AllowCustomize,
      Random: groupDef.Random == null ? true : groupDef.Random,
      Clothing: groupDef.Clothing == null ? false : groupDef.Clothing,
      BodyCosplay: groupDef.BodyCosplay == null ? false : groupDef.BodyCosplay
    };
    groups.set(name, group);
    liveGroups.push(group);
    return group;
  }

  function AssetAdd(group, assetDef, extendedConfig, groupDef) {
    assetAddCalls += 1;
    if (registrationFailure) throw new Error("simulated registration failure");
    if (!group || typeof group !== "object" || typeof group.Name !== "string") {
      throw new Error("missing group for asset");
    }
    if (!assetDef || typeof assetDef.Name !== "string" || !assetDef.Name) {
      throw new Error("missing asset name");
    }
    const zoom = assetDef.Zoom == null ? 1 : assetDef.Zoom;
    const asset = {
      Name: assetDef.Name,
      Group: group,
      Visible: assetDef.Visible == null ? true : assetDef.Visible,
      Random: assetDef.Random == null ? true : assetDef.Random,
      Value: assetDef.Value == null ? 0 : assetDef.Value,
      AllowLock: assetDef.AllowLock === true,
      ZoomModifier: Math.max(0.9, Math.min(1.0, Number.isFinite(zoom) ? zoom : 1)),
      Difficulty: assetDef.Difficulty == null ? 0 : assetDef.Difficulty,
      DefaultColor: [],
      Layer: []
    };
    group.Asset.push(asset);
    catalog.set(assetKey(group.Name, asset.Name), asset);
    liveAssets.push(asset);
    return asset;
  }

  function AssetGet(family, group, name) {
    if (family !== ASSET_FAMILY) return null;
    return catalog.get(assetKey(group, name)) || null;
  }

  function AssetGroupGet(family, group) {
    if (family !== ASSET_FAMILY) return null;
    return groups.get(group) || null;
  }

  const modApi = {
    hookFunction(name, priority, callback) {
      const entry = { id: ++hookSeq, name, priority, callback };
      const list = hooks.get(name) || [];
      list.push(entry);
      hooks.set(name, list);
      hookInstalls += 1;
      return () => {
        const current = hooks.get(name) || [];
        const index = current.indexOf(entry);
        if (index >= 0) current.splice(index, 1);
      };
    }
  };

  function runHook(name, args, fallback) {
    const list = (hooks.get(name) || []).slice().sort((a, b) => b.priority - a.priority);
    let next = fallback;
    for (let i = list.length - 1; i >= 0; i -= 1) {
      const callback = list[i].callback;
      const previous = next;
      next = nextArgs => callback(nextArgs, previous);
    }
    return next(args);
  }

  const player = {
    MemberNumber: 2,
    Name: "Player2",
    Appearance: [],
    HeightRatio: 0.95,
    HeightModifier: 0,
    HeightRatioProportion: 1,
    VisualSettings: {},
    IsPlayer() { return this === player; }
  };
  const other = {
    MemberNumber: 999,
    Name: "Player999",
    Appearance: [],
    HeightRatio: 0.98,
    HeightModifier: 0,
    HeightRatioProportion: 1,
    VisualSettings: {},
    IsPlayer() { return false; }
  };

  function findItem(character, group) {
    if (!character || !Array.isArray(character.Appearance)) return null;
    return character.Appearance.find(item => item && item.Asset &&
      item.Asset.Group && item.Asset.Group.Name === group) || null;
  }

  function removeItem(character, group) {
    if (!character || !Array.isArray(character.Appearance)) return false;
    const before = character.Appearance.length;
    character.Appearance = character.Appearance.filter(item =>
      !(item && item.Asset && item.Asset.Group && item.Asset.Group.Name === group));
    return character.Appearance.length !== before;
  }

  function makeHeightItem(name, ratio) {
    const asset = AssetGet(ASSET_FAMILY, "Height", name) ||
      { Name: name, Group: { Name: "Height", Family: ASSET_FAMILY }, ZoomModifier: ratio };
    return {
      Asset: asset.ZoomModifier === ratio ? asset : { ...asset, ZoomModifier: ratio },
      Group: "Height",
      Color: [],
      Property: {},
      Difficulty: 0
    };
  }

  const window = {
    console: silentConsole,
    Player: player,
    Character: [player, other],
    PuppetClientModSDK: { api: modApi },
    AssetGroup: liveGroups,
    Asset: liveAssets,
    AssetGet,
    AssetGroupGet,
    AssetGroupAdd,
    AssetAdd,
    InventoryGet: (character, group) => findItem(character, group),
    InventoryWear(character, assetName, group, color, difficulty) {
      writeCalls += 1;
      const asset = AssetGet(ASSET_FAMILY, group, assetName);
      if (!asset) return null;
      removeItem(character, group);
      const item = {
        Asset: asset,
        Group: group,
        Color: Array.isArray(color) ? color.slice() : [],
        Property: {},
        Difficulty: Number.isFinite(difficulty) ? difficulty : 0
      };
      character.Appearance.push(item);
      return item;
    },
    InventoryRemove(character, group) {
      removeCalls += 1;
      return removeItem(character, group);
    }
  };
  window.window = window;

  function baseHeight(character) {
    canvasCalls += 1;
    if (!character) return;
    const viewerForce = player.VisualSettings && player.VisualSettings.ForceFullHeight === true;
    const ownForce = character.VisualSettings && character.VisualSettings.ForceFullHeight === true;
    if (viewerForce || ownForce) {
      character.HeightRatio = 1;
      return;
    }
    const item = findItem(character, "Height");
    const zoom = item && item.Asset ? Number(item.Asset.ZoomModifier) : 1;
    character.HeightRatio = Math.max(0, Math.min(1, Number.isFinite(zoom) ? zoom : 1));
  }

  window.CharacterAppearanceSetHeightModifiers = function CharacterAppearanceSetHeightModifiers(character) {
    return runHook("CharacterAppearanceSetHeightModifiers", [character], args => {
      baseHeight(args[0]);
      return undefined;
    });
  };
  window.CharacterRefresh = function CharacterRefresh(character, push, refreshDialog) {
    refreshCalls += 1;
    window.CharacterAppearanceSetHeightModifiers(character);
    return { push, refreshDialog };
  };
  window.ServerPlayerAppearanceSync = function ServerPlayerAppearanceSync() {
    syncCalls += 1;
  };
  window.ChatRoomCharacterItemUpdate = function ChatRoomCharacterItemUpdate(character, group) {
    itemUpdateCalls += 1;
  };
  // Simulates current BC AssetLoadAll: resets the live Asset/AssetGroup arrays
  // and reloads built-ins, while AssetMap/AssetGroupMap keep stale entries.
  window.AssetLoadAll = function AssetLoadAll() {
    return runHook("AssetLoadAll", [], () => {
      liveGroups.length = 0;
      liveAssets.length = 0;
      loadBaseWorld();
      if (!findItem(player, "Height")) {
        player.Appearance.push(makeHeightItem("H0950", 0.95));
      }
      if (!findItem(other, "Height")) {
        other.Appearance.push(makeHeightItem("H0980", 0.98));
      }
    });
  };

  const context = vm.createContext({
    window, console: silentConsole,
    Date, Math, JSON, Object, Array, Number, String, Boolean, RegExp, Map, Set, Promise
  });

  const deferredBase = options.deferBase === true;
  if (!deferredBase) {
    loadBaseWorld();
    player.Appearance = [makeHeightItem("H0950", 0.95)];
    other.Appearance = [makeHeightItem("H0980", 0.98)];
  } else {
    player.Appearance = [];
    other.Appearance = [];
  }
  player.HeightRatio = 0.95;
  other.HeightRatio = 0.98;

  vm.runInContext(read(FILES.shared), context, { filename: FILES.shared });
  vm.runInContext(read(FILES.bc), context, { filename: FILES.bc });
  const shared = window.PuppetClientPuppetSizeShared;
  const BC = window.PuppetClientPuppetSizeBC;
  assert.ok(shared && typeof shared.computeSize === "function", "shared model must load");
  assert.ok(BC && typeof BC.create === "function", "BC adapter must load");

  function pcLiveGroup() {
    const group = AssetGroupGet(ASSET_FAMILY, ASSET_GROUP);
    return group && liveGroups.includes(group) ? group : null;
  }

  function pcLiveAssets() {
    const group = pcLiveGroup();
    if (!group) return [];
    return (group.Asset || []).filter(asset => asset && liveAssets.includes(asset));
  }

  function addPCItem(character, assetName) {
    const asset = AssetGet(ASSET_FAMILY, ASSET_GROUP, assetName);
    if (!asset) return null;
    removeItem(character, ASSET_GROUP);
    const item = {
      Asset: asset, Group: ASSET_GROUP, Color: [], Property: {}, Difficulty: 0
    };
    character.Appearance.push(item);
    return item;
  }

  function createController() {
    assert.ok(BC && typeof BC.create === "function", "BC adapter unavailable");
    return BC.create({ modApi });
  }

  const env = {
    window,
    context,
    shared,
    BC,
    modApi,
    player,
    other,
    loadBaseWorld,
    findItem,
    addPCItem,
    createController,
    setRegistrationFailure(value) { registrationFailure = value === true; },
    setForceFullHeight(value) {
      player.VisualSettings = { ForceFullHeight: value === true };
    },
    pcLiveGroup,
    pcLiveAssets,
    catalogCount() { return catalog.size; },
    groupMapCount() { return groups.size; },
    assetAddCalls: () => assetAddCalls,
    groupAddCalls: () => assetGroupAddCalls,
    hookCount(name) {
      if (name) return (hooks.get(name) || []).length;
      return [...hooks.values()].reduce((sum, list) => sum + list.length, 0);
    },
    hookInstalls: () => hookInstalls,
    refreshCount: () => refreshCalls,
    syncCount: () => syncCalls,
    itemUpdateCount: () => itemUpdateCalls,
    writeCount: () => writeCalls,
    removeCount: () => removeCalls,
    canvasCount: () => canvasCalls,
    resetCounts() {
      hookInstalls = 0;
      refreshCalls = 0;
      syncCalls = 0;
      itemUpdateCalls = 0;
      writeCalls = 0;
      removeCalls = 0;
      canvasCalls = 0;
    }
  };

  let controller = null;
  if (options.controller !== false) {
    controller = createController();
  }
  env.controller = controller;
  return env;
}

function loadExecutor(env) {
  let registered = null;
  env.window.PuppetClientPuppetFeatures = {
    registerModule(definition) { registered = definition; }
  };
  // Run the executor in the existing env context so Shared/BC are visible.
  const context = env.context;
  vm.runInContext(read(FILES.executor), context, { filename: FILES.executor });
  assert.ok(registered && typeof registered.register === "function", "executor module must register");
  const commands = new Map();
  let presenceProvider = null;
  const puppet = {
    registerCommand(name, handler, meta) {
      commands.set(name, { handler, meta });
      return () => {
        if (commands.get(name) && commands.get(name).handler === handler) commands.delete(name);
      };
    },
    registerPresenceProvider(fn) {
      const entry = { fn };
      presenceProvider = entry;
      return () => {
        if (presenceProvider === entry) presenceProvider = null;
      };
    }
  };
  const cleanup = registered.register(puppet);
  return {
    commands,
    presence() { return presenceProvider ? presenceProvider.fn() : null; },
    cleanup
  };
}

test("runtime files stay event-driven with no polling, timers, rAF, observers or raw network calls", () => {
  const runtime = [
    [FILES.shared, read(FILES.shared)],
    [FILES.bc, read(FILES.bc)],
    [FILES.executor, read(FILES.executor)]
  ];
  for (const [file, source] of runtime) {
    assert.equal(/\bsetInterval\s*\(/.test(source), false, file + " has no interval polling");
    assert.equal(/\bsetTimeout\s*\(/.test(source), false, file + " schedules no timers");
    assert.equal(/\brequestAnimationFrame\s*\(/.test(source), false, file + " has no animation frame loop");
    assert.equal(/\bMutationObserver\b/.test(source), false, file + " has no mutation observer");
    assert.equal(/\baddEventListener\s*\(/.test(source), false, file + " attaches no DOM listeners");
    assert.equal(/\bServerSend\s*\(|\bfetch\s*\(|\bXMLHttpRequest\b|\bWebSocket\b/.test(source), false,
      file + " opens no network requests");
  }
  const control = read(FILES.control);
  assert.equal(/\bsetInterval\s*\(/.test(control), false, "workspace has no interval polling");
  assert.equal(/\brequestAnimationFrame\s*\(/.test(control), false, "workspace has no animation frame loop");
  assert.equal(/\bMutationObserver\b/.test(control), false, "workspace has no mutation observer");
  assert.equal((control.match(/\bsetTimeout\s*\(/g) || []).length, 2,
    "workspace keeps one debounce timer helper (ROOT + fallback) and no repeated scheduling");
  assert.ok(/const DEBOUNCE_MS = 120;/.test(control), "workspace debounce stays bounded at 120 ms");
  assert.ok(control.includes("clearTimeout") && control.includes("clearDebounce"),
    "workspace clears its debounce timer");
  assert.ok(control.includes("destroyed") && control.includes("removeGlobalListeners"),
    "workspace guards and removes lifecycle listeners");
  assert.equal(/\bServerSend\s*\(/.test(control), false, "workspace sends no raw packets");
});

test("registration is idempotent and creates exactly 24 hidden PC assets once", () => {
  const env = createEnv();
  try {
    assert.equal(env.groupAddCalls(), 1, "one PC group is registered at module load");
    assert.equal(env.assetAddCalls(), 24, "24 hidden PC assets are registered at module load");
    assert.equal(env.pcLiveAssets().length, 24, "all 24 assets live in the live Asset array");
    const group = env.pcLiveGroup();
    assert.ok(group, "PC group is live in BC AssetGroup");
    assert.equal(group.Name, ASSET_GROUP);
    assert.equal(group.AllowCustomize, false, "hidden from ordinary wardrobe customization");
    assert.equal(group.IsDefault, false, "never auto-equipped");
    assert.equal(group.Random, false);
    assert.equal(group.AllowNone, true);
    assert.equal(group.Category, "Appearance");
    assert.equal(group.BodyCosplay, false);
    const names = env.pcLiveAssets().map(asset => asset.Name);
    assert.deepEqual(names, Array.from(env.shared.ASSET_NAMES));
    assert.equal(new Set(names).size, 24, "no duplicate asset names");
    for (const asset of env.pcLiveAssets()) {
      assert.equal(asset.Visible, false, asset.Name + " hidden");
      assert.equal(asset.Random, false, asset.Name + " not random");
      assert.equal(asset.Value, 0, asset.Name + " free and login-valid");
      assert.equal(asset.AllowLock, false, asset.Name + " cannot be locked");
      assert.equal(asset.ZoomModifier, 1, asset.Name + " does not use native ZoomModifier");
      assert.equal(asset.Group, group);
    }
    assert.ok(env.catalogCount() >= 24 + 12, "catalog includes base and PC assets");
    assert.equal(env.hookCount("CharacterAppearanceSetHeightModifiers"), 1,
      "controller creates one render hook");
    for (let i = 0; i < 20; i += 1) env.controller.snapshot();
    const second = env.createController();
    second.snapshot();
    assert.equal(env.groupAddCalls(), 1, "repeated controller/snapshot use adds no group");
    assert.equal(env.assetAddCalls(), 24, "repeated controller/snapshot use adds no asset");
    assert.equal(env.pcLiveAssets().length, 24, "no duplicate live assets");
    second.destroy();
  } finally {
    env.controller.destroy();
  }
});

test("late AssetLoadAll hook registers after built-in load and removes itself", () => {
  const env = createEnv({ controller: false, deferBase: true });
  try {
    assert.equal(env.pcLiveAssets().length, 0);
    assert.equal(env.groupAddCalls(), 0);
    assert.equal(env.hookCount("AssetLoadAll"), 1, "one temporary AssetLoadAll hook waits for BC");
    env.window.AssetLoadAll();
    assert.equal(env.hookCount("AssetLoadAll"), 0, "temporary hook removes itself after registering");
    assert.equal(env.groupAddCalls(), 1);
    assert.equal(env.assetAddCalls(), 24);
    assert.equal(env.pcLiveAssets().length, 24);
    const controller = env.createController();
    assert.equal(controller.snapshot().assetsAvailable, true);
    controller.apply({ adjustmentCm: -40, lockEnabled: true });
    assert.equal(env.player.HeightRatio, 0.87);
    controller.destroy();
  } finally {
    env.window.AssetLoadAll();
  }
});

test("registration recovers after AssetLoadAll with stale AssetMap/AssetGroupMap entries", () => {
  const env = createEnv({ controller: false });
  try {
    assert.equal(env.pcLiveAssets().length, 24);
    env.window.AssetLoadAll();
    assert.equal(env.pcLiveAssets().length, 0, "live arrays were reset by AssetLoadAll");
    assert.ok(env.window.AssetGet(ASSET_FAMILY, ASSET_GROUP, MARKER_ASSET),
      "mock preserves stale AssetMap entry to reproduce BC behavior");
    assert.ok(env.window.AssetGroupGet(ASSET_FAMILY, ASSET_GROUP),
      "mock preserves stale AssetGroupMap entry to reproduce BC behavior");
    const controller = env.createController();
    assert.equal(controller.snapshot().assetsAvailable, true,
      "live AssetGroup/Asset membership is re-validated, not just stale maps");
    assert.equal(env.groupAddCalls(), 2, "one new live group is added");
    assert.equal(env.assetAddCalls(), 48, "24 fresh live assets are added");
    assert.equal(env.pcLiveAssets().length, 24, "no duplicates in the live Asset array");
    const group = env.pcLiveGroup();
    assert.ok(env.window.AssetGroup.includes(group));
    for (const asset of env.pcLiveAssets()) {
      assert.ok(env.window.Asset.includes(asset), asset.Name + " is live");
      assert.ok(group.Asset.includes(asset), asset.Name + " belongs to live group");
    }
    controller.apply({ adjustmentCm: 80, lockEnabled: true });
    assert.equal(env.player.HeightRatio, 1.11);
    const item = env.findItem(env.player, ASSET_GROUP);
    assert.equal(item.Asset, env.window.AssetGet(ASSET_FAMILY, ASSET_GROUP, "PuppetClient_Height_P80"));
    assert.equal(controller.snapshot().applied, true);
    controller.destroy();
  } finally {
    // No controller was created for the initial module registration.
  }
});

test("height hook stays cheap and side-effect free for unrelated characters and PC wearers", t => {
  const env = createEnv();
  try {
    env.controller.apply({ adjustmentCm: -150, lockEnabled: true });
    assert.equal(env.player.HeightRatio, 0.65, "0.95 native + -150 cm (-0.30) = 0.65");
    assert.equal(env.other.HeightRatio, 0.98);
    assert.equal(env.hookCount(), 1);
    assert.equal(env.hookInstalls(), 1);
    assert.equal(env.refreshCount(), 1);
    assert.equal(env.syncCount(), 1);
    assert.equal(env.itemUpdateCount(), 1);
    assert.equal(env.writeCount(), 1);
    env.resetCounts();

    const playerRuns = 30000;
    let start = process.hrtime.bigint();
    for (let i = 0; i < playerRuns; i += 1) env.window.CharacterAppearanceSetHeightModifiers(env.player);
    const playerMs = msSince(start);
    assert.equal(env.player.HeightRatio, 0.65, "repeated hook calls never drift");

    const otherRuns = 30000;
    const otherBefore = env.other.HeightRatio;
    start = process.hrtime.bigint();
    for (let i = 0; i < otherRuns; i += 1) env.window.CharacterAppearanceSetHeightModifiers(env.other);
    const otherMs = msSince(start);
    assert.equal(env.other.HeightRatio, otherBefore, "unrelated characters are untouched");

    env.addPCItem(env.other, "PuppetClient_Height_P80");
    env.window.CharacterAppearanceSetHeightModifiers(env.other);
    assert.equal(env.other.HeightRatio, 1.14, "0.98 native + +80 cm (+0.16) = 1.14");
    const remoteRuns = 30000;
    start = process.hrtime.bigint();
    for (let i = 0; i < remoteRuns; i += 1) env.window.CharacterAppearanceSetHeightModifiers(env.other);
    const remoteMs = msSince(start);
    assert.equal(env.other.HeightRatio, 1.14, "remote PC wearer is additive without drift");

    t.diagnostic("PC height hook: player " + (playerMs * 1e6 / playerRuns).toFixed(0) +
      " ns/call, unrelated " + (otherMs * 1e6 / otherRuns).toFixed(0) +
      " ns/call, PC wearer " + (remoteMs * 1e6 / remoteRuns).toFixed(0) + " ns/call");
    assert.equal(env.hookCount(), 1, "iterations never install extra hooks");
    assert.equal(env.hookInstalls(), 0, "iterations never reinstall the hook");
    assert.equal(env.refreshCount(), 0, "hook calls never refresh characters");
    assert.equal(env.syncCount(), 0, "hook calls never sync appearance");
    assert.equal(env.itemUpdateCount(), 0, "hook calls never send room updates");
    assert.equal(env.writeCount(), 0, "hook calls never write appearance");
    assert.equal(env.removeCount(), 0, "hook calls never remove appearance");
    assert.ok(playerMs < 3000, "30k Player hook calls stay fast (took " + playerMs.toFixed(1) + " ms)");
    assert.ok(otherMs < 2000, "30k unrelated hook calls stay fast (took " + otherMs.toFixed(1) + " ms)");
    assert.ok(remoteMs < 3000, "30k PC wearer hook calls stay fast (took " + remoteMs.toFixed(1) + " ms)");

    env.resetCounts();
    env.controller.destroy();
    assert.equal(env.hookCount(), 0, "destroy removes the owned hook");
    assert.equal(env.hookInstalls(), 0, "destroy installs no hook");
    assert.equal(env.player.HeightRatio, 0.95, "destroy restores native height");
    assert.equal(env.findItem(env.player, ASSET_GROUP), null, "destroy removes only the PC item");
    assert.equal(env.refreshCount(), 1, "destroy refreshes once");
    assert.equal(env.syncCount(), 1, "destroy syncs the removal once");
    assert.equal(env.itemUpdateCount(), 1, "destroy sends one room item update");
    assert.equal(env.removeCount(), 1, "destroy removes one owned item");
    assert.equal(env.writeCount(), 0, "destroy writes nothing");
    env.resetCounts();
    for (let i = 0; i < 1000; i += 1) env.window.CharacterAppearanceSetHeightModifiers(env.player);
    assert.equal(env.player.HeightRatio, 0.95);
    assert.equal(env.refreshCount(), 0);
    assert.equal(env.syncCount(), 0);
    assert.equal(env.writeCount(), 0);
    assert.equal(env.itemUpdateCount(), 0);
  } finally {
    env.controller.destroy();
  }
});

test("all 24 locked values use one write/refresh/sync/item update each and suppress duplicates", t => {
  const env = createEnv();
  try {
    const assets = env.shared.HEIGHT_ASSETS;
    assert.equal(assets.length, 24);
    for (const entry of assets) {
      env.controller.apply({ adjustmentCm: entry.adjustmentCm, lockEnabled: true });
      assert.equal(env.player.HeightRatio, round6(0.95 + entry.deltaRatio),
        entry.adjustmentCm + " cm ratio");
      const item = env.findItem(env.player, ASSET_GROUP);
      assert.ok(item, "one PC item is worn");
      assert.equal(item.Asset.Name, entry.assetName);
      assert.equal(env.player.Appearance.filter(candidate =>
        candidate.Asset.Group.Name === ASSET_GROUP).length, 1, "never duplicate items");
    }
    assert.equal(env.writeCount(), 24, "24 real changes write once each");
    assert.equal(env.refreshCount(), 24, "24 real changes refresh once each");
    assert.equal(env.syncCount(), 24, "24 real changes sync once each");
    assert.equal(env.itemUpdateCount(), 24, "24 real changes send one room update each");
    assert.equal(env.removeCount(), 0, "InventoryWear replaces the group item in place");
    assert.equal(env.hookInstalls(), 1, "one render hook for the whole sequence");
    assert.equal(env.hookCount(), 1);
    assert.equal(env.player.HeightRatio, 1.11, "+80 cm at 165 cm native = 1.11 ratio (197 cm)");
    env.resetCounts();

    const repeats = 2000;
    const start = process.hrtime.bigint();
    for (let i = 0; i < repeats; i += 1) {
      env.controller.apply({ adjustmentCm: 80, lockEnabled: true });
    }
    const repeatMs = msSince(start);
    t.diagnostic("idempotent PC apply: " + (repeatMs * 1e6 / repeats).toFixed(0) +
      " ns/call over " + repeats + " repeats");
    assert.equal(env.refreshCount(), 0, "duplicate applies refresh nothing");
    assert.equal(env.syncCount(), 0, "duplicate applies sync nothing");
    assert.equal(env.itemUpdateCount(), 0, "duplicate applies send no room updates");
    assert.equal(env.writeCount(), 0, "duplicate applies write nothing");
    assert.equal(env.removeCount(), 0, "duplicate applies remove nothing");
    assert.equal(env.hookInstalls(), 0, "duplicate applies never reinstall the hook");
    assert.equal(env.hookCount(), 1);
    assert.ok(repeatMs < 2000, "2k idempotent applies stay fast (took " + repeatMs.toFixed(1) + " ms)");

    // Unlock keeps the selected value and removes only the PC item.
    env.controller.apply({ adjustmentCm: 80, lockEnabled: false });
    assert.equal(env.player.HeightRatio, 0.95, "unlock restores native height");
    assert.equal(env.findItem(env.player, ASSET_GROUP), null);
    assert.equal(env.refreshCount(), 1, "unlock refreshes once");
    assert.equal(env.syncCount(), 1, "unlock syncs once");
    assert.equal(env.itemUpdateCount(), 1, "unlock sends one room update");
    assert.equal(env.removeCount(), 1, "unlock removes one PC item");
    assert.equal(env.writeCount(), 0, "unlock writes nothing");
    assert.equal(env.hookCount(), 1, "receiver hook remains installed after unlock");
    assert.equal(env.controller.snapshot().applied, false, "unlocked controller reports no applied item");
    env.resetCounts();
    for (let i = 0; i < 100; i += 1) env.controller.apply({ adjustmentCm: 80, lockEnabled: false });
    assert.equal(env.refreshCount(), 0, "clean unlock repeats do nothing");
    assert.equal(env.syncCount(), 0);
    assert.equal(env.itemUpdateCount(), 0);
    assert.equal(env.removeCount(), 0);
    assert.equal(env.writeCount(), 0);

    // Locked zero wears the zero asset and is also duplicate-suppressed.
    env.resetCounts();
    env.controller.apply({ adjustmentCm: 0, lockEnabled: true });
    assert.equal(env.player.HeightRatio, 0.95);
    assert.equal(env.findItem(env.player, ASSET_GROUP).Asset.Name, ZERO_ASSET);
    assert.match(env.findItem(env.player, ASSET_GROUP).Asset.Name, /PuppetClient_Height_0$/);
    assert.equal(env.writeCount(), 1);
    assert.equal(env.refreshCount(), 1);
    assert.equal(env.syncCount(), 1);
    assert.equal(env.itemUpdateCount(), 1);
    env.resetCounts();
    for (let i = 0; i < 100; i += 1) env.controller.apply({ adjustmentCm: 0, lockEnabled: true });
    assert.equal(env.refreshCount(), 0);
    assert.equal(env.writeCount(), 0);
    assert.equal(env.syncCount(), 0);
    env.controller.apply({ adjustmentCm: 0, lockEnabled: false });
    assert.equal(env.findItem(env.player, ASSET_GROUP), null);

    // 25 rapid lock/unlock cycles: one bounded transition each, one hook total.
    env.resetCounts();
    for (let i = 0; i < 25; i += 1) {
      env.controller.apply({ adjustmentCm: -20, lockEnabled: true });
      assert.equal(env.hookCount(), 1, "toggle round " + i + " keeps one hook");
      assert.equal(env.player.HeightRatio, 0.91);
      env.controller.apply({ adjustmentCm: -20, lockEnabled: false });
      assert.equal(env.hookCount(), 1, "toggle round " + i + " keeps receiver hook");
      assert.equal(env.player.HeightRatio, 0.95);
    }
    assert.equal(env.refreshCount(), 50, "one refresh per real toggle");
    assert.equal(env.syncCount(), 50, "one sync per real toggle");
    assert.equal(env.itemUpdateCount(), 50, "one room update per real toggle");
    assert.equal(env.writeCount(), 25, "one asset write per lock");
    assert.equal(env.removeCount(), 25, "one asset remove per unlock");
    assert.equal(env.hookInstalls(), 0, "toggles never duplicate the hook");
    assert.equal(env.findItem(env.player, ASSET_GROUP), null);
  } finally {
    env.controller.destroy();
  }
});

test("executor commands send bounded updates, publish truthful snapshots and clean up fully", () => {
  const env = createEnv({ controller: false });
  let runner = null;
  try {
    runner = loadExecutor(env);
    assert.equal(env.hookCount("CharacterAppearanceSetHeightModifiers"), 1);
    assert.equal(env.refreshCount(), 0, "fresh defaults perform no refresh");
    assert.equal(env.syncCount(), 0, "fresh defaults sync nothing");
    assert.equal(env.writeCount(), 0, "fresh defaults write nothing");
    assert.equal(env.hookInstalls(), 1, "executor controller creates its one hook");

    const get = runner.commands.get("puppetSize.get");
    const set = runner.commands.get("puppetSize.set");
    const clear = runner.commands.get("puppetSize.clear");
    assert.ok(get && set && clear && runner.commands.size === 3);
    const initial = get.handler({});
    assert.equal(initial.assetsAvailable, true);
    assert.equal(initial.assetsMode, "puppet-client-assets");
    assert.equal(initial.assetsReason, null);
    assert.equal(initial.supported, true);
    assert.equal(initial.hookActive, true);
    assert.equal(initial.assetName, ZERO_ASSET);
    assert.equal(initial.applicationStatus, "idle");
    assert.equal("echoAvailable" in initial, false, "no Echo fields in canonical snapshot");
    assert.equal("echoClamped" in initial, false);

    env.resetCounts();
    const locked = set.handler({ adjustmentCm: -150, lockEnabled: true });
    assert.equal(locked.adjustmentCm, -150);
    assert.equal(locked.lockEnabled, true);
    assert.equal(locked.effectiveHeightCm, 105, "165 cm native -150 cm = 105 cm");
    assert.equal(locked.appliedHeightCm, 105);
    assert.equal(locked.applied, true);
    assert.equal(locked.synchronised, true);
    assert.equal(locked.assetName, MARKER_ASSET);
    assert.equal(locked.localItem, MARKER_ASSET);
    assert.equal(locked.applicationStatus, "applied");
    assert.equal(env.writeCount(), 1);
    assert.equal(env.refreshCount(), 1);
    assert.equal(env.syncCount(), 1);
    assert.equal(env.itemUpdateCount(), 1);

    env.resetCounts();
    for (let i = 0; i < 100; i += 1) set.handler({ adjustmentCm: -150, lockEnabled: true });
    assert.equal(env.writeCount(), 0, "executor suppresses duplicate payloads before BC");
    assert.equal(env.refreshCount(), 0);
    assert.equal(env.syncCount(), 0);
    assert.equal(env.itemUpdateCount(), 0);

    set.handler({ adjustmentCm: -150, lockEnabled: false });
    assert.equal(env.player.HeightRatio, 0.95);
    assert.equal(env.removeCount(), 1);
    assert.equal(env.refreshCount(), 1);
    assert.equal(env.syncCount(), 1);
    assert.equal(env.itemUpdateCount(), 1);
    const unlocked = get.handler({});
    assert.equal(unlocked.adjustmentCm, -150, "unlock retains slider selection");
    assert.equal(unlocked.lockEnabled, false);
    assert.equal(unlocked.applied, false);
    assert.equal(unlocked.applicationStatus, "idle");

    env.resetCounts();
    clear.handler({});
    assert.equal(env.refreshCount(), 0, "clear from clean unlocked state does nothing");
    assert.equal(env.syncCount(), 0);
    clear.handler({});

    set.handler({ adjustmentCm: 80, lockEnabled: true });
    assert.equal(env.player.HeightRatio, 1.11);
    env.resetCounts();
    const cleared = clear.handler({});
    assert.equal(cleared.adjustmentCm, 0);
    assert.equal(cleared.lockEnabled, false);
    assert.equal(cleared.applied, false);
    assert.equal(cleared.assetName, ZERO_ASSET);
    assert.equal(env.player.HeightRatio, 0.95);
    assert.equal(env.removeCount(), 1);
    assert.equal(env.refreshCount(), 1);
    assert.equal(env.syncCount(), 1);
    assert.equal(env.itemUpdateCount(), 1);

    const presence = runner.presence();
    assert.ok(presence && presence.puppetSize && presence.puppetSize.assetsAvailable === true);
    env.resetCounts();
    runner.cleanup();
    assert.equal(runner.commands.size, 0, "cleanup unregisters commands");
    assert.equal(runner.presence(), null, "cleanup unregisters presence provider");
    assert.equal(env.hookCount(), 0, "cleanup removes the render hook");
    runner = null;
  } finally {
    if (runner) runner.cleanup();
    env.controller?.destroy();
  }
});

test("registration failure leaves zero hooks, zero updates and fails closed", () => {
  const env = createEnv({ controller: false, failRegistration: true });
  try {
    assert.equal(env.pcLiveAssets().length, 0);
    assert.equal(env.pcLiveGroup(), null);
    assert.equal(env.groupAddCalls(), 1, "one failed registration attempt");
    assert.equal(env.assetAddCalls(), 0);
    const controller = env.createController();
    assert.equal(env.hookCount(), 0, "no render hook without registered assets");
    const snapshot = controller.snapshot();
    assert.equal(snapshot.assetsAvailable, false);
    assert.equal(snapshot.supported, false);
    assert.match(snapshot.assetsReason, /could not be registered/);
    env.setRegistrationFailure(false);
    env.window.AssetLoadAll();
    env.resetCounts();
    env.setRegistrationFailure(true);
    assert.throws(() => controller.apply({ adjustmentCm: -40, lockEnabled: true }),
      /height assets are unavailable/);
    assert.equal(env.player.HeightRatio, 0.95, "no local-only scale fallback");
    for (let i = 0; i < 100; i += 1) {
      assert.throws(() => controller.apply({ adjustmentCm: -40, lockEnabled: true }),
        /height assets are unavailable/);
    }
    assert.equal(env.hookCount(), 0);
    assert.equal(env.refreshCount(), 0);
    assert.equal(env.syncCount(), 0);
    assert.equal(env.writeCount(), 0);
    assert.equal(env.itemUpdateCount(), 0);
    controller.destroy();
  } finally {
    // controller destroyed inside test; nothing else to clean up.
  }
});

test("snapshot and shared computeSize stay cheap and never mutate game state", t => {
  const env = createEnv();
  try {
    env.controller.apply({ adjustmentCm: -150, lockEnabled: true });
    env.resetCounts();
    const runs = 20000;
    let start = process.hrtime.bigint();
    let snapshot;
    for (let i = 0; i < runs; i += 1) snapshot = env.controller.snapshot();
    const snapshotMs = msSince(start);
    t.diagnostic("PC snapshot: " + (snapshotMs * 1e6 / runs).toFixed(0) +
      " ns/call over " + runs + " runs");
    assert.equal(snapshot.hookActive, true);
    assert.equal(snapshot.supported, true);
    assert.equal(snapshot.assetsAvailable, true);
    assert.equal(snapshot.assetsMode, "puppet-client-assets");
    assert.equal(snapshot.baseRatio, 0.95);
    assert.equal(snapshot.applied, true);
    assert.equal(snapshot.synchronised, true);
    assert.equal(snapshot.appliedRatio, 0.65);
    assert.equal(snapshot.appliedAdjustmentCm, -150);
    assert.equal(snapshot.assetName, MARKER_ASSET);
    assert.equal(snapshot.localItem, MARKER_ASSET);
    assert.equal(snapshot.nativeHeightAsset, "H0950");
    assert.equal(snapshot.nativeHeightRatio, 0.95);
    assert.equal("echoClamped" in snapshot, false);
    assert.equal("echoAvailable" in snapshot, false);
    assert.equal(env.refreshCount(), 0, "snapshot reads never refresh");
    assert.equal(env.syncCount(), 0, "snapshot reads never sync");
    assert.equal(env.itemUpdateCount(), 0, "snapshot reads never message the room");
    assert.equal(env.writeCount(), 0, "snapshot reads never write appearance");
    assert.equal(env.removeCount(), 0, "snapshot reads never remove appearance");
    assert.equal(env.hookCount(), 1);
    assert.equal(env.hookInstalls(), 0, "snapshot reads never install hooks");
    const height = env.findItem(env.player, "Height");
    assert.equal(height.Asset.Name, "H0950", "native Height item untouched");
    assert.equal(height.Asset.ZoomModifier, 0.95);
    assert.equal(env.player.Appearance.filter(item => item.Asset.Group.Name === ASSET_GROUP).length, 1);
    assert.ok(snapshotMs < 3000, "20k snapshot calls stay fast (took " + snapshotMs.toFixed(1) + " ms)");

    const shared = env.shared;
    const native = { ratio: 0.95, cm: 165, forceFullHeight: false, baseRatio: 0.95 };
    start = process.hrtime.bigint();
    let result;
    for (let i = 0; i < runs; i += 1) {
      result = shared.computeSize({ adjustmentCm: -150, lockEnabled: true }, native);
    }
    const computeMs = msSince(start);
    t.diagnostic("computeSize: " + (computeMs * 1e6 / runs).toFixed(0) +
      " ns/call over " + runs + " runs");
    assert.equal(result.targetRatio, 0.65);
    assert.equal(result.effectiveHeightCm, 105);
    assert.equal(result.effectiveAdjustmentCm, -150);
    assert.equal(result.assetName, MARKER_ASSET);
    assert.equal(result.clamped, false, "normal heights never clamp across all 24 values");
    assert.equal(result.echoClamped, undefined);
    assert.ok(computeMs < 2000, "20k computeSize calls stay fast (took " + computeMs.toFixed(1) + " ms)");

    const grown = shared.computeSize({ adjustmentCm: 80, lockEnabled: true }, native);
    assert.equal(grown.targetRatio, 1.11);
    assert.equal(grown.effectiveHeightCm, 197);
    assert.equal(grown.clamped, false);
    const forced = shared.computeSize({ adjustmentCm: 80, lockEnabled: true },
      { ratio: 0.95, cm: 165, forceFullHeight: true });
    assert.equal(forced.targetRatio, 1.16);
    assert.equal(forced.effectiveHeightCm, 207);
    assert.equal(forced.clamped, false);

    const clampedLow = shared.computeSize({ adjustmentCm: -150, lockEnabled: true },
      { ratio: 0.4, cm: null, baseRatio: 0.4 });
    assert.equal(clampedLow.targetRatio, 0.15);
    assert.equal(clampedLow.effectiveAdjustmentCm, -125);
    assert.equal(clampedLow.clamped, true);
    assert.equal(clampedLow.clampedAtMin, true);
    const clampedHigh = shared.computeSize({ adjustmentCm: 80, lockEnabled: true },
      { ratio: 1.95, cm: null, baseRatio: 1.95 });
    assert.equal(clampedHigh.targetRatio, 2.0);
    assert.equal(clampedHigh.effectiveAdjustmentCm, 25);
    assert.equal(clampedHigh.clamped, true);
    assert.equal(clampedHigh.clampedAtMax, true);
    assert.equal(env.refreshCount(), 0, "pure computation causes no refreshes");
    assert.equal(env.syncCount(), 0, "pure computation sends no sync");
    assert.equal(env.writeCount(), 0, "pure computation writes no appearance");
  } finally {
    env.controller.destroy();
  }
});
