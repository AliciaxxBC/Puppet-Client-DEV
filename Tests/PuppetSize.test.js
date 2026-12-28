"use strict";

// Focused Puppet Size checks: 24-step model, real wardrobe registration
// semantics (fake BC), height hook, executor/commands, lock, reset and
// failure handling. These tests do not replace a live Bondage Club check.
const test = require("node:test");
const assert = require("node:assert/strict");
const {
  requireSource, plain, silentConsole, FAMILY, GROUP, ALL_CM, FILES,
  round6, assetNameForCm, assetDescriptionForCm, loadShared, createBCEnv,
  createExecutorEnv
} = require("./PuppetSizeHarness.js");

const NEUTRAL_INDEX = 15; // -150 + 15 * 10 = 0

test("shared model: 24 exact steps, strict index mapping and state helpers", () => {
  const SHARED = loadShared();
  assert.equal(SHARED.ASSET_GROUP, GROUP);
  assert.equal(SHARED.STEP_COUNT, 24);
  assert.equal(SHARED.HEIGHT_ASSETS.length, 24);
  assert.equal(SHARED.ASSET_NAMES.length, 24);
  assert.equal(new Set(SHARED.ASSET_NAMES).size, 24);
  assert.equal(SHARED.NEUTRAL_CM, 0);
  assert.equal(SHARED.NEUTRAL_STEP_INDEX, NEUTRAL_INDEX);
  assert.equal(SHARED.RATIO_PER_CM, 0.002);

  ALL_CM.forEach((cm, index) => {
    const entry = SHARED.HEIGHT_ASSETS[index];
    assert.equal(entry.index, index);
    assert.equal(entry.adjustmentCm, cm);
    assert.equal(entry.assetName, assetNameForCm(cm));
    assert.equal(entry.description, assetDescriptionForCm(cm));
    assert.equal(entry.deltaRatio, round6(cm * 0.002));
    assert.equal(SHARED.stepIndexToAdjustment(index), cm);
    assert.equal(SHARED.adjustmentToStepIndex(cm), index);
    assert.equal(SHARED.assetForIndex(index), entry);
    assert.equal(SHARED.assetForAdjustment(cm), entry);
    assert.equal(SHARED.adjustmentForAssetName(assetNameForCm(cm)), cm);
    assert.equal(SHARED.isHeightAssetName(assetNameForCm(cm)), true);
  });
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
  assert.equal(snap.assetName, "PuppetClient_Height_M40");
  assert.equal(snap.equipped, false);
  assert.equal(snap.applied, false);
  assert.equal(snap.applicationStatus, "not-applied");
  assert.equal(Object.prototype.hasOwnProperty.call(snap, "bogus"), false);
  const fallback = SHARED.sanitiseSnapshot({ adjustmentCm: 12 });
  assert.equal(fallback.adjustmentCm, 0);
  assert.equal(fallback.assetName, "PuppetClient_Height_0");
  assert.equal(SHARED.sanitiseSnapshot(null), null);
});

test("wardrobe: registers the 24 Puppet Size Change Clothes items once, in order", () => {
  const env = createBCEnv();
  const { game, wardrobe, shared } = env;
  const available = wardrobe.ensureRegistered();
  assert.equal(available.ok, true);
  assert.equal(available.registered, true);
  assert.equal(available.count, 24);
  assert.equal(wardrobe.isAvailable(), true);
  assert.equal(wardrobe.availability().ok, true);

  const groups = game.liveGroups.filter(group => group.Name === GROUP);
  assert.equal(groups.length, 1, "exactly one Puppet Size group");
  const group = groups[0];
  assert.equal(group.Family, FAMILY);
  assert.equal(group.Description, "Puppet Size");
  assert.equal(group.Category, "Appearance");
  assert.equal(group.AllowCustomize, true);
  assert.equal(group.AllowNone, true);
  assert.equal(group.AllowColorize, false);
  assert.equal(group.Clothing, false);
  assert.equal(group.BodyCosplay, false);
  assert.equal(group.IsDefault, false);
  assert.equal(group.Random, false);
  assert.equal(group.HasPreviewImages, false);

  assert.deepEqual(plain(group.Asset.map(asset => asset.Name)), plain(shared.HEIGHT_ASSETS.map(entry => entry.assetName)));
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
  assert.equal(pack[0].Description, "-150 cm");
  assert.equal(pack[NEUTRAL_INDEX].Description, "0 cm");
  assert.equal(pack[23].Description, "+80 cm");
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
  assert.equal(found.adjustmentCm, null);
  assert.equal(found.index, null);
});

