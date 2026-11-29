# KAIZEN Design System

## Identity
- **Name**: KAIZEN — Competitive Intelligence & Auction Arena
- **Direction**: Exact, editorial, high-contrast, restrained. Ink on archival paper.
- **Currency**: Kaizen Points (KP), always rendered with `<Currency amount={...} />` as `◈ 2,500 KP` using `tabular-nums`.

## Palette
Strict monochrome:
- `#FFFFFF` Pure White (page & primary cards)
- `#F5F5F5` Light Grey (secondary surfaces, table headers, hover fills)
- `#E5E5E5` Border Grey (1px hairline borders)
- `#888888` Muted Grey (labels, secondary metadata, axis ticks)
- `#222222` Dark Grey (secondary body text)
- `#111111` Near Black (primary ink, active states, primary buttons)
- `#000000` Black (high-contrast emphasis, live auction figures)

Semantic colors (`--status-success`, `--status-warning`, `--status-error`) are reserved strictly for form validation, error banners, and status indicators. Never use them as decorative card backgrounds.
