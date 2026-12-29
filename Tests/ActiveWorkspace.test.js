"use strict";

// Focused coverage for the Active workspace: feature discovery/activity rules,
// real quick-toggle action plans, live event synchronisation, the compact UI
// contract, navigation wiring and lightweight runtime guarantees.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const config = require("../scripts/build-config.js");

const root = path.resolve(__dirname, "..");
const read = relative => fs.readFileSync(path.join(root, relative), "utf8");
const silentConsole = { info() {}, warn() {}, error() {}, log() {} };
const clone = value => (value === undefined ? undefined : JSON.parse(JSON.stringify(value)));

const CATALOGUE_IDS = [
  "speech-controls", "luck", "sedate", "blindness", "distortion",
  "tunnel-vision", "input-scrambler", "chat-scrambler", "text-pulses",
  "type", "words", "text-overlay", "orgasm-controller",
  "position-controller", "interface-control", "perception", "puppet-size", "tarot-cards"
];
const activeFiles = [
  "Features/Active-Model.js",
  "Features/Active-Actions.js",
  "Features/Active-Sync.js",
  "UI/Active-Panel.js"
];

function loadModelEnv(catalogue) {
  const window = { console: silentConsole };
  window.window = window;
  const context = vm.createContext({ window, console: silentConsole });
  vm.runInContext(read("Core/Control-Catalogue.js"), context, { filename: "Core/Control-Catalogue.js" });
  if (catalogue !== undefined) window.PuppetClientControlCatalogue = catalogue;
  vm.runInContext(read("Features/Active-Model.js"), context, { filename: "Features/Active-Model.js" });
  return { window, context, model: window.PuppetClientActiveModel };
}

function loadActionsEnv(options = {}) {
  const window = { console: silentConsole };
  window.window = window;
  const context = vm.createContext({ window, console: silentConsole });
  vm.runInContext(read("Features/Mini-Controls-Shared.js"), context, { filename: "Features/Mini-Controls-Shared.js" });
  if (options.speechRules) {
    vm.runInContext(read("Features/Speech-Rules.js"), context, { filename: "Features/Speech-Rules.js" });
  }
  vm.runInContext(read("Features/Active-Actions.js"), context, { filename: "Features/Active-Actions.js" });
  return { window, context, shared: window.PuppetClientMiniShared, actions: window.PuppetClientActiveActions };
}

function peer(metadata = {}) {
  return { id: "2", label: "Puppet", bonded: true, metadata };
}
function snap(state = null, extras = {}) {
  return { peer: peer(), record: null, state, confirmedState: null, draft: null, ...extras };
}
function record(payload, enabled = true) {
  return { controlId: "test", enabled, payload, status: "confirmed", revision: 1 };
}

const SPEECH_DEFAULT = {
  blockedWords: [], replacements: [],
  shouting: { enabled: false, threshold: 60 },
  maxWords: { enabled: false, value: 10 },
  minWords: { enabled: false, value: 1 },
  maxCharsPerWord: { enabled: false, value: 12 }
};

test("Active model discovers every catalogue control plus independent Watermark, sorted and without removed features", () => {
  const { model } = loadModelEnv();
  const entries = clone(model.describe());
  assert.equal(entries.length, 19);
  assert.deepEqual(entries.map(entry => entry.id).filter(id => id !== "text-overlay-watermark").sort(), [...CATALOGUE_IDS].sort());
  for (const id of CATALOGUE_IDS) {
    const entry = entries.find(item => item.id === id);
    assert.ok(entry, "catalogue control is discovered: " + id);
    assert.equal(entry.workspaceId, id);
    assert.equal(entry.section, null);
    assert.ok(entry.title && entry.title.length > 0);
  }
  const watermark = entries.find(item => item.id === "text-overlay-watermark");
  assert.deepEqual(watermark, {
    id: "text-overlay-watermark", title: "Watermark",
    workspaceId: "text-overlay", section: "watermark"
  });
  const titles = entries.map(entry => entry.title);
  assert.deepEqual(titles, [...titles].sort((a, b) => a.localeCompare(b)), "rows are sorted by title");
  assert.equal(entries.some(entry => ["attention-spotlight", "input-delay", "key-confusion", "safemode"].includes(entry.id)), false,
    "removed features are never listed");
  assert.equal(new Set(entries.map(entry => entry.id)).size, entries.length, "no duplicate rows");
});

test("Active model discovery follows an arbitrary catalogue, tolerates malformed entries and derives Watermark from Text Overlay", () => {
  const { model } = loadModelEnv();
  const custom = clone(model.describe([
    { id: "zeta", title: "Zeta" },
    { id: "alpha", title: "Alpha" },
    { id: "alpha", title: "Duplicate" },
    { id: "bad id", title: "Invalid" },
    { id: "missing-title" },
    { id: "text-overlay", title: "Text Overlay" },
    null,
    "nope"
  ]));
  assert.deepEqual(custom.map(entry => entry.id), ["alpha", "text-overlay", "text-overlay-watermark", "zeta"]);
  assert.equal(custom[0].title, "Alpha", "first valid entry wins for duplicate ids");
  assert.deepEqual(custom[1], { id: "text-overlay", title: "Text Overlay", workspaceId: "text-overlay", section: null });
  const withoutOverlay = clone(model.describe([{ id: "future-control", title: "Future Control" }]));
  assert.deepEqual(withoutOverlay.map(entry => entry.id), ["future-control"], "Watermark is only derived when Text Overlay exists");
  assert.deepEqual(clone(model.describe([])), []);
  assert.equal(clone(model.describe("not an array")).length, 19, "a non-array argument falls back to the loaded catalogue");
});

test("Active model predicates cover Speech Controls, Luck, Sedate, Blindness and visual effects", () => {
  const { model } = loadModelEnv();
  const isActive = (id, snapshot) => model.isActive(id, snapshot);

  assert.equal(isActive("speech-controls", snap(null)), false);
  assert.equal(isActive("speech-controls", snap(SPEECH_DEFAULT)), false, "empty default speech rules are inactive");
  assert.equal(isActive("speech-controls", snap({ blockedWords: ["bad"] })), true);
  assert.equal(isActive("speech-controls", snap({ blockedWords: ["  "] })), false);
  assert.equal(isActive("speech-controls", snap({ replacements: [{ from: "a", to: "b" }] })), true);
  assert.equal(isActive("speech-controls", snap({ replacements: ["a:b"] })), true);
  assert.equal(isActive("speech-controls", snap({ replacements: [":bad"] })), false);
  for (const key of ["shouting", "maxWords", "minWords", "maxCharsPerWord"]) {
    const configValue = { ...SPEECH_DEFAULT, [key]: { ...SPEECH_DEFAULT[key], enabled: true } };
    assert.equal(isActive("speech-controls", snap(configValue)), true, key + " enabled rules are active");
  }
  assert.equal(isActive("speech-controls", snap({
    presets: { enabled: true, animal: "cat", intensity: "strong" }
  })), true, "enabled speech presets make Speech Controls active");
  assert.equal(isActive("speech-controls", snap({
    presets: { enabled: false, animal: "cat", intensity: "strong" }
  })), false, "a disabled preset selection does not activate Speech Controls");
  assert.equal(isActive("speech-controls", snap({ blockedWords: ["old"] }, { record: record({}, false) })), false,
    "an explicit clear record suppresses stale speech settings");
  assert.equal(isActive("speech-controls", snap(null, { record: record({ blockedWords: ["remote"] }) })), true);

  assert.equal(isActive("luck", snap({ enabled: true, luck: 10 })), true);
  assert.equal(isActive("luck", snap({ enabled: false, luck: 10 })), false);
  assert.equal(isActive("luck", snap({ enabled: true }, { record: record({}, false) })), false);

  assert.equal(isActive("sedate", snap({ blockSelfEscape: true })), true);
  assert.equal(isActive("sedate", snap({ blockTyingOthers: true })), true);
  assert.equal(isActive("sedate", snap({ blockCommunication: true })), true);
  assert.equal(isActive("sedate", snap({ blockSelfEscape: false, blockTyingOthers: false, blockCommunication: false })), false);

  assert.equal(isActive("blindness", snap({ blurEnabled: true })), true);
  assert.equal(isActive("blindness", snap({ blackoutEnabled: true })), true);
  assert.equal(isActive("blindness", snap({ blurEnabled: false, blackoutEnabled: false })), false);
  assert.equal(isActive("blindness", snap({ blurEnabled: true }, { record: record({}, false) })), false);

  for (const id of ["distortion", "tunnel-vision", "input-scrambler", "chat-scrambler", "text-pulses"]) {
    assert.equal(isActive(id, snap({ enabled: true })), true, id + " enabled state is active");
    assert.equal(isActive(id, snap({ enabled: false })), false, id + " disabled state is inactive");
    assert.equal(isActive(id, snap(null, { record: record({ enabled: false }) })), false);
  }
  assert.equal(isActive("distortion", snap(null, { record: record({}, true) })), true, "legacy enabled distortion record stays active");
  assert.equal(isActive("text-pulses", snap(null, { record: record({}, true) })), true, "legacy enabled pulse record stays active");
  assert.equal(isActive("tunnel-vision", snap(null, { record: record({}, true) })), false, "Tunnel Vision requires enabled state");
});

test("Active model predicates cover Type, Words, Text Overlay, Watermark, Orgasm, Position, Interface and Perception", () => {
  const { model } = loadModelEnv();
  const isActive = (id, snapshot) => model.isActive(id, snapshot);

  assert.equal(isActive("type", snap(null, { draft: { text: "say this" } })), false, "a saved typing draft is not an active task");
  assert.equal(isActive("type", snap(null, { record: record({ text: "say this" }, true) })), true);
  assert.equal(isActive("type", snap(null, { record: record({ text: "say this" }, false) })), false);

  assert.equal(isActive("words", snap(null, { draft: { limit: 50 } })), false, "a saved allowance draft is inactive");
  assert.equal(isActive("words", snap(null, { record: record({ limit: 50 }, true) })), true);
  assert.equal(isActive("words", snap(null, { record: record({ limit: 50 }, false) })), false);
  assert.equal(isActive("words", snap(null, { peer: peer({ words: { enabled: true } }) })), true, "live Words metadata is used when no record exists");
  assert.equal(isActive("words", snap(null, { peer: peer({ words: { enabled: true } }), record: record({ limit: 10 }, false) })), false,
    "a disabled requested record wins over stale metadata");

  assert.equal(isActive("text-overlay", snap({ overlays: [{ id: "a", enabled: false }, { id: "b", enabled: true }] })), true);
  assert.equal(isActive("text-overlay", snap({ overlays: [{ id: "a", enabled: false }] })), false);
  assert.equal(isActive("text-overlay", snap({ text: "legacy", enabled: true })), true);
  assert.equal(isActive("text-overlay", snap({ enabled: true }, { record: record({}, false) })), false);
  assert.equal(isActive("text-overlay", snap(null, { confirmedState: { overlays: [{ id: "c", enabled: true }] } })), true);

  assert.equal(isActive("text-overlay-watermark", snap({ enabled: true, text: "WM", opacity: 20 })), true);
  assert.equal(isActive("text-overlay-watermark", snap({ enabled: false, text: "WM", opacity: 20 })), false);
  assert.equal(isActive("text-overlay-watermark", snap({ enabled: true, text: "WM" }, { record: record({}, false) })), false);
  assert.equal(isActive("text-overlay-watermark", snap(null, { record: record({ enabled: true, opacity: 15 }) })), true);

  assert.equal(isActive("orgasm-controller", snap({ lockEnabled: true, permissionMode: "none", timer: {} })), true);
  assert.equal(isActive("orgasm-controller", snap({ lockEnabled: false, permissionMode: "none", timer: { enabled: true } })), true);
  assert.equal(isActive("orgasm-controller", snap({ lockEnabled: false, permissionMode: "ask-puppet", timer: {} })), true);
  assert.equal(isActive("orgasm-controller", snap({ lockEnabled: false, permissionMode: "puppet-asks", timer: {} })), true);
  assert.equal(isActive("orgasm-controller", snap({ lockEnabled: false, permissionMode: "none", timer: { enabled: false } })), false);
  assert.equal(isActive("orgasm-controller", snap(null, { peer: peer({ orgasmController: { lockEnabled: true } }) })), true);

  assert.equal(isActive("position-controller", snap({ lockEnabled: true, upperPose: "BaseUpper" })), true);
  assert.equal(isActive("position-controller", snap({ locked: true })), true);
  assert.equal(isActive("position-controller", snap({ upperPose: "Yoked", lowerPose: "Kneel", lockEnabled: false })), false,
    "a pose without Position Lock is not active");
  assert.equal(isActive("position-controller", snap(null, { peer: peer({ positionController: { locked: true } }) })), true);

  assert.equal(isActive("interface-control", snap({ blockLeaving: true })), true);
  assert.equal(isActive("interface-control", snap({ blockWardrobe: true })), true);
  assert.equal(isActive("interface-control", snap({ blockPlayerInteraction: true })), true);
  assert.equal(isActive("interface-control", snap({ blockSelf: true })), false, "Also Block Self alone is not an active restriction");
  assert.equal(isActive("interface-control", snap({ blockLeaving: false, blockWardrobe: false, blockPlayerInteraction: false })), false);

  assert.equal(isActive("perception", snap({ clothing: true, restraints: false })), true);
  assert.equal(isActive("perception", snap({ clothing: false, restraints: true })), true);
  assert.equal(isActive("perception", snap({ clothing: false, restraints: false })), false);

  assert.equal(isActive("puppet-size", snap({ adjustmentCm: -40, lockEnabled: true })), true);
  assert.equal(isActive("puppet-size", snap({ adjustmentCm: 0, lockEnabled: true })), true,
    "the size lock alone is active");
  assert.equal(isActive("puppet-size", snap({ adjustmentCm: -40, lockEnabled: false })), true,
    "an unlocked applied adjustment is active");
  assert.equal(isActive("puppet-size", snap({ adjustmentCm: 0, lockEnabled: false })), false);
  assert.equal(isActive("puppet-size", snap(null, {
    peer: peer({ puppetSize: { adjustmentCm: -40, lockEnabled: true, hookActive: true } })
  })), true, "live Puppet Size presence marks the row active");
  assert.equal(isActive("puppet-size", snap(null, {
    peer: peer({ puppetSize: { adjustmentCm: -40, lockEnabled: false, hookActive: false } })
  })), true, "a nonzero adjustment is active whether or not it is locked");
});

