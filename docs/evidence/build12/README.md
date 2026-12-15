# Build 12 · internal Android verification

Source e7c913c. Local Gradle assembleRelease for arm64-v8a and x86_64.
%LOCALAPPDATA%/TradeBaseBuild/artifacts/TradeBase-0.1.0-ui-loaders-build12.apk
contains 68,644,753 bytes. Package app.tradebase.mobile 0.1.0 (12).

- SHA-256 8785d57b3c2d5bcc08b4536a5e7d877bbb3a79b8b191b4ad30e31cc93dc8cfd3
- Verified debug signing certificate fac61745dc0903786fb9ede62a962b399f7348f0bb6f899b8332667591033b9c for internal upgrades.
- API 36 emulator at 320 × 640 upgraded from 11 without clearing data. A brief blank surface appeared between splash and [business picker](picker.png).
- [Previous sharing controls](../ui-redesign/after/share.png) and [new sheet](share.png). Opened synthetic read-only history, enabled airplane mode and disabled Wi-Fi. [Preview preparation](opening.png) resolved to [Corporate Blue](preview.png). [PDF progress](pdf-loading.png) and [image progress](image-loading.png) appeared individually. [PDF](pdf.png) and [image](image.png) reached Android sharing. Cancelled both, dismissed sheet and restored networking.
- Production web export, English and Urdu sign-in, registration and password recovery at 320, 360, 390, 412 and 768 CSS pixels without document width overflow. Selected Urdu on each route. [English](web-sign-in-390.png) and [Urdu](ur-sign-in-390.png).
- 52 Jest suites, 643 tests, TypeScript, Expo lint, six local SQLite schema checks and Git whitespace passed. Targeted credential pattern scan found no matches in web and generated native assets.

No PostgreSQL rerun, hosted changes, physical device validation, fresh recovery, write tests, external delivery or performance benchmark in this pass. Secondary dialogs, all loader failure paths and visual matching across writable screens remain unverified. No new product photo or invoice draft persistence.
