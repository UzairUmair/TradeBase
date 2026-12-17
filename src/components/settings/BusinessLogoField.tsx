import { ImagePlus, Trash2 } from 'lucide-react-native';
import { useEffect, useRef, useState } from 'react';
import { Image, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { AppButton, AppText, Card } from '@/components/ui';
import { captureAccountAccess, assertAccountAccess } from '@/services/accountAccessEpoch';
import { readBusinessLogoDataUri } from '@/services/businessLogo';
import { encodeBase64 } from '@/services/businessLogoBase64';
import { BusinessLogoError } from '@/services/businessLogoPolicy';
import { chooseBusinessLogo } from '@/services/businessLogoProcessing';

export interface BusinessLogoReference {
  id: string;
  logoAttachmentId?: string | null;
  logoUri?: string | null;
}

function useManagedBusinessLogo(business?: BusinessLogoReference) {
  const id = business?.id;
  const logoId = business?.logoAttachmentId;
  const legacyUri = business?.logoUri;
  const [source, setSource] = useState<{ businessId: string; logoId: string; uri: string }>();
  useEffect(() => {
    if (!id || !logoId) return;
    let current = true;
    void readBusinessLogoDataUri(id, logoId).then(uri => {
      if (current && uri) setSource({ businessId: id, logoId, uri });
    }).catch(() => { /* Branding is optional. Missing or invalid bytes do not block the screen. */ });
    return () => { current = false; };
  }, [id, logoId]);
  if (source && source.businessId === id && source.logoId === logoId) return source.uri;
  // Preserve local legacy images while avoiding a network request to an old external URL.
  return !logoId && legacyUri && /^(file:\/\/|data:image\/(?:png|jpeg|webp);base64,)/.test(legacyUri) ? legacyUri : null;
}

export function BusinessLogoPreview({ business }: { business: BusinessLogoReference }) {
  const { t } = useTranslation('common');
  const uri = useManagedBusinessLogo(business);
  return uri ? <Image accessibilityLabel={t('businessLogo.label')} source={{ uri }} resizeMode="contain"
    style={{ width: 112, height: 52 }} /> : null;
}

export function BusinessLogoField({ business, disabled, onChange, onProcessing }: {
  business?: BusinessLogoReference;
  disabled: boolean;
  onChange: (bytes: Uint8Array | null) => void;
  onProcessing: (processing: boolean) => void;
}) {
  const { t } = useTranslation('common');
  const existing = useManagedBusinessLogo(business);
  const [draft, setDraft] = useState<string | null | undefined>(undefined);
  const [info, setInfo] = useState<'invalid' | 'optimized' | 'tooLarge' | 'chooseAgain'>();
  const [processing, setProcessing] = useState(false);
  const locked = useRef(false);
  const mounted = useRef(false);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const uri = draft === undefined ? existing : draft;
  const hasLogo = !!uri || (draft === undefined && !!(business?.logoAttachmentId || business?.logoUri));
  const choose = async () => {
    if (locked.current) return;
    const epoch = captureAccountAccess();
    locked.current = true;
    setProcessing(true);
    onProcessing(true);
    setInfo(undefined);
    try {
      const result = await chooseBusinessLogo();
      assertAccountAccess(epoch);
      if (!mounted.current || !result) return;
      const mime = result.bytes[0] === 255 ? 'image/jpeg' : 'image/png';
      setDraft(`data:${mime};base64,${encodeBase64(result.bytes)}`);
      onChange(result.bytes);
      if (result.optimized) setInfo('optimized');
    } catch (error) {
      if (mounted.current) setInfo(error instanceof BusinessLogoError ? error.code : 'chooseAgain');
    } finally {
      locked.current = false;
      if (mounted.current) { setProcessing(false); onProcessing(false); }
    }
  };
  return <Card padding="md" style={{ gap: 6 }}>
    <View style={{ flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 6 }}>
      {uri ? <Image accessibilityLabel={t('businessLogo.label')} source={{ uri }} resizeMode="contain"
        style={{ width: 72, height: 44 }} /> : null}
      {hasLogo && !uri && <AppText variant="label">{t('businessLogo.label')}</AppText>}
      <AppButton variant="tonal" size="sm" icon={ImagePlus} style={{ minHeight: 44 }}
        disabled={disabled || processing} loading={processing}
        accessibilityLabel={t(`businessLogo.${processing ? 'processing' : hasLogo ? 'replace' : 'choose'}`)}
        label={t(processing ? 'businessLogo.processing' : hasLogo ? 'settings:logo.replace' : 'businessLogo.choose')}
        onPress={() => { void choose(); }} />
      {hasLogo ? <AppButton variant="ghost" size="sm" icon={Trash2} style={{ minHeight: 44 }}
        disabled={disabled || processing} accessibilityLabel={t('businessLogo.remove')}
        label={t('settings:logo.remove')} onPress={() => { setDraft(null); setInfo(undefined); onChange(null); }} /> : null}
    </View>
    {!hasLogo && !info && <AppText variant="caption" color="textSecondary">{t('settings:logo.formats')}</AppText>}
    {info ? <AppText accessibilityLiveRegion="polite" color={info === 'optimized' ? 'textSecondary' : 'danger'}>
      {t(`businessLogo.${info}`)}
    </AppText> : null}
  </Card>;
}
