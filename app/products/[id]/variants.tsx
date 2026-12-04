import { useLocalSearchParams } from 'expo-router';
import { ProductVariantsScreen } from '@/components/settings/ProductVariantsScreen';

export default function Screen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  return <ProductVariantsScreen key={id} parentId={id} />;
}
