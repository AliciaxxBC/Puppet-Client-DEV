"use strict";

// End-to-end multiplayer coverage for Puppet Size across real Puppet-Core,
// Puppeteer-Core, Storage, PUPPET/1 transport and a mocked Bondage Club player:
// authenticated apply, malformed/unauthorised rejection, rapid latest intent,
// stale command rejection, reconnect restore, unlock/reset and cleanup.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const root = path.resolve(__dirname, "..");
const read = relative => {
  const full = path.join(root, relative);
  return fs.existsSync(full) ? fs.readFileSync(full, "utf8") : null;
};
const plain = value => (value === undefined ? undefined : JSON.parse(JSON.stringify(value)));
const silentConsole = { info() {}, warn() {}, error() {}, log() {} };

async function flush(count = 8) {
  for (let i = 0; i < count; i += 1) await new Promise(resolve => setImmediate(resolve));
}

async function waitFor(label, check, attempts = 200) {
  for (let i = 0; i < attempts; i += 1) {
    const value = check();
    if (value) return value;
    await flush(2);
  }
  throw new Error("Timed out waiting for " + label);
}

function requireSource(relative) {
  const source = read(relative);
  assert.ok(source, "missing source file: " + relative);
  return source;
}

const PUPPET_ID = "2";
const PUPPETEER_ID = "1";
const BOND_ID = "bond:puppet-size-e2e";

function createMockBC(options = {}) {
  const hooks = new Map();
  let hookSeq = 0;
  const refreshCalls = [];
  const hookInstalls = [];
  const modApi = {
    hookFunction(name, priority, callback) {
      const id = ++hookSeq;
      const entry = { id, name, priority, callback };
      const list = hooks.get(name) || [];
      list.push(entry);
      hooks.set(name, list);
      hookInstalls.push({ name, priority });
      return () => {
        const current = hooks.get(name) || [];
        const index = current.indexOf(entry);
        if (index >= 0) current.splice(index, 1);
      };
    }
  };

  let assetName = options.assetName === undefined ? "H0950" : options.assetName;
  let zoom = options.zoom === undefined ? 0.95 : options.zoom;
  let forceFullHeight = false;

  function heightItem(name, ratio) {
    if (!name) return null;
    return {
      Asset: { Name: name, Group: { Name: "Height" }, ZoomModifier: ratio, Category: "Appearance" },
      Group: "Height",
      Property: {}
    };
  }
  function makeCharacter(memberNumber) {
    return {
      MemberNumber: memberNumber,
      Name: "Player" + memberNumber,
      Appearance: [],
      HeightRatio: 1,
      HeightModifier: 0,
      HeightRatioProportion: 1,
      VisualSettings: {},
      IsPlayer() { return this === game.player; }
    };
  }
  const player = makeCharacter(Number(PUPPET_ID));
  const other = makeCharacter(999);
  other.Appearance = [heightItem("H0980", 0.98)];
  other.HeightRatio = 0.98;
  player.ExtensionSettings = options.extensionSettings ? plain(options.extensionSettings) : {};

  function applyAppearance() {
    const item = heightItem(assetName, zoom);
    player.Appearance = item ? [item] : [];
    player.VisualSettings = { ForceFullHeight: forceFullHeight };
  }
  applyAppearance();
  player.HeightRatio = forceFullHeight ? 1 : (assetName ? Math.max(0, Math.min(1, zoom)) : 1);

  function runHook(name, args, fallback) {
    const list = (hooks.get(name) || []).slice().sort((a, b) => b.priority - a.priority);
    let next = fallback;
    for (let i = list.length - 1; i >= 0; i -= 1) {
      const callback = list[i].callback;
      const previous = next;
      next = nextArgs => callback(nextArgs, previous);
    }
    return next(args);
  }

  const game = {
    player,
    other,
    modApi,
    hooks,
    hookInstalls,
    setHeight(name, ratio) {
      assetName = name;
      zoom = ratio;
      applyAppearance();
    },
    hookCount: () => (hooks.get("CharacterAppearanceSetHeightModifiers") || []).length,
    totalHookCount: () => [...hooks.values()].reduce((sum, list) => sum + list.length, 0),
    refreshCalls: () => refreshCalls,
    refreshCount: () => refreshCalls.length,
    resetRefreshCount() { refreshCalls.length = 0; },
    installGlobals(window) {
      window.Player = player;
      window.InventoryGet = (character, group) => {
        if (group !== "Height" || !character || !Array.isArray(character.Appearance)) return null;
        return character.Appearance.find(item => item && item.Asset && item.Asset.Group && item.Asset.Group.Name === "Height") || null;
      };
      window.CharacterAppearanceSetHeightModifiers = function CharacterAppearanceSetHeightModifiers(character) {
        return runHook("CharacterAppearanceSetHeightModifiers", [character], args => {
          const target = args[0];
          if (!target) return undefined;
          if (target === player) {
            const base = forceFullHeight ? 1 : (assetName ? zoom : 1);
            target.HeightRatio = Math.max(0, Math.min(1, base));
          } else {
            const item = (target.Appearance || []).find(entry =>
              entry && entry.Asset && entry.Asset.Group && entry.Asset.Group.Name === "Height");
            target.HeightRatio = item ? Math.max(0, Math.min(1, Number(item.Asset.ZoomModifier) || 1)) : 1;
          }
          return undefined;
        });
      };
      window.CharacterRefresh = function CharacterRefresh(character, push, refreshDialog) {
        refreshCalls.push({ character, push: push === true, refreshDialog });
        window.CharacterAppearanceSetHeightModifiers(character);
      };
      window.PuppetClientModSDK = { api: modApi };
    }
  };
  return game;
}

