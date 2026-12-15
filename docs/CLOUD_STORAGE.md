# Cloud attachment transfers

`src/cloud/attachments` is an explicit, opt-in transfer adapter. It does not scan local attachments, upload existing files automatically, change backup behavior, or create another authentication client. Migration `202612040007_attachments.sql` follows 001–006 and uses 004's `require_command_access(b, 'attachment_write')` gate.

Create `AttachmentTransfers(projectURL, actorUUID, createTransferStore(projectURL, actorUUID), createTransferFiles(), authorizedRequest)`. `createAttachmentTransport` binds its authorized request callback to the existing cloud session through the `AttachmentAuthClient` interface. That interface requires the existing client's `captureAccount`, `assertAccount`, and `requestAuthorized(scope, relativePath, requestInit)` methods. The auth client owns the project's API key, bearer token, refresh and account revision checks; the attachment module never reads credentials. The transport captures a copy of one account scope, verifies the expected actor before a request and checks account validity again afterward. Recreate it after an intentional sign-in or account change.

```ts
import { cloudAuth } from '@/cloud/runtime';
import { AttachmentTransfers, createAttachmentTransport, createTransferFiles, createTransferStore } from '@/cloud/attachments';

const scope = cloudAuth.captureAccount();
const transfers = new AttachmentTransfers(
  scope.url, scope.userId,
  createTransferStore(scope.url, scope.userId),
  createTransferFiles(),
  createAttachmentTransport(cloudAuth, scope),
);
// Construction performs no upload. Explicitly enqueue and run a selected attachment.
```

The scoped `requestAuthorized` method must be exposed by the single existing auth client; its older private JSON-only `request` method is insufficient for binary transfer or missing/duplicate HTTP responses. `createAttachmentTransport` does not bypass that boundary with a second client or a token callback. It only permits the attachment metadata endpoints, the two controlled RPCs, and canonical object uploads/authenticated downloads. It rejects credential header overrides, non-attachment routes and uploads without `x-upsert: false`, and requests redirect rejection. Raw transport errors are sanitized. This module installs no UI or automatic uploads.

Call `enqueue(metadata, sourceContentKey)` only for an explicitly selected attachment. The default file adapter reads this key through the existing local attachment storage API; it never writes that storage. A custom read-only `readSource` callback can be supplied to `createTransferFiles`. Call `enqueue(metadata, null)` for a download using metadata obtained from the authenticated metadata table. Then call `run(id)` to transfer. `recover()` returns saved work and changes interrupted uploading/downloading records back to pending; it performs no network requests. Failed work retains its ID, source, metadata, attempt count and failure category for an explicit `run(id)` retry. There is no background retry loop.

## Identity, bytes and availability

Each attachment has a caller-supplied stable lowercase UUID. Its immutable object path is:

```text
businessUUID/entityType/entityUUID/attachmentUUID
```

The source allowlist is `businesses`, `customers`, `suppliers`, `warehouses`, `catalog_items`, `financial_documents`, and `payments`. Each entity must exist in that exact business. A business attachment's entity UUID must equal its business UUID. Invoice, purchase, expense, return and opening document attachments use the server's `financial_documents` row ID, not a guessed `invoices`/`purchases` table or a local document UUID. Payment attachments use `payments` IDs. Resolve local-to-cloud entity identity before enqueueing; this adapter does not create that mapping.

Metadata includes uploader actor, business, entity, filename, MIME, size and expected SHA-256. The original uploader remains in cloud metadata; the transfer actor is stored separately so another active member can download the same attachment. Local durable state lives in existing `app_settings` rows with a project/transfer-actor/attachment key and NULL local business ID. It does not require the cloud business to exist in the local database or introduce a local schema version. The existing database write queue serializes those writes. Operations across adapter instances in one JS runtime are serialized. Callers should use one owning runtime per workspace; no cross-tab lease scheduler is implemented.

The default native files live in `Paths.document/tradebase-cloud-transfers`, separate from existing local attachments. Web bytes live in the independent `tradebase-cloud-transfers` IndexedDB database. Local filenames are hashes of project, transfer actor, immutable path and expected hash. Staged bytes are never exposed through `read(id)`. After a download the adapter rereads the staged file, checks its signature, filename extension, MIME, size and SHA-256, activates the stable file, rereads it, then persists `client_verified`. `read(id)` requires that state and verifies active bytes again. A crash between activation and the state write leaves unavailable bytes that an explicit retry can reconcile. Existing active bytes are never overwritten with a different payload.

## Upload and retry protocol

1. Check the local source with the existing attachment validator. PNG, JPEG, WebP and PDF signatures are accepted, from 1 byte through 10 MiB, with matching filename extensions.
2. Reserve immutable metadata with expected SHA-256 and `pending` status. Duplicate reservation is accepted only when fetched metadata matches exactly.
3. Authenticated GET of the immutable object path reconciles a previous interrupted upload. If the object is missing, POST bytes with `x-upsert: false`.
4. Download the object with authentication and verify actual bytes, MIME and size. An existing duplicate is accepted only after this same check. A collision fails without overwriting or finalizing anything.
5. Stage and verify bytes, call the controlled `finalize_attachment` RPC for an upload, activate the local file and save `client_verified`.

