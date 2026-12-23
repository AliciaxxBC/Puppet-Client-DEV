/* Puppet Client Interface Control workspace: three independent restrictions
 * (Block Leaving, Block Wardrobe, Block Player Interaction) with the
 * contextual Also Block Self option. Settings persist through the generic
 * control-state path and are enforced locally by the Puppet executor.
 */
(() => {
  "use strict";

  const ROOT = window;
  if (!ROOT.PuppetClientControlPanel) {
    console.error("[Puppet Client Interface Control] Control panel is unavailable.");
    return;
  }
  const SHARED = ROOT.PuppetClientInterfaceControlShared;
  const UI = ROOT.PuppetClientVisualEffectsUI;
  if (!SHARED ||
      typeof SHARED.defaults !== "function" ||
      typeof SHARED.sanitiseInterfaceControl !== "function" ||
      typeof SHARED.normaliseInterfaceControl !== "function" ||
      typeof SHARED.isActive !== "function" ||
      typeof SHARED.clone !== "function" ||
      !UI || typeof UI.make !== "function" ||
      typeof UI.card !== "function" || typeof UI.toggle !== "function" ||
      typeof UI.status !== "function" || typeof UI.info !== "function" ||
      typeof UI.createStyleNode !== "function") {
    console.error("[Puppet Client Interface Control] Shared control helpers are unavailable.");
    return;
  }

  const CONTROL_ID = "interface-control";
  const COMMAND_SET = "interface-control.set";

  ROOT.PuppetClientControlPanel.registerControl({
    id: "interface-control",
    title: "Interface Control",
    description: "Block the Puppet from leaving, opening the wardrobe or selecting players.",
    keywords: ["interface", "control", "block", "leaving", "exit", "door", "room", "wardrobe", "clothes", "player", "interaction", "select", "self"],

    mini: {
      title: "Interface Control",
      width: 236,
      read(api) {
        let source = null;
        const record = api.getControlState?.();
        if (record && record.payload && typeof record.payload === "object" &&
            typeof record.payload.blockLeaving === "boolean") {
          source = record.payload;
        }
        if (!source) {
          const saved = api.get("state", null);
          if (saved && typeof saved === "object") source = saved;
        }
        return source ? SHARED.sanitiseInterfaceControl(source) : SHARED.defaults();
      },
      normalise(state) {
        return SHARED.sanitiseInterfaceControl(state);
      },
      apply(api, nextState) {
        const payload = SHARED.normaliseInterfaceControl(nextState);
        if (!payload) throw new Error("Interface Control settings are invalid.");
        api.set("state", SHARED.clone(payload));
        api.send(COMMAND_SET, SHARED.clone(payload));
        return SHARED.clone(payload);
      },
      controls: [
        { type: "toggle", key: "blockLeaving", label: "Block Leaving" },
        { type: "toggle", key: "blockWardrobe", label: "Block Wardrobe" },
        { type: "toggle", key: "blockPlayerInteraction", label: "Block Player Interaction" },
        {
          type: "toggle", key: "blockSelf", label: "Also Block Self",
          when: state => !!state && state.blockPlayerInteraction === true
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
      const dots = {};

      const root = UI.make("div", "pc-feature ve-feature pc-interface-control");
      root.setAttribute("data-control-id", CONTROL_ID);

      const sharedStyle = UI.createStyleNode();
      if (sharedStyle) root.appendChild(sharedStyle);

      const localStyle = UI.make("style");
      localStyle.textContent = `
        .pc-interface-control .ic-card{position:relative;overflow:hidden;transition:border-color var(--pc-ease),box-shadow var(--pc-ease),background var(--pc-ease)}
        .pc-interface-control .ic-card::before{content:"";position:absolute;left:0;top:10px;bottom:10px;width:3px;border-radius:0 3px 3px 0;background:linear-gradient(180deg,var(--pc-accent-text),var(--pc-accent));opacity:0;transition:opacity var(--pc-ease);pointer-events:none}
        .pc-interface-control .ic-card--active{border-color:var(--pc-border-accent);background:radial-gradient(120% 150% at 0% 0%,rgba(var(--pc-accent-rgb),.12),transparent 58%),var(--pc-card-bg);box-shadow:inset 0 1px 0 var(--pc-highlight-strong),var(--pc-shadow-raised)}
        .pc-interface-control .ic-card--active::before{opacity:1}
        .pc-interface-control .ic-card-head{display:flex;align-items:flex-start;justify-content:space-between;gap:10px;flex-wrap:wrap;min-width:0}
        .pc-interface-control .ic-card-copy{display:grid;gap:3px;min-width:0}
        .pc-interface-control .ic-card-title{font-size:14px;font-weight:700;letter-spacing:-.01em;line-height:1.3;color:var(--pc-text);margin:0}
        .pc-interface-control .ic-card--active .ic-card-title{color:var(--pc-accent-soft)}
        .pc-interface-control .ic-card-desc{font-size:11.5px;line-height:1.5;color:var(--pc-text-3);margin:0;max-width:62ch}
        .pc-interface-control .ic-state-pill{flex:0 0 auto;margin-top:1px;min-width:52px;justify-content:center;letter-spacing:.02em}
        .pc-interface-control .ic-self-group{display:grid;gap:10px;min-width:0;margin-top:2px;padding:11px 12px 12px;border:1px solid var(--pc-border-accent);border-radius:var(--pc-radius-sm);background:radial-gradient(120% 150% at 0% 0%,rgba(var(--pc-accent-rgb),.10),transparent 62%),var(--pc-well-bg);box-shadow:var(--pc-shadow-inset)}
        .pc-interface-control .ic-self-group[hidden]{display:none}
        .pc-interface-control .ic-self-intro{display:grid;gap:2px;min-width:0;padding-left:9px;border-left:2px solid var(--pc-accent);min-height:18px}
        .pc-interface-control .ic-self-kicker{font-size:10px;font-weight:700;letter-spacing:.09em;text-transform:uppercase;color:var(--pc-accent-text);line-height:1.3}
        .pc-interface-control .ic-self-note{font-size:11px;line-height:1.45;color:var(--pc-text-3);margin:0}
        .pc-interface-control .ic-self-group--on{border-color:var(--pc-accent-hover);background:radial-gradient(120% 150% at 0% 0%,rgba(var(--pc-accent-rgb),.17),transparent 62%),var(--pc-card-bg);box-shadow:inset 3px 0 0 var(--pc-accent),inset 0 1px 0 var(--pc-highlight-strong)}
        .pc-interface-control .ic-target{font-size:11.5px;line-height:1.45;color:var(--pc-text-2);margin:0;overflow-wrap:anywhere}
        .pc-interface-control .ic-footer{display:grid;gap:6px;min-width:0}
        .pc-interface-control .ic-footer .ve-status{min-height:18px}
        .pc-interface-control .ic-note{font-size:11px;line-height:1.5;color:var(--pc-text-3);margin:0;max-width:62ch}
        @media(max-width:480px){
          .pc-interface-control .ic-card-head{gap:8px}
          .pc-interface-control .ic-self-group{padding:10px 10px 11px}
        }
        @media(prefers-reduced-motion:reduce){
          .pc-interface-control .ic-card,.pc-interface-control .ic-card::before{transition:none}
        }
        @media(forced-colors:active){
          .pc-interface-control .ic-card--active{border-color:Highlight}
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
      }

      function buildCard(options) {
        const card = UI.card({ className: "ic-card" });
        card.section.setAttribute("data-interface-setting", options.key);
        const head = UI.make("div", "ic-card-head");
        const copy = UI.make("div", "ic-card-copy");
        appendTo(copy,
          UI.make("h2", "pc-feature-title ic-card-title", options.title),
          UI.make("p", "pc-feature-desc ic-card-desc", options.description)
        );
        const stateDot = UI.make("span", "pc-pill pc-pill--muted ic-state-pill", "Off");
        stateDot.setAttribute("data-control-state", "off");
        appendTo(head, copy, stateDot);
        appendTo(card.body, head);
        dots[options.key] = stateDot;
        return card;
      }

      function setDot(key, active, labelOn, labelOff) {
        const dot = dots[key];
        if (!dot) return;
        const text = active ? (labelOn || "Active") : (labelOff || "Off");
        if (dot.textContent !== text) dot.textContent = text;
        dot.className = "pc-pill ic-state-pill " + (active ? "pc-pill--accent" : "pc-pill--muted");
        dot.setAttribute("data-control-state", active ? "on" : "off");
      }

      // ---- Target status and footer ---------------------------------------
      const targetInfo = UI.make("p", "ic-target", "No Puppet selected. Choose one on Dashboard or in Tethering.");
      targetInfo.setAttribute("aria-live", "polite");
      const footer = UI.make("div", "ic-footer");
      const statusCtl = UI.status();
      appendTo(footer, statusCtl.node,
        UI.make("p", "ic-note", "Restrictions apply locally on the Puppet's client and stay active until you turn them off. Private control messages stay enabled."));

      // ---- Card 1: Block Leaving ------------------------------------------
      const leavingCard = buildCard({
        key: "blockLeaving",
        title: "Block Leaving",
        description: "Prevent the Puppet from leaving the current room. The door button is highlighted in Puppet Client pink while blocked."
      });
      const leavingToggle = track(UI.toggle({
        label: "Block Leaving",
        description: "Stop the Puppet from using the room exit.",
        checked: state.blockLeaving === true,
        ariaLabel: "Block Leaving",
        onChange: checked => {
          if (destroyed) return;
          state = SHARED.sanitiseInterfaceControl({ ...state, blockLeaving: checked === true });
          syncControlsFromState();
          saveLocal();
          if (!sendState()) refreshStatusForConnection();
        }
      }));
      appendTo(leavingCard.body, leavingToggle.row);

      // ---- Card 2: Block Wardrobe -----------------------------------------
      const wardrobeCard = buildCard({
        key: "blockWardrobe",
        title: "Block Wardrobe",
        description: "Prevent the Puppet from opening or using their wardrobe. The wardrobe button is highlighted in Puppet Client pink while blocked."
      });
      const wardrobeToggle = track(UI.toggle({
        label: "Block Wardrobe",
        description: "Stop the Puppet from opening the wardrobe.",
        checked: state.blockWardrobe === true,
        ariaLabel: "Block Wardrobe",
        onChange: checked => {
          if (destroyed) return;
          state = SHARED.sanitiseInterfaceControl({ ...state, blockWardrobe: checked === true });
          syncControlsFromState();
          saveLocal();
          if (!sendState()) refreshStatusForConnection();
        }
      }));
      appendTo(wardrobeCard.body, wardrobeToggle.row);

      // ---- Card 3: Block Player Interaction -------------------------------
      const interactionCard = buildCard({
        key: "blockPlayerInteraction",
        title: "Block Player Interaction",
        description: "Prevent the Puppet from selecting players, opening their interaction menus or profiles."
      });
      const interactionToggle = track(UI.toggle({
        label: "Block Player Interaction",
        description: "Stop the Puppet from selecting other players.",
        checked: state.blockPlayerInteraction === true,
        ariaLabel: "Block Player Interaction",
        onChange: checked => {
          if (destroyed) return;
          state = SHARED.sanitiseInterfaceControl({ ...state, blockPlayerInteraction: checked === true });
          syncControlsFromState();
          saveLocal();
          if (!sendState()) refreshStatusForConnection();
        }
      }));
      const selfGroup = UI.make("div", "ic-self-group");
      selfGroup.setAttribute("data-interface-contextual", "blockSelf");
      const selfIntro = UI.make("div", "ic-self-intro");
      appendTo(selfIntro,
        UI.make("span", "ic-self-kicker", "Contextual setting"),
        UI.make("p", "ic-self-note", "Available while Block Player Interaction is on. It applies immediately.")
      );
      const selfToggle = track(UI.toggle({
        label: "Also Block Self",
        description: "Also block the Puppet's own character. When off, the Puppet can still select and use their own character.",
        checked: state.blockSelf === true,
        ariaLabel: "Also Block Self",
        onChange: checked => {
          if (destroyed) return;
          state = SHARED.sanitiseInterfaceControl({ ...state, blockSelf: checked === true });
          syncControlsFromState();
          saveLocal();
          if (!sendState()) refreshStatusForConnection();
        }
      }));
      appendTo(selfGroup, selfIntro, selfToggle.row);
      appendTo(interactionCard.body, interactionToggle.row, selfGroup);

      appendTo(root,
        leavingCard.section,
        wardrobeCard.section,
        interactionCard.section,
        targetInfo,
        footer
      );

      // ---- UI state sync ---------------------------------------------------
      function syncVisibility() {
        const showSelf = state.blockPlayerInteraction === true;
        setHidden(selfGroup, !showSelf);
        selfGroup.className = "ic-self-group" + (showSelf && state.blockSelf === true ? " ic-self-group--on" : "");
      }

      function syncCards() {
        const leaving = state.blockLeaving === true;
        const wardrobe = state.blockWardrobe === true;
        const interaction = state.blockPlayerInteraction === true;
        leavingCard.section.className = "pc-feature-card ve-card ic-card" + (leaving ? " ic-card--active" : "");
        wardrobeCard.section.className = "pc-feature-card ve-card ic-card" + (wardrobe ? " ic-card--active" : "");
        interactionCard.section.className = "pc-feature-card ve-card ic-card" + (interaction ? " ic-card--active" : "");
        setDot("blockLeaving", leaving, "Active", "Off");
        setDot("blockWardrobe", wardrobe, "Active", "Off");
        setDot("blockPlayerInteraction", interaction, interaction && state.blockSelf === true ? "Active + Self" : "Active", "Off");
      }

      function syncControlsFromState() {
        leavingToggle.input.checked = state.blockLeaving === true;
        wardrobeToggle.input.checked = state.blockWardrobe === true;
        interactionToggle.input.checked = state.blockPlayerInteraction === true;
        selfToggle.input.checked = state.blockSelf === true;
        syncCards();
        syncVisibility();
      }

      function setStatus(text, tone) {
        try { statusCtl.set(text, tone || "neutral"); } catch {}
      }

      function refreshStatusForConnection() {
        const p = context.getSelectedParticipant?.();
        if (!p) {
          setStatus("Choose a Puppet to configure Interface Control.", "neutral");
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
          ? "Interface Control is enabled in your saved settings."
          : "All restrictions are off.", "neutral");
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
        targetInfo.textContent = p
          ? "Selected Puppet: " + (p.label || p.id) + " · ID " + p.id +
            (selectedBonded ? " · Connected" : " · Tether not verified")
          : "No Puppet selected. Choose one on Dashboard or in Tethering.";
        setDisabledAll(!selectedBonded);
      }

      // ---- Sending and responses -----------------------------------------
      function sendState() {
        if (destroyed) return false;
        const p = context.getSelectedParticipant?.();
        if (!p || !p.bonded) {
          if (!p) setStatus("Choose a Puppet to configure Interface Control.", "neutral");
          else setStatus("Puppet tether is not verified. Settings stay saved locally until it reconnects.", "pending");
          return false;
        }
        const payload = SHARED.normaliseInterfaceControl(state);
        if (!payload) {
          setStatus("Interface Control settings are invalid. Check the values and try again.", "error");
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
            ? "Applying Interface Control to the Puppet…"
            : "Turning all Interface Control restrictions off on the Puppet…", "pending");
          return true;
        } catch (error) {
          pendingRequest = null;
          setStatus("Could not send Interface Control settings: " +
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
            confirmed = SHARED.normaliseInterfaceControl(message.result);
          }
          const localKey = JSON.stringify(SHARED.sanitiseInterfaceControl(state));
          if (confirmed && (!sent || !sent.sentKey || localKey === sent.sentKey)) {
            state = confirmed;
            syncControlsFromState();
            saveLocal();
          }
          setStatus(SHARED.isActive(state)
            ? "Puppet confirmed: Interface Control is active."
            : "Puppet confirmed: all restrictions are off.", "neutral");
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
        setStatus("Could not apply Interface Control: " + errorText, "error");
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
        state = source ? SHARED.sanitiseInterfaceControl(source) : SHARED.defaults();
        syncControlsFromState();
        updateAvailability(p);
        if (!p) setStatus("Choose a Puppet to configure Interface Control.", "neutral");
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
        const next = event.state ? SHARED.normaliseInterfaceControl(event.state) : null;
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

  console.info("[Puppet Client Interface Control] Browser interface control registered.");
})();
