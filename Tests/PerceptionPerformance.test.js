"use strict";

// Focused performance and compatibility guard for Perception.
// Scans every Perception runtime module dynamically (including new modules)
// for timers, polling, observers, broad DOM scans, network/storage access,
// dynamic code, addon dependencies and permanent global function replacement.
// Also exercises the narrow hook lifecycle (install only while active, chain
// through next, no duplicates, rollback on failure, immediate cleanup) for the
// indicator and audio suppression modules without changing any game state.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const root = path.resolve(__dirname, "..");
const read = relative => fs.readFileSync(path.join(root, relative), "utf8");
const exists = relative => fs.existsSync(path.join(root, relative));
const silentConsole = { info() {}, warn() {}, error() {}, log() {} };

function perceptionRuntimeFiles() {
  const files = [
    "Features/Controls/Perception.js",
    "Features/Executors/Perception.js"
  ];
  for (const entry of fs.readdirSync(path.join(root, "Features")).sort()) {
    if (/^Perception-[A-Za-z0-9-]+\.js$/.test(entry)) {
      files.push("Features/" + entry);
    }
  }
  return [...new Set(files)].filter(exists);
}

function stripComments(source) {
  return String(source)
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/(^|[^:\\])\/\/[^\n]*/g, "$1");
}

function makeHookHarness(options = {}) {
  const hooks = [];
  let nextId = 0;
  let calls = 0;
  const failOnCall = options.failOnCall || 0;
  function hookFunction(name, priority, callback) {
    calls += 1;
    if (failOnCall && calls === failOnCall) {
      throw new Error("simulated hook installation failure for " + name);
    }
    if (typeof name !== "string" || !name) throw new Error("Invalid hook name.");
    if (typeof priority !== "number") throw new Error("Invalid hook priority.");
    if (typeof callback !== "function") throw new Error("Invalid hook callback.");
    const entry = { id: ++nextId, name, priority, callback, active: true };
    hooks.push(entry);
    return () => {
      if (!entry.active) return;
      entry.active = false;
      const index = hooks.indexOf(entry);
      if (index >= 0) hooks.splice(index, 1);
    };
  }
  function dispatch(name, args, original) {
    const list = hooks.filter(entry => entry.name === name)
      .sort((a, b) => b.priority - a.priority || a.id - b.id);
    const run = (index, currentArgs) => {
      if (index >= list.length) return original(...currentArgs);
      const entry = list[index];
      return entry.callback(currentArgs, nextArgs => run(index + 1, nextArgs));
    };
    return run(0, args);
  }
  function summary(name) {
    return hooks.filter(entry => !name || entry.name === name)
      .map(entry => ({ name: entry.name, priority: entry.priority }));
  }
  return {
    hookFunction,
    dispatch,
    summary,
    get count() { return hooks.length; },
    get totalCalls() { return calls; }
  };
}

function loadInVm(files) {
  const window = { console: silentConsole };
  window.window = window;
  const context = vm.createContext({ window, console: silentConsole });
  for (const file of files) {
    vm.runInContext(read(file), context, { filename: file });
  }
  return { window, context };
}

