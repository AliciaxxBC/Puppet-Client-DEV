# GUI redesign screenshots

These PNGs were captured from the real production `dist/` bundles in a temporary local headless-Chrome harness (Chrome `--headless=new`; the harness is not committed). They are **not** screenshots from inside Bondage Club.

- `before-*.png` — historical Task 6 baseline (0.11.0, `682a597`) at 1400×900, kept for comparison.
- `after-*.png` — refined **"Ink Plum & Rose Lacquer"** visual identity (Task 23, app 0.21.0, build `21e1cb31825c7fdb`) at 1400×900; `after-narrow-*.png` at 480×820. These replace the earlier Task 22 neutral-charcoal captures. They cover Dashboard, Tethering (including a restricted/active safety state), Control (including a long-name target), Logs, every feature workspace (resting and active/timer states), the three Puppeteer popups, Text Overlay messages/saved overlays/watermark, Position and Orgasm active/locked states, and narrow layouts.
- `after-executor-*.png` — Puppet-side Type typing overlay and Orgasm Controller request popup, rendered from the executor modules through a minimal fake Puppet composer in the same temporary harness.
- The harness used fake account/session/participant/library data and disabled CSS transitions for deterministic static captures; the screenshots are kept as design evidence only.
- Original Stable reference: warm plum surfaces, rose target rail, and pink kickers/navigation/scrollbars were compared against 0.12.0 `after-*.png` captures recovered from DEV Git history (`d565e00` era) in a temporary folder; those reference frames are not committed here.
- `after-popup-confirm.png` and `after-narrow-popup-confirm.png` show the 3-second confirmation gate partway through ("Confirm available in 2 seconds").
- Because captures come from a harness rather than the live game, real Bondage Club layout, CSP, font and GM-storage behaviour still needs live verification.
