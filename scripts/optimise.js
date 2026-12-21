"use strict";

/* Production JavaScript optimisation for generated Puppet Client bundles.
 * The source modules are plain IIFE browser scripts. esbuild minifies each
 * concatenated bundle without bundling, so module order and global contracts
 * stay exactly the same while whitespace, comments and local names shrink.
 */
const esbuild = require("esbuild");

async function optimiseBundle(source, options = {}) {
  if (typeof source !== "string") {
    throw new TypeError("optimiseBundle requires a source string.");
  }
  const result = await esbuild.transform(source, {
    loader: "js",
    target: options.target || "es2020",
    minifyWhitespace: true,
    minifyIdentifiers: true,
    minifySyntax: true,
    legalComments: "none",
    charset: "utf8",
    sourcefile: options.sourcefile || "Puppet-Client.bundle.js",
    logLevel: "silent"
  });
  if (!result || typeof result.code !== "string" || !result.code.trim()) {
    throw new Error("Bundle minification produced empty output.");
  }
  return result.code;
}

module.exports = { optimiseBundle };