test("Perception sources stay event-driven: no timers, polling, observers, DOM scans, network, storage or dynamic code", () => {
  const files = perceptionRuntimeFiles();
  assert.ok(files.includes("Features/Perception-Presentation.js"));
  assert.ok(files.includes("Features/Perception-Buttons.js"));
  assert.ok(files.includes("Features/Perception-Chat.js"));
  assert.ok(files.includes("Features/Executors/Perception.js"));

  const forbidden = [
    ["timers/polling", /\b(?:setInterval|setTimeout|setImmediate|requestAnimationFrame|cancelAnimationFrame)\s*\(/],
    ["observers", /\b(?:MutationObserver|IntersectionObserver|ResizeObserver|PerformanceObserver|VideoFrameRequestCallback)\b/],
    ["network", /\b(?:XMLHttpRequest|WebSocket|EventSource|Worker|fetch)\s*\(|\bnavigator\s*\.\s*sendBeacon\s*\(|\bXMLHttpRequest\b|\bWebSocket\b|\bEventSource\b/],
    ["storage", /\b(?:localStorage|sessionStorage|indexedDB)\b|\bdocument\s*\.\s*cookie\b/],
    ["dynamic code", /\beval\s*\(|\bnew\s+Function\s*\(|\bimportScripts\s*\(/],
    ["module loading", /\brequire\s*\(|^\s*import\s+[\w{*]/m],
    ["broad DOM queries", /\b(?:querySelector|querySelectorAll|getElementsByClassName|getElementsByTagName|getElementsByName)\s*\(/],
    ["global replacement", /\b(?:DrawCharacter|DrawStatus|DrawArousalMeter|AudioPlaySoundForChatMessage|AudioPlaySoundEffect|AudioPlaySoundForAsset|ChatRoomCharacterViewDraw|CharacterRefresh|ChatRoomMenuButtonVisualState|ChatRoomTopMenuSync|ChatRoomLeave|ChatRoomSync)\s*=/],
    ["addon dependency names in code", /\b(?:BCX|BCPlus|BondageClubPlus|BCXVersion)\b/]
  ];

  for (const file of files) {
    const source = stripComments(read(file));
    for (const [label, pattern] of forbidden) {
      const match = pattern.exec(source);
      assert.equal(match, null, `${file} must not contain ${label}: ${match && match[0]}`);
    }
    if (file !== "Features/Perception-Buttons.js") {
      assert.equal(/\bgetElementById\s*\(/.test(source), false,
        `${file} must not perform direct DOM lookups (only the cached blocked-button presentation owns scoped DOM access)`);
    }
  }

  // Blocked-button presentation is allowed only its narrow scoped DOM lookups;
  // steady-state sync must remain cached (no DOM scan loops).
  const buttonsSource = stripComments(read("Features/Perception-Buttons.js"));
  assert.equal(/\bdocument\s*\.\s*getElementById\b/.test(buttonsSource), false,
    "Buttons resolves elements through its cached helper, not direct document scans");

  const pkg = JSON.parse(read("package.json"));
  assert.equal(Object.keys(pkg.dependencies || {}).length, 0,
    "Perception and the client runtime must not add runtime dependencies");
  assert.deepEqual(Object.keys(pkg.devDependencies || {}), ["esbuild"],
    "build tooling remains the existing single esbuild devDependency");
});

test("Perception hook priorities, lazy lifecycle and height-field safety remain explicit", () => {
  const presentation = stripComments(read("Features/Perception-Presentation.js"));

  assert.match(presentation, /DRAW_PRIORITY\s*=\s*10\b/, "DrawCharacter hook stays at priority 10");
  assert.match(presentation, /REFRESH_PRIORITY\s*=\s*0\b/, "CharacterRefresh hook stays at priority 0");
  assert.match(presentation, /METER_PRIORITY\s*=\s*Number\.MAX_SAFE_INTEGER\b/,
    "DrawArousalMeter redirect runs before addon and BCX meter hooks");
  assert.match(presentation, /add\("DrawArousalMeter",\s*METER_PRIORITY,\s*meterHook\)/,
    "the narrow DrawArousalMeter hook is installed at the highest priority");
  assert.equal(/\b(?:ChatRoomCharacterViewDraw|ChatRoomMapViewDrawGrid|HIDE_NO_AROUSAL_BAR|withForcedArousalMeter|drawLegacyMeter)\b/.test(presentation), false,
    "presentation does not install view hooks or override BC/BCX meter visibility");
  const lentBlock = /const LENT_FIELDS\s*=\s*Object\.freeze\(\[([\s\S]*?)\]\);/.exec(presentation);
  assert.ok(lentBlock, "LENT_FIELDS declaration exists");
  assert.equal(/\bHeightRatio\b|\bHeightModifier\b|\bHeightRatioProportion\b/.test(lentBlock[1]), false,
    "forced-pose height fields must never be lent from the live Player");
  for (const field of ["ArousalSettings", "ArousalZoom", "AllowItem", "ID", "Status", "StatusTimer"]) {
    assert.ok(lentBlock[1].includes('"' + field + '"'), "draw-time identity must include " + field);
  }

  const buttons = stripComments(read("Features/Perception-Buttons.js"));
  assert.match(buttons, /HOOK_PRIORITY\s*=\s*0\b/);
  assert.match(stripComments(read("Features/Perception-Chat.js")), /PRIORITY\s*=\s*320\b/);
  const executor = stripComments(read("Features/Executors/Perception.js"));
  assert.match(executor, /modApi\.hookFunction\(path,\s*0,\s*callback\)/,
    "room lifecycle hooks stay at priority 0");
  assert.match(executor, /modApi\.hookFunction\("CharacterRefresh",\s*0,/,
    "recapture listener stays at priority 0");

  const indicators = stripComments(read("Features/Perception-Indicators.js"));
  assert.match(indicators, /STATUS_HOOK\s*=\s*"DrawStatus"/);
  assert.match(indicators, /HOOK_PRIORITY\s*=\s*0\b/);
  const audio = stripComments(read("Features/Perception-Audio.js"));
  assert.match(audio, /HOOK_PRIORITY\s*=\s*0\b/);
  for (const hookName of [
    "AudioPlaySoundForChatMessage",
    "AudioPlaySoundEffect",
    "AudioPlaySoundForAsset"
  ]) {
    assert.ok(audio.includes('"' + hookName + '"'), "audio module keeps narrow hook " + hookName);
  }
  assert.equal(/AudioSettings\s*(?:\.\s*[A-Za-z_$][\w$]*)?\s*=/.test(audio), false,
    "audio suppression must never write player AudioSettings or volume preferences");
  assert.equal(/\bAudioPlayInstantSound\b/.test(audio), false,
    "audio suppression must not hook the broad instant-sound playback function");

  // Hard integration guard: the executor, runtime-2 build config and npm test
  // registration must all include the indicator and audio modules.
  const wired = [
    ["Features/Perception-Indicators.js", "PuppetClientPerceptionIndicators", "Tests/PerceptionIndicators.test.js"],
    ["Features/Perception-Audio.js", "PuppetClientPerceptionAudio", "Tests/PerceptionAudio.test.js"]
  ];
  const config = require("../scripts/build-config.js");
  const runtime2 = config.BUNDLES["dist/Puppet-Client.runtime-2.js"] || [];
  const pkg = JSON.parse(read("package.json"));
  for (const [moduleFile, globalName, testFile] of wired) {
    assert.ok(exists(moduleFile), "required Perception module exists: " + moduleFile);
    assert.ok(executor.includes(globalName), "executor wires " + globalName);
    assert.ok(runtime2.includes(moduleFile),
      "wired Perception module must be in runtime-2: " + moduleFile);
    assert.ok(exists(testFile), "required Perception test exists: " + testFile);
    assert.ok(String(pkg.scripts && pkg.scripts.test || "").includes(testFile),
      "wired Perception test must be registered in npm test: " + testFile);
  }
});

test("Indicator hook installs lazily once, chains next and cleans up immediately", () => {
  const { window } = loadInVm([
    "Features/Perception-Shared.js",
    "Features/Perception-Indicators.js"
  ]);
  const API = window.PuppetClientPerceptionIndicators;
  assert.ok(API && typeof API.create === "function");
  const hooks = makeHookHarness();
  const controller = API.create({ modApi: { hookFunction: hooks.hookFunction }, root: window });
  assert.equal(typeof controller.apply, "function");
  assert.equal(typeof controller.destroy, "function");
  assert.equal(hooks.count, 0, "no hook before activation");

  controller.apply(true);
  assert.deepEqual(hooks.summary(), [{ name: "DrawStatus", priority: 0 }],
    "one narrow DrawStatus hook at priority 0");
  controller.apply(true);
  assert.equal(hooks.count, 1, "repeated activation never duplicates the hook");

  const calls = [];
  const original = character => { calls.push(character.Status); return "drawn"; };
  const run = character => hooks.dispatch("DrawStatus", [character], original);
  const struggle = { Status: "Struggle", ArousalSettings: {} };
  assert.equal(run(struggle), undefined, "Struggle status is suppressed while active");
  assert.deepEqual(calls, [], "suppressed status does not call the original renderer");
  assert.equal(run({ Status: "Talk" }), "drawn", "unrelated statuses pass through");
  assert.equal(run({ Status: "Struggle", ArousalSettings: { OrgasmTimer: 1000 } }), "drawn",
    "orgasm status precedence passes through");
  assert.deepEqual(calls, ["Talk", "Struggle"], "unrelated and orgasm draws reach the original renderer");

  controller.apply(false);
  assert.equal(hooks.count, 0, "disabling removes the hook immediately");
  assert.equal(run({ Status: "Struggle", ArousalSettings: {} }), "drawn",
    "the genuine indicator returns immediately when disabled");
  controller.apply(false);
  assert.equal(hooks.count, 0, "repeated deactivation is inert");

  controller.apply(true);
  assert.equal(hooks.count, 1, "re-enabling installs one hook");
  controller.destroy();
  assert.equal(hooks.count, 0, "destroy removes the hook");
  controller.apply(true);
  assert.equal(hooks.count, 0, "apply after destroy is inert");
  assert.doesNotThrow(() => controller.destroy());
});

test("Audio hooks install only the three narrow audio functions, roll back and clean up", () => {
  const { window } = loadInVm([
    "Features/Perception-Shared.js",
    "Features/Perception-Audio.js"
  ]);
  const API = window.PuppetClientPerceptionAudio;
  assert.ok(API && typeof API.create === "function");

  const hooks = makeHookHarness();
  const controller = API.create({ modApi: { hookFunction: hooks.hookFunction }, root: window });
  assert.equal(typeof controller.apply, "function");
  assert.equal(typeof controller.destroy, "function");
  assert.equal(hooks.count, 0, "no audio hooks before activation");

  controller.apply(true);
  assert.deepEqual(hooks.summary().map(entry => entry.name).sort(), [
    "AudioPlaySoundEffect",
    "AudioPlaySoundForAsset",
    "AudioPlaySoundForChatMessage"
  ], "only the three verified audio pathways are hooked");
  assert.ok(hooks.summary().every(entry => entry.priority === 0), "all audio hooks use priority 0");
  controller.apply(true);
  assert.equal(hooks.count, 3, "repeated activation never duplicates audio hooks");

  const callLog = [];
  const originalEffect = sound => { callLog.push(["effect", sound]); return true; };
  assert.equal(
    hooks.dispatch("AudioPlaySoundForChatMessage", [{ Type: "Chat", Content: "hello" }], () => "chained"),
    "chained", "non-Action chat audio calls chain to next");
  assert.equal(
    hooks.dispatch("AudioPlaySoundEffect", ["Beep"], originalEffect),
    true, "unrelated effects chain to next when no restraint context is active");
  assert.deepEqual(callLog, [["effect", "Beep"]]);

  controller.apply(false);
  assert.equal(hooks.count, 0, "disabling removes all audio hooks immediately");
  controller.apply(false);
  assert.equal(hooks.count, 0, "repeated deactivation is inert");

  controller.apply(true);
  assert.equal(hooks.count, 3, "re-enabling installs the three hooks once");
  controller.destroy();
  assert.equal(hooks.count, 0, "destroy removes all audio hooks");
  controller.apply(true);
  assert.equal(hooks.count, 0, "apply after destroy is inert");

  // Installation failure must roll back any already-installed hooks.
  const failing = makeHookHarness({ failOnCall: 2 });
  const broken = API.create({ modApi: { hookFunction: failing.hookFunction }, root: window });
  assert.throws(() => broken.apply(true), /simulated hook installation failure/);
  assert.equal(failing.count, 0, "partial audio hook installation is rolled back");
  broken.destroy();
});
