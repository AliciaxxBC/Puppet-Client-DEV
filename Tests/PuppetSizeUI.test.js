"use strict";

// Focused Puppet Size workspace and mini-control checks. These tests use the
// project FakeDocument harness and do not replace live Bondage Club checks.
const test = require("node:test");
const assert = require("node:assert/strict");
const {
  loadWorkspace, makeContext, makeSnapshot, mount, plain,
  sliderNode, lockNode, valueNode, nativeNode, effectiveNode, statusText,
  resetNode, setChecked, listenerCount, dispatchEvent, pointerDown,
  pointerRelease, presencePeer, makeMiniApi
} = require("./PuppetSizeUIHarness.js");

const MINUS = "\u2212";

function snapshot155(overrides = {}) {
  return makeSnapshot({
    adjustmentCm: -150,
    lockEnabled: false,
    nativeHeightCm: 155,
    nativeHeightRatio: 0.9,
    nativeHeightAsset: "H0900",
    baseRatio: 0.9,
    targetRatio: 0.6,
    effectiveRatio: 0.6,
    effectiveScale: 0.667,
    effectiveHeightCm: 103.3,
    applied: true,
    appliedRatio: 0.6,
    appliedAdjustmentCm: -150,
    appliedHeightCm: 103.3,
    assetName: "PuppetClient_Height_M150",
    localItem: "PuppetClient_Height_M150",
    hookActive: true,
    applicationStatus: "applied",
    synchronised: true,
    pending: false,
    ...overrides
  });
}

function mountWithSnapshot(snap, contextOptions) {
  const env = loadWorkspace();
  const ctx = makeContext(undefined, contextOptions);
  const mounted = mount(env, ctx);
  const getSent = ctx.sent[0];
  assert.equal(getSent.command, "puppetSize.get", "opening the panel requests one snapshot");
  assert.equal(getSent.participantId, "2");
  if (snap) {
    ctx.respond({
      from: "2", command: "puppetSize.get", requestId: getSent.requestId,
      status: "ok", result: snap
    });
  }
  return { env, ctx, ...mounted };
}

test("workspace renders the 155 cm / -150 cm example truthfully with a discrete index slider", () => {
  const { workspace, cleanup } = mountWithSnapshot(snapshot155());
  const slider = sliderNode(workspace);
  assert.ok(slider, "slider exists");
  assert.equal(slider.min, "0");
  assert.equal(slider.max, "23");
  assert.equal(slider.step, "1");
  assert.equal(slider.value, "0", "-150 cm is index 0");
  assert.equal(valueNode(workspace).textContent, MINUS + "150 cm");
  assert.equal(nativeNode(workspace).textContent, "155 cm");
  assert.equal(effectiveNode(workspace).textContent, "\u2248 103 cm");
  const lock = lockNode(workspace);
  assert.equal(lock.checked, false, "selecting -150 cm never enables Lock");
  assert.equal(lock.disabled, false);
  assert.equal(resetNode(workspace).disabled, false);
  cleanup();
});

test("workspace waits for unknown native data and disables offline controls", () => {
  const env = loadWorkspace();
  const ctx = makeContext({ id: "2", label: "Sub", bonded: false, metadata: {} });
  const mounted = mount(env, ctx);
  assert.equal(sliderNode(mounted.workspace).disabled, true);
  assert.equal(lockNode(mounted.workspace).disabled, true);
  assert.match(statusText(mounted.workspace), /Tether not verified/);
  assert.equal(ctx.sent.length, 0, "offline selection does not send commands");
  mounted.cleanup();
});

test("discrete slider input snaps indices, keeps lock independent and coalesces to the latest value", () => {
  const { env, ctx, workspace, cleanup } = mountWithSnapshot(snapshot155());
  const slider = sliderNode(workspace);
  // Arbitrary intermediate values are snapped to integer indices, never sent.
  slider.value = "20.4";
  slider.dispatch("input");
  assert.equal(slider.value, "20");
  assert.equal(valueNode(workspace).textContent, "+50 cm");
  assert.equal(lockNode(workspace).checked, false);
  assert.equal(env.timers.pending(), 1, "input debounce is scheduled once");

  slider.value = "7.2";
  slider.dispatch("input");
  slider.value = "23";
  slider.dispatch("input");
  assert.equal(slider.value, "23");
  assert.equal(valueNode(workspace).textContent, "+80 cm");
  assert.equal(env.timers.pending(), 1, "rapid movement keeps one bounded timer");
  env.timers.advance(150);
  const sets = ctx.sent.filter(item => item.command === "puppetSize.set");
  assert.equal(sets.length, 1, "only the latest selection is sent");
  assert.deepEqual(plain(sets[0].payload), { adjustmentCm: 80, lockEnabled: false });
  cleanup();
});