function createPuppetSide(options = {}) {
  const game = createMockBC({
    assetName: options.assetName,
    zoom: options.zoom,
    extensionSettings: options.extensionSettings
  });
  const window = {
    console: silentConsole,
    Character: [game.player, game.other],
    Date, Math, JSON, Object, Array, Number, String, Boolean, RegExp, Map, Set, Promise,
    setTimeout, clearTimeout,
    localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    ServerPlayerExtensionSettingsSync() {}
  };
  window.window = window;
  game.installGlobals(window);
  const context = vm.createContext({
    window, console: silentConsole, Date, Math, JSON, Object, Array, Number, String, Boolean,
    RegExp, Map, Set, Promise, setTimeout, clearTimeout
  });
  for (const file of [
    "Core/Layers.js", "Core/Compatibility.js", "Core/Control-State.js", "Core/Storage.js",
    "Core/Puppet-Core.js", "Core/Puppet-Features.js",
    "Features/Puppet-Size-Shared.js", "Features/Puppet-Size-BC.js", "Features/Executors/Puppet-Size.js"
  ]) {
    vm.runInContext(requireSource(file), context, { filename: file });
  }
  const store = window.PuppetClientStorage.create(PUPPET_ID);
  window.PuppetClientAccountStore = store;
  const relationship = store.getRelationshipRecord();
  relationship.parent = { memberNumber: PUPPETEER_ID, bondId: BOND_ID };
  store.saveRelationshipRecord(relationship);

  let subscriber = null;
  let outbound = () => false;
  const sent = [];
  const puppet = window.PuppetClientPuppetCore.create({
    id: PUPPET_ID,
    store,
    authorizePuppeteer: id => String(id) === PUPPETEER_ID
  });
  window.PuppetClientPuppet = puppet;
  const installs = window.PuppetClientPuppetFeatures.compose(puppet);
  puppet.attachTransport({
    subscribe(fn) { subscriber = fn; return () => { if (subscriber === fn) subscriber = null; }; },
    send(packet) {
      const copy = plain(packet);
      sent.push(copy);
      try { outbound(copy); } catch (error) { console.warn("[test puppet transport]", error); }
      return true;
    }
  });
  return {
    window, context, game, player: game.player, store, puppet, sent, installs,
    received: null,
    setOutbound(fn) { outbound = typeof fn === "function" ? fn : () => false; },
    receive(packet) {
      assert.ok(subscriber, "puppet transport subscriber must be attached");
      subscriber(plain(packet));
    },
    presence() {
      for (let i = sent.length - 1; i >= 0; i -= 1) {
        const packet = sent[i];
        if (packet.kind === "presence" && packet.metadata && packet.metadata.puppetSize) {
          return packet.metadata.puppetSize;
        }
      }
      return null;
    },
    restore: () => puppet.restorePersistedCommands(),
    extensionSettings: () => plain(game.player.ExtensionSettings),
    stop() {
      try { window.PuppetClientPuppetFeatures.stop(); } catch {}
      try { puppet.stop(); } catch {}
    }
  };
}


