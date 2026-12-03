import { ClassicInvoice, EmeraldInvoice, MinimalInvoice, type InvoiceDocumentProps } from './invoiceTemplates';

export type { InvoiceDocumentProps } from './invoiceTemplates';
export type { InvoiceTemplate, InvoiceVariant } from './invoiceParts';

/** Sales invoice in one of three templates (classic / minimal / emerald) and three variants. */
export function InvoiceDocument(props: InvoiceDocumentProps) {
  switch (props.template) {
    case 'minimal':
      return <MinimalInvoice {...props} />;
    case 'emerald':
      return <EmeraldInvoice {...props} />;
    default:
      return <ClassicInvoice {...props} />;
  }
}
