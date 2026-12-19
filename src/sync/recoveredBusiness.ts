import { cloudAuth } from '@/cloud/runtime';
import { assertAccountScope, inReadTransaction, inWriteTransaction, requireAccountScope, type DatabaseTransaction } from '@/database/client';
import { newUuid } from '@/database/ids';
import { assertAccountAccess, captureAccountAccess } from '@/services/accountAccessEpoch';
import { useAccountSessionStore } from '@/stores/accountSessionStore';
import { createDownloadStore, recoveryStageSuffix, decimalCursor, DownloadIntegrityError, MAX_DOWNLOAD_PAGE_BYTES, type RecoveryManifest } from './download';
import { readReceipt } from './productionDelivery';
import { publishRecoveredWorkspace } from './recoveredWorkspace';
import { SyncFailure } from './types';
import { applyCloudSnapshotPage } from './snapshotRecovery';
import { bounded } from './worker';
import { assertRecoveredProjectionReady } from './recoveryReadiness';
import { writeRecoveredIdentities } from './recoveredIdentities';
import { canonicalJson } from './canonical';

type PublishedScope = Parameters<typeof assertRecoveredProjectionReady>[1];

export const recoveredSections = ['customers', 'catalog_items', 'financial_documents', 'purchases', 'payments', 'stock_balances', 'returns', 'corrections'] as const;
export type RecoveredSection = typeof recoveredSections[number];
type RecoveredRow = { id: string; label: string; detail: string | null; amount: number | null; quantityMilli?: number; cancelled?: 0 | 1 };
const historyViews = {
  customers: { table: 'customers', kind: null, label: '$.name', detail: '$.phone', amount: '$.unused' },
  catalog_items: { table: 'catalog_items', kind: null, label: '$.name', detail: '$.sku', amount: '$.retail_price_minor' },
  financial_documents: { table: 'financial_documents', kind: 'invoice', label: '$.document_number', detail: '$.transaction_date', amount: '$.total_minor' },
  purchases: { table: 'financial_documents', kind: 'purchase', label: '$.document_number', detail: '$.transaction_date', amount: '$.total_minor' },
  payments: { table: 'payments', kind: null, label: '$.document_number', detail: '$.transaction_date', amount: '$.amount_minor' },
  returns: { table: 'financial_documents', kind: ['sales_return', 'purchase_return'], label: '$.document_number', detail: '$.transaction_date', amount: '$.total_minor' },
  corrections: { table: 'financial_corrections', kind: null, label: '$.reason', detail: '$.created_at', amount: '$.unused' },
} satisfies Record<Exclude<RecoveredSection, 'stock_balances'>, { table: string; kind: string | string[] | null; label: string; detail: string; amount: string }>;
const PAGE_SIZE = 50;
const active = new Map<string, Promise<void>>();

// Recovery readers are tied to the authenticated session. Reuse an interrupted
// request and respect the server's two live snapshots per reader.
type Reader = { sessionRevision: number; registrationId: string; requestId?: string; expiresAt?: number; live: number[] };
const readers = new Map<string,Reader>();

function recoveryAccess(businessId: string, allowLocal = false) {
  const epoch = captureAccountAccess();
  const account = requireAccountScope();
  const check = () => {
    assertAccountAccess(epoch);
    assertAccountScope(account);
    const { user, businesses } = useAccountSessionStore.getState();
    if (user?.id !== account.userId || !businesses.some(b => b.id === businessId && !b.archivedAt && (allowLocal || !b.localAvailable))) {
      throw new DownloadIntegrityError('recovery_membership_unavailable');
    }
  };
  check();
  return { check, account, epoch, params: [account.projectUrl, account.userId, businessId] as const };
}

async function cached(access: ReturnType<typeof recoveryAccess>) {
  return inReadTransaction(async tx => {
    access.check();
    const row = await tx.getFirstAsync<{ manifest_json: string }>(`SELECT manifest_json FROM sync_recovery_state
      WHERE project_url=? AND account_id=? AND business_id=?`, ...access.params);
    const manifest = row ? JSON.parse(row.manifest_json) as RecoveryManifest : undefined;
    return manifest?.download?.complete && manifest.snapshot?.ordinal === manifest.snapshot?.rowCount ? manifest.download : null;
  });
}

