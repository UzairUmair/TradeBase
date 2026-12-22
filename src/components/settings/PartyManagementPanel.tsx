import { useCallback, useRef, useState } from 'react';
import { AppButton, AppText, Card, SelectField } from '@/components/ui';
import { useData, useDataActions } from '@/hooks/useData';
import { assignPartyCategory, listCatalogMasters, listManagedParties, removeParty, restoreArchivedParty, type ManagedParty } from '@/services/masterDataService';

import { useSettingsTargetRead } from './useSettingsTargetRead';

export function PartyManagementPanel() {
  const businessId = useData().business.id;
  return <PartyList key={businessId} businessId={businessId}/>;
}

function PartyList({ businessId }: { businessId: string }) {
  const actions = useDataActions();
  const [kind, setKind] = useState<'customer' | 'supplier'>('customer');
  const [error, setError] = useState('');
  const [action, setAction] = useState('');
  const lock = useRef(false);
  const load = useCallback(async () => {
    const [rows, masters] = await Promise.all([listManagedParties(businessId, kind), listCatalogMasters(businessId)]);
    return { rows, categories: masters.categories.filter(category => category.kind === kind && !category.archivedAt) };
  }, [businessId, kind]);
  const { result, reload } = useSettingsTargetRead(businessId.trim() ? JSON.stringify([businessId,kind]) : null, load);
  const busy = !!action;
  const change = async (row: ManagedParty, categoryId?: string) => {
    if (lock.current) return;
    lock.current = true; setAction(categoryId !== undefined ? `category:${row.id}` : `status:${row.id}`); setError('');
    try {
      if (categoryId !== undefined) await assignPartyCategory(businessId, kind, row.id, categoryId || null);
      else if (row.archivedAt) await restoreArchivedParty(businessId, kind, row.id);
      else await removeParty(businessId, kind, row.id);
      await reload();
      await actions.refresh();
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Could not update this record.'); }
    finally { lock.current = false; setAction(''); }
  };
  return <>
    <AppText>Archive settled contacts to remove them from active lists. Balances, advances, open documents and active quotations must be resolved first. Restore a contact here whenever needed; history is retained.</AppText>
    <SelectField label="Record type" disabled={busy} value={kind} onChange={value => { if (!lock.current) { setError(''); setKind(value as 'customer' | 'supplier'); } }} options={[{ value: 'customer', label: 'Customers' }, { value: 'supplier', label: 'Suppliers' }]} />
    {!!error && <AppText color="danger">{error}</AppText>}
    {result.status === 'invalid' && <AppText>Select a business to view contacts.</AppText>}
    {result.status === 'failed' && <AppText color="danger">{result.message}</AppText>}
    {result.status !== 'invalid' && <AppButton label="Reload contacts" variant="secondary" disabled={busy} loading={result.status === 'loading' && !busy} onPress={() => { setError(''); void reload(); }} />}
    {result.status === 'loading' && <AppText>Loading contacts…</AppText>}
    {result.status === 'ready' && result.data.rows.map(row => <Card key={row.id}><AppText variant="label">{row.name}</AppText><AppText>{row.code} · {row.archivedAt ? 'Archived' : 'Active'}</AppText>
      {!row.archivedAt && <SelectField disabled={busy} label={`Category for ${row.name}`} value={row.categoryId ?? ''} options={[{ value: '', label: 'Uncategorized' }, ...result.data.categories.map(category => ({ value: category.id, label: category.name }))]} onChange={value => { if (!lock.current) void change(row, value); }} />}
      {action === `category:${row.id}` && <AppText>Updating category…</AppText>}
      <AppButton loading={action === `status:${row.id}`} label={row.archivedAt ? `Restore ${row.name}` : `Archive ${row.name}`} variant="secondary" disabled={busy} onPress={() => change(row)} /></Card>)}
    {result.status === 'ready' && !result.data.rows.length && <AppText>No contacts in this business.</AppText>}
  </>;
}
