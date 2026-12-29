"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const root = path.resolve(__dirname, "..");
const stableLoaderPath = path.join(root, "Puppet-Client.user.js");
const stableSource = fs.readFileSync(stableLoaderPath, "utf8");
const devLoaderPath = path.join(root, "Puppet-Client-DEV.user.js");
const devSource = fs.readFileSync(devLoaderPath, "utf8");
const packageJson = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8"));
const manifest = JSON.parse(fs.readFileSync(path.join(root, "dist/manifest.json"), "utf8"));

const allowedPaths = [
  "dist/Puppet-Client.bootstrap.js",
  "dist/Puppet-Client.runtime-1.js",
  "dist/Puppet-Client.runtime-2.js",
  "dist/Puppet-Client.branding.js",
  "dist/Puppet-Client.control-speech-controls.js",
  "dist/Puppet-Client.control-luck.js",
  "dist/Puppet-Client.control-sedate.js",
  "dist/Puppet-Client.control-blindness.js",
  "dist/Puppet-Client.control-distortion.js",
  "dist/Puppet-Client.control-tunnel-vision.js",
  "dist/Puppet-Client.control-input-scrambler.js",
  "dist/Puppet-Client.control-chat-scrambler.js",
  "dist/Puppet-Client.control-text-pulses.js",
  "dist/Puppet-Client.control-type.js",
  "dist/Puppet-Client.control-words.js",
  "dist/Puppet-Client.control-text-overlay.js",
  "dist/Puppet-Client.control-orgasm-controller.js",
  "dist/Puppet-Client.control-position-controller.js",
  "dist/Puppet-Client.control-interface-control.js",
  "dist/Puppet-Client.control-perception.js",
  "dist/Puppet-Client.control-puppet-size.js",
  "dist/Puppet-Client.control-tarot-cards.js"
];
const optionalPaths = allowedPaths.slice(3);
const requiredPaths = allowedPaths.slice(0, 3);
const controlPaths = Object.freeze({
  "speech-controls": "dist/Puppet-Client.control-speech-controls.js",
  "luck": "dist/Puppet-Client.control-luck.js",
  "sedate": "dist/Puppet-Client.control-sedate.js",
  "blindness": "dist/Puppet-Client.control-blindness.js",
  "distortion": "dist/Puppet-Client.control-distortion.js",
  "tunnel-vision": "dist/Puppet-Client.control-tunnel-vision.js",
  "input-scrambler": "dist/Puppet-Client.control-input-scrambler.js",
  "chat-scrambler": "dist/Puppet-Client.control-chat-scrambler.js",
  "text-pulses": "dist/Puppet-Client.control-text-pulses.js",
  "type": "dist/Puppet-Client.control-type.js",
  "words": "dist/Puppet-Client.control-words.js",
  "text-overlay": "dist/Puppet-Client.control-text-overlay.js",
  "orgasm-controller": "dist/Puppet-Client.control-orgasm-controller.js",
  "position-controller": "dist/Puppet-Client.control-position-controller.js",
  "perception": "dist/Puppet-Client.control-perception.js",
  "puppet-size": "dist/Puppet-Client.control-puppet-size.js",
  "tarot-cards": "dist/Puppet-Client.control-tarot-cards.js"
});
const assetPath = "dist/puppetlogo.png";
const cacheName = "puppet-client-v2";
const rawBase = "https://raw.githubusercontent.com/AliciaxxBC/Puppet-Client-DEV";
const REF = "0123456789abcdef0123456789abcdef01234567";
const REF2 = "89abcdef0123456789abcdef0123456789abcdef";

function sha256(buffer) {
  return crypto.createHash("sha256").update(buffer).digest("hex");
}

function makeAssetBytes(label = "asset") {
  return Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, ...Buffer.from("puppetlogo-" + label, "utf8")]);
}

