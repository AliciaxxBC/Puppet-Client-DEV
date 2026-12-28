"use strict";

// Focused Puppet Size regression coverage: shared model, real wardrobe
// registration behavior, BC adapter application/lock/reset, wardrobe-origin
// reconciliation, executor lifecycle, persistence and static safety.
const test = require("node:test");
const assert = require("node:assert/strict");
const vm = require("node:vm");
const {
  requireSource, plain, silentConsole, FAMILY, GROUP, ECHO_GROUP, ALL_CM, FILES,
  round6, assetNameForCm, loadShared, createBCEnv, createExecutorEnv,
  createMockBC, attachGame
} = require("./PuppetSizeHarness.js");

async function flush(count = 20) {
  for (let i = 0; i < count; i += 1) await new Promise(resolve => setImmediate(resolve));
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
    const responses = sent.slice(before).filter(item =>
      item.kind === "response" && String(item.requestId) === String(requestId));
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

test("shared model: 24 assets, wardrobe flags, labels and discrete index helpers", () => {
  const SHARED = loadShared();
  assert.equal(SHARED.MIN_CM, -150);
  assert.equal(SHARED.MAX_CM, 80);
  assert.equal(SHARED.STEP_CM, 10);
  assert.equal(SHARED.STEP_COUNT, 24);
  assert.equal(SHARED.RATIO_PER_CM, 0.002);
  assert.equal(SHARED.HEIGHT_ASSETS.length, 24);
  assert.equal(SHARED.ASSET_NAMES.length, 24);
  assert.equal(new Set(SHARED.ASSET_NAMES).size, 24);
  assert.notEqual(GROUP, ECHO_GROUP);

  ALL_CM.forEach((cm, index) => {
    const entry = SHARED.HEIGHT_ASSETS[index];
    assert.equal(entry.index, index);
    assert.equal(entry.adjustmentCm, cm);
    assert.equal(entry.assetName, assetNameForCm(cm));
    assert.equal(entry.deltaRatio, round6(cm * 0.002));
    assert.equal(entry.description, cm === 0 ? "0 cm" : (cm > 0 ? "+" : "") + cm + " cm");
    assert.equal(SHARED.stepIndexToAdjustment(index), cm);
    assert.equal(SHARED.adjustmentToStepIndex(cm), index);
    assert.equal(SHARED.heightAssetForAdjustment(cm), entry);
    assert.equal(SHARED.adjustmentForHeightAsset(entry.assetName), cm);
    assert.equal(SHARED.isOwnedHeightAsset(entry.assetName), true);
  });
  assert.equal(SHARED.isOwnedHeightAsset("身高减40cm"), false);
  assert.equal(SHARED.stepIndexToAdjustment(-1), null);
  assert.equal(SHARED.stepIndexToAdjustment(24), null);
  assert.equal(SHARED.stepIndexToAdjustment(1.5), null);
  assert.equal(SHARED.adjustmentToStepIndex(79), null);
  assert.equal(SHARED.adjustmentToStepIndex(74), null);
  assert.equal(SHARED.adjustmentToStepIndex(85), null);
  assert.equal(SHARED.snapStepIndex(-3), 0);
  assert.equal(SHARED.snapStepIndex(19.6), 20);
  assert.equal(SHARED.snapStepIndex(99), 23);
  for (const invalid of [null, undefined, "10", 5, -160, 85, 0.5, NaN, Infinity]) {
    assert.equal(SHARED.heightAssetForAdjustment(invalid), null);
  }

  const definitions = SHARED.createAssetDefinitions();
  assert.equal(definitions.length, 24);
  definitions.forEach((definition, index) => {
    assert.equal(definition.Name, assetNameForCm(-150 + index * 10));
    assert.match(definition.Description, /cm$/);
    assert.equal(definition.Visible, false);
    assert.equal(definition.Random, false);
    assert.equal(definition.Value, 0);
    assert.equal(definition.AllowLock, false);
    assert.equal(definition.Wear, true);
    assert.equal(Object.prototype.hasOwnProperty.call(definition, "Zoom"), false);
  });
  const groupDef = SHARED.createGroupDefinition();
  assert.equal(groupDef.Group, GROUP);
  assert.equal(groupDef.Description, "Puppet Size");
  assert.equal(groupDef.Category, "Appearance");
  assert.equal(groupDef.AllowCustomize, true, "BC AppearanceLoad wardrobe filter requires this");
  assert.equal(groupDef.AllowColorize, false);
  assert.equal(groupDef.AllowNone, true);
  assert.equal(groupDef.Clothing, false);
  assert.equal(groupDef.BodyCosplay, false);
  assert.equal(groupDef.HasPreviewImages, false);
  assert.equal(groupDef.Asset.length, 0);
  assert.equal(SHARED.formatAdjustment(-150), "\u2212150 cm");
  assert.equal(SHARED.formatAdjustment(0), "0 cm");
  assert.equal(SHARED.formatAdjustment(80), "+80 cm");
  assert.equal(SHARED.formatEffectiveHeight(103.333), "\u2248 103 cm");
});

test("effective height uses the proportional BC HeightRatio model and invents no unknown cm", () => {
  const SHARED = loadShared();
  const size = (cm, native, lock = false) =>
    SHARED.computeSize({ adjustmentCm: cm, lockEnabled: lock }, native);

  const defect = size(-150, { ratio: 0.90, cm: 155, forceFullHeight: false });
  assert.equal(defect.targetRatio, 0.60, "0.90 + (-150 * 0.002)");
  assert.equal(defect.effectiveAdjustmentCm, -150);
  assert.equal(defect.effectiveScale, 0.667);
  assert.equal(defect.effectiveHeightCm, 103.3, "155 * 0.60 / 0.90, NOT 73 or 95");
  assert.equal(defect.appliedHeightCm, 103.3, "selection applies without lock");
  assert.equal(defect.appliedAdjustmentCm, -150);

  const natives = [
    { cm: 155, ratio: 0.90 }, { cm: 165, ratio: 0.95 }, { cm: 175, ratio: 1.0 }
  ];
  for (const native of natives) {
    for (let i = 0; i < ALL_CM.length; i += 1) {
      const cm = ALL_CM[i];
      const raw = round6(native.ratio + cm * 0.002);
      const result = size(cm, { ...native, forceFullHeight: false });
      assert.equal(result.targetRatio, raw);
      assert.equal(result.effectiveRatio, raw);
      assert.equal(result.effectiveAdjustmentCm, cm);
      assert.equal(result.effectiveHeightCm, Math.round(native.cm * raw / native.ratio * 10) / 10);
      assert.equal(result.appliedRatio, raw);
      assert.equal(result.appliedAdjustmentCm, cm);
      assert.equal(result.clamped, false);
      const unlocked = size(cm, { ...native, forceFullHeight: false }, false);
      assert.equal(unlocked.effectiveHeightCm, result.effectiveHeightCm);
      assert.equal(unlocked.appliedRatio, raw);
      assert.equal(unlocked.lockEnabled, false);
      assert.equal(unlocked.enforced, false);
    }
  }
  assert.equal(size(80, { ratio: 0.90, cm: 155 }).effectiveHeightCm, 182.6);
  assert.equal(size(-150, { ratio: 0.95, cm: 165 }).effectiveHeightCm, 112.9);
  assert.equal(size(80, { ratio: 0.95, cm: 165 }).effectiveHeightCm, 192.8);
  assert.equal(size(80, { ratio: 1, cm: 175 }).effectiveHeightCm, 203);

  const forcedMin = size(-150, { ratio: 0.90, cm: 155, forceFullHeight: true });
  assert.equal(forcedMin.baseRatio, 1);
  assert.equal(forcedMin.targetRatio, 0.70);
  assert.equal(forcedMin.effectiveHeightCm, 122.5);
  const forcedMax = size(80, { ratio: 0.90, cm: 155, forceFullHeight: true });
  assert.equal(forcedMax.targetRatio, 1.16);
  assert.equal(forcedMax.effectiveHeightCm, 203);

  const lowClamp = size(-150, { ratio: 0.40, cm: 155 });
  assert.equal(lowClamp.targetRatio, 0.15);
  assert.equal(lowClamp.effectiveAdjustmentCm, -125);
  assert.equal(lowClamp.effectiveHeightCm, 58.1);
  assert.equal(lowClamp.clamped, true);
  assert.equal(lowClamp.clampedAtMin, true);
  const highClamp = size(80, { ratio: 1, baseRatio: 1.95, cm: 175 });
  assert.equal(highClamp.targetRatio, 2);
  assert.equal(highClamp.effectiveAdjustmentCm, 25);
  assert.equal(highClamp.clampedAtMax, true);

  const unknown = size(-150, { ratio: 0.90, cm: null });
  assert.equal(unknown.effectiveHeightCm, null, "unknown native height never invents centimetres");
  assert.equal(unknown.effectiveScale, 0.667);
  assert.deepEqual(plain(SHARED.nativeFromAsset("H0950", 0.95)),
    { assetName: "H0950", ratio: 0.95, cm: 165, exact: true });
  assert.deepEqual(plain(SHARED.nativeFromAsset("Custom", 0.93)),
    { assetName: "Custom", ratio: 0.93, cm: null, exact: false });
  assert.equal(SHARED.effectiveHeightCm({ ratio: 0.95, nativeCm: 165, baseRatio: 0.95 }), 165);
  assert.equal(SHARED.effectiveHeightCm({ ratio: 0.95 }), null);
});

test("validation, independent lock model and snapshot sanitising", () => {
  const SHARED = loadShared();
  for (const cm of ALL_CM) {
    assert.deepEqual(plain(SHARED.normalise({ adjustmentCm: cm, lockEnabled: false })),
      { adjustmentCm: cm, lockEnabled: false });
    assert.deepEqual(plain(SHARED.normalise({ adjustmentCm: cm, lockEnabled: true })),
      { adjustmentCm: cm, lockEnabled: true });
    assert.equal(SHARED.isActive({ adjustmentCm: cm, lockEnabled: false }), cm !== 0);
    assert.equal(SHARED.isActive({ adjustmentCm: cm, lockEnabled: true }), true);
  }
  assert.equal(SHARED.requiresEnforcement({ adjustmentCm: 0, lockEnabled: true }), true);
  assert.equal(SHARED.requiresEnforcement({ adjustmentCm: 0, lockEnabled: false }), false);
  assert.deepEqual(plain(SHARED.defaults()), { adjustmentCm: 0, lockEnabled: false });
  for (const invalid of [
    null, {}, { adjustmentCm: 15, lockEnabled: true }, { adjustmentCm: 79, lockEnabled: false },
    { adjustmentCm: 74, lockEnabled: false }, { adjustmentCm: 85, lockEnabled: true },
    { adjustmentCm: -160, lockEnabled: true }, { adjustmentCm: "10", lockEnabled: true },
    { adjustmentCm: 10 }, { adjustmentCm: 10, lockEnabled: "yes" }, { adjustmentCm: NaN, lockEnabled: true }
  ]) assert.equal(SHARED.normalise(invalid), null);
  assert.deepEqual(plain(SHARED.sanitise({ adjustmentCm: -44, lockEnabled: true })),
    { adjustmentCm: -40, lockEnabled: true });
  assert.deepEqual(plain(SHARED.withAdjustment({ adjustmentCm: -40, lockEnabled: true }, 80)),
    { adjustmentCm: 80, lockEnabled: true });
  assert.deepEqual(plain(SHARED.withAdjustment({ adjustmentCm: -40, lockEnabled: false }, 0)),
    { adjustmentCm: 0, lockEnabled: false });
  assert.deepEqual(plain(SHARED.withLock({ adjustmentCm: -80, lockEnabled: false }, true)),
    { adjustmentCm: -80, lockEnabled: true });
  assert.deepEqual(plain(SHARED.withLock({ adjustmentCm: -80, lockEnabled: true }, false)),
    { adjustmentCm: -80, lockEnabled: false });

  const clean = SHARED.sanitiseSnapshot({
    adjustmentCm: 80, lockEnabled: false, nativeHeightCm: 165, nativeHeightRatio: 0.95,
    baseRatio: 0.95, targetRatio: 1.11, effectiveRatio: 1.11, effectiveAdjustmentCm: 80,
    effectiveHeightCm: 192.8, effectiveScale: 1.168, assetsAvailable: true,
    assetsMode: "puppet-client-assets", supported: true, applied: true, appliedRatio: 1.11,
    appliedAdjustmentCm: 80, appliedHeightCm: 192.8, localItem: "PuppetClient_Height_P80",
    synchronised: true, hookActive: true, applicationStatus: "applied"
  });
  assert.equal(clean.assetName, "PuppetClient_Height_P80");
  assert.equal(clean.appliedAdjustmentCm, 80);
  assert.equal(clean.localItem, "PuppetClient_Height_P80");
  assert.equal(clean.supported, true);
  const legacy = SHARED.sanitiseSnapshot({
    adjustmentCm: -40, lockEnabled: true, echoAvailable: true, echoMode: "echo-items", supported: true
  });
  assert.equal(legacy.assetsAvailable, false);
  assert.equal(legacy.supported, false);
  assert.equal(Object.prototype.hasOwnProperty.call(legacy, "echoAvailable"), false);
  const unavailable = SHARED.sanitiseSnapshot({
    adjustmentCm: 10, lockEnabled: false, assetsAvailable: false, assetsReason: "  broken  ", supported: true
  });
  assert.equal(unavailable.supported, false);
  assert.equal(unavailable.applicationStatus, "unavailable");
});

test("BC registration produces real Change Clothes assets with surviving labels and previews", () => {
  const env = createBCEnv();
  const { game } = env;
  assert.equal(game.addGroupCalls(), 1);
  assert.equal(game.addAssetCalls().length, 24);
  const group = game.liveGroups.find(item => item.Name === GROUP);
  assert.ok(group);
  assert.equal(group.AllowCustomize, true, "passes BC Appearance.js wardrobe filter");
  assert.equal(group.AllowColorize, false);
  assert.equal(group.Description, "Puppet Size");
  assert.equal(group.Asset.length, 24);
  assert.equal(group.Asset.every(asset =>
    asset.Visible === false && asset.Random === false && asset.Value === 0 && asset.Wear === true), true);
  assert.equal(game.wardrobeGroups().some(item => item.Name === GROUP), true,
    "group appears in Change Clothes");
  const listed = game.wardrobeAssetsForPack();
  assert.equal(listed.length, 24, "all 24 options are inventory-available");
  assert.deepEqual(listed.map(asset => asset.Description),
    ALL_CM.map(cm => cm === 0 ? "0 cm" : (cm > 0 ? "+" : "") + cm + " cm"));
  assert.equal(game.addGroupDefs()[0].AllowCustomize, true);
  assert.equal(game.addAssetDefs().every(def => def.Zoom === undefined), true);

  // BC's async CSV description builder overwrites labels; the hook restores them.
  game.runHook("AssetBuildDescription", [FAMILY], () => game.AssetBuildDescription(FAMILY));
  assert.equal(group.Description, "Puppet Size");
  assert.equal(group.Asset[0].Description, "-150 cm");
  assert.equal(group.Asset[23].Description, "+80 cm");
  assert.equal(group.Asset[15].Description, "0 cm");

  const bc = env.create();
  const snap = bc.snapshot();
  assert.equal(snap.assetsAvailable, true);
  assert.equal(snap.supported, true);
  assert.equal(snap.hookActive, true);
  assert.equal(snap.nativeHeightAsset, "H0950");
  assert.equal(snap.nativeHeightRatio, 0.95);
  assert.equal(snap.applied, false);
  assert.equal(game.hookList("CharacterAppearanceSetHeightModifiers").length, 1);
  assert.equal(game.hookList("CharacterAppearanceSetHeightModifiers")[0].priority, 1000);
  assert.equal(game.hookList("CharacterLoadCanvas").length, 1);
  assert.equal(game.hookList("DrawAssetPreview").length, 1);

  // Custom previews render a labeled box without requesting missing PNG files.
  game.resetCounts();
  game.DrawAssetPreview(10, 20, group.Asset[0], {});
  assert.deepEqual(game.previewRequests(), []);
  assert.equal(game.previewBoxes().length, 1);
  assert.equal(game.previewBoxes()[0].path, "");
  assert.equal(game.previewBoxes()[0].description, "-150 cm");

  // Hook cleanup removes controller hooks only; module registration hooks persist.
  bc.destroy();
  assert.equal(game.hookCount("CharacterAppearanceSetHeightModifiers"), 0);
  assert.equal(game.hookCount("CharacterLoadCanvas"), 0);
  assert.equal(game.hookCount("DrawAssetPreview"), 0);
  assert.equal(game.hookCount("AssetLoadAll"), 1);
  assert.equal(game.hookCount("AssetBuildDescription"), 1);
});

test("registration survives repeated AssetLoadAll, stale maps, late base load and fails closed", () => {
  const env = createBCEnv();
  const { game } = env;
  const firstGroup = game.groups.get(GROUP);
  game.AssetLoadAll();
  const liveGroup = game.liveGroups.find(item => item.Name === GROUP);
  assert.ok(liveGroup);
  assert.notEqual(liveGroup, firstGroup, "fresh group created after BC reset live arrays");
  assert.equal(liveGroup.Asset.length, 24);
  assert.equal(game.liveAssets.filter(asset => asset.Group.Name === GROUP).length, 24);
  assert.equal(game.addGroupCalls(), 2);
  assert.equal(game.addAssetCalls().length, 48);
  game.runHook("AssetBuildDescription", [FAMILY], () => game.AssetBuildDescription(FAMILY));
  assert.equal(liveGroup.Asset[0].Description, "-150 cm");
  game.AssetLoadAll();
  assert.equal(game.liveGroups.find(item => item.Name === GROUP).Asset.length, 24);
  assert.equal(game.addGroupCalls(), 3, "persistent hook re-registers on every reload");

  const late = createBCEnv({ lateBaseLoad: true });
  assert.equal(late.game.liveGroups.length, 0);
  assert.equal(late.game.hookList("AssetLoadAll").length, 1);
  assert.equal(late.game.addGroupCalls(), 0);
  late.game.AssetLoadAll();
  assert.equal(late.game.liveGroups.find(item => item.Name === GROUP).Asset.length, 24);
  const lateBC = late.create();
  assert.equal(lateBC.snapshot().assetsAvailable, true);
  assert.equal(lateBC.snapshot().supported, true);

  const conflict = createBCEnv({ foreignGroup: true });
  assert.equal(conflict.game.addGroupCalls(), 1);
  assert.equal(conflict.game.addAssetCalls().length, 0);
  assert.equal(conflict.game.groups.get(GROUP).Asset.length, 1);
  const conflictBC = conflict.create();
  assert.equal(conflictBC.snapshot().assetsAvailable, false);
  assert.match(conflictBC.snapshot().assetsReason, /conflicts with an existing group/);
  assert.equal(conflictBC.snapshot().supported, false);
  assert.throws(() => conflictBC.apply({ adjustmentCm: -150, lockEnabled: false }),
    /height assets are unavailable/);
  assert.equal(conflict.game.writeCalls().length, 0);
  assert.equal(conflict.game.syncCalls(), 0);
  assert.equal(conflict.game.AssetGet(FAMILY, GROUP, "ForeignHeightItem").Name, "ForeignHeightItem");

  const failed = createBCEnv({ registrationFailure: true });
  const failedBC = failed.create();
  assert.equal(failedBC.snapshot().assetsAvailable, false);
  assert.equal(failedBC.snapshot().supported, false);
  assert.throws(() => failedBC.apply({ adjustmentCm: 20, lockEnabled: false }),
    /height assets are unavailable/);
  assert.equal(failed.game.player.HeightRatio, 0.95);
  assert.equal(failed.game.syncCalls(), 0);
});

test("BC adapter applies all 24 assets, keeps lock independent, suppresses duplicates and clears safely", () => {
  const env = createBCEnv();
  const { game, shared: SHARED } = env;
  const bc = env.create();
  const player = game.player;
  const itemView = item => (item ? plain({
    assetName: item.Asset.Name,
    group: item.Asset.Group && item.Asset.Group.Name,
    zoom: item.Asset.ZoomModifier,
    color: item.Color,
    property: item.Property,
    difficulty: item.Difficulty
  }) : null);
  const nativeBefore = itemView(game.findItem(player, "Height"));

  for (const cm of ALL_CM) {
    game.resetCounts();
    const result = bc.apply({ adjustmentCm: cm, lockEnabled: false });
    const name = assetNameForCm(cm);
    assert.equal(result.applied, true, "unlocked selection is applied at " + cm);
    assert.equal(result.synchronised, true);
    assert.equal(game.writeCalls().length, 1);
    assert.equal(game.writeCalls()[0].assetName, name);
    assert.equal(game.refreshCalls().length, 1);
    assert.equal(game.syncCalls(), 1);
    assert.equal(game.itemUpdateCalls().length, 1);
    assert.equal(game.itemUpdateCalls()[0].group, GROUP);
    const items = player.Appearance.filter(item => item.Asset.Group.Name === GROUP);
    assert.equal(items.length, 1);
    assert.equal(items[0].Asset.Name, name);
    const target = round6(0.95 + cm * 0.002);
    assert.equal(player.HeightRatio, target);
    const snap = bc.snapshot();
    assert.equal(snap.applied, true);
    assert.equal(snap.appliedRatio, target);
    assert.equal(snap.appliedAdjustmentCm, cm);
    assert.equal(SHARED.effectiveHeightCm({
      ratio: snap.appliedRatio, nativeCm: 165, baseRatio: 0.95
    }), Math.round(165 * target / 0.95 * 10) / 10);
    assert.equal(snap.lockEnabled, false);
  }
  assert.deepEqual(itemView(game.findItem(player, "Height")), nativeBefore);

  // Lock toggling on the already-worn asset performs no write/refresh/sync.
  game.resetCounts();
  const locked = bc.apply({ adjustmentCm: 80, lockEnabled: true });
  assert.equal(locked.applied, true);
  assert.equal(bc.snapshot().lockEnabled, true);
  assert.equal(game.writeCalls().length, 0);
  assert.equal(game.refreshCalls().length, 0);
  assert.equal(game.syncCalls(), 0);
  assert.equal(game.itemUpdateCalls().length, 0);
  assert.equal(game.findItem(player, GROUP).Asset.Name, assetNameForCm(80));
  game.resetCounts();
  const unlocked = bc.apply({ adjustmentCm: 80, lockEnabled: false });
  assert.equal(unlocked.applied, true);
  assert.equal(bc.snapshot().lockEnabled, false);
  assert.equal(game.findItem(player, GROUP).Asset.Name, assetNameForCm(80), "unlock does not remove appearance");
  assert.equal(game.writeCalls().length, 0);

  // Identical state is a no-op.
  game.resetCounts();
  for (let i = 0; i < 5; i += 1) {
    const repeat = bc.apply({ adjustmentCm: 80, lockEnabled: false });
    assert.equal(repeat.refreshed, false);
  }
  assert.equal(game.writeCalls().length + game.refreshCalls().length + game.syncCalls() +
    game.itemUpdateCalls().length, 0);

  // Real 0 cm asset is a genuine selection; clear() is the native reset.
  bc.apply({ adjustmentCm: 0, lockEnabled: false });
  assert.equal(game.findItem(player, GROUP).Asset.Name, "PuppetClient_Height_0");
  assert.equal(player.HeightRatio, 0.95);
  game.resetCounts();
  const cleared = bc.clear();
  assert.equal(cleared.applied, false);
  assert.equal(cleared.restored, true);
  assert.equal(cleared.synchronised, true);
  assert.equal(game.removeCalls().length, 1);
  assert.equal(game.removeCalls()[0].group, GROUP);
  assert.equal(game.findItem(player, GROUP), null);
  assert.equal(player.HeightRatio, 0.95);
  assert.equal(bc.snapshot().localItem, null);
  assert.equal(bc.snapshot().applied, false);

  // Destroy cleans hooks only; the account's worn item survives logout/teardown.
  bc.apply({ adjustmentCm: -40, lockEnabled: false });
  game.resetCounts();
  bc.destroy();
  assert.equal(game.findItem(player, GROUP).Asset.Name, assetNameForCm(-40));
  assert.equal(game.removeCalls().length, 0);
  assert.equal(game.syncCalls(), 0);
  assert.equal(game.hookCount("CharacterAppearanceSetHeightModifiers"), 0);

  const second = env.create();
  assert.equal(game.addGroupCalls(), 1, "repeated controllers do not re-register");
  assert.equal(game.addAssetCalls().length, 24);
  second.destroy();
});

test("BC adapter rollback, unknown-item protection, Echo/outfit isolation and remote rendering", () => {
  const env = createBCEnv();
  const { game, shared: SHARED } = env;
  const player = game.player;
  const bc = env.create();
  const echo = game.attachItem(player, ECHO_GROUP, "身高减40cm", {
    color: ["#112233", "#445566"], property: { Custom: 7 }
  });
  const outfit = game.attachItem(player, "Clothes", "Dress", { color: ["#abcdef"] });
  const itemView = item => (item ? plain({
    assetName: item.Asset.Name,
    group: item.Asset.Group && item.Asset.Group.Name,
    zoom: item.Asset.ZoomModifier,
    color: item.Color,
    property: item.Property,
    difficulty: item.Difficulty
  }) : null);
  const echoBefore = itemView(echo);
  const outfitBefore = itemView(outfit);
  const nativeBefore = itemView(game.findItem(player, "Height"));

  bc.apply({ adjustmentCm: 20, lockEnabled: false });
  const ratio20 = round6(0.95 + 20 * 0.002);
  assert.equal(player.HeightRatio, ratio20);

  game.setSyncError(new Error("sync exploded"));
  assert.throws(() => bc.apply({ adjustmentCm: 30, lockEnabled: false }),
    /previous appearance was restored/);
  assert.equal(game.findItem(player, GROUP).Asset.Name, assetNameForCm(20));
  assert.equal(player.HeightRatio, ratio20);
  assert.equal(bc.snapshot().applied, true);
  assert.equal(bc.snapshot().appliedAdjustmentCm, 20);
  game.setSyncError(null);

  game.setRefreshError(new Error("refresh exploded"));
  assert.throws(() => bc.apply({ adjustmentCm: 40, lockEnabled: false }),
    /previous appearance was restored/);
  game.setRefreshError(null);
  assert.equal(game.findItem(player, GROUP).Asset.Name, assetNameForCm(20));
  assert.equal(player.HeightRatio, ratio20);
  assert.equal(bc.snapshot().appliedAdjustmentCm, 20);

  game.setWriteError(new Error("write exploded"));
  assert.throws(() => bc.apply({ adjustmentCm: -50, lockEnabled: false }),
    /previous appearance was restored/);
  game.setWriteError(null);
  assert.equal(game.findItem(player, GROUP).Asset.Name, assetNameForCm(20));
  assert.equal(player.HeightRatio, ratio20);

  game.setUpdateError(new Error("clear room exploded"));
  const cleared = bc.clear();
  assert.equal(cleared.restored, true, "Reset still removes locally if the room update fails");
  assert.equal(cleared.synchronised, false);
  assert.equal(game.findItem(player, GROUP), null);
  assert.equal(player.HeightRatio, 0.95);
  assert.equal(bc.snapshot().applied, false);
  game.setUpdateError(null);
  assert.deepEqual(itemView(game.findItem(player, ECHO_GROUP)), echoBefore);
  assert.deepEqual(itemView(game.findItem(player, "Clothes")), outfitBefore);
  assert.deepEqual(itemView(game.findItem(player, "Height")), nativeBefore);
  assert.equal(game.writeCalls().every(call => call.group === GROUP), true);
  assert.equal(game.removeCalls().every(call => call.group === GROUP), true);

  // Unknown item in our group is never overwritten or removed.
  const unknownEnv = createBCEnv();
  const unknown = unknownEnv.game.attachItem(unknownEnv.game.player, GROUP, "PuppetClient_Height_Future");
  const unknownView = item => plain({
    assetName: item.Asset.Name, group: item.Asset.Group.Name,
    color: item.Color, property: item.Property, difficulty: item.Difficulty
  });
  const unknownBefore = unknownView(unknown);
  const unknownBC = unknownEnv.create();
  assert.equal(unknownBC.snapshot().applied, false);
  assert.throws(() => unknownBC.apply({ adjustmentCm: 10, lockEnabled: false }), /unrecognized item/);
  assert.deepEqual(unknownView(unknownEnv.game.findItem(unknownEnv.game.player, GROUP)), unknownBefore);
  unknownBC.clear();
  assert.deepEqual(unknownView(unknownEnv.game.findItem(unknownEnv.game.player, GROUP)), unknownBefore);
  assert.equal(unknownBC.snapshot().applied, false);

  // Render hook: remote wearer gets its native baseline plus delta, no drift;
  // unknown items are ignored; an inner hook composes additively.
  game.resetCounts();
  const other = game.other;
  game.render(other);
  assert.equal(other.HeightRatio, 0.98);
  game.attachPCItem(other, assetNameForCm(-150));
  game.render(other);
  assert.equal(other.HeightRatio, 0.68);
  for (let i = 0; i < 20; i += 1) game.render(other);
  assert.equal(other.HeightRatio, 0.68);
  game.attachPCItem(other, assetNameForCm(80));
  game.render(other);
  assert.equal(other.HeightRatio, 1.14);
  assert.equal(game.refreshCalls().length + game.writeCalls().length + game.syncCalls(), 0);
  game.attachItem(other, GROUP, "PuppetClient_Height_Future");
  game.render(other);
  assert.equal(other.HeightRatio, 0.98);

  const additiveEnv = createBCEnv();
  const additiveBC = additiveEnv.create();
  additiveEnv.game.modApi.hookFunction("CharacterAppearanceSetHeightModifiers", 500, (args, next) => {
    const result = next(args);
    if (args[0]) args[0].HeightRatio = round6(args[0].HeightRatio + 0.02);
    return result;
  });
  additiveEnv.game.attachPCItem(additiveEnv.game.other, assetNameForCm(20));
  additiveEnv.game.render(additiveEnv.game.other);
  assert.equal(additiveEnv.game.other.HeightRatio, 1.04);
  additiveBC.destroy();

  game.setForceFullHeight(true);
  bc.apply({ adjustmentCm: -40, lockEnabled: false });
  assert.equal(player.HeightRatio, 0.92);
  const forced = bc.snapshot();
  assert.equal(forced.forceFullHeight, true);
  assert.equal(forced.baseRatio, 1);
  assert.equal(forced.appliedRatio, 0.92);
  assert.equal(SHARED.effectiveHeightCm({
    ratio: forced.appliedRatio, nativeCm: 165, forceFullHeight: true, baseRatio: 1
  }), 161);
  bc.destroy();
});

test("passive receiver installs the render hook before Player exists and renders remote items", () => {
  const env = createBCEnv();
  const { game } = env;
  env.window.Player = null;
  const bc = env.create();
  assert.equal(game.hookList("CharacterAppearanceSetHeightModifiers").length, 1,
    "height hook does not depend on Player or write APIs");
  assert.equal(bc.snapshot().supported, false);
  env.window.Player = game.player;
  game.attachPCItem(game.other, assetNameForCm(-100));
  game.render(game.other);
  assert.equal(game.other.HeightRatio, 0.78);
  bc.destroy();
});

test("wardrobe selection reconciles unlocked state, syncs the room and respects Lock", () => {
  const env = createBCEnv();
  const { game } = env;
  const changes = [];
  const bc = env.create({ onPlayerAppearanceChange: change => changes.push(change) });
  const player = game.player;
  game.resetCounts();

  // Wardrobe click: BC sets item + CharacterRefresh(Player) Push=true, no room update.
  game.wardrobeSelect(assetNameForCm(-40));
  assert.equal(player.HeightRatio, 0.87);
  assert.equal(changes.length, 1);
  assert.deepEqual(plain(changes[0].state), { adjustmentCm: -40, lockEnabled: false });
  assert.equal(changes[0].removed, false);
  assert.equal(game.itemUpdateCalls().length, 1, "missing room update sent once");
  assert.equal(game.itemUpdateCalls()[0].group, GROUP);
  assert.equal(game.syncCalls(), 1, "BC's own account sync; no duplicate account sync");
  assert.equal(bc.snapshot().applied, true);
  assert.equal(bc.snapshot().appliedAdjustmentCm, -40);

  // Unlocked wardrobe removal is accepted and announced.
  game.resetCounts();
  game.wardrobeSelect(null);
  assert.equal(player.HeightRatio, 0.95);
  assert.equal(changes.length, 2);
  assert.deepEqual(plain(changes[1].state), { adjustmentCm: 0, lockEnabled: false });
  assert.equal(changes[1].removed, true);
  assert.equal(game.itemUpdateCalls().length, 1);
  assert.equal(bc.snapshot().applied, false);

  // Change Clothes Cancel/Restore calls CharacterLoadCanvas directly (no
  // CharacterRefresh): the observer still adopts the restored appearance.
  game.resetCounts();
  game.wardrobeSelect(assetNameForCm(-40));
  assert.equal(changes.length, 3);
  game.resetCounts();
  game.wardrobeRestore(null);
  assert.equal(changes.length, 4);
  assert.deepEqual(plain(changes[3].state), { adjustmentCm: 0, lockEnabled: false });
  assert.equal(changes[3].removed, true);
  assert.equal(game.itemUpdateCalls().length, 1);
  assert.equal(game.findItem(player, GROUP), null);
  assert.equal(player.HeightRatio, 0.95);

  // Locked: wardrobe replacement and removal are re-asserted to the locked value.
  bc.apply({ adjustmentCm: -40, lockEnabled: true });
  game.resetCounts();
  game.wardrobeSelect(assetNameForCm(20));
  assert.equal(game.findItem(player, GROUP).Asset.Name, assetNameForCm(-40));
  assert.equal(player.HeightRatio, 0.87);
  assert.equal(changes.length, 4, "locked enforcement does not adopt the escape selection");
  assert.equal(game.itemUpdateCalls().length, 1);
  assert.equal(bc.snapshot().lockEnabled, true);
  assert.equal(bc.snapshot().applied, true);
  game.resetCounts();
  game.wardrobeSelect(null);
  assert.equal(game.findItem(player, GROUP).Asset.Name, assetNameForCm(-40));
  assert.equal(player.HeightRatio, 0.87);
  assert.equal(game.writeCalls().at(-1).assetName, assetNameForCm(-40));

  // Direct Cancel/Restore (no CharacterRefresh) still enforces Lock.
  game.resetCounts();
  game.wardrobeRestore(assetNameForCm(20));
  assert.equal(game.findItem(player, GROUP).Asset.Name, assetNameForCm(-40));
  assert.equal(player.HeightRatio, 0.87);
  assert.equal(bc.snapshot().applied, true);

  // Failed enforcement is rolled back and remains armed for the next redraw.
  game.resetCounts();
  game.setWriteError(new Error("locked write failed"));
  game.wardrobeSelect(assetNameForCm(20));
  assert.equal(game.findItem(player, GROUP).Asset.Name, assetNameForCm(20));
  assert.equal(bc.snapshot().applied, false);
  game.setWriteError(null);
  game.CharacterLoadCanvas(player);
  assert.equal(game.findItem(player, GROUP).Asset.Name, assetNameForCm(-40));
  assert.equal(player.HeightRatio, 0.87);
  assert.equal(bc.snapshot().applied, true);
  bc.destroy();
});

test("executor adopts worn items without deletion, applies/clears and announces wardrobe changes", () => {
  const env = createExecutorEnv({ puppeteers: [{ id: "1" }] });
  const { game, commands } = env;
  game.attachPCItem(game.player, assetNameForCm(-40));
  game.rebuildPlayerHeight();
  game.resetCounts();
  const cleanup = env.register();
  assert.deepEqual([...commands.keys()], ["puppetSize.set", "puppetSize.clear", "puppetSize.get"]);
  assert.equal(commands.get("puppetSize.set").metadata.controlId, "puppet-size");
  assert.equal(commands.get("puppetSize.clear").metadata.action, "clear");
  assert.equal(game.removeCalls().length, 0, "startup never deletes worn appearance");
  assert.equal(game.writeCalls().length, 0);
  assert.equal(game.syncCalls(), 0);
  const initial = env.presence().puppetSize;
  assert.equal(initial.adjustmentCm, -40);
  assert.equal(initial.lockEnabled, false);
  assert.equal(initial.applied, true);
  assert.equal(initial.appliedRatio, 0.87);

  game.resetCounts();
  const selected = commands.get("puppetSize.set").handler({ adjustmentCm: -150, lockEnabled: false });
  assert.equal(selected.adjustmentCm, -150);
  assert.equal(selected.lockEnabled, false, "slider selection never enables Lock");
  assert.equal(selected.applied, true);
  assert.equal(selected.appliedRatio, 0.65, "native 0.95 minus 0.30");
  assert.equal(selected.appliedHeightCm, 112.9);
  assert.equal(selected.effectiveHeightCm, 112.9);
  assert.equal(game.writeCalls().length, 1);
  assert.equal(game.writeCalls()[0].assetName, assetNameForCm(-150));

  const locked = commands.get("puppetSize.set").handler({ adjustmentCm: -150, lockEnabled: true });
  assert.equal(locked.lockEnabled, true);
  assert.equal(game.writeCalls().length, 1, "lock toggle on same asset does not rewrite");
  const unlocked = commands.get("puppetSize.set").handler({ adjustmentCm: -150, lockEnabled: false });
  assert.equal(unlocked.lockEnabled, false);
  assert.equal(game.findItem(game.player, GROUP).Asset.Name, assetNameForCm(-150),
    "unlock stops enforcement without removing appearance");

  game.resetCounts();
  const reset = commands.get("puppetSize.clear").handler();
  assert.deepEqual(plain({ adjustmentCm: reset.adjustmentCm, lockEnabled: reset.lockEnabled }),
    { adjustmentCm: 0, lockEnabled: false });
  assert.equal(reset.applied, false);
  assert.equal(reset.localItem, null);
  assert.equal(game.removeCalls().length, 1);
  assert.equal(game.findItem(game.player, GROUP), null);

  // Wardrobe change updates executor state, presence and announcements.
  game.resetCounts();
  game.wardrobeSelect(assetNameForCm(40));
  const presence = env.presence().puppetSize;
  assert.equal(presence.adjustmentCm, 40);
  assert.equal(presence.lockEnabled, false);
  assert.equal(presence.applied, true);
  assert.equal(env.announcements.some(item => item.peerId === "1"), true);
  assert.equal(game.itemUpdateCalls().filter(call => call.group === GROUP).length, 1);

  const got = commands.get("puppetSize.get").handler();
  assert.equal(got.adjustmentCm, 40);
  assert.equal(got.applied, true);
  cleanup();
  assert.equal(commands.size, 0);
  assert.equal(env.presence(), null);
  assert.equal(game.findItem(game.player, GROUP).Asset.Name, assetNameForCm(40),
    "cleanup does not delete appearance");
});

test("executor fails closed, reports unavailable assets and rolls back failed applies once", () => {
  const missing = createExecutorEnv({
    beforeBC(window) { window.PuppetClientModSDK = null; }
  });
  assert.throws(() => missing.register(), /Mod SDK is unavailable/);
  assert.equal(missing.commands.size, 0);

  const env = createExecutorEnv();
  const { game, commands } = env;
  env.register();
  const baseline = commands.get("puppetSize.get").handler();
  assert.equal(baseline.adjustmentCm, 0);
  assert.equal(baseline.applied, false);

  commands.get("puppetSize.set").handler({ adjustmentCm: 20, lockEnabled: false });
  const previousWrites = game.writeCalls().length;
  const previousRefreshes = game.refreshCalls().length;
  game.setSyncError(new Error("sync failed"));
  assert.throws(() => commands.get("puppetSize.set").handler({ adjustmentCm: 30, lockEnabled: false }),
    /previous appearance was restored/);
  game.setSyncError(null);
  const after = commands.get("puppetSize.get").handler();
  assert.equal(after.adjustmentCm, 20);
  assert.equal(after.applied, true);
  assert.equal(game.findItem(game.player, GROUP).Asset.Name, assetNameForCm(20));
  assert.equal(game.writeCalls().length, previousWrites + 2,
    "one attempted write plus one rollback write, no second rollback pass");
  assert.equal(game.refreshCalls().length, previousRefreshes + 2);
  assert.equal(after.lastApplicationError, null, "successful get clears stale error");
});

test("Core persistence, Reset clear action and Control-State activeStatus semantics", async () => {
  const env = createCoreEnv();
  assert.equal(env.installed.every(item => item.installed === true), true,
    "core feature installation should succeed: " + JSON.stringify(env.installed));
  try {
    const set = await env.send({
      command: "puppetSize.set", controlId: "puppet-size",
      payload: { adjustmentCm: -40, lockEnabled: false }
    });
    assert.equal(set.status, "ok");
    assert.equal(set.result.applied, true);
    assert.equal(env.game.findItem(env.player, GROUP).Asset.Name, assetNameForCm(-40));
    const record = env.store.getImposedControl("1", "puppet-size");
    assert.equal(record.enabled, true, "applied unlocked selection is persisted as active");
    assert.deepEqual(plain(record.payload), { adjustmentCm: -40, lockEnabled: false });

    const lock = await env.send({
      command: "puppetSize.set", controlId: "puppet-size",
      payload: { adjustmentCm: -40, lockEnabled: true }
    });
    assert.equal(lock.status, "ok");
    assert.equal(env.store.getImposedControl("1", "puppet-size").enabled, true);
    assert.equal(env.store.getImposedControl("1", "puppet-size").payload.lockEnabled, true);

    const get = await env.send({
      command: "puppetSize.get", controlId: "puppet-size", payload: {}
    });
    assert.equal(get.status, "ok");
    assert.equal(get.result.adjustmentCm, -40);
    assert.equal(get.result.lockEnabled, true);
    assert.equal(get.result.applied, true);
    assert.equal(get.result.effectiveHeightCm, 151.1, "165 * 0.87 / 0.95");

    const reset = await env.send({
      command: "puppetSize.clear", controlId: "puppet-size", payload: {}
    });
    assert.equal(reset.status, "ok");
    assert.equal(reset.result.adjustmentCm, 0);
    assert.equal(reset.result.lockEnabled, false);
    assert.equal(reset.result.applied, false);
    assert.equal(env.game.findItem(env.player, GROUP), null);
    const cleared = env.store.getImposedControl("1", "puppet-size");
    assert.equal(cleared.enabled, false);
    assert.equal(cleared.status, "disabled");

    const Controls = env.window.PuppetClientControls;
    assert.equal(Controls.effectiveEnabled("puppet-size", { adjustmentCm: -40, lockEnabled: false }, "set"), true);
    assert.equal(Controls.effectiveEnabled("puppet-size", { adjustmentCm: 0, lockEnabled: true }, "set"), true);
    assert.equal(Controls.effectiveEnabled("puppet-size", { adjustmentCm: 0, lockEnabled: false }, "set"), false);
    assert.equal(Controls.effectiveEnabled("puppet-size", { adjustmentCm: -40 }, "clear"), false);

    // Restore replays active records without duplicating items.
    const saved = env.extensionSettings();
    env.stop();
    const reloaded = createCoreEnv({ initialExtensionSettings: saved });
    try {
      await reloaded.puppet.restorePersistedCommands();
      const restored = reloaded.store.getImposedControl("1", "puppet-size");
      assert.equal(restored.enabled, false, "Reset disabled record is not re-applied");
      assert.equal(reloaded.game.findItem(reloaded.player, GROUP), null);
    } finally { reloaded.stop(); }

    // Locked record restores on a fresh account (`initialExtensionSettings`).
    const lockedEnv = createCoreEnv();
    try {
      await lockedEnv.send({
        command: "puppetSize.set", controlId: "puppet-size",
        payload: { adjustmentCm: 30, lockEnabled: true }
      });
      const lockedSaved = lockedEnv.extensionSettings();
      lockedEnv.stop();
      const restoredEnv = createCoreEnv({ initialExtensionSettings: lockedSaved });
      try {
        const restoredList = await restoredEnv.puppet.restorePersistedCommands();
        assert.ok(restoredList.includes("puppet-size"));
        assert.equal(restoredEnv.game.findItem(restoredEnv.player, GROUP).Asset.Name, assetNameForCm(30));
        assert.equal(restoredEnv.game.player.HeightRatio, round6(0.95 + 30 * 0.002));
        assert.equal(restoredEnv.store.getImposedControl("1", "puppet-size").status, "active");
        assert.equal(restoredEnv.game.player.Appearance.filter(item =>
          item.Asset.Group.Name === GROUP).length, 1, "restore never duplicates the PC item");
      } finally { restoredEnv.stop(); }
    } finally { lockedEnv.stop(); }
  } finally {
    env.stop();
  }
});

test("runtime files stay event-driven and lightweight (no polling, timers or observers)", () => {
  const combined = [FILES.shared, FILES.bc, FILES.executor, FILES.control]
    .map(requireSource).join("\n");
  assert.equal(/\bsetInterval\s*\(/.test(combined), false);
  assert.equal(/\brequestAnimationFrame\s*\(/.test(combined), false);
  assert.equal(/\bMutationObserver\b|\bResizeObserver\b/.test(combined), false);
  assert.equal(/\bfetch\s*\(|\bXMLHttpRequest\b|\bsendBeep\b/.test(combined), false);
  assert.equal(/while\s*\(\s*true\s*\)/.test(combined), false);
  const bcSource = requireSource(FILES.bc);
  assert.match(bcSource, /AssetLoadAll/);
  assert.match(bcSource, /AssetBuildDescription/);
  assert.match(bcSource, /CharacterAppearanceSetHeightModifiers/);
  assert.match(bcSource, /CharacterRefresh/);
  assert.doesNotMatch(bcSource, /setTimeout|setInterval/);
  const executorSource = requireSource(FILES.executor);
  assert.doesNotMatch(executorSource, /setTimeout|setInterval/);
});
