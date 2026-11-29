# GitHub Branch Protection & Design Review Policy

## Required Branch Protection Rules (`main`)

1. **Require a pull request before merging**
   - Required approvals: `1` (minimum).
   - Dismiss stale pull request approvals when new commits are pushed.
   - **Require review from Code Owners** (`.github/CODEOWNERS` protects `design/` and `client/src/components/ui/`).
2. **Require status checks to pass before merging**
   - `ci / typecheck`
   - `ci / lint`
   - `ci / design-tokens`
   - `ci / test`
   - `ci / build`
3. **Do not allow bypassing the above settings** for administrators on `main`.

## Contributor Design Review Checklist

- All colors reference `design/colors.css` CSS variables or approved monochrome classes.
- No gradients, neon accents, colored decorative cards, or emoji UI icons.
- All KP currency values render through `<Currency amount={...} />`.
- Spacing adheres to the 4px grid defined in `design/spacing.css`.
