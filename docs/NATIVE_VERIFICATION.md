# Native verification and encryption preparation

## Android invoice cancellation build 8

The signed internal APK from `8bcb307` is
`%LOCALAPPDATA%\TradeBaseBuild\artifacts\TradeBase-0.1.0-invoice-cancellation-build8.apk`.
It is package `app.tradebase.mobile`, version 0.1.0, code 8, 68,113,186 bytes,
and SHA-256 `0a5890a2c76b0e2ea67e4ea8d3a5faa4f299728f932c60f03268f779c8d32ec0`.
The locally assembled APK uses the same internal certificate as build 7
and contains the live Worker URL and ARM64 and x86-64 libraries.

The live Worker verified an unpaid invoice correction, including stock
reversal and exactly one correction after retry. On the disposable Android
emulator, the same Firebase login restored the business and both original
invoice numbers after clearing app data. The cancelled invoice retained its
label, and the purchase, payment and stock views restored. The emulator
checked cloud recovery, while the posting and deduplication were exercised
through the live Worker and the local outbox integration test. Billing
transfer remains private and recovered workspaces remain read-only.

## Android cloud history build 7

The signed internal APK built from `ad01cb7` is
`%LOCALAPPDATA%\TradeBaseBuild\artifacts\TradeBase-0.1.0-cloud-history-build7.apk`.
It is package `app.tradebase.mobile`, version 0.1.0, code 7, 68,062,026 bytes,
and SHA-256 `d79e66b207bc4088b544cfee238872caeaba1bc670dbb2ac574a6430bda6b1f1`.
The signing certificate matches build 6. The APK contains ARM64 and x86-64
libraries and the live Worker endpoint. Build 7 was assembled locally
because EAS had no authenticated account on the host.

The APK adds cloud history for purchases, payments and stock. Restored
workspaces remain read-only. On the disposable API 36 Android emulator,
the same Firebase login recovered the business, customer, product,
original invoice number, purchase number, receipt number and stock quantity
before and after `pm clear`. The app also archived the synthetic business
through the live Worker and restored it from the business list.

## Android cloud recovery build 6

The signed Android APK built from `22916d4` is
`%LOCALAPPDATA%\TradeBaseBuild\artifacts\TradeBase-0.1.0-cloud-recovery-build6.apk`.
It is package `app.tradebase.mobile`, version 0.1.0, code 6, with ARM64 and
x86-64 native libraries. It is 68,046,254 bytes with SHA-256
`a894fe9e4cbf67ab7a08a52feb0aa74379052adf44669811658a326643b7a0d3`. Its
internal signing certificate matches build 5. The bundled app contains the
live Worker HTTPS endpoint and the snapshot recovery UI. EAS reported no
signed-in account, so the APK was assembled using the local short-path
development setup.

On a verified Firebase login, missing local workspaces start downloading
confirmed history automatically. The account screen's **Open cloud history**
action opens the recovered customer and product lists and invoice numbers.
History recovery does not transfer billing authority or restore unsynced
local work.

The exact APK passed the live Firebase recovery scenario on a disposable
API 36 x86-64 emulator. It showed the synthetic business, customer,
product/service and original invoice number. After `pm clear` succeeded,
the same Firebase sign-in displayed the same records and number again
through the deployed Cloudflare Worker and Neon. The test was not run on
a physical phone.

## Scope and current status

TradeBase uses Expo SDK 58 (`expo ~58.1.1`) and React Native 0.88. App identity remains in `src/config/brand.json`; neither the preview profiles nor these changes override its package, bundle identifier, name, scheme, or version.

Android automatic backup is explicitly disabled through `android.allowBackup: false`. This requires a new native binary. The SecureStore plugin remains enabled with its default credential exclusions. Inspect the merged manifest and verify device transfer on target Android/OEM versions before claiming that all transfer mechanisms are blocked. This setting does not delete previously retained backups or affect manually shared files. iOS backup policy is unchanged.

The native app lock protects UI access. The live SQLite database remains unencrypted; it is opened and datasets are loaded before the lock boundary mounts. Portable `.tbbackup` exports already implement authenticated AES-256-GCM with a separate generated recovery key (`src/services/encryptedBackupService.ts`); this does not encrypt live SQLite. Explicit plaintext `.tbworkspace`/legacy database exports and the pre-restore local recovery archive remain unencrypted. Native encrypted export/restore behavior is still unexecuted and not accepted. No SQLCipher configuration or database client changes are included. Web has no app lock.