async function createPair(options = {}) {
  let puppeteerSide = null;
  let puppetSide = null;
  let puppeteerReceiveHandler = null;

  puppetSide = createPuppetSide({
    assetName: options.assetName,
    zoom: options.zoom,
    extensionSettings: options.puppetExtensionSettings
  });
  puppetSide.setOutbound(packet => {
    if (puppeteerReceiveHandler) puppeteerReceiveHandler(plain(packet));
  });

  // Build a Puppeteer env whose transport keeps its subscriber so both sides
  // can exchange real PUPPET/1 packets.
  const player = { MemberNumber: Number(PUPPETEER_ID), ExtensionSettings: {} };
  const window = {
    console: silentConsole,
    Player: player,
    Date, Math, JSON, Object, Array, Number, String, Boolean, RegExp, Map, Set, Promise,
    setTimeout, clearTimeout,
    localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    ServerPlayerExtensionSettingsSync() {},
    PuppetBondSession: {
      controlCommandQueued() { return true; },
      controlCommandCompleted() { return true; },
      cancelControlCommand() { return true; },
      queueControlCommand() { return "ctrl-queued"; },
      acknowledgeControlCommand() { return true; }
    }
  };
  window.window = window;
  const context = vm.createContext({
    window, console: silentConsole, Date, Math, JSON, Object, Array, Number, String, Boolean,
    RegExp, Map, Set, Promise, setTimeout, clearTimeout
  });
  for (const file of [
    "Core/Layers.js", "Core/Compatibility.js", "Core/Control-State.js", "Core/Storage.js",
    "Core/Puppeteer-Core.js"
  ]) {
    vm.runInContext(requireSource(file), context, { filename: file });
  }
  const store = window.PuppetClientStorage.create(PUPPETEER_ID);
  window.PuppetClientAccountStore = store;
  const relationship = store.getRelationshipRecord();
  relationship.children = [{ memberNumber: PUPPET_ID, bondId: BOND_ID }];
  store.saveRelationshipRecord(relationship);
  const puppeteer = window.PuppetClientPuppeteerCore.create({ id: PUPPETEER_ID });
  window.PuppetClientPuppeteer = puppeteer;
  context.document = { getElementById: () => null, querySelector: () => null };
  const responses = [];
  const responseUnsub = puppeteer.onResponse(message => responses.push(plain(message)));
  puppeteer.setAuthorization(id => String(id) === PUPPET_ID);
  const sent = [];
  let puppeteerToPuppet = packet => puppetSide.receive(packet);
  puppeteer.attachTransport({
    subscribe(fn) { puppeteerReceiveHandler = fn; return () => { if (puppeteerReceiveHandler === fn) puppeteerReceiveHandler = null; }; },
    send(packet) {
      const copy = plain(packet);
      sent.push(copy);
      try { puppeteerToPuppet(copy); } catch (error) { console.warn("[test puppeteer transport]", error); }
      return true;
    }
  });
  puppeteerSide = {
    window, context, store, puppeteer, responses, sent, responseUnsub,
    stop() {
      try { responseUnsub?.(); } catch {}
      try { puppeteer.stop(); } catch {}
    }
  };
  puppeteerSide.puppeteer.syncBondedParticipants([{ memberNumber: PUPPET_ID, name: "Puppet Two" }]);
  await waitFor("initial control-state sync", () =>
    responses.some(message => message.command === "controlState.get" && message.status === "ok"));
  await flush(12);
  responses.length = 0;
  sent.length = 0;
  puppetSide.sent.length = 0;
  assert.equal(puppeteerSide.puppeteer.selectParticipant(PUPPET_ID), true, "Puppet is bonded and selectable");

  async function sendSet(payload, requestOptions = {}) {
    const beforeResponses = responses.length;
    const requestId = puppeteerSide.puppeteer.sendCommand("puppetSize.set", payload, PUPPET_ID);
    const response = await waitFor(
      "response for " + requestId + " " + JSON.stringify(payload),
      () => responses.slice(beforeResponses).find(message => String(message.requestId) === String(requestId))
    );
    await flush(8);
    return { requestId, response };
  }

  async function sendRawToPuppet(packet) {
    const before = puppetSide.sent.length;
    puppetSide.receive({
      protocol: "PUPPET/1", version: 1, kind: "command",
      from: PUPPETEER_ID, to: PUPPET_ID, sentAt: Date.now(),
      ...packet
    });
    await flush(16);
    return puppetSide.sent.slice(before);
  }

  return {
    puppetSide,
    puppeteerSide,
    get puppet() { return puppetSide; },
    get puppeteer() { return puppeteerSide.puppeteer; },
    get responses() { return responses; },
    get puppetSent() { return puppetSide.sent; },
    get puppeteerSent() { return sent; },
    get store() { return puppeteerSide.store; },
    sendSet,
    sendRawToPuppet,
    async reloadPuppet() {
      const settings = puppetSide.extensionSettings();
      puppetSide.stop();
      const next = createPuppetSide({ extensionSettings: settings, assetName: options.assetName, zoom: options.zoom });
      puppetSide = next;
      puppetSide.setOutbound(packet => {
        if (puppeteerReceiveHandler) puppeteerReceiveHandler(plain(packet));
      });
      puppeteerToPuppet = packet => puppetSide.receive(packet);
      const restored = await puppetSide.restore();
      return { restored, puppetSide: next };
    },
    stop() {
      try { puppetSide.stop(); } catch {}
      try { puppeteerSide.stop(); } catch {}
    }
  };
}

