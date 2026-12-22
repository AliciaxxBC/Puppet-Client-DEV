"use strict";

// Persistence and drag coverage for pinned mini-windows. Storage keeps
// off-screen positions intact through the coalesced preference queue; the drag
// controller moves a window without clamping and commits once on pointer up.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const root = path.resolve(__dirname, "..");
const read = relative => fs.readFileSync(path.join(root, relative), "utf8");
const storageSource = read("Core/Storage.js");
const dragSource = read("Features/Mini-Controls-Drag.js");
const silentConsole = { info() {}, warn() {}, error() {}, log() {} };

function createClock(start) {
  const clock = { now: start };
  let timerId = 0;
  const timers = new Map();
  function setTimeoutFn(fn, delay) {
    const id = ++timerId;
    timers.set(id, { at: clock.now + Math.max(0, Number(delay) || 0), fn });
    return id;
  }
  function clearTimeoutFn(id) { timers.delete(id); }
  function advance(ms) {
    const target = clock.now + ms;
    let guard = 0;
    while (guard < 1000) {
      guard += 1;
      const due = [...timers.entries()]
        .filter(([, timer]) => timer.at <= target)
        .sort((a, b) => a[1].at - b[1].at)[0];
      if (!due) break;
      const [id, timer] = due;
      timers.delete(id);
      clock.now = timer.at;
      timer.fn();
    }
    clock.now = target;
  }
  return { clock, setTimeoutFn, clearTimeoutFn, advance };
}

function createStorageEnv() {
  const timer = createClock(10_000);
  const player = { MemberNumber: 1, ExtensionSettings: {} };
  const windowListeners = {};
  const documentListeners = {};
  const state = { syncCalls: 0, failSync: false };
  const window = {
    console: silentConsole,
    Player: player,
    localStorage: { getItem: () => null },
    setTimeout: timer.setTimeoutFn,
    clearTimeout: timer.clearTimeoutFn,
    addEventListener(type, fn) { (windowListeners[type] || (windowListeners[type] = [])).push(fn); },
    removeEventListener(type, fn) {
      windowListeners[type] = (windowListeners[type] || []).filter(item => item !== fn);
    },
    document: {
      hidden: false,
      addEventListener(type, fn) { (documentListeners[type] || (documentListeners[type] = [])).push(fn); },
      removeEventListener(type, fn) {
        documentListeners[type] = (documentListeners[type] || []).filter(item => item !== fn);
      }
    },
    ServerPlayerExtensionSettingsSync() {
      state.syncCalls += 1;
      if (state.failSync) throw new Error("network down");
    }
  };
  window.window = window;
  const context = vm.createContext({
    window, console: silentConsole, Date, Math,
    setTimeout: timer.setTimeoutFn, clearTimeout: timer.clearTimeoutFn
  });
  vm.runInContext(storageSource, context, { filename: "Core/Storage.js" });
  const store = window.PuppetClientStorage.create("1");
  return { window, player, store, timer, state, windowListeners, documentListeners };
}

test("mini-window storage is additive, defaults to empty and keeps schema 3", () => {
  const env = createStorageEnv();
  assert.equal(env.store.getSnapshot().schemaVersion, 3);
  assert.deepEqual(JSON.parse(JSON.stringify(env.store.getMiniWindows())), {});
  assert.deepEqual(JSON.parse(JSON.stringify(env.store.getSnapshot().miniWindows)), {});
  assert.equal(env.state.syncCalls, 1, "new account writes once");

  // A record saved before mini-windows existed loads as an empty map without
  // forcing a migration write or rejecting existing fields.
  const raw = env.player.ExtensionSettings.PuppetClient;
  delete raw.miniWindows;
  raw.futureField = { keep: true };
  const reloaded = env.window.PuppetClientStorage.create("1");
  assert.equal(env.state.syncCalls, 1, "missing miniWindows does not trigger a migration sync");
  assert.deepEqual(JSON.parse(JSON.stringify(reloaded.getMiniWindows())), {});
  assert.deepEqual(JSON.parse(JSON.stringify(reloaded.getSnapshot().futureField)), { keep: true });
});

