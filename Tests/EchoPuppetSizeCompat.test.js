"use strict";

// Focused Echo Puppet Size Compat checks: authoritative 24-entry table parity,
// Echo-first / Echo-absent / Echo-late asset registration, asset reloads,
// labels/sort/previews/dialog restoration, optional suppression, core receiver
// height rendering (all 24 values, local + remote, removal, no accumulation,
// ForceFullHeight), legacy lookup compatibility and the built userscript smoke
// test. These tests use the Node VM harness (mocked Bondage Club / Echo /
// Mod SDK); they do not replace live Bondage Club verification.
const test = require("node:test");
const assert = require("node:assert/strict");
const {
  ALL_CM, FAMILY, GROUP, GROUP_DESCRIPTION, COMPAT_FILES,
  round6, assetNameForCm, createCompatEnv
} = require("./EchoPuppetSizeCompatHarness.js");
const { loadShared, assetDescriptionForCm } = require("./PuppetSizeHarness.js");

const EXPECTED_ZOOM = Object.freeze({
  "-150": -0.3, "-140": -0.28, "-130": -0.26, "-120": -0.24, "-110": -0.22,
  "-100": -0.2, "-90": -0.18, "-80": -0.16, "-70": -0.14, "-60": -0.12,
  "-50": -0.1, "-40": -0.08, "-30": -0.06, "-20": -0.04, "-10": -0.02,
  "0": 0, "10": 0.02, "20": 0.04, "30": 0.06, "40": 0.08,
  "50": 0.1, "60": 0.12, "70": 0.14, "80": 0.16
});
const ECHO_ORIGINAL_CM = Object.freeze([-40, -30, -20, -10, 10, 20, 30, 40]);
const ECHO_EXTRAS = Object.freeze(["缩小地上", "缩小浮空"]);
const MISSING_16 = Object.freeze(ALL_CM
  .filter(cm => !ECHO_ORIGINAL_CM.includes(cm))
  .map(assetNameForCm));
const SORT_OVERRIDES = Object.freeze(ALL_CM.map((_, index) =>
  String(index).padStart(2, "0") + ":"));
const RENDER_EXTREMES = Object.freeze([-150, -100, -40, 0, 40, 80]);

function plain(value) {
  return JSON.parse(JSON.stringify(value));
}

function groupOf(env) {
  return env.game.AssetGroupGet(FAMILY, GROUP);
}

function groupNames(env) {
  return groupOf(env).Asset.map(asset => asset.Name);
}

function extensionHookCount(env) {
  let count = 0;
  for (const records of env.sdk._hookRecords.values()) {
    for (const record of records) {
      if (record && record.mod === "EchoPuppetSizeCompat") count += 1;
    }
  }
  return count;
}

test("shared model: 24 exact modifiers and full parity with Puppet Client's authoritative table", () => {
  const env = createCompatEnv();
  const S = env.shared;
  const P = loadShared();
  assert.ok(S, "EchoPuppetSizeCompatShared must be exported");
  assert.ok(P, "PuppetClientPuppetSizeShared must be loadable");
  assert.equal(S.ASSET_FAMILY, FAMILY);
  assert.equal(S.ASSET_GROUP, GROUP);
  assert.equal(S.ASSET_GROUP, "额外身高_Luzi");
  assert.equal(S.GROUP_DESCRIPTION, GROUP_DESCRIPTION);
  assert.equal(S.NATIVE_HEIGHT_GROUP, "Height");
  assert.equal(S.MIN_CM, -150);
  assert.equal(S.MAX_CM, 80);
  assert.equal(S.STEP_CM, 10);
  assert.equal(S.STEP_COUNT, 24);
  assert.equal(S.RATIO_PER_CM, 0.002);
  assert.equal(S.MIN_HEIGHT_RATIO, 0.15);
  assert.equal(S.MAX_HEIGHT_RATIO, 2.0);
  assert.equal(S.HEIGHT_ASSETS.length, 24);
  assert.equal(S.ASSET_NAMES.length, 24);
  assert.equal(new Set(S.ASSET_NAMES).size, 24);
  assert.deepEqual(Array.from(S.ASSET_NAMES), Array.from(P.ASSET_NAMES));
  assert.deepEqual(Array.from(S.ECHO_ORIGINAL_NAMES), Array.from(P.ECHO_ORIGINAL_NAMES));

  ALL_CM.forEach((cm, index) => {
    const entry = S.HEIGHT_ASSETS[index];
    const reference = P.HEIGHT_ASSETS[index];
    assert.equal(entry.index, index);
    assert.equal(entry.adjustmentCm, cm);
    assert.equal(entry.assetName, assetNameForCm(cm));
    assert.equal(entry.description, assetDescriptionForCm(cm));
    assert.equal(entry.zoomModifier, EXPECTED_ZOOM[String(cm)], cm + " cm modifier");
    assert.equal(entry.deltaRatio, entry.zoomModifier);
    assert.equal(round6(cm * 0.002), entry.zoomModifier, cm + " cm = cm * 0.002");
    for (const key of ["index", "adjustmentCm", "assetName", "description", "zoomModifier", "deltaRatio"]) {
      assert.equal(entry[key], reference[key], cm + " cm parity for " + key);
    }
    assert.equal(S.zoomModifierForAssetName(entry.assetName), entry.zoomModifier);
    assert.equal(S.assetForAdjustment(cm), entry);
    assert.equal(S.assetForIndex(index), entry);
    assert.equal(S.adjustmentForAssetName(entry.assetName), cm);
    assert.equal(S.isHeightAssetName(entry.assetName), true);
    assert.equal(S.isEchoOriginalAssetName(entry.assetName), ECHO_ORIGINAL_CM.includes(cm));
    assert.equal(S.sortOverrideForIndex(index), SORT_OVERRIDES[index]);
    assert.equal(S.withZoomModifier(0.98, entry.assetName), round6(0.98 + entry.zoomModifier));
    assert.equal(S.resolveHeightRatio(0.98, entry.assetName),
      round6(Math.max(0.15, Math.min(2.0, 0.98 + entry.zoomModifier))));
  });

  assert.equal(S.assetForAdjustment(-160), null);
  assert.equal(S.assetForAdjustment(90), null);
  assert.equal(S.assetForAdjustment("10"), null);
  assert.equal(S.assetForIndex(24), null);
  assert.equal(S.zoomModifierForAssetName("缩小地上"), null);
  assert.equal(S.withZoomModifier(1, "UnknownHeightItem"), null);
  assert.equal(S.resolveHeightRatio(0.98, "缩小地上"), 0.98);
  assert.equal(S.isEchoOriginalAssetName("身高0cm"), false);
  assert.equal(S.isEchoOriginalAssetName("缩小地上"), false);
  assert.equal(S.sortOverrideForIndex(0), "00:");
  assert.equal(S.sortOverrideForIndex(23), "23:");
  assert.equal(S.sortOverrideForIndex(-1), null);
  assert.equal(S.clampHeightRatio(0.01), 0.15);
  assert.equal(S.clampHeightRatio(5), 2.0);
  env.destroy();
});

