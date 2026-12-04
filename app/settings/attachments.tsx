import { useLocalSearchParams } from 'expo-router';
import { AppHeader, ScreenContainer } from '@/components/ui';
import { AttachmentPanel } from '@/components/settings/AttachmentPanel';
import { useAppStore } from '@/stores/appStore';
import { ATTACHMENT_ENTITIES, type AttachmentEntity } from '@/services/attachmentValidation';

export default function AttachmentsScreen() {
  const businessId = useAppStore(state => state.activeBusinessId);
  const params = useLocalSearchParams<{ entityType?: string; entityId?: string }>();
  const kind: AttachmentEntity = typeof params.entityType === 'string' && Object.hasOwn(ATTACHMENT_ENTITIES,params.entityType) ? params.entityType as AttachmentEntity : 'business';
  const entityId = typeof params.entityId === 'string' ? params.entityId : '';
  return <ScreenContainer header={<AppHeader title="Images and attachments"/>}>
    <AttachmentPanel key={`${businessId}:${kind}:${entityId}`} businessId={businessId} initialEntityType={kind} initialEntityId={entityId}/>
  </ScreenContainer>;
}
