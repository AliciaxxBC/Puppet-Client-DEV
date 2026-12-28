"use strict";

// Mocked multiplayer coverage for Task 54 Puppet Size.
//
// These tests use Node VM contexts with mocked Bondage Club asset catalogs,
// appearance bundles, hooks and network counters. They verify what a mock
// Puppet Client receiver renders, what a simulated Echo-only or addon-less
// receiver does with the unknown custom group, Echo coexistence, persistence
// and message counts. They are NOT live Bondage Club or two-account tests.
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

const ASSET_FAMILY = "Female3DCG";
const ASSET_GROUP = "PuppetClient_Height";
const ECHO_GROUP = "额外身高_Luzi";
const ECHO_STEP_ITEMS = Object.freeze({
  "-40": "身高减40cm", "-30": "身高减30cm", "-20": "身高减20cm", "-10": "身高减10cm",
  "10": "身高加10cm", "20": "身高加20cm", "30": "身高加30cm", "40": "身高加40cm"
});
const ECHO_ALL_ASSETS = Object.values(ECHO_STEP_ITEMS).concat(["缩小地上", "缩小浮空"]);
const PUPPET_ID = "2";
const PUPPETEER_ID = "1";
const BOND_ID = "bond:puppet-size-multiplayer";

const FILES = Object.freeze({
  shared: "Features/Puppet-Size-Shared.js",
  bc: "Features/Puppet-Size-BC.js",
  executor: "Features/Executors/Puppet-Size.js"
});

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

function heightFromRatio(ratio) {
  return Math.round((155 + (ratio - 0.90) * 200) * 10) / 10;
}

