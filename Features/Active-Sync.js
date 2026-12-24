/* Puppet Client Active workspace live state synchronisation.
 * Event-driven active rows derived from the existing control settings,
 * requested control records and participant metadata. No feature-state copy,
 * timers, polling, observers, animation frames, network reads or DOM access.
 */
(() => {
  "use strict";

  const ROOT = typeof window !== "undefined" ? window : globalThis;

  function cloneRows(rows) {
    return rows.map(row => ({ ...row }));
  }

  function rowsSignature(rows) {
    return rows.map(row => [
      row.id,
      row.title,
      row.workspaceId == null ? "" : row.workspaceId,
      row.section == null ? "" : row.section,
      row.canToggle === true ? "1" : "0"
    ].join("\u001f")).join("\u001e");
  }

  // Only activity-affecting selected-peer fields; lastResponse updates from
  // responses must not trigger a second full refresh after a targeted update.
  function peerActivityKey(peer) {
    if (!peer) return "";
    const metadata = peer.metadata && typeof peer.metadata === "object" ? peer.metadata : null;
    const words = metadata && metadata.words && typeof metadata.words === "object" ? metadata.words : null;
    const orgasm = metadata && metadata.orgasmController && typeof metadata.orgasmController === "object" ? metadata.orgasmController : null;
    const position = metadata && metadata.positionController && typeof metadata.positionController === "object" ? metadata.positionController : null;
    const timer = orgasm && orgasm.timer && typeof orgasm.timer === "object" ? orgasm.timer : null;
    return [
      String(peer.id),
      peer.bonded === true ? "1" : "0",
      words && words.enabled === true ? "1" : "0",
      orgasm && orgasm.lockEnabled === true ? "1" : "0",
      timer && timer.enabled === true ? "1" : "0",
      orgasm && typeof orgasm.permissionMode === "string" ? orgasm.permissionMode : "",
      position && position.lockEnabled === true ? "1" : "0",
      position && position.locked === true ? "1" : "0"
    ].join("|");
  }

  function readDescriptors(model) {
    const raw = model.describe();
    if (!Array.isArray(raw)) {
      throw new TypeError("The Active model must return a descriptor list.");
    }
    const seen = new Set();
    const list = [];
    for (const entry of raw) {
      if (!entry || typeof entry.id !== "string" || !entry.id.trim()) continue;
      const id = entry.id.trim();
      if (seen.has(id)) continue;
      seen.add(id);
      list.push({
        id,
        title: typeof entry.title === "string" && entry.title.trim() ? entry.title.trim() : id,
        workspaceId: typeof entry.workspaceId === "string" && entry.workspaceId
          ? entry.workspaceId : id,
        section: typeof entry.section === "string" && entry.section ? entry.section : null
      });
    }
    return list;
  }

  function create(options) {
    if (!options || typeof options !== "object") {
      throw new TypeError("Active sync options are required.");
    }
    if (typeof options.onChange !== "function") {
      throw new TypeError("Active sync requires an onChange callback.");
    }
    if (options.onError !== undefined && typeof options.onError !== "function") {
      throw new TypeError("Active sync onError must be a function.");
    }
    if (options.isVisible !== undefined && typeof options.isVisible !== "function") {
      throw new TypeError("Active sync isVisible must be a function.");
    }

    const MODEL = ROOT.PuppetClientActiveModel;
    if (!MODEL || typeof MODEL.describe !== "function" || typeof MODEL.isActive !== "function") {
      throw new Error("The Active model is unavailable.");
    }
    const ACTIONS = ROOT.PuppetClientActiveActions;
    if (!ACTIONS || typeof ACTIONS.applyDisable !== "function") {
      throw new Error("The Active actions module is unavailable.");
    }
    const MINI = ROOT.PuppetClientMiniShared;
    if (!MINI || typeof MINI.subscribe !== "function") {
      throw new Error("The shared mini-control state bus is unavailable.");
    }
    const puppeteer = options.puppeteer || ROOT.PuppetClientPuppeteer;
    if (!puppeteer || typeof puppeteer.getSelectedParticipant !== "function") {
      throw new Error("The Puppeteer core is unavailable for Active sync.");
    }

    const onChange = options.onChange;
    const onError = typeof options.onError === "function" ? options.onError : () => {};
    const isVisible = typeof options.isVisible === "function"
      ? () => { try { return options.isVisible() === true; } catch { return true; } }
      : () => true;

    const descriptors = readDescriptors(MODEL);
    const descriptorById = new Map(descriptors.map(descriptor => [descriptor.id, descriptor]));

    let unsubscribeAll = [];
    let started = false;
    let dirty = false;
    let lastRows = [];
    let lastSignature = null;
    let observedPeerId = null;
    let observedPeerKey = "";
    const activeRows = new Map();
    const busy = new Set();

    function notifyError(message) {
      try { onError(String(message)); }
      catch (error) { console.error("[Puppet Client Active] Error listener failed:", error); }
    }

    function readPeer() {
      try {
        const peer = puppeteer.getSelectedParticipant();
        if (!peer || peer.id == null) return null;
        const id = String(peer.id);
        if (!id || id === "undefined" || id === "null") return null;
        return { ...peer, id, bonded: peer.bonded === true };
      } catch {
        return null;
      }
    }

    function readSelectedPeerId() {
      try {
        const peer = puppeteer.getSelectedParticipant();
        if (!peer || peer.id == null) return null;
        return String(peer.id);
      } catch {
        return null;
      }
    }

    function readSnapshot(id, peer) {
      const snapshot = {
        peer: peer || null,
        record: null,
        state: null,
        confirmedState: null,
        draft: null
      };
      if (!peer || peer.id == null) return snapshot;
      const peerId = String(peer.id);
      if (typeof puppeteer.getControlState === "function") {
        try { snapshot.record = puppeteer.getControlState(id, peerId); }
        catch { snapshot.record = null; }
      }
      if (typeof puppeteer.getControlSetting === "function") {
        const read = key => {
          try {
            const value = puppeteer.getControlSetting(id, key, null, peerId);
            return value === undefined ? null : value;
          } catch {
            return null;
          }
        };
        // Predicates need only the keys they read: Type and Words use the
        // requested record or peer metadata (never state or draft); confirmed
        // state is used only by Speech Controls, Text Overlay and Watermark.
        if (id !== "type" && id !== "words") snapshot.state = read("state");
        if (id === "speech-controls" || id === "text-overlay" ||
            id === "text-overlay-watermark") {
          snapshot.confirmedState = read("confirmedState");
        }
      }
      return snapshot;
    }

    function activeRowFor(descriptor, peer, previousRows) {
      const snapshot = readSnapshot(descriptor.id, peer);
      let active = false;
      try { active = MODEL.isActive(descriptor.id, snapshot) === true; }
      catch { active = false; }
      // A failed requested record did not apply. State-based controls fall back
      // to restored saved state in the model; Type/Words keep their previous
      // active row for a failed clear instead of silently losing it.
      const failed = !!(snapshot.record && snapshot.record.status === "failed");
      if (!active && failed && previousRows && previousRows.has(descriptor.id)) {
        const previous = previousRows.get(descriptor.id);
        return { ...previous, canToggle: peer.bonded === true };
      }
      if (!active) return null;
      return {
        id: descriptor.id,
        title: descriptor.title,
        workspaceId: descriptor.workspaceId,
        section: descriptor.section,
        canToggle: peer.bonded === true
      };
    }

    function rowsFromActive() {
      const rows = [];
      for (const descriptor of descriptors) {
        const row = activeRows.get(descriptor.id);
        if (row) rows.push({ ...row });
      }
      return rows;
    }

    function computeRows() {
      const peer = readPeer();
      observedPeerId = peer ? peer.id : null;
      observedPeerKey = peerActivityKey(peer);
      if (!peer) {
        activeRows.clear();
        return [];
      }
      const nextActive = new Map();
      for (const descriptor of descriptors) {
        const row = activeRowFor(descriptor, peer, activeRows);
        if (row) nextActive.set(descriptor.id, row);
      }
      activeRows.clear();
      for (const [id, row] of nextActive) activeRows.set(id, row);
      return rowsFromActive();
    }

    function updateOne(id, force) {
      if (!isVisible()) {
        dirty = true;
        return false;
      }
      const descriptor = descriptorById.get(id);
      if (!descriptor) return false;
      const peer = readPeer();
      observedPeerId = peer ? peer.id : null;
      observedPeerKey = peerActivityKey(peer);
      const row = peer ? activeRowFor(descriptor, peer, activeRows) : null;
      if (row) activeRows.set(id, row);
      else activeRows.delete(id);
      return emitIfChanged(rowsFromActive(), force === true);
    }

    function emitIfChanged(rows, force) {
      const signature = rowsSignature(rows);
      if (!force && signature === lastSignature) return false;
      lastRows = rows.map(row => ({ ...row }));
      lastSignature = signature;
      try { onChange(cloneRows(lastRows)); }
      catch (error) { console.error("[Puppet Client Active] Change listener failed:", error); }
      return true;
    }

    function refresh(force) {
      if (!isVisible()) {
        dirty = true;
        return false;
      }
      dirty = false;
      return emitIfChanged(computeRows(), force === true);
    }

    function activate() {
      // start() already seeded rows when visible; skip a clean recompute (for
      // example the activation hook right after first mount). Any relevant
      // event while hidden sets dirty, so reopening still reads fresh state.
      if (started && !dirty && lastSignature !== null) return false;
      dirty = false;
      return emitIfChanged(computeRows(), false);
    }

    function handleMiniEvent(event) {
      if (!event || event.peerId == null) return;
      const selectedId = readSelectedPeerId();
      if (!selectedId) return;
      if (String(event.peerId) !== selectedId) return;
      if (event.controlId == null) {
        refresh(false);
        return;
      }
      const controlId = String(event.controlId);
      // Our own synchronous toggle publishes while busy; toggleOff refreshes
      // after the command, so skip the transient pre-command recompute.
      if (busy.has(controlId)) return;
      if (!descriptorById.has(controlId)) return;
      updateOne(controlId, false);
    }

    function handleSelectionChange() {
      refresh(false);
    }

    function handleParticipantStatus(peer) {
      const selectedId = readSelectedPeerId();
      const peerId = peer && peer.id != null ? String(peer.id) : null;
      const selectionChanged = selectedId !== observedPeerId;
      if (!selectionChanged && (!selectedId || peerId !== selectedId)) return;
      if (!selectionChanged && peerId === selectedId &&
          peerActivityKey(peer) === observedPeerKey) return;
      refresh(false);
    }

    function responseControlId(message) {
      if (message.controlId != null) {
        const direct = String(message.controlId);
        if (descriptorById.has(direct)) return direct;
      }
      if (typeof message.command !== "string" || !message.command) return null;
      const parts = message.command.split(".");
      let token = parts[0];
      if (token === "textOverlay") {
        if (parts[1] === "watermark" && descriptorById.has("text-overlay-watermark")) {
          return "text-overlay-watermark";
        }
        token = "text-overlay";
      } else if (token === "orgasmController") {
        token = "orgasm-controller";
      } else if (token === "positionController") {
        token = "position-controller";
      }
      return descriptorById.has(token) ? token : null;
    }

    function handleResponse(message) {
      if (!message || typeof message !== "object") return;
      const selectedId = readSelectedPeerId();
      if (!selectedId || message.from == null) return;
      if (String(message.from) !== selectedId) return;
      const controlId = responseControlId(message);
      if (!controlId) return;
      updateOne(controlId, false);
    }

    function start() {
      if (started) return controller;
      const unsubs = [];
      try {
        for (const descriptor of descriptors) {
          const unsubscribe = MINI.subscribe(descriptor.id, handleMiniEvent);
          if (typeof unsubscribe === "function") unsubs.push(unsubscribe);
        }
        if (typeof puppeteer.onSelectionChange === "function") {
          const unsubscribe = puppeteer.onSelectionChange(handleSelectionChange);
          if (typeof unsubscribe === "function") unsubs.push(unsubscribe);
        }
        if (typeof puppeteer.onParticipantStatus === "function") {
          const unsubscribe = puppeteer.onParticipantStatus(handleParticipantStatus);
          if (typeof unsubscribe === "function") unsubs.push(unsubscribe);
        }
        if (typeof puppeteer.onResponse === "function") {
          const unsubscribe = puppeteer.onResponse(handleResponse);
          if (typeof unsubscribe === "function") unsubs.push(unsubscribe);
        }
      } catch (error) {
        for (const unsubscribe of unsubs) {
          try { unsubscribe(); } catch {}
        }
        throw error;
      }
      unsubscribeAll = unsubs;
      started = true;
      activeRows.clear();
      observedPeerId = null;
      observedPeerKey = "";
      if (isVisible()) {
        dirty = false;
        emitIfChanged(computeRows(), true);
      } else {
        dirty = true;
      }
      return controller;
    }

    function stop() {
      const unsubs = unsubscribeAll;
      unsubscribeAll = [];
      started = false;
      for (const unsubscribe of unsubs) {
        try { unsubscribe(); }
        catch (error) { console.warn("[Puppet Client Active] Listener cleanup failed:", error); }
      }
      busy.clear();
      activeRows.clear();
      lastRows = [];
      lastSignature = null;
      dirty = false;
      observedPeerId = null;
      observedPeerKey = "";
    }

    function toggleOff(id) {
      const controlId = String(id == null ? "" : id);
      if (!controlId) return { ok: false, error: "Unknown feature." };
      if (busy.has(controlId)) return { ok: false, busy: true };
      const peer = readPeer();
      if (!peer || peer.bonded !== true) {
        const error = "Select a verified Puppet tether first.";
        notifyError(error);
        return { ok: false, error };
      }
      const snapshot = readSnapshot(controlId, peer);
      let active = false;
      try { active = MODEL.isActive(controlId, snapshot) === true; }
      catch { active = false; }
      if (!active) {
        refresh(false);
        const error = "This feature is no longer active.";
        notifyError(error);
        return { ok: false, error };
      }
      busy.add(controlId);
      try {
        let result;
        try {
          result = ACTIONS.applyDisable(controlId, {
            puppeteer,
            peerId: peer.id,
            snapshot
          });
        } catch (error) {
          result = { ok: false, error: error && error.message ? error.message : String(error) };
        }
        if (!result || result.ok !== true) {
          const error = result && result.error
            ? String(result.error) : "Could not turn off this feature.";
          notifyError(error);
          refresh(false);
          return { ok: false, error };
        }
        refresh(false);
        return { ok: true };
      } finally {
        busy.delete(controlId);
      }
    }

    function getRows() {
      return cloneRows(lastRows);
    }

    function isBusy(id) {
      return busy.has(String(id == null ? "" : id));
    }

    const controller = Object.freeze({
      start,
      stop,
      activate,
      refresh,
      toggleOff,
      getRows,
      isBusy
    });
    return controller;
  }

  ROOT.PuppetClientActiveSync = Object.freeze({ create });
  console.info("[Puppet Client Active] Live state synchronisation ready.");
})();