test("Active model ignores failed requested records and falls back to restored or live state", () => {
  const { model } = loadModelEnv();
  const failedLuck = { ...record({ enabled: false, luck: 1 }, false), status: "failed" };
  assert.equal(model.isActive("luck", snap({ enabled: true, luck: 5 }, { record: failedLuck })), true,
    "a failed turn-off does not hide the restored active saved state");
  const failedEnable = { ...record({ enabled: true, luck: 5 }, true), status: "failed" };
  assert.equal(model.isActive("luck", snap({ enabled: false, luck: 5 }, { record: failedEnable })), false,
    "a failed enable does not activate the saved disabled state");
  assert.equal(model.isActive("type", snap(null, { record: { ...record({}, false), status: "failed" } })), false,
    "a failed Type clear record is not treated as an active task");
  assert.equal(model.isActive("words", snap(null, {
    record: { ...record({}, false), status: "failed" },
    peer: peer({ words: { enabled: true } })
  })), true, "a failed Words record falls back to live peer metadata");
  assert.equal(model.isActive("blindness", snap(null, {
    record: { ...record({ blurEnabled: false }, false), status: "failed" }
  })), false, "a failed Blindness record with no state is inactive");
});

test("Active model ignores pending requests and speech enabled:false while preserving saved activity", () => {
  const { model } = loadModelEnv();
  const isActive = (id, snapshot) => model.isActive(id, snapshot);
  const pendingOffLuck = { ...record({ enabled: false, luck: 2 }, false), status: "pending" };
  assert.equal(isActive("luck", snap({ enabled: true, luck: 7 }, { record: pendingOffLuck })), true,
    "a pending disable never hides the still-active saved feature");
  const pendingEnableLuck = { ...record({ enabled: true, luck: 2 }, true), status: "pending" };
  assert.equal(isActive("luck", snap({ enabled: false, luck: 7 }, { record: pendingEnableLuck })), false,
    "a pending enable does not activate the still-disabled feature");
  assert.equal(isActive("type", snap(null, { record: { ...record({}, false), status: "pending" } })), false,
    "a pending Type clear is not confirmed activity");
  assert.equal(isActive("words", snap(null, {
    record: { ...record({}, false), status: "pending" },
    peer: peer({ words: { enabled: true } })
  })), true, "pending Words records fall back to live peer metadata");
  assert.equal(isActive("future-feature", snap({ enabled: true }, { record: pendingOffLuck })), true,
    "future controls also ignore pending requested payloads");
  assert.equal(isActive("speech-controls", snap({ enabled: false, blockedWords: ["bad"] })), false,
    "a disabled Speech Controls config is inactive even when rules are preserved");
  assert.equal(isActive("speech-controls", snap({ blockedWords: ["old"] }, {
    record: record({ enabled: false, blockedWords: ["bad"] }, false)
  })), false, "a confirmed disabled Speech Controls record is inactive");
});

test("Active actions preserve Speech Controls configuration with the shared rules validator", () => {
  const { actions } = loadActionsEnv({ speechRules: true });
  const plan = actions.planDisable("speech-controls", snap({
    enabled: true,
    blockedWords: ["secret"],
    replacements: [{ from: "hate", to: "like", mode: "every", everyN: 3, chance: 40 }],
    shouting: { enabled: true, threshold: 75 },
    maxWords: { enabled: true, value: 20 },
    minWords: { enabled: false, value: 3 },
    maxCharsPerWord: { enabled: true, value: 9 }
  }));
  assert.equal(plan.command, "speech-controls.set");
  assert.equal(plan.settingKey, "state");
  assert.equal(plan.payload.enabled, false);
  assert.deepEqual(clone(plan.payload.blockedWords), ["secret"]);
  assert.deepEqual(clone(plan.payload.replacements), [
    { from: "hate", to: "like", mode: "every", everyN: 3, chance: 40 }
  ]);
  assert.deepEqual(clone(plan.payload.shouting), { enabled: true, threshold: 75 });
  assert.deepEqual(clone(plan.payload.maxWords), { enabled: true, value: 20 });
  assert.deepEqual(clone(plan.payload.minWords), { enabled: false, value: 3 });
  assert.deepEqual(clone(plan.payload.maxCharsPerWord), { enabled: true, value: 9 });
});

test("Active model falls back for future controls and fails closed for malformed input", () => {
  const { model } = loadModelEnv();
  const isActive = (id, snapshot) => model.isActive(id, snapshot);
  assert.equal(isActive("future-feature", snap({ enabled: true, detail: "x" })), true);
  assert.equal(isActive("future-feature", snap({ enabled: false })), false);
  assert.equal(isActive("future-feature", snap({ detail: "x" })), false);
  assert.equal(isActive("future-feature", snap(null, { record: record({}, true) })), true);
  assert.equal(isActive("future-feature", snap({ enabled: true }, { record: record({}, false) })), false);
  assert.equal(isActive("luck", snap({ enabled: true }, { peer: null })), false);
  assert.equal(isActive("luck", null), false);
  assert.equal(isActive("luck", "bad"), false);
  assert.equal(isActive("bad id", snap({ enabled: true })), false);
  assert.equal(isActive("luck", snap({ enabled: "true" })), false);
  assert.equal(isActive("speech-controls", snap("not an object")), false);
  const frozen = Object.freeze({
    peer: Object.freeze({ id: "2", bonded: true, metadata: Object.freeze({}) }),
    state: Object.freeze({ enabled: true })
  });
  assert.equal(isActive("luck", frozen), true, "predicates never mutate the snapshot");
});

function createActionTarget(calls, options = {}) {
  return {
    setControlSetting(id, key, value, peerId) {
      calls.push(["set", id, key, clone(value), String(peerId)]);
      if (options.setError) throw options.setError;
      return value;
    },
    sendCommand(command, payload, peerId, featureId) {
      calls.push(["send", command, clone(payload), String(peerId), featureId]);
      if (options.sendError) throw options.sendError;
      return "req-1";
    }
  };
}

test("Action plans cover all eighteen controls plus Watermark with real command shapes", () => {
  const { actions } = loadActionsEnv();
  const overlayState = { enabled: true, overlays: [{ id: "m1", enabled: true, text: "Hello" }, { id: "m2", enabled: false, text: "World" }] };
  const cases = [
    ["speech-controls", snap({ blockedWords: ["bad"] }), "speech-controls.set", null, "state", true,
      { enabled: false, blockedWords: ["bad"], replacements: [], shouting: { enabled: false, threshold: 60 },
        maxWords: { enabled: false, value: 10 }, minWords: { enabled: false, value: 1 },
        maxCharsPerWord: { enabled: false, value: 12 },
        presets: { enabled: false, animal: "cow", intensity: "medium" } }],
    ["luck", snap({ enabled: true, luck: 42 }), "luck.set", { enabled: false, luck: 42 }, "state", true, { enabled: false, luck: 42 }],
    ["sedate", snap({ blockCommunication: true }), "sedate.set", { blockSelfEscape: false, blockTyingOthers: false, blockCommunication: false }, "state", true, null],
    ["blindness", snap({ blurEnabled: true }), "blindness.set", null, "state", true, null],
    ["distortion", snap({ enabled: true, intensity: 70 }), "distortion.set", { intensity: 70, enabled: false }, "state", true, { intensity: 70, enabled: false }],
    ["tunnel-vision", snap({ enabled: true, viewMode: "focus-blur", radius: 35 }), "tunnel-vision.set", null, "state", true, null],
    ["input-scrambler", snap({ enabled: true, chance: 35 }), "input-scrambler.set", { enabled: false, chance: 35 }, "state", true, { enabled: false, chance: 35 }],
    ["chat-scrambler", snap({ enabled: true, style: "glitch", intensity: 60 }), "chat-scrambler.set", { enabled: false, style: "glitch", intensity: 60 }, "state", true, { enabled: false, style: "glitch", intensity: 60 }],
    ["text-pulses", snap({ enabled: true, mode: "burst", pool: ["a"] }), "text-pulses.set", { pool: ["a"], mode: "burst", enabled: false }, "state", true, { pool: ["a"], mode: "burst", enabled: false }],
    ["type", snap(null, { record: record({ text: "hello" }, true), draft: { text: "hello" } }), "type.clear", {}, null, false, null],
    ["words", snap(null, { record: record({ limit: 50 }, true), draft: { limit: 50 } }), "words.clear", {}, null, false, null],
    ["text-overlay", snap(overlayState), "textOverlay.set", null, "confirmedState", true, null],
    ["text-overlay-watermark", snap({ enabled: true, text: "WM", opacity: 20 }), "textOverlay.watermark.set", null, "state", true, null],
    ["orgasm-controller", snap({ lockEnabled: true, permissionMode: "none", timer: { enabled: false } }), "orgasmController.set", { lockEnabled: false, permissionMode: "none", timer: { enabled: false, intervalMs: 300000, status: "stopped" } }, "state", true, null],
    ["position-controller", snap({ lockEnabled: true, upperPose: "Yoked", lowerPose: "Kneel" }), "positionController.set", { lockEnabled: false }, "state", true, null],
    ["interface-control", snap({ blockLeaving: true, blockWardrobe: true, blockPlayerInteraction: true, blockSelf: true }), "interface-control.set", { blockLeaving: false, blockWardrobe: false, blockPlayerInteraction: false, blockSelf: false }, "state", true, null],
    ["perception", snap({ clothing: true, restraints: false }), "perception.set", { clothing: false, restraints: false }, "state", true, null],
    ["puppet-size", snap({ adjustmentCm: -40, lockEnabled: true }), "puppetSize.clear", {}, "state", true, null],
    ["tarot-cards", snap({ phase: "active", sessionId: "tc-abc12345-def67890" }), "tarot-cards.set", { phase: "end", sessionId: "tc-abc12345-def67890" }, null, false, null]
  ];
  for (const [id, snapshot, command, payload, settingKey, publishes, exactPayload] of cases) {
    const plan = actions.planDisable(id, snapshot);
    assert.ok(plan, id + " returns a disable plan");
    assert.equal(plan.command, command, id + " command matches the existing feature pathway");
    if (exactPayload) assert.deepEqual(clone(plan.payload), exactPayload, id + " payload shape");
    if (payload) assert.deepEqual(clone(plan.payload), payload, id + " expected payload");
    else assert.ok(plan.payload && typeof plan.payload === "object", id + " payload is an object");
    assert.equal(plan.settingKey, settingKey, id + " setting key");
    if (publishes) {
      assert.notEqual(plan.publishState, undefined, id + " publishes a disabled state");
      assert.ok(plan.publishState && typeof plan.publishState === "object", id + " publish state is an object");
    } else {
      assert.equal(plan.publishState, undefined, id + " does not publish an unrelated state");
    }
  }
  const puppetSizePlan = actions.planDisable("puppet-size", snap({ adjustmentCm: -40, lockEnabled: true }));
  assert.deepEqual(clone(puppetSizePlan.publishState), { adjustmentCm: 0, lockEnabled: false },
    "Active reset clears the lock and publishes the zero defaults");
});

