"use strict";

// Compatibility boundary checks for Echo Puppet Size Compat:
// - Guard helpers (SDK/mod inspection, Puppet Client globals and live hook
//   detection with conservative fallback, Echo detection, idempotent
//   registration that refuses to compete with Puppet Client);
// - Receiver matrix #1 (Echo-only receiver, no Puppet Client installed);
// - Receiver matrix #2 (Echo + Puppet Client installed at startup: extension
//   stays inactive, zero hooks, single modifier in modern and legacy paths);
// - Late Puppet Client (extension hooks become pass-through, no double
//   application at priorities 500/1000/2000 in modern and legacy paths, and
//   extension resumes after Puppet Client's height hook is removed);
// - Duplicate main.js load is a no-op.
// All checks run in the Node VM harness against mocked Bondage Club / Echo /
// Mod SDK; live two-account multiplayer is NOT verified here.
const test = require("node:test");
const assert = require("node:assert/strict");
const {
  ALL_CM, FAMILY, GROUP, COMPAT_FILES, round6, assetNameForCm, createCompatEnv
} = require("./EchoPuppetSizeCompatHarness.js");

const PC_GLOBALS = Object.freeze([
  "PuppetClientModSDK", "PuppetClientPuppetSizeShared", "PuppetClientPuppetSizeWardrobe",
  "PuppetClientPuppetSizeBC", "PuppetClientPuppetSize", "PuppetClientPuppetFeatures"
]);
const LATE_PRIORITIES = Object.freeze([500, 1000, 2000]);
const ECHO_ORIGINAL_CM = Object.freeze([-40, -30, -20, -10, 10, 20, 30, 40]);

