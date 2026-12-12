import { inReadTransaction, inWriteTransaction, type DatabaseTransaction } from '@/database/client';
import { newUuid } from '@/database/ids';
import type { EvidenceRow } from '@/sync/evidence';
import { finishPosting, startPosting, type PostingContext } from './postingSupport';

export interface ManagedWarehouse {
  id: string; name: string; address: string; city: string; isDefault: number; archivedAt: string | null;
}
type WarehouseResult = { id: string; number: string; totalMinor: number };

export async function listManagedWarehouses(businessId: string): Promise<ManagedWarehouse[]> {
  return inReadTransaction(tx => tx.getAllAsync<ManagedWarehouse>(
    'SELECT id,name,address,city,is_default AS isDefault,archived_at AS archivedAt FROM warehouses WHERE business_id=? ORDER BY archived_at IS NOT NULL,name', businessId));
}

async function warehouseBefore(tx: DatabaseTransaction, businessId: string, id: string, archived = false) {
  const row = await tx.getFirstAsync<EvidenceRow & { id: string; name: string; is_default: number }>(`SELECT * FROM warehouses
    WHERE business_id=? AND id=? AND archived_at IS ${archived ? 'NOT ' : ''}NULL`, businessId, id);
  if (!row) throw new Error('Warehouse is unavailable in this business.');
  return row;
}

export async function updateWarehouse(input: PostingContext & { warehouseId: string; name: string; address: string; city: string }): Promise<WarehouseResult> {
  if (!input.name.trim()) throw new Error('Warehouse name is required.');
  return inWriteTransaction(async tx => {
    const now = new Date().toISOString();
    const started = await startPosting<WarehouseResult>(tx, input, 'warehouse.update', now);
    if (started.saved) return started.saved;
    const before = await warehouseBefore(tx, input.businessId, input.warehouseId);
    if (await tx.getFirstAsync('SELECT id FROM warehouses WHERE business_id=? AND id<>? AND name=? COLLATE NOCASE AND archived_at IS NULL', input.businessId, input.warehouseId, input.name.trim())) throw new Error('A warehouse with this name already exists.');
    await tx.runAsync('UPDATE warehouses SET name=?,address=?,city=? WHERE business_id=? AND id=?', input.name.trim(), input.address.trim(), input.city.trim(), input.businessId, input.warehouseId);
    const result = { id: input.warehouseId, number: input.name.trim(), totalMinor: 0 };
    await finishPosting(tx, input, 'warehouse.updated', 'warehouse', result, now, result.id, before);
    return result;
  });
}

export async function setDefaultWarehouse(input: PostingContext & { warehouseId: string }): Promise<WarehouseResult> {
  return inWriteTransaction(async tx => {
    const now = new Date().toISOString();
    const started = await startPosting<WarehouseResult>(tx, input, 'warehouse.set-default', now);
    if (started.saved) return started.saved;
    const row = await warehouseBefore(tx, input.businessId, input.warehouseId);
    const previous = await tx.getFirstAsync<{ value_json: string; id: string }>(`SELECT s.value_json,w.id
      FROM business_settings s JOIN warehouses w ON w.business_id=s.business_id AND w.is_default=1 AND w.archived_at IS NULL
      WHERE s.business_id=? AND s.key='default_warehouse_id'`, input.businessId);
    const previousId = previous && JSON.parse(previous.value_json) === previous.id ? previous.id : null;
    // Clear first to respect the existing unique active-default index.
    await tx.runAsync('UPDATE warehouses SET is_default=0 WHERE business_id=? AND is_default=1', input.businessId);
    await tx.runAsync('UPDATE warehouses SET is_default=1 WHERE business_id=? AND id=?', input.businessId, row.id);
    await tx.runAsync(`INSERT INTO business_settings (business_id,key,value_json,updated_at) VALUES (?,'default_warehouse_id',?,?)
      ON CONFLICT(business_id,key) DO UPDATE SET value_json=excluded.value_json,updated_at=excluded.updated_at`, input.businessId, JSON.stringify(row.id), now);
    const result = { id: row.id, number: row.name, totalMinor: 0 };
    await finishPosting(tx, input, 'warehouse.default_changed', 'warehouse', result, now, result.id,
      { ...row, previous_default_warehouse_id: previousId });
    return result;
  });
}