test("Action plans preserve each feature's settings and remove only the active behaviour", () => {
  const { actions } = loadActionsEnv();

  const speech = actions.planDisable("speech-controls", snap({
    blockedWords: ["secret"], replacements: ["a:b"],
    shouting: { enabled: true, threshold: 75 }, maxWords: { enabled: true, value: 20 },
    minWords: { enabled: false, value: 3 }, maxCharsPerWord: { enabled: true, value: 9 }
  }));
  assert.equal(speech.command, "speech-controls.set");
  assert.equal(speech.settingKey, "state");
  assert.deepEqual(clone(speech.payload), {
    enabled: false, blockedWords: ["secret"], replacements: ["a:b"],
    shouting: { enabled: true, threshold: 75 }, maxWords: { enabled: true, value: 20 },
    minWords: { enabled: false, value: 3 }, maxCharsPerWord: { enabled: true, value: 9 },
    presets: { enabled: false, animal: "cow", intensity: "medium" }
  }, "Speech Controls disables with its full preserved configuration instead of clear");
  assert.deepEqual(clone(speech.settingValue), clone(speech.payload));
  assert.deepEqual(clone(speech.publishState), clone(speech.payload));

  const luck = actions.planDisable("luck", snap({ enabled: true, luck: 99999 }));
  assert.deepEqual(clone(luck.payload), { enabled: false, luck: 10000 }, "Luck value is preserved and clamped");

  const blindness = actions.planDisable("blindness", snap({
    blurEnabled: true, blackoutEnabled: true, blurCoverage: "chat", blackoutCoverage: "both",
    blurStrength: 73, blackoutOpacity: 64
  }));
  assert.deepEqual(clone(blindness.payload), {
    blurEnabled: false, blackoutEnabled: false, blurCoverage: "chat", blackoutCoverage: "both",
    blurStrength: 73, blackoutOpacity: 64, timer: null
  }, "Blindness keeps coverage and strength, disables both layers and removes the timer");
  assert.deepEqual(clone(blindness.settingValue), {
    blurEnabled: false, blackoutEnabled: false, blurCoverage: "chat", blackoutCoverage: "both",
    blurStrength: 73, blackoutOpacity: 64
  });

  const tunnel = actions.planDisable("tunnel-vision", snap({
    enabled: true, mode: "cursor", shape: "ellipse", radius: 35, darkness: 80, viewMode: "focus-blur",
    focusBlur: { intensity: 60, maxBlur: 20 }
  }));
  assert.deepEqual(clone(tunnel.payload), {
    mode: "cursor", shape: "ellipse", radius: 35, darkness: 80, viewMode: "focus-blur",
    focusBlur: { intensity: 60, maxBlur: 20 }, enabled: false
  }, "Tunnel Vision preserves the selected vision style and all settings");

  const chat = actions.planDisable("chat-scrambler", snap({
    enabled: true, style: "glitch", intensity: 60, preset: "custom", customSymbols: "@#"
  }));
  assert.deepEqual(clone(chat.payload), {
    enabled: false, style: "glitch", intensity: 60, preset: "custom", customSymbols: "@#"
  });

  const pulses = actions.planDisable("text-pulses", snap({
    enabled: true, pool: ["word"], allowRepeats: false, mode: "burst",
    interval: { value: 10, unit: "seconds" }, burst: { count: 4 }, position: { x: 50, y: 50 },
    appearance: { color: "#ff00aa" }, pulse: { durationMs: 900 }
  }));
  assert.deepEqual(clone(pulses.payload), {
    pool: ["word"], allowRepeats: false, mode: "burst",
    interval: { value: 10, unit: "seconds" }, burst: { count: 4 }, position: { x: 50, y: 50 },
    appearance: { color: "#ff00aa" }, pulse: { durationMs: 900 }, enabled: false
  });

  const overlay = actions.planDisable("text-overlay", snap({
    enabled: true,
    overlays: [
      { id: "m1", enabled: true, text: "Hello", color: "#ffffff" },
      { id: "m2", enabled: true, text: "World", fontSize: 30 }
    ]
  }));
  assert.equal(overlay.command, "textOverlay.set");
  assert.equal(overlay.settingKey, "confirmedState");
  assert.equal(overlay.payload.enabled, false);
  assert.equal(overlay.payload.overlays.length, 2);
  assert.equal(overlay.payload.overlays.every(item => item.enabled === false), true);
  assert.equal(overlay.payload.overlays[0].text, "Hello");
  assert.equal(overlay.payload.overlays[1].fontSize, 30);
  assert.deepEqual(clone(overlay.settingValue), clone(overlay.payload));
  assert.deepEqual(clone(overlay.publishState), clone(overlay.payload));

  const watermark = actions.planDisable("text-overlay-watermark", snap({
    enabled: true, text: "Secret", color: "#FF00AA", fontSize: 6, opacity: 20, angle: -45,
    spacingX: 40, spacingY: 20, weight: "bold", effect: "shadow", offsetX: 2, offsetY: -3
  }));
  assert.equal(watermark.command, "textOverlay.watermark.set");
  assert.deepEqual(clone(watermark.payload), {
    enabled: false, text: "Secret", color: "#ff00aa", fontSize: 6, opacity: 20, angle: -45,
    spacingX: 40, spacingY: 20, weight: "bold", effect: "shadow", offsetX: 2, offsetY: -3
  }, "Watermark keeps its styling, text and position while disabling");

  const orgasm = actions.planDisable("orgasm-controller", snap({
    lockEnabled: true, permissionMode: "ask-puppet",
    timer: { enabled: true, intervalMs: 45000, status: "running", nextRunAt: 123, remainingMs: 500 }
  }));
  assert.deepEqual(clone(orgasm.payload), {
    lockEnabled: false, permissionMode: "none", timer: { enabled: false, intervalMs: 45000, status: "stopped" }
  }, "Orgasm Controller turns lock/timer/permissions off and keeps the interval");

  const position = actions.planDisable("position-controller", snap(
    { upperPose: "Yoked", lowerPose: "Kneel", lockEnabled: true },
    { peer: peer({ positionController: { upperPose: "Yoked", lowerPose: "Kneel", lockEnabled: true, revision: 4 } }) }
  ));
  assert.deepEqual(clone(position.payload), { lockEnabled: false }, "Position Controller sends only the lock change");
  assert.equal(position.settingKey, "state");
  assert.equal(position.publishState.upperPose, "Yoked");
  assert.equal(position.publishState.lowerPose, "Kneel");
  assert.equal(position.publishState.lockEnabled, false);
  assert.equal(position.publishState.locked, false);
  assert.equal(position.publishState.lockState, "disabled");
  assert.equal(position.publishState.controlId, "position-controller");

  assert.equal(actions.planDisable("text-overlay", snap({ enabled: false })), null, "inactive/non-overlay state has no overlay plan");
  assert.equal(actions.planDisable("text-overlay-watermark", snap({ foo: 1 })), null, "malformed watermark state has no plan");
});

test("Action plans cover the generic fallback for future catalogue controls", () => {
  const { actions } = loadActionsEnv();
  const setPlan = actions.planDisable("future-feature", snap({ enabled: true, detail: "keep" }));
  assert.equal(setPlan.command, "future-feature.set");
  assert.deepEqual(clone(setPlan.payload), { enabled: false, detail: "keep" });
  assert.equal(setPlan.settingKey, "state");
  assert.deepEqual(clone(setPlan.publishState), { enabled: false, detail: "keep" });

  const clearPlan = actions.planDisable("future-feature", snap({ detail: "keep" }, { record: record({ detail: "keep" }, true) }));
  assert.equal(clearPlan.command, "future-feature.clear");
  assert.deepEqual(clone(clearPlan.payload), {});
  assert.equal(clearPlan.settingKey, null);
  assert.equal(clearPlan.publishState, undefined);
  const emptyFallback = actions.planDisable("future-feature", snap(null));
  assert.equal(emptyFallback.command, "future-feature.clear");
  assert.deepEqual(clone(emptyFallback.payload), {});
  assert.equal(emptyFallback.settingKey, null);
  assert.equal(actions.planDisable("bad id", snap({ enabled: true })), null);
  assert.equal(actions.planDisable("luck", null), null);
});

test("applyDisable sends only; commitDisable saves, publishes and routes Watermark responses to Text Overlay on confirmation", () => {
  const env = loadActionsEnv();
  const events = [];
  env.shared.subscribe("luck", event => events.push(clone(event)));
  env.shared.subscribe("text-overlay-watermark", event => events.push(clone(event)));
  env.shared.subscribe("type", event => events.push(clone(event)));
  const calls = [];
  const target = createActionTarget(calls);

  const luck = env.actions.applyDisable("luck", { puppeteer: target, peerId: "2", snapshot: snap({ enabled: true, luck: 7 }) });
  assert.equal(luck.ok, true);
  assert.equal(luck.committed, false);
  assert.equal(luck.requestId, "req-1");
  assert.ok(luck.plan);
  assert.deepEqual(calls, [
    ["send", "luck.set", { enabled: false, luck: 7 }, "2", "control"]
  ], "sending never writes the saved setting or publishes optimistically");
  assert.equal(events.length, 0, "nothing is published before confirmation");

  const committed = env.actions.commitDisable("luck", { puppeteer: target, peerId: "2", plan: luck.plan });
  assert.equal(committed.ok, true);
  assert.equal(committed.committed, true);
  assert.deepEqual(calls, [
    ["send", "luck.set", { enabled: false, luck: 7 }, "2", "control"],
    ["set", "luck", "state", { enabled: false, luck: 7 }, "2"]
  ]);
  assert.equal(events.length, 2, "both pinned minis and open workspaces receive the confirmed disabled state");
  assert.deepEqual(events[0], {
    controlId: "luck", peerId: "2", source: "workspace", state: { enabled: false, luck: 7 }
  }, "the disabled workspace state is published on the existing sync bus for pinned minis");
  assert.deepEqual(events[1], {
    controlId: "luck", peerId: "2", source: "mini", state: { enabled: false, luck: 7 }
  }, "open Control workspaces receive the mini-source state they accept");

  calls.length = 0;
  events.length = 0;
  const typeResult = env.actions.applyDisable("type", {
    puppeteer: target, peerId: "2", snapshot: snap(null, { record: record({ text: "hi" }, true), draft: { text: "hi" } })
  });
  assert.equal(typeResult.ok, true);
  assert.equal(typeResult.committed, false);
  assert.deepEqual(calls, [["send", "type.clear", {}, "2", "control"]], "Type clear preserves the draft, uses the Control response channel and publishes nothing");
  const typeCommit = env.actions.commitDisable("type", { puppeteer: target, peerId: "2", plan: typeResult.plan });
  assert.equal(typeCommit.ok, true);
  assert.equal(typeCommit.committed, true);
  assert.equal(calls.length, 1, "Type commit has no saved state to write or publish");
  assert.equal(events.length, 0);

  calls.length = 0;
  const watermark = env.actions.applyDisable("text-overlay-watermark", {
    puppeteer: target, peerId: "2", snapshot: snap({ enabled: true, text: "WM", opacity: 15 })
  });
  assert.equal(watermark.ok, true);
  assert.equal(calls.length, 1);
  assert.equal(calls[0][0], "send");
  assert.equal(calls[0][1], "textOverlay.watermark.set");
  assert.equal(calls[0][2].enabled, false);
  assert.equal(calls[0][4], "control", "every Active command routes responses through featureApi('control')");
  const watermarkCommit = env.actions.commitDisable("text-overlay-watermark", {
    puppeteer: target, peerId: "2", plan: watermark.plan
  });
  assert.equal(watermarkCommit.ok, true);
  assert.equal(calls.length, 2);
  assert.equal(calls[1][0], "set");
  assert.equal(calls[1][1], "text-overlay-watermark");
  assert.equal(calls[1][2], "state");
  assert.equal(calls[1][3].enabled, false);
  assert.equal(calls[1][3].text, "WM");
});

test("Active actions reach open workspace and pinned-mini listeners and pass the Control response filter", () => {
  const env = loadActionsEnv();
  const workspaceEvents = [];
  const miniEvents = [];
  env.shared.subscribe("luck", event => {
    if (event.source === "mini") workspaceEvents.push(clone(event));
    else miniEvents.push(clone(event));
  });
  const calls = [];
  const target = createActionTarget(calls);
  const result = env.actions.applyDisable("luck", {
    puppeteer: target, peerId: "2", snapshot: snap({ enabled: true, luck: 3 })
  });
  assert.equal(result.ok, true);
  assert.deepEqual(calls.map(call => call[0]), ["send"]);
  assert.equal(calls[0][4], "control", "commands use the same response feature id as Control-Panel featureApi('control')");
  env.actions.commitDisable("luck", { puppeteer: target, peerId: "2", plan: result.plan });
  assert.deepEqual(calls.map(call => call[0]), ["send", "set"]);
  const received = [];
  const controlWorkspaceListener = fn => message => {
    if (message && message.feature === "control") fn(message);
  };
  controlWorkspaceListener(item => received.push(item))({
    feature: "control", command: "luck.set", status: "ok", from: "2"
  });
  assert.equal(received.length, 1, "open feature workspaces receive Active command responses");
  assert.equal(miniEvents.length, 1, "pinned minis receive the workspace-source state they accept");
  assert.equal(miniEvents[0].state.enabled, false);
  assert.equal(workspaceEvents.length, 1, "open workspaces receive the mini-source state they accept");
  assert.equal(workspaceEvents[0].state.enabled, false);
  assert.deepEqual(workspaceEvents[0].state, miniEvents[0].state);
});

test("applyDisable guards invalid/unsafe requests and never writes or publishes when sending fails", () => {
  const env = loadActionsEnv();
  const events = [];
  env.shared.subscribe("luck", event => events.push(clone(event)));
  const calls = [];

  assert.equal(env.actions.applyDisable("", { puppeteer: createActionTarget(calls), snapshot: snap({ enabled: true }) }).ok, false);
  assert.equal(calls.length, 0);
  assert.equal(env.actions.applyDisable("luck", null).ok, false);
  assert.equal(env.actions.applyDisable("luck", { puppeteer: {}, snapshot: snap({ enabled: true }) }).error,
    "The Puppet control transport is unavailable.");

  const unbonded = env.actions.applyDisable("luck", {
    puppeteer: createActionTarget(calls), peerId: "2",
    snapshot: { ...snap({ enabled: true, luck: 5 }), peer: { id: "2", bonded: false, metadata: {} } }
  });
  assert.equal(unbonded.ok, false);
  assert.equal(unbonded.error, "Select a verified Puppet tether first.");
  assert.equal(calls.length, 0, "unverified tethers never receive commands");

  const wrongPeer = env.actions.applyDisable("luck", {
    puppeteer: createActionTarget(calls), peerId: "3", snapshot: snap({ enabled: true, luck: 5 })
  });
  assert.equal(wrongPeer.ok, false);
  assert.equal(wrongPeer.error, "The selected Puppet changed. Try again.");
  assert.equal(calls.length, 0);

  const noPlan = env.actions.applyDisable("text-overlay", {
    puppeteer: createActionTarget(calls), peerId: "2", snapshot: snap({ enabled: false })
  });
  assert.equal(noPlan.ok, false);
  assert.equal(noPlan.error, "This feature cannot be turned off from Active.");
  assert.equal(calls.length, 0);

  const noSetter = env.actions.applyDisable("luck", {
    puppeteer: { sendCommand() { calls.push(["send"]); } }, peerId: "2", snapshot: snap({ enabled: true, luck: 5 })
  });
  assert.equal(noSetter.ok, false);
  assert.match(noSetter.error, /Control settings are unavailable/);
  assert.equal(calls.length, 0);

  calls.length = 0;
  events.length = 0;
  const setFailurePlan = env.actions.planDisable("luck", snap({ enabled: true, luck: 5 }));
  const setFailure = env.actions.commitDisable("luck", {
    puppeteer: createActionTarget(calls, { setError: new Error("disk full") }),
    peerId: "2", plan: setFailurePlan
  });
  assert.equal(setFailure.ok, false);
  assert.match(setFailure.error, /Could not save the disabled settings: disk full/);
  assert.equal(events.length, 0, "a failed commit publishes nothing");

  calls.length = 0;
  events.length = 0;
  const previous = { enabled: true, luck: 12 };
  const failedSend = env.actions.applyDisable("luck", {
    puppeteer: createActionTarget(calls, { sendError: new Error("link down") }),
    peerId: "2", snapshot: snap(previous)
  });
  assert.equal(failedSend.ok, false);
  assert.match(failedSend.error, /Could not turn off this feature: link down/);
  assert.deepEqual(calls, [["send", "luck.set", { enabled: false, luck: 12 }, "2", "control"]],
    "a failed send never touches saved state and needs no rollback write");
  assert.deepEqual(events, [], "a failed send publishes nothing");
});

