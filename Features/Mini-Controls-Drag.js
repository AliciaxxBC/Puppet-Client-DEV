/* Puppet Client slim pointer-drag controller for pinned mini-windows.
 * The drag handle owns every listener; windows can move fully off-screen.
 * Movement uses a transform during the drag and commits left/top once at the end.
 */
(() => {
  "use strict";

  const ROOT = typeof window !== "undefined" ? window : globalThis;
  const INTERACTIVE = "button,input,select,textarea,a,label,summary,[data-pc-mini-no-drag]";
  const DEFAULT_THRESHOLD = 3;

  function isFiniteNumber(value) {
    return typeof value === "number" && Number.isFinite(value);
  }

  function pointerIdOf(event) {
    return event && event.pointerId !== undefined ? event.pointerId : 1;
  }

  function setClass(element, name, enabled) {
    if (!element) return;
    const list = element.classList;
    if (list && typeof list.add === "function" && typeof list.remove === "function") {
      try {
        if (enabled) list.add(name);
        else list.remove(name);
        return;
      } catch {}
    }
    const current = String(element.className || "").split(/\s+/).filter(Boolean);
    const index = current.indexOf(name);
    if (enabled && index < 0) current.push(name);
    else if (!enabled && index >= 0) current.splice(index, 1);
    try { element.className = current.join(" "); } catch {}
  }

  function interactiveTarget(target, handle) {
    if (!target) return false;
    if (typeof target.closest === "function") {
      try { if (target.closest(INTERACTIVE)) return true; } catch {}
    }
    let node = target;
    for (let depth = 0; node && depth < 12; depth += 1) {
      if (node === handle) break;
      const tag = String(node.tagName || "").toLowerCase();
      if (["button", "input", "select", "textarea", "a", "label", "summary"].includes(tag)) {
        return true;
      }
      if (node.dataset && Object.prototype.hasOwnProperty.call(node.dataset, "pcMiniNoDrag")) {
        return true;
      }
      if (typeof node.getAttribute === "function") {
        try { if (node.getAttribute("data-pc-mini-no-drag") !== null) return true; } catch {}
      }
      node = node.parentNode || node.parent || null;
    }
    return false;
  }

  function attach(options) {
    if (!options || typeof options !== "object") {
      throw new TypeError("Mini drag requires an options object.");
    }
    const windowEl = options.windowEl;
    const handle = options.handle;
    if (!windowEl || !handle ||
        typeof handle.addEventListener !== "function" ||
        typeof handle.removeEventListener !== "function") {
      throw new TypeError("Mini drag requires a window element and a drag handle element.");
    }
    if (!isFiniteNumber(options.left) || !isFiniteNumber(options.top)) {
      throw new TypeError("Mini drag requires finite starting coordinates.");
    }
    if (typeof options.onCommit !== "function") {
      throw new TypeError("Mini drag requires an onCommit callback.");
    }
    for (const name of ["onStart", "onMove", "onCancel"]) {
      if (options[name] !== undefined && typeof options[name] !== "function") {
        throw new TypeError("Mini drag " + name + " must be a function.");
      }
    }

    const threshold = isFiniteNumber(options.threshold) && options.threshold >= 0
      ? options.threshold : DEFAULT_THRESHOLD;
    const raf = typeof ROOT.requestAnimationFrame === "function"
      ? ROOT.requestAnimationFrame.bind(ROOT) : null;
    const cancelRaf = typeof ROOT.cancelAnimationFrame === "function"
      ? ROOT.cancelAnimationFrame.bind(ROOT) : null;

    let currentLeft = Math.round(options.left);
    let currentTop = Math.round(options.top);
    let pointerId = null;
    let capturedId = null;
    let originX = 0;
    let originY = 0;
    let startLeft = currentLeft;
    let startTop = currentTop;
    let deltaX = 0;
    let deltaY = 0;
    let dragging = false;
    let frame = null;
    let destroyed = false;
    let appliedX = null;
    let appliedY = null;

    function applyTransform() {
      if (destroyed || !dragging) return;
      // Repeated pointer positions within one frame must not rewrite the same
      // transform or repeat the same onMove callback.
      if (appliedX === deltaX && appliedY === deltaY) return;
      appliedX = deltaX;
      appliedY = deltaY;
      try {
        windowEl.style.transform =
          "translate3d(" + deltaX + "px, " + deltaY + "px, 0)";
      } catch {}
      if (typeof options.onMove === "function") {
        try { options.onMove({ left: startLeft + deltaX, top: startTop + deltaY }); } catch {}
      }
    }

    function scheduleTransform() {
      if (!raf) {
        applyTransform();
        return;
      }
      if (frame !== null) return;
      frame = raf(() => {
        frame = null;
        if (!destroyed && dragging) applyTransform();
      });
    }

    function clearFrame() {
      if (frame !== null && cancelRaf) {
        try { cancelRaf(frame); } catch {}
      }
      frame = null;
    }

    function releaseCapture() {
      if (capturedId === null) return;
      const id = capturedId;
      capturedId = null;
      if (typeof handle.releasePointerCapture === "function") {
        try { handle.releasePointerCapture(id); } catch {}
      }
    }

    function prevent(event) {
      if (event && typeof event.preventDefault === "function") {
        try { event.preventDefault(); } catch {}
      }
    }

    function onPointerDown(event) {
      if (destroyed || pointerId !== null || !event) return;
      if (event.button !== undefined && event.button !== 0) return;
      if (event.isPrimary === false) return;
      if (interactiveTarget(event.target, handle)) return;
      const id = pointerIdOf(event);
      pointerId = id;
      dragging = false;
      deltaX = 0;
      deltaY = 0;
      appliedX = null;
      appliedY = null;
      originX = Number(event.clientX) || 0;
      originY = Number(event.clientY) || 0;
      startLeft = currentLeft;
      startTop = currentTop;
      if (typeof handle.setPointerCapture === "function") {
        try {
          handle.setPointerCapture(id);
          capturedId = id;
        } catch { capturedId = null; }
      }
      prevent(event);
    }

    function onPointerMove(event) {
      if (destroyed || pointerId === null || !event) return;
      if (pointerIdOf(event) !== pointerId) return;
      const dx = (Number(event.clientX) || 0) - originX;
      const dy = (Number(event.clientY) || 0) - originY;
      if (!dragging) {
        if (Math.abs(dx) + Math.abs(dy) <= threshold) return;
        dragging = true;
        setClass(windowEl, "pc-mini-dragging", true);
        if (typeof options.onStart === "function") {
          try { options.onStart(); } catch {}
        }
      }
      deltaX = dx;
      deltaY = dy;
      prevent(event);
      scheduleTransform();
    }

    function finish(event, cancelled) {
      if (destroyed || pointerId === null) return;
      if (event && pointerIdOf(event) !== pointerId) return;
      pointerId = null;
      clearFrame();
      releaseCapture();
      const wasDragging = dragging;
      dragging = false;
      appliedX = null;
      appliedY = null;
      setClass(windowEl, "pc-mini-dragging", false);
      if (!wasDragging) return;
      try { windowEl.style.transform = ""; } catch {}
      if (cancelled) {
        if (typeof options.onCancel === "function") {
          try { options.onCancel(); } catch {}
        }
        return;
      }
      const finalLeft = Math.round(startLeft + deltaX);
      const finalTop = Math.round(startTop + deltaY);
      currentLeft = finalLeft;
      currentTop = finalTop;
      try {
        windowEl.style.left = finalLeft + "px";
        windowEl.style.top = finalTop + "px";
      } catch {}
      try { options.onCommit({ left: finalLeft, top: finalTop }); } catch (error) {
        console.error("[Puppet Client Mini Drag] Position commit failed:", error);
      }
    }

    function onPointerUp(event) { finish(event, false); }
    function onPointerCancel(event) { finish(event, true); }
    function onLostCapture(event) { finish(event, dragging ? false : true); }

    handle.addEventListener("pointerdown", onPointerDown);
    handle.addEventListener("pointermove", onPointerMove);
    handle.addEventListener("pointerup", onPointerUp);
    handle.addEventListener("pointercancel", onPointerCancel);
    handle.addEventListener("lostpointercapture", onLostCapture);

    function destroy() {
      if (destroyed) return;
      destroyed = true;
      clearFrame();
      pointerId = null;
      dragging = false;
      releaseCapture();
      try {
        handle.removeEventListener("pointerdown", onPointerDown);
        handle.removeEventListener("pointermove", onPointerMove);
        handle.removeEventListener("pointerup", onPointerUp);
        handle.removeEventListener("pointercancel", onPointerCancel);
        handle.removeEventListener("lostpointercapture", onLostCapture);
      } catch {}
      setClass(windowEl, "pc-mini-dragging", false);
      try { windowEl.style.transform = ""; } catch {}
    }

    return Object.freeze({ destroy });
  }

  ROOT.PuppetClientMiniDrag = Object.freeze({ attach });
  console.info("[Puppet Client Mini Drag] Pointer drag controller ready.");
})();
