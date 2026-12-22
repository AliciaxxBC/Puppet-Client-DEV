/* Puppet Client Interface Control — shared blocked-button marker helper.
 * Owns one scoped <style> node and one data-attribute tag on a single
 * chat-room top-menu button for the Leaving and Wardrobe controllers. Loading
 * this module has no side effects; create() does no work and touches no DOM
 * until ensureStyle(), sync() or release() is called. Original Bondage Club
 * classes, inline styles and attributes on the button are never changed.
 * No timers, observers, listeners, polling or network calls are used.
 */
(() => {
  "use strict";

  const ROOT = typeof window !== "undefined" ? window : globalThis;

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
    const styleText = String(opts.styleText || "");
    const buttonId = String(opts.buttonId || "");
    const attribute = String(opts.attribute || "data-pc-interface-blocked");
    const styleFlag = opts.styleFlag ? String(opts.styleFlag) : "";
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
