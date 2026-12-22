/* Puppet Client shared visual-effects UI helpers.
 * Styles and DOM builders shared by the visual-effect and input-control
 * workspaces (Distortion, Tunnel Vision, Attention Spotlight, Key Confusion
 * and Input Delay). Loaded once in runtime-2 and reused by each workspace.
 * Uses the existing Puppet Client design tokens so every control matches the
 * dark aubergine / pink / raspberry visual language without global CSS leaks.
 */
(() => {
  "use strict";

  const ROOT = typeof window !== "undefined" ? window : null;
  if (!ROOT) return;
  if (ROOT.PuppetClientVisualEffectsUI) return;

  const STYLE_TEXT = `
    .ve-feature{display:grid;gap:12px;min-width:0;color:var(--pc-text)}
    .ve-stack{display:grid;gap:10px;min-width:0}
    .ve-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px;min-width:0}
    .ve-grid--wide{grid-template-columns:repeat(3,minmax(0,1fr))}
    .ve-row{display:flex;align-items:center;flex-wrap:wrap;gap:8px;min-width:0}
    .ve-full{grid-column:1/-1;min-width:0}
    .ve-card{display:grid;gap:11px;min-width:0;padding:15px 16px;background:var(--pc-sheen),var(--pc-card-bg);border:1px solid var(--pc-border);border-radius:var(--pc-radius-md);box-shadow:var(--pc-shadow-card);transition:border-color var(--pc-ease),box-shadow var(--pc-ease)}
    .ve-card:focus-within{border-color:var(--pc-border-accent);box-shadow:var(--pc-shadow-raised)}
    .ve-card-head{display:flex;align-items:flex-start;justify-content:space-between;gap:10px;flex-wrap:wrap;min-width:0}
    .ve-card-copy{display:grid;gap:3px;min-width:0}
    .ve-card-title{font-size:14px;font-weight:700;letter-spacing:-.01em;line-height:1.3;color:var(--pc-text);margin:0}
    .ve-card-desc,.ve-caption{font-size:11.5px;line-height:1.5;color:var(--pc-text-3);margin:0}
    .ve-card-body{display:grid;gap:11px;min-width:0}
    .ve-info{font-size:11.5px;line-height:1.5;color:var(--pc-text-3);margin:0}
    .ve-toggle-row{display:flex;align-items:center;justify-content:space-between;gap:12px;min-width:0;padding:10px 12px;background:var(--pc-sheen),var(--pc-card-bg-quiet);border:1px solid var(--pc-border);border-radius:var(--pc-radius-sm);box-shadow:inset 0 1px 0 var(--pc-highlight);cursor:pointer;transition:background var(--pc-ease),border-color var(--pc-ease),box-shadow var(--pc-ease)}
    .ve-toggle-row:hover{border-color:var(--pc-border-strong);background:var(--pc-surface-2);box-shadow:inset 0 1px 0 var(--pc-highlight-strong)}
    .ve-toggle-row:has(input:focus-visible){border-color:var(--pc-accent);box-shadow:var(--pc-ring)}
    .ve-toggle-row:has(input:checked){border-color:var(--pc-border-accent);background:radial-gradient(120% 150% at 0% 0%,rgba(var(--pc-accent-rgb),.16),transparent 58%),var(--pc-card-bg);box-shadow:inset 3px 0 0 var(--pc-accent),inset 0 1px 0 var(--pc-highlight-strong)}
    .ve-toggle-row:has(input:checked):hover{border-color:var(--pc-accent-hover);background:radial-gradient(120% 150% at 0% 0%,rgba(var(--pc-accent-rgb),.22),transparent 58%),var(--pc-card-bg);box-shadow:inset 3px 0 0 var(--pc-accent),inset 0 1px 0 var(--pc-highlight-strong),0 2px 8px -4px rgba(var(--pc-accent-rgb),.35)}
    .ve-toggle-row:has(input:disabled){cursor:not-allowed}
    .ve-toggle-row:has(input:disabled):hover{border-color:var(--pc-border);background:var(--pc-sheen),var(--pc-card-bg-quiet);box-shadow:inset 0 1px 0 var(--pc-highlight)}
    .ve-toggle-row:has(input:disabled) .ve-toggle-title,.ve-toggle-row:has(input:disabled) .ve-caption{color:var(--pc-text-disabled)}
    .ve-toggle-copy{display:grid;gap:2px;min-width:0}
    .ve-toggle-title{font-size:12.5px;font-weight:600;line-height:1.35;color:var(--pc-text)}
    .ve-field{display:grid;gap:6px;min-width:0}
    .ve-field-head{display:flex;align-items:center;justify-content:space-between;gap:10px;min-width:0}
    .ve-field-label{font-size:11.5px;font-weight:600;line-height:1.35;color:var(--pc-text-2);letter-spacing:.01em}
    .ve-number-wrap{display:inline-flex;align-items:center;gap:4px;flex:0 0 auto;min-width:0}
    #pc-puppeteer .ve-number{width:64px;flex:0 0 64px;min-height:28px;padding:4px 7px;text-align:right;font-weight:600;color:var(--pc-text);font-variant-numeric:tabular-nums}
    .ve-unit{font-size:10.5px;font-weight:600;color:var(--pc-text-3);line-height:1}
    .ve-range{width:100%;min-width:0;margin:0;accent-color:var(--pc-accent)}
    .ve-slider[data-disabled="true"] .ve-field-label,.ve-field[data-disabled="true"] .ve-field-label{color:var(--pc-text-disabled)}
    .ve-segmented{display:flex;flex-wrap:wrap;gap:3px;min-width:0;padding:3px;background:var(--pc-well-bg);border:1px solid var(--pc-border);border-radius:var(--pc-radius-sm);box-shadow:var(--pc-shadow-inset)}
    #pc-puppeteer .ve-segmented .ve-segment{flex:1 1 88px;min-width:0;min-height:30px;padding:0 9px;border:1px solid transparent;border-radius:5px;background:transparent;color:var(--pc-text-2);font-size:11.5px;font-weight:600;box-shadow:none}
    #pc-puppeteer .ve-segmented .ve-segment:hover:not(:disabled){border-color:transparent;background:var(--pc-surface-2);color:var(--pc-text);box-shadow:none}
    #pc-puppeteer .ve-segmented .ve-segment:active:not(:disabled){transform:translateY(1px)}
    #pc-puppeteer .ve-segmented .ve-segment[aria-pressed="true"]{border-color:var(--pc-border-accent);background:radial-gradient(120% 150% at 0% 0%,rgba(var(--pc-accent-rgb),.16),transparent 58%),var(--pc-selected-bg);color:var(--pc-accent-soft);font-weight:700;box-shadow:inset 0 1px 0 var(--pc-highlight-strong),0 3px 9px -3px rgba(var(--pc-accent-rgb),.42)}
    #pc-puppeteer .ve-segmented .ve-segment[aria-pressed="true"]:hover:not(:disabled){border-color:var(--pc-accent-hover);background:radial-gradient(120% 150% at 0% 0%,rgba(var(--pc-accent-rgb),.22),transparent 58%),linear-gradient(180deg,var(--pc-selected-hover-from),var(--pc-selected-to));color:var(--pc-accent-soft);box-shadow:inset 0 1px 0 var(--pc-highlight-strong),0 3px 10px -3px rgba(var(--pc-accent-rgb),.48)}
    #pc-puppeteer .ve-segmented .ve-segment:focus-visible{outline:none;border-color:var(--pc-accent);box-shadow:var(--pc-ring)}
    #pc-puppeteer .ve-segmented .ve-segment:disabled{color:var(--pc-text-disabled);opacity:1}
    .ve-select{width:100%;min-width:0;min-height:32px}
    #pc-puppeteer .ve-select.pc-select{width:100%}
    .ve-details{border:1px solid var(--pc-border);border-radius:var(--pc-radius-sm);padding:0 12px;background:var(--pc-well-bg);box-shadow:var(--pc-shadow-inset);transition:border-color var(--pc-ease),box-shadow var(--pc-ease)}
    .ve-details[open]{border-color:var(--pc-border-accent);box-shadow:var(--pc-shadow-inset),inset 0 1px 0 var(--pc-highlight)}
    .ve-details-summary{display:flex;align-items:center;gap:7px;min-height:34px;cursor:pointer;font-size:12px;font-weight:600;color:var(--pc-text);border-radius:var(--pc-radius-sm);list-style:none;user-select:none;transition:color var(--pc-ease)}
    .ve-details-summary::-webkit-details-marker{display:none}
    .ve-details-summary::before{content:"+";flex:0 0 auto;color:var(--pc-accent-text);font-size:14px;font-weight:600;line-height:1}
    .ve-details[open] .ve-details-summary::before{content:"−"}
    .ve-details-summary:hover{color:var(--pc-accent-soft)}
    .ve-details-summary:focus-visible{outline:none;box-shadow:var(--pc-ring);border-color:var(--pc-accent)}
    .ve-details-body{display:grid;gap:10px;min-width:0;margin:0 0 12px}
    .ve-actions{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px;min-width:0}
    #pc-puppeteer .ve-actions .pc-button{width:100%;min-height:34px}
    .ve-button{min-height:32px}
    .ve-status{min-height:18px;margin:0;font-size:12px;line-height:1.5;color:var(--pc-text-2);overflow-wrap:anywhere}
    .ve-status[data-tone="pending"]{color:var(--pc-accent-text)}
    .ve-status[data-tone="error"]{color:var(--pc-danger)}
    .ve-preview-section{display:grid;gap:10px}
    .ve-preview-stage{position:relative;isolation:isolate;width:100%;max-width:440px;aspect-ratio:16/9;margin-inline:auto;overflow:hidden;border:1px solid var(--pc-border-strong);border-radius:var(--pc-radius-md);background:linear-gradient(180deg,var(--pc-preview-top),var(--pc-preview-bottom));box-shadow:inset 0 1px 0 rgba(var(--pc-soft-rgb),.10),inset 0 2px 16px rgba(var(--pc-ink-rgb),.56),0 14px 28px -16px rgba(var(--pc-ink-rgb),.8),0 0 0 1px rgba(var(--pc-ink-rgb),.25);user-select:none}
    .ve-preview-stage > *{pointer-events:none}
    .ve-preview-stage::after{content:"PREVIEW";position:absolute;left:8px;top:8px;z-index:7;padding:2px 7px;border-radius:5px;border:1px solid rgba(var(--pc-soft-rgb),.22);background:rgba(var(--pc-ink-rgb),.78);color:var(--pc-text-2);font-size:9px;font-weight:700;letter-spacing:.12em;line-height:1.4;pointer-events:none;box-shadow:0 2px 6px rgba(var(--pc-ink-rgb),.45)}
    .ve-preview-scene{position:absolute;inset:0;z-index:0;overflow:hidden;pointer-events:none}
    .ve-preview-scene *{pointer-events:none}
    .ve-preview-world{position:absolute;inset:0;overflow:hidden;pointer-events:none;background:radial-gradient(60% 70% at 72% 38%,rgba(255,204,232,.14),transparent 62%),radial-gradient(50% 55% at 18% 58%,rgba(var(--pc-accent-rgb),.18),transparent 70%),linear-gradient(180deg,#1a1424 0%,#120e1a 46%,#090610 100%)}
    .ve-preview-world::before{content:"";position:absolute;left:-10%;right:-10%;bottom:-8%;height:46%;background:linear-gradient(180deg,rgba(var(--pc-accent-rgb),.08),rgba(var(--pc-ink-rgb),.22)),repeating-linear-gradient(90deg,rgba(var(--pc-soft-rgb),.045) 0 1px,transparent 1px 12%);border-top:1px solid rgba(var(--pc-soft-rgb),.10);transform:perspective(240px) rotateX(54deg);transform-origin:center bottom}
    .ve-preview-window{position:absolute;left:9%;top:13%;width:26%;height:42%;border:1px solid rgba(var(--pc-soft-rgb),.24);border-radius:4px;background:linear-gradient(135deg,#1d1630,#312146 55%,#4b2a52);box-shadow:inset 0 0 18px rgba(var(--pc-ink-rgb),.52),0 4px 12px rgba(var(--pc-ink-rgb),.42)}
    .ve-preview-window::before,.ve-preview-window::after{content:"";position:absolute;background:rgba(var(--pc-soft-rgb),.18)}
    .ve-preview-window::before{left:50%;top:0;bottom:0;width:1px;transform:translateX(-50%)}
    .ve-preview-window::after{left:0;right:0;top:52%;height:1px}
    .ve-preview-glow{position:absolute;right:8%;top:8%;width:34%;height:54%;border-radius:50%;background:radial-gradient(circle at 60% 35%,rgba(var(--pc-soft-rgb),.36),rgba(var(--pc-accent-rgb),.16) 42%,transparent 72%);filter:blur(2px)}
    .ve-preview-actor{position:absolute;left:49%;bottom:16%;width:11%;height:52%;filter:drop-shadow(0 5px 8px rgba(var(--pc-ink-rgb),.5))}
    .ve-preview-actor .ve-preview-head{position:absolute;left:50%;top:0;width:46%;aspect-ratio:1;transform:translateX(-50%);border-radius:50%;background:linear-gradient(160deg,var(--pc-accent-soft),#d992b8 60%,#8d4c7d);box-shadow:0 0 12px rgba(var(--pc-soft-rgb),.3)}
    .ve-preview-actor .ve-preview-body{position:absolute;left:50%;top:20%;width:100%;height:80%;transform:translateX(-50%);border-radius:45% 45% 16% 16%;background:linear-gradient(180deg,#5a3a76,#2b1d3d 68%,#1a1226);box-shadow:inset 0 1px 0 rgba(var(--pc-soft-rgb),.18)}
    .ve-preview-actor--second{left:23%;bottom:12%;width:9%;height:46%;opacity:.8;filter:brightness(.8) drop-shadow(0 4px 6px rgba(var(--pc-ink-rgb),.45))}
    .ve-preview-chat{position:absolute;right:5%;bottom:8%;width:31%;height:42%;display:flex;flex-direction:column;justify-content:flex-end;gap:5%;padding:8%;border:1px solid rgba(var(--pc-soft-rgb),.16);border-radius:6px;background:linear-gradient(180deg,rgba(12,8,18,.82),rgba(7,5,11,.92));box-shadow:inset 0 1px 0 rgba(var(--pc-soft-rgb),.08),0 6px 14px rgba(var(--pc-ink-rgb),.42)}
    .ve-preview-chat::before{content:"ROOM CHAT";position:absolute;left:8%;top:7%;font-size:7px;font-weight:700;letter-spacing:.14em;color:var(--pc-accent-muted);opacity:.8}
    .ve-preview-chat .ve-chat-line{display:block;width:88%;height:6%;min-height:3px;border-radius:99px;background:linear-gradient(90deg,rgba(var(--pc-soft-rgb),.42),rgba(var(--pc-soft-rgb),.12))}
    .ve-preview-chat .ve-chat-line--title{width:58%;background:linear-gradient(90deg,var(--pc-accent),rgba(var(--pc-accent-rgb),.25))}
    .ve-preview-chat .ve-chat-line--short{width:66%}
    .ve-preview-focus{position:absolute;z-index:6;width:18px;height:18px;transform:translate(-50%,-50%);border:1.5px solid rgba(var(--pc-soft-rgb),.88);border-radius:50%;background:radial-gradient(circle,var(--pc-accent-soft) 0 18%,transparent 22%);box-shadow:0 0 0 1px rgba(var(--pc-ink-rgb),.65),0 0 10px rgba(var(--pc-accent-rgb),.65);pointer-events:none}
    .ve-preview-focus::before,.ve-preview-focus::after{content:"";position:absolute;left:50%;top:50%;background:rgba(var(--pc-soft-rgb),.8);box-shadow:0 0 2px rgba(var(--pc-ink-rgb),.8)}
    .ve-preview-focus::before{width:24px;height:1px;transform:translate(-50%,-50%)}
    .ve-preview-focus::after{width:1px;height:24px;transform:translate(-50%,-50%)}
    .ve-preview-focus[hidden]{display:none}
    .ve-preview-caption{max-width:440px;margin:-4px auto 0;width:100%}
    .ve-preview-caption:empty{display:none}
    .ve-preview-hint{font-size:11px;line-height:1.45;color:var(--pc-text-3);margin:0;text-align:center}
    .ve-spotlight-light,.ve-spotlight-shadow,.ve-preview-blur{position:absolute;inset:0;width:100%;height:100%;pointer-events:none}
    .ve-vision-mode-switch .ve-field-label{font-size:12.5px;font-weight:700;color:var(--pc-text);letter-spacing:.005em}
    .ve-vision-mode-switch .ve-segmented{gap:5px;padding:4px;border-color:var(--pc-border-accent);background:var(--pc-well-bg);box-shadow:var(--pc-shadow-inset),inset 0 1px 0 var(--pc-highlight)}
    #pc-puppeteer .ve-vision-mode-switch .ve-segmented .ve-segment{flex:1 1 140px;min-height:44px;padding:0 14px;font-size:12.5px;font-weight:700;letter-spacing:.005em}
    #pc-puppeteer .ve-vision-mode-switch .ve-segmented .ve-segment[aria-pressed="true"]{border-color:var(--pc-border-accent);background:radial-gradient(120% 150% at 0% 0%,rgba(var(--pc-accent-rgb),.20),transparent 58%),var(--pc-selected-bg);color:var(--pc-accent-soft);box-shadow:inset 0 1px 0 var(--pc-highlight-strong),0 4px 12px -4px rgba(var(--pc-accent-rgb),.5)}
    .ve-kc-presets{display:flex;flex-wrap:wrap;gap:8px;min-width:0}
    .ve-kc-mapping-list{display:grid;gap:8px;min-width:0}
    .ve-kc-mapping-row{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:9px 12px;align-items:center;min-width:0;padding:10px 12px;background:var(--pc-sheen),var(--pc-card-bg-quiet);border:1px solid var(--pc-border);border-radius:var(--pc-radius-sm);box-shadow:inset 0 1px 0 var(--pc-highlight);transition:border-color var(--pc-ease),box-shadow var(--pc-ease)}
    .ve-kc-mapping-row:focus-within{border-color:var(--pc-border-accent);box-shadow:var(--pc-shadow-inset),inset 0 1px 0 var(--pc-highlight-strong)}
    .ve-kc-mapping-copy{display:flex;align-items:center;flex-wrap:wrap;gap:7px;min-width:0}
    .ve-key-chip{display:inline-flex;align-items:center;justify-content:center;min-width:32px;min-height:27px;padding:3px 9px;border:1px solid var(--pc-border-strong);border-radius:6px;background:linear-gradient(180deg,var(--pc-surface-3),var(--pc-surface-2));color:var(--pc-text);font-size:11px;font-weight:700;line-height:1.2;letter-spacing:.01em;white-space:nowrap;box-shadow:inset 0 1px 0 var(--pc-highlight-strong),0 2px 5px rgba(var(--pc-ink-rgb),.35)}
    .ve-kc-arrow{display:inline-flex;align-items:center;justify-content:center;min-width:18px;color:var(--pc-accent-text);font-size:13px;font-weight:700;line-height:1}
    .ve-kc-preview{display:grid;gap:11px;min-width:0;padding:12px;background:var(--pc-well-bg);border:1px solid var(--pc-border);border-radius:var(--pc-radius-sm);box-shadow:var(--pc-shadow-inset)}
    .ve-kc-preview-grid{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:7px;min-width:0}
    #pc-puppeteer .ve-kc-preview-key{display:grid;place-items:center;gap:2px;width:100%;min-height:46px;padding:5px 4px;border:1px solid var(--pc-border);border-radius:var(--pc-radius-sm);background:linear-gradient(180deg,var(--pc-surface-2),var(--pc-surface-1));color:var(--pc-text);font-size:11px;font-weight:700;box-shadow:inset 0 1px 0 var(--pc-highlight);cursor:pointer;transition:background var(--pc-ease),border-color var(--pc-ease),box-shadow var(--pc-ease),transform var(--pc-ease)}
    #pc-puppeteer .ve-kc-preview-key:hover:not(:disabled){border-color:var(--pc-border-accent);background:var(--pc-surface-2);color:var(--pc-text);box-shadow:inset 0 1px 0 var(--pc-highlight-strong),0 3px 8px -4px rgba(var(--pc-ink-rgb),.8)}
    #pc-puppeteer .ve-kc-preview-key:active:not(:disabled),#pc-puppeteer .ve-kc-preview-key[aria-pressed="true"]{border-color:var(--pc-accent);background:radial-gradient(120% 150% at 0% 0%,rgba(var(--pc-accent-rgb),.18),transparent 58%),var(--pc-selected-bg);color:var(--pc-accent-soft);box-shadow:inset 0 1px 0 var(--pc-highlight-strong),0 0 0 1px rgba(var(--pc-accent-rgb),.25)}
    #pc-puppeteer .ve-kc-preview-key:focus-visible{outline:none;border-color:var(--pc-accent);box-shadow:var(--pc-ring)}
    .ve-kc-preview-result{min-height:20px;margin:0;font-size:11.5px;line-height:1.5;color:var(--pc-text-2);overflow-wrap:anywhere}
    .ve-kc-conflict{margin:0;padding:8px 10px;border:1px solid var(--pc-border-accent);border-left:3px solid var(--pc-danger);border-radius:var(--pc-radius-sm);background:var(--pc-accent-tint);color:var(--pc-text);font-size:11.5px;line-height:1.5}
    .ve-id-readout{display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;min-width:0;padding:10px 12px;border:1px solid var(--pc-border-accent);border-radius:var(--pc-radius-sm);background:radial-gradient(120% 150% at 0% 0%,rgba(var(--pc-accent-rgb),.16),transparent 58%),var(--pc-card-bg);box-shadow:inset 3px 0 0 var(--pc-accent),inset 0 1px 0 var(--pc-highlight-strong);color:var(--pc-text);font-size:12px;font-weight:600;line-height:1.45}
    .ve-id-readout-value{font-size:16px;font-weight:800;color:var(--pc-accent-text);font-variant-numeric:tabular-nums;letter-spacing:-.01em}
    .ve-id-preview{display:grid;gap:10px;min-width:0;padding:12px;border:1px solid var(--pc-border-strong);border-radius:var(--pc-radius-md);background:linear-gradient(180deg,var(--pc-preview-top),var(--pc-preview-bottom));box-shadow:inset 0 1px 0 rgba(var(--pc-soft-rgb),.10),inset 0 2px 16px rgba(var(--pc-ink-rgb),.56),0 12px 24px -16px rgba(var(--pc-ink-rgb),.8),0 0 0 1px rgba(var(--pc-ink-rgb),.25)}
    .ve-id-timeline{position:relative;height:46px;min-width:0;overflow:hidden;border:1px solid var(--pc-border);border-radius:var(--pc-radius-sm);background:var(--pc-well-bg);box-shadow:var(--pc-shadow-inset)}
    .ve-id-timeline-bar{position:absolute;left:0;right:0;top:50%;height:2px;transform:translateY(-50%);background:linear-gradient(90deg,var(--pc-accent),rgba(var(--pc-accent-rgb),.22));opacity:.75}
    .ve-id-timeline-marker{position:absolute;top:50%;width:12px;height:12px;transform:translate(-50%,-50%);border-radius:50%;border:2px solid var(--pc-ink-rgb);border-color:var(--pc-border-strong);box-shadow:0 2px 8px rgba(var(--pc-ink-rgb),.5)}
    .ve-id-timeline-marker--input{background:var(--pc-text-2)}
    .ve-id-timeline-marker--output{background:var(--pc-accent);box-shadow:0 0 0 1px var(--pc-accent-soft),0 0 12px rgba(var(--pc-accent-rgb),.55)}
    .ve-id-test-button{justify-self:start}
    .ve-id-live{min-height:20px;margin:0;font-size:11.5px;line-height:1.5;color:var(--pc-text-2);font-variant-numeric:tabular-nums;overflow-wrap:anywhere}
    .ve-id-safety{margin:0;padding:8px 10px;border:1px solid var(--pc-border);border-left:3px solid var(--pc-accent);border-radius:var(--pc-radius-sm);background:var(--pc-well-bg);color:var(--pc-text-2);font-size:11.5px;line-height:1.5}
    @media(max-width:560px){
      .ve-card{padding:13px 14px}
      .ve-grid,.ve-grid--wide{grid-template-columns:1fr}
    }
    @media(max-width:420px){
      .ve-card{padding:12px}
      .ve-actions{grid-template-columns:1fr}
      .ve-segmented{gap:2px;padding:2px}
      #pc-puppeteer .ve-segmented .ve-segment{flex-basis:78px;min-height:29px;padding:0 7px;font-size:11px}
      .ve-toggle-row{padding:9px 10px;gap:9px}
      .ve-preview-stage{max-width:100%}
      .ve-preview-chat{width:34%;height:44%}
    }
    @media(max-width:480px){
      .ve-kc-mapping-row{grid-template-columns:1fr;align-items:stretch}
      .ve-kc-preview-grid{grid-template-columns:repeat(2,minmax(0,1fr))}
      .ve-id-timeline{height:42px}
      .ve-id-readout{padding:9px 10px}
      #pc-puppeteer .ve-vision-mode-switch .ve-segmented .ve-segment{flex-basis:110px;min-height:42px;padding:0 10px}
    }
    @media(prefers-reduced-motion:reduce){
      .ve-card,.ve-toggle-row,.ve-button,.ve-segment,.ve-details,.ve-details-summary,.ve-preview-focus,.ve-kc-mapping-row,.ve-kc-preview-key,.ve-id-timeline-marker,.ve-id-timeline-bar{transition:none}
    }
    @media(forced-colors:active){
      .ve-toggle-row:has(input:focus-visible),.ve-segmented .ve-segment:focus-visible,.ve-details-summary:focus-visible,.ve-kc-preview-key:focus-visible,.ve-kc-mapping-row:focus-within,.ve-id-test-button:focus-visible{outline:2px solid Highlight;outline-offset:2px}
    }
  `;

  function getDocument() {
    try {
      return (ROOT && ROOT.document) || (typeof document !== "undefined" ? document : null);
    } catch {
      return null;
    }
  }

  function setAttr(node, name, value) {
    if (!node || typeof node.setAttribute !== "function") return;
    try { node.setAttribute(name, String(value)); } catch {}
  }

  function setData(node, name, value) {
    if (!node) return;
    try {
      if (node.dataset && typeof node.dataset === "object") {
        node.dataset[name] = String(value);
        return;
      }
    } catch {}
    setAttr(node, "data-" + name, value);
  }

  function on(node, type, handler, options) {
    if (!node || typeof node.addEventListener !== "function") return;
    try { node.addEventListener(type, handler, options); } catch {}
  }

  function appendAll(parent, ...children) {
    if (!parent) return parent;
    for (const child of children) {
      if (child === null || child === undefined || child === false) continue;
      if (typeof parent.append === "function") parent.append(child);
      else if (typeof parent.appendChild === "function") parent.appendChild(child);
    }
    return parent;
  }

  function make(tag, className, text) {
    const doc = getDocument();
    if (!doc || typeof doc.createElement !== "function") return null;
    const node = doc.createElement(tag);
    if (!node) return null;
    if (className) node.className = className;
    if (text !== undefined) node.textContent = String(text);
    return node;
  }

  function createStyleNode() {
    const style = make("style");
    if (!style) return null;
    style.textContent = STYLE_TEXT;
    setAttr(style, "data-ve-styles", "true");
    return style;
  }

  function card(options) {
    const opts = options || {};
    const section = make("section", "pc-feature-card ve-card" + (opts.className ? " " + opts.className : ""));
    const hasHead = !!(opts.title || opts.description);
    if (hasHead) {
      const head = make("div", "ve-card-head");
      const copy = make("div", "ve-card-copy");
      if (opts.title) appendAll(copy, make("h2", "pc-feature-title ve-card-title", opts.title));
      if (opts.description) appendAll(copy, make("p", "ve-card-desc", opts.description));
      appendAll(head, copy);
      appendAll(section, head);
    }
    const body = make("div", "ve-card-body");
    appendAll(section, body);
    return { section, body };
  }

  function toggle(options) {
    const opts = options || {};
    const row = make("label", "ve-toggle-row");
    const copy = make("span", "ve-toggle-copy");
    appendAll(copy, make("span", "ve-toggle-title", opts.label == null ? "" : opts.label));
    if (opts.description) appendAll(copy, make("span", "ve-caption", opts.description));
    const input = make("input", "pc-toggle ve-toggle");
    input.type = "checkbox";
    input.checked = opts.checked === true;
    setAttr(input, "aria-label", opts.ariaLabel || opts.label || "Toggle");
    on(input, "change", () => {
      if (typeof opts.onChange === "function") opts.onChange(input.checked === true);
    });
    appendAll(row, copy, input);
    function setDisabled(disabled) {
      input.disabled = disabled === true;
      setData(row, "disabled", disabled === true);
    }
    return { row, input, setDisabled };
  }

  function slider(options) {
    const opts = options || {};
    const rawMin = Number(opts.min);
    const rawMax = Number(opts.max);
    const safeMin = Number.isFinite(rawMin) ? rawMin : 0;
    const safeMax = Number.isFinite(rawMax) && rawMax > safeMin ? rawMax : safeMin + 100;
    const rawStep = Number(opts.step);
    const safeStep = Number.isFinite(rawStep) && rawStep > 0 ? rawStep : 1;
    const decimals = Number.isInteger(opts.decimals) && opts.decimals > 0 ? opts.decimals : 0;
    const unit = opts.unit == null ? "" : String(opts.unit);
    const factor = Math.pow(10, decimals);

    function normalise(value) {
      const numeric = Number(value);
      if (!Number.isFinite(numeric)) return null;
      const clamped = Math.max(safeMin, Math.min(safeMax, numeric));
      const snapped = Math.round((clamped - safeMin) / safeStep) * safeStep + safeMin;
      const bounded = Math.max(safeMin, Math.min(safeMax, snapped));
      return Math.round(bounded * factor) / factor;
    }

    function format(value) {
      if (decimals === 0) return String(Math.round(value));
      return Number(value).toFixed(decimals).replace(/\.?0+$/, "");
    }

    let current = normalise(opts.value);
    if (current === null) current = normalise(safeMin);

    const wrap = make("div", "ve-field ve-slider");
    const head = make("div", "ve-field-head");
    const labelEl = make("span", "ve-field-label", opts.label == null ? "" : opts.label);
    const numberWrap = make("span", "ve-number-wrap");
    const number = make("input", "pc-input ve-number");
    number.type = "number";
    number.min = String(safeMin);
    number.max = String(safeMax);
    number.step = String(safeStep);
    number.value = format(current);
    setAttr(number, "aria-label", (opts.ariaLabel || opts.label || "Slider") + " value");
    appendAll(numberWrap, number);
    if (unit) appendAll(numberWrap, make("span", "ve-unit", unit));
    appendAll(head, labelEl, numberWrap);

    const range = make("input", "pc-range ve-range");
    range.type = "range";
    range.min = String(safeMin);
    range.max = String(safeMax);
    range.step = String(safeStep);
    range.value = String(current);
    setAttr(range, "aria-label", opts.ariaLabel || opts.label || "Slider");
    appendAll(wrap, head, range);

    function paint(forceNumber) {
      range.value = String(current);
      const doc = getDocument();
      const editingNumber = !forceNumber && doc && doc.activeElement === number;
      if (!editingNumber) number.value = format(current);
    }

    function emitInput(value) {
      if (typeof opts.onInput === "function") opts.onInput(value);
    }

    function emitChange(value) {
      if (typeof opts.onChange === "function") opts.onChange(value);
    }

    on(range, "input", () => {
      const next = normalise(range.value);
      if (next === null) return;
      current = next;
      paint(false);
      emitInput(current);
    });
    on(range, "change", () => {
      const next = normalise(range.value);
      if (next === null) return;
      current = next;
      paint(true);
      emitInput(current);
      emitChange(current);
    });
    on(number, "input", () => {
      if (String(number.value).trim() === "") return;
      const next = normalise(number.value);
      if (next === null) return;
      current = next;
      range.value = String(current);
      emitInput(current);
    });
    on(number, "change", () => {
      if (String(number.value).trim() === "") {
        paint(true);
        return;
      }
      const next = normalise(number.value);
      if (next === null) {
        paint(true);
        return;
      }
      current = next;
      paint(true);
      emitInput(current);
      emitChange(current);
    });

    function set(value) {
      const next = normalise(value);
      if (next !== null) {
        current = next;
        paint(false);
      }
      return current;
    }

    function setDisabled(disabled) {
      range.disabled = disabled === true;
      number.disabled = disabled === true;
      setData(wrap, "disabled", disabled === true);
    }

    return { wrap, range, number, set, setDisabled };
  }

  function segmented(options) {
    const opts = options || {};
    const wrap = make("div", "ve-field ve-segmented-field");
    const label = opts.label == null ? "" : String(opts.label);
    if (label) appendAll(wrap, make("span", "ve-field-label", label));
    const group = make("div", "ve-segmented");
    setAttr(group, "role", "group");
    setAttr(group, "aria-label", opts.ariaLabel || label || "Options");
    appendAll(wrap, group);

    const entries = Array.isArray(opts.options) ? opts.options : [];
    const buttons = [];
    let current = opts.value;
    let disabled = false;

    for (const option of entries) {
      if (!option || option.value === undefined) continue;
      const text = option.label !== undefined ? option.label : option.value;
      const button = make("button", "pc-button pc-button--compact ve-segment", text);
      if (!button) continue;
      button.type = "button";
      if (option.title) button.title = String(option.title);
      setAttr(button, "aria-pressed", option.value === current ? "true" : "false");
      const value = option.value;
      on(button, "click", () => {
        if (disabled) return;
        set(value);
        if (typeof opts.onChange === "function") opts.onChange(value);
      });
      buttons.push({ button, value });
      appendAll(group, button);
    }

    function set(value) {
      current = value;
      for (const entry of buttons) {
        setAttr(entry.button, "aria-pressed", entry.value === current ? "true" : "false");
      }
    }

    function setDisabled(next) {
      disabled = next === true;
      for (const entry of buttons) entry.button.disabled = disabled;
      setData(wrap, "disabled", disabled);
    }

    return { wrap, group, buttons, set, setDisabled };
  }

  function select(options) {
    const opts = options || {};
    const wrap = make("div", "ve-field ve-select-field");
    const head = make("div", "ve-field-head");
    if (opts.label) appendAll(head, make("span", "ve-field-label", opts.label));
    appendAll(wrap, head);
    const node = make("select", "pc-input pc-select ve-select");
    setAttr(node, "aria-label", opts.ariaLabel || opts.label || "Select");
    const entries = Array.isArray(opts.options) ? opts.options : [];
    for (const option of entries) {
      if (!option || option.value === undefined) continue;
      const item = make("option", "", option.label !== undefined ? option.label : option.value);
      if (!item) continue;
      item.value = String(option.value);
      appendAll(node, item);
    }
    if (opts.value !== undefined) node.value = String(opts.value);
    on(node, "change", () => {
      if (typeof opts.onChange === "function") opts.onChange(node.value);
    });
    appendAll(wrap, node);

    function set(value) {
      if (value !== undefined) node.value = String(value);
    }

    function setDisabled(disabled) {
      node.disabled = disabled === true;
      setData(wrap, "disabled", disabled === true);
    }

    return { wrap, select: node, set, setDisabled };
  }

  function details(options) {
    const opts = options || {};
    const node = make("details", "ve-details");
    node.open = opts.open === true;
    if (opts.open === true) setAttr(node, "open", "");
    const summary = make("summary", "ve-details-summary", opts.summary == null ? "Advanced settings" : opts.summary);
    const body = make("div", "ve-details-body");
    const children = Array.isArray(opts.children) ? opts.children : [];
    for (const child of children) {
      if (child !== null && child !== undefined && child !== false) appendAll(body, child);
    }
    appendAll(node, summary, body);
    return { details: node, body };
  }

  function button(options) {
    const opts = options || {};
    const variant = opts.variant === "primary" ? " pc-button--primary"
      : opts.variant === "ghost" ? " pc-button--ghost" : "";
    const node = make("button", "pc-button ve-button" + variant, opts.label == null ? "" : opts.label);
    if (!node) return null;
    node.type = opts.type || "button";
    if (opts.title) node.title = String(opts.title);
    on(node, "click", event => {
      if (node.disabled) return;
      if (typeof opts.onClick === "function") opts.onClick(event);
    });
    return node;
  }

  function previewStage(options) {
    const opts = options || {};
    const section = make("section", "pc-feature-card ve-card ve-preview-section");
    const head = make("div", "ve-card-head");
    const copy = make("div", "ve-card-copy");
    appendAll(copy, make("h2", "pc-feature-title ve-card-title", opts.label || "Live preview"));
    appendAll(head, copy);
    appendAll(section, head);

    const stage = make("div", "ve-preview-stage");
    setAttr(stage, "role", "img");
    setAttr(stage, "aria-label", opts.label || "Live effect preview");

    const scene = make("div", "ve-preview-scene");
    setAttr(scene, "aria-hidden", "true");
    const world = make("div", "ve-preview-world");
    const windowNode = make("div", "ve-preview-window");
    const glow = make("div", "ve-preview-glow");
    const actor = make("div", "ve-preview-actor");
    appendAll(actor, make("span", "ve-preview-head"), make("span", "ve-preview-body"));
    const actorSecond = make("div", "ve-preview-actor ve-preview-actor--second");
    appendAll(actorSecond, make("span", "ve-preview-head"), make("span", "ve-preview-body"));
    const chat = make("div", "ve-preview-chat");
    appendAll(chat,
      make("span", "ve-chat-line ve-chat-line--title"),
      make("span", "ve-chat-line"),
      make("span", "ve-chat-line ve-chat-line--short"));
    appendAll(world, windowNode, glow, actor, actorSecond);
    appendAll(scene, world, chat);

    const focus = make("div", "ve-preview-focus");
    if (focus) {
      focus.hidden = true;
      setAttr(focus, "aria-hidden", "true");
    }
    appendAll(stage, scene, focus);

    const captionEl = make("p", "ve-card-desc ve-preview-caption",
      opts.caption == null ? "Live preview of the configured effect." : opts.caption);
    appendAll(section, stage, captionEl);
    return { section, stage, scene, world, focus, captionEl };
  }

  function status() {
    const node = make("p", "ve-status", "");
    setAttr(node, "role", "status");
    setAttr(node, "aria-live", "polite");
    setData(node, "tone", "neutral");
    function set(text, tone) {
      const next = text == null ? "" : String(text);
      if (node.textContent !== next) node.textContent = next;
      const nextTone = tone === "error" || tone === "pending" ? tone : "neutral";
      setData(node, "tone", nextTone);
    }
    return { node, set };
  }

  function info(text) {
    return make("p", "ve-info", text == null ? "" : text);
  }

  ROOT.PuppetClientVisualEffectsUI = Object.freeze({
    createStyleNode,
    make,
    card,
    toggle,
    slider,
    segmented,
    select,
    details,
    button,
    previewStage,
    status,
    info
  });
})();
