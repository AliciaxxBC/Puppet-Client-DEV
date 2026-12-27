"use strict";

// UI tests for the compact category-accurate Position Controller workspace
// using a fake DOM and fake control-panel context: BodyUpper/BodyLower columns,
// combined BodyFull All Fours, confirmed-only state, corrected icon mappings,
// pending/error/disconnected feedback, Position Lock and cleanup.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const root = path.resolve(__dirname, "..");
const read = file => fs.readFileSync(path.join(root, file), "utf8");
const sharedSource = read("Features/Position-Controller-Shared.js");
const iconsSource = read("Features/Position-Icons.js");
const controlSource = read("Features/Controls/Position-Controller.js");

function plain(value) {
  return value === undefined ? undefined : JSON.parse(JSON.stringify(value));
}

function collect(node, output = []) {
  if (!node) return output;
  output.push(node);
  for (const child of node.children || []) collect(child, output);
  return output;
}

function textOf(node) {
  return collect(node).map(item => String(item.textContent || "")).join(" ");
}

function hasClass(node, name) {
  return String(node.className || "").split(/\s+/).includes(name);
}

function decodeSvg(src) {
  const value = String(src || "");
  const match = /^data:image\/svg\+xml(?:;charset=utf-8)?,(.*)$/s.exec(value);
  if (!match) return "";
  try { return decodeURIComponent(match[1]); } catch { return match[1]; }
}

class FakeElement {
  constructor(tag) {
    this.tagName = String(tag).toUpperCase();
    this.children = [];
    this.parent = null;
    this.attributes = {};
    this.dataset = {};
    this.listeners = {};
    this.className = "";
    this.id = "";
    this.hidden = false;
    this.disabled = false;
    this.checked = false;
    this.textContent = "";
    this.title = "";
    this.type = "";
    this.value = "";
    this.src = "";
    this.style = {};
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
      contains(name) { return hasClass(self, name); }
    };
  }
  setAttribute(name, value) {
    this.attributes[String(name)] = String(value);
    if (name === "id") this.id = String(value);
    if (String(name).startsWith("data-")) {
      const camel = String(name).slice(5).replace(/-([a-z])/g, (_, letter) => letter.toUpperCase());
      this.dataset[camel] = String(value);
    }
  }
  getAttribute(name) {
    return Object.prototype.hasOwnProperty.call(this.attributes, name)
      ? this.attributes[name] : null;
  }
  addEventListener(type, handler) { (this.listeners[type] ||= []).push(handler); }
  removeEventListener(type, handler) {
    const list = this.listeners[type];
    if (list) this.listeners[type] = list.filter(item => item !== handler);
  }
  dispatch(type, event = {}) {
    for (const handler of [...(this.listeners[type] || [])]) {
      handler({ target: this, preventDefault() {}, stopPropagation() {}, ...event });
    }
  }
  click() {
    if (this.disabled) return;
    this.dispatch("click");
  }
  append(...nodes) { for (const node of nodes) this.appendChild(node); }
  appendChild(node) {
    if (!node) return node;
    if (node.parent) node.remove();
    node.parent = this;
    this.children.push(node);
    return node;
  }
  replaceChildren(...nodes) {
    for (const child of [...this.children]) child.parent = null;
    this.children = [];
    for (const node of nodes) this.appendChild(node);
  }
  remove() {
    if (!this.parent) return;
    this.parent.children = this.parent.children.filter(item => item !== this);
    this.parent = null;
  }
  focus() {}
  get firstChild() { return this.children[0] || null; }
  get lastChild() { return this.children[this.children.length - 1] || null; }
}

function createDocument() {
  const head = new FakeElement("head");
  const body = new FakeElement("body");
  const document = {
    head, body, documentElement: body,
    createElement(tag) { return new FakeElement(tag); },
    getElementById(id) {
      return [...collect(head), ...collect(body)].find(node => node.id === id) || null;
    }
  };
  return { document, head, body };
}

function createHarness(options = {}) {
  const dom = createDocument();
  const workspace = new FakeElement("section");
  const sent = [];
  let requestSeq = 0;
  let responseHandler = null;
  let selectionHandler = null;
  let statusHandler = null;
  let control = null;
  let selected = options.selected === undefined
    ? { id: "2", label: "Alice", bonded: true, connection: "connected", status: "connected", metadata: {} }
    : options.selected;
  let controlRecord = options.controlRecord || null;
  const window = {
    console,
    document: dom.document,
    PuppetBondSession: options.session,
    addEventListener() {},
    removeEventListener() {},
    PuppetClientControlPanel: {
      registerControl(definition) { control = definition; return () => {}; }
    }
  };
  window.window = window;
  const context = {
    getSelectedParticipant: () => selected,
    getParticipants: () => (selected ? [selected] : []),
    sendCommand(command, payload, participantId) {
      requestSeq += 1;
      const requestId = "req-" + requestSeq;
      sent.push({ command, payload: plain(payload), participantId: String(participantId), requestId });
      return requestId;
    },
    onResponse(handler) { responseHandler = handler; return () => { if (responseHandler === handler) responseHandler = null; }; },
    onSelectionChange(handler) { selectionHandler = handler; return () => { if (selectionHandler === handler) selectionHandler = null; }; },
    onParticipantStatus(handler) { statusHandler = handler; return () => { if (statusHandler === handler) statusHandler = null; }; },
    getControlState() { return controlRecord; },
    getControlStatus() { return controlRecord ? { status: controlRecord.status, revision: controlRecord.revision } : null; },
    getSetting() { return null; },
    setSetting() {},
    setStatus() {}
  };
  const sandbox = vm.createContext({
    window, document: dom.document, console, Date, Math, JSON, Object, Array, Number,
    String, Boolean, RegExp, Map, Set, Promise, encodeURIComponent,
    setTimeout, clearTimeout
  });
  vm.runInContext(sharedSource, sandbox, { filename: "Features/Position-Controller-Shared.js" });
  vm.runInContext(iconsSource, sandbox, { filename: "Features/Position-Icons.js" });
  const sourceIcons = window.PuppetClientPositionIcons;
  assert.ok(sourceIcons, "Position icon module must initialise");
  const iconCalls = { upper: {}, lower: {}, full: {} };
  const bump = (bucket, pose) => { iconCalls[bucket][pose] = (iconCalls[bucket][pose] || 0) + 1; };
  window.PuppetClientPositionIcons = Object.freeze({
    forUpper(pose) { bump("upper", pose); return sourceIcons.forUpper(pose); },
    forLower(pose) { bump("lower", pose); return sourceIcons.forLower(pose); },
    forFull(pose) { bump("full", pose); return sourceIcons.forFull(pose); },
    warm() { return sourceIcons.warm(); }
  });
  vm.runInContext(controlSource, sandbox, { filename: "Features/Controls/Position-Controller.js" });
  assert.ok(control, "Position Controller control must register");
  const cleanup = control.mount(context, workspace);
  const all = () => collect(workspace);
  const byAria = label => all().find(node => node.getAttribute && node.getAttribute("aria-label") === label);
  const byClass = className => all().filter(node => hasClass(node, className));
  const shared = window.PuppetClientPositionShared;

  function availability(overrides = {}) {
    const entry = () => ({ available: true, code: null, message: null });
    const upper = Object.fromEntries(shared.UPPER_POSES.map(item => [item.pose, entry()]));
    const lower = Object.fromEntries(shared.LOWER_POSES.map(item => [item.pose, entry()]));
    const full = { AllFours: { ...entry(), ...(overrides.full && overrides.full.AllFours ? overrides.full.AllFours : {}) } };
    const categories = {
      BodyUpper: { ...entry(), ...((overrides.categories && overrides.categories.BodyUpper) || {}) },
      BodyLower: { ...entry(), ...((overrides.categories && overrides.categories.BodyLower) || {}) },
      BodyFull: { ...entry(), ...((overrides.categories && overrides.categories.BodyFull) || {}) }
    };
    return {
      upper: { ...upper, ...(overrides.upper || {}) },
      lower: { ...lower, ...(overrides.lower || {}) },
      full,
      categories
    };
  }

  const snapshot = (overrides = {}) => {
    const hasFull = Object.prototype.hasOwnProperty.call(overrides, "fullPose");
    const fullPose = hasFull ? overrides.fullPose : null;
    const base = {
      controlId: "position-controller",
      revision: 1,
      upperPose: fullPose ? null : "BaseUpper",
      lowerPose: fullPose ? null : "BaseLower",
      fullPose,
      lastUpperPose: "BaseUpper",
      lastLowerPose: "BaseLower",
      lockEnabled: false,
      locked: false,
      lockState: "disabled",
      available: true,
      reason: null,
      pose: fullPose
        ? { active: ["AllFours"], mapping: { BodyFull: "AllFours" } }
        : { active: ["BaseUpper", "BaseLower"], mapping: { BodyUpper: "BaseUpper", BodyLower: "BaseLower" } },
      availability: availability(),
      capabilities: {
        poseApi: true, availabilityApi: true, categoryApi: true, catalogueApi: true,
        syncApi: true, lockEnforcement: true, ready: true
      },
      lastResult: null,
      ...overrides
    };
    if (base.fullPose) {
      base.upperPose = null;
      base.lowerPose = null;
      if (!Object.prototype.hasOwnProperty.call(overrides, "pose")) {
        base.pose = { active: ["AllFours"], mapping: { BodyFull: "AllFours" } };
      }
    }
    base.locked = base.lockEnabled === true;
    return base;
  };

  const isSelected = node => {
    if (!node) return false;
    const cls = String(node.className || "");
    return node.getAttribute("aria-pressed") === "true" ||
      (/selected/i.test(cls) && !/unselected/i.test(cls));
  };
  const isPending = node => !!node && /pending/i.test(String(node.className || ""));

  const upperTile = pose => {
    const item = shared.UPPER_POSES.find(entry => entry.pose === pose);
    return all().find(node => node.getAttribute && node.getAttribute("data-upper-pose") === pose) ||
      all().find(node => node.tagName === "BUTTON" && item &&
        [item.label, item.tooltip, item.pose].filter(Boolean).some(text =>
          String(node.getAttribute("aria-label") || node.title || "").includes(text)));
  };
  const lowerTile = pose => {
    const item = shared.LOWER_POSES.find(entry => entry.pose === pose);
    return all().find(node => node.getAttribute && node.getAttribute("data-lower-pose") === pose) ||
      all().find(node => node.tagName === "BUTTON" && item &&
        [item.label, item.tooltip, item.pose].filter(Boolean).some(text =>
          String(node.getAttribute("aria-label") || node.title || "").includes(text)));
  };
  const allFoursTile = () => all().find(node =>
    (node.getAttribute && node.getAttribute("data-full-pose") === "AllFours") ||
    (node.getAttribute && node.getAttribute("data-full-pose") !== null) ||
    (node.tagName === "BUTTON" && /all fours/i.test(node.getAttribute("aria-label") || "") &&
      !(node.getAttribute("data-upper-pose") || node.getAttribute("data-lower-pose")))
  ) || all().find(node => node.tagName === "BUTTON" && /all fours/i.test(textOf(node)) &&
    !/upper|lower|arm|leg/i.test(textOf(node)));
  const lockToggle = () => all().find(node => node.tagName === "INPUT" &&
    (/position lock/i.test(node.getAttribute("aria-label") || "") ||
      /position lock/i.test(node.title || ""))) ||
    all().find(node => node.tagName === "INPUT" && node.parent && /position lock/i.test(textOf(node.parent)));

  return {
    window, dom, workspace, context, sent, all, byAria, byClass, shared, snapshot, availability,
    icons: sourceIcons, iconCalls,
    upperTile, lowerTile, allFoursTile, lockToggle, isSelected, isPending, cleanup,
    setSelected(peer) { selected = peer; },
    emitSelection(peer) { if (peer !== undefined) selected = peer; if (selectionHandler) selectionHandler(selected); },
    emitStatus(peer) {
      if (peer !== undefined) selected = peer;
      if (statusHandler) statusHandler(peer === undefined ? selected : peer);
    },
    respond(message) {
      const last = sent[sent.length - 1];
      const payload = {
        from: last ? last.participantId : "2",
        requestId: last ? last.requestId : "req-0",
        command: last ? last.command : "",
        status: "ok", result: null, error: null, ...message
      };
      if (responseHandler) responseHandler(payload);
    },
    respondTo(requestId, message) {
      const entry = sent.find(item => item.requestId === requestId);
      const payload = {
        from: entry ? entry.participantId : "2",
        requestId,
        command: entry ? entry.command : "",
        status: "ok", result: null, error: null, ...message
      };
      if (responseHandler) responseHandler(payload);
    },
    lastSent() { return sent[sent.length - 1]; }
  };
}

