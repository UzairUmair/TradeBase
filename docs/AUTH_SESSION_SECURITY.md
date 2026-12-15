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

## Pilot billing-device possession

Migration 044 adds a candidate rebinding protocol for the approved
synthetic financial pilot. A trusted operator activates one initial device and
the client enrolls a 32-byte random proof key during that device's original
authenticated session. Enrollment is immutable and retries accept only the
original key. The runtime keeps the key in device-only secure storage. It
must never be stored in a workspace, outbox, portable backup or log. The key
is shared with PostgreSQL at enrollment over the authenticated TLS connection
and remains in a private RLS table with client and service-role grants revoked.
It is an application-held device credential protected by platform storage.
Hardware-backed non-exportable key attestation remains outside this pilot.

The bridge attests new data sessions only when the optional, deployment-owned
`SYNC_PILOT_ACCOUNT_ID` matches the verified canonical account UUID. The
attestation writer is service-only and validates the live Auth session,
Firebase identity mapping and access-token lifetime. Unattested data sessions
cannot enter the rebinding path. The financial routes retain their existing
exact-session checks for receipt retrieval, posting and number reservation.

One challenge is valid per new session for up to 90 seconds. The challenge
message is colon-delimited ASCII in this field order.

```text
tradebase-pilot-device-rebind-v1:<account UUID>:<Firebase identity hash>:<business UUID>:<device UUID>:<generation>:<previous session UUID>:<new session UUID>:<challenge UUID>:<nonce hex>:<expiry Unix milliseconds>
```

UUIDs are lowercase canonical strings. The identity hash is lowercase hex
SHA-256 of the UTF-8 Firebase project, a colon and the Firebase subject.
The nonce is 32 random bytes encoded as 64 lowercase hexadecimal characters.
Generation and expiry use unsigned decimal without padding. The client
submits the lowercase hexadecimal HMAC-SHA256 of the ASCII message using
the decoded 32-byte proof key. The server authenticates both Firebase and
business scope, authorizes the active generation and validates the signature
under the business lock. Each accepted challenge is consumed in the same
transaction as the session change. The preceding issuing timestamp prevents
a superseded Auth session from regaining authority.

The originating Auth session must still exist and remain eligible. A
normal Firebase refresh can replace an expired access token. Explicit logout,
identity or business access revocation, a released billing device, or a
missing secure key cannot be treated as a routine renewal. Requests from the
previous session lose access after the new binding commits. The replay
boundary leaves the device generation, receipts and number ranges intact.
The deployed Auth project settings and the attestation feature must pass
real-device verification before the pilot is activated. [Supabase Auth session behavior](https://supabase.com/docs/guides/auth/sessions)