async function publishAvailableWorkspace(access: ReturnType<typeof recoveryAccess>, businessId: string) {
  const download = await cached(access);
  if (!download) return;
  let result;
  try {
    result = await publishRecoveredWorkspace({
      projectUrl: access.account.projectUrl, accountId: access.account.userId, businessId,
      deviceId: download.deviceId, generation: download.generation,
    }, access.check);
  } catch (error) {
    // Older or incomplete snapshots still support history. Projection and
    // identity validation use one transaction, so failures publish no business.
    if (error instanceof DownloadIntegrityError || (error instanceof SyncFailure && error.code === 'integrity')) return;
    throw error;
  }
  if (!result.projected) return;
  access.check();
  useAccountSessionStore.setState(state => ({
    businesses: state.businesses.map(business => business.id === businessId ? { ...business, localAvailable: true } : business),
  }));
}

/** Download confirmed history and publish a normal read workspace when the
 * complete financial snapshot passes the stricter transactional checks. */
export function recoverCloudBusiness(businessId: string, refresh = false): Promise<void> {
  return downloadRecovery(businessId, refresh);
}

export async function refreshPublishedRecovery(previous: PublishedScope, signal: AbortSignal) {
  return downloadRecovery(previous.businessId, true, { previous, signal });
}

async function verifyRefreshSource(tx: DatabaseTransaction, previous: PublishedScope) {
  const { projectUrl, accountId, businessId, snapshotId } = previous;
  const marker = await tx.getFirstAsync(`SELECT 1 FROM sync_recovery_state r
    WHERE r.project_url=? AND r.account_id=? AND r.business_id=? AND r.snapshot_id=?
      AND json_extract(r.manifest_json,'$.publishedSnapshotId')=r.snapshot_id
      AND NOT EXISTS (SELECT 1 FROM sync_billing_activation WHERE business_id=r.business_id)`,
  projectUrl, accountId, businessId, snapshotId);
  if (!marker) throw new DownloadIntegrityError('recovery_refresh_unavailable');
  await assertRecoveredProjectionReady(tx, previous);
}

