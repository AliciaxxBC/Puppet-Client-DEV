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
    const puppetSize = metadata && metadata.puppetSize && typeof metadata.puppetSize === "object" ? metadata.puppetSize : null;
    const timer = orgasm && orgasm.timer && typeof orgasm.timer === "object" ? orgasm.timer : null;
    return [
      String(peer.id),
      peer.bonded === true ? "1" : "0",
      words && words.enabled === true ? "1" : "0",
      orgasm && orgasm.lockEnabled === true ? "1" : "0",
      timer && timer.enabled === true ? "1" : "0",
      orgasm && typeof orgasm.permissionMode === "string" ? orgasm.permissionMode : "",
      position && position.lockEnabled === true ? "1" : "0",
      position && position.locked === true ? "1" : "0",
      puppetSize && puppetSize.lockEnabled === true ? "1" : "0",
      puppetSize && typeof puppetSize.adjustmentCm === "number" ? String(puppetSize.adjustmentCm) : ""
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
    let suppressMini = 0;
    const activeRows = new Map();
    const busy = new Set();
    // In-memory pending quick-toggle operations only: { id, peerId, requestId,
    // operationId, revision, plan, row, timedOut }. This is not a second state
    // store; it tracks confirmation of the command already sent through Core.
    const pendingOff = new Map();

    function notifyError(message) {
      try { onError(String(message)); }
      catch (error) { console.error("[Puppet Client Active] Error listener failed:", error); }
    }

    function pendingKey(peerId, controlId) {
      return String(peerId) + "|" + String(controlId);
    }

    function pendingFor(controlId, peerId) {
      return pendingOff.get(pendingKey(peerId, controlId)) || null;
    }

    function removePending(op) {
      if (!op) return false;
      const key = pendingKey(op.peerId, op.id);
      if (pendingOff.get(key) !== op) return false;
      pendingOff.delete(key);
      return true;
    }

    function pendingBlocks(controlId, peerId) {
      const op = pendingFor(controlId, peerId);
      return !!(op && op.timedOut !== true);
    }

    function pendingOffHasPeer(peerId) {
      const target = String(peerId);
      for (const op of pendingOff.values()) {
        if (String(op.peerId) === target) return true;
      }
      return false;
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

    function readRecord(controlId, peerId) {
      if (typeof puppeteer.getControlState !== "function") return null;
      try {
        const value = puppeteer.getControlState(controlId, peerId);
        return value && typeof value === "object" ? value : null;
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
      snapshot.record = readRecord(id, peerId);
      const pendingRecord = !!(snapshot.record && snapshot.record.status === "pending");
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
        // A pending requested payload is desired state only, so state-based
        // predicates read the underlying saved state while the request waits.
        if (id !== "type" && id !== "words") {
          snapshot.state = read(pendingRecord ? "savedState" : "state");
        }
        if (id === "speech-controls" || id === "text-overlay" ||
            id === "text-overlay-watermark") {
          snapshot.confirmedState = read("confirmedState");
        }
      }
      return snapshot;
    }

    function activeRowFor(descriptor, peer, previousRows) {
      const pending = peer ? pendingFor(descriptor.id, peer.id) : null;
      if (pending) {
        // A disable is unconfirmed (including after a timeout). Keep showing
        // the active feature until an authoritative confirmation or newer
        // action settles it; never optimistically drop the row.
        const row = pending.row || {
          id: descriptor.id,
          title: descriptor.title,
          workspaceId: descriptor.workspaceId,
          section: descriptor.section
        };
        return { ...row, canToggle: peer.bonded === true };
      }
      const snapshot = readSnapshot(descriptor.id, peer);
      let active = false;
      try { active = MODEL.isActive(descriptor.id, snapshot) === true; }
      catch { active = false; }
      // A failed or still-pending requested record is not confirmed runtime
      // state. Type/Words keep their previous active row until the request
      // settles instead of disappearing when a command is merely sent.
      const record = snapshot.record;
      const unsettled = !!(record && (record.status === "failed" || record.status === "pending"));
      if (!active && unsettled && previousRows && previousRows.has(descriptor.id)) {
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

    function recordConfirmsPlan(record, plan) {
      if (!record || record.status !== "confirmed" || record.enabled === true) return false;
      if (!plan) return true;
      if (!plan.payload || typeof plan.payload !== "object") return true;
      try {
        return JSON.stringify(record.payload || {}) === JSON.stringify(plan.payload);
      } catch {
        return false;
      }
    }

    function recordMatchesPlan(record, plan, requestId) {
      if (!record || record.status !== "confirmed" || record.enabled === true) return false;
      if (requestId && record.operationId &&
          String(record.operationId) === String(requestId)) return true;
      return recordConfirmsPlan(record, plan);
    }

    // Resolves one pending quick-toggle against the latest requested record
    // and optional response. Returns { changed, outcome, error }. Commits the
    // deferred disabled state only when this exact request is confirmed; a
    // newer record or user action supersedes it without overwriting anything.
    function settlePendingForControl(controlId, peerId, message) {
      const op = pendingFor(controlId, peerId);
      if (!op) return { changed: false, outcome: "none" };
      if (busy.has(controlId)) return { changed: false, outcome: "ignored" };
      const record = readRecord(controlId, peerId);
      const recordRevision = record && Number.isSafeInteger(Number(record.revision))
        ? Number(record.revision) : null;
      const opRevision = op.revision !== null && op.revision !== undefined &&
        Number.isSafeInteger(Number(op.revision)) ? Number(op.revision) : null;

      // A newer requested revision is a newer action (from this or another
      // surface). Drop this operation without touching the newer state.
      if (record && recordRevision !== null && opRevision !== null &&
          recordRevision > opRevision) {
        if (!removePending(op)) return { changed: false, outcome: "ignored" };
        return { changed: true, outcome: "superseded" };
      }

      let messageMatches = false;
      if (message) {
        const requestMatches = message.requestId == null || op.requestId == null ||
          String(message.requestId) === String(op.requestId);
        const revisionMatches = message.controlRevision == null || opRevision === null ||
          Number(message.controlRevision) === opRevision;
        messageMatches = requestMatches && revisionMatches;
      }

      let outcome = null;
      let errorText = null;
      if (message && messageMatches) {
        const status = typeof message.status === "string" ? message.status : "";
        if (status === "queued" || status === "pending") {
          return { changed: false, outcome: "pending" };
        }
        if (status === "timeout") {
          if (op.timedOut === true) return { changed: false, outcome: "timeout" };
          op.timedOut = true;
          return { changed: true, outcome: "timeout" };
        }
        if (status === "ok") {
          if (record && recordRevision !== null && opRevision !== null &&
              recordRevision === opRevision && record.status === "confirmed" &&
              record.enabled === true) {
            if (!removePending(op)) return { changed: false, outcome: "ignored" };
            return { changed: true, outcome: "superseded" };
          }
          outcome = "confirmed";
        } else if (status) {
          outcome = "failed";
          errorText = (message.error && (message.error.message || message.error.code)) || status;
        }
      }

      if (!outcome) {
        if (!record) return { changed: false, outcome: "ignored" };
        if (record.status === "pending") {
          if (record.operationId && op.operationId &&
              record.operationId !== op.operationId &&
              (opRevision === null || recordRevision === null || recordRevision >= opRevision)) {
            if (!removePending(op)) return { changed: false, outcome: "ignored" };
            return { changed: true, outcome: "superseded" };
          }
          return { changed: false, outcome: "pending" };
        }
        if (record.status === "confirmed") {
          if (opRevision !== null && recordRevision !== null && recordRevision < opRevision) {
            return { changed: false, outcome: "ignored" };
          }
          if (record.enabled === true) {
            if (opRevision === null || recordRevision === null || recordRevision >= opRevision) {
              if (!removePending(op)) return { changed: false, outcome: "ignored" };
              return { changed: true, outcome: "superseded" };
            }
            return { changed: false, outcome: "ignored" };
          }
          if (record.operationId && op.operationId &&
              record.operationId !== op.operationId &&
              !recordConfirmsPlan(record, op.plan)) {
            if (!removePending(op)) return { changed: false, outcome: "ignored" };
            return { changed: true, outcome: "superseded" };
          }
          outcome = "confirmed";
        } else if (record.status === "failed") {
          if (opRevision !== null && recordRevision !== null && recordRevision < opRevision) {
            return { changed: false, outcome: "ignored" };
          }
          if (record.operationId && op.operationId && record.operationId !== op.operationId) {
            if (recordRevision !== null && opRevision !== null && recordRevision >= opRevision) {
              if (!removePending(op)) return { changed: false, outcome: "ignored" };
              return { changed: true, outcome: "superseded" };
            }
            return { changed: false, outcome: "ignored" };
          }
          outcome = "failed";
          errorText = record.lastError || "The Puppet rejected the change.";
        } else {
          return { changed: false, outcome: "ignored" };
        }
      }

      if (outcome === "confirmed") {
        if (!removePending(op)) return { changed: false, outcome: "ignored" };
        const commitError = commitPlan(controlId, op.peerId, op.plan);
        return { changed: true, outcome: "confirmed", error: commitError };
      }
      if (outcome === "failed") {
        if (!removePending(op)) return { changed: false, outcome: "ignored" };
        return {
          changed: true,
          outcome: "failed",
          error: "Could not turn off this feature: " +
            String(errorText || "The Puppet rejected the change.")
        };
      }
      return { changed: false, outcome: "ignored" };
    }

    function reconcilePendingForPeer(peerId, directMessage) {
      const target = String(peerId);
      const results = [];
      const directControl = directMessage ? responseControlId(directMessage) : null;
      for (const op of [...pendingOff.values()]) {
        if (String(op.peerId) !== target) continue;
        if (busy.has(op.id)) continue;
        if (directMessage && directControl !== op.id) continue;
        const result = settlePendingForControl(op.id, op.peerId, directMessage || null);
        if (result.changed) results.push({ ...result, id: op.id });
      }
      return results;
    }

    function reconcilePendingVisible() {
      if (!pendingOff.size) return false;
      const peer = readPeer();
      if (!peer) return false;
      const results = reconcilePendingForPeer(peer.id, null);
      let changed = false;
      for (const item of results) {
        if (item.changed) changed = true;
        if (item.error) notifyError(item.error);
      }
      return changed;
    }

    function refresh(force, skipReconcile) {
      if (!isVisible()) {
        dirty = true;
        return false;
      }
      const pendingChanged = skipReconcile === true ? false : reconcilePendingVisible();
      dirty = false;
      return emitIfChanged(computeRows(), force === true || pendingChanged);
    }

    function activate() {
      // start() already seeded rows when visible; skip a clean recompute (for
      // example the activation hook right after first mount). Any relevant
      // event while hidden sets dirty, so reopening still reads fresh state.
      if (started && !dirty && lastSignature !== null) return false;
      const pendingChanged = isVisible() ? reconcilePendingVisible() : false;
      dirty = false;
      return emitIfChanged(computeRows(), pendingChanged);
    }

    function handleMiniEvent(event) {
      if (suppressMini > 0) return;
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
      // A local publish from another surface is a newer user action. Drop any
      // older pending quick-toggle so its late acknowledgement/rollback can
      // never overwrite the newer action.
      const op = pendingFor(controlId, selectedId);
      const dropped = op ? removePending(op) : false;
      updateOne(controlId, dropped);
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
      } else if (token === "puppetSize") {
        token = "puppet-size";
      } else if (token === "positionController") {
        token = "position-controller";
      }
      return descriptorById.has(token) ? token : null;
    }

    function handleResponse(message) {
      if (!message || typeof message !== "object") return;
      const fromId = message.from != null ? String(message.from) : "";
      if (!fromId) return;
      const selectedId = readSelectedPeerId();
      const isControlSync = message.feature === "control-sync" ||
        message.command === "controlState.get";
      if (isControlSync) {
        if (!isVisible()) {
          if (selectedId === fromId || pendingOffHasPeer(fromId)) dirty = true;
          return;
        }
        if (message.status !== "ok") return;
        const results = reconcilePendingForPeer(fromId, null);
        if (selectedId === fromId) {
          for (const item of results) {
            if (item.error) notifyError(item.error);
          }
          // A fresh snapshot may change any control (including reconnect state)
          // and may settle pending operations; force a UI busy refresh when a
          // pending operation changed.
          refresh(results.length > 0, true);
        }
        return;
      }
      if (!selectedId) return;
      if (fromId !== selectedId) {
        if (!isVisible() || !pendingOffHasPeer(fromId)) return;
        const otherControl = responseControlId(message);
        if (!otherControl || !pendingFor(otherControl, fromId)) return;
        settlePendingForControl(otherControl, fromId, message);
        return;
      }
      if (!isVisible()) {
        dirty = true;
        return;
      }
      const controlId = responseControlId(message);
      if (!controlId) return;
      if (pendingFor(controlId, selectedId)) {
        const result = settlePendingForControl(controlId, selectedId, message);
        if (result.changed) {
          if (result.error) notifyError(result.error);
          updateOne(controlId, true);
        }
        return;
      }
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
      pendingOff.clear();
      suppressMini = 0;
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
      pendingOff.clear();
      suppressMini = 0;
      activeRows.clear();
      lastRows = [];
      lastSignature = null;
      dirty = false;
      observedPeerId = null;
      observedPeerKey = "";
    }

    function commitPlan(controlId, peerId, plan) {
      suppressMini += 1;
      let commitError = null;
      try {
        const currentActions = ROOT.PuppetClientActiveActions;
        const commit = currentActions && typeof currentActions.commitDisable === "function"
          ? currentActions.commitDisable
          : (ACTIONS && typeof ACTIONS.commitDisable === "function" ? ACTIONS.commitDisable : null);
        let result;
        if (!commit) {
          result = { ok: false, error: "The Active actions module cannot save the disabled settings." };
        } else {
          result = commit(controlId, { puppeteer, peerId, plan });
        }
        if (!result || result.ok !== true) {
          commitError = result && result.error
            ? String(result.error) : "Could not save the disabled settings.";
        }
      } catch (error) {
        commitError = "Could not save the disabled settings: " +
          (error && error.message ? error.message : String(error));
      } finally {
        suppressMini = Math.max(0, suppressMini - 1);
      }
      return commitError;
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
      if (pendingBlocks(controlId, peer.id)) return { ok: false, busy: true };
      const snapshot = readSnapshot(controlId, peer);
      let active = false;
      try { active = MODEL.isActive(controlId, snapshot) === true; }
      catch { active = false; }
      // A timed-out disable is still unconfirmed: for controls whose active
      // state depends on the requested record (for example Type, which has no
      // saved state), the pending record hides that state from the model. The
      // stored pending row authorises a retry without dropping the operation.
      const retryable = pendingFor(controlId, peer.id)?.timedOut === true;
      if (!active && !retryable) {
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
        const plan = result.plan || (typeof ACTIONS.planDisable === "function"
          ? ACTIONS.planDisable(controlId, snapshot) : null);
        if (result.committed === true) {
          const old = pendingFor(controlId, peer.id);
          if (old) removePending(old);
          updateOne(controlId, true);
          return { ok: true };
        }
        const record = readRecord(controlId, peer.id);
        if (record && recordMatchesPlan(record, plan, result.requestId)) {
          const old = pendingFor(controlId, peer.id);
          if (old) removePending(old);
          const commitError = commitPlan(controlId, peer.id, plan);
          updateOne(controlId, true);
          if (commitError) {
            notifyError(commitError);
            return { ok: false, error: commitError };
          }
          return { ok: true };
        }
        const descriptor = descriptorById.get(controlId);
        const existingRow = activeRows.get(controlId);
        const row = existingRow ? { ...existingRow } : {
          id: descriptor ? descriptor.id : controlId,
          title: descriptor ? descriptor.title : controlId,
          workspaceId: descriptor ? descriptor.workspaceId : controlId,
          section: descriptor ? descriptor.section : null,
          canToggle: peer.bonded === true
        };
        const pendingRecord = record && record.status === "pending" ? record : null;
        pendingOff.set(pendingKey(peer.id, controlId), {
          id: controlId,
          peerId: peer.id,
          requestId: result.requestId || (pendingRecord && pendingRecord.operationId) || null,
          operationId: (pendingRecord && pendingRecord.operationId) || result.requestId || null,
          revision: pendingRecord && Number.isSafeInteger(Number(pendingRecord.revision))
            ? Number(pendingRecord.revision) : null,
          plan: plan || null,
          row,
          timedOut: false
        });
        updateOne(controlId, false);
        return { ok: true };
      } finally {
        busy.delete(controlId);
        if (!pendingOff.size) suppressMini = 0;
      }
    }

    function getRows() {
      return cloneRows(lastRows);
    }

    function isBusy(id) {
      const controlId = String(id == null ? "" : id);
      if (busy.has(controlId)) return true;
      const peer = readPeer();
      if (!peer) return false;
      return pendingBlocks(controlId, peer.id);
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
