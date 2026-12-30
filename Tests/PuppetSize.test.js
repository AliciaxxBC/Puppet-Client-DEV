"use strict";

// Focused Puppet Size checks: 24-step model, shared Echo Height Adjustment
// wardrobe (Echo-first adoption, Echo-late merge, Echo extra items), height
// hook, executor/commands, lock, reset and failure handling. These tests do
// not replace a live Bondage Club check.
const test = require("node:test");
const assert = require("node:assert/strict");
const {
  requireSource, plain, silentConsole, FAMILY, GROUP, GROUP_DESCRIPTION, ALL_CM, FILES,
  round6, assetNameForCm, assetDescriptionForCm, loadShared, createBCEnv,
  createExecutorEnv
} = require("./PuppetSizeHarness.js");

const NEUTRAL_INDEX = 15; // -150 + 15 * 10 = 0
const ECHO_EXTRAS = Object.freeze(["缩小地上", "缩小浮空"]);
const EXPECTED_ZOOM = Object.freeze({
  "-150": -0.3, "-140": -0.28, "-130": -0.26, "-120": -0.24, "-110": -0.22,
  "-100": -0.2, "-90": -0.18, "-80": -0.16, "-70": -0.14, "-60": -0.12,
  "-50": -0.1, "-40": -0.08, "-30": -0.06, "-20": -0.04, "-10": -0.02,
  "0": 0, "10": 0.02, "20": 0.04, "30": 0.06, "40": 0.08,
  "50": 0.1, "60": 0.12, "70": 0.14, "80": 0.16
});

function networkCount(game) {
  return game.writeCalls().length + game.refreshCalls().length +
    game.syncCalls() + game.itemUpdateCalls().length;
}

test("shared model: 24 exact Echo-named steps, strict index mapping and state helpers", () => {
  const SHARED = loadShared();
  assert.equal(SHARED.ASSET_GROUP, GROUP);
  assert.equal(GROUP, "额外身高_Luzi");
  assert.equal(SHARED.GROUP_DESCRIPTION, GROUP_DESCRIPTION);
  assert.equal(GROUP_DESCRIPTION, "🍔Height Adjustment");
  assert.equal(SHARED.STEP_COUNT, 24);
  assert.equal(SHARED.HEIGHT_ASSETS.length, 24);
  assert.equal(SHARED.ASSET_NAMES.length, 24);
  assert.equal(new Set(SHARED.ASSET_NAMES).size, 24);
  assert.equal(SHARED.NEUTRAL_CM, 0);
  assert.equal(SHARED.NEUTRAL_STEP_INDEX, NEUTRAL_INDEX);
  assert.equal(SHARED.RATIO_PER_CM, 0.002);

  assert.equal(assetNameForCm(-150), "身高减150cm");
  assert.equal(assetNameForCm(-40), "身高减40cm");
  assert.equal(assetNameForCm(0), "身高0cm");
  assert.equal(assetNameForCm(80), "身高加80cm");
  assert.equal(assetDescriptionForCm(-150), "-150cm");
  assert.equal(assetDescriptionForCm(0), "0cm");
  assert.equal(assetDescriptionForCm(80), "+80cm");

  ALL_CM.forEach((cm, index) => {
    const entry = SHARED.HEIGHT_ASSETS[index];
    assert.equal(entry.index, index);
    assert.equal(entry.adjustmentCm, cm);
    assert.equal(entry.assetName, assetNameForCm(cm));
    assert.equal(entry.description, assetDescriptionForCm(cm));
    assert.equal(entry.zoomModifier, EXPECTED_ZOOM[String(cm)], cm + " cm Echo-style modifier");
    assert.equal(entry.deltaRatio, entry.zoomModifier, "deltaRatio stays an identical alias");
    assert.equal(SHARED.zoomModifierForAssetName(assetNameForCm(cm)), entry.zoomModifier);
    assert.equal(SHARED.withZoomModifier(0.95, assetNameForCm(cm)), round6(0.95 + entry.zoomModifier));
    assert.equal(SHARED.resolveHeightRatio(0.95, assetNameForCm(cm)), round6(0.95 + entry.zoomModifier));
    assert.equal(SHARED.stepIndexToAdjustment(index), cm);
    assert.equal(SHARED.adjustmentToStepIndex(cm), index);
    assert.equal(SHARED.assetForIndex(index), entry);
    assert.equal(SHARED.assetForAdjustment(cm), entry);
    assert.equal(SHARED.adjustmentForAssetName(assetNameForCm(cm)), cm);
    assert.equal(SHARED.isHeightAssetName(assetNameForCm(cm)), true);
    assert.equal(SHARED.sortOverrideForIndex(index), String(index).padStart(2, "0") + ":");
    const echoOriginal = index >= 11 && index <= 14 || index >= 16 && index <= 19;
    assert.equal(SHARED.ECHO_ORIGINAL_NAMES.includes(assetNameForCm(cm)), echoOriginal);
    assert.equal(SHARED.isEchoOriginalAssetName(assetNameForCm(cm)), echoOriginal);
  });
  assert.equal(SHARED.ECHO_ORIGINAL_NAMES.length, 8);
  assert.equal(SHARED.NATIVE_HEIGHT_GROUP, "Height");
  assert.equal(SHARED.zoomModifierForAssetName("缩小地上"), null);
  assert.equal(SHARED.withZoomModifier(0.95, "缩小地上"), null);
  assert.equal(SHARED.withZoomModifier(NaN, assetNameForCm(10)), null);
  assert.equal(SHARED.resolveHeightRatio(0.95, "缩小地上"), 0.95);
  assert.equal(SHARED.resolveHeightRatio(0.1, assetNameForCm(-150)), 0.15, "lower render clamp");
  assert.equal(SHARED.resolveHeightRatio(1.95, assetNameForCm(80)), 2, "upper render clamp");
  assert.equal(SHARED.withZoomModifier(0.98, assetNameForCm(80)), 1.14, "lookup result is unclamped like Echo's");
  assert.equal(SHARED.resolveHeightRatio(0.98, assetNameForCm(-150)), 0.68);
  assert.equal(SHARED.isHeightAssetName("缩小地上"), false);
  assert.equal(SHARED.isHeightAssetName("PuppetClient_Height_0"), false);
  assert.equal(SHARED.sortOverrideForIndex(-1), null);
  assert.equal(SHARED.sortOverrideForIndex(24), null);
  assert.equal(SHARED.sortOverrideForIndex(1.5), null);

  assert.equal(SHARED.stepIndexToAdjustment(0), -150);
  assert.equal(SHARED.stepIndexToAdjustment(23), 80);
  assert.equal(SHARED.stepIndexToAdjustment(NEUTRAL_INDEX), 0);
  assert.equal(SHARED.stepIndexToAdjustment(-1), null);
  assert.equal(SHARED.stepIndexToAdjustment(24), null);
  assert.equal(SHARED.stepIndexToAdjustment(1.5), null);

  // No rounding or coercion: arbitrary values are rejected, not snapped.
  for (const bad of [-37, 16, 43, 85, 5, -160, 10.5, "10", null, undefined, NaN]) {
    assert.equal(SHARED.adjustmentToStepIndex(bad), null, String(bad) + " is not a step");
    assert.equal(SHARED.normaliseState({ adjustmentCm: bad, lockEnabled: false }), null);
    assert.equal(SHARED.assetForAdjustment(bad), null);
  }
  assert.equal(SHARED.normaliseState(null), null);
  assert.deepEqual(plain(SHARED.normaliseState({ adjustmentCm: 20 })), { adjustmentCm: 20, lockEnabled: false });
  assert.deepEqual(
    plain(SHARED.normaliseState({ adjustmentCm: -40, lockEnabled: true })),
    { adjustmentCm: -40, lockEnabled: true }
  );
  assert.deepEqual(
    plain(SHARED.sanitiseState({ adjustmentCm: 16, lockEnabled: 1 })),
    { adjustmentCm: 0, lockEnabled: false }
  );
  assert.deepEqual(plain(SHARED.defaultState()), { adjustmentCm: 0, lockEnabled: false });
  assert.equal(SHARED.isActiveState({ adjustmentCm: 0, lockEnabled: false }), false);
  assert.equal(SHARED.isActiveState({ adjustmentCm: 0, lockEnabled: true }), true);
  assert.equal(SHARED.isActiveState({ adjustmentCm: -150, lockEnabled: false }), true);
  assert.equal(SHARED.formatAdjustment(-150), "\u2212150 cm");
  assert.equal(SHARED.formatAdjustment(0), "0 cm");
  assert.equal(SHARED.formatAdjustment(10), "+10 cm");
  assert.equal(SHARED.formatAdjustment(80), "+80 cm");
  assert.equal(SHARED.formatAdjustment(16), "0 cm");
  assert.equal(SHARED.clampHeightRatio(0.01), 0.15);
  assert.equal(SHARED.clampHeightRatio(9), 2);
  assert.equal(SHARED.clampHeightRatio(NaN), 1);

  const snap = SHARED.sanitiseSnapshot({
    adjustmentCm: -40, lockEnabled: true, assetsAvailable: true, supported: true,
    hookActive: true, bogus: "drop me"
  });
  assert.ok(snap);
  assert.equal(snap.adjustmentCm, -40);
  assert.equal(snap.lockEnabled, true);
  assert.equal(snap.assetName, "身高减40cm");
  assert.equal(snap.equipped, false);
  assert.equal(snap.applied, false);
  assert.equal(snap.applicationStatus, "not-applied");
  assert.equal(Object.prototype.hasOwnProperty.call(snap, "bogus"), false);
  const fallback = SHARED.sanitiseSnapshot({ adjustmentCm: 12 });
  assert.equal(fallback.adjustmentCm, 0);
  assert.equal(fallback.assetName, "身高0cm");
  assert.equal(SHARED.sanitiseSnapshot(null), null);
});

