"use strict";

// Minimal Bondage Club fake for the Puppet Size rebuild tests. It mirrors the
// current BC behavior the feature relies on: real AssetGroupAdd/AssetAdd
// semantics (group def required, Description = asset Name), AssetLoadAll array
// resets with stale lookup maps, async AssetBuildDescription overwrites,
// Mod SDK priority/next hook order, CharacterRefresh ->
// CharacterAppearanceSetHeightModifiers, DrawAssetPreview preview paths, and
// free Value:0 Change Clothes inventory.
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
const ALL_CM = Object.freeze(Array.from({ length: 24 }, (_, i) => -150 + i * 10));
const FILES = Object.freeze({
  shared: "Features/Puppet-Size-Shared.js",
  wardrobe: "Features/Puppet-Size-Wardrobe.js",
  bc: "Features/Puppet-Size-BC.js",
  executor: "Features/Executors/Puppet-Size.js",
  control: "Features/Controls/Puppet-Size.js"
});
const round6 = value => {
  const rounded = Math.round(value * 1000000) / 1000000;
  return Object.is(rounded, -0) || rounded === 0 ? 0 : rounded;
};
const assetNameForCm = cm => cm < 0
  ? "PuppetClient_Height_M" + Math.abs(cm)
  : cm > 0 ? "PuppetClient_Height_P" + cm : "PuppetClient_Height_0";