const SYNC_CATALOGUE = Object.freeze([
  { id: "luck", title: "Luck" },
  { id: "speech-controls", title: "Speech Controls" },
  { id: "blindness", title: "Blindness" },
  { id: "words", title: "Words" },
  { id: "type", title: "Type" },
  { id: "text-overlay", title: "Text Overlay" }
]);

function createFakePuppeteer() {
  const settings = new Map();
  const records = new Map();
  const calls = { getState: [], getSetting: [], setSetting: [], send: [] };
  const selection = new Set();
  const status = new Set();
  const response = new Set();
  let peer = { id: "2", label: "Puppet", bonded: true, metadata: {} };
  let sendHandler = null;
  const sKey = (peerId, id, key) => String(peerId) + "|" + id + "|" + key;
  const rKey = (peerId, id) => String(peerId) + "|" + id;

  const api = {
    getSelectedParticipant() {
      return peer ? { ...peer, metadata: { ...(peer.metadata || {}) } } : null;
    },
    getControlState(id, peerId) {
      calls.getState.push([id, String(peerId)]);
      const value = records.get(rKey(peerId, id));
      return value ? clone(value) : null;
    },
    getControlSetting(id, key, fallback, peerId) {
      calls.getSetting.push([id, key, String(peerId)]);
      let value = settings.get(sKey(peerId, id, key));
      const rec = records.get(rKey(peerId, id));
      if (key === "savedState") {
        value = settings.get(sKey(peerId, id, "state"));
      } else if (key === "state" && rec) {
        const hasSavedState = settings.has(sKey(peerId, id, "state"));
        if (!(rec.status === "failed" && hasSavedState)) value = rec.payload;
      }
      return value === undefined ? fallback : clone(value);
    },
    setControlSetting(id, key, value, peerId) {
      calls.setSetting.push([id, key, clone(value), String(peerId)]);
      if (value === undefined) settings.delete(sKey(peerId, id, key));
      else settings.set(sKey(peerId, id, key), clone(value));
      return value;
    },
    sendCommand(command, payload, peerId, featureId) {
      calls.send.push([command, clone(payload), String(peerId), featureId]);
      if (sendHandler) return sendHandler(command, payload, String(peerId), featureId);
      return "req-" + calls.send.length;
    },
    onSelectionChange(fn) {
      selection.add(fn);
      return () => selection.delete(fn);
    },
    onParticipantStatus(fn) {
      status.add(fn);
      return () => status.delete(fn);
    },
    onResponse(fn) {
      response.add(fn);
      return () => response.delete(fn);
    }
  };

  return {
    api,
    calls,
    setPeer(next) {
      peer = next ? { ...next, metadata: { ...(next.metadata || {}) } } : null;
    },
    getPeer() {
      return peer ? { ...peer, metadata: { ...(peer.metadata || {}) } } : null;
    },
    setRecord(id, value, peerId = "2") {
      if (value === null) records.delete(rKey(peerId, id));
      else records.set(rKey(peerId, id), clone(value));
    },
    setSetting(id, key, value, peerId = "2") {
      settings.set(sKey(peerId, id, key), clone(value));
    },
    setSendHandler(fn) {
      sendHandler = fn;
    },
    emitSelection() {
      for (const fn of [...selection]) fn(api.getSelectedParticipant());
    },
    emitStatus(peerArg) {
      const value = peerArg === undefined ? api.getSelectedParticipant() : peerArg;
      for (const fn of [...status]) fn(value);
    },
    emitResponse(message) {
      for (const fn of [...response]) fn(message);
      if (message && message.from != null && peer && String(peer.id) === String(message.from)) {
        peer = { ...peer, lastResponse: "Response received", metadata: { ...(peer.metadata || {}) } };
        for (const fn of [...status]) fn(api.getSelectedParticipant());
      }
    },
    listenerCounts() {
      return { selection: selection.size, status: status.size, response: response.size };
    },
    clearCalls() {
      calls.getState.length = 0;
      calls.getSetting.length = 0;
      calls.setSetting.length = 0;
      calls.send.length = 0;
    }
  };
}

function loadSyncEnv() {
  const window = { console: silentConsole };
  window.window = window;
  const context = vm.createContext({ window, console: silentConsole });
  vm.runInContext(read("Features/Mini-Controls-Shared.js"), context, { filename: "Features/Mini-Controls-Shared.js" });
  vm.runInContext(read("Features/Speech-Rules.js"), context, { filename: "Features/Speech-Rules.js" });
  window.PuppetClientControlCatalogue = SYNC_CATALOGUE;
  vm.runInContext(read("Features/Active-Model.js"), context, { filename: "Features/Active-Model.js" });
  vm.runInContext(read("Features/Active-Actions.js"), context, { filename: "Features/Active-Actions.js" });
  vm.runInContext(read("Features/Active-Sync.js"), context, { filename: "Features/Active-Sync.js" });
  const fake = createFakePuppeteer();
  window.PuppetClientPuppeteer = fake.api;
  return {
    window, context, fake,
    shared: window.PuppetClientMiniShared,
    actions: window.PuppetClientActiveActions,
    sync: window.PuppetClientActiveSync
  };
}

function makeSyncController(env, options = {}) {
  const changes = [];
  const errors = [];
  const controller = env.sync.create({
    puppeteer: env.fake.api,
    onChange(rows) { changes.push(clone(rows)); },
    onError(message) { errors.push(String(message)); },
    isVisible: options.isVisible || (() => true)
  });
  return { controller, changes, errors };
}

test("Active sync derives rows from authoritative state and ignores unrelated peer events", () => {
  const env = loadSyncEnv();
  env.fake.setSetting("luck", "state", { enabled: true, luck: 5 }, "2");
  env.fake.setSetting("text-overlay-watermark", "state", { enabled: true, text: "WM", opacity: 15 }, "2");
  env.fake.setRecord("blindness", { controlId: "blindness", enabled: true, payload: { blurEnabled: true }, status: "confirmed" }, "2");
  env.fake.setSetting("sedate", "state", { blockCommunication: true }, "3");
  const { controller, changes, errors } = makeSyncController(env);
  controller.start();
  assert.equal(changes.length, 1);
  assert.equal(errors.length, 0);
  assert.deepEqual(changes[0].map(row => row.id), ["blindness", "luck", "text-overlay-watermark"], "active rows are sorted and include the independent Watermark");
  assert.deepEqual(changes[0][0], {
    id: "blindness", title: "Blindness", workspaceId: "blindness", section: null, canToggle: true
  });
  assert.deepEqual(changes[0][2], {
    id: "text-overlay-watermark", title: "Watermark", workspaceId: "text-overlay", section: "watermark", canToggle: true
  });

  env.fake.clearCalls();
  env.shared.publish("luck", "3", "mini", { enabled: true });
  assert.equal(env.fake.calls.getState.length, 0, "other Puppets' events are ignored");
  assert.equal(changes.length, 1);

  env.shared.publish("luck", "2", "mini", { enabled: true });
  assert.equal(changes.length, 1, "an event that does not change authoritative rows is deduped");
  assert.deepEqual(env.fake.calls.getState, [["luck", "2"]], "a mini-bus event re-reads only the affected control");
  assert.equal(env.fake.calls.getSetting.some(call => call[1] === "draft"), false,
    "unused draft settings are not read");
  env.fake.setSetting("luck", "state", { enabled: false, luck: 5 }, "2");
  env.shared.publish("luck", "2", "workspace", { enabled: false, luck: 5 });
  assert.equal(changes.length, 2);
  assert.deepEqual(changes[1].map(row => row.id), ["blindness", "text-overlay-watermark"]);

  env.fake.setRecord("blindness", { controlId: "blindness", enabled: false, payload: { blurEnabled: false }, status: "confirmed" }, "2");
  env.shared.publish("blindness", "2", "workspace", { blurEnabled: false });
  assert.deepEqual(changes[2].map(row => row.id), ["text-overlay-watermark"]);

  env.shared.publish("luck", "2", "mini", { enabled: true });
  assert.equal(changes.length, 3, "a published payload alone is never treated as feature state");
  env.fake.setSetting("text-overlay-watermark", "state", { enabled: false, text: "WM" }, "2");
  env.shared.publish("text-overlay-watermark", "2", "mini", { enabled: false });
  assert.deepEqual(changes[3], []);
  controller.stop();
});

test("Active sync follows selection, selected-peer metadata/reconnect, and ignores other participants", () => {
  const env = loadSyncEnv();
  env.fake.setSetting("luck", "state", { enabled: true, luck: 2 }, "2");
  env.fake.setSetting("blindness", "state", { blurEnabled: true }, "3");
  env.fake.setPeer({ id: "2", label: "Puppet", bonded: true, metadata: {} });
  const { controller, changes } = makeSyncController(env);
  controller.start();
  assert.deepEqual(changes[0].map(row => row.id), ["luck"]);

  env.fake.setPeer({ id: "3", label: "Other", bonded: true, metadata: {} });
  env.fake.emitSelection();
  assert.deepEqual(changes[1].map(row => row.id), ["blindness"], "selection change reads the newly selected Puppet");

  env.fake.clearCalls();
  env.fake.emitStatus({ id: "2", bonded: true, metadata: {} });
  assert.equal(env.fake.calls.getState.length, 0, "status updates for other participants do not refresh");
  assert.equal(changes.length, 2);

  env.fake.setPeer({ id: "2", label: "Puppet", bonded: true, metadata: {} });
  env.fake.emitSelection();
  assert.deepEqual(changes[2].map(row => row.id), ["luck"]);
  env.fake.setPeer({ id: "2", label: "Puppet", bonded: true, metadata: { words: { enabled: true } } });
  env.fake.emitStatus(env.fake.getPeer());
  assert.deepEqual(changes[3].map(row => row.id), ["luck", "words"], "Words metadata updates appear live");
  env.fake.setPeer({ id: "2", label: "Puppet", bonded: true, metadata: { words: { enabled: false } } });
  env.fake.emitStatus(env.fake.getPeer());
  assert.deepEqual(changes[4].map(row => row.id), ["luck"]);

  env.fake.setPeer({ id: "2", label: "Puppet", bonded: false, metadata: {} });
  env.fake.emitStatus(env.fake.getPeer());
  assert.equal(changes[5][0].canToggle, false, "disconnect disables the quick toggle");
  env.fake.setPeer({ id: "2", label: "Puppet", bonded: true, metadata: {} });
  env.fake.emitStatus(env.fake.getPeer());
  assert.equal(changes[6][0].canToggle, true, "reconnect restores the quick toggle");

  env.fake.setPeer(null);
  env.fake.emitSelection();
  assert.deepEqual(changes[7], [], "no selected Puppet produces the empty state");
  controller.stop();
});

test("Active sync refreshes on selected-peer responses and defers all reading/updating while hidden", () => {
  const env = loadSyncEnv();
  let visible = true;
  env.fake.setSetting("luck", "state", { enabled: true, luck: 1 }, "2");
  const { controller, changes } = makeSyncController(env, { isVisible: () => visible });
  controller.start();
  assert.deepEqual(changes[0].map(row => row.id), ["luck"]);
  env.fake.clearCalls();
  env.fake.emitResponse({ from: "3", command: "type.clear" });
  assert.equal(env.fake.calls.getState.length, 0, "other peers' responses are ignored");
  env.fake.emitResponse({ from: "2", command: "type.clear" });
  assert.deepEqual(env.fake.calls.getState, [["type", "2"]], "a selected-peer response refreshes only the affected control");

  visible = false;
  env.fake.clearCalls();
  env.fake.setSetting("blindness", "state", { blurEnabled: true }, "2");
  env.shared.publish("blindness", "2", "mini", { blurEnabled: true });
  env.fake.emitResponse({ from: "2", command: "blindness.get" });
  controller.refresh(true);
  assert.equal(env.fake.calls.getState.length, 0, "hidden workspace does no state reads");
  assert.equal(changes.length, 1, "hidden workspace emits no visual updates");
  visible = true;
  controller.activate();
  assert.equal(changes.length, 2);
  assert.deepEqual(changes[1].map(row => row.id), ["blindness", "luck"]);
  controller.activate();
  assert.equal(changes.length, 2, "reopening with unchanged rows does not emit again");
  controller.stop();

  const hiddenEnv = loadSyncEnv();
  let hiddenVisible = false;
  hiddenEnv.fake.setSetting("luck", "state", { enabled: true }, "2");
  const hidden = makeSyncController(hiddenEnv, { isVisible: () => hiddenVisible });
  hidden.controller.start();
  assert.equal(hidden.changes.length, 0, "starting hidden does not paint rows");
  hiddenVisible = true;
  hidden.controller.activate();
  assert.equal(hidden.changes.length, 1);
  assert.deepEqual(hidden.changes[0].map(row => row.id), ["luck"]);
  hidden.controller.stop();
});

