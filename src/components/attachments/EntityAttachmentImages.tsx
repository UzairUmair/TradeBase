import { useCallback, useState } from 'react';
import { useFocusEffect } from 'expo-router';
import { listAttachments } from '@/services/attachmentService';
import type { AttachmentEntity, AttachmentRecord } from '@/services/attachmentValidation';
import { ManagedAttachmentImage } from './ManagedAttachmentImage';

/** Show the latest saved image without changing legacy logo/image URI fields. */
export function EntityAttachmentImages({ businessId, entityType, entityId }: { businessId: string; entityType: AttachmentEntity; entityId: string }) {
  const [image,setImage] = useState<AttachmentRecord | null>(null);
  useFocusEffect(useCallback(() => {
    let active = true;
    listAttachments(businessId,entityType,entityId).then(rows => {
      if (active) setImage(rows.filter(row => row.mime_type.startsWith('image/')).at(-1) ?? null);
    }).catch(() => { if (active) setImage(null); });
    return () => { active = false; };
  },[businessId,entityType,entityId]));
  return image && image.business_id === businessId && image.entity_id === entityId ? <ManagedAttachmentImage attachment={image}/> : null;
}
