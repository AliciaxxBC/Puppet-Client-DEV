/* Puppet Client Control catalogue.
 * Metadata for every control workspace is available before any control
 * implementation bundle loads. Control modules register their mount
 * implementation with PuppetClientControlPanel when their bundle executes.
 */
(() => {
  "use strict";

  const ROOT = typeof window !== "undefined" ? window : globalThis;
  const freezeEntry = entry => Object.freeze({
    id: entry.id,
    title: entry.title,
    description: entry.description,
    keywords: Object.freeze(entry.keywords)
  });

  const entries = [
    {
      id: "speech-controls",
      title: "Speech Controls",
      description: "Filter words, replace text, limit messages and send Forced Speech.",
      keywords: [
        "speech", "chat", "blocked", "words", "replacement", "shouting",
        "limit", "characters", "forced speech", "puppet says", "filter"
      ]
    },
    {
      id: "luck",
      title: "Luck",
      description: "Adjust the selected Puppet's dice-roll weighting.",
      keywords: ["dice", "rolls", "random", "probability", "boost", "penalty"]
    },
    {
      id: "sedate",
      title: "Sedate",
      description: "Restrict escape, tying others and outgoing chat.",
      keywords: [
        "sedate", "restrictions", "remove", "struggle", "escape",
        "tie", "items", "chat", "whisper", "emote", "silence"
      ]
    },
    {
      id: "blindness",
      title: "Blindness",
      description: "Blur or black out the Puppet's room or chat, optionally on a timer.",
      keywords: [
        "blindness", "blur", "blackout", "overlay", "opacity", "obscure",
        "screen", "timer", "countdown", "timed"
      ]
    },
    {
      id: "distortion",
      title: "Distortion",
      description: "Distort the Puppet's screen with visual interference effects.",
      keywords: [
        "distortion", "visual", "chromatic", "aberration", "warp", "static",
        "noise", "glitch", "haze", "blur", "colour", "color", "vignette",
        "screen", "effect", "effects"
      ]
    },
    {
      id: "tunnel-vision",
      title: "Tunnel Vision",
      description: "Restrict the Puppet's view to a configurable vision area.",
      keywords: [
        "tunnel", "vision", "tunnel vision", "mask", "radius", "cursor", "follow",
        "spotlight", "dark", "vignette", "screen", "view"
      ]
    },
    {
      id: "input-scrambler",
      title: "Input Scrambler",
      description: "Randomly replace typed chat letters based on a chance percentage.",
      keywords: [
        "input", "scrambler", "scramble", "typing", "keyboard", "chance",
        "probability", "random", "letters", "chat", "controls"
      ]
    },
    {
      id: "chat-scrambler",
      title: "Chat Scrambler",
      description: "Scramble how chat messages look on the Puppet's screen only.",
      keywords: [
        "chat", "scrambler", "scramble", "message", "text", "display", "visual",
        "read", "glitch", "corrupt", "symbols"
      ]
    },
    {
      id: "text-pulses",
      title: "Text Pulses",
      description: "Show random words and coloured pulses around the middle of the Puppet's screen.",
      keywords: [
        "text", "pulses", "pulse", "words", "sentences", "burst", "overlay",
        "screen", "colour", "color", "random", "timer"
      ]
    },
    {
      id: "type",
      title: "Type",
      description: "Send a private sentence the Puppet must type on screen.",
      keywords: ["type", "typing", "sentence", "repeat", "blackout", "screen", "task", "strict"]
    },
    {
      id: "words",
      title: "Words",
      description: "Set and monitor the Puppet's chat word allowance.",
      keywords: ["words", "word count", "allowance", "chat", "communication", "limit"]
    },
    {
      id: "text-overlay",
      title: "Text Overlay",
      description: "Show text messages and a repeating watermark on the Puppet's screen.",
      keywords: ["text", "overlay", "screen", "message", "font", "colour", "color", "position", "saved", "preset", "template"]
    },
    {
      id: "orgasm-controller",
      title: "Orgasm Controller",
      description: "Control orgasm lock, forced orgasms, timers and permissions.",
      keywords: ["orgasm", "lock", "forced", "timer", "automatic", "permission", "ask", "approval", "arousal"]
    },
    {
      id: "position-controller",
      title: "Position Controller",
      description: "Set poses or lock the Puppet's position.",
      keywords: ["position", "pose", "stance", "kneel", "stand", "upper body", "lower body", "arms", "legs", "all fours", "lock", "position lock"]
    },
    {
      id: "interface-control",
      title: "Interface Control",
      description: "Block the Puppet from leaving, opening the wardrobe or selecting players.",
      keywords: ["interface", "control", "block", "leaving", "exit", "door", "room", "wardrobe", "clothes", "player", "interaction", "select", "self"]
    },
    {
      id: "perception",
      title: "Perception",
      description: "Hide clothing and restraint changes from the Puppet's own view.",
      keywords: ["perception", "clothing", "clothes", "restraint", "restraints", "bondage", "illusion", "appearance", "pose", "chat", "awareness", "hide", "not notice"]
    },
    {
      id: "puppet-size",
      title: "Puppet Size",
      description: "Adjust the Puppet's height by equipping the matching item in the shared Height Adjustment wardrobe section.",
      keywords: ["size", "height", "height adjustment", "wardrobe", "tall", "short", "shrink", "grow", "scale", "appearance", "synchronized", "lock", "height lock"]
    },
    {
      id: "tarot-cards",
      title: "Tarot Cards",
      description: "Send randomized Tarot Cards for the Puppet to choose from.",
      keywords: ["tarot", "cards", "tarot cards", "draw", "choice", "random", "difficulty", "challenge", "duration"]
    }
  ];

  const catalogue = Object.freeze(entries.map(freezeEntry));
  ROOT.PuppetClientControlCatalogue = catalogue;
})();
