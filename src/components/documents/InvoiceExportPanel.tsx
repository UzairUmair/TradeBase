import { ChevronDown, FileText, ImageDown, MessageCircle, Printer, Share2 } from 'lucide-react-native';
import { useTranslation } from 'react-i18next';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Image, Pressable, ScrollView, View } from 'react-native';
import { BottomSheet, AppButton, AppText, Card, InfoBanner, LoadingState, SectionHeader } from '@/components/ui';
import { bundledInvoiceFont, deliverInvoice, invoiceGallerySaveAvailable, invoiceImagesAvailable, type InvoiceDelivery } from '@/services/invoiceDelivery';
import { invoiceTemplate, invoiceTemplates, renderInvoice, type InvoicePrintModel, type InvoiceTemplateId } from '@/services/invoicePresentation';
import { sampleInvoice } from '@/services/invoiceSample';
import { assertAccountAccess, captureAccountAccess } from '@/services/accountAccessEpoch';
import { InvoicePreviewFrame } from './InvoicePreviewFrame';
import { invoiceThumbnails } from './invoiceThumbnails';
import { colors } from '@/theme';

export function InvoiceExportPanel({ model, initial, saveChoice, defaultOnly = false, maySetDefault = true }: {
  model: InvoicePrintModel;
  defaultOnly?: boolean;
  maySetDefault?: boolean;
  initial: { businessDefault: InvoiceTemplateId; override: InvoiceTemplateId | null; pending?: boolean; conflict?: boolean };
  saveChoice?: (kind: 'default' | 'invoice', value: InvoiceTemplateId | null) => Promise<void>;
}) {
  const { t } = useTranslation('common', { keyPrefix: 'invoiceDesign' });
  const { businessDefault } = initial;
  const [override, setOverride] = useState(initial.override);
  const [picked, setPicked] = useState<InvoiceTemplateId>();
  const selected = picked ?? override ?? businessDefault;
  const { t: translate } = useTranslation();
  const [sharing,setSharing]=useState(false);
  const [expanded,setExpanded]=useState(defaultOnly);
  const [demo, setDemo] = useState(false);
  const [font, setFont] = useState<string>();
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState<string>();
  const lock = useRef(false);
  useEffect(() => { let current = true; void bundledInvoiceFont().then(value => { if (current) setFont(value); })
    .catch(() => { if (current) setError('The invoice font could not load. Reopen this preview to retry.'); });
    return () => { current = false; };
  }, []);

  const preview = useMemo(() => font ? renderInvoice(demo ? { ...sampleInvoice, language: model.language } : model, selected, { font, preview: true }) : undefined, [demo, font, model, selected]);
  const perform = async (key: string, action: (epoch: number) => Promise<void>) => {
    if (lock.current) return;
    lock.current = true;
    setBusy(key);
    setMessage('');
    setError('');
    try { await action(captureAccountAccess()); }
    catch (cause) { setError(cause instanceof Error ? cause.message : 'Invoice export failed. Try again.'); }
    finally { lock.current = false; setBusy(undefined); }
  };
  const save = (kind: 'default' | 'invoice', value: InvoiceTemplateId | null) => perform(kind==='invoice' && !value?'reset':kind, async epoch => {
    if (!saveChoice) return;
    await saveChoice(kind, value);
    assertAccountAccess(epoch);
    if (kind === 'default') setPicked(undefined);
    if (kind === 'invoice') {
      setOverride(value);
      setPicked(undefined);
    }
    setDemo(false);
    setMessage(kind === 'default' ? '' : 'Invoice template updated.');
  });
  const delivery = (kind: InvoiceDelivery) => perform(kind, async epoch => {
    if (!font || demo) return;
    const output = renderInvoice(model, selected, { font });
    const savedCount = await deliverInvoice(kind, output, model.number, epoch);
    if (typeof savedCount === 'number') setMessage(savedCount + ' invoice pages saved to Pictures/TradeBase.');
  });
  return <>
    {!defaultOnly && <AppButton variant="secondary" icon={FileText} iconRight={ChevronDown} label={translate("daily.template")+" · "+invoiceTemplate(selected).name} onPress={()=>setExpanded(!expanded)} />}
    {(expanded || demo || initial.pending || initial.conflict) && <Card style={{ gap: 12 }}>
      <SectionHeader title={t('design')} subtitle={t('current', { name: invoiceTemplate(businessDefault).name })} />
      {initial.pending && <InfoBanner tone="warning" title={t('waiting')} message={t('pending')} />}
      {initial.conflict && <InfoBanner tone="warning" title={t('conflict')} message={t('latest')} />}
      <ScrollView horizontal showsHorizontalScrollIndicator contentContainerStyle={{ gap: 10, paddingVertical: 8 }}>
        {invoiceTemplates.map(template => <Pressable key={template.id} accessibilityRole="button"
          accessibilityState={{ selected: template.id === selected, disabled: Boolean(busy) }}
          disabled={Boolean(busy)} onPress={() => { setPicked(template.id); setMessage(''); }}
          style={{ width: 128, gap: 6, borderWidth: 2, borderColor: template.id === selected ? colors.primary : colors.border, backgroundColor: template.id === selected ? colors.mintSoft : colors.surface, borderRadius: 12, padding: 7 }}>
          <Image source={invoiceThumbnails[template.id]} resizeMode="contain" accessible={false} style={{ height: 136, width: '100%' }} />
          <AppText variant="bodyMedium">{template.name}</AppText>
        </Pressable>)}
      </ScrollView>
      {saveChoice && <View style={{ gap: 8 }}>
        {!defaultOnly && <AppButton loading={busy==='invoice'} label={t('apply')} disabled={Boolean(busy) || override === selected} onPress={() => void save('invoice', selected)} />}
        {maySetDefault && <AppButton label={t('set')} loading={busy === 'default'} variant="secondary" disabled={Boolean(busy) || businessDefault === selected} onPress={() => void save('default', selected)} />}
        {override && <AppButton loading={busy==='reset'} label={t('reset')} variant="secondary" disabled={Boolean(busy)} onPress={() => void save('invoice', null)} />}
      </View>}
      {!defaultOnly && <AppButton variant="secondary" label={t(demo ? 'real' : 'sample')} disabled={Boolean(busy)} onPress={() => setDemo(!demo)} />}
    </Card>}
    {preview ? <>
      <AppText color="textSecondary">{preview.pageCount} {preview.pageCount === 1 ? 'page' : 'pages'} · A4</AppText>
      <InvoicePreviewFrame html={preview.html} />
    </> : !error && <LoadingState compact label={t('prepare')} />}
    {!demo && !defaultOnly && <>
      <AppButton label={translate('daily.share')} icon={Share2} disabled={!preview} onPress={()=>setSharing(true)} />
      <BottomSheet visible={sharing} title={translate('daily.share')} onClose={()=>{if(!busy)setSharing(false)}}>
      <View style={{gap:12}}>
      <AppButton icon={FileText} label={t('pdf')} variant="secondary" disabled={!font || Boolean(busy)} loading={busy === 'pdf'} onPress={() => void delivery('pdf')} />
      <AppButton icon={Printer} label={t('print')} variant="secondary" disabled={!font || Boolean(busy)} loading={busy === 'print'} onPress={() => void delivery('print')} />
      {invoiceImagesAvailable && <>
        <AppButton icon={MessageCircle} label={translate('daily.whatsapp')} disabled={!font || Boolean(busy)} loading={busy === 'whatsapp'} onPress={() => void delivery('whatsapp')} />
        <AppText variant="caption" color="textSecondary">{t('menu')}</AppText>
        <AppButton label={t('images')} variant="secondary" disabled={!font || Boolean(busy)} loading={busy === 'images'} onPress={() => void delivery('images')} />
        {invoiceGallerySaveAvailable && <AppButton icon={ImageDown} label={t('gallery')} variant="secondary" disabled={!font || Boolean(busy)} loading={busy === 'save'} onPress={() => void delivery('save')} />}
      </>}
      {!!error && <AppText accessibilityRole="alert" color="danger">{error}</AppText>}
      {!!message && <AppText accessibilityRole="alert">{message}</AppText>}
      <AppButton variant="ghost" disabled={!!busy} label={translate('actions.cancel')} onPress={()=>setSharing(false)} />
      </View></BottomSheet></>}
    {!!message && <AppText accessibilityRole="alert">{message}</AppText>}
    {!!error && <AppText accessibilityRole="alert" color="danger">{error}</AppText>}
  </>;
}
