"use strict";

// Responsive, windowed-browser and interaction coverage for the independent
// Tarot Cards Puppet overlay. Uses Node's VM with a fake DOM, a fake viewport
// and controlled ResizeObserver / window resize sources. No live browser or
// live Bondage Club behaviour is claimed by these tests.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const root = path.resolve(__dirname, "..");
const read = relative => fs.readFileSync(path.join(root, relative), "utf8");
const silentConsole = { info() {}, warn() {}, error() {}, log() {} };
const clone = value => (value === undefined ? undefined : JSON.parse(JSON.stringify(value)));
const flush = async (rounds = 8) => {
  for (let i = 0; i < rounds; i += 1) await Promise.resolve();
};

class FakeElement {
  constructor(tag, ownerDocument, namespaceURI) {
    this.tagName = String(tag || "").toUpperCase();
    this.nodeName = this.tagName;
    this.ownerDocument = ownerDocument || null;
    this.namespaceURI = namespaceURI || null;
    this.children = [];
    this.parentNode = null;
    this.attributes = {};
    this.dataset = {};
    this.className = "";
    this.id = "";
    this.hidden = false;
    this.disabled = false;
    this.type = "";
    this._text = "";
    this.listeners = {};
    this.style = {};
    this.scrollHeight = 0;
    this.clientHeight = 0;
    this.scrollTop = 0;
    const el = this;
    this.classList = {
      add(...names) {
        const parts = String(el.className || "").split(/\s+/).filter(Boolean);
        for (const name of names) {
          if (name && !parts.includes(name)) parts.push(name);
        }
        el.className = parts.join(" ");
      },
      remove(...names) {
        const set = new Set(names);
        el.className = String(el.className || "").split(/\s+/).filter(part => part && !set.has(part)).join(" ");
      },
      contains(name) {
        return String(el.className || "").split(/\s+/).includes(name);
      }
    };
  }
  get textContent() {
    if (this.children.length) return this.children.map(child => child.textContent).join("") + this._text;
    return this._text;
  }
  set textContent(value) {
    this._text = value == null ? "" : String(value);
    for (const child of this.children) child.parentNode = null;
    this.children.length = 0;
  }
  setAttribute(name, value) {
    const key = String(name);
    const text = value == null ? "" : String(value);
    this.attributes[key] = text;
    if (key === "id") this.id = text;
    if (key === "class") this.className = text;
    if (key.startsWith("data-")) {
      const camel = key.slice(5).replace(/-([a-z])/g, (_, char) => char.toUpperCase());
      this.dataset[camel] = text;
    }
  }
  getAttribute(name) {
    const key = String(name);
    if (Object.prototype.hasOwnProperty.call(this.attributes, key)) return this.attributes[key];
    if (key === "id" && this.id) return this.id;
    if (key === "class" && this.className) return this.className;
    if (key === "disabled") return this.disabled ? "" : null;
    return null;
  }
  appendChild(node) {
    if (!node) return node;
    if (node.parentNode && typeof node.parentNode.removeChild === "function") node.parentNode.removeChild(node);
    node.parentNode = this;
    this.children.push(node);
    return node;
  }
  append(...nodes) {
    for (const node of nodes) {
      if (node && typeof node === "object") this.appendChild(node);
    }
  }
  removeChild(node) {
    const index = this.children.indexOf(node);
    if (index >= 0) this.children.splice(index, 1);
    if (node) node.parentNode = null;
    return node;
  }
  remove() {
    if (this.parentNode) this.parentNode.removeChild(this);
  }
  addEventListener(type, handler) {
    if (typeof handler !== "function") return;
    if (!this.listeners[type]) this.listeners[type] = [];
    this.listeners[type].push(handler);
  }
  removeEventListener(type, handler) {
    if (!this.listeners[type]) return;
    this.listeners[type] = this.listeners[type].filter(item => item !== handler);
  }
  dispatch(type, extra = {}) {
    const event = {
      type,
      target: this,
      currentTarget: this,
      defaultPrevented: false,
      preventDefault() { this.defaultPrevented = true; },
      stopPropagation() {},
      ...extra
    };
    for (const handler of [...(this.listeners[type] || [])]) handler.call(this, event);
    return event;
  }
  click() {
    if (this.disabled) return;
    this.dispatch("click");
  }
  focus() {
    if (this.ownerDocument) this.ownerDocument.activeElement = this;
  }
}

