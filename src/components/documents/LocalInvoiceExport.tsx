import { useEffect, useState } from 'react';
import { AppText } from '@/components/ui';
import { useFormatters } from '@/hooks/useData';
import { captureAccountAccess, assertAccountAccess } from '@/services/accountAccessEpoch';
import { localInvoicePrintModel, readInvoiceTemplates, saveInvoiceTemplate } from '@/services/invoiceExportData';
import { useAppStore } from '@/stores/appStore';
import type { Dataset, Invoice } from '@/types';
import { InvoiceExportPanel } from './InvoiceExportPanel';
import { sampleInvoice } from '@/services/invoiceSample';

export function LocalInvoiceExport({ dataset, invoice }: { dataset: Dataset; invoice: Invoice }) {
  const language = useAppStore(state => state.language);
  const { date } = useFormatters();
  const [model, setModel] = useState<Awaited<ReturnType<typeof localInvoicePrintModel>>>();
  const [choice, setChoice] = useState<Awaited<ReturnType<typeof readInvoiceTemplates>>>();
  const [error, setError] = useState('');
  const businessId = dataset.business.id;
  useEffect(() => {
    let current = true;
    const epoch = captureAccountAccess();
    void Promise.all([localInvoicePrintModel(dataset, invoice, language, date), readInvoiceTemplates(businessId, invoice.id)])
      .then(([data, settings]) => {
        assertAccountAccess(epoch);
        if (current) { setModel(data); setChoice(settings); setError(''); }
      }).catch(() => {
        if (current) { setModel(undefined); setError('Invoice preview is unavailable. Reopen the invoice to try again.'); }
      });
    return () => { current = false; };
  }, [dataset, invoice, language, date, businessId]);
  if (error) return <AppText accessibilityRole="alert" color="danger">{error}</AppText>;
  if (!model || !choice) return <AppText accessibilityRole="progressbar">Loading invoice…</AppText>;
  return <InvoiceExportPanel model={model} initial={choice}
    saveChoice={(kind, value) => saveInvoiceTemplate(businessId, kind === 'invoice' ? invoice.id : null, value)} />;
}

export function InvoiceTemplateSettings({ businessId }: { businessId: string }) {
  const language = useAppStore(state => state.language);
  const [choice, setChoice] = useState<Awaited<ReturnType<typeof readInvoiceTemplates>>>();
  const [error, setError] = useState(false);
  useEffect(() => {
    let current = true;
    const epoch = captureAccountAccess();
    void readInvoiceTemplates(businessId, '').then(settings => {
      assertAccountAccess(epoch);
      if (current) setChoice(settings);
    }).catch(() => { if (current) setError(true); });
    return () => { current = false; };
  }, [businessId]);
  if (error) return <AppText accessibilityRole="alert" color="danger">Template settings are unavailable.</AppText>;
  if (!choice) return <AppText accessibilityRole="progressbar">Loading templates…</AppText>;
  return <InvoiceExportPanel model={{ ...sampleInvoice, language }} defaultOnly initial={choice}
    saveChoice={(_, value) => saveInvoiceTemplate(businessId, null, value)} />;
}
