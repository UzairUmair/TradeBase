import { useEffect, useMemo, useRef, useState } from 'react';
import { Image, Pressable, ScrollView, View } from 'react-native';
import { AppButton, AppText, Card } from '@/components/ui';
import { bundledInvoiceFont, deliverInvoice, invoiceGallerySaveAvailable, invoiceImagesAvailable, type InvoiceDelivery } from '@/services/invoiceDelivery';
import { invoiceTemplate, invoiceTemplates, renderInvoice, type InvoicePrintModel, type InvoiceTemplateId } from '@/services/invoicePresentation';
import { sampleInvoice } from '@/services/invoiceSample';
import { assertAccountAccess, captureAccountAccess } from '@/services/accountAccessEpoch';
import { InvoicePreviewFrame } from './InvoicePreviewFrame';
import { invoiceThumbnails } from './invoiceThumbnails';

export function InvoiceExportPanel({ model, initial, saveChoice, defaultOnly = false, maySetDefault = true }: {
  model: InvoicePrintModel;
  defaultOnly?: boolean;
  maySetDefault?: boolean;
  initial: { businessDefault: InvoiceTemplateId; override: InvoiceTemplateId | null; pending?: boolean; conflict?: boolean };
  saveChoice?: (kind: 'default' | 'invoice', value: InvoiceTemplateId | null) => Promise<void>;
}) {
  const { businessDefault } = initial;
  const [override, setOverride] = useState(initial.override);
  const [picked, setPicked] = useState<InvoiceTemplateId>();
  const selected = picked ?? override ?? businessDefault;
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
  const save = (kind: 'default' | 'invoice', value: InvoiceTemplateId | null) => perform(kind, async epoch => {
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
    <Card>
      <AppText variant="h3">Invoice design</AppText>
      <AppText color="textSecondary">Business default · {invoiceTemplate(businessDefault).name}</AppText>
      {initial.pending && <AppText color="textSecondary">Default saved locally. Cloud sync pending.</AppText>}
      {initial.conflict && <AppText color="textSecondary">The business default was updated on another phone. Choose a design to change it again.</AppText>}
      <ScrollView horizontal showsHorizontalScrollIndicator contentContainerStyle={{ gap: 10, paddingVertical: 8 }}>
        {invoiceTemplates.map(template => <Pressable key={template.id} accessibilityRole="button"
          accessibilityState={{ selected: template.id === selected, disabled: Boolean(busy) }}
          disabled={Boolean(busy)} onPress={() => { setPicked(template.id); setMessage(''); }}
          style={{ width: 128, gap: 6, borderWidth: 2, borderColor: template.id === selected ? template.accent : '#dbe0de', borderRadius: 8, padding: 7 }}>
          <Image source={invoiceThumbnails[template.id]} resizeMode="contain" accessible={false} style={{ height: 136, width: '100%' }} />
          <AppText variant="bodyMedium">{template.name}</AppText>
        </Pressable>)}
      </ScrollView>
      {saveChoice && <View style={{ gap: 8 }}>
        {!defaultOnly && <AppButton label="Apply to this invoice" disabled={Boolean(busy) || override === selected} onPress={() => void save('invoice', selected)} />}
        {maySetDefault && <AppButton label="Set as business default" variant="secondary" disabled={Boolean(busy) || businessDefault === selected} onPress={() => void save('default', selected)} />}
        {override && <AppButton label="Use business default" variant="secondary" disabled={Boolean(busy)} onPress={() => void save('invoice', null)} />}
      </View>}
      {!defaultOnly && <AppButton variant="secondary" label={demo ? 'Preview real invoice' : 'Preview with sample data'} disabled={Boolean(busy)} onPress={() => setDemo(!demo)} />}
    </Card>
    {preview ? <>
      <AppText color="textSecondary">{preview.pageCount} {preview.pageCount === 1 ? 'page' : 'pages'} · A4</AppText>
      <InvoicePreviewFrame html={preview.html} />
    </> : !error && <AppText accessibilityRole="progressbar">Preparing preview…</AppText>}
    {!demo && !defaultOnly && <Card>
      <AppText variant="h3">Export invoice</AppText>
      <AppButton label="Share PDF" variant="secondary" disabled={!font || Boolean(busy)} loading={busy === 'pdf'} onPress={() => void delivery('pdf')} />
      <AppButton label="Print" variant="secondary" disabled={!font || Boolean(busy)} loading={busy === 'print'} onPress={() => void delivery('print')} />
      {invoiceImagesAvailable && <>
        <AppButton label="Share images to WhatsApp" disabled={!font || Boolean(busy)} loading={busy === 'whatsapp'} onPress={() => void delivery('whatsapp')} />
        <AppText color="textSecondary">Choose WhatsApp, WhatsApp Business, or another app in the Android share menu.</AppText>
        <AppButton label="Share images" variant="secondary" disabled={!font || Boolean(busy)} loading={busy === 'images'} onPress={() => void delivery('images')} />
        {invoiceGallerySaveAvailable && <AppButton label="Save images to Gallery" variant="secondary" disabled={!font || Boolean(busy)} loading={busy === 'save'} onPress={() => void delivery('save')} />}
      </>}
    </Card>}
    {!!message && <AppText accessibilityRole="alert">{message}</AppText>}
    {!!error && <AppText accessibilityRole="alert" color="danger">{error}</AppText>}
  </>;
}
