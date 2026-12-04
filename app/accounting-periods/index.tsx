import { AppHeader, ScreenContainer } from '@/components/ui';
import { AccountingPeriodsPanel } from '@/components/settings/AccountingPeriodsPanel';

export default function Screen() {
  return <ScreenContainer header={<AppHeader title="Accounting periods" />}><AccountingPeriodsPanel /></ScreenContainer>;
}
