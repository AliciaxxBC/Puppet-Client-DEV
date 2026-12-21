"use strict";

const fs = require("node:fs/promises");
const path = require("node:path");
const crypto = require("node:crypto");
const config = require("./build-config.js");
const { optimiseBundle } = require("./optimise.js");

const ROOT = path.resolve(__dirname, "..");
const EXPECTED_DIST_FILES = new Set([
  "manifest.json",
  ...config.ALLOWED_BUNDLES.map(bundlePath => path.basename(bundlePath)),
  ...config.ALLOWED_ASSETS.map(assetPath => path.basename(assetPath))
]);

function sha256(buffer) {
  return crypto.createHash("sha256").update(buffer).digest("hex");
}

function normalizeLineEndings(text) {
  return text.replace(/\r\n/g, "\n").replace(/\r/g, "\n");
}

async function assertNoStaleBundles() {
  const distDirectory = path.join(ROOT, "dist");
  let entries;
  try {
    entries = await fs.readdir(distDirectory);
  } catch (error) {
    if (error && error.code === "ENOENT") return;
    throw error;
  }
  const stale = entries.filter(name => !EXPECTED_DIST_FILES.has(name));
  if (stale.length) {
    throw new Error("Unexpected stale file(s) in dist/: " + stale.join(", ") +
      ". Remove them before building so no old bundle can be mistaken for a release.");
  }
}

async function writeAtomic(destination, content) {
  const temporary = destination + ".tmp-" + process.pid;
  try {
    await fs.writeFile(temporary, content);
    await fs.rename(temporary, destination);
  } catch (error) {
    try { await fs.unlink(temporary); } catch {}
    throw error;
  }
}

async function build() {
  config.validateBuildConfig();
  await assertNoStaleBundles();

  const packageJson = JSON.parse(
    await fs.readFile(path.join(ROOT, "package.json"), "utf8")
  );
  if (typeof packageJson.version !== "string" || !/^\d+\.\d+\.\d+$/.test(packageJson.version)) {
    throw new Error("package.json must contain a valid semantic version.");
  }

  const manifestBundles = [];
  let order = 0;

  for (const output of config.ALLOWED_BUNDLES) {
    const modules = config.BUNDLES[output];
    const parts = [];
    for (const modulePath of modules) {
      let raw;
      try {
        raw = await fs.readFile(path.join(ROOT, modulePath), "utf8");
      } catch (error) {
        throw new Error("Required source module is missing or unreadable: " + modulePath + " (" + error.message + ")");
      }
      parts.push("\n" + normalizeLineEndings(raw).trimEnd() + "\n");
    }
    const source = parts.join("");
    let content = await optimiseBundle(source);
    content = normalizeLineEndings(String(content || "")).trimEnd();
    if (!/\(\s*\(\s*\)\s*=>/.test(content)) {
      throw new Error("Optimised bundle does not contain the expected IIFE module wrapper: " + output);
    }
    // A compact banner identifies the generated bundle and its source modules
    // without reintroducing source content or hash-relevant whitespace.
    const banner = "/*! Puppet Client bundle " + output + " | modules: " + modules.join(", ") +
      " | generated file, do not edit */\n";
    content = banner + content + "\n";
    const bytes = Buffer.from(content, "utf8");
    if (!bytes.length) {
      throw new Error("Generated bundle is empty: " + output);
    }
    const destination = path.join(ROOT, output);
    await fs.mkdir(path.dirname(destination), { recursive: true });
    await writeAtomic(destination, bytes);
    order += 1;
    manifestBundles.push({
      order,
      path: output,
      bytes: bytes.length,
      sha256: sha256(bytes)
    });
    process.stdout.write(
      `Built ${output} from ${modules.length} source module(s), minified to ${bytes.length} bytes.\n`
    );
  }

  const manifestAssets = [];
  for (const assetPath of config.ALLOWED_ASSETS) {
    const sourcePath = config.ASSETS[assetPath];
    let sourceBytes;
    try {
      sourceBytes = await fs.readFile(path.join(ROOT, sourcePath));
    } catch (error) {
      throw new Error("Required asset is missing or unreadable: " + sourcePath + " (" + error.message + ")");
    }
    const destination = path.join(ROOT, assetPath);
    await fs.mkdir(path.dirname(destination), { recursive: true });
    await writeAtomic(destination, sourceBytes);
    manifestAssets.push({
      path: assetPath,
      bytes: sourceBytes.length,
      sha256: sha256(sourceBytes)
    });
    process.stdout.write(`Copied asset ${assetPath} (${sourceBytes.length} bytes).\n`);
  }

  const buildInput = [
    ...manifestBundles.map(item => `${item.path}:${item.sha256}`),
    ...manifestAssets.map(item => `asset:${item.path}:${item.sha256}`)
  ].join("\n");
  const buildId = sha256(Buffer.from(buildInput, "utf8")).slice(0, 16);
  const manifest = {
    manifestVersion: config.MANIFEST_VERSION,
    channel: config.CHANNEL,
    version: packageJson.version,
    buildId,
    minLoaderVersion: config.MIN_LOADER_VERSION,
    runtimeContract: config.RUNTIME_CONTRACT_VERSION,
    protocolVersion: config.PROTOCOL_VERSION,
    bundles: manifestBundles,
    assets: manifestAssets
  };
  config.validateManifest(manifest, packageJson.version);
  const manifestPath = path.join(ROOT, "dist/manifest.json");
  await writeAtomic(
    manifestPath,
    JSON.stringify(manifest, null, 2) + "\n"
  );
  process.stdout.write(
    `Built dist/manifest.json for version ${manifest.version} (build ${manifest.buildId}).\n`
  );
}

if (require.main === module) {
  build().catch(error => {
    process.stderr.write(`Puppet Client bundle build failed: ${error.stack || error}\n`);
    process.exitCode = 1;
  });
}

module.exports = { build };
