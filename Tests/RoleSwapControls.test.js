"use strict";

// Simulated Task 28 regression coverage: Transfer Control role swap plus a
// complete OFF reset of every control previously imposed on the original
// Puppet. These tests run real Core modules and real executors in two isolated
// account VM contexts with an in-memory PUPPET/1 bridge and fake timers.

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const Bond = require("../Core/Bond-Engine.js");

const root = path.resolve(__dirname, "..");
const read = relative => fs.readFileSync(path.join(root, relative), "utf8");
const plain = value => (value === undefined ? undefined : JSON.parse(JSON.stringify(value)));

async function flush(count = 20) {
  for (let i = 0; i < count; i += 1) await new Promise(resolve => setImmediate(resolve));
}

function must(result) {
  assert.equal(result.ok, true, result.code + ": " + result.message);
  return result.state;
}

function makeBond(world, puppeteer, puppet, id, start = 0) {
  let state = must(Bond.requestBond(world, puppeteer, puppet, start, id));
  state = must(Bond.acceptRequest(state, puppet, id, start + Bond.ACCEPT_DELAY_MS));
  const ready = start + Bond.ACCEPT_DELAY_MS + Bond.CONFIRM_DELAY_MS;
  state = must(Bond.confirmTransaction(state, puppet, id, ready));
  state = must(Bond.prepareTransaction(state, puppeteer, id, ready + 1));
  state = must(Bond.prepareTransaction(state, puppet, id, ready + 1));
  state = must(Bond.finalizeTransaction(state, puppeteer, id, ready + 2));
  state = must(Bond.finalizeTransaction(state, puppet, id, ready + 2));
  return state;
}

class FakeElement {
  constructor(tag, doc) {
    this.tagName = String(tag).toUpperCase();
    this.ownerDocument = doc || null;
    this.children = [];
    this.parentNode = null;
    this.parent = null;
    this.attributes = {};
    this.dataset = {};
    this.listeners = {};
    this.style = { remove() {} };
    this.className = "";
    this.id = "";
    this.hidden = false;
    this.disabled = false;
    this.checked = false;
    this.type = "";
    this.value = "";
    this.title = "";
    this.src = "";
    this.clientWidth = 320;
    this.clientHeight = 200;
    this.maxLength = 2500;
    this._text = "";
    this.classList = {
      add: (...names) => {
        const set = new Set(String(this.className || "").split(/\s+/).filter(Boolean));
        for (const name of names) set.add(String(name));
        this.className = [...set].join(" ");
      },
      remove: (...names) => {
        const remove = new Set(names.map(String));
        this.className = String(this.className || "").split(/\s+/)
          .filter(name => name && !remove.has(name)).join(" ");
      },
      toggle: (name, force) => {
        const list = String(this.className || "").split(/\s+/).filter(Boolean);
        const has = list.includes(name);
        const next = force === undefined ? !has : force === true;
        if (next && !has) list.push(name);
        if (!next && has) list.splice(list.indexOf(name), 1);
        this.className = list.join(" ");
        return next;
      },
      contains: name => String(this.className || "").split(/\s+/).includes(name)
    };
  }
  get firstChild() { return this.children[0] || null; }
  get lastChild() { return this.children[this.children.length - 1] || null; }
  get textContent() {
    if (!this.children.length) return this._text;
    return this._text + this.children.map(child => child.textContent || "").join("");
  }
  set textContent(value) {
    this._text = String(value == null ? "" : value);
    this.children = [];
  }
  setAttribute(name, value) {
    this.attributes[String(name)] = String(value);
    if (name === "id") this.id = String(value);
  }
  getAttribute(name) {
    return Object.prototype.hasOwnProperty.call(this.attributes, name)
      ? this.attributes[name] : null;
  }
  addEventListener(type, handler) { (this.listeners[type] ||= []).push(handler); }
  removeEventListener(type, handler) {
    const list = this.listeners[type];
    if (list) this.listeners[type] = list.filter(item => item !== handler);
  }
  dispatch(type, event = {}) {
    const payload = { type, target: this, currentTarget: this, preventDefault() {}, stopPropagation() {}, ...event };
    for (const handler of [...(this.listeners[type] || [])]) handler.call(this, payload);
  }
  click() { if (!this.disabled) this.dispatch("click"); }
  append(...nodes) { for (const node of nodes) this.appendChild(node); }
  appendChild(node) {
    if (!node) return node;
    if (node.parentNode) node.parentNode.removeChild(node);
    node.parentNode = this;
    node.parent = this;
    this.children.push(node);
    return node;
  }
  removeChild(node) {
    const index = this.children.indexOf(node);
    if (index >= 0) this.children.splice(index, 1);
    if (node) { node.parentNode = null; node.parent = null; }
    return node;
  }
  replaceChildren(...nodes) {
    for (const child of [...this.children]) { child.parentNode = null; child.parent = null; }
    this.children = [];
    for (const node of nodes) this.appendChild(node);
  }
  remove() { if (this.parentNode) this.parentNode.removeChild(this); }
  focus() {}
  querySelector() { return null; }
  querySelectorAll() { return []; }
}

function makeDocument() {
  const doc = {
    activeElement: null,
    hidden: false,
    body: null,
    head: null,
    documentElement: null,
    createElement(tag) { return new FakeElement(tag, doc); },
    addEventListener() {},
    removeEventListener() {},
    getElementById(id) {
      const find = node => {
        if (!node) return null;
        if (node.id === id) return node;
        for (const child of node.children || []) {
          const found = find(child);
          if (found) return found;
        }
        return null;
      };
      return find(doc.documentElement) || find(doc.body);
    },
    querySelector() { return null; },
    querySelectorAll() { return []; }
  };
  doc.documentElement = new FakeElement("html", doc);
  doc.head = new FakeElement("head", doc);
  doc.body = new FakeElement("body", doc);
  doc.documentElement.appendChild(doc.head);
  doc.documentElement.appendChild(doc.body);
  return doc;
}

const MODULE_FILES = [
  "Core/Layers.js",
  "Core/Control-State.js",
  "Core/Storage.js",
  "Core/Puppet-Core.js",
  "Core/Puppet-Features.js",
  "Features/Speech-Rules.js",
  "Features/Blindness-Timer.js",
  "Features/Text-Overlay-Shared.js",
  "Features/Orgasm-Controller-Shared.js",
  "Features/Position-Controller-Shared.js",
  "Features/Position-Transition.js",
  "Features/Executors/Luck.js",
  "Features/Executors/Sedate.js",
  "Features/Executors/Blindness.js",
  "Features/Executors/Type.js",
  "Features/Executors/Words.js",
  "Features/Executors/Speech-Controls.js",
  "Features/Executors/Text-Overlay.js",
  "Features/Executors/Orgasm-Controller.js",
  "Features/Executors/Position-Controller.js",
  "Core/Puppeteer-Core.js",
  "Core/Session.js"
];

const EXPECTED_EXECUTORS = [
  "luck", "sedate", "blindness", "type", "words",
  "speech-controls", "text-overlay", "orgasm-controller", "position-controller"
];

function createHub() {
  return { accounts: {}, sessionQueue: [] };
}