test("Active sync start/stop is idempotent, cleans up every listener and restarts cleanly", () => {
  const env = loadSyncEnv();
  env.fake.setSetting("luck", "state", { enabled: true, luck: 1 }, "2");
  const { controller, changes } = makeSyncController(env);
  controller.start();
  controller.start();
  assert.equal(changes.length, 1, "duplicate start does not duplicate subscriptions");
  assert.deepEqual(env.fake.listenerCounts(), { selection: 1, status: 1, response: 1 });
  env.fake.clearCalls();
  env.shared.publish("luck", "2", "mini", { enabled: true });
  assert.equal(changes.length, 1, "unchanged rows are not emitted again");
  assert.ok(env.fake.calls.getState.length > 0, "a single subscription refreshed the rows");
  controller.refresh(false);
  assert.equal(changes.length, 1);
  controller.refresh(true);
  assert.equal(changes.length, 2, "forced refresh emits even with the same signature");

  controller.stop();
  assert.deepEqual(env.fake.listenerCounts(), { selection: 0, status: 0, response: 0 });
  assert.deepEqual(Array.from(controller.getRows()), []);
  env.fake.clearCalls();
  env.fake.setSetting("blindness", "state", { blurEnabled: true }, "2");
  env.shared.publish("luck", "2", "mini", { enabled: true });
  env.fake.emitSelection();
  env.fake.emitStatus(env.fake.getPeer());
  env.fake.emitResponse({ from: "2", command: "blindness.get" });
  assert.equal(env.fake.calls.getState.length, 0, "stopped controller has no active listeners");
  assert.equal(changes.length, 2);

  controller.start();
  assert.deepEqual(env.fake.listenerCounts(), { selection: 1, status: 1, response: 1 });
  assert.equal(changes.length, 3, "restart emits current rows");
  assert.deepEqual(changes[2].map(row => row.id), ["blindness", "luck"]);
  controller.stop();
  controller.stop();
  assert.deepEqual(env.fake.listenerCounts(), { selection: 0, status: 0, response: 0 });
});

test("Active sync toggleOff uses the real action pathway, removes the row synchronously and blocks re-entrant duplicate commands", () => {
  const env = loadSyncEnv();
  env.fake.setSetting("luck", "state", { enabled: true, luck: 9 }, "2");
  const { controller, changes, errors } = makeSyncController(env);
  controller.start();
  assert.deepEqual(changes[0].map(row => row.id), ["luck"]);
  env.fake.setSendHandler((command, payload, peerId) => {
    env.fake.setRecord("luck", {
      controlId: "luck", enabled: payload.enabled === true, payload, status: "confirmed"
    }, peerId);
    return "req-1";
  });
  const result = controller.toggleOff("luck");
  assert.equal(result.ok, true);
  assert.equal(errors.length, 0);
  assert.deepEqual(env.fake.calls.setSetting, [["luck", "state", { enabled: false, luck: 9 }, "2"]]);
  assert.deepEqual(env.fake.calls.send, [["luck.set", { enabled: false, luck: 9 }, "2", "control"]]);
  assert.deepEqual(Array.from(controller.getRows()), []);
  assert.deepEqual(changes[changes.length - 1], []);
  assert.equal(controller.isBusy("luck"), false);
  controller.stop();

  const duplicateEnv = loadSyncEnv();
  duplicateEnv.fake.setSetting("luck", "state", { enabled: true, luck: 3 }, "2");
  const realActions = duplicateEnv.actions;
  let duplicateController = null;
  let nested = null;
  let applyCalls = 0;
  duplicateEnv.window.PuppetClientActiveActions = Object.freeze({
    planDisable: realActions.planDisable,
    applyDisable(id, options) {
      applyCalls += 1;
      nested = duplicateController.toggleOff(id);
      return realActions.applyDisable(id, options);
    },
    commitDisable: realActions.commitDisable
  });
  const duplicate = makeSyncController(duplicateEnv);
  duplicateController = duplicate.controller;
  duplicateController.start();
  duplicateEnv.fake.setSendHandler((command, payload, peerId) => {
    duplicateEnv.fake.setRecord("luck", { controlId: "luck", enabled: false, payload, status: "confirmed" }, peerId);
    return "req-1";
  });
  const outer = duplicateController.toggleOff("luck");
  assert.equal(outer.ok, true);
  assert.equal(applyCalls, 1, "the underlying action ran exactly once");
  assert.deepEqual(clone(nested), { ok: false, busy: true }, "a re-entrant toggle is rejected by the busy guard");
  assert.equal(duplicateEnv.fake.calls.setSetting.length, 1);
  assert.equal(duplicateEnv.fake.calls.send.length, 1);
  assert.equal(duplicate.errors.length, 0);
  duplicateController.stop();
});

test("Active sync toggleOff refuses unverified/stale targets and leaves rows intact after send failure", () => {
  const env = loadSyncEnv();
  env.fake.setPeer({ id: "2", bonded: false, metadata: {} });
  env.fake.setSetting("luck", "state", { enabled: true, luck: 1 }, "2");
  const { controller, changes, errors } = makeSyncController(env);
  controller.start();
  assert.deepEqual(changes[0].map(row => row.id), ["luck"]);
  assert.equal(changes[0][0].canToggle, false);

  let result = controller.toggleOff("luck");
  assert.equal(result.ok, false);
  assert.equal(result.error, "Select a verified Puppet tether first.");
  assert.equal(errors.length, 1);
  assert.equal(env.fake.calls.setSetting.length, 0);
  assert.equal(env.fake.calls.send.length, 0);
  assert.equal(changes.length, 1);

  result = controller.toggleOff("");
  assert.equal(result.ok, false);
  assert.equal(result.error, "Unknown feature.");
  assert.equal(errors.length, 1, "an unknown id does not raise a workspace error");

  env.fake.setPeer({ id: "2", bonded: true, metadata: {} });
  env.fake.emitSelection();
  env.fake.clearCalls();
  result = controller.toggleOff("blindness");
  assert.equal(result.ok, false);
  assert.equal(result.error, "This feature is no longer active.");
  assert.equal(errors.length, 2);
  assert.equal(env.fake.calls.send.length, 0);
  controller.stop();

  const rollbackEnv = loadSyncEnv();
  rollbackEnv.fake.setPeer({ id: "2", bonded: true, metadata: {} });
  rollbackEnv.fake.setRecord("luck", {
    controlId: "luck", enabled: true, payload: { enabled: true, luck: 4 }, status: "confirmed"
  }, "2");
  const rollback = makeSyncController(rollbackEnv);
  rollback.controller.start();
  assert.deepEqual(rollback.changes[0].map(row => row.id), ["luck"]);
  rollbackEnv.fake.setSendHandler(() => { throw new Error("offline"); });
  rollbackEnv.fake.clearCalls();
  const failed = rollback.controller.toggleOff("luck");
  assert.equal(failed.ok, false);
  assert.match(failed.error, /Could not turn off this feature: offline/);
  assert.equal(rollback.errors.length, 1);
  assert.equal(rollback.controller.isBusy("luck"), false, "busy guard clears after failure");
  assert.deepEqual(Array.from(rollback.controller.getRows(), row => row.id), ["luck"], "the active row stays visible after a failed send");
  assert.deepEqual(rollbackEnv.fake.calls.setSetting, [],
    "saved state is never optimistically overwritten, so no rollback write is needed");
  assert.equal(rollbackEnv.fake.calls.send.length, 1);
  rollback.controller.stop();
});

test("Active sync keeps an active row when a failed record is saved and the saved setting is rolled back", () => {
  const env = loadSyncEnv();
  env.fake.setSetting("luck", "state", { enabled: true, luck: 4 }, "2");
  const { controller, changes, errors } = makeSyncController(env);
  controller.start();
  assert.deepEqual(changes[0].map(row => row.id), ["luck"]);
  env.fake.setSendHandler((command, payload, peerId) => {
    env.fake.setRecord("luck", {
      controlId: "luck", enabled: false, payload, status: "failed",
      lastError: "Transport could not send the command."
    }, peerId);
    throw new Error("Transport could not send the command.");
  });
  env.fake.clearCalls();
  const result = controller.toggleOff("luck");
  assert.equal(result.ok, false);
  assert.match(result.error, /Transport could not send the command/);
  assert.equal(errors.length, 1);
  assert.deepEqual(env.fake.calls.setSetting, [],
    "saved state stays active even when the failed record is persisted");
  assert.deepEqual(Array.from(controller.getRows(), row => row.id), ["luck"], "the active row stays visible after a failed send");
  assert.equal(changes.length, 1, "no false removal is emitted for the failed turn-off");
  assert.equal(controller.isBusy("luck"), false);
  controller.stop();

  const typeEnv = loadSyncEnv();
  typeEnv.fake.setRecord("type", {
    controlId: "type", enabled: true, payload: { text: "hello" }, status: "confirmed"
  }, "2");
  const type = makeSyncController(typeEnv);
  type.controller.start();
  assert.deepEqual(type.changes[0].map(row => row.id), ["type"]);
  typeEnv.fake.setSendHandler((command, payload, peerId) => {
    typeEnv.fake.setRecord("type", {
      controlId: "type", enabled: false, payload, status: "failed",
      lastError: "Transport could not send the command."
    }, peerId);
    throw new Error("Transport could not send the command.");
  });
  const typeResult = type.controller.toggleOff("type");
  assert.equal(typeResult.ok, false);
  assert.equal(type.errors.length, 1);
  assert.deepEqual(Array.from(type.controller.getRows(), row => row.id), ["type"],
    "a failed Type clear keeps its active row while the failed record remains");
  typeEnv.shared.publish("type", "2", "mini", {});
  assert.deepEqual(Array.from(type.controller.getRows(), row => row.id), ["type"],
    "a later failed-record refresh does not silently drop the row");
  assert.equal(type.changes.length, 1);
  type.controller.stop();
});

test("Active sync keeps a feature visible and busy until confirmation, commits once on ok and ignores duplicate acks", () => {
  const env = loadSyncEnv();
  env.fake.setSetting("luck", "state", { enabled: true, luck: 9 }, "2");
  const events = [];
  env.shared.subscribe("luck", event => events.push(clone(event)));
  const { controller, errors } = makeSyncController(env);
  controller.start();
  assert.deepEqual(Array.from(controller.getRows(), row => row.id), ["luck"]);
  env.fake.setSendHandler((command, payload, peerId) => {
    env.fake.setRecord("luck", {
      controlId: "luck", enabled: false, payload: clone(payload), status: "pending",
      revision: 2, operationId: "req-1"
    }, peerId);
    return "req-1";
  });
  env.fake.clearCalls();
  const result = controller.toggleOff("luck");
  assert.equal(result.ok, true);
  assert.equal(controller.isBusy("luck"), true);
  assert.deepEqual(Array.from(controller.getRows(), row => row.id), ["luck"],
    "the row stays visible while confirmation is pending");
  assert.equal(env.fake.calls.setSetting.length, 0, "nothing is saved before confirmation");
  assert.equal(events.length, 0, "nothing is published before confirmation");
  assert.deepEqual(clone(controller.toggleOff("luck")), { ok: false, busy: true },
    "rapid repeated toggles are blocked while the request is pending");
  assert.equal(env.fake.calls.send.length, 1);

  const confirmed = {
    controlId: "luck", enabled: false, payload: { enabled: false, luck: 9 },
    status: "confirmed", revision: 2, operationId: "req-1"
  };
  env.fake.setRecord("luck", confirmed, "2");
  const ack = { from: "2", feature: "control", command: "luck.set", status: "ok",
    requestId: "req-1", controlId: "luck", controlRevision: 2 };
  env.fake.emitResponse(ack);
  assert.deepEqual(Array.from(controller.getRows(), row => row.id), [],
    "the row disappears only after confirmation");
  assert.equal(controller.isBusy("luck"), false);
  assert.deepEqual(env.fake.calls.setSetting, [["luck", "state", { enabled: false, luck: 9 }, "2"]]);
  assert.equal(events.length, 2);
  assert.deepEqual(events[0].state, { enabled: false, luck: 9 });
  assert.equal(errors.length, 0);

  env.fake.emitResponse(ack);
  assert.equal(env.fake.calls.setSetting.length, 1, "duplicate acknowledgements never commit twice");
  assert.equal(events.length, 2);
  assert.equal(errors.length, 0);
  controller.stop();
});

test("Active sync handles asynchronous rejection without leaving a hidden or falsely disabled feature", () => {
  const env = loadSyncEnv();
  env.fake.setSetting("luck", "state", { enabled: true, luck: 9 }, "2");
  const events = [];
  env.shared.subscribe("luck", event => events.push(clone(event)));
  const { controller, errors } = makeSyncController(env);
  controller.start();
  env.fake.setSendHandler((command, payload, peerId) => {
    env.fake.setRecord("luck", {
      controlId: "luck", enabled: false, payload: clone(payload), status: "pending",
      revision: 2, operationId: "req-1"
    }, peerId);
    return "req-1";
  });
  env.fake.clearCalls();
  assert.equal(controller.toggleOff("luck").ok, true);
  assert.equal(controller.isBusy("luck"), true);
  assert.equal(env.fake.calls.setSetting.length, 0);

  env.fake.setRecord("luck", {
    controlId: "luck", enabled: false, payload: { enabled: false, luck: 9 },
    status: "failed", revision: 2, operationId: "req-1", lastError: "Puppet refused the disable."
  }, "2");
  env.fake.emitResponse({
    from: "2", feature: "control", command: "luck.set", status: "error",
    requestId: "req-1", controlId: "luck", controlRevision: 2,
    error: { message: "Puppet refused the disable." }
  });
  assert.deepEqual(Array.from(controller.getRows(), row => row.id), ["luck"],
    "the active row is restored/kept after asynchronous rejection");
  assert.equal(controller.isBusy("luck"), false, "the toggle is usable again after rejection");
  assert.equal(errors.length, 1);
  assert.match(errors[0], /Puppet refused the disable/);
  assert.equal(env.fake.calls.setSetting.length, 0, "rejection never overwrites the saved active state");
  assert.equal(events.length, 0, "rejection never publishes a disabled state");
  assert.deepEqual(clone(env.fake.api.getControlSetting("luck", "savedState", null, "2")),
    { enabled: true, luck: 9 });

  env.fake.emitResponse({
    from: "2", feature: "control", command: "luck.set", status: "ok",
    requestId: "req-1", controlId: "luck", controlRevision: 2
  });
  assert.equal(errors.length, 1, "duplicate/late failure handling adds no notification");
  assert.equal(env.fake.calls.setSetting.length, 0, "late stale ok cannot override a failed request");
  assert.equal(events.length, 0);
  assert.deepEqual(Array.from(controller.getRows(), row => row.id), ["luck"]);
  controller.stop();
});

