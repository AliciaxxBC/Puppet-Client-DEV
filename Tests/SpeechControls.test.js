"use strict";

// Integration tests for the real Speech Controls executor through the real
// Puppet runtime, Storage, Control-State and Mod SDK hook chain.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const root = path.resolve(__dirname, "..");
const sources = {
  controlState: fs.readFileSync(path.join(root, "Core/Control-State.js"), "utf8"),
  storage: fs.readFileSync(path.join(root, "Core/Storage.js"), "utf8"),
  features: fs.readFileSync(path.join(root, "Core/Puppet-Features.js"), "utf8"),
  puppetCore: fs.readFileSync(path.join(root, "Core/Puppet-Core.js"), "utf8"),
  rules: fs.readFileSync(path.join(root, "Features/Speech-Rules.js"), "utf8"),
  speech: fs.readFileSync(path.join(root, "Features/Executors/Speech-Controls.js"), "utf8")
};

function plain(value) {
  return value === undefined ? undefined : JSON.parse(JSON.stringify(value));
}

async function flush() {
  for (let i = 0; i < 12; i += 1) await new Promise(resolve => setImmediate(resolve));
}

function createEnv(options = {}) {
  const ownId = String(options.ownId || "1");
  const puppeteerId = String(options.puppeteerId || "2");
  const player = { MemberNumber: Number(ownId), Name: "Sub", Nickname: "Sub", ExtensionSettings: {} };
  if (options.initial !== undefined) {
    player.ExtensionSettings.PuppetClient = plain(options.initial);
  }
  const inputChat = { value: "", maxLength: 2500 };
  const hooks = new Map();
  const modApi = {
    hookFunction(name, priority, callback) {
      const list = hooks.get(name) || [];
      list.push({ priority, callback });
      hooks.set(name, list);
      return () => {
        const current = hooks.get(name) || [];
        const index = current.findIndex(item => item.callback === callback);
        if (index >= 0) current.splice(index, 1);
      };
    }
  };
  const window = {
    console,
    Intl,
    Player: player,
    localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    ServerPlayerExtensionSettingsSync() {},
    serverSendCalls: [],
    sentChats: [],
    ServerSend(name, payload) {
      window.serverSendCalls.push({ name, payload: plain(payload) });
      if (name === "ChatRoomChat" && payload && payload.Type === "Chat") {
        window.sentChats.push(payload.Content);
      }
    },
    document: {
      getElementById(id) { return id === "InputChat" ? inputChat : null; },
      createElement() { return { style: {}, setAttribute() {}, remove() {} }; },
      body: { appendChild() {} }
    },
    ChatRoomCharacter: [{ MemberNumber: Number(ownId), Name: "Sub" }],
    PuppetClientAccountStore: null,
    PuppetClientPuppet: null,
    PuppetClientPuppetCore: null,
    PuppetClientPuppetFeatures: null,
    PuppetClientControls: null,
    PuppetClientSedateIntegration: null,
    PuppetClientModSDK: { api: modApi },
    CharacterNickname: () => "Sub",
    queueMicrotask
  };
  const context = vm.createContext({
    window, console, Date, Math, setTimeout, clearTimeout, Intl, queueMicrotask
  });
  for (const [name, filename] of [
    ["controlState", "Core/Control-State.js"],
    ["storage", "Core/Storage.js"],
    ["features", "Core/Puppet-Features.js"],
    ["puppetCore", "Core/Puppet-Core.js"],
    ["rules", "Features/Speech-Rules.js"],
    ["speech", "Features/Executors/Speech-Controls.js"]
  ]) {
    vm.runInContext(sources[name], context, { filename });
  }
  const store = window.PuppetClientStorage.create(ownId);
  window.PuppetClientAccountStore = store;
  const existing = player.ExtensionSettings.PuppetClient;
  if (!options.skipRelationship &&
      !(existing && existing.relationship && existing.relationship.parent)) {
    const rel = store.getRelationshipRecord();
    rel.parent = { memberNumber: puppeteerId, bondId: "bond:speech" };
    store.saveRelationshipRecord(rel);
  }
  let handler = null;
  const sent = [];
  const transport = {
    subscribe(fn) { handler = fn; return () => { if (handler === fn) handler = null; }; },
    send(packet) { sent.push(plain(packet)); return true; }
  };
  const puppet = window.PuppetClientPuppetCore.create({
    id: ownId,
    authorizePuppeteer: id => String(id) === puppeteerId
  });
  window.PuppetClientPuppet = puppet;
  puppet.attachTransport(transport);
  const installed = window.PuppetClientPuppetFeatures.compose(puppet);

  function runHook(name, args = [], fallback = () => false) {
    const list = (hooks.get(name) || []).slice().sort((a, b) => b.priority - a.priority);
    let next = fallback;
    for (let i = list.length - 1; i >= 0; i -= 1) {
      const callback = list[i].callback;
      const previous = next;
      next = currentArgs => callback(currentArgs, previous);
    }
    return next(args);
  }

  // Simulate the game submitting the chat input.
  function submitChat(text) {
    inputChat.value = text;
    let submitted = null;
    const result = runHook("ChatRoomSendChat", [], () => {
      submitted = inputChat.value;
      inputChat.value = "";
      return true;
    });
    return { blocked: result === true && submitted === null, submitted, inputAfter: inputChat.value, result };
  }

  return {
    window, player, store, puppet, sent, installed, hooks, inputChat,
    submitChat,
    async send(fields) {
      assert.ok(handler, "transport subscriber must be attached");
      const before = sent.length;
      handler({
        protocol: "PUPPET/1", version: 1, kind: "command",
        from: puppeteerId, to: ownId, feature: "speech-controls", sentAt: Date.now(),
        ...fields
      });
      await flush();
      return sent.slice(before).find(packet => packet.kind === "response") ||
        sent[sent.length - 1];
    },
    snapshot: () => plain(player.ExtensionSettings.PuppetClient),
    stop() {
      window.PuppetClientPuppetFeatures.stop();
      puppet.stop();
    }
  };
}

async function setConfig(env, payload, revision = 1, operationId = "op-" + revision) {
  const reply = await env.send({
    requestId: "req-" + revision,
    command: "speech-controls.set",
    payload,
    controlRevision: revision,
    operationId
  });
  return reply;
}

function baseConfig(overrides = {}) {
  return {
    blockedWords: [],
    replacements: [],
    shouting: { enabled: false, threshold: 60 },
    maxWords: { enabled: false, value: 10 },
    minWords: { enabled: false, value: 1 },
    maxCharsPerWord: { enabled: false, value: 12 },
    ...overrides
  };
}

test("Speech Controls replacement examples use the neutral word:replacementword format", () => {
  const controlSource = fs.readFileSync(path.join(root, "Features/Controls/Speech-Controls.js"), "utf8");
  assert.equal(controlSource.includes("hate:like"), false, "visible examples must not suggest a specific replacement");
  assert.match(controlSource, /Use the format word:replacementword\./);
  assert.match(controlSource, /replaceInput\.placeholder = "word:replacementword";/);
  assert.match(controlSource, /Add an entry using word:replacementword\./);
  assert.match(controlSource, /toInput\.placeholder = "replacementword";/);
});

