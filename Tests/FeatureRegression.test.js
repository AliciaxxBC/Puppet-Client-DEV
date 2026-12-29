"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const root = path.resolve(__dirname, "..");
const config = require("../scripts/build-config.js");
const composerSource = fs.readFileSync(path.join(root, "Core/Puppet-Features.js"), "utf8");

const EXECUTORS = [
  ["Features/Executors/Luck.js", "luck"],
  ["Features/Executors/Sedate.js", "sedate"],
  ["Features/Executors/Blindness.js", "blindness"],
  ["Features/Executors/Distortion.js", "distortion"],
  ["Features/Executors/Tunnel-Vision.js", "tunnel-vision"],
  ["Features/Executors/Input-Scrambler.js", "input-scrambler"],
  ["Features/Executors/Chat-Scrambler.js", "chat-scrambler"],
  ["Features/Executors/Text-Pulses.js", "text-pulses"],
  ["Features/Executors/Type.js", "type"],
  ["Features/Executors/Words.js", "words"],
  ["Features/Executors/Speech-Controls.js", "speech-controls"],
  ["Features/Executors/Text-Overlay.js", "text-overlay"],
  ["Features/Executors/Position-Controller.js", "position-controller"],
  ["Features/Executors/Interface-Control.js", "interface-control"],
  ["Features/Executors/Perception.js", "perception"],
  ["Features/Executors/Puppet-Size.js", "puppet-size"],
  ["Features/Executors/Tarot-Cards.js", "tarot-cards"]
];

const CONTROLS = [
  ["Features/Controls/Luck.js", "luck", "Luck"],
  ["Features/Controls/Sedate.js", "sedate", "Sedate"],
  ["Features/Controls/Blindness.js", "blindness", "Blindness"],
  ["Features/Controls/Distortion.js", "distortion", "Distortion"],
  ["Features/Controls/Tunnel-Vision.js", "tunnel-vision", "Tunnel Vision"],
  ["Features/Controls/Input-Scrambler.js", "input-scrambler", "Input Scrambler"],
  ["Features/Controls/Chat-Scrambler.js", "chat-scrambler", "Chat Scrambler"],
  ["Features/Controls/Text-Pulses.js", "text-pulses", "Text Pulses"],
  ["Features/Controls/Type.js", "type", "Type"],
  ["Features/Controls/Words.js", "words", "Words"],
  ["Features/Controls/Speech-Controls.js", "speech-controls", "Speech Controls"],
  ["Features/Controls/Text-Overlay.js", "text-overlay", "Text Overlay"],
  ["Features/Controls/Position-Controller.js", "position-controller", "Position Controller"],
  ["Features/Controls/Interface-Control.js", "interface-control", "Interface Control"],
  ["Features/Controls/Perception.js", "perception", "Perception"],
  ["Features/Controls/Puppet-Size.js", "puppet-size", "Puppet Size"],
  ["Features/Controls/Tarot-Cards.js", "tarot-cards", "Tarot Cards"]
];

test("every built feature module exists and is covered by a regression test file", () => {
  for (const [file] of [...EXECUTORS, ...CONTROLS]) {
    assert.equal(fs.existsSync(path.join(root, file)), true, "missing feature module " + file);
  }
  for (const file of Object.values(config.BUNDLES).flat()) {
    assert.equal(fs.existsSync(path.join(root, file)), true, "missing configured source " + file);
  }
  const testFiles = fs.readdirSync(path.join(root, "Tests")).filter(name => name.endsWith(".test.js"));
  for (const name of ["Bond-Engine", "Loader", "Build", "Compatibility", "Contracts", "Migration", "Protocol", "Health", "FeatureRegression", "ControlState", "ControlPersistence", "ControlSync", "SpeechControls", "SpeechRules", "SpeakingEnforcement", "TextOverlay", "ActivityLog", "Logs-UI", "UI", "Connectivity", "Persistence", "Session-Reconcile", "Core-DomBlock", "Layers", "FeatureInstaller", "Words", "PositionController", "PositionUI", "PositionIntegration", "VisualEffects", "InputScrambler", "ChatScrambler", "TextPulses", "InteractionUI", "InteractionCore", "PuppetSize", "PuppetSizeUI", "PuppetSizeMultiplayer", "TarotCards", "TarotCardsCore", "TarotCardsLifecycle", "TarotCardsUI", "TarotCardsPerformance", "TarotCardsControls"]) {
    assert.ok(testFiles.includes(name + ".test.js"), "missing regression test " + name);
  }
});

