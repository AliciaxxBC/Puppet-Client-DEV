/* Puppet Client Input Scrambler control: one ON/OFF toggle, one probability
 * slider, a concise explanation and a live local preview. Configuration
 * persists through the generic control-state path and applies on the selected
 * Puppet through the Input Scrambler executor. There is no manual key mapping.
 */
(() => {
  "use strict";

  const ROOT = window;
  if (!ROOT.PuppetClientControlPanel) {
    console.error("[Puppet Client Input Scrambler] Control panel is unavailable.");
    return;
  }
  const SHARED = ROOT.PuppetClientInputScramblerShared;
  const UI = ROOT.PuppetClientVisualEffectsUI;
  if (!SHARED || !UI ||
      typeof UI.make !== "function" || typeof UI.card !== "function" ||
      typeof UI.toggle !== "function" || typeof UI.slider !== "function" ||
      typeof UI.details !== "function" || typeof UI.button !== "function" ||
      typeof UI.status !== "function" || typeof UI.info !== "function") {
    console.error("[Puppet Client Input Scrambler] Shared control helpers are unavailable.");
    return;
  }

  const CONTROL_ID = SHARED.CONTROL_ID;
  const COMMAND_SET = CONTROL_ID + ".set";
  const SAMPLE_TEXT = "Hello there, this is a small secret message.";
  const clone = value => value == null ? value : JSON.parse(JSON.stringify(value));

  ROOT.PuppetClientControlPanel.registerControl({
    id: "input-scrambler",
    title: "Input Scrambler",
    description: "Randomly replace typed chat letters based on a chance percentage.",
    keywords: ["input", "scrambler", "scramble", "typing", "keyboard", "chance", "probability", "random", "letters", "chat", "controls"],

    mini: {
      title: "Input Scrambler",
      read(api) {
        return SHARED.sanitiseInputScrambler(api.get("state", null));
      },
      normalise(value) {
        return SHARED.sanitiseInputScrambler(value);
      },
      apply(api, nextState) {
        const payload = SHARED.normaliseInputScrambler(SHARED.sanitiseInputScrambler(nextState));
        if (!payload) throw new Error("Input Scrambler settings are invalid.");
        api.set("state", clone(payload));
        api.send(COMMAND_SET, clone(payload));
        return clone(payload);
      },
      controls: [
        { type: "toggle", key: "enabled", label: "Enable scrambling" },
        {
          type: "range", key: "chance", label: "Scramble chance",
          min: SHARED.MIN_CHANCE, max: SHARED.MAX_CHANCE, step: 1,
          format: value => Math.round(Number(value) || 0) + "%"
        }
      ]
    },

    mount(context, workspace) {
      let state = SHARED.inputScramblerDefaults();
      let selectedId = null;
      let selectedBonded = false;
      let pendingRequest = null;
      let destroyed = false;

      const tracks = [];
      const buttons = [];

      const root = UI.make("div", "pc-feature ve-feature pc-input-scrambler-control");
      if (!root) return undefined;
      root.setAttribute("data-control-id", CONTROL_ID);

      const sharedStyle = typeof UI.createStyleNode === "function" ? UI.createStyleNode() : null;
      if (sharedStyle) root.appendChild(sharedStyle);

      const localStyle = UI.make("style");
      localStyle.textContent = `
        .pc-input-scrambler-control .ve-is-readout{display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap;min-width:0;padding:11px 13px;border:1px solid var(--pc-border-accent);border-radius:var(--pc-radius-sm);background:radial-gradient(120% 150% at 0% 0%,rgba(var(--pc-accent-rgb),.16),transparent 58%),var(--pc-card-bg);box-shadow:inset 3px 0 0 var(--pc-accent),inset 0 1px 0 var(--pc-highlight-strong);color:var(--pc-text);font-size:12px;font-weight:600;line-height:1.45}
        .pc-input-scrambler-control .ve-is-readout-label{color:var(--pc-text-2);font-size:11.5px;letter-spacing:.01em}
        .pc-input-scrambler-control .ve-is-readout-value{font-size:18px;font-weight:800;color:var(--pc-accent-text);font-variant-numeric:tabular-nums;letter-spacing:-.01em}
        .pc-input-scrambler-control .ve-is-explanation{margin:0;padding:9px 11px;border:1px solid var(--pc-border);border-left:3px solid var(--pc-accent);border-radius:var(--pc-radius-sm);background:var(--pc-well-bg);box-shadow:var(--pc-shadow-inset);color:var(--pc-text-2);font-size:11.5px;line-height:1.5;overflow-wrap:anywhere}
        .pc-input-scrambler-control .ve-is-preview{display:grid;gap:9px;min-width:0;padding:12px;border:1px solid var(--pc-border-strong);border-radius:var(--pc-radius-md);background:linear-gradient(180deg,var(--pc-preview-top),var(--pc-preview-bottom));box-shadow:inset 0 1px 0 rgba(var(--pc-soft-rgb),.10),inset 0 2px 16px rgba(var(--pc-ink-rgb),.56)}
        .pc-input-scrambler-control .ve-is-preview-row{display:grid;gap:4px;min-width:0}
        .pc-input-scrambler-control .ve-is-preview-label{font-size:10.5px;font-weight:700;letter-spacing:.04em;text-transform:uppercase;color:var(--pc-text-3)}
        .pc-input-scrambler-control .ve-is-preview-text{margin:0;min-height:20px;padding:8px 10px;border:1px solid var(--pc-border);border-radius:var(--pc-radius-sm);background:var(--pc-well-bg);box-shadow:var(--pc-shadow-inset);color:var(--pc-text);font-size:12.5px;line-height:1.5;overflow-wrap:anywhere;word-break:break-word}
        .pc-input-scrambler-control .ve-is-preview-text.ve-is-scrambled{border-color:var(--pc-border-accent);color:var(--pc-accent-soft);font-weight:600}
        .pc-input-scrambler-control .ve-is-preview-actions{display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;min-width:0}
        .pc-input-scrambler-control .ve-is-preview-actions .ve-caption{flex:1 1 auto;min-width:0}
        @media(max-width:480px){
          .pc-input-scrambler-control .ve-is-readout{padding:10px 11px}
          .pc-input-scrambler-control .ve-is-preview{padding:10px}
        }
        @media(prefers-reduced-motion:reduce){
          .pc-input-scrambler-control *{transition:none}
        }
      `;
      root.appendChild(localStyle);

      function track(handle) {
        if (handle && typeof handle.setDisabled === "function") tracks.push(handle);
        return handle;
      }
      function trackButton(button) {
        if (button) buttons.push(button);
        return button;
      }
      function appendTo(parent, ...nodes) {
        for (const node of nodes) {
          if (node) parent.appendChild(node);
        }
        return parent;
      }
      function setDisabledAll(disabled) {
        for (const handle of tracks) {
          try { handle.setDisabled(disabled === true); } catch (_) {}
        }
        for (const button of buttons) {
          if (button) button.disabled = disabled === true;
        }
      }

      // ---- Header and activation -----------------------------------------
      const headerCard = UI.card({
        title: "Input Scrambler",
        description: "Randomly replace typed chat letters on the Puppet. Controls, shortcuts and chat submission are never changed."
      });
      const enableToggle = track(UI.toggle({
        label: "Enable Input Scrambler",
        description: "Scramble eligible letters as the Puppet types in chat.",
        checked: state.enabled === true,
        ariaLabel: "Enable Input Scrambler",
        onChange: checked => {
          if (destroyed) return;
          state = SHARED.sanitiseInputScrambler({ ...state, enabled: checked === true });
          syncControlsFromState();
          saveLocal();
          if (!sendState()) refreshStatusForConnection();
        }
      }));
      const targetInfo = UI.info("No Puppet selected. Choose one on Dashboard or in Tethering.");
      appendTo(headerCard.body, enableToggle.row, targetInfo);
      if (headerCard.section) root.appendChild(headerCard.section);

      // ---- Probability control -------------------------------------------
      const chanceCard = UI.card({
        title: "Scramble chance",
        description: "Each typed letter is checked separately. The exact number of changed letters varies naturally."
      });
      const chanceSlider = track(UI.slider({
        label: "Chance to replace a letter",
        min: SHARED.MIN_CHANCE,
        max: SHARED.MAX_CHANCE,
        step: 1,
        unit: "%",
        value: state.chance,
        ariaLabel: "Chance to replace a typed letter percent",
        onInput: value => {
          if (destroyed) return;
          state = SHARED.sanitiseInputScrambler({ ...state, chance: value });
          paint();
        },
        onChange: value => {
          if (destroyed) return;
          state = SHARED.sanitiseInputScrambler({ ...state, chance: value });
          paint();
          saveLocal();
          if (!sendState()) refreshStatusForConnection();
        }
      }));
      const readout = UI.make("div", "ve-is-readout");
      const readoutLabel = UI.make("span", "ve-is-readout-label", "Selected chance");
      const readoutValue = UI.make("strong", "ve-is-readout-value", state.chance + "%");
      appendTo(readout, readoutLabel, readoutValue);
      const explanation = UI.make("p", "ve-is-explanation", SHARED.chanceExplanation(state.chance));
      explanation.setAttribute("role", "status");
      explanation.setAttribute("aria-live", "polite");
      appendTo(chanceCard.body, chanceSlider.wrap, readout, explanation,
        UI.info("Only letters typed into the game chat box are eligible. Numbers, spaces, punctuation, Enter, Backspace, Delete, arrow keys, Tab, Escape, shortcuts and IME composition stay unchanged."));
      if (chanceCard.section) root.appendChild(chanceCard.section);

      // ---- Local preview --------------------------------------------------
      const previewCard = UI.card({
        title: "Preview",
        description: "See how the selected chance changes a short sample sentence."
      });
      const previewBox = UI.make("div", "ve-is-preview");
      const originalRow = UI.make("div", "ve-is-preview-row");
      appendTo(originalRow,
        UI.make("span", "ve-is-preview-label", "Typed sample"),
        UI.make("p", "ve-is-preview-text ve-is-original", SAMPLE_TEXT));
      const scrambledRow = UI.make("div", "ve-is-preview-row");
      const scrambledText = UI.make("p", "ve-is-preview-text ve-is-scrambled", SAMPLE_TEXT);
      scrambledText.setAttribute("aria-live", "polite");
      appendTo(scrambledRow,
        UI.make("span", "ve-is-preview-label", "Scrambled on Puppet"),
        scrambledText);
      const previewCaption = UI.make("span", "ve-caption", "Preview only — the sample is scrambled locally with the same chance logic.");
      const previewButton = UI.button({
        label: "Try again",
        variant: "secondary",
        title: "Scramble the sample sentence again with the current chance.",
        onClick: () => {
          if (destroyed) return;
          paintPreview();
        }
      });
      const previewActions = UI.make("div", "ve-is-preview-actions");
      appendTo(previewActions, previewCaption, previewButton);
      appendTo(previewBox, originalRow, scrambledRow, previewActions);
      appendTo(previewCard.body, previewBox);
      if (previewCard.section) root.appendChild(previewCard.section);

      // ---- Help ------------------------------------------------------------
      const helpDetails = UI.details({
        summary: "How scrambling works",
        open: false,
        children: [
          UI.info("The chance is a probability, not a fixed interval. At 10%, about one in ten eligible letters is replaced; the exact result varies naturally."),
          UI.info("Each replaced letter becomes a different random letter. Upper case stays upper case and lower case stays lower case."),
          UI.info("The Puppet applies the chance locally to the game chat input (#InputChat). Input Scrambler never changes already sent messages, Puppet Client settings, passwords or unrelated browser inputs."),
          UI.info("If the Puppet disconnects, saved settings stay local and apply again after the tether is verified.")
        ]
      });
      if (helpDetails.details) root.appendChild(helpDetails.details);

      // ---- Status and reset ------------------------------------------------
      const statusCtl = UI.status();
      const resetButton = trackButton(UI.button({
        label: "Reset to defaults",
        variant: "secondary",
        title: "Turn Input Scrambler off and restore a 10% chance.",
        onClick: resetDefaults
      }));
      const actions = UI.make("div", "ve-actions");
      appendTo(actions, statusCtl.node, resetButton);
      root.appendChild(actions);

      // ---- State painting --------------------------------------------------
      function paintPreview() {
        const scrambled = SHARED.scrambleInputText(SAMPLE_TEXT, state.chance, Math.random);
        scrambledText.textContent = scrambled;
        if (previewCaption) {
          previewCaption.textContent = state.chance <= 0
            ? "At 0% the sample stays unchanged. Preview only."
            : "Preview only — the sample is scrambled locally with the same chance logic.";
        }
      }

      function paint() {
        readoutValue.textContent = state.chance + "%";
        explanation.textContent = SHARED.chanceExplanation(state.chance);
        paintPreview();
      }

      function syncControlsFromState() {
        enableToggle.input.checked = state.enabled === true;
        chanceSlider.set(state.chance);
        paint();
      }

      function setStatus(text, tone) {
        try { statusCtl.set(text, tone || "neutral"); } catch (_) {}
      }

      function refreshStatusForConnection() {
        const p = context.getSelectedParticipant?.();
        if (!p) {
          setStatus("Choose a Puppet to configure Input Scrambler.", "neutral");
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
          ? "Input Scrambler is enabled in your saved settings."
          : "Preview ready. Enable Input Scrambler to apply it.", "neutral");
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
        try {
          ROOT.PuppetClientMiniShared?.publish?.(CONTROL_ID, String(selectedId), "workspace", clone(state));
        } catch (_) {}
      }

      function sendState() {
        if (destroyed) return false;
        const p = context.getSelectedParticipant?.();
        if (!p || !p.bonded) {
          if (!p) setStatus("Choose a Puppet to configure Input Scrambler.", "neutral");
          else setStatus("Puppet tether is not verified. Settings stay saved locally until it reconnects.", "pending");
          return false;
        }
        const payload = SHARED.normaliseInputScrambler(state);
        if (!payload) {
          setStatus("Input Scrambler settings are invalid. Check the value and try again.", "error");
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
          setStatus(payload.enabled ? "Applying Input Scrambler to the Puppet…" : "Turning Input Scrambler off on the Puppet…", "pending");
          return true;
        } catch (error) {
          pendingRequest = null;
          setStatus("Could not send Input Scrambler settings: " + (error && error.message ? error.message : String(error)), "error");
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
            confirmed = SHARED.normaliseInputScrambler(message.result);
          }
          const localKey = JSON.stringify(SHARED.sanitiseInputScrambler(state));
          if (confirmed && (!sent || !sent.sentKey || localKey === sent.sentKey)) {
            state = confirmed;
            syncControlsFromState();
            saveLocal();
          }
          setStatus(state.enabled
            ? "Puppet confirmed: Input Scrambler is active."
            : "Puppet confirmed: Input Scrambler is off.", "neutral");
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
        setStatus("Could not apply Input Scrambler: " + errorText, "error");
      }

      function resetDefaults() {
        if (destroyed) return;
        state = SHARED.inputScramblerDefaults();
        syncControlsFromState();
        saveLocal();
        if (!sendState()) refreshStatusForConnection();
      }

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
          } catch (_) {}
          if (!source) {
            try {
              const saved = typeof context.getSetting === "function" ? context.getSetting("state", null, p.id) : null;
              if (saved && typeof saved === "object" && !Array.isArray(saved)) source = saved;
            } catch (_) {}
          }
        }
        state = source ? SHARED.sanitiseInputScrambler(source) : SHARED.inputScramblerDefaults();
        syncControlsFromState();
        updateAvailability(p);
        if (!p) setStatus("Choose a Puppet to configure Input Scrambler.", "neutral");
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
          }) : null;

      const offMini = ROOT.PuppetClientMiniShared?.subscribe?.(CONTROL_ID, event => {
        if (destroyed || !event || event.source !== "mini" ||
            !selectedId || String(event.peerId) !== String(selectedId)) return;
        state = SHARED.sanitiseInputScrambler(event.state);
        syncControlsFromState();
        if (selectedBonded) setStatus("Updated from pinned controls.", "neutral");
      });

      try {
        if (typeof workspace.appendChild === "function") workspace.appendChild(root);
        else if (typeof workspace.append === "function") workspace.append(root);
      } catch (_) {}
      load(typeof context.getSelectedParticipant === "function" ? context.getSelectedParticipant() : null);

      return () => {
        if (destroyed) return;
        try { saveLocal(); } catch (_) {}
        destroyed = true;
        try { offMini?.(); } catch (_) {}
        try { offParticipantStatus?.(); } catch (_) {}
        try { offSelection?.(); } catch (_) {}
        try { offResponse?.(); } catch (_) {}
        try { root.remove?.(); } catch (_) {}
      };
    }
  });

  console.info("[Puppet Client Input Scrambler] browser interface control registered.");
})();
