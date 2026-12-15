import type { InvoiceTemplateId } from '@/services/invoicePresentation';

export const invoiceThumbnails: Record<InvoiceTemplateId, number> = {
  corporate_blue: require('@/assets/invoice-templates/corporate_blue.png'),
  modern_minimal: require('@/assets/invoice-templates/modern_minimal.png'),
  emerald_sidebar: require('@/assets/invoice-templates/emerald_sidebar.png'),
  editorial_serif: require('@/assets/invoice-templates/editorial_serif.png'),
  graphite_ledger: require('@/assets/invoice-templates/graphite_ledger.png'),
  swiss_coral: require('@/assets/invoice-templates/swiss_coral.png'),
  copper_boutique: require('@/assets/invoice-templates/copper_boutique.png'),
  soft_indigo: require('@/assets/invoice-templates/soft_indigo.png'),
  urdu_english: require('@/assets/invoice-templates/urdu_english.png'),
  olive_compact: require('@/assets/invoice-templates/olive_compact.png'),
};
