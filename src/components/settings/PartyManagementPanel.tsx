import { useEffect, useRef, useState } from 'react';
import { AppButton, AppText, Card, SelectField } from '@/components/ui';
import { useData, useDataActions } from '@/hooks/useData';
import { assignPartyCategory, listCatalogMasters, listManagedParties, removeParty, restoreArchivedParty, type ManagedCategory, type ManagedParty } from '@/services/masterDataService';

export function PartyManagementPanel() {
  const db = useData(); const actions = useDataActions();
  const [kind, setKind] = useState<'customer' | 'supplier'>('customer');
  const [rows, setRows] = useState<ManagedParty[]>([]); const [error, setError] = useState('');
  const [categories, setCategories] = useState<ManagedCategory[]>([]);
  const [busy, setBusy] = useState(false); const [attempt, setAttempt] = useState(0); const lock = useRef(false);
  useEffect(() => {
    let active = true;
    Promise.all([listManagedParties(db.business.id, kind), listCatalogMasters(db.business.id)]).then(([value, masters]) => { if (active) { setRows(value); setCategories(masters.categories.filter(category => category.kind === kind && !category.archivedAt)); setError(''); } }).catch(cause => { if (active) setError(String(cause)); });
    return () => { active = false; };
  }, [db.business.id, kind, attempt]);
  const change = async (row: ManagedParty, categoryId?: string) => {
    if (lock.current) return;
    lock.current = true; setBusy(true); setError('');
    try {
      if (categoryId !== undefined) await assignPartyCategory(db.business.id, kind, row.id, categoryId || null);
      else if (row.archivedAt) await restoreArchivedParty(db.business.id, kind, row.id);
      else await removeParty(db.business.id, kind, row.id);
      setRows(await listManagedParties(db.business.id, kind));
      await actions.refresh();
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Could not update this record.'); }
    finally { lock.current = false; setBusy(false); }
  };
  return <>
    <AppText>Archive settled contacts to remove them from active lists. Balances, advances, open documents and active quotations must be resolved first. Restore a contact here whenever needed; history is retained.</AppText>
    <SelectField label="Record type" value={kind} onChange={value => { if (!lock.current) { setRows([]); setError(''); setKind(value as 'customer' | 'supplier'); } }} options={[{ value: 'customer', label: 'Customers' }, { value: 'supplier', label: 'Suppliers' }]} />
    {!!error && <AppText color="danger">{error}</AppText>}
    <AppButton label="Reload contacts" variant="secondary" disabled={busy} onPress={() => setAttempt(value => value + 1)} />
    {rows.map(row => <Card key={row.id}><AppText variant="label">{row.name}</AppText><AppText>{row.code} · {row.archivedAt ? 'Archived' : 'Active'}</AppText>
      {!row.archivedAt && <SelectField label={`Category for ${row.name}`} value={row.categoryId ?? ''} options={[{ value: '', label: 'Uncategorized' }, ...categories.map(category => ({ value: category.id, label: category.name }))]} onChange={value => { if (!lock.current) void change(row, value); }} />}
      <AppButton label={row.archivedAt ? `Restore ${row.name}` : `Archive ${row.name}`} variant="secondary" disabled={busy} onPress={() => change(row)} /></Card>)}
    {!rows.length && !error && <AppText>No contacts in this business.</AppText>}
  </>;
}
