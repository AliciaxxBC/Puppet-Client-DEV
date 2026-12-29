"use strict";

const path = require("node:path");

const MANIFEST_VERSION = 2;
const CHANNEL = "main";
// Minimum loader that can consume this manifest shape. Keep 0.22.0 while the
// current 18-bundle manifest stays consumable by loader 0.22.0; raise it only
// when an older loader genuinely cannot validate a changed manifest, never for
// ordinary application releases. Loader 0.23.0+ derives optional bundle paths
// and control ids from the validated manifest.
const MIN_LOADER_VERSION = "0.22.0";
const RUNTIME_CONTRACT_VERSION = 1;
const PROTOCOL_VERSION = "PUPPET/1";

// Core bundles are required before any application code starts. Branding and
// every control workspace are optional bundles: the manifest lists and
// hash-verifies them, and the loader fetches each one only when it is needed.
const REQUIRED_BUNDLES = Object.freeze([
  "dist/Puppet-Client.bootstrap.js",
  "dist/Puppet-Client.runtime-1.js",
  "dist/Puppet-Client.runtime-2.js"
]);

const BRANDING_BUNDLE = "dist/Puppet-Client.branding.js";

const CONTROL_BUNDLES = Object.freeze({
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
  "interface-control": "dist/Puppet-Client.control-interface-control.js",
  "perception": "dist/Puppet-Client.control-perception.js",
  "puppet-size": "dist/Puppet-Client.control-puppet-size.js",
  "tarot-cards": "dist/Puppet-Client.control-tarot-cards.js"
});

const ALLOWED_BUNDLES = Object.freeze([
  ...REQUIRED_BUNDLES,
  BRANDING_BUNDLE,
  ...Object.values(CONTROL_BUNDLES)
]);

const OPTIONAL_BUNDLES = Object.freeze([
  BRANDING_BUNDLE,
  ...Object.values(CONTROL_BUNDLES)
]);

const ALLOWED_ASSETS = Object.freeze([
  "dist/puppetlogo.png"
]);

// Asset paths map to files in the repository root. The build copies the exact
// bytes; the loader verifies the manifest byte size and SHA-256.
const ASSETS = Object.freeze({
  "dist/puppetlogo.png": "puppetlogo.png"
});

