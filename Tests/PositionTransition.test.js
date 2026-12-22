"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const root = path.resolve(__dirname, "..");
const read = relative => fs.readFileSync(path.join(root, relative), "utf8");
const plain = value => (value === undefined ? undefined : JSON.parse(JSON.stringify(value)));

function createPlanner() {
  const window = { console: { info() {}, warn() {}, error() {} } };
  window.window = window;
  const sandbox = vm.createContext({
    window, console: window.console, JSON, Object, Array, Number, String, Boolean, Map, Set
  });
  vm.runInContext(read("Features/Position-Controller-Shared.js"), sandbox, {
    filename: "Features/Position-Controller-Shared.js"
  });
  vm.runInContext(read("Features/Position-Transition.js"), sandbox, {
    filename: "Features/Position-Transition.js"
  });
  return { window, shared: window.PuppetClientPositionShared, plan: window.PuppetClientPositionTransition };
}

test("transition planner is frozen and exposes the shared contract", () => {
  const { plan } = createPlanner();
  assert.ok(plan);
  assert.equal(Object.isFrozen(plan), true);
  for (const key of ["planSet", "planRestore", "planReset", "syncPayload", "effectiveIndividual"]) {
    assert.equal(typeof plan[key], "function", "missing planner method: " + key);
  }
});

test("planSet omits unchanged components and applies lower before upper", () => {
  const { plan } = createPlanner();
  const current = { BodyUpper: "Yoked", BodyLower: "BaseLower" };

  const same = plan.planSet(current, { upperPose: "Yoked", lowerPose: "BaseLower", fullPose: null });
  assert.equal(same.alreadyCurrent, true);
  assert.deepEqual(plain(same.calls), []);
  assert.deepEqual(plain(same.targetMapping), { BodyUpper: "Yoked", BodyLower: "BaseLower" });

  const lowerOnly = plan.planSet(current, { upperPose: "Yoked", lowerPose: "Kneel", fullPose: null });
  assert.equal(lowerOnly.alreadyCurrent, false);
  assert.deepEqual(plain(lowerOnly.calls), ["Kneel"]);

  const both = plan.planSet(current, { upperPose: "OverTheHead", lowerPose: "KneelingSpread", fullPose: null });
  assert.equal(both.alreadyCurrent, false);
  assert.deepEqual(plain(both.calls), ["KneelingSpread", "OverTheHead"],
    "lower pose is applied before upper pose");

  const upperOnly = plan.planSet(current, { upperPose: "BackBoxTie", lowerPose: "BaseLower", fullPose: null });
  assert.deepEqual(plain(upperOnly.calls), ["BackBoxTie"]);
});

test("planSet fills default categories for partial and empty mappings", () => {
  const { plan } = createPlanner();
  const partial = plan.planSet({ BodyUpper: "Yoked" }, { upperPose: "Yoked", lowerPose: "Kneel", fullPose: null });
  assert.equal(partial.alreadyCurrent, false);
  assert.deepEqual(plain(partial.calls), ["Kneel"], "missing lower category defaults to BaseLower");

  const alreadyDefault = plan.planSet({ BodyUpper: "BaseUpper" }, {
    upperPose: "BaseUpper", lowerPose: "BaseLower", fullPose: null
  });
  assert.equal(alreadyDefault.alreadyCurrent, true);
  assert.deepEqual(plain(alreadyDefault.calls), []);

  const emptyDefaults = plan.planSet({}, { upperPose: "BaseUpper", lowerPose: "BaseLower", fullPose: null });
  assert.equal(emptyDefaults.alreadyCurrent, true, "an unmapped character is effectively in the default pose");
  assert.deepEqual(plain(emptyDefaults.calls), []);

  const emptyCustom = plan.planSet({}, { upperPose: "Yoked", lowerPose: "Kneel", fullPose: null });
  assert.equal(emptyCustom.alreadyCurrent, false);
  assert.deepEqual(plain(emptyCustom.calls), ["Kneel", "Yoked"],
    "missing categories compare against the BaseUpper/BaseLower defaults");
});

test("planSet enters and switches All Fours with a single BodyFull call", () => {
  const { plan } = createPlanner();
  const enter = plan.planSet({ BodyUpper: "Yoked", BodyLower: "Kneel" }, {
    upperPose: null, lowerPose: null, fullPose: "AllFours"
  });
  assert.equal(enter.alreadyCurrent, false);
  assert.deepEqual(plain(enter.calls), ["AllFours"]);
  assert.deepEqual(plain(enter.targetMapping), { BodyFull: "AllFours" });

  const already = plan.planSet({ BodyFull: "AllFours" }, {
    upperPose: null, lowerPose: null, fullPose: "AllFours"
  });
  assert.equal(already.alreadyCurrent, true);
  assert.deepEqual(plain(already.calls), []);

  const switchOtherFull = plan.planSet({ BodyFull: "Hogtied" }, {
    upperPose: null, lowerPose: null, fullPose: "AllFours"
  });
  assert.equal(switchOtherFull.alreadyCurrent, false);
  assert.deepEqual(plain(switchOtherFull.calls), ["AllFours"],
    "an unsupported full pose is replaced by one native BodyFull call");
});