function walk(node, visitor) {
  if (!node || typeof node !== "object") return;
  visitor(node);
  for (const child of node.children || []) walk(child, visitor);
}

function all(rootNode, predicate = () => true) {
  const found = [];
  walk(rootNode, node => { if (predicate(node)) found.push(node); });
  return found;
}

function byClass(rootNode, className) {
  return all(rootNode, node => String(node.className || "").split(/\s+/).includes(className));
}

function buttonByText(rootNode, text) {
  return all(rootNode, node => node.tagName === "BUTTON" && String(node.textContent || "").trim() === text)[0] || null;
}

function createDocument() {
  const doc = { activeElement: null, listeners: {} };
  doc.documentElement = new FakeElement("html", doc);
  doc.head = new FakeElement("head", doc);
  doc.body = new FakeElement("body", doc);
  doc.createElement = tag => new FakeElement(tag, doc);
  doc.createElementNS = (namespaceURI, tag) => new FakeElement(tag, doc, namespaceURI);
  doc.getElementById = id => {
    let found = null;
    walk(doc.body, node => { if (!found && node.id === id) found = node; });
    if (!found) walk(doc.head, node => { if (!found && node.id === id) found = node; });
    return found;
  };
  doc.addEventListener = (type, handler) => {
    if (typeof handler !== "function") return;
    if (!doc.listeners[type]) doc.listeners[type] = [];
    doc.listeners[type].push(handler);
  };
  doc.removeEventListener = (type, handler) => {
    if (!doc.listeners[type]) return;
    doc.listeners[type] = doc.listeners[type].filter(item => item !== handler);
  };
  doc.listenerCount = type => (doc.listeners[type] || []).length;
  doc.dispatch = (type, extra = {}) => {
    const event = {
      type,
      target: doc.body,
      currentTarget: doc,
      defaultPrevented: false,
      preventDefault() { this.defaultPrevented = true; },
      stopPropagation() {},
      ...extra
    };
    for (const handler of [...(doc.listeners[type] || [])]) handler.call(doc, event);
    return event;
  };
  return doc;
}

function createTimerQueue() {
  let sequence = 1;
  let now = 0;
  const timers = new Map();
  return {
    setTimeout(fn, ms) {
      const id = sequence++;
      timers.set(id, { fn, at: now + Math.max(0, Number(ms) || 0) });
      return id;
    },
    clearTimeout(id) { timers.delete(id); },
    advance(ms) {
      const target = now + Math.max(0, Number(ms) || 0);
      let guard = 0;
      while (guard < 1000) {
        guard += 1;
        let chosen = null;
        for (const entry of timers) {
          if (entry[1].at <= target && (!chosen || entry[1].at < chosen[1].at)) chosen = entry;
        }
        if (!chosen) break;
        const [id, timer] = chosen;
        timers.delete(id);
        now = timer.at;
        timer.fn();
      }
      now = target;
    },
    count() { return timers.size; }
  };
}

function eventTarget() {
  const listeners = new Map();
  return {
    addEventListener(type, handler) {
      if (!listeners.has(type)) listeners.set(type, []);
      listeners.get(type).push(handler);
    },
    removeEventListener(type, handler) {
      listeners.set(type, (listeners.get(type) || []).filter(item => item !== handler));
    },
    dispatch(type) {
      for (const handler of [...(listeners.get(type) || [])]) handler({ type });
    },
    count(type) { return (listeners.get(type) || []).length; }
  };
}

function makeOffer(shared, difficulty, cardCount, seed = 1) {
  for (let attempt = 0; attempt < 80; attempt += 1) {
    const result = shared.generateOffer({
      cardCount,
      difficulty,
      minMinutes: 5,
      maxMinutes: 120,
      rng: shared.createSeededRng(seed + attempt)
    });
    if (result.ok && result.offer && result.offer.cards.length === cardCount) return clone(result.offer);
  }
  throw new Error("Could not generate fixture offer for " + difficulty + "/" + cardCount);
}

