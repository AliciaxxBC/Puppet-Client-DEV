"use strict";

// Focused core integration coverage for Attention Spotlight, Key Confusion,
// Input Delay and the Tunnel Vision Focus Blur invariant.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const root = path.resolve(__dirname, "..");
const read = relative => fs.readFileSync(path.join(root, relative), "utf8");

const layersSource = read("Core/Layers.js");
const controlStateSource = read("Core/Control-State.js");
const activityLogSource = read("Core/Activity-Log.js");
const puppetCoreSource = read("Core/Puppet-Core.js");
const catalogueSource = read("Core/Control-Catalogue.js");

function loadModule(relative, source) {
  const window = { console };
  const context = vm.createContext({ window, console });
  vm.runInContext(source, context, { filename: relative });
  return window;
}

function loadLayers() {
  return loadModule("Core/Layers.js", layersSource).PuppetClientLayers;
}

function loadControls() {
  return loadModule("Core/Control-State.js", controlStateSource).PuppetClientControls;
}

function loadActivityLog() {
  return loadModule("Core/Activity-Log.js", activityLogSource).PuppetClientActivityLog;
}

const NEW_CONTROLS = ["attention-spotlight", "key-confusion", "input-delay"];

test("core layer protocol adds click-through Attention Spotlight between Distortion and Tunnel Vision", () => {
  const layers = loadLayers();
  assert.ok(layers);
  assert.equal(Object.isFrozen(layers), true);
  assert.equal(layers.SPOTLIGHT, 2147482900);
  assert.ok(layers.GAME < layers.DISTORTION);
  assert.ok(layers.DISTORTION < layers.SPOTLIGHT);
  assert.ok(layers.SPOTLIGHT < layers.TUNNEL_VISION);
  assert.ok(layers.TUNNEL_VISION < layers.BLINDNESS);
  assert.ok(layers.BLINDNESS < layers.WORDS);
  assert.ok(layers.WORDS < layers.WATERMARK);
  assert.ok(layers.WATERMARK < layers.PANEL);
  assert.ok(layers.PANEL < layers.TEXT_OVERLAY);
  assert.ok(layers.TEXT_OVERLAY < layers.POPUP);
  assert.ok(layers.POPUP <= layers.TYPE_OVERLAY);
  assert.ok(layers.TYPE_OVERLAY <= layers.ERROR_BADGE);
});

test("control state recognises the three standalone controls and preserves existing effectiveEnabled rules", () => {
  const Controls = loadControls();
  assert.ok(Controls);

  for (const id of NEW_CONTROLS) {
    assert.equal(Controls.effectiveEnabled(id, { enabled: true }, "set"), true, id + " enabled set");
    assert.equal(Controls.effectiveEnabled(id, { enabled: false }, "set"), false, id + " disabled set");
    assert.equal(Controls.effectiveEnabled(id, { enabled: true }, "clear"), false, id + " clear wins");
    assert.equal(Controls.effectiveEnabled(id, {}, "set"), false, id + " missing enabled is inactive");
    assert.equal(Controls.effectiveEnabled(id, null, "set"), false, id + " null payload is inactive");
  }

  // Existing controls keep their exact semantics.
  assert.equal(Controls.effectiveEnabled("distortion", { enabled: true }, "set"), true);
  assert.equal(Controls.effectiveEnabled("distortion", { enabled: false }, "set"), false);
  assert.equal(Controls.effectiveEnabled("tunnel-vision", { enabled: true }, "set"), true);
  assert.equal(Controls.effectiveEnabled("tunnel-vision", { enabled: false }, "set"), false);
  assert.equal(Controls.effectiveEnabled("blindness", { blurEnabled: true, blackoutEnabled: false }, "set"), true);
  assert.equal(Controls.effectiveEnabled("blindness", { blurEnabled: false, blackoutEnabled: false }, "set"), false);
  assert.equal(Controls.effectiveEnabled("blindness", { blurEnabled: true }, "clear"), false);
  assert.equal(Controls.effectiveEnabled("sedate", { blockCommunication: true }, "set"), true);
  assert.equal(Controls.effectiveEnabled("sedate", { blockCommunication: false }, "set"), false);
  assert.equal(Controls.effectiveEnabled("luck", { enabled: true }, "set"), true);
  assert.equal(Controls.effectiveEnabled("luck", { enabled: false }, "set"), false);
  assert.equal(Controls.effectiveEnabled("text-overlay", {
    enabled: false, overlays: [{ enabled: false }, { enabled: true }]
  }, "set"), true);
  assert.equal(Controls.effectiveEnabled("position-controller", { lockEnabled: true }, "set"), true);
  assert.equal(Controls.effectiveEnabled("position-controller", { lockEnabled: false }, "set"), false);
  assert.equal(Controls.effectiveEnabled("future-control", {}, "set"), true);
  assert.equal(Controls.effectiveEnabled("future-control", {}, "clear"), false);
});

