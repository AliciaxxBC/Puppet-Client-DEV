"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const root = path.resolve(__dirname, "..");
const sources = {
  layers: fs.readFileSync(path.join(root, "Core/Layers.js"), "utf8"),
  controls: fs.readFileSync(path.join(root, "Core/Control-State.js"), "utf8"),
  storage: fs.readFileSync(path.join(root, "Core/Storage.js"), "utf8"),
  puppeteer: fs.readFileSync(path.join(root, "Core/Puppeteer-Core.js"), "utf8")
};

function plain(value) {
  return value === undefined ? undefined : JSON.parse(JSON.stringify(value));
}

function createTimerTracker() {
  const scheduled = new Map();
  const setTimeoutTracked = (fn, ms, ...args) => {
    const id = setTimeout(() => {
      scheduled.delete(id);
      fn(...args);
    }, ms);
    scheduled.set(id, { fn, ms });
    return id;
  };
  const clearTimeoutTracked = id => {
    scheduled.delete(id);
    clearTimeout(id);
  };
  return {
    setTimeout: setTimeoutTracked,
    clearTimeout: clearTimeoutTracked,
    scheduled,
    count: () => scheduled.size
  };
}

function createPuppeteerHarness(options = {}) {
  const timers = createTimerTracker();
  const player = { MemberNumber: 1, ExtensionSettings: {} };
  const window = {
    console,
    Player: player,
    localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    ServerPlayerExtensionSettingsSync() {},
    PuppetClientAccountStore: null,
    PuppetBondSession: null
  };
  const context = vm.createContext({
    window, console, Date, Math,
    setTimeout: timers.setTimeout, clearTimeout: timers.clearTimeout
  });
  vm.runInContext(sources.layers, context, { filename: "Core/Layers.js" });
  vm.runInContext(sources.controls, context, { filename: "Core/Control-State.js" });
  vm.runInContext(sources.storage, context, { filename: "Core/Storage.js" });
  vm.runInContext(sources.puppeteer, context, { filename: "Core/Puppeteer-Core.js" });
  const store = window.PuppetClientStorage.create("1");
  const rel = store.getRelationshipRecord();
  rel.children = [{ memberNumber: "2", bondId: "bond:out" }, { memberNumber: "3", bondId: "bond:out-3" }];
  store.saveRelationshipRecord(rel);
  window.PuppetClientAccountStore = store;

  let handler = null;
  const sent = [];
  const transportState = { online: true };
  const transport = {
    subscribe(fn) { handler = fn; return () => { if (handler === fn) handler = null; }; },
    send(packet) { sent.push(plain(packet)); return transportState.online; }
  };
  const journal = new Map();
  const acked = [];
  const cancelled = [];
  window.PuppetBondSession = {
    queueControlCommand(input) {
      const id = "ctrl-" + input.requestId;
      journal.set(id, { ...plain(input.packet), kind: "command", to: input.puppetId });
      return id;
    },
    acknowledgeControlCommand(requestId, peer) {
      acked.push({ requestId, peer });
      return journal.delete("ctrl-" + requestId);
    },
    cancelControlCommand(requestId, peer) {
      cancelled.push({ requestId, peer });
      return journal.delete("ctrl-" + requestId);
    }
  };
  const puppeteer = window.PuppetClientPuppeteerCore.create({
    id: "1",
    ...(Number.isFinite(options.requestTimeoutMs)
      ? { requestTimeoutMs: options.requestTimeoutMs } : {})
  });
  // Expose a minimal DOM only for cleanup after UI construction was skipped.
  context.document = { getElementById: () => null };
  const responses = [];
  puppeteer.onResponse(message => responses.push(plain(message)));
  puppeteer.setAuthorization(id => id === "2" || id === "3");
  puppeteer.attachTransport(transport);
  puppeteer.syncBondedParticipants([
    { memberNumber: "2", name: "Puppet Two" },
    { memberNumber: "3", name: "Puppet Three" }
  ]);
  // Complete the initial control-state sync requests so each focused test
  // starts with only the timers it creates itself.
  for (const packet of sent.filter(item => item.command === "controlState.get")) {
    assert.ok(handler);
    handler({
      protocol: "PUPPET/1", version: 1, kind: "response", from: packet.to, to: "1",
      requestId: packet.requestId, feature: "control-sync", command: "controlState.get",
      status: "ok", result: { controls: [] }
    });
  }
  responses.length = 0;
  sent.length = 0;
  return {
    window, store, puppeteer, sent, responses, journal, acked, cancelled, transportState,
    timers, timerCount: () => timers.count(),
    deliver(packet) {
      assert.ok(handler);
      handler({ protocol: "PUPPET/1", version: 1, ...packet });
    },
    stop() { puppeteer.stop(); }
  };
}