function createEnvironment(options = {}) {
  const doc = createDocument();
  const timers = createTimerQueue();
  const windowEvents = eventTarget();
  const visualEvents = eventTarget();
  const observers = [];
  let width = options.width == null ? 1280 : options.width;
  let height = options.height == null ? 720 : options.height;

  const visualViewport = options.visualViewport
    ? {
        get width() { return width; },
        get height() { return height; },
        addEventListener: visualEvents.addEventListener,
        removeEventListener: visualEvents.removeEventListener
      }
    : null;

  class ResizeObserverStub {
    constructor(callback) {
      this.callback = callback;
      this.observed = [];
      this.disconnected = false;
      observers.push(this);
    }
    observe(node) { this.observed.push(node); }
    disconnect() { this.disconnected = true; }
    trigger() { if (!this.disconnected) this.callback([], this); }
  }

  const window = {
    console: silentConsole,
    document: doc,
    innerWidth: width,
    innerHeight: height,
    visualViewport,
    addEventListener: windowEvents.addEventListener,
    removeEventListener: windowEvents.removeEventListener,
    setTimeout: timers.setTimeout,
    clearTimeout: timers.clearTimeout
  };
  if (options.resizeObserver !== false) window.ResizeObserver = ResizeObserverStub;
  window.window = window;

  const sandbox = {
    window,
    console: silentConsole,
    document: doc,
    setTimeout: timers.setTimeout,
    clearTimeout: timers.clearTimeout
  };
  const context = vm.createContext(sandbox);
  const load = relative => vm.runInContext(read(relative), context, { filename: relative });
  load("Features/Tarot-Cards-Shared.js");
  load("Features/Tarot-Cards-Overlay.js");

  return {
    doc,
    window,
    timers,
    visualEvents,
    observers,
    shared: window.PuppetClientTarotCardsShared,
    overlay: window.PuppetClientTarotOverlay,
    setViewport(nextWidth, nextHeight) {
      width = nextWidth;
      height = nextHeight;
      window.innerWidth = nextWidth;
      window.innerHeight = nextHeight;
    },
    dispatchWindowResize() { windowEvents.dispatch("resize"); },
    dispatchVisualResize() { visualEvents.dispatch("resize"); },
    windowResizeCount() { return windowEvents.count("resize"); },
    visualResizeCount() { return visualEvents.count("resize"); },
    styleText() {
      const style = doc.head.children.find(child => child.tagName === "STYLE");
      return style ? style.textContent : "";
    }
  };
}

test("computeLayout classifies ordinary windowed viewports for two and three cards", () => {
  const env = createEnvironment();
  const { computeLayout } = env.overlay;
  assert.equal(typeof computeLayout, "function");

  const cases = [
    [{ width: 1280, height: 720, cardCount: 3 }, "row", false],
    [{ width: 1024, height: 640, cardCount: 3 }, "row", true],
    [{ width: 900, height: 700, cardCount: 3 }, "two-one", false],
    [{ width: 900, height: 600, cardCount: 3 }, "two-one", true],
    [{ width: 760, height: 520, cardCount: 3 }, "row", true],
    [{ width: 742, height: 424, cardCount: 3 }, "row", true],
    [{ width: 700, height: 500, cardCount: 3 }, "two-one", true],
    [{ width: 640, height: 700, cardCount: 3 }, "two-one", false],
    [{ width: 639, height: 700, cardCount: 3 }, "stack", false],
    [{ width: 390, height: 844, cardCount: 3 }, "stack", false],
    [{ width: 700, height: 700, cardCount: 2 }, "row", false],
    [{ width: 640, height: 700, cardCount: 2 }, "row", false],
    [{ width: 639, height: 700, cardCount: 2 }, "stack", false],
    [{ width: 390, height: 844, cardCount: 2 }, "stack", false]
  ];

  for (const [input, layout, compact] of cases) {
    const result = computeLayout(input);
    assert.equal(result.layout, layout, JSON.stringify(input) + " layout");
    assert.equal(result.compact, compact, JSON.stringify(input) + " compact flag");
    assert.equal(result.cardCount, input.cardCount);
    assert.equal(Object.isFrozen(result), true, "layout result is immutable");
    const positional = computeLayout(input.width, input.height, input.cardCount);
    assert.deepEqual({ ...positional }, { ...result }, "object and positional signatures agree");
  }

  assert.equal(computeLayout({ width: 1280, height: 720, cardCount: 3 }).compact, false);
  assert.equal(computeLayout({ width: 1280, height: 640, cardCount: 3 }).compact, true);
  assert.equal(computeLayout({ width: 1920, height: 1080, cardCount: 2 }).layout, "row");
  assert.equal(env.observers.length, 0, "loading modules creates no ResizeObserver");
  assert.equal(env.windowResizeCount(), 0, "loading modules adds no resize listener");
  assert.equal(env.timers.count(), 0, "loading modules schedules no timers");
});

