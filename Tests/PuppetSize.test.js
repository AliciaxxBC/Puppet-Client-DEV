"use strict";

// Focused coverage for Task 53 Puppet Size: Echo-integrated shared model,
// independent lock state, Bondage Club appearance sync/rendering adapter,
// executor / Core persistence and source-level runtime invariants.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const root = path.resolve(__dirname, "..");
const read = relative => {
  const full = path.join(root, relative);
  return fs.existsSync(full) ? fs.readFileSync(full, "utf8") : null;
};
const plain = value => (value === undefined ? undefined : JSON.parse(JSON.stringify(value)));
const silentConsole = { info() {}, warn() {}, error() {}, log() {} };
const ECHO_GROUP = "额外身高_Luzi";
const ECHO_STEP_ITEMS = Object.freeze({
  "-40": "身高减40cm",
  "-30": "身高减30cm",
  "-20": "身高减20cm",
  "-10": "身高减10cm",
  "10": "身高加10cm",
  "20": "身高加20cm",
  "30": "身高加30cm",
  "40": "身高加40cm"
});
const ECHO_ALL_ASSETS = Object.values(ECHO_STEP_ITEMS).concat(["缩小地上", "缩小浮空"]);

async function flush(count = 20) {
  for (let i = 0; i < count; i += 1) await new Promise(resolve => setImmediate(resolve));
}

const FILES = Object.freeze({
  shared: "Features/Puppet-Size-Shared.js",
  bc: "Features/Puppet-Size-BC.js",
  executor: "Features/Executors/Puppet-Size.js",
  control: "Features/Controls/Puppet-Size.js"
});

function requireSource(relative) {
  const source = read(relative);
  assert.ok(source, "missing source file: " + relative);
  return source;
}

function loadShared() {
  const window = { console: silentConsole };
  window.window = window;
  const context = vm.createContext({ window, console: silentConsole });
  vm.runInContext(requireSource(FILES.shared), context, { filename: FILES.shared });
  const shared = window.PuppetClientPuppetSizeShared;
  assert.ok(shared, "PuppetClientPuppetSizeShared must be exported");
  return shared;
}

function createMockBC(options = {}) {
  const hooks = new Map();
  let hookSeq = 0;
  const hookInstalls = [];
  let refreshCalls = [];
  let syncCalls = 0;
  let itemUpdateCalls = [];
  const writeCalls = [];
  const removeCalls = [];
  let canvasCalls = 0;
  let echoEnabled = options.echoEnabled !== false;
  let currentAsset = options.assetName === undefined ? "H0950" : options.assetName;
  let currentZoom = options.zoom === undefined ? 0.95 : options.zoom;
  let forceFullHeight = options.forceFullHeight === true;
  let refreshError = null;
  let syncError = null;
  let updateError = null;
  let writeError = null;
  const modApiEnabled = options.modApi !== false;

  const heightCatalog = {};
  for (let value = 900; value <= 1000; value += 10) {
    const name = "H" + String(value).padStart(4, "0");
    heightCatalog[name] = {
      Name: name,
      Group: { Name: "Height", Family: "Female3DCG", Category: "Appearance" },
      ZoomModifier: value / 1000,
      Difficulty: 0,
      DefaultColor: []
    };
  }
  const echoCatalog = {};
  for (const name of ECHO_ALL_ASSETS) {
    echoCatalog[name] = {
      Name: name,
      Group: { Name: ECHO_GROUP, Family: "Female3DCG", Category: "Item" },
      ZoomModifier: 1,
      Difficulty: 0,
      DefaultColor: [],
      Value: 0
    };
  }

  function makeHeightItem(assetName, zoom) {
    if (!assetName) return null;
    return {
      Asset: {
        Name: assetName,
        Group: { Name: "Height", Family: "Female3DCG" },
        ZoomModifier: zoom,
        Difficulty: 0
      },
      Group: "Height",
      Color: [],
      Property: {},
      Difficulty: 0
    };
  }

  function makeCharacter(memberNumber) {
    return {
      MemberNumber: memberNumber,
      Name: "Player" + memberNumber,
      Appearance: [],
      HeightRatio: 1,
      HeightModifier: 0,
      HeightRatioProportion: 1,
      VisualSettings: {},
      IsPlayer() { return this === game.player; }
    };
  }

  const player = makeCharacter(Number(options.ownId || 2));
  const other = makeCharacter(999);

  function refreshPlayerHeight() {
    const height = makeHeightItem(currentAsset, currentZoom);
    const extras = (player.Appearance || []).filter(item =>
      item && item.Asset && item.Asset.Group && item.Asset.Group.Name !== "Height");
    player.Appearance = (height ? [height] : []).concat(extras);
    player.VisualSettings = { ForceFullHeight: forceFullHeight };
  }
  refreshPlayerHeight();
  player.HeightRatio = forceFullHeight ? 1 : currentZoom;
  other.Appearance = [makeHeightItem("H0980", 0.98)];
  other.HeightRatio = 0.98;

  function vehicleAsset(family, group, name) {
    if (group === "Height") return heightCatalog[name] || null;
    if (group === ECHO_GROUP) return echoEnabled ? (echoCatalog[name] || null) : null;
    return null;
  }

  function findItem(character, group) {
    if (!character || !Array.isArray(character.Appearance)) return null;
    return character.Appearance.find(item =>
      item && item.Asset && item.Asset.Group && item.Asset.Group.Name === group) || null;
  }

  function removeItem(character, group) {
    if (!character || !Array.isArray(character.Appearance)) return;
    character.Appearance = character.Appearance.filter(item =>
      !(item && item.Asset && item.Asset.Group && item.Asset.Group.Name === group));
  }

  function baseHeight(character) {
    if (!character) return;
    if (forceFullHeight) {
      character.HeightRatio = 1;
      return;
    }
    const item = findItem(character, "Height");
    const zoom = item && item.Asset ? Number(item.Asset.ZoomModifier) : 1;
    character.HeightRatio = Math.max(0, Math.min(1, Number.isFinite(zoom) ? zoom : 1));
  }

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

  const modApi = modApiEnabled ? {
    hookFunction(name, priority, callback) {
      const id = ++hookSeq;
      const entry = { id, name, priority, callback };
      const list = hooks.get(name) || [];
      list.push(entry);
      hooks.set(name, list);
      hookInstalls.push({ name, priority });
      return () => {
        const current = hooks.get(name) || [];
        const index = current.indexOf(entry);
        if (index >= 0) current.splice(index, 1);
      };
    }
  } : null;

  function CharacterAppearanceSetHeightModifiers(character) {
    return runHook("CharacterAppearanceSetHeightModifiers", [character], args => {
      baseHeight(args[0]);
      return undefined;
    });
  }

  function CharacterRefresh(character, push, refreshDialog) {
    refreshCalls.push({ character, push: push === true, refreshDialog });
    if (refreshError) throw refreshError;
    canvasCalls += 1;
    CharacterAppearanceSetHeightModifiers(character);
  }

  function InventoryWear(character, assetName, group, color, difficulty, memberNumber, craft, refresh) {
    if (writeError) throw writeError;
    const asset = vehicleAsset("Female3DCG", group, assetName);
    if (!asset) return null;
    removeItem(character, group);
    const item = {
      Asset: asset,
      Group: group,
      Color: Array.isArray(color) ? color.slice() : (asset.DefaultColor || []).slice(),
      Property: {},
      Difficulty: (Number(asset.Difficulty) || 0) + (Number.isFinite(difficulty) ? difficulty : 0)
    };
    character.Appearance.push(item);
    writeCalls.push({ character, assetName, group });
    if (refresh === true) CharacterRefresh(character, true, false);
    return item;
  }

  function InventoryRemove(character, group, refresh) {
    removeItem(character, group);
    removeCalls.push({ character, group });
    if (refresh === true) CharacterRefresh(character, true, false);
  }

  const game = {
    player,
    other,
    hooks,
    modApi,
    hookInstalls,
    ECHO_GROUP,
    ECHO_STEP_ITEMS,
    CharacterAppearanceSetHeightModifiers,
    CharacterRefresh,
    InventoryWear,
    InventoryRemove,
    InventoryGet(character, group) { return findItem(character, group); },
    AssetGet(family, group, name) { return vehicleAsset(family, group, name); },
    AssetGroupGet(family, group) {
      if (group === "Height") return { Name: "Height" };
      if (group === ECHO_GROUP) return echoEnabled ? { Name: ECHO_GROUP } : null;
      return null;
    },
    ServerPlayerAppearanceSync() {
      if (syncError) throw syncError;
      syncCalls += 1;
    },
    ChatRoomCharacterItemUpdate(character, group) {
      if (updateError) throw updateError;
      itemUpdateCalls.push({ character, group });
    },
    refreshPlayerHeight,
    addEchoItem(character, name, color) {
      const asset = vehicleAsset("Female3DCG", ECHO_GROUP, name);
      if (!asset) return null;
      removeItem(character, ECHO_GROUP);
      const item = {
        Asset: asset, Group: ECHO_GROUP, Color: Array.isArray(color) ? color.slice() : [],
        Property: {}, Difficulty: 0
      };
      character.Appearance.push(item);
      return item;
    },
    setHeight(assetName, zoom) {
      currentAsset = assetName;
      currentZoom = zoom;
      refreshPlayerHeight();
    },
    setForceFullHeight(value) {
      forceFullHeight = value === true;
      refreshPlayerHeight();
    },
    setEchoEnabled(value) { echoEnabled = value === true; },
    listEchoAssets() { return ECHO_ALL_ASSETS.slice(); },
    setRefreshError(error) { refreshError = error || null; },
    setSyncError(error) { syncError = error || null; },
    setUpdateError(error) { updateError = error || null; },
    setWriteError(error) { writeError = error || null; },
    resetCounts() {
      refreshCalls = [];
      syncCalls = 0;
      itemUpdateCalls = [];
      writeCalls.length = 0;
      removeCalls.length = 0;
      canvasCalls = 0;
    },
    refreshCalls: () => refreshCalls,
    syncCalls: () => syncCalls,
    itemUpdateCalls: () => itemUpdateCalls,
    writeCalls: () => writeCalls,
    removeCalls: () => removeCalls,
    canvasCalls: () => canvasCalls,
    hookCount(name) {
      if (name) return (hooks.get(name) || []).length;
      return [...hooks.values()].reduce((sum, list) => sum + list.length, 0);
    },
    runHook
  };
  return game;
}