test("authenticated set applies on the Puppet, confirms, announces presence and rejects malformed or unauthorised commands", async () => {
  const pair = await createPair();
  try {
    const { puppetSide, puppeteer, store } = pair;
    assert.equal(puppetSide.installs.length, 1);
    assert.equal(puppetSide.installs[0].installed, true, JSON.stringify(puppetSide.installs[0]));
    assert.equal(puppetSide.game.hookCount(), 0);
    assert.equal(puppetSide.player.HeightRatio, 0.95);

    const before = puppetSide.sent.length;
    const { requestId, response } = await pair.sendSet({ adjustmentCm: -40, lockEnabled: true });
    assert.equal(response.status, "ok", JSON.stringify(response.error));
    assert.equal(response.controlId, "puppet-size");
    assert.equal(response.result.adjustmentCm, -40);
    assert.equal(response.result.lockEnabled, true);
    assert.equal(response.result.targetRatio, 0.75);
    assert.equal(response.result.effectiveHeightCm, 125);
    assert.equal(response.result.hookActive, true);

    // Puppet-side effect: hook installed once, local-only refresh, native Height item untouched.
    assert.equal(puppetSide.game.hookCount(), 1);
    assert.equal(puppetSide.game.hookInstalls.length, 1);
    assert.equal(puppetSide.game.hookInstalls[0].name, "CharacterAppearanceSetHeightModifiers");
    assert.equal(puppetSide.game.hookInstalls[0].priority, 1000);
    assert.equal(puppetSide.player.HeightRatio, 0.75);
    assert.equal(puppetSide.player.HeightModifier, 0);
    assert.equal(puppetSide.player.HeightRatioProportion, 1);
    assert.equal(puppetSide.player.Appearance[0].Asset.Name, "H0950");
    assert.equal(puppetSide.player.Appearance[0].Asset.ZoomModifier, 0.95);
    const refreshes = puppetSide.game.refreshCalls();
    assert.equal(refreshes.length, 1);
    assert.equal(refreshes[0].push, false, "refresh must stay local (no server sync)");
    assert.equal(refreshes[0].refreshDialog, false);

    // Response precedes the presence snapshot for the same command.
    const packets = puppetSide.sent.slice(before);
    const responseIndex = packets.findIndex(packet => packet.kind === "response" && packet.requestId === requestId);
    const presenceIndex = packets.findIndex(packet => packet.kind === "presence" && packet.metadata && packet.metadata.puppetSize);
    assert.ok(responseIndex >= 0 && presenceIndex >= 0);
    assert.ok(responseIndex < presenceIndex, "response is sent before presence");
    assert.equal(packets[presenceIndex].metadata.puppetSize.targetRatio, 0.75);
    assert.equal(packets[presenceIndex].metadata.puppetSize.hookActive, true);

    // Controller presence metadata and record confirmations are consistent.
    const selected = puppeteer.getSelectedParticipant();
    assert.ok(selected.metadata.puppetSize, "presence metadata reaches the Puppeteer");
    assert.equal(selected.metadata.puppetSize.adjustmentCm, -40);
    assert.equal(selected.metadata.puppetSize.effectiveHeightCm, 125);
    const requested = store.getRequestedControl(PUPPET_ID, "puppet-size");
    assert.equal(requested.enabled, true);
    assert.equal(requested.payload.adjustmentCm, -40);
    assert.equal(requested.payload.lockEnabled, true);
    const imposed = puppetSide.store.getImposedControl(PUPPETEER_ID, "puppet-size");
    assert.equal(imposed.enabled, true);
    assert.equal(imposed.revision, requested.revision);
    assert.equal(imposed.payload.adjustmentCm, -40);

    // Malformed values are rejected by the Puppet without changing the target.
    const malformed = await pair.sendSet({ adjustmentCm: 15, lockEnabled: true });
    assert.equal(malformed.response.status, "error");
    assert.equal(puppetSide.player.HeightRatio, 0.75, "malformed command leaves the applied size untouched");
    assert.equal(puppetSide.game.hookCount(), 1);
    assert.equal(puppetSide.store.getImposedControl(PUPPETEER_ID, "puppet-size").payload.adjustmentCm, -40);

    // A command from an unauthorised sender is ignored before reaching the executor.
    const sentBeforeEvil = puppetSide.sent.length;
    const packetsAfterEvil = await pair.sendRawToPuppet({
      from: "999", requestId: "evil-req", command: "puppetSize.set",
      controlId: "puppet-size", controlRevision: 99, operationId: "evil-op",
      payload: { adjustmentCm: -150, lockEnabled: true }
    });
    assert.equal(packetsAfterEvil.filter(packet => packet.requestId === "evil-req").length, 0,
      "unauthorised requests get no response");
    assert.equal(puppetSide.sent.length, sentBeforeEvil, "unauthorised requests produce no traffic");
    assert.equal(puppetSide.player.HeightRatio, 0.75, "unauthorised request cannot change the size");
    assert.equal(puppetSide.game.hookCount(), 1);

    // The Puppeteer core also refuses to send when the tether is not authorised.
    puppeteer.setAuthorization(() => false);
    assert.throws(() => puppeteer.sendCommand("puppetSize.set", { adjustmentCm: 0, lockEnabled: false }, PUPPET_ID),
      /verified Puppet tether/i);
    puppeteer.setAuthorization(id => String(id) === PUPPET_ID);

    // Native height changes and pose-style external refreshes still run the locked delta.
    puppetSide.player.HeightModifier = -120;
    puppetSide.player.HeightRatioProportion = 0.35;
    puppetSide.game.setHeight("H0900", 0.9);
    puppetSide.game.resetRefreshCount();
    puppetSide.window.CharacterRefresh(puppetSide.player, true, false);
    assert.equal(puppetSide.player.HeightRatio, 0.7, "0.90 native + (-40 cm * 0.005) = 0.70");
    assert.equal(puppetSide.player.HeightModifier, -120, "vertical positioning is preserved");
    assert.equal(puppetSide.player.HeightRatioProportion, 0.35);
    assert.equal(puppetSide.game.hookCount(), 1, "native height change does not duplicate hooks");
    assert.equal(puppetSide.game.refreshCount(), 1);
  } finally {
    pair.stop();
  }
});