test("keyboard controls step exact 10 cm increments and flush on keyup", () => {
  const { ctx, workspace, cleanup } = mountWithSnapshot(snapshot155({ adjustmentCm: 0, applied: false, localItem: null }));
  const slider = sliderNode(workspace);
  assert.equal(slider.value, "15", "0 cm is index 15");
  slider.dispatch("keydown", { key: "ArrowRight" });
  assert.equal(slider.value, "16");
  assert.equal(valueNode(workspace).textContent, "+10 cm");
  slider.dispatch("keyup", { key: "ArrowRight" });
  let sets = ctx.sent.filter(item => item.command === "puppetSize.set");
  assert.equal(sets.length, 1);
  assert.deepEqual(plain(sets[0].payload), { adjustmentCm: 10, lockEnabled: false });
  ctx.respond({
    from: "2", command: "puppetSize.set", requestId: sets[0].requestId, status: "ok", result: snapshot155({
      adjustmentCm: 10, applied: true, appliedAdjustmentCm: 10
    })
  });
  slider.dispatch("keydown", { key: "End" });
  slider.dispatch("keyup", { key: "End" });
  assert.equal(slider.value, "23");
  assert.equal(valueNode(workspace).textContent, "+80 cm");
  sets = ctx.sent.filter(item => item.command === "puppetSize.set");
  assert.deepEqual(plain(sets[1].payload), { adjustmentCm: 80, lockEnabled: false });
  cleanup();
});

test("pointer drag snaps to indices, releases outside and finalizes once", () => {
  const { env, ctx, workspace, cleanup } = mountWithSnapshot(snapshot155());
  const slider = sliderNode(workspace);
  const rect = slider.getBoundingClientRect();
  pointerDown(env, slider, 7);
  // Move to index 0 (-150 cm) then index 23 (+80 cm) far across the track.
  dispatchEvent(env, slider, "pointermove", {
    pointerId: 7, clientX: rect.left, clientY: rect.top + 5
  });
  assert.equal(slider.value, "0");
  dispatchEvent(env, slider, "pointermove", {
    pointerId: 7, clientX: rect.left + rect.width, clientY: rect.top + 5
  });
  assert.equal(slider.value, "23");
  assert.equal(valueNode(workspace).textContent, "+80 cm");
  pointerRelease(env, slider, "pointerup", 7);
  const sets = ctx.sent.filter(item => item.command === "puppetSize.set");
  assert.equal(sets.length, 1, "release outside flushes once");
  assert.deepEqual(plain(sets[0].payload), { adjustmentCm: 80, lockEnabled: false });
  assert.equal(listenerCount(env.window), 0, "global drag listeners are removed");
  cleanup();
});

test("lock enforces the selected value, slider movement does not toggle lock, and Reset sends clear", () => {
  const { ctx, workspace, cleanup } = mountWithSnapshot(snapshot155());
  const lock = lockNode(workspace);
  const reset = resetNode(workspace);
  setChecked(lock, true);
  let sets = ctx.sent.filter(item => item.command === "puppetSize.set");
  assert.deepEqual(plain(sets.at(-1).payload), { adjustmentCm: -150, lockEnabled: true });
  ctx.respond({
    from: "2", command: "puppetSize.set", requestId: sets.at(-1).requestId,
    status: "ok", result: snapshot155({ lockEnabled: true })
  });
  assert.equal(lock.checked, true);
  assert.match(effectiveNode(workspace).textContent, /103/);

  reset.click();
  const clears = ctx.sent.filter(item => item.command === "puppetSize.clear");
  assert.equal(clears.length, 1, "Reset uses the explicit clear command");
  assert.deepEqual(plain(clears[0].payload), {});
  assert.equal(valueNode(workspace).textContent, "0 cm");
  assert.equal(lock.checked, false, "Reset turns lock off");
  assert.equal(reset.disabled, true, "Reset disables at defaults while clear settles");
  ctx.respond({
    from: "2", command: "puppetSize.clear", requestId: clears[0].requestId,
    status: "ok", result: snapshot155({
      adjustmentCm: 0, lockEnabled: false, applied: false, appliedAdjustmentCm: 0,
      appliedRatio: 0.9, targetRatio: 0.9, effectiveRatio: 0.9, effectiveHeightCm: 155,
      localItem: null, assetName: "PuppetClient_Height_0", synchronised: true
    })
  });
  assert.equal(effectiveNode(workspace).textContent, "\u2248 155 cm");
  assert.equal(reset.disabled, true);
  cleanup();
});

