# UI architecture

Expo Router route files delegate to feature components. Shared visual primitives, charts, document previews and branding remain outside `app/`. Zustand separates active-business/preferences state, per-business datasets and transient overlays/toasts.

`useData` scopes reads to the active business. `useDataActions` exposes session mutations. Domain selectors derive invoice totals, balances, stock and reports rather than storing inconsistent summary values. The fixtures deliberately include partial payments, overdue balances and low stock.

`src/services` is the replacement boundary for authentication, repository and sync adapters. Current adapters only simulate latency and state transitions. They do not persist credentials, contact an identity provider, send mail, or transfer data.

Route groups for onboarding, authentication and setup are navigational prototypes, not authorization boundaries. Reloading resets session state. Shared responsive hooks, reduced-motion handling and localised formatting support cross-platform presentation; physical-device acceptance remains separate from web verification.
