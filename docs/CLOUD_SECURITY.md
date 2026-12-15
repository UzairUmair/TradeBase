# Cloud ownership and attachment security

This document records migrations 001–003. Additive Phase 3B controls are specified in [roles and lifecycle](CLOUD_ROLE_MATRIX.md), [master compatibility](CLOUD_MASTER_COMPATIBILITY.md), [private attachment transfer](CLOUD_STORAGE.md), and [reporting](CLOUD_REPORTING.md). Apply all ordered migrations for those controls. SQL policy acceptance and [actual HTTP acceptance](CLOUD_HTTP_ACCEPTANCE.md) are separate evidence boundaries.

Current hosted acceptance found a Storage CDN revocation blocker: a previously used authenticated object URL returned HTTP 200 / cache `HIT` with the same JWT after membership deactivation, including no-cache and `no-store` variants. A unique-query request and new signed-URL creation were denied. The SQL statement-level membership contract below does not establish revocation of cached HTTP responses. The strict service test remains failed; Gate A is open.

These migrations target genuine Supabase PostgreSQL: `auth.users`, `auth.uid()`, the `anon`/`authenticated` roles, and Storage's `storage.buckets`/`storage.objects` must already exist. Apply migrations in timestamp order with a trusted migration owner. No hosted project, credentials, Auth user provisioning, or application integration is performed by these files.

## Ownership contract (migration 001)

`public.businesses` contains `id`, `name`, `currency_code` (default `PKR`), `owner_user_id` referencing `auth.users`, and `created_at`. `public.business_members` has primary key `(business_id,user_id)`, a role of `owner`, `admin`, or `member`, and `active` defaulting to true. Clients can select their active businesses and their membership lists. They have no direct insert/update/delete grants on either table.

`app_private.is_member(uuid)` and `app_private.can_manage(uuid)` accept only a business ID and derive the actor from `auth.uid()`. They query current membership rows on each statement, avoiding recursive membership RLS and stale JWT role claims. Anonymous requests and Supabase anonymous Auth users are denied. The anonymous Auth check reads the signed `is_anonymous` claim from PostgREST's `request.jwt.claims` transaction setting. An inactive member immediately loses access on the next statement. Authorization does not rely on client-supplied user IDs or user-editable metadata. Request claim settings must be populated by the trusted API; do not expose direct database credentials for these client roles.

Authenticated RPC contracts:

| RPC | Behavior |
| --- | --- |
| `create_business(p_name text,p_currency_code text,p_operation_id uuid) -> uuid` | Normalizes name/currency, derives owner from Auth, creates business plus active owner membership atomically. A transaction advisory lock serializes retries by `(auth.uid(),p_operation_id)`. Matching retries return the original ID; changed inputs raise `22023`. A failed transaction leaves neither business nor operation record. No financial accounts or opening entries are created. |
| `set_business_member(p_business_id uuid,p_user_id uuid,p_role text,p_active boolean default true) -> void` | Owner can manage roles; admin can manage members only. Target user must already exist in Auth. Cannot demote/deactivate the primary owner. There is no arbitrary caller-ID parameter. Inactive rows represent removed memberships. |
| `transfer_business_ownership(p_business_id uuid,p_new_owner_id uuid) -> void` | Only the current active primary owner can transfer to an active member. Promotes the target to owner and changes the primary pointer atomically. The former owner retains their owner membership until explicitly demoted/deactivated. |

Membership mutation RPCs serialize on the business row and recheck permissions after acquiring the lock. Deferred constraint triggers require the primary pointer to resolve to an active owner at transaction end, so the last active owner cannot be removed. Membership identities cannot be moved between businesses/users. No client RPC deletes businesses or membership rows. RPC errors do not reveal foreign business metadata.