function plain(value) {
  return JSON.parse(JSON.stringify(value));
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

function hookSnapshot(env) {
  const names = new Set([
    "AssetLoadAll", "AssetBuildDescription", "DrawAssetPreview", "AppearanceLoad",
    "DialogInventoryBuild", "CharacterAppearanceSetHeightModifiers",
    "CharacterAppearanceGetCurrentValue", "CharacterLoadCanvas",
    ...env.game.hooks.keys()
  ]);
  return Object.fromEntries(Array.from(names).map(name => [name, env.game.hookCount(name)]));
}

test("Guard: SDK/mod inspection, Puppet Client globals, dynamic hook activity, Echo detection", () => {
  const env = createCompatEnv();
  const G = env.guard;
  assert.ok(G, "EchoPuppetSizeCompatGuard must be exported");
  assert.equal(G.MOD_IDENTITY.name, "EchoPuppetSizeCompat");
  assert.equal(G.MOD_IDENTITY.fullName, "Echo Puppet Size Compatibility");
  assert.equal(G.MOD_IDENTITY.version, "1.0.0");
  assert.equal(G.MOD_IDENTITY.repository, "https://github.com/AliciaxxBC/Puppet-Client-DEV");
  assert.equal(G.PUPPET_CLIENT_MOD_NAME, "PuppetClient");
  assert.equal(G.ECHO_MOD_NAME, "服装拓展");
  assert.equal(Object.isFrozen(G.MOD_IDENTITY), true);
  assert.equal(G.sdk(), env.sdk);
  assert.deepEqual(Array.from(G.mods(env.sdk), mod => mod.name).includes("服装拓展"), true);
  assert.deepEqual(Array.from(G.mods(env.sdk), mod => mod.name).includes("EchoPuppetSizeCompat"), true);
  assert.equal(G.isEchoModRegistered(env.sdk), true);
  assert.equal(G.hasEchoGroup(), true);
  assert.equal(G.isPuppetClientLoaded(env.sdk), false);
  assert.equal(G.isPuppetClientRuntimePresent(), false);
  assert.equal(G.isPuppetClientHookActive(env.sdk, "CharacterAppearanceSetHeightModifiers"), false);
  assert.equal(G.isPuppetClientHookActive(env.sdk, "CharacterAppearanceGetCurrentValue"), false);

  // SDK detection is defensive about missing/incomplete SDK objects.
  const noSdk = createCompatEnv({ noSdk: true });
  const NG = noSdk.guard;
  assert.equal(NG.sdk(), null);
  assert.equal(NG.mods(null).length, 0);
  assert.equal(NG.isPuppetClientLoaded(null), false);
  noSdk.window.bcModSdk = {};
  assert.equal(NG.sdk(), null);
  noSdk.window.bcModSdk = { registerMod() {} };
  assert.equal(NG.sdk(), null, "SDK needs getModsInfo");
  noSdk.window.bcModSdk = { getModsInfo() { return []; } };
  assert.equal(NG.sdk(), null, "SDK needs registerMod");
  noSdk.window.bcModSdk = noSdk.sdk;
  assert.equal(NG.sdk(), noSdk.sdk);
  assert.equal(NG.isPuppetClientLoaded({ getModsInfo: () => [{ name: "PuppetClient" }] }), true);
  assert.equal(NG.isPuppetClientLoaded({ getModsInfo: () => { throw new Error("no mods"); } }), false);
  assert.deepEqual(Array.from(NG.mods({ getModsInfo: () => [null, 1, "x", { name: "A" }] }),
    mod => mod.name), ["A"]);
  noSdk.destroy();

  // Every known Puppet Client runtime global is detected, and removed again.
  for (const key of PC_GLOBALS) {
    env.window[key] = key === "PuppetClientPuppetFeatures" ? function features() {} : {};
    assert.equal(G.isPuppetClientLoaded(env.sdk), true, key + " implies Puppet Client loaded");
    assert.equal(G.isPuppetClientRuntimePresent(), true, key + " is a runtime marker");
    env.window[key] = undefined;
    assert.equal(G.isPuppetClientLoaded(env.sdk), false, key + " reset");
    assert.equal(G.isPuppetClientRuntimePresent(), false, key + " reset runtime");
  }
  env.destroy();

  // Live hook activity follows getPatchingInfo().get(fn).hookedByMods and hook removal.
  const pcEnv = createCompatEnv({ puppetClientInstalled: true });
  const PG = pcEnv.guard;
  assert.equal(PG.isPuppetClientLoaded(pcEnv.sdk), true);
  assert.equal(PG.isPuppetClientRuntimePresent(), true);
  assert.equal(PG.isPuppetClientHookActive(pcEnv.sdk, "CharacterAppearanceSetHeightModifiers"), true);
  assert.equal(PG.isPuppetClientHookActive(pcEnv.sdk, "CharacterAppearanceGetCurrentValue"), true);
  assert.equal(PG.isPuppetClientHookActive(pcEnv.sdk, "NoSuchFunction"), false,
    "no SDK entry means no active Puppet Client hook");
  const pcHooks = pcEnv.installPuppetClient({});
  assert.ok(pcHooks);
  pcHooks.removeHeight();
  assert.equal(PG.isPuppetClientHookActive(pcEnv.sdk, "CharacterAppearanceSetHeightModifiers"), false,
    "removing Puppet Client's height hook clears activity");
  assert.equal(PG.isPuppetClientHookActive(pcEnv.sdk, "CharacterAppearanceGetCurrentValue"), true,
    "Puppet Client's lookup hook is still active");
  pcHooks.removeLookup();
  assert.equal(PG.isPuppetClientHookActive(pcEnv.sdk, "CharacterAppearanceGetCurrentValue"), false);
  pcEnv.destroy();

  // Conservative fallback when patch inspection is unavailable/malformed: equals isPuppetClientLoaded.
  const fallbackEnv = createCompatEnv({ puppetClientInstalled: true });
  const FG = fallbackEnv.guard;
  const originalPatchInfo = fallbackEnv.sdk.getPatchingInfo;
  fallbackEnv.sdk.getPatchingInfo = () => { throw new Error("patching info unavailable"); };
  assert.equal(FG.isPuppetClientHookActive(fallbackEnv.sdk, "CharacterAppearanceSetHeightModifiers"),
    FG.isPuppetClientLoaded(fallbackEnv.sdk));
  assert.equal(FG.isPuppetClientHookActive(fallbackEnv.sdk, "CharacterAppearanceSetHeightModifiers"), true);
  fallbackEnv.sdk.getPatchingInfo = () => null;
  assert.equal(FG.isPuppetClientHookActive(fallbackEnv.sdk, "CharacterAppearanceSetHeightModifiers"), true);
  fallbackEnv.sdk.getPatchingInfo = undefined;
  assert.equal(FG.isPuppetClientHookActive(fallbackEnv.sdk, "CharacterAppearanceSetHeightModifiers"), true);
  fallbackEnv.sdk.getPatchingInfo = () => new Map([
    ["CharacterAppearanceSetHeightModifiers", { name: "CharacterAppearanceSetHeightModifiers" }]
  ]);
  assert.equal(FG.isPuppetClientHookActive(fallbackEnv.sdk, "CharacterAppearanceSetHeightModifiers"), true,
    "entry without hookedByMods/hooks falls back conservatively");
  fallbackEnv.sdk.getPatchingInfo = () => new Map([
    ["CharacterAppearanceSetHeightModifiers", { hookedByMods: ["SomeOtherMod"] }]
  ]);
  assert.equal(FG.isPuppetClientHookActive(fallbackEnv.sdk, "CharacterAppearanceSetHeightModifiers"), false,
    "another mod's hook is not Puppet Client");
  fallbackEnv.sdk.getPatchingInfo = () => new Map([
    ["CharacterAppearanceSetHeightModifiers", { hooks: [{ mod: "PuppetClient" }] }]
  ]);
  assert.equal(FG.isPuppetClientHookActive(fallbackEnv.sdk, "CharacterAppearanceSetHeightModifiers"), true,
    "legacy hooks[] shape is supported");
  fallbackEnv.sdk.getPatchingInfo = originalPatchInfo;
  fallbackEnv.destroy();

  // Without any Puppet Client runtime marker the cheap fast path returns false,
  // even if SDK patch inspection would throw.
  const fastEnv = createCompatEnv();
  const fastPatch = fastEnv.sdk.getPatchingInfo;
  fastEnv.sdk.getPatchingInfo = () => { throw new Error("must not be called"); };
  assert.equal(fastEnv.guard.isPuppetClientHookActive(fastEnv.sdk, "CharacterAppearanceSetHeightModifiers"), false);
  fastEnv.sdk.getPatchingInfo = fastPatch;
  fastEnv.destroy();

  // Echo detection is dynamic and does not require Echo to be installed.
  const lateEnv = createCompatEnv({ echoMod: false, echoFirst: false, loadExtension: false, echoLookupHook: false });
  lateEnv.runSource(COMPAT_FILES.shared);
  lateEnv.runSource(COMPAT_FILES.compat);
  const LG = lateEnv.window.EchoPuppetSizeCompatGuard;
  assert.ok(LG);
  assert.equal(LG.isEchoModRegistered(lateEnv.sdk), false);
  assert.equal(LG.hasEchoGroup(), false);
  lateEnv.game.registerEchoGroup();
  assert.equal(LG.hasEchoGroup(), true, "hasEchoGroup reads live AssetGroup dynamically");
  lateEnv.installEchoMod();
  assert.equal(LG.isEchoModRegistered(lateEnv.sdk), true);
  lateEnv.destroy();
});

test("registerMod: idempotent registration, refusal with Puppet Client, duplicate-name and API validation", () => {
  const env = createCompatEnv({ loadExtension: false });
  env.runSource(COMPAT_FILES.shared);
  env.runSource(COMPAT_FILES.compat);
  const G = env.window.EchoPuppetSizeCompatGuard;
  const sdk = G.sdk();
  assert.ok(sdk);
  assert.equal(G.isEchoModRegistered(sdk), true, "Echo mod is present in this fixture");
  const api1 = G.registerMod(sdk);
  assert.ok(api1);
  assert.equal(typeof api1.hookFunction, "function");
  assert.equal(G.registerMod(sdk), api1, "repeat registerMod returns the stored API");
  assert.equal(sdk.getModsInfo().filter(mod => mod.name === "EchoPuppetSizeCompat").length, 1);
  assert.equal(env.window.EchoPuppetSizeCompatMod.api, api1);
  assert.equal(env.window.EchoPuppetSizeCompatMod.identity, G.MOD_IDENTITY);
  env.destroy();

  // Refuses to register when Puppet Client is loaded.
  const pcEnv = createCompatEnv({ puppetClientInstalled: true, loadExtension: false });
  pcEnv.runSource(COMPAT_FILES.shared);
  pcEnv.runSource(COMPAT_FILES.compat);
  const PG = pcEnv.window.EchoPuppetSizeCompatGuard;
  assert.equal(PG.registerMod(PG.sdk()), null);
  assert.equal(pcEnv.sdk._mods.has("EchoPuppetSizeCompat"), false);
  assert.equal(pcEnv.window.EchoPuppetSizeCompatMod, undefined);
  pcEnv.destroy();

  // Refuses duplicate name when no stored registration marker exists.
  const dupEnv = createCompatEnv({ loadExtension: false });
  dupEnv.runSource(COMPAT_FILES.shared);
  dupEnv.runSource(COMPAT_FILES.compat);
  const DG = dupEnv.window.EchoPuppetSizeCompatGuard;
  dupEnv.sdk.registerMod({ name: "EchoPuppetSizeCompat", fullName: "Manual", version: "1.0.0" });
  assert.equal(DG.registerMod(dupEnv.sdk), null, "duplicate name refused");
  assert.equal(dupEnv.sdk.getModsInfo().filter(mod => mod.name === "EchoPuppetSizeCompat").length, 1);
  dupEnv.destroy();

  // Invalid APIs and invalid arguments fail closed.
  const stubSdk = { getModsInfo: () => [], registerMod: () => ({}) };
  const holder = createCompatEnv({ loadExtension: false });
  holder.runSource(COMPAT_FILES.shared);
  holder.runSource(COMPAT_FILES.compat);
  const HG = holder.window.EchoPuppetSizeCompatGuard;
  assert.equal(HG.registerMod(null), null);
  assert.equal(HG.registerMod({}), null);
  assert.equal(HG.registerMod(stubSdk), null, "API without hookFunction is refused");
  assert.ok(holder.logs().some(entry => entry.level === "error"), "registration failure is logged");
  assert.equal(holder.sdk._mods.has("EchoPuppetSizeCompat"), false);
  const throwingSdk = {
    getModsInfo: () => [],
    registerMod: () => { throw new Error("simulated registration failure"); }
  };
  assert.equal(HG.registerMod(throwingSdk), null, "SDK throw is contained");
  holder.destroy();
});

test("receiver matrix #1: Echo-only receiver renders every sender state without Puppet Client installed", () => {
  const env = createCompatEnv();
  const { game } = env;
  const echo = game.echoInfo();
  for (const key of PC_GLOBALS) {
    assert.equal(env.window[key], undefined, key + " must not exist for Echo-only receive");
  }
  assert.equal(env.guard.isPuppetClientLoaded(env.sdk), false);
  assert.equal(env.ext.getStatus().status, "active");
  assert.equal(env.sdk.getModsInfo().some(mod => mod.name === "PuppetClient"), false);

  const originalAsset = cm => echo.heightAssets.find(asset => asset.Name === assetNameForCm(cm));
  const sharedAsset = cm => game.AssetGet(FAMILY, GROUP, assetNameForCm(cm));

  // (3) Original Echo assets: identity preserved and rendered once on remote + local.
  ECHO_ORIGINAL_CM.forEach(cm => {
    const name = assetNameForCm(cm);
    game.attachItem(game.other, GROUP, name);
    assert.equal(game.findItem(game.other, GROUP).Asset, originalAsset(cm), name + " Echo identity");
    game.render(game.other);
    assert.equal(game.other.HeightRatio, env.expectedRatio(0.98, cm), "original " + cm + " cm remote");
  });
  for (const cm of [-40, 40]) {
    game.attachItem(game.player, GROUP, assetNameForCm(cm));
    assert.equal(game.findItem(game.player, GROUP).Asset, originalAsset(cm));
    game.render(game.player);
    assert.equal(game.player.HeightRatio, env.expectedRatio(0.95, cm), "original " + cm + " cm local");
  }

  // (4) Extended negative sizes: registered by the extension, rendered once.
  for (const cm of [-150, -100, -80, -50]) {
    const name = assetNameForCm(cm);
    const asset = sharedAsset(cm);
    assert.ok(asset, name + " registered");
    assert.equal(echo.heightAssets.includes(asset), false);
    assert.ok(game.liveAssets.includes(asset));
    game.attachItem(game.other, GROUP, name);
    assert.equal(game.findItem(game.other, GROUP).Asset, asset);
    game.render(game.other);
    assert.equal(game.other.HeightRatio, env.expectedRatio(0.98, cm), "extended " + cm + " cm remote");
    game.attachItem(game.player, GROUP, name);
    game.render(game.player);
    assert.equal(game.player.HeightRatio, env.expectedRatio(0.95, cm), "extended " + cm + " cm local");
  }

  // (5) Extended positive sizes.
  for (const cm of [50, 60, 70, 80]) {
    const name = assetNameForCm(cm);
    const asset = sharedAsset(cm);
    assert.ok(asset, name + " registered");
    assert.equal(echo.heightAssets.includes(asset), false);
    game.attachItem(game.other, GROUP, name);
    game.render(game.other);
    assert.equal(game.other.HeightRatio, env.expectedRatio(0.98, cm), "extended +" + cm + " cm remote");
    game.attachItem(game.player, GROUP, name);
    game.render(game.player);
    assert.equal(game.player.HeightRatio, env.expectedRatio(0.95, cm), "extended +" + cm + " cm local");
  }

  // (6) Remove the height item: native height restored on both characters.
  game.attachItem(game.other, GROUP, assetNameForCm(-150));
  game.render(game.other);
  assert.equal(game.other.HeightRatio, 0.68);
  game.removeItem(game.other, GROUP);
  game.render(game.other);
  assert.equal(game.other.HeightRatio, 0.98, "remote removal restores native 0.98");
  assert.equal(game.findItem(game.other, GROUP), null);
  game.attachItem(game.player, GROUP, assetNameForCm(80));
  game.render(game.player);
  assert.equal(game.player.HeightRatio, 1.11);
  game.removeItem(game.player, GROUP);
  game.render(game.player);
  assert.equal(game.player.HeightRatio, 0.95, "local removal restores native 0.95");

  // (7) Change repeatedly: exact ratio each time, no accumulation, no network/writes.
  game.resetCounts();
  const sequence = [-150, 80, -40, 0, 50, -100, 40, -70, 20, 0];
  for (let round = 0; round < 3; round += 1) {
    for (const cm of sequence) {
      const name = assetNameForCm(cm);
      game.attachItem(game.other, GROUP, name);
      game.render(game.other);
      assert.equal(game.other.HeightRatio, env.expectedRatio(0.98, cm), "remote change " + cm + " cm");
      game.attachItem(game.player, GROUP, name);
      game.render(game.player);
      assert.equal(game.player.HeightRatio, env.expectedRatio(0.95, cm), "local change " + cm + " cm");
    }
  }
  game.attachItem(game.other, GROUP, assetNameForCm(-150));
  game.render(game.other);
  for (let i = 0; i < 20; i += 1) {
    game.render(game.other);
    assert.equal(game.other.HeightRatio, 0.68, "repeated update is constant");
  }
  assert.equal(game.writeCalls().length, 0);
  assert.equal(game.refreshCalls().length, 0);
  assert.equal(game.syncCalls(), 0);
  assert.equal(game.itemUpdateCalls().length, 0);
  assert.equal(game.removeCalls().length, 0);

  // The extension never created or needed any Puppet Client global/mod.
  for (const key of PC_GLOBALS) {
    assert.equal(env.window[key], undefined, key + " still absent after renders");
  }
  assert.equal(env.sdk.getModsInfo().some(mod => mod.name === "PuppetClient"), false);
  assert.equal(env.logs().some(entry => entry.level === "warn" || entry.level === "error"), false);
  env.destroy();
});

test("receiver matrix #2: Echo + Puppet Client installed at startup stays inactive with zero extension hooks", () => {
  const scenarios = [
    { name: "modern R135", options: { puppetClientInstalled: true }, legacy: false },
    {
      name: "legacy lookup",
      options: { puppetClientInstalled: true, legacyLookup: true, puppetClientHeight: { priority: 1000 } },
      legacy: true
    }
  ];
  for (const scenario of scenarios) {
    const env = createCompatEnv(scenario.options);
    const { game } = env;
    const status = env.ext.getStatus();
    assert.equal(status.status, "inactive", scenario.name + ": extension inactive");
    assert.equal(status.reason.includes("Puppet Client"), true,
      scenario.name + ": reason names Puppet Client");
    assert.equal(status.attempts, 0);
    assert.equal(status.timerPending, false);
    assert.equal(status.assetsInstalled, false);
    assert.equal(status.heightInstalled, false);
    assert.deepEqual(env.pendingTimers(), [], scenario.name + ": no pending timers");
    assert.equal(env.logs().some(entry => entry.level === "warn" || entry.level === "error"), false,
      scenario.name + ": no warn/error logs");
    assert.equal(env.logs().some(entry =>
      entry.level === "info" && entry.args.join(" ").includes("Puppet Client")), true,
    scenario.name + ": inactive status is logged");

    const modNames = Array.from(env.sdk.getModsInfo(), mod => mod.name);
    assert.equal(modNames.includes("EchoPuppetSizeCompat"), false, scenario.name + ": no competing mod registration");
    assert.equal(modNames.includes("PuppetClient"), true);
    assert.equal(modNames.includes("服装拓展"), true);
    assert.equal(extensionHookCount(env), 0, scenario.name + ": zero extension hooks");
    ["AssetLoadAll", "AssetBuildDescription", "DrawAssetPreview", "AppearanceLoad", "DialogInventoryBuild"]
      .forEach(name => assert.equal(game.hookCount(name), 0, scenario.name + ": no " + name + " hook"));
    assert.equal(game.hookCount("CharacterLoadCanvas"), 0);
    assert.equal(game.hookCount("CharacterAppearanceGetCurrentValue"), 2,
      scenario.name + ": Echo lookup + Puppet Client lookup only");
    assert.equal(game.hookCount("CharacterAppearanceSetHeightModifiers"), 1,
      scenario.name + ": Puppet Client height hook only");
    assert.equal(game.hookCount(), 3);

    // Extension did not register assets; Echo's baseline group has only 8 heights + 2 tools.
    const group = game.AssetGroupGet(FAMILY, GROUP);
    assert.equal(group.Asset.length, 10, scenario.name + ": Echo baseline assets only");
    assert.equal(game.addGroupCalls(), 1);
    assert.equal(game.addAssetCalls().length, 10);
    assert.equal(game.AssetGet(FAMILY, GROUP, assetNameForCm(-150)), null,
      scenario.name + ": extension did not add extended assets while inactive");
    assert.ok(game.AssetGet(FAMILY, GROUP, assetNameForCm(-40)));

    // Single effective modifier from Puppet Client for all 24 values (modern vs legacy clamp).
    ALL_CM.forEach(cm => {
      game.attachItem(game.other, GROUP, assetNameForCm(cm));
      game.render(game.other);
      const expected = scenario.legacy
        ? round6(Math.max(0, Math.min(1, 0.98 + cm * 0.002)))
        : env.expectedRatio(0.98, cm);
      assert.equal(game.other.HeightRatio, expected, scenario.name + ": remote " + cm + " cm");
    });
    for (const cm of [-150, 0, 80]) {
      game.attachItem(game.player, GROUP, assetNameForCm(cm));
      game.render(game.player);
      const expected = scenario.legacy
        ? round6(Math.max(0, Math.min(1, 0.95 + cm * 0.002)))
        : env.expectedRatio(0.95, cm);
      assert.equal(game.player.HeightRatio, expected, scenario.name + ": local " + cm + " cm");
    }

    // Direct lookup also shows one modifier (originals are not double-summed).
    for (const [cm, expectedLookup] of [[-150, 0.68], [-40, 0.9], [40, 1.06], [80, 1.14]]) {
      game.attachItem(game.other, GROUP, assetNameForCm(cm));
      assert.equal(round6(game.getCurrentValue(game.other, "Height", "Zoom")), expectedLookup,
        scenario.name + ": lookup " + cm + " cm");
    }
    env.destroy();
  }
});

test("late Puppet Client (modern): priorities 500/1000/2000 keep exactly one modifier and removal resumes extension", () => {
  for (const priority of LATE_PRIORITIES) {
    const env = createCompatEnv();
    const { game } = env;
    assert.equal(env.ext.getStatus().status, "active");
    assert.equal(extensionHookCount(env), 7);
    game.attachItem(game.other, GROUP, assetNameForCm(-150));
    game.attachItem(game.player, GROUP, assetNameForCm(80));
    game.render(game.other);
    game.render(game.player);
    assert.equal(game.other.HeightRatio, 0.68, "before PC: remote -150 once");
    assert.equal(game.player.HeightRatio, 1.11, "before PC: local +80 once");

    const pcHooks = env.installPuppetClient({ priority });
    assert.ok(pcHooks);
    assert.equal(env.guard.isPuppetClientRuntimePresent(), true);
    assert.equal(env.guard.isPuppetClientHookActive(env.sdk, "CharacterAppearanceSetHeightModifiers"), true,
      "priority " + priority + ": Puppet Client height hook detected");
    assert.equal(env.ext.getStatus().status, "active", "extension stays loaded as pass-through");
    assert.equal(extensionHookCount(env), 7, "extension hooks remain installed but suppressed");
    assert.equal(game.hookCount("CharacterAppearanceGetCurrentValue"), 3, "Echo + extension + PC lookups");
    assert.equal(game.hookCount("CharacterAppearanceSetHeightModifiers"), 2, "extension + PC height hooks");
    assert.deepEqual(env.pendingTimers(), []);

    game.render(game.other);
    assert.equal(game.other.HeightRatio, 0.68, "priority " + priority + ": remote -150 single modifier (not 0.38)");
    game.render(game.player);
    assert.equal(game.player.HeightRatio, 1.11, "priority " + priority + ": local +80 single modifier (not 1.27)");
    game.attachItem(game.other, GROUP, assetNameForCm(80));
    game.render(game.other);
    assert.equal(game.other.HeightRatio, 1.14, "priority " + priority + ": remote +80 single modifier (not 1.30)");
    game.attachItem(game.other, GROUP, assetNameForCm(-100));
    game.render(game.other);
    assert.equal(game.other.HeightRatio, 0.78, "priority " + priority + ": remote -100 single modifier");
    for (let i = 0; i < 10; i += 1) {
      game.render(game.other);
      assert.equal(game.other.HeightRatio, 0.78, "priority " + priority + ": repeated render constant");
    }

    // Removing Puppet Client's height hook lets the extension apply the modifier again, once.
    pcHooks.removeHeight();
    assert.equal(env.guard.isPuppetClientHookActive(env.sdk, "CharacterAppearanceSetHeightModifiers"), false);
    assert.equal(game.hookCount("CharacterAppearanceSetHeightModifiers"), 1);
    game.render(game.other);
    assert.equal(game.other.HeightRatio, 0.78, "priority " + priority + ": extension resumes after PC hook removal");
    game.attachItem(game.other, GROUP, assetNameForCm(-150));
    game.render(game.other);
    assert.equal(game.other.HeightRatio, 0.68);
    env.destroy();
  }
});

test("late Puppet Client (legacy): priorities 500/1000/2000 apply exactly once and removal resumes extension", () => {
  for (const priority of LATE_PRIORITIES) {
    const env = createCompatEnv({ legacyLookup: true });
    const { game } = env;
    assert.equal(env.ext.getStatus().status, "active");
    assert.equal(game.hookCount("CharacterAppearanceGetCurrentValue"), 2);
    assert.equal(game.hookCount("CharacterAppearanceSetHeightModifiers"), 1);

    game.attachItem(game.other, GROUP, assetNameForCm(-150));
    assert.equal(round6(game.getCurrentValue(game.other, "Height", "Zoom")), 0.68);
    game.render(game.other);
    assert.equal(round6(game.other.HeightRatio), 0.68, "legacy before PC -150 once");
    game.attachItem(game.other, GROUP, assetNameForCm(-40));
    assert.equal(round6(game.getCurrentValue(game.other, "Height", "Zoom")), 0.9);
    game.render(game.other);
    assert.equal(round6(game.other.HeightRatio), 0.9, "legacy before PC -40 once (not 0.82)");

    const pcHooks = env.installPuppetClient({ priority });
    assert.ok(pcHooks);
    assert.equal(env.guard.isPuppetClientHookActive(env.sdk, "CharacterAppearanceSetHeightModifiers"), true);
    assert.equal(extensionHookCount(env), 7);
    assert.equal(game.hookCount("CharacterAppearanceGetCurrentValue"), 3);
    assert.equal(game.hookCount("CharacterAppearanceSetHeightModifiers"), 2);
    assert.deepEqual(env.pendingTimers(), []);

    // -150 is the discriminating case: single = 0.68, double = 0.38.
    game.attachItem(game.other, GROUP, assetNameForCm(-150));
    assert.equal(round6(game.getCurrentValue(game.other, "Height", "Zoom")), 0.68,
      "legacy priority " + priority + ": lookup -150 once");
    game.render(game.other);
    assert.equal(round6(game.other.HeightRatio), 0.68,
      "legacy priority " + priority + ": -150 applied once after PC install (not 0.38)");
    game.attachItem(game.other, GROUP, assetNameForCm(-40));
    assert.equal(round6(game.getCurrentValue(game.other, "Height", "Zoom")), 0.9);
    game.render(game.other);
    assert.equal(round6(game.other.HeightRatio), 0.9, "legacy priority " + priority + ": -40 once (not 0.82)");
    game.attachItem(game.other, GROUP, assetNameForCm(80));
    assert.equal(round6(game.getCurrentValue(game.other, "Height", "Zoom")), 1.14,
      "legacy priority " + priority + ": +80 lookup unclamped");
    game.render(game.other);
    assert.equal(round6(game.other.HeightRatio), 1, "legacy positive clamps at 1.0");
    game.attachItem(game.player, GROUP, assetNameForCm(-150));
    game.render(game.player);
    assert.equal(round6(game.player.HeightRatio), 0.65,
      "legacy priority " + priority + ": local -150 once (not 0.35)");
    game.attachItem(game.player, GROUP, assetNameForCm(80));
    game.render(game.player);
    assert.equal(round6(game.player.HeightRatio), 1, "legacy local +80 clamps at 1.0");

    // Remove Puppet Client's height hook: extension lookup + height apply again, once.
    pcHooks.removeHeight();
    assert.equal(env.guard.isPuppetClientHookActive(env.sdk, "CharacterAppearanceSetHeightModifiers"), false);
    game.attachItem(game.other, GROUP, assetNameForCm(-150));
    assert.equal(round6(game.getCurrentValue(game.other, "Height", "Zoom")), 0.68);
    game.render(game.other);
    assert.equal(round6(game.other.HeightRatio), 0.68,
      "legacy priority " + priority + ": extension resumes after PC height hook removal");
    env.destroy();
  }
});

test("duplicate main.js load is a no-op: same mod entry, hooks and zero timers", () => {
  const env = createCompatEnv();
  const { game, sdk } = env;
  assert.equal(env.ext.getStatus().status, "active");
  const modsBefore = JSON.stringify(sdk.getModsInfo());
  const hooksBefore = hookSnapshot(env);
  assert.equal(extensionHookCount(env), 7);
  assert.equal(game.hookCount(), 8);
  assert.deepEqual(env.pendingTimers(), []);

  env.runSource(COMPAT_FILES.main);
  env.runSource(COMPAT_FILES.main);

  assert.equal(JSON.stringify(sdk.getModsInfo()), modsBefore, "no duplicate mod registration");
  assert.equal(sdk.getModsInfo().filter(mod => mod.name === "EchoPuppetSizeCompat").length, 1);
  assert.deepEqual(hookSnapshot(env), hooksBefore, "no duplicate or removed hooks");
  assert.equal(extensionHookCount(env), 7);
  assert.equal(game.hookCount(), 8);
  assert.equal(env.ext.getStatus().status, "active");
  assert.equal(env.ext.getStatus().timerPending, false);
  assert.deepEqual(env.pendingTimers(), []);

  game.attachItem(game.other, GROUP, assetNameForCm(-150));
  game.render(game.other);
  assert.equal(game.other.HeightRatio, 0.68);
  env.destroy();
});

