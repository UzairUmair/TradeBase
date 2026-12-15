# TradeBase hosted pilot deployment candidate

The candidate targets the existing TradeBase Supabase project. It covers one
new, empty synthetic business and its first billing device. The scope requires
the canonical synthetic account, business, device and initialization operation
IDs, the command list, and a grant expiry of at most seven days. The existing
business shown in the Android screenshot needs a separate history recovery path.

The migration-045 application and SQL source is `0026145`. The UTF-8 SQL
bundle exercised in the isolated atomic upgrade had SHA-256
`890a303140b3602a536a47bcc587c77fc309afb2883cd42922fbef307742185f`.
The bundle wraps migrations 009–012 and 015–045 in a single transaction.
Keep the observed legacy migration ledger and deploy the matching
`firebase-session` function only after the new SQL is effective.

## Evidence and approval

- The read-only catalog comparison found the account and membership facilities
  and the legacy financial routes. The versioned snapshot, receipt, device and
  numbering routes were absent. Finish the exact catalog and permissions
  comparison before selecting the production migration bundle.
- Rehearse preservation of affected identifiers and financial records in the
  disposable upgrade. Review changes to legacy routines and policies before
  production execution. The operator backup schedule is separate.
- The local hosted-order rehearsal applied migrations 001–008 and 013–014 to
  represent the observed base, followed by 009–012 and 015–044. Both the pilot
  grant and session rebind suites passed.
- After scope approval, install the reviewed SQL bundle with the 043 gate
  effective before clients call the new routes. Install 044 and 045 before updating
  the Firebase session Edge Function. Scope attestation and enrollment to the
  named synthetic installation.
- Verify rejection for all unapproved business scopes, then check the approved
  online and offline replay on the installed app. Stop and revoke the synthetic
  grant if authorization, numbering, receipt or financial parity checks fail.

The 10 December recheck found two migration-history entries and zero versioned
public sync routes. Migration 045 restricts initial device registration to a
reviewed canonical account, business, creation operation, installation and
attested Firebase session. Registration activates the exact approved first
device, its scoped grant and numbering authority in a single transaction.
The intake table starts empty. This matters because a device registration
engages the existing legacy-write fence. Confirm the approved Firebase test
identity, exact intake tuple and expiry before inserting a nomination.

The hosted catalog matched the disposable 001–008 and 013–014 reference for
32 application tables, 207 constraints, 76 indexes, 44 application and
TradeBase Storage policies, 42 non-internal triggers, and 65 routine signatures
and effective execution grants for `anon` and `authenticated`. The 65 routine
definitions matched after whitespace normalization, including volatility,
security-definer settings, and routine configuration. An isolated atomic
009–012 and 015–045 upgrade preserved the original fields and row counts
of twelve financial and inventory tables from a committed synthetic fixture
and left the intake, grant and device tables empty. This verifies the
compared schema and synthetic preservation checks.

If deployed, stop on an unexpected authorization, identifier, ledger, stock,
or numbering result. Revoke the pilot grant under its business lock and
close intake to new activations. Preserve device and receipt records and
apply a reviewed forward correction.

See [hosted evidence and pilot scope](HOSTED_SYNTHETIC_PILOT.md) and the
[device recovery acceptance criteria](DEVICE_RECOVERY.md).

## Candidate source digests

The original digests identify repository blob bytes at `bc22564`.
Migration 045 is the additional source in this checkpoint. The migration
order is numeric. Deploy the Edge Function after the SQL stage.

