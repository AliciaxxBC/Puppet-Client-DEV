/* Puppet Client Puppet Size control workspace.
 * Compact controller for the selected Puppet's visual size. The workspace keeps
 * one authoritative selected state, separates immediate UI intent from the
 * coalesced command that is sent to the Puppet, and never infers lock state
 * from the slider value. Lock, reset, persistence, presence and mini-control
 * sync use the generic control-state path. Only this file owns the workspace
 * and pinned mini definition; the Puppet executor enforces the result.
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
    "defaults", "sanitise", "normalise", "clone",
    "computeSize", "sanitiseSnapshot", "formatAdjustment", "formatHeight", "formatScale",
    "stepIndexToAdjustment", "adjustmentToStepIndex", "snapStepIndex",
    "effectiveHeightCm"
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
  const rawMin = Number(SHARED.MIN_CM);
  const rawMax = Number(SHARED.MAX_CM);
  const rawStep = Number(SHARED.STEP_CM);
  const MIN_CM = Number.isFinite(rawMin) ? rawMin : -150;
  const MAX_CM = Number.isFinite(rawMax) ? rawMax : 80;
  const STEP_CM = Number.isFinite(rawStep) && rawStep > 0 ? rawStep : 10;
  const rawCount = Number(SHARED.STEP_COUNT);
  const STEP_COUNT = Number.isFinite(rawCount) && rawCount > 1 ? Math.round(rawCount) : 24;
  const MIN_INDEX = 0;
  const MAX_INDEX = STEP_COUNT - 1;
  const DEBOUNCE_MS = 120;
  const TITLE = "Puppet Size";
  const DESCRIPTION = "Adjust the Puppet's size through synchronized appearance height, independently of their normal height.";
  const KEYWORDS = [
    "size", "height", "tall", "short", "shrink", "grow", "scale",
    "appearance", "synchronized", "lock", "height lock"
  ];
  const SNAPSHOT_KEYS = [
    "nativeHeightRatio", "nativeHeightAsset", "nativeHeightCm", "nativeHeightExact",
    "targetRatio", "effectiveRatio", "effectiveHeightCm", "effectiveScale",
    "forceFullHeight", "hookActive", "supported", "clamped", "assetName",
    "assetsAvailable", "applicationStatus"
  ];
  const OPTIONAL_SNAPSHOT_KEYS = [
    "assetsReason", "assetsMode", "localItem",
    "applied", "appliedRatio", "appliedAdjustmentCm", "appliedHeightCm",
    "applicationStatus", "lastApplicationError", "synchronised", "pending",
    "clampedAtMax", "clampedAtMin"
  ];
  const KEYBOARD_KEYS = new Set([
    "ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "PageUp", "PageDown", "Home", "End"
  ]);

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
    if (Array.isArray(value.capabilities)) return true;
    return false;
  }

  function readSnapshot(raw) {
    if (!raw || typeof raw !== "object") return null;
    const snap = SHARED.sanitiseSnapshot(raw);
    if (!snap) return null;
    for (const key of OPTIONAL_SNAPSHOT_KEYS) {
      if (Object.prototype.hasOwnProperty.call(raw, key)) snap[key] = raw[key];
    }
    if (Array.isArray(raw.capabilities)) snap.capabilities = raw.capabilities.slice();
    return snap;
  }

  function snapshotAvailability(snap) {
    if (!snap || typeof snap !== "object") return { unavailable: false, message: "" };
    const message = typeof snap.assetsReason === "string" && snap.assetsReason.trim()
      ? snap.assetsReason.trim() : "";
    if (snap.assetsAvailable === false || snap.applicationStatus === "unavailable") {
      return {
        unavailable: true,
        message: message || "Puppet Size height assets are unavailable on the Puppet."
      };
    }
    if (snap.supported === false) {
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
        // The slider and the lock are independent in the mini too: the
        // incoming payload is authoritative and never derives lock from zero.
        const payload = SHARED.normalise(nextState);
        if (!payload) throw new Error("Puppet Size settings are invalid.");
        const currentNormal = SHARED.normalise(miniCurrentState(api));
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
          label: "Size adjustment",
          min: MIN_INDEX,
          max: MAX_INDEX,
          step: 1,
          get(state) {
            const index = SHARED.adjustmentToStepIndex(SHARED.sanitise(state).adjustmentCm);
            return index === null ? SHARED.adjustmentToStepIndex(0) : index;
          },
          set(state, value) {
            const index = SHARED.snapStepIndex(Number(value));
            const cm = index === null ? null : SHARED.stepIndexToAdjustment(index);
            return SHARED.withAdjustment(state, cm);
          },
          format(index) {
            const snapped = SHARED.snapStepIndex(Number(index));
            const cm = snapped === null ? 0 : SHARED.stepIndexToAdjustment(snapped);
            return SHARED.formatAdjustment(cm);
          }
        },
        { type: "toggle", key: "lockEnabled", label: "Lock Them at That Height" },
        {
          type: "button",
          label: "Reset to 0 cm",
          variant: "ghost",
          onClick(api) {
            const defaults = SHARED.defaults();
            try { api.set("state", SHARED.clone(defaults)); } catch (_) {}
            try { api.publish(SHARED.clone(defaults)); } catch (_) {}
            api.send(COMMAND_CLEAR, {});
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
      let unavailableReason = "";
      let dragState = null;
      let destroyed = false;

      const sliderListeners = [];
      const globalListeners = [];

      const root = UI.make("div", "pc-feature ve-feature pc-puppet-size");
      if (!root) return () => {};
      setAttr(root, "data-control-id", CONTROL_ID);

      const sharedStyle = UI.createStyleNode();
      if (sharedStyle) appendTo(root, sharedStyle);

      const localStyle = UI.make("style");
      if (localStyle) {
        localStyle.textContent = `
          .pc-puppet-size{display:grid;gap:10px;min-width:0;color:var(--pc-text)}
          .pc-puppet-size .ps-panel{gap:11px;background:radial-gradient(120% 140% at 0% 0%,rgba(var(--pc-accent-rgb),.14),transparent 58%),linear-gradient(180deg,var(--pc-surface-2),var(--pc-surface-1));border-color:var(--pc-border-accent);box-shadow:inset 0 1px 0 var(--pc-highlight-strong),var(--pc-shadow-card)}
          .pc-puppet-size .ps-heights{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:9px;min-width:0}
          .pc-puppet-size .ps-height{display:grid;gap:3px;align-content:start;min-width:0;padding:10px 11px;border:1px solid var(--pc-border);border-radius:var(--pc-radius-sm);background:linear-gradient(180deg,var(--pc-surface-1),var(--pc-well));box-shadow:inset 0 1px 0 var(--pc-highlight),inset 0 -1px 0 rgba(var(--pc-ink-rgb),.16);transition:border-color var(--pc-ease),box-shadow var(--pc-ease)}
          .pc-puppet-size .ps-height--effective{border-color:var(--pc-border-accent);background:radial-gradient(130% 140% at 0% 0%,rgba(var(--pc-accent-rgb),.14),transparent 62%),linear-gradient(180deg,var(--pc-surface-2),var(--pc-surface-1))}
          .pc-puppet-size .ps-height--effective.ps-height--active{border-color:var(--pc-accent-hover);box-shadow:inset 3px 0 0 var(--pc-accent),inset 0 1px 0 var(--pc-highlight-strong)}
          .pc-puppet-size .ps-height-label{font-size:9.5px;font-weight:700;letter-spacing:.08em;text-transform:uppercase;line-height:1.3;color:var(--pc-text-3)}
          .pc-puppet-size .ps-height-value{font-size:19px;font-weight:800;letter-spacing:-.02em;line-height:1.15;color:var(--pc-text);font-variant-numeric:tabular-nums;overflow-wrap:anywhere}
          .pc-puppet-size .ps-height--effective .ps-height-value{color:var(--pc-accent-soft);text-shadow:0 0 18px rgba(var(--pc-accent-rgb),.22)}
          .pc-puppet-size .ps-height-state{min-height:12px;font-size:10px;font-weight:600;line-height:1.25;color:var(--pc-text-2);overflow-wrap:anywhere}
          .pc-puppet-size .ps-baseline,.pc-puppet-size .ps-limit{margin:0;font-size:10.5px;line-height:1.4;color:var(--pc-text-2);overflow-wrap:anywhere}
          .pc-puppet-size .ps-limit{padding:6px 9px;border:1px solid var(--pc-border-accent);border-radius:var(--pc-radius-sm);background:var(--pc-well-bg)}
          .pc-puppet-size .ps-baseline{padding-left:8px;border-left:2px solid var(--pc-border-strong)}
          .pc-puppet-size .ps-baseline[hidden],.pc-puppet-size .ps-limit[hidden]{display:none!important}
          .pc-puppet-size .ps-adjust{display:grid;gap:7px;min-width:0}
          .pc-puppet-size .ps-adjust-head{display:flex;align-items:baseline;justify-content:space-between;gap:10px;min-width:0}
          .pc-puppet-size .ps-label{font-size:11.5px;font-weight:700;letter-spacing:.01em;line-height:1.35;color:var(--pc-text-2)}
          .pc-puppet-size .ps-adjust-value{font-size:13px;font-weight:800;line-height:1.2;color:var(--pc-accent-soft);font-variant-numeric:tabular-nums;white-space:nowrap}
          .pc-puppet-size .ps-range{width:100%;min-width:0;height:22px;margin:0;padding:0;accent-color:var(--pc-accent);cursor:pointer;touch-action:pan-y}
          .pc-puppet-size .ps-range:disabled{cursor:not-allowed;opacity:.55}
          .pc-puppet-size .ps-range:focus-visible{outline:2px solid var(--pc-accent);outline-offset:2px}
          .pc-puppet-size .ps-lock-row{padding:9px 11px;min-height:0}
          .pc-puppet-size .ps-footer{display:flex;align-items:center;justify-content:space-between;gap:10px;min-width:0;flex-wrap:wrap}
          .pc-puppet-size .ps-footer .ve-status{flex:1 1 170px;min-width:0;min-height:16px;margin:0;font-size:10.5px;line-height:1.4}
          .pc-puppet-size .ps-reset{flex:0 0 auto;min-height:28px;padding:0 11px;font-size:11px}
          .pc-puppet-size .pc-button:focus-visible{outline:none;border-color:var(--pc-accent);box-shadow:var(--pc-ring)}
          @media(max-width:600px){
            .pc-puppet-size .ps-panel{padding:12px 13px}
            .pc-puppet-size .ps-height-value{font-size:17px}
          }
          @media(max-width:480px){
            .pc-puppet-size .ps-heights{gap:7px}
            .pc-puppet-size .ps-height{padding:9px 9px}
            .pc-puppet-size .ps-height-value{font-size:16px}
            .pc-puppet-size .ps-footer{align-items:stretch}
            .pc-puppet-size .ps-reset{width:100%}
          }
          @media(prefers-reduced-motion:reduce){
            .pc-puppet-size .ps-height{transition:none}
          }
          @media(forced-colors:active){
            .pc-puppet-size .ps-height--effective.ps-height--active{border-color:Highlight}
            .pc-puppet-size .ps-range:focus-visible{outline:2px solid Highlight;outline-offset:2px}
            .pc-puppet-size .pc-button:focus-visible{outline:2px solid Highlight;outline-offset:2px}
          }
        `;
        appendTo(root, localStyle);
      }

      function addNodeListener(target, type, handler) {
        if (!target || typeof target.addEventListener !== "function") return;
        try { target.addEventListener(type, handler); } catch (_) { return; }
        sliderListeners.push({ target, type, handler });
      }

      function addGlobalListener(target, type, handler) {
        if (!target || typeof target.addEventListener !== "function") return;
        try { target.addEventListener(type, handler); } catch (_) { return; }
        globalListeners.push({ target, type, handler });
      }

      function removeGlobalListeners() {
        while (globalListeners.length) {
          const item = globalListeners.pop();
          try { item.target.removeEventListener(item.type, item.handler); } catch (_) {}
        }
      }

      function removeSliderListeners() {
        while (sliderListeners.length) {
          const item = sliderListeners.pop();
          try { item.target.removeEventListener(item.type, item.handler); } catch (_) {}
        }
      }

      // ---- Compact height panel --------------------------------------------
      const panel = UI.card({ className: "ps-panel" });

      const heights = UI.make("div", "ps-heights");
      const nativeTile = UI.make("div", "ps-height");
      const nativeLabel = UI.make("span", "ps-height-label", "Native BC Height");
      const nativeValue = UI.make("strong", "ps-height-value", "Waiting for Puppet…");
      setAttr(nativeValue, "data-pc-size-native", "");
      appendTo(nativeTile, nativeLabel, nativeValue);

      const effectiveTile = UI.make("div", "ps-height ps-height--effective");
      const effectiveLabel = UI.make("span", "ps-height-label", "Effective Height");
      try {
        effectiveLabel.title = "Effective height scales proportionally with BC HeightRatio from the native baseline; derived centimetres are approximate.";
      } catch (_) {}
      const effectiveValue = UI.make("strong", "ps-height-value", "Waiting for Puppet…");
      setAttr(effectiveValue, "data-pc-size-effective", "");
      const effectiveState = UI.make("span", "ps-height-state", "");
      setAttr(effectiveState, "data-pc-size-effective-state", "");
      appendTo(effectiveTile, effectiveLabel, effectiveValue, effectiveState);
      appendTo(heights, nativeTile, effectiveTile);

      const baselineNote = UI.make("p", "ps-baseline", "Full height is forced; effective is measured from the forced baseline.");
      setAttr(baselineNote, "data-pc-size-baseline", "");
      setHidden(baselineNote, true);
      const limitNote = UI.make("p", "ps-limit", "");
      setAttr(limitNote, "data-pc-size-limit", "");
      setHidden(limitNote, true);

      // ---- Adjustment slider -----------------------------------------------
      const adjustField = UI.make("div", "ps-adjust");
      const adjustHead = UI.make("div", "ps-adjust-head");
      const adjustLabel = UI.make("span", "ps-label", "Adjustment");
      const valueEl = UI.make("strong", "ps-adjust-value", "0 cm");
      setAttr(valueEl, "data-pc-size-value", "");
      setAttr(valueEl, "aria-live", "polite");
      appendTo(adjustHead, adjustLabel, valueEl);

      const sliderInput = UI.make("input", "pc-range ve-range ps-range");
      if (sliderInput) {
        sliderInput.type = "range";
        // Integer step index 0..23 is the canonical DOM slider value. Displayed
        // and transmitted values are derived exactly as -150 + index * 10.
        sliderInput.min = String(MIN_INDEX);
        sliderInput.max = String(MAX_INDEX);
        sliderInput.step = "1";
        const initialIndex = SHARED.adjustmentToStepIndex(state.adjustmentCm);
        sliderInput.value = String(initialIndex === null ? SHARED.adjustmentToStepIndex(0) : initialIndex);
        setAttr(sliderInput, "data-pc-size-slider", "");
        setAttr(sliderInput, "aria-label", "Puppet Size adjustment");
        setAttr(sliderInput, "aria-valuetext", SHARED.formatAdjustment(state.adjustmentCm));
      }
      appendTo(adjustField, adjustHead, sliderInput);

      // ---- Independent lock toggle -----------------------------------------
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

      // ---- Footer: status and compact Reset --------------------------------
      const footer = UI.make("div", "ps-footer");
      const statusCtl = UI.status();
      setAttr(statusCtl.node, "data-pc-size-status", "");
      const resetButton = UI.button({
        label: "Reset",
        variant: "ghost",
        title: "Reset to 0 cm and turn the lock off.",
        onClick: resetSize
      });
      if (resetButton) {
        try { resetButton.classList.add("ps-reset"); } catch (_) {}
        setAttr(resetButton, "data-pc-size-reset", "");
        setAttr(resetButton, "aria-label", "Reset Puppet Size to 0 cm and unlock");
      }
      appendTo(footer, statusCtl.node, resetButton);

      appendTo(panel.body, heights, baselineNote, limitNote, adjustField, lockToggle && lockToggle.row, footer);
      appendTo(root, panel.section);

      // ---- State helpers ---------------------------------------------------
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

      function currentAvailability() {
        const snapAvail = snapshotAvailability(snapshot);
        if (snapAvail.unavailable) return snapAvail;
        if (unavailableReason) return { unavailable: true, message: unavailableReason };
        return { unavailable: false, message: "" };
      }

      function isUnavailable() {
        return currentAvailability().unavailable === true;
      }

      function snapIndex(raw) {
        const numeric = Number(raw);
        if (!Number.isFinite(numeric)) return null;
        return SHARED.snapStepIndex(numeric);
      }

      function stateIndex(value) {
        const index = SHARED.adjustmentToStepIndex(SHARED.sanitise(value).adjustmentCm);
        return index === null ? SHARED.adjustmentToStepIndex(0) : index;
      }

      function sliderNextState(value, baseState) {
        const index = snapIndex(value);
        if (index === null) return null;
        const adjustmentCm = SHARED.stepIndexToAdjustment(index);
        if (adjustmentCm === null) return null;
        const current = SHARED.sanitise(baseState || state);
        // Slider movement never enables or disables the lock. Selection applies
        // immediately at any lock state; the lock enforces it against changes.
        return SHARED.normalise({
          adjustmentCm,
          lockEnabled: current.lockEnabled === true
        });
      }

      function baseStatusText() {
        if (!selectedId) return "Choose a Puppet.";
        if (!selectedBonded) return "Tether not verified. Changes stay saved locally.";
        const avail = currentAvailability();
        if (avail.unavailable) return avail.message;
        // The two height tiles and the independent lock toggle carry the
        // normal state; keep the footer empty to avoid duplicate summaries.
        return "";
      }

      function applyingStatusText() {
        return "Applying…";
      }

      function confirmedStatusText() {
        return baseStatusText();
      }

      function paintDisabled() {
        const avail = currentAvailability();
        const offline = !selectedId || !selectedBonded || avail.unavailable;
        if (sliderInput) {
          sliderInput.disabled = offline === true;
          setAttr(sliderInput, "aria-disabled", offline ? "true" : "false");
        }
        if (lockToggle && typeof lockToggle.setDisabled === "function") {
          try { lockToggle.setDisabled(offline === true); } catch (_) {}
        }
        if (resetButton) {
          // Reset must stay available while assets/APIs are unavailable if a
          // selection or a recognized PC item may still be present: clear()
          // can remove only Puppet Client's own group item without assets.
          const snapshotNeedsCleanup = !!(snapshot &&
            (snapshot.applied === true || snapshot.localItem != null ||
              snapshot.adjustmentCm !== 0 || snapshot.lockEnabled === true));
          const atDefaults = state.adjustmentCm === 0 && state.lockEnabled !== true;
          const needsCleanup = !atDefaults || (snapshotNeedsCleanup && pendingRequest == null);
          resetButton.disabled = !selectedId || !selectedBonded || !needsCleanup;
        }
      }

      function setEffectiveHint(text) {
        try { effectiveLabel.title = text; } catch (_) {}
        try { effectiveValue.title = text; } catch (_) {}
        try { effectiveState.title = text; } catch (_) {}
      }

      function paintHeights() {
        const avail = currentAvailability();
        if (avail.unavailable) {
          setText(nativeValue, "Unavailable");
          setText(effectiveValue, "Not applied");
          setText(effectiveState, "");
          if (effectiveTile) effectiveTile.className = "ps-height ps-height--effective";
          setHidden(baselineNote, true);
          setHidden(limitNote, true);
          setText(limitNote, "");
          return;
        }
        if (!snapshot) {
          setText(nativeValue, "Waiting for Puppet…");
          setText(effectiveValue, "Waiting for Puppet…");
          setText(effectiveState, "");
          if (effectiveTile) effectiveTile.className = "ps-height ps-height--effective";
          setHidden(baselineNote, true);
          setHidden(limitNote, true);
          setText(limitNote, "");
          return;
        }

        const nativeText = snapshot.nativeHeightCm != null
          ? (snapshot.nativeHeightExact === true
            ? SHARED.formatHeight(snapshot.nativeHeightCm)
            : "≈ " + SHARED.formatHeight(snapshot.nativeHeightCm))
          : "Not recognised";
        setText(nativeValue, nativeText);

        const locked = state.lockEnabled === true;
        const forceFullHeight = snapshot.forceFullHeight === true;
        const baseRatio = Number.isFinite(snapshot.baseRatio)
          ? snapshot.baseRatio
          : (forceFullHeight ? 1 : snapshot.nativeHeightRatio);
        const preview = SHARED.computeSize(
          { adjustmentCm: state.adjustmentCm, lockEnabled: locked },
          {
            ratio: snapshot.nativeHeightRatio,
            cm: snapshot.nativeHeightCm,
            forceFullHeight,
            baseRatio
          }
        );
        const matchesSnapshot = snapshot.adjustmentCm === state.adjustmentCm &&
          snapshot.lockEnabled === locked;
        const snapshotPending = snapshot.pending === true ||
          snapshot.applicationStatus === "pending";
        const settled = matchesSnapshot && !pendingRequest && !debounceHandle &&
          !dragState && !snapshotPending;
        // Proportional BC scale: unknown native height shows scale only.
        const ratioHeight = ratio => SHARED.effectiveHeightCm({
          ratio,
          nativeCm: snapshot.nativeHeightCm,
          forceFullHeight,
          baseRatio
        });
        const ratioScale = ratio => baseRatio > 0 ? ratio / baseRatio : 1;

        let displayRatio = preview.effectiveRatio;
        let displayAdj = preview.effectiveAdjustmentCm;
        let displayHeight = preview.effectiveHeightCm;
        let displayScale = preview.effectiveScale;
        let caption = locked ? "Applying · Locked" : "Applying";
        let hint = "Requested height while the selected Puppet Size appearance is being applied.";
        let limitMode = preview.clamped ? (preview.clampedAtMax ? "max" : "min") : null;
        const appliedOk = settled && snapshot.applied === true &&
          Number.isFinite(snapshot.appliedRatio);

        if (appliedOk) {
          // Use the ratio observed on the character, not the optimistic preview,
          // so the tile reflects what BC actually renders.
          displayRatio = snapshot.appliedRatio;
          displayHeight = ratioHeight(displayRatio);
          displayScale = ratioScale(displayRatio);
          displayAdj = Number.isFinite(snapshot.appliedAdjustmentCm)
            ? snapshot.appliedAdjustmentCm
            : Math.round((displayRatio - baseRatio) / SHARED.RATIO_PER_CM);
          caption = locked ? "Applied · Locked" : "Applied";
          hint = "Current rendered BC height from the applied HeightRatio, scaled proportionally from the native baseline.";
          if (Math.abs(displayRatio - preview.targetRatio) > 0.000001) {
            limitMode = "differs";
          } else {
            limitMode = preview.clamped ? (preview.clampedAtMax ? "max" : "min") : null;
          }
        } else if (settled) {
          // Not applied (for example externally removed while unlocked): BC
          // renders the native baseline.
          displayRatio = baseRatio;
          displayHeight = ratioHeight(baseRatio);
          displayScale = ratioScale(baseRatio);
          displayAdj = 0;
          caption = locked ? "Not applied · Locked" : "Not applied";
          hint = "Selected height is not applied; showing the current rendered height.";
          limitMode = null;
        }

        if (effectiveTile) {
          effectiveTile.className = "ps-height ps-height--effective" +
            ((appliedOk || locked) ? " ps-height--active" : "");
        }
        setText(effectiveState, caption);
        setEffectiveHint(hint);

        if (displayHeight != null) {
          setText(effectiveValue, SHARED.formatEffectiveHeight
            ? SHARED.formatEffectiveHeight(displayHeight)
            : "≈ " + SHARED.formatHeight(displayHeight));
        } else {
          setText(effectiveValue, SHARED.formatScale(displayScale) + " of native visual size");
        }

        setHidden(baselineNote, forceFullHeight !== true);

        if (limitMode) {
          const requested = SHARED.formatAdjustment(state.adjustmentCm);
          const effective = SHARED.formatAdjustment(displayAdj);
          if (limitMode === "max") {
            setText(limitNote, "Render limit reached \u2014 effective " + effective + " of " + requested + " selected.");
          } else if (limitMode === "differs") {
            setText(limitNote, "Applied height differs from preview \u2014 effective " + effective + " of " + requested + " selected.");
          } else {
            setText(limitNote, "Minimum render ratio 0.15 reached \u2014 effective " + effective + " of " + requested + " selected.");
          }
          setHidden(limitNote, false);
        } else {
          setHidden(limitNote, true);
          setText(limitNote, "");
        }
      }

      function paintValueAndLock() {
        const locked = state.lockEnabled === true;
        setText(valueEl, SHARED.formatAdjustment(state.adjustmentCm));
        if (sliderInput) {
          const expected = String(stateIndex(state));
          if (String(sliderInput.value) !== expected) sliderInput.value = expected;
          setAttr(sliderInput, "aria-valuenow", expected);
          setAttr(sliderInput, "aria-valuetext", SHARED.formatAdjustment(state.adjustmentCm));
        }
        if (lockToggle && lockToggle.input) {
          lockToggle.input.checked = locked;
        }
        setAttr(root, "data-locked", locked ? "true" : "false");
      }

      function syncUI() {
        paintValueAndLock();
        paintHeights();
        paintDisabled();
      }

      // ---- Pointer and keyboard interaction --------------------------------
      function pointerValue(event) {
        if (!sliderInput || !event || typeof event.clientX !== "number" ||
            !Number.isFinite(event.clientX)) return null;
        let rect = null;
        try {
          if (typeof sliderInput.getBoundingClientRect === "function") {
            rect = sliderInput.getBoundingClientRect();
          }
        } catch (_) { rect = null; }
        if (!rect || !(Number(rect.width) > 0)) return null;
        const left = Number(rect.left) || 0;
        const ratio = Math.max(0, Math.min(1, (event.clientX - left) / Number(rect.width)));
        return snapIndex(ratio * MAX_INDEX);
      }

      function pointerMatches(event) {
        if (!dragState) return false;
        if (!event || event.pointerId == null || dragState.pointerId == null) return true;
        return event.pointerId === dragState.pointerId;
      }

      function beginDrag(event) {
        if (destroyed || !sliderInput || sliderInput.disabled) return;
        if (dragState) return;
        const pointerId = event && event.pointerId != null ? event.pointerId : null;
        dragState = { pointerId };
        const globalTarget = (typeof ROOT.addEventListener === "function")
          ? ROOT
          : (ROOT.document && typeof ROOT.document.addEventListener === "function" ? ROOT.document : null);
        if (globalTarget) {
          addGlobalListener(globalTarget, "pointermove", onSliderPointerMove);
          addGlobalListener(globalTarget, "pointerup", onSliderPointerUp);
          addGlobalListener(globalTarget, "pointercancel", onSliderPointerCancel);
        }
        try {
          if (pointerId != null && typeof sliderInput.setPointerCapture === "function") {
            sliderInput.setPointerCapture(pointerId);
          }
        } catch (_) {}
      }

      function releasePointerCapture() {
        if (!sliderInput || !dragState || dragState.pointerId == null) return;
        try {
          if (typeof sliderInput.releasePointerCapture === "function") {
            sliderInput.releasePointerCapture(dragState.pointerId);
          }
        } catch (_) {}
      }

      function clearDragState() {
        dragState = null;
        removeGlobalListeners();
      }

      function finishDrag(flush) {
        const value = sliderInput ? sliderInput.value : stateIndex(state);
        if (!dragState) {
          if (flush) flushSliderCommit(value);
          return;
        }
        releasePointerCapture();
        clearDragState();
        if (flush) flushSliderCommit(value);
      }

      function cancelDrag() {
        if (!dragState) return;
        releasePointerCapture();
        clearDragState();
      }

      function applyPointerValue(event) {
        if (!dragState || !pointerMatches(event)) return false;
        const computed = pointerValue(event);
        if (computed !== null) {
          const expected = String(computed);
          if (String(sliderInput.value) !== expected) sliderInput.value = expected;
          handleSliderInput(computed);
          return true;
        }
        if (sliderInput && sliderInput.value !== "") {
          const fromInput = snapIndex(sliderInput.value);
          if (fromInput !== null) {
            handleSliderInput(fromInput);
            return true;
          }
        }
        return false;
      }

      function onSliderPointerDown(event) {
        beginDrag(event);
      }

      function onSliderPointerMove(event) {
        if (!dragState || !pointerMatches(event)) return;
        applyPointerValue(event);
      }

      function onSliderPointerUp(event) {
        if (!dragState || !pointerMatches(event)) return;
        // Pointer moves already update the value. Releasing outside the
        // control must end the drag without jumping to a new snapped value.
        finishDrag(true);
      }

      function onSliderPointerCancel(event) {
        if (!dragState || !pointerMatches(event)) return;
        // Keep the latest selected intent when the browser cancels a drag.
        finishDrag(true);
      }

      function onSliderLostCapture() {
        if (!dragState) return;
        finishDrag(true);
      }

      function onSliderInputEvent() {
        if (destroyed || !sliderInput) return;
        handleSliderInput(sliderInput.value);
      }

      function onSliderChangeEvent() {
        if (destroyed || !sliderInput) return;
        if (dragState) {
          releasePointerCapture();
          clearDragState();
        }
        flushSliderCommit(sliderInput.value);
      }

      function onSliderKeyDown(event) {
        if (destroyed || !sliderInput || !event) return;
        if (sliderInput.disabled) return;
        const key = event.key;
        if (!KEYBOARD_KEYS.has(key)) return;
        if (typeof event.preventDefault === "function") event.preventDefault();
        const current = snapIndex(sliderInput.value);
        const base = current === null ? stateIndex(state) : current;
        let next = null;
        if (key === "ArrowLeft" || key === "ArrowDown") next = SHARED.snapStepIndex(base - 1);
        else if (key === "ArrowRight" || key === "ArrowUp") next = SHARED.snapStepIndex(base + 1);
        else if (key === "PageDown") next = SHARED.snapStepIndex(base - 5);
        else if (key === "PageUp") next = SHARED.snapStepIndex(base + 5);
        else if (key === "Home") next = MIN_INDEX;
        else if (key === "End") next = MAX_INDEX;
        if (next === null) return;
        if (String(sliderInput.value) !== String(next)) sliderInput.value = String(next);
        handleSliderInput(next);
      }

      function onSliderKeyUp(event) {
        if (destroyed || !sliderInput || !event) return;
        if (!KEYBOARD_KEYS.has(event.key)) return;
        flushSliderCommit(sliderInput.value);
      }

      addNodeListener(sliderInput, "input", onSliderInputEvent);
      addNodeListener(sliderInput, "change", onSliderChangeEvent);
      addNodeListener(sliderInput, "pointerdown", onSliderPointerDown);
      addNodeListener(sliderInput, "pointermove", onSliderPointerMove);
      addNodeListener(sliderInput, "pointerup", onSliderPointerUp);
      addNodeListener(sliderInput, "pointercancel", onSliderPointerCancel);
      addNodeListener(sliderInput, "lostpointercapture", onSliderLostCapture);
      addNodeListener(sliderInput, "keydown", onSliderKeyDown);
      addNodeListener(sliderInput, "keyup", onSliderKeyUp);

      // ---- Persistence and connection status -------------------------------
      function updateAvailability(p) {
        selectedId = p && p.id != null ? String(p.id) : null;
        selectedBonded = !!(p && p.bonded === true);
        if (dragState && (!p || p.bonded !== true)) finishDrag(true);
        paintDisabled();
      }

      function saveLocal() {
        if (!selectedId) return;
        let autoPublished = false;
        try {
          if (typeof ctx.setSetting === "function") {
            ctx.setSetting("state", SHARED.clone(state), selectedId);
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
          setStatus("Choose a Puppet.", "neutral");
          return;
        }
        if (p.bonded !== true) {
          setStatus("Tether not verified. Changes stay saved locally.", "pending");
          return;
        }
        const avail = currentAvailability();
        if (avail.unavailable) {
          setStatus(avail.message, "error");
          return;
        }
        if (pendingRequest) {
          setStatus(applyingStatusText(), "pending");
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
          setStatus("Saved locally — waiting for Puppet confirmation.", "pending");
          return;
        }
        setStatus(baseStatusText(), "neutral");
      }

      function sendState(options) {
        if (destroyed) return false;
        const force = !!(options && options.force === true);
        const p = typeof ctx.getSelectedParticipant === "function" ? ctx.getSelectedParticipant() : null;
        if (!p || p.bonded !== true) {
          refreshStatusForConnection();
          return false;
        }
        const avail = currentAvailability();
        if (avail.unavailable && !force) {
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
            payload: SHARED.clone(payload),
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
        if (destroyed || !selectedId || !selectedBonded) return;
        // One authoritative get per selection/connection/open so reopened
        // panels and stale presence snapshots always refresh from the Puppet.
        // getRequestedFor prevents duplicate reads for the same transition.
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

      function applyPresenceSnapshot(raw) {
        const snap = readSnapshot(raw);
        if (!snap) return;
        snapshot = snap;
        unavailableReason = "";
        if (!pendingRequest && !debounceHandle && !dragState && !savedRecordPending()) {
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
            refreshStatusForConnection();
            return;
          }
        }
        paintHeights();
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
              const nextSnap = readSnapshot(result);
              if (nextSnap) {
                snapshot = nextSnap;
                unavailableReason = "";
                const nextState = stateFromSnapshot(nextSnap);
                if (nextState && !pendingRequest && !debounceHandle && !dragState && !savedRecordPending()) {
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
              if (nextState && !pendingRequest && !debounceHandle && !dragState && !savedRecordPending()) {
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
              confirmed = SHARED.normalise({
                adjustmentCm: result.adjustmentCm,
                lockEnabled: result.lockEnabled
              });
            }
          }
          if (!confirmed && sent && sent.payload) confirmed = SHARED.normalise(sent.payload);
          if (confirmed) {
            confirmedState = SHARED.clone(confirmed);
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
            setStatus(confirmedStatusText(), "neutral");
          } else {
            // A newer local selection exists; never let an older reply
            // overwrite it. Its own debounce/request will settle the result.
            syncUI();
            if (!dragState && !debounceHandle) refreshStatusForConnection();
          }
          return;
        }
        if (status === "queued" || status === "pending") {
          setStatus("Saved locally — waiting for Puppet confirmation.", "pending");
          return;
        }
        if (status === "timeout") {
          setStatus("Saved locally — no confirmation yet. The last confirmed state is unchanged.", "pending");
          return;
        }

        const sent = pendingRequest;
        pendingRequest = null;
        const localKey = currentStateKey(state);
        if (sent && localKey !== sent.sentKey) {
          // The failed request is older than the current selected intent.
          // Keep the newest selection and let it settle; do not roll it back.
          syncUI();
          if (debounceHandle || dragState) {
            setStatus(applyingStatusText(), "pending");
          } else if (selectedBonded && !isUnavailable()) {
            setStatus("Last change failed; applying newest selection.", "pending");
            if (!sendState()) refreshStatusForConnection();
          } else {
            refreshStatusForConnection();
          }
          return;
        }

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
      function handleSliderInput(value) {
        if (destroyed) return;
        if (!selectedId || !selectedBonded || isUnavailable()) {
          syncUI();
          return;
        }
        const next = sliderNextState(value);
        if (!next) { syncUI(); return; }
        if (currentStateKey(next) === currentStateKey(state)) {
          const expectedIndex = String(stateIndex(state));
          if (sliderInput && String(sliderInput.value) !== expectedIndex) {
            sliderInput.value = expectedIndex;
          }
          return;
        }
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

      function flushSliderCommit(value) {
        if (destroyed) return;
        clearDebounce();
        const next = sliderNextState(value);
        if (!next) {
          syncUI();
          refreshStatusForConnection();
          return;
        }
        const changed = currentStateKey(next) !== currentStateKey(state);
        if (changed) {
          state = next;
          syncUI();
          saveLocal();
        } else {
          syncUI();
        }
        if (!selectedId || !selectedBonded || isUnavailable()) {
          refreshStatusForConnection();
          return;
        }
        setStatus(applyingStatusText(), "pending");
        if (!sendState()) refreshStatusForConnection();
      }

      function handleSliderChange(value) {
        if (destroyed) return;
        if (!selectedId || !selectedBonded || isUnavailable()) {
          syncUI();
          refreshStatusForConnection();
          return;
        }
        flushSliderCommit(value);
      }

      function commitImmediate(next, options) {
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
        if (!sendState(options)) refreshStatusForConnection();
        else paintDisabled();
      }

      function handleLockChange(checked) {
        if (destroyed) return;
        if (isUnavailable()) { syncUI(); return; }
        const current = SHARED.sanitise(state);
        const next = SHARED.normalise({
          adjustmentCm: current.adjustmentCm,
          lockEnabled: checked === true
        });
        if (!next) return;
        commitImmediate(next);
      }

      function sendClear() {
        if (destroyed) return false;
        const p = typeof ctx.getSelectedParticipant === "function" ? ctx.getSelectedParticipant() : null;
        if (!p || p.bonded !== true) {
          refreshStatusForConnection();
          return false;
        }
        const payload = SHARED.defaults();
        const peerId = String(p.id);
        const key = currentStateKey(payload);
        if (pendingRequest && pendingRequest.peerId === peerId &&
            pendingRequest.command === COMMAND_CLEAR && pendingRequest.sentKey === key) {
          return true;
        }
        try {
          const requestId = typeof ctx.sendCommand === "function"
            ? ctx.sendCommand(COMMAND_CLEAR, {}, p.id)
            : null;
          pendingRequest = {
            requestId: requestId == null ? null : String(requestId),
            peerId,
            sentKey: key,
            payload: SHARED.clone(payload),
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

      function resetSize() {
        if (destroyed) return;
        // Reset is a safe cleanup path even when assets/APIs are unavailable:
        // the explicit clear command removes a recognized PC item and turns
        // the lock off, distinct from selecting the real 0 cm asset.
        cancelDrag();
        clearDebounce();
        state = SHARED.defaults();
        syncUI();
        saveLocal();
        if (!selectedId || !selectedBonded) {
          refreshStatusForConnection();
          return;
        }
        setStatus(applyingStatusText(), "pending");
        if (!sendClear()) refreshStatusForConnection();
        else paintDisabled();
      }

      // ---- Loading, subscriptions and lifecycle ----------------------------
      function load(p) {
        if (destroyed) return;
        cancelDrag();
        clearDebounce();
        pendingRequest = null;
        confirmedPeerId = null;
        confirmedStateKey = null;
        getRequestId = null;
        getRequestPeer = null;
        getRequestedFor = null;
        unavailableReason = "";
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
        state = source ? SHARED.sanitise(source) : SHARED.defaults();

        let parsedSnap = null;
        if (p && isPlainObject(p.metadata)) {
          parsedSnap = readSnapshot(p.metadata.puppetSize);
        }
        if (parsedSnap) {
          snapshot = parsedSnap;
          const recordPending = !!(record && record.status === "pending");
          const recordFailed = !!(record && record.status === "failed");
          // Prefer a presence snapshot that actually carries state (nonzero,
          // locked, or applied) over stale saved defaults, unless a local
          // write is still pending. A bare zero/unlocked snapshot does not
          // erase a saved unlocked selection.
          const fromSnapshot = stateFromSnapshot(parsedSnap);
          const snapshotHasState = parsedSnap.adjustmentCm !== 0 ||
            parsedSnap.lockEnabled === true || parsedSnap.applied === true;
          if (!recordPending && fromSnapshot &&
              (recordFailed || !source || snapshotHasState)) {
            state = fromSnapshot;
          }
        }
        confirmedState = SHARED.clone(state);
        // The loaded local/presence state is already the base for change
        // detection. Without this, a trailing change event after a Puppet
        // switch re-sends the newly loaded, unchanged state.
        if (selectedId) {
          confirmedPeerId = selectedId;
          confirmedStateKey = currentStateKey(state);
        }

        updateAvailability(p);
        syncUI();

        if (!p) {
          setStatus("Choose a Puppet.", "neutral");
          return;
        }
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
            if (isPlainObject(p.metadata)) {
              parsed = readSnapshot(p.metadata.puppetSize);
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
              setStatus("Tether not verified. Changes stay saved locally.", "pending");
            } else if (isUnavailable()) {
              setStatus(currentAvailability().message, "error");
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
            if (dragState) return;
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
        if (dragState) finishDrag(true);
        else if (debounceHandle) {
          flushSliderCommit(sliderInput ? sliderInput.value : stateIndex(state));
        }
        clearDebounce();
        cancelDrag();
        try { saveLocal(); } catch (_) {}
        destroyed = true;
        pendingRequest = null;
        removeGlobalListeners();
        removeSliderListeners();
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