const BUNDLES = Object.freeze({
  "dist/Puppet-Client.bootstrap.js": Object.freeze([
    "Core/Vendor-Mod-SDK.js",
    "Core/Mod-SDK.js"
  ]),
  "dist/Puppet-Client.runtime-1.js": Object.freeze([
    "Core/Layers.js",
    "Core/Compatibility.js",
    "Core/Contracts.js",
    "Core/Health.js",
    "Core/Activity-Log.js",
    "Core/Control-State.js",
    "Core/Storage.js",
    "Core/Logo.js",
    "Core/Puppeteer-Core.js",
    "Core/Puppet-Core.js",
    "Core/Transport.js",
    "Core/Bond-Engine.js"
  ]),
  "dist/Puppet-Client.runtime-2.js": Object.freeze([
    "Core/Session.js",
    "UI/Tethering-Panel.js",
    "Core/Puppeteer-Features.js",
    "Core/Control-Catalogue.js",
    "Features/Mini-Controls-Shared.js",
    "Features/Mini-Controls-Drag.js",
    "Features/Mini-Controls-UI.js",
    "Features/Mini-Controls.js",
    "UI/Control-Panel.js",
    "Features/Active-Model.js",
    "Features/Active-Actions.js",
    "Features/Active-Sync.js",
    "UI/Active-Panel.js",
    "UI/Logs-Panel.js",
    "Core/Puppet-Features.js",
    "Features/Speech-Rules.js",
    "Features/Text-Overlay-Shared.js",
    "Features/Blindness-Timer.js",
    "Features/Visual-Effects-Shared.js",
    "Features/Visual-Effects-UI.js",
    "Features/Input-Scrambler-Shared.js",
    "Features/Chat-Scrambler-Shared.js",
    "Features/Text-Pulses-Shared.js",
    "Features/Interface-Control-Shared.js",
    "Features/Interface-Control-Marker.js",
    "Features/Executors/Sedate.js",
    "Features/Executors/Speech-Controls.js",
    "Features/Executors/Words.js",
    "Features/Executors/Text-Overlay.js",
    "Features/Executors/Luck.js",
    "Features/Executors/Blindness.js",
    "Features/Executors/Distortion.js",
    "Features/Executors/Tunnel-Vision.js",
    "Features/Executors/Input-Scrambler.js",
    "Features/Executors/Chat-Scrambler.js",
    "Features/Executors/Text-Pulses.js",
    "Features/Executors/Type.js",
    "Features/Orgasm-Controller-Shared.js",
    "Features/Executors/Orgasm-Controller.js",
    "Features/Orgasm-Request-Popup.js",
    "Features/Position-Controller-Shared.js",
    "Features/Position-Transition.js",
    "Features/Executors/Position-Controller.js",
    "Features/Executors/Interface-Control-Leaving.js",
    "Features/Executors/Interface-Control-Wardrobe.js",
    "Features/Executors/Interface-Control-Interaction.js",
    "Features/Executors/Interface-Control.js",
    "Features/Perception-Shared.js",
    "Features/Perception-Clothing.js",
    "Features/Perception-Restraint.js",
    "Features/Perception-Pose.js",
    "Features/Perception-Presentation.js",
    "Features/Perception-Buttons.js",
    "Features/Perception-Indicators.js",
    "Features/Perception-Audio.js",
    "Features/Perception-Chat.js",
    "Features/Executors/Perception.js",
    "Features/Puppet-Size-Shared.js",
    "Features/Puppet-Size-Wardrobe.js",
    "Features/Puppet-Size-BC.js",
    "Features/Executors/Puppet-Size.js",
    "Features/Tarot-Cards-Shared.js",
    "Features/Tarot-Cards-Overlay.js",
    "Features/Executors/Tarot-Cards.js"
  ]),
  "dist/Puppet-Client.branding.js": Object.freeze([
    "Core/Branding.js"
  ]),
  "dist/Puppet-Client.control-speech-controls.js": Object.freeze([
    "Features/Controls/Speech-Controls.js"
  ]),
  "dist/Puppet-Client.control-luck.js": Object.freeze([
    "Features/Controls/Luck.js"
  ]),
  "dist/Puppet-Client.control-sedate.js": Object.freeze([
    "Features/Controls/Sedate.js"
  ]),
  "dist/Puppet-Client.control-blindness.js": Object.freeze([
    "Features/Controls/Blindness.js"
  ]),
  "dist/Puppet-Client.control-distortion.js": Object.freeze([
    "Features/Controls/Distortion.js"
  ]),
  "dist/Puppet-Client.control-tunnel-vision.js": Object.freeze([
    "Features/Controls/Tunnel-Vision.js"
  ]),
  "dist/Puppet-Client.control-input-scrambler.js": Object.freeze([
    "Features/Controls/Input-Scrambler.js"
  ]),
  "dist/Puppet-Client.control-chat-scrambler.js": Object.freeze([
    "Features/Controls/Chat-Scrambler.js"
  ]),
  "dist/Puppet-Client.control-text-pulses.js": Object.freeze([
    "Features/Controls/Text-Pulses.js"
  ]),
  "dist/Puppet-Client.control-type.js": Object.freeze([
    "Features/Controls/Type.js"
  ]),
  "dist/Puppet-Client.control-words.js": Object.freeze([
    "Features/Controls/Words.js"
  ]),
  "dist/Puppet-Client.control-text-overlay.js": Object.freeze([
    "Features/Controls/Text-Overlay.js"
  ]),
  "dist/Puppet-Client.control-orgasm-controller.js": Object.freeze([
    "Features/Controls/Orgasm-Controller.js"
  ]),
  "dist/Puppet-Client.control-position-controller.js": Object.freeze([
    "Features/Position-Icons.js",
    "Features/Controls/Position-Controller.js"
  ]),
  "dist/Puppet-Client.control-interface-control.js": Object.freeze([
    "Features/Controls/Interface-Control.js"
  ]),
  "dist/Puppet-Client.control-perception.js": Object.freeze([
    "Features/Controls/Perception.js"
  ]),
  "dist/Puppet-Client.control-puppet-size.js": Object.freeze([
    "Features/Controls/Puppet-Size.js"
  ]),
  "dist/Puppet-Client.control-tarot-cards.js": Object.freeze([
    "Features/Controls/Tarot-Cards.js"
  ])
});

