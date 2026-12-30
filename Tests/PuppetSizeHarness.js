"use strict";

// Minimal Bondage Club fake for the Puppet Size tests. It mirrors the current
// BC + Echo Clothing Ext behavior the feature relies on: real AssetGroupAdd /
// AssetAdd semantics (group def required, Description = asset Name), Echo's
// shared group 额外身高_Luzi with its 8 original height assets and two utility
// assets (缩小地上, 缩小浮空), Echo's late registration bypassing Mod SDK hooks
// (duplicate group + asset names), Echo's custom-asset dialog filter for
// non-tagged targets, AssetLoadAll array resets with stale lookup maps, async
// AssetBuildDescription overwrites, Mod SDK priority/next hook order,
// AppearanceLoad building the Change Clothes group list after pre-hooks,
// CharacterRefresh -> CharacterAppearanceSetHeightModifiers, DrawAssetPreview
// preview paths, and free Value:0 Change Clothes inventory.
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
const GROUP = "额外身高_Luzi";
const GROUP_DESCRIPTION = "🍔Height Adjustment";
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
  ? "身高减" + Math.abs(cm) + "cm"
  : cm > 0 ? "身高加" + cm + "cm" : "身高0cm";
const assetDescriptionForCm = cm =>
  cm === 0 ? "0cm" : (cm > 0 ? "+" : "-") + Math.abs(cm) + "cm";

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
  let echoRegistering = false;
  let echoRegistration = null;
  let characterAppearanceGroups = [];

  const echoCustomNames = new Set();
  const groupsMap = new Map();
  const assetMap = new Map();
  const liveGroups = [];
  const liveAssets = [];
  const dialogInventory = [];
  const keyFor = (group, name) => String(group) + "/" + String(name);

  function makeGroup(name, def = {}, family = FAMILY) {
    const allowNone = typeof def.AllowNone === "boolean" ? def.AllowNone : true;
    return {
      Family: family,
      Name: name,
      Description: name,
      Asset: [],
      Category: def.Category == null ? "Appearance" : def.Category,
      IsDefault: def.Default === true,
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
      BodyCosplay: def.BodyCosplay == null ? group.BodyCosplay : def.BodyCosplay === true,
      DialogSortOverride: def.DialogSortOverride,
      ZoomModifier: Math.max(0.9, Math.min(1.0, def.Zoom == null ? 1 : def.Zoom)),
      Difficulty: def.Difficulty == null ? 0 : def.Difficulty,
      DefaultColor: [],
      Layer: [{}],
      Effect: Array.isArray(def.Effect) ? def.Effect.slice() : [],
      OverrideHeight: def.OverrideHeight && typeof def.OverrideHeight === "object"
        ? { ...def.OverrideHeight } : undefined,
      DynamicAllowInventoryAdd() { return true; },
      DynamicGroupName: group.Name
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
    if (options.registrationFailure === true && !echoRegistering) {
      throw new Error("simulated registration failure");
    }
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
    if (options.registrationFailure === true && !echoRegistering) {
      throw new Error("simulated registration failure");
    }
    // Real BC finds the GroupDef in AssetFemale3DCG or uses the 4th argument.
    const resolved = groupDef && typeof groupDef === "object" ? groupDef : null;
    if (!resolved || resolved.Group !== (group && group.Name)) {
      throw new Error("Missing group definition object for " + (assetDef && assetDef.Name));
    }
    addAssetCalls.push({ group: group.Name, name: assetDef.Name, withGroupDef: true });
    return registerAsset(group, assetDef);
  }

  // Registers Echo Clothing Ext's shared group the way its AssetManager does:
  // 8 height items (-40..+40 cm) plus the two utility items in the same group.
  // Calling this again after our module has registered simulates Echo's late
  // async load (its callOriginal path bypasses Mod SDK hooks and creates a
  // duplicate group + duplicate asset names, then overwrites the maps).
  function registerEchoGroup() {
    echoRegistering = true;
    try {
      const def = {
        Group: GROUP, Priority: 10, Default: false, Random: false,
        BodyCosplay: true, Asset: []
      };
      const group = AssetGroupAdd(FAMILY, def);
      group.Description = GROUP_DESCRIPTION;
      const heightAssets = [];
      for (const cm of [-40, -30, -20, -10, 10, 20, 30, 40]) {
        const name = assetNameForCm(cm);
        const asset = AssetAdd(group, { Name: name, Visible: false, Random: false }, undefined, def);
        asset.Description = assetDescriptionForCm(cm);
        heightAssets.push(asset);
        echoCustomNames.add(name);
      }
      const shrinkGround = AssetAdd(group, {
        Name: "缩小地上", Visible: false, Random: false, Effect: ["Slow"]
      }, undefined, def);
      shrinkGround.Description = "缩小地上";
      shrinkGround.echoMarker = "shrink-ground";
      const shrinkFloat = AssetAdd(group, {
        Name: "缩小浮空", Visible: false, Random: false,
        OverrideHeight: { Height: 400, Priority: 20, HeightRatioProportion: 0.2 }
      }, undefined, def);
      shrinkFloat.Description = "缩小浮空";
      shrinkFloat.echoMarker = "shrink-float";
      echoCustomNames.add("缩小地上");
      echoCustomNames.add("缩小浮空");
      echoRegistration = { group, heightAssets, extras: [shrinkGround, shrinkFloat] };
      return echoRegistration;
    } finally {
      echoRegistering = false;
    }
  }

  function echoInfo() { return echoRegistration; }

  // Real BC R135 Server.js bundle conversion subset: FromAppearanceItem emits
  // the JSON-safe bundle; ToAppearanceItem resolves AssetGet and returns null
  // (drops the item) when the receiver lacks the asset. ItemPropertiesCompress/
  // Decompress are not needed for the fixed height items and are represented by
  // an empty Property object.
  function ServerBundledItemFromAppearanceItem(item) {
    if (!item || !item.Asset || !item.Asset.Group) return null;
    return {
      Group: item.Asset.Group.Name,
      Name: item.Asset.Name,
      Difficulty: Number.isFinite(item.Difficulty) && item.Difficulty !== item.Asset.Difficulty ? item.Difficulty : undefined,
      Color: undefined,
      Property: undefined,
      Craft: undefined
    };
  }
  function ServerBundledItemToAppearanceItem(assetFamily, itemBundle, options = undefined) {
    if (!itemBundle || typeof itemBundle !== "object" || typeof itemBundle.Name !== "string" || typeof itemBundle.Group !== "string") return null;
    const asset = AssetGet(assetFamily, itemBundle.Group, itemBundle.Name);
    if (!asset) return null;
    const item = AppearanceItem.fromAsset(asset, {
      difficulty: itemBundle.Difficulty,
      color: itemBundle.Color,
      craft: itemBundle.Craft
    });
    item.Property = {};
    return item;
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

  // Native BC CharacterAppearanceGetCurrentValue: walks C.Appearance for the
  // group and returns the requested value ("None" when no item is worn).
  function nativeGetCurrentValue(character, group, type) {
    let ret = "None";
    if (!character || !Array.isArray(character.Appearance)) return ret;
    for (let index = 0; index < character.Appearance.length; index += 1) {
      const item = character.Appearance[index];
      const asset = item && item.Asset;
      const assetGroup = asset && asset.Group;
      if (!assetGroup || assetGroup.Name !== group) continue;
      if (assetGroup.Family && assetGroup.Family !== character.AssetFamily) continue;
      switch (type) {
        case "Name": ret = asset.Name; break;
        case "Description": ret = asset.Description; break;
        case "Color": ret = "Default"; break;
        case "ID": ret = index; break;
        case "Effect": ret = asset.Effect; break;
        case "Asset": ret = asset; break;
        case "Full": ret = item; break;
        case "Zoom": ret = asset.ZoomModifier; break;
        default: break;
      }
    }
    return ret;
  }

  function CharacterAppearanceGetCurrentValue(character, group, type) {
    return runHook("CharacterAppearanceGetCurrentValue", [character, group, type],
      () => nativeGetCurrentValue(character, group, type));
  }

  function baseModifier(character) {
    if (!character) return;
    const force = player.VisualSettings && player.VisualSettings.ForceFullHeight === true;
    if (force) { character.HeightRatio = 1; return; }
    if (options.legacyLookup === true) {
      // BC <= R130 CharacterGetHeight: CharacterAppearanceGetCurrentValue
      // (Height/Zoom) clamped to 0..1. Echo's hook and our extended lookup both
      // run inside this call.
      const zoom = Number(CharacterAppearanceGetCurrentValue(character, "Height", "Zoom"));
      character.HeightRatio = Number.isFinite(zoom) ? Math.max(0, Math.min(1, zoom)) : 1;
      return;
    }
    // Live BC R135 CharacterGetHeight: only the native Height item's
    // ZoomModifier, clamped to 0..1 (CharacterAppearanceGetCurrentValue has no
    // call sites in R135).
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

  function InventoryAvailable(character, name, group) {
    const asset = AssetGet(FAMILY, group, name);
    if (!asset) return false;
    const value = asset.Value == null ? 0 : Number(asset.Value);
    return !Number.isFinite(value) || value <= 0;
  }

  const AppearanceItem = {
    fromAsset(asset) {
      return {
        Asset: asset,
        Group: asset && asset.Group ? asset.Group.Name : null,
        Color: [],
        Property: {},
        Difficulty: 0
      };
    }
  };

  function DialogInventoryAdd(C, item, isWorn, sortOrder) {
    const asset = item && item.Asset ? item.Asset : null;
    if (!asset || !asset.Group) return null;
    const groupName = asset.Group.Name;
    for (const row of dialogInventory) {
      if (row.Asset === asset || (row.Asset && row.Asset.Name === asset.Name &&
          row.Asset.Group && row.Asset.Group.Name === groupName)) return null;
    }
    const order = sortOrder != null ? String(sortOrder)
      : String(asset.DialogSortOverride != null ? asset.DialogSortOverride : "50:") +
        String(asset.Description || "");
    const row = { Asset: asset, Group: groupName, SortOrder: order, IsWorn: isWorn === true, Item: item };
    dialogInventory.push(row);
    return row;
  }

  function DialogInventorySort() {
    dialogInventory.sort((a, b) =>
      String(a.SortOrder).localeCompare(String(b.SortOrder), undefined, { numeric: true, sensitivity: "base" }));
  }

  function DialogInventoryBuild(C, focusGroup, isWornList, locksMode) {
    return runHook("DialogInventoryBuild", [C, focusGroup, false, locksMode === true], () => {
      dialogInventory.length = 0;
      if (!focusGroup || !Array.isArray(focusGroup.Asset)) return;
      for (const asset of focusGroup.Asset) {
        if (!asset || asset.Enable === false || asset.Wear === false) continue;
        if (!InventoryAvailable(C, asset.Name, focusGroup.Name)) continue;
        DialogInventoryAdd(C, AppearanceItem.fromAsset(asset), false);
      }
      DialogInventorySort();
      // Echo's custom-asset validation filters its registered custom assets
      // (its original 8 height items + 2 utility items) for non-tagged targets.
      if (options.echoAssetFilter === true && C !== player && !C.echoTagged) {
        for (let i = dialogInventory.length - 1; i >= 0; i -= 1) {
          const asset = dialogInventory[i].Asset;
          if (asset && echoCustomNames.has(asset.Name)) dialogInventory.splice(i, 1);
        }
      }
    });
  }

  // Real AppearanceLoad builds CharacterAppearanceGroups; our pre-hook must
  // reconcile duplicate Echo groups before this fallback reads the list.
  function AppearanceLoad() {
    return runHook("AppearanceLoad", [], () => {
      characterAppearanceGroups = liveGroups.filter(group =>
        group && group.Family === FAMILY && group.IsAppearance() && group.AllowCustomize === true);
      return characterAppearanceGroups;
    });
  }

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

  // Simulated Echo Clothing Ext height lookup: priority 1 hook on
  // CharacterAppearanceGetCurrentValue adding its private 8-modifier table
  // (and OverrideZoom 0.3 for its two utility items). Real Echo uses
  // progressiveHook default priority 1.
  const ECHO_ASSET_ADJUSTMENTS = {
    缩小地上: { OverrideZoom: 0.3 },
    缩小浮空: { OverrideZoom: 0.3 },
    身高加40cm: 0.08,
    身高加30cm: 0.06,
    身高加20cm: 0.04,
    身高加10cm: 0.02,
    身高减10cm: -0.02,
    身高减20cm: -0.04,
    身高减30cm: -0.06,
    身高减40cm: -0.08
  };

  function installEchoLookupHook() {
    return modApi.hookFunction("CharacterAppearanceGetCurrentValue", 1, (args, next) => {
      const ret = next(args);
      if (!args || args[1] !== "Height" || args[2] !== "Zoom" || typeof ret !== "number") return ret;
      const item = findItem(args[0], GROUP);
      const adjustment = item && item.Asset ? ECHO_ASSET_ADJUSTMENTS[item.Asset.Name] : null;
      if (typeof adjustment === "number") return ret + adjustment;
      if (adjustment && typeof adjustment.OverrideZoom === "number") return adjustment.OverrideZoom;
      return ret;
    });
  }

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
    CharacterAppearanceGetCurrentValue, installEchoLookupHook,
    getCurrentValue(character, group, type) {
      return CharacterAppearanceGetCurrentValue(character, group, type);
    },
    CharacterLoadCanvas, CharacterRefresh, ServerPlayerAppearanceSync,
    ChatRoomCharacterItemUpdate, InventoryWear, InventoryRemove,
    ServerBundledItemFromAppearanceItem, ServerBundledItemToAppearanceItem,
    CharacterAppearanceSetItem, InventoryGet, InventoryAvailable,
    AppearanceItem, DialogInventoryAdd, DialogInventorySort, DialogInventoryBuild,
    AppearanceLoad, registerEchoGroup, echoInfo, echoCustomNames,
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
    dialogInventory: () => dialogInventory.slice(),
    characterAppearanceGroups: () => characterAppearanceGroups.slice(),
    hookCount(name) {
      if (name) return (hooks.get(name) || []).length;
      return [...hooks.values()].reduce((sum, list) => sum + list.length, 0);
    },
    hookList(name) { return (hooks.get(name) || []).slice(); },
    addGroupCalls: () => addGroupCalls,
    addAssetCalls: () => addAssetCalls.slice(),
    runHook
  };

  // Test-only option: defer the GameStart catalog load so runtime-2 modules
  // can be executed while Asset/AssetGroup are still empty (real page-load
  // race). The initial native Height items fall back to plain appearance
  // assets with their ZoomModifier, as makeHeightItem already models.
  if (options.deferCatalog !== true) loadBuiltIns();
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
  window.AssetGroupMap = game.groupsMap;
  window.AssetMap = game.assetMap;
  window.AssetGet = game.AssetGet;
  window.AssetGroupGet = game.AssetGroupGet;
  window.AssetGroupAdd = game.AssetGroupAdd;
  window.AssetAdd = game.AssetAdd;
  window.AssetLoadAll = game.AssetLoadAll;
  window.AssetBuildDescription = game.AssetBuildDescription;
  window.DrawPreviewBox = game.DrawPreviewBox;
  window.DrawAssetPreview = game.DrawAssetPreview;
  window.CharacterAppearanceSetHeightModifiers = game.CharacterAppearanceSetHeightModifiers;
  window.CharacterAppearanceGetCurrentValue = game.CharacterAppearanceGetCurrentValue;
  window.CharacterLoadCanvas = game.CharacterLoadCanvas;
  window.CharacterRefresh = game.CharacterRefresh;
  window.InventoryWear = game.InventoryWear;
  window.InventoryRemove = game.InventoryRemove;
  window.CharacterAppearanceSetItem = game.CharacterAppearanceSetItem;
  window.InventoryGet = game.InventoryGet;
  window.InventoryAvailable = game.InventoryAvailable;
  window.AppearanceItem = game.AppearanceItem;
  window.DialogInventory = [];
  window.DialogMenuMode = "items";
  window.DialogInventoryAdd = game.DialogInventoryAdd;
  window.DialogInventorySort = game.DialogInventorySort;
  window.DialogInventoryBuild = game.DialogInventoryBuild;
  window.AppearanceLoad = game.AppearanceLoad;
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
  if (options.echoFirst === true) game.registerEchoGroup();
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
  root, read, requireSource, plain, silentConsole, FAMILY, GROUP, GROUP_DESCRIPTION, ALL_CM, FILES,
  round6, assetNameForCm, assetDescriptionForCm, loadShared, createBCEnv,
  createExecutorEnv, createMockBC, attachGame
};