test("Echo-first registration adopts Echo's group and original assets and adds only the 16 missing values", () => {
  const env = createCompatEnv();
  const { game, sdk } = env;
  const echo = game.echoInfo();
  assert.equal(env.ext.getStatus().status, "active");
  assert.equal(env.ext.getStatus().version, "1.0.0");
  assert.equal(env.ext.getStatus().timerPending, false);
  assert.deepEqual(env.pendingTimers(), []);
  assert.deepEqual(game.liveGroups.filter(group => group.Name === GROUP).length, 1);
  const group = groupOf(env);
  assert.equal(group, echo.group, "Echo's group object is adopted by identity");
  assert.equal(group.Description, GROUP_DESCRIPTION);
  assert.equal(group.Category, "Appearance");
  assert.equal(group.AllowNone, true);
  assert.equal(group.AllowCustomize, true);
  assert.equal(group.BodyCosplay, true);
  assert.equal(group.IsAppearance(), true);

  assert.deepEqual(groupNames(env), ECHO_EXTRAS.concat(Array.from(ALL_CM, assetNameForCm)));
  assert.equal(group.Asset.length, 26);
  assert.equal(new Set(groupNames(env)).size, 26);
  assert.equal(game.liveAssets.filter(asset => asset.Group && asset.Group.Name === GROUP).length, 26);
  assert.equal(game.addGroupCalls(), 1, "Echo registered the only group");
  // Echo's own registration made 10 AssetAdd calls (8 heights + 2 tools);
  // the extension made the 16 missing-height calls. Total = 26, no duplicates.
  const allAddCalls = game.addAssetCalls();
  const extensionAdds = allAddCalls.filter(call => MISSING_16.includes(call.name));
  assert.equal(allAddCalls.length, 26);
  assert.equal(extensionAdds.length, 16, "extension adds only the 16 missing height assets");
  assert.deepEqual(extensionAdds.map(call => call.name), Array.from(MISSING_16));
  assert.ok(allAddCalls.every(call => call.withGroupDef === true));
  assert.equal(new Set(allAddCalls.map(call => call.name)).size, 26, "no asset name registered twice");

  // Echo's original 8 height asset objects and both utility items stay live by identity.
  ECHO_ORIGINAL_CM.forEach(cm => {
    const name = assetNameForCm(cm);
    const original = echo.heightAssets.find(asset => asset.Name === name);
    assert.ok(original, "Echo original exists for " + cm);
    assert.equal(game.AssetGet(FAMILY, GROUP, name), original, name + " identity preserved");
    assert.equal(original.Group, group);
    assert.ok(game.liveAssets.includes(original));
    assert.equal(game.assetMap.get(GROUP + "/" + name), original);
  });
  ECHO_EXTRAS.forEach((name, index) => {
    const extra = echo.extras[index];
    assert.equal(extra.Name, name);
    assert.equal(game.AssetGet(FAMILY, GROUP, name), extra, name + " identity preserved");
    assert.equal(extra.Group, group);
    assert.ok(group.Asset.includes(extra));
    assert.ok(game.liveAssets.includes(extra));
  });
  assert.deepEqual(echo.extras[0].Effect, ["Slow"]);
  assert.equal(echo.extras[0].OverrideHeight, undefined);
  assert.equal(echo.extras[0].echoMarker, "shrink-ground");
  assert.deepEqual(echo.extras[1].OverrideHeight, { Height: 400, Priority: 20, HeightRatioProportion: 0.2 });
  assert.equal(echo.extras[1].echoMarker, "shrink-float");
  assert.equal(echo.extras[0].Description, "缩小地上");
  assert.equal(echo.extras[1].Description, "缩小浮空");
  assert.equal(echo.extras[0].DialogSortOverride, undefined);
  assert.equal(echo.extras[1].DialogSortOverride, undefined);

  // Labels, descriptions and sort overrides for all 24 height items.
  ALL_CM.forEach((cm, index) => {
    const name = assetNameForCm(cm);
    const asset = game.AssetGet(FAMILY, GROUP, name);
    assert.ok(asset, name + " is registered");
    assert.equal(asset.Group, group);
    assert.equal(asset.Description, assetDescriptionForCm(cm));
    assert.equal(asset.DialogSortOverride, SORT_OVERRIDES[index]);
    assert.equal(asset.Value, 0);
    assert.equal(asset.Wear, true);
    assert.equal(asset.Enable, true);
    assert.ok(game.liveAssets.includes(asset));
    assert.equal(game.assetMap.get(GROUP + "/" + name), asset);
    if (!ECHO_ORIGINAL_CM.includes(cm)) {
      assert.equal(extensionAdds.some(call => call.name === name), true);
      assert.equal(asset.Visible, false);
      assert.equal(asset.Random, false);
      assert.equal(asset.AllowLock, false);
    }
  });

  const handle = env.ext.getAssets();
  assert.ok(handle);
  assert.deepEqual(plain(handle.availability()), { ok: true, reason: null, count: 24 });
  assert.equal(handle.isAvailable(), true);
  const addsAfterFirstEnsure = game.addAssetCalls().length;
  assert.deepEqual(plain(handle.ensureRegistered()), { ok: true, registered: true, reason: null, count: 24 });
  assert.equal(game.addGroupCalls(), 1, "ensureRegistered is idempotent");
  assert.equal(game.addAssetCalls().length, addsAfterFirstEnsure, "idempotent registration adds nothing");

  // findItem identifies height assets, unknown occupants and absence.
  game.attachItem(game.other, GROUP, assetNameForCm(-40));
  const foundHeight = handle.findItem(game.other);
  assert.equal(foundHeight.assetName, assetNameForCm(-40));
  assert.equal(foundHeight.adjustmentCm, -40);
  assert.equal(foundHeight.index, 11);
  assert.equal(foundHeight.known, true);
  game.attachItem(game.other, GROUP, "缩小地上");
  const foundExtra = handle.findItem(game.other);
  assert.equal(foundExtra.assetName, "缩小地上");
  assert.equal(foundExtra.known, false);
  assert.equal(foundExtra.adjustmentCm, null);
  game.removeItem(game.other, GROUP);
  assert.equal(handle.findItem(game.other), null);

  const mods = sdk.getModsInfo();
  const own = mods.filter(mod => mod.name === "EchoPuppetSizeCompat");
  assert.equal(own.length, 1);
  assert.equal(own[0].version, "1.0.0");
  assert.equal(own[0].fullName, "Echo Puppet Size Compatibility");
  assert.ok(mods.some(mod => mod.name === "服装拓展"));
  env.destroy();
});

