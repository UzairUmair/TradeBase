import { usePathname } from 'expo-router';
import { useTranslation } from 'react-i18next';

import { AppHeader, EmptyState, ScreenContainer } from '@/components/ui';

/** Placeholder for a route that has not been built yet. Must not ship: `scripts/check-routes.mjs` fails on it. */
export function RouteStub() {
  const { t } = useTranslation();
  const pathname = usePathname();
  return (
    <ScreenContainer header={<AppHeader title={pathname} />}>
      <EmptyState illustration="generic" title={t('comingLater.title')} message={t('comingLater.body')} />
    </ScreenContainer>
  );
}
