# Backend integration plan

This repository implements no production backend.

1. Replace the authentication adapter with a vetted identity provider. Use provider-managed OAuth for Google, verified email/reset links, secure token storage and protected routes. Never persist passwords in UI stores.
2. Replace the in-memory repository with tenant-scoped APIs and durable storage. Enforce authorization on the server, validate all writes, maintain audit records and use idempotency keys for financial transactions.
3. Define transactional posting rules for invoices, allocations, returns, stock movements and ledger entries. Reconcile derived summaries against the persisted journal, including rounding and reversals.
4. Design an offline outbox with stable record versions, retries, conflict policy and explicit user resolution. Current sync buttons are visual simulations only.
5. Add encrypted backup/restore, retention policy, export permissions and independently tested restore procedures. Current import/export and restore screens are previews only.
6. Implement real PDF/share/print, notification delivery and payment-provider integration behind explicit permissions and error handling. Do not present demo acknowledgements as completed external actions.
7. Complete Urdu translations, RTL/device testing, accessibility audits, security review and operational monitoring before production use.
