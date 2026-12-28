"use strict";

// Focused Puppet Size control panel checks with the project fake DOM. These
// verify the 24-position index slider, tick/thumb geometry contract, lock
// independence, reset and mini definition; they do not replace a live browser
// or Bondage Club visual check.
const test = require("node:test");
const assert = require("node:assert/strict");
const {
  loadWorkspace, makeContext, makeSnapshot, mount, plain,
  walk, findData, sliderNode, tickNodes, activeTicks, lockNode, valueNode,
  statusNode, resetNode, isShown, renderedText, setChecked, setSlider,
  listenerCount, lastSent, sentByCommand, presencePeer, dataValue, makeMiniApi
} = require("./PuppetSizeUIHarness.js");

const MINUS = "\u2212";
const ALL_CM = Array.from({ length: 24 }, (_, index) => -150 + index * 10);
const NEUTRAL_INDEX = 15;
const assetNameForCm = cm => cm < 0
  ? "身高减" + Math.abs(cm) + "cm"
  : cm > 0 ? "身高加" + cm + "cm" : "身高0cm";
const formatForCm = cm => cm === 0 ? "0 cm" : (cm > 0 ? "+" : MINUS) + Math.abs(cm) + " cm";

function snapshotForCm(cm, lockEnabled = false, extra = {}) {
  const name = assetNameForCm(cm);
  return makeSnapshot({
    adjustmentCm: cm,
    lockEnabled,
    assetName: name,
    equipped: true,
    applied: true,
    wornAssetName: name,
    wornAdjustmentCm: cm,
    ...extra
  });
}

function mountPanel(snapshot, options = {}) {
  const env = options.env || loadWorkspace();
  const peer = options.peer || presencePeer(snapshot);
  const ctx = makeContext(peer, options.ctxOptions || {});
  const view = mount(env, ctx);
  for (const get of sentByCommand(ctx, "puppetSize.get")) {
    ctx.respond({
      from: "2", command: "puppetSize.get", requestId: get.requestId,
      status: "ok", result: snapshot
    });
  }
  return { env, ctx, ...view };
}

function respondOk(ctx, result) {
  const last = lastSent(ctx);
  assert.ok(last, "a request must have been sent");
  ctx.respond({
    from: String(last.participantId), command: last.command,
    requestId: last.requestId, status: "ok", result
  });
}

function cssText(env, rootNode) {
  let css = "";
  for (const container of [rootNode, env.document.head, env.document.body]) {
    if (!container) continue;
    walk(container, node => { if (node.tagName === "STYLE") css += node.textContent + "\n"; });
  }
  return css;
}

test("panel: compact one-slider layout with 24 aligned ticks and one active tick", () => {
  const { env, workspace, cleanup } = mountPanel(snapshotForCm(0));
  const slider = sliderNode(workspace);
  assert.ok(slider, "slider input exists");
  assert.equal(slider.tagName, "INPUT");
  assert.equal(slider.type, "range");
  assert.equal(slider.min, "0");
  assert.equal(slider.max, "23");
  assert.equal(slider.step, "1");
  assert.equal(String(slider.value), String(NEUTRAL_INDEX), "0 cm maps to index 15");
  assert.equal(valueNode(workspace).textContent, "0 cm");
  assert.equal(slider.getAttribute("aria-valuenow"), String(NEUTRAL_INDEX));
  assert.equal(slider.getAttribute("aria-valuetext"), "0 cm");

  const ticks = tickNodes(workspace);
  assert.equal(ticks.length, 24, "exactly 24 tick marks");
  ticks.forEach((tick, index) => {
    assert.equal(tick.tagName, "BUTTON");
    assert.equal(dataValue(tick, "data-index"), String(index));
    assert.equal(tick.getAttribute("aria-label"), env.shared.HEIGHT_ASSETS[index].description,
      "tick " + index + " label matches its shared description");
    const left = String(tick.style.left || "");
    assert.ok(left.includes("--ps-thumb") && left.includes("/ 23") && left.includes(String(index)),
      "tick " + index + " uses the thumb travel geometry: " + left);
    assert.ok(tick.childNodes.length > 0 || tick.querySelector(".ps-tick-dot") || /tick/i.test(tick.className),
      "tick " + index + " renders a visible bump");
  });
  assert.deepEqual(activeTicks(workspace).map(tick => dataValue(tick, "data-index")), [String(NEUTRAL_INDEX)]);
  assert.equal(ticks[NEUTRAL_INDEX].classList.contains("is-active"), true);
  assert.equal(ticks[NEUTRAL_INDEX].getAttribute("aria-pressed"), "true");
  assert.equal(ticks[0].getAttribute("aria-pressed"), "false");

  const text = renderedText(workspace);
  assert.ok(text.includes(MINUS + "150 cm"), "left endpoint label is -150 cm");
  assert.ok(text.includes("+80 cm"), "right endpoint label is +80 cm");
  assert.ok(lockNode(workspace), "one lock control exists");
  assert.ok(resetNode(workspace), "one reset control exists");
  const ranges = [];
  walk(workspace, node => { if (node.tagName === "INPUT" && node.type === "range") ranges.push(node); });
  assert.equal(ranges.length, 1, "exactly one slider");
  assert.equal(findData(workspace, "data-pc-size-native"), null, "native height tile is gone");
  assert.equal(findData(workspace, "data-pc-size-effective"), null, "effective height tile is gone");
  assert.equal(findData(workspace, "data-pc-size-step"), null, "no duplicate step buttons");

  const status = statusNode(workspace);
  assert.ok(!status || status.textContent.trim() === "" || !isShown(status), "status line is empty at rest");

  const css = cssText(env, workspace);
  assert.match(css, /--ps-thumb\s*:\s*16px/, "shared thumb width variable");
  assert.match(css, /slider-thumb/, "custom thumb styling");
  assert.match(css, /is-active/, "active tick highlight styling");
  cleanup();
});