test("Echo-absent order: extension registers all 24 heights alone and still renders them", () => {
  const env = createCompatEnv({ echoMod: false, echoFirst: false, echoLookupHook: false });
  const { game } = env;
  assert.equal(env.ext.getStatus().status, "active");
  assert.deepEqual(env.sdk.getModsInfo().map(mod => mod.name), ["EchoPuppetSizeCompat"]);
  assert.equal(env.guard.isEchoModRegistered(env.sdk), false);
  assert.equal(game.liveGroups.filter(group => group.Name === GROUP).length, 1);
  const group = groupOf(env);
  assert.equal(group.Description, GROUP_DESCRIPTION);
  assert.deepEqual(groupNames(env), Array.from(ALL_CM, assetNameForCm));
  assert.equal(group.Asset.length, 24);
  assert.equal(game.addGroupCalls(), 1);
  assert.equal(game.addAssetCalls().length, 24);
  assert.equal(game.hookCount("CharacterAppearanceGetCurrentValue"), 1);
  assert.equal(game.hookCount("CharacterAppearanceSetHeightModifiers"), 1);
  assert.equal(game.hookCount("AssetLoadAll"), 1);
  assert.equal(game.hookCount("AssetBuildDescription"), 1);
  assert.equal(game.hookCount("DrawAssetPreview"), 1);
  assert.equal(game.hookCount("AppearanceLoad"), 1);
  assert.equal(game.hookCount("DialogInventoryBuild"), 1);
  assert.equal(game.hookCount(), 7);

  ALL_CM.forEach(cm => {
    game.attachItem(game.other, GROUP, assetNameForCm(cm));
    game.render(game.other);
    assert.equal(game.other.HeightRatio, env.expectedRatio(0.98, cm), cm + " cm remote");
    game.attachItem(game.player, GROUP, assetNameForCm(cm));
    game.render(game.player);
    assert.equal(game.player.HeightRatio, env.expectedRatio(0.95, cm), cm + " cm local");
  });
  game.attachItem(game.other, GROUP, assetNameForCm(-150));
  game.render(game.other);
  assert.equal(game.other.HeightRatio, 0.68);
  game.removeItem(game.other, GROUP);
  game.render(game.other);
  assert.equal(game.other.HeightRatio, 0.98, "removal restores native height");
  env.destroy();
});

