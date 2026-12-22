/* Puppet Client Distortion executor: one click-through visual layer and one
 * reusable SVG filter for Chromatic Aberration and Screen Warping. All visual
 * definitions come from PuppetClientVisualEffectsShared so the Puppeteer
 * preview and the Puppet screen use the same model.
 */
(() => {
  "use strict";

  const ROOT = window;
  const SHARED = ROOT.PuppetClientVisualEffectsShared || null;
  const FEATURES = ROOT.PuppetClientPuppetFeatures || null;
  if (!FEATURES) {
    console.error("[Puppet Client Distortion] Puppet composer unavailable.");
    return;
  }
  if (!SHARED) {
    console.error("[Puppet Client Distortion] Shared visual effects model unavailable.");
    return;
  }

  const doc = ROOT.document || (typeof document !== "undefined" ? document : null);
  const LAYERS = ROOT.PuppetClientLayers || {};
  const DISTORTION_Z = Number(LAYERS.DISTORTION) || 2147482800;
  const FILTER_PREFIX = "pc-distortion-puppet";
  const FRAME_INTERVAL_MS = 80;
  const BAND_POOL_SIZE = 5;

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

  const BASE_LAYER_STYLE = {
    position: "absolute",
    inset: "0",
    display: "none",
    pointerEvents: "none"
  };

  ROOT.PuppetClientPuppetFeatures.registerModule({
    id: "distortion",
    register(Puppet) {
      let state = SHARED.distortionDefaults();
      let closed = false;
      let root = null;
      let layerNodes = null;
      let glitchBandNodes = [];
      let glitchFlashNode = null;
      let filterHost = null;
      let canvasTarget = null;
      let canvasOriginalFilter = "";
      let canvasAppliedFilter = "";
      let lastSvgKey = null;
      let lastFilterShape = "";
      let lastFrameAt = 0;
      let frameRequest = null;
      let resizeTimer = null;
      let listenersAttached = false;
      let mediaQuery = null;
      let mediaUsesListener = false;
      let reducedMotion = false;

      // ---- Canvas filter ownership -------------------------------------
      // Only the inline filter value we wrote is restored. If another mod or
      // the game replaces the canvas/filter while we are active, we never
      // clobber the newer value or the new canvas.
      function restoreCanvasFilter() {
        if (canvasTarget) {
          try {
            if (canvasAppliedFilter && canvasTarget.style &&
                canvasTarget.style.filter === canvasAppliedFilter) {
              canvasTarget.style.filter = canvasOriginalFilter;
            }
          } catch {}
        }
        canvasTarget = null;
        canvasOriginalFilter = "";
        canvasAppliedFilter = "";
      }

      function resolveCanvas() {
        let next = null;
        try {
          if (doc && typeof doc.getElementById === "function") {
            next = doc.getElementById("MainCanvas");
          }
          if (!next && doc && typeof doc.querySelector === "function") {
            next = doc.querySelector("canvas");
          }
          if (!next && doc && typeof doc.getElementsByTagName === "function") {
            next = doc.getElementsByTagName("canvas")?.[0] || null;
          }
        } catch {
          next = null;
        }
        if (next !== canvasTarget) {
          restoreCanvasFilter();
          canvasTarget = next;
          if (canvasTarget && canvasTarget.style) {
            canvasOriginalFilter = typeof canvasTarget.style.filter === "string"
              ? canvasTarget.style.filter : "";
          }
        }
        return canvasTarget;
      }

      function setFilterAttribute(node, name, value) {
        if (!node) return;
        try {
          if (typeof node.getAttribute === "function" &&
              node.getAttribute(name) === value) return;
          node.setAttribute(name, value);
        } catch {}
      }

      // Reuse the existing SVG filter primitives while animation only changes
      // their attributes. Rebuild the small filter block only when the effect
      // combination (its structure) changes.
      function updateFilterAttributes(svg) {
        if (!filterHost || typeof filterHost.querySelector !== "function") return false;
        try {
          const turbulence = /<feTurbulence\b[^>]*\bbaseFrequency="([^"]+)"[^>]*\bseed="([^"]+)"/.exec(svg);
          const displacement = /<feDisplacementMap\b[^>]*\bscale="([^"]+)"/.exec(svg);
          const offsets = [];
          const offsetPattern = /<feOffset\b[^>]*\bdx="([^"]+)"/g;
          let match = offsetPattern.exec(svg);
          while (match) {
            offsets.push(match[1]);
            match = offsetPattern.exec(svg);
          }
          const turbulenceNode = turbulence ? filterHost.querySelector("feTurbulence") : null;
          const displacementNode = displacement ? filterHost.querySelector("feDisplacementMap") : null;
          const offsetNodes = offsets.length ? filterHost.querySelectorAll("feOffset") : null;
          if (turbulence && !turbulenceNode) return false;
          if (displacement && !displacementNode) return false;
          if (offsets.length && (!offsetNodes || offsetNodes.length !== offsets.length)) return false;
          if (turbulenceNode) {
            setFilterAttribute(turbulenceNode, "baseFrequency", turbulence[1]);
            setFilterAttribute(turbulenceNode, "seed", turbulence[2]);
          }
          if (displacementNode) {
            setFilterAttribute(displacementNode, "scale", displacement[1]);
          }
          if (offsetNodes) {
            for (let index = 0; index < offsets.length; index += 1) {
              setFilterAttribute(offsetNodes[index], "dx", offsets[index]);
            }
          }
          return true;
        } catch {
          return false;
        }
      }

      function applyCanvasFilter(canvasPlan) {
        if (!canvasPlan || !canvasPlan.active ||
            !canvasPlan.styleValue || canvasPlan.styleValue === "none") {
          restoreCanvasFilter();
          if (filterHost) {
            try { filterHost.innerHTML = ""; } catch {}
          }
          lastSvgKey = null;
          lastFilterShape = "";
          return;
        }
        if (!filterHost) return;
        const svg = String(canvasPlan.svg || "");
        const shape = String(canvasPlan.id || "") + "|" +
          (svg.includes("<feTurbulence") ? "w" : "-") +
          (svg.includes('result="pcRed"') ? "c" : "-");
        if (svg !== lastSvgKey || shape !== lastFilterShape) {
          let updatedInPlace = false;
          if (shape === lastFilterShape && lastFilterShape !== "" && svg) {
            updatedInPlace = updateFilterAttributes(svg);
          }
          if (!updatedInPlace) {
            try {
              if (filterHost.innerHTML !== svg) filterHost.innerHTML = svg;
            } catch {}
          }
          lastSvgKey = svg;
          lastFilterShape = shape;
        }
        const target = resolveCanvas();
        if (!target || !target.style) return;
        try {
          if (target.style.filter !== canvasPlan.styleValue) {
            target.style.filter = canvasPlan.styleValue;
          }
          // Browsers may serialize the assigned filter (for example, quoting
          // the URL). Store the read-back form so restore compares the value
          // the browser actually holds, not the raw input string.
          canvasAppliedFilter = target.style.filter || canvasPlan.styleValue;
        } catch {
          // A partially mocked canvas without a writable filter must not
          // break the overlay rendering path.
        }
      }

      // ---- Layer DOM ----------------------------------------------------
      function ensureRoot() {
        if (root || !doc) return;
        root = makeNode("div", "pc-distortion-root", "", {
          position: "fixed",
          inset: "0",
          zIndex: String(DISTORTION_Z),
          pointerEvents: "none",
          overflow: "hidden",
          isolation: "isolate",
          contain: "layout paint"
        });
        if (!root) return;
        lockPointerEvents(root);

        // Only the root uses the pc-distortion prefix so runtime/tests can
        // identify the single owned layer without matching child elements.
        layerNodes = {
          haze: makeNode("div", "pc-ve-haze", "", BASE_LAYER_STYLE),
          color: makeNode("div", "pc-ve-color", "", BASE_LAYER_STYLE),
          colorTint: makeNode("div", "pc-ve-color-tint", "", BASE_LAYER_STYLE),
          noise: makeNode("div", "pc-ve-noise", "", BASE_LAYER_STYLE),
          glitch: makeNode("div", "pc-ve-glitch", "", {
            ...BASE_LAYER_STYLE,
            overflow: "hidden"
          }),
          vignette: makeNode("div", "pc-ve-vignette", "", BASE_LAYER_STYLE)
        };
        const order = ["haze", "color", "colorTint", "noise", "glitch", "vignette"];
        for (const key of order) {
          const node = layerNodes[key];
          if (!node) continue;
          lockPointerEvents(node);
          appendNode(root, node);
        }

        glitchBandNodes = [];
        for (let index = 0; index < BAND_POOL_SIZE; index += 1) {
          const band = makeNode("div", "pc-ve-glitch-band-" + index,
            "pc-ve-glitch-band", {
              ...BASE_LAYER_STYLE
            });
          if (!band) continue;
          try { if (band.dataset) band.dataset.band = String(index); } catch {}
          lockPointerEvents(band);
          appendNode(layerNodes.glitch, band);
          glitchBandNodes.push(band);
        }
        glitchFlashNode = makeNode("div", "pc-ve-glitch-flash",
          "pc-ve-glitch-flash", BASE_LAYER_STYLE);
        if (glitchFlashNode) {
          lockPointerEvents(glitchFlashNode);
          appendNode(layerNodes.glitch, glitchFlashNode);
        }

        filterHost = makeNode("div", "pc-ve-filter-host", "", {
          position: "absolute",
          width: "0",
          height: "0",
          overflow: "hidden",
          pointerEvents: "none"
        });
        if (filterHost) appendNode(root, filterHost);

        const host = doc.documentElement || doc.body || null;
        appendNode(host, root);
        attachListeners();
      }

      function applyLayer(node, entry) {
        if (!node) return;
        const style = entry && entry.style ? entry.style : BASE_LAYER_STYLE;
        Object.assign(node.style, style);
        lockPointerEvents(node);
      }

      function applyGlitch(glitch) {
        if (!layerNodes || !layerNodes.glitch) return;
        const container = layerNodes.glitch;
        const visible = !!(glitch && glitch.visible);
        container.style.display = visible ? "block" : "none";
        lockPointerEvents(container);
        const bands = glitch && Array.isArray(glitch.bands) ? glitch.bands : [];
        for (let index = 0; index < glitchBandNodes.length; index += 1) {
          const node = glitchBandNodes[index];
          const entry = bands[index];
          if (entry && entry.style) {
            Object.assign(node.style, entry.style);
          } else {
            Object.assign(node.style, BASE_LAYER_STYLE, { display: "none" });
          }
          lockPointerEvents(node);
        }
        if (glitchFlashNode) {
          const flash = glitch && glitch.flash && glitch.flash.style
            ? glitch.flash.style : BASE_LAYER_STYLE;
          Object.assign(glitchFlashNode.style, flash);
          lockPointerEvents(glitchFlashNode);
        }
      }

      // ---- Rendering ----------------------------------------------------
      function syncAnimation(animated) {
        const needed = !closed && state.enabled && root && !reducedMotion &&
          animated === true;
        if (needed) {
          if (frameRequest === null) frameRequest = scheduleFrame(animationTick);
        } else if (frameRequest !== null) {
          cancelFrame(frameRequest);
          frameRequest = null;
        }
      }

      function animationTick() {
        frameRequest = null;
        if (closed || !state.enabled || !root) return;
        if (doc && doc.visibilityState === "hidden") return;
        const timestamp = now();
        if (timestamp - lastFrameAt < FRAME_INTERVAL_MS) {
          frameRequest = scheduleFrame(animationTick);
          return;
        }
        lastFrameAt = timestamp;
        render();
      }

      function render() {
        if (closed) return;
        reducedMotion = prefersReducedMotion();
        if (!state.enabled) {
          removeRoot();
          return;
        }
        const { width, height } = viewport();
        const plan = SHARED.distortionPlan(state, width, height, now(), {
          idPrefix: FILTER_PREFIX,
          reducedMotion
        });
        const visible = !!(plan && (plan.active ||
          (plan.canvas && plan.canvas.active)));
        if (!visible) {
          removeRoot();
          return;
        }
        ensureRoot();
        if (!root) return;
        const layers = plan.layers || {};
        applyLayer(layerNodes.haze, layers.haze);
        applyLayer(layerNodes.color, layers.color);
        applyLayer(layerNodes.colorTint, layers.colorTint);
        applyLayer(layerNodes.noise, layers.noise);
        applyGlitch(plan.glitch);
        applyLayer(layerNodes.vignette, layers.vignette);
        applyCanvasFilter(plan.canvas);
        syncAnimation(plan.animated === true);
      }

      // ---- Lifecycle/listeners ------------------------------------------
      function onResize() {
        if (closed || !root) return;
        if (resizeTimer !== null && clearTimer) clearTimer(resizeTimer);
        resizeTimer = null;
        if (!setTimer) {
          render();
          return;
        }
        resizeTimer = setTimer(() => {
          resizeTimer = null;
          if (!closed && root) render();
        }, 120);
      }

      function onVisibilityChange() {
        if (closed || !root) return;
        if (doc && doc.visibilityState === "hidden") {
          if (frameRequest !== null) {
            cancelFrame(frameRequest);
            frameRequest = null;
          }
          return;
        }
        render();
      }

      function onMediaChange(event) {
        reducedMotion = event && typeof event.matches === "boolean"
          ? event.matches : prefersReducedMotion();
        if (closed || !root) return;
        render();
      }

      function attachListeners() {
        if (listenersAttached) return;
        reducedMotion = prefersReducedMotion();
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

      function removeRoot() {
        detachListeners();
        if (frameRequest !== null) {
          cancelFrame(frameRequest);
          frameRequest = null;
        }
        lastFrameAt = 0;
        restoreCanvasFilter();
        if (filterHost) {
          try { filterHost.innerHTML = ""; } catch {}
        }
        lastSvgKey = null;
        lastFilterShape = "";
        if (layerNodes) {
          for (const node of Object.values(layerNodes)) removeNode(node);
        }
        for (const band of glitchBandNodes) removeNode(band);
        removeNode(glitchFlashNode);
        removeNode(filterHost);
        removeNode(root);
        root = null;
        layerNodes = null;
        glitchBandNodes = [];
        glitchFlashNode = null;
        filterHost = null;
      }

      // ---- Commands -----------------------------------------------------
      const defaultPayload = SHARED.distortionDefaults();
      const unregisterSet = Puppet.registerCommand("distortion.set", payload => {
        if (closed) throw new Error("Distortion is unavailable.");
        const next = SHARED.normaliseDistortion(payload);
        if (!next) throw new TypeError("Distortion settings are invalid.");
        state = next;
        if (state.enabled) render();
        else removeRoot();
        return clone(state);
      }, {
        controlId: "distortion",
        action: "set",
        defaultPayload
      });

      const unregisterClear = Puppet.registerCommand("distortion.clear", () => {
        if (closed) throw new Error("Distortion is unavailable.");
        state = SHARED.distortionDefaults();
        removeRoot();
        return clone(state);
      }, { controlId: "distortion", action: "clear" });

      const unregisterGet = Puppet.registerCommand("distortion.get", () => {
        if (closed) throw new Error("Distortion is unavailable.");
        return clone(state);
      }, { controlId: "distortion", action: "get" });

      if (state.enabled) render();

      return () => {
        closed = true;
        removeRoot();
        try { unregisterSet?.(); } catch {}
        try { unregisterClear?.(); } catch {}
        try { unregisterGet?.(); } catch {}
      };
    }
  });

  console.info("[Puppet Client Distortion] Puppet executor registered.");
})();
