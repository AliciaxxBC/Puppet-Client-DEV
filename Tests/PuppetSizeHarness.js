"use strict";

// Compact Bondage Club mock for focused Puppet Size tests. Models the current
// BC behavior that matters: AllowCustomize wardrobe filter, free Value:0
// assets, async AssetBuildDescription overwrites, AssetLoadAll array resets
// with stale maps, CharacterRefresh -> CharacterAppearanceSetHeightModifiers,
// and DrawAssetPreview file requests.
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

const FAMILY = "Female3DCG";
const GROUP = "PuppetClient_Height";
const ECHO_GROUP = "额外身高_Luzi";
const ALL_CM = Object.freeze(Array.from({ length: 24 }, (_, i) => -150 + i * 10));
const FILES = Object.freeze({
  shared: "Features/Puppet-Size-Shared.js",
  bc: "Features/Puppet-Size-BC.js",
  executor: "Features/Executors/Puppet-Size.js",
  control: "Features/Controls/Puppet-Size.js"
});
const round6 = value => {
  const rounded = Math.round(value * 1e6) / 1e6;
  return Object.is(rounded, -0) || rounded === 0 ? 0 : rounded;
};
const assetNameForCm = cm => cm < 0
  ? "PuppetClient_Height_M" + Math.abs(cm)
  : cm > 0 ? "PuppetClient_Height_P" + cm : "PuppetClient_Height_0";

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
  let refreshCalls = [];
  let syncCalls = 0;
  let itemUpdateCalls = [];
  let writeCalls = [];
  let removeCalls = [];
  let previewRequests = [];
  let previewBoxes = [];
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

  function makeGroup(name, def = {}, family = FAMILY) {
    return {
      Family: family,
      Name: name,
      Description: name,
      Asset: [],
      Category: def.Category == null ? "Appearance" : def.Category,
      IsDefault: def.Default == null ? true : def.Default,
      AllowNone: def.AllowNone == null ? true : def.AllowNone,
      AllowCustomize: def.AllowCustomize == null ? true : def.AllowCustomize,
      AllowColorize: def.AllowColorize == null ? true : def.AllowColorize,
      Random: def.Random == null ? true : def.Random,
      Clothing: def.Clothing == null ? false : def.Clothing,
      BodyCosplay: def.BodyCosplay == null ? false : def.BodyCosplay,
      HasPreviewImages: def.HasPreviewImages == null ? true : def.HasPreviewImages,
      IsAppearance() { return this.Category === "Appearance"; }
    };
  }

  function registerLiveAsset(group, assetDef) {
    const asset = {
      Name: assetDef.Name,
      Description: assetDef.Name,
      Group: group,
      Visible: assetDef.Visible == null ? true : assetDef.Visible,
      Wear: assetDef.Wear == null ? true : assetDef.Wear,
      Enable: assetDef.Enable == null ? true : assetDef.Enable,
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
    const group = makeGroup(name, { ...groupDef, Category: groupDef.Category || "Appearance" }, family);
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
    return registerLiveAsset(group, assetDef);
  }

  function seedForeignGroup() {
    const groupDef = { Group: GROUP, Category: "Appearance", Default: false, Random: false, Asset: [] };
    const group = AssetGroupAdd(FAMILY, groupDef);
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
      AssetFamily: FAMILY,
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
    const base = AssetGet(FAMILY, "Height", assetName);
    const asset = base ? { ...base, ZoomModifier: zoom } : {
      Name: assetName,
      Group: { Name: "Height", Family: FAMILY },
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
    let next = fallback || (() => undefined);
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

  function CharacterLoadCanvas(character) {
    runHook("CharacterLoadCanvas", [character], () =>
      runHook("CharacterAppearanceSetHeightModifiers", [character],
        () => baseModifier(character)));
  }

  function CharacterRefresh(character, push, refreshDialog) {
    if (refreshError) throw refreshError;
    const shouldPush = push === undefined ? true : push !== false;
    refreshCalls.push({ character, push: shouldPush, refreshDialog: refreshDialog !== false });
    runHook("CharacterRefresh", [character, shouldPush, refreshDialog], () => {
      CharacterLoadCanvas(character);
      if (shouldPush && character === player) {
        if (syncError) throw syncError;
        syncCalls += 1;
      }
    });
  }

  function ServerPlayerAppearanceSync() {
    if (syncError) throw syncError;
    syncCalls += 1;
  }

  function ChatRoomCharacterItemUpdate(character, group) {
    if (updateError) throw updateError;
    itemUpdateCalls.push({ character, group });
  }

  function InventoryWear(character, name, group, color, difficulty, property, extended, refresh) {
    if (writeError) throw writeError;
    const asset = AssetGet(FAMILY, group, name);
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

  function CharacterAppearanceSetItem(character, group, asset, itemOptions) {
    if (asset == null) {
      removeItem(character, group);
      return null;
    }
    removeItem(character, group);
    const item = {
      Asset: asset,
      Group: group,
      Color: itemOptions && Array.isArray(itemOptions.color) ? itemOptions.color.slice() : [],
      Property: {},
      Difficulty: (Number(asset.Difficulty) || 0) +
        (itemOptions && Number.isFinite(itemOptions.difficultyFactor) ? itemOptions.difficultyFactor : 0)
    };
    character.Appearance.push(item);
    return item;
  }

  function InventoryGet(character, group) {
    return findItem(character, group);
  }

  function AssetBuildDescription(family) {
    for (const group of liveGroups) {
      if (group.Family !== family) continue;
      group.Description = "MISSING ASSETGROUP DESCRIPTION: " + group.Name;
    }
    for (const asset of liveAssets) {
      if (asset.Group.Family !== family) continue;
      asset.Description = "MISSING ASSET DESCRIPTION: " + asset.Group.Name + ":" + asset.Name;
    }
  }

  function DrawPreviewBox(x, y, imagePath, description, drawOptions) {
    previewBoxes.push({ x, y, path: imagePath, description, options: drawOptions });
  }

  function DrawAssetPreview(x, y, asset, drawOptions) {
    return runHook("DrawAssetPreview", [x, y, asset, drawOptions], () => {
      previewRequests.push(`${asset.Group.Name}/Preview/${asset.Name}.png`);
      DrawPreviewBox(x, y, `${asset.Group.Name}/Preview/${asset.Name}.png`, asset.Description, drawOptions);
    });
  }

  // Real Change Clothes group filter (Appearance.js) plus free-asset inventory filter.
  function wardrobeGroups() {
    return liveGroups.filter(group =>
      group.Family === FAMILY && group.IsAppearance() && group.AllowCustomize === true);
  }

  function wardrobeAssetsForPack() {
    const group = liveGroups.find(item => item.Name === GROUP);
    if (!group) return [];
    return group.Asset.filter(asset =>
      asset.Enable !== false && asset.Wear !== false &&
      (asset.Value === 0 || options.owned === true));
  }

  // Models a wardrobe click: sets the item and calls CharacterRefresh(Player)
  // with default Push=true, without ChatRoomCharacterItemUpdate.
  function wardrobeSelect(assetName) {
    const asset = assetName ? AssetGet(FAMILY, GROUP, assetName) : null;
    CharacterAppearanceSetItem(player, GROUP, asset);
    CharacterRefresh(player);
  }

  // Models Change Clothes Cancel/Restore: BC's CharacterAppearanceExit calls
  // CharacterAppearanceRestore then CharacterLoadCanvas directly, with no
  // CharacterRefresh and no account sync push.
  function wardrobeRestore(assetName) {
    const asset = assetName ? AssetGet(FAMILY, GROUP, assetName) : null;
    CharacterAppearanceSetItem(player, GROUP, asset);
    CharacterLoadCanvas(player);
  }

  const modApi = options.modApi === false ? null : {
    hookFunction(name, priority, callback) {
      if (options.hookFailure === true && name === "CharacterAppearanceSetHeightModifiers") {
        throw new Error("simulated height hook failure");
      }
      const id = ++hookSeq;
      hooks.get(name) || hooks.set(name, []);
      hooks.get(name).push({ id, name, priority, callback });
      return () => {
        const current = hooks.get(name) || [];
        hooks.set(name, current.filter(item => item.id !== id));
      };
    }
  };

  const game = {
    player, other, liveGroups, liveAssets, groups, catalog, hooks, modApi,
    AssetGroupAdd, AssetAdd, AssetGet, AssetGroupGet,
    AssetBuildDescription,
    AssetLoadAll() {
      return runHook("AssetLoadAll", [], () => loadBuiltIns());
    },
    DrawPreviewBox, DrawAssetPreview,
    CharacterAppearanceSetHeightModifiers, CharacterLoadCanvas, CharacterRefresh,
    ServerPlayerAppearanceSync, ChatRoomCharacterItemUpdate,
    InventoryWear, InventoryRemove, CharacterAppearanceSetItem, InventoryGet,
    makeHeightItem, findItem, removeItem, rebuildPlayerHeight,
    wardrobeGroups, wardrobeAssetsForPack, wardrobeSelect, wardrobeRestore,
    render(character) {
      return runHook("CharacterAppearanceSetHeightModifiers", [character], () => baseModifier(character));
    },
    attachItem(character, groupName, assetName, extra = {}) {
      const asset = AssetGet(FAMILY, groupName, assetName) || {
        Name: assetName,
        Group: { Name: groupName, Family: FAMILY },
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
      return game.attachItem(character, GROUP, assetName, extra);
    },
    setHeight(assetName, zoom) { currentAsset = assetName; currentZoom = zoom; rebuildPlayerHeight(); },
    setForceFullHeight(value) { forceFullHeight = value === true; rebuildPlayerHeight(); },
    setRefreshError(error) { refreshError = error || null; },
    setSyncError(error) { syncError = error || null; },
    setUpdateError(error) { updateError = error || null; },
    setWriteError(error) { writeError = error || null; },
    setRemoveError(error) { removeError = error || null; },
    resetCounts() {
      refreshCalls = []; syncCalls = 0; itemUpdateCalls = [];
      writeCalls = []; removeCalls = []; previewRequests = []; previewBoxes = [];
    },
    refreshCalls: () => refreshCalls,
    syncCalls: () => syncCalls,
    itemUpdateCalls: () => itemUpdateCalls,
    writeCalls: () => writeCalls,
    removeCalls: () => removeCalls,
    previewRequests: () => previewRequests.slice(),
    previewBoxes: () => previewBoxes.slice(),
    hookCount(name) {
      if (name) return (hooks.get(name) || []).length;
      return [...hooks.values()].reduce((sum, list) => sum + list.length, 0);
    },
    hookList(name) { return (hooks.get(name) || []).slice(); },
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
  window.AssetBuildDescription = game.AssetBuildDescription;
  window.DrawPreviewBox = game.DrawPreviewBox;
  window.DrawAssetPreview = game.DrawAssetPreview;
  window.CharacterAppearanceSetHeightModifiers = game.CharacterAppearanceSetHeightModifiers;
  window.CharacterLoadCanvas = game.CharacterLoadCanvas;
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
  const before = typeof options.beforeBC === "function" ? options.beforeBC : null;
  const context = vm.createContext({
    window, console: silentConsole, Date, Math, JSON, Object, Array, Number, String, Boolean,
    RegExp, Map, Set, Promise
  });
  vm.runInContext(requireSource(FILES.shared), context, { filename: FILES.shared });
  if (before) before(window, game);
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
  const announcements = [];
  const puppet = {
    id: "2",
    registerCommand(name, handler, metadata) {
      commands.set(name, { handler, metadata });
      return () => { commands.delete(name); };
    },
    registerPresenceProvider(provider) {
      presenceProvider = provider;
      return () => { if (presenceProvider === provider) presenceProvider = null; };
    },
    getPuppeteers() { return options.puppeteers || []; },
    announce(metadata, peerId) { announcements.push({ metadata, peerId }); return true; }
  };
  return {
    ...env, commands, puppet, module: capturedModule, announcements,
    presence: () => (typeof presenceProvider === "function" ? presenceProvider() : null),
    register() {
      assert.ok(capturedModule, "executor module must register with the composer");
      return capturedModule.register(puppet);
    }
  };
}

module.exports = {
  root, read, requireSource, plain, silentConsole, FAMILY, GROUP, ECHO_GROUP, ALL_CM, FILES,
  round6, assetNameForCm, loadShared, createBCEnv, createExecutorEnv, createMockBC, attachGame
};