test("Active sync handles queued, timeout, delayed acknowledgement and a retried pending toggle", () => {
  const env = loadSyncEnv();
  env.fake.setSetting("luck", "state", { enabled: true, luck: 5 }, "2");
  const { controller, errors } = makeSyncController(env);
  controller.start();
  let sendCount = 0;
  env.fake.setSendHandler((command, payload, peerId) => {
    sendCount += 1;
    const requestId = "req-" + sendCount;
    env.fake.setRecord("luck", {
      controlId: "luck", enabled: false, payload: clone(payload), status: "pending",
      revision: 1 + sendCount, operationId: requestId
    }, peerId);
    return requestId;
  });
  env.fake.clearCalls();
  assert.equal(controller.toggleOff("luck").ok, true);

  env.fake.emitResponse({
    from: "2", feature: "control", command: "luck.set", status: "queued",
    requestId: "req-1", controlId: "luck", controlRevision: 2
  });
  assert.equal(controller.isBusy("luck"), true, "queued delivery stays pending");
  assert.deepEqual(Array.from(controller.getRows(), row => row.id), ["luck"]);
  assert.equal(env.fake.calls.setSetting.length, 0);

  env.fake.emitResponse({
    from: "2", feature: "control", command: "luck.set", status: "timeout",
    requestId: "req-1", controlId: "luck", controlRevision: 2
  });
  assert.equal(controller.isBusy("luck"), false, "timeout re-enables the toggle after a bounded wait");
  assert.deepEqual(Array.from(controller.getRows(), row => row.id), ["luck"],
    "timeout keeps the feature visible because delivery is unconfirmed");
  assert.equal(env.fake.calls.setSetting.length, 0);
  assert.equal(errors.length, 0);

  // The user retries after the timeout; the new request supersedes the old
  // pending operation. A stale acknowledgement for the old request is ignored.
  assert.equal(controller.toggleOff("luck").ok, true);
  assert.equal(controller.isBusy("luck"), true);
  assert.equal(env.fake.calls.send.length, 2);
  env.fake.emitResponse({
    from: "2", feature: "control", command: "luck.set", status: "ok",
    requestId: "req-1", controlId: "luck", controlRevision: 2
  });
  assert.equal(controller.isBusy("luck"), true, "a stale acknowledgement leaves the new request pending");
  assert.equal(env.fake.calls.setSetting.length, 0);

  env.fake.setRecord("luck", {
    controlId: "luck", enabled: false, payload: { enabled: false, luck: 5 },
    status: "confirmed", revision: 3, operationId: "req-2"
  }, "2");
  env.fake.emitResponse({
    from: "2", feature: "control", command: "luck.set", status: "ok",
    requestId: "req-2", controlId: "luck", controlRevision: 3
  });
  assert.deepEqual(Array.from(controller.getRows(), row => row.id), []);
  assert.equal(controller.isBusy("luck"), false);
  assert.deepEqual(env.fake.calls.setSetting, [["luck", "state", { enabled: false, luck: 5 }, "2"]]);
  assert.equal(errors.length, 0);
  controller.stop();
});

test("Active sync allows retrying a timed-out Type clear without dropping its row", () => {
  const env = loadSyncEnv();
  env.fake.setRecord("type", {
    controlId: "type", enabled: true, payload: { text: "hello" }, status: "confirmed",
    revision: 1, operationId: "type-initial"
  }, "2");
  const { controller, errors } = makeSyncController(env);
  controller.start();
  assert.deepEqual(Array.from(controller.getRows(), row => row.id), ["type"]);
  let sendCount = 0;
  env.fake.setSendHandler((command, payload, peerId) => {
    sendCount += 1;
    const requestId = "type-req-" + sendCount;
    env.fake.setRecord("type", {
      controlId: "type", enabled: false, payload: clone(payload), status: "pending",
      revision: 1 + sendCount, operationId: requestId
    }, peerId);
    return requestId;
  });
  env.fake.clearCalls();
  assert.equal(controller.toggleOff("type").ok, true);
  assert.equal(controller.isBusy("type"), true);
  env.fake.emitResponse({
    from: "2", feature: "control", command: "type.clear", status: "timeout",
    requestId: "type-req-1", controlId: "type", controlRevision: 2
  });
  assert.equal(controller.isBusy("type"), false, "timeout re-enables the toggle");
  assert.deepEqual(Array.from(controller.getRows(), row => row.id), ["type"],
    "the timed-out Type row stays visible");
  assert.equal(errors.length, 0);
  assert.equal(controller.toggleOff("type").ok, true,
    "the stored pending row authorises a retry even without saved state");
  assert.equal(env.fake.calls.send.length, 2);
  assert.equal(controller.isBusy("type"), true);
  env.fake.emitResponse({
    from: "2", feature: "control", command: "type.clear", status: "ok",
    requestId: "type-req-1", controlId: "type", controlRevision: 2
  });
  assert.equal(controller.isBusy("type"), true, "the stale ack leaves the retry pending");
  env.fake.setRecord("type", {
    controlId: "type", enabled: false, payload: {}, status: "confirmed",
    revision: 3, operationId: "type-req-2"
  }, "2");
  env.fake.emitResponse({
    from: "2", feature: "control", command: "type.clear", status: "ok",
    requestId: "type-req-2", controlId: "type", controlRevision: 3
  });
  assert.equal(controller.isBusy("type"), false);
  assert.deepEqual(Array.from(controller.getRows(), row => row.id), []);
  assert.equal(errors.length, 0);
  controller.stop();
});

test("Active sync settles a timed-out request on its delayed acknowledgement when no newer request exists", () => {
  const env = loadSyncEnv();
  env.fake.setSetting("luck", "state", { enabled: true, luck: 4 }, "2");
  const { controller, errors } = makeSyncController(env);
  controller.start();
  env.fake.setSendHandler((command, payload, peerId) => {
    env.fake.setRecord("luck", {
      controlId: "luck", enabled: false, payload: clone(payload), status: "pending",
      revision: 2, operationId: "req-1"
    }, peerId);
    return "req-1";
  });
  assert.equal(controller.toggleOff("luck").ok, true);
  env.fake.emitResponse({
    from: "2", feature: "control", command: "luck.set", status: "timeout",
    requestId: "req-1", controlId: "luck", controlRevision: 2
  });
  assert.equal(controller.isBusy("luck"), false);
  env.fake.setRecord("luck", {
    controlId: "luck", enabled: false, payload: { enabled: false, luck: 4 },
    status: "confirmed", revision: 2, operationId: "req-1"
  }, "2");
  env.fake.emitResponse({
    from: "2", feature: "control", command: "luck.set", status: "ok",
    requestId: "req-1", controlId: "luck", controlRevision: 2
  });
  assert.deepEqual(Array.from(controller.getRows(), row => row.id), []);
  assert.deepEqual(env.fake.calls.setSetting, [["luck", "state", { enabled: false, luck: 4 }, "2"]]);
  assert.equal(errors.length, 0);
  controller.stop();
});

test("Active sync never lets an old pending disable overwrite a newer workspace action", () => {
  const env = loadSyncEnv();
  env.fake.setSetting("luck", "state", { enabled: true, luck: 9 }, "2");
  const published = [];
  env.shared.subscribe("luck", event => published.push(clone(event)));
  const { controller, errors } = makeSyncController(env);
  controller.start();
  env.fake.setSendHandler((command, payload, peerId) => {
    env.fake.setRecord("luck", {
      controlId: "luck", enabled: false, payload: clone(payload), status: "pending",
      revision: 2, operationId: "req-1"
    }, peerId);
    return "req-1";
  });
  env.fake.clearCalls();
  assert.equal(controller.toggleOff("luck").ok, true);
  assert.equal(controller.isBusy("luck"), true);

  // Another surface publishes a newer enabled state (for example the mini or
  // full workspace reverses/changes the feature while Active waits).
  env.fake.setSetting("luck", "state", { enabled: true, luck: 9 }, "2");
  env.shared.publish("luck", "2", "mini", { enabled: true, luck: 9 });
  assert.equal(controller.isBusy("luck"), false, "the pending operation is superseded");
  assert.deepEqual(Array.from(controller.getRows(), row => row.id), ["luck"]);
  const publishedAfterSurfaceChange = published.length;

  env.fake.setRecord("luck", {
    controlId: "luck", enabled: true, payload: { enabled: true, luck: 9 },
    status: "confirmed", revision: 3, operationId: "req-2"
  }, "2");
  env.fake.emitResponse({
    from: "2", feature: "control", command: "luck.set", status: "ok",
    requestId: "req-1", controlId: "luck", controlRevision: 2
  });
  assert.deepEqual(Array.from(controller.getRows(), row => row.id), ["luck"]);
  assert.equal(env.fake.calls.setSetting.length, 0,
    "the stale acknowledgement never writes the old disabled state");
  assert.equal(published.length, publishedAfterSurfaceChange,
    "the stale acknowledgement publishes nothing");
  assert.equal(errors.length, 0);
  controller.stop();
});

test("Active sync drops a superseded pending disable when another surface confirms a newer revision", () => {
  const env = loadSyncEnv();
  env.fake.setSetting("luck", "state", { enabled: true, luck: 6 }, "2");
  const events = [];
  env.shared.subscribe("luck", event => events.push(clone(event)));
  const { controller, errors } = makeSyncController(env);
  controller.start();
  env.fake.setSendHandler((command, payload, peerId) => {
    env.fake.setRecord("luck", {
      controlId: "luck", enabled: false, payload: clone(payload), status: "pending",
      revision: 2, operationId: "req-1"
    }, peerId);
    return "req-1";
  });
  env.fake.clearCalls();
  assert.equal(controller.toggleOff("luck").ok, true);

  env.fake.setRecord("luck", {
    controlId: "luck", enabled: false, payload: { enabled: false, luck: 6 },
    status: "confirmed", revision: 3, operationId: "req-2"
  }, "2");
  env.fake.emitResponse({
    from: "2", feature: "control", command: "luck.set", status: "ok",
    requestId: "req-2", controlId: "luck", controlRevision: 3
  });
  assert.deepEqual(Array.from(controller.getRows(), row => row.id), []);
  assert.equal(env.fake.calls.setSetting.length, 0,
    "the newer surface owns persistence; the superseded Active request writes nothing");
  assert.equal(events.length, 0, "the superseded Active request publishes nothing");
  assert.equal(errors.length, 0);
  assert.equal(controller.isBusy("luck"), false);
  controller.stop();
});

test("Active sync reconciles pending disables across disconnect/reconnect and control-sync snapshots", () => {
  const env = loadSyncEnv();
  env.fake.setSetting("luck", "state", { enabled: true, luck: 8 }, "2");
  const events = [];
  env.shared.subscribe("luck", event => events.push(clone(event)));
  const { controller, changes, errors } = makeSyncController(env);
  controller.start();
  env.fake.setSendHandler((command, payload, peerId) => {
    env.fake.setRecord("luck", {
      controlId: "luck", enabled: false, payload: clone(payload), status: "pending",
      revision: 2, operationId: "req-1"
    }, peerId);
    return "req-1";
  });
  env.fake.clearCalls();
  assert.equal(controller.toggleOff("luck").ok, true);

  env.fake.setPeer({ id: "2", label: "Puppet", bonded: false, metadata: {} });
  env.fake.emitStatus(env.fake.getPeer());
  assert.deepEqual(Array.from(controller.getRows(), row => [row.id, row.canToggle]), [["luck", false]]);
  assert.equal(controller.isBusy("luck"), true, "pending state survives a disconnect");
  env.fake.setPeer({ id: "2", label: "Puppet", bonded: true, metadata: {} });
  env.fake.emitStatus(env.fake.getPeer());
  assert.deepEqual(Array.from(controller.getRows(), row => [row.id, row.canToggle]), [["luck", true]]);
  assert.equal(controller.isBusy("luck"), true);

  // A remote snapshot confirms the exact requested revision; the pending
  // operation commits once and the snapshot also surfaces unrelated changes.
  env.fake.setRecord("luck", {
    controlId: "luck", enabled: false, payload: { enabled: false, luck: 8 },
    status: "confirmed", revision: 2, operationId: "req-1"
  }, "2");
  env.fake.setRecord("blindness", {
    controlId: "blindness", enabled: true, payload: { blurEnabled: true },
    status: "confirmed", revision: 1, operationId: "sync-blindness"
  }, "2");
  env.fake.emitResponse({
    from: "2", feature: "control-sync", command: "controlState.get", status: "ok",
    result: { controls: [] }
  });
  assert.deepEqual(Array.from(controller.getRows(), row => row.id), ["blindness"],
    "the snapshot confirmation settles the pending row and refreshes other controls");
  assert.equal(controller.isBusy("luck"), false);
  assert.deepEqual(env.fake.calls.setSetting, [["luck", "state", { enabled: false, luck: 8 }, "2"]]);
  assert.equal(events.length, 2);
  assert.equal(errors.length, 0);
  assert.ok(changes.length >= 2);
  controller.stop();
});

