import { getAccountScope, inReadTransaction, inWriteTransaction, type Database } from '@/database/client';
import { AttachmentTransfers } from '@/cloud/attachments/transfer';
import { createTransferStore } from '@/cloud/attachments/store';
import { createTransferFiles } from '@/cloud/attachments/files';
import { metadata, objectPath, TransferError, type AttachmentMetadata, type AuthorizedRequest, type EntityType, type TransferFiles } from '@/cloud/attachments/types';
import { readAttachmentBytes, storeAttachmentBytes } from '@/services/attachmentStorage';
import { ATTACHMENT_ENTITIES, MAX_ATTACHMENT_COUNT, MAX_ATTACHMENT_TOTAL_BYTES, verifyAttachment, type AttachmentRecord } from '@/services/attachmentValidation';
import type { SyncScope } from './types';
import { markCommandChanged } from './events';

export interface AttachmentIntent {
  project_url: string; account_id: string; business_id: string; attachment_id: string;
  direction: 'upload' | 'download'; source_key: string | null; expected_sha256: string; size_bytes: number;
  local_metadata_json: string; remote_metadata_json: string | null;
  status: 'pending' | 'transferring' | 'retry_scheduled' | 'authorization_required' | 'requires_review' | 'confirmed' | 'archived';
  attempt_count: number; next_retry_at: number; failure: 'permission' | 'integrity' | 'transfer' | null;
}
export interface AcceptedAttachmentScope {
  businessId: string;
  cloudBusinessId: string;
  device?: { id: string; generation: number };
}
export interface AttachmentSyncPolicy {
  /** Absent/false means disabled, including a hosted gateway without acceptance evidence. */
  attachmentsAccepted: boolean;
  uploadsAccepted?: boolean;
  /** Recheck opt-in, account generation, gateway acceptance and device entitlement. */
  assertCurrent(): void;
  /** Only explicitly accepted attachment scopes with current business authorization. */
  eligibleScopes(): Promise<readonly AcceptedAttachmentScope[]>;
  /** Return acknowledged cloud entity identity, or null while its parent is pending. Never guess IDs. */
  resolveEntity(row: AttachmentRecord, scope: AcceptedAttachmentScope): Promise<{ entityType: EntityType; entityId: string } | null>;
  network(): Promise<{ online: boolean; wifi: boolean }>;
  wifiOnlyAboveBytes?: number;
}

export const localAttachmentJson = (row: AttachmentRecord) => JSON.stringify({ id: row.id, business_id: row.business_id, entity_type: row.entity_type,
  entity_id: row.entity_id, name: row.name, mime_type: row.mime_type, size_bytes: row.size_bytes, sha256: row.sha256,
  storage_key: row.storage_key, created_at: row.created_at, archived_at: null });

/** Call in the transaction that claims a download or inserts a local attachment.
 * An attempted download may already have persisted bytes, even after interruption.
 * Count its reservation until ordinary attachment metadata represents those bytes. */
export async function fitsAttachmentQuota(tx: Database, id: string, hash: string, size: number): Promise<boolean> {
  const usage = await tx.getFirstAsync<{ records: number; bytes: number }>(`WITH proposed(id,hash,size) AS (
    SELECT id,storage_key,size_bytes FROM attachments
    UNION ALL SELECT attachment_id,expected_sha256,size_bytes FROM attachment_sync_intents
      WHERE direction='download' AND attempt_count>0
    UNION ALL SELECT ?,?,?
  ) SELECT (SELECT COUNT(DISTINCT id) FROM proposed) AS records,
      (SELECT SUM(content_size) FROM (SELECT MAX(size) AS content_size FROM proposed GROUP BY hash)) AS bytes`, id, hash, size);
  return !!usage && usage.records <= MAX_ATTACHMENT_COUNT && usage.bytes <= MAX_ATTACHMENT_TOTAL_BYTES;
}

/** Called inside addAttachment's transaction. Records intent, never starts networking or adopts historical files. */
export async function captureAttachmentUpload(tx: Database, row: AttachmentRecord): Promise<void> {
  const account = getAccountScope();
  if (!account) return; // Legacy test DBs have no verified owner; never bind them to an account later.
  await tx.runAsync(`INSERT INTO attachment_sync_intents(project_url,account_id,business_id,attachment_id,direction,source_key,
    expected_sha256,size_bytes,local_metadata_json,created_at,updated_at) VALUES (?,?,?,?,'upload',?,?,?,?,?,?)`,
  account.projectUrl, account.userId, row.business_id, row.id, row.storage_key, row.sha256, row.size_bytes, localAttachmentJson(row), row.created_at, row.created_at);
  markCommandChanged(tx);
}