function createAccountEnv(id, hub, options = {}) {
  const ownId = String(id);
  const start = Number.isFinite(options.start) ? options.start : 1_700_000_000_000;
  const clock = { now: start };
  const timers = new Map();
  let timerSeq = 0;
  const timerHistory = [];
  function schedule(fn, delay, repeat) {
    const handle = ++timerSeq;
    const wait = Math.max(0, Number(delay) || 0);
    const every = repeat ? Math.max(1, Number(delay) || 1) : null;
    const entry = { id: handle, fn, delay: wait, at: clock.now + wait, every };
    timers.set(handle, entry);
    timerHistory.push({ id: handle, delay: wait, every, at: entry.at });
    return handle;
  }
  function fakeSetTimeout(fn, delay) { return schedule(fn, delay, false); }
  function fakeSetInterval(fn, delay) { return schedule(fn, delay, true); }
  function fakeClear(handle) { timers.delete(handle); }
  async function advance(ms) {
    const target = clock.now + ms;
    let guard = 0;
    while (guard++ < 5000) {
      let due = null;
      for (const entry of timers.values()) {
        if (entry.at > target) continue;
        if (!due || entry.at < due.at || (entry.at === due.at && entry.id < due.id)) due = entry;
      }
      if (!due) break;
      clock.now = due.at;
      if (due.every !== null) {
        due.at = clock.now + due.every;
      } else {
        timers.delete(due.id);
      }
      try { due.fn(); } catch (error) { console.warn("[RoleSwap test timer]", error); }
      await flush(2);
    }
    clock.now = target;
    await flush(4);
  }
  class FakeDate extends Date {
    constructor(...args) { if (args.length) super(...args); else super(clock.now); }
    static now() { return clock.now; }
  }
  const math = Object.create(Math);
  math.random = () => 0.5;

  const doc = makeDocument();
  const windowListeners = new Map();
  const documentListeners = new Map();
  function addListener(map, type, fn) {
    const list = map.get(type) || [];
    if (!list.includes(fn)) list.push(fn);
    map.set(type, list);
  }
  function removeListener(map, type, fn) {
    const list = map.get(type);
    if (list) map.set(type, list.filter(item => item !== fn));
  }
  doc.addEventListener = (type, fn) => addListener(documentListeners, type, fn);
  doc.removeEventListener = (type, fn) => removeListener(documentListeners, type, fn);

  const hooks = new Map();
  function runHook(name, args, fallback) {
    const list = (hooks.get(name) || []).slice().sort((a, b) => b.priority - a.priority);
    let next = fallback;
    for (let index = list.length - 1; index >= 0; index -= 1) {
      const callback = list[index].callback;
      const previous = next;
      next = currentArgs => callback(currentArgs, previous);
    }
    return next(args);
  }
  const modApi = {
    hookFunction(name, priority, callback) {
      const list = hooks.get(name) || [];
      const entry = { priority, callback };
      list.push(entry);
      hooks.set(name, list);
      return () => {
        const current = hooks.get(name) || [];
        const index = current.indexOf(entry);
        if (index >= 0) current.splice(index, 1);
      };
    }
  };

  const player = {
    MemberNumber: Number(ownId),
    Name: ownId === "1" ? "Alice" : "Bob",
    Nickname: ownId === "1" ? "Alice" : "Bob",
    IsPlayer() { return true; },
    ActivePoseMapping: { BodyUpper: "BaseUpper", BodyLower: "BaseLower" },
    PoseMapping: { BodyUpper: "BaseUpper", BodyLower: "BaseLower" },
    get ActivePose() { return Object.values(this.PoseMapping); },
    AllowedActivePose: [
      "BaseUpper", "Yoked", "OverTheHead", "BackBoxTie", "BackElbowTouch", "BackCuffs",
      "BaseLower", "LegsClosed", "Kneel", "KneelingSpread", "AllFours"
    ],
    AllowedActivePoseMapping: {},
    ArousalSettings: { Progress: 0, OrgasmTimer: 0, OrgasmStage: 0 },
    ExtensionSettings: {}
  };
  if (options.initialStorage !== undefined) {
    player.ExtensionSettings.PuppetClient = plain(options.initialStorage);
  }
  const poseFemale3DCG = [
    { Name: "BaseUpper", Category: "BodyUpper", AllowMenu: true },
    { Name: "Yoked", Category: "BodyUpper", AllowMenu: true },
    { Name: "OverTheHead", Category: "BodyUpper", AllowMenu: true },
    { Name: "BackBoxTie", Category: "BodyUpper", AllowMenu: true },
    { Name: "BackElbowTouch", Category: "BodyUpper", AllowMenu: true },
    { Name: "BackCuffs", Category: "BodyUpper", AllowMenu: true },
    { Name: "BaseLower", Category: "BodyLower", AllowMenu: true },
    { Name: "LegsClosed", Category: "BodyLower", AllowMenu: true },
    { Name: "Kneel", Category: "BodyLower", AllowMenu: true },
    { Name: "KneelingSpread", Category: "BodyLower", AllowMenu: true },
    { Name: "Spread", Category: "BodyLower", AllowMenu: false },
    { Name: "AllFours", Category: "BodyFull", AllowMenuTransient: true },
    { Name: "Hogtied", Category: "BodyFull", AllowMenu: false }
  ];
  const poseRecord = Object.fromEntries(poseFemale3DCG.map(entry => [entry.Name, entry]));
  function effectiveMapping(active) {
    const result = {};
    for (const [category, name] of Object.entries(active || {})) result[category] = name;
    if (result.BodyFull) {
      delete result.BodyUpper;
      delete result.BodyLower;
    } else {
      if (!result.BodyUpper) result.BodyUpper = "BaseUpper";
      if (!result.BodyLower) result.BodyLower = "BaseLower";
    }
    return result;
  }
  const gameStats = {
    poseCalls: [],
    syncCalls: [],
    orgasmPrepareCalls: 0,
    orgasmStartCalls: 0,
    orgasmStopCalls: 0,
    setArousalCalls: 0
  };
  const game = {
    PoseSetActive(character, poseName, forceChange) {
      gameStats.poseCalls.push(poseName);
      if (character !== player) return;
      const record = poseName == null ? null : poseRecord[poseName];
      if (!record) {
        character.ActivePoseMapping = { BodyUpper: "BaseUpper", BodyLower: "BaseLower" };
      } else if (record.Category === "BodyFull" || forceChange) {
        character.ActivePoseMapping = { [record.Category]: record.Name };
      } else {
        const next = { ...character.ActivePoseMapping };
        next[record.Category] = record.Name;
        character.ActivePoseMapping = next;
      }
      character.PoseMapping = effectiveMapping(character.ActivePoseMapping);
    },
    PoseAvailable(character, category, poseName) {
      const list = character && character.AllowedActivePoseMapping
        ? character.AllowedActivePoseMapping[category] : null;
      return !Array.isArray(list) || list.includes(poseName);
    },
    PoseCategoryAvailable(character, category) {
      if (!character) return false;
      const list = character.AllowedActivePoseMapping
        ? character.AllowedActivePoseMapping[category] : null;
      return !Array.isArray(list) || list.length > 0;
    },
    PoseCanChangeUnaidedStatus() { return 3; },
    ChatRoomOwnerPresenceRule() { return false; },
    CharacterRefresh(character) {
      if (character === player) character.PoseMapping = effectiveMapping(character.ActivePoseMapping);
    },
    ServerSend(type, payload) { gameStats.syncCalls.push({ type, payload: plain(payload) }); }
  };
  const window = {
    window: null,
    console: { info() {}, warn() {}, error() {}, log() {} },
    document: doc,
    Player: player,
    Date: FakeDate,
    Math: math,
    JSON,
    Object,
    Array,
    Number,
    String,
    Boolean,
    RegExp,
    Map,
    Set,
    Promise,
    Intl,
    innerWidth: 1280,
    innerHeight: 720,
    localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    PuppetBondEngine: Bond,
    PuppetClientStorage: {},
    PuppetClientTransport: {},
    PuppetClientAccountStore: null,
    PuppetBondSession: null,
    PuppetClientModSDK: { api: modApi },
    setTimeout: fakeSetTimeout,
    clearTimeout: fakeClear,
    setInterval: fakeSetInterval,
    clearInterval: fakeClear,
    performance: { now: () => clock.now },
    ServerPlayerExtensionSettingsSync() {},
    ServerSend: (type, payload) => game.ServerSend(type, payload),
    CharacterNickname: character => String(character && (character.Nickname || character.Name) || "Player"),
    CurrentScreen: "ChatRoom",
    ChatRoomCharacter: [],
    PoseFemale3DCG: poseFemale3DCG,
    PoseSetActive: (character, poseName, forceChange, refreshDialog) =>
      game.PoseSetActive(character, poseName, forceChange, refreshDialog),
    PoseAvailable: (character, category, poseName) => game.PoseAvailable(character, category, poseName),
    PoseCategoryAvailable: (character, category) => game.PoseCategoryAvailable(character, category),
    PoseCanChangeUnaidedStatus: (character, poseName) => game.PoseCanChangeUnaidedStatus(character, poseName),
    ChatRoomOwnerPresenceRule: (rule, character) => game.ChatRoomOwnerPresenceRule(rule, character),
    CharacterRefresh: (character, push, refreshDialog) => {
      game.CharacterRefresh(character, push);
      return runHook("CharacterRefresh", [character, push, refreshDialog], () =>
        game.CharacterRefresh(character, push));
    },
    DialogSelfMenuMapping: { Pose: { _ClickButton() {} } },
    DialogMenuMapping: {
      items: {
        C: null,
        focusGroup: null,
        _GetClickedObject() { return null; },
        clickStatusCallbacks: {},
        _ClickButton() {}
      }
    },
    InventoryGet: () => null,
    ChatRoomToggleKneel() {},
    ChatRoomAttemptStandMinigameEnd() {},
    ChatRoomKneelStandAssist() {},
    ActivityOrgasmPrepare(character) {
      gameStats.orgasmPrepareCalls += 1;
      if (character && character.ArousalSettings) character.ArousalSettings.OrgasmTimer = clock.now + 500;
    },
    ActivityOrgasmStart() { gameStats.orgasmStartCalls += 1; },
    ActivityOrgasmStop() { gameStats.orgasmStopCalls += 1; },
    ActivitySetArousal() { gameStats.setArousalCalls += 1; },
    addEventListener(type, fn) { addListener(windowListeners, type, fn); },
    removeEventListener(type, fn) { removeListener(windowListeners, type, fn); }
  };
  window.window = window;
  const context = vm.createContext({
    window,
    document: doc,
    console: window.console,
    Date: FakeDate,
    Math: math,
    JSON,
    Object,
    Array,
    Number,
    String,
    Boolean,
    RegExp,
    Map,
    Set,
    Promise,
    Intl,
    setTimeout: fakeSetTimeout,
    clearTimeout: fakeClear,
    setInterval: fakeSetInterval,
    clearInterval: fakeClear
  });

  for (const file of MODULE_FILES) {
    vm.runInContext(read(file), context, { filename: file });
  }

  const store = window.PuppetClientStorage.create(ownId);
  window.PuppetClientAccountStore = store;
  if (!options.initialStorage && options.records) {
    const own = plain(options.records[ownId]);
    const peers = Object.entries(options.records)
      .filter(([peerId]) => peerId !== ownId)
      .map(([, record]) => plain(record));
    store.saveWorldRecords(own, peers);
  }

  const env = {
    id: ownId, memberNumber: ownId, window, document: doc, store, clock, timers,
    timerHistory, gameStats, hooks, modApi, player, context,
    sessionSent: [], puppetSent: [], puppeteerSent: [], puppeteerResponses: [], responseSeen: [],
    onPuppeteerSend: null,
    session: null, puppet: null, puppeteer: null,
    sessionHandler: null, puppetHandler: null, puppeteerHandler: null,
    timerSeq: () => timerSeq,
    advance,
    runHook,
    emitWindow(type, event = {}) {
      for (const fn of [...(windowListeners.get(type) || [])]) fn({ type, target: window, preventDefault() {}, ...event });
    },
    emitDocument(type, event = {}) {
      for (const fn of [...(documentListeners.get(type) || [])]) fn({ type, target: doc, ...event });
    }
  };
  hub.accounts[ownId] = env;

  const puppet = window.PuppetClientPuppetCore.create({
    id: ownId,
    store,
    authorizePuppeteer: id => !!(env.session && env.session.isVerifiedPuppeteer(String(id)))
  });
  env.puppet = puppet;
  window.PuppetClientPuppet = puppet;
  const installs = window.PuppetClientPuppetFeatures.compose(puppet);
  env.installs = installs;

  const puppetTransport = {
    subscribe(fn) {
      env.puppetHandler = fn;
      return () => { if (env.puppetHandler === fn) env.puppetHandler = null; };
    },
    send(packet) {
      env.puppetSent.push(plain(packet));
      const target = hub.accounts[String(packet.to)];
      if (!target || typeof target.puppeteerHandler !== "function") return false;
      target.puppeteerHandler(plain(packet));
      return true;
    }
  };
  puppet.attachTransport(puppetTransport);

  const puppeteer = window.PuppetClientPuppeteerCore.create({ id: ownId });
  env.puppeteer = puppeteer;
  window.PuppetClientPuppeteer = puppeteer;
  if (typeof puppeteer.onResponse === "function") {
    puppeteer.onResponse(message => env.puppeteerResponses.push(plain(message)));
  }
  const puppeteerTransport = {
    subscribe(fn) {
      env.puppeteerHandler = fn;
      return () => { if (env.puppeteerHandler === fn) env.puppeteerHandler = null; };
    },
    send(packet) {
      const copy = plain(packet);
      env.puppeteerSent.push(copy);
      if (typeof env.onPuppeteerSend === "function") env.onPuppeteerSend(copy);
      const target = hub.accounts[String(packet.to)];
      if (!target || typeof target.puppetHandler !== "function") return false;
      target.puppetHandler(copy);
      return true;
    }
  };
  puppeteer.attachTransport(puppeteerTransport);

  const sessionTransport = {
    subscribe(fn) {
      env.sessionHandler = fn;
      return () => { if (env.sessionHandler === fn) env.sessionHandler = null; };
    },
    sendRoom(packet, target) {
      const entry = { from: ownId, target: String(target), channel: "room", packet: plain(packet) };
      env.sessionSent.push(entry);
      hub.sessionQueue.push(entry);
      return true;
    },
    sendBeep(packet, target) {
      const entry = { from: ownId, target: String(target), channel: "beep", packet: plain(packet) };
      env.sessionSent.push(entry);
      hub.sessionQueue.push(entry);
      return true;
    },
    close() {}
  };
  const session = window.PuppetClientSession.create({
    memberNumber: ownId,
    store,
    transport: sessionTransport,
    now: () => clock.now,
    setTimeout: fakeSetTimeout,
    clearTimeout: fakeClear
  });
  env.session = session;

  puppeteer.setAuthorization(id => session.isVerifiedPuppet(String(id)) === true);
  env.unsubscribeSync = session.subscribeChanges(snapshot => {
    if (env.syncLock) return;
    const record = snapshot?.record || session.getLocalRecord();
    const puppets = (record?.children || [])
      .filter(child => session.isVerifiedPuppet(child.memberNumber))
      .map(child => ({ memberNumber: child.memberNumber, name: child.name || String(child.memberNumber) }));
    puppeteer.syncBondedParticipants(puppets);
    puppeteer.setSealed?.(session.isSealed());
    puppeteer.setBlocked?.(record?.blocked === true);
    puppeteer.setDomBlocked?.(!!record?.domBlocked);
    puppeteer.setControlsRestricted?.(snapshot?.restrictionActive === true ||
      record?.controlRestriction?.active === true);
  });

  env.stop = () => {
    env.unsubscribeSync?.();
    try { window.PuppetClientPuppetFeatures.stop(); } catch {}
    try { session.stop(); } catch {}
    try { puppet.stop(); } catch {}
    try { puppeteer.stop(); } catch {}
    delete hub.accounts[ownId];
  };
  return env;
}

