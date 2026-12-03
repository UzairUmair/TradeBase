import { Tabs } from 'expo-router';

import { BottomNavigation } from '@/components/navigation';
import { useResponsive } from '@/hooks/useResponsive';
import { colors } from '@/theme';

export default function TabsLayout() {
  const { isTablet } = useResponsive();
  return (
    <Tabs
      // Tablets get a side rail instead of a bottom bar.
      tabBar={(props) => <BottomNavigation {...props} rail={isTablet} />}
      screenOptions={{
        headerShown: false,
        tabBarPosition: isTablet ? 'left' : 'bottom',
        sceneStyle: { backgroundColor: colors.background },
      }}>
      <Tabs.Screen name="index" />
      <Tabs.Screen name="sales" />
      <Tabs.Screen name="inventory" />
      <Tabs.Screen name="more" />
    </Tabs>
  );
}
