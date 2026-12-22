/* Puppet Client Mini Controls window manager.
 * Registry, pin/unpin lifecycle, lazy bundle loading, state and response
 * subscriptions, position persistence and cleanup for pinned mini-windows.
 * The shared UI (PuppetClientMiniUI) and drag controller (PuppetClientMiniDrag)
 * own DOM construction and pointer interaction.
 */
(() => {
  "use strict";

  const ROOT = typeof window !== "undefined" ? window : globalThis;
  const Shared = ROOT.PuppetClientMiniShared;
  const Drag = ROOT.PuppetClientMiniDrag;
  const UI = ROOT.PuppetClientMiniUI;
  if (!Shared || !Drag || !UI) {
    console.error("[Puppet Client Mini Controls] Shared, drag or UI module is not loaded.");
    return;
  }

  const BUNDLE_ALIASES = Object.freeze({
    "text-overlay-watermark": "text-overlay"
  });
  const WIDGET_TYPES = new Set([
    "toggle", "range", "select", "segmented", "number", "text", "button"
  ]);

  const definitions = new Map();
  const pins = new Map();
  const windows = new Map();
  const pendingLoads = new Set();
  const listeners = new Set();
  let globalUnsubs = [];
  let layer = null;
  let zCounter = 0;
  let suppressed = false;

  const isRecord = value => !!value && typeof value === "object" && !Array.isArray(value);
  const clone = value => {
    if (value === undefined) return undefined;
    try { return JSON.parse(JSON.stringify(value)); }
    catch { return undefined; }
  };
  const hasDocument = () => !!(ROOT.document && typeof ROOT.document.createElement === "function");

  function warn(...parts) {
    console.warn("[Puppet Client Mini Controls]", ...parts);
  }

  function store() {
    const candidate = ROOT.PuppetClientAccountStore;
    return candidate && typeof candidate === "object" ? candidate : null;
  }

  function readStorePins() {
    const active = store();
    if (!active || typeof active.getMiniWindows !== "function") return {};
    try { return Shared.cleanMiniWindows(active.getMiniWindows()); }
    catch (error) {
      warn("Could not read pinned mini-windows.", error);
      return {};
    }
  }

  function savePins() {
    const active = store();
    if (!active || typeof active.setMiniWindows !== "function") return;
    const map = {};
    for (const [id, position] of pins) {
      map[id] = { left: position.left, top: position.top };
    }
    const clean = Shared.cleanMiniWindows(map);
    try {
      const result = active.setMiniWindows(clean);
      if (result && typeof result.catch === "function") {
        result.catch(error => warn("Could not persist pinned mini-windows.", error));
      }
    } catch (error) {
      warn("Could not persist pinned mini-windows.", error);
    }
  }

  function getLayerZ() {
    const layers = ROOT.PuppetClientLayers;
    const value = layers && Number.isFinite(layers.MINI_WINDOWS) ? layers.MINI_WINDOWS : 2147483330;
    return String(value);
  }

  function ensureLayer() {
    if (layer) return layer;
    if (!hasDocument()) return null;
    try {
      if (typeof UI.ensureStyle === "function") UI.ensureStyle();
      layer = typeof UI.createLayer === "function" ? UI.createLayer() : null;
      if (layer) {
        layer.style.zIndex = getLayerZ();
        layer.hidden = suppressed === true;
        if (layer.style) layer.style.display = suppressed ? "none" : "";
      } else {
        try { UI.releaseStyle?.(); } catch {}
      }
    } catch (error) {
      warn("Could not create the mini-window layer.", error);
      layer = null;
      try { UI.releaseStyle?.(); } catch {}
    }
    return layer;
  }

  function releaseLayer() {
    if (layer) {
      try { UI.destroyLayer?.(layer); } catch (error) { warn("Could not remove the mini-window layer.", error); }
      layer = null;
    }
    try { UI.releaseStyle?.(); } catch (error) { warn("Could not remove the mini-window style.", error); }
    zCounter = 0;
  }

  function releaseLayerIfEmpty() {
    if (!windows.size && layer) releaseLayer();
  }

  function getSelectedPeer() {
    const puppeteer = ROOT.PuppetClientPuppeteer;
    if (!puppeteer || typeof puppeteer.getSelectedParticipant !== "function") return null;
    try {
      const peer = puppeteer.getSelectedParticipant();
      if (!peer || peer.id == null) return null;
      return { ...peer, id: String(peer.id), bonded: peer.bonded === true };
    } catch (error) {
      warn("Could not read the selected Puppet.", error);
      return null;
    }
  }

  function metadataSignature(peer) {
    if (!peer || !peer.metadata) return "";
    try { return JSON.stringify(peer.metadata); } catch { return ""; }
  }

  function samePeerSnapshot(left, right) {
    if (!left && !right) return true;
    if (!left || !right) return false;
    return String(left.id) === String(right.id) &&
      (left.bonded === true) === (right.bonded === true) &&
      String(left.label == null ? "" : left.label) === String(right.label == null ? "" : right.label) &&
      metadataSignature(left) === metadataSignature(right);
  }

  function samePeerId(left, right) {
    return String(left == null ? "" : left) === String(right == null ? "" : right);
  }

  function defaultStatusFor(peer) {
    if (!peer) return "No Puppet selected";
    if (peer.bonded !== true) return "Tether not verified";
    return "";
  }

  function positionRoot(root, position) {
    if (!root || !root.style) return;
    const left = Number.isFinite(position.left) ? Math.round(position.left) : 0;
    const top = Number.isFinite(position.top) ? Math.round(position.top) : 0;
    root.style.left = left + "px";
    root.style.top = top + "px";
    root.style.right = "auto";
    root.style.bottom = "auto";
    root.style.transform = "none";
  }

  function setWindowStatus(win, text) {
    if (!win || win.destroyed) return;
    win.statusText = text == null ? "" : String(text);
    try { win.record.setStatus?.(win.statusText); } catch (error) { warn("Could not update mini status.", error); }
  }

  function addListener(list, fn) {
    if (typeof fn !== "function") throw new TypeError("Mini control listener must be a function.");
    list.push(fn);
    let active = true;
    return () => {
      if (!active) return;
      active = false;
      const index = list.indexOf(fn);
      if (index >= 0) list.splice(index, 1);
    };
  }

  function notifyList(list, value, label) {
    for (const fn of [...list]) {
      try { fn(value); }
      catch (error) { console.error("[Puppet Client Mini Controls] " + label + " listener failed:", error); }
    }
  }

  function notifyPinListeners(controlId, pinned) {
    const event = Object.freeze({ controlId, pinned: pinned === true });
    for (const listener of [...listeners]) {
      try { listener(event); }
      catch (error) { console.error("[Puppet Client Mini Controls] Pin listener failed:", error); }
    }
  }

  function readPath(state, path) {
    if (!path || !isRecord(state)) return undefined;
    const parts = String(path).split(".");
    let current = state;
    for (const part of parts) {
      if (current == null || typeof current !== "object") return undefined;
      if (!Object.prototype.hasOwnProperty.call(current, part)) return undefined;
      current = current[part];
    }
    return current;
  }

  function writePath(state, path, value) {
    if (!path) return null;
    const parts = String(path).split(".");
    if (!parts.length) return null;
    for (const part of parts) {
      if (!part || part === "__proto__" || part === "constructor" || part === "prototype") return null;
    }
    const base = isRecord(state) ? clone(state) : {};
    if (!isRecord(base)) return null;
    let current = base;
    for (let index = 0; index < parts.length - 1; index += 1) {
      const part = parts[index];
      if (!isRecord(current[part])) current[part] = {};
      current = current[part];
    }
    current[parts[parts.length - 1]] = value;
    return base;
  }

  function normaliseState(win, rawState) {
    if (!isRecord(rawState)) return null;
    let next = clone(rawState);
    if (!isRecord(next)) return null;
    const mini = win.meta && win.meta.mini;
    if (mini && typeof mini.normalise === "function") {
      try {
        const checked = mini.normalise(clone(next));
        if (isRecord(checked)) next = checked;
        else return null;
      } catch (error) {
        warn("Mini state normaliser failed.", error);
        return null;
      }
    }
    return next;
  }

  function readState(win) {
    const mini = win.meta && win.meta.mini;
    let state;
    try {
      if (mini && typeof mini.read === "function") state = mini.read(win.api);
      else state = win.api.get("state", {});
    } catch (error) {
      warn("Could not read mini state.", error);
      state = {};
    }
    if (mini && typeof mini.normalise === "function") {
      try {
        const checked = mini.normalise(isRecord(state) ? clone(state) : {});
        if (isRecord(checked)) state = checked;
      } catch (error) {
        warn("Mini state normaliser failed.", error);
      }
    }
    return isRecord(state) ? clone(state) : {};
  }

  function descriptorValue(win, descriptor) {
    const state = isRecord(win.state) ? win.state : {};
    if (typeof descriptor.get === "function") {
      try { return descriptor.get(state, win.api); }
      catch (error) { warn("Widget value getter failed.", error); return undefined; }
    }
    return readPath(state, descriptor.key);
  }

  function descriptorNextState(win, descriptor, value) {
    const state = isRecord(win.state) ? win.state : {};
    if (typeof descriptor.set === "function") {
      try {
        const next = descriptor.set(clone(state), value, win.api);
        return isRecord(next) ? next : null;
      } catch (error) {
        warn("Widget value setter failed.", error);
        return null;
      }
    }
    return writePath(state, descriptor.key, value);
  }

  function refreshDeclarative(win) {
    if (!win || win.destroyed || win.custom) return;
    const state = isRecord(win.state) ? win.state : {};
    for (const entry of win.widgets) {
      if (!entry || !entry.widget) continue;
      const descriptor = entry.descriptor;
      const value = descriptorValue(win, descriptor);
      let hidden = false;
      if (typeof descriptor.when === "function") {
        try { hidden = !descriptor.when(state, win.api); }
        catch (error) { warn("Widget visibility rule failed.", error); hidden = false; }
      }
      let disabled = !win.api.bonded;
      if (!disabled && typeof descriptor.disabled === "function") {
        try { disabled = descriptor.disabled(state, win.api) === true; }
        catch (error) { warn("Widget disabled rule failed.", error); disabled = false; }
      }
      const element = entry.widget.element;
      if (element && typeof element === "object" && element.hidden !== hidden) element.hidden = hidden;
      try { entry.widget.update(value, disabled, state); }
      catch (error) { warn("Widget update failed.", error); }
    }
  }

  function buildWidgets(win) {
    const mini = win.meta && win.meta.mini;
    const descriptors = mini && Array.isArray(mini.controls) ? mini.controls : [];
    for (const descriptor of descriptors) {
      if (!isRecord(descriptor) || !WIDGET_TYPES.has(descriptor.type)) {
        warn("Skipped an invalid mini control descriptor.");
        continue;
      }
      if (descriptor.type === "button" && typeof descriptor.onClick !== "function") {
        warn("Skipped a mini button without onClick.");
        continue;
      }
      let widget;
      try {
        widget = UI.createWidget(descriptor, {
          onChange: value => handleWidgetChange(win, descriptor, value),
          onInput: () => {},
          onClick: () => handleButtonClick(win, descriptor)
        });
      } catch (error) {
        warn("Could not create a mini control widget.", error);
        continue;
      }
      if (!widget || !widget.element) continue;
      win.widgets.push({ descriptor, widget });
      try { win.record.body.appendChild(widget.element); }
      catch (error) { warn("Could not mount a mini control widget.", error); }
    }
  }

  function handleWidgetChange(win, descriptor, value) {
    if (!win || win.destroyed) return;
    if (!win.api.bonded) {
      setWindowStatus(win, defaultStatusFor(win.peer));
      refreshDeclarative(win);
      return;
    }
    const nextState = descriptorNextState(win, descriptor, value);
    if (!nextState) {
      refreshDeclarative(win);
      return;
    }
    win.api.apply(nextState, { key: descriptor.key, value, descriptor });
  }

  function handleButtonClick(win, descriptor) {
    if (!win || win.destroyed) return;
    if (!win.api.bonded) {
      setWindowStatus(win, defaultStatusFor(win.peer));
      return;
    }
    try {
      descriptor.onClick(win.api, win.api.getState());
    } catch (error) {
      setWindowStatus(win, "Could not apply: " + (error && error.message ? error.message : String(error)));
    }
  }

  function apiGet(win, key, fallback) {
    const peerId = win.api.peerId;
    if (!peerId) return fallback;
    const puppeteer = ROOT.PuppetClientPuppeteer;
    if (!puppeteer || typeof puppeteer.getControlSetting !== "function") return fallback;
    try { return puppeteer.getControlSetting(win.id, key, fallback, peerId); }
    catch (error) { warn("Could not read control setting.", error); return fallback; }
  }

  function apiSet(win, key, value) {
    const peerId = win.api.peerId;
    if (!peerId) throw new Error("No Puppet selected.");
    const puppeteer = ROOT.PuppetClientPuppeteer;
    if (!puppeteer || typeof puppeteer.setControlSetting !== "function") {
      throw new Error("Control settings are unavailable.");
    }
    return puppeteer.setControlSetting(win.id, key, value, peerId);
  }

  function apiSend(win, command, payload) {
    if (!win.api.bonded) throw new Error("Select a verified Puppet tether first.");
    const puppeteer = ROOT.PuppetClientPuppeteer;
    if (!puppeteer || typeof puppeteer.sendCommand !== "function") {
      throw new Error("The control transport is unavailable.");
    }
    const requestId = puppeteer.sendCommand(command, payload, win.api.peerId);
    // Read-only requests are handled by the mini's own response listener; they
    // must not show a mutation status such as "Applied." in the footer.
    if (!/\.get$/i.test(String(command || "").trim())) {
      win.lastRequestId = requestId == null ? null : String(requestId);
    }
    return requestId;
  }

  function apiApply(win, nextState, change) {
    if (!win || win.destroyed) return false;
    if (!isRecord(nextState)) {
      setWindowStatus(win, "These settings could not be applied.");
      refreshDeclarative(win);
      return false;
    }
    const candidate = clone(nextState);
    if (!isRecord(candidate)) {
      setWindowStatus(win, "These settings could not be applied.");
      refreshDeclarative(win);
      return false;
    }
    const mini = win.meta && win.meta.mini;
    let canonical = null;
    try {
      if (mini && typeof mini.apply === "function") {
        const applied = mini.apply(win.api, candidate, change || null);
        if (isRecord(applied)) canonical = clone(applied);
      } else if (win.fallback) throw new Error("Quick controls are unavailable.");
      else {
        win.api.set("state", candidate);
        win.api.send(win.id + ".set", candidate);
      }
    } catch (error) {
      setWindowStatus(win, "Could not apply: " + (error && error.message ? error.message : String(error)));
      if (!win.custom) refreshDeclarative(win);
      return false;
    }
    win.state = isRecord(canonical) ? canonical : clone(candidate);
    try { Shared.publish(win.id, win.api.peerId, "mini", win.api.clone(win.state)); }
    catch (error) { warn("Could not publish mini state.", error); }
    if (!win.custom) refreshDeclarative(win);
    return true;
  }

  function apiRefresh(win) {
    if (!win || win.destroyed) return;
    win.state = readState(win);
    if (win.custom) {
      notifyList(win.syncListeners, Object.freeze({
        controlId: win.id,
        peerId: win.api.peerId,
        source: "workspace",
        state: clone(win.state)
      }), "Sync");
      return;
    }
    refreshDeclarative(win);
  }

  function apiControlState(win) {
    const peerId = win.api.peerId;
    if (!peerId) return null;
    const puppeteer = ROOT.PuppetClientPuppeteer;
    if (!puppeteer || typeof puppeteer.getControlState !== "function") return null;
    try { return puppeteer.getControlState(win.id, peerId); }
    catch (error) { warn("Could not read control state.", error); return null; }
  }

  function apiControlStatus(win) {
    const peerId = win.api.peerId;
    if (!peerId) return null;
    const puppeteer = ROOT.PuppetClientPuppeteer;
    if (!puppeteer || typeof puppeteer.getControlStatus !== "function") return null;
    try { return puppeteer.getControlStatus(win.id, peerId); }
    catch (error) { warn("Could not read control status.", error); return null; }
  }

  function createApi(win) {
    return Object.freeze({
      controlId: win.id,
      get peer() { return win.peer; },
      get peerId() { return win.peer && win.peer.id != null ? String(win.peer.id) : null; },
      get bonded() { return !!(win.peer && win.peer.bonded === true); },
      get: (key, fallback) => apiGet(win, key, fallback),
      set: (key, value) => apiSet(win, key, value),
      send: (command, payload) => apiSend(win, command, payload),
      apply: (nextState, change) => apiApply(win, nextState, change),
      refresh: () => apiRefresh(win),
      getState: () => clone(isRecord(win.state) ? win.state : {}) || {},
      getControlStatus: () => apiControlStatus(win),
      getControlState: () => apiControlState(win),
      onResponse: fn => addListener(win.responseListeners, fn),
      onSync: fn => addListener(win.syncListeners, fn),
      onPeerChange: fn => addListener(win.peerListeners, fn),
      setStatus: text => setWindowStatus(win, text),
      publish: state => {
        if (!win || win.destroyed) return false;
        const next = clone(isRecord(state) ? state : win.state);
        if (!isRecord(next)) return false;
        win.state = next;
        try { Shared.publish(win.id, win.api.peerId, "mini", clone(next)); }
        catch (error) { warn("Could not publish mini state.", error); }
        if (!win.custom) refreshDeclarative(win);
        return true;
      },
      clone: value => clone(value)
    });
  }

  function attachResponseListener(win) {
    const puppeteer = ROOT.PuppetClientPuppeteer;
    if (!puppeteer || typeof puppeteer.onResponse !== "function") return;
    let unsubscribe;
    try { unsubscribe = puppeteer.onResponse(message => handleResponse(win, message)); }
    catch (error) { warn("Could not subscribe to control responses.", error); return; }
    if (typeof unsubscribe === "function") win.unsubs.push(unsubscribe);
  }

  function handleResponse(win, message) {
    if (!win || win.destroyed || !message || typeof message !== "object") return;
    const peerId = win.api.peerId;
    if (!peerId || String(message.from) !== String(peerId)) return;
    const matched = win.lastRequestId != null && message.requestId != null &&
      String(message.requestId) === String(win.lastRequestId);
    if (matched) {
      const status = message.status;
      if (status === "ok") {
        setWindowStatus(win, "Applied.");
        win.lastRequestId = null;
      } else if (status === "queued" || status === "pending") {
        setWindowStatus(win, "Saved — pending delivery.");
      } else if (status === "timeout") {
        setWindowStatus(win, "No confirmation yet; delivery retries.");
      } else {
        const reason = message.error && message.error.message ? message.error.message : (status || "unknown error");
        setWindowStatus(win, "Not applied: " + reason);
        win.lastRequestId = null;
        if (!win.custom) {
          win.state = readState(win);
          refreshDeclarative(win);
        }
      }
    }
    notifyList(win.responseListeners, message, "Response");
  }

  function attachSyncListener(win) {
    try {
      const unsubscribe = Shared.subscribe(win.id, event => handleSyncEvent(win, event));
      if (typeof unsubscribe === "function") win.unsubs.push(unsubscribe);
    } catch (error) {
      warn("Could not subscribe to workspace state.", error);
    }
  }

  function handleSyncEvent(win, event) {
    if (!win || win.destroyed || !event) return;
    if (!samePeerId(event.peerId, win.api.peerId)) return;
    if (event.source === "mini") return;
    const next = normaliseState(win, event.state);
    win.state = next || readState(win);
    if (!win.custom) refreshDeclarative(win);
    notifyList(win.syncListeners, Object.freeze({
      controlId: win.id,
      peerId: win.api.peerId,
      source: event.source === "mini" ? "mini" : "workspace",
      state: clone(win.state)
    }), "Sync");
  }

  function attachDrag(win) {
    const position = pins.get(win.id);
    if (!position) return;
    try {
      const controller = Drag.attach({
        windowEl: win.record.root,
        handle: win.record.handle,
        left: position.left,
        top: position.top,
        onStart: () => focusWindow(win.id),
        onCommit: next => {
          if (!next || win.destroyed) return;
          const entry = pins.get(win.id);
          if (!entry) return;
          entry.left = next.left;
          entry.top = next.top;
          savePins();
        }
      });
      win.drag = controller && typeof controller.destroy === "function" ? controller : null;
    } catch (error) {
      warn("Could not enable window dragging.", error);
      win.drag = null;
    }
  }

  function ensureGlobalListeners() {
    if (globalUnsubs.length || !windows.size) return;
    const puppeteer = ROOT.PuppetClientPuppeteer;
    if (!puppeteer) return;
    for (const [name, force] of [["onSelectionChange", false], ["onParticipantStatus", true]]) {
      if (typeof puppeteer[name] !== "function") continue;
      try {
        const unsubscribe = puppeteer[name](() => refreshAllPeers(force));
        if (typeof unsubscribe === "function") globalUnsubs.push(unsubscribe);
      } catch (error) {
        warn("Could not subscribe to participant changes.", error);
      }
    }
  }

  function releaseGlobalListeners() {
    for (const unsubscribe of globalUnsubs) {
      try { unsubscribe(); } catch {}
    }
    globalUnsubs = [];
  }

  function refreshAllPeers(force) {
    if (!windows.size) return;
    const peer = getSelectedPeer();
    for (const win of [...windows.values()]) updatePeer(win, peer, force === true);
  }

  function updatePeer(win, peer, force) {
    if (!win || win.destroyed) return;
    const unchanged = samePeerSnapshot(win.peer, peer);
    if (unchanged && !force) return;
    win.peer = peer;
    if (!unchanged) {
      win.lastRequestId = null;
      setWindowStatus(win, defaultStatusFor(peer));
    }
    if (win.fallback) return;
    win.state = readState(win);
    if (win.custom) {
      // Clear stale transient status text on presence/metadata refreshes, then
      // let the custom renderer decide its contextual status.
      if (unchanged) setWindowStatus(win, defaultStatusFor(peer));
      notifyList(win.peerListeners, peer, "Peer");
    } else {
      refreshDeclarative(win);
    }
  }

  function focusWindow(windowId) {
    const win = windows.get(String(windowId));
    if (!win || win.destroyed) return false;
    if (win.z !== zCounter) {
      zCounter += 1;
      win.z = zCounter;
      try {
        if (win.record.root && win.record.root.style) win.record.root.style.zIndex = String(zCounter);
      } catch {}
    }
    return true;
  }

  function bringToFront(windowId) {
    const id = String(windowId == null ? "" : windowId);
    const win = windows.get(id);
    if (!win || win.destroyed) return false;
    focusWindow(id);
    try { win.record.root.focus?.({ preventScroll: true }); }
    catch { try { win.record.root.focus?.(); } catch {} }
    return true;
  }

  function appendError(host, message) {
    if (!host || !hasDocument()) return;
    try {
      const text = ROOT.document.createElement("p");
      text.className = "pc-mini-error";
      text.textContent = String(message || "");
      host.appendChild(text);
    } catch {}
  }

  function catalogueTitle(id) {
    const catalogue = ROOT.PuppetClientControlCatalogue;
    if (Array.isArray(catalogue)) {
      const entry = catalogue.find(item => item && item.id === id);
      if (entry && typeof entry.title === "string" && entry.title.trim()) return entry.title;
    }
    return id;
  }

  function createFallbackWindow(id, message) {
    if (windows.has(id)) return true;
    const position = pins.get(id);
    if (!position) return false;
    if (!ensureLayer()) return false;
    const title = catalogueTitle(id);
    let record;
    try {
      record = UI.createWindow({
        id,
        title,
        onUnpin: () => unpin(id),
        onOpenFull: () => openFullControls(id),
        onFocus: () => focusWindow(id)
      });
    } catch (error) {
      warn("Could not create the fallback mini-window.", error);
      releaseLayerIfEmpty();
      return false;
    }
    if (!record || !record.root) {
      releaseLayerIfEmpty();
      return false;
    }
    try { layer.appendChild(record.root); }
    catch (error) {
      warn("Could not mount the fallback mini-window.", error);
      try { record.destroy?.(); } catch {}
      releaseLayerIfEmpty();
      return false;
    }
    positionRoot(record.root, position);
    zCounter += 1;
    if (record.root.style) record.root.style.zIndex = String(zCounter);
    const win = {
      id,
      meta: { windowId: id, title, description: "", mini: null, bundleId: BUNDLE_ALIASES[id] || id },
      record,
      fallback: true,
      custom: false,
      customCleanup: null,
      widgets: [],
      drag: null,
      peer: null,
      state: {},
      statusText: "",
      lastRequestId: null,
      z: zCounter,
      destroyed: false,
      responseListeners: [],
      syncListeners: [],
      peerListeners: [],
      unsubs: [],
      api: null
    };
    windows.set(id, win);
    win.api = createApi(win);
    win.peer = getSelectedPeer();
    appendError(record.body, message || "Quick controls could not load.");
    try { record.setStatus?.(""); } catch {}
    attachDrag(win);
    ensureGlobalListeners();
    return true;
  }

  function createWindow(id, meta) {
    if (windows.has(id)) return true;
    const position = pins.get(id);
    if (!position) return false;
    if (!ensureLayer()) return false;
    const mini = meta && meta.mini;
    const title = meta && meta.title ? String(meta.title) : (mini && mini.title ? String(mini.title) : id);
    let record;
    try {
      record = UI.createWindow({
        id,
        title,
        subtitle: mini && typeof mini.subtitle === "string" ? mini.subtitle : "",
        width: meta && typeof meta === "object" && Number.isFinite(meta.width) ? meta.width : (mini && Number.isFinite(mini.width) ? mini.width : undefined),
        onUnpin: () => unpin(id),
        onOpenFull: () => openFullControls(id),
        onFocus: () => focusWindow(id)
      });
    } catch (error) {
      warn("Could not create a mini-window.", error);
      releaseLayerIfEmpty();
      return false;
    }
    if (!record || !record.root || !record.body) {
      releaseLayerIfEmpty();
      return false;
    }
    try { layer.appendChild(record.root); }
    catch (error) {
      warn("Could not mount a mini-window.", error);
      try { record.destroy?.(); } catch {}
      releaseLayerIfEmpty();
      return false;
    }
    positionRoot(record.root, position);
    zCounter += 1;
    if (record.root.style) record.root.style.zIndex = String(zCounter);
    const win = {
      id,
      meta,
      record,
      fallback: false,
      custom: false,
      customCleanup: null,
      widgets: [],
      drag: null,
      peer: null,
      state: {},
      statusText: "",
      lastRequestId: null,
      z: zCounter,
      destroyed: false,
      responseListeners: [],
      syncListeners: [],
      peerListeners: [],
      unsubs: [],
      api: null
    };
    windows.set(id, win);
    win.api = createApi(win);
    win.peer = getSelectedPeer();
    win.state = readState(win);
    setWindowStatus(win, defaultStatusFor(win.peer));
    attachResponseListener(win);
    attachSyncListener(win);
    try {
      if (mini && typeof mini.custom === "function") {
        win.custom = true;
        const cleanup = mini.custom(win.api, record.body);
        if (typeof cleanup === "function") win.customCleanup = cleanup;
        else if (cleanup && typeof cleanup.destroy === "function") win.customCleanup = () => cleanup.destroy();
      } else {
        buildWidgets(win);
        refreshDeclarative(win);
      }
    } catch (error) {
      warn("Could not build mini controls.", error);
      win.custom = false;
      appendError(record.body, "Quick controls could not be displayed.");
    }
    attachDrag(win);
    ensureGlobalListeners();
    return true;
  }

  function destroyWindow(win) {
    if (!win || win.destroyed) return;
    win.destroyed = true;
    windows.delete(win.id);
    if (win.drag && typeof win.drag.destroy === "function") {
      try { win.drag.destroy(); } catch (error) { warn("Could not stop window dragging.", error); }
    }
    win.drag = null;
    if (win.customCleanup) {
      try { win.customCleanup(); } catch (error) { warn("Could not clean up custom mini controls.", error); }
    }
    win.customCleanup = null;
    for (const entry of win.widgets) {
      try { entry.widget.destroy?.(); } catch {}
    }
    win.widgets = [];
    for (const unsubscribe of win.unsubs) {
      try { unsubscribe(); } catch {}
    }
    win.unsubs = [];
    win.responseListeners = [];
    win.syncListeners = [];
    win.peerListeners = [];
    try { win.record.destroy?.(); } catch (error) { warn("Could not remove a mini-window.", error); }
    if (!windows.size) {
      releaseGlobalListeners();
      releaseLayer();
    }
  }

  function ensureWindow(id) {
    if (windows.has(id)) return true;
    if (!pins.has(id)) return false;
    const meta = definitions.get(id);
    if (meta) return createWindow(id, meta);
    requestLoad(id);
    return true;
  }

  function requestLoad(id) {
    if (pendingLoads.has(id) || windows.has(id)) return;
    const runtime = ROOT.PuppetClientRuntime;
    const meta = definitions.get(id);
    const bundleId = meta && meta.bundleId ? meta.bundleId : (BUNDLE_ALIASES[id] || id);
    if (!runtime || typeof runtime.loadControl !== "function") {
      createFallbackWindow(id, "Quick controls are unavailable.");
      return;
    }
    pendingLoads.add(id);
    let pending;
    try { pending = runtime.loadControl(bundleId); }
    catch (error) {
      pendingLoads.delete(id);
      if (pins.has(id) && !windows.has(id)) createFallbackWindow(id, "Quick controls could not load.");
      return;
    }
    Promise.resolve(pending).then(() => {
      pendingLoads.delete(id);
      if (!pins.has(id) || windows.has(id)) return;
      const loaded = definitions.get(id);
      if (loaded) createWindow(id, loaded);
      else createFallbackWindow(id, "Quick controls could not load.");
    }, () => {
      pendingLoads.delete(id);
      if (pins.has(id) && !windows.has(id)) createFallbackWindow(id, "Quick controls could not load.");
    });
  }

  function registerMini(windowId, metaInput) {
    const id = String(windowId == null ? "" : windowId);
    if (!Shared.isValidControlId(id)) {
      warn("Ignored a mini definition with an invalid control id.");
      return false;
    }
    const input = metaInput && typeof metaInput === "object" ? metaInput : null;
    const mini = input ? input.mini : null;
    const valid = !!mini && typeof mini === "object" &&
      (typeof mini.custom === "function" || Array.isArray(mini.controls));
    if (!valid) {
      warn("Ignored an invalid mini definition for '" + id + "'.");
      return false;
    }
    const rawTitle = input.title != null ? input.title : mini.title;
    const title = typeof rawTitle === "string" && rawTitle.trim() ? rawTitle.trim() : catalogueTitle(id);
    const bundleId = typeof input.bundleId === "string" && input.bundleId
      ? input.bundleId
      : (typeof input.controlId === "string" && input.controlId ? input.controlId : (BUNDLE_ALIASES[id] || id));
    const meta = Object.freeze({
      windowId: id,
      title,
      description: typeof input.description === "string" ? input.description : "",
      mini,
      bundleId
    });
    definitions.set(id, meta);
    const existing = windows.get(id);
    if (existing) {
      if (existing.fallback) {
        destroyWindow(existing);
        if (pins.has(id)) createWindow(id, meta);
      } else {
        existing.meta = meta;
        try { existing.record.setTitle?.(title); } catch {}
      }
    } else if (pins.has(id)) {
      createWindow(id, meta);
    }
    notifyPinListeners(id, pins.has(id));
    return true;
  }

  function pin(windowId) {
    const id = String(windowId == null ? "" : windowId);
    if (!Shared.isValidControlId(id)) return false;
    if (windows.has(id)) {
      bringToFront(id);
      notifyPinListeners(id, true);
      return true;
    }
    if (pins.has(id)) {
      ensureWindow(id);
      notifyPinListeners(id, true);
      return true;
    }
    if (!hasDocument()) return false;
    const position = Shared.defaultPosition(pins.size, ROOT.innerWidth, ROOT.innerHeight);
    pins.set(id, { left: position.left, top: position.top });
    savePins();
    const ensured = ensureWindow(id);
    if (!ensured) {
      pins.delete(id);
      savePins();
      notifyPinListeners(id, false);
      return false;
    }
    notifyPinListeners(id, true);
    return true;
  }

  function unpin(windowId) {
    const id = String(windowId == null ? "" : windowId);
    if (!Shared.isValidControlId(id)) return false;
    const hadPin = pins.has(id);
    const existing = windows.get(id);
    if (!hadPin && !existing) return false;
    pins.delete(id);
    savePins();
    if (existing) destroyWindow(existing);
    notifyPinListeners(id, false);
    return true;
  }

  function isPinned(windowId) {
    return pins.has(String(windowId == null ? "" : windowId));
  }

  function hasDefinition(windowId) {
    return definitions.has(String(windowId == null ? "" : windowId));
  }

  function getMiniIds() {
    return [...definitions.keys()];
  }

  function subscribe(listener) {
    if (typeof listener !== "function") throw new TypeError("Mini controls listener must be a function.");
    listeners.add(listener);
    let active = true;
    return () => {
      if (!active) return;
      active = false;
      listeners.delete(listener);
    };
  }

  function openFullControls(windowId) {
    const id = String(windowId == null ? "" : windowId);
    if (!Shared.isValidControlId(id)) return false;
    const meta = definitions.get(id);
    const bundleId = meta && meta.bundleId ? meta.bundleId : (BUNDLE_ALIASES[id] || id);
    const puppeteer = ROOT.PuppetClientPuppeteer;
    const panel = ROOT.PuppetClientControlPanel;
    let opened = false;
    let featureHandled = false;
    if (puppeteer && typeof puppeteer.openFeature === "function") {
      featureHandled = true;
      try { opened = puppeteer.openFeature("control") === true; }
      catch (error) { warn("Could not open the Control workspace.", error); opened = false; }
    }
    if ((opened || !featureHandled) && panel && typeof panel.open === "function") {
      try {
        panel.open(bundleId, id === "text-overlay-watermark" ? "watermark" : undefined);
        opened = true;
      } catch (error) {
        warn("Could not open full controls.", error);
      }
    }
    if (!opened) {
      const win = windows.get(id);
      if (win && !win.destroyed) setWindowStatus(win, "Puppet Client is not available right now.");
    }
    return opened;
  }

  function setSuppressed(value) {
    suppressed = value === true;
    if (layer) {
      layer.hidden = suppressed;
      if (layer.style) layer.style.display = suppressed ? "none" : "";
    }
    return suppressed;
  }

  function pinsMatch(saved) {
    const keys = Object.keys(saved);
    if (pins.size !== keys.length) return false;
    for (const [id, position] of pins) {
      const target = saved[id];
      if (!target) return false;
      if (Math.round(position.left) !== target.left || Math.round(position.top) !== target.top) return false;
    }
    return true;
  }

  function handleRuntimeAttach() {
    if (!hasDocument()) return false;
    const saved = readStorePins();
    const same = pinsMatch(saved);
    const added = [];
    if (!same) {
      for (const win of [...windows.values()]) destroyWindow(win);
      windows.clear();
      pendingLoads.clear();
      pins.clear();
      for (const key of Object.keys(saved)) {
        pins.set(key, { left: saved[key].left, top: saved[key].top });
        added.push(key);
      }
    }
    if (!pins.size) return true;
    for (const id of [...pins.keys()]) ensureWindow(id);
    for (const id of added) notifyPinListeners(id, true);
    return true;
  }

  function handleRuntimeDetach() {
    const idList = [...pins.keys()];
    for (const win of [...windows.values()]) destroyWindow(win);
    windows.clear();
    pins.clear();
    pendingLoads.clear();
    suppressed = false;
    releaseGlobalListeners();
    if (layer) releaseLayer();
    for (const id of idList) notifyPinListeners(id, false);
    return true;
  }

  ROOT.PuppetClientMiniControls = Object.freeze({
    registerMini,
    pin,
    unpin,
    isPinned,
    hasDefinition,
    getMiniIds,
    subscribe,
    bringToFront,
    openFullControls,
    setSuppressed,
    handleRuntimeAttach,
    handleRuntimeDetach
  });
  console.info("[Puppet Client Mini Controls] Window manager ready.");
})();
