/* Puppet Client shared input-hook helpers.
 * Pure, dependency-free helpers shared by Key Confusion and Input Delay so both
 * features use the same supported key list, safety filtering and synthetic
 * event markers. No game state, no storage and no network access.
 */
(() => {
  "use strict";

  const ROOT = typeof window !== "undefined" ? window : globalThis;
  if (ROOT.PuppetClientInputShared) return;

  const SUPPORTED_KEYS = Object.freeze([
    Object.freeze({ code: "ArrowUp", key: "ArrowUp", keyCode: 38, label: "Up arrow", action: "Move up" }),
    Object.freeze({ code: "ArrowDown", key: "ArrowDown", keyCode: 40, label: "Down arrow", action: "Move down" }),
    Object.freeze({ code: "ArrowLeft", key: "ArrowLeft", keyCode: 37, label: "Left arrow", action: "Move left" }),
    Object.freeze({ code: "ArrowRight", key: "ArrowRight", keyCode: 39, label: "Right arrow", action: "Move right" }),
    Object.freeze({ code: "KeyW", key: "w", keyCode: 87, label: "W", action: "Move up (W)" }),
    Object.freeze({ code: "KeyA", key: "a", keyCode: 65, label: "A", action: "Move left (A)" }),
    Object.freeze({ code: "KeyS", key: "s", keyCode: 83, label: "S", action: "Move down (S)" }),
    Object.freeze({ code: "KeyD", key: "d", keyCode: 68, label: "D", action: "Move right (D)" })
  ]);
  const SUPPORTED_KEY_CODES = Object.freeze(SUPPORTED_KEYS.map(item => item.code));
  const KEY_BY_CODE = new Map(SUPPORTED_KEYS.map(item => [item.code, item]));

  const KEY_ALIASES = Object.freeze({
    ArrowUp: "ArrowUp",
    Up: "ArrowUp",
    ArrowDown: "ArrowDown",
    Down: "ArrowDown",
    ArrowLeft: "ArrowLeft",
    Left: "ArrowLeft",
    ArrowRight: "ArrowRight",
    Right: "ArrowRight",
    w: "KeyW", W: "KeyW", KeyW: "KeyW",
    a: "KeyA", A: "KeyA", KeyA: "KeyA",
    s: "KeyS", S: "KeyS", KeyS: "KeyS",
    d: "KeyD", D: "KeyD", KeyD: "KeyD"
  });

  const SAFETY_KEYS = Object.freeze([
    "Escape", "Tab", "Enter", "NumpadEnter", "F5", "F12", "ContextMenu",
    "Control", "Alt", "Meta", "Shift", "CapsLock", "Dead", "Process"
  ]);
  const EDITABLE_TAGS = Object.freeze(["INPUT", "TEXTAREA", "SELECT", "OPTION"]);
  const INTERACTIVE_TAGS = Object.freeze(["BUTTON", "A", "SUMMARY", "LABEL", "INPUT", "TEXTAREA", "SELECT", "OPTION"]);
  const PC_UI_IDS = Object.freeze([
    "pc-puppeteer", "pc-bubble", "pc-type-overlay", "pc-orgasm-popup", "pc-tether-popup"
  ]);
  const PC_UI_CLASSES = Object.freeze([
    "pc-tether-popup", "pc-error-badge", "pc-orgasm-popup", "pc-feature"
  ]);

  const syntheticEvents = typeof WeakSet === "function" ? new WeakSet() : null;

  function isObject(value) {
    return !!value && (typeof value === "object" || typeof value === "function");
  }

  function normalizeCode(value) {
    if (isObject(value)) {
      return normalizeCode(value.code) || normalizeCode(value.key);
    }
    if (typeof value !== "string") return null;
    const raw = value.trim();
    if (!raw) return null;
    if (KEY_BY_CODE.has(raw)) return raw;
    const alias = KEY_ALIASES[raw];
    if (alias && KEY_BY_CODE.has(alias)) return alias;
    if (raw.length === 1) {
      const lower = raw.toLowerCase();
      const derived = "Key" + lower.toUpperCase();
      if (KEY_BY_CODE.has(derived)) return derived;
    }
    return null;
  }

  function codeForEvent(event) {
    if (!isObject(event)) return null;
    const fromCode = normalizeCode(event.code);
    if (fromCode) return fromCode;
    if (typeof event.key === "string") {
      const fromKey = normalizeCode(event.key);
      if (fromKey) return fromKey;
    }
    return null;
  }

  function keyDescriptor(value) {
    const code = normalizeCode(value);
    if (!code) return null;
    return KEY_BY_CODE.get(code) || null;
  }

  function isSupportedKey(value) {
    return !!keyDescriptor(value);
  }

  function tagOf(node) {
    return String(node && node.tagName || "").toUpperCase();
  }

  function idOf(node) {
    if (!node) return "";
    try {
      if (typeof node.id === "string" && node.id) return node.id;
      if (typeof node.getAttribute === "function") return String(node.getAttribute("id") || "");
    } catch {}
    return "";
  }

  function attrOf(node, name) {
    if (!node) return null;
    try {
      if (typeof node.getAttribute === "function") {
        const value = node.getAttribute(name);
        return value === undefined ? null : value;
      }
    } catch {}
    return null;
  }

  function classTextOf(node) {
    if (!node) return "";
    try {
      if (typeof node.className === "string") return node.className;
      if (node.classList && typeof node.classList.contains === "function") {
        return Array.from(node.classList).join(" ");
      }
    } catch {}
    return "";
  }

  function classesOf(node) {
    return classTextOf(node).split(/\s+/).filter(Boolean);
  }

  function matchesAnyClass(node, classes) {
    if (!node) return false;
    const found = classesOf(node);
    return classes.some(name => found.includes(name));
  }

  function parentOf(node) {
    if (!node) return null;
    try {
      if (node.parentNode) return node.parentNode;
      if (node.parentElement) return node.parentElement;
    } catch {}
    return null;
  }

  function walkAncestors(node, visit) {
    let current = node;
    let guard = 0;
    while (current && guard < 200) {
      if (visit(current) === true) return true;
      current = parentOf(current);
      guard += 1;
    }
    return false;
  }

  function isContentEditableNode(node) {
    if (!node) return false;
    try {
      if (node.isContentEditable === true) return true;
      const value = attrOf(node, "contenteditable");
      if (value === "" || (typeof value === "string" && value.toLowerCase() === "true")) return true;
    } catch {}
    return false;
  }

  function isEditableTarget(target) {
    if (!isObject(target)) return false;
    return walkAncestors(target, node => {
      const tag = tagOf(node);
      if (EDITABLE_TAGS.includes(tag)) return true;
      if (idOf(node) === "InputChat") return true;
      if (isContentEditableNode(node)) return true;
      const role = String(attrOf(node, "role") || "").toLowerCase();
      if (role === "textbox" || role === "searchbox" || role === "combobox") return true;
      return false;
    });
  }

  function isInteractiveTarget(target) {
    if (!isObject(target)) return false;
    return walkAncestors(target, node => {
      const tag = tagOf(node);
      if (INTERACTIVE_TAGS.includes(tag)) return true;
      const role = String(attrOf(node, "role") || "").toLowerCase();
      if (role === "button" || role === "link" || role === "checkbox" ||
          role === "menuitem" || role === "menuitemcheckbox" || role === "menuitemradio" ||
          role === "option" || role === "tab" || role === "slider" || role === "radio" ||
          role === "switch" || role === "treeitem") return true;
      if (typeof node.disabled === "boolean" && node.disabled === true) return true;
      return false;
    });
  }

  function isPcUiTarget(target) {
    if (!isObject(target)) return false;
    return walkAncestors(target, node => {
      const id = idOf(node);
      if (id && (id.startsWith("pc-") || PC_UI_IDS.includes(id))) return true;
      if (matchesAnyClass(node, PC_UI_CLASSES)) return true;
      if (attrOf(node, "data-pc-safety") !== null) return true;
      if (attrOf(node, "data-pc-no-input-effect") !== null) return true;
      if (attrOf(node, "data-pc-no-key-confusion") !== null) return true;
      if (attrOf(node, "data-pc-no-input-delay") !== null) return true;
      return false;
    });
  }

  function isGameAreaTarget(target) {
    if (!isObject(target)) return false;
    if (isEditableTarget(target) || isPcUiTarget(target) || isInteractiveTarget(target)) return false;
    return walkAncestors(target, node => {
      if (tagOf(node) === "CANVAS") return true;
      const id = idOf(node);
      if (id === "MainCanvas" || id === "room") return true;
      return false;
    });
  }

  function isSafetyKeyEvent(event) {
    if (!isObject(event)) return true;
    if (event.ctrlKey === true || event.metaKey === true || event.altKey === true) return true;
    if (event.isComposing === true || Number(event.keyCode) === 229) return true;
    const key = typeof event.key === "string" ? event.key : "";
    const code = typeof event.code === "string" ? event.code : "";
    if (SAFETY_KEYS.includes(key) || SAFETY_KEYS.includes(code)) return true;
    if (code.startsWith("NumpadEnter")) return true;
    return false;
  }

  function isSyntheticEvent(event) {
    if (!isObject(event)) return false;
    if (syntheticEvents && syntheticEvents.has(event)) return true;
    try {
      if (event.__pcInputSynthetic === true) return true;
    } catch {}
    try {
      if (event.__pcInputSynthetic) return true;
    } catch {}
    return false;
  }

  function markSynthetic(event) {
    if (!isObject(event)) return event;
    if (syntheticEvents) {
      try { syntheticEvents.add(event); } catch {}
    }
    try {
      if (typeof Object.defineProperty === "function") {
        Object.defineProperty(event, "__pcInputSynthetic", {
          value: true, enumerable: false, configurable: true
        });
      } else {
        event.__pcInputSynthetic = true;
      }
    } catch {}
    try {
      if (event.__pcInputSynthetic !== true) event.__pcInputSynthetic = true;
    } catch {}
    return event;
  }

  function shouldPassThrough(event, options) {
    if (!isObject(event)) return true;
    if (isSyntheticEvent(event)) return true;
    if (event.defaultPrevented === true) return true;
    const opts = isObject(options) ? options : {};
    const target = event.target || null;
    if (isPcUiTarget(target)) return true;
    if (opts.mouse === true) {
      const button = event.button === undefined ? 0 : Number(event.button);
      if (button !== 0) return true;
      if (event.ctrlKey === true || event.metaKey === true || event.altKey === true || event.shiftKey === true) return true;
      if (!isGameAreaTarget(target)) return true;
      if (event.isComposing === true) return true;
      return false;
    }
    if (isEditableTarget(target)) return true;
    // Keyboard events aimed at interactive/ARIA widgets (buttons, links, tabs,
    // menus, sliders, etc.) keep their normal browser/game UI behaviour.
    if (isInteractiveTarget(target)) return true;
    if (isSafetyKeyEvent(event)) return true;
    if (opts.keyboard === false) return true;
    return !codeForEvent(event);
  }

  function safeDefine(node, name, value) {
    if (!node) return;
    try {
      Object.defineProperty(node, name, {
        value, enumerable: true, configurable: true, writable: true
      });
    } catch {
      try { node[name] = value; } catch {}
    }
  }

  function eventDocument() {
    try {
      if (ROOT.document) return ROOT.document;
    } catch {}
    return typeof document !== "undefined" ? document : null;
  }

  function fallbackEvent(type, init) {
    const base = {
      type,
      key: init ? init.key : "",
      code: init ? init.code : "",
      bubbles: true,
      cancelable: true,
      repeat: init ? init.repeat === true : false,
      shiftKey: init ? init.shiftKey === true : false,
      ctrlKey: init ? init.ctrlKey === true : false,
      altKey: init ? init.altKey === true : false,
      metaKey: init ? init.metaKey === true : false,
      isTrusted: false,
      defaultPrevented: false,
      preventDefault() { this.defaultPrevented = true; },
      stopPropagation() {},
      stopImmediatePropagation() {}
    };
    return base;
  }

  function createKeyboardEvent(type, descriptorOrCode, source) {
    const desc = keyDescriptor(descriptorOrCode);
    if (!desc) return null;
    const eventType = type === "keyup" ? "keyup" : "keydown";
    const src = isObject(source) ? source : {};
    const shift = src.shiftKey === true;
    const key = desc.key.length === 1 && shift ? desc.key.toUpperCase() : desc.key;
    const init = {
      key,
      code: desc.code,
      bubbles: true,
      cancelable: true,
      composed: true,
      repeat: src.repeat === true,
      shiftKey: shift,
      ctrlKey: src.ctrlKey === true,
      altKey: src.altKey === true,
      metaKey: src.metaKey === true
    };
    let event = null;
    try {
      const Ctor = ROOT.KeyboardEvent || (typeof KeyboardEvent !== "undefined" ? KeyboardEvent : null);
      if (Ctor) event = new Ctor(eventType, init);
    } catch {
      event = null;
    }
    if (!event) {
      const doc = eventDocument();
      if (doc && typeof doc.createEvent === "function") {
        try {
          event = doc.createEvent("Event");
          if (event && typeof event.initEvent === "function") {
            event.initEvent(eventType, true, true);
          }
          if (event) {
            for (const keyName of Object.keys(init)) safeDefine(event, keyName, init[keyName]);
            safeDefine(event, "isTrusted", false);
            event.preventDefault = function () { this.defaultPrevented = true; };
            event.stopPropagation = function () {};
            event.stopImmediatePropagation = function () {};
          }
        } catch {
          event = null;
        }
      }
    }
    if (!event) event = fallbackEvent(eventType, init);
    try { if (!event.key) safeDefine(event, "key", key); } catch {}
    try { if (!event.code) safeDefine(event, "code", desc.code); } catch {}
    safeDefine(event, "keyCode", desc.keyCode);
    safeDefine(event, "which", desc.keyCode);
    markSynthetic(event);
    return event;
  }

  function createClickEvent(source) {
    const src = isObject(source) ? source : {};
    const init = {
      bubbles: true,
      cancelable: true,
      composed: true,
      detail: Number.isFinite(Number(src.detail)) ? Number(src.detail) : 1,
      clientX: Number.isFinite(Number(src.clientX)) ? Number(src.clientX) : 0,
      clientY: Number.isFinite(Number(src.clientY)) ? Number(src.clientY) : 0,
      screenX: Number.isFinite(Number(src.screenX)) ? Number(src.screenX) : 0,
      screenY: Number.isFinite(Number(src.screenY)) ? Number(src.screenY) : 0,
      button: 0,
      buttons: 0,
      ctrlKey: src.ctrlKey === true,
      shiftKey: src.shiftKey === true,
      altKey: src.altKey === true,
      metaKey: src.metaKey === true
    };
    let event = null;
    try {
      const Ctor = ROOT.MouseEvent || (typeof MouseEvent !== "undefined" ? MouseEvent : null);
      if (Ctor) event = new Ctor("click", init);
    } catch {
      event = null;
    }
    if (!event) {
      const doc = eventDocument();
      if (doc && typeof doc.createEvent === "function") {
        try {
          event = doc.createEvent("Event");
          if (event && typeof event.initEvent === "function") {
            event.initEvent("click", true, true);
          }
          if (event) {
            for (const keyName of Object.keys(init)) safeDefine(event, keyName, init[keyName]);
            safeDefine(event, "isTrusted", false);
            event.preventDefault = function () { this.defaultPrevented = true; };
            event.stopPropagation = function () {};
            event.stopImmediatePropagation = function () {};
          }
        } catch {
          event = null;
        }
      }
    }
    if (!event) event = fallbackEvent("click", init);
    markSynthetic(event);
    return event;
  }

  function dispatchEventTo(target, event) {
    if (!isObject(event)) return false;
    let node = target;
    if (!isObject(node) || typeof node.dispatchEvent !== "function") {
      const doc = eventDocument();
      node = doc && (doc.documentElement || doc.body || doc);
      if (!node || typeof node.dispatchEvent !== "function") {
        node = ROOT && typeof ROOT.dispatchEvent === "function" ? ROOT : null;
      }
    }
    if (!node || typeof node.dispatchEvent !== "function") return false;
    try {
      node.dispatchEvent(event);
      return true;
    } catch {
      return false;
    }
  }

  function formatDelay(value) {
    const ms = Math.max(0, Math.round(Number.isFinite(Number(value)) ? Number(value) : 0));
    if (ms === 0) return "No delay (0 ms)";
    if (ms >= 1000) {
      const seconds = (ms / 1000).toFixed(2).replace(/\.?0+$/, "");
      return ms + " ms (" + seconds + " s)";
    }
    const seconds = (ms / 1000).toFixed(2);
    return ms + " ms (" + seconds + " s)";
  }

  ROOT.PuppetClientInputShared = Object.freeze({
    SUPPORTED_KEYS,
    SUPPORTED_KEY_CODES,
    normalizeCode,
    keyDescriptor,
    isSupportedKey,
    codeForEvent,
    isEditableTarget,
    isInteractiveTarget,
    isPcUiTarget,
    isGameAreaTarget,
    isSafetyKeyEvent,
    isSyntheticEvent,
    markSynthetic,
    shouldPassThrough,
    createKeyboardEvent,
    createClickEvent,
    dispatchEventTo,
    formatDelay
  });

  console.info("[Puppet Client Input Shared] Shared input-hook helpers ready.");
})();
