/* Puppet Client Chat Scrambler control: choose a scrambling style, intensity
 * and preset with a live original-versus-scrambled preview. Settings persist
 * through the generic control-state path and apply to the selected Puppet's
 * own chat display through the Chat Scrambler executor.
 */
(() => {
  "use strict";

  const ROOT = window;
  if (!ROOT.PuppetClientControlPanel) {
    console.error("[Puppet Client Chat Scrambler] Control panel is unavailable.");
    return;
  }
  const SHARED = ROOT.PuppetClientChatScramblerShared;
  const UI = ROOT.PuppetClientVisualEffectsUI;
  if (!SHARED || !UI ||
      typeof UI.make !== "function" || typeof UI.card !== "function" ||
      typeof UI.toggle !== "function" || typeof UI.slider !== "function" ||
      typeof UI.segmented !== "function" || typeof UI.select !== "function" ||
      typeof UI.button !== "function" || typeof UI.info !== "function" ||
      typeof UI.status !== "function" || typeof UI.createStyleNode !== "function") {
    console.error("[Puppet Client Chat Scrambler] Shared control helpers are unavailable.");
    return;
  }

  const CONTROL_ID = "chat-scrambler";
  const COMMAND_SET = "chat-scrambler.set";
  const clone = value => value == null ? value : JSON.parse(JSON.stringify(value));

  const SAMPLE_LINES = Object.freeze([
    Object.freeze({ name: "Mistress", text: "Hello! Can you hear me clearly?" }),
    Object.freeze({ name: "Puppet", text: "Please untie me right now…" }),
    Object.freeze({ name: "", text: "*tries to wriggle free*" })
  ]);

  ROOT.PuppetClientControlPanel.registerControl({
    id: "chat-scrambler",
    title: "Chat Scrambler",
    description: "Scramble how chat messages look on the Puppet's screen only.",
    keywords: ["chat", "scrambler", "scramble", "message", "text", "display", "visual", "read", "glitch", "corrupt", "symbols"],

    mini: {
      title: "Chat Scrambler",
      read(api) {
        return SHARED.sanitiseChatScrambler(api.get("state", null));
      },
      normalise(value) {
        return SHARED.sanitiseChatScrambler(value);
      },
      apply(api, nextState) {
        const draft = SHARED.sanitiseChatScrambler(nextState);
        draft.preset = SHARED.matchNamedPreset(draft.style, draft.intensity);
        const payload = SHARED.normaliseChatScrambler(draft);
        if (!payload) throw new Error("Chat Scrambler settings are invalid.");
        api.set("state", clone(payload));
        api.send(COMMAND_SET, clone(payload));
        return clone(payload);
      },
      controls: [
        { type: "toggle", key: "enabled", label: "Enable scrambling" },
        {
          type: "range", key: "intensity", label: "Intensity",
          min: 0, max: SHARED.MAX_INTENSITY, step: 1,
          format: value => Math.round(Number(value) || 0) + "%"
        },
        {
          type: "select", key: "style", label: "Style",
          options: SHARED.STYLES.map(name => ({
            value: name,
            label: SHARED.STYLE_META[name] ? SHARED.STYLE_META[name].label : name
          }))
        }
      ]
    },

    mount(context, workspace) {
      const doc = ROOT.document || (typeof document !== "undefined" ? document : null);
      let state = SHARED.chatScramblerDefaults();
      let selectedId = null;
      let selectedBonded = false;
      let pendingRequest = null;
      let destroyed = false;

      const handles = [];
      const buttons = [];

      const root = UI.make("div", "pc-feature ve-feature pc-chat-scrambler-control");
      root.setAttribute("data-control-id", CONTROL_ID);

      const sharedStyle = UI.createStyleNode();
      if (sharedStyle) root.appendChild(sharedStyle);

      const localStyle = UI.make("style");
      localStyle.textContent = `
        .pc-chat-scrambler-control .ve-cs-preview{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px;min-width:0}
        .pc-chat-scrambler-control .ve-cs-column{display:grid;gap:7px;align-content:start;min-width:0;padding:11px 12px;border:1px solid var(--pc-border);border-radius:var(--pc-radius-sm);background:linear-gradient(180deg,var(--pc-preview-top),var(--pc-preview-bottom));box-shadow:var(--pc-shadow-inset)}
        .pc-chat-scrambler-control .ve-cs-column--scrambled{border-color:var(--pc-border-accent);background:radial-gradient(120% 150% at 0% 0%,rgba(var(--pc-accent-rgb),.10),transparent 60%),linear-gradient(180deg,var(--pc-preview-top),var(--pc-preview-bottom))}
        .pc-chat-scrambler-control .ve-cs-column-title{font-size:10.5px;font-weight:700;letter-spacing:.08em;text-transform:uppercase;color:var(--pc-text-3);margin:0}
        .pc-chat-scrambler-control .ve-cs-line{font-size:12px;line-height:1.5;color:var(--pc-text);overflow-wrap:anywhere;min-height:1.5em;margin:0}
        .pc-chat-scrambler-control .ve-cs-line--scrambled{color:var(--pc-accent-soft);font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;letter-spacing:.01em}
        .pc-chat-scrambler-control .ve-cs-preview-caption{flex:1 1 auto;min-width:0;align-self:center}
        .pc-chat-scrambler-control .ve-cs-actions{display:flex;align-items:center;flex-wrap:wrap;gap:8px;min-width:0}
        .pc-chat-scrambler-control .ve-cs-custom-field[hidden]{display:none}
        .pc-chat-scrambler-control .ve-cs-custom-input{width:100%;min-width:0;box-sizing:border-box;font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;letter-spacing:.04em}
        .pc-chat-scrambler-control .ve-cs-reset-row{align-items:center}
        .pc-chat-scrambler-control .ve-cs-reset-row .ve-status{flex:1 1 auto}
        @media(max-width:480px){
          .pc-chat-scrambler-control .ve-cs-preview{grid-template-columns:1fr}
        }
        @media(prefers-reduced-motion:reduce){
          .pc-chat-scrambler-control *{transition:none}
        }
      `;
      root.appendChild(localStyle);

      function appendTo(parent, ...nodes) {
        for (const node of nodes) {
          if (node) parent.appendChild(node);
        }
        return parent;
      }

      function track(handle) {
        if (handle && typeof handle.setDisabled === "function") handles.push(handle);
        return handle;
      }

      function trackButton(button) {
        if (button) buttons.push(button);
        return button;
      }

      function setHidden(node, hidden) {
        if (!node) return;
        if (node.hidden !== undefined) node.hidden = hidden === true;
        if (node.style) node.style.display = hidden === true ? "none" : "";
        if (typeof node.setAttribute === "function") {
          node.setAttribute("aria-hidden", hidden === true ? "true" : "false");
        }
      }

      function setDisabledAll(disabled) {
        for (const handle of handles) {
          try { handle.setDisabled(disabled === true); } catch {}
        }
        for (const button of buttons) {
          if (button) button.disabled = disabled === true;
        }
      }

      // ---- Header card ---------------------------------------------------
      const headerCard = UI.card({
        title: "Chat Scrambler",
        description: "Scramble chat messages on the Puppet's screen only. Sent and received messages stay unchanged for everyone else."
      });
      const enableToggle = track(UI.toggle({
        label: "Enable Chat Scrambler",
        description: "Scramble the Puppet's displayed chat messages with the style below.",
        checked: state.enabled === true,
        ariaLabel: "Enable Chat Scrambler",
        onChange: checked => {
          if (destroyed) return;
          state = SHARED.sanitiseChatScrambler({ ...state, enabled: checked === true });
          syncControlsFromState();
          saveLocal();
          if (!sendState()) refreshStatusForConnection();
        }
      }));
      const targetInfo = UI.info("No Puppet selected. Choose one on Dashboard or in Tethering.");
      appendTo(headerCard.body, enableToggle.row, targetInfo,
        UI.info("This is a local display effect. It never changes what is sent to the chat room, what other players see, or the chat input box."));
      if (headerCard.section) root.appendChild(headerCard.section);

      // ---- Presets card --------------------------------------------------
      const presetCard = UI.card({
        title: "Presets",
        description: "Start from a ready-made look, then refine the style and intensity if you like."
      });
      const presetCtl = track(UI.segmented({
        label: "Scrambling preset",
        options: SHARED.PRESETS.map(name => ({
          value: name,
          label: SHARED.PRESET_META[name].label,
          title: SHARED.PRESET_META[name].description
        })),
        value: state.preset,
        ariaLabel: "Chat Scrambler preset",
        onChange: value => {
          if (destroyed) return;
          if (!SHARED.PRESETS.includes(value)) return;
          state = SHARED.applyPreset(state, value);
          syncControlsFromState();
          saveLocal();
          if (!sendState()) refreshStatusForConnection();
        }
      }));
      const presetDescription = UI.make("p", "ve-caption ve-cs-preset-description", "");
      appendTo(presetCard.body, presetCtl.wrap, presetDescription);
      if (presetCard.section) root.appendChild(presetCard.section);

      // ---- Style and intensity card --------------------------------------
      const styleCard = UI.card({
        title: "Style and intensity",
        description: "Choose how characters are scrambled and how much of the message is affected."
      });
      const styleCtl = track(UI.select({
        label: "Scrambling style",
        ariaLabel: "Scrambling style",
        options: SHARED.STYLES.map(name => ({
          value: name,
          label: SHARED.STYLE_META[name].label
        })),
        value: state.style,
        onChange: value => {
          if (destroyed) return;
          if (!SHARED.STYLES.includes(value)) return;
          state = SHARED.sanitiseChatScrambler({
            ...state,
            style: value,
            preset: SHARED.matchNamedPreset(value, state.intensity)
          });
          syncControlsFromState();
          saveLocal();
          if (!sendState()) refreshStatusForConnection();
        }
      }));
      const styleDescription = UI.make("p", "ve-caption ve-cs-style-description", "");
      const intensityCtl = track(UI.slider({
        label: "Intensity",
        ariaLabel: "Scrambling intensity",
        min: 0,
        max: SHARED.MAX_INTENSITY,
        step: 1,
        unit: "%",
        value: state.intensity,
        onInput: value => {
          if (destroyed) return;
          setIntensity(value);
          refreshCoupledControls();
        },
        onChange: value => {
          if (destroyed) return;
          setIntensity(value);
          refreshCoupledControls();
          saveLocal();
          if (!sendState()) refreshStatusForConnection();
        }
      }));
      const customField = UI.make("div", "ve-field ve-cs-custom-field");
      const customLabel = UI.make("span", "ve-field-label", "Custom symbols");
      const customInput = UI.make("input", "pc-input ve-cs-custom-input");
      customInput.type = "text";
      customInput.maxLength = SHARED.MAX_CUSTOM_SYMBOLS;
      customInput.value = state.customSymbols;
      customInput.setAttribute("aria-label", "Custom scrambling symbols");
      customInput.setAttribute("autocomplete", "off");
      customInput.addEventListener("input", () => {
        if (destroyed) return;
        state = SHARED.sanitiseChatScrambler({ ...state, customSymbols: customInput.value });
        refreshPreview();
        refreshDescriptions();
      });
      customInput.addEventListener("change", () => {
        if (destroyed) return;
        state = SHARED.sanitiseChatScrambler({ ...state, customSymbols: customInput.value });
        customInput.value = state.customSymbols;
        refreshPreview();
        refreshDescriptions();
        saveLocal();
        if (!sendState()) refreshStatusForConnection();
      });
      track({
        setDisabled(disabled) {
          customInput.disabled = disabled === true;
        }
      });
      appendTo(customField, customLabel, customInput);
      appendTo(styleCard.body, styleCtl.wrap, styleDescription, intensityCtl.wrap, customField);
      if (styleCard.section) root.appendChild(styleCard.section);

      // ---- Live preview card ---------------------------------------------
      const previewCard = UI.card({
        title: "Live preview",
        description: "Compare example messages before changing the Puppet's chat display."
      });
      const previewBox = UI.make("div", "ve-cs-preview");
      const originalCol = UI.make("div", "ve-cs-column ve-cs-column--original");
      const scrambledCol = UI.make("div", "ve-cs-column ve-cs-column--scrambled");
      appendTo(originalCol, UI.make("p", "ve-cs-column-title", "Original message"));
      appendTo(scrambledCol, UI.make("p", "ve-cs-column-title", "Scrambled on Puppet"));
      const originalLines = [];
      const scrambledLines = [];
      for (let index = 0; index < SAMPLE_LINES.length; index += 1) {
        const original = UI.make("p", "ve-cs-line ve-cs-line--original", "");
        original.setAttribute("data-preview", "original");
        original.setAttribute("data-slot", String(index));
        const scrambled = UI.make("p", "ve-cs-line ve-cs-line--scrambled", "");
        scrambled.setAttribute("data-preview", "scrambled");
        scrambled.setAttribute("data-slot", String(index));
        originalLines.push(original);
        scrambledLines.push(scrambled);
        appendTo(originalCol, original);
        appendTo(scrambledCol, scrambled);
      }
      appendTo(previewBox, originalCol, scrambledCol);
      const previewCaption = UI.make("p", "ve-caption ve-cs-preview-caption", "");
      const reshuffleButton = UI.button({
        label: "Reshuffle preview",
        variant: "secondary",
        title: "Generate a new random preview with the current settings.",
        onClick: () => {
          if (destroyed) return;
          refreshPreview();
        }
      });
      const previewActions = UI.make("div", "ve-cs-actions");
      appendTo(previewActions, previewCaption, reshuffleButton);
      appendTo(previewCard.body, previewBox, previewActions,
        UI.info("Preview only — the actual Puppet chat is changed only while Chat Scrambler is enabled there. Message names, timestamps and chat controls are kept."));
      if (previewCard.section) root.appendChild(previewCard.section);

      // ---- Status and reset ----------------------------------------------
      const statusCtl = UI.status();
      const resetButton = trackButton(UI.button({
        label: "Reset to defaults",
        variant: "secondary",
        title: "Restore the default style and intensity and turn Chat Scrambler off.",
        onClick: resetDefaults
      }));
      const actions = UI.make("div", "ve-row ve-cs-reset-row");
      appendTo(actions, statusCtl.node, resetButton);
      root.appendChild(actions);

      function setStatus(text, tone) {
        try { statusCtl.set(text, tone || "neutral"); } catch {}
      }

      function refreshStatusForConnection() {
        const p = context.getSelectedParticipant?.();
        if (!p) {
          setStatus("Choose a Puppet to configure Chat Scrambler.", "neutral");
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
          ? "Chat Scrambler is enabled in your saved settings."
          : "Preview ready. Enable Chat Scrambler to apply it.", "neutral");
      }

      function refreshDescriptions() {
        if (styleDescription) {
          const meta = SHARED.STYLE_META[state.style];
          styleDescription.textContent = meta ? meta.description : "";
        }
        if (presetDescription) {
          const meta = SHARED.PRESET_META[state.preset];
          presetDescription.textContent = meta ? meta.description : "";
        }
        setHidden(customField, state.style !== "custom");
      }

      function refreshPreview() {
        for (let index = 0; index < SAMPLE_LINES.length; index += 1) {
          const sample = SAMPLE_LINES[index];
          const prefix = sample.name ? sample.name + ": " : "";
          if (originalLines[index]) originalLines[index].textContent = prefix + sample.text;
          if (scrambledLines[index]) {
            scrambledLines[index].textContent = prefix + SHARED.scrambleText(sample.text, state, Math.random);
          }
        }
        if (previewCaption) {
          const styleLabel = SHARED.STYLE_META[state.style]?.label || state.style;
          const presetLabel = SHARED.PRESET_META[state.preset]?.label || state.preset;
          previewCaption.textContent = (state.enabled ? "Live preview" : "Preview — not active") +
            " · " + presetLabel + " · " + styleLabel + " · " + state.intensity + "% intensity";
        }
      }

      function setIntensity(value) {
        const intensity = SHARED.sanitiseChatScrambler({ ...state, intensity: value }).intensity;
        state = SHARED.sanitiseChatScrambler({
          ...state,
          intensity,
          preset: SHARED.matchNamedPreset(state.style, intensity)
        });
      }

      function refreshCoupledControls() {
        if (presetCtl) presetCtl.set(state.preset);
        refreshDescriptions();
        refreshPreview();
      }

      function syncControlsFromState() {
        if (enableToggle && enableToggle.input) enableToggle.input.checked = state.enabled === true;
        if (presetCtl) presetCtl.set(state.preset);
        if (styleCtl) styleCtl.set(state.style);
        if (intensityCtl) intensityCtl.set(state.intensity);
        if (customInput && (!doc || doc.activeElement !== customInput)) {
          customInput.value = state.customSymbols;
        }
        refreshDescriptions();
        refreshPreview();
      }

      function saveLocal() {
        if (!selectedId) return;
        try {
          context.setSetting("state", clone(state), selectedId);
        } catch {}
        try {
          ROOT.PuppetClientMiniShared?.publish?.(CONTROL_ID, String(selectedId), "workspace", clone(state));
        } catch {}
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
          if (!p) setStatus("Choose a Puppet to configure Chat Scrambler.", "neutral");
          else setStatus("Puppet tether is not verified. Settings stay saved locally until it reconnects.", "pending");
          return false;
        }
        const payload = SHARED.normaliseChatScrambler(state);
        if (!payload) {
          setStatus("Chat Scrambler settings are invalid. Check the values and try again.", "error");
          return false;
        }
        try {
          const requestId = context.sendCommand(COMMAND_SET, clone(payload), p.id);
          pendingRequest = {
            requestId: requestId == null ? null : String(requestId),
            peerId: String(p.id),
            sentKey: JSON.stringify(payload)
          };
          setStatus(payload.enabled ? "Applying Chat Scrambler to the Puppet…" : "Turning Chat Scrambler off on the Puppet…", "pending");
          return true;
        } catch (error) {
          pendingRequest = null;
          setStatus("Could not send Chat Scrambler settings: " +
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
          } catch {}
        }
        const status = message.status;
        if (status === "ok") {
          const sent = pendingRequest;
          pendingRequest = null;
          let confirmed = null;
          if (message.result && typeof message.result === "object") {
            confirmed = SHARED.normaliseChatScrambler(message.result);
          }
          const localKey = JSON.stringify(SHARED.sanitiseChatScrambler(state));
          if (confirmed && (!sent || !sent.sentKey || localKey === sent.sentKey)) {
            state = confirmed;
            syncControlsFromState();
            saveLocal();
          }
          setStatus(state.enabled
            ? "Puppet confirmed: Chat Scrambler is active."
            : "Puppet confirmed: Chat Scrambler is off.", "neutral");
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
        setStatus("Could not apply Chat Scrambler: " + errorText, "error");
      }

      function resetDefaults() {
        if (destroyed) return;
        state = SHARED.chatScramblerDefaults();
        syncControlsFromState();
        saveLocal();
        if (!sendState()) refreshStatusForConnection();
      }

      // ---- Loading, subscriptions and lifecycle --------------------------
      function load(p) {
        pendingRequest = null;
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
          } catch {}
          if (!source) {
            try {
              const saved = typeof context.getSetting === "function" ? context.getSetting("state", null, p.id) : null;
              if (saved && typeof saved === "object" && !Array.isArray(saved)) source = saved;
            } catch {}
          }
        }
        state = source ? SHARED.sanitiseChatScrambler(source) : SHARED.chatScramblerDefaults();
        syncControlsFromState();
        updateAvailability(p);
        if (!p) setStatus("Choose a Puppet to configure Chat Scrambler.", "neutral");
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
        state = SHARED.sanitiseChatScrambler(event.state);
        syncControlsFromState();
        if (selectedBonded) setStatus("Updated from pinned controls.", "neutral");
      });

      try {
        if (typeof workspace.appendChild === "function") workspace.appendChild(root);
        else if (typeof workspace.append === "function") workspace.append(root);
      } catch {}

      load(context.getSelectedParticipant ? context.getSelectedParticipant() : null);

      return () => {
        if (destroyed) return;
        try { saveLocal(); } catch {}
        destroyed = true;
        try { offMini?.(); } catch {}
        try { offSelection?.(); } catch {}
        try { offResponse?.(); } catch {}
        try { offParticipantStatus?.(); } catch {}
        try {
          if (root && typeof root.remove === "function") root.remove();
          else if (root && root.parentNode && typeof root.parentNode.removeChild === "function") {
            root.parentNode.removeChild(root);
          }
        } catch {}
        try { localStyle?.remove?.(); } catch {}
      };
    }
  });

  console.info("[Puppet Client Chat Scrambler] Browser interface control registered.");
})();
