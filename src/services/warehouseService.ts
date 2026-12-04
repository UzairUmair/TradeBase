import { inWriteTransaction } from '@/database/client';
import { newUuid } from '@/database/ids';
import { finishPosting, startPosting, type PostingContext } from './postingSupport';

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
