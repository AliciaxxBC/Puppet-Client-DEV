"use strict";

/* Builds the standalone Echo Puppet Size Compat userscript from
 * Echo-Compat/src/*.js. This is a separate distribution from Puppet Client's
 * dist bundles and does not touch dist/ or dist/manifest.json.
 */
const fs = require("node:fs/promises");
const path = require("node:path");
const { optimiseBundle } = require("./optimise.js");

const ROOT = path.resolve(__dirname, "..");
const OUTPUT = "Echo-Compat/Echo-Puppet-Size-Compat.user.js";
const VERSION = "1.0.0";
const MODULES = [
  "Echo-Compat/src/shared.js",
  "Echo-Compat/src/compat.js",
  "Echo-Compat/src/assets.js",
  "Echo-Compat/src/height.js",
  "Echo-Compat/src/main.js"
];

const HEADER = [
  "// ==UserScript==",
  "// @name         Echo Puppet Size Compat",
  "// @namespace    https://github.com/AliciaxxBC/Puppet-Client-DEV",
  "// @description  Shows extended Puppet Size heights for Echo Clothing Ext users without Puppet Client.",
  "// @version      " + VERSION,
  "// @include      /^https:\\/\\/(?:[a-z0-9-]+\\.)*(?:bondageprojects\\.elementfx\\.com|bondage-europe\\.com|bondageeurope\\.com|bondageprojects\\.com|bondage-asia\\.com)(?:\\/.*)?$/",
  "// @exclude      *://*/changelog.html*",
  "// @run-at       document-end",
  "// @inject-into  page",
  "// @author       AliciaxxBC",
  "// @noframes",
  "// @grant        none",
  "// @homepageURL  https://github.com/AliciaxxBC/Puppet-Client-DEV",
  "// @downloadURL  https://raw.githubusercontent.com/AliciaxxBC/Puppet-Client-DEV/main/" + OUTPUT,
  "// @updateURL    https://raw.githubusercontent.com/AliciaxxBC/Puppet-Client-DEV/main/" + OUTPUT,
  "// ==/UserScript==",
  ""
].join("\n");

function normalizeLineEndings(text) {
  return text.replace(/\r\n/g, "\n").replace(/\r/g, "\n");
}

async function writeAtomic(destination, content) {
  const temporary = destination + ".tmp-" + process.pid;
  try {
    await fs.writeFile(temporary, content);
    await fs.rename(temporary, destination);
  } catch (error) {
    try { await fs.unlink(temporary); } catch (caught) { /* ignore */ }
    throw error;
  }
}

async function build() {
  const parts = [];
  for (const modulePath of MODULES) {
    let raw;
    try {
      raw = await fs.readFile(path.join(ROOT, modulePath), "utf8");
    } catch (error) {
      throw new Error("Required Echo compat module is missing or unreadable: " + modulePath +
        " (" + error.message + ")");
    }
    parts.push("\n" + normalizeLineEndings(raw).trimEnd() + "\n");
  }
  const source = parts.join("");
  if (source.includes("__COMPAT_BUILD_PLACEHOLDER__")) {
    throw new Error("Echo compat source contains an unresolved placeholder.");
  }
  const versionLiterals = [
    /const VERSION\s*=\s*"(\d+\.\d+\.\d+)"/.exec(source),
    /version:\s*"(\d+\.\d+\.\d+)"/.exec(source)
  ].filter(Boolean).map(match => match[1]);
  for (const version of versionLiterals) {
    if (version !== VERSION) {
      throw new Error("Echo compat source version " + version + " does not match userscript version " + VERSION + ".");
    }
  }
  const minified = normalizeLineEndings(String((await optimiseBundle(source, {
    sourcefile: "Echo-Puppet-Size-Compat.js",
    target: "es2020"
  })) || "")).trimEnd();
  if (!minified) throw new Error("Echo compat minification produced empty output.");
  const banner = "/*! Echo Puppet Size Compat " + VERSION + " | modules: " +
    MODULES.map(item => item.replace("Echo-Compat/src/", "")).join(", ") +
    " | generated file, do not edit */\n";
  const content = HEADER + banner + minified + "\n";
  const bytes = Buffer.from(content, "utf8");
  const destination = path.join(ROOT, OUTPUT);
  await fs.mkdir(path.dirname(destination), { recursive: true });
  await writeAtomic(destination, bytes);
  process.stdout.write("Built " + OUTPUT + " from " + MODULES.length + " module(s), " +
    bytes.length + " bytes.\n");
  return { output: OUTPUT, bytes: bytes.length };
}

if (require.main === module) {
  build().catch(error => {
    process.stderr.write("Echo Puppet Size Compat build failed: " + (error.stack || error) + "\n");
    process.exitCode = 1;
  });
}

module.exports = { build, OUTPUT, VERSION, MODULES };