test("Echo-late order: duplicate group/assets reconcile into one canonical group before Change Clothes reads it", () => {
  const env = createCompatEnv({ echoFirst: false });
  const { game } = env;
  // Extension starts first: 24 height items, no Echo tools yet.
  assert.equal(env.ext.getStatus().status, "active");
  assert.equal(game.liveGroups.filter(group => group.Name === GROUP).length, 1);
  assert.deepEqual(groupNames(env), Array.from(ALL_CM, assetNameForCm));
  assert.equal(game.addAssetCalls().length, 24);
  game.attachItem(game.other, GROUP, assetNameForCm(-150));
  game.render(game.other);
  assert.equal(game.other.HeightRatio, 0.68, "height works before Echo arrives");

  // Echo's late AssetManager registration bypasses hooks: duplicate group and maps overwritten.
  const echoLate = game.registerEchoGroup();
  assert.equal(game.liveGroups.filter(group => group.Name === GROUP).length, 2);
  assert.equal(echoLate.group.Asset.length, 10);
  const groups = game.AppearanceLoad();
  assert.equal(game.liveGroups.filter(group => group.Name === GROUP).length, 1);
  const canonical = groupOf(env);
  assert.equal(canonical, echoLate.group, "latest Echo group is canonical");
  assert.ok(groups.includes(canonical));
  assert.equal(groups.filter(group => group && group.Name === GROUP).length, 1);
  assert.deepEqual(groupNames(env), ECHO_EXTRAS.concat(Array.from(ALL_CM, assetNameForCm)));
  assert.equal(canonical.Asset.length, 26);
  assert.equal(new Set(groupNames(env)).size, 26);
  assert.equal(game.liveAssets.filter(asset => asset.Group && asset.Group.Name === GROUP).length, 26);
  echoLate.heightAssets.forEach(asset => {
    assert.equal(game.AssetGet(FAMILY, GROUP, asset.Name), asset, asset.Name + " Echo identity kept");
    assert.equal(asset.Group, canonical);
    assert.ok(game.liveAssets.includes(asset));
    assert.equal(game.assetMap.get(GROUP + "/" + asset.Name), asset);
  });
  echoLate.extras.forEach(asset => {
    assert.equal(game.AssetGet(FAMILY, GROUP, asset.Name), asset, asset.Name + " Echo tool kept");
    assert.equal(asset.Group, canonical);
    assert.ok(canonical.Asset.includes(asset));
  });
  ALL_CM.forEach(cm => {
    const name = assetNameForCm(cm);
    const asset = game.AssetGet(FAMILY, GROUP, name);
    assert.ok(asset, name + " resolves after reconcile");
    assert.equal(asset.Group, canonical);
    assert.ok(game.liveAssets.includes(asset));
    assert.equal(canonical.Asset.includes(asset), true);
    assert.equal(asset.Description, assetDescriptionForCm(cm));
  });

  const addsBefore = game.addAssetCalls().length;
  assert.deepEqual(plain(env.ext.getAssets().ensureRegistered()),
    { ok: true, registered: true, reason: null, count: 24 });
  assert.equal(game.addAssetCalls().length, addsBefore, "reconcile is idempotent");
  assert.equal(game.liveGroups.filter(group => group.Name === GROUP).length, 1);

  game.attachItem(game.other, GROUP, assetNameForCm(80));
  game.render(game.other);
  assert.equal(game.other.HeightRatio, 1.14);
  env.destroy();
});