test("Active sync Speech Controls disable preserves the complete saved configuration on confirmation", () => {
  const env = loadSyncEnv();
  const speech = {
    enabled: true,
    blockedWords: ["secret"],
    replacements: [{ from: "hate", to: "like", mode: "chance", chance: 100, everyN: 2 }],
    shouting: { enabled: true, threshold: 75 },
    maxWords: { enabled: true, value: 20 },
    minWords: { enabled: false, value: 3 },
    maxCharsPerWord: { enabled: true, value: 9 },
    presets: { enabled: true, animal: "fox", intensity: "strong" }
  };
  env.fake.setSetting("speech-controls", "state", speech, "2");
  const events = [];
  env.shared.subscribe("speech-controls", event => events.push(clone(event)));
  const { controller, errors } = makeSyncController(env);
  controller.start();
  assert.deepEqual(Array.from(controller.getRows(), row => row.id), ["speech-controls"]);
  env.fake.setSendHandler((command, payload, peerId) => {
    assert.equal(command, "speech-controls.set");
    assert.equal(payload.enabled, false);
    env.fake.setRecord("speech-controls", {
      controlId: "speech-controls", enabled: false, payload: clone(payload), status: "pending",
      revision: 2, operationId: "req-1"
    }, peerId);
    return "req-1";
  });
  env.fake.clearCalls();
  assert.equal(controller.toggleOff("speech-controls").ok, true);
  assert.deepEqual(Array.from(controller.getRows(), row => row.id), ["speech-controls"],
    "the row stays while Speech Controls disable is pending");
  assert.equal(env.fake.calls.setSetting.length, 0);
  assert.equal(events.length, 0);
  assert.deepEqual(clone(env.fake.api.getControlSetting("speech-controls", "savedState", null, "2")), speech,
    "the saved configuration is untouched before confirmation");

  const disabled = { ...speech, enabled: false };
  assert.deepEqual(disabled.presets, { enabled: true, animal: "fox", intensity: "strong" },
    "the disable fixture keeps the saved preset selection");
  env.fake.setRecord("speech-controls", {
    controlId: "speech-controls", enabled: false, payload: disabled, status: "confirmed",
    revision: 2, operationId: "req-1"
  }, "2");
  env.fake.emitResponse({
    from: "2", feature: "control", command: "speech-controls.set", status: "ok",
    requestId: "req-1", controlId: "speech-controls", controlRevision: 2
  });
  assert.deepEqual(Array.from(controller.getRows(), row => row.id), []);
  assert.equal(controller.isBusy("speech-controls"), false);
  assert.deepEqual(env.fake.calls.setSetting, [["speech-controls", "state", disabled, "2"]]);
  assert.deepEqual(clone(env.fake.api.getControlSetting("speech-controls", "savedState", null, "2")), disabled,
    "blocked words, replacements, limits and shouting settings are all preserved");
  assert.equal(events.length, 2);
  assert.deepEqual(events[0].state, disabled);
  assert.deepEqual(events[1].state, disabled);
  assert.equal(errors.length, 0);
  controller.stop();
});

test("Active sync validates options and required dependencies fail closed", () => {
  const env = loadSyncEnv();
  assert.throws(() => env.sync.create(), /Active sync options are required/);
  assert.throws(() => env.sync.create({}), /Active sync requires an onChange callback/);
  assert.throws(() => env.sync.create({ onChange() {}, onError: "bad" }), /onError must be a function/);
  assert.throws(() => env.sync.create({ onChange() {}, isVisible: "bad" }), /isVisible must be a function/);

  const saved = {
    model: env.window.PuppetClientActiveModel,
    actions: env.window.PuppetClientActiveActions,
    mini: env.window.PuppetClientMiniShared,
    puppeteer: env.window.PuppetClientPuppeteer
  };
  env.window.PuppetClientActiveModel = undefined;
  assert.throws(() => env.sync.create({ onChange() {}, puppeteer: saved.puppeteer }), /The Active model is unavailable/);
  env.window.PuppetClientActiveModel = saved.model;
  env.window.PuppetClientActiveActions = undefined;
  assert.throws(() => env.sync.create({ onChange() {}, puppeteer: saved.puppeteer }), /The Active actions module is unavailable/);
  env.window.PuppetClientActiveActions = saved.actions;
  env.window.PuppetClientMiniShared = undefined;
  assert.throws(() => env.sync.create({ onChange() {}, puppeteer: saved.puppeteer }), /shared mini-control state bus is unavailable/);
  env.window.PuppetClientMiniShared = saved.mini;
  env.window.PuppetClientPuppeteer = undefined;
  assert.throws(() => env.sync.create({ onChange() {} }), /Puppeteer core is unavailable/);
  env.window.PuppetClientPuppeteer = saved.puppeteer;
  assert.doesNotThrow(() => env.sync.create({ onChange() {} }));
});

class FakeElement {
  constructor(tag) {
    this.tagName = String(tag).toUpperCase();
    this.children = [];
    this.parentNode = null;
    this.attributes = new Map();
    this.listeners = new Map();
    this.textContent = "";
    this.className = "";
    this.hidden = false;
    this.disabled = false;
    this.checked = false;
    this.type = "";
    this.title = "";
    this.dataset = {};
  }
  setAttribute(name, value) {
    this.attributes.set(String(name), String(value));
  }
  getAttribute(name) {
    return this.attributes.has(String(name)) ? this.attributes.get(String(name)) : null;
  }
  addEventListener(type, fn) {
    const list = this.listeners.get(type) || [];
    list.push(fn);
    this.listeners.set(type, list);
  }
  removeEventListener(type, fn) {
    const list = this.listeners.get(type) || [];
    this.listeners.set(type, list.filter(item => item !== fn));
  }
  emit(type, extra = {}) {
    const event = {
      type, target: this, preventDefault() {}, stopPropagation() {}, ...extra
    };
    for (const fn of [...(this.listeners.get(type) || [])]) fn(event);
    return event;
  }
  click() { this.emit("click"); }
  appendChild(node) {
    if (!node) return node;
    if (node.parentNode) node.parentNode.removeChild(node);
    node.parentNode = this;
    this.children.push(node);
    return node;
  }
  append(...nodes) { for (const node of nodes) this.appendChild(node); }
  removeChild(node) {
    const index = this.children.indexOf(node);
    if (index >= 0) this.children.splice(index, 1);
    if (node) node.parentNode = null;
    return node;
  }
  focus() { if (this.ownerDocument) this.ownerDocument.activeElement = this; }
  contains(node) {
    if (!node) return false;
    if (node === this) return true;
    return this.children.some(child => typeof child.contains === "function" && child.contains(node));
  }
  remove() { if (this.parentNode) this.parentNode.removeChild(this); }
}

function findAll(node, predicate, out = []) {
  if (!node) return out;
  if (predicate(node)) out.push(node);
  for (const child of node.children || []) findAll(child, predicate, out);
  return out;
}
function byClass(node, cls) {
  return findAll(node, el => String(el.className || "").split(/\s+/).includes(cls));
}
function textOf(node) {
  let out = node.textContent == null ? "" : String(node.textContent);
  for (const child of node.children || []) out += textOf(child);
  return out;
}
function uiRow(id, title, canToggle = true, extra = {}) {
  return { id, title, workspaceId: id, section: null, canToggle, ...extra };
}

function createUiEnv(options = {}) {
  const document = {
    activeElement: null,
    createElement(tag) {
      const element = new FakeElement(tag);
      element.ownerDocument = document;
      return element;
    }
  };
  const window = { console: silentConsole, document };
  window.window = window;
  const context = vm.createContext({ window, document, console: silentConsole });
  let feature = null;
  const opened = [];
  let openResult = true;
  const syncState = {
    options: null,
    calls: { start: 0, stop: 0, activate: 0, refresh: 0, toggleOff: [] },
    toggle: () => ({ ok: true }),
    busy: new Set()
  };
  window.PuppetClientPuppeteer = {
    registerFeature(definition) {
      feature = definition;
      return () => { feature = null; };
    }
  };
  window.PuppetClientMiniControls = {
    openFullControls(id) {
      opened.push(String(id));
      return openResult;
    }
  };
  if (!options.missingSync) {
    window.PuppetClientActiveSync = {
      create(opts) {
        syncState.options = opts;
        return {
          start() { syncState.calls.start += 1; return this; },
          stop() { syncState.calls.stop += 1; },
          activate() { syncState.calls.activate += 1; },
          refresh() { syncState.calls.refresh += 1; },
          toggleOff(id) {
            syncState.calls.toggleOff.push(String(id));
            return syncState.toggle(String(id));
          },
          isBusy(id) { return syncState.busy.has(String(id)); },
          getRows() { return []; }
        };
      }
    };
  }
  vm.runInContext(read("UI/Active-Panel.js"), context, { filename: "UI/Active-Panel.js" });
  return {
    window, document, context, feature, syncState,
    opened: () => opened,
    setOpenResult(value) { openResult = value; }
  };
}

function mountPanel(env) {
  const workspace = new FakeElement("section");
  const unmount = env.feature.mount({}, workspace);
  return { workspace, unmount };
}

function pushRows(env, rows) {
  env.syncState.options.onChange(rows);
}

test("Active workspace registers natively, shows the compact empty state and renders every catalogue row with exactly three elements", () => {
  const { model } = loadModelEnv();
  const descriptors = clone(model.describe());
  const env = createUiEnv();
  assert.ok(env.feature, "Active feature registers");
  assert.equal(env.feature.id, "active");
  assert.equal(env.feature.title, "Active");
  assert.equal(typeof env.feature.mount, "function");
  assert.equal(typeof env.feature.activate, "function");

  const { workspace, unmount } = mountPanel(env);
  const root = byClass(workspace, "pc-active")[0];
  assert.ok(root, "Active native workspace root exists");
  assert.equal(root.getAttribute("data-active-workspace"), "active");
  const headings = findAll(workspace, node => node.tagName === "H1");
  assert.equal(headings.length, 1);
  assert.equal(headings[0].textContent, "Active");
  const empty = byClass(workspace, "pc-active-empty")[0];
  const list = byClass(workspace, "pc-active-list")[0];
  assert.equal(empty.hidden, false, "empty state is visible before rows arrive");
  assert.equal(list.hidden, true);
  assert.equal(textOf(empty), "Nothing active right nowYour active features will appear here when enabled.");
  assert.deepEqual(findAll(empty, node => !!node.tagName).map(node => node.textContent).filter(Boolean),
    ["Nothing active right now", "Your active features will appear here when enabled."]);
  assert.equal(list.getAttribute("role"), "list");
  assert.equal(list.getAttribute("aria-label"), "Active features");

  pushRows(env, descriptors.map(entry => ({ ...entry, canToggle: true })));
  assert.equal(list.hidden, false);
  assert.equal(empty.hidden, true);
  const rows = byClass(workspace, "pc-active-row");
  assert.equal(rows.length, 19, "all catalogue controls plus Watermark render");
  assert.deepEqual(rows.map(row => row.getAttribute("data-active-feature")), descriptors.map(entry => entry.id), "rows follow the model's sorted order");
  assert.ok(rows.every(row => row.getAttribute("role") === "listitem"));
  for (let index = 0; index < rows.length; index += 1) {
    const row = rows[index];
    const title = descriptors[index].title;
    assert.equal(row.children.length, 3, title + " has exactly three row elements");
    assert.deepEqual(row.children.map(child => child.tagName), ["SPAN", "INPUT", "BUTTON"]);
    const [name, toggle, open] = row.children;
    assert.equal(name.textContent, title);
    assert.equal(name.title, title);
    assert.equal(toggle.type, "checkbox");
    assert.equal(toggle.checked, true);
    assert.equal(toggle.disabled, false);
    assert.equal(toggle.textContent, "");
    assert.equal(toggle.getAttribute("aria-label"), "Turn off " + title);
    assert.equal(open.type, "button");
    assert.equal(open.textContent, "↗");
    assert.equal(open.getAttribute("aria-label"), "Open " + title + " controls");
    assert.equal(open.getAttribute("title"), "Open full controls");
    const visible = textOf(row);
    assert.equal(visible, title + "↗", "row text contains only the feature name and shortcut glyph");
    assert.equal(/[0-9%]/.test(visible), false, title + " row has no numbers or percentages");
    assert.equal(/\b(intensity|mode|modes|timer|timers|description|percentage)\b/i.test(visible), false,
      title + " row has no mode/timer/intensity/description text");
    assert.equal(row.listeners.has("click"), false, title + " row itself is not clickable");
  }
  const style = findAll(root, node => node.tagName === "STYLE")[0];
  assert.ok(style, "scoped style node is present");
  for (const token of ["var(--pc-accent-rgb)", "var(--pc-surface-2)", "var(--pc-border-accent)",
    "min-width:0", "grid-template-columns:minmax(0,1fr) auto auto", "text-overflow:ellipsis",
    ":focus-visible", "prefers-reduced-motion", "forced-colors", "max-width:420px"]) {
    assert.ok(style.textContent.includes(token), "Active CSS keeps " + token);
  }

  pushRows(env, [uiRow("perception", "Cannot Notice Extremely Long Restraint Changes Without Wrapping Around")]);
  const longRows = byClass(workspace, "pc-active-row");
  assert.equal(longRows.length, 1);
  assert.equal(longRows[0].children.length, 3);
  assert.equal(longRows[0].children[0].textContent, "Cannot Notice Extremely Long Restraint Changes Without Wrapping Around");
  assert.equal(longRows[0].children[0].title, "Cannot Notice Extremely Long Restraint Changes Without Wrapping Around");
  pushRows(env, []);
  assert.equal(byClass(workspace, "pc-active-row").length, 0);
  assert.equal(empty.hidden, false);
  assert.equal(list.hidden, true);
  unmount();
});

