/* Puppet Client Active workspace quick-toggle actions.
 * Pure planning plus adapters that send a disable through the existing control
 * response channel and commit/publish the disabled state only on confirmation.
 * No DOM, timers, polling, observers, network reads or duplicated feature
 * state. Each control disables itself with the same command and payload shape
 * its own workspace or pinned mini already uses.
 */
(() => {
  "use strict";

  const ROOT = typeof window !== "undefined" ? window : globalThis;
  const VERSION = 1;
  const VALID_ID = /^[a-z0-9][a-z0-9._-]*$/i;
  const COMMAND_PREFIXES = Object.freeze({
    "text-overlay": "textOverlay",
    "text-overlay-watermark": "textOverlay.watermark",
    "orgasm-controller": "orgasmController",
    "position-controller": "positionController",
    "puppet-size": "puppetSize"
  });
  const SPEECH_KEYS = Object.freeze(["blockedWords", "replacements", "shouting", "maxWords", "minWords", "maxCharsPerWord", "presets"]);
  const ORGASM_KEYS = Object.freeze(["lockEnabled", "permissionMode", "timer"]);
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

  function clone(value) {
    if (value === undefined) return undefined;
    try { return JSON.parse(JSON.stringify(value)); }
    catch { return undefined; }
  }

  function clampInt(value, min, max, fallback) {
    if (value === null || value === undefined || value === "") return fallback;
    const number = Number(value);
    if (!Number.isFinite(number)) return fallback;
    return Math.max(min, Math.min(max, Math.round(number)));
  }

  function clampNumber(value, min, max, fallback) {
    if (value === null || value === undefined || value === "") return fallback;
    const number = Number(value);
    if (!Number.isFinite(number)) return fallback;
    return Math.max(min, Math.min(max, number));
  }

  function collect(snapshot) {
    const source = isObject(snapshot) ? snapshot : {};
    const record = isObject(source.record) ? source.record : null;
    const ignored = !!(record && (record.status === "failed" || record.status === "pending"));
    return {
      peer: isObject(source.peer) ? source.peer : null,
      record,
      ignored,
      rawPayload: record && !ignored && isObject(record.payload) ? record.payload : null,
      state: isObject(source.state) ? source.state : null,
      confirmed: isObject(source.confirmedState) ? source.confirmedState : null,
      draft: isObject(source.draft) ? source.draft : null
    };
  }

  function clearedRecord(ctx) {
    return !!(ctx.rawPayload && Object.keys(ctx.rawPayload).length === 0 &&
      ctx.record && ctx.record.enabled === false);
  }

  // Effective payload for simple state-based controls. Puppeteer-Core merges
  // a requested record payload into the saved state; isolated callers may pass
  // only one of them. The record payload wins when it carries data.
  function effective(ctx, keys) {
    if (ctx.rawPayload && Object.keys(ctx.rawPayload).length > 0) {
      if (!keys || hasAnyKey(ctx.rawPayload, keys) || !hasAnyKey(ctx.state, keys)) return ctx.rawPayload;
    }
    if (clearedRecord(ctx)) return null;
    if (ctx.state && Object.keys(ctx.state).length > 0) {
      if (!keys || hasAnyKey(ctx.state, keys)) return ctx.state;
      return ctx.state;
    }
    if (ctx.confirmed && Object.keys(ctx.confirmed).length > 0) {
      if (!keys || hasAnyKey(ctx.confirmed, keys)) return ctx.confirmed;
    }
    return null;
  }

  function configFrom(ctx, keys, metadataKey) {
    if (ctx.rawPayload && hasAnyKey(ctx.rawPayload, keys)) return ctx.rawPayload;
    if (clearedRecord(ctx)) return null;
    if (ctx.state && hasAnyKey(ctx.state, keys)) return ctx.state;
    if (ctx.confirmed && hasAnyKey(ctx.confirmed, keys)) return ctx.confirmed;
    if (metadataKey && ctx.peer && isObject(ctx.peer.metadata) && isObject(ctx.peer.metadata[metadataKey])) {
      return ctx.peer.metadata[metadataKey];
    }
    return null;
  }

  function looksLikeOverlayState(value) {
    return isObject(value) &&
      (Array.isArray(value.overlays) || typeof value.text === "string");
  }

  function pickOverlayState(ctx) {
    if (looksLikeOverlayState(ctx.rawPayload)) return ctx.rawPayload;
    if (clearedRecord(ctx)) return null;
    if (looksLikeOverlayState(ctx.state)) return ctx.state;
    if (looksLikeOverlayState(ctx.confirmed)) return ctx.confirmed;
    return null;
  }

  function looksLikeWatermark(value) {
    return isObject(value) && hasAnyKey(value, WATERMARK_KEYS);
  }

  function pickWatermarkState(ctx) {
    if (looksLikeWatermark(ctx.rawPayload)) return ctx.rawPayload;
    if (clearedRecord(ctx)) return null;
    if (looksLikeWatermark(ctx.state)) return ctx.state;
    if (looksLikeWatermark(ctx.confirmed)) return ctx.confirmed;
    return null;
  }

  function commandFor(id, action) {
    const controls = ROOT.PuppetClientControls;
    if (controls && typeof controls.commandForControl === "function") {
      try {
        const command = controls.commandForControl(id, action);
        if (typeof command === "string" && command) return command;
      } catch {}
    }
    return (COMMAND_PREFIXES[id] || id) + "." + (action === "clear" ? "clear" : "set");
  }

  function pickDefined(source, keys) {
    const out = {};
    if (!isObject(source)) return out;
    for (const key of keys) {
      if (hasOwn(source, key)) out[key] = clone(source[key]);
    }
    return out;
  }

  function sanitiseWith(name, method, value) {
    const shared = ROOT[name];
    if (!shared || typeof shared[method] !== "function") return null;
    try {
      const result = shared[method](value);
      return isObject(result) ? result : null;
    } catch {
      return null;
    }
  }

  // Disabling preserves all user rules and limit values; only the top-level
  // activation flag changes. Group toggles remain exactly as saved.
  function speechDisabledFallback(current) {
    const source = isObject(current) ? current : {};
    const group = (key, field, min, max, fallback) => ({
      enabled: isObject(source[key]) && source[key].enabled === true,
      [field]: clampInt(isObject(source[key]) ? source[key][field] : null, min, max, fallback)
    });
    const preset = isObject(source.presets) ? source.presets : {};
    const rules = ROOT.PuppetClientSpeechRules;
    const presetAnimal = rules && typeof rules.isPresetAnimal === "function"
      ? (rules.isPresetAnimal(preset.animal) ? preset.animal : "cow")
      : (["baby", "cat", "dog", "cow", "wolf", "fox", "mouse"].includes(preset.animal)
        ? preset.animal : "cow");
    const presetIntensity = ["light", "medium", "strong", "extreme"].includes(preset.intensity)
      ? preset.intensity : "medium";
    return {
      enabled: false,
      blockedWords: Array.isArray(source.blockedWords) ? clone(source.blockedWords) : [],
      replacements: Array.isArray(source.replacements) ? clone(source.replacements) : [],
      shouting: group("shouting", "threshold", 50, 100, 60),
      maxWords: group("maxWords", "value", 0, 10000, 10),
      minWords: group("minWords", "value", 0, 10000, 1),
      maxCharsPerWord: group("maxCharsPerWord", "value", 1, 200, 12),
      presets: {
        enabled: preset.enabled === true,
        animal: presetAnimal,
        intensity: presetIntensity
      }
    };
  }

  function speechDisabledConfig(current) {
    const sanitised = sanitiseWith("PuppetClientSpeechRules", "sanitiseConfig",
      isObject(current) ? current : {});
    if (sanitised) {
      sanitised.enabled = false;
      return sanitised;
    }
    return speechDisabledFallback(current);
  }

  function watermarkDefaults(current) {
    const source = isObject(current) ? current : {};
    const weights = ["normal", "semibold", "bold"];
    const effects = ["none", "shadow", "outline"];
    return {
      enabled: false,
      text: typeof source.text === "string" ? Array.from(source.text).slice(0, 120).join("") : "",
      color: typeof source.color === "string" && /^#[0-9a-f]{6}$/i.test(source.color)
        ? source.color.toLowerCase() : "#ffffff",
      fontSize: clampNumber(source.fontSize, 1, 15, 4),
      opacity: clampInt(source.opacity, 1, 100, 12),
      angle: clampInt(source.angle, -90, 90, -30),
      spacingX: clampInt(source.spacingX, 10, 100, 35),
      spacingY: clampInt(source.spacingY, 5, 60, 18),
      weight: weights.includes(source.weight) ? source.weight : "bold",
      effect: effects.includes(source.effect) ? source.effect : "none",
      offsetX: clampInt(source.offsetX, -50, 50, 0),
      offsetY: clampInt(source.offsetY, -50, 50, 0)
    };
  }

  function buildWatermarkDisable(current) {
    const next = watermarkDefaults(current);
    const shared = sanitiseWith("PuppetClientTextOverlayShared", "sanitiseWatermark", next);
    if (shared) {
      shared.enabled = false;
      return shared;
    }
    return next;
  }

  function planDisable(id, snapshot) {
    if (typeof id !== "string" || !VALID_ID.test(id)) return null;
    if (!isObject(snapshot)) return null;
    const ctx = collect(snapshot);

    try {
      switch (id) {
        case "speech-controls": {
          const current = configFrom(ctx, SPEECH_KEYS, null);
          const disabled = speechDisabledConfig(current);
          return {
            command: "speech-controls.set",
            payload: clone(disabled),
            settingKey: "state",
            settingValue: clone(disabled),
            publishState: clone(disabled)
          };
        }

        case "luck": {
          const current = isObject(effective(ctx)) ? effective(ctx) : {};
          const next = {
            enabled: false,
            luck: clampInt(current.luck, -99, 10000, 0)
          };
          return { command: "luck.set", payload: next, settingKey: "state", settingValue: clone(next), publishState: clone(next) };
        }

        case "sedate": {
          const next = { blockSelfEscape: false, blockTyingOthers: false, blockCommunication: false };
          return { command: "sedate.set", payload: clone(next), settingKey: "state", settingValue: clone(next), publishState: clone(next) };
        }

        case "blindness": {
          const current = isObject(effective(ctx)) ? effective(ctx) : {};
          const coverage = value => (["room", "chat", "both"].includes(value) ? value : "room");
          const visual = {
            blurEnabled: false,
            blackoutEnabled: false,
            blurCoverage: coverage(current.blurCoverage),
            blackoutCoverage: coverage(current.blackoutCoverage),
            blurStrength: clampInt(current.blurStrength, 0, 100, 50),
            blackoutOpacity: clampInt(current.blackoutOpacity, 0, 100, 100)
          };
          return {
            command: "blindness.set",
            payload: { ...clone(visual), timer: null },
            settingKey: "state",
            settingValue: clone(visual),
            publishState: clone(visual)
          };
        }

        case "distortion":
        case "tunnel-vision":
        case "input-scrambler":
        case "chat-scrambler":
        case "text-pulses": {
          const current = isObject(effective(ctx)) ? effective(ctx) : {};
          let fallback;
          if (id === "input-scrambler") {
            fallback = { enabled: false, chance: clampInt(current.chance, 0, 100, 10) };
          } else if (id === "chat-scrambler") {
            fallback = {
              enabled: false,
              ...pickDefined(current, ["style", "intensity", "preset", "customSymbols"])
            };
          } else if (id === "text-pulses") {
            fallback = {
              ...pickDefined(current, ["pool", "allowRepeats", "mode", "interval", "burst",
                "position", "appearance", "pulse"]),
              enabled: false
            };
          } else if (id === "distortion") {
            fallback = {
              ...pickDefined(current, ["preset", "intensity", "speed", "effects"]),
              enabled: false
            };
          } else {
            fallback = {
              ...pickDefined(current, ["mode", "shape", "radius", "darkness", "softness",
                "offsetX", "offsetY", "sensitivity", "smoothing", "lag", "minRadius",
                "maxRadius", "changeSpeed", "randomness", "breathing", "breathingDepth",
                "transitionMs", "viewMode", "focusBlur"]),
              enabled: false
            };
          }
          let next = fallback;
          if (id === "distortion") {
            next = sanitiseWith("PuppetClientVisualEffectsShared", "sanitiseDistortion", fallback) || fallback;
          } else if (id === "tunnel-vision") {
            next = sanitiseWith("PuppetClientVisualEffectsShared", "sanitiseTunnelVision", fallback) || fallback;
          } else if (id === "input-scrambler") {
            next = sanitiseWith("PuppetClientInputScramblerShared", "sanitiseInputScrambler", fallback) || fallback;
          } else if (id === "chat-scrambler") {
            next = sanitiseWith("PuppetClientChatScramblerShared", "sanitiseChatScrambler", fallback) || fallback;
          } else {
            next = sanitiseWith("PuppetClientTextPulsesShared", "sanitiseTextPulses", fallback) || fallback;
          }
          next.enabled = false;
          return {
            command: id + ".set",
            payload: clone(next),
            settingKey: "state",
            settingValue: clone(next),
            publishState: clone(next)
          };
        }

        case "type":
          return { command: "type.clear", payload: {}, settingKey: null, settingValue: null, publishState: undefined };

        case "words":
          return { command: "words.clear", payload: {}, settingKey: null, settingValue: null, publishState: undefined };

        case "text-overlay": {
          const current = pickOverlayState(ctx);
          if (!current) return null;
          let next = null;
          if (Array.isArray(current.overlays)) {
            const list = current.overlays.map(item => (isObject(item) ? { ...clone(item), enabled: false } : item));
            const shared = ROOT.PuppetClientTextOverlayShared;
            if (shared && typeof shared.buildOverlayState === "function" &&
                typeof shared.normaliseOverlayPayload === "function") {
              try {
                const built = shared.normaliseOverlayPayload(shared.buildOverlayState(list));
                if (isObject(built)) next = built;
              } catch {}
            }
            if (!next) {
              next = { ...clone(current), enabled: false, overlays: list };
            }
          } else {
            next = { ...clone(current), enabled: false };
            const shared = ROOT.PuppetClientTextOverlayShared;
            if (shared && typeof shared.sanitiseOverlayState === "function") {
              try {
                const built = shared.sanitiseOverlayState({ ...next, enabled: false });
                if (isObject(built)) next = built;
              } catch {}
            }
          }
          next.enabled = false;
          if (Array.isArray(next.overlays)) {
            next.overlays = next.overlays.map(item => (isObject(item) ? { ...item, enabled: false } : item));
          }
          return {
            command: commandFor("text-overlay", "set"),
            payload: clone(next),
            settingKey: "confirmedState",
            settingValue: clone(next),
            publishState: clone(next)
          };
        }

        case "text-overlay-watermark": {
          const current = pickWatermarkState(ctx);
          if (!current) return null;
          const next = buildWatermarkDisable(current);
          return {
            command: commandFor("text-overlay-watermark", "set"),
            payload: clone(next),
            settingKey: "state",
            settingValue: clone(next),
            publishState: clone(next)
          };
        }

        case "orgasm-controller": {
          const current = configFrom(ctx, ORGASM_KEYS, "orgasmController");
          const timer = isObject(current) && isObject(current.timer) ? current.timer : {};
          const next = {
            lockEnabled: false,
            permissionMode: "none",
            timer: {
              enabled: false,
              intervalMs: clampInt(timer.intervalMs, 1000, 86400000, 300000),
              status: "stopped"
            }
          };
          return {
            command: commandFor("orgasm-controller", "set"),
            payload: clone(next),
            settingKey: "state",
            settingValue: clone(next),
            publishState: clone(next)
          };
        }

        case "position-controller": {
          const meta = ctx.peer && isObject(ctx.peer.metadata) &&
            isObject(ctx.peer.metadata.positionController) ? ctx.peer.metadata.positionController : null;
          const base = {
            ...(isObject(meta) ? clone(meta) : {}),
            ...(isObject(ctx.state) ? clone(ctx.state) : {}),
            ...(isObject(ctx.rawPayload) && !clearedRecord(ctx) ? clone(ctx.rawPayload) : {})
          };
          const publishState = {
            ...base,
            controlId: "position-controller",
            lockEnabled: false,
            locked: false,
            lockState: "disabled"
          };
          return {
            command: commandFor("position-controller", "set"),
            payload: { lockEnabled: false },
            settingKey: "state",
            settingValue: clone(publishState),
            publishState: clone(publishState)
          };
        }

        case "puppet-size": {
          const next = { adjustmentCm: 0, lockEnabled: false };
          return {
            command: commandFor("puppet-size", "clear"),
            payload: {},
            settingKey: "state",
            settingValue: clone(next),
            publishState: clone(next)
          };
        }

        case "interface-control": {
          const next = {
            blockLeaving: false,
            blockWardrobe: false,
            blockPlayerInteraction: false,
            blockSelf: false
          };
          return {
            command: "interface-control.set",
            payload: clone(next),
            settingKey: "state",
            settingValue: clone(next),
            publishState: clone(next)
          };
        }

        case "perception": {
          const next = { clothing: false, restraints: false };
          return {
            command: "perception.set",
            payload: clone(next),
            settingKey: "state",
            settingValue: clone(next),
            publishState: clone(next)
          };
        }

        case "tarot-cards": {
          const current = effective(ctx);
          const sessionId = isObject(current) && typeof current.sessionId === "string"
            ? current.sessionId : "";
          if (sessionId && /^[A-Za-z0-9][A-Za-z0-9._:-]{7,79}$/.test(sessionId)) {
            return {
              command: "tarot-cards.set",
              payload: { phase: "end", sessionId },
              settingKey: null,
              settingValue: null,
              publishState: undefined
            };
          }
          return {
            command: "tarot-cards.clear",
            payload: {},
            settingKey: null,
            settingValue: null,
            publishState: undefined
          };
        }

        default: {
          const current = effective(ctx);
          if (isObject(current) && typeof current.enabled === "boolean") {
            const next = { ...clone(current), enabled: false };
            return {
              command: commandFor(id, "set"),
              payload: clone(next),
              settingKey: "state",
              settingValue: clone(next),
              publishState: clone(next)
            };
          }
          return {
            command: commandFor(id, "clear"),
            payload: {},
            settingKey: null,
            settingValue: null,
            publishState: undefined
          };
        }
      }
    } catch {
      return null;
    }
  }

  function publishState(id, peerId, state) {
    if (state === undefined) return;
    const bus = ROOT.PuppetClientMiniShared;
    if (!bus || typeof bus.publish !== "function") return;
    const peer = String(peerId);
    const payload = clone(state);
    // Pinned minis accept non-mini sources; already-open Control workspaces
    // accept "mini" events (the same bridge pinned minis use). Both are local
    // synchronous events so every surface reflects the same disabled state.
    for (const source of ["workspace", "mini"]) {
      try {
        bus.publish(id, peer, source, source === "workspace" ? payload : clone(payload));
      } catch (error) {
        if (source === "workspace") {
          console.warn("[Puppet Client Active] Could not publish the disabled feature state:", error);
        }
      }
    }
  }

  // Persists and publishes the disabled state only after the Puppet confirmed
  // the command (or for the rare synchronous confirmed transport record).
  function commitDisable(id, options) {
    if (typeof id !== "string" || !VALID_ID.test(id)) {
      return { ok: false, committed: false, error: "Unknown feature." };
    }
    if (!isObject(options)) {
      return { ok: false, committed: false, error: "Quick controls are unavailable." };
    }
    const puppeteer = options.puppeteer;
    const plan = isObject(options.plan) ? options.plan : null;
    if (!plan) {
      return { ok: false, committed: false, error: "Nothing to commit." };
    }
    const peerId = options.peerId != null ? String(options.peerId) : "";
    if (!peerId || peerId === "undefined" || peerId === "null") {
      return { ok: false, committed: false, error: "Select a verified Puppet tether first." };
    }
    const hasSetting = typeof plan.settingKey === "string" && plan.settingKey.length > 0;
    if (hasSetting) {
      if (!puppeteer || typeof puppeteer.setControlSetting !== "function") {
        return { ok: false, committed: false, error: "Control settings are unavailable; the disabled settings were not saved." };
      }
      try {
        puppeteer.setControlSetting(id, plan.settingKey, clone(plan.settingValue), peerId);
      } catch (error) {
        return {
          ok: false,
          committed: false,
          error: "Could not save the disabled settings: " +
            (error && error.message ? error.message : String(error))
        };
      }
    }
    if (plan.publishState !== undefined) publishState(id, peerId, plan.publishState);
    return { ok: true, committed: true };
  }

  function applyDisable(id, options) {
    if (typeof id !== "string" || !VALID_ID.test(id)) {
      return { ok: false, error: "Unknown feature." };
    }
    if (!isObject(options)) {
      return { ok: false, error: "Quick controls are unavailable." };
    }
    const puppeteer = options.puppeteer;
    const snapshot = isObject(options.snapshot) ? options.snapshot : null;
    if (!puppeteer || typeof puppeteer.sendCommand !== "function") {
      return { ok: false, error: "The Puppet control transport is unavailable." };
    }
    if (!snapshot || !isObject(snapshot.peer) || snapshot.peer.bonded !== true) {
      return { ok: false, error: "Select a verified Puppet tether first." };
    }
    const peerId = options.peerId != null
      ? String(options.peerId)
      : (snapshot.peer.id != null ? String(snapshot.peer.id) : "");
    if (!peerId || peerId === "undefined" || peerId === "null") {
      return { ok: false, error: "Select a verified Puppet tether first." };
    }
    if (snapshot.peer.id != null && String(snapshot.peer.id) !== peerId) {
      return { ok: false, error: "The selected Puppet changed. Try again." };
    }

    const plan = planDisable(id, snapshot);
    if (!plan) {
      return { ok: false, error: "This feature cannot be turned off from Active." };
    }

    const hasSetting = typeof plan.settingKey === "string" && plan.settingKey.length > 0;
    if (hasSetting && typeof puppeteer.setControlSetting !== "function") {
      return { ok: false, error: "Control settings are unavailable; the feature was not changed." };
    }

    let sent;
    try {
      // Send through the Control workspace's feature channel so every open
      // feature workspace receives the response through its existing
      // context.onResponse listener (featureApi("control") filter). Saved state
      // and local surfaces are updated only after confirmation.
      sent = puppeteer.sendCommand(plan.command, clone(plan.payload), peerId, "control");
    } catch (error) {
      return {
        ok: false,
        error: "Could not turn off this feature: " +
          (error && error.message ? error.message : String(error))
      };
    }

    let requestId = typeof sent === "string" && sent ? sent : null;
    if (isObject(sent)) {
      if (typeof sent.requestId === "string" && sent.requestId) requestId = sent.requestId;
      else if (typeof sent.id === "string" && sent.id) requestId = sent.id;
      if (sent.status === "confirmed") {
        const commit = commitDisable(id, { puppeteer, peerId, plan });
        if (!commit.ok) {
          return { ok: false, committed: false, requestId, error: commit.error };
        }
        return { ok: true, committed: true, requestId, plan };
      }
    }

    return { ok: true, committed: false, requestId, plan };
  }

  ROOT.PuppetClientActiveActions = Object.freeze({
    VERSION,
    planDisable,
    applyDisable,
    commitDisable
  });
  console.info("[Puppet Client Active] Quick-toggle actions ready.");
})();
