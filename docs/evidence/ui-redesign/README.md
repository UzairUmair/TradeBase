# Build 11 · internal acceptance

Source 777ce7d, app.tradebase.mobile 0.1.0 (11), arm64-v8a and x86_64.
Local Expo prebuild and Gradle assembleRelease in the short staging path.
The APK is at %LOCALAPPDATA%/TradeBaseBuild/artifacts/TradeBase-0.1.0-ui-loaders-build11.apk
and contains 68,538,424 bytes.

- SHA-256 2526ea95e5685729e76f9307c4d33db3e0d68823f46034cee6249af111098690
- Android debug certificate SHA-256 fac61745dc0903786fb9ede62a962b399f7348f0bb6f899b8332667591033b9c
- Verified certificate match and Android 36 emulator update from version code 10 to 11 with adb install -r. No data reset. This signing identity is for internal upgrades only.

## Actual observations

| Screen | Build 10 | Build 11 |
| --- | --- | --- |
| Business picker | [Before](before/businesses.png) | [English](after/businesses.png) · [Urdu](after/urdu-businesses.png) |
| Read-only records | [Before](before/history.png) | [English](after/history.png) · [Urdu](after/urdu-history.png) |
| Launcher | [Before](before/android-launcher-clean.png) | [Pinned and suggested](after/pinned.png) · [Drawer](after/drawer.png) · [Splash](after/opening.png) |
| Browser login | [375px](before/sign-in-375.png) | [390px](after/web-sign-in-390.png) |

The pinned icon on dark wallpaper and the drawer icon on a light surface have
no black outline. A separate suggested shortcut in the dock has an added ring.
The foreground is transparent around the mark. Sampled artwork diameter is
about 60 dp on a 108 dp adaptive layer. The original black outline on the
owner's device was not reproduced. Other OEM masks remain unverified.

The 320 dp receiver retained the synthetic account, business, invoice INV-000001,
PKR 1,250 and Corporate Blue default after upgrade. See [record](after/invoice-record.png),
[designs](after/gallery.png), [preview](after/preview.png) and [actions](after/share.png).
With no default network, [PDF progress](after/offline-pdf-loading.png) led to the
[PDF chooser](after/offline-pdf.png). [Image progress](after/offline-image-loading.png)
led to the [image chooser](after/offline-image.png). Both were dismissed.
Networking was restored. This did not test WhatsApp delivery or a new cloud restore.

643 Jest tests passed in 52 suites. The account suite passed again with the
additional busy-state assertion. TypeScript, Expo lint, SQLite schema tests,
web export, whitespace and targeted secret pattern checks passed.
Headless Chrome with reduced motion showed no document overflow or remaining
busy controls after sign-in, registration and forgot-password views loaded at
320, 360, 390, 412 and 768 px. These were layout checks only.

The 208 app TSX files include layouts and redirects. Coverage is partial.
The writable dashboard, purchase, sales, report and contact workflows still
need installed-app acceptance. No physical device, performance comparison,
isolated PostgreSQL rerun or exhaustive accessibility test was completed.
