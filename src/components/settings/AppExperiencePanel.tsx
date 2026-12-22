import { useRef, useState } from 'react';
import { View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { AppButton, AppText, Card } from '@/components/ui';
import { useExperienceStore } from '@/stores/experienceStore';

export function AppExperiencePanel({compact=false}:{compact?:boolean}={}) {
  const { t } = useTranslation('financeV2');
  const experience = useExperienceStore(s => s.experience);
  const setExperience = useExperienceStore(s => s.setExperience);
  const [saving, setSaving] = useState<'simple' | 'advanced' | null>(null);
  const [feedback, setFeedback] = useState<'saved' | 'saveError' | null>(null);
  const busy = useRef(false);
  async function choose(value: 'simple' | 'advanced') {
    if (busy.current || value === experience) return;
    busy.current = true; setSaving(value); setFeedback(null);
    try { await setExperience(value); setFeedback('saved'); }
    catch { setFeedback('saveError'); }
    finally { busy.current = false; setSaving(null); }
  }
  return <Card>
    <View style={{ gap: 12 }}>
      {!compact && <AppText variant="title">{t('settings.experience')}</AppText>}
      {!compact && <AppText color="textSecondary">{t('settings.experienceHelp')}</AppText>}
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
        {(['simple', 'advanced'] as const).map(value => <AppButton key={value}
          label={`${t(`settings.${value}`)}${experience === value ? ' ✓' : ''}`}
          style={{flexGrow:1,flexBasis:116}}
          variant={experience === value ? 'primary' : 'secondary'} disabled={saving !== null} loading={saving === value}
          onPress={() => void choose(value)} />)}
      </View>
      {!compact && <AppText>{t(`settings.${experience}Help`)}</AppText>}
      {feedback && <AppText color={feedback === 'saveError' ? 'danger' : 'textSecondary'} accessibilityLiveRegion="polite">{t(`settings.${feedback}`)}</AppText>}
    </View>
  </Card>;
}
