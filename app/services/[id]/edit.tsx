import { useLocalSearchParams } from 'expo-router';
import { ServiceEditorScreen } from '@/components/settings/ServiceEditorScreen';
export default function Screen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  return <ServiceEditorScreen key={id} id={id} />;
}
