# Codex Build 16 — 19 December 2026

TradeBaseRecoveryQA, emulator-5562. Installed package app.tradebase.mobile, code 16 matched the supplied APK SHA-256 6901d7dd58c4a100c2c7efc93b4c7a3390c0af61b3be7ee4e01cc37d96361f95. Certificate SHA-256 fac61745dc0903786fb9ede62a962b399f7348f0bb6f899b8332667591033b9c. Bundle references tradebase-pilot.uzairumair-uz-uz.workers.dev. Exact APK source SHA not established. Cloud branch 68ee104 and UI branch 0f41948 diverge from 03cfb45. No deployment or transfer performed.

| Original image | Installed observation / remaining test |
|---|---|
|01|Business list showed separate Open, billing and archive actions. Screen had changed to Sales before the attempted tap, so normal opening not established.|
|02|Settings not retested.|
|03|Profile not retested.|
|04|Native image picking not retested.|
|05|Catalog not retested.|
|06|Sales offered Invoice design. Preference save not retested.|
|07|More → Customers: populated, Find customer, All, To collect and Add customer.|
|08|More → Suppliers: populated, Search, All, Payables and Add supplier.|
|09|New invoice with no items: Create invoice disabled. Back returned to Sales.|
|10|Paid showed one of three synthetic invoices, All restored three. English search label resolved.|
|11|Paid named bill displayed redundant subtotal and total with no adjustments. UI-16-01 (P2): UI source now omits that subtotal only when no adjustment exists.|
|12|Paid named bill had View and share bill and Activity, no cancellation action. Activity opened and Back returned. Paid walk-in still unverified.|
|13|More → Quotations: English search label and New quotation resolved. Urdu and conversion not retested.|
|14|Home accessible, distinct Received and To collect controls. No revenue validation inferred.|

UI-16-02 (P2, source): missing estimate detail offered View invoices and routed to invoices. Corrected route and bilingual labels. UI-16-03 (P2, source): hardcoded document creation and missing customer labels moved to English/Urdu resources. Not installed. Local evidence: .tmp/ui-qa/b16-*.png. No private source screenshots committed. No claim of complete 173-screen coverage or combined-build acceptance.
