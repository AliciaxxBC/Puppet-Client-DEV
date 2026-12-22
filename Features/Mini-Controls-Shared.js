/* Puppet Client Mini Controls shared model.
 * Pure validation/position helpers and the synchronous workspace <-> mini
 * notification bus. No DOM, timers, observers or network access.
 */
(() => {
  "use strict";

  const ROOT = typeof window !== "undefined" ? window : globalThis;
  const SCHEMA_VERSION = 1;
  const MAX_POSITION = 100000;
  const MAX_WINDOWS = 64;
  const VALID_ID = /^[a-z0-9][a-z0-9._-]{0,63}$/i;
  const FORBIDDEN_KEYS = new Set(["__proto__", "constructor", "prototype"]);
  const subscribers = new Map();

  const isRecord = value => !!value && typeof value === "object" && !Array.isArray(value);
  const isFiniteNumber = value => typeof value === "number" && Number.isFinite(value);
  const clampPosition = value => Math.max(-MAX_POSITION, Math.min(MAX_POSITION, Math.round(value)));

  function isValidControlId(value) {
    return typeof value === "string" && VALID_ID.test(value);
  }

  function cleanMiniWindows(value) {
    const clean = {};
    if (!isRecord(value)) return clean;
    let count = 0;
    for (const key of Object.keys(value)) {
      if (count >= MAX_WINDOWS) break;
      if (FORBIDDEN_KEYS.has(key) || !isValidControlId(key)) continue;
      const entry = value[key];
      if (!isRecord(entry)) continue;
      if (!isFiniteNumber(entry.left) || !isFiniteNumber(entry.top)) continue;
      Object.defineProperty(clean, key, {
        value: {
          left: clampPosition(entry.left),
          top: clampPosition(entry.top)
        },
        enumerable: true,
        configurable: true,
        writable: true
      });
      count += 1;
    }
    return clean;
  }

  function defaultPosition(index, viewportWidth, viewportHeight) {
    const slot = Number.isInteger(index) && index > 0 ? index % 8 : 0;
    const width = isFiniteNumber(viewportWidth) && viewportWidth > 0 ? viewportWidth : 1280;
    const height = isFiniteNumber(viewportHeight) && viewportHeight > 0 ? viewportHeight : 720;
    const left = 24 + slot * 30;
    const top = 24 + slot * 30;
    const maxLeft = Math.max(12, width - 260);
    const maxTop = Math.max(12, height - 170);
    return {
      left: Math.round(Math.max(12, Math.min(maxLeft, left))),
      top: Math.round(Math.max(12, Math.min(maxTop, top)))
    };
  }

  function cloneState(value) {
    if (value === undefined) return undefined;
    try { return JSON.parse(JSON.stringify(value)); }
    catch { return undefined; }
  }

  function subscribe(controlId, listener) {
    if (!isValidControlId(controlId)) throw new TypeError("Mini sync subscription needs a valid control id.");
    if (typeof listener !== "function") throw new TypeError("Mini sync listener must be a function.");
    let set = subscribers.get(controlId);
    if (!set) {
      set = new Set();
      subscribers.set(controlId, set);
    }
    set.add(listener);
    let active = true;
    return () => {
      if (!active) return;
      active = false;
      set.delete(listener);
      if (!set.size && subscribers.get(controlId) === set) subscribers.delete(controlId);
    };
  }

  function publish(controlId, peerId, source, state) {
    if (!isValidControlId(controlId)) return false;
    const set = subscribers.get(controlId);
    if (!set || !set.size) return true;
    const event = Object.freeze({
      controlId,
      peerId: peerId == null ? null : String(peerId),
      source: source === "mini" ? "mini" : "workspace",
      state: cloneState(state)
    });
    for (const listener of [...set]) {
      try { listener(event); }
      catch (error) { console.error("[Puppet Client Mini Controls] Sync listener failed:", error); }
    }
    return true;
  }

  ROOT.PuppetClientMiniShared = Object.freeze({
    SCHEMA_VERSION,
    MAX_POSITION,
    MAX_WINDOWS,
    isValidControlId,
    cleanMiniWindows,
    defaultPosition,
    subscribe,
    publish
  });
  console.info("[Puppet Client Mini Controls] Shared model ready.");
})();
