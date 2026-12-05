# Cloud password recovery experience

The existing recovery screen uses the app's current cards, typography, inputs and buttons. It presents three numbered steps: request one email, check the inbox and return its recovery address (or six-digit code), then save a new password. It explains that recovery changes the cloud password and leaves the local PIN alone.

## Explicit actions and email limits

Mounting the screen, opening a callback URL, switching tabs, and starting over make no authentication requests. Enabling cloud access is a separate explicit action from requesting an email. Send recovery email locks immediately on the first valid attempt, including failures and uncertain outcomes. Editing the address cannot unlock sending. Start over clears the pending recovery and unlocks a separate Send button; it never sends an email itself. There is no timer, automatic resend, or automatic callback exchange.

An authorized single-email verification must stop after one Send action. The presence of the start-over control does not authorize another email. Live email delivery, callback port verification, server configuration, and account administration belong to the lead session and were not exercised by this UI change.

## Browser callback flow

1. Request the email in the original `/cloud/recovery` tab and keep that tab open without refreshing it.
2. Check the matching email inbox and spam/junk folder in another tab.
3. Open the email link in a new tab. Its final destination must be the configured `/cloud/recovery?code=…` address. The localhost example is `http://localhost:8081/cloud/recovery`, subject to the lead's exact port and callback allowlist verification.
4. The same recovery route recognizes callback parameters and shows return instructions. It does not display the code or exchange it. Copy the entire browser address and paste it into Recovery link address in the original tab.
5. Enter and confirm a password of at least eight characters, then explicitly save it within five minutes of requesting the email.

The verifier remains in the original runtime's memory. A second tab has its own runtime and cannot complete the original request. Closing, refreshing or replacing the original tab loses that verifier; the screen explains this limitation. No cross-tab storage or messaging was added. Callback parameter presence selects instructions only; the client retains responsibility for strict address and credential validation. Error callbacks also show instructions without attempting recovery.

## Cleanup, cancellation and results

The shared cleanup hook retains its existing behavior: browser blur/visibility changes, native backgrounding, Android blur, and route cleanup clear pasted addresses, codes and passwords and cancel in-flight recovery. Browser tab switching preserves the pending verifier so checking email remains possible. Leaving the recovery route discards the verifier. Async UI results use a revision guard so cancellation, backgrounding or departure cannot publish late success. The current request remains busy until its promise settles, preventing parallel retries.

Successful password recovery directs the person to Cloud account to sign in explicitly. An unconfirmed temporary-session cleanup is stated separately from a confirmed password change. Failed or interrupted recovery advises checking the inbox or trying sign-in before starting over because a request may already have reached the server. The UI does not claim cancellation rolls back an already sent password update.

## Validation and limits

`CloudRecoveryScreen.test.js` exercises the screen with React DOM and mocked UI/auth adapters, without snapshots, email or network calls. Its seven tests check mount/callback inactivity, single-send locking and intentional restart, secret clearing without verifier discard on browser blur, late-result cancellation, failed-send locking, and successful recovery with unconfirmed cleanup and explicit navigation. The integrated application suite passed 268 tests across 19 suites; lint, typecheck and production web export also passed.

On December 5, the lead verified an actual listener on port 8081 and opened `http://localhost:8081/cloud/recovery?code=00000000-0000-4000-8000-000000000000` in the browser. The route returned HTTP 200 and rendered the callback return instructions. The code was synthetic; it was not exchanged and no email was sent. This establishes local route rendering, not a successful Supabase redirect or real PKCE exchange.

The owner explicitly authorized adding the exact verified callback and one recovery email to the existing synthetic account. Dashboard/schema/allowlist verification remains blocked by an unresponsive Supabase tab; the handoff timed out. No CLI management token or linked project was available as an alternative. No redirect setting was changed, candidate migration or function deployed, or email sent. Email delivery, server redirect configuration, real native lifecycle behavior and the auth protocol remain separate acceptance requirements. No dependency, auth client, runtime or route file changes are part of this UI work; development environment variables were supplied only to the local server process.
