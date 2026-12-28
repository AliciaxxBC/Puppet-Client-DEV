"use strict";

// Focused Task 54 coverage for Puppet Size: the 24 custom hidden height
// assets (-150..+80 cm), authoritative mapping/calculation, BC registration
// lifecycle and appearance adapter, independent lock/reset semantics,
// executor commands, persistence/restore, rollback and static safety guards.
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

const ASSET_FAMILY = "Female3DCG";
const ASSET_GROUP = "PuppetClient_Height";
const ECHO_GROUP = "额外身高_Luzi";
const ECHO_STEP_ITEMS = Object.freeze({
  "-40": "身高减40cm", "-30": "身高减30cm", "-20": "身高减20cm", "-10": "身高减10cm",
  "10": "身高加10cm", "20": "身高加20cm", "30": "身高加30cm", "40": "身高加40cm"
});
const ALL_CM = [];
for (let cm = -150; cm <= 80; cm += 10) ALL_CM.push(cm);

const FILES = Object.freeze({
  shared: "Features/Puppet-Size-Shared.js",
  bc: "Features/Puppet-Size-BC.js",
  executor: "Features/Executors/Puppet-Size.js",
  control: "Features/Controls/Puppet-Size.js"
});

async function flush(count = 20) {
  for (let i = 0; i < count; i += 1) await new Promise(resolve => setImmediate(resolve));
}

function requireSource(relative) {
  const source = read(relative);
  assert.ok(source, "missing source file: " + relative);
  return source;
}

function expectedAssetName(cm) {
  if (cm < 0) return "PuppetClient_Height_M" + Math.abs(cm);
  if (cm > 0) return "PuppetClient_Height_P" + cm;
  return "PuppetClient_Height_0";
}

function round6(value) {
  const rounded = Math.round(value * 1000000) / 1000000;
  return Object.is(rounded, -0) || rounded === 0 ? 0 : rounded;
}

