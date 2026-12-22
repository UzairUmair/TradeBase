import { useTranslation } from 'react-i18next';
import { AppHeader, ScreenContainer } from '@/components/ui';
import { MasterManagementPanel } from '@/components/settings/MasterManagementPanel';
import { useData } from '@/hooks/useData';

export default function Screen() {
  const data = useData();
  const {t}=useTranslation('commerceV2');
  return <ScreenContainer header={<AppHeader title={t('catalogTitle')} />}>
    <MasterManagementPanel key={data.business.id} businessId={data.business.id} />
  </ScreenContainer>;
}