export async function archiveWarehouse(input: PostingContext & { warehouseId: string }): Promise<WarehouseResult> {
  return inWriteTransaction(async tx => {
    const now = new Date().toISOString();
    const started = await startPosting<WarehouseResult>(tx, input, 'warehouse.archive', now);
    if (started.saved) return started.saved;
    const row = await warehouseBefore(tx, input.businessId, input.warehouseId);
    const setting = await tx.getFirstAsync<{ value: string }>("SELECT value_json AS value FROM business_settings WHERE business_id=? AND key='default_warehouse_id'", input.businessId);
    if (row.is_default || (setting && JSON.parse(setting.value) === row.id)) throw new Error('Choose another default warehouse before archiving this warehouse.');
    const stock = await tx.getFirstAsync(`SELECT catalog_item_id FROM stock_balances WHERE business_id=? AND warehouse_id=? AND (quantity_milli<>0 OR inventory_value_minor<>0)
      UNION ALL SELECT catalog_item_id FROM stock_movements WHERE business_id=? AND warehouse_id=? GROUP BY catalog_item_id HAVING SUM(quantity_delta_milli)<>0 OR SUM(value_delta_minor)<>0 LIMIT 1`, input.businessId, row.id, input.businessId, row.id);
    if (stock) throw new Error('Move or reconcile all stock and inventory value before archiving this warehouse.');
    const draft = await tx.getFirstAsync(`SELECT id FROM invoices WHERE business_id=? AND warehouse_id=? AND state='draft'
      UNION ALL SELECT id FROM purchases WHERE business_id=? AND warehouse_id=? AND state='draft' LIMIT 1`, input.businessId, row.id, input.businessId, row.id);
    if (draft) throw new Error('Resolve draft documents before archiving this warehouse.');
    await tx.runAsync('UPDATE warehouses SET archived_at=?,is_default=0 WHERE business_id=? AND id=?', now, input.businessId, row.id);
    const result = { id: row.id, number: row.name, totalMinor: 0 };
    await finishPosting(tx, input, 'warehouse.archived', 'warehouse', result, now, result.id, row);
    return result;
  });
}

export async function restoreWarehouse(input: PostingContext & { warehouseId: string }): Promise<WarehouseResult> {
  return inWriteTransaction(async tx => {
    const now = new Date().toISOString();
    const started = await startPosting<WarehouseResult>(tx, input, 'warehouse.restore', now);
    if (started.saved) return started.saved;
    const row = await warehouseBefore(tx, input.businessId, input.warehouseId, true);
    if (await tx.getFirstAsync('SELECT id FROM warehouses WHERE business_id=? AND name=? COLLATE NOCASE AND archived_at IS NULL', input.businessId, row.name)) {
      throw new Error('An active warehouse uses this name. Rename it before restoring this warehouse.');
    }
    await tx.runAsync('UPDATE warehouses SET archived_at=NULL,is_default=0 WHERE business_id=? AND id=?', input.businessId, row.id);
    const result = { id: row.id, number: row.name, totalMinor: 0 };
    await finishPosting(tx, input, 'warehouse.restored', 'warehouse', result, now, result.id, row);
    return result;
  });
}

export async function createWarehouse(input: PostingContext & { name: string; address?: string; city?: string }): Promise<{ id: string; number: string; totalMinor: number }> {
  if (!input.name.trim()) throw new Error('Warehouse name is required.');
  return inWriteTransaction(async tx => {
    const now = new Date().toISOString();
    const started = await startPosting<{ id: string; number: string; totalMinor: number }>(tx, input, 'warehouse.create', now);
    if (started.saved) return started.saved;
    if (await tx.getFirstAsync('SELECT id FROM warehouses WHERE business_id=? AND name=? COLLATE NOCASE AND archived_at IS NULL', input.businessId, input.name.trim())) throw new Error('A warehouse with this name already exists.');
    const result = { id: newUuid(), number: input.name.trim(), totalMinor: 0 };
    await tx.runAsync('INSERT INTO warehouses (id,business_id,name,address,city,is_default,created_at) VALUES (?,?,?,?,?,0,?)', result.id, input.businessId, result.number, input.address?.trim() ?? '', input.city?.trim() ?? '', now);
    await finishPosting(tx, input, 'warehouse.created', 'warehouse', result, now);
    return result;
  });
}
