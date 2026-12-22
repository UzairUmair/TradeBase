# TradeBase mobile redesign

The redesign was integrated into `feature/cloud-recovery-live` on top of the Build 21 recovery implementation at `e5485b0`. The [route index](UI_REFERENCE_MAP.md) maps 208 route files, including layouts and redirects, to their nearest reference. Mapping a route does not establish visual or functional coverage.

## What changed

| Area | Implementation |
|---|---|
| Login, registration, password recovery | Animated green header, layered ribbons, rounded form panel, keyboard handling, field focus and errors, password visibility, English and Urdu switching. Firebase email, Google sign-in and reset actions remain connected to the existing coordinator. |
| Verification and account access | Retained the project's existing verification redirect and Firebase recovery links. No new OTP service or simulated success screen. Returning users retain their protected local unlock path. |
| Businesses and setup | Updated the business list, profile setup, recovery and retry presentation. Existing access checks remain in place. |
| Home | Updated financial cards, actions, typography and activity presentation. |
| Sales and purchases | Updated document forms, item selection and quantity preview. The preview uses existing money routines. Posting still validates the merged cart. |
| Customers, suppliers, invoices, bills and quotes | Updated shared lists and empty states. Receipt and cancellation flows use the shared financial UI and correction panel where applicable. |
| Catalog, business profile, preferences, settings and about | Updated catalog navigation, menus, groupings and shared editor styles. |
| Other routes | Shared theme, tabs, rows, inputs, headers, surfaces, dialogs, feedback, loaders and action bars. Individual screens still need device review. |

## Visuals and motion

Reviewed the 20 ZIP designs, ten local boards and the supplied login recording. Only one of the three recordings described in the brief was available. The app draws its own graphics. `RisingMark` animates the logo bars, `Ribbons` layers moving waves, `Reveal` stages the header, panel and form, and `SceneArt` supplies scalable illustrations. The opening logo moves into the header. Subsequent visits use shorter delays. Reduced motion shows the settled state immediately. Native transforms and opacity use the native driver. Input focus, validation and button presses give local feedback. No device frame-rate measurements were made.

Added `@expo-google-fonts/plus-jakarta-sans` through Expo. Urdu retains Noto Naskh Arabic. No package was removed. Metro excludes the project reference and scratch directories. Jest excludes nested scratch checkouts.

## Rendered evidence

Web app captures with external requests blocked. These show form behavior without contacting a real account.

<img src="evidence/emerald-ui/sign-in.png" alt="sign-in" width="180"> <img src="evidence/emerald-ui/register.png" alt="register" width="180"> <img src="evidence/emerald-ui/forgot-password.png" alt="forgot-password" width="180"> <img src="evidence/emerald-ui/urdu.png" alt="urdu" width="180"> <img src="evidence/emerald-ui/static.png" alt="static" width="180">

Login sequence in chronological order

<img src="evidence/emerald-ui/motion0.png" alt="Login frame 1" width="150"> <img src="evidence/emerald-ui/motion1.png" alt="Login frame 2" width="150"> <img src="evidence/emerald-ui/motion2.png" alt="Login frame 3" width="150"> <img src="evidence/emerald-ui/motion3.png" alt="Login frame 4" width="150"> <img src="evidence/emerald-ui/motion4.png" alt="Login frame 5" width="150">

Isolated component renders with synthetic data. These omit the outer app navigator and do not establish signed-in device behavior.

<img src="evidence/emerald-ui/home.png" alt="home" width="165"> <img src="evidence/emerald-ui/invoice.png" alt="invoice" width="165"> <img src="evidence/emerald-ui/picker.png" alt="picker" width="165"> <img src="evidence/emerald-ui/customers.png" alt="customers" width="165"> <img src="evidence/emerald-ui/suppliers.png" alt="suppliers" width="165">

<img src="evidence/emerald-ui/bills.png" alt="bills" width="165"> <img src="evidence/emerald-ui/quote.png" alt="quote" width="165"> <img src="evidence/emerald-ui/settings.png" alt="settings" width="165"> <img src="evidence/emerald-ui/preferences.png" alt="preferences" width="165"> <img src="evidence/emerald-ui/about.png" alt="about" width="165">

## Build 23 verification

- TypeScript, Expo lint, Git whitespace, 748 tests across 67 Jest suites, six local SQLite checks and 41 isolated PostgreSQL suites passed. Both Expo exports succeeded. The web export is a bundling check only. The Android build uses the cloud preview profile with Firebase environment variables from EAS.
- Build 22 was canceled after one failing test exposed an omitted settings loader. The corrected integration includes preferences, party and attachment readers, preserves the committed-command subscription and recovery notices, and keeps both sets of account tests. No backend or database schema changes were required.
- Scanned 65 changed source/configuration files and the web and Android exports for selected credential patterns and reference assets, including 31 reference hashes. No matches.
- The gallery above comes from the earlier browser design checks. It does not represent installed-device evidence. See [current checkpoint](CURRENT_CHECKPOINT.md) for signed build results.

## Installed Android evidence

[APK](https://expo.dev/artifacts/eas/41nfW9uaE364FYerNxA9Buea7wS08sJLkIKW7LZblfM.apk) for `app.tradebase.mobile`, version 0.1.0, code 23. SHA-256 `CFC7CEAEE24779E7FB99843F64DF887AA07678D1BD72995F0BFF9A0B614AF6D2`.

- Android apksigner verified the v2 signature. Its certificate digest matched Build 21. Checked all 1,376 APK entries for the selected credential patterns and reference media. No matches. Plus Jakarta Sans font bytes were present.
- Used a disposable read-only Android API 36 emulator based on TradeBaseRecoveryQA. Signed into a dedicated single-business Firebase fixture on Build 21. Installed Build 23 over it without uninstalling. Signed in again, opened the locally available business manually and verified its name and dashboard controls.
- Cleared only the disposable emulator app data and launched Build 23. Initial attempts showed a connection error. After restarting the app and signing in again, the business list appeared and the dashboard opened automatically without tapping a business. The displayed business name matched the baseline fingerprint and the Home, Sales, Stock, New invoice, Receive payment and Recent activity controls were present. This checks UI recovery for one account. It does not independently verify every restored row, billing transfer or offline invoice replay.
- No physical device appeared in ADB. Next, verify upgrade and clean sign-in on a physical QA phone, including intermittent connectivity, attachment opening, billing transfer and offline reconnect deduplication. The network failure's root cause remains unconfirmed.

<img src="evidence/emerald-ui/build23-android.png" alt="Build 23 sign-in on Android emulator" width="280">
