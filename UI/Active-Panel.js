/* Puppet Client Active workspace: compact live overview of enabled features.
 * Only active features are listed. Each row contains exactly three elements:
 * the feature name, a quick ON/OFF switch and a shortcut to full controls.
 * State and commands come from PuppetClientActiveSync and PuppetClientActiveModel;
 * this module owns only the native workspace DOM and interactions.
 */
(() => {
  "use strict";

  const ROOT = typeof window !== "undefined" ? window : globalThis;
  const puppeteer = ROOT.PuppetClientPuppeteer;
  if (!puppeteer || typeof puppeteer.registerFeature !== "function") {
    console.error("[Puppet Client Active] Puppeteer core is unavailable.");
    return;
  }

  let activeController = null;

  function activate() {
    if (activeController && typeof activeController.activate === "function") {
      try { activeController.activate(); }
      catch (error) {
        console.error("[Puppet Client Active] Workspace activation failed:", error);
      }
    }
  }

  function make(tag, className, value) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (value !== undefined) node.textContent = String(value);
    return node;
  }

  function append(parent, ...nodes) {
    for (const node of nodes) {
      if (node) parent.appendChild(node);
    }
    return parent;
  }

  function setAttr(node, name, value) {
    if (node && typeof node.setAttribute === "function") {
      node.setAttribute(name, String(value));
    }
  }

  function removeNode(node) {
    if (!node) return;
    try {
      if (typeof node.remove === "function") node.remove();
      else if (node.parentNode && typeof node.parentNode.removeChild === "function") {
        node.parentNode.removeChild(node);
      }
    } catch {}
  }

  function buildStyle() {
    const style = make("style");
    style.textContent = `
      .pc-active{display:grid;gap:10px;min-width:0}
      .pc-active [hidden]{display:none!important}
      .pc-active-head{display:grid;gap:3px;min-width:0;margin-bottom:1px}
      .pc-active-title{font-size:15px;font-weight:700;letter-spacing:-.015em;color:var(--pc-text);margin:0;line-height:1.2}
      .pc-active-sub{color:var(--pc-text-3);font-size:12px;line-height:1.4;margin:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;min-width:0}
      .pc-active-status{margin:0;padding:7px 10px;border:1px solid var(--pc-border);border-left:3px solid var(--pc-danger);border-radius:var(--pc-radius-sm);background:linear-gradient(180deg,var(--pc-surface-2),var(--pc-surface-1));color:var(--pc-danger-soft);font-size:11.5px;line-height:1.45;overflow-wrap:anywhere;box-shadow:var(--pc-shadow-inset)}
      .pc-active-list{display:grid;gap:6px;min-width:0}
      .pc-active-row{position:relative;display:grid;grid-template-columns:minmax(0,1fr) auto auto;align-items:center;column-gap:8px;min-width:0;min-height:40px;padding:4px 6px 4px 12px;overflow:hidden;border:1px solid var(--pc-border-soft);border-radius:var(--pc-radius-sm);background:var(--pc-sheen),linear-gradient(180deg,var(--pc-surface-2),var(--pc-surface-1));box-shadow:inset 0 1px 0 var(--pc-highlight),0 1px 2px rgba(var(--pc-ink-rgb),.28);transition:border-color var(--pc-ease),background var(--pc-ease),box-shadow var(--pc-ease)}
      .pc-active-row::before{content:"";position:absolute;left:0;top:7px;bottom:7px;width:3px;border-radius:0 3px 3px 0;background:linear-gradient(180deg,var(--pc-accent-text),var(--pc-accent));box-shadow:2px 0 8px -2px rgba(var(--pc-accent-rgb),.5);pointer-events:none}
      .pc-active-row:hover{border-color:var(--pc-border-accent);background:var(--pc-sheen),radial-gradient(120% 160% at 0% 0%,rgba(var(--pc-accent-rgb),.10),transparent 62%),linear-gradient(180deg,var(--pc-surface-3),var(--pc-surface-2));box-shadow:inset 0 1px 0 var(--pc-highlight-strong),var(--pc-shadow-card)}
      .pc-active-row:focus-within{border-color:var(--pc-border-accent);box-shadow:inset 0 1px 0 var(--pc-highlight-strong),0 0 0 1px rgba(var(--pc-accent-rgb),.18)}
      .pc-active-name{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--pc-text);font-size:12.5px;font-weight:600;line-height:1.35;letter-spacing:-.003em}
      .pc-active-toggle{width:36px;height:20px;margin:0;cursor:pointer;flex:0 0 auto}
      .pc-active-toggle:disabled{cursor:not-allowed;opacity:.5}
      .pc-active .pc-active-toggle:focus-visible{outline:none;box-shadow:var(--pc-ring)}
      .pc-active-open{appearance:none;-webkit-appearance:none;display:grid;place-items:center;width:30px;height:30px;padding:0;margin:0;border:1px solid transparent;border-radius:var(--pc-radius-sm);background:transparent;color:var(--pc-text-3);font:600 14px/1 var(--pc-font);cursor:pointer;box-shadow:none;text-shadow:none;transition:color var(--pc-ease),background var(--pc-ease),border-color var(--pc-ease),transform var(--pc-ease)}
      .pc-active-open:hover{color:var(--pc-accent-soft);border-color:var(--pc-border-accent);background:rgba(var(--pc-accent-rgb),.14)}
      .pc-active-open:active{transform:translateY(1px);background:rgba(var(--pc-accent-rgb),.20)}
      .pc-active-open:focus-visible{outline:none;border-color:var(--pc-accent);box-shadow:var(--pc-ring)}
      .pc-active-empty{display:grid;gap:4px;justify-items:start;padding:18px 16px;border:1px solid var(--pc-border);border-radius:var(--pc-radius-md);background:radial-gradient(120% 150% at 0% 0%,rgba(var(--pc-accent-rgb),.10),transparent 60%),var(--pc-well-bg);box-shadow:var(--pc-shadow-inset);color:var(--pc-text-2);font-size:12px;line-height:1.5;min-width:0}
      .pc-active-empty strong{color:var(--pc-text);font-size:13px;font-weight:600;letter-spacing:-.005em}
      .pc-active-empty span{color:var(--pc-text-3)}
      .pc-active-unavailable{display:grid;gap:4px;padding:14px 14px;border:1px solid var(--pc-border);border-left:3px solid var(--pc-danger);border-radius:var(--pc-radius-md);background:var(--pc-well-bg);color:var(--pc-text-2);font-size:12px;line-height:1.5;min-width:0;overflow-wrap:anywhere}
      .pc-active-unavailable strong{color:var(--pc-text);font-size:13px;font-weight:600}
      @media(max-width:420px){
        .pc-active-row{column-gap:6px;padding-left:10px}
        .pc-active-name{font-size:12px}
        .pc-active-sub{white-space:normal}
      }
      @media(prefers-reduced-motion:reduce){
        .pc-active-row,.pc-active-open{transition:none}
        .pc-active-open:active{transform:none}
      }
      @media(forced-colors:active){
        .pc-active-row:focus-within,.pc-active-open:focus-visible,.pc-active .pc-active-toggle:focus-visible{outline:2px solid Highlight;outline-offset:2px}
        .pc-active-row::before{background:Highlight}
      }
    `;
    return style;
  }

  function mount(api, workspace) {
    const root = make("div", "pc-feature pc-active");
    setAttr(root, "data-active-workspace", "active");

    const style = buildStyle();
    const head = make("div", "pc-active-head");
    append(head,
      make("h1", "pc-active-title", "Active"),
      make("p", "pc-active-sub", "Features running on the selected Puppet.")
    );

    const status = make("p", "pc-active-status");
    status.hidden = true;
    setAttr(status, "role", "status");
    setAttr(status, "aria-live", "polite");

    const empty = make("div", "pc-active-empty");
    setAttr(empty, "role", "status");
    setAttr(empty, "aria-live", "polite");
    setAttr(empty, "tabindex", "-1");
    append(empty,
      make("strong", "", "Nothing active right now"),
      make("span", "", "Your active features will appear here when enabled.")
    );

    const list = make("div", "pc-active-list");
    setAttr(list, "role", "list");
    setAttr(list, "aria-label", "Active features");
    list.hidden = true;

    const unavailable = make("div", "pc-active-unavailable");
    unavailable.hidden = true;
    const unavailableTitle = make("strong", "", "Active is unavailable");
    const unavailableDetail = make("span", "");
    append(unavailable, unavailableTitle, unavailableDetail);

    append(root, style, head, status, empty, list, unavailable);
    append(workspace, root);

    const refs = new Map();
    let order = [];
    let controller = null;

    function showStatus(message) {
      const text = message == null ? "" : String(message).trim();
      if (!text) {
        hideStatus();
        return;
      }
      if (status.textContent !== text) status.textContent = text;
      status.hidden = false;
    }

    function hideStatus() {
      if (status.textContent !== "") status.textContent = "";
      status.hidden = true;
    }

    function updateRef(ref, descriptor) {
      const title = String(descriptor.title);
      const canToggle = descriptor.canToggle === true;
      const busy = !!(controller && typeof controller.isBusy === "function" &&
        controller.isBusy(descriptor.id) === true);
      if (ref.title !== title) {
        ref.title = title;
        ref.name.textContent = title;
        ref.name.title = title;
        setAttr(ref.toggle, "aria-label", "Turn off " + title);
        setAttr(ref.open, "aria-label", "Open " + title + " controls");
        setAttr(ref.open, "title", "Open full controls");
      }
      ref.canToggle = canToggle;
      const disabled = !canToggle || busy;
      if (ref.toggle.disabled !== disabled) ref.toggle.disabled = disabled;
      const hint = disabled
        ? "Select a verified Puppet tether to change this feature."
        : "Turn off " + title;
      if (ref.toggle.title !== hint) ref.toggle.title = hint;
      if (ref.toggle.checked !== true) ref.toggle.checked = true;
    }

    function createRef(descriptor) {
      const id = String(descriptor.id);
      const row = make("div", "pc-active-row");
      setAttr(row, "role", "listitem");
      setAttr(row, "data-active-feature", id);
      if (row.dataset) row.dataset.activeFeature = id;

      // Exactly three element children: name, quick toggle, full-controls shortcut.
      const name = make("span", "pc-active-name", String(descriptor.title));
      name.title = String(descriptor.title);

      const toggle = make("input", "pc-toggle pc-active-toggle");
      toggle.type = "checkbox";
      toggle.checked = true;
      setAttr(toggle, "aria-label", "Turn off " + String(descriptor.title));

      const open = make("button", "pc-active-open", "↗");
      open.type = "button";
      setAttr(open, "aria-label", "Open " + String(descriptor.title) + " controls");
      setAttr(open, "title", "Open full controls");

      append(row, name, toggle, open);

      const ref = {
        id,
        row,
        name,
        toggle,
        open,
        title: String(descriptor.title),
        canToggle: descriptor.canToggle === true
      };
      refs.set(id, ref);

      toggle.addEventListener("click", event => {
        if (event && typeof event.stopPropagation === "function") event.stopPropagation();
      });
      toggle.addEventListener("change", () => {
        const current = refs.get(id);
        if (!current) return;
        if (toggle.checked === true) {
          // Active lists only running features; never use this control for navigation.
          toggle.checked = true;
          if (controller && typeof controller.refresh === "function") {
            try { controller.refresh(true); } catch {}
          }
          return;
        }
        if (!controller || typeof controller.toggleOff !== "function") {
          toggle.checked = true;
          showStatus("Quick controls are unavailable.");
          return;
        }
        if (typeof controller.isBusy === "function" && controller.isBusy(id) === true) {
          toggle.checked = true;
          return;
        }
        hideStatus();
        toggle.disabled = true;
        let result;
        try {
          result = controller.toggleOff(id);
        } catch (error) {
          result = { ok: false, error: error && error.message ? error.message : String(error) };
        }
        if (result && result.ok === true) {
          const remaining = refs.get(id);
          if (remaining) {
            const stillBusy = typeof controller.isBusy === "function" && controller.isBusy(id) === true;
            remaining.toggle.disabled = remaining.canToggle !== true || stillBusy;
            remaining.toggle.checked = true;
          }
          hideStatus();
          return;
        }
        toggle.checked = true;
        toggle.disabled = current.canToggle !== true;
        if (result && result.busy === true) return;
        const message = result && result.error
          ? String(result.error)
          : "Could not turn off " + current.title + ".";
        showStatus(message);
      });

      open.addEventListener("click", () => {
        const current = refs.get(id);
        const title = current ? current.title : String(descriptor.title);
        const manager = ROOT.PuppetClientMiniControls;
        hideStatus();
        let opened = false;
        try {
          if (manager && typeof manager.openFullControls === "function") {
            opened = manager.openFullControls(id) === true;
          }
        } catch (error) {
          console.error("[Puppet Client Active] Could not open full controls:", error);
          opened = false;
        }
        if (!opened) {
          showStatus("Could not open full controls for " + title + ".");
          return;
        }
        hideStatus();
      });

      updateRef(ref, descriptor);
      return ref;
    }

    function focusedRowIndex() {
      if (typeof document === "undefined" || !document || !document.activeElement) return -1;
      const active = document.activeElement;
      for (let index = 0; index < order.length; index += 1) {
        const ref = refs.get(order[index]);
        if (!ref) continue;
        if (ref.row === active) return index;
        if (typeof ref.row.contains === "function" && ref.row.contains(active)) return index;
      }
      return -1;
    }

    function renderRows(rows) {
      const input = Array.isArray(rows) ? rows : [];
      const focusedIndex = focusedRowIndex();
      const focusedId = focusedIndex >= 0 ? order[focusedIndex] : null;
      const next = [];
      const seen = new Set();
      for (const descriptor of input) {
        if (!descriptor || typeof descriptor.id !== "string" || !descriptor.id) continue;
        if (typeof descriptor.title !== "string" || !descriptor.title) continue;
        if (seen.has(descriptor.id)) continue;
        seen.add(descriptor.id);
        next.push(descriptor);
      }

      for (const [id, ref] of [...refs]) {
        if (seen.has(id)) continue;
        removeNode(ref.row);
        refs.delete(id);
      }

      for (const descriptor of next) {
        let ref = refs.get(descriptor.id);
        if (!ref) ref = createRef(descriptor);
        else updateRef(ref, descriptor);
      }

      const nextOrder = next.map(descriptor => descriptor.id);
      let orderChanged = nextOrder.length !== order.length;
      if (!orderChanged) {
        for (let index = 0; index < nextOrder.length; index += 1) {
          if (nextOrder[index] !== order[index]) { orderChanged = true; break; }
        }
      }
      if (orderChanged) {
        if (typeof list.insertBefore === "function" && list.children) {
          for (let index = 0; index < nextOrder.length; index += 1) {
            const ref = refs.get(nextOrder[index]);
            if (!ref) continue;
            const current = list.children[index] || null;
            if (current !== ref.row) list.insertBefore(ref.row, current);
          }
        } else {
          for (const id of nextOrder) {
            const ref = refs.get(id);
            if (ref) list.appendChild(ref.row);
          }
        }
        order = nextOrder;
      }

      empty.hidden = next.length > 0;
      list.hidden = next.length === 0;
      if (next.length > 0) {
        unavailable.hidden = true;
      }
      if (focusedId !== null && !seen.has(focusedId)) {
        const targetRef = nextOrder.length > 0
          ? refs.get(nextOrder[Math.min(focusedIndex, nextOrder.length - 1)])
          : null;
        const target = targetRef
          ? (targetRef.toggle.disabled ? targetRef.open : targetRef.toggle)
          : empty;
        if (target && typeof target.focus === "function") {
          try { target.focus(); } catch {}
        }
      }
    }

    function showUnavailable(error) {
      empty.hidden = true;
      list.hidden = true;
      status.hidden = true;
      const message = error && error.message ? error.message : String(error || "");
      unavailableDetail.textContent = message
        ? "The live feature overview could not start: " + message
        : "The live feature overview could not start.";
      unavailable.hidden = false;
    }

    try {
      const Sync = ROOT.PuppetClientActiveSync;
      if (!Sync || typeof Sync.create !== "function") {
        throw new Error("Active sync is not loaded.");
      }
      controller = Sync.create({
        onChange: renderRows,
        onError: message => showStatus(message),
        isVisible: () => workspace.hidden !== true
      });
      activeController = controller;
      if (typeof controller.start !== "function") {
        throw new Error("Active sync did not provide start().");
      }
      controller.start();
      if (typeof controller.activate === "function") controller.activate();
    } catch (error) {
      console.error("[Puppet Client Active] Workspace failed to start:", error);
      if (controller) {
        try { controller.stop?.(); } catch {}
        controller = null;
      }
      activeController = null;
      showUnavailable(error);
    }

    return () => {
      if (controller) {
        try { controller.stop?.(); } catch {}
      }
      if (activeController === controller) activeController = null;
      controller = null;
      refs.clear();
      order = [];
      removeNode(root);
      removeNode(style);
    };
  }

  puppeteer.registerFeature({
    id: "active",
    title: "Active",
    mount,
    activate
  });

  console.info("[Puppet Client Active] Workspace registered in the Puppet Client panel.");
})();