function createSwapPair(options = {}) {
  const hub = createHub();
  let world = Bond.createWorld(["1", "2"]);
  world = makeBond(world, "1", "2", options.txId || "bond-swap-test", 0);
  if (options.mutate) world = options.mutate(world);
  const records = Object.fromEntries(Object.values(world.accounts)
    .map(record => [String(record.memberNumber), Bond.snapshot(world, record.memberNumber)]));
  const start = Number.isFinite(options.start) ? options.start : 1_700_000_000_000;
  const env1 = createAccountEnv("1", hub, { records, start });
  const env2 = createAccountEnv("2", hub, { records, start });
  return { hub, env1, env2, records };
}

function deliverEntry(entry, hub) {
  const target = hub.accounts[String(entry.target)];
  if (!target || typeof target.sessionHandler !== "function") return false;
  target.sessionHandler({
    sender: entry.from,
    packet: { protocol: "PUPPET/1", version: Bond.VERSION, ...plain(entry.packet) }
  });
  return true;
}

async function exchange(hub, a, b, rounds = 20) {
  let delivered = 0;
  for (let round = 0; round < rounds; round += 1) {
    let progress = 0;
    for (let index = 0; index < hub.sessionQueue.length;) {
      const entry = hub.sessionQueue[index];
      const pairMatch = (entry.from === a.memberNumber && entry.target === b.memberNumber) ||
        (entry.from === b.memberNumber && entry.target === a.memberNumber);
      if (!pairMatch) { index += 1; continue; }
      hub.sessionQueue.splice(index, 1);
      if (deliverEntry(entry, hub)) progress += 1;
    }
    delivered += progress;
    await flush(8);
    if (!progress) break;
  }
  await flush(12);
  return delivered;
}