test("wardrobe: registers 24 height items once in Echo's shared Height Adjustment group", () => {
  const env = createBCEnv();
  const { game, wardrobe, shared } = env;
  const available = wardrobe.ensureRegistered();
  assert.equal(available.ok, true);
  assert.equal(available.registered, true);
  assert.equal(available.count, 24);
  assert.equal(wardrobe.isAvailable(), true);
  assert.equal(wardrobe.availability().ok, true);

  // Never a separate Puppet Client group.
  assert.equal(game.liveGroups.filter(group => group.Name === "PuppetClient_Height").length, 0);
  assert.equal(game.AssetGroupGet(FAMILY, "PuppetClient_Height"), null);
  assert.equal(wardrobe.GROUP, GROUP);
  assert.equal(wardrobe.GROUP_DESCRIPTION, GROUP_DESCRIPTION);

  const groups = game.liveGroups.filter(group => group.Name === GROUP);
  assert.equal(groups.length, 1, "exactly one shared Height Adjustment group");
  const group = groups[0];
  assert.equal(group.Family, FAMILY);
  assert.equal(group.Description, "🍔Height Adjustment");
  assert.equal(group.Category, "Appearance");
  assert.equal(group.AllowCustomize, true);
  assert.equal(group.AllowNone, true);
  assert.equal(group.AllowColorize, false);
  assert.equal(group.Clothing, false);
  assert.equal(group.BodyCosplay, true, "matches Echo's BodyCosplay group config");
  assert.equal(group.IsDefault, false);
  assert.equal(group.Random, false);
  assert.equal(group.HasPreviewImages, false);
  assert.equal(group.Priority, 10);

  assert.deepEqual(plain(group.Asset.map(asset => asset.Name)), plain(shared.ASSET_NAMES));
  const live = game.liveAssets.filter(asset => asset.Group === group);
  assert.equal(live.length, 24, "all 24 assets are live BC assets");
  assert.equal(game.addGroupCalls(), 1);
  assert.equal(game.addAssetCalls().length, 24);
  assert.ok(game.addAssetCalls().every(call => call.group === GROUP && call.withGroupDef === true),
    "every AssetAdd call passes the group definition");
  shared.HEIGHT_ASSETS.forEach((entry, index) => {
    const asset = group.Asset[index];
    assert.equal(asset.Name, entry.assetName);
    assert.equal(asset.Description, entry.description);
    assert.equal(asset.Value, 0);
    assert.equal(asset.Visible, false);
    assert.equal(asset.Random, false);
    assert.equal(asset.Wear, true);
    assert.equal(asset.AllowLock, false);
    assert.equal(asset.Group, group);
    assert.equal(asset, game.AssetGet(FAMILY, GROUP, entry.assetName));
    assert.equal(asset, wardrobe.asset(entry.adjustmentCm));
    assert.equal(asset.DialogSortOverride, String(index).padStart(2, "0") + ":");
  });
  // Bondage Club builds the Change Clothes sort key as
  // `${DialogSortOverride}${Description}` and sorts with numeric collation.
  const changeClothesOrder = group.Asset
    .map(asset => `${asset.DialogSortOverride}${asset.Description}`)
    .sort((a, b) => a.localeCompare(b, undefined, { numeric: true, sensitivity: "base" }))
    .map(key => key.slice(3));
  assert.deepEqual(changeClothesOrder, plain(shared.HEIGHT_ASSETS.map(entry => entry.description)));
  assert.equal(wardrobe.asset(-35), null);

  // Real Change Clothes filters: Appearance + AllowCustomize + free Value:0.
  assert.ok(game.wardrobeGroups().some(item => item === group), "group appears in Change Clothes");
  const pack = game.wardrobeAssetsForPack();
  assert.equal(pack.length, 24);
  assert.deepEqual(plain(pack.map(asset => asset.Description)), plain(shared.HEIGHT_ASSETS.map(entry => entry.description)));
  assert.equal(pack[0].Description, "-150cm");
  assert.equal(pack[NEUTRAL_INDEX].Description, "0cm");
  assert.equal(pack[23].Description, "+80cm");
  assert.equal(new Set(pack.map(asset => asset.Description)).size, 24);

  // Idempotent: repeated calls never duplicate the group or assets.
  const again = wardrobe.ensureRegistered();
  assert.equal(again.ok, true);
  assert.equal(game.liveGroups.filter(item => item.Name === GROUP).length, 1);
  assert.equal(game.addGroupCalls(), 1);
  assert.equal(game.addAssetCalls().length, 24);
  assert.equal(game.liveAssets.filter(asset => asset.Group === group).length, 24);

  // Character item lookup (known / unknown / missing).
  assert.equal(wardrobe.findItem(game.player), null);
  game.attachPCItem(game.player, assetNameForCm(-10));
  let found = wardrobe.findItem(game.player);
  assert.equal(found.known, true);
  assert.equal(found.assetName, assetNameForCm(-10));
  assert.equal(found.adjustmentCm, -10);
  assert.equal(found.index, 14);
  game.attachPCItem(game.player, assetNameForCm(0));
  found = wardrobe.findItem(game.player);
  assert.equal(found.adjustmentCm, 0);
  assert.equal(found.index, NEUTRAL_INDEX);
  game.attachPCItem(game.player, "ForeignHeightItem");
  found = wardrobe.findItem(game.player);
  assert.equal(found.known, false);
  assert.equal(found.assetName, "ForeignHeightItem");
  assert.equal(found.adjustmentCm, null);
  assert.equal(found.index, null);
});

test("wardrobe fast path: canonical state skips rebuild; shape/index drift still reconciles", () => {
  const env = createBCEnv({ echoFirst: true });
  const { game, wardrobe, shared } = env;
  const echo = game.echoInfo();
  const group = echo.group;
  assert.equal(wardrobe.ensureRegistered().ok, true);

  // Canonical state returns early without copying/rebuilding the live catalog
  // (full reconciliation calls Asset.slice()).
  const originalSlice = game.liveAssets.slice;
  let sliceCalls = 0;
  game.liveAssets.slice = function (...args) {
    sliceCalls += 1;
    return originalSlice.apply(this, args);
  };
  let fast;
  try {
    fast = wardrobe.ensureRegistered();
  } finally {
    game.liveAssets.slice = originalSlice;
  }
  assert.deepEqual(plain(fast), { ok: true, registered: true, reason: null, count: 24 });
  assert.equal(sliceCalls, 0, "steady-state ensureRegistered() skips full catalog rebuild");

  // AllowNone is not checked by availability() but is repaired by reconciliation.
  group.AllowNone = false;
  assert.equal(wardrobe.ensureRegistered().ok, true);
  assert.equal(group.AllowNone, true, "fast path must not skip AllowNone repair");

  // DynamicGroupName is repaired for adopted/created assets.
  const heightAsset = group.Asset.find(asset => asset.Name === assetNameForCm(-50));
  assert.ok(heightAsset);
  heightAsset.DynamicGroupName = "";
  assert.equal(wardrobe.ensureRegistered().ok, true);
  assert.equal(heightAsset.DynamicGroupName, GROUP);

  // Extras moved after heights still pass availability() (heights stay
  // ascending) but must be reconciled back to extras-first.
  const tools = group.Asset
    .filter(asset => !shared.isHeightAssetName(asset.Name))
    .map(asset => asset.Name);
  assert.ok(tools.length >= 1, "Echo-first group has utility extras");
  group.Asset.length = 0;
  group.Asset.push(...shared.HEIGHT_ASSETS.map(entry => game.AssetGet(FAMILY, GROUP, entry.assetName)));
  group.Asset.push(...tools.map(name => game.AssetGet(FAMILY, GROUP, name)));
  assert.equal(wardrobe.availability().ok, true, "availability alone does not catch extras order");
  assert.equal(wardrobe.ensureRegistered().ok, true);
  assert.deepEqual(plain(group.Asset.slice(0, tools.length).map(asset => asset.Name)), plain(tools));
  assert.equal(group.Asset.filter(asset => shared.isHeightAssetName(asset.Name)).length, 24);

  // Category shape is repaired (null category is filled).
  group.Category = null;
  assert.equal(wardrobe.ensureRegistered().ok, true);
  assert.equal(group.Category, "Appearance");
});