test("ticks: clicking each tick selects its exact value, highlights only that tick and sends its asset", () => {
  const env = loadWorkspace();
  const shared = env.shared;
  const view = mountPanel(snapshotForCm(0), { env });
  const { ctx, workspace, cleanup } = view;
  const ticks = tickNodes(workspace);

  for (let index = 0; index < 24; index += 1) {
    ticks[index].click();
    const cm = ALL_CM[index];
    const slider = sliderNode(workspace);
    assert.equal(String(slider.value), String(index), "slider index for " + cm + " cm");
    assert.equal(slider.getAttribute("aria-valuenow"), String(index));
    assert.equal(slider.getAttribute("aria-valuetext"), formatForCm(cm));
    assert.equal(valueNode(workspace).textContent, formatForCm(cm));
    const active = activeTicks(workspace);
    assert.equal(active.length, 1, "exactly one active tick");
    assert.equal(dataValue(active[0], "data-index"), String(index));
    assert.equal(active[0].classList.contains("is-active"), true);
    for (const tick of ticks) {
      const isActive = dataValue(tick, "data-index") === String(index);
      assert.equal(tick.getAttribute("aria-pressed"), isActive ? "true" : "false");
    }
    const sets = sentByCommand(ctx, "puppetSize.set");
    const last = sets[sets.length - 1];
    assert.ok(last, "tick click sends a command for " + cm + " cm");
    assert.deepEqual(plain(last.payload), { adjustmentCm: cm, lockEnabled: false });
    assert.equal(shared.HEIGHT_ASSETS[index].assetName, assetNameForCm(cm));
    respondOk(ctx, snapshotForCm(cm));
    assert.equal(lockNode(workspace).checked, false, "selecting never enables lock");
  }
  assert.equal(sentByCommand(ctx, "puppetSize.clear").length, 0);
  cleanup();
});