function attachMockBC(window, game) {
  window.Player = game.player;
  window.CharacterAppearanceSetHeightModifiers = game.CharacterAppearanceSetHeightModifiers;
  window.CharacterRefresh = game.CharacterRefresh;
  window.InventoryWear = game.InventoryWear;
  window.InventoryRemove = game.InventoryRemove;
  window.InventoryGet = game.InventoryGet;
  window.AssetGet = game.AssetGet;
  window.AssetGroupGet = game.AssetGroupGet;
  window.ServerPlayerAppearanceSync = game.ServerPlayerAppearanceSync;
  window.ChatRoomCharacterItemUpdate = game.ChatRoomCharacterItemUpdate;
  window.PuppetClientModSDK = game.modApi ? { api: game.modApi } : null;
}

function createBCEnv(options = {}) {
  const game = createMockBC(options);
  const window = {
    console: silentConsole,
    Player: game.player,
    Character: [game.player, game.other],
    Date, Math, JSON, Object, Array, Number, String, Boolean, RegExp, Map, Set, Promise,
    setTimeout, clearTimeout
  };
  window.window = window;
  attachMockBC(window, game);
  if (options.beforeBC) options.beforeBC(window, game);
  const context = vm.createContext({
    window, console: silentConsole, Date, Math, JSON, Object, Array, Number, String, Boolean,
    RegExp, Map, Set, Promise, setTimeout, clearTimeout
  });
  vm.runInContext(requireSource(FILES.shared), context, { filename: FILES.shared });
  vm.runInContext(requireSource(FILES.bc), context, { filename: FILES.bc });
  assert.ok(window.PuppetClientPuppetSizeBC, "PuppetClientPuppetSizeBC must be exported");
  return { window, context, game, shared: window.PuppetClientPuppetSizeShared, bcFactory: window.PuppetClientPuppetSizeBC };
}

function createExecutorHarness(options = {}) {
  const game = createMockBC(options);
  const window = {
    console: silentConsole,
    Player: game.player,
    Character: [game.player, game.other],
    Date, Math, JSON, Object, Array, Number, String, Boolean, RegExp, Map, Set, Promise,
    setTimeout, clearTimeout
  };
  window.window = window;
  attachMockBC(window, game);
  if (!options.modApi) window.PuppetClientModSDK = game.modApi ? { api: game.modApi } : null;
  let capturedModule = null;
  window.PuppetClientPuppetFeatures = {
    registerModule(definition) { capturedModule = definition; }
  };
  if (options.beforeLoad) options.beforeLoad(window, game);
  const context = vm.createContext({
    window, console: silentConsole, Date, Math, JSON, Object, Array, Number, String, Boolean,
    RegExp, Map, Set, Promise, setTimeout, clearTimeout
  });
  if (options.loadShared !== false) {
    vm.runInContext(requireSource(FILES.shared), context, { filename: FILES.shared });
  }
  if (options.loadBC !== false) {
    vm.runInContext(requireSource(FILES.bc), context, { filename: FILES.bc });
  }
  if (options.postLoad) options.postLoad(window, game, context);
  vm.runInContext(requireSource(FILES.executor), context, { filename: FILES.executor });

  const commands = new Map();
  let presenceProvider = null;
  const puppet = {
    registerCommand(name, handler, metadata) {
      commands.set(name, { handler, metadata });
      return () => { commands.delete(name); };
    },
    registerPresenceProvider(provider) {
      presenceProvider = provider;
      return () => { if (presenceProvider === provider) presenceProvider = null; };
    }
  };
  return {
    window, context, game, commands, puppet,
    module: capturedModule,
    resetCounts: game.resetCounts,
    presence: () => (typeof presenceProvider === "function" ? presenceProvider() : null),
    register(puppetOverride) {
      assert.ok(capturedModule, "executor module must register with the composer");
      return capturedModule.register(puppetOverride || puppet);
    }
  };
}

function createCoreEnv(options = {}) {
  const ownId = String(options.ownId || "2");
  const puppeteerId = String(options.puppeteerId || "1");
  const game = createMockBC({ ...options, ownId });
  game.player.ExtensionSettings = options.initialExtensionSettings
    ? plain(options.initialExtensionSettings) : {};
  const window = {
    console: silentConsole,
    Player: game.player,
    Character: [game.player, game.other],
    Date, Math, JSON, Object, Array, Number, String, Boolean, RegExp, Map, Set, Promise,
    setTimeout, clearTimeout,
    localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    ServerPlayerExtensionSettingsSync() {},
    PuppetClientModSDK: { api: game.modApi }
  };
  window.window = window;
  attachMockBC(window, game);
  const context = vm.createContext({
    window, console: silentConsole, Date, Math, JSON, Object, Array, Number, String, Boolean,
    RegExp, Map, Set, Promise, setTimeout, clearTimeout
  });
  for (const file of [
    "Core/Layers.js", "Core/Compatibility.js", "Core/Control-State.js", "Core/Storage.js",
    "Core/Puppet-Core.js", "Core/Puppet-Features.js", FILES.shared, FILES.bc, FILES.executor
  ]) {
    vm.runInContext(requireSource(file), context, { filename: file });
  }
  const store = window.PuppetClientStorage.create(ownId);
  window.PuppetClientAccountStore = store;
  const relationship = store.getRelationshipRecord();
  relationship.parent = { memberNumber: puppeteerId, bondId: options.bondId || "bond:puppet-size" };
  store.saveRelationshipRecord(relationship);

  let subscriber = null;
  const sent = [];
  const puppet = window.PuppetClientPuppetCore.create({
    id: ownId,
    store,
    authorizePuppeteer: id => String(id) === puppeteerId
  });
  window.PuppetClientPuppet = puppet;
  puppet.attachTransport({
    subscribe(fn) { subscriber = fn; return () => { if (subscriber === fn) subscriber = null; }; },
    send(packet) { sent.push(plain(packet)); return true; }
  });
  const installed = window.PuppetClientPuppetFeatures.compose(puppet);

  async function send(fields) {
    assert.ok(subscriber, "puppet transport subscriber must be attached");
    const requestId = fields.requestId || ("req-" + (sent.length + 1));
    const packet = {
      protocol: "PUPPET/1", version: 1, kind: "command",
      from: puppeteerId, to: ownId, sentAt: Date.now(),
      feature: "puppet-size", requestId, ...fields
    };
    const before = sent.length;
    subscriber(packet);
    await flush();
    const responses = sent.slice(before).filter(packetSent =>
      packetSent.kind === "response" && String(packetSent.requestId) === String(requestId));
    return responses.at(-1) || null;
  }

  return {
    window, context, game, store, puppet, sent, installed, send,
    player: game.player,
    presence() {
      for (let i = sent.length - 1; i >= 0; i -= 1) {
        const packet = sent[i];
        if (packet.kind === "presence" && packet.metadata && packet.metadata.puppetSize) {
          return packet.metadata.puppetSize;
        }
      }
      return null;
    },
    extensionSettings: () => plain(game.player.ExtensionSettings),
    stop() {
      try { window.PuppetClientPuppetFeatures.stop(); } catch {}
      try { puppet.stop(); } catch {}
    }
  };
}

test("shared model exposes Echo step constants, mapping helpers and display helpers", () => {
  const SHARED = loadShared();
  assert.equal(Object.isFrozen(SHARED), true, "shared API is frozen");
  assert.equal(SHARED.CONTROL_ID, "puppet-size");
  assert.equal(SHARED.MIN_CM, -150);
  assert.equal(SHARED.MAX_CM, 40);
  assert.equal(SHARED.STEP_CM, 10);
  assert.equal(SHARED.RATIO_PER_CM, 0.002, "Echo maps 10 cm to 0.02 ZoomModifier delta");
  assert.equal(SHARED.DISPLAY_RATIO_PER_CM, 0.005, "BC display scale maps 0.01 ratio to 2 cm");
  assert.equal(SHARED.MIN_ECHO_CM, -40);
  assert.equal(SHARED.MAX_ECHO_CM, 40);
  assert.equal(SHARED.ECHO_GROUP, ECHO_GROUP);
  assert.equal(SHARED.MIN_VISUAL_RATIO, 0.15);
  assert.equal(SHARED.MAX_VISUAL_RATIO, 2.0);
  assert.equal(Object.isFrozen(SHARED.ECHO_ITEMS), true);
  for (const [cm, name] of Object.entries(ECHO_STEP_ITEMS)) {
    assert.equal(SHARED.ECHO_ITEMS[cm], name);
    assert.equal(SHARED.echoItemForAdjustment(Number(cm)), name);
    assert.equal(SHARED.adjustmentForEchoItem(name), Number(cm));
  }
  assert.equal(SHARED.echoItemForAdjustment(0), null);
  assert.equal(SHARED.echoItemForAdjustment(-50), null);
  assert.equal(SHARED.adjustmentForEchoItem("缩小浮空"), null);
  assert.equal(SHARED.adjustmentForEchoItem("unknown"), null);
  assert.equal(SHARED.echoItemForAdjustment(-150), null, "stock Echo has no -150 cm asset");
  assert.deepEqual(
    [-150, -50, -40, -30, 0, 10, 40].map(cm => SHARED.clampToEchoRange(cm)),
    [-40, -40, -40, -30, 0, 10, 40]
  );

  assert.equal(SHARED.NATIVE_HEIGHT_CM.H0900, 155);
  assert.equal(SHARED.NATIVE_HEIGHT_CM.H0950, 165);
  assert.equal(SHARED.NATIVE_HEIGHT_CM.H1000, 175);
  assert.equal(Object.keys(SHARED.NATIVE_HEIGHT_CM).length, 11);
  assert.equal(SHARED.ratioFromNative(155), 0.9);
  assert.equal(SHARED.heightFromRatio(0.87), 149, "actual rendered BC display height");
  assert.equal(SHARED.heightFromRatio(1.03), 181, "Echo +40 cm above native 165 cm renders 181 display cm");
  assert.equal(SHARED.heightFromRatio(NaN), null);

  assert.deepEqual(plain(SHARED.defaults()), { adjustmentCm: 0, lockEnabled: false });
  assert.equal(SHARED.formatAdjustment(-40), "\u221240 cm");
  assert.equal(SHARED.formatAdjustment(0), "0 cm");
  assert.equal(SHARED.formatAdjustment(40), "+40 cm");
  assert.equal(SHARED.formatHeight(149.4), "149 cm");
  assert.equal(SHARED.formatHeight(null), "Unknown");
  assert.equal(SHARED.formatScale(0.916), "92%");
});

