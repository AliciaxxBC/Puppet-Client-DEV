"use strict";

// Real Puppeteer-Core lifecycle coverage for pinned mini-windows. This loads the
// real Core, Layers, Storage-independent fake account store, Mini runtime, UI and
// Control Panel into one VM so attach/detach, suppression, reconnect, openFeature,
// token scope and the Watermark "Open Full Controls" section path are proven.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const root = path.resolve(__dirname, "..");
const read = relative => fs.readFileSync(path.join(root, relative), "utf8");
const silentConsole = { info() {}, warn() {}, error() {}, log() {} };

function createDom() {
  function matchesSelector(node, selector) {
    if (selector === "button[data-feature]") {
      return node.tagName === "BUTTON" && node.dataset && node.dataset.feature !== undefined;
    }
    if (selector.startsWith("#")) return node.id === selector.slice(1);
    if (selector.startsWith(".")) return String(node.className || "").split(/\s+/).includes(selector.slice(1));
    if (selector.startsWith("[aria-label='") && selector.endsWith("']")) {
      return node.attributes["aria-label"] === selector.slice("[aria-label='".length, -2);
    }
    return node.tagName === selector.toUpperCase();
  }
  function walk(node, output = []) {
    output.push(node);
    for (const child of node.children || []) walk(child, output);
    return output;
  }
  class FakeElement {
    constructor(tag) {
      this.tagName = String(tag).toUpperCase();
      this.children = [];
      this.parent = null;
      this.parentNode = null;
      this.attributes = {};
      this.listeners = {};
      this.className = "";
      this.id = "";
      this.hidden = false;
      this.disabled = false;
      this.textContent = "";
      this.title = "";
      this.type = "";
      this.value = "";
      this.checked = false;
      this.placeholder = "";
      this.src = "";
      this.selectedIndex = -1;
      this.dataset = {};
      this.style = {};
      this.tabIndex = 0;
      this.offsetWidth = 0;
      this.offsetHeight = 0;
      const self = this;
      this.classList = {
        add(...names) {
          const set = new Set(String(self.className || "").split(/\s+/).filter(Boolean));
          for (const name of names) set.add(name);
          self.className = [...set].join(" ");
        },
        remove(...names) {
          const set = new Set(String(self.className || "").split(/\s+/).filter(Boolean));
          for (const name of names) set.delete(name);
          self.className = [...set].join(" ");
        },
        toggle(name, value) {
          const set = new Set(String(self.className || "").split(/\s+/).filter(Boolean));
          if (value === undefined ? !set.has(name) : value) set.add(name);
          else set.delete(name);
          self.className = [...set].join(" ");
        },
        contains(name) {
          return String(self.className || "").split(/\s+/).includes(name);
        }
      };
    }
    setAttribute(name, value) { this.attributes[name] = String(value); }
    getAttribute(name) { return this.attributes[name] === undefined ? null : this.attributes[name]; }
    removeAttribute(name) { delete this.attributes[name]; }
    addEventListener(type, handler) { (this.listeners[type] ||= []).push(handler); }
    removeEventListener(type, handler) {
      const list = this.listeners[type];
      if (list) this.listeners[type] = list.filter(item => item !== handler);
    }
    dispatch(type, event = {}) {
      for (const handler of [...(this.listeners[type] || [])]) {
        handler({ target: this, preventDefault() {}, ...event });
      }
    }
    click() { if (!this.disabled) this.dispatch("click"); }
    append(...nodes) { for (const node of nodes) this.appendChild(node); }
    appendChild(node) {
      if (node.parent) node.remove();
      node.parent = this;
      node.parentNode = this;
      this.children.push(node);
      return node;
    }
    replaceChildren(...nodes) {
      for (const child of [...this.children]) { child.parent = null; child.parentNode = null; }
      this.children = [];
      for (const node of nodes) this.appendChild(node);
    }
    remove() {
      if (!this.parent) return;
      this.parent.children = this.parent.children.filter(item => item !== this);
      this.parent = null;
      this.parentNode = null;
    }
    querySelectorAll(selector) {
      return walk(this).filter(node => node !== this && matchesSelector(node, selector));
    }
    querySelector(selector) {
      return walk(this).find(node => node !== this && matchesSelector(node, selector)) || null;
    }
    closest() { return null; }
    contains(node) { return walk(this).includes(node); }
    focus() {}
    setPointerCapture() {}
    releasePointerCapture() {}
    getBoundingClientRect() { return { left: 0, top: 0, width: 232, height: 120 }; }
    get firstChild() { return this.children[0] || null; }
    get lastChild() { return this.children[this.children.length - 1] || null; }
  }
  const head = new FakeElement("head");
  const body = new FakeElement("body");
  const document = {
    head, body, documentElement: head, activeElement: null,
    createElement(tag) { return new FakeElement(tag); },
    getElementById(id) {
      return walk(body).concat(walk(head)).find(node => node.id === id) || null;
    }
  };
  return { document, head, body, FakeElement };
}

