import { cloudAuth } from '@/cloud/runtime';
import { assertAccountScope, getAccountScope, inReadTransaction, inWriteTransaction } from '@/database/client';
import { newUuid } from '@/database/ids';
import { invoiceDefaultSelect, publishInvoiceDefault, watchedInvoiceDefaults, type CachedInvoiceDefault } from '@/services/invoiceDefaultStore';
import { invoiceTemplates, type InvoiceTemplateId } from '@/services/invoicePresentation';
import { useAccountSessionStore } from '@/stores/accountSessionStore';
import { readReceipt } from './productionDelivery';
import { bounded } from './worker';

interface TemplateReceipt {
  businessId: string;
  templateId: InvoiceTemplateId | null;
  revision: number;
  outcome: 'read' | 'saved' | 'conflict';
}

const parseTemplate = (value: unknown) => invoiceTemplates.find(template => template.id === value)?.id;

export function validateTemplateReceipt(value: unknown, businessId: string, sent: CachedInvoiceDefault | null): TemplateReceipt {
  const r = value as Partial<TemplateReceipt> | null;
  if (!r || r.businessId !== businessId || typeof r.revision !== 'number' || !Number.isSafeInteger(r.revision) || r.revision < 0 ||
    (r.revision === 0 ? r.templateId !== null : !parseTemplate(r.templateId)) ||
    (sent?.operation_id ? !(r.outcome === 'conflict' && r.revision > sent.revision ||
      r.outcome === 'saved' && r.templateId === sent.pending_template_id && r.revision === sent.revision + 1) : r.outcome !== 'read')) {
    throw new Error('Invalid invoice template receipt.');
  }
  return r as TemplateReceipt;
}

