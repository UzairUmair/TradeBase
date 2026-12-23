# Firebase authentication with preserved Supabase identities

The selected bridge keeps Firebase responsible for interactive authentication and
uses a server-issued Supabase session for existing data APIs. This preserves UUID
ownership, `auth.users` foreign keys, RLS, audit actors, attachment session checks,
and local account storage. It requires no ownership rewrite and does not pass
Firebase subjects to `auth.uid()`.

## Server contract

The bridge must verify the Firebase ID token against `tradebase-5a52c`, check the
account is enabled, and reject anonymous identities and tokens whose provider was
removed from the live Firebase account. Ordinary access accepts unverified email. It
looks up the exact `(project_id, subject)` in the private identity registry.
Client-supplied UUIDs and matching email addresses never establish a mapping.

For an existing TradeBase account, linking requires both the Firebase ID token
and a freshly reauthenticated Supabase access token, plus verified email metadata
from both the live Firebase lookup and the Firebase token. The server verifies the
Supabase token using Auth, then records its returned UUID. A conflicting or
revoked mapping is rejected, including retries trying to replace an owner.

New Firebase accounts receive a new Supabase Auth identity through the server
Admin API, with an opaque address in an undeliverable domain and no reusable
password. A collision must fail, never fall back to an email lookup. Provisioning
needs durable idempotency and reconciliation for interrupted Admin API/database
writes; never delete a possibly used identity as automatic cleanup.

For a mapped identity the server obtains a short-lived Supabase session through
the supported Admin `generateLink` plus token-hash verification APIs. No email is
sent. The bridge must use only the email belonging to the verified canonical
Auth UUID, and verify the issued session's user UUID equals that mapping before
returning it. Tokens, link hashes and Admin response bodies must never be logged.
The HTTP handler reads Supabase Auth's flattened REST `generate_link` response,
not just the SDK's nested `user`/`properties` representation.

Firebase refresh tokens stay in the existing protected credential store. Each
restoration or refresh verifies Firebase again through the server before receiving
a data session. The client must never fall back to refreshing a Supabase session
to bypass a revoked Firebase identity. Logout clears both local sessions and
revokes the Supabase session. Identity revocation must additionally revoke issued
Supabase sessions; existing access JWT expiry remains the usual revocation limit.
The bridge withholds the actual Supabase refresh token and returns only a
`firebase-managed` marker for the common client session shape. A registry lookup
after issuance detects concurrent revocation and withholds/revokes that session.

## Active implementation

Migration `202612070013_firebase_identity_bridge.sql` adds a private, service-only
registry, a durable random UUID reservation, idempotent registration, lookup and
irreversible mapping revocation. New Auth-user creation reconciles the exact
reserved UUID and server-owned metadata after ambiguous responses.
No client role can read it or call its RPCs. This migration deliberately does not
enable Firebase in the frontend or alter deployed migrations 001–012.

`api/supabase/functions/firebase-session` implements token verification,
provisioning, explicit linking and session exchange. `src/cloud/firebase.ts`
implements Firebase password signup/sign-in without automatic verification-email requests,
recovery-email requests, refresh, protected credential persistence, profile and
password updates, logout, and native Google credential handling.
The web implementation uses the official Firebase SDK. Both are connected through
the Firebase-only `runtime.ts` provider boundary.

Google web uses the official SDK popup and hosted handler. Native Google still
requires platform configuration and device acceptance. Recovery uses Firebase's
hosted email action. Normal UI contains no manual linking or pasted callbacks.
Deployment needs server-only Supabase Admin access;
public Firebase web configuration alone cannot provision canonical identities.
Historical Supabase accounts remain separate until protected explicit linking.

The function's platform JWT check is disabled only for `firebase-session`, whose
handler verifies the bearer token with Firebase before using privileged APIs.
The private-attachment function retains its platform JWT check.

## Local validation

- `node --test api/scripts/check-firebase-bridge.mjs` exercises the HTTP handler with
  synthetic upstream responses, not live Firebase authentication.
- `src/cloud/firebase.test.ts` exercises refresh/logout cancellation, canonical
UUID checks, unverified signup, zero signup verification emails, credential persistence and provider delegation.
- `api/scripts/check-firebase-bridge.ps1` applies all migrations to a new retained
  PostgreSQL database and runs all 14 SQL acceptance files, including financial,
  ownership, attachment, and identity-bridge checks. The successful fixture is
  `tradebase_test_firebase_482872fd307d` on the retained local cluster (port 5432).

Real hosted signup/login and multi-business/SQLite acceptance are recorded in
`evidence/phase3e/verification-free/signup-report.json` and `live-report.json`.
Migration 014 revokes canonical Supabase sessions with the mapping. Existing access
JWTs retain their normal expiry limit. Google consent, recovery delivery and native
device acceptance remain separate open checks.

References:

- https://firebase.google.com/docs/auth/admin/verify-id-tokens
- https://supabase.com/docs/reference/javascript/auth-admin-generatelink
- https://supabase.com/docs/guides/auth/third-party/firebase-auth
