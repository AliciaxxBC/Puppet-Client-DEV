/* Puppet Client Perception workspace: three intuitive local illusion choices
 * (Cannot Notice Clothing Changes, Cannot Notice Restraints and the derived
 * combined Both option). Settings persist through the generic control-state
 * path and are applied locally by the Puppet executor; the workspace and the
 * Universal Pinned Mini Controls window share the same state.
 */
(() => {
  "use strict";

  const ROOT = window;
  if (!ROOT.PuppetClientControlPanel) {
    console.error("[Puppet Client Perception] Control panel is unavailable.");
    return;
  }
  const SHARED = ROOT.PuppetClientPerceptionShared;
  const UI = ROOT.PuppetClientVisualEffectsUI;
  if (!SHARED ||
      typeof SHARED.defaults !== "function" ||
      typeof SHARED.sanitise !== "function" ||
      typeof SHARED.normalise !== "function" ||
      typeof SHARED.isActive !== "function" ||
      typeof SHARED.isBoth !== "function" ||
      typeof SHARED.applyChoice !== "function" ||
      typeof SHARED.setBoth !== "function" ||
      typeof SHARED.clone !== "function" ||
      !UI || typeof UI.make !== "function" ||
      typeof UI.card !== "function" || typeof UI.toggle !== "function" ||
      typeof UI.status !== "function" || typeof UI.createStyleNode !== "function") {
    console.error("[Puppet Client Perception] Shared control helpers are unavailable.");
    return;
  }

  const CONTROL_ID = "perception";
  const COMMAND_SET = "perception.set";

  const OPTION_COPY = Object.freeze({
    clothing: Object.freeze({
      title: "Cannot Notice Clothing Changes",
      description: "Your appearance stays the same on your screen when others change your clothes.",
      toggleDescription: "Keep showing the outfit you had when this was turned on."
    }),
    restraints: Object.freeze({
      title: "Cannot Notice Restraints",
      description: "New restraints remain hidden on your screen, including the pose changes they cause.",
      toggleDescription: "Keep new restraints and their forced pose hidden on your screen."
    }),
    both: Object.freeze({
      title: "Cannot Notice Clothing or Restraint Changes",
      description: "Hide clothing and restraint changes from your local view.",
      toggleDescription: "Turn Clothing Changes and Restraint Changes on or off together."
    })
  });

  ROOT.PuppetClientControlPanel.registerControl({
    id: "perception",
    title: "Perception",
    description: "Hide clothing and restraint changes from the Puppet's own view.",
    keywords: ["perception", "clothing", "clothes", "restraint", "restraints", "bondage", "illusion", "appearance", "pose", "chat", "awareness", "hide", "not notice"],

    mini: {
      title: "Perception",
      width: 228,
      read(api) {
        let source = null;
        const record = api.getControlState?.();
        if (record && record.payload && typeof record.payload === "object" &&
            typeof record.payload.clothing === "boolean" &&
            typeof record.payload.restraints === "boolean") {
          source = record.payload;
        }
        if (!source) {
          const saved = api.get("state", null);
          if (saved && typeof saved === "object" && !Array.isArray(saved)) source = saved;
        }
        return source ? SHARED.sanitise(source) : SHARED.defaults();
      },
      normalise(state) {
        return SHARED.sanitise(state);
      },
      apply(api, nextState) {
        const payload = SHARED.normalise(nextState);
        if (!payload) throw new Error("Perception settings are invalid.");
        api.set("state", SHARED.clone(payload));
        api.send(COMMAND_SET, SHARED.clone(payload));
        return SHARED.clone(payload);
      },
      controls: [
        {
          type: "toggle", key: "clothing", label: "Clothing Changes",
          get: state => !!state && state.clothing === true,
          set: (state, value) => SHARED.applyChoice(state, "clothing", value === true)
        },
        {
          type: "toggle", key: "restraints", label: "Restraint Changes",
          get: state => !!state && state.restraints === true,
          set: (state, value) => SHARED.applyChoice(state, "restraints", value === true)
        },
        {
          type: "toggle", key: "both", label: "Both",
          get: state => SHARED.isBoth(state),
          set: (state, value) => SHARED.setBoth(state, value === true)
        }
      ]
    },

    mount(context, workspace) {
      let state = SHARED.defaults();
      let selectedId = null;
      let selectedBonded = false;
      let pendingRequest = null;
      let destroyed = false;

      const handles = [];
      const pills = {};
      const cards = {};

      const root = UI.make("div", "pc-feature ve-feature pc-perception");
      if (!root) return () => {};
      root.setAttribute("data-control-id", CONTROL_ID);

      const sharedStyle = UI.createStyleNode();
      if (sharedStyle) root.appendChild(sharedStyle);

      const localStyle = UI.make("style");
      if (localStyle) {
        localStyle.textContent = `
        .pc-perception .pc-perception-card{position:relative;overflow:hidden;transition:border-color var(--pc-ease),box-shadow var(--pc-ease),background var(--pc-ease)}
        .pc-perception .pc-perception-card::before{content:"";position:absolute;left:0;top:10px;bottom:10px;width:3px;border-radius:0 3px 3px 0;background:linear-gradient(180deg,var(--pc-accent-text),var(--pc-accent));opacity:0;transition:opacity var(--pc-ease);pointer-events:none}
        .pc-perception .pc-perception-card--active{border-color:var(--pc-border-accent);background:radial-gradient(120% 150% at 0% 0%,rgba(var(--pc-accent-rgb),.12),transparent 58%),var(--pc-card-bg);box-shadow:inset 0 1px 0 var(--pc-highlight-strong),var(--pc-shadow-raised)}
        .pc-perception .pc-perception-card--active::before{opacity:1}
        .pc-perception .pc-perception-card--both{background:radial-gradient(120% 160% at 100% 0%,rgba(var(--pc-accent-rgb),.07),transparent 58%),var(--pc-card-bg)}
        .pc-perception .pc-perception-card--both.pc-perception-card--active{background:radial-gradient(120% 150% at 0% 0%,rgba(var(--pc-accent-rgb),.16),transparent 60%),radial-gradient(120% 160% at 100% 0%,rgba(var(--pc-accent-rgb),.08),transparent 58%),var(--pc-card-bg)}
        .pc-perception .pc-perception-head{display:flex;align-items:flex-start;justify-content:space-between;gap:10px;flex-wrap:wrap;min-width:0}
        .pc-perception .pc-perception-copy{display:grid;gap:3px;min-width:0}
        .pc-perception .pc-perception-kicker{display:inline-flex;align-items:center;align-self:flex-start;min-height:16px;padding:0 7px;margin-bottom:2px;border:1px solid var(--pc-border-accent);border-radius:var(--pc-radius-pill);background:var(--pc-accent-tint);color:var(--pc-accent-text);font-size:9.5px;font-weight:700;letter-spacing:.09em;text-transform:uppercase;line-height:1.2}
        .pc-perception .pc-perception-title{font-size:14px;font-weight:700;letter-spacing:-.01em;line-height:1.3;color:var(--pc-text);margin:0}
        .pc-perception .pc-perception-card--active .pc-perception-title{color:var(--pc-accent-soft)}
        .pc-perception .pc-perception-desc{font-size:11.5px;line-height:1.5;color:var(--pc-text-3);margin:0;max-width:62ch}
        .pc-perception .pc-perception-pill{flex:0 0 auto;margin-top:1px;min-width:46px;justify-content:center;letter-spacing:.02em}
        .pc-perception .pc-perception-note{font-size:11px;line-height:1.5;color:var(--pc-text-3);margin:0;max-width:62ch}
        .pc-perception .pc-perception-both-note{padding-left:9px;border-left:2px solid var(--pc-border-accent);color:var(--pc-text-3)}
        .pc-perception .pc-perception-target{font-size:11.5px;line-height:1.45;color:var(--pc-text-2);margin:0;overflow-wrap:anywhere}
        .pc-perception .pc-perception-footer{display:grid;gap:6px;min-width:0}
        .pc-perception .pc-perception-footer .ve-status{min-height:18px}
        @media(max-width:480px){
          .pc-perception .pc-perception-head{gap:8px}
        }
        @media(prefers-reduced-motion:reduce){
          .pc-perception .pc-perception-card,.pc-perception .pc-perception-card::before{transition:none}
        }
        @media(forced-colors:active){
          .pc-perception .pc-perception-card--active{border-color:Highlight}
        }
      `;
        root.appendChild(localStyle);
      }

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

      function setDisabledAll(disabled) {
        for (const handle of handles) {
          try { handle.setDisabled(disabled === true); } catch {}
        }
      }

      function buildCard(options) {
        const card = UI.card({ className: "pc-perception-card" + (options.key === "both" ? " pc-perception-card--both" : "") });
        card.section.setAttribute("data-perception-setting", options.key);
        const head = UI.make("div", "pc-perception-head");
        const copy = UI.make("div", "pc-perception-copy");
        if (options.key === "both") {
          const kicker = UI.make("span", "pc-perception-kicker", "Both");
          if (kicker) copy.appendChild(kicker);
        }
        appendTo(copy,
          UI.make("h2", "pc-feature-title pc-perception-title", options.copy.title),
          UI.make("p", "pc-feature-desc pc-perception-desc", options.copy.description)
        );
        const stateDot = UI.make("span", "pc-pill pc-pill--muted pc-perception-pill", "Off");
        stateDot.setAttribute("data-control-state", "off");
        appendTo(head, copy, stateDot);
        appendTo(card.body, head);
        pills[options.key] = stateDot;
        cards[options.key] = card;
        return card;
      }

      function setPill(key, active) {
        const pill = pills[key];
        if (!pill) return;
        const text = active ? "On" : "Off";
        if (pill.textContent !== text) pill.textContent = text;
        pill.className = "pc-pill pc-perception-pill " + (active ? "pc-pill--accent" : "pc-pill--muted");
        pill.setAttribute("data-control-state", active ? "on" : "off");
      }

      // ---- Target status and footer ---------------------------------------
      const targetInfo = UI.make("p", "pc-perception-target", "No Puppet selected. Choose one on Dashboard or in Tethering.");
      if (targetInfo) targetInfo.setAttribute("aria-live", "polite");
      const footer = UI.make("div", "pc-perception-footer");
      const statusCtl = UI.status();
      appendTo(footer, statusCtl.node,
        UI.make("p", "pc-perception-note", "Changes apply locally on the Puppet's client and stay active until you turn them off. The Puppet's real appearance stays unchanged for everyone else."));

      // ---- Card 1: Cannot Notice Clothing Changes -------------------------
      const clothingCard = buildCard({ key: "clothing", copy: OPTION_COPY.clothing });
      const clothingToggle = track(UI.toggle({
        label: OPTION_COPY.clothing.title,
        description: OPTION_COPY.clothing.toggleDescription,
        checked: state.clothing === true,
        ariaLabel: OPTION_COPY.clothing.title,
        onChange: checked => {
          if (destroyed) return;
          updateChoice("clothing", checked === true);
        }
      }));
      appendTo(clothingCard.body, clothingToggle.row);

      // ---- Card 2: Cannot Notice Restraints -------------------------------
      const restraintCard = buildCard({ key: "restraints", copy: OPTION_COPY.restraints });
      const restraintToggle = track(UI.toggle({
        label: OPTION_COPY.restraints.title,
        description: OPTION_COPY.restraints.toggleDescription,
        checked: state.restraints === true,
        ariaLabel: OPTION_COPY.restraints.title,
        onChange: checked => {
          if (destroyed) return;
          updateChoice("restraints", checked === true);
        }
      }));
      appendTo(restraintCard.body, restraintToggle.row);

      // ---- Card 3: Both (derived combined option) -------------------------
      const bothCard = buildCard({ key: "both", copy: OPTION_COPY.both });
      const bothToggle = track(UI.toggle({
        label: OPTION_COPY.both.title,
        description: OPTION_COPY.both.toggleDescription,
        checked: SHARED.isBoth(state),
        ariaLabel: OPTION_COPY.both.title,
        onChange: checked => {
          if (destroyed) return;
          updateChoice("both", checked === true);
        }
      }));
      appendTo(bothCard.body, bothToggle.row,
        UI.make("p", "pc-perception-note pc-perception-both-note", "Both turns on when Clothing Changes and Restraint Changes are both on. Turning either option off turns Both off."));

      appendTo(root,
        clothingCard.section,
        restraintCard.section,
        bothCard.section,
        targetInfo,
        footer
      );

      // ---- UI state sync ---------------------------------------------------
      function syncControlsFromState() {
        clothingToggle.input.checked = state.clothing === true;
        restraintToggle.input.checked = state.restraints === true;
        bothToggle.input.checked = SHARED.isBoth(state);
        const clothing = state.clothing === true;
        const restraints = state.restraints === true;
        const both = SHARED.isBoth(state);
        clothingCard.section.className = "pc-feature-card ve-card pc-perception-card" +
          (clothing ? " pc-perception-card--active" : "");
        restraintCard.section.className = "pc-feature-card ve-card pc-perception-card" +
          (restraints ? " pc-perception-card--active" : "");
        bothCard.section.className = "pc-feature-card ve-card pc-perception-card pc-perception-card--both" +
          (both ? " pc-perception-card--active" : "");
        setPill("clothing", clothing);
        setPill("restraints", restraints);
        setPill("both", both);
      }

      function setStatus(text, tone) {
        try { statusCtl.set(text, tone || "neutral"); } catch {}
      }

      function refreshStatusForConnection() {
        const p = context.getSelectedParticipant?.();
        if (!p) {
          setStatus("Choose a Puppet to configure Perception.", "neutral");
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
        setStatus(SHARED.isActive(state)
          ? "Perception is enabled in your saved settings."
          : "All perception options are off.", "neutral");
      }

      function saveLocal() {
        if (!selectedId) return;
        try {
          context.setSetting("state", SHARED.clone(state), selectedId);
        } catch {}
        try {
          ROOT.PuppetClientMiniShared?.publish?.(CONTROL_ID, String(selectedId), "workspace", SHARED.clone(state));
        } catch {}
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

      function updateChoice(key, value) {
        state = SHARED.sanitise(SHARED.applyChoice(state, key, value));
        syncControlsFromState();
        saveLocal();
        if (!sendState()) refreshStatusForConnection();
      }

      // ---- Sending and responses -----------------------------------------
      function sendState() {
        if (destroyed) return false;
        const p = context.getSelectedParticipant?.();
        if (!p || !p.bonded) {
          if (!p) setStatus("Choose a Puppet to configure Perception.", "neutral");
          else setStatus("Puppet tether is not verified. Settings stay saved locally until it reconnects.", "pending");
          return false;
        }
        const payload = SHARED.normalise(state);
        if (!payload) {
          setStatus("Perception settings are invalid. Check the values and try again.", "error");
          return false;
        }
        try {
          const requestId = context.sendCommand(COMMAND_SET, SHARED.clone(payload), p.id);
          pendingRequest = {
            requestId: requestId == null ? null : String(requestId),
            peerId: String(p.id),
            sentKey: JSON.stringify(payload)
          };
          setStatus(SHARED.isActive(payload)
            ? "Applying Perception to the Puppet…"
            : "Turning all Perception options off on the Puppet…", "pending");
          return true;
        } catch (error) {
          pendingRequest = null;
          setStatus("Could not send Perception settings: " +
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
            confirmed = SHARED.normalise(message.result);
          }
          const localKey = JSON.stringify(SHARED.sanitise(state));
          if (confirmed && (!sent || !sent.sentKey || localKey === sent.sentKey)) {
            state = confirmed;
            syncControlsFromState();
            saveLocal();
          }
          setStatus(SHARED.isActive(state)
            ? "Puppet confirmed: Perception is active."
            : "Puppet confirmed: all Perception options are off.", "neutral");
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
        setStatus("Could not apply Perception: " + errorText, "error");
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
                  !Array.isArray(record.payload) &&
                  (typeof record.payload.clothing === "boolean" ||
                   typeof record.payload.restraints === "boolean")) {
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
        state = source ? SHARED.sanitise(source) : SHARED.defaults();
        syncControlsFromState();
        updateAvailability(p);
        if (!p) setStatus("Choose a Puppet to configure Perception.", "neutral");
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
        if (destroyed || !event || event.source !== "mini") return;
        if (!selectedId || String(event.peerId) !== String(selectedId)) return;
        const next = event.state ? SHARED.normalise(event.state) : null;
        if (!next) return;
        state = SHARED.clone(next);
        pendingRequest = null;
        syncControlsFromState();
        refreshStatusForConnection();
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
        try { offSelection?.(); } catch {}
        try { offResponse?.(); } catch {}
        try { offParticipantStatus?.(); } catch {}
        try { offMini?.(); } catch {}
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

  console.info("[Puppet Client Perception] Browser perception workspace registered.");
})();