test("the DEV permanent loader advertises the expected metadata and manifest v2 bundle rules", () => {
  assert.doesNotThrow(() => new vm.Script(devSource, { filename: "Puppet-Client-DEV.user.js" }));
  assert.match(devSource, /^\/\/ ==UserScript==/);
  assert.equal(devSource.includes("// @name         Puppet Client DEV"), true);
  assert.equal(devSource.includes("// @version      " + packageJson.version), true);
  assert.match(devSource, /^\/\/ @namespace\s+https:\/\/github\.com\/AliciaxxBC\/Puppet-Client-DEV$/m);
  assert.match(devSource, /^\/\/ @homepageURL\s+https:\/\/github\.com\/AliciaxxBC\/Puppet-Client-DEV$/m);
  assert.match(devSource, /^\/\/ @downloadURL\s+https:\/\/raw\.githubusercontent\.com\/AliciaxxBC\/Puppet-Client-DEV\/main\/Puppet-Client-DEV\.user\.js$/m);
  assert.match(devSource, /^\/\/ @updateURL\s+https:\/\/raw\.githubusercontent\.com\/AliciaxxBC\/Puppet-Client-DEV\/main\/Puppet-Client-DEV\.user\.js$/m);
  assert.equal(devSource.includes('const REPOSITORY="AliciaxxBC/Puppet-Client-DEV";'), true);
  assert.equal(devSource.includes('const CHANNEL="main";'), true);
  assert.equal(devSource.includes('const PREFIX="[Puppet Client DEV]";'), true);
  assert.equal(devSource.includes('const LOADER_VERSION="0.23.0";'), true);
  assert.equal(devSource.includes('const MANIFEST_VERSION=2;'), true);
  assert.equal(devSource.includes('const MANIFEST_PATH="dist/manifest.json"'), true);
  assert.equal(devSource.includes('const CACHE_NAME="puppet-client-v2"'), true);
  assert.equal(/AliciaxxBC\/Puppet-Client(?!-DEV)/.test(devSource), false, "DEV loader must not reference the Stable repository");
  assert.equal(devSource.includes('const REQUIRED_BUNDLES=["dist/Puppet-Client.bootstrap.js","dist/Puppet-Client.runtime-1.js","dist/Puppet-Client.runtime-2.js"];'), true);
  assert.equal(devSource.includes("const OPTIONAL_BUNDLE_PATTERN="), true);
  assert.equal(devSource.includes("const CONTROL_BUNDLE_PATTERN="), true);
  assert.equal(devSource.includes("let ALLOWED_BUNDLES=[];"), true);
  assert.equal(devSource.includes("let OPTIONAL_BUNDLES=[];"), true);
  assert.equal(devSource.includes("let CONTROL_BUNDLES={};"), true);
  assert.equal(devSource.includes('const ALLOWED_ASSETS=["dist/puppetlogo.png"];'), true);
  for (const controlId of Object.keys(controlPaths)) {
    assert.equal(devSource.includes("control-" + controlId), false, "loader must not hardcode control bundle " + controlId);
  }
  assert.equal(devSource.includes("LOADER_VERSION"), true);
  assert.equal(devSource.includes("validateManifest"), true);
  assert.equal(devSource.includes("entry.path!==REQUIRED_BUNDLES[index]"), true, "required core bundles stay in fixed order");
  assert.equal(devSource.includes("OPTIONAL_BUNDLE_PATTERN.test(entry.path)"), true, "optional bundles must match the safe path pattern");
  assert.equal(devSource.includes('API_URL+"?puppetFresh="+Date.now()'), true, "ref lookup must bypass shared-cache delay");
  const versionParts = packageJson.version.split(".").map(Number);
  assert.ok(versionParts[0] > 0 || versionParts[1] > 26 || (versionParts[1] === 26 && versionParts[2] > 0), "userscript version must be newer than 0.26.0 so userscript managers offer the repaired loader");
  assert.equal(devSource.includes("SHA-256 integrity verification"), true);
  assert.equal(devSource.includes("verifyBundleSource"), true);
  assert.equal(devSource.includes("verifyAssetBytes"), true);
  assert.equal(devSource.includes("downloadBundles"), true);
  assert.equal(devSource.includes("fetchWithRetry"), true);
  assert.equal(devSource.includes("BOOTSTRAP_KEY"), true);
  assert.equal(devSource.includes("Loader already started on this page"), true);
  assert.equal(devSource.includes("window.bcModSdk.registerMod"), true);
  assert.equal(devSource.includes("showErrorBadge"), true);
  assert.equal(devSource.includes("loadBranding"), true);
  assert.equal(devSource.includes("loadControl"), true);
  assert.equal(devSource.includes("preloadControl"), true);
  assert.equal(/\beval\s*\(/.test(devSource), false, "loader must not use eval");
  assert.equal(devSource.includes("new Function"), false, "loader must not use new Function");
});

test("the untouched Stable loader still parses and keeps its Stable install metadata", () => {
  assert.doesNotThrow(() => new vm.Script(stableSource, { filename: "Puppet-Client.user.js" }));
  assert.equal(stableSource.includes("// @name         Puppet Client\n") || stableSource.includes("// @name         Puppet Client\r\n"), true);
  assert.match(stableSource, /^\/\/ @downloadURL\s+https:\/\/raw\.githubusercontent\.com\/AliciaxxBC\/Puppet-Client\/main\/Puppet-Client\.user\.js$/m);
  assert.match(stableSource, /^\/\/ @updateURL\s+https:\/\/raw\.githubusercontent\.com\/AliciaxxBC\/Puppet-Client\/main\/Puppet-Client\.user\.js$/m);
  assert.equal(stableSource.includes('const REPOSITORY="AliciaxxBC/Puppet-Client";'), true);
});

test("the loader uses a TextEncoder instance, never a static constructor method", () => {
  assert.equal(devSource.includes("ROOT.TextEncoder||(typeof TextEncoder"), true);
  assert.equal(/new Encoder\(\)/.test(devSource), true, "loader must construct a TextEncoder instance");
  assert.equal(/\.encode\(/.test(devSource), true);
  assert.equal(/\bTextEncoder\.encode\s*\(/.test(devSource), false);
});

test("the committed manifest v2 matches the committed bundles, asset and package version", () => {
  assert.equal(manifest.manifestVersion, 2);
  assert.equal(manifest.channel, "main");
  assert.equal(manifest.version, packageJson.version);
  assert.equal(manifest.minLoaderVersion, "0.22.0");
  assert.equal(manifest.runtimeContract, 1);
  assert.equal(manifest.protocolVersion, "PUPPET/1");
  assert.match(manifest.buildId, /^[0-9a-f]{16}$/);
  assert.deepEqual(manifest.bundles.map(entry => entry.path), allowedPaths);
  manifest.bundles.forEach((entry, index) => {
    assert.equal(entry.order, index + 1);
    const filePath = path.join(root, entry.path);
    assert.equal(fs.existsSync(filePath), true, "missing bundle: " + entry.path);
    const bytes = fs.readFileSync(filePath);
    assert.equal(entry.bytes, bytes.length, "bundle size mismatch: " + entry.path);
    assert.equal(entry.sha256, sha256(bytes), "bundle hash mismatch: " + entry.path);
    const source = bytes.toString("utf8");
    assert.match(source, /\(\s*\(\s*\)\s*=>/, "bundle must contain an IIFE wrapper: " + entry.path);
    assert.doesNotThrow(() => new vm.Script(source, { filename: entry.path }));
  });
  assert.deepEqual(manifest.assets.map(entry => entry.path), [assetPath]);
  const assetFile = path.join(root, assetPath);
  assert.equal(fs.existsSync(assetFile), true, "branding asset must exist in dist");
  const assetBytes = fs.readFileSync(assetFile);
  assert.equal(manifest.assets[0].bytes, assetBytes.length);
  assert.equal(manifest.assets[0].sha256, sha256(assetBytes));
  const sourceAsset = fs.readFileSync(path.join(root, "puppetlogo.png"));
  assert.equal(sha256(assetBytes), sha256(sourceAsset), "branding asset must keep the exact supplied PNG bytes");
});

test("the repository root contains only the Stable and DEV userscript loaders", () => {
  const files = fs.readdirSync(root).filter(name => name.endsWith(".user.js"));
  assert.deepEqual(files.sort(), ["Puppet-Client-DEV.user.js", "Puppet-Client.user.js"]);
});

function walk(directory, extensions = [".js"]) {
  const output = [];
  for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
    const full = path.join(directory, entry.name);
    if (entry.isDirectory()) output.push(...walk(full, extensions));
    else if (extensions.some(ext => entry.name.endsWith(ext))) output.push(full);
  }
  return output;
}

test("tethering lives inside the Puppet Client panel and no profile injection remains", () => {
  assert.equal(fs.existsSync(path.join(root, "UI/Profile-Menu.js")), false);
  assert.equal(fs.existsSync(path.join(root, "UI/Bond-Dialogs.js")), false);
  assert.equal(fs.existsSync(path.join(root, "UI/Tethering-Panel.js")), true);
  const sources = [devLoaderPath,
    ...walk(path.join(root, "Core")), ...walk(path.join(root, "UI")),
    ...walk(path.join(root, "dist"))];
  for (const file of sources) {
    const text = fs.readFileSync(file, "utf8");
    const name = path.relative(root, file).replace(/\\/g, "/");
    assert.equal(text.includes("PuppetProfileMenu"), false, "profile menu remnant in " + name);
    assert.equal(text.includes("Profile-Menu"), false, "profile menu source reference in " + name);
    assert.equal(text.includes("PuppetBondDialogs"), false, "popup dialog remnant in " + name);
    assert.equal(text.includes("puppet-bond-overlay"), false, "floating overlay remnant in " + name);
    assert.equal(text.includes("puppet-safety-dock"), false, "floating safety dock remnant in " + name);
  }
  for (const file of [...walk(path.join(root, "Core")), ...walk(path.join(root, "UI"))]) {
    const text = fs.readFileSync(file, "utf8");
    const name = path.relative(root, file).replace(/\\/g, "/");
    assert.equal(text.includes("DialogMenuButton"), false, "profile menu hook remnant in " + name);
    assert.equal(text.includes("CharacterGetCurrent"), false, "profile menu hook remnant in " + name);
  }
  const panel = fs.readFileSync(path.join(root, "UI/Tethering-Panel.js"), "utf8");
  assert.equal(panel.includes('id: "tethering"'), true);
  assert.equal(panel.includes('title: "Tethering"'), true);
});

// ---------------------------------------------------------------------------
// Loader integration tests in a mocked browser context. They run the real
// Puppet-Client-DEV.user.js source with fake fetch, CacheStorage, DOM, Blob/URL
// and crypto.subtle.
// ---------------------------------------------------------------------------

const PAD = "/* padding for minimum source length */\n".repeat(20);
const UNICODE_COMMENT = "// café naïve façade 日本語 🎭\n";

function makeBundles(label, overrides = {}) {
  const bundles = {};
  allowedPaths.forEach((bundlePath, index) => {
    const body = `(() => {\n"use strict";\n${UNICODE_COMMENT}// build ${label} module ${index + 1}\n${PAD}})();\n`;
    bundles[bundlePath] = Object.prototype.hasOwnProperty.call(overrides, bundlePath)
      ? overrides[bundlePath]
      : body;
  });
  return bundles;
}

function makeManifest(version, bundles, assetBytes, mutate, paths = allowedPaths) {
  const entries = paths.map((bundlePath, index) => {
    const bytes = Buffer.from(bundles[bundlePath], "utf8");
    return { order: index + 1, path: bundlePath, bytes: bytes.length, sha256: sha256(bytes) };
  });
  const assets = [{ path: assetPath, bytes: assetBytes.length, sha256: sha256(assetBytes) }];
  const manifestValue = {
    manifestVersion: 2,
    channel: "main",
    version,
    buildId: sha256(Buffer.from(entries.map(item => `${item.path}:${item.sha256}`).concat(assets.map(item => `asset:${item.path}:${item.sha256}`)).join("\n"), "utf8")).slice(0, 16),
    minLoaderVersion: "0.22.0",
    runtimeContract: 1,
    protocolVersion: "PUPPET/1",
    bundles: entries,
    assets
  };
  if (typeof mutate === "function") mutate(manifestValue);
  return manifestValue;
}

function createFakeCaches() {
  const names = new Map();
  function bucket(name) {
    if (!names.has(name)) names.set(name, new Map());
    return names.get(name);
  }
  return {
    names,
    async open(name) {
      return {
        async match(key) {
          const item = bucket(name).get(String(key));
          if (!item) return undefined;
          return {
            text: async () => item.text,
            arrayBuffer: async () => {
              const copy = Buffer.from(item.bytes);
              return copy.buffer.slice(copy.byteOffset, copy.byteOffset + copy.byteLength);
            }
          };
        },
        async put(key, response) {
          const buffer = Buffer.from(await response.arrayBuffer());
          bucket(name).set(String(key), { bytes: buffer, text: buffer.toString("utf8") });
        },
        async delete(key) {
          return bucket(name).delete(String(key));
        }
      };
    },
    seedText(name, key, text) {
      bucket(name).set(String(key), { bytes: Buffer.from(text, "utf8"), text });
    },
    seedBytes(name, key, bytes) {
      const buffer = Buffer.from(bytes);
      bucket(name).set(String(key), { bytes: buffer, text: buffer.toString("utf8") });
    },
    get(name, key) {
      return bucket(name).get(String(key));
    },
    keys(name) {
      return [...bucket(name).keys()];
    }
  };
}

function mockElement(tagName) {
  return {
    tagName: String(tagName || "").toUpperCase(),
    style: {},
    nonce: "",
    src: "",
    textContent: "",
    onload: null,
    onerror: null,
    setAttribute() {},
    removeAttribute() {},
    addEventListener() {},
    appendChild() {},
    remove() {}
  };
}

function createLoaderEnvironment(options = {}) {
  const {
    manifestValue,
    bundles,
    bundlePaths = Object.keys(bundles),
    assetBytes = makeAssetBytes("default"),
    rawFailures = 0,
    apiFailure = false,
    manifestText = null,
    scriptError = false,
    scriptErrorPath = null,
    loaderSource = devSource,
    ref = REF,
    caches = createFakeCaches(),
    useCaches = true,
    enableBlob = false,
    nonce = ""
  } = options;
  const requests = [];
  const calls = [];
  const executionOrder = [];
  const executionSnapshots = [];
  const logs = [];
  const missingPaths = new Set();
  const failPaths = new Set();
  let remainingRawFailures = rawFailures;
  let servedAssetBytes = assetBytes;
  const fixtureBundles = { ...bundles };
  const servedBundles = { ...bundles };
  const assetBlobs = new Map();
  let blobCounter = 0;

  function resolvePath(url) {
    const cleanUrl = String(url).split("?")[0];
    if (cleanUrl.endsWith("/dist/manifest.json")) return "dist/manifest.json";
    if (cleanUrl.endsWith("/" + assetPath)) return assetPath;
    for (const bundlePath of bundlePaths) {
      if (cleanUrl.endsWith("/" + bundlePath)) return bundlePath;
    }
    return null;
  }

  function respondText(body) {
    return {
      ok: true,
      status: 200,
      text: async () => body,
      json: async () => JSON.parse(body)
    };
  }

  function respondBytes(bytes) {
    const copy = Buffer.from(bytes);
    return {
      ok: true,
      status: 200,
      text: async () => copy.toString("utf8"),
      arrayBuffer: async () => copy.buffer.slice(copy.byteOffset, copy.byteOffset + copy.byteLength)
    };
  }

  async function fakeFetch(url, fetchOptions) {
    const target = String(url);
    requests.push(target);
    calls.push({ url: target, cache: fetchOptions && fetchOptions.cache });
    if (target.startsWith("https://api.github.com/")) {
      if (apiFailure) return { ok: false, status: 403, text: async () => "rate limited", json: async () => ({}) };
      return respondText(JSON.stringify({ object: { sha: ref } }));
    }
    if (remainingRawFailures > 0) {
      remainingRawFailures -= 1;
      throw new Error("simulated temporary network failure");
    }
    const targetPath = resolvePath(target);
    if (!targetPath) return { ok: false, status: 404, text: async () => "Not found", json: async () => ({}) };
    if (failPaths.has(targetPath)) throw new Error("simulated network failure for " + targetPath);
    if (missingPaths.has(targetPath)) return { ok: false, status: 404, text: async () => "Not found", json: async () => ({}) };
    if (targetPath === "dist/manifest.json") return respondText(manifestText !== null ? manifestText : JSON.stringify(manifestValue));
    if (targetPath === assetPath) return respondBytes(servedAssetBytes);
    if (Object.prototype.hasOwnProperty.call(servedBundles, targetPath)) return respondText(servedBundles[targetPath]);
    return { ok: false, status: 404, text: async () => "Not found", json: async () => ({}) };
  }

  function recordExecution(path) {
    executionOrder.push(path);
    executionSnapshots.push({
      path,
      brandingAsset: sandbox.PuppetClientBrandingAsset ? { ...sandbox.PuppetClientBrandingAsset } : null
    });
  }

  const document = {
    body: mockElement("body"),
    head: {
      appendChild(script) {
        if (script.src) {
          const targetPath = resolvePath(script.src);
          if (scriptError || (scriptErrorPath && targetPath === scriptErrorPath)) {
            queueMicrotask(() => {
              if (typeof script.onerror === "function") script.onerror({ type: "error" });
            });
            return;
          }
          if (targetPath) recordExecution(targetPath);
          queueMicrotask(() => {
            if (typeof script.onload === "function") script.onload();
          });
          return;
        }
        if (script.textContent) {
          for (const bundlePath of bundlePaths) {
            if (typeof fixtureBundles[bundlePath] === "string" && script.textContent.startsWith(fixtureBundles[bundlePath])) {
              recordExecution(bundlePath);
              return;
            }
          }
        }
      }
    },
    documentElement: mockElement("html"),
    hidden: false,
    querySelector(selector) {
      if (selector === "script[nonce]" && nonce) return { nonce, getAttribute: () => nonce };
      return null;
    },
    getElementById() { return null; },
    createElement: mockElement,
    addEventListener() {},
    removeEventListener() {}
  };
  document.body.appendChild = () => {};

  class FakeMutationObserver {
    observe() {}
    disconnect() {}
  }

  const sandbox = {};
  sandbox.window = sandbox;
  sandbox.self = sandbox;
  sandbox.console = {
    info: (...args) => logs.push(args),
    warn: (...args) => logs.push(args),
    error: (...args) => logs.push(args)
  };
  sandbox.location = { href: "https://www.bondageprojects.elementfx.com/example/" };
  sandbox.document = document;
  sandbox.fetch = fakeFetch;
  sandbox.setTimeout = (fn, ms = 0, ...rest) => setTimeout(fn, Math.min(ms, 5), ...rest);
  sandbox.clearTimeout = clearTimeout;
  sandbox.TextEncoder = TextEncoder;
  sandbox.btoa = value => Buffer.from(String(value), "binary").toString("base64");
  sandbox.crypto = crypto.webcrypto;
  sandbox.Response = Response;
  if (useCaches) sandbox.caches = caches;
  sandbox.MutationObserver = FakeMutationObserver;
  sandbox.performance = performance;
  sandbox.addEventListener = () => {};
  sandbox.removeEventListener = () => {};

  if (enableBlob) {
    class FakeBlob {
      constructor(parts, blobOptions = {}) {
        this.parts = parts;
        this.type = blobOptions.type || "";
      }
    }
    sandbox.Blob = FakeBlob;
    sandbox.URL = {
      createObjectURL(blob) {
        const content = blob && blob.parts && blob.parts[0];
        if (typeof content === "string") {
          for (const bundlePath of bundlePaths) {
            const source = fixtureBundles[bundlePath];
            if (typeof source === "string" && content.startsWith(source)) {
              return rawBase + "/" + ref + "/" + bundlePath;
            }
          }
        }
        const id = "blob:asset/" + (++blobCounter);
        let bytes = null;
        if (ArrayBuffer.isView(content)) bytes = Buffer.from(content.buffer, content.byteOffset, content.byteLength);
        else if (content instanceof ArrayBuffer) bytes = Buffer.from(new Uint8Array(content));
        assetBlobs.set(id, { bytes, type: blob.type });
        return id;
      },
      revokeObjectURL() {}
    };
  }

  sandbox.bcModSdk = {
    registerMod() { return { hookFunction() {} }; },
    getModsInfo() { return [{ name: "PuppetClient" }]; }
  };
  sandbox.PuppetClientModSDK = {
    api: { hookFunction() {} },
    identity: { fullName: "Puppet Client DEV", version: "1.31.0" }
  };
  sandbox.PuppetClientTethering = {};
  sandbox.PuppetClientLogs = {};
  sandbox.PuppetClientPuppeteer = { setIdentity() {} };
  sandbox.PuppetClientPuppetCore = {};
  sandbox.PuppetClientPuppetFeatures = {};
  sandbox.PuppetClientTransport = {};
  sandbox.PuppetClientSession = {};
  sandbox.PuppetClientLayers = {};

  const context = vm.createContext(sandbox);
  vm.runInContext(loaderSource, context, { filename: "loader-under-test.user.js" });
  return {
    sandbox, context, requests, calls, executionOrder, executionSnapshots, logs,
    caches, assetBlobs, missingPaths, failPaths, servedBundles,
    setAssetBytes(value) { servedAssetBytes = value; }
  };
}

async function waitForLoader(sandbox, timeoutMs = 5000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const state = sandbox.__PUPPET_CLIENT_REMOTE_LOADER__;
    if (state && (state.status === "ready" || state.status === "failed")) return state;
    await new Promise(resolve => setTimeout(resolve, 10));
  }
  throw new Error("Timed out waiting for loader: " + JSON.stringify(sandbox.__PUPPET_CLIENT_REMOTE_LOADER__));
}

function stopRuntime(sandbox) {
  try { sandbox.__PUPPET_CLIENT_RUNTIME__?.stop?.(); } catch {}
}

test("loader downloads only required bundles with pinned immutable URLs, verifies and executes them in order", async () => {
  const bundles = makeBundles("v1");
  const manifestValue = makeManifest("0.22.0", bundles, makeAssetBytes("v1"));
  const env = createLoaderEnvironment({ manifestValue, bundles });
  try {
    const state = await waitForLoader(env.sandbox);
    assert.equal(state.status, "ready", "loader must reach ready: " + state.error);
    assert.equal(state.error, undefined);
    assert.equal(state.executed, 3);
    assert.equal(state.commit, REF);
    assert.equal(state.loaderVersion, "0.23.0");
    assert.equal(state.cacheAvailable, true);
    assert.equal(state.optionalStatus, "idle");
    assert.deepEqual(env.executionOrder, requiredPaths);
    assert.equal(env.requests.some(url => url.includes("branding") || url.includes("control-")), false, "optional bundles must not download during startup");
    assert.equal(env.requests.some(url => url.startsWith(rawBase) && url.includes("puppetFresh=")), false, "pinned immutable URLs must not use cache-busting queries");
    assert.equal(env.requests.some(url => url.startsWith("https://api.github.com/") && url.includes("puppetFresh=")), true, "GitHub ref lookup must be cache-busted");
    assert.equal(env.requests.some(url => url.includes(assetPath)), false, "branding asset must not download during startup");
    assert.equal(env.calls.at(-1).cache, "default");
    const bundleCalls = env.calls.filter(call => optionalPaths.concat(requiredPaths).concat(["dist/manifest.json"]).some(item => call.url.startsWith(rawBase + "/" + REF + "/" + item)));
    assert.ok(bundleCalls.length >= 4);
    for (const call of bundleCalls) {
      assert.equal(call.cache, "default");
      assert.equal(call.url.includes("?"), false);
    }
    assert.equal(env.logs.some(args => args.join(" ").includes("encoder.encode")), false);
    const keys = env.caches.keys(cacheName);
    assert.ok(keys.some(key => key.includes("/manifest/" + REF)), "validated manifest is cached by commit");
    assert.equal(keys.filter(key => key.includes("/sha256/")).length, 3, "required verified bundles are cached");
  } finally {
    stopRuntime(env.sandbox);
  }
});

test("loader verifies accented and Unicode bundle bytes as UTF-8, not string length", async () => {
  const bundles = makeBundles("unicode");
  assert.equal(Buffer.byteLength(bundles[allowedPaths[2]], "utf8") > bundles[allowedPaths[2]].length, true);
  const manifestValue = makeManifest("0.22.0", bundles, makeAssetBytes("unicode"));
  const env = createLoaderEnvironment({ manifestValue, bundles });
  try {
    const state = await waitForLoader(env.sandbox);
    assert.equal(state.status, "ready", "Unicode bundles must pass UTF-8 size and SHA-256 checks: " + state.error);
    assert.equal(state.executed, 3);
  } finally {
    stopRuntime(env.sandbox);
  }
});

test("loader accepts minified IIFE bundles and rejects a source without the IIFE wrapper", async () => {
  const minified = `(()=>{"use strict";var pcMarker="${"x".repeat(520)}";})();\n`;
  const bundles = makeBundles("minified", { [allowedPaths[1]]: minified });
  const manifestValue = makeManifest("0.22.0", bundles, makeAssetBytes("minified"));
  const env = createLoaderEnvironment({ manifestValue, bundles });
  try {
    const state = await waitForLoader(env.sandbox);
    assert.equal(state.status, "ready", state.error);
  } finally {
    stopRuntime(env.sandbox);
  }

  const badBundles = makeBundles("no-iife", { [allowedPaths[1]]: "const moduleWithoutWrapper = " + JSON.stringify("y".repeat(520)) + ";\n" });
  const badManifest = makeManifest("0.22.0", badBundles, makeAssetBytes("no-iife"));
  const badEnv = createLoaderEnvironment({ manifestValue: badManifest, bundles: badBundles });
  try {
    const state = await waitForLoader(badEnv.sandbox);
    assert.equal(state.status, "failed");
    assert.equal(state.failureCategory, "integrity");
    assert.match(state.error, /IIFE module wrapper/);
    assert.equal(state.executed, 0);
    assert.deepEqual(badEnv.executionOrder, []);
  } finally {
    stopRuntime(badEnv.sandbox);
  }
});

test("loader rejects a manifest size that used character count instead of UTF-8 bytes", async () => {
  const bundles = makeBundles("bad-size");
  const manifestValue = makeManifest("0.22.0", bundles, makeAssetBytes("bad-size"), value => {
    value.bundles[2].bytes = bundles[allowedPaths[2]].length;
  });
  const env = createLoaderEnvironment({ manifestValue, bundles });
  try {
    const state = await waitForLoader(env.sandbox);
    assert.equal(state.status, "failed");
    assert.match(state.error, /does not match manifest size/);
    assert.equal(state.executed, 0);
    assert.deepEqual(env.executionOrder, []);
  } finally {
    stopRuntime(env.sandbox);
  }
});

test("loader rejects a bundle whose content fails SHA-256 verification", async () => {
  const bundles = makeBundles("hash");
  const manifestValue = makeManifest("0.22.0", bundles, makeAssetBytes("hash"), value => {
    value.bundles[1].sha256 = "0".repeat(64);
  });
  const env = createLoaderEnvironment({ manifestValue, bundles });
  try {
    const state = await waitForLoader(env.sandbox);
    assert.equal(state.status, "failed");
    assert.match(state.error, /SHA-256 integrity verification/);
    assert.equal(state.executed, 0);
    assert.deepEqual(env.executionOrder, []);
  } finally {
    stopRuntime(env.sandbox);
  }
});

test("loader rejects an incomplete bundle download without executing anything", async () => {
  const bundles = makeBundles("missing");
  const manifestValue = makeManifest("0.22.0", bundles, makeAssetBytes("missing"));
  const env = createLoaderEnvironment({ manifestValue, bundles });
  env.missingPaths.add(requiredPaths[2]);
  try {
    const state = await waitForLoader(env.sandbox, 8000);
    assert.equal(state.status, "failed");
    assert.match(state.error, /HTTP 404/);
    assert.equal(state.executed, 0);
    assert.deepEqual(env.executionOrder, []);
    const missingRequests = env.requests.filter(url => url.includes(requiredPaths[2]));
    assert.ok(missingRequests.length >= 3, "missing required bundle must be retried");
  } finally {
    stopRuntime(env.sandbox);
  }
});

test("loader retries a temporary network failure and still starts", async () => {
  const bundles = makeBundles("retry");
  const manifestValue = makeManifest("0.22.0", bundles, makeAssetBytes("retry"));
  const env = createLoaderEnvironment({ manifestValue, bundles, rawFailures: 1 });
  try {
    const state = await waitForLoader(env.sandbox);
    assert.equal(state.status, "ready", "temporary failure should recover: " + state.error);
    assert.equal(state.executed, 3);
  } finally {
    stopRuntime(env.sandbox);
  }
});

test("loader retry exhaustion fails as a network error without executing partial downloads", async () => {
  const bundles = makeBundles("retry-exhausted");
  const manifestValue = makeManifest("0.22.0", bundles, makeAssetBytes("retry-exhausted"));
  const env = createLoaderEnvironment({ manifestValue, bundles, rawFailures: 1000 });
  try {
    const state = await waitForLoader(env.sandbox, 6000);
    assert.equal(state.status, "failed");
    assert.equal(state.failureCategory, "network");
    assert.match(state.error, /simulated temporary network failure/);
    assert.equal(state.executed, 0);
    assert.deepEqual(env.executionOrder, []);
    assert.ok(env.requests.filter(url => url.includes("manifest.json")).length >= 3);
  } finally {
    stopRuntime(env.sandbox);
  }
});

test("loader falls back to cache-busted main URLs when GitHub ref lookup fails", async () => {
  const bundles = makeBundles("no-api");
  const manifestValue = makeManifest("0.22.0", bundles, makeAssetBytes("no-api"));
  const env = createLoaderEnvironment({ manifestValue, bundles, apiFailure: true });
  try {
    const state = await waitForLoader(env.sandbox, 8000);
    assert.equal(state.status, "ready", "fallback build must start: " + state.error);
    assert.equal(state.commit, "main");
    assert.equal(state.executed, 3);
    assert.equal(env.requests.some(url => url.includes("/main/dist/manifest.json?puppetFresh=")), true);
    assert.equal(env.requests.some(url => url.includes("/main/dist/Puppet-Client.runtime-1.js?puppetFresh=")), true);
  } finally {
    stopRuntime(env.sandbox);
  }
});

test("an unchanged installed loader starts a newer published build without reinstall", async () => {
  const caches = createFakeCaches();
  const firstBundles = makeBundles("release-one");
  const firstManifest = makeManifest("0.22.0", firstBundles, makeAssetBytes("release-one"));
  const firstEnv = createLoaderEnvironment({ manifestValue: firstManifest, bundles: firstBundles, caches, ref: REF });
  let firstState;
  try {
    firstState = await waitForLoader(firstEnv.sandbox);
    assert.equal(firstState.status, "ready", firstState.error);
    assert.equal(firstState.version, "0.22.0");
  } finally {
    stopRuntime(firstEnv.sandbox);
  }

  const secondBundles = makeBundles("release-two");
  secondBundles[allowedPaths[1]] += "// newer application build\n";
  const secondManifest = makeManifest("0.22.1", secondBundles, makeAssetBytes("release-two"));
  assert.notEqual(secondManifest.buildId, firstManifest.buildId);
  const secondEnv = createLoaderEnvironment({ manifestValue: secondManifest, bundles: secondBundles, caches, ref: REF2 });
  try {
    const secondState = await waitForLoader(secondEnv.sandbox);
    assert.equal(secondState.status, "ready", "existing loader must start the newer build: " + secondState.error);
    assert.equal(secondState.version, "0.22.1");
    assert.equal(secondState.buildId, secondManifest.buildId);
    assert.equal(secondState.executed, 3);
    assert.equal(secondState.manifestCacheHit, false);
    assert.equal(secondEnv.requests.some(url => url.includes("/" + REF2 + "/dist/manifest.json")), true);
    assert.equal(secondEnv.requests.some(url => url.startsWith(rawBase) && url.includes("puppetFresh=")), false, "pinned immutable raw URLs must not use cache-busting queries");
  } finally {
    stopRuntime(secondEnv.sandbox);
  }
});

test("a newer build with added, renamed and removed control bundles starts and loads them without a loader change", async () => {
  const removedPath = controlPaths.type;
  const futurePath = "dist/Puppet-Client.control-future-feature.js";
  const futurePaths = allowedPaths.filter(item => item !== removedPath).concat([futurePath]);
  const bundles = makeBundles("future-controls");
  delete bundles[removedPath];
  bundles[futurePath] = `(() => {\n"use strict";\n${UNICODE_COMMENT}// build future control\n${PAD}})();\n`;
  const assetBytes = makeAssetBytes("future-controls");
  const manifestValue = makeManifest("0.0.0", bundles, assetBytes, null, futurePaths);
  const env = createLoaderEnvironment({ manifestValue, bundles, assetBytes });
  try {
    const state = await waitForLoader(env.sandbox);
    assert.equal(state.status, "ready", "manifest-driven bundle list must start without loader edits: " + state.error);
    assert.equal(state.executed, 3);
    assert.equal(env.requests.some(url => url.includes("future-feature")), false, "new optional bundle stays lazy during startup");
    assert.equal(env.requests.some(url => url.includes(removedPath)), false, "removed control bundle is never requested");
    const runtime = env.sandbox.PuppetClientRuntime;
    const loaded = await runtime.loadControl("future-feature");
    assert.equal(loaded.loaded, true);
    assert.equal(loaded.path, futurePath);
    assert.equal(env.executionOrder.filter(item => item === futurePath).length, 1);
    assert.equal(env.requests.filter(url => url.includes(futurePath)).length, 1);
    await assert.rejects(runtime.loadControl("type"), /Unknown control module/);
    const allOptional = await runtime.loadOptionalBundles();
    assert.equal(allOptional.loaded, true);
    assert.deepEqual([...allOptional.paths].sort(), [...futurePaths.slice(3)].sort());
    assert.equal(state.executed, futurePaths.length);
  } finally {
    stopRuntime(env.sandbox);
  }
});

test("manifest bundle paths are restricted to the required core bundles and safe optional bundles", async () => {
  const cases = [
    { name: "unrelated optional file", mutate: value => { value.bundles.push({ order: 23, path: "dist/Puppet-Client.other.js", bytes: 1000, sha256: "0".repeat(64) }); }, pattern: /not allowed at position 23/ },
    { name: "traversal path", mutate: value => { value.bundles.push({ order: 23, path: "dist/Puppet-Client.control-../evil.js", bytes: 1000, sha256: "0".repeat(64) }); }, pattern: /not allowed at position 23/ },
    { name: "absolute URL", mutate: value => { value.bundles.push({ order: 23, path: "https://example.invalid/Puppet-Client.control-evil.js", bytes: 1000, sha256: "0".repeat(64) }); }, pattern: /not allowed at position 23/ },
    { name: "uppercase control id", mutate: value => { value.bundles.push({ order: 23, path: "dist/Puppet-Client.control-Evil.js", bytes: 1000, sha256: "0".repeat(64) }); }, pattern: /not allowed at position 23/ },
    { name: "injected runtime bundle", mutate: value => { value.bundles.push({ order: 23, path: "dist/Puppet-Client.runtime-3.js", bytes: 1000, sha256: "0".repeat(64) }); }, pattern: /not allowed at position 23/ },
    { name: "swapped required bundles", mutate: value => { const swap = value.bundles[1].path; value.bundles[1].path = value.bundles[2].path; value.bundles[2].path = swap; }, pattern: /not allowed at position 2/ },
    { name: "missing required bundle", mutate: value => { value.bundles.shift(); value.bundles.forEach((entry, index) => { entry.order = index + 1; }); }, pattern: /not allowed at position 1/ },
    { name: "missing branding bundle", mutate: value => { value.bundles.splice(3, 1); value.bundles.forEach((entry, index) => { entry.order = index + 1; }); }, pattern: /required branding bundle/ }
  ];
  for (const item of cases) {
    const bundles = makeBundles("restricted-paths");
    const manifestValue = makeManifest("0.0.0", bundles, makeAssetBytes("restricted-paths"), item.mutate);
    const env = createLoaderEnvironment({ manifestValue, bundles });
    try {
      const state = await waitForLoader(env.sandbox);
      assert.equal(state.status, "failed", item.name + ": " + JSON.stringify(state));
      assert.equal(state.failureCategory, "manifest", item.name);
      assert.match(state.error, item.pattern, item.name);
      assert.equal(state.executed, 0, item.name);
      assert.deepEqual(env.executionOrder, [], item.name);
    } finally {
      stopRuntime(env.sandbox);
    }
  }
});

test("unchanged commit and build reuse the validated manifest and verified cached bundles on the next page load", async () => {
  const caches = createFakeCaches();
  const bundles = makeBundles("cached-page");
  const manifestValue = makeManifest("0.22.0", bundles, makeAssetBytes("cached-page"));
  const firstEnv = createLoaderEnvironment({ manifestValue, bundles, caches, ref: REF });
  let firstState;
  try {
    firstState = await waitForLoader(firstEnv.sandbox);
    assert.equal(firstState.status, "ready", firstState.error);
    assert.equal(firstState.cacheMisses, 3);
  } finally {
    stopRuntime(firstEnv.sandbox);
  }

  const secondEnv = createLoaderEnvironment({ manifestValue, bundles, caches, ref: REF });
  try {
    const secondState = await waitForLoader(secondEnv.sandbox);
    assert.equal(secondState.status, "ready", secondState.error);
    assert.equal(secondState.manifestCacheHit, true, "validated manifest for the same commit is reused");
    assert.equal(secondState.cacheHits, 3, "all required bundles come from verified cache");
    assert.equal(secondState.cacheMisses, 0);
    assert.equal(secondState.executed, 3);
    assert.deepEqual(secondEnv.executionOrder, requiredPaths);
    assert.equal(secondEnv.requests.length, 1, "only the version-check API call hits the network");
    assert.match(secondEnv.requests[0], /^https:\/\/api\.github\.com\/repos\/AliciaxxBC\/Puppet-Client-DEV\/git\/ref\/heads\/main\?puppetFresh=\d+$/);
  } finally {
    stopRuntime(secondEnv.sandbox);
  }
});

test("a tampered cached bundle is discarded and re-downloaded, never executed unverified", async () => {
  const caches = createFakeCaches();
  const bundles = makeBundles("tampered-cache");
  const manifestValue = makeManifest("0.22.0", bundles, makeAssetBytes("tampered-cache"));
  const firstEnv = createLoaderEnvironment({ manifestValue, bundles, caches, ref: REF });
  try {
    assert.equal((await waitForLoader(firstEnv.sandbox)).status, "ready");
  } finally {
    stopRuntime(firstEnv.sandbox);
  }
  const runtimeHash = manifestValue.bundles[1].sha256;
  const cacheKey = "https://puppet-client-cache.invalid/sha256/" + runtimeHash;
  assert.ok(caches.get(cacheName, cacheKey), "expected cached runtime-1 entry");
  caches.seedText(cacheName, cacheKey, "(()=>{/* tampered cached source */})();");

  const secondEnv = createLoaderEnvironment({ manifestValue, bundles, caches, ref: REF });
  try {
    const secondState = await waitForLoader(secondEnv.sandbox);
    assert.equal(secondState.status, "ready", secondState.error);
    assert.equal(secondEnv.requests.some(url => url.includes(requiredPaths[1])), true, "corrupt cache entry must be re-fetched");
    assert.equal(secondState.cacheHits, 2);
    assert.equal(secondState.cacheMisses, 1);
    assert.equal(caches.get(cacheName, cacheKey).text, bundles[requiredPaths[1]], "cache is repaired with verified content");
  } finally {
    stopRuntime(secondEnv.sandbox);
  }
});

test("a tampered cached bundle fails closed when the network copy is unavailable", async () => {
  const caches = createFakeCaches();
  const bundles = makeBundles("tampered-offline");
  const manifestValue = makeManifest("0.22.0", bundles, makeAssetBytes("tampered-offline"));
  const firstEnv = createLoaderEnvironment({ manifestValue, bundles, caches, ref: REF });
  try {
    assert.equal((await waitForLoader(firstEnv.sandbox)).status, "ready");
  } finally {
    stopRuntime(firstEnv.sandbox);
  }
  const cacheKey = "https://puppet-client-cache.invalid/sha256/" + manifestValue.bundles[2].sha256;
  caches.seedText(cacheName, cacheKey, "(()=>{/* tampered cached source */})();");
  const secondEnv = createLoaderEnvironment({ manifestValue, bundles, caches, ref: REF });
  secondEnv.missingPaths.add(requiredPaths[2]);
  try {
    const secondState = await waitForLoader(secondEnv.sandbox, 8000);
    assert.equal(secondState.status, "failed");
    assert.equal(secondState.executed, 0);
    assert.deepEqual(secondEnv.executionOrder, []);
  } finally {
    stopRuntime(secondEnv.sandbox);
  }
});

test("an invalid cached manifest is discarded and the pinned manifest is downloaded again", async () => {
  const caches = createFakeCaches();
  const bundles = makeBundles("bad-manifest-cache");
  const manifestValue = makeManifest("0.22.0", bundles, makeAssetBytes("bad-manifest-cache"));
  caches.seedText(cacheName, "https://puppet-client-cache.invalid/manifest/" + REF, "{not valid json");
  const env = createLoaderEnvironment({ manifestValue, bundles, caches, ref: REF });
  try {
    const state = await waitForLoader(env.sandbox);
    assert.equal(state.status, "ready", state.error);
    assert.equal(state.manifestCacheHit, false);
    assert.equal(env.requests.some(url => url === rawBase + "/" + REF + "/dist/manifest.json"), true);
    const repaired = JSON.parse(caches.get(cacheName, "https://puppet-client-cache.invalid/manifest/" + REF).text);
    assert.equal(repaired.buildId, manifestValue.buildId);
  } finally {
    stopRuntime(env.sandbox);
  }
});

test("loader works without CacheStorage and still verifies every download", async () => {
  const bundles = makeBundles("no-cache");
  const manifestValue = makeManifest("0.22.0", bundles, makeAssetBytes("no-cache"));
  const env = createLoaderEnvironment({ manifestValue, bundles, useCaches: false });
  try {
    const state = await waitForLoader(env.sandbox);
    assert.equal(state.status, "ready", state.error);
    assert.equal(state.cacheAvailable, false);
    assert.equal(state.cacheHits, 0);
    assert.equal(state.cacheMisses, 3);
    assert.deepEqual(env.executionOrder, requiredPaths);
  } finally {
    stopRuntime(env.sandbox);
  }
});

test("an invalid cache manifest shape fails closed and executes nothing", async () => {
  const cases = [
    { mutate: value => { value.manifestVersion = 1; }, category: "manifest", pattern: /manifest version/i },
    { mutate: value => { value.minLoaderVersion = "9.9.9"; }, category: "incompatible-loader", pattern: /minimum compatible loader/i },
    { mutate: value => { value.runtimeContract = 99; }, category: "incompatible-runtime", pattern: /runtime contract/i },
    { mutate: value => { value.protocolVersion = "PUPPET/2"; }, category: "protocol", pattern: /requires protocol/i },
    { mutate: value => { value.unexpected = true; }, category: "manifest", pattern: /unexpected field/i },
    { mutate: value => { delete value.assets; }, category: "manifest", pattern: /assets/i },
    { mutate: value => { value.assets = []; }, category: "manifest", pattern: /assets/i },
    { mutate: value => { value.assets.push({ ...value.assets[0] }); }, category: "manifest", pattern: /assets/i },
    { mutate: value => { value.assets[0].path = "dist/other.png"; }, category: "manifest", pattern: /not allowed/i },
    { mutate: value => { value.assets[0].unexpected = true; }, category: "manifest", pattern: /unexpected field/i },
    { mutate: value => { value.assets[0].sha256 = "abc"; }, category: "manifest", pattern: /SHA-256/i }
  ];
  for (const item of cases) {
    const bundles = makeBundles("incompatible");
    const manifestValue = makeManifest("0.22.0", bundles, makeAssetBytes("incompatible"), item.mutate);
    const env = createLoaderEnvironment({ manifestValue, bundles });
    try {
      const state = await waitForLoader(env.sandbox);
      assert.equal(state.status, "failed", JSON.stringify(state));
      assert.equal(state.failureCategory, item.category, JSON.stringify(state));
      assert.match(state.error, item.pattern);
      assert.equal(state.executed, 0);
      assert.deepEqual(env.executionOrder, []);
    } finally {
      stopRuntime(env.sandbox);
    }
  }
});

test("invalid JSON and HTML manifests fail closed before any bundle executes", async () => {
  for (const manifestText of ["{not valid json", "<!doctype html><html><body>not a manifest</body></html>"]) {
    const bundles = makeBundles("bad-manifest");
    const env = createLoaderEnvironment({ manifestValue: null, bundles, manifestText });
    try {
      const state = await waitForLoader(env.sandbox);
      assert.equal(state.status, "failed");
      assert.equal(state.failureCategory, "manifest");
      assert.equal(state.executed, 0);
      assert.deepEqual(env.executionOrder, []);
      assert.equal(env.requests.some(url => url.includes("dist/Puppet-Client.runtime-1.js")), false);
    } finally {
      stopRuntime(env.sandbox);
    }
  }
});

test("extra, duplicated and wrongly ordered bundle definitions never execute", async () => {
  const mutations = [
    value => { value.bundles.push({ ...value.bundles[0], order: 14, path: "dist/Puppet-Client.control-luck.js" }); },
    value => { value.bundles[1].path = value.bundles[0].path; },
    value => { value.bundles[2].order = 1; },
    value => { value.bundles[0].unexpected = true; }
  ];
  for (const mutate of mutations) {
    const bundles = makeBundles("bad-bundles");
    const manifestValue = makeManifest("0.22.0", bundles, makeAssetBytes("bad-bundles"), mutate);
    const env = createLoaderEnvironment({ manifestValue, bundles });
    try {
      const state = await waitForLoader(env.sandbox);
      assert.equal(state.status, "failed");
      assert.equal(state.failureCategory, "manifest");
      assert.equal(state.executed, 0);
      assert.deepEqual(env.executionOrder, []);
    } finally {
      stopRuntime(env.sandbox);
    }
  }
});

test("HTML returned instead of a JavaScript bundle is rejected before execution", async () => {
  const bundles = makeBundles("html-bundle");
  bundles[allowedPaths[2]] = "<!doctype html><html><body>proxy error" + PAD + "</body></html>";
  const manifestValue = makeManifest("0.22.0", bundles, makeAssetBytes("html-bundle"));
  const env = createLoaderEnvironment({ manifestValue, bundles });
  try {
    const state = await waitForLoader(env.sandbox);
    assert.equal(state.status, "failed");
    assert.equal(state.failureCategory, "integrity");
    assert.match(state.error, /returned HTML instead of JavaScript/);
    assert.equal(state.executed, 0);
    assert.deepEqual(env.executionOrder, []);
  } finally {
    stopRuntime(env.sandbox);
  }
});

test("script execution or CSP failure stops startup and does not claim ready", async () => {
  const bundles = makeBundles("exec-failure");
  const manifestValue = makeManifest("0.22.0", bundles, makeAssetBytes("exec-failure"));
  const env = createLoaderEnvironment({ manifestValue, bundles, scriptError: true });
  try {
    const state = await waitForLoader(env.sandbox, 6000);
    assert.equal(state.status, "failed");
    assert.equal(state.failureCategory, "execution");
    assert.match(state.error, /could not execute from its external URL/);
    assert.equal(state.failedVersion, "0.22.0");
    assert.equal(state.activeVersion, null);
    assert.equal(state.executed, 0);
    assert.deepEqual(env.executionOrder, []);
  } finally {
    stopRuntime(env.sandbox);
  }
});

test("nonce-authorised inline execution runs bundles in order", async () => {
  const bundles = makeBundles("nonce");
  const manifestValue = makeManifest("0.22.0", bundles, makeAssetBytes("nonce"));
  const env = createLoaderEnvironment({ manifestValue, bundles, nonce: "test-nonce" });
  try {
    const state = await waitForLoader(env.sandbox);
    assert.equal(state.status, "ready", state.error);
    assert.deepEqual(env.executionOrder, requiredPaths);
  } finally {
    stopRuntime(env.sandbox);
  }
});

test("a duplicate loader invocation on the same page does not start twice", async () => {
  const bundles = makeBundles("duplicate");
  const manifestValue = makeManifest("0.22.0", bundles, makeAssetBytes("duplicate"));
  const env = createLoaderEnvironment({ manifestValue, bundles });
  try {
    const state = await waitForLoader(env.sandbox);
    assert.equal(state.status, "ready");
    const requestCount = env.requests.length;
    const executed = state.executed;
    vm.runInContext(devSource, env.context, { filename: "Puppet-Client-DEV.user.js" });
    await new Promise(resolve => setTimeout(resolve, 30));
    assert.equal(env.requests.length, requestCount);
    assert.equal(state.executed, executed);
  } finally {
    stopRuntime(env.sandbox);
  }
});

test("an individual control loads on demand once, is shared by concurrent requests and stays cached", async () => {
  const bundles = makeBundles("controls");
  const manifestValue = makeManifest("0.22.0", bundles, makeAssetBytes("controls"));
  const env = createLoaderEnvironment({ manifestValue, bundles });
  try {
    const state = await waitForLoader(env.sandbox);
    assert.equal(state.status, "ready", state.error);
    const runtime = env.sandbox.PuppetClientRuntime;
    const [first, second] = await Promise.all([
      runtime.loadControl("luck"),
      runtime.loadControl("luck")
    ]);
    assert.equal(first.loaded, true);
    assert.equal(first.path, controlPaths.luck);
    assert.equal(second.path, controlPaths.luck);
    assert.equal(env.requests.filter(url => url.includes(controlPaths.luck)).length, 1, "concurrent loads share one request");
    assert.equal(env.executionOrder.filter(item => item === controlPaths.luck).length, 1, "control executes once");
    assert.equal(state.executed, 4);
    assert.equal(env.requests.some(url => url.includes("branding")), false, "control load does not load branding");
    assert.equal(env.requests.some(url => url.includes("control-sedate")), false, "unrelated controls stay deferred");
    const before = env.requests.length;
    const third = await runtime.loadControl("luck");
    assert.equal(third.loaded, true);
    assert.equal(env.requests.length, before, "already loaded control is not requested again");
    assert.equal(state.executed, 4);
    await assert.rejects(runtime.loadControl("not-a-control"), /Unknown control module/);
    const preload = await runtime.preloadControl("type");
    assert.equal(preload.loaded, true);
    assert.equal(preload.path, controlPaths.type);
    const unknownPreload = await runtime.preloadControl("missing");
    assert.equal(unknownPreload.loaded, false);
    assert.match(unknownPreload.error, /Unknown control module/);
  } finally {
    stopRuntime(env.sandbox);
  }
});

test("a recoverable control download failure can be retried and a permanent execution failure is not re-executed", async () => {
  const bundles = makeBundles("control-errors");
  const manifestValue = makeManifest("0.22.0", bundles, makeAssetBytes("control-errors"));
  const env = createLoaderEnvironment({ manifestValue, bundles });
  try {
    assert.equal((await waitForLoader(env.sandbox)).status, "ready");
    const runtime = env.sandbox.PuppetClientRuntime;
    env.missingPaths.add(controlPaths.sedate);
    await assert.rejects(runtime.loadControl("sedate"), /HTTP 404/);
    assert.equal((await runtime.getOptionalState()).status, "idle", "network failure is retryable, not permanent");
    env.missingPaths.delete(controlPaths.sedate);
    const recovered = await runtime.loadControl("sedate");
    assert.equal(recovered.loaded, true);
    assert.equal(env.executionOrder.includes(controlPaths.sedate), true);
  } finally {
    stopRuntime(env.sandbox);
  }

  const failBundles = makeBundles("control-exec-failure");
  const failManifest = makeManifest("0.22.0", failBundles, makeAssetBytes("control-exec-failure"));
  const failEnv = createLoaderEnvironment({ manifestValue: failManifest, bundles: failBundles, scriptErrorPath: controlPaths.words });
  try {
    const state = await waitForLoader(failEnv.sandbox);
    assert.equal(state.status, "ready", state.error);
    const runtime = failEnv.sandbox.PuppetClientRuntime;
    await assert.rejects(runtime.loadControl("words"), /could not execute/);
    const requestsAfterFailure = failEnv.requests.length;
    await assert.rejects(runtime.loadControl("words"), /Reload the page to retry safely/);
    assert.equal(failEnv.requests.length, requestsAfterFailure, "failed execution is not retried into duplicate modules");
    const other = await runtime.loadControl("luck");
    assert.equal(other.loaded, true, "one failed control does not block unrelated controls");
  } finally {
    stopRuntime(failEnv.sandbox);
  }
});

test("a control integrity failure fails closed, blocks only that control and reports failed optional state", async () => {
  const bundles = makeBundles("control-integrity");
  const manifestValue = makeManifest("0.22.0", bundles, makeAssetBytes("control-integrity"), value => {
    value.bundles[5].sha256 = "0".repeat(64);
  });
  const env = createLoaderEnvironment({ manifestValue, bundles });
  try {
    const state = await waitForLoader(env.sandbox);
    assert.equal(state.status, "ready", state.error);
    const runtime = env.sandbox.PuppetClientRuntime;
    await assert.rejects(runtime.loadControl("luck"), /SHA-256 integrity verification/);
    assert.equal(state.optionalStatus, "failed");
    assert.match(state.optionalError, /SHA-256/);
    assert.equal(env.executionOrder.includes(controlPaths.luck), false);
    const requestsAfterFailure = env.requests.length;
    await assert.rejects(runtime.loadControl("luck"), /Reload the page to retry safely/);
    assert.equal(env.requests.length, requestsAfterFailure);
    const other = await runtime.loadControl("sedate");
    assert.equal(other.loaded, true);
    assert.equal(env.executionOrder.includes(controlPaths.sedate), true);
  } finally {
    stopRuntime(env.sandbox);
  }
});

test("a loaded control is reused from verified cache on the next page load without a download", async () => {
  const caches = createFakeCaches();
  const bundles = makeBundles("control-cache");
  const manifestValue = makeManifest("0.22.0", bundles, makeAssetBytes("control-cache"));
  const firstEnv = createLoaderEnvironment({ manifestValue, bundles, caches });
  try {
    assert.equal((await waitForLoader(firstEnv.sandbox)).status, "ready");
    await firstEnv.sandbox.PuppetClientRuntime.loadControl("position-controller");
  } finally {
    stopRuntime(firstEnv.sandbox);
  }
  const secondEnv = createLoaderEnvironment({ manifestValue, bundles, caches });
  try {
    const state = await waitForLoader(secondEnv.sandbox);
    assert.equal(state.status, "ready", state.error);
    await secondEnv.sandbox.PuppetClientRuntime.loadControl("position-controller");
    assert.equal(secondEnv.requests.some(url => url.includes(controlPaths["position-controller"])), false);
    assert.equal(state.cacheHits, 4);
    assert.equal(state.executed, 4);
  } finally {
    stopRuntime(secondEnv.sandbox);
  }
});

test("branding validates and caches the exact asset before executing, creates a blob URL and loads once", async () => {
  const caches = createFakeCaches();
  const assetBytes = makeAssetBytes("branding");
  const bundles = makeBundles("branding");
  const manifestValue = makeManifest("0.22.0", bundles, assetBytes);
  const env = createLoaderEnvironment({ manifestValue, bundles, assetBytes, enableBlob: true, caches });
  let url;
  try {
    const state = await waitForLoader(env.sandbox);
    assert.equal(state.status, "ready", state.error);
    const runtime = env.sandbox.PuppetClientRuntime;
    const [first, second] = await Promise.all([runtime.loadBranding(), runtime.loadBranding()]);
    assert.equal(first.loaded, true);
    assert.equal(first.path, "dist/Puppet-Client.branding.js");
    assert.equal(first.url, second.url);
    assert.match(first.url, /^blob:asset\//);
    url = first.url;
    assert.equal(state.executed, 4);
    assert.equal(env.requests.filter(item => item === rawBase + "/" + REF + "/" + assetPath).length, 1);
    assert.equal(env.requests.filter(item => item === rawBase + "/" + REF + "/dist/Puppet-Client.branding.js").length, 1);
    assert.equal(env.sandbox.PuppetClientBrandingAsset.asset, "puppetlogo.png");
    assert.equal(env.sandbox.PuppetClientBrandingAsset.path, assetPath);
    assert.equal(env.sandbox.PuppetClientBrandingAsset.mime, "image/png");
    assert.equal(env.sandbox.PuppetClientBrandingAsset.url, url);
    const blob = env.assetBlobs.get(url);
    assert.ok(blob, "asset blob URL must refer to the verified bytes");
    assert.equal(sha256(blob.bytes), sha256(assetBytes));
    const brandingSnapshot = env.executionSnapshots.find(item => item.path === "dist/Puppet-Client.branding.js");
    assert.ok(brandingSnapshot && brandingSnapshot.brandingAsset, "branding asset must be set before branding executes");
    assert.equal(brandingSnapshot.brandingAsset.url, url);
    const before = env.requests.length;
    await runtime.loadBranding();
    assert.equal(env.requests.length, before, "branding is not downloaded or executed again");
    assert.equal(state.executed, 4);
  } finally {
    stopRuntime(env.sandbox);
  }

  const secondEnv = createLoaderEnvironment({ manifestValue, bundles, assetBytes, enableBlob: true, caches });
  try {
    const state = await waitForLoader(secondEnv.sandbox);
    assert.equal(state.status, "ready", state.error);
    const result = await secondEnv.sandbox.PuppetClientRuntime.loadBranding();
    assert.equal(result.loaded, true);
    assert.equal(secondEnv.requests.some(item => item.includes(assetPath)), false, "cached asset is reused across page loads");
    assert.equal(secondEnv.requests.some(item => item.includes("branding")), false, "cached branding bundle is reused");
    assert.equal(state.cacheHits, 5, "three required bundles, the branding bundle and the branding asset come from verified cache");
    const blob = secondEnv.assetBlobs.get(result.url);
    assert.equal(sha256(blob.bytes), sha256(assetBytes), "cached asset bytes were verified before creating the URL");
  } finally {
    stopRuntime(secondEnv.sandbox);
  }
});

test("branding falls back to a PNG data URI when Blob URLs are unavailable", async () => {
  const assetBytes = makeAssetBytes("data-uri");
  const bundles = makeBundles("data-uri");
  const manifestValue = makeManifest("0.22.0", bundles, assetBytes);
  const env = createLoaderEnvironment({ manifestValue, bundles, assetBytes, enableBlob: false });
  try {
    assert.equal((await waitForLoader(env.sandbox)).status, "ready");
    const result = await env.sandbox.PuppetClientRuntime.loadBranding();
    assert.match(result.url, /^data:image\/png;base64,/);
    assert.equal(env.sandbox.PuppetClientBrandingAsset.url, result.url);
    assert.equal(Buffer.from(result.url.split(",")[1], "base64").equals(assetBytes), true);
  } finally {
    stopRuntime(env.sandbox);
  }
});

test("branding asset hash mismatch fails closed before the branding bundle executes", async () => {
  const assetBytes = makeAssetBytes("bad-asset");
  const bundles = makeBundles("bad-asset");
  const manifestValue = makeManifest("0.22.0", bundles, assetBytes, value => {
    value.assets[0].sha256 = "0".repeat(64);
  });
  const env = createLoaderEnvironment({ manifestValue, bundles, assetBytes, enableBlob: true });
  try {
    const state = await waitForLoader(env.sandbox);
    assert.equal(state.status, "ready", state.error);
    await assert.rejects(env.sandbox.PuppetClientRuntime.loadBranding(), /SHA-256 integrity verification/);
    assert.equal(env.executionOrder.includes("dist/Puppet-Client.branding.js"), false);
    assert.equal(state.optionalStatus, "failed");
    assert.match(state.optionalError, /SHA-256/);
    assert.equal(env.sandbox.PuppetClientBrandingAsset, undefined);
    const requestsAfterFailure = env.requests.length;
    await assert.rejects(env.sandbox.PuppetClientRuntime.loadBranding(), /Reload the page to retry safely/);
    assert.equal(env.requests.length, requestsAfterFailure);
  } finally {
    stopRuntime(env.sandbox);
  }
});

test("a temporary branding asset failure is retryable and executes branding once", async () => {
  const assetBytes = makeAssetBytes("retry-asset");
  const bundles = makeBundles("retry-asset");
  const manifestValue = makeManifest("0.22.0", bundles, assetBytes);
  const env = createLoaderEnvironment({ manifestValue, bundles, assetBytes, enableBlob: true });
  try {
    const state = await waitForLoader(env.sandbox);
    assert.equal(state.status, "ready", state.error);
    const runtime = env.sandbox.PuppetClientRuntime;
    env.missingPaths.add(assetPath);
    await assert.rejects(runtime.loadBranding(), /HTTP 404/);
    assert.equal(state.optionalStatus, "idle");
    assert.equal(env.executionOrder.includes("dist/Puppet-Client.branding.js"), false);
    env.missingPaths.delete(assetPath);
    const result = await runtime.loadBranding();
    assert.equal(result.loaded, true);
    assert.equal(state.executed, 4);
    assert.equal(env.executionOrder.filter(item => item === "dist/Puppet-Client.branding.js").length, 1);
    assert.equal(env.sandbox.PuppetClientBrandingAsset.url, result.url);
  } finally {
    stopRuntime(env.sandbox);
  }
});

test("a corrupted cached branding asset is discarded and re-downloaded, never used unverified", async () => {
  const caches = createFakeCaches();
  const assetBytes = makeAssetBytes("tampered-asset");
  const bundles = makeBundles("tampered-asset");
  const manifestValue = makeManifest("0.22.0", bundles, assetBytes);
  const firstEnv = createLoaderEnvironment({ manifestValue, bundles, assetBytes, enableBlob: true, caches });
  try {
    assert.equal((await waitForLoader(firstEnv.sandbox)).status, "ready");
    await firstEnv.sandbox.PuppetClientRuntime.loadBranding();
  } finally {
    stopRuntime(firstEnv.sandbox);
  }
  const assetKey = "https://puppet-client-cache.invalid/sha256/" + sha256(assetBytes);
  caches.seedBytes(cacheName, assetKey, Buffer.from([1, 2, 3, 4]));
  const secondEnv = createLoaderEnvironment({ manifestValue, bundles, assetBytes, enableBlob: true, caches });
  try {
    const state = await waitForLoader(secondEnv.sandbox);
    assert.equal(state.status, "ready", state.error);
    const result = await secondEnv.sandbox.PuppetClientRuntime.loadBranding();
    assert.equal(secondEnv.requests.filter(item => item === rawBase + "/" + REF + "/" + assetPath).length, 1, "corrupt asset cache must be re-fetched");
    assert.equal(sha256(secondEnv.assetBlobs.get(result.url).bytes), sha256(assetBytes));
    assert.equal(state.cacheMisses, 1);
  } finally {
    stopRuntime(secondEnv.sandbox);
  }
});

test("legacy loadOptionalBundles loads branding and every control exactly once and shares concurrent requests", async () => {
  const bundles = makeBundles("all-optional");
  const assetBytes = makeAssetBytes("all-optional");
  const manifestValue = makeManifest("0.22.0", bundles, assetBytes);
  const env = createLoaderEnvironment({ manifestValue, bundles, assetBytes, enableBlob: true });
  try {
    const state = await waitForLoader(env.sandbox);
    assert.equal(state.status, "ready", state.error);
    const runtime = env.sandbox.PuppetClientRuntime;
    const [first, second] = await Promise.all([runtime.loadOptionalBundles(), runtime.loadOptionalBundles()]);
    assert.equal(first.loaded, true);
    assert.equal(second.loaded, true);
    assert.deepEqual([...first.paths].sort(), [...optionalPaths].sort());
    assert.equal(state.executed, 22);
    assert.equal(state.optionalStatus, "loaded");
    for (const optionalPath of optionalPaths) {
      assert.equal(env.requests.filter(url => url === rawBase + "/" + REF + "/" + optionalPath).length, 1, "one request for " + optionalPath);
      assert.equal(env.executionOrder.filter(item => item === optionalPath).length, 1, "one execution for " + optionalPath);
    }
    assert.equal(env.requests.filter(url => url === rawBase + "/" + REF + "/" + assetPath).length, 1);
    const before = env.requests.length;
    const third = await runtime.loadOptionalBundles();
    assert.equal(third.loaded, true);
    assert.equal(env.requests.length, before);
    assert.equal(state.executed, 22);
  } finally {
    stopRuntime(env.sandbox);
  }
});

test("legacy loadOptionalBundles allows retry after a missing control and reports permanent integrity failure", async () => {
  const bundles = makeBundles("optional-missing");
  const assetBytes = makeAssetBytes("optional-missing");
  const manifestValue = makeManifest("0.22.0", bundles, assetBytes);
  const env = createLoaderEnvironment({ manifestValue, bundles, assetBytes, enableBlob: true });
  try {
    const state = await waitForLoader(env.sandbox);
    assert.equal(state.status, "ready", state.error);
    const runtime = env.sandbox.PuppetClientRuntime;
    env.missingPaths.add(controlPaths.type);
    await assert.rejects(runtime.loadOptionalBundles(), /HTTP 404/);
    assert.equal(state.optionalStatus, "idle");
    assert.equal(env.executionOrder.includes(controlPaths.type), false);
    env.missingPaths.delete(controlPaths.type);
    const retried = await runtime.loadOptionalBundles();
    assert.equal(retried.loaded, true);
    assert.equal(state.executed, 22);
    assert.equal(env.executionOrder.filter(item => item === controlPaths.type).length, 1);
    assert.equal(env.executionOrder.filter(item => item === controlPaths.luck).length, 1, "previously loaded controls are not executed twice");
  } finally {
    stopRuntime(env.sandbox);
  }

  const integrityBundles = makeBundles("optional-integrity");
  const integrityAsset = makeAssetBytes("optional-integrity");
  const integrityManifest = makeManifest("0.22.0", integrityBundles, integrityAsset, value => {
    value.bundles[5].sha256 = "0".repeat(64);
  });
  const integrityEnv = createLoaderEnvironment({ manifestValue: integrityManifest, bundles: integrityBundles, assetBytes: integrityAsset, enableBlob: true });
  try {
    const state = await waitForLoader(integrityEnv.sandbox);
    assert.equal(state.status, "ready", state.error);
    await assert.rejects(integrityEnv.sandbox.PuppetClientRuntime.loadOptionalBundles(), /SHA-256 integrity verification/);
    assert.equal(state.optionalStatus, "failed");
    assert.equal(integrityEnv.executionOrder.includes(controlPaths.luck), false);
    const requestsAfterFailure = integrityEnv.requests.length;
    await assert.rejects(integrityEnv.sandbox.PuppetClientRuntime.loadOptionalBundles(), /Reload the page to retry safely/);
    assert.equal(integrityEnv.requests.filter(url => url.includes(controlPaths.luck)).length, 3, "failed hash was retried only by the bounded fetch loop");
    assert.ok(integrityEnv.requests.length >= requestsAfterFailure);
  } finally {
    stopRuntime(integrityEnv.sandbox);
  }
});

test("optional execution failure does not claim loaded or execute twice", async () => {
  const bundles = makeBundles("optional-exec");
  const manifestValue = makeManifest("0.22.0", bundles, makeAssetBytes("optional-exec"));
  const env = createLoaderEnvironment({ manifestValue, bundles, scriptErrorPath: controlPaths.sedate });
  try {
    const state = await waitForLoader(env.sandbox);
    assert.equal(state.status, "ready", state.error);
    await assert.rejects(env.sandbox.PuppetClientRuntime.loadControl("sedate"), /could not execute/);
    assert.equal(state.optionalStatus, "failed");
    assert.equal(env.executionOrder.includes(controlPaths.sedate), false);
    const requestsAfterFailure = env.requests.length;
    await assert.rejects(env.sandbox.PuppetClientRuntime.loadControl("sedate"), /Reload the page to retry safely/);
    assert.equal(env.requests.length, requestsAfterFailure);
    assert.equal(env.executionOrder.includes(controlPaths.sedate), false);
  } finally {
    stopRuntime(env.sandbox);
  }
});
