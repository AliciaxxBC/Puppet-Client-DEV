"use strict";

// Feature coverage checks for Pinned Mini Controls: every catalogue control
// registers a useful mini definition, optional globals stay guarded and the
// real command names remain wired per feature.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const config = require("../scripts/build-config.js");

const root = path.resolve(__dirname, "..");
const read = relative => fs.readFileSync(path.join(root, relative), "utf8");
const silentConsole = { info() {}, warn() {}, error() {}, log() {} };

const FEATURES = [
  { id: "speech-controls", file: "Features/Controls/Speech-Controls.js", commands: ["speech-controls.set"] },
  { id: "luck", file: "Features/Controls/Luck.js", commands: ["luck.set"] },
  { id: "sedate", file: "Features/Controls/Sedate.js", commands: ["sedate.set"] },
  { id: "blindness", file: "Features/Controls/Blindness.js", commands: ["blindness.set"] },
  { id: "distortion", file: "Features/Controls/Distortion.js", commands: ["distortion.set"] },
  { id: "tunnel-vision", file: "Features/Controls/Tunnel-Vision.js", commands: ["tunnel-vision.set"] },
  { id: "input-scrambler", file: "Features/Controls/Input-Scrambler.js", commands: ["const CONTROL_ID = SHARED.CONTROL_ID", "const COMMAND_SET = CONTROL_ID + \".set\""] },
  { id: "chat-scrambler", file: "Features/Controls/Chat-Scrambler.js", commands: ["chat-scrambler.set"] },
  { id: "text-pulses", file: "Features/Controls/Text-Pulses.js", commands: ["text-pulses.set"] },
  { id: "type", file: "Features/Controls/Type.js", commands: ["type.set", "type.clear"] },
  { id: "words", file: "Features/Controls/Words.js", commands: ["words.set", "words.clear"] },
  { id: "text-overlay", file: "Features/Controls/Text-Overlay.js", commands: ["textOverlay.set", "textOverlay.clear", "textOverlay.watermark.set"] },
  { id: "orgasm-controller", file: "Features/Controls/Orgasm-Controller.js", commands: ["orgasmController.set", "orgasmController.get"] },
  { id: "position-controller", file: "Features/Controls/Position-Controller.js", commands: ["positionController.set", "positionController.get"] },
  { id: "interface-control", file: "Features/Controls/Interface-Control.js", commands: ["interface-control.set"] },
  { id: "perception", file: "Features/Controls/Perception.js", commands: ["perception.set"] },
  { id: "puppet-size", file: "Features/Controls/Puppet-Size.js", commands: ["puppetSize.set", "puppetSize.get"] },
  { id: "tarot-cards", file: "Features/Controls/Tarot-Cards.js", commands: ["tarot-cards.set", "tarot-cards.clear"] }
];

const WIDGET_TYPES = new Set(["toggle", "range", "select", "segmented", "number", "text", "button"]);
const EXTRA_WINDOW_IDS = ["text-overlay-watermark"];

function stubDocument() {
  return {
    createElement() {
      return {
        style: {}, className: "", id: "", textContent: "", children: [], dataset: {},
        setAttribute() {}, removeAttribute() {}, getAttribute() { return null; },
        append() {}, appendChild() {}, remove() {}, removeChild() {},
        addEventListener() {}, removeEventListener() {}
      };
    },
    head: { appendChild() {} },
    body: { appendChild() {} },
    documentElement: { appendChild() {} },
    getElementById() { return null; }
  };
}