test("feature modules do not throw when loaded without game globals or the panel", () => {
  for (const [file] of [...EXECUTORS, ...CONTROLS]) {
    const window = { console: { info() {}, warn() {}, error() {} } };
    window.window = window;
    const context = vm.createContext({ window, console: window.console });
    assert.doesNotThrow(() => {
      vm.runInContext(fs.readFileSync(path.join(root, file), "utf8"), context, { filename: file });
    }, file + " must fail soft when optional runtime services are unavailable");
  }
});

test("a missing SDK dependency fails only the affected executor inside the composer", () => {
  for (const [file, id] of EXECUTORS) {
    const window = {
      console: { info() {}, warn() {}, error() {} },
      setTimeout,
      clearTimeout
    };
    window.window = window;
    const context = vm.createContext({ window, console: window.console, setTimeout, clearTimeout });
    vm.runInContext(composerSource, context, { filename: "Core/Puppet-Features.js" });
    vm.runInContext(fs.readFileSync(path.join(root, file), "utf8"), context, { filename: file });
    const puppet = { registerCommand: () => () => {} };
    let results = [];
    assert.doesNotThrow(() => { results = window.PuppetClientPuppetFeatures.compose(puppet); }, file);
    const needsMissingDependency = ["luck", "sedate", "words", "speech-controls", "text-overlay", "distortion", "tunnel-vision", "interface-control", "puppet-size", "tarot-cards"].includes(id);
    if (needsMissingDependency) {
      if (results.length) {
        assert.equal(results[0].id, id);
        assert.equal(results[0].installed, false, id + " must not report installed without its essential dependency");
      }
    } else if (results.length) {
      assert.equal(results[0].installed, true, id + " only uses DOM capabilities lazily and can register");
    }
  }
});

