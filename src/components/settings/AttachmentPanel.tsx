import { useEffect, useState } from 'react';
import { AppButton, AppText, AppTextInput, Card } from '@/components/ui';
import { FilePicker } from '@/components/ui/FilePicker';
import { addAttachment, archiveAttachment, listAttachments, openAttachment } from '@/services/attachmentService';
import { ATTACHMENT_ENTITIES, MAX_ATTACHMENT_BYTES, type AttachmentEntity, type AttachmentRecord } from '@/services/attachmentValidation';

/** Persistent FilePicker and metadata list; the business itself is the default owner. */
export function AttachmentPanel({ businessId }: { businessId: string }) {
  const [kind,setKind] = useState('business'); const [entityId,setEntityId] = useState('');
  const [rows,setRows] = useState<AttachmentRecord[]>([]); const [error,setError] = useState(''); const [busy,setBusy] = useState(false);
  const target = kind === 'business' ? businessId : entityId.trim();
  const valid = Object.hasOwn(ATTACHMENT_ENTITIES,kind) && !!target;
  const refresh = async () => {
    if (!valid) { setRows([]); return; }
    setRows(await listAttachments(businessId,kind as AttachmentEntity,target));
  };
  useEffect(() => {
    let active = true;
    if (valid) listAttachments(businessId,kind as AttachmentEntity,target).then(next => { if (active) setRows(next); }).catch(cause => { if (active) setError(cause instanceof Error ? cause.message : 'Attachments unavailable.'); });
    return () => { active = false; };
  },[businessId,kind,target,valid]);
  const run = async (work: () => Promise<void>) => {
    if (busy) return; setBusy(true); setError('');
    try { await work(); await refresh(); } catch (cause) { setError(cause instanceof Error ? cause.message : 'Attachment operation failed.'); }
    finally { setBusy(false); }
  };
  return <Card>
    <AppText variant="label">Persistent attachments</AppText>
    <AppText>Save business documents, receipt images and PDFs. PNG, JPEG, WebP and PDF, up to 10 MiB each. Files remain after restarting and are included in workspace backups. Removing archives the record and retains its bytes for recovery.</AppText>
    <AppTextInput label="Entity type: business, invoice, purchase, expense, payment, catalog_item, customer or supplier" value={kind} onChangeText={value => { setKind(value); setRows([]); setError(''); }} autoCapitalize="none" editable={!busy}/>
    {kind !== 'business' && <AppTextInput label="Existing entity ID in this business" value={entityId} onChangeText={value => { setEntityId(value); setRows([]); setError(''); }} autoCapitalize="none" editable={!busy}/>}
    <FilePicker label="Add image or PDF attachment" maxBytes={MAX_ATTACHMENT_BYTES} accept=".png,.jpg,.jpeg,.webp,.pdf" disabled={busy || !valid} onError={cause => setError(cause.message)} onPick={file => run(async () => { await addAttachment(businessId,kind as AttachmentEntity,target,file); })}/>
    {!rows.length && <AppText>No active attachments for this entity.</AppText>}
    {rows.map(row => <Card key={row.id}>
      <AppText>{row.name} · {row.size_bytes} bytes</AppText>
      <AppText selectable>Attachment ID: {row.id}</AppText>
      <AppButton label={`Open or save ${row.name}`} disabled={busy} onPress={() => run(() => openAttachment(businessId,row.id))}/>
      <AppButton label={`Archive ${row.name}`} variant="secondary" disabled={busy} onPress={() => run(() => archiveAttachment(businessId,row.id))}/>
    </Card>)}
    {!!error && <AppText color="danger">{error}</AppText>}
  </Card>;
}
