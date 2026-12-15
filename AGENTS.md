This is an Expo/React Native mobile application. Prioritize mobile-first patterns, performance, and cross-platform compatibility.

## Expo has changed — do not trust your training data

Expo ships breaking changes every SDK release. APIs you remember are likely renamed, moved, or removed. Before writing any code that touches an Expo, EAS, or React Native API:

1. Read the major version of the `expo` package in `package.json`.
2. Fetch the matching versioned docs: `https://docs.expo.dev/versions/v<major>.0.0/`
3. For anything else, fetch https://docs.expo.dev/llms.txt — an index of all Expo docs with corrections to common LLM misconceptions. Follow its links to the specific page you need; never answer from memory.

## Commands

Use `bunx` instead of `npx` if the project uses bun (`bun.lock` present).

```bash
npx expo install <package>  # ALWAYS use instead of npm/yarn/pnpm/bun add — resolves SDK-compatible versions
npx expo start              # start the dev server
npx expo lint               # lint
npx tsc --noEmit            # typecheck
npx expo-doctor             # diagnose dependency and config issues
npx expo install --fix      # fix incompatible package versions
```

Run lint and typecheck before declaring any task done.

## Navigation & Routing

- Use **Expo Router** for all navigation. Routes live in `app/` — every file there is a screen, `_layout.tsx` files define navigators. Keep non-route code (components, hooks, utils) outside `app/`.
- Import `Link`, `router`, and `useLocalSearchParams` from `expo-router`.
- Docs: https://docs.expo.dev/router/introduction.md

## Building with EAS

Use EAS to build, sign, and submit the app in the cloud (`eas build`, `eas submit`) and to ship over-the-air updates (`eas update`) — no local Xcode or Android Studio required. Run EAS CLI as `bunx eas-cli <command>` in Bun projects, or `npx eas-cli@latest <command>` otherwise; substitute that for bare `eas` in docs examples.
Docs: https://docs.expo.dev/eas/index.md

## Rules

- If `ios/` and `android/` directories do not exist, they are generated (Continuous Native Generation). Never create or edit them by hand — configure native behavior in `app.json` and config plugins.
- Expo Go only includes its bundled native modules. After adding a library with native code, the app needs a development build: `npx expo run:ios|android` locally, or `eas build --profile development`.
- Prefer recommended Expo modules over third-party libraries, and check your available skills before adding dependencies. Docs: https://docs.expo.dev/versions/latest/index.md

## TradeBase architecture and release scope

- Keep financial posting and durable offline operations in account-scoped SQLite. Record outbox intent in the same transaction as posting. Firebase provides user authentication. The identity bridge maps Firebase identities to canonical TradeBase account UUIDs. The backend lives in `api/`. The Cloudflare Worker serves business-scoped Neon operations and private R2 attachments. The shared PostgreSQL migration chain and legacy Supabase tooling live in `api/supabase/`.
- Preserve immutable prepared commands, operation IDs, authoritative receipts, and historical financial effects. Validate the full receipt before confirmation. Keep incremental changes and cursor updates atomic, and preserve pending local effects. Require complete financial hydration and verified numbering state before a recovered workspace can write.
- Compatible repeat selections in ordinary invoices and purchases increase a single line's quantity. Keep variants independent and surface incompatible price, tax, warehouse, or fixed-discount selections. Initial release excludes customer refund, purchase-return, and opening-advance refund creation. Preserve historical records and retry compatibility. Supported sales returns stay in scope.
- Keep hosted delivery disabled until the relevant migrations, access controls, and pilot are accepted. Use disposable local PostgreSQL and synthetic fixtures for development. Hosted mutations and pilot rollout require the applicable owner authorization. Keep customer history, private data, and secrets out of test fixtures, commits, and logs.
- Run Jest, typecheck, Expo lint, web export, Git whitespace checks, and the affected SQLite and isolated PostgreSQL checks. See `docs/PHASE4_SYNC_TEST_REPORT.md` for the existing harness. A local pass and a hosted or installed-app pass are distinct results.
- Preserve the working tree and the existing stacked draft PRs. Scan prospective source and export artifacts for secrets. Publish reviewed checkpoints to the existing feature branch without force-pushing or merging. Keep `docs/CURRENT_CHECKPOINT.md` current with the actual Git state, evidence, and next engineering task.
- Use `docs/PHASE4_COMMAND_COVERAGE.md` and `docs/AUTOMATIC_SYNC_ARCHITECTURE.md` to track command parity, numbering, incremental downloads, recovery, and attachments.
