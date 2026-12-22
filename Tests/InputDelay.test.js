"use strict";

// Focused regression coverage for Input Delay.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const root = path.resolve(__dirname, "..");
const read = relative => fs.readFileSync(path.join(root, relative), "utf8");
const plain = value => (value === undefined ? undefined : JSON.parse(JSON.stringify(value)));

const inputSharedSource = read("Features/Input-Hook-Shared.js");
const sharedSource = read("Features/Input-Delay-Shared.js");
const executorSource = read("Features/Executors/Input-Delay.js");
const controlSource = read("Features/Controls/Input-Delay.js");
const uiSource = read("Features/Visual-Effects-UI.js");

function flush(count = 8) {
  return new Promise(resolve => {
    let left = count;
    const step = () => {
      left -= 1;
      if (left <= 0) resolve();
      else setImmediate(step);
    };
    setImmediate(step);
  });
}

function createClock(start = 1000) {
  let now = start;
  let nextId = 0;
  const timers = new Map();
  function setTimeoutFn(fn, delay) {
    const id = ++nextId;
    timers.set(id, { fn, at: now + Math.max(0, Number(delay) || 0), id });
    return id;
  }
  function clearTimeoutFn(id) { timers.delete(id); }
  function advance(ms) {
    const target = now + Math.max(0, Number(ms) || 0);
    let guard = 0;
    while (guard < 1000) {
      guard += 1;
      let next = null;
      for (const [id, timer] of timers) {
        if (timer.at <= target &&
            (!next || timer.at < next.at || (timer.at === next.at && id < next.id))) {
          next = { ...timer, id };
        }
      }
      if (!next) break;
      timers.delete(next.id);
      now = next.at;
      next.fn();
    }
    now = target;
  }
  return {
    setTimeout: setTimeoutFn,
    clearTimeout: clearTimeoutFn,
    advance,
    now: () => now,
    pending: () => timers.size,
    setNow: value => { now = value; }
  };
}

function loadShared() {
  const logs = [];
  const windowObj = {};
  windowObj.window = windowObj;
  const sandbox = {
    window: windowObj,
    console: { info() {}, warn() {}, error(...args) { logs.push(args); }, log() {} }
  };
  const context = vm.createContext(sandbox);
  vm.runInContext(inputSharedSource, context, { filename: "Features/Input-Hook-Shared.js" });
  vm.runInContext(sharedSource, context, { filename: "Features/Input-Delay-Shared.js" });
  return { window: windowObj, shared: windowObj.PuppetClientInputDelayShared, input: windowObj.PuppetClientInputShared, logs };
}

function makeElement(options = {}) {
  const attrs = options.attrs || {};
  return {
    tagName: options.tagName || "DIV",
    id: options.id || "",
    className: options.className || "",
    parentNode: options.parent || null,
    attrs,
    dispatched: [],
    isContentEditable: false,
    getAttribute(name) {
      return Object.prototype.hasOwnProperty.call(attrs, name) ? attrs[name] : null;
    },
    setAttribute(name, value) { attrs[name] = String(value); },
    removeAttribute(name) { delete attrs[name]; },
    addEventListener() {},
    removeEventListener() {},
    dispatchEvent(event) {
      this.dispatched.push(event);
      return true;
    }
  };
}

function setupExecutor(start = 1000) {
  const clock = createClock(start);
  const winListeners = new Map();
  const docListeners = new Map();
  const logs = { errors: [], infos: [] };

  function addListener(map, type, handler) {
    if (!map.has(type)) map.set(type, []);
    map.get(type).push(handler);
  }
  function removeListener(map, type, handler) {
    if (!map.has(type)) return;
    map.set(type, map.get(type).filter(item => item !== handler));
  }
  function listenerCountIn(map, type) {
    return (map.get(type) || []).length;
  }

  const body = makeElement({ tagName: "BODY" });
  const canvas = makeElement({ tagName: "CANVAS", id: "MainCanvas", parent: body });
  const chat = makeElement({ tagName: "INPUT", id: "InputChat", parent: body });
  const panel = makeElement({ tagName: "DIV", id: "pc-puppeteer", parent: body });
  const button = makeElement({ tagName: "BUTTON", parent: body });

  const doc = {
    visibilityState: "visible",
    documentElement: makeElement({ tagName: "HTML" }),
    body,
    addEventListener(type, handler) { addListener(docListeners, type, handler); },
    removeEventListener(type, handler) { removeListener(docListeners, type, handler); },
    dispatch(type, event = {}) {
      for (const handler of [...(docListeners.get(type) || [])]) handler(event);
    }
  };

  const windowObj = {
    document: doc,
    performance: { now: () => clock.now() },
    setTimeout: clock.setTimeout,
    clearTimeout: clock.clearTimeout,
    addEventListener(type, handler) { addListener(winListeners, type, handler); },
    removeEventListener(type, handler) { removeListener(winListeners, type, handler); },
    innerWidth: 1280,
    innerHeight: 720,
    matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} })
  };
  windowObj.console = {
    info(...args) { logs.infos.push(args); },
    warn() {},
    error(...args) { logs.errors.push(args); },
    log() {}
  };
  windowObj.window = windowObj;
  const defs = [];
  windowObj.PuppetClientPuppetFeatures = {
    registerModule(definition) { defs.push(definition); }
  };

  const sandbox = {
    window: windowObj,
    document: doc,
    console: windowObj.console,
    performance: windowObj.performance,
    setTimeout: clock.setTimeout,
    clearTimeout: clock.clearTimeout
  };
  const context = vm.createContext(sandbox);
  vm.runInContext("Math.random = function(){ return 0.5; };", context);
  vm.runInContext(inputSharedSource, context, { filename: "Features/Input-Hook-Shared.js" });
  vm.runInContext(sharedSource, context, { filename: "Features/Input-Delay-Shared.js" });
  vm.runInContext(executorSource, context, { filename: "Features/Executors/Input-Delay.js" });

  const shared = windowObj.PuppetClientInputDelayShared;
  const input = windowObj.PuppetClientInputShared;
  assert.ok(shared, "shared delay model loaded");
  assert.ok(input, "shared input helper loaded");
  assert.equal(defs.length, 1, "executor registers exactly one module");
  assert.equal(defs[0].id, "input-delay");
  assert.equal(logs.errors.length, 0, "executor loads without errors");

  const commands = new Map();
  const puppet = {
    registerCommand(name, handler, options) {
      commands.set(name, { handler, options });
      return () => commands.delete(name);
    }
  };
  const definition = defs[0];
  const cleanup = definition.register(puppet);

  function fireWindow(type, event) {
    for (const handler of [...(winListeners.get(type) || [])]) {
      handler.call(windowObj, event);
      if (event && event.__immediateStopped === true) break;
    }
  }
  function makeEvent(type, target, extra = {}) {
    return {
      type,
      target,
      detail: 1,
      clientX: 12,
      clientY: 34,
      screenX: 12,
      screenY: 34,
      repeat: false,
      shiftKey: false,
      ctrlKey: false,
      altKey: false,
      metaKey: false,
      isTrusted: true,
      defaultPrevented: false,
      __immediateStopped: false,
      preventDefault() { this.defaultPrevented = true; },
      stopPropagation() { this.__stopped = true; },
      stopImmediatePropagation() { this.__immediateStopped = true; },
      ...extra
    };
  }
  function keyDown(code, target = body, extra = {}) {
    const event = makeEvent("keydown", target, {
      code,
      key: extra.key || code,
      ...extra
    });
    fireWindow("keydown", event);
    return event;
  }
  function keyUp(code, target = body, extra = {}) {
    const event = makeEvent("keyup", target, {
      code,
      key: extra.key || code,
      ...extra
    });
    fireWindow("keyup", event);
    return event;
  }
  function click(target = canvas, extra = {}) {
    const event = makeEvent("click", target, { button: 0, ...extra });
    fireWindow("click", event);
    return event;
  }
  function setState(overrides = {}) {
    const base = shared.inputDelayDefaults();
    const categories = { ...base.categories, ...(overrides.categories || {}) };
    const payload = { ...base, ...overrides, categories };
    return commands.get("input-delay.set").handler(payload);
  }
  function statePayload(overrides = {}) {
    const base = shared.inputDelayDefaults();
    const categories = { ...base.categories, ...(overrides.categories || {}) };
    return { ...base, ...overrides, categories };
  }
  function listenerCount(type) { return listenerCountIn(winListeners, type); }
  function docListenerCount(type) { return listenerCountIn(docListeners, type); }

  return {
    clock, window: windowObj, document: doc, context, shared, input, logs,
    definition, commands, puppet, cleanup,
    body, canvas, chat, panel, button,
    fireWindow, keyDown, keyUp, click, setState, statePayload,
    listenerCount, docListenerCount
  };
}

