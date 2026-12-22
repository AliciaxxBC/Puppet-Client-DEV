/* Puppet Client Input Scrambler executor.
 * Randomly replaces eligible letters typed into the game chat input (#InputChat)
 * using an independent probability decision per character. The Puppet performs
 * every decision locally: configuration arrives through the standard control
 * command path and no hidden message is sent per key press.
 *
 * Input safety: the executor never cancels keyboard events and never listens to
 * global keydown shortcuts. It compares the input value before and after each
 * "input" event, so Enter, Backspace, Delete, arrows, Tab, Escape, modifiers,
 * copy, IME composition, selection and normal chat submission keep working.
 * Only newly inserted ASCII letters in #InputChat are eligible.
 */
(() => {
  "use strict";

  const ROOT = window;
  const FEATURES = ROOT.PuppetClientPuppetFeatures || null;
  const SHARED = ROOT.PuppetClientInputScramblerShared || null;

  if (!FEATURES) {
    console.error("[Puppet Client Input Scrambler] Puppet composer unavailable.");
    return;
  }
  if (!SHARED) {
    console.error("[Puppet Client Input Scrambler] Shared Input Scrambler model unavailable.");
    return;
  }

  const clone = value => value == null ? null : JSON.parse(JSON.stringify(value));
  const TRACKED_EVENTS = Object.freeze(["input", "focusin", "compositionstart", "compositionend"]);
  const SKIPPED_INPUT_TYPES = Object.freeze(["historyUndo", "historyRedo"]);
  const SYNTHETIC_MARKER = "__pcInputScramblerSynthetic";

  function currentDocument() {
    try {
      if (ROOT.document) return ROOT.document;
    } catch (_) {}
    return typeof document !== "undefined" ? document : null;
  }

  function clamp(value, min, max) {
    return Math.max(min, Math.min(max, value));
  }

  // Build a bubbling "input" event for the substituted value. The marker lets
  // this executor ignore its own event so scrambling never loops.
  function createSyntheticInputEvent() {
    try {
      const EventCtor = ROOT.Event || (typeof Event !== "undefined" ? Event : null);
      if (typeof EventCtor === "function") {
        const event = new EventCtor("input", { bubbles: true, cancelable: false });
        try { event[SYNTHETIC_MARKER] = true; } catch (_) {}
        return event;
      }
    } catch (_) {}
    try {
      const doc = currentDocument();
      if (doc && typeof doc.createEvent === "function") {
        const event = doc.createEvent("Event");
        event.initEvent("input", true, false);
        try { event[SYNTHETIC_MARKER] = true; } catch (_) {}
        return event;
      }
    } catch (_) {}
    const fallback = { type: "input", bubbles: true, cancelable: false };
    fallback[SYNTHETIC_MARKER] = true;
    return fallback;
  }

  ROOT.PuppetClientPuppetFeatures.registerModule({
    id: "input-scrambler",

    register(Puppet) {
      let state = SHARED.inputScramblerDefaults();
      let closed = false;
      let attached = false;
      // element -> { value, composing }
      const baselines = new Map();
      const handlers = {
        input: onInput,
        focusin: onFocusin,
        compositionstart: onCompositionStart,
        compositionend: onCompositionEnd
      };

      function detachListeners() {
        if (!attached) {
          baselines.clear();
          return;
        }
        const doc = currentDocument();
        if (doc && typeof doc.removeEventListener === "function") {
          for (const type of TRACKED_EVENTS) {
            try { doc.removeEventListener(type, handlers[type], true); } catch (_) {}
          }
        }
        baselines.clear();
        attached = false;
      }

      function attachListeners() {
        if (attached || closed) return;
        const doc = currentDocument();
        if (!doc || typeof doc.addEventListener !== "function") return;
        let added = 0;
        for (const type of TRACKED_EVENTS) {
          try {
            doc.addEventListener(type, handlers[type], true);
            added += 1;
          } catch (_) {}
        }
        attached = added > 0;
        if (!attached) baselines.clear();
        if (attached) seedCurrentInput();
      }

      // Seed the baseline for a chat input that is already focused or already
      // holds text when the feature turns on, so the first typed character is
      // still scrambled and existing text is never rewritten.
      function seedCurrentInput() {
        const doc = currentDocument();
        if (!doc || typeof doc.getElementById !== "function") return;
        let target = null;
        try { target = doc.getElementById("InputChat"); } catch (_) { target = null; }
        if (!target || !SHARED.isEligibleChatInput(target)) return;
        const value = target.value == null ? "" : String(target.value);
        baselines.set(target, { value, composing: false });
      }

      function baselineFor(target) {
        return baselines.get(target) || null;
      }

      function recordValue(target, value, composing) {
        const record = baselines.get(target);
        if (record) {
          record.value = value;
          if (composing !== undefined) record.composing = composing === true;
          return record;
        }
        const created = { value, composing: composing === true };
        baselines.set(target, created);
        return created;
      }

      function shouldSkipInputType(event) {
        const type = event && typeof event.inputType === "string" ? event.inputType : "";
        if (!type) return false;
        if (SKIPPED_INPUT_TYPES.includes(type)) return true;
        return type.indexOf("Composition") !== -1;
      }

      function onFocusin(event) {
        if (closed || !state.enabled || !event) return;
        const target = event.target;
        if (!SHARED.isEligibleChatInput(target)) return;
        const value = target.value == null ? "" : String(target.value);
        baselines.set(target, { value, composing: false });
      }

      function onCompositionStart(event) {
        if (closed || !state.enabled || !event) return;
        const target = event.target;
        if (!SHARED.isEligibleChatInput(target)) return;
        recordValue(target, target.value == null ? "" : String(target.value), true);
      }

      function onCompositionEnd(event) {
        if (closed || !state.enabled || !event) return;
        const target = event.target;
        if (!SHARED.isEligibleChatInput(target)) return;
        // Composed text is committed unchanged; the new value becomes the new
        // baseline so later typed letters are scrambled normally.
        recordValue(target, target.value == null ? "" : String(target.value), false);
      }

      function onInput(event) {
        if (closed || !state.enabled || !event) return;
        if (event[SYNTHETIC_MARKER] === true) return;
        const target = event.target;
        if (!SHARED.isEligibleChatInput(target)) return;
        const nextValue = target.value == null ? "" : String(target.value);
        const record = baselineFor(target);

        if (SHARED.isComposingEvent(event) || (record && record.composing === true) ||
            shouldSkipInputType(event)) {
          recordValue(target, nextValue, record ? record.composing === true : false);
          return;
        }
        if (!record) {
          // No baseline yet: adopt the current value instead of scrambling text
          // that existed before the feature started tracking this input.
          baselines.set(target, { value: nextValue, composing: false });
          return;
        }
        if (nextValue === record.value) return;
        if (state.chance <= 0) {
          record.value = nextValue;
          return;
        }

        const oldSelectionStart = typeof target.selectionStart === "number"
          ? target.selectionStart : null;
        const oldSelectionEnd = typeof target.selectionEnd === "number"
          ? target.selectionEnd : null;
        const selectionDirection = typeof target.selectionDirection === "string"
          ? target.selectionDirection : undefined;

        const result = SHARED.scrambleTypedChange(record.value, nextValue, state.chance, Math.random);
        if (!result.changed) {
          record.value = nextValue;
          return;
        }

        target.value = result.value;
        const base = result.prefix + result.scrambled.length;
        let caret = result.value.length;
        if (oldSelectionStart !== null) {
          const offset = oldSelectionStart - (result.prefix + result.inserted.length);
          caret = base + clamp(offset, 0, Math.max(0, result.value.length - base));
        }
        if (typeof target.setSelectionRange === "function") {
          try {
            if (oldSelectionStart !== null && oldSelectionEnd !== null) {
              const width = Math.max(0, oldSelectionEnd - oldSelectionStart);
              const end = clamp(caret + width, caret, result.value.length);
              target.setSelectionRange(caret, end, selectionDirection);
            } else {
              target.setSelectionRange(caret, caret, selectionDirection);
            }
          } catch (_) {}
        }
        record.value = result.value;
        // Tell game-side input listeners (counters, previews, handlers) about
        // the substituted value. The event bubbles and is marked synthetic so
        // this executor ignores it and never creates loops or duplicates.
        try {
          if (typeof target.dispatchEvent === "function") {
            const synthetic = createSyntheticInputEvent();
            if (synthetic) {
              try { synthetic[SYNTHETIC_MARKER] = true; } catch (_) {}
              target.dispatchEvent(synthetic);
            }
          }
        } catch (_) {}
      }

      function applyState(next) {
        state = next;
        if (state.enabled) {
          attachListeners();
        } else {
          detachListeners();
        }
      }

      const defaultPayload = SHARED.inputScramblerDefaults();
      const unregisterSet = Puppet.registerCommand("input-scrambler.set", payload => {
        if (closed) throw new Error("Input Scrambler is unavailable.");
        const next = SHARED.normaliseInputScrambler(payload);
        if (!next) throw new TypeError("Input Scrambler settings are invalid.");
        applyState(next);
        return clone(state);
      }, { controlId: "input-scrambler", action: "set", defaultPayload });

      const unregisterClear = Puppet.registerCommand("input-scrambler.clear", () => {
        if (closed) throw new Error("Input Scrambler is unavailable.");
        detachListeners();
        state = SHARED.inputScramblerDefaults();
        return clone(state);
      }, { controlId: "input-scrambler", action: "clear" });

      const unregisterGet = Puppet.registerCommand("input-scrambler.get", () => {
        if (closed) throw new Error("Input Scrambler is unavailable.");
        return clone(state);
      }, { controlId: "input-scrambler", action: "get" });

      if (state.enabled) applyState(state);

      return () => {
        closed = true;
        detachListeners();
        try { unregisterSet?.(); } catch (_) {}
        try { unregisterClear?.(); } catch (_) {}
        try { unregisterGet?.(); } catch (_) {}
      };
    }
  });

  console.info("[Puppet Client Input Scrambler] Puppet executor registered.");
})();
