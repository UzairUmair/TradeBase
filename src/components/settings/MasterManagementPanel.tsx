import { SceneArt } from '@/components/brand/SceneArt';
import { useCallback, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { router, useFocusEffect } from 'expo-router';
import { AppButton, AppText, AppTextInput, Card, EmptyState, SegmentedControl, SelectField } from '@/components/ui';
import { useDataActions } from '@/hooks/useData';
import {
  archiveCatalogItem, restoreCatalogItem, archiveCategory, restoreCategory,
  createOrUpdateCategory, createOrUpdateUnit, listCatalogMasters,
} from '@/services/masterDataService';
import { readCatalog } from './catalogRead';
import type { CategoryKind } from '@/repositories/masterDataRepository';

type Section = 'product' | 'service' | 'category' | 'unit';
type Editor = { id?: string; name: string; kind: CategoryKind; shortName: string };
const emptyEditor = (): Editor => ({ name: '', kind: 'product', shortName: '' });

export function MasterManagementPanel({ businessId }: { businessId: string }) {
  const { t } = useTranslation('commerceV2');
  const actions = useDataActions();
  const [data, setData] = useState<Awaited<ReturnType<typeof listCatalogMasters>> | null>(null);
  const [section, setSection] = useState<Section>('product');
  const [editor, setEditor] = useState<Editor>(emptyEditor);
  const [confirmId, setConfirmId] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const needsReload = useRef(false);
  const lock = useRef(false);
  useFocusEffect(useCallback(() => {
    if (lock.current || needsReload.current) return;
    let active = true;
    setData(null);
    setError('');
    setConfirmId(null);
    listCatalogMasters(businessId).then(value => {
      if (active) setData(value);
    }).catch(() => {
      if (active) setError(t('common:states.errorTitle'));
    });
    return () => { active = false; };
  }, [businessId, t]));
  const run = async (work?: () => Promise<unknown>) => {
    if (lock.current) return;
    lock.current = true; setBusy(true); setError('');
    let committed = needsReload.current;
    try {
      if (work) {
        await work(); committed = true;
        setEditor(emptyEditor()); setConfirmId(null); needsReload.current = true; setData(null);
      }
      const next = await readCatalog(() => listCatalogMasters(businessId), committed ? actions.refresh : undefined);
      setData(next);
      needsReload.current = false;
    } catch (cause) {
      if (committed) setError('Saved locally. Reload records to continue.');
      else if (work && cause instanceof Error) setError(cause.message);
      else setError(t('common:states.errorTitle'));
    }
    finally { lock.current = false; setBusy(false); }
  };
  const disabled = busy || !data;
  return <>

    {(section === 'product' || section === 'service') && <SegmentedControl value={section}
      options={[{value:'product',label:t('productsLabel')},{value:'service',label:t('servicesLabel')}]}
      onChange={value=>{ if(!lock.current){setSection(value);setConfirmId(null);setEditor(emptyEditor());} }}/>}
    <SelectField label={t('manageLabel')} value={section} options={[
      { value: 'product', label: t('productsLabel') }, { value: 'service', label: t('servicesLabel') },
      { value: 'category', label: t('categoriesLabel') }, { value: 'unit', label: t('unitsLabel') },
    ]} onChange={value => { if (!lock.current) { setSection(value as Section); setEditor(emptyEditor()); setConfirmId(null); } }} />
    {!!error && <AppText color="danger">{error}</AppText>}
    {!!error && !data && <AppButton label={t('retryLabel')} variant="secondary" loading={busy} onPress={() => run()} />}
    {!data && !error && <AppText>{t('common:states.loading')}</AppText>}
    {data && (section === 'product' || section === 'service') && <>

      {data?.items.filter(row => row.itemType === section).map(row => <Card key={row.id}>
        <AppText variant="h3">{row.name}</AppText>
        <AppText>{row.sku || 'No SKU'} · {row.archivedAt ? 'Archived' : 'Active'}</AppText>
        {row.archivedAt ? <AppButton label={`Restore ${row.name}`} variant="secondary" disabled={disabled} onPress={() => run(() => restoreCatalogItem(businessId, row.id))} /> : <>
          {row.itemType === 'service' && <AppButton label={`Edit ${row.name}`} variant="secondary" disabled={disabled} onPress={() => router.push(`/services/${row.id}/edit` as never)} />}
          {row.itemType === 'product' && <AppButton label={`Variants for ${row.name}`} variant="secondary" disabled={disabled} onPress={() => router.push(`/products/${row.id}/variants` as never)} />}
          <AppButton label={confirmId === row.id ? `Confirm archive ${row.name}` : `Archive ${row.name}`} variant="secondary" disabled={disabled} onPress={() => confirmId === row.id ? run(() => archiveCatalogItem(businessId, row.id)) : setConfirmId(row.id)} />
          {confirmId === row.id && <AppButton label="Keep item" variant="secondary" disabled={busy} onPress={() => setConfirmId(null)} />}
        </>}
      </Card>)}
      {!data.items.some(row => row.itemType === section) && <EmptyState artwork={<SceneArt kind="products"/>} message="" title={t(section==='product'?'emptyProducts':'emptyServices')} />}
      <AppButton label={t(section==='product'?'nav:create.addProduct':'newServiceAction')} disabled={disabled} onPress={()=>router.push(section==='product'?'/products/new':'/services/new')}/>
    </>}
    {data && (section === 'category' || section === 'unit') && <>
      <AppText>{section === 'category' ? 'Used categories cannot change kind. Reassign active references before archiving. Restore a category before restoring its items.' : 'Used units cannot change abbreviation. Unit archiving is not available; units are retained for existing records.'}</AppText>
      <Card>
        <AppText variant="h3">{editor.id ? 'Edit' : 'Create'} {section}</AppText>
        <AppTextInput label="Name" value={editor.name} editable={!disabled} onChangeText={name => setEditor({ ...editor, name })} />
        {section === 'category' ? <SelectField label="Kind" value={editor.kind} options={['product','service','expense','customer','supplier'].map(value => ({ value, label: value.charAt(0).toUpperCase() + value.slice(1) }))} onChange={kind => { if (!lock.current) setEditor({ ...editor, kind: kind as CategoryKind }); }} /> : <AppTextInput label="Abbreviation" value={editor.shortName} editable={!disabled} onChangeText={shortName => setEditor({ ...editor, shortName })} />}
        <AppButton label={editor.id ? 'Save changes' : `Create ${section}`} loading={busy} disabled={disabled} onPress={() => run(() => section === 'category' ? createOrUpdateCategory(businessId, { name: editor.name, kind: editor.kind }, editor.id) : createOrUpdateUnit(businessId, { name: editor.name, shortName: editor.shortName }, editor.id))} />
        {editor.id && <AppButton label="Cancel edit" variant="secondary" disabled={busy} onPress={() => setEditor(emptyEditor())} />}
      </Card>
      {section === 'category' && data?.categories.map(row => <Card key={row.id}>
        <AppText variant="h3">{row.name}</AppText><AppText>{row.kind} · {row.archivedAt ? 'Archived' : 'Active'}</AppText>
        {!row.archivedAt && <AppButton label={`Edit ${row.name}`} variant="secondary" disabled={disabled} onPress={() => { setEditor({ id: row.id, name: row.name, kind: row.kind, shortName: '' }); setConfirmId(null); }} />}
        {row.archivedAt ? <AppButton label={`Restore ${row.name}`} variant="secondary" disabled={disabled} onPress={() => run(() => restoreCategory(businessId, row.id))} /> : <>
          <AppButton label={confirmId === row.id ? `Confirm archive ${row.name}` : `Archive ${row.name}`} variant="secondary" disabled={disabled} onPress={() => confirmId === row.id ? run(() => archiveCategory(businessId, row.id)) : setConfirmId(row.id)} />
          {confirmId === row.id && <AppButton label="Keep category" variant="secondary" disabled={busy} onPress={() => setConfirmId(null)} />}
        </>}
      </Card>)}
      {section === 'unit' && data?.units.map(row => <Card key={row.id}>
        <AppText variant="h3">{row.name}</AppText><AppText>{row.shortName}</AppText>
        <AppButton label={`Edit ${row.name}`} variant="secondary" disabled={disabled} onPress={() => setEditor({ id: row.id, name: row.name, shortName: row.shortName, kind: 'product' })} />
      </Card>)}
    </>}
  </>;
}