const PAYLOAD = { blockSelfEscape: false, blockTyingOthers: false, blockCommunication: true };

test("Puppeteer requests are persisted before send, queued offline, superseded safely and confirmed by revision", () => {
  const env = createPuppeteerHarness();
  env.transportState.online = false;
  const first = env.puppeteer.sendCommand("sedate.set", PAYLOAD, "2");
  assert.equal(typeof first, "string");
  assert.equal(env.journal.size, 1, "command is queued in the durable journal");
  const firstRecord = env.store.getRequestedControl("2", "sedate");
  assert.equal(firstRecord.status, "pending");
  assert.equal(firstRecord.revision, 1);
  assert.equal(firstRecord.applied, false);
  assert.equal(firstRecord.operationId, first);
  assert.ok(env.sent.some(packet => packet.requestId === first && packet.controlRevision === 1 &&
    packet.operationId === first && packet.to === "2"));
  assert.ok(env.responses.some(message => message.requestId === first && message.status === "queued"),
    "offline state is reported as queued, never confirmed");

  // A newer change supersedes the old request, removes its journal entry, and
  // creates revision 2 without waiting for the offline Puppet.
  env.transportState.online = true;
  const second = env.puppeteer.sendCommand("sedate.set", {
    blockSelfEscape: true, blockTyingOthers: false, blockCommunication: true
  }, "2");
  assert.notEqual(second, first);
  assert.equal(env.journal.has("ctrl-" + first), false, "old queued request is cancelled");
  assert.equal(env.journal.has("ctrl-" + second), true);
  assert.equal(env.cancelled.some(item => item.requestId === first && item.peer === "2"), true);
  assert.equal(env.store.getRequestedControl("2", "sedate").revision, 2);
  assert.equal(env.store.getRequestedControl("2", "sedate").status, "pending");

  // Late response for the superseded revision is ignored.
  env.deliver({
    kind: "response", from: "2", to: "1", requestId: first, feature: "",
    command: "sedate.set", status: "ok", result: PAYLOAD,
    controlId: "sedate", controlRevision: 1, relationshipId: "bond:out"
  });
  assert.equal(env.store.getRequestedControl("2", "sedate").revision, 2);
  assert.equal(env.store.getRequestedControl("2", "sedate").status, "pending");

  // A response with a mismatching revision is rejected.
  env.deliver({
    kind: "response", from: "2", to: "1", requestId: second, feature: "",
    command: "sedate.set", status: "ok", result: PAYLOAD,
    controlId: "sedate", controlRevision: 1, relationshipId: "bond:out"
  });
  assert.equal(env.store.getRequestedControl("2", "sedate").status, "pending");
  assert.equal(env.acked.length, 0);

  // Matching confirmation moves the requested record to confirmed/applied and
  // acknowledges the durable journal entry for the addressed peer only.
  env.deliver({
    kind: "response", from: "2", to: "1", requestId: second, feature: "",
    command: "sedate.set", status: "ok",
    result: { blockSelfEscape: true, blockTyingOthers: false, blockCommunication: true },
    controlId: "sedate", controlRevision: 2, relationshipId: "bond:out"
  });
  const confirmed = env.store.getRequestedControl("2", "sedate");
  assert.equal(confirmed.status, "confirmed");
  assert.equal(confirmed.applied, true);
  assert.equal(confirmed.revision, 2);
  assert.equal(env.journal.has("ctrl-" + second), false, "journal acknowledged after confirmation");
  assert.deepEqual(plain(env.acked), [{ requestId: second, peer: "2" }]);
  assert.ok(env.store.getControlHistory().some(entry => entry.status === "confirmed" && entry.operationId === second));
  // Puppet 3 is isolated.
  assert.equal(env.store.getRequestedControl("3", "sedate"), null);
  env.stop();
});

