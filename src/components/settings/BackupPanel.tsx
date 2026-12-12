import { useCallback, useEffect, useRef, useState } from 'react';
import { router, useFocusEffect } from 'expo-router';
import { useTranslation } from 'react-i18next';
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
import { decryptBackup, encryptBackup, generateRecoveryKey, MAX_PORTABLE_BACKUP_BYTES, validateBackupFilename } from '@/services/encryptedBackupService';

export function BackupPanel({ page, onRestore }: { page: string; onRestore?: () => Promise<void> }) {
  const { t } = useTranslation();
  const businessId = useAppStore(state => state.activeBusinessId);
  const [legacyConfirmation,setLegacyConfirmation] = useState('');
  const [task, setTask] = useState<string>(); const busy = !!task; const lock = useRef(false);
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
  const run = async (key: string, work: () => Promise<void>) => {
    if (lock.current) return; lock.current = true; setTask(key); setError(''); setMessage('');
    try { await work(); } catch (cause) { setError(cause instanceof Error ? cause.message : t('recovery.failed')); }
    finally { lock.current = false; setTask(undefined); }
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
    <Card><AppText>{t('recovery.localOnly')}</AppText></Card>
    <AppText>{t('recovery.contents')}</AppText>
    {page === 'backup' && <>
      <AppButton label={t('recovery.prepare')} disabled={busy} loading={task === 'prepare'} onPress={() => run('prepare', async () => { setRecoveryKey(''); setSavedKey(''); const key = await generateRecoveryKey(); if (focused.current) setRecoveryKey(key); })}/>
      {!!recoveryKey && <Card>
        <AppText>{t('recovery.keyHelp')}</AppText>
        <AppText selectable>{recoveryKey}</AppText>
        <AppTextInput label={t('recovery.savedKeyLabel')} value={savedKey} onChangeText={setSavedKey}/>
        <AppButton label={t('recovery.exportEncrypted')} disabled={busy} loading={task === 'encrypted'} onPress={() => run('encrypted', async () => {
          if (savedKey !== 'SAVED') throw new Error(t('recovery.savedKeyRequired'));
          const bytes = await encryptBackup(await createWorkspaceBackup(), recoveryKey);
          setRecoveryKey(''); setSavedKey('');
          const name = `tradebase-${new Date().toISOString().replace(/[:.]/g, '-')}.tbbackup`;
          await deliverFile(name, bytes, 'application/octet-stream');
          await recordBackupEvent('export_requested', name);
          setMessage(t('recovery.encryptedRequested'));
        })}/>
        <AppButton label={t('recovery.clearKey')} variant="secondary" onPress={() => { setRecoveryKey(''); setSavedKey(''); }}/>
      </Card>}
      <AppText>{t('recovery.unencryptedHelp')}</AppText>
      <AppTextInput label={t('recovery.unencryptedLabel')} value={plaintextConfirmation} onChangeText={setPlaintextConfirmation}/>
      <AppButton label={t('recovery.exportUnencrypted')} disabled={busy} loading={task === 'plain'} onPress={() => run('plain', async () => {
        if (plaintextConfirmation !== 'UNENCRYPTED') throw new Error(t('recovery.unencryptedRequired'));
        const bytes = await createWorkspaceBackup();
        const name = `tradebase-${new Date().toISOString().replace(/[:.]/g, '-')}.tbworkspace`;
        await deliverFile(name, bytes, 'application/octet-stream');
        setPlaintextConfirmation('');
        await recordBackupEvent('export_requested', name);
        setMessage(t('recovery.exportRequested'));
      })}/>
      <AppButton label={t('recovery.restore')} variant="secondary" onPress={() => { setRecoveryKey(''); setSavedKey(''); router.push('/backup/restore'); }}/>
      <AppButton label={t('recovery.history')} variant="secondary" onPress={() => { setRecoveryKey(''); setSavedKey(''); router.push('/backup/history'); }}/>
      {!!businessId && <AttachmentPanel key={businessId} businessId={businessId}/>}
    </>}
    {page === 'restore' && <>
      <AppText>{t('recovery.restoreHelp')}</AppText>
      <FilePicker label={t('recovery.chooseFile')} maxBytes={MAX_PORTABLE_BACKUP_BYTES} accept=".tbbackup,.tbworkspace,.db,.sqlite,.sqlite3" disabled={busy}
        onPickStart={() => { setSelected(null); setEncryptedFile(null); setRecoveryKey(''); setConfirmation(''); setLegacyConfirmation(''); restored.current = false; setWasRestored(false); setError(''); setMessage(''); }}
        onError={cause => setError(cause.message)} onPick={file => run('pick', async () => {
        if (validateBackupFilename(file.name) === 'encrypted') { setEncryptedFile(file); return; }
        setSelected({ ...file, preview: await previewBackup(file.bytes) });
      })}/>
      <AppButton label={t('recovery.previewSnapshot')} variant="secondary" disabled={busy} loading={task === 'preview'} onPress={() => run('preview', async () => {
        setSelected(null); setEncryptedFile(null); setRecoveryKey(''); setConfirmation(''); setLegacyConfirmation(''); restored.current = false; setWasRestored(false);
        const file = await loadLatestRecoverySnapshot();
        if (!file) throw new Error(t('recovery.noSnapshot'));
        setSelected({ ...file, preview: await previewBackup(file.bytes) });
      })}/>
      {encryptedFile && <Card>
        <AppText>{encryptedFile.name}</AppText>
        <AppTextInput label={t('recovery.key')} value={recoveryKey} onChangeText={setRecoveryKey} autoCapitalize="none" autoCorrect={false} secureTextEntry/>
        <AppButton label={t('recovery.decrypt')} disabled={busy} loading={task === 'decrypt'} onPress={() => run('decrypt', async () => {
          const bytes = await decryptBackup(encryptedFile.bytes, recoveryKey);
          setRecoveryKey('');
          setSelected({ name: encryptedFile.name, bytes, preview: await previewBackup(bytes) });
          setEncryptedFile(null);
        })}/>
      </Card>}
      {selected && <Card>
        <AppText variant="label">{selected.name}</AppText>
        <AppText>{t('recovery.preview', { bytes: selected.preview.bytes, schema: selected.preview.schemaVersion, businesses: selected.preview.businesses.length, attachments: selected.preview.attachmentCount })}</AppText>
        {selected.preview.externalAttachments === 'excluded' && <><AppText>{t('recovery.legacyHelp')}</AppText><AppTextInput label={t('recovery.legacyLabel')} value={legacyConfirmation} onChangeText={setLegacyConfirmation}/></>}
        {selected.preview.businesses.map(b => <AppText key={b.id}>{b.name}</AppText>)}
        {!!selected.preview.billingReviewIds?.length && <AppText>{t('recovery.billingReview')}</AppText>}
        <AppTextInput label={t('recovery.restoreLabel')} value={confirmation} onChangeText={setConfirmation}/>
        <AppButton label={t(wasRestored ? 'recovery.reload' : 'recovery.replace')} disabled={busy} loading={task === 'restore'} onPress={() => run('restore', async () => {
          if (confirmation !== 'RESTORE') throw new Error(t('recovery.restoreRequired'));
          if (!restored.current) { await restoreBackup(selected.bytes,{ allowLegacyRaw: legacyConfirmation === 'LEGACY' }); restored.current = true; setWasRestored(true); await recordBackupEvent('restored', selected.name); }
          await (onRestore ?? reload)();
        })}/>
      </Card>}
    </>}
    {page === 'history' && <>
      <AppText>{t('recovery.historyHelp')}</AppText>
      {!history.length && <AppText>{t('recovery.noHistory')}</AppText>}
      {history.map((event, index) => <Card key={`${event.at}-${index}`}><AppText>{t(event.action === 'restored' ? 'recovery.restored' : 'recovery.requested')} · {event.at}</AppText><AppText>{event.name}</AppText></Card>)}
    </>}
    {!!error && <AppText color="danger">{error}</AppText>}
    {!!message && <AppText>{message}</AppText>}
  </>;
}