test("shared model validates strictly, sanitises leniently and keeps lock independent", () => {
  const SHARED = loadShared();
  const DEFAULTS = { adjustmentCm: 0, lockEnabled: false };
  for (const value of [null, undefined, [], "set", 1, true]) {
    assert.deepEqual(plain(SHARED.sanitise(value)), DEFAULTS);
  }
  assert.deepEqual(plain(SHARED.sanitise({ adjustmentCm: -44, lockEnabled: true })), {
    adjustmentCm: -40, lockEnabled: true
  });
  assert.deepEqual(plain(SHARED.sanitise({ adjustmentCm: -999, lockEnabled: "true" })), {
    adjustmentCm: -150, lockEnabled: false
  });
  for (const invalid of [
    null, undefined, [], "set", 1, {}, { adjustmentCm: 0 }, { lockEnabled: false },
    { adjustmentCm: -5, lockEnabled: false }, { adjustmentCm: 15, lockEnabled: true },
    { adjustmentCm: -160, lockEnabled: true }, { adjustmentCm: 45, lockEnabled: true },
    { adjustmentCm: 12.5, lockEnabled: true }, { adjustmentCm: "10", lockEnabled: true },
    { adjustmentCm: NaN, lockEnabled: true }, { adjustmentCm: 10, lockEnabled: 1 }
  ]) {
    assert.equal(SHARED.normalise(invalid), null, "strict normalise rejects " + JSON.stringify(invalid));
  }
  for (const lockEnabled of [false, true]) {
    for (const cm of [-150, -40, 0, 10, 40]) {
      assert.deepEqual(plain(SHARED.normalise({ adjustmentCm: cm, lockEnabled })), {
        adjustmentCm: cm, lockEnabled
      }, "zero can be locked and nonzero can be unlocked");
    }
  }
  assert.equal(SHARED.isActive({ adjustmentCm: -40, lockEnabled: true }), true);
  assert.equal(SHARED.isActive({ adjustmentCm: 0, lockEnabled: true }), true);
  assert.equal(SHARED.isActive({ adjustmentCm: -40, lockEnabled: false }), false);
  assert.equal(SHARED.requiresEnforcement({ adjustmentCm: -40, lockEnabled: true }), true);
  assert.equal(SHARED.requiresEnforcement({ adjustmentCm: 0, lockEnabled: true }), false);
  assert.equal(SHARED.requiresEnforcement({ adjustmentCm: -40, lockEnabled: false }), false);

  // Moving the slider never changes lockEnabled.
  assert.deepEqual(plain(SHARED.withAdjustment({ adjustmentCm: 0, lockEnabled: false }, -40)), {
    adjustmentCm: -40, lockEnabled: false
  });
  assert.deepEqual(plain(SHARED.withAdjustment({ adjustmentCm: 10, lockEnabled: true }, 0)), {
    adjustmentCm: 0, lockEnabled: true
  });
  assert.deepEqual(plain(SHARED.withAdjustment({ adjustmentCm: -40, lockEnabled: true }, 20)), {
    adjustmentCm: 20, lockEnabled: true
  });
  for (const invalid of [-155, 45, 5, "10", NaN, null]) {
    assert.equal(SHARED.withAdjustment(DEFAULTS, invalid), null);
  }
  assert.deepEqual(plain(SHARED.withLock({ adjustmentCm: -40, lockEnabled: false }, true)), {
    adjustmentCm: -40, lockEnabled: true
  });
  assert.deepEqual(plain(SHARED.withLock({ adjustmentCm: 0, lockEnabled: true }, false)), {
    adjustmentCm: 0, lockEnabled: false
  });
  assert.equal(SHARED.withLock({ adjustmentCm: 0, lockEnabled: false }, "true"), null);
});

test("computeSize uses Echo's real mapping, clamps honestly and never fabricates height", () => {
  const SHARED = loadShared();
  const native165 = { ratio: 0.95, cm: 165, forceFullHeight: false };
  const native155 = { ratio: 0.90, cm: 155, forceFullHeight: false };

  const unlocked = SHARED.computeSize({ adjustmentCm: -40, lockEnabled: false }, native165);
  assert.equal(unlocked.active, false);
  assert.equal(unlocked.nativeCm, 165);
  assert.equal(unlocked.baseRatio, 0.95);
  assert.equal(unlocked.targetRatio, 0.87, "effective preview reflects the selected Echo delta");
  assert.equal(unlocked.effectiveHeightCm, 149);
  assert.equal(unlocked.appliedRatio, 0.95, "nothing is applied while unlocked");
  assert.equal(unlocked.appliedAdjustmentCm, 0);

  const shrink = SHARED.computeSize({ adjustmentCm: -40, lockEnabled: true }, native165);
  assert.equal(shrink.rawRatio, 0.87);
  assert.equal(shrink.targetRatio, 0.87);
  assert.equal(shrink.effectiveAdjustmentCm, -40);
  assert.equal(shrink.effectiveHeightCm, 149);
  assert.equal(shrink.effectiveScale, 0.916);
  assert.equal(shrink.clamped, false);
  assert.equal(shrink.echoClamped, false);
  assert.equal(shrink.appliedRatio, 0.87);

  const grow = SHARED.computeSize({ adjustmentCm: 40, lockEnabled: true }, native165);
  assert.equal(grow.rawRatio, 1.03);
  assert.equal(grow.targetRatio, 1.03, "+40 cm is not silently clamped at ratio 1.0");
  assert.equal(grow.effectiveAdjustmentCm, 40);
  assert.equal(grow.effectiveHeightCm, 181);
  assert.equal(grow.clamped, false);

  const growFrom155 = SHARED.computeSize({ adjustmentCm: 40, lockEnabled: true }, native155);
  assert.equal(growFrom155.targetRatio, 0.98);
  assert.equal(growFrom155.effectiveHeightCm, 171);
  assert.equal(growFrom155.clamped, false);

  const tooSmall = SHARED.computeSize({ adjustmentCm: -150, lockEnabled: true }, native165);
  assert.equal(tooSmall.representableAdjustmentCm, -40);
  assert.equal(tooSmall.echoClamped, true);
  assert.equal(tooSmall.clamped, true);
  assert.equal(tooSmall.targetRatio, 0.87, "stock Echo cannot render below -40 cm");
  assert.equal(tooSmall.effectiveAdjustmentCm, -40);
  assert.equal(tooSmall.effectiveHeightCm, 149, "effective height is the actual render, not 15 cm");
  assert.equal(tooSmall.appliedRatio, 0.87);

  const forced = SHARED.computeSize({ adjustmentCm: -40, lockEnabled: true }, {
    ratio: 0.90, cm: 155, forceFullHeight: true
  });
  assert.equal(forced.baseRatio, 1);
  assert.equal(forced.targetRatio, 0.92);
  assert.equal(forced.nativeCm, 155, "native height stays independently identified");
  assert.equal(forced.effectiveHeightCm, 159);

  const unknown = SHARED.computeSize({ adjustmentCm: 20, lockEnabled: true }, {
    ratio: 0.95, cm: null, forceFullHeight: false
  });
  assert.equal(unknown.nativeCm, null);
  assert.equal(unknown.effectiveHeightCm, null, "no fabricated centimetre value");
  assert.equal(unknown.targetRatio, 0.99);
  assert.equal(unknown.effectiveScale, 1.042);

  const clean = SHARED.sanitiseSnapshot({
    adjustmentCm: -150, lockEnabled: true, echoAvailable: true, echoMode: "echo-items",
    targetRatio: 0.87, effectiveRatio: 0.87, effectiveAdjustmentCm: -40,
    representableAdjustmentCm: -40, echoClamped: true, effectiveHeightCm: 149,
    appliedRatio: 0.87, appliedAdjustmentCm: -40, applied: true,
    synchronised: true, applicationStatus: "applied", extra: "ignored"
  });
  assert.equal(clean.adjustmentCm, -150);
  assert.equal(clean.lockEnabled, true);
  assert.equal(clean.echoAvailable, true);
  assert.equal(clean.echoClamped, true);
  assert.equal(clean.clamped, true, "Echo clamping marks the snapshot as clamped");
  assert.equal(clean.representableAdjustmentCm, -40);
  assert.equal(clean.applied, true);
  assert.equal(clean.synchronised, true);
  assert.equal(clean.applicationStatus, "applied");
  assert.equal(Object.prototype.hasOwnProperty.call(clean, "extra"), false);
  clean.adjustmentCm = 10;
  assert.equal(clean.echoClamped, true, "sanitised snapshot keeps boolean fields");

  const empty = SHARED.sanitiseSnapshot({});
  assert.equal(empty.echoAvailable, false, "missing Echo capability fails closed");
  assert.equal(empty.supported, false);
  assert.equal(SHARED.sanitiseSnapshot(null), null);
});