function downloadRecovery(businessId: string, refresh: boolean, published?: { previous: PublishedScope; signal: AbortSignal }): Promise<void> {
  const access = recoveryAccess(businessId, Boolean(published));
  const key = `${access.epoch}:${businessId}${published ? ':billing' : ''}`;
  const running = active.get(key);
  if (running) return running;
  const recovery = (async () => {
    if (published) await inReadTransaction(async tx => {
      access.check();
      if (published.signal.aborted) throw new SyncFailure('network');
      await verifyRefreshSource(tx, published.previous);
    });
    if (!refresh && await cached(access)) {
      await publishAvailableWorkspace(access, businessId);
      return;
    }
    const account = cloudAuth.captureAccount();
    const check = () => {
      access.check();
      if (published?.signal.aborted) throw new SyncFailure('network');
      cloudAuth.assertAccount(account);
    };
    // The server binds recovery readers to the exchanged session. A token
    // refresh can rotate that session without changing the signed-in account.
    const sessionRevision = await cloudAuth.preparePilotSession(account);
    check();
    const readerKey = JSON.stringify([key, account.userId, account.url, account.revision]);
    const previous = readers.get(readerKey);
    const reader = previous?.sessionRevision === sessionRevision ? previous : {
      sessionRevision, registrationId: newUuid(), live: [],
    };
    readers.set(readerKey, reader);
    reader.live = reader.live.filter(expiry=>expiry>Date.now());
    if (reader.live.length >= 2) throw new DownloadIntegrityError('refresh_cooldown');
    if (reader.expiresAt && reader.expiresAt <= Date.now()) reader.requestId = undefined;
    const stage = [account.url + recoveryStageSuffix, account.userId, businessId] as const;
    const tables = ['sync_server_records', 'sync_download_checkpoints', 'sync_recovery_state'];
    const staged = await inReadTransaction(async tx => {
      check();
      const row = await tx.getFirstAsync<{ manifest_json: string }>(`SELECT manifest_json FROM sync_recovery_state
        WHERE project_url=? AND account_id=? AND business_id=?`, ...stage);
      return row ? JSON.parse(row.manifest_json) as RecoveryManifest : undefined;
    });
    const savedRequest = staged?.snapshotRequest;
    // If memory was lost, rediscover the reader through the authenticated
    // endpoint before trusting a saved cursor. A rotated session starts fresh.
    const candidate = staged?.snapshot && savedRequest && Date.parse(staged.snapshot.expiresAt) > Date.now() &&
      (reader.requestId === savedRequest.id || !previous) ? staged.snapshot : undefined;
    const sameSessionSnapshot = candidate && reader.requestId === savedRequest?.id ? candidate : undefined;
    const registrationId = reader.registrationId;
    const requestId = reader.requestId ?? (candidate ? savedRequest?.id : undefined) ?? newUuid();
    reader.requestId = requestId;
    let limit = PAGE_SIZE;
    async function fetchPage(snapshotId: string | null, cursor: string): Promise<Record<string, unknown>> {
      return bounded(published?.signal ?? new AbortController().signal, 25_000, async signal => {
        for (;;) {
          check();
          const response = await cloudAuth.requestRecoverySnapshot(account, { businessId, registrationId, requestId, snapshotId, cursor, limit }, signal, sessionRevision);
          check();
          if (response.ok && response.headers.get('content-type')?.startsWith('application/json')) {
            const page = await readReceipt(response.body, signal, check, MAX_DOWNLOAD_PAGE_BYTES);
            if (page && typeof page === 'object' && !Array.isArray(page)) return page as Record<string, unknown>;
          }
          await response.body?.cancel().catch(() => undefined);
          if (response.status !== 413 || limit === 1) throw new DownloadIntegrityError('cloud_recovery_unavailable');
          limit = Math.max(1, Math.floor(limit / 2));
        }
      });
    }
    const first = sameSessionSnapshot ? undefined : await fetchPage(null, '0');
    const saved = sameSessionSnapshot ?? (candidate && first &&
      first.accountId === account.userId && first.businessId === businessId &&
      first.deviceId === savedRequest?.deviceId && first.deviceGeneration === String(savedRequest?.generation) &&
      first.snapshotId === candidate.id && first.frontier === candidate.frontier &&
      first.rowCount === candidate.rowCount && first.expiresAt === candidate.expiresAt ? candidate : undefined);
    const deviceId = saved ? staged?.snapshotRequest?.deviceId : first?.deviceId;
    const generation = saved ? staged?.snapshotRequest?.generation : Number(decimalCursor(first?.deviceGeneration));
    if (account.url !== access.account.projectUrl || typeof deviceId !== 'string' ||
      generation === undefined || !Number.isSafeInteger(generation) || generation < 1 ||
      (first && (first.accountId !== account.userId || first.businessId !== businessId))) {
      throw new DownloadIntegrityError('recovery_scope_mismatch');
    }
    const scope = { projectUrl: account.url, accountId: account.userId, businessId, deviceId, generation };
    reader.expiresAt = Date.parse(saved?.expiresAt ?? String(first?.expiresAt));
    if (!saved) {
      await inWriteTransaction(async tx => {
        check();
        if (!published && await tx.getFirstAsync('SELECT id FROM businesses WHERE id=?', businessId)) throw new DownloadIntegrityError('existing_local_business_requires_reconciliation');
        for (const table of tables) {
          await tx.runAsync(`DELETE FROM ${table} WHERE project_url=? AND account_id=? AND business_id=?`, ...stage);
        }
        check();
      });
    }
    const store = createDownloadStore(scope, check, true);
    let initialPage = saved ? undefined : first;
    for (;;) {
      const progress = await store.prepareSnapshotRequest(() => requestId);
      if (progress.complete) break;
      const page = initialPage ?? await fetchPage(progress.snapshotId, progress.afterOrdinal);
      initialPage = undefined;
      const result = await applyCloudSnapshotPage(store, scope, progress, page);
      if (!result.hasMore) break;
    }
    // Keep the previous offline copy visible until every page has passed validation.
    await inWriteTransaction(async tx => {
      check();
      if (!published && await tx.getFirstAsync('SELECT id FROM businesses WHERE id=?', businessId)) throw new DownloadIntegrityError('existing_local_business_requires_reconciliation');
      const sql = 'SELECT cursor FROM sync_download_checkpoints WHERE project_url=? AND account_id=? AND business_id=?';
      const old = await tx.getFirstAsync<{cursor:string}>(sql,...access.params);
      const next = await tx.getFirstAsync<{cursor:string}>(sql,...stage);
      const ready = await tx.getFirstAsync<{manifest_json:string}>('SELECT manifest_json FROM sync_recovery_state WHERE project_url=? AND account_id=? AND business_id=?',...stage);
      const manifest: RecoveryManifest = ready ? JSON.parse(ready.manifest_json) : {};
      if (manifest.snapshotRequest?.id !== requestId || !manifest.download?.complete || !manifest.snapshot || manifest.snapshot.ordinal !== manifest.snapshot.rowCount) throw new DownloadIntegrityError('snapshot_request_changed');
      if (!next || BigInt(decimalCursor(next.cursor)) < BigInt(decimalCursor(old?.cursor ?? '0'))) throw new DownloadIntegrityError('snapshot_frontier_regression');
      if (published) {
        await verifyRefreshSource(tx, published.previous);
        const records = `SELECT table_name,record_key,revision,row_json FROM sync_server_records
          WHERE project_url=? AND account_id=? AND business_id=?`;
        const different = `SELECT 1 FROM (${records} EXCEPT ${records}) LIMIT 1`;
        if (next.cursor !== published.previous.frontier || generation !== published.previous.generation ||
          published.previous.accountId !== account.userId || published.previous.projectUrl !== account.url ||
          await tx.getFirstAsync(different, ...stage, ...access.params) ||
          await tx.getFirstAsync(different, ...access.params, ...stage)) {
          throw new DownloadIntegrityError('recovery_cloud_records_changed');
        }
        const previousState = await tx.getFirstAsync<{ manifest_json: string }>(
          'SELECT manifest_json FROM sync_recovery_state WHERE project_url=? AND account_id=? AND business_id=?', ...access.params);
        if (!previousState) throw new DownloadIntegrityError('recovery_refresh_unavailable');
        manifest.projection = (JSON.parse(previousState.manifest_json) as RecoveryManifest).projection;
        manifest.publishedSnapshotId = manifest.snapshot.id;
      }
      for (const table of tables) {
        await tx.runAsync('DELETE FROM '+table+' WHERE project_url=? AND account_id=? AND business_id=?',...access.params);
        await tx.runAsync('UPDATE '+table+' SET project_url=? WHERE project_url=? AND account_id=? AND business_id=?',account.url,...stage);
      }
      if (published) {
        await tx.runAsync(`UPDATE sync_recovery_state SET state='verifying',manifest_json=?
          WHERE project_url=? AND account_id=? AND business_id=?`, canonicalJson(manifest), ...access.params);
        await tx.runAsync('DELETE FROM sync_recovered_identities WHERE project_url=? AND account_id=? AND business_id=?', ...access.params);
        await writeRecoveredIdentities(tx, scope);
        await assertRecoveredProjectionReady(tx, { ...scope, snapshotId: manifest.snapshot.id, frontier: next.cursor });
      }
      check();
    });
    reader.live.push(reader.expiresAt);
    reader.requestId = undefined;
    reader.expiresAt = undefined;
    if (!published) await publishAvailableWorkspace(access, businessId);
  })().finally(() => active.delete(key));
  active.set(key, recovery);
  return recovery;
}