function syncPair(env1, env2) {
  for (const env of [env1, env2]) {
    const snapshot = env.session.getUiSnapshot();
    const record = snapshot.record || env.session.getLocalRecord();
    const puppets = (record?.children || [])
      .filter(child => env.session.isVerifiedPuppet(child.memberNumber))
      .map(child => ({ memberNumber: child.memberNumber, name: child.name || String(child.memberNumber) }));
    env.puppeteer.setAuthorization(id => env.session.isVerifiedPuppet(String(id)) === true);
    env.puppeteer.syncBondedParticipants(puppets);
  }
}

async function sendControl(senderEnv, puppetId, command, payload) {
  const requestId = senderEnv.puppeteer.sendCommand(command, payload, String(puppetId));
  await flush(30);
  return requestId;
}

function findControlRecord(env, puppeteerId, controlId) {
  return env.store.getImposedControl(String(puppeteerId), controlId);
}

const CONTROL_FIXTURES = {
  luck: {
    command: "luck.set",
    payload: { enabled: true, luck: 10000 },
    controlIds: ["luck"]
  },
  blindness: {
    command: "blindness.set",
    payload: {
      blurEnabled: true, blackoutEnabled: true, blurCoverage: "room", blackoutCoverage: "room",
      blurStrength: 70, blackoutOpacity: 100,
      timer: { enabled: true, id: "swap-timer-1", durationMs: 60000, preset: "classic" }
    },
    controlIds: ["blindness"]
  },
  sedate: {
    command: "sedate.set",
    payload: { blockSelfEscape: true, blockTyingOthers: true, blockCommunication: true },
    controlIds: ["sedate"]
  },
  type: {
    command: "type.set",
    payload: { text: "Reset every restriction", repetitions: 2, blackout: false, strict: true },
    controlIds: ["type"]
  },
  words: {
    command: "words.set",
    payload: { limit: 0 },
    controlIds: ["words"]
  },
  "speech-controls": {
    command: "speech-controls.set",
    payload: { blockedWords: ["forbidden"] },
    controlIds: ["speech-controls"]
  },
  "text-overlay": {
    command: "textOverlay.set",
    payload: {
      overlays: [{
        id: "msg-one", enabled: true, text: "Restriction", color: "#ffffff", font: "system",
        fontSize: 4, position: "center", offsetX: 0, offsetY: 0, opacity: 100,
        weight: "semibold", align: "auto", lineHeight: 1.2, letterSpacing: 0,
        maxWidth: 90, effect: "none", bg: 0
      }]
    },
    controlIds: ["text-overlay"]
  },
  "text-overlay-watermark": {
    command: "textOverlay.watermark.set",
    payload: {
      enabled: true, text: "Puppet Client", color: "#ffffff", fontSize: 6, opacity: 50,
      angle: 30, spacingX: 40, spacingY: 20, weight: "normal", effect: "shadow",
      offsetX: 0, offsetY: 0
    },
    controlIds: ["text-overlay-watermark"]
  },
  "orgasm-controller": {
    command: "orgasmController.set",
    payload: {
      lockEnabled: true, permissionMode: "ask-puppet",
      timer: { enabled: true, intervalMs: 60000, status: "running" }
    },
    controlIds: ["orgasm-controller"]
  },
  "position-controller": {
    command: "positionController.set",
    payload: { upperPose: "Yoked", lowerPose: "Kneel", fullPose: null, lockEnabled: true },
    controlIds: ["position-controller"]
  }
};