test("BC adapter detects stock Echo items and fails closed when Echo is missing", () => {
  const env = createBCEnv();
  const bc = env.bcFactory.create();
  const snap = bc.snapshot();
  assert.equal(snap.supported, true);
  assert.equal(snap.echoAvailable, true);
  assert.equal(snap.echoMode, "echo-items");
  assert.equal(snap.hookActive, false, "render hook installs on first apply, not on snapshot");
  assert.equal(snap.nativeHeightRatio, 0.95);
  assert.equal(snap.nativeHeightAsset, "H0950");
  assert.equal(snap.baseRatio, 0.95);
  assert.equal(snap.applied, false);

  const noEchoEnv = createBCEnv({ echoEnabled: false });
  const noEcho = noEchoEnv.bcFactory.create();
  const noEchoSnap = noEcho.snapshot();
  assert.equal(noEchoSnap.supported, false);
  assert.equal(noEchoSnap.echoAvailable, false);
  assert.match(noEchoSnap.echoReason, /Echo/);
  noEchoEnv.game.resetCounts();
  const result = noEcho.apply({ adjustmentCm: -40, lockEnabled: true });
  assert.equal(result.applied, false);
  assert.equal(result.echoAvailable, false);
  assert.equal(noEchoEnv.game.hookCount(), 0, "no render hook without Echo assets");
  assert.equal(noEchoEnv.game.player.Appearance.some(item => item.Asset.Group.Name === ECHO_GROUP), false);
  assert.equal(noEchoEnv.game.player.HeightRatio, 0.95, "no misleading local-only override");
  assert.equal(noEchoEnv.game.refreshCalls().length, 0);
  assert.equal(noEcho.snapshot().applied, false);

  const partialEnv = createBCEnv({
    beforeBC(window, game) {
      const original = game.AssetGet;
      game.AssetGet = (family, group, name) => {
        if (group === ECHO_GROUP && name === "身高加40cm") return null;
        return original(family, group, name);
      };
      window.AssetGet = game.AssetGet;
    }
  });
  const partial = partialEnv.bcFactory.create();
  assert.equal(partial.snapshot().echoAvailable, false, "every required Echo step item must exist");
  assert.equal(partial.snapshot().supported, false);
});

test("BC adapter equips one Echo item, splits refresh/sync and keeps repeat applies free", () => {
  const env = createBCEnv();
  const bc = env.bcFactory.create();
  const player = env.game.player;
  player.HeightModifier = -120;
  player.HeightRatioProportion = 0.35;

  env.game.resetCounts();
  const applied = bc.apply({ adjustmentCm: -40, lockEnabled: true });
  assert.equal(applied.applied, true);
  assert.equal(applied.synchronised, true);
  assert.equal(applied.refreshed, true);
  assert.equal(env.game.hookCount("CharacterAppearanceSetHeightModifiers"), 1);
  assert.deepEqual(env.game.hookInstalls, [{ name: "CharacterAppearanceSetHeightModifiers", priority: 1000 }]);
  const echoItem = player.Appearance.find(item => item.Asset.Group.Name === ECHO_GROUP);
  assert.equal(echoItem.Asset.Name, "身高减40cm");
  assert.equal(player.Appearance.find(item => item.Asset.Group.Name === "Height").Asset.Name, "H0950",
    "native Height item is untouched");
  assert.equal(player.HeightRatio, 0.87, "0.95 + (-40 cm * 0.002) = 0.87");
  assert.equal(player.HeightModifier, -120);
  assert.equal(player.HeightRatioProportion, 0.35);
  assert.equal(env.game.refreshCalls().length, 1);
  assert.equal(env.game.refreshCalls()[0].character, player);
  assert.equal(env.game.refreshCalls()[0].push, false);
  assert.equal(env.game.refreshCalls()[0].refreshDialog, false);
  assert.equal(env.game.syncCalls(), 1);
  assert.equal(env.game.itemUpdateCalls().length, 1);
  assert.equal(env.game.itemUpdateCalls()[0].character, player);
  assert.equal(env.game.itemUpdateCalls()[0].group, ECHO_GROUP);
  const snap = bc.snapshot();
  assert.equal(snap.hookActive, true);
  assert.equal(snap.applied, true);
  assert.equal(snap.synchronised, true);
  assert.equal(snap.appliedRatio, 0.87);
  assert.equal(snap.appliedAdjustmentCm, -40);
  assert.equal(snap.baseRatio, 0.95);
  assert.equal(snap.nativeHeightRatio, 0.95);

  env.game.resetCounts();
  for (let i = 0; i < 5; i += 1) {
    const repeat = bc.apply({ adjustmentCm: -40, lockEnabled: true });
    assert.equal(repeat.applied, true);
    assert.equal(repeat.refreshed, false);
  }
  assert.equal(env.game.refreshCalls().length, 0, "identical applies do not redraw");
  assert.equal(env.game.syncCalls(), 0, "identical applies do not sync");
  assert.equal(env.game.itemUpdateCalls().length, 0, "identical applies do not message the room");
  assert.equal(env.game.writeCalls().length, 0, "identical applies do not rewrite appearance");
  assert.equal(env.game.hookCount(), 1, "no duplicate hooks");

  env.game.resetCounts();
  const grown = bc.apply({ adjustmentCm: 40, lockEnabled: true });
  assert.equal(grown.applied, true);
  assert.equal(player.Appearance.find(item => item.Asset.Group.Name === ECHO_GROUP).Asset.Name, "身高加40cm");
  assert.equal(player.HeightRatio, 1.03, "+40 cm renders above 1.0; it is not reduced to +20 cm");
  assert.equal(env.game.refreshCalls().length, 1);
  assert.equal(env.game.syncCalls(), 1);
  assert.equal(env.game.itemUpdateCalls().length, 1);
  assert.equal(bc.snapshot().appliedRatio, 1.03);
  assert.equal(bc.snapshot().appliedAdjustmentCm, 40);

  // A value outside stock Echo range clamps visibly to -40 cm.
  env.game.resetCounts();
  const clamped = bc.apply({ adjustmentCm: -150, lockEnabled: true });
  assert.equal(clamped.applied, true);
  assert.equal(player.Appearance.find(item => item.Asset.Group.Name === ECHO_GROUP).Asset.Name, "身高减40cm");
  assert.equal(player.HeightRatio, 0.87);
  assert.equal(bc.snapshot().echoClamped, true);
  assert.equal(bc.snapshot().appliedAdjustmentCm, -40);

  // Unlock retains no item, restores native height and keeps the receiver hook.
  env.game.resetCounts();
  const unlocked = bc.apply({ adjustmentCm: -150, lockEnabled: false });
  assert.equal(unlocked.applied, false);
  assert.equal(unlocked.restored, true);
  assert.equal(player.Appearance.some(item => item.Asset.Group.Name === ECHO_GROUP), false);
  assert.equal(player.HeightRatio, 0.95);
  assert.equal(player.Appearance.filter(item => item.Asset.Group.Name === "Height").length, 1);
  assert.equal(player.HeightModifier, -120);
  assert.equal(player.HeightRatioProportion, 0.35);
  assert.equal(env.game.refreshCalls().length, 1);
  assert.equal(env.game.syncCalls(), 1);
  assert.equal(env.game.itemUpdateCalls().length, 1);
  assert.equal(env.game.hookCount(), 1, "receiver render hook stays while Echo is available");
  assert.equal(bc.snapshot().applied, false);
  assert.equal(bc.snapshot().synchronised, false);

  env.game.resetCounts();
  const noop = bc.apply({ adjustmentCm: -150, lockEnabled: false });
  assert.equal(noop.restored, false);
  assert.equal(env.game.refreshCalls().length, 0, "repeat unlock is a no-op");
  assert.equal(env.game.writeCalls().length, 0);
  assert.equal(env.game.syncCalls(), 0);

  // Locked at zero is independent state with no appearance override.
  env.game.resetCounts();
  const zero = bc.apply({ adjustmentCm: 0, lockEnabled: true });
  assert.equal(zero.applied, true);
  assert.equal(player.Appearance.some(item => item.Asset.Group.Name === ECHO_GROUP), false);
  assert.equal(player.HeightRatio, 0.95);
  assert.equal(env.game.refreshCalls().length, 0);
  assert.equal(bc.snapshot().applied, true);
  assert.equal(bc.snapshot().synchronised, true);

  env.game.resetCounts();
  bc.apply({ adjustmentCm: 20, lockEnabled: true });
  assert.equal(player.HeightRatio, 0.99);
  assert.equal(player.Appearance.find(item => item.Asset.Group.Name === ECHO_GROUP).Asset.Name, "身高加20cm");
  bc.destroy();
  assert.equal(env.game.hookCount(), 0, "destroy removes the one owned hook");
  assert.equal(player.Appearance.some(item => item.Asset.Group.Name === ECHO_GROUP), false,
    "destroy restores appearance");
  assert.equal(env.game.hookInstalls.length, 1, "no hook was duplicated across the whole lifecycle");
  assert.doesNotThrow(() => bc.destroy());
});