test("Echo compatibility: adopt existing Echo assets/group, merge Echo's late duplicate group and restore dialog", () => {
  // ---- Echo loaded first: preserve Echo's 8 original height assets and its
  // two utility assets; add only the 16 missing height assets.
  const env = createBCEnv({ echoFirst: true });
  const { game, wardrobe, shared } = env;
  const echo = game.echoInfo();
  assert.ok(echo);
  const reg = wardrobe.ensureRegistered();
  assert.equal(reg.ok, true);
  assert.equal(reg.count, 24);
  assert.equal(game.addGroupCalls(), 1, "no new group is created when Echo's group exists");
  assert.equal(game.addAssetCalls().length, 26, "10 Echo assets + 16 missing height assets");
  const groups = game.liveGroups.filter(item => item.Name === GROUP);
  assert.equal(groups.length, 1);
  const group = groups[0];
  assert.equal(group, echo.group);
  assert.equal(group.Description, "🍔Height Adjustment");
  assert.deepEqual(plain(group.Asset.map(asset => asset.Name)), [...ECHO_EXTRAS, ...plain(shared.ASSET_NAMES)]);
  assert.equal(group.Asset.length, 26);
  assert.equal(group.Asset[0], echo.extras[0], "Echo 缩小地上 identity preserved");
  assert.equal(group.Asset[1], echo.extras[1], "Echo 缩小浮空 identity preserved");
  assert.equal(echo.extras[0].echoMarker, "shrink-ground");
  assert.equal(echo.extras[1].echoMarker, "shrink-float");
  assert.deepEqual(plain(echo.extras[1].OverrideHeight), { Height: 400, Priority: 20, HeightRatioProportion: 0.2 });
  assert.deepEqual(plain(echo.extras[0].Effect), ["Slow"]);
  shared.HEIGHT_ASSETS.forEach((entry, index) => {
    const asset = group.Asset[index + 2];
    assert.equal(asset.Name, entry.assetName);
    assert.equal(asset.Description, entry.description);
    assert.equal(asset.DialogSortOverride, String(index).padStart(2, "0") + ":");
    assert.equal(asset, game.AssetGet(FAMILY, GROUP, entry.assetName));
    assert.equal(asset, wardrobe.asset(entry.adjustmentCm));
    const originalIndex = echo.heightAssets.indexOf(asset);
    assert.equal(originalIndex >= 0, shared.ECHO_ORIGINAL_NAMES.includes(entry.assetName),
      "Echo's original height asset objects are adopted, not duplicated");
  });
  const liveShared = game.liveAssets.filter(asset => asset.Group && asset.Group.Name === GROUP);
  assert.equal(liveShared.length, 26);
  assert.equal(new Set(liveShared.map(asset => asset.Name)).size, 26, "no duplicated height names");
  assert.ok(game.wardrobeGroups().includes(group));
  const pack = game.wardrobeAssetsForPack();
  assert.equal(pack.filter(asset => shared.isHeightAssetName(asset.Name)).length, 24);
  assert.equal(pack.length, 26, "Change Clothes also lists Echo's 2 utility items from the shared group");
  assert.equal(wardrobe.isAvailable(), true);

  // Echo's utility item in the shared group is reported as non-height.
  const otherWithExtra = game.other;
  game.attachPCItem(otherWithExtra, "缩小地上");
  const extraFound = wardrobe.findItem(otherWithExtra);
  assert.equal(extraFound.known, false);
  assert.equal(extraFound.assetName, "缩小地上");
  assert.equal(extraFound.adjustmentCm, null);
  assert.equal(extraFound.index, null);

  // Preview hook: only our 24 height tiles use the empty-path label tile;
  // Echo's utility tile keeps its normal preview path.
  const controller = env.create({
    getPolicy: () => ({ adjustmentCm: 0, lockEnabled: false }),
    onExternalChange: () => {}
  });
  assert.ok(controller);
  game.resetCounts();
  game.DrawAssetPreview(10, 20, wardrobe.asset(10), { Description: "Craft" });
  assert.equal(game.previewRequests().length, 0, "no PNG request for a height tile");
  assert.equal(game.previewBoxes().length, 1);
  assert.equal(game.previewBoxes()[0].path, "");
  assert.equal(game.previewBoxes()[0].description, "+10cm");
  game.DrawAssetPreview(1, 2, echo.extras[0], {});
  assert.equal(game.previewRequests().length, 1, "Echo utility tile keeps the normal preview path");
  assert.match(game.previewRequests()[0], /缩小地上\.png$/);
  assert.equal(echo.extras[0].Description, "缩小地上");
  controller.destroy();
  assert.equal(game.hookCount(), 0);

  // ---- Echo loads late (its callOriginal path bypasses Mod SDK hooks and
  // creates a duplicate group + duplicate height names). AppearanceLoad must
  // reconcile before Change Clothes builds its group list.
  const late = createBCEnv({ echoAssetFilter: true });
  const { game: lateGame, wardrobe: lateWardrobe, shared: lateShared } = late;
  const handle = lateWardrobe.install(lateGame.modApi);
  assert.equal(handle.ok, true);
  assert.equal(lateGame.liveGroups.filter(item => item.Name === GROUP).length, 1);
  assert.equal(lateWardrobe.isAvailable(), true);

  const echoLate = lateGame.registerEchoGroup();
  assert.ok(echoLate);
  const duplicated = lateGame.liveGroups.filter(item => item.Name === GROUP);
  assert.equal(duplicated.length, 2, "Echo's late load created a duplicate group");
  assert.equal(echoLate.group, lateGame.AssetGroupGet(FAMILY, GROUP), "BC looks up Echo's newer group");
  assert.equal(lateWardrobe.isAvailable(), false, "duplicate groups fail closed until reconciled");

  const appearanceGroups = lateGame.AppearanceLoad();
  const mergedGroups = lateGame.liveGroups.filter(item => item.Name === GROUP);
  assert.equal(mergedGroups.length, 1, "duplicate group is merged");
  const merged = mergedGroups[0];
  assert.equal(merged, echoLate.group, "Echo's indexed group is canonical");
  assert.equal(lateGame.AssetGroupGet(FAMILY, GROUP), merged);
  assert.equal(appearanceGroups.filter(item => item.Name === GROUP).length, 1,
    "Change Clothes list contains one Height Adjustment section");
  assert.equal(appearanceGroups.find(item => item.Name === GROUP), merged);
  assert.equal(lateWardrobe.isAvailable(), true);
  assert.equal(lateWardrobe.ensureRegistered().ok, true);

  assert.deepEqual(plain(merged.Asset.map(asset => asset.Name)), [...ECHO_EXTRAS, ...plain(lateShared.ASSET_NAMES)]);
  assert.equal(merged.Asset.length, 26);
  assert.equal(merged.Asset[0], echoLate.extras[0]);
  assert.equal(merged.Asset[1], echoLate.extras[1]);
  assert.equal(echoLate.extras[0].echoMarker, "shrink-ground");
  assert.equal(echoLate.extras[1].echoMarker, "shrink-float");
  lateShared.HEIGHT_ASSETS.forEach((entry, index) => {
    const asset = merged.Asset[index + 2];
    assert.equal(asset.Name, entry.assetName);
    assert.equal(asset.Description, entry.description);
    assert.equal(asset.DialogSortOverride, String(index).padStart(2, "0") + ":");
    assert.equal(asset.Group, merged);
    assert.equal(asset, lateGame.AssetGet(FAMILY, GROUP, entry.assetName));
    assert.equal(asset, lateWardrobe.asset(entry.adjustmentCm));
    if (lateShared.ECHO_ORIGINAL_NAMES.includes(entry.assetName)) {
      assert.ok(echoLate.heightAssets.includes(asset), "late Echo height asset object is kept");
    }
  });
  const lateLive = lateGame.liveAssets.filter(asset => asset.Group && asset.Group.Name === GROUP);
  assert.equal(lateLive.length, 26, "duplicate height/group assets are removed from the live catalog");
  assert.equal(new Set(lateLive.map(asset => asset.Name)).size, 26);
  assert.equal(lateGame.assetMap.get(GROUP + "/" + lateShared.ASSET_NAMES[0]), merged.Asset[2]);
  assert.equal(lateGame.assetMap.get(GROUP + "/缩小地上"), echoLate.extras[0]);

  // DialogInventoryBuild: Echo's custom-asset validation removes its original
  // 8 height items (and 2 utility items) for a non-tagged target; our
  // post-hook restores all 24 height items, sorted and without duplicates,
  // keeping the real worn flag on the worn Echo original.
  lateGame.attachPCItem(lateGame.other, "身高加10cm");
  lateGame.DialogInventoryBuild(lateGame.other, merged);
  let inv = lateGame.dialogInventory();
  assert.equal(inv.length, 24, "non-tagged target still sees all 24 height items");
  assert.deepEqual(plain(inv.map(row => row.Asset.Description)),
    plain(lateShared.HEIGHT_ASSETS.map(entry => entry.description)));
  assert.equal(new Set(inv.map(row => row.Asset.Name)).size, 24);
  assert.ok(inv.every(row => lateShared.isHeightAssetName(row.Asset.Name)));
  assert.ok(inv.every(row => row.Asset.Group === merged));
  const restoredWorn = inv.filter(row => row.IsWorn === true);
  assert.equal(restoredWorn.length, 1, "only the worn restored tile is marked worn");
  assert.equal(restoredWorn[0].Asset.Name, "身高加10cm");
  assert.equal(inv.filter(row => row.IsWorn !== true).length, 23);

  // Player/tagged target: Echo keeps its assets; no extra entries are added.
  lateGame.DialogInventoryBuild(lateGame.player, merged);
  inv = lateGame.dialogInventory();
  assert.equal(inv.length, 26, "24 height items + 2 Echo utility items, no duplicates");
  assert.equal(inv.filter(row => lateShared.isHeightAssetName(row.Asset.Name)).length, 24);
  assert.equal(new Set(inv.map(row => row.Asset.Name)).size, 26);

  handle.destroy();
  // Wardrobe.handle.destroy() removes only the 5 wardrobe hooks. The BC
  // receiver bootstrap hooks installed when the BC module loaded stay active
  // until a controller/adapter cleanup removes them (there is none in this
  // wardrobe-only env).
  for (const hookName of ["AssetLoadAll", "AssetBuildDescription", "DrawAssetPreview", "AppearanceLoad", "DialogInventoryBuild"]) {
    assert.equal(lateGame.hookCount(hookName), 0, "wardrobe hook removed: " + hookName);
  }
  assert.equal(lateGame.hookCount("CharacterAppearanceGetCurrentValue"), 1);
  assert.equal(lateGame.hookCount("CharacterAppearanceSetHeightModifiers"), 1);
  assert.equal(lateGame.hookCount(), 2);
});

