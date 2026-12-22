/* Puppet Client Attention Spotlight control: configure a click-through lit
 * region with a dark surround, preview it live with the shared plan and send
 * validated settings to the selected Puppet through the generic control-state
 * path. Cursor following uses the Puppet's own local pointer; no pointer
 * coordinates are sent through hidden messages.
 */
(() => {
  "use strict";

  const ROOT = window;
  if (!ROOT.PuppetClientControlPanel) {
    console.error("[Puppet Client Attention Spotlight] Control panel is unavailable.");
    return;
  }
  const SHARED = ROOT.PuppetClientAttentionSpotlightShared;
  const UI = ROOT.PuppetClientVisualEffectsUI;
  if (!SHARED || !UI) {
    console.error("[Puppet Client Attention Spotlight] Shared helpers are unavailable.");
    return;
  }

  const CONTROL_ID = "attention-spotlight";
  const COMMAND_SET = "attention-spotlight.set";
  const MODE_OPTIONS = Object.freeze([
    { value: "center", label: "Fixed centre", title: "Keep the spotlight centred on the Puppet's screen." },
    { value: "fixed", label: "Fixed position", title: "Place the spotlight at a chosen screen position." },
    { value: "cursor", label: "Cursor following", title: "Follow the Puppet's own local pointer." }
  ]);
  const MODE_LABELS = Object.freeze({
    center: "Fixed centre",
    fixed: "Fixed position",
    cursor: "Cursor following"
  });
  const SHAPE_LABELS = Object.freeze({ circle: "Circular", ellipse: "Elliptical" });

  const clone = value => value == null ? value : JSON.parse(JSON.stringify(value));
  const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
  const numberOr = (value, fallback) => Number.isFinite(Number(value)) ? Number(value) : fallback;
  const isHex = value => typeof value === "string" && /^#[0-9a-f]{6}$/i.test(value);

  function prefersReducedMotion() {
    try {
      return !!(ROOT.matchMedia && ROOT.matchMedia("(prefers-reduced-motion: reduce)").matches === true);
    } catch (_) {
      return false;
    }
  }

  ROOT.PuppetClientControlPanel.registerControl({
    id: "attention-spotlight",
    title: "Attention Spotlight",
    description: "Illuminate a focused region while the surrounding screen darkens.",
    keywords: ["attention", "spotlight", "light", "illuminate", "focus", "cursor", "follow", "dark", "screen", "visual", "effect"],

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

      let state = SHARED.spotlightDefaults();
      let selectedId = null;
      let selectedBonded = false;
      let pendingRequest = null;
      let destroyed = false;

      let previewLight = null;
      let previewShadow = null;
      let previewFocusNode = null;
      let previewFocus = null;
      let desiredFocus = null;
      let pointerTarget = null;
      let pointerLast = null;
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

      const root = UI.make("div", "pc-feature ve-feature pc-attention-spotlight-control");
      root.setAttribute("data-control-id", CONTROL_ID);
      const style = UI.createStyleNode();
      if (style) root.appendChild(style);
      const localStyle = UI.make("style");
      if (localStyle) {
        localStyle.textContent =
          ".pc-attention-spotlight-control .ve-spotlight-light,.pc-attention-spotlight-control .ve-spotlight-shadow{transition:opacity var(--pc-ease)}" +
          ".pc-attention-spotlight-control .ve-preview-stage{touch-action:none}" +
          "#pc-puppeteer .pc-attention-spotlight-control .ve-color{width:48px;min-width:48px;flex:0 0 48px;height:32px;min-height:32px;box-sizing:border-box;padding:2px;border:1px solid var(--pc-border-strong);border-radius:var(--pc-radius-sm);background:var(--pc-surface-2);cursor:pointer}" +
          "#pc-puppeteer .pc-attention-spotlight-control .ve-color::-webkit-color-swatch-wrapper{padding:0}" +
          "#pc-puppeteer .pc-attention-spotlight-control .ve-color::-webkit-color-swatch{border:0;border-radius:4px}" +
          "@media(prefers-reduced-motion:reduce){.pc-attention-spotlight-control .ve-spotlight-light,.pc-attention-spotlight-control .ve-spotlight-shadow{transition:none}}";
        root.appendChild(localStyle);
      }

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
        title: "Attention Spotlight",
        description: "Illuminate a focused region on the Puppet's screen while the surrounding area darkens. This is independent of Tunnel Vision and Blindness."
      });
      const enableToggle = track(UI.toggle({
        label: "Enable Attention Spotlight",
        description: "Apply the spotlight to the Puppet's screen.",
        checked: state.enabled === true,
        ariaLabel: "Enable Attention Spotlight",
        onChange: checked => {
          if (destroyed) return;
          state = SHARED.sanitiseAttentionSpotlight({ ...state, enabled: checked === true });
          syncControlsFromState();
          refreshConditional();
          refreshPreview();
          saveLocal();
          if (!sendState()) refreshStatusForConnection();
        }
      }));
      const targetInfo = UI.info("No Puppet selected. Choose one on Dashboard or in Tethering.");
      const helpInfo = UI.info("Cursor following uses the Puppet's own local pointer. Only settings are sent; pointer positions never leave the Puppet's browser.");
      appendTo(headerCard.body, enableToggle.row, targetInfo, helpInfo);
      if (headerCard.section) root.appendChild(headerCard.section);

      // ---- Live preview ---------------------------------------------------
      const preview = UI.previewStage({
        label: "Live preview",
        caption: "Preview — not active on the Puppet."
      });
      if (preview.stage) {
        preview.stage.setAttribute("aria-label", "Live Attention Spotlight preview");
        previewLight = UI.make("div", "ve-spotlight-light");
        previewLight.id = "pc-attention-spotlight-preview-light";
        previewLight.setAttribute("aria-hidden", "true");
        if (previewLight.style) {
          Object.assign(previewLight.style, {
            position: "absolute", inset: "0", width: "100%", height: "100%",
            zIndex: "2", pointerEvents: "none", display: "none"
          });
        }
        previewShadow = UI.make("div", "ve-spotlight-shadow");
        previewShadow.id = "pc-attention-spotlight-preview-shadow";
        previewShadow.setAttribute("aria-hidden", "true");
        if (previewShadow.style) {
          Object.assign(previewShadow.style, {
            position: "absolute", inset: "0", width: "100%", height: "100%",
            zIndex: "3", pointerEvents: "none", display: "none"
          });
        }
        appendTo(preview.stage, previewLight, previewShadow);
        previewFocusNode = preview.focus;
        if (!previewFocusNode) {
          previewFocusNode = UI.make("div", "ve-preview-focus");
          preview.stage.appendChild(previewFocusNode);
        }
        previewFocusNode.setAttribute?.("aria-hidden", "true");
        if (previewFocusNode.style) {
          previewFocusNode.style.position = "absolute";
          previewFocusNode.style.zIndex = "6";
          previewFocusNode.style.pointerEvents = "none";
          previewFocusNode.style.display = "block";
        }
        const onPointer = event => onPreviewPointer(event);
        preview.stage.addEventListener("pointermove", onPointer, { passive: true });
        preview.stage.addEventListener("pointerdown", onPointer, { passive: true });
        preview.stageListeners = { pointer: onPointer };
      }
      if (preview.section) root.appendChild(preview.section);

      // ---- Position and movement ------------------------------------------
      const positionCard = UI.card({
        title: "Position and movement",
        description: "Choose where the spotlight sits and how it reacts to the Puppet's pointer."
      });
      const modeSegmented = track(UI.segmented({
        label: "Spotlight position",
        options: MODE_OPTIONS.map(option => ({ value: option.value, label: option.label, title: option.title })),
        value: state.mode,
        ariaLabel: "Spotlight position mode",
        onChange: value => {
          if (destroyed) return;
          const previous = state.mode;
          if (!SHARED.SPOTLIGHT_MODES.includes(value) || previous === value) return;
          state = SHARED.sanitiseAttentionSpotlight({ ...state, mode: value });
          resetModeInteraction(previous, value);
          syncControlsFromState();
          refreshConditional();
          refreshPreview();
          saveLocal();
          if (!sendState()) refreshStatusForConnection();
        }
      }));
      appendTo(positionCard.body, modeSegmented.wrap);

      function addSlider(key, options) {
        const slider = track(UI.slider({
          ...options,
          value: state[key],
          onInput: value => onSliderInput(key, value),
          onChange: value => onSliderChange(key, value)
        }));
        sliders[key] = slider;
        return slider;
      }

      const xSlider = addSlider("x", {
        label: "Horizontal position", min: 0, max: 100, step: 1, unit: "%",
        ariaLabel: "Spotlight horizontal position percent"
      });
      const ySlider = addSlider("y", {
        label: "Vertical position", min: 0, max: 100, step: 1, unit: "%",
        ariaLabel: "Spotlight vertical position percent"
      });
      const fixedBox = UI.make("div", "ve-stack");
      appendTo(fixedBox, xSlider.wrap, ySlider.wrap,
        UI.info("Positions are percentages of the Puppet's screen width and height."));
      modeFields.fixed = fixedBox;
      positionCard.body.appendChild(fixedBox);

      const offsetXSlider = addSlider("offsetX", {
        label: "Horizontal offset", min: -50, max: 50, step: 1, unit: "%",
        ariaLabel: "Horizontal spotlight offset percent"
      });
      const offsetYSlider = addSlider("offsetY", {
        label: "Vertical offset", min: -50, max: 50, step: 1, unit: "%",
        ariaLabel: "Vertical spotlight offset percent"
      });
      const offsetBox = UI.make("div", "ve-stack");
      appendTo(offsetBox, offsetXSlider.wrap, offsetYSlider.wrap,
        UI.info("Offsets move the spotlight away from the centre or fixed position."));
      modeFields.offset = offsetBox;
      positionCard.body.appendChild(offsetBox);

      const sensitivitySlider = addSlider("sensitivity", {
        label: "Cursor sensitivity", min: 25, max: 200, step: 1, unit: "%",
        ariaLabel: "Spotlight cursor sensitivity percent"
      });
      const smoothingSlider = addSlider("smoothing", {
        label: "Movement smoothing", min: 0, max: 100, step: 1, unit: "%",
        ariaLabel: "Spotlight movement smoothing percent"
      });
      const lagSlider = addSlider("lag", {
        label: "Cursor lag", min: 0, max: 300, step: 5, unit: "ms",
        ariaLabel: "Spotlight cursor lag in milliseconds"
      });
      const cursorBox = UI.make("div", "ve-stack");
      appendTo(cursorBox, sensitivitySlider.wrap, smoothingSlider.wrap, lagSlider.wrap,
        UI.info("Move the pointer over the preview to test cursor following locally."));
      modeFields.cursor = cursorBox;
      positionCard.body.appendChild(cursorBox);
      if (positionCard.section) root.appendChild(positionCard.section);

      // ---- Appearance -----------------------------------------------------
      const appearanceCard = UI.card({
        title: "Spotlight appearance",
        description: "Shape the lit region, its surround and the colour of the light."
      });
      const shapeSegmented = track(UI.segmented({
        label: "Shape",
        options: [
          { value: "circle", label: "Circular" },
          { value: "ellipse", label: "Elliptical" }
        ],
        value: state.shape,
        ariaLabel: "Spotlight shape",
        onChange: value => {
          if (destroyed) return;
          if (!SHARED.SPOTLIGHT_SHAPES.includes(value) || state.shape === value) return;
          state = SHARED.sanitiseAttentionSpotlight({ ...state, shape: value });
          syncControlsFromState();
          refreshConditional();
          refreshPreview();
          saveLocal();
          if (!sendState()) refreshStatusForConnection();
        }
      }));
      appendTo(appearanceCard.body, shapeSegmented.wrap);

      const radiusSlider = addSlider("radius", {
        label: "Spotlight radius", min: 5, max: 85, step: 1, unit: "%",
        ariaLabel: "Spotlight radius percent"
      });
      modeFields.radius = UI.make("div", "ve-stack");
      appendTo(modeFields.radius, radiusSlider.wrap,
        UI.info("Radius is a percent of the shorter screen edge."));
      appearanceCard.body.appendChild(modeFields.radius);

      const widthSlider = addSlider("width", {
        label: "Spotlight width", min: 10, max: 100, step: 1, unit: "%",
        ariaLabel: "Spotlight width percent"
      });
      const heightSlider = addSlider("height", {
        label: "Spotlight height", min: 10, max: 100, step: 1, unit: "%",
        ariaLabel: "Spotlight height percent"
      });
      modeFields.ellipseSize = UI.make("div", "ve-stack");
      appendTo(modeFields.ellipseSize, widthSlider.wrap, heightSlider.wrap,
        UI.info("Width and height are percentages of the screen."));
      appearanceCard.body.appendChild(modeFields.ellipseSize);

      const brightnessSlider = addSlider("brightness", {
        label: "Spotlight brightness", min: 0, max: 100, step: 1, unit: "%",
        ariaLabel: "Spotlight brightness percent"
      });
      const darknessSlider = addSlider("darkness", {
        label: "Surrounding darkness", min: 0, max: 100, step: 1, unit: "%",
        ariaLabel: "Surrounding darkness percent"
      });
      const softnessSlider = addSlider("softness", {
        label: "Edge softness", min: 0, max: 100, step: 1, unit: "%",
        ariaLabel: "Spotlight edge softness percent"
      });
      const falloffSlider = addSlider("falloff", {
        label: "Light falloff", min: 0, max: 100, step: 1, unit: "%",
        ariaLabel: "Spotlight falloff percent"
      });
      appendTo(appearanceCard.body, brightnessSlider.wrap, darknessSlider.wrap,
        softnessSlider.wrap, falloffSlider.wrap);

      const tintToggle = track(UI.toggle({
        label: "Colour tint",
        description: "Tint the lit spotlight region with a subtle colour.",
        checked: state.tintEnabled === true,
        ariaLabel: "Enable spotlight colour tint",
        onChange: checked => {
          if (destroyed) return;
          state = SHARED.sanitiseAttentionSpotlight({ ...state, tintEnabled: checked === true });
          syncControlsFromState();
          refreshConditional();
          refreshPreview();
          saveLocal();
          if (!sendState()) refreshStatusForConnection();
        }
      }));
      appearanceCard.body.appendChild(tintToggle.row);

      const tintBox = UI.make("div", "ve-stack");
      const tintColorWrap = UI.make("div", "ve-field ve-color-field");
      const tintColorHead = UI.make("div", "ve-field-head");
      tintColorHead.appendChild(UI.make("span", "ve-field-label", "Tint colour"));
      const tintColorInput = UI.make("input", "pc-input ve-color");
      tintColorInput.type = "color";
      tintColorInput.value = state.tint;
      tintColorInput.setAttribute("aria-label", "Spotlight tint colour");
      tintColorHead.appendChild(tintColorInput);
      tintColorWrap.appendChild(tintColorHead);
      const tintColorHandle = {
        input: tintColorInput,
        set(value) { tintColorInput.value = value; },
        setDisabled(disabled) { tintColorInput.disabled = disabled === true; }
      };
      tracks.push(tintColorHandle);
      tintColorInput.addEventListener("input", () => {
        if (destroyed) return;
        const value = String(tintColorInput.value || "").toLowerCase();
        if (!isHex(value)) return;
        state = SHARED.sanitiseAttentionSpotlight({ ...state, tint: value });
        refreshConditional();
        refreshPreview();
      });
      tintColorInput.addEventListener("change", () => {
        if (destroyed) return;
        const value = String(tintColorInput.value || "").toLowerCase();
        if (!isHex(value)) return;
        state = SHARED.sanitiseAttentionSpotlight({ ...state, tint: value });
        refreshConditional();
        refreshPreview();
        saveLocal();
        if (!sendState()) refreshStatusForConnection();
      });
      const tintOpacitySlider = addSlider("tintOpacity", {
        label: "Tint strength", min: 0, max: 100, step: 1, unit: "%",
        ariaLabel: "Spotlight tint opacity percent"
      });
      appendTo(tintBox, tintColorWrap, tintOpacitySlider.wrap);
      appearanceCard.body.appendChild(tintBox);
      modeFields.tint = tintBox;
      if (appearanceCard.section) root.appendChild(appearanceCard.section);

      // ---- Advanced settings ---------------------------------------------
      const breathingToggle = track(UI.toggle({
        label: "Breathing pulse",
        description: "Gently pulse the spotlight size over time.",
        checked: state.breathing === true,
        ariaLabel: "Enable spotlight breathing pulse",
        onChange: checked => {
          if (destroyed) return;
          state = SHARED.sanitiseAttentionSpotlight({ ...state, breathing: checked === true });
          syncControlsFromState();
          refreshConditional();
          refreshPreview();
          saveLocal();
          if (!sendState()) refreshStatusForConnection();
        }
      }));
      const breathingDepthSlider = addSlider("breathingDepth", {
        label: "Pulse depth", min: 0, max: 40, step: 1, unit: "%",
        ariaLabel: "Spotlight breathing depth percent"
      });
      modeFields.breathingDepth = UI.make("div", "ve-stack");
      appendTo(modeFields.breathingDepth, breathingDepthSlider.wrap);

      const driftToggle = track(UI.toggle({
        label: "Slow drift",
        description: "Let the spotlight drift gently around its position.",
        checked: state.drift === true,
        ariaLabel: "Enable spotlight drift",
        onChange: checked => {
          if (destroyed) return;
          state = SHARED.sanitiseAttentionSpotlight({ ...state, drift: checked === true });
          syncControlsFromState();
          refreshConditional();
          refreshPreview();
          saveLocal();
          if (!sendState()) refreshStatusForConnection();
        }
      }));
      const driftAmountSlider = addSlider("driftAmount", {
        label: "Drift distance", min: 0, max: 20, step: 1, unit: "%",
        ariaLabel: "Spotlight drift distance percent"
      });
      const driftSpeedSlider = addSlider("driftSpeed", {
        label: "Drift speed", min: 5, max: 100, step: 1, unit: "%",
        ariaLabel: "Spotlight drift speed percent"
      });
      modeFields.drift = UI.make("div", "ve-stack");
      appendTo(modeFields.drift, driftAmountSlider.wrap, driftSpeedSlider.wrap);

      const variationSlider = addSlider("brightnessVariation", {
        label: "Brightness variation", min: 0, max: 100, step: 1, unit: "%",
        ariaLabel: "Spotlight brightness variation percent"
      });
      const variationSpeedSlider = addSlider("variationSpeed", {
        label: "Variation speed", min: 5, max: 100, step: 1, unit: "%",
        ariaLabel: "Spotlight brightness variation speed percent"
      });
      modeFields.variation = UI.make("div", "ve-stack");
      appendTo(modeFields.variation, variationSpeedSlider.wrap);

      const transitionSlider = addSlider("transitionMs", {
        label: "Transition speed", min: 0, max: 1000, step: 10, unit: "ms",
        ariaLabel: "Spotlight transition duration milliseconds"
      });

      const advanced = UI.details({
        summary: "Advanced settings",
        open: false,
        children: [
          breathingToggle.row,
          modeFields.breathingDepth,
          driftToggle.row,
          modeFields.drift,
          variationSlider.wrap,
          modeFields.variation,
          transitionSlider.wrap,
          UI.info("Transition speed controls the fade when Attention Spotlight turns on or off on the Puppet.")
        ]
      });
      if (advanced.details) root.appendChild(advanced.details);

      // ---- Status and reset ----------------------------------------------
      const statusCtl = UI.status();
      const resetButton = trackButton(UI.button({
        label: "Reset to defaults",
        variant: "secondary",
        title: "Restore the default Attention Spotlight settings.",
        onClick: () => {
          if (destroyed) return;
          resetDefaults();
        }
      }));
      const actions = UI.make("div", "ve-actions");
      appendTo(actions, statusCtl.node, resetButton);
      root.appendChild(actions);

      // ---- State helpers --------------------------------------------------
      function sanitiseField(key, value) {
        const number = numberOr(value, state[key]);
        state = SHARED.sanitiseAttentionSpotlight({ ...state, [key]: number });
        if (sliders[key] && typeof sliders[key].set === "function") {
          sliders[key].set(state[key]);
        }
      }

      function syncControlsFromState() {
        enableToggle.input.checked = state.enabled === true;
        if (modeSegmented.set) modeSegmented.set(state.mode);
        if (shapeSegmented.set) shapeSegmented.set(state.shape);
        if (tintToggle.input) tintToggle.input.checked = state.tintEnabled === true;
        if (breathingToggle.input) breathingToggle.input.checked = state.breathing === true;
        if (driftToggle.input) driftToggle.input.checked = state.drift === true;
        tintColorInput.value = state.tint;
        for (const key of Object.keys(sliders)) {
          if (sliders[key] && typeof sliders[key].set === "function") {
            sliders[key].set(state[key]);
          }
        }
      }

      function refreshConditional() {
        const mode = state.mode;
        setHidden(modeFields.fixed, mode !== "fixed");
        setHidden(modeFields.offset, mode === "cursor");
        setHidden(modeFields.cursor, mode !== "cursor");
        setHidden(modeFields.radius, state.shape === "ellipse");
        setHidden(modeFields.ellipseSize, state.shape !== "ellipse");
        setHidden(modeFields.tint, state.tintEnabled !== true);
        setHidden(modeFields.breathingDepth, state.breathing !== true);
        setHidden(modeFields.drift, state.drift !== true);
        setHidden(modeFields.variation, !(state.brightnessVariation > 0));
        if (preview && preview.stage) {
          if (preview.stage.dataset) {
            preview.stage.dataset.mode = mode;
            preview.stage.dataset.shape = state.shape;
          }
          preview.stage.setAttribute("data-mode", mode);
          preview.stage.setAttribute("data-shape", state.shape);
        }
      }

      function resetModeInteraction(previous, next) {
        if (previous === "cursor" || next === "cursor") {
          clearLagTimer();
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
      }

      function setStatus(text, tone) {
        try { statusCtl.set(text, tone || "neutral"); } catch (_) {}
      }

      function refreshStatusForConnection() {
        const p = context.getSelectedParticipant?.();
        if (!p) {
          setStatus("Choose a Puppet to configure Attention Spotlight.", "neutral");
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
          ? "Attention Spotlight is enabled in your saved settings."
          : "Preview ready. Enable Attention Spotlight to apply it.", "neutral");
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
            ? "Selected Puppet: " + (p.label || p.id) + " · ID " + p.id +
              (selectedBonded ? " · Connected" : " · Tether not verified")
            : "No Puppet selected. Choose one on Dashboard or in Tethering.";
        }
        setDisabledAll(!selectedBonded);
      }

      // ---- Sending and responses -----------------------------------------
      function sendState() {
        if (destroyed) return false;
        const p = context.getSelectedParticipant?.();
        if (!p || !p.bonded) {
          if (!p) setStatus("Choose a Puppet to configure Attention Spotlight.", "neutral");
          else setStatus("Puppet tether is not verified. Settings stay saved locally until it reconnects.", "pending");
          return false;
        }
        const payload = SHARED.normaliseAttentionSpotlight(state);
        if (!payload) {
          setStatus("Attention Spotlight settings are invalid. Check the values and try again.", "error");
          return false;
        }
        try {
          const requestId = context.sendCommand(COMMAND_SET, clone(payload), p.id);
          pendingRequest = {
            requestId: requestId == null ? null : String(requestId),
            peerId: String(p.id),
            sentKey: JSON.stringify(payload),
            action: payload.enabled ? "enable" : "disable"
          };
          setStatus(payload.enabled
            ? "Applying Attention Spotlight to the Puppet…"
            : "Turning Attention Spotlight off on the Puppet…", "pending");
          return true;
        } catch (error) {
          pendingRequest = null;
          setStatus("Could not send Attention Spotlight settings: " +
            (error && error.message ? error.message : String(error)), "error");
          return false;
        }
      }

      function handleResponse(message) {
        if (destroyed || !message || typeof message !== "object") return;
        if (String(message.from) !== String(selectedId)) return;
        if (message.command !== COMMAND_SET) return;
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
            confirmed = SHARED.normaliseAttentionSpotlight(message.result);
          }
          const localKey = JSON.stringify(SHARED.sanitiseAttentionSpotlight(state));
          if (confirmed && (!sent || !sent.sentKey || localKey === sent.sentKey)) {
            state = confirmed;
            syncControlsFromState();
            refreshConditional();
            refreshPreview();
            saveLocal();
          }
          setStatus(state.enabled
            ? "Puppet confirmed: Attention Spotlight is active."
            : "Puppet confirmed: Attention Spotlight is off.", "neutral");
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
        setStatus("Could not apply Attention Spotlight: " + errorText, "error");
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
        // Preview the configured appearance even while it is not active on the
        // Puppet. The real executor receives the actual enabled flag.
        return state.enabled ? state : { ...state, enabled: true };
      }

      function onPreviewPointer(event) {
        if (destroyed || state.mode !== "cursor" || !event) return;
        const x = Number(event.clientX);
        const y = Number(event.clientY);
        if (!Number.isFinite(x) || !Number.isFinite(y)) return;
        const size = measurePreview();
        pointerLast = { x: x - size.left, y: y - size.top };
        pointerTarget = SHARED.spotlightCursorTarget(state, size.width, size.height, pointerLast.x, pointerLast.y);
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
        } else {
          clearLagTimer();
          desiredFocus = { ...pointerTarget };
          schedulePreviewFrame();
        }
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
        const size = measurePreview();
        const plan = SHARED.spotlightPlan(previewConfig(), size.width, size.height, nowMs(), previewFocus, { reducedMotion });
        return plan.animated === true;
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
          const alpha = SHARED.spotlightSmoothingAlpha(state.smoothing, dt);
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
        if (destroyed || !preview || !previewLight || !previewShadow) return;
        const size = measurePreview();
        if (state.mode === "cursor") {
          if (!previewFocus) {
            previewFocus = { x: size.width / 2, y: size.height / 2 };
            if (!desiredFocus) desiredFocus = { ...previewFocus };
          }
          previewFocus.x = clamp(previewFocus.x, 0, size.width);
          previewFocus.y = clamp(previewFocus.y, 0, size.height);
        }
        const plan = SHARED.spotlightPlan(
          previewConfig(),
          size.width,
          size.height,
          Number.isFinite(time) ? time : nowMs(),
          state.mode === "cursor" ? previewFocus : null,
          { reducedMotion }
        );
        try {
          Object.assign(previewLight.style, plan.light.style);
          Object.assign(previewShadow.style, plan.shadow.style);
          previewLight.style.pointerEvents = "none";
          previewShadow.style.pointerEvents = "none";
        } catch (_) {}
        if (previewFocusNode) {
          previewFocusNode.hidden = false;
          if (previewFocusNode.style) {
            previewFocusNode.style.display = "block";
            previewFocusNode.style.left = Math.round(plan.focus.x) + "px";
            previewFocusNode.style.top = Math.round(plan.focus.y) + "px";
          }
          previewFocusNode.setAttribute("data-active", state.enabled ? "true" : "false");
        }
        if (preview.captionEl) {
          const modeLabel = MODE_LABELS[state.mode] || state.mode;
          const shapeLabel = SHAPE_LABELS[state.shape] || state.shape;
          preview.captionEl.textContent = (state.enabled ? "Live preview" : "Preview — not active") +
            " · " + modeLabel + " · " + shapeLabel + " · " + Math.round(plan.radiusPx) + "px radius";
        }
      }

      function refreshPreview() {
        renderPreview(nowMs());
        schedulePreviewFrameIfNeeded();
      }

      // ---- Field handlers -------------------------------------------------
      function onSliderInput(key, value) {
        if (destroyed) return;
        sanitiseField(key, value);
        if ((key === "sensitivity" || key === "lag" || key === "smoothing") &&
            state.mode === "cursor" && pointerLast) {
          pointerTarget = SHARED.spotlightCursorTarget(
            state, measurePreview().width, measurePreview().height, pointerLast.x, pointerLast.y
          );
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
        refreshConditional();
        refreshPreview();
      }

      function onSliderChange(key, value) {
        if (destroyed) return;
        sanitiseField(key, value);
        refreshConditional();
        refreshPreview();
        saveLocal();
        if (!sendState()) refreshStatusForConnection();
      }

      function resetDefaults() {
        state = SHARED.spotlightDefaults();
        clearLagTimer();
        cancelPreviewFrame();
        previewFocus = null;
        desiredFocus = null;
        pointerTarget = null;
        pointerLast = null;
        lastFrameTs = 0;
        syncControlsFromState();
        refreshConditional();
        refreshPreview();
        saveLocal();
        if (!sendState()) refreshStatusForConnection();
      }

      // ---- Loading, subscriptions and lifecycle ---------------------------
      function load(p) {
        clearLagTimer();
        cancelPreviewFrame();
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
              const saved = typeof context.getSetting === "function"
                ? context.getSetting("state", null, p.id) : null;
              if (saved && typeof saved === "object" && !Array.isArray(saved)) source = saved;
            } catch (_) {}
          }
        }
        state = source ? SHARED.sanitiseAttentionSpotlight(source) : SHARED.spotlightDefaults();
        syncControlsFromState();
        refreshConditional();
        updateAvailability(p);
        refreshPreview();
        if (!p) setStatus("Choose a Puppet to configure Attention Spotlight.", "neutral");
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

      function onResize() {
        if (destroyed) return;
        if (state.mode === "cursor" && pointerLast) {
          const size = measurePreview();
          pointerTarget = SHARED.spotlightCursorTarget(state, size.width, size.height, pointerLast.x, pointerLast.y);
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
        try { offParticipantStatus?.(); } catch (_) {}
        try { offSelection?.(); } catch (_) {}
        try { offResponse?.(); } catch (_) {}
        try { root.remove?.(); } catch (_) {}
        previewLight = null;
        previewShadow = null;
        previewFocusNode = null;
        mediaQuery = null;
      };
    }
  });

  console.info("[Puppet Client Attention Spotlight] Control registered.");
})();
