import { useState } from 'react';
import { router, type Href } from 'expo-router';
import { Plus } from 'lucide-react-native';
import { useTranslation } from 'react-i18next';
import {
  AppButton, AppHeader, CustomerCard, EmptyState, ListGroup, NoResults,
  ScreenContainer, SearchBar, SegmentedControl, StickyFooter, SupplierCard,
} from '@/components/ui';
import { SceneArt } from '@/components/brand/SceneArt';
import { useData } from '@/hooks/useData';
import { customerSummary, supplierSummary } from '@/mock';
import { partyRows } from './partyRows';

export function PartyList({ kind }: { kind: 'customer' | 'supplier' }) {
  const db = useData();
  const { t } = useTranslation();
  const [search, setSearch] = useState('');
  const [due, setDue] = useState(false);
  const customers = kind === 'customer';
  const base = customers ? '/customers' : '/suppliers';
  const Row = customers ? CustomerCard : SupplierCard;
  const summary = customers ? customerSummary : supplierSummary;
  const rows = partyRows(customers ? db.customers : db.suppliers, search, due, id => summary(db, id));
  return (
    <ScreenContainer
      header={<AppHeader variant="stack" title={t(customers ? 'nav:items.customers' : 'nav:items.suppliers')} />}
      footer={<StickyFooter><AppButton block icon={Plus}
        label={t(customers ? 'nav:create.addCustomer' : 'inventory:newSupplier')}
        onPress={() => router.push(`${base}/new` as Href)} /></StickyFooter>}
    >
      <SearchBar value={search} onChangeText={setSearch}
        placeholder={t(customers ? 'commerceV2:findCustomer' : 'commerceV2:searchSupplier')} />
      <SegmentedControl value={due ? 'due' : 'all'} onChange={value => setDue(value === 'due')}
        options={[
          { value: 'all', label: t('common:all') },
          { value: 'due', label: t(customers ? 'common:daily.collect' : 'dashboard:payables') },
        ]} />
      {rows.length ? <ListGroup>{rows.map(({ party, outstanding, advanceCredit }) => (
        <Row key={party.id} name={party.name} code={party.phone || party.contactPerson || party.city}
          meta={!customers && party.phone ? [party.contactPerson, party.city].filter(Boolean).join(' · ') : undefined}
          balance={outstanding} advance={advanceCredit} balanceLabel={t('common:totals.balance')}
          onPress={() => router.push(`${base}/${party.id}` as Href)} />
      ))}</ListGroup> : search.trim() || due ? (
        <NoResults query={search.trim()} onClear={() => { setSearch(''); setDue(false); }} />
      ) : <EmptyState title={t(customers?'commerceV2:noCustomers':'commerceV2:noSuppliers')} message="" artwork={<SceneArt kind={customers?'customers':'shop'}/>} />}
    </ScreenContainer>
  );
}