test("AssetLoadAll reload + Echo re-registration restores catalog, labels, previews and dialog rows", () => {
  const env = createCompatEnv({ echoAssetFilter: true });
  const { game } = env;

  // BC resets its live arrays; the extension's AssetLoadAll post-hook restores all 24 heights.
  game.AssetLoadAll();
  assert.equal(game.liveGroups.filter(group => group.Name === GROUP).length, 1);
  let group = groupOf(env);
  assert.equal(group.Description, GROUP_DESCRIPTION);
  assert.deepEqual(groupNames(env), Array.from(ALL_CM, assetNameForCm));
  assert.equal(group.Asset.length, 24);
  assert.equal(game.liveAssets.filter(asset => asset.Group && asset.Group.Name === GROUP).length, 24);
  ALL_CM.forEach(cm => {
    const name = assetNameForCm(cm);
    const asset = game.AssetGet(FAMILY, GROUP, name);
    assert.ok(asset, name + " resolves after AssetLoadAll");
    assert.ok(game.liveAssets.includes(asset));
    assert.equal(asset.Group, group);
  });
  game.attachItem(game.other, GROUP, assetNameForCm(-150));
  game.render(game.other);
  assert.equal(game.other.HeightRatio, 0.68);

  // Echo re-registers after the reset (duplicate group, fresh original objects); AppearanceLoad reconciles.
  const echoReload = game.registerEchoGroup();
  game.AppearanceLoad();
  assert.equal(game.liveGroups.filter(item => item.Name === GROUP).length, 1);
  group = groupOf(env);
  assert.equal(group, echoReload.group);
  assert.equal(group.Asset.length, 26);
  assert.deepEqual(groupNames(env), ECHO_EXTRAS.concat(Array.from(ALL_CM, assetNameForCm)));
  assert.equal(game.liveAssets.filter(asset => asset.Group && asset.Group.Name === GROUP).length, 26);
  echoReload.heightAssets.forEach(asset => {
    assert.equal(game.AssetGet(FAMILY, GROUP, asset.Name), asset);
    assert.equal(asset.Group, group);
  });
  echoReload.extras.forEach(asset => {
    assert.equal(game.AssetGet(FAMILY, GROUP, asset.Name), asset);
    assert.deepEqual(asset.Effect, asset.Name === "缩小地上" ? ["Slow"] : []);
  });
  assert.deepEqual(echoReload.extras[1].OverrideHeight,
    { Height: 400, Priority: 20, HeightRatioProportion: 0.2 });
  ALL_CM.forEach(cm => {
    const name = assetNameForCm(cm);
    const asset = game.AssetGet(FAMILY, GROUP, name);
    assert.ok(asset);
    assert.ok(game.liveAssets.includes(asset));
    assert.equal(asset.Group, group);
  });

  // AssetBuildDescription overwrites labels; the priority-1000 post-hook restores them.
  game.AssetBuildDescription(FAMILY);
  assert.equal(game.AssetGroupGet(FAMILY, GROUP).Description, GROUP_DESCRIPTION);
  ALL_CM.forEach((cm, index) => {
    const asset = game.AssetGet(FAMILY, GROUP, assetNameForCm(cm));
    assert.equal(asset.Description, assetDescriptionForCm(cm));
    assert.equal(asset.DialogSortOverride, SORT_OVERRIDES[index]);
  });
  // Echo's utility assets keep their own fields/sort; their long labels are
  // Echo's own AssetBuildDescription responsibility (not modified here).
  assert.equal(game.AssetGet(FAMILY, GROUP, "缩小地上").DialogSortOverride, undefined);
  assert.equal(game.AssetGet(FAMILY, GROUP, "缩小浮空").DialogSortOverride, undefined);
  assert.deepEqual(game.AssetGet(FAMILY, GROUP, "缩小地上").Effect, ["Slow"]);
  assert.deepEqual(game.AssetGet(FAMILY, GROUP, "缩小浮空").OverrideHeight,
    { Height: 400, Priority: 20, HeightRatioProportion: 0.2 });

  // Previews: the 24 height items draw an empty tile via DrawPreviewBox with zero PNG requests.
  game.resetCounts();
  ALL_CM.forEach(cm => {
    const asset = game.AssetGet(FAMILY, GROUP, assetNameForCm(cm));
    game.DrawAssetPreview(10, 20, asset, { Hover: true, Width: 64 });
  });
  assert.equal(game.previewRequests().length, 0, "no PNG preview requests for the 24 height items");
  assert.equal(game.previewBoxes().length, 24);
  game.previewBoxes().forEach((box, index) => {
    assert.equal(box.path, "");
    assert.equal(box.description, assetDescriptionForCm(ALL_CM[index]));
    assert.equal(box.options.Hover, true);
    assert.equal(box.options.Width, 64);
  });
  // Non-height assets still use the normal preview path.
  game.DrawAssetPreview(10, 20, game.AssetGet(FAMILY, GROUP, "缩小地上"), {});
  assert.equal(game.previewRequests().length, 1);
  assert.match(game.previewRequests()[0], /缩小地上\.png$/);
  assert.equal(game.previewBoxes().length, 25);

  // Dialog for a non-Echo-tagged remote target: Echo's filter hides its originals; the extension restores all 24.
  game.attachItem(game.other, GROUP, assetNameForCm(-40));
  game.DialogInventoryBuild(game.other, group);
  let rows = game.dialogInventory();
  assert.equal(rows.length, 24);
  assert.deepEqual(rows.map(row => row.Asset.Name), Array.from(ALL_CM, assetNameForCm));
  assert.deepEqual(rows.filter(row => row.IsWorn).map(row => row.Asset.Name), ["身高减40cm"]);
  assert.equal(rows.some(row => row.Asset.Name === "缩小地上" || row.Asset.Name === "缩小浮空"), false,
    "Echo tools are not restored into a remote dialog");
  rows.forEach((row, index) => {
    assert.equal(row.Asset, game.AssetGet(FAMILY, GROUP, assetNameForCm(ALL_CM[index])));
  });

  // Player dialog keeps Echo tools and all 24 heights with no duplicates.
  game.DialogInventoryBuild(game.player, group);
  rows = game.dialogInventory();
  assert.equal(rows.length, 26);
  assert.equal(new Set(rows.map(row => row.Asset.Name)).size, 26);
  assert.equal(rows.some(row => row.Asset.Name === "缩小地上"), true);
  assert.equal(rows.some(row => row.Asset.Name === "缩小浮空"), true);
  assert.deepEqual(rows.filter(row => ALL_CM.map(assetNameForCm).includes(row.Asset.Name))
    .map(row => row.Asset.Name), Array.from(ALL_CM, assetNameForCm));

  // Lock picker (4th arg true) and permissions mode skip restoration and add nothing extra.
  game.DialogInventoryBuild(game.other, group, false, true);
  rows = game.dialogInventory();
  assert.equal(rows.length, 16);
  assert.deepEqual(rows.map(row => row.Asset.Name), Array.from(MISSING_16));
  env.window.DialogMenuMode = "permissions";
  game.DialogInventoryBuild(game.other, group);
  rows = game.dialogInventory();
  assert.equal(rows.length, 16);
  assert.deepEqual(rows.map(row => row.Asset.Name), Array.from(MISSING_16));
  env.window.DialogMenuMode = "items";

  // Height rendering still works after reload + label/dialog passes.
  game.attachItem(game.other, GROUP, assetNameForCm(80));
  game.render(game.other);
  assert.equal(game.other.HeightRatio, 1.14);
  game.attachItem(game.other, GROUP, assetNameForCm(-150));
  game.render(game.other);
  assert.equal(game.other.HeightRatio, 0.68);
  env.destroy();
});

