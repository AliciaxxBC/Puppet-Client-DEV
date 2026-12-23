/* Puppet Client Perception local blocked-button presentation.
 *
 * Keeps the covered Bondage Club chat-room top-menu buttons (Exit / Leave Room,
 * Dress / Wardrobe / Change Clothes and Kneel) looking like their normal white
 * unrestricted state while Perception is active, even when the real game or
 * Interface Control marks them Blocked (pink / disabled) or Limited (yellow,
 * for example Exit when forced AllFours makes the player slow, or Kneel when
 * standing up requires struggle).
 *
 * This is a presentation-only layer:
 * - ChatRoomMenuButtonVisualState is hooked while active so a Blocked Dress
 *   button reports the normal tooltip instead of the restriction reason. The
 *   real state returned by the original function is preserved otherwise.
 * - ChatRoomTopMenuSync is hooked after the original sync to tag only the
 *   covered buttons whose actual state is Blocked or Limited. The button's
 *   disabled / aria-disabled attributes, click handlers and BC restriction
 *   checks are never changed or bypassed, so every real restriction keeps
 *   blocking. The three button references and their tagged state are cached,
 *   so a steady-state sync does no DOM lookup or attribute write.
 * - One static scoped <style> node restores the normal white variables, hover
 *   colour and surface, and hides Interface Control's blocked-pink marker
 *   box-shadow only on tagged buttons. Original classes, inline styles, icon,
 *   dimensions and positioning are untouched.
 * - Disabling Perception removes every tag, the style node and both hooks
 *   immediately, exposing the real current button appearance again.
 *
 * Event-driven only: no timers, polling, observers, DOM scans, listeners,
 * network or storage access. Buttons are looked up by their three exact ids.
 */