test("workspace renders ordered body columns, five distinct arm options and module-cached pose icons", () => {
  const h = createHarness();
  assert.equal(h.sent.length, 1, "mount requests authoritative state only");
  assert.equal(h.sent[0].command, "positionController.get");
  assert.deepEqual(plain(h.shared.UPPER_POSES.map(item => item.pose)),
    ["BaseUpper", "Yoked", "OverTheHead", "BackBoxTie", "BackCuffs"]);
  assert.deepEqual(plain(h.shared.LOWER_POSES.map(item => item.pose)),
    ["BaseLower", "LegsClosed", "Kneel", "KneelingSpread"]);
  assert.equal(h.shared.UPPER_POSES.every(item => item.category === "BodyUpper"), true);
  assert.equal(h.shared.LOWER_POSES.every(item => item.category === "BodyLower"), true);
  assert.equal(h.shared.ALL_FOURS.category, "BodyFull");
  assert.equal(h.shared.ALL_FOURS.pose, "AllFours");

  for (const item of h.shared.UPPER_POSES) {
    const tile = h.upperTile(item.pose);
    assert.ok(tile, "missing upper-body tile " + item.pose);
    assert.equal(tile.tagName, "BUTTON");
    assert.equal(tile.type, "button");
    assert.equal(tile.getAttribute("aria-pressed"), "false");
    assert.equal(tile.getAttribute("data-lower-pose"), null);
    const label = tile.getAttribute("aria-label") || "";
    assert.match(label, new RegExp(item.pose, "i"), "accessible label names the actual BodyUpper pose");
    assert.ok(label.includes(item.label), "accessible label uses the shared pose caption for " + item.pose);
    assert.ok(String(tile.title || "").startsWith(item.tooltip || item.label), "tooltip uses shared metadata for " + item.pose);
    const visibleLabel = collect(tile).find(node => hasClass(node, "pos-tile-label"));
    assert.ok(visibleLabel, "visible label exists for " + item.pose);
    assert.equal(visibleLabel.textContent, item.shortLabel || item.label,
      "visible label uses the shared short caption for " + item.pose);
    const icon = collect(tile).find(node => node.tagName === "IMG");
    assert.ok(icon, "upper tile has an icon node for " + item.pose);
    assert.equal(icon.hidden, false, "icon is visible for " + item.pose);
    assert.equal(icon.src, h.icons.forUpper(item.pose), "icon comes from the shared icon module for " + item.pose);
    assert.ok(decodeSvg(icon.src).includes("<svg"), "icon decodes as SVG for " + item.pose);
  }
  for (const item of h.shared.LOWER_POSES) {
    const tile = h.lowerTile(item.pose);
    assert.ok(tile, "missing lower-body tile " + item.pose);
    assert.equal(tile.tagName, "BUTTON");
    assert.equal(tile.getAttribute("aria-pressed"), "false");
    assert.equal(tile.getAttribute("data-upper-pose"), null);
    const icon = collect(tile).find(node => node.tagName === "IMG");
    assert.ok(icon, "lower tile has an icon node for " + item.pose);
    assert.equal(icon.src, h.icons.forLower(item.pose), "lower icon comes from the shared icon module for " + item.pose);
    assert.ok(decodeSvg(icon.src).includes("<svg"), "lower icon decodes as SVG for " + item.pose);
    const visibleLabel = collect(tile).find(node => hasClass(node, "pos-tile-label"));
    assert.equal(visibleLabel.textContent, item.shortLabel || item.label,
      "visible lower label uses the shared short caption for " + item.pose);
  }

  const upperTiles = h.all().filter(node => node.getAttribute && node.getAttribute("data-upper-pose") !== null);
  const lowerTiles = h.all().filter(node => node.getAttribute && node.getAttribute("data-lower-pose") !== null);
  assert.equal(upperTiles.length, 5, "exactly five consolidated BodyUpper options render");
  assert.equal(lowerTiles.length, 4, "exactly four menu BodyLower options render");
  assert.deepEqual(upperTiles.map(node => node.getAttribute("data-upper-pose")),
    plain(h.shared.UPPER_POSES.map(item => item.pose)));
  assert.deepEqual(lowerTiles.map(node => node.getAttribute("data-lower-pose")),
    plain(h.shared.LOWER_POSES.map(item => item.pose)));
  assert.equal(upperTiles.some(node => node.getAttribute("data-upper-pose") === "BackElbowTouch"), false,
    "redundant BackElbowTouch tile is removed");

  const allFours = h.allFoursTile();
  assert.ok(allFours, "one All Fours button renders");
  assert.equal(allFours.tagName, "BUTTON");
  assert.equal(allFours.getAttribute("data-full-pose"), "AllFours");
  assert.equal(allFours.getAttribute("data-upper-pose"), null, "All Fours is not an upper-body tile");
  assert.equal(allFours.getAttribute("data-lower-pose"), null, "All Fours is not a lower-body tile");
  assert.equal(allFours.getAttribute("aria-pressed"), "false");
  const allIcon = collect(allFours).find(node => node.tagName === "IMG");
  assert.ok(allIcon, "All Fours has an icon node");
  assert.equal(allIcon.src, h.icons.forFull("AllFours"), "All Fours icon comes from the shared icon module");

  const text = textOf(h.workspace);
  assert.match(text, /Upper Body/i, "column title reflects BodyUpper");
  assert.match(text, /Lower Body/i, "column title reflects BodyLower");
  assert.match(text, /Full Body/i, "All Fours column reflects BodyFull");
  assert.doesNotMatch(text, /Arms\s*\/\s*Hands/i, "misleading arm-only title is gone");
  assert.doesNotMatch(text, /Arms Spread/i, "Yoked is no longer mislabelled Arms Spread");
  assert.doesNotMatch(text, /Elbows Together/i, "removed arm option caption is not rendered");
  assert.equal(h.all().some(node => node.getAttribute && node.getAttribute("data-position") !== null), false,
    "old 25-combination full-body grid is gone");

  // Every tile has a distinct icon drawn by the shared icon module.
  const iconSources = [];
  for (const pose of [...plain(h.shared.UPPER_POSES.map(item => item.pose)), ...plain(h.shared.LOWER_POSES.map(item => item.pose))]) {
    const tile = h.upperTile(pose) || h.lowerTile(pose);
    const icon = collect(tile).find(node => node.tagName === "IMG");
    assert.ok(icon, "tile icon exists for " + pose);
    iconSources.push(icon.src);
  }
  iconSources.push(allIcon.src);
  assert.equal(new Set(iconSources).size, iconSources.length, "every option maps to a distinct icon");

  // The control resolves each illustration once at mount and reuses the
  // shared module cache; it does not build SVGs or data URIs itself.
  for (const item of h.shared.UPPER_POSES) assert.equal(h.iconCalls.upper[item.pose], 1, "upper icon resolved once: " + item.pose);
  for (const item of h.shared.LOWER_POSES) assert.equal(h.iconCalls.lower[item.pose], 1, "lower icon resolved once: " + item.pose);
  assert.equal(h.iconCalls.full.AllFours, 1, "All Fours icon resolved once");
  assert.equal(h.iconCalls.upper.BackElbowTouch, undefined, "removed pose icon is never requested");
  const source = controlSource;
  assert.doesNotMatch(source, /function\s+(?:svgUri|svgForUpper|svgForLower|svgForAllFours|upperPath|lowerPath)\b/,
    "local SVG builders are removed from the control");
  assert.doesNotMatch(source, /data:image\/svg\+xml/, "control does not embed SVG data URIs");
  assert.match(source, /PuppetClientPositionIcons/, "control requires the shared icon module");
  assert.doesNotMatch(source, /data-arm-position|data-leg-position|data-all-fours/,
    "old arm/leg data selectors are removed");
  h.cleanup();
});

