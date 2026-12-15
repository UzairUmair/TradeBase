import { useRef, useState } from 'react';
import { AppButton, AppText } from '@/components/ui';
import { useData } from '@/hooks/useData';
import { businessDocument, type DocumentKind } from '@/services/documentBuilder';
import { deliverDocument, DOCUMENT_EXPORT_LABEL } from '@/services/documentDelivery';
import { readBusinessLogoDataUri } from '@/services/businessLogo';
import { assertAccountAccess, captureAccountAccess } from '@/services/accountAccessEpoch';

export function ExportDocumentButton({ kind, id }: { kind: DocumentKind; id: string }) {
  const db = useData(); const lock = useRef(false);
  const [busy, setBusy] = useState(false); const [error, setError] = useState('');
  return <>
    <AppButton label={DOCUMENT_EXPORT_LABEL} variant="secondary" loading={busy} onPress={async () => {
      if (lock.current) return; lock.current = true; setBusy(true); setError('');
      try {
        const epoch = captureAccountAccess();
        const logo = db.business.logoAttachmentId
          ? await readBusinessLogoDataUri(db.business.id, db.business.logoAttachmentId).catch(() => null)
          : db.business.logoUri;
        assertAccountAccess(epoch);
        const doc = businessDocument(db, kind, id, logo);
        await deliverDocument(doc.name, doc.html);
      }
      catch (cause) { setError(cause instanceof Error ? cause.message : 'Document export failed.'); }
      finally { lock.current = false; setBusy(false); }
    }}/>
    {!!error && <AppText color="danger">{error}</AppText>}
  </>;
}