// ---- Shared model ---------------------------------------------------------

test("Input Delay shared defaults, lenient sanitise and strict normalise", () => {
  const { shared } = loadShared();
  const defaults = shared.inputDelayDefaults();
  assert.deepEqual(plain(defaults), {
    enabled: false,
    mode: "fixed",
    delayMs: 200,
    variationMs: 0,
    minDelayMs: 80,
    maxDelayMs: 320,
    startDelayMs: 60,
    endDelayMs: 600,
    rampSeconds: 20,
    categories: { keyboard: true, mouse: false }
  });
  assert.deepEqual(plain(shared.MODES), ["fixed", "variable", "progressive"]);

  const clean = shared.sanitiseInputDelay({
    enabled: 1,
    mode: "unknown",
    delayMs: 9999,
    variationMs: -50,
    minDelayMs: 900,
    maxDelayMs: 100,
    startDelayMs: -20,
    endDelayMs: "bad",
    rampSeconds: 9999,
    categories: { mouse: true }
  });
  assert.equal(clean.enabled, false);
  assert.equal(clean.mode, "fixed");
  assert.equal(clean.delayMs, 2000);
  assert.equal(clean.variationMs, 0);
  assert.equal(clean.minDelayMs, 100);
  assert.equal(clean.maxDelayMs, 900);
  assert.equal(clean.startDelayMs, 0);
  assert.equal(clean.endDelayMs, 600);
  assert.equal(clean.rampSeconds, 300);
  assert.deepEqual(plain(clean.categories), { keyboard: true, mouse: true });

  const ordered = shared.sanitiseInputDelay({ minDelayMs: 500, maxDelayMs: 200 });
  assert.equal(ordered.minDelayMs, 200);
  assert.equal(ordered.maxDelayMs, 500);
  assert.deepEqual(plain(shared.sanitiseInputDelay(null)), plain(defaults));
  assert.deepEqual(plain(shared.sanitiseInputDelay({ categories: {} }).categories),
    { keyboard: true, mouse: false });

  const valid = shared.normaliseInputDelay({
    ...defaults,
    enabled: true,
    mode: "progressive",
    delayMs: 500,
    variationMs: 50,
    minDelayMs: 100,
    maxDelayMs: 400,
    startDelayMs: 200,
    endDelayMs: 900,
    rampSeconds: 30,
    categories: { keyboard: false, mouse: true }
  });
  assert.ok(valid);
  assert.equal(valid.enabled, true);
  assert.equal(valid.mode, "progressive");
  assert.deepEqual(plain(valid.categories), { keyboard: false, mouse: true });

  const invalidCases = [
    { ...defaults, extra: true },
    (() => { const copy = { ...defaults }; delete copy.delayMs; return copy; })(),
    { ...defaults, enabled: "true" },
    { ...defaults, mode: "random" },
    { ...defaults, delayMs: 200.5 },
    { ...defaults, delayMs: 2001 },
    { ...defaults, delayMs: -1 },
    { ...defaults, variationMs: 1001 },
    { ...defaults, rampSeconds: 0 },
    { ...defaults, rampSeconds: 301 },
    { ...defaults, startDelayMs: -1 },
    { ...defaults, minDelayMs: 500, maxDelayMs: 200 },
    { ...defaults, categories: { keyboard: true } },
    { ...defaults, categories: { keyboard: true, mouse: false, wheel: true } },
    { ...defaults, categories: { keyboard: "yes", mouse: false } }
  ];
  for (const value of invalidCases) {
    assert.equal(shared.normaliseInputDelay(value), null, JSON.stringify(value));
  }
});

test("Input Delay pure delayForInput covers fixed, variable and progressive modes", () => {
  const { shared } = loadShared();
  const defaults = shared.inputDelayDefaults();

  assert.equal(shared.delayForInput(defaults, 0, 0), 200);
  assert.equal(shared.delayForInput(defaults, 5000, 1), 200);

  const fixedVariation = { ...defaults, delayMs: 200, variationMs: 100 };
  assert.equal(shared.delayForInput(fixedVariation, 0, 0), 100);
  assert.equal(shared.delayForInput(fixedVariation, 0, 0.5), 200);
  assert.equal(shared.delayForInput(fixedVariation, 0, 1), 300);
  assert.equal(shared.delayForInput(fixedVariation, 0, -3), 100);
  assert.equal(shared.delayForInput(fixedVariation, 0, 9), 300);
  assert.equal(shared.delayForInput({ ...defaults, delayMs: 2000, variationMs: 1000 }, 0, 1), 3000);
  assert.equal(shared.delayForInput({ ...defaults, delayMs: 50, variationMs: 1000 }, 0, 0), 0);

  const variable = { ...defaults, mode: "variable", minDelayMs: 80, maxDelayMs: 320 };
  assert.equal(shared.delayForInput(variable, 0, 0), 80);
  assert.equal(shared.delayForInput(variable, 0, 0.5), 200);
  assert.equal(shared.delayForInput(variable, 0, 1), 320);

  const progressive = {
    ...defaults, mode: "progressive", startDelayMs: 60, endDelayMs: 600,
    rampSeconds: 10, variationMs: 0
  };
  assert.equal(shared.delayForInput(progressive, 0, 0.5), 60);
  assert.equal(shared.delayForInput(progressive, 5000, 0.5), 330);
  assert.equal(shared.delayForInput(progressive, 10000, 0.5), 600);
  assert.equal(shared.delayForInput(progressive, 50000, 0.5), 600);
  const progressiveVariation = { ...progressive, variationMs: 50 };
  assert.equal(shared.delayForInput(progressiveVariation, 0, 0), 10);
  assert.equal(shared.delayForInput(progressiveVariation, 0, 1), 110);

  assert.equal(shared.delayForInput({ nonsense: true }, 0, 0.5), 200);
  assert.equal(shared.formatDelay(200), "200 ms (0.20 s)");
  assert.equal(shared.formatDelay(0), "No delay (0 ms)");
  assert.equal(shared.formatDelay(1500), "1500 ms (1.5 s)");
});

// ---- Executor -------------------------------------------------------------