function validateSourcePath(modulePath) {
  if (typeof modulePath !== "string" || !modulePath) {
    return "Source module path must be a non-empty string.";
  }
  const normalized = modulePath.replace(/\\/g, "/");
  if (normalized.startsWith("/") || normalized.includes("..") ||
      path.posix.normalize(normalized) !== normalized) {
    return "Unsafe source module path: " + modulePath;
  }
  if (!/\.(js)$/.test(normalized)) {
    return "Source module must be a .js file: " + modulePath;
  }
  return null;
}

function validateAssetPath(assetPath) {
  if (typeof assetPath !== "string" || !assetPath) {
    return "Asset path must be a non-empty string.";
  }
  const normalized = assetPath.replace(/\\/g, "/");
  if (normalized.startsWith("/") || normalized.includes("..") ||
      path.posix.normalize(normalized) !== normalized) {
    return "Unsafe asset path: " + assetPath;
  }
  if (!/^dist\/[A-Za-z0-9._-]+\.(png|webp|svg|jpg|jpeg)$/.test(normalized)) {
    return "Asset must be a safe image file under dist/: " + assetPath;
  }
  return null;
}

function validateBuildConfig(config = {}) {
  const errors = [];
  const bundles = config.bundles || BUNDLES;
  const allowed = config.allowedBundles || ALLOWED_BUNDLES;
  const optional = config.optionalBundles || OPTIONAL_BUNDLES;
  const required = config.requiredBundles || REQUIRED_BUNDLES;
  const branding = config.brandingBundle || BRANDING_BUNDLE;
  const controlBundles = config.controlBundles || CONTROL_BUNDLES;
  const allowedAssets = config.allowedAssets || ALLOWED_ASSETS;
  const assets = config.assets || ASSETS;
  const bundlePaths = Object.keys(bundles);

  if (!Array.isArray(allowed) || !allowed.length) {
    errors.push("The allowed bundle list must be a non-empty array.");
  } else {
    if (new Set(allowed).size !== allowed.length) {
      errors.push("The allowed bundle list contains duplicates.");
    }
    for (const bundlePath of allowed) {
      if (!bundles[bundlePath]) errors.push("Denied bundle is missing from the build: " + bundlePath);
    }
    if (new Set(optional).size !== optional.length) {
      errors.push("The optional bundle list contains duplicates.");
    }
    for (const bundlePath of optional) {
      if (!allowed.includes(bundlePath)) errors.push("Optional bundle is not allowed: " + bundlePath);
      if (!bundles[bundlePath]) errors.push("Optional bundle is missing from the build: " + bundlePath);
    }
    if (new Set(required).size !== required.length) {
      errors.push("The required bundle list contains duplicates.");
    }
    for (const bundlePath of required) {
      if (!allowed.includes(bundlePath)) errors.push("Required bundle is not allowed: " + bundlePath);
      if (optional.includes(bundlePath)) errors.push("Required bundle cannot be optional: " + bundlePath);
    }
    for (const bundlePath of allowed) {
      if (!required.includes(bundlePath) && !optional.includes(bundlePath)) {
        errors.push("Allowed bundle must be required or optional: " + bundlePath);
      }
    }
    if (!optional.includes(branding)) errors.push("Branding bundle must be optional: " + branding);
    if (!required.includes(allowed[0])) errors.push("The bootstrap bundle must be required.");
    const seenControlBundles = new Set();
    for (const [controlId, bundlePath] of Object.entries(controlBundles)) {
      if (!/^[a-z0-9][a-z0-9-]*$/.test(controlId)) {
        errors.push("Control bundle id is invalid: " + controlId);
      }
      if (!allowed.includes(bundlePath)) errors.push("Control bundle is not allowed: " + bundlePath);
      if (!optional.includes(bundlePath)) errors.push("Control bundle must be optional: " + bundlePath);
      if (!bundles[bundlePath]) errors.push("Control bundle is missing from the build: " + bundlePath);
      if (seenControlBundles.has(bundlePath)) errors.push("Control bundle is assigned more than once: " + bundlePath);
      seenControlBundles.add(bundlePath);
    }
  }

  if (!Array.isArray(allowedAssets) || !allowedAssets.length) {
    errors.push("The allowed asset list must be a non-empty array.");
  } else {
    if (new Set(allowedAssets).size !== allowedAssets.length) {
      errors.push("The allowed asset list contains duplicates.");
    }
    for (const assetPath of allowedAssets) {
      const assetError = validateAssetPath(assetPath);
      if (assetError) errors.push(assetError);
      if (!assets || typeof assets[assetPath] !== "string" || !assets[assetPath]) {
        errors.push("Allowed asset is missing from the build: " + assetPath);
        continue;
      }
      const sourceError = validateAssetPath(assets[assetPath].startsWith("dist/") ? assets[assetPath] : "dist/" + assets[assetPath]);
      if (sourceError) errors.push("Unsafe source asset path: " + assets[assetPath]);
    }
    for (const [assetPath, sourcePath] of Object.entries(assets || {})) {
      if (!allowedAssets.includes(assetPath)) {
        errors.push("Asset is not in the loader allow-list: " + assetPath);
      }
      const pathError = validateAssetPath(sourcePath.startsWith("dist/") ? sourcePath : "dist/" + sourcePath);
      if (pathError) errors.push(pathError);
    }
  }

  for (const bundlePath of bundlePaths) {
    if (!allowed.includes(bundlePath)) {
      errors.push("Bundle is not in the loader allow-list: " + bundlePath);
    }
    const modules = bundles[bundlePath];
    if (!Array.isArray(modules) || !modules.length) {
      errors.push("Bundle has no source modules: " + bundlePath);
      continue;
    }
    const seen = new Set();
    for (const modulePath of modules) {
      const pathError = validateSourcePath(modulePath);
      if (pathError) {
        errors.push(bundlePath + ": " + pathError);
        continue;
      }
      if (seen.has(modulePath)) {
        errors.push("Duplicate source module in " + bundlePath + ": " + modulePath);
      }
      seen.add(modulePath);
    }
  }
  if (errors.length) {
    const error = new Error("Invalid Puppet Client build configuration:\n- " + errors.join("\n- "));
    error.code = "INVALID_BUILD_CONFIG";
    error.errors = errors;
    throw error;
  }
  return { ok: true, bundlePaths: [...allowed] };
}

