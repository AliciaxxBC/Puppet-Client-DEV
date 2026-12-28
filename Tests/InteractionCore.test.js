"use strict";

// Core regression coverage for the redesigned interaction controls.
// Verifies that Attention Spotlight, Input Delay and the old Key Confusion
// mapping feature are removed from Core wiring, while the new Input Scrambler,
// Chat Scrambler and Text Pulses controls are classified, labelled, layered and
// bundled correctly, and that Focus Blur stays inside Tunnel Vision.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const root = path.resolve(__dirname, "..");
const read = relative => fs.readFileSync(path.join(root, relative), "utf8");

const NEW_CONTROLS = ["input-scrambler", "chat-scrambler", "text-pulses"];
const OLD_CONTROLS = ["attention-spotlight", "input-delay", "key-confusion"];
const NEW_EXECUTORS = [
  "Features/Executors/Input-Scrambler.js",
  "Features/Executors/Chat-Scrambler.js",
  "Features/Executors/Text-Pulses.js"
];
const NEW_CONTROLS_FILES = [
  "Features/Controls/Input-Scrambler.js",
  "Features/Controls/Chat-Scrambler.js",
  "Features/Controls/Text-Pulses.js"
];
const NEW_SHARED = [
  "Features/Input-Scrambler-Shared.js",
  "Features/Chat-Scrambler-Shared.js",
  "Features/Text-Pulses-Shared.js"
];
const REMOVED_FILES = [
  "Features/Attention-Spotlight-Shared.js",
  "Features/Input-Delay-Shared.js",
  "Features/Input-Hook-Shared.js",
  "Features/Key-Confusion-Shared.js",
  "Features/Controls/Attention-Spotlight.js",
  "Features/Controls/Input-Delay.js",
  "Features/Controls/Key-Confusion.js",
  "Features/Executors/Attention-Spotlight.js",
  "Features/Executors/Input-Delay.js",
  "Features/Executors/Key-Confusion.js",
  "Tests/AttentionSpotlight.test.js",
  "Tests/InputDelay.test.js",
  "Tests/KeyConfusion.test.js",
  "dist/Puppet-Client.control-attention-spotlight.js",
  "dist/Puppet-Client.control-input-delay.js",
  "dist/Puppet-Client.control-key-confusion.js"
];
const REMOVED_REFERENCE = /attention-spotlight|Attention Spotlight|input-delay|Input Delay|key-confusion|Key Confusion|PuppetClientInputShared|PuppetClientKeyConfusionShared|PuppetClientInputDelayShared|PuppetClientAttentionSpotlightShared|Input-Hook-Shared|Attention-Spotlight-Shared|Key-Confusion-Shared|Input-Delay-Shared/;

function loadCore(relative) {
  const window = { console };
  window.window = window;
  const context = vm.createContext({ window, console });
  vm.runInContext(read(relative), context, { filename: relative });
  return window;
}

function plain(value) {
  return JSON.parse(JSON.stringify(value));
}

function listFiles(directory) {
  const results = [];
  for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
    const full = path.join(directory, entry.name);
    if (entry.isDirectory()) results.push(...listFiles(full));
    else if (entry.isFile() && entry.name.endsWith(".js")) results.push(full);
  }
  return results;
}

test("layers keep the proven visual order and add Text Pulses below the menu", () => {
  const layers = loadCore("Core/Layers.js").PuppetClientLayers;
  assert.ok(layers, "layer table is exported");
  assert.equal(Object.isFrozen(layers), true, "layer table is frozen");
  assert.equal(Object.prototype.hasOwnProperty.call(layers, "SPOTLIGHT"), false,
    "Attention Spotlight layer is removed");
  assert.equal(layers.TEXT_PULSES, 2147483250, "Text Pulses uses its fixed layer priority");
  assert.ok(layers.GAME < layers.DISTORTION, "Distortion stays above the game");
  assert.ok(layers.DISTORTION < layers.TUNNEL_VISION, "Tunnel Vision / Focus Blur stays above Distortion");
  assert.ok(layers.TUNNEL_VISION < layers.BLINDNESS, "Blindness stays above Tunnel Vision");
  assert.ok(layers.BLINDNESS < layers.WORDS && layers.WORDS < layers.WATERMARK,
    "Words and the watermark keep their order");
  assert.ok(layers.WATERMARK < layers.TEXT_PULSES, "Text Pulses sit above the watermark");
  assert.ok(layers.TEXT_PULSES < layers.PANEL, "Text Pulses never cover the Puppet Client menu");
  assert.ok(layers.PANEL < layers.TEXT_OVERLAY, "Text Overlay stays above the menu");
  assert.ok(layers.TEXT_OVERLAY < layers.POPUP && layers.POPUP <= layers.TYPE_OVERLAY,
    "popups and the Type task stay above overlays");
  assert.ok(layers.TYPE_OVERLAY <= layers.ERROR_BADGE, "startup error badge stays highest");
});