~~~text
9098f63edfe6d869fbfb2ce78b4cb1fcdd22adaa28277eaba844775c4d5b35ca  supabase/migrations/202612050009_private_attachment_gateway.sql
50ae42ed6ea45bc0ec9501bca42d2a9b4a122f3607c06b3d63cf16bfe901b3d3  supabase/migrations/202612050010_restricted_roles.sql
97d0ed9ea689868a5e2fd66140ffeeae0acdf453c788023515e9f16c84865deb  supabase/migrations/202612050011_financial_lifecycle.sql
3c32e9cc3d7a07c9010ee89a45a8000ad3029cea9bb29c5bb251540fb06c53d4  supabase/migrations/202612050012_master_parity_completion.sql
55583bb321f33a725ea38542e100774610d7d5123b100caa7bd2e5e5b0c4fc50  supabase/migrations/202612080015_sync_command_receipts.sql
ca86773527481ba363b9aa6ceeae739ced774d970ed0b332ec16e46549224d0f  supabase/migrations/202612080016_sync_device_feed.sql
48be2249ddd569d9bf1f7038b8be4e1c5473cadc307bd2def9d29e38f14d6678  supabase/migrations/202612080017_supported_session_revocation.sql
bd3d58a04487663ed58f5cfbe86293e6020c40345ffb22c0dded5b974d829ca6  supabase/migrations/202612080018_sync_legacy_write_fence.sql
6df2caa91c7b4c863aa6b3bdf0221fca1becfd27857b6bade671d011f186182c  supabase/migrations/202612080019_financial_document_line_identity.sql
c8b7fb4ebb6eccb5617ebdf3cb9e3ef7c1ae857010bb6f3bb93182ec2a06e2b4  supabase/migrations/202612090020_sync_review_corrections.sql
a7f89c59b164eebc04122dca860aa1c0f28458502bb7193f1b059ece5e3d52c1  supabase/migrations/202612090021_prepared_receipt_compatibility.sql
85195c901e90b8f8dd1873f23d33fa95e62722a24a548ec4f7d0a4866522ed92  supabase/migrations/202612090022_sync_owner_adjustments.sql
7baa2c05809b0e97c5b9658b44d3e446a825d38eedc157c83459a29543b3c01e  supabase/migrations/202612090023_sync_financial_account_creation.sql
153747fe6450aba741d89c063c5f8888c28526f71595983554bf6fdbcc379586  supabase/migrations/202612090024_sync_financial_account_transfers.sql
daa1e52f5421a8b432301414a2ae5dd1cef8c646554415f8d7a128cc740885a4  supabase/migrations/202612090025_sync_inventory_postings.sql
3c31b9daf7d7aaa92f1613d98a3ebe5f255722922ffdb415ee1c5b7fb8c80b19  supabase/migrations/202612090026_sync_opening_balances.sql
877d6b67dc61a839e556bd22c68a2018f62f50f283b29d2b4cdb1be7c8c4e591  supabase/migrations/202612090027_sync_catalog_reference_creation.sql
08ef2c742f08818e021152756b2c499088ff2102e07d25b4edb7d973e96cdb7f  supabase/migrations/202612090028_sync_accounting_periods.sql
aaa0727b3ba4e35d86fb986ab9deebff3f946ab4c3a86c560c33205325948fd6  supabase/migrations/202612090029_sync_party_profile_updates.sql
f31b8a2a33bb133402046bfbb749c5ab4ff3ac9a7dcdef2705fe5c2a94ec57e3  supabase/migrations/202612090030_sync_lookup_updates.sql
f7ed63728190d0be49b714273c144614f60291afaa54174a4da172c117e0c8c9  supabase/migrations/202612090031_sync_catalog_profile_updates.sql
1d7986264078624ffed97d5290cff51df46a8574eda3027177667581728f6249  supabase/migrations/202612090032_sync_party_lifecycle.sql
0c24afd2211f9c53d03004a69c823c0ff981e695fa19209886fc584d4d7a2640  supabase/migrations/202612090033_sync_warehouse_lifecycle.sql
bed667114b2aea0b8b825c8060b0accac3eb881c7080d3c54faf5bdad5ca0f4e  supabase/migrations/202612090034_sync_catalog_lifecycle.sql
6673fc5cc3aa0d445c81ef8aab71ef4cc11f292b982022dd60ba5d7ebc57c524  supabase/migrations/202612090035_sync_business_profile.sql
028344c05371de00eb027f5f635e75eb24d7395e4c2735bec68be077b103477a  supabase/migrations/202612090036_sync_party_category_assignment.sql
4dd77b8cc195cca3efd56c9602f58d0afb121ab23326616ad753b7ad7c49377d  supabase/migrations/202612090037_sync_document_number_reservations.sql
089e6d3348e06a6cb2f56fe7808317fc69156d824c63da8ada7312bde102b80e  supabase/migrations/202612090038_sync_post_reserved_document.sql
d695b315992258a2a40fb8daf0af58ccce8c1705d239124db201e1e98e1cb20f  supabase/migrations/202612090039_sync_document_numbering_api.sql
33091a8cd581d1003e93c2d1c8dabfb0a9b2481a73442cd13bfcdee0df7ae506  supabase/migrations/202612090040_sync_document_preferences.sql
bc087f2b846e203219f160885af6b56375766b2394cb0adc9fa86e54ba6f25e6  supabase/migrations/202612090041_sync_accounting_period_history.sql
c9720313f6cbd942a1d78eab57eb2d27490f9334df18ca083e054b1d4d7a3f48  supabase/migrations/202612090042_sync_document_preference_revisions.sql
32311079117ff52af2e7d2a62b8777ef0191ae178fd6f4a9d28c0de51adeca64  supabase/migrations/202612100043_sync_financial_pilot_gate.sql
e70be5b20dea1d779d59b8aa2e513a329b378d4cdfa501c350b3eab8957f2c77  supabase/migrations/202612100044_sync_pilot_session_rebind.sql
f4a4416ce43e86dcf4a846cb406a7ee3f7be7414277317f5ccfbb10fbc2f5d70  supabase/migrations/202612100045_sync_pilot_enrollment_status.sql
63c0fdd270fe4701d1bb5998e8d1f657fd030d1f552f1ba134613cc8c48ec01e  supabase/functions/firebase-session/bridge.ts
082626ec1a9a96672ccd0a3ce4dcfeccc631fcede668b3f2bd23cd1fcfcaae97  supabase/functions/firebase-session/index.ts
b3e6cd27048f7e6a1e20037e6877b34acabfbde530fade311d3932f22c8c76d0  supabase/functions/firebase-session/revocation.ts
~~~
