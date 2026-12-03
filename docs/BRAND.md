# TradeBase brand sheet

**Tagline:** Your entire business. One place.
**Art direction:** *Emerald Precision* — restrained, geometric, flat, calm, trustworthy.

## Logo

The symbol is three ledger columns with slanted tops that share one rising line (growth), standing on a single slab (the *base*). It is drawn on a 48-unit grid: columns 9 wide with 4.5 gaps, slab 6 tall, 3 units of space between columns and slab. Source of truth in code: `src/components/brand/Logo.tsx` (`LogoMark`, `Wordmark`, `Logo`, `LogoTile`).

- **Lockup:** symbol + wordmark, gap ≈ 0.3 × symbol height. "Trade" in ink, "Base" in Primary Emerald, Inter Bold, tracking −3.5%.
- **Tones:** `brand` (emerald columns, `#10B981` slab), `mono` (single ink), `inverse` (white columns, `#6EE7B7` slab, `#A7F3D0` "Base") for deep-emerald backgrounds.
- **Clear space:** at least one column width (¼ of the symbol width) on every side.
- **Minimum size:** symbol 16 dp / 16 px; horizontal lockup 96 dp wide. Below 24 dp use the mono or inverse tone for contrast.
- **Don'ts:** no gradients, shadows, outlines, rotation, recolouring outside the three tones, or stretching.

## Colour

Always use tokens from `src/theme/colors.ts`; never introduce new brand colours.

| Role | Token | Hex |
| --- | --- | --- |
| Primary Emerald | `primary` | `#087A5C` |
| Deep Emerald (hero, icon background) | `primaryDeep` | `#065F46` |
| Pressed | `primaryPressed` | `#064E3B` |
| Secondary | `secondary` | `#10B981` |
| Light Mint | `mint` | `#D1FAE5` |
| Soft Mint | `mintSoft` | `#ECFDF5` |
| Ink | `textPrimary` | `#101C18` |

Illustrations may use one small amber accent (`warning` / `warningBg` / `warningBorder`) where it carries meaning (low stock, pending sync, error). Illustration-only tints (e.g. `#6EE7B7` on dark) derive from the emerald palette.

## Typography

- **Inter** (Regular → Bold) for all Latin text; headings use Bold/SemiBold with slightly negative tracking.
- **Noto Naskh Arabic** for Urdu. Keep the logo lockup `direction: ltr` in RTL layouts.

## Asset inventory

| File (`assets/branding/`) | Purpose |
| --- | --- |
| `logo-mark.svg` | Symbol, brand colours |
| `logo-mark-mono.svg` | Symbol, single ink (print, stamps, watermarks) |
| `logo-horizontal.svg` / `-inverse.svg` | Symbol + wordmark on light / deep-emerald backgrounds |
| `wordmark.svg` | Wordmark only |
| `app-icon.svg` → `icon.png` | 1024 opaque app icon (iOS, store listings) |
| `adaptive-foreground.svg` → `adaptive-foreground.png` | Android adaptive foreground, mark inside the central 60% safe zone |
| `adaptive-monochrome.svg` → `adaptive-monochrome.png` | Android 13+ themed icon (transparent, single colour) |
| `splash-icon.svg` → `splash-icon.png` | 512 transparent inverse mark; splash background `#065F46` is set in `app.json` |
| `favicon.png` | 96 px web favicon (from the app icon) |

Wordmark SVGs reference the `Inter` font family; the generator embeds Inter Bold from `node_modules/@expo-google-fonts/inter`.

## Regenerating PNGs

```sh
node scripts/generate-brand-assets.mjs
```

Uses `puppeteer-core` with Chrome at `/usr/local/bin/google-chrome` (override with `CHROME_PATH`). Edit the SVGs, never the PNGs.

## In-app graphics

All exported from `@/components/brand`:

- `IllustrationInvoices`, `IllustrationInventory`, `IllustrationGrowth`, `IllustrationOffline`, `IllustrationSetup` — onboarding scenes (280×200 viewBox, scalable).
- `SpotIllustration` — 96 viewBox spot graphics for empty, error and success states.
- `HeroPattern` — rising columns in white at ~9% opacity for deep-emerald cards; position absolutely behind text.
- `ProductThumb` — vector stand-ins for product photography (one glyph per `ProductImageKey`, plus a missing-image state).

### Illustration style rules

1. Flat planes only: no gradients, glass, 3D, isometric views, sparkles or emoji.
2. Strokes: 2 px ink (`textPrimary`) in scenes and spot art; 1.75 px `textSecondary` in product thumbnails. Round caps and joins.
3. Fills: mint, soft mint and white; emerald for the one focal element.
4. Echo the logo: slanted-top columns, ruled ledger lines, a slab as the base.
5. At most one small amber accent, and only where it means something.
6. Generous negative space; objects occupy roughly the central 60% of their canvas.