// The existing byte adapter also serializes manual transfers. Serialize automatic selection and retry bookkeeping too.
let automaticTail: Promise<unknown> = Promise.resolve();

/** Explicit construction plus scheduler run() is required. Importing/capturing intent cannot activate transfers. */
export class AutomaticAttachmentSync {
  private stopped = false;
  private readonly controller = new AbortController();
  private flight: Promise<number | null> | null = null;
  private readonly scope: SyncScope;
  private readonly generation = getAccountScope()?.generation;
  constructor(private options: {
    scope: SyncScope; request: AuthorizedRequest; policy: AttachmentSyncPolicy;
    files?: TransferFiles;
    storage?: { read(key: string): Promise<Uint8Array>; store(key: string, bytes: Uint8Array): Promise<void> };
    now?: () => number; random?: () => number; maxTransfers?: number; timeoutMs?: number;
  }) { this.scope = { ...options.scope }; }

  private check() {
    const current = getAccountScope();
    if (this.stopped || this.options.policy.attachmentsAccepted !== true || !current || current.generation !== this.generation || current.userId !== this.scope.accountId || current.projectUrl !== this.scope.projectUrl) throw new TransferError('permission');
    this.options.policy.assertCurrent(); this.options.request.assertCurrent();
  }
  private async scopes() {
    this.check(); const scopes = await this.options.policy.eligibleScopes(); this.check(); return scopes;
  }
  private async grant(businessId: string, cloudBusinessId?: string) {
    const grant = (await this.scopes()).find(scope => scope.businessId === businessId && (!cloudBusinessId || scope.cloudBusinessId === cloudBusinessId));
    if (!grant) throw new TransferError('permission');
    return grant;
  }
  private transaction<T>(work: (tx: Database) => Promise<T>) {
    this.check();
    return inWriteTransaction(async tx => { this.check(); const result = await work(tx); this.check(); return result; });
  }
  stop() { this.stopped = true; this.controller.abort(); }

  /** Settle even when a transport ignores abort, including stalled body readers. */
  private async network<T>(work: (signal: AbortSignal) => Promise<T>): Promise<T> {
    this.check();
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const cancel = () => controller.abort();
    let rejectAbort: () => void = () => {};
    try {
      return await Promise.race([
        new Promise<never>((_, reject) => {
          rejectAbort = () => reject(new TransferError('transfer'));
          controller.signal.addEventListener('abort', rejectAbort, { once: true });
          this.controller.signal.addEventListener('abort', cancel, { once: true });
          timer = setTimeout(cancel, Math.min(25_000, Math.max(1, this.options.timeoutMs ?? 25_000)));
          if (this.controller.signal.aborted) cancel();
        }),
        Promise.resolve().then(() => {
          this.check();
          if (controller.signal.aborted) throw new TransferError('transfer');
          return work(controller.signal);
        }),
      ]);
    } finally {
      if (timer !== undefined) clearTimeout(timer);
      this.controller.signal.removeEventListener('abort', cancel);
      controller.signal.removeEventListener('abort', rejectAbort);
    }
  }

  /** Explicit feed enrollment only: callers supply verified metadata and a matching local target. */
  async enqueueDownload(businessId: string, input: AttachmentMetadata, target: AttachmentRecord): Promise<void> {
    const remote = metadata(input); objectPath(remote);
    const grant = await this.grant(businessId, remote.business_id);
    if (target.business_id !== businessId || target.id !== remote.id || target.sha256 !== remote.expected_sha256 || target.storage_key !== target.sha256 ||
      target.size_bytes !== remote.size_bytes || target.mime_type !== remote.mime_type || target.name !== remote.name || target.archived_at) throw new TransferError('integrity');
    const entity = await this.options.policy.resolveEntity(target, grant); this.check();
    if (!entity || entity.entityType !== remote.entity_type || entity.entityId !== remote.entity_id) throw new TransferError('integrity');
    const now = new Date(this.options.now?.() ?? Date.now()).toISOString();
    await this.transaction(async tx => {
      await this.assertEntity(tx, target);
      const old = await tx.getFirstAsync<AttachmentIntent>('SELECT * FROM attachment_sync_intents WHERE project_url=? AND account_id=? AND attachment_id=?', this.scope.projectUrl, this.scope.accountId, remote.id);
      if (old) {
        if (old.business_id !== businessId || old.direction !== 'download' || old.local_metadata_json !== localAttachmentJson(target) || old.remote_metadata_json !== JSON.stringify(remote)) throw new TransferError('integrity');
        return;
      }
      await tx.runAsync(`INSERT INTO attachment_sync_intents(project_url,account_id,business_id,attachment_id,direction,expected_sha256,size_bytes,
        local_metadata_json,remote_metadata_json,created_at,updated_at) VALUES (?,?,?,?,'download',?,?,?,?,?,?)`,
      this.scope.projectUrl, this.scope.accountId, businessId, remote.id, remote.expected_sha256, remote.size_bytes, localAttachmentJson(target), JSON.stringify(remote), now, now);
      markCommandChanged(tx);
    });
  }

