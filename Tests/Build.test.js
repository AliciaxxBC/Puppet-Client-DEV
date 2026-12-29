"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const root = path.resolve(__dirname, "..");
const config = require("../scripts/build-config.js");
const loaderSource = fs.readFileSync(path.join(root, "Puppet-Client-DEV.user.js"), "utf8");
const manifest = JSON.parse(fs.readFileSync(path.join(root, "dist/manifest.json"), "utf8"));
const packageJson = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8"));

function sha256(buffer) {
  return crypto.createHash("sha256").update(buffer).digest("hex");
}

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

function readLoaderLiteral(name) {
  const match = new RegExp("const " + name + "\\s*=").exec(loaderSource);
  assert.ok(match, "loader must declare " + name);
  let index = match.index + match[0].length;
  while (/\s/.test(loaderSource[index])) index += 1;
  const open = loaderSource[index];
  const close = open === "[" ? "]" : open === "{" ? "}" : null;
  assert.ok(close, "loader " + name + " must be an array or object literal");
  let depth = 0;
  let quote = null;
  let escaped = false;
  for (let cursor = index; cursor < loaderSource.length; cursor += 1) {
    const char = loaderSource[cursor];
    if (quote) {
      if (escaped) escaped = false;
      else if (char === "\\") escaped = true;
      else if (char === quote) quote = null;
      continue;
    }
    if (char === "\"" || char === "'" || char === "`") {
      quote = char;
      continue;
    }
    if (char === open) depth += 1;
    else if (char === close) {
      depth -= 1;
      if (depth === 0) {
        const literal = loaderSource.slice(index, cursor + 1);
        const value = vm.runInNewContext("(" + literal + ")", Object.create(null), { timeout: 1000 });
        return JSON.parse(JSON.stringify(value));
      }
    }
  }
  assert.fail("loader " + name + " literal is not closed");
}

function readLoaderRegex(name) {
  const match = new RegExp("const " + name + "\\s*=\\s*(/[^\\n]+/);").exec(loaderSource);
  assert.ok(match, "loader must declare regex " + name);
  return vm.runInNewContext(match[1], Object.create(null), { timeout: 1000 });
}

