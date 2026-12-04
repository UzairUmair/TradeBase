import { useRef, useState } from 'react';
import { AppButton, AppText } from '@/components/ui';
import { useData } from '@/hooks/useData';
import { businessDocument, type DocumentKind } from '@/services/documentBuilder';
import { deliverDocument, DOCUMENT_EXPORT_LABEL } from '@/services/documentDelivery';

export function ExportDocumentButton({ kind, id }: { kind: DocumentKind; id: string }) {
  const db = useData(); const lock = useRef(false);
  const [busy, setBusy] = useState(false); const [error, setError] = useState('');
  return <>
    <AppButton label={DOCUMENT_EXPORT_LABEL} variant="secondary" loading={busy} onPress={async () => {
      if (lock.current) return; lock.current = true; setBusy(true); setError('');
      try { const doc = businessDocument(db, kind, id); await deliverDocument(doc.name, doc.html); }
      catch (cause) { setError(cause instanceof Error ? cause.message : 'Document export failed.'); }
      finally { lock.current = false; setBusy(false); }
    }}/>
    {!!error && <AppText color="danger">{error}</AppText>}
  </>;
}
