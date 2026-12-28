/* Puppet Client Puppet Size control workspace.
 * Compact controller for the selected Puppet's height item in the shared
 * Height Adjustment wardrobe section (Echo group 额外身高_Luzi). The workspace
 * has one card: a value label, a 24-position number-line slider (integer index
 * 0..23; adjustment = -150 + index * 10 cm), an independent lock toggle and
 * one Reset button. Every slider position equips the matching Height Adjustment
 * wardrobe asset through the Puppet executor; the slider never changes the
 * lock. Lock, Reset, persistence, presence and mini-control sync use the
 * generic control-state path. The Puppet executor owns the real state.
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
    "sanitiseState", "normaliseState", "defaultState",
    "stepIndexToAdjustment", "adjustmentToStepIndex",
    "formatAdjustment", "sanitiseSnapshot"
  ];
  if (!SHARED || requiredShared.some(name => typeof SHARED[name] !== "function")) {
    console.error("[Puppet Client Puppet Size] Shared control helpers are unavailable.");
    return;
  }
  if (!UI || typeof UI.make !== "function" || typeof UI.card !== "function" ||
      typeof UI.toggle !== "function" || typeof UI.button !== "function" ||
      typeof UI.status !== "function" || typeof UI.createStyleNode !== "function") {
    console.error("[Puppet Client Puppet Size] Visual UI helpers are unavailable.");
    return;
  }

  const CONTROL_ID = typeof SHARED.CONTROL_ID === "string" && SHARED.CONTROL_ID
    ? SHARED.CONTROL_ID : "puppet-size";
  const COMMANDS = SHARED.COMMANDS && typeof SHARED.COMMANDS === "object" ? SHARED.COMMANDS : null;
  const COMMAND_SET = COMMANDS && typeof COMMANDS.set === "string" ? COMMANDS.set : "puppetSize.set";
  const COMMAND_CLEAR = COMMANDS && typeof COMMANDS.clear === "string" ? COMMANDS.clear : "puppetSize.clear";
  const COMMAND_GET = COMMANDS && typeof COMMANDS.get === "string" ? COMMANDS.get : "puppetSize.get";
  const rawCount = Number(SHARED.STEP_COUNT);
  const STEP_COUNT = Number.isFinite(rawCount) && rawCount > 1 ? Math.round(rawCount) : 24;
  const MIN_INDEX = 0;
  const MAX_INDEX = STEP_COUNT - 1;
  const rawMinCm = Number(SHARED.MIN_CM);
  const rawMaxCm = Number(SHARED.MAX_CM);
  const MIN_CM = Number.isFinite(rawMinCm) ? rawMinCm : -150;
  const MAX_CM = Number.isFinite(rawMaxCm) ? rawMaxCm : 80;
  const neutralIdx = SHARED.adjustmentToStepIndex(0);
  const NEUTRAL_INDEX = Number.isInteger(neutralIdx) ? neutralIdx : Math.round((0 - MIN_CM) / 10);
  const DEBOUNCE_MS = 120;
  const TITLE = typeof SHARED.TITLE === "string" && SHARED.TITLE ? SHARED.TITLE : "Puppet Size";
  const DESCRIPTION = "Adjust the Puppet's height by equipping the matching item in the shared Height Adjustment wardrobe section.";
  const KEYWORDS = [
    "size", "height", "height adjustment", "wardrobe", "tall", "short",
    "shrink", "grow", "scale", "appearance", "synchronized", "lock", "height lock"
  ];
  const SNAPSHOT_ONLY_KEYS = [
    "assetName", "equipped", "applied", "wornAssetName", "wornAdjustmentCm",
    "hasForeignItem", "assetsAvailable", "assetsReason", "supported",
    "hookActive", "applicationStatus"
  ];
  const KEYBOARD_KEYS = new Set([
    "ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "PageUp", "PageDown", "Home", "End"
  ]);
  const MIN_LABEL = SHARED.formatAdjustment(MIN_CM);
  const MAX_LABEL = SHARED.formatAdjustment(MAX_CM);

  // The one authoritative table is Shared.HEIGHT_ASSETS. Fail closed if it is
  // missing or inconsistent instead of inventing local labels or asset names.
  const HEIGHT_ASSETS = (() => {
    const source = SHARED.HEIGHT_ASSETS;
    if (!Array.isArray(source) || source.length !== STEP_COUNT) return null;
    const entries = [];
    const seen = new Set();
    for (const raw of source) {
      if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
      const index = raw.index;
      if (!Number.isInteger(index) || index < MIN_INDEX || index > MAX_INDEX || seen.has(index)) return null;
      const expectedCm = SHARED.stepIndexToAdjustment(index);
      if (expectedCm === null || raw.adjustmentCm !== expectedCm) return null;
      if (typeof raw.assetName !== "string" || !raw.assetName) return null;
      if (typeof raw.description !== "string" || !raw.description) return null;
      seen.add(index);
      entries.push(raw);
    }
    if (entries.length !== STEP_COUNT) return null;
    return entries.sort((a, b) => a.index - b.index);
  })();
  if (!HEIGHT_ASSETS) {
    console.error("[Puppet Client Puppet Size] Shared height asset table is invalid.");
    return;
  }
  const ASSET_BY_INDEX = new Map(HEIGHT_ASSETS.map(entry => [entry.index, entry]));

  function isPlainObject(value) {
    return !!value && typeof value === "object" && !Array.isArray(value);
  }

  function clone(value) {
    return value == null ? value : JSON.parse(JSON.stringify(value));
  }

  function hasStateFields(value) {
    return isPlainObject(value) &&
      (Object.prototype.hasOwnProperty.call(value, "adjustmentCm") ||
        Object.prototype.hasOwnProperty.call(value, "lockEnabled"));
  }

  function hasSnapshotFields(value) {
    if (!isPlainObject(value)) return false;
    for (const key of SNAPSHOT_ONLY_KEYS) {
      if (Object.prototype.hasOwnProperty.call(value, key)) return true;
    }
    return false;
  }

  function readSnapshot(raw) {
    if (!isPlainObject(raw)) return null;
    let snap = null;
    try { snap = SHARED.sanitiseSnapshot(raw); } catch (_) { snap = null; }
    if (!snap || typeof snap !== "object") return null;
    return snap;
  }

  function snapshotAvailability(snap) {
    if (!snap || typeof snap !== "object") return { unavailable: false, message: "" };
    const message = typeof snap.assetsReason === "string" && snap.assetsReason.trim()
      ? snap.assetsReason.trim() : "";
    if (snap.assetsAvailable === false) {
      return {
        unavailable: true,
        message: message || "Height Adjustment assets are unavailable on the Puppet."
      };
    }
    if (snap.supported === false || snap.applicationStatus === "unavailable") {
      return {
        unavailable: true,
        message: message || "Puppet Size is unavailable on the Puppet."
      };
    }
    return { unavailable: false, message: "" };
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
  }

  function setClassFlag(node, className, on) {
    if (!node) return;
    try {
      if (node.classList && typeof node.classList.add === "function" &&
          typeof node.classList.remove === "function") {
        if (on) node.classList.add(className);
        else node.classList.remove(className);
        return;
      }
    } catch (_) {}
    try {
      const names = String(node.className || "").split(/\s+/).filter(Boolean);
      const index = names.indexOf(className);
      if (on && index < 0) names.push(className);
      if (!on && index >= 0) names.splice(index, 1);
      node.className = names.join(" ");
    } catch (_) {}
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

  // Integer slider index (0..23) from a raw DOM value; fractional input snaps
  // to the nearest index and clamps to the ends. No intermediate values exist.
  function snapIndex(raw) {
    if (raw === "" || raw == null || typeof raw === "boolean") return null;
    const numeric = Number(raw);
    if (!Number.isFinite(numeric)) return null;
    const rounded = Math.round(numeric);
    return Math.max(MIN_INDEX, Math.min(MAX_INDEX, rounded));
  }

  function stateIndex(value) {
    const safe = SHARED.sanitiseState(value);
    const index = SHARED.adjustmentToStepIndex(safe.adjustmentCm);
    return Number.isInteger(index) ? index : NEUTRAL_INDEX;
  }

  function nextStateForIndex(index, lockEnabled) {
    const cm = SHARED.stepIndexToAdjustment(index);
    if (cm === null) return null;
    return SHARED.normaliseState({ adjustmentCm: cm, lockEnabled: lockEnabled === true });
  }

  function currentStateKey(value) {
    const normal = SHARED.normaliseState(value);
    const safe = normal || SHARED.sanitiseState(value);
    return String(safe.adjustmentCm) + "|" + (safe.lockEnabled === true ? "1" : "0");
  }

  function stateFromSnapshot(snap) {
    if (!snap || typeof snap !== "object") return null;
    return SHARED.normaliseState({ adjustmentCm: snap.adjustmentCm, lockEnabled: snap.lockEnabled });
  }

  function readMiniSource(api) {
    let source = null;
    try {
      const peer = api && api.peer;
      const metadata = peer && isPlainObject(peer.metadata) ? peer.metadata.puppetSize : null;
      if (hasStateFields(metadata)) source = metadata;
    } catch (_) { source = null; }
    if (!source) {
      try {
        const record = typeof api.getControlState === "function" ? api.getControlState() : null;
        if (record && record.status !== "failed" && hasStateFields(record.payload)) source = record.payload;
      } catch (_) { source = null; }
    }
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
    return SHARED.sanitiseState(source || SHARED.defaultState());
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
        return source ? SHARED.sanitiseState(source) : SHARED.defaultState();
      },
      normalise(state) {
        return SHARED.sanitiseState(state);
      },
      apply(api, nextState) {
        // Slider and lock are independent: the payload is authoritative and
        // never derives lock state from the selected value.
        const payload = SHARED.normaliseState(nextState);
        if (!payload) throw new Error("Puppet Size settings are invalid.");
        const currentNormal = SHARED.normaliseState(miniCurrentState(api));
        if (currentNormal && JSON.stringify(payload) === JSON.stringify(currentNormal)) {
          return clone(payload);
        }
        api.set("state", clone(payload));
        api.send(COMMAND_SET, clone(payload));
        return clone(payload);
      },
      controls: [
        {
          type: "range",
          label: "Height adjustment",
          min: MIN_INDEX,
          max: MAX_INDEX,
          step: 1,
          get(state) {
            const index = SHARED.adjustmentToStepIndex(SHARED.sanitiseState(state).adjustmentCm);
            return Number.isInteger(index) ? index : NEUTRAL_INDEX;
          },
          set(state, value) {
            const safe = SHARED.sanitiseState(state);
            const index = snapIndex(value);
            if (index === null) return safe;
            const next = nextStateForIndex(index, safe.lockEnabled === true);
            return next || safe;
          },
          format(index) {
            const snapped = snapIndex(index);
            const cm = snapped === null ? 0 : SHARED.stepIndexToAdjustment(snapped);
            return SHARED.formatAdjustment(cm === null ? 0 : cm);
          }
        },
        { type: "toggle", key: "lockEnabled", label: "Lock Them at That Height" },
        {
          type: "button",
          label: "Reset to 0 cm",
          variant: "ghost",
          onClick(api) {
            const defaults = SHARED.defaultState();
            try { api.set("state", clone(defaults)); } catch (_) {}
            try { api.publish(clone(defaults)); } catch (_) {}
            api.send(COMMAND_CLEAR, {});
          }
        }
      ]
    },

    mount(context, workspace) {
      const ctx = context && typeof context === "object" ? context : {};
      const miniShared = ROOT.PuppetClientMiniShared;

      let state = SHARED.defaultState();
      let confirmedState = SHARED.defaultState();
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
      let unavailableReason = "";
      let destroyed = false;

      const nodeListeners = [];
      const ticks = [];

      const root = UI.make("div", "pc-feature ve-feature pc-puppet-size");
      if (!root) return () => {};
      setAttr(root, "data-control-id", CONTROL_ID);

      const sharedStyle = UI.createStyleNode();
      if (sharedStyle) appendTo(root, sharedStyle);

      const localStyle = UI.make("style");
      if (localStyle) {
        localStyle.textContent = `
          .pc-puppet-size{--ps-thumb:16px;display:grid;gap:10px;min-width:0;color:var(--pc-text)}
          .pc-puppet-size .ps-panel{gap:12px;background:radial-gradient(120% 140% at 0% 0%,rgba(var(--pc-accent-rgb),.14),transparent 58%),linear-gradient(180deg,var(--pc-surface-2),var(--pc-surface-1));border-color:var(--pc-border-accent);box-shadow:inset 0 1px 0 var(--pc-highlight-strong),var(--pc-shadow-card)}
          .pc-puppet-size .ps-head{display:flex;align-items:baseline;justify-content:space-between;gap:10px;min-width:0}
          .pc-puppet-size .ps-title{font-size:11px;font-weight:700;letter-spacing:.08em;text-transform:uppercase;line-height:1.3;color:var(--pc-text-3)}
          .pc-puppet-size .ps-value{font-size:23px;font-weight:800;letter-spacing:-.02em;line-height:1.1;color:var(--pc-accent-soft);font-variant-numeric:tabular-nums;text-shadow:0 0 18px rgba(var(--pc-accent-rgb),.22);white-space:nowrap}
          .pc-puppet-size .ps-slider{display:grid;gap:3px;min-width:0}
          .pc-puppet-size .ps-track{position:relative;min-width:0;padding:6px 0 2px}
          .pc-puppet-size .ps-range{display:block;width:100%;min-width:0;height:20px;margin:0;padding:0;border:0;background:transparent;box-sizing:border-box;-webkit-appearance:none;appearance:none;accent-color:var(--pc-accent);cursor:pointer;touch-action:pan-y}
          .pc-puppet-size .ps-range:focus{outline:none}
          .pc-puppet-size .ps-range:focus-visible{outline:2px solid var(--pc-accent);outline-offset:3px;border-radius:99px}
          .pc-puppet-size .ps-range:disabled{cursor:not-allowed;opacity:.5}
          .pc-puppet-size .ps-range::-webkit-slider-runnable-track{height:4px;border-radius:99px;background:linear-gradient(90deg,rgba(var(--pc-accent-rgb),.6),rgba(var(--pc-soft-rgb),.24));box-shadow:inset 0 1px 2px rgba(var(--pc-ink-rgb),.65)}
          .pc-puppet-size .ps-range::-webkit-slider-thumb{-webkit-appearance:none;appearance:none;box-sizing:border-box;width:var(--ps-thumb);height:var(--ps-thumb);margin-top:calc((4px - var(--ps-thumb)) / 2);border:2px solid var(--pc-accent-soft);border-radius:50%;background:radial-gradient(circle at 35% 30%,#fff,var(--pc-accent-soft) 44%,var(--pc-accent));box-shadow:0 0 0 3px rgba(var(--pc-accent-rgb),.24),0 2px 6px rgba(var(--pc-ink-rgb),.65)}
          .pc-puppet-size .ps-range::-moz-range-track{height:4px;border:0;border-radius:99px;background:linear-gradient(90deg,rgba(var(--pc-accent-rgb),.6),rgba(var(--pc-soft-rgb),.24));box-shadow:inset 0 1px 2px rgba(var(--pc-ink-rgb),.65)}
          .pc-puppet-size .ps-range::-moz-range-thumb{box-sizing:border-box;width:var(--ps-thumb);height:var(--ps-thumb);border:2px solid var(--pc-accent-soft);border-radius:50%;background:radial-gradient(circle at 35% 30%,#fff,var(--pc-accent-soft) 44%,var(--pc-accent));box-shadow:0 0 0 3px rgba(var(--pc-accent-rgb),.24),0 2px 6px rgba(var(--pc-ink-rgb),.65)}
          .pc-puppet-size .ps-ticks{position:relative;height:16px;min-width:0}
          .pc-puppet-size .ps-tick{position:absolute;top:50%;display:flex;align-items:center;justify-content:center;width:10px;height:16px;margin:0;padding:0;border:0;border-radius:99px;background:transparent;transform:translate(-50%,-50%);cursor:pointer}
          .pc-puppet-size .ps-tick:disabled{cursor:not-allowed;opacity:.5}
          .pc-puppet-size .ps-tick:focus-visible{outline:2px solid var(--pc-accent);outline-offset:1px}
          .pc-puppet-size .ps-tick-dot{display:block;width:4px;height:4px;border-radius:50%;background:rgba(var(--pc-soft-rgb),.3);box-shadow:inset 0 1px 0 rgba(var(--pc-soft-rgb),.18);transition:width var(--pc-ease),height var(--pc-ease),background var(--pc-ease),box-shadow var(--pc-ease)}
          .pc-puppet-size .ps-tick:hover:not(:disabled) .ps-tick-dot{background:rgba(var(--pc-soft-rgb),.62)}
          .pc-puppet-size .ps-tick.is-active .ps-tick-dot{width:8px;height:8px;background:var(--pc-accent-soft);box-shadow:0 0 0 3px rgba(var(--pc-accent-rgb),.26),0 0 10px rgba(var(--pc-accent-rgb),.55)}
          .pc-puppet-size .ps-ends{display:flex;align-items:center;justify-content:space-between;gap:8px;min-width:0;margin-top:-2px}
          .pc-puppet-size .ps-end{font-size:10px;font-weight:600;letter-spacing:.01em;line-height:1.3;color:var(--pc-text-3);font-variant-numeric:tabular-nums}
          .pc-puppet-size .ps-lock-row{margin-top:1px}
          .pc-puppet-size .ps-footer{display:flex;align-items:center;justify-content:space-between;gap:10px;min-width:0;flex-wrap:wrap}
          .pc-puppet-size .ps-footer .ve-status{flex:1 1 160px;min-width:0;min-height:0;margin:0;font-size:10.5px;line-height:1.4}
          .pc-puppet-size .ps-footer .ve-status[hidden]{display:none!important}
          .pc-puppet-size .ps-reset{flex:0 0 auto;min-height:28px;padding:0 11px;font-size:11px}
          .pc-puppet-size .pc-button:focus-visible{outline:none;border-color:var(--pc-accent);box-shadow:var(--pc-ring)}
          @media(max-width:600px){.pc-puppet-size .ps-panel{padding:12px 13px}.pc-puppet-size .ps-value{font-size:21px}}
          @media(max-width:480px){.pc-puppet-size .ps-footer{align-items:stretch}.pc-puppet-size .ps-reset{width:100%}}
          @media(prefers-reduced-motion:reduce){.pc-puppet-size .ps-tick-dot{transition:none}}
          @media(forced-colors:active){.pc-puppet-size .ps-range:focus-visible,.pc-puppet-size .ps-tick:focus-visible,.pc-puppet-size .pc-button:focus-visible{outline:2px solid Highlight;outline-offset:2px}.pc-puppet-size .ps-tick.is-active .ps-tick-dot{background:Highlight}}
        `;
        appendTo(root, localStyle);
      }

      function addNodeListener(target, type, handler) {
        if (!target || typeof target.addEventListener !== "function") return;
        try { target.addEventListener(type, handler); } catch (_) { return; }
        nodeListeners.push({ target, type, handler });
      }

      function removeNodeListeners() {
        while (nodeListeners.length) {
          const entry = nodeListeners.pop();
          try { entry.target.removeEventListener(entry.type, entry.handler); } catch (_) {}
        }
      }

      // ---- Compact height panel --------------------------------------------
      const panel = UI.card({ className: "ps-panel" });

      const head = UI.make("div", "ps-head");
      const titleEl = UI.make("span", "ps-title", TITLE);
      const valueEl = UI.make("strong", "ps-value", SHARED.formatAdjustment(0));
      if (valueEl) {
        setAttr(valueEl, "data-pc-size-value", "");
        setAttr(valueEl, "aria-live", "polite");
      }
      appendTo(head, titleEl, valueEl);

      // ---- Number-line slider: integer index 0..23 --------------------------
      const sliderField = UI.make("div", "ps-slider");
      const track = UI.make("div", "ps-track");
      const sliderInput = UI.make("input", "ps-range");
      if (sliderInput) {
        sliderInput.type = "range";
        // The DOM value is the integer selection index. The displayed and
        // transmitted cm value is always -150 + index * 10.
        sliderInput.min = String(MIN_INDEX);
        sliderInput.max = String(MAX_INDEX);
        sliderInput.step = "1";
        const initialIndex = stateIndex(state);
        sliderInput.value = String(initialIndex);
        setAttr(sliderInput, "data-pc-size-slider", "");
        setAttr(sliderInput, "aria-label", "Height Adjustment item selection");
        setAttr(sliderInput, "aria-valuemin", String(MIN_INDEX));
        setAttr(sliderInput, "aria-valuemax", String(MAX_INDEX));
        setAttr(sliderInput, "aria-valuenow", String(initialIndex));
        setAttr(sliderInput, "aria-valuetext", SHARED.formatAdjustment(state.adjustmentCm));
      }
      appendTo(track, sliderInput);

      const tickStrip = UI.make("div", "ps-ticks");
      if (tickStrip) {
        setAttr(tickStrip, "role", "group");
        setAttr(tickStrip, "aria-label", "Height Adjustment steps");
      }
      for (let index = MIN_INDEX; index <= MAX_INDEX; index += 1) {
        const entry = ASSET_BY_INDEX.get(index);
        if (!entry) continue;
        const tick = UI.make("button", "ps-tick");
        if (!tick) continue;
        tick.type = "button";
        tick.tabIndex = -1;
        setAttr(tick, "tabindex", "-1");
        setAttr(tick, "data-pc-size-tick", "");
        setAttr(tick, "data-index", String(index));
        // Echo-style label for the tile at this height position.
        const label = entry.description;
        setAttr(tick, "aria-label", label);
        setAttr(tick, "title", label);
        setAttr(tick, "aria-pressed", "false");
        // Identical inset geometry to the 16px border-box native range thumb:
        // the thumb centre travels from 8px to (100% - 8px), matching these
        // ticks (both WebKit/Chromium and Firefox thumb pseudo-elements use
        // box-sizing:border-box with width var(--ps-thumb)).
        try {
          tick.style.left = "calc(var(--ps-thumb) / 2 + (100% - var(--ps-thumb)) * " +
            index + " / " + MAX_INDEX + ")";
        } catch (_) {}
        const dot = UI.make("span", "ps-tick-dot");
        setAttr(dot, "aria-hidden", "true");
        appendTo(tick, dot);
        addNodeListener(tick, "click", () => selectTick(index));
        ticks.push({ index, button: tick });
        appendTo(tickStrip, tick);
      }

      const ends = UI.make("div", "ps-ends");
      const minLabel = UI.make("span", "ps-end", MIN_LABEL);
      const maxLabel = UI.make("span", "ps-end", MAX_LABEL);
      setAttr(minLabel, "data-pc-size-min", "");
      setAttr(maxLabel, "data-pc-size-max", "");
      appendTo(ends, minLabel, maxLabel);
      appendTo(sliderField, track, tickStrip, ends);

      // ---- Independent lock toggle ------------------------------------------
      const lockToggle = UI.toggle({
        label: "Lock Them at That Height",
        checked: state.lockEnabled === true,
        ariaLabel: "Lock Them at That Height",
        onChange: handleLockChange
      });
      if (lockToggle && lockToggle.row) {
        try { lockToggle.row.classList.add("ps-lock-row"); } catch (_) {}
      }
      if (lockToggle && lockToggle.input) {
        setAttr(lockToggle.input, "data-pc-size-lock", "");
      }

      // ---- Footer: one small status line and compact Reset ------------------
      const footer = UI.make("div", "ps-footer");
      const statusCtl = UI.status();
      if (statusCtl && statusCtl.node) {
        setAttr(statusCtl.node, "data-pc-size-status", "");
        setHidden(statusCtl.node, true);
      }
      const resetButton = UI.button({
        label: "Reset",
        variant: "ghost",
        title: "Equip the 0 cm Height Adjustment item and turn the lock off.",
        onClick: resetSize
      });
      if (resetButton) {
        try { resetButton.classList.add("ps-reset"); } catch (_) {}
        setAttr(resetButton, "data-pc-size-reset", "");
        setAttr(resetButton, "aria-label", "Reset Puppet Size to 0 cm and unlock the Height Adjustment item");
      }
      appendTo(footer, statusCtl && statusCtl.node, resetButton);

      appendTo(panel.body, head, sliderField, lockToggle && lockToggle.row, footer);
      appendTo(root, panel.section);

      // ---- State helpers ----------------------------------------------------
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
        setHidden(statusCtl && statusCtl.node, !text);
      }

      function currentAvailability() {
        const snapAvail = snapshotAvailability(snapshot);
        if (snapAvail.unavailable) return snapAvail;
        if (unavailableReason) return { unavailable: true, message: unavailableReason };
        return { unavailable: false, message: "" };
      }

      function isUnavailable() {
        return currentAvailability().unavailable === true;
      }

      function baseStatusText() {
        if (!selectedId) return "Choose a Puppet.";
        if (!selectedBonded) return "Tether not verified. Changes stay saved locally.";
        const avail = currentAvailability();
        if (avail.unavailable) return avail.message;
        if (snapshot && snapshot.assetsAvailable !== false && snapshot.supported !== false &&
            !pendingRequest && !debounceHandle) {
          if (snapshot.hasForeignItem === true && snapshot.equipped !== true) {
            // Non-blocking note: another item (for example Echo's utility item)
            // is in the shared Height Adjustment slot. Selecting a height or
            // Reset replaces it.
            return "Another item is equipped in the Height Adjustment slot.";
          }
          if (snapshot.equipped === false) {
            if (snapshot.adjustmentCm !== 0) {
              return "Selected height item is not equipped.";
            }
            // Neutral, unlocked and no item worn: keep the panel clean; the
            // 0 cm value and the neutral slider position already say it.
            if (snapshot.lockEnabled === true || snapshot.wornAssetName) {
              return "No height item equipped \u2014 native height.";
            }
          }
        }
        return "";
      }

      function applyingStatusText() {
        return "Applying\u2026";
      }

      function paintDisabled() {
        const avail = currentAvailability();
        const offline = !selectedId || !selectedBonded;
        const off = offline || avail.unavailable === true;
        if (sliderInput) {
          sliderInput.disabled = off;
          setAttr(sliderInput, "aria-disabled", off ? "true" : "false");
        }
        for (const entry of ticks) {
          if (entry.button.disabled !== off) entry.button.disabled = off;
        }
        if (lockToggle && typeof lockToggle.setDisabled === "function") {
          try { lockToggle.setDisabled(off); } catch (_) {}
        }
        if (resetButton) {
          // Reset also works as a cleanup path while assets are unavailable:
          // the executor falls back to removing only a recognised height item
          // and leaves other shared-group items (for example Echo's) untouched.
          resetButton.disabled = offline;
        }
      }

      function paintValueAndLock() {
        const activeIndex = stateIndex(state);
        const locked = state.lockEnabled === true;
        const formatted = SHARED.formatAdjustment(state.adjustmentCm);
        setText(valueEl, formatted);
        if (sliderInput) {
          const expected = String(activeIndex);
          if (String(sliderInput.value) !== expected) sliderInput.value = expected;
          setAttr(sliderInput, "aria-valuenow", expected);
          setAttr(sliderInput, "aria-valuetext", formatted);
        }
        for (const entry of ticks) {
          const active = entry.index === activeIndex;
          setClassFlag(entry.button, "is-active", active);
          setAttr(entry.button, "aria-pressed", active ? "true" : "false");
        }
        if (lockToggle && lockToggle.input) {
          if ((lockToggle.input.checked === true) !== locked) lockToggle.input.checked = locked;
        }
        setAttr(root, "data-locked", locked ? "true" : "false");
      }

      function syncUI() {
        paintValueAndLock();
        paintDisabled();
      }

      // ---- Persistence and connection status --------------------------------
      function updateAvailability(p) {
        selectedId = p && p.id != null ? String(p.id) : null;
        selectedBonded = !!(p && p.bonded === true);
        if (!selectedBonded) clearDebounce();
        paintDisabled();
      }

      function saveLocal() {
        if (!selectedId) return;
        let autoPublished = false;
        try {
          if (typeof ctx.setSetting === "function") {
            ctx.setSetting("state", clone(state), selectedId);
            autoPublished = typeof ctx.publishControlChange === "function";
          }
        } catch (_) { autoPublished = false; }
        if (autoPublished) return;
        try {
          if (miniShared && typeof miniShared.publish === "function") {
            miniShared.publish(CONTROL_ID, String(selectedId), "workspace", clone(state));
          }
        } catch (_) {}
      }

      function refreshStatusForConnection() {
        if (destroyed) return;
        const p = typeof ctx.getSelectedParticipant === "function" ? ctx.getSelectedParticipant() : null;
        if (!p) { setStatus("Choose a Puppet.", "neutral"); return; }
        if (p.bonded !== true) {
          setStatus("Tether not verified. Changes stay saved locally.", "pending");
          return;
        }
        const avail = currentAvailability();
        if (avail.unavailable) { setStatus(avail.message, "error"); return; }
        if (pendingRequest) { setStatus(applyingStatusText(), "pending"); return; }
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
          setStatus("Saved locally \u2014 waiting for Puppet confirmation.", "pending");
          return;
        }
        setStatus(baseStatusText(), "neutral");
      }

      function sendState(options) {
        if (destroyed) return false;
        const force = !!(options && options.force === true);
        const p = typeof ctx.getSelectedParticipant === "function" ? ctx.getSelectedParticipant() : null;
        if (!p || p.bonded !== true) { refreshStatusForConnection(); return false; }
        const avail = currentAvailability();
        if (avail.unavailable && !force) { refreshStatusForConnection(); return false; }
        const payload = SHARED.normaliseState(state);
        if (!payload) {
          setStatus("Puppet Size settings are invalid. Check the value and try again.", "error");
          return false;
        }
        if (typeof ctx.sendCommand !== "function") {
          setStatus("Could not send Puppet Size settings: transport unavailable.", "error");
          return false;
        }
        const peerId = String(p.id);
        const key = currentStateKey(payload);
        if (pendingRequest && pendingRequest.peerId === peerId && pendingRequest.sentKey === key) {
          return true;
        }
        if (!pendingRequest && confirmedPeerId === peerId && confirmedStateKey === key) {
          setStatus(baseStatusText(), "neutral");
          return true;
        }
        try {
          const requestId = ctx.sendCommand(COMMAND_SET, clone(payload), p.id);
          pendingRequest = {
            requestId: requestId == null ? null : String(requestId),
            peerId,
            sentKey: key,
            payload: clone(payload),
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

      function sendClear() {
        if (destroyed) return false;
        const p = typeof ctx.getSelectedParticipant === "function" ? ctx.getSelectedParticipant() : null;
        if (!p || p.bonded !== true) { refreshStatusForConnection(); return false; }
        const payload = SHARED.defaultState();
        const peerId = String(p.id);
        const key = currentStateKey(payload);
        if (pendingRequest && pendingRequest.peerId === peerId &&
            pendingRequest.command === COMMAND_CLEAR && pendingRequest.sentKey === key) {
          return true;
        }
        if (typeof ctx.sendCommand !== "function") {
          setStatus("Could not reset Puppet Size: transport unavailable.", "error");
          return false;
        }
        try {
          const requestId = ctx.sendCommand(COMMAND_CLEAR, {}, p.id);
          pendingRequest = {
            requestId: requestId == null ? null : String(requestId),
            peerId,
            sentKey: key,
            payload: clone(payload),
            command: COMMAND_CLEAR
          };
          setStatus(applyingStatusText(), "pending");
          return true;
        } catch (error) {
          pendingRequest = null;
          confirmedPeerId = null;
          confirmedStateKey = null;
          setStatus("Could not reset Puppet Size: " +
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
        if (destroyed || !selectedId || !selectedBonded) return;
        // One authoritative get per selection/connection/open so reopened
        // panels always refresh from the Puppet.
        const transitionKey = String(selectedId) + "|bonded";
        if (getRequestedFor === transitionKey) return;
        getRequestedFor = transitionKey;
        if (typeof ctx.sendCommand !== "function") return;
        try {
          const requestId = ctx.sendCommand(COMMAND_GET, {}, selectedId);
          getRequestId = requestId == null ? null : String(requestId);
          getRequestPeer = String(selectedId);
        } catch (_) {
          getRequestId = null;
          getRequestPeer = null;
        }
      }

      function applyPresenceSnapshot(raw) {
        const snap = readSnapshot(raw);
        if (!snap) return;
        snapshot = snap;
        unavailableReason = "";
        if (!pendingRequest && !debounceHandle && !savedRecordPending()) {
          const next = stateFromSnapshot(snap);
          if (next) {
            const nextKey = currentStateKey(next);
            const previousKey = currentStateKey(state);
            const changed = nextKey !== previousKey;
            state = next;
            confirmedState = clone(next);
            confirmedPeerId = selectedId;
            confirmedStateKey = nextKey;
            if (changed) saveLocal();
            syncUI();
            refreshStatusForConnection();
            return;
          }
        }
        syncUI();
        refreshStatusForConnection();
      }

      function adoptResultState(result) {
        const next = SHARED.normaliseState({
          adjustmentCm: result && result.adjustmentCm,
          lockEnabled: result && result.lockEnabled
        });
        if (!next) return false;
        if (pendingRequest || debounceHandle || savedRecordPending()) return false;
        const changed = currentStateKey(next) !== currentStateKey(state);
        state = next;
        confirmedState = clone(next);
        confirmedPeerId = selectedId;
        confirmedStateKey = currentStateKey(next);
        if (changed) saveLocal();
        return true;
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
              const nextSnap = readSnapshot(result);
              if (nextSnap) {
                snapshot = nextSnap;
                unavailableReason = "";
                adoptResultState(nextSnap);
                syncUI();
                refreshStatusForConnection();
              }
            } else {
              if (adoptResultState(result)) {
                syncUI();
                refreshStatusForConnection();
              }
            }
          }
          getRequestId = null;
          getRequestPeer = null;
          return;
        }
        getRequestId = null;
        getRequestPeer = null;
        if (status === "timeout" || status === "error" || status === "unsupported") {
          if (status === "unsupported" || status === "error") {
            const detail = message.error && message.error.message
              ? message.error.message
              : (status === "unsupported" ? "Puppet Size is unavailable on the Puppet." : "Could not read Puppet Size.");
            if (status === "unsupported") unavailableReason = detail;
            syncUI();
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
        if (command !== COMMAND_SET && command !== COMMAND_CLEAR) return;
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
              const nextSnap = readSnapshot(result);
              if (nextSnap) {
                snapshot = nextSnap;
                confirmed = stateFromSnapshot(nextSnap);
              }
            } else if (hasStateFields(result)) {
              confirmed = SHARED.normaliseState({
                adjustmentCm: result.adjustmentCm,
                lockEnabled: result.lockEnabled
              });
            }
          }
          if (!confirmed && sent && sent.payload) confirmed = SHARED.normaliseState(sent.payload);
          if (confirmed) {
            confirmedState = clone(confirmed);
            confirmedPeerId = fromId;
            confirmedStateKey = currentStateKey(confirmed);
          }
          unavailableReason = "";
          const localKey = currentStateKey(state);
          if (confirmed && sent && localKey === sent.sentKey) {
            const confirmedKey = currentStateKey(confirmed);
            const changed = confirmedKey !== localKey;
            state = confirmed;
            if (changed) saveLocal();
            syncUI();
            refreshStatusForConnection();
          } else {
            // A newer local selection exists; never let an older reply
            // overwrite it. Its own debounce/request will settle the result.
            syncUI();
            if (!debounceHandle) refreshStatusForConnection();
          }
          return;
        }
        if (status === "queued" || status === "pending") {
          setStatus("Saved locally \u2014 waiting for Puppet confirmation.", "pending");
          return;
        }
        if (status === "timeout") {
          setStatus("Saved locally \u2014 no confirmation yet. The last confirmed state is unchanged.", "pending");
          return;
        }

        const sent = pendingRequest;
        pendingRequest = null;
        const localKey = currentStateKey(state);
        if (sent && localKey !== sent.sentKey) {
          // The failed request is older than the current selected intent.
          syncUI();
          if (debounceHandle) {
            setStatus(applyingStatusText(), "pending");
          } else if (selectedBonded && !isUnavailable()) {
            setStatus("Last change failed; applying newest selection.", "pending");
            if (!sendState()) refreshStatusForConnection();
          } else {
            refreshStatusForConnection();
          }
          return;
        }

        state = clone(confirmedState);
        confirmedPeerId = fromId;
        confirmedStateKey = currentStateKey(state);
        saveLocal();
        syncUI();
        const errorText = message.error && message.error.message
          ? message.error.message : (status || "unknown error");
        setStatus("Could not apply Puppet Size: " + errorText, "error");
      }

      // ---- User actions ------------------------------------------------------
      function handleSliderInput(rawValue) {
        if (destroyed) return;
        if (!selectedId || !selectedBonded || isUnavailable()) { syncUI(); return; }
        const index = snapIndex(rawValue);
        if (index === null) { syncUI(); return; }
        const next = nextStateForIndex(index, state.lockEnabled === true);
        if (!next) { syncUI(); return; }
        if (currentStateKey(next) === currentStateKey(state)) {
          if (sliderInput && String(sliderInput.value) !== String(index)) {
            sliderInput.value = String(index);
          }
          return;
        }
        state = next;
        syncUI();
        saveLocal();
        setStatus(applyingStatusText(), "pending");
        scheduleDebounce();
      }

      function commitSliderValue(rawValue) {
        if (destroyed) return;
        if (!selectedId || !selectedBonded || isUnavailable()) {
          syncUI();
          refreshStatusForConnection();
          return;
        }
        const index = snapIndex(rawValue);
        if (index === null) { syncUI(); refreshStatusForConnection(); return; }
        clearDebounce();
        const next = nextStateForIndex(index, state.lockEnabled === true);
        if (!next) { syncUI(); refreshStatusForConnection(); return; }
        if (currentStateKey(next) !== currentStateKey(state)) {
          state = next;
          saveLocal();
        }
        syncUI();
        setStatus(applyingStatusText(), "pending");
        if (!sendState()) refreshStatusForConnection();
        else paintDisabled();
      }

      function selectTick(index) {
        if (destroyed || !sliderInput) return;
        if (sliderInput.disabled) return;
        const snapped = snapIndex(index);
        if (snapped === null) return;
        if (String(sliderInput.value) !== String(snapped)) sliderInput.value = String(snapped);
        commitSliderValue(snapped);
      }

      function applyImmediate(next) {
        if (destroyed) return;
        const normal = SHARED.normaliseState(next);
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
        if (!selectedId || !selectedBonded || isUnavailable()) {
          refreshStatusForConnection();
          return;
        }
        setStatus(applyingStatusText(), "pending");
        if (!sendState()) refreshStatusForConnection();
        else paintDisabled();
      }

      function handleLockChange(checked) {
        if (destroyed) return;
        if (isUnavailable()) { syncUI(); return; }
        const current = SHARED.sanitiseState(state);
        const next = SHARED.normaliseState({
          adjustmentCm: current.adjustmentCm,
          lockEnabled: checked === true
        });
        if (!next) { syncUI(); return; }
        applyImmediate(next);
      }

      function resetSize() {
        if (destroyed) return;
        // Reset equips the neutral 0 cm item and unlocks through clear().
        clearDebounce();
        state = SHARED.defaultState();
        syncUI();
        saveLocal();
        paintDisabled();
        if (!selectedId || !selectedBonded) {
          refreshStatusForConnection();
          return;
        }
        setStatus(applyingStatusText(), "pending");
        if (!sendClear()) refreshStatusForConnection();
        else paintDisabled();
      }

      function onSliderInputEvent() {
        if (destroyed || !sliderInput) return;
        handleSliderInput(sliderInput.value);
      }

      function onSliderChangeEvent() {
        if (destroyed || !sliderInput) return;
        commitSliderValue(sliderInput.value);
      }

      function onSliderKeyDown(event) {
        if (destroyed || !sliderInput || !event) return;
        if (sliderInput.disabled) return;
        const key = event.key;
        if (!KEYBOARD_KEYS.has(key)) return;
        if (typeof event.preventDefault === "function") event.preventDefault();
        const currentRaw = snapIndex(sliderInput.value);
        const base = currentRaw === null ? stateIndex(state) : currentRaw;
        let next = null;
        if (key === "ArrowLeft" || key === "ArrowDown") next = base - 1;
        else if (key === "ArrowRight" || key === "ArrowUp") next = base + 1;
        else if (key === "PageDown") next = base - 5;
        else if (key === "PageUp") next = base + 5;
        else if (key === "Home") next = MIN_INDEX;
        else if (key === "End") next = MAX_INDEX;
        if (next === null) return;
        next = Math.max(MIN_INDEX, Math.min(MAX_INDEX, next));
        if (String(sliderInput.value) !== String(next)) sliderInput.value = String(next);
        commitSliderValue(next);
      }

      addNodeListener(sliderInput, "input", onSliderInputEvent);
      addNodeListener(sliderInput, "change", onSliderChangeEvent);
      addNodeListener(sliderInput, "keydown", onSliderKeyDown);

      // ---- Loading, subscriptions and lifecycle ------------------------------
      function load(p) {
        if (destroyed) return;
        clearDebounce();
        pendingRequest = null;
        confirmedPeerId = null;
        confirmedStateKey = null;
        getRequestId = null;
        getRequestPeer = null;
        getRequestedFor = null;
        unavailableReason = "";
        snapshot = null;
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
        state = SHARED.sanitiseState(source || SHARED.defaultState());

        let parsedSnap = null;
        if (p && isPlainObject(p.metadata)) {
          parsedSnap = readSnapshot(p.metadata.puppetSize);
        }
        if (parsedSnap) {
          snapshot = parsedSnap;
          const recordPending = !!(record && record.status === "pending");
          const recordFailed = !!(record && record.status === "failed");
          const fromSnapshot = stateFromSnapshot(parsedSnap);
          const snapshotHasState = parsedSnap.adjustmentCm !== 0 ||
            parsedSnap.lockEnabled === true || parsedSnap.applied === true ||
            parsedSnap.equipped === true;
          if (!recordPending && fromSnapshot && (recordFailed || !source || snapshotHasState)) {
            state = fromSnapshot;
          }
        }
        confirmedState = clone(state);
        if (selectedId) {
          confirmedPeerId = selectedId;
          confirmedStateKey = currentStateKey(state);
        }

        updateAvailability(p);
        syncUI();

        if (!p) { setStatus("Choose a Puppet.", "neutral"); return; }
        if (!selectedBonded) {
          setStatus("Tether not verified. Changes stay saved locally.", "pending");
          return;
        }
        if (isUnavailable()) {
          setStatus(currentAvailability().message, "error");
          ensureSnapshot();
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
            if (isPlainObject(p.metadata)) parsed = readSnapshot(p.metadata.puppetSize);
            if (parsed) applyPresenceSnapshot(parsed);
            if (!wasBonded && selectedBonded) {
              if (!snapshot) {
                getRequestedFor = null;
                ensureSnapshot();
              }
              if (!pendingRequest) refreshStatusForConnection();
            }
            if (!selectedBonded) {
              getRequestedFor = null;
              getRequestId = null;
              getRequestPeer = null;
              refreshStatusForConnection();
            } else if (isUnavailable()) {
              refreshStatusForConnection();
              ensureSnapshot();
            } else if (!snapshot) {
              ensureSnapshot();
            }
            syncUI();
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
            state = SHARED.sanitiseState(event.state);
            confirmedState = clone(state);
            confirmedPeerId = selectedId;
            confirmedStateKey = currentStateKey(state);
            syncUI();
            saveLocal();
            if (selectedBonded) setStatus("Updated from pinned controls.", "neutral");
            else refreshStatusForConnection();
          })
        : null;

      try {
        if (typeof workspace.appendChild === "function") workspace.appendChild(root);
        else if (typeof workspace.append === "function") workspace.append(root);
      } catch (_) {}

      load(typeof ctx.getSelectedParticipant === "function" ? ctx.getSelectedParticipant() : null);

      return () => {
        if (destroyed) return;
        if (debounceHandle) commitSliderValue(sliderInput ? sliderInput.value : stateIndex(state));
        clearDebounce();
        try { saveLocal(); } catch (_) {}
        destroyed = true;
        pendingRequest = null;
        removeNodeListeners();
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
