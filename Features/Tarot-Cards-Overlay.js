/* Puppet Client Tarot Cards selection overlay.
 * Independent, full-screen Puppet-side card selection presented directly over
 * the game screen. Loaded in runtime-2 before the Tarot executor; builds DOM
 * and scoped CSS only when a valid offer arrives and removes everything on
 * close. No menu integration, no polling, no animation loops and no innerHTML.
 */
(() => {
  "use strict";

  const ROOT = typeof window !== "undefined" ? window : globalThis;
  if (ROOT.PuppetClientTarotOverlay) return;

  const LAYERS = ROOT.PuppetClientLayers || {};
  const Z_INDEX = Number(LAYERS.POPUP) || 2147483000;
  const SVG_NS = "http://www.w3.org/2000/svg";
  const ROMAN = Object.freeze(["I", "II", "III"]);
  const STYLE_ID = "pc-tarot-overlay-style";

  const setTimer = typeof ROOT.setTimeout === "function"
    ? (fn, ms) => ROOT.setTimeout(fn, ms)
    : (typeof setTimeout === "function" ? (fn, ms) => setTimeout(fn, ms) : null);
  const clearTimer = typeof ROOT.clearTimeout === "function"
    ? id => ROOT.clearTimeout(id)
    : (typeof clearTimeout === "function" ? id => clearTimeout(id) : null);

  function positiveSize(value) {
    const number = Number(value);
    return Number.isFinite(number) && number > 0 ? number : 0;
  }

  // Pure viewport classifier. Accepts either { width, height, cardCount } or
  // (width, height, cardCount). Width and height are browser content viewport
  // pixels, never physical screen pixels.
  function computeLayout(input, height, cardCount) {
    let width = 0;
    let viewportHeight = 0;
    let count = 2;
    if (input && typeof input === "object") {
      width = Number(input.width);
      viewportHeight = Number(input.height);
      count = Number(input.cardCount != null ? input.cardCount : input.count);
    } else {
      width = Number(input);
      viewportHeight = Number(height);
      count = Number(cardCount);
    }
    if (!Number.isFinite(width) || width < 0) width = 0;
    if (!Number.isFinite(viewportHeight) || viewportHeight < 0) viewportHeight = 0;
    const cards = count >= 3 ? 3 : (count === 2 ? 2 : 1);
    let layout;
    if (cards >= 3) {
      if (width >= 960 || (viewportHeight > 0 && viewportHeight <= 560 && width >= 740)) layout = "row";
      else if (width >= 640) layout = "two-one";
      else layout = "stack";
    } else if (cards === 2) {
      layout = width >= 640 ? "row" : "stack";
    } else {
      layout = "stack";
    }
    return Object.freeze({
      layout,
      compact: viewportHeight > 0 && viewportHeight <= 640,
      width,
      height: viewportHeight,
      cardCount: cards
    });
  }

  function readViewport(rootNode, doc) {
    const visual = ROOT.visualViewport && typeof ROOT.visualViewport === "object"
      ? ROOT.visualViewport : null;
    let width = positiveSize(visual && visual.width) || positiveSize(ROOT.innerWidth);
    let height = positiveSize(visual && visual.height) || positiveSize(ROOT.innerHeight);
    if ((!width || !height) && rootNode && typeof rootNode.getBoundingClientRect === "function") {
      try {
        const rect = rootNode.getBoundingClientRect();
        if (rect) {
          width = width || positiveSize(rect.width);
          height = height || positiveSize(rect.height);
        }
      } catch {}
    }
    const documentElement = doc && doc.documentElement;
    if (!width) width = positiveSize(documentElement && documentElement.clientWidth) || 1024;
    if (!height) height = positiveSize(documentElement && documentElement.clientHeight) || 768;
    return { width, height };
  }

  const STYLE_TEXT = `
.pc-tarot-overlay{position:fixed;inset:0;z-index:${Z_INDEX};display:flex;align-items:center;justify-content:center;box-sizing:border-box;width:100%;height:100vh;height:100dvh;max-height:100dvh;padding:clamp(6px,1.6vh,16px) clamp(8px,1.8vw,20px);padding:max(clamp(6px,1.6vh,16px),env(safe-area-inset-top)) max(clamp(8px,1.8vw,20px),env(safe-area-inset-right)) max(clamp(6px,1.6vh,16px),env(safe-area-inset-bottom)) max(clamp(8px,1.8vw,20px),env(safe-area-inset-left));overflow:hidden;color:#f8effc;font-family:inherit;pointer-events:auto;background:radial-gradient(ellipse at 50% 46%,rgba(8,3,16,.38) 0%,rgba(8,3,16,.44) 62%,rgba(6,2,12,.52) 100%);-webkit-font-smoothing:antialiased;overscroll-behavior:contain}
.pc-tarot-overlay *,.pc-tarot-overlay *::before,.pc-tarot-overlay *::after{box-sizing:border-box}
.pc-tarot-vignette{position:absolute;inset:0;pointer-events:none;background:radial-gradient(ellipse at 50% 46%,rgba(9,4,18,0) 28%,rgba(9,4,18,.26) 54%,rgba(4,1,10,.8) 100%)}
.pc-tarot-overlay[data-difficulty="easy"] .pc-tarot-vignette{background:radial-gradient(ellipse at 50% 46%,rgba(9,4,18,0) 36%,rgba(9,4,18,.14) 60%,rgba(4,1,10,.58) 100%)}
.pc-tarot-overlay[data-difficulty="medium"] .pc-tarot-vignette{background:radial-gradient(ellipse at 50% 46%,rgba(9,4,18,0) 30%,rgba(9,4,18,.24) 54%,rgba(4,1,10,.74) 100%)}
.pc-tarot-overlay[data-difficulty="hard"] .pc-tarot-vignette{background:radial-gradient(ellipse at 50% 46%,rgba(9,4,18,.02) 24%,rgba(9,4,18,.36) 50%,rgba(3,0,8,.88) 100%)}
.pc-tarot-overlay[data-difficulty="extreme"] .pc-tarot-vignette{background:radial-gradient(ellipse at 50% 46%,rgba(22,4,16,.06) 20%,rgba(12,2,10,.44) 46%,rgba(2,0,5,.95) 100%),radial-gradient(circle at 50% 104%,rgba(255,79,150,.13),transparent 56%)}
.pc-tarot-overlay__stage{position:relative;display:grid;grid-template-columns:minmax(0,1fr);grid-template-rows:auto minmax(0,1fr);align-items:stretch;justify-items:stretch;gap:clamp(8px,1.8vh,14px);width:min(100%,1180px);max-width:100%;height:100%;max-height:920px;min-width:0;min-height:0;padding:clamp(8px,1.8vh,20px) clamp(8px,1.8vw,18px);overflow:hidden;pointer-events:auto;scrollbar-width:thin;scrollbar-color:rgba(255,95,168,.55) transparent}
.pc-tarot-overlay__header{display:flex;flex-direction:column;align-items:center;justify-self:center;width:100%;gap:5px;text-align:center;pointer-events:none;max-width:780px}
.pc-tarot-overlay__eyebrow{font-size:11px;font-weight:800;letter-spacing:.34em;text-transform:uppercase;color:#ff93c8;text-shadow:0 0 16px rgba(255,79,150,.5)}
.pc-tarot-overlay__title-row{display:flex;align-items:center;justify-content:center;gap:10px;flex-wrap:wrap}
.pc-tarot-overlay__title{font-size:24px;line-height:1.15;font-weight:800;letter-spacing:-.01em;color:#fdf6ff;text-shadow:0 2px 18px rgba(255,79,150,.24)}
.pc-tarot-overlay__badge{display:inline-flex;align-items:center;padding:3px 11px;border-radius:999px;border:1px solid rgba(255,95,168,.5);background:rgba(255,79,150,.14);color:#ffd3e8;font-size:10.5px;font-weight:800;letter-spacing:.15em;text-transform:uppercase}
.pc-tarot-overlay[data-difficulty="hard"] .pc-tarot-overlay__badge{border-color:rgba(255,95,168,.72);background:rgba(255,79,150,.22);color:#ffe6f2}
.pc-tarot-overlay[data-difficulty="extreme"] .pc-tarot-overlay__badge{border-color:#ff5fa8;background:rgba(255,79,150,.3);color:#fff2f9;box-shadow:0 0 20px -5px rgba(255,79,150,.85)}
.pc-tarot-overlay__subtitle{font-size:12.5px;line-height:1.45;color:#cdb9db}
.pc-tarot-overlay__note{display:none;font-size:12.5px;font-weight:700;line-height:1.45;color:#ffd6e9;padding:6px 12px;border-radius:999px;border:1px solid rgba(255,95,168,.45);background:rgba(44,12,38,.78)}
.pc-tarot-overlay__note[data-visible="true"]{display:inline-flex}
.pc-tarot-overlay__cards{display:grid;gap:clamp(8px,1.5vw,16px);justify-content:center;align-items:center;width:100%;height:100%;min-width:0;min-height:0;pointer-events:none;overflow:hidden}
.pc-tarot-overlay__cards[data-layout="row"]{display:flex;flex-direction:row;align-items:stretch;justify-content:center;align-self:center;height:auto;max-height:100%}
.pc-tarot-overlay__cards[data-layout="row"] .pc-tarot-card{flex:1 1 0;width:auto;min-width:0;max-width:430px;max-height:100%}
.pc-tarot-overlay__cards[data-layout="two-one"]{grid-template-columns:repeat(2,minmax(0,420px));grid-template-rows:repeat(2,minmax(210px,1fr));align-items:stretch;align-content:start;justify-content:center;overflow-x:hidden;overflow-y:auto;overscroll-behavior:contain;padding:2px 4px 6px;scrollbar-width:thin;scrollbar-color:rgba(255,95,168,.55) transparent}
.pc-tarot-overlay__cards[data-layout="two-one"] .pc-tarot-card:nth-child(3){grid-column:1 / -1;justify-self:center;width:min(100%,420px);max-width:420px}
.pc-tarot-overlay__cards[data-layout="stack"]{display:flex;flex-direction:column;align-items:center;justify-content:flex-start;gap:clamp(10px,1.6vh,16px);overflow-x:hidden;overflow-y:auto;overscroll-behavior:contain;padding:2px 4px 10px;scrollbar-width:thin;scrollbar-color:rgba(255,95,168,.55) transparent}
.pc-tarot-overlay__cards[data-layout="stack"] .pc-tarot-card{flex:0 0 auto;width:100%;max-width:460px;max-height:min(72dvh,560px)}
.pc-tarot-card{position:relative;display:flex;flex-direction:column;align-items:stretch;gap:10px;width:100%;min-width:0;max-height:100%;min-height:0;padding:20px 18px 15px;margin:0;text-align:left;color:#f8effc;font:inherit;cursor:pointer;pointer-events:auto;appearance:none;-webkit-appearance:none;border-radius:22px;overflow:hidden;isolation:isolate;--tarot-accent:#ff6fb2;--tarot-accent-soft:rgba(255,111,178,.4);--tarot-glow:rgba(255,79,150,.42);--tarot-frame:rgba(255,111,178,.3);border:1px solid rgba(255,111,178,.48);background:radial-gradient(125% 90% at 50% 0%,rgba(112,52,148,.44),transparent 62%),linear-gradient(180deg,#241232 0%,#150a21 72%,#0e0616 100%);box-shadow:0 18px 44px -26px rgba(0,0,0,.9),inset 0 1px 0 rgba(255,255,255,.07);transition:transform .18s ease,border-color .18s ease,box-shadow .18s ease,opacity .2s ease;animation:pc-tarot-rise .28s ease backwards}
.pc-tarot-overlay__cards[data-count="2"] .pc-tarot-card:nth-child(2){animation-delay:.05s}
.pc-tarot-overlay__cards[data-count="3"] .pc-tarot-card:nth-child(2){animation-delay:.05s}
.pc-tarot-overlay__cards[data-count="3"] .pc-tarot-card:nth-child(3){animation-delay:.1s}
@keyframes pc-tarot-rise{from{opacity:0;transform:translateY(14px) scale(.985)}to{opacity:1;transform:none}}
.pc-tarot-card>*{position:relative;z-index:1}
.pc-tarot-card>:not(.pc-tarot-card__settings){flex:0 0 auto}
.pc-tarot-card::before{content:"";position:absolute;inset:6px;border-radius:17px;border:1px solid var(--tarot-frame);pointer-events:none;z-index:0}
.pc-tarot-card::after{content:"";position:absolute;inset:0;border-radius:inherit;pointer-events:none;z-index:0;background:linear-gradient(180deg,rgba(255,255,255,.08),transparent 22%,transparent 78%,rgba(0,0,0,.28))}
.pc-tarot-card:hover:not(:disabled),.pc-tarot-card:focus-visible{border-color:var(--tarot-accent);transform:translateY(-2px) scale(1.004);box-shadow:0 24px 54px -26px rgba(0,0,0,.95),0 0 0 1px var(--tarot-accent-soft),0 0 38px -6px var(--tarot-glow),inset 0 1px 0 rgba(255,255,255,.1)}
.pc-tarot-card:focus-visible{outline:2px solid #ff77b8;outline-offset:-4px}
.pc-tarot-card:active:not(:disabled){transform:translateY(-1px) scale(1.002)}
.pc-tarot-card:disabled{cursor:default}
.pc-tarot-card.is-selected,.pc-tarot-card[data-state="applying"],.pc-tarot-card[data-state="applied"],.pc-tarot-card[data-state="expired"],.pc-tarot-card[data-state="failed"]{border-color:#ff6fb2;transform:translateY(-2px) scale(1.012);box-shadow:0 30px 66px -26px rgba(0,0,0,.96),0 0 0 1px rgba(255,123,183,.6),0 0 48px -8px rgba(255,79,150,.68),inset 0 1px 0 rgba(255,255,255,.12)}
.pc-tarot-card.is-dismissed{opacity:0;transform:scale(.94) translateY(10px);visibility:hidden;pointer-events:none;transition:opacity .2s ease,transform .2s ease,visibility 0s linear .2s}
.pc-tarot-card[data-difficulty="easy"]{--tarot-accent:#f18ac5;--tarot-accent-soft:rgba(241,138,197,.3);--tarot-glow:rgba(241,138,197,.24);--tarot-frame:rgba(241,138,197,.22);border-color:rgba(241,138,197,.36);background:radial-gradient(120% 90% at 50% 0%,rgba(92,48,124,.34),transparent 64%),linear-gradient(180deg,#21112e 0%,#140a1f 78%,#100716 100%);box-shadow:0 16px 38px -26px rgba(0,0,0,.85),inset 0 1px 0 rgba(255,255,255,.06)}
.pc-tarot-card[data-difficulty="medium"]{--tarot-accent:#ff7fbd;--tarot-accent-soft:rgba(255,127,189,.42);--tarot-glow:rgba(255,111,178,.4);--tarot-frame:rgba(255,127,189,.36);border-color:rgba(255,127,189,.54);background:radial-gradient(125% 90% at 50% 0%,rgba(112,52,148,.46),transparent 62%),linear-gradient(180deg,#251233 0%,#160a22 72%,#100718 100%);box-shadow:0 20px 48px -26px rgba(0,0,0,.92),0 0 0 1px rgba(255,127,189,.16),inset 0 1px 0 rgba(255,255,255,.08)}
.pc-tarot-card[data-difficulty="hard"]{--tarot-accent:#ff5fa8;--tarot-accent-soft:rgba(255,95,168,.52);--tarot-glow:rgba(255,79,150,.56);--tarot-frame:rgba(255,95,168,.48);border:2px solid rgba(255,95,168,.66);background:radial-gradient(120% 80% at 50% 0%,rgba(126,52,152,.5),transparent 58%),radial-gradient(90% 70% at 50% 110%,rgba(255,79,150,.14),transparent 60%),linear-gradient(180deg,#1f0d2c 0%,#12071c 62%,#0a0412 100%);box-shadow:0 24px 56px -24px rgba(0,0,0,.96),0 0 0 1px rgba(255,95,168,.22),0 0 34px -14px rgba(255,79,150,.45),inset 0 0 26px rgba(0,0,0,.4),inset 0 1px 0 rgba(255,255,255,.09)}
.pc-tarot-card[data-difficulty="hard"]::before{inset:5px;border-color:rgba(255,95,168,.34);border-radius:15px}
.pc-tarot-card[data-difficulty="extreme"]{--tarot-accent:#ff4f96;--tarot-accent-soft:rgba(255,79,150,.6);--tarot-glow:rgba(255,63,140,.74);--tarot-frame:rgba(255,79,150,.54);border:2px solid rgba(255,79,150,.88);background:radial-gradient(110% 70% at 50% -8%,rgba(255,79,150,.26),transparent 52%),radial-gradient(90% 80% at 50% 112%,rgba(120,32,120,.32),transparent 62%),linear-gradient(180deg,#170819 0%,#0b0311 58%,#050108 100%);box-shadow:0 28px 64px -22px rgba(0,0,0,.98),0 0 0 1px rgba(255,79,150,.32),0 0 44px -8px rgba(255,63,140,.62),inset 0 0 38px rgba(0,0,0,.55),inset 0 1px 0 rgba(255,255,255,.1)}
.pc-tarot-card[data-difficulty="extreme"]::before{inset:5px;border-color:rgba(255,79,150,.58);border-radius:15px;box-shadow:inset 0 0 0 1px rgba(255,79,150,.16)}
.pc-tarot-card[data-difficulty="extreme"]::after{background:radial-gradient(80% 50% at 50% 0%,rgba(255,79,150,.16),transparent 70%),linear-gradient(180deg,rgba(255,255,255,.05),transparent 24%,transparent 76%,rgba(0,0,0,.38))}
.pc-tarot-card__corner{position:absolute;width:18px;height:18px;pointer-events:none;z-index:0;border:0 solid var(--tarot-accent);opacity:.55}
.pc-tarot-card__corner--tl{left:10px;top:10px;border-left-width:2px;border-top-width:2px;border-top-left-radius:6px}
.pc-tarot-card__corner--tr{right:10px;top:10px;border-right-width:2px;border-top-width:2px;border-top-right-radius:6px}
.pc-tarot-card__corner--bl{left:10px;bottom:10px;border-left-width:2px;border-bottom-width:2px;border-bottom-left-radius:6px}
.pc-tarot-card__corner--br{right:10px;bottom:10px;border-right-width:2px;border-bottom-width:2px;border-bottom-right-radius:6px}
.pc-tarot-card[data-difficulty="easy"] .pc-tarot-card__corner{display:none}
.pc-tarot-card[data-difficulty="medium"] .pc-tarot-card__corner{width:14px;height:14px;opacity:.42}
.pc-tarot-card[data-difficulty="hard"] .pc-tarot-card__corner{width:22px;height:22px;opacity:.8}
.pc-tarot-card[data-difficulty="extreme"] .pc-tarot-card__corner{width:26px;height:26px;opacity:1;filter:drop-shadow(0 0 6px rgba(255,79,150,.8))}
.pc-tarot-card__crest{display:flex;align-items:center;justify-content:center;min-height:44px;margin:-4px auto 0;width:100%;max-width:190px;color:var(--tarot-accent)}
.pc-tarot-card__crest svg{display:block;width:100%;max-width:168px;height:auto;overflow:visible}
.pc-tarot-card[data-difficulty="easy"] .pc-tarot-card__crest{max-width:126px;opacity:.82}
.pc-tarot-card[data-difficulty="medium"] .pc-tarot-card__crest{max-width:154px;filter:drop-shadow(0 0 5px rgba(255,79,150,.32))}
.pc-tarot-card[data-difficulty="hard"] .pc-tarot-card__crest{max-width:178px;filter:drop-shadow(0 0 8px rgba(255,79,150,.55))}
.pc-tarot-card[data-difficulty="extreme"] .pc-tarot-card__crest{max-width:196px;min-height:52px;filter:drop-shadow(0 0 11px rgba(255,79,150,.85))}
.tc-crest-line{fill:none;stroke:var(--tarot-accent);stroke-width:2;stroke-linecap:round;stroke-linejoin:round}
.tc-crest-line--soft{opacity:.55;stroke-width:1.5}
.tc-crest-line--strong{stroke-width:2.6}
.tc-crest-fill{fill:var(--tarot-accent);opacity:.92}
.tc-crest-core{fill:#fff3fa}
.pc-tarot-card__eyebrow{display:block;text-align:center;font-size:9.5px;font-weight:800;letter-spacing:.24em;text-transform:uppercase;color:#e6b7d4;opacity:.92}
.pc-tarot-card__title{display:block;text-align:center;font-size:22px;line-height:1.12;font-weight:800;letter-spacing:-.005em;color:#fff5fc;text-shadow:0 2px 14px rgba(255,79,150,.25);overflow-wrap:anywhere}
.pc-tarot-card[data-difficulty="extreme"] .pc-tarot-card__title{font-size:23px;text-shadow:0 2px 18px rgba(255,79,150,.48)}
.pc-tarot-card__meta{display:flex;align-items:center;justify-content:center;gap:6px;flex-wrap:wrap}
.pc-tarot-card__meta-pill{display:inline-flex;align-items:center;padding:2px 8px;border-radius:999px;border:1px solid var(--tarot-frame);background:rgba(12,4,20,.42);color:#e6c3de;font-size:9.5px;font-weight:800;letter-spacing:.1em;text-transform:uppercase}
.pc-tarot-card__divider{display:block;height:1px;width:100%;background:linear-gradient(90deg,transparent,var(--tarot-frame),transparent);opacity:.9}
.pc-tarot-card__duration{display:flex;flex-direction:column;align-items:center;gap:2px;padding:8px 10px;border-radius:12px;border:1px solid var(--tarot-frame);background:linear-gradient(180deg,rgba(255,79,150,.12),rgba(12,4,20,.5));text-align:center}
.pc-tarot-card[data-difficulty="extreme"] .pc-tarot-card__duration{border-color:rgba(255,79,150,.48);background:linear-gradient(180deg,rgba(255,79,150,.2),rgba(10,2,10,.62));box-shadow:inset 0 0 18px rgba(255,63,140,.12)}
.pc-tarot-card__duration-label{display:block;font-size:9px;font-weight:800;letter-spacing:.22em;text-transform:uppercase;color:#d7b6d9}
.pc-tarot-card__duration-value{display:block;font-size:19px;line-height:1.2;font-weight:800;letter-spacing:-.01em;color:#ffd1e8;font-variant-numeric:tabular-nums;text-shadow:0 0 16px rgba(255,79,150,.36);overflow-wrap:anywhere}
.pc-tarot-card[data-difficulty="extreme"] .pc-tarot-card__duration-value{color:#ffe0f0;text-shadow:0 0 20px rgba(255,63,140,.6)}
.pc-tarot-card__settings{display:flex;flex-direction:column;gap:7px;flex:1 1 auto;min-height:0;overflow-x:hidden;overflow-y:auto;overscroll-behavior:contain;padding-right:3px;scrollbar-width:thin;scrollbar-color:rgba(255,95,168,.55) transparent}
.pc-tarot-card__setting{display:flex;flex:0 0 auto;flex-direction:column;gap:3px;min-width:0;padding:7px 9px;border-radius:10px;border:1px solid rgba(255,255,255,.07);background:rgba(10,4,18,.42)}
.pc-tarot-card[data-difficulty="hard"] .pc-tarot-card__setting{border-color:rgba(255,95,168,.14);background:rgba(12,3,18,.5)}
.pc-tarot-card[data-difficulty="extreme"] .pc-tarot-card__setting{border-color:rgba(255,79,150,.2);background:rgba(16,3,14,.56)}
.pc-tarot-card__setting-head{display:flex;align-items:center;justify-content:space-between;gap:6px;min-width:0}
.pc-tarot-card__setting-title{font-size:12px;font-weight:800;letter-spacing:.01em;color:#fbe7f6;overflow-wrap:anywhere}
.pc-tarot-card__severity{flex:0 0 auto;display:inline-flex;align-items:center;padding:1px 7px;border-radius:999px;border:1px solid rgba(255,95,168,.36);background:rgba(255,79,150,.12);color:#ffc9e2;font-size:9px;font-weight:800;letter-spacing:.09em;text-transform:uppercase}
.pc-tarot-card__setting[data-severity="2"] .pc-tarot-card__severity{border-color:rgba(255,95,168,.48);background:rgba(255,79,150,.17);color:#ffd4e9}
.pc-tarot-card__setting[data-severity="3"] .pc-tarot-card__severity{border-color:rgba(255,95,168,.62);background:rgba(255,79,150,.23);color:#ffe1f0}
.pc-tarot-card__setting[data-severity="4"] .pc-tarot-card__severity{border-color:rgba(255,95,168,.86);background:rgba(255,79,150,.32);color:#fff3fa;box-shadow:0 0 12px -4px rgba(255,79,150,.72)}
.pc-tarot-card__line{display:block;font-size:11.5px;line-height:1.42;color:#dcc7e6;overflow-wrap:anywhere}
.pc-tarot-card[data-difficulty="extreme"] .pc-tarot-card__line{color:#ead2e4}
.pc-tarot-card__status{display:none;flex-direction:column;align-items:flex-start;gap:4px;flex:0 0 auto;max-height:112px;overflow-y:auto;overscroll-behavior:contain;margin-top:1px;padding:8px 10px;border-radius:11px;border:1px solid rgba(255,95,168,.4);background:rgba(30,10,34,.84);color:#ffe8f3;font-size:12px;font-weight:700;line-height:1.4;scrollbar-width:thin;scrollbar-color:rgba(255,95,168,.55) transparent}
.pc-tarot-card__status[data-visible="true"]{display:flex}
.pc-tarot-card__status[data-tone="success"]{border-color:rgba(255,95,168,.8);background:linear-gradient(180deg,rgba(255,79,150,.26),rgba(78,22,74,.58));color:#fff5fb;box-shadow:0 0 24px -8px rgba(255,79,150,.8)}
.pc-tarot-card__status[data-tone="failed"],.pc-tarot-card__status[data-tone="expired"]{border-color:rgba(255,176,214,.5);background:rgba(52,16,48,.82);color:#ffd9eb}
.pc-tarot-card__status-text{display:block}
.pc-tarot-card__status-text::before{content:"";display:inline-block;width:7px;height:7px;margin-right:7px;border-radius:50%;background:#ff6fb2;box-shadow:0 0 10px rgba(255,79,150,.9);vertical-align:middle}
.pc-tarot-card__issues{display:flex;flex-direction:column;gap:2px;font-weight:500;color:#ffc9e1}
.pc-tarot-card__issues:empty{display:none}
.pc-tarot-card__issue{display:block;font-size:11px;line-height:1.35;overflow-wrap:anywhere}
.pc-tarot-card__footer{display:flex;align-items:center;justify-content:center;gap:8px;flex:0 0 auto;min-height:32px;margin-top:2px;padding:7px 10px;border-radius:11px;border:1px solid var(--tarot-frame);background:linear-gradient(180deg,rgba(255,79,150,.16),rgba(20,7,28,.62));color:#ffd7eb;font-size:10.5px;font-weight:800;letter-spacing:.13em;line-height:1.2;text-transform:uppercase;box-shadow:inset 0 1px 0 rgba(255,255,255,.06);transition:border-color .18s ease,background .18s ease,color .18s ease,box-shadow .18s ease}
.pc-tarot-card:hover:not(:disabled) .pc-tarot-card__footer,.pc-tarot-card:focus-visible .pc-tarot-card__footer{border-color:var(--tarot-accent);background:linear-gradient(180deg,rgba(255,79,150,.3),rgba(46,11,42,.72));color:#fff4fb;box-shadow:inset 0 1px 0 rgba(255,255,255,.12),0 0 20px -8px var(--tarot-glow)}
.pc-tarot-card__footer-icon{display:inline-block;font-size:13px;line-height:1;transition:transform .18s ease}
.pc-tarot-card:hover:not(:disabled) .pc-tarot-card__footer-icon,.pc-tarot-card:focus-visible .pc-tarot-card__footer-icon{transform:translateX(2px)}
.pc-tarot-card:disabled .pc-tarot-card__footer{opacity:.72}
.pc-tarot-card[data-state="applied"] .pc-tarot-card__footer{border-color:rgba(255,95,168,.8);background:linear-gradient(180deg,rgba(255,79,150,.3),rgba(78,22,74,.66));color:#fff5fb}
.pc-tarot-card[data-state="failed"] .pc-tarot-card__footer,.pc-tarot-card[data-state="expired"] .pc-tarot-card__footer{border-color:rgba(255,176,214,.42);color:#ffd9eb}
.pc-tarot-overlay[data-compact="true"] .pc-tarot-overlay__stage{gap:8px;padding:8px 10px}
.pc-tarot-overlay[data-compact="true"] .pc-tarot-overlay__header{gap:2px}
.pc-tarot-overlay[data-compact="true"] .pc-tarot-overlay__eyebrow{font-size:9.5px;letter-spacing:.27em}
.pc-tarot-overlay[data-compact="true"] .pc-tarot-overlay__title{font-size:20px}
.pc-tarot-overlay[data-compact="true"] .pc-tarot-overlay__subtitle{font-size:11.5px;line-height:1.35}
.pc-tarot-overlay[data-compact="true"] .pc-tarot-card{gap:7px;padding:12px 13px 11px;border-radius:18px}
.pc-tarot-overlay[data-compact="true"] .pc-tarot-card::before{inset:4px;border-radius:14px}
.pc-tarot-overlay[data-compact="true"] .pc-tarot-card__crest{min-height:28px;margin-top:-2px;max-width:124px}
.pc-tarot-overlay[data-compact="true"] .pc-tarot-card__crest svg{width:auto;height:22px;max-width:100%}
.pc-tarot-overlay[data-compact="true"] .pc-tarot-card[data-difficulty="extreme"] .pc-tarot-card__crest svg{height:24px}
.pc-tarot-overlay[data-compact="true"] .pc-tarot-card[data-difficulty="easy"] .pc-tarot-card__crest{max-width:100px}
.pc-tarot-overlay[data-compact="true"] .pc-tarot-card[data-difficulty="medium"] .pc-tarot-card__crest{max-width:120px}
.pc-tarot-overlay[data-compact="true"] .pc-tarot-card[data-difficulty="hard"] .pc-tarot-card__crest{max-width:136px}
.pc-tarot-overlay[data-compact="true"] .pc-tarot-card[data-difficulty="extreme"] .pc-tarot-card__crest{max-width:146px;min-height:32px}
.pc-tarot-overlay[data-compact="true"] .pc-tarot-card__eyebrow{font-size:8.5px;letter-spacing:.2em}
.pc-tarot-overlay[data-compact="true"] .pc-tarot-card__title{font-size:18px}
.pc-tarot-overlay[data-compact="true"] .pc-tarot-card[data-difficulty="extreme"] .pc-tarot-card__title{font-size:19px}
.pc-tarot-overlay[data-compact="true"] .pc-tarot-card__meta{gap:4px}
.pc-tarot-overlay[data-compact="true"] .pc-tarot-card__meta-pill{padding:1px 6px;font-size:9.5px;letter-spacing:.07em}
.pc-tarot-overlay[data-compact="true"] .pc-tarot-card__duration{gap:1px;padding:5px 8px;border-radius:10px}
.pc-tarot-overlay[data-compact="true"] .pc-tarot-card__duration-label{font-size:9px;letter-spacing:.18em}
.pc-tarot-overlay[data-compact="true"] .pc-tarot-card__duration-value{font-size:16px}
.pc-tarot-overlay[data-compact="true"] .pc-tarot-card__settings{gap:5px}
.pc-tarot-overlay[data-compact="true"] .pc-tarot-card__setting{gap:2px;padding:5px 7px;border-radius:8px}
.pc-tarot-overlay[data-compact="true"] .pc-tarot-card__setting-title{font-size:12px}
.pc-tarot-overlay[data-compact="true"] .pc-tarot-card__severity{padding:1px 5px;font-size:9px}
.pc-tarot-overlay[data-compact="true"] .pc-tarot-card__line{font-size:11.5px;line-height:1.38}
.pc-tarot-overlay[data-compact="true"] .pc-tarot-card__status{padding:6px 8px;font-size:11px}
.pc-tarot-overlay[data-compact="true"] .pc-tarot-card__footer{min-height:28px;padding:5px 8px;font-size:10.5px;letter-spacing:.1em}
.pc-tarot-overlay__cards[data-layout="two-one"] .pc-tarot-card{gap:4px;padding:10px 12px 9px;border-radius:18px}
.pc-tarot-overlay__cards[data-layout="two-one"] .pc-tarot-card::before{inset:4px;border-radius:14px}
.pc-tarot-overlay__cards[data-layout="two-one"] .pc-tarot-card .pc-tarot-card__crest{min-height:20px;max-width:96px;margin-top:-2px}
.pc-tarot-overlay__cards[data-layout="two-one"] .pc-tarot-card .pc-tarot-card__crest svg{width:auto;height:20px;max-width:100%}
.pc-tarot-overlay__cards[data-layout="two-one"] .pc-tarot-card[data-difficulty="extreme"] .pc-tarot-card__crest{min-height:24px;max-width:110px}
.pc-tarot-overlay__cards[data-layout="two-one"] .pc-tarot-card[data-difficulty="extreme"] .pc-tarot-card__crest svg{height:24px}
.pc-tarot-overlay__cards[data-layout="two-one"] .pc-tarot-card__eyebrow{font-size:8.5px;letter-spacing:.2em}
.pc-tarot-overlay__cards[data-layout="two-one"] .pc-tarot-card__title{font-size:17px}
.pc-tarot-overlay__cards[data-layout="two-one"] .pc-tarot-card[data-difficulty="extreme"] .pc-tarot-card__title{font-size:18px}
.pc-tarot-overlay__cards[data-layout="two-one"] .pc-tarot-card__meta{gap:4px}
.pc-tarot-overlay__cards[data-layout="two-one"] .pc-tarot-card__meta-pill{padding:1px 6px;font-size:9.5px;letter-spacing:.07em}
.pc-tarot-overlay__cards[data-layout="two-one"] .pc-tarot-card__duration{gap:1px;padding:4px 7px;border-radius:9px}
.pc-tarot-overlay__cards[data-layout="two-one"] .pc-tarot-card__duration-label{font-size:9px;letter-spacing:.18em}
.pc-tarot-overlay__cards[data-layout="two-one"] .pc-tarot-card__duration-value{font-size:15px}
.pc-tarot-overlay__cards[data-layout="two-one"] .pc-tarot-card__settings{gap:4px}
.pc-tarot-overlay__cards[data-layout="two-one"] .pc-tarot-card__setting{gap:2px;padding:4px 6px;border-radius:8px}
.pc-tarot-overlay__cards[data-layout="two-one"] .pc-tarot-card__setting-title{font-size:12px}
.pc-tarot-overlay__cards[data-layout="two-one"] .pc-tarot-card__severity{padding:1px 5px;font-size:9px}
.pc-tarot-overlay__cards[data-layout="two-one"] .pc-tarot-card__line{font-size:11.5px;line-height:1.38}
.pc-tarot-overlay__cards[data-layout="two-one"] .pc-tarot-card__status{max-height:64px;padding:5px 7px;font-size:10px}
.pc-tarot-overlay__cards[data-layout="two-one"] .pc-tarot-card__footer{min-height:24px;margin-top:0;padding:4px 7px;font-size:10px;letter-spacing:.09em}
.pc-tarot-overlay__cards[data-layout="two-one"] .pc-tarot-card__footer-icon{font-size:11px}
@media(max-width:420px){
  .pc-tarot-overlay{padding:6px 6px}
  .pc-tarot-overlay__stage{padding:8px 6px}
  .pc-tarot-card{padding:14px 12px 12px;border-radius:18px}
  .pc-tarot-card__title{font-size:20px}
  .pc-tarot-overlay__title{font-size:20px}
  .pc-tarot-overlay__cards[data-layout="stack"] .pc-tarot-card{max-height:78dvh}
}
@media(prefers-reduced-motion:reduce){
  .pc-tarot-card,.pc-tarot-card__status,.pc-tarot-card__footer,.pc-tarot-card__footer-icon{animation:none!important;transition:none!important}
  .pc-tarot-card:hover:not(:disabled),.pc-tarot-card:focus-visible{transform:none}
  .pc-tarot-card:hover:not(:disabled) .pc-tarot-card__footer-icon,.pc-tarot-card:focus-visible .pc-tarot-card__footer-icon{transform:none}
}
`;

  function makeEl(doc, tag, className, text) {
    const node = doc.createElement(tag);
    if (className) node.className = className;
    if (!node.dataset) node.dataset = {};
    if (text !== undefined) node.textContent = String(text);
    return node;
  }

  function append(parent, ...children) {
    for (const child of children) {
      if (!child) continue;
      if (typeof parent.appendChild === "function") parent.appendChild(child);
      else if (typeof parent.append === "function") parent.append(child);
    }
  }

  function detach(node) {
    if (!node) return;
    try {
      if (node.parentNode && typeof node.parentNode.removeChild === "function") {
        node.parentNode.removeChild(node);
      } else if (typeof node.remove === "function") {
        node.remove();
      }
    } catch {}
  }

  function addClass(node, name) {
    if (!node || !name) return;
    if (node.classList && typeof node.classList.add === "function") {
      node.classList.add(name);
      return;
    }
    const parts = String(node.className || "").split(/\s+/).filter(Boolean);
    if (!parts.includes(name)) parts.push(name);
    node.className = parts.join(" ");
  }

  function setData(node, key, value) {
    if (!node) return;
    if (!node.dataset) node.dataset = {};
    const text = String(value);
    node.dataset[key] = text;
    if (typeof node.setAttribute === "function") node.setAttribute("data-" + key, text);
  }

  function setAttrs(node, attrs) {
    if (!node || typeof node.setAttribute !== "function") return;
    for (const key of Object.keys(attrs || {})) node.setAttribute(key, String(attrs[key]));
  }

  function on(node, type, handler) {
    if (!node || typeof node.addEventListener !== "function") return () => {};
    node.addEventListener(type, handler);
    return () => {
      try {
        if (typeof node.removeEventListener === "function") node.removeEventListener(type, handler);
      } catch {}
    };
  }

  function errorMessage(error) {
    if (typeof error === "string" && error.trim()) return error.trim().slice(0, 180);
    if (error && typeof error.message === "string" && error.message.trim()) {
      return error.message.trim().slice(0, 180);
    }
    return "The card could not be applied.";
  }

  function failureLabels(failures) {
    if (!Array.isArray(failures)) return [];
    const seen = new Set();
    const labels = [];
    for (const item of failures) {
      let label = "";
      if (typeof item === "string") label = item.trim();
      else if (item && typeof item === "object") {
        label = String(item.label || item.title || item.controlId || "").trim();
      }
      if (!label || seen.has(label)) continue;
      seen.add(label);
      labels.push(label.slice(0, 80));
      if (labels.length >= 12) break;
    }
    return labels;
  }

  function buildCrest(doc, difficulty) {
    const wrap = makeEl(doc, "span", "pc-tarot-card__crest");
    wrap.setAttribute("aria-hidden", "true");
    if (typeof doc.createElementNS !== "function") return wrap;
    const svg = doc.createElementNS(SVG_NS, "svg");
    setAttrs(svg, { viewBox: "0 0 160 60", "aria-hidden": "true", focusable: "false" });
    const add = (tag, attrs) => {
      const node = doc.createElementNS(SVG_NS, tag);
      setAttrs(node, attrs);
      append(svg, node);
      return node;
    };
    if (difficulty === "easy") {
      add("path", { d: "M 26 30 H 62 M 98 30 H 134", class: "tc-crest-line tc-crest-line--soft" });
      add("path", { d: "M 80 13 L 94 30 L 80 47 L 66 30 Z", class: "tc-crest-line" });
      add("circle", { cx: "80", cy: "30", r: "3.2", class: "tc-crest-fill" });
    } else if (difficulty === "medium") {
      add("path", { d: "M 20 37 C 42 13 118 13 140 37", class: "tc-crest-line" });
      add("path", { d: "M 36 43 C 52 25 108 25 124 43", class: "tc-crest-line tc-crest-line--soft" });
      add("path", { d: "M 80 10 L 100 32 L 80 52 L 60 32 Z", class: "tc-crest-line" });
      add("path", { d: "M 80 20 L 90 32 L 80 42 L 70 32 Z", class: "tc-crest-fill" });
      add("circle", { cx: "42", cy: "21", r: "2.4", class: "tc-crest-fill" });
      add("circle", { cx: "118", cy: "21", r: "2.4", class: "tc-crest-fill" });
    } else if (difficulty === "hard") {
      add("path", { d: "M 24 48 L 34 18 L 48 37 L 62 13 L 80 35 L 98 13 L 112 37 L 126 18 L 136 48", class: "tc-crest-line" });
      add("path", { d: "M 36 51 H 124", class: "tc-crest-line tc-crest-line--soft" });
      add("path", { d: "M 80 25 L 92 37 L 80 51 L 68 37 Z", class: "tc-crest-fill" });
      add("path", { d: "M 18 46 L 26 28 M 142 46 L 134 28", class: "tc-crest-line tc-crest-line--soft" });
    } else {
      add("path", { d: "M 26 54 C 6 42 6 20 22 6 C 19 24 30 36 48 42 C 42 46 34 50 26 54 Z", class: "tc-crest-fill" });
      add("path", { d: "M 134 54 C 154 42 154 20 138 6 C 141 24 130 36 112 42 C 118 46 126 50 134 54 Z", class: "tc-crest-fill" });
      add("path", { d: "M 46 52 C 40 38 44 26 56 20 C 54 30 58 38 66 42 Z", class: "tc-crest-line" });
      add("path", { d: "M 114 52 C 120 38 116 26 104 20 C 106 30 102 38 94 42 Z", class: "tc-crest-line" });
      add("path", { d: "M 80 8 L 102 32 L 80 56 L 58 32 Z", class: "tc-crest-line tc-crest-line--strong" });
      add("path", { d: "M 80 18 L 92 32 L 80 46 L 68 32 Z", class: "tc-crest-fill" });
      add("path", { d: "M 80 26 L 85 32 L 80 38 L 75 32 Z", class: "tc-crest-core" });
      add("path", { d: "M 12 55 H 44 M 116 55 H 148", class: "tc-crest-line tc-crest-line--soft" });
    }
    append(wrap, svg);
    return wrap;
  }

  let activeClose = null;

  function mount(options) {
    const opts = options && typeof options === "object" ? options : {};
    const doc = ROOT.document || (typeof document !== "undefined" ? document : null);
    const shared = ROOT.PuppetClientTarotCardsShared || null;
    const overlay = opts.overlay && typeof opts.overlay === "object" ? opts.overlay : null;
    if (!doc || typeof doc.createElement !== "function" || !shared || !overlay) return null;
    if (!Array.isArray(overlay.cards) || !overlay.cards.length) return null;
    const cards = overlay.cards.filter(card => card && typeof card.id === "string" && card.id).slice(0, 3);
    if (!cards.length) return null;
    const host = doc.body || doc.documentElement;
    if (!host || typeof host.appendChild !== "function") return null;
    if (typeof activeClose === "function") {
      try { activeClose(); } catch {}
      activeClose = null;
    }
    const previousFocus = doc.activeElement && doc.activeElement !== doc.body && doc.activeElement !== doc.documentElement
      ? doc.activeElement : null;

    const difficulty = Array.isArray(shared.DIFFICULTIES) && shared.DIFFICULTIES.includes(overlay.difficulty)
      ? overlay.difficulty : "medium";
    const difficultyLabel = (shared.DIFFICULTY_LABELS && shared.DIFFICULTY_LABELS[difficulty]) || "Medium";
    const onSelect = typeof opts.onSelect === "function" ? opts.onSelect : null;
    const onClosed = typeof opts.onClosed === "function" ? opts.onClosed : null;

    const style = doc.createElement("style");
    style.id = STYLE_ID;
    style.textContent = STYLE_TEXT;
    const styleHost = doc.head || host;
    if (styleHost && typeof styleHost.appendChild === "function") styleHost.appendChild(style);

    const root = makeEl(doc, "div", "pc-tarot-overlay");
    root.setAttribute("role", "dialog");
    root.setAttribute("aria-modal", "true");
    root.setAttribute("aria-label", "Tarot Cards — choose one of " + cards.length + " cards");
    root.setAttribute("data-difficulty", difficulty);
    setData(root, "difficulty", difficulty);
    setData(root, "count", String(cards.length));
    setData(root, "state", "open");

    const vignette = makeEl(doc, "div", "pc-tarot-vignette");
    vignette.setAttribute("aria-hidden", "true");

    const stage = makeEl(doc, "div", "pc-tarot-overlay__stage");
    const header = makeEl(doc, "div", "pc-tarot-overlay__header");
    append(header, makeEl(doc, "span", "pc-tarot-overlay__eyebrow", "TAROT CARDS"));
    const titleRow = makeEl(doc, "span", "pc-tarot-overlay__title-row");
    append(titleRow,
      makeEl(doc, "span", "pc-tarot-overlay__title", "Choose your fate"),
      makeEl(doc, "span", "pc-tarot-overlay__badge", difficultyLabel)
    );
    const subtitle = makeEl(doc, "span", "pc-tarot-overlay__subtitle", "Choose one card. Your choice is final.");
    const headerNote = makeEl(doc, "span", "pc-tarot-overlay__note", "");
    headerNote.setAttribute("role", "status");
    headerNote.setAttribute("aria-live", "polite");
    setData(headerNote, "visible", "false");
    append(header, titleRow, subtitle, headerNote);

    const grid = makeEl(doc, "div", "pc-tarot-overlay__cards");
    setData(grid, "count", String(cards.length));
    grid.setAttribute("data-count", String(cards.length));
    grid.setAttribute("role", "group");
    grid.setAttribute("aria-label", cards.length + " Tarot Cards");

    let closed = false;
    let finished = false;
    let notified = false;
    let autoTimer = null;
    let selectedCardId = null;
    let choosing = false;
    let currentLayout = "";
    let currentCompact = null;
    let resizeObserver = null;
    const entries = [];
    const cleanups = [];

    function focusNode(node) {
      if (!node || typeof node.focus !== "function") return;
      try { node.focus({ preventScroll: true }); }
      catch { try { node.focus(); } catch {} }
    }

    function setCardStateLabel(entry, stateLabel) {
      if (!entry || !entry.baseLabel) return;
      entry.button.setAttribute("aria-label", entry.baseLabel + ". " + stateLabel);
    }

    function enabledEntries() {
      return entries.filter(entry => !entry.button.disabled);
    }

    function focusFirstEnabled() {
      const enabled = enabledEntries();
      if (enabled.length) focusNode(enabled[0].button);
      return enabled.length > 0;
    }

    function applyLayout() {
      if (closed) return currentLayout;
      const viewport = readViewport(root, doc);
      const next = computeLayout({ width: viewport.width, height: viewport.height, cardCount: cards.length });
      if (next.layout !== currentLayout) {
        currentLayout = next.layout;
        setData(root, "layout", next.layout);
        setData(grid, "layout", next.layout);
      }
      if (next.compact !== currentCompact) {
        currentCompact = next.compact;
        setData(root, "compact", next.compact ? "true" : "false");
        setData(grid, "compact", next.compact ? "true" : "false");
      }
      return currentLayout;
    }

    function addViewportListener(target) {
      if (!target || typeof target.addEventListener !== "function") return () => {};
      const handler = () => { applyLayout(); };
      target.addEventListener("resize", handler, { passive: true });
      return () => {
        try { if (typeof target.removeEventListener === "function") target.removeEventListener("resize", handler); } catch {}
      };
    }

    function attachLayoutMonitoring() {
      const Observer = typeof ROOT.ResizeObserver === "function" ? ROOT.ResizeObserver : null;
      if (Observer) {
        try {
          const observer = new Observer(() => { applyLayout(); });
          observer.observe(root);
          resizeObserver = observer;
          cleanups.push(() => {
            try { if (observer && typeof observer.disconnect === "function") observer.disconnect(); } catch {}
            if (resizeObserver === observer) resizeObserver = null;
          });
        } catch {
          resizeObserver = null;
        }
      }
      if (!resizeObserver) cleanups.push(addViewportListener(ROOT));
      const visual = ROOT.visualViewport;
      if (visual && typeof visual.addEventListener === "function") cleanups.push(addViewportListener(visual));
    }

    function setFooter(entry, text) {
      if (!entry || !entry.footerLabel) return;
      entry.footerLabel.textContent = String(text || "Choose this card");
    }

    function entryFromTarget(target) {
      let node = target;
      while (node && node !== grid) {
        for (const entry of entries) {
          if (entry.button === node) return entry;
        }
        node = node.parentNode;
      }
      return null;
    }

    function scrollEntrySettings(entry, key) {
      const settings = entry && entry.settings;
      if (!settings || (key !== "ArrowDown" && key !== "ArrowUp" && key !== "PageDown" && key !== "PageUp" && key !== "Home" && key !== "End")) {
        return false;
      }
      const scrollHeight = Number(settings.scrollHeight) || 0;
      const clientHeight = Number(settings.clientHeight) || 0;
      if (!(scrollHeight > clientHeight + 1)) return false;
      const maxTop = Math.max(0, scrollHeight - clientHeight);
      const page = Math.max(40, Math.round(clientHeight * 0.82));
      let next = Number(settings.scrollTop) || 0;
      if (key === "ArrowDown") next += 44;
      else if (key === "ArrowUp") next -= 44;
      else if (key === "PageDown") next += page;
      else if (key === "PageUp") next -= page;
      else if (key === "Home") next = 0;
      else if (key === "End") next = maxTop;
      settings.scrollTop = Math.min(maxTop, Math.max(0, next));
      return true;
    }

    function handleOverlayKeyDown(event) {
      if (closed || !event) return;
      if (event.__pcTarotKeyHandled) return;
      try { event.__pcTarotKeyHandled = true; } catch {}
      const key = event.key;
      if (key === "Tab") {
        const enabled = enabledEntries();
        if (!enabled.length) {
          if (typeof event.preventDefault === "function") event.preventDefault();
          return;
        }
        const first = enabled[0].button;
        const last = enabled[enabled.length - 1].button;
        const active = doc.activeElement || null;
        const inside = enabled.some(entry => entry.button === active);
        if (event.shiftKey) {
          if (!inside || active === first) {
            if (typeof event.preventDefault === "function") event.preventDefault();
            focusNode(last);
          }
        } else if (!inside || active === last) {
          if (typeof event.preventDefault === "function") event.preventDefault();
          focusNode(first);
        }
        return;
      }
      if (event.altKey || event.ctrlKey || event.metaKey) return;
      const entry = entryFromTarget(event.target);
      if (!entry) return;
      if (scrollEntrySettings(entry, key) && typeof event.preventDefault === "function") event.preventDefault();
    }

    function handleOverlayFocusIn(event) {
      if (closed || !event) return;
      const owner = entryFromTarget(event.target);
      if (owner && !owner.button.disabled) return;
      focusFirstEnabled();
    }

    function handleOverlayPointerDown(event) {
      if (closed || !event) return;
      const owner = entryFromTarget(event.target);
      if (owner && !owner.button.disabled) return;
      if (typeof event.preventDefault === "function") event.preventDefault();
      const enabled = enabledEntries();
      if (enabled.length && !enabled.some(entry => entry.button === doc.activeElement)) {
        focusNode(enabled[0].button);
      }
    }

    function clearAutoTimer() {
      if (autoTimer === null) return;
      const id = autoTimer;
      autoTimer = null;
      try { if (clearTimer) clearTimer(id); } catch {}
    }

    function scheduleClose(delay) {
      if (autoTimer !== null || closed) return;
      const ms = Math.max(0, Number(delay) || 0);
      if (!setTimer) {
        close();
        return;
      }
      autoTimer = setTimer(() => {
        autoTimer = null;
        close();
      }, ms);
    }

    function notifyClosed() {
      if (notified) return;
      notified = true;
      if (!onClosed) return;
      try { onClosed(); }
      catch (error) { console.warn("[Puppet Client Tarot Overlay] onClosed handler failed.", error); }
    }

    function updateStatus(entry, text, tone, issues) {
      if (!entry) return;
      entry.statusText.textContent = String(text || "");
      setData(entry.status, "visible", "true");
      setData(entry.status, "tone", tone || "info");
      const list = failureLabels(issues);
      if (entry.issues && typeof entry.issues.removeChild === "function") {
        while (entry.issues.children && entry.issues.children.length) {
          try { entry.issues.removeChild(entry.issues.children[0]); } catch { break; }
        }
      }
      for (const label of list) {
        append(entry.issues, makeEl(doc, "span", "pc-tarot-card__issue", "Not applied: " + label));
      }
    }

    function disableAll() {
      for (const entry of entries) {
        entry.button.disabled = true;
        entry.button.setAttribute("aria-disabled", "true");
      }
    }

    function markExpiredForSelected(message) {
      const text = message || "This offer has expired.";
      const selected = entries.find(entry => entry.id === selectedCardId) || null;
      if (selected) {
        setData(selected.button, "state", "expired");
        addClass(selected.button, "is-selected");
        setFooter(selected, "Expired");
        setCardStateLabel(selected, "Expired.");
        updateStatus(selected, text, "expired");
        for (const entry of entries) {
          if (entry !== selected) addClass(entry.button, "is-dismissed");
          setCardStateLabel(entry, "Expired.");
        }
      } else {
        for (const entry of entries) {
          addClass(entry.button, "is-dismissed");
          setFooter(entry, "Expired");
          setCardStateLabel(entry, "Expired.");
        }
        headerNote.textContent = text;
        setData(headerNote, "visible", "true");
      }
      setData(root, "state", "expired");
      scheduleClose(1200);
    }

    function showExpired(message) {
      if (closed || finished) return;
      finished = true;
      choosing = false;
      disableAll();
      const text = typeof message === "string" && message.trim() ? message.trim().slice(0, 160) : "This offer has expired.";
      markExpiredForSelected(text);
    }

    function handleResult(entry, result) {
      if (closed) return;
      finished = true;
      choosing = false;
      if (!result || result.ok !== true) {
        if (result && result.expired) {
          setData(entry.button, "state", "expired");
          setFooter(entry, "Expired");
          setCardStateLabel(entry, "Expired.");
          updateStatus(entry, "This offer has expired.", "expired");
          setData(root, "state", "expired");
          scheduleClose(1200);
        } else {
          const detail = result && result.error ? errorMessage(result.error) : "The card could not be applied.";
          const issues = failureLabels(result && result.failures);
          setData(entry.button, "state", "failed");
          setFooter(entry, "Unavailable");
          setCardStateLabel(entry, "Unavailable.");
          updateStatus(entry, "Could not apply: " + detail, "failed", issues);
          setData(root, "state", "failed");
          scheduleClose(Number(shared.FAILURE_CLOSE_MS) || 2600);
        }
        return;
      }
      const issues = failureLabels(result.failures);
      setData(entry.button, "state", "applied");
      setFooter(entry, "Applied");
      setCardStateLabel(entry, "Applied.");
      if (issues.length) {
        updateStatus(entry, "Applied with " + issues.length + " issue" + (issues.length === 1 ? "" : "s"), "success", issues);
      } else {
        updateStatus(entry, "Applied", "success");
      }
      setData(root, "state", "applied");
      scheduleClose(Number(shared.TRANSITION_CLOSE_MS) || 1400);
    }

    async function chooseCard(entry) {
      if (closed || finished || choosing) return;
      choosing = true;
      selectedCardId = entry.id;
      setData(root, "state", "selecting");
      disableAll();
      for (const item of entries) {
        const selected = item === entry;
        if (selected) {
          addClass(item.button, "is-selected");
          setData(item.button, "state", "applying");
          item.button.setAttribute("aria-pressed", "true");
          setFooter(item, "Applying…");
          setCardStateLabel(item, "Applying this card.");
        } else {
          addClass(item.button, "is-dismissed");
          item.button.setAttribute("aria-hidden", "true");
          setFooter(item, "Unavailable");
          setCardStateLabel(item, "Unavailable.");
        }
      }
      updateStatus(entry, "Applying…", "info");
      let result;
      try {
        if (!onSelect) throw new Error("Selection is unavailable.");
        result = await Promise.resolve().then(() => onSelect(entry.id));
      } catch (error) {
        result = { ok: false, error: errorMessage(error) };
      }
      if (closed || finished) return;
      if (!result || typeof result !== "object") {
        result = { ok: false, error: "No selection result was received." };
      }
      handleResult(entry, result);
    }

    cards.forEach((card, index) => {
      const button = makeEl(doc, "button", "pc-tarot-card");
      button.type = "button";
      button.setAttribute("data-card-id", card.id);
      setData(button, "difficulty", difficulty);
      setData(button, "state", "idle");
      const durationText = shared.formatDuration(card.durationMs);
      const detailsId = "pc-tarot-card-details-" + (index + 1);
      const baseLabel = String(card.title || "Tarot Card") + " — " + difficultyLabel + ", " + durationText;
      button.setAttribute("aria-label", baseLabel + ". Choose this card.");
      button.setAttribute("aria-describedby", detailsId);

      for (const corner of ["tl", "tr", "bl", "br"]) {
        const mark = makeEl(doc, "span", "pc-tarot-card__corner pc-tarot-card__corner--" + corner);
        mark.setAttribute("aria-hidden", "true");
        append(button, mark);
      }
      append(button, buildCrest(doc, difficulty));

      const controls = Array.isArray(card.controls) ? card.controls : [];
      const severity = typeof shared.cardSeverity === "function" ? shared.cardSeverity(card) : 1;
      const severityLabel = (shared.SEVERITY_LABELS && shared.SEVERITY_LABELS[severity]) || "Mild";
      const indexLabel = ROMAN[index] || String(index + 1);
      append(button, makeEl(doc, "span", "pc-tarot-card__eyebrow", "Arcana " + indexLabel + " of " + (ROMAN[cards.length - 1] || String(cards.length))));
      append(button, makeEl(doc, "span", "pc-tarot-card__title", String(card.title || "Tarot Card")));
      const meta = makeEl(doc, "span", "pc-tarot-card__meta");
      append(meta,
        makeEl(doc, "span", "pc-tarot-card__meta-pill", difficultyLabel + " difficulty"),
        makeEl(doc, "span", "pc-tarot-card__meta-pill", controls.length + " setting" + (controls.length === 1 ? "" : "s")),
        makeEl(doc, "span", "pc-tarot-card__meta-pill", "Peak: " + severityLabel)
      );
      append(button, meta);
      append(button, makeEl(doc, "span", "pc-tarot-card__divider"));

      const duration = makeEl(doc, "span", "pc-tarot-card__duration");
      append(duration,
        makeEl(doc, "span", "pc-tarot-card__duration-label", "Duration"),
        makeEl(doc, "strong", "pc-tarot-card__duration-value", durationText)
      );
      append(button, duration);

      const settings = makeEl(doc, "span", "pc-tarot-card__settings");
      settings.id = detailsId;
      for (const control of controls) {
        const info = shared.describeControl(control.controlId, control.payload);
        const setting = makeEl(doc, "span", "pc-tarot-card__setting");
        setData(setting, "severity", String(control.severity || 1));
        const head = makeEl(doc, "span", "pc-tarot-card__setting-head");
        append(head,
          makeEl(doc, "span", "pc-tarot-card__setting-title", info.title),
          makeEl(doc, "span", "pc-tarot-card__severity", (shared.SEVERITY_LABELS && shared.SEVERITY_LABELS[control.severity]) || "Mild")
        );
        append(setting, head);
        const lines = Array.isArray(info.lines) && info.lines.length ? info.lines : ["Configured"];
        for (const line of lines) append(setting, makeEl(doc, "span", "pc-tarot-card__line", line));
        append(settings, setting);
      }
      append(button, settings);

      const status = makeEl(doc, "span", "pc-tarot-card__status");
      status.setAttribute("role", "status");
      status.setAttribute("aria-live", "polite");
      setData(status, "visible", "false");
      const statusText = makeEl(doc, "span", "pc-tarot-card__status-text", "");
      const issues = makeEl(doc, "span", "pc-tarot-card__issues");
      append(status, statusText, issues);
      append(button, status);

      const footer = makeEl(doc, "span", "pc-tarot-card__footer");
      const footerLabel = makeEl(doc, "span", "pc-tarot-card__footer-label", "Choose this card");
      const footerIcon = makeEl(doc, "span", "pc-tarot-card__footer-icon", "→");
      footerIcon.setAttribute("aria-hidden", "true");
      append(footer, footerLabel, footerIcon);
      append(button, footer);

      const entry = { id: card.id, button, settings, status, statusText, issues, footer, footerLabel, footerIcon, baseLabel };
      entries.push(entry);
      cleanups.push(on(button, "click", () => { chooseCard(entry); }));
      append(grid, button);
    });

    cleanups.push(on(grid, "keydown", handleOverlayKeyDown));
    if (typeof doc.addEventListener === "function") {
      const keyListener = event => handleOverlayKeyDown(event);
      const focusListener = event => handleOverlayFocusIn(event);
      const pointerListener = event => handleOverlayPointerDown(event);
      doc.addEventListener("keydown", keyListener, true);
      doc.addEventListener("focusin", focusListener, true);
      doc.addEventListener("mousedown", pointerListener, true);
      cleanups.push(
        () => { try { if (typeof doc.removeEventListener === "function") doc.removeEventListener("keydown", keyListener, true); } catch {} },
        () => { try { if (typeof doc.removeEventListener === "function") doc.removeEventListener("focusin", focusListener, true); } catch {} },
        () => { try { if (typeof doc.removeEventListener === "function") doc.removeEventListener("mousedown", pointerListener, true); } catch {} }
      );
    }
    append(stage, header, grid);
    append(root, vignette, stage);
    host.appendChild(root);
    applyLayout();
    attachLayoutMonitoring();

    const first = entries[0] && entries[0].button;
    focusNode(first);

    function close() {
      if (closed) return;
      closed = true;
      selectingCleanup();
      clearAutoTimer();
      for (const cleanup of cleanups) {
        try { cleanup(); } catch {}
      }
      cleanups.length = 0;
      resizeObserver = null;
      detach(root);
      detach(style);
      if (activeClose === close) activeClose = null;
      if (previousFocus && doc.activeElement !== previousFocus) {
        focusNode(previousFocus);
      }
      notifyClosed();
    }

    function selectingCleanup() {
      choosing = false;
    }

    const controller = {
      element: root,
      cards: entries.map(entry => ({ id: entry.id, element: entry.button })),
      close,
      showExpired,
      isOpen: () => !closed,
      getSelectedCardId: () => selectedCardId,
      getLayout: () => currentLayout
    };
    activeClose = close;
    return controller;
  }

  ROOT.PuppetClientTarotOverlay = Object.freeze({ mount, computeLayout });
})();