test("wardrobe: AssetLoadAll/AssetBuildDescription hooks, previews, teardown and API failure fail closed", () => {
  const env = createBCEnv({ echoFirst: true });
  const { game, wardrobe, shared } = env;
  const controller = env.create({
    getPolicy: () => ({ adjustmentCm: 0, lockEnabled: false }),
    onExternalChange: () => {}
  });
  assert.ok(controller, "adapter installs the wardrobe hooks");
  game.resetCounts();
  const groupsBefore = game.addGroupCalls();
  const assetsBefore = game.addAssetCalls().length;

  // BC's async CSV description pass overwrites labels; the post-hook restores
  // the shared group label and the 24 height descriptions/sort order.
  game.AssetBuildDescription(FAMILY);
  const groupAfterDesc = game.liveGroups.find(item => item.Name === GROUP);
  assert.equal(groupAfterDesc.Description, GROUP_DESCRIPTION);
  assert.deepEqual(
    plain(groupAfterDesc.Asset.filter(asset => shared.isHeightAssetName(asset.Name)).map(asset => asset.Description)),
    plain(shared.HEIGHT_ASSETS.map(entry => entry.description))
  );
  for (const asset of groupAfterDesc.Asset) {
    if (!shared.isHeightAssetName(asset.Name)) continue;
    const entry = shared.HEIGHT_ASSETS[shared.adjustmentToStepIndex(shared.adjustmentForAssetName(asset.Name))];
    assert.equal(asset.DialogSortOverride, shared.sortOverrideForIndex(entry.index));
  }
  assert.equal(wardrobe.isAvailable(), true);

  // AssetLoadAll wipes the live arrays (stale maps stay); our post-hook
  // re-registers the shared group and all 24 height items once.
  game.AssetLoadAll();
  assert.equal(game.liveGroups.filter(item => item.Name === GROUP).length, 1);
  const group = game.liveGroups.find(item => item.Name === GROUP);
  assert.equal(group.Asset.length, 24);
  assert.equal(game.liveAssets.filter(asset => asset.Group === group).length, 24);
  assert.equal(wardrobe.isAvailable(), true);
  assert.equal(game.AssetGroupGet(FAMILY, GROUP), group);
  assert.equal(game.AssetGet(FAMILY, GROUP, shared.HEIGHT_ASSETS[7].assetName), group.Asset[7]);
  assert.equal(game.addGroupCalls(), groupsBefore + 1);
  assert.equal(game.addAssetCalls().length, assetsBefore + 24);
  wardrobe.ensureRegistered();
  assert.equal(game.addGroupCalls(), groupsBefore + 1);
  assert.equal(game.addAssetCalls().length, assetsBefore + 24);

  // Preview hook skips non-existent PNGs for our 24 assets; normal assets draw.
  game.resetCounts();
  game.DrawAssetPreview(10, 20, wardrobe.asset(10), { Description: "Craft" });
  assert.equal(game.previewRequests().length, 0, "no PNG request for a Height Adjustment tile");
  assert.equal(game.previewBoxes().length, 1);
  assert.equal(game.previewBoxes()[0].path, "");
  assert.equal(game.previewBoxes()[0].description, "+10cm");
  game.DrawAssetPreview(1, 2, wardrobe.asset(-40), {});
  assert.equal(game.previewRequests().length, 0);
  assert.equal(game.previewBoxes()[1].description, "-40cm");
  game.DrawAssetPreview(1, 2, game.AssetGet(FAMILY, "Height", "H0950"), {});
  assert.equal(game.previewRequests().length, 1);
  assert.match(game.previewRequests()[0], /H0950\.png$/);

  controller.destroy();
  assert.equal(game.hookCount(), 0, "destroy removes wardrobe and adapter hooks");
  assert.equal(wardrobe.isAvailable(), true, "assets stay registered after hook teardown");

  // Registration failure reports unavailability and never half-registers.
  const broken = createBCEnv({ registrationFailure: true });
  assert.equal(broken.game.addGroupCalls(), 0);
  const brokenReg = broken.wardrobe.ensureRegistered();
  assert.equal(brokenReg.ok, false);
  assert.match(brokenReg.reason, /registration failed/i);
  assert.equal(broken.wardrobe.availability().ok, false);
  assert.equal(broken.wardrobe.isAvailable(), false);
  assert.equal(broken.game.liveGroups.filter(item => item.Name === GROUP).length, 0);
  assert.equal(broken.game.liveAssets.filter(asset => asset.Group && asset.Group.Name === GROUP).length, 0);
  const brokenController = broken.create({
    getPolicy: () => ({ adjustmentCm: 0, lockEnabled: false }),
    onExternalChange: () => {}
  });
  assert.ok(brokenController);
  const read = brokenController.read();
  assert.equal(read.assetsAvailable, false);
  assert.equal(read.supported, false);
  assert.ok(typeof read.assetsReason === "string" && read.assetsReason.length > 0);
  assert.equal(brokenController.equip(10).ok, false);
  brokenController.destroy();
  assert.equal(broken.game.hookCount(), 0);
});