test("overlay applies data-layout and data-compact and updates through ResizeObserver", () => {
  const env = createEnvironment({ width: 1280, height: 720, visualViewport: true });
  const offer = makeOffer(env.shared, "hard", 3, 41);
  let closed = 0;
  const controller = env.overlay.mount({
    overlay: { difficulty: "hard", cards: offer.cards },
    onSelect: async () => ({ ok: true }),
    onClosed() { closed += 1; }
  });
  assert.ok(controller, "overlay mounts");
  const rootNode = byClass(env.doc.body, "pc-tarot-overlay")[0];
  const grid = byClass(rootNode, "pc-tarot-overlay__cards")[0];
  assert.equal(grid.getAttribute("data-count"), "3");
  assert.equal(rootNode.getAttribute("data-layout"), "row");
  assert.equal(grid.getAttribute("data-layout"), "row");
  assert.equal(rootNode.getAttribute("data-compact"), "false");
  assert.equal(grid.getAttribute("data-compact"), "false");
  assert.equal(controller.getLayout(), "row");
  assert.equal(env.observers.length, 1, "one ResizeObserver is used on mount");
  assert.deepEqual(env.observers[0].observed, [rootNode], "the overlay root is observed");
  assert.equal(env.windowResizeCount(), 0, "no duplicate window resize listener with ResizeObserver");
  assert.equal(env.visualResizeCount(), 1, "visual viewport resize is observed for zoom/chrome changes");
  assert.equal(env.timers.count(), 0, "mounting alone schedules no timers");

  env.setViewport(900, 700);
  env.observers[0].trigger();
  assert.equal(rootNode.getAttribute("data-layout"), "two-one");
  assert.equal(grid.getAttribute("data-layout"), "two-one");
  assert.equal(rootNode.getAttribute("data-compact"), "false");

  env.setViewport(760, 520);
  env.dispatchVisualResize();
  assert.equal(rootNode.getAttribute("data-layout"), "row");
  assert.equal(grid.getAttribute("data-layout"), "row");
  assert.equal(rootNode.getAttribute("data-compact"), "true");
  assert.equal(grid.getAttribute("data-compact"), "true");

  env.setViewport(390, 844);
  env.observers[0].trigger();
  assert.equal(rootNode.getAttribute("data-layout"), "stack");
  assert.equal(grid.getAttribute("data-layout"), "stack");
  assert.equal(rootNode.getAttribute("data-compact"), "false");

  controller.close();
  assert.equal(closed, 1);
  assert.equal(env.observers[0].disconnected, true, "ResizeObserver disconnects on close");
  assert.equal(env.visualResizeCount(), 0, "visual viewport listener is removed on close");
  assert.equal(env.windowResizeCount(), 0);
  assert.equal(env.doc.body.children.length, 0);
  assert.equal(env.doc.head.children.length, 0);
  assert.equal(env.timers.count(), 0);
});

test("fallback window resize listener updates layout and is removed on close", () => {
  const env = createEnvironment({ width: 900, height: 700, resizeObserver: false });
  const offer = makeOffer(env.shared, "medium", 3, 43);
  const controller = env.overlay.mount({
    overlay: { difficulty: "medium", cards: offer.cards },
    onSelect: async () => ({ ok: true })
  });
  const rootNode = byClass(env.doc.body, "pc-tarot-overlay")[0];
  const grid = byClass(rootNode, "pc-tarot-overlay__cards")[0];
  assert.equal(rootNode.getAttribute("data-layout"), "two-one");
  assert.equal(env.windowResizeCount(), 1, "one passive window resize listener is installed");
  assert.equal(env.visualResizeCount(), 0);
  assert.equal(env.timers.count(), 0);

  env.setViewport(1280, 720);
  env.dispatchWindowResize();
  assert.equal(rootNode.getAttribute("data-layout"), "row");
  assert.equal(rootNode.getAttribute("data-compact"), "false");

  env.setViewport(390, 844);
  env.dispatchWindowResize();
  assert.equal(grid.getAttribute("data-layout"), "stack");

  controller.close();
  assert.equal(env.windowResizeCount(), 0, "window resize listener removed on close");
  assert.equal(env.doc.body.children.length, 0);
  assert.equal(env.doc.head.children.length, 0);
  assert.equal(env.timers.count(), 0);
});

