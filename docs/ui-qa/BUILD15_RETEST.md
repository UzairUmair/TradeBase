# UI branch — Build 15 baseline, 17 December 2026

UI source 6526dba on feature/ui-ux-qa-final, based on 03cfb45. Build 15 (6cf240e, 0.1.0/15) on emulator-5562, API 36, 420×860 at 160 dpi. Installed SHA-256 b100891f37b458e350849e75cf5d41e59aca154f3c7ec1962a29dc9aaa3222a9. Signer SHA-256 fac61745dc0903786fb9ede62a962b399f7348f0bb6f899b8332667591033b9c. Standalone synthetic signup and first PKR business creation succeeded. No raw customer evidence included. Local baseline PNGs in .tmp/ui-qa; no corrected APK screenshots yet.

| Original | Build 15 retest | UI branch / outstanding check |
|---|---|---|
|01|New account opened empty list, created shop|Nonlocal opening and transfer depend on Codex; not retested|
|02|Not exercised|Settings grouping and icons changed|
|03|First-business form opened|Edit profile layout changed; retest save|
|04|Choose logo present|Picker error and persistence not reproduced|
|05|Not exercised|Check catalog focus and errors|
|06|Sales exposes invoice design|Invoice settings changed; numbering untouched|
|07|Customers: bottom Add, generic empty copy|Check shared list on upgrade|
|08|Suppliers: top Add, different search and empty copy|Check shared list on upgrade|
|09|Walk-in, Add items, More details, Create invoice disabled when empty; Back returned home|Editor copy and payment preview changed|
|10|Sales translated search, 36 dp filter controls|Shared minimum 48 dp; retest on device|
|11|No paid invoice created|Check amount alignment and navigation|
|12|Not exercised|Check cancellation restrictions on paid bill|
|13|English search and empty labels translated; no raw keys observed|Test estimate conversion and Urdu|
|14|Repeated starter guidance and cloud status|Header and daily figures updated; verify long names and balances|

Source verification at 6526dba: 733 application tests passed in 62 suites with Worker tests excluded by path and run separately using Node (15 passed). TypeScript, Expo lint, 6 SQLite checks, Git whitespace and web export passed. 268 exported files had no matches for the checked privileged key patterns. The initial suite discovery failure was resolved by mocking decorative chevrons in the onboarding test and separating Worker tests from Jest.

Web preview account service unavailable. English login and Urdu registration rendered; not verified as native. Build 16 generated Android project in isolated staging. Offline Gradle plugin org.gradle.toolchains.foojay-resolver-convention 1.0.0 missing; online retry denied. No upgrade, no installed closure. Earlier system and launcher ANRs invalidate startup timings. No cloud orchestration changes.