test("Task 28 role swap: both roles exchange and every original-Puppet control resets OFF authoritatively", async () => {
  const pair = createSwapPair({ txId: "bond-role-swap-main" });
  const { hub, env1: A, env2: B } = pair;
  try {
    assert.equal(A.installs.filter(item => !item.installed).length, 0,
      "all executors install on A: " + JSON.stringify(A.installs));
    assert.equal(B.installs.filter(item => !item.installed).length, 0,
      "all executors install on B: " + JSON.stringify(B.installs));
    for (const executorId of EXPECTED_EXECUTORS) {
      assert.ok(B.puppet.getCommands().length > 0);
      assert.ok(B.installs.some(item => item.id === executorId && item.installed),
        "executor installed: " + executorId);
    }

    // Establish mutual verification and the initial A -> B control tether.
    await exchange(hub, A, B);
    syncPair(A, B);
    await exchange(hub, A, B);
    syncPair(A, B);
    assert.equal(A.session.isVerifiedPuppet("2"), true, "A verifies B before swap");
    assert.equal(B.session.isVerifiedPuppeteer("1"), true, "B verifies A before swap");
    assert.ok(A.puppeteer.getParticipants().some(item => item.id === "2"),
      "A's Puppeteer workspace lists Puppet B");

    // Seed unrelated configuration/libraries/settings/account data that the
    // role swap must not wipe.
    const preserved = await (async () => {
      B.store.setControlLibrary("text-overlay", {
        version: 1, items: [{ id: "saved-1", name: "Saved overlay", config: { text: "keep me" } }]
      });
      B.store.setControlSettings("words", "1", { lastLimit: 50, note: "keep setting" });
      B.store.setPanelPositions({ dashboard: { x: 24, y: 48 } });
      B.store.setFeatureState("role-swap-probe", { keep: true, label: "B account data" });
      await B.store.flush();
      A.store.setControlLibrary("type", { version: 1, items: [{ id: "a-1", name: "A saved" }] });
      A.store.setControlSettings("sedate", "2", { note: "A setting" });
      A.store.setPanelPositions({ dashboard: { x: 99, y: 77 } });
      A.store.setFeatureState("role-swap-probe", { keep: true, label: "A account data" });
      await A.store.flush();
      return {
        bLibrary: plain(B.store.getControlLibrary("text-overlay")),
        bSettings: plain(B.store.getControlSettings("words", "1")),
        bPositions: plain(B.store.getSnapshot().panelPositions),
        bFeature: plain(B.store.getFeatureState("role-swap-probe")),
        aLibrary: plain(A.store.getControlLibrary("type")),
        aSettings: plain(A.store.getControlSettings("sedate", "2")),
        aPositions: plain(A.store.getSnapshot().panelPositions),
        aFeature: plain(A.store.getFeatureState("role-swap-probe")),
        bName: B.player.Name,
        bMember: B.player.MemberNumber
      };
    })();

    // Register future controls before the swap to prove automatic registry
    // participation without a hardcoded transfer list per control file.
    const customRuntime = { applied: false, resetCount: 0, defaultApplied: false, defaultResetCount: 0 };
    B.puppet.registerCommand("custom-test.set", payload => {
      customRuntime.applied = payload && payload.enabled === true;
      return { enabled: customRuntime.applied };
    }, {
      controlId: "custom-test", action: "set", defaultPayload: { enabled: false }
    });
    B.puppet.registerCommand("custom-test.clear", () => {
      customRuntime.applied = false;
      customRuntime.resetCount += 1;
      return { cleared: true };
    }, { controlId: "custom-test", action: "clear" });
    B.puppet.registerCommand("custom-default.set", payload => {
      customRuntime.defaultApplied = payload && payload.enabled === true;
      if (customRuntime.defaultApplied === false) customRuntime.defaultResetCount += 1;
      return { enabled: customRuntime.defaultApplied };
    }, {
      controlId: "custom-default", action: "set", defaultPayload: { enabled: false }
    });
    // A future registered control with active runtime state but no persisted
    // record must still be reset by registry enumeration.
    const runtimeOnly = { active: true, resetCount: 0 };
    B.puppet.registerCommand("custom-runtime.set", payload => {
      runtimeOnly.active = payload && payload.enabled === true;
      return { enabled: runtimeOnly.active };
    }, {
      controlId: "custom-runtime", action: "set", defaultPayload: { enabled: false }
    });
    B.puppet.registerCommand("custom-runtime.clear", () => {
      runtimeOnly.active = false;
      runtimeOnly.resetCount += 1;
      return { cleared: true };
    }, { controlId: "custom-runtime", action: "clear" });

    const slowRuntime = { started: false, resolved: false, applyCount: 0, resetCount: 0, resolve: null };
    B.puppet.registerCommand("slow-test.set", () => {
      slowRuntime.started = true;
      slowRuntime.applyCount += 1;
      return new Promise(resolve => {
        slowRuntime.resolve = value => { slowRuntime.resolved = true; resolve(value); };
      });
    }, {
      controlId: "slow-test", action: "set", defaultPayload: { enabled: false }
    });
    B.puppet.registerCommand("slow-test.clear", () => {
      slowRuntime.resetCount += 1;
      return { cleared: true };
    }, { controlId: "slow-test", action: "clear" });

    // Activate every existing control category plus the future custom controls.
    const timerStartId = B.timerSeq();
    for (const [controlId, fixture] of Object.entries(CONTROL_FIXTURES)) {
      await sendControl(A, "2", fixture.command, fixture.payload);
      for (const id of fixture.controlIds) {
        const record = findControlRecord(B, "1", id);
        assert.ok(record, "imposed record exists after set for " + id +
          " responses=" + JSON.stringify(A.puppeteerResponses.slice(-3)) +
          " puppetSent=" + JSON.stringify(B.puppetSent.slice(-3)) +
          " requested=" + JSON.stringify(A.store.getRequestedControl("2", id)) +
          " commands=" + JSON.stringify(B.puppet.getCommands()));
        assert.equal(record.enabled, true, "control enabled after set: " + id);
        assert.equal(record.status, "active", "control active after set: " + id);
      }
    }
    await sendControl(A, "2", "custom-test.set", { enabled: true });
    await sendControl(A, "2", "custom-default.set", { enabled: true });
    assert.equal(customRuntime.applied, true);
    assert.equal(customRuntime.defaultApplied, true);
    assert.equal(B.store.getImposedControl("1", "custom-test").enabled, true);
    assert.equal(B.store.getImposedControl("1", "custom-default").enabled, true);

    // Trigger watermark resize timer as another scheduled background op.
    B.emitWindow("resize");
    await flush(4);

    // Sanity check active enforcement/visual restrictions before swap so the
    // post-swap OFF assertions prove a real transition, not absent hooks.
    assert.ok(B.document.getElementById("pc-type-overlay"), "Type overlay is active before swap");
    assert.ok(B.document.getElementById("pc-text-overlay"), "Text Overlay layer exists before swap");
    assert.ok(B.document.getElementById("pc-watermark-overlay"), "Watermark layer exists before swap");
    assert.equal(B.document.getElementById("pc-blindness-blur").style.display, "block",
      "Blindness blur is active before swap");
    assert.equal(B.document.getElementById("pc-blindness-blackout").style.display, "block",
      "Blindness blackout is active before swap");
    assert.ok(B.document.getElementById("pc-blindness-timer"), "Blindness timer overlay exists before swap");
    assert.equal(B.window.PuppetClientSpeechControlsIntegration.getConfig().blockedWords.includes("forbidden"), true);
    assert.equal(B.window.PuppetClientSedateIntegration.isCommunicationBlocked(), true,
      "Sedate/Words communication block is active before swap");
    assert.equal(B.store.getImposedControl("1", "type").payload.strict, true,
      "strict Type setting is active before swap");
    const presenceBefore = B.puppet.getPresence();
    assert.equal(presenceBefore.orgasmController.lockEnabled, true,
      "permanent Orgasm lock is active before swap");
    assert.equal(presenceBefore.orgasmController.permissionMode, "ask-puppet");
    assert.equal(presenceBefore.orgasmController.timer.enabled, true,
      "Orgasm timer is scheduled before swap");
    assert.equal(presenceBefore.positionController.lockEnabled, true,
      "permanent Position lock is active before swap");
    assert.equal(presenceBefore.textOverlay.enabled, true);
    assert.equal(presenceBefore.watermark.enabled, true);
    let kneelBlockedBefore = 0;
    B.runHook("ChatRoomToggleKneel", [], () => { kneelBlockedBefore += 1; });
    assert.equal(kneelBlockedBefore, 0, "Position Lock blocks manual pose changes before swap");
    let orgasmBlockedBefore = 0;
    B.runHook("ActivityOrgasmStart", [B.player], () => { orgasmBlockedBefore += 1; });
    assert.equal(orgasmBlockedBefore, 0, "Orgasm Lock blocks orgasm start before swap");
    const diceArgsBefore = ["ChatRoomChat", {
      Content: "ActionDice",
      Dictionary: [{ Tag: "DiceType", Text: "1D6" }, { Tag: "DiceResult", Text: "0" }]
    }];
    B.runHook("ServerSend", diceArgsBefore, args => args);
    assert.equal(diceArgsBefore[1].Dictionary.find(item => item.Tag === "DiceResult").Text, "6",
      "Luck hook modifies dice before swap");

    // Start a slow control command on the old Puppeteer A that stays in flight
    // while the swap completes. It must never persist or reapply after swap.
    const slowRequestId = A.puppeteer.sendCommand("slow-test.set", { enabled: true }, "2");
    for (let waiter = 0; waiter < 200 && !slowRuntime.started; waiter += 1) await flush(1);
    assert.equal(slowRuntime.started, true, "slow in-flight command reached old Puppet B");
    assert.equal(findControlRecord(B, "1", "slow-test"), null,
      "in-flight command is not persisted before its handler completes");

    const activeTimerIds = [...B.timers.keys()].filter(id => id > timerStartId);
    assert.ok(activeTimerIds.length >= 2,
      "active controls scheduled timers/intervals on B: " + JSON.stringify(activeTimerIds));
    const beforeRevisions = {};
    for (const id of [...Object.keys(CONTROL_FIXTURES).flatMap(key => CONTROL_FIXTURES[key].controlIds),
      "custom-test", "custom-default"]) {
      const record = B.store.getImposedControl("1", id);
      beforeRevisions[id] = record ? record.revision : 0;
    }
    const oldBondId = B.session.getLocalRecord().parent.bondId;
    const noticeCountBefore = B.session.getUiSnapshot().notice;

    // Record when B (future new Puppeteer) first sends controlState.get to A
    // (future new Puppet). It must never run while A is still in the old role.
    const controlSyncStamps = [];
    B.onPuppeteerSend = packet => {
      if (packet.command !== "controlState.get" || String(packet.to) !== "1") return;
      controlSyncStamps.push(String(A.session.getLocalRecord()?.parent?.memberNumber || ""));
    };

    // Start Transfer Control from original Puppeteer A to original Puppet B.
    const transfer = A.session.handleAction({
      type: "transfer", puppetMemberNumber: 2,
      initiatedAt: A.clock.now - Bond.TRANSFER_CONFIRM_DELAY_MS
    });
    assert.equal(transfer.ok, true, String(transfer.message || transfer.code || ""));
    await exchange(hub, A, B);
    syncPair(A, B);
    const swapTx = Object.values(B.session.getWorld().transactions)
      .find(tx => tx.kind === "swap" && tx.phase !== "cancelled" && tx.phase !== "completed");
    assert.ok(swapTx, "swap transaction is pending on B after request");
    const accepted = B.session.handleAction({ type: "accept", transactionId: swapTx.id });
    assert.equal(accepted.ok, true, String(accepted.message || accepted.code || ""));

    // Exchange until completion settles on both accounts.
    for (let round = 0; round < 24; round += 1) {
      await exchange(hub, A, B);
      syncPair(A, B);
      const done = A.session.getLocalRecord()?.parent?.memberNumber === "2" &&
        B.session.getLocalRecord()?.children?.some(child => String(child.memberNumber) === "1");
      if (done) break;
      await flush(10);
    }
    await exchange(hub, A, B);
    syncPair(A, B);
    await exchange(hub, A, B);
    syncPair(A, B);

    // 1. Genuine role exchange on both accounts and interfaces.
    const recordA = A.session.getLocalRecord();
    const recordB = B.session.getLocalRecord();
    assert.equal(recordA.parent && String(recordA.parent.memberNumber), "2",
      "original Puppeteer A is now Puppet of B");
    assert.equal((recordA.children || []).length, 0, "A has no Puppets after swap");
    assert.equal(recordB.parent, null, "original Puppet B has no Puppeteer after swap");
    assert.equal((recordB.children || []).some(child => String(child.memberNumber) === "1"), true,
      "original Puppet B is now Puppeteer of A");
    const snapshotA = A.session.getUiSnapshot();
    const snapshotB = B.session.getUiSnapshot();
    assert.match(snapshotA.notice && snapshotA.notice.message || "", /you are now the puppet/i,
      "A interface notice explains its new Puppet role: " + JSON.stringify(snapshotA.notice));
    assert.match(snapshotA.notice && snapshotA.notice.message || "", /puppeteer/i);
    assert.match(snapshotB.notice && snapshotB.notice.message || "", /you are now the puppeteer/i,
      "B interface notice explains its new Puppeteer role: " + JSON.stringify(snapshotB.notice));
    assert.ok(controlSyncStamps.length > 0,
      "new Puppeteer B requested authoritative control state from new Puppet A after swap");
    assert.equal(controlSyncStamps.every(parent => parent === "2"), true,
      "B never sent controlState.get before A completed the role swap: " + JSON.stringify(controlSyncStamps));
    assert.equal(B.puppeteerResponses.some(response =>
      response.feature === "control-sync" && response.command === "controlState.get" && response.status === "timeout"),
      false, "new Puppeteer control-state sync did not time out after swap");
    assert.match(snapshotB.notice && snapshotB.notice.message || "", /switched off/i,
      "B interface notice reports that its old controls were switched off");
    assert.notEqual(JSON.stringify(snapshotA.notice), JSON.stringify(noticeCountBefore));
    assert.equal(B.puppeteer.getParticipants().some(item => item.id === "1"), true,
      "B's Puppeteer workspace now lists A as its Puppet");
    assert.equal(A.puppeteer.getParticipants().length, 0,
      "A's old Puppeteer workspace no longer lists B");

    // 2-5. Every existing control on B is OFF and persisted as a disabled
    // tombstone with a higher revision and empty payload (not deleted).
    const allControlIds = [...Object.keys(CONTROL_FIXTURES)
      .flatMap(key => CONTROL_FIXTURES[key].controlIds), "custom-test", "custom-default"];
    for (const controlId of allControlIds) {
      const record = B.store.getImposedControl("1", controlId);
      assert.ok(record, "imposed record is retained as an OFF tombstone for " + controlId);
      assert.equal(record.enabled, false, "control is disabled after swap: " + controlId);
      assert.equal(record.status, "disabled", "control tombstone status is disabled: " + controlId);
      assert.equal(record.applied, false, "control is not applied after swap: " + controlId);
      assert.deepEqual(plain(record.payload), {}, "control payload cleared to OFF: " + controlId);
      assert.equal(record.puppetAccountId, "2", "tombstone still belongs to original Puppet B");
      assert.equal(record.puppeteerAccountId, "1", "tombstone keeps previous Puppeteer identity");
      assert.equal(record.relationshipId, oldBondId, "tombstone keeps relationship lineage");
      assert.ok(record.revision > beforeRevisions[controlId],
        "reset revision advanced for " + controlId + " (" + beforeRevisions[controlId] + " -> " + record.revision + ")");
    }
    assert.deepEqual(plain(B.puppet.getControlStatus()), [],
      "applied control status is empty after swap reset");

    // Runtime/executor state is genuinely OFF, not just persisted labels.
    assert.equal(B.document.getElementById("pc-type-overlay"), null,
      "strict Type overlay removed after swap");
    const blurLayer = B.document.getElementById("pc-blindness-blur");
    const blackoutLayer = B.document.getElementById("pc-blindness-blackout");
    assert.equal(!blurLayer || blurLayer.style.display === "none", true,
      "Blindness blur visual restriction is off after swap");
    assert.equal(!blackoutLayer || blackoutLayer.style.display === "none", true,
      "Blindness blackout visual restriction is off after swap");
    assert.equal(B.document.getElementById("pc-blindness-timer"), null,
      "Blindness timer overlay removed after swap");
    assert.equal(B.document.getElementById("pc-text-overlay"), null,
      "Text Overlay layer removed after swap");
    assert.equal(B.document.getElementById("pc-watermark-overlay"), null,
      "Watermark layer removed after swap");

    const presence = B.puppet.getPresence();
    assert.equal(presence.orgasmController.lockEnabled, false,
      "Orgasm permanent lock is OFF after swap");
    assert.equal(presence.orgasmController.permissionMode, "none",
      "Orgasm permission mode is none after swap");
    assert.equal(presence.orgasmController.timer.enabled, false,
      "Orgasm timer is disabled after swap");
    assert.equal(presence.orgasmController.pending, null,
      "Orgasm pending request is cleared after swap");
    assert.equal(presence.positionController.lockEnabled, false,
      "Position permanent lock is OFF after swap");
    assert.equal(presence.textOverlay.enabled, false,
      "Text Overlay presence snapshot is disabled after swap");
    assert.equal(presence.watermark.enabled, false,
      "Watermark presence snapshot is disabled after swap");
    assert.equal(B.window.PuppetClientSpeechControlsIntegration.getConfig().blockedWords.length, 0,
      "Speech Controls blocked words cleared after swap");
    assert.equal(B.window.PuppetClientSedateIntegration.isCommunicationBlocked(), false,
      "Sedate/Words communication lock is OFF after swap");
    assert.equal(customRuntime.applied, false, "future custom control with clear handler is OFF");
    assert.ok(customRuntime.resetCount >= 1, "future custom control clear handler ran automatically");
    assert.equal(customRuntime.defaultApplied, false,
      "future custom control using defaultPayload is OFF");
    assert.ok(customRuntime.defaultResetCount >= 1,
      "future custom defaultPayload reset handler ran automatically");
    assert.equal(runtimeOnly.active, false,
      "future runtime-only control was reset even without a persisted record");
    assert.ok(runtimeOnly.resetCount >= 1,
      "future runtime-only control participated through registry enumeration");
    assert.equal(B.store.getImposedControl("1", "custom-runtime"), null,
      "runtime-only reset does not invent a persisted tombstone");

    // Enforcement hooks pass through after reset.
    let kneelFallback = 0;
    B.runHook("ChatRoomToggleKneel", [], () => { kneelFallback += 1; });
    assert.equal(kneelFallback, 1, "Position Lock no longer blocks manual pose changes");
    let orgasmFallback = 0;
    B.runHook("ActivityOrgasmStart", [B.player], () => { orgasmFallback += 1; });
    assert.equal(orgasmFallback, 1, "Orgasm Lock no longer blocks orgasm start");
    const diceArgs = ["ChatRoomChat", {
      Content: "ActionDice",
      Dictionary: [{ Tag: "DiceType", Text: "1D6" }, { Tag: "DiceResult", Text: "0" }]
    }];
    B.runHook("ServerSend", diceArgs, args => args);
    const luckDisabledResult = diceArgs[1].Dictionary.find(item => item.Tag === "DiceResult").Text;
    assert.equal(luckDisabledResult, "0", "Luck hook no longer alters dice after reset");

    // 6. Timers and scheduled operations stopped; old callbacks cannot run.
    for (const timerId of activeTimerIds) {
      assert.equal(B.timers.has(timerId), false,
        "control timer/interval was cleared by swap reset: " + timerId);
    }
    const prepareCallsAfterSwap = B.gameStats.orgasmPrepareCalls;
    await B.advance(70_000);
    assert.equal(B.gameStats.orgasmPrepareCalls, prepareCallsAfterSwap,
      "Orgasm timer did not fire after the role swap");
    assert.equal(B.document.getElementById("pc-blindness-timer"), null,
      "Blindness did not reactivate or expire after time advanced");
    const blurAfterAdvance = B.document.getElementById("pc-blindness-blur");
    assert.equal(!blurAfterAdvance || blurAfterAdvance.style.display === "none", true);

    // 7. Old queued control commands/journal entries are gone on both sides.
    const controlJournal = [...A.session.getJournal(), ...B.session.getJournal()]
      .filter(entry => entry.kind === "control-set" && !String(entry.id || "").startsWith("ctrl-slow"));
    assert.equal(controlJournal.length, 0,
      "old control-set journal entries were cleared on both sides");
    assert.deepEqual(plain(A.store.getRequestedControls("2")), {},
      "old Puppeteer A's requested control records for B were cleared");

    // A stale old-relationship control command injected after the swap cannot
    // reactivate B or advance its OFF tombstone.
    const staleTypeBefore = B.store.getImposedControl("1", "type");
    B.puppetHandler({
      protocol: "PUPPET/1", version: 1, kind: "command", from: "1", to: "2",
      requestId: "stale-old-puppeteer-1", feature: "", command: "type.set",
      payload: { text: "Resurrect", repetitions: 2, blackout: false, strict: true },
      controlRevision: staleTypeBefore.revision + 1, operationId: "stale-old-puppeteer-op"
    });
    await flush(30);
    const staleTypeAfter = B.store.getImposedControl("1", "type");
    assert.equal(staleTypeAfter.enabled, false);
    assert.equal(staleTypeAfter.status, "disabled");
    assert.equal(staleTypeAfter.revision, staleTypeBefore.revision,
      "stale old command cannot advance the OFF tombstone");
    assert.equal(B.document.getElementById("pc-type-overlay"), null,
      "stale old command cannot restore the Type overlay");

    // In-flight command from old Puppeteer must be rejected, not persisted.
    slowRuntime.resolve({ enabled: true });
    await flush(40);
    assert.equal(slowRuntime.resolved, true);
    assert.equal(findControlRecord(B, "1", "slow-test"), null,
      "in-flight command after role change did not create an imposed record");
    const slowResponses = B.puppetSent.filter(packet =>
      packet.kind === "response" && packet.requestId === slowRequestId);
    assert.ok(slowResponses.length >= 1, "in-flight command received an explicit response");
    const slowReply = slowResponses[slowResponses.length - 1];
    assert.equal(slowReply.status, "error", "in-flight command was rejected after role change");
    assert.equal(slowReply.error && slowReply.error.code, "ROLE_CHANGED",
      "in-flight command rejected with ROLE_CHANGED");
    assert.ok(slowRuntime.resetCount >= 1, "in-flight runtime is OFF after rejection");

    // 8/9/10. Original Puppeteer A was NOT reset as the original Puppet;
    // preserved data remains intact and B can use its new Puppeteer role.
    assert.equal(A.store.getImposedControl("2", "luck"), null,
      "original Puppeteer A did not receive an imposed reset tombstone for itself");
    assert.deepEqual(plain(B.store.getControlLibrary("text-overlay")), preserved.bLibrary,
      "B control library preserved");
    assert.deepEqual(plain(B.store.getControlSettings("words", "1")), preserved.bSettings,
      "B control settings preserved");
    assert.deepEqual(plain(B.store.getSnapshot().panelPositions), preserved.bPositions,
      "B unrelated panel preferences preserved");
    assert.deepEqual(plain(B.store.getFeatureState("role-swap-probe")), preserved.bFeature,
      "B unrelated account feature data preserved");
    assert.equal(B.player.Name, preserved.bName);
    assert.equal(B.player.MemberNumber, preserved.bMember);
    assert.deepEqual(plain(A.store.getControlLibrary("type")), preserved.aLibrary,
      "A control library preserved");
    assert.deepEqual(plain(A.store.getControlSettings("sedate", "2")), preserved.aSettings,
      "A control settings preserved");
    assert.deepEqual(plain(A.store.getSnapshot().panelPositions), preserved.aPositions,
      "A unrelated panel preferences preserved");
    assert.deepEqual(plain(A.store.getFeatureState("role-swap-probe")), preserved.aFeature,
      "A unrelated account feature data preserved");

    // A cannot control B anymore: old Puppeteer role is gone.
    assert.throws(() => A.puppeteer.sendCommand("type.set", {
      text: "Forbidden", repetitions: 1, blackout: false, strict: true
    }, "2"), /verified|Puppet|Select/i);
    assert.equal(findControlRecord(B, "1", "type").enabled, false,
      "old Puppeteer cannot re-enable controls on B");

    // B (new Puppeteer) controls A (new Puppet) normally.
    for (let round = 0; round < 6 && !B.session.isVerifiedPuppet("1"); round += 1) {
      await exchange(hub, A, B);
      syncPair(A, B);
      await flush(10);
    }
    assert.equal(B.session.isVerifiedPuppet("1"), true, "B verifies A as its new Puppet");
    assert.equal(A.session.isVerifiedPuppeteer("2"), true, "A verifies B as its new Puppeteer");
    B.puppeteer.setSelected?.("1");
    await sendControl(B, "1", "type.set", {
      text: "New Puppeteer control", repetitions: 1, blackout: false, strict: true
    });
    const newImposed = findControlRecord(A, "2", "type");
    assert.ok(newImposed && newImposed.enabled === true && newImposed.status === "active",
      "new Puppeteer B can impose a fresh control on new Puppet A");
    assert.ok(A.document.getElementById("pc-type-overlay"),
      "new Puppet A is subject to new Puppeteer B's control");

    // 12/13/14. Duplicate completion events are idempotent and cannot restore
    // old restrictions or bump tombstone revisions again.
    const revisionsAfterSwap = Object.fromEntries(allControlIds.map(id => [
      id, B.store.getImposedControl("1", id).revision
    ]));
    const historyCountAfterSwap = B.store.getControlHistory().length;
    // Calling the persistence reset again directly is also idempotent.
    B.store.resetImposedControlsForPeer("1", {
      operationPrefix: "swap-" + swapTx.id, transactionId: swapTx.id,
      updatedAt: B.clock.now, updatedBy: "2", reason: "role-swap"
    });
    for (const controlId of allControlIds) {
      assert.equal(B.store.getImposedControl("1", controlId).revision,
        revisionsAfterSwap[controlId],
        "repeated OFF reset does not bump tombstone revision for " + controlId);
    }
    assert.equal(B.store.getControlHistory().length, historyCountAfterSwap,
      "repeated OFF reset does not duplicate reset history");
    const resetCountAfterSwap = customRuntime.resetCount;
    const completionPackets = [
      ...A.sessionSent.filter(entry => entry.target === "2" &&
        (entry.packet.kind === "finalize" || entry.packet.kind === "bond-active")),
      ...B.sessionSent.filter(entry => entry.target === "1" &&
        (entry.packet.kind === "finalize" || entry.packet.kind === "bond-active"))
    ];
    assert.ok(completionPackets.length >= 1,
      "captured at least one swap completion packet for duplicate replay");
    for (const entry of completionPackets) {
      hub.sessionQueue.push({ ...entry, packet: { ...plain(entry.packet), messageId: "dup-" + Math.random() } });
    }
    await exchange(hub, A, B);
    syncPair(A, B);
    await exchange(hub, A, B);
    syncPair(A, B);
    assert.equal(A.session.getLocalRecord().parent?.memberNumber, "2",
      "duplicate completion events do not reverse the swap");
    assert.equal(B.session.getLocalRecord().parent, null);
    assert.equal((B.session.getLocalRecord().children || []).some(c => String(c.memberNumber) === "1"), true);
    for (const controlId of allControlIds) {
      const record = B.store.getImposedControl("1", controlId);
      assert.equal(record.revision, revisionsAfterSwap[controlId],
        "duplicate completion does not bump tombstone revision for " + controlId);
      assert.equal(record.enabled, false);
    }
    assert.equal(B.store.getControlHistory().length, historyCountAfterSwap,
      "duplicate completion does not append duplicate reset history");
    assert.ok(customRuntime.resetCount >= resetCountAfterSwap);
    assert.equal(customRuntime.applied, false);
    assert.equal(A.store.getImposedControl("2", "type").enabled, true,
      "old duplicate completion does not clear new Puppet A's fresh control from B");
    assert.ok(A.document.getElementById("pc-type-overlay"),
      "new Puppet A keeps its active fresh control after duplicate old events");

    // 11. Relog/reconnect: a fresh Puppet runtime restoring from the saved
    // snapshot applies nothing, and tombstones remain disabled OFF state.
    const storedSnapshotB = plain(B.store.getSnapshot());
    const reloadHub = createHub();
    const reloadedB = createAccountEnv("2", reloadHub, {
      initialStorage: storedSnapshotB,
      start: B.clock.now + 5000
    });
    try {
      assert.equal(reloadedB.installs.filter(item => !item.installed).length, 0,
        "all executors install on reloaded B: " + JSON.stringify(reloadedB.installs));
      const restored = await reloadedB.puppet.restorePersistedCommands();
      assert.deepEqual(plain(restored), [],
        "relog restores no old active control on the original Puppet account");
      assert.deepEqual(plain(reloadedB.puppet.getControlStatus()), [],
        "relog runtime has no applied old controls");
      assert.equal(reloadedB.document.getElementById("pc-type-overlay"), null,
        "relog does not show old strict Type overlay");
      assert.equal(reloadedB.document.getElementById("pc-text-overlay"), null,
        "relog does not show old Text Overlay");
      for (const controlId of allControlIds) {
        const record = reloadedB.store.getImposedControl("1", controlId);
        assert.ok(record && record.enabled === false && record.status === "disabled",
          "relog keeps OFF tombstone for " + controlId);
      }
      assert.deepEqual(plain(reloadedB.store.getControlLibrary("text-overlay")), preserved.bLibrary,
        "relog keeps B control library");
    } finally {
      reloadedB.stop();
    }
  } finally {
    A.stop();
    B.stop();
  }
});