`customers`, `suppliers`, `warehouses`, and `catalog_items` each have UUID `id`, `business_id`, `name`, `created_at`, `archived_at`, and `UNIQUE(business_id,id)`. Catalog additionally has nullable `sku` and `kind` (`product`/`service`, default `product`). Financial tables use composite foreign keys `(business_id,entity_id)` where references have a single target table. Polymorphic customer/supplier party references are validated by the controlled posting RPC against the matching business-scoped master; they have no polymorphic database foreign key. Raw client financial writes are denied. All four master tables allow active members to select, insert, and update. Triggers prohibit changing `business_id` or `id`, even when the actor belongs to both businesses. Clients cannot hard-delete master rows. `archived_at` remains a visibility marker: archived masters are still accessible and accepted by financial commands. Catalog kind edits after posting are also permitted; see the financial contract's lifecycle limits.

Definer functions pin `search_path=''`, qualify relations, and restrict execute grants. `app_private` must remain outside PostgREST exposed schemas. Public mutation RPCs intentionally expose narrowly validated operations with explicit authenticated execute grants. Keep migration ownership with a trusted role that bypasses RLS; helper functions must never be reassigned to a client role. Do not grant clients schema CREATE or membership table mutation permissions. Service credentials bypass RLS and must stay server-side.

## Private attachment contract (migration 003)

The `tradebase-attachments` bucket is private. Its exact object key is:

```text
<businessUUID>/<entityType>/<entityUUID>/<fileUUID>
```

UUIDs must use canonical lowercase dashed form. There are exactly four segments, no extension, original filename, nested directories, or traversal segments. `entityType` is exactly `customers`, `suppliers`, `warehouses`, or `catalog_items`. `fileUUID` is generated by the uploader; content type and original display filename belong in metadata/application state, never authorization. Additional entity types require an explicit migration expanding the allowlist and checking the corresponding business-scoped table. No financial entity path is implicitly accepted.

Every select/insert/update/delete requires active membership **and** existence of the entity under the path's business ID. This prevents attaching a foreign entity under an otherwise valid business prefix. Archived entities remain valid to preserve historical attachments. Update checks both old and new paths. Storage policies include a restrictive guard for this bucket, so unrelated permissive policies cannot widen access. Existing unrelated bucket policies/grants are preserved. No client bucket-management policy is added. Operators must not make the bucket public or grant clients bucket modification rights.

Use the authenticated Storage API to upload/download/list/update/delete. Do not use public URLs. Signed URLs are bearer capabilities and remain usable until expiry even after membership revocation; prefer authenticated downloads, and issue only short-lived signed URLs when required. Membership changes cannot revoke already delivered bytes. Never write Storage metadata directly outside isolated rollback tests; the Storage service manages object bytes and metadata together. Private bucket configuration and SQL policy tests alone do not verify upload MIME handling, file limits, signed URL expiry, Auth token validation, or actual object delivery.

## Validation

Run `api/supabase/tests/ownership.sql` and `api/supabase/tests/storage.sql` as the migration owner with `psql -v ON_ERROR_STOP=1 -f <test-file>` against an isolated database after migrations 001–003. Each suite uses its own explicit transaction rollback, actual `SET ROLE anon/authenticated`, and Auth request claims. They require no pgTAP extension. They test atomic creation failure/retry, tenant enumeration denial, member/admin escalation denial, owner preservation and transfer, all master tables, inactive memberships, anonymous Auth, and Storage metadata allow/deny behavior. Fixture identities are synthetic and rolled back.

A plain PostgreSQL runtime with separately supplied minimal Auth/Storage bootstrap can validate PostgreSQL grants, constraints, triggers, transactions, and RLS. Label that result **PostgreSQL policy validation**, not a full Supabase stack test. It does not prove GoTrue JWT verification, PostgREST RPC exposure, Storage HTTP authorization, signed URLs, object bytes, or deployment. Those require an actual local Supabase stack and authenticated API integration checks before production rollout. The migrations deliberately do not emulate Supabase schemas themselves.

Official references consulted before implementation:

- https://supabase.com/docs/guides/database/postgres/row-level-security
- https://supabase.com/docs/guides/database/functions
- https://supabase.com/docs/guides/storage/security/access-control