test("suppressed asset registration adds nothing and passes every wardrobe hook through", () => {
  const env = createCompatEnv({ loadExtension: false, echoAssetFilter: true });
  env.runSource(COMPAT_FILES.shared);
  env.runSource(COMPAT_FILES.compat);
  env.runSource(COMPAT_FILES.assets);
  const GUARD = env.window.EchoPuppetSizeCompatGuard;
  const ASSETS = env.window.EchoPuppetSizeCompatAssets;
  const sdk = GUARD.sdk();
  const modApi = GUARD.registerMod(sdk);
  assert.ok(modApi);
  const addsBefore = env.game.addAssetCalls().length;
  const groupsBefore = env.game.addGroupCalls();
  const group = groupOf(env);
  assert.equal(group.Asset.length, 10);

  const handle = ASSETS.install(modApi, { isSuppressed: () => true });
  assert.equal(handle.ok, true);
  assert.equal(env.game.addAssetCalls().length, addsBefore);
  assert.equal(env.game.addGroupCalls(), groupsBefore);
  assert.equal(group.Asset.length, 10);
  assert.equal(handle.availability().ok, false);
  assert.equal(handle.isAvailable(), false);
  assert.deepEqual(plain(handle.ensureRegistered()), {
    ok: false, registered: false,
    reason: "Puppet Client is loaded; Echo compat registration is inactive.", count: 0
  });
  assert.equal(env.game.addAssetCalls().length, addsBefore);

  ["AssetLoadAll", "AssetBuildDescription", "DrawAssetPreview", "AppearanceLoad", "DialogInventoryBuild"]
    .forEach(name => assert.equal(env.game.hookCount(name), 1, name + " hook installed once"));

  // Suppressed preview passes through to BC's normal PNG path.
  env.game.resetCounts();
  env.game.DrawAssetPreview(0, 0, env.game.AssetGet(FAMILY, GROUP, "缩小地上"), {});
  assert.equal(env.game.previewRequests().length, 1);
  assert.match(env.game.previewRequests()[0], /缩小地上\.png$/);

  // Suppressed dialog hook does not restore Echo-filtered rows.
  env.game.DialogInventoryBuild(env.game.other, group);
  assert.equal(env.game.dialogInventory().length, 0);

  // Suppressed AssetLoadAll pass-through does not re-register the shared group.
  env.game.AssetLoadAll();
  assert.equal(env.game.liveGroups.filter(item => item.Name === GROUP).length, 0);

  handle.destroy();
  ["AssetLoadAll", "AssetBuildDescription", "DrawAssetPreview", "AppearanceLoad", "DialogInventoryBuild"]
    .forEach(name => assert.equal(env.game.hookCount(name), 0, name + " hook removed"));
});

test("Echo-only receiver renders all 24 heights locally and remotely with native restore and no accumulation", () => {
  const env = createCompatEnv();
  const { game } = env;
  assert.equal(env.guard.isPuppetClientLoaded(env.sdk), false);
  assert.equal(env.guard.isPuppetClientRuntimePresent(), false);

  // All 24 values on both the remote character (native 0.98) and the local player (native 0.95).
  ALL_CM.forEach(cm => {
    const name = assetNameForCm(cm);
    game.attachItem(game.other, GROUP, name);
    game.render(game.other);
    assert.equal(game.other.HeightRatio, env.expectedRatio(0.98, cm), cm + " cm remote");
    game.attachItem(game.player, GROUP, name);
    game.render(game.player);
    assert.equal(game.player.HeightRatio, env.expectedRatio(0.95, cm), cm + " cm local");
  });

  // Explicit representative extremes with literal expected ratios.
  const EXTREME_REMOTE = { "-150": 0.68, "-100": 0.78, "-40": 0.9, "0": 0.98, "40": 1.06, "80": 1.14 };
  const EXTREME_LOCAL = { "-150": 0.65, "-100": 0.75, "-40": 0.87, "0": 0.95, "40": 1.03, "80": 1.11 };
  RENDER_EXTREMES.forEach(cm => {
    game.attachItem(game.other, GROUP, assetNameForCm(cm));
    game.render(game.other);
    assert.equal(game.other.HeightRatio, EXTREME_REMOTE[String(cm)], cm + " cm remote extreme");
    game.attachItem(game.player, GROUP, assetNameForCm(cm));
    game.render(game.player);
    assert.equal(game.player.HeightRatio, EXTREME_LOCAL[String(cm)], cm + " cm local extreme");
  });

  // 0 cm and native height are unchanged.
  game.attachItem(game.other, GROUP, assetNameForCm(0));
  game.render(game.other);
  assert.equal(game.other.HeightRatio, 0.98);
  game.attachItem(game.player, GROUP, assetNameForCm(0));
  game.render(game.player);
  assert.equal(game.player.HeightRatio, 0.95);

  // Echo tools and unknown occupants in the shared group leave height native.
  for (const occupant of ["缩小地上", "缩小浮空", "UnknownHeightItem"]) {
    game.attachItem(game.other, GROUP, occupant);
    game.render(game.other);
    assert.equal(game.other.HeightRatio, 0.98, occupant + " is neutral on remote");
    game.attachItem(game.player, GROUP, occupant);
    game.render(game.player);
    assert.equal(game.player.HeightRatio, 0.95, occupant + " is neutral on local");
  }

  // Removal restores the native height on both characters.
  game.attachItem(game.other, GROUP, assetNameForCm(-150));
  game.render(game.other);
  assert.equal(game.other.HeightRatio, 0.68);
  game.removeItem(game.other, GROUP);
  game.render(game.other);
  assert.equal(game.other.HeightRatio, 0.98);
  game.attachItem(game.player, GROUP, assetNameForCm(80));
  game.render(game.player);
  assert.equal(game.player.HeightRatio, 1.11);
  game.removeItem(game.player, GROUP);
  game.render(game.player);
  assert.equal(game.player.HeightRatio, 0.95);

  // Switching and repeated renders never accumulate.
  game.attachItem(game.other, GROUP, assetNameForCm(-150));
  game.render(game.other);
  assert.equal(game.other.HeightRatio, 0.68);
  game.attachItem(game.other, GROUP, assetNameForCm(80));
  game.render(game.other);
  assert.equal(game.other.HeightRatio, 1.14);
  for (let i = 0; i < 50; i += 1) {
    game.render(game.other);
    assert.equal(game.other.HeightRatio, 1.14, "repeated render is constant");
  }
  const sequence = [-150, 80, -40, 0, 60, -100, 20, 50, -70, 10];
  for (let round = 0; round < 3; round += 1) {
    for (const cm of sequence) {
      game.attachItem(game.other, GROUP, assetNameForCm(cm));
      game.render(game.other);
      assert.equal(game.other.HeightRatio, env.expectedRatio(0.98, cm), "sequence " + cm + " cm");
    }
  }

  // ForceFullHeight leaves ratio 1 on both characters.
  game.player.VisualSettings.ForceFullHeight = true;
  for (const cm of [-150, -40, 80]) {
    game.attachItem(game.other, GROUP, assetNameForCm(cm));
    game.render(game.other);
    assert.equal(game.other.HeightRatio, 1);
    game.attachItem(game.player, GROUP, assetNameForCm(cm));
    game.render(game.player);
    assert.equal(game.player.HeightRatio, 1);
  }
  game.player.VisualSettings.ForceFullHeight = false;
  game.attachItem(game.other, GROUP, assetNameForCm(80));
  game.render(game.other);
  assert.equal(game.other.HeightRatio, 1.14);

  // Rendering is pure: no writes, refresh, sync, item-update or remove calls.
  game.resetCounts();
  for (let i = 0; i < 20; i += 1) {
    game.attachItem(game.other, GROUP, assetNameForCm(-150));
    game.render(game.other);
  }
  assert.equal(game.writeCalls().length, 0);
  assert.equal(game.refreshCalls().length, 0);
  assert.equal(game.syncCalls(), 0);
  assert.equal(game.itemUpdateCalls().length, 0);
  assert.equal(game.removeCalls().length, 0);
  env.destroy();
});

