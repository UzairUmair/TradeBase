# Phase 3E account and business architecture

Implementation branch: `feature/account-multi-business`, based on UX checkpoint `bd0180f1c33568a9b99ba01d36159c37e8c7b465`.

## Startup and authority

Firebase owns interactive authentication; `CloudAuthClient` accepts only the bridge's checked canonical session for data access. The Zustand account store holds UI state and metadata, never tokens. Startup restores Firebase, exchanges through the bridge, and checks the canonical Supabase user. Missing configuration fails closed and never opens the legacy database. Web Firebase credentials use SDK local persistence; Supabase sessions remain in memory. Native refresh credentials use SecureStore. Unverified ordinary accounts can register/login/restore without email actions.

The root uses Expo Router `Stack.Protected`. Financial directories have nested layouts so each is an explicit protected node. Business routes require `ready`; account routes require a verified account; callback routes cannot authorize financial access. Root startup no longer opens SQLite or hydrates financial stores before authentication. Production data stores start empty.

## Local isolation

After verified identity, SQLite attaches an account-specific file derived from SHA-256 of the project origin and the authenticated UUID. The file contains an immutable account marker. This isolates records logically; it does not encrypt SQLite. Native attachment and recovery paths and browser storage are account scoped. The original `tradebase.db` remains unassigned and untouched. See [local isolation](LOCAL_ACCOUNT_ISOLATION.md) and [legacy policy](LEGACY_WORKSPACE_MIGRATION.md).

Generation checks invalidate queued database work and reject results from a detached account. The coordinator also invalidates UI work synchronously at logout and business switching. Dataset refreshes check that generation before publishing. Logout immediately removes visible data, UI overlays and preferences, detaches storage, clears local credentials and the offline receipt, and attempts server revocation. Records are retained.

## Business registration and local initialization

The coordinator verifies active memberships through RLS. My Businesses combines cloud metadata with local availability. Metadata alone cannot create an empty writable financial history on a new device.

New businesses require online identity. The existing durable creation adapter records a stable operation UUID and immutable name/currency before invoking `create_business`. The canonical cloud ID is then used for local initialization. SQLite creates defaults and a completed operation together; an identical canonical retry returns the prior result, while a different payload or unrelated existing ID is rejected. A confirmed cloud operation without local initialization remains resumable. Creating another business starts a new operation only after the previous business exists locally.

Membership allowlists additionally lock a local workspace containing businesses outside the verified membership set. The conservative whole-workspace lock retains files rather than silently removing inaccessible records. This behavior needs further product acceptance for membership removal and archival.

## Recovery, restore and offline access

Password recovery sends an explicit Firebase recovery email and finishes on Firebase's hosted action page. It does not open a financial session. Historical Supabase PKCE recovery helpers remain inactive in the runtime. No Firebase delivery/reset success is claimed without an authorized inbox workflow.

Backup inspection checks account ownership before returning business names, then checks every contained business against independently verified membership. Unbound and foreign backups are rejected by normal restore. Schema, migration history, attachment hashes and accounting integrity checks remain in place. Legacy recovery requires a separate reviewed process; the current preservation screen does not claim records.

Native offline access is bounded to seven days after online verification, requires an OS-protected receipt plus that account's configured PIN or biometrics, and checks clock rollback. It never authorizes new cloud business creation. Web has no persisted offline identity. See [offline policy](OFFLINE_ACCESS_POLICY.md) for platform limitations and acceptance status.

## Google

Both login and registration expose the official Firebase Google popup with a recognizable multicolor Google logo. Authentication documents permit its return iframe; successful authentication performs full-document navigation before SQLite opens under isolation. No manual callback or linking controls appear in ordinary login. Real Google consent and native Google acceptance remain open. See [provider setup](GOOGLE_AUTH_SETUP.md).

## Synchronization boundary

Account authentication, cloud business metadata registration, local financial initialization and financial synchronization are separate operations. PowerSync, publication changes and automatic financial history upload remain inactive. Local financial services and the existing accounting engine continue to own financial writes.
