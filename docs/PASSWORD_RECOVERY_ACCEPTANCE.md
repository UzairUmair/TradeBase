# Password recovery acceptance — Phase 3C

Implementation date: December 5, 2026. **Live recovery delivery and completion are blocked, not accepted.** No recovery/signup email, SMTP configuration, provider administrative change, deployment or commit was authorized or performed for this work.

## Reviewed choices

| Choice | Implemented behavior | Owner prerequisite |
| --- | --- | --- |
| B: default email with S256 PKCE (recommended next review) | One existing CloudAuthClient; manually return a strictly allowlisted code callback to the originating screen; temporary verified recovery bearer; explicit password change; no normal session persistence | Approve an exact app callback, approve its matching Supabase Redirect URL, identify an eligible synthetic recipient/inbox and explicitly authorize one recovery email |
| A: SMTP and manual OTP | Existing six-digit recovery and signup confirmation forms, both disabled by default | Approve SMTP provider/setup and any cost, configure sender and approved templates containing `.Token`, verify delivery capability, then explicitly authorize one email |

No callback origin has been approved. Concrete local Option B configuration for review, **not applied**:

```dotenv
EXPO_PUBLIC_CLOUD_RECOVERY_CALLBACK_URL=http://localhost:8081/cloud/recovery
EXPO_PUBLIC_CLOUD_RECOVERY_CALLBACK_ALLOWLIST=http://localhost:8081/cloud/recovery
# Existing EXPO_PUBLIC_CLOUD_EMAIL_CODES_ENABLED remains false.
```

The candidate is usable only in a development build actually served on localhost:8081. Add exactly `http://localhost:8081/cloud/recovery` to Supabase Auth Redirect URLs after owner approval; do not use wildcards. For a hosted app, replace both values with the owner's actual HTTPS deployed `/cloud/recovery` address and review that exact value first. Changing environment values requires restarting/rebuilding Expo. No environment file or dashboard was changed here. Keep the default recovery `ConfirmationURL` template for Option B. The default mailer's restrictions may limit recipients; actual eligibility and delivery remain unknown.

## Controlled validation

The independent review's temporary-session finding is fixed: both OTP and PKCE enclose exchange, verification and password mutation in a cleanup scope. A returned recovery bearer is used only for a bounded `/logout?scope=local` attempt, including when cancellation or opt-out occurs while the exchange is pending. Cleanup does not depend on the current normal account/configuration state, never persists the recovery credentials, and never replaces the original mutation result or failure. `getRecoveryCleanupStatus()` reports `revoked` or `unconfirmed`; a network-uncertain logout cannot be presented as proven revocation. Existing normal sessions remain separate. Issued JWT expiry remains distinct from refresh-session revocation.

After integrating these fixes and the gateway adapter, the full application suite passed **261 tests across 18 suites**, including 22 added recovery-cleanup cases. These are controlled tests, not real delivery or hosted recovery acceptance.

The client tests exercise exact callback configuration, off-by-default behavior, explicit S256 request fields, one-time code exchange, server identity/email matching, temporary recovery credentials, wrong origins/accounts, bearer/token-hash URLs, extra/duplicate parameters, expired/reused codes, local verifier expiry, concurrent sends, network failure, cancellation and logout. They use mocked HTTP and storage, and cannot establish actual delivery, hosted protocol acceptance or browser/native runtime behavior. Existing auth/session/attachment tests remain in the same suite.

December 5 local checks: the focused auth/recovery/signup/session selection passed **37 tests** (9 unrelated tests skipped); `npx expo lint` and `npx tsc --noEmit` passed. The lead owns adaptation and integrated rerun of the attachment tests for the concurrently changed gateway paths. These results do not claim a full integrated cloud-suite pass or live email acceptance.

## Required live evidence after authorization

1. Record the approved exact callback, configured test project, eligible synthetic recipient and accessible inbox. Record authorization before triggering email. Never record passwords, verifier, OTP, callback code or session tokens in evidence.
2. Verify the app origin/port and exact Supabase Redirect URL. Confirm no automatic request on mount or callback navigation. Opt in and explicitly send **one** recovery link only after authorization. An HTTP 200 is not proof of inbox delivery.
3. Observe actual inbox delivery. Keep the requesting screen/tab open; open the default email link in a separate tab. Return the final allowlisted `?code=` URL to the original screen within five minutes. Enter matching new passwords and submit explicitly.
4. Observe verified password update, then explicitly sign in with the new password and verify `/user`. Check that the recovery itself did not publish/store a normal session. Confirm old-password behavior according to the test project's policy, without logging credentials.
5. On separately authorized additional attempts, verify expired/reused/wrong codes and wrong callback origin fail safely; cancellation/background while exchange is pending does not start later verification/password HTTP. Record network-uncertain outcomes honestly; an already-sent mutation cannot be undone by client cancellation.
6. Check native and web input clearing, leaving the route, app/tab reload losing the verifier, and new send replacing it. Native persistence and local PIN independence require real runtime checks. No local financial records should be accessed or uploaded by recovery.

## Authorization question to present to the owner

“Do you authorize Option B using the exact development callback `http://localhost:8081/cloud/recovery` (after confirming that port), its exact Supabase Redirect URL entry, and **one recovery email** to a synthetic address you specify with an inbox you can access? Or do you prefer Option A, with a named SMTP provider/sender and approved setup/cost before enabling OTP templates?”

Authorization and recipient/inbox access are still pending. This question is for the owner; an agent must not answer it on their behalf.

## Protocol references reviewed

- [Supabase resetPasswordForEmail — explicitly supports PKCE](https://supabase.com/docs/reference/javascript/auth-resetpasswordforemail)
- [Official Auth REST specification — recover S256 challenge and token PKCE grant](https://github.com/supabase/auth/blob/master/openapi.yaml)
- [Official auth-js implementation — recover redirectTo and code exchange fields](https://github.com/supabase/auth-js/blob/master/src/GoTrueClient.ts)
- [Expo SDK 58](https://docs.expo.dev/versions/v58.0.0/) and [Expo Crypto SDK 58](https://docs.expo.dev/versions/v58.0.0/sdk/crypto/)