test("executor: all 24 values equip the exact shared-group asset, adjust height and sync once", () => {
  const env = createExecutorEnv();
  const cleanup = env.register();
  const { game, commands, announcements } = env;
  const set = commands.get("puppetSize.set").handler;
  const keys = [
    "adjustmentCm", "lockEnabled", "assetName", "equipped", "applied", "wornAssetName",
    "wornAdjustmentCm", "hasForeignItem", "assetsAvailable", "assetsReason", "supported",
    "hookActive", "applicationStatus"
  ];

  ALL_CM.forEach(cm => {
    game.resetCounts();
    const result = set({ adjustmentCm: cm, lockEnabled: false });
    const name = assetNameForCm(cm);
    const item = game.findItem(game.player, GROUP);
    assert.ok(item, cm + " cm wears an item");
    assert.equal(item.Asset.Name, name);
    assert.equal(item.Group, GROUP);
    assert.equal(game.player.Appearance.filter(entry => entry.Asset.Group.Name === GROUP).length, 1);
    assert.equal(game.player.Appearance.filter(entry => entry.Asset.Group.Name === "Clothes").length, 1,
      "unrelated clothing is preserved");
    assert.equal(game.player.Appearance.filter(entry => entry.Asset.Group.Name === "Height").length, 1,
      "native height item is preserved");
    assert.equal(game.writeCalls().length, 1);
    assert.equal(game.writeCalls()[0].name, name);
    assert.equal(game.writeCalls()[0].group, GROUP);
    assert.equal(game.writeCalls()[0].refresh, false);
    assert.equal(game.refreshCalls().length, 1);
    assert.equal(game.refreshCalls()[0].push, false, "quiet local refresh");
    assert.equal(game.syncCalls(), 1);
    assert.deepEqual(plain(game.itemUpdateCalls().map(call => call.group)), [GROUP]);
    assert.equal(round6(game.player.HeightRatio), round6(0.95 + cm * 0.002));
    assert.equal(game.AssetGroupGet(FAMILY, "PuppetClient_Height"), null);

    for (const key of keys) {
      assert.equal(Object.prototype.hasOwnProperty.call(result, key), true, "snapshot key " + key);
    }
    assert.equal(result.adjustmentCm, cm);
    assert.equal(result.lockEnabled, false);
    assert.equal(result.assetName, name);
    assert.equal(result.equipped, true);
    assert.equal(result.applied, true);
    assert.equal(result.wornAssetName, name);
    assert.equal(result.wornAdjustmentCm, cm);
    assert.equal(result.hasForeignItem, false);
    assert.equal(result.assetsAvailable, true);
    assert.equal(result.assetsReason, null);
    assert.equal(result.supported, true);
    assert.equal(result.hookActive, true);
    assert.equal(result.applicationStatus, "applied");

    // Same selection is a true no-op: no write, refresh, sync, room message or announcement.
    game.resetCounts();
    const announcementsBeforeRepeat = announcements.length;
    const repeat = set({ adjustmentCm: cm, lockEnabled: false });
    assert.equal(game.writeCalls().length + game.refreshCalls().length +
      game.syncCalls() + game.itemUpdateCalls().length, 0, cm + " cm repeat is a no-op");
    assert.equal(announcements.length, announcementsBeforeRepeat, "no-op repeat does not re-announce");
    assert.equal(repeat.equipped, true);
  });
  cleanup();
});

test("height hook: any character wearing any of the 24 height assets gets one delta; Echo extras and remote renders send nothing", () => {
  const env = createExecutorEnv({ echoFirst: true });
  const cleanup = env.register();
  const { game } = env;
  game.resetCounts();

  // Echo's non-height utility item in the shared group never changes height.
  game.attachPCItem(game.other, "缩小地上");
  game.render(game.other);
  assert.equal(round6(game.other.HeightRatio), 0.98, "Echo utility item leaves the native ratio untouched");

  // Every one of the 24 height assets (Echo originals, new negatives, 0 cm,
  // new positives) adds its exact delta once on top of the native ratio.
  ALL_CM.forEach(cm => {
    game.attachPCItem(game.other, assetNameForCm(cm));
    game.render(game.other);
    assert.equal(round6(game.other.HeightRatio), round6(0.98 + cm * 0.002), String(cm) + " cm on a remote character");
  });

  // Switching items never accumulates; removing the item restores the native
  // base ratio on the next render.
  game.attachPCItem(game.other, assetNameForCm(-150));
  game.render(game.other);
  assert.equal(round6(game.other.HeightRatio), round6(0.98 - 150 * 0.002));
  game.attachPCItem(game.other, assetNameForCm(80));
  game.render(game.other);
  assert.equal(round6(game.other.HeightRatio), round6(0.98 + 80 * 0.002),
    "switch applies only the new asset once");
  game.removeItem(game.other, GROUP);
  game.render(game.other);
  assert.equal(round6(game.other.HeightRatio), 0.98, "removal restores the native ratio");

  // ForceFullHeight forces BC's base ratio to 1 and bypasses height
  // modifiers; the asset delta must not override that setting.
  game.player.VisualSettings.ForceFullHeight = true;
  game.attachPCItem(game.other, assetNameForCm(80));
  game.render(game.other);
  assert.equal(round6(game.other.HeightRatio), 1);
  game.player.VisualSettings.ForceFullHeight = false;

  game.render(game.player);
  assert.equal(round6(game.player.HeightRatio), 0.95, "player without our item is untouched");
  game.attachPCItem(game.player, "缩小地上");
  game.render(game.player);
  assert.equal(round6(game.player.HeightRatio), 0.95, "Echo utility item on the player leaves height untouched");
  assert.equal(networkCount(game), 0);
  cleanup();
});