### Native encryption implementation boundary

Expo SDK 58 supports SQLCipher in rebuilt Android and iOS binaries. The
workspace opener must verify `PRAGMA cipher_version` and set the
account-scoped key before running migrations or loading ownership data.
SQLite can silently ignore `PRAGMA key` in a binary built without
SQLCipher. Store device-held keys through SecureStore and validate the
missing-key path before any write.
[Expo SQLite](https://docs.expo.dev/versions/v58.0.0/sdk/sqlite/#sqlcipher) ·
[Expo SecureStore](https://docs.expo.dev/versions/v58.0.0/sdk/securestore/)

An encrypted copy of a plaintext workspace requires
`sqlcipher_export()` and a verified cutover. Before selecting the new
file, compare ownership, schema, foreign keys, financial totals, mappings,
prepared commands, outbox rows and number authority. Reopen with the
expected key. Synthetic tests need to interrupt the copy before validation
and again before the active file changes. The backup service's SQLite
serialization and restore also require explicit interoperability tests.
Managed attachments and automatic recovery archives need their own
authenticated encryption and recovery checks.
[SQLCipher export and integrity checks](https://www.zetetic.net/sqlcipher/sqlcipher-api/)

Full installed-device acceptance remains pending. The [production release
blockers](PRODUCTION_RELEASE_BLOCKERS.md) and [sync execution
report](SYNC_TEST_REPORT.md) track separate cloud and device gates.

Biometric setup requires enrolled strong biometrics, matching the strong-only unlock prompt. Settings PIN fields are cleared when the security store locks and when AppState leaves active, including before a lock has been configured. Strings already passed to an in-flight service call cannot be securely erased from JavaScript memory. Device behavior still requires verification.

## Current sync pilot Android APK

The signed APK built from `0026145` is
`%LOCALAPPDATA%\TradeBaseBuild\artifacts\TradeBase-0.1.0-internal-0026145.apk`.
Its package is `app.tradebase.mobile`, version 0.1.0, code 4, with
`arm64-v8a` and `x86_64` native libraries. It is 68,023,806 bytes with
SHA-256
`8ea358bcec55123b735cb3addaf662ea751195ffd2775957ec17e32b62224f32`.
The APK signature matched the existing internal certificate
`fac61745dc0903786fb9ede62a962b399f7348f0bb6f899b8332667591033b9c`.
The bundle contains the scoped enrollment RPC, the public Firebase and
Supabase settings, and the Google OAuth audience. It passed the redacted
secret scan. The API 36 emulator upgraded in place and displayed the app
after two offline cold launches. Genuine Android phone authentication
remains awaiting owner verification. Hosted invoice acceptance requires the approved synthetic
Firebase scope and server deployment.

## Previous internal Android APK with offline authorization retry

Built from the application source at `2289bb3` on 10 December 2026 using the
verified local OpenJDK 17, Gradle 9.4.1, Expo SDK 58, and NDK 27.1.12297006.
The staging environment has the public Firebase Web OAuth client ID for
the existing Android registration. An environment change requires
regenerating the packaged JS bundle before calling `:app:assembleRelease`.

| Check | Verified result |
| --- | --- |
| Artifact | `%LOCALAPPDATA%\TradeBaseBuild\artifacts\TradeBase-0.1.0-internal-2289bb3.apk` |
| Package | `app.tradebase.mobile` 0.1.0, version code 3 |
| Architectures | `arm64-v8a`, `x86_64` |
| Size | 68,010,714 bytes |
| SHA-256 | `29e271f9289bfd947d2e50e5134799da3d2d60336b0f3df0c90bbac363376f7b` |
| APK signing | APK Signature Scheme v2 verified. Certificate SHA-256 `fac61745dc0903786fb9ede62a962b399f7348f0bb6f899b8332667591033b9c`. |
| Firebase and native module | Project `tradebase-5a52c`, package, internal signer SHA-1 and public Web audience matched the existing Firebase registration. The packaged Hermes bytecode contains the configured audience and public Firebase and Supabase settings. The R8 mapping and DEX contain the Credential Manager module. |
| Manifest and scan | Android automatic backup is off. The overlay permission is absent. The APK bundle passed a redacted secret scan after exact public configuration values were excluded. |

The API 36 x86_64 emulator installed the new APK over version code 2. It
displayed the signed-out interface in airplane mode with Wi-Fi disabled
after two cold starts with distinct processes and no Metro. The test
restored the emulator network settings. Genuine Google and email/password
sign-in and signed-in offline reopening on a phone are **awaiting owner
verification**. The original phone crash has no reproduction in this run.

## Previous internal Android APK

Built from `d7a8316` on December 10, 2026, with OpenJDK 17, Gradle 9.4.1,
Expo SDK 58, Android platform 37 and NDK 27.1.12297006. From the generated
Android staging project, the existing build command below ran
`:app:assembleRelease` with the SDK and Gradle cache available locally.

| Check | Verified result |
| --- | --- |
| Artifact | `%LOCALAPPDATA%\TradeBaseBuild\artifacts\TradeBase-0.1.0-internal-d7a8316.apk` |
| Package | `app.tradebase.mobile` 0.1.0, version code 2 |
| Architectures | `arm64-v8a`, `x86_64` |
| Size | 68,009,970 bytes |
| SHA-256 | `5b0983940947688a6855ddb280d381d75f76236959df282a088b4cf8c6e6470d` |
| Signing | APK verified with the internal Android certificate previously registered in Firebase. |
| Manifest and scan | Android backup and overlay permission disabled. Extracted bundle passed the secret scan after excluding exact public app configuration values. |

The APK installed as an update on an Android 36 emulator and rendered the
signed-out TradeBase screen after a force-stop in airplane mode with Metro
stopped. The automated check passed after an initial emulator System UI
timeout. The Firebase registration export matched the package, signing SHA-1,
and project-local Web OAuth audience. The follow-up binary audit found that
the staging environment omitted that public audience and the APK lacked it.
This blocks Android Google sign-in in the version code 2 binary. The owner
acceptance uses a fresh bundle with the audience verified inside the APK.

## Earlier workspace restore APK

Built from `194f22a` on December 10, 2026. This includes offline account
reconnect and the account-scoped **Restore from backup** screen.

| Check | Verified result |
| --- | --- |
| Artifact | `%LOCALAPPDATA%\TradeBaseBuild\artifacts\TradeBase-0.1.0-internal-194f22a.apk` |
| Package | `app.tradebase.mobile` 0.1.0, version code 2 |
| Architectures | `arm64-v8a`, `x86_64` |
| Size | 67,944,686 bytes |
| SHA-256 | `23ceb3d320f8105df2791a04aa8ec9bce5d77dcdc3d3856dd3c2aa166200a685` |
| Signing and manifest | Matches the internal certificate registered in Firebase. Android backup and the overlay permission are disabled. |
| Bundle scan | Passed after excluding the exact public app configuration values. |

Signed-in Android recovery, real Google sign-in, and live Supabase
synchronization still require acceptance.

### Signed-in Android acceptance on a disposable device

1. Record Android version, APK SHA-256, package and version code. Install as
   an update if the existing certificate matches. Start the release APK
   without Metro.
2. Sign in using authorized synthetic email and Google accounts. Try an
   incorrect password and cancel the Google chooser before completing the
   valid flows. Record sanitized stage and status codes if the app exits.
3. Open an authorized business and configure a local PIN. Disconnect, post
   to the synthetic business, force-stop and reopen. Use the PIN to confirm
   the same document number and pending count.
4. Reconnect after the approved hosted pilot is active. Verify receipt,
   original document number and exact SQLite and PostgreSQL totals. Confirm
   that the unapproved business remains outside delivery.
5. Restore a matching backup on a disposable fresh installation, verify
   the displayed history and check that copied device authority cannot
   issue a document. Sign out and verify that offline reopening requires
   fresh online account verification.

## Earlier internal Android APK built on December 10, 2026

OpenJDK 17, Android platform 37, build-tools 37.0.0, platform tools,
NDK 27.1.12297006, CMake 3.22.1 and Gradle 9.4.1 are installed in
`%LOCALAPPDATA%\TradeBaseBuild`. Android SDK license acceptance was
authorized for the local build. The native project was generated with
Expo prebuild. The internal release-format build targets `arm64-v8a` and
`x86_64`. A short local source and SDK path resolved earlier native-link
failures. The final build also used a short physical Gradle cache and a
build-only init script that selected a shorter staging directory and a
245-character CMake object path limit. The checked-in application
configuration generated the native project through Expo prebuild.

| Check | Verified result |
| --- | --- |
| Built source | `aa2696e` from `feature/sync-foundation` |
| Variant and package | `release`, `app.tradebase.mobile` 0.1.0, version code 1 |
| Android levels | Minimum 24, target 36, compile 37 |
| Architectures | `arm64-v8a`, `x86_64`, each containing Expo SQLite and the app native modules |
| Artifact | `%LOCALAPPDATA%\TradeBaseBuild\artifacts\TradeBase-0.1.0-internal-aa2696e.apk` |
| Size | 67,581,726 bytes |
| SHA-256 | `a16944ff255a71492b3fa713d3fcaffb3dfd1e26025aeb72b2470a7634706e6e` |
| Signing | Verified APK Signature Scheme v2 using the Android Debug certificate |
| Manifest | `android:allowBackup=false`, app launch activity, both Android network-state permissions, Internet, biometric permissions, SDK-capped legacy storage permissions, and an overlay permission declaration |
| Bundle scan | The configured public Firebase API and Supabase publishable settings matched. The remaining extracted bundle strings passed the redacted secret scan |

The local build used the verified Gradle 9.4.1 executable from
`C:\TB26\p`, with the SDK at `C:\TB26\s` and the Gradle cache at
`C:\TB26\h`.

```powershell
gradle --project-dir android --init-script C:\TB26\app-cmake-staging.init.gradle --no-daemon --max-workers 2 --console plain '-PreactNativeArchitectures=arm64-v8a,x86_64' :app:assembleRelease
```

The Android 36 x86_64 emulator image was checked against Google's
published archive checksum. A dedicated TradeBase virtual device was
created and WHPX acceleration was detected. A physical device was not
connected. Installed-flow results are tracked independently of the
package and signature checks.

### Installed Android smoke test

The signed APK installed on the dedicated API 36 x86_64 emulator. The
app displayed the TradeBase sign-in screen with airplane mode enabled,
Wi-Fi disabled and no default network. After force-stop, a new process
launched and displayed the same screen with the network still disabled.
The app also displayed the same screen while offline after a verified
guest OS reboot.
The initial emulator session showed a System UI timeout. The check passed
after dismissing the dialog and reducing the emulator display resolution
to `540 × 1170` at 220 dpi. This was a fresh install without a signed-in
business. Firebase authentication, financial posting, reconnect delivery,
biometrics and private attachment acceptance require additional runs.

## Environment observed on 2026-12-04

This Windows host was checked without reading credentials or authentication status:

| Tool or prerequisite | Observed result |
| --- | --- |
| Node | v26.13.0; SDK 58 documents a minimum of 22.13.x |
| Local Expo CLI | `node_modules/.bin/expo.cmd` exists |
| adb, emulator, sdkmanager, java, javac | Not on PATH (read-only recheck 2026-12-04); no device inventory could be obtained without adb |
| Android SDK | Standard `%LOCALAPPDATA%\Android\Sdk` adb, emulator, and `platforms\android-37` paths absent |
| Android Studio bundled Java | Standard `C:\Program Files\Android\Android Studio\jbr\bin\java.exe` absent |
| JAVA_HOME, ANDROID_HOME, ANDROID_SDK_ROOT | Unconfigured |
| EAS CLI | Not on PATH; no project-local executable |
| GitHub CLI | Not on PATH or in checked standard installation locations |
| Bun | Not on PATH; project uses package-lock.json |
| Native projects | No android/ or ios/ directories; generated through CNG when needed |
| iOS compiler/simulator | Requires macOS and Xcode 26.4+; cannot run locally on this Windows host |

These checks establish that local native verification is blocked in this environment; they do not prove tools are absent from every custom installation directory. No build, provisioning, installation, or cloud request was performed. EAS CLI and GitHub CLI are unnecessary for a direct local Android build.

## Local commands after toolchain setup

Commands below are instructions for a later verification run, not evidence that a build passed. Use an Android SDK/JDK setup compatible with the SDK 58 generated Gradle project, Android SDK platform 37, and a connected test device or configured emulator. Never print signing credentials, SecureStore values, PINs, or financial records in diagnostic logs.

```powershell
# Check tool availability after configuring PATH and the SDK/JDK locations.
Get-Command adb, emulator, java, javac
java -version
adb version
emulator -list-avds
adb devices

# Static checks using already-installed project tools; no downloads required.
node node_modules/eslint/bin/eslint.js . --no-cache
node node_modules/typescript/bin/tsc --noEmit --incremental false
node node_modules/jest/bin/jest.js src/services/__tests__/security.test.ts --runInBand --no-cache

# Later, with native tooling ready: generates android/ through CNG, builds,
# installs on the selected test device, and starts Metro. It may fetch Gradle
# dependencies. Preserve workspace changes before invoking it.
npx expo run:android --device

# Subsequent JavaScript-only iteration after a native binary is installed.
npx expo start --android
```

`npm run android` currently starts Metro with `--android`; it does not compile the app. Config plugin changes require a rebuilt binary. Do not hand-edit generated native projects or run a clean prebuild over unrelated native work.

On a separately prepared Mac, `npx expo run:ios --device` builds for an attached device and requires appropriate signing; `npx expo run:ios` can target the simulator. Actual Face ID and SecureStore protection need physical-device verification. Expo Go cannot verify this app's custom native configuration or Face ID behavior.

## Preview profile intent

`eas.json` is configuration only. `preview` requests internal distribution, an Android APK, and a physical-device iOS build. `preview-simulator` inherits preview and selects an iOS simulator build. Neither profile requires expo-dev-client or enables version auto-increment, submissions, updates, project linking, or identity overrides. These builds keep the same identity as installed TradeBase; use a disposable test device/workspace because installation may replace an existing build, and signing mismatches may prevent an update. Do not uninstall a data-bearing app to resolve signing differences without first securing its data.

Physical-device iOS internal distribution requires Apple provisioning and registered devices, generally through the paid Apple Developer Program. The simulator profile avoids device provisioning but still requires macOS/Xcode for local compilation. Profiles do not remove these prerequisites. No EAS build command is part of this verification run; cloud or paid infrastructure is outside its scope.

## Device verification record to collect

Record platform/OS, device model, binary version, scenario, expected/actual result, and pass/fail without exposing data. Mark these scenarios pending until executed:

1. Inspect the merged Android manifest for `android:allowBackup="false"`; inspect generated backup rules and confirm intended OS backup/device-transfer behavior on supported test devices.
2. Create a PIN, restart the app, and verify initial unlock, wrong PIN, five-attempt throttling across restart, current-PIN validation for edits/disabling, and successful recovery after the temporary block.
3. Reject enabling biometrics with no hardware, no enrollment, or weak-only Android enrollment. Accept strong enrollment; verify biometric success, cancellation, OS lockout, enrollment removal, and PIN fallback without device-passcode fallback.
4. Enter each settings PIN field, then use Lock now and unlock. Repeat with inactivity lock and background/resume shorter and longer than the selected interval. Verify all three settings PIN fields are empty, including when backgrounding during first-time setup. Verify lock-screen PIN clearing separately in the boundary.
5. Verify initial and resumed deep links, Android Back, accessibility traversal, app-switcher masking, and absence of workspace flashes while locked. Check any lock-screen PIN draft also clears on backgrounding; boundary changes are tracked separately from settings.
6. Export a disposable workspace, retain it through the native share sheet, and restore after explicit confirmation. Verify all businesses/accounting integrity, lock retention, cancellation, invalid-file rejection, and native file cleanup. Repeat after process restart.

## SQLCipher preparation only

Do not enable SQLCipher until a migration and recovery design has passed native testing. The installed `expo-sqlite ~58.0.18` supports SQLCipher on Android/iOS; its current default plugin configuration does not enable it. SQLCipher is unavailable in Expo Go and is not the encryption implementation for the existing web SQLite path.

Future implementation prerequisites:

1. Design a randomly generated database key, SecureStore lifecycle, missing-key failure behavior, biometric/PIN access policy, and recovery after reinstall/device loss. The existing six-digit PIN SHA-256 verifier is neither a database key nor a password KDF. Never generate a replacement key silently for an existing database whose key is missing.
2. Plan authentication before opening/reading encrypted data, connection lifecycle on lock, and handling already-loaded datasets. UI hiding alone does not revoke a live database connection or erase memory.
3. Enable `useSQLCipher: true` through the Expo SQLite config plugin only as part of the complete future change, regenerate native projects through CNG, and rebuild. Query `PRAGMA cipher_version` and fail closed if SQLCipher is missing: ordinary SQLite silently ignores `PRAGMA key`. Apply a safely encoded key before schema queries or migrations.
4. Migrate existing plaintext files atomically with rollback/recovery and integrity validation. A plugin flag and key pragma do not encrypt an existing plaintext database. Account for WAL/SHM files and crash recovery, and preserve a recoverable original until validation succeeds.
5. Test snapshot serialization, deserialization, and backup APIs against the actual SQLCipher build. Existing inner database validation expects plaintext SQLite format; existing portable `.tbbackup` files wrap the workspace archive in AES-256-GCM. Do not assume SQLite snapshot/backup APIs preserve encryption or remain compatible after SQLCipher is enabled. Plaintext compatibility exports, temporary files, WAL/SHM and retained pre-restore archives need explicit handling.
6. Preserve and verify the existing versioned authenticated portable envelope independently of database encryption. Its v2 header is authenticated as additional data, with a 12-byte nonce, 16-byte tag and independent 256-bit recovery key; v1 read compatibility is present. Decrypt/authenticate before existing schema/accounting checks, bound input sizes, and test wrong-key/tampered/truncated files without replacing live data. Existing implementation is not evidence of native restore or key-loss recovery execution; see [device recovery](DEVICE_RECOVERY.md).

## PowerSync and SQLCipher compatibility gate

The [future architecture](POWERSYNC_ARCHITECTURE.md) prefers a separate projection DB while preserving Expo SQLite. Current PowerSync RN documentation uses OP-SQLite. Its SQLCipher configuration (`op-sqlite.sqlcipher` and `database.sqliteOptions.encryptionKey`) is distinct from Expo's `useSQLCipher`; neither setting configures the other adapter. OP-SQLite documents potential linking clashes with `expo-sqlite`, especially on iOS. Separate database files do not resolve those clashes. Its `iosSqlite` option cannot be combined with SQLCipher and disables extension loading, so it is not an accepted compatibility fix.

Exact Expo 58/RN 0.88/Expo SQLite/PowerSync/OP-SQLite coexistence with encryption is **unverified**. After the owner gate, pin package/native library versions and prove Android and iOS compilation, correct SQLite symbols/PowerSync extension loading, cipher-version availability through each adapter, correct/wrong/missing-key behavior, open/write/reopen, foreign-key/transaction behavior and backup/restore integrity. Fail closed if the selected cipher is absent; do not rely on an ignored `PRAGMA key`. No automatic plaintext migration, key rotation or irreversible file conversion is authorized by this preparation. Preserve recoverable originals and rehearse injected-crash rollback before any conversion.

On this documentation pass no native build, device installation, cloud build, signing/provisioning access, encryption migration or recovery was performed. JDK and Android tools were unavailable on PATH, the standard SDK/JBR paths were absent and SDK/JDK environment variables were unset. No custom installation directory inventory was attempted.

## Documentation checked

- [Expo SDK 58 reference and native toolchain requirements](https://docs.expo.dev/versions/v58.0.0/)
- [SDK 58 app configuration](https://docs.expo.dev/versions/v58.0.0/config/app/)
- [SDK 58 LocalAuthentication](https://docs.expo.dev/versions/v58.0.0/sdk/local-authentication/)
- [SDK 58 SecureStore](https://docs.expo.dev/versions/v58.0.0/sdk/securestore/)
- [SDK 58 SQLite and SQLCipher](https://docs.expo.dev/versions/v58.0.0/sdk/sqlite/)
- [SDK 58 Crypto](https://docs.expo.dev/versions/v58.0.0/sdk/crypto/)
- [React Native 0.88 AppState](https://reactnative.dev/docs/0.88/appstate)
- [Local native compilation](https://docs.expo.dev/guides/local-app-development/)
- [Preview build profiles](https://docs.expo.dev/build/eas-json/)
# Neon pilot Android upgrade

The internal Android APK from `2d19e7d` uses the deployed Cloudflare pilot
endpoint. Build code 5 upgraded build code 4 with `adb install -r` on the
API 36 emulator. Android reported a successful cold launch and the app
remained the resumed activity. The phone acceptance test is pending.

| Check | Result |
| --- | --- |
| Artifact | `%LOCALAPPDATA%\TradeBaseBuild\artifacts\TradeBase-0.1.0-neon-pilot-2d19e7d.apk` |
| App | `app.tradebase.mobile` 0.1.0, version code 5 |
| Architectures | `arm64-v8a`, `x86_64` |
| Size | 68,029,030 bytes |
| APK SHA-256 | `fd033c7adf2e9feff0ea982e39151f34b2046412d09b889b86ff2894aa9ba8fa` |
| Signing | Same internal Android Debug SHA-256 certificate as build 4 |
| Bundle | Worker origin verified in the packaged Hermes bundle. Credential-pattern scan passed. |
| Hosted Worker | `7cd1d2cf-349f-4a04-b011-9442ef73eb6a` |
| Database | Isolated `tradebase-migration-pilot` branch, baseline through 046 plus Neon session, RPC and file SQL |
