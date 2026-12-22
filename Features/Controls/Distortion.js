/* Puppet Client Distortion control: combine visual interference effects,
 * preview them live with the shared rendering model and send them to the
 * selected Puppet through the generic control-state path.
 */
(() => {
  "use strict";

  const ROOT = window;
  if (!ROOT.PuppetClientControlPanel) {
    console.error("[Puppet Client Distortion] Control panel unavailable.");
    return;
  }
  const SHARED = ROOT.PuppetClientVisualEffectsShared;
  const UI = ROOT.PuppetClientVisualEffectsUI;
  if (!SHARED || typeof SHARED.distortionDefaults !== "function" ||
      typeof SHARED.distortionPlan !== "function" ||
      typeof SHARED.sanitiseDistortion !== "function" ||
      typeof SHARED.matchDistortionPreset !== "function" ||
      typeof SHARED.applyDistortionPreset !== "function" ||
      !UI || typeof UI.createStyleNode !== "function" ||
      typeof UI.card !== "function" || typeof UI.previewStage !== "function") {
    console.error("[Puppet Client Distortion] Shared visual effects support is unavailable.");
    return;
  }

  const CONTROL_ID = "distortion";
  const COMMAND_SET = "distortion.set";
  const EFFECT_KEYS = ["chromatic", "warp", "static", "glitch", "haze", "color", "vignette"];
  const clone = value => value == null ? value : JSON.parse(JSON.stringify(value));
  const MINI_PRESETS = Array.isArray(SHARED.DISTORTION_PRESET_NAMES)
    ? SHARED.DISTORTION_PRESET_NAMES : ["subtle", "unsettling", "glitched", "hazy", "disorienting", "extreme", "custom"];
  const MINI_PRESET_OPTIONS = MINI_PRESETS.map(name => ({
    value: name,
    label: SHARED.DISTORTION_PRESETS && SHARED.DISTORTION_PRESETS[name] && SHARED.DISTORTION_PRESETS[name].label
      ? SHARED.DISTORTION_PRESETS[name].label : name
  }));

  ROOT.PuppetClientControlPanel.registerControl({
    id: "distortion",
    title: "Distortion",
    description: "Distort the Puppet's screen with visual interference effects.",
    keywords: ["distortion", "visual", "chromatic", "aberration", "warp", "static", "noise", "glitch", "haze", "blur", "colour", "color", "vignette", "screen", "effect", "effects"],

    mini: {
      title: "Distortion",
      read(api) {
        const record = typeof api.getControlState === "function" ? api.getControlState() : null;
        const payload = record && record.payload && typeof record.payload === "object" && !Array.isArray(record.payload)
          ? record.payload : null;
        let source = null;
        if (payload && ((payload.effects && typeof payload.effects === "object") ||
            typeof payload.intensity === "number" || typeof payload.preset === "string")) {
          source = payload;
        } else {
          const saved = api.get("state", null);
          if (saved && typeof saved === "object") source = saved;
        }
        const next = SHARED.sanitiseDistortion(source);
        if (payload && typeof payload.enabled !== "boolean" && record && record.enabled === true) next.enabled = true;
        return next;
      },
      normalise(value) {
        return SHARED.sanitiseDistortion(value);
      },
      apply(api, nextState, change) {
        let next;
        if (change && change.key === "preset" && change.value !== "custom") {
          const applied = SHARED.applyDistortionPreset(String(change.value));
          next = SHARED.sanitiseDistortion({ ...applied, enabled: nextState.enabled === true, preset: change.value });
        } else if (change && change.key === "preset") {
          next = SHARED.sanitiseDistortion({ ...nextState, preset: "custom" });
        } else {
          next = SHARED.sanitiseDistortion(nextState);
          next.preset = SHARED.matchDistortionPreset(next);
        }
        api.set("state", clone(next));
        api.send(COMMAND_SET, clone(next));
        return clone(next);
      },
      controls: [
        { type: "toggle", key: "enabled", label: "Enable Distortion" },
        {
          type: "range", key: "intensity", label: "Overall intensity",
          min: 0, max: 100, step: 1,
          format: value => Math.round(Number(value) || 0) + "%"
        },
        { type: "select", key: "preset", label: "Preset", options: MINI_PRESET_OPTIONS }
      ]
    },

    mount(context, workspace) {
      let destroyed = false;
      let selectedId = null;
      let selectedBonded = false;
      let state = SHARED.sanitiseDistortion(SHARED.distortionDefaults());
      let pendingRequest = null;
      let resizeTimer = null;
      let previewRaf = null;
      let previewTimeout = null;
      let previewAnimating = false;
      let lastPreviewTick = 0;
      let lastPreviewSvg = "";
      let motionQuery = null;

      const syncBindings = [];
      const disableControls = [];
      const effectCards = {};
      const glitchBandNodes = [];
      let hazeTintFieldRef = null;
      let colorTintFieldRef = null;
      let colorTintOpacityRef = null;

      const nowMs = () => {
        try {
          const value = ROOT.performance && typeof ROOT.performance.now === "function"
            ? ROOT.performance.now() : null;
          if (Number.isFinite(value)) return value;
        } catch {}
        return Date.now();
      };
      const prefersReducedMotion = () => {
        try {
          return !!(typeof ROOT.matchMedia === "function" &&
            ROOT.matchMedia("(prefers-reduced-motion: reduce)").matches);
        } catch { return false; }
      };
      const documentHidden = () => {
        try { return document.visibilityState === "hidden"; } catch { return false; }
      };
      const participant = () => {
        try {
          const p = typeof context.getSelectedParticipant === "function"
            ? context.getSelectedParticipant() : null;
          return p && p.id != null ? p : null;
        } catch { return null; }
      };

      // ---- DOM scaffolding -------------------------------------------------
      const root = UI.make("div", "pc-feature ve-feature pc-distortion-control");
      root.setAttribute("data-control-id", CONTROL_ID);
      const styleNode = UI.createStyleNode();
      if (styleNode) root.appendChild(styleNode);

      const target = UI.make("div", "pc-control-target", "No Puppet selected.");
      const status = typeof UI.status === "function" ? UI.status() : null;
      const setStatus = (text, tone = "neutral") => {
        if (!status) return;
        if (typeof status.set === "function") status.set(text, tone);
      };

      const activation = UI.card({
        title: "Distortion",
        description: "Change how the game looks with layered visual interference. Blindness stays independent.",
        className: "ve-activation-card"
      });

      const enabledToggle = UI.toggle({
        label: "Enable Distortion",
        description: "Applies the selected effects to the Puppet's screen.",
        checked: state.enabled === true,
        ariaLabel: "Enable Distortion",
        onChange(checked) {
          if (destroyed) return;
          state.enabled = checked === true;
          commitCurrentState();
        }
      });
      activation.body.appendChild(enabledToggle.row);
      disableControls.push(enabledToggle);
      syncBindings.push(() => { enabledToggle.input.checked = state.enabled === true; });

      const overallIntensity = UI.slider({
        label: "Overall intensity",
        value: state.intensity,
        min: 0, max: 100, step: 1, decimals: 0, unit: "%",
        ariaLabel: "Overall Distortion intensity",
        onInput(value) {
          if (destroyed) return;
          state.intensity = value;
          quickPreviewChange();
        },
        onChange(value) {
          if (destroyed) return;
          state.intensity = value;
          commitCurrentState();
        }
      });
      activation.body.appendChild(overallIntensity.wrap);
      disableControls.push(overallIntensity);
      syncBindings.push(() => overallIntensity.set(state.intensity));

      const overallSpeed = UI.slider({
        label: "Animation speed",
        value: state.speed,
        min: 25, max: 200, step: 5, decimals: 0, unit: "%",
        ariaLabel: "Distortion animation speed",
        onInput(value) {
          if (destroyed) return;
          state.speed = value;
          quickPreviewChange();
        },
        onChange(value) {
          if (destroyed) return;
          state.speed = value;
          commitCurrentState();
        }
      });
      activation.body.appendChild(overallSpeed.wrap);
      disableControls.push(overallSpeed);
      syncBindings.push(() => overallSpeed.set(state.speed));

      const PRESET_LABELS = SHARED.DISTORTION_PRESETS || {};
      const presetNames = Array.isArray(SHARED.DISTORTION_PRESET_NAMES)
        ? SHARED.DISTORTION_PRESET_NAMES : ["subtle", "unsettling", "glitched", "hazy", "disorienting", "extreme", "custom"];
      const presetControl = UI.segmented({
        label: "Preset",
        options: presetNames.map(name => ({
          value: name,
          label: PRESET_LABELS[name] && PRESET_LABELS[name].label ? PRESET_LABELS[name].label : name,
          title: name === "custom" ? "Manual settings" : "Apply the " + name + " effect preset"
        })),
        value: state.preset,
        ariaLabel: "Distortion preset",
        onChange(name) {
          if (destroyed) return;
          selectPreset(String(name));
        }
      });
      activation.body.appendChild(presetControl.wrap);
      disableControls.push(presetControl);

      // ---- Live preview ----------------------------------------------------
      const preview = UI.previewStage({
        label: "Live preview",
        caption: "Live preview on a mock room."
      });
      preview.stage.setAttribute("aria-label", "Live Distortion preview");
      const previewFilterHost = UI.make("div", "ve-preview-filter-host");
      previewFilterHost.setAttribute("aria-hidden", "true");
      if (previewFilterHost.style) {
        Object.assign(previewFilterHost.style, {
          position: "absolute", width: "0", height: "0", overflow: "hidden",
          pointerEvents: "none", left: "0", top: "0"
        });
      }
      const previewFilterTarget = preview.world || preview.scene;
      previewFilterTarget.style.filter = "none";

      const makePreviewLayer = className => {
        const node = UI.make("div", "ve-preview-layer " + className);
        node.setAttribute("aria-hidden", "true");
        return node;
      };
      const hazeLayer = makePreviewLayer("ve-preview-haze");
      const colorLayer = makePreviewLayer("ve-preview-color");
      const colorTintLayer = makePreviewLayer("ve-preview-color-tint");
      const noiseLayer = makePreviewLayer("ve-preview-noise");
      const glitchBandsLayer = makePreviewLayer("ve-preview-glitch-bands");
      for (let index = 0; index < 5; index += 1) {
        const band = makePreviewLayer("ve-preview-glitch-band");
        glitchBandNodes.push(band);
        glitchBandsLayer.appendChild(band);
      }
      const glitchFlashLayer = makePreviewLayer("ve-preview-glitch-flash");
      const vignetteLayer = makePreviewLayer("ve-preview-vignette");
      preview.stage.append(
        hazeLayer, colorLayer, colorTintLayer, noiseLayer,
        glitchBandsLayer, glitchFlashLayer, vignetteLayer, previewFilterHost
      );
      if (preview.focus) preview.focus.hidden = true;

      // ---- Effect cards ----------------------------------------------------
      const addSlider = (parent, options) => {
        const control = UI.slider(options);
        parent.appendChild(control.wrap);
        disableControls.push(control);
        return control;
      };
      const addToggle = (parent, options) => {
        const control = UI.toggle(options);
        parent.appendChild(control.row);
        disableControls.push(control);
        return control;
      };
      const addSelect = (parent, options) => {
        const control = UI.select(options);
        parent.appendChild(control.wrap);
        disableControls.push(control);
        return control;
      };
      const addColorField = (parent, label, getValue, setValue) => {
        const wrap = UI.make("div", "ve-field ve-color-field");
        const head = UI.make("div", "ve-field-head");
        head.appendChild(UI.make("span", "ve-field-label", label));
        const input = UI.make("input", "pc-input ve-color");
        input.type = "color";
        input.value = getValue();
        input.setAttribute("aria-label", label);
        input.addEventListener("input", () => {
          if (destroyed) return;
          setValue(String(input.value || "").toLowerCase());
          quickPreviewChange();
        });
        input.addEventListener("change", () => {
          if (destroyed) return;
          setValue(String(input.value || "").toLowerCase());
          commitCurrentState();
        });
        head.appendChild(input);
        wrap.append(head);
        parent.appendChild(wrap);
        disableControls.push({ setDisabled(disabled) { input.disabled = !!disabled; } });
        syncBindings.push(() => {
          const value = getValue();
          if (input.value !== value) input.value = value;
        });
        return { wrap, input };
      };
      const registerEffectToggle = (card, key, label) => {
        const toggle = UI.toggle({
          label,
          description: "",
          checked: state.effects[key].enabled === true,
          ariaLabel: "Enable " + label + " effect",
          onChange(checked) {
            if (destroyed) return;
            state.effects[key].enabled = checked === true;
            commitCurrentState();
          }
        });
        card.body.appendChild(toggle.row);
        disableControls.push(toggle);
        syncBindings.push(() => { toggle.input.checked = state.effects[key].enabled === true; });
        return toggle;
      };
      const effectCard = (key, title, description, build) => {
        const card = UI.card({ title, description, className: "ve-effect-card" });
        card.section.setAttribute("data-effect", key);
        const settings = UI.make("div", "ve-effect-settings");
        card.settings = settings;
        effectCards[key] = card;
        registerEffectToggle(card, key, title);
        build(settings);
        card.body.appendChild(settings);
        settings.hidden = state.effects[key].enabled !== true;
        return card;
      };
      // Bind helpers keep the wiring compact and always read from state.
      const bindSlider = (effect, field, label, min, max, step, unit, parent, extra = {}) => {
        const control = addSlider(parent, {
          label,
          value: state.effects[effect][field],
          min, max, step,
          decimals: extra.decimals || 0,
          unit,
          ariaLabel: extra.ariaLabel || (label + " for " + effect),
          onInput(value) {
            if (destroyed) return;
            state.effects[effect][field] = value;
            quickPreviewChange();
          },
          onChange(value) {
            if (destroyed) return;
            state.effects[effect][field] = value;
            commitCurrentState();
          }
        });
        syncBindings.push(() => control.set(state.effects[effect][field]));
        return control;
      };
      const bindSelect = (effect, field, label, options, parent) => {
        const control = addSelect(parent, {
          label,
          options,
          value: state.effects[effect][field],
          ariaLabel: label + " for " + effect,
          onChange(value) {
            if (destroyed) return;
            state.effects[effect][field] = value;
            commitCurrentState();
          }
        });
        syncBindings.push(() => control.set(state.effects[effect][field]));
        return control;
      };
      const bindBool = (effect, field, label, description, parent) => {
        const control = addToggle(parent, {
          label,
          description,
          checked: state.effects[effect][field] === true,
          ariaLabel: label + " for " + effect,
          onChange(checked) {
            if (destroyed) return;
            state.effects[effect][field] = checked === true;
            commitCurrentState();
          }
        });
        syncBindings.push(() => { control.input.checked = state.effects[effect][field] === true; });
        return control;
      };

      // 1. Chromatic Aberration
      effectCard("chromatic", "Chromatic Aberration",
        "Separates red and blue channels for a coloured fringe.",
        body => {
          bindSlider("chromatic", "separation", "Separation", 0, 100, 1, "%", body);
          bindSlider("chromatic", "intensity", "Intensity", 0, 100, 1, "%", body);
          bindBool("chromatic", "pulse", "Pulsing", "Slowly varies the separation distance.", body);
        });

      // 2. Screen Warping
      effectCard("warp", "Screen Warping",
        "Bends the scene with flowing displacement.",
        body => {
          bindSlider("warp", "intensity", "Warp intensity", 0, 100, 1, "%", body);
          bindSlider("warp", "scale", "Distortion scale", 0, 100, 1, "%", body);
          bindSlider("warp", "speed", "Movement speed", 0, 100, 1, "%", body);
          bindSelect("warp", "direction", "Direction", [
            { value: "horizontal", label: "Horizontal" },
            { value: "vertical", label: "Vertical" },
            { value: "diagonal", label: "Diagonal" },
            { value: "both", label: "Both directions" }
          ], body);
          bindBool("warp", "animated", "Animated warping", "Moves the warp over time.", body);
        });

      // 3. Static Interference
      effectCard("static", "Static Interference",
        "Adds visual noise across the screen without expensive random elements.",
        body => {
          bindSlider("static", "intensity", "Noise intensity", 0, 100, 1, "%", body);
          bindSlider("static", "density", "Noise density", 0, 100, 1, "%", body);
          bindSlider("static", "frequency", "Frequency", 0, 100, 1, "%", body);
          bindSlider("static", "opacity", "Opacity", 0, 100, 1, "%", body);
          bindBool("static", "bursts", "Intermittent bursts", "Shows noise in short bursts instead of continuously.", body);
        });

      // 4. Glitch
      effectCard("glitch", "Glitch",
        "Shows brief horizontal tearing bands and colour flashes.",
        body => {
          bindSlider("glitch", "frequency", "Frequency", 0, 100, 1, "%", body);
          bindSlider("glitch", "duration", "Duration", 100, 1200, 10, "ms", body);
          bindSlider("glitch", "intensity", "Intensity", 0, 100, 1, "%", body);
          bindSlider("glitch", "randomization", "Randomisation", 0, 100, 1, "%", body);
          bindSlider("glitch", "burstProbability", "Burst probability", 0, 100, 1, "%", body);
        });

      // 5. Haze
      effectCard("haze", "Haze",
        "Softens the view with an atmospheric blur and optional colour tint.",
        body => {
          bindSlider("haze", "blur", "Blur intensity", 0, 100, 1, "%", body);
          bindSlider("haze", "opacity", "Haze opacity", 0, 100, 1, "%", body);
          const tintToggle = bindBool("haze", "tintEnabled", "Colour tint", "Adds a coloured atmosphere to the haze.", body);
          const tintField = addColorField(
            body, "Tint colour",
            () => state.effects.haze.tint,
            value => { state.effects.haze.tint = value; }
          );
          hazeTintFieldRef = tintField;
          tintField.wrap.hidden = state.effects.haze.tintEnabled !== true;
          tintToggle.input.addEventListener("change", syncConditionalVisibility);
          bindSelect("haze", "edge", "Edge behaviour", [
            { value: "full", label: "Full screen" },
            { value: "soft", label: "Soft edges" },
            { value: "vignette", label: "Edge-weighted" }
          ], body);
        });

      // 6. Colour Distortion
      effectCard("color", "Colour Distortion",
        "Shifts hue and changes saturation, contrast and brightness.",
        body => {
          bindSlider("color", "hue", "Hue rotation", -180, 180, 1, "deg", body);
          bindSlider("color", "saturation", "Saturation", 0, 200, 1, "%", body);
          bindSlider("color", "contrast", "Contrast", 50, 200, 1, "%", body);
          bindSlider("color", "brightness", "Brightness", 50, 200, 1, "%", body);
          const tintToggle = bindBool("color", "tintEnabled", "Colour tint", "Adds a tint over the distorted view.", body);
          const tintField = addColorField(
            body, "Tint colour",
            () => state.effects.color.tint,
            value => { state.effects.color.tint = value; }
          );
          const tintOpacity = bindSlider("color", "tintOpacity", "Tint opacity", 0, 100, 1, "%", body);
          colorTintFieldRef = tintField;
          colorTintOpacityRef = tintOpacity;
          tintToggle.input.addEventListener("change", syncConditionalVisibility);
          tintField.wrap.hidden = state.effects.color.tintEnabled !== true;
          tintOpacity.wrap.hidden = state.effects.color.tintEnabled !== true;
        });

      // 7. Vignette
      effectCard("vignette", "Vignette",
        "Darkens the edges of the screen.",
        body => {
          bindSlider("vignette", "darkness", "Darkness", 0, 100, 1, "%", body);
          bindSlider("vignette", "radius", "Radius", 10, 90, 1, "%", body);
          bindSlider("vignette", "feather", "Feathering", 0, 100, 1, "%", body);
          bindSelect("vignette", "shape", "Shape", [
            { value: "ellipse", label: "Ellipse" },
            { value: "circle", label: "Circle" }
          ], body);
        });

      // ---- Root assembly ---------------------------------------------------
      root.append(target);
      if (status) root.appendChild(status.node);
      root.appendChild(activation.section);
      root.appendChild(preview.section);
      for (const key of EFFECT_KEYS) {
        if (effectCards[key]) root.appendChild(effectCards[key].section);
      }
      const info = typeof UI.info === "function"
        ? UI.info("Distortion layers sit below Tunnel Vision and Blindness. The Puppet keeps its view; Blindness remains independent.")
        : null;
      if (info) root.appendChild(info);
      workspace.appendChild(root);

      function syncConditionalVisibility() {
        for (const key of EFFECT_KEYS) {
          const card = effectCards[key];
          if (card && card.settings) card.settings.hidden = state.effects[key].enabled !== true;
        }
        // Hide tint rows immediately when their tint toggle is off.
        if (hazeTintFieldRef) {
          hazeTintFieldRef.wrap.hidden = state.effects.haze.tintEnabled !== true;
        }
        if (colorTintFieldRef) {
          colorTintFieldRef.wrap.hidden = state.effects.color.tintEnabled !== true;
        }
        if (colorTintOpacityRef) {
          colorTintOpacityRef.wrap.hidden = state.effects.color.tintEnabled !== true;
        }
      }

      // Show the configured effect in the preview even while Distortion is
      // disabled, matching Tunnel Vision. The caption states that it is not
      // active on the Puppet; the real executor still receives state.enabled.
      function previewConfig() {
        return state.enabled ? state : { ...state, enabled: true };
      }

      function updatePreviewCaption() {
        if (!preview || !preview.captionEl) return;
        const activeCount = EFFECT_KEYS.filter(key => state.effects[key].enabled === true).length;
        const text = activeCount
          ? (state.enabled ? "Live preview · " : "Preview — not active · ") +
            activeCount + " effect" + (activeCount === 1 ? "" : "s") + " selected"
          : "Live preview · No effects enabled";
        if (preview.captionEl.textContent !== text) preview.captionEl.textContent = text;
      }

      function applyPreviewPlan(time) {
        if (!preview || !preview.stage) return null;
        const width = Math.max(1, Number(preview.stage.clientWidth) || 440);
        const height = Math.max(1, Number(preview.stage.clientHeight) || Math.round(width * 9 / 16));
        let plan;
        try {
          plan = SHARED.distortionPlan(previewConfig(), width, height, time, {
            idPrefix: "pc-distortion-preview",
            reducedMotion: prefersReducedMotion()
          });
        } catch (error) {
          console.warn("[Puppet Client Distortion] Preview plan failed.", error);
          return null;
        }
        const layers = (plan && plan.layers) || {};
        const applyLayer = (node, entry) => {
          if (!node) return;
          const next = entry && entry.style ? entry.style : { display: "none" };
          Object.assign(node.style, next);
        };
        applyLayer(hazeLayer, layers.haze);
        applyLayer(colorLayer, layers.color);
        applyLayer(colorTintLayer, layers.colorTint);
        applyLayer(noiseLayer, layers.noise);
        applyLayer(vignetteLayer, layers.vignette);
        const canvas = (plan && plan.canvas) || {};
        previewFilterTarget.style.filter = canvas.active && canvas.styleValue ? canvas.styleValue : "none";
        const svg = canvas.svg || "";
        if (svg !== lastPreviewSvg) {
          previewFilterHost.innerHTML = svg;
          lastPreviewSvg = svg;
        }
        const glitch = (plan && plan.glitch) || {};
        const bands = Array.isArray(glitch.bands) ? glitch.bands : [];
        for (let index = 0; index < glitchBandNodes.length; index += 1) {
          const style = bands[index] && bands[index].style
            ? bands[index].style : { display: "none" };
          Object.assign(glitchBandNodes[index].style, style);
        }
        glitchBandsLayer.style.display = glitch.visible && bands.length ? "block" : "none";
        const flash = glitch.flash && glitch.flash.style ? glitch.flash.style : { display: "none" };
        Object.assign(glitchFlashLayer.style, flash);
        updatePreviewCaption();
        return plan || { animated: false };
      }

      function cancelPreviewFrame() {
        if (previewRaf !== null) {
          try { if (typeof ROOT.cancelAnimationFrame === "function") ROOT.cancelAnimationFrame(previewRaf); } catch {}
          previewRaf = null;
        }
        if (previewTimeout !== null) {
          try { if (typeof ROOT.clearTimeout === "function") ROOT.clearTimeout(previewTimeout); } catch {}
          previewTimeout = null;
        }
      }
      function schedulePreviewFrame() {
        if (destroyed || !previewAnimating || previewRaf !== null || previewTimeout !== null) return;
        if (typeof ROOT.requestAnimationFrame === "function") {
          try {
            previewRaf = ROOT.requestAnimationFrame(stepPreview);
            if (previewRaf !== null) return;
          } catch { previewRaf = null; }
        }
        if (typeof ROOT.setTimeout === "function") {
          try {
            previewTimeout = ROOT.setTimeout(() => {
              previewTimeout = null;
              stepPreview(nowMs());
            }, 90);
          } catch { previewTimeout = null; }
        }
      }
      function stepPreview(timestamp) {
        previewRaf = null;
        if (destroyed || !previewAnimating) return;
        if (documentHidden() || prefersReducedMotion()) {
          previewAnimating = false;
          if (prefersReducedMotion()) refreshPreview();
          return;
        }
        const now = Number.isFinite(Number(timestamp)) ? Number(timestamp) : nowMs();
        if (lastPreviewTick && now - lastPreviewTick < 70) {
          schedulePreviewFrame();
          return;
        }
        lastPreviewTick = now;
        const plan = applyPreviewPlan(now);
        previewAnimating = !!(plan && plan.animated);
        if (previewAnimating) schedulePreviewFrame();
      }
      function refreshPreview() {
        if (destroyed) return;
        cancelPreviewFrame();
        lastPreviewTick = 0;
        const plan = applyPreviewPlan(nowMs());
        previewAnimating = !!(plan && plan.animated) &&
          !prefersReducedMotion() && !documentHidden();
        if (previewAnimating) schedulePreviewFrame();
      }

      // ---- State, persistence and sending ---------------------------------
      function publishMiniState() {
        const p = participant();
        if (!p) return;
        try { ROOT.PuppetClientMiniShared?.publish?.(CONTROL_ID, String(p.id), "workspace", clone(state)); } catch {}
      }

      function saveLocal() {
        const p = participant();
        if (!p || typeof context.setSetting !== "function") return;
        try {
          context.setSetting("state", clone(state), p.id);
        } catch (error) {
          console.warn("[Puppet Client Distortion] Could not save local settings.", error);
        }
        publishMiniState();
      }

      function send() {
        saveLocal();
        const p = participant();
        if (!p || p.bonded !== true) {
          pendingRequest = null;
          setStatus("Select a verified Puppet tether first. Settings were saved locally.", "pending");
          return false;
        }
        try {
          if (typeof context.sendCommand !== "function") {
            throw new Error("Control transport is unavailable.");
          }
          const requestId = context.sendCommand(COMMAND_SET, clone(state), p.id);
          pendingRequest = {
            id: requestId == null ? null : String(requestId),
            peerId: String(p.id)
          };
          setStatus(state.enabled ? "Sending Distortion settings…" : "Turning Distortion off…", "pending");
          return true;
        } catch (error) {
          pendingRequest = null;
          setStatus("Could not send Distortion settings: " + (error && error.message ? error.message : error), "error");
          return false;
        }
      }

      function syncPresetLabel() {
        if (presetControl && typeof presetControl.set === "function") {
          presetControl.set(state.preset);
        }
      }

      function syncFromState() {
        for (const binding of syncBindings) {
          try { binding(); } catch {}
        }
        syncPresetLabel();
        syncConditionalVisibility();
        refreshDisabled();
      }

      function quickPreviewChange() {
        if (destroyed) return;
        state = SHARED.sanitiseDistortion(state);
        state.preset = SHARED.matchDistortionPreset(state);
        syncPresetLabel();
        refreshPreview();
      }

      function commitCurrentState() {
        if (destroyed) return;
        state = SHARED.sanitiseDistortion(state);
        state.preset = SHARED.matchDistortionPreset(state);
        syncPresetLabel();
        syncConditionalVisibility();
        refreshPreview();
        send();
      }

      function applyStateToControls() {
        syncFromState();
      }

      function selectPreset(name) {
        if (destroyed) return;
        if (!presetNames.includes(name)) return;
        if (name === "custom") {
          state.preset = "custom";
          syncPresetLabel();
          refreshPreview();
          send();
          return;
        }
        const wasEnabled = state.enabled === true;
        let next = SHARED.applyDistortionPreset(name);
        if (!next || typeof next !== "object") return;
        next = SHARED.sanitiseDistortion(next);
        next.enabled = wasEnabled;
        next.preset = name;
        state = next;
        applyStateToControls();
        refreshPreview();
        send();
      }

      function refreshDisabled() {
        const disabled = destroyed || !selectedId || !selectedBonded;
        for (const control of disableControls) {
          try {
            if (control && typeof control.setDisabled === "function") control.setDisabled(disabled);
            else if (control && control.input) control.input.disabled = disabled;
          } catch {}
        }
      }

      function refreshChrome() {
        const p = participant();
        target.textContent = p
          ? "Controlling: " + (p.label || p.id) + " · ID " + p.id
          : "No Puppet selected. Choose one on Dashboard.";
        refreshDisabled();
      }

      function readSavedState(p) {
        let record = null;
        if (p && typeof context.getControlState === "function") {
          try { record = context.getControlState(CONTROL_ID, p.id); } catch { record = null; }
        }
        const payload = record && record.payload && typeof record.payload === "object"
          ? record.payload : null;
        if (payload && (payload.effects && typeof payload.effects === "object" ||
            typeof payload.intensity === "number" || typeof payload.preset === "string")) {
          const next = SHARED.sanitiseDistortion(payload);
          if (typeof payload.enabled !== "boolean" && record.enabled === true) next.enabled = true;
          return { state: next, record };
        }
        if (p && typeof context.getSetting === "function") {
          let saved = null;
          try { saved = context.getSetting("state", null, p.id); } catch { saved = null; }
          if (saved && typeof saved === "object") {
            return { state: SHARED.sanitiseDistortion(saved), record };
          }
        }
        return { state: SHARED.sanitiseDistortion(SHARED.distortionDefaults()), record };
      }

      function loadParticipant(p) {
        selectedId = p && p.id != null ? String(p.id) : null;
        selectedBonded = !!(p && p.bonded === true);
        pendingRequest = null;
        const loaded = readSavedState(p);
        state = loaded.state;
        const record = loaded.record;
        applyStateToControls();
        refreshChrome();
        refreshPreview();
        if (!p) {
          setStatus("Choose a Puppet.", "neutral");
        } else if (!selectedBonded) {
          setStatus("Puppet tether not verified. Settings are saved locally; inputs are disabled until connected.", "pending");
        } else if (record && record.status === "pending") {
          setStatus("Saved locally — pending delivery to the Puppet.", "pending");
        } else if (record && record.status === "failed") {
          setStatus("Last Distortion change failed: " + (record.lastError || "not applied"), "error");
        } else if (record && record.status && record.status !== "none") {
          setStatus(record.enabled === true ? "Distortion settings are active on the Puppet." : "Distortion is off on the Puppet.", "neutral");
        } else {
          setStatus("Ready to configure Distortion.", "neutral");
        }
      }

      // ---- Listeners -------------------------------------------------------
      const onResize = () => {
        if (destroyed) return;
        if (resizeTimer !== null) {
          try { if (typeof ROOT.clearTimeout === "function") ROOT.clearTimeout(resizeTimer); } catch {}
          resizeTimer = null;
        }
        if (typeof ROOT.setTimeout !== "function") {
          refreshPreview();
          return;
        }
        try {
          resizeTimer = ROOT.setTimeout(() => {
            resizeTimer = null;
            if (!destroyed) refreshPreview();
          }, 120);
        } catch { resizeTimer = null; refreshPreview(); }
      };
      const onVisibility = () => {
        if (destroyed) return;
        if (documentHidden()) {
          previewAnimating = false;
          cancelPreviewFrame();
        } else {
          refreshPreview();
        }
      };
      const onMotionChange = () => {
        if (!destroyed) refreshPreview();
      };

      if (typeof ROOT.addEventListener === "function") ROOT.addEventListener("resize", onResize);
      if (typeof document.addEventListener === "function") document.addEventListener("visibilitychange", onVisibility);
      if (typeof ROOT.matchMedia === "function") {
        try {
          motionQuery = ROOT.matchMedia("(prefers-reduced-motion: reduce)");
          if (motionQuery && typeof motionQuery.addEventListener === "function") {
            motionQuery.addEventListener("change", onMotionChange);
          }
        } catch { motionQuery = null; }
      }

      const offSelection = typeof context.onSelectionChange === "function"
        ? context.onSelectionChange(p => {
            if (destroyed) return;
            loadParticipant(p && p.id != null ? p : null);
          })
        : () => {};
      const offStatus = typeof context.onParticipantStatus === "function"
        ? context.onParticipantStatus(p => {
            if (destroyed || !p || selectedId === null || String(p.id) !== String(selectedId)) return;
            const wasBonded = selectedBonded;
            selectedBonded = p.bonded === true;
            refreshChrome();
            if (!wasBonded && selectedBonded) {
              setStatus("Puppet connected. Changes can be sent now.", "neutral");
            } else if (wasBonded && !selectedBonded) {
              setStatus("Puppet disconnected. Settings remain saved locally; inputs are disabled.", "pending");
            }
          })
        : () => {};
      const offResponse = typeof context.onResponse === "function"
        ? context.onResponse(message => {
            if (destroyed || !message) return;
            if (selectedId === null || String(message.from) !== String(selectedId)) return;
            if (String(message.command || "") !== COMMAND_SET) return;
            if (!pendingRequest) return;
            if (pendingRequest.peerId !== String(selectedId)) return;
            if (pendingRequest.id !== null && message.requestId != null &&
                String(message.requestId) !== pendingRequest.id) return;
            const request = pendingRequest;
            void request;
            let known = null;
            try { known = context.getControlState ? context.getControlState(CONTROL_ID, selectedId) : null; } catch { known = null; }
            const incomingRevision = Number(message.controlRevision);
            if (Number.isFinite(incomingRevision) && known &&
                Number.isFinite(Number(known.revision)) && Number(known.revision) > incomingRevision) {
              return;
            }
            if (message.status === "ok") {
              pendingRequest = null;
              if (message.result && typeof message.result === "object" &&
                  (message.result.effects || typeof message.result.enabled === "boolean")) {
                const confirmed = SHARED.sanitiseDistortion(message.result);
                state = confirmed;
                applyStateToControls();
                refreshPreview();
                publishMiniState();
              }
              setStatus(state.enabled ? "Distortion active on Puppet." : "Distortion off on Puppet.", "neutral");
            } else if (["queued", "pending", "timeout"].includes(message.status)) {
              setStatus("Saved locally — pending delivery. Waiting for Puppet confirmation; delivery retries automatically.", "pending");
            } else {
              pendingRequest = null;
              setStatus("Could not apply Distortion: " +
                (message.error && message.error.message ? message.error.message : (message.status || "rejected")), "error");
            }
          })
        : () => {};

      const offMini = ROOT.PuppetClientMiniShared?.subscribe?.(CONTROL_ID, event => {
        if (destroyed || !event || event.source !== "mini" || selectedId === null ||
            String(event.peerId) !== String(selectedId)) return;
        state = SHARED.sanitiseDistortion(event.state);
        applyStateToControls();
        refreshPreview();
        if (selectedBonded) setStatus("Updated from pinned controls.", "neutral");
      });

      // Initial load uses the same path as later selection changes.
      loadParticipant(participant());

      return () => {
        destroyed = true;
        previewAnimating = false;
        cancelPreviewFrame();
        try { offMini?.(); } catch {}
        if (resizeTimer !== null) {
          try { if (typeof ROOT.clearTimeout === "function") ROOT.clearTimeout(resizeTimer); } catch {}
          resizeTimer = null;
        }
        try { offSelection && offSelection(); } catch {}
        try { offStatus && offStatus(); } catch {}
        try { offResponse && offResponse(); } catch {}
        if (typeof ROOT.removeEventListener === "function") {
          try { ROOT.removeEventListener("resize", onResize); } catch {}
        }
        if (typeof document.removeEventListener === "function") {
          try { document.removeEventListener("visibilitychange", onVisibility); } catch {}
        }
        if (motionQuery && typeof motionQuery.removeEventListener === "function") {
          try { motionQuery.removeEventListener("change", onMotionChange); } catch {}
        }
        try { previewFilterHost.innerHTML = ""; } catch {}
        try { root.remove && root.remove(); } catch {}
      };
    }
  });

  console.info("[Puppet Client Distortion] Control registered.");
})();