test("off-screen mini-window positions round-trip through the coalesced preference queue", () => {
  const env = createStorageEnv();
  const baseline = env.state.syncCalls;
  const promise = env.store.setMiniWindows({
    blindness: { left: -420.6, top: 912.4 },
    "interface-control": { left: 500000, top: -500000 },
    "text-overlay-watermark": { left: -120, top: -80 }
  });
  assert.deepEqual(JSON.parse(JSON.stringify(env.store.getMiniWindows())), {
    blindness: { left: -421, top: 912 },
    "interface-control": { left: 100000, top: -100000 },
    "text-overlay-watermark": { left: -120, top: -80 }
  }, "negative and off-screen positions are kept and clamped only at the safe limit");
  assert.equal(env.state.syncCalls, baseline, "write is coalesced, not immediate");

  // A second write before the timer fires replaces the pending map and still
  // produces a single server sync.
  const second = env.store.setMiniWindows({ sedate: { left: -2000, top: 30 } });
  assert.equal(second, promise, "pending preference writes share one promise");
  env.timer.advance(250);
  return promise.then(() => {
    assert.equal(env.state.syncCalls, baseline + 1, "rapid position updates coalesce into one sync");
    assert.deepEqual(JSON.parse(JSON.stringify(env.store.getMiniWindows())), {
      sedate: { left: -2000, top: 30 }
    });
    const stored = env.player.ExtensionSettings.PuppetClient;
    assert.deepEqual(JSON.parse(JSON.stringify(stored.miniWindows)), {
      sedate: { left: -2000, top: 30 }
    });
  });
});

test("pagehide flushes pending mini-window positions and failed saves roll back", async () => {
  const env = createStorageEnv();
  const baseline = env.state.syncCalls;
  const flushPromise = env.store.setMiniWindows({ luck: { left: 42, top: -17 } });
  for (const handler of env.windowListeners.pagehide || []) handler();
  assert.equal(env.state.syncCalls, baseline + 1, "pagehide flushes the coalesced preference");
  await flushPromise;
  env.timer.advance(300);
  assert.equal(env.state.syncCalls, baseline + 1, "no duplicate sync after flush");

  // A failed server sync rejects the preference and restores the confirmed map.
  env.state.failSync = true;
  const failed = env.store.setMiniWindows({ luck: { left: -999, top: -999 } });
  env.timer.advance(250);
  await assert.rejects(failed, /Could not synchronise/);
  env.state.failSync = false;
  assert.deepEqual(JSON.parse(JSON.stringify(env.store.getMiniWindows())), {
    luck: { left: 42, top: -17 }
  }, "failed preference write rolls back to the confirmed positions");
  assert.deepEqual(JSON.parse(JSON.stringify(env.player.ExtensionSettings.PuppetClient.miniWindows)), {
    luck: { left: 42, top: -17 }
  });
});

test("mini-window data is strictly cleaned, bounded and preserves unknown fields", () => {
  const env = createStorageEnv();
  const raw = env.player.ExtensionSettings.PuppetClient;
  raw.futureField = { keep: true };
  const polluted = JSON.parse("{\"__proto__\":{\"left\":1,\"top\":2},\"blindness\":{\"left\":-15.4,\"top\":25.6},\"Bad Id\":{\"left\":1,\"top\":2},\"badPos\":{\"left\":\"x\",\"top\":2},\"missingTop\":{\"left\":2},\"constructor\":{\"left\":3,\"top\":4}}");
  raw.miniWindows = polluted;
  const loaded = env.window.PuppetClientStorage.create("1");
  assert.deepEqual(JSON.parse(JSON.stringify(loaded.getMiniWindows())), {
    blindness: { left: -15, top: 26 }
  }, "invalid entries and prototype keys are dropped while off-screen coordinates stay");
  assert.deepEqual(JSON.parse(JSON.stringify(loaded.getSnapshot().futureField)), { keep: true });

  const many = {};
  for (let index = 0; index < 70; index += 1) {
    many["ctrl-" + index] = { left: -index, top: index };
  }
  loaded.setMiniWindows(many);
  const bounded = loaded.getMiniWindows();
  assert.equal(Object.keys(bounded).length, 64, "mini-window map is bounded to 64 entries");
  assert.deepEqual(JSON.parse(JSON.stringify(bounded["ctrl-63"])), { left: -63, top: 63 });
  assert.equal(Object.prototype.hasOwnProperty.call(bounded, "ctrl-64"), false);

  loaded.setMiniWindows("not a map");
  assert.deepEqual(JSON.parse(JSON.stringify(loaded.getMiniWindows())), {});
  loaded.setMiniWindows({ "golden-control": { left: 12.5, top: -13.5 } });
  loaded.flush();
  assert.deepEqual(JSON.parse(JSON.stringify(loaded.getMiniWindows())), {
    "golden-control": { left: 13, top: -13 }
  });
  const stored = env.player.ExtensionSettings.PuppetClient;
  assert.deepEqual(JSON.parse(JSON.stringify(stored.futureField)), { keep: true },
    "unknown top-level fields survive later saves");
});

