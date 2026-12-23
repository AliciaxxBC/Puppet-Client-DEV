"use strict";

// Blocking reliability checks for direct and alternate action routes:
// - Position Controller hooks PoseSetActive only for the local Player while
//   the lock is active, so BCX pose commands, DialogSetPose, CharacterSetActivePose
//   and script calls cannot change the locked Player before reconciliation.
// - Sedate's "Block Tying Others" guards the item _ClickButton action itself,
//   not only the disabled UI status.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const root = path.resolve(__dirname, "..");
const read = file => fs.readFileSync(path.join(root, file), "utf8");

function plain(value) {
  return value === undefined ? undefined : JSON.parse(JSON.stringify(value));
}

async function flush() {
  for (let i = 0; i < 12; i += 1) await new Promise(resolve => setImmediate(resolve));
}

test("Position Controller source has the narrow Player-only PoseSetActive hook and no new polling or listeners", () => {
  const source = read("Features/Executors/Position-Controller.js");
  assert.ok(source.includes('addHook("PoseSetActive", (args, next) => {'),
    "Position Controller installs the direct PoseSetActive hook");
  assert.ok(source.includes("if (!isPlayerCharacter(args && args[0]) || !isLockActiveForHooks()) return next(args);"),
    "the PoseSetActive hook only intercepts the local Player while the lock is active");
  assert.ok(source.includes("if (poseName == null || poseName === \"\") return next(args);"),
    "the PoseSetActive hook lets Bondage Club null resets pass through for reconciliation");
  assert.ok(source.includes("addHook(\"DialogSelfMenuMapping.Pose._ClickButton\""),
    "manual pose menu hook stays installed as defense in depth");
  assert.equal(/\bsetInterval\s*\(/.test(source), false, "no polling interval");
  assert.equal(/\bMutationObserver\b/.test(source), false, "no MutationObserver");
  assert.equal(/\baddEventListener\s*\(/.test(source), false, "no DOM event listeners");
  assert.equal(/\brequestAnimationFrame\s*\(/.test(source), false, "no animation-frame loop");
});

function createSedateEnv() {
  const ownId = "1";
  const puppeteerId = "2";
  const player = { MemberNumber: 1, Name: "Sub", ExtensionSettings: {} };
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
    Player: player,
    localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    ServerPlayerExtensionSettingsSync() {},
    ServerSend() {},
    PuppetClientAccountStore: null,
    PuppetClientPuppet: null,
    PuppetClientPuppetCore: null,
    PuppetClientPuppetFeatures: null,
    PuppetClientSedateIntegration: null,
    PuppetClientModSDK: { api: modApi },
    DialogMenuMapping: { items: { clickStatusCallbacks: {} } },
    DialogMenuButton: [],
    InventoryGet: () => null,
    CharacterNickname: () => "Sub"
  };
  const context = vm.createContext({ window, console, Date, Math, setTimeout, clearTimeout });
  for (const [name, filename] of [
    ["controlState", "Core/Control-State.js"],
    ["storage", "Core/Storage.js"],
    ["features", "Core/Puppet-Features.js"],
    ["puppetCore", "Core/Puppet-Core.js"],
    ["sedate", "Features/Executors/Sedate.js"]
  ]) {
    vm.runInContext(read(filename), context, { filename });
  }
  const store = window.PuppetClientStorage.create(ownId);
  window.PuppetClientAccountStore = store;
  const rel = store.getRelationshipRecord();
  rel.parent = { memberNumber: puppeteerId, bondId: "bond:blocking" };
  store.saveRelationshipRecord(rel);

  let handler = null;
  let revision = 1;
  const sent = [];
  const puppet = window.PuppetClientPuppetCore.create({
    id: ownId,
    authorizePuppeteer: id => String(id) === puppeteerId
  });
  window.PuppetClientPuppet = puppet;
  puppet.attachTransport({
    subscribe(fn) { handler = fn; return () => { if (handler === fn) handler = null; }; },
    send(packet) { sent.push(plain(packet)); return true; }
  });
  window.PuppetClientPuppetFeatures.compose(puppet);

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

  return {
    window,
    runHook,
    async setSedate(payload) {
      assert.ok(handler, "transport subscriber must be attached");
      const before = sent.length;
      handler({
        protocol: "PUPPET/1", version: 1, kind: "command",
        from: puppeteerId, to: ownId, feature: "sedate", sentAt: Date.now(),
        requestId: "sedate-req-" + before,
        command: "sedate.set",
        controlRevision: revision,
        operationId: "op-sedate-" + revision,
        payload
      });
      revision += 1;
      await flush();
      const response = sent.slice(before).find(packet => packet.kind === "response");
      assert.ok(response, "a response packet must be sent");
      assert.equal(response.status, "ok", JSON.stringify(response.error || response));
      return response;
    },
    stop() {
      window.PuppetClientPuppetFeatures.stop();
      puppet.stop();
    }
  };
}

test("Sedate Block Tying Others blocks the item click action itself, not only the disabled UI state", async () => {
  const env = createSedateEnv();
  const other = { MemberNumber: 7, Name: "Other", IsPlayer() { return false; } };
  const self = { MemberNumber: 1, Name: "Sub", IsPlayer() { return true; } };
  const currentItem = { Asset: { Name: "Rope" }, Craft: null };
  const equippedItem = { Asset: { Name: "Tape" }, Craft: null };

  await env.setSedate({ blockSelfEscape: false, blockTyingOthers: true, blockCommunication: false });
  let clicked = 0;
  env.runHook("DialogMenuMapping.items._ClickButton",
    [null, other, currentItem, null], () => { clicked += 1; return "clicked"; });
  assert.equal(clicked, 0, "direct item click on another character is blocked before the game action");

  // The same hook chain still allows the SUB's own items when Block Self Escape is off.
  const ownResult = env.runHook("DialogMenuMapping.items._ClickButton",
    [null, self, currentItem, null], () => { clicked += 1; return "clicked"; });
  assert.equal(ownResult, "clicked");
  assert.equal(clicked, 1, "own item clicks pass through the tying-others guard");

  // Disabling the restriction restores the original action route.
  await env.setSedate({ blockSelfEscape: false, blockTyingOthers: false, blockCommunication: false });
  const allowed = env.runHook("DialogMenuMapping.items._ClickButton",
    [null, other, currentItem, equippedItem], () => { clicked += 1; return "clicked"; });
  assert.equal(allowed, "clicked");
  assert.equal(clicked, 2, "other-character item clicks work again after disabling");
  env.stop();
});
