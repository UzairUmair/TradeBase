# Account session security

Firebase is the sole interactive identity provider. Its web SDK persists credentials
using browser local persistence; native Firebase refresh credentials use SecureStore
with device-only unlocked accessibility and a size limit. The Supabase bridge session
stays in memory. `CloudAuthClient` controls financial API access after canonical
identity checks. UI stores contain metadata, never bearer credentials or passwords.

The bridge verifies Firebase tokens against the trusted project and checks the live
account and provider membership. It resolves a canonical UUID from project/UID,
never from a matching email. Accepted financial sessions are checked by authenticated
`GET /auth/v1/user` against that exact UUID. Ordinary signup authenticates unverified
email immediately without verification mail; login/restoration follow the same policy.
Protected legacy linking requires verified email and recent proof of both identities.

Web Google uses official `signInWithPopup` and the Firebase hosted handler. Auth
documents permit its popup/iframe with COOP `same-origin-allow-popups` and COEP
`unsafe-none`. Success navigates to a fresh `/businesses` document with COOP
`same-origin` and COEP `credentialless` before SQLite opens. No pasted callback or
legacy-linking UI appears in normal authentication. Native Google configuration and
device acceptance remain open. Historical Supabase PKCE helpers remain inactive.

Password recovery is an explicit Firebase email action completed on its hosted reset
page. It does not create a financial session. No delivery/reset acceptance is claimed
without authorized recipient/inbox access. Profile changes use Firebase display
metadata; password changes require Firebase password reauthentication. Neither names
nor email strings grant ownership. Setup failures retain the Firebase identity for
an explicit canonical provisioning retry.

Logout invalidates the current generation, aborts outstanding API work, clears UI
stores, detaches SQLite and deletes persisted Firebase credentials. Acceptance checks
generations around verification and serialized writes. Google cancellation prevents
late completion from republishing an account. Concurrent refresh requests share work.
Local deletion does not establish remote revocation when offline, and issued JWTs
remain subject to their server expiry. Request cancellation cannot undo an accepted
mutation; uncertain writes are not automatically replayed.

Foreground verification preserves historical identity on transport, rate-limit and
server failures while gating financial views. Definitive credential rejection clears
access. Native offline access requires the separate coordinator's identity receipt,
account epoch, membership and local lock checks. No online authorization is fabricated
while offline. Device-level offline acceptance remains unverified.

Business listing filters active memberships to the checked UUID; membership and
business tables enforce RLS. Creation uses the existing idempotent
`create_business(p_name,p_currency_code,p_operation_id)` contract. Archive/restore
uses management checks, expected versions, reasons and lifecycle audit. Account
identity/revision checks surround asynchronous operations. No caller-controlled
authorized REST transport is exposed.

The client exposes fixed localized issues and sanitized diagnostic codes, never
provider bodies, raw callback URLs, credentials or tokens. Historical Supabase
profile/password/recovery compatibility helpers retain their temporary-session and
cleanup checks, but the active runtime delegates identity operations to Firebase.
