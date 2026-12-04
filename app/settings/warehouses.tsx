import { AppHeader, ScreenContainer } from '@/components/ui';
import { WarehouseManagementPanel } from '@/components/settings/WarehouseManagementPanel';
import { useData } from '@/hooks/useData';

export default function Screen() {
  const data = useData();
  return <ScreenContainer header={<AppHeader title="Manage warehouses" />}>
    <WarehouseManagementPanel key={data.business.id} businessId={data.business.id} />
  </ScreenContainer>;
}