test("rapid changes settle on latest intent, stale revisions are rejected and unlocked/reset clears the override", async () => {
  const pair = await createPair();
  try {
    const { puppetSide, puppeteer, store } = pair;
    const payloads = [
      { adjustmentCm: -10, lockEnabled: true },
      { adjustmentCm: -50, lockEnabled: true },
      { adjustmentCm: -100, lockEnabled: true },
      { adjustmentCm: -30, lockEnabled: true }
    ];
    const ids = payloads.map(payload => puppeteer.sendCommand("puppetSize.set", payload, PUPPET_ID));
    const lastId = ids[ids.length - 1];
    const finalResponse = await waitFor("latest rapid response", () =>
      pair.responses.find(message => String(message.requestId) === String(lastId) && message.status === "ok"));
    assert.equal(finalResponse.result.adjustmentCm, -30);
    assert.equal(finalResponse.result.effectiveHeightCm, 135);
    await flush(20);

    assert.equal(puppetSide.player.HeightRatio, 0.8, "latest intent (-30 cm) wins: 0.95 - 0.15 = 0.80");
    assert.equal(puppetSide.game.hookCount(), 1, "rapid changes never duplicate the hook");
    assert.ok(Number.isInteger(puppetSide.game.refreshCount()) && puppetSide.game.refreshCount() >= 1);
    const latestImposed = puppetSide.store.getImposedControl(PUPPETEER_ID, "puppet-size");
    assert.equal(latestImposed.payload.adjustmentCm, -30);
    assert.equal(latestImposed.enabled, true);
    const latestRequested = store.getRequestedControl(PUPPET_ID, "puppet-size");
    assert.equal(latestRequested.payload.adjustmentCm, -30);
    assert.equal(latestRequested.status, "confirmed");

    // Stale/out-of-order revision delivered directly to the Puppet is rejected.
    const beforeStale = puppetSide.store.getImposedControl(PUPPETEER_ID, "puppet-size");
    const stalePackets = await pair.sendRawToPuppet({
      from: PUPPETEER_ID, requestId: "stale-rev", command: "puppetSize.set",
      controlId: "puppet-size", controlRevision: Math.max(1, beforeStale.revision - 1),
      operationId: "stale-op", payload: { adjustmentCm: -150, lockEnabled: true }
    });
    const staleResponse = stalePackets.find(packet => packet.kind === "response" && packet.requestId === "stale-rev");
    assert.ok(staleResponse, "stale revision receives an error response");
    assert.notEqual(staleResponse.status, "ok");
    assert.equal(puppetSide.player.HeightRatio, 0.8, "stale command cannot overwrite newer intent");
    assert.equal(puppetSide.store.getImposedControl(PUPPETEER_ID, "puppet-size").payload.adjustmentCm, -30);
    assert.equal(puppetSide.game.hookCount(), 1);

    // Stale response at the Puppeteer for an already-completed requestId does not alter records.
    const sentBefore = pair.responses.length;
    puppetSide.receive({
      protocol: "PUPPET/1", version: 1, kind: "response",
      from: PUPPET_ID, to: PUPPETEER_ID, requestId: "unknown-request",
      command: "puppetSize.set", feature: "puppet-size", status: "ok",
      result: { adjustmentCm: 40, lockEnabled: true }
    });
    await flush(6);
    assert.equal(pair.responses.length, sentBefore, "unsolicited/stale response is ignored by the Puppeteer core");
    assert.equal(store.getRequestedControl(PUPPET_ID, "puppet-size").payload.adjustmentCm, -30);

    // Reset (0 cm, lock off) removes the hook and returns normal BC appearance.
    const reset = await pair.sendSet({ adjustmentCm: 0, lockEnabled: false });
    assert.equal(reset.response.status, "ok", JSON.stringify(reset.response.error));
    assert.equal(reset.response.result.hookActive, false);
    assert.equal(reset.response.result.effectiveHeightCm, 165);
    assert.equal(puppetSide.player.HeightRatio, 0.95);
    assert.equal(puppetSide.game.hookCount(), 0, "reset removes the feature hook");
    const lastRefresh = puppetSide.game.refreshCalls().at(-1);
    assert.equal(lastRefresh.push, false, "reset refresh stays local");
    assert.equal(puppetSide.store.getImposedControl(PUPPETEER_ID, "puppet-size").enabled, false);
    assert.equal(store.getRequestedControl(PUPPET_ID, "puppet-size").enabled, false);
    const resetPresence = puppetSide.presence();
    assert.equal(resetPresence && resetPresence.hookActive, false);
  } finally {
    pair.stop();
  }
});