export async function readRecoveredBusiness(businessId: string, section: RecoveredSection, after = '') {
  const access = recoveryAccess(businessId, true);
  if (!await cached(access)) return null;
  return inReadTransaction(async tx => {
    access.check();
    const view = section === 'stock_balances' ? null : historyViews[section];
    const kind = view?.kind;
    const firstKind = typeof kind === 'string' ? kind : kind?.[0] ?? null;
    const secondKind = Array.isArray(kind) ? kind[1] : null;
    const items = view ? await tx.getAllAsync<RecoveredRow>(`
      SELECT json_extract(s.row_json,'$.id') AS id,
        json_extract(s.row_json,?) AS label, json_extract(s.row_json,?) AS detail,
        json_extract(s.row_json,?) AS amount,
        (?='invoice' AND EXISTS (SELECT 1 FROM sync_server_records c
          WHERE c.project_url=s.project_url AND c.account_id=s.account_id AND c.business_id=s.business_id
          AND c.table_name='financial_corrections' AND json_extract(c.row_json,'$.original_type')='invoice'
          AND json_extract(c.row_json,'$.original_id')=json_extract(s.row_json,'$.id'))) AS cancelled
      FROM sync_server_records s
      WHERE s.project_url=? AND s.account_id=? AND s.business_id=? AND s.table_name=?
        AND json_extract(s.row_json,'$.id') > ? AND json_extract(s.row_json,'$.archived_at') IS NULL
        AND (? IS NULL OR json_extract(s.row_json,'$.kind') IN (?,?))
      ORDER BY id LIMIT ?`, view.label, view.detail, view.amount, firstKind, ...access.params, view.table, after,
    firstKind, firstKind, secondKind, PAGE_SIZE + 1)
      : await tx.getAllAsync<RecoveredRow>(`
      SELECT s.record_key AS id, json_extract(c.row_json,'$.name') AS label,
        json_extract(w.row_json,'$.name') AS detail, json_extract(s.row_json,'$.inventory_value_minor') AS amount,
        json_extract(s.row_json,'$.quantity_milli') AS quantityMilli
      FROM sync_server_records s
      LEFT JOIN sync_server_records c ON c.project_url=s.project_url AND c.account_id=s.account_id AND c.business_id=s.business_id
        AND c.table_name='catalog_items' AND c.record_key=json_object('id',json_extract(s.row_json,'$.catalog_item_id'))
      LEFT JOIN sync_server_records w ON w.project_url=s.project_url AND w.account_id=s.account_id AND w.business_id=s.business_id
        AND w.table_name='warehouses' AND w.record_key=json_object('id',json_extract(s.row_json,'$.warehouse_id'))
      WHERE s.project_url=? AND s.account_id=? AND s.business_id=? AND s.table_name='stock_balances' AND s.record_key>? AND s.row_json IS NOT NULL
      ORDER BY s.record_key LIMIT ?`, ...access.params, after, PAGE_SIZE + 1);
    access.check();
    if (items.some(row => typeof row.id !== 'string' || typeof row.label !== 'string' ||
      (section === 'stock_balances' && (typeof row.detail !== 'string' || !Number.isSafeInteger(row.quantityMilli))))) throw new DownloadIntegrityError('invalid_recovered_record');
    return { rows: items.slice(0, PAGE_SIZE), next: items.length > PAGE_SIZE ? items[PAGE_SIZE - 1]!.id : null };
  });
}