test("planSet leaves All Fours with optimised lower-then-upper calls", () => {
  const { plan } = createPlanner();
  const full = { BodyFull: "AllFours" };

  const toDefault = plan.planSet(full, { upperPose: "BaseUpper", lowerPose: "BaseLower", fullPose: null });
  assert.equal(toDefault.alreadyCurrent, false);
  assert.deepEqual(plain(toDefault.calls), ["BaseLower"],
    "individual PoseSetActive restores BaseUpper automatically, so no second call is needed");
  assert.deepEqual(plain(toDefault.targetMapping), { BodyUpper: "BaseUpper", BodyLower: "BaseLower" });

  const toKneelOnly = plan.planSet(full, { upperPose: "BaseUpper", lowerPose: "Kneel", fullPose: null });
  assert.deepEqual(plain(toKneelOnly.calls), ["Kneel"]);

  const toBoth = plan.planSet(full, { upperPose: "Yoked", lowerPose: "KneelingSpread", fullPose: null });
  assert.equal(toBoth.alreadyCurrent, false);
  assert.deepEqual(plain(toBoth.calls), ["KneelingSpread", "Yoked"]);
  assert.deepEqual(plain(toBoth.targetMapping), { BodyUpper: "Yoked", BodyLower: "KneelingSpread" });

  const fromHogtied = plan.planSet({ BodyFull: "Hogtied" }, {
    upperPose: "OverTheHead", lowerPose: "LegsClosed", fullPose: null
  });
  assert.deepEqual(plain(fromHogtied.calls), ["LegsClosed", "OverTheHead"]);
});

test("planReset returns to neutral individual poses without redundant calls", () => {
  const { plan } = createPlanner();
  const fromFull = plan.planReset({ BodyFull: "AllFours" });
  assert.equal(fromFull.alreadyCurrent, false);
  assert.deepEqual(plain(fromFull.calls), ["BaseLower"]);
  assert.deepEqual(plain(fromFull.targetMapping), { BodyUpper: "BaseUpper", BodyLower: "BaseLower" });

  const fromCustom = plan.planReset({ BodyUpper: "BackCuffs", BodyLower: "KneelingSpread" });
  assert.deepEqual(plain(fromCustom.calls), ["BaseLower", "BaseUpper"]);

  const fromDefault = plan.planReset({ BodyUpper: "BaseUpper", BodyLower: "BaseLower" });
  assert.equal(fromDefault.alreadyCurrent, true);
  assert.deepEqual(plain(fromDefault.calls), []);
});

test("planRestore restores raw snapshots including unsupported full poses", () => {
  const { plan } = createPlanner();
  const toHogtied = plan.planRestore({ BodyUpper: "Yoked", BodyLower: "Kneel" }, { BodyFull: "Hogtied" });
  assert.equal(toHogtied.alreadyCurrent, false);
  assert.deepEqual(plain(toHogtied.calls), ["Hogtied"]);
  assert.deepEqual(plain(toHogtied.targetMapping), { BodyFull: "Hogtied" });

  const hogtiedAlready = plan.planRestore({ BodyFull: "Hogtied" }, { BodyFull: "Hogtied" });
  assert.equal(hogtiedAlready.alreadyCurrent, true, "raw unsupported full pose is still compared exactly");
  assert.deepEqual(plain(hogtiedAlready.calls), []);

  const toIndividual = plan.planRestore({ BodyFull: "AllFours" }, { BodyUpper: "BackCuffs", BodyLower: "LegsClosed" });
  assert.equal(toIndividual.alreadyCurrent, false);
  assert.deepEqual(plain(toIndividual.calls), ["LegsClosed", "BackCuffs"]);

  const alreadyIndividual = plan.planRestore({ BodyUpper: "BaseUpper", BodyLower: "BaseLower" }, {});
  assert.equal(alreadyIndividual.alreadyCurrent, true, "missing snapshot categories restore to defaults");

  const noSnapshot = plan.planRestore({ BodyUpper: "Yoked" }, null);
  assert.equal(noSnapshot.alreadyCurrent, true);
  assert.deepEqual(plain(noSnapshot.calls), []);
});

test("planSet and planReset validate targets without throwing", () => {
  const { plan } = createPlanner();
  assert.deepEqual(plain(plan.planSet({ BodyUpper: "Yoked" }, null)),
    { alreadyCurrent: false, calls: [], targetMapping: null });
  assert.deepEqual(plain(plan.planSet(null, { upperPose: "NotAPose", lowerPose: "Kneel" })),
    { alreadyCurrent: false, calls: [], targetMapping: null });
  assert.deepEqual(plain(plan.planSet("allfours", { fullPose: "NotAFullPose" })),
    { alreadyCurrent: false, calls: [], targetMapping: null });
  const legacy = plan.planSet({ BodyUpper: "Yoked", BodyLower: "Kneel" }, "allfours");
  assert.deepEqual(plain(legacy.calls), ["AllFours"], "legacy allfours id resolves to BodyFull");
  assert.equal(plan.effectiveIndividual({ BodyFull: "AllFours" }), null);
  assert.equal(plan.effectiveIndividual({ BodyFull: "Hogtied" }), null);
  assert.deepEqual(plain(plan.effectiveIndividual({})),
    { upperPose: "BaseUpper", lowerPose: "BaseLower", fullPose: null });
});

test("syncPayload returns a fresh pose array for ServerSend", () => {
  const { plan } = createPlanner();
  const source = ["BodyUpper", "BodyLower"];
  const payload = plan.syncPayload(source);
  assert.deepEqual(plain(payload), { Pose: ["BodyUpper", "BodyLower"] });
  payload.Pose.push("Mutated");
  assert.deepEqual(plain(source), ["BodyUpper", "BodyLower"], "source array is not shared");
  assert.notEqual(plan.syncPayload(source).Pose, plan.syncPayload(source).Pose);
  assert.deepEqual(plain(plan.syncPayload(null)), { Pose: [] });
  assert.deepEqual(plain(plan.syncPayload("AllFours")), { Pose: [] });
});
