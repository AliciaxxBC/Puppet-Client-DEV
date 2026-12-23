/* Puppet Client Chat Scrambler executor.
 * Visually scrambles chat messages inside the Puppet's own #TextAreaChatLog.
 * Only text nodes of eligible dialogue rows are changed. Transmitted messages,
 * #InputChat, buttons, links, timestamps, sender names and message metadata are
 * never touched. Original displayed text is kept so disabling restores it.
 */
(() => {
  "use strict";

  const ROOT = window;
  const FEATURES = ROOT.PuppetClientPuppetFeatures || null;
  const SHARED = ROOT.PuppetClientChatScramblerShared || null;

  if (!FEATURES) {
    console.error("[Puppet Client Chat Scrambler] Puppet composer is unavailable.");
    return;
  }
  if (!SHARED) {
    console.error("[Puppet Client Chat Scrambler] Shared model is unavailable.");
    return;
  }

  const clone = value => value == null ? null : JSON.parse(JSON.stringify(value));

  function getDocument() {
    try {
      if (ROOT.document) return ROOT.document;
    } catch {}
    return typeof document !== "undefined" ? document : null;
  }

  function getObserverConstructor() {
    try {
      if (typeof ROOT.MutationObserver === "function") return ROOT.MutationObserver;
    } catch {}
    if (typeof MutationObserver === "function") return MutationObserver;
    return null;
  }

  function hasClass(node, name) {
    if (!node) return false;
    try {
      if (typeof node.className === "string") {
        return node.className.split(/\s+/).includes(name);
      }
    } catch {}
    try {
      if (node.classList && typeof node.classList.contains === "function") {
        return node.classList.contains(name);
      }
    } catch {}
    return false;
  }

  function isTextLike(node) {
    return !!node && node.nodeType === 3 && typeof node.nodeValue === "string";
  }

  function isElementLike(node) {
    if (!node || typeof node !== "object") return false;
    if (node.nodeType === 1) return true;
    if (node.nodeType === 3) return false;
    return typeof node.tagName === "string" && node.tagName.length > 0;
  }

  function childListOf(node) {
    if (!node) return [];
    const list = node.childNodes;
    if (list && typeof list.length === "number") return Array.from(list);
    return [];
  }

  ROOT.PuppetClientPuppetFeatures.registerModule({
    id: "chat-scrambler",

    register(Puppet) {
      let state = SHARED.chatScramblerDefaults();
      let closed = false;
      let logObserver = null;
      let observedLog = null;
      let bodyObserver = null;
      let observedBody = null;
      /** @type {Map<Object, { original: string, scrambled: string, signature: string }>} */
      const originals = new Map();

      function active() {
        return !closed && state.enabled === true;
      }

      function modeSignature(config) {
        return config.style + "|" + config.intensity + "|" + config.customSymbols;
      }

      function isAttached(node) {
        const doc = getDocument();
        const rootNode = doc && (doc.documentElement || doc.body) || null;
        if (!rootNode) return true;
        let current = node;
        let guard = 0;
        while (current && guard < 200) {
          if (current === rootNode) return true;
          current = current.parentNode || current.parentElement || null;
          guard += 1;
        }
        return false;
      }

      // Removed chat rows can never be seen again; drop their saved originals
      // so the bookkeeping map stays bounded during long sessions.
      function forgetDetached(node) {
        if (!node) return;
        if (isTextLike(node)) {
          originals.delete(node);
          return;
        }
        if (!isElementLike(node)) return;
        for (const child of childListOf(node)) forgetDetached(child);
      }

      function rowForNode(node) {
        let current = node && (node.parentNode || node.parentElement) || null;
        let guard = 0;
        while (current && guard < 80) {
          if (isElementLike(current) && hasClass(current, "ChatMessage")) return current;
          current = current.parentNode || current.parentElement || null;
          guard += 1;
        }
        return null;
      }

      function belongsToObservedLog(node) {
        if (!observedLog) return true;
        let current = node;
        let guard = 0;
        while (current && guard < 120) {
          if (current === observedLog) return true;
          current = current.parentNode || current.parentElement || null;
          guard += 1;
        }
        return false;
      }

      function collectRows(root) {
        if (!root) return [];
        if (typeof root.querySelectorAll === "function") {
          try {
            return Array.from(root.querySelectorAll(".ChatMessage"));
          } catch {}
        }
        const rows = [];
        function visit(node, guard) {
          if (!node || guard > 120 || !isElementLike(node)) return;
          if (hasClass(node, "ChatMessage")) rows.push(node);
          for (const child of childListOf(node)) visit(child, guard + 1);
        }
        for (const child of childListOf(root)) visit(child, 0);
        return rows;
      }

      // ---- Text processing ----------------------------------------------
      function processNode(node) {
        if (!active() || !isTextLike(node)) return;
        const value = node.nodeValue;
        const existing = originals.get(node);
        const signature = modeSignature(state);
        if (existing && value === existing.scrambled) {
          if (existing.signature === signature) return;
          const original = existing.original;
          const scrambled = SHARED.scrambleText(original, state, Math.random);
          if (scrambled === original) {
            try { node.nodeValue = original; } catch {}
            originals.delete(node);
            return;
          }
          try {
            node.nodeValue = scrambled;
          } catch {
            return;
          }
          originals.set(node, { original, scrambled, signature });
          return;
        }
        const original = value;
        if (!original || !original.trim()) {
          if (existing) originals.delete(node);
          return;
        }
        const scrambled = SHARED.scrambleText(original, state, Math.random);
        if (scrambled === original) {
          if (existing) originals.delete(node);
          return;
        }
        try {
          node.nodeValue = scrambled;
        } catch {
          return;
        }
        originals.set(node, { original, scrambled, signature });
      }

      function processRow(row) {
        if (!active() || !row) return;
        if (!SHARED.isEligibleMessageRow(row)) return;
        if (!belongsToObservedLog(row)) return;
        for (const node of SHARED.collectMessageTextNodes(row)) {
          processNode(node);
        }
      }

      function scanLog() {
        if (!active()) return;
        const doc = getDocument();
        if (!doc) return;
        const log = SHARED.findChatLog(doc);
        if (!log) return;
        for (const row of collectRows(log)) processRow(row);
      }

      // ---- Observers -----------------------------------------------------
      function disconnectLogObserver() {
        if (logObserver) {
          try { logObserver.disconnect(); } catch {}
          logObserver = null;
        }
        observedLog = null;
      }

      function disconnectBodyObserver() {
        if (bodyObserver) {
          try { bodyObserver.disconnect(); } catch {}
          bodyObserver = null;
        }
        observedBody = null;
      }

      function observeLog(log) {
        const Observer = getObserverConstructor();
        if (!Observer || !log || typeof log !== "object") return false;
        if (observedLog === log && logObserver) return true;
        disconnectLogObserver();
        try {
          logObserver = new Observer(mutations => onLogMutations(mutations));
          logObserver.observe(log, { childList: true, subtree: true, characterData: true });
          observedLog = log;
          return true;
        } catch {
          logObserver = null;
          observedLog = null;
          return false;
        }
      }

      function syncLogObserver() {
        const doc = getDocument();
        if (!doc) return false;
        const log = SHARED.findChatLog(doc);
        if (log) {
          if (observedLog !== log || !logObserver) {
            return observeLog(log);
          }
          return false;
        }
        if (observedLog || logObserver) {
          disconnectLogObserver();
          return true;
        }
        return false;
      }

      function onBodyMutations() {
        if (!active()) return;
        const changed = syncLogObserver();
        if (changed) scanLog();
      }

      function ensureBodyObserver() {
        const Observer = getObserverConstructor();
        const doc = getDocument();
        if (!Observer || !doc) return;
        const body = doc.body || doc.documentElement || null;
        if (!body || typeof body !== "object") return;
        if (bodyObserver && observedBody === body) return;
        disconnectBodyObserver();
        try {
          bodyObserver = new Observer(() => onBodyMutations());
          bodyObserver.observe(body, { childList: true });
          observedBody = body;
        } catch {
          bodyObserver = null;
          observedBody = null;
        }
      }

      function processEligibleTextNode(row, node) {
        const direct = typeof SHARED.isMessageTextNode === "function"
          ? SHARED.isMessageTextNode(row, node)
          : null;
        if (direct === false) return;
        if (direct === true) {
          processNode(node);
          return;
        }
        const nodes = SHARED.collectMessageTextNodes(row);
        if (nodes.indexOf(node) !== -1) processNode(node);
      }

      function handleAddedNode(node) {
        if (!node || !active()) return;
        if (isTextLike(node)) {
          const row = rowForNode(node);
          if (!row || !SHARED.isEligibleMessageRow(row) || !belongsToObservedLog(row)) return;
          processEligibleTextNode(row, node);
          return;
        }
        if (!isElementLike(node)) return;
        if (SHARED.isEligibleMessageRow(node)) {
          processRow(node);
          return;
        }
        const parentRow = rowForNode(node);
        if (parentRow && SHARED.isEligibleMessageRow(parentRow) && belongsToObservedLog(parentRow)) {
          processRow(parentRow);
        }
        for (const row of collectRows(node)) processRow(row);
      }

      function onLogMutations(mutations) {
        if (!active() || !Array.isArray(mutations)) return;
        for (const mutation of mutations) {
          if (!mutation) continue;
          if (mutation.type === "characterData") {
            const target = mutation.target;
            if (!isTextLike(target)) continue;
            const row = rowForNode(target);
            if (!row || !SHARED.isEligibleMessageRow(row) || !belongsToObservedLog(row)) continue;
            processEligibleTextNode(row, target);
            continue;
          }
          if (mutation.type === "childList") {
            const removed = mutation.removedNodes;
            if (removed && typeof removed.length === "number") {
              for (let i = 0; i < removed.length; i += 1) {
                if (!isAttached(removed[i])) forgetDetached(removed[i]);
              }
            }
            const added = mutation.addedNodes;
            if (!added || typeof added.length !== "number") continue;
            for (let i = 0; i < added.length; i += 1) handleAddedNode(added[i]);
          }
        }
      }

      function attachObservers() {
        const doc = getDocument();
        if (!doc) return;
        ensureBodyObserver();
        syncLogObserver();
      }

      function detachObservers() {
        disconnectLogObserver();
        disconnectBodyObserver();
      }

      // ---- State application and restoration ----------------------------
      function reapplyTracked() {
        const signature = modeSignature(state);
        for (const [node, record] of [...originals.entries()]) {
          if (!isTextLike(node) || node.nodeValue !== record.scrambled) {
            originals.delete(node);
            continue;
          }
          if (record.signature === signature) continue;
          const scrambled = SHARED.scrambleText(record.original, state, Math.random);
          if (scrambled === record.original) {
            try { node.nodeValue = record.original; } catch {}
            originals.delete(node);
            continue;
          }
          try {
            node.nodeValue = scrambled;
            originals.set(node, { original: record.original, scrambled, signature });
          } catch {
            originals.delete(node);
          }
        }
      }

      function restoreAll() {
        for (const [node, record] of originals) {
          try {
            if (isTextLike(node) && node.nodeValue === record.scrambled) {
              node.nodeValue = record.original;
            }
          } catch {}
        }
        originals.clear();
      }

      function teardown() {
        restoreAll();
        detachObservers();
      }

      function applyState(next) {
        state = next;
        if (!state.enabled) {
          teardown();
          return;
        }
        if (!getDocument()) {
          detachObservers();
          return;
        }
        attachObservers();
        reapplyTracked();
        scanLog();
      }

      // ---- Commands ------------------------------------------------------
      const defaultPayload = SHARED.chatScramblerDefaults();
      const unregisterSet = Puppet.registerCommand("chat-scrambler.set", payload => {
        if (closed) throw new Error("Chat Scrambler is unavailable.");
        const next = SHARED.normaliseChatScrambler(payload);
        if (!next) throw new TypeError("Chat Scrambler settings are invalid.");
        applyState(next);
        return clone(state);
      }, {
        controlId: "chat-scrambler",
        action: "set",
        defaultPayload
      });

      const unregisterClear = Puppet.registerCommand("chat-scrambler.clear", () => {
        if (closed) throw new Error("Chat Scrambler is unavailable.");
        state = SHARED.chatScramblerDefaults();
        teardown();
        return clone(state);
      }, { controlId: "chat-scrambler", action: "clear" });

      const unregisterGet = Puppet.registerCommand("chat-scrambler.get", () => {
        if (closed) throw new Error("Chat Scrambler is unavailable.");
        return clone(state);
      }, { controlId: "chat-scrambler", action: "get" });

      if (state.enabled) applyState(state);

      return () => {
        closed = true;
        teardown();
        try { unregisterSet?.(); } catch {}
        try { unregisterClear?.(); } catch {}
        try { unregisterGet?.(); } catch {}
      };
    }
  });

  console.info("[Puppet Client Chat Scrambler] Puppet executor registered.");
})();