test("control-state snapshot merges newer Puppet records and never downgrades a newer requested revision", () => {
  const env = createPuppeteerHarness();
  const requestId = env.puppeteer.sendCommand("luck.set", { enabled: true, luck: 25 }, "2");
  env.deliver({
    kind: "response", from: "2", to: "1", requestId, feature: "", command: "luck.set",
    status: "ok", result: { enabled: true, luck: 25 },
    controlId: "luck", controlRevision: 1, relationshipId: "bond:out"
  });
  assert.equal(env.store.getRequestedControl("2", "luck").revision, 1);

  // Force a sync request and capture its request id.
  env.sent.length = 0;
  assert.equal(env.puppeteer.syncControlsForParticipant("2", true), true);
  const sync = env.sent.find(packet => packet.command === "controlState.get");
  assert.ok(sync, "sync sends a read-only controlState.get command");
  // Newer authoritative record on the Puppet arrives.
  env.deliver({
    kind: "response", from: "2", to: "1", requestId: sync.requestId,
    feature: "control-sync", command: "controlState.get", status: "ok",
    result: {
      relationshipId: "bond:out", puppetAccountId: "2",
      controls: [
        { controlId: "luck", enabled: true, revision: 4, status: "active",
          payload: { enabled: true, luck: 75 }, applied: true, appliedAt: 10,
          updatedAt: 10, operationId: "puppet-side-4" },
        { controlId: "sedate", enabled: true, revision: 2, status: "active",
          payload: PAYLOAD, applied: true, appliedAt: 20, updatedAt: 20,
          operationId: "puppet-side-s" }
      ]
    }
  });
  assert.equal(env.store.getRequestedControl("2", "luck").revision, 4);
  assert.equal(env.store.getRequestedControl("2", "luck").payload.luck, 75);
  assert.equal(env.store.getRequestedControl("2", "luck").status, "confirmed");
  assert.equal(env.store.getRequestedControl("2", "sedate").revision, 2);
  assert.equal(env.store.getRequestedControl("2", "sedate").status, "confirmed");

  // An older snapshot cannot roll the requested revision back.
  env.sent.length = 0;
  env.puppeteer.syncControlsForParticipant("2", true);
  const older = env.sent.find(packet => packet.command === "controlState.get");
  env.deliver({
    kind: "response", from: "2", to: "1", requestId: older.requestId,
    feature: "control-sync", command: "controlState.get", status: "ok",
    result: {
      relationshipId: "bond:out", puppetAccountId: "2",
      controls: [{ controlId: "luck", enabled: false, revision: 1, status: "disabled",
        payload: {}, applied: false, appliedAt: null, updatedAt: 1, operationId: "old" }]
    }
  });
  assert.equal(env.store.getRequestedControl("2", "luck").revision, 4);
  assert.equal(env.store.getRequestedControl("2", "luck").payload.luck, 75);
  env.stop();
});

test("cancelling pending controls for an ended tether keeps another Puppet's queue intact", () => {
  const env = createPuppeteerHarness();
  env.transportState.online = true;
  const two = env.puppeteer.sendCommand("luck.set", { enabled: true, luck: 10 }, "2");
  const three = env.puppeteer.sendCommand("luck.set", { enabled: true, luck: 20 }, "3");
  env.puppeteer.cancelPendingForPeer("2", "RELATIONSHIP_ENDED");
  assert.equal(env.journal.has("ctrl-" + two), false);
  assert.equal(env.journal.has("ctrl-" + three), true, "other Puppet queue remains");
  assert.ok(env.responses.some(message => message.requestId === two && message.status === "error" &&
    message.error.code === "RELATIONSHIP_ENDED"));
  env.stop();
});

function fireScheduledTimers(env) {
  for (const [id, entry] of [...env.timers.scheduled]) {
    env.timers.scheduled.delete(id);
    clearTimeout(id);
    entry.fn();
  }
}