test("unified lookup: CharacterAppearanceGetCurrentValue extension handles all 24 names once on legacy BC and Echo tools keep OverrideZoom", () => {
  // ---- Legacy path (BC <= R130): CharacterGetHeight calls
  // CharacterAppearanceGetCurrentValue("Height","Zoom"). Echo's priority-1
  // hook adds its 8 private modifiers; our priority-1000 lookup replaces that
  // sum with native base + the one shared modifier for all 24 names.
  const legacy = createExecutorEnv({ echoFirst: true, legacyLookup: true });
  const removeEchoHook = legacy.game.installEchoLookupHook();
  const cleanupLegacy = legacy.register();
  const { game } = legacy;
  assert.equal(game.hookCount("CharacterAppearanceGetCurrentValue"), 2,
    "Echo hook + extended Puppet Client lookup");
  assert.equal(game.hookCount("CharacterAppearanceSetHeightModifiers"), 1);

  ALL_CM.forEach(cm => {
    const name = assetNameForCm(cm);
    game.attachPCItem(game.other, name);
    const lookup = game.getCurrentValue(game.other, "Height", "Zoom");
    assert.equal(round6(lookup), round6(0.98 + cm * 0.002),
      cm + " cm: extended lookup returns native base + modifier once");
    game.render(game.other);
    const expected = round6(Math.max(0, Math.min(1, 0.98 + cm * 0.002)));
    assert.equal(round6(game.other.HeightRatio), expected,
      cm + " cm: legacy HeightRatio is clamped native + modifier once");
  });

  // Other groups/types stay native; non-height Echo utility items keep Echo's
  // OverrideZoom 0.3 and never get a shared height modifier.
  game.attachPCItem(game.other, assetNameForCm(-150));
  assert.equal(game.getCurrentValue(game.other, GROUP, "Name"), assetNameForCm(-150));
  assert.equal(game.getCurrentValue(game.other, "Height", "Name"), "H0980");
  game.attachPCItem(game.other, "缩小地上");
  assert.equal(game.getCurrentValue(game.other, "Height", "Zoom"), 0.3,
    "Echo OverrideZoom is preserved for Echo utility items");
  game.render(game.other);
  assert.equal(round6(game.other.HeightRatio), 0.3);
  game.attachPCItem(game.other, "缩小浮空");
  assert.equal(game.getCurrentValue(game.other, "Height", "Zoom"), 0.3);

  // Unknown occupant and removal restore the untouched native baseline.
  game.attachItem(game.other, GROUP, "UnknownHeightItem");
  assert.equal(game.getCurrentValue(game.other, "Height", "Zoom"), 0.98);
  game.removeItem(game.other, GROUP);
  game.render(game.other);
  assert.equal(round6(game.other.HeightRatio), 0.98);

  // Switching between Echo originals and custom values does not accumulate.
  game.attachPCItem(game.other, assetNameForCm(-40));
  game.render(game.other);
  assert.equal(round6(game.other.HeightRatio), round6(0.98 - 40 * 0.002), "Echo -40 cm applies once");
  game.attachPCItem(game.other, assetNameForCm(-150));
  game.render(game.other);
  assert.equal(round6(game.other.HeightRatio), round6(0.98 - 150 * 0.002));
  game.attachPCItem(game.other, assetNameForCm(20));
  game.render(game.other);
  assert.equal(round6(game.other.HeightRatio), 1, "legacy positive values clamp at 1.0 like Echo");

  // ForceFullHeight stays at 1 even with a height item worn.
  game.player.VisualSettings.ForceFullHeight = true;
  game.attachPCItem(game.other, assetNameForCm(-40));
  game.render(game.other);
  assert.equal(round6(game.other.HeightRatio), 1);
  game.player.VisualSettings.ForceFullHeight = false;

  cleanupLegacy();
  assert.equal(game.hookCount("CharacterAppearanceGetCurrentValue"), 1, "only Echo's hook remains");
  assert.equal(game.hookCount(), 1);
  removeEchoHook();
  assert.equal(game.hookCount(), 0);

  // ---- The extended lookup also handles Echo's original names when Echo's
  // own hook is absent (all 24 come from the one shared table).
  const noEcho = createExecutorEnv({ echoFirst: true, legacyLookup: true });
  const cleanupNoEcho = noEcho.register();
  noEcho.game.attachPCItem(noEcho.game.other, assetNameForCm(-40));
  assert.equal(noEcho.game.getCurrentValue(noEcho.game.other, "Height", "Zoom"), round6(0.98 - 0.08));
  noEcho.game.render(noEcho.game.other);
  assert.equal(round6(noEcho.game.other.HeightRatio), round6(0.98 - 0.08));
  noEcho.game.attachPCItem(noEcho.game.other, assetNameForCm(70));
  assert.equal(noEcho.game.getCurrentValue(noEcho.game.other, "Height", "Zoom"), round6(0.98 + 0.14));
  cleanupNoEcho();

  // ---- Live BC R135: CharacterAppearanceGetCurrentValue is never called by
  // BC, so Echo's hook is dormant and the SetHeightModifiers stage applies the
  // same shared modifier exactly once (no double with Echo present).
  const live = createExecutorEnv({ echoFirst: true });
  const removeLiveEcho = live.game.installEchoLookupHook();
  const cleanupLive = live.register();
  live.game.attachPCItem(live.game.other, assetNameForCm(-40));
  live.game.render(live.game.other);
  assert.equal(round6(live.game.other.HeightRatio), round6(0.98 - 0.08),
    "R135: Echo -40 cm applies once via SetHeightModifiers");
  live.game.attachPCItem(live.game.other, assetNameForCm(80));
  live.game.render(live.game.other);
  assert.equal(round6(live.game.other.HeightRatio), round6(0.98 + 0.16),
    "R135: +80 cm is not clamped by the legacy 0..1 CharacterGetHeight");
  assert.equal(live.game.getCurrentValue(live.game.other, "Height", "Zoom"), round6(0.98 + 0.16),
    "direct lookup is also extended for R135/forks");

  // A non-consuming CharacterAppearanceGetCurrentValue call inside
  // SetHeightModifiers (another mod inspecting height) must not suppress the
  // modifier, including when the clamped pending value equals the native base.
  const nativeHeightAsset = live.game.findItem(live.game.player, "Height").Asset;
  const savedNativeZoom = nativeHeightAsset.ZoomModifier;
  const removeInspector = live.game.modApi.hookFunction("CharacterAppearanceSetHeightModifiers", 5, (args, next) => {
    live.game.getCurrentValue(args[0], "Height", "Zoom");
    return next(args);
  });
  live.game.attachPCItem(live.game.player, assetNameForCm(10));
  live.game.render(live.game.player);
  assert.equal(round6(live.game.player.HeightRatio), round6(0.95 + 0.02),
    "inspection call during SetHeightModifiers does not suppress +10 cm");
  nativeHeightAsset.ZoomModifier = 1;
  live.game.render(live.game.player);
  assert.equal(round6(live.game.player.HeightRatio), 1.02,
    "native base 1.0 collision: inspection call does not suppress +10 cm");
  nativeHeightAsset.ZoomModifier = savedNativeZoom;
  removeInspector();
  cleanupLive();
  removeLiveEcho();
});

test("imposed records: startup leaves saved records intact and adoption aligns only enabled unlocked ones", () => {
  const env = createExecutorEnv({ echoFirst: true });
  const { game, window } = env;
  const storeRecords = {
    "1": { "puppet-size": { controlId: "puppet-size", enabled: true, status: "active", relationshipId: "rel-1", puppetAccountId: "2", puppeteerAccountId: "1", revision: 3, updatedAt: 100, payload: { adjustmentCm: 20, lockEnabled: false } } },
    "3": { "puppet-size": { controlId: "puppet-size", enabled: false, status: "disabled", relationshipId: "rel-3", puppetAccountId: "2", puppeteerAccountId: "3", revision: 5, updatedAt: 100, payload: { adjustmentCm: -40, lockEnabled: false } } },
    "4": { "puppet-size": { controlId: "puppet-size", enabled: true, status: "active", relationshipId: "rel-4", puppetAccountId: "2", puppeteerAccountId: "4", revision: 7, updatedAt: 100, payload: { adjustmentCm: 40, lockEnabled: true } } }
  };
  const saves = [];
  window.PuppetClientAccountStore = {
    memberNumber: 2,
    getImposedControls() { return storeRecords; },
    saveImposedControl(record) {
      saves.push(record);
      const id = String(record.puppeteerAccountId);
      if (!storeRecords[id]) storeRecords[id] = {};
      storeRecords[id][record.controlId] = record;
    }
  };
  window.PuppetClientControls = {
    imposedRelationshipFor(_store, puppeteerId) {
      const record = storeRecords[String(puppeteerId)] && storeRecords[String(puppeteerId)]["puppet-size"];
      return record ? { ok: true, relationshipId: record.relationshipId } : { ok: false };
    }
  };
  const clone = value => JSON.parse(JSON.stringify(value));

  // A worn height item at startup must not rewrite a saved enabled/locked record.
  game.attachPCItem(game.player, assetNameForCm(-10));
  const cleanup = env.register();
  assert.equal(saves.length, 0, "startup adoption does not rewrite imposed records");
  assert.deepEqual(clone(storeRecords["1"]["puppet-size"].payload), { adjustmentCm: 20, lockEnabled: false });
  assert.equal(storeRecords["1"]["puppet-size"].revision, 3);
  assert.equal(storeRecords["4"]["puppet-size"].revision, 7);
  assert.deepEqual(clone(storeRecords["4"]["puppet-size"].payload), { adjustmentCm: 40, lockEnabled: true });

  // An unlocked external wardrobe change aligns only the enabled unlocked record.
  game.wardrobeSelect(assetNameForCm(-150));
  assert.equal(saves.length, 1, "only the enabled unlocked imposed record is aligned");
  const aligned = storeRecords["1"]["puppet-size"];
  assert.equal(aligned.revision, 4);
  assert.equal(aligned.enabled, true);
  assert.equal(aligned.status, "active");
  assert.deepEqual(clone(aligned.payload), { adjustmentCm: -150, lockEnabled: false });
  assert.equal(storeRecords["3"]["puppet-size"].revision, 5, "disabled record is never resurrected");
  assert.equal(storeRecords["3"]["puppet-size"].enabled, false);
  assert.deepEqual(clone(storeRecords["3"]["puppet-size"].payload), { adjustmentCm: -40, lockEnabled: false });
  assert.equal(storeRecords["4"]["puppet-size"].revision, 7, "locked saved record is left to restore");
  cleanup();
});

