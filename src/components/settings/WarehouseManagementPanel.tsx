import { useEffect, useRef, useState } from 'react';
import { AppButton, AppText, AppTextInput, Card } from '@/components/ui';
import { useDataActions } from '@/hooks/useData';
import { newUuid } from '@/database/ids';
import { archiveWarehouse, listManagedWarehouses, restoreWarehouse, setDefaultWarehouse, updateWarehouse, type ManagedWarehouse } from '@/services/warehouseService';

export function WarehouseManagementPanel({ businessId }: { businessId: string }) {
  const actions = useDataActions();
  const [rows, setRows] = useState<ManagedWarehouse[]>([]);
  const [editing, setEditing] = useState<ManagedWarehouse | null>(null);
  const [confirmId, setConfirmId] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [reload, setReload] = useState(0);
  const lock = useRef(false);
  useEffect(() => {
    let active = true;
    listManagedWarehouses(businessId).then(value => { if (active) setRows(value); }).catch(cause => { if (active) setError(String(cause)); });
    return () => { active = false; };
  }, [businessId, reload]);
  const run = async (work: (context: { businessId: string; operationId: string; transactionDate: string }) => Promise<unknown>) => {
    if (lock.current) return;
    lock.current = true; setBusy(true); setError('');
    let committed = false;
    try {
      await work({ businessId, operationId: newUuid(), transactionDate: new Date().toISOString().slice(0, 10) });
      committed = true; setEditing(null); setConfirmId(null);
      setRows(await listManagedWarehouses(businessId));
      await actions.refresh();
    } catch (cause) { setError(`${committed ? 'Saved locally. Reload warehouses to refresh the lists. ' : ''}${cause instanceof Error ? cause.message : 'Could not update warehouse.'}`); }
    finally { lock.current = false; setBusy(false); }
  };
  return <>
    <AppText>Edit warehouse details or choose the default for new documents. Archiving requires zero stock and inventory value, no draft documents, and another default warehouse. History is retained.</AppText>
    {!!error && <AppText color="danger">{error}</AppText>}
    <AppButton label="Reload warehouses" variant="secondary" disabled={busy} onPress={async () => {
      setError(''); setReload(value => value + 1);
      try { await actions.refresh(); } catch (cause) { setError(String(cause)); }
    }} />
    {editing && <Card>
      <AppText variant="h3">Edit warehouse</AppText>
      <AppTextInput label="Name" value={editing.name} editable={!busy} onChangeText={name => setEditing({ ...editing, name })} />
      <AppTextInput label="Address" value={editing.address} editable={!busy} onChangeText={address => setEditing({ ...editing, address })} />
      <AppTextInput label="City" value={editing.city} editable={!busy} onChangeText={city => setEditing({ ...editing, city })} />
      <AppButton label="Save warehouse" loading={busy} onPress={() => run(context => updateWarehouse({ ...context, warehouseId: editing.id, name: editing.name, address: editing.address, city: editing.city }))} />
      <AppButton label="Cancel edit" variant="secondary" disabled={busy} onPress={() => setEditing(null)} />
    </Card>}
    {rows.map(row => <Card key={row.id}>
      <AppText variant="h3">{row.name}</AppText>
      <AppText>{row.archivedAt ? 'Archived' : row.isDefault ? 'Default warehouse' : 'Active'}</AppText>
      {!!row.address && <AppText>{row.address}</AppText>}{!!row.city && <AppText>{row.city}</AppText>}
      {row.archivedAt ? <AppButton label={`Restore ${row.name}`} variant="secondary" disabled={busy}
        onPress={() => run(context => restoreWarehouse({ ...context, warehouseId: row.id }))} /> : <>
        <AppButton label={`Edit ${row.name}`} variant="secondary" disabled={busy} onPress={() => { setEditing({ ...row }); setConfirmId(null); }} />
        {!row.isDefault && <>
          <AppButton label={`Make ${row.name} default`} variant="secondary" disabled={busy} onPress={() => run(context => setDefaultWarehouse({ ...context, warehouseId: row.id }))} />
          <AppButton label={confirmId === row.id ? `Confirm archive ${row.name}` : `Archive ${row.name}`} variant="secondary" disabled={busy} onPress={() => confirmId === row.id ? run(context => archiveWarehouse({ ...context, warehouseId: row.id })) : setConfirmId(row.id)} />
          {confirmId === row.id && <AppButton label="Keep warehouse" variant="secondary" disabled={busy} onPress={() => setConfirmId(null)} />}
        </>}
      </>}
    </Card>)}
  </>;
}
