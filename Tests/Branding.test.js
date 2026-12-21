"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const root = path.resolve(__dirname, "..");
const brandingSource = fs.readFileSync(path.join(root, "Core/Branding.js"), "utf8");
const logoSource = fs.readFileSync(path.join(root, "Core/Logo.js"), "utf8");

function runBranding(window) {
  const warnings = [];
  const infos = [];
  const console = {
    warn: (...args) => warnings.push(args.join(" ")),
    info: (...args) => infos.push(args.join(" ")),
    log() {},
    error() {}
  };
  const context = vm.createContext({ window, console });
  vm.runInContext(brandingSource, context, { filename: "Core/Branding.js" });
  return { window, warnings, infos };
}

test("Branding runtime stays small and contains no embedded PNG data URI", () => {
  assert.ok(Buffer.byteLength(brandingSource, "utf8") < 5000,
    "Branding runtime must stay small after externalising the PNG asset");
  assert.equal(brandingSource.includes("iVBORw0KGgo"), false,
    "Branding runtime must not embed PNG bytes");
  assert.doesNotMatch(brandingSource, /data:image\/png;base64,[A-Za-z0-9+/=]{100,}/,
    "Branding runtime must not embed a base64 image payload");
  assert.equal(logoSource.includes("data:image/png;base64,"), true,
    "the eager 96x96 early logo keeps its local data URI");
});

test("the exact supplied branding artwork remains a real root PNG asset", () => {
  const pngPath = path.join(root, "puppetlogo.png");
  assert.equal(fs.existsSync(pngPath), true, "root puppetlogo.png must exist");
  const bytes = fs.readFileSync(pngPath);
  assert.ok(bytes.length > 100000, "full branding PNG remains substantial");
  assert.deepEqual([...bytes.subarray(0, 8)], [137, 80, 78, 71, 13, 10, 26, 10],
    "root branding asset keeps the PNG signature");
});

test("Branding installs the verified asset URL and upgrades existing images once", () => {
  const url = "blob:https://bondageprojects.elementfx.com/8f4d8a1e-2f7c-4a11-b7f8-8f3f7e6c1a2b";
  const images = [{ src: "data:image/png;base64,eager", hidden: true }];
  let applies = 0;
  const window = {
    PuppetClientBrandingAsset: Object.freeze({
      asset: "puppetlogo.png",
      path: "dist/puppetlogo.png",
      mime: "image/png",
      url
    }),
    PuppetClientApplyBranding() {
      applies += 1;
      for (const image of images) {
        image.src = url;
        image.hidden = false;
      }
    }
  };
  const result = runBranding(window);
  assert.equal(applies, 1);
  assert.deepEqual(result.warnings, []);
  assert.equal(Object.isFrozen(window.PuppetClientBranding), true);
  assert.equal(window.PuppetClientBranding.asset, "puppetlogo.png");
  assert.equal(window.PuppetClientBranding.url, url);
  assert.equal(window.PuppetClientBranding.dataUri, url,
    "dataUri stays as a compatibility alias for the verified local URL");
  assert.deepEqual(images, [{ src: url, hidden: false }],
    "the existing logo image upgrades without adding elements");
});

test("Branding re-execution is idempotent and does not duplicate images", () => {
  const url = "blob:https://bondageprojects.elementfx.com/verified-logo";
  const images = [{ src: "data:image/png;base64,eager", hidden: true }];
  const window = {
    PuppetClientBrandingAsset: Object.freeze({ asset: "puppetlogo.png", url }),
    PuppetClientApplyBranding() {
      for (const image of images) {
        image.src = url;
        image.hidden = false;
      }
    }
  };
  runBranding(window);
  const first = window.PuppetClientBranding;
  runBranding(window);
  assert.equal(window.PuppetClientBranding, first);
  assert.equal(images.length, 1, "no duplicate logo images are created");
  assert.equal(images[0].src, url);
  assert.equal(images[0].hidden, false);
});

test("Branding accepts a legacy verified PNG data URI", () => {
  const dataUri = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M/wHwAF/gL+X8p7WQAAAABJRU5ErkJggg==";
  const window = {
    PuppetClientBrandingAsset: Object.freeze({ asset: "puppetlogo.png", url: dataUri })
  };
  const result = runBranding(window);
  assert.equal(window.PuppetClientBranding.url, dataUri);
  assert.equal(window.PuppetClientBranding.dataUri, dataUri);
  assert.deepEqual(result.warnings, []);
});

test("Branding fails safe when the verified asset is missing or invalid", () => {
  const cases = [
    undefined,
    null,
    {},
    { asset: "other.png", url: "blob:https://example.invalid/x" },
    { asset: "puppetlogo.png", url: "" },
    { asset: "puppetlogo.png", url: "javascript:alert(1)" },
    { asset: "puppetlogo.png", url: "data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=" }
  ];
  for (const asset of cases) {
    let applies = 0;
    const window = {
      PuppetClientBrandingAsset: asset,
      PuppetClientApplyBranding() { applies += 1; }
    };
    const result = runBranding(window);
    assert.equal(window.PuppetClientBranding, undefined, "no branding is installed");
    assert.equal(applies, 0, "existing images are not changed");
    assert.equal(result.warnings.length, 1, "the fallback is reported");
  }
});

test("Branding does not throw when the logo upgrade hook is absent or fails", () => {
  const url = "blob:https://bondageprojects.elementfx.com/verified-logo";
  const noHook = runBranding({
    PuppetClientBrandingAsset: Object.freeze({ asset: "puppetlogo.png", url })
  });
  assert.equal(noHook.window.PuppetClientBranding.url, url);
  const throwing = runBranding({
    PuppetClientBrandingAsset: Object.freeze({ asset: "puppetlogo.png", url }),
    PuppetClientApplyBranding() { throw new Error("dom unavailable"); }
  });
  assert.equal(throwing.window.PuppetClientBranding.url, url);
});