test("retirePeerForRoleSwap cancels old peer timers, queued controls and stale responses only", () => {
  const env = createPuppeteerHarness({ requestTimeoutMs: 30 });
  const selections = [];
  env.puppeteer.onSelectionChange(participant => selections.push(participant ? participant.id : null));
  assert.equal(env.puppeteer.selectParticipant("2"), true);
  assert.equal(env.puppeteer.getSelectedParticipant().id, "2");
  const two = env.puppeteer.sendCommand("luck.set", { enabled: true, luck: 25 }, "2");
  const three = env.puppeteer.sendCommand("luck.set", { enabled: true, luck: 75 }, "3");
  assert.equal(env.puppeteer.syncControlsForParticipant("2", true), true);
  const syncTwo = env.sent.filter(packet => packet.command === "controlState.get" && packet.to === "2").at(-1);
  assert.ok(syncTwo);
  assert.equal(env.journal.has("ctrl-" + two), true);
  assert.equal(env.journal.has("ctrl-" + three), true);
  assert.equal(env.timerCount(), 3, "two command timeouts and one control sync timeout are pending");
  const before = env.responses.length;

  assert.equal(env.puppeteer.retirePeerForRoleSwap("2", { transactionId: "tx-swap" }), true);
  assert.equal(env.puppeteer.getSelectedParticipant(), null, "old peer selection is cleared");
  assert.equal(selections.at(-1), null);
  assert.equal(env.timerCount(), 1, "old peer command and sync timers were cleared");
  assert.equal(env.journal.has("ctrl-" + two), false, "old peer queued control is cancelled");
  assert.equal(env.journal.has("ctrl-" + three), true, "other peer queue is preserved");
  assert.equal(env.cancelled.filter(item => item.requestId === two).length, 1,
    "queued control is cancelled once for the old peer");
  assert.equal(env.cancelled.some(item => item.requestId === three), false);
  const cancelledResponses = env.responses.slice(before).filter(message => message.requestId === two);
  assert.equal(cancelledResponses.length, 1);
  assert.equal(cancelledResponses[0].status, "error");
  assert.equal(cancelledResponses[0].error.code, "ROLE_SWAPPED");
  assert.equal(env.responses.slice(before).some(message => message.requestId === syncTwo.requestId), false,
    "internal control sync cancellation does not emit a stale timeout or error response");

  // Late confirmations and control snapshots for the retired role are ignored.
  env.deliver({
    kind: "response", from: "2", to: "1", requestId: two, feature: "", command: "luck.set",
    status: "ok", result: { enabled: true, luck: 25 }, controlId: "luck",
    controlRevision: 1, relationshipId: "bond:out"
  });
  env.deliver({
    kind: "response", from: "2", to: "1", requestId: syncTwo.requestId,
    feature: "control-sync", command: "controlState.get", status: "ok",
    result: {
      relationshipId: "bond:out", puppetAccountId: "2",
      controls: [{ controlId: "luck", enabled: true, revision: 9, status: "active",
        payload: { enabled: true, luck: 99 }, applied: true, appliedAt: 10, updatedAt: 10,
        operationId: "late-sync" }]
    }
  });
  assert.equal(env.store.getRequestedControl("2", "luck").status, "pending");
  assert.equal(env.store.getRequestedControl("2", "luck").revision, 1);
  assert.equal(env.acked.length, 0, "late response does not acknowledge a cancelled journal entry");

  // Clearing the old sync throttle permits immediate resync for the new role.
  env.sent.length = 0;
  assert.equal(env.puppeteer.syncControlsForParticipant("2", false), true);
  const resync = env.sent.find(packet => packet.command === "controlState.get");
  assert.ok(resync && resync.requestId !== syncTwo.requestId);

  fireScheduledTimers(env);
  assert.equal(env.responses.some(message => message.requestId === two && message.status === "timeout"), false,
    "old command timeout never fires after retirement");
  assert.equal(env.responses.some(message => message.requestId === syncTwo.requestId && message.status === "timeout"), false,
    "old control sync timeout never fires after retirement");
  assert.equal(env.responses.some(message => message.requestId === three && message.status === "timeout"), true,
    "other peer's command timeout still fires");
  env.stop();
  assert.equal(env.timerCount(), 0, "no pending timers remain after stop");
});