test("Control-State classifies and resolves the new controls and drops the removed ones", () => {
  const Controls = loadCore("Core/Control-State.js").PuppetClientControls;
  assert.ok(Controls && typeof Controls.classifyCommand === "function");
  assert.ok(Controls && typeof Controls.effectiveEnabled === "function");

  for (const id of NEW_CONTROLS) {
    const setSpec = Controls.classifyCommand(id + ".set");
    assert.ok(setSpec, id + ".set is classified");
    assert.equal(setSpec.controlId, id);
    assert.equal(setSpec.action, "set");
    assert.equal(setSpec.persistent, true);
    assert.equal(Controls.commandForControl(id, "set"), id + ".set");

    const clearSpec = Controls.classifyCommand(id + ".clear", { controlId: id, action: "clear" });
    assert.ok(clearSpec);
    assert.equal(clearSpec.controlId, id);
    assert.equal(clearSpec.action, "clear");
    assert.equal(clearSpec.persistent, true);

    const getSpec = Controls.classifyCommand(id + ".get", { controlId: id, action: "get" });
    assert.ok(getSpec);
    assert.equal(getSpec.controlId, id);
    assert.equal(getSpec.action, "get");
    assert.equal(getSpec.persistent, false);

    assert.equal(Controls.effectiveEnabled(id, { enabled: true }, "set"), true, id + " enabled");
    assert.equal(Controls.effectiveEnabled(id, { enabled: false }, "set"), false, id + " disabled");
    assert.equal(Controls.effectiveEnabled(id, { enabled: true }, "clear"), false, id + " clear wins");

    const record = Controls.createRecord({
      controlId: id,
      enabled: true,
      puppetAccountId: "1",
      puppeteerAccountId: "2",
      relationshipId: "bond:r1",
      revision: 1,
      updatedAt: 10,
      updatedBy: "2",
      source: "puppeteer",
      status: "active",
      payload: { enabled: true }
    });
    assert.equal(record.controlId, id);
    assert.equal(record.enabled, true);
  }

  const controlStateSource = read("Core/Control-State.js");
  for (const id of OLD_CONTROLS) {
    assert.equal(controlStateSource.includes('"' + id + '"'), false,
      "Control-State has no removed control id: " + id);
  }
  assert.equal(Controls.classifyCommand("insert-control.set", { controlId: "bad id!" }), null);
  assert.equal(Controls.commandForControl("bad id!", "set"), null);
});

test("Puppet-Core fallback wiring recognises the new controls and parses cleanly", () => {
  const source = read("Core/Puppet-Core.js");
  assert.doesNotThrow(() => new vm.Script(source, { filename: "Core/Puppet-Core.js" }));
  assert.ok(source.includes("function effectiveEnabled(controlId, payload, action)"));
  for (const id of NEW_CONTROLS) {
    assert.ok(source.includes('controlId === "' + id + '"'),
      "Puppet-Core effectiveEnabled fallback includes " + id);
  }
  for (const id of OLD_CONTROLS) {
    assert.equal(source.includes('"' + id + '"'), false,
      "Puppet-Core has no removed control id: " + id);
  }
});

test("activity log labels the new controls and never labels the removed ones", () => {
  const Log = loadCore("Core/Activity-Log.js").PuppetClientActivityLog;
  assert.ok(Log && typeof Log.controlLabel === "function");
  assert.equal(Log.controlLabel("input-scrambler.set"), "Input Scrambler");
  assert.equal(Log.controlLabel("input-scrambler.clear"), "Input Scrambler");
  assert.equal(Log.controlLabel("chat-scrambler.set"), "Chat Scrambler");
  assert.equal(Log.controlLabel("chat-scrambler.get"), "Chat Scrambler");
  assert.equal(Log.controlLabel("text-pulses.set"), "Text Pulses");
  assert.equal(Log.controlLabel("text-pulses.clear"), "Text Pulses");

  assert.equal(Log.controlLabel("distortion.set"), "Distortion");
  assert.equal(Log.controlLabel("tunnel-vision.set"), "Tunnel Vision");
  assert.equal(Log.controlLabel("luck.set"), "Luck");
  assert.equal(Log.controlLabel("sedate.set"), "Sedate");
  assert.equal(Log.controlLabel("blindness.set"), "Blindness");
  assert.equal(Log.controlLabel("type.set"), "Type");
  assert.equal(Log.controlLabel("words.set"), "Words");
  assert.equal(Log.controlLabel("textOverlay.watermark.set"), "Screen Watermark");
  assert.equal(Log.controlLabel("unknown.command"), "Control");

  for (const id of OLD_CONTROLS) {
    assert.equal(Log.controlLabel(id + ".set"), "Control",
      "removed control falls back to the generic label: " + id);
  }
});