test("failed, declined and cancelled transfers never reset the original Puppet's active controls", async () => {
  const pair = createSwapPair({ txId: "bond-failed-swap" });
  const { hub, env1: A, env2: B } = pair;
  try {
    await exchange(hub, A, B);
    syncPair(A, B);
    await exchange(hub, A, B);
    syncPair(A, B);
    await sendControl(A, "2", "type.set", {
      text: "Stay active", repetitions: 2, blackout: false, strict: true
    });
    await sendControl(A, "2", "luck.set", { enabled: true, luck: 50 });
    assert.equal(findControlRecord(B, "1", "type").enabled, true);
    assert.equal(findControlRecord(B, "1", "luck").enabled, true);
    assert.ok(B.document.getElementById("pc-type-overlay"));

    // A transfer click before the 3-second gate is rejected and does nothing.
    const early = A.session.handleAction({ type: "transfer", puppetMemberNumber: 2 });
    assert.equal(early && early.ok, false, "early transfer click is rejected");

    // Declined swap.
    const transfer = A.session.handleAction({
      type: "transfer", puppetMemberNumber: 2,
      initiatedAt: A.clock.now - Bond.TRANSFER_CONFIRM_DELAY_MS
    });
    assert.equal(transfer.ok, true, String(transfer.message || transfer.code || ""));
    await exchange(hub, A, B);
    syncPair(A, B);
    const declinedTx = Object.values(B.session.getWorld().transactions)
      .find(tx => tx.kind === "swap" && tx.phase !== "completed" && tx.phase !== "cancelled");
    assert.ok(declinedTx, "swap request exists before decline");
    const declined = B.session.handleAction({ type: "decline", transactionId: declinedTx.id });
    assert.equal(declined.ok, true, String(declined.message || declined.code || ""));
    await exchange(hub, A, B);
    syncPair(A, B);
    assert.equal(A.session.getLocalRecord().children.some(c => String(c.memberNumber) === "2"), true,
      "A remains Puppeteer of B after decline");
    assert.equal(B.session.getLocalRecord().parent.memberNumber, "1",
      "B remains Puppet of A after decline");
    assert.equal(findControlRecord(B, "1", "type").enabled, true,
      "declined transfer does not reset Type");
    assert.equal(findControlRecord(B, "1", "luck").enabled, true,
      "declined transfer does not reset Luck");
    assert.equal(B.store.getImposedControl("1", "type").status, "active");
    assert.ok(B.document.getElementById("pc-type-overlay"),
      "declined transfer keeps the active Type overlay");

    // Cancelled swap after acceptance/confirmation (failed finalize path).
    A.clock.now += Bond.REQUEST_COOLDOWN_MS + 5000;
    B.clock.now = A.clock.now;
    const second = A.session.handleAction({
      type: "transfer", puppetMemberNumber: 2,
      initiatedAt: A.clock.now - Bond.TRANSFER_CONFIRM_DELAY_MS
    });
    assert.equal(second.ok, true, String(second.message || second.code || ""));
    await exchange(hub, A, B);
    syncPair(A, B);
    const pending = Object.values(B.session.getWorld().transactions)
      .find(tx => tx.kind === "swap" && tx.phase !== "completed" && tx.phase !== "cancelled");
    assert.ok(pending, "second swap request exists");
    const accepted = B.session.handleAction({ type: "accept", transactionId: pending.id });
    assert.equal(accepted.ok, true, String(accepted.message || accepted.code || ""));
    const cancelled = A.session.handleAction({
      type: "cancel", transactionId: pending.id, reason: "CANCELLED"
    });
    assert.equal(cancelled.ok, true, String(cancelled.message || cancelled.code || ""));
    await exchange(hub, A, B);
    syncPair(A, B);
    assert.equal(A.session.getLocalRecord().children.some(c => String(c.memberNumber) === "2"), true,
      "A remains Puppeteer after cancelled swap");
    assert.equal(B.session.getLocalRecord().parent.memberNumber, "1",
      "B remains Puppet after cancelled swap");
    assert.equal(findControlRecord(B, "1", "type").enabled, true,
      "cancelled transfer does not reset Type");
    assert.equal(findControlRecord(B, "1", "luck").enabled, true,
      "cancelled transfer does not reset Luck");
    assert.equal(findControlRecord(B, "1", "type").revision, 1,
      "cancelled transfer did not advance tombstone revision");
    assert.equal(B.store.getControlHistory().some(entry => entry.action === "reset"), false,
      "cancelled/declined transfers wrote no reset history");
    assert.ok(B.document.getElementById("pc-type-overlay"));
  } finally {
    A.stop();
    B.stop();
  }
});

test("Safeword release still clears tether and local controls as before", async () => {
  const pair = createSwapPair({ txId: "bond-safeword-intact" });
  const { hub, env1: A, env2: B } = pair;
  try {
    await exchange(hub, A, B);
    syncPair(A, B);
    await exchange(hub, A, B);
    syncPair(A, B);
    await sendControl(A, "2", "type.set", {
      text: "Safeword clears me", repetitions: 1, blackout: false, strict: true
    });
    assert.ok(B.document.getElementById("pc-type-overlay"));
    const safe = B.session.handleAction({ type: "safeword" });
    assert.equal(safe.ok, true, String(safe.message || ""));
    await flush(20);
    assert.equal(B.session.getLocalRecord().parent, null,
      "Safeword releases the tether immediately on the Puppet");
    assert.equal(B.document.getElementById("pc-type-overlay"), null,
      "Safeword clears the active Type overlay");
    assert.equal(B.store.getImposedControl("1", "type"), null,
      "normal Safeword release keeps its existing delete/clear behavior");
    await exchange(hub, A, B);
    syncPair(A, B);
    assert.equal(A.session.getLocalRecord().children.length, 0,
      "Safeword propagates release to the Puppeteer");
  } finally {
    A.stop();
    B.stop();
  }
});