test("retirePeerForRoleSwap keeps another selected Puppet and its pending control intact", () => {
  const env = createPuppeteerHarness({ requestTimeoutMs: 1000 });
  assert.equal(env.puppeteer.selectParticipant("3"), true);
  const two = env.puppeteer.sendCommand("luck.set", { enabled: true, luck: 10 }, "2");
  const three = env.puppeteer.sendCommand("luck.set", { enabled: true, luck: 20 }, "3");
  assert.equal(env.timerCount(), 2);
  assert.equal(env.puppeteer.retirePeerForRoleSwap("2"), true);
  assert.equal(env.puppeteer.getSelectedParticipant().id, "3", "another target stays selected");
  assert.equal(env.journal.has("ctrl-" + two), false);
  assert.equal(env.journal.has("ctrl-" + three), true);
  assert.equal(env.timerCount(), 1, "only the other Puppet's pending timeout remains");
  assert.equal(env.puppeteer.retirePeerForRoleSwap(""), false);
  env.stop();
});

test("failed requested records keep saved control state in readSettings while reporting failure status", () => {
  const env = createPuppeteerHarness();
  env.puppeteer.setControlSetting("luck", "state", { enabled: true, luck: 37 }, "2");
  env.window.PuppetBondSession = null;
  env.transportState.online = false;
  assert.throws(
    () => env.puppeteer.sendCommand("luck.set", { enabled: false, luck: 37 }, "2"),
    /Transport could not send the command/
  );
  const record = env.store.getRequestedControl("2", "luck");
  assert.equal(record.status, "failed");
  assert.equal(record.payload.enabled, false);
  assert.deepEqual(plain(env.puppeteer.getControlSetting("luck", "state", null, "2")),
    { enabled: true, luck: 37 }, "the failed payload does not replace restored saved state");
  assert.equal(env.puppeteer.getControlSetting("luck", "controlStatus", null, "2"), "failed");
  assert.equal(env.puppeteer.getControlSetting("luck", "controlError", null, "2"),
    "Transport could not send the command.");
  env.stop();
});

test("legacy empty Speech Controls clear records keep saved rules visible while full disabled configs are honoured", () => {
  const env = createPuppeteerHarness();
  const saved = {
    enabled: true,
    blockedWords: ["forbidden"],
    replacements: [{ from: "hate", to: "like", mode: "chance", chance: 100, everyN: 2 }],
    shouting: { enabled: true, threshold: 70 },
    maxWords: { enabled: true, value: 12 },
    minWords: { enabled: false, value: 1 },
    maxCharsPerWord: { enabled: true, value: 20 }
  };
  env.store.setControlSetting("speech-controls", "2", "state", saved);
  assert.deepEqual(plain(env.puppeteer.getControlSetting("speech-controls", "state", null, "2")), saved,
    "saved configuration is returned with its raw savedState copy");
  assert.deepEqual(plain(env.puppeteer.getControlSetting("speech-controls", "savedState", null, "2")), saved);

  function saveRecord(overrides) {
    env.store.saveRequestedControl({
      schemaVersion: 1,
      controlId: "speech-controls",
      enabled: false,
      puppetAccountId: "2",
      puppeteerAccountId: "1",
      relationshipId: "bond:out",
      revision: 2,
      updatedAt: Date.now(),
      updatedBy: "1",
      source: "puppeteer",
      status: "confirmed",
      payload: {},
      applied: true,
      operationId: "legacy-clear-2",
      ...overrides
    });
  }

  // Older clients / legacy restore records cleared Speech Controls with an
  // empty payload. That empty object must not shadow the saved rules.
  saveRecord({});
  const legacy = plain(env.puppeteer.getControlSetting("speech-controls", "state", null, "2"));
  assert.deepEqual(legacy, { ...saved, enabled: false },
    "the workspace sees the saved rules with activation off, never an empty config");
  assert.equal(env.puppeteer.getControlSetting("speech-controls", "controlStatus", null, "2"), "confirmed");
  assert.equal(env.puppeteer.getControlSetting("speech-controls", "controlApplied", null, "2"), true);
  assert.deepEqual(plain(env.puppeteer.getControlSetting("speech-controls", "savedState", null, "2")), saved,
    "persistent saved rules remain untouched by the shadowing record");
  assert.deepEqual(plain(env.store.getControlSettings("speech-controls", "2").state), saved);

  // A failed legacy clear does not even disable the runtime view.
  saveRecord({ revision: 3, status: "failed", applied: false, lastError: "Failed.", operationId: "legacy-failed-3" });
  assert.deepEqual(plain(env.puppeteer.getControlSetting("speech-controls", "state", null, "2")), saved,
    "failed legacy clear falls back to the saved enabled configuration");
  assert.equal(env.puppeteer.getControlSetting("speech-controls", "controlStatus", null, "2"), "failed");
  assert.equal(env.puppeteer.getControlSetting("speech-controls", "controlError", null, "2"), "Failed.");

  // Current clients send the complete disabled configuration.
  const disabled = { ...saved, enabled: false };
  saveRecord({ revision: 4, payload: disabled, status: "confirmed", applied: true, operationId: "full-disabled-4" });
  assert.deepEqual(plain(env.puppeteer.getControlSetting("speech-controls", "state", null, "2")), disabled,
    "a full disabled payload is authoritative on the workspace surface");
  assert.equal(env.puppeteer.getControlSetting("speech-controls", "controlStatus", null, "2"), "confirmed");
  env.stop();
});

