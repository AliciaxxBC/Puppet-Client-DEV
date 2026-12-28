"use strict";

// Focused performance, lifecycle and build-isolation checks for Echo Puppet
// Size Compat:
// - static source guards: no polling/rAF/observers/listeners/network/eval,
//   only one bounded startup timer in main.js, exact hook ownership (5 wardrobe
//   hooks in assets.js + 2 height hooks in height.js, all priority 1000), no
//   PuppetClient dependency in receiver modules, O(1) shared lookups, and build
//   script isolation from Puppet Client's dist/ output;
// - runtime checks in the Node VM harness: minimal hook set, bounded 240 x
//   250 ms startup wait with single-timer invariant, Puppet Client startup
//   dormancy, late Puppet Client single application, zero SDK/asset-catalog
//   calls on render/preview hot paths, clean teardown and log hygiene.
// Mocked/VM measurements only; live Bondage Club performance is NOT tested.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const {
  ALL_CM, FAMILY, GROUP, COMPAT_FILES, COMPAT_LOAD_ORDER, BUILT_USERSCRIPT,
  assetNameForCm, createCompatEnv, requireCompatSource
} = require("./EchoPuppetSizeCompatHarness.js");

const ROOT = path.resolve(__dirname, "..");
const SOURCE_NAMES = Object.freeze(["shared", "compat", "assets", "height", "main"]);
const EXTENSION_HOOKS = Object.freeze([
  "AssetLoadAll", "AssetBuildDescription", "DrawAssetPreview", "AppearanceLoad",
  "DialogInventoryBuild", "CharacterAppearanceSetHeightModifiers",
  "CharacterAppearanceGetCurrentValue"
]);
const LATE_PRIORITIES = Object.freeze([500, 1000, 2000]);

function plain(value) {
  return JSON.parse(JSON.stringify(value));
}

function stripComments(source) {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/(^|[^:\\])\/\/[^\n]*/g, "$1");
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

function extensionHookNames(env) {
  const names = [];
  for (const [functionName, records] of env.sdk._hookRecords.entries()) {
    for (const record of records) {
      if (record && record.mod === "EchoPuppetSizeCompat") names.push(functionName);
    }
  }
  return names.sort();
}

function hookSnapshot(env) {
  const names = new Set([
    ...EXTENSION_HOOKS, "CharacterLoadCanvas", ...env.game.hooks.keys()
  ]);
  return Object.fromEntries(Array.from(names).sort().map(name => [name, env.game.hookCount(name)]));
}

function groupOf(env) {
  return env.game.AssetGroupGet(FAMILY, GROUP);
}