function createHarness(initialPins) {
  const { document, body } = createDom();
  const window = {
    console: silentConsole,
    document,
    localStorage: { getItem: () => null, setItem() {} },
    Player: { MemberNumber: "1" },
    innerWidth: 1200,
    innerHeight: 800,
    setTimeout,
    clearTimeout,
    Date,
    Math
  };
  window.window = window;
  window.PuppetClientBrandingAsset = Object.freeze({
    asset: "puppetlogo.png", path: "dist/puppetlogo.png", mime: "image/png",
    url: "blob:https://puppet.test/logo"
  });
  const savedPins = JSON.parse(JSON.stringify(initialPins || {}));
  let hiddenWrites = 0;
  let stored = JSON.parse(JSON.stringify(savedPins));
  const store = {
    memberNumber: "1",
    getMiniWindows() { return JSON.parse(JSON.stringify(stored)); },
    setMiniWindows(value) { hiddenWrites += 1; stored = JSON.parse(JSON.stringify(value)); return Promise.resolve(true); },
    getPanelPositions() { return null; },
    setPanelPositions() { return true; },
    getLastControlledPeer() { return null; },
    setLastControlledPeer() { return true; },
    getControlSettings() { return {}; },
    setControlSettings() { return true; },
    getRequestedControl() { return null; },
    getControlLibrary() { return null; },
    setControlLibrary() { return true; }
  };
  window.PuppetClientAccountStore = store;
  const context = vm.createContext({
    window, document, console: silentConsole, setTimeout, clearTimeout, Date, Math,
    innerWidth: 1200, innerHeight: 800
  });
  for (const file of [
    "Core/Layers.js",
    "Core/Logo.js",
    "Core/Branding.js",
    "Features/Mini-Controls-Shared.js",
    "Features/Mini-Controls-Drag.js",
    "Features/Mini-Controls-UI.js",
    "Features/Mini-Controls.js",
    "Core/Puppeteer-Core.js",
    "UI/Control-Panel.js"
  ]) {
    vm.runInContext(read(file), context, { filename: file });
  }
  const core = window.PuppetClientPuppeteer;
  assert.ok(core, "real Puppeteer-Core instance exists");
  const manager = window.PuppetClientMiniControls;
  const panel = window.PuppetClientControlPanel;

  manager.registerMini("sedate", {
    title: "Sedate",
    mini: {
      controls: [{ type: "toggle", key: "blockCommunication", label: "Block chat" }],
      apply(api, nextState) { api.set("state", nextState); api.send("sedate.set", nextState); return nextState; }
    }
  });
  const layer = () => document.getElementById("pc-mini-layer");
  return {
    window, document, body, context, core, manager, panel, store,
    layer,
    stored: () => JSON.parse(JSON.stringify(stored)),
    writes: () => hiddenWrites,
    windowEl: () => {
      const rootNode = layer();
      return rootNode ? rootNode.children.find(node => node.dataset.control === "sedate") || null : null;
    }
  };
}

test("real Puppeteer-Core attaches restored mini pins, suppresses them and cleans up on stop", () => {
  const env = createHarness({ sedate: { left: -420, top: -35 } });
  assert.equal(env.manager.isPinned("sedate"), false);
  env.core.setIdentity("2");

  assert.equal(env.manager.isPinned("sedate"), true, "setIdentity restores saved pins from the account store");
  const rootNode = env.windowEl();
  assert.ok(rootNode, "the restored Sedate mini-window is mounted in the layer");
  assert.equal(rootNode.style.left, "-420px", "off-screen saved left position is kept");
  assert.equal(rootNode.style.top, "-35px", "off-screen saved top position is kept");
  assert.equal(env.writes(), 0, "attaching does not rewrite unchanged saved positions");
  assert.ok(env.layer().style.zIndex, "mini layer receives the layered z-index");
  assert.ok(Number(env.layer().style.zIndex) >= env.window.PuppetClientLayers.MINI_WINDOWS);

  // Token scope is available on the mini layer.
  const coreStyle = env.document.getElementById("pc-core-style");
  assert.ok(coreStyle && coreStyle.textContent.includes(",#pc-mini-layer){"),
    "#pc-mini-layer inherits the shared design tokens");

  // Sealed, locally blocked and Dom-blocked states hide the layer without unpinning.
  env.core.setSealed(true);
  assert.equal(env.layer().hidden, true, "sealed hides pinned minis");
  assert.equal(env.manager.isPinned("sedate"), true, "sealed does not unpin");
  assert.equal(env.core.openFeature("control"), false, "sealed rejects openFeature");
  env.core.setSealed(false);
  assert.equal(env.layer().hidden, false, "unsealing restores the pinned mini layer");

  env.core.setBlocked(true);
  assert.equal(env.layer().hidden, true, "local block hides pinned minis");
  env.core.setBlocked(false);
  assert.equal(env.layer().hidden, false, "clearing the local block restores pinned minis");

  env.core.setDomBlocked(true);
  assert.equal(env.layer().hidden, true, "Dom block hides pinned minis");
  env.core.setDomBlocked(false);
  assert.equal(env.layer().hidden, false, "clearing the Dom block restores pinned minis");

  env.core.stop();
  assert.equal(env.manager.isPinned("sedate"), false);
  assert.equal(env.layer(), null, "stop removes the mini layer and style");
});

