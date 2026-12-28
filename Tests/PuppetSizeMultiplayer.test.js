"use strict";

// Multiplayer coverage for Task 53 Puppet Size across real Puppet-Core,
// Puppeteer-Core, Storage and PUPPET/1 transport plus a mocked Echo/BC
// appearance pipeline. It verifies what is synchronised, what a receiver with
// Puppet Client + Echo renders, what stock Echo without Puppet Client does on
// current BC (no render hook: documented limitation), and what a receiver
// without Echo sees.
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
const ECHO_GROUP = "额外身高_Luzi";
const ECHO_STEP_ITEMS = Object.freeze({
  "-40": "身高减40cm", "-30": "身高减30cm", "-20": "身高减20cm", "-10": "身高减10cm",
  "10": "身高加10cm", "20": "身高加20cm", "30": "身高加30cm", "40": "身高加40cm"
});
const ECHO_ALL_ASSETS = Object.values(ECHO_STEP_ITEMS).concat(["缩小地上", "缩小浮空"]);
const PUPPET_ID = "2";
const PUPPETEER_ID = "1";
const BOND_ID = "bond:puppet-size-multiplayer";

async function flush(count = 12) {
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

function createMockBC(options = {}) {
  const hooks = new Map();
  let hookSeq = 0;
  const hookInstalls = [];
  const refreshCalls = [];
  const syncCalls = [];
  const itemUpdateCalls = [];
  const writeCalls = [];
  const removeCalls = [];
  let echoEnabled = options.echoEnabled !== false;
  let currentAsset = options.assetName === undefined ? "H0950" : options.assetName;
  let currentZoom = options.zoom === undefined ? 0.95 : options.zoom;
  let forceFullHeight = false;

  const heightCatalog = {};
  for (let value = 900; value <= 1000; value += 10) {
    const name = "H" + String(value).padStart(4, "0");
    heightCatalog[name] = {
      Name: name,
      Group: { Name: "Height", Family: "Female3DCG" },
      ZoomModifier: value / 1000,
      Difficulty: 0,
      DefaultColor: []
    };
  }
  const echoCatalog = {};
  for (const name of ECHO_ALL_ASSETS) {
    echoCatalog[name] = {
      Name: name,
      Group: { Name: ECHO_GROUP, Family: "Female3DCG" },
      ZoomModifier: 1,
      Difficulty: 0,
      DefaultColor: [],
      Value: 0
    };
  }

  function heightItem(name, ratio) {
    if (!name) return null;
    return {
      Asset: { Name: name, Group: { Name: "Height", Family: "Female3DCG" }, ZoomModifier: ratio },
      Group: "Height",
      Color: [],
      Property: {},
      Difficulty: 0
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
  player.ExtensionSettings = options.extensionSettings ? plain(options.extensionSettings) : {};
  other.Appearance = [heightItem("H0980", 0.98)];
  other.HeightRatio = 0.98;

  function rebuildPlayerHeight() {
    const extras = player.Appearance.filter(item =>
      item && item.Asset && item.Asset.Group && item.Asset.Group.Name !== "Height");
    const item = heightItem(currentAsset, currentZoom);
    player.Appearance = (item ? [item] : []).concat(extras);
    player.VisualSettings = { ForceFullHeight: forceFullHeight };
  }
  rebuildPlayerHeight();
  player.HeightRatio = currentZoom;

  function assetFor(family, group, name) {
    if (group === "Height") return heightCatalog[name] || null;
    if (group === ECHO_GROUP) return echoEnabled ? (echoCatalog[name] || null) : null;
    return null;
  }

  function findItem(character, group) {
    if (!character || !Array.isArray(character.Appearance)) return null;
    return character.Appearance.find(item =>
      item && item.Asset && item.Asset.Group && item.Asset.Group.Name === group) || null;
  }

  function removeItem(character, group) {
    character.Appearance = character.Appearance.filter(item =>
      !(item && item.Asset && item.Asset.Group && item.Asset.Group.Name === group));
  }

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

  function baseHeight(character) {
    if (!character) return;
    if (forceFullHeight) {
      character.HeightRatio = 1;
      return;
    }
    const item = findItem(character, "Height");
    const zoomValue = item && item.Asset ? Number(item.Asset.ZoomModifier) : 1;
    character.HeightRatio = Math.max(0, Math.min(1, Number.isFinite(zoomValue) ? zoomValue : 1));
  }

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
  const hook = (name, args) => runHook(name, args, nextArgs => {
    baseHeight(nextArgs[0]);
    return undefined;
  });

  const game = {
    player,
    other,
    modApi,
    hooks,
    hookInstalls,
    setHeight(name, ratio) {
      currentAsset = name;
      currentZoom = ratio;
      rebuildPlayerHeight();
    },
    refreshCalls: () => refreshCalls,
    refreshCount: () => refreshCalls.length,
    syncCalls: () => syncCalls.length,
    itemUpdateCalls: () => itemUpdateCalls,
    writeCalls: () => writeCalls,
    removeCalls: () => removeCalls,
    resetCounts() {
      refreshCalls.length = 0;
      syncCalls.length = 0;
      itemUpdateCalls.length = 0;
      writeCalls.length = 0;
      removeCalls.length = 0;
    },
    hookCount: () => (hooks.get("CharacterAppearanceSetHeightModifiers") || []).length,
    totalHookCount: () => [...hooks.values()].reduce((sum, list) => sum + list.length, 0),
    addEchoItem(character, name, color) {
      const asset = assetFor("Female3DCG", ECHO_GROUP, name);
      if (!asset) return null;
      removeItem(character, ECHO_GROUP);
      const item = {
        Asset: asset, Group: ECHO_GROUP, Color: Array.isArray(color) ? color.slice() : [],
        Property: {}, Difficulty: 0
      };
      character.Appearance.push(item);
      return item;
    },
    installGlobals(window) {
      window.Player = player;
      window.Character = [player, other];
      window.InventoryGet = (character, group) => findItem(character, group);
      window.AssetGet = (family, group, name) => assetFor(family, group, name);
      window.AssetGroupGet = (family, group) => {
        if (group === "Height") return { Name: "Height" };
        if (group === ECHO_GROUP) return echoEnabled ? { Name: ECHO_GROUP } : null;
        return null;
      };
      window.InventoryWear = (character, assetName, group, color, difficulty, member, craft, refresh) => {
        const asset = assetFor("Female3DCG", group, assetName);
        if (!asset) return null;
        removeItem(character, group);
        const item = {
          Asset: asset, Group: group,
          Color: Array.isArray(color) ? color.slice() : [],
          Property: {}, Difficulty: Number(difficulty) || 0
        };
        character.Appearance.push(item);
        writeCalls.push({ character, assetName, group });
        if (refresh === true) window.CharacterRefresh(character, true, false);
        return item;
      };
      window.InventoryRemove = (character, group, refresh) => {
        removeItem(character, group);
        removeCalls.push({ character, group });
        if (refresh === true) window.CharacterRefresh(character, true, false);
      };
      window.CharacterAppearanceSetHeightModifiers = function CharacterAppearanceSetHeightModifiers(character) {
        return hook("CharacterAppearanceSetHeightModifiers", [character]);
      };
      window.CharacterRefresh = function CharacterRefresh(character, push, refreshDialog) {
        refreshCalls.push({ character, push: push === true, refreshDialog });
        window.CharacterAppearanceSetHeightModifiers(character);
      };
      window.ServerPlayerAppearanceSync = function ServerPlayerAppearanceSync() {
        syncCalls.push({});
      };
      window.ChatRoomCharacterItemUpdate = function ChatRoomCharacterItemUpdate(character, group) {
        itemUpdateCalls.push({ character, group });
      };
      window.PuppetClientModSDK = { api: modApi };
    }
  };
  return game;
}

function createPuppetSide(options = {}) {
  const game = createMockBC(options);
  const window = {
    console: silentConsole,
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
    extensionSettings: options.puppetExtensionSettings,
    echoEnabled: options.echoEnabled
  });
  puppetSide.setOutbound(packet => {
    if (puppeteerReceiveHandler) puppeteerReceiveHandler(plain(packet));
  });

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

  async function sendSet(payload) {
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
      const next = createPuppetSide({
        extensionSettings: settings, assetName: options.assetName, zoom: options.zoom,
        echoEnabled: options.echoEnabled
      });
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

test("sender syncs one Echo item; Echo-only stock receiver limitation, PC+Echo receiver render and no-Echo drop are explicit", async () => {
  const pair = await createPair();
  try {
    const sender = pair.puppetSide;
    assert.equal(sender.game.hookCount(), 1, "one receiver render hook is active when Echo is detected");
    assert.equal(sender.player.HeightRatio, 0.95);
    assert.equal(sender.game.syncCalls(), 0);
    assert.equal(sender.player.Appearance.some(item => item.Asset.Group.Name === ECHO_GROUP), false);

    const applied = await pair.sendSet({ adjustmentCm: -40, lockEnabled: true });
    assert.equal(applied.response.status, "ok", JSON.stringify(applied.response.error));
    assert.equal(applied.response.result.adjustmentCm, -40);
    assert.equal(applied.response.result.effectiveHeightCm, 149);
    assert.equal(applied.response.result.targetRatio, 0.87);
    assert.equal(applied.response.result.applied, true);
    assert.equal(applied.response.result.synchronised, true);
    assert.equal(applied.response.result.effectiveAdjustmentCm, -40);
    assert.equal(applied.response.result.echoAvailable, true);
    assert.equal(applied.response.result.echoMode, "echo-items");
    assert.equal(applied.response.result.clamped, false);

    // Sender appearance: stock Echo hidden asset, native Height untouched.
    assert.equal(sender.player.HeightRatio, 0.87);
    const worn = sender.player.Appearance.find(item => item.Asset.Group.Name === ECHO_GROUP);
    assert.equal(worn.Asset.Name, "身高减40cm");
    assert.equal(sender.player.Appearance.find(item => item.Asset.Group.Name === "Height").Asset.Name, "H0950");
    assert.equal(sender.player.HeightModifier, 0);
    assert.equal(sender.player.HeightRatioProportion, 1);
    assert.equal(sender.game.refreshCalls().length, 1);
    assert.equal(sender.game.refreshCalls()[0].push, false, "refresh stays local");
    assert.equal(sender.game.refreshCalls()[0].refreshDialog, false);
    assert.equal(sender.game.syncCalls(), 1, "one appearance sync packet for the item change");
    assert.equal(sender.game.itemUpdateCalls().length, 1, "one room item update for the Echo group");
    assert.equal(sender.game.itemUpdateCalls()[0].group, ECHO_GROUP);
    assert.equal(sender.game.itemUpdateCalls()[0].character, sender.player);
    assert.equal(sender.game.hookInstalls.length, 1);
    assert.equal(sender.game.hookInstalls[0].name, "CharacterAppearanceSetHeightModifiers");
    assert.equal(sender.game.hookInstalls[0].priority, 1000);

    assert.equal(sender.presence().effectiveHeightCm, 149);
    assert.equal(sender.presence().applied, true);
    assert.equal(sender.presence().synchronised, true);

    // The network representation is the normal BC appearance item for the Echo group.
    const syncedAppearance = {
      MemberNumber: sender.player.MemberNumber,
      HeightAsset: "H0950",
      EchoItem: { Group: worn.Group, Name: worn.Asset.Name, Color: plain(worn.Color) }
    };
    assert.deepEqual(syncedAppearance.EchoItem, { Group: ECHO_GROUP, Name: "身高减40cm", Color: [] });

    // Receiver 1: Echo installed, NO Puppet Client. Current stock Echo only
    // hooking the dead CharacterAppearanceGetCurrentValue function cannot
    // render its hidden height item on current BC. The synced item is accepted
    // by Echo's asset catalog, but BC's refresh leaves the native height.
    const echoOnlyReceiver = createMockBC({ echoEnabled: true });
    const stockWindow = {};
    echoOnlyReceiver.installGlobals(stockWindow);
    const accepted = echoOnlyReceiver.addEchoItem(echoOnlyReceiver.other, syncedAppearance.EchoItem.Name);
    assert.ok(accepted, "Echo on the receiver resolves the custom asset");
    echoOnlyReceiver.other.Appearance.find(item => item.Asset.Group.Name === "Height").Asset.Name = "H0950";
    echoOnlyReceiver.other.Appearance.find(item => item.Asset.Group.Name === "Height").Asset.ZoomModifier = 0.95;
    // Simulate the stock Echo hook registered on the deprecated function that
    // current BC no longer calls during CharacterRefresh.
    let deadStockEchoHookCalls = 0;
    echoOnlyReceiver.modApi.hookFunction("CharacterAppearanceGetCurrentValue", 0, () => {
      deadStockEchoHookCalls += 1;
    });
    stockWindow.CharacterRefresh(echoOnlyReceiver.other, false, false);
    assert.equal(deadStockEchoHookCalls, 0,
      "BC refresh never invokes the dead CharacterAppearanceGetCurrentValue hook");
    assert.equal(echoOnlyReceiver.other.HeightRatio, 0.95,
      "stock Echo without Puppet Client currently shows native height (documented limitation)");

    // Receiver 2: Echo + Puppet Client. The same synced item is rendered by the
    // additive Mod SDK hook, with no appearance write, sync or room update.
    const pcEchoReceiver = createPuppetSide();
    try {
      assert.equal(pcEchoReceiver.game.hookCount(), 1);
      assert.equal(pcEchoReceiver.game.other.HeightRatio, 0.98);
      pcEchoReceiver.game.addEchoItem(pcEchoReceiver.game.other, syncedAppearance.EchoItem.Name);
      pcEchoReceiver.game.resetCounts();
      pcEchoReceiver.window.CharacterRefresh(pcEchoReceiver.game.other, false, false);
      assert.equal(pcEchoReceiver.game.other.HeightRatio, 0.90, "PC + Echo receiver renders 0.98 native + -40 cm Echo delta");
      assert.equal(pcEchoReceiver.game.other.Appearance.find(item => item.Asset.Group.Name === ECHO_GROUP).Asset.Name,
        "身高减40cm");
      assert.equal(pcEchoReceiver.game.refreshCalls().length, 1, "only BC's own refresh ran");
      assert.equal(pcEchoReceiver.game.syncCalls(), 0, "receiver sends no appearance sync feedback");
      assert.equal(pcEchoReceiver.game.itemUpdateCalls().length, 0, "receiver sends no room item update feedback");
      assert.equal(pcEchoReceiver.game.writeCalls().length, 0, "receiver never rewrites the remote appearance");
      assert.equal(pcEchoReceiver.game.hookCount(), 1, "receiver hook count stays one");

      // A PC receiver cannot render an item its own Echo installation does not know.
      const noEchoPc = createPuppetSide({ echoEnabled: false });
      try {
        assert.equal(noEchoPc.game.hookCount(), 0, "no hook is installed when Echo is absent");
        const dropped = noEchoPc.game.addEchoItem(noEchoPc.game.other, "身高减40cm");
        assert.equal(dropped, null, "unknown Echo asset is dropped by BC without Echo");
        noEchoPc.window.CharacterRefresh(noEchoPc.game.other, false, false);
        assert.equal(noEchoPc.game.other.HeightRatio, 0.98, "receiver without Echo stays at native height");
      } finally { noEchoPc.stop(); }
    } finally { pcEchoReceiver.stop(); }

    // +40 cm remains +40 cm on both sender and PC+Echo receiver (ratio 1.03).
    const grown = await pair.sendSet({ adjustmentCm: 40, lockEnabled: true });
    assert.equal(grown.response.status, "ok");
    assert.equal(grown.response.result.effectiveHeightCm, 181);
    assert.equal(grown.response.result.appliedAdjustmentCm, 40);
    assert.equal(grown.response.result.clamped, false);
    assert.equal(sender.player.HeightRatio, 1.03);
    assert.equal(sender.player.Appearance.find(item => item.Asset.Group.Name === ECHO_GROUP).Asset.Name, "身高加40cm");
    const grownReceiver = createPuppetSide();
    try {
      grownReceiver.game.addEchoItem(grownReceiver.game.other, "身高加40cm");
      grownReceiver.window.CharacterRefresh(grownReceiver.game.other, false, false);
      assert.equal(grownReceiver.game.other.HeightRatio, 1.06, "0.98 native + 0.08 Echo delta = 1.06");
    } finally { grownReceiver.stop(); }

    // -150 cm clamps truthfully to the highest representable stock Echo step.
    const clamped = await pair.sendSet({ adjustmentCm: -150, lockEnabled: true });
    assert.equal(clamped.response.status, "ok");
    assert.equal(clamped.response.result.adjustmentCm, -150);
    assert.equal(clamped.response.result.representableAdjustmentCm, -40);
    assert.equal(clamped.response.result.effectiveAdjustmentCm, -40);
    assert.equal(clamped.response.result.effectiveHeightCm, 149);
    assert.equal(clamped.response.result.echoClamped, true);
    assert.equal(sender.player.HeightRatio, 0.87);
    assert.equal(sender.player.Appearance.find(item => item.Asset.Group.Name === ECHO_GROUP).Asset.Name, "身高减40cm");

    // Unlock removes only the Echo item and keeps the native height baseline.
    const unlocked = await pair.sendSet({ adjustmentCm: -150, lockEnabled: false });
    assert.equal(unlocked.response.status, "ok");
    assert.equal(unlocked.response.result.applied, false);
    assert.equal(unlocked.response.result.lockEnabled, false);
    assert.equal(unlocked.response.result.adjustmentCm, -150);
    assert.equal(sender.player.HeightRatio, 0.95);
    assert.equal(sender.player.Appearance.some(item => item.Asset.Group.Name === ECHO_GROUP), false);
    assert.equal(sender.player.Appearance.find(item => item.Asset.Group.Name === "Height").Asset.Name, "H0950");
    assert.equal(sender.game.hookCount(), 1, "receiver hook stays while Echo is present");
  } finally {
    pair.stop();
  }
});

test("authenticated set applies on the Puppet, confirms, announces presence and rejects malformed or unauthorised commands", async () => {
  const pair = await createPair();
  try {
    const { puppetSide, puppeteer, store } = pair;
    assert.equal(puppetSide.installs.length, 1);
    assert.equal(puppetSide.installs[0].installed, true, JSON.stringify(puppetSide.installs[0]));
    assert.equal(puppetSide.game.hookCount(), 1);
    assert.equal(puppetSide.player.HeightRatio, 0.95);

    const before = puppetSide.sent.length;
    puppetSide.game.resetCounts();
    const { requestId, response } = await pair.sendSet({ adjustmentCm: -40, lockEnabled: true });
    assert.equal(response.status, "ok", JSON.stringify(response.error));
    assert.equal(response.controlId, "puppet-size");
    assert.equal(response.result.adjustmentCm, -40);
    assert.equal(response.result.lockEnabled, true);
    assert.equal(response.result.targetRatio, 0.87);
    assert.equal(response.result.effectiveHeightCm, 149);
    assert.equal(response.result.hookActive, true);
    assert.equal(puppetSide.game.hookCount(), 1);
    assert.equal(puppetSide.game.hookInstalls.length, 1);
    assert.equal(puppetSide.player.HeightRatio, 0.87);
    assert.equal(puppetSide.player.HeightModifier, 0);
    assert.equal(puppetSide.player.HeightRatioProportion, 1);
    assert.equal(puppetSide.player.Appearance.find(item => item.Asset.Group.Name === "Height").Asset.Name, "H0950");
    assert.equal(puppetSide.player.Appearance.find(item => item.Asset.Group.Name === ECHO_GROUP).Asset.Name, "身高减40cm");
    const refreshes = puppetSide.game.refreshCalls();
    assert.equal(refreshes.length, 1);
    assert.equal(refreshes[0].push, false);
    assert.equal(refreshes[0].refreshDialog, false);
    assert.equal(puppetSide.game.syncCalls(), 1);
    assert.equal(puppetSide.game.itemUpdateCalls().length, 1);

    const packets = puppetSide.sent.slice(before);
    const responseIndex = packets.findIndex(packet => packet.kind === "response" && packet.requestId === requestId);
    const presenceIndex = packets.findIndex(packet => packet.kind === "presence" && packet.metadata && packet.metadata.puppetSize);
    assert.ok(responseIndex >= 0 && presenceIndex >= 0);
    assert.ok(responseIndex < presenceIndex, "response is sent before presence");
    assert.equal(packets[presenceIndex].metadata.puppetSize.targetRatio, 0.87);
    assert.equal(packets[presenceIndex].metadata.puppetSize.effectiveHeightCm, 149);
    assert.equal(packets[presenceIndex].metadata.puppetSize.hookActive, true);

    const selected = puppeteer.getSelectedParticipant();
    assert.ok(selected.metadata.puppetSize);
    assert.equal(selected.metadata.puppetSize.adjustmentCm, -40);
    assert.equal(selected.metadata.puppetSize.effectiveHeightCm, 149);
    const requested = store.getRequestedControl(PUPPET_ID, "puppet-size");
    assert.equal(requested.enabled, true);
    assert.equal(requested.payload.adjustmentCm, -40);
    assert.equal(requested.payload.lockEnabled, true);
    const imposed = puppetSide.store.getImposedControl(PUPPETEER_ID, "puppet-size");
    assert.equal(imposed.enabled, true);
    assert.equal(imposed.revision, requested.revision);
    assert.equal(imposed.payload.adjustmentCm, -40);

    const malformed = await pair.sendSet({ adjustmentCm: 15, lockEnabled: true });
    assert.equal(malformed.response.status, "error");
    assert.equal(puppetSide.player.HeightRatio, 0.87, "malformed command leaves the applied size untouched");
    assert.equal(puppetSide.game.hookCount(), 1);
    assert.equal(puppetSide.store.getImposedControl(PUPPETEER_ID, "puppet-size").payload.adjustmentCm, -40);

    const sentBeforeEvil = puppetSide.sent.length;
    const packetsAfterEvil = await pair.sendRawToPuppet({
      from: "999", requestId: "evil-req", command: "puppetSize.set",
      controlId: "puppet-size", controlRevision: 99, operationId: "evil-op",
      payload: { adjustmentCm: -150, lockEnabled: true }
    });
    assert.equal(packetsAfterEvil.filter(packet => packet.requestId === "evil-req").length, 0);
    assert.equal(puppetSide.sent.length, sentBeforeEvil, "unauthorised requests produce no traffic");
    assert.equal(puppetSide.player.HeightRatio, 0.87);
    assert.equal(puppetSide.game.hookCount(), 1);

    puppeteer.setAuthorization(() => false);
    assert.throws(() => puppeteer.sendCommand("puppetSize.set", { adjustmentCm: 0, lockEnabled: false }, PUPPET_ID),
      /verified Puppet tether/i);
    puppeteer.setAuthorization(id => String(id) === PUPPET_ID);

    // Native height change and pose-style external refresh still run the Echo delta.
    puppetSide.player.HeightModifier = -120;
    puppetSide.player.HeightRatioProportion = 0.35;
    puppetSide.game.setHeight("H0900", 0.9);
    puppetSide.game.resetCounts();
    puppetSide.window.CharacterRefresh(puppetSide.player, true, false);
    assert.equal(puppetSide.player.HeightRatio, 0.82, "0.90 native + (-40 cm * 0.002) = 0.82");
    assert.equal(puppetSide.player.HeightModifier, -120, "vertical positioning is preserved");
    assert.equal(puppetSide.player.HeightRatioProportion, 0.35);
    assert.equal(puppetSide.game.hookCount(), 1);
    assert.equal(puppetSide.game.refreshCalls().length, 1);
    assert.equal(puppetSide.game.syncCalls(), 0, "natural refresh does not originate network sync");
    assert.equal(puppetSide.game.itemUpdateCalls().length, 0);
  } finally {
    pair.stop();
  }
});

test("rapid changes settle on latest intent, stale revisions are rejected and unlock keeps the selection independent", async () => {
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
    assert.equal(finalResponse.result.effectiveHeightCm, 153, "0.95 - 0.06 = 0.89 -> 153 display cm");
    assert.equal(finalResponse.result.applied, true);
    await flush(20);

    assert.equal(puppetSide.player.HeightRatio, 0.89, "latest intent (-30 cm) wins");
    assert.equal(puppetSide.game.hookCount(), 1, "rapid changes never duplicate the hook");
    assert.ok(puppetSide.game.refreshCalls().length >= 1);
    assert.equal(puppetSide.player.Appearance.find(item => item.Asset.Group.Name === ECHO_GROUP).Asset.Name, "身高减30cm");
    const latestImposed = puppetSide.store.getImposedControl(PUPPETEER_ID, "puppet-size");
    assert.equal(latestImposed.payload.adjustmentCm, -30);
    assert.equal(latestImposed.enabled, true);
    const latestRequested = store.getRequestedControl(PUPPET_ID, "puppet-size");
    assert.equal(latestRequested.payload.adjustmentCm, -30);
    assert.equal(latestRequested.status, "confirmed");

    const beforeStale = puppetSide.store.getImposedControl(PUPPETEER_ID, "puppet-size");
    const stalePackets = await pair.sendRawToPuppet({
      from: PUPPETEER_ID, requestId: "stale-rev", command: "puppetSize.set",
      controlId: "puppet-size", controlRevision: Math.max(1, beforeStale.revision - 1),
      operationId: "stale-op", payload: { adjustmentCm: -150, lockEnabled: true }
    });
    const staleResponse = stalePackets.find(packet => packet.kind === "response" && packet.requestId === "stale-rev");
    assert.ok(staleResponse);
    assert.notEqual(staleResponse.status, "ok");
    assert.equal(puppetSide.player.HeightRatio, 0.89, "stale command cannot overwrite newer intent");
    assert.equal(puppetSide.store.getImposedControl(PUPPETEER_ID, "puppet-size").payload.adjustmentCm, -30);
    assert.equal(puppetSide.game.hookCount(), 1);

    const sentBefore = pair.responses.length;
    puppetSide.receive({
      protocol: "PUPPET/1", version: 1, kind: "response",
      from: PUPPET_ID, to: PUPPETEER_ID, requestId: "unknown-request",
      command: "puppetSize.set", feature: "puppet-size", status: "ok",
      result: { adjustmentCm: 40, lockEnabled: true }
    });
    await flush(6);
    assert.equal(pair.responses.length, sentBefore, "unsolicited response is ignored");
    assert.equal(store.getRequestedControl(PUPPET_ID, "puppet-size").payload.adjustmentCm, -30);

    // Unlock stops applying but retains the selected -30 cm and removes only the Echo item.
    puppetSide.game.resetCounts();
    const unlocked = await pair.sendSet({ adjustmentCm: -30, lockEnabled: false });
    assert.equal(unlocked.response.status, "ok", JSON.stringify(unlocked.response.error));
    assert.equal(unlocked.response.result.adjustmentCm, -30);
    assert.equal(unlocked.response.result.lockEnabled, false);
    assert.equal(unlocked.response.result.applied, false);
    assert.equal(unlocked.response.result.appliedHeightCm, 165);
    assert.equal(unlocked.response.result.effectiveHeightCm, 153, "unlocked selection still previews from native baseline");
    assert.equal(puppetSide.player.HeightRatio, 0.95);
    assert.equal(puppetSide.player.Appearance.some(item => item.Asset.Group.Name === ECHO_GROUP), false);
    assert.equal(puppetSide.game.hookCount(), 1, "receiver render hook remains while Echo is available");
    assert.equal(puppetSide.game.syncCalls(), 1, "unlock removal is synchronised once");
    assert.equal(puppetSide.game.itemUpdateCalls().length, 1);
    assert.equal(puppetSide.game.itemUpdateCalls()[0].group, ECHO_GROUP);
    assert.equal(puppetSide.store.getImposedControl(PUPPETEER_ID, "puppet-size").enabled, false);
    assert.equal(store.getRequestedControl(PUPPET_ID, "puppet-size").payload.adjustmentCm, -30);

    // Lock ON re-enforces the retained selection; Reset returns to zero and unlocks.
    const relock = await pair.sendSet({ adjustmentCm: -30, lockEnabled: true });
    assert.equal(relock.response.status, "ok");
    assert.equal(puppetSide.player.HeightRatio, 0.89);
    assert.equal(puppetSide.player.Appearance.find(item => item.Asset.Group.Name === ECHO_GROUP).Asset.Name, "身高减30cm");
    const reset = await pair.sendSet({ adjustmentCm: 0, lockEnabled: false });
    assert.equal(reset.response.status, "ok", JSON.stringify(reset.response.error));
    assert.equal(reset.response.result.adjustmentCm, 0);
    assert.equal(reset.response.result.lockEnabled, false);
    assert.equal(reset.response.result.applied, false);
    assert.equal(reset.response.result.effectiveHeightCm, 165);
    assert.equal(puppetSide.player.HeightRatio, 0.95);
    assert.equal(puppetSide.player.Appearance.some(item => item.Asset.Group.Name === ECHO_GROUP), false);
    assert.equal(puppetSide.game.hookCount(), 1, "receiver hook is not removed by Reset");
    const lastRefresh = puppetSide.game.refreshCalls().at(-1);
    assert.equal(lastRefresh.push, false, "Reset refresh stays local and sync is explicit");
    assert.equal(puppetSide.store.getImposedControl(PUPPETEER_ID, "puppet-size").enabled, false);
    assert.equal(store.getRequestedControl(PUPPET_ID, "puppet-size").enabled, false);
    assert.equal(puppetSide.presence().applied, false);
  } finally {
    pair.stop();
  }
});

test("reconnect restores a locked Puppet Size, unlock persists, and reload does not duplicate hooks", async () => {
  const pair = await createPair({ assetName: "H0950", zoom: 0.95 });
  try {
    const locked = await pair.sendSet({ adjustmentCm: -60, lockEnabled: true });
    assert.equal(locked.response.status, "ok");
    assert.equal(locked.response.result.echoClamped, true);
    assert.equal(locked.response.result.effectiveHeightCm, 149);
    assert.equal(pair.puppet.player.HeightRatio, 0.87);
    assert.equal(pair.puppet.player.Appearance.find(item => item.Asset.Group.Name === ECHO_GROUP).Asset.Name, "身高减40cm");
    assert.equal(pair.puppet.game.hookCount(), 1);

    const reloaded = await pair.reloadPuppet();
    assert.ok(reloaded.restored.includes("puppet-size"), "enabled lock is restored on reload");
    assert.equal(reloaded.puppetSide.player.HeightRatio, 0.87, "restored lock reapplies the Echo item");
    assert.equal(reloaded.puppetSide.player.Appearance.find(item => item.Asset.Group.Name === ECHO_GROUP).Asset.Name, "身高减40cm");
    assert.equal(reloaded.puppetSide.game.hookCount(), 1, "restore installs exactly one hook");
    assert.equal(reloaded.puppetSide.game.hookInstalls.length, 1, "no duplicate hook across reload");
    assert.equal(reloaded.puppetSide.player.Appearance.find(item => item.Asset.Group.Name === "Height").Asset.Name, "H0950");
    assert.equal(reloaded.puppetSide.puppet.getPresence().puppetSize.applied, true);
    assert.equal(reloaded.puppetSide.puppet.getPresence().puppetSize.effectiveHeightCm, 149);

    const secondRestore = await reloaded.puppetSide.restore();
    assert.ok(secondRestore.includes("puppet-size"));
    assert.equal(reloaded.puppetSide.game.hookCount(), 1);
    assert.equal(reloaded.puppetSide.player.HeightRatio, 0.87);

    const unlock = await pair.sendSet({ adjustmentCm: -60, lockEnabled: false });
    assert.equal(unlock.response.status, "ok", JSON.stringify(unlock.response.error));
    assert.equal(unlock.response.result.applied, false);
    assert.equal(unlock.response.result.lockEnabled, false);
    assert.equal(unlock.response.result.adjustmentCm, -60);
    assert.equal(unlock.response.result.echoClamped, true);
    assert.equal(reloaded.puppetSide.player.HeightRatio, 0.95);
    assert.equal(reloaded.puppetSide.player.Appearance.some(item => item.Asset.Group.Name === ECHO_GROUP), false);
    assert.equal(reloaded.puppetSide.game.hookCount(), 1, "receiver hook remains after unlock");
    const unlockRefresh = reloaded.puppetSide.game.refreshCalls().at(-1);
    assert.equal(unlockRefresh.push, false);
    assert.equal(reloaded.puppetSide.store.getImposedControl(PUPPETEER_ID, "puppet-size").enabled, false);

    const afterUnlockReload = await pair.reloadPuppet();
    assert.equal(afterUnlockReload.restored.includes("puppet-size"), false,
      "disabled/unlocked record is not replayed on reload");
    assert.equal(afterUnlockReload.puppetSide.game.hookCount(), 1, "fresh Echo-capable runtime still has one receiver hook");
    assert.equal(afterUnlockReload.puppetSide.player.HeightRatio, 0.95);
    assert.equal(afterUnlockReload.puppetSide.player.Appearance.some(item => item.Asset.Group.Name === ECHO_GROUP), false);

    const relock = await pair.sendSet({ adjustmentCm: -40, lockEnabled: true });
    assert.equal(relock.response.status, "ok");
    assert.equal(afterUnlockReload.puppetSide.player.HeightRatio, 0.87);
    assert.equal(afterUnlockReload.puppetSide.game.hookCount(), 1);
    afterUnlockReload.puppetSide.stop();
    assert.equal(afterUnlockReload.puppetSide.game.hookCount(), 0, "feature cleanup removes the height hook");
    assert.equal(afterUnlockReload.puppetSide.player.HeightRatio, 0.95, "cleanup restores native height");
    assert.equal(afterUnlockReload.puppetSide.player.Appearance.some(item => item.Asset.Group.Name === ECHO_GROUP), false);
    afterUnlockReload.puppetSide.game.resetCounts();
    afterUnlockReload.puppetSide.window.CharacterRefresh(afterUnlockReload.puppetSide.player, false, false);
    assert.equal(afterUnlockReload.puppetSide.player.HeightRatio, 0.95, "no stale hook survives cleanup");
    assert.equal(afterUnlockReload.puppetSide.game.hookCount(), 0);
  } finally {
    pair.stop();
  }
});

test("repeated identical sets avoid extra appearance work and transport traffic stays bounded", async () => {
  const pair = await createPair();
  try {
    const { puppetSide, puppeteerSent } = pair;
    puppetSide.game.resetCounts();
    const first = await pair.sendSet({ adjustmentCm: -40, lockEnabled: true });
    assert.equal(first.response.status, "ok");
    assert.equal(puppetSide.game.refreshCalls().length, 1);
    assert.equal(puppetSide.game.syncCalls(), 1);
    assert.equal(puppetSide.game.itemUpdateCalls().length, 1);
    assert.equal(puppetSide.game.hookCount(), 1);

    // Native pose/external refresh does not trigger feature-originated sync or extra refresh.
    puppetSide.game.resetCounts();
    puppetSide.player.HeightModifier = -60;
    puppetSide.player.HeightRatioProportion = 0.5;
    puppetSide.window.CharacterRefresh(puppetSide.player, true, true);
    assert.equal(puppetSide.player.HeightRatio, 0.87);
    assert.equal(puppetSide.game.refreshCalls().length, 1, "only BC's own refresh ran");
    assert.equal(puppetSide.game.syncCalls(), 0, "natural refresh sends no sync");
    assert.equal(puppetSide.game.itemUpdateCalls().length, 0, "natural refresh sends no room item update");
    assert.equal(puppetSide.game.hookCount(), 1);

    const sentBefore = puppetSide.sent.length;
    const puppeteerSentBefore = puppeteerSent.length;
    const second = await pair.sendSet({ adjustmentCm: -40, lockEnabled: true });
    assert.equal(second.response.status, "ok");
    assert.equal(puppetSide.game.hookCount(), 1);
    assert.equal(puppetSide.game.refreshCalls().length, 1, "identical set performs no extra CharacterRefresh");
    assert.equal(puppetSide.game.syncCalls(), 0, "identical set performs no sync");
    assert.equal(puppetSide.game.itemUpdateCalls().length, 0, "identical set sends no item update");
    assert.equal(puppetSide.game.writeCalls().length, 0, "identical set rewrites no appearance");
    assert.equal(puppetSide.player.HeightRatio, 0.87);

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

    // Other characters in the room are not affected unless they wear an Echo step item.
    const otherRatio = puppetSide.game.other.HeightRatio;
    puppetSide.window.CharacterRefresh(puppetSide.game.other, false, false);
    assert.equal(puppetSide.game.other.HeightRatio, otherRatio);
    assert.equal(puppetSide.player.HeightRatio, 0.87);

    // Receiver without Echo fails closed and does not apply the item locally.
    const noEcho = await createPair({ echoEnabled: false });
    try {
      const failed = await noEcho.sendSet({ adjustmentCm: -40, lockEnabled: true });
      assert.equal(failed.response.status, "ok", "command is accepted and reported as unavailable");
      assert.equal(failed.response.result.echoAvailable, false);
      assert.equal(failed.response.result.applied, false);
      assert.equal(failed.response.result.applicationStatus, "unavailable");
      assert.equal(noEcho.puppet.game.hookCount(), 0);
      assert.equal(noEcho.puppet.player.HeightRatio, 0.95);
      assert.equal(noEcho.puppet.player.Appearance.some(item => item.Asset.Group.Name === ECHO_GROUP), false);
      assert.equal(noEcho.puppet.game.syncCalls(), 0, "unavailable feature sends no appearance sync");
    } finally { noEcho.stop(); }
  } finally {
    pair.stop();
  }
});