test("BC adapter preserves a pre-existing Echo item and locked-zero suppresses scaling", () => {
  const env = createBCEnv();
  const bc = env.bcFactory.create();
  const player = env.game.player;
  const prior = env.game.addEchoItem(player, "缩小浮空", ["#112233"]);
  prior.Property = { Keep: true };
  player.HeightRatio = 0.95;

  bc.apply({ adjustmentCm: 10, lockEnabled: true });
  assert.equal(player.Appearance.find(item => item.Asset.Group.Name === ECHO_GROUP).Asset.Name, "身高加10cm");
  assert.equal(player.HeightRatio, 0.97);

  env.game.resetCounts();
  bc.apply({ adjustmentCm: 10, lockEnabled: false });
  const restored = player.Appearance.find(item => item.Asset.Group.Name === ECHO_GROUP);
  assert.equal(restored.Asset.Name, "缩小浮空", "user's Echo item is restored exactly");
  assert.deepEqual(plain(restored.Color), ["#112233"]);
  assert.deepEqual(plain(restored.Property), { Keep: true });
  assert.equal(player.HeightRatio, 0.95, "缩小浮空 is not interpreted as a Puppet Size step");
  assert.equal(env.game.refreshCalls().length, 1);
  assert.equal(env.game.syncCalls(), 1);

  // A user-worn Echo step item is preserved while locked-zero suppresses it.
  env.game.addEchoItem(player, "身高减20cm");
  env.window.CharacterRefresh(player, false, false);
  assert.equal(player.HeightRatio, 0.91, "unlocked Puppet Client renders an existing Echo step item");
  env.game.resetCounts();
  bc.apply({ adjustmentCm: 0, lockEnabled: true });
  assert.equal(player.Appearance.find(item => item.Asset.Group.Name === ECHO_GROUP).Asset.Name, "身高减20cm");
  assert.equal(player.HeightRatio, 0.95, "locked zero renders the native baseline, not the old Echo item");
  assert.equal(env.game.refreshCalls().length, 1, "locked zero refreshes to suppress the old item");
  assert.equal(bc.snapshot().applied, true);
  bc.apply({ adjustmentCm: 30, lockEnabled: true });
  assert.equal(player.Appearance.find(item => item.Asset.Group.Name === ECHO_GROUP).Asset.Name, "身高加30cm");
  assert.equal(player.HeightRatio, 1.01);
  env.game.resetCounts();
  bc.apply({ adjustmentCm: 30, lockEnabled: false });
  assert.equal(player.Appearance.find(item => item.Asset.Group.Name === ECHO_GROUP).Asset.Name, "身高减20cm");
  assert.equal(player.HeightRatio, 0.91, "unlock restores the prior Echo adjustment and its renderer");
  assert.equal(env.game.refreshCalls().length, 1);
});

test("BC adapter keeps locked-zero and destroy truthful when a pre-existing Echo item matches the selection", () => {
  const env = createBCEnv();
  const bc = env.bcFactory.create();
  const player = env.game.player;
  env.game.addEchoItem(player, "身高减40cm");
  player.HeightRatio = 0.95;

  bc.apply({ adjustmentCm: 0, lockEnabled: false });
  env.window.CharacterRefresh(player, false, false);
  assert.equal(player.HeightRatio, 0.87, "unlocked hook renders the user's existing matching step item");
  env.game.resetCounts();
  bc.apply({ adjustmentCm: -40, lockEnabled: true });
  assert.equal(player.HeightRatio, 0.87);
  assert.equal(env.game.refreshCalls().length, 0, "matching item and ratio need no redundant refresh");
  assert.equal(bc.snapshot().applied, true);
  assert.equal(bc.snapshot().appliedRatio, 0.87);

  env.game.resetCounts();
  bc.apply({ adjustmentCm: 0, lockEnabled: true });
  assert.equal(player.HeightRatio, 0.95, "locked zero suppresses a matching pre-existing step item immediately");
  assert.equal(env.game.refreshCalls().length, 1);
  assert.equal(env.game.syncCalls(), 1);
  assert.equal(bc.snapshot().applied, true);
  assert.equal(bc.snapshot().appliedRatio, 0.95, "snapshot reports the actual rendered ratio");
  assert.equal(bc.snapshot().appliedAdjustmentCm, 0);

  bc.apply({ adjustmentCm: -40, lockEnabled: true });
  assert.equal(player.HeightRatio, 0.87, "re-locking the same item rebuilds the suppressed render");
  assert.equal(bc.snapshot().appliedRatio, 0.87);
  env.game.resetCounts();
  bc.destroy();
  assert.equal(player.HeightRatio, 0.95, "destroy removes the hook and returns to native rendering");
  assert.equal(env.game.hookCount(), 0);
  assert.equal(player.Appearance.find(item => item.Asset.Group.Name === ECHO_GROUP).Asset.Name, "身高减40cm",
    "the user's prior Echo step item is preserved");
});

test("BC adapter renders remote Echo items, cooperates with other hooks and preserves pose fields", () => {
  const env = createBCEnv();
  const bc = env.bcFactory.create();
  const player = env.game.player;
  const other = env.game.other;

  // Default unlocked state installs the receiver hook only when Echo exists.
  bc.apply({ adjustmentCm: 0, lockEnabled: false });
  assert.equal(env.game.hookCount(), 1);
  assert.equal(env.game.refreshCalls().length, 0, "initial sync of defaults does no refresh");
  env.game.resetCounts();

  env.game.addEchoItem(other, "身高加20cm");
  env.window.CharacterRefresh(other, false, false);
  assert.equal(other.HeightRatio, 1.02, "remote 0.98 + Echo +20 cm (0.04) = 1.02");
  assert.equal(env.game.syncCalls(), 0, "receiver path sends no account sync");
  assert.equal(env.game.itemUpdateCalls().length, 0, "receiver path sends no room message");
  assert.equal(env.game.refreshCalls().filter(call => call.character === other).length, 1,
    "only BC's own refresh ran for the remote character");

  // A remote Echo non-step item is ignored.
  env.game.addEchoItem(other, "缩小浮空");
  env.window.CharacterRefresh(other, false, false);
  assert.equal(other.HeightRatio, 0.98, "Puppet Size does not hijack Echo's separate 缩小 items");
  env.game.addEchoItem(other, "身高减40cm");
  env.window.CharacterRefresh(other, false, false);
  assert.equal(other.HeightRatio, 0.9, "0.98 - 0.08 = 0.90");
  assert.equal(other.HeightModifier, 0);
  assert.equal(other.HeightRatioProportion, 1);

  // Another mod at lower priority changes the base; our delta stacks on it.
  env.game.modApi.hookFunction("CharacterAppearanceSetHeightModifiers", 10, (args, next) => {
    const result = next(args);
    if (args[0] === player) player.HeightRatio = 0.98;
    return result;
  });
  bc.apply({ adjustmentCm: -40, lockEnabled: true });
  assert.equal(player.HeightRatio, 0.90, "addon base 0.98 + (-0.08) = 0.90");
  assert.equal(bc.snapshot().appliedRatio, 0.90);
  assert.equal(bc.snapshot().baseRatio, 0.95, "native BC baseline remains separately identified");

  // Native height change while locked recalculates from the new baseline.
  env.game.setHeight("H0900", 0.90);
  env.game.resetCounts();
  env.window.CharacterRefresh(player, true, false);
  assert.equal(player.HeightRatio, 0.90, "other mod base 0.98 is re-applied then our -0.08 delta runs again");
  env.game.modApi.hookFunction("CharacterAppearanceSetHeightModifiers", 10, (args, next) => next(args));
  // Replace addon hook with a fresh environment check below for a pure native change.
  const nativeEnv = createBCEnv();
  const nativeBc = nativeEnv.bcFactory.create();
  nativeBc.apply({ adjustmentCm: -40, lockEnabled: true });
  assert.equal(nativeEnv.game.player.HeightRatio, 0.87);
  nativeEnv.game.setHeight("H0900", 0.90);
  nativeEnv.window.CharacterRefresh(nativeEnv.game.player, true, false);
  assert.equal(nativeEnv.game.player.HeightRatio, 0.82, "new native 0.90 - 0.08 = 0.82");
  assert.equal(nativeEnv.game.player.Appearance.find(item => item.Asset.Group.Name === "Height").Asset.Name, "H0900");
  assert.equal(nativeBc.snapshot().nativeHeightRatio, 0.9);
  assert.equal(nativeBc.snapshot().baseRatio, 0.9);
  assert.equal(nativeBc.snapshot().appliedRatio, 0.82);

  // Poses change vertical modifiers; the size delta and those fields stay intact.
  for (const pose of [
    { name: "All Fours", heightModifier: -260, proportion: 0.15 },
    { name: "Hogtied", heightModifier: -420, proportion: 0.05 }
  ]) {
    nativeEnv.game.player.HeightModifier = pose.heightModifier;
    nativeEnv.game.player.HeightRatioProportion = pose.proportion;
    nativeEnv.window.CharacterRefresh(nativeEnv.game.player, false, false);
    assert.equal(nativeEnv.game.player.HeightRatio, 0.82, pose.name + " preserves the size adjustment");
    assert.equal(nativeEnv.game.player.HeightModifier, pose.heightModifier);
    assert.equal(nativeEnv.game.player.HeightRatioProportion, pose.proportion);
    assert.equal(nativeEnv.game.hookCount(), 1, pose.name + " keeps one hook");
  }

  // ForceFullHeight makes native base 1.0 while keeping native cm independent.
  const forcedEnv = createBCEnv({ forceFullHeight: true });
  const forcedBc = forcedEnv.bcFactory.create();
  forcedBc.apply({ adjustmentCm: -40, lockEnabled: true });
  assert.equal(forcedEnv.game.player.HeightRatio, 0.92);
  assert.equal(forcedBc.snapshot().baseRatio, 1);
  assert.equal(forcedBc.snapshot().nativeHeightRatio, 0.95);
  assert.equal(forcedBc.snapshot().nativeHeightAsset, "H0950");
});