test("blocked words block chat, keep the draft, send room feedback once, and persist", async () => {
  const env = createEnv();
  assert.equal(env.installed.find(item => item.id === "speech-controls")?.installed, true);
  const reply = await setConfig(env, baseConfig({ blockedWords: ["forbidden"] }), 1, "op-block");
  assert.equal(reply.status, "ok", JSON.stringify(reply.error));
  assert.equal(reply.controlId, "speech-controls");
  assert.equal(reply.controlRevision, 1);
  assert.equal(env.store.getImposedControl("2", "speech-controls").status, "active");

  env.window.serverSendCalls.length = 0;
  for (const text of ["forbidden", "FORBIDDEN", "ForBiDdEn", "f o r b i d d e n",
    "f-o-r-b-i-d-d-e-n", "I am forbidden.", "forbbidden", "forbiden"]) {
    const result = env.submitChat(text);
    assert.equal(result.blocked, true, "must block: " + text);
    assert.equal(result.inputAfter, text, "unsent message stays in chat input");
  }
  // Feedback was sent to the room as actions and identifies the Puppet.
  const actions = env.window.serverSendCalls.filter(call =>
    call.name === "ChatRoomChat" && call.payload.Type === "Action");
  assert.ok(actions.length >= 1);
  for (const call of actions) {
    assert.match(call.payload.Dictionary[0].Text,
      /^Sub tried to use a word forbidden by their Puppeteer\.$/);
  }
  assert.equal(env.window.sentChats.length, 0, "no Chat message is sent for a blocked attempt");
  assert.equal(env.sent.some(packet =>
    packet.kind === "command" && packet.to === "99"), false, "hidden transport is untouched");

  // False positive protection: "class" is allowed when "ass" is blocked.
  await setConfig(env, baseConfig({ blockedWords: ["ass"] }), 2, "op-ass");
  const allowed = env.submitChat("class");
  assert.equal(allowed.blocked, false);
  assert.equal(allowed.submitted, "class");
  const blocked = env.submitChat("ass");
  assert.equal(blocked.blocked, true);

  // Restart/refresh: a fresh runtime has no rules until restore, then
  // restores the newest saved configuration.
  const snapshot = env.snapshot();
  env.stop();
  assert.equal([...env.hooks.values()].reduce((sum, list) => sum + list.length, 0), 0,
    "cleanup removes all hooks");
  const restarted = createEnv({ initial: snapshot, skipRelationship: true });
  restarted.submitChat("ass");
  assert.equal(restarted.window.serverSendCalls.length, 0, "no code enforces before restore");
  const restored = await restarted.puppet.restorePersistedCommands();
  assert.deepEqual(plain(restored), ["speech-controls"]);
  const afterRestore = restarted.submitChat("ass");
  assert.equal(afterRestore.blocked, true, "restored blocked word is enforced");
  restarted.stop();
});

test("disabling Speech Controls stops runtime enforcement and preserves every saved configuration field", async () => {
  const env = createEnv();
  const initial = baseConfig({
    blockedWords: ["forbidden"],
    replacements: [{ from: "hate", to: "like", mode: "chance", chance: 100 }],
    shouting: { enabled: true, threshold: 60 },
    maxWords: { enabled: true, value: 4 },
    minWords: { enabled: false, value: 2 },
    maxCharsPerWord: { enabled: true, value: 20 }
  });
  const on = await setConfig(env, initial, 1, "op-on");
  assert.equal(on.status, "ok", JSON.stringify(on.error));
  assert.equal(env.submitChat("forbidden").blocked, true, "rules are enforced before disabling");
  assert.equal(env.submitChat("I hate this").submitted, "I like this");

  const activeConfig = env.window.PuppetClientSpeechControlsIntegration.getConfig();
  assert.equal(activeConfig.enabled, true);
  const disabledConfig = { ...activeConfig, enabled: false };
  const off = await setConfig(env, disabledConfig, 2, "op-off");
  assert.equal(off.status, "ok", JSON.stringify(off.error));
  assert.equal(off.controlId, "speech-controls");
  const imposed = env.store.getImposedControl("2", "speech-controls");
  assert.equal(imposed.enabled, false, "the imposed control is recorded as disabled");
  assert.equal(imposed.status, "disabled");
  assert.deepEqual(plain(imposed.payload), plain(disabledConfig),
    "the disabled record retains the full configuration");

  const runtime = env.window.PuppetClientSpeechControlsIntegration.getConfig();
  assert.equal(runtime.enabled, false);
  assert.deepEqual(plain(runtime.blockedWords), ["forbidden"]);
  assert.deepEqual(plain(runtime.replacements), plain(activeConfig.replacements));
  assert.deepEqual(plain(runtime.shouting), plain(activeConfig.shouting));
  assert.deepEqual(plain(runtime.maxWords), plain(activeConfig.maxWords));
  assert.deepEqual(plain(runtime.minWords), plain(activeConfig.minWords));
  assert.deepEqual(plain(runtime.maxCharsPerWord), plain(activeConfig.maxCharsPerWord));

  // Runtime behaviour stops completely while disabled.
  assert.equal(env.submitChat("forbidden").blocked, false, "blocked words stop blocking");
  assert.equal(env.submitChat("I hate this").submitted, "I hate this",
    "replacements stop rewriting messages");
  assert.equal(env.submitChat("one two three four five").blocked, false,
    "word limits stop rejecting messages");
  assert.equal(env.submitChat("FORBIDDEN SHOUTING NOW").blocked, false,
    "shouting detection stops rejecting messages");
  const sayDisabled = await env.send({
    requestId: "req-say-disabled",
    command: "speech-controls.say",
    payload: { message: "hello", operationId: "op-say-disabled" }
  });
  assert.equal(sayDisabled.status, "error");
  assert.equal(sayDisabled.error.code, "DISABLED");
  assert.equal(env.window.sentChats.some(text => text === "hello"), false,
    "Forced Speech is part of the disabled runtime");

  // Re-enabling restores the exact preserved configuration and enforcement.
  const reenabled = await setConfig(env, { ...runtime, enabled: true }, 3, "op-reenable");
  assert.equal(reenabled.status, "ok", JSON.stringify(reenabled.error));
  const restored = env.window.PuppetClientSpeechControlsIntegration.getConfig();
  assert.equal(restored.enabled, true);
  assert.deepEqual(plain(restored.blockedWords), ["forbidden"]);
  assert.deepEqual(plain(restored.replacements), plain(activeConfig.replacements));
  assert.deepEqual(plain(restored.shouting), plain(activeConfig.shouting));
  assert.deepEqual(plain(restored.maxWords), plain(activeConfig.maxWords));
  assert.deepEqual(plain(restored.minWords), plain(activeConfig.minWords));
  assert.deepEqual(plain(restored.maxCharsPerWord), plain(activeConfig.maxCharsPerWord));
  assert.equal(env.submitChat("forbidden").blocked, true, "blocked words work again after re-enable");
  assert.equal(env.submitChat("I hate this").submitted, "I like this",
    "replacement rules work again after re-enable");
  assert.equal(env.submitChat("one two three four five").blocked, true,
    "preserved word limits work again after re-enable");
  env.stop();
});

