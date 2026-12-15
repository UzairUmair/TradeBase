import Svg, { Path } from 'react-native-svg';
import { BrandLoader, AppText, PressableScale } from '@/components/ui';
import { colors } from '@/theme';

/** Google's standard four-color G, kept in its original proportions. */
export function GoogleButton({ loading, label, disabled, onPress }: { loading?: boolean; label: string; disabled: boolean; onPress: () => void }) {
  return <PressableScale accessibilityState={{ busy: !!loading, disabled }} accessibilityLabel={label} disabled={disabled} onPress={onPress} style={{ minHeight: 52, paddingHorizontal: 16, paddingVertical: 12, borderRadius: 12, borderWidth: 1, borderColor: colors.borderStrong, backgroundColor: colors.surface, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 12, opacity: disabled ? 0.5 : 1 }}>
    {loading ? <BrandLoader size={20} decorative /> : <Svg width={20} height={20} viewBox="0 0 48 48">
      <Path fill="#4285F4" d="M43.61 24.46c0-1.36-.12-2.66-.35-3.92H24.82v7.42h10.53c-.45 2.4-1.83 4.44-3.91 5.81v4.83h6.33c3.7-3.4 5.84-8.41 5.84-14.14z" />
      <Path fill="#34A853" d="M24.82 43.6c5.28 0 9.71-1.75 12.95-4.74l-6.33-4.83c-1.75 1.17-3.99 1.88-6.62 1.88-5.09 0-9.4-3.43-10.94-8.05H7.35v5c3.23 6.38 9.84 10.74 17.47 10.74z" />
      <Path fill="#FBBC05" d="M13.88 27.86a11.72 11.72 0 0 1 0-7.52v-5H7.35a19.5 19.5 0 0 0 0 17.52l6.53-5z" />
      <Path fill="#EA4335" d="M24.82 12.29c2.88 0 5.44.99 7.48 2.93l5.6-5.6C34.52 6.47 30.1 4.6 24.82 4.6c-7.63 0-14.24 4.36-17.47 10.74l6.53 5c1.54-4.62 5.85-8.05 10.94-8.05z" />
    </Svg>}
    <AppText variant="bodyMedium" style={{ flexShrink: 1 }}>{label}</AppText>
  </PressableScale>;
}