/** Projects a single confirmed invoice without creating a writable workspace. */
export async function readRecoveredInvoice(businessId: string, invoiceId: string, language: 'en' | 'ur', formatDate: (iso: string) => string): Promise<import('@/services/invoicePresentation').InvoicePrintModel> {
  const access = recoveryAccess(businessId, true);
  if (!await cached(access)) throw new DownloadIntegrityError('cloud_recovery_unavailable');
  return inReadTransaction(async tx => {
    access.check();
    const record = async (table: string, id: string) => tx.getFirstAsync<{ row_json: string }>(
      `SELECT row_json FROM sync_server_records WHERE project_url=? AND account_id=? AND business_id=? AND table_name=? AND record_key=json_object('id',?)`, ...access.params, table, id);
    const linked = async (table: string, field: string) => tx.getAllAsync<{ row_json: string }>(
      'SELECT row_json FROM sync_server_records WHERE project_url=? AND account_id=? AND business_id=? AND table_name=? AND json_extract(row_json,?)=? ORDER BY record_key',
      ...access.params, table, '$.' + field, invoiceId);
    const document = await record('financial_documents', invoiceId);
    const row = document ? JSON.parse(document.row_json) : null;
    if (!row || row.kind !== 'invoice' || row.archived_at) throw new DownloadIntegrityError('invalid_recovered_record');
    const [lines, corrections, allocations, related] = await Promise.all([
      linked('financial_document_items', 'document_id'), linked('financial_corrections', 'original_id'),
      linked('payment_allocations', 'document_id'), linked('financial_documents', 'original_id'),
    ]);
    if (!lines.length) throw new DownloadIntegrityError('invalid_recovered_record');
    const string = (value: unknown) => typeof value === 'string' ? value : '';
    const minor = (value: unknown) => {
      if (typeof value !== 'number' || !Number.isSafeInteger(value)) throw new DownloadIntegrityError('invalid_recovered_record');
      return value;
    };
    const details = (...values: unknown[]) => values.map(string).filter(Boolean).join('\n');
    const business = row.business_snapshot;
    const party = row.party_snapshot;
    const profile = business?.profile;
    const membership = useAccountSessionStore.getState().businesses.find(item => item.id === businessId);
    const currency = string(row.currency_code || business?.currency_code || membership?.currencyCode);
    const cancelled = row.state === 'corrected' || corrections.some(({ row_json }) => {
      const correction = JSON.parse(row_json);
      return correction.original_type === 'invoice' && correction.correction_type === 'cancellation';
    });
    const total = minor(row.total_minor);
    let paid = 0;
    let verifiedBalance = !cancelled && !related.length;
    if (verifiedBalance) {
      for (const { row_json } of allocations) {
        const allocation = JSON.parse(row_json);
        const entry = await record('payments', string(allocation.payment_id));
        if (!entry) { verifiedBalance = false; break; }
        const payment = JSON.parse(entry.row_json);
        if (payment.state === 'reversed' || payment.state === 'corrected') continue;
        if (!['receipt', 'advance_application'].includes(payment.kind)) { verifiedBalance = false; break; }
        paid += minor(allocation.amount_minor);
      }
    }
    const due = string(row.due_date);
    access.check();
    return {
      business: string(business?.name || membership?.name),
      businessDetails: details(profile?.address ?? business?.address, profile?.city ?? business?.city,
        profile?.phone ?? business?.phone, profile?.email ?? business?.email, profile?.ntn, profile?.strn),
      customer: string(party?.name) || (row.party_id ? (language === 'ur' ? 'گاہک' : 'Customer') : (language === 'ur' ? 'نقد گاہک' : 'Walk-in customer')),
      customerDetails: details(party?.address, party?.phone, party?.email),
      number: string(row.document_number), issued: formatDate(string(row.transaction_date)), due: due ? formatDate(due) : undefined,
      notes: string(row.notes), terms: string(row.terms), currency,
      status: cancelled ? 'cancelled' : verifiedBalance ? paid >= total ? 'paid' : paid > 0 ? 'partial' : 'unpaid' : undefined,
      lines: lines.map(({ row_json }) => {
        const line = JSON.parse(row_json);
        const name = string(line.catalog_snapshot?.name);
        if (!name) throw new DownloadIntegrityError('invalid_recovered_record');
        return { name, unit: string(line.catalog_snapshot?.unit?.short_name), quantity: minor(line.quantity_milli) / 1000, price: minor(line.unit_price_minor) / 100, amount: minor(line.total_minor) / 100 };
      }),
      subtotal: minor(row.gross_minor) / 100,
      discount: (minor(row.item_discount_minor) + minor(row.document_discount_minor)) / 100,
      tax: minor(row.tax_minor) / 100,
      charges: (minor(row.shipping_minor) + minor(row.charges_minor)) / 100, total: total / 100,
      ...(verifiedBalance ? { paid: paid / 100, balance: Math.max(0, total - paid) / 100 } : {}),
      language, brand: true,
    };
  });
}
