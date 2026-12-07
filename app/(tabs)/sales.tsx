import { DocumentList, SalesScreen } from '@/components/commerce/CommerceScreens';
import { useExperienceStore } from '@/stores/experienceStore';

export default function Screen() {
  const experience = useExperienceStore(s => s.experience);
  return experience === 'simple' ? <DocumentList root /> : <SalesScreen />;
}