export function createInvoiceTemplateSync(canTransfer: () => boolean) {
  let generation: number | undefined;
  let controller: AbortController | undefined;
  const schedule = new Map<string, { operation: string | null; due: number }>();
  const refresh = () => { schedule.clear(); };
  const cancel = () => { controller?.abort(); refresh(); };
  return { refresh, cancel, async run(): Promise<number | null> {
    const account = getAccountScope();
    const session = useAccountSessionStore.getState();
    if (!canTransfer() || !account || session.user?.id !== account.userId || !session.online ||
      !['ready', 'business_selection', 'no_businesses'].includes(session.phase)) return null;
    if (generation !== account.generation) { refresh(); generation = account.generation; }
    const watched = new Set(watchedInvoiceDefaults());
    const targets = await inReadTransaction(async tx => {
      const pending = await tx.getAllAsync<{ business_id: string }>('SELECT business_id FROM invoice_template_defaults WHERE operation_id IS NOT NULL');
      const legacy = await tx.getAllAsync<{ business_id: string; value_json: string }>(`SELECT a.business_id,a.value_json FROM app_settings a
        WHERE a.key='invoice_template' AND a.business_id IS NOT NULL
          AND NOT EXISTS(SELECT 1 FROM invoice_template_defaults d WHERE d.business_id=a.business_id)`);
      const ids = new Set([...watched, ...pending.map(row => row.business_id), ...legacy.map(row => row.business_id)]);
      return session.businesses.filter(b => !b.archivedAt && ids.has(b.id)).map(b => ({
        id: b.id, owner: b.role === 'owner' && b.ownerUserId === account.userId,
        legacy: legacy.find(row => row.business_id === b.id)?.value_json,
      }));
    });
    let next = Infinity;
    let requests = 0;
    for (const target of targets) {
      assertAccountScope(account);
      if (!canTransfer() || useAccountSessionStore.getState().user?.id !== account.userId || !useAccountSessionStore.getState().online) return null;
      let current = await inReadTransaction(tx => tx.getFirstAsync<CachedInvoiceDefault>(invoiceDefaultSelect, target.id));
      if (!current && target.owner && target.legacy) {
        let template: InvoiceTemplateId | undefined;
        try { template = parseTemplate(JSON.parse(target.legacy)); } catch { /* Invalid legacy preference. */ }
        if (template) current = await inWriteTransaction(async tx => {
          await tx.runAsync(`INSERT OR IGNORE INTO invoice_template_defaults(business_id,pending_template_id,operation_id) VALUES (?,?,?)`, target.id, template, newUuid());
          return tx.getFirstAsync<CachedInvoiceDefault>(invoiceDefaultSelect, target.id);
        });
      }
      if (current?.operation_id && !target.owner) continue;
      const sent = target.owner && current?.operation_id ? current : null;
      if (!sent && !watched.has(target.id)) continue;
      const operation = sent?.operation_id ?? null;
      const previous = schedule.get(target.id);
      const now = Date.now();
      if (previous && previous.operation === operation && previous.due > now) { next = Math.min(next, previous.due); continue; }
      if (requests++ >= 4) { next = Math.min(next, now); break; }
      const task = new AbortController();
      controller = task;
      const check = () => {
        assertAccountScope(account);
        if (!canTransfer() || task.signal.aborted || useAccountSessionStore.getState().user?.id !== account.userId ||
          !useAccountSessionStore.getState().businesses.some(b => b.id === target.id && !b.archivedAt)) throw new Error('Account access changed.');
      };
      try {
        const scope = cloudAuth.captureAccount();
        check();
        if (scope.url !== account.projectUrl || scope.userId !== account.userId) return null;
        const receipt = await bounded(task.signal, 12_000, async signal => {
          const response = await cloudAuth.requestInvoiceTemplate(scope, sent
            ? { businessId: target.id, templateId: sent.pending_template_id, revision: sent.revision, operationId: sent.operation_id }
            : { businessId: target.id }, signal);
          if (!response.ok) { await response.body?.cancel().catch(() => undefined); throw new Error('Invoice template sync unavailable.'); }
          return validateTemplateReceipt(await readReceipt(response.body, signal, check, 4096), target.id, sent);
        });
        const hasPending = await inWriteTransaction(async tx => {
          check();
          const latest = await tx.getFirstAsync<CachedInvoiceDefault>(invoiceDefaultSelect, target.id);
          if (latest?.operation_id && latest.operation_id !== operation) return true;
          if (latest && latest.revision > receipt.revision) throw new Error('Stale invoice template receipt.');
          const promote = receipt.outcome === 'saved' && Boolean(latest?.queued_operation_id);
          await tx.runAsync(`INSERT INTO invoice_template_defaults(business_id,template_id,revision,pending_template_id,operation_id,conflict)
            VALUES (?,?,?,?,?,?) ON CONFLICT(business_id) DO UPDATE SET template_id=excluded.template_id,revision=excluded.revision,
              pending_template_id=excluded.pending_template_id,operation_id=excluded.operation_id,conflict=excluded.conflict,
              queued_template_id=NULL,queued_operation_id=NULL`,
          target.id, receipt.templateId, receipt.revision, promote ? latest?.queued_template_id ?? null : null,
          promote ? latest?.queued_operation_id ?? null : null, operation ? Number(receipt.outcome === 'conflict') : latest?.conflict ?? 0);
          return promote;
        });
        publishInvoiceDefault(target.id);
        schedule.set(target.id, { operation: null, due: Date.now() + 60_000 });
        if (hasPending) next = Math.min(next, Date.now());
        else if (watched.has(target.id)) next = Math.min(next, Date.now() + 60_000);
      } catch {
        if (task.signal.aborted || getAccountScope()?.generation !== account.generation) return null;
        const due = Date.now() + 30_000;
        schedule.set(target.id, { operation, due });
        next = Math.min(next, due);
      } finally { if (controller === task) controller = undefined; }
    }
    return Number.isFinite(next) ? Math.max(0, next - Date.now()) : null;
  } };
}