test("newer unsupported storage schemas still reject untouched", () => {
  const env = createStorageEnv();
  const raw = env.player.ExtensionSettings.PuppetClient;
  raw.schemaVersion = 4;
  const before = JSON.stringify(raw);
  assert.throws(() => env.window.PuppetClientStorage.create("1"),
    /invalid or from an unsupported version/);
  assert.equal(JSON.stringify(env.player.ExtensionSettings.PuppetClient), before,
    "newer schema record is left untouched");
});

function makeElement(tag) {
  const listeners = {};
  const element = {
    tagName: String(tag || "div").toUpperCase(),
    style: {},
    className: "",
    childNodes: [],
    captured: [],
    released: [],
    addEventListener(type, fn) {
      (listeners[type] || (listeners[type] = [])).push(fn);
    },
    removeEventListener(type, fn) {
      listeners[type] = (listeners[type] || []).filter(item => item !== fn);
    },
    listenerCount(type) {
      return (listeners[type] || []).length;
    },
    setPointerCapture(id) { this.captured.push(id); },
    releasePointerCapture(id) { this.released.push(id); },
    closest() { return null; },
    dispatch(type, values) {
      const event = {
        type,
        target: this,
        currentTarget: this,
        defaultPrevented: false,
        preventDefault() { this.defaultPrevented = true; },
        ...(values || {})
      };
      for (const handler of [...(listeners[type] || [])]) handler.call(this, event);
      return event;
    }
  };
  return element;
}

function makeDragEnv() {
  const frames = [];
  let nextFrame = 1;
  const windowObj = {
    console: silentConsole,
    requestAnimationFrame(fn) {
      const id = nextFrame++;
      frames.push({ id, fn, cancelled: false });
      return id;
    },
    cancelAnimationFrame(id) {
      const pending = frames.find(item => item.id === id);
      if (pending) pending.cancelled = true;
    }
  };
  windowObj.window = windowObj;
  const context = vm.createContext({ window: windowObj, console: silentConsole });
  vm.runInContext(dragSource, context, { filename: "Features/Mini-Controls-Drag.js" });
  function flushFrames() {
    while (frames.length) {
      const pending = frames.shift();
      if (!pending.cancelled) pending.fn(0);
    }
  }
  return { windowObj, drag: windowObj.PuppetClientMiniDrag, frames, flushFrames };
}