test("wardrobe: AssetLoadAll/AssetBuildDescription hooks, previews and foreign-group conflict", () => {
  const env = createBCEnv();
  const { game, wardrobe, shared } = env;
  const controller = env.create({
    getPolicy: () => ({ adjustmentCm: 0, lockEnabled: false }),
    onExternalChange: () => {}
  });
  assert.ok(controller, "adapter installs the wardrobe hooks");
  game.resetCounts();
  const groupsBefore = game.addGroupCalls();
  const assetsBefore = game.addAssetCalls().length;

  // BC's async CSV description pass overwrites labels; the post-hook restores them.
  game.AssetBuildDescription(FAMILY);
  const groupAfterDesc = game.liveGroups.find(item => item.Name === GROUP);
  assert.equal(groupAfterDesc.Description, "Puppet Size");
  assert.deepEqual(
    plain(groupAfterDesc.Asset.map(asset => asset.Description)),
    plain(shared.HEIGHT_ASSETS.map(entry => entry.description))
  );
  assert.equal(wardrobe.isAvailable(), true);

  // AssetLoadAll wipes the live arrays (stale maps stay); our post-hook re-adds once.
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

  // Preview hook skips non-existent PNGs for our assets, normal assets still draw.
  game.resetCounts();
  game.DrawAssetPreview(10, 20, wardrobe.asset(10), { Description: "Craft" });
  assert.equal(game.previewRequests().length, 0, "no PNG request for a Puppet Size tile");
  assert.equal(game.previewBoxes().length, 1);
  assert.equal(game.previewBoxes()[0].path, "");
  assert.equal(game.previewBoxes()[0].description, "+10 cm");
  game.DrawAssetPreview(1, 2, game.AssetGet(FAMILY, "Height", "H0950"), {});
  assert.equal(game.previewRequests().length, 1);
  assert.match(game.previewRequests()[0], /H0950\.png$/);

  controller.destroy();
  assert.equal(game.hookCount(), 0, "destroy removes wardrobe and adapter hooks");
  assert.equal(wardrobe.isAvailable(), true, "assets stay registered after hook teardown");

  // Existing foreign group under our name: fail closed and never touch it.
  const conflict = createBCEnv({ foreignGroup: true });
  assert.equal(conflict.game.addGroupCalls(), 1, "wardrobe does not add a duplicate group");
  assert.equal(conflict.game.addAssetCalls().length, 1);
  assert.equal(conflict.wardrobe.ensureRegistered().ok, false);
  assert.equal(conflict.wardrobe.isAvailable(), false);
  const kept = conflict.game.liveGroups.filter(item => item.Name === GROUP);
  assert.equal(kept.length, 1);
  assert.deepEqual(plain(kept[0].Asset.map(asset => asset.Name)), ["ForeignHeightItem"]);
});