test("static: no polling, observers, rAF, listeners, network or eval in any Echo compat source", () => {
  const clean = {};
  for (const name of SOURCE_NAMES) {
    const raw = requireCompatSource(COMPAT_FILES[name]);
    assert.ok(raw && raw.length > 0, COMPAT_FILES[name] + " exists");
    clean[name] = stripComments(raw);
  }
  const forbidden = [
    /\bsetInterval\s*\(/,
    /\brequestAnimationFrame\s*\(/,
    /\bcancelAnimationFrame\s*\(/,
    /\brequestIdleCallback\s*\(/,
    /\bsetImmediate\s*\(/,
    /\bMutationObserver\b/,
    /\bResizeObserver\b/,
    /\bPerformanceObserver\b/,
    /\bWebSocket\b/,
    /\bfetch\s*\(/,
    /\bXMLHttpRequest\b/,
    /\beval\s*\(/,
    /\bnew\s+Function\s*\(/,
    /\brequire\s*\(/,
    /\b(?:window|document|ROOT)\.addEventListener\s*\(/,
    /\bprocess\.nextTick\s*\(/,
    /\bimport\s*\(/
  ];
  for (const name of SOURCE_NAMES) {
    for (const pattern of forbidden) {
      assert.equal(pattern.test(clean[name]), false, name + " must not use " + pattern);
    }
  }

  // Timers live only in main.js: exactly one setTimeout call site and one clearTimeout call site.
  for (const name of ["shared", "compat", "assets", "height"]) {
    assert.equal(/\bsetTimeout\s*\(/.test(clean[name]), false, name + " uses no setTimeout");
    assert.equal(/\bclearTimeout\s*\(/.test(clean[name]), false, name + " uses no clearTimeout");
    assert.equal(/\bsetInterval\s*\(/.test(clean[name]), false, name + " uses no setInterval");
  }
  const setTimeoutSites = clean.main.match(/\bsetTimeout\s*\(/g) || [];
  const clearTimeoutSites = clean.main.match(/\bclearTimeout\s*\(/g) || [];
  assert.equal(setTimeoutSites.length, 1, "main.js has one setTimeout call site");
  assert.equal(clearTimeoutSites.length, 1, "main.js has one clearTimeout call site");
  const retryMatch = /const RETRY_MS\s*=\s*(\d+)\s*;/.exec(clean.main);
  const attemptsMatch = /const MAX_ATTEMPTS\s*=\s*(\d+)\s*;/.exec(clean.main);
  assert.ok(retryMatch, "RETRY_MS constant present");
  assert.ok(attemptsMatch, "MAX_ATTEMPTS constant present");
  assert.equal(Number(retryMatch[1]), 250);
  assert.equal(Number(attemptsMatch[1]), 240);
  const totalWait = Number(retryMatch[1]) * Number(attemptsMatch[1]);
  assert.equal(totalWait, 60000);
  assert.ok(totalWait <= 60000 && totalWait >= 10000, "startup wait is bounded (60 s)");

  // The built userscript has the same forbidden-API guarantees (setTimeout is allowed in main).
  const builtClean = stripComments(requireCompatSource(BUILT_USERSCRIPT));
  for (const pattern of forbidden) {
    assert.equal(pattern.test(builtClean), false, "built userscript must not use " + pattern);
  }
});

test("static: exact hook ownership, O(1) shared lookups and no Puppet Client dependency in receiver modules", () => {
  const clean = {};
  for (const name of SOURCE_NAMES) {
    clean[name] = stripComments(requireCompatSource(COMPAT_FILES[name]));
  }

  // assets.js: exactly 5 priority-1000 wardrobe lifecycle hooks; no height hooks.
  const assetsAddHooks = Array.from(clean.assets.matchAll(/addHook\("([A-Za-z]+)"/g), match => match[1]);
  assert.deepEqual(assetsAddHooks, [
    "AssetLoadAll", "AssetBuildDescription", "DrawAssetPreview", "AppearanceLoad", "DialogInventoryBuild"
  ]);
  assert.equal((clean.assets.match(/api\.hookFunction\s*\(/g) || []).length, 1,
    "assets.js calls hookFunction only through its addHook helper");
  assert.match(clean.assets, /const HOOK_PRIORITY = 1000;/);
  assert.equal(/CharacterAppearanceSetHeightModifiers|CharacterAppearanceGetCurrentValue|CharacterLoadCanvas/
    .test(clean.assets), false, "assets.js installs no height or canvas hooks");
  assert.match(clean.assets, /const ENTRY_BY_NAME = new Map\(\);/);

  // height.js: only the two height hooks, both priority 1000.
  const heightCalls = Array.from(
    clean.height.matchAll(/api\.hookFunction\(\s*([A-Za-z_][A-Za-z0-9_]*)\s*,\s*([A-Za-z_][A-Za-z0-9_]*)\s*,/g),
    match => [match[1], match[2]]);
  assert.deepEqual(heightCalls, [["LOOKUP_HOOK", "LOOKUP_PRIORITY"], ["HEIGHT_HOOK", "HEIGHT_PRIORITY"]]);
  assert.match(clean.height, /const LOOKUP_HOOK = "CharacterAppearanceGetCurrentValue";/);
  assert.match(clean.height, /const HEIGHT_HOOK = "CharacterAppearanceSetHeightModifiers";/);
  assert.match(clean.height, /const LOOKUP_PRIORITY = 1000;/);
  assert.match(clean.height, /const HEIGHT_PRIORITY = 1000;/);
  for (const name of ["AssetLoadAll", "AppearanceLoad", "DialogInventoryBuild", "DrawAssetPreview", "CharacterLoadCanvas"]) {
    assert.equal(clean.height.includes(name), false, "height.js does not hook " + name);
  }

  // Receiver modules use the shared constant-time table; no local modifier math/name table,
  // no catalog scans per render, weak per-character markers only.
  assert.match(clean.height, /SHARED\.withZoomModifier\(/);
  assert.match(clean.height, /SHARED\.resolveHeightRatio\(/);
  assert.match(clean.height, /SHARED\.adjustmentForAssetName\(/);
  assert.equal(clean.height.includes("0.002"), false, "height.js contains no duplicated cm->ratio math");
  assert.equal(/身高减|身高加|身高0cm/.test(clean.height), false, "height.js contains no duplicated asset-name table");
  assert.equal(/ROOT\.AssetGet|ROOT\.AssetGroupGet|ROOT\.AssetGroup\b|ROOT\.Asset\b/.test(clean.height), false,
    "height.js does no Asset/AssetGroup catalog scans");
  assert.match(clean.height, /new WeakSet\(\)/);
  assert.match(clean.height, /new WeakMap\(\)/);

  // shared.js: Map-based constant-time lookups.
  assert.match(clean.shared, /const BY_NAME = new Map\(/);
  assert.match(clean.shared, /function zoomModifierForAssetName[\s\S]*?BY_NAME\.get\(name\)/);
  assert.match(clean.shared, /function withZoomModifier[\s\S]*?zoomModifierForAssetName\(/);
  assert.match(clean.shared, /function resolveHeightRatio[\s\S]*?withZoomModifier\(/);
  assert.equal(/\bPuppetClient[A-Za-z0-9_]*/.test(clean.shared), false);
  assert.equal(/\bPuppetClient[A-Za-z0-9_]*/.test(clean.assets), false,
    "assets.js has no Puppet Client runtime dependency");
  assert.equal(/\bPuppetClient[A-Za-z0-9_]*/.test(clean.height), false,
    "height.js has no Puppet Client runtime dependency");
  assert.equal(/\bROOT\.PuppetClient/.test(clean.main), false, "main.js detects Puppet Client only through Guard");
  assert.equal(/\bbcModSdk\b/.test(clean.shared + clean.assets + clean.height), false,
    "receiver modules do not touch the Mod SDK global directly");
});

test("static/build: build script is isolated from dist, package deps unchanged, built userscript header/parse/size valid", () => {
  const buildSource = stripComments(requireCompatSource("scripts/build-echo-compat.js"));
  assert.ok(buildSource.includes("const OUTPUT = \"Echo-Compat/Echo-Puppet-Size-Compat.user.js\";"));
  assert.ok(buildSource.includes("\"Echo-Compat/src/shared.js\""));
  assert.ok(buildSource.includes("\"Echo-Compat/src/compat.js\""));
  assert.ok(buildSource.includes("\"Echo-Compat/src/assets.js\""));
  assert.ok(buildSource.includes("\"Echo-Compat/src/height.js\""));
  assert.ok(buildSource.includes("\"Echo-Compat/src/main.js\""));
  assert.ok(buildSource.includes("optimise.js"));
  assert.equal(/\bdist\b/.test(buildSource), false, "build script never writes dist/");
  assert.equal(/\bmanifest\b/.test(buildSource), false, "build script never touches the manifest");

  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, "package.json"), "utf8"));
  assert.equal(pkg.version, "0.40.0");
  assert.equal(pkg.dependencies, undefined, "no runtime dependencies added");
  assert.deepEqual(Object.keys(pkg.devDependencies || {}), ["esbuild"],
    "no new dev dependencies added");

  const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, "dist", "manifest.json"), "utf8")); 
  assert.equal(manifest.manifestVersion, 2);
  assert.equal(manifest.version, "0.40.0", "Puppet Client app version unchanged");
  assert.equal(manifest.buildId, "d5c404c28b708378", "Puppet Client buildId unchanged");
  assert.ok(Array.isArray(manifest.bundles) && manifest.bundles.length > 0);
  assert.ok(manifest.bundles.every(bundle => typeof bundle.path === "string" && bundle.path.startsWith("dist/")));

  const builtPath = path.join(ROOT, BUILT_USERSCRIPT);
  assert.ok(fs.existsSync(builtPath), "built userscript exists");
  const built = fs.readFileSync(builtPath, "utf8");
  const bytes = Buffer.byteLength(built, "utf8");
  assert.ok(bytes > 0 && bytes <= 40960, "built userscript <= 40 KiB (actual " + bytes + " bytes)");
  const lines = built.split(/\r?\n/);
  const headerEnd = lines.indexOf("// ==/UserScript==");
  assert.ok(headerEnd > 0, "userscript metadata header present");
  const header = lines.slice(0, headerEnd + 1).join("\n");
  assert.match(header, /^\/\/ @name\s+Echo Puppet Size Compat$/m);
  assert.match(header, /^\/\/ @version\s+1\.0\.0$/m);
  assert.match(header, /^\/\/ @run-at\s+document-end$/m);
  assert.match(header, /^\/\/ @inject-into\s+page$/m);
  assert.match(header, /^\/\/ @grant\s+none$/m);
  const rawUrl = "https://raw\\.githubusercontent\\.com/AliciaxxBC/Puppet-Client-DEV/main/Echo-Compat/Echo-Puppet-Size-Compat\\.user\\.js";
  assert.match(header, new RegExp("^// @downloadURL\\s+" + rawUrl + "$", "m"));
  assert.match(header, new RegExp("^// @updateURL\\s+" + rawUrl + "$", "m"));
  assert.doesNotThrow(() => new vm.Script(built, { filename: BUILT_USERSCRIPT }),
    "built userscript parses as JavaScript");

  const env = createCompatEnv({ built: true });
  assert.equal(env.ext.getStatus().status, "active");
  assert.equal(env.ext.getStatus().version, "1.0.0");
  assert.deepEqual(env.pendingTimers(), []);
  assert.equal(extensionHookCount(env), 7);
  assert.equal(env.game.hookCount("AssetLoadAll"), 1);
  assert.equal(env.game.hookCount("AssetBuildDescription"), 1);
  assert.equal(env.game.hookCount("DrawAssetPreview"), 1);
  assert.equal(env.game.hookCount("AppearanceLoad"), 1);
  assert.equal(env.game.hookCount("DialogInventoryBuild"), 1);
  assert.equal(env.game.hookCount("CharacterAppearanceSetHeightModifiers"), 1);
  assert.equal(env.game.hookCount("CharacterAppearanceGetCurrentValue"), 2);
  assert.equal(env.game.hookCount(), 8);
  ALL_CM.forEach(cm => {
    assert.ok(env.game.AssetGet(FAMILY, GROUP, assetNameForCm(cm)), "built artifact registers " + cm + " cm");
  });
  env.destroy();
});

test("build freshness: committed userscript matches a fresh in-memory minify of the five source modules", async () => {
  const { optimiseBundle } = require("../scripts/optimise.js");
  const parts = COMPAT_LOAD_ORDER.map(relative =>
    "\n" + requireCompatSource(relative).replace(/\r\n?/g, "\n").trimEnd() + "\n");
  const minified = String(await optimiseBundle(parts.join(""), {
    sourcefile: "Echo-Puppet-Size-Compat.js",
    target: "es2020"
  })).replace(/\r\n?/g, "\n").trimEnd();
  const built = fs.readFileSync(path.join(ROOT, BUILT_USERSCRIPT), "utf8").replace(/\r\n?/g, "\n");
  const marker = built.indexOf("/*! Echo Puppet Size Compat");
  assert.ok(marker >= 0, "banner present in built userscript");
  const bodyStart = built.indexOf("\n", marker) + 1;
  assert.ok(bodyStart > 0, "banner line ends before userscript body");
  assert.equal(built.slice(bodyStart).trimEnd(), minified,
    "committed userscript is stale; run npm run build:echo-compat");
});

test("runtime: active receiver installs exactly 7 extension hooks, no timers, and clean logs", () => {
  const env = createCompatEnv();
  const { game, sdk } = env;
  const status = env.ext.getStatus();
  assert.equal(status.status, "active");
  assert.equal(status.version, "1.0.0");
  assert.equal(status.attempts, 0);
  assert.equal(status.timerPending, false);
  assert.equal(status.assetsInstalled, true);
  assert.equal(status.heightInstalled, true);
  assert.deepEqual(env.pendingTimers(), []);
  assert.equal(extensionHookCount(env), 7);
  assert.deepEqual(extensionHookNames(env), Array.from(EXTENSION_HOOKS).sort());
  assert.equal(game.hookCount("AssetLoadAll"), 1);
  assert.equal(game.hookCount("AssetBuildDescription"), 1);
  assert.equal(game.hookCount("DrawAssetPreview"), 1);
  assert.equal(game.hookCount("AppearanceLoad"), 1);
  assert.equal(game.hookCount("DialogInventoryBuild"), 1);
  assert.equal(game.hookCount("CharacterAppearanceSetHeightModifiers"), 1);
  assert.equal(game.hookCount("CharacterAppearanceGetCurrentValue"), 2, "Echo priority-1 + extension priority-1000");
  assert.equal(game.hookCount("CharacterLoadCanvas"), 0, "extension does not observe canvas rebuilds");
  assert.equal(game.hookCount(), 8);
  assert.equal(env.logs().some(entry => entry.level === "warn" || entry.level === "error"), false,
    "active receiver logs no warning/error");
  assert.ok(env.logs().some(entry => entry.level === "info"));
  // Priorities are all 1000 for extension hooks (Echo keeps its priority-1 lookup hook).
  for (const [functionName, records] of sdk._hookRecords.entries()) {
    for (const record of records) {
      if (record.mod === "EchoPuppetSizeCompat") {
        assert.equal(record.priority, 1000, functionName + " extension hook priority");
      } else if (record.mod === "服装拓展") {
        assert.equal(record.priority, 1, "Echo lookup priority");
      }
    }
  }
  env.destroy();

  const noEchoLookup = createCompatEnv({ echoLookupHook: false });
  assert.equal(noEchoLookup.ext.getStatus().status, "active");
  assert.equal(noEchoLookup.game.hookCount("CharacterAppearanceGetCurrentValue"), 1,
    "only the extension lookup hook remains");
  assert.equal(noEchoLookup.game.hookCount("CharacterAppearanceSetHeightModifiers"), 1);
  assert.equal(noEchoLookup.game.hookCount("AssetLoadAll"), 1);
  assert.equal(noEchoLookup.game.hookCount(), 7);
  assert.equal(extensionHookCount(noEchoLookup), 7);
  assert.deepEqual(noEchoLookup.pendingTimers(), []);
  noEchoLookup.destroy();
});

test("runtime: startup wait is bounded to 240 attempts x 250 ms, single-timer invariant holds, destroy clears timer", () => {
  const env = createCompatEnv({ noSdk: true });
  let status = env.ext.getStatus();
  assert.equal(status.status, "waiting");
  assert.equal(status.attempts, 1);
  assert.equal(status.timerPending, true);
  assert.equal(status.assetsInstalled, false);
  assert.equal(status.heightInstalled, false);
  assert.deepEqual(env.pendingTimers(), [{ delay: 250 }]);
  assert.equal(extensionHookCount(env), 0);
  assert.equal(env.sdk._mods.has("EchoPuppetSizeCompat"), false);
  assert.equal(env.game.hookCount("AssetLoadAll"), 0);
  assert.equal(env.game.hookCount("CharacterAppearanceSetHeightModifiers"), 0);
  assert.equal(env.logs().some(entry => entry.level === "warn"), false, "no warning before timeout");

  // Repeated external start() while waiting never creates a second timer or attempt chain.
  for (let i = 0; i < 5; i += 1) {
    const report = env.ext.start();
    assert.equal(report.status, "waiting");
    assert.equal(report.timerPending, true);
    assert.equal(report.attempts, 1);
    assert.equal(env.pendingTimers().length, 1, "single timer invariant");
    assert.equal(env.timers.size, 1);
  }

  const delays = [];
  let runs = 0;
  while (env.pendingTimers().length > 0 && runs < 1000) {
    const pending = env.pendingTimers();
    assert.equal(pending.length, 1, "one timer scheduled at a time");
    delays.push(pending[0].delay);
    env.runNextTimer();
    runs += 1;
  }
  assert.equal(runs, 240, "exactly MAX_ATTEMPTS timer runs");
  assert.equal(delays.length, 240);
  assert.ok(delays.every(delay => delay === 250), "every retry delay is 250 ms");
  assert.equal(delays.reduce((sum, delay) => sum + delay, 0), 60000);
  status = env.ext.getStatus();
  assert.equal(status.status, "failed");
  assert.equal(status.attempts, 240);
  assert.equal(status.timerPending, false);
  assert.equal(status.assetsInstalled, false);
  assert.equal(status.heightInstalled, false);
  assert.deepEqual(env.pendingTimers(), []);
  assert.equal(extensionHookCount(env), 0);
  assert.equal(env.sdk._mods.has("EchoPuppetSizeCompat"), false);
  assert.equal(env.logs().filter(entry => entry.level === "warn").length, 1, "one timeout warning");
  assert.equal(env.logs().filter(entry => entry.level === "error").length, 0);
  assert.ok(env.logs().filter(entry => entry.level === "warn")[0].args.join(" ").includes("Timed out"));
  env.destroy();

  // Destroying while waiting clears the pending timer and blocks later start() calls.
  const env2 = createCompatEnv({ noSdk: true });
  assert.equal(env2.pendingTimers().length, 1);
  const destroyed = env2.destroy();
  assert.equal(destroyed.status, "destroyed");
  assert.equal(destroyed.timerPending, false);
  assert.deepEqual(env2.pendingTimers(), []);
  assert.equal(env2.timers.size, 0);
  const afterDestroy = env2.ext.start();
  assert.equal(afterDestroy.status, "destroyed");
  assert.equal(afterDestroy.timerPending, false);
  assert.equal(env2.pendingTimers().length, 0);
  assert.equal(afterDestroy.attempts, 1, "no new attempt after destroy");
  env2.provideSdk();
  const afterSdk = env2.ext.start();
  assert.equal(afterSdk.status, "destroyed", "start after destroy is a no-op even when SDK appears");
  assert.equal(env2.pendingTimers().length, 0);
  assert.equal(extensionHookCount(env2), 0);
  assert.equal(env2.game.hookCount("AssetLoadAll"), 0);

  // When the SDK appears before the next tick, the single retry timer completes startup.
  const env3 = createCompatEnv({ noSdk: true });
  env3.provideSdk();
  const stillWaiting = env3.ext.start();
  assert.equal(stillWaiting.status, "waiting");
  assert.equal(env3.pendingTimers().length, 1, "already pending timer is reused, not duplicated");
  assert.equal(env3.runNextTimer(), true);
  const active = env3.ext.getStatus();
  assert.equal(active.status, "active");
  assert.equal(active.attempts, 1);
  assert.equal(active.timerPending, false);
  assert.deepEqual(env3.pendingTimers(), []);
  assert.equal(extensionHookCount(env3), 7);
  assert.equal(env3.logs().some(entry => entry.level === "warn" || entry.level === "error"), false);
  env3.destroy();
});

test("runtime: Puppet Client at startup stays dormant; late Puppet Client at any priority applies once, no extra timers", () => {
  const pcEnv = createCompatEnv({ puppetClientInstalled: true });
  const pcStatus = pcEnv.ext.getStatus();
  assert.equal(pcStatus.status, "inactive");
  assert.ok(pcStatus.reason.includes("Puppet Client"));
  assert.equal(pcStatus.attempts, 0);
  assert.equal(pcStatus.timerPending, false);
  assert.deepEqual(pcEnv.pendingTimers(), []);
  assert.equal(extensionHookCount(pcEnv), 0);
  assert.equal(pcEnv.sdk._mods.has("EchoPuppetSizeCompat"), false);
  assert.equal(pcEnv.game.hookCount("AssetLoadAll"), 0);
  assert.equal(pcEnv.game.hookCount("AssetBuildDescription"), 0);
  assert.equal(pcEnv.game.hookCount("DrawAssetPreview"), 0);
  assert.equal(pcEnv.game.hookCount("AppearanceLoad"), 0);
  assert.equal(pcEnv.game.hookCount("DialogInventoryBuild"), 0);
  assert.equal(pcEnv.game.hookCount("CharacterAppearanceSetHeightModifiers"), 1, "Puppet Client hook only");
  assert.equal(pcEnv.game.hookCount("CharacterAppearanceGetCurrentValue"), 2, "Echo + Puppet Client lookups");
  assert.equal(pcEnv.game.hookCount(), 3);
  assert.equal(pcEnv.game.addGroupCalls(), 1);
  assert.equal(pcEnv.game.addAssetCalls().length, 10, "extension adds no assets while dormant");
  assert.equal(groupOf(pcEnv).Asset.length, 10);
  assert.equal(pcEnv.logs().some(entry => entry.level === "warn" || entry.level === "error"), false);
  pcEnv.destroy();

  for (const priority of LATE_PRIORITIES) {
    const env = createCompatEnv();
    const { game } = env;
    game.attachItem(game.other, GROUP, assetNameForCm(-150));
    game.render(game.other);
    assert.equal(game.other.HeightRatio, 0.68);
    const hooksBefore = extensionHookCount(env);
    env.installPuppetClient({ priority });
    assert.equal(extensionHookCount(env), hooksBefore, "no hooks added when Puppet Client arrives");
    assert.equal(hooksBefore, 7);
    assert.equal(game.hookCount("CharacterAppearanceSetHeightModifiers"), 2);
    assert.equal(game.hookCount("CharacterAppearanceGetCurrentValue"), 3);
    assert.deepEqual(env.pendingTimers(), [], "no timers created by late Puppet Client suppression");
    for (let i = 0; i < 10; i += 1) {
      game.render(game.other);
      assert.equal(game.other.HeightRatio, 0.68,
        "priority " + priority + ": no double application (single 0.68, double would be 0.38)");
    }
    game.attachItem(game.other, GROUP, assetNameForCm(80));
    game.render(game.other);
    assert.equal(game.other.HeightRatio, 1.14, "priority " + priority + ": +80 single");
    game.attachItem(game.player, GROUP, assetNameForCm(-100));
    game.render(game.player);
    assert.equal(game.player.HeightRatio, 0.75, "priority " + priority + ": local -100 single");
    assert.equal(env.logs().some(entry => entry.level === "warn" || entry.level === "error"), false);
    env.destroy();
  }
});

test("runtime: hot paths make zero SDK allocations and zero asset-catalog calls on render and preview", () => {
  const env = createCompatEnv();
  const { game, sdk } = env;
  game.attachItem(game.other, GROUP, assetNameForCm(-150));
  game.attachItem(game.player, GROUP, assetNameForCm(80));
  game.render(game.other);
  game.render(game.player);
  assert.equal(game.other.HeightRatio, 0.68);
  assert.equal(game.player.HeightRatio, 1.11);

  const calls = {
    getModsInfo: 0, getPatchingInfo: 0,
    AssetGet: 0, AssetGroupGet: 0, AssetGroupAdd: 0, AssetAdd: 0
  };
  const origMods = sdk.getModsInfo;
  const origPatch = sdk.getPatchingInfo;
  const origAssetGet = env.window.AssetGet;
  const origAssetGroupGet = env.window.AssetGroupGet;
  const origAssetGroupAdd = env.window.AssetGroupAdd;
  const origAssetAdd = env.window.AssetAdd;
  sdk.getModsInfo = function () { calls.getModsInfo += 1; return origMods.apply(this, arguments); };
  sdk.getPatchingInfo = function () { calls.getPatchingInfo += 1; return origPatch.apply(this, arguments); };
  env.window.AssetGet = function () { calls.AssetGet += 1; return origAssetGet.apply(this, arguments); };
  env.window.AssetGroupGet = function () { calls.AssetGroupGet += 1; return origAssetGroupGet.apply(this, arguments); };
  env.window.AssetGroupAdd = function () { calls.AssetGroupAdd += 1; return origAssetGroupAdd.apply(this, arguments); };
  env.window.AssetAdd = function () { calls.AssetAdd += 1; return origAssetAdd.apply(this, arguments); };

  const hooksBefore = hookSnapshot(env);
  game.resetCounts();
  for (let i = 0; i < 100; i += 1) {
    game.render(game.player);
    game.render(game.other);
    assert.equal(game.player.HeightRatio, 1.11, "render loop " + i + " player constant");
    assert.equal(game.other.HeightRatio, 0.68, "render loop " + i + " remote constant");
  }
  assert.deepEqual(plain(calls), {
    getModsInfo: 0, getPatchingInfo: 0,
    AssetGet: 0, AssetGroupGet: 0, AssetGroupAdd: 0, AssetAdd: 0
  }, "Echo-only render path makes no SDK or asset-catalog calls");
  assert.deepEqual(hookSnapshot(env), hooksBefore, "render installs/removes no hooks");
  assert.equal(game.writeCalls().length + game.refreshCalls().length +
    game.syncCalls() + game.itemUpdateCalls().length + game.removeCalls().length, 0,
  "render does no writes, refreshes or network");

  // 100 preview tiles: empty tile path only, no SDK allocations, no PNG request, no catalog calls.
  const heightAsset = groupOf(env).Asset.find(asset => asset.Name === assetNameForCm(-150));
  assert.ok(heightAsset);
  game.resetCounts();
  for (let i = 0; i < 100; i += 1) {
    game.DrawAssetPreview(i, i, heightAsset, { Hover: i % 2 === 0 });
  }
  assert.deepEqual(plain(calls), {
    getModsInfo: 0, getPatchingInfo: 0,
    AssetGet: 0, AssetGroupGet: 0, AssetGroupAdd: 0, AssetAdd: 0
  }, "preview hot path makes no SDK or asset-catalog calls");
  assert.equal(game.previewRequests().length, 0, "no PNG preview requests for height items");
  assert.equal(game.previewBoxes().length, 100);
  assert.ok(game.previewBoxes().every(box => box.path === ""));
  assert.deepEqual(hookSnapshot(env), hooksBefore, "preview installs/removes no hooks");
  env.destroy();
});

test("runtime: teardown removes every extension hook, restores native rendering and is idempotent", () => {
  const env = createCompatEnv();
  const { game, sdk } = env;
  game.attachItem(game.other, GROUP, assetNameForCm(-150));
  game.attachItem(game.player, GROUP, assetNameForCm(80));
  game.render(game.other);
  game.render(game.player);
  assert.equal(game.other.HeightRatio, 0.68);
  assert.equal(game.player.HeightRatio, 1.11);
  assert.equal(game.hookCount(), 8);
  assert.equal(extensionHookCount(env), 7);

  const report = env.destroy();
  assert.equal(report.status, "destroyed");
  assert.equal(report.assetsInstalled, false);
  assert.equal(report.heightInstalled, false);
  assert.equal(report.timerPending, false);
  assert.deepEqual(env.pendingTimers(), []);
  assert.equal(game.hookCount(), 1, "only Echo's own priority-1 lookup hook remains");
  assert.equal(game.hookCount("CharacterAppearanceGetCurrentValue"), 1);
  for (const name of [
    "AssetLoadAll", "AssetBuildDescription", "DrawAssetPreview", "AppearanceLoad",
    "DialogInventoryBuild", "CharacterAppearanceSetHeightModifiers", "CharacterLoadCanvas"
  ]) {
    assert.equal(game.hookCount(name), 0, name + " hook removed on teardown");
  }
  assert.equal(extensionHookCount(env), 0);
  assert.deepEqual(extensionHookNames(env), []);
  assert.equal(env.logs().some(entry => entry.level === "warn" || entry.level === "error"), false);

  // Worn items are untouched; rendering falls back to BC's native ratio.
  assert.equal(game.findItem(game.other, GROUP).Asset.Name, assetNameForCm(-150));
  assert.equal(game.findItem(game.player, GROUP).Asset.Name, assetNameForCm(80));
  game.render(game.other);
  game.render(game.player);
  assert.equal(game.other.HeightRatio, 0.98, "remote native ratio after teardown");
  assert.equal(game.player.HeightRatio, 0.95, "local native ratio after teardown");

  // Second destroy and start after destroy are safe no-ops.
  assert.doesNotThrow(() => env.destroy());
  assert.equal(env.ext.getStatus().status, "destroyed");
  assert.equal(game.hookCount(), 1);
  const restarted = env.ext.start();
  assert.equal(restarted.status, "destroyed");
  assert.equal(restarted.timerPending, false);
  assert.equal(game.hookCount(), 1);
  assert.equal(extensionHookCount(env), 0);
  assert.deepEqual(env.pendingTimers(), []);

  // With Echo's lookup hook disabled, teardown leaves zero hooks at all.
  const bare = createCompatEnv({ echoLookupHook: false });
  assert.equal(bare.game.hookCount(), 7);
  bare.destroy();
  assert.equal(bare.game.hookCount(), 0);
  assert.equal(extensionHookCount(bare), 0);
  bare.game.attachItem(bare.game.other, GROUP, assetNameForCm(-150));
  bare.game.render(bare.game.other);
  assert.equal(bare.game.other.HeightRatio, 0.98);
});
