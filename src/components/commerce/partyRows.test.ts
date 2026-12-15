import { expect, it } from '@jest/globals';
import { partyRows } from './partyRows';

const contacts = ['Shop', 'Store'].map((name, index) => ({
  id: String(index), name, phone: `000${index}`, contactPerson: '', city: '',
}));
const summary = (id: string) => id === '0'
  ? { outstanding: 0, advanceCredit: 30 }
  : { outstanding: 12, advanceCredit: 0 };

it('trims and folds name searches and preserves advances on phone matches', () => {
  expect(partyRows(contacts, ' sHOp ', false, summary)).toEqual(partyRows(contacts, '0000', false, summary));
  expect(partyRows(contacts, '0000', false, summary)[0].advanceCredit).toBe(30);
});

it('combines the due filter with search and excludes advance-only contacts', () => {
  expect(partyRows(contacts, 'shop', true, summary)).toEqual([]);
  expect(partyRows(contacts, ' ', true, summary).map(row => row.party.name)).toEqual(['Store']);
  expect(partyRows(contacts, '', false, summary)).toHaveLength(2);
});