test("render updates reuse mounted tiles and cached icons without rebuilding DOM", () => {
  const h = createHarness();
  h.respond({ command: "positionController.get", result: h.snapshot({ revision: 2, upperPose: "Yoked", lowerPose: "Kneel" }) });
  const tile = h.upperTile("Yoked");
  const icon = collect(tile).find(node => node.tagName === "IMG");
  const iconSrc = icon.src;
  const allTile = h.allFoursTile();
  const allIcon = collect(allTile).find(node => node.tagName === "IMG");
  const callsBefore = JSON.stringify(h.iconCalls);
  const tilesBefore = h.all().filter(node => node.getAttribute && (node.getAttribute("data-upper-pose") || node.getAttribute("data-lower-pose") || node.getAttribute("data-full-pose")));
  h.upperTile("OverTheHead").click();
  const pending = h.lastSent();
  assert.equal(h.isPending(h.upperTile("OverTheHead")), true, "state change triggers an incremental update");
  h.respondTo(pending.requestId, {
    command: "positionController.set", status: "ok",
    result: h.snapshot({ revision: 3, upperPose: "OverTheHead", lowerPose: "Kneel" })
  });
  assert.equal(h.upperTile("Yoked"), tile, "selected/unselected updates reuse the same tile node");
  assert.equal(collect(tile).find(node => node.tagName === "IMG"), icon, "icon node is not recreated");
  assert.equal(icon.src, iconSrc, "cached icon source string is reused");
  assert.equal(h.allFoursTile(), allTile, "All Fours tile node is reused");
  assert.equal(collect(allTile).find(node => node.tagName === "IMG"), allIcon, "All Fours icon node is not recreated");
  const tilesAfter = h.all().filter(node => node.getAttribute && (node.getAttribute("data-upper-pose") || node.getAttribute("data-lower-pose") || node.getAttribute("data-full-pose")));
  assert.deepEqual(tilesAfter, tilesBefore, "option grid nodes are never rebuilt");
  assert.equal(JSON.stringify(h.iconCalls), callsBefore, "render updates never re-query the icon module");
  h.cleanup();
});

test("confirmed screenshot state highlights second upper (Yoked), third lower (Kneel) and not All Fours", () => {
  const h = createHarness();
  h.respond({
    command: "positionController.get",
    result: h.snapshot({ revision: 3, upperPose: "Yoked", lowerPose: "Kneel" })
  });
  assert.equal(h.isSelected(h.upperTile("Yoked")), true, "second upper option is highlighted");
  assert.equal(h.isSelected(h.upperTile("BaseUpper")), false);
  assert.equal(h.isSelected(h.lowerTile("Kneel")), true, "third lower option is highlighted");
  assert.equal(h.isSelected(h.lowerTile("LegsClosed")), false);
  assert.equal(h.isSelected(h.lowerTile("BaseLower")), false);
  assert.equal(h.isSelected(h.allFoursTile()), false, "All Fours is not highlighted");
  assert.equal(h.upperTile("Yoked").getAttribute("aria-pressed"), "true");
  assert.equal(h.lowerTile("Kneel").getAttribute("aria-pressed"), "true");
  assert.equal(h.allFoursTile().getAttribute("aria-pressed"), "false");
  const text = textOf(h.workspace);
  assert.match(text, /individual/i);
  const yokedMeta = h.shared.UPPER_POSES.find(item => item.pose === "Yoked");
  const kneelMeta = h.shared.LOWER_POSES.find(item => item.pose === "Kneel");
  assert.ok(text.includes(yokedMeta.label) || text.includes(yokedMeta.shortLabel), "summary names the active upper pose");
  assert.ok(text.includes(kneelMeta.label) || text.includes(kneelMeta.shortLabel), "summary names the active lower pose");
  const lock = h.lockToggle();
  assert.ok(lock, "Position Lock toggle exists");
  assert.equal(lock.checked, false);
  assert.equal(h.sent.filter(item => item.command === "positionController.set").length, 0);
  h.cleanup();
});