test("reconnect restores a locked Puppet Size, unlock persists, and reload does not duplicate hooks", async () => {
  const pair = await createPair({ assetName: "H0950", zoom: 0.95 });
  try {
    const locked = await pair.sendSet({ adjustmentCm: -60, lockEnabled: true });
    assert.equal(locked.response.status, "ok");
    assert.equal(pair.puppet.player.HeightRatio, 0.65);
    assert.equal(pair.puppet.game.hookCount(), 1);

    const reloaded = await pair.reloadPuppet();
    assert.ok(reloaded.restored.includes("puppet-size"), "enabled lock is restored on reload");
    assert.equal(reloaded.puppetSide.player.HeightRatio, 0.65, "restored lock reapplies the visual size");
    assert.equal(reloaded.puppetSide.game.hookCount(), 1, "restore installs exactly one hook");
    assert.equal(reloaded.puppetSide.player.Appearance[0].Asset.Name, "H0950",
      "native height remains untouched across reload");
    const restoredPresence = reloaded.puppetSide.presence();
    // Presence may not be announced during restore; the provider snapshot is authoritative.
    assert.equal(reloaded.puppetSide.puppet.getPresence().puppetSize.hookActive, true);
    assert.equal(reloaded.puppetSide.puppet.getPresence().puppetSize.targetRatio, 0.65);

    const secondRestore = await reloaded.puppetSide.restore();
    assert.ok(secondRestore.includes("puppet-size"));
    assert.equal(reloaded.puppetSide.game.hookCount(), 1, "repeat restore never accumulates modifiers/hooks");
    assert.equal(reloaded.puppetSide.player.HeightRatio, 0.65);

    // The returning Puppeteer can unlock the restored runtime.
    const unlock = await pair.sendSet({ adjustmentCm: -60, lockEnabled: false });
    assert.equal(unlock.response.status, "ok", JSON.stringify(unlock.response.error));
    assert.equal(unlock.response.result.hookActive, false);
    assert.equal(reloaded.puppetSide.player.HeightRatio, 0.95);
    assert.equal(reloaded.puppetSide.game.hookCount(), 0, "unlocking removes the feature hook");
    const unlockRefresh = reloaded.puppetSide.game.refreshCalls().at(-1);
    assert.equal(unlockRefresh.push, false, "unlock refresh is local-only");
    assert.equal(reloaded.puppetSide.store.getImposedControl(PUPPETEER_ID, "puppet-size").enabled, false);

    const afterUnlockReload = await pair.reloadPuppet();
    assert.equal(afterUnlockReload.restored.includes("puppet-size"), false,
      "disabled/unlocked record is not replayed on reload");
    assert.equal(afterUnlockReload.puppetSide.game.hookCount(), 0);
    assert.equal(afterUnlockReload.puppetSide.player.HeightRatio, 0.95);

    // Re-lock then verify feature lifecycle cleanup restores appearance and hooks.
    const relock = await pair.sendSet({ adjustmentCm: -40, lockEnabled: true });
    assert.equal(relock.response.status, "ok");
    assert.equal(afterUnlockReload.puppetSide.player.HeightRatio, 0.75);
    assert.equal(afterUnlockReload.puppetSide.game.hookCount(), 1);
    afterUnlockReload.puppetSide.stop();
    assert.equal(afterUnlockReload.puppetSide.game.hookCount(), 0, "feature cleanup removes the height hook");
    assert.equal(afterUnlockReload.puppetSide.player.HeightRatio, 0.95, "feature cleanup restores normal height");
    afterUnlockReload.puppetSide.game.resetRefreshCount();
    afterUnlockReload.puppetSide.window.CharacterRefresh(afterUnlockReload.puppetSide.player, false, false);
    assert.equal(afterUnlockReload.puppetSide.player.HeightRatio, 0.95, "no stale hook survives cleanup");
    assert.equal(afterUnlockReload.puppetSide.game.hookCount(), 0);
  } finally {
    pair.stop();
  }
});

