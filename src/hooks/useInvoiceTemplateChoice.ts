import { useEffect, useState } from 'react';
import { captureAccountAccess, assertAccountAccess } from '@/services/accountAccessEpoch';
import { watchInvoiceDefault } from '@/services/invoiceDefaultStore';
import { readInvoiceTemplates } from '@/services/invoiceExportData';

export function useInvoiceTemplateChoice(businessId: string | undefined, invoiceId = '') {
  const key = JSON.stringify([businessId, invoiceId]);
  const [result, setResult] = useState<{ key: string; choice?: Awaited<ReturnType<typeof readInvoiceTemplates>> }>();
  useEffect(() => {
    if (!businessId) return;
    let current = true;
    let revision = 0;
    const epoch = captureAccountAccess();
    const update = () => {
      const requested = ++revision;
      void readInvoiceTemplates(businessId, invoiceId).then(choice => {
        assertAccountAccess(epoch);
        if (current && requested === revision) setResult({ key, choice });
      }).catch(() => { if (current && requested === revision) setResult({ key }); });
    };
    const unwatch = watchInvoiceDefault(businessId, update);
    update();
    return () => { current = false; unwatch(); };
  }, [key, businessId, invoiceId]);
  return result?.key === key ? { choice: result.choice, failed: !result.choice } : { choice: undefined, failed: false };
}
