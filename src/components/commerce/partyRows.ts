import type { Party } from '@/types';

type Contact = Pick<Party, 'id' | 'name' | 'phone' | 'contactPerson' | 'city'>;

export function partyRows(
  parties: readonly Contact[], search: string, due: boolean,
  summary: (id: string) => { outstanding: number; advanceCredit: number },
) {
  const query = search.trim().toLowerCase();
  return parties
    .filter(p => [p.name, p.phone].join(' ').toLowerCase().includes(query))
    .map(party => {
      const { outstanding, advanceCredit } = summary(party.id);
      return { party, outstanding, advanceCredit };
    })
    .filter(row => !due || row.outstanding > 0);
}