test("BC adapter rolls back failed appearance updates and fails closed on missing APIs", () => {
  const env = createBCEnv();
  const bc = env.bcFactory.create();
  const player = env.game.player;
  env.game.setRefreshError(new Error("refresh exploded"));
  env.game.resetCounts();
  assert.throws(() => bc.apply({ adjustmentCm: -40, lockEnabled: true }),
    /previous appearance was restored/);
  assert.equal(player.Appearance.some(item => item.Asset.Group.Name === ECHO_GROUP), false,
    "failed apply does not leave an Echo item behind");
  assert.equal(player.HeightRatio, 0.95);
  assert.equal(bc.snapshot().applied, false);

  env.game.setRefreshError(null);
  env.game.setSyncError(new Error("sync exploded"));
  env.game.resetCounts();
  assert.throws(() => bc.apply({ adjustmentCm: -40, lockEnabled: true }),
    /previous appearance was restored/);
  assert.equal(player.Appearance.some(item => item.Asset.Group.Name === ECHO_GROUP), false,
    "failed sync rolls back the appearance item");
  assert.equal(player.HeightRatio, 0.95);
  assert.equal(bc.snapshot().applied, false);

  env.game.setSyncError(null);
  bc.apply({ adjustmentCm: 10, lockEnabled: true });
  assert.equal(player.HeightRatio, 0.97);
  env.game.setUpdateError(new Error("room update exploded"));
  assert.throws(() => bc.apply({ adjustmentCm: 20, lockEnabled: true }),
    /previous appearance was restored/);
  assert.equal(player.Appearance.find(item => item.Asset.Group.Name === ECHO_GROUP).Asset.Name, "身高加10cm",
    "failed change restores the previous Puppet-owned item");
  assert.equal(player.HeightRatio, 0.97);
  env.game.setUpdateError(null);
  bc.destroy();

  const noHookEnv = createBCEnv();
  delete noHookEnv.window.CharacterAppearanceSetHeightModifiers;
  const noHook = noHookEnv.bcFactory.create();
  assert.equal(noHook.snapshot().supported, false);
  assert.throws(() => noHook.apply({ adjustmentCm: -40, lockEnabled: true }), /height controls are unavailable/);
  assert.equal(noHookEnv.game.hookCount(), 0);

  const noRefreshEnv = createBCEnv();
  delete noRefreshEnv.window.CharacterRefresh;
  const noRefresh = noRefreshEnv.bcFactory.create();
  assert.equal(noRefresh.snapshot().supported, false);
  assert.throws(() => noRefresh.apply({ adjustmentCm: 20, lockEnabled: true }), /height controls are unavailable/);

  const noPlayerEnv = createBCEnv();
  delete noPlayerEnv.window.Player;
  const noPlayer = noPlayerEnv.bcFactory.create();
  assert.equal(noPlayer.snapshot().supported, false);
  assert.throws(() => noPlayer.apply({ adjustmentCm: 20, lockEnabled: true }), /height controls are unavailable/);

  const repeatEnv = createBCEnv();
  const repeat = repeatEnv.bcFactory.create();
  repeat.apply({ adjustmentCm: -40, lockEnabled: true });
  delete repeatEnv.window.CharacterAppearanceSetHeightModifiers;
  assert.throws(() => repeat.apply({ adjustmentCm: -40, lockEnabled: true }), /height controls are unavailable/);

  // Missing Echo later removes the render hook and cleans up safely.
  const lostEnv = createBCEnv();
  const lost = lostEnv.bcFactory.create();
  lost.apply({ adjustmentCm: -40, lockEnabled: true });
  assert.equal(lostEnv.game.player.HeightRatio, 0.87);
  lostEnv.game.setEchoEnabled(false);
  const lostResult = lost.apply({ adjustmentCm: -40, lockEnabled: true });
  assert.equal(lostResult.applied, false);
  assert.equal(lostEnv.game.hookCount(), 0, "hook removed when Echo capability is lost");
  assert.equal(lostEnv.game.player.Appearance.some(item => item.Asset.Group.Name === ECHO_GROUP), false);
  assert.equal(lostEnv.game.player.HeightRatio, 0.95);
});

test("executor exposes commands, snapshots, limits, unavailable state and lazy reconcile", () => {
  const env = createExecutorHarness();
  const cleanup = env.register();
  assert.deepEqual([...env.commands.keys()], ["puppetSize.set", "puppetSize.clear", "puppetSize.get"]);
  assert.equal(env.commands.get("puppetSize.set").metadata.controlId, "puppet-size");
  assert.equal(env.commands.get("puppetSize.clear").metadata.action, "clear");
  assert.equal(env.commands.get("puppetSize.get").metadata.action, "get");

  const initial = env.presence().puppetSize;
  assert.equal(initial.adjustmentCm, 0);
  assert.equal(initial.lockEnabled, false);
  assert.equal(initial.nativeHeightCm, 165);
  assert.equal(initial.nativeHeightRatio, 0.95);
  assert.equal(initial.nativeHeightAsset, "H0950");
  assert.equal(initial.effectiveHeightCm, 165);
  assert.equal(initial.echoAvailable, true);
  assert.equal(initial.echoMode, "echo-items");
  assert.equal(initial.supported, true);
  assert.equal(initial.applied, false);
  assert.equal(initial.hookActive, true, "receiver render hook exists on an Echo-capable client");
  for (const key of [
    "adjustmentCm", "lockEnabled", "nativeHeightCm", "nativeHeightRatio", "nativeHeightAsset",
    "baseRatio", "targetRatio", "effectiveRatio", "effectiveAdjustmentCm", "representableAdjustmentCm",
    "echoClamped", "effectiveHeightCm", "effectiveScale", "clamped", "hookActive", "supported",
    "applied", "appliedRatio", "appliedAdjustmentCm", "appliedHeightCm", "pending",
    "applicationStatus", "echoAvailable", "echoReason", "echoMode", "synchronised"
  ]) {
    assert.equal(Object.prototype.hasOwnProperty.call(initial, key), true, "snapshot key: " + key);
  }
  assert.deepEqual(plain(env.commands.get("puppetSize.get").handler()), plain(initial));

  const set = env.commands.get("puppetSize.set").handler({ adjustmentCm: -40, lockEnabled: true });
  assert.equal(set.adjustmentCm, -40);
  assert.equal(set.lockEnabled, true);
  assert.equal(set.targetRatio, 0.87);
  assert.equal(set.effectiveHeightCm, 149);
  assert.equal(set.effectiveAdjustmentCm, -40);
  assert.equal(set.appliedAdjustmentCm, -40);
  assert.equal(set.appliedHeightCm, 149);
  assert.equal(set.applied, true);
  assert.equal(set.synchronised, true);
  assert.equal(set.applicationStatus, "applied");
  assert.equal(set.clamped, false);
  assert.equal(env.game.player.HeightRatio, 0.87);
  assert.equal(env.presence().puppetSize.applied, true);
  assert.equal(env.game.syncCalls(), 1);
  assert.equal(env.game.itemUpdateCalls().length, 1);

  for (const invalid of [
    null, undefined, [], "set", {},
    { adjustmentCm: 5, lockEnabled: true }, { adjustmentCm: 50, lockEnabled: true },
    { adjustmentCm: -160, lockEnabled: true }, { adjustmentCm: -40, lockEnabled: "yes" }
  ]) {
    assert.throws(() => env.commands.get("puppetSize.set").handler(invalid), /settings are invalid/);
  }
  assert.equal(env.commands.get("puppetSize.get").handler().adjustmentCm, -40);
  assert.equal(env.game.player.HeightRatio, 0.87);

  env.game.resetCounts();
  const grown = env.commands.get("puppetSize.set").handler({ adjustmentCm: 40, lockEnabled: true });
  assert.equal(grown.effectiveHeightCm, 181, "+40 cm is not reduced to +20 cm");
  assert.equal(grown.clamped, false);
  assert.equal(grown.clampedAtMax, false);
  assert.equal(grown.appliedAdjustmentCm, 40);
  assert.equal(env.game.player.HeightRatio, 1.03);
  assert.equal(env.game.syncCalls(), 1);

  env.game.resetCounts();
  const clamped = env.commands.get("puppetSize.set").handler({ adjustmentCm: -150, lockEnabled: true });
  assert.equal(clamped.echoClamped, true);
  assert.equal(clamped.clamped, true);
  assert.equal(clamped.representableAdjustmentCm, -40);
  assert.equal(clamped.effectiveAdjustmentCm, -40);
  assert.equal(clamped.effectiveHeightCm, 149);
  assert.equal(env.game.player.HeightRatio, 0.87);
  assert.equal(env.game.player.Appearance.find(item => item.Asset.Group.Name === ECHO_GROUP).Asset.Name, "身高减40cm");

  // Nonzero unlocked selection previews but does not touch appearance or sync.
  env.game.resetCounts();
  const preview = env.commands.get("puppetSize.set").handler({ adjustmentCm: -60, lockEnabled: false });
  assert.equal(preview.lockEnabled, false);
  assert.equal(preview.adjustmentCm, -60);
  assert.equal(preview.echoClamped, true);
  assert.equal(preview.effectiveHeightCm, 149);
  assert.equal(preview.applied, false);
  assert.equal(preview.appliedHeightCm, 165);
  assert.equal(preview.applicationStatus, "idle");
  assert.equal(env.game.refreshCalls().length, 1, "unlock removes the applied Echo item once");
  assert.equal(env.game.syncCalls(), 1, "unlock syncs the removal once");
  assert.equal(env.game.itemUpdateCalls().length, 1);
  assert.equal(env.game.player.Appearance.some(item => item.Asset.Group.Name === ECHO_GROUP), false);
  assert.equal(env.game.player.HeightRatio, 0.95);
  env.game.resetCounts();
  const previewRepeat = env.commands.get("puppetSize.set").handler({ adjustmentCm: -60, lockEnabled: false });
  assert.equal(previewRepeat.applied, false);
  assert.equal(env.game.refreshCalls().length, 0, "repeat unlocked selection does no work");
  assert.equal(env.game.syncCalls(), 0);

  env.game.resetCounts();
  const zero = env.commands.get("puppetSize.set").handler({ adjustmentCm: 0, lockEnabled: true });
  assert.equal(zero.lockEnabled, true);
  assert.equal(zero.applied, true);
  assert.equal(zero.applicationStatus, "applied");
  assert.equal(env.game.player.HeightRatio, 0.95);

  const cleared = env.commands.get("puppetSize.clear").handler();
  assert.equal(cleared.adjustmentCm, 0);
  assert.equal(cleared.lockEnabled, false);
  assert.equal(cleared.applied, false);
  assert.equal(env.game.player.HeightRatio, 0.95);
  cleanup();
  assert.equal(env.commands.size, 0);
  assert.equal(env.presence(), null);
  assert.equal(env.game.hookCount(), 0, "cleanup removes the render hook");

  // Missing Mod SDK / helper dependencies fail registration cleanly.
  const noSdk = createExecutorHarness({ modApi: false });
  assert.throws(() => noSdk.register(), /Mod SDK is unavailable/);
  const noShared = createExecutorHarness({ loadShared: false });
  assert.equal(noShared.module, null);
  const noBc = createExecutorHarness({ loadBC: false });
  assert.throws(() => noBc.register(), /helper is unavailable/);

  // Echo missing: command returns an explicit unavailable snapshot, no local illusion.
  const noEchoEnv = createExecutorHarness({ echoEnabled: false });
  const noEchoCleanup = noEchoEnv.register();
  const unavailable = noEchoEnv.commands.get("puppetSize.set").handler({ adjustmentCm: -40, lockEnabled: true });
  assert.equal(unavailable.lockEnabled, true);
  assert.equal(unavailable.supported, false);
  assert.equal(unavailable.echoAvailable, false);
  assert.equal(unavailable.applied, false);
  assert.equal(unavailable.applicationStatus, "unavailable");
  assert.match(unavailable.echoReason, /Echo/);
  assert.equal(noEchoEnv.game.hookCount(), 0);
  assert.equal(noEchoEnv.game.player.HeightRatio, 0.95);
  assert.equal(noEchoEnv.game.player.Appearance.some(item => item.Asset.Group.Name === ECHO_GROUP), false);
  noEchoEnv.game.resetCounts();
  noEchoEnv.game.setEchoEnabled(true);
  // The next explicit get reconciles the persisted/locked selection once Echo is ready.
  const reconciled = noEchoEnv.commands.get("puppetSize.get").handler();
  assert.equal(reconciled.echoAvailable, true);
  assert.equal(reconciled.applied, true);
  assert.equal(reconciled.applicationStatus, "applied");
  assert.equal(noEchoEnv.game.player.HeightRatio, 0.87);
  assert.equal(noEchoEnv.game.player.Appearance.find(item => item.Asset.Group.Name === ECHO_GROUP).Asset.Name, "身高减40cm");
  assert.equal(noEchoEnv.game.syncCalls(), 1);
  noEchoCleanup();

  // Late Echo load on an unlocked client: an explicit get arms the receiver
  // render hook without needing a lock or any appearance write.
  const lateEnv = createExecutorHarness({ echoEnabled: false });
  const lateCleanup = lateEnv.register();
  assert.equal(lateEnv.game.hookCount(), 0);
  lateEnv.game.setEchoEnabled(true);
  lateEnv.game.resetCounts();
  const lateGet = lateEnv.commands.get("puppetSize.get").handler();
  assert.equal(lateGet.echoAvailable, true);
  assert.equal(lateGet.hookActive, true);
  assert.equal(lateEnv.game.hookCount(), 1, "late Echo load gets the receiver hook on get");
  assert.equal(lateEnv.game.syncCalls(), 0, "arming an unlocked receiver sends nothing");
  assert.equal(lateEnv.game.player.HeightRatio, 0.95);
  lateCleanup();

  // Missing BC API rejects lock commands and reports unsupported.
  const missingApi = createExecutorHarness();
  delete missingApi.window.CharacterAppearanceSetHeightModifiers;
  const missingCleanup = missingApi.register();
  assert.throws(() => missingApi.commands.get("puppetSize.set").handler({ adjustmentCm: -40, lockEnabled: true }),
    /height controls are unavailable/);
  assert.equal(missingApi.commands.get("puppetSize.get").handler().supported, false);
  assert.equal(missingApi.game.player.HeightRatio, 0.95);
  missingCleanup();
});