test("executor: all 24 values equip the exact asset, adjust height and sync once", () => {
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

test("height hook: any character wearing an asset gets one delta; remote render sends nothing", () => {
  const env = createExecutorEnv();
  const cleanup = env.register();
  const { game } = env;
  game.resetCounts();

  game.attachPCItem(game.other, assetNameForCm(-70));
  game.render(game.other);
  assert.equal(round6(game.other.HeightRatio), round6(0.98 - 70 * 0.002));

  game.attachPCItem(game.other, assetNameForCm(0));
  game.render(game.other);
  assert.equal(round6(game.other.HeightRatio), 0.98, "neutral 0 cm asset keeps native ratio");

  game.attachPCItem(game.other, assetNameForCm(80));
  game.render(game.other);
  assert.equal(round6(game.other.HeightRatio), round6(0.98 + 80 * 0.002));

  // ForceFullHeight makes BC's base ratio 1; the asset delta still applies once.
  game.player.VisualSettings.ForceFullHeight = true;
  game.render(game.other);
  assert.equal(round6(game.other.HeightRatio), round6(1 + 80 * 0.002));
  game.player.VisualSettings.ForceFullHeight = false;

  game.render(game.player);
  assert.equal(round6(game.player.HeightRatio), 0.95, "player without our item is untouched");
  assert.equal(game.writeCalls().length + game.refreshCalls().length +
    game.syncCalls() + game.itemUpdateCalls().length, 0);
  cleanup();
});

test("lock: protects the equipped asset through Change Clothes; unlock adopts cleanly", () => {
  const env = createExecutorEnv();
  const cleanup = env.register();
  const { game, commands, announcements } = env;
  const set = commands.get("puppetSize.set").handler;
  const get = commands.get("puppetSize.get").handler;

  set({ adjustmentCm: 40, lockEnabled: false });
  game.resetCounts();
  const announcementsBefore = announcements.length;
  set({ adjustmentCm: 40, lockEnabled: true });
  assert.equal(game.writeCalls().length + game.refreshCalls().length +
    game.syncCalls() + game.itemUpdateCalls().length, 0, "locking an already-worn item writes nothing");
  assert.ok(announcements.length > announcementsBefore, "state change is announced");
  assert.equal(game.findItem(game.player, GROUP).Asset.Name, assetNameForCm(40));

  // Change Clothes attempts to replace the locked item.
  game.wardrobeSelect(assetNameForCm(-150));
  assert.equal(game.findItem(game.player, GROUP).Asset.Name, assetNameForCm(40),
    "locked item is restored");
  assert.equal(game.writeCalls().length, 1);
  assert.equal(game.writeCalls()[0].name, assetNameForCm(40));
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
  assert.equal(game.writeCalls().length + game.refreshCalls().length +
    game.syncCalls() + game.itemUpdateCalls().length, 0, "unlocking writes nothing");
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

  // External removal while unlocked is adopted locally with no network traffic.
  game.resetCounts();
  game.remoteApply(null);
  assert.equal(game.findItem(game.player, GROUP), null);
  assert.equal(game.writeCalls().length + game.refreshCalls().length +
    game.syncCalls() + game.itemUpdateCalls().length, 0);
  snap = get({});
  assert.equal(snap.adjustmentCm, 0);
  assert.equal(snap.lockEnabled, false);
  assert.equal(snap.equipped, false);
  assert.equal(snap.applied, false);
  assert.equal(snap.wornAssetName, null);
  assert.equal(snap.wornAdjustmentCm, null);
  assert.equal(snap.applicationStatus, "not-applied");
  assert.equal(game.player.Appearance.filter(entry => entry.Asset.Group.Name === "Clothes").length, 1);
  cleanup();
});

test("reset: clear equips the neutral 0 cm asset, unlocks, and invalid payloads are rejected", () => {
  const env = createExecutorEnv();
  const cleanup = env.register();
  const { game, commands, announcements } = env;
  const set = commands.get("puppetSize.set").handler;
  const clear = commands.get("puppetSize.clear").handler;
  const get = commands.get("puppetSize.get").handler;

  set({ adjustmentCm: -40, lockEnabled: true });
  game.resetCounts();
  const snap = clear({});
  assert.equal(game.findItem(game.player, GROUP).Asset.Name, "PuppetClient_Height_0",
    "Reset equips the neutral 0 cm wardrobe item");
  assert.equal(game.writeCalls().length, 1);
  assert.equal(game.writeCalls()[0].name, "PuppetClient_Height_0");
  assert.equal(game.refreshCalls().length, 1);
  assert.equal(game.syncCalls(), 1);
  assert.equal(game.itemUpdateCalls().length, 1);
  assert.equal(snap.adjustmentCm, 0);
  assert.equal(snap.lockEnabled, false);
  assert.equal(snap.assetName, "PuppetClient_Height_0");
  assert.equal(snap.equipped, true);
  assert.equal(snap.applied, true);
  assert.equal(snap.applicationStatus, "applied");
  assert.equal(round6(game.player.HeightRatio), 0.95);

  // Reset unlocked the puppet: Change Clothes can now choose another item.
  game.wardrobeSelect(assetNameForCm(70));
  assert.equal(get({}).adjustmentCm, 70);
  assert.equal(get({}).lockEnabled, false);

  // Reset again is a no-write no-op when 0 cm is already worn; clear from 70 equips 0.
  clear({});
  game.resetCounts();
  const announcementsBeforeIdle = announcements.length;
  const idle = clear({});
  assert.equal(game.writeCalls().length + game.refreshCalls().length +
    game.syncCalls() + game.itemUpdateCalls().length, 0, "reset at neutral writes nothing");
  assert.equal(announcements.length, announcementsBeforeIdle, "reset at neutral does not re-announce");
  assert.equal(idle.adjustmentCm, 0);
  assert.equal(idle.lockEnabled, false);

  // Strict command validation: arbitrary intermediate values never reach BC.
  for (const bad of [-37, 16, 43, 85, 5, -160, 10.5, "10"]) {
    assert.throws(() => set({ adjustmentCm: bad, lockEnabled: false }), /invalid/i);
  }
  assert.equal(game.writeCalls().length + game.refreshCalls().length +
    game.syncCalls() + game.itemUpdateCalls().length, 0);
  cleanup();
});

test("startup adoption, foreign items in our slot, unavailable assets and cleanup", () => {
  // Startup adopts an already-worn 0..80 cm item without rewriting it.
  const adopted = createExecutorEnv();
  adopted.game.attachPCItem(adopted.game.player, assetNameForCm(20));
  adopted.game.resetCounts();
  const cleanupAdopted = adopted.register();
  const snap = adopted.commands.get("puppetSize.get").handler({});
  assert.equal(snap.adjustmentCm, 20);
  assert.equal(snap.lockEnabled, false);
  assert.equal(snap.equipped, true);
  assert.equal(snap.assetName, assetNameForCm(20));
  adopted.game.CharacterLoadCanvas(adopted.game.player);
  assert.equal(adopted.game.writeCalls().length + adopted.game.refreshCalls().length +
    adopted.game.syncCalls() + adopted.game.itemUpdateCalls().length, 0);
  assert.equal(round6(adopted.game.player.HeightRatio), round6(0.95 + 20 * 0.002));
  cleanupAdopted();

  // A foreign item occupying our group is never overwritten or removed.
  const foreign = createExecutorEnv();
  foreign.game.attachPCItem(foreign.game.player, "ForeignHeightItem");
  foreign.game.resetCounts();
  const cleanupForeign = foreign.register();
  const foreignSnap = foreign.commands.get("puppetSize.get").handler({});
  assert.equal(foreignSnap.adjustmentCm, 0);
  assert.equal(foreignSnap.equipped, false);
  assert.equal(foreignSnap.hasForeignItem, true);
  assert.throws(
    () => foreign.commands.get("puppetSize.set").handler({ adjustmentCm: 10, lockEnabled: false }),
    /unrecognised/i
  );
  assert.throws(() => foreign.commands.get("puppetSize.clear").handler({}), /unrecognised/i);
  assert.equal(foreign.game.findItem(foreign.game.player, GROUP).Asset.Name, "ForeignHeightItem");
  assert.equal(foreign.game.writeCalls().length + foreign.game.refreshCalls().length, 0);
  cleanupForeign();

  // Registration failure reports unavailability; set fails closed, clear stays safe.
  const broken = createExecutorEnv({ registrationFailure: true });
  broken.game.resetCounts();
  const cleanupBroken = broken.register();
  const brokenSnap = broken.commands.get("puppetSize.get").handler({});
  assert.equal(brokenSnap.assetsAvailable, false);
  assert.equal(brokenSnap.supported, false);
  assert.equal(brokenSnap.applicationStatus, "unavailable");
  assert.ok(typeof brokenSnap.assetsReason === "string" && brokenSnap.assetsReason.length > 0);
  assert.throws(
    () => broken.commands.get("puppetSize.set").handler({ adjustmentCm: 10, lockEnabled: false }),
    /unavailable|registration failed|not registered|not ready/i
  );
  assert.equal(broken.commands.get("puppetSize.clear").handler({}).adjustmentCm, 0);
  assert.equal(broken.game.writeCalls().length + broken.game.refreshCalls().length +
    broken.game.syncCalls() + broken.game.itemUpdateCalls().length, 0);
  cleanupBroken();

  // Cleanup unregisters everything and never strips the worn appearance.
  const env = createExecutorEnv();
  const cleanup = env.register();
  env.commands.get("puppetSize.set").handler({ adjustmentCm: -40, lockEnabled: true });
  assert.ok(env.presence(), "presence snapshot is published");
  assert.equal(env.presence().puppetSize.adjustmentCm, -40);
  const writes = env.game.writeCalls().length;
  const syncs = env.game.syncCalls();
  cleanup();
  assert.equal(env.commands.size, 0);
  assert.equal(env.presence(), null);
  assert.equal(env.game.hookCount(), 0, "all Mod SDK hooks are removed");
  assert.equal(env.game.findItem(env.game.player, GROUP).Asset.Name, assetNameForCm(-40));
  assert.equal(env.game.writeCalls().length, writes);
  assert.equal(env.game.syncCalls(), syncs);
});
