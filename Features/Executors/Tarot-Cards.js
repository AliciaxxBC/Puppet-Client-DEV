/* Puppet Client Tarot Cards executor.
 * Owns the authoritative card-session lifecycle on the Puppet:
 *  - validates offers and opens the independent selection overlay
 *  - applies the chosen card through existing registered control executors
 *    via PuppetCore.applyControlLocally (baselines, revisions, history)
 *  - runs deadline timers, restores only owned controls, skips newer changes
 *  - exposes compact terminal summaries and presence for the Puppeteer UI
 *  - persists authoritative tombstones on expiry/failure while offline
 * No innerHTML, no animation loops and no idle timers.
 */
(() => {
  "use strict";

  const ROOT = window;
  const FEATURES = ROOT.PuppetClientPuppetFeatures || null;
  const SHARED = ROOT.PuppetClientTarotCardsShared || null;
  const OVERLAY = ROOT.PuppetClientTarotOverlay || null;
  const CONTROL_ID = "tarot-cards";
  const STYLE_ID = "pc-tarot-chip-style";
  const TERMINAL = new Set(["ended", "expired", "cancelled", "failed"]);

  if (!FEATURES) {
    console.error("[Puppet Client Tarot Cards] Puppet composer unavailable.");
    return;
  }

  FEATURES.registerModule({
    id: "tarot-cards",
    register(Puppet) {
      if (!SHARED) throw new Error("Tarot Cards shared model is unavailable.");
      const LAYERS = ROOT.PuppetClientLayers || {};
      const CHIP_Z = Number(LAYERS.TEXT_OVERLAY) || 2147483200;
      const CHIP_CSS = [
        ".pc-tarot-chip{position:fixed;top:14px;right:14px;z-index:" + CHIP_Z + ";",
        "pointer-events:none;max-width:min(340px,calc(100vw - 28px));padding:8px 12px;",
        "border-radius:12px;border:1px solid rgba(255,95,168,.55);",
        "background:linear-gradient(160deg,rgba(38,16,54,.94),rgba(14,6,22,.96));",
        "color:#ffe3f1;font:600 12px/1.35 inherit;font-variant-numeric:tabular-nums;",
        "box-shadow:0 10px 28px -12px rgba(0,0,0,.85),0 0 0 1px rgba(255,79,150,.18),",
        "inset 0 1px 0 rgba(255,255,255,.08);overflow-wrap:anywhere}",
        ".pc-tarot-chip[data-tone=\"notice\"]{border-color:rgba(255,176,214,.45);}",
        ".pc-tarot-chip__text{display:block;}"
      ].join("");

      const isObject = value => !!value && typeof value === "object" && !Array.isArray(value);
      const clone = value => SHARED.clone(value);
      const labelFor = controlId => SHARED.CONTROL_LABELS[controlId] || String(controlId || "Control");

      function truncate(value, max) {
        const text = String(value == null ? "" : value).trim();
        return text.length > max ? text.slice(0, max) : text;
      }

      function setTimer(fn, ms) {
        if (typeof ROOT.setTimeout === "function") return ROOT.setTimeout(fn, Math.max(0, ms));
        if (typeof setTimeout === "function") return setTimeout(fn, Math.max(0, ms));
        return null;
      }
      function clearTimer(id) {
        if (id == null) return;
        try {
          if (typeof ROOT.clearTimeout === "function") ROOT.clearTimeout(id);
          else if (typeof clearTimeout === "function") clearTimeout(id);
        } catch {}
      }
      function setTicker(fn, ms) {
        if (typeof ROOT.setInterval === "function") return ROOT.setInterval(fn, ms);
        if (typeof setInterval === "function") return setInterval(fn, ms);
        return null;
      }
      function clearTicker(id) {
        if (id == null) return;
        try {
          if (typeof ROOT.clearInterval === "function") ROOT.clearInterval(id);
          else if (typeof clearInterval === "function") clearInterval(id);
        } catch {}
      }

      let closed = false;
      let session = null;
      let overlay = null;
      let expiryTimer = null;
      let tickInterval = null;
      let noticeTimer = null;
      let visibilityHandler = null;
      let chip = null;
      let chipText = null;
      let chipStyle = null;

      function controlStore() {
        const store = ROOT.PuppetClientAccountStore || null;
        if (!store || typeof store.getImposedControl !== "function" ||
            typeof store.saveImposedControl !== "function") return null;
        return String(store.memberNumber) === String(Puppet.id) ? store : null;
      }

      function replaceControlPayload(context, payload) {
        const target = context && context.controlPayload;
        if (!target || typeof target !== "object") return;
        for (const key of Object.keys(target)) delete target[key];
        Object.assign(target, clone(payload));
      }

      function baselineFromRecord(record, relationshipId) {
        if (!record || record.relationshipId !== relationshipId) {
          return { existed: false, enabled: false, payload: null };
        }
        return {
          existed: true,
          enabled: record.enabled === true,
          payload: isObject(record.payload) ? clone(record.payload) : {}
        };
      }

      function applyOrder(controls) {
        return controls.slice().sort((left, right) => {
          const leftIndex = SHARED.CONTROL_ORDER.indexOf(left.controlId);
          const rightIndex = SHARED.CONTROL_ORDER.indexOf(right.controlId);
          return (leftIndex < 0 ? 999 : leftIndex) - (rightIndex < 0 ? 999 : rightIndex);
        });
      }

      // ---- Presence -------------------------------------------------------

      function publicPresence() {
        const current = session;
        if (!current) return null;
        const revision = Number.isSafeInteger(current.controlRevision) ? current.controlRevision : undefined;
        const base = {
          phase: current.phase,
          sessionId: current.sessionId,
          difficulty: current.difficulty,
          cardCount: current.cardCount,
          revision
        };
        if (current.phase === "active") {
          base.selectedCardId = current.selectedCardId;
          base.selectedTitle = current.selectedCard ? current.selectedCard.title : null;
          base.startedAt = current.startedAt;
          base.deadlineAt = current.deadlineAt;
          base.durationMs = current.durationMs;
        } else if (current.phase === "selecting" || current.phase === "applying") {
          base.selectedCardId = current.selectedCardId || null;
        } else if (TERMINAL.has(current.phase)) {
          const summary = current.endedSummary || {};
          const phase = summary.phase || current.phase;
          base.phase = phase;
          base.outcome = summary.outcome || phase;
          base.selectedCardId = summary.selectedCardId || current.selectedCardId || null;
          base.selectedTitle = summary.selectedTitle || (current.selectedCard ? current.selectedCard.title : null);
          base.durationMs = summary.durationMs || current.durationMs || null;
          base.startedAt = summary.startedAt || current.startedAt || null;
          base.deadlineAt = summary.deadlineAt || current.deadlineAt || null;
          base.endedAt = summary.endedAt || null;
          base.restoredCount = Array.isArray(summary.restored) ? summary.restored.length : 0;
          base.skippedCount = Array.isArray(summary.skipped) ? summary.skipped.length : 0;
          base.restoreFailureCount = Array.isArray(summary.restoreFailures) ? summary.restoreFailures.length : 0;
        }
        for (const key of Object.keys(base)) {
          if (base[key] === undefined) delete base[key];
        }
        return base;
      }

      function announceSession(current) {
        if (closed || !current || !current.puppeteerId) return;
        try {
          if (typeof Puppet.announce === "function") Puppet.announce({}, current.puppeteerId);
        } catch {}
      }

      // ---- Active status chip --------------------------------------------

      function documentRef() {
        return ROOT.document || (typeof document !== "undefined" ? document : null);
      }

      function ensureChip() {
        const doc = documentRef();
        if (!doc || typeof doc.createElement !== "function") return null;
        if (chip && chip.parentNode) return chip;
        const host = doc.body || doc.documentElement;
        if (!host || typeof host.appendChild !== "function") return null;
        if (!chipStyle) {
          chipStyle = doc.createElement("style");
          chipStyle.id = STYLE_ID;
          chipStyle.textContent = CHIP_CSS;
          const styleHost = doc.head || host;
          if (styleHost && typeof styleHost.appendChild === "function") styleHost.appendChild(chipStyle);
        }
        chip = doc.createElement("div");
        chip.id = "pc-tarot-chip";
        chip.className = "pc-tarot-chip";
        chip.setAttribute("role", "status");
        chip.setAttribute("aria-live", "polite");
        chip.setAttribute("aria-atomic", "true");
        if (chip.dataset) chip.dataset.tone = "active";
        chipText = doc.createElement("span");
        chipText.className = "pc-tarot-chip__text";
        if (typeof chip.appendChild === "function") chip.appendChild(chipText);
        host.appendChild(chip);
        return chip;
      }

      function destroyChip() {
        if (chip) {
          try {
            if (chip.parentNode && typeof chip.parentNode.removeChild === "function") chip.parentNode.removeChild(chip);
            else if (typeof chip.remove === "function") chip.remove();
          } catch {}
        }
        if (chipStyle) {
          try {
            if (chipStyle.parentNode && typeof chipStyle.parentNode.removeChild === "function") chipStyle.parentNode.removeChild(chipStyle);
            else if (typeof chipStyle.remove === "function") chipStyle.remove();
          } catch {}
        }
        chip = null;
        chipText = null;
        chipStyle = null;
      }

      function updateActiveChip(current) {
        if (!chipText || !current || current.phase !== "active") return;
        if (chip && chip.dataset) chip.dataset.tone = "active";
        const remaining = Math.max(0, current.deadlineAt - Date.now());
        chipText.textContent = "Tarot Cards — " + SHARED.formatCountdown(remaining) + " remaining";
      }

      function showNoticeChip(text, durationMs) {
        if (noticeTimer != null) {
          clearTimer(noticeTimer);
          noticeTimer = null;
        }
        const node = ensureChip();
        if (!node || !chipText) return;
        if (node.dataset) node.dataset.tone = "notice";
        chipText.textContent = text;
        noticeTimer = setTimer(() => {
          noticeTimer = null;
          if (!session || !["awaiting-selection", "selecting", "applying", "active", "ending"].includes(session.phase)) {
            destroyChip();
          }
        }, durationMs);
      }

      // ---- Timer helpers --------------------------------------------------

      function clearExpiryTimer() {
        if (expiryTimer != null) {
          clearTimer(expiryTimer);
          expiryTimer = null;
        }
      }
      function clearTickTicker() {
        if (tickInterval != null) {
          clearTicker(tickInterval);
          tickInterval = null;
        }
      }
      function removeVisibilityListener() {
        if (!visibilityHandler) return;
        const doc = documentRef();
        try {
          if (doc && typeof doc.removeEventListener === "function") {
            doc.removeEventListener("visibilitychange", visibilityHandler);
          }
        } catch {}
        visibilityHandler = null;
      }
      function addVisibilityListener() {
        const doc = documentRef();
        if (!doc || typeof doc.addEventListener !== "function" || visibilityHandler) return;
        visibilityHandler = () => {
          if (closed) return;
          if (session && session.phase === "active" && Date.now() >= session.deadlineAt) {
            void expireActiveSession(session);
          }
        };
        try { doc.addEventListener("visibilitychange", visibilityHandler); } catch {}
      }
      function stopActiveTimers() {
        clearExpiryTimer();
        clearTickTicker();
        removeVisibilityListener();
      }
      function clearAllTimers() {
        stopActiveTimers();
        if (noticeTimer != null) {
          clearTimer(noticeTimer);
          noticeTimer = null;
        }
      }

      function safeExpire(current) {
        Promise.resolve(expireActiveSession(current)).catch(error => {
          console.warn("[Puppet Client Tarot Cards] Expiry failed.", error);
        });
      }

      function scheduleActiveTimers(current) {
        clearExpiryTimer();
        clearTickTicker();
        const remaining = current.deadlineAt - Date.now();
        if (remaining <= 0) {
          safeExpire(current);
          return;
        }
        expiryTimer = setTimer(() => {
          expiryTimer = null;
          if (closed || session !== current || current.phase !== "active") return;
          const left = current.deadlineAt - Date.now();
          if (left <= 0) safeExpire(current);
          else scheduleActiveTimers(current);
        }, remaining);
        tickInterval = setTicker(() => {
          if (closed || session !== current || current.phase !== "active") return;
          updateActiveChip(current);
          if (current.deadlineAt - Date.now() <= 0) safeExpire(current);
        }, 1000);
        addVisibilityListener();
      }

      function scheduleOfferExpiry(current, delayMs) {
        clearExpiryTimer();
        expiryTimer = setTimer(() => {
          expiryTimer = null;
          if (closed || session !== current || current.phase !== "awaiting-selection") return;
          Promise.resolve(expireOffer(current)).catch(error => {
            console.warn("[Puppet Client Tarot Cards] Offer expiry failed.", error);
          });
        }, Math.max(0, delayMs));
      }

      // ---- Overlay helpers ------------------------------------------------

      function mountOverlay(current) {
        if (!OVERLAY || typeof OVERLAY.mount !== "function") return null;
        let controller = null;
        try {
          controller = OVERLAY.mount({
            overlay: { difficulty: current.difficulty, cards: clone(current.cards) },
            onSelect: cardId => selectCard(current, cardId),
            onClosed: () => { if (overlay === controller) overlay = null; }
          });
        } catch (error) {
          console.warn("[Puppet Client Tarot Cards] Overlay could not be mounted.", error);
          return null;
        }
        if (controller) overlay = controller;
        return controller;
      }

      function dismissOverlay(showExpired, message) {
        const controller = overlay;
        overlay = null;
        if (!controller) return;
        try {
          if (showExpired && typeof controller.showExpired === "function") controller.showExpired(message);
          else if (typeof controller.close === "function") controller.close();
        } catch {}
      }

      function resetRuntimeUi() {
        clearAllTimers();
        dismissOverlay(false);
        destroyChip();
        removeVisibilityListener();
      }

      // ---- Persistence ----------------------------------------------------

      function writeTarotRecord(current, options) {
        const store = controlStore();
        const Controls = ROOT.PuppetClientControls;
        if (!store || !Controls || typeof Controls.createRecord !== "function") {
          return { ok: false, error: "The account control store is unavailable." };
        }
        const existing = store.getImposedControl(current.puppeteerId, CONTROL_ID);
        if (!existing || existing.relationshipId !== current.relationshipId ||
            existing.revision !== current.controlRevision) {
          return { ok: false, stale: true, error: "The Tarot Card record is no longer current." };
        }
        const existingPayload = isObject(existing.payload) ? existing.payload : {};
        if (existingPayload.sessionId && existingPayload.sessionId !== current.sessionId) {
          return { ok: false, stale: true, error: "A newer Tarot Card session replaced this one." };
        }
        if (options.expectedPhase && existingPayload.phase !== options.expectedPhase) {
          return { ok: false, stale: true, error: "The Tarot Card record is no longer in the expected state." };
        }
        if (options.expectedEnabled !== undefined && (existing.enabled === true) !== options.expectedEnabled) {
          return { ok: false, stale: true, error: "The Tarot Card record is no longer in the expected state." };
        }
        const nextRevision = existing.revision + 1;
        const nowMs = Date.now();
        const operationId = ("tarot-" + current.sessionId + "-" + options.label + "-r" + nextRevision).slice(0, 200);
        try {
          const record = Controls.createRecord({
            controlId: CONTROL_ID,
            enabled: options.enabled === true,
            puppetAccountId: String(Puppet.id),
            puppeteerAccountId: current.puppeteerId,
            relationshipId: existing.relationshipId,
            revision: nextRevision,
            updatedAt: nowMs,
            updatedBy: current.puppeteerId,
            source: "puppeteer",
            status: options.enabled === true ? "active" : "disabled",
            payload: clone(options.payload),
            applied: options.enabled === true,
            appliedAt: options.enabled === true ? nowMs : null,
            lastError: null,
            operationId
          });
          const historyEntry = {
            id: ("hist-" + operationId).slice(0, 200),
            ts: nowMs,
            controlId: CONTROL_ID,
            puppet: String(Puppet.id),
            puppeteer: current.puppeteerId,
            relationshipId: existing.relationshipId,
            revision: nextRevision,
            enabled: record.enabled,
            action: options.enabled === true ? "set" : "clear",
            status: record.status,
            operationId
          };
          let saved;
          if (typeof store.saveImposedControlWithHistory === "function") {
            saved = store.saveImposedControlWithHistory(record, historyEntry);
          } else {
            saved = store.saveImposedControl(record);
            try { if (typeof store.appendControlHistory === "function") store.appendControlHistory(historyEntry); } catch {}
          }
          return { ok: true, record: saved || record };
        } catch (error) {
          return { ok: false, error: truncate(error && error.message ? error.message : error, 240) };
        }
      }

      // ---- Payload builders -----------------------------------------------

      function buildAwaitingPayload(current) {
        return {
          phase: "awaiting-selection",
          sessionId: current.sessionId,
          difficulty: current.difficulty,
          cardCount: current.cardCount,
          minMinutes: current.minMinutes,
          maxMinutes: current.maxMinutes,
          cards: clone(current.cards),
          createdAt: current.createdAt,
          offerExpiresAt: current.offerExpiresAt
        };
      }

      function buildActivePayload(current, card, applied, failures, startedAt, deadlineAt) {
        return {
          phase: "active",
          sessionId: current.sessionId,
          difficulty: current.difficulty,
          cardCount: current.cardCount,
          minMinutes: current.minMinutes,
          maxMinutes: current.maxMinutes,
          selectedCardId: card.id,
          selectedCard: clone(card),
          startedAt,
          deadlineAt,
          durationMs: card.durationMs,
          applied: clone(applied),
          baselines: clone(current.baselines),
          failures: clone(failures),
          createdAt: current.createdAt,
          offerExpiresAt: current.offerExpiresAt
        };
      }

      function buildSummary(current, outcome, restored, skipped, restoreFailures) {
        return {
          phase: outcome,
          outcome,
          sessionId: current.sessionId,
          selectedCardId: current.selectedCardId || null,
          selectedTitle: current.selectedCard && current.selectedCard.title ? current.selectedCard.title : null,
          difficulty: current.difficulty,
          cardCount: current.cardCount,
          minMinutes: current.minMinutes,
          maxMinutes: current.maxMinutes,
          durationMs: current.durationMs || null,
          startedAt: current.startedAt || null,
          deadlineAt: current.deadlineAt || null,
          endedAt: Date.now(),
          restored: clone(Array.isArray(restored) ? restored : []),
          skipped: clone(Array.isArray(skipped) ? skipped : []),
          restoreFailures: clone(Array.isArray(restoreFailures) ? restoreFailures : []),
          failures: clone(Array.isArray(current.failures) ? current.failures : [])
        };
      }

      function publicOfferSummary(current) {
        return {
          ok: true,
          phase: current.phase,
          sessionId: current.sessionId,
          difficulty: current.difficulty,
          cardCount: current.cardCount,
          minMinutes: current.minMinutes,
          maxMinutes: current.maxMinutes,
          offerExpiresAt: current.offerExpiresAt
        };
      }

      // ---- Restoration ----------------------------------------------------

      async function restoreOwnedControls(current) {
        const restored = [];
        const skipped = [];
        const restoreFailures = [];
        const store = controlStore();
        const applied = Array.isArray(current.applied) ? current.applied.slice().reverse() : [];
        for (const entry of applied) {
          const controlId = entry.controlId;
          if (!store) {
            restoreFailures.push({ controlId, message: "The account store is unavailable." });
            continue;
          }
          const live = store.getImposedControl(current.puppeteerId, controlId);
          if (!SHARED.appliedRecordMatches(entry, live, current.relationshipId)) {
            skipped.push({ controlId, reason: "changed" });
            continue;
          }
          const baseline = isObject(current.baselines) ? current.baselines[controlId] : null;
          if (!SHARED.validateBaseline(baseline)) {
            restoreFailures.push({ controlId, message: "No saved baseline was available." });
            continue;
          }
          const info = typeof Puppet.getControlInfo === "function" ? Puppet.getControlInfo(controlId) : null;
          let action = "set";
          let payload = {};
          if (baseline.existed && baseline.enabled === true && isObject(baseline.payload) && Object.keys(baseline.payload).length > 0) {
            action = "set";
            payload = clone(baseline.payload);
          } else if (info && info.hasClear) {
            action = "clear";
            payload = {};
          } else if (info && info.hasSet && isObject(info.defaultPayload)) {
            action = "set";
            payload = clone(info.defaultPayload);
          } else {
            restoreFailures.push({ controlId, message: "No restore path is available for this control." });
            continue;
          }
          const nextRevision = live.revision + 1;
          const operationId = ("tarot-" + current.sessionId + "-" + controlId + "-restore-r" + nextRevision).slice(0, 200);
          const requestId = ("tarot-" + current.sessionId + "-restore-" + controlId).slice(0, 200);
          let result;
          try {
            result = await Puppet.applyControlLocally({
              controlId,
              action,
              payload,
              puppeteerId: current.puppeteerId,
              operationId,
              requestId,
              isRestore: true
            });
          } catch (error) {
            result = { ok: false, error: { message: error && error.message ? error.message : String(error) } };
          }
          if (result && result.ok) restored.push(controlId);
          else restoreFailures.push({
            controlId,
            message: truncate(result && result.error && result.error.message ? result.error.message : "Restore failed.", 240)
          });
        }
        return { restored, skipped, restoreFailures };
      }

      function finishTerminalUi(current, summary) {
        clearAllTimers();
        dismissOverlay(false);
        const skippedCount = Array.isArray(summary.skipped) ? summary.skipped.length : 0;
        const failureCount = Array.isArray(summary.restoreFailures) ? summary.restoreFailures.length : 0;
        if (skippedCount || failureCount) {
          const parts = [];
          if (skippedCount) parts.push(skippedCount + " adjusted kept");
          if (failureCount) parts.push(failureCount + " restore issue" + (failureCount === 1 ? "" : "s"));
          const heading = summary.outcome === "expired" ? "Tarot Card expired" :
            (summary.outcome === "failed" ? "Tarot Card failed" : "Tarot Card ended");
          showNoticeChip(heading + " · " + parts.join(" · "), 5000);
        } else if (summary.outcome === "expired") {
          showNoticeChip("Tarot Card expired", 4000);
        } else {
          destroyChip();
        }
        Puppet.setControlApplied?.(CONTROL_ID, false);
      }

      // ---- Active runtime -------------------------------------------------

      function startActiveRuntime(current) {
        if (noticeTimer != null) {
          clearTimer(noticeTimer);
          noticeTimer = null;
        }
        ensureChip();
        updateActiveChip(current);
        scheduleActiveTimers(current);
        Puppet.setControlApplied?.(CONTROL_ID, true);
        announceSession(current);
      }

      async function finishActiveSession(current, outcome, context) {
        if (current.phase !== "active" && current.phase !== "ending") {
          return current.endedSummary || buildSummary(current, outcome, [], [], []);
        }
        current.phase = "ending";
        clearAllTimers();
        let task = current.endingPromise;
        if (!task) {
          task = (async () => {
            const restoreResult = await restoreOwnedControls(current);
            current.restoreResult = restoreResult;
            const summary = buildSummary(
              current, outcome,
              restoreResult.restored, restoreResult.skipped, restoreResult.restoreFailures
            );
            current.phase = outcome;
            current.endedSummary = summary;
            finishTerminalUi(current, summary);
            announceSession(current);
            return summary;
          })();
          current.endingPromise = task;
        }
        let summary;
        try {
          summary = await task;
        } finally {
          if (current.endingPromise === task) current.endingPromise = null;
        }
        if (!summary) summary = current.endedSummary || buildSummary(current, outcome, [], [], []);
        if (context) {
          if (Number.isSafeInteger(context.controlRevision)) current.controlRevision = context.controlRevision;
          replaceControlPayload(context, summary);
          context.markControlInactive?.("tarot-" + (summary.outcome || outcome));
        }
        return summary;
      }

      async function expireActiveSession(current) {
        if (closed || !current || session !== current || current.phase !== "active") {
          return current && current.endedSummary ? current.endedSummary : null;
        }
        current.phase = "ending";
        const task = (async () => {
          clearAllTimers();
          const restoreResult = await restoreOwnedControls(current);
          current.restoreResult = restoreResult;
          const summary = buildSummary(
            current, "expired",
            restoreResult.restored, restoreResult.skipped, restoreResult.restoreFailures
          );
          current.phase = "expired";
          current.endedSummary = summary;
          // A Puppeteer END command that arrived while restoration was running
          // owns the tombstone persistence through Puppet-Core.
          if (!current.endRequested && !current.resetWithoutRestore) {
            const persisted = writeTarotRecord(current, {
              payload: summary,
              enabled: false,
              label: "expired",
              expectedEnabled: true
            });
            if (persisted.ok) current.controlRevision = persisted.record.revision;
            else if (!persisted.stale) {
              console.warn("[Puppet Client Tarot Cards] Expiry state could not be saved.", persisted.error);
            }
          }
          finishTerminalUi(current, summary);
          announceSession(current);
          return summary;
        })();
        current.endingPromise = task;
        try {
          return await task;
        } finally {
          if (current.endingPromise === task) current.endingPromise = null;
        }
      }

      function isPuppeteerAuthorized(puppeteerId) {
        if (typeof Puppet.isPuppeteerAuthorized !== "function") return false;
        try { return Puppet.isPuppeteerAuthorized(puppeteerId) === true; }
        catch { return false; }
      }

      async function rejectUnauthorizedOffer(current, message) {
        current.phase = "ending";
        clearAllTimers();
        dismissOverlay(false);
        const summary = buildSummary(current, "failed", [], [], []);
        summary.failures = [{ controlId: CONTROL_ID, message }];
        current.phase = "failed";
        current.endedSummary = summary;
        const persisted = writeTarotRecord(current, {
          payload: summary,
          enabled: false,
          label: "unauthorized",
          expectedEnabled: true,
          expectedPhase: "awaiting-selection"
        });
        if (persisted.ok) current.controlRevision = persisted.record.revision;
        finishTerminalUi(current, summary);
        return summary;
      }

      async function expireOffer(current) {
        if (closed || !current || session !== current || current.phase !== "awaiting-selection") return null;
        current.phase = "ending";
        clearAllTimers();
        dismissOverlay(false);
        const summary = buildSummary(current, "expired", [], [], []);
        current.phase = "expired";
        current.endedSummary = summary;
        const persisted = writeTarotRecord(current, {
          payload: summary,
          enabled: false,
          label: "offer-expired",
          expectedEnabled: true,
          expectedPhase: "awaiting-selection"
        });
        if (persisted.ok) current.controlRevision = persisted.record.revision;
        finishTerminalUi(current, summary);
        announceSession(current);
        return summary;
      }

      // ---- Selection and application --------------------------------------

      async function applySelectedCard(current, card) {
        current.phase = "applying";
        announceSession(current);
        const store = controlStore();
        const ordered = applyOrder(card.controls);
        const baselines = {};
        for (const entry of ordered) {
          const record = store ? store.getImposedControl(current.puppeteerId, entry.controlId) : null;
          baselines[entry.controlId] = baselineFromRecord(record, current.relationshipId);
        }
        current.baselines = baselines;
        const applied = [];
        const failures = [];

        for (const entry of ordered) {
          if (current.aborted || current.resetWithoutRestore || session !== current) break;
          const info = typeof Puppet.getControlInfo === "function" ? Puppet.getControlInfo(entry.controlId) : null;
          if (!info || !info.hasSet) {
            failures.push({ controlId: entry.controlId, message: "No executor is available for this control." });
            continue;
          }
          const storeNow = controlStore();
          const live = storeNow ? storeNow.getImposedControl(current.puppeteerId, entry.controlId) : null;
          const expectedRevision = live && live.relationshipId === current.relationshipId ? live.revision + 1 : 1;
          const operationId = ("tarot-" + current.sessionId + "-" + entry.controlId + "-apply-r" + expectedRevision).slice(0, 200);
          const requestId = ("tarot-" + current.sessionId + "-" + entry.controlId).slice(0, 200);
          let result;
          try {
            result = await Puppet.applyControlLocally({
              controlId: entry.controlId,
              action: "set",
              payload: clone(entry.payload),
              puppeteerId: current.puppeteerId,
              operationId,
              requestId
            });
          } catch (error) {
            result = { ok: false, error: { message: error && error.message ? error.message : String(error) } };
          }
          if (current.resetWithoutRestore || session !== current) break;
          if (!result || !result.ok) {
            failures.push({
              controlId: entry.controlId,
              message: truncate(result && result.error && result.error.message ? result.error.message : "Control could not be applied.", 240)
            });
            continue;
          }
          applied.push({
            controlId: entry.controlId,
            payload: clone(entry.payload),
            revision: result.record.revision,
            operationId: result.record.operationId
          });
        }

        if (current.resetWithoutRestore || session !== current) {
          return { ok: false, error: "The Tarot Card session was reset." };
        }

        current.applied = clone(applied);
        current.failures = clone(failures);

        if (current.aborted) {
          current.phase = "ending";
          const rollback = await restoreOwnedControls(current);
          current.restoreResult = rollback;
          const summary = buildSummary(current, "cancelled", rollback.restored, rollback.skipped, rollback.restoreFailures);
          current.phase = "cancelled";
          current.endedSummary = summary;
          clearAllTimers();
          dismissOverlay(false);
          destroyChip();
          Puppet.setControlApplied?.(CONTROL_ID, false);
          announceSession(current);
          return { ok: false, error: "The Tarot Card offer was cancelled." };
        }

        if (!isPuppeteerAuthorized(current.puppeteerId)) {
          const message = "The Puppeteer is no longer authorized to apply this card.";
          const rollback = await restoreOwnedControls(current);
          current.restoreResult = rollback;
          if (current.resetWithoutRestore || session !== current) {
            return { ok: false, error: "The Tarot Card session was reset." };
          }
          current.phase = "failed";
          const summary = buildSummary(
            current, "failed",
            rollback.restored, rollback.skipped, rollback.restoreFailures
          );
          summary.failures = clone(current.failures);
          summary.failures.push({ controlId: CONTROL_ID, message });
          current.endedSummary = summary;
          const persisted = writeTarotRecord(current, {
            payload: summary,
            enabled: false,
            label: "failed",
            expectedEnabled: true,
            expectedPhase: "awaiting-selection"
          });
          if (persisted.ok) current.controlRevision = persisted.record.revision;
          clearAllTimers();
          Puppet.setControlApplied?.(CONTROL_ID, false);
          showNoticeChip("Tarot Card failed — applied settings were rolled back", 4800);
          announceSession(current);
          return {
            ok: false,
            error: message,
            failures: summary.failures.map(item => labelFor(item.controlId) + " — " + item.message)
          };
        }

        const failApplication = async (message) => {
          current.phase = "failed";
          const summary = buildSummary(current, "failed", [], [], []);
          current.endedSummary = summary;
          const persisted = writeTarotRecord(current, {
            payload: summary,
            enabled: false,
            label: "failed",
            expectedEnabled: true,
            expectedPhase: "awaiting-selection"
          });
          if (persisted.ok) current.controlRevision = persisted.record.revision;
          clearAllTimers();
          Puppet.setControlApplied?.(CONTROL_ID, false);
          showNoticeChip("Tarot Card failed — no settings were applied", 4200);
          announceSession(current);
          return {
            ok: false,
            error: message,
            failures: failures.map(item => labelFor(item.controlId) + " — " + item.message)
          };
        };

        if (applied.length === 0) {
          return await failApplication("No settings could be applied.");
        }

        const startedAt = Date.now();
        const deadlineAt = startedAt + card.durationMs;
        const activePayload = buildActivePayload(current, card, applied, failures, startedAt, deadlineAt);
        current.selectedCardId = card.id;
        current.selectedCard = clone(card);
        current.durationMs = card.durationMs;
        current.applied = clone(applied);
        current.failures = clone(failures);
        current.startedAt = startedAt;
        current.deadlineAt = deadlineAt;

        const activeCheck = SHARED.validateActivePayload(activePayload);
        if (!activeCheck.ok) {
          const rollback = await restoreOwnedControls(current);
          current.restoreResult = rollback;
          const summary = buildSummary(current, "failed", rollback.restored, rollback.skipped, rollback.restoreFailures);
          summary.failures = clone(current.failures);
          summary.failures.push({ controlId: CONTROL_ID, message: "The active Tarot Card state was invalid; applied settings were rolled back." });
          current.phase = "failed";
          current.endedSummary = summary;
          const persisted = writeTarotRecord(current, {
            payload: summary, enabled: false, label: "failed",
            expectedEnabled: true, expectedPhase: "awaiting-selection"
          });
          if (persisted.ok) current.controlRevision = persisted.record.revision;
          clearAllTimers();
          finishTerminalUi(current, summary);
          announceSession(current);
          return { ok: false, error: "The active Tarot Card state was invalid; applied settings were rolled back." };
        }

        const persisted = writeTarotRecord(current, {
          payload: activePayload,
          enabled: true,
          label: "active",
          expectedEnabled: true,
          expectedPhase: "awaiting-selection"
        });
        if (!persisted.ok) {
          const rollback = await restoreOwnedControls(current);
          current.restoreResult = rollback;
          current.phase = "failed";
          const summary = buildSummary(current, "failed", rollback.restored, rollback.skipped, rollback.restoreFailures);
          summary.failures = clone(current.failures);
          summary.failures.push({ controlId: CONTROL_ID, message: "The active Tarot Card could not be saved; applied settings were rolled back." });
          current.endedSummary = summary;
          const failedPersist = writeTarotRecord(current, {
            payload: summary, enabled: false, label: "failed",
            expectedEnabled: true, expectedPhase: "awaiting-selection"
          });
          if (failedPersist.ok) current.controlRevision = failedPersist.record.revision;
          clearAllTimers();
          showNoticeChip("Tarot Card failed — applied settings were rolled back", 4800);
          announceSession(current);
          return { ok: false, error: "The active Tarot Card could not be saved; applied settings were rolled back." };
        }

        current.controlRevision = persisted.record.revision;
        current.operationId = persisted.record.operationId;
        current.phase = "active";
        startActiveRuntime(current);
        return {
          ok: true,
          failures: failures.map(item => labelFor(item.controlId) + " — " + item.message)
        };
      }

      function selectCard(current, cardId) {
        if (closed) return Promise.resolve({ ok: false, error: "Tarot Cards is unavailable." });
        if (!current || session !== current) {
          return Promise.resolve({ ok: false, expired: true, error: "This offer has expired." });
        }
        if (current.phase === "awaiting-selection" && Date.now() >= current.offerExpiresAt) {
          return Promise.resolve(expireOffer(current)).then(() => ({
            ok: false, expired: true, error: "This offer has expired."
          }));
        }
        if (current.phase !== "awaiting-selection") {
          if (TERMINAL.has(current.phase)) {
            return Promise.resolve({ ok: false, expired: true, error: "This offer has expired." });
          }
          return Promise.resolve({ ok: false, error: "A card has already been selected." });
        }
        const card = current.cards.find(item => item.id === cardId);
        if (!card) return Promise.resolve({ ok: false, error: "That card is not part of this Tarot offer." });
        const cardCheck = SHARED.validateCard(card, {
          minMinutes: current.minMinutes,
          maxMinutes: current.maxMinutes
        });
        if (!cardCheck.ok) return Promise.resolve({ ok: false, error: "The selected card is invalid." });
        if (!isPuppeteerAuthorized(current.puppeteerId)) {
          const message = "The Puppeteer is no longer authorized to apply this card.";
          return Promise.resolve(rejectUnauthorizedOffer(current, message)).then(() => ({
            ok: false, expired: true, error: message
          }));
        }
        const store = controlStore();
        if (!store) return Promise.resolve({ ok: false, error: "The account store is unavailable." });
        const existing = store.getImposedControl(current.puppeteerId, CONTROL_ID);
        if (!existing || existing.enabled !== true || !isObject(existing.payload) ||
            existing.payload.sessionId !== current.sessionId ||
            existing.payload.phase !== "awaiting-selection" ||
            existing.revision !== current.controlRevision) {
          current.phase = "expired";
          current.endedSummary = buildSummary(current, "expired", [], [], []);
          clearAllTimers();
          dismissOverlay(false);
          announceSession(current);
          return Promise.resolve({ ok: false, expired: true, error: "This offer is no longer active." });
        }
        clearExpiryTimer();
        current.phase = "selecting";
        current.selectedCardId = card.id;
        current.selectedCard = clone(card);
        current.durationMs = card.durationMs;
        announceSession(current);
        const task = applySelectedCard(current, card);
        current.applyPromise = task;
        return task;
      }

      // ---- Command handlers -----------------------------------------------

      function validateAwaitingPayload(payload) {
        if (!isObject(payload) || payload.phase !== "awaiting-selection") return null;
        const keys = ["phase", "sessionId", "difficulty", "cardCount", "minMinutes", "maxMinutes", "cards", "createdAt", "offerExpiresAt"];
        const found = Object.keys(payload);
        if (found.length !== keys.length || keys.some(key => !Object.prototype.hasOwnProperty.call(payload, key))) return null;
        const base = SHARED.validateOfferPayload({
          phase: "offer",
          sessionId: payload.sessionId,
          difficulty: payload.difficulty,
          cardCount: payload.cardCount,
          minMinutes: payload.minMinutes,
          maxMinutes: payload.maxMinutes,
          cards: payload.cards
        });
        if (!base.ok) return null;
        if (!Number.isSafeInteger(payload.createdAt) || !Number.isSafeInteger(payload.offerExpiresAt) ||
            payload.offerExpiresAt <= payload.createdAt) return null;
        return {
          sessionId: payload.sessionId,
          difficulty: payload.difficulty,
          cardCount: payload.cardCount,
          minMinutes: payload.minMinutes,
          maxMinutes: payload.maxMinutes,
          cards: base.offer.cards,
          createdAt: payload.createdAt,
          offerExpiresAt: payload.offerExpiresAt
        };
      }

      function failClosedRestore(context, message) {
        resetRuntimeUi();
        const previous = session;
        const summary = {
          phase: "failed",
          outcome: "failed",
          sessionId: previous && previous.sessionId ? previous.sessionId : "tc-invalid-00000000",
          selectedCardId: null,
          selectedTitle: null,
          difficulty: "medium",
          cardCount: 2,
          minMinutes: 1,
          maxMinutes: 2,
          durationMs: null,
          startedAt: null,
          deadlineAt: null,
          endedAt: Date.now(),
          restored: [],
          skipped: [],
          restoreFailures: [],
          failures: [{ controlId: CONTROL_ID, message: truncate(message, 240) }]
        };
        if (previous) {
          previous.phase = "failed";
          previous.endedSummary = summary;
        }
        context.markControlInactive?.("tarot-invalid");
        replaceControlPayload(context, summary);
        return summary;
      }

      async function handleRestoreStart(payload, context) {
        if (!context || !context.puppeteerId) throw new Error("A verified Puppeteer is required.");
        const puppeteerId = String(context.puppeteerId);
        const store = controlStore();
        const existing = store ? store.getImposedControl(puppeteerId, CONTROL_ID) : null;
        const relationshipId = context.relationshipId || (existing && existing.relationshipId) || null;
        const base = {
          puppeteerId,
          relationshipId,
          controlRevision: context.controlRevision,
          operationId: context.requestId || null,
          aborted: false,
          applyPromise: null,
          endedSummary: null,
          failures: [],
          applied: [],
          baselines: {}
        };

        if (isObject(payload) && payload.phase === "awaiting-selection") {
          const offer = validateAwaitingPayload(payload);
          if (!offer) return failClosedRestore(context, "The saved Tarot offer was invalid.");
          resetRuntimeUi();
          session = {
            ...base,
            ...offer,
            phase: "awaiting-selection",
            selectedCardId: null,
            selectedCard: null,
            startedAt: null,
            deadlineAt: null,
            durationMs: null
          };
          if (!isPuppeteerAuthorized(puppeteerId)) {
            const message = "The Puppeteer is no longer authorized for this Tarot offer.";
            session.phase = "failed";
            const summary = buildSummary(session, "failed", [], [], []);
            summary.failures = [{ controlId: CONTROL_ID, message }];
            session.endedSummary = summary;
            context.markControlInactive?.("tarot-unauthorized");
            replaceControlPayload(context, summary);
            Puppet.setControlApplied?.(CONTROL_ID, false);
            return summary;
          }
          const remaining = offer.offerExpiresAt - Date.now();
          if (remaining <= 0) {
            const summary = buildSummary(session, "expired", [], [], []);
            session.phase = "expired";
            session.endedSummary = summary;
            context.markControlInactive?.("tarot-offer-expired");
            replaceControlPayload(context, summary);
            announceSession(session);
            return summary;
          }
          const controller = mountOverlay(session);
          if (!controller) return failClosedRestore(context, "The Tarot Cards overlay is unavailable.");
          scheduleOfferExpiry(session, remaining);
          return publicOfferSummary(session);
        }

        if (isObject(payload) && payload.phase === "active") {
          const checked = SHARED.validateActivePayload(payload);
          if (!checked.ok) return failClosedRestore(context, "The saved Tarot Card state was invalid.");
          const active = checked.active;
          resetRuntimeUi();
          session = {
            ...base,
            sessionId: active.sessionId,
            difficulty: active.difficulty,
            cardCount: active.cardCount,
            minMinutes: active.minMinutes,
            maxMinutes: active.maxMinutes,
            cards: [clone(active.selectedCard)],
            createdAt: active.createdAt,
            offerExpiresAt: active.offerExpiresAt,
            selectedCardId: active.selectedCardId,
            selectedCard: clone(active.selectedCard),
            durationMs: active.durationMs,
            startedAt: active.startedAt,
            deadlineAt: active.deadlineAt,
            applied: clone(active.applied),
            baselines: clone(active.baselines),
            failures: clone(active.failures),
            phase: "active"
          };
          if (Date.now() >= session.deadlineAt) {
            session.phase = "ending";
            const restoreResult = await restoreOwnedControls(session);
            session.restoreResult = restoreResult;
            const summary = buildSummary(
              session, "expired",
              restoreResult.restored, restoreResult.skipped, restoreResult.restoreFailures
            );
            session.phase = "expired";
            session.endedSummary = summary;
            context.markControlInactive?.("tarot-expired");
            replaceControlPayload(context, summary);
            finishTerminalUi(session, summary);
            announceSession(session);
            return summary;
          }
          startActiveRuntime(session);
          return {
            ok: true,
            phase: "active",
            sessionId: session.sessionId,
            deadlineAt: session.deadlineAt,
            durationMs: session.durationMs
          };
        }

        return failClosedRestore(context, "The saved Tarot Card record had an unsupported state.");
      }

      async function handleOffer(offer, context) {
        if (typeof Puppet.applyControlLocally !== "function" || typeof Puppet.getControlInfo !== "function") {
          throw new Error("Tarot Cards is not supported by this Puppet client version.");
        }
        if (!OVERLAY || typeof OVERLAY.mount !== "function") {
          throw new Error("The Tarot Cards overlay is unavailable.");
        }
        for (const card of offer.cards) {
          for (const entry of card.controls) {
            const info = Puppet.getControlInfo(entry.controlId);
            if (!info || !info.hasSet) {
              throw new RangeError("This client cannot apply " + labelFor(entry.controlId) + ".");
            }
          }
        }
        const store = controlStore();
        if (!store) throw new Error("The account control store is unavailable.");
        const puppeteerId = String(context.puppeteerId);
        const existing = store.getImposedControl(puppeteerId, CONTROL_ID);
        if (session && session.puppeteerId === puppeteerId && session.sessionId === offer.sessionId) {
          if (session.phase === "awaiting-selection") {
            if (Number.isSafeInteger(context.controlRevision)) session.controlRevision = context.controlRevision;
            replaceControlPayload(context, buildAwaitingPayload(session));
            return publicOfferSummary(session);
          }
          if (TERMINAL.has(session.phase) && session.endedSummary) {
            const summary = clone(session.endedSummary);
            if (Number.isSafeInteger(context.controlRevision)) session.controlRevision = context.controlRevision;
            replaceControlPayload(context, summary);
            context.markControlInactive?.("tarot-replay");
            return summary;
          }
          if (session.phase === "active") {
            if (Number.isSafeInteger(context.controlRevision)) session.controlRevision = context.controlRevision;
            replaceControlPayload(context, buildActivePayload(
              session, session.selectedCard, session.applied, session.failures,
              session.startedAt, session.deadlineAt
            ));
            return {
              ok: true, phase: "active", sessionId: session.sessionId,
              deadlineAt: session.deadlineAt, durationMs: session.durationMs
            };
          }
        }
        if (session && ["awaiting-selection", "selecting", "applying", "active", "ending"].includes(session.phase)) {
          throw new RangeError("An active Tarot Card session already exists. End it before sending new cards.");
        }
        if (existing && isObject(existing.payload) && existing.payload.sessionId === offer.sessionId &&
            existing.enabled !== true) {
          if (TERMINAL.has(existing.payload.phase)) {
            replaceControlPayload(context, existing.payload);
            context.markControlInactive?.("tarot-replay");
            return clone(existing.payload);
          }
          throw new RangeError("This Tarot Card session is no longer active.");
        }
        if (existing && existing.enabled === true && isObject(existing.payload) &&
            existing.payload.sessionId) {
          throw new RangeError("An active Tarot Card session already exists. End it before sending new cards.");
        }
        resetRuntimeUi();
        const createdAt = Date.now();
        const offerExpiresAt = createdAt + SHARED.OFFER_TTL_MS;
        session = {
          puppeteerId,
          relationshipId: context.relationshipId || (existing && existing.relationshipId) || null,
          sessionId: offer.sessionId,
          difficulty: offer.difficulty,
          cardCount: offer.cardCount,
          minMinutes: offer.minMinutes,
          maxMinutes: offer.maxMinutes,
          cards: clone(offer.cards),
          createdAt,
          offerExpiresAt,
          controlRevision: context.controlRevision,
          operationId: context.requestId || null,
          phase: "awaiting-selection",
          selectedCardId: null,
          selectedCard: null,
          startedAt: null,
          deadlineAt: null,
          durationMs: null,
          applied: [],
          baselines: {},
          failures: [],
          aborted: false,
          applyPromise: null,
          endedSummary: null
        };
        const awaitingPayload = buildAwaitingPayload(session);
        if (JSON.stringify(awaitingPayload).length > SHARED.MAX_PAYLOAD_CHARS) {
          session = null;
          throw new RangeError("The Tarot offer exceeds the safe payload size.");
        }
        const controller = mountOverlay(session);
        if (!controller) {
          session = null;
          throw new Error("The Tarot Cards overlay could not be opened.");
        }
        replaceControlPayload(context, awaitingPayload);
        scheduleOfferExpiry(session, SHARED.OFFER_TTL_MS);
        return publicOfferSummary(session);
      }

      async function handleEnd(sessionId, context) {
        const current = session;
        if (!current || current.puppeteerId !== String(context.puppeteerId) || current.sessionId !== sessionId) {
          throw new Error("This Tarot Card session is no longer active.");
        }
        if (current.phase === "awaiting-selection") {
          current.aborted = true;
          current.phase = "ending";
          clearAllTimers();
          dismissOverlay(false);
          const summary = buildSummary(current, "cancelled", [], [], []);
          current.phase = "cancelled";
          current.endedSummary = summary;
          if (Number.isSafeInteger(context.controlRevision)) current.controlRevision = context.controlRevision;
          replaceControlPayload(context, summary);
          context.markControlInactive?.("tarot-cancelled");
          finishTerminalUi(current, summary);
          announceSession(current);
          return summary;
        }
        if (current.phase === "selecting" || current.phase === "applying") {
          current.aborted = true;
          if (current.applyPromise) {
            try { await current.applyPromise; } catch {}
          }
          if (current.phase === "active") {
            return await finishActiveSession(current, "ended", context);
          }
          if (current.resetWithoutRestore) {
            return { ok: true, phase: "cancelled", outcome: "cancelled", sessionId, restored: [], skipped: [], restoreFailures: [], failures: [] };
          }
          const summary = current.endedSummary || buildSummary(current, "cancelled", [], [], []);
          current.phase = summary.outcome || "cancelled";
          current.endedSummary = summary;
          if (Number.isSafeInteger(context.controlRevision)) current.controlRevision = context.controlRevision;
          replaceControlPayload(context, summary);
          context.markControlInactive?.("tarot-" + current.phase);
          finishTerminalUi(current, summary);
          announceSession(current);
          return summary;
        }
        if (current.phase === "active") {
          return await finishActiveSession(current, "ended", context);
        }
        if (current.phase === "ending") {
          current.endRequested = true;
          if (current.endingPromise) {
            try { await current.endingPromise; } catch {}
          }
          const summary = current.endedSummary || buildSummary(current, "ended", [], [], []);
          current.phase = summary.outcome || "expired";
          if (Number.isSafeInteger(context.controlRevision)) current.controlRevision = context.controlRevision;
          replaceControlPayload(context, summary);
          context.markControlInactive?.("tarot-" + current.phase);
          return summary;
        }
        if (TERMINAL.has(current.phase)) {
          const summary = current.endedSummary || buildSummary(current, current.phase, [], [], []);
          if (Number.isSafeInteger(context.controlRevision)) current.controlRevision = context.controlRevision;
          replaceControlPayload(context, summary);
          context.markControlInactive?.("tarot-" + current.phase);
          announceSession(current);
          return summary;
        }
        throw new Error("This Tarot Card session is no longer active.");
      }

      async function handleClear(context) {
        if (context && context.isRestore === true) {
          if (session) {
            session.aborted = true;
            session.resetWithoutRestore = true;
            session.phase = "cancelled";
            session.endedSummary = null;
          }
          resetRuntimeUi();
          Puppet.setControlApplied?.(CONTROL_ID, false);
          session = null;
          return { ok: true, cleared: true };
        }
        const current = session;
        if (!current) {
          resetRuntimeUi();
          Puppet.setControlApplied?.(CONTROL_ID, false);
          return { ok: true, cleared: true, phase: "ended", outcome: "ended", restored: [], skipped: [], restoreFailures: [], failures: [] };
        }
        if (current.phase === "selecting" || current.phase === "applying") {
          current.aborted = true;
          if (current.applyPromise) {
            try { await current.applyPromise; } catch {}
          }
        }
        if (current.phase === "active") {
          return await finishActiveSession(current, "ended", context);
        }
        if (current.phase === "ending" && current.endingPromise) {
          try { await current.endingPromise; } catch {}
        }
        if (TERMINAL.has(current.phase) || current.phase === "cancelled") {
          const summary = current.endedSummary || buildSummary(current, "cancelled", [], [], []);
          current.phase = summary.outcome || current.phase;
          current.endedSummary = summary;
          if (context && Number.isSafeInteger(context.controlRevision)) current.controlRevision = context.controlRevision;
          finishTerminalUi(current, summary);
          context?.markControlInactive?.("tarot-" + current.phase);
          announceSession(current);
          return summary;
        }
        clearAllTimers();
        dismissOverlay(false);
        const summary = buildSummary(current, "cancelled", [], [], []);
        current.phase = "cancelled";
        current.endedSummary = summary;
        if (context && Number.isSafeInteger(context.controlRevision)) current.controlRevision = context.controlRevision;
        finishTerminalUi(current, summary);
        context?.markControlInactive?.("tarot-cancelled");
        announceSession(current);
        return summary;
      }

      async function onSetCommand(payload, context) {
        if (closed) throw new Error("Tarot Cards is unavailable.");
        if (!context || !context.puppeteerId) throw new Error("A verified Puppeteer is required.");
        if (context.isRestore === true) {
          return await handleRestoreStart(payload, context);
        }
        const parsed = SHARED.validateCommandPayload(payload);
        if (!parsed.ok) throw new RangeError(parsed.errors.join(" "));
        if (parsed.kind === "offer") return await handleOffer(parsed.offer, context);
        return await handleEnd(parsed.sessionId, context);
      }

      const unregisterSet = Puppet.registerCommand("tarot-cards.set", onSetCommand, {
        controlId: CONTROL_ID,
        action: "set",
        defaultPayload: {
          phase: "ended",
          outcome: "ended",
          sessionId: "reset-00000000",
          restored: [],
          skipped: [],
          restoreFailures: [],
          failures: []
        }
      });
      const unregisterClear = Puppet.registerCommand("tarot-cards.clear", (payload, context) => handleClear(context || {}), {
        controlId: CONTROL_ID,
        action: "clear"
      });

      let stopPresence = null;
      try {
        stopPresence = Puppet.registerPresenceProvider(() => {
          const current = publicPresence();
          return current ? { tarotCards: current } : {};
        });
      } catch (error) {
        console.warn("[Puppet Client Tarot Cards] Presence provider could not be registered.", error);
      }

      return () => {
        closed = true;
        if (session) {
          session.aborted = true;
          session.resetWithoutRestore = true;
        }
        resetRuntimeUi();
        clearAllTimers();
        dismissOverlay(false);
        destroyChip();
        try { unregisterSet?.(); } catch {}
        try { unregisterClear?.(); } catch {}
        try { stopPresence?.(); } catch {}
        Puppet.setControlApplied?.(CONTROL_ID, false);
        session = null;
        overlay = null;
      };
    }
  });

  console.info("[Puppet Client Tarot Cards] Puppet executor registered.");
})();