test("lock: protects the equipped height item through Change Clothes and over Echo extras; unlock adopts cleanly", () => {
  const env = createExecutorEnv({ echoFirst: true });
  const cleanup = env.register();
  const { game, commands, announcements } = env;
  const set = commands.get("puppetSize.set").handler;
  const get = commands.get("puppetSize.get").handler;
  const echo = game.echoInfo();

  set({ adjustmentCm: 40, lockEnabled: false });
  const worn40 = game.findItem(game.player, GROUP);
  assert.equal(worn40.Asset.Name, assetNameForCm(40));
  assert.ok(echo.heightAssets.includes(worn40.Asset), "40 cm equips Echo's original height asset");

  game.resetCounts();
  const announcementsBefore = announcements.length;
  set({ adjustmentCm: 40, lockEnabled: true });
  assert.equal(networkCount(game), 0, "locking an already-worn item writes nothing");
  assert.ok(announcements.length > announcementsBefore, "state change is announced");
  assert.equal(game.findItem(game.player, GROUP).Asset.Name, assetNameForCm(40));

  // Change Clothes attempts to replace the locked item with another height item.
  game.wardrobeSelect(assetNameForCm(-150));
  assert.equal(game.findItem(game.player, GROUP).Asset.Name, assetNameForCm(40),
    "locked item is restored");
  assert.equal(game.writeCalls().length, 1);
  assert.equal(game.writeCalls()[0].name, assetNameForCm(40));
  assert.equal(game.writeCalls()[0].group, GROUP);
  assert.equal(game.refreshCalls().length, 2, "BC refresh + our quiet refresh");
  assert.equal(game.syncCalls(), 2, "BC sync + one correction account sync");
  assert.equal(game.itemUpdateCalls().length, 1, "one single-group room correction");
  assert.equal(game.itemUpdateCalls()[0].group, GROUP);
  assert.equal(round6(game.player.HeightRatio), round6(0.95 + 40 * 0.002));
  let snap = get({});
  assert.equal(snap.adjustmentCm, 40);
  assert.equal(snap.lockEnabled, true);
  assert.equal(snap.equipped, true);
  assert.equal(snap.applicationStatus, "applied");

  // Change Clothes attempts to equip Echo's utility item over the locked item.
  game.resetCounts();
  game.wardrobeSelect("缩小地上");
  assert.equal(game.findItem(game.player, GROUP).Asset.Name, assetNameForCm(40),
    "lock re-asserts over Echo's non-height utility item");
  assert.equal(game.writeCalls().length, 1);
  assert.equal(game.writeCalls()[0].name, assetNameForCm(40));
  assert.equal(game.itemUpdateCalls().length, 1);
  assert.equal(game.itemUpdateCalls()[0].group, GROUP);
  assert.equal(round6(game.player.HeightRatio), round6(0.95 + 40 * 0.002));
  assert.ok(game.AssetGet(FAMILY, GROUP, "缩小地上"), "Echo utility asset is still registered");
  snap = get({});
  assert.equal(snap.adjustmentCm, 40);
  assert.equal(snap.lockEnabled, true);
  assert.equal(snap.hasForeignItem, false);

  // Change Clothes attempts to remove the locked item.
  game.resetCounts();
  game.wardrobeSelect(null);
  assert.equal(game.findItem(game.player, GROUP).Asset.Name, assetNameForCm(40));
  assert.equal(game.writeCalls().length, 1);
  assert.equal(game.itemUpdateCalls().length, 1);
  assert.equal(get({}).lockEnabled, true);

  // Unlock: no write, no refresh, no messages; external changes are adopted.
  game.resetCounts();
  const beforeUnlock = announcements.length;
  set({ adjustmentCm: 40, lockEnabled: false });
  assert.equal(networkCount(game), 0, "unlocking writes nothing");
  assert.ok(announcements.length > beforeUnlock);

  game.resetCounts();
  game.wardrobeSelect(assetNameForCm(-150));
  assert.equal(game.findItem(game.player, GROUP).Asset.Name, assetNameForCm(-150));
  assert.equal(game.writeCalls().length, 0, "adoption does not rewrite the item");
  assert.equal(game.itemUpdateCalls().length, 0, "passive adoption sends no extra room update");
  assert.equal(game.syncCalls(), 1, "only BC's own CharacterRefresh sync runs");
  assert.equal(round6(game.player.HeightRatio), round6(0.95 - 150 * 0.002));
  snap = get({});
  assert.equal(snap.adjustmentCm, -150);
  assert.equal(snap.lockEnabled, false);
  assert.equal(snap.equipped, true);
  assert.equal(snap.wornAssetName, assetNameForCm(-150));
  assert.equal(snap.wornAdjustmentCm, -150);
  assert.equal(snap.hasForeignItem, false);

  // External Change Clothes selection of Echo's utility item while unlocked:
  // adopted as neutral without removing or rewriting the Echo item.
  game.resetCounts();
  game.wardrobeSelect("缩小地上");
  assert.equal(game.findItem(game.player, GROUP).Asset.Name, "缩小地上");
  assert.equal(game.refreshCalls().length, 1, "only BC's own refresh");
  assert.equal(game.syncCalls(), 1, "only BC's own sync");
  assert.equal(game.writeCalls().length, 0);
  assert.equal(game.itemUpdateCalls().length, 0);
  assert.equal(round6(game.player.HeightRatio), 0.95);
  snap = get({});
  assert.equal(snap.adjustmentCm, 0);
  assert.equal(snap.lockEnabled, false);
  assert.equal(snap.equipped, false);
  assert.equal(snap.applied, false);
  assert.equal(snap.wornAssetName, "缩小地上");
  assert.equal(snap.wornAdjustmentCm, null);
  assert.equal(snap.hasForeignItem, true);
  assert.equal(snap.applicationStatus, "not-applied");
  assert.equal(game.findItem(game.player, GROUP).Asset.Name, "缩小地上", "get never removes an Echo utility item");

  // External removal while unlocked is adopted locally with no network traffic.
  game.resetCounts();
  game.wardrobeSelect(null);
  assert.equal(game.findItem(game.player, GROUP), null);
  assert.equal(game.refreshCalls().length, 1, "only BC's own refresh");
  assert.equal(game.syncCalls(), 1, "only BC's own sync");
  assert.equal(game.writeCalls().length + game.itemUpdateCalls().length, 0);
  snap = get({});
  assert.equal(snap.adjustmentCm, 0);
  assert.equal(snap.lockEnabled, false);
  assert.equal(snap.equipped, false);
  assert.equal(snap.applied, false);
  assert.equal(snap.wornAssetName, null);
  assert.equal(snap.wornAdjustmentCm, null);
  assert.equal(snap.hasForeignItem, false);
  assert.equal(snap.applicationStatus, "not-applied");
  assert.equal(game.player.Appearance.filter(entry => entry.Asset.Group.Name === "Clothes").length, 1);
  cleanup();
});