test("legacy lookup path: all 24 values and Echo originals apply once, Echo tools keep OverrideZoom, removal/ForceFullHeight work", () => {
  const legacy = createCompatEnv({ legacyLookup: true });
  const { game } = legacy;
  assert.equal(game.hookCount("CharacterAppearanceGetCurrentValue"), 2,
    "Echo priority-1 hook + extension priority-1000 lookup");
  assert.equal(game.hookCount("CharacterAppearanceSetHeightModifiers"), 1);
  assert.equal(legacy.ext.getStatus().status, "active");

  ALL_CM.forEach(cm => {
    const name = assetNameForCm(cm);
    game.attachItem(game.other, GROUP, name);
    const lookup = game.getCurrentValue(game.other, "Height", "Zoom");
    assert.equal(round6(lookup), round6(0.98 + cm * 0.002),
      cm + " cm legacy lookup = native base + shared modifier once (unclamped)");
    game.render(game.other);
    const expected = round6(Math.max(0, Math.min(1, 0.98 + cm * 0.002)));
    assert.equal(round6(game.other.HeightRatio), expected,
      cm + " cm legacy HeightRatio clamped once");
    game.attachItem(game.player, GROUP, name);
    game.render(game.player);
    assert.equal(round6(game.player.HeightRatio),
      round6(Math.max(0, Math.min(1, 0.95 + cm * 0.002))), cm + " cm local legacy");
  });

  // Explicit legacy expectations, including Echo's original names (no Echo + extension double sum).
  const legacyCases = [
    [-150, 0.68], [-100, 0.78], [-40, 0.9], [0, 0.98], [40, 1], [80, 1]
  ];
  for (const [cm, expectedRatio] of legacyCases) {
    game.attachItem(game.other, GROUP, assetNameForCm(cm));
    const lookup = game.getCurrentValue(game.other, "Height", "Zoom");
    assert.equal(round6(lookup), round6(0.98 + cm * 0.002), cm + " cm lookup");
    game.render(game.other);
    assert.equal(round6(game.other.HeightRatio), expectedRatio, cm + " cm legacy ratio");
  }
  game.attachItem(game.other, GROUP, assetNameForCm(40));
  assert.equal(round6(game.getCurrentValue(game.other, "Height", "Zoom")), 1.06);
  game.render(game.other);
  assert.equal(round6(game.other.HeightRatio), 1, "legacy positive values clamp at 1.0 like Echo");
  game.attachItem(game.other, GROUP, assetNameForCm(80));
  assert.equal(round6(game.getCurrentValue(game.other, "Height", "Zoom")), 1.14);

  // Echo utility items keep Echo's OverrideZoom 0.3 and never get a shared height modifier.
  game.attachItem(game.other, GROUP, assetNameForCm(-150));
  assert.equal(game.getCurrentValue(game.other, GROUP, "Name"), assetNameForCm(-150));
  assert.equal(game.getCurrentValue(game.other, "Height", "Name"), "H0980");
  for (const tool of ["缩小地上", "缩小浮空"]) {
    game.attachItem(game.other, GROUP, tool);
    assert.equal(game.getCurrentValue(game.other, "Height", "Zoom"), 0.3, tool + " OverrideZoom preserved");
    game.render(game.other);
    assert.equal(round6(game.other.HeightRatio), 0.3, tool + " legacy HeightRatio");
  }

  // Unknown occupant and removal restore native baseline.
  game.attachItem(game.other, GROUP, "UnknownHeightItem");
  assert.equal(game.getCurrentValue(game.other, "Height", "Zoom"), 0.98);
  game.render(game.other);
  assert.equal(round6(game.other.HeightRatio), 0.98);
  game.removeItem(game.other, GROUP);
  game.render(game.other);
  assert.equal(round6(game.other.HeightRatio), 0.98);

  // Switching does not accumulate.
  game.attachItem(game.other, GROUP, assetNameForCm(-40));
  game.render(game.other);
  assert.equal(round6(game.other.HeightRatio), 0.9, "Echo -40 cm applies once on legacy");
  game.attachItem(game.other, GROUP, assetNameForCm(-150));
  game.render(game.other);
  assert.equal(round6(game.other.HeightRatio), 0.68);
  game.attachItem(game.other, GROUP, assetNameForCm(20));
  game.render(game.other);
  assert.equal(round6(game.other.HeightRatio), 1);

  // ForceFullHeight stays at 1 even with a height item worn.
  game.player.VisualSettings.ForceFullHeight = true;
  game.attachItem(game.other, GROUP, assetNameForCm(-40));
  game.render(game.other);
  assert.equal(round6(game.other.HeightRatio), 1);
  game.player.VisualSettings.ForceFullHeight = false;

  // Teardown removes both extension hooks, leaving Echo's priority-1 hook.
  legacy.destroy();
  assert.equal(game.hookCount("CharacterAppearanceGetCurrentValue"), 1);
  assert.equal(game.hookCount("CharacterAppearanceSetHeightModifiers"), 0);
  assert.equal(game.hookCount(), 1);

  // Native base 1.0 collision + non-consuming inspection inside SetHeightModifiers
  // must not suppress the modifier (mirrors Task 58's guard).
  const inspectorEnv = createCompatEnv();
  const nativeHeightAsset = inspectorEnv.game.findItem(inspectorEnv.game.player, "Height").Asset;
  const savedZoom = nativeHeightAsset.ZoomModifier;
  const removeInspector = inspectorEnv.game.modApi.hookFunction(
    "CharacterAppearanceSetHeightModifiers", 5, (args, next) => {
      inspectorEnv.game.getCurrentValue(args[0], "Height", "Zoom");
      return next(args);
    });
  inspectorEnv.game.attachItem(inspectorEnv.game.player, GROUP, assetNameForCm(10));
  inspectorEnv.game.render(inspectorEnv.game.player);
  assert.equal(inspectorEnv.game.player.HeightRatio, round6(0.95 + 0.02),
    "inspection call during SetHeightModifiers does not suppress +10 cm");
  nativeHeightAsset.ZoomModifier = 1;
  inspectorEnv.game.render(inspectorEnv.game.player);
  assert.equal(inspectorEnv.game.player.HeightRatio, 1.02,
    "native base 1.0 collision: inspection call does not suppress +10 cm");
  nativeHeightAsset.ZoomModifier = savedZoom;
  removeInspector();
  inspectorEnv.destroy();
});

