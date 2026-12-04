import { useEffect, useRef, useState } from 'react';
import { router } from 'expo-router';
import { AppButton, AppText, AppTextInput, Card } from '@/components/ui';
import { backupHistory, createBackup, MAX_BACKUP_BYTES, previewBackup, recordBackupEvent, restoreBackup, type BackupEvent, type BackupPreview } from '@/services/backupService';
import { deliverFile, pickLocalFile } from '@/services/fileTransport';
import { loadLocalBootstrap } from '@/services/localBootstrap';
import { loadDatasets } from '@/repositories/localDatasetRepository';
import { loadPreferences } from '@/services/preferenceService';
import { useDataStore } from '@/stores/dataStore';
import { useAppStore } from '@/stores/appStore';

export function BackupPanel({ page }: { page: string }) {
  const [busy, setBusy] = useState(false); const lock = useRef(false);
  const [error, setError] = useState(''); const [message, setMessage] = useState('');
  const [history, setHistory] = useState<BackupEvent[]>([]);
  const [selected, setSelected] = useState<{ name: string; bytes: Uint8Array; preview: BackupPreview } | null>(null);
  const [confirmation, setConfirmation] = useState('');
  const restored = useRef(false);
  const [wasRestored, setWasRestored] = useState(false);
  useEffect(() => { let active = true; backupHistory().then(rows => { if (active) setHistory(rows); }).catch(cause => { if (active) setError(String(cause)); }); return () => { active = false; }; }, []);
  const run = async (work: () => Promise<void>) => {
    if (lock.current) return; lock.current = true; setBusy(true); setError(''); setMessage('');
    try { await work(); } catch (cause) { setError(cause instanceof Error ? cause.message : 'File operation failed.'); }
    finally { lock.current = false; setBusy(false); }
  };
  const reload = async () => {
    const bootstrap = await loadLocalBootstrap();
    const datasets = await loadDatasets(bootstrap.businesses);
    useDataStore.getState().replaceAll(datasets, bootstrap.businesses.map(b => b.id));
    useAppStore.setState({ ...await loadPreferences(), activeBusinessId: bootstrap.activeBusinessId ?? '', startupState: bootstrap.activeBusinessId ? 'ready' : 'needs_business' });
    router.replace(bootstrap.activeBusinessId ? '/' : '/business-profile');
  };
  return <>
    <AppText>Backups contain the entire local workspace and every business. Files are unencrypted and may contain private financial data. Keep a copy in a safe location.</AppText>
    {page === 'backup' && <>
      <AppButton label="Export workspace backup" loading={busy} onPress={() => run(async () => {
        const bytes = await createBackup();
        const name = `tradebase-${new Date().toISOString().replace(/[:.]/g, '-')}.db`;
        await deliverFile(name, bytes, 'application/vnd.sqlite3');
        await recordBackupEvent('export_requested', name);
        setMessage('Export requested. Keep the downloaded file or save a copy from the share dialog. Closing that dialog does not confirm a saved copy.');
      })}/>
      <AppButton label="Restore backup" variant="secondary" onPress={() => router.push('/backup/restore')}/>
      <AppButton label="Backup history" variant="secondary" onPress={() => router.push('/backup/history')}/>
    </>}
    {page === 'restore' && <>
      <AppText>Restoring replaces ALL businesses, transactions and display preferences on this device with the selected snapshot. Export your current workspace first. Files must use the same schema version; maximum size is 32 MiB.</AppText>
      <AppButton label="Choose backup file" loading={busy} onPress={() => run(async () => {
        setSelected(null); setConfirmation(''); restored.current = false; setWasRestored(false);
        const file = await pickLocalFile(MAX_BACKUP_BYTES); if (!file) return;
        setSelected({ ...file, preview: await previewBackup(file.bytes) });
      })}/>
      {selected && <Card>
        <AppText variant="label">{selected.name}</AppText>
        <AppText>{selected.preview.bytes} bytes · schema {selected.preview.schemaVersion} · {selected.preview.businesses.length} businesses</AppText>
        {selected.preview.businesses.map(b => <AppText key={b.id}>{b.name}</AppText>)}
        <AppTextInput label="Type RESTORE to replace this workspace" value={confirmation} onChangeText={setConfirmation}/>
        <AppButton label={wasRestored ? 'Reload restored workspace' : 'Replace entire workspace'} loading={busy} onPress={() => run(async () => {
          if (confirmation !== 'RESTORE') throw new Error('Type RESTORE to confirm replacement of the entire workspace.');
          if (!restored.current) { await restoreBackup(selected.bytes); restored.current = true; setWasRestored(true); await recordBackupEvent('restored', selected.name); }
          await reload();
        })}/>
      </Card>}
    </>}
    {page === 'history' && <>
      <AppText>Export entries record a download/share request, not proof that a file was retained. Restoring also restores the snapshot’s history.</AppText>
      {!history.length && <AppText>No recorded backup activity.</AppText>}
      {history.map((event, index) => <Card key={`${event.at}-${index}`}><AppText>{event.action === 'restored' ? 'Workspace restored' : 'Backup export requested'} · {event.at}</AppText><AppText>{event.name}</AppText></Card>)}
    </>}
    {!!error && <AppText color="danger">{error}</AppText>}
    {!!message && <AppText>{message}</AppText>}
  </>;
}