function validateManifest(manifest, packageVersion) {
  const errors = [];
  if (!manifest || typeof manifest !== "object" || Array.isArray(manifest)) {
    errors.push("Manifest must be an object.");
  } else {
    const allowedManifestKeys = [
      "manifestVersion", "channel", "version", "buildId", "minLoaderVersion",
      "runtimeContract", "protocolVersion", "bundles", "assets"
    ];
    for (const key of Object.keys(manifest)) {
      if (!allowedManifestKeys.includes(key)) errors.push("Manifest contains an unexpected field: " + key + ".");
    }
    if (manifest.manifestVersion !== MANIFEST_VERSION) errors.push("Manifest format version mismatch.");
    if (manifest.channel !== CHANNEL) errors.push("Manifest channel mismatch.");
    if (manifest.version !== packageVersion) errors.push("Manifest version does not match package.json.");
    if (manifest.minLoaderVersion !== MIN_LOADER_VERSION) errors.push("Manifest minimum loader version mismatch.");
    if (manifest.runtimeContract !== RUNTIME_CONTRACT_VERSION) errors.push("Manifest runtime contract mismatch.");
    if (manifest.protocolVersion !== PROTOCOL_VERSION) errors.push("Manifest protocol version mismatch.");
    if (!/^[0-9a-f]{16}$/.test(String(manifest.buildId || ""))) errors.push("Manifest build ID is invalid.");
    if (!Array.isArray(manifest.bundles)) {
      errors.push("Manifest bundles must be an array.");
    } else {
      if (manifest.bundles.length !== ALLOWED_BUNDLES.length) errors.push("Manifest bundle count mismatch.");
      manifest.bundles.forEach((entry, index) => {
        if (!entry || typeof entry !== "object" || Array.isArray(entry)) {
          errors.push("Manifest bundle entry is invalid at position " + (index + 1) + ".");
          return;
        }
        for (const key of Object.keys(entry)) {
          if (!["order", "path", "bytes", "sha256"].includes(key)) {
            errors.push("Manifest bundle " + String(entry.path) + " contains an unexpected field: " + key + ".");
          }
        }
        if (entry.path !== ALLOWED_BUNDLES[index]) errors.push("Manifest bundle order mismatch at position " + (index + 1) + ".");
        if (entry.order !== index + 1) errors.push("Manifest order field mismatch for " + entry.path + ".");
        if (!Number.isInteger(entry.bytes) || entry.bytes <= 0) errors.push("Manifest byte size invalid for " + entry.path + ".");
        if (!/^[0-9a-f]{64}$/.test(String(entry.sha256 || ""))) errors.push("Manifest hash invalid for " + entry.path + ".");
      });
    }
    if (!Array.isArray(manifest.assets)) {
      errors.push("Manifest assets must be an array.");
    } else {
      if (manifest.assets.length !== ALLOWED_ASSETS.length) errors.push("Manifest asset count mismatch.");
      manifest.assets.forEach((entry, index) => {
        if (!entry || typeof entry !== "object" || Array.isArray(entry)) {
          errors.push("Manifest asset entry is invalid at position " + (index + 1) + ".");
          return;
        }
        for (const key of Object.keys(entry)) {
          if (!["path", "bytes", "sha256"].includes(key)) {
            errors.push("Manifest asset " + String(entry.path) + " contains an unexpected field: " + key + ".");
          }
        }
        if (entry.path !== ALLOWED_ASSETS[index]) errors.push("Manifest asset order mismatch at position " + (index + 1) + ".");
        if (!Number.isInteger(entry.bytes) || entry.bytes <= 0) errors.push("Manifest asset byte size invalid for " + entry.path + ".");
        if (!/^[0-9a-f]{64}$/.test(String(entry.sha256 || ""))) errors.push("Manifest asset hash invalid for " + entry.path + ".");
      });
    }
  }
  if (errors.length) {
    const error = new Error("Generated manifest is inconsistent:\n- " + errors.join("\n- "));
    error.code = "INVALID_MANIFEST";
    error.errors = errors;
    throw error;
  }
  return true;
}

module.exports = Object.freeze({
  MANIFEST_VERSION,
  CHANNEL,
  MIN_LOADER_VERSION,
  RUNTIME_CONTRACT_VERSION,
  PROTOCOL_VERSION,
  REQUIRED_BUNDLES,
  BRANDING_BUNDLE,
  CONTROL_BUNDLES,
  ALLOWED_BUNDLES,
  OPTIONAL_BUNDLES,
  ALLOWED_ASSETS,
  ASSETS,
  BUNDLES,
  validateSourcePath,
  validateAssetPath,
  validateBuildConfig,
  validateManifest
});