test("executor rolls back failed applies and persists/restores lock, preview and cleanup", async () => {
  const env = createCoreEnv();
  assert.equal(env.installed.length, 1);
  assert.equal(env.installed[0].installed, true, JSON.stringify(env.installed[0]));
  assert.equal(env.game.player.HeightRatio, 0.95, "fresh runtime has native height");
  assert.equal(env.game.hookCount(), 1, "Echo-capable runtime has one receiver hook");
  assert.equal(env.game.player.Appearance.some(item => item.Asset.Group.Name === ECHO_GROUP), false);

  const malformed = await env.send({
    requestId: "req-bad", command: "puppetSize.set", controlId: "puppet-size",
    controlRevision: 1, operationId: "op-bad", payload: { adjustmentCm: 15, lockEnabled: false }
  });
  assert.equal(malformed.status, "error");
  assert.equal(env.game.player.HeightRatio, 0.95);

  const locked = await env.send({
    requestId: "req-lock", command: "puppetSize.set", controlId: "puppet-size",
    controlRevision: 1, operationId: "op-lock", payload: { adjustmentCm: -40, lockEnabled: true }
  });
  assert.equal(locked.status, "ok", JSON.stringify(locked.error));
  assert.equal(locked.result.adjustmentCm, -40);
  assert.equal(locked.result.lockEnabled, true);
  assert.equal(locked.result.targetRatio, 0.87);
  assert.equal(locked.result.effectiveHeightCm, 149);
  assert.equal(locked.result.applied, true);
  assert.equal(locked.result.synchronised, true);
  assert.equal(env.game.player.HeightRatio, 0.87);
  assert.equal(env.game.player.Appearance.find(item => item.Asset.Group.Name === ECHO_GROUP).Asset.Name, "身高减40cm");
  assert.equal(env.game.hookCount(), 1);
  assert.equal(env.game.syncCalls(), 1);
  assert.equal(env.game.itemUpdateCalls().length, 1);
  assert.equal(env.store.getImposedControl("1", "puppet-size").enabled, true);
  const presenceIndex = env.sent.findIndex(packet => packet.kind === "presence" && packet.metadata && packet.metadata.puppetSize);
  const responseIndex = env.sent.findIndex(packet => packet.kind === "response" && packet.requestId === "req-lock");
  assert.ok(presenceIndex >= 0 && responseIndex >= 0 && responseIndex < presenceIndex);
  const savedSettings = env.extensionSettings();
  env.stop();
  assert.equal(env.game.hookCount(), 0, "stopping removes the render hook");
  assert.equal(env.game.player.Appearance.some(item => item.Asset.Group.Name === ECHO_GROUP), false,
    "stopping restores appearance");

  const reloaded = createCoreEnv({ initialExtensionSettings: savedSettings });
  assert.equal(reloaded.game.hookCount(), 1);
  assert.equal(reloaded.game.player.Appearance.some(item => item.Asset.Group.Name === ECHO_GROUP), false);
  const restored = await reloaded.puppet.restorePersistedCommands();
  assert.ok(restored.includes("puppet-size"), "enabled lock is restored");
  assert.equal(reloaded.game.player.HeightRatio, 0.87);
  assert.equal(reloaded.game.player.Appearance.find(item => item.Asset.Group.Name === ECHO_GROUP).Asset.Name, "身高减40cm");
  assert.equal(reloaded.game.hookCount(), 1, "restore reuses the one render hook");
  const reopen = await reloaded.send({
    requestId: "req-reopen", command: "puppetSize.get", payload: {}, controlRevision: 1
  });
  assert.equal(reopen.status, "ok");
  assert.equal(reopen.result.adjustmentCm, -40);
  assert.equal(reopen.result.effectiveHeightCm, 149);
  assert.equal(reopen.result.applied, true);

  const record = reloaded.store.getImposedControl("1", "puppet-size");
  const unlocked = await reloaded.send({
    requestId: "req-unlock", command: "puppetSize.set", controlId: "puppet-size",
    controlRevision: record.revision + 1, operationId: "op-unlock",
    payload: { adjustmentCm: 30, lockEnabled: false }
  });
  assert.equal(unlocked.status, "ok", JSON.stringify(unlocked.error));
  assert.equal(unlocked.result.lockEnabled, false);
  assert.equal(unlocked.result.adjustmentCm, 30);
  assert.equal(unlocked.result.effectiveHeightCm, 177, "unlocked selection previews 0.95 + 0.06");
  assert.equal(unlocked.result.applied, false);
  assert.equal(unlocked.result.appliedHeightCm, 165);
  assert.equal(reloaded.game.player.HeightRatio, 0.95);
  assert.equal(reloaded.game.player.Appearance.some(item => item.Asset.Group.Name === ECHO_GROUP), false);
  assert.equal(reloaded.game.hookCount(), 1);
  const unlockedRecord = reloaded.store.getImposedControl("1", "puppet-size");
  assert.equal(unlockedRecord.enabled, false);
  const savedUnlocked = reloaded.extensionSettings();
  reloaded.stop();

  const afterUnlockReload = createCoreEnv({ initialExtensionSettings: savedUnlocked });
  const restoredAfterUnlock = await afterUnlockReload.puppet.restorePersistedCommands();
  assert.equal(restoredAfterUnlock.includes("puppet-size"), false, "disabled lock is not restored");
  assert.equal(afterUnlockReload.game.player.HeightRatio, 0.95);
  assert.equal(afterUnlockReload.game.player.Appearance.some(item => item.Asset.Group.Name === ECHO_GROUP), false);
  const previewRestore = await afterUnlockReload.send({
    requestId: "req-preview", command: "puppetSize.get", payload: {}, controlRevision: 1
  });
  assert.equal(previewRestore.status, "ok");
  assert.equal(previewRestore.result.adjustmentCm, 30, "unlocked selection is restored as preview");
  assert.equal(previewRestore.result.lockEnabled, false);
  assert.equal(previewRestore.result.applied, false);
  assert.equal(previewRestore.result.effectiveHeightCm, 177);
  assert.equal(afterUnlockReload.game.player.HeightRatio, 0.95);
  afterUnlockReload.stop();

  // Runtime failure rolls back state and appearance.
  const failEnv = createExecutorHarness();
  const failCleanup = failEnv.register();
  failEnv.commands.get("puppetSize.set").handler({ adjustmentCm: -40, lockEnabled: true });
  assert.equal(failEnv.game.player.HeightRatio, 0.87);
  failEnv.game.setSyncError(new Error("sync failed"));
  assert.throws(() => failEnv.commands.get("puppetSize.set").handler({ adjustmentCm: 20, lockEnabled: true }),
    /previous appearance was restored/);
  assert.equal(failEnv.commands.get("puppetSize.get").handler().adjustmentCm, -40, "failed apply keeps confirmed target");
  assert.equal(failEnv.commands.get("puppetSize.get").handler().effectiveHeightCm, 149);
  assert.equal(failEnv.game.player.HeightRatio, 0.87, "previous visual height is restored");
  assert.equal(failEnv.game.player.Appearance.find(item => item.Asset.Group.Name === ECHO_GROUP).Asset.Name, "身高减40cm");
  failEnv.game.setSyncError(null);
  const next = failEnv.commands.get("puppetSize.set").handler({ adjustmentCm: 20, lockEnabled: true });
  assert.equal(next.adjustmentCm, 20);
  assert.equal(failEnv.game.player.HeightRatio, 0.99);
  failCleanup();

  // Role-swap/reset cleanup restores native appearance and tombstones the record.
  const resetEnv = createCoreEnv();
  const resetLock = await resetEnv.send({
    requestId: "req-lock-2", command: "puppetSize.set", controlId: "puppet-size",
    controlRevision: 1, operationId: "op-lock-2", payload: { adjustmentCm: -60, lockEnabled: true }
  });
  assert.equal(resetLock.status, "ok");
  assert.equal(resetEnv.game.player.HeightRatio, 0.87, "-60 cm clamps to stock Echo -40 cm");
  assert.equal(resetEnv.game.player.Appearance.find(item => item.Asset.Group.Name === ECHO_GROUP).Asset.Name, "身高减40cm");
  const didReset = await resetEnv.puppet.resetControlsForRoleSwap({
    previousPuppeteerId: "1", transactionId: "tx-size-reset", reason: "test-reset"
  });
  assert.equal(didReset.ok, true, JSON.stringify(didReset));
  assert.ok(didReset.reset.includes("puppet-size"));
  assert.equal(resetEnv.game.player.HeightRatio, 0.95);
  assert.equal(resetEnv.game.player.Appearance.some(item => item.Asset.Group.Name === ECHO_GROUP), false);
  assert.equal(resetEnv.game.hookCount(), 1, "receiver hook remains while runtime lives");
  const tombstone = resetEnv.store.getImposedControl("1", "puppet-size");
  assert.equal(tombstone.enabled, false);
  assert.equal(tombstone.status, "disabled");
  const afterReset = await resetEnv.send({
    requestId: "req-after-reset", command: "puppetSize.get", payload: {}
  });
  assert.equal(afterReset.status, "ok");
  assert.equal(afterReset.result.adjustmentCm, 0);
  assert.equal(afterReset.result.lockEnabled, false);
  assert.equal(afterReset.result.applied, false);
  resetEnv.stop();
});

