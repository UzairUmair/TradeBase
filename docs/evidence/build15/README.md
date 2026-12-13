# Build 15 cloud history verification

## Result

Manual refresh passed on the existing synthetic Android QA installation after the Neon migration. The same action had failed before migration while keeping the previous copy readable.

| Step | Observed result |
| --- | --- |
| In-place upgrade | API 36 emulator upgraded 14 → 15 with install -r. Activity Manager reported cold start success in 10,797 ms. The app reopened the retained account. |
| Before migration | Refresh showed a failure message and retained the downloaded customer. Neon showed four reader sessions, zero unexpired Worker tokens for those readers, and zero live snapshots for the fixture. |
| After migration | The same Refresh cloud records action completed without an error. Neon showed one new snapshot for a reader with a valid Worker token. The Android invoice list preserved INV-000001, INV-000002 and the cancellation marker. |

[Before migration](refresh-before.png) · [After migration](refresh-after.png)

## Changes and validation

The server keeps backing sessions for proof-based billing-device rebinding after their bearer expires. The recovery quota was counting those backing sessions. The migration counts authenticated readers with a usable Worker token, reuses a reader for the same authenticated session and serializes allocation by business and member. It preserves the four-reader cap, business membership and billing authority checks. No session, financial record or device authority was deleted or modified by the migration. The only production write in this pass was replacing the recovery function and keeping its existing execute ACL. The bounded synthetic app smoke generated the normal read-only recovery snapshot.

Build 15 binds the cached reader to the exchanged Worker session revision. Interrupted requests under the same session still retry with the same request identifier. The next recovery attempt after rotation allocates a reader for the new session.

- App source 6cf240e. Neon migration source ae56e8d. Applied the reviewed function replacement atomically on tradebase_live after confirming the live baseline matched the prior function. Verified the live function body, security definer flag and unchanged execute ACL. Worker script was not redeployed.
- Disposable PostgreSQL rehearsal used PGlite with pgcrypto, all repository migrations and the Neon scripts. Session/RPC and enrollment SQL suites passed, including read-only recovery with four expired tokens, same-session reader reuse, snapshot quota, membership isolation and billing authority rejection. The in-memory harness used the postgres database name in the disposable database guard.
- 52 Jest suites, 644 tests, typecheck, Expo lint, six SQLite checks, ten Worker tests and web export passed. Targeted scans of source changes and generated assets found no credential patterns.

## Internal APK

- TradeBase 0.1.0 (15), app.tradebase.mobile, arm64-v8a and x86_64.
- %LOCALAPPDATA%/TradeBaseBuild/artifacts/TradeBase-0.1.0-qa-build15.apk
- 68,747,694 bytes. SHA-256 b100891f37b458e350849e75cf5d41e59aca154f3c7ec1962a29dc9aaa3222a9.
- Same internal signer as Build 14. Certificate SHA-256 fac61745dc0903786fb9ede62a962b399f7348f0bb6f899b8332667591033b9c.

## Release decision

Internal QA only. Fresh-install recovery on a second authenticated device, original-device upload diagnosis, writable billing transfer and live private file acceptance remain open. No evidence was obtained that the owner's original PKR 16,000 invoice reached Neon.