test("repeated identical sets avoid extra refreshes and transport traffic stays bounded", async () => {
  const pair = await createPair();
  try {
    const { puppetSide, puppeteerSent } = pair;
    const first = await pair.sendSet({ adjustmentCm: -40, lockEnabled: true });
    assert.equal(first.response.status, "ok");
    assert.equal(puppetSide.game.refreshCount(), 1);
    assert.equal(puppetSide.game.hookCount(), 1);

    // Native pose/external refresh does not trigger feature-originated refreshes.
    puppetSide.game.resetRefreshCount();
    puppetSide.player.HeightModifier = -60;
    puppetSide.player.HeightRatioProportion = 0.5;
    puppetSide.window.CharacterRefresh(puppetSide.player, true, true);
    assert.equal(puppetSide.player.HeightRatio, 0.75);
    assert.equal(puppetSide.game.refreshCount(), 1, "only BC's own refresh ran");
    assert.equal(puppetSide.game.hookCount(), 1);

    const sentBefore = puppetSide.sent.length;
    const puppeteerSentBefore = puppeteerSent.length;
    const second = await pair.sendSet({ adjustmentCm: -40, lockEnabled: true });
    assert.equal(second.response.status, "ok");
    assert.equal(puppetSide.game.hookCount(), 1, "identical set does not duplicate the hook");
    // Only BC's one refresh from the earlier external call is present; executor
    // apply is a no-op for the same state and does not force another redraw.
    assert.equal(puppetSide.game.refreshCount(), 1, "identical set performs no extra CharacterRefresh");
    assert.equal(puppetSide.player.HeightRatio, 0.75);

    const puppeteerPackets = puppeteerSent.slice(puppeteerSentBefore);
    assert.equal(puppeteerPackets.length, 1, "one controller command per intent");
    assert.equal(puppeteerPackets[0].command, "puppetSize.set");
    assert.equal(puppeteerPackets[0].feature, "");
    const puppetPackets = puppetSide.sent.slice(sentBefore).filter(packet => packet.kind !== "command");
    assert.equal(puppetPackets.filter(packet => packet.kind === "response").length, 1);
    assert.ok(puppetPackets.filter(packet => packet.kind === "presence").length >= 1);
    await flush(12);
    const extraPuppetPackets = puppetSide.sent.slice(sentBefore + puppetPackets.length);
    assert.equal(extraPuppetPackets.length, 0, "no background presence or polling traffic after settling");

    // Other characters in the room are not affected by the Player hook.
    const otherRatio = puppetSide.game.other.HeightRatio;
    puppetSide.window.CharacterRefresh(puppetSide.game.other, false, false);
    assert.equal(puppetSide.game.other.HeightRatio, otherRatio);
    assert.equal(puppetSide.player.HeightRatio, 0.75);
  } finally {
    pair.stop();
  }
});
