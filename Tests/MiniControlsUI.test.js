"use strict";

// UI and CSS coverage for the Universal Pinned Mini Controls window layer.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const root = path.resolve(__dirname, "..");
const read = relative => fs.readFileSync(path.join(root, relative), "utf8");
const uiSource = read("Features/Mini-Controls-UI.js");
const silentConsole = { info() {}, warn() {}, error() {}, log() {} };

function createDom() {
  const doc = {
    head: null,
    body: null,
    activeElement: null,
    createElement(tag) { return new FakeElement(tag, doc); },
    createElementNS(ns, tag) { return new FakeElement(tag, doc, ns); },
    getElementById(id) {
      const find = node => {
        if (!node) return null;
        if (node.id === id) return node;
        for (const child of node.children || []) {
          const hit = find(child);
          if (hit) return hit;
        }
        return null;
      };
      return find(doc.head) || find(doc.body);
    }
  };
  doc.head = new FakeElement("head", doc);
  doc.body = new FakeElement("body", doc);
  return doc;
}

class FakeElement {
  constructor(tag, doc, ns) {
    this.tagName = String(tag).toUpperCase();
    this.namespaceURI = ns || null;
    this.ownerDocument = doc;
    this.children = [];
    this.parentNode = null;
    this.attributes = new Map();
    this.listeners = new Map();
    this.style = { setProperty(name, value) { this[name] = value; } };
    this.dataset = {};
    this.id = "";
    this.className = "";
    this.textContent = "";
    this.hidden = false;
    this.disabled = false;
    this.value = "";
    this.checked = false;
    this.selectedIndex = -1;
    const self = this;
    this.classList = {
      add(...names) {
        const list = String(self.className || "").split(/\s+/).filter(Boolean);
        for (const name of names) if (!list.includes(name)) list.push(name);
        self.className = list.join(" ");
      },
      remove(...names) {
        const list = String(self.className || "").split(/\s+/).filter(Boolean).filter(name => !names.includes(name));
        self.className = list.join(" ");
      },
      contains(name) {
        return String(self.className || "").split(/\s+/).includes(name);
      },
      toggle(name, force) {
        const on = force === undefined ? !this.contains(name) : force === true;
        if (on) this.add(name); else this.remove(name);
        return on;
      }
    };
  }
  setAttribute(name, value) {
    this.attributes.set(String(name), String(value));
    if (name === "id") this.id = String(value);
    if (name === "class") this.className = String(value);
  }
  getAttribute(name) {
    return this.attributes.has(String(name)) ? this.attributes.get(String(name)) : null;
  }
  removeAttribute(name) { this.attributes.delete(String(name)); }
  addEventListener(type, fn) {
    const list = this.listeners.get(type) || [];
    list.push(fn);
    this.listeners.set(type, list);
  }
  removeEventListener(type, fn) {
    const list = this.listeners.get(type) || [];
    this.listeners.set(type, list.filter(item => item !== fn));
  }
  listenerCount(type) { return (this.listeners.get(type) || []).length; }
  emit(type, extra) {
    const event = {
      type,
      target: this,
      currentTarget: this,
      defaultPrevented: false,
      preventDefault() { this.defaultPrevented = true; },
      stopPropagation() {},
      ...(extra || {})
    };
    for (const fn of [...(this.listeners.get(type) || [])]) fn(event);
    return event;
  }
  click() { this.emit("click"); }
  focus() {
    if (this.ownerDocument) this.ownerDocument.activeElement = this;
    this.emit("focusin");
  }
  blur() {
    if (this.ownerDocument && this.ownerDocument.activeElement === this) {
      this.ownerDocument.activeElement = null;
    }
    this.emit("blur");
  }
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
    node.parentNode = null;
    return node;
  }
  remove() {
    if (this.parentNode) this.parentNode.removeChild(this);
  }
}