test("new controls classify and address set, clear and get commands and create valid records", () => {
  const Controls = loadControls();
  for (const id of NEW_CONTROLS) {
    const setSpec = Controls.classifyCommand(id + ".set");
    assert.ok(setSpec, id + ".set classifies");
    assert.equal(setSpec.controlId, id);
    assert.equal(setSpec.action, "set");
    assert.equal(setSpec.command, id + ".set");
    assert.equal(setSpec.persistent, true);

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

    assert.equal(Controls.commandForControl(id, "set"), id + ".set");
    assert.equal(Controls.commandForControl(id, "clear"), id + ".clear");
    assert.equal(Controls.commandForControl(id, "get"), id + ".get");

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
  assert.equal(Controls.classifyCommand("insert-control.set", { controlId: "bad id!" }), null);
  assert.equal(Controls.commandForControl("bad id!", "set"), null);
});

test("activity log labels new control commands and keeps existing labels unchanged", () => {
  const Log = loadActivityLog();
  assert.ok(Log);
  assert.equal(Log.controlLabel("attention-spotlight.set"), "Attention Spotlight");
  assert.equal(Log.controlLabel("attention-spotlight.clear"), "Attention Spotlight");
  assert.equal(Log.controlLabel("key-confusion.set"), "Key Confusion");
  assert.equal(Log.controlLabel("key-confusion.get"), "Key Confusion");
  assert.equal(Log.controlLabel("input-delay.set"), "Input Delay");
  assert.equal(Log.controlLabel("input-delay.clear"), "Input Delay");
  assert.equal(Log.controlLabel("distortion.set"), "Distortion");
  assert.equal(Log.controlLabel("tunnel-vision.set"), "Tunnel Vision");
  assert.equal(Log.controlLabel("luck.set"), "Luck");
  assert.equal(Log.controlLabel("sedate.set"), "Sedate");
  assert.equal(Log.controlLabel("blindness.set"), "Blindness");
  assert.equal(Log.controlLabel("type.set"), "Type");
  assert.equal(Log.controlLabel("words.set"), "Words");
  assert.equal(Log.controlLabel("textOverlay.watermark.set"), "Screen Watermark");
  assert.equal(Log.controlLabel("unknown.command"), "Control");
});

test("Key Confusion replacements bypass Input Delay by design while unmapped keys stay delayable", () => {
  const window = { console };
  const context = vm.createContext({ window, console });
  vm.runInContext(read("Features/Input-Hook-Shared.js"), context, { filename: "Features/Input-Hook-Shared.js" });
  vm.runInContext(read("Features/Key-Confusion-Shared.js"), context, { filename: "Features/Key-Confusion-Shared.js" });
  vm.runInContext(read("Features/Input-Delay-Shared.js"), context, { filename: "Features/Input-Delay-Shared.js" });
  const input = window.PuppetClientInputShared;
  const kc = window.PuppetClientKeyConfusionShared;
  assert.ok(input && kc);

  const buildConfig = read("scripts/build-config.js");
  const kcIndex = buildConfig.indexOf('"Features/Executors/Key-Confusion.js"');
  const idIndex = buildConfig.indexOf('"Features/Executors/Input-Delay.js"');
  assert.ok(kcIndex > 0 && idIndex > kcIndex, "Key Confusion executor registers before Input Delay");

  const resolved = kc.resolveCode({
    enabled: true,
    mappings: [{ id: "m1", from: "ArrowLeft", to: "ArrowRight", enabled: true }]
  }, "ArrowLeft");
  assert.equal(resolved, "ArrowRight");
  const replacement = input.createKeyboardEvent("keydown", resolved, {});
  assert.equal(input.isSyntheticEvent(replacement), true);
  assert.equal(input.shouldPassThrough(replacement, { keyboard: true }), true,
    "Key Confusion replacement is not delayed or remapped again");

  const physical = { type: "keydown", code: "KeyW", key: "w", target: null, defaultPrevented: false };
  assert.equal(input.shouldPassThrough(physical, { keyboard: true }), false,
    "unmapped movement key remains eligible for Input Delay");
});

test("Puppet-Core fallback wiring recognises new controls and Focus Blur stays inside Tunnel Vision", () => {
  assert.doesNotThrow(() => new vm.Script(puppetCoreSource, { filename: "Core/Puppet-Core.js" }));
  assert.ok(puppetCoreSource.includes("function effectiveEnabled(controlId, payload, action)"));
  for (const id of NEW_CONTROLS) {
    assert.ok(puppetCoreSource.includes('controlId === "' + id + '"'),
      "Puppet-Core effectiveEnabled fallback includes " + id);
    assert.ok(controlStateSource.includes('controlId === "' + id + '"'),
      "Control-State effectiveEnabled includes " + id);
  }

  const catalogueIds = [...catalogueSource.matchAll(/\bid\s*:\s*["']([^"']+)["']/g)]
    .map(match => match[1]);
  assert.equal(catalogueIds.some(id => /focus[-_ ]?blur/i.test(id)), false,
    "Focus Blur must not be registered as a standalone control");
  for (const file of ["Core/Control-Catalogue.js", "Core/Control-State.js", "Core/Puppet-Core.js"]) {
    const source = read(file);
    assert.equal(/(?:controlId|\bid)\s*[:=]+\s*["']focus[-_ ]?blur["']/i.test(source), false,
      file + " must not define a standalone Focus Blur control id");
  }
});