test("all registered feature controls preserve their catalogue ids and registration", () => {
  const registrations = [];
  for (const [file, id, title] of CONTROLS) {
    const window = {
      console: { info() {}, warn() {}, error() {} },
      PuppetClientControlPanel: {
        registerControl(definition) {
          registrations.push(definition);
          return () => {};
        }
      }
    };
    window.window = window;
    const context = vm.createContext({ window, console: window.console });
    if (file.endsWith("Speech-Controls.js")) {
      vm.runInContext(fs.readFileSync(path.join(root, "Features/Speech-Rules.js"), "utf8"), context, { filename: "Features/Speech-Rules.js" });
    }
    if (file.endsWith("Text-Overlay.js")) {
      vm.runInContext(fs.readFileSync(path.join(root, "Features/Text-Overlay-Shared.js"), "utf8"), context, { filename: "Features/Text-Overlay-Shared.js" });
    }
    if (file.endsWith("Position-Controller.js")) {
      vm.runInContext(fs.readFileSync(path.join(root, "Features/Position-Controller-Shared.js"), "utf8"), context, { filename: "Features/Position-Controller-Shared.js" });
      if (file.startsWith("Features/Controls/")) {
        vm.runInContext(fs.readFileSync(path.join(root, "Features/Position-Icons.js"), "utf8"), context, { filename: "Features/Position-Icons.js" });
      }
    }
    if (file.endsWith("Controls/Distortion.js") || file.endsWith("Controls/Tunnel-Vision.js") ||
        file.endsWith("Controls/Input-Scrambler.js") || file.endsWith("Controls/Chat-Scrambler.js") ||
        file.endsWith("Controls/Text-Pulses.js") ||
        file.endsWith("Controls/Interface-Control.js") ||
        file.endsWith("Controls/Perception.js") ||
        file.endsWith("Controls/Puppet-Size.js")) {
      window.document = window.document || {
        createElement() {
          return { style: {}, className: "", id: "", textContent: "", children: [], setAttribute() {}, append() {}, appendChild() {}, remove() {}, addEventListener() {}, removeEventListener() {} };
        },
        head: { appendChild() {} },
        documentElement: { appendChild() {} },
        getElementById() { return null; }
      };
      vm.runInContext(fs.readFileSync(path.join(root, "Features/Visual-Effects-Shared.js"), "utf8"), context, { filename: "Features/Visual-Effects-Shared.js" });
      vm.runInContext(fs.readFileSync(path.join(root, "Features/Visual-Effects-UI.js"), "utf8"), context, { filename: "Features/Visual-Effects-UI.js" });
      vm.runInContext(fs.readFileSync(path.join(root, "Features/Input-Scrambler-Shared.js"), "utf8"), context, { filename: "Features/Input-Scrambler-Shared.js" });
      vm.runInContext(fs.readFileSync(path.join(root, "Features/Chat-Scrambler-Shared.js"), "utf8"), context, { filename: "Features/Chat-Scrambler-Shared.js" });
      vm.runInContext(fs.readFileSync(path.join(root, "Features/Text-Pulses-Shared.js"), "utf8"), context, { filename: "Features/Text-Pulses-Shared.js" });
      vm.runInContext(fs.readFileSync(path.join(root, "Features/Interface-Control-Shared.js"), "utf8"), context, { filename: "Features/Interface-Control-Shared.js" });
      vm.runInContext(fs.readFileSync(path.join(root, "Features/Perception-Shared.js"), "utf8"), context, { filename: "Features/Perception-Shared.js" });
      vm.runInContext(fs.readFileSync(path.join(root, "Features/Puppet-Size-Shared.js"), "utf8"), context, { filename: "Features/Puppet-Size-Shared.js" });
    }
    vm.runInContext(fs.readFileSync(path.join(root, file), "utf8"), context, { filename: file });
    assert.equal(registrations.length > 0, true, file + " did not register a control");
    const definition = registrations.find(item => item.id === id);
    assert.ok(definition, file + " did not register control id " + id);
    assert.equal(definition.title, title);
    assert.equal(typeof definition.mount, "function");
  }
});

test("feature status transitions stop cleanly when a composer is stopped", () => {
  const compatSource = fs.readFileSync(path.join(root, "Core/Compatibility.js"), "utf8");
  const blindnessSource = fs.readFileSync(path.join(root, "Features/Executors/Blindness.js"), "utf8");
  const window = {
    console: { info() {}, warn() {}, error() {} },
    setTimeout,
    clearTimeout,
    innerWidth: 1000,
    innerHeight: 800,
    addEventListener() {},
    removeEventListener() {},
    document: {
      createElement() { return { style: {}, remove() {}, id: "" }; },
      documentElement: { append() {} }
    }
  };
  window.window = window;
  const context = vm.createContext({ window, console: window.console, setTimeout, clearTimeout });
  vm.runInContext(compatSource, context, { filename: "Core/Compatibility.js" });
  vm.runInContext(composerSource, context, { filename: "Core/Puppet-Features.js" });
  vm.runInContext(blindnessSource, context, { filename: "Features/Executors/Blindness.js" });
  const puppet = { registerCommand: () => () => {} };
  const results = window.PuppetClientPuppetFeatures.compose(puppet);
  assert.equal(results[0].installed, true);
  assert.equal(window.PuppetClientCompat.getFeatureStatuses()["puppet:blindness"].state, "active");
  window.PuppetClientPuppetFeatures.stop();
  assert.equal(window.PuppetClientCompat.getFeatureStatuses()["puppet:blindness"].state, "stopped");
  assert.equal(window.PuppetClientCompat.getFeatureStatuses()["puppet:blindness"].previousState, "active");
});