function createUiEnv() {
  const document = createDom();
  const window = { document, console: silentConsole };
  window.window = window;
  const context = vm.createContext({ window, document, console: silentConsole });
  vm.runInContext(uiSource, context, { filename: "Features/Mini-Controls-UI.js" });
  return { window, document, ui: window.PuppetClientMiniUI };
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

test("window layer, style and accessible window structure live and clean up", () => {
  const { document, ui } = createUiEnv();
  assert.equal(ui.STYLE_ID, "pc-mini-style");
  assert.ok(ui.ensureStyle());
  assert.ok(ui.ensureStyle());
  assert.equal(byClass(document.head, "pc-mini-style").length, 0);
  const styles = findAll(document.head, el => el.id === "pc-mini-style");
  assert.equal(styles.length, 1, "style node is created once");
  assert.match(styles[0].textContent, /#pc-mini-layer/);

  const layer = ui.createLayer();
  assert.equal(layer.id, "pc-mini-layer");
  assert.equal(layer.className, "pc-mini-layer");
  assert.equal(ui.createLayer(), layer, "layer is reused");
  assert.equal(findAll(document.body, el => el.id === "pc-mini-layer").length, 1);

  let unpinned = 0;
  let opened = 0;
  let focused = 0;
  const win = ui.createWindow({
    id: "demo",
    title: "Demo",
    subtitle: "Quick access",
    width: 999,
    onUnpin() { unpinned += 1; },
    onOpenFull() { opened += 1; },
    onFocus() { focused += 1; }
  });
  layer.appendChild(win.root);
  assert.equal(win.root.tagName, "SECTION");
  assert.equal(win.root.getAttribute("role"), "region");
  assert.equal(win.root.getAttribute("tabindex"), "-1");
  assert.equal(win.root.dataset.control, "demo");
  assert.equal(win.root.getAttribute("aria-label"), "Demo quick controls");
  assert.equal(win.root.style.width, "280px", "width clamps to the maximum");
  assert.equal(win.header.className, "pc-mini-header");
  assert.equal(win.handle.className, "pc-mini-handle");
  assert.equal(win.handle.getAttribute("data-pc-mini-drag"), "");
  assert.ok(byClass(win.handle, "pc-mini-grip").length === 1);
  assert.ok(byClass(win.handle, "pc-mini-title").length === 1);
  assert.equal(win.titleEl.textContent, "Demo");
  assert.equal(win.subtitleEl.textContent, "Quick access");
  assert.equal(win.subtitleEl.hidden, false);
  assert.equal(win.actions.className, "pc-mini-actions");
  assert.equal(win.handle.children.includes(win.actions), false, "actions stay outside the drag handle");
  assert.equal(win.openButton.className, "pc-mini-action pc-mini-open");
  assert.equal(win.openButton.getAttribute("title"), "Open full controls");
  assert.equal(win.openButton.getAttribute("aria-label"), "Open Demo in full controls");
  assert.equal(win.unpinButton.className, "pc-mini-action pc-mini-unpin");
  assert.equal(win.unpinButton.getAttribute("title"), "Unpin quick controls");
  assert.equal(win.unpinButton.getAttribute("aria-label"), "Unpin Demo");
  assert.equal(win.status.className, "pc-mini-status");
  assert.equal(win.status.getAttribute("aria-live"), "polite");
  assert.equal(win.status.hidden, true);
  assert.equal(win.body.className, "pc-mini-body");

  win.openButton.click();
  win.unpinButton.click();
  win.root.emit("pointerdown");
  win.root.emit("focusin");
  assert.equal(opened, 1);
  assert.equal(unpinned, 1);
  assert.equal(focused, 2);

  win.setTitle("Renamed");
  assert.equal(win.titleEl.textContent, "Renamed");
  assert.equal(win.root.getAttribute("aria-label"), "Renamed quick controls");
  assert.equal(win.openButton.getAttribute("aria-label"), "Open Renamed in full controls");
  assert.equal(win.unpinButton.getAttribute("aria-label"), "Unpin Renamed");
  win.setSubtitle("");
  assert.equal(win.subtitleEl.hidden, true);
  win.setStatus("Saved");
  assert.equal(win.status.textContent, "Saved");
  assert.equal(win.status.hidden, false);
  win.setStatus("");
  assert.equal(win.status.hidden, true);

  const small = ui.createWindow({ id: "small", title: "Small", width: 50 });
  assert.equal(small.root.style.width, "200px", "width clamps to the minimum");
  const standard = ui.createWindow({ id: "standard", title: "Standard" });
  assert.equal(standard.root.style.width, "232px", "default width stays compact");
  small.destroy();
  standard.destroy();

  win.destroy();
  assert.equal(win.root.listenerCount("pointerdown"), 0);
  assert.equal(win.root.listenerCount("focusin"), 0);
  assert.equal(win.openButton.listenerCount("click"), 0);
  assert.equal(win.unpinButton.listenerCount("click"), 0);
  assert.equal(layer.children.includes(win.root), false);
  win.openButton.click();
  assert.equal(opened, 1, "destroyed window ignores clicks");
  win.destroy();

  ui.destroyLayer(layer);
  assert.equal(document.getElementById("pc-mini-layer"), null);
  ui.releaseStyle();
  assert.equal(document.getElementById("pc-mini-style"), null);
});

test("declarative widgets emit values, reflect updates and clean up listeners", () => {
  const { document, ui } = createUiEnv();

  const toggles = [];
  const toggle = ui.createWidget(
    { type: "toggle", label: "Enabled", description: "Turns it on" },
    { onChange: value => toggles.push(value) }
  );
  assert.equal(toggle.element.className, "pc-mini-widget pc-mini-toggle-row");
  const toggleInput = byClass(toggle.element, "pc-mini-toggle")[0];
  assert.equal(toggleInput.getAttribute("role"), "switch");
  assert.equal(toggleInput.getAttribute("aria-label"), "Enabled");
  toggle.update(true, false);
  assert.equal(toggleInput.checked, true);
  assert.equal(toggleInput.disabled, false);
  toggleInput.checked = false;
  toggleInput.emit("change");
  assert.deepEqual(toggles, [false]);
  toggle.update(false, true);
  assert.equal(toggleInput.disabled, true);
  toggleInput.checked = true;
  toggleInput.emit("change");
  assert.deepEqual(toggles, [false, true], "disabled state is visual; manager blocks changes");
  toggle.destroy();
  assert.equal(toggleInput.listenerCount("change"), 0);

  const rangeInputs = [];
  const rangeChanges = [];
  const range = ui.createWidget(
    {
      type: "range", label: "Intensity", min: 0, max: 100, step: 5,
      format: value => Math.round(value) + "%"
    },
    { onInput: value => rangeInputs.push(value), onChange: value => rangeChanges.push(value) }
  );
  const rangeInput = byClass(range.element, "pc-mini-range")[0];
  const rangeValue = byClass(range.element, "pc-mini-value")[0];
  range.update(40, false);
  assert.equal(rangeInput.value, "40");
  assert.equal(rangeValue.textContent, "40%");
  assert.equal(rangeInput.style["--pc-mini-fill"], "40.0%");
  rangeInput.value = "75";
  rangeInput.emit("input");
  assert.deepEqual(rangeInputs, [75]);
  assert.equal(rangeValue.textContent, "75%");
  rangeInput.emit("change");
  assert.deepEqual(rangeChanges, [75]);
  range.update(10, true);
  assert.equal(rangeInput.disabled, true);
  assert.equal(rangeValue.textContent, "10%");
  range.destroy();
  assert.equal(rangeInput.listenerCount("input"), 0);
  assert.equal(rangeInput.listenerCount("change"), 0);

  const selectChanges = [];
  const select = ui.createWidget(
    { type: "select", label: "Mode", options: [
      { value: "fixed", label: "Fixed" },
      { value: 2, label: "Numbered" }
    ] },
    { onChange: value => selectChanges.push(value) }
  );
  const selectEl = byClass(select.element, "pc-mini-select")[0];
  assert.equal(selectEl.children.length, 2);
  select.update("fixed", false);
  assert.equal(selectEl.value, "fixed");
  assert.equal(selectEl.selectedIndex, 0);
  selectEl.selectedIndex = 1;
  selectEl.emit("change");
  assert.deepEqual(selectChanges, [2], "select preserves the original value type");
  select.update("fixed", true);
  assert.equal(selectEl.disabled, true);
  select.destroy();
  assert.equal(selectEl.listenerCount("change"), 0);

  const segmentChanges = [];
  const segmented = ui.createWidget(
    { type: "segmented", label: "Mode", options: [
      { value: "a", label: "A" }, { value: "b", label: "B" }
    ] },
    { onChange: value => segmentChanges.push(value) }
  );
  const buttons = byClass(segmented.element, "pc-mini-segment");
  assert.equal(buttons.length, 2);
  segmented.update("b", false);
  assert.equal(buttons[1].getAttribute("aria-pressed"), "true");
  assert.equal(buttons[0].getAttribute("aria-pressed"), "false");
  buttons[0].click();
  assert.deepEqual(segmentChanges, ["a"]);
  segmented.update("a", true);
  buttons[1].click();
  assert.deepEqual(segmentChanges, ["a"], "disabled segments do not fire");
  segmented.destroy();
  assert.equal(buttons[0].listenerCount("click"), 0);

  const numberChanges = [];
  const number = ui.createWidget(
    { type: "number", label: "Limit", min: 1, max: 10, step: 1, unit: "words" },
    { onChange: value => numberChanges.push(value) }
  );
  const numberInput = byClass(number.element, "pc-mini-number")[0];
  assert.equal(byClass(number.element, "pc-mini-unit")[0].textContent, "words");
  number.update(3, false);
  assert.equal(numberInput.value, "3");
  numberInput.value = "99";
  numberInput.emit("change");
  assert.deepEqual(numberChanges, [10], "number clamps to the maximum");
  assert.equal(numberInput.value, "10");
  numberInput.value = "abc";
  numberInput.emit("blur");
  assert.equal(numberInput.value, "10", "invalid number reverts to the last valid value");
  number.update(4, true);
  numberInput.value = "5";
  numberInput.emit("change");
  assert.deepEqual(numberChanges, [10], "disabled number ignores commits");
  number.destroy();
  assert.equal(numberInput.listenerCount("change"), 0);

  const textChanges = [];
  const text = ui.createWidget(
    { type: "text", label: "Sentence", placeholder: "Type here", maxLength: 50 },
    { onChange: value => textChanges.push(value) }
  );
  const textInput = byClass(text.element, "pc-mini-text")[0];
  assert.equal(textInput.tagName, "INPUT");
  assert.equal(textInput.placeholder, "Type here");
  assert.equal(textInput.maxLength, 50);
  text.update("hello", false);
  assert.equal(textInput.value, "hello");
  textInput.value = "world";
  textInput.emit("change");
  assert.deepEqual(textChanges, ["world"]);
  textInput.value = "enter";
  textInput.emit("keydown", { key: "Enter" });
  assert.deepEqual(textChanges, ["world", "enter"], "Enter commits a single-line text field");
  assert.ok(textInput.listenerCount("change") > 0, "listeners are attached before destroy");
  text.destroy();
  assert.equal(textInput.listenerCount("change"), 0);
  assert.equal(textInput.listenerCount("blur"), 0);
  assert.equal(textInput.listenerCount("keydown"), 0);

  const multiline = ui.createWidget(
    { type: "text", label: "Notes", multiline: true },
    { onChange() {} }
  );
  const area = byClass(multiline.element, "pc-mini-text")[0];
  assert.equal(area.tagName, "TEXTAREA");
  area.value = "line one";
  const before = area.value;
  area.emit("keydown", { key: "Enter" });
  assert.equal(area.value, before, "multiline fields do not commit on Enter");
  multiline.destroy();

  let clicks = 0;
  const button = ui.createWidget(
    { type: "button", label: "Apply", variant: "primary", title: "Apply changes" },
    { onClick: () => { clicks += 1; } }
  );
  assert.equal(button.element.tagName, "BUTTON");
  assert.equal(button.element.className, "pc-mini-widget pc-mini-button pc-mini-button--primary");
  assert.equal(button.element.getAttribute("title"), "Apply changes");
  button.element.click();
  assert.equal(clicks, 1);
  button.update(null, true);
  button.element.click();
  assert.equal(clicks, 1, "disabled buttons do not fire");
  button.destroy();
  assert.equal(button.element.listenerCount("click"), 0);

  const ghost = ui.createWidget({ type: "button", label: "Clear", variant: "ghost" }, { onClick() {} });
  assert.equal(ghost.element.className, "pc-mini-widget pc-mini-button pc-mini-button--ghost");
  ghost.destroy();

  // A focused input must not be overwritten by an external update.
  const focusChanges = [];
  const focusWidget = ui.createWidget({ type: "text", label: "Name" }, { onChange: v => focusChanges.push(v) });
  const focusInput = byClass(focusWidget.element, "pc-mini-text")[0];
  focusWidget.update("first", false);
  focusInput.focus();
  focusWidget.update("external", false);
  assert.equal(focusInput.value, "first", "focused input keeps the user's text");
  document.activeElement = null;
  focusWidget.update("external", false);
  assert.equal(focusInput.value, "external", "unfocused input accepts updates");
  focusWidget.destroy();

  const fallback = ui.createWidget({ type: "unknown" }, {});
  assert.equal(fallback.element.className, "pc-mini-widget");
  fallback.destroy();
  assert.equal(focusChanges.length, 0);
});

test("mini UI source uses safe DOM APIs, scoped CSS and no semantic status colours", () => {
  assert.equal(/\binnerHTML\b/.test(uiSource), false, "UI never assigns innerHTML");
  assert.equal(/\beval\s*\(/.test(uiSource), false);
  assert.equal(uiSource.includes("new Function"), false);
  const cssMatch = uiSource.match(/const CSS = `([\s\S]*?)`;/);
  assert.ok(cssMatch, "CSS template is present");
  const css = cssMatch[1];
  assert.match(css, /#pc-mini-layer \.pc-mini-window/);
  assert.match(css, /prefers-reduced-motion:\s*reduce/);
  assert.match(css, /focus-visible/);
  assert.equal(/#[0-9a-fA-F]{3,8}\b/.test(css), false, "colours come from shared tokens, not hardcoded hex");
  assert.equal(/--pc-(success|warning|danger|info)\b/.test(css), false,
    "mini windows avoid semantic green/orange/red status tokens");
  assert.equal(/\b(green|orange|red|yellow)\b/i.test(css), false, "no generic status colour names");

  // Walk CSS blocks and require every style selector to be scoped under the layer.
  const violations = [];
  let buffer = "";
  let depth = 0;
  for (const ch of css) {
    if (ch === "{") {
      const selector = buffer.trim();
      if (!selector.startsWith("@") && !selector.split(",").every(part => part.trim().startsWith("#pc-mini-layer"))) {
        violations.push(selector);
      }
      buffer = "";
      depth += 1;
    } else if (ch === "}") {
      buffer = "";
      depth -= 1;
    } else {
      buffer += ch;
    }
  }
  assert.deepEqual(violations, [], "all CSS selectors are scoped to #pc-mini-layer");
  assert.equal(depth, 0);
});