(() => {
  "use strict";

  const ROOT = typeof window !== "undefined" ? window : globalThis;
  if (ROOT.PuppetClientPerceptionButtons) return;

  const BUTTON_IDS = Object.freeze([
    "chat-room-menu-Exit",
    "chat-room-menu-Dress",
    "chat-room-menu-Kneel"
  ]);
  const MENU_IDS = Object.freeze(["Exit", "Dress", "Kneel"]);
  const NORMAL_ATTR = "data-pc-perception-normal";
  const STYLE_ID = "pc-perception-normal-buttons-style";
  const STYLE_FLAG = "data-pc-perception-buttons";
  const TOOLTIPS = Object.freeze({
    Exit: "Leave this chat room",
    Dress: "Dress your character",
    Kneel: "Kneel down / Stand up"
  });
  const HOOK_PRIORITY = 0;

  function isCoveredMenu(menuId) {
    return typeof menuId === "string" && MENU_IDS.indexOf(menuId) !== -1;
  }

  function buildStyleText() {
    const targets = BUTTON_IDS.map(id =>
      "body #" + id + "[" + NORMAL_ATTR + '="true"]'
    );
    const base = targets.join(",");
    const hovers = targets.map(selector =>
      selector + ":hover," + selector + ":active," + selector + "[data-active]"
    ).join(",");
    const disabledBorders = targets.map(selector =>
      selector + ":disabled::before," + selector + '[aria-disabled="true"]::before'
    ).join(",");
    const focusVisible = targets.map(selector => selector + ":focus-visible").join(",");
    return [
      base + "{" +
        "--button-color:white !important;" +
        "--disabled-color:white !important;" +
        "--hover-color:#dedede !important;" +
        "--active-color:#dedede !important;" +
        "background-color:white !important;" +
        "box-shadow:none !important;" +
        "cursor:pointer !important;" +
      "}",
      hovers + "{" +
        "background-color:#dedede !important;" +
        "box-shadow:none !important;" +
      "}",
      disabledBorders + "{border:unset !important;}",
      // Keep BC's normal keyboard focus halo; only the blocked-pink marker
      // shadow is suppressed on the tagged buttons.
      focusVisible + "{box-shadow:0 0 0 3px white !important;}"
    ].join("");
  }

  const STYLE_TEXT = buildStyleText();

  function getDocument() {
    try {
      if (ROOT.document) return ROOT.document;
    } catch (_) {}
    try {
      return typeof document !== "undefined" ? document : null;
    } catch (_) {
      return null;
    }
  }

  function readTextGet() {
    try {
      if (typeof ROOT.TextGet === "function") return ROOT.TextGet;
    } catch (_) {}
    try {
      if (typeof TextGet === "function") return TextGet;
    } catch (_) {}
    return null;
  }

  let tooltipCache = Object.create(null);

  function normalTooltip(menuId) {
    if (tooltipCache[menuId]) return tooltipCache[menuId];
    const getText = readTextGet();
    if (getText) {
      try {
        const text = getText("Menu" + menuId);
        if (typeof text === "string" && text) {
          tooltipCache[menuId] = text;
          return text;
        }
      } catch (_) {}
    }
    // Do not cache the fallback: TextGet can become available after an early
    // sync, and a later sync should pick up the localized tooltip.
    return TOOLTIPS[menuId] || "";
  }

  function isRestrictedButton(button) {
    if (!button || typeof button.getAttribute !== "function") return false;
    try {
      const color = button.getAttribute("data-color");
      if (color === "Blocked" || color === "Limited") return true;
      if (button.dataset && (button.dataset.color === "Blocked" || button.dataset.color === "Limited")) {
        return true;
      }
    } catch (_) {}
    return false;
  }

  function findButton(doc, id) {
    if (!doc || typeof doc.getElementById !== "function") return null;
    try {
      return doc.getElementById(id);
    } catch (_) {
      return null;
    }
  }

  ROOT.PuppetClientPerceptionButtons = Object.freeze({
    BUTTON_IDS,
    NORMAL_ATTR,
    STYLE_ID,
    create(env) {
      const options = env && typeof env === "object" ? env : {};
      const modApi = options.modApi;
      if (!modApi || typeof modApi.hookFunction !== "function") {
        throw new Error("Puppet Client Mod SDK is unavailable; Perception button presentation cannot be installed.");
      }

      let closed = false;
      let active = false;
      let styleNode = null;
      let hookRemovers = [];
      const tagged = new Set();
      const tracked = Object.create(null);
      const restrictedVisual = Object.create(null);
      let errorReported = false;

      function reportError(error) {
        if (errorReported) return;
        errorReported = true;
        try {
          console.warn("[Puppet Client Perception] Blocked-button presentation skipped an update:", error);
        } catch (_) {}
      }

      function ensureStyle() {
        const doc = getDocument();
        if (!doc || typeof doc.createElement !== "function") return;
        if (styleNode && styleNode.parentNode) {
          if ((styleNode.textContent || "") !== STYLE_TEXT) styleNode.textContent = STYLE_TEXT;
          return;
        }
        let existing = null;
        try {
          existing = typeof doc.getElementById === "function" ? doc.getElementById(STYLE_ID) : null;
        } catch (_) {
          existing = null;
        }
        if (existing && existing.parentNode) {
          styleNode = existing;
          if ((styleNode.textContent || "") !== STYLE_TEXT) styleNode.textContent = STYLE_TEXT;
          return;
        }
        let style = existing;
        if (!style) {
          try {
            style = doc.createElement("style");
          } catch (_) {
            style = null;
          }
        }
        if (!style) return;
        try { style.id = STYLE_ID; } catch (_) {}
        try { style.setAttribute(STYLE_FLAG, "true"); } catch (_) {}
        style.textContent = STYLE_TEXT;
        const host = doc.head || doc.body || doc.documentElement || null;
        if (host && typeof host.appendChild === "function") host.appendChild(style);
        styleNode = style;
      }

      function removeStyle() {
        const doc = getDocument();
        let current = null;
        if (doc && typeof doc.getElementById === "function") {
          try { current = doc.getElementById(STYLE_ID); } catch (_) { current = null; }
        }
        for (const node of [styleNode, current]) {
          if (!node) continue;
          try {
            if (typeof node.remove === "function") node.remove();
            else if (node.parentNode && typeof node.parentNode.removeChild === "function") {
              node.parentNode.removeChild(node);
            }
          } catch (_) {}
        }
        styleNode = null;
      }

      function tag(button) {
        if (!button || typeof button.setAttribute !== "function") return;
        try {
          if (button.getAttribute(NORMAL_ATTR) !== "true") {
            button.setAttribute(NORMAL_ATTR, "true");
          }
          tagged.add(button);
        } catch (error) {
          reportError(error);
        }
      }

      function untag(button) {
        if (!button) return;
        try {
          if (typeof button.removeAttribute === "function") {
            if (typeof button.getAttribute !== "function" || button.getAttribute(NORMAL_ATTR) !== null) {
              button.removeAttribute(NORMAL_ATTR);
            }
          } else if (typeof button.setAttribute === "function") {
            button.setAttribute(NORMAL_ATTR, "false");
          }
        } catch (_) {}
        tagged.delete(button);
      }

      function untagAll() {
        while (tagged.size) {
          const button = tagged.values().next().value;
          untag(button);
        }
        for (const menuId of MENU_IDS) {
          const entry = tracked[menuId];
          if (entry) {
            untag(entry.button);
            entry.marked = false;
          }
          tracked[menuId] = null;
          restrictedVisual[menuId] = null;
        }
        const doc = getDocument();
        for (const id of BUTTON_IDS) {
          const button = findButton(doc, id);
          if (button) untag(button);
        }
      }

      function isConnectedButton(entry) {
        if (!entry || !entry.button) return false;
        const button = entry.button;
        if (typeof button.isConnected === "boolean") return button.isConnected;
        return button.parentNode != null;
      }

      function syncNow() {
        const doc = getDocument();
        for (let index = 0; index < MENU_IDS.length; index += 1) {
          const menuId = MENU_IDS[index];
          let entry = tracked[menuId];
          if (!isConnectedButton(entry)) {
            const button = findButton(doc, BUTTON_IDS[index]);
            if (!button) {
              if (entry) {
                untag(entry.button);
                entry.marked = false;
              }
              tracked[menuId] = null;
              continue;
            }
            if (entry && entry.button !== button) {
              untag(entry.button);
              entry.marked = false;
            }
            entry = tracked[menuId] = { button, marked: false };
          }
          // VisualState records the authoritative Blocked/Limited/Default
          // state during every real top-menu sync. Fall back to the DOM
          // attribute only when no VisualState call has been observed yet
          // (e.g. initial enable).
          const known = restrictedVisual[menuId];
          const restricted = known === true ||
            (known == null && isRestrictedButton(entry.button));
          const want = active && !closed && restricted;
          if (want && !entry.marked) {
            tag(entry.button);
            entry.marked = true;
          } else if (!want && entry.marked) {
            untag(entry.button);
            entry.marked = false;
          }
        }
      }

      function installHooks() {
        if (hookRemovers.length > 0) return;
        const installed = [];
        const add = (path, callback) => {
          const remove = modApi.hookFunction(path, HOOK_PRIORITY, callback);
          if (typeof remove !== "function") {
            throw new Error("The hook for " + path + " did not return a cleanup function.");
          }
          installed.push(remove);
        };
        try {
          add("ChatRoomMenuButtonVisualState", (args, next) => {
            const result = next(args);
            const menuId = Array.isArray(args) ? args[0] : "";
            if (!isCoveredMenu(menuId)) return result;
            const state = result && result.state;
            restrictedVisual[menuId] = state === "Blocked" || state === "Limited";
            // Only the Blocked Dress restriction reason needs tooltip hiding;
            // Limited Exit/Kneel already use normal tooltips (the slow-leave
            // Cancel action keeps its real Cancel image and tooltip).
            if (!active || closed || !result || state !== "Blocked") return result;
            const normal = normalTooltip(menuId);
            if (!normal || result.hoverText === normal) return result;
            try {
              result.hoverText = normal;
              return result;
            } catch (_) {
              return Object.assign({}, result, { hoverText: normal });
            }
          });
          add("ChatRoomTopMenuSync", (args, next) => {
            const result = next(args);
            if (active && !closed) {
              try { syncNow(); } catch (error) { reportError(error); }
            }
            return result;
          });
        } catch (error) {
          while (installed.length) {
            try { installed.pop()(); } catch (_) {}
          }
          throw error;
        }
        hookRemovers = installed;
      }

      function removeHooks() {
        while (hookRemovers.length) {
          try { hookRemovers.pop()(); } catch (error) {
            try {
              console.warn("[Puppet Client Perception] Blocked-button hook cleanup failed:", error);
            } catch (_) {}
          }
        }
      }

      function deactivate() {
        active = false;
        removeHooks();
        untagAll();
        removeStyle();
      }

      function resetCaches() {
        for (const menuId of MENU_IDS) {
          restrictedVisual[menuId] = null;
          tracked[menuId] = null;
        }
      }

      function apply(wantActive) {
        if (closed) return;
        const want = wantActive === true;
        if (want === active) {
          if (want) {
            ensureStyle();
            try { syncNow(); } catch (error) { reportError(error); }
          }
          return;
        }
        if (!want) {
          deactivate();
          return;
        }
        active = true;
        try {
          installHooks();
          ensureStyle();
          syncNow();
        } catch (error) {
          deactivate();
          throw error;
        }
      }

      function destroy() {
        if (closed) return;
        closed = true;
        deactivate();
        resetCaches();
        errorReported = false;
      }

      return Object.freeze({ apply, destroy });
    }
  });

  console.info("[Puppet Client Perception] Blocked/Limited-button presentation ready.");
})();