function createUiHarness() {
  function matchesSelector(node, selector) {
    if (selector === "button[data-feature]") {
      return node.tagName === "BUTTON" && node.dataset && node.dataset.feature !== undefined;
    }
    if (selector.startsWith("[aria-label=")) {
      const expected = selector.slice("[aria-label='".length, -2);
      return node.attributes && node.attributes["aria-label"] === expected;
    }
    const attributeMatch = selector.match(/^([a-z0-9]+)\[([a-z0-9-]+)\]$/i);
    if (attributeMatch) {
      return node.tagName === attributeMatch[1].toUpperCase() &&
        node.getAttribute(attributeMatch[2]) !== undefined;
    }
    if (selector.startsWith("[data-")) {
      const key = selector.slice(1, -1).replace(/^data-/, "");
      return !!node.dataset && node.dataset[key] !== undefined;
    }
    if (selector.startsWith("#")) return node.id === selector.slice(1);
    if (selector.startsWith(".")) return String(node.className || "").split(" ").includes(selector.slice(1));
    return node.tagName === selector.toUpperCase();
  }
  function walk(node, output = []) {
    output.push(node);
    for (const child of node.children || []) walk(child, output);
    return output;
  }
  class FakeElement {
    constructor(tag) {
      this.tagName = String(tag).toUpperCase();
      this.children = [];
      this.parent = null;
      this.attributes = {};
      this.listeners = {};
      this.className = "";
      this.id = "";
      this.hidden = false;
      this.disabled = false;
      this.textContent = "";
      this.title = "";
      this.type = "";
      this.dataset = {};
      this.style = {};
      this.tabIndex = 0;
      this.offsetWidth = 0;
      this.offsetHeight = 0;
      const self = this;
      this.classList = {
        toggle(name, value) {
          const set = new Set(String(self.className || "").split(" ").filter(Boolean));
          if (value === undefined ? !set.has(name) : value) set.add(name);
          else set.delete(name);
          self.className = [...set].join(" ");
        }
      };
    }
    setAttribute(name, value) { this.attributes[name] = String(value); }
    getAttribute(name) { return this.attributes[name]; }
    addEventListener(type, handler) { (this.listeners[type] ||= []).push(handler); }
    removeEventListener(type, handler) {
      const list = this.listeners[type];
      if (list) this.listeners[type] = list.filter(item => item !== handler);
    }
    dispatch(type, event = {}) {
      for (const handler of [...(this.listeners[type] || [])]) {
        handler({ target: this, preventDefault() {}, ...event });
      }
    }
    click() { if (!this.disabled) this.dispatch("click"); }
    append(...nodes) { for (const node of nodes) this.appendChild(node); }
    appendChild(node) {
      if (node.parent) node.remove();
      node.parent = this;
      this.children.push(node);
      return node;
    }
    replaceChildren(...nodes) {
      for (const child of [...this.children]) child.parent = null;
      this.children = [];
      for (const node of nodes) this.appendChild(node);
    }
    remove() {
      if (!this.parent) return;
      this.parent.children = this.parent.children.filter(item => item !== this);
      this.parent = null;
    }
    querySelectorAll(selector) {
      return walk(this).filter(node => node !== this && matchesSelector(node, selector));
    }
    querySelector(selector) {
      return walk(this).find(node => node !== this && matchesSelector(node, selector)) || null;
    }
    get firstChild() { return this.children[0] || null; }
    get lastChild() { return this.children[this.children.length - 1] || null; }
    closest() { return null; }
    focus() {}
    setPointerCapture() {}
    getBoundingClientRect() { return { left: 0, top: 0 }; }
  }

  const timers = createTimerTracker();
  const head = new FakeElement("head");
  const body = new FakeElement("body");
  const document = {
    head, body, documentElement: head,
    createElement(tag) { return new FakeElement(tag); },
    getElementById(id) {
      return [...walk(body), ...walk(head)].find(node => node.id === id) || null;
    }
  };
  const window = {
    console, document,
    localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    Player: { MemberNumber: "1" },
    innerWidth: 1200, innerHeight: 800,
    Date, Math,
    setTimeout: timers.setTimeout, clearTimeout: timers.clearTimeout,
    PuppetClientLayers: {},
    PuppetClientPuppeteer: { placeholder: true },
    addEventListener() {}, removeEventListener() {}
  };
  const context = vm.createContext({
    window, document, console, Date, Math,
    setTimeout: timers.setTimeout, clearTimeout: timers.clearTimeout,
    innerWidth: 1200, innerHeight: 800,
    addEventListener() {}, removeEventListener() {}
  });
  vm.runInContext(sources.puppeteer, context, { filename: "Core/Puppeteer-Core.js" });
  const actions = [];
  const sent = [];
  let handler = null;
  window.PuppetBondSession = {
    handleAction(input) { actions.push(plain(input)); return { ok: true }; }
  };
  const transport = {
    subscribe(fn) { handler = fn; return () => { if (handler === fn) handler = null; }; },
    send(packet) { sent.push(plain(packet)); return true; }
  };
  const puppeteer = window.PuppetClientPuppeteerCore.create({ id: "1" });
  puppeteer.setAuthorization(id => id === "2" || id === "3");
  puppeteer.attachTransport(transport);
  puppeteer.syncBondedParticipants([
    { memberNumber: "2", name: "Puppet Two" },
    { memberNumber: "3", name: "Puppet Three" }
  ]);
  const buttons = () => body.querySelectorAll("button");
  return {
    window, body, document, puppeteer, sent, actions, timers,
    timerCount: () => timers.count(),
    buttons,
    findButton: titleStart => buttons().find(button => String(button.title || "").startsWith(titleStart)) || null,
    stop() { puppeteer.stop(); }
  };
}

