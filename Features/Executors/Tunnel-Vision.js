/* Puppet Client Tunnel Vision executor: one click-through full-viewport layer
 * with a dark mask and a reusable Focus Blur backdrop layer. Fixed,
 * cursor-following, offset and dynamic modes share the exact plan used by the
 * Puppeteer preview. Pointer events are passive and only observed in cursor
 * mode; they coalesce to the latest position and at most one animation frame.
 * The layers never receive clicks.
 */
(() => {
  "use strict";

  const ROOT = window;
  const SHARED = ROOT.PuppetClientVisualEffectsShared || null;
  const FEATURES = ROOT.PuppetClientPuppetFeatures || null;
  if (!FEATURES) {
    console.error("[Puppet Client Tunnel Vision] Puppet composer unavailable.");
    return;
  }
  if (!SHARED) {
    console.error("[Puppet Client Tunnel Vision] Shared visual effects model unavailable.");
    return;
  }

  const doc = ROOT.document || (typeof document !== "undefined" ? document : null);
  const LAYERS = ROOT.PuppetClientLayers || {};
  const TUNNEL_Z = Number(LAYERS.TUNNEL_VISION) || 2147482950;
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

  function makeNode(tag, id, style) {
    if (!doc || typeof doc.createElement !== "function") return null;
    const node = doc.createElement(tag);
    if (!node) return null;
    if (id) node.id = id;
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

  function clamp(value, min, max) {
    if (!Number.isFinite(value)) return min;
    return Math.max(min, Math.min(max, value));
  }

  function smoothingAlpha(smoothing, dtMs) {
    if (typeof SHARED.tunnelVisionSmoothingAlpha === "function") {
      const alpha = SHARED.tunnelVisionSmoothingAlpha(smoothing, dtMs);
      if (Number.isFinite(alpha)) return clamp(alpha, 0, 1);
    }
    if (!(smoothing > 0)) return 1;
    const time = Math.max(1, Number.isFinite(dtMs) ? dtMs : 16);
    return clamp(1 - Math.exp(-time / (25 + smoothing * 2.5)), 0, 1);
  }

  ROOT.PuppetClientPuppetFeatures.registerModule({
    id: "tunnel-vision",
    register(Puppet) {
      let state = SHARED.tunnelVisionDefaults();
      let closed = false;
      let root = null;
      let mask = null;
      let blurLayer = null;
      let currentFocus = { x: 0, y: 0 };
      let targetFocus = { x: 0, y: 0 };
      let focusReady = false;
      let cursorMoving = false;
      let pointerClientX = 0;
      let pointerClientY = 0;
      let hasPointerClient = false;
      let pointerPending = false;
      let pointerAttached = false;
      let pointerHandler = null;
      let lagTimer = null;
      let enterTimer = null;
      let exitTimer = null;
      let resizeTimer = null;
      let frameRequest = null;
      let lastFrameTime = 0;
      let lastApplyTime = 0;
      let lastPlanAnimated = false;
      let maskStyle = null;
      let blurStyle = null;
      let viewWidth = 1280;
      let viewHeight = 720;
      let listenersAttached = false;
      let mediaQuery = null;
      let mediaUsesListener = false;
      let reducedMotion = false;

      // Write only changed style properties. Plans usually keep most values
      // identical between frames; skipping equal writes avoids redundant
      // CSSOM work without changing the rendered result.
      function applyStyleValues(node, cache, values) {
        if (!node || !node.style || !values) return cache;
        const next = cache || Object.create(null);
        for (const key of Object.keys(values)) {
          const value = values[key];
          if (next[key] !== value) {
            next[key] = value;
            try { node.style[key] = value; } catch {}
          }
        }
        return next;
      }

      function readViewport() {
        const width = Number(ROOT.innerWidth);
        const height = Number(ROOT.innerHeight);
        viewWidth = Number.isFinite(width) && width > 0 ? width : 1280;
        viewHeight = Number.isFinite(height) && height > 0 ? height : 720;
      }

      // ---- Focus helpers ------------------------------------------------
      function clampFocus(point, width, height) {
        return {
          x: clamp(point && point.x, 0, width),
          y: clamp(point && point.y, 0, height)
        };
      }

      function updateFixedFocus() {
        readViewport();
        const focus = SHARED.tunnelVisionFixedFocus(state, viewWidth, viewHeight);
        currentFocus.x = clamp(focus && focus.x, 0, viewWidth);
        currentFocus.y = clamp(focus && focus.y, 0, viewHeight);
        targetFocus.x = currentFocus.x;
        targetFocus.y = currentFocus.y;
        focusReady = true;
      }

      function resetCursorFocus() {
        readViewport();
        currentFocus.x = viewWidth / 2;
        currentFocus.y = viewHeight / 2;
        targetFocus.x = currentFocus.x;
        targetFocus.y = currentFocus.y;
        focusReady = true;
        cursorMoving = false;
      }

      function clearLag() {
        if (lagTimer !== null && clearTimer) clearTimer(lagTimer);
        lagTimer = null;
      }

      // ---- Root/mask lifecycle ------------------------------------------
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
          // resize/visibility/reduced-motion listeners detached in beginExit.
          attachListeners();
          return;
        }
        if (!doc) return;
        root = makeNode("div", "pc-tunnel-vision-root", {
          position: "fixed",
          inset: "0",
          zIndex: String(TUNNEL_Z),
          pointerEvents: "none",
          overflow: "hidden"
        });
        if (!root) return;
        // The root alone carries the pc-tunnel-vision prefix; the mask and
        // Focus Blur layer are found through their owned root layer.
        mask = makeNode("div", "pc-ve-tunnel-mask", {
          position: "absolute",
          inset: "0",
          width: "100%",
          height: "100%",
          display: "none",
          pointerEvents: "none",
          backgroundColor: "transparent"
        });
        blurLayer = makeNode("div", "pc-ve-focus-blur", {
          position: "absolute",
          inset: "0",
          width: "100%",
          height: "100%",
          display: "none",
          pointerEvents: "none",
          backgroundColor: "transparent",
          backdropFilter: "none",
          "-webkit-backdrop-filter": "none",
          maskImage: "none",
          "-webkit-mask-image": "none"
        });
        lockPointerEvents(root);
        if (mask) {
          lockPointerEvents(mask);
          appendNode(root, mask);
        }
        if (blurLayer) {
          lockPointerEvents(blurLayer);
          appendNode(root, blurLayer);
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
        removeNode(mask);
        removeNode(blurLayer);
        removeNode(root);
        root = null;
        mask = null;
        blurLayer = null;
        focusReady = false;
        cursorMoving = false;
        hasPointerClient = false;
        pointerClientX = 0;
        pointerClientY = 0;
        pointerPending = false;
        lastPlanAnimated = false;
        maskStyle = null;
        blurStyle = null;
        currentFocus.x = 0;
        currentFocus.y = 0;
        targetFocus.x = 0;
        targetFocus.y = 0;
      }

      function beginExit(transitionMs) {
        clearLag();
        detachPointer();
        detachListeners();
        stopFrame();
        pointerPending = false;
        cursorMoving = false;
        lastPlanAnimated = false;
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

      function requestTick() {
        if (closed || !state.enabled || !root) {
          stopFrame();
          return;
        }
        if (doc && doc.visibilityState === "hidden") return;
        if (frameRequest !== null) return;
        lastFrameTime = 0;
        lastApplyTime = 0;
        frameRequest = scheduleFrame(frameTick);
      }

      function onLagTimer() {
        lagTimer = null;
        if (closed || !state.enabled || state.mode !== "cursor" || !hasPointerClient) return;
        pointerPending = true;
        requestTick();
      }

      function onPointerMove(event) {
        if (closed || !state.enabled || state.mode !== "cursor" || !event) return;
        const clientX = Number(event.clientX);
        const clientY = Number(event.clientY);
        if (!Number.isFinite(clientX) || !Number.isFinite(clientY)) return;
        pointerClientX = clientX;
        pointerClientY = clientY;
        hasPointerClient = true;
        if (doc && doc.visibilityState === "hidden") {
          // Record only the latest position while hidden; no target work,
          // timer or frame runs until the document is visible again.
          pointerPending = true;
          return;
        }
        const lag = clamp(Number(state.lag) || 0, 0, 300);
        if (lag > 0 && setTimer) {
          // Throttle to one pending timer; the latest pointer position is read
          // when it fires so rapid movement never stacks timers or work.
          if (lagTimer === null) lagTimer = setTimer(onLagTimer, lag);
          return;
        }
        pointerPending = true;
        requestTick();
      }

      // Convert the latest coalesced pointer position into the focus target.
      // Runs at most once per frame, never per pointer event.
      function applyPointerTarget() {
        pointerPending = false;
        if (!hasPointerClient) return false;
        readViewport();
        const rawTarget = typeof SHARED.tunnelVisionCursorTarget === "function"
          ? SHARED.tunnelVisionCursorTarget(state, viewWidth, viewHeight, pointerClientX, pointerClientY)
          : {
              x: viewWidth / 2 + (pointerClientX - viewWidth / 2) * (state.sensitivity / 100),
              y: viewHeight / 2 + (pointerClientY - viewHeight / 2) * (state.sensitivity / 100)
            };
        targetFocus.x = clamp(rawTarget && rawTarget.x, 0, viewWidth);
        targetFocus.y = clamp(rawTarget && rawTarget.y, 0, viewHeight);
        if (reducedMotion || !(Number(state.smoothing) > 0)) {
          currentFocus.x = targetFocus.x;
          currentFocus.y = targetFocus.y;
          cursorMoving = false;
        } else {
          cursorMoving = true;
        }
        return true;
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
        const nextX = currentFocus.x + (targetFocus.x - currentFocus.x) * alpha;
        const nextY = currentFocus.y + (targetFocus.y - currentFocus.y) * alpha;
        if (Math.abs(targetFocus.x - nextX) < 0.25 && Math.abs(targetFocus.y - nextY) < 0.25) {
          currentFocus.x = targetFocus.x;
          currentFocus.y = targetFocus.y;
          cursorMoving = false;
        } else {
          currentFocus.x = nextX;
          currentFocus.y = nextY;
        }
        return true;
      }

      // ---- Rendering ----------------------------------------------------
      function render() {
        if (closed || !state.enabled || !root || !mask) return null;
        readViewport();
        if (state.mode === "cursor") {
          if (!focusReady) resetCursorFocus();
          currentFocus.x = clamp(currentFocus.x, 0, viewWidth);
          currentFocus.y = clamp(currentFocus.y, 0, viewHeight);
          targetFocus.x = clamp(targetFocus.x, 0, viewWidth);
          targetFocus.y = clamp(targetFocus.y, 0, viewHeight);
        } else if (!focusReady || state.mode !== "cursor") {
          updateFixedFocus();
        }
        const plan = SHARED.tunnelVisionPlan(
          state, viewWidth, viewHeight, now(),
          currentFocus,
          { reducedMotion }
        );
        lastPlanAnimated = !!(plan && plan.animated);
        if (!plan || !plan.active) {
          if (mask) maskStyle = applyStyleValues(mask, maskStyle, { display: "none" });
          if (blurLayer) blurStyle = applyStyleValues(blurLayer, blurStyle, { display: "none" });
          return plan || null;
        }
        maskStyle = applyStyleValues(mask, maskStyle, plan.style);
        if (blurLayer) blurStyle = applyStyleValues(blurLayer, blurStyle, plan.blurStyle);
        return plan;
      }

      function ensureTick() {
        if (closed || !state.enabled || !root) {
          stopFrame();
          return;
        }
        if (doc && doc.visibilityState === "hidden") {
          stopFrame();
          return;
        }
        const cursorNeeded = state.mode === "cursor" && (pointerPending || cursorMoving);
        const needed = cursorNeeded || (!reducedMotion && lastPlanAnimated);
        if (needed && frameRequest === null) {
          lastFrameTime = 0;
          lastApplyTime = 0;
          frameRequest = scheduleFrame(frameTick);
        } else if (!needed && frameRequest !== null) {
          stopFrame();
        }
      }

      function frameTick(timestamp) {
        frameRequest = null;
        if (closed || !state.enabled || !root) return;
        if (doc && doc.visibilityState === "hidden") return;
        const hadPointer = pointerPending;
        if (hadPointer) applyPointerTarget();
        const current = Number.isFinite(timestamp) ? timestamp : now();
        const dt = lastFrameTime > 0
          ? clamp(current - lastFrameTime, 1, 200) : 16;
        const immediate = hadPointer || (state.mode === "cursor" && cursorMoving);
        const interval = immediate ? 0 : FRAME_INTERVAL_MS;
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
        const needMore = !reducedMotion && (
          (state.mode === "cursor" && cursorMoving) || lastPlanAnimated
        );
        if (needMore) {
          frameRequest = scheduleFrame(frameTick);
        } else {
          lastFrameTime = 0;
          lastApplyTime = 0;
        }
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
        if (hasPointerClient) {
          const next = typeof SHARED.tunnelVisionCursorTarget === "function"
            ? SHARED.tunnelVisionCursorTarget(state, width, height,
                pointerClientX, pointerClientY)
            : { x: width / 2, y: height / 2 };
          targetFocus.x = clamp(next && next.x, 0, width);
          targetFocus.y = clamp(next && next.y, 0, height);
          if (reducedMotion || !(Number(state.smoothing) > 0)) {
            currentFocus.x = targetFocus.x;
            currentFocus.y = targetFocus.y;
            cursorMoving = false;
          } else {
            cursorMoving = Math.abs(targetFocus.x - currentFocus.x) >= 0.25 ||
              Math.abs(targetFocus.y - currentFocus.y) >= 0.25;
          }
        } else {
          currentFocus.x = clamp(currentFocus.x, 0, width);
          currentFocus.y = clamp(currentFocus.y, 0, height);
          targetFocus.x = clamp(targetFocus.x, 0, width);
          targetFocus.y = clamp(targetFocus.y, 0, height);
        }
      }

      function onVisibilityChange() {
        if (closed || !root) return;
        if (doc && doc.visibilityState === "hidden") {
          stopFrame();
          return;
        }
        if (pointerPending) applyPointerTarget();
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
            currentFocus.x = targetFocus.x;
            currentFocus.y = targetFocus.y;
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
          pointerPending = false;
          cursorMoving = false;
          if (state.mode === "cursor") resetCursorFocus();
          else updateFixedFocus();
        }
        syncPointer();
        render();
        ensureTick();
      }

      // ---- Commands -----------------------------------------------------
      const defaultPayload = SHARED.tunnelVisionDefaults();
      const unregisterSet = Puppet.registerCommand("tunnel-vision.set", payload => {
        if (closed) throw new Error("Tunnel Vision is unavailable.");
        const next = SHARED.normaliseTunnelVision(payload);
        if (!next) throw new TypeError("Tunnel Vision settings are invalid.");
        applyState(next);
        return clone(state);
      }, {
        controlId: "tunnel-vision",
        action: "set",
        defaultPayload
      });

      const unregisterClear = Puppet.registerCommand("tunnel-vision.clear", () => {
        if (closed) throw new Error("Tunnel Vision is unavailable.");
        state = SHARED.tunnelVisionDefaults();
        clearLag();
        cursorMoving = false;
        detachPointer();
        removeRootImmediate();
        return clone(state);
      }, { controlId: "tunnel-vision", action: "clear" });

      const unregisterGet = Puppet.registerCommand("tunnel-vision.get", () => {
        if (closed) throw new Error("Tunnel Vision is unavailable.");
        return clone(state);
      }, { controlId: "tunnel-vision", action: "get" });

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

  console.info("[Puppet Client Tunnel Vision] Puppet executor registered.");
})();