test("catalogue exposes the new controls and keeps wanted controls intact", () => {
  const catalogue = loadCore("Core/Control-Catalogue.js").PuppetClientControlCatalogue;
  assert.ok(Array.isArray(catalogue));
  assert.equal(Object.isFrozen(catalogue), true);
  const ids = catalogue.map(entry => entry.id);
  assert.equal(new Set(ids).size, ids.length, "catalogue ids are unique");

  for (const id of ["speech-controls", "luck", "sedate", "blindness", "distortion",
    "tunnel-vision", "type", "words", "text-overlay", "orgasm-controller", "position-controller",
    "puppet-size"]) {
    assert.ok(ids.includes(id), "wanted control preserved: " + id);
  }
  for (const id of OLD_CONTROLS) {
    assert.equal(ids.includes(id), false, "removed control absent from catalogue: " + id);
  }

  const expected = {
    "input-scrambler": {
      title: "Input Scrambler",
      description: "Randomly replace typed chat letters based on a chance percentage.",
      keywords: ["input", "scrambler", "scramble", "typing", "keyboard", "chance",
        "probability", "random", "letters", "chat", "controls"]
    },
    "chat-scrambler": {
      title: "Chat Scrambler",
      description: "Scramble how chat messages look on the Puppet's screen only.",
      keywords: ["chat", "scrambler", "scramble", "message", "text", "display", "visual",
        "read", "glitch", "corrupt", "symbols"]
    },
    "text-pulses": {
      title: "Text Pulses",
      description: "Show random words and coloured pulses around the middle of the Puppet's screen.",
      keywords: ["text", "pulses", "pulse", "words", "sentences", "burst", "overlay",
        "screen", "colour", "color", "random", "timer"]
    }
  };
  for (const id of NEW_CONTROLS) {
    const entry = catalogue.find(item => item.id === id);
    assert.ok(entry, "new catalogue entry present: " + id);
    assert.equal(Object.isFrozen(entry), true);
    assert.equal(Object.isFrozen(entry.keywords), true);
    assert.equal(entry.title, expected[id].title);
    assert.equal(entry.description, expected[id].description);
    assert.deepEqual(plain(entry.keywords), expected[id].keywords);
  }

  const tunnelIndex = ids.indexOf("tunnel-vision");
  const inputIndex = ids.indexOf("input-scrambler");
  const chatIndex = ids.indexOf("chat-scrambler");
  const pulseIndex = ids.indexOf("text-pulses");
  const typeIndex = ids.indexOf("type");
  assert.ok(tunnelIndex < inputIndex && inputIndex < chatIndex &&
    chatIndex < pulseIndex && pulseIndex < typeIndex,
  "new controls sit after Tunnel Vision and before Type");
});

