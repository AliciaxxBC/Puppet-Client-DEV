/* Puppet Client Tarot Cards control workspace.
 * Puppeteer-side configuration, SEND TAROT CARDS, selection monitoring,
 * active-card countdown, live adjustment awareness and END TAROT CARD.
 * The Puppet-side card overlay lives in the Tarot executor/overlay modules.
 */
(() => {
  "use strict";

  const ROOT = window;
  if (!ROOT.PuppetClientControlPanel) {
    console.error("[Puppet Client Tarot Cards] Control panel is not loaded.");
    return;
  }

  const CONTROL_ID = "tarot-cards";
  const DEFAULTS = Object.freeze({
    cardCount: 3, difficulty: "medium", minMinutes: 5, maxMinutes: 120
  });
  const OFFER_PHASES = Object.freeze(["offer", "sent", "awaiting-selection"]);
  const TERMINAL_PHASES = Object.freeze(["ended", "expired", "cancelled", "failed"]);
  const CONTROL_LABELS = Object.freeze({
    "sedate": "Sedate",
    "speech-controls": "Speech Controls",
    "words": "Words",
    "interface-control": "Interface Control",
    "blindness": "Blindness",
    "distortion": "Distortion",
    "tunnel-vision": "Tunnel Vision",
    "input-scrambler": "Input Scrambler",
    "chat-scrambler": "Chat Scrambler"
  });
  const DIFFICULTY_INFO = Object.freeze([
    { id: "easy", label: "Easy", hint: "Lighter settings · 1–2 controls" },
    { id: "medium", label: "Medium", hint: "Balanced risk · 1–3 controls" },
    { id: "hard", label: "Hard", hint: "Heavier mixes · 2–4 controls" },
    { id: "extreme", label: "Extreme", hint: "Severe fates · 3–5 controls" }
  ]);

  function getShared() {
    return ROOT.PuppetClientTarotCardsShared || null;
  }

  function getMiniShared() {
    return ROOT.PuppetClientMiniShared || null;
  }

  function isObject(value) {
    return !!value && typeof value === "object" && !Array.isArray(value);
  }

  function clone(value) {
    if (value === undefined) return undefined;
    try { return JSON.parse(JSON.stringify(value)); } catch { return undefined; }
  }

  function defaultConfig() {
    const shared = getShared();
    const duration = shared && shared.DURATION ? shared.DURATION : null;
    return {
      cardCount: DEFAULTS.cardCount,
      difficulty: DEFAULTS.difficulty,
      minMinutes: duration && Number.isInteger(duration.DEFAULT_MIN_MINUTES) ? duration.DEFAULT_MIN_MINUTES : DEFAULTS.minMinutes,
      maxMinutes: duration && Number.isInteger(duration.DEFAULT_MAX_MINUTES) ? duration.DEFAULT_MAX_MINUTES : DEFAULTS.maxMinutes
    };
  }

  function validateConfig(input) {
    const shared = getShared();
    if (shared && typeof shared.validateOfferInput === "function") {
      return shared.validateOfferInput(input);
    }
    const cfg = isObject(input) ? input : {};
    const errors = [];
    const counts = [2, 3];
    const difficulties = ["easy", "medium", "hard", "extreme"];
    if (!counts.includes(cfg.cardCount)) errors.push("Card count must be 2 or 3.");
    if (!difficulties.includes(cfg.difficulty)) errors.push("Difficulty must be Easy, Medium, Hard or Extreme.");
    const min = cfg.minMinutes;
    const max = cfg.maxMinutes;
    if (!Number.isInteger(min) || min < 1 || min > 720) errors.push("Minimum duration must be a whole number from 1 to 720 minutes.");
    if (!Number.isInteger(max) || max < 1 || max > 720) errors.push("Maximum duration must be a whole number from 1 to 720 minutes.");
    if (Number.isInteger(min) && Number.isInteger(max) && min > max) errors.push("Minimum duration cannot be longer than maximum duration.");
    if (errors.length) return { ok: false, errors, config: null };
    return {
      ok: true,
      errors: [],
      config: { cardCount: cfg.cardCount, difficulty: cfg.difficulty, minMinutes: min, maxMinutes: max }
    };
  }

  function parseSavedConfig(saved) {
    if (!isObject(saved)) return defaultConfig();
    const result = validateConfig({
      cardCount: Number(saved.cardCount),
      difficulty: saved.difficulty,
      minMinutes: Number(saved.minMinutes),
      maxMinutes: Number(saved.maxMinutes)
    });
    return result.ok ? result.config : defaultConfig();
  }

  function labelFor(controlId) {
    const shared = getShared();
    if (shared && shared.CONTROL_LABELS && typeof shared.CONTROL_LABELS[controlId] === "string") {
      return shared.CONTROL_LABELS[controlId];
    }
    return CONTROL_LABELS[controlId] || String(controlId || "Control");
  }

  function formatDurationSafe(ms) {
    const shared = getShared();
    if (shared && typeof shared.formatDuration === "function") {
      try { return shared.formatDuration(ms); } catch {}
    }
    const totalSeconds = Math.max(0, Math.round((Number(ms) || 0) / 1000));
    const minutes = Math.floor(totalSeconds / 60);
    if (totalSeconds > 0 && minutes === 0) return totalSeconds + " second" + (totalSeconds === 1 ? "" : "s");
    const hours = Math.floor(minutes / 60);
    const rest = minutes % 60;
    if (hours > 0) return hours + " hour" + (hours === 1 ? "" : "s") + (rest > 0 ? " " + rest + " minute" + (rest === 1 ? "" : "s") : "");
    return minutes + " minute" + (minutes === 1 ? "" : "s");
  }

  function formatRangeSafe(minMinutes, maxMinutes) {
    const shared = getShared();
    if (shared && typeof shared.formatRange === "function") {
      try { return shared.formatRange(minMinutes, maxMinutes); } catch {}
    }
    return formatDurationSafe(minMinutes * 60000) + " to " + formatDurationSafe(maxMinutes * 60000);
  }

  function formatCountdownSafe(ms) {
    const shared = getShared();
    if (shared && typeof shared.formatCountdown === "function") {
      try { return shared.formatCountdown(ms); } catch {}
    }
    const total = Math.max(0, Math.ceil((Number(ms) || 0) / 1000));
    const hours = Math.floor(total / 3600);
    const minutes = Math.floor((total % 3600) / 60);
    const seconds = total % 60;
    const pad = value => String(value).padStart(2, "0");
    return hours > 0 ? hours + ":" + pad(minutes) + ":" + pad(seconds) : pad(minutes) + ":" + pad(seconds);
  }

  function describeControlSafe(controlId, payload) {
    const title = labelFor(controlId);
    if (!isObject(payload)) return { title, lines: [] };
    const shared = getShared();
    if (shared && typeof shared.describeControl === "function") {
      try {
        const described = shared.describeControl(controlId, payload);
        if (isObject(described)) {
          return {
            title: typeof described.title === "string" && described.title ? described.title : title,
            lines: Array.isArray(described.lines)
              ? described.lines.filter(line => typeof line === "string" && line) : []
          };
        }
      } catch {}
    }
    return { title, lines: [] };
  }

  function isEntryAdjusted(entry, live) {
    const shared = getShared();
    if (shared && typeof shared.isAppliedControlAdjusted === "function") {
      try { return shared.isAppliedControlAdjusted(entry, live) === true; } catch {}
    }
    if (!isObject(entry) || !isObject(live)) return true;
    if (live.enabled !== true) return true;
    if (Number(live.revision) !== Number(entry.revision)) return true;
    if (String(live.operationId || "") !== String(entry.operationId || "")) return true;
    return JSON.stringify(live.payload) !== JSON.stringify(entry.payload);
  }

  function presenceKey(meta) {
    return [
      meta && meta.sessionId != null ? String(meta.sessionId) : "",
      meta && meta.phase != null ? String(meta.phase) : "",
      meta && meta.revision != null ? String(meta.revision) : "",
      meta && meta.selectedCardId != null ? String(meta.selectedCardId) : "",
      meta && meta.deadlineAt != null ? String(meta.deadlineAt) : ""
    ].join("|");
  }

  function outcomeKey(summary) {
    const raw = isObject(summary) ? String(summary.outcome || summary.phase || "ended") : "ended";
    if (TERMINAL_PHASES.includes(raw)) return raw;
    if (raw === "complete" || raw === "completed") return "ended";
    return "ended";
  }

  function outcomeTitle(summary) {
    const key = outcomeKey(summary);
    if (key === "expired") return "Tarot Card Expired";
    if (key === "cancelled") {
      return isObject(summary) && (summary.selectedCardId || summary.selectedTitle)
        ? "Tarot Card Cancelled" : "Offer Cancelled";
    }
    if (key === "failed") return "Tarot Card Failed";
    return "Tarot Card Ended";
  }

  function outcomeStatusText(summary) {
    const key = outcomeKey(summary);
    if (key === "expired") return "Tarot Card expired. Owned settings were restored.";
    if (key === "cancelled") return "Tarot Card cancelled.";
    if (key === "failed") return "Tarot Card failed.";
    return "Tarot Card ended.";
  }

  function entryLabel(entry) {
    if (typeof entry === "string") {
      return CONTROL_LABELS[entry] || entry;
    }
    if (isObject(entry)) {
      return labelFor(entry.controlId || entry.control || entry.id || "");
    }
    return "";
  }

  ROOT.PuppetClientControlPanel.registerControl({
    id: "tarot-cards",
    title: "Tarot Cards",
    description: "Send randomized Tarot Cards for the Puppet to choose from.",
    keywords: ["tarot", "cards", "tarot cards", "draw", "choice", "random", "difficulty", "challenge", "duration"],

    mini: {
      title: "Tarot Cards",
      width: 246,
      custom(api, body) {
        const doc = (body && body.ownerDocument) || ROOT.document || null;
        if (!doc || !body) return undefined;
        const wrap = doc.createElement("div");
        wrap.className = "pc-tarot-mini";
        wrap.style.display = "grid";
        wrap.style.gap = "8px";
        const line = doc.createElement("p");
        line.className = "pc-tarot-mini-status";
        line.style.margin = "0";
        line.style.fontSize = "11.5px";
        line.style.lineHeight = "1.45";
        line.style.color = "var(--pc-text-2, #cdbfdc)";
        const button = doc.createElement("button");
        button.type = "button";
        button.className = "pc-button pc-button--primary pc-button--compact";
        button.textContent = "SEND TAROT CARDS";
        const shared = getShared();
        let savedConfig = defaultConfig();
        try { savedConfig = parseSavedConfig(api.get("config", null)); } catch {}
        let currentRecord = null;
        try { currentRecord = api.getControlState ? api.getControlState() : null; } catch {}
        const payload = currentRecord && isObject(currentRecord.payload) ? currentRecord.payload : null;
        const phase = payload && typeof payload.phase === "string" ? payload.phase : "";
        if (phase === "active") line.textContent = "Tarot Card active on the Puppet.";
        else if (OFFER_PHASES.includes(phase)) line.textContent = "Tarot Cards sent — waiting for the Puppet to choose.";
        else if (TERMINAL_PHASES.includes(phase)) line.textContent = "Last session: " + phase + ".";
        else if (!api.bonded) line.textContent = "Select a verified Puppet tether first.";
        else line.textContent = "Ready to send " + savedConfig.cardCount + " cards.";
        button.disabled = !api.bonded || !shared || typeof shared.generateOffer !== "function";
        const offResponse = typeof api.onResponse === "function" ? api.onResponse(message => {
          if (!message || String(message.from) !== String(api.peerId)) return;
          if (message.command !== "tarot-cards.set" && message.command !== "tarot-cards.clear") return;
          const result = isObject(message.result) ? message.result : null;
          const phase = result && typeof result.phase === "string" ? result.phase : "";
          if (message.status === "ok") {
            if (phase === "awaiting-selection") line.textContent = "Tarot Cards sent — waiting for the Puppet to choose.";
            else if (phase === "selecting" || phase === "applying") line.textContent = "Card selected — applying it on the Puppet.";
            else if (phase === "active") line.textContent = "Tarot Card active on the Puppet.";
            else if (TERMINAL_PHASES.includes(phase)) line.textContent = "Last session: " + phase + ".";
            else if (message.command === "tarot-cards.clear") line.textContent = "Tarot Card state cleared.";
            else line.textContent = "Tarot Card updated.";
          } else if (["queued", "pending", "timeout"].includes(message.status)) {
            line.textContent = "Queued — waiting for the Puppet to confirm.";
          } else {
            line.textContent = "Could not update Tarot Cards: " + (message.error && message.error.message ? message.error.message : (message.status || "error"));
          }
        }) : null;
        button.addEventListener("click", () => {
          if (!api.bonded) { line.textContent = "Select a verified Puppet tether first."; return; }
          const engine = getShared();
          if (!engine || typeof engine.generateOffer !== "function") { line.textContent = "The Tarot Cards generator is unavailable."; return; }
          let cfg = defaultConfig();
          try { cfg = parseSavedConfig(api.get("config", null)); } catch {}
          const generated = engine.generateOffer({
            cardCount: cfg.cardCount, difficulty: cfg.difficulty,
            minMinutes: cfg.minMinutes, maxMinutes: cfg.maxMinutes
          });
          if (!generated.ok) {
            line.textContent = "Could not generate cards: " + ((generated.errors || []).join(" ") || "invalid settings");
            return;
          }
          const sessionId = typeof engine.createSessionId === "function"
            ? engine.createSessionId()
            : "tc-" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 10);
          const offer = { phase: "offer", sessionId, ...generated.offer };
          line.textContent = "Sending Tarot Cards…";
          try { api.send("tarot-cards.set", offer); }
          catch (error) { line.textContent = "Could not send Tarot Cards: " + (error && error.message ? error.message : String(error)); }
        });
        wrap.appendChild(line);
        wrap.appendChild(button);
        body.textContent = "";
        body.appendChild(wrap);
        return () => {
          try { if (typeof offResponse === "function") offResponse(); } catch {}
        };
      }
    },

    mount(context, workspace) {
      const doc = ROOT.document || (typeof document !== "undefined" ? document : null);
      if (!doc) return () => {};
      const setIntervalFn = typeof ROOT.setInterval === "function"
        ? ROOT.setInterval.bind(ROOT)
        : (typeof setInterval === "function" ? setInterval : null);
      const clearIntervalFn = typeof ROOT.clearInterval === "function"
        ? ROOT.clearInterval.bind(ROOT)
        : (typeof clearInterval === "function" ? clearInterval : null);

      let disposed = false;
      let selectedId = null;
      let selectedBonded = false;
      let selectedParticipant = null;
      let config = defaultConfig();
      let configValid = true;
      let pendingOffer = null;
      let pendingEnd = null;
      let lastSentOffer = null;
      let lastEndResult = null;
      let lastMetaKey = "";
      let lastSyncedKey = "";
      let syncPending = false;
      let statusText = null;
      let currentView = null;
      let countdownTimer = null;
      let countdownDeadline = null;
      let countdownNode = null;
      let expiryRequestedKey = "";
      let configOpen = true;
      let layoutBucket = null;
      let configOrder = null;

      const make = (tag, className, value) => {
        const node = doc.createElement(tag);
        if (className) node.className = className;
        if (value !== undefined) node.textContent = String(value);
        return node;
      };

      const resetNode = node => {
        if (!node) return;
        if (typeof node.replaceChildren === "function") {
          node.replaceChildren();
          return;
        }
        if (Array.isArray(node.children)) node.children.length = 0;
        if (Array.isArray(node.childNodes)) node.childNodes.length = 0;
        node.textContent = "";
      };

      const style = make("style");
      style.textContent = `
        .pc-tarot{display:grid;gap:12px;min-width:0}
        .pc-tarot .pc-feature-head{padding-bottom:10px;border-bottom:1px solid var(--pc-border-soft)}
        .tarot-card{gap:12px;min-width:0;align-content:start}
        .tarot-config-bar{display:flex;align-items:center;justify-content:space-between;gap:8px 10px;flex-wrap:wrap;min-width:0;padding:8px 10px;border:1px solid var(--pc-border-soft);border-radius:var(--pc-radius-sm);background:var(--pc-well-bg);box-shadow:var(--pc-shadow-inset)}
        .tarot-config-summary{flex:1 1 170px;min-width:0;font-size:11.5px;font-weight:700;line-height:1.45;color:var(--pc-text-2);overflow-wrap:anywhere}
        .tarot-config-toggle{flex:0 0 auto;white-space:normal}
        .tarot-config-details{display:grid;gap:12px;min-width:0}
        .tarot-config-details[hidden]{display:none}
        .tarot-field{display:grid;gap:7px;min-width:0}
        .tarot-label{font-size:11px;font-weight:700;letter-spacing:.08em;text-transform:uppercase;color:var(--pc-text-3)}
        .tarot-hint{font-size:11.5px;line-height:1.48;color:var(--pc-text-3);margin:0}
        .tarot-seg{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:5px;padding:4px;background:var(--pc-well-bg);border:1px solid var(--pc-border);border-radius:var(--pc-radius-sm);box-shadow:var(--pc-shadow-inset)}
        #pc-puppeteer .tarot-seg .pc-button{width:100%;min-height:32px;padding:0 8px;border-color:transparent;background:transparent;color:var(--pc-text-2);font-size:12px;font-weight:600;border-radius:6px;box-shadow:none}
        #pc-puppeteer .tarot-seg .pc-button:hover:not(:disabled){background:var(--pc-surface-2);border-color:transparent;color:var(--pc-text)}
        #pc-puppeteer .tarot-seg .pc-button[aria-pressed="true"]{background:var(--pc-selected-bg);border-color:var(--pc-border-accent);color:var(--pc-accent-soft);font-weight:700;box-shadow:inset 0 1px 0 var(--pc-highlight-strong),0 3px 9px -3px rgba(var(--pc-accent-rgb),.42)}
        .tarot-difficulty-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:6px}
        #pc-puppeteer .tarot-diff{display:grid;gap:2px;align-content:start;text-align:left;width:100%;min-height:0;padding:9px 10px;border:1px solid var(--pc-border);border-radius:var(--pc-radius-sm);background:linear-gradient(180deg,var(--pc-surface-2),var(--pc-surface-1));color:var(--pc-text);box-shadow:inset 0 1px 0 var(--pc-highlight)}
        #pc-puppeteer .tarot-diff:hover:not(:disabled){border-color:var(--pc-border-accent);background:linear-gradient(180deg,var(--pc-surface-3),var(--pc-surface-2))}
        #pc-puppeteer .tarot-diff[aria-pressed="true"]{border-color:var(--pc-border-accent);background:radial-gradient(120% 160% at 0% 0%,rgba(var(--pc-accent-rgb),.20),transparent 62%),linear-gradient(180deg,rgba(var(--pc-accent-rgb),.24),var(--pc-selected-to,var(--pc-surface-1)));box-shadow:inset 2px 0 0 var(--pc-accent),inset 0 1px 0 var(--pc-highlight-strong)}
        .tarot-diff-name{font-size:12.5px;font-weight:700;line-height:1.3;color:var(--pc-text)}
        .tarot-diff[aria-pressed="true"] .tarot-diff-name{color:var(--pc-accent-soft)}
        .tarot-diff-hint{font-size:10.5px;line-height:1.4;color:var(--pc-text-3)}
        .tarot-duration-row{display:grid;grid-template-columns:minmax(0,1fr) auto minmax(0,1fr);gap:8px;align-items:end}
        .tarot-duration-cell{display:grid;gap:5px;min-width:0}
        .tarot-duration-cell label{font-size:11px;font-weight:600;color:var(--pc-text-2)}
        .tarot-duration-cell .pc-input{width:100%;min-width:0;font-variant-numeric:tabular-nums;font-weight:600}
        .tarot-duration-sep{padding-bottom:8px;font-size:11px;color:var(--pc-text-3)}
        .tarot-range-line{display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap}
        .tarot-range-preview{font-size:12px;font-weight:600;color:var(--pc-accent-soft)}
        .tarot-error{margin:0;font-size:11.5px;line-height:1.45;color:var(--pc-danger);min-height:0}
        .tarot-preview{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px}
        .tarot-preview-cell{position:relative;overflow:hidden;padding:10px 11px;border:1px solid var(--pc-border);border-left:3px solid var(--pc-border-strong);border-radius:var(--pc-radius-sm);background:linear-gradient(180deg,var(--pc-surface-2),var(--pc-surface-1));box-shadow:inset 0 1px 0 var(--pc-highlight),var(--pc-shadow-card);min-width:0}
        .tarot-preview-cell:first-child{border-left-color:var(--pc-accent);background:radial-gradient(120% 160% at 0% 0%,rgba(var(--pc-accent-rgb),.18),transparent 62%),linear-gradient(180deg,var(--pc-surface-2),var(--pc-surface-1))}
        .tarot-preview-label{display:block;margin-bottom:3px;font-size:10px;font-weight:700;letter-spacing:.09em;text-transform:uppercase;color:var(--pc-text-3)}
        .tarot-preview-value{display:block;font-size:12.5px;font-weight:700;line-height:1.35;color:var(--pc-text);overflow-wrap:anywhere}
        .tarot-actions{display:flex;gap:8px;flex-wrap:wrap;align-items:center}
        .tarot-actions .pc-button{flex:1 1 150px;min-height:36px}
        #pc-puppeteer .pc-tarot-send{flex:2 1 220px;font-weight:800;letter-spacing:.045em;text-transform:uppercase}
        .tarot-status{margin:0;min-height:34px;display:flex;align-items:center;padding:7px 10px;border:1px solid var(--pc-border-soft);border-radius:var(--pc-radius-sm);background:var(--pc-well-bg);box-shadow:var(--pc-shadow-inset);font-size:12px;line-height:1.5;color:var(--pc-text-2)}
        .pc-tarot-session{background:radial-gradient(120% 150% at 0% 0%,rgba(var(--pc-accent-rgb),.11),transparent 58%),var(--pc-card-bg,var(--pc-sheen))}
        .tarot-session-head{display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;padding-bottom:10px;border-bottom:1px solid var(--pc-border-soft)}
        .tarot-session-head .pc-feature-title{margin:0}
        .tarot-session-head .pc-feature-title:focus{outline:2px solid var(--pc-accent);outline-offset:3px;border-radius:4px}
        .tarot-body{display:grid;gap:10px;min-width:0}
        .tarot-active-top{display:grid;gap:3px;min-width:0}
        .tarot-card-title{font-size:17px;font-weight:800;line-height:1.25;letter-spacing:-.01em;color:var(--pc-text);overflow-wrap:anywhere}
        .tarot-card-meta{font-size:11.5px;line-height:1.45;color:var(--pc-text-2);margin:0}
        .tarot-countdown{display:block;padding:10px 12px;border:1px solid var(--pc-border-accent);border-radius:var(--pc-radius-sm);background:linear-gradient(180deg,rgba(var(--pc-accent-rgb),.18),rgba(var(--pc-accent-rgb),.06));box-shadow:inset 0 1px 0 var(--pc-highlight-strong);font-size:20px;font-weight:800;letter-spacing:.01em;font-variant-numeric:tabular-nums;line-height:1.25;color:var(--pc-accent-soft);overflow-wrap:anywhere}
        .tarot-section-title{margin:2px 0 0;font-size:10.5px;font-weight:700;letter-spacing:.09em;text-transform:uppercase;color:var(--pc-text-3)}
        .tarot-sent-list,.tarot-applied-list{display:grid;gap:7px;min-width:0;margin:0;padding:0;list-style:none}
        .tarot-sent-item{display:flex;align-items:center;justify-content:space-between;gap:10px;padding:8px 10px;border:1px solid var(--pc-border-soft);border-radius:var(--pc-radius-sm);background:var(--pc-surface-1);font-size:12px;color:var(--pc-text)}
        .tarot-sent-duration{font-size:11.5px;font-weight:700;font-variant-numeric:tabular-nums;color:var(--pc-accent-soft);white-space:nowrap}
        .tarot-applied-item{display:grid;gap:4px;padding:10px 11px;border:1px solid var(--pc-border);border-radius:var(--pc-radius-sm);background:linear-gradient(180deg,var(--pc-surface-2),var(--pc-surface-1));box-shadow:inset 0 1px 0 var(--pc-highlight);min-width:0}
        .tarot-applied-head{display:flex;align-items:center;justify-content:space-between;gap:8px;min-width:0}
        .tarot-applied-name{font-size:12.5px;font-weight:700;color:var(--pc-text);line-height:1.35;overflow-wrap:anywhere}
        .tarot-tag{flex:0 0 auto;display:inline-flex;align-items:center;min-height:20px;padding:0 7px;border:1px solid var(--pc-border-soft);border-radius:999px;font-size:10px;font-weight:700;letter-spacing:.05em;text-transform:uppercase;line-height:1;color:var(--pc-text-3);background:var(--pc-surface-1)}
        .tarot-tag--active{border-color:var(--pc-border-accent);color:var(--pc-accent-soft);background:rgba(var(--pc-accent-rgb),.12)}
        .tarot-tag--adjusted{border-color:var(--pc-warning-border,var(--pc-border-accent));color:var(--pc-accent-soft);background:rgba(var(--pc-accent-rgb),.18)}
        .tarot-line{font-size:11.5px;line-height:1.48;color:var(--pc-text-2);overflow-wrap:anywhere}
        .tarot-line-adjusted{color:var(--pc-text)}
        .tarot-line-adjusted::before{content:"Now: ";font-weight:700;color:var(--pc-accent-soft)}
        .tarot-problem{margin:0;padding:7px 9px;border:1px solid var(--pc-border-soft);border-left:3px solid var(--pc-accent);border-radius:var(--pc-radius-sm);background:var(--pc-well-bg);font-size:11.5px;line-height:1.48;color:var(--pc-text-2);overflow-wrap:anywhere}
        .tarot-problem-list{display:grid;gap:5px;margin:0;padding:0;list-style:none}
        .tarot-summary-grid{display:grid;gap:5px}
        .tarot-note{margin:0;padding-left:10px;border-left:2px solid var(--pc-border-soft);font-size:11.5px;line-height:1.5;color:var(--pc-text-3);max-width:64ch}
        .tarot-inline-actions{display:flex;gap:8px;flex-wrap:wrap;align-items:center}
        .tarot-inline-actions .pc-button{flex:1 1 150px;min-height:34px}
        #pc-puppeteer .tarot-end{font-weight:800;letter-spacing:.035em;text-transform:uppercase}
        .tarot-choice:focus-visible{outline:none;border-color:var(--pc-accent);box-shadow:var(--pc-ring,0 0 0 2px rgba(var(--pc-accent-rgb),.55))}
        @media(max-width:460px){
          .tarot-actions .pc-button,.tarot-inline-actions .pc-button{flex:1 1 100%}
          .tarot-config-bar{align-items:stretch}
          .tarot-config-toggle{width:100%}
        }
        @media(max-width:420px){
          .tarot-preview{grid-template-columns:1fr}
          .tarot-difficulty-grid{grid-template-columns:1fr}
          .tarot-session-head{align-items:flex-start}
          .tarot-duration-row{grid-template-columns:minmax(0,1fr) auto minmax(0,1fr);gap:6px}
        }
        @media(max-width:350px){
          .tarot-duration-row{grid-template-columns:minmax(0,1fr);gap:5px}
          .tarot-duration-sep{display:none}
        }
        @media(prefers-reduced-motion:reduce){.pc-tarot .pc-button,.tarot-diff,.pc-tarot .pc-input{transition:none}}
      `;

      const shell = make("div", "pc-feature pc-tarot");
      const target = make("div", "pc-control-target", "No Puppet selected.");

      // ---- Configuration card --------------------------------------------
      const configCard = make("section", "pc-feature-card tarot-card");
      const configHead = make("div", "pc-feature-head");
      configHead.append(
        make("h2", "pc-feature-title", "Draw Settings"),
        make("p", "pc-feature-desc", "Set how many cards to send, how dangerous the draw is and how long a chosen card lasts. Your Puppet picks one card on their screen.")
      );
      configCard.appendChild(configHead);

      const configBar = make("div", "tarot-config-bar");
      const configSummary = make("span", "tarot-config-summary", "");
      configSummary.id = "pc-tarot-config-summary";
      const configToggle = make("button", "pc-button pc-button--ghost pc-button--compact tarot-config-toggle", "Hide draw settings");
      configToggle.type = "button";
      configToggle.setAttribute("aria-expanded", "true");
      configToggle.setAttribute("aria-controls", "pc-tarot-config-details");
      configToggle.addEventListener("click", () => { setConfigOpen(!configOpen); });
      configBar.append(configSummary, configToggle);
      configCard.appendChild(configBar);

      const configDetails = make("div", "tarot-config-details");
      configDetails.id = "pc-tarot-config-details";

      const previewGrid = make("div", "tarot-preview");
      function makePreviewCell(label) {
        const cell = make("div", "tarot-preview-cell");
        const labelNode = make("span", "tarot-preview-label", label);
        const valueNode = make("span", "tarot-preview-value", "—");
        cell.append(labelNode, valueNode);
        previewGrid.appendChild(cell);
        return valueNode;
      }
      const previewTarget = makePreviewCell("Participant");
      const previewCards = makePreviewCell("Cards");
      const previewDifficulty = makePreviewCell("Difficulty");
      const previewDuration = makePreviewCell("Duration Range");
      const countField = make("div", "tarot-field");
      countField.setAttribute("role", "group");
      countField.setAttribute("aria-labelledby", "pc-tarot-count-label");
      const countLabel = make("span", "tarot-label", "Card Count");
      countLabel.id = "pc-tarot-count-label";
      const countSeg = make("div", "tarot-seg");
      const countButtons = new Map();
      for (const [value, label] of [[2, "Two Cards"], [3, "Three Cards"]]) {
        const button = make("button", "pc-button pc-button--compact tarot-choice", label);
        button.type = "button";
        button.setAttribute("aria-pressed", "false");
        button.addEventListener("click", () => {
          config.cardCount = value;
          statusText = null;
          applyConfigFromInputs(true);
        });
        countButtons.set(value, button);
        countSeg.appendChild(button);
      }
      countField.append(countLabel, countSeg);

      const difficultyField = make("div", "tarot-field");
      difficultyField.setAttribute("role", "group");
      difficultyField.setAttribute("aria-labelledby", "pc-tarot-difficulty-label");
      const difficultyLabel = make("span", "tarot-label", "Difficulty");
      difficultyLabel.id = "pc-tarot-difficulty-label";
      const difficultyGrid = make("div", "tarot-difficulty-grid");
      const difficultyButtons = new Map();
      for (const info of DIFFICULTY_INFO) {
        const button = make("button", "tarot-diff tarot-choice");
        button.type = "button";
        button.setAttribute("aria-pressed", "false");
        button.dataset.difficulty = info.id;
        const name = make("span", "tarot-diff-name", info.label);
        const hint = make("span", "tarot-diff-hint", info.hint);
        button.append(name, hint);
        button.addEventListener("click", () => {
          config.difficulty = info.id;
          statusText = null;
          applyConfigFromInputs(true);
        });
        difficultyButtons.set(info.id, button);
        difficultyGrid.appendChild(button);
      }
      difficultyField.append(difficultyLabel, difficultyGrid);

      const durationField = make("div", "tarot-field");
      durationField.setAttribute("role", "group");
      durationField.setAttribute("aria-labelledby", "pc-tarot-duration-label");
      const durationLabel = make("span", "tarot-label", "Duration Range");
      durationLabel.id = "pc-tarot-duration-label";
      const durationRow = make("div", "tarot-duration-row");
      const minCell = make("div", "tarot-duration-cell");
      const minLabel = make("label", "", "Minimum");
      minLabel.htmlFor = "pc-tarot-min-minutes";
      const minInput = make("input", "pc-input");
      minInput.id = "pc-tarot-min-minutes";
      minInput.type = "number";
      minInput.min = "1";
      minInput.max = "720";
      minInput.step = "1";
      minInput.inputMode = "numeric";
      minInput.setAttribute("aria-label", "Minimum card duration in minutes");
      minInput.setAttribute("aria-describedby", "pc-tarot-duration-hint pc-tarot-duration-error");
      minInput.setAttribute("aria-invalid", "false");
      minCell.append(minLabel, minInput);
      const sep = make("span", "tarot-duration-sep", "to");
      const maxCell = make("div", "tarot-duration-cell");
      const maxLabel = make("label", "", "Maximum");
      maxLabel.htmlFor = "pc-tarot-max-minutes";
      const maxInput = make("input", "pc-input");
      maxInput.id = "pc-tarot-max-minutes";
      maxInput.type = "number";
      maxInput.min = "1";
      maxInput.max = "720";
      maxInput.step = "1";
      maxInput.inputMode = "numeric";
      maxInput.setAttribute("aria-label", "Maximum card duration in minutes");
      maxInput.setAttribute("aria-describedby", "pc-tarot-duration-hint pc-tarot-duration-error");
      maxInput.setAttribute("aria-invalid", "false");
      maxCell.append(maxLabel, maxInput);
      durationRow.append(minCell, sep, maxCell);
      const rangeLine = make("div", "tarot-range-line");
      const rangePreview = make("span", "tarot-range-preview", "");
      rangeLine.appendChild(rangePreview);
      const durationError = make("p", "tarot-error", "");
      durationError.id = "pc-tarot-duration-error";
      durationError.hidden = true;
      durationError.setAttribute("aria-live", "polite");
      const durationHint = make("p", "tarot-hint", "Whole minutes from 1 minute to 12 hours. Every card gets its own random duration inside this range.");
      durationHint.id = "pc-tarot-duration-hint";
      durationField.append(durationLabel, durationRow, rangeLine, durationError, durationHint);

      for (const input of [minInput, maxInput]) {
        input.addEventListener("input", () => {
          statusText = null;
          applyConfigFromInputs(true);
        });
      }

      const actions = make("div", "tarot-actions");
      const sendButton = make("button", "pc-button pc-button--primary pc-tarot-send", "SEND TAROT CARDS");
      sendButton.type = "button";
      sendButton.addEventListener("click", () => sendOffer());
      actions.appendChild(sendButton);
      configDetails.append(countField, difficultyField, durationField, previewGrid, actions);
      const status = make("p", "pc-feature-status pc-control-state tarot-status", "");
      status.setAttribute("role", "status");
      status.setAttribute("aria-live", "polite");
      configCard.append(configDetails, status);
      shell.appendChild(configCard);

      // ---- Session card ---------------------------------------------------
      const sessionCard = make("section", "pc-feature-card tarot-card pc-tarot-session");
      sessionCard.hidden = true;
      sessionCard.setAttribute("aria-labelledby", "pc-tarot-session-title");
      const sessionHead = make("div", "tarot-session-head");
      const sessionTitle = make("h2", "pc-feature-title", "Tarot Card Session");
      sessionTitle.id = "pc-tarot-session-title";
      sessionTitle.setAttribute("tabindex", "-1");
      const sessionPill = make("span", "pc-pill pc-pill--muted", "Idle");
      sessionHead.append(sessionTitle, sessionPill);
      const sessionBody = make("div", "tarot-body");
      sessionCard.append(sessionHead, sessionBody);
      shell.appendChild(sessionCard);

      const note = make("p", "pc-feature-note tarot-note", "Tarot Cards appears in Active while a session runs. Applied controls stay adjustable in their own menus and the card timer keeps running; ending or expiry restores only the settings the card owns.");
      shell.appendChild(note);

      workspace.append(style, shell);

      // ---- Helpers --------------------------------------------------------
      function containsNode(parent, node) {
        let current = node || null;
        while (current) {
          if (current === parent) return true;
          current = current.parentNode || null;
        }
        return false;
      }

      function focusQuietly(node) {
        if (!node || typeof node.focus !== "function") return;
        try { node.focus({ preventScroll: true }); }
        catch { try { node.focus(); } catch {} }
      }

      function moveBefore(parent, child, reference) {
        if (!parent || !child) return;
        if (typeof parent.insertBefore === "function") {
          try { parent.insertBefore(child, reference || null); return; } catch {}
        }
        if (!Array.isArray(parent.children)) return;
        const from = parent.children.indexOf(child);
        if (from >= 0) parent.children.splice(from, 1);
        let to = reference ? parent.children.indexOf(reference) : -1;
        if (to < 0) to = parent.children.length;
        parent.children.splice(to, 0, child);
        child.parentNode = parent;
      }

      function findByFocusKey(node, key) {
        if (!node || !key) return null;
        if (node.getAttribute && node.getAttribute("data-tarot-focus") === key) return node;
        for (const child of node.children || []) {
          const found = findByFocusKey(child, key);
          if (found) return found;
        }
        return null;
      }

      function viewBucket(view) {
        if (!view || view.kind === "none") return "idle";
        if (view.kind === "terminal") return "terminal";
        return "live";
      }

      function updateConfigDisclosure() {
        configDetails.hidden = !configOpen;
        configToggle.setAttribute("aria-expanded", configOpen ? "true" : "false");
        configToggle.textContent = configOpen ? "Hide draw settings" : "Edit draw settings";
        configCard.setAttribute("data-config-state", configOpen ? "expanded" : "collapsed");
      }

      function setConfigOpen(nextOpen) {
        const next = nextOpen === true;
        const active = doc.activeElement || null;
        const activeInDetails = !next && containsNode(configDetails, active);
        if (configOpen === next) {
          updateConfigDisclosure();
          return;
        }
        configOpen = next;
        updateConfigDisclosure();
        if (activeInDetails) focusQuietly(configToggle);
      }

      function applyWorkspaceLayout(view) {
        const bucket = viewBucket(view);
        const nextOrder = bucket === "idle" ? "config-first" : "session-first";
        if (layoutBucket !== bucket) {
          layoutBucket = bucket;
          setConfigOpen(bucket !== "live");
        }
        updateConfigDisclosure();
        if (configOrder !== nextOrder) {
          if (nextOrder === "session-first") moveBefore(shell, sessionCard, configCard);
          else moveBefore(shell, configCard, sessionCard);
          configOrder = nextOrder;
        }
      }

      function safeControlState(peerId) {
        try {
          const record = context.getControlState?.(CONTROL_ID, peerId);
          return isObject(record) ? record : null;
        } catch { return null; }
      }

      function requestSync() {
        if (!selectedId || !selectedBonded) return false;
        const controls = ROOT.PuppetClientControls;
        if (!controls || typeof controls.sync !== "function") return false;
        try {
          controls.sync(selectedId);
          return true;
        } catch { return false; }
      }

      function loadConfigFor(peer) {
        if (!peer || peer.id == null) return defaultConfig();
        let saved = null;
        try { saved = context.getSetting?.("config", null, String(peer.id)); } catch { saved = null; }
        return parseSavedConfig(saved);
      }

      function saveConfig(cfg) {
        if (!selectedId) return;
        try { context.setSetting?.("config", clone(cfg), selectedId); } catch {}
      }

      function parseMinutes(raw) {
        const text = String(raw ?? "").trim();
        if (!/^\d+$/.test(text)) return NaN;
        return Number(text);
      }

      function readInputConfig() {
        return {
          cardCount: config.cardCount,
          difficulty: config.difficulty,
          minMinutes: parseMinutes(minInput.value),
          maxMinutes: parseMinutes(maxInput.value)
        };
      }

      function applyConfigFromInputs(persist) {
        const input = readInputConfig();
        const validation = validateConfig(input);
        if (validation.ok) {
          config = validation.config;
          if (persist) saveConfig(validation.config);
        }
        refresh();
        return validation;
      }

      function participantLabel(peer) {
        if (!peer) return "No Puppet selected";
        const name = peer.label || peer.name || peer.displayName || peer.id;
        return String(name) + " · ID " + String(peer.id);
      }

      function updateTargetAndPreview(validation) {
        const peer = selectedParticipant;
        const label = participantLabel(peer);
        target.textContent = peer ? "Target Puppet: " + label : "No Puppet selected.";
        previewTarget.textContent = label;
        const cardsLabel = config.cardCount === 2 ? "Two Cards" : "Three Cards";
        previewCards.textContent = cardsLabel + " (" + config.cardCount + ")";
        const shared = getShared();
        const diffLabel = shared && shared.DIFFICULTY_LABELS && shared.DIFFICULTY_LABELS[config.difficulty]
          ? shared.DIFFICULTY_LABELS[config.difficulty]
          : (DIFFICULTY_INFO.find(item => item.id === config.difficulty)?.label || config.difficulty);
        previewDifficulty.textContent = diffLabel;
        const rangeText = validation && validation.ok
          ? formatRangeSafe(config.minMinutes, config.maxMinutes)
          : "Invalid duration";
        configSummary.textContent = String(config.cardCount) + " cards · " + diffLabel + " · " + rangeText;
        if (validation && validation.ok) {
          rangePreview.textContent = formatRangeSafe(config.minMinutes, config.maxMinutes);
          previewDuration.textContent = formatRangeSafe(config.minMinutes, config.maxMinutes);
          durationError.textContent = "";
          durationError.hidden = true;
        } else {
          rangePreview.textContent = "Invalid range";
          previewDuration.textContent = "—";
          const message = validation && validation.errors && validation.errors.length
            ? validation.errors[0] : "Enter a valid duration range.";
          durationError.textContent = message;
          durationError.hidden = false;
        }
        const durationInvalid = !(validation && validation.ok);
        minInput.setAttribute("aria-invalid", durationInvalid ? "true" : "false");
        maxInput.setAttribute("aria-invalid", durationInvalid ? "true" : "false");
        for (const [value, button] of countButtons) {
          button.setAttribute("aria-pressed", String(config.cardCount === value));
        }
        for (const [value, button] of difficultyButtons) {
          button.setAttribute("aria-pressed", String(config.difficulty === value));
        }
      }

      function deriveView(record, presence) {
        const payload = record && isObject(record.payload) ? record.payload : null;
        const phase = payload && typeof payload.phase === "string" ? payload.phase : "";
        const recordFailed = !!(record && record.status === "failed");
        const recordSession = payload && typeof payload.sessionId === "string" ? payload.sessionId : null;
        const presenceObject = isObject(presence) ? presence : null;
        const presencePhase = presenceObject && typeof presenceObject.phase === "string" ? presenceObject.phase : "";
        const presenceSession = presenceObject && typeof presenceObject.sessionId === "string" ? presenceObject.sessionId : null;
        const samePresenceSession = !!(presenceObject &&
          (!presenceSession || !recordSession || presenceSession === recordSession));
        const recordRevision = record && Number.isFinite(Number(record.revision)) ? Number(record.revision) : -1;
        const presenceRevision = presenceObject && Number.isFinite(Number(presenceObject.revision))
          ? Number(presenceObject.revision) : null;
        const presenceNewerSession = !!(presenceObject && presenceSession && presenceSession !== recordSession &&
          presenceRevision !== null && presenceRevision > recordRevision);
        const terminalPresence = presenceObject && TERMINAL_PHASES.includes(presencePhase)
          ? {
              kind: "terminal", summary: { ...presenceObject }, payload: null,
              sessionId: presenceSession, fromPresence: true
            } : null;
        if (presenceNewerSession) {
          if (terminalPresence) return terminalPresence;
          if (presencePhase === "active" || presencePhase === "ending") {
            return { kind: presencePhase === "ending" ? "ending" : "syncing", sessionId: presenceSession };
          }
          if (presencePhase === "applying" || presencePhase === "selecting") {
            return { kind: "applying", sessionId: presenceSession };
          }
          if (!recordFailed && (OFFER_PHASES.includes(presencePhase) || presencePhase === "awaiting-selection")) {
            const savedOffer = lastSentOffer && lastSentOffer.sessionId === presenceSession
              ? { ...lastSentOffer, phase: "awaiting-selection" } : null;
            return { kind: "awaiting", payload: savedOffer, sessionId: presenceSession, fromPresence: true };
          }
          return { kind: "syncing", sessionId: presenceSession };
        }
        if (phase && TERMINAL_PHASES.includes(phase)) {
          return { kind: "terminal", summary: payload, payload, sessionId: payload.sessionId || null };
        }
        if (phase === "end") {
          const sid = typeof payload.sessionId === "string" ? payload.sessionId : null;
          if (lastEndResult && (!lastEndResult.sessionId || !sid || lastEndResult.sessionId === sid)) {
            return { kind: "terminal", summary: lastEndResult, payload: null, sessionId: sid, pendingConfirmation: true };
          }
          return { kind: "ending", sessionId: sid };
        }
        if (phase === "active") {
          if (terminalPresence && samePresenceSession) return terminalPresence;
          return { kind: "active", payload, sessionId: payload.sessionId || null };
        }
        if (phase && OFFER_PHASES.includes(phase) && !recordFailed) {
          if (samePresenceSession) {
            if (terminalPresence) return terminalPresence;
            if (presencePhase === "active") return { kind: "syncing", sessionId: presenceSession };
            if (presencePhase === "applying" || presencePhase === "selecting") {
              return { kind: "applying", sessionId: presenceSession };
            }
          }
          return {
            kind: "awaiting", payload, sessionId: payload.sessionId || null,
            pendingRecord: record && record.status === "pending"
          };
        }
        if (presenceObject) {
          if (terminalPresence) return terminalPresence;
          if (presencePhase === "active") {
            return { kind: "syncing", sessionId: presenceSession };
          }
          if (presencePhase === "applying" || presencePhase === "selecting") {
            return { kind: "applying", sessionId: presenceSession };
          }
          if (!recordFailed && (OFFER_PHASES.includes(presencePhase) || presencePhase === "awaiting-selection")) {
            const savedOffer = lastSentOffer && (!presenceSession || lastSentOffer.sessionId === presenceSession)
              ? { ...lastSentOffer, phase: "awaiting-selection" } : null;
            return { kind: "awaiting", payload: savedOffer, sessionId: presenceSession, fromPresence: true };
          }
        }
        if (pendingOffer) return { kind: "sending", sessionId: pendingOffer.sessionId || null };
        return { kind: "none", sessionId: null };
      }

      function defaultStatusText(view, valid) {
        if (!selectedParticipant) return "Choose a Puppet to configure Tarot Cards.";
        if (!selectedBonded) return "The Puppet tether is not verified. Tarot Cards can be sent once the tether is active.";
        if (!getShared()) return "The Tarot Cards generator is unavailable in this client.";
        if (!valid) {
          const validation = validateConfig(readInputConfig());
          return validation.errors[0] || "Check the Tarot Card settings before sending.";
        }
        if (!view) return "Configure the draw, then send the cards.";
        if (view.kind === "sending") return "Sending Tarot Cards…";
        if (view.kind === "applying") return "Card selected — applying its settings on the Puppet…";
        if (view.kind === "syncing") return "Card selected — synchronising the active card…";
        if (view.kind === "awaiting") {
          return view.pendingRecord
            ? "Saved locally — waiting for confirmation from the Puppet."
            : "Tarot Cards sent — waiting for the Puppet to choose a card.";
        }
        if (view.kind === "active") {
          return "Tarot Card active. Adjust applied controls in their own menus; the timer keeps running.";
        }
        if (view.kind === "ending") return "Ending Tarot Card…";
        if (view.kind === "terminal") return outcomeStatusText(view.summary);
        return "Configure the draw, then send the cards.";
      }

      function updateButtons(view, valid) {
        const busy = !!(view && ["awaiting", "applying", "syncing", "active", "sending", "ending"].includes(view.kind));
        sendButton.disabled = !selectedBonded || !valid || busy || !!pendingOffer || !!pendingEnd || !getShared();
        sendButton.setAttribute("aria-busy", pendingOffer ? "true" : "false");
      }

      function stopCountdown() {
        if (countdownTimer !== null) {
          try { if (clearIntervalFn) clearIntervalFn(countdownTimer); } catch {}
          countdownTimer = null;
        }
        countdownDeadline = null;
        countdownNode = null;
      }

      function startCountdown(node, deadlineAt, sessionId) {
        stopCountdown();
        const deadline = Number(deadlineAt);
        if (!node || !Number.isFinite(deadline)) return;
        countdownNode = node;
        countdownDeadline = deadline;
        const tick = () => {
          if (disposed || countdownNode !== node) return;
          const remaining = countdownDeadline - Date.now();
          if (remaining <= 0) {
            node.textContent = "Tarot Cards — time expired — confirming…";
            stopCountdown();
            const key = String(sessionId || "") + ":" + String(deadline);
            if (expiryRequestedKey !== key) {
              expiryRequestedKey = key;
              syncPending = requestSync() || syncPending;
            }
            return;
          }
          node.textContent = "Tarot Cards — " + formatCountdownSafe(remaining) + " remaining";
        };
        tick();
        if (countdownNode === node && countdownTimer === null && setIntervalFn) {
          countdownTimer = setIntervalFn(tick, 1000);
        }
      }

      function appendLines(parent, lines, extraClass) {
        if (!Array.isArray(lines)) return;
        for (const line of lines) {
          if (typeof line !== "string" || !line) continue;
          parent.appendChild(make("div", "tarot-line" + (extraClass ? " " + extraClass : ""), line));
        }
      }

      function renderAwaiting(view) {
        const payload = isObject(view.payload) ? view.payload : null;
        const sessionId = view.sessionId || (payload && payload.sessionId) || null;
        setSessionHead("Awaiting Selection", view.pendingRecord ? "Saved" : "Waiting", "pc-pill--accent");
        sessionBody.appendChild(make(
          "p", "tarot-card-meta",
          pendingOffer
            ? "Sending the cards to the Puppet now…"
            : (view.pendingRecord
              ? "Cards saved locally and queued — the Puppet will receive them when reachable."
              : "The Puppet sees the cards on screen now. Waiting for their choice.")
        ));
        const cards = payload && Array.isArray(payload.cards) ? payload.cards : [];
        if (cards.length) {
          const list = make("ul", "tarot-sent-list");
          for (const card of cards) {
            if (!isObject(card)) continue;
            const item = make("li", "tarot-sent-item");
            const name = make("span", "", typeof card.title === "string" && card.title ? card.title : "Tarot Card");
            const duration = make("span", "tarot-sent-duration",
              formatDurationSafe(typeof card.durationMs === "number" ? card.durationMs : 0));
            item.append(name, duration);
            list.appendChild(item);
          }
          sessionBody.appendChild(make("div", "tarot-section-title", "Sent Cards"));
          sessionBody.appendChild(list);
          if (payload) {
            sessionBody.appendChild(make(
              "p", "tarot-card-meta",
              payload.cardCount + " cards · " + String(payload.difficulty || "") + " · " +
                formatRangeSafe(payload.minMinutes, payload.maxMinutes)
            ));
          }
        } else if (view.fromPresence) {
          sessionBody.appendChild(make("p", "tarot-card-meta", "Synchronising the sent card details from the Puppet…"));
        }
        sessionBody.appendChild(make("p", "tarot-note", "Card settings are locked in once sent. The Puppet must choose one card."));
        if (sessionId) {
          const actionsRow = make("div", "tarot-inline-actions");
          const cancelButton = make("button", "pc-button pc-button--ghost pc-button--compact", "CANCEL OFFER");
          cancelButton.type = "button";
          cancelButton.setAttribute("data-tarot-focus", "cancel");
          cancelButton.disabled = !selectedBonded || !!pendingEnd;
          cancelButton.addEventListener("click", () => requestEnd(sessionId, "cancel"));
          actionsRow.appendChild(cancelButton);
          sessionBody.appendChild(actionsRow);
        }
      }

      function renderActive(view) {
        const payload = isObject(view.payload) ? view.payload : {};
        const sessionId = typeof payload.sessionId === "string" ? payload.sessionId : view.sessionId;
        const selectedCard = isObject(payload.selectedCard) ? payload.selectedCard : null;
        const title = selectedCard && typeof selectedCard.title === "string" && selectedCard.title
          ? selectedCard.title : (typeof payload.selectedTitle === "string" && payload.selectedTitle ? payload.selectedTitle : "Tarot Card");
        const shared = getShared();
        const diffRaw = typeof payload.difficulty === "string" ? payload.difficulty : "";
        const diffLabel = shared && shared.DIFFICULTY_LABELS && shared.DIFFICULTY_LABELS[diffRaw]
          ? shared.DIFFICULTY_LABELS[diffRaw]
          : (diffRaw ? diffRaw.charAt(0).toUpperCase() + diffRaw.slice(1) : "—");
        const durationMs = Number.isFinite(Number(payload.durationMs))
          ? Number(payload.durationMs)
          : (selectedCard && Number.isFinite(Number(selectedCard.durationMs)) ? Number(selectedCard.durationMs) : 0);

        setSessionHead("Active Tarot Card", "Active", "pc-pill--accent");
        const top = make("div", "tarot-active-top");
        top.appendChild(make("strong", "tarot-card-title", title));
        top.appendChild(make("p", "tarot-card-meta",
          "Difficulty: " + diffLabel + " · Original duration: " + formatDurationSafe(durationMs)));
        sessionBody.appendChild(top);

        const deadlineMs = Number(payload.deadlineAt);
        const hasDeadline = Number.isFinite(deadlineMs);
        const countdown = make("div", "tarot-countdown", hasDeadline
          ? "Tarot Cards — " + formatCountdownSafe(Math.max(0, deadlineMs - Date.now())) + " remaining"
          : "Tarot Cards — remaining time unavailable");
        countdown.setAttribute("role", "timer");
        countdown.setAttribute("aria-label", "Remaining Tarot Card time");
        sessionBody.appendChild(countdown);

        const applied = Array.isArray(payload.applied) ? payload.applied : [];
        sessionBody.appendChild(make("div", "tarot-section-title", "Applied Settings"));
        if (applied.length) {
          const list = make("ul", "tarot-applied-list");
          for (const entry of applied) {
            if (!isObject(entry) || typeof entry.controlId !== "string" || !entry.controlId) continue;
            const controlId = entry.controlId;
            const original = describeControlSafe(controlId, entry.payload);
            let live = null;
            try { live = selectedId ? context.getControlState?.(controlId, selectedId) : null; } catch { live = null; }
            const adjusted = isEntryAdjusted(entry, live);
            const item = make("li", "tarot-applied-item");
            const head = make("div", "tarot-applied-head");
            head.appendChild(make("span", "tarot-applied-name", original.title));
            const tag = make("span", "tarot-tag " + (adjusted ? "tarot-tag--adjusted" : "tarot-tag--active"), adjusted ? "Adjusted" : "Active");
            head.appendChild(tag);
            item.appendChild(head);
            appendLines(item, original.lines, "");
            if (adjusted) {
              if (!isObject(live)) {
                item.appendChild(make("div", "tarot-line tarot-line-adjusted", "Current live state is unavailable; synchronise shortly."));
              } else if (live.enabled !== true) {
                item.appendChild(make("div", "tarot-line tarot-line-adjusted", "Turned off in its control menu."));
              } else {
                const livePayload = isObject(live.payload) ? live.payload : null;
                const current = livePayload && Object.keys(livePayload).length
                  ? describeControlSafe(controlId, livePayload) : { title: original.title, lines: [] };
                if (current.lines.length) appendLines(item, current.lines, "tarot-line-adjusted");
                else item.appendChild(make("div", "tarot-line tarot-line-adjusted", "Changed in its control menu."));
              }
            }
            list.appendChild(item);
          }
          sessionBody.appendChild(list);
        } else {
          sessionBody.appendChild(make("p", "tarot-card-meta", "No controls were applied by this card."));
        }

        const failures = Array.isArray(payload.failures) ? payload.failures : [];
        const problemItems = failures.filter(item => isObject(item) && item.controlId).map(item =>
          labelFor(item.controlId) + " — " + (typeof item.message === "string" && item.message ? item.message : "could not be applied"));
        if (problemItems.length) {
          sessionBody.appendChild(make("div", "tarot-section-title", "Not Applied"));
          const problemList = make("ul", "tarot-problem-list");
          for (const line of problemItems) {
            const li = make("li", "tarot-problem", line);
            problemList.appendChild(li);
          }
          sessionBody.appendChild(problemList);
        }

        sessionBody.appendChild(make("p", "tarot-note", "Open Blindness, Sedate, Interface Control or any other applied control in its own menu to adjust it. The card timer keeps running independently."));

        if (sessionId) {
          const actionsRow = make("div", "tarot-inline-actions");
          const endButton = make("button", "pc-button pc-button--primary pc-button--compact tarot-end", "END TAROT CARD");
          endButton.type = "button";
          endButton.setAttribute("data-tarot-focus", "end");
          endButton.disabled = !selectedBonded || !!pendingEnd;
          endButton.addEventListener("click", () => requestEnd(sessionId, "end"));
          actionsRow.appendChild(endButton);
          sessionBody.appendChild(actionsRow);
        }

        if (hasDeadline) startCountdown(countdown, deadlineMs, sessionId);
      }

      function renderTerminal(view) {
        const summary = isObject(view.summary) ? view.summary : {};
        const title = outcomeTitle(summary);
        const key = outcomeKey(summary);
        setSessionHead(title, key === "expired" ? "Expired" : key === "cancelled" ? "Cancelled" : key === "failed" ? "Failed" : "Ended",
          key === "ended" ? "pc-pill--accent" : "pc-pill--muted");
        const body = make("div", "tarot-summary-grid");
        const cardTitle = typeof summary.selectedTitle === "string" && summary.selectedTitle
          ? summary.selectedTitle
          : (isObject(summary.selectedCard) && typeof summary.selectedCard.title === "string" ? summary.selectedCard.title : "");
        if (cardTitle) body.appendChild(make("p", "tarot-card-meta", "Selected card: " + cardTitle));
        else if (summary.selectedCardId) body.appendChild(make("p", "tarot-card-meta", "Selected card: " + String(summary.selectedCardId)));
        if (Number.isFinite(Number(summary.durationMs)) && Number(summary.durationMs) > 0) {
          body.appendChild(make("p", "tarot-card-meta", "Card duration: " + formatDurationSafe(Number(summary.durationMs))));
        }
        if (view.pendingConfirmation) {
          body.appendChild(make("p", "tarot-card-meta", "The Puppet confirmed the end request; synchronising the final control state."));
        }
        const restored = Array.isArray(summary.restored) ? summary.restored : null;
        if (restored) {
          const names = restored.map(entryLabel).filter(Boolean);
          body.appendChild(make("p", "tarot-card-meta",
            names.length ? "Restored: " + names.join(", ") : "Restored: none"));
        }
        const skipped = Array.isArray(summary.skipped) ? summary.skipped : [];
        if (skipped.length) {
          body.appendChild(make("div", "tarot-section-title", "Kept Newer Changes"));
          const list = make("ul", "tarot-problem-list");
          for (const entry of skipped) {
            const name = entryLabel(entry) || "Control";
            const reason = isObject(entry) && typeof entry.reason === "string" && entry.reason && entry.reason !== "changed"
              ? " (" + entry.reason + ")" : "";
            const li = make("li", "tarot-problem", name + " — changed after activation; left untouched" + reason);
            list.appendChild(li);
          }
          body.appendChild(list);
        }
        const restoreFailures = Array.isArray(summary.restoreFailures) ? summary.restoreFailures : [];
        if (restoreFailures.length) {
          body.appendChild(make("div", "tarot-section-title", "Could Not Restore"));
          const list = make("ul", "tarot-problem-list");
          for (const entry of restoreFailures) {
            const name = entryLabel(entry) || "Control";
            const message = isObject(entry) && typeof entry.message === "string" && entry.message ? entry.message : "restore failed";
            list.appendChild(make("li", "tarot-problem", name + " — " + message));
          }
          body.appendChild(list);
        }
        const failures = Array.isArray(summary.failures) ? summary.failures : [];
        if (failures.length) {
          body.appendChild(make("div", "tarot-section-title", "Not Applied"));
          const list = make("ul", "tarot-problem-list");
          for (const entry of failures) {
            if (!isObject(entry) || !entry.controlId) continue;
            const message = typeof entry.message === "string" && entry.message ? entry.message : "could not be applied";
            list.appendChild(make("li", "tarot-problem", labelFor(entry.controlId) + " — " + message));
          }
          if (list.children.length) body.appendChild(list);
        }
        if (view.fromPresence && !restored && !skipped.length && !restoreFailures.length && !failures.length) {
          body.appendChild(make("p", "tarot-card-meta", "Full results synchronise from the Puppet when available."));
        }
        sessionBody.appendChild(body);
      }

      function setSessionHead(title, pill, pillClass) {
        sessionTitle.textContent = title;
        sessionPill.textContent = pill;
        sessionPill.className = "pc-pill " + pillClass;
      }

      function renderSession(view) {
        const activeElement = doc.activeElement || null;
        const focusKey = activeElement && containsNode(sessionBody, activeElement)
          ? activeElement.getAttribute("data-tarot-focus") : null;
        currentView = view;
        stopCountdown();
        resetNode(sessionBody);
        if (!view || view.kind === "none") {
          sessionCard.hidden = true;
          return;
        }
        sessionCard.hidden = false;
        if (view.kind === "awaiting") {
          renderAwaiting(view);
        } else if (view.kind === "active") {
          renderActive(view);
        } else if (view.kind === "terminal") {
          renderTerminal(view);
        } else if (view.kind === "ending") {
          setSessionHead("Ending Tarot Card", "Ending", "pc-pill--accent");
          sessionBody.appendChild(make("p", "tarot-card-meta", "Waiting for the Puppet to confirm the end request and restore owned settings…"));
        } else if (view.kind === "applying") {
          setSessionHead("Applying Tarot Card", "Applying", "pc-pill--accent");
          sessionBody.appendChild(make("p", "tarot-card-meta", "The Puppet selected a card. Applying its settings through the existing controls now…"));
        } else if (view.kind === "syncing") {
          setSessionHead("Tarot Card Selected", "Synchronising", "pc-pill--accent");
          sessionBody.appendChild(make("p", "tarot-card-meta", "Fetching the selected card and active settings from the Puppet…"));
        } else if (view.kind === "sending") {
          setSessionHead("Sending Tarot Cards", "Sending", "pc-pill--muted");
          sessionBody.appendChild(make("p", "tarot-card-meta", "Delivering the cards to the Puppet…"));
        }
        if (focusKey) {
          const focusTarget = findByFocusKey(sessionBody, focusKey);
          if (focusTarget && focusTarget.disabled !== true) focusQuietly(focusTarget);
          else if (focusTarget) focusQuietly(sessionTitle);
        }
      }

      function refresh() {
        if (disposed) return;
        const peer = context.getSelectedParticipant?.() || null;
        const peerId = peer && peer.id != null ? String(peer.id) : null;
        if (peerId !== selectedId) {
          loadFor(peer);
          return;
        }
        selectedParticipant = peer;
        selectedBonded = !!peer?.bonded;
        const validation = validateConfig(readInputConfig());
        configValid = validation.ok;
        updateTargetAndPreview(validation);
        const record = selectedId ? safeControlState(selectedId) : null;
        const presence = peer?.metadata && isObject(peer.metadata.tarotCards) ? peer.metadata.tarotCards : null;
        const view = deriveView(record, presence);
        applyWorkspaceLayout(view);
        renderSession(view);
        status.textContent = statusText != null ? statusText : defaultStatusText(view, configValid);
        updateButtons(view, configValid);
      }

      function loadFor(peer) {
        stopCountdown();
        layoutBucket = null;
        configOrder = null;
        configOpen = true;
        selectedParticipant = peer || null;
        selectedId = peer && peer.id != null ? String(peer.id) : null;
        selectedBonded = !!peer?.bonded;
        config = loadConfigFor(peer);
        minInput.value = String(config.minMinutes);
        maxInput.value = String(config.maxMinutes);
        pendingOffer = null;
        pendingEnd = null;
        lastSentOffer = null;
        lastEndResult = null;
        lastMetaKey = "";
        lastSyncedKey = "";
        syncPending = false;
        expiryRequestedKey = "";
        statusText = null;
        currentView = null;
        const ready = validateConfig(readInputConfig());
        configValid = ready.ok;
        if (!ready.ok) {
          config = loadConfigFor(peer);
          minInput.value = String(config.minMinutes);
          maxInput.value = String(config.maxMinutes);
          configValid = validateConfig(readInputConfig()).ok;
        }
        const meta = peer?.metadata && isObject(peer.metadata.tarotCards) ? peer.metadata.tarotCards : null;
        if (meta) {
          const key = presenceKey(meta);
          lastMetaKey = key;
          lastSyncedKey = key;
          if (peer?.bonded && requestSync()) syncPending = true;
        }
        refresh();
      }

      // ---- Actions --------------------------------------------------------
      function sendOffer() {
        const peer = context.getSelectedParticipant?.() || null;
        if (!peer || peer.id == null || peer.bonded !== true) {
          statusText = selectedParticipant
            ? "Select a verified Puppet tether on Dashboard first."
            : "Choose a Puppet to configure Tarot Cards.";
          refresh();
          return;
        }
        if (pendingOffer || pendingEnd) {
          refresh();
          return;
        }
        const validation = validateConfig(readInputConfig());
        if (!validation.ok) {
          statusText = validation.errors[0] || "Check the Tarot Card settings before sending.";
          refresh();
          return;
        }
        config = validation.config;
        saveConfig(validation.config);
        const shared = getShared();
        if (!shared || typeof shared.generateOffer !== "function") {
          statusText = "The Tarot Cards generator is unavailable in this client.";
          refresh();
          return;
        }
        const generated = shared.generateOffer({
          cardCount: validation.config.cardCount,
          difficulty: validation.config.difficulty,
          minMinutes: validation.config.minMinutes,
          maxMinutes: validation.config.maxMinutes
        });
        if (!generated.ok) {
          statusText = "Could not generate Tarot Cards: " + ((generated.errors || []).join(" ") || "invalid settings");
          refresh();
          return;
        }
        const sessionId = typeof shared.createSessionId === "function"
          ? shared.createSessionId()
          : "tc-" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 10);
        const payload = { phase: "offer", sessionId, ...generated.offer };
        lastSentOffer = { sessionId, ...clone(generated.offer) };
        lastEndResult = null;
        statusText = "Sending Tarot Cards…";
        try {
          const requestId = context.sendCommand("tarot-cards.set", payload, String(peer.id));
          pendingOffer = {
            requestId: requestId == null ? null : String(requestId),
            sessionId
          };
        } catch (error) {
          pendingOffer = null;
          statusText = "Could not send Tarot Cards: " + (error && error.message ? error.message : String(error));
        }
        refresh();
      }

      function requestEnd(sessionId, mode) {
        if (!selectedId || !selectedBonded) {
          statusText = "Select a verified Puppet tether on Dashboard first.";
          refresh();
          return;
        }
        if (pendingEnd) {
          refresh();
          return;
        }
        const hasSession = typeof sessionId === "string" && sessionId.length > 0;
        statusText = mode === "cancel" ? "Cancelling offer…" : (hasSession ? "Ending Tarot Card…" : "Clearing Tarot Card state…");
        try {
          const requestId = hasSession
            ? context.sendCommand("tarot-cards.set", { phase: "end", sessionId }, selectedId)
            : context.sendCommand("tarot-cards.clear", {}, selectedId);
          pendingEnd = {
            requestId: requestId == null ? null : String(requestId),
            sessionId: hasSession ? sessionId : null
          };
        } catch (error) {
          pendingEnd = null;
          statusText = "Could not end Tarot Card: " + (error && error.message ? error.message : String(error));
        }
        refresh();
      }

      function handleOfferResponse(message) {
        if (message.status === "ok") {
          statusText = "Tarot Cards sent — waiting for the Puppet to choose.";
        } else if (["queued", "pending", "timeout"].includes(message.status)) {
          statusText = "Saved and queued — the Puppet will receive the Tarot Cards when reachable.";
        } else {
          statusText = "Could not send Tarot Cards: " + (message.error?.message || message.status || "no response");
        }
        refresh();
      }

      function handleEndResponse(message) {
        if (message.status === "ok") {
          const result = isObject(message.result) ? message.result : null;
          if (result) lastEndResult = result;
          const miniShared = getMiniShared();
          if (miniShared && typeof miniShared.publish === "function") {
            try { miniShared.publish(CONTROL_ID, { phase: result?.phase || "ended" }, { source: "workspace" }); } catch {}
          }
          statusText = outcomeStatusText(result);
          syncPending = requestSync() || syncPending;
          refresh();
        } else if (["queued", "pending", "timeout"].includes(message.status)) {
          statusText = "End request saved — waiting for the Puppet to confirm.";
          refresh();
        } else {
          statusText = "Could not end Tarot Card: " + (message.error?.message || message.status || "no response");
          syncPending = requestSync() || syncPending;
          refresh();
        }
      }

      // ---- Subscriptions --------------------------------------------------
      const offSelection = context.onSelectionChange(peer => {
        if (disposed) return;
        loadFor(peer);
      });

      const offResponse = context.onResponse(message => {
        if (disposed || !isObject(message)) return;
        if (!selectedId || String(message.from ?? "") !== String(selectedId)) return;
        const command = String(message.command || "");
        if (command === "tarot-cards.set" || command === "tarot-cards.clear") {
          const rid = message.requestId == null ? null : String(message.requestId);
          const matchesOffer = !!pendingOffer && (pendingOffer.requestId === null || pendingOffer.requestId === rid);
          const matchesEnd = !!pendingEnd && (pendingEnd.requestId === null || pendingEnd.requestId === rid);
          if (matchesOffer) {
            pendingOffer = null;
            handleOfferResponse(message);
            return;
          }
          if (matchesEnd) {
            pendingEnd = null;
            handleEndResponse(message);
            return;
          }
          if (message.status === "ok" && isObject(message.result)) {
            const result = message.result;
            if (TERMINAL_PHASES.includes(result.phase) || TERMINAL_PHASES.includes(result.outcome)) {
              lastEndResult = result;
            }
          }
          syncPending = requestSync() || syncPending;
          refresh();
          return;
        }
        // Another control command from the selected Puppet may be a live
        // adjustment to a control applied by the active Tarot Card.
        refresh();
      });

      const offStatus = context.onParticipantStatus(peer => {
        if (disposed || !isObject(peer)) return;
        const peerId = peer.id != null ? String(peer.id) : null;
        if (!selectedId || peerId !== selectedId) return;
        const previousBonded = selectedBonded;
        selectedBonded = peer.bonded === true;
        const bondedChanged = selectedBonded !== previousBonded;
        const meta = peer.metadata && isObject(peer.metadata.tarotCards) ? peer.metadata.tarotCards : null;
        const key = meta ? presenceKey(meta) : null;
        let needsRefresh = bondedChanged;
        let syncNeeded = false;
        if (key) {
          needsRefresh = true;
          if (key !== lastMetaKey) {
            lastMetaKey = key;
            if (key !== lastSyncedKey) {
              lastSyncedKey = key;
              syncNeeded = true;
            }
            statusText = null;
          }
        } else if (syncPending || (currentView && (currentView.kind === "syncing" || currentView.kind === "applying"))) {
          syncPending = false;
          needsRefresh = true;
        }
        if (syncNeeded && !syncPending) {
          syncPending = requestSync();
        }
        if (needsRefresh) refresh();
      });

      loadFor(context.getSelectedParticipant?.() || null);

      return () => {
        disposed = true;
        stopCountdown();
        try { if (typeof offSelection === "function") offSelection(); } catch {}
        try { if (typeof offResponse === "function") offResponse(); } catch {}
        try { if (typeof offStatus === "function") offStatus(); } catch {}
        if (style && typeof style.remove === "function") {
          try { style.remove(); } catch {}
        }
      };
    }
  });

  console.info("[Puppet Client Tarot Cards] browser interface control registered.");
})();
