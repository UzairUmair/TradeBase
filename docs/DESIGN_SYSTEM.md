# Design system

The visual system uses emerald `#087A5C`, deep emerald `#065F46`, mint surfaces, white cards and muted neutral backgrounds. Central tokens live in `src/theme`; shared text, amount, input, button, card, row, sheet and navigation primitives live in `src/components/ui`.

Inter is the English UI font; Noto Naskh Arabic supports Urdu. Use semantic text variants rather than per-screen font sizing. Financial amounts go through the shared formatting/masking component. Use status labels in addition to colour. Buttons expose accessibility labels, and icon-only controls must describe their action.

Forms use a readable content width on tablets; dashboard and catalogue views may use the wide container. The tablet navigation rail replaces the phone bottom navigation. Headers, sheets and safe-area spacing belong to shared components.

Product identity and logo geometry come from `src/config/brand.json`. Do not hard-code the product name in new screens. App icons are generated from the same geometry. Feature text should progressively move into the existing English/Urdu namespaces; current English-only module copy is documented prototype debt.