test("reset, startup adoption, unavailable fallback and cleanup", () => {
  // ---- Reset equips 身高0cm and unlocks; Change Clothes works afterwards.
  const env = createExecutorEnv({ echoFirst: true });
  const cleanup = env.register();
  const { game, commands, announcements } = env;
  const set = commands.get("puppetSize.set").handler;
  const clear = commands.get("puppetSize.clear").handler;
  const get = commands.get("puppetSize.get").handler;

  set({ adjustmentCm: -40, lockEnabled: true });
  game.resetCounts();
  const snap = clear({});
  assert.equal(game.findItem(game.player, GROUP).Asset.Name, "身高0cm",
    "Reset equips the neutral 0 cm shared-group item");
  assert.equal(game.writeCalls().length, 1);
  assert.equal(game.writeCalls()[0].name, "身高0cm");
  assert.equal(game.writeCalls()[0].group, GROUP);
  assert.equal(game.refreshCalls().length, 1);
  assert.equal(game.syncCalls(), 1);
  assert.equal(game.itemUpdateCalls().length, 1);
  assert.equal(game.itemUpdateCalls()[0].group, GROUP);
  assert.equal(snap.adjustmentCm, 0);
  assert.equal(snap.lockEnabled, false);
  assert.equal(snap.assetName, "身高0cm");
  assert.equal(snap.equipped, true);
  assert.equal(snap.applied, true);
  assert.equal(snap.applicationStatus, "applied");
  assert.equal(round6(game.player.HeightRatio), 0.95);

  // Reset unlocked the puppet: Change Clothes can now choose another item.
  game.wardrobeSelect(assetNameForCm(70));
  assert.equal(get({}).adjustmentCm, 70);
  assert.equal(get({}).lockEnabled, false);

  // Reset again equips 0 cm; a further Reset is a no-write no-op.
  clear({});
  game.resetCounts();
  const announcementsBeforeIdle = announcements.length;
  const idle = clear({});
  assert.equal(networkCount(game), 0, "reset at neutral writes nothing");
  assert.equal(announcements.length, announcementsBeforeIdle, "reset at neutral does not re-announce");
  assert.equal(idle.adjustmentCm, 0);
  assert.equal(idle.lockEnabled, false);

  // Strict command validation: arbitrary intermediate values never reach BC.
  for (const bad of [-37, 16, 43, 85, 5, -160, 10.5, "10"]) {
    assert.throws(() => set({ adjustmentCm: bad, lockEnabled: false }), /invalid/i);
  }
  assert.equal(networkCount(game), 0);

  // Explicit set replaces Echo's utility occupant with the selected height item.
  game.attachPCItem(game.player, "缩小地上");
  game.resetCounts();
  const replaced = set({ adjustmentCm: 20, lockEnabled: false });
  assert.equal(replaced.adjustmentCm, 20);
  assert.equal(replaced.equipped, true);
  assert.equal(replaced.hasForeignItem, false);
  assert.equal(game.findItem(game.player, GROUP).Asset.Name, assetNameForCm(20));
  assert.equal(game.writeCalls().length, 1);
  assert.equal(game.writeCalls()[0].name, assetNameForCm(20));
  assert.ok(game.AssetGet(FAMILY, GROUP, "缩小地上"), "Echo utility asset stays registered");
  cleanup();

  // ---- Startup adopts an already-worn height item (including Echo originals)
  // without rewriting it.
  const adopted = createExecutorEnv({ echoFirst: true });
  adopted.game.attachPCItem(adopted.game.player, assetNameForCm(20));
  adopted.game.resetCounts();
  const cleanupAdopted = adopted.register();
  const adoptedSnap = adopted.commands.get("puppetSize.get").handler({});
  assert.equal(adoptedSnap.adjustmentCm, 20);
  assert.equal(adoptedSnap.lockEnabled, false);
  assert.equal(adoptedSnap.equipped, true);
  assert.equal(adoptedSnap.assetName, assetNameForCm(20));
  assert.equal(adoptedSnap.applicationStatus, "applied");
  adopted.game.CharacterLoadCanvas(adopted.game.player);
  assert.equal(networkCount(adopted.game), 0);
  assert.equal(round6(adopted.game.player.HeightRatio), round6(0.95 + 20 * 0.002));
  cleanupAdopted();

  // ---- Startup with Echo's utility occupant stays neutral and never removes it.
  const extraEnv = createExecutorEnv({ echoFirst: true });
  extraEnv.game.attachPCItem(extraEnv.game.player, "缩小地上");
  extraEnv.game.resetCounts();
  const cleanupExtra = extraEnv.register();
  const extraSnap = extraEnv.commands.get("puppetSize.get").handler({});
  assert.equal(extraSnap.adjustmentCm, 0);
  assert.equal(extraSnap.lockEnabled, false);
  assert.equal(extraSnap.equipped, false);
  assert.equal(extraSnap.applied, false);
  assert.equal(extraSnap.hasForeignItem, true);
  assert.equal(extraSnap.wornAssetName, "缩小地上");
  assert.equal(extraSnap.wornAdjustmentCm, null);
  assert.equal(extraSnap.assetsAvailable, true);
  assert.equal(extraSnap.applicationStatus, "not-applied");
  assert.equal(extraEnv.game.findItem(extraEnv.game.player, GROUP).Asset.Name, "缩小地上");
  assert.equal(networkCount(extraEnv.game), 0);
  cleanupExtra();

  // ---- Assets unavailable (registration failure): set fails closed; Reset
  // with an Echo utility occupant does nothing and leaves the Echo item alone.
  const brokenExtra = createExecutorEnv({ echoFirst: true, registrationFailure: true });
  brokenExtra.game.attachPCItem(brokenExtra.game.player, "缩小地上");
  brokenExtra.game.resetCounts();
  const cleanupBrokenExtra = brokenExtra.register();
  const brokenExtraSnap = brokenExtra.commands.get("puppetSize.get").handler({});
  assert.equal(brokenExtraSnap.assetsAvailable, false);
  assert.equal(brokenExtraSnap.supported, false);
  assert.equal(brokenExtraSnap.applicationStatus, "unavailable");
  assert.equal(brokenExtraSnap.adjustmentCm, 0);
  assert.equal(brokenExtraSnap.lockEnabled, false);
  assert.equal(brokenExtraSnap.equipped, false);
  assert.equal(brokenExtraSnap.hasForeignItem, true);
  assert.equal(brokenExtraSnap.wornAssetName, "缩小地上");
  assert.ok(typeof brokenExtraSnap.assetsReason === "string" && brokenExtraSnap.assetsReason.length > 0);
  assert.throws(
    () => brokenExtra.commands.get("puppetSize.set").handler({ adjustmentCm: 10, lockEnabled: false }),
    /unavailable|Height Adjustment/i
  );
  const brokenClear = brokenExtra.commands.get("puppetSize.clear").handler({});
  assert.equal(brokenClear.adjustmentCm, 0);
  assert.equal(brokenClear.lockEnabled, false);
  assert.equal(brokenClear.hasForeignItem, true);
  assert.equal(brokenExtra.game.findItem(brokenExtra.game.player, GROUP).Asset.Name, "缩小地上",
    "Reset never removes Echo's utility item");
  assert.equal(networkCount(brokenExtra.game), 0);
  assert.equal(brokenExtra.game.removeCalls().length, 0);
  assert.equal(brokenExtra.game.liveGroups.find(group => group.Name === GROUP).Asset.length, 10,
    "Echo's group assets are untouched when Puppet Client registration fails");
  cleanupBrokenExtra();

  // ---- Assets unavailable with a recognized height occupant: Reset falls
  // back to removing only that height item (Echo's original asset).
  const brokenHeight = createExecutorEnv({ echoFirst: true, registrationFailure: true });
  brokenHeight.game.attachPCItem(brokenHeight.game.player, assetNameForCm(-40));
  brokenHeight.game.resetCounts();
  const cleanupBrokenHeight = brokenHeight.register();
  const beforeReset = brokenHeight.commands.get("puppetSize.get").handler({});
  assert.equal(beforeReset.adjustmentCm, -40);
  assert.equal(beforeReset.lockEnabled, false);
  assert.equal(beforeReset.assetsAvailable, false);
  assert.equal(beforeReset.equipped, true);
  assert.equal(networkCount(brokenHeight.game), 0);
  brokenHeight.game.resetCounts();
  const removedSnap = brokenHeight.commands.get("puppetSize.clear").handler({});
  assert.equal(removedSnap.adjustmentCm, 0);
  assert.equal(removedSnap.lockEnabled, false);
  assert.equal(removedSnap.equipped, false);
  assert.equal(removedSnap.assetsAvailable, false);
  assert.equal(brokenHeight.game.writeCalls().length, 0);
  assert.equal(brokenHeight.game.removeCalls().length, 1);
  assert.equal(brokenHeight.game.removeCalls()[0].group, GROUP);
  assert.equal(brokenHeight.game.refreshCalls().length, 1);
  assert.equal(brokenHeight.game.syncCalls(), 1);
  assert.equal(brokenHeight.game.itemUpdateCalls().length, 1);
  assert.equal(brokenHeight.game.itemUpdateCalls()[0].group, GROUP);
  assert.equal(brokenHeight.game.findItem(brokenHeight.game.player, GROUP), null);
  assert.equal(brokenHeight.game.player.Appearance.filter(entry => entry.Asset.Group.Name === "Clothes").length, 1);
  cleanupBrokenHeight();

  // ---- Cleanup unregisters everything and never strips the worn appearance.
  const envClean = createExecutorEnv();
  const cleanupClean = envClean.register();
  envClean.commands.get("puppetSize.set").handler({ adjustmentCm: -40, lockEnabled: true });
  assert.ok(envClean.presence(), "presence snapshot is published");
  assert.equal(envClean.presence().puppetSize.adjustmentCm, -40);
  const writes = envClean.game.writeCalls().length;
  const syncs = envClean.game.syncCalls();
  cleanupClean();
  assert.equal(envClean.commands.size, 0);
  assert.equal(envClean.presence(), null);
  assert.equal(envClean.game.hookCount(), 0, "all Mod SDK hooks are removed");
  assert.equal(envClean.game.findItem(envClean.game.player, GROUP).Asset.Name, assetNameForCm(-40));
  assert.equal(envClean.game.writeCalls().length, writes);
  assert.equal(envClean.game.syncCalls(), syncs);
});
