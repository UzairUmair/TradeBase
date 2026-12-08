# Generated Phase 3F resource register

Generated from exact encrypted catalog captures on 2026-12-08. See the main inventory for classification reasoning and limitations.

| Relation | Exact rows | Total bytes | RLS | Classification |
| --- | ---: | ---: | --- | --- |
| `app_private.business_creation_operations` | 15 | 32768 | False | KEEP—Critical |
| `app_private.financial_command_children` | 4 | 49152 | False | KEEP—Critical |
| `app_private.financial_document_sequences` | 25 | 32768 | False | KEEP—Critical |
| `app_private.financial_walk_in_customers` | 1 | 40960 | False | KEEP—Critical |
| `app_private.firebase_identities` | 4 | 49152 | True | KEEP—Critical |
| `app_private.firebase_provisioning` | 4 | 49152 | True | KEEP—Critical |
| `app_private.lifecycle_permits` | 0 | 32768 | False | KEEP—Critical |
| `public.accounting_periods` | 1 | 65536 | True | KEEP—Critical |
| `public.attachment_metadata` | 1 | 49152 | True | KEEP—Critical |
| `public.business_members` | 17 | 49152 | True | KEEP—Critical |
| `public.business_settings` | 0 | 32768 | True | KEEP—Future functionality |
| `public.businesses` | 15 | 32768 | True | KEEP—Critical |
| `public.catalog_items` | 7 | 73728 | True | KEEP—Critical |
| `public.catalog_variant_links` | 0 | 40960 | True | KEEP—Future functionality |
| `public.categories` | 0 | 32768 | True | KEEP—Future functionality |
| `public.customers` | 7 | 57344 | True | KEEP—Critical |
| `public.financial_accounts` | 5 | 49152 | True | KEEP—Critical |
| `public.financial_audit` | 53 | 98304 | True | KEEP—Critical |
| `public.financial_document_items` | 14 | 65536 | True | KEEP—Critical |
| `public.financial_documents` | 18 | 106496 | True | KEEP—Critical |
| `public.journal_entries` | 41 | 147456 | True | KEEP—Critical |
| `public.journal_lines` | 96 | 98304 | True | KEEP—Critical |
| `public.ledger_accounts` | 45 | 32768 | True | KEEP—Critical |
| `public.lifecycle_audit` | 6 | 49152 | True | KEEP—Critical |
| `public.operations` | 53 | 98304 | True | KEEP—Critical |
| `public.payment_allocations` | 7 | 40960 | True | KEEP—Critical |
| `public.payments` | 11 | 98304 | True | KEEP—Critical |
| `public.stock_balances` | 8 | 24576 | True | KEEP—Critical |
| `public.stock_movements` | 20 | 57344 | True | KEEP—Critical |
| `public.suppliers` | 2 | 57344 | True | KEEP—Critical |
| `public.units` | 0 | 32768 | True | KEEP—Future functionality |
| `public.warehouses` | 4 | 57344 | True | KEEP—Critical |

Classifications use the reviewed role of each table. Empty lifecycle permits remain critical to guarded writes. Empty configuration/master tables retain their planned functionality; emptiness never establishes deletion eligibility.

