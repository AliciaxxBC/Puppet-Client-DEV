/* Puppet Client Key Confusion executor.
 * Redirects supported movement keys on the Puppet's side with synthetic
 * keyboard events. Uses the shared input-hook safety filters so chat typing,
 * form fields, browser shortcuts, PC panels and safety keys never change.
 * Replacement events are marked synthetic and ignored by this executor, so a
 * mapping can never loop. Held replacement keys are always released before a
 * mapping changes, the feature turns off, the page loses focus, the browser
 * goes offline/disconnects or cleanup runs.
 */
(() => {
  "use strict";

  const ROOT = window;
  const FEATURES = ROOT.PuppetClientPuppetFeatures || null;
  const SHARED = ROOT.PuppetClientKeyConfusionShared || null;
  const INPUT = ROOT.PuppetClientInputShared || null;

  if (!FEATURES) {
    console.error("[Puppet Client Key Confusion] Puppet composer unavailable.");
    return;
  }
  if (!SHARED || !INPUT) {
    console.error("[Puppet Client Key Confusion] Shared Key Confusion helpers unavailable.");
    return;
  }

  const doc = ROOT.document || (typeof document !== "undefined" ? document : null);
  const clone = value => value == null ? null : JSON.parse(JSON.stringify(value));
  function isOffline() {
    try {
      return !!(ROOT.navigator && ROOT.navigator.onLine === false);
    } catch {
      return false;
    }
  }

  ROOT.PuppetClientPuppetFeatures.registerModule({
    id: "key-confusion",

    register(Puppet) {
      let state = SHARED.keyConfusionDefaults();
      let closed = false;
      let listenersAttached = false;
      let keydownHandler = null;
      let keyupHandler = null;
      let blurHandler = null;
      let pagehideHandler = null;
      let visibilityHandler = null;
      let offlineHandler = null;

      // physical code -> { emitted, shiftKey, target }
      const held = new Map();
      // emitted code -> number of physical keys currently holding it
      const emittedCounts = new Map();

      function hasActiveMappings(config) {
        return !!(config && config.enabled === true &&
          Array.isArray(config.mappings) &&
          config.mappings.some(item => item && item.enabled !== false &&
            typeof item.from === "string" && typeof item.to === "string" &&
            item.from !== item.to));
      }

      function preventEvent(event) {
        try {
          if (event && typeof event.preventDefault === "function") event.preventDefault();
        } catch {}
        try {
          if (event && typeof event.stopImmediatePropagation === "function") {
            event.stopImmediatePropagation();
          } else if (event && typeof event.stopPropagation === "function") {
            event.stopPropagation();
          }
        } catch {}
      }

      function dispatchSynthetic(type, targetCode, sourceEvent, target) {
        const descriptor = INPUT.keyDescriptor(targetCode);
        if (!descriptor) return false;
        const synthetic = INPUT.createKeyboardEvent(type, descriptor.code, sourceEvent);
        if (!synthetic) return false;
        const destination = target ||
          (sourceEvent && sourceEvent.target ? sourceEvent.target : null) ||
          (doc && (doc.body || doc.documentElement)) || ROOT;
        return INPUT.dispatchEventTo(destination, synthetic);
      }

      function incrementEmitted(code) {
        emittedCounts.set(code, (emittedCounts.get(code) || 0) + 1);
      }

      function releaseEmitted(entry, sourceEvent, target) {
        if (!entry || typeof entry.emitted !== "string") return;
        const count = (emittedCounts.get(entry.emitted) || 1) - 1;
        if (count > 0) {
          emittedCounts.set(entry.emitted, count);
          return;
        }
        emittedCounts.delete(entry.emitted);
        dispatchSynthetic("keyup", entry.emitted, sourceEvent || { shiftKey: entry.shiftKey === true }, target || entry.target);
      }

      function releaseHeld(physicalCode, sourceEvent) {
        if (!held.has(physicalCode)) return false;
        const entry = held.get(physicalCode);
        held.delete(physicalCode);
        releaseEmitted(entry, sourceEvent, entry.target);
        return true;
      }

      function releaseAllHeld(sourceEvent) {
        for (const physicalCode of [...held.keys()]) {
          releaseHeld(physicalCode, sourceEvent);
        }
        held.clear();
        emittedCounts.clear();
      }

      // ---- Event handlers ------------------------------------------------
      function onKeyDown(event) {
        if (closed || !state.enabled || !event) return;
        if (isOffline()) {
          releaseAllHeld();
          return;
        }
        if (INPUT.shouldPassThrough(event)) return;
        const physicalCode = INPUT.codeForEvent(event);
        if (!physicalCode) return;
        const targetCode = SHARED.resolveCode(state, physicalCode);
        if (!targetCode) return;
        const targetDescriptor = INPUT.keyDescriptor(targetCode);
        if (!targetDescriptor || targetDescriptor.code === physicalCode) return;

        if (event.repeat === true) {
          const active = held.get(physicalCode);
          // A repeat without a matching held replacement is passed through
          // untouched so a synthetic key can never be created without a keyup.
          if (!active) return;
          preventEvent(event);
          dispatchSynthetic("keydown", active.emitted, event, event.target);
          return;
        }

        preventEvent(event);

        if (held.has(physicalCode)) {
          // A keydown without a matching keyup: release the old replacement
          // first so the game cannot keep a stale key held.
          releaseHeld(physicalCode, null);
        }

        held.set(physicalCode, {
          emitted: targetDescriptor.code,
          shiftKey: event.shiftKey === true,
          target: event.target || null
        });
        incrementEmitted(targetDescriptor.code);
        dispatchSynthetic("keydown", targetDescriptor.code, event, event.target);
      }

      function onKeyUp(event) {
        if (closed || !event) return;
        const physicalCode = INPUT.codeForEvent(event);
        if (!physicalCode) return;
        // A held physical key must always release its synthetic replacement,
        // even when the mapping changed or focus moved to a form control.
        if (!held.has(physicalCode)) return;
        preventEvent(event);
        const entry = held.get(physicalCode);
        held.delete(physicalCode);
        // Release on the original keydown target even if focus moved while the
        // key was held (for example into chat), so a scoped game listener sees
        // the matching keyup.
        releaseEmitted(entry, event, entry.target || event.target);
      }

      function onBlur() {
        if (closed) return;
        releaseAllHeld();
      }

      function onVisibilityChange() {
        if (closed) return;
        if (doc && doc.visibilityState === "hidden") releaseAllHeld();
      }

      function onPageHide() {
        if (closed) return;
        releaseAllHeld();
      }

      function onOffline() {
        if (closed) return;
        releaseAllHeld();
      }

      // ---- Listener lifecycle --------------------------------------------
      function attachListeners() {
        if (listenersAttached || closed) return;
        if (typeof ROOT.addEventListener !== "function") return;
        keydownHandler = onKeyDown;
        keyupHandler = onKeyUp;
        blurHandler = onBlur;
        pagehideHandler = onPageHide;
        visibilityHandler = onVisibilityChange;
        offlineHandler = onOffline;
        try { ROOT.addEventListener("keydown", keydownHandler, true); } catch { keydownHandler = null; }
        try { ROOT.addEventListener("keyup", keyupHandler, true); } catch { keyupHandler = null; }
        try { ROOT.addEventListener("blur", blurHandler, false); } catch { blurHandler = null; }
        try { ROOT.addEventListener("pagehide", pagehideHandler, false); } catch { pagehideHandler = null; }
        try { ROOT.addEventListener("offline", offlineHandler, false); } catch { offlineHandler = null; }
        try {
          if (doc && typeof doc.addEventListener === "function") {
            doc.addEventListener("visibilitychange", visibilityHandler);
          } else {
            visibilityHandler = null;
          }
        } catch { visibilityHandler = null; }
        listenersAttached = true;
      }

      function detachListeners() {
        if (!listenersAttached) return;
        try {
          if (keydownHandler && typeof ROOT.removeEventListener === "function") {
            ROOT.removeEventListener("keydown", keydownHandler, true);
          }
        } catch {}
        try {
          if (keyupHandler && typeof ROOT.removeEventListener === "function") {
            ROOT.removeEventListener("keyup", keyupHandler, true);
          }
        } catch {}
        try {
          if (blurHandler && typeof ROOT.removeEventListener === "function") {
            ROOT.removeEventListener("blur", blurHandler, false);
          }
        } catch {}
        try {
          if (pagehideHandler && typeof ROOT.removeEventListener === "function") {
            ROOT.removeEventListener("pagehide", pagehideHandler, false);
          }
        } catch {}
        try {
          if (offlineHandler && typeof ROOT.removeEventListener === "function") {
            ROOT.removeEventListener("offline", offlineHandler, false);
          }
        } catch {}
        try {
          if (visibilityHandler && doc && typeof doc.removeEventListener === "function") {
            doc.removeEventListener("visibilitychange", visibilityHandler);
          }
        } catch {}
        keydownHandler = null;
        keyupHandler = null;
        blurHandler = null;
        pagehideHandler = null;
        visibilityHandler = null;
        offlineHandler = null;
        listenersAttached = false;
      }

      function syncListeners() {
        const want = !closed && hasActiveMappings(state);
        if (want && !listenersAttached) attachListeners();
        else if (!want && listenersAttached) {
          releaseAllHeld();
          detachListeners();
        }
      }

      function applyState(next) {
        state = next;
        // Release any held replacement whose mapping no longer applies.
        for (const physicalCode of [...held.keys()]) {
          const entry = held.get(physicalCode);
          const nextTarget = state.enabled ? SHARED.resolveCode(state, physicalCode) : null;
          if (!nextTarget || nextTarget !== entry.emitted) {
            releaseHeld(physicalCode, null);
          }
        }
        syncListeners();
        if (!state.enabled || !hasActiveMappings(state)) {
          releaseAllHeld();
        }
      }

      // ---- Commands ------------------------------------------------------
      const defaultPayload = SHARED.keyConfusionDefaults();
      const unregisterSet = Puppet.registerCommand("key-confusion.set", payload => {
        if (closed) throw new Error("Key Confusion is unavailable.");
        const next = SHARED.normaliseKeyConfusion(payload);
        if (!next) throw new TypeError("Key Confusion settings are invalid.");
        applyState(next);
        return clone(state);
      }, {
        controlId: "key-confusion",
        action: "set",
        defaultPayload
      });

      const unregisterClear = Puppet.registerCommand("key-confusion.clear", () => {
        if (closed) throw new Error("Key Confusion is unavailable.");
        releaseAllHeld();
        state = SHARED.keyConfusionDefaults();
        syncListeners();
        return clone(state);
      }, { controlId: "key-confusion", action: "clear" });

      const unregisterGet = Puppet.registerCommand("key-confusion.get", () => {
        if (closed) throw new Error("Key Confusion is unavailable.");
        return clone(state);
      }, { controlId: "key-confusion", action: "get" });

      if (state.enabled) applyState(state);

      return () => {
        closed = true;
        releaseAllHeld();
        detachListeners();
        try { unregisterSet?.(); } catch {}
        try { unregisterClear?.(); } catch {}
        try { unregisterGet?.(); } catch {}
      };
    }
  });

  console.info("[Puppet Client Key Confusion] Puppet executor registered.");
})();