test("upper click sends an upper-only delta, shows pending without optimistic highlight, confirms and handles rejection", () => {
  const h = createHarness();
  h.respond({ command: "positionController.get", result: h.snapshot({ revision: 2 }) });
  h.upperTile("Yoked").click();
  const sent = h.lastSent();
  assert.equal(sent.command, "positionController.set");
  assert.equal(sent.participantId, "2");
  assert.equal(sent.payload.upperPose, "Yoked");
  assert.equal(sent.payload.lockEnabled, false);
  assert.equal(sent.payload.lowerPose, undefined, "upper click must not send a stale lower-body component");
  assert.equal(sent.payload.fullPose, undefined, "upper click must not send fullPose");
  assert.equal(sent.payload.mode, undefined, "legacy mode field is not emitted");
  assert.equal(sent.payload.armPosition, undefined, "legacy armPosition field is not emitted");
  assert.equal(h.isSelected(h.upperTile("Yoked")), false, "must not optimistically highlight");
  assert.equal(h.isPending(h.upperTile("Yoked")), true, "requested upper pose is pending");
  assert.match(textOf(h.workspace), /Sending Position|Awaiting Puppet Confirmation/i);
  assert.equal(h.upperTile("OverTheHead").disabled, false,
    "controls accept a newer movement intent while a request is pending");
  assert.equal(h.lowerTile("Kneel").disabled, false,
    "unrelated controls remain usable while a request is pending");
  assert.equal(h.lockToggle().disabled, false,
    "Position Lock stays usable while a pose request is pending");
  assert.equal(h.isSelected(h.upperTile("BaseUpper")), true,
    "confirmed upper highlight is unchanged while pending");
  assert.equal(h.isSelected(h.lowerTile("BaseLower")), true,
    "confirmed lower highlight is unchanged while pending");

  h.respondTo(sent.requestId, {
    command: "positionController.set", status: "error",
    error: { message: "This position is unavailable with the Puppet's current restraints." }
  });
  assert.equal(h.isSelected(h.upperTile("Yoked")), false);
  assert.match(textOf(h.workspace), /rejected/i);
  assert.match(textOf(h.workspace), /unavailable with the Puppet's current restraints/);
  assert.equal(h.isSelected(h.upperTile("BaseUpper")), true, "previous confirmed upper stays selected");
  assert.equal(h.isSelected(h.lowerTile("BaseLower")), true, "lower stays selected");

  h.upperTile("Yoked").click();
  const retry = h.lastSent();
  h.respondTo(retry.requestId, {
    command: "positionController.set", status: "ok",
    result: h.snapshot({ revision: 4, upperPose: "Yoked", lowerPose: "BaseLower" })
  });
  assert.equal(h.isSelected(h.upperTile("Yoked")), true);
  assert.equal(h.isSelected(h.upperTile("BaseUpper")), false);
  assert.equal(h.isSelected(h.lowerTile("BaseLower")), true);
  assert.match(textOf(h.workspace), /Position Active|Confirmed|active/i);

  const count = h.sent.length;
  h.upperTile("Yoked").click();
  assert.equal(h.sent.length, count, "already active upper pose sends no duplicate command");
  h.cleanup();
});

test("lower click sends a lower-only delta and leaves the selected upper pose independent", () => {
  const h = createHarness();
  h.respond({
    command: "positionController.get",
    result: h.snapshot({ revision: 2, upperPose: "Yoked", lowerPose: "BaseLower" })
  });
  assert.equal(h.isSelected(h.upperTile("Yoked")), true);
  h.lowerTile("Kneel").click();
  const sent = h.lastSent();
  assert.equal(sent.command, "positionController.set");
  assert.equal(sent.payload.lowerPose, "Kneel");
  assert.equal(sent.payload.lockEnabled, false);
  assert.equal(sent.payload.upperPose, undefined, "lower click must not send a stale upper-body component");
  assert.equal(sent.payload.fullPose, undefined);
  assert.equal(sent.payload.legPosition, undefined);
  assert.equal(h.isSelected(h.lowerTile("Kneel")), false, "must not optimistically highlight");
  assert.equal(h.isPending(h.lowerTile("Kneel")), true);
  assert.equal(h.isSelected(h.upperTile("Yoked")), true, "upper highlight stays visible while lower is pending");
  h.respondTo(sent.requestId, {
    command: "positionController.set", status: "ok",
    result: h.snapshot({ revision: 3, upperPose: "Yoked", lowerPose: "Kneel" })
  });
  assert.equal(h.isSelected(h.upperTile("Yoked")), true, "upper highlight is preserved after lower confirmation");
  assert.equal(h.isSelected(h.lowerTile("Kneel")), true);
  assert.equal(h.isSelected(h.allFoursTile()), false);
  h.cleanup();
});

test("All Fours sends a fullPose command, clears both highlights and leaving via upper/lower restores highlights after confirmation", () => {
  const h = createHarness();
  h.respond({
    command: "positionController.get",
    result: h.snapshot({ revision: 2, upperPose: "Yoked", lowerPose: "Kneel" })
  });
  h.allFoursTile().click();
  const sent = h.lastSent();
  assert.equal(sent.command, "positionController.set");
  assert.deepEqual(plain(sent.payload), { fullPose: "AllFours", lockEnabled: false });
  assert.equal(h.isSelected(h.allFoursTile()), false, "must not optimistically highlight All Fours");
  assert.equal(h.isPending(h.allFoursTile()), true);
  assert.equal(h.isSelected(h.upperTile("Yoked")), true, "previous individual highlight remains confirmed until response");
  assert.equal(h.isSelected(h.lowerTile("Kneel")), true);
  h.respondTo(sent.requestId, {
    command: "positionController.set", status: "ok",
    result: h.snapshot({ revision: 3, fullPose: "AllFours" })
  });
  assert.equal(h.isSelected(h.allFoursTile()), true, "All Fours is highlighted");
  for (const item of h.shared.UPPER_POSES) {
    assert.equal(h.isSelected(h.upperTile(item.pose)), false, "upper highlight cleared " + item.pose);
  }
  for (const item of h.shared.LOWER_POSES) {
    assert.equal(h.isSelected(h.lowerTile(item.pose)), false, "lower highlight cleared " + item.pose);
  }
  const fullText = textOf(h.workspace);
  assert.match(fullText, /All Fours/);
  assert.match(fullText, /Full/i);
  const summaryBar = collect(h.workspace).find(node => hasClass(node, "pos-summary-bar"));
  assert.ok(summaryBar, "summary bar is rendered");
  const chipValues = collect(summaryBar).filter(node => hasClass(node, "pos-chip-value")).map(node => node.textContent);
  assert.equal(chipValues.includes("All Fours"), true, "summary Mode shows All Fours");
  assert.equal(chipValues.filter(value => value === "Cleared").length, 2,
    "summary Upper and Lower are cleared in Full Pose, not shown as stale active selections");
  for (const item of h.shared.UPPER_POSES) {
    assert.equal(h.upperTile(item.pose).getAttribute("aria-pressed"), "false",
      "upper tile " + item.pose + " is not shown active in Full Pose");
  }
  for (const item of h.shared.LOWER_POSES) {
    assert.equal(h.lowerTile(item.pose).getAttribute("aria-pressed"), "false",
      "lower tile " + item.pose + " is not shown active in Full Pose");
  }

  h.upperTile("OverTheHead").click();
  const leaveUpper = h.lastSent();
  assert.equal(leaveUpper.command, "positionController.set");
  assert.equal(leaveUpper.payload.upperPose, "OverTheHead");
  assert.equal(leaveUpper.payload.lockEnabled, false);
  assert.equal(leaveUpper.payload.lowerPose, undefined);
  assert.equal(leaveUpper.payload.fullPose, undefined, "leaving Full Pose sends an upper delta, not a full pose value");
  h.respondTo(leaveUpper.requestId, {
    command: "positionController.set", status: "ok",
    result: h.snapshot({ revision: 4, upperPose: "OverTheHead", lowerPose: "Kneel" })
  });
  assert.equal(h.isSelected(h.allFoursTile()), false, "All Fours highlight is removed");
  assert.equal(h.isSelected(h.upperTile("OverTheHead")), true);
  assert.equal(h.isSelected(h.lowerTile("Kneel")), true);

  h.allFoursTile().click();
  const reenter = h.lastSent();
  h.respondTo(reenter.requestId, {
    command: "positionController.set", status: "ok",
    result: h.snapshot({ revision: 5, fullPose: "AllFours" })
  });
  assert.equal(h.isSelected(h.allFoursTile()), true);
  h.lowerTile("LegsClosed").click();
  const leaveLower = h.lastSent();
  assert.equal(leaveLower.payload.lowerPose, "LegsClosed");
  assert.equal(leaveLower.payload.upperPose, undefined);
  h.respondTo(leaveLower.requestId, {
    command: "positionController.set", status: "ok",
    result: h.snapshot({ revision: 6, upperPose: "OverTheHead", lowerPose: "LegsClosed" })
  });
  assert.equal(h.isSelected(h.upperTile("OverTheHead")), true);
  assert.equal(h.isSelected(h.lowerTile("LegsClosed")), true);
  assert.equal(h.isSelected(h.allFoursTile()), false);
  h.cleanup();
});

test("unavailable upper, lower, full and category controls are disabled with reasons and cannot send", () => {
  const h = createHarness();
  h.respond({
    command: "positionController.get",
    result: h.snapshot({
      revision: 2,
      availability: h.availability({
        upper: { Yoked: { available: false, code: "POSITION_UNAVAILABLE", message: "Upper body is restrained." } },
        lower: { Kneel: { available: false, code: "POSITION_UNAVAILABLE", message: "Lower body is restrained." } },
        full: { AllFours: { available: false, code: "POSITION_UNAVAILABLE", message: "All Fours is unavailable with the Puppet's current restraints." } }
      })
    })
  });
  const upper = h.upperTile("Yoked");
  assert.equal(upper.disabled, true);
  assert.match(String(upper.className), /unavailable|disabled/);
  assert.match(upper.title + " " + (upper.getAttribute("aria-label") || ""), /restrained/);
  const lower = h.lowerTile("Kneel");
  assert.equal(lower.disabled, true);
  assert.match(String(lower.className), /unavailable|disabled/);
  const allFours = h.allFoursTile();
  assert.equal(allFours.disabled, true);
  assert.match(String(allFours.className), /unavailable|disabled/);
  const count = h.sent.length;
  upper.click();
  lower.click();
  allFours.click();
  assert.equal(h.sent.length, count, "unavailable options cannot send");
  assert.equal(h.upperTile("BaseUpper").disabled, false, "available upper tiles remain usable");
  assert.equal(h.lowerTile("BaseLower").disabled, false, "available lower tiles remain usable");
  h.cleanup();

  const categoryBlocked = createHarness();
  categoryBlocked.respond({
    command: "positionController.get",
    result: categoryBlocked.snapshot({
      revision: 2,
      availability: categoryBlocked.availability({
        categories: {
          BodyUpper: { available: false, code: "CATEGORY_UNAVAILABLE", message: "Upper-body poses are blocked by restraints." },
          BodyLower: { available: false, code: "CATEGORY_UNAVAILABLE", message: "Lower-body poses are blocked by restraints." },
          BodyFull: { available: false, code: "CATEGORY_UNAVAILABLE", message: "Full-body poses are blocked by restraints." }
        }
      })
    })
  });
  assert.equal(categoryBlocked.upperTile("BaseUpper").disabled, true, "blocked BodyUpper category disables all upper tiles");
  assert.equal(categoryBlocked.lowerTile("BaseLower").disabled, true, "blocked BodyLower category disables all lower tiles");
  assert.equal(categoryBlocked.allFoursTile().disabled, true, "blocked BodyFull category disables All Fours");
  categoryBlocked.cleanup();
});

test("Position Lock toggle is confirmed-only, reverts on rejection and releases cleanly", () => {
  const h = createHarness();
  h.respond({ command: "positionController.get", result: h.snapshot({ revision: 2, upperPose: "Yoked", lowerPose: "Kneel" }) });
  const lock = h.lockToggle();
  assert.ok(lock, "Position Lock toggle exists");
  assert.equal(lock.checked, false);
  lock.checked = true;
  lock.dispatch("change");
  assert.equal(lock.checked, false, "switch must revert until Puppet confirmation");
  let sent = h.lastSent();
  assert.equal(sent.command, "positionController.set");
  assert.equal(sent.payload.lockEnabled, true);
  assert.deepEqual(plain(sent.payload), { lockEnabled: true });
  assert.match(textOf(h.workspace), /Enabling Position Lock|Awaiting Puppet Confirmation/i);

  h.respondTo(sent.requestId, {
    command: "positionController.set", status: "error",
    error: { message: "The switch could not be enabled." }
  });
  assert.equal(lock.checked, false);
  assert.match(textOf(h.workspace), /Position Lock was rejected/i);

  lock.checked = true;
  lock.dispatch("change");
  sent = h.lastSent();
  h.respondTo(sent.requestId, {
    command: "positionController.set", status: "ok",
    result: h.snapshot({ revision: 3, upperPose: "Yoked", lowerPose: "Kneel", lockEnabled: true, lockState: "active" })
  });
  assert.equal(h.isSelected(h.upperTile("Yoked")), true);
  assert.equal(h.isSelected(h.lowerTile("Kneel")), true);
  assert.equal(lock.checked, true);
  assert.match(textOf(h.workspace), /Position Lock is ON|Locked/i);

  lock.checked = false;
  lock.dispatch("change");
  assert.equal(lock.checked, true, "must not optimistically turn OFF");
  sent = h.lastSent();
  assert.equal(sent.payload.lockEnabled, false);
  h.respondTo(sent.requestId, {
    command: "positionController.set", status: "ok",
    result: h.snapshot({ revision: 4, upperPose: "Yoked", lowerPose: "Kneel", lockEnabled: false, lockState: "disabled" })
  });
  assert.equal(lock.checked, false);
  assert.match(textOf(h.workspace), /Lock Released|Position Lock is OFF|disabled/i);
  h.cleanup();
});

test("changing upper or entering All Fours while locked keeps the lock and preserves the old lock on failure", () => {
  const h = createHarness();
  h.respond({
    command: "positionController.get",
    result: h.snapshot({ revision: 2, upperPose: "Yoked", lowerPose: "Kneel", lockEnabled: true, lockState: "active" })
  });
  assert.equal(h.lockToggle().checked, true);
  h.upperTile("BackBoxTie").click();
  const sent = h.lastSent();
  assert.equal(sent.payload.upperPose, "BackBoxTie");
  assert.equal(sent.payload.lockEnabled, true, "locked upper-body change keeps lockEnabled");
  assert.equal(sent.payload.lowerPose, undefined);
  assert.equal(sent.payload.mode, undefined);
  assert.match(textOf(h.workspace), /Updating Locked|Awaiting Puppet Confirmation/i);
  h.respondTo(sent.requestId, {
    command: "positionController.set", status: "error",
    error: { message: "Bondage Club did not accept this position with the Puppet's current restraints." }
  });
  assert.equal(h.isSelected(h.upperTile("Yoked")), true, "previous upper stays selected");
  assert.equal(h.isSelected(h.upperTile("BackBoxTie")), false);
  assert.equal(h.isSelected(h.lowerTile("Kneel")), true, "lower stays selected");
  assert.equal(h.lockToggle().checked, true, "valid lock remains active after failure");
  assert.match(textOf(h.workspace), /Position Lock is ON|Locked/i);

  h.upperTile("BackBoxTie").click();
  const retry = h.lastSent();
  h.respondTo(retry.requestId, {
    command: "positionController.set", status: "ok",
    result: h.snapshot({ revision: 3, upperPose: "BackBoxTie", lowerPose: "Kneel", lockEnabled: true, lockState: "active" })
  });
  assert.equal(h.isSelected(h.upperTile("BackBoxTie")), true);
  assert.equal(h.isSelected(h.lowerTile("Kneel")), true);
  assert.equal(h.lockToggle().checked, true);

  h.allFoursTile().click();
  const full = h.lastSent();
  assert.deepEqual(plain(full.payload), { fullPose: "AllFours", lockEnabled: true });
  h.respondTo(full.requestId, {
    command: "positionController.set", status: "ok",
    result: h.snapshot({ revision: 4, fullPose: "AllFours", lockEnabled: true, lockState: "active" })
  });
  assert.equal(h.isSelected(h.allFoursTile()), true);
  assert.equal(h.isSelected(h.upperTile("BackBoxTie")), false);
  assert.equal(h.isSelected(h.lowerTile("Kneel")), false);
  assert.equal(h.lockToggle().checked, true, "locked All Fours keeps lockEnabled");
  assert.match(textOf(h.workspace), /Position Lock active|Position Lock is ON|Locked/i);
  h.cleanup();
});

test("unsupported live game mapping shows an honest unknown state instead of saved defaults", () => {
  const h = createHarness();
  h.respond({
    command: "positionController.get",
    result: h.snapshot({
      revision: 2,
      upperPose: null,
      lowerPose: null,
      fullPose: null,
      available: false,
      reason: {
        code: "UNSUPPORTED_GAME_POSE",
        message: "The Puppet's current game pose is not supported by the Position Controller."
      },
      pose: { active: ["Hogtied"], mapping: { BodyFull: "Hogtied" } }
    })
  });
  for (const item of h.shared.UPPER_POSES) {
    assert.equal(h.isSelected(h.upperTile(item.pose)), false, "no saved upper default is highlighted");
  }
  for (const item of h.shared.LOWER_POSES) {
    assert.equal(h.isSelected(h.lowerTile(item.pose)), false, "no saved lower default is highlighted");
  }
  assert.equal(h.isSelected(h.allFoursTile()), false, "Hogtied is not highlighted as All Fours");
  const text = textOf(h.workspace);
  assert.match(text, /Unknown/i, "summary mode is Unknown");
  assert.match(text, /not supported by the Position Controller/i, "unsupported live mapping reason is shown");
  assert.equal(h.lockToggle().disabled, true, "unsupported live target cannot be locked");
  h.cleanup();
});

test("disconnected, no target and missing category capabilities disable all controls honestly", () => {
  const disconnected = createHarness({ selected: { id: "2", label: "Alice", bonded: false, metadata: {} } });
  assert.equal(disconnected.sent.length, 0);
  assert.equal(disconnected.upperTile("Yoked").disabled, true);
  assert.equal(disconnected.lowerTile("Kneel").disabled, true);
  assert.equal(disconnected.allFoursTile().disabled, true);
  assert.equal(disconnected.lockToggle().disabled, true);
  assert.match(textOf(disconnected.workspace), /Puppet disconnected/i);
  const disconnectedTile = disconnected.upperTile("Yoked");
  disconnectedTile.click();
  assert.equal(disconnected.sent.length, 0);
  disconnected.cleanup();

  const blockedTarget = createHarness();
  blockedTarget.respond({
    command: "positionController.get",
    result: blockedTarget.snapshot({
      revision: 2, upperPose: "Yoked", lowerPose: "Kneel", available: false,
      reason: { code: "POSITION_UNAVAILABLE", message: "This position is unavailable with the Puppet's current restraints." },
      availability: blockedTarget.availability({
        upper: { Yoked: { available: false, code: "POSITION_UNAVAILABLE", message: "Upper body is restrained." } }
      })
    })
  });
  assert.equal(blockedTarget.lockToggle().disabled, true, "unavailable current target cannot be locked");
  const before = blockedTarget.sent.length;
  blockedTarget.lockToggle().checked = true;
  blockedTarget.lockToggle().dispatch("change");
  assert.equal(blockedTarget.sent.length, before);
  blockedTarget.cleanup();

  const noCaps = createHarness();
  noCaps.respond({
    command: "positionController.get",
    result: noCaps.snapshot({
      revision: 2,
      capabilities: {
        poseApi: false, availabilityApi: false, categoryApi: false, catalogueApi: false,
        syncApi: false, lockEnforcement: false, ready: false
      }
    })
  });
  assert.equal(noCaps.upperTile("Yoked").disabled, true);
  assert.equal(noCaps.lowerTile("Kneel").disabled, true);
  assert.equal(noCaps.allFoursTile().disabled, true);
  assert.equal(noCaps.lockToggle().disabled, true);
  assert.match(textOf(noCaps.workspace), /Position Controller is unavailable|unavailable/i);
  const noCapsCount = noCaps.sent.length;
  noCaps.upperTile("Yoked").click();
  noCaps.lowerTile("Kneel").click();
  noCaps.allFoursTile().click();
  assert.equal(noCaps.sent.length, noCapsCount, "missing APIs send no commands");
  noCaps.cleanup();

  const noCategory = createHarness();
  noCategory.respond({
    command: "positionController.get",
    result: noCategory.snapshot({
      revision: 2,
      capabilities: {
        poseApi: true, availabilityApi: true, categoryApi: false, catalogueApi: true,
        syncApi: true, lockEnforcement: true, ready: false
      }
    })
  });
  assert.equal(noCategory.upperTile("Yoked").disabled, true, "missing PoseCategoryAvailable disables controls");
  assert.equal(noCategory.lowerTile("Kneel").disabled, true);
  assert.equal(noCategory.allFoursTile().disabled, true);
  noCategory.cleanup();
});

test("selection switch clears pending work, ignores old peer responses and requests only the new peer", () => {
  const h = createHarness();
  h.respond({ command: "positionController.get", result: h.snapshot({ revision: 2 }) });
  h.upperTile("BackBoxTie").click();
  const oldPending = h.lastSent();
  h.emitSelection({ id: "3", label: "Bea", bonded: true, connection: "connected", status: "connected", metadata: {} });
  const gets = h.sent.filter(item => item.command === "positionController.get");
  assert.equal(gets[gets.length - 1].participantId, "3");
  assert.equal(h.isPending(h.upperTile("BackBoxTie")), false, "pending work is cleared on selection switch");
  h.setSelected({ id: "3", label: "Bea", bonded: true, connection: "connected", status: "connected", metadata: {} });
  h.respondTo(oldPending.requestId, {
    from: "2", command: "positionController.set", status: "ok",
    result: h.snapshot({ revision: 5, upperPose: "BackBoxTie", lowerPose: "BaseLower" })
  });
  assert.equal(h.isSelected(h.upperTile("BackBoxTie")), false, "old peer response must be ignored");
  const newGet = gets[gets.length - 1];
  h.respondTo(newGet.requestId, {
    from: "3", command: "positionController.get", status: "ok",
    result: h.snapshot({ revision: 6, upperPose: "OverTheHead", lowerPose: "LegsClosed" })
  });
  assert.equal(h.isSelected(h.upperTile("OverTheHead")), true);
  assert.equal(h.isSelected(h.lowerTile("LegsClosed")), true);
  const switchedText = textOf(h.workspace);
  const overheadMeta = h.shared.UPPER_POSES.find(item => item.pose === "OverTheHead");
  const closedMeta = h.shared.LOWER_POSES.find(item => item.pose === "LegsClosed");
  assert.ok(switchedText.includes(overheadMeta.label) || switchedText.includes(overheadMeta.shortLabel),
    "summary names the selected upper pose for the new peer");
  assert.ok(switchedText.includes(closedMeta.label) || switchedText.includes(closedMeta.shortLabel),
    "summary names the selected lower pose for the new peer");
  h.cleanup();
});

test("presence updates newer revisions, ignores stale revisions, and reflects temporarily unavailable lock", () => {
  const h = createHarness();
  h.respond({ command: "positionController.get", result: h.snapshot({ revision: 2 }) });
  const peer = {
    id: "2", label: "Alice", bonded: true, connection: "connected", status: "connected",
    metadata: {
      positionController: h.snapshot({
        revision: 4, upperPose: "OverTheHead", lowerPose: "LegsClosed",
        lockEnabled: true, lockState: "active"
      })
    }
  };
  h.emitStatus(peer);
  assert.equal(h.isSelected(h.upperTile("OverTheHead")), true);
  assert.equal(h.isSelected(h.lowerTile("LegsClosed")), true);
  assert.equal(h.lockToggle().checked, true);
  const stale = {
    ...peer,
    metadata: {
      positionController: h.snapshot({ revision: 3, upperPose: "Yoked", lowerPose: "Kneel" })
    }
  };
  h.emitStatus(stale);
  assert.equal(h.isSelected(h.upperTile("OverTheHead")), true, "stale presence ignored");
  assert.equal(h.isSelected(h.lowerTile("LegsClosed")), true);
  const unavailable = {
    ...peer,
    metadata: {
      positionController: h.snapshot({
        revision: 5, upperPose: "OverTheHead", lowerPose: "LegsClosed",
        lockEnabled: true, lockState: "temporarily-unavailable",
        available: false,
        reason: { code: "POSITION_UNAVAILABLE", message: "This position is unavailable with the Puppet's current restraints." },
        availability: h.availability({
          upper: { OverTheHead: { available: false, code: "POSITION_UNAVAILABLE", message: "Upper body is restrained." } }
        }),
        pose: { active: ["BaseUpper", "BaseLower"], mapping: { BodyUpper: "BaseUpper", BodyLower: "BaseLower" } }
      })
    }
  };
  h.emitStatus(unavailable);
  assert.match(textOf(h.workspace), /Position Lock could not be maintained|cannot currently|unavailable/i);
  assert.match(textOf(h.workspace), /unavailable with the Puppet's current restraints/);
  assert.doesNotMatch(textOf(h.workspace), /Position Lock is ON — the Puppet confirmed/);
  h.cleanup();
});

test("cleanup removes DOM and listeners and ignores late responses", () => {
  const h = createHarness();
  const get = h.lastSent();
  const tile = h.upperTile("OverTheHead");
  assert.ok(h.workspace.children.length > 0);
  h.cleanup();
  assert.equal(h.workspace.children.length, 0, "cleanup removes mounted nodes");
  const before = h.sent.length;
  h.respondTo(get.requestId, { command: "positionController.get", result: h.snapshot({ upperPose: "OverTheHead" }) });
  tile.click();
  assert.equal(h.sent.length, before, "no command after cleanup");
});

test("rapid successive clicks dispatch every movement intent, suppress the duplicate pending click and confirm only the latest", () => {
  const h = createHarness();
  h.respond({ command: "positionController.get", result: h.snapshot({ revision: 2 }) });
  const sets = () => h.sent.filter(item => item.command === "positionController.set");
  h.upperTile("Yoked").click();
  h.upperTile("OverTheHead").click();
  h.upperTile("BackCuffs").click();
  assert.equal(sets().length, 3, "every rapid click is dispatched immediately");
  assert.deepEqual(sets().map(item => item.payload.upperPose), ["Yoked", "OverTheHead", "BackCuffs"]);
  assert.equal(new Set(sets().map(item => item.requestId)).size, 3,
    "each movement intent has its own request id");
  assert.equal(sets().every(item => item.payload.lowerPose === undefined &&
    item.payload.fullPose === undefined && item.payload.lockEnabled === false), true,
  "rapid upper clicks stay upper-only deltas with the confirmed lock intent");
  assert.equal(h.isPending(h.upperTile("Yoked")), false, "superseded intent is no longer marked pending");
  assert.equal(h.isPending(h.upperTile("OverTheHead")), false, "superseded intent is no longer marked pending");
  assert.equal(h.isPending(h.upperTile("BackCuffs")), true, "only the latest intent is marked pending");
  assert.equal(h.isSelected(h.upperTile("BaseUpper")), true,
    "confirmed highlight stays until the latest confirmation");
  assert.equal(h.isSelected(h.upperTile("BackCuffs")), false, "no optimistic selection is shown");
  const [first, second, third] = sets();

  const sentCount = sets().length;
  h.upperTile("BackCuffs").click();
  assert.equal(sets().length, sentCount, "duplicate click on the pending target is suppressed");
  assert.equal(h.isPending(h.upperTile("BackCuffs")), true);
  assert.match(textOf(h.workspace), /Awaiting Puppet Confirmation/i);

  h.respondTo(first.requestId, {
    command: "positionController.set", status: "ok",
    result: h.snapshot({ revision: 3, upperPose: "Yoked", lowerPose: "BaseLower" })
  });
  assert.equal(h.isSelected(h.upperTile("Yoked")), false,
    "confirmation for a superseded request does not overwrite confirmed state");
  assert.equal(h.isSelected(h.upperTile("BaseUpper")), true);
  assert.equal(h.isPending(h.upperTile("BackCuffs")), true, "newer pending intent remains marked");
  assert.match(textOf(h.workspace), /Awaiting Puppet Confirmation/i);

  h.respondTo(second.requestId, {
    command: "positionController.set", status: "error",
    error: { message: "Superseded request was rejected." }
  });
  assert.equal(h.isPending(h.upperTile("BackCuffs")), true,
    "rejection of an older request does not clear the newer pending marker");
  assert.doesNotMatch(textOf(h.workspace), /was rejected/i,
    "rejection of an older request does not replace the newer pending status");
  assert.equal(h.isPending(h.upperTile("OverTheHead")), false,
    "superseded request is not marked failed");

  h.respondTo(third.requestId, {
    command: "positionController.set", status: "ok",
    result: h.snapshot({ revision: 5, upperPose: "BackCuffs", lowerPose: "BaseLower" })
  });
  assert.equal(h.isSelected(h.upperTile("BackCuffs")), true);
  assert.equal(h.isSelected(h.upperTile("BaseUpper")), false);
  assert.equal(h.isPending(h.upperTile("BackCuffs")), false);
  assert.match(textOf(h.workspace), /Position Active/i);

  h.respondTo(first.requestId, {
    command: "positionController.set", status: "ok",
    result: h.snapshot({ revision: 6, upperPose: "Yoked", lowerPose: "BaseLower" })
  });
  assert.equal(h.isSelected(h.upperTile("BackCuffs")), true,
    "a very late stale confirmation cannot overwrite the confirmed result");
  assert.equal(h.isSelected(h.upperTile("Yoked")), false);
  h.cleanup();
});

test("rapid opposite clicks including a revert to the confirmed pose stay ordered by intent", () => {
  const h = createHarness();
  h.respond({ command: "positionController.get", result: h.snapshot({ revision: 2 }) });
  h.upperTile("Yoked").click();
  const yoked = h.lastSent();
  h.upperTile("BaseUpper").click();
  const revert = h.lastSent();
  assert.notEqual(revert.requestId, yoked.requestId, "revert intent is dispatched without waiting");
  assert.equal(revert.payload.upperPose, "BaseUpper");
  assert.equal(h.isPending(h.upperTile("BaseUpper")), true,
    "revert to the confirmed pose stays pending until confirmed");
  assert.equal(h.isPending(h.upperTile("Yoked")), false);
  h.respondTo(yoked.requestId, {
    command: "positionController.set", status: "ok",
    result: h.snapshot({ revision: 3, upperPose: "Yoked", lowerPose: "BaseLower" })
  });
  assert.equal(h.isSelected(h.upperTile("BaseUpper")), true,
    "earlier opposite confirmation is ignored");
  assert.equal(h.isSelected(h.upperTile("Yoked")), false);
  assert.equal(h.isPending(h.upperTile("BaseUpper")), true);
  h.respondTo(revert.requestId, {
    command: "positionController.set", status: "ok",
    result: h.snapshot({ revision: 4, upperPose: "BaseUpper", lowerPose: "BaseLower" })
  });
  assert.equal(h.isSelected(h.upperTile("BaseUpper")), true);
  assert.equal(h.isPending(h.upperTile("BaseUpper")), false);
  h.cleanup();
});

test("lock intent carries into newer pose requests while the lock switch stays confirmed-only", () => {
  const h = createHarness();
  h.respond({
    command: "positionController.get",
    result: h.snapshot({ revision: 2, upperPose: "Yoked", lowerPose: "Kneel", lockEnabled: false })
  });
  const lock = h.lockToggle();
  lock.checked = true;
  lock.dispatch("change");
  let sent = h.lastSent();
  assert.equal(sent.command, "positionController.set");
  assert.deepEqual(plain(sent.payload), { lockEnabled: true });
  assert.equal(lock.checked, false, "lock switch waits for Puppet confirmation");
  assert.match(textOf(h.workspace), /Enabling Position Lock|Awaiting Puppet Confirmation/i);

  const beforeDuplicate = h.sent.length;
  lock.checked = true;
  lock.dispatch("change");
  assert.equal(h.sent.length, beforeDuplicate, "repeated same lock intent is suppressed while pending");
  assert.equal(lock.checked, false);

  h.upperTile("BackBoxTie").click();
  const poseRequest = h.lastSent();
  assert.equal(poseRequest.payload.upperPose, "BackBoxTie");
  assert.equal(poseRequest.payload.lockEnabled, true,
    "newer pose request carries the pending lock intent");
  assert.equal(poseRequest.payload.lowerPose, undefined);
  assert.equal(h.isPending(h.upperTile("BackBoxTie")), true);
  assert.match(textOf(h.workspace), /Updating Locked|Awaiting Puppet Confirmation/i);

  h.respondTo(sent.requestId, {
    command: "positionController.set", status: "ok",
    result: h.snapshot({
      revision: 3, upperPose: "Yoked", lowerPose: "Kneel",
      lockEnabled: true, lockState: "active"
    })
  });
  assert.equal(lock.checked, false, "superseded lock confirmation does not change the confirmed UI");
  assert.equal(h.isSelected(h.upperTile("Yoked")), true);
  assert.equal(h.isPending(h.upperTile("BackBoxTie")), true);
  assert.match(textOf(h.workspace), /Awaiting Puppet Confirmation/i);

  h.respondTo(poseRequest.requestId, {
    command: "positionController.set", status: "ok",
    result: h.snapshot({
      revision: 4, upperPose: "BackBoxTie", lowerPose: "Kneel",
      lockEnabled: true, lockState: "active"
    })
  });
  assert.equal(h.isSelected(h.upperTile("BackBoxTie")), true);
  assert.equal(h.isSelected(h.lowerTile("Kneel")), true);
  assert.equal(lock.checked, true, "confirmation locks the newly requested pose");
  assert.match(textOf(h.workspace), /Position Lock is ON|Lock active/i);

  lock.checked = false;
  lock.dispatch("change");
  const unlockRequest = h.lastSent();
  assert.deepEqual(plain(unlockRequest.payload), { lockEnabled: false });
  assert.equal(lock.checked, true, "switch must not optimistically turn OFF");

  h.lowerTile("LegsClosed").click();
  const lowerRequest = h.lastSent();
  assert.equal(lowerRequest.payload.lowerPose, "LegsClosed");
  assert.equal(lowerRequest.payload.lockEnabled, false,
    "newer pose request carries the pending unlock intent");
  assert.equal(lowerRequest.payload.upperPose, undefined);

  h.respondTo(unlockRequest.requestId, {
    command: "positionController.set", status: "ok",
    result: h.snapshot({
      revision: 5, upperPose: "BackBoxTie", lowerPose: "Kneel",
      lockEnabled: false, lockState: "disabled"
    })
  });
  assert.equal(lock.checked, true, "superseded unlock confirmation is ignored");
  assert.equal(h.isSelected(h.lowerTile("Kneel")), true);
  assert.equal(h.isPending(h.lowerTile("LegsClosed")), true);

  h.respondTo(lowerRequest.requestId, {
    command: "positionController.set", status: "ok",
    result: h.snapshot({
      revision: 6, upperPose: "BackBoxTie", lowerPose: "LegsClosed",
      lockEnabled: false, lockState: "disabled"
    })
  });
  assert.equal(lock.checked, false);
  assert.equal(h.isSelected(h.upperTile("BackBoxTie")), true);
  assert.equal(h.isSelected(h.lowerTile("LegsClosed")), true);
  assert.match(textOf(h.workspace), /Lock Released|Position Lock is OFF|Position Active/i);
  h.cleanup();
});

test("timed-out set keeps the confirmed state, accepts new input and still reconciles a late confirmation for the latest request", () => {
  const h = createHarness();
  h.respond({ command: "positionController.get", result: h.snapshot({ revision: 2 }) });
  h.upperTile("OverTheHead").click();
  const timedOut = h.lastSent();
  h.respondTo(timedOut.requestId, {
    command: "positionController.set", status: "timeout",
    error: { code: "TIMEOUT", message: "No response before the request timed out." }
  });
  assert.match(textOf(h.workspace), /no confirmation yet/i);
  assert.equal(h.isPending(h.upperTile("OverTheHead")), false,
    "timed-out request no longer shows as actively pending");
  assert.equal(h.isSelected(h.upperTile("BaseUpper")), true,
    "last confirmed pose is unchanged after timeout");
  assert.equal(h.upperTile("BackCuffs").disabled, false, "input stays enabled after timeout");
  h.respondTo(timedOut.requestId, {
    command: "positionController.set", status: "ok",
    result: h.snapshot({ revision: 3, upperPose: "OverTheHead", lowerPose: "BaseLower" })
  });
  assert.equal(h.isSelected(h.upperTile("OverTheHead")), true,
    "late confirmation for the timed-out latest request still reconciles");
  assert.equal(h.isPending(h.upperTile("OverTheHead")), false);
  assert.match(textOf(h.workspace), /Position Active/i);
  h.cleanup();

  const retry = createHarness();
  retry.respond({ command: "positionController.get", result: retry.snapshot({ revision: 2 }) });
  retry.upperTile("OverTheHead").click();
  const firstAttempt = retry.lastSent();
  retry.respondTo(firstAttempt.requestId, {
    command: "positionController.set", status: "timeout",
    error: { code: "TIMEOUT", message: "No response before the request timed out." }
  });
  retry.upperTile("OverTheHead").click();
  const secondAttempt = retry.lastSent();
  assert.notEqual(secondAttempt.requestId, firstAttempt.requestId,
    "retrying the same pose after a timeout sends a fresh request");
  assert.equal(secondAttempt.payload.upperPose, "OverTheHead");
  retry.respondTo(firstAttempt.requestId, {
    command: "positionController.set", status: "ok",
    result: retry.snapshot({ revision: 3, upperPose: "Yoked", lowerPose: "BaseLower" })
  });
  assert.equal(retry.isSelected(retry.upperTile("BaseUpper")), true,
    "late confirmation for the timed-out request is ignored after a newer intent");
  assert.equal(retry.isPending(retry.upperTile("OverTheHead")), true);
  retry.respondTo(secondAttempt.requestId, {
    command: "positionController.set", status: "ok",
    result: retry.snapshot({ revision: 4, upperPose: "OverTheHead", lowerPose: "BaseLower" })
  });
  assert.equal(retry.isSelected(retry.upperTile("OverTheHead")), true);
  assert.equal(retry.isPending(retry.upperTile("OverTheHead")), false);
  retry.cleanup();

  const newer = createHarness();
  newer.respond({ command: "positionController.get", result: newer.snapshot({ revision: 2 }) });
  newer.upperTile("OverTheHead").click();
  const abandoned = newer.lastSent();
  newer.respondTo(abandoned.requestId, {
    command: "positionController.set", status: "timeout",
    error: { code: "TIMEOUT", message: "No response before the request timed out." }
  });
  newer.upperTile("BackCuffs").click();
  const replacement = newer.lastSent();
  assert.notEqual(replacement.requestId, abandoned.requestId,
    "a timed-out request does not block a newer movement intent");
  assert.equal(replacement.payload.upperPose, "BackCuffs");
  newer.respondTo(abandoned.requestId, {
    command: "positionController.set", status: "ok",
    result: newer.snapshot({ revision: 3, upperPose: "OverTheHead", lowerPose: "BaseLower" })
  });
  assert.equal(newer.isSelected(newer.upperTile("OverTheHead")), false);
  assert.equal(newer.isPending(newer.upperTile("BackCuffs")), true);
  newer.respondTo(replacement.requestId, {
    command: "positionController.set", status: "ok",
    result: newer.snapshot({ revision: 4, upperPose: "BackCuffs", lowerPose: "BaseLower" })
  });
  assert.equal(newer.isSelected(newer.upperTile("BackCuffs")), true);
  newer.cleanup();
});

function miniSnapshot(overrides = {}) {
  const fullPose = overrides.fullPose || null;
  return {
    controlId: "position-controller",
    revision: 2,
    upperPose: fullPose ? null : "BaseUpper",
    lowerPose: fullPose ? null : "BaseLower",
    fullPose,
    lockEnabled: false, locked: false, lockState: "disabled",
    available: true, reason: null,
    pose: fullPose
      ? { active: ["AllFours"], mapping: { BodyFull: "AllFours" } }
      : { active: ["BaseUpper", "BaseLower"], mapping: { BodyUpper: "BaseUpper", BodyLower: "BaseLower" } },
    availability: { upper: {}, lower: {}, full: {}, categories: {} },
    capabilities: {
      poseApi: true, availabilityApi: true, categoryApi: true, catalogueApi: true,
      syncApi: true, lockEnforcement: true, ready: true
    },
    lastResult: null,
    ...overrides
  };
}

function createMiniHarness(options = {}) {
  const dom = createDocument();
  const sent = [];
  const published = [];
  const statuses = [];
  const responseHandlers = [];
  const widgets = {};
  let control = null;
  let requestSeq = 0;
  let controlRecord = options.controlRecord || null;
  const peer = {
    id: "2", label: "Alice", bonded: true,
    metadata: { positionController: options.snapshot || null }
  };
  const window = {
    console,
    document: dom.document,
    PuppetClientMiniShared: {
      publish(controlId, peerId, source, state) {
        published.push({ controlId, peerId, source, state: plain(state) });
      }
    },
    PuppetClientMiniUI: {
      createWidget(descriptor, handlers) {
        const key = descriptor.key || String(descriptor.label || "widget").toLowerCase().replace(/\s+/g, "-");
        const entry = {
          descriptor, handlers: handlers || {}, element: new FakeElement("div"),
          update() {}, destroy() {}
        };
        widgets[key] = entry;
        return entry;
      }
    },
    PuppetClientControlPanel: {
      registerControl(definition) { control = definition; return () => {}; }
    },
    addEventListener() {}, removeEventListener() {}
  };
  window.window = window;
  const sandbox = vm.createContext({
    window, document: dom.document, console, Date, Math, JSON, Object, Array, Number,
    String, Boolean, RegExp, Map, Set, Promise, encodeURIComponent,
    setTimeout, clearTimeout
  });
  vm.runInContext(sharedSource, sandbox, { filename: "Features/Position-Controller-Shared.js" });
  vm.runInContext(iconsSource, sandbox, { filename: "Features/Position-Icons.js" });
  vm.runInContext(controlSource, sandbox, { filename: "Features/Controls/Position-Controller.js" });
  assert.ok(control && control.mini && typeof control.mini.custom === "function",
    "Position Controller exposes a custom mini renderer");
  const api = {
    peerId: "2", bonded: true, peer,
    send(command, payload) {
      requestSeq += 1;
      const requestId = "mini-" + requestSeq;
      sent.push({ command, payload: plain(payload), requestId });
      return requestId;
    },
    onResponse(handler) {
      responseHandlers.push(handler);
      return () => {
        const index = responseHandlers.indexOf(handler);
        if (index >= 0) responseHandlers.splice(index, 1);
      };
    },
    onPeerChange() { return () => {}; },
    onSync() { return () => {}; },
    getControlState() { return controlRecord; },
    setStatus(text) { statuses.push(String(text)); }
  };
  const host = new FakeElement("div");
  const cleanup = control.mini.custom(api, host);
  return {
    sent, published, statuses, widgets, host, peer, api,
    widget(key) { return widgets[key]; },
    respondTo(requestId, message) {
      const entry = sent.find(item => item.requestId === requestId);
      const payload = {
        from: "2", requestId, command: entry ? entry.command : "",
        status: "ok", result: null, error: null, ...message
      };
      for (const handler of [...responseHandlers]) handler(payload);
    },
    cleanup
  };
}

test("mini quick controls dispatch rapid pose intents, suppress duplicates, ignore stale responses and recover from timeout", () => {
  const h = createMiniHarness({ snapshot: miniSnapshot({ revision: 2 }) });
  assert.equal(h.sent.length, 1, "mount requests the authoritative state once");
  assert.equal(h.sent[0].command, "positionController.get");
  const upper = h.widget("upperPose");
  const lower = h.widget("lowerPose");
  const lock = h.widget("lockEnabled");
  assert.ok(upper && typeof upper.handlers.onChange === "function", "mini upper selector exists");
  assert.ok(lower && typeof lower.handlers.onChange === "function", "mini lower selector exists");
  assert.ok(lock && typeof lock.handlers.onChange === "function", "mini lock toggle exists");

  upper.handlers.onChange("Yoked");
  const first = h.sent[h.sent.length - 1];
  assert.equal(first.command, "positionController.set");
  assert.deepEqual(plain(first.payload), { upperPose: "Yoked", lockEnabled: false });
  upper.handlers.onChange("OverTheHead");
  const second = h.sent[h.sent.length - 1];
  assert.deepEqual(plain(second.payload), { upperPose: "OverTheHead", lockEnabled: false });
  lower.handlers.onChange("Kneel");
  const third = h.sent[h.sent.length - 1];
  assert.deepEqual(plain(third.payload), { lowerPose: "Kneel", lockEnabled: false });
  assert.equal(new Set([first.requestId, second.requestId, third.requestId]).size, 3,
    "rapid mini changes each get a distinct request id");

  const count = h.sent.length;
  lower.handlers.onChange("Kneel");
  assert.equal(h.sent.length, count, "duplicate pending mini payload is suppressed");
  assert.match(h.statuses[h.statuses.length - 1], /Sending position update/i);

  h.respondTo(first.requestId, {
    command: "positionController.set", status: "ok",
    result: miniSnapshot({ revision: 3, upperPose: "Yoked", lowerPose: "BaseLower" })
  });
  h.respondTo(second.requestId, {
    command: "positionController.set", status: "ok",
    result: miniSnapshot({ revision: 4, upperPose: "OverTheHead", lowerPose: "BaseLower" })
  });
  assert.equal(h.published.length, 0,
    "stale mini confirmations do not publish or overwrite newer state");
  h.respondTo(third.requestId, {
    command: "positionController.set", status: "ok",
    result: miniSnapshot({ revision: 5, upperPose: "OverTheHead", lowerPose: "Kneel" })
  });
  assert.equal(h.published.length, 1, "latest mini confirmation publishes one state");
  assert.equal(h.published[0].controlId, "position-controller");
  assert.equal(h.published[0].peerId, "2");
  assert.equal(h.published[0].source, "mini");
  assert.equal(h.published[0].state.revision, 5);
  assert.equal(h.published[0].state.upperPose, "OverTheHead");
  assert.equal(h.published[0].state.lowerPose, "Kneel");

  upper.handlers.onChange("BackCuffs");
  const fourth = h.sent[h.sent.length - 1];
  assert.deepEqual(plain(fourth.payload), { upperPose: "BackCuffs", lockEnabled: false });
  h.respondTo(fourth.requestId, {
    command: "positionController.set", status: "timeout",
    error: { code: "TIMEOUT", message: "No response before the request timed out." }
  });
  assert.match(h.statuses[h.statuses.length - 1], /No confirmation yet/i);
  assert.equal(h.published.length, 1, "timeout does not publish a fake confirmation");
  h.respondTo(fourth.requestId, {
    command: "positionController.set", status: "ok",
    result: miniSnapshot({ revision: 6, upperPose: "BackCuffs", lowerPose: "Kneel" })
  });
  assert.equal(h.published.length, 2,
    "late confirmation for the timed-out latest request still reconciles");
  assert.equal(h.published[1].state.upperPose, "BackCuffs");

  upper.handlers.onChange("Yoked");
  const fifth = h.sent[h.sent.length - 1];
  assert.deepEqual(plain(fifth.payload), { upperPose: "Yoked", lockEnabled: false });
  h.respondTo(fifth.requestId, {
    command: "positionController.set", status: "timeout",
    error: { code: "TIMEOUT", message: "No response before the request timed out." }
  });
  assert.match(h.statuses[h.statuses.length - 1], /No confirmation yet/i);
  upper.handlers.onChange("Yoked");
  const retry = h.sent[h.sent.length - 1];
  assert.notEqual(retry.requestId, fifth.requestId,
    "timed-out mini request does not block a fresh retry");
  assert.deepEqual(plain(retry.payload), { upperPose: "Yoked", lockEnabled: false });
  h.respondTo(fifth.requestId, {
    command: "positionController.set", status: "ok",
    result: miniSnapshot({ revision: 7, upperPose: "Yoked", lowerPose: "Kneel" })
  });
  assert.equal(h.published.length, 2,
    "late confirmation for the timed-out request is ignored after a newer intent");
  h.respondTo(retry.requestId, {
    command: "positionController.set", status: "ok",
    result: miniSnapshot({ revision: 8, upperPose: "Yoked", lowerPose: "Kneel" })
  });
  assert.equal(h.published.length, 3);
  assert.equal(h.published[2].state.upperPose, "Yoked");

  lock.handlers.onChange(true);
  const lockRequest = h.sent[h.sent.length - 1];
  assert.deepEqual(plain(lockRequest.payload), { lockEnabled: true });
  lower.handlers.onChange("LegsClosed");
  const lockedLower = h.sent[h.sent.length - 1];
  assert.deepEqual(plain(lockedLower.payload), { lowerPose: "LegsClosed", lockEnabled: true },
    "mini pose change carries the pending lock intent");
  upper.handlers.onChange("BackCuffs");
  const lockedUpper = h.sent[h.sent.length - 1];
  assert.deepEqual(plain(lockedUpper.payload), { upperPose: "BackCuffs", lockEnabled: true },
    "second rapid mini pose keeps the carried lock intent");
  h.respondTo(lockRequest.requestId, {
    command: "positionController.set", status: "ok",
    result: miniSnapshot({
      revision: 9, upperPose: "Yoked", lowerPose: "Kneel",
      lockEnabled: true, lockState: "active"
    })
  });
  assert.equal(h.published.length, 3, "superseded mini lock confirmation is ignored");
  h.respondTo(lockedLower.requestId, {
    command: "positionController.set", status: "ok",
    result: miniSnapshot({
      revision: 10, upperPose: "Yoked", lowerPose: "LegsClosed",
      lockEnabled: true, lockState: "active"
    })
  });
  assert.equal(h.published.length, 3, "superseded mini lower confirmation is ignored");
  h.respondTo(lockedUpper.requestId, {
    command: "positionController.set", status: "ok",
    result: miniSnapshot({
      revision: 11, upperPose: "BackCuffs", lowerPose: "LegsClosed",
      lockEnabled: true, lockState: "active"
    })
  });
  assert.equal(h.published.length, 4);
  assert.equal(h.published[3].state.lockEnabled, true);
  assert.equal(h.published[3].state.upperPose, "BackCuffs");
  assert.equal(h.published[3].state.lowerPose, "LegsClosed");
  h.cleanup();
});