test("Control-State, catalogue, Activity-Log and Active features recognise puppet-size", () => {
  const window = { console: silentConsole };
  window.window = window;
  const context = vm.createContext({
    window, console: silentConsole, Date, Math, JSON, Object, Array, Number, String, Boolean,
    RegExp, Map, Set, Promise
  });
  for (const file of [
    "Core/Control-Catalogue.js", "Core/Control-State.js", "Core/Activity-Log.js",
    "Features/Mini-Controls-Shared.js", "Features/Active-Model.js", "Features/Active-Actions.js"
  ]) {
    vm.runInContext(requireSource(file), context, { filename: file });
  }
  const catalogue = window.PuppetClientControlCatalogue;
  const entry = catalogue.at(-1);
  assert.equal(entry.id, "puppet-size");
  assert.equal(entry.title, "Puppet Size");
  const Controls = window.PuppetClientControls;
  for (const action of ["set", "clear", "get"]) {
    const spec = Controls.classifyCommand("puppetSize." + action);
    assert.equal(spec.controlId, "puppet-size");
    assert.equal(spec.action, action);
    assert.equal(spec.persistent, action !== "get");
  }
  assert.equal(Controls.effectiveEnabled("puppet-size", { adjustmentCm: -40, lockEnabled: true }, "set"), true);
  assert.equal(Controls.effectiveEnabled("puppet-size", { adjustmentCm: 0, lockEnabled: true }, "set"), true);
  assert.equal(Controls.effectiveEnabled("puppet-size", { adjustmentCm: -40, lockEnabled: false }, "set"), false);
  assert.equal(window.PuppetClientActivityLog.controlLabel("puppetSize.set"), "Puppet Size");
  const Active = window.PuppetClientActiveModel;
  const peer = { id: "2", label: "Puppet", bonded: true, metadata: {} };
  const snap = state => ({ peer, record: null, state, confirmedState: null, draft: null });
  assert.equal(Active.isActive("puppet-size", snap({ adjustmentCm: -40, lockEnabled: true })), true);
  assert.equal(Active.isActive("puppet-size", snap({ adjustmentCm: -40, lockEnabled: false })), false);
  assert.equal(Active.isActive("puppet-size", {
    peer: { ...peer, metadata: { puppetSize: { lockEnabled: true, adjustmentCm: -40 } } },
    record: null, state: null, confirmedState: null, draft: null
  }), true);
  const plan = window.PuppetClientActiveActions.planDisable("puppet-size", snap({ adjustmentCm: -40, lockEnabled: true }));
  assert.equal(plan.command, "puppetSize.set");
  assert.deepEqual(plain(plan.payload), { adjustmentCm: 0, lockEnabled: false });
});

test("runtime is event-driven and lightweight with no polling, loops or unsafe overrides", () => {
  const runtimeSources = [
    [FILES.shared, requireSource(FILES.shared)],
    [FILES.bc, requireSource(FILES.bc)],
    [FILES.executor, requireSource(FILES.executor)]
  ];
  for (const [file, source] of runtimeSources) {
    assert.equal(/\bsetInterval\s*\(/.test(source), false, file + " must not poll");
    assert.equal(/\bsetTimeout\s*\(/.test(source), false, file + " must not schedule timers");
    assert.equal(/\brequestAnimationFrame\s*\(/.test(source), false, file + " must not use rAF");
    assert.equal(/\bMutationObserver\b/.test(source), false, file + " must not observe the DOM");
    assert.equal(/\baddEventListener\s*\(/.test(source), false, file + " must not attach DOM listeners");
    assert.equal(/\bServerSend\s*\(/.test(source), false, file + " must not send raw packets");
    assert.equal(/\bfetch\s*\(|\bXMLHttpRequest\b|\bWebSocket\b/.test(source), false, file + " must not open network requests");
    assert.equal(/\brequire\s*\(/.test(source), false, file + " introduces no dependencies");
    assert.equal(/\.HeightModifier\s*=(?!=)/.test(source), false, file + " must not change HeightModifier");
    assert.equal(/\.HeightRatioProportion\s*=(?!=)/.test(source), false, file + " must not change HeightRatioProportion");
    assert.equal(/\bCharacterAppearanceSetHeightModifiers\s*=(?!=)/.test(source), false, file + " must not replace BC functions");
    assert.equal(/\bCharacterRefresh\s*=(?!=)/.test(source), false, file + " must not replace CharacterRefresh");
    assert.equal(/hookFunction\(\s*["']CharacterAppearanceGetCurrentValue["']/.test(source), false,
      file + " must not reuse Echo's dead CharacterAppearanceGetCurrentValue hook");
  }
  const bcSource = requireSource(FILES.bc);
  assert.ok(bcSource.includes('"CharacterAppearanceSetHeightModifiers"'), "hooks the current BC appearance function");
  assert.match(bcSource, /HOOK_PRIORITY\s*=\s*1000\b/);
  assert.ok(bcSource.includes('"额外身高_Luzi"') || bcSource.includes("ECHO_GROUP"));
  const controlSource = requireSource(FILES.control);
  assert.equal(/\bsetInterval\s*\(|\brequestAnimationFrame\s*\(|\bMutationObserver\b/.test(controlSource), false,
    "UI must not poll, loop or observe");
  assert.equal(/\binnerHTML\b|\b(?:eval|new Function)\s*\(/.test(controlSource), false,
    "UI must not inject HTML or evaluate strings");

  // Idle work and bounded update counts.
  const env = createBCEnv();
  const bc = env.bcFactory.create();
  bc.apply({ adjustmentCm: -40, lockEnabled: true });
  env.game.resetCounts();
  for (let i = 0; i < 5; i += 1) bc.apply({ adjustmentCm: -40, lockEnabled: true });
  assert.equal(env.game.refreshCalls().length, 0, "identical applies cause no work");
  assert.equal(env.game.syncCalls(), 0);
  assert.equal(env.game.writeCalls().length, 0);
  assert.equal(env.game.hookCount(), 1);
  for (let i = 0; i < 20; i += 1) env.window.CharacterRefresh(env.game.player, false, false);
  assert.equal(env.game.hookCount(), 1, "natural refreshes never add hooks");
  assert.equal(env.game.player.HeightRatio, 0.87);
  for (let i = 0; i < 20; i += 1) env.window.CharacterRefresh(env.game.other, false, false);
  assert.equal(env.game.other.HeightRatio, 0.98, "unrelated characters are untouched");
  bc.clear();
  assert.equal(env.game.player.HeightRatio, 0.95);
  env.game.resetCounts();
  for (let i = 0; i < 10; i += 1) env.window.CharacterRefresh(env.game.player, false, false);
  assert.equal(env.game.player.HeightRatio, 0.95, "unlocked character stays at native height");
  assert.equal(env.game.syncCalls(), 0, "natural refreshes never send Puppet Size updates");
});