test("Input Delay executor delays keydown and keyup with fixed timing and ignores repeats/loops", () => {
  const h = setupExecutor();
  h.setState({ enabled: true, delayMs: 120, categories: { keyboard: true, mouse: false } });
  assert.equal(h.listenerCount("keydown"), 1);
  assert.equal(h.listenerCount("keyup"), 1);
  assert.equal(h.listenerCount("click"), 0);
  assert.equal(h.listenerCount("blur"), 1);
  assert.equal(h.listenerCount("pagehide"), 1);
  assert.equal(h.docListenerCount("visibilitychange"), 1);
  assert.deepEqual([...h.commands.keys()].sort(), [
    "input-delay.clear", "input-delay.get", "input-delay.set"
  ]);

  const down = h.keyDown("ArrowLeft");
  assert.equal(down.defaultPrevented, true);
  assert.equal(down.__immediateStopped, true);
  assert.equal(h.body.dispatched.length, 0);
  h.clock.advance(119);
  assert.equal(h.body.dispatched.length, 0);
  h.clock.advance(1);
  assert.equal(h.body.dispatched.length, 1);
  const syntheticDown = h.body.dispatched[0];
  assert.equal(syntheticDown.type, "keydown");
  assert.equal(syntheticDown.code, "ArrowLeft");
  assert.equal(h.input.isSyntheticEvent(syntheticDown), true);

  // Repeated keydown while held is swallowed and never queues another event.
  const repeat = h.keyDown("ArrowLeft", h.body, { repeat: true });
  assert.equal(repeat.defaultPrevented, true);
  h.clock.advance(500);
  assert.equal(h.body.dispatched.length, 1);

  const up = h.keyUp("ArrowLeft");
  assert.equal(up.defaultPrevented, true);
  h.clock.advance(119);
  assert.equal(h.body.dispatched.length, 1);
  h.clock.advance(1);
  assert.equal(h.body.dispatched.length, 2);
  assert.equal(h.body.dispatched[1].type, "keyup");
  assert.equal(h.body.dispatched[1].code, "ArrowLeft");
  assert.equal(h.body.dispatched[1].keyCode, 37);
  assert.equal(h.clock.pending(), 0);

  // A synthetic event re-entering the capture listener is ignored (no loop).
  const synthetic = h.input.createKeyboardEvent("keydown", "ArrowLeft", {});
  h.fireWindow("keydown", synthetic);
  assert.equal(synthetic.defaultPrevented, false);
  assert.equal(h.clock.pending(), 0);

  // Unsupported keys pass through untouched.
  assert.equal(h.keyDown("KeyE").defaultPrevented, false);
  assert.equal(h.keyDown("Enter").defaultPrevented, false);
  assert.equal(h.clock.pending(), 0);
});

test("Input Delay executor supports variable and progressive timings", () => {
  const variable = setupExecutor();
  variable.setState({
    enabled: true, mode: "variable", minDelayMs: 100, maxDelayMs: 300,
    categories: { keyboard: true, mouse: false }
  });
  // Math.random is fixed at 0.5 in the harness, so the variable delay is 200.
  variable.keyDown("KeyW");
  variable.clock.advance(199);
  assert.equal(variable.body.dispatched.length, 0);
  variable.clock.advance(1);
  assert.equal(variable.body.dispatched.length, 1);
  assert.equal(variable.body.dispatched[0].code, "KeyW");
  variable.keyUp("KeyW");
  variable.clock.advance(200);
  assert.equal(variable.body.dispatched.length, 2);
  assert.equal(variable.clock.pending(), 0);

  const progressive = setupExecutor();
  progressive.setState({
    enabled: true, mode: "progressive", startDelayMs: 100, endDelayMs: 500,
    rampSeconds: 10, variationMs: 0, categories: { keyboard: true, mouse: false }
  });
  progressive.clock.advance(5000);
  progressive.keyDown("ArrowUp");
  progressive.clock.advance(299);
  assert.equal(progressive.body.dispatched.length, 0);
  progressive.clock.advance(1);
  assert.equal(progressive.body.dispatched.length, 1);
  progressive.keyUp("ArrowUp");
  // Elapsed is now 5300 ms: 100 + 400 * 0.53 = 312 ms.
  progressive.clock.advance(311);
  assert.equal(progressive.body.dispatched.length, 1);
  progressive.clock.advance(1);
  assert.equal(progressive.body.dispatched.length, 2);
  assert.equal(progressive.clock.pending(), 0);
});

