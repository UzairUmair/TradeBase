import { useRef, useState } from 'react';
import { View } from 'react-native';
import { AppButton, AppText, AppTextInput, Card } from '@/components/ui';
import { useData, useDataActions } from '@/hooks/useData';
import { commitImport, exportRecords, importTemplate, previewImport, type ExportKind, type ImportKind, type ImportPreview } from '@/services/dataTransferService';
import { deliverFile } from '@/services/fileTransport';
import { FilePicker } from '@/components/ui/FilePicker';
import { newUuid } from '@/database/ids';
import { todayLocal } from '@/utils/localDate';

export function DataTransferPanel({ page }: { page: string }) {
  const db = useData(); const { refresh } = useDataActions();
  const [kind, setKind] = useState<ExportKind>('customers');
  const [text, setText] = useState(''); const [preview, setPreview] = useState<ImportPreview | null>(null);
  const [task, setTask] = useState<string>(); const busy = !!task; const lock = useRef(false);
  const [error, setError] = useState(''); const [message, setMessage] = useState('');
  const [direction, setDirection] = useState(page === 'export' ? 'export' : 'import');
  const operation = useRef(newUuid()); const committed = useRef(false);
  const [wasCommitted, setWasCommitted] = useState(false);
  const updateText = (value: string) => { setText(value); setPreview(null); operation.current = newUuid(); committed.current = false; setWasCommitted(false); setMessage(''); };
  const run = async (key: string, work: () => Promise<void>) => {
    if (lock.current) return; lock.current = true; setTask(key); setError(''); setMessage('');
    try { await work(); } catch (cause) { setError(cause instanceof Error ? cause.message : 'Data transfer failed.'); }
    finally { lock.current = false; setTask(undefined); }
  };
  const kinds: ExportKind[] = direction === 'import' ? ['customers', 'suppliers', 'products', 'services'] : ['customers', 'suppliers', 'products', 'services', 'invoices', 'purchases', 'payments', 'expenses'];
  return <>
    <View pointerEvents={busy ? 'none' : 'auto'} style={{ gap: 12 }}>
      <View style={{ flexDirection: 'row', gap: 8 }}>
        {['import', 'export'].map(value => <AppButton key={value} label={value === 'import' ? 'Import CSV' : 'Export CSV'} variant={direction === value ? 'primary' : 'secondary'} onPress={() => { setDirection(value); setKind('customers'); updateText(''); }}/>) }
      </View>
      <AppText>Business: {db.business.name}. Imports create new master records only. Existing names/SKUs are rejected. Stock, opening balances and financial transactions must be posted through their forms.</AppText>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>{kinds.map(value => <AppButton key={value} label={value} size="sm" variant={kind === value ? 'primary' : 'secondary'} onPress={() => { setKind(value); updateText(''); }}/>)}</View>
      {direction === 'import' ? <>
        <AppButton label="Download CSV template" variant="secondary" disabled={busy} loading={task === 'template'} onPress={() => run('template', () => deliverFile(`tradebase-${kind}-template.csv`, importTemplate(kind as ImportKind), 'text/csv'))}/>
        <FilePicker label="Choose CSV file" maxBytes={2 * 1024 * 1024} accept=".csv,text/csv" disabled={busy}
          onPickStart={() => { setPreview(null); setError(''); setMessage(''); }} onError={cause => setError(cause.message)}
          onPick={file => run('pick', async () => { updateText(new TextDecoder('utf-8', { fatal: true }).decode(file.bytes)); })}/>
        <AppTextInput label="CSV text" value={text} onChangeText={updateText} multiline/>
        <AppButton label="Validate and preview" disabled={busy} loading={task === 'validate'} onPress={() => run('validate', async () => setPreview(await previewImport(db.business.id, kind as ImportKind, text)))}/>
        {preview && <Card>
          <AppText>{preview.count} records · {preview.errors.length} errors · no records saved yet</AppText>
          {preview.names.map((name, index) => <AppText key={index}>{name}</AppText>)}
          {preview.errors.slice(0, 20).map((value, index) => <AppText key={index} color="danger">{value}</AppText>)}
          {!preview.errors.length && <AppButton label={wasCommitted ? 'Reload imported records' : `Import ${preview.count} records`} disabled={busy} loading={task === 'import'} onPress={() => run('import', async () => {
            if (!committed.current) { await commitImport({ businessId: db.business.id, operationId: operation.current, transactionDate: todayLocal(), kind: kind as ImportKind, text }); committed.current = true; setWasCommitted(true); }
            await refresh(); setPreview(null); setMessage('Records imported and reloaded from this device.');
          })}/>}
        </Card>}
      </> : <>
        <AppText>Exports contain this business’s local records. Spreadsheet formula prefixes in text fields are escaped with an apostrophe.</AppText>
        <AppButton label="Export selected records" disabled={busy} loading={task === 'export'} onPress={() => run('export', async () => {
          await deliverFile(`tradebase-${kind}-${todayLocal()}.csv`, exportRecords(db, kind), 'text/csv');
          setMessage('Export requested. Keep the downloaded file or save a copy from the share dialog.');
        })}/>
      </>}
    </View>
    {!!error && <AppText color="danger">{error}</AppText>}
    {!!message && <AppText>{message}</AppText>}
  </>;
}