test("responsive CSS uses dvh fallback, viewport constraints, internal card scroll and visible action", () => {
  const env = createEnvironment({ width: 1024, height: 640, visualViewport: false });
  const offer = makeOffer(env.shared, "extreme", 3, 47);
  const controller = env.overlay.mount({
    overlay: { difficulty: "extreme", cards: offer.cards },
    onSelect: async () => ({ ok: true })
  });
  const css = env.styleText();
  assert.match(css, /\.pc-tarot-overlay\{position:fixed;inset:0;z-index:\d+;display:flex;align-items:center;justify-content:center;box-sizing:border-box;width:100%;height:100vh;height:100dvh;max-height:100dvh/);
  assert.match(css, /env\(safe-area-inset-top\)/);
  assert.match(css, /overflow:hidden/);
  assert.match(css, /\.pc-tarot-overlay__stage\{position:relative;display:grid;grid-template-columns:minmax\(0,1fr\);grid-template-rows:auto minmax\(0,1fr\)/);
  assert.match(css, /\.pc-tarot-overlay__stage\{[^}]*height:100%;[^}]*min-height:0/);
  assert.match(css, /\.pc-tarot-overlay__cards\[data-layout="row"\]\{display:flex;flex-direction:row;align-items:stretch;justify-content:center;align-self:center;height:auto;max-height:100%\}/,
    "row cards share one height capped by the available stage height");
  assert.match(css, /\.pc-tarot-overlay__cards\[data-layout="row"\] \.pc-tarot-card\{flex:1 1 0;width:auto;min-width:0;max-width:430px;max-height:100%\}/);
  assert.match(css, /\.pc-tarot-overlay__cards\[data-layout="two-one"\]\{grid-template-columns:repeat\(2,minmax\(0,420px\)\);grid-template-rows:repeat\(2,minmax\(210px,1fr\)\);align-items:stretch;align-content:start/);
  assert.match(css, /\.pc-tarot-overlay__cards\[data-layout="two-one"\] \.pc-tarot-card:nth-child\(3\)\{grid-column:1 \/ -1/);
  assert.match(css, /\.pc-tarot-overlay__cards\[data-layout="stack"\]\{display:flex;flex-direction:column;align-items:center;justify-content:flex-start[^}]*overflow-y:auto/);
  assert.match(css, /\.pc-tarot-overlay__cards\[data-layout="stack"\] \.pc-tarot-card\{flex:0 0 auto;width:100%;max-width:460px;max-height:min\(72dvh,560px\)\}/);
  assert.match(css, /\.pc-tarot-overlay__header\{[^}]*justify-self:center;width:100%/);
  assert.match(css, /\.pc-tarot-overlay__cards\[data-layout="two-one"\] \.pc-tarot-card\{gap:4px;padding:10px 12px 9px;border-radius:18px\}/);
  assert.match(css, /\.pc-tarot-overlay__cards\[data-layout="two-one"\] \.pc-tarot-card \.pc-tarot-card__crest svg\{width:auto;height:20px;max-width:100%\}/);
  assert.match(css, /\.pc-tarot-overlay\[data-compact="true"\] \.pc-tarot-card__crest svg\{width:auto;height:22px;max-width:100%\}/);
  assert.match(css, /\.pc-tarot-card\{[^}]*max-height:100%;min-height:0/);
  assert.match(css, /\.pc-tarot-card>:not\(\.pc-tarot-card__settings\)\{flex:0 0 auto\}/);
  assert.match(css, /\.pc-tarot-card__settings\{[^}]*flex:1 1 auto;min-height:0;overflow-x:hidden;overflow-y:auto;overscroll-behavior:contain/);
  assert.match(css, /\.pc-tarot-card__footer\{[^}]*flex:0 0 auto/);
  assert.match(css, /\.pc-tarot-card__status\{[^}]*flex:0 0 auto;max-height:112px;overflow-y:auto/);
  assert.match(css, /\.pc-tarot-overlay\[data-compact="true"\] \.pc-tarot-overlay__stage\{gap:8px;padding:8px 10px\}/);
  assert.match(css, /@media\(prefers-reduced-motion:reduce\)/);

  const rootNode = byClass(env.doc.body, "pc-tarot-overlay")[0];
  assert.equal(rootNode.getAttribute("data-compact"), "true", "640px content height uses compact density");
  assert.equal(rootNode.getAttribute("data-difficulty"), "extreme");
  const cards = byClass(rootNode, "pc-tarot-card");
  assert.equal(cards.length, 3);
  for (const button of cards) {
    const settings = byClass(button, "pc-tarot-card__settings")[0];
    const footer = byClass(button, "pc-tarot-card__footer")[0];
    const status = byClass(button, "pc-tarot-card__status")[0];
    assert.ok(settings && footer && status);
    assert.equal(settings.children.includes(footer), false, "choice action stays outside the scroll area");
    assert.equal(settings.children.includes(status), false, "status stays outside the scroll area");
    assert.ok(button.children.indexOf(footer) > button.children.indexOf(settings));
    assert.ok(button.children.indexOf(footer) > button.children.indexOf(status));
  }
  controller.close();
  assert.equal(env.timers.count(), 0);
});

test("cards expose described settings, a choice footer, focus trap and focus restore", () => {
  const env = createEnvironment({ width: 1280, height: 720 });
  const offer = makeOffer(env.shared, "easy", 3, 51);
  const prior = env.doc.createElement("button");
  prior.type = "button";
  prior.textContent = "Open Control";
  env.doc.body.appendChild(prior);
  prior.focus();
  assert.equal(env.doc.activeElement, prior);

  const controller = env.overlay.mount({
    overlay: { difficulty: "easy", cards: offer.cards },
    onSelect: async () => ({ ok: true })
  });
  const rootNode = byClass(env.doc.body, "pc-tarot-overlay")[0];
  assert.equal(rootNode.getAttribute("role"), "dialog");
  assert.equal(rootNode.getAttribute("aria-modal"), "true");
  assert.equal(rootNode.getAttribute("aria-label"), "Tarot Cards — choose one of 3 cards");
  const grid = byClass(rootNode, "pc-tarot-overlay__cards")[0];
  const stage = byClass(rootNode, "pc-tarot-overlay__stage")[0];
  const cards = byClass(rootNode, "pc-tarot-card");
  assert.equal(cards.length, 3);
  assert.equal(env.doc.activeElement, cards[0], "first card is focused on mount");
  assert.equal(env.doc.listenerCount("keydown"), 1, "document-level keydown capture guards the modal");
  assert.equal(env.doc.listenerCount("focusin"), 1, "document-level focusin capture guards the modal");
  assert.equal(env.doc.listenerCount("mousedown"), 1, "document-level mousedown capture keeps card focus");

  for (let index = 0; index < cards.length; index += 1) {
    const button = cards[index];
    const card = offer.cards[index];
    const durationText = env.shared.formatDuration(card.durationMs);
    assert.equal(button.tagName, "BUTTON");
    assert.equal(button.type, "button");
    assert.equal(button.getAttribute("aria-label"),
      card.title + " — Easy, " + durationText + ". Choose this card.");
    const describedBy = button.getAttribute("aria-describedby");
    assert.ok(describedBy, "card references its full settings block");
    const settings = env.doc.getElementById(describedBy);
    assert.ok(settings, "described-by target exists");
    assert.equal(settings.className.split(/\s+/).includes("pc-tarot-card__settings"), true);
    for (const control of card.controls) {
      const info = env.shared.describeControl(control.controlId, control.payload);
      for (const line of info.lines) {
        assert.ok(settings.textContent.includes(line), "described settings include: " + line);
      }
    }
    const footer = byClass(button, "pc-tarot-card__footer")[0];
    assert.ok(footer);
    assert.ok(footer.textContent.includes("Choose this card"));
    assert.equal(byClass(footer, "pc-tarot-card__footer-label")[0].textContent, "Choose this card");
  }

  cards[2].focus();
  assert.equal(env.doc.activeElement, cards[2]);
  const forward = grid.dispatch("keydown", { key: "Tab", target: cards[2], shiftKey: false });
  assert.equal(forward.defaultPrevented, true, "Tab from last card is trapped");
  assert.equal(env.doc.activeElement, cards[0], "Tab wraps to first card");

  const backward = grid.dispatch("keydown", { key: "Tab", target: cards[0], shiftKey: true });
  assert.equal(backward.defaultPrevented, true, "Shift+Tab from first card is trapped");
  assert.equal(env.doc.activeElement, cards[2], "Shift+Tab wraps to last card");

  cards[1].focus();
  const middle = grid.dispatch("keydown", { key: "Tab", target: cards[1], shiftKey: false });
  assert.equal(middle.defaultPrevented, false, "normal middle-card tab order is left to the browser");

  env.doc.activeElement = env.doc.body;
  const outsideForward = env.doc.dispatch("keydown", { key: "Tab", target: env.doc.body, shiftKey: false });
  assert.equal(outsideForward.defaultPrevented, true, "Tab from outside the card grid is trapped");
  assert.equal(env.doc.activeElement, cards[0], "Tab from the page returns to the first card");
  env.doc.activeElement = env.doc.body;
  const outsideBackward = env.doc.dispatch("keydown", { key: "Tab", target: env.doc.body, shiftKey: true });
  assert.equal(outsideBackward.defaultPrevented, true, "Shift+Tab from outside the card grid is trapped");
  assert.equal(env.doc.activeElement, cards[2], "Shift+Tab from the page wraps to the last card");

  cards[1].focus();
  const backgroundDown = env.doc.dispatch("mousedown", { target: stage });
  assert.equal(backgroundDown.defaultPrevented, true, "background mousedown cannot drop card focus");
  assert.equal(env.doc.activeElement, cards[1], "card focus stays on the active card");

  env.doc.activeElement = prior;
  env.doc.dispatch("focusin", { target: prior });
  assert.equal(env.doc.activeElement, cards[0], "stray background focus is returned to the dialog");

  env.doc.activeElement = prior;
  const escapedDown = env.doc.dispatch("mousedown", { target: stage });
  assert.equal(escapedDown.defaultPrevented, true);
  assert.equal(env.doc.activeElement, cards[0], "background pointer input restores focus inside the dialog");

  controller.close();
  assert.equal(env.doc.activeElement, prior, "focus returns to the previously focused control");
  assert.equal(env.doc.listenerCount("keydown"), 0, "document keydown capture removed on close");
  assert.equal(env.doc.listenerCount("focusin"), 0, "document focusin capture removed on close");
  assert.equal(env.doc.listenerCount("mousedown"), 0, "document mousedown capture removed on close");
  assert.equal(env.doc.body.children.length, 1, "only the prior control remains");
  assert.equal(env.timers.count(), 0);
});

test("keyboard scrolling stays inside the settings pane and does not intercept selection keys", async () => {
  const env = createEnvironment({ width: 1280, height: 720 });
  const offer = makeOffer(env.shared, "hard", 3, 55);
  const choices = [];
  const controller = env.overlay.mount({
    overlay: { difficulty: "hard", cards: offer.cards },
    onSelect: async cardId => { choices.push(cardId); return { ok: true }; }
  });
  const rootNode = byClass(env.doc.body, "pc-tarot-overlay")[0];
  const grid = byClass(rootNode, "pc-tarot-overlay__cards")[0];
  const cards = byClass(rootNode, "pc-tarot-card");
  assert.equal(env.timers.count(), 0, "mounting schedules no timer");

  const first = cards[0];
  const settings = byClass(first, "pc-tarot-card__settings")[0];
  settings.scrollHeight = 420;
  settings.clientHeight = 120;
  settings.scrollTop = 0;

  let event = grid.dispatch("keydown", { key: "ArrowDown", target: first });
  assert.equal(event.defaultPrevented, true);
  assert.equal(settings.scrollTop, 44);
  event = grid.dispatch("keydown", { key: "PageDown", target: first });
  assert.equal(event.defaultPrevented, true);
  assert.ok(settings.scrollTop > 100, "PageDown scrolls a larger step");
  const afterPageDown = settings.scrollTop;
  event = grid.dispatch("keydown", { key: "End", target: first });
  assert.equal(event.defaultPrevented, true);
  assert.equal(settings.scrollTop, 300, "End reaches the bottom of the settings pane");
  event = grid.dispatch("keydown", { key: "Home", target: first });
  assert.equal(event.defaultPrevented, true);
  assert.equal(settings.scrollTop, 0, "Home returns to the top");
  event = grid.dispatch("keydown", { key: "PageUp", target: first });
  assert.equal(event.defaultPrevented, true);
  assert.ok(settings.scrollTop <= afterPageDown);
  event = grid.dispatch("keydown", { key: "ArrowUp", target: first });
  assert.equal(event.defaultPrevented, true);
  assert.equal(settings.scrollTop, 0, "ArrowUp clamps at the top edge");

  const secondSettings = byClass(cards[1], "pc-tarot-card__settings")[0];
  secondSettings.scrollHeight = 120;
  secondSettings.clientHeight = 120;
  event = grid.dispatch("keydown", { key: "ArrowDown", target: cards[1] });
  assert.equal(event.defaultPrevented, false, "non-overflowing settings do not consume keys");
  assert.equal(secondSettings.scrollTop, 0);

  event = grid.dispatch("keydown", { key: "Enter", target: first });
  assert.equal(event.defaultPrevented, false, "Enter is left to native button activation");
  event = grid.dispatch("keydown", { key: " ", target: first });
  assert.equal(event.defaultPrevented, false, "Space is left to native button activation");

  first.click();
  await flush();
  assert.deepEqual(choices, [offer.cards[0].id]);
  assert.equal(first.disabled, true);
  assert.equal(byClass(first, "pc-tarot-card__footer-label")[0].textContent, "Applied");
  assert.equal(byClass(first, "pc-tarot-card__status-text")[0].textContent, "Applied");
  assert.equal(first.getAttribute("aria-label"),
    offer.cards[0].title + " — Hard, " + env.shared.formatDuration(offer.cards[0].durationMs) + ". Applied.",
    "selected card accessible name reflects its applied state");
  assert.equal(cards[1].getAttribute("aria-label"),
    offer.cards[1].title + " — Hard, " + env.shared.formatDuration(offer.cards[1].durationMs) + ". Unavailable.",
    "dismissed card accessible name reflects its unavailable state");
  assert.equal(cards[2].getAttribute("aria-label").endsWith(". Unavailable."), true);
  assert.equal(env.timers.count(), 1, "one bounded auto-close timer is scheduled after selection");

  env.timers.advance(env.shared.TRANSITION_CLOSE_MS);
  assert.equal(controller.isOpen(), false);
  assert.equal(env.doc.body.children.length, 0);
  assert.equal(env.doc.head.children.length, 0);
  assert.equal(env.timers.count(), 0);
});

test("overlay layout stays constrained at short heights with difficulty presentation intact", () => {
  const env = createEnvironment({ width: 760, height: 520 });
  const offer = makeOffer(env.shared, "extreme", 3, 59);
  const controller = env.overlay.mount({
    overlay: { difficulty: "extreme", cards: offer.cards },
    onSelect: async () => ({ ok: true })
  });
  const rootNode = byClass(env.doc.body, "pc-tarot-overlay")[0];
  const grid = byClass(rootNode, "pc-tarot-overlay__cards")[0];
  assert.equal(grid.getAttribute("data-layout"), "row");
  assert.equal(rootNode.getAttribute("data-compact"), "true");
  assert.equal(rootNode.getAttribute("data-difficulty"), "extreme");
  const cards = byClass(rootNode, "pc-tarot-card");
  assert.equal(cards.length, 3);
  for (const card of cards) {
    assert.equal(card.getAttribute("data-difficulty"), "extreme");
    const paths = all(card, node => node.tagName === "PATH").map(node => node.getAttribute("d") || "");
    assert.ok(paths.some(d => d.includes("M 26 54 C 6 42")), "extreme horn ornament remains present");
    assert.equal(byClass(card, "pc-tarot-card__footer").length, 1);
    assert.ok(card.textContent.includes("Choose this card"));
  }
  const css = env.styleText();
  assert.match(css, /\.pc-tarot-card\[data-difficulty="extreme"\] \.pc-tarot-card__crest\{[^}]*drop-shadow\(0 0 11px rgba\(255,79,150,\.85\)\)/);
  assert.match(css, /\[data-difficulty="extreme"\] \.pc-tarot-vignette\{[^}]*rgba\(2,0,5,\.95\)/);
  assert.match(css, /\.pc-tarot-overlay\[data-compact="true"\] \.pc-tarot-card__footer\{min-height:28px/);
  assert.match(css, /\.pc-tarot-overlay\{position:fixed;inset:0;z-index:\d+;[^}]*background:radial-gradient\(ellipse at 50% 46%,rgba\(8,3,16,\.38\) 0%/,
    "base scrim keeps the header readable over the game screen");
  assert.equal(env.timers.count(), 0);
  controller.close();
  assert.equal(env.doc.body.children.length, 0);
  assert.equal(env.doc.head.children.length, 0);
});