test("Active workspace updates rows incrementally, reuses DOM nodes and updates accessible labels", () => {
  const env = createUiEnv();
  const { workspace, unmount } = mountPanel(env);
  pushRows(env, [uiRow("blindness", "Blindness"), uiRow("luck", "Luck")]);
  let rows = byClass(workspace, "pc-active-row");
  const blindnessRow = rows[0];
  const luckRow = rows[1];
  const luckToggle = luckRow.children[1];

  pushRows(env, [uiRow("blindness", "Blindness"), uiRow("tunnel-vision", "Tunnel Vision")]);
  rows = byClass(workspace, "pc-active-row");
  assert.equal(rows.length, 2);
  assert.equal(rows[0], blindnessRow, "the unchanged row DOM node is reused");
  assert.equal(rows[1].getAttribute("data-active-feature"), "tunnel-vision");
  assert.notEqual(rows[1], luckRow);
  assert.equal(luckRow.parentNode, null, "removed row is detached");
  const tunnelRow = rows[1];

  pushRows(env, [uiRow("blindness", "Blindness"), uiRow("tunnel-vision", "Tunnel Vision"), uiRow("type", "Type")]);
  rows = byClass(workspace, "pc-active-row");
  assert.equal(rows[0], blindnessRow);
  assert.equal(rows[1], tunnelRow);
  assert.equal(rows[2].getAttribute("data-active-feature"), "type");

  pushRows(env, [uiRow("blindness", "Blindness Renamed"), uiRow("type", "Type", false)]);
  rows = byClass(workspace, "pc-active-row");
  assert.equal(rows[0], blindnessRow, "still the same row after title/toggle updates");
  assert.equal(blindnessRow.children[0].textContent, "Blindness Renamed");
  assert.equal(blindnessRow.children[1].getAttribute("aria-label"), "Turn off Blindness Renamed");
  assert.equal(blindnessRow.children[2].getAttribute("aria-label"), "Open Blindness Renamed controls");
  assert.equal(tunnelRow.parentNode, null);
  assert.equal(rows[1].children[1].disabled, true, "unverified tether disables the toggle");
  assert.equal(rows[1].children[1].title, "Select a verified Puppet tether to change this feature.");

  pushRows(env, [uiRow("blindness", "Blindness Renamed"), uiRow("type", "Type", true)]);
  assert.equal(byClass(workspace, "pc-active-row")[1].children[1].disabled, false);
  assert.equal(byClass(workspace, "pc-active-row")[1].children[1].title, "Turn off Type");
  unmount();
});

test("Active workspace toggles through the sync controller, shows errors outside rows and opens only the existing full workspace", () => {
  const env = createUiEnv();
  const { workspace, unmount } = mountPanel(env);
  pushRows(env, [uiRow("blindness", "Blindness"), uiRow("luck", "Luck")]);
  let rows = byClass(workspace, "pc-active-row");
  const blindnessRow = rows[0];
  const blindnessToggle = blindnessRow.children[1];

  env.syncState.toggle = id => {
    pushRows(env, [uiRow("luck", "Luck")]);
    return { ok: true };
  };
  blindnessToggle.checked = false;
  blindnessToggle.emit("change");
  assert.deepEqual(env.syncState.calls.toggleOff, ["blindness"]);
  assert.equal(env.opened().length, 0, "toggling never opens a workspace");
  rows = byClass(workspace, "pc-active-row");
  assert.equal(rows.length, 1, "row removal comes from the sync onChange callback");
  assert.equal(rows[0].getAttribute("data-active-feature"), "luck");

  const luckToggle = rows[0].children[1];
  env.syncState.toggle = () => ({ ok: false, error: "Puppet refused." });
  luckToggle.checked = false;
  luckToggle.emit("change");
  assert.equal(luckToggle.checked, true, "a failed toggle restores the checked state");
  assert.equal(luckToggle.disabled, false);
  const status = byClass(workspace, "pc-active-status")[0];
  assert.equal(status.hidden, false);
  assert.equal(status.textContent, "Puppet refused.");
  assert.equal(findAll(rows[0], node => node === status).length, 0, "errors stay outside the feature row");
  assert.equal(byClass(workspace, "pc-active-row").length, 1);
  assert.equal(env.opened().length, 0, "a failed toggle never navigates");

  pushRows(env, [uiRow("luck", "Luck")]);
  assert.equal(status.hidden, false, "unrelated row reconciliation does not clear the previous error");
  const busyToggle = byClass(workspace, "pc-active-row")[0].children[1];
  env.syncState.toggle = () => ({ ok: false, busy: true });
  busyToggle.checked = false;
  busyToggle.emit("change");
  assert.equal(busyToggle.checked, true, "busy duplicate rejection restores the toggle");
  assert.equal(status.hidden, true, "a new toggle attempt clears the previous error and busy rejection adds none");
  assert.equal(byClass(workspace, "pc-active-row").length, 1);

  env.syncState.toggle = () => ({ ok: true });
  pushRows(env, [
    uiRow("blindness", "Blindness"),
    uiRow("text-overlay-watermark", "Watermark", true, { workspaceId: "text-overlay", section: "watermark" })
  ]);
  rows = byClass(workspace, "pc-active-row");
  const buttons = byClass(workspace, "pc-active-open");
  const togglesBefore = env.syncState.calls.toggleOff.length;
  buttons[0].click();
  assert.deepEqual(env.opened(), ["blindness"]);
  assert.equal(env.syncState.calls.toggleOff.length, togglesBefore, "opening controls never toggles the feature");
  assert.equal(rows[0].children[1].checked, true);
  buttons[1].click();
  assert.deepEqual(env.opened(), ["blindness", "text-overlay-watermark"],
    "Watermark passes its independent window id to the existing opener");
  assert.equal(env.syncState.calls.toggleOff.length, togglesBefore);

  env.setOpenResult(false);
  buttons[0].click();
  assert.equal(status.hidden, false);
  assert.match(status.textContent, /Could not open full controls for Blindness/);
  assert.equal(env.syncState.calls.toggleOff.length, togglesBefore);

  env.syncState.options.onError("Sync failed.");
  assert.equal(status.hidden, false);
  assert.equal(status.textContent, "Sync failed.");
  unmount();
});

test("Active workspace keeps keyboard focus usable when a row disappears and announces the empty state", () => {
  const env = createUiEnv();
  const { workspace, unmount } = mountPanel(env);
  const empty = byClass(workspace, "pc-active-empty")[0];
  assert.equal(empty.getAttribute("role"), "status");
  assert.equal(empty.getAttribute("aria-live"), "polite");
  pushRows(env, [uiRow("blindness", "Blindness"), uiRow("luck", "Luck"), uiRow("type", "Type")]);
  let rows = byClass(workspace, "pc-active-row");
  rows[1].children[2].focus();
  assert.equal(env.document.activeElement, rows[1].children[2]);
  pushRows(env, [uiRow("blindness", "Blindness"), uiRow("luck", "Luck")]);
  assert.equal(env.document.activeElement, rows[1].children[2], "focus stays on its own row when another row is removed");

  rows = byClass(workspace, "pc-active-row");
  rows[1].children[1].focus();
  env.syncState.toggle = () => {
    pushRows(env, [uiRow("blindness", "Blindness")]);
    return { ok: true };
  };
  rows[1].children[1].checked = false;
  rows[1].children[1].emit("change");
  rows = byClass(workspace, "pc-active-row");
  assert.equal(rows.length, 1);
  assert.equal(env.document.activeElement, rows[0].children[1], "focus moves to the next remaining row toggle");

  env.syncState.toggle = () => {
    pushRows(env, []);
    return { ok: true };
  };
  rows[0].children[1].focus();
  rows[0].children[1].checked = false;
  rows[0].children[1].emit("change");
  assert.equal(env.document.activeElement, empty, "focus moves to the announced empty state when the last row disappears");
  unmount();
});

test("Active workspace cleans up completely and fails closed when the sync module is unavailable", () => {
  const env = createUiEnv();
  const { workspace, unmount } = mountPanel(env);
  pushRows(env, [uiRow("luck", "Luck")]);
  assert.equal(env.syncState.calls.start, 1);
  assert.equal(env.syncState.calls.activate >= 1, true, "activation refreshes the workspace");
  assert.equal(byClass(workspace, "pc-active-row").length, 1);
  unmount();
  assert.equal(env.syncState.calls.stop, 1, "cleanup stops the sync controller");
  assert.equal(workspace.children.length, 0, "cleanup removes the workspace root");
  assert.equal(findAll(workspace, node => node !== workspace).length, 0);
  assert.doesNotThrow(() => env.feature.activate());

  const missing = createUiEnv({ missingSync: true });
  const missingMount = mountPanel(missing);
  const unavailable = byClass(missingMount.workspace, "pc-active-unavailable")[0];
  assert.ok(unavailable, "fail-closed notice is rendered");
  assert.equal(unavailable.hidden, false);
  assert.match(textOf(unavailable), /Active is unavailable/);
  assert.match(textOf(unavailable), /Active sync is not loaded/);
  assert.equal(byClass(missingMount.workspace, "pc-active-list")[0].hidden, true);
  assert.equal(byClass(missingMount.workspace, "pc-active-empty")[0].hidden, true);
  assert.doesNotThrow(() => missingMount.unmount());
});

test("Active runtime modules are lightweight: no polling, timers, observers, scans, network, unsafe HTML or direct storage", () => {
  const sources = Object.fromEntries(activeFiles.map(file => [file, read(file)]));
  for (const file of activeFiles) {
    const source = sources[file];
    assert.equal(/\b(?:setTimeout|setInterval|requestAnimationFrame|MutationObserver|ResizeObserver)\b/.test(source), false,
      file + " adds no timers, animation frames or observers");
    assert.equal(/\b(?:fetch|XMLHttpRequest|WebSocket)\b/.test(source), false, file + " performs no network access");
    assert.equal(/\b(?:innerHTML|outerHTML|insertAdjacentHTML|querySelector|querySelectorAll)\b/.test(source), false,
      file + " uses no unsafe HTML or DOM scans");
    assert.equal(/\beval\s*\(/.test(source), false, file + " uses no eval");
    assert.equal(source.includes("new Function"), false, file + " uses no new Function");
    assert.equal(/\b(?:localStorage|ExtensionSettings|ServerPlayerExtensionSettingsSync)\b/.test(source), false,
      file + " uses no direct storage");
  }
  for (const file of activeFiles.slice(0, 3)) {
    assert.equal(/\bdocument\b/.test(sources[file]), false, file + " is DOM-free");
  }
  const ui = sources["UI/Active-Panel.js"];
  assert.equal(/\bdocument\.(?:querySelector|querySelectorAll|getElementsBy|body|head)\b/.test(ui), false,
    "UI builds its own nodes with createElement only");
  assert.ok(ui.includes("PuppetClientActiveSync"));
  assert.ok(ui.includes("openFullControls"));
  assert.ok(ui.includes("textContent"));
  assert.equal(/\bactive\b[^\n]*\.map\([^\n]*querySelector/.test(ui), false);
});

test("Active workspace is wired into runtime-2 between Control and Logs and uses shared navigation styling", () => {
  const runtime2 = config.BUNDLES["dist/Puppet-Client.runtime-2.js"];
  const runtime1 = config.BUNDLES["dist/Puppet-Client.runtime-1.js"];
  assert.ok(Array.isArray(runtime2));
  const positions = activeFiles.map(file => runtime2.indexOf(file));
  for (let index = 0; index < activeFiles.length; index += 1) {
    assert.notEqual(positions[index], -1, activeFiles[index] + " is part of runtime-2");
    assert.equal(runtime1.includes(activeFiles[index]), false, activeFiles[index] + " is not eager-loaded in runtime-1");
    assert.equal(runtime2.filter(item => item === activeFiles[index]).length, 1, activeFiles[index] + " appears once");
  }
  assert.ok(positions[0] < positions[1] && positions[1] < positions[2] && positions[2] < positions[3],
    "Active modules load in Model, Actions, Sync, Panel order");
  const controlIndex = runtime2.indexOf("UI/Control-Panel.js");
  const logsIndex = runtime2.indexOf("UI/Logs-Panel.js");
  assert.ok(controlIndex >= 0 && logsIndex >= 0);
  assert.ok(controlIndex < positions[0], "Active loads after the Control workspace");
  assert.ok(positions[3] < logsIndex, "Active loads before Logs so the nav order is Dashboard, Tethering, Control, Active, Logs");

  const core = read("Core/Puppeteer-Core.js");
  assert.equal(core.includes('.pc-nav-button[data-feature="active"]'), false,
    "Active uses the shared navigation styling with no special selector, dot, glow or pseudo-element");
  assert.equal(/\.pc-nav-button[^{}]*data-feature[^{}]*active/.test(core), false,
    "Active has no special .pc-nav-button selector under any quoting or spelling variant");
  assert.match(core, /\.pc-nav-button\{/);
  assert.match(core, /\.pc-nav-button:hover\{/);
  assert.match(core, /\.pc-nav-button\.active\{/);
  assert.match(core, /\.pc-nav-button:focus-visible\{/);
  const panel = read("UI/Active-Panel.js");
  assert.match(panel, /id:\s*"active"/);
  assert.match(panel, /title:\s*"Active"/);
  assert.match(panel, /registerFeature\(/);
});