test("retirePeerForRoleSwap clears only the old peer's action gate and stops stale countdown callbacks", () => {
  const env = createUiHarness();
  assert.equal(env.puppeteer.selectParticipant("2"), true);
  const swapTwo = env.findButton("Transfer control of Puppet Two");
  const releaseThree = env.findButton("Release Puppet Three");
  assert.ok(swapTwo && releaseThree);
  swapTwo.click();
  releaseThree.click();
  assert.equal(swapTwo.disabled, true);
  assert.equal(releaseThree.disabled, true);
  assert.match(swapTwo.textContent, /^Transfer Control \(/);
  assert.match(releaseThree.textContent, /^Release \(/);
  assert.equal(env.timerCount(), 1, "one shared gate tick timer is scheduled");

  assert.equal(env.puppeteer.retirePeerForRoleSwap("2", { transactionId: "tx-swap" }), true);
  assert.equal(env.puppeteer.getSelectedParticipant(), null, "selected old peer is cleared");
  assert.equal(swapTwo.disabled, false, "old peer gate button is reset");
  assert.equal(swapTwo.textContent, "Transfer Control");
  assert.equal(env.timerCount(), 1, "another Puppet's countdown keeps the tick timer alive");
  const remainingRelease = env.findButton("Release Puppet Three");
  assert.ok(remainingRelease && remainingRelease.disabled === true);
  assert.match(remainingRelease.textContent, /^Release \(/);
  assert.equal(env.actions.length, 0, "cancelled countdown never runs its old action");

  assert.equal(env.puppeteer.retirePeerForRoleSwap("3"), true);
  assert.equal(env.timerCount(), 0, "retiring the last gate stops the shared tick timer");
  const resetRelease = env.findButton("Release Puppet Three");
  assert.ok(resetRelease && resetRelease.disabled === false);
  assert.equal(resetRelease.textContent, "Release");
  assert.equal(env.actions.length, 0);
  env.stop();
});