const assetDescriptionForCm = cm =>
  cm === 0 ? "0 cm" : (cm > 0 ? "+" : "-") + Math.abs(cm) + " cm";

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
  let addGroupCalls = 0;
  let addAssetCalls = [];
  let refreshCalls = [];
  let syncCalls = 0;
  let itemUpdateCalls = [];
  let writeCalls = [];
  let removeCalls = [];
  let previewRequests = [];
  let previewBoxes = [];

  const groupsMap = new Map();
  const assetMap = new Map();
  const liveGroups = [];
  const liveAssets = [];
  const keyFor = (group, name) => String(group) + "/" + String(name);

  function makeGroup(name, def = {}, family = FAMILY) {
    const allowNone = typeof def.AllowNone === "boolean" ? def.AllowNone : true;
    return {
      Family: family,
      Name: name,
      Description: name,
      Asset: [],
      Category: def.Category == null ? "Appearance" : def.Category,
      IsDefault: def.Default == null ? true : def.Default,
      AllowNone: allowNone,
      AllowCustomize: typeof def.AllowCustomize === "boolean" ? def.AllowCustomize : true,
      AllowColorize: typeof def.AllowColorize === "boolean" ? def.AllowColorize : true,
      Random: typeof def.Random === "boolean" ? def.Random : true,
      Clothing: def.Clothing === true,
      BodyCosplay: def.BodyCosplay === true,
      HasPreviewImages: typeof def.HasPreviewImages === "boolean" ? def.HasPreviewImages : allowNone,
      Priority: def.Priority == null ? 0 : def.Priority,
      IsAppearance() { return this.Category === "Appearance"; }
    };
  }

  function registerAsset(group, def) {
    const asset = {
      Name: def.Name,
      // Real BC AssetAdd ignores AssetDef.Description and uses AssetDef.Name.
      Description: def.Name,
      Group: group,
      Visible: def.Visible == null ? true : def.Visible,
      Wear: def.Wear == null ? true : def.Wear,
      Enable: def.Enable == null ? true : def.Enable,
      Random: def.Random == null ? true : def.Random,
      Value: def.Value == null ? 0 : def.Value,
      AllowLock: def.AllowLock === true,
      DialogSortOverride: def.DialogSortOverride,
      ZoomModifier: Math.max(0.9, Math.min(1.0, def.Zoom == null ? 1 : def.Zoom)),
      Difficulty: def.Difficulty == null ? 0 : def.Difficulty,
      DefaultColor: [],
      Layer: [{}],
      DynamicAllowInventoryAdd() { return true; }
    };
    group.Asset.push(asset);
    liveAssets.push(asset);
    assetMap.set(keyFor(group.Name, asset.Name), asset);
    return asset;
  }

  function loadBuiltIns() {
    // Real BC AssetLoadAll resets only the live Asset/AssetGroup arrays; the
    // lookup maps keep stale entries (overwritten as assets re-register).
    liveGroups.length = 0;
    liveAssets.length = 0;
    const heightGroup = makeGroup("Height", { AllowNone: false, Default: true }, FAMILY);
    groupsMap.set("Height", heightGroup);
    liveGroups.push(heightGroup);
    for (let value = 900; value <= 1000; value += 10) {
      registerAsset(heightGroup, {
        Name: "H" + String(value).padStart(4, "0"),
        Zoom: value / 1000,
        Value: 0
      });
    }
  }

  function AssetGroupAdd(family, groupDef) {
    if (options.registrationFailure === true) throw new Error("simulated registration failure");
    if (!groupDef || typeof groupDef.Group !== "string" || !groupDef.Group) {
      throw new Error("missing group name");
    }
    addGroupCalls += 1;
    const group = makeGroup(groupDef.Group, groupDef, family);
    groupsMap.set(group.Name, group);
    liveGroups.push(group);
    return group;
  }

  function AssetAdd(group, assetDef, extendedConfig, groupDef) {
    if (options.registrationFailure === true) throw new Error("simulated registration failure");
    // Real BC finds the GroupDef in AssetFemale3DCG or uses the 4th argument.
    const resolved = groupDef && typeof groupDef === "object" ? groupDef : null;
    if (!resolved || resolved.Group !== (group && group.Name)) {
      throw new Error("Missing group definition object for " + (assetDef && assetDef.Name));
    }
    addAssetCalls.push({ group: group.Name, name: assetDef.Name, withGroupDef: true });
    return registerAsset(group, assetDef);
  }

  function AssetGet(family, group, name) { return assetMap.get(keyFor(group, name)) || null; }
  function AssetGroupGet(family, group) { return groupsMap.get(group) || null; }

  const player = {
    MemberNumber: Number(options.ownId || 2),
    Name: "Puppet",
    AssetFamily: FAMILY,
    Appearance: [],
    HeightRatio: 1,
    VisualSettings: {},
    IsPlayer() { return this === game.player; }
  };
  const other = {
    MemberNumber: 999,
    Name: "Other",
    AssetFamily: FAMILY,
    Appearance: [],
    HeightRatio: 1,
    VisualSettings: {},
    IsPlayer() { return false; }
  };

  function makeHeightItem(assetName, zoom) {
    if (!assetName) return null;
    const base = AssetGet(FAMILY, "Height", assetName);
    const asset = base ? { ...base, ZoomModifier: zoom } : {
      Name: assetName,
      Description: assetName,
      Group: { Name: "Height", Family: FAMILY },
      ZoomModifier: zoom,
      Difficulty: 0
    };
    return { Asset: asset, Group: "Height", Color: [], Property: {}, Difficulty: 0 };
  }

  function makeClothingItem() {
    return {
      Asset: { Name: "Shirt", Group: { Name: "Clothes", Family: FAMILY }, Difficulty: 0 },
      Group: "Clothes",
      Color: ["Default"],
      Property: {},
      Difficulty: 0
    };
  }

  function findItem(character, group) {
    if (!character || !Array.isArray(character.Appearance)) return null;
    return character.Appearance.find(item =>
      item && item.Asset && item.Asset.Group && item.Asset.Group.Name === group) || null;
  }

  function removeItem(character, group) {
    if (!character || !Array.isArray(character.Appearance)) return [];
    const removed = character.Appearance.filter(item =>
      item && item.Asset && item.Asset.Group && item.Asset.Group.Name === group);
    character.Appearance = character.Appearance.filter(item =>
      !(item && item.Asset && item.Asset.Group && item.Asset.Group.Name === group));
    return removed;
  }

  function attachItem(character, groupName, assetName, extra = {}) {
    const known = AssetGet(FAMILY, groupName, assetName);
    const asset = known || {
      Name: assetName,
      Description: assetName,
      Group: { Name: groupName, Family: FAMILY },
      Difficulty: 0
    };
    removeItem(character, groupName);
    const item = {
      Asset: asset,
      Group: groupName,
      Color: Array.isArray(extra.color) ? extra.color.slice() : [],
      Property: extra.property && typeof extra.property === "object" ? plain(extra.property) : {},
      Difficulty: Number.isFinite(extra.difficulty) ? extra.difficulty : 0
    };
    character.Appearance.push(item);
    return item;
  }

  function baseModifier(character) {
    if (!character) return;
    const force = player.VisualSettings && player.VisualSettings.ForceFullHeight === true;
    if (force) { character.HeightRatio = 1; return; }
    const item = findItem(character, "Height");
    const zoom = item && item.Asset ? Number(item.Asset.ZoomModifier) : 1;
    character.HeightRatio = Math.max(0, Math.min(1, Number.isFinite(zoom) ? zoom : 1));
  }

  function runHook(name, args, fallback) {
    const list = (hooks.get(name) || []).slice().sort((a, b) => b.priority - a.priority);
    let next = typeof fallback === "function" ? fallback : () => undefined;
    for (let i = list.length - 1; i >= 0; i -= 1) {
      const callback = list[i].callback;
      const previous = next;
      next = nextArgs => callback(nextArgs, previous);
    }
    return next(args);
  }

  function CharacterAppearanceSetHeightModifiers(character) {
    return runHook("CharacterAppearanceSetHeightModifiers", [character], () => baseModifier(character));
  }

  function CharacterLoadCanvas(character) {
    return runHook("CharacterLoadCanvas", [character], () =>
      CharacterAppearanceSetHeightModifiers(character));
  }

  function ServerPlayerAppearanceSync() { syncCalls += 1; }

  function CharacterRefresh(character, push, refreshDialog) {
    const shouldPush = push === undefined ? true : push !== false;
    refreshCalls.push({ character, push: shouldPush, refreshDialog: refreshDialog !== false });
    CharacterLoadCanvas(character);
    if (shouldPush && character === player) ServerPlayerAppearanceSync();
  }

  function ChatRoomCharacterItemUpdate(character, group) {
    itemUpdateCalls.push({ character, group });
  }

  function InventoryWear(character, name, group, color, difficulty, memberNumber, craft, refresh) {
    const asset = AssetGet(FAMILY, group, name);
    if (!asset) return null;
    removeItem(character, group);
    const item = {
      Asset: asset,
      Group: group,
      Color: Array.isArray(color) ? color.slice() : [],
      Property: {},
      Difficulty: (Number(asset.Difficulty) || 0) + (Number.isFinite(difficulty) ? difficulty : 0)
    };
    character.Appearance.push(item);
    writeCalls.push({ character, name, group, color, refresh });
    if (refresh === true) CharacterRefresh(character, true, false);
    return item;
  }

  function InventoryRemove(character, group, refresh) {
    const removed = removeItem(character, group);
    removeCalls.push({ character, group, removed: removed.length });
    if (refresh === true) CharacterRefresh(character, true, false);
    return removed;
  }

  function CharacterAppearanceSetItem(character, group, asset, color, difficultyFactor) {
    if (asset == null) { removeItem(character, group); return null; }
    removeItem(character, group);
    const item = {
      Asset: asset,
      Group: group,
      Color: [],
      Property: {},
      Difficulty: (Number(asset.Difficulty) || 0) +
        (Number.isFinite(difficultyFactor) ? difficultyFactor : 0)
    };
    character.Appearance.push(item);
    return item;
  }

  function InventoryGet(character, group) { return findItem(character, group); }

  function AssetLoadAll() {
    return runHook("AssetLoadAll", [], () => { loadBuiltIns(); });
  }

  function AssetBuildDescription(family) {
    return runHook("AssetBuildDescription", [family], () => {
      for (const group of liveGroups) {
        if (group.Family === family) group.Description = "MISSING ASSETGROUP DESCRIPTION: " + group.Name;
      }
      for (const asset of liveAssets) {
        if (asset.Group.Family === family) {
          asset.Description = "MISSING ASSET DESCRIPTION: " + asset.Group.Name + ":" + asset.Name;
        }
      }
    });
  }

  function DrawPreviewBox(x, y, imagePath, description, drawOptions) {
    previewBoxes.push({ x, y, path: imagePath, description, options: drawOptions });
  }

  function DrawAssetPreview(x, y, asset, drawOptions) {
    return runHook("DrawAssetPreview", [x, y, asset, drawOptions], () => {
      const imagePath = "Assets/" + FAMILY + "/" + asset.Group.Name + "/Preview/" + asset.Name + ".png";
      previewRequests.push(imagePath);
      DrawPreviewBox(x, y, imagePath, asset.Description, drawOptions);
    });
  }

  // Real Change Clothes group filter + free asset inventory filter.
  function wardrobeGroups() {
    return liveGroups.filter(group =>
      group.Family === FAMILY && group.IsAppearance() && group.AllowCustomize === true);
  }

  function wardrobeAssetsForPack() {
    const group = liveGroups.find(item => item.Name === GROUP);
    if (!group) return [];
    return group.Asset.filter(asset =>
      asset.Enable !== false && asset.Wear !== false && asset.Value === 0);
  }

  // Simulates a Change Clothes click on the Player: sets the item and runs
  // CharacterRefresh(Player) with BC's default Push=true.
  function wardrobeSelect(assetName) {
    const asset = assetName ? AssetGet(FAMILY, GROUP, assetName) : null;
    CharacterAppearanceSetItem(player, GROUP, asset);
    CharacterRefresh(player);
  }

  // Simulates a room single-item/full sync for the Player without the local
  // account push (only the canvas rebuild).
  function remoteApply(assetName) {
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
      if (!hooks.has(name)) hooks.set(name, []);
      hooks.get(name).push({ id, name, priority, callback });
      return () => {
        const current = hooks.get(name) || [];
        hooks.set(name, current.filter(item => item.id !== id));
      };
    }
  };

  function resetCounts() {
    refreshCalls = [];
    syncCalls = 0;
    itemUpdateCalls = [];
    writeCalls = [];
    removeCalls = [];
    previewRequests = [];
    previewBoxes = [];
  }

  const game = {
    player, other, liveGroups, liveAssets, groupsMap, assetMap, hooks, modApi,
    AssetGroupAdd, AssetAdd, AssetGet, AssetGroupGet, AssetLoadAll, AssetBuildDescription,
    DrawPreviewBox, DrawAssetPreview, CharacterAppearanceSetHeightModifiers,
    CharacterLoadCanvas, CharacterRefresh, ServerPlayerAppearanceSync,
    ChatRoomCharacterItemUpdate, InventoryWear, InventoryRemove,
    CharacterAppearanceSetItem, InventoryGet,
    attachItem, makeHeightItem, makeClothingItem, findItem, removeItem,
    wardrobeGroups, wardrobeAssetsForPack, wardrobeSelect, remoteApply,
    render(character) { return CharacterAppearanceSetHeightModifiers(character); },
    attachPCItem(character, assetName, extra) { return attachItem(character, GROUP, assetName, extra); },
    resetCounts,
    refreshCalls: () => refreshCalls.slice(),
    syncCalls: () => syncCalls,
    itemUpdateCalls: () => itemUpdateCalls.slice(),
    writeCalls: () => writeCalls.slice(),
    removeCalls: () => removeCalls.slice(),
    previewRequests: () => previewRequests.slice(),
    previewBoxes: () => previewBoxes.slice(),
    hookCount(name) {
      if (name) return (hooks.get(name) || []).length;
      return [...hooks.values()].reduce((sum, list) => sum + list.length, 0);
    },
    hookList(name) { return (hooks.get(name) || []).slice(); },
    addGroupCalls: () => addGroupCalls,
    addAssetCalls: () => addAssetCalls.slice(),
    runHook
  };

  loadBuiltIns();
  player.Appearance = [makeHeightItem("H0950", 0.95), makeClothingItem()];
  player.HeightRatio = 0.95;
  other.Appearance = [makeHeightItem("H0980", 0.98)];
  other.HeightRatio = 0.98;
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
  const context = vm.createContext({
    window, console: silentConsole,
    Date, Math, JSON, Object, Array, Number, String, Boolean, RegExp, Map, Set, Promise
  });
  const runSource = relative => vm.runInContext(requireSource(relative), context, { filename: relative });
  if (options.foreignGroup === true) {
    const foreignDef = { Group: GROUP, AllowCustomize: true, Category: "Appearance", Default: false, Random: false, Asset: [] };
    const foreignGroup = game.AssetGroupAdd(FAMILY, foreignDef);
    game.AssetAdd(foreignGroup, { Name: "ForeignHeightItem", Visible: false, Random: false }, undefined, foreignDef);
  }
  runSource(FILES.shared);
  runSource(FILES.wardrobe);
  runSource(FILES.bc);
  const env = {
    window, context, game, shared: window.PuppetClientPuppetSizeShared,
    wardrobe: window.PuppetClientPuppetSizeWardrobe,
    bc: window.PuppetClientPuppetSizeBC,
    runSource,
    create(extra) {
      return window.PuppetClientPuppetSizeBC.create({ modApi: game.modApi, ...(extra || {}) });
    }
  };
  assert.ok(env.shared, "PuppetClientPuppetSizeShared must be exported");
  assert.ok(env.wardrobe, "PuppetClientPuppetSizeWardrobe must be exported");
  assert.ok(env.bc, "PuppetClientPuppetSizeBC must be exported");
  return env;
}

