import { useEffect, useState } from 'react';
import { Image } from 'react-native';
import { AppText } from '@/components/ui';
import { readAttachmentBytes, attachmentImageSource } from '@/services/attachmentStorage';
import { verifyAttachment, type AttachmentRecord } from '@/services/attachmentValidation';

/** URLs are acquired from durable storage and released on owner change/unmount. */
export function ManagedAttachmentImage({ attachment }: { attachment: AttachmentRecord }) {
  const [source,setSource] = useState<{ key: string; uri: string } | null>(null); const [error,setError] = useState('');
  useEffect(() => {
    let active = true; let release: (() => void) | undefined;
    void (async () => {
      const bytes = await readAttachmentBytes(attachment.storage_key); await verifyAttachment(attachment,bytes);
      const acquired = await attachmentImageSource(attachment.storage_key,attachment.mime_type);
      if (!active) { acquired.release(); return; }
      release = acquired.release; setSource({ key: attachment.id,uri: acquired.uri }); setError('');
    })().catch(() => { if (active) setError('Saved image could not be loaded.'); });
    return () => { active = false; release?.(); };
  },[attachment]);
  if (error) return <AppText color="danger">{error}</AppText>;
  if (!source || source.key !== attachment.id) return null;
  return <Image source={{ uri: source.uri }} accessibilityLabel={attachment.name} resizeMode="contain" style={{ width: '100%',height: 160 }} onError={() => setError('Saved image could not be decoded.')}/>;
}
