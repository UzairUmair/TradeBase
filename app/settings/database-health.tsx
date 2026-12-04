import { AppHeader, ScreenContainer } from '@/components/ui';
import { DatabaseHealthPanel } from '@/components/settings/DatabaseHealthPanel';

export default function Screen() {
  return <ScreenContainer header={<AppHeader title="Database health" />}><DatabaseHealthPanel /></ScreenContainer>;
}