test("drag attaches to the handle only, moves off-screen without clamping and commits once", () => {
  const env = makeDragEnv();
  const windowEl = makeElement("section");
  const handle = makeElement("header");
  const commits = [];
  const starts = [];
  const moves = [];
  let cancels = 0;
  const controller = env.drag.attach({
    windowEl, handle, left: 100, top: 50,
    onStart: () => starts.push(true),
    onMove: position => moves.push(position),
    onCommit: position => commits.push(position),
    onCancel: () => { cancels += 1; }
  });

  // Clicking a header control inside the handle must never start a drag.
  const button = makeElement("button");
  handle.dispatch("pointerdown", { button: 0, pointerId: 1, clientX: 5, clientY: 5, target: button });
  assert.equal(handle.captured.length, 0, "interactive targets do not capture the pointer");

  // Below-threshold movement is treated as a click, not a drag.
  let event = handle.dispatch("pointerdown", {
    button: 0, pointerId: 1, isPrimary: true, clientX: 10, clientY: 10, target: handle
  });
  assert.equal(event.defaultPrevented, true);
  assert.deepEqual(handle.captured, [1]);
  handle.dispatch("pointermove", { pointerId: 1, clientX: 12, clientY: 11, target: handle });
  env.flushFrames();
  assert.equal(windowEl.style.transform, undefined, "movement inside the threshold does not move the window");
  handle.dispatch("pointerup", { pointerId: 1, clientX: 12, clientY: 11, target: handle });
  assert.equal(commits.length, 0, "a simple click does not commit a position");
  assert.deepEqual(handle.released, [1]);

  // A real drag moves far off-screen. The transform is rAF-coalesced and the
  // final left/top are committed only on pointer up.
  handle.dispatch("pointerdown", {
    button: 0, pointerId: 2, isPrimary: true, clientX: 10, clientY: 10, target: handle
  });
  handle.dispatch("pointermove", { pointerId: 2, clientX: -300, clientY: -200, target: handle });
  handle.dispatch("pointermove", { pointerId: 2, clientX: -310, clientY: -200, target: handle });
  assert.equal(windowEl.style.transform, undefined, "transform waits for the animation frame");
  assert.equal(env.frames.length, 1, "multiple pointer moves schedule one frame");
  env.flushFrames();
  assert.equal(windowEl.style.transform, "translate3d(-320px, -210px, 0)");
  assert.equal(windowEl.className.includes("pc-mini-dragging"), true);
  assert.equal(starts.length, 1);
  assert.equal(moves.length, 1);
  assert.equal(commits.length, 0, "position is not committed during the drag");
  handle.dispatch("pointerup", { pointerId: 2, clientX: -310, clientY: -200, target: handle });
  assert.deepEqual(JSON.parse(JSON.stringify(commits)), [{ left: -220, top: -160 }],
    "fully off-screen negative coordinates are committed exactly");
  assert.equal(windowEl.style.left, "-220px");
  assert.equal(windowEl.style.top, "-160px");
  assert.equal(windowEl.style.transform, "");
  assert.equal(windowEl.className.includes("pc-mini-dragging"), false);

  // The next drag starts from the committed position, not the original one.
  handle.dispatch("pointerdown", {
    button: 0, pointerId: 3, isPrimary: true, clientX: 0, clientY: 0, target: handle
  });
  handle.dispatch("pointermove", { pointerId: 3, clientX: 20, clientY: 30, target: handle });
  env.flushFrames();
  handle.dispatch("pointerup", { pointerId: 3, clientX: 20, clientY: 30, target: handle });
  assert.deepEqual(JSON.parse(JSON.stringify(commits[1])), { left: -200, top: -130 });
  assert.equal(cancels, 0);
  controller.destroy();
  assert.equal(handle.listenerCount("pointerdown"), 0);
  assert.equal(handle.listenerCount("pointermove"), 0);
  assert.equal(handle.listenerCount("pointerup"), 0);
  assert.equal(handle.listenerCount("pointercancel"), 0);
  assert.equal(handle.listenerCount("lostpointercapture"), 0);
});