  /** Integrity/permission failures need deliberate reauthorization or correction; network failures retry automatically. */
  async retry(businessId: string, attachmentId: string): Promise<void> {
    await this.grant(businessId);
    await this.transaction(async tx => {
      const result = await tx.runAsync(`UPDATE attachment_sync_intents SET status='pending',failure=NULL,next_retry_at=0
      WHERE project_url=? AND account_id=? AND business_id=? AND attachment_id=? AND status IN ('authorization_required','requires_review','retry_scheduled')`,
      this.scope.projectUrl, this.scope.accountId, businessId, attachmentId);
      if (result.changes) markCommandChanged(tx);
    });
  }

  /** Next runnable batch/backoff delay, or null when a new external event is needed. */
  run(): Promise<number | null> {
    if (this.options.policy.attachmentsAccepted !== true || this.stopped) return Promise.resolve(null);
    if (this.flight) return this.flight;
    const next = automaticTail.then(() => this.drain()); automaticTail = next.catch(() => undefined); this.flight = next;
    void next.finally(() => { if (this.flight === next) this.flight = null; }).catch(() => undefined);
    return next;
  }
  private async drain() {
    const grants = await this.scopes();
    if (!grants.length) return null;
    const network = await this.options.policy.network(); this.check();
    if (!network.online) return null;
    const now = this.options.now?.() ?? Date.now();
    const rows = await inReadTransaction(tx => { this.check(); return tx.getAllAsync<AttachmentIntent>(`SELECT * FROM attachment_sync_intents
      WHERE project_url=? AND account_id=? AND status IN ('pending','transferring','retry_scheduled') ORDER BY created_at,attachment_id`,
    this.scope.projectUrl, this.scope.accountId); });
    let count = 0;
    let nextAt: number | null = null;
    const schedule = (at: number) => { nextAt = nextAt === null ? at : Math.min(nextAt, at); };
    for (const row of rows) {
      this.check();
      if ((row.direction === 'upload' && this.options.policy.uploadsAccepted === false) ||
        !grants.some(grant => grant.businessId === row.business_id)) continue;
      if (row.direction === 'upload' && this.options.policy.uploadsAccepted === true &&
        !grants.some(grant => grant.businessId === row.business_id && grant.device)) continue;
      const threshold = this.options.policy.wifiOnlyAboveBytes;
      if (!network.wifi && threshold !== undefined && row.size_bytes >= Math.max(0, threshold)) continue;
      if (row.next_retry_at > now) { schedule(row.next_retry_at); continue; }
      if (count >= Math.min(20, Math.max(1, this.options.maxTransfers ?? 4))) { schedule(now); break; }
      try {
        const target = JSON.parse(row.local_metadata_json) as AttachmentRecord;
        const grant = await this.grant(row.business_id);
        if (row.direction === 'upload') {
          const source = await inReadTransaction(tx => tx.getFirstAsync<AttachmentRecord>('SELECT * FROM attachments WHERE business_id=? AND id=?', row.business_id, row.attachment_id)); this.check();
          if (!source || localAttachmentJson(source) !== row.local_metadata_json) throw new TransferError('integrity');
          if (source.archived_at) { await this.state(row, 'archived', null, 0); continue; }
          if (!row.remote_metadata_json) {
            const entity = await this.options.policy.resolveEntity(source, grant); this.check();
            if (!entity) continue;
            const remote = metadata({ id: source.id, business_id: grant.cloudBusinessId, entity_type: entity.entityType, entity_id: entity.entityId,
              actor_user_id: this.scope.accountId, name: source.name, mime_type: source.mime_type, size_bytes: source.size_bytes, expected_sha256: source.sha256 });
            objectPath(remote); row.remote_metadata_json = JSON.stringify(remote);
            await this.transaction(tx => tx.runAsync(`UPDATE attachment_sync_intents SET remote_metadata_json=? WHERE project_url=? AND account_id=? AND business_id=? AND attachment_id=?`,
            row.remote_metadata_json, this.scope.projectUrl, this.scope.accountId, row.business_id, row.attachment_id));
          }
        }
        const remote = metadata(JSON.parse(row.remote_metadata_json!)); objectPath(remote);
        if (remote.id !== row.attachment_id || remote.business_id !== grant.cloudBusinessId || remote.expected_sha256 !== row.expected_sha256 || remote.size_bytes !== row.size_bytes ||
          remote.name !== target.name || remote.mime_type !== target.mime_type || (row.direction === 'upload' && remote.actor_user_id !== this.scope.accountId)) throw new TransferError('integrity');
        count++;
        await this.transaction(async tx => {
          if (row.direction === 'download') {
            const existing = await tx.getFirstAsync<AttachmentRecord>('SELECT * FROM attachments WHERE id=?', target.id);
            if (existing && (existing.archived_at || localAttachmentJson(existing) !== row.local_metadata_json)) throw new TransferError('integrity');
            if (!await fitsAttachmentQuota(tx, target.id, target.storage_key, target.size_bytes)) throw new TransferError('integrity');
          }
          await tx.runAsync(`UPDATE attachment_sync_intents SET status='transferring',failure=NULL,next_retry_at=0,attempt_count=?,updated_at=?
            WHERE project_url=? AND account_id=? AND business_id=? AND attachment_id=?`, row.attempt_count + 1,
            new Date(this.options.now?.() ?? Date.now()).toISOString(), this.scope.projectUrl, this.scope.accountId, row.business_id, row.attachment_id);
        });
        row.attempt_count++;
        const guard = async () => {
          const currentGrant = await this.grant(row.business_id, remote.business_id);
          if (row.direction === 'upload' && this.options.policy.uploadsAccepted === true &&
            (!grant.device || currentGrant.device?.id !== grant.device.id ||
              currentGrant.device.generation !== grant.device.generation)) throw new TransferError('permission');
          const current = await inReadTransaction(tx => { this.check(); return tx.getFirstAsync<AttachmentRecord>(
            'SELECT * FROM attachments WHERE business_id=? AND id=?', row.business_id, row.attachment_id); });
          this.check();
          if (current?.archived_at) throw new TransferError('permission');
          if (current && localAttachmentJson(current) !== row.local_metadata_json) throw new TransferError('integrity');
          if (!current && row.direction === 'upload') throw new TransferError('integrity');
          return currentGrant;
        };
        const storage = this.options.storage ?? { read: readAttachmentBytes, store: storeAttachmentBytes };
        const nativeFiles = this.options.files ?? createTransferFiles(key => storage.read(key));
        const guarded = <Args extends unknown[], Result>(work: (...args: Args) => Promise<Result>) => async (...args: Args): Promise<Result> => {
          await guard(); const result = await work(...args); await guard(); return result;
        };
        const files: TransferFiles = { readSource: guarded(key => nativeFiles.readSource(key)),
          stage: guarded((key, bytes) => nativeFiles.stage(key, bytes)), readStage: guarded(key => nativeFiles.readStage(key)),
          activate: guarded(key => nativeFiles.activate(key)), discardStage: guarded(key => nativeFiles.discardStage(key)), readActive: guarded(key => nativeFiles.readActive(key)) };
        const request: AuthorizedRequest = Object.assign(async (path: string, init: RequestInit, actor: string) => {
          const currentGrant = await guard();
          let headers = init.headers;
          if (row.direction === 'upload' && currentGrant.device && init.method === 'POST') {
            const scoped = new Headers(init.headers);
            scoped.set('x-tradebase-device-id', currentGrant.device.id);
            scoped.set('x-tradebase-device-generation', String(currentGrant.device.generation));
            headers = scoped;
          }
          const transport = new AbortController();
          const response = await this.network(signal => {
            signal.addEventListener('abort', () => transport.abort(), { once: true });
            return this.options.request(path, { ...init, headers, signal: transport.signal }, actor);
          });
          await guard();
          // Keep native Response getters/methods bound to their original receiver.
          return new Proxy(response, { get: (target, key) => {
            if (key === 'json' || key === 'arrayBuffer') return async () => {
              try { await guard(); const body = await this.network(() => target[key]()); await guard(); return body; }
              catch (error) { transport.abort(); throw error; }
            };
            const value = Reflect.get(target, key, target);
            return typeof value === 'function' ? value.bind(target) : value;
          } });
        }, { assertCurrent: () => this.check() });
        const transfer = new AttachmentTransfers(this.scope.projectUrl, this.scope.accountId, createTransferStore(this.scope.projectUrl, this.scope.accountId), files, request);
        await transfer.enqueue(remote, row.source_key); await guard();
        const result = await transfer.run(remote.id); await guard();
        if (result.status !== 'client_verified') throw new TransferError('integrity');
        const bytes = await transfer.read(remote.id); await guard();
        await verifyAttachment(target, bytes); await guard();
        // Keep an immutable managed original, independently verified after persistence.
        await storage.store(target.storage_key, bytes); await guard();
        await verifyAttachment(target, await storage.read(target.storage_key)); await guard();
        await this.transaction(async tx => {
          const current = await tx.getFirstAsync<AttachmentRecord>('SELECT * FROM attachments WHERE business_id=? AND id=?', row.business_id, row.attachment_id);
          if (current?.archived_at) throw new TransferError('permission');
          if (current && localAttachmentJson(current) !== row.local_metadata_json) throw new TransferError('integrity');
          if (!current) {
            if (row.direction !== 'download') throw new TransferError('integrity');
            await this.assertEntity(tx, target);
            if (!await fitsAttachmentQuota(tx, target.id, target.storage_key, target.size_bytes)) throw new TransferError('integrity');
            await tx.runAsync(`INSERT INTO attachments(id,business_id,entity_type,entity_id,name,mime_type,size_bytes,sha256,storage_key,created_at) VALUES(?,?,?,?,?,?,?,?,?,?)`,
            target.id, target.business_id, target.entity_type, target.entity_id, target.name, target.mime_type, target.size_bytes, target.sha256, target.storage_key, target.created_at);
          }
          const stamp = new Date(this.options.now?.() ?? Date.now()).toISOString();
          await tx.runAsync(`UPDATE attachment_sync_intents SET status='confirmed',failure=NULL,next_retry_at=0,verified_at=?,updated_at=?
            WHERE project_url=? AND account_id=? AND business_id=? AND attachment_id=?`, stamp, stamp, this.scope.projectUrl, this.scope.accountId, row.business_id, row.attachment_id);
          markCommandChanged(tx);
        });
      } catch (error) {
        this.check(); // Account changes leave old work recoverable; never touch the next account's database.
        const code = error instanceof TransferError ? error.code : 'transfer';
        const delay = Math.floor(Math.min(300_000, 1000 * 2 ** Math.min(9, Math.max(0, row.attempt_count - 1))) * (0.5 + Math.max(0, Math.min(1, this.options.random?.() ?? Math.random())) * 0.5));
        const retryAt = code === 'transfer' ? (this.options.now?.() ?? Date.now()) + delay : 0;
        await this.state(row, code === 'permission' ? 'authorization_required' : code === 'integrity' ? 'requires_review' : 'retry_scheduled', code, retryAt);
        if (code === 'transfer') schedule(retryAt);
      }
    }
    this.check();
    return nextAt === null ? null : Math.max(0, nextAt - (this.options.now?.() ?? Date.now()));
  }
  private state(row: AttachmentIntent, status: AttachmentIntent['status'], failure: AttachmentIntent['failure'], nextRetryAt: number) {
    return this.transaction(async tx => {
      await tx.runAsync(`UPDATE attachment_sync_intents SET status=?,failure=?,attempt_count=?,next_retry_at=?,updated_at=?
        WHERE project_url=? AND account_id=? AND business_id=? AND attachment_id=?`, status, failure, row.attempt_count, nextRetryAt,
      new Date(this.options.now?.() ?? Date.now()).toISOString(), this.scope.projectUrl, this.scope.accountId, row.business_id, row.attachment_id);
      if (row.direction === 'download' && (status === 'authorization_required' || status === 'requires_review')) markCommandChanged(tx);
    });
  }
  private async assertEntity(tx: Database, row: AttachmentRecord) {
    if (!Object.hasOwn(ATTACHMENT_ENTITIES, row.entity_type)) throw new TransferError('integrity');
    const table = ATTACHMENT_ENTITIES[row.entity_type];
    const entity = row.entity_type === 'business' ? row.business_id === row.entity_id && await tx.getFirstAsync('SELECT id FROM businesses WHERE id=?', row.business_id) :
      await tx.getFirstAsync(`SELECT id FROM ${table} WHERE business_id=? AND id=?`, row.business_id, row.entity_id);
    if (!entity) throw new TransferError('integrity');
  }
}
