# KAIZEN Design Rules (Non-Negotiable)

1. **No gradients, glows, or neon accents.** Surfaces are flat `#FFFFFF`, `#F5F5F5`, or `#111111`.
2. **No emoji icons in UI chrome.** Use Lucide icons at `16px` or `18px` with `1.5` stroke width.
3. **All KP amounts must use `<Currency />`.** Never hand-format `◈` or `KP` in pages.
4. **Typography restraint.** Weights `400`, `500`, and `600` only. No `700–900` weights, no italic emphasis, no uppercase tracked labels (`letter-spacing: 0.1em` + `uppercase` is banned).
5. **Tabular numbers everywhere.** Every rating, KP balance, countdown, and table figure uses `font-variant-numeric: tabular-nums`.
6. **4px grid.** All spacing and component heights align to multiples of 4px.
7. **Token-only styling.** Pages must compose components from `client/src/components/ui/` and reference `design/*.css` tokens.
