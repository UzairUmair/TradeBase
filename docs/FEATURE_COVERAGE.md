# Feature coverage

## Implemented prototype surfaces

- Shared emerald/white visual primitives, central branding, charts and document presentation.
- Onboarding and simulated email/password, registration, recovery, verification and Google authentication.
- Dashboard and business switching with isolated fictional datasets.
- Sales/customer, catalogue/inventory, purchasing/supplier, finance/reporting routes using mock data and session interactions.
- Settings, business profile and invoice-note editing; language/format preferences; search and activity views.
- Notification read-state changes and explicitly simulated security, sync, restore and import/export controls.

## Limitations

This is not production accounting, inventory, banking or authentication software. No server persistence, real login, Google OAuth, email delivery, device lock, biometrics, backup, synchronization or payments are implemented. Import/export displays previews rather than reading/writing files. Some secondary route variants reuse a common feature view instead of a bespoke workflow. Urdu coverage is partial; web responsive checks do not substitute for native-device QA.

Screen route coverage is listed separately from behavioral completeness in SCREEN_INVENTORY.md. A navigable route is not a claim that all production capabilities are implemented.
