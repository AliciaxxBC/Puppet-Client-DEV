/* Puppet Client Key Confusion control: configure supported movement-key
 * mappings with plain-language labels, duplicate detection, presets and an
 * interactive preview. Configuration persists through the generic control-state
 * path and applies on the selected Puppet through the Key Confusion executor.
 */
(() => {
  "use strict";

  const ROOT = window;
  if (!ROOT.PuppetClientControlPanel) {
    console.error("[Puppet Client Key Confusion] Control panel is unavailable.");
    return;
  }
  const SHARED = ROOT.PuppetClientKeyConfusionShared;
  const INPUT = ROOT.PuppetClientInputShared;
  const UI = ROOT.PuppetClientVisualEffectsUI;
  if (!SHARED || !INPUT || !UI ||
      typeof UI.make !== "function" || typeof UI.card !== "function" ||
      typeof UI.toggle !== "function" || typeof UI.segmented !== "function" ||
      typeof UI.select !== "function" || typeof UI.details !== "function" ||
      typeof UI.button !== "function" || typeof UI.previewStage !== "function") {
    console.error("[Puppet Client Key Confusion] Shared control helpers are unavailable.");
    return;
  }

  const CONTROL_ID = "key-confusion";
  const COMMAND_SET = "key-confusion.set";
  const clone = value => value == null ? value : JSON.parse(JSON.stringify(value));

  const PREVIEW_SHORT = Object.freeze({
    ArrowUp: "↑ Up",
    ArrowDown: "↓ Down",
    ArrowLeft: "← Left",
    ArrowRight: "→ Right",
    KeyW: "W",
    KeyA: "A",
    KeyS: "S",
    KeyD: "D"
  });

  function displayLabel(descriptor) {
    if (!descriptor) return "";
    const action = String(descriptor.action || "").replace(/\s*\([^)]*\)\s*$/, "");
    return descriptor.label + " — " + action;
  }

  function shortLabel(descriptor) {
    return descriptor ? descriptor.label : "";
  }

  ROOT.PuppetClientControlPanel.registerControl({
    id: "key-confusion",
    title: "Key Confusion",
    description: "Redirect supported movement keys to different actions.",
    keywords: ["key", "keys", "keyboard", "confusion", "remap", "mapping", "swap", "movement", "arrows", "input", "controls"],

    mount(context, workspace) {
      const doc = ROOT.document || (typeof document !== "undefined" ? document : null);
      let state = SHARED.keyConfusionDefaults();
      let selectedId = null;
      let selectedBonded = false;
      let pendingRequest = null;
      let destroyed = false;
      let editingId = null;
      let lastPreviewCode = null;

      const baseDisable = [];
      let rowDisable = [];

      const root = UI.make("div", "pc-feature ve-feature pc-key-confusion-control");
      root.setAttribute("data-control-id", CONTROL_ID);

      const sharedStyle = UI.createStyleNode();
      if (sharedStyle) root.appendChild(sharedStyle);

      const localStyle = UI.make("style");
      localStyle.textContent = `
        .pc-key-confusion-control .ve-kc-mapping-list{display:grid;gap:8px;min-width:0}
        .pc-key-confusion-control .ve-kc-mapping-row{display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:9px;min-width:0;padding:9px 11px;border:1px solid var(--pc-border);border-radius:var(--pc-radius-sm);background:var(--pc-well-bg);box-shadow:var(--pc-shadow-inset)}
        .pc-key-confusion-control .ve-kc-mapping-copy{display:flex;align-items:center;flex-wrap:wrap;gap:7px;min-width:0}
        .pc-key-confusion-control .ve-key-chip{display:inline-flex;align-items:center;min-height:25px;padding:0 9px;border:1px solid var(--pc-border-accent);border-radius:6px;background:linear-gradient(180deg,rgba(var(--pc-accent-rgb),.16),rgba(var(--pc-accent-rgb),.06));color:var(--pc-accent-soft);font-size:11px;font-weight:700;line-height:1.2;white-space:nowrap}
        .pc-key-confusion-control .ve-kc-arrow{color:var(--pc-accent-text);font-weight:700;font-size:12px}
        .pc-key-confusion-control .ve-kc-row-actions{display:flex;align-items:center;flex-wrap:wrap;gap:6px}
        .pc-key-confusion-control .ve-kc-row-enable{display:inline-flex;align-items:center;gap:6px;font-size:11px;color:var(--pc-text-3);cursor:pointer}
        .pc-key-confusion-control .ve-kc-row-actions .pc-button{min-height:28px;padding:0 9px;font-size:11px}
        .pc-key-confusion-control .ve-kc-form{padding:11px 12px;border:1px solid var(--pc-border);border-radius:var(--pc-radius-sm);background:var(--pc-well-bg);box-shadow:var(--pc-shadow-inset)}
        .pc-key-confusion-control .ve-kc-form-actions{gap:8px}
        .pc-key-confusion-control .ve-kc-conflict{margin:0;font-size:11.5px;line-height:1.45;color:var(--pc-danger);font-weight:600;overflow-wrap:anywhere}
        .pc-key-confusion-control .ve-kc-conflict[hidden]{display:none}
        .pc-key-confusion-control .ve-kc-preview{display:grid;gap:10px;min-width:0;padding:12px;border:1px solid var(--pc-border-strong);border-radius:var(--pc-radius-md);background:linear-gradient(180deg,var(--pc-preview-top),var(--pc-preview-bottom));box-shadow:inset 0 1px 0 rgba(var(--pc-soft-rgb),.10),inset 0 2px 16px rgba(var(--pc-ink-rgb),.56);outline:none;user-select:none}
        .pc-key-confusion-control .ve-kc-preview:focus-visible{border-color:var(--pc-accent);box-shadow:var(--pc-ring),inset 0 2px 16px rgba(var(--pc-ink-rgb),.56)}
        .pc-key-confusion-control .ve-kc-preview-grid{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:6px}
        .pc-key-confusion-control .ve-kc-preview-key{min-height:34px;padding:0 6px;font-size:11px;font-weight:700}
        .pc-key-confusion-control .ve-kc-preview-result{display:flex;align-items:center;justify-content:center;flex-wrap:wrap;gap:7px;min-height:38px;padding:8px 10px;border:1px solid var(--pc-border);border-radius:var(--pc-radius-sm);background:var(--pc-well-bg);box-shadow:var(--pc-shadow-inset);font-size:12px;line-height:1.4;color:var(--pc-text);text-align:center}
        .pc-key-confusion-control .ve-kc-preview-result .ve-caption{flex:1 1 100%}
        .pc-key-confusion-control .ve-kc-reset-row .ve-status{flex:1 1 auto}
        .pc-key-confusion-control .ve-kc-form-title{font-size:11.5px;font-weight:600;line-height:1.35;color:var(--pc-text-2);letter-spacing:.01em;margin:0}
        @media(max-width:480px){
          .pc-key-confusion-control .ve-kc-preview-grid{grid-template-columns:repeat(2,minmax(0,1fr))}
          .pc-key-confusion-control .ve-kc-mapping-row{align-items:flex-start}
        }
        @media(prefers-reduced-motion:reduce){
          .pc-key-confusion-control *{transition:none}
        }
      `;
      root.appendChild(localStyle);

      const baseDisableFor = handle => {
        if (handle && (typeof handle.setDisabled === "function" || handle.disabled !== undefined)) {
          baseDisable.push(handle);
        }
        return handle;
      };
      const track = handle => baseDisableFor(handle);
      const trackButton = button => baseDisableFor(button);

      function appendTo(parent, ...nodes) {
        for (const node of nodes) {
          if (node) parent.appendChild(node);
        }
        return parent;
      }

      function setNodeDisabled(handle, disabled) {
        if (!handle) return;
        if (typeof handle.setDisabled === "function") {
          try { handle.setDisabled(disabled === true); } catch (_) {}
          return;
        }
        try { handle.disabled = disabled === true; } catch (_) {}
      }

      function setRowDisabled(disabled) {
        for (const handle of rowDisable) setNodeDisabled(handle, disabled);
      }

      function setDisabledAll(disabled) {
        for (const handle of baseDisable) setNodeDisabled(handle, disabled);
        setRowDisabled(disabled);
      }

      function keyLabel(code) {
        const descriptor = INPUT.keyDescriptor(code);
        return descriptor ? shortLabel(descriptor) : String(code || "");
      }

      function keyLongLabel(code) {
        const descriptor = INPUT.keyDescriptor(code);
        return descriptor ? displayLabel(descriptor) : String(code || "");
      }

      // ---- Header and activation -----------------------------------------
      const headerCard = UI.card({
        title: "Key Confusion",
        description: "Send supported movement keys to different actions on the Puppet. Chat typing and safety controls are never changed."
      });
      const enableToggle = track(UI.toggle({
        label: "Enable Key Confusion",
        description: "Apply the enabled mappings to the Puppet's movement keys.",
        checked: state.enabled === true,
        ariaLabel: "Enable Key Confusion",
        onChange: checked => {
          if (destroyed) return;
          state = SHARED.sanitiseKeyConfusion({ ...state, enabled: checked === true });
          syncAll();
          saveLocal();
          if (!sendState()) refreshStatusForConnection();
        }
      }));
      const targetInfo = UI.info("No Puppet selected. Choose one on Dashboard or in Tethering.");
      appendTo(headerCard.body, enableToggle.row, targetInfo);
      if (headerCard.section) root.appendChild(headerCard.section);

      // ---- Presets --------------------------------------------------------
      const presetCard = UI.card({
        title: "Preset",
        description: "Start with a ready-made mapping set, then customise it if you like."
      });
      const presetSegmented = track(UI.segmented({
        label: "Mapping preset",
        options: SHARED.PRESET_NAMES.map(name => ({
          value: name,
          label: SHARED.PRESETS[name].label,
          title: SHARED.PRESETS[name].description
        })),
        value: state.preset,
        ariaLabel: "Key Confusion preset",
        onChange: value => applyPreset(value)
      }));
      appendTo(presetCard.body, presetSegmented.wrap,
        UI.info("Presets fill the mapping list below. Light Confusion swaps left and right. Reversed swaps all four arrow keys."));
      if (presetCard.section) root.appendChild(presetCard.section);

      // ---- Mapping list and add/edit form ---------------------------------
      const mappingCard = UI.card({
        title: "Mappings",
        description: "Each active mapping sends one supported key to another on the Puppet. Keys are listed in plain language."
      });
      const mappingList = UI.make("div", "ve-kc-mapping-list");
      const formWrap = UI.make("div", "ve-kc-form ve-stack");
      const formTitle = UI.make("p", "ve-kc-form-title", "Add a mapping");
      const keyOptions = INPUT.SUPPORTED_KEYS.map(item => ({
        value: item.code,
        label: displayLabel(item)
      }));
      const fromSelect = track(UI.select({
        label: "Original key",
        ariaLabel: "Original key",
        options: keyOptions,
        value: "ArrowUp"
      }));
      const toSelect = track(UI.select({
        label: "Replacement key",
        ariaLabel: "Replacement key",
        options: keyOptions,
        value: "ArrowDown"
      }));
      const formActions = UI.make("div", "ve-row ve-kc-form-actions");
      const addSaveButton = trackButton(UI.button({
        label: "Add mapping",
        variant: "primary",
        title: "Add this mapping to the list.",
        onClick: submitMapping
      }));
      const cancelEditButton = trackButton(UI.button({
        label: "Cancel",
        variant: "ghost",
        title: "Cancel editing this mapping.",
        onClick: cancelEdit
      }));
      cancelEditButton.hidden = true;
      appendTo(formActions, addSaveButton, cancelEditButton);
      const conflictNode = UI.make("p", "ve-kc-conflict", "");
      conflictNode.hidden = true;
      conflictNode.setAttribute("role", "alert");
      appendTo(formWrap, formTitle, fromSelect.wrap, toSelect.wrap, formActions, conflictNode);
      appendTo(mappingCard.body, mappingList, formWrap,
        UI.info("Only movement keys (arrow keys and W A S D) are supported. Chat typing, text fields, panels, Escape, Enter, Tab and browser shortcuts are never changed."));
      if (mappingCard.section) root.appendChild(mappingCard.section);

      // ---- Interactive preview -------------------------------------------
      const previewCard = UI.card({
        title: "Try the mapping",
        description: "Choose a key or press an arrow or W A S D key while this box is focused."
      });
      const previewBox = UI.make("div", "ve-kc-preview");
      previewBox.setAttribute("tabindex", "0");
      previewBox.setAttribute("role", "group");
      previewBox.setAttribute("aria-label", "Key Confusion interactive preview");
      const previewGrid = UI.make("div", "ve-kc-preview-grid");
      for (const item of INPUT.SUPPORTED_KEYS) {
        const button = UI.make("button", "pc-button pc-button--compact ve-kc-preview-key", PREVIEW_SHORT[item.code] || shortLabel(item));
        button.type = "button";
        button.setAttribute("aria-label", "Preview " + shortLabel(item));
        button.addEventListener("click", () => {
          if (destroyed) return;
          showPreviewResult(item.code);
        });
        previewGrid.appendChild(button);
      }
      const previewResult = UI.make("div", "ve-kc-preview-result", "Choose a supported key to see its mapped action.");
      previewResult.setAttribute("aria-live", "polite");
      appendTo(previewBox, previewGrid, previewResult);
      appendTo(previewCard.body, previewBox,
        UI.info("Preview only — game actions are not executed here."));
      if (previewCard.section) root.appendChild(previewCard.section);

      // ---- Help / safety details -----------------------------------------
      const helpDetails = UI.details({
        summary: "Safety and supported keys",
        open: false,
        children: [
          UI.info("Key Confusion works only with movement keys: the arrow keys and W, A, S and D."),
          UI.info("Chat typing, text fields, pop-up panels and browser shortcuts are never intercepted. Escape, Enter, Tab, F5 and F12 always pass through unchanged."),
          UI.info("Replacement key presses are marked internally, so a mapping cannot trigger another mapping repeatedly. Held keys are released before a mapping changes, when Key Confusion turns off, when the page loses focus or when the Puppet reconnects."),
          UI.info("If the Puppet disconnects, saved settings stay local and apply again after the tether is verified.")
        ]
      });
      if (helpDetails.details) root.appendChild(helpDetails.details);

      // ---- Status and reset ----------------------------------------------
      const statusCtl = UI.status();
      const resetButton = trackButton(UI.button({
        label: "Reset to defaults",
        variant: "secondary",
        title: "Restore Light Confusion and turn Key Confusion off.",
        onClick: resetDefaults
      }));
      const actions = UI.make("div", "ve-actions ve-kc-reset-row");
      appendTo(actions, statusCtl.node, resetButton);
      root.appendChild(actions);

      // ---- Status helpers -------------------------------------------------
      function setStatus(text, tone) {
        try { statusCtl.set(text, tone || "neutral"); } catch (_) {}
      }

      function refreshStatusForConnection() {
        const p = context.getSelectedParticipant?.();
        if (!p) {
          setStatus("Choose a Puppet to configure Key Confusion.", "neutral");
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
          ? "Key Confusion is enabled in your saved settings."
          : "Preview ready. Enable Key Confusion to apply it.", "neutral");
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

      function saveLocal() {
        if (!selectedId) return;
        try {
          context.setSetting("state", clone(state), selectedId);
        } catch (_) {
          // Local storage can be unavailable in a restricted context. The
          // visible control still works and reports send errors separately.
        }
      }

      // ---- Conflict feedback ---------------------------------------------
      function setConflict(text) {
        if (!conflictNode) return;
        conflictNode.textContent = text == null ? "" : String(text);
        conflictNode.hidden = false;
      }

      function clearConflict() {
        if (!conflictNode) return;
        conflictNode.textContent = "";
        conflictNode.hidden = true;
      }

      // ---- Form helpers ---------------------------------------------------
      function resetFormFields() {
        fromSelect.set("ArrowUp");
        toSelect.set("ArrowDown");
      }

      function refreshFormMode() {
        if (editingId && !state.mappings.some(item => item.id === editingId)) {
          editingId = null;
        }
        formTitle.textContent = editingId ? "Edit mapping" : "Add a mapping";
        addSaveButton.textContent = editingId ? "Save changes" : "Add mapping";
        cancelEditButton.hidden = !editingId;
      }

      function nextMappingId() {
        const used = new Set(state.mappings.map(item => item.id));
        let index = 1;
        let candidate = "m" + index;
        while (used.has(candidate)) {
          index += 1;
          candidate = "m" + index;
        }
        return candidate;
      }

      // ---- Mapping list rendering ----------------------------------------
      function renderMappingList() {
        mappingList.textContent = "";
        rowDisable = [];
        if (!state.mappings.length) {
          mappingList.appendChild(UI.make("p", "ve-info", "No mappings yet. Add one below or choose a preset."));
          return;
        }
        for (const mapping of state.mappings) {
          const row = UI.make("div", "ve-kc-mapping-row");
          row.setAttribute("data-mapping-id", mapping.id);
          const copy = UI.make("div", "ve-kc-mapping-copy");
          const fromChip = UI.make("span", "ve-key-chip", keyLabel(mapping.from));
          fromChip.setAttribute("title", keyLongLabel(mapping.from));
          const arrow = UI.make("span", "ve-kc-arrow", "→");
          const toChip = UI.make("span", "ve-key-chip", keyLabel(mapping.to));
          toChip.setAttribute("title", keyLongLabel(mapping.to));
          appendTo(copy, fromChip, arrow, toChip);

          const rowActions = UI.make("div", "ve-kc-row-actions");
          const enableLabel = UI.make("label", "ve-kc-row-enable");
          const enableInput = UI.make("input", "pc-toggle ve-toggle");
          enableInput.type = "checkbox";
          enableInput.checked = mapping.enabled === true;
          enableInput.setAttribute("aria-label", "Enable mapping " + keyLabel(mapping.from) + " to " + keyLabel(mapping.to));
          enableInput.addEventListener("change", () => {
            if (destroyed) return;
            setMappingEnabled(mapping.id, enableInput.checked === true);
          });
          appendTo(enableLabel, UI.make("span", "ve-caption", "Active"), enableInput);

          const editButton = UI.button({
            label: "Edit",
            variant: "ghost",
            title: "Edit the " + keyLabel(mapping.from) + " to " + keyLabel(mapping.to) + " mapping.",
            onClick: () => startEdit(mapping.id)
          });
          const removeButton = UI.button({
            label: "Remove",
            variant: "ghost",
            title: "Remove the " + keyLabel(mapping.from) + " to " + keyLabel(mapping.to) + " mapping.",
            onClick: () => removeMapping(mapping.id)
          });
          appendTo(rowActions, enableLabel, editButton, removeButton);
          appendTo(row, copy, rowActions);
          mappingList.appendChild(row);
          rowDisable.push(enableInput, editButton, removeButton);
        }
        setRowDisabled(!selectedBonded);
      }

      function syncAll() {
        enableToggle.input.checked = state.enabled === true;
        presetSegmented.set(state.preset);
        refreshFormMode();
        renderMappingList();
        refreshPreviewResult();
      }

      function refreshPreviewResult() {
        if (!previewResult) return;
        if (lastPreviewCode) {
          const code = lastPreviewCode;
          lastPreviewCode = null;
          showPreviewResult(code);
          return;
        }
        previewResult.textContent = "Choose a supported key to see its mapped action.";
      }

      function showPreviewResult(code) {
        if (destroyed) return;
        const original = INPUT.keyDescriptor(code);
        if (!original) return;
        lastPreviewCode = original.code;
        const previewConfig = state.enabled ? state : { ...state, enabled: true };
        const mappedCode = SHARED.resolveCode(previewConfig, original.code);
        const mappedDescriptor = mappedCode ? INPUT.keyDescriptor(mappedCode) : null;
        const activeMapping = state.mappings.find(item => item.from === original.code) || null;
        const changed = !!(mappedDescriptor && mappedDescriptor.code !== original.code);
        const replacement = changed ? mappedDescriptor : original;
        let message;
        if (changed) message = "Mapped to " + shortLabel(replacement) + ".";
        else if (activeMapping && activeMapping.enabled === false) message = "This mapping is turned off, so the key stays unchanged.";
        else message = "No active mapping, so the key stays unchanged.";
        previewResult.textContent = "";
        appendTo(previewResult,
          UI.make("span", "ve-key-chip", shortLabel(original)),
          UI.make("span", "ve-kc-arrow", "→"),
          UI.make("span", "ve-key-chip", shortLabel(replacement)),
          UI.make("span", "ve-caption", message));
      }

      function onPreviewKeyDown(event) {
        if (destroyed || !event) return;
        if (event.ctrlKey === true || event.metaKey === true || event.altKey === true) return;
        const target = event.target;
        if (target && String(target.tagName || "").toUpperCase() === "INPUT") return;
        const code = INPUT.codeForEvent(event);
        if (!code) return;
        try { event.preventDefault?.(); } catch (_) {}
        try { event.stopPropagation?.(); } catch (_) {}
        showPreviewResult(code);
      }

      // ---- State-changing actions ----------------------------------------
      function persistAndSend() {
        saveLocal();
        if (!sendState()) refreshStatusForConnection();
      }

      function applyPreset(name) {
        if (destroyed) return;
        if (name === "custom") {
          state = SHARED.sanitiseKeyConfusion({ ...state, preset: "custom" });
        } else if (SHARED.PRESET_NAMES.includes(name)) {
          const enabled = state.enabled === true;
          const next = SHARED.applyKeyConfusionPreset(name);
          next.enabled = enabled;
          state = SHARED.sanitiseKeyConfusion(next);
        } else {
          return;
        }
        editingId = null;
        resetFormFields();
        clearConflict();
        syncAll();
        persistAndSend();
      }

      function setMappingEnabled(id, enabled) {
        const index = state.mappings.findIndex(item => item.id === id);
        if (index === -1) return;
        const nextMappings = state.mappings.map((item, cursor) =>
          cursor === index ? { ...item, enabled: enabled === true } : item);
        state = SHARED.sanitiseKeyConfusion({ ...state, preset: "custom", mappings: nextMappings });
        clearConflict();
        syncAll();
        persistAndSend();
      }

      function startEdit(id) {
        if (destroyed) return;
        const mapping = state.mappings.find(item => item.id === id);
        if (!mapping) return;
        editingId = id;
        fromSelect.set(mapping.from);
        toSelect.set(mapping.to);
        clearConflict();
        refreshFormMode();
      }

      function cancelEdit() {
        if (destroyed) return;
        editingId = null;
        resetFormFields();
        clearConflict();
        refreshFormMode();
      }

      function removeMapping(id) {
        if (destroyed) return;
        if (!state.mappings.some(item => item.id === id)) return;
        if (editingId === id) {
          editingId = null;
          resetFormFields();
        }
        const nextMappings = state.mappings.filter(item => item.id !== id);
        state = SHARED.sanitiseKeyConfusion({ ...state, preset: "custom", mappings: nextMappings });
        clearConflict();
        syncAll();
        persistAndSend();
      }

      function submitMapping() {
        if (destroyed) return;
        const fromDescriptor = INPUT.keyDescriptor(fromSelect.select.value);
        const toDescriptor = INPUT.keyDescriptor(toSelect.select.value);
        const from = fromDescriptor ? fromDescriptor.code : "";
        const to = toDescriptor ? toDescriptor.code : "";
        if (!from || !to) {
          setConflict("Choose a supported movement key for both sides.");
          return;
        }
        if (from === to) {
          setConflict("Choose two different actions. A key cannot be confused with itself.");
          return;
        }
        const duplicate = state.mappings.find(item => item.from === from && item.id !== editingId);
        if (duplicate) {
          setConflict(keyLabel(from) + " already has a mapping. Edit or remove that mapping first.");
          return;
        }
        if (editingId) {
          const index = state.mappings.findIndex(item => item.id === editingId);
          if (index === -1) {
            editingId = null;
            setConflict("That mapping no longer exists. Add a new mapping instead.");
            refreshFormMode();
            return;
          }
          const nextMappings = state.mappings.map((item, cursor) =>
            cursor === index ? { ...item, from, to } : item);
          state = SHARED.sanitiseKeyConfusion({ ...state, preset: "custom", mappings: nextMappings });
          editingId = null;
          resetFormFields();
          clearConflict();
          syncAll();
          persistAndSend();
          return;
        }
        if (state.mappings.length >= SHARED.MAX_MAPPINGS) {
          setConflict("You can add up to " + SHARED.MAX_MAPPINGS + " mappings. Remove one first.");
          return;
        }
        const id = nextMappingId();
        const nextMappings = state.mappings.concat([{ id, from, to, enabled: true }]);
        state = SHARED.sanitiseKeyConfusion({ ...state, preset: "custom", mappings: nextMappings });
        resetFormFields();
        clearConflict();
        syncAll();
        persistAndSend();
      }

      function resetDefaults() {
        if (destroyed) return;
        state = SHARED.keyConfusionDefaults();
        editingId = null;
        lastPreviewCode = null;
        resetFormFields();
        clearConflict();
        syncAll();
        persistAndSend();
      }

      // ---- Sending and responses -----------------------------------------
      function sendState() {
        if (destroyed) return false;
        const p = context.getSelectedParticipant?.();
        if (!p || !p.bonded) {
          if (!p) setStatus("Choose a Puppet to configure Key Confusion.", "neutral");
          else setStatus("Puppet tether is not verified. Settings stay saved locally until it reconnects.", "pending");
          return false;
        }
        const payload = SHARED.normaliseKeyConfusion(state);
        if (!payload) {
          setStatus("Key Confusion settings are invalid. Check the mappings and try again.", "error");
          return false;
        }
        try {
          const requestId = context.sendCommand(COMMAND_SET, clone(payload), p.id);
          pendingRequest = {
            requestId: requestId == null ? null : String(requestId),
            peerId: String(p.id),
            sentKey: JSON.stringify(payload)
          };
          setStatus(payload.enabled
            ? "Applying Key Confusion to the Puppet…"
            : "Turning Key Confusion off on the Puppet…", "pending");
          return true;
        } catch (error) {
          pendingRequest = null;
          setStatus("Could not send Key Confusion settings: " +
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
            confirmed = SHARED.normaliseKeyConfusion(message.result);
          }
          const localKey = JSON.stringify(SHARED.sanitiseKeyConfusion(state));
          if (confirmed && (!sent || !sent.sentKey || localKey === sent.sentKey)) {
            state = confirmed;
            editingId = null;
            syncAll();
            saveLocal();
          }
          setStatus(state.enabled
            ? "Puppet confirmed: Key Confusion is active."
            : "Puppet confirmed: Key Confusion is off.", "neutral");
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
        setStatus("Could not apply Key Confusion: " + errorText, "error");
      }

      // ---- Loading, subscriptions and lifecycle --------------------------
      function load(p) {
        pendingRequest = null;
        editingId = null;
        lastPreviewCode = null;
        clearConflict();
        resetFormFields();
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
        state = source ? SHARED.sanitiseKeyConfusion(source) : SHARED.keyConfusionDefaults();
        updateAvailability(p);
        syncAll();
        if (!p) setStatus("Choose a Puppet to configure Key Confusion.", "neutral");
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

      previewBox.addEventListener("keydown", onPreviewKeyDown);

      try {
        if (typeof workspace.appendChild === "function") workspace.appendChild(root);
        else if (typeof workspace.append === "function") workspace.append(root);
      } catch (_) {}

      load(context.getSelectedParticipant ? context.getSelectedParticipant() : null);

      return () => {
        if (destroyed) return;
        try { saveLocal(); } catch (_) {}
        destroyed = true;
        try { offParticipantStatus?.(); } catch (_) {}
        try { offSelection?.(); } catch (_) {}
        try { offResponse?.(); } catch (_) {}
        try { previewBox.removeEventListener("keydown", onPreviewKeyDown); } catch (_) {}
        try { root.remove?.(); } catch (_) {}
        rowDisable = [];
        baseDisable.length = 0;
      };
    }
  });

  console.info("[Puppet Client Key Confusion] browser interface control registered.");
})();