| Routine signature | Definition MD5 (capture fidelity only) | Classification |
| --- | --- | --- |
| `app_private.attachment_insert_guard()` | `cfa81e80d5e6380a59c4c2df251213a4` | KEEP—Critical |
| `app_private.business_lifecycle_guard()` | `0f20c0e0e5b668a14081086d78c74c9c` | KEEP—Critical |
| `app_private.can_access_attachment(p_name text)` | `93a0760360ef2ded7e48985976059657` | KEEP—Critical |
| `app_private.can_manage(p_business_id uuid)` | `66d41d99431d1b21a0f19d1308c1f501` | KEEP—Critical |
| `app_private.can_read_financial(b uuid)` | `1380baf47b424871cabfb234c9381146` | KEEP—Critical |
| `app_private.can_upload_attachment(p_name text)` | `197d24bc1c1e67af634ae991b899bd8e` | KEEP—Critical |
| `app_private.check_business_owner()` | `991592389c522f3c5b9c60a27ce50770` | KEEP—Critical |
| `app_private.financial_account_available(b uuid, a uuid, dt date, amount bigint)` | `41d61efd58067901997ea8c06c92c437` | KEEP—Critical |
| `app_private.financial_allocate(n bigint, parts jsonb)` | `281ac7e06ba6789e94ef4043349bcf0e` | KEEP—Critical |
| `app_private.financial_allocation_credit_guard()` | `40d1e1376b8eab9878983972ed5428f2` | KEEP—Critical |
| `app_private.financial_available(b uuid, k text, pid uuid, dt date, amount bigint, credit_normal boolean)` | `5178c90600296125075c7b2fcbc4a062` | KEEP—Critical |
| `app_private.financial_available_v1(b uuid, k text, pid uuid, dt date, amount bigint, credit_normal boolean)` | `e9ad42777473a486ac2b52da0d87b188` | KEEP—Critical |
| `app_private.financial_capture_history()` | `88cb520edd3c20334796bf35e7d40c4a` | KEEP—Critical |
| `app_private.financial_charge(p jsonb)` | `2963c5ca3975f03ab1df4951096d52e9` | KEEP—Critical |
| `app_private.financial_derived_uuid(b uuid, op uuid, label text)` | `09cad106aa7f6d731948fc7643542dcf` | KEEP—Critical |
| `app_private.financial_document_history_guard()` | `75011582568d361f12f53d7bd9deea42` | KEEP—Critical |
| `app_private.financial_immutable()` | `646ac77d6516d4fda25090a612932d24` | KEEP—Critical |
| `app_private.financial_int(p jsonb, k text, minimum bigint)` | `e7b05251df85d11ce6cbd18b44304231` | KEEP—Critical |
| `app_private.financial_journal_complete()` | `1cb9baa32b7f5284af442a5453535a8e` | KEEP—Critical |
| `app_private.financial_journal_guard()` | `f6f0133bf53e2e6afdf42a79450b1aa5` | KEEP—Critical |
| `app_private.financial_keys(p jsonb, allowed text[])` | `104ff4504666ce6e2675a89f1e768f09` | KEEP—Critical |
| `app_private.financial_line(b uuid, j uuid, k text, n bigint, pt text, pid uuid)` | `6bfeeee66a9adf5e7423d8a3267e8cc2` | KEEP—Critical |
| `app_private.financial_master_snapshot(kind text, b uuid, entity uuid)` | `c20efd601057fcc5015b6d3822eb126e` | KEEP—Critical |
| `app_private.financial_next_number(b uuid, kind text)` | `de4dc2dd0e3fa2df89c04c17cf0b9ba7` | KEEP—Critical |
| `app_private.financial_operation_guard()` | `691ebc02d10113fe75f83eeaae1ed1d7` | KEEP—Critical |
| `app_private.financial_post_priced_document(b uuid, op uuid, cmd text, p jsonb)` | `5c1d78cf6decc1af1c27f964d2a8244c` | KEEP—Critical |
| `app_private.financial_price_document(p jsonb)` | `197bb00da988ef90628e9f3f9dc4e58b` | KEEP—Critical |
| `app_private.financial_record_audit()` | `5a6981f44cc3adf0f4f0c63c5d513610` | KEEP—Critical |
| `app_private.financial_resolve_account()` | `afea09d0e09ecc587d70aa380ec0964f` | KEEP—Critical |
| `app_private.financial_round(n numeric, d numeric)` | `d91145eb8cb1adc94026ac2e3f7e6229` | KEEP—Critical |
| `app_private.financial_safe(n numeric)` | `8d09e785c15accc2b41bf2b70a4ed0dc` | KEEP—Critical |
| `app_private.financial_stock(b uuid, op uuid, item uuid, wh uuid, dt date, q bigint, v bigint)` | `d44246594a83cccf5897556069c30bd0` | KEEP—Critical |
| `app_private.financial_walk_in_guard()` | `bc001827c510adbde9d66def50b98d76` | KEEP—Critical |
| `app_private.is_member(p_business_id uuid)` | `f35dd22afe66b00c26197180adf2fad6` | KEEP—Critical |
| `app_private.is_signed_in()` | `eb839cd0978a39e2e0601a5a3fa36d37` | KEEP—Critical |
| `app_private.master_business_guard()` | `eb67dd2f6029f3f0fdfe1fe9122ef024` | KEEP—Critical |
| `app_private.master_guard()` | `fd081967cd8c62dbb666b384e30c3318` | KEEP—Critical |
| `app_private.master_lifecycle_guard()` | `42c5f3a889d256f82dcdfaf0d6ebe019` | KEEP—Critical |
| `app_private.master_sync_warehouse_default()` | `bc996c71c73fc05aa0745cb6e3b56e3c` | KEEP—Critical |
| `app_private.master_variant_guard()` | `b61aacbe25af86111aea828ae3131ee9` | KEEP—Critical |
| `app_private.post_command_financial(business_id uuid, operation_id uuid, command text, payload jsonb)` | `c9049d0c19bc51b0aa24ba37e6ef7140` | KEEP—Critical |
| `app_private.post_command_lifecycle(business_id uuid, operation_id uuid, command text, payload jsonb)` | `b7078310606d0a50452f30d6d7d67154` | KEEP—Critical |
| `app_private.post_command_v1(business_id uuid, operation_id uuid, command text, payload jsonb)` | `7d067596e1703c5cc783e20756b6f85c` | KEEP—Critical |
| `app_private.prevent_business_move()` | `85116b43e98cc4db0739311877aee232` | KEEP—Critical |
| `app_private.prevent_membership_move()` | `6f8746ae87cf77b105d68ef10830fe6e` | KEEP—Critical |
| `app_private.report_stock_movements(b uuid)` | `8c418d147c28bd7341ff30133dc172f6` | KEEP—Critical |
| `app_private.require_active_business(b uuid)` | `0f85d2f3310a8f7625895b8ed7dcbb49` | KEEP—Critical |
| `app_private.require_active_command_masters(b uuid, cmd text, p jsonb)` | `afee9e70e98d4e05ce21afc793b17837` | KEEP—Critical |
| `app_private.require_command_access(b uuid, cmd text)` | `20587e3f44700cc4995ac5c368db7e6d` | KEEP—Critical |
| `public.archive_attachment(p_business_id uuid, p_attachment_id uuid)` | `521f1bd414ada1c8b4310dc3976b86e4` | KEEP—Critical |
| `public.cloud_report(p_business_id uuid, p_report text, p_start date, p_end date, p_party_id uuid)` | `6373a598e40187b2af00c1ea0f634f33` | KEEP—Critical |
| `public.create_business(p_name text, p_currency_code text, p_operation_id uuid)` | `9c84a18f49a7eccd722596977d597cdc` | KEEP—Critical |
| `public.create_master(business_id uuid, table_name text, id uuid, fields jsonb)` | `ec3462fd281d25cdf687d6fbeb26d8f0` | KEEP—Critical |
| `public.finalize_attachment(p_business_id uuid, p_attachment_id uuid)` | `c21b999506d0a26ed43628b2e6b136f5` | KEEP—Critical |
| `public.post_command(business_id uuid, operation_id uuid, command text, payload jsonb)` | `6f06088b4b9228f6f8e075fd9c83439f` | KEEP—Critical |
| `public.reconcile_business(p_business_id uuid)` | `00dd448c85d11e08587c354ba20f6daf` | KEEP—Critical |
| `public.register_firebase_identity(p_project_id text, p_subject text, p_user_id uuid)` | `5a5f9bc7dc7051caec6d1eca460a9e9e` | KEEP—Critical |
| `public.reserve_firebase_identity(p_project_id text, p_subject text)` | `84cf9e25a1e03c1ba9ca2da11058929b` | KEEP—Critical |
| `public.resolve_firebase_identity(p_project_id text, p_subject text)` | `3d418786724ec6ca3cfe1aefee803d86` | KEEP—Critical |
| `public.revoke_firebase_identity(p_project_id text, p_subject text)` | `2916d654bea21dbdf2418ebcbd235e81` | OPTIMIZE |
| `public.set_business_archived(p_business_id uuid, p_archived boolean, p_expected_version bigint, p_reason text)` | `8998c4d1e8c7f764e7e7bb31c9863ecb` | KEEP—Critical |
| `public.set_business_member(p_business_id uuid, p_user_id uuid, p_role text, p_active boolean)` | `a2e4de5c47af4b536e8ee5d07b74a791` | KEEP—Critical |
| `public.set_master_archived(p_business_id uuid, p_entity_type text, p_entity_id uuid, p_archived boolean, p_expected_version bigint, p_reason text)` | `929593273c00ed03ba8ccc22eb4f32af` | KEEP—Critical |
| `public.transfer_business_ownership(p_business_id uuid, p_new_owner_id uuid)` | `c2ea3c81c74ab4c210884494d7abadbf` | KEEP—Critical |
| `public.update_master(business_id uuid, table_name text, id uuid, expected_version bigint, patch jsonb)` | `572860863b6646098f622501dbf257eb` | KEEP—Critical |

Indexes, constraints, triggers, policies, grants and dependency edges are individually enumerated in `resource-inventory.json`; retain all. No exact duplicate index candidate was found. Missing strict FK index prefixes are diagnostic opportunities, not approved index additions or deletions.
