/* Puppet Client Active workspace discovery and activity model.
 * Pure functions only: no DOM, timers, observers, network or storage access.
 * Row discovery follows the authoritative Control catalogue so new catalogue
 * controls appear automatically. Activity predicates map each existing
 * control's effective state to genuinely active/inactive and fail closed for
 * malformed or unknown input.
 */
(() => {
  "use strict";

  const ROOT = typeof window !== "undefined" ? window : globalThis;
  const VERSION = 1;
  const VALID_ID = /^[a-z0-9][a-z0-9._-]*$/i;
  const SPEECH_GROUPS = Object.freeze(["shouting", "maxWords", "minWords", "maxCharsPerWord", "presets"]);
  const SPEECH_KEYS = Object.freeze(["blockedWords", "replacements", ...SPEECH_GROUPS]);
  const ORGASM_KEYS = Object.freeze(["lockEnabled", "permissionMode", "timer"]);
  const PUPPET_SIZE_KEYS = Object.freeze(["adjustmentCm", "lockEnabled"]);
  const POSITION_KEYS = Object.freeze([
    "upperPose", "lowerPose", "fullPose", "lockEnabled", "locked",
    "positionId", "armPosition", "legPosition"
  ]);
  const WATERMARK_KEYS = Object.freeze(["opacity", "angle", "text", "spacingX"]);

  function isObject(value) {
    return !!value && typeof value === "object" && !Array.isArray(value);
  }

  function hasOwn(object, key) {
    return Object.prototype.hasOwnProperty.call(object, key);
  }

  function hasAnyKey(object, keys) {
    if (!isObject(object)) return false;
    for (const key of keys) {
      if (hasOwn(object, key)) return true;
    }
    return false;
  }

  function nonEmpty(object) {
    return isObject(object) && Object.keys(object).length > 0;
  }

  // Pending requests are desired state, not confirmed runtime state; failed
  // requests never applied. Neither may replace saved/confirmed state.
  function ignoredRecord(record) {
    return !!(record && (record.status === "failed" || record.status === "pending"));
  }

  function usableRecordPayload(ctx) {
    return ctx.record && !ignoredRecord(ctx.record) && isObject(ctx.record.payload)
      ? ctx.record.payload : null;
  }

  function readCatalogue(catalogue) {
    const source = Array.isArray(catalogue)
      ? catalogue
      : (Array.isArray(ROOT.PuppetClientControlCatalogue)
        ? ROOT.PuppetClientControlCatalogue
        : null);
    if (!source) return [];
    const seen = new Map();
    for (const entry of source) {
      if (!isObject(entry)) continue;
      const id = typeof entry.id === "string" ? entry.id.trim() : "";
      const title = typeof entry.title === "string" ? entry.title.trim() : "";
      if (!id || !VALID_ID.test(id) || !title || seen.has(id)) continue;
      seen.set(id, { id, title, workspaceId: id, section: null });
    }
    // Watermark is the one independently activated Text Overlay window. It is
    // derived from the catalogue entry rather than maintained as a second list.
    if (seen.has("text-overlay") && !seen.has("text-overlay-watermark")) {
      seen.set("text-overlay-watermark", {
        id: "text-overlay-watermark",
        title: "Watermark",
        workspaceId: "text-overlay",
        section: "watermark"
      });
    }
    return [...seen.values()].sort((left, right) =>
      left.title.localeCompare(right.title) || left.id.localeCompare(right.id));
  }

  // Effective payload for simple controls: a confirmed requested record payload
  // is authoritative when present; saved state is the fallback. An explicit
  // clear record with an empty payload wins over stale local data.
  function effectivePayload(ctx) {
    const rawPayload = usableRecordPayload(ctx);
    if (rawPayload && Object.keys(rawPayload).length === 0 &&
        ctx.record && ctx.record.enabled === false) return null;
    if (nonEmpty(rawPayload)) return rawPayload;
    if (nonEmpty(ctx.state)) return ctx.state;
    return ctx.state || rawPayload || null;
  }

  // Config-style controls need the record payload when it carries any of their
  // canonical keys (including a fully disabled config), then saved state.
  // An explicit clear record suppresses stale state and metadata fallbacks.
  function pickConfig(ctx, keys) {
    const rawPayload = usableRecordPayload(ctx);
    if (rawPayload && hasAnyKey(rawPayload, keys)) {
      return { present: true, value: rawPayload };
    }
    if (rawPayload && Object.keys(rawPayload).length === 0 &&
        ctx.record && ctx.record.enabled === false) {
      return { present: true, value: null };
    }
    if (hasAnyKey(ctx.state, keys)) return { present: true, value: ctx.state };
    if (nonEmpty(ctx.state)) return { present: true, value: ctx.state };
    return { present: false, value: null };
  }

  function metadataConfig(ctx, key) {
    const metadata = ctx.peer && isObject(ctx.peer.metadata) ? ctx.peer.metadata : null;
    return metadata && isObject(metadata[key]) ? metadata[key] : null;
  }

  function speechConfigActive(config) {
    if (!isObject(config)) return false;
    if (config.enabled === false) return false;
    if (Array.isArray(config.blockedWords) &&
        config.blockedWords.some(entry => typeof entry === "string" && entry.trim().length > 0)) {
      return true;
    }
    if (Array.isArray(config.replacements) && config.replacements.some(replacement => {
      if (typeof replacement === "string") {
        const index = replacement.indexOf(":");
        return index > 0 &&
          replacement.slice(0, index).trim().length > 0 &&
          replacement.slice(index + 1).trim().length > 0;
      }
      return isObject(replacement) &&
        typeof replacement.from === "string" && replacement.from.trim().length > 0 &&
        typeof replacement.to === "string" && replacement.to.trim().length > 0;
    })) {
      return true;
    }
    for (const key of SPEECH_GROUPS) {
      const group = config[key];
      if (isObject(group) && group.enabled === true) return true;
    }
    return false;
  }

  function enabledWithLegacyRecord(ctx) {
    const payload = effectivePayload(ctx);
    if (isObject(payload) && typeof payload.enabled === "boolean") {
      return payload.enabled === true;
    }
    return !!(ctx.record && !ignoredRecord(ctx.record) && ctx.record.enabled === true);
  }

  function looksLikeOverlayState(value) {
    return isObject(value) &&
      (Array.isArray(value.overlays) || typeof value.text === "string");
  }

  function pickOverlayState(ctx) {
    const rawPayload = usableRecordPayload(ctx);
    if (looksLikeOverlayState(rawPayload)) return rawPayload;
    if (rawPayload && Object.keys(rawPayload).length === 0 &&
        ctx.record && ctx.record.enabled === false) return null;
    if (looksLikeOverlayState(ctx.state)) return ctx.state;
    if (looksLikeOverlayState(ctx.confirmedState)) return ctx.confirmedState;
    return null;
  }

  function overlayActive(value) {
    if (!isObject(value)) return false;
    if (value.enabled === true) return true;
    return Array.isArray(value.overlays) &&
      value.overlays.some(item => isObject(item) && item.enabled === true);
  }

  function looksLikeWatermark(value) {
    return isObject(value) && hasAnyKey(value, WATERMARK_KEYS);
  }

  function pickWatermarkState(ctx) {
    const rawPayload = usableRecordPayload(ctx);
    if (looksLikeWatermark(rawPayload)) return rawPayload;
    if (rawPayload && Object.keys(rawPayload).length === 0 &&
        ctx.record && ctx.record.enabled === false) return null;
    if (looksLikeWatermark(ctx.state)) return ctx.state;
    if (looksLikeWatermark(ctx.confirmedState)) return ctx.confirmedState;
    return null;
  }

  function unknownActive(ctx) {
    const record = ctx.record && !ignoredRecord(ctx.record) ? ctx.record : null;
    const payload = record && isObject(record.payload)
      ? record.payload
      : (isObject(ctx.state) ? ctx.state : null);
    if (isObject(payload) && typeof payload.enabled === "boolean") {
      return payload.enabled === true;
    }
    return record ? record.enabled === true : false;
  }

  function isActive(id, snapshot) {
    try {
      if (typeof id !== "string" || !VALID_ID.test(id)) return false;
      if (!isObject(snapshot) || !isObject(snapshot.peer)) return false;

      const ctx = {
        id,
        peer: snapshot.peer,
        record: isObject(snapshot.record) ? snapshot.record : null,
        state: isObject(snapshot.state) ? snapshot.state : null,
        confirmedState: isObject(snapshot.confirmedState) ? snapshot.confirmedState : null,
        draft: isObject(snapshot.draft) ? snapshot.draft : null
      };

      switch (id) {
        case "speech-controls": {
          const picked = pickConfig(ctx, SPEECH_KEYS);
          if (picked.present) return speechConfigActive(picked.value);
          return hasAnyKey(ctx.confirmedState, SPEECH_KEYS) && speechConfigActive(ctx.confirmedState);
        }
        case "luck": {
          const payload = effectivePayload(ctx);
          return isObject(payload) && payload.enabled === true;
        }
        case "sedate": {
          const payload = effectivePayload(ctx);
          return isObject(payload) &&
            (payload.blockSelfEscape === true ||
              payload.blockTyingOthers === true ||
              payload.blockCommunication === true);
        }
        case "blindness": {
          const payload = effectivePayload(ctx);
          return isObject(payload) &&
            (payload.blurEnabled === true || payload.blackoutEnabled === true);
        }
        case "distortion":
        case "text-pulses":
          return enabledWithLegacyRecord(ctx);
        case "tunnel-vision":
        case "input-scrambler":
        case "chat-scrambler": {
          const payload = effectivePayload(ctx);
          return isObject(payload) && payload.enabled === true;
        }
        case "type":
          return !!(ctx.record && !ignoredRecord(ctx.record) && ctx.record.enabled === true);
        case "words":
          if (ctx.record && !ignoredRecord(ctx.record)) return ctx.record.enabled === true;
          return !!(metadataConfig(ctx, "words") && metadataConfig(ctx, "words").enabled === true);
        case "text-overlay":
          return overlayActive(pickOverlayState(ctx));
        case "text-overlay-watermark": {
          const watermark = pickWatermarkState(ctx);
          return isObject(watermark) && watermark.enabled === true;
        }
        case "orgasm-controller": {
          const picked = pickConfig(ctx, ORGASM_KEYS);
          const config = picked.present ? picked.value : metadataConfig(ctx, "orgasmController");
          if (!isObject(config)) return false;
          return config.lockEnabled === true ||
            (isObject(config.timer) && config.timer.enabled === true) ||
            (typeof config.permissionMode === "string" && config.permissionMode !== "none");
        }
        case "position-controller": {
          const picked = pickConfig(ctx, POSITION_KEYS);
          const config = picked.present ? picked.value : metadataConfig(ctx, "positionController");
          if (!isObject(config)) return false;
          return config.lockEnabled === true || config.locked === true;
        }
        case "puppet-size": {
          const picked = pickConfig(ctx, PUPPET_SIZE_KEYS);
          if (picked.present) {
            return isObject(picked.value) &&
              (picked.value.lockEnabled === true || picked.value.adjustmentCm !== 0);
          }
          const meta = metadataConfig(ctx, "puppetSize");
          return isObject(meta) && (meta.lockEnabled === true || meta.adjustmentCm !== 0);
        }
        case "interface-control": {
          const payload = effectivePayload(ctx);
          return isObject(payload) &&
            (payload.blockLeaving === true ||
              payload.blockWardrobe === true ||
              payload.blockPlayerInteraction === true);
        }
        case "perception": {
          const payload = effectivePayload(ctx);
          return isObject(payload) &&
            (payload.clothing === true || payload.restraints === true);
        }
        case "tarot-cards": {
          const payload = effectivePayload(ctx);
          return isObject(payload) &&
            ["offer", "sent", "awaiting-selection", "applying", "active"].includes(payload.phase);
        }
        default:
          return unknownActive(ctx);
      }
    } catch {
      return false;
    }
  }

  ROOT.PuppetClientActiveModel = Object.freeze({
    VERSION,
    describe: readCatalogue,
    isActive
  });
  console.info("[Puppet Client Active] Feature model ready.");
})();
