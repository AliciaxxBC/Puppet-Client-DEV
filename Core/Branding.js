/* Puppet Client branding runtime.
 * The verified loader downloads the exact supplied puppetlogo.png asset,
 * checks its bytes and SHA-256, and exposes a local object URL as
 * window.PuppetClientBrandingAsset. This small module only installs that URL
 * and upgrades the existing logo images, so no PNG bytes live in JavaScript.
 */
(() => {
  "use strict";
  const ROOT = typeof window !== "undefined" ? window : globalThis;
  const asset = ROOT.PuppetClientBrandingAsset;
  const url = asset && typeof asset === "object" ? asset.url : "";
  const valid = Boolean(
    asset &&
    asset.asset === "puppetlogo.png" &&
    typeof url === "string" &&
    url.length > 0 &&
    (url.startsWith("blob:") || /^data:image\/png;base64,[A-Za-z0-9+/=]+$/.test(url))
  );
  if (!valid) {
    console.warn("[Puppet Client Branding] Verified branding asset is unavailable; keeping the early logo.");
    return;
  }
  const existing = ROOT.PuppetClientBranding;
  if (!(existing && existing.asset === "puppetlogo.png" && existing.url === url)) {
    ROOT.PuppetClientBranding = Object.freeze({
      asset: "puppetlogo.png",
      url,
      dataUri: url
    });
  }
  if (typeof ROOT.PuppetClientApplyBranding === "function") {
    try { ROOT.PuppetClientApplyBranding(); } catch {}
  }
  console.info("[Puppet Client Branding] Branding asset ready.");
})();
