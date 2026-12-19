import { useEffect, useRef, useState } from 'react';
import { AppButton, AppText, Card, SelectField, type SelectOption } from '@/components/ui';
import { FilePicker } from '@/components/ui/FilePicker';
import { addAttachment, archiveAttachment, openAttachment, readAttachmentRecovery } from '@/services/attachmentService';
import { ATTACHMENT_ENTITIES, MAX_ATTACHMENT_BYTES, type AttachmentEntity } from '@/services/attachmentValidation';
import { useDataStore } from '@/stores/dataStore';
import { ManagedAttachmentImage } from '@/components/attachments/ManagedAttachmentImage';
import { subscribeCommittedCommands } from '@/sync/events';

/** Persistent FilePicker and metadata list; the business itself is the default owner. */
export function AttachmentPanel({ businessId, initialEntityType = 'business', initialEntityId = '' }: { businessId: string; initialEntityType?: AttachmentEntity; initialEntityId?: string }) {
  const dataset = useDataStore(state => state.datasets[businessId]);
  const [kind,setKind] = useState<AttachmentEntity>(initialEntityType); const [entityId,setEntityId] = useState(initialEntityId);
  const [recovery,setRecovery] = useState<Awaited<ReturnType<typeof readAttachmentRecovery>>>();
  const rows = recovery?.files ?? [];
  const [error,setError] = useState(''); const [busy,setBusy] = useState(false);
  const lock = useRef(false); const saved = useRef<string | null>(null); const [savedId,setSavedId] = useState('');
  const labels: Record<AttachmentEntity,string> = { business: 'Business documents and logo', catalog_item: 'Product or service images and files', invoice: 'Invoice', purchase: 'Purchase', expense: 'Expense receipt', payment: 'Payment', customer: 'Customer', supplier: 'Supplier' };
  const options: SelectOption[] = !dataset ? [] : kind === 'business' ? [{ value: businessId,label: dataset.business.name }] :
    kind === 'catalog_item' ? [...dataset.products,...dataset.services].map(row => ({ value: row.id,label: row.name })) :
    kind === 'customer' || kind === 'supplier' ? dataset[kind === 'customer' ? 'customers' : 'suppliers'].map(row => ({ value: row.id,label: row.name })) :
    dataset[kind === 'invoice' ? 'invoices' : kind === 'purchase' ? 'purchases' : kind === 'expense' ? 'expenses' : 'payments'].map(row => ({ value: row.id,label: row.number,description: 'title' in row ? row.title : row.date }));
  const target = kind === 'business' ? businessId : entityId.trim();
  const valid = Object.hasOwn(ATTACHMENT_ENTITIES,kind) && !!target;
  const refresh = async () => {
    if (!valid) { setRecovery(undefined); return; }
    setRecovery(await readAttachmentRecovery(businessId,kind,target));
  };
  useEffect(() => {
    if (!valid) return;
    let active = true;
    const load = () => {
      void readAttachmentRecovery(businessId,kind,target).then(next => {
        if (active) setRecovery(next);
      }).catch(cause => { if (active) setError(cause instanceof Error ? cause.message : 'Attachments unavailable.'); });
    };
    const unsubscribe = subscribeCommittedCommands(load);
    load();
    return () => { active = false; unsubscribe(); };
  },[businessId,kind,target,valid]);
  const run = async (work: () => Promise<void>) => {
    if (lock.current) return; lock.current = true; setBusy(true); setError('');
    try { await work(); } catch (cause) { setError(cause instanceof Error ? cause.message : 'Attachment operation failed.'); }
    finally { lock.current = false; setBusy(false); }
  };
  return <Card>
    <AppText variant="label">Persistent attachments</AppText>
    <AppText>Save business documents, receipt images and PDFs. PNG, JPEG, WebP and PDF, up to 10 MiB each. Files remain after restarting and are included in workspace backups. Removing archives the record and retains its bytes for recovery.</AppText>
    <SelectField label="Attach to" value={kind} options={Object.keys(ATTACHMENT_ENTITIES).map(value => ({ value: value as AttachmentEntity,label: labels[value as AttachmentEntity] }))} onChange={value => { setKind(value); setEntityId(''); setRecovery(undefined); setError(''); saved.current = null; setSavedId(''); }} disabled={busy}/>
    {kind !== 'business' && <SelectField label="Choose an existing record" value={entityId} options={options} searchable onChange={value => { setEntityId(value); setRecovery(undefined); setError(''); saved.current = null; setSavedId(''); }} disabled={busy} helper={!options.length ? 'Create a record in this business first.' : undefined}/>}
    <FilePicker label="Add image or PDF attachment" maxBytes={MAX_ATTACHMENT_BYTES} accept=".png,.jpg,.jpeg,.webp,.pdf" disabled={busy || !valid || !!savedId} onError={cause => setError(cause.message)} onPick={file => run(async () => {
      const id = saved.current ?? await addAttachment(businessId,kind,target,file);
      saved.current = id; setSavedId(id);
      await refresh(); saved.current = null; setSavedId('');
    })}/>
    {!!savedId && <><AppText>Attachment saved locally. Reload its list before adding another file.</AppText><AppButton label="Reload saved attachments" disabled={busy} onPress={() => run(async () => { await refresh(); saved.current = null; setSavedId(''); })}/></>}
    {!!recovery?.pending && <AppText accessibilityLiveRegion="polite">Downloading {recovery.pending === 1 ? '1 attachment' : `${recovery.pending} attachments`} from your account.</AppText>}
    {!!recovery?.needsReview && <AppText color="warning" accessibilityRole="alert">Some attachments could not be recovered. Your business records are still available.</AppText>}
    {recovery && !rows.length && !recovery.pending && !recovery.needsReview && <AppText>No active attachments for this entity.</AppText>}
    {rows.map((row,index) => <Card key={row.id}>
      <AppText>{row.name} · {row.size_bytes} bytes</AppText>
      {index < 3 && row.mime_type.startsWith('image/') && <ManagedAttachmentImage attachment={row}/>}
      <AppText selectable>Attachment ID: {row.id}</AppText>
      <AppButton label={`Open or save ${row.name}`} disabled={busy} onPress={() => run(() => openAttachment(businessId,row.id))}/>
      <AppButton label={`Archive ${row.name}`} variant="secondary" disabled={busy} onPress={() => run(async () => { await archiveAttachment(businessId,row.id); await refresh(); })}/>
    </Card>)}
    {!!error && <AppText color="danger">{error}</AppText>}
  </Card>;
}
