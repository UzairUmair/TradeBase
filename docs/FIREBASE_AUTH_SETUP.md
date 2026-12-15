# Firebase registration and integration status

## Live configuration, December 7, 2026

The owner authorized use of Firebase Authentication and registration of an app in
the existing TradeBase Firebase project, `tradebase-5a52c`.

- Registered **TradeBase Web** through Firebase Console.
- Confirmed the app is listed under Project settings → Your apps.
- Observed Email/Password and Google providers enabled after the console finished
  loading. Neither provider was changed during this registration.
- The project remains on **Spark**. No billing upgrade, Firebase Hosting setup,
  database creation, service-account key generation or user creation was performed.
- Saved the public web API key, project ID, auth domain and app ID in ignored
  `.env.local` as `EXPO_PUBLIC_FIREBASE_*`. These are client configuration, not
  administrative credentials. No Firebase token or server secret was stored there.

## Active Firebase-only runtime — December 8, 2026

Firebase is the only active interactive authentication provider. Missing Firebase
configuration fails closed; `EXPO_PUBLIC_AUTH_PROVIDER` no longer selects a fallback.
Ordinary registration immediately authenticates an unverified identity, automatically
provisions its canonical UUID, and opens My Businesses. Signup sends no verification
email, and neither login nor restoration requires email verification. Firebase's
actual verification metadata remains unchanged. Protected legacy linking still
requires verified email and recent proof of both identities; matching email alone
never grants ownership.

The Firebase SDK is installed. A staged password/session adapter and a server-side
UUID bridge now exist with synthetic security tests and local PostgreSQL
acceptance. Migrations 013 and 014 and the updated verification-free ordinary
`firebase-session` exchange are deployed to the existing Supabase project. Mapping
revocation also removes that account's Supabase sessions; access JWTs retain their
normal expiry limit. See
[the bridge implementation and remaining gates](FIREBASE_UUID_BRIDGE.md).

The existing Supabase schema uses UUID foreign keys referencing `auth.users`,
`auth.uid()` throughout its RLS/functions, and a session-aware private attachment
gateway. Native Firebase subjects are not UUIDs. Passing Firebase ID tokens to
this schema without an identity migration/bridge would fail, not preserve access.
Do not derive an ownership UUID from an email, auto-link by matching email, disable
RLS, change deployed migrations, or send service-role credentials to the app.

Real browser signup, password login, restoration, business creation, dashboard,
SQLite expense posting, business switching, logout, and independent account/RLS
isolation passed against hosted Firebase and Supabase on December 8. Google consent,
Firebase recovery delivery and native-device acceptance remain open. Existing Supabase accounts
remain separate until explicit proof of both identities is obtained. Both Firebase
and the previous Supabase account must have verified email before explicit linking.

Google web uses the official Firebase SDK `signInWithPopup` and the Firebase hosted
`/__/auth/handler`. Use `http://localhost:8081` for local acceptance. Sign-in documents
use `same-origin-allow-popups` and COEP `unsafe-none` so the return iframe loads;
after token verification the app performs a full navigation
to `/businesses`, whose isolated document opens SQLite. Hosting must apply the
path-specific headers in `app.config.ts` (the local server shares `web-headers.cjs`).
Custom TradeBase callback URLs and pasted codes are not part of Firebase web login.
Historical Supabase helpers remain for compatibility tests. Real Google account selection,
consent and dashboard access have not completed live acceptance. Android now uses
Credential Manager to request a Google ID token and exchanges it through the existing
Firebase REST provider. Configure the Android registration, signing fingerprints and
public Web OAuth client ID before installed acceptance. [Google setup](GOOGLE_AUTH_SETUP.md)

Official references:

- https://supabase.com/docs/guides/auth/third-party/firebase-auth
- https://firebase.google.com/docs/auth/web/start
- https://firebase.google.com/docs/auth/web/google-signin

The supported Supabase third-party Firebase integration additionally requires an
authenticated-role custom claim and compatible subject handling. Merely adding the
project in the dashboard does not satisfy those requirements.
