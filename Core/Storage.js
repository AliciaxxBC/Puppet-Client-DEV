/* Puppet Client account storage.
 * ExtensionSettings is the canonical, server-synchronised account store.
 * No bond or Puppet feature state is stored as authoritative localStorage data.
 */
(() => {
  "use strict";
  const ROOT = window;
  const KEY = "PuppetClient";
  const VERSION = 3;
  const RELATIONSHIP_SCHEMA = 1;
  const CONTROL_SCHEMA = 1;
  const MAX_RECORD_CHARS = 200000;
  const MAX_CONTROL_RECORDS = 512;
  const MAX_CONTROL_HISTORY = 120;
  const MAX_CONTROL_PAYLOAD_CHARS = 16000;
  const MAX_MINI_WINDOWS = 64;
  const MINI_POSITION_LIMIT = 100000;
  const MAX_JOURNAL_ENTRIES = 80;
  // Hard safety bound: unacknowledged events are never truncated, but the
  // queue cannot grow without limit if the store is abused.
  const MAX_JOURNAL_ENTRIES_HARD = 400;
  const MAX_ACKNOWLEDGED_IDS = 256;
  // Activity logs are bounded history, separate from the durable journal.
  const MAX_ACTIVITY_ENTRIES = 240;
  const MAX_ACTIVITY_PER_TETHER = 80;
  const SYNC_ATTEMPTS = 3;
  // Only harmless presentation preferences are coalesced. Critical writes
  // (relationships, controls, journal, activity, libraries, features) stay
  // immediate and synchronously verified.
  const PREFERENCE_COALESCE_MS = 250;
  const LEGACY_KEY_PREFIX = String.fromCharCode(108, 117, 99, 121);

  function clone(value) {
    return value == null ? value : JSON.parse(JSON.stringify(value));
  }

  function comparableSerialization(value) {
    if (!isObject(value)) return JSON.stringify(value);
    const copy = { ...value };
    delete copy.revision;
    return JSON.stringify(copy);
  }

  function isObject(value) {
    return !!value && typeof value === "object" && !Array.isArray(value);
  }

  function validMember(value) {
    const n = Number(value);
    return Number.isSafeInteger(n) && n > 0 ? String(n) : null;
  }

  function emptyRelationship(memberNumber) {
    return {
      schemaVersion: RELATIONSHIP_SCHEMA,
      memberNumber,
      revision: 0,
      parent: null,
      children: [],
      seal: null,
      sealedPuppets: [],
      blocked: false,
      domBlocked: null,
      allowControlRestriction: false,
      restrictionPermissionRevision: 0,
      controlRestriction: null,
      restrictionRevision: 0,
      lastRestrictionOperationId: null,
      allowSafewordBlock: false,
      safewordBlockPermissionRevision: 0,
      safewordBlock: null,
      safewordBlockRevision: 0,
      lastSafewordBlockOperationId: null,
      allowRequests: true,
      blockedMembers: [],
      cooldowns: {},
      pendingTransactionId: null,
      pendingTransaction: null,
      pendingBond: null,
      settings: {}
    };
  }

  function validDomBlock(value) {
    return value === undefined || value === null ||
      (isObject(value) && !!validMember(value.by) &&
        (value.at === undefined || Number.isFinite(value.at)));
  }

  function validControlRestriction(value) {
    if (value === undefined || value === null) return true;
    return isObject(value) &&
      value.active === true &&
      !!validMember(value.by) &&
      validRelationshipId(value.bondId) &&
      typeof value.operationId === "string" &&
        /^[A-Za-z0-9._:-]{1,128}$/.test(value.operationId) &&
      Number.isSafeInteger(value.permissionRevision) && value.permissionRevision >= 0 &&
      Number.isFinite(value.startedAt) && value.startedAt >= 0;
  }

  function validSafewordBlock(value) {
    if (value === undefined || value === null) return true;
    return isObject(value) &&
      value.active === true &&
      !!validMember(value.by) &&
      validRelationshipId(value.bondId) &&
      typeof value.operationId === "string" &&
        /^[A-Za-z0-9._:-]{1,128}$/.test(value.operationId) &&
      Number.isSafeInteger(value.permissionRevision) && value.permissionRevision >= 0 &&
      Number.isFinite(value.startedAt) && value.startedAt >= 0;
  }

  function ensureRestrictionDefaults(record) {
    if (!isObject(record)) return false;
    let changed = false;
    if (record.allowControlRestriction === undefined) {
      record.allowControlRestriction = false;
      changed = true;
    }
    if (record.restrictionPermissionRevision === undefined) {
      record.restrictionPermissionRevision = 0;
      changed = true;
    }
    if (record.controlRestriction === undefined) {
      record.controlRestriction = null;
      changed = true;
    }
    if (record.restrictionRevision === undefined) {
      record.restrictionRevision = 0;
      changed = true;
    }
    if (record.lastRestrictionOperationId === undefined) {
      record.lastRestrictionOperationId = null;
      changed = true;
    }
    if (record.allowSafewordBlock === undefined) {
      record.allowSafewordBlock = false;
      changed = true;
    }
    if (record.safewordBlockPermissionRevision === undefined) {
      record.safewordBlockPermissionRevision = 0;
      changed = true;
    }
    if (record.safewordBlock === undefined) {
      record.safewordBlock = null;
      changed = true;
    }
    if (record.safewordBlockRevision === undefined) {
      record.safewordBlockRevision = 0;
      changed = true;
    }
    if (record.lastSafewordBlockOperationId === undefined) {
      record.lastSafewordBlockOperationId = null;
      changed = true;
    }
    return changed;
  }

  const LEGACY_RELATIONSHIP_FIELDS = Object.freeze([
    "allowPuppeteerSafemode", "allowForcedSpeech", "safemode"
  ]);

  function stripLegacyRelationshipFields(record) {
    if (!isObject(record)) return record;
    const copy = clone(record);
    for (const key of LEGACY_RELATIONSHIP_FIELDS) delete copy[key];
    return copy;
  }

  function validRelationship(record, expectedMember) {
    return isObject(record) &&
      record.schemaVersion === RELATIONSHIP_SCHEMA &&
      record.memberNumber === expectedMember &&
      Number.isSafeInteger(record.revision) && record.revision >= 0 &&
      (record.parent === null || isObject(record.parent)) &&
      Array.isArray(record.children) &&
      Array.isArray(record.sealedPuppets) &&
      (record.blocked === undefined || typeof record.blocked === "boolean") &&
      validDomBlock(record.domBlocked) &&
      (record.allowControlRestriction === undefined || typeof record.allowControlRestriction === "boolean") &&
      (record.restrictionPermissionRevision === undefined ||
        (Number.isSafeInteger(record.restrictionPermissionRevision) && record.restrictionPermissionRevision >= 0)) &&
      validControlRestriction(record.controlRestriction) &&
      (record.restrictionRevision === undefined ||
        (Number.isSafeInteger(record.restrictionRevision) && record.restrictionRevision >= 0)) &&
      (record.lastRestrictionOperationId === undefined || record.lastRestrictionOperationId === null ||
        (typeof record.lastRestrictionOperationId === "string" &&
          /^[A-Za-z0-9._:-]{1,128}$/.test(record.lastRestrictionOperationId))) &&
      (record.allowSafewordBlock === undefined || typeof record.allowSafewordBlock === "boolean") &&
      (record.safewordBlockPermissionRevision === undefined ||
        (Number.isSafeInteger(record.safewordBlockPermissionRevision) && record.safewordBlockPermissionRevision >= 0)) &&
      validSafewordBlock(record.safewordBlock) &&
      (record.safewordBlockRevision === undefined ||
        (Number.isSafeInteger(record.safewordBlockRevision) && record.safewordBlockRevision >= 0)) &&
      (record.lastSafewordBlockOperationId === undefined || record.lastSafewordBlockOperationId === null ||
        (typeof record.lastSafewordBlockOperationId === "string" &&
          /^[A-Za-z0-9._:-]{1,128}$/.test(record.lastSafewordBlockOperationId))) &&
      (record.allowRequests === undefined || typeof record.allowRequests === "boolean") &&
      Array.isArray(record.blockedMembers) &&
      isObject(record.cooldowns) &&
      isObject(record.settings);
  }

  function validControlId(value) {
    return typeof value === "string" && /^[a-z0-9][a-z0-9._-]{0,63}$/i.test(value);
  }

  function validRelationshipId(value) {
    return typeof value === "string" && /^[A-Za-z0-9._:-]{1,200}$/.test(value);
  }

  const CONTROL_STATUSES = [
    "pending", "confirmed", "failed", "active", "disabled", "unapplied"
  ];

  function validControlRecord(record) {
    if (!isObject(record) || record.schemaVersion !== CONTROL_SCHEMA) return false;
    if (!validControlId(record.controlId) || typeof record.enabled !== "boolean") return false;
    if (!validMember(record.puppetAccountId) || !validMember(record.puppeteerAccountId) ||
        String(record.puppetAccountId) === String(record.puppeteerAccountId)) return false;
    if (!validRelationshipId(record.relationshipId)) return false;
    if (!Number.isSafeInteger(record.revision) || record.revision < 0) return false;
    if (!Number.isFinite(record.updatedAt) || !validMember(record.updatedBy)) return false;
    if (!["puppeteer", "restore", "migration"].includes(record.source)) return false;
    if (!CONTROL_STATUSES.includes(record.status)) return false;
    if (!isObject(record.payload)) return false;
    try {
      if (JSON.stringify(record.payload).length > MAX_CONTROL_PAYLOAD_CHARS) return false;
    } catch { return false; }
    if (record.applied !== undefined && typeof record.applied !== "boolean") return false;
    if (record.appliedAt !== undefined && record.appliedAt !== null &&
        !Number.isFinite(record.appliedAt)) return false;
    if (record.lastError !== undefined && record.lastError !== null &&
        typeof record.lastError !== "string") return false;
    if (typeof record.lastError === "string" && record.lastError.length > 240) return false;
    if (record.operationId !== undefined && record.operationId !== null &&
        (typeof record.operationId !== "string" ||
          !/^[A-Za-z0-9._:-]{1,200}$/.test(record.operationId))) return false;
    try {
      if (JSON.stringify(record).length > MAX_CONTROL_PAYLOAD_CHARS + 2048) return false;
    } catch { return false; }
    return true;
  }

  function validControlHistoryEntry(entry) {
    if (!isObject(entry)) return false;
    if (typeof entry.id !== "string" || !/^[A-Za-z0-9._:-]{1,200}$/.test(entry.id)) return false;
    if (!Number.isFinite(entry.ts) || !validControlId(entry.controlId) ||
        !validMember(entry.puppet) || !validMember(entry.puppeteer) ||
        String(entry.puppet) === String(entry.puppeteer)) return false;
    if (!validRelationshipId(entry.relationshipId) ||
        !Number.isSafeInteger(entry.revision) || entry.revision < 0 ||
        typeof entry.enabled !== "boolean" ||
        !["set", "clear", "apply", "reset", "restore", "migration", "request"].includes(entry.action) ||
        !CONTROL_STATUSES.includes(entry.status)) return false;
    if (entry.operationId !== undefined && entry.operationId !== null &&
        (typeof entry.operationId !== "string" ||
          !/^[A-Za-z0-9._:-]{1,200}$/.test(entry.operationId))) return false;
    return true;
  }

  // Keep every valid control record; malformed records are omitted with a
  // warning rather than making relationships and journal data unreadable.
  function cleanControlMap(raw, memberNumber, role) {
    const result = {};
    let dropped = 0;
    let total = 0;
    if (!isObject(raw)) return { result, dropped, total };
    for (const [peerId, controls] of Object.entries(raw)) {
      if (!validMember(peerId) || peerId === memberNumber || !isObject(controls)) {
        dropped += 1;
        continue;
      }
      const clean = {};
      for (const [controlId, record] of Object.entries(controls)) {
        const ownerPuppet = role === "imposed" ? memberNumber : peerId;
        const ownerPuppeteer = role === "imposed" ? peerId : memberNumber;
        if (!validControlRecord(record) || record.controlId !== controlId ||
            String(record.puppetAccountId) !== ownerPuppet ||
            String(record.puppeteerAccountId) !== ownerPuppeteer || total >= MAX_CONTROL_RECORDS) {
          dropped += 1;
          continue;
        }
        clean[controlId] = clone(record);
        total += 1;
      }
      if (Object.keys(clean).length) result[peerId] = clean;
    }
    if (dropped) {
      console.warn("[Puppet Client Storage] " + dropped + " invalid control record(s) were ignored; valid records were preserved.");
    }
    return { result, dropped, total };
  }

  function cleanControlHistory(raw) {
    if (!Array.isArray(raw)) return [];
    return raw.filter(validControlHistoryEntry).slice(-MAX_CONTROL_HISTORY).map(clone);
  }

  function controlCount(map) {
    let count = 0;
    for (const controls of Object.values(map || {})) {
      if (isObject(controls)) count += Object.keys(controls).length;
    }
    return count;
  }

  function validJournalEntry(entry) {
    return isObject(entry) &&
      typeof entry.id === "string" && /^[A-Za-z0-9._:-]{1,160}$/.test(entry.id) &&
      typeof entry.kind === "string" && /^[a-z][a-z0-9-]{0,40}$/.test(entry.kind) &&
      (entry.peer === null || !!validMember(entry.peer)) &&
      (entry.createdAt === undefined || Number.isFinite(entry.createdAt)) &&
      (entry.payload === undefined || isObject(entry.payload));
  }

  const OBSOLETE_ACTIVITY_TYPES = new Set([
    "safemode-enabled", "safemode-disabled", "safemode-overridden",
    "permission-granted", "permission-revoked"
  ]);

  function validActivityEntry(entry) {
    if (!isObject(entry)) return false;
    if (typeof entry.id !== "string" || !/^[A-Za-z0-9._:-]{1,160}$/.test(entry.id)) return false;
    if (typeof entry.ts !== "number" || !Number.isFinite(entry.ts) || entry.ts < 0) return false;
    if (typeof entry.type !== "string" || !/^[a-z][a-z0-9-]{0,60}$/.test(entry.type)) return false;
    if (typeof entry.category !== "string" || !/^[a-z][a-z0-9-]{0,40}$/.test(entry.category)) return false;
    if (entry.category === "safemode" || OBSOLETE_ACTIVITY_TYPES.has(entry.type)) return false;
    if (!validMember(entry.puppeteer) || !validMember(entry.puppet) ||
        String(entry.puppeteer) === String(entry.puppet)) return false;
    const validActor = value => value === null || value === undefined || !!validMember(value);
    if (!validActor(entry.actor) || !validActor(entry.subject)) return false;
    if (entry.actor != null && String(entry.actor) !== String(entry.puppeteer) &&
        String(entry.actor) !== String(entry.puppet)) return false;
    if (entry.subject != null && String(entry.subject) !== String(entry.puppeteer) &&
        String(entry.subject) !== String(entry.puppet)) return false;
    if (!["ok", "denied", "failed", "info"].includes(entry.outcome)) return false;
    if (entry.detail !== undefined && entry.detail !== null && typeof entry.detail !== "string") return false;
    if (typeof entry.detail === "string" && Array.from(entry.detail).length > 80) return false;
    if (JSON.stringify(entry).length > 600) return false;
    const shared = ROOT.PuppetClientActivityLog;
    if (shared && typeof shared.validate === "function") return !!shared.validate(entry);
    return true;
  }

  function pruneActivityLog(entries) {
    const unique = [];
    const seen = new Set();
    for (const entry of Array.isArray(entries) ? entries : []) {
      if (!validActivityEntry(entry) || seen.has(entry.id)) continue;
      seen.add(entry.id);
      unique.push(clone(entry));
    }
    unique.sort((a, b) => a.ts - b.ts || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
    const byTether = new Map();
    for (const entry of unique) {
      const key = String(entry.puppeteer) + ":" + String(entry.puppet);
      if (!byTether.has(key)) byTether.set(key, []);
      byTether.get(key).push(entry);
    }
    const kept = [];
    for (const list of byTether.values()) kept.push(...list.slice(-MAX_ACTIVITY_PER_TETHER));
    kept.sort((a, b) => a.ts - b.ts || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
    return kept.slice(-MAX_ACTIVITY_ENTRIES);
  }

  function cleanPositions(value) {
    if (!isObject(value)) return null;
    const clean = {};
    for (const key of ["panel", "bubble"]) {
      const item = value[key];
      if (isObject(item) && Number.isFinite(item.left) && Number.isFinite(item.top)) {
        clean[key] = {
          left: Math.max(0, Math.min(100000, Math.round(item.left))),
          top: Math.max(0, Math.min(100000, Math.round(item.top)))
        };
      }
    }
    return Object.keys(clean).length ? clean : null;
  }

  // Pinned mini-window positions are presentation preferences. They may be
  // negative or far off-screen by design, so this cleaner keeps the full
  // signed range and never recentres a window.
  function cleanMiniWindows(value) {
    const clean = {};
    if (!isObject(value)) return clean;
    let count = 0;
    for (const key of Object.keys(value)) {
      if (count >= MAX_MINI_WINDOWS) break;
      if (key === "__proto__" || key === "constructor" || key === "prototype") continue;
      if (!/^[a-z0-9][a-z0-9._-]{0,63}$/i.test(key)) continue;
      const item = value[key];
      if (!isObject(item) || !Number.isFinite(item.left) || !Number.isFinite(item.top)) continue;
      clean[key] = {
        left: Math.max(-MINI_POSITION_LIMIT, Math.min(MINI_POSITION_LIMIT, Math.round(item.left))),
        top: Math.max(-MINI_POSITION_LIMIT, Math.min(MINI_POSITION_LIMIT, Math.round(item.top)))
      };
      count += 1;
    }
    return clean;
  }

  function cleanTextOverlay(value) {
    if (!isObject(value)) return null;
    const fonts = ["system", "arial", "serif", "mono", "rounded"];
    const positions = [
      "top-left", "top-center", "top-right", "middle-left", "center",
      "middle-right", "bottom-left", "bottom-center", "bottom-right"
    ];
    const text = typeof value.text === "string" && Array.from(value.text).length <= 280
      ? value.text : "";
    const color = typeof value.color === "string" && /^#[0-9a-f]{6}$/i.test(value.color)
      ? value.color.toLowerCase() : "#ffffff";
    const font = fonts.includes(value.font) ? value.font : "system";
    const fontSize = Number.isFinite(value.fontSize)
      ? Math.max(1, Math.min(10, value.fontSize)) : 4;
    const position = positions.includes(value.position) ? value.position : "center";
    const offsetX = Number.isInteger(value.offsetX) ? Math.max(-20, Math.min(20, value.offsetX)) : 0;
    const offsetY = Number.isInteger(value.offsetY) ? Math.max(-20, Math.min(20, value.offsetY)) : 0;
    return {
      enabled: value.enabled === true && text.trim().length > 0,
      text, color, font, fontSize, position, offsetX, offsetY,
      revision: Number.isSafeInteger(value.revision) && value.revision >= 0 ? value.revision : 0
    };
  }

  function readLegacy(key) {
    try {
      const raw = ROOT.localStorage?.getItem(key);
      return raw ? JSON.parse(raw) : null;
    } catch (error) {
      console.warn("[Puppet Client Storage] A legacy local setting could not be read.", error);
      return null;
    }
  }

  function create(memberRaw) {
    const memberNumber = validMember(memberRaw);
    if (!memberNumber) throw new TypeError("A valid logged-in member number is required.");
    const player = ROOT.Player;
    if (!player || String(Number(player.MemberNumber)) !== memberNumber) {
      throw new Error("The current game account does not match the requested storage identity.");
    }
    if (!isObject(player.ExtensionSettings)) {
      throw new Error("Player.ExtensionSettings is unavailable; account storage cannot be safely initialised.");
    }

    const existing = player.ExtensionSettings[KEY];
    let data;
    if (existing === undefined || existing === null) {
      data = {
        schemaVersion: VERSION,
        memberNumber,
        revision: 0,
        relationship: emptyRelationship(memberNumber),
        peers: {},
        features: {},
        controlSettings: {},
        controls: {},
        controlRequests: {},
        controlHistory: [],
        libraries: {},
        lastControlledPeer: null,
        panelPositions: null,
        miniWindows: {},
        journal: [],
        journalAcked: [],
        activityLog: [],
        migrations: { textOverlay: false, panelPositions: false, schema: VERSION }
      };
    } else {
      if (!isObject(existing) ||
          (existing.schemaVersion !== 1 && existing.schemaVersion !== 2 && existing.schemaVersion !== VERSION) ||
          existing.memberNumber !== memberNumber ||
          !validRelationship(existing.relationship, memberNumber) ||
          !isObject(existing.peers) || !isObject(existing.features) ||
          !isObject(existing.migrations) ||
          (existing.lastControlledPeer !== undefined && existing.lastControlledPeer !== null &&
            !validMember(existing.lastControlledPeer))) {
        throw new Error("Saved Puppet Client account data is invalid or from an unsupported version. It was left untouched.");
      }
      data = clone(existing);
      data.controlSettings = isObject(data.controlSettings) ? data.controlSettings : {};
      const cleanedImposed = cleanControlMap(data.controls, memberNumber, "imposed");
      const cleanedRequests = cleanControlMap(data.controlRequests, memberNumber, "requested");
      data.controls = cleanedImposed.result;
      data.controlRequests = cleanedRequests.result;
      data.controlHistory = cleanControlHistory(data.controlHistory);
      data.libraries = isObject(data.libraries) ? data.libraries : {};
      data.lastControlledPeer = data.lastControlledPeer ? validMember(data.lastControlledPeer) : null;
      data.panelPositions = cleanPositions(data.panelPositions);
      data.miniWindows = cleanMiniWindows(data.miniWindows);
      // Never silently discard durable journal entries on load. Every entry
      // in the journal is unacknowledged critical relationship state.
      data.journal = Array.isArray(data.journal)
        ? data.journal.filter(validJournalEntry) : [];
      data.journalAcked = Array.isArray(data.journalAcked)
        ? data.journalAcked
          .filter(id => typeof id === "string" && /^[A-Za-z0-9._:-]{1,160}$/.test(id))
          .slice(-MAX_ACKNOWLEDGED_IDS)
        : [];
      data.activityLog = pruneActivityLog(data.activityLog);
    }

    let migrationChanged = false;
    // Schema 1 -> 2 was additive for relationship data. Schema 2 -> 3 adds
    // control records/history without changing existing relationships, feature
    // state, controlSettings, libraries, journal or activity log. Schema 1
    // migrations keep their original empty-journal semantics.
    if (data.schemaVersion !== VERSION) {
      // Schema 1 commonly predates the durable journal. If it already contains
      // valid journal entries, keep them instead of clearing pending work.
      if (data.schemaVersion === 1) {
        data.journal = Array.isArray(data.journal)
          ? data.journal.filter(validJournalEntry) : [];
        data.journalAcked = Array.isArray(data.journalAcked)
          ? data.journalAcked.filter(id => typeof id === "string" && /^[A-Za-z0-9._:-]{1,160}$/.test(id))
            .slice(-MAX_ACKNOWLEDGED_IDS)
          : [];
      }
      data.schemaVersion = VERSION;
      data.migrations.schema = VERSION;
      migrationChanged = true;
    }
    if (!isObject(data.controls)) {
      data.controls = {};
      migrationChanged = true;
    }
    if (!isObject(data.controlRequests)) {
      data.controlRequests = {};
      migrationChanged = true;
    }
    if (!Array.isArray(data.controlHistory)) {
      data.controlHistory = [];
      migrationChanged = true;
    }
    if (data.migrations.controls === undefined) {
      data.migrations.controls = false;
      migrationChanged = true;
    }
    if (!Array.isArray(data.journal)) data.journal = [];
    if (!Array.isArray(data.journalAcked)) data.journalAcked = [];
    if (!Array.isArray(data.activityLog)) {
      data.activityLog = [];
      migrationChanged = true;
    }
    if (data.relationship.domBlocked === undefined) {
      data.relationship.domBlocked = null;
      migrationChanged = true;
    }
    if (data.lastControlledPeer === undefined) {
      data.lastControlledPeer = null;
      migrationChanged = true;
    }
    for (const peer of Object.values(data.peers)) {
      if (peer && peer.domBlocked === undefined) {
        peer.domBlocked = null;
        migrationChanged = true;
      }
    }
    // One-time cleanup of obsolete Safemode and Forced Speech permission fields.
    // Unrelated settings, peers, controls, journal and logs stay untouched.
    const cleanedOwn = stripLegacyRelationshipFields(data.relationship);
    if (JSON.stringify(cleanedOwn) !== JSON.stringify(data.relationship)) {
      data.relationship = cleanedOwn;
      migrationChanged = true;
    }
    if (ensureRestrictionDefaults(data.relationship)) migrationChanged = true;
    for (const [peerId, peer] of Object.entries(data.peers)) {
      if (!isObject(peer)) continue;
      const cleanedPeer = stripLegacyRelationshipFields(peer);
      if (JSON.stringify(cleanedPeer) !== JSON.stringify(peer)) {
        data.peers[peerId] = cleanedPeer;
        migrationChanged = true;
      }
      if (ensureRestrictionDefaults(data.peers[peerId])) migrationChanged = true;
    }
    // Older records have no Allow Tether Requests field: requests stay enabled.
    if (data.relationship.allowRequests === undefined) {
      data.relationship.allowRequests = true;
      migrationChanged = true;
    }
    if (existing != null && data.relationship.blocked === undefined) {
      data.relationship.blocked = false;
      migrationChanged = true;
    }
    if (!data.migrations.textOverlay && !data.features["text-overlay"]) {
      const oldOverlay = cleanTextOverlay(readLegacy(LEGACY_KEY_PREFIX + ".text-overlay.v1." + memberNumber));
      if (oldOverlay) {
        data.features["text-overlay"] = oldOverlay;
        data.migrations.textOverlay = true;
        migrationChanged = true;
      }
    }
    if (!data.migrations.panelPositions && !data.panelPositions) {
      const oldPositions = cleanPositions(readLegacy(LEGACY_KEY_PREFIX + ".ui.positions.v1"));
      if (oldPositions) {
        data.panelPositions = oldPositions;
        data.migrations.panelPositions = true;
        migrationChanged = true;
      }
    }

    let confirmedData = clone(data);
    let dataComparable = comparableSerialization(data);
    let pendingPreference = null;
    const timeoutFn = typeof ROOT.setTimeout === "function" ? ROOT.setTimeout.bind(ROOT) : null;
    const clearTimeoutFn = typeof ROOT.clearTimeout === "function" ? ROOT.clearTimeout.bind(ROOT) : null;

    function sync(next, comparable) {
      const serialized = JSON.stringify(next);
      if (serialized.length > MAX_RECORD_CHARS) {
        throw new RangeError("Puppet Client account data exceeds the safe storage limit.");
      }
      if (typeof ROOT.ServerPlayerExtensionSettingsSync !== "function") {
        throw new Error("ServerPlayerExtensionSettingsSync is unavailable; account data was not saved.");
      }
      const previous = player.ExtensionSettings[KEY];
      let lastError = null;
      for (let attempt = 0; attempt < SYNC_ATTEMPTS; attempt += 1) {
        // Reuse the serialized snapshot instead of serialising and cloning the
        // complete account record again for every write attempt.
        player.ExtensionSettings[KEY] = JSON.parse(serialized);
        try {
          ROOT.ServerPlayerExtensionSettingsSync(KEY, true);
        } catch (error) {
          lastError = error;
          continue;
        }
        // Verify the account record actually contains the written state.
        const stored = player.ExtensionSettings[KEY];
        if (JSON.stringify(stored) === serialized) {
          // Mutations always replace `data` with a fresh clone, so the local
          // snapshot is private and can serve as both confirmed copies. This
          // removes two full-record clones from every verified write. Callers
          // that already compared this snapshot pass its comparable form so it
          // is not serialised again here.
          data = next;
          confirmedData = next;
          dataComparable = comparable === undefined ? comparableSerialization(data) : comparable;
          return true;
        }
        lastError = new Error("Saved account data did not read back as written.");
      }
      if (previous === undefined) delete player.ExtensionSettings[KEY];
      else player.ExtensionSettings[KEY] = previous;
      throw new Error("Could not synchronise Puppet Client account data: " +
        (lastError && lastError.message ? lastError.message : String(lastError || "unknown error")));
    }

    if (existing == null || migrationChanged) sync(data);

    function clearPreferenceTimer(pending) {
      if (pending && pending.timer !== null && clearTimeoutFn) {
        try { clearTimeoutFn(pending.timer); } catch {}
      }
      if (pending) pending.timer = null;
    }

    function flushPendingPreference() {
      if (!pendingPreference) return true;
      const current = pendingPreference;
      clearPreferenceTimer(current);
      pendingPreference = null;
      // `data` is already a private snapshot and sync() only replaces it after
      // a verified read-back, so no extra full-record clone is needed here.
      try {
        sync(data, dataComparable);
      } catch (error) {
        data = clone(confirmedData);
        dataComparable = comparableSerialization(data);
        current.reject(error);
        throw error;
      }
      current.resolve(true);
      return true;
    }

    function schedulePreferenceFlush() {
      if (!pendingPreference || pendingPreference.timer !== null || !timeoutFn) return;
      pendingPreference.timer = timeoutFn(() => {
        if (!pendingPreference) return;
        pendingPreference.timer = null;
        try {
          flushPendingPreference();
        } catch (error) {
          console.warn("[Puppet Client Storage] Coalesced preference save failed and was rolled back.", error);
        }
      }, PREFERENCE_COALESCE_MS);
    }

    function queuePreference(mutator) {
      const next = clone(data);
      mutator(next);
      const nextComparable = comparableSerialization(next);
      if (nextComparable === dataComparable) {
        return pendingPreference ? pendingPreference.promise : Promise.resolve(true);
      }
      next.revision = Number(data.revision || 0) + 1;
      // Desired state is visible immediately to local readers, but the sync
      // promise resolves only after the verified server read-back succeeds.
      data = next;
      dataComparable = nextComparable;
      if (!pendingPreference) {
        let resolve;
        let reject;
        const promise = new Promise((res, rej) => { resolve = res; reject = rej; });
        // Callers may ignore the promise (UI preference writes); failures still
        // reject it for callers that await confirmation, without unhandled noise.
        promise.catch(() => {});
        pendingPreference = { timer: null, promise, resolve, reject };
      }
      const promise = pendingPreference.promise;
      schedulePreferenceFlush();
      if (!timeoutFn) {
        try { flushPendingPreference(); } catch {}
      }
      return promise;
    }

    function mutate(mutator) {
      const next = clone(data);
      mutator(next);
      // Change-based persistence: identical snapshots do not trigger a server
      // sync or bump the account revision. This keeps room scans, startup and
      // repeated reconciliation from spamming ExtensionSettings writes.
      const nextComparable = comparableSerialization(next);
      if (nextComparable === dataComparable) {
        return clone(data);
      }
      next.revision = Number(data.revision || 0) + 1;
      // A critical write is always immediate. If a harmless preference write
      // is pending, merge it into this verified snapshot before returning.
      const pending = pendingPreference;
      if (pending) {
        clearPreferenceTimer(pending);
        pendingPreference = null;
      }
      try {
        sync(next, nextComparable);
      } catch (error) {
        data = clone(confirmedData);
        dataComparable = comparableSerialization(data);
        if (pending) pending.reject(error);
        throw error;
      }
      if (pending) pending.resolve(true);
      return clone(data);
    }

    // ---- Shared control and journal write helpers ------------------------
    // The atomic bundled persistence methods below reuse these helpers so the
    // single-step and bundled writes enforce exactly the same validation rules.

    function prepareRequestedRecord(recordRaw) {
      if (!validControlRecord(recordRaw)) {
        throw new TypeError("Requested control record has an invalid shape.");
      }
      const record = clone(recordRaw);
      if (String(record.puppeteerAccountId) !== memberNumber) {
        throw new TypeError("A requested control must belong to the current Puppeteer account.");
      }
      const peer = String(record.puppetAccountId);
      const existing = data.controlRequests?.[peer]?.[record.controlId] || null;
      if (!existing && controlCount(data.controlRequests) >= MAX_CONTROL_RECORDS) {
        throw new RangeError("The account control request store is full; no existing request was deleted.");
      }
      if (existing && existing.relationshipId === record.relationshipId) {
        if (existing.revision > record.revision) {
          const error = new Error("A stale control revision cannot replace a newer requested control.");
          error.code = "STALE_CONTROL_REVISION";
          throw error;
        }
        if (existing.revision === record.revision &&
            (existing.enabled !== record.enabled ||
              JSON.stringify(existing.payload) !== JSON.stringify(record.payload))) {
          const error = new Error("The same control revision cannot change payload or enabled state.");
          error.code = "CONTROL_REVISION_CONFLICT";
          throw error;
        }
      }
      return { record, peer };
    }

    function prepareImposedRecord(recordRaw, options = {}) {
      if (!validControlRecord(recordRaw)) {
        throw new TypeError("Imposed control record has an invalid shape.");
      }
      const record = clone(recordRaw);
      if (String(record.puppetAccountId) !== memberNumber) {
        throw new TypeError("An imposed control must belong to the current Puppet account.");
      }
      const peer = String(record.puppeteerAccountId);
      const existing = data.controls?.[peer]?.[record.controlId] || null;
      if (!existing && controlCount(data.controls) >= MAX_CONTROL_RECORDS) {
        throw new RangeError("The account control store is full; no existing control record was deleted.");
      }
      if (existing && existing.relationshipId === record.relationshipId) {
        if (existing.revision > record.revision) {
          const error = new Error("A stale control revision cannot replace a newer imposed control.");
          error.code = "STALE_CONTROL_REVISION";
          throw error;
        }
        if (existing.revision === record.revision &&
            (existing.enabled !== record.enabled ||
              JSON.stringify(existing.payload) !== JSON.stringify(record.payload))) {
          const restoreStateCorrection = options.allowRestoreState === true &&
            existing.operationId === record.operationId &&
            existing.enabled === record.enabled;
          if (!restoreStateCorrection) {
            const error = new Error("The same control revision cannot change payload or enabled state.");
            error.code = "CONTROL_REVISION_CONFLICT";
            throw error;
          }
        }
      }
      return { record, peer };
    }

    function prepareHistoryEntry(entry) {
      if (!validControlHistoryEntry(entry)) {
        throw new TypeError("Control history entry has an invalid shape.");
      }
      return clone(entry);
    }

    function appendHistoryTo(next, entry) {
      if (!Array.isArray(next.controlHistory)) next.controlHistory = [];
      if (next.controlHistory.some(item => item && item.id === entry.id)) return false;
      // `entry` is already a private clone from prepareHistoryEntry(); `next` is
      // itself a fresh clone owned by mutate(), so no second deep clone is needed.
      next.controlHistory = [...next.controlHistory, entry].slice(-MAX_CONTROL_HISTORY);
      return true;
    }

    function prepareJournalEntry(entry) {
      if (!validJournalEntry(entry)) {
        throw new TypeError("A durable relationship event needs a valid id, kind and peer.");
      }
      return clone(entry);
    }

    function appendJournalTo(next, entry) {
      if (!Array.isArray(next.journal)) next.journal = [];
      if (!Array.isArray(next.journalAcked)) next.journalAcked = [];
      const id = String(entry.id);
      // Already pending or already acknowledged: replay is idempotent.
      if (next.journal.some(item => item && item.id === id) ||
          next.journalAcked.includes(id)) return false;
      if (next.journal.length >= MAX_JOURNAL_ENTRIES_HARD) {
        throw new RangeError("The durable relationship journal is full; no unacknowledged event was deleted.");
      }
      // Entry is already a private clone (prepareJournalEntry/bundled caller)
      // and `next` is a fresh clone owned by mutate(); avoid a second clone.
      next.journal.push(entry);
      return true;
    }

    function ackJournalIds(next, ids, options = {}) {
      const remove = new Set((Array.isArray(ids) ? ids : [ids]).map(String));
      if (!remove.size) return false;
      const expectedKind = options.kind || null;
      const expectedPeer = options.peer == null ? null : String(options.peer);
      if (!Array.isArray(next.journal)) next.journal = [];
      const before = next.journal.length;
      next.journal = next.journal.filter(item => {
        if (!item || !remove.has(String(item.id))) return true;
        if (expectedKind && item.kind !== expectedKind) return true;
        if (expectedPeer !== null && String(item.peer) !== expectedPeer) return true;
        return false;
      });
      if (next.journal.length === before) return false;
      const acked = Array.isArray(next.journalAcked) ? next.journalAcked : [];
      for (const id of remove) {
        if (!acked.includes(id)) acked.push(id);
      }
      next.journalAcked = acked.slice(-MAX_ACKNOWLEDGED_IDS);
      return true;
    }

    const api = Object.freeze({
      memberNumber,
      key: KEY,
      getSnapshot: () => clone(data),
      getRelationshipRecord: () => clone(data.relationship),
      saveRelationshipRecord(record) {
        if (!validRelationship(record, memberNumber)) {
          throw new TypeError("Relationship snapshot does not belong to this account or has an invalid shape.");
        }
        mutate(next => { next.relationship = stripLegacyRelationshipFields(record); });
        return true;
      },
      saveWorldRecords(ownRecord, peerRecords) {
        if (!validRelationship(ownRecord, memberNumber) || !Array.isArray(peerRecords)) {
          throw new TypeError("World snapshots are invalid or do not belong to this account.");
        }
        const peers = {};
        for (const record of peerRecords) {
          const peer = validMember(record && record.memberNumber);
          if (!peer || peer === memberNumber || !validRelationship(record, peer)) {
            throw new TypeError("A peer world snapshot has an invalid identity or shape.");
          }
          peers[peer] = stripLegacyRelationshipFields(record);
        }
        mutate(next => {
          next.relationship = stripLegacyRelationshipFields(ownRecord);
          next.peers = peers;
        });
        return true;
      },
      getPeerRecord(peerRaw) {
        const peer = validMember(peerRaw);
        return peer ? clone(data.peers[peer] || null) : null;
      },
      savePeerRecord(peerRaw, record) {
        const peer = validMember(peerRaw);
        if (!peer || peer === memberNumber || !validRelationship(record, peer)) {
          throw new TypeError("Peer snapshot has an invalid member number or account-record shape.");
        }
        mutate(next => { next.peers[peer] = stripLegacyRelationshipFields(record); });
        return true;
      },
      removePeerRecord(peerRaw) {
        const peer = validMember(peerRaw);
        if (!peer || !data.peers[peer]) return false;
        mutate(next => { delete next.peers[peer]; });
        return true;
      },
      getAllRecords() {
        return [clone(data.relationship), ...Object.values(data.peers).map(clone)];
      },
      // Clone-free identity list for reconciliation scheduling.
      getAccountRecordIds() {
        const ids = [];
        if (validRelationship(data.relationship, memberNumber)) ids.push(memberNumber);
        for (const [peerId, peer] of Object.entries(data.peers || {})) {
          if (validRelationship(peer, peerId)) ids.push(peerId);
        }
        return ids;
      },
      getFeatureState(featureId) {
        const key = String(featureId || "");
        return key ? clone(data.features[key] ?? null) : null;
      },
      setFeatureState(featureId, value) {
        const key = String(featureId || "");
        if (!/^[a-z0-9][a-z0-9._-]{0,63}$/i.test(key)) throw new TypeError("Invalid feature storage key.");
        const copy = clone(value);
        if (JSON.stringify(copy).length > 12000) throw new RangeError("Feature state is too large to save.");
        mutate(next => { next.features[key] = copy; });
        return true;
      },
      removeFeatureState(featureId) {
        const key = String(featureId || "");
        if (!key || !Object.prototype.hasOwnProperty.call(data.features, key)) return false;
        mutate(next => { delete next.features[key]; });
        return true;
      },
      getControlSettings(featureId, participantRaw) {
        const key = String(featureId || "");
        const participant = validMember(participantRaw);
        if (!/^[a-z0-9][a-z0-9._-]{0,63}$/i.test(key) || !participant || participant === memberNumber) return {};
        return clone(data.controlSettings?.[key]?.[participant] || {});
      },
      setControlSettings(featureId, participantRaw, settings) {
        const key = String(featureId || "");
        const participant = validMember(participantRaw);
        if (!/^[a-z0-9][a-z0-9._-]{0,63}$/i.test(key) || !participant || participant === memberNumber) {
          throw new TypeError("Control settings require a valid feature and a different participant account.");
        }
        const copy = clone(settings);
        if (!isObject(copy)) {
          throw new TypeError("Control settings must be a small plain object.");
        }
        const copyText = JSON.stringify(copy);
        if (copyText.length > 12000) {
          throw new TypeError("Control settings must be a small plain object.");
        }
        // Identical settings need no account clone, comparison or sync. This is
        // the common repeat path for workspace edits that re-save cached state.
        const existing = data.controlSettings?.[key]?.[participant];
        if (isObject(existing) && JSON.stringify(existing) === copyText) {
          return pendingPreference ? pendingPreference.promise : Promise.resolve(true);
        }
        return queuePreference(next => {
          if (!isObject(next.controlSettings)) next.controlSettings = {};
          if (!isObject(next.controlSettings[key])) next.controlSettings[key] = {};
          next.controlSettings[key][participant] = copy;
        });
      },
      // Single-key update for workspace writes. Avoids reading and cloning the
      // complete per-participant settings map just to change one property.
      setControlSetting(featureId, participantRaw, settingKey, value) {
        const key = String(featureId || "");
        const participant = validMember(participantRaw);
        const property = String(settingKey || "");
        if (!/^[a-z0-9][a-z0-9._-]{0,63}$/i.test(key) || !participant || participant === memberNumber) {
          throw new TypeError("Control settings require a valid feature and a different participant account.");
        }
        if (!property) throw new TypeError("Control setting key is required.");
        if (!/^[a-z0-9][a-z0-9._-]{0,63}$/i.test(property) ||
            property === "__proto__" || property === "prototype" || property === "constructor") {
          throw new TypeError("Control setting key is invalid.");
        }
        const existing = data.controlSettings?.[key]?.[participant];
        const current = isObject(existing) ? existing : {};
        const next = { ...current };
        const copy = clone(value);
        if (copy === undefined) delete next[property];
        else next[property] = copy;
        const nextText = JSON.stringify(next);
        if (nextText === undefined || nextText.length > 12000) {
          throw new TypeError("Control settings must be a small plain object.");
        }
        if (JSON.stringify(current) === nextText) {
          return pendingPreference ? pendingPreference.promise : Promise.resolve(true);
        }
        return queuePreference(nextData => {
          if (!isObject(nextData.controlSettings)) nextData.controlSettings = {};
          if (!isObject(nextData.controlSettings[key])) nextData.controlSettings[key] = {};
          nextData.controlSettings[key][participant] = next;
        });
      },
      getControlLibrary(featureId) {
        const key = String(featureId || "");
        if (!/^[a-z0-9][a-z0-9._-]{0,63}$/i.test(key)) return null;
        const value = data.libraries && data.libraries[key];
        return isObject(value) ? clone(value) : null;
      },
      setControlLibrary(featureId, value) {
        const key = String(featureId || "");
        if (!/^[a-z0-9][a-z0-9._-]{0,63}$/i.test(key)) {
          throw new TypeError("Control library requires a valid feature key.");
        }
        const copy = clone(value);
        if (!isObject(copy) || JSON.stringify(copy).length > 12000) {
          throw new TypeError("Control library must be a small plain object.");
        }
        mutate(next => {
          if (!isObject(next.libraries)) next.libraries = {};
          next.libraries[key] = copy;
        });
        return true;
      },
      // ---- Authoritative imposed controls (this account is the Puppet) ----
      getImposedControls(puppeteerRaw) {
        const peer = puppeteerRaw == null ? null : validMember(puppeteerRaw);
        if (puppeteerRaw != null && !peer) return {};
        if (peer) return clone(data.controls?.[peer] || {});
        return clone(data.controls || {});
      },
      getImposedControl(puppeteerRaw, controlIdRaw) {
        const peer = validMember(puppeteerRaw);
        const controlId = String(controlIdRaw || "");
        if (!peer || !validControlId(controlId)) return null;
        const record = data.controls?.[peer]?.[controlId];
        return record ? clone(record) : null;
      },
      saveImposedControl(recordRaw, options = {}) {
        const prepared = prepareImposedRecord(recordRaw, options);
        mutate(next => {
          if (!isObject(next.controls)) next.controls = {};
          if (!isObject(next.controls[prepared.peer])) next.controls[prepared.peer] = {};
          next.controls[prepared.peer][prepared.record.controlId] = prepared.record;
        });
        return clone(data.controls[prepared.peer][prepared.record.controlId]);
      },
      // Atomic imposed control + history write: one verified ExtensionSettings
      // sync instead of two, with the same validation and rollback rules.
      saveImposedControlWithHistory(recordRaw, historyEntry, options = {}) {
        const prepared = prepareImposedRecord(recordRaw, options);
        const history = historyEntry == null ? null : prepareHistoryEntry(historyEntry);
        mutate(next => {
          if (!isObject(next.controls)) next.controls = {};
          if (!isObject(next.controls[prepared.peer])) next.controls[prepared.peer] = {};
          next.controls[prepared.peer][prepared.record.controlId] = prepared.record;
          if (history) appendHistoryTo(next, history);
        });
        return clone(data.controls[prepared.peer][prepared.record.controlId]);
      },
      removeImposedControl(puppeteerRaw, controlIdRaw) {
        const peer = validMember(puppeteerRaw);
        const controlId = String(controlIdRaw || "");
        if (!peer || !data.controls?.[peer]?.[controlId]) return false;
        mutate(next => {
          delete next.controls[peer][controlId];
          if (!Object.keys(next.controls[peer]).length) delete next.controls[peer];
        });
        return true;
      },
      clearImposedControls(puppeteerRaw) {
        const peer = validMember(puppeteerRaw);
        if (!peer || !data.controls?.[peer]) return [];
        const removed = Object.values(data.controls[peer]).map(clone);
        mutate(next => { delete next.controls[peer]; });
        return removed;
      },
      // Persistently switch every control imposed by one previous Puppeteer to
      // OFF without deleting the records or unrelated saved account data.
      // All tombstones and reset history entries commit in one atomic mutate.
      resetImposedControlsForPeer(puppeteerRaw, options = {}) {
        const peer = validMember(puppeteerRaw);
        const opts = isObject(options) ? options : {};
        if (!peer || peer === memberNumber) return { reset: [], unchanged: [] };
        const records = data.controls?.[peer];
        if (!isObject(records)) return { reset: [], unchanged: [] };
        const entries = Object.entries(records);
        if (!entries.length) return { reset: [], unchanged: [] };
        const updatedAt = Number.isFinite(opts.updatedAt) ? opts.updatedAt : Date.now();
        const updatedBy = validMember(opts.updatedBy) || memberNumber;
        const rawPrefix = opts.operationPrefix
          ? opts.operationPrefix
          : (opts.transactionId != null && String(opts.transactionId)
            ? "swap-" + opts.transactionId : "role-swap");
        let base = String(rawPrefix).replace(/[^A-Za-z0-9._:-]+/g, "-").slice(0, 100);
        if (!base) base = "role-swap";
        const planned = [];
        const unchanged = [];
        for (const [controlKey, record] of entries) {
          if (!validControlRecord(record) || record.controlId !== controlKey) {
            throw new TypeError("Stored imposed control '" + controlKey + "' is invalid and cannot be reset.");
          }
          const payloadEmpty = isObject(record.payload) && Object.keys(record.payload).length === 0;
          const alreadyOff = record.enabled === false && record.status === "disabled" &&
            record.applied === false && payloadEmpty &&
            (record.appliedAt === null || record.appliedAt === undefined) &&
            (record.lastError === null || record.lastError === undefined);
          if (alreadyOff) {
            unchanged.push(controlKey);
            continue;
          }
          const nextRevision = record.revision + 1;
          const operationId = (base + "-" + controlKey + "-r" + nextRevision).slice(0, 200);
          const nextRecord = {
            schemaVersion: record.schemaVersion,
            controlId: record.controlId,
            enabled: false,
            puppetAccountId: record.puppetAccountId,
            puppeteerAccountId: record.puppeteerAccountId,
            relationshipId: record.relationshipId,
            revision: nextRevision,
            updatedAt,
            updatedBy,
            source: "restore",
            status: "disabled",
            payload: {},
            applied: false,
            appliedAt: null,
            lastError: null,
            operationId
          };
          if (!validControlRecord(nextRecord)) {
            throw new TypeError("Stored imposed control '" + controlKey + "' cannot be reset to a valid tombstone.");
          }
          let historyId = ("rswap-" + base + "-" + controlKey + "-r" + nextRevision).slice(0, 200);
          if (!/^[A-Za-z0-9._:-]{1,200}$/.test(historyId)) {
            historyId = ("rswap-" + controlKey + "-r" + nextRevision).slice(0, 200);
          }
          const historyEntry = {
            id: historyId,
            ts: updatedAt,
            controlId: controlKey,
            puppet: memberNumber,
            puppeteer: peer,
            relationshipId: record.relationshipId,
            revision: nextRevision,
            enabled: false,
            action: "reset",
            status: "disabled",
            operationId
          };
          if (!validControlHistoryEntry(historyEntry)) {
            throw new TypeError("Could not build a valid control history entry for '" + controlKey + "'.");
          }
          planned.push({ controlKey, nextRecord, historyEntry });
        }
        if (!planned.length) return { reset: [], unchanged };
        mutate(next => {
          if (!isObject(next.controls)) next.controls = {};
          if (!isObject(next.controls[peer])) next.controls[peer] = {};
          for (const item of planned) {
            next.controls[peer][item.controlKey] = clone(item.nextRecord);
          }
          const history = Array.isArray(next.controlHistory) ? next.controlHistory : [];
          const knownIds = new Set(history.map(entry => entry && entry.id));
          let historyChanged = false;
          for (const item of planned) {
            if (knownIds.has(item.historyEntry.id)) continue;
            knownIds.add(item.historyEntry.id);
            history.push(clone(item.historyEntry));
            historyChanged = true;
          }
          if (historyChanged) next.controlHistory = history.slice(-MAX_CONTROL_HISTORY);
        });
        return { reset: planned.map(item => item.controlKey), unchanged };
      },
      // ---- Requested controls (this account is the Puppeteer) ----
      getRequestedControls(puppetRaw) {
        const peer = puppetRaw == null ? null : validMember(puppetRaw);
        if (puppetRaw != null && !peer) return {};
        if (peer) return clone(data.controlRequests?.[peer] || {});
        return clone(data.controlRequests || {});
      },
      getRequestedControl(puppetRaw, controlIdRaw) {
        const peer = validMember(puppetRaw);
        const controlId = String(controlIdRaw || "");
        if (!peer || !validControlId(controlId)) return null;
        const record = data.controlRequests?.[peer]?.[controlId];
        return record ? clone(record) : null;
      },
      saveRequestedControl(recordRaw) {
        const prepared = prepareRequestedRecord(recordRaw);
        mutate(next => {
          if (!isObject(next.controlRequests)) next.controlRequests = {};
          if (!isObject(next.controlRequests[prepared.peer])) next.controlRequests[prepared.peer] = {};
          next.controlRequests[prepared.peer][prepared.record.controlId] = prepared.record;
        });
        return clone(data.controlRequests[prepared.peer][prepared.record.controlId]);
      },
      // Atomic pending requested record + durable journal entry write, replacing
      // an older superseded control journal entry in the same verified sync.
      saveRequestedControlWithJournal(recordRaw, journalEntry, replaceJournalId = null) {
        const prepared = prepareRequestedRecord(recordRaw);
        const journal = prepareJournalEntry(journalEntry);
        const replaceId = typeof replaceJournalId === "string" && replaceJournalId
          ? replaceJournalId : null;
        mutate(next => {
          if (replaceId) {
            ackJournalIds(next, [replaceId], { kind: "control-set", peer: prepared.peer });
          }
          appendJournalTo(next, journal);
          if (!isObject(next.controlRequests)) next.controlRequests = {};
          if (!isObject(next.controlRequests[prepared.peer])) next.controlRequests[prepared.peer] = {};
          next.controlRequests[prepared.peer][prepared.record.controlId] = prepared.record;
        });
        return clone(data.controlRequests[prepared.peer][prepared.record.controlId]);
      },
      // Atomic control confirmation: acknowledge the durable journal entry,
      // update the requested record and append history in one verified sync.
      completeRequestedControl(requestId, peerRaw, recordRaw, historyEntry) {
        const peer = validMember(peerRaw);
        const requestKey = typeof requestId === "string" || typeof requestId === "number"
          ? String(requestId) : "";
        if (!peer || !requestKey) {
          throw new TypeError("A completed control request needs a valid request id and peer.");
        }
        let prepared = null;
        if (recordRaw != null) {
          prepared = prepareRequestedRecord(recordRaw);
          if (prepared.peer !== peer) {
            throw new TypeError("A requested control must belong to the addressed Puppet account.");
          }
        }
        const history = historyEntry == null ? null : prepareHistoryEntry(historyEntry);
        const rawJournalId = "ctrl-" + requestKey;
        const journalId = rawJournalId.length <= 160 ? rawJournalId : null;
        let journalAcked = false;
        let recordSaved = false;
        let historySaved = false;
        mutate(next => {
          if (journalId) {
            journalAcked = ackJournalIds(next, [journalId], { kind: "control-set", peer });
          }
          if (prepared) {
            if (!isObject(next.controlRequests)) next.controlRequests = {};
            if (!isObject(next.controlRequests[prepared.peer])) next.controlRequests[prepared.peer] = {};
            next.controlRequests[prepared.peer][prepared.record.controlId] = prepared.record;
            recordSaved = true;
          }
          if (history) historySaved = appendHistoryTo(next, history);
        });
        return { journalAcked, recordSaved, historySaved };
      },
      removeRequestedControl(puppetRaw, controlIdRaw) {
        const peer = validMember(puppetRaw);
        const controlId = String(controlIdRaw || "");
        if (!peer || !data.controlRequests?.[peer]?.[controlId]) return false;
        mutate(next => {
          delete next.controlRequests[peer][controlId];
          if (!Object.keys(next.controlRequests[peer]).length) delete next.controlRequests[peer];
        });
        return true;
      },
      clearRequestedControls(puppetRaw) {
        const peer = validMember(puppetRaw);
        if (!peer || !data.controlRequests?.[peer]) return [];
        const removed = Object.values(data.controlRequests[peer]).map(clone);
        mutate(next => { delete next.controlRequests[peer]; });
        return removed;
      },
      // Remove every control record associated with one ended relationship.
      clearControlsForPeer(peerRaw) {
        const peer = validMember(peerRaw);
        if (!peer) return { imposed: [], requested: [] };
        const imposed = data.controls?.[peer] ? Object.values(data.controls[peer]).map(clone) : [];
        const requested = data.controlRequests?.[peer]
          ? Object.values(data.controlRequests[peer]).map(clone) : [];
        if (!imposed.length && !requested.length) return { imposed: [], requested: [] };
        mutate(next => {
          delete next.controls?.[peer];
          delete next.controlRequests?.[peer];
        });
        return { imposed, requested };
      },
      getControlHistory: () => clone(data.controlHistory || []),
      appendControlHistory(entry) {
        const history = prepareHistoryEntry(entry);
        if ((data.controlHistory || []).some(item => item && item.id === history.id)) return true;
        mutate(next => { appendHistoryTo(next, history); });
        return true;
      },
      getActivityLog: () => clone(data.activityLog || []),
      appendActivityLog(entry) {
        if (!validActivityEntry(entry)) {
          throw new TypeError("An activity log entry has an invalid shape or participant identity.");
        }
        // Replayed or mirrored events are idempotent by event id.
        if ((data.activityLog || []).some(item => item.id === entry.id)) return true;
        mutate(next => {
          next.activityLog = pruneActivityLog([...(next.activityLog || []), clone(entry)]);
        });
        return true;
      },
      getJournal: () => clone(data.journal || []),
      // Lightweight metadata for session scheduling: avoids deep-cloning the
      // complete journal payload on every maintenance schedule.
      getJournalSchedule() {
        const journal = Array.isArray(data.journal) ? data.journal : [];
        const schedule = [];
        for (const entry of journal) {
          if (entry && entry.peer) schedule.push({ id: entry.id, peer: entry.peer });
        }
        return schedule;
      },
      appendJournal(entry) {
        const journal = prepareJournalEntry(entry);
        mutate(next => { appendJournalTo(next, journal); });
        return true;
      },
      ackJournal(ids) {
        const remove = new Set((Array.isArray(ids) ? ids : [ids]).map(String));
        if (!remove.size) return false;
        let removed = false;
        mutate(next => { removed = ackJournalIds(next, ids); });
        return removed;
      },
      getJournalHealth() {
        const count = Array.isArray(data.journal) ? data.journal.length : 0;
        return {
          count,
          softLimit: MAX_JOURNAL_ENTRIES,
          healthy: count <= MAX_JOURNAL_ENTRIES
        };
      },
      getLastControlledPeer() {
        return data.lastControlledPeer || null;
      },
      setLastControlledPeer(peerRaw) {
        const peer = peerRaw == null ? null : validMember(peerRaw);
        if (peerRaw != null && !peer) throw new TypeError("Last controlled peer must be a valid member number.");
        if (peer === data.lastControlledPeer) return true;
        mutate(next => { next.lastControlledPeer = peer; });
        return true;
      },
      getPanelPositions: () => clone(data.panelPositions),
      getMiniWindows: () => clone(data.miniWindows || {}),
      setPanelPositions(value) {
        const positions = cleanPositions(value);
        if (JSON.stringify(data.panelPositions == null ? null : data.panelPositions) === JSON.stringify(positions)) {
          return pendingPreference ? pendingPreference.promise : Promise.resolve(true);
        }
        return queuePreference(next => { next.panelPositions = positions; });
      },
      setMiniWindows(value) {
        const windows = cleanMiniWindows(value);
        if (isObject(data.miniWindows) && JSON.stringify(data.miniWindows) === JSON.stringify(windows)) {
          return pendingPreference ? pendingPreference.promise : Promise.resolve(true);
        }
        return queuePreference(next => { next.miniWindows = windows; });
      },
      flush: () => flushPendingPreference(),
      getMigrationStatus: () => clone(data.migrations),
      sync: () => {
        if (pendingPreference) return flushPendingPreference();
        return sync(data);
      },
      // Release global lifecycle listeners and persist any pending preference
      // before the account runtime is detached. Safe to call more than once.
      destroy: () => {
        if (destroyed) return true;
        destroyed = true;
        if (pendingPreference) {
          try { flushPendingPreference(); } catch (error) {
            console.warn("[Puppet Client Storage] Could not flush preferences before detach.", error);
          }
        }
        if (removeLifecycleListeners) {
          try { removeLifecycleListeners(); } catch {}
          removeLifecycleListeners = null;
        }
        return true;
      }
    });

    // Flush coalesced preferences when the page may be hidden or closed so a
    // quick tab switch or refresh does not drop a harmless UI change.
    let destroyed = false;
    let removeLifecycleListeners = null;
    if (typeof ROOT.addEventListener === "function") {
      const flushOnHide = () => {
        if (ROOT.document && ROOT.document.hidden === true) {
          try { flushPendingPreference(); } catch (error) {
            console.warn("[Puppet Client Storage] Could not flush preferences while hidden.", error);
          }
        }
      };
      const flushOnPageHide = () => {
        try { flushPendingPreference(); } catch (error) {
          console.warn("[Puppet Client Storage] Could not flush preferences before page exit.", error);
        }
      };
      try {
        ROOT.addEventListener("pagehide", flushOnPageHide);
        if (ROOT.document && typeof ROOT.document.addEventListener === "function") {
          ROOT.document.addEventListener("visibilitychange", flushOnHide);
        }
        removeLifecycleListeners = () => {
          try {
            if (typeof ROOT.removeEventListener === "function") {
              ROOT.removeEventListener("pagehide", flushOnPageHide);
            }
          } catch {}
          try {
            if (ROOT.document && typeof ROOT.document.removeEventListener === "function") {
              ROOT.document.removeEventListener("visibilitychange", flushOnHide);
            }
          } catch {}
        };
      } catch {}
    }
    return api;
  }

  ROOT.PuppetClientStorage = Object.freeze({
    create,
    key: KEY,
    version: VERSION,
    controlSchema: CONTROL_SCHEMA,
    maxControlHistory: MAX_CONTROL_HISTORY
  });
  console.info("[Puppet Client Storage] ExtensionSettings account store ready.");
})();