const EXPECTED_CATALOGUE = [
  {
    id: "speech-controls",
    title: "Speech Controls",
    description: "Filter words, replace text, limit messages and send Forced Speech.",
    keywords: ["speech", "chat", "blocked", "words", "replacement", "shouting", "limit", "characters", "forced speech", "puppet says", "filter"]
  },
  {
    id: "luck",
    title: "Luck",
    description: "Adjust the selected Puppet's dice-roll weighting.",
    keywords: ["dice", "rolls", "random", "probability", "boost", "penalty"]
  },
  {
    id: "sedate",
    title: "Sedate",
    description: "Restrict escape, tying others and outgoing chat.",
    keywords: ["sedate", "restrictions", "remove", "struggle", "escape", "tie", "items", "chat", "whisper", "emote", "silence"]
  },
  {
    id: "blindness",
    title: "Blindness",
    description: "Blur or black out the Puppet's room or chat, optionally on a timer.",
    keywords: ["blindness", "blur", "blackout", "overlay", "opacity", "obscure", "screen", "timer", "countdown", "timed"]
  },
  {
    id: "distortion",
    title: "Distortion",
    description: "Distort the Puppet's screen with visual interference effects.",
    keywords: ["distortion", "visual", "chromatic", "aberration", "warp", "static", "noise", "glitch", "haze", "blur", "colour", "color", "vignette", "screen", "effect", "effects"]
  },
  {
    id: "tunnel-vision",
    title: "Tunnel Vision",
    description: "Restrict the Puppet's view to a configurable vision area.",
    keywords: ["tunnel", "vision", "tunnel vision", "mask", "radius", "cursor", "follow", "spotlight", "dark", "vignette", "screen", "view"]
  },
  {
    id: "input-scrambler",
    title: "Input Scrambler",
    description: "Randomly replace typed chat letters based on a chance percentage.",
    keywords: ["input", "scrambler", "scramble", "typing", "keyboard", "chance", "probability", "random", "letters", "chat", "controls"]
  },
  {
    id: "chat-scrambler",
    title: "Chat Scrambler",
    description: "Scramble how chat messages look on the Puppet's screen only.",
    keywords: ["chat", "scrambler", "scramble", "message", "text", "display", "visual", "read", "glitch", "corrupt", "symbols"]
  },
  {
    id: "text-pulses",
    title: "Text Pulses",
    description: "Show random words and coloured pulses around the middle of the Puppet's screen.",
    keywords: ["text", "pulses", "pulse", "words", "sentences", "burst", "overlay", "screen", "colour", "color", "random", "timer"]
  },
  {
    id: "type",
    title: "Type",
    description: "Send a private sentence the Puppet must type on screen.",
    keywords: ["type", "typing", "sentence", "repeat", "blackout", "screen", "task", "strict"]
  },
  {
    id: "words",
    title: "Words",
    description: "Set and monitor the Puppet's chat word allowance.",
    keywords: ["words", "word count", "allowance", "chat", "communication", "limit"]
  },
  {
    id: "text-overlay",
    title: "Text Overlay",
    description: "Show text messages and a repeating watermark on the Puppet's screen.",
    keywords: ["text", "overlay", "screen", "message", "font", "colour", "color", "position", "saved", "preset", "template"]
  },
  {
    id: "orgasm-controller",
    title: "Orgasm Controller",
    description: "Control orgasm lock, forced orgasms, timers and permissions.",
    keywords: ["orgasm", "lock", "forced", "timer", "automatic", "permission", "ask", "approval", "arousal"]
  },
  {
    id: "position-controller",
    title: "Position Controller",
    description: "Set poses or lock the Puppet's position.",
    keywords: ["position", "pose", "stance", "kneel", "stand", "upper body", "lower body", "arms", "legs", "all fours", "lock", "position lock"]
  },
  {
    id: "interface-control",
    title: "Interface Control",
    description: "Block the Puppet from leaving, opening the wardrobe or selecting players.",
    keywords: ["interface", "control", "block", "leaving", "exit", "door", "room", "wardrobe", "clothes", "player", "interaction", "select", "self"]
  },
  {
    id: "perception",
    title: "Perception",
    description: "Hide clothing and restraint changes from the Puppet's own view.",
    keywords: ["perception", "clothing", "clothes", "restraint", "restraints", "bondage", "illusion", "appearance", "pose", "chat", "awareness", "hide", "not notice"]
  },
  {
    id: "puppet-size",
    title: "Puppet Size",
    description: "Adjust the Puppet's height by equipping the matching item in the shared Height Adjustment wardrobe section.",
    keywords: ["size", "height", "height adjustment", "wardrobe", "tall", "short", "shrink", "grow", "scale", "appearance", "synchronized", "lock", "height lock"]
  },
  {
    id: "tarot-cards",
    title: "Tarot Cards",
    description: "Send randomized Tarot Cards for the Puppet to choose from.",
    keywords: ["tarot", "cards", "tarot cards", "draw", "choice", "random", "difficulty", "challenge", "duration"]
  }
];