test("drag ignores other buttons, cancels safely, commits on lost capture and cleans up", () => {
  const env = makeDragEnv();
  const windowEl = makeElement("section");
  const handle = makeElement("header");
  const commits = [];
  let cancels = 0;
  const controller = env.drag.attach({
    windowEl, handle, left: 10, top: 20,
    onCommit: position => commits.push(position),
    onCancel: () => { cancels += 1; }
  });

  // Right click and non-primary pointers are ignored.
  handle.dispatch("pointerdown", { button: 2, pointerId: 9, clientX: 0, clientY: 0, target: handle });
  handle.dispatch("pointerdown", { button: 0, pointerId: 9, isPrimary: false, clientX: 0, clientY: 0, target: handle });
  handle.dispatch("pointermove", { pointerId: 9, clientX: 500, clientY: 500, target: handle });
  env.flushFrames();
  assert.equal(windowEl.style.transform, undefined);
  assert.equal(handle.captured.length, 0);

  // Pointer cancellation reverts the drag without changing the position.
  handle.dispatch("pointerdown", { button: 0, pointerId: 4, clientX: 0, clientY: 0, target: handle });
  handle.dispatch("pointermove", { pointerId: 4, clientX: 80, clientY: 90, target: handle });
  env.flushFrames();
  assert.equal(windowEl.style.transform, "translate3d(80px, 90px, 0)");
  handle.dispatch("pointercancel", { pointerId: 4, clientX: 80, clientY: 90, target: handle });
  assert.equal(windowEl.style.transform, "");
  assert.equal(windowEl.style.left, undefined, "cancelled drag does not write left");
  assert.equal(windowEl.style.top, undefined, "cancelled drag does not write top");
  assert.equal(windowEl.className.includes("pc-mini-dragging"), false);
  assert.equal(cancels, 1);
  assert.equal(commits.length, 0);

  // Losing capture mid-drag commits the last transformed position.
  handle.dispatch("pointerdown", { button: 0, pointerId: 5, clientX: 0, clientY: 0, target: handle });
  handle.dispatch("pointermove", { pointerId: 5, clientX: -500, clientY: 120, target: handle });
  env.flushFrames();
  handle.dispatch("lostpointercapture", { pointerId: 5, clientX: -500, clientY: 120, target: handle });
  assert.deepEqual(JSON.parse(JSON.stringify(commits)), [{ left: -490, top: 140 }]);
  assert.equal(windowEl.style.left, "-490px");
  assert.equal(windowEl.style.top, "140px");

  // Destroying cancels a scheduled frame and removes every listener; repeating
  // destroy is safe and later pointer events do nothing.
  handle.dispatch("pointerdown", { button: 0, pointerId: 6, clientX: 0, clientY: 0, target: handle });
  handle.dispatch("pointermove", { pointerId: 6, clientX: 30, clientY: 30, target: handle });
  assert.equal(env.frames.length, 1);
  controller.destroy();
  assert.equal(env.frames[0].cancelled, true, "pending animation frame is cancelled on destroy");
  assert.equal(windowEl.style.transform, "");
  assert.equal(windowEl.className.includes("pc-mini-dragging"), false);
  for (const type of ["pointerdown", "pointermove", "pointerup", "pointercancel", "lostpointercapture"]) {
    assert.equal(handle.listenerCount(type), 0, "listener removed: " + type);
  }
  handle.dispatch("pointerdown", { button: 0, pointerId: 7, clientX: 0, clientY: 0, target: handle });
  handle.dispatch("pointermove", { pointerId: 7, clientX: 200, clientY: 200, target: handle });
  env.flushFrames();
  assert.equal(commits.length, 1, "no movement after destroy");
  assert.doesNotThrow(() => controller.destroy());
});

test("drag works with minimal DOM mocks and without requestAnimationFrame", () => {
  const windowObj = { console: silentConsole };
  windowObj.window = windowObj;
  const context = vm.createContext({ window: windowObj, console: silentConsole });
  vm.runInContext(dragSource, context, { filename: "Features/Mini-Controls-Drag.js" });
  const listeners = {};
  const windowEl = { style: {}, className: "pc-mini-window" };
  const handle = {
    addEventListener(type, fn) { (listeners[type] || (listeners[type] = [])).push(fn); },
    removeEventListener(type, fn) { listeners[type] = (listeners[type] || []).filter(item => item !== fn); }
  };
  const fire = (type, values) => {
    const event = { type, target: handle, preventDefault() {}, ...(values || {}) };
    for (const handler of [...(listeners[type] || [])]) handler(event);
  };
  const commits = [];
  const controller = windowObj.PuppetClientMiniDrag.attach({
    windowEl, handle, left: -50, top: -60,
    onCommit: position => commits.push(position)
  });
  fire("pointerdown", { button: 0, pointerId: 1, clientX: 5, clientY: 5 });
  fire("pointermove", { pointerId: 1, clientX: -95, clientY: 40 });
  assert.equal(windowEl.style.transform, "translate3d(-100px, 35px, 0)",
    "fallback updates the transform immediately when rAF is unavailable");
  assert.equal(windowEl.className, "pc-mini-window pc-mini-dragging");
  fire("pointerup", { pointerId: 1, clientX: -95, clientY: 40 });
  assert.deepEqual(JSON.parse(JSON.stringify(commits)), [{ left: -150, top: -25 }]);
  assert.equal(windowEl.className, "pc-mini-window");
  assert.equal(windowEl.style.left, "-150px");
  assert.equal(windowEl.style.top, "-25px");
  controller.destroy();
});