test("real transport attach/detach restores pins on same-identity reconnect and openFeature works", () => {
  const env = createHarness({ sedate: { left: -640, top: 900 } });
  env.core.setIdentity("2");
  env.core.setAuthorization(id => String(id) === "7");
  env.core.syncBondedParticipants([{ memberNumber: 7, name: "Pup" }]);
  assert.equal(env.manager.isPinned("sedate"), true);
  assert.equal(env.windowEl().style.left, "-640px");

  let mounted = 0;
  const sections = [];
  env.panel.registerControl({
    id: "demo",
    title: "Demo",
    description: "Demo control",
    keywords: ["demo"],
    mini: { controls: [{ type: "toggle", key: "x", label: "X" }] },
    mount(context) {
      sections.push(context.getInitialSection?.() || null);
      return () => {};
    }
  });
  assert.equal(Object.prototype.hasOwnProperty.call(env.panel.getControls()[0], "mini"), false,
    "getControls does not leak internal mini definitions");
  assert.ok(env.panel.getMiniDefinition("demo"), "getMiniDefinition still exposes the mini definition");

  // Real feature open path: openFeature activates and mounts the Control workspace.
  assert.equal(env.core.openFeature("control"), true, "openFeature opens the registered Control feature");
  assert.equal(env.core.getActiveFeature(), "control");
  assert.equal(env.panel.open("demo", "watermark"), undefined);
  assert.equal(sections[0], "watermark", "Control Panel forwards the requested initial section to a workspace");

  // Register a target control for the Watermark window's Open Full Controls path.
  let watermarkSection = null;
  env.panel.registerControl({
    id: "text-overlay",
    title: "Text Overlay",
    description: "Text overlay workspace",
    keywords: ["text"],
    mount(context) { watermarkSection = context.getInitialSection?.() || null; return () => {}; }
  });
  env.manager.registerMini("text-overlay-watermark", {
    title: "Watermark",
    bundleId: "text-overlay",
    mini: { controls: [{ type: "toggle", key: "enabled", label: "Watermark" }] }
  });
  assert.equal(env.manager.pin("text-overlay-watermark"), true);
  assert.equal(env.manager.openFullControls("text-overlay-watermark"), true,
    "Open Full Controls opens the Control feature and Text Overlay workspace");
  assert.equal(watermarkSection, "watermark", "Watermark mini opens the full workspace on the Watermark section");
  assert.equal(env.manager.unpin("text-overlay-watermark"), true);
  assert.equal(env.manager.isPinned("text-overlay-watermark"), false);

  // Same-identity reconnect path: setIdentity returns false yet transport attach restores pins.
  const transport = { subscribe() { return () => {}; }, send() { return true; } };
  env.core.selectParticipant("7");
  env.core.attachTransport(transport);
  assert.equal(env.manager.isPinned("sedate"), true, "attaching a transport is idempotent for restored pins");
  assert.equal(env.core.getSelectedParticipant()?.id, "7");

  env.core.setAuthorization(() => false);
  env.core.syncBondedParticipants([]);
  env.core.attachTransport(null);
  assert.equal(env.layer(), null, "detaching the transport removes all mini-windows");
  assert.equal(env.manager.isPinned("sedate"), false, "live pins clear on detach");
  assert.deepEqual(env.stored(), { sedate: { left: -640, top: 900 } },
    "saved positions stay in storage for the next attach");

  assert.equal(env.core.setIdentity("2"), false, "same identity does not re-run setIdentity hooks");
  env.core.attachTransport(transport);
  assert.equal(env.manager.isPinned("sedate"), true,
    "attaching the transport restores saved pins even when setIdentity is a no-op");
  assert.ok(env.windowEl(), "restored window exists after reconnect");
  assert.equal(env.windowEl().style.left, "-640px", "reconnect keeps the exact saved off-screen position");
  assert.equal(env.core.getSelectedParticipant(), null, "a fresh attach does not invent a selection");

  env.core.stop();
  assert.equal(env.layer(), null);
});