test("loader bundle rules and build configuration cannot drift", () => {
  const loaderRequiredBundles = readLoaderLiteral("REQUIRED_BUNDLES");
  const optionalBundlePattern = readLoaderRegex("OPTIONAL_BUNDLE_PATTERN");
  const controlBundlePattern = readLoaderRegex("CONTROL_BUNDLE_PATTERN");
  assert.deepEqual(loaderRequiredBundles, [...config.REQUIRED_BUNDLES]);
  assert.deepEqual(loaderRequiredBundles, ["dist/Puppet-Client.bootstrap.js", "dist/Puppet-Client.runtime-1.js", "dist/Puppet-Client.runtime-2.js"]);
  assert.deepEqual(config.ALLOWED_BUNDLES.slice(0, loaderRequiredBundles.length), loaderRequiredBundles);
  for (const bundlePath of config.ALLOWED_BUNDLES.slice(loaderRequiredBundles.length)) {
    assert.equal(optionalBundlePattern.test(bundlePath), true, "loader optional-bundle rule must accept " + bundlePath);
  }
  for (const [controlId, bundlePath] of Object.entries(config.CONTROL_BUNDLES)) {
    const match = controlBundlePattern.exec(bundlePath);
    assert.ok(match, "loader control-bundle rule must accept " + bundlePath);
    assert.equal(match[1], controlId);
  }
  for (const rejected of [
    "dist/Puppet-Client.other.js",
    "dist/Puppet-Client.control-Evil.js",
    "dist/Puppet-Client.control-../evil.js",
    "dist/Puppet-Client.runtime-3.js",
    "https://example.invalid/Puppet-Client.control-evil.js"
  ]) {
    assert.equal(optionalBundlePattern.test(rejected), false, "loader optional-bundle rule must reject " + rejected);
  }
  assert.equal(/const (?:ALLOWED_BUNDLES|OPTIONAL_BUNDLES|CONTROL_BUNDLES)\s*=\s*[\[{]/.test(loaderSource), false, "loader must derive optional and control bundles from the validated manifest");
  assert.equal(loaderSource.includes("let ALLOWED_BUNDLES=[];"), true);
  assert.equal(loaderSource.includes("let OPTIONAL_BUNDLES=[];"), true);
  assert.equal(loaderSource.includes("let CONTROL_BUNDLES={};"), true);
  assert.deepEqual(readLoaderLiteral("ALLOWED_ASSETS"), [...config.ALLOWED_ASSETS]);
  assert.match(loaderSource, new RegExp("const MANIFEST_VERSION\\s*=\\s*" + config.MANIFEST_VERSION + ";"));
  const loaderVersion = /const LOADER_VERSION="(\d+\.\d+\.\d+)";/.exec(loaderSource);
  assert.ok(loaderVersion, "loader must declare its semantic version");
  const parseVersion = value => value.split(".").map(Number);
  const [loaderMajor, loaderMinor, loaderPatch] = parseVersion(loaderVersion[1]);
  const [minMajor, minMinor, minPatch] = parseVersion(config.MIN_LOADER_VERSION);
  assert.ok(loaderMajor > minMajor ||
    (loaderMajor === minMajor && (loaderMinor > minMinor ||
      (loaderMinor === minMinor && loaderPatch >= minPatch))),
    "loader version must support the manifest minimum loader version");
  assert.equal(manifest.minLoaderVersion, config.MIN_LOADER_VERSION);
  assert.match(loaderSource, new RegExp("const RUNTIME_CONTRACT_VERSION\\s*=\\s*" + config.RUNTIME_CONTRACT_VERSION + ";"));
  assert.match(loaderSource, new RegExp("const PROTOCOL_VERSION\\s*=\\s*\\\"" + config.PROTOCOL_VERSION.replace("/", "\\/") + "\\\";"));
  assert.deepEqual(Object.keys(config.BUNDLES), [...config.ALLOWED_BUNDLES]);
  assert.equal(config.ALLOWED_BUNDLES[0], config.REQUIRED_BUNDLES[0]);
  assert.deepEqual([...config.REQUIRED_BUNDLES, ...config.OPTIONAL_BUNDLES], [...config.ALLOWED_BUNDLES]);
  assert.equal(config.OPTIONAL_BUNDLES.includes(config.BRANDING_BUNDLE), true);
  assert.deepEqual([...config.OPTIONAL_BUNDLES], [config.BRANDING_BUNDLE, ...Object.values(config.CONTROL_BUNDLES)]);
  assert.deepEqual(Object.keys(config.CONTROL_BUNDLES), EXPECTED_CATALOGUE.map(entry => entry.id));
  const controlHelpers = { "position-controller": ["Features/Position-Icons.js"] };
  for (const [controlId, bundlePath] of Object.entries(config.CONTROL_BUNDLES)) {
    assert.match(bundlePath, /^dist\/Puppet-Client\.control-[a-z0-9-]+\.js$/);
    const sources = config.BUNDLES[bundlePath];
    const helpers = controlHelpers[controlId] || [];
    const workspaces = sources.filter(file => file.startsWith("Features/Controls/"));
    assert.equal(workspaces.length, 1, "each control bundle has one workspace: " + controlId);
    assert.equal(sources.length, 1 + helpers.length, "each control bundle has only its workspace and helpers: " + controlId);
    assert.equal(sources[sources.length - 1], workspaces[0], "control workspace loads after helpers: " + controlId);
    for (const helper of helpers) assert.ok(sources.includes(helper), "helper loads with its control bundle: " + helper);
  }
  const runtime2 = [...config.BUNDLES["dist/Puppet-Client.runtime-2.js"]];
  const catalogueIndex = runtime2.indexOf("Core/Control-Catalogue.js");
  const controlPanelIndex = runtime2.indexOf("UI/Control-Panel.js");
  assert.ok(catalogueIndex >= 0, "the control catalogue must load with runtime-2");
  assert.ok(catalogueIndex < controlPanelIndex, "the control catalogue must load before the Control panel");
  const visualSharedIndex = runtime2.indexOf("Features/Visual-Effects-Shared.js");
  assert.ok(visualSharedIndex >= 0, "the visual effects shared model must load with runtime-2");
  for (const executor of ["Features/Executors/Distortion.js", "Features/Executors/Tunnel-Vision.js"]) {
    const executorIndex = runtime2.indexOf(executor);
    assert.ok(executorIndex > visualSharedIndex, executor + " must load after the visual effects shared model");
  }
  const visualUiIndex = runtime2.indexOf("Features/Visual-Effects-UI.js");
  assert.ok(visualUiIndex > visualSharedIndex, "the shared visual UI helper loads once after the shared model");
  for (const sharedModule of ["Features/Input-Scrambler-Shared.js", "Features/Chat-Scrambler-Shared.js", "Features/Text-Pulses-Shared.js"]) {
    const sharedIndex = runtime2.indexOf(sharedModule);
    assert.ok(sharedIndex > visualUiIndex, sharedModule + " must load with runtime-2 after the shared UI helper");
  }
  for (const removedModule of ["Features/Input-Hook-Shared.js", "Features/Attention-Spotlight-Shared.js", "Features/Key-Confusion-Shared.js", "Features/Input-Delay-Shared.js", "Features/Executors/Attention-Spotlight.js", "Features/Executors/Key-Confusion.js", "Features/Executors/Input-Delay.js"]) {
    assert.equal(runtime2.includes(removedModule), false, removedModule + " must not be bundled");
  }
  for (const executor of ["Features/Executors/Input-Scrambler.js", "Features/Executors/Chat-Scrambler.js", "Features/Executors/Text-Pulses.js"]) {
    const executorIndex = runtime2.indexOf(executor);
    assert.ok(executorIndex > visualSharedIndex, executor + " must load after shared visual effects");
    for (const sharedModule of ["Features/Input-Scrambler-Shared.js", "Features/Chat-Scrambler-Shared.js", "Features/Text-Pulses-Shared.js"]) {
      assert.ok(executorIndex > runtime2.indexOf(sharedModule), executor + " loads after " + sharedModule);
    }
  }
  for (const modulePath of ["Features/Tarot-Cards-Shared.js", "Features/Tarot-Cards-Overlay.js", "Features/Executors/Tarot-Cards.js"]) {
    const index = runtime2.indexOf(modulePath);
    assert.ok(index > runtime2.indexOf("Features/Executors/Puppet-Size.js"), modulePath + " loads with runtime-2 after Puppet Size");
  }
  assert.ok(runtime2.indexOf("Features/Tarot-Cards-Shared.js") < runtime2.indexOf("Features/Tarot-Cards-Overlay.js"));
  assert.ok(runtime2.indexOf("Features/Tarot-Cards-Overlay.js") < runtime2.indexOf("Features/Executors/Tarot-Cards.js"));
  const tarotBundlePath = config.CONTROL_BUNDLES["tarot-cards"];
  assert.equal(config.OPTIONAL_BUNDLES.includes(tarotBundlePath), true, "tarot-cards control bundle must stay lazy");
  assert.equal(config.BUNDLES[tarotBundlePath].includes("Features/Controls/Tarot-Cards.js"), true);
  assert.equal(runtime2.includes("Features/Controls/Tarot-Cards.js"), false, "tarot workspace must not load in runtime-2");
  for (const removedId of ["attention-spotlight", "key-confusion", "input-delay"]) {
    assert.equal(Object.prototype.hasOwnProperty.call(config.CONTROL_BUNDLES, removedId), false, removedId + " control bundle is removed");
  }
  for (const controlId of ["distortion", "tunnel-vision", "input-scrambler", "chat-scrambler", "text-pulses"]) {
    const bundlePath = config.CONTROL_BUNDLES[controlId];
    assert.equal(config.OPTIONAL_BUNDLES.includes(bundlePath), true, controlId + " control bundle must stay lazy");
    assert.equal(config.REQUIRED_BUNDLES.includes(bundlePath), false, controlId + " control bundle must not be eager");
    assert.equal(config.BUNDLES[bundlePath].includes("Features/Visual-Effects-UI.js"), false, controlId + " must reuse the shared UI helper");
  }
  assert.deepEqual([...config.BUNDLES[config.BRANDING_BUNDLE]], ["Core/Branding.js"]);
  assert.equal(Object.values(config.BUNDLES).flat().filter(file => file === "Core/Branding.js").length, 1);
});

test("build configuration rejects missing, duplicate, extra and unsafe definitions", () => {
  assert.doesNotThrow(() => config.validateBuildConfig());

  const missing = {
    allowedBundles: [...config.ALLOWED_BUNDLES, "dist/Puppet-Client.extra.js"],
    bundles: clone(config.BUNDLES)
  };
  assert.throws(() => config.validateBuildConfig(missing), /Denied bundle is missing/);

  const duplicate = clone(config.BUNDLES);
  duplicate["dist/Puppet-Client.runtime-1.js"].push("Core/Layers.js");
  assert.throws(() => config.validateBuildConfig({ allowedBundles: config.ALLOWED_BUNDLES, bundles: duplicate }), /Duplicate source module/);

  const extra = clone(config.BUNDLES);
  extra["dist/Puppet-Client.extra.js"] = ["Core/Layers.js"];
  assert.throws(() => config.validateBuildConfig({ allowedBundles: config.ALLOWED_BUNDLES, bundles: extra }), /not in the loader allow-list/);

  const empty = clone(config.BUNDLES);
  empty["dist/Puppet-Client.bootstrap.js"] = [];
  assert.throws(() => config.validateBuildConfig({ allowedBundles: config.ALLOWED_BUNDLES, bundles: empty }), /no source modules/);

  const unsafe = clone(config.BUNDLES);
  unsafe["dist/Puppet-Client.bootstrap.js"].push("../outside.js");
  assert.throws(() => config.validateBuildConfig({ allowedBundles: config.ALLOWED_BUNDLES, bundles: unsafe }), /Unsafe source module path/);

  assert.throws(() => config.validateBuildConfig({
    allowedAssets: [...config.ALLOWED_ASSETS, "dist/missing.png"],
    assets: clone(config.ASSETS)
  }), /Allowed asset is missing from the build/);

  assert.throws(() => config.validateBuildConfig({
    allowedAssets: ["dist/puppetlogo.png", "dist/unsafe.png"],
    assets: { "dist/puppetlogo.png": "puppetlogo.png", "dist/unsafe.png": "../outside.png" }
  }), /Unsafe source asset path/);

  assert.throws(() => config.validateBuildConfig({
    assets: { ...clone(config.ASSETS), "dist/extra.png": "puppetlogo.png" }
  }), /not in the loader allow-list/);

  const requiredOptional = { ...clone(config.CONTROL_BUNDLES), "luck": config.CONTROL_BUNDLES["sedate"] };
  assert.throws(() => config.validateBuildConfig({ controlBundles: requiredOptional }), /assigned more than once/);

  const requiredControl = { ...clone(config.CONTROL_BUNDLES), "luck": "dist/Puppet-Client.runtime-2.js" };
  assert.throws(() => config.validateBuildConfig({ controlBundles: requiredControl }), /Control bundle must be optional/);
});

test("manifest validation rejects version, order, size, hash and metadata mismatches", () => {
  assert.doesNotThrow(() => config.validateManifest(manifest, packageJson.version));

  const badManifestVersion = clone(manifest);
  badManifestVersion.manifestVersion = 1;
  assert.throws(() => config.validateManifest(badManifestVersion, packageJson.version), /format version mismatch/);

  const unexpectedTop = clone(manifest);
  unexpectedTop.extra = true;
  assert.throws(() => config.validateManifest(unexpectedTop, packageJson.version), /unexpected field: extra/);

  const badVersion = clone(manifest);
  badVersion.version = "0.0.0";
  assert.throws(() => config.validateManifest(badVersion, packageJson.version), /does not match package.json/);

  const badMinLoader = clone(manifest);
  badMinLoader.minLoaderVersion = "0.10.1";
  assert.throws(() => config.validateManifest(badMinLoader, packageJson.version), /minimum loader version mismatch/);

  const badOrder = clone(manifest);
  badOrder.bundles[1].order = 99;
  assert.throws(() => config.validateManifest(badOrder, packageJson.version), /order field mismatch/);

  const badBundleCount = clone(manifest);
  badBundleCount.bundles.pop();
  assert.throws(() => config.validateManifest(badBundleCount, packageJson.version), /bundle count mismatch/);

  const badBundleField = clone(manifest);
  badBundleField.bundles[0].url = "https://example.invalid/evil.js";
  assert.throws(() => config.validateManifest(badBundleField, packageJson.version), /unexpected field: url/);

  const badSize = clone(manifest);
  badSize.bundles[0].bytes = 0;
  assert.throws(() => config.validateManifest(badSize, packageJson.version), /byte size invalid/);

  const badHash = clone(manifest);
  badHash.bundles[2].sha256 = "abc";
  assert.throws(() => config.validateManifest(badHash, packageJson.version), /hash invalid/);

  const badAssetsMissing = clone(manifest);
  delete badAssetsMissing.assets;
  assert.throws(() => config.validateManifest(badAssetsMissing, packageJson.version), /assets must be an array/);

  const badAssetCount = clone(manifest);
  badAssetCount.assets.push({ path: "dist/extra.png", bytes: 1, sha256: "0".repeat(64) });
  assert.throws(() => config.validateManifest(badAssetCount, packageJson.version), /asset count mismatch/);

  const badAssetPath = clone(manifest);
  badAssetPath.assets[0].path = "dist/other.png";
  assert.throws(() => config.validateManifest(badAssetPath, packageJson.version), /asset order mismatch/);

  const badAssetSize = clone(manifest);
  badAssetSize.assets[0].bytes = 0;
  assert.throws(() => config.validateManifest(badAssetSize, packageJson.version), /asset byte size invalid/);

  const badAssetHash = clone(manifest);
  badAssetHash.assets[0].sha256 = "xyz";
  assert.throws(() => config.validateManifest(badAssetHash, packageJson.version), /asset hash invalid/);

  const badContract = clone(manifest);
  badContract.runtimeContract = 99;
  assert.throws(() => config.validateManifest(badContract, packageJson.version), /runtime contract/);

  const badProtocol = clone(manifest);
  badProtocol.protocolVersion = "PUPPET/2";
  assert.throws(() => config.validateManifest(badProtocol, packageJson.version), /protocol version/);
});

test("control catalogue metadata is complete, frozen and matches the control workspaces", () => {
  const sandbox = { window: {}, console: { info() {}, log() {}, warn() {}, error() {} } };
  sandbox.window = sandbox;
  vm.runInNewContext(fs.readFileSync(path.join(root, "Core/Control-Catalogue.js"), "utf8"), sandbox, {
    filename: "Core/Control-Catalogue.js"
  });
  const catalogue = sandbox.PuppetClientControlCatalogue;
  assert.ok(Array.isArray(catalogue), "catalogue is an array");
  assert.equal(Object.isFrozen(catalogue), true);
  assert.deepEqual(JSON.parse(JSON.stringify(catalogue)), EXPECTED_CATALOGUE);
  catalogue.forEach((entry, index) => {
    assert.equal(Object.isFrozen(entry), true, "catalogue entry is frozen");
    assert.equal(Object.isFrozen(entry.keywords), true, "catalogue keywords are frozen");
    assert.equal(entry.id, EXPECTED_CATALOGUE[index].id);
    assert.ok(config.CONTROL_BUNDLES[entry.id], "catalogue control has a deferred bundle: " + entry.id);
    const sourceFiles = config.BUNDLES[config.CONTROL_BUNDLES[entry.id]];
    const workspaceFile = sourceFiles.find(file => file.startsWith("Features/Controls/"));
    assert.ok(workspaceFile, "catalogue control has a workspace source: " + entry.id);
    const controlSource = fs.readFileSync(path.join(root, workspaceFile), "utf8");
    assert.ok(controlSource.includes(JSON.stringify(entry.id)), workspaceFile + " keeps the catalogue id");
    assert.ok(controlSource.includes(JSON.stringify(entry.title)), workspaceFile + " keeps the catalogue title");
    assert.ok(controlSource.includes(JSON.stringify(entry.description)), workspaceFile + " keeps the catalogue description");
    for (const keyword of entry.keywords) {
      assert.ok(controlSource.includes(JSON.stringify(keyword)), workspaceFile + " keeps catalogue keyword: " + keyword);
    }
  });
});

test("committed bundles and manifest agree deterministically with build configuration", () => {
  config.validateManifest(manifest, packageJson.version);
  assert.deepEqual(manifest.bundles.map(entry => entry.path), [...config.ALLOWED_BUNDLES]);
  assert.deepEqual(manifest.assets.map(entry => entry.path), [...config.ALLOWED_ASSETS]);

  const actual = manifest.bundles.map(entry => {
    const bytes = fs.readFileSync(path.join(root, entry.path));
    return { path: entry.path, bytes: bytes.length, sha256: sha256(bytes) };
  });
  assert.deepEqual(actual, manifest.bundles.map(({ path: bundlePath, bytes, sha256: hash }) => ({ path: bundlePath, bytes, sha256: hash })));

  for (const entry of manifest.bundles) {
    const source = fs.readFileSync(path.join(root, entry.path), "utf8");
    assert.doesNotThrow(() => new vm.Script(source, { filename: entry.path }), entry.path + " must parse");
    assert.match(source, /\(\s*\(\s*\)\s*=>/, entry.path + " keeps an IIFE module wrapper");
    assert.equal(source.includes("/* ===== Puppet Client source:"), false, entry.path + " is minified without source banners");
  }

  for (const entry of manifest.assets) {
    const bytes = fs.readFileSync(path.join(root, entry.path));
    assert.equal(bytes.length, entry.bytes, entry.path + " asset byte size");
    assert.equal(sha256(bytes), entry.sha256, entry.path + " asset SHA-256");
    assert.equal(Buffer.compare(bytes, fs.readFileSync(path.join(root, config.ASSETS[entry.path]))), 0,
      entry.path + " must contain the exact source asset bytes");
  }

  const buildId = sha256(Buffer.from([
    ...manifest.bundles.map(item => `${item.path}:${item.sha256}`),
    ...manifest.assets.map(item => `asset:${item.path}:${item.sha256}`)
  ].join("\n"), "utf8")).slice(0, 16);
  assert.equal(manifest.buildId, buildId);
  const distFiles = fs.readdirSync(path.join(root, "dist")).sort();
  assert.deepEqual(distFiles, [
    ...config.ALLOWED_ASSETS.map(assetPath => path.basename(assetPath)),
    ...config.ALLOWED_BUNDLES.map(bundlePath => path.basename(bundlePath)),
    "manifest.json"
  ].sort());
  for (const modules of Object.values(config.BUNDLES)) {
    for (const modulePath of modules) {
      assert.equal(fs.existsSync(path.join(root, modulePath)), true, "missing configured source module: " + modulePath);
    }
  }
});
