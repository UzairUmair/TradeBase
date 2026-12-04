import { AppHeader, ScreenContainer } from '@/components/ui';
import { OpeningBalancePanel } from '@/components/settings/OpeningBalancePanel';

export default function Screen() {
  return <ScreenContainer header={<AppHeader title="Opening balances" />}><OpeningBalancePanel /></ScreenContainer>;
}
