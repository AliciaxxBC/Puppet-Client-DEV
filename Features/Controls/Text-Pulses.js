/* Puppet Client Text Pulses control: edit a word/sentence pool and configure
 * random central text pulses with coloured effects, single or burst scheduling
 * and a live local preview. Configuration persists through the standard
 * control-state path and is applied by the Text Pulses Puppet executor.
 */
(() => {
  "use strict";

  const ROOT = window;
  if (!ROOT.PuppetClientControlPanel) {
    console.error("[Puppet Client Text Pulses] Control panel unavailable.");
    return;
  }
  const SHARED = ROOT.PuppetClientTextPulsesShared;
  const UI = ROOT.PuppetClientVisualEffectsUI;
  if (!SHARED || !UI) {
    console.error("[Puppet Client Text Pulses] Shared Text Pulses helpers are unavailable.");
    return;
  }

  const CONTROL_ID = "text-pulses";
  const COMMAND_SET = "text-pulses.set";
  const EXIT_MS = 280;
  const PULSE_RING_DELAY_MS = 70;
  const PULSE_REMOVE_MS = 90;

  const clone = value => value == null ? null : JSON.parse(JSON.stringify(value));

  function formatSeconds(ms) {
    const value = Math.max(0, Number(ms) || 0);
    if (value >= 1000 && value % 1000 === 0) return (value / 1000) + " s";
    const seconds = (value / 1000).toFixed(2).replace(/\.?0+$/, "");
    return (seconds || "0") + " s";
  }

  const QUICK_PRESETS = Object.freeze([
    Object.freeze({ value: "10s", label: "10 s", title: "Every 10 seconds", interval: Object.freeze({ value: 10, unit: "seconds" }) }),
    Object.freeze({ value: "30s", label: "30 s", title: "Every 30 seconds", interval: Object.freeze({ value: 30, unit: "seconds" }) }),
    Object.freeze({ value: "1m", label: "1 min", title: "Every 1 minute", interval: Object.freeze({ value: 1, unit: "minutes" }) }),
    Object.freeze({ value: "3m", label: "3 min", title: "Every 3 minutes", interval: Object.freeze({ value: 3, unit: "minutes" }) }),
    Object.freeze({ value: "5m", label: "5 min", title: "Every 5 minutes", interval: Object.freeze({ value: 5, unit: "minutes" }) })
  ]);

  function quickPresetValue(interval) {
    if (!interval) return null;
    const code = interval.value + (interval.unit === "minutes" ? "m" : "s");
    return QUICK_PRESETS.some(preset => preset.value === code) ? code : null;
  }

  ROOT.PuppetClientControlPanel.registerControl({
    id: "text-pulses",
    title: "Text Pulses",
    description: "Show random words and coloured pulses around the middle of the Puppet's screen.",
    keywords: ["text", "pulses", "pulse", "words", "sentences", "burst", "overlay", "screen", "colour", "color", "random", "timer"],

    mini: {
      title: "Text Pulses",
      width: 232,
      read(api) {
        let record = null;
        try { record = api.getControlState?.(); } catch { record = null; }
        const payload = record && record.payload && typeof record.payload === "object" ? record.payload : null;
        if (payload && (Array.isArray(payload.pool) ||
            (payload.appearance && typeof payload.appearance === "object") ||
            (payload.interval && typeof payload.interval === "object"))) {
          const next = SHARED.sanitiseTextPulses(payload);
          if (typeof payload.enabled !== "boolean" && record.enabled === true) next.enabled = true;
          return next;
        }
        const saved = api.get("state", null);
        if (saved && typeof saved === "object") return SHARED.sanitiseTextPulses(saved);
        return SHARED.sanitiseTextPulses(SHARED.textPulsesDefaults());
      },
      normalise(state) {
        return SHARED.sanitiseTextPulses(state);
      },
      apply(api, nextState) {
        const clean = SHARED.sanitiseTextPulses(nextState);
        api.set("state", clone(clean));
        api.send(COMMAND_SET, clone(clean));
        return clone(clean);
      },
      controls: [
        { type: "toggle", key: "enabled", label: "Text pulses" },
        { type: "segmented", key: "mode", label: "Mode", options: [
            { value: "single", label: "Single" }, { value: "burst", label: "Burst" }
        ] },
        { type: "number", key: "interval.value", label: "Interval", min: 1, max: 60, step: 1,
          title: "Interval between pulses or bursts" },
        { type: "segmented", key: "interval.unit", label: "Unit", options: [
            { value: "seconds", label: "Sec" }, { value: "minutes", label: "Min" }
        ] }
      ]
    },

    mount(context, workspace) {
      let destroyed = false;
      let selectedId = null;
      const miniShared = ROOT.PuppetClientMiniShared;
      let selectedBonded = false;
      let pendingRequest = null;
      let controlsDisabled = false;
      let state = SHARED.sanitiseTextPulses(SHARED.textPulsesDefaults());
      let previewLastId = null;
      let lastCommittedKey = null;
      const poolRows = new Map();

      const previewTimers = new Set();
      const previewNodes = new Set();
      const disableHandles = [];

      const previewSetTimer = typeof ROOT.setTimeout === "function"
        ? (fn, ms) => ROOT.setTimeout(fn, ms)
        : (typeof setTimeout === "function" ? (fn, ms) => setTimeout(fn, ms) : null);
      const previewClearTimer = typeof ROOT.clearTimeout === "function"
        ? id => ROOT.clearTimeout(id)
        : (typeof clearTimeout === "function" ? id => clearTimeout(id) : null);
      const prefersReducedMotion = () => {
        try {
          return typeof ROOT.matchMedia === "function" &&
            ROOT.matchMedia("(prefers-reduced-motion: reduce)").matches === true;
        } catch {
          return false;
        }
      };

      const participant = () => {
        try {
          const p = typeof context.getSelectedParticipant === "function"
            ? context.getSelectedParticipant() : null;
          return p && p.id != null ? p : null;
        } catch {
          return null;
        }
      };

      // ---- DOM scaffolding -------------------------------------------------
      const root = UI.make("div", "pc-feature ve-feature pc-text-pulses-control");
      root.setAttribute("data-control-id", CONTROL_ID);
      if (typeof workspace.appendChild === "function") workspace.appendChild(root);
      else if (typeof workspace.append === "function") workspace.append(root);
      const styleNode = UI.createStyleNode();
      if (styleNode) root.appendChild(styleNode);

      const localStyle = UI.make("style");
      localStyle.textContent = `
        .pc-text-pulses-control{min-width:0}
        .pc-text-pulses-control .pc-tp-pool-list{display:grid;gap:8px;min-width:0}
        .pc-text-pulses-control .pc-tp-pool-row{display:grid;grid-template-columns:auto minmax(0,1fr) auto;align-items:center;gap:8px;min-width:0;padding:8px 9px;border:1px solid var(--pc-border);border-radius:var(--pc-radius-sm);background:var(--pc-well-bg);box-shadow:var(--pc-shadow-inset)}
        .pc-text-pulses-control .pc-tp-pool-row[data-disabled="true"]{opacity:.65}
        .pc-text-pulses-control .pc-tp-pool-check{width:16px;height:16px;margin:0;accent-color:var(--pc-accent);cursor:pointer}
        .pc-text-pulses-control .pc-tp-pool-text{width:100%;min-width:0;min-height:30px;box-sizing:border-box}
        #pc-puppeteer .pc-text-pulses-control .pc-tp-pool-remove{min-height:28px;padding:0 9px;font-size:11px}
        .pc-text-pulses-control .pc-tp-pool-input{width:100%;min-height:76px;box-sizing:border-box;resize:vertical;padding:8px 10px;font:500 12.5px/1.45 var(--pc-font);color:var(--pc-text);background:var(--pc-well-bg);border:1px solid var(--pc-border-strong);border-radius:var(--pc-radius-sm);outline:none;box-shadow:var(--pc-shadow-inset);transition:border-color var(--pc-ease),box-shadow var(--pc-ease)}
        .pc-text-pulses-control .pc-tp-pool-input:focus{border-color:var(--pc-accent);box-shadow:var(--pc-ring),var(--pc-shadow-inset)}
        .pc-text-pulses-control .pc-tp-pool-input::placeholder{color:var(--pc-text-3)}
        .pc-text-pulses-control .pc-tp-pool-summary{font-weight:600;color:var(--pc-text-2)}
        .pc-text-pulses-control .pc-tp-inline-actions{display:flex;flex-wrap:wrap;align-items:center;gap:8px;min-width:0}
        .pc-text-pulses-control .pc-tp-inline-actions .pc-button{min-height:32px}
        .pc-text-pulses-control .pc-tp-interval-field{gap:8px}
        .pc-text-pulses-control .pc-tp-color-field{gap:6px}
        .pc-text-pulses-control .pc-tp-color-input{width:68px;height:30px;padding:2px;border:1px solid var(--pc-border-strong);border-radius:var(--pc-radius-sm);background:var(--pc-well-bg);cursor:pointer}
        .pc-text-pulses-control .pc-tp-color-input:focus-visible{outline:none;border-color:var(--pc-accent);box-shadow:var(--pc-ring)}
        .pc-text-pulses-control .pc-tp-color-value{font-size:10.5px;font-weight:700;letter-spacing:.04em;color:var(--pc-text-3)}
        .pc-text-pulses-control .pc-tp-hidden{display:none!important}
        .pc-text-pulses-control .pc-tp-preview-stage{position:relative;isolation:isolate;width:100%;max-width:440px;aspect-ratio:16/9;min-height:190px;margin-inline:auto;overflow:hidden;border:1px solid var(--pc-border-strong);border-radius:var(--pc-radius-md);background:radial-gradient(60% 70% at 72% 38%,rgba(255,204,232,.12),transparent 62%),radial-gradient(50% 55% at 18% 58%,rgba(var(--pc-accent-rgb),.18),transparent 70%),linear-gradient(180deg,var(--pc-preview-top,#1a1424) 0%,var(--pc-preview-bottom,#090610) 100%);box-shadow:inset 0 1px 0 rgba(var(--pc-soft-rgb),.10),inset 0 2px 16px rgba(var(--pc-ink-rgb),.56),0 12px 24px -16px rgba(var(--pc-ink-rgb),.8);user-select:none}
        .pc-text-pulses-control .pc-tp-preview-text{position:absolute;left:0;top:0;margin:0;padding:0;box-sizing:border-box;font-family:"Segoe UI",system-ui,-apple-system,sans-serif;line-height:1.25;text-align:center;white-space:pre-wrap;overflow-wrap:anywhere;word-break:break-word;user-select:none;pointer-events:none;will-change:transform,opacity}
        .pc-text-pulses-control .pc-tp-preview-pulse{position:absolute;left:0;top:0;border-radius:50%;pointer-events:none;will-change:transform,opacity;transform:translate(-50%,-50%) scale(.2);opacity:0;animation-fill-mode:forwards;animation-timing-function:ease-out}
        .pc-text-pulses-control .pc-tp-preview-text.pc-tp-pv-in-fade{animation:pcTpPreviewInFade .24s ease-out both}
        .pc-text-pulses-control .pc-tp-preview-text.pc-tp-pv-in-pop{animation:pcTpPreviewInPop .3s cubic-bezier(.2,.9,.3,1.25) both}
        .pc-text-pulses-control .pc-tp-preview-text.pc-tp-pv-in-slide{animation:pcTpPreviewInSlide .28s ease-out both}
        .pc-text-pulses-control .pc-tp-preview-text.pc-tp-pv-out-fade{animation:pcTpPreviewOutFade ${EXIT_MS}ms ease-in both}
        .pc-text-pulses-control .pc-tp-preview-text.pc-tp-pv-out-shrink{animation:pcTpPreviewOutShrink ${EXIT_MS}ms ease-in both}
        @keyframes pcTpPreviewPulse{0%{transform:translate(-50%,-50%) scale(.2);opacity:var(--pc-tp-pulse-opacity,.65)}100%{transform:translate(-50%,-50%) scale(1);opacity:0}}
        @keyframes pcTpPreviewInFade{from{opacity:0}to{opacity:var(--pc-tp-opacity,1)}}
        @keyframes pcTpPreviewInPop{from{transform:scale(.72);opacity:0}to{transform:scale(1);opacity:var(--pc-tp-opacity,1)}}
        @keyframes pcTpPreviewInSlide{from{transform:translateY(14px);opacity:0}to{transform:translateY(0);opacity:var(--pc-tp-opacity,1)}}
        @keyframes pcTpPreviewOutFade{from{opacity:var(--pc-tp-opacity,1)}to{opacity:0}}
        @keyframes pcTpPreviewOutShrink{from{transform:scale(1);opacity:var(--pc-tp-opacity,1)}to{transform:scale(.8);opacity:0}}
        @media(max-width:480px){
          .pc-text-pulses-control .pc-tp-pool-row{grid-template-columns:auto minmax(0,1fr);row-gap:6px}
          .pc-text-pulses-control .pc-tp-pool-remove{grid-column:2;justify-self:start}
        }
        @media(prefers-reduced-motion:reduce){
          .pc-text-pulses-control .pc-tp-preview-text.pc-tp-pv-in-fade,.pc-text-pulses-control .pc-tp-preview-text.pc-tp-pv-in-pop,.pc-text-pulses-control .pc-tp-preview-text.pc-tp-pv-in-slide,.pc-text-pulses-control .pc-tp-preview-text.pc-tp-pv-out-fade,.pc-text-pulses-control .pc-tp-preview-text.pc-tp-pv-out-shrink,.pc-text-pulses-control .pc-tp-preview-pulse{animation-duration:1ms!important}
        }
        @media(forced-colors:active){
          .pc-text-pulses-control .pc-tp-pool-input:focus,.pc-text-pulses-control .pc-tp-color-input:focus-visible,.pc-text-pulses-control .pc-tp-pool-check:focus-visible{outline:2px solid Highlight;outline-offset:2px}
        }
      `;
      root.appendChild(localStyle);

      const appendTo = (parent, ...nodes) => {
        for (const node of nodes) {
          if (node) parent.appendChild(node);
        }
        return parent;
      };

      function setText(node, text) {
        if (node && node.textContent !== text) node.textContent = text;
      }

      function setAttrIfChanged(node, name, value) {
        if (!node) return;
        const next = String(value);
        if (typeof node.getAttribute === "function" && node.getAttribute(name) === next) return;
        node.setAttribute(name, next);
      }

      function setChecked(input, value) {
        if (input && input.checked !== value) input.checked = value;
      }

      function setHidden(node, hidden) {
        if (!node) return;
        const next = hidden === true;
        const hasClass = typeof node.classList?.contains === "function" &&
          node.classList.contains("pc-tp-hidden");
        if (hasClass !== next) {
          if (next) node.classList?.add?.("pc-tp-hidden");
          else node.classList?.remove?.("pc-tp-hidden");
        }
        if (node.hidden !== undefined && node.hidden !== next) node.hidden = next;
        if (node.style) {
          const display = next ? "none" : "";
          if (node.style.display !== display) node.style.display = display;
        }
        setAttrIfChanged(node, "aria-hidden", next ? "true" : "false");
      }

      function setNodeDisabled(handle, disabled) {
        if (!handle) return;
        const want = disabled === true;
        if (typeof handle.setDisabled === "function") {
          try { handle.setDisabled(want); } catch {}
          return;
        }
        try {
          if (handle.disabled !== want) handle.disabled = want;
        } catch {}
      }

      function track(handle) {
        if (handle) disableHandles.push(handle);
        return handle;
      }

      function setStatus(text, tone) {
        try { statusCtl.set(text, tone || "neutral"); } catch {}
      }

      // ---- Header and activation -------------------------------------------
      const headerCard = UI.card({
        title: "Text Pulses",
        description: "Show random words or sentences around the middle of the Puppet's screen with a coloured pulse."
      });
      const enableToggle = track(UI.toggle({
        label: "Enable Text Pulses",
        description: "Schedule text pulses on the Puppet's screen using the pool and timing below.",
        checked: state.enabled === true,
        ariaLabel: "Enable Text Pulses",
        onChange: checked => {
          if (destroyed) return;
          state.enabled = checked === true;
          commitCurrentState();
        }
      }));
      const targetInfo = UI.info("No Puppet selected. Choose one on Dashboard or in Tethering.");
      appendTo(headerCard.body, enableToggle.row, targetInfo);
      root.appendChild(headerCard.section);

      // ---- Text pool -------------------------------------------------------
      const poolCard = UI.card({
        title: "Text pool",
        description: "Add words or sentences. Text Pulses picks one random enabled entry for each pulse."
      });
      const poolSummary = UI.make("p", "ve-info pc-tp-pool-summary", "");
      const poolList = UI.make("div", "pc-tp-pool-list");
      poolList.setAttribute("role", "list");
      const poolInput = track(UI.make("textarea", "pc-input pc-tp-pool-input"));
      poolInput.rows = 3;
      poolInput.placeholder = "Type or paste entries, one per line";
      poolInput.setAttribute("aria-label", "Add entries, one per line");
      const addButton = track(UI.button({
        label: "Add entries",
        variant: "primary",
        title: "Add each non-empty line as a pool entry.",
        onClick: addFromLines
      }));
      const clearButton = track(UI.button({
        label: "Clear pool",
        variant: "ghost",
        title: "Remove every pool entry.",
        onClick: clearPool
      }));
      const restoreButton = track(UI.button({
        label: "Restore examples",
        variant: "secondary",
        title: "Replace the pool with the example entries.",
        onClick: restoreExamples
      }));
      const poolActions = UI.make("div", "pc-tp-inline-actions");
      appendTo(poolActions, addButton, clearButton, restoreButton);
      appendTo(poolCard.body,
        poolSummary,
        poolList,
        poolInput,
        poolActions,
        UI.info("Paste one entry per line. Each entry can have up to 120 characters and the pool holds up to 30 entries."));
      root.appendChild(poolCard.section);

      // ---- Scheduling ------------------------------------------------------
      const schedulingCard = UI.card({
        title: "Scheduling",
        description: "Choose how often Text Pulses fires on the Puppet."
      });
      const modeControl = track(UI.segmented({
        label: "Mode",
        options: [
          { value: "single", label: "Single pulse", title: "Show one text pulse at each interval." },
          { value: "burst", label: "Burst", title: "Show several text pulses in a quick sequence." }
        ],
        value: state.mode,
        ariaLabel: "Text Pulses mode",
        onChange: value => {
          if (destroyed) return;
          const nextMode = value === "burst" ? "burst" : "single";
          if (state.mode === nextMode) return;
          state.mode = nextMode;
          commitCurrentState("schedule");
        }
      }));

      const intervalField = UI.make("div", "ve-field pc-tp-interval-field");
      const intervalLabel = UI.make("span", "ve-field-label", "Interval between pulses");
      const intervalValue = track(UI.make("input", "pc-input ve-number pc-tp-interval-value"));
      intervalValue.type = "number";
      intervalValue.step = "1";
      intervalValue.setAttribute("aria-label", "Interval value");
      intervalValue.addEventListener("change", () => {
        if (destroyed) return;
        const range = SHARED.INTERVAL_RANGES[state.interval.unit];
        const parsed = Number(intervalValue.value);
        if (!Number.isFinite(parsed) || Math.round(parsed) < range[0] || Math.round(parsed) > range[1]) {
          setStatus("Enter a whole number from " + range[0] + " to " + range[1] + " " + state.interval.unit + ".", "error");
          intervalValue.value = String(state.interval.value);
          return;
        }
        state.interval = { value: Math.round(parsed), unit: state.interval.unit };
        commitCurrentState("interval");
      });
      const unitControl = track(UI.segmented({
        label: "Unit",
        options: [
          { value: "seconds", label: "Seconds" },
          { value: "minutes", label: "Minutes" }
        ],
        value: state.interval.unit,
        ariaLabel: "Interval unit",
        onChange: value => {
          if (destroyed) return;
          if (value !== "seconds" && value !== "minutes") return;
          if (value === state.interval.unit) return;
          const previous = state.interval;
          const nextValue = value === "minutes"
            ? Math.max(1, Math.round(previous.value / 60))
            : Math.max(1, Math.min(600, previous.value * 60));
          state.interval = { value: nextValue, unit: value };
          commitCurrentState("interval");
        }
      }));
      const quickControl = track(UI.segmented({
        label: "Quick presets",
        options: QUICK_PRESETS.map(preset => ({
          value: preset.value,
          label: preset.label,
          title: preset.title
        })),
        value: quickPresetValue(state.interval),
        ariaLabel: "Interval presets",
        onChange: value => {
          if (destroyed) return;
          const preset = QUICK_PRESETS.find(item => item.value === value);
          if (!preset) return;
          if (state.interval.value === preset.interval.value && state.interval.unit === preset.interval.unit) return;
          state.interval = { value: preset.interval.value, unit: preset.interval.unit };
          commitCurrentState("interval");
        }
      }));
      const intervalCaption = UI.make("p", "ve-info pc-tp-interval-caption", "");
      appendTo(intervalField,
        intervalLabel,
        intervalValue,
        unitControl.wrap,
        quickControl.wrap,
        intervalCaption);
      const allowRepeatsToggle = track(UI.toggle({
        label: "Allow repeated entries",
        description: "When off, the same entry is not picked twice in a row while another enabled entry exists.",
        checked: state.allowRepeats === true,
        ariaLabel: "Allow repeated entries",
        onChange: checked => {
          if (destroyed) return;
          state.allowRepeats = checked === true;
          commitCurrentState();
        }
      }));
      appendTo(schedulingCard.body, modeControl.wrap, intervalField, allowRepeatsToggle.row);
      root.appendChild(schedulingCard.section);

      // ---- Burst settings --------------------------------------------------
      const burstCard = UI.card({
        title: "Burst settings",
        description: "Set how many pulses fire together and how they are spaced inside one burst."
      });
      const burstPresetControl = track(UI.segmented({
        label: "Burst preset",
        options: [
          { value: "double", label: "Double", title: "Two pulses per burst." },
          { value: "triple", label: "Triple", title: "Three pulses per burst." },
          { value: "rapid", label: "Rapid Burst", title: "Five quick pulses per burst." },
          { value: "custom", label: "Custom Burst", title: "Use your own burst settings." }
        ],
        value: state.burst.preset,
        ariaLabel: "Burst preset",
        onChange: value => {
          if (destroyed) return;
          const names = ["double", "triple", "rapid"];
          if (value === "custom") {
            if (state.burst.preset === "custom") return;
            state.burst = SHARED.applyBurstPreset("custom", state.burst);
          } else if (names.includes(value)) {
            const meta = SHARED.BURST_PRESETS[value];
            if (state.burst.preset === value && state.burst.count === meta.count &&
                state.burst.gapMs === meta.gapMs && state.burst.overlap === meta.overlap) return;
            state.burst = SHARED.applyBurstPreset(value, state.burst);
          } else {
            return;
          }
          commitCurrentState("burst");
        }
      }));
      const burstCountSlider = track(UI.slider({
        label: "Pulses per burst",
        value: state.burst.count,
        min: SHARED.RANGES.burstCount[0],
        max: SHARED.RANGES.burstCount[1],
        step: 1,
        decimals: 0,
        unit: "",
        ariaLabel: "Pulses per burst",
        onInput: value => {
          if (destroyed) return;
          state.burst.count = value;
          if (state.burst.preset !== "custom") {
            state.burst.preset = "custom";
            burstPresetControl.set("custom");
          }
        },
        onChange: value => {
          if (destroyed) return;
          state.burst.count = value;
          state.burst.preset = "custom";
          commitCurrentState("burst");
        }
      }));
      const burstGapSlider = track(UI.slider({
        label: "Delay between pulses in a burst",
        value: state.burst.gapMs,
        min: SHARED.RANGES.gapMs[0],
        max: SHARED.RANGES.gapMs[1],
        step: 50,
        decimals: 0,
        unit: "ms",
        ariaLabel: "Delay between pulses in a burst",
        onInput: value => {
          if (destroyed) return;
          state.burst.gapMs = value;
          state.burst.preset = "custom";
          burstPresetControl.set("custom");
          refreshBurstInfo();
        },
        onChange: value => {
          if (destroyed) return;
          state.burst.gapMs = value;
          state.burst.preset = "custom";
          commitCurrentState("burst");
        }
      }));
      const burstDistinctToggle = track(UI.toggle({
        label: "Use a different entry for each pulse",
        description: "Avoid repeating an entry inside the same burst when other entries are enabled.",
        checked: state.burst.distinctEntries === true,
        ariaLabel: "Use a different entry for each pulse",
        onChange: checked => {
          if (destroyed) return;
          state.burst.distinctEntries = checked === true;
          commitCurrentState();
        }
      }));
      const burstNewPositionToggle = track(UI.toggle({
        label: "Use a new position for each pulse",
        description: "Place every pulse in the burst at a new random central spot.",
        checked: state.burst.newPosition === true,
        ariaLabel: "Use a new position for each pulse",
        onChange: checked => {
          if (destroyed) return;
          state.burst.newPosition = checked === true;
          commitCurrentState();
        }
      }));
      const burstOverlapToggle = track(UI.toggle({
        label: "Overlap pulse animations",
        description: "When off, each pulse waits for the previous animation to finish before it starts.",
        checked: state.burst.overlap === true,
        ariaLabel: "Overlap pulse animations",
        onChange: checked => {
          if (destroyed) return;
          state.burst.overlap = checked === true;
          commitCurrentState("burst");
        }
      }));
      const burstInfo = UI.make("p", "ve-info pc-tp-burst-info", "");
      appendTo(burstCard.body,
        burstPresetControl.wrap,
        burstCountSlider.wrap,
        burstGapSlider.wrap,
        burstDistinctToggle.row,
        burstNewPositionToggle.row,
        burstOverlapToggle.row,
        burstInfo);
      root.appendChild(burstCard.section);

      // ---- Color field helper ----------------------------------------------
      function createColorField(options) {
        const wrap = UI.make("div", "ve-field pc-tp-color-field");
        const head = UI.make("div", "ve-field-head");
        const labelEl = UI.make("span", "ve-field-label", options.label);
        const valueEl = UI.make("span", "pc-tp-color-value", String(options.value).toUpperCase());
        appendTo(head, labelEl, valueEl);
        const input = UI.make("input", "pc-input pc-tp-color-input");
        input.type = "color";
        let current = SHARED.validHexColor(options.value) ? String(options.value).toLowerCase() : "";
        input.value = current;
        input.setAttribute("aria-label", options.ariaLabel || options.label);
        input.addEventListener("input", () => {
          if (destroyed) return;
          const next = String(input.value).toLowerCase();
          if (!SHARED.validHexColor(next)) return;
          current = next;
          const upper = next.toUpperCase();
          if (valueEl.textContent !== upper) valueEl.textContent = upper;
          if (typeof options.onInput === "function") options.onInput(next);
        });
        input.addEventListener("change", () => {
          if (destroyed) return;
          const fallback = current || String(options.value).toLowerCase();
          const value = SHARED.validHexColor(input.value) ? String(input.value).toLowerCase() : fallback;
          if (String(input.value).toLowerCase() !== value) input.value = value;
          const upper = value.toUpperCase();
          if (valueEl.textContent !== upper) valueEl.textContent = upper;
          current = value;
          if (typeof options.onChange === "function") options.onChange(value);
        });
        appendTo(wrap, head, input);
        function set(value) {
          const next = SHARED.validHexColor(value) ? String(value).toLowerCase() : (current || String(options.value).toLowerCase());
          if (current === next && String(input.value).toLowerCase() === next) return;
          current = next;
          if (String(input.value).toLowerCase() !== next) input.value = next;
          const upper = next.toUpperCase();
          if (valueEl.textContent !== upper) valueEl.textContent = upper;
        }
        function setDisabled(disabled) {
          const want = disabled === true;
          if (input.disabled !== want) input.disabled = want;
          const data = want ? "true" : "";
          if (wrap.dataset && wrap.dataset.disabled !== data) wrap.dataset.disabled = data;
        }
        return { wrap, input, valueEl, set, setDisabled };
      }

      // ---- Appearance ------------------------------------------------------
      const appearanceCard = UI.card({
        title: "Text appearance",
        description: "Style how the words and sentences look on the Puppet's screen."
      });
      const fontSizeSlider = track(UI.slider({
        label: "Text size",
        value: state.appearance.fontSize,
        min: SHARED.RANGES.fontSize[0],
        max: SHARED.RANGES.fontSize[1],
        step: 1,
        decimals: 0,
        unit: "px",
        ariaLabel: "Text size",
        onInput: value => {
          if (destroyed) return;
          state.appearance.fontSize = value;
        },
        onChange: value => {
          if (destroyed) return;
          state.appearance.fontSize = value;
          commitCurrentState();
        }
      }));
      const textColorField = track(createColorField({
        label: "Text colour",
        ariaLabel: "Text colour",
        value: state.appearance.color,
        onInput: value => {
          if (destroyed) return;
          state.appearance.color = value;
        },
        onChange: value => {
          if (destroyed) return;
          state.appearance.color = value;
          commitCurrentState();
        }
      }));
      const opacitySlider = track(UI.slider({
        label: "Text opacity",
        value: state.appearance.opacity,
        min: SHARED.RANGES.opacity[0],
        max: SHARED.RANGES.opacity[1],
        step: 1,
        decimals: 0,
        unit: "%",
        ariaLabel: "Text opacity",
        onInput: value => {
          if (destroyed) return;
          state.appearance.opacity = value;
        },
        onChange: value => {
          if (destroyed) return;
          state.appearance.opacity = value;
          commitCurrentState();
        }
      }));
      const weightSelect = track(UI.select({
        label: "Text weight",
        options: [
          { value: "normal", label: "Normal" },
          { value: "semibold", label: "Semibold" },
          { value: "bold", label: "Bold" }
        ],
        value: state.appearance.weight,
        ariaLabel: "Text weight",
        onChange: value => {
          if (destroyed) return;
          if (!SHARED.WEIGHTS.includes(value)) return;
          state.appearance.weight = value;
          commitCurrentState();
        }
      }));
      const shadowToggle = track(UI.toggle({
        label: "Text shadow",
        description: "Add a dark shadow behind the text for readability.",
        checked: state.appearance.shadow === true,
        ariaLabel: "Text shadow",
        onChange: checked => {
          if (destroyed) return;
          state.appearance.shadow = checked === true;
          commitCurrentState();
        }
      }));
      const outlineToggle = track(UI.toggle({
        label: "Text outline",
        description: "Draw a dark outline around every letter.",
        checked: state.appearance.outline === true,
        ariaLabel: "Text outline",
        onChange: checked => {
          if (destroyed) return;
          state.appearance.outline = checked === true;
          commitCurrentState();
        }
      }));
      const durationSlider = track(UI.slider({
        label: "Display duration",
        value: state.appearance.durationMs,
        min: SHARED.RANGES.durationMs[0],
        max: SHARED.RANGES.durationMs[1],
        step: 100,
        decimals: 0,
        unit: "ms",
        ariaLabel: "Display duration",
        onInput: value => {
          if (destroyed) return;
          state.appearance.durationMs = value;
        },
        onChange: value => {
          if (destroyed) return;
          state.appearance.durationMs = value;
          commitCurrentState();
        }
      }));
      const entranceSelect = track(UI.select({
        label: "Entrance animation",
        options: [
          { value: "fade", label: "Fade in" },
          { value: "pop", label: "Pop in" },
          { value: "slide", label: "Slide in" },
          { value: "none", label: "None" }
        ],
        value: state.appearance.entrance,
        ariaLabel: "Entrance animation",
        onChange: value => {
          if (destroyed) return;
          if (!SHARED.ENTRANCES.includes(value)) return;
          state.appearance.entrance = value;
          commitCurrentState();
        }
      }));
      const exitSelect = track(UI.select({
        label: "Exit animation",
        options: [
          { value: "fade", label: "Fade out" },
          { value: "shrink", label: "Shrink out" },
          { value: "none", label: "None" }
        ],
        value: state.appearance.exit,
        ariaLabel: "Exit animation",
        onChange: value => {
          if (destroyed) return;
          if (!SHARED.EXITS.includes(value)) return;
          state.appearance.exit = value;
          commitCurrentState();
        }
      }));
      appendTo(appearanceCard.body,
        fontSizeSlider.wrap,
        textColorField.wrap,
        opacitySlider.wrap,
        weightSelect.wrap,
        shadowToggle.row,
        outlineToggle.row,
        durationSlider.wrap,
        entranceSelect.wrap,
        exitSelect.wrap);
      root.appendChild(appearanceCard.section);

      // ---- Screen position -------------------------------------------------
      const positionCard = UI.card({
        title: "Screen position",
        description: "Text appears inside a safe central area and never leaves the screen."
      });
      const hSpreadSlider = track(UI.slider({
        label: "Horizontal spread",
        value: state.position.horizontalSpread,
        min: SHARED.RANGES.horizontalSpread[0],
        max: SHARED.RANGES.horizontalSpread[1],
        step: 1,
        decimals: 0,
        unit: "%",
        ariaLabel: "Horizontal spread",
        onInput: value => {
          if (destroyed) return;
          state.position.horizontalSpread = value;
        },
        onChange: value => {
          if (destroyed) return;
          state.position.horizontalSpread = value;
          commitCurrentState();
        }
      }));
      const vSpreadSlider = track(UI.slider({
        label: "Vertical spread",
        value: state.position.verticalSpread,
        min: SHARED.RANGES.verticalSpread[0],
        max: SHARED.RANGES.verticalSpread[1],
        step: 1,
        decimals: 0,
        unit: "%",
        ariaLabel: "Vertical spread",
        onInput: value => {
          if (destroyed) return;
          state.position.verticalSpread = value;
        },
        onChange: value => {
          if (destroyed) return;
          state.position.verticalSpread = value;
          commitCurrentState();
        }
      }));
      const biasSlider = track(UI.slider({
        label: "Central placement bias",
        value: state.position.centerBias,
        min: SHARED.RANGES.centerBias[0],
        max: SHARED.RANGES.centerBias[1],
        step: 1,
        decimals: 0,
        unit: "%",
        ariaLabel: "Central placement bias",
        onInput: value => {
          if (destroyed) return;
          state.position.centerBias = value;
        },
        onChange: value => {
          if (destroyed) return;
          state.position.centerBias = value;
          commitCurrentState();
        }
      }));
      const edgeSlider = track(UI.slider({
        label: "Minimum edge distance",
        value: state.position.minEdge,
        min: SHARED.RANGES.minEdge[0],
        max: SHARED.RANGES.minEdge[1],
        step: 1,
        decimals: 0,
        unit: "px",
        ariaLabel: "Minimum edge distance",
        onInput: value => {
          if (destroyed) return;
          state.position.minEdge = value;
        },
        onChange: value => {
          if (destroyed) return;
          state.position.minEdge = value;
          commitCurrentState();
        }
      }));
      appendTo(positionCard.body,
        hSpreadSlider.wrap,
        vSpreadSlider.wrap,
        biasSlider.wrap,
        edgeSlider.wrap,
        UI.info("Spreads widen the random area around the centre. Central placement bias pulls positions toward the middle. Minimum edge distance keeps text away from screen edges."));
      root.appendChild(positionCard.section);

      // ---- Visual pulse ----------------------------------------------------
      const pulseCard = UI.card({
        title: "Visual pulse",
        description: "Choose the coloured pulse that appears with each text event."
      });
      const pulseColorField = track(createColorField({
        label: "Pulse colour",
        ariaLabel: "Pulse colour",
        value: state.pulse.color,
        onInput: value => {
          if (destroyed) return;
          state.pulse.color = value;
        },
        onChange: value => {
          if (destroyed) return;
          state.pulse.color = value;
          commitCurrentState();
        }
      }));
      const pulseIntensitySlider = track(UI.slider({
        label: "Pulse intensity",
        value: state.pulse.intensity,
        min: SHARED.RANGES.pulseIntensity[0],
        max: SHARED.RANGES.pulseIntensity[1],
        step: 1,
        decimals: 0,
        unit: "%",
        ariaLabel: "Pulse intensity",
        onInput: value => {
          if (destroyed) return;
          state.pulse.intensity = value;
        },
        onChange: value => {
          if (destroyed) return;
          state.pulse.intensity = value;
          commitCurrentState();
        }
      }));
      const pulseSizeSlider = track(UI.slider({
        label: "Pulse size or spread",
        value: state.pulse.size,
        min: SHARED.RANGES.pulseSize[0],
        max: SHARED.RANGES.pulseSize[1],
        step: 1,
        decimals: 0,
        unit: "%",
        ariaLabel: "Pulse size or spread",
        onInput: value => {
          if (destroyed) return;
          state.pulse.size = value;
        },
        onChange: value => {
          if (destroyed) return;
          state.pulse.size = value;
          commitCurrentState();
        }
      }));
      const pulseDurationSlider = track(UI.slider({
        label: "Pulse duration",
        value: state.pulse.durationMs,
        min: SHARED.RANGES.pulseDurationMs[0],
        max: SHARED.RANGES.pulseDurationMs[1],
        step: 50,
        decimals: 0,
        unit: "ms",
        ariaLabel: "Pulse duration",
        onInput: value => {
          if (destroyed) return;
          state.pulse.durationMs = value;
        },
        onChange: value => {
          if (destroyed) return;
          state.pulse.durationMs = value;
          commitCurrentState();
        }
      }));
      const pulseFadeSlider = track(UI.slider({
        label: "Fade-out speed",
        value: state.pulse.fadeSpeed,
        min: SHARED.RANGES.fadeSpeed[0],
        max: SHARED.RANGES.fadeSpeed[1],
        step: 1,
        decimals: 0,
        unit: "%",
        ariaLabel: "Fade-out speed",
        onInput: value => {
          if (destroyed) return;
          state.pulse.fadeSpeed = value;
        },
        onChange: value => {
          if (destroyed) return;
          state.pulse.fadeSpeed = value;
          commitCurrentState();
        }
      }));
      const pulseCountSlider = track(UI.slider({
        label: "Pulses per event",
        value: state.pulse.count,
        min: SHARED.RANGES.pulseCount[0],
        max: SHARED.RANGES.pulseCount[1],
        step: 1,
        decimals: 0,
        unit: "",
        ariaLabel: "Pulses per event",
        onInput: value => {
          if (destroyed) return;
          state.pulse.count = value;
        },
        onChange: value => {
          if (destroyed) return;
          state.pulse.count = value;
          commitCurrentState();
        }
      }));
      appendTo(pulseCard.body,
        pulseColorField.wrap,
        pulseIntensitySlider.wrap,
        pulseSizeSlider.wrap,
        pulseDurationSlider.wrap,
        pulseFadeSlider.wrap,
        pulseCountSlider.wrap);
      root.appendChild(pulseCard.section);

      // ---- Preview ---------------------------------------------------------
      const previewCard = UI.card({
        title: "Preview",
        description: "Sample events use the current pool, placement, style and pulse settings. Preview only — nothing is sent to the Puppet."
      });
      const previewStage = UI.make("div", "pc-tp-preview-stage");
      previewStage.setAttribute("role", "img");
      previewStage.setAttribute("aria-label", "Text Pulses preview");
      const previewCaption = UI.make("p", "ve-caption pc-tp-preview-caption", "Trigger a sample pulse to preview it here.");
      previewCaption.setAttribute("aria-live", "polite");
      const sampleButton = UI.button({
        label: "Sample pulse",
        variant: "primary",
        title: "Preview one sample pulse without waiting for the interval.",
        onClick: () => triggerPreview({ count: 1, gapMs: 0, overlap: true })
      });
      const burstPreviewButton = UI.button({
        label: "Burst preview",
        variant: "secondary",
        title: "Preview the configured burst sequence.",
        onClick: () => {
          if (destroyed) return;
          triggerPreview({
            count: Math.max(1, Math.min(8, state.burst.count)),
            gapMs: Math.max(100, state.burst.gapMs),
            overlap: state.burst.overlap,
            distinctEntries: state.burst.distinctEntries,
            newPosition: state.burst.newPosition
          });
        }
      });
      const tripleButton = UI.button({
        label: "Triple burst",
        variant: "secondary",
        title: "Preview three quick pulses.",
        onClick: () => triggerPreview({ count: 3, gapMs: 450, overlap: true, distinctEntries: true, newPosition: true })
      });
      const previewActions = UI.make("div", "pc-tp-inline-actions");
      appendTo(previewActions, sampleButton, burstPreviewButton, tripleButton);
      appendTo(previewCard.body, previewStage, previewActions, previewCaption);
      root.appendChild(previewCard.section);

      // ---- Status and reset ------------------------------------------------
      const statusCtl = UI.status();
      const resetButton = track(UI.button({
        label: "Reset to defaults",
        variant: "secondary",
        title: "Restore the example pool and default schedule, style and pulse settings.",
        onClick: resetDefaults
      }));
      const footer = UI.make("div", "pc-tp-inline-actions");
      appendTo(footer, resetButton);
      appendTo(root, footer, statusCtl.node);

      // ---- Pool editing ----------------------------------------------------
      function findPoolEntry(id) {
        for (const entry of state.pool) {
          if (entry && entry.id === id) return entry;
        }
        return null;
      }

      function applyPoolRowDisabled(record) {
        if (!record) return;
        const data = controlsDisabled ? "true" : "";
        if (record.row.dataset && record.row.dataset.disabled !== data) record.row.dataset.disabled = data;
        for (const node of [record.check, record.textInput, record.removeButton]) {
          if (node && node.disabled !== controlsDisabled) node.disabled = controlsDisabled;
        }
      }

      // Each pool entry keeps one row while it exists. Listeners look the entry
      // up by id, so adding, removing or reordering other rows never rebuilds
      // or re-binds untouched rows.
      function createPoolRow(entryId) {
        const row = UI.make("div", "pc-tp-pool-row");
        row.setAttribute("role", "listitem");

        const check = UI.make("input", "pc-toggle pc-tp-pool-check");
        check.type = "checkbox";
        check.addEventListener("change", () => {
          if (destroyed) return;
          const target = findPoolEntry(entryId);
          if (!target) return;
          const enabled = check.checked === true;
          if (target.enabled === enabled) return;
          target.enabled = enabled;
          refreshPoolSummary();
          commitCurrentState();
        });

        const textInput = UI.make("input", "pc-input pc-tp-pool-text");
        textInput.type = "text";
        textInput.maxLength = SHARED.LIMITS.MAX_ENTRY_CHARS;
        textInput.addEventListener("change", () => {
          if (destroyed) return;
          const target = findPoolEntry(entryId);
          if (!target) return;
          const raw = String(textInput.value == null ? "" : textInput.value);
          const trimmed = raw.trim();
          const error = SHARED.entryTextError(trimmed);
          if (error) {
            setStatus(error, "error");
            textInput.value = target.text;
            return;
          }
          if (trimmed === target.text) {
            if (textInput.value !== target.text) textInput.value = target.text;
            return;
          }
          target.text = trimmed;
          if (textInput.value !== trimmed) textInput.value = trimmed;
          commitCurrentState();
        });

        const removeButton = UI.make("button", "pc-button pc-button--compact pc-button--ghost pc-tp-pool-remove", "Remove");
        removeButton.type = "button";
        removeButton.title = "Remove this entry";
        removeButton.addEventListener("click", () => {
          if (destroyed) return;
          const index = state.pool.findIndex(item => item && item.id === entryId);
          if (index < 0) return;
          state.pool.splice(index, 1);
          syncPoolList();
          refreshPoolSummary();
          commitCurrentState();
        });

        appendTo(row, check, textInput, removeButton);
        return { row, check, textInput, removeButton, entryId };
      }

      function syncPoolList() {
        if (!poolList) return;
        const seen = new Set();
        state.pool.forEach((entry, index) => {
          let record = poolRows.get(entry.id);
          if (!record) {
            record = createPoolRow(entry.id);
            poolRows.set(entry.id, record);
          }
          const { row, check, textInput, removeButton } = record;
          if (row.dataset && row.dataset.index !== String(index)) row.dataset.index = String(index);
          setAttrIfChanged(check, "aria-label", "Enable entry " + (index + 1));
          setChecked(check, entry.enabled === true);
          setAttrIfChanged(textInput, "aria-label", "Entry " + (index + 1) + " text");
          if (textInput.value !== entry.text) textInput.value = entry.text;
          setAttrIfChanged(removeButton, "aria-label", "Remove entry " + (index + 1));
          applyPoolRowDisabled(record);
          seen.add(entry.id);
        });
        for (const [id, record] of [...poolRows]) {
          if (seen.has(id)) continue;
          poolRows.delete(id);
          const row = record.row;
          if (!row) continue;
          try {
            if (typeof row.remove === "function") row.remove();
            else if (row.parentNode && typeof row.parentNode.removeChild === "function") row.parentNode.removeChild(row);
          } catch {}
        }
        let ordered = poolList.children.length === state.pool.length;
        if (ordered) {
          for (let index = 0; index < state.pool.length; index += 1) {
            const record = poolRows.get(state.pool[index].id);
            if (!record || poolList.children[index] !== record.row) {
              ordered = false;
              break;
            }
          }
        }
        if (!ordered) {
          for (const entry of state.pool) {
            const record = poolRows.get(entry.id);
            if (record) poolList.appendChild(record.row);
          }
        }
      }

      function addFromLines() {
        if (destroyed) return;
        const lines = SHARED.parsePoolLines(poolInput.value);
        if (!lines.length) {
          setStatus("Type at least one entry, one per line.", "error");
          return;
        }
        const tooLong = lines.find(line => Array.from(line).length > SHARED.LIMITS.MAX_ENTRY_CHARS);
        if (tooLong) {
          setStatus("Each entry can have at most " + SHARED.LIMITS.MAX_ENTRY_CHARS + " characters.", "error");
          return;
        }
        const remaining = SHARED.LIMITS.MAX_POOL_ENTRIES - state.pool.length;
        if (remaining <= 0) {
          setStatus("The pool already holds " + SHARED.LIMITS.MAX_POOL_ENTRIES + " entries. Remove one before adding more.", "error");
          return;
        }
        const accepted = lines.slice(0, remaining);
        const existingIds = state.pool.map(entry => entry.id);
        let added = 0;
        for (const line of accepted) {
          const entry = SHARED.createPoolEntry(line, existingIds);
          if (!entry) continue;
          existingIds.push(entry.id);
          state.pool.push(entry);
          added += 1;
        }
        poolInput.value = "";
        syncPoolList();
        refreshPoolSummary();
        const sent = commitCurrentState();
        if (sent) {
          const message = "Added " + added + (added === 1 ? " entry" : " entries") + " to the pool." +
            (lines.length > accepted.length ? " The pool limit is " + SHARED.LIMITS.MAX_POOL_ENTRIES + ", so extra lines were skipped." : "");
          setStatus(message, "neutral");
        }
      }

      function clearPool() {
        if (destroyed) return;
        if (!state.pool.length) {
          setStatus("The pool is already empty.", "neutral");
          return;
        }
        state.pool = [];
        syncPoolList();
        refreshPoolSummary();
        const sent = commitCurrentState();
        if (sent) setStatus("Pool cleared. No text appears until you add an enabled entry.", "neutral");
      }

      function restoreExamples() {
        if (destroyed) return;
        state.pool = SHARED.examplePool();
        syncPoolList();
        refreshPoolSummary();
        const sent = commitCurrentState();
        if (sent) setStatus("Example entries restored.", "neutral");
      }

      // ---- Derived labels --------------------------------------------------
      function refreshBurstInfo() {
        setText(burstInfo, "Time between bursts: " + SHARED.formatInterval(state.interval) +
          ". Time between pulses inside a burst: " + formatSeconds(state.burst.gapMs) +
          " (" + (state.burst.overlap ? "overlapping" : "queued") + " animations).");
      }

      function refreshSchedule() {
        const burstMode = state.mode === "burst";
        setText(intervalLabel, burstMode ? "Time between bursts" : "Interval between pulses");
        setText(intervalCaption, SHARED.formatInterval(state.interval) +
          " — time between " + (burstMode ? "bursts" : "pulses") + ".");
        refreshBurstInfo();
        setHidden(burstCard.section, !burstMode);
      }

      function refreshPoolSummary() {
        let enabledCount = 0;
        for (const entry of state.pool) {
          if (entry && entry.enabled === true) enabledCount += 1;
        }
        const total = state.pool.length;
        setText(poolSummary, enabledCount + " of " + total +
          (total === 1 ? " entry" : " entries") + " enabled · " + total + " total");
      }

      function syncIntervalControls() {
        const range = SHARED.INTERVAL_RANGES[state.interval.unit];
        const min = String(range[0]);
        const max = String(range[1]);
        if (intervalValue.min !== min) intervalValue.min = min;
        if (intervalValue.max !== max) intervalValue.max = max;
        const value = String(state.interval.value);
        if (intervalValue.value !== value) intervalValue.value = value;
        unitControl.set(state.interval.unit);
        quickControl.set(quickPresetValue(state.interval));
      }

      function syncBurstControls() {
        burstPresetControl.set(state.burst.preset);
        burstCountSlider.set(state.burst.count);
        burstGapSlider.set(state.burst.gapMs);
        setChecked(burstDistinctToggle.input, state.burst.distinctEntries === true);
        setChecked(burstNewPositionToggle.input, state.burst.newPosition === true);
        setChecked(burstOverlapToggle.input, state.burst.overlap === true);
        refreshBurstInfo();
      }

      // ---- State binding ---------------------------------------------------
      function syncControls() {
        setChecked(enableToggle.input, state.enabled === true);
        modeControl.set(state.mode);
        syncIntervalControls();
        setChecked(allowRepeatsToggle.input, state.allowRepeats === true);
        syncBurstControls();
        fontSizeSlider.set(state.appearance.fontSize);
        textColorField.set(state.appearance.color);
        opacitySlider.set(state.appearance.opacity);
        weightSelect.set(state.appearance.weight);
        setChecked(shadowToggle.input, state.appearance.shadow === true);
        setChecked(outlineToggle.input, state.appearance.outline === true);
        durationSlider.set(state.appearance.durationMs);
        entranceSelect.set(state.appearance.entrance);
        exitSelect.set(state.appearance.exit);
        hSpreadSlider.set(state.position.horizontalSpread);
        vSpreadSlider.set(state.position.verticalSpread);
        biasSlider.set(state.position.centerBias);
        edgeSlider.set(state.position.minEdge);
        pulseColorField.set(state.pulse.color);
        pulseIntensitySlider.set(state.pulse.intensity);
        pulseSizeSlider.set(state.pulse.size);
        pulseDurationSlider.set(state.pulse.durationMs);
        pulseFadeSlider.set(state.pulse.fadeSpeed);
        pulseCountSlider.set(state.pulse.count);
        refreshSchedule();
        refreshPoolSummary();
      }

      function refreshDisabled() {
        const nextDisabled = destroyed || !selectedId || !selectedBonded;
        if (nextDisabled === controlsDisabled) return;
        controlsDisabled = nextDisabled;
        for (const handle of disableHandles) setNodeDisabled(handle, controlsDisabled);
        for (const record of poolRows.values()) applyPoolRowDisabled(record);
      }

      function refreshChrome() {
        const p = participant();
        setText(targetInfo, p
          ? "Selected Puppet: " + (p.label || p.id) + " · ID " + p.id + (selectedBonded ? " · Connected" : " · Tether not verified")
          : "No Puppet selected. Choose one on Dashboard or in Tethering.");
        refreshDisabled();
      }

      // ---- Persistence and sending -----------------------------------------
      function saveLocal() {
        const p = participant();
        if (!p || typeof context.setSetting !== "function") return;
        try {
          context.setSetting("state", clone(state), p.id);
        } catch (error) {
          console.warn("[Puppet Client Text Pulses] Could not save local settings.", error);
        }
        try {
          miniShared?.publish?.(CONTROL_ID, String(p.id), "workspace", clone(state));
        } catch {}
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
          setStatus(state.enabled ? "Sending Text Pulses settings…" : "Turning Text Pulses off…", "pending");
          return true;
        } catch (error) {
          pendingRequest = null;
          setStatus("Could not send Text Pulses settings: " + (error && error.message ? error.message : error), "error");
          return false;
        }
      }

      // Update only the UI affected by the change that was just made, then send
      // once when the effective state differs from the last committed state.
      function commitCurrentState(mode) {
        if (destroyed) return false;
        state = SHARED.sanitiseTextPulses(state);
        if (mode === "interval") {
          syncIntervalControls();
          refreshSchedule();
        } else if (mode === "burst") {
          syncBurstControls();
        } else if (mode === "schedule") {
          refreshSchedule();
        }
        const key = JSON.stringify(state);
        if (key === lastCommittedKey) return false;
        lastCommittedKey = key;
        return send();
      }

      function resetDefaults() {
        if (destroyed) return;
        state = SHARED.sanitiseTextPulses(SHARED.textPulsesDefaults());
        clearPreview();
        syncPoolList();
        syncControls();
        const key = JSON.stringify(state);
        if (key === lastCommittedKey) {
          setStatus("Default Text Pulses settings are already in use.", "neutral");
          return;
        }
        lastCommittedKey = key;
        const sent = send();
        setStatus(sent
          ? "Text Pulses settings reset to defaults and sent to the Puppet."
          : "Defaults restored locally. Select a verified Puppet tether to apply them.", "pending");
      }

      function readSavedState(p) {
        let record = null;
        if (p && typeof context.getControlState === "function") {
          try { record = context.getControlState(CONTROL_ID, p.id); } catch { record = null; }
        }
        const payload = record && record.payload && typeof record.payload === "object"
          ? record.payload : null;
        if (payload && (Array.isArray(payload.pool) ||
            (payload.appearance && typeof payload.appearance === "object") ||
            (payload.interval && typeof payload.interval === "object"))) {
          const next = SHARED.sanitiseTextPulses(payload);
          if (typeof payload.enabled !== "boolean" && record.enabled === true) next.enabled = true;
          return { state: next, record };
        }
        if (p && typeof context.getSetting === "function") {
          let saved = null;
          try { saved = context.getSetting("state", null, p.id); } catch { saved = null; }
          if (saved && typeof saved === "object") {
            return { state: SHARED.sanitiseTextPulses(saved), record };
          }
        }
        return { state: SHARED.sanitiseTextPulses(SHARED.textPulsesDefaults()), record };
      }

      function loadParticipant(p) {
        selectedId = p && p.id != null ? String(p.id) : null;
        selectedBonded = !!(p && p.bonded === true);
        pendingRequest = null;
        const loaded = readSavedState(p);
        state = loaded.state;
        const record = loaded.record;
        clearPreview();
        syncPoolList();
        syncControls();
        refreshChrome();
        lastCommittedKey = JSON.stringify(state);
        if (!p) {
          setStatus("Choose a Puppet to configure Text Pulses.", "neutral");
        } else if (!selectedBonded) {
          setStatus("Puppet tether not verified. Settings are saved locally; controls unlock when connected.", "pending");
        } else if (record && record.status === "pending") {
          setStatus("Saved locally — pending delivery to the Puppet.", "pending");
        } else if (record && record.status === "failed") {
          setStatus("Last Text Pulses change failed: " + (record.lastError || "not applied"), "error");
        } else if (record && record.status && record.status !== "none") {
          setStatus(record.enabled === true
            ? "Text Pulses settings are active on the Puppet."
            : "Text Pulses are off on the Puppet.", "neutral");
        } else {
          setStatus("Ready to configure Text Pulses.", "neutral");
        }
      }

      // ---- Local preview (never touches transport or the executor) ---------
      function clearPreviewTimers() {
        for (const entry of [...previewTimers]) {
          previewTimers.delete(entry);
          if (entry.id !== null && entry.id !== undefined && previewClearTimer) {
            try { previewClearTimer(entry.id); } catch {}
          }
        }
      }

      function removePreviewNode(node) {
        if (!node) return;
        previewNodes.delete(node);
        try {
          if (typeof node.remove === "function") node.remove();
          else if (node.parentNode && typeof node.parentNode.removeChild === "function") node.parentNode.removeChild(node);
        } catch {}
      }

      function clearPreview() {
        clearPreviewTimers();
        for (const node of [...previewNodes]) removePreviewNode(node);
      }

      function previewLater(fn, ms) {
        if (typeof previewSetTimer !== "function") return null;
        const entry = { id: null };
        previewTimers.add(entry);
        const wrapped = () => {
          previewTimers.delete(entry);
          if (destroyed) return;
          try { fn(); } catch {}
        };
        try {
          entry.id = previewSetTimer(wrapped, Math.max(0, Number(ms) || 0));
        } catch {
          previewTimers.delete(entry);
          return null;
        }
        return entry;
      }

      function previewStageSize() {
        const width = Number(previewStage.clientWidth);
        const height = Number(previewStage.clientHeight);
        return {
          width: Number.isFinite(width) && width > 0 ? width : 420,
          height: Number.isFinite(height) && height > 0 ? height : 220
        };
      }

      function previewMeasure(node, text, appearance, maxWidth) {
        try {
          if (typeof node.getBoundingClientRect === "function") {
            const rect = node.getBoundingClientRect();
            if (rect && rect.width > 0 && rect.height > 0) {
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
        const width = Math.max(1, Math.min(maxWidth, Math.max(appearance.fontSize * 0.6, longest * charWidth)));
        const wrappedLines = Math.max(1, Math.ceil((longest * charWidth) / Math.max(1, maxWidth)));
        return {
          width,
          height: Math.max(appearance.fontSize, wrappedLines * appearance.fontSize * 1.3)
        };
      }

      function createPreviewPulse(cx, cy, ringIndex, currentViewport) {
        const pulse = state.pulse;
        const node = UI.make("div", "pc-tp-preview-pulse");
        if (!node) return;
        const minDim = Math.min(currentViewport.width, currentViewport.height);
        const sizePx = Math.max(18, Math.round(minDim * (pulse.size / 100) * (1 + ringIndex * 0.28)));
        const peak = SHARED.pulsePeakOpacity(pulse.intensity);
        const delay = ringIndex * PULSE_RING_DELAY_MS;
        const duration = Math.max(50, pulse.durationMs);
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
          try {
            if (typeof style.setProperty === "function") style.setProperty("--pc-tp-pulse-opacity", String(peak));
          } catch {}
          style.animation = "pcTpPreviewPulse " + duration + "ms ease-out " + delay + "ms forwards";
        }
        appendTo(previewStage, node);
        previewNodes.add(node);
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
          style.animation = "pcTpPreviewPulse " + duration + "ms ease-out " + delay + "ms forwards";
        }
        previewLater(() => removePreviewNode(node), duration + delay + PULSE_REMOVE_MS);
      }

      function firePreviewPulse(entry, fixed) {
        const currentViewport = previewStageSize();
        const appearance = state.appearance;
        const maxWidth = SHARED.maxTextWidth(currentViewport, state.position);
        const node = UI.make("div", "pc-tp-preview-text");
        if (!node) return null;
        node.textContent = entry.text;
        const style = node.style;
        const opacity = Math.max(0.1, Math.min(1, Number(appearance.opacity) / 100));
        if (style) {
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
          try {
            if (typeof style.setProperty === "function") style.setProperty("--pc-tp-opacity", String(opacity));
          } catch {}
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
          try {
            if (typeof style.setProperty === "function") style.setProperty("-webkit-text-stroke", stroke);
          } catch {}
        }
        // Measure and place the text before adding the entrance animation
        // class, so a scale transform cannot shrink the measured box.
        node.className = "pc-tp-preview-text";
        appendTo(previewStage, node);
        previewNodes.add(node);

        const box = fixed && fixed.box
          ? fixed.box
          : previewMeasure(node, entry.text, appearance, maxWidth);
        const position = fixed && fixed.position
          ? fixed.position
          : SHARED.computePosition(currentViewport, box, state.position, Math.random);
        if (style) {
          style.left = position.x + "px";
          style.top = position.y + "px";
        }
        const entrance = appearance.entrance;
        if (entrance !== "none") {
          node.className = "pc-tp-preview-text pc-tp-pv-in-" + entrance;
        }
        const centerX = position.x + box.width / 2;
        const centerY = position.y + box.height / 2;
        for (let index = 0; index < state.pulse.count; index += 1) {
          createPreviewPulse(centerX, centerY, index, currentViewport);
        }

        const displayMs = Math.max(100, appearance.durationMs);
        const exit = appearance.exit;
        previewLater(() => {
          if (exit === "none") {
            removePreviewNode(node);
            return;
          }
          node.className = "pc-tp-preview-text pc-tp-pv-out-" + exit;
          previewLater(() => removePreviewNode(node), EXIT_MS + 20);
        }, displayMs);
        return { position, box };
      }

      function triggerPreview(options) {
        if (destroyed) return;
        clearPreview();
        let hasEnabled = false;
        for (const entry of state.pool) {
          if (entry && entry.enabled !== false && String(entry.text || "").trim().length > 0) {
            hasEnabled = true;
            break;
          }
        }
        if (!hasEnabled) {
          previewCaption.textContent = "Add at least one enabled entry to preview text pulses.";
          return;
        }
        const opts = options || {};
        const count = Math.max(1, Math.min(8, Math.round(Number(opts.count) || 1)));
        const gapMs = Math.max(0, Number(opts.gapMs) || 0);
        const overlap = opts.overlap !== false;
        const distinct = opts.distinctEntries === true;
        const newPosition = opts.newPosition !== false;
        const used = new Set();
        let fired = 0;
        let first = null;
        let lastId = previewLastId;

        const fire = () => {
          if (destroyed) return;
          const entry = SHARED.pickEntry(state.pool, {
            lastId,
            excludeIds: distinct ? used : null,
            allowRepeats: state.allowRepeats,
            rng: Math.random
          });
          if (!entry) return;
          lastId = entry.id;
          previewLastId = entry.id;
          used.add(entry.id);
          const reuse = first && newPosition === false
            ? { position: first.position, box: first.box }
            : null;
          const result = firePreviewPulse(entry, reuse);
          if (!first && result) first = result;
          fired += 1;
          previewCaption.textContent = "Preview: “" + entry.text + "”" +
            (count > 1 ? " · pulse " + fired + " of " + count : "") +
            ". Preview only — not sent to the Puppet.";
          if (fired < count) {
            const delay = Math.max(60, gapMs + (overlap ? 0 : (state.appearance.durationMs + EXIT_MS)));
            previewLater(fire, delay);
          }
        };
        fire();
      }

      // ---- Listeners -------------------------------------------------------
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
              setStatus("Puppet disconnected. Settings remain saved locally; controls lock until it reconnects.", "pending");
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
                  (Array.isArray(message.result.pool) || (message.result.appearance && typeof message.result.appearance === "object"))) {
                state = SHARED.sanitiseTextPulses(message.result);
                syncPoolList();
                syncControls();
                lastCommittedKey = JSON.stringify(state);
                try {
                  miniShared?.publish?.(CONTROL_ID, String(selectedId), "workspace", clone(state));
                } catch {}
              }
              setStatus(state.enabled ? "Text Pulses active on Puppet." : "Text Pulses off on Puppet.", "neutral");
            } else if (["queued", "pending", "timeout"].includes(message.status)) {
              setStatus("Saved locally — pending delivery. Waiting for Puppet confirmation; delivery retries automatically.", "pending");
            } else {
              pendingRequest = null;
              setStatus("Could not apply Text Pulses: " +
                (message.error && message.error.message ? message.error.message : (message.status || "rejected")), "error");
            }
          })
        : () => {};

      const offMini = miniShared?.subscribe?.(CONTROL_ID, event => {
        if (destroyed || !event || event.source !== "mini") return;
        if (!selectedId || String(event.peerId) !== String(selectedId)) return;
        if (!event.state || typeof event.state !== "object") return;
        state = SHARED.sanitiseTextPulses(event.state);
        pendingRequest = null;
        clearPreview();
        syncPoolList();
        syncControls();
        lastCommittedKey = JSON.stringify(state);
        refreshChrome();
        setStatus("Updated from pinned quick controls.", "neutral");
      });

      // Initial load uses the same path as later selection changes.
      loadParticipant(participant());

      return () => {
        destroyed = true;
        clearPreview();
        try { offSelection && offSelection(); } catch {}
        try { offStatus && offStatus(); } catch {}
        try { offResponse && offResponse(); } catch {}
        try { offMini && offMini(); } catch {}
        try { if (typeof root.remove === "function") root.remove(); } catch {}
        poolRows.clear();
      };
    }
  });

  console.info("[Puppet Client Text Pulses] Control registered.");
})();
