import { useTranslation } from 'react-i18next';
import { useEffect, useState } from 'react';
import { AppText, LoadingState } from '@/components/ui';
import { useFormatters } from '@/hooks/useData';
import { captureAccountAccess, assertAccountAccess } from '@/services/accountAccessEpoch';
import { localInvoicePrintModel, saveInvoiceTemplate } from '@/services/invoiceExportData';
import { useAppStore } from '@/stores/appStore';
import type { Dataset, Invoice } from '@/types';
import { InvoiceExportPanel } from './InvoiceExportPanel';
import { sampleInvoice } from '@/services/invoiceSample';
import { useInvoiceTemplateChoice } from '@/hooks/useInvoiceTemplateChoice';
import { useAccountSessionStore } from '@/stores/accountSessionStore';

export function LocalInvoiceExport({ dataset, invoice }: { dataset: Dataset; invoice: Invoice }) {
  const { t } = useTranslation();
  const language = useAppStore(state => state.language);
  const { date } = useFormatters();
  const [model, setModel] = useState<Awaited<ReturnType<typeof localInvoicePrintModel>>>();
  const [error, setError] = useState('');
  const businessId = dataset.business.id;
  const { choice, failed } = useInvoiceTemplateChoice(businessId, invoice.id);
  const maySetDefault = useAccountSessionStore(state => !state.businesses.some(b => b.id === businessId && b.role !== 'owner'));
  useEffect(() => {
    let current = true;
    const epoch = captureAccountAccess();
    void localInvoicePrintModel(dataset, invoice, language, date)
      .then(data => {
        assertAccountAccess(epoch);
        if (current) { setModel(data); setError(''); }
      }).catch(() => {
        if (current) { setModel(undefined); setError('Invoice preview is unavailable. Reopen the invoice to try again.'); }
      });
    return () => { current = false; };
  }, [dataset, invoice, language, date, businessId]);
  if (error || failed) return <AppText accessibilityRole="alert" color="danger">{error || 'Template settings are unavailable.'}</AppText>;
  if (!model || !choice) return <LoadingState compact label={t('states.invoice')} />;
  return <InvoiceExportPanel model={model} initial={choice} maySetDefault={maySetDefault}
    saveChoice={(kind, value) => saveInvoiceTemplate(businessId, kind === 'invoice' ? invoice.id : null, value)} />;
}

export function InvoiceTemplateSettings({ businessId }: { businessId: string }) {
  const { t } = useTranslation();
  const language = useAppStore(state => state.language);
  const { choice, failed } = useInvoiceTemplateChoice(businessId);
  const maySetDefault = useAccountSessionStore(state => !state.businesses.some(b => b.id === businessId && b.role !== 'owner'));
  if (failed) return <AppText accessibilityRole="alert" color="danger">Template settings are unavailable.</AppText>;
  if (!choice) return <LoadingState compact label={t('states.templates')} />;
  return <InvoiceExportPanel model={{ ...sampleInvoice, language }} defaultOnly initial={choice} maySetDefault={maySetDefault}
    saveChoice={(_, value) => saveInvoiceTemplate(businessId, null, value)} />;
}