"use strict";

// Focused performance regression coverage for general runtime hot paths.
// Proves avoidable work is skipped: identical control settings no longer clone
// and serialise the complete account record, verified writes reuse their
// serialized snapshot, coalesced preferences flush without an extra deep clone,
// storage lifecycle listeners are released, Chat Scrambler work avoids
// per-character and per-class allocations, and mini dragging ignores duplicate
// pointer frames.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const root = path.resolve(__dirname, "..");
const read = relative => fs.readFileSync(path.join(root, relative), "utf8");
const plain = value => value === undefined ? undefined : JSON.parse(JSON.stringify(value));
const silentConsole = { info() {}, warn() {}, error() {}, log() {} };
const storageSource = read("Core/Storage.js");

function createStorageEnv(memberNumber = "1") {
  const clock = { now: 100_000 };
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
    while (true) {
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

  const player = { MemberNumber: memberNumber, ExtensionSettings: {} };
  let syncCalls = 0;
  const windowListeners = new Map();
  const documentListeners = new Map();
  function addListener(map, type, fn) { map.set(type, [...(map.get(type) || []), fn]); }
  function removeListener(map, type, fn) {
    map.set(type, (map.get(type) || []).filter(entry => entry !== fn));
  }
  function emit(map, type) {
    for (const fn of [...(map.get(type) || [])]) fn({ type });
  }
  const document = {
    hidden: false,
    addEventListener(type, fn) { addListener(documentListeners, type, fn); },
    removeEventListener(type, fn) { removeListener(documentListeners, type, fn); }
  };

  const metrics = { stringifyCalls: 0, stringifyChars: 0, parseCalls: 0, parseChars: 0 };
  const countingJson = {
    parse(text, reviver) {
      const value = String(text);
      metrics.parseCalls += 1;
      metrics.parseChars += value.length;
      return JSON.parse(value, reviver);
    },
    stringify(value, replacer, space) {
      const result = JSON.stringify(value, replacer, space);
      metrics.stringifyCalls += 1;
      metrics.stringifyChars += result === undefined ? 0 : result.length;
      return result;
    }
  };

  const window = {
    console: silentConsole,
    Player: player,
    localStorage: { getItem: () => null },
    setTimeout: setTimeoutFn,
    clearTimeout: clearTimeoutFn,
    addEventListener(type, fn) { addListener(windowListeners, type, fn); },
    removeEventListener(type, fn) { removeListener(windowListeners, type, fn); },
    document,
    ServerPlayerExtensionSettingsSync(key) {
      syncCalls += 1;
      if (!window.Player.ExtensionSettings[key]) {
        throw new Error("simulated sync failure");
      }
    }
  };
  const context = vm.createContext({
    window,
    console: silentConsole,
    setTimeout: setTimeoutFn,
    clearTimeout: clearTimeoutFn,
    Date,
    Math,
    JSON: countingJson
  });
  vm.runInContext(storageSource, context, { filename: "Core/Storage.js" });
  const store = window.PuppetClientStorage.create(memberNumber);
  return {
    window, player, store, advance, metrics,
    syncCalls: () => syncCalls,
    resetMetrics() {
      metrics.stringifyCalls = 0;
      metrics.stringifyChars = 0;
      metrics.parseCalls = 0;
      metrics.parseChars = 0;
    },
    snapshotMetrics: () => ({ ...metrics }),
    windowListenerCount: type => (windowListeners.get(type) || []).length,
    documentListenerCount: type => (documentListeners.get(type) || []).length,
    emitWindow: type => emit(windowListeners, type),
    emitDocument: type => emit(documentListeners, type)
  };
}

test("identical control settings skip account cloning and full-record serialisation", async () => {
  const env = createStorageEnv();
  const store = env.store;
  const baselineSync = env.syncCalls();
  const promises = [];
  promises.push(store.setControlSettings("blindness", "2", { mode: "blur", step: 1 }));
  env.resetMetrics();
  const before = plain(store.getSnapshot());
  for (let index = 0; index < 40; index += 1) {
    promises.push(store.setControlSettings("blindness", "2", { mode: "blur", step: 1 }));
  }
  const m = env.snapshotMetrics();
  assert.deepEqual(plain(store.getSnapshot()), before, "identical writes do not change the local snapshot");
  assert.equal(env.syncCalls(), baselineSync, "no sync runs before the coalesce delay");
  assert.ok(m.parseChars < 40 * 80,
    "identical writes must not parse the complete account record (parsed " + m.parseChars + " chars)");
  assert.ok(m.stringifyChars < 40 * 240,
    "identical writes must not serialise the complete account record (serialised " + m.stringifyChars + " chars)");
  env.advance(250);
  await Promise.all(promises);
  assert.equal(env.syncCalls(), baselineSync + 1, "the pending change is still flushed once");
  assert.deepEqual(plain(store.getControlSettings("blindness", "2")), { mode: "blur", step: 1 });
});

test("verified writes reuse the serialized snapshot and comparable form", () => {
  const env = createStorageEnv();
  const store = env.store;
  const baselineSync = env.syncCalls();
  env.resetMetrics();
  store.appendJournal({
    id: "ev-perf-1", kind: "release", peer: "2", createdAt: 5,
    payload: { kind: "release", puppet: "2" }
  });
  const snapshotSize = JSON.stringify(store.getSnapshot()).length;
  const m = env.snapshotMetrics();
  assert.equal(env.syncCalls(), baselineSync + 1);
  assert.ok(m.stringifyChars <= snapshotSize * 6 + 400,
    "one critical write serialised " + m.stringifyChars + " chars for a " + snapshotSize +
    "-char record; expected <= " + (snapshotSize * 6 + 400));
  assert.ok(m.stringifyCalls <= 7, "unexpected stringify count: " + m.stringifyCalls);
});

test("storage destroy flushes pending preferences and removes lifecycle listeners", async () => {
  const env = createStorageEnv();
  const store = env.store;
  assert.equal(env.windowListenerCount("pagehide"), 1);
  assert.equal(env.documentListenerCount("visibilitychange"), 1);
  const pending = store.setControlSettings("blindness", "2", { mode: "black" });
  const before = env.syncCalls();
  assert.equal(store.destroy(), true);
  assert.equal(env.syncCalls(), before + 1, "pending preference is flushed before detach");
  assert.equal(env.windowListenerCount("pagehide"), 0);
  assert.equal(env.documentListenerCount("visibilitychange"), 0);
  await pending;
  assert.deepEqual(plain(env.player.ExtensionSettings.PuppetClient.controlSettings.blindness["2"]), { mode: "black" });
  assert.equal(store.destroy(), true, "destroy is idempotent");
  assert.equal(env.syncCalls(), before + 1);
  env.window.document.hidden = true;
  env.emitDocument("visibilitychange");
  env.emitWindow("pagehide");
  assert.equal(env.syncCalls(), before + 1, "removed listeners do not flush again");
});

test("single-key control setting writes touch only the settings map", async () => {
  const env = createStorageEnv();
  const store = env.store;
  const baselineSync = env.syncCalls();
  const first = store.setControlSetting("textPulses", "2", "draft", "alpha");
  env.advance(250);
  await first;
  assert.equal(env.syncCalls(), baselineSync + 1);
  assert.deepEqual(plain(store.getControlSettings("textPulses", "2")), { draft: "alpha" });
  env.resetMetrics();
  const repeat = store.setControlSetting("textPulses", "2", "draft", "alpha");
  const repeatMetrics = env.snapshotMetrics();
  assert.ok(repeatMetrics.stringifyChars < 800,
    "identical single-key write must not serialise the full account record (" + repeatMetrics.stringifyChars + " chars)");
  assert.ok(repeatMetrics.parseChars < 400,
    "identical single-key write must not clone the full account record (" + repeatMetrics.parseChars + " chars)");
  await repeat;
  assert.equal(env.syncCalls(), baselineSync + 1, "identical single-key write is a no-op");
  env.resetMetrics();
  const second = store.setControlSetting("textPulses", "2", "other", 7);
  env.advance(250);
  await second;
  assert.equal(env.syncCalls(), baselineSync + 2);
  assert.deepEqual(plain(store.getControlSettings("textPulses", "2")), { draft: "alpha", other: 7 });
  assert.throws(() => store.setControlSetting("textPulses", "1", "draft", "x"), { name: "TypeError" },
    "self participant is rejected");
  assert.throws(() => store.setControlSetting("textPulses", "2", "", "x"), { name: "TypeError" },
    "empty setting key is rejected");
  assert.throws(() => store.setControlSetting("textPulses", "2", "__proto__", { polluted: true }), { name: "TypeError" },
    "prototype-polluting setting key is rejected");
  assert.throws(() => store.setControlSetting("textPulses", "2", "constructor", "x"), { name: "TypeError" },
    "prototype-named setting key is rejected");
  assert.throws(() => store.setControlSetting("textPulses", "2", "bad key", "x"), { name: "TypeError" },
    "setting key with invalid characters is rejected");
  assert.deepEqual(plain(store.getControlSettings("textPulses", "2")), { draft: "alpha", other: 7 },
    "rejected setting keys leave existing settings intact");
});

function createChatSharedEnv() {
  const realArray = Array;
  const counts = { from: 0 };
  const CountingArray = new Proxy(realArray, {
    get(target, property, receiver) {
      if (property === "from") {
        return (...args) => {
          counts.from += 1;
          return target.from(...args);
        };
      }
      return Reflect.get(target, property, receiver);
    }
  });
  const document = {};
  const windowObj = { console: silentConsole, document };
  const context = vm.createContext({
    window: windowObj, console: silentConsole, document, Array: CountingArray
  });
  vm.runInContext(read("Features/Chat-Scrambler-Shared.js"), context, {
    filename: "Features/Chat-Scrambler-Shared.js"
  });
  return {
    S: windowObj.PuppetClientChatScramblerShared,
    counts,
    reset() { counts.from = 0; }
  };
}

function seededRng(seed) {
  let state = (seed >>> 0) || 1;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

function whitespaceMask(value) {
  return Array.from(value).map(ch => /\s/.test(ch) ? "1" : "0").join("");
}

test("Chat Scrambler text scrambling avoids per-character array allocation", () => {
  const env = createChatSharedEnv();
  const sample = "Hello there, this is a long test message for chat scrambling performance 12345!";
  const styleConfig = style => ({
    enabled: true, style, intensity: 100, preset: "custom", customSymbols: "!@#$%&?*"
  });
  for (const style of ["character", "symbols", "partial", "progressive", "custom"]) {
    env.reset();
    const config = styleConfig(style);
    let out = "";
    for (let index = 0; index < 10; index += 1) {
      out = env.S.scrambleText(sample, config, seededRng(42 + index));
    }
    const perCall = env.counts.from / 10;
    assert.ok(perCall <= 3,
      style + " used " + perCall + " Array.from calls per scramble; expected <= 3");
    assert.equal(Array.from(out).length, Array.from(sample).length, style + " preserves text length");
    assert.equal(whitespaceMask(out), whitespaceMask(sample), style + " preserves whitespace");
  }
  const sanitised = env.S.sanitiseChatScrambler({ customSymbols: " a b " });
  assert.equal(sanitised.customSymbols, "ab", "custom symbol sanitising still strips whitespace");
  assert.equal(env.S.sanitiseChatScrambler({ customSymbols: "" }).customSymbols, "!@#$%&?*",
    "empty custom symbols still fall back to the defaults");
});

test("Chat Scrambler DOM collection reads each class list once and avoids temporary arrays", () => {
  const env = createChatSharedEnv();
  function textNode(value) {
    return { nodeType: 3, nodeValue: value };
  }
  function element(tag, className) {
    const node = { nodeType: 1, tagName: tag.toUpperCase(), childNodes: [], classNameReads: 0 };
    let current = className || "";
    Object.defineProperty(node, "className", {
      get() { node.classNameReads += 1; return current; },
      set(value) { current = String(value); }
    });
    node.append = (...children) => {
      for (const child of children) node.childNodes.push(child);
      return node;
    };
    return node;
  }
  const row = element("div", "ChatMessage ChatMessageChat");
  const meta = element("div", "chat-room-metadata");
  const time = element("span", "chat-room-time");
  time.append(textNode("12:00"));
  const sender = element("span", "chat-room-sender");
  sender.append(textNode("123"));
  meta.append(time, sender);
  const nameButton = element("button", "blank-button button ChatMessageName");
  nameButton.append(textNode("Alice"));
  const content = element("span", "chat-room-message-content");
  const messageSpan = element("span", "chat-room-message-text");
  messageSpan.append(textNode("Hello world"));
  const excluded = element("span", "chat-room-time");
  excluded.append(textNode("12:00"));
  content.append(messageSpan, excluded);
  row.append(meta, nameButton, textNode(": "), content);
  const allElements = [row, meta, time, sender, nameButton, content, messageSpan, excluded];

  env.reset();
  const nodes = env.S.collectMessageTextNodes(row);
  assert.deepEqual(Array.from(nodes, node => node.nodeValue), ["Hello world"]);
  assert.equal(env.counts.from, 0, "DOM collection must not allocate child arrays with Array.from");
  const reads = allElements.reduce((sum, node) => sum + node.classNameReads, 0);
  assert.ok(reads <= allElements.length * 2,
    "class lists were re-read " + reads + " times across " + allElements.length + " elements");
});

function createDragEnv() {
  const frames = new Map();
  let nextId = 1;
  const windowObj = {
    console: silentConsole,
    requestAnimationFrame(fn) {
      const id = nextId;
      nextId += 1;
      frames.set(id, fn);
      return id;
    },
    cancelAnimationFrame(id) { frames.delete(id); }
  };
  const context = vm.createContext({ window: windowObj, console: silentConsole });
  vm.runInContext(read("Features/Mini-Controls-Drag.js"), context, {
    filename: "Features/Mini-Controls-Drag.js"
  });
  return {
    drag: windowObj.PuppetClientMiniDrag,
    pending: () => frames.size,
    flush() {
      const due = [...frames.entries()];
      frames.clear();
      for (const [, fn] of due) fn();
    }
  };
}

test("mini dragging ignores duplicate pointer frames and cleans up", () => {
  const env = createDragEnv();
  const listeners = new Map();
  const handle = {
    addEventListener(type, fn) { listeners.set(type, [...(listeners.get(type) || []), fn]); },
    removeEventListener(type, fn) { listeners.set(type, (listeners.get(type) || []).filter(f => f !== fn)); },
    setPointerCapture() {},
    releasePointerCapture() {},
    dispatch(type, event) {
      for (const fn of [...(listeners.get(type) || [])]) fn(event);
    },
    listenerCount: type => (listeners.get(type) || []).length
  };
  const writes = { transform: 0, left: 0, top: 0 };
  const style = {};
  for (const property of ["transform", "left", "top"]) {
    let value = "";
    Object.defineProperty(style, property, {
      get() { return value; },
      set(next) { value = String(next); writes[property] += 1; }
    });
  }
  const windowEl = {
    style,
    className: "",
    classList: { add() {}, remove() {} }
  };
  const moves = [];
  const commits = [];
  const handleAttach = env.drag.attach({
    windowEl,
    handle,
    left: 100,
    top: 50,
    onMove: value => moves.push(value),
    onCommit: value => commits.push(value)
  });
  const event = (x, y) => ({
    pointerId: 1, button: 0, isPrimary: true, clientX: x, clientY: y,
    target: handle, preventDefault() {}
  });

  handle.dispatch("pointerdown", event(100, 100));
  handle.dispatch("pointermove", event(120, 110));
  assert.equal(env.pending(), 1, "pointer movement schedules one animation frame");
  env.flush();
  assert.equal(writes.transform, 1);
  assert.equal(moves.length, 1);

  handle.dispatch("pointermove", event(120, 110));
  env.flush();
  assert.equal(writes.transform, 1, "duplicate position does not rewrite the same transform");
  assert.equal(moves.length, 1, "duplicate position does not repeat onMove");

  handle.dispatch("pointermove", event(130, 115));
  env.flush();
  assert.equal(writes.transform, 2);
  assert.equal(moves.length, 2);

  handle.dispatch("pointerup", event(130, 115));
  assert.deepEqual(plain(commits), [{ left: 130, top: 65 }]);
  assert.equal(handle.listenerCount("pointerdown"), 1);
  handleAttach.destroy();
  assert.equal(handle.listenerCount("pointerdown"), 0, "destroy removes drag listeners");
});
