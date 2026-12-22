/* Puppet Client Text Pulses executor.
 * Schedules random words or sentences from the configured pool on the Puppet's
 * own screen and renders a coloured visual pulse with each event. Supports a
 * single pulse mode and overlapping or queued burst sequences. All scheduling
 * and rendering stays local: the Puppet only receives configuration updates
 * through the standard control command path.
 */
(() => {
  "use strict";

  const ROOT = window;
  const FEATURES = ROOT.PuppetClientPuppetFeatures || null;
  const SHARED = ROOT.PuppetClientTextPulsesShared || null;
  if (!FEATURES) {
    console.error("[Puppet Client Text Pulses] Puppet composer unavailable.");
    return;
  }
  if (!SHARED) {
    console.error("[Puppet Client Text Pulses] Shared Text Pulses model unavailable.");
    return;
  }

  const LAYERS = ROOT.PuppetClientLayers || {};
  const LAYER_Z = Number(LAYERS.TEXT_PULSES) || 2147483250;
  const STYLE_ID = "pc-text-pulses-style";
  const EXIT_MS = 280;
  const PULSE_RING_DELAY_MS = 70;
  const PULSE_REMOVE_MS = 90;

  const setTimer = typeof ROOT.setTimeout === "function"
    ? (fn, ms) => ROOT.setTimeout(fn, ms)
    : (typeof setTimeout === "function" ? (fn, ms) => setTimeout(fn, ms) : null);
  const clearTimer = typeof ROOT.clearTimeout === "function"
    ? id => ROOT.clearTimeout(id)
    : (typeof clearTimeout === "function" ? id => clearTimeout(id) : null);

  function prefersReducedMotion() {
    try {
      return typeof ROOT.matchMedia === "function" &&
        ROOT.matchMedia("(prefers-reduced-motion: reduce)").matches === true;
    } catch (_) {
      return false;
    }
  }

  const STYLE_TEXT = `
    .pc-tp-layer{position:fixed;inset:0;overflow:hidden;pointer-events:none;isolation:isolate}
    .pc-tp-text{position:absolute;left:0;top:0;margin:0;padding:0;box-sizing:border-box;font-family:"Segoe UI",system-ui,-apple-system,sans-serif;line-height:1.25;text-align:center;white-space:pre-wrap;overflow-wrap:anywhere;word-break:break-word;user-select:none;pointer-events:none;will-change:transform,opacity;text-rendering:optimizeLegibility}
    .pc-tp-pulse{position:absolute;left:0;top:0;border-radius:50%;pointer-events:none;will-change:transform,opacity;transform:translate(-50%,-50%) scale(.2);opacity:0;animation-fill-mode:forwards;animation-timing-function:ease-out}
    @keyframes pcTpPulse{0%{transform:translate(-50%,-50%) scale(.2);opacity:var(--pc-tp-pulse-opacity,.65)}100%{transform:translate(-50%,-50%) scale(1);opacity:0}}
    .pc-tp-text.pc-tp-in-fade{animation:pcTpInFade .24s ease-out both}
    .pc-tp-text.pc-tp-in-pop{animation:pcTpInPop .3s cubic-bezier(.2,.9,.3,1.25) both}
    .pc-tp-text.pc-tp-in-slide{animation:pcTpInSlide .28s ease-out both}
    .pc-tp-text.pc-tp-out-fade{animation:pcTpOutFade ${EXIT_MS}ms ease-in both}
    .pc-tp-text.pc-tp-out-shrink{animation:pcTpOutShrink ${EXIT_MS}ms ease-in both}
    @keyframes pcTpInFade{from{opacity:0}to{opacity:var(--pc-tp-opacity,1)}}
    @keyframes pcTpInPop{from{transform:scale(.72);opacity:0}to{transform:scale(1);opacity:var(--pc-tp-opacity,1)}}
    @keyframes pcTpInSlide{from{transform:translateY(14px);opacity:0}to{transform:translateY(0);opacity:var(--pc-tp-opacity,1)}}
    @keyframes pcTpOutFade{from{opacity:var(--pc-tp-opacity,1)}to{opacity:0}}
    @keyframes pcTpOutShrink{from{transform:scale(1);opacity:var(--pc-tp-opacity,1)}to{transform:scale(.8);opacity:0}}
    @media(prefers-reduced-motion:reduce){
      .pc-tp-text.pc-tp-in-fade,.pc-tp-text.pc-tp-in-pop,.pc-tp-text.pc-tp-in-slide,.pc-tp-text.pc-tp-out-fade,.pc-tp-text.pc-tp-out-shrink{animation-duration:1ms}
      .pc-tp-pulse{animation-duration:1ms!important}
    }
  `;

  const clone = value => value == null ? null : JSON.parse(JSON.stringify(value));
  const doc = () => ROOT.document || (typeof document !== "undefined" ? document : null);

  function viewport() {
    const width = Number(ROOT.innerWidth);
    const height = Number(ROOT.innerHeight);
    return {
      width: Number.isFinite(width) && width > 0 ? width : 1280,
      height: Number.isFinite(height) && height > 0 ? height : 720
    };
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

  function setStyleProperty(style, name, value) {
    if (!style) return;
    try {
      if (typeof style.setProperty === "function") style.setProperty(name, value);
      else style[name] = value;
    } catch {
      try { style[name] = value; } catch {}
    }
  }

  FEATURES.registerModule({
    id: "text-pulses",

    register(Puppet) {
      let state = SHARED.textPulsesDefaults();
      let closed = false;
      let layer = null;
      let styleNode = null;
      let lastEntryId = null;

      const activeNodes = new Set();
      const textPool = [];
      const pulsePool = [];
      const scheduleTimers = new Set();
      const lifeTimers = new Set();

      // ---- Timer helpers ----------------------------------------------------
      function schedule(fn, ms, bucket) {
        if (typeof setTimer !== "function") return null;
        const entry = { id: null };
        bucket.add(entry);
        const wrapped = () => {
          bucket.delete(entry);
          if (closed) return;
          try { fn(); } catch (error) {
            console.warn("[Puppet Client Text Pulses] Scheduled task failed:", error);
          }
        };
        try {
          entry.id = setTimer(wrapped, Math.max(0, Number(ms) || 0));
        } catch {
          bucket.delete(entry);
          return null;
        }
        if (entry.id === null || entry.id === undefined) bucket.delete(entry);
        return entry;
      }

      function cancelEntry(entry, bucket) {
        if (!entry) return;
        bucket.delete(entry);
        if (entry.id !== null && entry.id !== undefined && typeof clearTimer === "function") {
          try { clearTimer(entry.id); } catch {}
        }
      }

      function cancelBucket(bucket) {
        for (const entry of [...bucket]) cancelEntry(entry, bucket);
      }

      function cancelSchedule() {
        cancelBucket(scheduleTimers);
      }

      function cancelLifeTimers() {
        cancelBucket(lifeTimers);
      }

      // ---- DOM scaffolding --------------------------------------------------
      function ensureLayer() {
        if (closed) return null;
        const document = doc();
        if (!document) return null;
        if (!styleNode) {
          const head = document.head || document.documentElement || document.body;
          if (head && typeof document.createElement === "function") {
            styleNode = document.createElement("style");
            styleNode.id = STYLE_ID;
            styleNode.textContent = STYLE_TEXT;
            appendNode(head, styleNode);
          }
        }
        if (!layer && typeof document.createElement === "function") {
          layer = document.createElement("div");
          layer.id = "pc-text-pulses-layer";
          layer.className = "pc-tp-layer";
          try { layer.setAttribute("aria-hidden", "true"); } catch {}
          if (layer.style) {
            layer.style.position = "fixed";
            layer.style.inset = "0";
            layer.style.zIndex = String(LAYER_Z);
            layer.style.pointerEvents = "none";
            layer.style.overflow = "hidden";
          }
          const parent = document.documentElement || document.body;
          appendNode(parent, layer);
        }
        return layer;
      }

      function removeLayer() {
        removeNode(layer);
        layer = null;
      }

      function removeStyleNode() {
        if (!styleNode) return;
        removeNode(styleNode);
        styleNode = null;
      }

      function acquireNode(pool, kind) {
        while (pool.length) {
          const node = pool.pop();
          if (node && !node.parentNode) return node;
        }
        const document = doc();
        if (!document || typeof document.createElement !== "function") return null;
        const node = document.createElement("div");
        node.__pcTextPulsesKind = kind;
        return node;
      }

      function releaseNode(node, pool) {
        if (!node) return;
        removeNode(node);
        if (node.style) {
          try { node.style.animation = ""; } catch {}
        }
        if (pool.length < 14) {
          node.className = "";
          try { node.textContent = ""; } catch {}
          pool.push(node);
        }
      }

      function clearActiveNodes() {
        for (const node of [...activeNodes]) {
          activeNodes.delete(node);
          if (node.__pcTextPulsesKind === "pulse") releaseNode(node, pulsePool);
          else releaseNode(node, textPool);
        }
      }

      // ---- Rendering --------------------------------------------------------
      function applyTextStyle(node, appearance, maxWidth) {
        const style = node.style;
        if (!style) return;
        const opacity = Math.max(0.1, Math.min(1, Number(appearance.opacity) / 100));
        style.position = "absolute";
        style.left = "0px";
        style.top = "0px";
        style.maxWidth = maxWidth + "px";
        style.boxSizing = "border-box";
        style.fontFamily = "\"Segoe UI\", system-ui, -apple-system, sans-serif";
        style.fontSize = appearance.fontSize + "px";
        style.lineHeight = "1.25";
        style.fontWeight = SHARED.WEIGHT_CSS[appearance.weight] || "700";
        style.color = appearance.color;
        style.opacity = String(opacity);
        setStyleProperty(style, "--pc-tp-opacity", String(opacity));
        style.textAlign = "center";
        style.whiteSpace = "pre-wrap";
        style.overflowWrap = "anywhere";
        style.wordBreak = "break-word";
        style.userSelect = "none";
        style.pointerEvents = "none";
        style.willChange = "transform, opacity";
        style.textShadow = appearance.shadow
          ? "0 2px 12px rgba(0, 0, 0, 0.78), 0 0 2px rgba(0, 0, 0, 0.85)"
          : "none";
        const stroke = appearance.outline ? "1px rgba(8, 4, 12, 0.92)" : "0";
        setStyleProperty(style, "-webkit-text-stroke", stroke);
        style.paintOrder = appearance.outline ? "stroke fill" : "";
      }

      function measureBox(node, text, appearance, maxWidth) {
        try {
          if (typeof node.getBoundingClientRect === "function") {
            const rect = node.getBoundingClientRect();
            if (rect && Number.isFinite(rect.width) && Number.isFinite(rect.height) &&
                rect.width > 0 && rect.height > 0) {
              return {
                width: Math.min(maxWidth, Math.max(1, rect.width)),
                height: Math.max(1, rect.height)
              };
            }
          }
        } catch {}
        const lines = String(text).split(/\r\n|\r|\n/);
        const longest = lines.reduce((max, line) => Math.max(max, Array.from(line).length), 0);
        const charWidth = appearance.fontSize * 0.58;
        const estimated = Math.max(appearance.fontSize * 0.6, longest * charWidth);
        const width = Math.max(1, Math.min(maxWidth, estimated));
        const wrappedLines = Math.max(1, Math.ceil((longest * charWidth) / Math.max(1, maxWidth)));
        return {
          width,
          height: Math.max(appearance.fontSize, wrappedLines * appearance.fontSize * 1.3)
        };
      }

      function createPulseRing(cx, cy, ringIndex, currentViewport) {
        if (!layer) return;
        const pulse = state.pulse;
        const node = acquireNode(pulsePool, "pulse");
        if (!node) return;
        node.__pcTextPulsesKind = "pulse";
        const minDim = Math.min(currentViewport.width, currentViewport.height);
        const sizePx = Math.max(24, Math.round(minDim * (pulse.size / 100) * (1 + ringIndex * 0.28)));
        const peak = SHARED.pulsePeakOpacity(pulse.intensity);
        const delay = ringIndex * PULSE_RING_DELAY_MS;
        const duration = Math.max(50, pulse.durationMs);
        node.className = "pc-tp-pulse";
        const style = node.style;
        if (style) {
          style.position = "absolute";
          style.left = Math.round(cx) + "px";
          style.top = Math.round(cy) + "px";
          style.width = sizePx + "px";
          style.height = sizePx + "px";
          style.borderRadius = "50%";
          style.pointerEvents = "none";
          style.background = "radial-gradient(circle, " +
            SHARED.hexToRgba(pulse.color, peak) + " 0%, " +
            SHARED.hexToRgba(pulse.color, peak * 0.55) + " 34%, " +
            SHARED.hexToRgba(pulse.color, 0) + " 70%)";
          style.transform = "translate(-50%, -50%) scale(0.2)";
          style.opacity = "0";
          setStyleProperty(style, "--pc-tp-pulse-opacity", String(peak));
          style.animation = "pcTpPulse " + duration + "ms ease-out " + delay + "ms forwards";
        }
        appendNode(layer, node);
        activeNodes.add(node);
        let animated = false;
        if (typeof node.animate === "function" && !prefersReducedMotion()) {
          try {
            const offset = SHARED.pulseFadeOffset(pulse.fadeSpeed);
            const frames = offset > 0
              ? [
                  { transform: "translate(-50%, -50%) scale(0.2)", opacity: peak, offset: 0 },
                  { transform: "translate(-50%, -50%) scale(" + Math.round((0.55 + 0.45 * offset) * 100) / 100 + ")", opacity: peak, offset },
                  { transform: "translate(-50%, -50%) scale(1)", opacity: 0, offset: 1 }
                ]
              : [
                  { transform: "translate(-50%, -50%) scale(0.2)", opacity: peak, offset: 0 },
                  { transform: "translate(-50%, -50%) scale(1)", opacity: 0, offset: 1 }
                ];
            node.animate(frames, { duration, delay, easing: "ease-out", fill: "forwards" });
            if (style) style.animation = "none";
            animated = true;
          } catch {
            animated = false;
          }
        }
        if (!animated && style) {
          style.animation = "pcTpPulse " + duration + "ms ease-out " + delay + "ms forwards";
        }
        schedule(() => {
          activeNodes.delete(node);
          releaseNode(node, pulsePool);
        }, duration + delay + PULSE_REMOVE_MS, lifeTimers);
      }

      function renderTextEvent(entry, fixedPosition) {
        if (!layer || !entry) return null;
        const node = acquireNode(textPool, "text");
        if (!node) return null;
        node.__pcTextPulsesKind = "text";
        const currentViewport = viewport();
        const appearance = state.appearance;
        const maxWidth = SHARED.maxTextWidth(currentViewport, state.position);
        node.textContent = entry.text;
        applyTextStyle(node, appearance, maxWidth);
        // Measure and place the text before adding the entrance animation
        // class, so a scale transform cannot shrink the measured box.
        node.className = "pc-tp-text";
        appendNode(layer, node);
        activeNodes.add(node);

        const box = fixedPosition && fixedPosition.box
          ? fixedPosition.box
          : measureBox(node, entry.text, appearance, maxWidth);
        const position = fixedPosition && fixedPosition.position
          ? fixedPosition.position
          : SHARED.computePosition(currentViewport, box, state.position, Math.random);
        if (node.style) {
          node.style.left = position.x + "px";
          node.style.top = position.y + "px";
        }
        const entrance = appearance.entrance;
        if (entrance !== "none") {
          node.className = "pc-tp-text pc-tp-in-" + entrance;
        }

        const centerX = position.x + box.width / 2;
        const centerY = position.y + box.height / 2;
        for (let index = 0; index < state.pulse.count; index += 1) {
          createPulseRing(centerX, centerY, index, currentViewport);
        }

        const displayMs = Math.max(100, appearance.durationMs);
        const exit = appearance.exit;
        const finishText = () => {
          activeNodes.delete(node);
          releaseNode(node, textPool);
        };
        schedule(() => {
          if (exit === "none") {
            finishText();
            return;
          }
          node.className = "pc-tp-text pc-tp-out-" + exit;
          schedule(finishText, EXIT_MS + 20, lifeTimers);
        }, displayMs, lifeTimers);

        return { position, box };
      }

      // ---- Scheduling -------------------------------------------------------
      function pickCurrentEntry(options) {
        const opts = options || {};
        return SHARED.pickEntry(state.pool, {
          lastId: lastEntryId,
          excludeIds: opts.excludeIds || null,
          allowRepeats: state.allowRepeats,
          rng: Math.random
        });
      }

      function scheduleNext() {
        if (closed || !state.enabled) return;
        const delay = SHARED.intervalMs(state.interval);
        schedule(() => {
          if (closed || !state.enabled) return;
          runCycle();
        }, delay, scheduleTimers);
      }

      function fireSingle() {
        const entry = pickCurrentEntry();
        if (!entry) return false;
        lastEntryId = entry.id;
        renderTextEvent(entry, null);
        return true;
      }

      function fireBurst() {
        const usedIds = new Set();
        let fired = 0;
        let first = null;

        const finish = () => {
          scheduleNext();
        };

        const fireStep = () => {
          if (closed || !state.enabled) return;
          const burst = state.burst;
          const stepCount = Math.max(1, burst.count);
          const entry = pickCurrentEntry({
            excludeIds: burst.distinctEntries ? usedIds : null
          });
          if (!entry) {
            if (fired === 0) finish();
            return;
          }
          lastEntryId = entry.id;
          usedIds.add(entry.id);
          const reuse = first && burst.newPosition === false
            ? { position: first.position, box: first.box }
            : null;
          const result = renderTextEvent(entry, reuse);
          if (!first && result) first = result;
          fired += 1;
          if (fired >= stepCount) {
            // Schedule the next burst from the last pulse of this burst.
            finish();
            return;
          }
          const gap = Math.max(0, burst.gapMs);
          const delay = gap + (burst.overlap ? 0 : (state.appearance.durationMs + EXIT_MS + 20));
          schedule(fireStep, delay, scheduleTimers);
        };

        fireStep();
      }

      function runCycle() {
        if (closed || !state.enabled) return;
        if (state.mode === "burst") {
          fireBurst();
          return;
        }
        const fired = fireSingle();
        if (!fired) {
          // Empty or fully disabled pool: wait for the next interval.
        }
        scheduleNext();
      }

      // ---- State application ------------------------------------------------
      function applyState(next) {
        state = SHARED.sanitiseTextPulses(next);
        cancelSchedule();
        if (!state.enabled) {
          cancelLifeTimers();
          clearActiveNodes();
          removeLayer();
          removeStyleNode();
          return clone(state);
        }
        ensureLayer();
        scheduleNext();
        return clone(state);
      }

      const defaultPayload = SHARED.textPulsesDefaults();

      const unregisterSet = Puppet.registerCommand("text-pulses.set", payload => {
        if (closed) throw new Error("Text Pulses is unavailable.");
        const next = SHARED.normaliseTextPulses(payload);
        if (!next) throw new TypeError("Text Pulses settings are invalid.");
        return applyState(next);
      }, {
        controlId: "text-pulses",
        action: "set",
        defaultPayload
      });

      const unregisterClear = Puppet.registerCommand("text-pulses.clear", () => {
        if (closed) throw new Error("Text Pulses is unavailable.");
        return applyState(SHARED.textPulsesDefaults());
      }, { controlId: "text-pulses", action: "clear" });

      const unregisterGet = Puppet.registerCommand("text-pulses.get", () => {
        if (closed) throw new Error("Text Pulses is unavailable.");
        return clone(state);
      }, { controlId: "text-pulses", action: "get" });

      if (state.enabled) applyState(state);

      return () => {
        closed = true;
        cancelSchedule();
        cancelLifeTimers();
        clearActiveNodes();
        removeLayer();
        removeStyleNode();
        textPool.length = 0;
        pulsePool.length = 0;
        try { unregisterSet?.(); } catch {}
        try { unregisterClear?.(); } catch {}
        try { unregisterGet?.(); } catch {}
      };
    }
  });

  console.info("[Puppet Client Text Pulses] Puppet executor registered.");
})();
