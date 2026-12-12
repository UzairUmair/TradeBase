import type { InvoicePrintModel } from './invoicePresentation';

export const sampleInvoice: InvoicePrintModel = {
  business: 'Sample Trading Co.', businessDetails: 'Karachi, Pakistan\nbilling@example.com',
  customer: 'Demo Retail Store', customerDetails: 'Karachi, Pakistan',
  number: 'TB-2026-0012', issued: '11 Dec 2026', due: '18 Dec 2026', terms: 'Net 7 days',
  currency: 'PKR', notes: 'Please include the invoice number with your payment.',
  status: 'partial', language: 'en', brand: true, demo: true,
  lines: [
    { name: 'A4 Copy Paper', quantity: 10, price: 1250, amount: 12500 },
    { name: 'Ballpoint Pens', quantity: 20, price: 75, amount: 1500 },
    { name: 'Packing Tape', quantity: 6, price: 350, amount: 2100 },
    { name: 'Shipping Labels', quantity: 4, price: 475, amount: 1900 },
    { name: 'Packing Service', unit: 'Hours', quantity: 2.5, price: 800, amount: 2000 },
  ],
  subtotal: 20000, discount: 1000, tax: 0, charges: 0, total: 19000, paid: 5000, balance: 14000, asOf: '11 Dec 2026',
};
