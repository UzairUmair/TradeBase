import { AppHeader, ScreenContainer } from '@/components/ui';
import { OpeningSettlementPanel } from '@/components/settings/OpeningSettlementPanel';

export default function Screen() {
  return <ScreenContainer header={<AppHeader title="Settle opening debt" />}><OpeningSettlementPanel /></ScreenContainer>;
}