function loadDeps(context, window, file) {
  const load = relative => vm.runInContext(read(relative), context, { filename: relative });
  if (file.endsWith("Speech-Controls.js")) load("Features/Speech-Rules.js");
  if (file.endsWith("Controls/Orgasm-Controller.js")) load("Features/Orgasm-Controller-Shared.js");
  if (file.endsWith("Position-Controller.js")) {
    load("Features/Position-Controller-Shared.js");
    load("Features/Position-Icons.js");
  }
  if (file.endsWith("Text-Overlay.js")) load("Features/Text-Overlay-Shared.js");
  if (file.endsWith("Controls/Tarot-Cards.js")) {
    load("Features/Tarot-Cards-Shared.js");
  }
  if ([
    "Distortion.js", "Tunnel-Vision.js", "Input-Scrambler.js", "Chat-Scrambler.js",
    "Text-Pulses.js", "Interface-Control.js", "Perception.js", "Puppet-Size.js", "Tarot-Cards.js"
  ].some(name => file.endsWith("Controls/" + name))) {
    window.document = window.document || stubDocument();
    for (const relative of [
      "Features/Visual-Effects-Shared.js",
      "Features/Visual-Effects-UI.js",
      "Features/Input-Scrambler-Shared.js",
      "Features/Chat-Scrambler-Shared.js",
      "Features/Text-Pulses-Shared.js",
      "Features/Interface-Control-Shared.js",
      "Features/Perception-Shared.js",
      "Features/Puppet-Size-Shared.js"
    ]) load(relative);
  }
}

