/* Puppet Client Universal Pinned Mini Controls UI.
 * Owns all mini-window DOM, compact widgets and scoped CSS. The window manager
 * creates one window per pinned feature through this module. Everything is
 * scoped under #pc-mini-layer so game and application styles stay untouched.
 * Design tokens are inherited on #pc-mini-layer from the shared token scope.
 */
(() => {
  "use strict";

  const ROOT = typeof window !== "undefined" ? window : globalThis;
  const STYLE_ID = "pc-mini-style";
  const LAYER_ID = "pc-mini-layer";
  const SVG_NS = "http://www.w3.org/2000/svg";
  const DEFAULT_WIDTH = 232;
  const MIN_WIDTH = 200;
  const MAX_WIDTH = 280;

  const CSS = `
#pc-mini-layer{position:fixed;left:0;top:0;width:0;height:0;overflow:visible;pointer-events:none;z-index:2147483330;font:12px/1.4 var(--pc-font);color:var(--pc-text);-webkit-font-smoothing:antialiased}
#pc-mini-layer[hidden]{display:none!important}
#pc-mini-layer [hidden]{display:none!important}
#pc-mini-layer *{box-sizing:border-box}
#pc-mini-layer .pc-mini-window{position:fixed;pointer-events:auto;display:flex;flex-direction:column;min-width:200px;max-width:280px;overflow:hidden;color:var(--pc-text);background:radial-gradient(120% 100% at 0% 0%,rgba(var(--pc-accent-rgb),.20),transparent 58%),radial-gradient(90% 70% at 100% 0%,rgba(var(--pc-soft-rgb),.05),transparent 55%),linear-gradient(180deg,var(--pc-surface-2) 0%,var(--pc-bg-panel-top) 100%);border:1px solid var(--pc-border-accent);border-radius:var(--pc-radius-md);box-shadow:inset 0 1px 0 rgba(var(--pc-soft-rgb),.16),inset 0 0 0 1px rgba(var(--pc-soft-rgb),.035),0 2px 4px rgba(var(--pc-ink-rgb),.4),0 16px 34px -14px rgba(var(--pc-ink-rgb),.85),0 0 0 1px rgba(var(--pc-ink-rgb),.35);font:12px/1.4 var(--pc-font);outline:none;transition:border-color var(--pc-ease),box-shadow var(--pc-ease)}
#pc-mini-layer .pc-mini-window:focus-visible{border-color:var(--pc-accent-text);box-shadow:0 0 0 2px var(--pc-bg),0 0 0 4px var(--pc-accent-text),0 16px 34px -14px rgba(var(--pc-ink-rgb),.85)}
#pc-mini-layer .pc-mini-window.pc-mini-dragging{border-color:var(--pc-accent-hover);box-shadow:inset 0 1px 0 rgba(var(--pc-soft-rgb),.2),0 4px 10px rgba(var(--pc-ink-rgb),.5),0 24px 48px -18px rgba(var(--pc-ink-rgb),.9),0 0 0 1px rgba(var(--pc-accent-rgb),.35);transition:none}
#pc-mini-layer .pc-mini-header{display:flex;align-items:stretch;gap:2px;min-height:34px;padding:0 4px 0 0;background:linear-gradient(180deg,rgba(var(--pc-soft-rgb),.10),rgba(var(--pc-soft-rgb),.02) 46%,transparent),linear-gradient(180deg,var(--pc-bg-header) 0%,var(--pc-bg-header-deep) 100%);border-bottom:1px solid var(--pc-border-soft);box-shadow:inset 0 1px 0 rgba(var(--pc-soft-rgb),.13),inset 0 -1px 0 rgba(var(--pc-accent-rgb),.13)}
#pc-mini-layer .pc-mini-handle{flex:1 1 auto;min-width:0;display:flex;align-items:center;gap:7px;padding:0 6px 0 8px;cursor:grab;touch-action:none;user-select:none;-webkit-user-select:none;border-radius:var(--pc-radius-sm);transition:background var(--pc-ease)}
#pc-mini-layer .pc-mini-handle:hover{background:rgba(var(--pc-soft-rgb),.045)}
#pc-mini-layer .pc-mini-dragging .pc-mini-handle{cursor:grabbing}
#pc-mini-layer .pc-mini-grip{flex:0 0 auto;width:7px;height:14px;background-image:radial-gradient(circle,var(--pc-accent-text) 1px,transparent 1.35px);background-size:4px 5px;background-repeat:repeat;opacity:.78}
#pc-mini-layer .pc-mini-heading{display:grid;gap:0;min-width:0;flex:1 1 auto}
#pc-mini-layer .pc-mini-title{display:block;font-size:11.5px;font-weight:700;letter-spacing:-.005em;line-height:1.3;color:var(--pc-text);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
#pc-mini-layer .pc-mini-subtitle{display:block;font-size:9.5px;font-weight:500;letter-spacing:.015em;line-height:1.2;color:var(--pc-text-3);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;margin-top:-1px}
#pc-mini-layer .pc-mini-actions{display:flex;align-items:center;gap:1px;flex:0 0 auto}
#pc-mini-layer .pc-mini-action{appearance:none;-webkit-appearance:none;width:26px;height:26px;display:grid;place-items:center;padding:0;border:1px solid transparent;border-radius:6px;background:transparent;color:var(--pc-text-3);cursor:pointer;font:inherit;line-height:1;transition:background var(--pc-ease),color var(--pc-ease),border-color var(--pc-ease),box-shadow var(--pc-ease)}
#pc-mini-layer .pc-mini-action:hover{color:var(--pc-accent-soft);background:linear-gradient(180deg,rgba(var(--pc-accent-rgb),.24),rgba(var(--pc-accent-rgb),.09));border-color:var(--pc-border-accent);box-shadow:inset 0 1px 0 rgba(var(--pc-soft-rgb),.13)}
#pc-mini-layer .pc-mini-action:active{background:var(--pc-accent-tint-strong);color:var(--pc-accent-soft);transform:translateY(1px)}
#pc-mini-layer .pc-mini-action:focus-visible{outline:none;border-color:var(--pc-accent);box-shadow:0 0 0 2px var(--pc-bg),0 0 0 4px var(--pc-accent-text)}
#pc-mini-layer .pc-mini-icon{display:block;width:14px;height:14px;pointer-events:none}
#pc-mini-layer .pc-mini-glyph{font-size:11.5px;font-weight:700;line-height:1;pointer-events:none}
#pc-mini-layer .pc-mini-body{display:grid;gap:7px;padding:9px 10px 10px;min-width:0;max-height:min(360px,64vh);overflow-y:auto;overflow-x:hidden;overscroll-behavior:contain;scrollbar-width:thin;scrollbar-color:var(--pc-scrollbar) transparent}
#pc-mini-layer .pc-mini-body:empty{display:none}
#pc-mini-layer .pc-mini-body>*{min-width:0}
#pc-mini-layer .pc-mini-body::-webkit-scrollbar{width:6px;height:6px}
#pc-mini-layer .pc-mini-body::-webkit-scrollbar-thumb{background:var(--pc-scrollbar);border:1px solid transparent;background-clip:padding-box;border-radius:99px}
#pc-mini-layer .pc-mini-body::-webkit-scrollbar-thumb:hover{background:var(--pc-scrollbar-hover);border:1px solid transparent;background-clip:padding-box}
#pc-mini-layer .pc-mini-body::-webkit-scrollbar-track{background:transparent}
#pc-mini-layer .pc-mini-status{margin:0;padding:0 10px 8px;font-size:10px;line-height:1.35;color:var(--pc-text-3);overflow-wrap:anywhere}
#pc-mini-layer .pc-mini-body:empty+.pc-mini-status{padding-top:9px}
#pc-mini-layer .pc-mini-widget{display:block;min-width:0;margin:0}
#pc-mini-layer .pc-mini-field{display:grid;gap:4px;min-width:0}
#pc-mini-layer .pc-mini-field-head{display:flex;align-items:baseline;justify-content:space-between;gap:8px;min-width:0}
#pc-mini-layer .pc-mini-label{font-size:11px;font-weight:600;line-height:1.3;letter-spacing:.005em;color:var(--pc-text-2);overflow-wrap:anywhere}
#pc-mini-layer .pc-mini-value{display:inline-flex;align-items:center;min-height:17px;padding:0 6px;border:1px solid var(--pc-accent-tint-strong);border-radius:var(--pc-radius-pill);background:var(--pc-accent-tint);color:var(--pc-accent-text);font-size:10px;font-weight:700;font-variant-numeric:tabular-nums;line-height:1.25;white-space:nowrap;box-shadow:inset 0 1px 0 rgba(var(--pc-soft-rgb),.07)}
#pc-mini-layer .pc-mini-toggle-row{display:flex;align-items:center;justify-content:space-between;gap:9px;min-height:30px;padding:5px 8px;border:1px solid var(--pc-border);border-radius:var(--pc-radius-sm);background:linear-gradient(180deg,var(--pc-surface-2),var(--pc-surface-1));box-shadow:inset 0 1px 0 var(--pc-highlight);cursor:pointer;transition:background var(--pc-ease),border-color var(--pc-ease),box-shadow var(--pc-ease)}
#pc-mini-layer .pc-mini-toggle-row:hover{border-color:var(--pc-border-strong);background:linear-gradient(180deg,var(--pc-surface-3),var(--pc-surface-2));box-shadow:inset 0 1px 0 var(--pc-highlight-strong)}
#pc-mini-layer .pc-mini-toggle-row:has(.pc-mini-toggle:checked){border-color:var(--pc-border-accent);background:radial-gradient(120% 150% at 0% 0%,rgba(var(--pc-accent-rgb),.20),transparent 62%),linear-gradient(180deg,rgba(var(--pc-accent-rgb),.30),var(--pc-selected-to));box-shadow:inset 3px 0 0 var(--pc-accent),inset 0 1px 0 var(--pc-highlight-strong)}
#pc-mini-layer .pc-mini-toggle-row:has(.pc-mini-toggle:checked):hover{border-color:var(--pc-accent-text);background:radial-gradient(120% 150% at 0% 0%,rgba(var(--pc-accent-rgb),.26),transparent 62%),linear-gradient(180deg,rgba(var(--pc-accent-rgb),.36),var(--pc-selected-to))}
#pc-mini-layer .pc-mini-toggle-row:has(.pc-mini-toggle:checked) .pc-mini-label{color:var(--pc-accent-soft)}
#pc-mini-layer .pc-mini-toggle-row:has(.pc-mini-toggle:disabled){cursor:not-allowed;border-color:var(--pc-border);background:var(--pc-surface-1);box-shadow:none}
#pc-mini-layer .pc-mini-toggle-row:has(.pc-mini-toggle:disabled) .pc-mini-label,#pc-mini-layer .pc-mini-toggle-row:has(.pc-mini-toggle:disabled) .pc-mini-desc{color:var(--pc-text-disabled)}
#pc-mini-layer .pc-mini-copy{display:grid;gap:1px;min-width:0;flex:1 1 auto}
#pc-mini-layer .pc-mini-desc{font-size:10px;line-height:1.35;color:var(--pc-text-3);overflow-wrap:anywhere}
#pc-mini-layer .pc-mini-toggle{appearance:none;-webkit-appearance:none;flex:0 0 auto;position:relative;width:34px;height:19px;margin:0;padding:0;border-radius:99px;border:1px solid var(--pc-border-strong);background:linear-gradient(180deg,var(--pc-bg-deep),var(--pc-surface-2));box-shadow:inset 0 1px 2px rgba(var(--pc-ink-rgb),.6),0 1px 0 rgba(var(--pc-soft-rgb),.04);cursor:pointer;transition:background var(--pc-ease),border-color var(--pc-ease),box-shadow var(--pc-ease)}
#pc-mini-layer .pc-mini-toggle::after{content:"";position:absolute;left:2px;top:2px;width:13px;height:13px;border-radius:50%;background:linear-gradient(180deg,var(--pc-accent-ink),var(--pc-text-2));box-shadow:0 1px 2px rgba(var(--pc-ink-rgb),.55),0 0 0 .5px rgba(var(--pc-ink-rgb),.25);transition:transform var(--pc-ease),background var(--pc-ease)}
#pc-mini-layer .pc-mini-toggle:checked{background:linear-gradient(180deg,var(--pc-accent-grad-from),var(--pc-accent-grad-to));border-color:var(--pc-accent);box-shadow:inset 0 1px 0 rgba(var(--pc-soft-rgb),.34),0 1px 5px rgba(var(--pc-ink-rgb),.4),0 0 10px -3px rgba(var(--pc-accent-rgb),.6)}
#pc-mini-layer .pc-mini-toggle:checked::after{transform:translateX(15px);background:linear-gradient(180deg,var(--pc-accent-ink),var(--pc-accent-soft));box-shadow:0 1px 3px rgba(var(--pc-ink-rgb),.5),inset 0 1px 0 rgba(255,255,255,.65)}
#pc-mini-layer .pc-mini-toggle:hover:not(:disabled){border-color:var(--pc-accent-text)}
#pc-mini-layer .pc-mini-toggle:active:not(:disabled)::after{background:var(--pc-accent-ink)}
#pc-mini-layer .pc-mini-toggle:focus-visible{outline:none;box-shadow:0 0 0 2px var(--pc-bg),0 0 0 3.5px var(--pc-accent-text)}
#pc-mini-layer .pc-mini-toggle:disabled{opacity:.5;cursor:not-allowed}
#pc-mini-layer .pc-mini-range-wrap{display:block;min-width:0;padding:0 1px}
#pc-mini-layer .pc-mini-range{--pc-mini-fill:0%;appearance:none;-webkit-appearance:none;display:block;width:100%;height:22px;margin:0;padding:0;border:0;border-radius:99px;background:transparent;cursor:pointer;outline:none}
#pc-mini-layer .pc-mini-range::-webkit-slider-runnable-track{height:5px;border-radius:99px;border:1px solid rgba(var(--pc-soft-rgb),.14);background:linear-gradient(90deg,var(--pc-accent-grad-to) 0,var(--pc-accent) var(--pc-mini-fill,0%),var(--pc-surface-3) var(--pc-mini-fill,0%),var(--pc-surface-3) 100%);box-shadow:inset 0 1px 2px rgba(var(--pc-ink-rgb),.55)}
#pc-mini-layer .pc-mini-range::-webkit-slider-thumb{-webkit-appearance:none;width:14px;height:14px;margin-top:-5px;border-radius:50%;border:2px solid var(--pc-bg);background:radial-gradient(circle at 35% 28%,var(--pc-accent-soft) 0%,var(--pc-accent-text) 32%,var(--pc-accent) 78%,var(--pc-accent-strong) 100%);box-shadow:0 1px 3px rgba(var(--pc-ink-rgb),.55),inset 0 1px 0 rgba(255,255,255,.32);transition:box-shadow var(--pc-ease)}
#pc-mini-layer .pc-mini-range:hover:not(:disabled)::-webkit-slider-thumb{box-shadow:0 0 0 3px rgba(var(--pc-accent-rgb),.22),0 1px 3px rgba(var(--pc-ink-rgb),.5)}
#pc-mini-layer .pc-mini-range:focus-visible{box-shadow:0 0 0 2px var(--pc-bg),0 0 0 4px var(--pc-accent-text)}
#pc-mini-layer .pc-mini-range::-moz-range-track{height:5px;border-radius:99px;border:1px solid rgba(var(--pc-soft-rgb),.14);background:linear-gradient(180deg,var(--pc-bg-sidebar),var(--pc-surface-3));box-shadow:inset 0 1px 2px rgba(var(--pc-ink-rgb),.55)}
#pc-mini-layer .pc-mini-range::-moz-range-progress{height:5px;border-radius:99px;background:linear-gradient(90deg,var(--pc-accent-grad-to),var(--pc-accent-grad-from))}
#pc-mini-layer .pc-mini-range::-moz-range-thumb{width:14px;height:14px;border-radius:50%;border:2px solid var(--pc-bg);background:radial-gradient(circle at 35% 28%,var(--pc-accent-soft) 0%,var(--pc-accent-text) 32%,var(--pc-accent) 78%,var(--pc-accent-strong) 100%);box-shadow:0 1px 3px rgba(var(--pc-ink-rgb),.55),inset 0 1px 0 rgba(255,255,255,.32)}
#pc-mini-layer .pc-mini-range:disabled{opacity:.45;cursor:not-allowed}
#pc-mini-layer .pc-mini-select{width:100%;min-height:28px;padding:4px 24px 4px 8px;appearance:none;-webkit-appearance:none;outline:none;color:var(--pc-text);font:600 11.5px/1.3 var(--pc-font);border:1px solid var(--pc-border);border-radius:var(--pc-radius-sm);background-color:var(--pc-surface-1);background-image:linear-gradient(45deg,transparent 50%,var(--pc-accent-text) 50%),linear-gradient(135deg,var(--pc-accent-text) 50%,transparent 50%),linear-gradient(180deg,var(--pc-surface-2),var(--pc-surface-1));background-position:calc(100% - 13px) calc(50% - 1px),calc(100% - 9px) calc(50% - 1px),0 0;background-size:4px 4px,4px 4px,100% 100%;background-repeat:no-repeat;box-shadow:inset 0 1px 0 rgba(var(--pc-soft-rgb),.05),inset 0 1px 2px rgba(var(--pc-ink-rgb),.28);cursor:pointer;transition:border-color var(--pc-ease),box-shadow var(--pc-ease)}
#pc-mini-layer .pc-mini-select:hover:not(:disabled){border-color:var(--pc-border-accent)}
#pc-mini-layer .pc-mini-select:focus-visible{border-color:var(--pc-accent);box-shadow:0 0 0 2px var(--pc-bg),0 0 0 4px var(--pc-accent-text)}
#pc-mini-layer .pc-mini-select:disabled{opacity:.72;color:var(--pc-text-disabled);border-color:var(--pc-border);cursor:not-allowed}
#pc-mini-layer .pc-mini-segmented{display:flex;flex-wrap:wrap;gap:3px;padding:2px;min-width:0;border:1px solid var(--pc-border-soft);border-radius:var(--pc-radius-sm);background:linear-gradient(180deg,var(--pc-well-bg),var(--pc-surface-1));box-shadow:inset 0 1px 2px rgba(var(--pc-ink-rgb),.4)}
#pc-mini-layer .pc-mini-segment{flex:1 1 auto;min-width:0;min-height:24px;padding:2px 7px;appearance:none;-webkit-appearance:none;border:1px solid transparent;border-radius:5px;background:transparent;color:var(--pc-text-3);font:600 10.5px/1.2 var(--pc-font);cursor:pointer;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;transition:background var(--pc-ease),color var(--pc-ease),border-color var(--pc-ease),box-shadow var(--pc-ease)}
#pc-mini-layer .pc-mini-segment:hover:not(:disabled){color:var(--pc-text);background:rgba(var(--pc-soft-rgb),.07);border-color:var(--pc-border-soft)}
#pc-mini-layer .pc-mini-segment[aria-pressed="true"]{color:var(--pc-accent-soft);border-color:var(--pc-border-accent);background:linear-gradient(180deg,rgba(var(--pc-accent-rgb),.36),rgba(var(--pc-accent-rgb),.16));box-shadow:inset 0 1px 0 rgba(var(--pc-soft-rgb),.14),0 1px 5px -2px rgba(var(--pc-ink-rgb),.5)}
#pc-mini-layer .pc-mini-segment:focus-visible{outline:none;border-color:var(--pc-accent);box-shadow:0 0 0 2px var(--pc-bg),0 0 0 3.5px var(--pc-accent-text)}
#pc-mini-layer .pc-mini-segment:disabled{opacity:.45;cursor:not-allowed}
#pc-mini-layer .pc-mini-input{display:block;width:100%;min-width:0;min-height:28px;padding:4px 8px;border:1px solid var(--pc-border);border-radius:var(--pc-radius-sm);background:linear-gradient(180deg,var(--pc-bg-deep),var(--pc-surface-1));color:var(--pc-text);font:600 11.5px/1.35 var(--pc-font);box-shadow:inset 0 1px 2px rgba(var(--pc-ink-rgb),.42),inset 0 0 0 1px rgba(var(--pc-ink-rgb),.12);outline:none;transition:border-color var(--pc-ease),box-shadow var(--pc-ease)}
#pc-mini-layer .pc-mini-input:hover:not(:disabled){border-color:var(--pc-border-accent)}
#pc-mini-layer .pc-mini-input:focus-visible{border-color:var(--pc-accent);box-shadow:0 0 0 2px var(--pc-bg),0 0 0 4px var(--pc-accent-text),inset 0 1px 2px rgba(var(--pc-ink-rgb),.42)}
#pc-mini-layer .pc-mini-input:disabled{opacity:.75;color:var(--pc-text-disabled);border-color:var(--pc-border);background:var(--pc-surface-1);cursor:not-allowed}
#pc-mini-layer .pc-mini-input::placeholder{color:var(--pc-text-3);opacity:.85}
#pc-mini-layer .pc-mini-number-wrap{display:flex;align-items:center;gap:6px;min-width:0}
#pc-mini-layer .pc-mini-number{width:100%;min-width:0;font-variant-numeric:tabular-nums;font-weight:700;font-size:12px;text-align:right}
#pc-mini-layer .pc-mini-unit{flex:0 0 auto;font-size:10.5px;font-weight:600;line-height:1.2;color:var(--pc-text-3);white-space:nowrap}
#pc-mini-layer .pc-mini-text{line-height:1.45;resize:none}
#pc-mini-layer textarea.pc-mini-text{min-height:54px;resize:vertical}
#pc-mini-layer .pc-mini-button{display:inline-flex;align-items:center;justify-content:center;gap:5px;width:100%;min-height:29px;padding:0 10px;appearance:none;-webkit-appearance:none;border:1px solid var(--pc-border-strong);border-radius:var(--pc-radius-sm);background:linear-gradient(180deg,var(--pc-surface-2),var(--pc-surface-1));color:var(--pc-text);font:600 11px/1 var(--pc-font);letter-spacing:.005em;cursor:pointer;white-space:nowrap;box-shadow:inset 0 1px 0 var(--pc-highlight),0 1px 2px rgba(var(--pc-ink-rgb),.32);text-shadow:0 1px 0 rgba(var(--pc-ink-rgb),.22);transition:background var(--pc-ease),border-color var(--pc-ease),color var(--pc-ease),box-shadow var(--pc-ease),transform var(--pc-ease)}
#pc-mini-layer .pc-mini-button:hover:not(:disabled){background:linear-gradient(180deg,var(--pc-surface-hover),var(--pc-surface-2));border-color:var(--pc-border-accent);box-shadow:inset 0 1px 0 var(--pc-highlight-strong),0 3px 8px rgba(var(--pc-ink-rgb),.35)}
#pc-mini-layer .pc-mini-button:active:not(:disabled){background:var(--pc-surface-active);box-shadow:inset 0 2px 4px rgba(var(--pc-ink-rgb),.5);transform:translateY(1px)}
#pc-mini-layer .pc-mini-button:focus-visible{outline:none;border-color:var(--pc-accent);box-shadow:0 0 0 2px var(--pc-bg),0 0 0 4px var(--pc-accent-text)}
#pc-mini-layer .pc-mini-button:disabled{opacity:1;background:var(--pc-surface-1);border-color:var(--pc-border);color:var(--pc-text-disabled);cursor:not-allowed;box-shadow:none;text-shadow:none;transform:none}
#pc-mini-layer .pc-mini-button--primary{background:linear-gradient(180deg,var(--pc-accent-grad-from),var(--pc-accent-grad-to));border-color:var(--pc-accent-strong);color:var(--pc-accent-ink);text-shadow:0 1px 1px rgba(60,8,35,.35);box-shadow:inset 0 1px 0 rgba(var(--pc-soft-rgb),.38),inset 0 -1px 0 rgba(var(--pc-ink-rgb),.28),0 4px 12px -5px rgba(var(--pc-accent-rgb),.6)}
#pc-mini-layer .pc-mini-button--primary:hover:not(:disabled){background:linear-gradient(180deg,var(--pc-accent-grad-hover-from),var(--pc-accent-grad-hover-to));border-color:var(--pc-accent-hover);color:var(--pc-accent-ink);box-shadow:inset 0 1px 0 rgba(var(--pc-soft-rgb),.44),0 6px 16px -5px rgba(var(--pc-accent-rgb),.65)}
#pc-mini-layer .pc-mini-button--ghost{background:transparent;border-color:transparent;color:var(--pc-text-2);box-shadow:none;text-shadow:none}
#pc-mini-layer .pc-mini-button--ghost:hover:not(:disabled){background:linear-gradient(180deg,rgba(var(--pc-soft-rgb),.08),rgba(var(--pc-soft-rgb),.035));border-color:var(--pc-border-soft);color:var(--pc-text);box-shadow:none}
#pc-mini-layer .pc-mini-button--ghost:active:not(:disabled){background:var(--pc-surface-2);color:var(--pc-text);transform:none}
#pc-mini-layer .pc-mini-message{margin:0;padding:8px 9px;border:1px solid var(--pc-border-soft);border-left:3px solid var(--pc-accent);border-radius:var(--pc-radius-sm);background:var(--pc-well-bg);color:var(--pc-text-2);font-size:10.5px;line-height:1.45;overflow-wrap:anywhere;box-shadow:inset 0 1px 0 rgba(var(--pc-soft-rgb),.04)}
#pc-mini-layer .pc-mini-note{margin:0;padding-left:7px;border-left:2px solid var(--pc-border-soft);font-size:10px;line-height:1.4;color:var(--pc-text-3);overflow-wrap:anywhere}
@media (prefers-reduced-motion:reduce){#pc-mini-layer .pc-mini-window,#pc-mini-layer .pc-mini-handle,#pc-mini-layer .pc-mini-action,#pc-mini-layer .pc-mini-toggle,#pc-mini-layer .pc-mini-toggle::after,#pc-mini-layer .pc-mini-range::-webkit-slider-thumb,#pc-mini-layer .pc-mini-select,#pc-mini-layer .pc-mini-segment,#pc-mini-layer .pc-mini-input,#pc-mini-layer .pc-mini-button{transition:none}}
@media (forced-colors:active){#pc-mini-layer .pc-mini-action:focus-visible,#pc-mini-layer .pc-mini-toggle:focus-visible,#pc-mini-layer .pc-mini-range:focus-visible,#pc-mini-layer .pc-mini-select:focus-visible,#pc-mini-layer .pc-mini-segment:focus-visible,#pc-mini-layer .pc-mini-input:focus-visible,#pc-mini-layer .pc-mini-button:focus-visible{outline:2px solid Highlight;outline-offset:2px}}
`;

  function doc() {
    return ROOT.document || null;
  }

  function make(d, tag, className, value) {
    const node = d.createElement(tag);
    if (className) node.className = className;
    if (value !== undefined) node.textContent = String(value);
    return node;
  }

  function setText(node, value) {
    if (!node) return;
    const next = value == null ? "" : String(value);
    if (node.textContent !== next) node.textContent = next;
  }

  function appendAll(node, ...children) {
    if (!node) return;
    if (typeof node.append === "function") {
      node.append(...children);
      return;
    }
    if (typeof node.appendChild !== "function") return;
    for (const child of children) {
      if (child != null) node.appendChild(child);
    }
  }

  function setAttr(node, name, value) {
    if (!node || typeof node.setAttribute !== "function") return;
    if (value === undefined || value === null) {
      if (typeof node.removeAttribute === "function") node.removeAttribute(name);
      return;
    }
    if (typeof node.getAttribute === "function" && node.getAttribute(name) === String(value)) return;
    node.setAttribute(name, String(value));
  }

  function removeNode(node) {
    if (!node) return;
    try { node.remove?.(); } catch {}
    try {
      if (node.parentNode && typeof node.parentNode.removeChild === "function") {
        node.parentNode.removeChild(node);
      }
    } catch {}
  }

  function findById(d, id) {
    if (!d) return null;
    try {
      if (typeof d.getElementById === "function") {
        const found = d.getElementById(id);
        if (found) return found;
      }
    } catch {}
    const roots = [d.head, d.body];
    for (const root of roots) {
      if (!root) continue;
      const children = root.children;
      if (!children) continue;
      try {
        for (let i = 0; i < children.length; i += 1) {
          const child = children[i];
          if (child && child.id === id) return child;
        }
      } catch {}
    }
    return null;
  }

  function ensureStyle() {
    const d = doc();
    if (!d || !d.head || typeof d.createElement !== "function") return null;
    let style = findById(d, STYLE_ID);
    if (!style) {
      style = d.createElement("style");
      style.id = STYLE_ID;
      style.textContent = CSS;
      d.head.appendChild(style);
    } else if (style.textContent !== CSS) {
      style.textContent = CSS;
    }
    return style;
  }

  function releaseStyle() {
    const d = doc();
    if (!d) return;
    const style = findById(d, STYLE_ID);
    if (style) removeNode(style);
  }

  function createLayer() {
    const d = doc();
    if (!d || !d.body || typeof d.createElement !== "function") return null;
    const existing = findById(d, LAYER_ID);
    if (existing) return existing;
    const layer = d.createElement("div");
    layer.id = LAYER_ID;
    layer.className = "pc-mini-layer";
    setAttr(layer, "aria-label", "Pinned quick controls");
    d.body.appendChild(layer);
    return layer;
  }

  function destroyLayer(layer) {
    if (!layer) return;
    const d = doc();
    const target = layer || (d ? findById(d, LAYER_ID) : null);
    removeNode(target);
  }

  function clampWidth(value) {
    const n = Number(value);
    if (!Number.isFinite(n)) return DEFAULT_WIDTH;
    return Math.max(MIN_WIDTH, Math.min(MAX_WIDTH, Math.round(n)));
  }

  function svgIcon(d, name) {
    const glyph = name === "unpin" ? "✕" : "↗";
    if (!d || typeof d.createElementNS !== "function") {
      return make(d, "span", "pc-mini-glyph", glyph);
    }
    try {
      const svg = d.createElementNS(SVG_NS, "svg");
      svg.setAttribute("viewBox", "0 0 16 16");
      svg.setAttribute("width", "14");
      svg.setAttribute("height", "14");
      svg.setAttribute("aria-hidden", "true");
      svg.setAttribute("focusable", "false");
      svg.setAttribute("class", "pc-mini-icon pc-mini-icon--" + name);
      const paths = name === "unpin"
        ? [
            "M5.2 2.8h5.6M6.5 2.8l-.5 3.1-1.7 1.7v1.1h7.4V7.6L10 5.9l-.5-3.1M8 8.7v4.6M2.6 2.6l10.8 10.8"
          ]
        : [
            "M9.4 2.6h4v4M13.4 2.6 7.6 8.4M12.6 9.6v2.7a1.1 1.1 0 0 1-1.1 1.1H3.7a1.1 1.1 0 0 1-1.1-1.1V4.5a1.1 1.1 0 0 1 1.1-1.1h2.7"
          ];
      for (const pathData of paths) {
        const path = d.createElementNS(SVG_NS, "path");
        path.setAttribute("d", pathData);
        path.setAttribute("fill", "none");
        path.setAttribute("stroke", "currentColor");
        path.setAttribute("stroke-width", "1.5");
        path.setAttribute("stroke-linecap", "round");
        path.setAttribute("stroke-linejoin", "round");
        svg.appendChild(path);
      }
      return svg;
    } catch {
      return make(d, "span", "pc-mini-glyph", glyph);
    }
  }

  function createWindow(options = {}) {
    const d = doc();
    if (!d || typeof d.createElement !== "function") return null;
    const id = String(options.id || "");
    const initialTitle = String(options.title || id || "Controls");
    const width = clampWidth(options.width);
    const onUnpin = typeof options.onUnpin === "function" ? options.onUnpin : null;
    const onOpenFull = typeof options.onOpenFull === "function" ? options.onOpenFull : null;
    const onFocus = typeof options.onFocus === "function" ? options.onFocus : null;

    const root = make(d, "section", "pc-mini-window");
    root.setAttribute("role", "region");
    root.setAttribute("tabindex", "-1");
    if (id) root.setAttribute("data-control", id);
    root.setAttribute("aria-label", initialTitle + " quick controls");
    if (root.dataset) root.dataset.control = id;
    if (root.style) root.style.width = width + "px";

    const header = make(d, "header", "pc-mini-header");
    const handle = make(d, "div", "pc-mini-handle");
    handle.setAttribute("data-pc-mini-drag", "");
    const grip = make(d, "span", "pc-mini-grip");
    grip.setAttribute("aria-hidden", "true");
    const heading = make(d, "span", "pc-mini-heading");
    const titleEl = make(d, "span", "pc-mini-title", initialTitle);
    const subtitleEl = make(d, "span", "pc-mini-subtitle");
    subtitleEl.hidden = true;
    appendAll(heading, titleEl, subtitleEl);
    appendAll(handle, grip, heading);

    const actions = make(d, "div", "pc-mini-actions");
    const openButton = make(d, "button", "pc-mini-action pc-mini-open");
    openButton.type = "button";
    openButton.setAttribute("title", "Open full controls");
    openButton.setAttribute("aria-label", "Open " + initialTitle + " in full controls");
    openButton.setAttribute("data-pc-mini-no-drag", "");
    openButton.appendChild(svgIcon(d, "open"));
    const unpinButton = make(d, "button", "pc-mini-action pc-mini-unpin");
    unpinButton.type = "button";
    unpinButton.setAttribute("title", "Unpin quick controls");
    unpinButton.setAttribute("aria-label", "Unpin " + initialTitle);
    unpinButton.setAttribute("data-pc-mini-no-drag", "");
    unpinButton.appendChild(svgIcon(d, "unpin"));
    appendAll(actions, openButton, unpinButton);
    appendAll(header, handle, actions);

    const body = make(d, "div", "pc-mini-body");
    const status = make(d, "p", "pc-mini-status");
    status.setAttribute("aria-live", "polite");
    status.hidden = true;
    appendAll(root, header, body, status);

    const openClick = () => { if (onOpenFull) onOpenFull(); };
    const unpinClick = () => { if (onUnpin) onUnpin(); };
    const focusHandler = () => { if (onFocus) onFocus(); };
    openButton.addEventListener("click", openClick);
    unpinButton.addEventListener("click", unpinClick);
    root.addEventListener("pointerdown", focusHandler);
    root.addEventListener("focusin", focusHandler);

    let currentTitle = initialTitle;
    let destroyed = false;

    function setTitle(value) {
      const next = String(value == null || value === "" ? id : value);
      if (next === currentTitle) return;
      currentTitle = next;
      setText(titleEl, next);
      setAttr(root, "aria-label", next + " quick controls");
      setAttr(openButton, "aria-label", "Open " + next + " in full controls");
      setAttr(unpinButton, "aria-label", "Unpin " + next);
    }

    function setSubtitle(value) {
      const next = value == null ? "" : String(value);
      setText(subtitleEl, next);
      subtitleEl.hidden = !next;
    }

    function setStatus(value) {
      const next = value == null ? "" : String(value);
      setText(status, next);
      status.hidden = !next;
    }

    if (options.subtitle) setSubtitle(options.subtitle);

    function destroy() {
      if (destroyed) return;
      destroyed = true;
      try { openButton.removeEventListener("click", openClick); } catch {}
      try { unpinButton.removeEventListener("click", unpinClick); } catch {}
      try { root.removeEventListener("pointerdown", focusHandler); } catch {}
      try { root.removeEventListener("focusin", focusHandler); } catch {}
      removeNode(root);
    }

    return Object.freeze({
      root, header, handle, titleEl, subtitleEl, actions, openButton, unpinButton,
      body, status, setTitle, setSubtitle, setStatus, destroy
    });
  }

  function normalizeOptions(options) {
    const list = Array.isArray(options) ? options : [];
    const result = [];
    for (const raw of list) {
      if (raw && typeof raw === "object") {
        result.push({
          value: raw.value,
          label: raw.label == null ? String(raw.value == null ? "" : raw.value) : String(raw.label),
          title: raw.title == null ? null : String(raw.title)
        });
      } else {
        result.push({ value: raw, label: String(raw == null ? "" : raw), title: null });
      }
    }
    return result;
  }

  function isFocused(el) {
    try {
      const owner = el && el.ownerDocument;
      return !!(owner && owner.activeElement === el);
    } catch {
      return false;
    }
  }

  function createWidget(descriptor, handlers) {
    const d = doc();
    const spec = descriptor && typeof descriptor === "object" ? descriptor : {};
    const callbacks = handlers && typeof handlers === "object" ? handlers : {};
    const type = String(spec.type || "");
    const onChange = typeof callbacks.onChange === "function" ? callbacks.onChange : () => {};
    const onInput = typeof callbacks.onInput === "function" ? callbacks.onInput : null;
    const onClick = typeof callbacks.onClick === "function" ? callbacks.onClick : () => {};
    if (!d || typeof d.createElement !== "function") {
      return {
        element: null,
        update() {},
        destroy() {}
      };
    }

    if (type === "toggle") {
      const label = spec.label == null ? "" : String(spec.label);
      const row = make(d, "label", "pc-mini-widget pc-mini-toggle-row");
      if (spec.title) row.setAttribute("title", String(spec.title));
      const copy = make(d, "span", "pc-mini-copy");
      copy.appendChild(make(d, "span", "pc-mini-label", label));
      if (spec.description) copy.appendChild(make(d, "span", "pc-mini-desc", String(spec.description)));
      const input = make(d, "input", "pc-mini-toggle");
      input.type = "checkbox";
      input.setAttribute("role", "switch");
      input.setAttribute("aria-label", label);
      const change = () => onChange(input.checked === true);
      input.addEventListener("change", change);
      appendAll(row, copy, input);
      return {
        element: row,
        update(value, disabled) {
          input.checked = value === true;
          input.disabled = disabled === true;
        },
        destroy() {
          try { input.removeEventListener("change", change); } catch {}
          removeNode(row);
        }
      };
    }

    if (type === "range") {
      const label = spec.label == null ? "" : String(spec.label);
      const min = Number.isFinite(Number(spec.min)) ? Number(spec.min) : 0;
      const maxRaw = Number(spec.max);
      const max = Number.isFinite(maxRaw) ? maxRaw : 100;
      const stepRaw = Number(spec.step);
      const step = Number.isFinite(stepRaw) && stepRaw > 0 ? stepRaw : 1;
      const format = typeof spec.format === "function" ? spec.format : value => String(value);
      const field = make(d, "div", "pc-mini-widget pc-mini-field pc-mini-range-field");
      if (spec.title) field.setAttribute("title", String(spec.title));
      const head = make(d, "div", "pc-mini-field-head");
      const valueEl = make(d, "span", "pc-mini-value");
      appendAll(head, make(d, "span", "pc-mini-label", label), valueEl);
      const wrap = make(d, "span", "pc-mini-range-wrap");
      const input = make(d, "input", "pc-mini-range");
      input.type = "range";
      input.min = String(min);
      input.max = String(max);
      input.step = String(step);
      input.setAttribute("aria-label", label);
      wrap.appendChild(input);
      appendAll(field, head, wrap);
      let lastValue = min;
      const paint = value => {
        const numeric = Number(value);
        if (!Number.isFinite(numeric)) return;
        let text = "";
        try { text = String(format(numeric)); } catch { text = String(numeric); }
        setText(valueEl, text);
        const span = max - min;
        const pct = span > 0 ? Math.max(0, Math.min(100, ((numeric - min) / span) * 100)) : 0;
        try {
          if (input.style && typeof input.style.setProperty === "function") {
            input.style.setProperty("--pc-mini-fill", pct.toFixed(1) + "%");
          }
        } catch {}
      };
      const onRangeInput = () => {
        const numeric = Number(input.value);
        if (!Number.isFinite(numeric)) return;
        paint(numeric);
        if (onInput) onInput(numeric);
      };
      const onRangeChange = () => {
        const numeric = Number(input.value);
        if (!Number.isFinite(numeric)) return;
        lastValue = numeric;
        paint(numeric);
        onChange(numeric);
      };
      input.addEventListener("input", onRangeInput);
      input.addEventListener("change", onRangeChange);
      return {
        element: field,
        update(value, disabled) {
          const numeric = Number.isFinite(Number(value)) ? Number(value) : min;
          input.disabled = disabled === true;
          if (!isFocused(input)) {
            input.value = String(numeric);
            lastValue = numeric;
            paint(numeric);
          } else {
            paint(Number.isFinite(Number(input.value)) ? Number(input.value) : lastValue);
          }
        },
        destroy() {
          try { input.removeEventListener("input", onRangeInput); } catch {}
          try { input.removeEventListener("change", onRangeChange); } catch {}
          removeNode(field);
        }
      };
    }

    if (type === "select") {
      const label = spec.label == null ? "" : String(spec.label);
      const options = normalizeOptions(spec.options);
      const field = make(d, "label", "pc-mini-widget pc-mini-field pc-mini-select-field");
      if (spec.title) field.setAttribute("title", String(spec.title));
      field.appendChild(make(d, "span", "pc-mini-label", label));
      const select = make(d, "select", "pc-mini-select");
      select.setAttribute("aria-label", label);
      for (const option of options) {
        const node = make(d, "option", "", option.label);
        node.value = String(option.value == null ? "" : option.value);
        if (option.title) node.setAttribute("title", option.title);
        select.appendChild(node);
      }
      field.appendChild(select);
      const change = () => {
        let index = Number(select.selectedIndex);
        if (!Number.isInteger(index) || index < 0 || index >= options.length) {
          const raw = String(select.value == null ? "" : select.value);
          index = options.findIndex(option => String(option.value == null ? "" : option.value) === raw);
        }
        if (index >= 0 && options[index]) onChange(options[index].value);
      };
      select.addEventListener("change", change);
      return {
        element: field,
        update(value, disabled) {
          select.disabled = disabled === true;
          let index = options.findIndex(option => option.value === value);
          if (index < 0) index = options.findIndex(option => String(option.value) === String(value));
          if (index < 0) return;
          const option = options[index];
          try {
            select.value = String(option.value == null ? "" : option.value);
            select.selectedIndex = index;
          } catch {}
        },
        destroy() {
          try { select.removeEventListener("change", change); } catch {}
          removeNode(field);
        }
      };
    }

    if (type === "segmented") {
      const options = normalizeOptions(spec.options);
      const labelText = spec.label == null ? "" : String(spec.label);
      const field = make(d, "div", "pc-mini-widget pc-mini-field pc-mini-segmented-field");
      if (spec.title) field.setAttribute("title", String(spec.title));
      if (labelText) field.appendChild(make(d, "span", "pc-mini-label", labelText));
      const group = make(d, "div", "pc-mini-segmented");
      group.setAttribute("role", "group");
      group.setAttribute("aria-label", labelText || "Options");
      const buttons = [];
      const listeners = [];
      options.forEach((option, index) => {
        const button = make(d, "button", "pc-mini-segment", option.label);
        button.type = "button";
        button.setAttribute("aria-pressed", "false");
        button.setAttribute("title", option.title || option.label);
        const click = () => {
          if (button.disabled) return;
          onChange(options[index].value);
        };
        button.addEventListener("click", click);
        listeners.push({ button, click });
        buttons.push(button);
        group.appendChild(button);
      });
      field.appendChild(group);
      return {
        element: field,
        update(value, disabled) {
          options.forEach((option, index) => {
            const button = buttons[index];
            const active = option.value === value ||
              (typeof option.value === typeof value && String(option.value) === String(value));
            button.setAttribute("aria-pressed", active ? "true" : "false");
            if (active) button.classList?.add?.("is-active");
            else button.classList?.remove?.("is-active");
            button.disabled = disabled === true;
          });
        },
        destroy() {
          for (const item of listeners) {
            try { item.button.removeEventListener("click", item.click); } catch {}
          }
          removeNode(field);
        }
      };
    }

    if (type === "number") {
      const label = spec.label == null ? "" : String(spec.label);
      const minRaw = Number(spec.min);
      const maxRaw = Number(spec.max);
      const stepRaw = Number(spec.step);
      const hasMin = Number.isFinite(minRaw);
      const hasMax = Number.isFinite(maxRaw);
      const hasStep = Number.isFinite(stepRaw) && stepRaw > 0;
      const integer = spec.integer === true || (hasStep && stepRaw >= 1 && Number.isInteger(stepRaw));
      const field = make(d, "label", "pc-mini-widget pc-mini-field pc-mini-number-field");
      if (spec.title) field.setAttribute("title", String(spec.title));
      field.appendChild(make(d, "span", "pc-mini-label", label));
      const wrap = make(d, "span", "pc-mini-number-wrap");
      const input = make(d, "input", "pc-mini-input pc-mini-number");
      input.type = "number";
      if (hasMin) { input.min = String(minRaw); input.setAttribute("min", String(minRaw)); }
      if (hasMax) { input.max = String(maxRaw); input.setAttribute("max", String(maxRaw)); }
      if (hasStep) { input.step = String(stepRaw); input.setAttribute("step", String(stepRaw)); }
      input.setAttribute("aria-label", label);
      input.setAttribute("inputmode", integer ? "numeric" : "decimal");
      if (spec.placeholder) input.placeholder = String(spec.placeholder);
      wrap.appendChild(input);
      if (spec.unit) wrap.appendChild(make(d, "span", "pc-mini-unit", String(spec.unit)));
      field.appendChild(wrap);
      let lastValue = null;
      const parse = () => {
        const raw = String(input.value == null ? "" : input.value).trim();
        if (raw === "") return null;
        const numeric = Number(raw);
        if (!Number.isFinite(numeric)) return null;
        let next = numeric;
        if (hasMin) next = Math.max(minRaw, next);
        if (hasMax) next = Math.min(maxRaw, next);
        if (integer) next = Math.round(next);
        return next;
      };
      const commit = () => {
        if (input.disabled) return;
        const next = parse();
        if (next == null) {
          input.value = lastValue == null ? "" : String(lastValue);
          return;
        }
        if (lastValue != null && next === lastValue) {
          input.value = String(next);
          return;
        }
        lastValue = next;
        input.value = String(next);
        onChange(next);
      };
      const onKeyDown = event => {
        if (!event || event.key !== "Enter") return;
        if (typeof event.preventDefault === "function") event.preventDefault();
        commit();
        try { input.blur?.(); } catch {}
      };
      input.addEventListener("change", commit);
      input.addEventListener("blur", commit);
      input.addEventListener("keydown", onKeyDown);
      return {
        element: field,
        update(value, disabled) {
          input.disabled = disabled === true;
          const numeric = Number(value);
          const normalized = Number.isFinite(numeric) ? numeric : null;
          lastValue = normalized;
          if (!isFocused(input)) {
            input.value = normalized == null ? "" : String(normalized);
          }
        },
        destroy() {
          try { input.removeEventListener("change", commit); } catch {}
          try { input.removeEventListener("blur", commit); } catch {}
          try { input.removeEventListener("keydown", onKeyDown); } catch {}
          removeNode(field);
        }
      };
    }

    if (type === "text") {
      const label = spec.label == null ? "" : String(spec.label);
      const multiline = spec.multiline === true;
      const field = make(d, "label", "pc-mini-widget pc-mini-field pc-mini-text-field");
      if (spec.title) field.setAttribute("title", String(spec.title));
      field.appendChild(make(d, "span", "pc-mini-label", label));
      const input = make(d, multiline ? "textarea" : "input", "pc-mini-input pc-mini-text");
      if (!multiline) {
        input.type = "text";
      } else {
        input.rows = Number.isFinite(Number(spec.rows)) ? Math.max(1, Math.round(Number(spec.rows))) : 2;
        input.setAttribute("rows", String(input.rows));
      }
      if (spec.placeholder) input.placeholder = String(spec.placeholder);
      if (Number.isFinite(Number(spec.maxLength)) && Number(spec.maxLength) > 0) {
        const maxLength = Math.max(1, Math.floor(Number(spec.maxLength)));
        input.maxLength = maxLength;
        input.setAttribute("maxlength", String(maxLength));
      }
      input.setAttribute("aria-label", label);
      if (spec.spellcheck === false) input.spellcheck = false;
      field.appendChild(input);
      let lastValue = "";
      const commit = () => {
        if (input.disabled) return;
        const next = String(input.value == null ? "" : input.value);
        if (next === lastValue) return;
        lastValue = next;
        onChange(next);
      };
      const onKeyDown = event => {
        if (multiline || !event || event.key !== "Enter") return;
        if (event.isComposing === true) return;
        if (typeof event.preventDefault === "function") event.preventDefault();
        commit();
        try { input.blur?.(); } catch {}
      };
      input.addEventListener("change", commit);
      input.addEventListener("blur", commit);
      input.addEventListener("keydown", onKeyDown);
      return {
        element: field,
        update(value, disabled) {
          input.disabled = disabled === true;
          lastValue = value == null ? "" : String(value);
          if (!isFocused(input)) input.value = lastValue;
        },
        destroy() {
          try { input.removeEventListener("change", commit); } catch {}
          try { input.removeEventListener("blur", commit); } catch {}
          try { input.removeEventListener("keydown", onKeyDown); } catch {}
          removeNode(field);
        }
      };
    }

    if (type === "button") {
      const variant = spec.variant === "primary" ? " pc-mini-button--primary"
        : spec.variant === "ghost" ? " pc-mini-button--ghost" : "";
      const button = make(d, "button", "pc-mini-widget pc-mini-button" + variant, spec.label == null ? "" : String(spec.label));
      button.type = "button";
      if (spec.title) button.setAttribute("title", String(spec.title));
      const click = () => {
        if (button.disabled) return;
        onClick();
      };
      button.addEventListener("click", click);
      return {
        element: button,
        update(value, disabled) {
          button.disabled = disabled === true;
        },
        destroy() {
          try { button.removeEventListener("click", click); } catch {}
          removeNode(button);
        }
      };
    }

    const fallback = make(d, "div", "pc-mini-widget");
    return {
      element: fallback,
      update() {},
      destroy() { removeNode(fallback); }
    };
  }

  const api = Object.freeze({
    STYLE_ID,
    LAYER_ID,
    ensureStyle,
    releaseStyle,
    createLayer,
    destroyLayer,
    createWindow,
    createWidget
  });

  ROOT.PuppetClientMiniUI = api;
})();