function heightFromRatio(ratio) {
  const rounded = Math.round((155 + (ratio - 0.90) * 200) * 10) / 10;
  return Object.is(rounded, -0) || rounded === 0 ? 0 : rounded;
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
  let writeCalls = [];
  let removeCalls = [];
  let addGroupCalls = 0;
  let addAssetCalls = [];
  let addGroupDefs = [];
  let addAssetDefs = [];
  let currentAsset = options.assetName === undefined ? "H0950" : options.assetName;
  let currentZoom = options.zoom === undefined ? 0.95 : options.zoom;
  let forceFullHeight = options.forceFullHeight === true;
  let refreshError = null;
  let syncError = null;
  let updateError = null;
  let writeError = null;
  let removeError = null;

  const groups = new Map();
  const catalog = new Map();
  const liveGroups = [];
  const liveAssets = [];
  const keyFor = (group, name) => String(group) + "/" + String(name);

  function makeGroup(name, def = {}, family = ASSET_FAMILY) {
    return {
      Family: family,
      Name: name,
      Description: name,
      Asset: [],
      Category: def.Category == null ? "Appearance" : def.Category,
      IsDefault: def.Default == null ? true : def.Default,
      AllowNone: def.AllowNone == null ? true : def.AllowNone,
      AllowCustomize: def.AllowCustomize == null ? true : def.AllowCustomize,
      Random: def.Random == null ? true : def.Random,
      Clothing: def.Clothing == null ? false : def.Clothing,
      BodyCosplay: def.BodyCosplay == null ? false : def.BodyCosplay
    };
  }

  function registerLiveAsset(group, assetDef, family = ASSET_FAMILY) {
    const asset = {
      Name: assetDef.Name,
      Group: group,
      Visible: assetDef.Visible == null ? true : assetDef.Visible,
      Random: assetDef.Random == null ? true : assetDef.Random,
      Value: assetDef.Value == null ? 0 : assetDef.Value,
      AllowLock: assetDef.AllowLock === true,
      ZoomModifier: Math.max(0.9, Math.min(1.0, assetDef.Zoom == null ? 1 : assetDef.Zoom)),
      Difficulty: assetDef.Difficulty == null ? 0 : assetDef.Difficulty,
      DefaultColor: Array.isArray(assetDef.DefaultColor) ? assetDef.DefaultColor.slice() : [],
      Layer: Array.isArray(assetDef.Layer) ? assetDef.Layer.slice() : []
    };
    group.Asset.push(asset);
    liveAssets.push(asset);
    catalog.set(keyFor(group.Name, asset.Name), asset);
    return asset;
  }

  function loadBuiltIns() {
    // Mimics current BC AssetLoadAll: clears the live arrays, rebuilds built-in
    // groups/assets, but leaves AssetGroupMap/AssetMap untouched (stale entries
    // for custom groups remain visible through AssetGet/AssetGroupGet).
    liveGroups.length = 0;
    liveAssets.length = 0;
    const heightGroup = makeGroup("Height", { Category: "Appearance", Default: true });
    groups.set("Height", heightGroup);
    liveGroups.push(heightGroup);
    for (let value = 900; value <= 1000; value += 10) {
      registerLiveAsset(heightGroup, {
        Name: "H" + String(value).padStart(4, "0"),
        Zoom: value / 1000
      });
    }
  }

  function AssetGroupAdd(family, groupDef) {
    if (options.registrationFailure === true) throw new Error("simulated registration failure");
    const name = groupDef && typeof groupDef.Group === "string" ? groupDef.Group : null;
    if (!name) throw new Error("missing group name");
    addGroupCalls += 1;
    addGroupDefs.push(plain(groupDef));
    const group = makeGroup(name, groupDef, family);
    groups.set(name, group);
    liveGroups.push(group);
    return group;
  }

  function AssetAdd(group, assetDef, extendedConfig, groupDef) {
    if (options.registrationFailure === true) throw new Error("simulated registration failure");
    if (!groupDef || groupDef.Group !== (group && group.Name)) {
      throw new Error("Missing group definition object for " + (assetDef && assetDef.Name));
    }
    if (!liveGroups.includes(group)) throw new Error("AssetAdd called with a non-live group");
    addAssetCalls.push(group.Name + "/" + assetDef.Name);
    addAssetDefs.push(plain(assetDef));
    return registerLiveAsset(group, assetDef, group.Family);
  }

  function seedForeignGroup() {
    const groupDef = { Group: ASSET_GROUP, Category: "Appearance", Default: false, Random: false, Asset: [] };
    const group = AssetGroupAdd(ASSET_FAMILY, groupDef);
    registerLiveAsset(group, { Name: "ForeignHeightItem", Visible: false, Random: false });
    return group;
  }

  function AssetGet(family, group, name) {
    return catalog.get(keyFor(group, name)) || null;
  }

  function AssetGroupGet(family, group) {
    return groups.get(group) || null;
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

  function makeHeightItem(assetName, zoom) {
    if (!assetName) return null;
    const base = AssetGet(ASSET_FAMILY, "Height", assetName);
    const asset = base ? { ...base, ZoomModifier: zoom } : {
      Name: assetName,
      Group: { Name: "Height", Family: ASSET_FAMILY },
      ZoomModifier: zoom,
      Difficulty: 0
    };
    return { Asset: asset, Group: "Height", Color: [], Property: {}, Difficulty: 0 };
  }

  function rebuildPlayerHeight() {
    const extras = (player.Appearance || []).filter(item =>
      item && item.Asset && item.Asset.Group && item.Asset.Group.Name !== "Height");
    const height = makeHeightItem(currentAsset, currentZoom);
    player.Appearance = (height ? [height] : []).concat(extras);
    player.VisualSettings = { ForceFullHeight: forceFullHeight === true };
  }

  function findItem(character, group) {
    if (!character || !Array.isArray(character.Appearance)) return null;
    return character.Appearance.find(item =>
      item && item.Asset && item.Asset.Group && item.Asset.Group.Name === group) || null;
  }

  function removeItem(character, group) {
    if (!character || !Array.isArray(character.Appearance)) return false;
    const before = character.Appearance.length;
    character.Appearance = character.Appearance.filter(item =>
      !(item && item.Asset && item.Asset.Group && item.Asset.Group.Name === group));
    return character.Appearance.length !== before;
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

  function baseModifier(character) {
    if (!character) return;
    const viewerForce = player && player.VisualSettings && player.VisualSettings.ForceFullHeight === true;
    const ownForce = character.VisualSettings && character.VisualSettings.ForceFullHeight === true;
    if (viewerForce || ownForce) {
      character.HeightRatio = 1;
      return;
    }
    const item = findItem(character, "Height");
    const zoom = item && item.Asset ? Number(item.Asset.ZoomModifier) : 1;
    character.HeightRatio = Math.max(0, Math.min(1, Number.isFinite(zoom) ? zoom : 1));
  }

  function CharacterAppearanceSetHeightModifiers(character) {
    baseModifier(character);
  }

  function CharacterRefresh(character, push, refreshDialog) {
    if (refreshError) throw refreshError;
    refreshCalls.push(character);
    runHook("CharacterAppearanceSetHeightModifiers", [character], () => baseModifier(character));
  }

  function InventoryWear(character, name, group, color, difficulty, property, extended, refresh) {
    if (writeError) throw writeError;
    const asset = AssetGet(ASSET_FAMILY, group, name);
    if (!asset) return null;
    removeItem(character, group);
    const item = {
      Asset: asset,
      Group: group,
      Color: Array.isArray(color) ? color.slice() : [],
      Property: property && typeof property === "object" ? property : {},
      Difficulty: (Number(asset.Difficulty) || 0) + (Number.isFinite(difficulty) ? difficulty : 0)
    };
    character.Appearance.push(item);
    writeCalls.push({ character, group, assetName: name });
    if (refresh === true) CharacterRefresh(character, true, false);
    return item;
  }

  function InventoryRemove(character, group, refresh) {
    if (removeError) throw removeError;
    const removed = removeItem(character, group);
    removeCalls.push({ character, group, removed });
    if (refresh === true) CharacterRefresh(character, true, false);
    return removed;
  }

  function CharacterAppearanceSetItem(character, group, asset, options2) {
    if (asset == null) {
      removeItem(character, group);
      return null;
    }
    removeItem(character, group);
    const item = {
      Asset: asset,
      Group: group,
      Color: options2 && Array.isArray(options2.color) ? options2.color.slice() : [],
      Property: {},
      Difficulty: (Number(asset.Difficulty) || 0) +
        (options2 && Number.isFinite(options2.difficultyFactor) ? options2.difficultyFactor : 0)
    };
    character.Appearance.push(item);
    return item;
  }

  function InventoryGet(character, group) {
    return findItem(character, group);
  }

  const modApi = options.modApi === false ? null : {
    hookFunction(name, priority, callback) {
      if (options.hookFailure === true && name === "CharacterAppearanceSetHeightModifiers") {
        throw new Error("simulated height hook failure");
      }
      const id = ++hookSeq;
      const entry = { id, name, priority, callback };
      const list = hooks.get(name) || [];
      list.push(entry);
      hooks.set(name, list);
      hookInstalls.push({ id, name, priority });
      return () => {
        const current = hooks.get(name) || [];
        hooks.set(name, current.filter(item => item.id !== id));
      };
    }
  };

  const game = {
    player,
    other,
    liveGroups,
    liveAssets,
    groups,
    catalog,
    hooks,
    modApi,
    hookInstalls,
    AssetGroupAdd,
    AssetAdd,
    AssetGet,
    AssetGroupGet,
    AssetLoadAll() {
      return runHook("AssetLoadAll", [], () => loadBuiltIns());
    },
    makeGroup,
    registerLiveAsset,
    loadBuiltIns,
    seedForeignGroup,
    CharacterAppearanceSetHeightModifiers,
    CharacterRefresh,
    InventoryWear,
    InventoryRemove,
    CharacterAppearanceSetItem,
    InventoryGet,
    ServerPlayerAppearanceSync() {
      if (syncError) throw syncError;
      syncCalls += 1;
    },
    ChatRoomCharacterItemUpdate(character, group) {
      if (updateError) throw updateError;
      itemUpdateCalls.push({ character, group });
    },
    findItem,
    render(character) {
      return runHook("CharacterAppearanceSetHeightModifiers", [character], () => baseModifier(character));
    },
    refreshPlayerHeight: rebuildPlayerHeight,
    attachItem(character, groupName, assetName, extra = {}) {
      const asset = AssetGet(ASSET_FAMILY, groupName, assetName) || {
        Name: assetName,
        Group: { Name: groupName, Family: ASSET_FAMILY },
        Difficulty: 0
      };
      removeItem(character, groupName);
      const item = {
        Asset: asset,
        Group: groupName,
        Color: Array.isArray(extra.color) ? extra.color.slice() : [],
        Property: extra.property === undefined ? {} : plain(extra.property),
        Difficulty: Number.isFinite(extra.difficulty) ? extra.difficulty : 0
      };
      character.Appearance.push(item);
      return item;
    },
    attachPCItem(character, assetName, extra) {
      return game.attachItem(character, ASSET_GROUP, assetName, extra);
    },
    setHeight(assetName, zoom) {
      currentAsset = assetName;
      currentZoom = zoom;
      rebuildPlayerHeight();
    },
    setForceFullHeight(value) {
      forceFullHeight = value === true;
      rebuildPlayerHeight();
    },
    setRefreshError(error) { refreshError = error || null; },
    setSyncError(error) { syncError = error || null; },
    setUpdateError(error) { updateError = error || null; },
    setWriteError(error) { writeError = error || null; },
    setRemoveError(error) { removeError = error || null; },
    resetCounts() {
      refreshCalls = [];
      syncCalls = 0;
      itemUpdateCalls = [];
      writeCalls = [];
      removeCalls = [];
    },
    refreshCalls: () => refreshCalls,
    syncCalls: () => syncCalls,
    itemUpdateCalls: () => itemUpdateCalls,
    writeCalls: () => writeCalls,
    removeCalls: () => removeCalls,
    hookCount(name) {
      if (name) return (hooks.get(name) || []).length;
      return [...hooks.values()].reduce((sum, list) => sum + list.length, 0);
    },
    hookList(name) {
      return (hooks.get(name) || []).slice();
    },
    addGroupCalls: () => addGroupCalls,
    addAssetCalls: () => addAssetCalls.slice(),
    addGroupDefs: () => addGroupDefs.slice(),
    addAssetDefs: () => addAssetDefs.slice(),
    runHook
  };

  if (options.lateBaseLoad !== true) loadBuiltIns();
  rebuildPlayerHeight();
  player.HeightRatio = forceFullHeight ? 1 : currentZoom;
  other.Appearance = [makeHeightItem("H0980", 0.98)];
  other.HeightRatio = 0.98;

  if (options.foreignGroup === true) seedForeignGroup();

  return game;
}

function attachGame(window, game) {
  window.Player = game.player;
  window.Character = [game.player, game.other];
  window.AssetGroup = game.liveGroups;
  window.Asset = game.liveAssets;
  window.AssetGet = game.AssetGet;
  window.AssetGroupGet = game.AssetGroupGet;
  window.AssetGroupAdd = game.AssetGroupAdd;
  window.AssetAdd = game.AssetAdd;
  window.AssetLoadAll = game.AssetLoadAll;
  window.CharacterAppearanceSetHeightModifiers = game.CharacterAppearanceSetHeightModifiers;
  window.CharacterRefresh = game.CharacterRefresh;
  window.InventoryWear = game.InventoryWear;
  window.InventoryRemove = game.InventoryRemove;
  window.CharacterAppearanceSetItem = game.CharacterAppearanceSetItem;
  window.InventoryGet = game.InventoryGet;
  window.ServerPlayerAppearanceSync = game.ServerPlayerAppearanceSync;
  window.ChatRoomCharacterItemUpdate = game.ChatRoomCharacterItemUpdate;
  window.PuppetClientModSDK = game.modApi ? { api: game.modApi } : null;
}

function createBCEnv(options = {}) {
  const game = createMockBC(options);
  const window = {
    console: silentConsole,
    Date, Math, JSON, Object, Array, Number, String, Boolean, RegExp, Map, Set, Promise
  };
  window.window = window;
  attachGame(window, game);
  if (typeof options.beforeBC === "function") options.beforeBC(window, game);
  const context = vm.createContext({
    window, console: silentConsole, Date, Math, JSON, Object, Array, Number, String, Boolean,
    RegExp, Map, Set, Promise
  });
  vm.runInContext(requireSource(FILES.shared), context, { filename: FILES.shared });
  vm.runInContext(requireSource(FILES.bc), context, { filename: FILES.bc });
  assert.ok(window.PuppetClientPuppetSizeBC, "PuppetClientPuppetSizeBC must be exported");
  return {
    window, context, game, shared: window.PuppetClientPuppetSizeShared,
    bcFactory: window.PuppetClientPuppetSizeBC,
    create(extra) { return window.PuppetClientPuppetSizeBC.create({ modApi: game.modApi, ...(extra || {}) }); }
  };
}

function createExecutorEnv(options = {}) {
  const env = createBCEnv(options);
  const { window, context, game } = env;
  let capturedModule = null;
  window.PuppetClientPuppetFeatures = {
    registerModule(definition) { capturedModule = definition; }
  };
  if (options.noModSdk === true) window.PuppetClientModSDK = null;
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
    ...env,
    commands, puppet, module: capturedModule,
    presence: () => (typeof presenceProvider === "function" ? presenceProvider() : null),
    register() {
      assert.ok(capturedModule, "executor module must register with the composer");
      return capturedModule.register(puppet);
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
    Date, Math, JSON, Object, Array, Number, String, Boolean, RegExp, Map, Set, Promise,
    setTimeout, clearTimeout,
    localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    ServerPlayerExtensionSettingsSync() {}
  };
  window.window = window;
  attachGame(window, game);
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

test("shared model defines 24 unique hidden PC assets and one authoritative mapping", () => {
  const SHARED = loadShared();
  assert.equal(SHARED.MIN_CM, -150);
  assert.equal(SHARED.MAX_CM, 80);
  assert.equal(SHARED.STEP_CM, 10);
  assert.equal(SHARED.RATIO_PER_CM, 0.002);
  assert.equal(SHARED.DISPLAY_RATIO_PER_CM, 0.005);
  assert.equal(SHARED.MIN_VISUAL_RATIO, 0.15);
  assert.equal(SHARED.MAX_VISUAL_RATIO, 2.0);
  assert.equal(SHARED.ASSET_FAMILY, ASSET_FAMILY);
  assert.equal(SHARED.ASSET_GROUP, ASSET_GROUP);
  assert.equal(SHARED.HEIGHT_ASSETS.length, 24);
  assert.equal(SHARED.ASSET_NAMES.length, 24);
  assert.equal(new Set(SHARED.ASSET_NAMES).size, 24, "asset names are unique");

  const names = new Set();
  const echoNames = new Set(Object.values(ECHO_STEP_ITEMS).concat(["缩小地上", "缩小浮空"]));
  SHARED.HEIGHT_ASSETS.forEach((entry, index) => {
    const cm = -150 + index * 10;
    const name = expectedAssetName(cm);
    assert.equal(entry.adjustmentCm, cm);
    assert.equal(entry.assetName, name);
    assert.equal(entry.deltaRatio, round6(cm * 0.002));
    names.add(entry.assetName);
    assert.equal(echoNames.has(entry.assetName), false, "never collides with Echo names");
    assert.equal(SHARED.heightAssetForAdjustment(cm), entry, "value maps to exactly one entry");
    assert.equal(SHARED.adjustmentForHeightAsset(name), cm);
    assert.equal(SHARED.isOwnedHeightAsset(name), true);
    assert.equal(SHARED.isOwnedHeightAsset("身高减40cm"), false);
  });
  assert.equal(SHARED.heightAssetForAdjustment(0).assetName, "PuppetClient_Height_0");
  assert.equal(SHARED.heightAssetForAdjustment(0).deltaRatio, 0);
  for (const invalid of [null, undefined, "10", 5, -160, 85, 0.5, NaN, Infinity]) {
    assert.equal(SHARED.heightAssetForAdjustment(invalid), null, "invalid adjustment: " + String(invalid));
  }
  assert.equal(SHARED.adjustmentForHeightAsset("PuppetClient_Height_Unknown"), null);
  assert.equal(SHARED.adjustmentForHeightAsset(null), null);
  assert.equal(SHARED.ASSET_GROUP === ECHO_GROUP, false, "group is namespaced separately from Echo");

  const definitions = SHARED.createAssetDefinitions();
  assert.equal(definitions.length, 24);
  definitions.forEach((definition, index) => {
    assert.equal(definition.Name, expectedAssetName(-150 + index * 10));
    assert.equal(definition.Visible, false, "hidden from normal appearance drawing");
    assert.equal(definition.Random, false);
    assert.equal(definition.Value, 0, "free asset passes inventory validation");
    assert.equal(definition.AllowLock, false);
    assert.equal(Object.prototype.hasOwnProperty.call(definition, "Zoom"), false);
    assert.equal(Object.prototype.hasOwnProperty.call(definition, "ZoomModifier"), false);
  });
  const groupDef = SHARED.createGroupDefinition();
  assert.equal(groupDef.Group, ASSET_GROUP);
  assert.equal(groupDef.Category, "Appearance");
  assert.equal(groupDef.Default, false);
  assert.equal(groupDef.Random, false);
  assert.equal(groupDef.AllowNone, true);
  assert.equal(groupDef.AllowCustomize, false, "does not appear for ordinary wardrobe customisation");
  assert.equal(groupDef.Clothing, false);
  assert.equal(groupDef.BodyCosplay, false);
  assert.equal(groupDef.Asset.length, 0);
  assert.equal(SHARED.formatAdjustment(-150), "\u2212150 cm");
  assert.equal(SHARED.formatAdjustment(0), "0 cm");
  assert.equal(SHARED.formatAdjustment(80), "+80 cm");
  assert.equal(SHARED.formatHeight(165), "165 cm");
  assert.equal(SHARED.formatScale(0.916), "92%");
});

test("registration registers once at load, recovers from stale BC maps after AssetLoadAll, supports late load and fails closed on conflict/error", () => {
  // Current BC AssetLoadAll resets live arrays but keeps stale map entries;
  // the fast path must validate/repair all 24 live assets, not only one marker.
  const partialEnv = createBCEnv();
  const partial = partialEnv.create();
  const partialGroup = partialEnv.game.groups.get(ASSET_GROUP);
  assert.equal(partialGroup.Asset.length, 24);
  const removed = partialGroup.Asset.pop();
  assert.equal(removed.Name, "PuppetClient_Height_P80");
  const repaired = partial.snapshot();
  assert.equal(repaired.assetsAvailable, true, "missing live asset is detected and re-registered");
  assert.equal(partialGroup.Asset.length, 24, "all 24 live assets are restored");
  assert.equal(partialEnv.game.addAssetCalls().length, 25, "only the missing asset is added again");
  partial.destroy();

  const brokenEnv = createBCEnv();
  const broken = brokenEnv.create();
  brokenEnv.game.groups.get(ASSET_GROUP).Asset.pop();
  brokenEnv.window.AssetAdd = () => { throw new Error("simulated partial repair failure"); };
  const brokenSnapshot = broken.snapshot();
  assert.equal(brokenSnapshot.assetsAvailable, false, "partial catalog fails closed when repair fails");
  assert.equal(brokenSnapshot.supported, false, "partial catalog is not reported as supported");
  assert.throws(() => broken.apply({ adjustmentCm: 80, lockEnabled: true }),
    /height assets are unavailable/, "locked apply at the missing value fails closed");
  broken.destroy();
  // Normal module-load registration.
  const env = createBCEnv();
  const { game } = env;
  assert.equal(game.addGroupCalls(), 1);
  assert.equal(game.addAssetCalls().length, 24);
  const pcGroup = game.groups.get(ASSET_GROUP);
  assert.ok(pcGroup, "PC group registered in AssetGroupMap");
  assert.equal(game.liveGroups.includes(pcGroup), true, "PC group is in live AssetGroup");
  assert.equal(pcGroup.Asset.length, 24);
  assert.equal(pcGroup.AllowCustomize, false);
  assert.equal(pcGroup.IsDefault, false);
  assert.equal(pcGroup.BodyCosplay, false);
  assert.equal(pcGroup.Asset.every(asset => asset.Visible === false && asset.Random === false && asset.Value === 0), true);
  assert.equal(game.addAssetCalls()[0], ASSET_GROUP + "/PuppetClient_Height_M150");
  assert.equal(game.addAssetCalls()[23], ASSET_GROUP + "/PuppetClient_Height_P80");
  assert.equal(game.addGroupDefs()[0].Group, ASSET_GROUP);
  assert.equal(game.addAssetDefs()[0].Visible, false);
  assert.equal(game.addAssetDefs().every(def => def.Zoom === undefined), true, "does not rely on clamped Asset.Zoom");

  const bc = env.create();
  assert.equal(bc.snapshot().assetsAvailable, true);
  assert.equal(bc.snapshot().assetsMode, "puppet-client-assets");
  assert.equal(bc.snapshot().supported, true);
  assert.equal(bc.snapshot().hookActive, true);
  assert.equal(game.hookCount(), 1, "one height render hook");
  assert.equal(game.hookList("CharacterAppearanceSetHeightModifiers")[0].priority, 1000);
  bc.snapshot();
  bc.destroy();
  assert.equal(game.hookCount(), 0, "destroy removes the hook");
  const second = env.create();
  assert.equal(game.addGroupCalls(), 1, "repeated controllers do not re-register the group");
  assert.equal(game.addAssetCalls().length, 24, "repeated controllers do not duplicate assets");
  assert.equal(game.hookCount("CharacterAppearanceSetHeightModifiers"), 1, "one hook per controller");
  second.destroy();

  // Current BC AssetLoadAll clears live arrays but leaves the maps with stale
  // entries. Snapshot must notice the missing live group and re-register.
  const staleGroup = game.groups.get(ASSET_GROUP);
  game.AssetLoadAll();
  assert.equal(game.liveGroups.includes(staleGroup), false, "old PC group left the live array");
  assert.ok(game.AssetGet(ASSET_FAMILY, ASSET_GROUP, "PuppetClient_Height_0"), "stale AssetMap entry remains");
  const recovered = env.create();
  const recoveredSnapshot = recovered.snapshot();
  assert.equal(recoveredSnapshot.assetsAvailable, true, "re-registers into the live catalog");
  const livePCGroup = game.liveGroups.find(group => group.Name === ASSET_GROUP);
  assert.ok(livePCGroup, "a live PC group exists after recovery");
  assert.notEqual(livePCGroup, staleGroup, "re-registration created a new live group");
  assert.equal(game.liveAssets.filter(asset => asset.Group.Name === ASSET_GROUP).length, 24);
  assert.equal(game.AssetGet(ASSET_FAMILY, ASSET_GROUP, "PuppetClient_Height_0").Group, livePCGroup);
  assert.equal(game.addGroupCalls(), 2);
  assert.equal(game.addAssetCalls().length, 48);
  recovered.snapshot();
  env.create();
  assert.equal(game.addGroupCalls(), 2, "recovery is idempotent once live");
  assert.equal(game.addAssetCalls().length, 48);

  // Late BC asset loading: one temporary AssetLoadAll hook registers after
  // built-ins load, then removes itself.
  const late = createBCEnv({ lateBaseLoad: true });
  assert.equal(late.game.liveGroups.length, 0, "no built-in assets at module load");
  assert.equal(late.game.hookCount("AssetLoadAll"), 1, "temporary AssetLoadAll hook installed");
  assert.equal(late.game.addGroupCalls(), 0, "no registration before base assets exist");
  late.game.AssetLoadAll();
  assert.equal(late.game.hookCount("AssetLoadAll"), 0, "temporary hook removes itself");
  assert.equal(late.game.addGroupCalls(), 1);
  assert.equal(late.game.addAssetCalls().length, 24);
  const lateBC = late.create();
  assert.equal(lateBC.snapshot().supported, true);
  assert.equal(lateBC.snapshot().assetsAvailable, true);

  // Existing foreign group with the same namespaced name fails closed.
  const conflict = createBCEnv({ foreignGroup: true });
  assert.equal(conflict.game.addGroupCalls(), 1, "no second group add on conflict");
  assert.equal(conflict.game.addAssetCalls().length, 0, "PC registration adds nothing to the foreign group");
  assert.equal(conflict.game.groups.get(ASSET_GROUP).Asset.length, 1, "foreign group asset is untouched");
  const conflictBC = conflict.create();
  assert.equal(conflictBC.snapshot().assetsAvailable, false);
  assert.match(conflictBC.snapshot().assetsReason, /conflicts with an existing group/);
  assert.equal(conflictBC.snapshot().supported, false);
  assert.equal(conflict.game.hookCount(), 0);
  assert.throws(() => conflictBC.apply({ adjustmentCm: -150, lockEnabled: true }), /height assets are unavailable/);
  assert.equal(conflict.game.player.Appearance.some(item => item.Asset.Group.Name === ASSET_GROUP), false);
  assert.equal(conflict.game.writeCalls().length, 0);
  assert.equal(conflict.game.syncCalls(), 0);
  assert.equal(conflict.game.AssetGet(ASSET_FAMILY, ASSET_GROUP, "ForeignHeightItem").Name, "ForeignHeightItem");

  // AssetAdd/AssetGroupAdd failure fails closed with no hook or local override.
  const failed = createBCEnv({ registrationFailure: true });
  const failedBC = failed.create();
  assert.equal(failedBC.snapshot().assetsAvailable, false);
  assert.equal(failedBC.snapshot().assetsReason, "Puppet Size height assets could not be registered.");
  assert.equal(failedBC.snapshot().supported, false);
  assert.equal(failed.game.hookCount(), 0);
  assert.throws(() => failedBC.apply({ adjustmentCm: 20, lockEnabled: true }), /height assets are unavailable/);
  assert.equal(failed.game.player.HeightRatio, 0.95);
  assert.equal(failed.game.player.Appearance.some(item => item.Asset.Group.Name === ASSET_GROUP), false);
  assert.equal(failed.game.syncCalls(), 0);
});

test("calculation covers all 24 values, multiple native heights, ForceFullHeight, clamping and no drift", () => {
  const SHARED = loadShared();
  const natives = [
    { cm: 155, ratio: 0.90, asset: "H0900" },
    { cm: 165, ratio: 0.95, asset: "H0950" },
    { cm: 175, ratio: 1.0, asset: "H1000" }
  ];
  for (const native of natives) {
    for (const cm of ALL_CM) {
      const state = { adjustmentCm: cm, lockEnabled: true };
      const size = SHARED.computeSize(state, { ratio: native.ratio, cm: native.cm, forceFullHeight: false });
      const rawRatio = round6(native.ratio + cm * 0.002);
      const expectedHeight = heightFromRatio(rawRatio);
      assert.equal(size.adjustmentCm, cm);
      assert.equal(size.lockEnabled, true);
      assert.equal(size.assetName, expectedAssetName(cm));
      assert.equal(size.deltaRatio, round6(cm * 0.002));
      assert.equal(size.targetRatio, rawRatio);
      assert.equal(size.effectiveRatio, rawRatio);
      assert.equal(size.effectiveAdjustmentCm, cm, "full range is representable at native " + native.cm);
      assert.equal(size.effectiveHeightCm, expectedHeight);
      assert.equal(size.clamped, false);
      assert.equal(size.appliedRatio, rawRatio);
      assert.equal(size.appliedAdjustmentCm, cm);
      assert.equal(size.appliedHeightCm, expectedHeight);
      const preview = SHARED.computeSize({ adjustmentCm: cm, lockEnabled: false }, {
        ratio: native.ratio, cm: native.cm, forceFullHeight: false
      });
      assert.equal(preview.effectiveHeightCm, expectedHeight, "unlocked preview is truthful");
      assert.equal(preview.appliedRatio, native.ratio);
      assert.equal(preview.appliedAdjustmentCm, 0);
      assert.equal(preview.appliedHeightCm, native.cm);
    }
  }
  assert.equal(SHARED.computeSize({ adjustmentCm: -150, lockEnabled: true }, {
    ratio: 0.90, cm: 155, forceFullHeight: false
  }).effectiveHeightCm, 95);
  assert.equal(SHARED.computeSize({ adjustmentCm: 80, lockEnabled: true }, {
    ratio: 0.90, cm: 155, forceFullHeight: false
  }).effectiveHeightCm, 187);
  assert.equal(SHARED.computeSize({ adjustmentCm: -150, lockEnabled: true }, {
    ratio: 0.95, cm: 165, forceFullHeight: false
  }).effectiveHeightCm, 105);
  assert.equal(SHARED.computeSize({ adjustmentCm: 80, lockEnabled: true }, {
    ratio: 0.95, cm: 165, forceFullHeight: false
  }).effectiveHeightCm, 197);
  assert.equal(SHARED.computeSize({ adjustmentCm: -150, lockEnabled: true }, {
    ratio: 1.0, cm: 175, forceFullHeight: false
  }).effectiveHeightCm, 115);
  assert.equal(SHARED.computeSize({ adjustmentCm: 80, lockEnabled: true }, {
    ratio: 1.0, cm: 175, forceFullHeight: false
  }).effectiveHeightCm, 207);

  const forcedMin = SHARED.computeSize({ adjustmentCm: -150, lockEnabled: true }, {
    ratio: 0.90, cm: 155, forceFullHeight: true
  });
  assert.equal(forcedMin.baseRatio, 1);
  assert.equal(forcedMin.targetRatio, 0.70);
  assert.equal(forcedMin.effectiveAdjustmentCm, -150);
  assert.equal(forcedMin.effectiveHeightCm, 115);
  const forcedMax = SHARED.computeSize({ adjustmentCm: 80, lockEnabled: true }, {
    ratio: 0.90, cm: 155, forceFullHeight: true
  });
  assert.equal(forcedMax.targetRatio, 1.16);
  assert.equal(forcedMax.effectiveHeightCm, 207);
  assert.equal(forcedMax.clamped, false);

  const lowClamp = SHARED.computeSize({ adjustmentCm: -150, lockEnabled: true }, {
    ratio: 0.4, cm: 155, forceFullHeight: false
  });
  assert.equal(lowClamp.rawRatio, 0.1);
  assert.equal(lowClamp.targetRatio, 0.15);
  assert.equal(lowClamp.effectiveAdjustmentCm, -125, "display reflects actual clamped render");
  assert.equal(lowClamp.clamped, true);
  assert.equal(lowClamp.clampedAtMin, true);
  assert.equal(lowClamp.effectiveHeightCm, heightFromRatio(0.15));
  const highClamp = SHARED.computeSize({ adjustmentCm: 80, lockEnabled: true }, {
    ratio: 1, baseRatio: 1.95, cm: 175, forceFullHeight: false
  });
  assert.equal(highClamp.rawRatio, 2.11);
  assert.equal(highClamp.targetRatio, 2.0);
  assert.equal(highClamp.effectiveAdjustmentCm, 25);
  assert.equal(highClamp.clamped, true);
  assert.equal(highClamp.clampedAtMax, true);

  // Repeated switches in any order do not drift because every call starts
  // from the provided native baseline.
  const sequence = ALL_CM.concat(ALL_CM.slice().reverse(), [80, -150, 0, 20, -40]);
  for (const cm of sequence) {
    const size = SHARED.computeSize({ adjustmentCm: cm, lockEnabled: true }, {
      ratio: 0.95, cm: 165, forceFullHeight: false
    });
    assert.equal(size.targetRatio, round6(0.95 + cm * 0.002));
    assert.equal(size.effectiveHeightCm, heightFromRatio(round6(0.95 + cm * 0.002)));
  }

  assert.deepEqual(plain(SHARED.nativeFromAsset("H0950", 0.95)),
    { assetName: "H0950", ratio: 0.95, cm: 165, exact: true });
  assert.deepEqual(plain(SHARED.nativeFromAsset("Custom", 0.93)),
    { assetName: "Custom", ratio: 0.93, cm: 161, exact: false });
  assert.equal(SHARED.ratioFromNative(165), 0.95);
  assert.equal(SHARED.heightFromRatio(0.95), 165);
});

test("validation, lock independence, reset defaults and snapshot sanitising stay strict and truthful", () => {
  const SHARED = loadShared();
  for (const cm of ALL_CM) {
    assert.deepEqual(plain(SHARED.normalise({ adjustmentCm: cm, lockEnabled: false })),
      { adjustmentCm: cm, lockEnabled: false });
    assert.deepEqual(plain(SHARED.normalise({ adjustmentCm: cm, lockEnabled: true })),
      { adjustmentCm: cm, lockEnabled: true });
    assert.equal(SHARED.isActive({ adjustmentCm: cm, lockEnabled: true }), true);
    assert.equal(SHARED.isActive({ adjustmentCm: cm, lockEnabled: false }), false);
  }
  assert.equal(SHARED.requiresEnforcement({ adjustmentCm: 0, lockEnabled: true }), true,
    "locked zero enforces the real zero asset");
  assert.equal(SHARED.requiresEnforcement({ adjustmentCm: 0, lockEnabled: false }), false);
  assert.deepEqual(plain(SHARED.defaults()), { adjustmentCm: 0, lockEnabled: false });
  for (const invalid of [
    null, {}, { adjustmentCm: 15, lockEnabled: true }, { adjustmentCm: 85, lockEnabled: true },
    { adjustmentCm: -160, lockEnabled: true }, { adjustmentCm: "10", lockEnabled: true },
    { adjustmentCm: 10 }, { adjustmentCm: 10, lockEnabled: "yes" }, { adjustmentCm: NaN, lockEnabled: true }
  ]) {
    assert.equal(SHARED.normalise(invalid), null, "invalid state: " + JSON.stringify(invalid));
  }
  assert.deepEqual(plain(SHARED.sanitise({ adjustmentCm: -999, lockEnabled: true })),
    { adjustmentCm: -150, lockEnabled: true });
  assert.deepEqual(plain(SHARED.sanitise({ adjustmentCm: 999, lockEnabled: false })),
    { adjustmentCm: 80, lockEnabled: false });
  assert.deepEqual(plain(SHARED.sanitise({ adjustmentCm: -44, lockEnabled: true })),
    { adjustmentCm: -40, lockEnabled: true });

  // Slider movement never changes lock; lock movement never changes selection.
  assert.deepEqual(plain(SHARED.withAdjustment({ adjustmentCm: -40, lockEnabled: true }, 80)),
    { adjustmentCm: 80, lockEnabled: true });
  assert.deepEqual(plain(SHARED.withAdjustment({ adjustmentCm: -40, lockEnabled: false }, 0)),
    { adjustmentCm: 0, lockEnabled: false });
  assert.equal(SHARED.withAdjustment({ adjustmentCm: 0, lockEnabled: false }, 85), null);
  assert.deepEqual(plain(SHARED.withLock({ adjustmentCm: -80, lockEnabled: false }, true)),
    { adjustmentCm: -80, lockEnabled: true });
  assert.deepEqual(plain(SHARED.withLock({ adjustmentCm: -80, lockEnabled: true }, false)),
    { adjustmentCm: -80, lockEnabled: false });
  assert.deepEqual(plain(SHARED.withLock({ adjustmentCm: 0, lockEnabled: false }, false)),
    plain(SHARED.defaults()));

  const legacy = SHARED.sanitiseSnapshot({
    adjustmentCm: -40, lockEnabled: true, nativeHeightCm: 165, nativeHeightRatio: 0.95,
    baseRatio: 0.95, targetRatio: 0.87, effectiveRatio: 0.87, effectiveAdjustmentCm: -40,
    effectiveHeightCm: 149, effectiveScale: 0.916, echoAvailable: true, echoMode: "echo-items",
    echoReason: "old Echo probe", supported: true, applied: true, appliedRatio: 0.87,
    appliedAdjustmentCm: -40, appliedHeightCm: 149, synchronised: true, hookActive: true
  });
  assert.equal(legacy.assetsAvailable, false, "old Echo-only snapshot fields do not grant PC asset availability");
  assert.equal(legacy.assetsMode, null);
  assert.equal(legacy.assetsReason, null);
  assert.equal(legacy.assetName, "PuppetClient_Height_M40");
  assert.equal(Object.prototype.hasOwnProperty.call(legacy, "echoAvailable"), false);
  assert.equal(legacy.supported, false, "unsupported without current PC asset fields");
  const clean = SHARED.sanitiseSnapshot({
    adjustmentCm: 80, lockEnabled: true, nativeHeightCm: 165, nativeHeightRatio: 0.95,
    baseRatio: 0.95, targetRatio: 1.11, effectiveRatio: 1.11, effectiveAdjustmentCm: 80,
    effectiveHeightCm: 197, effectiveScale: 1.168, assetsAvailable: true,
    assetsMode: "puppet-client-assets", supported: true, applied: true, appliedRatio: 1.11,
    appliedAdjustmentCm: 80, appliedHeightCm: 197, localItem: "PuppetClient_Height_P80",
    synchronised: true, hookActive: true, applicationStatus: "applied"
  });
  assert.equal(clean.assetName, "PuppetClient_Height_P80");
  assert.equal(clean.appliedAdjustmentCm, 80);
  assert.equal(clean.localItem, "PuppetClient_Height_P80");
  assert.equal(clean.assetsAvailable, true);
  assert.equal(clean.clamped, false);
  const unavailable = SHARED.sanitiseSnapshot({
    adjustmentCm: 10, lockEnabled: true, assetsAvailable: false, assetsReason: "  broken  ",
    supported: true
  });
  assert.equal(unavailable.assetsAvailable, false);
  assert.equal(unavailable.assetsReason, "broken");
  assert.equal(unavailable.supported, false, "supported fails closed without assets");
  assert.equal(unavailable.applicationStatus, "unavailable");
  assert.equal(SHARED.sanitiseSnapshot("bad"), null);
});

test("BC adapter applies all 24 values, locked zero, suppresses duplicates and unlocks cleanly", () => {
  const env = createBCEnv();
  const { game } = env;
  const bc = env.create();
  const player = game.player;
  const nativeHeight = game.findItem(player, "Height");
  const nativeSnapshot = {
    assetName: nativeHeight.Asset.Name,
    group: nativeHeight.Asset.Group.Name,
    zoom: nativeHeight.Asset.ZoomModifier
  };

  const initial = bc.snapshot();
  assert.equal(initial.nativeHeightAsset, "H0950");
  assert.equal(initial.nativeHeightRatio, 0.95);
  assert.equal(initial.baseRatio, 0.95);
  assert.equal(initial.forceFullHeight, false);
  assert.equal(initial.assetsAvailable, true);
  assert.equal(initial.assetsReason, null);
  assert.equal(initial.assetsMode, "puppet-client-assets");
  assert.equal(initial.supported, true);
  assert.equal(initial.hookActive, true);
  assert.equal(initial.applied, false);
  assert.equal(initial.synchronised, false);
  assert.equal(initial.assetName, "PuppetClient_Height_0");
  assert.equal(initial.localItem, null);
  assert.equal(initial.appliedRatio, 0.95);

  for (const cm of ALL_CM) {
    game.resetCounts();
    const name = expectedAssetName(cm);
    const result = bc.apply({ adjustmentCm: cm, lockEnabled: true });
    assert.equal(result.applied, true, "applied at " + cm);
    assert.equal(result.synchronised, true, "synchronised at " + cm);
    assert.equal(result.refreshed, true);
    assert.equal(game.writeCalls().length, 1, "one write at " + cm);
    assert.equal(game.writeCalls()[0].group, ASSET_GROUP);
    assert.equal(game.writeCalls()[0].assetName, name);
    assert.equal(game.refreshCalls().length, 1, "one refresh at " + cm);
    assert.equal(game.syncCalls(), 1, "one appearance sync at " + cm);
    assert.equal(game.itemUpdateCalls().length, 1, "one room item update at " + cm);
    assert.equal(game.itemUpdateCalls()[0].group, ASSET_GROUP);
    const items = player.Appearance.filter(item => item.Asset.Group.Name === ASSET_GROUP);
    assert.equal(items.length, 1, "exactly one PC group item, never duplicates");
    assert.equal(items[0].Asset.Name, name);
    const expectedRatio = round6(0.95 + cm * 0.002);
    assert.equal(player.HeightRatio, expectedRatio, "rendered ratio at " + cm);
    assert.equal(player.HeightModifier, 0, "HeightModifier untouched");
    assert.equal(player.HeightRatioProportion, 1, "HeightRatioProportion untouched");
    const snap = bc.snapshot();
    assert.equal(snap.assetName, name);
    assert.equal(snap.localItem, name);
    assert.equal(snap.applied, true, "snapshot applied at " + cm);
    assert.equal(snap.synchronised, true);
    assert.equal(snap.appliedRatio, expectedRatio);
    assert.equal(snap.appliedAdjustmentCm, cm, "applied adjustment at " + cm);
    assert.equal(heightFromRatio(snap.appliedRatio), heightFromRatio(expectedRatio));
    assert.equal(snap.assetsAvailable, true);
  }
  const nativeAfter = game.findItem(player, "Height");
  assert.deepEqual({
    assetName: nativeAfter.Asset.Name,
    group: nativeAfter.Asset.Group.Name,
    zoom: nativeAfter.Asset.ZoomModifier
  }, nativeSnapshot, "native Height item never replaced");

  // Locked zero uses the real zero asset and native ratio.
  game.resetCounts();
  const zero = bc.apply({ adjustmentCm: 0, lockEnabled: true });
  assert.equal(zero.applied, true);
  assert.equal(game.writeCalls().length, 1);
  assert.equal(player.Appearance.find(item => item.Asset.Group.Name === ASSET_GROUP).Asset.Name, "PuppetClient_Height_0");
  assert.equal(player.HeightRatio, 0.95);
  assert.equal(bc.snapshot().appliedAdjustmentCm, 0);

  // Identical locked state performs zero work.
  game.resetCounts();
  for (let i = 0; i < 5; i += 1) {
    const repeat = bc.apply({ adjustmentCm: 0, lockEnabled: true });
    assert.equal(repeat.applied, true);
    assert.equal(repeat.refreshed, false);
  }
  assert.equal(game.writeCalls().length, 0);
  assert.equal(game.refreshCalls().length, 0);
  assert.equal(game.syncCalls(), 0);
  assert.equal(game.itemUpdateCalls().length, 0);

  // Unlock removes only the PC group item and restores native rendering.
  game.resetCounts();
  const unlocked = bc.apply({ adjustmentCm: 0, lockEnabled: false });
  assert.equal(unlocked.applied, false);
  assert.equal(unlocked.synchronised, true);
  assert.equal(unlocked.refreshed, true);
  assert.equal(unlocked.restored, true);
  assert.equal(game.removeCalls().length, 1);
  assert.equal(game.removeCalls()[0].group, ASSET_GROUP);
  assert.equal(game.writeCalls().length, 0);
  assert.equal(game.refreshCalls().length, 1);
  assert.equal(game.syncCalls(), 1);
  assert.equal(game.itemUpdateCalls()[0].group, ASSET_GROUP);
  assert.equal(player.HeightRatio, 0.95);
  assert.equal(player.Appearance.some(item => item.Asset.Group.Name === ASSET_GROUP), false);
  assert.equal(bc.snapshot().applied, false);
  assert.equal(bc.snapshot().synchronised, false);
  assert.equal(bc.snapshot().localItem, null);

  // Unlocked already-clean state performs zero work.
  game.resetCounts();
  const clean = bc.apply({ adjustmentCm: 80, lockEnabled: false });
  assert.equal(clean.applied, false);
  assert.equal(clean.refreshed, false);
  assert.equal(clean.restored, false);
  assert.equal(game.refreshCalls().length, 0);
  assert.equal(game.syncCalls(), 0);
  assert.equal(game.writeCalls().length, 0);
  assert.equal(game.removeCalls().length, 0);
  assert.equal(bc.snapshot().assetName, "PuppetClient_Height_P80");
  assert.equal(bc.snapshot().applied, false);

  // Locked non-zero then unlock sends one removal update and no residual item.
  bc.apply({ adjustmentCm: -150, lockEnabled: true });
  game.resetCounts();
  bc.apply({ adjustmentCm: -150, lockEnabled: false });
  assert.equal(game.removeCalls().length, 1);
  assert.equal(game.syncCalls(), 1);
  assert.equal(player.HeightRatio, 0.95);
  assert.equal(player.Appearance.some(item => item.Asset.Group.Name === ASSET_GROUP), false);
  bc.destroy();
  assert.equal(game.hookCount(), 0, "destroy removes the render hook");
});

test("BC render hook renders remote PC wearers, composes additively, ignores unknown items and honours ForceFullHeight", () => {
  const env = createBCEnv();
  const { game } = env;
  const bc = env.create();
  const other = game.other;

  game.resetCounts();
  game.render(other);
  assert.equal(other.HeightRatio, 0.98, "character without a PC item keeps native ratio");
  assert.equal(game.refreshCalls().length, 0);
  assert.equal(game.syncCalls(), 0);
  assert.equal(game.writeCalls().length, 0);
  assert.equal(game.itemUpdateCalls().length, 0);

  game.attachPCItem(other, "PuppetClient_Height_M150");
  game.render(other);
  assert.equal(other.HeightRatio, 0.68, "remote PC item applies its delta to the remote native baseline");
  for (let i = 0; i < 20; i += 1) game.render(other);
  assert.equal(other.HeightRatio, 0.68, "repeated renders do not accumulate drift");
  game.attachPCItem(other, "PuppetClient_Height_P80");
  game.render(other);
  assert.equal(other.HeightRatio, 1.14, "0.98 + 0.16");
  assert.equal(game.refreshCalls().length, 0, "hook never refreshes");
  assert.equal(game.syncCalls(), 0, "hook never syncs");
  assert.equal(game.writeCalls().length, 0, "hook never writes");

  // Unknown item in the PC group is ignored by the hook.
  game.attachItem(other, ASSET_GROUP, "PuppetClient_Height_Unknown");
  game.render(other);
  assert.equal(other.HeightRatio, 0.98, "unknown PC-group item is not interpreted");

  // Future/Echo-style inner hook composes additively; BC resets each render.
  const additiveEnv = createBCEnv();
  const additiveBC = additiveEnv.create();
  additiveEnv.game.modApi.hookFunction("CharacterAppearanceSetHeightModifiers", 500, (args, next) => {
    const result = next(args);
    if (args[0]) args[0].HeightRatio = round6(args[0].HeightRatio + 0.02);
    return result;
  });
  additiveEnv.game.attachPCItem(additiveEnv.game.other, "PuppetClient_Height_P20");
  additiveEnv.game.render(additiveEnv.game.other);
  assert.equal(additiveEnv.game.other.HeightRatio, 1.04, "0.98 + 0.02 inner hook + 0.04 PC delta");
  for (let i = 0; i < 10; i += 1) {
    additiveEnv.game.render(additiveEnv.game.other);
    assert.equal(additiveEnv.game.other.HeightRatio, 1.04, "no double apply or drift with another hook");
  }
  additiveBC.destroy();

  // Force Full Height viewer setting uses baseline 1.0.
  game.setForceFullHeight(true);
  bc.apply({ adjustmentCm: -40, lockEnabled: true });
  assert.equal(game.player.HeightRatio, 0.92);
  const forced = bc.snapshot();
  assert.equal(forced.forceFullHeight, true);
  assert.equal(forced.baseRatio, 1);
  assert.equal(forced.appliedRatio, 0.92);
  assert.equal(heightFromRatio(forced.appliedRatio), 159);
  bc.destroy();
});

test("BC adapter rolls back failed writes/refreshes/syncs, keeps clear consistent, fails closed and leaves Echo/outfit untouched", () => {
  const env = createBCEnv();
  const { game } = env;
  const player = game.player;
  const bc = env.create();

  const echo = game.attachItem(player, ECHO_GROUP, "身高减40cm", {
    color: ["#112233", "#445566"], property: { Custom: 7 }, difficulty: 0.25
  });
  const outfit = game.attachItem(player, "Clothes", "Dress", { color: ["#abcdef"], property: { TypeRecord: { a: 1 } } });
  const echoSnapshot = plain(echo);
  const outfitSnapshot = plain(outfit);

  bc.apply({ adjustmentCm: -40, lockEnabled: true });
  assert.equal(player.HeightRatio, 0.87);
  bc.apply({ adjustmentCm: 20, lockEnabled: true });
  assert.equal(player.HeightRatio, 0.99);
  assert.equal(player.Appearance.find(item => item.Asset.Group.Name === ASSET_GROUP).Asset.Name, "PuppetClient_Height_P20");

  // Sync failure during change restores previous PC state and ratio.
  game.setSyncError(new Error("sync exploded"));
  assert.throws(() => bc.apply({ adjustmentCm: 30, lockEnabled: true }), /previous appearance was restored/);
  assert.equal(player.Appearance.find(item => item.Asset.Group.Name === ASSET_GROUP).Asset.Name, "PuppetClient_Height_P20");
  assert.equal(player.HeightRatio, 0.99);
  assert.equal(bc.snapshot().applied, true);
  assert.equal(bc.snapshot().appliedAdjustmentCm, 20);
  game.setSyncError(null);
  game.resetCounts();
  const next = bc.apply({ adjustmentCm: 30, lockEnabled: true });
  assert.equal(next.applied, true);
  assert.equal(game.syncCalls(), 1);
  assert.equal(player.HeightRatio, 1.01);
  assert.equal(player.Appearance.find(item => item.Asset.Group.Name === ASSET_GROUP).Asset.Name, "PuppetClient_Height_P30");

  // Refresh failure restores previous item and still yields the truthful
  // previous rendered ratio even when the rollback refresh itself fails.
  game.setRefreshError(new Error("refresh exploded"));
  assert.throws(() => bc.apply({ adjustmentCm: 40, lockEnabled: true }), /previous appearance was restored/);
  game.setRefreshError(null);
  assert.equal(player.Appearance.find(item => item.Asset.Group.Name === ASSET_GROUP).Asset.Name, "PuppetClient_Height_P30");
  assert.equal(player.HeightRatio, 1.01, "previous ratio restored without a working refresh");
  assert.equal(bc.snapshot().applied, true);
  assert.equal(bc.snapshot().appliedAdjustmentCm, 30);
  assert.equal(heightFromRatio(bc.snapshot().appliedRatio), heightFromRatio(1.01));

  // Write failure leaves previous state.
  game.setWriteError(new Error("write exploded"));
  assert.throws(() => bc.apply({ adjustmentCm: -50, lockEnabled: true }), /previous appearance was restored/);
  game.setWriteError(null);
  assert.equal(player.Appearance.find(item => item.Asset.Group.Name === ASSET_GROUP).Asset.Name, "PuppetClient_Height_P30");
  assert.equal(player.HeightRatio, 1.01);
  assert.equal(bc.snapshot().appliedAdjustmentCm, 30);

  // Room item update failure rolls back as well.
  game.setUpdateError(new Error("room exploded"));
  assert.throws(() => bc.apply({ adjustmentCm: -60, lockEnabled: true }), /previous appearance was restored/);
  game.setUpdateError(null);
  assert.equal(player.Appearance.find(item => item.Asset.Group.Name === ASSET_GROUP).Asset.Name, "PuppetClient_Height_P30");
  assert.equal(player.HeightRatio, 1.01);

  // clear() propagates a failed unlock without falsely clearing tracking.
  game.setUpdateError(new Error("clear room exploded"));
  assert.throws(() => bc.clear(), /previous appearance was restored/);
  assert.equal(player.Appearance.find(item => item.Asset.Group.Name === ASSET_GROUP).Asset.Name, "PuppetClient_Height_P30");
  assert.equal(player.HeightRatio, 1.01);
  assert.equal(bc.snapshot().applied, true);
  assert.equal(bc.snapshot().localItem, "PuppetClient_Height_P30");
  game.setUpdateError(null);
  const cleared = bc.clear();
  assert.equal(cleared.applied, false);
  assert.equal(player.Appearance.some(item => item.Asset.Group.Name === ASSET_GROUP), false);
  assert.equal(player.HeightRatio, 0.95);

  // Echo, outfit and native Height remain byte-for-byte untouched across PC
  // lock, replace, unlock, reset and destroy. Every mutation targeted the PC group.
  for (const cm of [-150, 0, 80]) bc.apply({ adjustmentCm: cm, lockEnabled: true });
  bc.apply({ adjustmentCm: 80, lockEnabled: false });
  bc.apply({ adjustmentCm: 0, lockEnabled: false });
  assert.deepEqual(plain(game.findItem(player, ECHO_GROUP)), echoSnapshot);
  assert.deepEqual(plain(game.findItem(player, "Clothes")), outfitSnapshot);
  assert.equal(game.findItem(player, "Height").Asset.Name, "H0950");
  assert.equal(game.writeCalls().every(call => call.group === ASSET_GROUP), true);
  assert.equal(game.removeCalls().every(call => call.group === ASSET_GROUP), true);
  assert.equal(game.itemUpdateCalls().every(call => call.group === ASSET_GROUP), true);
  bc.destroy();
  assert.equal(game.hookCount(), 0);
  assert.equal(player.Appearance.some(item => item.Asset.Group.Name === ASSET_GROUP), false);
  assert.deepEqual(plain(game.findItem(player, ECHO_GROUP)), echoSnapshot);
  assert.deepEqual(plain(game.findItem(player, "Clothes")), outfitSnapshot);

  // Unknown item in PC group is never overwritten or removed.
  const unknownEnv = createBCEnv();
  const unknown = unknownEnv.game.attachItem(unknownEnv.game.player, ASSET_GROUP, "PuppetClient_Height_Future");
  const unknownBC = unknownEnv.create();
  assert.throws(() => unknownBC.apply({ adjustmentCm: 10, lockEnabled: true }), /unrecognized item/);
  assert.equal(unknownEnv.game.findItem(unknownEnv.game.player, ASSET_GROUP), unknown);
  assert.equal(unknownEnv.game.player.HeightRatio, 0.95);
  unknownEnv.game.resetCounts();
  const unlockedUnknown = unknownBC.apply({ adjustmentCm: 10, lockEnabled: false });
  assert.equal(unlockedUnknown.applied, false);
  assert.equal(unknownEnv.game.findItem(unknownEnv.game.player, ASSET_GROUP), unknown);
  assert.equal(unknownEnv.game.writeCalls().length, 0);
  assert.equal(unknownEnv.game.removeCalls().length, 0);
  unknownBC.destroy();
  assert.equal(unknownEnv.game.findItem(unknownEnv.game.player, ASSET_GROUP), unknown);

  // Hook installation failure reports unsupported and fails closed.
  const hookFail = createBCEnv({ hookFailure: true });
  const hookFailBC = hookFail.create();
  assert.equal(hookFailBC.snapshot().assetsAvailable, true);
  assert.equal(hookFailBC.snapshot().hookActive, false);
  assert.equal(hookFailBC.snapshot().supported, false, "supported requires an installed hook");
  assert.equal(hookFail.game.hookCount(), 0);
  assert.throws(() => hookFailBC.apply({ adjustmentCm: 10, lockEnabled: true }), /height controls are unavailable/);
  assert.equal(hookFail.game.player.HeightRatio, 0.95);

  // Missing BC APIs fail closed; unlocked defaults do not crash startup.
  const missingHeight = createBCEnv({ beforeBC(window) { delete window.CharacterAppearanceSetHeightModifiers; } });
  const missingHeightBC = missingHeight.create();
  assert.equal(missingHeightBC.snapshot().supported, false);
  assert.throws(() => missingHeightBC.apply({ adjustmentCm: -40, lockEnabled: true }), /height controls are unavailable/);
  assert.equal(missingHeight.game.hookCount(), 0);

  const missingSync = createBCEnv({ beforeBC(window) { delete window.ServerPlayerAppearanceSync; } });
  const missingSyncBC = missingSync.create();
  assert.equal(missingSyncBC.snapshot().supported, false);
  assert.throws(() => missingSyncBC.apply({ adjustmentCm: 20, lockEnabled: true }), /height controls are unavailable/);

  const missingWrite = createBCEnv({ beforeBC(window) {
    delete window.InventoryWear; delete window.CharacterAppearanceSetItem;
  } });
  const missingWriteBC = missingWrite.create();
  assert.equal(missingWriteBC.snapshot().supported, false);
  assert.throws(() => missingWriteBC.apply({ adjustmentCm: 20, lockEnabled: true }), /height controls are unavailable/);

  const missingPlayer = createBCEnv({ beforeBC(window) { delete window.Player; } });
  const missingPlayerBC = missingPlayer.create();
  assert.equal(missingPlayerBC.snapshot().supported, false);
  assert.doesNotThrow(() => missingPlayerBC.apply({ adjustmentCm: 20, lockEnabled: false }));
  assert.throws(() => missingPlayerBC.apply({ adjustmentCm: 20, lockEnabled: true }), /height controls are unavailable/);

  // Fallback-only cleanup: when InventoryRemove disappears (and sync APIs are
  // missing so the runtime is unsupported) while a recognized PC item is worn,
  // clear() must still remove it through CharacterAppearanceSetItem.
  const fallbackEnv = createBCEnv();
  const fallbackBC = fallbackEnv.create();
  fallbackBC.apply({ adjustmentCm: 20, lockEnabled: true });
  assert.equal(fallbackEnv.game.findItem(fallbackEnv.game.player, ASSET_GROUP).Asset.Name,
    "PuppetClient_Height_P20");
  delete fallbackEnv.window.InventoryRemove;
  delete fallbackEnv.window.ServerPlayerAppearanceSync;
  fallbackEnv.game.resetCounts();
  const fallbackCleared = fallbackBC.clear();
  assert.equal(fallbackCleared.restored, true, "fallback cleanup reports the removed PC item");
  assert.equal(fallbackEnv.game.findItem(fallbackEnv.game.player, ASSET_GROUP), null,
    "recognized PC item removed through CharacterAppearanceSetItem fallback");
  assert.equal(fallbackBC.snapshot().supported, false, "missing write API fails closed");
  assert.equal(fallbackEnv.game.hookCount(), 0, "cleanup without runtime removes the render hook");
  fallbackBC.destroy();
});

test("executor commands expose the full range, preserve lock independence, reset, suppress duplicates, clean stale items and clean up", () => {
  const env = createExecutorEnv();
  const { game } = env;
  const player = game.player;

  // A stale recognized PC item from an earlier session is removed at startup.
  game.attachPCItem(player, "PuppetClient_Height_M40");
  const cleanup = env.register();
  assert.deepEqual([...env.commands.keys()], ["puppetSize.set", "puppetSize.clear", "puppetSize.get"]);
  assert.equal(env.commands.get("puppetSize.set").metadata.controlId, "puppet-size");
  assert.equal(env.commands.get("puppetSize.set").metadata.action, "set");
  assert.equal(env.commands.get("puppetSize.clear").metadata.action, "clear");
  assert.equal(env.commands.get("puppetSize.get").metadata.action, "get");
  assert.equal(player.Appearance.some(item => item.Asset.Group.Name === ASSET_GROUP), false,
    "startup defaults remove a stale recognized PC item");
  assert.equal(game.hookCount("CharacterAppearanceSetHeightModifiers"), 1, "receiver hook armed at startup");

  const initial = env.presence().puppetSize;
  assert.equal(initial.adjustmentCm, 0);
  assert.equal(initial.lockEnabled, false);
  assert.equal(initial.assetName, "PuppetClient_Height_0");
  assert.equal(initial.nativeHeightCm, 165);
  assert.equal(initial.nativeHeightRatio, 0.95);
  assert.equal(initial.nativeHeightAsset, "H0950");
  assert.equal(initial.nativeHeightExact, true);
  assert.equal(initial.effectiveHeightCm, 165);
  assert.equal(initial.effectiveAdjustmentCm, 0);
  assert.equal(initial.applied, false);
  assert.equal(initial.appliedHeightCm, 165);
  assert.equal(initial.supported, true);
  assert.equal(initial.hookActive, true);
  assert.equal(initial.assetsAvailable, true);
  assert.equal(initial.assetsMode, "puppet-client-assets");
  assert.equal(initial.applicationStatus, "idle");
  assert.equal(initial.synchronised, false);
  assert.equal(initial.pending, false);
  assert.equal(initial.lastApplicationError, null);
  assert.equal(initial.localItem, null);
  for (const key of [
    "adjustmentCm", "lockEnabled", "assetName", "nativeHeightCm", "nativeHeightRatio",
    "nativeHeightAsset", "nativeHeightExact", "forceFullHeight", "baseRatio", "targetRatio",
    "effectiveRatio", "effectiveAdjustmentCm", "effectiveHeightCm", "effectiveScale",
    "clamped", "clampedAtMax", "clampedAtMin", "hookActive", "supported", "applied",
    "appliedRatio", "appliedAdjustmentCm", "appliedHeightCm", "pending", "applicationStatus",
    "assetsAvailable", "assetsReason", "assetsMode", "synchronised", "lastApplicationError", "localItem"
  ]) {
    assert.equal(Object.prototype.hasOwnProperty.call(initial, key), true, "snapshot key: " + key);
  }
  for (const legacyKey of ["echoAvailable", "echoReason", "echoMode", "echoClamped", "representableAdjustmentCm"]) {
    assert.equal(Object.prototype.hasOwnProperty.call(initial, legacyKey), false, "no legacy key: " + legacyKey);
  }
  assert.deepEqual(plain(env.commands.get("puppetSize.get").handler()), plain(initial));

  const set = env.commands.get("puppetSize.set");
  for (const cm of ALL_CM) {
    game.resetCounts();
    const result = set.handler({ adjustmentCm: cm, lockEnabled: true });
    const name = expectedAssetName(cm);
    const ratio = round6(0.95 + cm * 0.002);
    assert.equal(result.adjustmentCm, cm);
    assert.equal(result.lockEnabled, true);
    assert.equal(result.assetName, name);
    assert.equal(result.effectiveHeightCm, heightFromRatio(ratio), "effective height at " + cm);
    assert.equal(result.effectiveAdjustmentCm, cm);
    assert.equal(result.applied, true, "executor applied at " + cm);
    assert.equal(result.synchronised, true);
    assert.equal(result.applicationStatus, "applied");
    assert.equal(result.appliedHeightCm, heightFromRatio(ratio));
    assert.equal(result.appliedAdjustmentCm, cm);
    assert.equal(result.localItem, name);
    assert.equal(game.writeCalls().length, 1);
    assert.equal(game.refreshCalls().length, 1);
    assert.equal(game.syncCalls(), 1);
    assert.equal(game.itemUpdateCalls().length, 1);
    assert.equal(game.itemUpdateCalls()[0].group, ASSET_GROUP);
  }

  // Duplicate locked apply is a true no-op.
  game.resetCounts();
  const repeated = set.handler({ adjustmentCm: 80, lockEnabled: true });
  assert.equal(repeated.applied, true);
  assert.equal(repeated.adjustmentCm, 80);
  assert.equal(game.writeCalls().length, 0);
  assert.equal(game.refreshCalls().length, 0);
  assert.equal(game.syncCalls(), 0);
  assert.equal(game.itemUpdateCalls().length, 0);

  // Slider movement while locked keeps the lock and applies the new value.
  let moved = set.handler({ adjustmentCm: -150, lockEnabled: true });
  assert.equal(moved.lockEnabled, true);
  assert.equal(moved.adjustmentCm, -150);
  assert.equal(moved.effectiveHeightCm, 105);
  assert.equal(player.HeightRatio, 0.65);
  assert.equal(player.Appearance.find(item => item.Asset.Group.Name === ASSET_GROUP).Asset.Name, "PuppetClient_Height_M150");

  // Unlock retains selection, removes only the PC item and previews truthfully.
  game.resetCounts();
  const unlocked = set.handler({ adjustmentCm: -150, lockEnabled: false });
  assert.equal(unlocked.adjustmentCm, -150, "unlock keeps the selected adjustment");
  assert.equal(unlocked.lockEnabled, false);
  assert.equal(unlocked.effectiveHeightCm, 105, "unlocked preview stays truthful");
  assert.equal(unlocked.applied, false);
  assert.equal(unlocked.synchronised, false);
  assert.equal(unlocked.appliedRatio, 0.95);
  assert.equal(unlocked.appliedAdjustmentCm, 0);
  assert.equal(unlocked.appliedHeightCm, 165);
  assert.equal(unlocked.applicationStatus, "idle");
  assert.equal(unlocked.localItem, null);
  assert.equal(player.Appearance.some(item => item.Asset.Group.Name === ASSET_GROUP), false);
  assert.equal(player.HeightRatio, 0.95);
  assert.equal(game.removeCalls().length, 1);
  assert.equal(game.refreshCalls().length, 1);
  assert.equal(game.syncCalls(), 1);
  assert.equal(game.itemUpdateCalls().length, 1);

  // Slider movement while unlocked never enables the lock.
  const unlockedMove = set.handler({ adjustmentCm: 30, lockEnabled: false });
  assert.equal(unlockedMove.adjustmentCm, 30);
  assert.equal(unlockedMove.lockEnabled, false);
  assert.equal(unlockedMove.effectiveHeightCm, 177);
  assert.equal(unlockedMove.applied, false);
  assert.equal(player.Appearance.some(item => item.Asset.Group.Name === ASSET_GROUP), false);

  // Enabling Lock applies the currently selected value.
  game.resetCounts();
  const relocked = set.handler({ adjustmentCm: 30, lockEnabled: true });
  assert.equal(relocked.lockEnabled, true);
  assert.equal(relocked.applied, true);
  assert.equal(relocked.appliedAdjustmentCm, 30);
  assert.equal(relocked.effectiveHeightCm, 177);
  assert.equal(player.HeightRatio, 1.01);
  assert.equal(player.Appearance.find(item => item.Asset.Group.Name === ASSET_GROUP).Asset.Name, "PuppetClient_Height_P30");
  assert.equal(game.writeCalls().length, 1);
  assert.equal(game.syncCalls(), 1);

  // Reset returns to zero and unlocks, removing the owned modifier.
  game.resetCounts();
  const reset = env.commands.get("puppetSize.clear").handler();
  assert.deepEqual({ adjustmentCm: reset.adjustmentCm, lockEnabled: reset.lockEnabled }, { adjustmentCm: 0, lockEnabled: false });
  assert.equal(reset.applied, false);
  assert.equal(reset.effectiveHeightCm, 165);
  assert.equal(player.HeightRatio, 0.95);
  assert.equal(player.Appearance.some(item => item.Asset.Group.Name === ASSET_GROUP), false);
  assert.equal(game.removeCalls().length, 1);
  assert.equal(game.syncCalls(), 1);

  // Explicit locked 0 cm uses the zero asset, and reset removes it.
  const lockedZero = set.handler({ adjustmentCm: 0, lockEnabled: true });
  assert.equal(lockedZero.lockEnabled, true);
  assert.equal(lockedZero.applied, true);
  assert.equal(lockedZero.adjustmentCm, 0);
  assert.equal(lockedZero.appliedAdjustmentCm, 0);
  assert.equal(lockedZero.appliedHeightCm, 165);
  assert.equal(player.Appearance.find(item => item.Asset.Group.Name === ASSET_GROUP).Asset.Name, "PuppetClient_Height_0");
  const resetZero = set.handler({ adjustmentCm: 0, lockEnabled: false });
  assert.equal(resetZero.applied, false);
  assert.equal(player.Appearance.some(item => item.Asset.Group.Name === ASSET_GROUP), false);
  assert.equal(player.HeightRatio, 0.95);

  // Latest intent wins: rapid opposite selections leave only the last value.
  const first = set.handler({ adjustmentCm: -150, lockEnabled: true });
  const second = set.handler({ adjustmentCm: 80, lockEnabled: true });
  assert.equal(first.adjustmentCm, -150);
  assert.equal(second.adjustmentCm, 80);
  assert.equal(second.applied, true);
  assert.equal(player.Appearance.filter(item => item.Asset.Group.Name === ASSET_GROUP).length, 1);
  assert.equal(player.Appearance.find(item => item.Asset.Group.Name === ASSET_GROUP).Asset.Name, "PuppetClient_Height_P80");
  assert.equal(player.HeightRatio, 1.11);

  // Malformed payloads are rejected without altering confirmed state.
  for (const bad of [
    null, {}, { adjustmentCm: 15, lockEnabled: true }, { adjustmentCm: 85, lockEnabled: true },
    { adjustmentCm: -160, lockEnabled: true }, { adjustmentCm: 10, lockEnabled: "yes" }
  ]) {
    assert.throws(() => set.handler(bad), /settings are invalid/);
  }
  assert.equal(set.handler({ adjustmentCm: 80, lockEnabled: true }).adjustmentCm, 80);

  // Cleanup removes the render hook and the owned item.
  game.resetCounts();
  cleanup();
  assert.equal(game.hookCount(), 0, "cleanup removes the render hook");
  assert.equal(player.Appearance.some(item => item.Asset.Group.Name === ASSET_GROUP), false, "cleanup removes owned item");
  assert.equal(player.HeightRatio, 0.95);
  assert.equal(env.commands.size, 0, "commands are unregistered");
  assert.equal(env.presence(), null, "presence provider is removed");
  assert.doesNotThrow(() => cleanup(), "cleanup is idempotent");
});

test("executor fails closed without ModSDK/hook, reconciles late assets via get and rolls back failed applies", () => {
  // Missing Mod SDK: executor module load does not install the feature; Puppet
  // Client startup is unaffected.
  const noSdk = createExecutorEnv({ noModSdk: true });
  assert.ok(noSdk.module);
  assert.throws(() => noSdk.register(), /Mod SDK is unavailable/);
  assert.equal(noSdk.commands.size, 0);

  // Hook install failure is reported as unsupported and lock commands fail.
  const hookFail = createExecutorEnv({ hookFailure: true });
  const hookFailCleanup = hookFail.register();
  const failInitial = hookFail.presence().puppetSize;
  assert.equal(failInitial.assetsAvailable, true);
  assert.equal(failInitial.hookActive, false);
  assert.equal(failInitial.supported, false);
  assert.throws(() => hookFail.commands.get("puppetSize.set").handler({ adjustmentCm: 10, lockEnabled: true }),
    /height controls are unavailable/);
  assert.equal(hookFail.game.player.HeightRatio, 0.95);
  assert.equal(hookFail.commands.get("puppetSize.get").handler().supported, false);
  hookFailCleanup();

  // Late BC asset load: executor starts degraded, get arms the hook once assets
  // are registered, and locked commands then work.
  const late = createExecutorEnv({ lateBaseLoad: true });
  const lateCleanup = late.register();
  const beforeLoad = late.presence().puppetSize;
  assert.equal(beforeLoad.assetsAvailable, false);
  assert.equal(beforeLoad.supported, false);
  assert.equal(beforeLoad.hookActive, false);
  assert.equal(late.game.hookCount("AssetLoadAll"), 1);
  assert.throws(() => late.commands.get("puppetSize.set").handler({ adjustmentCm: -40, lockEnabled: true }),
    /height assets are unavailable/);
  assert.equal(late.game.player.HeightRatio, 0.95);
  late.game.AssetLoadAll();
  assert.equal(late.game.hookCount("AssetLoadAll"), 0);
  const reconciled = late.commands.get("puppetSize.get").handler();
  assert.equal(reconciled.assetsAvailable, true);
  assert.equal(reconciled.hookActive, true, "get arms the receiver hook after late registration");
  assert.equal(reconciled.supported, true);
  assert.equal(late.game.hookCount("CharacterAppearanceSetHeightModifiers"), 1);
  const lateLock = late.commands.get("puppetSize.set").handler({ adjustmentCm: -40, lockEnabled: true });
  assert.equal(lateLock.applied, true);
  assert.equal(late.game.player.HeightRatio, 0.87);
  lateCleanup();

  // Runtime failure rolls back state and appearance; next apply works.
  const failEnv = createExecutorEnv();
  const failCleanup = failEnv.register();
  failEnv.commands.get("puppetSize.set").handler({ adjustmentCm: -40, lockEnabled: true });
  assert.equal(failEnv.game.player.HeightRatio, 0.87);
  failEnv.game.setSyncError(new Error("sync failed"));
  assert.throws(() => failEnv.commands.get("puppetSize.set").handler({ adjustmentCm: 20, lockEnabled: true }),
    /previous appearance was restored/);
  let failSnap = failEnv.commands.get("puppetSize.get").handler();
  assert.equal(failSnap.adjustmentCm, -40, "failed apply keeps confirmed target");
  assert.equal(failSnap.lockEnabled, true);
  assert.equal(failSnap.effectiveHeightCm, 149);
  assert.equal(failSnap.applied, true);
  assert.equal(failSnap.appliedHeightCm, 149);
  assert.equal(failEnv.game.player.HeightRatio, 0.87, "previous visual height is restored");
  assert.equal(failEnv.game.player.Appearance.find(item => item.Asset.Group.Name === ASSET_GROUP).Asset.Name, "PuppetClient_Height_M40");
  failEnv.game.setSyncError(null);
  const next = failEnv.commands.get("puppetSize.set").handler({ adjustmentCm: 20, lockEnabled: true });
  assert.equal(next.adjustmentCm, 20);
  assert.equal(next.applied, true);
  assert.equal(next.effectiveHeightCm, 173);
  assert.equal(failEnv.game.player.HeightRatio, 0.99);
  assert.equal(failEnv.game.player.Appearance.find(item => item.Asset.Group.Name === ASSET_GROUP).Asset.Name, "PuppetClient_Height_P20");
  failCleanup();

  // Refresh failure rollback with executor still reports truthful applied state.
  const refreshFail = createExecutorEnv();
  const refreshCleanup = refreshFail.register();
  refreshFail.commands.get("puppetSize.set").handler({ adjustmentCm: -40, lockEnabled: true });
  refreshFail.game.setRefreshError(new Error("refresh failed"));
  assert.throws(() => refreshFail.commands.get("puppetSize.set").handler({ adjustmentCm: 20, lockEnabled: true }),
    /previous appearance was restored/);
  refreshFail.game.setRefreshError(null);
  const refreshSnap = refreshFail.commands.get("puppetSize.get").handler();
  assert.equal(refreshSnap.adjustmentCm, -40);
  assert.equal(refreshSnap.applied, true);
  assert.equal(refreshSnap.appliedAdjustmentCm, -40);
  assert.equal(refreshSnap.appliedHeightCm, 149);
  assert.equal(refreshFail.game.player.HeightRatio, 0.87);
  const retry = refreshFail.commands.get("puppetSize.set").handler({ adjustmentCm: 20, lockEnabled: true });
  assert.equal(retry.applied, true);
  assert.equal(refreshFail.game.player.HeightRatio, 0.99);
  refreshCleanup();
});

test("Core persistence restores locks/selection, cleans up on role swap and keeps native appearance intact", async () => {
  const env = createCoreEnv();
  assert.equal(env.installed.length, 1);
  assert.equal(env.installed[0].installed, true, JSON.stringify(env.installed[0]));
  assert.equal(env.game.player.HeightRatio, 0.95);
  assert.equal(env.game.hookCount("CharacterAppearanceSetHeightModifiers"), 1);
  assert.equal(env.game.player.Appearance.some(item => item.Asset.Group.Name === ASSET_GROUP), false);

  const malformed = await env.send({
    requestId: "req-bad", command: "puppetSize.set", controlId: "puppet-size",
    controlRevision: 1, operationId: "op-bad", payload: { adjustmentCm: 15, lockEnabled: false }
  });
  assert.equal(malformed.status, "error");
  assert.equal(env.game.player.HeightRatio, 0.95);

  const locked = await env.send({
    requestId: "req-lock", command: "puppetSize.set", controlId: "puppet-size",
    controlRevision: 1, operationId: "op-lock", payload: { adjustmentCm: -150, lockEnabled: true }
  });
  assert.equal(locked.status, "ok", JSON.stringify(locked.error));
  assert.equal(locked.result.adjustmentCm, -150);
  assert.equal(locked.result.lockEnabled, true);
  assert.equal(locked.result.assetName, "PuppetClient_Height_M150");
  assert.equal(locked.result.targetRatio, 0.65);
  assert.equal(locked.result.effectiveHeightCm, 105);
  assert.equal(locked.result.applied, true);
  assert.equal(locked.result.synchronised, true);
  assert.equal(locked.result.appliedHeightCm, 105);
  assert.equal(env.game.player.HeightRatio, 0.65);
  assert.equal(env.game.player.Appearance.find(item => item.Asset.Group.Name === ASSET_GROUP).Asset.Name, "PuppetClient_Height_M150");
  assert.equal(env.game.hookCount("CharacterAppearanceSetHeightModifiers"), 1);
  assert.equal(env.game.syncCalls(), 1);
  assert.equal(env.game.itemUpdateCalls().length, 1);
  assert.equal(env.store.getImposedControl("1", "puppet-size").enabled, true);
  const presenceIndex = env.sent.findIndex(packet => packet.kind === "presence" && packet.metadata && packet.metadata.puppetSize);
  const responseIndex = env.sent.findIndex(packet => packet.kind === "response" && packet.requestId === "req-lock");
  assert.ok(presenceIndex >= 0 && responseIndex >= 0 && responseIndex < presenceIndex,
    "response is sent before presence metadata");
  const savedSettings = env.extensionSettings();
  env.stop();
  assert.equal(env.game.hookCount(), 0, "stopping removes the render hook");
  assert.equal(env.game.player.Appearance.some(item => item.Asset.Group.Name === ASSET_GROUP), false,
    "stopping removes the owned PC item");

  // Reload restores the enabled lock and recreates one PC item.
  const reloaded = createCoreEnv({ initialExtensionSettings: savedSettings });
  assert.equal(reloaded.game.hookCount("CharacterAppearanceSetHeightModifiers"), 1);
  const restored = await reloaded.puppet.restorePersistedCommands();
  assert.ok(restored.includes("puppet-size"), "enabled lock is restored");
  assert.equal(reloaded.game.player.HeightRatio, 0.65);
  assert.equal(reloaded.game.player.Appearance.find(item => item.Asset.Group.Name === ASSET_GROUP).Asset.Name, "PuppetClient_Height_M150");
  assert.equal(reloaded.game.hookCount("CharacterAppearanceSetHeightModifiers"), 1, "restore reuses the one hook");
  const reopen = await reloaded.send({
    requestId: "req-reopen", command: "puppetSize.get", payload: {}, controlRevision: 1
  });
  assert.equal(reopen.status, "ok");
  assert.equal(reopen.result.adjustmentCm, -150);
  assert.equal(reopen.result.effectiveHeightCm, 105);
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
  assert.equal(reloaded.game.player.Appearance.some(item => item.Asset.Group.Name === ASSET_GROUP), false);
  assert.equal(reloaded.game.hookCount("CharacterAppearanceSetHeightModifiers"), 1);
  const unlockedRecord = reloaded.store.getImposedControl("1", "puppet-size");
  assert.equal(unlockedRecord.enabled, false);
  const savedUnlocked = reloaded.extensionSettings();
  reloaded.stop();

  const afterUnlockReload = createCoreEnv({ initialExtensionSettings: savedUnlocked });
  const restoredAfterUnlock = await afterUnlockReload.puppet.restorePersistedCommands();
  assert.equal(restoredAfterUnlock.includes("puppet-size"), false, "disabled lock is not restored");
  assert.equal(afterUnlockReload.game.player.HeightRatio, 0.95);
  assert.equal(afterUnlockReload.game.player.Appearance.some(item => item.Asset.Group.Name === ASSET_GROUP), false);
  const previewRestore = await afterUnlockReload.send({
    requestId: "req-preview", command: "puppetSize.get", payload: {}, controlRevision: 1
  });
  assert.equal(previewRestore.status, "ok");
  assert.equal(previewRestore.result.adjustmentCm, 30, "unlocked selected value is restored");
  assert.equal(previewRestore.result.lockEnabled, false);
  assert.equal(previewRestore.result.applied, false);
  assert.equal(previewRestore.result.effectiveHeightCm, 177);
  assert.equal(afterUnlockReload.game.player.HeightRatio, 0.95);
  afterUnlockReload.stop();

  // Role-swap/reset cleanup removes only PC's modifier and tombstones the record.
  const resetEnv = createCoreEnv();
  const resetLock = await resetEnv.send({
    requestId: "req-lock-2", command: "puppetSize.set", controlId: "puppet-size",
    controlRevision: 1, operationId: "op-lock-2", payload: { adjustmentCm: -60, lockEnabled: true }
  });
  assert.equal(resetLock.status, "ok");
  assert.equal(resetEnv.game.player.HeightRatio, 0.83, "-60 cm uses full range (0.95 - 0.12)");
  assert.equal(resetEnv.game.player.Appearance.find(item => item.Asset.Group.Name === ASSET_GROUP).Asset.Name, "PuppetClient_Height_M60");
  const didReset = await resetEnv.puppet.resetControlsForRoleSwap({
    previousPuppeteerId: "1", transactionId: "tx-size-reset", reason: "test-reset"
  });
  assert.equal(didReset.ok, true, JSON.stringify(didReset));
  assert.ok(didReset.reset.includes("puppet-size"));
  assert.equal(resetEnv.game.player.HeightRatio, 0.95);
  assert.equal(resetEnv.game.player.Appearance.some(item => item.Asset.Group.Name === ASSET_GROUP), false);
  assert.equal(resetEnv.game.hookCount("CharacterAppearanceSetHeightModifiers"), 1, "receiver hook remains while runtime lives");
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
  assert.equal(Controls.effectiveEnabled("puppet-size", { adjustmentCm: -150, lockEnabled: true }, "set"), true);
  assert.equal(Controls.effectiveEnabled("puppet-size", { adjustmentCm: 0, lockEnabled: true }, "set"), true);
  assert.equal(Controls.effectiveEnabled("puppet-size", { adjustmentCm: 80, lockEnabled: true }, "set"), true);
  assert.equal(Controls.effectiveEnabled("puppet-size", { adjustmentCm: -150, lockEnabled: false }, "set"), false);
  assert.equal(window.PuppetClientActivityLog.controlLabel("puppetSize.set"), "Puppet Size");
  const Active = window.PuppetClientActiveModel;
  const peer = { id: "2", label: "Puppet", bonded: true, metadata: {} };
  const snap = state => ({ peer, record: null, state, confirmedState: null, draft: null });
  assert.equal(Active.isActive("puppet-size", snap({ adjustmentCm: -150, lockEnabled: true })), true);
  assert.equal(Active.isActive("puppet-size", snap({ adjustmentCm: -150, lockEnabled: false })), false);
  assert.equal(Active.isActive("puppet-size", {
    peer: { ...peer, metadata: { puppetSize: { lockEnabled: true, adjustmentCm: -150 } } },
    record: null, state: null, confirmedState: null, draft: null
  }), true);
  const plan = window.PuppetClientActiveActions.planDisable("puppet-size", snap({ adjustmentCm: -150, lockEnabled: true }));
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
  assert.ok(bcSource.includes("PuppetClient_Height"), "uses the PC-owned group");
  assert.equal(/InventoryWear\([^)]*额外身高_Luzi/.test(bcSource), false, "never writes Echo's group");
  const controlSource = requireSource(FILES.control);
  assert.equal(/\bsetInterval\s*\(|\brequestAnimationFrame\s*\(|\bMutationObserver\b/.test(controlSource), false,
    "UI must not poll, loop or observe");
  assert.equal(/\binnerHTML\b|\b(?:eval|new Function)\s*\(/.test(controlSource), false,
    "UI must not inject HTML or evaluate strings");

  // Natural refreshes are idle work only: no new hooks, writes or messages.
  const env = createBCEnv();
  const bc = env.create();
  bc.apply({ adjustmentCm: -150, lockEnabled: true });
  env.game.resetCounts();
  for (let i = 0; i < 20; i += 1) env.game.CharacterRefresh(env.game.player, false, false);
  assert.equal(env.game.hookCount(), 1, "natural refreshes never add hooks");
  assert.equal(env.game.player.HeightRatio, 0.65);
  assert.equal(env.game.syncCalls(), 0, "natural refreshes never send Puppet Size updates");
  assert.equal(env.game.writeCalls().length, 0);
  for (let i = 0; i < 20; i += 1) env.game.CharacterRefresh(env.game.other, false, false);
  assert.equal(env.game.other.HeightRatio, 0.98, "unrelated characters are untouched");
  bc.apply({ adjustmentCm: 0, lockEnabled: false });
  env.game.resetCounts();
  for (let i = 0; i < 10; i += 1) env.game.CharacterRefresh(env.game.player, false, false);
  assert.equal(env.game.player.HeightRatio, 0.95, "unlocked character stays at native height");
  assert.equal(env.game.syncCalls(), 0);
  assert.equal(env.game.writeCalls().length, 0);
  bc.destroy();
  assert.equal(env.game.hookCount(), 0);
});