test("Focus Blur remains a Tunnel Vision style and never becomes a standalone control", () => {
  const shared = read("Features/Visual-Effects-Shared.js");
  const control = read("Features/Controls/Tunnel-Vision.js");
  const executor = read("Features/Executors/Tunnel-Vision.js");
  assert.ok(shared.includes("focus-blur"), "shared visual model keeps the Focus Blur view mode");
  assert.ok(shared.includes("focusBlurDefaults"), "shared visual model keeps Focus Blur defaults");
  assert.ok(control.includes("focus-blur") && control.includes("Focus Blur"),
    "Tunnel Vision control keeps the Focus Blur style switch");
  assert.ok(executor.includes("TUNNEL_VISION") || executor.includes("tunnel-vision"),
    "Tunnel Vision executor remains registered");
  assert.ok(shared.includes('"tunnel", "focus-blur"'), "Focus Blur stays inside the vision style list");

  for (const file of ["Core/Control-Catalogue.js", "Core/Control-State.js", "Core/Puppet-Core.js"]) {
    const source = read(file);
    assert.equal(/(?:controlId|\bid)\s*[:=]+\s*["']focus[-_ ]?blur["']/i.test(source), false,
      file + " must not define a standalone Focus Blur control id");
  }
  const catalogue = loadCore("Core/Control-Catalogue.js").PuppetClientControlCatalogue;
  assert.equal(catalogue.some(entry => /focus[-_ ]?blur/i.test(entry.id) || /focus blur/i.test(entry.title)),
    false, "Focus Blur has no separate catalogue card");
});

test("build configuration keeps the new bundles lazy and removes deleted feature modules", () => {
  const config = require("../scripts/build-config.js");
  const runtime2 = [...config.BUNDLES["dist/Puppet-Client.runtime-2.js"]];

  for (const file of REMOVED_FILES) {
    assert.equal(fs.existsSync(path.join(root, file)), false, "removed file is gone: " + file);
    assert.equal(runtime2.includes(file), false, "removed module is not bundled: " + file);
  }
  for (const file of [...NEW_SHARED, ...NEW_EXECUTORS, ...NEW_CONTROLS_FILES]) {
    assert.equal(fs.existsSync(path.join(root, file)), true, "new source exists: " + file);
  }

  for (const file of NEW_SHARED) {
    assert.ok(runtime2.includes(file), "shared model loads with runtime-2: " + file);
  }
  for (const file of NEW_EXECUTORS) {
    assert.ok(runtime2.includes(file), "executor loads with runtime-2: " + file);
  }
  for (let index = 0; index < NEW_SHARED.length; index += 1) {
    assert.ok(runtime2.indexOf(NEW_SHARED[index]) < runtime2.indexOf(NEW_EXECUTORS[index]),
      NEW_SHARED[index] + " loads before its executor");
  }
  for (const oldModule of [
    "Features/Input-Hook-Shared.js",
    "Features/Attention-Spotlight-Shared.js",
    "Features/Key-Confusion-Shared.js",
    "Features/Input-Delay-Shared.js",
    "Features/Executors/Attention-Spotlight.js",
    "Features/Executors/Key-Confusion.js",
    "Features/Executors/Input-Delay.js"
  ]) {
    assert.equal(runtime2.includes(oldModule), false, "old module no longer loads: " + oldModule);
  }

  for (const id of OLD_CONTROLS) {
    assert.equal(Object.prototype.hasOwnProperty.call(config.CONTROL_BUNDLES, id), false,
      "removed control has no bundle: " + id);
    assert.equal(config.ALLOWED_BUNDLES.some(bundle => bundle.includes(id)), false,
      "removed control bundle is not allowed: " + id);
  }
  for (let index = 0; index < NEW_CONTROLS.length; index += 1) {
    const id = NEW_CONTROLS[index];
    const bundlePath = config.CONTROL_BUNDLES[id];
    assert.equal(bundlePath, "dist/Puppet-Client.control-" + id + ".js");
    assert.equal(config.OPTIONAL_BUNDLES.includes(bundlePath), true, id + " control bundle stays lazy");
    assert.equal(config.REQUIRED_BUNDLES.includes(bundlePath), false, id + " control bundle is not eager");
    const sources = [...config.BUNDLES[bundlePath]];
    assert.equal(sources.length, 1, id + " control bundle contains only its workspace");
    assert.equal(sources[0], NEW_CONTROLS_FILES[index]);
    assert.equal(sources.includes("Features/Visual-Effects-UI.js"), false,
      id + " reuses the shared UI helper from runtime-2");
    assert.equal(sources.some(file => NEW_SHARED.includes(file)), false,
      id + " reads its shared model from runtime-2");
  }
  assert.doesNotThrow(() => config.validateBuildConfig());
});

test("Core, UI and Features source files contain no removed feature references", () => {
  const files = [
    ...listFiles(path.join(root, "Core")),
    ...listFiles(path.join(root, "UI")),
    ...listFiles(path.join(root, "Features"))
  ];
  const offenders = [];
  for (const file of files) {
    const source = fs.readFileSync(file, "utf8");
    const match = REMOVED_REFERENCE.exec(source);
    if (match) offenders.push(path.relative(root, file) + " contains " + JSON.stringify(match[0]));
  }
  assert.deepEqual(offenders, [], "no obsolete feature references remain in runtime source");
});

test("wanted visual features keep their central layer usage and cleanup", () => {
  const layers = loadCore("Core/Layers.js").PuppetClientLayers;
  const files = {
    "Features/Executors/Blindness.js": "Blindness",
    "Features/Executors/Distortion.js": "Distortion",
    "Features/Executors/Tunnel-Vision.js": "Tunnel Vision",
    "Features/Executors/Text-Overlay.js": "Text Overlay",
    "Features/Executors/Type.js": "Type"
  };
  for (const [file, label] of Object.entries(files)) {
    assert.equal(fs.existsSync(path.join(root, file)), true, label + " executor exists");
    assert.ok(read(file).includes("PuppetClientLayers"), label + " executor uses the central layer table");
  }
  assert.ok(layers.DISTORTION < layers.TUNNEL_VISION && layers.TUNNEL_VISION < layers.BLINDNESS);
});