test("slider: drag snaps to integer indices, keeps lock independent, change/keyboard flush immediately", () => {
  const { env, ctx, workspace, cleanup } = mountPanel(snapshotForCm(-150));
  const lock = lockNode(workspace);
  const slider = sliderNode(workspace);
  assert.equal(String(slider.value), "0");
  assert.equal(valueNode(workspace).textContent, MINUS + "150 cm");
  assert.equal(lock.checked, false);

  // Drag-style input at index 20 (+50 cm): local update, one debounce, no send yet.
  setSlider(workspace, 20, "input");
  assert.equal(String(slider.value), "20");
  assert.equal(valueNode(workspace).textContent, "+50 cm");
  assert.deepEqual(activeTicks(workspace).map(tick => dataValue(tick, "data-index")), ["20"]);
  assert.equal(lock.checked, false, "slider movement never changes lock");
  assert.equal(sentByCommand(ctx, "puppetSize.set").length, 0, "input is debounced");
  assert.equal(env.timers.pending(), 1, "one trailing timer");
  env.timers.advance(150);
  let sets = sentByCommand(ctx, "puppetSize.set");
  assert.equal(sets.length, 1);
  assert.deepEqual(plain(sets[0].payload), { adjustmentCm: 50, lockEnabled: false });
  respondOk(ctx, snapshotForCm(50));

  // Lock toggle keeps the adjustment and flushes immediately.
  setChecked(lock, true);
  sets = sentByCommand(ctx, "puppetSize.set");
  assert.equal(sets.length, 2);
  assert.deepEqual(plain(sets[1].payload), { adjustmentCm: 50, lockEnabled: true });
  assert.equal(String(slider.value), "20");
  assert.equal(valueNode(workspace).textContent, "+50 cm");
  assert.equal(lock.checked, true);
  respondOk(ctx, snapshotForCm(50, true));

  // Moving the slider while locked keeps the lock and debounces, then change flushes.
  setSlider(workspace, 14, "input");
  assert.equal(valueNode(workspace).textContent, MINUS + "10 cm");
  assert.equal(lock.checked, true, "lock stays enabled while sliding");
  assert.equal(sentByCommand(ctx, "puppetSize.set").length, 2, "input stays debounced");
  slider.value = "14";
  slider.dispatch("change");
  sets = sentByCommand(ctx, "puppetSize.set");
  assert.equal(sets.length, 3, "change flushes the pending selection");
  assert.deepEqual(plain(sets[2].payload), { adjustmentCm: -10, lockEnabled: true });
  assert.equal(env.timers.pending(), 0, "flush clears the trailing timer");
  respondOk(ctx, snapshotForCm(-10, true));

  // Keyboard: End/Home/arrows land on exact indices and send immediately.
  let event = slider.dispatch("keydown", { key: "End" });
  assert.equal(event.defaultPrevented, true);
  assert.equal(String(slider.value), "23");
  assert.equal(valueNode(workspace).textContent, "+80 cm");
  sets = sentByCommand(ctx, "puppetSize.set");
  assert.deepEqual(plain(sets[sets.length - 1].payload), { adjustmentCm: 80, lockEnabled: true });
  respondOk(ctx, snapshotForCm(80, true));

  event = slider.dispatch("keydown", { key: "Home" });
  assert.equal(event.defaultPrevented, true);
  assert.equal(String(slider.value), "0");
  assert.equal(valueNode(workspace).textContent, MINUS + "150 cm");
  sets = sentByCommand(ctx, "puppetSize.set");
  assert.deepEqual(plain(sets[sets.length - 1].payload), { adjustmentCm: -150, lockEnabled: true });
  respondOk(ctx, snapshotForCm(-150, true));

  slider.dispatch("keydown", { key: "ArrowRight" });
  assert.equal(String(slider.value), "1");
  assert.equal(valueNode(workspace).textContent, MINUS + "140 cm");
  sets = sentByCommand(ctx, "puppetSize.set");
  assert.deepEqual(plain(sets[sets.length - 1].payload), { adjustmentCm: -140, lockEnabled: true });
  respondOk(ctx, snapshotForCm(-140, true));

  assert.equal(listenerCount(env.window), 0, "no global window listeners are left behind");
  cleanup();
});