function validateMini(label, mini) {
  assert.ok(mini && typeof mini === "object", label + " has a mini definition");
  const hasCustom = typeof mini.custom === "function";
  const hasControls = Array.isArray(mini.controls) && mini.controls.length > 0;
  assert.ok(hasCustom || hasControls, label + " mini exposes controls or a custom renderer");
  if (hasControls) {
    for (const descriptor of mini.controls) {
      assert.ok(descriptor && typeof descriptor === "object", label + " widget is an object");
      assert.equal(WIDGET_TYPES.has(descriptor.type), true, label + " uses a known widget type: " + descriptor.type);
      if (descriptor.type !== "button") {
        assert.equal(typeof descriptor.label, "string", label + " widget has a label");
        assert.ok(descriptor.label.length > 0, label + " widget label is non-empty");
      } else {
        assert.equal(typeof descriptor.onClick, "function", label + " button provides onClick");
      }
    }
  }
  if (mini.read !== undefined) assert.equal(typeof mini.read, "function", label + " read is a function");
  if (mini.apply !== undefined) assert.equal(typeof mini.apply, "function", label + " apply is a function");
  if (mini.normalise !== undefined) assert.equal(typeof mini.normalise, "function", label + " normalise is a function");
  if (mini.width !== undefined) assert.equal(Number.isFinite(mini.width), true, label + " width is numeric");
  const functions = [];
  for (const key of ["read", "normalise", "apply", "custom"]) {
    if (typeof mini[key] === "function") functions.push([key, mini[key]]);
  }
  for (const descriptor of Array.isArray(mini.controls) ? mini.controls : []) {
    for (const key of ["onClick", "when", "disabled", "get", "set", "format"]) {
      if (typeof descriptor[key] === "function") functions.push([descriptor.type + "." + key, descriptor[key]]);
    }
  }
  for (const [name, fn] of functions) {
    const source = String(fn);
    assert.equal(/\binnerHTML\b/.test(source), false, label + " " + name + " does not use innerHTML");
    assert.equal(/\beval\s*\(/.test(source), false, label + " " + name + " does not use eval");
    assert.equal(source.includes("new Function"), false, label + " " + name + " does not use new Function");
  }
}

test("the catalogue and control bundles match the eighteen covered features", () => {
  const window = { console: silentConsole };
  window.window = window;
  const context = vm.createContext({ window, console: silentConsole });
  vm.runInContext(read("Core/Control-Catalogue.js"), context, { filename: "Core/Control-Catalogue.js" });
  const catalogue = window.PuppetClientControlCatalogue;
  assert.equal(Array.isArray(catalogue), true);
  assert.deepEqual(Array.from(catalogue, entry => String(entry.id)), FEATURES.map(item => item.id));
  for (const feature of FEATURES) {
    assert.ok(config.CONTROL_BUNDLES[feature.id], "control bundle exists for " + feature.id);
    const bundlePath = config.CONTROL_BUNDLES[feature.id];
    assert.equal(config.OPTIONAL_BUNDLES.includes(bundlePath), true, feature.id + " bundle stays lazy");
    assert.equal(config.REQUIRED_BUNDLES.includes(bundlePath), false, feature.id + " bundle is not eager");
    assert.equal(config.BUNDLES[bundlePath].includes(feature.file), true, feature.id + " bundle contains its workspace");
  }
});

test("all eighteen workspaces register valid mini definitions plus the Watermark window", () => {
  const seen = new Set();
  for (const feature of FEATURES) {
    const registrations = [];
    const extra = [];
    const window = {
      console: silentConsole,
      PuppetClientControlPanel: {
        registerControl(definition) {
          registrations.push(definition);
          return () => {};
        }
      },
      PuppetClientMiniControls: {
        registerMini(id, meta) { extra.push({ id, meta }); return true; }
      }
    };
    window.window = window;
    const context = vm.createContext({ window, console: silentConsole });
    loadDeps(context, window, feature.file);
    assert.doesNotThrow(() => {
      vm.runInContext(read(feature.file), context, { filename: feature.file });
    }, feature.file + " registers without throwing");
    const definition = registrations.find(item => item.id === feature.id);
    assert.ok(definition, feature.file + " registers its catalogue control");
    validateMini(feature.id, definition.mini);
    seen.add(definition.id);
    if (feature.id === "text-overlay") {
      const watermark = extra.find(item => item.id === "text-overlay-watermark");
      assert.ok(watermark, "Text Overlay registers the independent Watermark mini at module scope");
      assert.equal(watermark.meta.bundleId, "text-overlay", "Watermark restores through the Text Overlay bundle");
      assert.equal(watermark.meta.title, "Watermark");
      validateMini("text-overlay-watermark", watermark.meta.mini);
    }
  }
  assert.deepEqual([...seen].sort(), FEATURES.map(item => item.id).sort());
});

test("every workspace fails soft and keeps mini hooks guarded without mini globals", () => {
  for (const feature of FEATURES) {
    const registrations = [];
    const window = {
      console: silentConsole,
      PuppetClientControlPanel: {
        registerControl(definition) { registrations.push(definition); return () => {}; }
      }
    };
    window.window = window;
    const context = vm.createContext({ window, console: silentConsole });
    loadDeps(context, window, feature.file);
    assert.doesNotThrow(() => {
      vm.runInContext(read(feature.file), context, { filename: feature.file });
    }, feature.file + " loads without MiniShared/MiniControls globals");
    const definition = registrations.find(item => item.id === feature.id);
    assert.ok(definition, feature.file + " still registers its control without mini globals");
    assert.equal(typeof definition.mount, "function", feature.file + " still exposes its workspace mount");
  }
});

test("mini definitions reference real command pathways and optional globals use guards", () => {
  for (const feature of FEATURES) {
    const source = read(feature.file);
    assert.equal(/\bmini\s*:/.test(source), true, feature.file + " contains a mini definition");
    assert.match(source, /PuppetClientMiniShared/, feature.file + " connects to the shared mini state bus");
    assert.equal(/ROOT\.PuppetClientMini(?:Shared|Controls)\./.test(source), false,
      feature.file + " uses optional chaining for mini globals");
    for (const command of feature.commands) {
      assert.equal(source.includes(command), true, feature.file + " uses command " + command);
    }
  }
  assert.deepEqual(EXTRA_WINDOW_IDS, ["text-overlay-watermark"]);
});

test("new mini runtime modules are pure browser IIFEs with no network or DOM scan side effects", () => {
  const sources = [
    "Features/Mini-Controls-Shared.js",
    "Features/Mini-Controls-Drag.js",
    "Features/Mini-Controls-UI.js",
    "Features/Mini-Controls.js"
  ];
  for (const file of sources) {
    const source = read(file);
    assert.equal(/\b(?:fetch|XMLHttpRequest|WebSocket)\b/.test(source), false, file + " performs no network request");
    assert.equal(/\bquerySelector(?:All)?\b/.test(source), false, file + " performs no DOM scans");
    assert.equal(/\b(?:MutationObserver|ResizeObserver|setTimeout|setInterval)\b/.test(source), false,
      file + " uses no timers or observers");
    assert.equal(/\b(?:ExtensionSettings|ServerPlayerExtensionSettingsSync|localStorage)\b/.test(source), false,
      file + " stores state only through the account store adapter");
  }
});
