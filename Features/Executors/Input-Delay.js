/* Puppet Client Input Delay executor: delays supported movement keys and
 * primary game-area clicks on the Puppet side. Capture-phase listeners only
 * intercept supported inputs; chat typing, Puppet Client UI, Escape, modified
 * shortcuts and safety elements always pass through immediately. Pending work
 * is bounded and cancelled on disable, configuration change, blur, hidden tab,
 * page hide, offline/disconnect, unmount and reconnect.
 */
(() => {
  "use strict";

  const ROOT = window;
  const FEATURES = ROOT.PuppetClientPuppetFeatures || null;
  const SHARED = ROOT.PuppetClientInputDelayShared || null;
  const INPUT = ROOT.PuppetClientInputShared || null;

  if (!FEATURES) {
    console.error("[Puppet Client Input Delay] Puppet composer unavailable.");
    return;
  }
  if (!SHARED || typeof SHARED.inputDelayDefaults !== "function" ||
      typeof SHARED.normaliseInputDelay !== "function" ||
      typeof SHARED.delayForInput !== "function") {
    console.error("[Puppet Client Input Delay] Shared delay model unavailable.");
    return;
  }
  if (!INPUT || typeof INPUT.shouldPassThrough !== "function" ||
      typeof INPUT.createKeyboardEvent !== "function" ||
      typeof INPUT.createClickEvent !== "function" ||
      typeof INPUT.dispatchEventTo !== "function") {
    console.error("[Puppet Client Input Delay] Shared input-hook helpers unavailable.");
    return;
  }

  const MAX_PENDING = 24;
  const doc = ROOT.document || (typeof document !== "undefined" ? document : null);

  const setTimer = typeof ROOT.setTimeout === "function"
    ? (fn, ms) => ROOT.setTimeout(fn, ms)
    : (typeof setTimeout === "function" ? (fn, ms) => setTimeout(fn, ms) : null);
  const clearTimer = typeof ROOT.clearTimeout === "function"
    ? id => ROOT.clearTimeout(id)
    : (typeof clearTimeout === "function" ? id => clearTimeout(id) : null);

  function clone(value) {
    return value == null ? null : JSON.parse(JSON.stringify(value));
  }

  function nowMs() {
    try {
      if (ROOT.performance && typeof ROOT.performance.now === "function") {
        const value = ROOT.performance.now();
        if (Number.isFinite(value)) return value;
      }
    } catch {}
    return Date.now();
  }

  function isOffline() {
    try {
      return !!(ROOT.navigator && ROOT.navigator.onLine === false);
    } catch {
      return false;
    }
  }

  function randomValue() {
    try {
      return typeof Math.random === "function" ? Math.random() : 0.5;
    } catch {
      return 0.5;
    }
  }

  function blockEvent(event) {
    if (!event) return;
    try {
      if (typeof event.preventDefault === "function") event.preventDefault();
    } catch {}
    try {
      if (typeof event.stopImmediatePropagation === "function") event.stopImmediatePropagation();
    } catch {}
    try {
      if (typeof event.stopPropagation === "function") event.stopPropagation();
    } catch {}
  }

  ROOT.PuppetClientPuppetFeatures.registerModule({
    id: "input-delay",

    register(Puppet) {
      if (!setTimer || !clearTimer) {
        throw new Error("Input Delay requires timer support.");
      }

      let state = SHARED.inputDelayDefaults();
      let closed = false;
      let activationStartedAt = nowMs();

      // Bounded pending maps. Each physical key and each mouse click owns at
      // most one scheduled entry; the combined count never exceeds MAX_PENDING.
      const pendingKeys = new Map();
      const pendingClicks = new Map();
      let clickSequence = 0;

      const attachment = { keyboard: false, mouse: false, flush: false };

      function computeDelay() {
        const elapsed = Math.max(0, nowMs() - activationStartedAt);
        return SHARED.delayForInput(state, elapsed, randomValue());
      }

      function dispatchKey(type, entry) {
        const event = INPUT.createKeyboardEvent(type, entry.code, {
          shiftKey: entry.shiftKey,
          repeat: false
        });
        if (!event) return false;
        return INPUT.dispatchEventTo(entry.target, event);
      }

      function releaseEntry(entry, releaseKey) {
        if (!entry) return;
        if (entry.timer !== null) {
          try { clearTimer(entry.timer); } catch {}
          entry.timer = null;
        }
        if (entry.keyupTimer !== null) {
          try { clearTimer(entry.keyupTimer); } catch {}
          entry.keyupTimer = null;
        }
        if (releaseKey && entry.delivered && !entry.released) {
          entry.released = true;
          dispatchKey("keyup", entry);
        }
      }

      function flushKeyboard(releaseKey) {
        for (const entry of [...pendingKeys.values()]) {
          releaseEntry(entry, releaseKey === true);
        }
        pendingKeys.clear();
      }

      function flushMouse() {
        for (const entry of [...pendingClicks.values()]) {
          if (entry.timer !== null) {
            try { clearTimer(entry.timer); } catch {}
            entry.timer = null;
          }
        }
        pendingClicks.clear();
      }

      function flushAll(releaseKeys) {
        flushKeyboard(releaseKeys === true);
        flushMouse();
      }

      // ---- Keyboard handling -------------------------------------------
      function deliverKeyDown(code, entry) {
        entry.timer = null;
        if (pendingKeys.get(code) !== entry) return;
        if (closed || !state.enabled || state.categories.keyboard !== true || isOffline()) {
          pendingKeys.delete(code);
          return;
        }
        entry.delivered = true;
        dispatchKey("keydown", entry);
      }

      function deliverKeyUp(code, entry) {
        entry.keyupTimer = null;
        if (pendingKeys.get(code) !== entry) return;
        pendingKeys.delete(code);
        if (isOffline()) return;
        dispatchKey("keyup", entry);
      }

      function onKeyDown(event) {
        if (closed || !state.enabled || state.categories.keyboard !== true) return;
        if (isOffline()) {
          flushAll(true);
          return;
        }
        if (INPUT.shouldPassThrough(event)) return;
        const code = INPUT.codeForEvent(event);
        const descriptor = code ? INPUT.keyDescriptor(code) : null;
        if (!code || !descriptor) return;

        // Auto-repeat never creates extra queued keydowns. It is swallowed
        // while this physical key already owns a pending or held entry.
        if (event.repeat === true) {
          if (pendingKeys.has(code)) blockEvent(event);
          return;
        }
        if (pendingKeys.has(code)) {
          blockEvent(event);
          return;
        }
        if (pendingKeys.size + pendingClicks.size >= MAX_PENDING) {
          // Queue is full: pass the original event through unmodified.
          return;
        }

        blockEvent(event);
        const entry = {
          code,
          key: descriptor.key,
          target: event.target || null,
          shiftKey: event.shiftKey === true,
          delay: computeDelay(),
          delivered: false,
          released: false,
          keyupPending: false,
          timer: null,
          keyupTimer: null
        };
        pendingKeys.set(code, entry);
        entry.timer = setTimer(() => deliverKeyDown(code, entry), entry.delay);
      }

      function onKeyUp(event) {
        if (closed) return;
        if (INPUT.isSyntheticEvent(event)) return;
        const code = INPUT.codeForEvent(event);
        if (!code) return;
        // Check ownership before the pass-through filters: if focus moved to
        // chat or a panel while a delayed key was held, the physical release
        // must still cancel or release our pending entry and target the
        // original keydown target. Otherwise the key could stick or replay.
        const entry = pendingKeys.get(code);
        if (!entry) return;
        if (!state.enabled || state.categories.keyboard !== true) return;
        blockEvent(event);
        if (isOffline()) {
          releaseEntry(entry, true);
          pendingKeys.delete(code);
          return;
        }
        if (!entry.delivered) {
          // The press was never delivered: cancel it and swallow the release.
          releaseEntry(entry, false);
          pendingKeys.delete(code);
          return;
        }
        if (entry.keyupPending) return;
        entry.keyupPending = true;
        const delay = computeDelay();
        entry.keyupTimer = setTimer(() => deliverKeyUp(code, entry), delay);
      }

      // ---- Mouse handling ----------------------------------------------
      function deliverClick(id) {
        const entry = pendingClicks.get(id);
        if (!entry) return;
        entry.timer = null;
        pendingClicks.delete(id);
        if (closed || !state.enabled || state.categories.mouse !== true || isOffline()) return;
        const event = INPUT.createClickEvent(entry.source);
        if (event) INPUT.dispatchEventTo(entry.target, event);
      }

      function onMouseClick(event) {
        if (closed || !state.enabled || state.categories.mouse !== true) return;
        if (isOffline()) {
          flushAll(true);
          return;
        }
        if (INPUT.shouldPassThrough(event, { mouse: true })) return;
        if (pendingKeys.size + pendingClicks.size >= MAX_PENDING) return;
        blockEvent(event);
        clickSequence += 1;
        const id = clickSequence;
        const delay = computeDelay();
        const source = {
          detail: event.detail,
          clientX: event.clientX,
          clientY: event.clientY,
          screenX: event.screenX,
          screenY: event.screenY,
          ctrlKey: event.ctrlKey === true,
          shiftKey: event.shiftKey === true,
          altKey: event.altKey === true,
          metaKey: event.metaKey === true
        };
        const entry = {
          id,
          target: event.target || null,
          source,
          delay,
          timer: null
        };
        pendingClicks.set(id, entry);
        entry.timer = setTimer(() => deliverClick(id), delay);
      }

      // ---- Safety flush listeners --------------------------------------
      const onWindowBlur = () => {
        if (closed || !state.enabled) return;
        flushAll(true);
      };
      const onVisibilityChange = () => {
        if (closed || !state.enabled) return;
        if (!doc || doc.visibilityState === "hidden") flushAll(true);
      };
      const onPageHide = () => {
        if (closed || !state.enabled) return;
        flushAll(true);
      };
      const onOffline = () => {
        if (closed) return;
        flushAll(true);
      };

      function addWindowListener(type, handler, capture) {
        try {
          if (typeof ROOT.addEventListener === "function") {
            ROOT.addEventListener(type, handler, capture === true);
          }
        } catch {}
      }
      function removeWindowListener(type, handler, capture) {
        try {
          if (typeof ROOT.removeEventListener === "function") {
            ROOT.removeEventListener(type, handler, capture === true);
          }
        } catch {}
      }

      function attachKeyboard() {
        if (attachment.keyboard) return;
        addWindowListener("keydown", onKeyDown, true);
        addWindowListener("keyup", onKeyUp, true);
        attachment.keyboard = true;
      }
      function detachKeyboard() {
        if (!attachment.keyboard) return;
        removeWindowListener("keydown", onKeyDown, true);
        removeWindowListener("keyup", onKeyUp, true);
        attachment.keyboard = false;
      }
      function attachMouse() {
        if (attachment.mouse) return;
        addWindowListener("click", onMouseClick, true);
        attachment.mouse = true;
      }
      function detachMouse() {
        if (!attachment.mouse) return;
        removeWindowListener("click", onMouseClick, true);
        attachment.mouse = false;
      }
      function attachFlush() {
        if (attachment.flush) return;
        addWindowListener("blur", onWindowBlur, false);
        addWindowListener("pagehide", onPageHide, false);
        addWindowListener("offline", onOffline, false);
        try {
          if (doc && typeof doc.addEventListener === "function") {
            doc.addEventListener("visibilitychange", onVisibilityChange);
          }
        } catch {}
        attachment.flush = true;
      }
      function detachFlush() {
        if (!attachment.flush) return;
        removeWindowListener("blur", onWindowBlur, false);
        removeWindowListener("pagehide", onPageHide, false);
        removeWindowListener("offline", onOffline, false);
        try {
          if (doc && typeof doc.removeEventListener === "function") {
            doc.removeEventListener("visibilitychange", onVisibilityChange);
          }
        } catch {}
        attachment.flush = false;
      }

      function syncListeners() {
        const enabled = !closed && state.enabled === true;
        const wantKeyboard = enabled && state.categories.keyboard === true;
        if (wantKeyboard !== attachment.keyboard) {
          if (wantKeyboard) attachKeyboard();
          else {
            flushKeyboard(true);
            detachKeyboard();
          }
        }
        const wantMouse = enabled && state.categories.mouse === true;
        if (wantMouse !== attachment.mouse) {
          if (wantMouse) attachMouse();
          else {
            flushMouse();
            detachMouse();
          }
        }
        if (enabled !== attachment.flush) {
          if (enabled) attachFlush();
          else detachFlush();
        }
      }

      function applyState(next) {
        // Any configuration change cancels scheduled input and releases held
        // synthetic keys so stale delays can never fire under new settings.
        flushAll(true);
        const wasEnabled = state.enabled === true;
        state = next;
        if (state.enabled && !wasEnabled) activationStartedAt = nowMs();
        syncListeners();
      }

      // ---- Commands -----------------------------------------------------
      const defaultPayload = SHARED.inputDelayDefaults();
      const unregisterSet = Puppet.registerCommand("input-delay.set", payload => {
        if (closed) throw new Error("Input Delay is unavailable.");
        const next = SHARED.normaliseInputDelay(payload);
        if (!next) throw new TypeError("Input Delay settings are invalid.");
        applyState(next);
        return clone(state);
      }, {
        controlId: "input-delay",
        action: "set",
        defaultPayload
      });

      const unregisterClear = Puppet.registerCommand("input-delay.clear", () => {
        if (closed) throw new Error("Input Delay is unavailable.");
        flushAll(true);
        state = SHARED.inputDelayDefaults();
        activationStartedAt = nowMs();
        syncListeners();
        return clone(state);
      }, { controlId: "input-delay", action: "clear" });

      const unregisterGet = Puppet.registerCommand("input-delay.get", () => {
        if (closed) throw new Error("Input Delay is unavailable.");
        return clone(state);
      }, { controlId: "input-delay", action: "get" });

      if (state.enabled) syncListeners();

      return () => {
        closed = true;
        flushAll(true);
        syncListeners();
        try { unregisterSet?.(); } catch {}
        try { unregisterClear?.(); } catch {}
        try { unregisterGet?.(); } catch {}
      };
    }
  });

  console.info("[Puppet Client Input Delay] Puppet executor registered.");
})();
