/* Puppet Client Attention Spotlight executor.
 * One click-through full-viewport root with two reused child layers: a
 * brightness/tint "light" layer masked to the spotlight region and a dark
 * "shadow" layer outside it. Positioning, shape, falloff and motion come from
 * PuppetClientAttentionSpotlightShared so the Puppeteer preview matches the
 * Puppet screen. Cursor following uses only the Puppet's local pointer and
 * never blocks game input.
 */
(() => {
  "use strict";

  const ROOT = window;
  const SHARED = ROOT.PuppetClientAttentionSpotlightShared || null;
  const FEATURES = ROOT.PuppetClientPuppetFeatures || null;
  if (!FEATURES) {
    console.error("[Puppet Client Attention Spotlight] Puppet composer unavailable.");
    return;
  }
  if (!SHARED) {
    console.error("[Puppet Client Attention Spotlight] Shared model unavailable.");
    return;
  }

  const doc = ROOT.document || (typeof document !== "undefined" ? document : null);
  const LAYERS = ROOT.PuppetClientLayers || {};
  const SPOTLIGHT_Z = Number(LAYERS.SPOTLIGHT) || 2147482900;
  const RESIZE_DEBOUNCE_MS = 120;
  const ENTER_FRAME_MS = 16;
  const FRAME_INTERVAL_MS = 32;

  const setTimer = typeof ROOT.setTimeout === "function"
    ? (fn, ms) => ROOT.setTimeout(fn, ms)
    : (typeof setTimeout === "function" ? (fn, ms) => setTimeout(fn, ms) : null);
  const clearTimer = typeof ROOT.clearTimeout === "function"
    ? id => ROOT.clearTimeout(id)
    : (typeof clearTimeout === "function" ? id => clearTimeout(id) : null);
  const HAS_RAF = typeof ROOT.requestAnimationFrame === "function" &&
    typeof ROOT.cancelAnimationFrame === "function";

  function scheduleFrame(fn) {
    if (HAS_RAF) return ROOT.requestAnimationFrame(fn);
    if (!setTimer) return null;
    return setTimer(() => fn(now()), 16);
  }

  function cancelFrame(id) {
    if (id === null || id === undefined) return;
    try {
      if (HAS_RAF) ROOT.cancelAnimationFrame(id);
      else if (clearTimer) clearTimer(id);
    } catch {}
  }

  function now() {
    try {
      if (ROOT.performance && typeof ROOT.performance.now === "function") {
        const value = ROOT.performance.now();
        if (Number.isFinite(value)) return value;
      }
    } catch {}
    return Date.now();
  }

  function clone(value) {
    return value == null ? null : JSON.parse(JSON.stringify(value));
  }

  function viewport() {
    const width = Number(ROOT.innerWidth);
    const height = Number(ROOT.innerHeight);
    return {
      width: Number.isFinite(width) && width > 0 ? width : 1280,
      height: Number.isFinite(height) && height > 0 ? height : 720
    };
  }

  function prefersReducedMotion() {
    try {
      return typeof ROOT.matchMedia === "function" &&
        ROOT.matchMedia("(prefers-reduced-motion: reduce)").matches === true;
    } catch {
      return false;
    }
  }

  function clamp(value, min, max) {
    if (!Number.isFinite(value)) return min;
    return Math.max(min, Math.min(max, value));
  }

  function makeNode(tag, id, className, style) {
    if (!doc || typeof doc.createElement !== "function") return null;
    const node = doc.createElement(tag);
    if (!node) return null;
    if (id) node.id = id;
    if (className) node.className = className;
    try { node.setAttribute?.("aria-hidden", "true"); } catch {}
    if (style) Object.assign(node.style, style);
    return node;
  }

  function appendNode(parent, child) {
    if (!parent || !child) return;
    try {
      if (typeof parent.appendChild === "function") parent.appendChild(child);
      else if (typeof parent.append === "function") parent.append(child);
    } catch {}
  }

  function removeNode(node) {
    if (!node) return;
    try {
      if (typeof node.remove === "function") node.remove();
      else if (node.parentNode && typeof node.parentNode.removeChild === "function") {
        node.parentNode.removeChild(node);
      }
    } catch {}
  }

  function lockPointerEvents(node) {
    if (!node || !node.style) return;
    try { node.style.pointerEvents = "none"; } catch {}
    try { node.style.setProperty?.("pointer-events", "none", "important"); } catch {}
  }

  function smoothingAlpha(smoothing, dtMs) {
    if (typeof SHARED.spotlightSmoothingAlpha === "function") {
      const alpha = SHARED.spotlightSmoothingAlpha(smoothing, dtMs);
      if (Number.isFinite(alpha)) return clamp(alpha, 0, 1);
    }
    return 1;
  }

  function applyLayer(node, layer) {
    if (!node || !layer || !layer.style) return;
    try { Object.assign(node.style, layer.style); } catch {}
    lockPointerEvents(node);
  }

  ROOT.PuppetClientPuppetFeatures.registerModule({
    id: "attention-spotlight",
    register(Puppet) {
      let state = SHARED.spotlightDefaults();
      let closed = false;
      let root = null;
      let light = null;
      let shadow = null;
      let currentFocus = { x: 0, y: 0 };
      let targetFocus = { x: 0, y: 0 };
      let focusReady = false;
      let cursorMoving = false;
      let pointerClient = null;
      let pointerAttached = false;
      let pointerHandler = null;
      let lagTimer = null;
      let pendingCursor = null;
      let enterTimer = null;
      let exitTimer = null;
      let resizeTimer = null;
      let frameRequest = null;
      let lastFrameTime = 0;
      let lastApplyTime = 0;
      let listenersAttached = false;
      let mediaQuery = null;
      let mediaUsesListener = false;
      let reducedMotion = false;

      // ---- Focus helpers ------------------------------------------------
      function clampFocus(point, width, height) {
        return {
          x: clamp(point && point.x, 0, width),
          y: clamp(point && point.y, 0, height)
        };
      }

      function updateFixedFocus() {
        const { width, height } = viewport();
        const focus = SHARED.spotlightFixedFocus(state, width, height);
        const next = clampFocus(focus, width, height);
        currentFocus = next;
        targetFocus = { ...next };
        focusReady = true;
      }

      function resetCursorFocus() {
        const { width, height } = viewport();
        currentFocus = { x: width / 2, y: height / 2 };
        targetFocus = { ...currentFocus };
        focusReady = true;
        cursorMoving = false;
      }

      function clearLag() {
        if (lagTimer !== null && clearTimer) clearTimer(lagTimer);
        lagTimer = null;
        pendingCursor = null;
      }

      // ---- Root/layer lifecycle -----------------------------------------
      function clearEnterExit() {
        if (enterTimer !== null && clearTimer) clearTimer(enterTimer);
        if (exitTimer !== null && clearTimer) clearTimer(exitTimer);
        enterTimer = null;
        exitTimer = null;
      }

      function applyRootTransition() {
        if (!root) return;
        const ms = clamp(Number(state.transitionMs) || 0, 0, 1000);
        try {
          root.style.transition = ms > 0 ? "opacity " + ms + "ms ease" : "none";
        } catch {}
      }

      function scheduleEnter() {
        if (!root) return;
        if (enterTimer !== null && clearTimer) clearTimer(enterTimer);
        enterTimer = null;
        const ms = clamp(Number(state.transitionMs) || 0, 0, 1000);
        applyRootTransition();
        if (ms <= 0 || !setTimer) {
          try { root.style.opacity = "1"; } catch {}
          return;
        }
        try { root.style.opacity = "0"; } catch {}
        enterTimer = setTimer(() => {
          enterTimer = null;
          if (closed || !root || !state.enabled) return;
          try { root.style.opacity = "1"; } catch {}
        }, ENTER_FRAME_MS);
      }

      function ensureRoot() {
        reducedMotion = prefersReducedMotion();
        if (root) {
          // Re-enabling during the exit fade keeps the existing root; restore
          // listeners detached by beginExit.
          attachListeners();
          return;
        }
        if (!doc) return;
        root = makeNode("div", "pc-attention-spotlight-root", "", {
          position: "fixed",
          inset: "0",
          zIndex: String(SPOTLIGHT_Z),
          pointerEvents: "none",
          overflow: "hidden"
        });
        if (!root) return;
        light = makeNode("div", "pc-attention-spotlight-light", "ve-spotlight-light", {
          position: "absolute",
          inset: "0",
          width: "100%",
          height: "100%",
          display: "none",
          pointerEvents: "none",
          backgroundColor: "transparent"
        });
        shadow = makeNode("div", "pc-attention-spotlight-shadow", "ve-spotlight-shadow", {
          position: "absolute",
          inset: "0",
          width: "100%",
          height: "100%",
          display: "none",
          pointerEvents: "none",
          backgroundColor: "transparent"
        });
        lockPointerEvents(root);
        if (light) {
          lockPointerEvents(light);
          appendNode(root, light);
        }
        if (shadow) {
          lockPointerEvents(shadow);
          appendNode(root, shadow);
        }
        root.style.opacity = "0";
        applyRootTransition();
        appendNode(doc.documentElement || doc.body || null, root);
        attachListeners();
      }

      function stopFrame() {
        if (frameRequest !== null) {
          cancelFrame(frameRequest);
          frameRequest = null;
        }
        lastFrameTime = 0;
        lastApplyTime = 0;
      }

      function removeRootImmediate() {
        clearEnterExit();
        clearLag();
        stopFrame();
        detachPointer();
        detachListeners();
        if (resizeTimer !== null && clearTimer) clearTimer(resizeTimer);
        resizeTimer = null;
        removeNode(light);
        removeNode(shadow);
        removeNode(root);
        root = null;
        light = null;
        shadow = null;
        focusReady = false;
        cursorMoving = false;
        pointerClient = null;
        currentFocus = { x: 0, y: 0 };
        targetFocus = { x: 0, y: 0 };
      }

      function beginExit(transitionMs) {
        clearLag();
        detachPointer();
        detachListeners();
        stopFrame();
        if (enterTimer !== null && clearTimer) clearTimer(enterTimer);
        enterTimer = null;
        if (exitTimer !== null && clearTimer) clearTimer(exitTimer);
        exitTimer = null;
        if (!root) return;
        const ms = clamp(Number(transitionMs) || 0, 0, 1000);
        if (ms <= 0 || !setTimer) {
          removeRootImmediate();
          return;
        }
        try {
          root.style.transition = "opacity " + ms + "ms ease";
          root.style.opacity = "0";
        } catch {}
        exitTimer = setTimer(() => {
          exitTimer = null;
          if (closed || state.enabled) return;
          removeRootImmediate();
        }, ms);
      }

      // ---- Pointer tracking (cursor mode only) --------------------------
      function detachPointer() {
        if (!pointerAttached) return;
        try {
          if (typeof ROOT.removeEventListener === "function" && pointerHandler) {
            ROOT.removeEventListener("pointermove", pointerHandler, false);
          }
        } catch {}
        pointerAttached = false;
        pointerHandler = null;
      }

      function onPointerMove(event) {
        if (closed || !state.enabled || state.mode !== "cursor" || !event) return;
        const { width, height } = viewport();
        const clientX = Number(event.clientX);
        const clientY = Number(event.clientY);
        if (!Number.isFinite(clientX) || !Number.isFinite(clientY)) return;
        pointerClient = { x: clientX, y: clientY };
        const rawTarget = SHARED.spotlightCursorTarget(state, width, height, clientX, clientY);
        const target = clampFocus(rawTarget, width, height);
        const lag = clamp(Number(state.lag) || 0, 0, 300);
        if (lag > 0 && setTimer) {
          pendingCursor = target;
          if (lagTimer !== null && clearTimer) clearTimer(lagTimer);
          lagTimer = setTimer(() => {
            lagTimer = null;
            if (closed || !state.enabled || state.mode !== "cursor") {
              pendingCursor = null;
              return;
            }
            applyCursorTarget(pendingCursor || target);
            pendingCursor = null;
          }, lag);
          return;
        }
        applyCursorTarget(target);
      }

      function applyCursorTarget(target) {
        if (closed || !state.enabled || state.mode !== "cursor" || !root) return;
        const next = clampFocus(target, viewport().width, viewport().height);
        targetFocus = next;
        if (reducedMotion || !(Number(state.smoothing) > 0)) {
          currentFocus = { ...next };
          cursorMoving = false;
          render();
          ensureTick();
          return;
        }
        cursorMoving = true;
        ensureTick();
      }

      function syncPointer() {
        const want = !closed && state.enabled && state.mode === "cursor" &&
          typeof ROOT.addEventListener === "function" &&
          typeof ROOT.removeEventListener === "function";
        if (want && !pointerAttached) {
          pointerHandler = onPointerMove;
          try {
            ROOT.addEventListener("pointermove", pointerHandler, { passive: true });
            pointerAttached = true;
          } catch {
            pointerHandler = null;
            pointerAttached = false;
          }
        } else if (!want && pointerAttached) {
          detachPointer();
        }
      }

      function stepCursor(dtMs) {
        if (!cursorMoving) return false;
        const alpha = smoothingAlpha(state.smoothing, dtMs);
        currentFocus = {
          x: currentFocus.x + (targetFocus.x - currentFocus.x) * alpha,
          y: currentFocus.y + (targetFocus.y - currentFocus.y) * alpha
        };
        const dx = Math.abs(targetFocus.x - currentFocus.x);
        const dy = Math.abs(targetFocus.y - currentFocus.y);
        if (dx < 0.25 && dy < 0.25) {
          currentFocus = { ...targetFocus };
          cursorMoving = false;
        }
        return true;
      }

      // ---- Rendering ----------------------------------------------------
      function render() {
        if (closed || !state.enabled || !root || !light || !shadow) return null;
        const { width, height } = viewport();
        if (state.mode === "cursor") {
          if (!focusReady) resetCursorFocus();
          currentFocus = clampFocus(currentFocus, width, height);
          targetFocus = clampFocus(targetFocus, width, height);
        } else if (!focusReady || state.mode !== "cursor") {
          updateFixedFocus();
        }
        const plan = SHARED.spotlightPlan(
          state, width, height, now(),
          { x: currentFocus.x, y: currentFocus.y },
          { reducedMotion }
        );
        if (!plan || !plan.active) {
          applyLayer(light, { style: { display: "none", pointerEvents: "none" } });
          applyLayer(shadow, { style: { display: "none", pointerEvents: "none" } });
          return plan || null;
        }
        applyLayer(light, plan.light);
        applyLayer(shadow, plan.shadow);
        lockPointerEvents(root);
        return plan;
      }

      function planNeedsLoop() {
        if (closed || !state.enabled || !root || reducedMotion) return false;
        if (state.mode === "cursor" && cursorMoving) return true;
        const { width, height } = viewport();
        const probe = SHARED.spotlightPlan(
          state, width, height, now(),
          { x: currentFocus.x, y: currentFocus.y },
          { reducedMotion }
        );
        return !!(probe && probe.animated);
      }

      function ensureTick() {
        if (closed || !state.enabled || !root) {
          stopFrame();
          return;
        }
        const needed = planNeedsLoop();
        if (needed && frameRequest === null) {
          lastFrameTime = 0;
          frameRequest = scheduleFrame(frameTick);
        } else if (!needed && frameRequest !== null) {
          stopFrame();
        }
      }

      function frameTick(timestamp) {
        frameRequest = null;
        if (closed || !state.enabled || !root) return;
        if (doc && doc.visibilityState === "hidden") return;
        const current = Number.isFinite(timestamp) ? timestamp : now();
        const dt = lastFrameTime > 0
          ? clamp(current - lastFrameTime, 1, 200) : 16;
        const interval = (state.mode === "cursor" && cursorMoving)
          ? 0 : FRAME_INTERVAL_MS;
        if (interval > 0 && lastApplyTime > 0 &&
            current - lastApplyTime < interval) {
          frameRequest = scheduleFrame(frameTick);
          return;
        }
        lastFrameTime = current;
        lastApplyTime = current;
        if (state.mode === "cursor" && cursorMoving && !reducedMotion) {
          stepCursor(dt);
        }
        render();
        ensureTick();
      }

      // ---- Listeners ----------------------------------------------------
      function onResize() {
        if (closed || !root) return;
        if (resizeTimer !== null && clearTimer) clearTimer(resizeTimer);
        resizeTimer = null;
        if (!setTimer) {
          refreshFocusForResize();
          render();
          ensureTick();
          return;
        }
        resizeTimer = setTimer(() => {
          resizeTimer = null;
          if (closed || !root) return;
          refreshFocusForResize();
          render();
          ensureTick();
        }, RESIZE_DEBOUNCE_MS);
      }

      function refreshFocusForResize() {
        const { width, height } = viewport();
        if (state.mode !== "cursor") {
          updateFixedFocus();
          return;
        }
        if (pointerClient) {
          const next = SHARED.spotlightCursorTarget(
            state, width, height, pointerClient.x, pointerClient.y
          );
          targetFocus = clampFocus(next, width, height);
          if (reducedMotion || !(Number(state.smoothing) > 0)) {
            currentFocus = { ...targetFocus };
            cursorMoving = false;
          } else {
            cursorMoving = Math.abs(targetFocus.x - currentFocus.x) >= 0.25 ||
              Math.abs(targetFocus.y - currentFocus.y) >= 0.25;
          }
        } else {
          currentFocus = clampFocus(currentFocus, width, height);
          targetFocus = clampFocus(targetFocus, width, height);
        }
      }

      function onVisibilityChange() {
        if (closed || !root) return;
        if (doc && doc.visibilityState === "hidden") {
          stopFrame();
          return;
        }
        render();
        ensureTick();
      }

      function onMediaChange(event) {
        const next = event && typeof event.matches === "boolean"
          ? event.matches : prefersReducedMotion();
        reducedMotion = next;
        if (closed || !root) return;
        if (reducedMotion) {
          clearLag();
          if (state.mode === "cursor" && pointerAttached) {
            currentFocus = { ...targetFocus };
            cursorMoving = false;
          }
          stopFrame();
        }
        render();
        ensureTick();
      }

      function attachListeners() {
        if (listenersAttached) return;
        try {
          if (typeof ROOT.addEventListener === "function") {
            ROOT.addEventListener("resize", onResize, true);
          }
        } catch {}
        try {
          if (doc && typeof doc.addEventListener === "function") {
            doc.addEventListener("visibilitychange", onVisibilityChange);
          }
        } catch {}
        try {
          if (typeof ROOT.matchMedia === "function") {
            mediaQuery = ROOT.matchMedia("(prefers-reduced-motion: reduce)");
            if (mediaQuery && typeof mediaQuery.addEventListener === "function") {
              mediaQuery.addEventListener("change", onMediaChange);
              mediaUsesListener = true;
            } else if (mediaQuery && typeof mediaQuery.addListener === "function") {
              mediaQuery.addListener(onMediaChange);
              mediaUsesListener = false;
            } else {
              mediaQuery = null;
            }
          }
        } catch {
          mediaQuery = null;
        }
        listenersAttached = true;
      }

      function detachListeners() {
        if (resizeTimer !== null && clearTimer) clearTimer(resizeTimer);
        resizeTimer = null;
        try {
          if (typeof ROOT.removeEventListener === "function") {
            ROOT.removeEventListener("resize", onResize, true);
          }
        } catch {}
        try {
          if (doc && typeof doc.removeEventListener === "function") {
            doc.removeEventListener("visibilitychange", onVisibilityChange);
          }
        } catch {}
        try {
          if (mediaQuery) {
            if (mediaUsesListener && typeof mediaQuery.removeEventListener === "function") {
              mediaQuery.removeEventListener("change", onMediaChange);
            } else if (typeof mediaQuery.removeListener === "function") {
              mediaQuery.removeListener(onMediaChange);
            }
          }
        } catch {}
        mediaQuery = null;
        mediaUsesListener = false;
        listenersAttached = false;
      }

      // ---- State application --------------------------------------------
      function applyState(next) {
        const previousMode = state.mode;
        state = next;
        if (!state.enabled) {
          beginExit(state.transitionMs);
          return;
        }
        reducedMotion = prefersReducedMotion();
        if (exitTimer !== null && clearTimer) clearTimer(exitTimer);
        exitTimer = null;
        const wasMounted = !!root;
        ensureRoot();
        if (!root) return;
        applyRootTransition();
        if (!wasMounted || root.style.opacity === "0") scheduleEnter();
        else try { root.style.opacity = "1"; } catch {}
        if (state.mode !== previousMode || !focusReady) {
          clearLag();
          cursorMoving = false;
          if (state.mode === "cursor") resetCursorFocus();
          else updateFixedFocus();
        }
        syncPointer();
        render();
        ensureTick();
      }

      // ---- Commands -----------------------------------------------------
      const defaultPayload = SHARED.spotlightDefaults();
      const unregisterSet = Puppet.registerCommand("attention-spotlight.set", payload => {
        if (closed) throw new Error("Attention Spotlight is unavailable.");
        const next = SHARED.normaliseAttentionSpotlight(payload);
        if (!next) throw new TypeError("Attention Spotlight settings are invalid.");
        applyState(next);
        return clone(state);
      }, {
        controlId: "attention-spotlight",
        action: "set",
        defaultPayload
      });

      const unregisterClear = Puppet.registerCommand("attention-spotlight.clear", () => {
        if (closed) throw new Error("Attention Spotlight is unavailable.");
        state = SHARED.spotlightDefaults();
        clearLag();
        cursorMoving = false;
        detachPointer();
        removeRootImmediate();
        return clone(state);
      }, { controlId: "attention-spotlight", action: "clear" });

      const unregisterGet = Puppet.registerCommand("attention-spotlight.get", () => {
        if (closed) throw new Error("Attention Spotlight is unavailable.");
        return clone(state);
      }, { controlId: "attention-spotlight", action: "get" });

      if (state.enabled) applyState(state);

      return () => {
        closed = true;
        clearLag();
        cursorMoving = false;
        detachPointer();
        removeRootImmediate();
        try { unregisterSet?.(); } catch {}
        try { unregisterClear?.(); } catch {}
        try { unregisterGet?.(); } catch {}
      };
    }
  });

  console.info("[Puppet Client Attention Spotlight] Puppet executor registered.");
})();
