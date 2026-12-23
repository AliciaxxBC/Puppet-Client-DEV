/* Puppet Client Interface Control — shared blocked-button marker helper.
 * Owns one scoped <style> node and one data-attribute tag on a single
 * chat-room top-menu button for the Leaving and Wardrobe controllers. Loading
 * this module has no side effects; create() does no work and touches no DOM
 * until ensureStyle(), sync() or release() is called. Original Bondage Club
 * classes, inline styles and attributes on the button are never changed.
 *
 * Visual language: deep, rich translucent raspberry-magenta glass with deeper
 * aubergine-purple undertones over the button's original background. Stacked
 * inset box-shadows tint the original background and keep its gradients,
 * textures, icons, text, shape and dimensions intact. Static CSS only: no
 * animations, transitions, filters, timers, observers, listeners, polling or
 * network calls.
 *
 * create(options):
 * - variant: "leaving" | "wardrobe" selects the shared Puppet Client blocked
 *   treatment built by this module. styleText is ignored when variant is set.
 * - styleText: legacy fallback used only when no valid variant is supplied.
 */
(() => {
  "use strict";

  const ROOT = typeof window !== "undefined" ? window : globalThis;

  // All colours are deep translucent raspberry, magenta or aubergine-purple
  // (never red, green or orange). Stacked 999px inset shadows tint the original
  // background; the 1px rich raspberry-pink inset ring and soft glow give the
  // blocked edge without changing size.
  const VARIANTS = Object.freeze({
    leaving: Object.freeze({
      glass: "rgba(212, 10, 104, 0.21)",
      shade: "rgba(112, 26, 184, 0.13)",
      edge: "rgba(238, 56, 152, 0.86)",
      glow: "rgba(196, 10, 112, 0.37)",
      hoverGlass: "rgba(224, 14, 120, 0.27)",
      hoverShade: "rgba(118, 30, 192, 0.18)",
      hoverEdge: "rgba(248, 78, 166, 0.92)",
      hoverGlow: "rgba(212, 14, 124, 0.44)"
    }),
    wardrobe: Object.freeze({
      glass: "rgba(204, 10, 122, 0.20)",
      shade: "rgba(132, 20, 184, 0.17)",
      edge: "rgba(236, 50, 164, 0.85)",
      glow: "rgba(188, 12, 128, 0.37)",
      hoverGlass: "rgba(218, 14, 132, 0.26)",
      hoverShade: "rgba(138, 24, 192, 0.22)",
      hoverEdge: "rgba(246, 68, 176, 0.92)",
      hoverGlow: "rgba(206, 18, 144, 0.44)"
    })
  });

  const SAFE_TOKEN = /^[A-Za-z0-9_-]+$/;

  function shadow(glass, shade, edge, glow, blur) {
    return "inset 0 0 0 999px " + glass +
      ",inset 0 0 0 999px " + shade +
      ",inset 0 0 0 1px " + edge +
      ",0 0 " + blur + "px " + glow + "!important";
  }

  function buildVariantStyle(buttonId, attribute, variant) {
    const palette = VARIANTS[variant];
    if (!palette) return "";
    if (!SAFE_TOKEN.test(buttonId) || !SAFE_TOKEN.test(attribute)) return "";
    const target = "#" + buttonId + "[" + attribute + '="true"]';
    return [
      target + "{box-shadow:" + shadow(palette.glass, palette.shade, palette.edge, palette.glow, 10) + "}",
      target + ":hover{box-shadow:" + shadow(palette.hoverGlass, palette.hoverShade, palette.hoverEdge, palette.hoverGlow, 14) + "}"
    ].join("");
  }

  function getDocument() {
    try {
      if (ROOT.document) return ROOT.document;
    } catch {}
    try {
      return typeof document !== "undefined" ? document : null;
    } catch {
      return null;
    }
  }

  function create(options) {
    const opts = options && typeof options === "object" ? options : {};
    const styleId = String(opts.styleId || "");
    const buttonId = String(opts.buttonId || "");
    const attribute = String(opts.attribute || "data-pc-interface-blocked");
    const styleFlag = opts.styleFlag ? String(opts.styleFlag) : "";
    const requestedVariant = typeof opts.variant === "string" ? opts.variant : "";
    const styleText = Object.prototype.hasOwnProperty.call(VARIANTS, requestedVariant)
      ? buildVariantStyle(buttonId, attribute, requestedVariant)
      : String(opts.styleText || "");
    let styleNode = null;
    let taggedButton = null;

    function ensureStyle() {
      const doc = getDocument();
      if (!doc || typeof doc.createElement !== "function") return;
      if (styleNode && styleNode.parentNode) {
        if ((styleNode.textContent || "") !== styleText) styleNode.textContent = styleText;
        return;
      }
      let existing = null;
      try {
        existing = typeof doc.getElementById === "function" ? doc.getElementById(styleId) : null;
      } catch {
        existing = null;
      }
      if (existing && existing.parentNode) {
        styleNode = existing;
        if ((styleNode.textContent || "") !== styleText) styleNode.textContent = styleText;
        return;
      }
      let style = existing;
      if (!style) {
        try {
          style = doc.createElement("style");
        } catch {
          style = null;
        }
      }
      if (!style) return;
      try { style.id = styleId; } catch {}
      if (styleFlag) {
        try { style.setAttribute(styleFlag, "true"); } catch {}
      }
      style.textContent = styleText;
      const host = doc.head || doc.body || doc.documentElement || null;
      if (host && typeof host.appendChild === "function") host.appendChild(style);
      styleNode = style;
    }

    function removeStyle() {
      const doc = getDocument();
      let current = null;
      if (doc && typeof doc.getElementById === "function") {
        try { current = doc.getElementById(styleId); } catch { current = null; }
      }
      for (const node of [styleNode, current]) {
        if (!node) continue;
        try {
          if (typeof node.remove === "function") node.remove();
          else if (node.parentNode && typeof node.parentNode.removeChild === "function") {
            node.parentNode.removeChild(node);
          }
        } catch {}
      }
      styleNode = null;
    }

    function tag(button) {
      if (!button || typeof button.setAttribute !== "function") return;
      try {
        const current = typeof button.getAttribute === "function"
          ? button.getAttribute(attribute) : null;
        if (current !== "true") button.setAttribute(attribute, "true");
      } catch {}
    }

    function untag(button) {
      if (!button) return;
      try {
        if (typeof button.removeAttribute === "function") button.removeAttribute(attribute);
        else if (typeof button.setAttribute === "function") button.setAttribute(attribute, "false");
      } catch {}
    }

    // Cheap per-sync check: when the tracked button is still attached and
    // tagged and our style node is present, skip all DOM lookups. BC calls
    // ChatRoomTopMenuSync every frame, so this keeps idle work negligible.
    function sync() {
      if (taggedButton && taggedButton.parentNode &&
          styleNode && styleNode.parentNode &&
          typeof taggedButton.getAttribute === "function" &&
          taggedButton.getAttribute(attribute) === "true") {
        return;
      }
      ensureStyle();
      const doc = getDocument();
      if (!doc || typeof doc.getElementById !== "function") return;
      let button = null;
      try { button = doc.getElementById(buttonId); } catch { button = null; }
      if (!button) return;
      if (taggedButton && taggedButton !== button) untag(taggedButton);
      taggedButton = button;
      tag(button);
    }

    function release() {
      untag(taggedButton);
      taggedButton = null;
      const doc = getDocument();
      if (doc && typeof doc.getElementById === "function") {
        let button = null;
        try { button = doc.getElementById(buttonId); } catch { button = null; }
        untag(button);
      }
      removeStyle();
    }

    return Object.freeze({ ensureStyle, sync, release });
  }

  ROOT.PuppetClientInterfaceMarker = Object.freeze({ create });
})();