The SQL RPC checks membership, active business, uploader, entity scope and Storage object's size/MIME metadata. It cannot read object bytes or verify SHA-256. **`client_verified` is an untrusted client verification assertion, never server proof of matching bytes.** An ordinary client can call the finalization RPC after matching Storage metadata exists; consumers still must independently download and hash the payload against `expected_sha256`. No `server_verified` status or trusted verifier is implemented or deployed. SQL role tests intentionally use synthetic object metadata and cannot attest HTTP uploads or file integrity.

Storage bucket size and MIME limits match the client limits. Object paths and metadata claims cannot be changed by ordinary clients: metadata table updates/deletes are ungranted, while restrictive Storage policies prevent object update/delete even if another permissive policy exists. New upload paths require a matching pending metadata reservation owned by the caller. No signed URLs are needed or emitted.

That statement describes the application adapter, which only uses authenticated downloads. Supabase's separate signed-URL API checks RLS when creating the URL; possession of an already-issued URL can authorize a download until its expiry without a fresh membership check. Membership revocation must therefore be tested on authenticated object requests separately from signed-URL creation. Do not claim instant revocation of existing signed URLs or copies already downloaded. See the [official Storage access-control contract](https://supabase.com/docs/guides/storage/security/access-control) and [actual HTTP evidence](CLOUD_HTTP_ACCEPTANCE.md).

The hosted diagnostic observed `cf-cache-status: HIT` on repeated authenticated URLs after membership revocation. Explicit no-cache headers, fetch `cache: 'no-store'`, and both together still returned HTTP 200 with matching original bytes; the response itself said `cache-control: private, no-cache`. A unique-query request returned HTTP 400 / `DYNAMIC`. The existing app transport's `no-store` option is therefore not evidence that this service-cache blocker is resolved. Cache duration and an enforceable immediate-revocation remedy remain unaccepted.

## Archive and historical access

`archive(id)` calls `archive_attachment` and persists local archived state; retries are idempotent. Archived local state cannot be run or read as available. Archive retains the cloud object and metadata for historical authenticated reads. Archiving a business blocks new metadata reservations, upload of previously reserved pending paths, finalization and new archive commands through the shared command gate. It preserves historical SELECT for active members. SQL policies deny inactive or foreign members metadata/object access. **Hosted immediate object revocation is not accepted:** the actual HTTP runner observed a previously used authenticated URL returning HTTP 200 with the same JWT after membership deactivation, while a fresh unique-query/no-cache request and new signed-URL creation were denied. This strict failure remains open in [HTTP acceptance](CLOUD_HTTP_ACCEPTANCE.md); SQL denial does not establish cache revocation. A local cached record is not a live membership entitlement; the application's account/workspace lifecycle must stop exposing a former actor's cache when switching accounts.

## Verification

Run the focused tests with:

```sh
npm test -- --runInBand src/cloud/attachments
```

The transport/file tests cover lost upload responses, interrupted-state recovery, duplicate collisions, hash failures before activation, permission failure and retry, uploader/transfer-actor separation, source mutation and archive restart behavior. The persistence integration test uses real disk SQLite through a test-only Expo bridge and closes/reopens the database to verify durable state and project/actor isolation without changing the application schema.

Apply 001–008 to a disposable native PostgreSQL database using `api/supabase/tests/bootstrap-native.sql`, then run `api/supabase/tests/attachment-transfer.sql` as a native role/RLS test. It covers restricted grants, metadata claims, size/MIME finalization, immutable Storage guards, business scoping, foreign/member reads, archive and pending-upload denial after business archive. Native PostgreSQL does not implement GoTrue, PostgREST or Storage HTTP. Real authenticated HTTP byte transfer requires separate validation against deployed Supabase services; no such success is claimed by these tests.

`api/supabase/tests/storage.sql` now runs after the full 001–008 chain. It retains foreign, inactive, anonymous and malformed-path denials, adds a required metadata reservation before the successful member upload, and asserts that member/owner metadata updates, renames and deletes affect zero rows. It also verifies that unrelated permissive policies cannot bypass those restrictions. Its pending member reservation remains present during the revocation test so denial does not merely result from an absent reservation. The attachment suite additionally covers the Phase 3B finalization and archive protocol.
# Phase 3C gateway checkpoint

New attachment transfers use the server-controlled [private attachment gateway](PRIVATE_ATTACHMENT_GATEWAY.md) and the protected `tradebase-attachments-gateway` bucket introduced by migration 009. The adapter never falls back to a direct authenticated download. It validates the server-issued upload location and preserves durable IDs, reconciliation, staged byte/hash checks and immutable uploads. This path requires migration 009 and the Edge Function; until they are deployed, it fails closed. Cloud remains optional and disabled by default.

The transport now supplies a local current-account assertion. Cached reads check it before and after reading bytes; transfer activation and completion also check it. Retained adapters cannot expose cached content after an observed logout, opt-out or account change. These checks do not retract already downloaded or exported content, and an offline local read cannot establish current server membership. See [revocation policy](STORAGE_REVOCATION_POLICY.md) for the distinct guarantees and the unresolved legacy URL regression.

Historical Phase 3B contract and evidence follow below. References there to direct Storage downloads describe that historical implementation, not the Phase 3C adapter.