test("built userscript smoke: active Echo-only receiver with all 24 registered and renderable", () => {
  const env = createCompatEnv({ built: true });
  const { game } = env;
  assert.ok(env.shared, "built artifact exports the shared model");
  assert.ok(env.ext, "built artifact exports EchoPuppetSizeCompat");
  assert.equal(env.ext.getStatus().status, "active");
  assert.equal(env.ext.getStatus().version, "1.0.0");
  assert.deepEqual(env.pendingTimers(), []);
  assert.equal(extensionHookCount(env), 7);
  assert.equal(game.hookCount("AssetLoadAll"), 1);
  assert.equal(game.hookCount("AssetBuildDescription"), 1);
  assert.equal(game.hookCount("DrawAssetPreview"), 1);
  assert.equal(game.hookCount("AppearanceLoad"), 1);
  assert.equal(game.hookCount("DialogInventoryBuild"), 1);
  assert.equal(game.hookCount("CharacterAppearanceSetHeightModifiers"), 1);
  assert.equal(game.hookCount("CharacterAppearanceGetCurrentValue"), 2);
  assert.equal(game.hookCount(), 8);

  const echo = game.echoInfo();
  const group = groupOf(env);
  assert.equal(group, echo.group);
  assert.equal(group.Asset.length, 26);
  assert.deepEqual(groupNames(env), ECHO_EXTRAS.concat(Array.from(ALL_CM, assetNameForCm)));
  echo.heightAssets.forEach(asset => {
    assert.equal(game.AssetGet(FAMILY, GROUP, asset.Name), asset, "built artifact keeps Echo originals");
  });
  echo.extras.forEach(asset => {
    assert.equal(game.AssetGet(FAMILY, GROUP, asset.Name), asset, "built artifact keeps Echo tools");
    assert.ok(game.liveAssets.includes(asset));
  });
  ALL_CM.forEach(cm => {
    const asset = game.AssetGet(FAMILY, GROUP, assetNameForCm(cm));
    assert.ok(asset, assetNameForCm(cm) + " registered by built artifact");
    assert.ok(game.liveAssets.includes(asset));
    assert.equal(asset.Description, assetDescriptionForCm(cm));
  });

  for (const cm of RENDER_EXTREMES) {
    game.attachItem(game.other, GROUP, assetNameForCm(cm));
    game.render(game.other);
    assert.equal(game.other.HeightRatio, env.expectedRatio(0.98, cm), "built remote " + cm);
    game.attachItem(game.player, GROUP, assetNameForCm(cm));
    game.render(game.player);
    assert.equal(game.player.HeightRatio, env.expectedRatio(0.95, cm), "built local " + cm);
  }
  game.attachItem(game.other, GROUP, assetNameForCm(-150));
  game.render(game.other);
  assert.equal(game.other.HeightRatio, 0.68);
  game.removeItem(game.other, GROUP);
  game.render(game.other);
  assert.equal(game.other.HeightRatio, 0.98);

  env.destroy();
  assert.equal(game.hookCount("CharacterAppearanceSetHeightModifiers"), 0);
  assert.equal(game.hookCount("CharacterAppearanceGetCurrentValue"), 1);
  game.attachItem(game.other, GROUP, assetNameForCm(-150));
  game.render(game.other);
  assert.equal(game.other.HeightRatio, 0.98, "native rendering after teardown");
});