test("reset, presence adoption, offline and unavailable states", () => {
  // Reset equips neutral 0 cm and unlocks, sending clear.
  const view = mountPanel(snapshotForCm(-40, true));
  const { ctx, workspace, cleanup } = view;
  assert.equal(String(sliderNode(workspace).value), "11");
  assert.equal(valueNode(workspace).textContent, MINUS + "40 cm");
  assert.equal(lockNode(workspace).checked, true);
  resetNode(workspace).click();
  assert.equal(valueNode(workspace).textContent, "0 cm");
  assert.equal(String(sliderNode(workspace).value), String(NEUTRAL_INDEX));
  assert.equal(lockNode(workspace).checked, false, "Reset turns lock off");
  assert.equal(dataValue(resetNode(workspace), "data-pc-size-reset") !== null, true);
  const clears = sentByCommand(ctx, "puppetSize.clear");
  assert.equal(clears.length, 1, "Reset uses the clear command");
  assert.deepEqual(plain(clears[0].payload), {});
  assert.equal(sentByCommand(ctx, "puppetSize.set").length, 0, "Reset does not send a set");
  respondOk(ctx, snapshotForCm(0));

  // Presence adoption updates the slider without sending commands.
  const before = ctx.sent.length;
  const adopted = snapshotForCm(-150, false);
  ctx.participantStatus({
    id: "2", label: "Sub", bonded: true,
    metadata: { puppetSize: plain(adopted) }
  });
  assert.equal(valueNode(workspace).textContent, MINUS + "150 cm");
  assert.equal(String(sliderNode(workspace).value), "0");
  assert.deepEqual(activeTicks(workspace).map(tick => dataValue(tick, "data-index")), ["0"]);
  assert.equal(ctx.sent.length, before, "presence synchronization sends nothing");
  cleanup();

  // A non-height item (for example Echo's utility item) in the shared group
  // shows a short non-blocking note; moving the slider still replaces it.
  const foreign = mountPanel(snapshotForCm(0, false, {
    equipped: false,
    applied: false,
    wornAssetName: "缩小地上",
    wornAdjustmentCm: null,
    hasForeignItem: true,
    applicationStatus: "not-applied"
  }));
  const foreignStatus = statusNode(foreign.workspace);
  assert.ok(foreignStatus);
  assert.equal(isShown(foreignStatus), true, "another group item note is shown");
  assert.equal(foreignStatus.textContent.trim(), "Another item is equipped in the Height Adjustment slot.");
  assert.equal(sliderNode(foreign.workspace).disabled, false, "the slider stays usable");
  assert.equal(lockNode(foreign.workspace).checked, false);
  tickNodes(foreign.workspace)[20].click();
  const foreignSet = sentByCommand(foreign.ctx, "puppetSize.set");
  assert.equal(foreignSet.length, 1);
  assert.deepEqual(plain(foreignSet[0].payload), { adjustmentCm: 50, lockEnabled: false });
  foreign.cleanup();

  // Unavailable assets disable the slider/lock and explain why.
  const broken = mountPanel(makeSnapshot({
    adjustmentCm: -40,
    assetName: assetNameForCm(-40),
    equipped: false,
    applied: false,
    wornAssetName: null,
    wornAdjustmentCm: null,
    assetsAvailable: false,
    assetsReason: null,
    supported: false,
    hookActive: true,
    applicationStatus: "unavailable"
  }));
  const brokenStatus = statusNode(broken.workspace);
  assert.ok(brokenStatus);
  assert.equal(isShown(brokenStatus), true, "unavailable message is shown");
  assert.equal(brokenStatus.textContent.trim(), "Height Adjustment assets are unavailable on the Puppet.");
  assert.equal(sliderNode(broken.workspace).disabled, true, "slider is disabled while unavailable");
  assert.equal(lockNode(broken.workspace).disabled, true, "lock is disabled while unavailable");
  broken.cleanup();

  // Unbonded Puppet: controls disabled, status explains the offline state.
  const offline = mountPanel(makeSnapshot(), {
    peer: { id: "2", label: "Sub", bonded: false, metadata: {} }
  });
  const offlineStatus = statusNode(offline.workspace);
  assert.ok(offlineStatus && offlineStatus.textContent.trim().length > 0, "offline status is shown");
  assert.equal(sliderNode(offline.workspace).disabled, true);
  offline.cleanup();
});

test("mini control: index range 0..23 step 1, independent lock and explicit Reset", () => {
  const env = loadWorkspace();
  const mini = env.definition.mini;
  assert.ok(mini && Array.isArray(mini.controls), "mini definition exists");
  const range = mini.controls.find(control => control.type === "range");
  assert.ok(range, "mini range exists");
  assert.equal(range.min, 0);
  assert.equal(range.max, 23);
  assert.equal(range.step, 1);
  assert.equal(range.get({ adjustmentCm: -150, lockEnabled: false }), 0);
  assert.equal(range.get({ adjustmentCm: 0, lockEnabled: false }), NEUTRAL_INDEX);
  assert.equal(range.get({ adjustmentCm: 80, lockEnabled: false }), 23);
  const snapped = range.set({ adjustmentCm: 0, lockEnabled: true }, 20.4);
  assert.deepEqual(plain(snapped), { adjustmentCm: 50, lockEnabled: true }, "mini set snaps to the nearest step and keeps lock");
  assert.equal(range.format(0), MINUS + "150 cm");
  assert.equal(range.format(15), "0 cm");
  assert.equal(range.format(20), "+50 cm");

  const toggle = mini.controls.find(control => control.type === "toggle");
  assert.ok(toggle);
  assert.equal(toggle.key, "lockEnabled");

  const api = makeMiniApi();
  const applied = mini.apply(api, { adjustmentCm: -150, lockEnabled: false });
  assert.deepEqual(plain(applied), { adjustmentCm: -150, lockEnabled: false });
  assert.deepEqual(api.calls.send.at(-1), ["puppetSize.set", { adjustmentCm: -150, lockEnabled: false }]);
  assert.throws(() => mini.apply(api, { adjustmentCm: 12, lockEnabled: false }), /invalid/i);

  const reset = mini.controls.find(control => control.type === "button");
  assert.ok(reset && typeof reset.onClick === "function", "mini reset button exists");
  reset.onClick(api);
  assert.deepEqual(api.calls.send.at(-1), ["puppetSize.clear", {}]);
});
