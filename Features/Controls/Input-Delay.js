/* Puppet Client Input Delay control: configure fixed, variable or progressive
 * delays for supported movement keys and game-area clicks. The preview is a
 * local timing simulation and never sends game input.
 */
(() => {
  "use strict";

  const ROOT = window;
  if (!ROOT.PuppetClientControlPanel) {
    console.error("[Puppet Client Input Delay] Control panel unavailable.");
    return;
  }
  const SHARED = ROOT.PuppetClientInputDelayShared;
  const UI = ROOT.PuppetClientVisualEffectsUI;
  const INPUT = ROOT.PuppetClientInputShared;
  if (!SHARED || typeof SHARED.inputDelayDefaults !== "function" ||
      typeof SHARED.sanitiseInputDelay !== "function" ||
      typeof SHARED.normaliseInputDelay !== "function" ||
      typeof SHARED.delayForInput !== "function" ||
      typeof SHARED.formatDelay !== "function" ||
      !UI || typeof UI.createStyleNode !== "function" ||
      typeof UI.card !== "function" || typeof UI.previewStage !== "function" ||
      !INPUT || typeof INPUT.codeForEvent !== "function") {
    console.error("[Puppet Client Input Delay] Shared Input Delay support is unavailable.");
    return;
  }

  const CONTROL_ID = "input-delay";
  const COMMAND_SET = "input-delay.set";
  const PREVIEW_SCALE_MS = 2000;
  const MODE_LABELS = Object.freeze({
    fixed: "Fixed delay",
    variable: "Variable delay",
    progressive: "Progressive delay"
  });

  const clone = value => value == null ? value : JSON.parse(JSON.stringify(value));

  ROOT.PuppetClientControlPanel.registerControl({
    id: "input-delay",
    title: "Input Delay",
    description: "Delay supported keyboard and mouse input on the Puppet.",
    keywords: ["input", "delay", "lag", "latency", "keyboard", "mouse", "timing", "response", "slow", "controls"],

    mount(context, workspace) {
      const doc = ROOT.document || (typeof document !== "undefined" ? document : null);
      const setTimer = typeof ROOT.setTimeout === "function"
        ? (fn, ms) => ROOT.setTimeout(fn, ms)
        : (typeof setTimeout === "function" ? (fn, ms) => setTimeout(fn, ms) : null);
      const clearTimer = typeof ROOT.clearTimeout === "function"
        ? id => ROOT.clearTimeout(id)
        : (typeof clearTimeout === "function" ? id => clearTimeout(id) : null);
      const nowMs = () => {
        try {
          if (ROOT.performance && typeof ROOT.performance.now === "function") {
            const value = ROOT.performance.now();
            if (Number.isFinite(value)) return value;
          }
        } catch {}
        return Date.now();
      };
      const prefersReducedMotion = () => {
        try {
          return !!(typeof ROOT.matchMedia === "function" &&
            ROOT.matchMedia("(prefers-reduced-motion: reduce)").matches === true);
        } catch {
          return false;
        }
      };

      let state = SHARED.inputDelayDefaults();
      let selectedId = null;
      let selectedBonded = false;
      let pendingRequest = null;
      let destroyed = false;

      // Preview state: bounded to at most two scheduled timers at a time.
      let previewActivationAt = nowMs();
      let previewRun = 0;
      const previewTimers = new Set();

      const tracks = [];
      const buttons = [];
      const sliders = Object.create(null);
      const modeFields = Object.create(null);

      const root = UI.make("div", "pc-feature ve-feature pc-input-delay-control");
      if (root && typeof root.setAttribute === "function") {
        root.setAttribute("data-control-id", CONTROL_ID);
      }
      const style = UI.createStyleNode();
      if (style) root.appendChild(style);
      const localStyle = UI.make("style");
      if (localStyle) {
        localStyle.textContent = `
          .pc-input-delay-control .ve-id-readout{font-size:12px;font-weight:600;line-height:1.45;color:var(--pc-text);padding:8px 10px;border:1px solid var(--pc-border);border-radius:var(--pc-radius-sm);background:var(--pc-well-bg);box-shadow:var(--pc-shadow-inset);overflow-wrap:anywhere}
          .pc-input-delay-control .ve-id-preview{display:grid;gap:10px;padding:12px;border:1px solid var(--pc-border);border-radius:var(--pc-radius-sm);background:var(--pc-well-bg);box-shadow:var(--pc-shadow-inset);outline:none;min-width:0}
          .pc-input-delay-control .ve-id-preview:focus-visible{border-color:var(--pc-accent);box-shadow:var(--pc-ring),var(--pc-shadow-inset)}
          .pc-input-delay-control .ve-id-timeline{position:relative;height:46px;min-width:0;border-radius:8px;background:linear-gradient(180deg,rgba(var(--pc-ink-rgb),.38),rgba(var(--pc-ink-rgb),.16));border:1px solid var(--pc-border);overflow:hidden;box-shadow:inset 0 1px 0 rgba(var(--pc-soft-rgb),.05)}
          .pc-input-delay-control .ve-id-timeline-bar{position:absolute;left:0;top:0;bottom:0;width:0;background:linear-gradient(90deg,rgba(var(--pc-accent-rgb),.16),rgba(var(--pc-accent-rgb),.44));border-right:1px solid rgba(var(--pc-accent-rgb),.55);pointer-events:none;transition:none}
          .pc-input-delay-control .ve-id-timeline-marker{position:absolute;top:9px;width:auto;height:auto;min-height:0;box-sizing:border-box;transform:translateX(-50%);padding:3px 7px;border-radius:5px;border:1px solid var(--pc-border-strong);background:var(--pc-surface-2);color:var(--pc-text-2);font-size:10px;font-weight:700;line-height:1.2;letter-spacing:.04em;white-space:nowrap;pointer-events:none;transition:none;box-shadow:0 2px 6px rgba(var(--pc-ink-rgb),.35)}
          .pc-input-delay-control .ve-id-timeline-marker--input{border-color:var(--pc-border-accent);color:var(--pc-accent-soft)}
          .pc-input-delay-control .ve-id-timeline-marker--output{border-color:var(--pc-border-strong)}
          .pc-input-delay-control .ve-id-timeline-marker[data-active="true"]{background:var(--pc-selected-bg);border-color:var(--pc-accent);color:var(--pc-accent-soft);box-shadow:0 0 0 2px rgba(var(--pc-accent-rgb),.2)}
          .pc-input-delay-control .ve-id-live{margin:0;font-size:12px;line-height:1.5;color:var(--pc-text-2);min-height:18px;overflow-wrap:anywhere}
          .pc-input-delay-control .ve-id-live[data-state="waiting"]{color:var(--pc-accent-text)}
          .pc-input-delay-control .ve-id-live[data-state="delivered"]{color:var(--pc-accent-soft)}
          .pc-input-delay-control .ve-id-safety{font-size:11.5px;line-height:1.5;color:var(--pc-text-3);margin:0}
          .pc-input-delay-control .ve-id-test-button{justify-self:start;min-height:32px}
          @media(max-width:480px){.pc-input-delay-control .ve-id-preview{padding:10px}.pc-input-delay-control .ve-id-timeline-marker{font-size:9px;padding:2px 5px}}
          @media(prefers-reduced-motion:reduce){.pc-input-delay-control .ve-id-timeline-bar,.pc-input-delay-control .ve-id-timeline-marker{transition:none!important}}
        `;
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
      function addClass(node, name) {
        if (!node) return;
        const current = String(node.className || "");
        if (current.split(/\s+/).includes(name)) return;
        node.className = current ? current + " " + name : name;
      }
      function appendTo(parent, ...nodes) {
        if (!parent) return parent;
        for (const node of nodes) {
          if (node) parent.appendChild(node);
        }
        return parent;
      }
      function setHidden(node, hidden) {
        if (!node) return;
        if (node.hidden !== undefined) node.hidden = hidden;
        if (node.style) node.style.display = hidden ? "none" : "";
        if (typeof node.setAttribute === "function") {
          node.setAttribute("aria-hidden", hidden ? "true" : "false");
        }
      }

      // ---- Activation ----------------------------------------------------
      const headerCard = UI.card({
        title: "Input Delay",
        description: "Delay supported movement keys and game-area clicks on the Puppet. Chat typing and safety controls always pass through."
      });
      const enableToggle = track(UI.toggle({
        label: "Enable Input Delay",
        description: "Applies the selected delay to supported inputs on the Puppet.",
        checked: state.enabled === true,
        ariaLabel: "Enable Input Delay",
        onChange: checked => {
          if (destroyed) return;
          state = SHARED.sanitiseInputDelay({ ...state, enabled: checked === true });
          syncControlsFromState();
          refreshReadoutAndPreview();
          commitState();
        }
      }));
      const targetInfo = UI.info("No Puppet selected. Choose one on Dashboard or in Tethering.");
      appendTo(headerCard.body, enableToggle.row, targetInfo);
      if (headerCard.section) root.appendChild(headerCard.section);

      // ---- Live preview --------------------------------------------------
      const previewCard = UI.card({
        title: "Delay preview",
        description: "Preview simulation — no game input is sent."
      });
      const readout = UI.make("div", "ve-id-readout", "");
      if (readout) readout.setAttribute("aria-live", "polite");
      const previewBox = UI.make("div", "ve-id-preview");
      if (previewBox) {
        previewBox.tabIndex = 0;
        previewBox.setAttribute("tabindex", "0");
        previewBox.setAttribute("aria-label",
          "Input Delay preview simulation. Press a supported movement key or use Send test input.");
      }
      const timeline = UI.make("div", "ve-id-timeline");
      if (timeline) timeline.setAttribute("aria-hidden", "true");
      const timelineBar = UI.make("div", "ve-id-timeline-bar");
      const inputMarker = UI.make("span", "ve-id-timeline-marker ve-id-timeline-marker--input", "Input");
      const outputMarker = UI.make("span", "ve-id-timeline-marker ve-id-timeline-marker--output", "Delayed");
      if (inputMarker) {
        inputMarker.setAttribute("data-active", "false");
        if (inputMarker.style) inputMarker.style.left = "6%";
      }
      if (outputMarker) {
        outputMarker.setAttribute("data-active", "false");
        if (outputMarker.style) outputMarker.style.left = "6%";
      }
      appendTo(timeline, timelineBar, inputMarker, outputMarker);
      const live = UI.make("p", "ve-id-live", "Ready. Send a test input to compare original and delayed timing.");
      if (live) {
        live.setAttribute("role", "status");
        live.setAttribute("aria-live", "polite");
        live.setAttribute("data-state", "idle");
      }
      const testButton = trackButton(UI.button({
        label: "Send test input",
        variant: "primary",
        title: "Run the local delay preview simulation.",
        onClick: () => {
          if (destroyed) return;
          runPreviewTest("Test input");
        }
      }));
      addClass(testButton, "ve-id-test-button");
      const previewRow = UI.make("div", "ve-row");
      appendTo(previewRow, testButton);
      appendTo(previewBox, timeline, live, previewRow);
      const previewNote = UI.info(
        "The timeline spans 2 seconds. Focus this preview and press a supported movement key, or use Send test input. " +
        "This simulation never sends game input."
      );
      appendTo(previewCard.body, readout, previewBox, previewNote);
      if (previewCard.section) root.appendChild(previewCard.section);

      // ---- Delay timing settings -----------------------------------------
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

      const modeCard = UI.card({
        title: "Delay timing",
        description: "Choose how each supported input gets its wait time."
      });
      const modeSegmented = track(UI.segmented({
        label: "Delay mode",
        options: [
          { value: "fixed", label: "Fixed delay", title: "Every supported input waits the same amount." },
          { value: "variable", label: "Variable delay", title: "Each input waits a random amount between two values." },
          { value: "progressive", label: "Progressive delay", title: "The delay changes gradually over time." }
        ],
        value: state.mode,
        ariaLabel: "Delay mode",
        onChange: value => {
          if (destroyed) return;
          if (!SHARED.MODES.includes(value) || state.mode === value) return;
          state = SHARED.sanitiseInputDelay({ ...state, mode: value });
          if (state.mode === "progressive") previewActivationAt = nowMs();
          syncControlsFromState();
          refreshContextual();
          refreshReadoutAndPreview();
          commitState();
        }
      }));
      modeCard.body.appendChild(modeSegmented.wrap);

      const delaySlider = addSlider("delayMs", {
        label: "Delay",
        min: 0, max: 2000, step: 10, unit: "ms",
        ariaLabel: "Fixed input delay in milliseconds"
      });
      const fixedBox = UI.make("div", "ve-stack");
      appendTo(fixedBox,
        delaySlider.wrap,
        UI.info("Every supported input waits this long before it runs."));
      modeFields.fixed = fixedBox;
      modeCard.body.appendChild(fixedBox);

      const minDelaySlider = addSlider("minDelayMs", {
        label: "Minimum delay",
        min: 0, max: 2000, step: 10, unit: "ms",
        ariaLabel: "Minimum variable delay in milliseconds"
      });
      const maxDelaySlider = addSlider("maxDelayMs", {
        label: "Maximum delay",
        min: 0, max: 2000, step: 10, unit: "ms",
        ariaLabel: "Maximum variable delay in milliseconds"
      });
      const variableBox = UI.make("div", "ve-stack");
      appendTo(variableBox,
        minDelaySlider.wrap,
        maxDelaySlider.wrap,
        UI.info("Each input picks a random delay between the minimum and maximum values."));
      modeFields.variable = variableBox;
      modeCard.body.appendChild(variableBox);

      const startDelaySlider = addSlider("startDelayMs", {
        label: "Start delay",
        min: 0, max: 2000, step: 10, unit: "ms",
        ariaLabel: "Progressive starting delay in milliseconds"
      });
      const endDelaySlider = addSlider("endDelayMs", {
        label: "End delay",
        min: 0, max: 2000, step: 10, unit: "ms",
        ariaLabel: "Progressive ending delay in milliseconds"
      });
      const rampSecondsSlider = addSlider("rampSeconds", {
        label: "Ramp duration",
        min: 1, max: 300, step: 1, unit: "s",
        ariaLabel: "Progressive ramp duration in seconds"
      });
      const progressiveBox = UI.make("div", "ve-stack");
      appendTo(progressiveBox,
        startDelaySlider.wrap,
        endDelaySlider.wrap,
        rampSecondsSlider.wrap,
        UI.info("The delay moves smoothly from the start value to the end value over the ramp duration."));
      modeFields.progressive = progressiveBox;
      modeCard.body.appendChild(progressiveBox);
      if (modeCard.section) root.appendChild(modeCard.section);

      // ---- Input targets --------------------------------------------------
      const targetsCard = UI.card({
        title: "Input targets",
        description: "Choose which supported inputs are affected. Leave an input unchecked to let it pass unchanged."
      });
      const keyboardToggle = track(UI.toggle({
        label: "Keyboard actions",
        description: "Arrow keys and W A S D movement keys. Chat typing is never delayed.",
        checked: state.categories.keyboard === true,
        ariaLabel: "Delay keyboard actions",
        onChange: checked => {
          if (destroyed) return;
          state = SHARED.sanitiseInputDelay({
            ...state,
            categories: { ...state.categories, keyboard: checked === true }
          });
          syncControlsFromState();
          refreshReadoutAndPreview();
          commitState();
        }
      }));
      const mouseToggle = track(UI.toggle({
        label: "Mouse clicks",
        description: "Primary clicks on the game area only. Puppet Client panels, buttons and links are never delayed.",
        checked: state.categories.mouse === true,
        ariaLabel: "Delay mouse clicks",
        onChange: checked => {
          if (destroyed) return;
          state = SHARED.sanitiseInputDelay({
            ...state,
            categories: { ...state.categories, mouse: checked === true }
          });
          syncControlsFromState();
          refreshReadoutAndPreview();
          commitState();
        }
      }));
      const safetyNote = UI.make("p", "ve-id-safety",
        "Safety: Escape, chat typing, Puppet Client panels and emergency controls always pass through immediately.");
      appendTo(targetsCard.body, keyboardToggle.row, mouseToggle.row, safetyNote);
      if (targetsCard.section) root.appendChild(targetsCard.section);

      // ---- Advanced settings ---------------------------------------------
      const variationSlider = addSlider("variationMs", {
        label: "Random variation",
        min: 0, max: 1000, step: 10, unit: "ms",
        ariaLabel: "Random delay variation in milliseconds"
      });
      const variationBox = UI.make("div", "ve-stack");
      appendTo(variationBox,
        variationSlider.wrap,
        UI.info("Adds random variation around fixed and progressive delays. Variable mode uses its own range."));
      modeFields.variation = variationBox;
      const advanced = UI.details({
        summary: "Advanced settings",
        open: false,
        children: [
          variationBox,
          UI.info("Variation is applied per input, so the wait time can be slightly shorter or longer than the base delay.")
        ]
      });
      if (advanced.details) root.appendChild(advanced.details);

      // ---- Status and reset ----------------------------------------------
      const statusCtl = UI.status();
      const resetButton = trackButton(UI.button({
        label: "Reset to defaults",
        variant: "secondary",
        title: "Restore the default Input Delay settings.",
        onClick: () => {
          if (destroyed) return;
          resetDefaults();
        }
      }));
      const actions = UI.make("div", "ve-actions");
      appendTo(actions, statusCtl ? statusCtl.node : null, resetButton);
      root.appendChild(actions);

      // ---- State helpers --------------------------------------------------
      function setStatus(text, tone) {
        try { if (statusCtl) statusCtl.set(text, tone || "neutral"); } catch {}
      }

      function sanitiseField(key, value) {
        const numeric = Number(value);
        if (!Number.isFinite(numeric)) return;
        const next = { ...state, [key]: numeric };
        if (key === "minDelayMs" && next.minDelayMs > next.maxDelayMs) {
          next.maxDelayMs = next.minDelayMs;
        }
        if (key === "maxDelayMs" && next.maxDelayMs < next.minDelayMs) {
          next.minDelayMs = next.maxDelayMs;
        }
        state = SHARED.sanitiseInputDelay(next);
        if (key === "minDelayMs" || key === "maxDelayMs") {
          if (sliders.minDelayMs) sliders.minDelayMs.set(state.minDelayMs);
          if (sliders.maxDelayMs) sliders.maxDelayMs.set(state.maxDelayMs);
        }
        if (state.mode === "progressive" &&
            (key === "startDelayMs" || key === "endDelayMs" || key === "rampSeconds")) {
          previewActivationAt = nowMs();
        }
      }

      function syncControlsFromState() {
        if (enableToggle && enableToggle.input) enableToggle.input.checked = state.enabled === true;
        if (modeSegmented && typeof modeSegmented.set === "function") modeSegmented.set(state.mode);
        if (keyboardToggle && keyboardToggle.input) keyboardToggle.input.checked = state.categories.keyboard === true;
        if (mouseToggle && mouseToggle.input) mouseToggle.input.checked = state.categories.mouse === true;
        for (const key of Object.keys(sliders)) {
          const slider = sliders[key];
          if (slider && typeof slider.set === "function") slider.set(state[key]);
        }
      }

      function refreshContextual() {
        if (modeFields.fixed) setHidden(modeFields.fixed, state.mode !== "fixed");
        if (modeFields.variable) setHidden(modeFields.variable, state.mode !== "variable");
        if (modeFields.progressive) setHidden(modeFields.progressive, state.mode !== "progressive");
        if (modeFields.variation) setHidden(modeFields.variation, state.mode === "variable");
      }

      function setDisabledAll(disabled) {
        for (const handle of tracks) {
          try { handle.setDisabled(disabled === true); } catch {}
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

      function saveLocal() {
        if (!selectedId) return;
        try {
          context.setSetting("state", clone(state), selectedId);
        } catch (_) {}
      }

      function refreshStatusForConnection() {
        const p = typeof context.getSelectedParticipant === "function"
          ? context.getSelectedParticipant() : null;
        if (!p) {
          setStatus("Choose a Puppet to configure Input Delay.", "neutral");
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
          setStatus((info.label || "Saved") +
            (info.revision != null ? " · revision " + info.revision : "") + ".", "neutral");
          return;
        }
        setStatus(state.enabled
          ? "Input Delay is enabled in your saved settings."
          : "Preview ready. Enable Input Delay to apply it.", "neutral");
      }

      function commitState() {
        saveLocal();
        if (!sendState()) refreshStatusForConnection();
      }

      // ---- Preview simulation ---------------------------------------------
      function clearPreviewTimers() {
        for (const id of [...previewTimers]) {
          try { if (clearTimer) clearTimer(id); } catch {}
        }
        previewTimers.clear();
      }

      function schedulePreview(fn, ms) {
        if (!setTimer) return null;
        const id = setTimer(() => {
          previewTimers.delete(id);
          if (!destroyed) fn();
        }, Math.max(0, Math.round(ms)));
        previewTimers.add(id);
        return id;
      }

      function delayPercent(ms) {
        return Math.max(0, Math.min(100, (Number(ms) / PREVIEW_SCALE_MS) * 100));
      }

      function markerLeft(percent) {
        const clamped = Math.max(0, Math.min(100, Number(percent) || 0));
        return (6 + clamped * 0.88).toFixed(2) + "%";
      }

      function setMarkerActive(node, active) {
        if (!node) return;
        if (typeof node.setAttribute === "function") {
          node.setAttribute("data-active", active ? "true" : "false");
        }
      }

      function setPreviewMarkers(percent, animate, durationMs) {
        const clamped = Math.max(0, Math.min(100, Number(percent) || 0));
        const canAnimate = animate === true && !prefersReducedMotion() && durationMs > 0;
        if (timelineBar && timelineBar.style) {
          timelineBar.style.transition = canAnimate
            ? "width " + Math.round(durationMs) + "ms linear" : "none";
          timelineBar.style.width = clamped.toFixed(2) + "%";
        }
        if (outputMarker && outputMarker.style) {
          outputMarker.style.transition = canAnimate
            ? "left " + Math.round(durationMs) + "ms linear" : "none";
          outputMarker.style.left = markerLeft(clamped);
        }
        if (inputMarker && inputMarker.style) {
          inputMarker.style.left = "6%";
        }
      }

      function effectivePreviewDelay() {
        const elapsed = Math.max(0, nowMs() - previewActivationAt);
        return SHARED.delayForInput(state, elapsed, 0.5);
      }

      function previewReadoutText() {
        const elapsed = Math.max(0, nowMs() - previewActivationAt);
        if (state.mode === "variable") {
          return "Variable delay: " + SHARED.formatDelay(state.minDelayMs) +
            " up to " + SHARED.formatDelay(state.maxDelayMs) + ", chosen randomly for each input.";
        }
        if (state.mode === "progressive") {
          const current = SHARED.delayForInput(state, elapsed, 0.5);
          return "Progressive delay: " + SHARED.formatDelay(state.startDelayMs) +
            " → " + SHARED.formatDelay(state.endDelayMs) + " over " + state.rampSeconds +
            " s · current " + SHARED.formatDelay(current) + ".";
        }
        const variation = state.variationMs > 0 ? " ± " + state.variationMs + " ms random variation" : "";
        return "Fixed delay: " + SHARED.formatDelay(state.delayMs) + variation + ".";
      }

      function resetPreviewVisual() {
        const delay = effectivePreviewDelay();
        const percent = delayPercent(delay);
        setMarkerActive(inputMarker, false);
        setMarkerActive(outputMarker, false);
        setPreviewMarkers(percent, false, 0);
        if (live) {
          live.textContent = "Ready. Send a test input to compare original and delayed timing.";
          live.setAttribute("data-state", "idle");
        }
      }

      function refreshReadoutAndPreview() {
        if (destroyed) return;
        previewRun += 1;
        clearPreviewTimers();
        if (readout) {
          readout.textContent = previewReadoutText();
        }
        resetPreviewVisual();
      }

      function runPreviewTest(label) {
        if (destroyed) return;
        if (!selectedBonded) return;
        previewRun += 1;
        const token = previewRun;
        clearPreviewTimers();
        const elapsed = Math.max(0, nowMs() - previewActivationAt);
        const random = (() => {
          try { return typeof Math.random === "function" ? Math.random() : 0.5; }
          catch (_) { return 0.5; }
        })();
        const delay = SHARED.delayForInput(state, elapsed, random);
        const percent = delayPercent(delay);
        const labelText = String(label || "Test input");
        setMarkerActive(inputMarker, true);
        setMarkerActive(outputMarker, false);
        setPreviewMarkers(0, false, 0);
        try {
          if (timeline && typeof timeline.getBoundingClientRect === "function") {
            timeline.getBoundingClientRect();
          }
        } catch (_) {}
        if (delay > 0 && !prefersReducedMotion()) {
          setPreviewMarkers(percent, true, delay);
        } else {
          setPreviewMarkers(percent, false, 0);
        }
        if (live) {
          live.textContent = "Input: " + labelText + " — original sent. Delayed execution expected in " +
            SHARED.formatDelay(delay) + ".";
          live.setAttribute("data-state", "waiting");
        }
        schedulePreview(() => {
          if (destroyed || token !== previewRun) return;
          setMarkerActive(inputMarker, false);
          setMarkerActive(outputMarker, true);
          setPreviewMarkers(percent, false, 0);
          if (live) {
            live.textContent = "Delivered: " + labelText + " after " + SHARED.formatDelay(delay) + ".";
            live.setAttribute("data-state", "delivered");
          }
          schedulePreview(() => {
            if (destroyed || token !== previewRun) return;
            resetPreviewVisual();
          }, 1500);
        }, delay);
      }

      function onPreviewKeyDown(event) {
        if (destroyed || !event) return;
        if (event.defaultPrevented === true) return;
        if (typeof INPUT.isSyntheticEvent === "function" && INPUT.isSyntheticEvent(event)) return;
        if (typeof INPUT.isSafetyKeyEvent === "function" && INPUT.isSafetyKeyEvent(event)) return;
        const code = INPUT.codeForEvent(event);
        const descriptor = code && typeof INPUT.keyDescriptor === "function"
          ? INPUT.keyDescriptor(code) : null;
        if (!descriptor) return;
        if (typeof event.preventDefault === "function") event.preventDefault();
        if (typeof event.stopPropagation === "function") event.stopPropagation();
        runPreviewTest(descriptor.action + " (" + descriptor.label + ")");
      }
      if (previewBox && typeof previewBox.addEventListener === "function") {
        previewBox.addEventListener("keydown", onPreviewKeyDown);
      }

      // ---- Queries and sending --------------------------------------------
      function sendState() {
        if (destroyed) return false;
        const p = typeof context.getSelectedParticipant === "function"
          ? context.getSelectedParticipant() : null;
        if (!p || p.bonded !== true) {
          pendingRequest = null;
          if (!p) setStatus("Choose a Puppet to configure Input Delay.", "neutral");
          else setStatus("Puppet tether is not verified. Settings stay saved locally until it reconnects.", "pending");
          return false;
        }
        const payload = SHARED.normaliseInputDelay(state);
        if (!payload) {
          setStatus("Input Delay settings are invalid. Check the values and try again.", "error");
          return false;
        }
        try {
          if (typeof context.sendCommand !== "function") {
            throw new Error("Control transport is unavailable.");
          }
          const requestId = context.sendCommand(COMMAND_SET, clone(payload), p.id);
          pendingRequest = {
            requestId: requestId == null ? null : String(requestId),
            peerId: String(p.id),
            sentKey: JSON.stringify(payload),
            action: payload.enabled ? "enable" : "disable"
          };
          setStatus(payload.enabled ? "Applying Input Delay to the Puppet…" : "Turning Input Delay off on the Puppet…", "pending");
          return true;
        } catch (error) {
          pendingRequest = null;
          setStatus("Could not send Input Delay settings: " +
            (error && error.message ? error.message : String(error)), "error");
          return false;
        }
      }

      function handleResponse(message) {
        if (destroyed || !message || typeof message !== "object") return;
        if (selectedId === null || String(message.from) !== String(selectedId)) return;
        if (String(message.command || "") !== COMMAND_SET) return;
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
            try { confirmed = SHARED.normaliseInputDelay(message.result); }
            catch (_) { confirmed = null; }
          }
          const localKey = JSON.stringify(SHARED.sanitiseInputDelay(state));
          if (confirmed && (!sent || !sent.sentKey || localKey === sent.sentKey)) {
            state = confirmed;
            if (state.mode === "progressive") previewActivationAt = nowMs();
            syncControlsFromState();
            refreshContextual();
            refreshReadoutAndPreview();
            saveLocal();
          }
          setStatus(state.enabled
            ? "Puppet confirmed: Input Delay is active."
            : "Puppet confirmed: Input Delay is off.", "neutral");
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
        setStatus("Could not apply Input Delay: " + errorText, "error");
      }

      // ---- Field handlers --------------------------------------------------
      function onSliderInput(key, value) {
        if (destroyed) return;
        sanitiseField(key, value);
        refreshContextual();
        refreshReadoutAndPreview();
      }

      function onSliderChange(key, value) {
        if (destroyed) return;
        sanitiseField(key, value);
        refreshContextual();
        refreshReadoutAndPreview();
        commitState();
      }

      function resetDefaults() {
        state = SHARED.inputDelayDefaults();
        previewActivationAt = nowMs();
        syncControlsFromState();
        refreshContextual();
        refreshReadoutAndPreview();
        commitState();
      }

      // ---- Loading and lifecycle ------------------------------------------
      function load(p) {
        previewRun += 1;
        clearPreviewTimers();
        pendingRequest = null;
        let source = null;
        if (p && p.id != null) {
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
        state = source ? SHARED.sanitiseInputDelay(source) : SHARED.inputDelayDefaults();
        previewActivationAt = nowMs();
        updateAvailability(p);
        syncControlsFromState();
        refreshContextual();
        refreshReadoutAndPreview();
        if (!p) setStatus("Choose a Puppet to configure Input Delay.", "neutral");
        else if (!selectedBonded) {
          setStatus("Puppet tether not verified. Settings are saved locally and inputs are disabled until connected.", "pending");
        } else {
          refreshStatusForConnection();
        }
      }

      const offSelection = typeof context.onSelectionChange === "function"
        ? context.onSelectionChange(p => {
            if (destroyed) return;
            load(p && p.id != null ? p : null);
          })
        : null;
      const offResponse = typeof context.onResponse === "function"
        ? context.onResponse(handleResponse)
        : null;
      const offParticipantStatus = typeof context.onParticipantStatus === "function"
        ? context.onParticipantStatus(p => {
            if (destroyed || !p || p.id == null || selectedId === null ||
                String(p.id) !== selectedId) return;
            const wasBonded = selectedBonded;
            updateAvailability(p);
            if (wasBonded !== selectedBonded) {
              if (selectedBonded) setStatus("Puppet tether verified. Changes will apply when you edit them.", "neutral");
              else setStatus("Puppet tether is not verified. Settings stay saved locally until it reconnects.", "pending");
            }
          })
        : null;

      function onVisibilityChange() {
        if (destroyed) return;
        if (doc && doc.visibilityState === "hidden") {
          previewRun += 1;
          clearPreviewTimers();
        } else {
          refreshReadoutAndPreview();
        }
      }
      if (doc && typeof doc.addEventListener === "function") {
        doc.addEventListener("visibilitychange", onVisibilityChange);
      }

      try {
        if (typeof workspace.appendChild === "function") workspace.appendChild(root);
        else if (typeof workspace.append === "function") workspace.append(root);
      } catch (_) {}

      load(typeof context.getSelectedParticipant === "function"
        ? context.getSelectedParticipant() : null);

      return () => {
        if (destroyed) return;
        try { saveLocal(); } catch (_) {}
        destroyed = true;
        previewRun += 1;
        clearPreviewTimers();
        if (previewBox && typeof previewBox.removeEventListener === "function") {
          try { previewBox.removeEventListener("keydown", onPreviewKeyDown); } catch (_) {}
        }
        if (doc && typeof doc.removeEventListener === "function") {
          try { doc.removeEventListener("visibilitychange", onVisibilityChange); } catch (_) {}
        }
        try { offParticipantStatus?.(); } catch (_) {}
        try { offSelection?.(); } catch (_) {}
        try { offResponse?.(); } catch (_) {}
        try { root.remove?.(); } catch (_) {}
      };
    }
  });

  console.info("[Puppet Client Input Delay] browser interface control registered.");
})();
