import { Children, useEffect, useState, type ReactNode } from 'react';
import { KeyboardAvoidingView, Platform, ScrollView, useWindowDimensions, View } from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useTranslation } from 'react-i18next';
import { ArrowLeft, ArrowRight } from 'lucide-react-native';
import { router } from 'expo-router';
import { Logo, Wordmark } from '@/components/brand/Logo';
import { Reveal, Ribbons, RisingMark } from '@/components/brand/BrandMotion';
import { SceneArt, type SceneName } from '@/components/brand/SceneArt';
import { AppButton, AppText, IconButton } from '@/components/ui';
import { useAppStore } from '@/stores/appStore';
import { colors, radius, spacing } from '@/theme';

let introduced = false;
export function AccountFrame({ title, subtitle, children, welcome, signup, illustration }: {
  welcome?: boolean; signup?: boolean; title: string; subtitle: string; children: ReactNode; illustration?: SceneName;
}) {
  const { t } = useTranslation('account');
  const language = useAppStore(s => s.language);
  const setLanguage = useAppStore(s => s.setLanguage);
  const {width,height} = useWindowDimensions();
  const rtl = language === 'ur';
  const pine = welcome ? colors.primaryDeep : colors.surface;
  const lang = <AppButton size="sm" variant={welcome ? 'inverse' : 'ghost'} label={rtl ? 'English' : 'اردو'}
    accessibilityLabel={t('language')} onPress={() => setLanguage(rtl ? 'en' : 'ur')} />;
  const hero = Math.max(192,Math.min(340,height*(signup ? 0.35 : 0.395)));
  const [intro] = useState(() => Boolean(welcome && !signup && !introduced));
  useEffect(() => { if (intro) introduced = true; },[intro]);
  const time = (ms:number) => intro ? ms : Math.round(ms*0.14);
  return <SafeAreaView edges={['top','left','right']} style={{flex:1,backgroundColor:pine,direction:rtl?'rtl':'ltr'}}>
    <StatusBar style={welcome?'light':'dark'}/>
    <KeyboardAvoidingView style={{flex:1}} behavior={Platform.OS === 'ios' ? 'padding' : 'height'}>
      <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{flexGrow:1}}>
        {welcome ? <>
          <View style={{minHeight:hero,paddingBottom:116}}>
            <Ribbons height={Math.min(144,hero*0.52)} delay={time(500)}/>
            <View style={{width:'100%',maxWidth:520,alignSelf:'center',paddingHorizontal:20,paddingTop:16,gap:12}}>
              <View style={{flexDirection:'row',alignItems:'center',gap:8}}>
                {signup && <IconButton icon={rtl ? ArrowRight : ArrowLeft} color={colors.onPrimary} label={t('backToLogin')} onPress={()=>router.replace('/(auth)/sign-in')}/>}
                <Reveal delay={time(350)} duration={400} holdVisible x={intro ? (rtl?-1:1)*(Math.min(width,520)/2-38):0}
                  y={intro ? height*0.44 : 0} scale={intro ? 2.6 : 1} style={{overflow:'visible'}}>
                  <RisingMark size={36} inverse/>
                </Reveal>
                <Reveal delay={time(680)} y={8} style={{flex:1}}><Wordmark size={24} tone="inverse"/></Reveal>
                <Reveal delay={time(720)}>{lang}</Reveal>
              </View>
              <Reveal delay={time(750)} duration={420}><AppText variant="hero" color="onPrimary">{title}</AppText></Reveal>
            </View>
          </View>
          <Reveal spring delay={time(850)} duration={500} y={intro ? height*0.62 : 38}
            style={{marginTop:-32,flexGrow:1,backgroundColor:colors.surface,borderTopLeftRadius:radius.panel,borderTopRightRadius:radius.panel}}>
            <SafeAreaView edges={['bottom']} style={{width:'100%',maxWidth:520,alignSelf:'center',padding:spacing.xl,paddingTop:32,gap:14}}>
              {Children.map(children,(child,i) => child ? <Reveal delay={time(Math.min(1350,1050+Math.max(0,i-(signup?3:4))*60))} duration={300}>{child}</Reveal> : null)}
            </SafeAreaView>
          </Reveal>
        </> : <>
          {illustration && <Ribbons footer height={112}/>}
          <SafeAreaView edges={['bottom']} style={{width:'100%',maxWidth:520,alignSelf:'center',padding:20,gap:20,marginBottom:illustration?110:0}}>
            <View style={{flexDirection:'row',alignItems:'center',justifyContent:'space-between'}}><Logo size={30}/>{lang}</View>
            {illustration && <SceneArt kind={illustration}/>}
            <View style={{gap:6}}><AppText variant="h1" align={illustration?'center':undefined}>{title}</AppText>
              {!!subtitle && <AppText align={illustration?'center':undefined} color="textSecondary">{subtitle}</AppText>}</View>
            <View style={{gap:spacing.lg}}>{children}</View>
          </SafeAreaView>
        </>}
      </ScrollView>
    </KeyboardAvoidingView>
  </SafeAreaView>;
}