test("Speech Controls quick controls preserve rules and re-enable while the workspace exposes the activation toggle", () => {
  const controlSource = fs.readFileSync(path.join(root, "Features/Controls/Speech-Controls.js"), "utf8");
  assert.match(controlSource, /aria-label", "Enable Speech Controls"/);
  assert.match(controlSource, /context\.setSetting\("state", applied, selectedId\)/);
  assert.match(controlSource, /const candidate = \{ \.\.\.RULES\.sanitiseConfig\(nextState\), enabled: true \}/);
  assert.match(controlSource, /const pendingRequests = new Map\(\)/);
  assert.match(controlSource, /pendingRequests\.set\(String\(peer\.id\), \{/);
  assert.match(controlSource, /const belongsToLatest = !!pending && pending\.requestId === requestId;/);
  assert.match(controlSource, /pendingRequests\.delete\(String\(event\.peerId\)\)/,
    "a pinned-mini confirmation invalidates an older workspace request");
  assert.match(controlSource, /Confirmed by the Puppet, but could not be saved locally/,
    "a local persistence failure after confirmation is reported instead of ok");
  assert.equal(/lastSent/.test(controlSource), false,
    "unassociated or stale acknowledgements cannot persist an uncorrelated config");
  assert.equal(envHasWorkspaceToggle(), true);
  function envHasWorkspaceToggle() {
    const window = { console: { info() {}, warn() {}, error() {}, log() {} } };
    window.window = window;
    let definition = null;
    window.PuppetClientControlPanel = { registerControl(registered) { definition = registered; return () => {}; } };
    const context = vm.createContext({ window, console: window.console, Intl });
    vm.runInContext(sources.rules, context, { filename: "Features/Speech-Rules.js" });
    vm.runInContext(readControlSource(), context, { filename: "Features/Controls/Speech-Controls.js" });
    const rules = window.PuppetClientSpeechRules;
    assert.ok(definition && definition.mini, "control definition registers its mini");
    const disabled = {
      ...rules.defaultConfig(),
      enabled: false,
      blockedWords: ["forbidden"],
      replacements: [{ from: "hate", to: "like", mode: "chance", chance: 100, everyN: 2 }],
      shouting: { enabled: true, threshold: 70 },
      maxWords: { enabled: true, value: 10 }
    };
    const api = {
      getControlState() { return { payload: disabled }; },
      get() { return null; },
      set(key, value) { api.calls.push(["set", key, plain(value)]); },
      send(command, payload) { api.calls.push(["send", command, plain(payload)]); },
      calls: []
    };
    const read = definition.mini.read(api);
    assert.equal(read.enabled, false, "mini displays the preserved disabled config");
    assert.deepEqual(plain(read.blockedWords), ["forbidden"]);
    const applied = definition.mini.apply(api, {
      ...disabled,
      maxCharsPerWord: { enabled: true, value: 9 }
    });
    assert.equal(applied.enabled, true, "editing from the mini re-enables the feature");
    assert.deepEqual(plain(applied.blockedWords), ["forbidden"]);
    assert.deepEqual(plain(applied.replacements), disabled.replacements);
    assert.deepEqual(plain(applied.shouting), disabled.shouting);
    assert.deepEqual(plain(applied.maxCharsPerWord), { enabled: true, value: 9 });
    assert.deepEqual(api.calls, [
      ["set", "state", plain(applied)],
      ["send", "speech-controls.set", plain(applied)]
    ]);
    return true;
  }
  function readControlSource() {
    return fs.readFileSync(path.join(root, "Features/Controls/Speech-Controls.js"), "utf8");
  }
});

test("replacement transforms the sent message and then blocked words/limits are checked", async () => {
  const env = createEnv();
  await setConfig(env, baseConfig({
    replacements: [{ from: "hate", to: "like" }]
  }), 1, "op-rep");
  let result = env.submitChat("I HATE this.");
  assert.equal(result.blocked, false);
  assert.equal(result.submitted, "I LIKE this.");
  assert.equal(env.inputChat.value, "", "game clears input after a successful send");
  result = env.submitChat("whatever");
  assert.equal(result.submitted, "whatever");

  // Replacement introduces a blocked word -> message is blocked.
  await setConfig(env, baseConfig({
    blockedWords: ["bad"],
    replacements: [{ from: "hate", to: "bad" }]
  }), 2, "op-rep-block");
  result = env.submitChat("I hate this");
  assert.equal(result.blocked, true);
  assert.equal(result.inputAfter, "I hate this");
  const lastAction = env.window.serverSendCalls.filter(call => call.payload?.Type === "Action").pop();
  assert.match(lastAction.payload.Dictionary[0].Text, /forbidden by their Puppeteer/);
});

test("shouting, word limits and per-word character limits block with room feedback", async () => {
  const env = createEnv();
  env.window.serverSendCalls.length = 0;
  await setConfig(env, baseConfig({
    shouting: { enabled: true, threshold: 60 },
    maxWords: { enabled: true, value: 3 },
    minWords: { enabled: true, value: 2 },
    maxCharsPerWord: { enabled: true, value: 5 }
  }), 1, "op-limits");

  assert.equal(env.submitChat("Hello!").blocked, true, "min words blocks one word");
  assert.match(env.window.serverSendCalls.filter(c => c.payload?.Type === "Action").pop()
    .payload.Dictionary[0].Text,
    /^Sub's Puppeteer requires messages to contain at least 2 words\.$/);

  assert.equal(env.submitChat("one two three four").blocked, true);
  assert.match(env.window.serverSendCalls.filter(c => c.payload?.Type === "Action").pop()
    .payload.Dictionary[0].Text,
    /^Sub's Puppeteer forbids messages longer than 3 words\.$/);

  assert.equal(env.submitChat("hello wonderful").blocked, true);
  assert.match(env.window.serverSendCalls.filter(c => c.payload?.Type === "Action").pop()
    .payload.Dictionary[0].Text,
    /^Sub's Puppeteer forbids words longer than 5 characters\.$/);

  const shoutedInLimits = env.submitChat("STOP THAT NOW");
  assert.equal(shoutedInLimits.blocked, true, "all-caps message is rejected");
  assert.match(env.window.serverSendCalls.filter(c => c.payload?.Type === "Action").pop()
    .payload.Dictionary[0].Text,
    /^Sub's Puppeteer forbids shouting\.$/);
  // Verify shouting alone with a message within limits.
  await setConfig(env, baseConfig({ shouting: { enabled: true, threshold: 60 } }), 2, "op-shout");
  const shouted = env.submitChat("HELLO EVERYONE");
  assert.equal(shouted.blocked, true);
  assert.match(env.window.serverSendCalls.filter(c => c.payload?.Type === "Action").pop()
    .payload.Dictionary[0].Text,
    /^Sub's Puppeteer forbids shouting\.$/);
  assert.equal(env.submitChat("I live in the UK.").submitted, "I live in the UK.");
});

test("whispers, emotes, slash commands and hidden transport are not restricted", async () => {
  const env = createEnv();
  await setConfig(env, baseConfig({
    blockedWords: ["forbidden"],
    maxWords: { enabled: true, value: 1 }
  }), 1, "op-scope");
  for (const text of ["/me waves forbidden", "*waves forbidden*", "/w Bob forbidden",
    ".help", "!command", "((forbidden))", "PuppetClient"]) {
    const result = env.submitChat(text);
    assert.equal(result.blocked, false, "must not restrict: " + text);
    assert.equal(result.submitted, text);
  }
  assert.equal(env.window.serverSendCalls.length, 0);
  // Hidden transport packets are sent via ServerSend, not intercepted.
  assert.equal(env.sent.length >= 1, true, "responses use ServerSend directly");
});

test("forced speech sends real room chat, is idempotent, validated and active-tether-authorised", async () => {
  const env = createEnv();
  await setConfig(env, baseConfig({
    blockedWords: ["forbidden"],
    replacements: [{ from: "hate", to: "like" }]
  }), 1, "op-say-config");
  env.window.sentChats.length = 0;
  env.window.serverSendCalls.length = 0;

  const ok = await env.send({
    requestId: "req-say-1",
    command: "speech-controls.say",
    payload: { message: "I hate this room", operationId: "op-say-1" }
  });
  assert.equal(ok.status, "ok", JSON.stringify(ok.error));
  assert.equal(ok.result.operationId, "op-say-1");
  assert.equal(ok.result.sent, true);
  assert.equal(ok.result.text, "I like this room");
  assert.deepEqual(env.window.sentChats, ["I like this room"]);
  const chatCalls = env.window.serverSendCalls.filter(call =>
    call.name === "ChatRoomChat" && call.payload.Type === "Chat");
  assert.equal(chatCalls.length, 1);

  // Retry with the same operation ID never sends a second message.
  const duplicate = await env.send({
    requestId: "req-say-1-retry",
    command: "speech-controls.say",
    payload: { message: "I hate this room", operationId: "op-say-1" }
  });
  assert.equal(duplicate.status, "ok");
  assert.equal(duplicate.result.duplicate, true);
  assert.deepEqual(env.window.sentChats, ["I like this room"]);

  // Blocked word in forced speech is rejected back to the Puppeteer with no room feedback.
  const blocked = await env.send({
    requestId: "req-say-2",
    command: "speech-controls.say",
    payload: { message: "forbidden words", operationId: "op-say-2" }
  });
  assert.equal(blocked.status, "error");
  assert.equal(blocked.error.code, "SPEECH_REJECTED");
  assert.match(blocked.error.message, /forbidden by their Puppeteer/);
  assert.equal(env.window.sentChats.length, 1, "rejected forced speech does not send");
  assert.equal(env.window.serverSendCalls.filter(call => call.payload?.Type === "Action").length, 0,
    "forced speech rejection does not create a room-visible message");

  for (const message of ["", "/me waves", ".help", "!command", "*waves*", "((ooc))", "x".repeat(2501)]) {
    const bad = await env.send({
      requestId: "req-bad-" + Math.random().toString(36).slice(2, 8),
      command: "speech-controls.say",
      payload: { message, operationId: "op-bad-" + Math.random().toString(36).slice(2, 8) }
    });
    assert.equal(bad.status, "error", "should reject: " + message.slice(0, 20));
    assert.equal(["INVALID_MESSAGE", "UNSUPPORTED_SYNTAX", "MESSAGE_TOO_LONG"].includes(bad.error.code), true);
  }
  const badOp = await env.send({
    requestId: "req-bad-op",
    command: "speech-controls.say",
    payload: { message: "hello", operationId: "bad op id!" }
  });
  assert.equal(badOp.status, "error");
  assert.equal(badOp.error.code, "INVALID_OPERATION_ID");

  // Wrong sender is ignored by the runtime authorization gate.
  const before = env.sent.length;
  const wrongSender = await env.send({
    from: "99",
    requestId: "req-wrong-sender",
    command: "speech-controls.say",
    payload: { message: "hello", operationId: "op-wrong-sender" }
  });
  assert.equal(wrongSender.status, "error");
  assert.equal(env.window.sentChats.length, 1, "unauthorized sender cannot send");

  // Missing relationship record ownership is rejected.
  const rel = env.store.getRelationshipRecord();
  const savedParent = rel.parent;
  rel.parent = { memberNumber: "9", bondId: "bond:other" };
  env.store.saveRelationshipRecord(rel);
  const stale = await env.send({
    requestId: "req-stale",
    command: "speech-controls.say",
    payload: { message: "hello", operationId: "op-stale" }
  });
  assert.equal(stale.status, "error");
  assert.equal(stale.error.code, "NOT_TETHERED");
  rel.parent = savedParent;
  env.store.saveRelationshipRecord(rel);

  // Old saved allowForcedSpeech=false must be ignored: the active tether authorises speech.
  rel.allowForcedSpeech = false;
  env.store.saveRelationshipRecord(rel);
  const legacyAllowed = await env.send({
    requestId: "req-legacy-permission",
    command: "speech-controls.say",
    payload: { message: "legacy hello", operationId: "op-legacy-permission" }
  });
  assert.equal(legacyAllowed.status, "ok", JSON.stringify(legacyAllowed.error));
  assert.equal(env.window.sentChats[env.window.sentChats.length - 1], "legacy hello");
  delete rel.allowForcedSpeech;
  env.store.saveRelationshipRecord(rel);

  // A sealed Puppet or blocked Dom Client still rejects Forced Speech.
  rel.seal = true;
  env.store.saveRelationshipRecord(rel);
  const sealed = await env.send({
    requestId: "req-sealed",
    command: "speech-controls.say",
    payload: { message: "hello", operationId: "op-sealed" }
  });
  assert.equal(sealed.status, "error");
  assert.equal(sealed.error.code, "SEALED");
  rel.seal = null;
  rel.domBlocked = { by: "2", at: 1000 };
  env.store.saveRelationshipRecord(rel);
  const domBlocked = await env.send({
    requestId: "req-dom-blocked",
    command: "speech-controls.say",
    payload: { message: "hello", operationId: "op-dom-blocked" }
  });
  assert.equal(domBlocked.status, "error");
  assert.equal(domBlocked.error.code, "DOM_BLOCKED");
  rel.domBlocked = null;
  env.store.saveRelationshipRecord(rel);

  // Puppet not in a room.
  env.window.ChatRoomCharacter = [];
  const notInRoom = await env.send({
    requestId: "req-not-room",
    command: "speech-controls.say",
    payload: { message: "hello", operationId: "op-not-room" }
  });
  assert.equal(notInRoom.status, "error");
  assert.equal(notInRoom.error.code, "NOT_IN_ROOM");
  env.window.ChatRoomCharacter = [{ MemberNumber: 1 }];

  // Clear removes the rules and persists a disabled tombstone.
  const cleared = await env.send({
    requestId: "req-clear",
    command: "speech-controls.clear",
    payload: {},
    controlRevision: 2,
    operationId: "op-clear"
  });
  assert.equal(cleared.status, "ok");
  const tombstone = env.store.getImposedControl("2", "speech-controls");
  assert.equal(tombstone.enabled, false);
  assert.equal(tombstone.revision, 2);
  const afterClear = await env.send({
    requestId: "req-say-3",
    command: "speech-controls.say",
    payload: { message: "forbidden words", operationId: "op-say-3" }
  });
  assert.equal(afterClear.status, "ok", "clear removes speech rules");
  env.stop();
});

test("forced speech rejects a non-tethered player and an old Puppeteer after transfer", async () => {
  const env = createEnv({ skipRelationship: true });
  const noTether = await env.send({
    requestId: "req-say-no-tether",
    command: "speech-controls.say",
    payload: { message: "hello", operationId: "op-say-no-tether" }
  });
  assert.equal(noTether.status, "error");
  assert.equal(noTether.error.code, "NOT_TETHERED");
  assert.equal(env.window.sentChats.length, 0, "non-tethered player cannot use Forced Speech");
  env.stop();

  const oldEnv = createEnv();
  const rel = oldEnv.store.getRelationshipRecord();
  rel.parent = { memberNumber: "3", bondId: "bond:new-puppeteer" };
  oldEnv.store.saveRelationshipRecord(rel);
  const oldPuppeteer = await oldEnv.send({
    from: "2",
    requestId: "req-say-old-puppeteer",
    command: "speech-controls.say",
    payload: { message: "hello", operationId: "op-say-old-puppeteer" }
  });
  assert.ok(oldPuppeteer, "old Puppeteer receives an error response");
  assert.equal(oldPuppeteer.status, "error");
  assert.equal(oldPuppeteer.error.code, "NOT_TETHERED");
  assert.equal(oldEnv.window.sentChats.length, 0,
    "previous Puppeteer cannot use Forced Speech after a new tether starts");
  oldEnv.stop();
});

test("forced speech has no puppet toast and duplicate retries do not double count every-N replacements", async () => {
  const executorSource = fs.readFileSync(path.join(root, "Features/Executors/Speech-Controls.js"), "utf8");
  assert.equal(/pc-forced-speech-toast|showPuppetNotice|toastEl|toastTimers/.test(executorSource), false,
    "the unwanted Puppet Forced Speech notification is removed");
  assert.match(executorSource, /operations\.has\(operationId\)/,
    "duplicate-send protection remains");

  const controlSource = fs.readFileSync(path.join(root, "Features/Controls/Speech-Controls.js"), "utf8");
  assert.match(controlSource, /Every Nth occurrence/);
  assert.match(controlSource, /replaceChanceRange/);
  assert.match(controlSource, /% chance/);

  const env = createEnv();
  await setConfig(env, baseConfig({
    replacements: [{ from: "hate", to: "like", mode: "every", everyN: 2 }]
  }), 1, "op-every");
  env.window.sentChats.length = 0;
  const sendSay = (requestId, operationId) => env.send({
    requestId,
    command: "speech-controls.say",
    payload: { message: "I hate this", operationId }
  });

  const first = await sendSay("req-every-1", "op-every-1");
  assert.equal(first.status, "ok", JSON.stringify(first.error));
  assert.equal(first.result.text, "I hate this", "1st occurrence is not replaced");
  assert.deepEqual(env.window.sentChats, ["I hate this"]);

  // Duplicate operation ID returns the cached result and must not advance the counter.
  const duplicate = await sendSay("req-every-1-retry", "op-every-1");
  assert.equal(duplicate.status, "ok");
  assert.equal(duplicate.result.duplicate, true);
  assert.equal(duplicate.result.text, "I hate this");
  assert.deepEqual(env.window.sentChats, ["I hate this"], "no second room message is sent");

  const second = await sendSay("req-every-2", "op-every-2");
  assert.equal(second.status, "ok");
  assert.equal(second.result.text, "I like this", "2nd occurrence is replaced after the duplicate retry");

  const third = await sendSay("req-every-3", "op-every-3");
  assert.equal(third.result.text, "I hate this", "3rd occurrence is not replaced");
  assert.deepEqual(env.window.sentChats, ["I hate this", "I like this", "I hate this"]);
  env.stop();
});

test("failed forced speech sends restore every-N counters so retries are deterministic", async () => {
  const env = createEnv();
  await setConfig(env, baseConfig({
    replacements: [{ from: "hate", to: "like", mode: "every", everyN: 2 }]
  }), 1, "op-retry-config");
  const originalSend = env.window.ServerSend;
  let sendFailures = 1;
  env.window.ServerSend = function(name, payload) {
    if (sendFailures > 0 && name === "ChatRoomChat" && payload && payload.Type === "Chat") {
      sendFailures -= 1;
      throw new Error("simulated send failure");
    }
    return originalSend.call(this, name, payload);
  };
  env.window.sentChats.length = 0;
  const sendSay = (requestId, operationId) => env.send({
    requestId,
    command: "speech-controls.say",
    payload: { message: "I hate this", operationId }
  });

  // A pre-send environment failure must not advance the every-N counter.
  env.window.PuppetClientSedateIntegration = { isCommunicationBlocked: () => true };
  const blocked = await sendSay("req-retry-blocked", "op-retry-1");
  assert.equal(blocked.status, "error");
  assert.equal(blocked.error.code, "COMMUNICATION_BLOCKED");
  env.window.PuppetClientSedateIntegration = null;

  // A failed game send must not advance the counter either.
  const failed = await sendSay("req-retry-failed", "op-retry-1");
  assert.equal(failed.status, "error");
  assert.equal(failed.error.code, "SEND_FAILED");
  assert.equal(env.window.sentChats.length, 0);

  // Retrying the same operation ID yields the same first-occurrence output.
  const retried = await sendSay("req-retry-ok", "op-retry-1");
  assert.equal(retried.status, "ok", JSON.stringify(retried.error));
  assert.equal(retried.result.text, "I hate this", "1st occurrence stays unreplaced after retry");
  assert.deepEqual(env.window.sentChats, ["I hate this"]);

  const second = await sendSay("req-retry-second", "op-retry-2");
  assert.equal(second.status, "ok");
  assert.equal(second.result.text, "I like this", "2nd occurrence is replaced once");
  assert.deepEqual(env.window.sentChats, ["I hate this", "I like this"]);
  env.stop();
});

test("speech presets integrate with replacements, blocked words, shouting and limits in the existing pipeline", async () => {
  const env = createEnv();
  let reply = await setConfig(env, baseConfig(), 1, "op-preset-off");
  assert.equal(reply.status, "ok", JSON.stringify(reply.error));
  assert.equal(env.submitChat("Can you come here?").submitted, "Can you come here?",
    "disabled presets leave the outgoing message unchanged");

  reply = await setConfig(env, baseConfig({
    presets: { enabled: true, animal: "cow", intensity: "medium" },
    replacements: [{ from: "hate", to: "like", mode: "chance", chance: 100 }],
    blockedWords: ["forbidden"],
    maxWords: { enabled: true, value: 4 },
    maxCharsPerWord: { enabled: true, value: 6 },
    shouting: { enabled: true, threshold: 60 }
  }), 2, "op-preset-on");
  assert.equal(reply.status, "ok", JSON.stringify(reply.error));

  const sent = env.submitChat("I hate this room");
  assert.equal(sent.blocked, false);
  assert.match(sent.submitted, /I l+i+k+e th+i+s room/,
    "word replacement runs before the preset: " + sent.submitted);
  assert.notEqual(sent.submitted, "I like this room", "cow translation changes the words");
  assert.match(sent.submitted, /moo|mmm/i);

  for (const excluded of ["/me waves", ".help", "!command", "*waves*", "(ooc hello)"]) {
    const unchanged = env.submitChat(excluded);
    assert.equal(unchanged.submitted, excluded,
      "excluded chat types are not preset-transformed: " + excluded);
  }

  const blocked = env.submitChat("this is forbidden");
  assert.equal(blocked.blocked, true, "blocked words still block with presets enabled");
  assert.equal(blocked.inputAfter, "this is forbidden");
  const blockedAfterReplace = env.submitChat("I hate this forbidden room");
  assert.equal(blockedAfterReplace.blocked, true,
    "blocked words are checked after replacement and before presets");

  // Four words is allowed even though medium presets add more words/sounds.
  const within = env.submitChat("Can you come here?");
  assert.equal(within.blocked, false, "preset sounds do not count against maxWords");
  assert.match(within.submitted, /moo|mmm/i);
  assert.equal(env.submitChat("one two three four five").blocked, true);
  assert.equal(env.submitChat("hello world").blocked, false,
    "preset sounds do not trip maxCharsPerWord");
  assert.equal(env.submitChat("STOP THAT NOW").blocked, true,
    "shouting is still blocked when presets are enabled");

  reply = await setConfig(env, baseConfig({
    presets: { enabled: true, animal: "dog", intensity: "extreme" },
    shouting: { enabled: true, threshold: 60 },
    maxCharsPerWord: { enabled: true, value: 6 }
  }), 3, "op-preset-dog");
  assert.equal(reply.status, "ok", JSON.stringify(reply.error));
  const calm = env.submitChat("hello friend");
  assert.equal(calm.blocked, false,
    "uppercase extreme dog sounds are added after shouting and word-length checks");
  assert.match(calm.submitted, /woof|ruff|arf|bark/i);
  assert.equal(env.submitChat("STOP THAT NOW").blocked, true);

  reply = await setConfig(env, baseConfig({
    presets: { enabled: true, animal: "cow", intensity: "medium" }
  }), 4, "op-preset-nocompound");
  assert.equal(reply.status, "ok", JSON.stringify(reply.error));
  const once = env.submitChat("Can you come here?");
  assert.equal(once.blocked, false);
  const twice = env.submitChat(once.submitted);
  assert.equal(twice.blocked, false);
  assert.equal(twice.submitted, once.submitted,
    "re-sending an already transformed message does not compound sounds");

  reply = await setConfig(env, baseConfig({
    presets: { enabled: false, animal: "dog", intensity: "extreme" }
  }), 5, "op-preset-disabled");
  assert.equal(reply.status, "ok", JSON.stringify(reply.error));
  assert.equal(env.submitChat("Can you come here?").submitted, "Can you come here?",
    "disabling presets restores the unchanged pipeline");
  env.stop();
});

test("speech presets persist through control state, respect disable and reject malformed settings", async () => {
  const env = createEnv();
  let reply = await setConfig(env, baseConfig({
    presets: { enabled: true, animal: "fox", intensity: "strong" }
  }), 1, "op-preset-store-1");
  assert.equal(reply.status, "ok", JSON.stringify(reply.error));
  assert.deepEqual(plain(env.store.getImposedControl("2", "speech-controls").payload.presets),
    { enabled: true, animal: "fox", intensity: "strong" },
    "the imposed control record persists the preset selection");
  assert.deepEqual(plain(env.window.PuppetClientSpeechControlsIntegration.getConfig().presets),
    { enabled: true, animal: "fox", intensity: "strong" });
  assert.match(env.submitChat("Can you come here?").submitted, /yip|hehe|kya/i);

  reply = await setConfig(env, baseConfig({
    presets: { enabled: true, animal: "mouse", intensity: "light" }
  }), 5, "op-preset-store-2");
  assert.equal(reply.status, "ok", JSON.stringify(reply.error));
  assert.match(env.submitChat("Can you come here?").submitted, /squeak|eek|eep|squee/i);

  const stale = await setConfig(env, baseConfig({
    presets: { enabled: true, animal: "cat", intensity: "extreme" }
  }), 2, "op-preset-stale");
  assert.equal(stale.status, "error");
  assert.equal(stale.error.code, "STALE_CONTROL_REVISION",
    "an older preset change cannot overwrite the newer configuration");
  assert.deepEqual(plain(env.window.PuppetClientSpeechControlsIntegration.getConfig().presets),
    { enabled: true, animal: "mouse", intensity: "light" });

  const invalidCases = [
    { enabled: "yes" },
    { animal: "dragon" },
    { intensity: "mega" },
    "cow"
  ];
  let revision = 10;
  for (const presets of invalidCases) {
    revision += 1;
    const rejected = await setConfig(env, baseConfig({ presets }), revision,
      "op-preset-invalid-" + revision);
    assert.equal(rejected.status, "error", "rejects malformed presets: " + JSON.stringify(presets));
    assert.ok(/preset/i.test(rejected.error.message || ""), rejected.error.message);
  }
  assert.deepEqual(plain(env.window.PuppetClientSpeechControlsIntegration.getConfig().presets),
    { enabled: true, animal: "mouse", intensity: "light" },
    "rejected settings never replace the active preset");

  const current = env.window.PuppetClientSpeechControlsIntegration.getConfig();
  reply = await setConfig(env, { ...current, enabled: false }, 30, "op-preset-disable-2");
  assert.equal(reply.status, "ok", JSON.stringify(reply.error));
  const imposedOff = env.store.getImposedControl("2", "speech-controls");
  assert.equal(imposedOff.enabled, false);
  assert.equal(imposedOff.status, "disabled");
  assert.deepEqual(plain(imposedOff.payload.presets),
    { enabled: true, animal: "mouse", intensity: "light" },
    "disabling Speech Controls preserves the preset selection");
  assert.equal(env.submitChat("Can you come here?").submitted, "Can you come here?",
    "top-level disable stops all preset transformation");

  reply = await setConfig(env, { ...current, enabled: true }, 31, "op-preset-reenable-2");
  assert.equal(reply.status, "ok", JSON.stringify(reply.error));
  assert.deepEqual(plain(env.window.PuppetClientSpeechControlsIntegration.getConfig().presets),
    { enabled: true, animal: "mouse", intensity: "light" });
  assert.match(env.submitChat("Can you come here?").submitted, /squeak|eek|eep|squee/i,
    "re-enabling restores the preserved preset");

  // Replaying the same operation at the same revision is idempotent.
  const replay = await env.send({
    requestId: "req-preset-replay",
    command: "speech-controls.set",
    payload: { ...current, enabled: true },
    controlRevision: 31,
    operationId: "op-preset-reenable-2"
  });
  assert.equal(replay.status, "ok", JSON.stringify(replay.error));
  assert.deepEqual(plain(env.store.getImposedControl("2", "speech-controls").payload.presets),
    { enabled: true, animal: "mouse", intensity: "light" });
  env.stop();
});

test("forced speech applies presets once, is deterministic per operation and never compounds", async () => {
  const env = createEnv();
  const configured = await setConfig(env, baseConfig({
    presets: { enabled: true, animal: "cat", intensity: "extreme" }
  }), 1, "op-preset-fs-config");
  assert.equal(configured.status, "ok", JSON.stringify(configured.error));
  env.window.sentChats.length = 0;
  const sendSay = (requestId, operationId, message) => env.send({
    requestId,
    command: "speech-controls.say",
    payload: { message, operationId }
  });

  const first = await sendSay("req-preset-say-1", "op-preset-say-1", "Can you come here?");
  assert.equal(first.status, "ok", JSON.stringify(first.error));
  assert.equal(first.result.sent, true);
  assert.match(first.result.text, /nya|mew|mrrp|prr|meow/i);
  assert.ok(first.result.text.includes("nyu") && /nyhere|here/.test(first.result.text),
    "forced speech keeps the original meaning in catgirl words: " + first.result.text);
  assert.deepEqual(env.window.sentChats, [first.result.text]);

  const retry = await sendSay("req-preset-say-2", "op-preset-say-1", "Can you come here?");
  assert.equal(retry.status, "ok");
  assert.equal(retry.result.duplicate, true);
  assert.equal(retry.result.text, first.result.text, "a retry returns the exact same text");
  assert.deepEqual(env.window.sentChats, [first.result.text],
    "a duplicate operation sends nothing and compounds nothing");

  const already = await sendSay("req-preset-say-3", "op-preset-say-3", first.result.text);
  assert.equal(already.status, "ok", JSON.stringify(already.error));
  assert.equal(already.result.text, first.result.text,
    "already-transformed forced speech is not transformed again");
  assert.equal(already.result.changed, false);
  assert.equal(env.window.sentChats.length, 2);
  env.stop();
});

test("presets never push chat or forced speech past the platform length limit", async () => {
  const env = createEnv();
  let reply = await setConfig(env, baseConfig({
    presets: { enabled: true, animal: "mouse", intensity: "extreme" }
  }), 1, "op-length-config");
  assert.equal(reply.status, "ok", JSON.stringify(reply.error));
  env.window.sentChats.length = 0;
  const long = "hello world ".repeat(208).trim(); // 2495 characters
  assert.ok(long.length <= 2500);

  const forced = await env.send({
    requestId: "req-length-say",
    command: "speech-controls.say",
    payload: { message: long, operationId: "op-length-say" }
  });
  assert.equal(forced.status, "ok", JSON.stringify(forced.error));
  assert.equal(forced.result.sent, true);
  assert.ok(forced.result.text.length <= 2500, "forced speech stays within the hard limit");
  assert.equal(forced.result.text, long, "presets are skipped instead of overflowing");
  assert.equal(forced.result.changed, false);
  assert.deepEqual(env.window.sentChats, [long]);

  const short = await env.send({
    requestId: "req-length-short",
    command: "speech-controls.say",
    payload: { message: "Can you come here?", operationId: "op-length-short" }
  });
  assert.equal(short.status, "ok", JSON.stringify(short.error));
  assert.ok(short.result.text.length > "Can you come here?".length,
    "shorter messages still receive presets");

  // Ordinary room chat also respects the input's maxLength for preset additions.
  env.inputChat.maxLength = 25;
  const capped = env.submitChat("Can you come here?");
  assert.equal(capped.blocked, false);
  assert.equal(capped.submitted, "Can you come here?",
    "ordinary chat skips presets that would overflow InputChat.maxLength");
  env.inputChat.maxLength = 2500;

  // Replacements that overflow the hard limit are rejected before sending.
  reply = await setConfig(env, baseConfig({
    replacements: [{ from: "x", to: "b".repeat(40) }]
  }), 2, "op-length-replace");
  assert.equal(reply.status, "ok", JSON.stringify(reply.error));
  env.window.sentChats.length = 0;
  const oversized = "x " + "a ".repeat(1245);
  assert.ok(oversized.length <= 2500 && oversized.length > 2400);
  const rejected = await env.send({
    requestId: "req-length-replace",
    command: "speech-controls.say",
    payload: { message: oversized, operationId: "op-length-replace" }
  });
  assert.equal(rejected.status, "error");
  assert.equal(rejected.error.code, "MESSAGE_TOO_LONG");
  assert.equal(env.window.sentChats.length, 0, "oversized transformed text is not sent");
  env.stop();
});

function createFakeDom() {
  class FakeElement {
    constructor(tag) {
      this.tagName = String(tag || "div").toUpperCase();
      this.children = [];
      this.parentNode = null;
      this.listeners = new Map();
      this.attributes = new Map();
      this.dataset = {};
      this.className = "";
      this.id = "";
      this.textContent = "";
      this.value = "";
      this.checked = false;
      this.disabled = false;
      this.hidden = false;
      this.type = "";
      this.style = {};
      const setClasses = (name, force) => {
        const set = new Set(String(this.className || "").split(/\s+/).filter(Boolean));
        const on = force === undefined ? !set.has(name) : !!force;
        if (on) set.add(name);
        else set.delete(name);
        this.className = [...set].join(" ");
        return on;
      };
      this.classList = {
        toggle: setClasses,
        add: (...names) => { for (const name of names) setClasses(name, true); },
        remove: (...names) => { for (const name of names) setClasses(name, false); },
        contains: name => String(this.className).split(/\s+/).includes(name)
      };
    }
    append(...nodes) { for (const node of nodes) this.appendChild(node); }
    appendChild(node) {
      if (node && typeof node === "object") {
        node.parentNode = this;
        this.children.push(node);
      }
      return node;
    }
    replaceChildren(...nodes) {
      this.children = [];
      this.append(...nodes);
    }
    setAttribute(name, value) {
      this.attributes.set(name, String(value));
      if (name === "id") this.id = String(value);
    }
    getAttribute(name) {
      return this.attributes.has(name) ? this.attributes.get(name) : null;
    }
    removeAttribute(name) { this.attributes.delete(name); }
    addEventListener(type, fn) {
      const list = this.listeners.get(type) || [];
      list.push(fn);
      this.listeners.set(type, list);
    }
    removeEventListener(type, fn) {
      const list = this.listeners.get(type) || [];
      const index = list.indexOf(fn);
      if (index >= 0) list.splice(index, 1);
    }
    dispatch(type) {
      for (const fn of [...(this.listeners.get(type) || [])]) {
        fn({ key: "", preventDefault() {}, stopPropagation() {}, target: this });
      }
    }
    focus() {}
    remove() { this.removed = true; }
  }
  function walk(node, visit) {
    visit(node);
    for (const child of node.children || []) walk(child, visit);
  }
  function find(rootNode, predicate) {
    const found = [];
    walk(rootNode, node => { if (predicate(node)) found.push(node); });
    return found;
  }
  const document = {
    createElement(tag) { return new FakeElement(tag); },
    getElementById() { return null; }
  };
  return { FakeElement, document, find };
}

test("Speech Presets workspace panel previews locally, sends only on Apply and exposes the mini toggle", () => {
  const controlSource = fs.readFileSync(path.join(root, "Features/Controls/Speech-Controls.js"), "utf8");
  assert.match(controlSource, /\["presets", "Speech Presets"\]/);
  assert.match(controlSource, /RULES\.PRESET_ANIMALS/);
  assert.match(controlSource, /RULES\.PRESET_INTENSITIES/);
  assert.match(controlSource, /RULES\.previewSpeechPreset\(/);
  assert.match(controlSource, /aria-label", "Enable Speech Presets"/);
  assert.match(controlSource, /\{ type: "toggle", key: "presets\.enabled", label: "Speech presets" \}/);
  assert.equal(/innerHTML/.test(controlSource), false, "the workspace never uses innerHTML");
  const previewFn = /function updatePresetPreview\([^)]*\) \{[\s\S]*?\n      \}/.exec(controlSource);
  assert.ok(previewFn, "updatePresetPreview is present");
  assert.equal(/sendCommand|setSetting|api\.send/.test(previewFn[0]), false,
    "the preview never sends commands or writes settings");

  const dom = createFakeDom();
  const silent = { info() {}, warn() {}, error() {}, log() {} };
  const window = {
    console: silent,
    document: dom.document,
    PuppetClientControlPanel: {
      registerControl(definition) { window.__speechDefinition = definition; return () => {}; }
    }
  };
  window.window = window;
  const context = vm.createContext({
    window, document: dom.document, console: silent, Intl, Date, Math, setTimeout, clearTimeout
  });
  vm.runInContext(sources.rules, context, { filename: "Features/Speech-Rules.js" });
  vm.runInContext(controlSource, context, { filename: "Features/Controls/Speech-Controls.js" });
  const RULES = window.PuppetClientSpeechRules;
  const definition = window.__speechDefinition;
  assert.ok(definition && definition.id === "speech-controls");

  const commands = [];
  const workspace = new dom.FakeElement("div");
  const peer = { id: "2", label: "Puppet", bonded: true };
  const mountContext = {
    getSelectedParticipant: () => peer,
    getSetting: () => null,
    onSelectionChange: () => () => {},
    onParticipantStatus: () => () => {},
    onResponse: () => () => {},
    getControlStatus: () => ({ status: "none" }),
    sendCommand(command, payload, peerId) {
      commands.push({ command, payload: plain(payload), peerId });
      return "req-" + commands.length;
    }
  };
  const cleanup = definition.mount(mountContext, workspace);
  const rootNode = workspace.children[1];
  const presetsSection = dom.find(rootNode, node => node.id === "pc-speech-section-presets")[0];
  assert.ok(presetsSection, "the Speech Presets section is mounted");
  const statusPill = dom.find(presetsSection,
    node => node.classList && node.classList.contains("pc-speech-preset-status"))[0];
  assert.equal(statusPill.textContent, "Off");
  const previewOut = dom.find(presetsSection,
    node => node.classList && node.classList.contains("pc-speech-preview"))[0];
  assert.equal(previewOut.textContent,
    RULES.previewSpeechPreset("Can you come here?", "cow", "medium"));

  const animalButtons = dom.find(presetsSection,
    node => node.classList && node.classList.contains("pc-speech-animal"));
  assert.equal(animalButtons.length, 7, "all seven speech styles are offered");
  const babyButton = animalButtons.find(button => button.children[0].textContent === "Baby");
  assert.ok(babyButton, "the Baby preset is offered");
  babyButton.dispatch("click");
  assert.equal(previewOut.textContent,
    RULES.previewSpeechPreset("Can you come here?", "baby", "medium"));
  assert.equal(babyButton.getAttribute("aria-pressed"), "true");
  const catButton = animalButtons.find(button => button.children[0].textContent === "Cat");
  assert.ok(catButton);
  catButton.dispatch("click");
  assert.equal(previewOut.textContent,
    RULES.previewSpeechPreset("Can you come here?", "cat", "medium"));
  assert.equal(catButton.getAttribute("aria-pressed"), "true");

  const levelButtons = dom.find(presetsSection,
    node => node.classList && node.classList.contains("pc-speech-level"));
  assert.equal(levelButtons.length, 4, "all four intensity levels are offered");
  const extremeButton = levelButtons.find(button => button.textContent === "Extreme");
  assert.ok(extremeButton);
  extremeButton.dispatch("click");
  assert.equal(previewOut.textContent,
    RULES.previewSpeechPreset("Can you come here?", "cat", "extreme"));

  const previewInput = dom.find(presetsSection,
    node => node.getAttribute("aria-label") === "Preview message")[0];
  previewInput.value = "Hello Alice at 12:30";
  previewInput.dispatch("input");
  assert.equal(previewOut.textContent,
    RULES.previewSpeechPreset("Hello Alice at 12:30", "cat", "extreme"));
  assert.equal(commands.length, 0,
    "changing animals, intensity and preview text sends nothing");

  const toggle = dom.find(presetsSection,
    node => node.getAttribute("aria-label") === "Enable Speech Presets")[0];
  toggle.checked = true;
  toggle.dispatch("change");
  assert.equal(statusPill.textContent, "Active · Cat · Extreme");
  const apply = dom.find(rootNode,
    node => node.tagName === "BUTTON" && node.textContent === "Apply to Puppet")[0];
  assert.equal(apply.disabled, false, "dirty valid presets enable Apply on a bonded tether");
  apply.dispatch("click");
  assert.equal(commands.length, 1, "only Apply sends a command");
  assert.equal(commands[0].command, "speech-controls.set");
  assert.equal(commands[0].peerId, "2");
  assert.equal(commands[0].payload.enabled, true);
  assert.deepEqual(commands[0].payload.presets,
    { enabled: true, animal: "cat", intensity: "extreme" });
  cleanup();

  const api = {
    calls: [],
    getControlState() { return null; },
    get() { return null; },
    set(key, value) { api.calls.push(["set", key, plain(value)]); },
    send(command, payload) { api.calls.push(["send", command, plain(payload)]); }
  };
  const mini = definition.mini;
  assert.ok(mini.controls.some(control =>
    control.type === "toggle" && control.key === "presets.enabled"));
  const miniState = mini.read(api);
  assert.deepEqual(plain(miniState.presets),
    { enabled: false, animal: "cow", intensity: "medium" });
  const applied = mini.apply(api, {
    ...miniState,
    presets: { enabled: true, animal: "wolf", intensity: "strong" }
  });
  assert.equal(applied.enabled, true);
  assert.deepEqual(plain(applied.presets),
    { enabled: true, animal: "wolf", intensity: "strong" });
  assert.deepEqual(api.calls.map(call => call[0]), ["set", "send"]);
  assert.equal(api.calls[1][1], "speech-controls.set");
  assert.deepEqual(api.calls[1][2].presets,
    { enabled: true, animal: "wolf", intensity: "strong" });
});