test("Input Delay executor bounds the pending queue and passes overflow through", () => {
  const h = setupExecutor();
  h.setState({ enabled: true, delayMs: 100, categories: { keyboard: true, mouse: true } });
  const codes = ["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "KeyW", "KeyA", "KeyS", "KeyD"];
  for (const code of codes) {
    const event = h.keyDown(code);
    assert.equal(event.defaultPrevented, true, code + " delayed");
  }
  assert.equal(h.clock.pending(), 8);
  for (let index = 0; index < 16; index += 1) {
    const event = h.click(h.canvas);
    assert.equal(event.defaultPrevented, true, "click " + index + " delayed");
  }
  assert.equal(h.clock.pending(), 24);

  const overflow = h.click(h.canvas);
  assert.equal(overflow.defaultPrevented, false, "overflow input passes through unmodified");
  assert.equal(overflow.__immediateStopped, false);
  assert.equal(h.clock.pending(), 24);
  assert.equal(h.canvas.dispatched.length, 0);

  h.clock.advance(100);
  assert.equal(h.body.dispatched.length, 8);
  assert.equal(h.canvas.dispatched.length, 16);
  assert.equal(h.clock.pending(), 0);
});

test("Input Delay cancels a key whose release arrives before delivery", () => {
  const h = setupExecutor();
  h.setState({ enabled: true, delayMs: 200, categories: { keyboard: true, mouse: false } });
  h.keyDown("ArrowDown");
  const up = h.keyUp("ArrowDown");
  assert.equal(up.defaultPrevented, true);
  h.clock.advance(500);
  assert.equal(h.body.dispatched.length, 0);
  assert.equal(h.clock.pending(), 0);
});

test("Input Delay cancels or releases owned keys when keyup arrives after focus moves", () => {
  const h = setupExecutor();
  h.setState({ enabled: true, delayMs: 100, categories: { keyboard: true, mouse: false } });

  // Press still pending when focus moves to chat: keyup cancels it and is swallowed.
  assert.equal(h.keyDown("ArrowLeft", h.body).defaultPrevented, true);
  const pendingUp = h.keyUp("ArrowLeft", h.chat);
  assert.equal(pendingUp.defaultPrevented, true, "keyup owning a pending press is intercepted even from chat");
  h.clock.advance(500);
  assert.equal(h.body.dispatched.length, 0, "undelivered press is cancelled");
  assert.equal(h.chat.dispatched.length, 0, "chat receives no synthetic event");
  assert.equal(h.clock.pending(), 0);

  // Press already delivered when focus moves to chat: keyup releases to original target.
  h.keyDown("ArrowLeft", h.body);
  h.clock.advance(100);
  assert.equal(h.body.dispatched.length, 1);
  assert.equal(h.body.dispatched[0].type, "keydown");
  const heldUp = h.keyUp("ArrowLeft", h.chat);
  assert.equal(heldUp.defaultPrevented, true, "keyup owning a held press is intercepted even from chat");
  h.clock.advance(100);
  assert.equal(h.body.dispatched.length, 2, "synthetic keyup is sent to the original game target");
  assert.equal(h.body.dispatched[1].type, "keyup");
  assert.equal(h.body.dispatched[1].code, "ArrowLeft");
  assert.equal(h.chat.dispatched.length, 0, "chat target never receives the game keyup");
  assert.equal(h.clock.pending(), 0);

  // Pending map is clean: a later press is scheduled and delivered normally.
  h.keyDown("KeyW", h.body);
  h.clock.advance(100);
  assert.equal(h.body.dispatched.length, 3);
  assert.equal(h.body.dispatched[2].code, "KeyW");
});

test("Input Delay flushes hold and pending work on offline/disconnect and recovers cleanly", () => {
  const h = setupExecutor();
  h.setState({ enabled: true, delayMs: 200, categories: { keyboard: true, mouse: true } });
  assert.equal(h.listenerCount("offline"), 1);

  h.keyDown("ArrowLeft", h.body);
  h.clock.advance(200);
  assert.equal(h.body.dispatched.length, 1, "held key was delivered");
  h.keyDown("ArrowRight", h.body);
  h.click(h.canvas);
  assert.equal(h.clock.pending(), 2);

  h.window.navigator = { onLine: false };
  h.fireWindow("offline", {});
  assert.equal(h.clock.pending(), 0, "pending timers cancelled on offline");
  assert.equal(h.body.dispatched.length, 2, "held key released on offline");
  assert.equal(h.body.dispatched[1].type, "keyup");
  assert.equal(h.body.dispatched[1].code, "ArrowLeft");
  assert.equal(h.canvas.dispatched.length, 0, "pending click cancelled on offline");
  h.clock.advance(500);
  assert.equal(h.body.dispatched.length, 2, "nothing fires after offline");

  // While offline new inputs pass through unmodified and schedule nothing.
  assert.equal(h.keyDown("KeyW", h.body).defaultPrevented, false);
  assert.equal(h.click(h.canvas).defaultPrevented, false);
  assert.equal(h.clock.pending(), 0);

  // Reconnect resumes normal delayed input without duplicate listeners.
  h.window.navigator = { onLine: true };
  h.fireWindow("online", {});
  h.keyDown("KeyD", h.body);
  h.clock.advance(200);
  assert.equal(h.body.dispatched.length, 3);
  assert.equal(h.body.dispatched[2].code, "KeyD");
  assert.equal(h.listenerCount("keydown"), 1);
  assert.equal(h.listenerCount("offline"), 1);

  h.setState({ enabled: false });
  assert.equal(h.listenerCount("offline"), 0, "offline listener removed when disabled");
});

test("Input Delay cancels pending work and releases held keys on disable, clear and config change", () => {
  const h = setupExecutor();
  h.setState({ enabled: true, delayMs: 100, categories: { keyboard: true, mouse: true } });
  h.keyDown("KeyA");
  h.clock.advance(100);
  assert.equal(h.body.dispatched.length, 1);
  h.keyDown("KeyS");
  h.click(h.canvas);
  assert.equal(h.clock.pending(), 2);

  h.setState({ enabled: false });
  assert.equal(h.listenerCount("keydown"), 0);
  assert.equal(h.listenerCount("keyup"), 0);
  assert.equal(h.listenerCount("click"), 0);
  assert.equal(h.listenerCount("blur"), 0);
  assert.equal(h.listenerCount("pagehide"), 0);
  assert.equal(h.listenerCount("offline"), 0);
  assert.equal(h.docListenerCount("visibilitychange"), 0);
  assert.equal(h.body.dispatched.length, 2, "released held keydown with one synthetic keyup");
  assert.equal(h.body.dispatched[1].type, "keyup");
  assert.equal(h.body.dispatched[1].code, "KeyA");
  assert.equal(h.canvas.dispatched.length, 0, "pending click was cancelled");
  assert.equal(h.clock.pending(), 0);
  h.clock.advance(500);
  assert.equal(h.body.dispatched.length, 2);

  const c = setupExecutor();
  c.setState({ enabled: true, delayMs: 100, categories: { keyboard: true, mouse: false } });
  c.keyDown("KeyD");
  c.clock.advance(100);
  c.keyDown("KeyW");
  c.setState({ enabled: true, delayMs: 500, categories: { keyboard: true, mouse: false } });
  assert.equal(c.body.dispatched.length, 2, "held key released and pending key cancelled");
  assert.equal(c.body.dispatched[1].type, "keyup");
  assert.equal(c.clock.pending(), 0);
  c.keyDown("ArrowUp");
  c.clock.advance(499);
  assert.equal(c.body.dispatched.length, 2);
  c.clock.advance(1);
  assert.equal(c.body.dispatched.length, 3);
  assert.equal(c.body.dispatched[2].type, "keydown");

  const clear = setupExecutor();
  clear.setState({ enabled: true, delayMs: 100, categories: { keyboard: true, mouse: false } });
  clear.keyDown("KeyA");
  clear.clock.advance(100);
  clear.keyDown("KeyS");
  const cleared = clear.commands.get("input-delay.clear").handler();
  assert.equal(cleared.enabled, false);
  assert.equal(clear.listenerCount("keydown"), 0);
  assert.equal(clear.body.dispatched.length, 2);
  assert.equal(clear.body.dispatched[1].type, "keyup");
  assert.equal(clear.clock.pending(), 0);
  const got = clear.commands.get("input-delay.get").handler();
  assert.deepEqual(plain(got), plain(clear.shared.inputDelayDefaults()));
});

test("Input Delay flushes on blur, hidden tab and pagehide", () => {
  const h = setupExecutor();
  h.setState({ enabled: true, delayMs: 200, categories: { keyboard: true, mouse: true } });

  h.keyDown("ArrowLeft");
  h.clock.advance(200);
  h.keyDown("ArrowRight");
  h.click(h.canvas);
  h.fireWindow("blur", {});
  assert.equal(h.clock.pending(), 0);
  assert.equal(h.body.dispatched.filter(event => event.type === "keyup").length, 1);
  assert.equal(h.canvas.dispatched.length, 0);
  h.clock.advance(500);
  assert.equal(h.body.dispatched.length, 2);
  assert.equal(h.canvas.dispatched.length, 0);

  h.keyDown("KeyA");
  h.clock.advance(200);
  h.keyDown("KeyS");
  h.document.visibilityState = "hidden";
  h.document.dispatch("visibilitychange");
  assert.equal(h.clock.pending(), 0);
  assert.equal(h.body.dispatched.filter(event => event.type === "keyup").length, 2);
  h.clock.advance(500);
  assert.equal(h.body.dispatched.length, 4);
  h.document.visibilityState = "visible";

  h.keyDown("KeyW");
  h.clock.advance(200);
  h.keyDown("KeyD");
  h.fireWindow("pagehide", {});
  assert.equal(h.clock.pending(), 0);
  assert.equal(h.body.dispatched.filter(event => event.type === "keyup").length, 3);
  h.clock.advance(500);
  assert.equal(h.body.dispatched.length, 6);
});

test("Input Delay mouse category only delays primary clicks in the game area", () => {
  const h = setupExecutor();
  h.setState({ enabled: true, delayMs: 150, categories: { keyboard: true, mouse: true } });
  assert.equal(h.listenerCount("click"), 1);

  const delayed = h.click(h.canvas);
  assert.equal(delayed.defaultPrevented, true);
  assert.equal(delayed.__immediateStopped, true);
  assert.equal(h.click(h.button).defaultPrevented, false);
  assert.equal(h.click(h.chat).defaultPrevented, false);
  assert.equal(h.click(h.panel).defaultPrevented, false);
  assert.equal(h.click(h.canvas, { button: 2 }).defaultPrevented, false);
  assert.equal(h.click(h.canvas, { ctrlKey: true }).defaultPrevented, false);
  assert.equal(h.clock.pending(), 1);
  h.clock.advance(149);
  assert.equal(h.canvas.dispatched.length, 0);
  h.clock.advance(1);
  assert.equal(h.canvas.dispatched.length, 1);
  assert.equal(h.canvas.dispatched[0].type, "click");
  assert.equal(h.input.isSyntheticEvent(h.canvas.dispatched[0]), true);
  assert.equal(h.clock.pending(), 0);

  h.setState({ enabled: true, delayMs: 100, categories: { keyboard: true, mouse: false } });
  assert.equal(h.listenerCount("click"), 0);
  const passed = h.click(h.canvas);
  assert.equal(passed.defaultPrevented, false);
  assert.equal(h.clock.pending(), 0);
});

test("Input Delay never intercepts safety inputs, editable targets or Puppet Client UI", () => {
  const h = setupExecutor();
  h.setState({ enabled: true, delayMs: 150, categories: { keyboard: true, mouse: true } });

  assert.equal(h.keyDown("Escape").defaultPrevented, false);
  assert.equal(h.keyDown("Tab").defaultPrevented, false);
  assert.equal(h.keyDown("Enter").defaultPrevented, false);
  assert.equal(h.keyDown("F5").defaultPrevented, false);
  assert.equal(h.keyDown("F12").defaultPrevented, false);
  assert.equal(h.keyDown("ArrowLeft", h.chat).defaultPrevented, false);
  assert.equal(h.keyDown("ArrowLeft", h.panel).defaultPrevented, false);
  assert.equal(h.keyDown("ArrowLeft", h.button).defaultPrevented, false, "buttons keep keyboard navigation");
  const tab = makeElement({ tagName: "DIV", attrs: { role: "tab" }, parent: h.body });
  assert.equal(h.keyDown("ArrowLeft", tab).defaultPrevented, false, "ARIA widgets keep keyboard navigation");
  assert.equal(h.keyDown("ArrowLeft", h.body, { ctrlKey: true }).defaultPrevented, false);
  assert.equal(h.keyDown("ArrowLeft", h.body, { altKey: true }).defaultPrevented, false);
  assert.equal(h.keyDown("ArrowLeft", h.body, { metaKey: true }).defaultPrevented, false);
  assert.equal(h.keyDown("ArrowLeft", h.body, { keyCode: 229 }).defaultPrevented, false);
  assert.equal(h.keyDown("KeyE", h.body).defaultPrevented, false);

  const synthetic = h.input.createKeyboardEvent("keydown", "ArrowLeft", {});
  h.fireWindow("keydown", synthetic);
  assert.equal(synthetic.defaultPrevented, false);

  // Buttons and links are never delayed even when they sit inside a canvas-
  // shaped wrapper; the test button is a normal interactive element.
  const link = makeElement({ tagName: "A", parent: h.canvas });
  assert.equal(h.click(link).defaultPrevented, false);

  assert.equal(h.clock.pending(), 0);
});

test("Input Delay cleanup releases held keys, removes listeners and re-registers without duplicates", () => {
  const h = setupExecutor();
  h.setState({ enabled: true, delayMs: 100, categories: { keyboard: true, mouse: false } });
  assert.equal(h.listenerCount("keydown"), 1);
  h.keyDown("ArrowRight");
  h.clock.advance(100);
  assert.equal(h.body.dispatched.length, 1);

  h.cleanup();
  assert.equal(h.listenerCount("keydown"), 0);
  assert.equal(h.listenerCount("keyup"), 0);
  assert.equal(h.listenerCount("blur"), 0);
  assert.equal(h.listenerCount("pagehide"), 0);
  assert.equal(h.listenerCount("offline"), 0);
  assert.equal(h.commands.size, 0);
  assert.equal(h.body.dispatched.length, 2);
  assert.equal(h.body.dispatched[1].type, "keyup");
  assert.equal(h.clock.pending(), 0);

  const commands2 = new Map();
  const puppet2 = {
    registerCommand(name, handler, options) {
      commands2.set(name, { handler, options });
      return () => commands2.delete(name);
    }
  };
  const cleanup2 = h.definition.register(puppet2);
  const base = h.shared.inputDelayDefaults();
  commands2.get("input-delay.set").handler({
    ...base, enabled: true, delayMs: 80, categories: { keyboard: true, mouse: false }
  });
  assert.equal(h.listenerCount("keydown"), 1, "no duplicate listeners after reconnect");
  assert.equal(h.listenerCount("keyup"), 1);
  h.keyDown("KeyD");
  h.clock.advance(80);
  assert.equal(h.body.dispatched.length, 3);
  cleanup2();
  assert.equal(h.listenerCount("keydown"), 0);
  assert.equal(commands2.size, 0);
});

// ---- Control --------------------------------------------------------------

class FakeStyle {
  setProperty(name, value) { this[String(name)] = String(value); }
  removeProperty(name) { const old = this[String(name)]; delete this[String(name)]; return old || ""; }
  getPropertyValue(name) { return this[String(name)] === undefined ? "" : String(this[String(name)]); }
}

class FakeElement {
  constructor(tag, document) {
    this.tagName = String(tag || "").toUpperCase();
    this.ownerDocument = document || null;
    this.children = [];
    this.parentNode = null;
    this.attributes = {};
    this.dataset = {};
    this.style = new FakeStyle();
    this.listeners = {};
    this.className = "";
    this.id = "";
    this.hidden = false;
    this.disabled = false;
    this.checked = false;
    this.type = "";
    this.value = "";
    this.min = "";
    this.max = "";
    this.step = "";
    this.title = "";
    this.tabIndex = -1;
    this.open = false;
    this.clientWidth = 440;
    this.clientHeight = 248;
    this.textContentValue = "";
  }
  get textContent() {
    if (!this.children.length) return this.textContentValue;
    return this.textContentValue + this.children.map(child => child.textContent || "").join("");
  }
  set textContent(value) {
    this.textContentValue = String(value === undefined || value === null ? "" : value);
    this.children = [];
  }
  setAttribute(name, value) {
    this.attributes[String(name)] = String(value);
    if (name === "id") this.id = String(value);
    if (name === "class") this.className = String(value);
    if (name === "open") this.open = true;
  }
  getAttribute(name) {
    return Object.prototype.hasOwnProperty.call(this.attributes, String(name))
      ? this.attributes[String(name)] : null;
  }
  hasAttribute(name) { return Object.prototype.hasOwnProperty.call(this.attributes, String(name)); }
  removeAttribute(name) { delete this.attributes[String(name)]; }
  addEventListener(type, handler) {
    if (typeof handler !== "function") return;
    (this.listeners[type] ||= []).push(handler);
  }
  removeEventListener(type, handler) {
    if (this.listeners[type]) this.listeners[type] = this.listeners[type].filter(item => item !== handler);
  }
  dispatch(type, values = {}) {
    const event = {
      type,
      target: this,
      currentTarget: this,
      defaultPrevented: false,
      preventDefault() { this.defaultPrevented = true; },
      stopPropagation() {},
      stopImmediatePropagation() {},
      ...values
    };
    for (const handler of [...(this.listeners[type] || [])]) handler.call(this, event);
    return event;
  }
  click() {
    if (this.disabled) return;
    this.dispatch("click");
  }
  focus() {}
  append(...nodes) {
    for (const node of nodes) {
      if (!node || typeof node !== "object") continue;
      if (node.parentNode) node.parentNode.removeChild(node);
      node.parentNode = this;
      this.children.push(node);
    }
  }
  appendChild(node) { this.append(node); return node; }
  prepend(...nodes) {
    for (const node of [...nodes].reverse()) {
      if (!node) continue;
      if (node.parentNode) node.parentNode.removeChild(node);
      node.parentNode = this;
      this.children.unshift(node);
    }
  }
  replaceChildren(...nodes) {
    for (const child of this.children) child.parentNode = null;
    this.children = [];
    this.append(...nodes);
  }
  removeChild(node) {
    const index = this.children.indexOf(node);
    if (index >= 0) this.children.splice(index, 1);
    if (node) node.parentNode = null;
    return node;
  }
  remove() { if (this.parentNode) this.parentNode.removeChild(this); }
  contains(node) {
    if (node === this) return true;
    return this.children.some(child => child.contains ? child.contains(node) : false);
  }
  matches(selector) {
    const value = String(selector || "").trim();
    if (!value) return false;
    if (value.startsWith("#")) return this.id === value.slice(1);
    if (value.startsWith(".")) return String(this.className || "").split(/\s+/).includes(value.slice(1));
    if (/^[a-z0-9-]+$/i.test(value)) return this.tagName === value.toUpperCase();
    return false;
  }
  closest(selector) {
    let node = this;
    while (node) {
      if (node.matches && node.matches(selector)) return node;
      node = node.parentNode;
    }
    return null;
  }
  getBoundingClientRect() {
    return {
      left: 20, top: 30, right: 20 + this.clientWidth, bottom: 30 + this.clientHeight,
      width: this.clientWidth, height: this.clientHeight, x: 20, y: 30, toJSON() { return plain(this); }
    };
  }
}

function walk(node, visit) {
  if (!node || typeof node !== "object") return;
  visit(node);
  for (const child of node.children || []) walk(child, visit);
}

function findAll(start, predicate) {
  const found = [];
  walk(start, node => { if (predicate(node)) found.push(node); });
  return found;
}

function findOne(start, predicate) {
  return findAll(start, predicate)[0] || null;
}

function hasClass(node, name) {
  return !!node && String(node.className || "").split(/\s+/).includes(name);
}

function isLeafWithText(node, text) {
  return !!node && (!node.children || !node.children.length) && node.textContent === text;
}

function setupControlEnvironment(options = {}) {
  const clock = createClock(options.start || 1000);
  const docListeners = new Map();
  const winListeners = new Map();
  const logs = { errors: [], infos: [] };
  const doc = {
    visibilityState: "visible",
    activeElement: null,
    head: null,
    body: null,
    documentElement: null,
    listeners: docListeners,
    createElement(tag) { return new FakeElement(tag, doc); },
    addEventListener(type, handler) {
      if (!docListeners.has(type)) docListeners.set(type, []);
      docListeners.get(type).push(handler);
    },
    removeEventListener(type, handler) {
      if (!docListeners.has(type)) return;
      docListeners.set(type, docListeners.get(type).filter(item => item !== handler));
    },
    dispatch(type, event = {}) {
      for (const handler of [...(docListeners.get(type) || [])]) handler(event);
    },
    listenerCount(type) { return (docListeners.get(type) || []).length; }
  };
  doc.head = doc.createElement("head");
  doc.body = doc.createElement("body");
  doc.documentElement = doc.createElement("html");

  let reducedMotion = options.reducedMotion === true;
  const windowObj = {
    document: doc,
    performance: { now: () => clock.now() },
    setTimeout: clock.setTimeout,
    clearTimeout: clock.clearTimeout,
    innerWidth: 1280,
    innerHeight: 720,
    addEventListener(type, handler) {
      if (!winListeners.has(type)) winListeners.set(type, []);
      winListeners.get(type).push(handler);
    },
    removeEventListener(type, handler) {
      if (!winListeners.has(type)) return;
      winListeners.set(type, winListeners.get(type).filter(item => item !== handler));
    },
    matchMedia: () => ({
      matches: reducedMotion,
      addEventListener() {},
      removeEventListener() {}
    })
  };
  windowObj.console = {
    info(...args) { logs.infos.push(args); },
    warn() {},
    error(...args) { logs.errors.push(args); },
    log() {}
  };
  windowObj.window = windowObj;
  const registered = [];
  windowObj.PuppetClientControlPanel = {
    registerControl(definition) { registered.push(definition); }
  };

  const sandbox = {
    window: windowObj,
    document: doc,
    console: windowObj.console,
    performance: windowObj.performance,
    setTimeout: clock.setTimeout,
    clearTimeout: clock.clearTimeout
  };
  const context = vm.createContext(sandbox);
  vm.runInContext("Math.random = function(){ return 0.5; };", context);
  for (const [filename, source] of [
    ["Features/Input-Hook-Shared.js", inputSharedSource],
    ["Features/Input-Delay-Shared.js", sharedSource],
    ["Features/Visual-Effects-UI.js", uiSource],
    ["Features/Controls/Input-Delay.js", controlSource]
  ]) {
    vm.runInContext(source, context, { filename });
  }
  assert.equal(logs.errors.length, 0, "control sources load without errors");
  assert.equal(registered.length, 1, "control registers one workspace");

  function createHarness(initial = {}) {
    const state = {
      participant: initial.participant || { id: "2", label: "Tester", bonded: true },
      settings: new Map(Object.entries(initial.settings || {})),
      controlState: initial.controlState || null,
      controlStatus: initial.controlStatus || null,
      sent: [],
      selectionHandlers: [],
      responseHandlers: [],
      participantHandlers: []
    };
    const contextApi = {
      getSelectedParticipant: () => state.participant,
      setSetting(key, value, id) { state.settings.set(key + "@" + id, plain(value)); },
      getSetting(key, fallback, id) {
        const mapKey = key + "@" + id;
        return state.settings.has(mapKey) ? plain(state.settings.get(mapKey)) : fallback;
      },
      getControlState: () => state.controlState,
      getControlStatus: () => state.controlStatus,
      sendCommand(command, payload, id) {
        state.sent.push({ command, payload: plain(payload), id });
        return "req-" + state.sent.length;
      },
      onSelectionChange(handler) {
        state.selectionHandlers.push(handler);
        return () => {
          const index = state.selectionHandlers.indexOf(handler);
          if (index >= 0) state.selectionHandlers.splice(index, 1);
        };
      },
      onResponse(handler) {
        state.responseHandlers.push(handler);
        return () => {
          const index = state.responseHandlers.indexOf(handler);
          if (index >= 0) state.responseHandlers.splice(index, 1);
        };
      },
      onParticipantStatus(handler) {
        state.participantHandlers.push(handler);
        return () => {
          const index = state.participantHandlers.indexOf(handler);
          if (index >= 0) state.participantHandlers.splice(index, 1);
        };
      }
    };
    const workspace = doc.createElement("div");
    const cleanup = registered[0].mount(contextApi, workspace);
    function triggerSelection(p) {
      state.participant = p;
      for (const handler of [...state.selectionHandlers]) handler(p);
    }
    function triggerParticipantStatus(p) {
      state.participant = p;
      for (const handler of [...state.participantHandlers]) handler(p);
    }
    function triggerResponse(message) {
      for (const handler of [...state.responseHandlers]) handler(message);
    }
    return {
      state, contextApi, workspace, cleanup,
      triggerSelection, triggerParticipantStatus, triggerResponse
    };
  }
  return { clock, document: doc, window: windowObj, shared: windowObj.PuppetClientInputDelayShared, input: windowObj.PuppetClientInputShared, logs, registered, createHarness };
}

function controlUi(harness) {
  const root = findOne(harness.workspace, node => hasClass(node, "pc-input-delay-control"));
  assert.ok(root, "control root rendered");
  const readout = findOne(root, node => hasClass(node, "ve-id-readout"));
  const preview = findOne(root, node => hasClass(node, "ve-id-preview"));
  const timeline = findOne(root, node => hasClass(node, "ve-id-timeline"));
  const bar = findOne(root, node => hasClass(node, "ve-id-timeline-bar"));
  const inputMarker = findOne(root, node => hasClass(node, "ve-id-timeline-marker--input"));
  const outputMarker = findOne(root, node => hasClass(node, "ve-id-timeline-marker--output"));
  const live = findOne(root, node => hasClass(node, "ve-id-live"));
  const testButton = findOne(root, node => node.tagName === "BUTTON" && hasClass(node, "ve-id-test-button"));
  const resetButton = findOne(root, node => node.tagName === "BUTTON" &&
    node.children.length === 0 && node.textContent === "Reset to defaults");
  const enableInput = findOne(root, node => node.tagName === "INPUT" &&
    node.getAttribute("aria-label") === "Enable Input Delay");
  const keyboardInput = findOne(root, node => node.tagName === "INPUT" &&
    node.getAttribute("aria-label") === "Delay keyboard actions");
  const mouseInput = findOne(root, node => node.tagName === "INPUT" &&
    node.getAttribute("aria-label") === "Delay mouse clicks");
  const modeButton = label => findOne(root, node => node.tagName === "BUTTON" &&
    node.children.length === 0 && node.textContent === label);
  const statusNode = findOne(root, node => hasClass(node, "ve-status"));
  const targetInfo = findOne(root, node => hasClass(node, "ve-info") && String(node.textContent).includes("Selected Puppet"));
  const safetyNote = findOne(root, node => hasClass(node, "ve-id-safety"));
  const advanced = findOne(root, node => node.tagName === "DETAILS" && hasClass(node, "ve-details"));
  return {
    root, readout, preview, timeline, bar, inputMarker, outputMarker, live,
    testButton, resetButton, enableInput, keyboardInput, mouseInput, modeButton,
    statusNode, targetInfo, safetyNote, advanced
  };
}

function findSlider(root, labelText) {
  const label = findOne(root, node => hasClass(node, "ve-field-label") && node.textContent === labelText);
  assert.ok(label, "slider label exists: " + labelText);
  const head = label.parentNode;
  const field = head ? head.parentNode : null;
  assert.ok(field && hasClass(field, "ve-slider"), "slider field exists: " + labelText);
  return {
    field,
    range: findOne(field, node => hasClass(node, "ve-range")),
    number: findOne(field, node => hasClass(node, "ve-number"))
  };
}

function fieldHidden(root, labelText) {
  const slider = findSlider(root, labelText);
  let node = slider.field.parentNode;
  while (node && !hasClass(node, "ve-stack")) node = node.parentNode;
  assert.ok(node, "mode field container exists for " + labelText);
  return node.hidden === true || (node.style && node.style.display === "none");
}

function setToggle(input, checked, harness) {
  input.checked = checked;
  input.dispatch("change");
  void harness;
}

function setSlider(slider, value, type, harness) {
  slider.range.value = String(value);
  slider.range.dispatch(type);
  void harness;
}

test("Input Delay control mounts with exact metadata, contextual fields and live preview", async () => {
  const env = setupControlEnvironment();
  const definition = env.registered[0];
  assert.equal(definition.id, "input-delay");
  assert.equal(definition.title, "Input Delay");
  assert.equal(definition.description, "Delay supported keyboard and mouse input on the Puppet.");
  assert.deepEqual(plain(definition.keywords), ["input", "delay", "lag", "latency", "keyboard", "mouse", "timing", "response", "slow", "controls"]);

  const harness = env.createHarness();
  const ui = controlUi(harness);
  assert.equal(ui.root.getAttribute("data-control-id"), "input-delay");
  assert.ok(hasClass(ui.root, "pc-feature"));
  assert.equal(ui.readout.textContent, "Fixed delay: 200 ms (0.20 s).");
  assert.equal(ui.enableInput.checked, false);
  assert.equal(ui.keyboardInput.checked, true);
  assert.equal(ui.mouseInput.checked, false);
  assert.ok(ui.targetInfo && String(ui.targetInfo.textContent).includes("Tester"));
  assert.ok(ui.statusNode && String(ui.statusNode.textContent).includes("Preview ready"));
  assert.ok(ui.safetyNote && String(ui.safetyNote.textContent).includes("Escape"));
  assert.ok(ui.safetyNote && String(ui.safetyNote.textContent).includes("Puppet Client"));
  assert.ok(ui.advanced && ui.advanced.open === false);
  assert.equal(fieldHidden(ui.root, "Delay"), false);
  assert.equal(fieldHidden(ui.root, "Minimum delay"), true);
  assert.equal(fieldHidden(ui.root, "Start delay"), true);
  assert.equal(fieldHidden(ui.root, "Random variation"), false);

  ui.modeButton("Variable delay").dispatch("click");
  assert.equal(ui.modeButton("Variable delay").getAttribute("aria-pressed"), "true");
  assert.equal(fieldHidden(ui.root, "Delay"), true);
  assert.equal(fieldHidden(ui.root, "Minimum delay"), false);
  assert.equal(fieldHidden(ui.root, "Maximum delay"), false);
  assert.equal(fieldHidden(ui.root, "Start delay"), true);
  assert.equal(fieldHidden(ui.root, "Random variation"), true);
  assert.ok(ui.readout.textContent.startsWith("Variable delay:"));
  assert.ok(ui.readout.textContent.includes("80 ms"));
  assert.ok(ui.readout.textContent.includes("320 ms"));
  assert.equal(harness.state.sent.length, 1);
  assert.equal(harness.state.sent[0].command, "input-delay.set");
  assert.equal(harness.state.sent[0].payload.mode, "variable");
  assert.ok(harness.state.settings.has("state@2"));

  ui.modeButton("Progressive delay").dispatch("click");
  assert.equal(fieldHidden(ui.root, "Start delay"), false);
  assert.equal(fieldHidden(ui.root, "End delay"), false);
  assert.equal(fieldHidden(ui.root, "Ramp duration"), false);
  assert.equal(fieldHidden(ui.root, "Delay"), true);
  assert.equal(fieldHidden(ui.root, "Random variation"), false);
  assert.ok(ui.readout.textContent.startsWith("Progressive delay:"));
  assert.ok(ui.readout.textContent.includes("60 ms"));
  assert.ok(ui.readout.textContent.includes("600 ms"));
  assert.ok(ui.readout.textContent.includes("20 s"));

  ui.modeButton("Fixed delay").dispatch("click");
  assert.equal(fieldHidden(ui.root, "Delay"), false);
  assert.equal(fieldHidden(ui.root, "Start delay"), true);
  assert.equal(harness.state.sent.length, 3);

  // Live preview simulation uses the configured delay and cleans up timers.
  ui.testButton.click();
  assert.ok(ui.live.textContent.includes("original sent"));
  assert.ok(ui.live.textContent.includes("200 ms"));
  assert.equal(ui.inputMarker.getAttribute("data-active"), "true");
  assert.equal(ui.outputMarker.getAttribute("data-active"), "false");
  assert.equal(env.clock.pending(), 1);
  env.clock.advance(199);
  assert.ok(ui.live.textContent.includes("original sent"));
  env.clock.advance(1);
  assert.ok(ui.live.textContent.includes("Delivered:"));
  assert.ok(ui.live.textContent.includes("200 ms"));
  assert.equal(ui.inputMarker.getAttribute("data-active"), "false");
  assert.equal(ui.outputMarker.getAttribute("data-active"), "true");
  env.clock.advance(1500);
  assert.ok(ui.live.textContent.startsWith("Ready."));
  assert.equal(ui.outputMarker.getAttribute("data-active"), "false");
  assert.equal(env.clock.pending(), 0);

  // Repeating the test cancels the previous schedule instead of stacking it.
  ui.testButton.click();
  ui.testButton.click();
  assert.equal(env.clock.pending(), 1);
  ui.testButton.click();
  ui.testButton.click();
  env.clock.advance(200);
  assert.ok(ui.live.textContent.includes("Delivered:"));
  ui.testButton.click();
  assert.equal(env.clock.pending(), 1);

  // Supported movement keys work directly from the focused preview.
  ui.preview.focus();
  const keyEvent = ui.preview.dispatch("keydown", { code: "ArrowLeft", key: "ArrowLeft" });
  assert.equal(keyEvent.defaultPrevented, true);
  assert.ok(ui.live.textContent.includes("Move left (Left arrow)"));
  const escaping = ui.preview.dispatch("keydown", { code: "Escape", key: "Escape" });
  assert.equal(escaping.defaultPrevented, false);
  const modified = ui.preview.dispatch("keydown", { code: "ArrowRight", key: "ArrowRight", ctrlKey: true });
  assert.equal(modified.defaultPrevented, false);

  ui.testButton.click();
  harness.cleanup();
  assert.equal(env.clock.pending(), 0);
  assert.equal(env.document.listenerCount("visibilitychange"), 0);
  assert.equal(ui.preview.listeners.keydown ? ui.preview.listeners.keydown.length : 0, 0);
  assert.equal(ui.root.parentNode, null);
  assert.equal(harness.state.selectionHandlers.length, 0);
  assert.equal(harness.state.responseHandlers.length, 0);
  assert.equal(harness.state.participantHandlers.length, 0);
  await flush(2);
});

test("Input Delay control sliders, categories, enable and reset persist and send", async () => {
  const env = setupControlEnvironment();
  const harness = env.createHarness();
  const ui = controlUi(harness);

  const delaySlider = findSlider(ui.root, "Delay");
  setSlider(delaySlider, 500, "input");
  assert.equal(ui.readout.textContent, "Fixed delay: 500 ms (0.50 s).");
  assert.equal(harness.state.sent.length, 0, "slider input does not send");
  setSlider(delaySlider, 500, "change");
  assert.equal(harness.state.sent.length, 1);
  assert.equal(harness.state.sent[0].payload.delayMs, 500);
  assert.equal(harness.state.sent[0].payload.enabled, false);
  assert.equal(harness.state.sent[0].id, "2");
  assert.equal(harness.state.settings.get("state@2").delayMs, 500);

  const variationSlider = findSlider(ui.root, "Random variation");
  setSlider(variationSlider, 100, "input");
  assert.ok(ui.readout.textContent.includes("± 100 ms"));
  setSlider(variationSlider, 100, "change");
  assert.equal(harness.state.sent[1].payload.variationMs, 100);

  // Variable mode keeps min <= max even when the user drags one end past the other.
  ui.modeButton("Variable delay").dispatch("click");
  const minSlider = findSlider(ui.root, "Minimum delay");
  const maxSlider = findSlider(ui.root, "Maximum delay");
  setSlider(minSlider, 500, "change");
  const last = harness.state.sent[harness.state.sent.length - 1].payload;
  assert.equal(last.minDelayMs, 500);
  assert.equal(last.maxDelayMs, 500);
  assert.equal(maxSlider.range.value, "500");

  // Progressive fields update the ramp sample deterministically (0.5 midpoint).
  ui.modeButton("Progressive delay").dispatch("click");
  const startSlider = findSlider(ui.root, "Start delay");
  const endSlider = findSlider(ui.root, "End delay");
  const rampSlider = findSlider(ui.root, "Ramp duration");
  setSlider(startSlider, 100, "change");
  setSlider(endSlider, 900, "change");
  setSlider(rampSlider, 30, "change");
  const progressivePayload = harness.state.sent[harness.state.sent.length - 1].payload;
  assert.equal(progressivePayload.startDelayMs, 100);
  assert.equal(progressivePayload.endDelayMs, 900);
  assert.equal(progressivePayload.rampSeconds, 30);
  assert.ok(ui.readout.textContent.includes("100 ms"));
  assert.ok(ui.readout.textContent.includes("900 ms"));
  assert.ok(ui.readout.textContent.includes("30 s"));

  ui.modeButton("Fixed delay").dispatch("click");
  setToggle(ui.mouseInput, true, harness);
  let payload = harness.state.sent[harness.state.sent.length - 1].payload;
  assert.equal(payload.categories.mouse, true);
  assert.equal(payload.categories.keyboard, true);

  setToggle(ui.enableInput, true, harness);
  payload = harness.state.sent[harness.state.sent.length - 1].payload;
  assert.equal(payload.enabled, true);
  assert.equal(ui.statusNode.textContent, "Applying Input Delay to the Puppet…");
  assert.equal(harness.state.settings.get("state@2").enabled, true);

  ui.resetButton.click();
  payload = harness.state.sent[harness.state.sent.length - 1].payload;
  assert.equal(payload.enabled, false);
  assert.equal(payload.delayMs, 200);
  assert.equal(payload.categories.keyboard, true);
  assert.equal(payload.categories.mouse, false);
  assert.equal(ui.enableInput.checked, false);
  assert.equal(ui.mouseInput.checked, false);
  assert.equal(ui.readout.textContent, "Fixed delay: 200 ms (0.20 s).");
  assert.equal(fieldHidden(ui.root, "Delay"), false);
  harness.cleanup();
  await flush(2);
});

test("Input Delay control handles responses safely and ignores stale or unsolicited replies", async () => {
  const env = setupControlEnvironment();
  const harness = env.createHarness();
  const ui = controlUi(harness);

  setToggle(ui.enableInput, true, harness);
  assert.equal(harness.state.sent.length, 1);
  const sentPayload = harness.state.sent[0].payload;
  assert.equal(harness.state.sent[0].command, "input-delay.set");
  assert.equal(ui.statusNode.textContent, "Applying Input Delay to the Puppet…");

  // Wrong sender, wrong command and wrong request id are ignored.
  harness.triggerResponse({ from: "999", command: "input-delay.set", requestId: "req-1", status: "ok", result: sentPayload });
  harness.triggerResponse({ from: "2", command: "other.set", requestId: "req-1", status: "ok", result: sentPayload });
  harness.triggerResponse({ from: "2", command: "input-delay.set", requestId: "req-999", status: "error", error: { message: "wrong id" } });
  assert.equal(ui.statusNode.textContent, "Applying Input Delay to the Puppet…");

  // Queued and timeout replies keep the pending request and explain delivery.
  harness.triggerResponse({ from: "2", command: "input-delay.set", requestId: "req-1", status: "queued" });
  assert.ok(ui.statusNode.textContent.includes("pending delivery"));
  harness.triggerResponse({ from: "2", command: "input-delay.set", requestId: "req-1", status: "timeout" });
  assert.ok(ui.statusNode.textContent.includes("no confirmation yet"));

  // Stale revisions are ignored while a pending request exists.
  harness.state.controlState = { revision: 5, payload: null };
  harness.triggerResponse({ from: "2", command: "input-delay.set", requestId: "req-1", status: "ok", controlRevision: 4, result: sentPayload });
  assert.ok(ui.statusNode.textContent.includes("no confirmation yet"), "stale revision ignored");
  harness.state.controlState = null;
  harness.triggerResponse({ from: "2", command: "input-delay.set", requestId: "req-1", status: "ok", controlRevision: 6, result: sentPayload });
  assert.equal(ui.statusNode.textContent, "Puppet confirmed: Input Delay is active.");
  assert.equal(ui.enableInput.checked, true);

  // Unsolicited replies with no pending request are ignored completely.
  harness.triggerResponse({ from: "2", command: "input-delay.set", status: "error", error: { message: "unsolicited" } });
  assert.equal(ui.statusNode.textContent, "Puppet confirmed: Input Delay is active.");

  // Error reply is shown clearly and clears the pending state.
  setToggle(ui.enableInput, false, harness);
  assert.equal(harness.state.sent.length, 2);
  harness.triggerResponse({ from: "2", command: "input-delay.set", requestId: "req-2", status: "failed", error: { message: "Puppet rejected the delay" } });
  assert.equal(ui.statusNode.textContent, "Could not apply Input Delay: Puppet rejected the delay");

  // Confirmation adopts a sanitised result when local state has not changed.
  setToggle(ui.enableInput, true, harness);
  const thirdPayload = { ...harness.state.sent[2].payload, delayMs: 350 };
  harness.triggerResponse({ from: "2", command: "input-delay.set", requestId: "req-3", status: "ok", result: thirdPayload });
  assert.equal(ui.enableInput.checked, true);
  assert.equal(findSlider(ui.root, "Delay").range.value, "350");
  assert.equal(ui.readout.textContent, "Fixed delay: 350 ms (0.35 s).");
  harness.cleanup();
  await flush(2);
});

test("Input Delay control disables controls without a verified tether and respects saved state", async () => {
  const env = setupControlEnvironment();
  const harness = env.createHarness({
    settings: {
      "state@2": {
        enabled: true,
        mode: "progressive",
        startDelayMs: 120,
        endDelayMs: 880,
        rampSeconds: 25,
        categories: { keyboard: true, mouse: true }
      }
    }
  });
  const ui = controlUi(harness);
  assert.equal(ui.enableInput.checked, true);
  assert.equal(ui.keyboardInput.checked, true);
  assert.equal(ui.mouseInput.checked, true);
  assert.ok(ui.readout.textContent.startsWith("Progressive delay:"));
  assert.ok(ui.readout.textContent.includes("120 ms"));
  assert.ok(ui.readout.textContent.includes("880 ms"));
  assert.equal(fieldHidden(ui.root, "Start delay"), false);
  assert.equal(fieldHidden(ui.root, "Delay"), true);
  assert.equal(fieldHidden(ui.root, "Random variation"), false);

  harness.triggerSelection({ id: "2", label: "Tester", bonded: false });
  assert.equal(ui.enableInput.disabled, true);
  assert.equal(ui.testButton.disabled, true);
  assert.equal(ui.resetButton.disabled, true);
  assert.ok(ui.targetInfo.textContent.includes("Tether not verified"));
  assert.ok(ui.statusNode.textContent.includes("not verified"));

  ui.testButton.click();
  assert.equal(ui.live.textContent.startsWith("Ready."), true);
  assert.equal(env.clock.pending(), 0);

  harness.triggerParticipantStatus({ id: "2", label: "Tester", bonded: true });
  assert.equal(ui.enableInput.disabled, false);
  assert.equal(ui.testButton.disabled, false);
  assert.ok(ui.statusNode.textContent.includes("verified"));

  // getControlState payload takes precedence over the local fallback setting.
  const second = env.createHarness({
    settings: { "state@2": { mode: "fixed", delayMs: 777 } },
    controlState: {
      revision: 2,
      payload: {
        enabled: false,
        mode: "variable",
        minDelayMs: 50,
        maxDelayMs: 150,
        categories: { keyboard: true, mouse: false }
      }
    }
  });
  const secondUi = controlUi(second);
  assert.ok(secondUi.readout.textContent.startsWith("Variable delay:"));
  assert.ok(secondUi.readout.textContent.includes("50 ms"));
  assert.ok(secondUi.readout.textContent.includes("150 ms"));
  assert.equal(fieldHidden(secondUi.root, "Minimum delay"), false);

  second.cleanup();
  harness.cleanup();
  await flush(2);
});
