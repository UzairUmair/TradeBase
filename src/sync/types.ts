export interface SyncScope { accountId: string; projectUrl: string }
export type OutboxStatus = 'recording' | 'pending' | 'uploading' | 'awaiting_confirmation' | 'confirmed' | 'retry_scheduled' | 'authorization_required' | 'dependency_blocked' | 'requires_review' | 'covered_by_parent';
export interface OutboxCommand {
  operationId: string;
  businessId: string;
  accountId: string;
  projectUrl: string;
  installationId: string;
  commandType: string;
  payloadVersion: number;
  payloadJson: string;
  payloadHash: string;
  localResultJson: string;
  localSequence: number;
  attemptCount: number;
  leaseId: string;
}
export interface SyncReceipt extends SyncScope {
  operationId: string;
  businessId: string;
  payloadHash: string;
  commitReference: string;
  result: unknown;
  /** Exact compound descendants whose effects were independently reconciled. */
  coveredOperationIds: string[];
  receiptVersion?: 1 | 2;
  serverRevision?: string;
  entityMappings?: EntityMapping[];
}
export interface EntityMapping {
  entityType: string;
  localId: string;
  cloudId: string;
  operationId: string;
  role: string;
}
export interface OutboxSummary { firstKind?: string | null; firstError?: string | null; pending: number; review: number; confirmed: number; active: number; unbound: number; nextRetryAt: number | null }
export class SyncFailure extends Error {
  constructor(public code: 'network' | 'rate_limited' | 'server' | 'authorization' | 'validation' | 'integrity' | 'unsupported', public retryAfterMs = 0, public discrepancy?: unknown) { super(code); }
}
export interface OutboxStore {
  claim(now: number, leaseId: string, businesses: readonly string[], remainingBytes?: number): Promise<OutboxCommand | null>;
  awaiting(row: OutboxCommand): Promise<void>;
  confirm(row: OutboxCommand, receipt: SyncReceipt, now: number): Promise<void>;
  fail(row: OutboxCommand, status: 'retry_scheduled' | 'authorization_required' | 'requires_review', code: string, nextRetryAt: number, discrepancy?: unknown): Promise<void>;
  summary(): Promise<OutboxSummary>;
}
