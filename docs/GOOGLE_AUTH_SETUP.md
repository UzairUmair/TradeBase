# Google sign-in setup

## Firebase web

Firebase is the sole active provider; missing configuration fails closed. Configure the public
`EXPO_PUBLIC_FIREBASE_API_KEY`, `EXPO_PUBLIC_FIREBASE_PROJECT_ID`,
`EXPO_PUBLIC_FIREBASE_AUTH_DOMAIN`, and `EXPO_PUBLIC_FIREBASE_APP_ID` values.
Supabase public project configuration is still required for business access.

Web authentication uses Firebase's official `signInWithPopup` API and its hosted
`https://tradebase-5a52c.firebaseapp.com/__/auth/handler`. Enable Google in Firebase
Authentication, configure its support email, and authorize the application domain
in Firebase. Use `http://localhost:8081` for local acceptance. Firebase web does not
use a TradeBase callback allowlist, pasted authorization code, or custom
`createAuthUri` transaction. The SDK owns provider state and popup completion.

Authentication documents use `Cross-Origin-Opener-Policy: same-origin-allow-popups`
to retain the SDK popup handle and `Cross-Origin-Embedder-Policy: unsafe-none` so
Firebase's cross-origin `/__/auth/iframe` can load. Keeping `credentialless` on
these documents caused Chrome to block that iframe with
`net::ERR_BLOCKED_BY_RESPONSE`: Google could open and close its chooser, but the
SDK could not receive the result. Once the bridge verifies the Firebase identity and
returns a canonical Supabase UUID session, the app fully navigates to `/businesses`.
That document uses `same-origin` plus `Cross-Origin-Embedder-Policy: credentialless`
before opening SQLite. Router navigation alone cannot change document isolation.
Hosting must apply `app.config.ts` headers. Metro and the local exported-web server
share `web-headers.cjs`:

```powershell
npm run export:web
node scripts/serve-web.mjs 8081
```

The SDK persists Firebase credentials with browser local persistence; Supabase
business-session tokens stay in memory. Logout clears the SDK identity and visible
account data. SDK identity changes invalidate the current account boundary.
Refresh network failures retain the session for retry. Provider errors become safe,
localized messages; diagnostic events contain stages and codes without credentials.
Accounts never acquire business ownership by matching an email address.

Popup preparation starts in the button's click handler before awaiting database
detach. The provider reuses that SDK request when account cleanup finishes. SDK
account notifications during an explicit sign-in are expected: selecting a
different Google account must not increment the same operation's cancellation
revision. The returned UID and the current SDK UID are checked together before
exchange and across its asynchronous boundaries. External account changes and
logout continue to invalidate access; a late result from a cancelled operation
cannot restore an identity after logout.

`node scripts/check-google-return-browser.mjs` runs the production application in
Chrome with synthetic Firebase/backend network responses. It checks official SDK
return-iframe loading, popup cancellation, email login, canonical UUID membership requests, isolated SQLite
startup, restoration after reload, and logout. It sends no emails, grants no Google
consent, and creates no hosted accounts. Results are in
`docs/evidence/phase3e/google-return-browser-report.json`. The browser run passed all
six checks with zero JavaScript exceptions. The return iframe is loaded from the
real Firebase host, without intercepting its response. That new check failed with
the old embedder policy and passed with `unsafe-none`. This establishes synthetic browser
integration; real Google selection/consent and native acceptance remain outstanding.

## Legacy Supabase and native builds

Historical Supabase helpers (inactive in the application runtime) use Supabase's
`/auth/v1/authorize` endpoint with S256 PKCE. Configure Google in Supabase and set
its provider callback as the authorized Google redirect URI. Set the exact app
callback in `EXPO_PUBLIC_CLOUD_OAUTH_CALLBACK_URL` and its comma-separated
`EXPO_PUBLIC_CLOUD_OAUTH_CALLBACK_ALLOWLIST`. Supported app paths are
`/auth-callback` and `/cloud/oauth`; HTTPS is required outside permitted development
loopback origins. Web completion uses a same-origin BroadcastChannel under the
isolated document policy. Reloading the original page loses its in-memory proof.

Native authentication remains platform-specific; browser popup APIs are confined
to `firebaseProvider.web.ts`. Native Supabase uses Expo SDK 58
`WebBrowser.openAuthSessionAsync` with a registered callback such as
`tradebase:///auth-callback`. Native Firebase Google still requires separate
platform configuration and device acceptance and is not claimed complete.
Use a development/production build for native authentication acceptance.

Never ship Google client secrets or Supabase service-role credentials. The
Firebase-to-UUID bridge preserves the existing Supabase RLS/ownership contract.
See `FIREBASE_AUTH_SETUP.md` and `FIREBASE_UUID_BRIDGE.md` for deployment boundaries.
