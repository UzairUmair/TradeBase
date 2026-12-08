import { useCallback, useEffect, useRef, useState } from 'react';
import { router, useFocusEffect } from 'expo-router';
import { AppButton, AppText, AppTextInput, Card } from '@/components/ui';
import { backupHistory, createWorkspaceBackup, previewBackup, recordBackupEvent, restoreBackup, type BackupEvent, type BackupPreview } from '@/services/backupService';
import { AttachmentPanel } from './AttachmentPanel';
import { deliverFile, loadLatestRecoverySnapshot } from '@/services/fileTransport';
import { FilePicker } from '@/components/ui/FilePicker';
import { loadLocalBootstrap } from '@/services/localBootstrap';
import { loadDatasets } from '@/repositories/localDatasetRepository';
import { loadPreferences } from '@/services/preferenceService';
import { useDataStore } from '@/stores/dataStore';
import { useAppStore } from '@/stores/appStore';
import { useExperienceStore } from '@/stores/experienceStore';
import { BACKUP_CONTENTS, decryptBackup, encryptBackup, generateRecoveryKey, MAX_PORTABLE_BACKUP_BYTES, validateBackupFilename } from '@/services/encryptedBackupService';

export function BackupPanel({ page }: { page: string }) {
  const businessId = useAppStore(state => state.activeBusinessId);
  const [legacyConfirmation,setLegacyConfirmation] = useState('');
  const [busy, setBusy] = useState(false); const lock = useRef(false);
  const [error, setError] = useState(''); const [message, setMessage] = useState('');
  const [history, setHistory] = useState<BackupEvent[]>([]);
  const [selected, setSelected] = useState<{ name: string; bytes: Uint8Array; preview: BackupPreview } | null>(null);
  const [confirmation, setConfirmation] = useState('');
  const [recoveryKey, setRecoveryKey] = useState('');
  const [savedKey, setSavedKey] = useState('');
  const [plaintextConfirmation, setPlaintextConfirmation] = useState('');
  const [encryptedFile, setEncryptedFile] = useState<{ name: string; bytes: Uint8Array } | null>(null);
  const restored = useRef(false);
  const [wasRestored, setWasRestored] = useState(false);
  const focused = useRef(true);
  useFocusEffect(useCallback(() => { focused.current = true; return () => { focused.current = false; setRecoveryKey(''); setSavedKey(''); }; },[]));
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
    await useExperienceStore.getState().hydrate();
    router.replace(bootstrap.activeBusinessId ? '/' : '/business-profile');
  };
  return <>
    <AppText>{BACKUP_CONTENTS} Keep backups and recovery keys in separate safe locations.</AppText>
    {page === 'backup' && <>
      <AppButton label="Prepare encrypted backup" loading={busy} onPress={() => run(async () => { setRecoveryKey(''); setSavedKey(''); const key = await generateRecoveryKey(); if (focused.current) setRecoveryKey(key); })}/>
      {!!recoveryKey && <Card>
        <AppText>Save this recovery key separately. Anyone with the key can open the backup. A lost key cannot be recovered.</AppText>
        <AppText selectable>{recoveryKey}</AppText>
        <AppTextInput label="Type SAVED after saving the recovery key" value={savedKey} onChangeText={setSavedKey}/>
        <AppButton label="Export encrypted backup" loading={busy} onPress={() => run(async () => {
          if (savedKey !== 'SAVED') throw new Error('Save the recovery key and type SAVED before exporting.');
          const bytes = await encryptBackup(await createWorkspaceBackup(), recoveryKey);
          setRecoveryKey(''); setSavedKey('');
          const name = `tradebase-${new Date().toISOString().replace(/[:.]/g, '-')}.tbbackup`;
          await deliverFile(name, bytes, 'application/octet-stream');
          await recordBackupEvent('export_requested', name);
          setMessage('Encrypted export requested. Retain the file and its separately saved recovery key. A share request does not confirm a saved copy.');
        })}/>
        <AppButton label="Cancel and clear key" variant="secondary" onPress={() => { setRecoveryKey(''); setSavedKey(''); }}/>
      </Card>}
      <AppText>Unencrypted export is available for compatibility or when encryption is unavailable. It exposes private financial data.</AppText>
      <AppTextInput label="Type UNENCRYPTED to allow an unencrypted export" value={plaintextConfirmation} onChangeText={setPlaintextConfirmation}/>
      <AppButton label="Export unencrypted workspace backup" loading={busy} onPress={() => run(async () => {
        if (plaintextConfirmation !== 'UNENCRYPTED') throw new Error('Type UNENCRYPTED to confirm export of private data without encryption.');
        const bytes = await createWorkspaceBackup();
        const name = `tradebase-${new Date().toISOString().replace(/[:.]/g, '-')}.tbworkspace`;
        await deliverFile(name, bytes, 'application/octet-stream');
        setPlaintextConfirmation('');
        await recordBackupEvent('export_requested', name);
        setMessage('Export requested. Keep the downloaded file or save a copy from the share dialog. Closing that dialog does not confirm a saved copy.');
      })}/>
      <AppButton label="Restore backup" variant="secondary" onPress={() => { setRecoveryKey(''); setSavedKey(''); router.push('/backup/restore'); }}/>
      <AppButton label="Backup history" variant="secondary" onPress={() => { setRecoveryKey(''); setSavedKey(''); router.push('/backup/history'); }}/>
      {!!businessId && <AttachmentPanel key={businessId} businessId={businessId}/>}
    </>}
    {page === 'restore' && <>
      <AppText>Restoring replaces ALL businesses, transactions, preferences and managed attachment references on this device. A backup that would discard saved synchronization history is refused. A complete unencrypted recovery archive, including existing managed files, is saved in app storage before replacement and retained on failure. Export your current workspace first. Backups must use the same schema version. Limits: database 32 MiB, attachments 64 MiB total, 10 MiB per file and 1000 attachment records.</AppText>
      <FilePicker label="Choose backup file" maxBytes={MAX_PORTABLE_BACKUP_BYTES} accept=".tbbackup,.tbworkspace,.db,.sqlite,.sqlite3" disabled={busy}
        onPickStart={() => { setSelected(null); setEncryptedFile(null); setRecoveryKey(''); setConfirmation(''); setLegacyConfirmation(''); restored.current = false; setWasRestored(false); setError(''); setMessage(''); }}
        onError={cause => setError(cause.message)} onPick={file => run(async () => {
        if (validateBackupFilename(file.name) === 'encrypted') { setEncryptedFile(file); return; }
        setSelected({ ...file, preview: await previewBackup(file.bytes) });
      })}/>
      <AppButton label="Preview latest local recovery snapshot" variant="secondary" loading={busy} onPress={() => run(async () => {
        setSelected(null); setEncryptedFile(null); setRecoveryKey(''); setConfirmation(''); setLegacyConfirmation(''); restored.current = false; setWasRestored(false);
        const file = await loadLatestRecoverySnapshot();
        if (!file) throw new Error('No local recovery snapshot is available.');
        setSelected({ ...file, preview: await previewBackup(file.bytes) });
      })}/>
      {encryptedFile && <Card>
        <AppText>{encryptedFile.name}</AppText>
        <AppTextInput label="Recovery key" value={recoveryKey} onChangeText={setRecoveryKey} autoCapitalize="none" autoCorrect={false} secureTextEntry/>
        <AppButton label="Decrypt and preview" loading={busy} onPress={() => run(async () => {
          const bytes = await decryptBackup(encryptedFile.bytes, recoveryKey);
          setRecoveryKey('');
          setSelected({ name: encryptedFile.name, bytes, preview: await previewBackup(bytes) });
          setEncryptedFile(null);
        })}/>
      </Card>}
      {selected && <Card>
        <AppText variant="label">{selected.name}</AppText>
        <AppText>{selected.preview.bytes} bytes · schema {selected.preview.schemaVersion} · {selected.preview.businesses.length} businesses · {selected.preview.attachmentCount} managed attachments</AppText>
        {selected.preview.externalAttachments === 'excluded' && <><AppText>This is a legacy raw database with no managed attachment records. Type LEGACY to explicitly allow restoring it.</AppText><AppTextInput label="Legacy raw database permission" value={legacyConfirmation} onChangeText={setLegacyConfirmation}/></>}
        {selected.preview.businesses.map(b => <AppText key={b.id}>{b.name}</AppText>)}
        <AppTextInput label="Type RESTORE to replace this workspace" value={confirmation} onChangeText={setConfirmation}/>
        <AppButton label={wasRestored ? 'Reload restored workspace' : 'Replace entire workspace'} loading={busy} onPress={() => run(async () => {
          if (confirmation !== 'RESTORE') throw new Error('Type RESTORE to confirm replacement of the entire workspace.');
          if (!restored.current) { await restoreBackup(selected.bytes,{ allowLegacyRaw: legacyConfirmation === 'LEGACY' }); restored.current = true; setWasRestored(true); await recordBackupEvent('restored', selected.name); }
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
