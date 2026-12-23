/* Puppet Client Tunnel Vision control: configure a click-through viewport
 * effect with Tunnel Vision (dark mask) or Focus Blur (clear focus with a
 * blurred surround), sharing fixed, cursor-following, offset and dynamic focus
 * modes. The preview uses the same shared plan as the Puppet executor so both
 * views match. Focus Blur is a view style inside this control, not a separate
 * feature.
 */
(() => {
  "use strict";

  const ROOT = window;
  if (!ROOT.PuppetClientControlPanel) {
    console.error("[Puppet Client Tunnel Vision] Control panel is unavailable.");
    return;
  }
  const SHARED = ROOT.PuppetClientVisualEffectsShared;
  const UI = ROOT.PuppetClientVisualEffectsUI;
  if (!SHARED || !UI) {
    console.error("[Puppet Client Tunnel Vision] Shared visual-effect helpers are unavailable.");
    return;
  }

  const CONTROL_ID = "tunnel-vision";
  const MODE_OPTIONS = Object.freeze([
    { value: "fixed", label: "Fixed centre", title: "Keep the visible area centred on the screen." },
    { value: "cursor", label: "Cursor following", title: "Follow the Puppet's pointer with a smoothed visible area." },
    { value: "offset", label: "Offset vision", title: "Move the visible area away from the centre." },
    { value: "dynamic", label: "Dynamic vision", title: "Let the visible radius change smoothly over time." }
  ]);
  const MODE_LABELS = Object.freeze({
    fixed: "Fixed centre", cursor: "Cursor following", offset: "Offset vision", dynamic: "Dynamic vision"
  });
  const VIEW_MODE_OPTIONS = Object.freeze([
    { value: "tunnel", label: "Tunnel Vision", title: "Darken everything outside the focus area." },
    { value: "focus-blur", label: "Focus Blur", title: "Keep the focus area clear and blur the surrounding screen." }
  ]);
  const VIEW_MODE_LABELS = Object.freeze({
    tunnel: "Tunnel Vision", "focus-blur": "Focus Blur"
  });

  const clone = value => value == null ? value : JSON.parse(JSON.stringify(value));
  const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
  const numberOr = (value, fallback) => Number.isFinite(Number(value)) ? Number(value) : fallback;

  function prefersReducedMotion() {
    try {
      return !!(ROOT.matchMedia && ROOT.matchMedia("(prefers-reduced-motion: reduce)").matches === true);
    } catch (_) {
      return false;
    }
  }

  ROOT.PuppetClientControlPanel.registerControl({
    id: "tunnel-vision",
    title: "Tunnel Vision",
    description: "Restrict the Puppet's view to a configurable vision area.",
    keywords: ["tunnel", "vision", "tunnel vision", "mask", "radius", "cursor", "follow", "spotlight", "dark", "vignette", "screen", "view"],

    mini: {
      title: "Tunnel Vision",
      read(api) {
        return SHARED.sanitiseTunnelVision(api.get("state", null));
      },
      normalise(value) {
        return SHARED.sanitiseTunnelVision(value);
      },
      apply(api, nextState) {
        const checked = SHARED.sanitiseTunnelVision(nextState);
        const payload = SHARED.normaliseTunnelVision(checked);
        if (!payload) throw new Error("Tunnel Vision settings are invalid.");
        api.set("state", clone(payload));
        api.send("tunnel-vision.set", clone(payload));
        return clone(payload);
      },
      controls: [
        { type: "toggle", key: "enabled", label: "Enable Tunnel Vision" },
        {
          type: "segmented", key: "viewMode", label: "Vision style",
          options: VIEW_MODE_OPTIONS.map(option => ({ value: option.value, label: option.label }))
        },
        {
          type: "select", key: "mode", label: "Vision mode",
          options: MODE_OPTIONS.map(option => ({ value: option.value, label: option.label }))
        },
        {
          type: "range", key: "radius", label: "Visible radius",
          min: 5, max: 85, step: 1,
          format: value => Math.round(Number(value) || 0) + "%",
          disabled: state => state.mode === "dynamic"
        }
      ]
    },

    mount(context, workspace) {
      const doc = ROOT.document || (typeof document !== "undefined" ? document : null);
      const setTimer = typeof ROOT.setTimeout === "function"
        ? (fn, ms) => ROOT.setTimeout(fn, ms)
        : (fn, ms) => setTimeout(fn, ms);
      const clearTimer = typeof ROOT.clearTimeout === "function"
        ? id => ROOT.clearTimeout(id)
        : id => clearTimeout(id);
      const nowMs = () => {
        try {
          if (ROOT.performance && typeof ROOT.performance.now === "function") {
            const value = ROOT.performance.now();
            if (Number.isFinite(value)) return value;
          }
        } catch (_) {}
        return Date.now();
      };
      const viewport = () => ({
        width: Math.max(1, Number(ROOT.innerWidth) || 1280),
        height: Math.max(1, Number(ROOT.innerHeight) || 720)
      });

      let state = SHARED.tunnelVisionDefaults();
      let selectedId = null;
      let selectedBonded = false;
      let pendingRequest = null;
      let destroyed = false;

      let previewMask = null;
      let previewBlur = null;
      let previewFocusNode = null;
      let previewFocus = null;
      let desiredFocus = null;
      let pointerTarget = null;
      let pointerLast = null;
      let pointerClientX = 0;
      let pointerClientY = 0;
      let pointerDirty = false;
      let pointerRafId = null;
      let pointerFrameMode = null;
      let previewPointerAttached = false;
      let previewPointerHandler = null;
      let previewMaskStyle = null;
      let previewBlurStyle = null;
      let lastPreviewAnimated = false;
      let lagTimer = null;
      let rafId = null;
      let rafMode = null;
      let lastFrameTs = 0;
      let reducedMotion = prefersReducedMotion();
      let mediaQuery = null;
      let resizeObserver = null;

      const tracks = [];
      const buttons = [];
      const sliders = Object.create(null);
      const modeFields = Object.create(null);

      const root = UI.make("div", "pc-feature ve-feature pc-tunnel-vision-control");
      const style = UI.createStyleNode();
      if (style) root.appendChild(style);

      function track(handle) {
        if (handle && typeof handle.setDisabled === "function") tracks.push(handle);
        return handle;
      }
      function trackButton(button) {
        if (button) buttons.push(button);
        return button;
      }
      function setHidden(node, hidden) {
        if (!node) return;
        if (node.hidden !== undefined) node.hidden = hidden;
        if (node.style) node.style.display = hidden ? "none" : "";
        if (node.setAttribute) node.setAttribute("aria-hidden", hidden ? "true" : "false");
      }
      function appendTo(parent, ...nodes) {
        for (const node of nodes) {
          if (node) parent.appendChild(node);
        }
        return parent;
      }

      // ---- Header and activation ------------------------------------------
      const headerCard = UI.card({
        title: "Tunnel Vision",
        description: "Shape the Puppet's visible area with a dark mask or a blurred surround. This is independent of Blindness."
      });
      const enableToggle = track(UI.toggle({
        label: "Enable Tunnel Vision",
        description: "Apply the selected vision mask to the Puppet's screen.",
        checked: state.enabled,
        ariaLabel: "Enable Tunnel Vision",
        onChange: checked => {
          if (destroyed) return;
          state = SHARED.sanitiseTunnelVision({ ...state, enabled: checked === true });
          saveLocal();
          refreshPreview();
          schedulePreviewFrameIfNeeded();
          if (!sendState()) refreshStatusForConnection();
        }
      }));
      const targetInfo = UI.info("No Puppet selected. Choose one on Dashboard or in Tethering.");
      appendTo(headerCard.body, enableToggle.row, targetInfo);
      if (headerCard.section) root.appendChild(headerCard.section);

      // ---- Vision style quick switch --------------------------------------
      const visionSwitchCard = UI.card({
        title: "Vision style",
        description: "Switch between a dark tunnel and a blurred surround. Shared focus settings stay the same."
      });
      const visionModeSegmented = track(UI.segmented({
        label: "Vision style",
        options: VIEW_MODE_OPTIONS.map(option => ({ value: option.value, label: option.label, title: option.title })),
        value: state.viewMode,
        ariaLabel: "Vision style",
        onChange: value => {
          if (destroyed) return;
          const previous = state.viewMode;
          if (!SHARED.TUNNEL_VISION_VIEW_MODES.includes(value) || previous === value) return;
          state = SHARED.sanitiseTunnelVision({ ...state, viewMode: value });
          syncControlsFromState();
          refreshModeFields();
          refreshPreview();
          saveLocal();
          if (!sendState()) refreshStatusForConnection();
        }
      }));
      if (visionModeSegmented.wrap) {
        const switchClass = "ve-vision-mode-switch";
        const currentClass = String(visionModeSegmented.wrap.className || "");
        if (visionModeSegmented.wrap.classList && typeof visionModeSegmented.wrap.classList.add === "function") {
          visionModeSegmented.wrap.classList.add(switchClass);
        } else if (!currentClass.split(/\s+/).includes(switchClass)) {
          visionModeSegmented.wrap.className = (currentClass ? currentClass + " " : "") + switchClass;
        }
      }
      appendTo(visionSwitchCard.body, visionModeSegmented.wrap,
        UI.info("Tunnel Vision darkens outside the focus area. Focus Blur keeps the focus area clear and blurs the surroundings. Both share the same focus position, shape and movement."));
      if (visionSwitchCard.section) root.appendChild(visionSwitchCard.section);

      // ---- Live preview ---------------------------------------------------
      const preview = UI.previewStage({
        label: "Live preview",
        caption: "Preview — not active on the Puppet."
      });
      if (preview.stage) {
        previewMask = UI.make("div", "ve-tunnel-mask");
        previewMask.id = "pc-tunnel-vision-preview-mask";
        previewMask.setAttribute("aria-hidden", "true");
        if (previewMask.style) {
          previewMask.style.position = "absolute";
          previewMask.style.inset = "0";
          previewMask.style.zIndex = "1";
          previewMask.style.pointerEvents = "none";
        }
        preview.stage.appendChild(previewMask);
        previewBlur = UI.make("div", "ve-preview-blur");
        previewBlur.setAttribute("aria-hidden", "true");
        if (previewBlur.style) {
          Object.assign(previewBlur.style, {
            position: "absolute",
            inset: "0",
            width: "100%",
            height: "100%",
            zIndex: "2",
            display: "none",
            pointerEvents: "none",
            backgroundColor: "transparent",
            backdropFilter: "none",
            "-webkit-backdrop-filter": "none",
            maskImage: "none",
            "-webkit-mask-image": "none"
          });
        }
        preview.stage.appendChild(previewBlur);
        previewFocusNode = preview.focus;
        if (!previewFocusNode) {
          previewFocusNode = UI.make("div", "ve-preview-focus");
          preview.stage.appendChild(previewFocusNode);
        }
        previewFocusNode.setAttribute?.("aria-hidden", "true");
        if (previewFocusNode.style) {
          previewFocusNode.style.position = "absolute";
          previewFocusNode.style.zIndex = "3";
          previewFocusNode.style.pointerEvents = "none";
          previewFocusNode.style.display = "block";
        }
      }
      if (preview.section) root.appendChild(preview.section);

      // ---- Mode selection -------------------------------------------------
      const modeCard = UI.card({
        title: "Vision mode",
        description: "Choose how the visible area is positioned on the Puppet's screen."
      });
      const modeSegmented = track(UI.segmented({
        label: "Vision mode",
        options: MODE_OPTIONS.map(option => ({ value: option.value, label: option.label, title: option.title })),
        value: state.mode,
        ariaLabel: "Vision mode",
        onChange: value => {
          if (destroyed) return;
          const previous = state.mode;
          if (!SHARED.TUNNEL_VISION_MODES.includes(value) || previous === value) return;
          state = SHARED.sanitiseTunnelVision({ ...state, mode: value });
          resetModeInteraction(previous, value);
          syncControlsFromState();
          refreshModeFields();
          refreshPreview();
          saveLocal();
          if (!sendState()) refreshStatusForConnection();
        }
      }));
      appendTo(modeCard.body, modeSegmented.wrap);
      if (modeCard.section) root.appendChild(modeCard.section);

      // ---- Vision settings ------------------------------------------------
      const visionCard = UI.card({
        title: "Vision area",
        description: "Set the visible region and the surrounding style."
      });
      const shapeSegmented = track(UI.segmented({
        label: "Shape",
        options: [
          { value: "ellipse", label: "Elliptical" },
          { value: "circle", label: "Circular" }
        ],
        value: state.shape,
        ariaLabel: "Vision shape",
        onChange: value => {
          if (destroyed) return;
          state = SHARED.sanitiseTunnelVision({ ...state, shape: value });
          syncControlsFromState();
          refreshPreview();
          saveLocal();
          if (!sendState()) refreshStatusForConnection();
        }
      }));

      function addSlider(key, options) {
        const slider = track(UI.slider({
          ...options,
          value: getFieldValue(key),
          onInput: value => onSliderInput(key, value),
          onChange: value => onSliderChange(key, value)
        }));
        sliders[key] = slider;
        return slider;
      }

      const radiusSlider = addSlider("radius", {
        label: "Visible radius", min: 5, max: 85, step: 1, unit: "%",
        ariaLabel: "Visible radius percent"
      });
      const darknessSlider = addSlider("darkness", {
        label: "Outer darkness", min: 0, max: 100, step: 1, unit: "%",
        ariaLabel: "Outer darkness percent"
      });
      const softnessSlider = addSlider("softness", {
        label: "Edge softness", min: 0, max: 100, step: 1, unit: "%",
        ariaLabel: "Edge softness percent"
      });
      modeFields.radius = UI.make("div", "ve-stack");
      appendTo(modeFields.radius, radiusSlider.wrap, UI.info("Radius is a percent of the shorter screen edge. An ellipse is 1.35 times wider than it is tall."));

      // Tunnel Vision appearance (kept independently when Focus Blur is active).
      const tunnelAppearanceBox = UI.make("div", "ve-stack");
      appendTo(tunnelAppearanceBox, darknessSlider.wrap, softnessSlider.wrap,
        UI.info("Darkens everything outside the focus area. Tunnel Vision and Focus Blur remember these settings independently."));
      modeFields.tunnelAppearance = tunnelAppearanceBox;
      appendTo(visionCard.body, shapeSegmented.wrap, modeFields.radius, tunnelAppearanceBox);

      // Focus Blur appearance (contextual controls, same shared focus settings).
      const focusBlurIntensitySlider = addSlider("focusBlur.intensity", {
        label: "Blur intensity", min: 0, max: 100, step: 1, unit: "%",
        ariaLabel: "Focus Blur intensity percent"
      });
      const focusBlurMaxSlider = addSlider("focusBlur.maxBlur", {
        label: "Maximum blur", min: 0, max: 40, step: 1, unit: "px",
        ariaLabel: "Focus Blur maximum blur in pixels"
      });
      const focusBlurSoftnessSlider = addSlider("focusBlur.softness", {
        label: "Edge softness", min: 0, max: 100, step: 1, unit: "%",
        ariaLabel: "Focus Blur edge softness percent"
      });
      const focusBlurFalloffSlider = addSlider("focusBlur.falloff", {
        label: "Blur falloff", min: 0, max: 100, step: 1, unit: "%",
        ariaLabel: "Focus Blur blur falloff percent"
      });
      const focusBlurClaritySlider = addSlider("focusBlur.clarity", {
        label: "Focus clarity", min: 0, max: 100, step: 1, unit: "%",
        ariaLabel: "Focus Blur focus clarity percent"
      });
      const focusBlurVariationSlider = addSlider("focusBlur.variation", {
        label: "Subtle blur variation", min: 0, max: 100, step: 1, unit: "%",
        ariaLabel: "Focus Blur subtle blur variation percent"
      });
      const focusBlurAppearanceBox = UI.make("div", "ve-stack");
      appendTo(focusBlurAppearanceBox,
        focusBlurIntensitySlider.wrap,
        focusBlurMaxSlider.wrap,
        focusBlurSoftnessSlider.wrap,
        focusBlurFalloffSlider.wrap,
        focusBlurClaritySlider.wrap,
        focusBlurVariationSlider.wrap,
        UI.info("Keeps the focus area clear and progressively blurs the surrounding screen. Appearance settings are separate from Tunnel Vision."));
      modeFields.focusBlurAppearance = focusBlurAppearanceBox;
      visionCard.body.appendChild(focusBlurAppearanceBox);

      // Offset mode fields
      const offsetXSlider = addSlider("offsetX", {
        label: "Horizontal offset", min: -50, max: 50, step: 1, unit: "%",
        ariaLabel: "Horizontal vision offset percent"
      });
      const offsetYSlider = addSlider("offsetY", {
        label: "Vertical offset", min: -50, max: 50, step: 1, unit: "%",
        ariaLabel: "Vertical vision offset percent"
      });
      const offsetBox = UI.make("div", "ve-stack");
      appendTo(offsetBox, offsetXSlider.wrap, offsetYSlider.wrap, UI.info("Move the visible area away from the centre of the screen."));
      modeFields.offset = offsetBox;
      visionCard.body.appendChild(offsetBox);

      // Cursor mode fields
      const sensitivitySlider = addSlider("sensitivity", {
        label: "Cursor sensitivity", min: 25, max: 200, step: 1, unit: "%",
        ariaLabel: "Cursor-following sensitivity percent"
      });
      const smoothingSlider = addSlider("smoothing", {
        label: "Movement smoothing", min: 0, max: 100, step: 1, unit: "%",
        ariaLabel: "Cursor-following smoothing percent"
      });
      const lagSlider = addSlider("lag", {
        label: "Cursor lag", min: 0, max: 300, step: 5, unit: "ms",
        ariaLabel: "Cursor-following lag in milliseconds"
      });
      const cursorBox = UI.make("div", "ve-stack");
      appendTo(cursorBox, sensitivitySlider.wrap, smoothingSlider.wrap, lagSlider.wrap,
        UI.info("Move the pointer over the preview to test cursor following. The Puppet moves its own mouse to inspect the screen."));
      modeFields.cursor = cursorBox;
      visionCard.body.appendChild(cursorBox);

      // Dynamic mode fields
      const minRadiusSlider = addSlider("minRadius", {
        label: "Minimum radius", min: 5, max: 85, step: 1, unit: "%",
        ariaLabel: "Minimum dynamic radius percent"
      });
      const maxRadiusSlider = addSlider("maxRadius", {
        label: "Maximum radius", min: 5, max: 85, step: 1, unit: "%",
        ariaLabel: "Maximum dynamic radius percent"
      });
      const changeSpeedSlider = addSlider("changeSpeed", {
        label: "Change speed", min: 5, max: 100, step: 1, unit: "%",
        ariaLabel: "Dynamic vision change speed percent"
      });
      const dynamicSmoothingSlider = track(UI.slider({
        label: "Smoothing", min: 0, max: 100, step: 1, unit: "%",
        ariaLabel: "Dynamic vision smoothing percent",
        value: state.smoothing,
        onInput: value => onSliderInput("smoothing", value),
        onChange: value => onSliderChange("smoothing", value)
      }));
      const randomnessSlider = addSlider("randomness", {
        label: "Random variation", min: 0, max: 100, step: 1, unit: "%",
        ariaLabel: "Dynamic vision random variation percent"
      });
      const dynamicBox = UI.make("div", "ve-stack");
      appendTo(dynamicBox, minRadiusSlider.wrap, maxRadiusSlider.wrap, changeSpeedSlider.wrap, dynamicSmoothingSlider.wrap, randomnessSlider.wrap,
        UI.info("The visible radius drifts smoothly between the minimum and maximum values. Smoothing softens speed changes and random variation."));
      modeFields.dynamic = dynamicBox;
      visionCard.body.appendChild(dynamicBox);
      if (visionCard.section) root.appendChild(visionCard.section);

      // ---- Advanced settings ---------------------------------------------
      const breathingToggle = track(UI.toggle({
        label: "Breathing pulse",
        description: "Gently pulse the visible radius in any mode.",
        checked: state.breathing,
        ariaLabel: "Enable breathing radius pulse",
        onChange: checked => {
          if (destroyed) return;
          state = SHARED.sanitiseTunnelVision({ ...state, breathing: checked === true });
          syncControlsFromState();
          refreshModeFields();
          refreshPreview();
          saveLocal();
          if (!sendState()) refreshStatusForConnection();
        }
      }));
      const breathingDepthSlider = addSlider("breathingDepth", {
        label: "Pulse depth", min: 0, max: 40, step: 1, unit: "%",
        ariaLabel: "Breathing pulse depth percent"
      });
      const transitionSlider = addSlider("transitionMs", {
        label: "Transition speed", min: 0, max: 1000, step: 10, unit: "ms",
        ariaLabel: "Activation and deactivation transition in milliseconds"
      });
      modeFields.breathingDepth = UI.make("div", "ve-stack");
      appendTo(modeFields.breathingDepth, breathingDepthSlider.wrap);
      const advanced = UI.details({
        summary: "Advanced settings",
        open: false,
        children: [
          breathingToggle.row,
          modeFields.breathingDepth,
          transitionSlider.wrap,
          UI.info("Transition speed controls the fade when Tunnel Vision turns on or off on the Puppet.")
        ]
      });
      if (advanced.details) root.appendChild(advanced.details);

      // ---- Status and reset ----------------------------------------------
      const statusCtl = UI.status();
      const resetButton = trackButton(UI.button({
        label: "Reset to defaults",
        variant: "secondary",
        title: "Restore the default Tunnel Vision settings.",
        onClick: () => {
          if (destroyed) return;
          resetDefaults();
        }
      }));
      const actions = UI.make("div", "ve-actions");
      appendTo(actions, statusCtl.node, resetButton);
      root.appendChild(actions);

      // ---- Shared state helpers ------------------------------------------
      function getFieldValue(key) {
        if (typeof key === "string" && key.startsWith("focusBlur.")) {
          const field = key.slice("focusBlur.".length);
          return state.focusBlur ? state.focusBlur[field] : 0;
        }
        return state[key];
      }

      function sanitiseField(key, value) {
        const number = numberOr(value, getFieldValue(key));
        let next = { ...state };
        if (typeof key === "string" && key.startsWith("focusBlur.")) {
          const field = key.slice("focusBlur.".length);
          next.focusBlur = { ...state.focusBlur, [field]: number };
        } else {
          next[key] = number;
          if (key === "minRadius" && next.minRadius > next.maxRadius) next.maxRadius = next.minRadius;
          if (key === "maxRadius" && next.maxRadius < next.minRadius) next.minRadius = next.maxRadius;
        }
        state = SHARED.sanitiseTunnelVision(next);
        if (key === "minRadius" || key === "maxRadius") {
          if (sliders.minRadius) sliders.minRadius.set(state.minRadius);
          if (sliders.maxRadius) sliders.maxRadius.set(state.maxRadius);
        }
        if (key === "smoothing") {
          if (sliders.smoothing) sliders.smoothing.set(state.smoothing);
          if (dynamicSmoothingSlider) dynamicSmoothingSlider.set(state.smoothing);
        }
        if (sliders[key] && typeof sliders[key].set === "function") {
          sliders[key].set(getFieldValue(key));
        }
      }

      function syncControlsFromState() {
        enableToggle.input.checked = state.enabled === true;
        if (visionModeSegmented.set) visionModeSegmented.set(state.viewMode);
        if (modeSegmented.set) modeSegmented.set(state.mode);
        if (shapeSegmented.set) shapeSegmented.set(state.shape);
        if (breathingToggle.input) breathingToggle.input.checked = state.breathing === true;
        for (const key of Object.keys(sliders)) {
          if (sliders[key] && typeof sliders[key].set === "function") {
            sliders[key].set(getFieldValue(key));
          }
        }
        if (dynamicSmoothingSlider) dynamicSmoothingSlider.set(state.smoothing);
      }

      function refreshModeFields() {
        const mode = state.mode;
        const focusBlurMode = state.viewMode === "focus-blur";
        setHidden(modeFields.radius, mode === "dynamic");
        setHidden(modeFields.offset, mode !== "offset");
        setHidden(modeFields.cursor, mode !== "cursor");
        setHidden(modeFields.dynamic, mode !== "dynamic");
        setHidden(modeFields.breathingDepth, state.breathing !== true);
        setHidden(modeFields.tunnelAppearance, focusBlurMode);
        setHidden(modeFields.focusBlurAppearance, !focusBlurMode);
        const enableCopy = enableToggle.row && enableToggle.row.children
          ? enableToggle.row.children[0] : null;
        const enableTitleNode = enableCopy && enableCopy.children ? enableCopy.children[0] : null;
        const enableCaptionNode = enableCopy && enableCopy.children ? enableCopy.children[1] : null;
        if (enableTitleNode) {
          enableTitleNode.textContent = focusBlurMode ? "Enable Focus Blur" : "Enable Tunnel Vision";
        }
        if (enableCaptionNode) {
          enableCaptionNode.textContent = focusBlurMode
            ? "Apply the Focus Blur style to the Puppet's screen."
            : "Apply the selected vision mask to the Puppet's screen.";
        }
        if (enableToggle.input && typeof enableToggle.input.setAttribute === "function") {
          enableToggle.input.setAttribute("aria-label", focusBlurMode ? "Enable Focus Blur" : "Enable Tunnel Vision");
        }
        if (preview && preview.stage) {
          if (preview.stage.dataset) {
            preview.stage.dataset.mode = mode;
            preview.stage.dataset.viewMode = state.viewMode;
          }
          preview.stage.setAttribute("data-mode", mode);
          preview.stage.setAttribute("data-view-mode", state.viewMode);
        }
      }

      function resetModeInteraction(previous, next) {
        if (previous === "cursor" || next === "cursor") {
          clearLagTimer();
          cancelPointerFrame();
          pointerDirty = false;
          lastPreviewAnimated = false;
          pointerLast = null;
          pointerTarget = null;
          previewFocus = null;
          desiredFocus = null;
          lastFrameTs = 0;
        }
        cancelPreviewFrame();
      }

      function saveLocal() {
        if (!selectedId) return;
        try {
          context.setSetting("state", clone(state), selectedId);
        } catch (_) {
          // Local storage can be unavailable in a restricted context. The
          // visible control still works and reports send errors separately.
        }
        try {
          ROOT.PuppetClientMiniShared?.publish?.(CONTROL_ID, String(selectedId), "workspace", clone(state));
        } catch (_) {}
      }

      function setStatus(text, tone) {
        try { statusCtl.set(text, tone || "neutral"); } catch (_) {}
      }

      function refreshStatusForConnection() {
        const p = context.getSelectedParticipant?.();
        if (!p) {
          setStatus("Choose a Puppet to configure Tunnel Vision.", "neutral");
          return;
        }
        if (!p.bonded) {
          setStatus("Puppet tether is not verified. Settings stay saved locally until it reconnects.", "pending");
          return;
        }
        const info = typeof context.getControlStatus === "function"
          ? context.getControlStatus(CONTROL_ID, p.id) : null;
        if (info && info.status === "failed") {
          setStatus("Last change failed: " + (info.error || "not applied") + ".", "error");
          return;
        }
        if (info && info.status && info.status !== "none") {
          setStatus(info.label + " · revision " + info.revision + ".", "neutral");
          return;
        }
        setStatus(state.enabled
          ? "Tunnel Vision is enabled in your saved settings."
          : "Preview ready. Enable Tunnel Vision to apply it.", "neutral");
      }

      function setDisabledAll(disabled) {
        for (const handle of tracks) {
          try { handle.setDisabled(disabled === true); } catch (_) {}
        }
        for (const button of buttons) {
          if (button) button.disabled = disabled === true;
        }
      }

      function updateAvailability(p) {
        selectedId = p && p.id != null ? String(p.id) : null;
        selectedBonded = !!(p && p.bonded === true);
        if (targetInfo) {
          targetInfo.textContent = p
            ? "Selected Puppet: " + (p.label || p.id) + " · ID " + p.id + (selectedBonded ? " · Connected" : " · Tether not verified")
            : "No Puppet selected. Choose one on Dashboard or in Tethering.";
        }
        setDisabledAll(!selectedBonded);
      }

      // ---- Sending and responses -----------------------------------------
      function sendState() {
        if (destroyed) return false;
        const p = context.getSelectedParticipant?.();
        if (!p || !p.bonded) {
          if (!p) setStatus("Choose a Puppet to configure Tunnel Vision.", "neutral");
          else setStatus("Puppet tether is not verified. Settings stay saved locally until it reconnects.", "pending");
          return false;
        }
        const payload = SHARED.normaliseTunnelVision(state);
        if (!payload) {
          setStatus("Tunnel Vision settings are invalid. Check the values and try again.", "error");
          return false;
        }
        try {
          const requestId = context.sendCommand("tunnel-vision.set", clone(payload), p.id);
          pendingRequest = {
            requestId: requestId == null ? null : String(requestId),
            peerId: String(p.id),
            sentKey: JSON.stringify(payload),
            action: payload.enabled ? "enable" : "disable"
          };
          setStatus(payload.enabled ? "Applying Tunnel Vision to the Puppet…" : "Turning Tunnel Vision off on the Puppet…", "pending");
          return true;
        } catch (error) {
          pendingRequest = null;
          setStatus("Could not send Tunnel Vision settings: " + (error && error.message ? error.message : String(error)), "error");
          return false;
        }
      }

      function handleResponse(message) {
        if (destroyed || !message || typeof message !== "object") return;
        if (String(message.from) !== String(selectedId)) return;
        if (message.command !== "tunnel-vision.set") return;
        if (!pendingRequest) return;
        if (pendingRequest.peerId !== String(message.from)) return;
        if (pendingRequest.requestId != null && message.requestId != null &&
            String(message.requestId) !== pendingRequest.requestId) return;
        if (Number.isFinite(Number(message.controlRevision))) {
          try {
            const known = typeof context.getControlState === "function"
              ? context.getControlState(CONTROL_ID, selectedId) : null;
            if (known && Number.isFinite(Number(known.revision)) &&
                Number(known.revision) > Number(message.controlRevision)) return;
          } catch (_) {}
        }
        const status = message.status;
        if (status === "ok") {
          const sent = pendingRequest;
          pendingRequest = null;
          let confirmed = null;
          if (message.result && typeof message.result === "object") {
            confirmed = SHARED.normaliseTunnelVision(message.result);
          }
          const localKey = JSON.stringify(SHARED.sanitiseTunnelVision(state));
          if (confirmed && (!sent || !sent.sentKey || localKey === sent.sentKey)) {
            state = confirmed;
            syncControlsFromState();
            refreshModeFields();
            refreshPreview();
            saveLocal();
          }
          setStatus(state.enabled
            ? "Puppet confirmed: Tunnel Vision is active."
            : "Puppet confirmed: Tunnel Vision is off.", "neutral");
          schedulePreviewFrameIfNeeded();
          return;
        }
        if (status === "queued" || status === "pending") {
          setStatus("Saved locally — pending delivery. Waiting for Puppet confirmation; delivery retries automatically.", "pending");
          return;
        }
        if (status === "timeout") {
          setStatus("Saved locally — no confirmation yet. Delivery retries automatically; the last confirmed state is unchanged.", "pending");
          return;
        }
        pendingRequest = null;
        const errorText = message.error && message.error.message
          ? message.error.message : (status || "unknown error");
        setStatus("Could not apply Tunnel Vision: " + errorText, "error");
      }

      // ---- Preview sizing, pointer and animation -------------------------
      function measurePreview() {
        const stage = preview && preview.stage;
        if (!stage) return { width: 440, height: 247, left: 0, top: 0 };
        let rect = null;
        try {
          if (typeof stage.getBoundingClientRect === "function") rect = stage.getBoundingClientRect();
        } catch (_) { rect = null; }
        const rawWidth = Number(rect && rect.width) || Number(stage.clientWidth) || 440;
        const rawHeight = Number(rect && rect.height) || Number(stage.clientHeight) || Math.round(rawWidth * 9 / 16);
        return {
          width: Math.max(1, Math.round(rawWidth)),
          height: Math.max(1, Math.round(rawHeight)),
          left: Number(rect && rect.left) || 0,
          top: Number(rect && rect.top) || 0
        };
      }

      function previewConfig() {
        // The preview demonstrates the configured effect even while it is not
        // active on the Puppet. The real executor receives the actual enabled
        // flag, so the mask is absent from the game until it is enabled.
        return state.enabled ? state : { ...state, enabled: true };
      }

      function applyStyleValues(node, cache, values) {
        if (!node || !node.style || !values) return cache;
        const next = cache || Object.create(null);
        for (const key of Object.keys(values)) {
          const value = values[key];
          if (next[key] !== value) {
            next[key] = value;
            try { node.style[key] = value; } catch (_) {}
          }
        }
        return next;
      }

      function attachPreviewPointer() {
        if (previewPointerAttached || destroyed || state.mode !== "cursor" ||
            !preview || !preview.stage || typeof preview.stage.addEventListener !== "function") return;
        const onPointer = event => onPreviewPointer(event);
        try {
          preview.stage.addEventListener("pointermove", onPointer, { passive: true });
          preview.stage.addEventListener("pointerdown", onPointer, { passive: true });
          previewPointerHandler = onPointer;
          previewPointerAttached = true;
          preview.stageListeners = preview.stageListeners || {};
          preview.stageListeners.pointer = onPointer;
        } catch (_) {
          previewPointerHandler = null;
          previewPointerAttached = false;
        }
      }

      function detachPreviewPointer() {
        if (previewPointerAttached && preview && preview.stage && previewPointerHandler) {
          try {
            preview.stage.removeEventListener("pointermove", previewPointerHandler);
            preview.stage.removeEventListener("pointerdown", previewPointerHandler);
          } catch (_) {}
        }
        previewPointerAttached = false;
        previewPointerHandler = null;
        if (preview && preview.stageListeners) preview.stageListeners.pointer = null;
        cancelPointerFrame();
        pointerDirty = false;
      }

      function syncPreviewPointer() {
        if (!destroyed && state.mode === "cursor") attachPreviewPointer();
        else detachPreviewPointer();
      }

      function cancelPointerFrame() {
        if (pointerRafId === null) return;
        try {
          if (pointerFrameMode === "raf") ROOT.cancelAnimationFrame(pointerRafId);
          else clearTimer(pointerRafId);
        } catch (_) {}
        pointerRafId = null;
        pointerFrameMode = null;
      }

      function onPreviewPointer(event) {
        if (destroyed || state.mode !== "cursor" || !event) return;
        if (doc && doc.visibilityState === "hidden") return;
        const x = Number(event.clientX);
        const y = Number(event.clientY);
        if (!Number.isFinite(x) || !Number.isFinite(y)) return;
        pointerClientX = x;
        pointerClientY = y;
        pointerDirty = true;
        if (pointerRafId !== null) return;
        const callback = () => {
          pointerRafId = null;
          pointerFrameMode = null;
          if (destroyed || state.mode !== "cursor" || !pointerDirty) return;
          pointerDirty = false;
          processPreviewPointer();
        };
        try {
          if (typeof ROOT.requestAnimationFrame === "function" && typeof ROOT.cancelAnimationFrame === "function") {
            pointerFrameMode = "raf";
            pointerRafId = ROOT.requestAnimationFrame(callback);
          } else {
            pointerFrameMode = "timeout";
            pointerRafId = setTimer(callback, 16);
          }
        } catch (_) {
          pointerRafId = null;
          pointerFrameMode = null;
        }
      }

      // Convert the latest coalesced pointer position once per frame. Layout
      // is measured here, never inside the raw pointer event handler.
      function processPreviewPointer() {
        if (destroyed || state.mode !== "cursor") return;
        if (doc && doc.visibilityState === "hidden") return;
        const size = measurePreview();
        pointerLast = { x: pointerClientX - size.left, y: pointerClientY - size.top };
        pointerTarget = SHARED.tunnelVisionCursorTarget(state, size.width, size.height, pointerLast.x, pointerLast.y);
        if (reducedMotion) {
          desiredFocus = { ...pointerTarget };
          previewFocus = { ...pointerTarget };
          clearLagTimer();
          renderPreview();
          return;
        }
        if (state.lag > 0) {
          if (lagTimer === null) {
            lagTimer = setTimer(() => {
              lagTimer = null;
              if (destroyed || state.mode !== "cursor" || !pointerTarget) return;
              desiredFocus = { ...pointerTarget };
              schedulePreviewFrame();
            }, Math.max(1, Math.round(state.lag)));
          }
          return;
        }
        clearLagTimer();
        desiredFocus = { ...pointerTarget };
        schedulePreviewFrame();
      }

      function clearLagTimer() {
        if (lagTimer !== null) {
          try { clearTimer(lagTimer); } catch (_) {}
          lagTimer = null;
        }
      }

      function schedulePreviewFrame() {
        if (destroyed || rafId !== null || !hasLivePreviewNeed()) return;
        const callback = () => {
          rafId = null;
          rafMode = null;
          previewFrame();
        };
        try {
          if (typeof ROOT.requestAnimationFrame === "function" && typeof ROOT.cancelAnimationFrame === "function") {
            rafMode = "raf";
            rafId = ROOT.requestAnimationFrame(callback);
          } else {
            rafMode = "timeout";
            rafId = setTimer(callback, 33);
          }
        } catch (_) {
          rafId = null;
          rafMode = null;
        }
      }

      function schedulePreviewFrameIfNeeded() {
        if (hasLivePreviewNeed()) schedulePreviewFrame();
      }

      function cancelPreviewFrame() {
        if (rafId === null) return;
        try {
          if (rafMode === "raf") ROOT.cancelAnimationFrame(rafId);
          else clearTimer(rafId);
        } catch (_) {}
        rafId = null;
        rafMode = null;
      }

      function focusedCursorDistance() {
        if (!previewFocus || !desiredFocus) return Infinity;
        return Math.max(Math.abs(previewFocus.x - desiredFocus.x), Math.abs(previewFocus.y - desiredFocus.y));
      }

      function hasLivePreviewNeed() {
        if (destroyed) return false;
        if (doc && doc.visibilityState === "hidden") return false;
        if (state.mode === "cursor" && !reducedMotion && focusedCursorDistance() > 0.15) return true;
        return lastPreviewAnimated === true;
      }

      function previewFrame() {
        if (destroyed) return;
        if (doc && doc.visibilityState === "hidden") {
          lastFrameTs = 0;
          return;
        }
        const time = nowMs();
        if (lastFrameTs > 0 && time - lastFrameTs < 30) {
          schedulePreviewFrame();
          return;
        }
        const dt = lastFrameTs > 0 ? clamp(time - lastFrameTs, 1, 100) : 16;
        lastFrameTs = time;
        if (state.mode === "cursor" && previewFocus && desiredFocus && !reducedMotion) {
          const alpha = SHARED.tunnelVisionSmoothingAlpha(state.smoothing, dt);
          const next = {
            x: previewFocus.x + (desiredFocus.x - previewFocus.x) * alpha,
            y: previewFocus.y + (desiredFocus.y - previewFocus.y) * alpha
          };
          if (Math.abs(next.x - desiredFocus.x) < 0.15 && Math.abs(next.y - desiredFocus.y) < 0.15) {
            previewFocus = { ...desiredFocus };
          } else {
            previewFocus = next;
          }
        }
        renderPreview(time);
        if (hasLivePreviewNeed()) schedulePreviewFrame();
        else lastFrameTs = 0;
      }

      function renderPreview(time) {
        if (destroyed || !preview || !previewMask) return;
        const size = measurePreview();
        if (state.mode === "cursor") {
          if (!previewFocus) {
            previewFocus = { x: size.width / 2, y: size.height / 2 };
            if (!desiredFocus) desiredFocus = { ...previewFocus };
          }
          previewFocus.x = clamp(previewFocus.x, 0, size.width);
          previewFocus.y = clamp(previewFocus.y, 0, size.height);
        }
        const plan = SHARED.tunnelVisionPlan(
          previewConfig(),
          size.width,
          size.height,
          Number.isFinite(time) ? time : nowMs(),
          state.mode === "cursor" ? previewFocus : null,
          { reducedMotion }
        );
        lastPreviewAnimated = plan.animated === true;
        previewMaskStyle = applyStyleValues(previewMask, previewMaskStyle, plan.style || { display: "none" });
        if (previewBlur) {
          previewBlurStyle = applyStyleValues(previewBlur, previewBlurStyle, plan.blurStyle || { display: "none" });
          if (previewBlur.style && previewBlur.style.zIndex !== "2") previewBlur.style.zIndex = "2";
          const blurActive = state.enabled ? "true" : "false";
          if (typeof previewBlur.getAttribute !== "function" || previewBlur.getAttribute("data-active") !== blurActive) {
            previewBlur.setAttribute("data-active", blurActive);
          }
        }
        if (previewFocusNode) {
          if (previewFocusNode.hidden) previewFocusNode.hidden = false;
          const focusLeft = Math.round(plan.focus.x) + "px";
          const focusTop = Math.round(plan.focus.y) + "px";
          if (previewFocusNode.style) {
            if (previewFocusNode.style.display !== "block") previewFocusNode.style.display = "block";
            if (previewFocusNode.style.left !== focusLeft) previewFocusNode.style.left = focusLeft;
            if (previewFocusNode.style.top !== focusTop) previewFocusNode.style.top = focusTop;
          }
          const focusActive = state.enabled ? "true" : "false";
          if (typeof previewFocusNode.getAttribute !== "function" || previewFocusNode.getAttribute("data-active") !== focusActive) {
            previewFocusNode.setAttribute("data-active", focusActive);
          }
        }
        if (preview.captionEl) {
          const modeLabel = MODE_LABELS[state.mode] || state.mode;
          const viewLabel = VIEW_MODE_LABELS[state.viewMode] || "Tunnel Vision";
          const detail = state.viewMode === "focus-blur"
            ? Math.round(plan.blurPx || 0) + "px blur"
            : Math.round(plan.radiusPx) + "px radius";
          const caption = (state.enabled ? "Live preview" : "Preview — not active") +
            " · " + viewLabel + " · " + modeLabel + " · " + detail;
          if (preview.captionEl.textContent !== caption) preview.captionEl.textContent = caption;
        }
      }

      function refreshPreview() {
        renderPreview(nowMs());
        syncPreviewPointer();
        schedulePreviewFrameIfNeeded();
      }

      // ---- Field handlers ------------------------------------------------
      function onSliderInput(key, value) {
        if (destroyed) return;
        sanitiseField(key, value);
        if ((key === "sensitivity" || key === "lag") && state.mode === "cursor" && pointerLast) {
          const size = measurePreview();
          pointerTarget = SHARED.tunnelVisionCursorTarget(state, size.width, size.height, pointerLast.x, pointerLast.y);
          if (reducedMotion) {
            desiredFocus = { ...pointerTarget };
            previewFocus = { ...pointerTarget };
          } else if (state.lag > 0) {
            if (lagTimer === null) {
              lagTimer = setTimer(() => {
                lagTimer = null;
                if (destroyed || state.mode !== "cursor" || !pointerTarget) return;
                desiredFocus = { ...pointerTarget };
                schedulePreviewFrame();
              }, Math.max(1, Math.round(state.lag)));
            }
          } else {
            clearLagTimer();
            desiredFocus = { ...pointerTarget };
          }
        }
        refreshModeFields();
        refreshPreview();
      }

      function onSliderChange(key, value) {
        if (destroyed) return;
        sanitiseField(key, value);
        refreshModeFields();
        refreshPreview();
        saveLocal();
        if (!sendState()) refreshStatusForConnection();
      }

      function resetDefaults() {
        state = SHARED.tunnelVisionDefaults();
        clearLagTimer();
        cancelPreviewFrame();
        cancelPointerFrame();
        pointerDirty = false;
        lastPreviewAnimated = false;
        previewFocus = null;
        desiredFocus = null;
        pointerTarget = null;
        pointerLast = null;
        lastFrameTs = 0;
        syncControlsFromState();
        refreshModeFields();
        refreshPreview();
        saveLocal();
        if (!sendState()) refreshStatusForConnection();
      }

      // ---- Loading, subscriptions and lifecycle --------------------------
      function load(p) {
        clearLagTimer();
        cancelPreviewFrame();
        cancelPointerFrame();
        pointerDirty = false;
        lastPreviewAnimated = false;
        pendingRequest = null;
        previewFocus = null;
        desiredFocus = null;
        pointerTarget = null;
        pointerLast = null;
        lastFrameTs = 0;
        let source = null;
        if (p) {
          try {
            if (typeof context.getControlState === "function") {
              const record = context.getControlState(CONTROL_ID, p.id);
              if (record && record.payload && typeof record.payload === "object" &&
                  !Array.isArray(record.payload) && Object.keys(record.payload).length > 0) {
                source = record.payload;
              }
            }
          } catch (_) {}
          if (!source) {
            try {
              const saved = typeof context.getSetting === "function" ? context.getSetting("state", null, p.id) : null;
              if (saved && typeof saved === "object" && !Array.isArray(saved)) source = saved;
            } catch (_) {}
          }
        }
        state = source ? SHARED.sanitiseTunnelVision(source) : SHARED.tunnelVisionDefaults();
        syncControlsFromState();
        refreshModeFields();
        updateAvailability(p);
        refreshPreview();
        if (!p) setStatus("Choose a Puppet to configure Tunnel Vision.", "neutral");
        else if (!p.bonded) setStatus("Puppet tether is not verified. Settings are saved locally and apply when connected.", "pending");
        else refreshStatusForConnection();
      }

      const offSelection = typeof context.onSelectionChange === "function"
        ? context.onSelectionChange(load) : null;
      const offResponse = typeof context.onResponse === "function"
        ? context.onResponse(handleResponse) : null;
      const offParticipantStatus = typeof context.onParticipantStatus === "function"
        ? context.onParticipantStatus(p => {
            if (destroyed || !p || p.id == null || String(p.id) !== String(selectedId)) return;
            const wasBonded = selectedBonded;
            updateAvailability(p);
            if (wasBonded !== selectedBonded) {
              if (selectedBonded) setStatus("Puppet tether verified. Changes will apply when you edit them.", "neutral");
              else setStatus("Puppet tether is not verified. Settings stay saved locally until it reconnects.", "pending");
            }
          })
        : null;
      const offMini = ROOT.PuppetClientMiniShared?.subscribe?.(CONTROL_ID, event => {
        if (destroyed || !event || event.source !== "mini" ||
            !selectedId || String(event.peerId) !== String(selectedId)) return;
        const previousMode = state.mode;
        state = SHARED.sanitiseTunnelVision(event.state);
        resetModeInteraction(previousMode, state.mode);
        syncControlsFromState();
        refreshModeFields();
        refreshPreview();
        if (selectedBonded) setStatus("Updated from pinned controls.", "neutral");
      });

      function onResize() {
        if (destroyed) return;
        if (state.mode === "cursor" && pointerLast) {
          const size = measurePreview();
          pointerTarget = SHARED.tunnelVisionCursorTarget(state, size.width, size.height, pointerLast.x, pointerLast.y);
          if (!desiredFocus) desiredFocus = { ...pointerTarget };
        }
        refreshPreview();
      }
      if (typeof ROOT.addEventListener === "function") ROOT.addEventListener("resize", onResize, { passive: true });
      if (typeof ROOT.ResizeObserver === "function" && preview && preview.stage) {
        try {
          resizeObserver = new ROOT.ResizeObserver(onResize);
          resizeObserver.observe(preview.stage);
        } catch (_) { resizeObserver = null; }
      }

      function onVisibilityChange() {
        if (destroyed) return;
        if (doc && doc.visibilityState === "hidden") {
          cancelPreviewFrame();
          cancelPointerFrame();
          pointerDirty = false;
          lastFrameTs = 0;
        } else {
          refreshPreview();
        }
      }
      if (doc && typeof doc.addEventListener === "function") {
        doc.addEventListener("visibilitychange", onVisibilityChange);
      }

      function onReducedMotionChange(event) {
        reducedMotion = event && event.matches !== undefined
          ? event.matches === true
          : prefersReducedMotion();
        if (reducedMotion) {
          cancelPreviewFrame();
          clearLagTimer();
          if (state.mode === "cursor" && desiredFocus) previewFocus = { ...desiredFocus };
          lastFrameTs = 0;
          renderPreview();
        } else {
          refreshPreview();
        }
      }
      try {
        if (typeof ROOT.matchMedia === "function") {
          mediaQuery = ROOT.matchMedia("(prefers-reduced-motion: reduce)");
          if (mediaQuery) {
            reducedMotion = mediaQuery.matches === true;
            if (typeof mediaQuery.addEventListener === "function") {
              mediaQuery.addEventListener("change", onReducedMotionChange);
            } else if (typeof mediaQuery.addListener === "function") {
              mediaQuery.addListener(onReducedMotionChange);
            }
          }
        }
      } catch (_) { mediaQuery = null; }

      try {
        if (typeof workspace.appendChild === "function") workspace.appendChild(root);
        else if (typeof workspace.append === "function") workspace.append(root);
      } catch (_) {}
      load(context.getSelectedParticipant ? context.getSelectedParticipant() : null);

      return () => {
        if (destroyed) return;
        try { saveLocal(); } catch (_) {}
        destroyed = true;
        clearLagTimer();
        cancelPreviewFrame();
        detachPreviewPointer();
        if (typeof ROOT.removeEventListener === "function") ROOT.removeEventListener("resize", onResize, { passive: true });
        if (doc && typeof doc.removeEventListener === "function") doc.removeEventListener("visibilitychange", onVisibilityChange);
        if (mediaQuery) {
          try {
            if (typeof mediaQuery.removeEventListener === "function") mediaQuery.removeEventListener("change", onReducedMotionChange);
            else if (typeof mediaQuery.removeListener === "function") mediaQuery.removeListener(onReducedMotionChange);
          } catch (_) {}
        }
        if (resizeObserver) {
          try { resizeObserver.disconnect(); } catch (_) {}
          resizeObserver = null;
        }
        if (preview && preview.stage && preview.stageListeners && preview.stageListeners.pointer) {
          try {
            preview.stage.removeEventListener("pointermove", preview.stageListeners.pointer);
            preview.stage.removeEventListener("pointerdown", preview.stageListeners.pointer);
          } catch (_) {}
        }
        try { offMini?.(); } catch (_) {}
        try { offParticipantStatus?.(); } catch (_) {}
        try { offSelection?.(); } catch (_) {}
        try { offResponse?.(); } catch (_) {}
        try { root.remove?.(); } catch (_) {}
        previewMask = null;
        previewBlur = null;
        previewFocusNode = null;
        previewMaskStyle = null;
        previewBlurStyle = null;
        lastPreviewAnimated = false;
        mediaQuery = null;
      };
    }
  });

  console.info("[Puppet Client Tunnel Vision] browser interface control registered.");
})();
