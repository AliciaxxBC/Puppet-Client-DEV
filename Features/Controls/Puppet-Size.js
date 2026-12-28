/* Puppet Client Puppet Size control workspace.
 * Lets the controller adjust the selected Puppet's visual size independently
 * of their normal Bondage Club height. The requested adjustment and lock state
 * are stored through the generic control-state path and enforced locally by
 * the Puppet executor; this module only renders state, sends commands and
 * reconciles confirmed responses, presence and pinned mini-control edits.
 */
(() => {
  "use strict";

  const ROOT = typeof window !== "undefined" ? window : globalThis;
  if (!ROOT || !ROOT.PuppetClientControlPanel ||
      typeof ROOT.PuppetClientControlPanel.registerControl !== "function") {
    console.error("[Puppet Client Puppet Size] Control panel is unavailable.");
    return;
  }

  const SHARED = ROOT.PuppetClientPuppetSizeShared;
  const UI = ROOT.PuppetClientVisualEffectsUI;
  const requiredShared = [
    "defaults", "sanitise", "normalise", "clone", "withAdjustment", "withLock",
    "computeSize", "sanitiseSnapshot", "formatAdjustment", "formatHeight", "formatScale"
  ];
  if (!SHARED || requiredShared.some(name => typeof SHARED[name] !== "function")) {
    console.error("[Puppet Client Puppet Size] Shared control helpers are unavailable.");
    return;
  }
  if (!UI || typeof UI.make !== "function" || typeof UI.card !== "function" ||
      typeof UI.toggle !== "function" || typeof UI.slider !== "function" ||
      typeof UI.button !== "function" || typeof UI.status !== "function" ||
      typeof UI.info !== "function" || typeof UI.createStyleNode !== "function") {
    console.error("[Puppet Client Puppet Size] Visual UI helpers are unavailable.");
    return;
  }

  const CONTROL_ID = typeof SHARED.CONTROL_ID === "string" && SHARED.CONTROL_ID
    ? SHARED.CONTROL_ID : "puppet-size";
  const COMMANDS = SHARED.COMMANDS && typeof SHARED.COMMANDS === "object" ? SHARED.COMMANDS : null;
  const COMMAND_SET = COMMANDS && typeof COMMANDS.set === "string" ? COMMANDS.set : "puppetSize.set";
  const COMMAND_GET = COMMANDS && typeof COMMANDS.get === "string" ? COMMANDS.get : "puppetSize.get";
  const rawMin = Number(SHARED.MIN_CM);
  const rawMax = Number(SHARED.MAX_CM);
  const rawStep = Number(SHARED.STEP_CM);
  const MIN_CM = Number.isFinite(rawMin) ? rawMin : -150;
  const MAX_CM = Number.isFinite(rawMax) ? rawMax : 40;
  const STEP_CM = Number.isFinite(rawStep) && rawStep > 0 ? rawStep : 10;
  const DEBOUNCE_MS = 120;
  const TITLE = "Puppet Size";
  const DESCRIPTION = "Adjust the Puppet's visual size independently of their normal height.";
  const KEYWORDS = [
    "size", "height", "tall", "short", "shrink", "grow", "scale",
    "visual", "appearance", "lock", "height lock"
  ];
  const SNAPSHOT_KEYS = [
    "nativeHeightRatio", "nativeHeightAsset", "nativeHeightCm", "nativeHeightExact",
    "targetRatio", "effectiveRatio", "effectiveHeightCm", "effectiveScale",
    "forceFullHeight", "hookActive", "supported", "clamped"
  ];

  function isPlainObject(value) {
    return !!value && typeof value === "object" && !Array.isArray(value);
  }

  function hasStateFields(value) {
    return isPlainObject(value) &&
      (Object.prototype.hasOwnProperty.call(value, "adjustmentCm") ||
        Object.prototype.hasOwnProperty.call(value, "lockEnabled"));
  }

  function hasSnapshotFields(value) {
    if (!isPlainObject(value)) return false;
    for (const key of SNAPSHOT_KEYS) {
      if (Object.prototype.hasOwnProperty.call(value, key)) return true;
    }
    return false;
  }

  function setAttr(node, name, value) {
    if (!node || typeof node.setAttribute !== "function") return;
    try { node.setAttribute(name, String(value)); } catch (_) {}
  }

  function setText(node, value) {
    if (!node) return;
    const next = value == null ? "" : String(value);
    if (node.textContent !== next) node.textContent = next;
  }

  function setHidden(node, hidden) {
    if (!node) return;
    const next = hidden === true;
    if (node.hidden !== next) node.hidden = next;
    if (node.style && node.style.display !== (next ? "none" : "")) {
      node.style.display = next ? "none" : "";
    }
    setAttr(node, "aria-hidden", next ? "true" : "false");
  }

  function appendTo(parent, ...nodes) {
    if (!parent) return parent;
    for (const node of nodes) {
      if (!node) continue;
      try {
        if (typeof parent.appendChild === "function") parent.appendChild(node);
        else if (typeof parent.append === "function") parent.append(node);
      } catch (_) {}
    }
    return parent;
  }

  function safeRemove(node) {
    if (!node) return;
    try {
      if (typeof node.remove === "function") { node.remove(); return; }
      if (node.parentNode && typeof node.parentNode.removeChild === "function") {
        node.parentNode.removeChild(node);
      }
    } catch (_) {}
  }

  function readMiniSource(api) {
    let source = null;
    try {
      const record = typeof api.getControlState === "function" ? api.getControlState() : null;
      if (record && record.status !== "failed" && hasStateFields(record.payload)) source = record.payload;
    } catch (_) { source = null; }
    if (!source) {
      try {
        const saved = typeof api.get === "function" ? api.get("state", null) : null;
        if (hasStateFields(saved)) source = saved;
      } catch (_) { source = null; }
    }
    return source;
  }

  function miniCurrentState(api) {
    let source = null;
    try {
      if (typeof api.getState === "function") {
        const current = api.getState();
        if (hasStateFields(current)) source = current;
      }
    } catch (_) { source = null; }
    if (!source) source = readMiniSource(api);
    return SHARED.sanitise(source || SHARED.defaults());
  }

  ROOT.PuppetClientControlPanel.registerControl({
    id: CONTROL_ID,
    title: TITLE,
    description: DESCRIPTION,
    keywords: KEYWORDS,

    mini: {
      title: TITLE,
      width: 236,
      read(api) {
        const source = readMiniSource(api);
        return source ? SHARED.sanitise(source) : SHARED.defaults();
      },
      normalise(state) {
        return SHARED.sanitise(state);
      },
      apply(api, nextState) {
        const candidate = SHARED.normalise(nextState);
        if (!candidate) throw new Error("Puppet Size settings are invalid.");
        const current = miniCurrentState(api);
        const adjustmentChanged = candidate.adjustmentCm !== current.adjustmentCm;
        const lockEnabled = adjustmentChanged
          ? candidate.adjustmentCm !== 0
          : candidate.lockEnabled;
        const payload = SHARED.normalise({ adjustmentCm: candidate.adjustmentCm, lockEnabled });
        if (!payload) throw new Error("Puppet Size settings are invalid.");
        const currentNormal = SHARED.normalise(current);
        if (currentNormal && JSON.stringify(payload) === JSON.stringify(currentNormal)) {
          return SHARED.clone(payload);
        }
        api.set("state", SHARED.clone(payload));
        api.send(COMMAND_SET, SHARED.clone(payload));
        return SHARED.clone(payload);
      },
      controls: [
        {
          type: "range",
          key: "adjustmentCm",
          label: "Size adjustment",
          min: MIN_CM,
          max: MAX_CM,
          step: STEP_CM,
          format: value => SHARED.formatAdjustment(value)
        },
        { type: "toggle", key: "lockEnabled", label: "Lock Them at That Height" },
        {
          type: "button",
          label: "Reset to 0 cm",
          variant: "ghost",
          onClick(api) {
            api.apply({ adjustmentCm: 0, lockEnabled: false });
          }
        }
      ]
    },

    mount(context, workspace) {
      const ctx = context && typeof context === "object" ? context : {};
      const miniShared = ROOT.PuppetClientMiniShared;

      let state = SHARED.defaults();
      let confirmedState = SHARED.defaults();
      let selectedId = null;
      let selectedBonded = false;
      let snapshot = null;
      let pendingRequest = null;
      let confirmedPeerId = null;
      let confirmedStateKey = null;
      let getRequestId = null;
      let getRequestPeer = null;
      let getRequestedFor = null;
      let debounceHandle = null;
      let destroyed = false;

      const tracks = [];
      const buttons = [];

      const root = UI.make("div", "pc-feature ve-feature pc-puppet-size");
      if (!root) return () => {};
      setAttr(root, "data-control-id", CONTROL_ID);

      const sharedStyle = UI.createStyleNode();
      if (sharedStyle) appendTo(root, sharedStyle);

      const localStyle = UI.make("style");
      if (localStyle) {
        localStyle.textContent = `
          .pc-puppet-size{display:grid;gap:12px;min-width:0;color:var(--pc-text)}
          .pc-puppet-size .ps-target{margin:0;font-size:11.5px;line-height:1.45;color:var(--pc-text-2);overflow-wrap:anywhere}
          .pc-puppet-size .ps-hero{position:relative;overflow:hidden;background:radial-gradient(120% 140% at 0% 0%,rgba(var(--pc-accent-rgb),.16),transparent 58%),radial-gradient(90% 120% at 100% 0%,rgba(var(--pc-soft-rgb),.04),transparent 56%),linear-gradient(180deg,var(--pc-surface-2),var(--pc-surface-1));border-color:var(--pc-border-accent);box-shadow:inset 0 1px 0 var(--pc-highlight-strong),var(--pc-shadow-card)}
          .pc-puppet-size .ps-hero::before{content:"";position:absolute;left:0;top:12px;bottom:12px;width:3px;border-radius:0 3px 3px 0;background:linear-gradient(180deg,var(--pc-accent-text),var(--pc-accent));pointer-events:none}
          .pc-puppet-size .ps-hero-head{display:flex;align-items:flex-start;justify-content:space-between;gap:10px;flex-wrap:wrap;min-width:0}
          .pc-puppet-size .ps-hero-copy{display:grid;gap:3px;min-width:0}
          .pc-puppet-size .ps-kicker{font-size:10px;font-weight:700;letter-spacing:.09em;text-transform:uppercase;line-height:1.3;color:var(--pc-accent-text)}
          .pc-puppet-size .ps-title{margin:0}
          .pc-puppet-size .ps-state-pill{flex:0 0 auto;margin-top:1px;min-width:64px;justify-content:center;letter-spacing:.02em}
          .pc-puppet-size .ps-value-row{display:flex;align-items:baseline;gap:10px;flex-wrap:wrap;min-width:0;padding:1px 0}
          .pc-puppet-size .ps-value{font-size:clamp(32px,6vw,42px);font-weight:800;line-height:1;letter-spacing:-.03em;color:var(--pc-accent-soft);font-variant-numeric:tabular-nums;text-shadow:0 1px 0 rgba(var(--pc-ink-rgb),.35),0 0 22px rgba(var(--pc-accent-rgb),.24);overflow-wrap:anywhere}
          .pc-puppet-size .ps-value-caption{font-size:10.5px;font-weight:700;letter-spacing:.085em;text-transform:uppercase;color:var(--pc-text-3);line-height:1.3}
          .pc-puppet-size .ps-slider{gap:7px}
          .pc-puppet-size .ps-slider .ve-field-label{font-size:11.5px;font-weight:700;color:var(--pc-text-2)}
          .pc-puppet-size .ps-slider .ve-number{width:72px;flex-basis:72px;font-weight:700}
          .pc-puppet-size .ps-slider input[type="range"]{cursor:pointer}
          .pc-puppet-size .ps-slider input[type="range"]:disabled{cursor:not-allowed}
          .pc-puppet-size .ps-scale-labels{display:flex;justify-content:space-between;gap:8px;min-width:0;margin-top:-2px;padding:0 1px;font-size:10px;font-weight:600;line-height:1.3;color:var(--pc-text-3);font-variant-numeric:tabular-nums}
          .pc-puppet-size .ps-stepper{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px;min-width:0}
          .pc-puppet-size .ps-stepper .pc-button{width:100%;min-height:32px;font-variant-numeric:tabular-nums}
          .pc-puppet-size .ps-lock-wrap{display:grid;gap:7px;min-width:0;padding:10px 12px 11px;border:1px solid var(--pc-border);border-radius:var(--pc-radius-md);background:var(--pc-card-bg);box-shadow:inset 3px 0 0 var(--pc-border-strong),inset 0 1px 0 var(--pc-highlight),var(--pc-shadow-card);transition:border-color var(--pc-ease),box-shadow var(--pc-ease),background var(--pc-ease)}
          .pc-puppet-size .ps-lock-wrap:has(.pc-toggle:checked){border-color:var(--pc-border-accent);background:radial-gradient(120% 160% at 0% 0%,rgba(var(--pc-accent-rgb),.16),transparent 60%),var(--pc-card-bg);box-shadow:inset 3px 0 0 var(--pc-accent),inset 0 1px 0 var(--pc-highlight-strong),var(--pc-shadow-card)}
          .pc-puppet-size .ps-lock-wrap .ve-toggle-row{padding:0;border:none;background:transparent;box-shadow:none;min-height:0}
          .pc-puppet-size .ps-lock-wrap .ve-toggle-row:hover,.pc-puppet-size .ps-lock-wrap .ve-toggle-row:has(input:checked),.pc-puppet-size .ps-lock-wrap .ve-toggle-row:has(input:checked):hover{padding:0;border-color:transparent;background:transparent;box-shadow:none}
          .pc-puppet-size .ps-lock-wrap:has(.pc-toggle:checked) .ve-toggle-title{color:var(--pc-accent-soft)}
          .pc-puppet-size .ps-lock-note{margin:0;padding-left:8px;border-left:2px solid var(--pc-border-strong);font-size:11px;line-height:1.45;color:var(--pc-text-3);overflow-wrap:anywhere;transition:border-color var(--pc-ease),color var(--pc-ease)}
          .pc-puppet-size .ps-lock-wrap:has(.pc-toggle:checked) .ps-lock-note{border-left-color:var(--pc-accent);color:var(--pc-text-2)}
          .pc-puppet-size .ps-fact-grid{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:8px;min-width:0}
          .pc-puppet-size .ps-fact{display:grid;gap:4px;align-content:start;min-width:0;padding:10px 11px;border:1px solid var(--pc-border);border-radius:var(--pc-radius-sm);background:linear-gradient(180deg,var(--pc-surface-1),var(--pc-well));box-shadow:inset 0 1px 0 var(--pc-highlight),inset 0 -1px 0 rgba(var(--pc-ink-rgb),.16)}
          .pc-puppet-size .ps-fact--effective{border-color:var(--pc-border-accent);background:radial-gradient(130% 140% at 0% 0%,rgba(var(--pc-accent-rgb),.12),transparent 62%),linear-gradient(180deg,var(--pc-surface-2),var(--pc-surface-1))}
          .pc-puppet-size .ps-fact--effective.ps-fact--active{border-color:var(--pc-accent-hover);box-shadow:inset 3px 0 0 var(--pc-accent),inset 0 1px 0 var(--pc-highlight-strong)}
          .pc-puppet-size .ps-fact-label{font-size:9.5px;font-weight:700;letter-spacing:.085em;text-transform:uppercase;line-height:1.3;color:var(--pc-text-3)}
          .pc-puppet-size .ps-fact-value{font-size:15px;font-weight:700;letter-spacing:-.01em;line-height:1.25;color:var(--pc-text);font-variant-numeric:tabular-nums;overflow-wrap:anywhere}
          .pc-puppet-size .ps-fact--effective .ps-fact-value{color:var(--pc-accent-soft)}
          .pc-puppet-size .ps-fact-detail{margin:0;font-size:10.5px;line-height:1.4;color:var(--pc-text-3);overflow-wrap:anywhere}
          .pc-puppet-size .ps-baseline,.pc-puppet-size .ps-limit{margin:0;padding:8px 10px;border:1px solid var(--pc-border-accent);border-radius:var(--pc-radius-sm);background:radial-gradient(120% 150% at 0% 0%,rgba(var(--pc-accent-rgb),.10),transparent 62%),var(--pc-well-bg);color:var(--pc-text-2);font-size:11px;line-height:1.45;overflow-wrap:anywhere}
          .pc-puppet-size .ps-baseline{border-color:var(--pc-border);background:var(--pc-well-bg)}
          .pc-puppet-size .ps-baseline[hidden],.pc-puppet-size .ps-limit[hidden]{display:none!important}
          .pc-puppet-size .ps-footer{display:grid;gap:8px;min-width:0}
          .pc-puppet-size .ps-footer-actions{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:8px;min-width:0}
          .pc-puppet-size .ps-footer-actions .ve-status{flex:1 1 220px;min-width:0;min-height:18px}
          .pc-puppet-size .ps-footer-actions .pc-button{flex:0 0 auto}
          .pc-puppet-size .ps-footnote{margin:0;max-width:64ch;font-size:11px;line-height:1.5;color:var(--pc-text-3)}
          .pc-puppet-size .pc-button:focus-visible{outline:none;border-color:var(--pc-accent);box-shadow:var(--pc-ring)}
          @media(max-width:600px){
            .pc-puppet-size .ps-fact-grid{grid-template-columns:1fr}
            .pc-puppet-size .ps-fact{padding:9px 10px}
          }
          @media(max-width:480px){
            .pc-puppet-size .ps-value{font-size:34px}
            .pc-puppet-size .ps-footer-actions{align-items:stretch}
            .pc-puppet-size .ps-footer-actions .pc-button{width:100%}
            .pc-puppet-size .ps-hero-head{gap:8px}
          }
          @media(prefers-reduced-motion:reduce){
            .pc-puppet-size .ps-lock-wrap,.pc-puppet-size .ps-lock-note{transition:none}
          }
          @media(forced-colors:active){
            .pc-puppet-size .ps-lock-wrap:has(.pc-toggle:checked){border-color:Highlight}
            .pc-puppet-size .pc-button:focus-visible{outline:2px solid Highlight;outline-offset:2px}
          }
        `;
        appendTo(root, localStyle);
      }

      function track(handle) {
        if (handle && typeof handle.setDisabled === "function") tracks.push(handle);
        return handle;
      }
      function trackButton(button) {
        if (button) buttons.push(button);
        return button;
      }

      // ---- Target ----------------------------------------------------------
      const targetInfo = UI.make("p", "ps-target", "No Puppet selected. Choose one on Dashboard or in Tethering.");
      setAttr(targetInfo, "data-pc-size-target", "");
      setAttr(targetInfo, "aria-live", "polite");

      // ---- Hero: adjustment value, slider and precision steps --------------
      const heroCard = UI.card({ className: "ps-hero" });
      const heroHead = UI.make("div", "ps-hero-head");
      const heroCopy = UI.make("div", "ps-hero-copy");
      appendTo(heroCopy,
        UI.make("span", "ps-kicker", "Visual scale"),
        UI.make("h2", "pc-feature-title ps-title", TITLE),
        UI.make("p", "ve-card-desc", "Adjust how large the Puppet appears without changing their normal Bondage Club height.")
      );
      const statePill = UI.make("span", "pc-pill pc-pill--muted ps-state-pill", "Normal");
      setAttr(statePill, "data-control-state", "off");
      appendTo(heroHead, heroCopy, statePill);

      const valueRow = UI.make("div", "ps-value-row");
      const valueEl = UI.make("div", "ps-value", "0 cm");
      setAttr(valueEl, "data-pc-size-value", "");
      setAttr(valueEl, "aria-live", "polite");
      const valueCaption = UI.make("span", "ps-value-caption", "Additional size adjustment");
      appendTo(valueRow, valueEl, valueCaption);

      const sliderCtl = track(UI.slider({
        label: "Size adjustment",
        min: MIN_CM,
        max: MAX_CM,
        step: STEP_CM,
        unit: "cm",
        value: state.adjustmentCm,
        ariaLabel: "Puppet Size adjustment",
        onInput: handleSliderInput,
        onChange: handleSliderChange
      }));
      if (sliderCtl && sliderCtl.wrap && sliderCtl.wrap.classList) {
        try { sliderCtl.wrap.classList.add("ps-slider"); } catch (_) {}
      }
      if (sliderCtl && sliderCtl.range) {
        setAttr(sliderCtl.range, "data-pc-size-slider", "");
        setAttr(sliderCtl.range, "aria-label", "Puppet Size adjustment");
      }
      if (sliderCtl && sliderCtl.number) {
        setAttr(sliderCtl.number, "data-pc-size-number", "");
      }

      const scaleLabels = UI.make("div", "ps-scale-labels");
      appendTo(scaleLabels,
        UI.make("span", "", SHARED.formatAdjustment(MIN_CM)),
        UI.make("span", "", SHARED.formatAdjustment(0)),
        UI.make("span", "", SHARED.formatAdjustment(MAX_CM))
      );

      const minusButton = trackButton(UI.button({
        label: SHARED.formatAdjustment(-STEP_CM),
        title: "Shrink the Puppet by 10 cm.",
        onClick: () => stepBy(-STEP_CM)
      }));
      const plusButton = trackButton(UI.button({
        label: SHARED.formatAdjustment(STEP_CM),
        title: "Grow the Puppet by 10 cm.",
        onClick: () => stepBy(STEP_CM)
      }));
      setAttr(minusButton, "data-pc-size-step", String(-STEP_CM));
      setAttr(plusButton, "data-pc-size-step", String(STEP_CM));
      const stepRow = UI.make("div", "ps-stepper");
      appendTo(stepRow, minusButton, plusButton);

      appendTo(heroCard.body, heroHead, valueRow, sliderCtl && sliderCtl.wrap, scaleLabels, stepRow);

      // ---- Lock toggle -----------------------------------------------------
      const lockWrap = UI.make("div", "ps-lock-wrap");
      const lockToggle = track(UI.toggle({
        label: "Lock Them at That Height",
        description: "Keep the selected adjustment enforced after appearance refreshes, pose changes and reconnects. Unlocking returns the Puppet to their normal height.",
        checked: state.lockEnabled === true,
        ariaLabel: "Lock Them at That Height",
        onChange: handleLockChange
      }));
      setAttr(lockToggle && lockToggle.input, "data-pc-size-lock", "");
      const lockNote = UI.make("p", "ps-lock-note", "");
      setAttr(lockNote, "data-pc-size-lock-note", "");
      appendTo(lockWrap, lockToggle && lockToggle.row, lockNote);

      // ---- Height comparison -----------------------------------------------
      const factsCard = UI.card({
        title: "Height comparison",
        description: "The Puppet's native Bondage Club height stays separate from the additional visual adjustment."
      });
      function makeFact(label, extraClass) {
        const tile = UI.make("div", "ps-fact" + (extraClass ? " " + extraClass : ""));
        const labelEl = UI.make("span", "ps-fact-label", label);
        const valueEl = UI.make("strong", "ps-fact-value", "");
        const detailEl = UI.make("p", "ps-fact-detail", "");
        appendTo(tile, labelEl, valueEl, detailEl);
        return { tile, labelEl, valueEl, detailEl };
      }
      const nativeFact = makeFact("Native BC height");
      setAttr(nativeFact.valueEl, "data-pc-size-native", "");
      setText(nativeFact.valueEl, "Waiting for Puppet…");
      setText(nativeFact.detailEl, "Original height on the Puppet — never changed.");
      const requestedFact = makeFact("Requested change");
      setAttr(requestedFact.valueEl, "data-pc-size-requested", "");
      setText(requestedFact.detailEl, "Remembered while unlocked; 10 cm steps.");
      const effectiveFact = makeFact("Effective size", "ps-fact--effective");
      setAttr(effectiveFact.valueEl, "data-pc-size-effective", "");
      setAttr(effectiveFact.detailEl, "data-pc-size-effective-detail", "");
      setText(effectiveFact.valueEl, "Waiting for Puppet…");
      setText(effectiveFact.detailEl, "Native height and effective size appear after the Puppet responds.");
      const factGrid = UI.make("div", "ps-fact-grid");
      appendTo(factGrid, nativeFact.tile, requestedFact.tile, effectiveFact.tile);

      const baselineNote = UI.make("p", "ps-baseline",
        "Full height is forced in the Puppet's display settings. Adjustments start from that full-height baseline.");
      setAttr(baselineNote, "data-pc-size-baseline", "");
      setHidden(baselineNote, true);
      const limitNote = UI.make("p", "ps-limit", "");
      setAttr(limitNote, "data-pc-size-limit", "");
      setHidden(limitNote, true);
      appendTo(factsCard.body, factGrid, baselineNote, limitNote);

      // ---- Footer: status, reset and note ----------------------------------
      const footer = UI.make("div", "ps-footer");
      const statusCtl = UI.status();
      setAttr(statusCtl.node, "data-pc-size-status", "");
      const resetButton = trackButton(UI.button({
        label: "Reset to 0 cm",
        variant: "ghost",
        title: "Return the additional adjustment to 0 cm and turn the lock off.",
        onClick: resetSize
      }));
      setAttr(resetButton, "data-pc-size-reset", "");
      const footerActions = UI.make("div", "ps-footer-actions");
      appendTo(footerActions, statusCtl.node, resetButton);
      appendTo(footer,
        footerActions,
        UI.make("p", "ps-footnote",
          "Adjustments follow Bondage Club's own visual height scale (155–175 cm display range). Bondage Club renders up to 175 cm display height, so larger increases can be capped. At extreme negative adjustments, Bondage Club's fixed-position layers can appear displaced. The Puppet's native Height item is never changed, and unlocking restores normal appearance immediately.")
      );

      appendTo(root,
        targetInfo,
        heroCard.section,
        lockWrap,
        factsCard.section,
        footer
      );

      // ---- Helpers ---------------------------------------------------------
      function currentStateKey(value) {
        const normal = SHARED.normalise(value);
        if (normal) return JSON.stringify(normal);
        return JSON.stringify(SHARED.sanitise(value));
      }

      function stateFromSnapshot(snap) {
        if (!snap) return null;
        return SHARED.normalise({
          adjustmentCm: snap.adjustmentCm,
          lockEnabled: snap.lockEnabled
        });
      }

      function savedRecordPending() {
        if (!selectedId) return false;
        try {
          const record = typeof ctx.getControlState === "function"
            ? ctx.getControlState(CONTROL_ID, selectedId) : null;
          return !!(record && record.status === "pending");
        } catch (_) { return false; }
      }

      function ensureTimer(fn, ms) {
        try {
          if (typeof ROOT.setTimeout === "function") {
            return { owner: ROOT, id: ROOT.setTimeout(fn, ms) };
          }
        } catch (_) {}
        try {
          if (typeof setTimeout === "function") {
            return { owner: null, id: setTimeout(fn, ms) };
          }
        } catch (_) {}
        return null;
      }

      function clearDebounce() {
        if (!debounceHandle) return;
        const handle = debounceHandle;
        debounceHandle = null;
        try {
          if (handle.owner && typeof handle.owner.clearTimeout === "function") {
            handle.owner.clearTimeout(handle.id);
          } else if (typeof clearTimeout === "function") {
            clearTimeout(handle.id);
          }
        } catch (_) {}
      }

      function scheduleDebounce() {
        clearDebounce();
        const handle = ensureTimer(() => {
          debounceHandle = null;
          if (!destroyed) sendState();
        }, DEBOUNCE_MS);
        if (!handle) {
          if (!destroyed) sendState();
          return;
        }
        debounceHandle = handle;
      }

      function setStatus(text, tone) {
        try { statusCtl.set(text, tone || "neutral"); } catch (_) {}
      }

      function baseStatusText() {
        if (!selectedId) return "Choose a Puppet to adjust Puppet Size.";
        if (!selectedBonded) {
          return "Puppet tether is not verified. Changes stay saved locally until it reconnects.";
        }
        if (state.lockEnabled === true) {
          return state.adjustmentCm === 0
            ? "Locked at normal height."
            : "Locked at " + SHARED.formatAdjustment(state.adjustmentCm) + ".";
        }
        if (state.adjustmentCm !== 0) {
          return "Unlocked — normal height is shown; " + SHARED.formatAdjustment(state.adjustmentCm) + " will apply when locked.";
        }
        return "No extra size adjustment.";
      }

      function applyingStatusText() {
        if (state.lockEnabled === true) {
          return state.adjustmentCm === 0
            ? "Locked at normal height — applying to the Puppet…"
            : "Locked at " + SHARED.formatAdjustment(state.adjustmentCm) + " — applying to the Puppet…";
        }
        return "Unlocked — applying normal height to the Puppet…";
      }

      function confirmedStatusText() {
        if (state.lockEnabled === true) {
          return state.adjustmentCm === 0
            ? "Puppet confirmed: locked at normal height."
            : "Puppet confirmed: locked at " + SHARED.formatAdjustment(state.adjustmentCm) + ".";
        }
        if (state.adjustmentCm !== 0) return "Puppet confirmed: unlocked — normal height restored.";
        return "Puppet confirmed: no extra size adjustment.";
      }

      function paintDisabled() {
        const unsupported = !!(snapshot && snapshot.supported === false);
        const offline = !selectedId || !selectedBonded || unsupported;
        for (const handle of tracks) {
          try { handle.setDisabled(offline === true); } catch (_) {}
        }
        if (minusButton) minusButton.disabled = offline || state.adjustmentCm <= MIN_CM;
        if (plusButton) plusButton.disabled = offline || state.adjustmentCm >= MAX_CM;
        if (resetButton) {
          resetButton.disabled = offline || (state.adjustmentCm === 0 && state.lockEnabled !== true);
        }
      }

      function paintFacts() {
        setText(requestedFact.valueEl, SHARED.formatAdjustment(state.adjustmentCm));
        if (snapshot && snapshot.supported === false) {
          setText(nativeFact.valueEl, "Unavailable");
          setText(nativeFact.detailEl, "Bondage Club height controls are unavailable on this Puppet.");
          setText(effectiveFact.valueEl, "Not applied");
          setText(effectiveFact.detailEl, "Puppet Size cannot change appearance until Bondage Club height controls are available.");
          if (effectiveFact.tile) effectiveFact.tile.className = "ps-fact ps-fact--effective";
          setHidden(baselineNote, true);
          setHidden(limitNote, true);
          setText(limitNote, "");
          return;
        }
        if (!snapshot) {
          setText(nativeFact.valueEl, "Waiting for Puppet…");
          setText(nativeFact.detailEl, "Original height on the Puppet — never changed.");
          setText(effectiveFact.valueEl, "Waiting for Puppet…");
          setText(effectiveFact.detailEl, "Native height and effective size appear after the Puppet responds.");
          if (effectiveFact.tile) effectiveFact.tile.className = "ps-fact ps-fact--effective";
          setHidden(baselineNote, true);
          setHidden(limitNote, true);
          setText(limitNote, "");
          return;
        }

        const andLocked = state.lockEnabled === true;
        const nativeText = snapshot.nativeHeightCm != null
          ? (snapshot.nativeHeightExact === true
            ? SHARED.formatHeight(snapshot.nativeHeightCm)
            : "≈ " + SHARED.formatHeight(snapshot.nativeHeightCm))
          : "Not recognised";
        setText(nativeFact.valueEl, nativeText);
        setText(nativeFact.detailEl, snapshot.forceFullHeight === true
          ? "Native item unchanged; full height is currently forced."
          : "Original height on the Puppet — never changed.");

        const size = SHARED.computeSize(state, {
          ratio: snapshot.nativeHeightRatio,
          cm: snapshot.nativeHeightCm,
          forceFullHeight: snapshot.forceFullHeight,
          baseRatio: snapshot.baseRatio
        });

        if (effectiveFact.tile) {
          effectiveFact.tile.className = "ps-fact ps-fact--effective" + (andLocked ? " ps-fact--active" : "");
        }

        if (!andLocked || state.adjustmentCm === 0) {
          setText(effectiveFact.valueEl, "Normal height");
          let detail;
          if (!andLocked) {
            detail = snapshot.nativeHeightCm != null
              ? "Native " + nativeText + " is unchanged."
              : "Normal BC appearance is shown.";
            if (state.adjustmentCm !== 0) {
              detail += " Lock to apply " + SHARED.formatAdjustment(state.adjustmentCm) + ".";
            }
          } else {
            detail = "Locked at normal height — no size override is needed.";
          }
          setText(effectiveFact.detailEl, detail);
        } else if (size.effectiveHeightCm != null) {
          setText(effectiveFact.valueEl, SHARED.formatHeight(size.effectiveHeightCm));
          let detail;
          if (state.adjustmentCm === 0) {
            detail = "Locked at normal height — no size override is needed.";
          } else if (size.clamped) {
            detail = "Effective " + SHARED.formatAdjustment(size.effectiveAdjustmentCm) +
              " of " + SHARED.formatAdjustment(state.adjustmentCm) + " requested.";
          } else if (snapshot.nativeHeightCm != null) {
            detail = SHARED.formatAdjustment(state.adjustmentCm) +
              " applied to " + nativeText + " native height.";
          } else {
            detail = "Full-height baseline with " +
              SHARED.formatAdjustment(state.adjustmentCm) + " applied.";
          }
          setText(effectiveFact.detailEl, detail);
        } else {
          setText(effectiveFact.valueEl, SHARED.formatScale(size.effectiveScale) + " of normal visual size");
          setText(effectiveFact.detailEl,
            "Custom or unrecognised height item — showing relative visual scale.");
        }

        setHidden(baselineNote, snapshot.forceFullHeight !== true);

        if (size.clamped) {
          let text;
          if (size.clampedAtMax) {
            text = "Maximum visual height reached — Bondage Club caps rendering at 175 cm. Effective " +
              SHARED.formatAdjustment(size.effectiveAdjustmentCm) + " of " +
              SHARED.formatAdjustment(state.adjustmentCm) + " requested.";
          } else {
            text = "Minimum visual height reached — the smallest safe scale is 15% of normal size. Effective " +
              SHARED.formatAdjustment(size.effectiveAdjustmentCm) + " of " +
              SHARED.formatAdjustment(state.adjustmentCm) + " requested.";
          }
          setText(limitNote, text);
          setHidden(limitNote, false);
        } else {
          setHidden(limitNote, true);
          setText(limitNote, "");
        }
      }

      function paintLockAndValue() {
        const locked = state.lockEnabled === true;
        const adjustment = SHARED.formatAdjustment(state.adjustmentCm);
        setText(valueEl, adjustment);
        if (statePill) {
          if (locked) {
            setText(statePill, "Locked");
            statePill.className = "pc-pill pc-pill--accent ps-state-pill";
          } else if (state.adjustmentCm !== 0) {
            setText(statePill, "Unlocked");
            statePill.className = "pc-pill pc-pill--muted ps-state-pill";
          } else {
            setText(statePill, "Normal");
            statePill.className = "pc-pill pc-pill--muted ps-state-pill";
          }
          setAttr(statePill, "data-control-state", locked ? "on" : "off");
        }
        if (locked) {
          setText(lockNote, state.adjustmentCm === 0
            ? "Locked at normal height — no size override is needed. The Puppet's normal Height item stays unchanged."
            : "Locked at " + adjustment + ". The Puppet's normal height can still change, and the adjustment stays enforced.");
        } else if (state.adjustmentCm !== 0) {
          setText(lockNote, "Unlocked — normal height is shown. " + adjustment +
            " is remembered and will apply when you turn the lock on.");
        } else {
          setText(lockNote, "No extra size adjustment. The Puppet is shown at their normal height.");
        }
      }

      function syncUI() {
        if (sliderCtl) {
          try { sliderCtl.set(state.adjustmentCm); } catch (_) {}
        }
        if (lockToggle && lockToggle.input) {
          lockToggle.input.checked = state.lockEnabled === true;
        }
        paintLockAndValue();
        paintFacts();
        paintDisabled();
      }

      function updateAvailability(p) {
        selectedId = p && p.id != null ? String(p.id) : null;
        selectedBonded = !!(p && p.bonded === true);
        setText(targetInfo, p
          ? "Selected Puppet: " + (p.label || p.id) + " · ID " + p.id +
            (selectedBonded ? " · Connected" : " · Tether not verified")
          : "No Puppet selected. Choose one on Dashboard or in Tethering.");
        paintDisabled();
      }

      function saveLocal() {
        if (!selectedId) return;
        let autoPublished = false;
        try {
          if (typeof ctx.setSetting === "function") {
            ctx.setSetting("state", SHARED.clone(state), selectedId);
            // The Control panel context publishes "state" writes to the mini
            // bus itself; skip the second identical broadcast in production.
            // Standalone/test contexts without publishControlChange still get
            // the explicit workspace event below.
            autoPublished = typeof ctx.publishControlChange === "function";
          }
        } catch (_) { autoPublished = false; }
        if (autoPublished) return;
        try {
          if (miniShared && typeof miniShared.publish === "function") {
            miniShared.publish(CONTROL_ID, String(selectedId), "workspace", SHARED.clone(state));
          }
        } catch (_) {}
      }

      function refreshStatusForConnection() {
        if (destroyed) return;
        const p = typeof ctx.getSelectedParticipant === "function" ? ctx.getSelectedParticipant() : null;
        if (!p) {
          setStatus("Choose a Puppet to adjust Puppet Size.", "neutral");
          return;
        }
        if (p.bonded !== true) {
          setStatus("Puppet tether is not verified. Changes stay saved locally until it reconnects.", "pending");
          return;
        }
        if (pendingRequest) {
          setStatus(applyingStatusText(), "pending");
          return;
        }
        if (snapshot && snapshot.supported === false) {
          setStatus("Puppet Size is unavailable on this Puppet.", "error");
          return;
        }
        let info = null;
        try {
          info = typeof ctx.getControlStatus === "function"
            ? ctx.getControlStatus(CONTROL_ID, p.id) : null;
        } catch (_) { info = null; }
        if (info && info.status === "failed") {
          setStatus("Last change failed: " + (info.error || "not applied") + ".", "error");
          return;
        }
        if (info && info.status === "pending") {
          setStatus("Saved locally — waiting for Puppet confirmation; delivery retries automatically.", "pending");
          return;
        }
        setStatus(baseStatusText(), "neutral");
      }

      function sendState() {
        if (destroyed) return false;
        const p = typeof ctx.getSelectedParticipant === "function" ? ctx.getSelectedParticipant() : null;
        if (!p || p.bonded !== true) {
          refreshStatusForConnection();
          return false;
        }
        const payload = SHARED.normalise(state);
        if (!payload) {
          setStatus("Puppet Size settings are invalid. Check the value and try again.", "error");
          return false;
        }
        const peerId = String(p.id);
        const key = JSON.stringify(payload);
        if (pendingRequest && pendingRequest.peerId === peerId && pendingRequest.sentKey === key) {
          return true;
        }
        if (!pendingRequest && confirmedPeerId === peerId && confirmedStateKey === key) {
          setStatus(baseStatusText(), "neutral");
          return true;
        }
        try {
          const requestId = typeof ctx.sendCommand === "function"
            ? ctx.sendCommand(COMMAND_SET, SHARED.clone(payload), p.id)
            : null;
          pendingRequest = {
            requestId: requestId == null ? null : String(requestId),
            peerId,
            sentKey: key,
            command: COMMAND_SET
          };
          setStatus(applyingStatusText(), "pending");
          return true;
        } catch (error) {
          pendingRequest = null;
          confirmedPeerId = null;
          confirmedStateKey = null;
          setStatus("Could not send Puppet Size settings: " +
            (error && error.message ? error.message : String(error)), "error");
          return false;
        }
      }

      function isStaleRevision(message) {
        if (!message || message.controlRevision == null) return false;
        const revision = Number(message.controlRevision);
        if (!Number.isFinite(revision)) return false;
        try {
          const known = typeof ctx.getControlState === "function"
            ? ctx.getControlState(CONTROL_ID, selectedId) : null;
          if (known && Number.isFinite(Number(known.revision)) &&
              Number(known.revision) > revision) return true;
        } catch (_) {}
        return false;
      }

      function ensureSnapshot() {
        if (destroyed || !selectedId || !selectedBonded || snapshot) return;
        const transitionKey = String(selectedId) + "|bonded";
        if (getRequestedFor === transitionKey) return;
        getRequestedFor = transitionKey;
        try {
          const requestId = typeof ctx.sendCommand === "function"
            ? ctx.sendCommand(COMMAND_GET, {}, selectedId)
            : null;
          getRequestId = requestId == null ? null : String(requestId);
          getRequestPeer = String(selectedId);
        } catch (_) {
          getRequestId = null;
          getRequestPeer = null;
        }
      }

      function applyPresenceSnapshot(snap) {
        if (!snap) return;
        snapshot = snap;
        if (!pendingRequest && !debounceHandle && !savedRecordPending()) {
          const next = stateFromSnapshot(snap);
          if (next) {
            const nextKey = currentStateKey(next);
            const previousKey = currentStateKey(state);
            const changed = nextKey !== previousKey;
            state = next;
            confirmedState = SHARED.clone(next);
            confirmedPeerId = selectedId;
            confirmedStateKey = nextKey;
            if (changed) saveLocal();
            syncUI();
            if (selectedBonded && !pendingRequest) setStatus(baseStatusText(), "neutral");
            return;
          }
        }
        paintFacts();
        paintDisabled();
      }

      function handleGetResponse(message) {
        if (!getRequestPeer || String(message.from) !== getRequestPeer) return;
        if (getRequestId != null && message.requestId != null &&
            String(message.requestId) !== getRequestId) return;
        if (isStaleRevision(message)) return;
        const status = message.status;
        if (status === "ok") {
          const result = message.result;
          if (isPlainObject(result)) {
            if (hasSnapshotFields(result)) {
              const nextSnap = SHARED.sanitiseSnapshot(result);
              if (nextSnap) {
                snapshot = nextSnap;
                const nextState = stateFromSnapshot(nextSnap);
                if (nextState && !pendingRequest && !debounceHandle && !savedRecordPending()) {
                  const changed = currentStateKey(nextState) !== currentStateKey(state);
                  state = nextState;
                  confirmedState = SHARED.clone(nextState);
                  confirmedPeerId = selectedId;
                  confirmedStateKey = currentStateKey(nextState);
                  if (changed) saveLocal();
                }
                syncUI();
                refreshStatusForConnection();
              }
            } else {
              const nextState = SHARED.normalise({
                adjustmentCm: result.adjustmentCm,
                lockEnabled: result.lockEnabled
              });
              if (nextState && !pendingRequest && !debounceHandle && !savedRecordPending()) {
                const changed = currentStateKey(nextState) !== currentStateKey(state);
                state = nextState;
                confirmedState = SHARED.clone(nextState);
                confirmedPeerId = selectedId;
                confirmedStateKey = currentStateKey(nextState);
                if (changed) saveLocal();
                syncUI();
                refreshStatusForConnection();
              }
            }
          }
          getRequestId = null;
          getRequestPeer = null;
          return;
        }
        if (status === "timeout" || status === "error" || status === "unsupported") {
          getRequestId = null;
          getRequestPeer = null;
          if (status === "unsupported" || status === "error") {
            const detail = message.error && message.error.message
              ? message.error.message
              : (status === "unsupported" ? "Puppet Size is unavailable on this Puppet." : "Could not read Puppet Size.");
            setStatus(detail, "error");
          }
        }
      }

      function handleResponse(message) {
        if (destroyed || !message || typeof message !== "object") return;
        const fromId = message.from == null ? "" : String(message.from);
        if (!selectedId || fromId !== String(selectedId)) return;
        if (message.command === COMMAND_GET) {
          handleGetResponse(message);
          return;
        }
        const command = message.command;
        if (command !== COMMAND_SET && command !== "puppetSize.clear") return;
        if (!pendingRequest) return;
        if (pendingRequest.peerId !== fromId) return;
        if (pendingRequest.command && command !== pendingRequest.command) return;
        if (pendingRequest.requestId != null && message.requestId != null &&
            String(message.requestId) !== pendingRequest.requestId) return;
        if (isStaleRevision(message)) return;

        const status = message.status;
        if (status === "ok") {
          const sent = pendingRequest;
          pendingRequest = null;
          const result = message.result;
          let confirmed = null;
          if (isPlainObject(result)) {
            if (hasSnapshotFields(result)) {
              const nextSnap = SHARED.sanitiseSnapshot(result);
              if (nextSnap) {
                snapshot = nextSnap;
                confirmed = stateFromSnapshot(nextSnap);
              }
            } else if (hasStateFields(result)) {
              confirmed = SHARED.normalise({
                adjustmentCm: result.adjustmentCm,
                lockEnabled: result.lockEnabled
              });
            }
          }
          const localKey = currentStateKey(state);
          if (confirmed && sent && localKey === sent.sentKey) {
            const confirmedKey = currentStateKey(confirmed);
            const changed = confirmedKey !== localKey;
            state = confirmed;
            confirmedState = SHARED.clone(confirmed);
            confirmedPeerId = fromId;
            confirmedStateKey = confirmedKey;
            if (changed) saveLocal();
            syncUI();
            setStatus(confirmedStatusText(), "neutral");
          } else if (!confirmed && sent && localKey === sent.sentKey) {
            confirmedState = SHARED.clone(state);
            confirmedPeerId = fromId;
            confirmedStateKey = sent.sentKey;
            syncUI();
            setStatus(confirmedStatusText(), "neutral");
          } else {
            syncUI();
          }
          return;
        }
        if (status === "queued" || status === "pending") {
          setStatus("Saved locally — waiting for Puppet confirmation; delivery retries automatically.", "pending");
          return;
        }
        if (status === "timeout") {
          setStatus("Saved locally — no confirmation yet. Delivery retries automatically; the last confirmed state is unchanged.", "pending");
          return;
        }
        pendingRequest = null;
        state = SHARED.clone(confirmedState);
        confirmedPeerId = fromId;
        confirmedStateKey = currentStateKey(state);
        saveLocal();
        syncUI();
        const errorText = message.error && message.error.message
          ? message.error.message : (status || "unknown error");
        setStatus("Could not apply Puppet Size: " + errorText, "error");
      }

      // ---- User actions ----------------------------------------------------
      function sliderNextState(value) {
        const numeric = Number(value);
        if (!Number.isFinite(numeric)) return null;
        const snapped = Math.max(MIN_CM, Math.min(MAX_CM,
          Math.round(numeric / STEP_CM) * STEP_CM));
        const current = SHARED.sanitise(state);
        if (snapped === current.adjustmentCm) {
          return SHARED.normalise({
            adjustmentCm: current.adjustmentCm,
            lockEnabled: current.lockEnabled
          });
        }
        return SHARED.withAdjustment(current, snapped);
      }

      function handleSliderInput(value) {
        if (destroyed) return;
        const next = sliderNextState(value);
        if (!next) { syncUI(); return; }
        if (currentStateKey(next) === currentStateKey(state)) return;
        state = next;
        syncUI();
        saveLocal();
        if (!selectedBonded) {
          refreshStatusForConnection();
          return;
        }
        setStatus(applyingStatusText(), "pending");
        scheduleDebounce();
      }

      function handleSliderChange(value) {
        if (destroyed) return;
        clearDebounce();
        const next = sliderNextState(value);
        if (!next) { syncUI(); refreshStatusForConnection(); return; }
        const changed = currentStateKey(next) !== currentStateKey(state);
        if (changed) {
          state = next;
          syncUI();
          saveLocal();
        }
        if (!selectedBonded) {
          refreshStatusForConnection();
          return;
        }
        setStatus(applyingStatusText(), "pending");
        if (!sendState()) refreshStatusForConnection();
      }

      function commitImmediate(next) {
        if (destroyed) return;
        const normal = SHARED.normalise(next);
        if (!normal) {
          setStatus("Puppet Size settings are invalid. Check the value and try again.", "error");
          return;
        }
        clearDebounce();
        if (currentStateKey(normal) === currentStateKey(state)) {
          syncUI();
          refreshStatusForConnection();
          return;
        }
        state = normal;
        syncUI();
        saveLocal();
        if (!selectedBonded) {
          refreshStatusForConnection();
          return;
        }
        setStatus(applyingStatusText(), "pending");
        if (!sendState()) refreshStatusForConnection();
      }

      function stepBy(delta) {
        if (destroyed) return;
        const current = SHARED.sanitise(state);
        const next = SHARED.withAdjustment(current, current.adjustmentCm + delta);
        if (!next) return;
        commitImmediate(next);
      }

      function handleLockChange(checked) {
        if (destroyed) return;
        const next = SHARED.withLock(state, checked === true);
        if (!next) return;
        commitImmediate(next);
      }

      function resetSize() {
        if (destroyed) return;
        commitImmediate(SHARED.defaults());
      }

      // ---- Loading, subscriptions and lifecycle ----------------------------
      function load(p) {
        if (destroyed) return;
        clearDebounce();
        pendingRequest = null;
        confirmedPeerId = null;
        confirmedStateKey = null;
        getRequestId = null;
        getRequestPeer = null;
        getRequestedFor = null;
        snapshot = null;
        confirmedState = SHARED.defaults();
        selectedId = p && p.id != null ? String(p.id) : null;
        selectedBonded = !!(p && p.bonded === true);

        let source = null;
        let record = null;
        let saved = null;
        if (p) {
          try {
            record = typeof ctx.getControlState === "function"
              ? ctx.getControlState(CONTROL_ID, p.id) : null;
          } catch (_) { record = null; }
          const recordFailed = !!(record && record.status === "failed");
          if (record && !recordFailed && hasStateFields(record.payload)) source = record.payload;
          if (!source) {
            try {
              saved = typeof ctx.getSetting === "function"
                ? ctx.getSetting("state", null, p.id) : null;
            } catch (_) { saved = null; }
            if (hasStateFields(saved)) source = saved;
          }
        }
        const hadSavedSource = source !== null;
        state = source ? SHARED.sanitise(source) : SHARED.defaults();

        let parsedSnap = null;
        if (p && isPlainObject(p.metadata)) {
          parsedSnap = SHARED.sanitiseSnapshot(p.metadata.puppetSize);
        }
        if (parsedSnap) {
          snapshot = parsedSnap;
          const recordPending = !!(record && record.status === "pending");
          const recordFailed = !!(record && record.status === "failed");
          if (!recordPending && (!hadSavedSource || recordFailed)) {
            const fromSnapshot = stateFromSnapshot(parsedSnap);
            if (fromSnapshot) state = fromSnapshot;
          }
        }
        confirmedState = SHARED.clone(state);

        updateAvailability(p);
        syncUI();

        if (!p) {
          setStatus("Choose a Puppet to adjust Puppet Size.", "neutral");
          return;
        }
        if (!selectedBonded) {
          setStatus("Puppet tether is not verified. Changes stay saved locally until it reconnects.", "pending");
          return;
        }
        refreshStatusForConnection();
        ensureSnapshot();
      }

      const offSelection = typeof ctx.onSelectionChange === "function"
        ? ctx.onSelectionChange(load) : null;
      const offResponse = typeof ctx.onResponse === "function"
        ? ctx.onResponse(handleResponse) : null;
      const offParticipantStatus = typeof ctx.onParticipantStatus === "function"
        ? ctx.onParticipantStatus(p => {
            if (destroyed || !p || p.id == null || String(p.id) !== String(selectedId)) return;
            const wasBonded = selectedBonded;
            updateAvailability(p);
            let parsed = null;
            if (isPlainObject(p.metadata)) {
              parsed = SHARED.sanitiseSnapshot(p.metadata.puppetSize);
            }
            if (parsed) applyPresenceSnapshot(parsed);
            if (!wasBonded && selectedBonded) {
              if (!snapshot) {
                getRequestedFor = null;
                ensureSnapshot();
              }
              if (!pendingRequest) setStatus(baseStatusText(), "neutral");
            }
            if (!selectedBonded) {
              getRequestedFor = null;
              getRequestId = null;
              getRequestPeer = null;
              setStatus("Puppet tether is not verified. Changes stay saved locally until it reconnects.", "pending");
            } else if (!snapshot) {
              ensureSnapshot();
            }
            paintDisabled();
          })
        : null;
      const offMini = miniShared && typeof miniShared.subscribe === "function"
        ? miniShared.subscribe(CONTROL_ID, event => {
            if (destroyed || !event || event.source !== "mini") return;
            if (!selectedId || String(event.peerId) !== String(selectedId)) return;
            if (!hasStateFields(event.state)) return;
            clearDebounce();
            pendingRequest = null;
            confirmedPeerId = null;
            confirmedStateKey = null;
            state = SHARED.sanitise(event.state);
            confirmedState = SHARED.clone(state);
            syncUI();
            saveLocal();
            if (selectedBonded) {
              setStatus("Updated from pinned controls.", "neutral");
            } else {
              refreshStatusForConnection();
            }
          })
        : null;

      try {
        if (typeof workspace.appendChild === "function") workspace.appendChild(root);
        else if (typeof workspace.append === "function") workspace.append(root);
      } catch (_) {}

      load(typeof ctx.getSelectedParticipant === "function" ? ctx.getSelectedParticipant() : null);

      return () => {
        if (destroyed) return;
        clearDebounce();
        try { saveLocal(); } catch (_) {}
        destroyed = true;
        pendingRequest = null;
        try { if (typeof offSelection === "function") offSelection(); } catch (_) {}
        try { if (typeof offResponse === "function") offResponse(); } catch (_) {}
        try { if (typeof offParticipantStatus === "function") offParticipantStatus(); } catch (_) {}
        try { if (typeof offMini === "function") offMini(); } catch (_) {}
        safeRemove(root);
        safeRemove(localStyle);
      };
    }
  });

  console.info("[Puppet Client Puppet Size] Browser control registered.");
})();
