

/* Puppet Client Puppet Core: generic puppet, command registry and request/response handling.
 * Load before the feature executor modules. Supply a transport implementing send/subscribe.
 */
(() => {
  "use strict";

  const ROOT = typeof window !== "undefined" ? window : globalThis;
  const PROTOCOL = "PUPPET/1";
  const MESSAGE_VERSION = 1;

  function create(options = {}) {
    const puppetId = String(
      options.id || `puppet-${Math.random().toString(36).slice(2, 9)}`
    );

    const commands = new Map();
    const puppeteers = new Map();
    const presenceProviders = new Set();
    const responseCache = new Map();
    const inFlight = new Map();
    const appliedControls = new Set();

    let transport = null;
    let unsubscribe = null;
    let active = true;
    // Incremented whenever controls are reset for a relationship change. Any
    // command that started under an older epoch must not persist or reply ok.
    let controlEpoch = 0;
    const authorizePuppeteer = typeof options.authorizePuppeteer === "function"
      ? options.authorizePuppeteer : () => false;
    const Controls = ROOT.PuppetClientControls || null;

    function controlStore() {
      const candidate = ROOT.PuppetClientAccountStore || options.store || null;
      return candidate && typeof candidate.getSnapshot === "function" &&
        String(candidate.memberNumber) === puppetId ? candidate : null;
    }

    function memberNumber(value) {
      const n = Number(value);
      return Number.isSafeInteger(n) && n > 0 ? String(n) : null;
    }

    function controlError(code, message) {
      return { code, message };
    }

    function controlContext(command, feature, count = "restore", options = {}) {
      const payload = options.payload === undefined ? null : options.payload;
      return Object.freeze({
        puppeteerId: options.puppeteerId ? String(options.puppeteerId) : null,
        puppetId,
        feature: feature || "",
        command: command || "",
        requestId: String(options.requestId || count),
        metadata: {},
        isRestore: options.isRestore !== false,
        controlId: options.controlId || null,
        controlRevision: options.controlRevision === undefined ? null : options.controlRevision,
        relationshipId: options.relationshipId || null,
        controlPayload: payload,
        resetReason: options.resetReason || null,
        previousPuppeteerId: options.previousPuppeteerId
          ? String(options.previousPuppeteerId) : null,
        transactionId: options.transactionId ? String(options.transactionId) : null,
        markControlInactive: typeof options.markInactive === "function"
          ? options.markInactive : () => {},
        respond: () => false
      });
    }

    // Command metadata is immutable between register/unregister calls. Cache
    // the classification index so restore, role-swap and control routing do
    // not rescan and reclassify every registered command each time.
    let controlCommandIndex = null;
    let registeredControlIdCache = null;

    function invalidateControlCaches() {
      controlCommandIndex = null;
      registeredControlIdCache = null;
    }

    function getControlCommandIndex() {
      if (!Controls || typeof Controls.classifyCommand !== "function") return null;
      if (controlCommandIndex) return controlCommandIndex;
      const index = new Map();
      for (const [name, entry] of commands.entries()) {
        let spec = null;
        try { spec = Controls.classifyCommand(name, entry.metadata || {}); }
        catch { spec = null; }
        if (!spec) continue;
        const key = spec.controlId + "\u0000" + spec.action;
        if (!index.has(key)) {
          index.set(key, { name, handler: entry.handler, metadata: entry.metadata });
        }
      }
      controlCommandIndex = index;
      return index;
    }

    function commandForControl(controlId, action) {
      if (typeof controlId !== "string" || typeof action !== "string") return null;
      const index = getControlCommandIndex();
      if (!index) return null;
      return index.get(controlId + "\u0000" + action) || null;
    }

    function effectiveEnabled(controlId, payload, action) {
      if (Controls && typeof Controls.effectiveEnabled === "function") {
        return Controls.effectiveEnabled(controlId, payload, action);
      }
      if (action === "clear") return false;
      const data = payload && typeof payload === "object" ? payload : {};
      if (controlId === "speech-controls") return data.enabled !== false;
      if (controlId === "luck") return data.enabled === true;
      if (controlId === "blindness") return data.blurEnabled === true || data.blackoutEnabled === true;
      if (controlId === "distortion" || controlId === "tunnel-vision" ||
          controlId === "input-scrambler" || controlId === "chat-scrambler" ||
          controlId === "text-pulses") return data.enabled === true;
      if (controlId === "sedate") {
        return data.blockSelfEscape === true || data.blockTyingOthers === true ||
          data.blockCommunication === true;
      }
      if (controlId === "text-overlay") {
        return data.enabled === true ||
          (Array.isArray(data.overlays) && data.overlays.some(item => item && item.enabled === true));
      }
      if (controlId === "text-overlay-watermark") {
        return data.enabled === true;
      }
      if (controlId === "orgasm-controller") {
        return data.lockEnabled === true ||
          (!!data.timer && data.timer.enabled === true) ||
          (typeof data.permissionMode === "string" && data.permissionMode !== "none");
      }
      if (controlId === "position-controller") return data.lockEnabled === true;
      if (controlId === "puppet-size") return data.adjustmentCm !== 0 || data.lockEnabled === true;
      if (controlId === "interface-control") {
        return data.blockLeaving === true || data.blockWardrobe === true ||
          data.blockPlayerInteraction === true;
      }
      if (controlId === "perception") return data.clothing === true || data.restraints === true;
      // Type, Words and future controls are active whenever their set command
      // applies valid settings.
      return action === "set";
    }

    // Every registered control participates in a role-swap reset through the
    // same command metadata used by normal persistence. New controls need no
    // transfer-specific code: register a set/clear command with a controlId.
    function registeredControlIds() {
      if (!Controls || typeof Controls.classifyCommand !== "function") return [];
      if (!registeredControlIdCache) {
        const ids = new Set();
        for (const [name, entry] of commands.entries()) {
          let spec = null;
          try { spec = Controls.classifyCommand(name, entry.metadata || {}); }
          catch { spec = null; }
          if (spec && spec.controlId && spec.action !== "get") ids.add(spec.controlId);
        }
        registeredControlIdCache = ids;
      }
      return [...registeredControlIdCache];
    }

    function roleSwapOperationPrefix(transactionId, reason) {
      const raw = "swap-" + String(transactionId || reason || "role-swap");
      return raw.replace(/[^A-Za-z0-9._:-]/g, "-").slice(0, 80) || "swap-role-swap";
    }

    function roleSwapHistoryId(prefix, controlId) {
      return ("rswap-" + prefix + "-" + controlId)
        .replace(/[^A-Za-z0-9._:-]/g, "-").slice(0, 200);
    }

    // Compatibility fallback for minimal/mock stores without the atomic batch
    // helper from Storage. Real storage saves all tombstones in one mutation.
    function persistRoleSwapTombstonesFallback(store, previousPuppeteerId, records, options) {
      const own = memberNumber(store.memberNumber) || puppetId;
      let persisted = true;
      for (const record of Object.values(records || {})) {
        if (!record || typeof record.controlId !== "string") continue;
        if (record.enabled === false && record.status === "disabled" &&
            record.applied === false && record.payload &&
            typeof record.payload === "object" && !Array.isArray(record.payload) &&
            Object.keys(record.payload).length === 0) {
          continue;
        }
        try {
          const revision = Number(record.revision || 0) + 1;
          const operationId = (options.prefix + "-" + record.controlId + "-" + revision)
            .replace(/[^A-Za-z0-9._:-]/g, "-").slice(0, 200);
          const tombstone = {
            ...clonePayload(record),
            revision,
            enabled: false,
            status: "disabled",
            applied: false,
            appliedAt: null,
            lastError: null,
            updatedAt: options.updatedAt,
            updatedBy: own,
            source: "restore",
            payload: {},
            operationId
          };
          store.saveImposedControl(tombstone);
          if (typeof store.appendControlHistory === "function") {
            try {
              store.appendControlHistory({
                id: roleSwapHistoryId(options.prefix, record.controlId),
                ts: options.updatedAt,
                controlId: record.controlId,
                puppet: own,
                puppeteer: previousPuppeteerId,
                relationshipId: record.relationshipId,
                revision,
                enabled: false,
                action: "reset",
                status: "disabled",
                operationId
              });
            } catch (historyError) {
              console.warn("[Puppet Client] Role-swap control history could not be recorded.", historyError);
            }
          }
        } catch (error) {
          persisted = false;
          console.warn("[Puppet Client] Could not persist a role-swap control tombstone for '" + record.controlId + "'.", error);
        }
      }
      return persisted;
    }

    function persistRoleSwapTombstones(store, previousPuppeteerId, records, transactionId, reason) {
      if (!store) return false;
      const updatedAt = Date.now();
      const prefix = roleSwapOperationPrefix(transactionId, reason);
      if (typeof store.resetImposedControlsForPeer === "function") {
        try {
          store.resetImposedControlsForPeer(previousPuppeteerId, {
            operationPrefix: prefix,
            transactionId: String(transactionId || ""),
            updatedAt,
            updatedBy: puppetId,
            reason
          });
          return true;
        } catch (error) {
          console.warn("[Puppet Client] Role-swap control tombstones could not be saved atomically.", error);
        }
      }
      if (typeof store.getImposedControls === "function" &&
          typeof store.saveImposedControl === "function") {
        return persistRoleSwapTombstonesFallback(store, previousPuppeteerId, records, {
          prefix, updatedAt
        });
      }
      return !Object.keys(records || {}).length;
    }

    async function resetControlRuntime(controlId, previousRecord = null, options = {}) {
      const clear = commandForControl(controlId, "clear");
      if (previousRecord && previousRecord.enabled === true) {
        const set = commandForControl(controlId, "set");
        if (set) {
          const replayPayload = clonePayload(previousRecord.payload);
          await set.handler(replayPayload, controlContext(set.name, "", "rollback-" + previousRecord.revision, {
            ...options,
            puppeteerId: previousRecord.puppeteerAccountId,
            requestId: "rollback-" + previousRecord.revision,
            controlId: previousRecord.controlId,
            controlRevision: previousRecord.revision,
            relationshipId: previousRecord.relationshipId,
            payload: replayPayload
          }));
          return true;
        }
      }
      if (clear) {
        await clear.handler({}, controlContext(clear.name, "", "restore", {
          ...options,
          controlId: options.controlId || controlId
        }));
        return true;
      }
      const set = commandForControl(controlId, "set");
      const defaults = set && set.metadata && set.metadata.defaultPayload;
      if (set && defaults && typeof defaults === "object") {
        await set.handler(clonePayload(defaults), controlContext(set.name, "", "restore", {
          ...options,
          controlId: options.controlId || controlId
        }));
        return true;
      }
      return false;
    }

    function puppeteerIsAuthorized(memberNumber) {
      try { return authorizePuppeteer(String(memberNumber)) === true; }
      catch (error) {
        console.warn("[Puppet Client] Puppeteer authorization check failed closed.", error);
        return false;
      }
    }

    function presenceSnapshot() {
      const merged = {};
      for (const provider of [...presenceProviders]) {
        try {
          const value = provider();
          if (value && typeof value === "object" && !Array.isArray(value)) {
            Object.assign(merged, value);
          }
        } catch (error) {
          console.warn("[Puppet Client Puppet] Presence provider failed.", error);
        }
      }
      return merged;
    }

    function announcePresence(metadata, targetRaw) {
      const target = String(targetRaw ?? "");
      if (!/^[1-9][0-9]*$/.test(target)) return false;
      if (!puppeteerIsAuthorized(target)) return false;
      const extra = metadata && typeof metadata === "object" && !Array.isArray(metadata)
        ? metadata : {};
      return send({
        kind: "presence",
        to: target,
        metadata: { ...presenceSnapshot(), ...extra }
      });
    }

    function registerPresenceProvider(provider) {
      if (typeof provider !== "function") {
        throw new TypeError("Presence provider must be a function.");
      }
      presenceProviders.add(provider);
      for (const id of puppeteers.keys()) announcePresence({}, id);
      return () => presenceProviders.delete(provider);
    }

    const responseCacheSize = Math.max(
      1,
      Math.floor(Number(options.responseCacheSize) || 100)
    );

    function send(fields) {
      if (!active || !transport) return false;

      try {
        return transport.send({
          ...fields,
          protocol: PROTOCOL,
          version: MESSAGE_VERSION,
          from: puppetId,
          sentAt: Date.now()
        });
      } catch (error) {
        console.warn("[Puppet Client Puppet] Transport send failed:", error);
        return false;
      }
    }

    function trimResponseCache() {
      while (responseCache.size > responseCacheSize) {
        const oldestKey = responseCache.keys().next().value;
        responseCache.delete(oldestKey);
      }
    }

    function createResponse(request, status, result, error, extra = null) {
      return {
        protocol: PROTOCOL,
        version: MESSAGE_VERSION,
        kind: "response",
        from: puppetId,
        to: String(request.from),
        requestId: String(request.requestId),
        feature: request.feature || "",
        command: String(request.command || ""),
        status,
        result: result === undefined ? null : result,
        error: error || null,
        ...(extra && typeof extra === "object" ? extra : {})
      };
    }

    function cacheAndSend(cacheKey, reply) {
      responseCache.set(cacheKey, reply);
      trimResponseCache();
      return send(reply);
    }

    // Built-in read-only snapshot used by a returning Puppeteer to inspect the
    // authoritative imposed records for its active tether.
    commands.set("controlState.get", {
      metadata: {},
      handler: async (payload, context) => {
        const store = controlStore();
        if (!Controls || !store || typeof store.getImposedControls !== "function") {
          throw new Error("The Puppet control store is unavailable.");
        }
        const sender = memberNumber(context && context.puppeteerId);
        const relation = Controls.imposedRelationshipFor(store, sender, puppetId);
        if (!relation.ok) {
          throw new Error("Only the verified Puppeteer of an active tether can read control state.");
        }
        return {
          relationshipId: relation.relationshipId,
          puppetAccountId: puppetId,
          controls: Object.values(store.getImposedControls(sender) || {})
            .filter(record => record && record.relationshipId === relation.relationshipId)
            .map(record => ({
              controlId: record.controlId,
              enabled: record.enabled === true,
              revision: record.revision,
              status: record.status,
              payload: clonePayload(record.payload) || {},
              applied: record.applied === true,
              appliedAt: record.appliedAt || null,
              updatedAt: record.updatedAt,
              operationId: record.operationId || null
            }))
        };
      }
    });

    async function executeCommand(packet, cacheKey) {
      const sender = String(packet.from);
      const requestId = String(packet.requestId);
      const command = String(packet.command || "");
      const feature = packet.feature || "";
      const entry = commands.get(command);
      const handler = entry && entry.handler;
      const metadata = entry && entry.metadata ? entry.metadata : {};
      const puppeteer = puppeteers.get(sender);
      const startEpoch = controlEpoch;

      if (!puppeteer) return;
      if (!puppeteerIsAuthorized(sender)) {
        puppeteers.delete(sender);
        return;
      }

      let responded = false;
      let respondedStatus = null;
      let extra = null;
      let controlPlan = null;

      function respond(status, result, error, responseExtra = extra) {
        if (responded || !active) return false;
        responded = true;
        respondedStatus = status || "ok";
        const reply = createResponse(packet, status || "ok", result, error, responseExtra);
        cacheAndSend(cacheKey, reply);
        return true;
      }

      if (!handler) {
        respond("unsupported", null, {
          code: "UNKNOWN_COMMAND",
          message: `No handler is registered for '${command}'.`
        });
        return;
      }

      const spec = Controls ? Controls.classifyCommand(command, metadata) : null;
      if (spec && spec.persistent) {
        const store = controlStore();
        if (!Controls || !store || typeof store.saveImposedControl !== "function" ||
            typeof store.getImposedControl !== "function") {
          respond("error", null, controlError(
            "PERSISTENCE_UNAVAILABLE",
            "The Puppet account store is unavailable; the control change was not applied."
          ));
          return;
        }
        const relation = Controls.imposedRelationshipFor(store, sender, puppetId);
        if (!relation.ok) {
          const messages = {
            NOT_TETHERED: "Only the verified Puppeteer of an active tether can change this control.",
            WRONG_PUPPET: "This control command targets another Puppet account.",
            SEALED: "Puppeteer controls are sealed on this account.",
            DOM_BLOCKED: "The Dom Client is blocked on this account.",
            INVALID_RELATIONSHIP: "The saved tether has no valid relationship identifier."
          };
          respond("error", null, controlError(
            relation.code, messages[relation.code] || "The control relationship is not valid."
          ));
          return;
        }
        const existing = store.getImposedControl(sender, spec.controlId);
        const sameLineage = !!(existing && existing.relationshipId === relation.relationshipId);
        let incomingRevision = packet.controlRevision;
        if (incomingRevision !== undefined && incomingRevision !== null) {
          if (!Number.isSafeInteger(incomingRevision) || incomingRevision < 1) {
            respond("error", null, controlError(
              "INVALID_CONTROL_REVISION", "Control revision must be a positive integer."
            ));
            return;
          }
        } else {
          incomingRevision = null;
        }
        const revision = incomingRevision === null
          ? (sameLineage ? existing.revision + 1 : 1)
          : incomingRevision;
        const operationId = typeof packet.operationId === "string" &&
            /^[A-Za-z0-9._:-]{1,200}$/.test(packet.operationId)
          ? packet.operationId : String(requestId).slice(0, 200);
        extra = {
          controlId: spec.controlId,
          controlRevision: revision,
          relationshipId: relation.relationshipId
        };
        if (sameLineage) {
          if (revision < existing.revision) {
            respond("error", null, controlError(
              "STALE_CONTROL_REVISION",
              "This control update is older than the Puppet's saved revision and was rejected."
            ), { ...extra, controlRevision: existing.revision });
            return;
          }
          if (revision === existing.revision) {
            if (existing.operationId === operationId) {
              // Idempotent replay after a lost acknowledgement: no second apply.
              respond("ok", clonePayload(existing.payload), null, { ...extra, duplicate: true });
              return;
            }
            respond("error", null, controlError(
              "CONTROL_REVISION_CONFLICT",
              "A different control change already used this revision."
            ), { ...extra, controlRevision: existing.revision });
            return;
          }
        }
        const payload = packet.payload ?? {};
        controlPlan = {
          spec,
          relation,
          existing,
          revision,
          operationId,
          payload,
          enabled: effectiveEnabled(spec.controlId, payload, spec.action),
          store
        };
      }

      const inputPayload = controlPlan ? controlPlan.payload : (packet.payload ?? {});
      const context = Object.freeze({
        puppeteerId: sender,
        puppetId,
        feature,
        command,
        requestId,
        metadata: { ...puppeteer.metadata },
        isRestore: false,
        controlId: controlPlan ? controlPlan.spec.controlId : (spec ? spec.controlId : null),
        controlRevision: controlPlan ? controlPlan.revision : null,
        relationshipId: controlPlan ? controlPlan.relation.relationshipId : null,
        controlPayload: controlPlan ? controlPlan.payload : null,
        markControlInactive: reason => {
          if (controlPlan) controlPlan.markedInactive = String(reason || "inactive");
        },
        respond
      });

      let rollbackNeeded = false;
      try {
        const value = await handler(inputPayload, context);

        if (controlPlan) {
          if (controlPlan.markedInactive) controlPlan.enabled = false;
          let relationStillValid = true;
          try {
            const currentRelation = Controls && typeof Controls.imposedRelationshipFor === "function"
              ? Controls.imposedRelationshipFor(controlPlan.store, sender, puppetId)
              : { ok: false };
            relationStillValid = !!(currentRelation.ok &&
              currentRelation.relationshipId === controlPlan.relation.relationshipId);
          } catch { relationStillValid = false; }
          if (controlEpoch !== startEpoch || !relationStillValid) {
            // The role/relationship changed while this handler was running.
            // Never persist the stale command; leave the control in its OFF
            // reset state rather than replaying the previous record.
            try { await resetControlRuntime(controlPlan.spec.controlId, null); }
            catch (rollbackError) {
              console.error("[Puppet Client] Control cleanup after role change failed.", rollbackError);
            }
            respond("error", null, controlError(
              "ROLE_CHANGED",
              "The tether role changed before this control was saved."
            ), extra);
            return;
          }
          rollbackNeeded = true;
          const nowMs = Date.now();
          const payload = controlPlan.spec.action === "clear" ? {} : controlPlan.payload;
          const enabled = controlPlan.enabled;
          const record = Controls.createRecord({
            controlId: controlPlan.spec.controlId,
            enabled,
            puppetAccountId: puppetId,
            puppeteerAccountId: sender,
            relationshipId: controlPlan.relation.relationshipId,
            revision: controlPlan.revision,
            updatedAt: nowMs,
            updatedBy: sender,
            source: "puppeteer",
            status: enabled ? "active" : "disabled",
            payload,
            applied: enabled,
            appliedAt: enabled ? nowMs : null,
            lastError: null,
            operationId: controlPlan.operationId
          });
          // The history entry is identical for the atomic bundled write and the
          // legacy two-step write below.
          const historyBase = {
            id: "ch-" + String(requestId).slice(0, 190),
            ts: nowMs,
            puppet: puppetId,
            puppeteer: sender,
            action: controlPlan.spec.action
          };
          try {
            const storedHistory = {
              ...historyBase,
              controlId: record.controlId,
              relationshipId: record.relationshipId,
              revision: record.revision,
              enabled: record.enabled,
              status: record.status,
              operationId: record.operationId
            };
            let saved;
            if (typeof controlPlan.store.saveImposedControlWithHistory === "function") {
              // One atomic verified ExtensionSettings write for the imposed
              // record and its control history entry.
              saved = controlPlan.store.saveImposedControlWithHistory(record, storedHistory);
            } else {
              saved = controlPlan.store.saveImposedControl(record);
            }
            extra = {
              ...extra,
              controlId: saved.controlId,
              controlRevision: saved.revision,
              relationshipId: saved.relationshipId
            };
            rollbackNeeded = false;
            if (enabled) appliedControls.add(saved.controlId);
            else appliedControls.delete(saved.controlId);
            if (typeof controlPlan.store.saveImposedControlWithHistory !== "function") {
              try {
                controlPlan.store.appendControlHistory({
                  ...historyBase,
                  controlId: saved.controlId,
                  relationshipId: saved.relationshipId,
                  revision: saved.revision,
                  enabled: saved.enabled,
                  status: saved.status,
                  operationId: saved.operationId
                });
              } catch (historyError) {
                console.warn("[Puppet Client] Control history could not be recorded.", historyError);
              }
            }
          } catch (persistError) {
            let rolledBack = false;
            try {
              rolledBack = await resetControlRuntime(controlPlan.spec.controlId, controlPlan.existing);
            } catch (rollbackError) {
              console.error("[Puppet Client] Control rollback failed.", rollbackError);
            }
            rollbackNeeded = false;
            console.error("[Puppet Client] Control persistence failed.", persistError);
            respond("error", null, controlError(
              "PERSISTENCE_FAILED",
              "The control change was not saved to the Puppet account" +
                (rolledBack ? "; the runtime change was rolled back." : "; the runtime may still reflect it until refresh.")
            ), extra);
            return;
          }
        }

        // Send the response first so the Puppeteer gets its confirmation before
        // the (larger) presence snapshot is built and transmitted. A handler may
        // respond manually; never send a second response.
        if (!responded) {
          const result = value === undefined && controlPlan
            ? { ...controlPlan.payload, enabled: controlPlan.enabled }
            : value;
          respond("ok", result, null, extra);
        }

        if (presenceProviders.size) announcePresence({}, sender);
        // Observational activity logging only; it never changes the command.
        if (respondedStatus === "ok") {
          try {
            ROOT.PuppetBondSession?.recordControlActivity?.({
              actorId: sender,
              action: command,
              requestId: packet.requestId,
              ok: true
            });
          } catch (error) {
            console.warn("[Puppet Client] Control activity could not be logged.", error);
          }
        }
      } catch (error) {
        if (rollbackNeeded && controlPlan) {
          try { await resetControlRuntime(controlPlan.spec.controlId, controlPlan.existing); }
          catch (rollbackError) {
            console.error("[Puppet Client] Control rollback after handler failure failed.", rollbackError);
          }
        }
        // If the handler already responded, do not send another response.
        if (!responded) {
          respond("error", null, {
            code: "EXECUTION_ERROR",
            message: error instanceof Error ? error.message : "Command execution failed."
          }, extra);
        }
      }
    }

    async function runCommand(packet) {
      const requestId =
        typeof packet.requestId === "string" ||
        typeof packet.requestId === "number"
          ? String(packet.requestId)
          : "";

      if (!requestId) return;

      const sender = String(packet.from || "");
      if (!sender || !puppeteers.has(sender) || !puppeteerIsAuthorized(sender)) {
        if (sender) puppeteers.delete(sender);
        return;
      }

      const cacheKey = `${sender}:${requestId}`;

      // A completed request is answered from cache, not executed again.
      if (responseCache.has(cacheKey)) {
        send(responseCache.get(cacheKey));
        return;
      }

      // A request already being processed must not execute a second time.
      if (inFlight.has(cacheKey)) return;

      // Schedule execution after recording the in-flight request.
      const task = Promise.resolve().then(() =>
        executeCommand(packet, cacheKey)
      );

      inFlight.set(cacheKey, task);

      try {
        await task;
      } catch (error) {
        console.error("[Puppet Client Puppet] Unexpected command processing error:", error);
      } finally {
        if (inFlight.get(cacheKey) === task) {
          inFlight.delete(cacheKey);
        }
      }
    }

    function receive(packet) {
      if (!active || !packet || packet.protocol !== PROTOCOL ||
          packet.version !== MESSAGE_VERSION || packet.kind !== "command") return;
      if (packet.to && String(packet.to) !== puppetId) return;
      const sender = String(packet.from || "");
      if (!sender || sender === puppetId) return;
      if (!puppeteerIsAuthorized(sender)) {
        puppeteers.delete(sender);
        return;
      }
      puppeteers.set(sender, { id: sender, label: sender, metadata: {}, lastSeen: Date.now() });
      void runCommand(packet);
    }

    function attachTransport(nextTransport) {
      if (nextTransport !== null && nextTransport !== undefined) {
        if (typeof nextTransport.send !== "function" ||
            typeof nextTransport.subscribe !== "function") {
          throw new TypeError("Transport must provide send(packet) and subscribe(handler).");
        }
      }
      let nextUnsubscribe = null;
      if (nextTransport) {
        nextUnsubscribe = nextTransport.subscribe(receive);
        if (typeof nextUnsubscribe !== "function") {
          throw new TypeError("Transport subscribe(handler) must return an unsubscribe function.");
        }
      }
      if (unsubscribe) {
        try { unsubscribe(); }
        catch (error) { console.warn("[Puppet Client Puppet] Previous transport unsubscribe failed:", error); }
      }
      transport = nextTransport || null;
      unsubscribe = nextUnsubscribe;
      return true;
    }

    function registerCommand(name, handler, metadata = {}) {
      if (
        typeof name !== "string" ||
        !/^[a-z0-9][a-z0-9._-]*$/i.test(name)
      ) {
        throw new TypeError(
          "Command name must use letters, numbers, dot, underscore or hyphen."
        );
      }

      if (typeof handler !== "function") {
        throw new TypeError("Command handler must be a function.");
      }

      if (commands.has(name)) {
        throw new Error(`Command already registered: ${name}`);
      }

      const safeMetadata = metadata && typeof metadata === "object" && !Array.isArray(metadata)
        ? { ...metadata } : {};
      if (Controls && safeMetadata.controlId &&
          !Controls.classifyCommand(name, safeMetadata)) {
        throw new TypeError("A control command needs a valid controlId and set, clear or get action.");
      }
      commands.set(name, { handler, metadata: safeMetadata });
      invalidateControlCaches();

      return () => {
        const removed = commands.delete(name);
        if (removed) invalidateControlCaches();
        return removed;
      };
    }

    function unregisterCommand(name) {
      const removed = commands.delete(String(name));
      if (removed) invalidateControlCaches();
      return removed;
    }

    // Convert legacy feature snapshots only when a valid saved parent
    // relationship owns them. The original features entry is retained until
    // the converted control record has been applied and verified.
    function migrateLegacyFeatureRecords(store) {
      if (!Controls || !store || typeof store.getSnapshot !== "function") return [];
      const snapshot = store.getSnapshot();
      const features = snapshot && snapshot.features && typeof snapshot.features === "object"
        ? snapshot.features : {};
      const created = [];
      const own = memberNumber(store.memberNumber);
      if (!own) return created;
      const record = store.getRelationshipRecord();
      const parent = record && record.parent && memberNumber(record.parent.memberNumber);
      if (!parent) return created;
      const relation = Controls.imposedRelationshipFor(store, parent, own);
      if (!relation.ok) return created;
      for (const [featureId, saved] of Object.entries(features)) {
        if (!saved || typeof saved !== "object" || Array.isArray(saved)) continue;
        let command = null;
        let rawPayload = null;
        if (typeof saved.command === "string") {
          const spec = Controls.classifyCommand(saved.command);
          if (!spec || spec.action !== "set" || !commands.has(saved.command)) continue;
          command = saved.command;
          rawPayload = saved.payload;
        } else if (featureId === "text-overlay" && commands.has("textOverlay.set")) {
          command = "textOverlay.set";
          rawPayload = { ...saved };
          delete rawPayload.revision;
        } else if (featureId === "text-overlay-watermark" && commands.has("textOverlay.watermark.set")) {
          command = "textOverlay.watermark.set";
          rawPayload = { ...saved };
          delete rawPayload.revision;
        } else {
          continue;
        }
        const entry = commands.get(command);
        const spec = Controls.classifyCommand(command, entry.metadata);
        if (!spec || !rawPayload || typeof rawPayload !== "object" || Array.isArray(rawPayload)) continue;
        if (store.getImposedControl(parent, spec.controlId)) continue;
        const revision = Number.isSafeInteger(saved.revision) && saved.revision >= 0
          ? saved.revision + 1 : 1;
        try {
          const legacy = Controls.createRecord({
            controlId: spec.controlId,
            enabled: effectiveEnabled(spec.controlId, rawPayload, spec.action),
            puppetAccountId: own,
            puppeteerAccountId: parent,
            relationshipId: relation.relationshipId,
            revision: Math.max(1, revision),
            updatedAt: Date.now(),
            updatedBy: parent,
            source: "migration",
            status: "unapplied",
            payload: clonePayload(rawPayload),
            applied: false,
            appliedAt: null,
            lastError: null,
            operationId: "legacy-" + String(featureId).slice(0, 180)
          });
          const stored = store.saveImposedControl(legacy);
          if (stored && stored.controlId === spec.controlId &&
              stored.relationshipId === relation.relationshipId) {
            created.push(spec.controlId);
          }
        } catch (error) {
          console.warn("[Puppet Client] Legacy feature '" + featureId + "' could not be migrated:", error);
        }
      }
      return created;
    }

    async function restorePersistedCommands() {
      const store = controlStore();
      if (!Controls || !store || typeof store.getImposedControls !== "function") return [];
      migrateLegacyFeatureRecords(store);
      const restored = [];
      const own = memberNumber(store.memberNumber);
      const all = store.getImposedControls();
      for (const [puppeteerId, records] of Object.entries(all || {})) {
        if (!records || typeof records !== "object") continue;
        // Orchestrator records (Tarot Cards) restore after the individual
        // controls they own so an expired card can restore its baselines
        // against the freshly restored control records.
        const orderedRecords = Object.values(records)
          .map((record, index) => ({ record, index }))
          .sort((a, b) => {
            const aLast = a.record && a.record.controlId === "tarot-cards" ? 1 : 0;
            const bLast = b.record && b.record.controlId === "tarot-cards" ? 1 : 0;
            return aLast - bLast || a.index - b.index;
          })
          .map(item => item.record);
        for (const record of orderedRecords) {
          const setEntry = commandForControl(record.controlId, "set");
          const relation = Controls.imposedRelationshipFor(store, puppeteerId, own);
          const validOwnership = relation.ok && relation.relationshipId === record.relationshipId &&
            String(record.puppetAccountId) === own &&
            String(record.puppeteerAccountId) === String(puppeteerId);
          if (!validOwnership) {
            console.warn("[Puppet Client] A saved control for relationship " +
              String(puppeteerId) + " was not restored because it does not match the current tether.");
            continue;
          }
          if (!record.enabled) {
            appliedControls.delete(record.controlId);
            continue;
          }
          const nowMs = Date.now();
          let next = null;
          if (!setEntry) {
            next = {
              ...record,
              status: "unapplied",
              applied: false,
              lastError: "No executor is registered for control '" + record.controlId + "'."
            };
          } else {
            try {
              const restorePayload = clonePayload(record.payload);
              let restoreInactive = null;
              const restoreContext = controlContext(setEntry.name, "", "restore-" + record.revision, {
                puppeteerId,
                requestId: "restore-" + record.revision + "-" + String(puppeteerId),
                controlId: record.controlId,
                controlRevision: record.revision,
                relationshipId: record.relationshipId,
                payload: restorePayload,
                markInactive: reason => { restoreInactive = String(reason || "inactive"); }
              });
              await setEntry.handler(restorePayload, restoreContext);
              const payloadChanged = JSON.stringify(restorePayload) !== JSON.stringify(record.payload);
              if (restoreInactive) {
                appliedControls.delete(record.controlId);
                next = {
                  ...record,
                  revision: record.revision + 1,
                  enabled: false,
                  status: "disabled",
                  applied: false,
                  appliedAt: null,
                  lastError: null,
                  operationId: "runtime-end-" + String(record.operationId || "control").slice(0, 180),
                  payload: restorePayload
                };
              } else {
                appliedControls.add(record.controlId);
                restored.push(record.controlId);
                if (record.status !== "active" || record.applied !== true || record.lastError || payloadChanged) {
                  next = {
                    ...record,
                    status: "active",
                    applied: true,
                    appliedAt: nowMs,
                    lastError: null,
                    payload: restorePayload
                  };
                }
              }
            } catch (error) {
              console.warn("[Puppet Client] Could not restore control '" + record.controlId + "'.", error);
              next = {
                ...record,
                status: "unapplied",
                applied: false,
                lastError: String(error && error.message ? error.message : error).slice(0, 240)
              };
            }
          }
          if (next && JSON.stringify(next) !== JSON.stringify(record)) {
            try {
              store.saveImposedControl(next, { allowRestoreState: true });
              store.appendControlHistory({
                id: "restore-" + record.controlId + "-" + record.revision + "-" + String(puppeteerId),
                ts: nowMs,
                controlId: record.controlId,
                puppet: own,
                puppeteer: String(puppeteerId),
                relationshipId: record.relationshipId,
                revision: next.revision,
                enabled: next.enabled,
                action: "restore",
                status: next.status,
                operationId: record.operationId
              });
            } catch (historyError) {
              console.warn("[Puppet Client] Restore status could not be saved for '" + record.controlId + "'.", historyError);
            }
          }
        }
      }
      return restored;
    }

    async function resetControlsForRoleSwap(options = {}) {
      const input = typeof options === "string"
        ? { previousPuppeteerId: options }
        : (options && typeof options === "object" && !Array.isArray(options) ? options : {});
      const previousPuppeteerId = memberNumber(
        input.previousPuppeteerId ?? input.puppeteerId ?? input.peerId
      );
      if (!previousPuppeteerId || previousPuppeteerId === puppetId) {
        return { ok: false, reset: [], failed: [], persisted: false };
      }
      const transactionId = input.transactionId == null ? "" : String(input.transactionId);
      const reason = typeof input.reason === "string" && input.reason
        ? input.reason : "role-swap";
      const store = controlStore();
      let recordsForPeer = {};
      if (store && typeof store.getImposedControls === "function") {
        try { recordsForPeer = store.getImposedControls(previousPuppeteerId) || {}; }
        catch (error) {
          console.warn("[Puppet Client] Imposed controls could not be read for the role swap.", error);
          recordsForPeer = {};
        }
      }

      const controlIds = new Set(registeredControlIds());
      for (const record of Object.values(recordsForPeer)) {
        if (record && typeof record.controlId === "string" && record.controlId) {
          controlIds.add(record.controlId);
        }
      }
      for (const id of appliedControls) {
        if (typeof id === "string" && id) controlIds.add(id);
      }

      // Invalidate in-flight old-role commands before runtime handlers run.
      controlEpoch += 1;

      // Persist OFF tombstones first so a refresh/reconnect cannot restore any
      // old active record even if a runtime handler fails afterwards. This is
      // a state reset, not a storage wipe: libraries, control settings,
      // account data and other relationships are untouched by Storage.
      const persisted = persistRoleSwapTombstones(
        store, previousPuppeteerId, recordsForPeer, transactionId, reason
      );

      const reset = [];
      const failed = [];
      const tasks = [];
      const ids = [...controlIds];
      for (const controlId of ids) {
        appliedControls.delete(controlId);
        try {
          const task = Promise.resolve(resetControlRuntime(controlId, null, {
            resetReason: reason,
            previousPuppeteerId,
            transactionId,
            requestId: "role-swap-" + controlId
          })).then(didReset => {
            if (didReset) reset.push(controlId);
            else failed.push(controlId);
          }).catch(error => {
            failed.push(controlId);
            console.warn("[Puppet Client] Could not reset control '" + controlId + "' for the role swap.", error);
          });
          tasks.push(task);
        } catch (error) {
          failed.push(controlId);
          console.warn("[Puppet Client] Could not reset control '" + controlId + "' for the role swap.", error);
        }
      }
      // The original Puppet starts its new Puppeteer role with no applied
      // controls and no cached replies/peer bindings for the old Puppeteer.
      appliedControls.clear();
      puppeteers.delete(previousPuppeteerId);
      responseCache.clear();
      await Promise.all(tasks);
      return { ok: failed.length === 0, reset, failed, persisted };
    }

    async function resetPuppetControls(puppeteerRaw) {
      const store = controlStore();
      if (!Controls || !store || typeof store.getImposedControls !== "function") return false;
      const puppeteerId = memberNumber(puppeteerRaw);
      if (!puppeteerId) return false;
      // Invalidate any command that was already executing for this Puppet
      // when the relationship is released or reset.
      controlEpoch += 1;
      const records = store.getImposedControls(puppeteerId);
      let changed = false;
      for (const record of Object.values(records || {})) {
        try {
          const didReset = await resetControlRuntime(record.controlId, null, {
            resetReason: "release",
            previousPuppeteerId: puppeteerId
          });
          if (didReset || record.applied) changed = true;
          appliedControls.delete(record.controlId);
        } catch (error) {
          console.warn("[Puppet Client] Could not reset control '" + record.controlId + "'.", error);
        }
      }
      return changed;
    }

    function clonePayload(value) {
      try { return JSON.parse(JSON.stringify(value)); }
      catch { return null; }
    }

    function getControlInfo(controlIdRaw) {
      const controlId = String(controlIdRaw || "");
      if (!controlId) return null;
      const setEntry = commandForControl(controlId, "set");
      const clearEntry = commandForControl(controlId, "clear");
      if (!setEntry && !clearEntry) return null;
      const defaults = setEntry && setEntry.metadata && setEntry.metadata.defaultPayload;
      const defaultPayload = defaults && typeof defaults === "object" && !Array.isArray(defaults)
        ? clonePayload(defaults) : null;
      return { controlId, hasSet: !!setEntry, hasClear: !!clearEntry, defaultPayload };
    }

    // Apply or clear an existing control through its registered executor without
    // a puppeteer packet. Used by local orchestrators (Tarot Cards) that need
    // the authoritative handler, revision, history and rollback rules on the
    // Puppet. Fails closed when the tether is gone or a handler throws.
    async function applyControlLocally(input = {}) {
      const store = controlStore();
      if (!Controls || typeof Controls.createRecord !== "function" || !store) {
        return { ok: false, error: controlError("STORE_UNAVAILABLE", "The tether store is unavailable.") };
      }
      const controlId = String(input.controlId || "");
      const action = input.action === "clear" ? "clear" : "set";
      const puppeteerId = memberNumber(input.puppeteerId);
      if (!puppeteerId) {
        return { ok: false, error: controlError("INVALID_PUPPETEER", "A valid Puppeteer account is required.") };
      }
      const relation = Controls.imposedRelationshipFor(store, puppeteerId, puppetId);
      if (!relation.ok) {
        return { ok: false, error: controlError(relation.code || "NOT_TETHERED", "Only the verified Puppeteer of an active tether can change this control.") };
      }
      if (input.isRestore !== true && !puppeteerIsAuthorized(puppeteerId)) {
        return { ok: false, error: controlError("NOT_AUTHORIZED", "The Puppeteer is no longer authorized for this Puppet.") };
      }
      const entry = commandForControl(controlId, action);
      if (!entry || typeof entry.handler !== "function") {
        return { ok: false, error: controlError("CONTROL_UNAVAILABLE", "No executor is registered for '" + controlId + "'.") };
      }
      const spec = Controls.classifyCommand(entry.name, entry.metadata || {});
      if (!spec || spec.controlId !== controlId || spec.action !== action) {
        return { ok: false, error: controlError("CONTROL_UNAVAILABLE", "The control executor metadata is not valid.") };
      }
      let payload = action === "clear" ? {} : clonePayload(input.payload === undefined ? {} : input.payload);
      if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
        return { ok: false, error: controlError("INVALID_PAYLOAD", "Control payload must be a plain object.") };
      }
      const existing = store.getImposedControl(puppeteerId, controlId);
      const sameLineage = !!(existing && existing.relationshipId === relation.relationshipId);
      const previousRevision = sameLineage ? existing.revision : 0;
      const revision = previousRevision + 1;
      const rawOperation = typeof input.operationId === "string" && /^[A-Za-z0-9._:-]{1,200}$/.test(input.operationId)
        ? input.operationId
        : ("local-" + controlId + "-r" + revision + "-" + Date.now().toString(36));
      const operationId = rawOperation.slice(0, 200);
      const requestId = typeof input.requestId === "string" && input.requestId
        ? input.requestId.slice(0, 200) : operationId;
      const startEpoch = controlEpoch;
      let markedInactive = null;
      const ctx = controlContext(entry.name, "tarot-cards", requestId, {
        puppeteerId,
        requestId,
        controlId,
        controlRevision: revision,
        relationshipId: relation.relationshipId,
        payload,
        isRestore: input.isRestore === true,
        markInactive: reason => { markedInactive = String(reason || "inactive"); }
      });
      const rollback = async () => {
        try { await resetControlRuntime(controlId, existing && existing.enabled ? existing : null); }
        catch (error) { console.warn("[Puppet Client] Control rollback failed for '" + controlId + "'.", error); }
      };
      try {
        await entry.handler(payload, ctx);
      } catch (error) {
        await rollback();
        return {
          ok: false,
          error: controlError("APPLY_FAILED", String(error && error.message ? error.message : error))
        };
      }
      let relationStillValid = true;
      try {
        const current = Controls.imposedRelationshipFor(store, puppeteerId, puppetId);
        relationStillValid = !!(current.ok && current.relationshipId === relation.relationshipId);
      } catch { relationStillValid = false; }
      const stillAuthorized = input.isRestore === true || puppeteerIsAuthorized(puppeteerId);
      if (controlEpoch !== startEpoch || !relationStillValid || !stillAuthorized) {
        try { await resetControlRuntime(controlId, null); } catch {}
        return { ok: false, error: controlError("ROLE_CHANGED", "The tether role changed before this control was saved.") };
      }
      const nowMs = Date.now();
      const enabled = action === "clear" ? false : (markedInactive ? false : effectiveEnabled(controlId, payload, action));
      const historyBase = {
        id: ("local-" + operationId).replace(/[^A-Za-z0-9._:-]/g, "-").slice(0, 200),
        ts: nowMs,
        puppet: puppetId,
        puppeteer: puppeteerId,
        action
      };
      let saved;
      try {
        const record = Controls.createRecord({
          controlId,
          enabled,
          puppetAccountId: puppetId,
          puppeteerAccountId: puppeteerId,
          relationshipId: relation.relationshipId,
          revision,
          updatedAt: nowMs,
          updatedBy: puppeteerId,
          source: "puppeteer",
          status: enabled ? "active" : "disabled",
          payload: action === "clear" ? {} : payload,
          applied: enabled,
          appliedAt: enabled ? nowMs : null,
          lastError: null,
          operationId
        });
        const historyEntry = {
          ...historyBase,
          controlId,
          relationshipId: relation.relationshipId,
          revision,
          enabled,
          status: record.status,
          operationId
        };
        if (typeof store.saveImposedControlWithHistory === "function") {
          saved = store.saveImposedControlWithHistory(record, historyEntry);
        } else {
          saved = store.saveImposedControl(record);
          if (typeof store.appendControlHistory === "function") {
            try { store.appendControlHistory(historyEntry); }
            catch (historyError) { console.warn("[Puppet Client] Control history could not be recorded.", historyError); }
          }
        }
      } catch (error) {
        await rollback();
        return {
          ok: false,
          error: controlError("PERSISTENCE_FAILED", String(error && error.message ? error.message : error))
        };
      }
      if (enabled) appliedControls.add(controlId);
      else appliedControls.delete(controlId);
      announcePresence({}, puppeteerId);
      return { ok: true, record: saved, controlId, action, command: entry.name };
    }

    function stop() {
      if (!active) return;
      active = false;
      if (unsubscribe) {
        try { unsubscribe(); }
        catch (error) { console.warn("[Puppet Client Puppet] Transport unsubscribe failed:", error); }
      }
      unsubscribe = null;
      transport = null;
      commands.clear();
      appliedControls.clear();
      puppeteers.clear();
      presenceProviders.clear();
      responseCache.clear();
      inFlight.clear();
      if (ROOT.PuppetClientPuppet === api) delete ROOT.PuppetClientPuppet;
    }

    const api = Object.freeze({
      id: puppetId,
      protocol: PROTOCOL,
      registerCommand,
      unregisterCommand,
      registerPresenceProvider,
      announce: announcePresence,
      getPresence: presenceSnapshot,
      getCommands: () => [...commands.keys()],
      getControlStatus: () => [...appliedControls],
      setControlApplied: (controlId, applied) => {
        const id = String(controlId || "");
        if (!id) return false;
        if (applied === true) appliedControls.add(id);
        else appliedControls.delete(id);
        return appliedControls.has(id);
      },
      resetPuppetControls,
      resetControlsForRoleSwap,
      getControlInfo,
      applyControlLocally,
      isPuppeteerAuthorized: puppeteerIsAuthorized,
      getPuppeteers: () =>
        [...puppeteers.values()].map(item => ({
          ...item,
          metadata: { ...item.metadata }
        })),
      attachTransport,
      restorePersistedCommands,
      stop
    });

    if (options.transport) {
      attachTransport(options.transport);
    }

    return api;
  }

  ROOT.PuppetClientPuppetCore = Object.freeze({
    create,
    protocol: PROTOCOL
  });
})();
