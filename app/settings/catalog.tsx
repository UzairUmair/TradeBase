import { AppHeader, ScreenContainer } from '@/components/ui';
import { MasterManagementPanel } from '@/components/settings/MasterManagementPanel';
import { useData } from '@/hooks/useData';

export default function Screen() {
  const data = useData();
  return <ScreenContainer header={<AppHeader title="Manage catalog" />}>
    <MasterManagementPanel key={data.business.id} businessId={data.business.id} />
  </ScreenContainer>;
}