function createExecutorEnv(options = {}) {
  const env = createBCEnv(options);
  const { window, context, game } = env;
  let capturedModule = null;
  window.PuppetClientPuppetFeatures = {
    registerModule(definition) {
      capturedModule = definition;
      return () => {};
    }
  };
  if (options.noModSdk === true) window.PuppetClientModSDK = null;
  vm.runInContext(requireSource(FILES.executor), context, { filename: FILES.executor });

  const commands = new Map();
  let presenceProvider = null;
  const announcements = [];
  const puppeteers = options.puppeteers || [{ id: "1" }];
  const puppet = {
    id: String(options.ownId || "2"),
    registerCommand(name, handler, metadata) {
      commands.set(name, { handler, metadata });
      return () => { commands.delete(name); };
    },
    registerPresenceProvider(provider) {
      presenceProvider = provider;
      return () => { if (presenceProvider === provider) presenceProvider = null; };
    },
    getPuppeteers() { return puppeteers; },
    announce(metadata, peerId) { announcements.push({ metadata, peerId }); return true; }
  };

  return {
    ...env,
    commands, puppet, announcements, module: capturedModule,
    presence: () => (typeof presenceProvider === "function" ? presenceProvider() : null),
    register() {
      assert.ok(capturedModule, "executor must register a puppet-size module");
      return capturedModule.register(puppet);
    }
  };
}

module.exports = {
  root, read, requireSource, plain, silentConsole, FAMILY, GROUP, ALL_CM, FILES,
  round6, assetNameForCm, assetDescriptionForCm, loadShared, createBCEnv,
  createExecutorEnv, createMockBC, attachGame
};
