import { useRef, useState } from 'react';
import { AppButton, AppText } from '@/components/ui';
import { useBusiness } from '@/hooks/useData';
import { tableDocument } from '@/services/documentBuilder';
import { deliverDocument, DOCUMENT_EXPORT_LABEL } from '@/services/documentDelivery';
import { deliverFile } from '@/services/fileTransport';
import { writeCsv } from '@/utils/csv';

export function ExportTableButtons({ title, columns, rows, notes = '' }: { title: string; columns: string[]; rows: (string | number)[][]; notes?: string }) {
  const business = useBusiness(); const lock = useRef(false);
  const [busy, setBusy] = useState(false); const [error, setError] = useState('');
  const save = async (csv: boolean) => {
    if (lock.current) return; lock.current = true; setBusy(true); setError('');
    try {
      const name = title.replace(/[^a-zA-Z0-9._-]/g, '_');
      if (csv) await deliverFile(`${name}.csv`, writeCsv([columns, ...rows]), 'text/csv');
      else await deliverDocument(`${name}.pdf`, tableDocument(title, business.name, columns, rows, notes));
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Export failed.'); }
    finally { lock.current = false; setBusy(false); }
  };
  return <>
    <AppButton label={DOCUMENT_EXPORT_LABEL} variant="secondary" loading={busy} onPress={() => save(false)}/>
    <AppButton label="Export CSV" variant="secondary" loading={busy} onPress={() => save(true)}/>
    {!!error && <AppText color="danger">{error}</AppText>}
  </>;
}