function snapshotItem(item) {
  if (!item) return null;
  return {
    assetName: item.Asset && item.Asset.Name || null,
    groupName: item.Asset && item.Asset.Group ? item.Asset.Group.Name : (item.Group || null),
    color: plain(item.Color || []),
    property: plain(item.Property || {}),
    difficulty: Number.isFinite(item.Difficulty) ? item.Difficulty : 0
  };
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
  const registrationFailure = options.registrationFailure === true;
  const echoEnabled = options.echoEnabled !== false;
  let currentAsset = options.assetName === undefined ? "H0950" : options.assetName;
  let currentZoom = options.zoom === undefined ? 0.95 : options.zoom;

  const groups = new Map();
  const catalog = new Map();
  const assetKey = (group, name) => String(group) + "/" + String(name);

  function addCatalogAsset(asset) {
    catalog.set(assetKey(asset.Group.Name, asset.Name), asset);
  }

  function createBaseGroup(name, def = {}) {
    const group = {
      Family: ASSET_FAMILY,
      Name: name,
      Description: name,
      Asset: [],
      Category: def.Category == null ? "Appearance" : def.Category,
      IsDefault: def.Default == null ? true : def.Default,
      AllowNone: def.AllowNone == null ? true : def.AllowNone,
      AllowCustomize: def.AllowCustomize == null ? true : def.AllowCustomize,
      Random: def.Random == null ? true : def.Random,
      Clothing: def.Clothing == null ? false : def.Clothing,
      BodyCosplay: false
    };
    groups.set(name, group);
    return group;
  }

  function createBaseAsset(group, name, zoom) {
    const asset = {
      Name: name,
      Group: group,
      Visible: true,
      Random: false,
      Value: 0,
      ZoomModifier: zoom == null ? 1 : zoom,
      Difficulty: 0,
      DefaultColor: [],
      Layer: []
    };
    group.Asset.push(asset);
    addCatalogAsset(asset);
    return asset;
  }

  function AssetGroupAdd(family, groupDef) {
    if (registrationFailure) throw new Error("simulated registration failure");
    const name = groupDef && typeof groupDef.Group === "string" ? groupDef.Group : null;
    if (!name) throw new Error("missing group name");
    if (groups.has(name)) {
      throw new Error("duplicate group: " + name);
    }
    const group = {
      Family: family,
      Name: name,
      Description: name,
      Asset: [],
      Category: groupDef.Category == null ? "Appearance" : groupDef.Category,
      IsDefault: groupDef.Default == null ? true : groupDef.Default,
      IsRestraint: groupDef.IsRestraint == null ? false : groupDef.IsRestraint,
      AllowNone: groupDef.AllowNone == null ? true : groupDef.AllowNone,
      AllowCustomize: groupDef.AllowCustomize == null ? true : groupDef.AllowCustomize,
      Random: groupDef.Random == null ? true : groupDef.Random,
      Clothing: groupDef.Clothing == null ? false : groupDef.Clothing,
      BodyCosplay: groupDef.BodyCosplay == null ? false : groupDef.BodyCosplay
    };
    groups.set(name, group);
    return group;
  }

  function AssetAdd(group, assetDef, extendedConfig, groupDef) {
    if (registrationFailure) throw new Error("simulated registration failure");
    const owner = group && typeof group === "object" && groups.has(group.Name)
      ? group
      : (groupDef && groups.get(groupDef.Group)) || null;
    if (!owner) throw new Error("missing group for asset");
    if (!assetDef || typeof assetDef.Name !== "string" || !assetDef.Name) {
      throw new Error("missing asset name");
    }
    if (catalog.has(assetKey(owner.Name, assetDef.Name))) {
      throw new Error("duplicate asset: " + owner.Name + "/" + assetDef.Name);
    }
    const zoom = assetDef.Zoom == null ? 1 : assetDef.Zoom;
    const asset = {
      Name: assetDef.Name,
      Group: owner,
      Visible: assetDef.Visible == null ? true : assetDef.Visible,
      Random: assetDef.Random == null ? true : assetDef.Random,
      Value: assetDef.Value == null ? 0 : assetDef.Value,
      ZoomModifier: Math.max(0.9, Math.min(1.0, Number.isFinite(zoom) ? zoom : 1)),
      Difficulty: assetDef.Difficulty == null ? 0 : assetDef.Difficulty,
      AllowLock: assetDef.AllowLock === true,
      DefaultColor: [],
      Layer: []
    };
    owner.Asset.push(asset);
    addCatalogAsset(asset);
    return asset;
  }

  // Base world catalogs are populated before any addon registers.
  const heightGroup = createBaseGroup("Height");
  for (let value = 900; value <= 1000; value += 10) {
    const name = "H" + String(value).padStart(4, "0");
    createBaseAsset(heightGroup, name, value / 1000);
  }
  const clothesGroup = createBaseGroup("Clothes");
  createBaseAsset(clothesGroup, "Shirt", 1);

  let echoGroup = null;
  if (echoEnabled) {
    echoGroup = createBaseGroup(ECHO_GROUP, { AllowCustomize: true });
    for (const name of ECHO_ALL_ASSETS) createBaseAsset(echoGroup, name, 1);
  }

  function AssetGet(family, group, name) {
    if (family !== ASSET_FAMILY) return null;
    return catalog.get(assetKey(group, name)) || null;
  }

  function AssetGroupGet(family, group) {
    if (family !== ASSET_FAMILY) return null;
    return groups.get(group) || null;
  }

  function heightItem(name, ratio) {
    if (!name) return null;
    const asset = AssetGet(ASSET_FAMILY, "Height", name) ||
      { Name: name, Group: { Name: "Height", Family: ASSET_FAMILY }, ZoomModifier: ratio };
    const item = {
      Asset: asset,
      Group: "Height",
      Color: [],
      Property: {},
      Difficulty: 0
    };
    if (asset.ZoomModifier !== ratio) {
      item.Asset = { ...asset, ZoomModifier: ratio };
    }
    return item;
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
  function rebuildPlayerHeight() {
    const extras = player.Appearance.filter(item =>
      item && item.Asset && item.Asset.Group && item.Asset.Group.Name !== "Height");
    const item = heightItem(currentAsset, currentZoom);
    player.Appearance = (item ? [item] : []).concat(extras);
    player.VisualSettings = { ForceFullHeight: false };
  }
  rebuildPlayerHeight();
  player.HeightRatio = currentZoom;
  // Remote/default characters start at native H0950 unless a bundle replaces them.
  other.Appearance = [heightItem("H0950", 0.95)];
  other.HeightRatio = 0.95;

  function findItem(character, group) {
    if (!character || !Array.isArray(character.Appearance)) return null;
    return character.Appearance.find(item =>
      item && item.Asset && item.Asset.Group && item.Asset.Group.Name === group) || null;
  }

  function removeItem(character, group) {
    if (!character || !Array.isArray(character.Appearance)) return false;
    const before = character.Appearance.length;
    character.Appearance = character.Appearance.filter(item =>
      !(item && item.Asset && item.Asset.Group && item.Asset.Group.Name === group));
    return character.Appearance.length !== before;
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
    const viewerForce = game.player && game.player.VisualSettings &&
      game.player.VisualSettings.ForceFullHeight === true;
    const ownForce = character.VisualSettings && character.VisualSettings.ForceFullHeight === true;
    if (viewerForce || ownForce) {
      character.HeightRatio = 1;
      return;
    }
    const item = findItem(character, "Height");
    const zoom = item && item.Asset ? Number(item.Asset.ZoomModifier) : 1;
    character.HeightRatio = Math.max(0, Math.min(1, Number.isFinite(zoom) ? zoom : 1));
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

  const game = {
    player,
    other,
    modApi,
    hooks,
    hookInstalls,
    AssetGet,
    AssetGroupGet,
    getAssetGroup(group, name) { return AssetGroupGet(ASSET_FAMILY, group); },
    findItem,
    setHeight(name, ratio) {
      currentAsset = name;
      currentZoom = ratio;
      rebuildPlayerHeight();
      player.HeightRatio = ratio;
    },
    addEchoItem(character, name, extra = {}) {
      const asset = AssetGet(ASSET_FAMILY, ECHO_GROUP, name);
      if (!asset) return null;
      removeItem(character, ECHO_GROUP);
      const item = {
        Asset: asset,
        Group: ECHO_GROUP,
        Color: Array.isArray(extra.color) ? extra.color.slice() : [],
        Property: extra.property && typeof extra.property === "object" ? plain(extra.property) : {},
        Difficulty: Number.isFinite(extra.difficulty) ? extra.difficulty : 0
      };
      character.Appearance.push(item);
      return item;
    },
    addOutfitItem(character, name = "Shirt", extra = {}) {
      const asset = AssetGet(ASSET_FAMILY, "Clothes", name);
      if (!asset) return null;
      removeItem(character, "Clothes");
      const item = {
        Asset: asset,
        Group: "Clothes",
        Color: Array.isArray(extra.color) ? extra.color.slice() : [],
        Property: {},
        Difficulty: 0
      };
      character.Appearance.push(item);
      return item;
    },
    addPCItem(character, name, extra = {}) {
      const asset = AssetGet(ASSET_FAMILY, ASSET_GROUP, name);
      if (!asset) return null;
      removeItem(character, ASSET_GROUP);
      const item = {
        Asset: asset,
        Group: ASSET_GROUP,
        Color: Array.isArray(extra.color) ? extra.color.slice() : [],
        Property: {},
        Difficulty: 0
      };
      character.Appearance.push(item);
      return item;
    },
    refreshCalls: () => refreshCalls,
    syncCalls: () => syncCalls.length,
    itemUpdateCalls: () => itemUpdateCalls,
    writeCalls: () => writeCalls,
    removeCalls: () => removeCalls,
    hookCount(name) {
      if (name) return (hooks.get(name) || []).length;
      return [...hooks.values()].reduce((sum, list) => sum + list.length, 0);
    },
    hookInstallsFor(name) {
      return hookInstalls.filter(entry => entry.name === name);
    },
    resetCounts() {
      refreshCalls.length = 0;
      syncCalls.length = 0;
      itemUpdateCalls.length = 0;
      writeCalls.length = 0;
      removeCalls.length = 0;
    },
    installGlobals(window) {
      window.Player = player;
      window.Character = [player, other];
      window.AssetGet = (family, group, name) => AssetGet(family, group, name);
      window.AssetGroupGet = (family, group) => AssetGroupGet(family, group);
      window.AssetGroupAdd = (family, groupDef) => AssetGroupAdd(family, groupDef);
      window.AssetAdd = (group, assetDef, extendedConfig, groupDef) =>
        AssetAdd(group, assetDef, extendedConfig, groupDef);
      window.InventoryGet = (character, group) => findItem(character, group);
      window.InventoryWear = (character, assetName, group, color, difficulty, member, craft, refresh) => {
        const asset = AssetGet(ASSET_FAMILY, group, assetName);
        if (!asset) return null;
        removeItem(character, group);
        const item = {
          Asset: asset,
          Group: group,
          Color: Array.isArray(color) ? color.slice() : [],
          Property: {},
          Difficulty: Number.isFinite(difficulty) ? difficulty : 0
        };
        character.Appearance.push(item);
        writeCalls.push({ character, assetName, group });
        if (refresh === true) window.CharacterRefresh(character, true, false);
        return item;
      };
      window.InventoryRemove = (character, group, refresh) => {
        const removed = removeItem(character, group);
        removeCalls.push({ character, group });
        if (refresh === true && removed) window.CharacterRefresh(character, true, false);
        return removed;
      };
      window.CharacterAppearanceSetHeightModifiers = function CharacterAppearanceSetHeightModifiers(character) {
        return runHook("CharacterAppearanceSetHeightModifiers", [character], nextArgs => {
          baseHeight(nextArgs[0]);
          return undefined;
        });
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

function createBasicWindow(extra = {}) {
  const window = {
    console: silentConsole,
    Date, Math, JSON, Object, Array, Number, String, Boolean, RegExp, Map, Set, Promise,
    setTimeout, clearTimeout,
    localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    ServerPlayerExtensionSettingsSync() {},
    ...extra
  };
  window.window = window;
  return window;
}

function createContext(window) {
  return vm.createContext({
    window, console: silentConsole, Date, Math, JSON, Object, Array, Number, String, Boolean,
    RegExp, Map, Set, Promise, setTimeout, clearTimeout
  });
}

// A receiver with no Puppet Client module loaded (Echo-only or addon-less).
function createBareReceiver(options = {}) {
  const game = createMockBC(options);
  const window = createBasicWindow();
  game.installGlobals(window);
  return {
    game, window, context: createContext(window),
    stop() {}
  };
}

// Minimal Puppet Client receiver: shared + BC module, assets auto-registered,
// controller starts in defaults to arm the receiver render hook. No tether.
function createPCReceiver(options = {}) {
  const game = createMockBC(options);
  const window = createBasicWindow();
  game.installGlobals(window);
  const context = createContext(window);
  for (const file of [FILES.shared, FILES.bc]) {
    vm.runInContext(requireSource(file), context, { filename: file });
  }
  const BC = window.PuppetClientPuppetSizeBC;
  assert.ok(BC && typeof BC.create === "function", "BC adapter must expose create()");
  const controller = BC.create({ modApi: game.modApi });
  assert.ok(controller && typeof controller.apply === "function", "controller must expose apply()");
  try {
    controller.apply({ adjustmentCm: 0, lockEnabled: false });
  } catch (error) {
    if (!options.registrationFailure) throw error;
  }
  return {
    game, window, context, controller, player: game.player, other: game.other,
    stop() {
      try { controller.destroy(); } catch {}
    }
  };
}

function bundleFromClient(client) {
  return client.game.player.Appearance.map(item => ({
    Group: item.Asset.Group.Name,
    Name: item.Asset.Name,
    Color: plain(item.Color || []),
    Property: plain(item.Property || {}),
    Difficulty: Number.isFinite(item.Difficulty) ? item.Difficulty : 0
  }));
}

// Mock BC receiver-side bundle resolution: look up each item in the receiver's
// catalog; unknown group/name pairs are dropped, mirroring
// ServerBundledItemToAppearanceItem returning null.
function loadBundleOnReceiver(receiver, character, bundle) {
  const accepted = [];
  const dropped = [];
  const next = [];
  for (const entry of bundle) {
    const asset = receiver.game.AssetGet(ASSET_FAMILY, entry.Group, entry.Name);
    if (!asset) {
      dropped.push(plain(entry));
      continue;
    }
    next.push({
      Asset: asset,
      Group: entry.Group,
      Color: plain(entry.Color || []),
      Property: plain(entry.Property || {}),
      Difficulty: Number.isFinite(entry.Difficulty) ? entry.Difficulty : 0
    });
    accepted.push(entry.Group);
  }
  character.Appearance = next;
  receiver.game.resetCounts();
  receiver.window.CharacterRefresh(character, false, false);
  return { accepted, dropped };
}

function createPuppetSide(options = {}) {
  const game = createMockBC(options);
  const window = createBasicWindow();
  game.installGlobals(window);
  const context = createContext(window);
  for (const file of [
    "Core/Layers.js", "Core/Compatibility.js", "Core/Control-State.js", "Core/Storage.js",
    "Core/Puppet-Core.js", "Core/Puppet-Features.js",
    FILES.shared, FILES.bc, FILES.executor
  ]) {
    vm.runInContext(requireSource(file), context, { filename: file });
  }
  if (typeof options.seed === "function") {
    options.seed({ window, game, context });
  }
  game.resetCounts();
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
  let puppeteerReceiveHandler = null;
  let puppeteerToPuppet = null;

  const makePuppet = () => createPuppetSide({
    assetName: options.assetName,
    zoom: options.zoom,
    extensionSettings: options.puppetExtensionSettings,
    echoEnabled: options.echoEnabled,
    registrationFailure: options.registrationFailure,
    seed: options.seed
  });

  let puppetSide = makePuppet();
  puppetSide.setOutbound(packet => {
    if (puppeteerReceiveHandler) puppeteerReceiveHandler(plain(packet));
  });

  const player = { MemberNumber: Number(PUPPETEER_ID), ExtensionSettings: {} };
  const window = createBasicWindow({
    Player: player,
    PuppetBondSession: {
      controlCommandQueued() { return true; },
      controlCommandCompleted() { return true; },
      cancelControlCommand() { return true; },
      queueControlCommand() { return "ctrl-queued"; },
      acknowledgeControlCommand() { return true; }
    }
  });
  const context = createContext(window);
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
  puppeteerToPuppet = packet => puppetSide.receive(packet);
  puppeteer.attachTransport({
    subscribe(fn) { puppeteerReceiveHandler = fn; return () => { if (puppeteerReceiveHandler === fn) puppeteerReceiveHandler = null; }; },
    send(packet) {
      const copy = plain(packet);
      sent.push(copy);
      try { puppeteerToPuppet(copy); } catch (error) { console.warn("[test puppeteer transport]", error); }
      return true;
    }
  });
  const puppeteerSide = {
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
    async reloadPuppet() {
      const settings = puppetSide.extensionSettings();
      puppetSide.stop();
      const next = createPuppetSide({
        extensionSettings: settings,
        assetName: options.assetName,
        zoom: options.zoom,
        echoEnabled: options.echoEnabled,
        registrationFailure: options.registrationFailure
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

test("mocked PC-to-PC path: sender uses all custom height assets and an unlocked PC receiver renders the same ratio", async () => {
  const pair = await createPair({ assetName: "H0950", zoom: 0.95 });
  let receiver = null;
  try {
    const sender = pair.puppetSide;
    const pcGroup = sender.game.AssetGroupGet(ASSET_FAMILY, ASSET_GROUP);
    assert.ok(pcGroup, "Puppet Client height group must be registered");
    assert.equal(pcGroup.Asset.length, 24, "all 24 custom height assets are registered once");
    assert.equal(sender.game.AssetGroupGet(ASSET_FAMILY, ECHO_GROUP).Asset.length, ECHO_ALL_ASSETS.length,
      "Echo's group remains intact");
    assert.equal(sender.game.hookCount("CharacterAppearanceSetHeightModifiers"), 1);
    assert.equal(sender.game.hookInstallsFor("CharacterAppearanceSetHeightModifiers").length, 1);
    assert.equal(sender.player.HeightRatio, 0.95);
    assert.equal(sender.game.syncCalls(), 0, "fresh unlocked sender has no appearance traffic");
    assert.equal(sender.player.Appearance.some(item => item.Asset.Group.Name === ASSET_GROUP), false);

    receiver = createPCReceiver({ assetName: "H0950", zoom: 0.95 });
    assert.equal(receiver.game.AssetGroupGet(ASSET_FAMILY, ASSET_GROUP).Asset.length, 24);
    assert.equal(receiver.game.hookCount("CharacterAppearanceSetHeightModifiers"), 1,
      "unlocked PC receiver keeps its render hook armed");
    assert.equal(receiver.player.HeightRatio, 0.95, "receiver's own character stays native");
    assert.equal(receiver.game.syncCalls(), 0);

    const cases = [
      { cm: -150, asset: "PuppetClient_Height_M150", ratio: 0.65, height: 105 },
      { cm: -40, asset: "PuppetClient_Height_M40", ratio: 0.87, height: 149 },
      { cm: 80, asset: "PuppetClient_Height_P80", ratio: 1.11, height: 197 },
      { cm: 0, asset: "PuppetClient_Height_0", ratio: 0.95, height: 165 }
    ];

    for (const entry of cases) {
      sender.game.resetCounts();
      const applied = await pair.sendSet({ adjustmentCm: entry.cm, lockEnabled: true });
      assert.equal(applied.response.status, "ok", JSON.stringify(applied.response.error));
      const result = applied.response.result;
      assert.equal(result.adjustmentCm, entry.cm);
      assert.equal(result.lockEnabled, true);
      assert.equal(result.effectiveHeightCm, entry.height);
      assert.equal(result.appliedHeightCm, entry.height);
      assert.ok(Math.abs(result.targetRatio - entry.ratio) < 1e-9);
      assert.equal(result.applied, true);
      assert.equal(result.synchronised, true);
      assert.equal(result.assetsAvailable, true);
      assert.equal(result.assetsMode, "puppet-client-assets");
      assert.equal(Object.prototype.hasOwnProperty.call(result, "echoAvailable"), false,
        "new snapshots do not report Echo availability");

      assert.ok(Math.abs(sender.player.HeightRatio - entry.ratio) < 1e-9);
      const worn = sender.player.Appearance.filter(item => item.Asset.Group.Name === ASSET_GROUP);
      assert.equal(worn.length, 1, "exactly one PC asset is worn");
      assert.equal(worn[0].Asset.Name, entry.asset);
      assert.equal(sender.player.Appearance.find(item => item.Asset.Group.Name === "Height").Asset.Name, "H0950");

      assert.equal(sender.game.refreshCalls().length, 1);
      assert.equal(sender.game.refreshCalls()[0].push, false, "adapter refresh stays local");
      assert.equal(sender.game.refreshCalls()[0].refreshDialog, false);
      assert.equal(sender.game.syncCalls(), 1, "one appearance sync for one real change");
      assert.equal(sender.game.itemUpdateCalls().length, 1, "one room item update for one real change");
      assert.equal(sender.game.itemUpdateCalls()[0].group, ASSET_GROUP);
      assert.equal(sender.game.itemUpdateCalls()[0].character, sender.player);

      // Simulated second Puppet Client receives the serialized BC appearance.
      const bundle = bundleFromClient(sender);
      assert.ok(bundle.some(item => item.Group === ASSET_GROUP && item.Name === entry.asset));
      const loaded = loadBundleOnReceiver(receiver, receiver.game.other, bundle);
      assert.equal(loaded.dropped.length, 0, "PC receiver resolves every bundled item");
      assert.ok(loaded.accepted.includes(ASSET_GROUP));
      assert.ok(Math.abs(receiver.game.other.HeightRatio - entry.ratio) < 1e-9,
        "mocked PC receiver renders the same HeightRatio as the sender");
      assert.equal(heightFromRatio(receiver.game.other.HeightRatio), entry.height);
      assert.equal(receiver.game.other.Appearance.filter(item => item.Asset.Group.Name === ASSET_GROUP).length, 1);
      assert.equal(receiver.game.other.Appearance.find(item => item.Asset.Group.Name === ASSET_GROUP).Asset.Name, entry.asset);
      assert.equal(receiver.game.hookCount("CharacterAppearanceSetHeightModifiers"), 1);
      assert.equal(receiver.game.refreshCalls().length, 1, "only the explicit BC refresh ran on the receiver");
      assert.equal(receiver.game.syncCalls(), 0, "remote rendering sends no appearance sync");
      assert.equal(receiver.game.itemUpdateCalls().length, 0, "remote rendering sends no room item update");
      assert.equal(receiver.game.writeCalls().length, 0, "receiver never rewrites the remote appearance");
      assert.equal(receiver.player.HeightRatio, 0.95, "receiver's own Player is untouched");
    }

    // Unlock retains the selected value, removes only the PC item, and syncs once.
    sender.game.resetCounts();
    const unlocked = await pair.sendSet({ adjustmentCm: 80, lockEnabled: false });
    assert.equal(unlocked.response.status, "ok", JSON.stringify(unlocked.response.error));
    assert.equal(unlocked.response.result.adjustmentCm, 80);
    assert.equal(unlocked.response.result.lockEnabled, false);
    assert.equal(unlocked.response.result.applied, false);
    assert.equal(unlocked.response.result.effectiveHeightCm, 197, "selection preview stays truthful while unlocked");
    assert.equal(unlocked.response.result.appliedHeightCm, 165);
    assert.equal(sender.player.HeightRatio, 0.95);
    assert.equal(sender.player.Appearance.some(item => item.Asset.Group.Name === ASSET_GROUP), false);
    assert.equal(sender.game.syncCalls(), 1);
    assert.equal(sender.game.itemUpdateCalls().length, 1);
    assert.equal(sender.game.itemUpdateCalls()[0].group, ASSET_GROUP);
    assert.equal(sender.game.hookCount("CharacterAppearanceSetHeightModifiers"), 1,
      "unlocked sender still has the receiver render hook");

    const unlockedBundle = bundleFromClient(sender);
    const afterUnlock = loadBundleOnReceiver(receiver, receiver.game.other, unlockedBundle);
    assert.equal(afterUnlock.dropped.length, 0);
    assert.equal(receiver.game.other.Appearance.some(item => item.Asset.Group.Name === ASSET_GROUP), false,
      "unlocked appearance carries no PC group item");
    assert.equal(receiver.game.other.HeightRatio, 0.95, "receiver returns to native height");
    assert.equal(receiver.game.hookCount("CharacterAppearanceSetHeightModifiers"), 1);
  } finally {
    if (receiver) receiver.stop();
    pair.stop();
  }
});

test("mocked receivers without Puppet Client (Echo-only, no addon, failed PC assets) drop the PC item safely and keep their own state", async () => {
  const pair = await createPair({ assetName: "H0950", zoom: 0.95 });
  try {
    const sender = pair.puppetSide;
    sender.game.addEchoItem(sender.player, "身高减40cm", {
      color: ["#112233"], property: { mood: "calm" }, difficulty: 0.25
    });
    sender.game.addOutfitItem(sender.player, "Shirt", { color: ["#445566"] });
    sender.game.resetCounts();
    const applied = await pair.sendSet({ adjustmentCm: 80, lockEnabled: true });
    assert.equal(applied.response.status, "ok", JSON.stringify(applied.response.error));

    const bundle = bundleFromClient(sender);
    assert.ok(bundle.some(item => item.Group === ASSET_GROUP && item.Name === "PuppetClient_Height_P80"));
    assert.ok(bundle.some(item => item.Group === ECHO_GROUP && item.Name === "身高减40cm"));
    assert.ok(bundle.some(item => item.Group === "Clothes" && item.Name === "Shirt"));

    // Simulated Echo-only receiver: Echo assets exist, Puppet Client does not.
    const echoOnly = createBareReceiver({ echoEnabled: true, assetName: "H0950", zoom: 0.95 });
    try {
      assert.equal(echoOnly.game.AssetGet(ASSET_FAMILY, ASSET_GROUP, "PuppetClient_Height_P80"), null);
      assert.equal(echoOnly.game.hookCount(), 0);
      let deadEchoHookCalls = 0;
      echoOnly.game.modApi.hookFunction("CharacterAppearanceGetCurrentValue", 0, () => {
        deadEchoHookCalls += 1;
      });
      const loaded = loadBundleOnReceiver(echoOnly, echoOnly.game.other, bundle);
      assert.deepEqual(
        loaded.dropped.map(item => ({ Group: item.Group, Name: item.Name })),
        [{ Group: ASSET_GROUP, Name: "PuppetClient_Height_P80" }],
        "only the unknown Puppet Client group item is dropped"
      );
      const groups = echoOnly.game.other.Appearance.map(item => item.Asset.Group.Name);
      assert.deepEqual(groups.sort(), ["Clothes", "Height", ECHO_GROUP].sort());
      const echoItem = echoOnly.game.other.Appearance.find(item => item.Asset.Group.Name === ECHO_GROUP);
      assert.equal(echoItem.Asset.Name, "身高减40cm");
      assert.deepEqual(plain(echoItem.Color), ["#112233"]);
      assert.deepEqual(plain(echoItem.Property), { mood: "calm" });
      assert.equal(echoItem.Difficulty, 0.25);
      assert.equal(echoOnly.game.other.Appearance.find(item => item.Asset.Group.Name === "Clothes").Asset.Name, "Shirt");
      assert.equal(echoOnly.game.other.Appearance.find(item => item.Asset.Group.Name === "Height").Asset.Name, "H0950");
      assert.equal(echoOnly.game.other.HeightRatio, 0.95,
        "simulated Echo-only receiver shows native height; Echo's old hook is dead on current BC");
      assert.equal(deadEchoHookCalls, 0);
      assert.equal(echoOnly.game.refreshCalls().length, 1, "only BC's own refresh ran");
      assert.equal(echoOnly.game.syncCalls(), 0);
      assert.equal(echoOnly.game.itemUpdateCalls().length, 0);
      assert.equal(echoOnly.game.writeCalls().length, 0);
    } finally {
      echoOnly.stop();
    }

    // Simulated receiver with neither Puppet Client nor Echo.
    const none = createBareReceiver({ echoEnabled: false, assetName: "H0950", zoom: 0.95 });
    try {
      const loaded = loadBundleOnReceiver(none, none.game.other, bundle);
      assert.deepEqual(
        loaded.dropped.map(item => item.Group).sort(),
        [ASSET_GROUP, ECHO_GROUP].sort(),
        "unknown PC and Echo items are both dropped"
      );
      assert.deepEqual(
        none.game.other.Appearance.map(item => item.Asset.Group.Name).sort(),
        ["Clothes", "Height"].sort(),
        "native height and outfit survive bundle resolution"
      );
      assert.equal(none.game.other.HeightRatio, 0.95);
      assert.equal(none.game.syncCalls(), 0);
      assert.equal(none.game.itemUpdateCalls().length, 0);
      assert.equal(none.game.writeCalls().length, 0);
    } finally {
      none.stop();
    }

    // Simulated receiver with Puppet Client loaded but asset registration failed
    // (outdated/incompatible registration): no assets, no hook, safe drop.
    const broken = createPCReceiver({
      echoEnabled: true, assetName: "H0950", zoom: 0.95, registrationFailure: true
    });
    try {
      assert.equal(broken.game.AssetGet(ASSET_FAMILY, ASSET_GROUP, "PuppetClient_Height_P80"), null);
      assert.equal(broken.game.hookCount("CharacterAppearanceSetHeightModifiers"), 0);
      const loaded = loadBundleOnReceiver(broken, broken.game.other, bundle);
      assert.ok(loaded.dropped.some(item => item.Group === ASSET_GROUP));
      assert.equal(broken.game.other.Appearance.some(item => item.Asset.Group.Name === ASSET_GROUP), false);
      assert.equal(broken.game.other.HeightRatio, 0.95);
      assert.equal(broken.game.syncCalls(), 0);
      assert.equal(broken.game.itemUpdateCalls().length, 0);
    } finally {
      broken.stop();
    }
  } finally {
    pair.stop();
  }
});

test("mocked sender works without Echo and Echo items stay byte-for-byte untouched through PC lock, unlock, reset and destroy", async () => {
  // Sender with no Echo installed at all.
  const noEcho = await createPair({ echoEnabled: false, assetName: "H0950", zoom: 0.95 });
  try {
    const sender = noEcho.puppetSide;
    assert.equal(sender.game.AssetGroupGet(ASSET_FAMILY, ECHO_GROUP), null);
    sender.game.resetCounts();
    const applied = await noEcho.sendSet({ adjustmentCm: -150, lockEnabled: true });
    assert.equal(applied.response.status, "ok", JSON.stringify(applied.response.error));
    assert.equal(applied.response.result.assetsAvailable, true);
    assert.equal(applied.response.result.effectiveHeightCm, 105);
    assert.ok(Math.abs(sender.player.HeightRatio - 0.65) < 1e-9);
    const worn = sender.player.Appearance.find(item => item.Asset.Group.Name === ASSET_GROUP);
    assert.equal(worn.Asset.Name, "PuppetClient_Height_M150");
    assert.equal(sender.game.refreshCalls().length, 1);
    assert.equal(sender.game.syncCalls(), 1);
    assert.equal(sender.game.itemUpdateCalls().length, 1);
    assert.equal(sender.game.itemUpdateCalls()[0].group, ASSET_GROUP);

    const receiver = createPCReceiver({ echoEnabled: false, assetName: "H0950", zoom: 0.95 });
    try {
      loadBundleOnReceiver(receiver, receiver.game.other, bundleFromClient(sender));
      assert.ok(Math.abs(receiver.game.other.HeightRatio - 0.65) < 1e-9,
        "PC receiver without Echo renders the same PC delta");
      assert.equal(receiver.game.syncCalls(), 0);
    } finally {
      receiver.stop();
    }
  } finally {
    noEcho.stop();
  }

  // Coexistence: an Echo-group item already on the Puppet is never modified.
  const pair = await createPair({ echoEnabled: true, assetName: "H0950", zoom: 0.95 });
  try {
    const sender = pair.puppetSide;
    sender.game.addEchoItem(sender.player, "身高减40cm", {
      color: ["#aa1122"], property: { note: "echo" }, difficulty: 0.2
    });
    sender.game.addOutfitItem(sender.player, "Shirt", { color: ["#223344"] });
    const heightBefore = snapshotItem(sender.player.Appearance.find(item => item.Asset.Group.Name === "Height"));
    const echoBefore = snapshotItem(sender.player.Appearance.find(item => item.Asset.Group.Name === ECHO_GROUP));
    const outfitBefore = snapshotItem(sender.player.Appearance.find(item => item.Asset.Group.Name === "Clothes"));

    sender.game.resetCounts();
    const locked = await pair.sendSet({ adjustmentCm: -150, lockEnabled: true });
    assert.equal(locked.response.status, "ok", JSON.stringify(locked.response.error));
    assert.ok(Math.abs(sender.player.HeightRatio - 0.65) < 1e-9);
    assert.equal(sender.player.Appearance.find(item => item.Asset.Group.Name === ASSET_GROUP).Asset.Name,
      "PuppetClient_Height_M150");
    assert.deepEqual(snapshotItem(sender.player.Appearance.find(item => item.Asset.Group.Name === ECHO_GROUP)), echoBefore);
    assert.deepEqual(snapshotItem(sender.player.Appearance.find(item => item.Asset.Group.Name === "Height")), heightBefore);
    assert.deepEqual(snapshotItem(sender.player.Appearance.find(item => item.Asset.Group.Name === "Clothes")), outfitBefore);
    assert.equal(sender.game.writeCalls().some(call => call.group === ECHO_GROUP), false);
    assert.equal(sender.game.removeCalls().some(call => call.group === ECHO_GROUP), false);
    assert.equal(sender.game.itemUpdateCalls().every(call => call.group === ASSET_GROUP), true);

    // Replacing the PC selection while locked still leaves Echo untouched.
    sender.game.resetCounts();
    const replaced = await pair.sendSet({ adjustmentCm: 80, lockEnabled: true });
    assert.equal(replaced.response.status, "ok", JSON.stringify(replaced.response.error));
    assert.ok(Math.abs(sender.player.HeightRatio - 1.11) < 1e-9);
    assert.equal(sender.player.Appearance.filter(item => item.Asset.Group.Name === ASSET_GROUP).length, 1);
    assert.equal(sender.player.Appearance.find(item => item.Asset.Group.Name === ASSET_GROUP).Asset.Name,
      "PuppetClient_Height_P80");
    assert.deepEqual(snapshotItem(sender.player.Appearance.find(item => item.Asset.Group.Name === ECHO_GROUP)), echoBefore);
    assert.equal(sender.game.itemUpdateCalls().every(call => call.group === ASSET_GROUP), true);

    // An external Echo item change while PC is locked must not be touched by PC.
    sender.game.addEchoItem(sender.player, "身高加10cm", {
      color: ["#00aa99"], property: { note: "echo2" }, difficulty: 0.4
    });
    const echo2Before = snapshotItem(sender.player.Appearance.find(item => item.Asset.Group.Name === ECHO_GROUP));
    sender.game.resetCounts();
    sender.window.CharacterRefresh(sender.player, false, false);
    assert.ok(Math.abs(sender.player.HeightRatio - 1.11) < 1e-9,
      "PC delta remains relative to native height with the changed Echo item present");
    assert.deepEqual(snapshotItem(sender.player.Appearance.find(item => item.Asset.Group.Name === ECHO_GROUP)), echo2Before);
    assert.equal(sender.player.Appearance.find(item => item.Asset.Group.Name === ASSET_GROUP).Asset.Name,
      "PuppetClient_Height_P80");
    assert.equal(sender.game.syncCalls(), 0, "natural refresh sends no appearance sync");
    assert.equal(sender.game.itemUpdateCalls().length, 0);
    assert.equal(sender.game.writeCalls().length, 0);

    // Unlock removes only the PC item; Echo, outfit and native Height remain.
    sender.game.resetCounts();
    const unlocked = await pair.sendSet({ adjustmentCm: 80, lockEnabled: false });
    assert.equal(unlocked.response.status, "ok", JSON.stringify(unlocked.response.error));
    assert.equal(unlocked.response.result.adjustmentCm, 80);
    assert.equal(unlocked.response.result.applied, false);
    assert.equal(sender.player.HeightRatio, 0.95);
    assert.equal(sender.player.Appearance.some(item => item.Asset.Group.Name === ASSET_GROUP), false);
    assert.deepEqual(snapshotItem(sender.player.Appearance.find(item => item.Asset.Group.Name === ECHO_GROUP)), echo2Before);
    assert.deepEqual(snapshotItem(sender.player.Appearance.find(item => item.Asset.Group.Name === "Height")), heightBefore);
    assert.deepEqual(snapshotItem(sender.player.Appearance.find(item => item.Asset.Group.Name === "Clothes")), outfitBefore);
    assert.equal(sender.game.syncCalls(), 1);
    assert.equal(sender.game.itemUpdateCalls().length, 1);
    assert.equal(sender.game.itemUpdateCalls()[0].group, ASSET_GROUP);

    // Relock then Reset returns to zero/unlocked and keeps Echo.
    const relocked = await pair.sendSet({ adjustmentCm: -40, lockEnabled: true });
    assert.equal(relocked.response.status, "ok", JSON.stringify(relocked.response.error));
    assert.ok(Math.abs(sender.player.HeightRatio - 0.87) < 1e-9);
    sender.game.resetCounts();
    const reset = await pair.sendSet({ adjustmentCm: 0, lockEnabled: false });
    assert.equal(reset.response.status, "ok", JSON.stringify(reset.response.error));
    assert.equal(reset.response.result.adjustmentCm, 0);
    assert.equal(reset.response.result.lockEnabled, false);
    assert.equal(reset.response.result.applied, false);
    assert.equal(sender.player.HeightRatio, 0.95);
    assert.equal(sender.player.Appearance.some(item => item.Asset.Group.Name === ASSET_GROUP), false);
    assert.deepEqual(snapshotItem(sender.player.Appearance.find(item => item.Asset.Group.Name === ECHO_GROUP)), echo2Before);
    assert.equal(sender.game.itemUpdateCalls().length, 1);
    assert.equal(sender.game.itemUpdateCalls()[0].group, ASSET_GROUP);

    // Lock again, then destroy/cleanup: PC item is removed, Echo item survives.
    const lockedAgain = await pair.sendSet({ adjustmentCm: -150, lockEnabled: true });
    assert.equal(lockedAgain.response.status, "ok", JSON.stringify(lockedAgain.response.error));
    assert.ok(Math.abs(sender.player.HeightRatio - 0.65) < 1e-9);
    sender.stop();
    assert.equal(sender.player.Appearance.some(item => item.Asset.Group.Name === ASSET_GROUP), false,
      "controller destroy removes the PC modifier");
    assert.deepEqual(snapshotItem(sender.player.Appearance.find(item => item.Asset.Group.Name === ECHO_GROUP)), echo2Before,
      "controller destroy leaves Echo's item untouched");
    assert.equal(sender.game.hookCount("CharacterAppearanceSetHeightModifiers"), 0);
    sender.window.CharacterRefresh(sender.player, false, false);
    assert.equal(sender.player.HeightRatio, 0.95, "native height is restored after cleanup");
  } finally {
    pair.stop();
  }
});

test("mocked registration failure fails closed: no local-only height, no hooks, no messages", async () => {
  const pair = await createPair({
    assetName: "H0950", zoom: 0.95, registrationFailure: true
  });
  try {
    const sender = pair.puppetSide;
    assert.equal(sender.installs.length, 1);
    assert.equal(sender.installs[0].installed, true, "feature stays installed in degraded mode");
    assert.equal(sender.game.AssetGet(ASSET_FAMILY, ASSET_GROUP, "PuppetClient_Height_M150"), null);
    assert.equal(sender.game.AssetGroupGet(ASSET_FAMILY, ASSET_GROUP), null);
    assert.equal(sender.game.hookCount("CharacterAppearanceSetHeightModifiers"), 0);
    assert.equal(sender.game.hookInstalls.length, 0);

    const initial = sender.puppet.getPresence().puppetSize;
    assert.ok(initial);
    assert.equal(initial.assetsAvailable, false);
    assert.equal(initial.supported, false);
    assert.equal(initial.applied, false);
    assert.equal(initial.hookActive, false);
    assert.equal(typeof initial.assetsReason, "string");
    assert.ok(initial.assetsReason.length > 0, "failure reason is reported");
    assert.equal(initial.adjustmentCm, 0);
    assert.equal(initial.lockEnabled, false);

    sender.game.resetCounts();
    const locked = await pair.sendSet({ adjustmentCm: -150, lockEnabled: true });
    assert.equal(locked.response.status, "error", "locked apply fails when assets are unavailable");
    assert.equal(sender.player.HeightRatio, 0.95, "no local-only ratio change");
    assert.equal(sender.player.Appearance.some(item => item.Asset.Group.Name === ASSET_GROUP), false);
    assert.equal(sender.game.syncCalls(), 0);
    assert.equal(sender.game.itemUpdateCalls().length, 0);
    assert.equal(sender.game.writeCalls().length, 0);
    assert.equal(sender.game.refreshCalls().length, 0);
    assert.equal(sender.game.hookCount("CharacterAppearanceSetHeightModifiers"), 0);

    const after = sender.puppet.getPresence().puppetSize;
    assert.equal(after.assetsAvailable, false);
    assert.equal(after.supported, false);
    assert.equal(after.lockEnabled, false, "failed apply leaves the previous state intact");
    assert.equal(after.adjustmentCm, 0);
    assert.equal(after.applied, false);
  } finally {
    pair.stop();
  }
});

test("mocked late join, natural refresh, reconnect restore and stale startup cleanup keep rendering and bounded updates", async () => {
  const pair = await createPair({ assetName: "H0950", zoom: 0.95 });
  try {
    const sender = pair.puppetSide;
    const initial = await pair.sendSet({ adjustmentCm: -150, lockEnabled: true });
    assert.equal(initial.response.status, "ok", JSON.stringify(initial.response.error));
    assert.ok(Math.abs(sender.player.HeightRatio - 0.65) < 1e-9);
    const appliedBundle = bundleFromClient(sender);

    // Receiver joins after the size was already applied.
    const late = createPCReceiver({ assetName: "H0950", zoom: 0.95 });
    try {
      const loaded = loadBundleOnReceiver(late, late.game.other, appliedBundle);
      assert.equal(loaded.dropped.length, 0);
      assert.ok(Math.abs(late.game.other.HeightRatio - 0.65) < 1e-9,
        "late-joining PC receiver renders the applied height");
      assert.equal(heightFromRatio(late.game.other.HeightRatio), 105);
      assert.equal(late.game.hookCount("CharacterAppearanceSetHeightModifiers"), 1);
      assert.equal(late.game.syncCalls(), 0);
    } finally {
      late.stop();
    }

    // Reconnect/new receiver instance loads the same persisted appearance bundle.
    const reconnected = createPCReceiver({ assetName: "H0950", zoom: 0.95 });
    try {
      loadBundleOnReceiver(reconnected, reconnected.game.other, appliedBundle);
      assert.ok(Math.abs(reconnected.game.other.HeightRatio - 0.65) < 1e-9);
      reconnected.game.resetCounts();
      reconnected.window.CharacterRefresh(reconnected.game.other, false, false);
      assert.ok(Math.abs(reconnected.game.other.HeightRatio - 0.65) < 1e-9,
        "room change/refresh recomputes the same height without drift");
      assert.equal(reconnected.game.refreshCalls().length, 1);
      assert.equal(reconnected.game.syncCalls(), 0);
      assert.equal(reconnected.game.itemUpdateCalls().length, 0);
      assert.equal(reconnected.game.writeCalls().length, 0);
    } finally {
      reconnected.stop();
    }

    // Natural refresh on the sender re-applies the hook without duplicate appearance work.
    sender.game.resetCounts();
    sender.player.HeightModifier = -120;
    sender.player.HeightRatioProportion = 0.4;
    sender.window.CharacterRefresh(sender.player, true, false);
    assert.ok(Math.abs(sender.player.HeightRatio - 0.65) < 1e-9);
    assert.equal(sender.player.HeightModifier, -120);
    assert.equal(sender.player.HeightRatioProportion, 0.4);
    assert.equal(sender.game.refreshCalls().length, 1, "only BC's own refresh ran");
    assert.equal(sender.game.syncCalls(), 0);
    assert.equal(sender.game.itemUpdateCalls().length, 0);
    assert.equal(sender.player.Appearance.filter(item => item.Asset.Group.Name === ASSET_GROUP).length, 1);

    // Reconnect/reload restores a locked record and inserts no duplicate hook/item.
    const reloaded = await pair.reloadPuppet();
    assert.ok(reloaded.restored.includes("puppet-size"), "locked record is restored on reload");
    assert.ok(Math.abs(reloaded.puppetSide.player.HeightRatio - 0.65) < 1e-9);
    const restoredItem = reloaded.puppetSide.player.Appearance.find(item => item.Asset.Group.Name === ASSET_GROUP);
    assert.ok(restoredItem);
    assert.equal(restoredItem.Asset.Name, "PuppetClient_Height_M150");
    assert.equal(reloaded.puppetSide.game.hookCount("CharacterAppearanceSetHeightModifiers"), 1);
    assert.equal(reloaded.puppetSide.game.hookInstallsFor("CharacterAppearanceSetHeightModifiers").length, 1);
    assert.equal(reloaded.puppetSide.player.Appearance.filter(item => item.Asset.Group.Name === ASSET_GROUP).length, 1);
    assert.equal(reloaded.puppetSide.puppet.getPresence().puppetSize.applied, true);
    assert.equal(reloaded.puppetSide.puppet.getPresence().puppetSize.effectiveHeightCm, 105);

    const secondRestore = await reloaded.puppetSide.restore();
    assert.ok(secondRestore.includes("puppet-size"));
    assert.equal(reloaded.puppetSide.game.hookCount("CharacterAppearanceSetHeightModifiers"), 1,
      "repeated restore does not duplicate the hook");
    assert.ok(Math.abs(reloaded.puppetSide.player.HeightRatio - 0.65) < 1e-9);
    assert.equal(reloaded.puppetSide.player.Appearance.filter(item => item.Asset.Group.Name === ASSET_GROUP).length, 1);

    // A receiver joining after reload still renders the same height.
    const afterReloadReceiver = createPCReceiver({ assetName: "H0950", zoom: 0.95 });
    try {
      loadBundleOnReceiver(afterReloadReceiver, afterReloadReceiver.game.other, bundleFromClient(reloaded.puppetSide));
      assert.ok(Math.abs(afterReloadReceiver.game.other.HeightRatio - 0.65) < 1e-9);
    } finally {
      afterReloadReceiver.stop();
    }

    // Unlock persists; reload does not replay an unlocked record and leaves native appearance.
    const unlock = await pair.sendSet({ adjustmentCm: -150, lockEnabled: false });
    assert.equal(unlock.response.status, "ok", JSON.stringify(unlock.response.error));
    assert.equal(reloaded.puppetSide.player.HeightRatio, 0.95);
    assert.equal(reloaded.puppetSide.player.Appearance.some(item => item.Asset.Group.Name === ASSET_GROUP), false);
    const afterUnlockReload = await pair.reloadPuppet();
    assert.equal(afterUnlockReload.restored.includes("puppet-size"), false,
      "unlocked record is not replayed on reload");
    assert.equal(afterUnlockReload.puppetSide.player.HeightRatio, 0.95);
    assert.equal(afterUnlockReload.puppetSide.player.Appearance.some(item => item.Asset.Group.Name === ASSET_GROUP), false);
    assert.equal(afterUnlockReload.puppetSide.game.hookCount("CharacterAppearanceSetHeightModifiers"), 1,
      "unlocked fresh runtime still has exactly one receiver hook");
    afterUnlockReload.puppetSide.stop();
    assert.equal(afterUnlockReload.puppetSide.game.hookCount("CharacterAppearanceSetHeightModifiers"), 0,
      "cleanup removes the height hook");
    assert.equal(afterUnlockReload.puppetSide.player.HeightRatio, 0.95);
    afterUnlockReload.puppetSide.game.resetCounts();
    afterUnlockReload.puppetSide.window.CharacterRefresh(afterUnlockReload.puppetSide.player, false, false);
    assert.equal(afterUnlockReload.puppetSide.player.HeightRatio, 0.95, "no stale hook survives cleanup");
  } finally {
    pair.stop();
  }

  // A fresh runtime with a stale recognized PC item from an earlier session:
  // initial defaults cleanup removes only that item and synchronises once.
  const cleanupSide = createPuppetSide({
    assetName: "H0950",
    zoom: 0.95,
    seed({ window, game }) {
      window.InventoryWear(game.player, "PuppetClient_Height_M150", ASSET_GROUP, [], 0, null, null, false);
      game.addEchoItem(game.player, "身高减40cm", { color: ["#abcdef"], property: { keep: true } });
      game.addOutfitItem(game.player, "Shirt", { color: ["#123123"] });
    }
  });
  try {
    const game = cleanupSide.game;
    assert.equal(cleanupSide.player.Appearance.some(item => item.Asset.Group.Name === ASSET_GROUP), false,
      "fresh defaults remove a stale recognized PC item");
    assert.equal(cleanupSide.player.HeightRatio, 0.95, "stale PC item no longer scales the player");
    assert.equal(game.refreshCalls().length, 1);
    assert.equal(game.refreshCalls()[0].push, false);
    assert.equal(game.syncCalls(), 1, "stale cleanup is synchronised once");
    assert.equal(game.itemUpdateCalls().length, 1);
    assert.equal(game.itemUpdateCalls()[0].group, ASSET_GROUP);
    assert.equal(cleanupSide.player.Appearance.find(item => item.Asset.Group.Name === ECHO_GROUP).Asset.Name, "身高减40cm");
    assert.equal(cleanupSide.player.Appearance.find(item => item.Asset.Group.Name === "Clothes").Asset.Name, "Shirt");
    assert.equal(cleanupSide.player.Appearance.find(item => item.Asset.Group.Name === "Height").Asset.Name, "H0950");
  } finally {
    cleanupSide.stop();
  }
});

test("mocked multiplayer message hygiene: one PC-group update per real change, duplicates suppressed, no Echo-group updates", async () => {
  const pair = await createPair({ assetName: "H0950", zoom: 0.95 });
  try {
    const sender = pair.puppetSide;
    sender.game.addEchoItem(sender.player, "身高减40cm", { color: ["#ff00aa"] });
    sender.game.resetCounts();

    const first = await pair.sendSet({ adjustmentCm: -40, lockEnabled: true });
    assert.equal(first.response.status, "ok", JSON.stringify(first.response.error));
    assert.equal(sender.game.refreshCalls().length, 1);
    assert.equal(sender.game.syncCalls(), 1);
    assert.equal(sender.game.itemUpdateCalls().length, 1);
    assert.equal(sender.game.itemUpdateCalls()[0].group, ASSET_GROUP);
    assert.equal(sender.game.writeCalls().length, 1);

    // Repeated identical set must not touch appearance or send network updates.
    sender.game.resetCounts();
    const repeated = await pair.sendSet({ adjustmentCm: -40, lockEnabled: true });
    assert.equal(repeated.response.status, "ok", JSON.stringify(repeated.response.error));
    assert.equal(sender.game.refreshCalls().length, 0);
    assert.equal(sender.game.syncCalls(), 0);
    assert.equal(sender.game.itemUpdateCalls().length, 0);
    assert.equal(sender.game.writeCalls().length, 0);
    assert.equal(sender.game.removeCalls().length, 0);
    assert.equal(sender.game.hookCount("CharacterAppearanceSetHeightModifiers"), 1);
    assert.equal(sender.player.Appearance.filter(item => item.Asset.Group.Name === ASSET_GROUP).length, 1);

    // Each real change sends exactly one sync + one targeted PC-group update.
    sender.game.resetCounts();
    const changed = await pair.sendSet({ adjustmentCm: 80, lockEnabled: true });
    assert.equal(changed.response.status, "ok", JSON.stringify(changed.response.error));
    assert.equal(sender.game.refreshCalls().length, 1);
    assert.equal(sender.game.syncCalls(), 1);
    assert.equal(sender.game.itemUpdateCalls().length, 1);
    assert.equal(sender.game.itemUpdateCalls()[0].group, ASSET_GROUP);
    assert.equal(sender.game.writeCalls().filter(call => call.group === ASSET_GROUP).length, 1);
    assert.equal(sender.game.removeCalls().length, 0,
      "replacing the PC item is one in-group write, not a separate remove");

    sender.game.resetCounts();
    const unlocked = await pair.sendSet({ adjustmentCm: 80, lockEnabled: false });
    assert.equal(unlocked.response.status, "ok", JSON.stringify(unlocked.response.error));
    assert.equal(sender.game.refreshCalls().length, 1);
    assert.equal(sender.game.syncCalls(), 1);
    assert.equal(sender.game.itemUpdateCalls().length, 1);
    assert.equal(sender.game.itemUpdateCalls()[0].group, ASSET_GROUP);
    assert.equal(sender.game.removeCalls().filter(call => call.group === ASSET_GROUP).length, 1);

    // Every room item update emitted during the test targeted only the PC group.
    assert.equal(sender.game.itemUpdateCalls().every(call => call.group === ASSET_GROUP), true);
    assert.equal(sender.player.Appearance.some(item => item.Asset.Group.Name === ASSET_GROUP), false);
    assert.equal(sender.player.Appearance.find(item => item.Asset.Group.Name === ECHO_GROUP).Asset.Name, "身高减40cm");

    // Natural refresh of another character triggers no network traffic and no PC write.
    sender.game.resetCounts();
    const otherBefore = sender.game.other.HeightRatio;
    sender.window.CharacterRefresh(sender.game.other, false, false);
    assert.equal(sender.game.other.HeightRatio, otherBefore);
    assert.equal(sender.game.refreshCalls().length, 1);
    assert.equal(sender.game.syncCalls(), 0);
    assert.equal(sender.game.itemUpdateCalls().length, 0);
    assert.equal(sender.game.writeCalls().length, 0);

    // Receiver rendering never emits sender-side network/appearance work.
    sender.game.resetCounts();
    const receiver = createPCReceiver({ assetName: "H0950", zoom: 0.95 });
    try {
      loadBundleOnReceiver(receiver, receiver.game.other, bundleFromClient(sender));
      assert.equal(receiver.game.refreshCalls().length, 1);
      assert.equal(receiver.game.syncCalls(), 0);
      assert.equal(receiver.game.itemUpdateCalls().length, 0);
      assert.equal(receiver.game.writeCalls().length, 0);
      assert.equal(receiver.game.hookCount("CharacterAppearanceSetHeightModifiers"), 1);
    } finally {
      receiver.stop();
    }
  } finally {
    pair.stop();
  }
});