test("presence updates synchronize state without a command and stale responses are ignored", () => {
  const { ctx, workspace, cleanup } = mountWithSnapshot(snapshot155());
  const before = ctx.sent.length;
  ctx.participantStatus({
    id: "2", bonded: true,
    metadata: { puppetSize: snapshot155({ adjustmentCm: -40, lockEnabled: false, applied: true,
      appliedAdjustmentCm: -40, appliedRatio: 0.7, targetRatio: 0.7, effectiveRatio: 0.7,
      effectiveHeightCm: 120.6, assetName: "PuppetClient_Height_M40" }) }
  });
  assert.equal(valueNode(workspace).textContent, MINUS + "40 cm");
  assert.equal(sliderNode(workspace).value, "11");
  assert.equal(ctx.sent.length, before, "presence synchronization sends nothing");
  // Stale response from an earlier request cannot overwrite current selection.
  ctx.respond({
    from: "2", command: "puppetSize.get", requestId: 1, status: "ok",
    result: snapshot155({ adjustmentCm: 80 })
  });
  assert.equal(valueNode(workspace).textContent, MINUS + "40 cm");
  cleanup();
});

test("closing mid-drag removes global listeners and leaves no pending timers", () => {
  const { env, ctx, workspace, cleanup } = mountWithSnapshot(snapshot155());
  const slider = sliderNode(workspace);
  pointerDown(env, slider, 3);
  dispatchEvent(env, slider, "pointermove", { pointerId: 3, clientX: 100, clientY: 10 });
  assert.ok(listenerCount(env.window) > 0, "drag installs global listeners");
  cleanup();
  assert.equal(listenerCount(env.window), 0);
  assert.equal(env.timers.pending(), 0);
  const sentAfterClose = ctx.sent.length;
  env.timers.advance(500);
  assert.equal(ctx.sent.length, sentAfterClose, "no commands arrive after close");
});

test("mini control uses the same discrete indices, independent lock and explicit Reset", () => {
  const env = loadWorkspace();
  const mini = env.definition.mini;
  const range = mini.controls.find(control => control.type === "range");
  assert.equal(range.min, 0);
  assert.equal(range.max, 23);
  assert.equal(range.step, 1);
  assert.equal(range.get({ adjustmentCm: -150, lockEnabled: false }), 0);
  assert.equal(range.get({ adjustmentCm: 0, lockEnabled: false }), 15);
  assert.equal(range.get({ adjustmentCm: 80, lockEnabled: false }), 23);
  const snapped = range.set({ adjustmentCm: 0, lockEnabled: true }, 20.4);
  assert.deepEqual(plain(snapped), { adjustmentCm: 50, lockEnabled: true });
  assert.equal(range.format(20), "+50 cm");
  assert.equal(range.format(0), MINUS + "150 cm");

  const api = makeMiniApi();
  const applied = mini.apply(api, { adjustmentCm: -150, lockEnabled: false });
  assert.deepEqual(plain(applied), { adjustmentCm: -150, lockEnabled: false });
  assert.deepEqual(api.calls.send.at(-1), ["puppetSize.set", { adjustmentCm: -150, lockEnabled: false }]);
  assert.equal(api.calls.send.at(-1)[1].lockEnabled, false, "mini selection never enables Lock");

  assert.throws(() => mini.apply(api, { adjustmentCm: 79, lockEnabled: false }), /invalid/i);
  const reset = mini.controls.find(control => control.type === "button");
  reset.onClick(api);
  assert.deepEqual(api.calls.send.at(-1), ["puppetSize.clear", {}]);
});
