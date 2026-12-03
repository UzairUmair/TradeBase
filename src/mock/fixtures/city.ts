import type { Business, Category, Warehouse } from '@/types';
import { defaultExpenseCategories } from './shared';
import type { CustomerSpec, ExpenseTemplate, ProductSpec, SimSpec, SupplierSpec } from './types';

export const CITY_ID = 'biz-city';

export const cityBusiness: Business = {
  id: CITY_ID,
  name: 'City General Store',
  tagline: 'Everyday essentials, fair prices',
  ownerName: 'Sana Ahmed',
  type: 'general_store',
  phone: '+92 321 5550120',
  email: 'hello@citygeneralstore.example.pk',
  address: 'Shop 7, Block 13-D, Gulshan-e-Iqbal',
  city: 'Karachi',
  currency: 'PKR',
  invoicePrefix: 'CGS-',
  defaultTaxRate: 0,
  registrationNo: 'SAMPLE-REG-0007654',
  ntn: '7654321-0',
  strn: '00-00-0000-000-00',
  financialYearStart: '1 July',
  defaultNotes: 'Shukriya! Please visit again.',
  terms: 'Perishable items cannot be returned. Khata balances are due by month end.',
  initials: 'CG',
};

const categories: Category[] = [
  { id: 'cat-staples', name: 'Rice, Flour & Pulses', kind: 'product' },
  { id: 'cat-oil', name: 'Cooking Oil & Ghee', kind: 'product' },
  { id: 'cat-tea', name: 'Tea, Sugar & Beverages', kind: 'product' },
  { id: 'cat-dairy', name: 'Dairy & Snacks', kind: 'product' },
  { id: 'cat-spice', name: 'Spices & Condiments', kind: 'product' },
  { id: 'cat-home', name: 'Household & Personal Care', kind: 'product' },
];

const warehouses: Warehouse[] = [
  { id: 'wh-main', name: 'Main Store', address: 'Shop 7, Block 13-D, Gulshan-e-Iqbal', city: 'Karachi', manager: 'Imran Sheikh', phone: '+92 333 5550141', isDefault: true },
  { id: 'wh-room', name: 'Store Room', address: 'Behind Block 13-D market, Gulshan-e-Iqbal', city: 'Karachi', manager: 'Imran Sheikh', phone: '+92 333 5550141', isDefault: false },
];

type P = [string, string, string, string, string, number, number, ProductSpec['image'], number, string, Partial<ProductSpec>?];
const prod = (rows: P[]): ProductSpec[] =>
  rows.map(([key, name, sku, cat, unit, cost, retail, image, pop, sup, extra]) => ({ key, name, sku, cat, unit, cost, retail, image, pop, sup, tax: 0, ...extra }));

const products: ProductSpec[] = prod([
  ['rice5', 'Basmati Rice 5kg', 'RC-B5', 'cat-staples', 'u-bag', 1780, 2090, 'rice', 9, 'kwm'],
  ['rice10', 'Super Kernel Rice 10kg', 'RC-S10', 'cat-staples', 'u-bag', 3150, 3690, 'rice', 5, 'kwm', { godown: true }],
  ['atta', 'Wheat Flour (Atta) 10kg', 'FL-A10', 'cat-staples', 'u-bag', 1180, 1380, 'flour', 10, 'kwm', { godown: true }],
  ['maida', 'Fine Flour (Maida) 1kg', 'FL-M1', 'cat-staples', 'u-kg', 165, 195, 'flour', 2, 'kwm'],
  ['dal', 'Chana Dal 1kg', 'PL-CD1', 'cat-staples', 'u-kg', 290, 345, 'rice', 3, 'sfd'],
  ['oil5', 'Cooking Oil 5L Tin', 'OL-5T', 'cat-oil', 'u-pcs', 3450, 3990, 'oil', 6, 'oil', { godown: true }],
  ['oil1', 'Cooking Oil 1L Pouch', 'OL-1P', 'cat-oil', 'u-pcs', 720, 830, 'oil', 7, 'oil'],
  ['ghee', 'Banaspati Ghee 1kg', 'GH-1K', 'cat-oil', 'u-pack', 480, 560, 'oil', 4, 'oil'],
  ['tea', 'Tea Leaves 950g', 'TE-950', 'cat-tea', 'u-pack', 1640, 1920, 'tea', 6, 'habib'],
  ['teabags', 'Tea Bags (100 count)', 'TE-B100', 'cat-tea', 'u-box', 520, 620, 'tea', 3, 'habib'],
  ['sugar', 'White Sugar 1kg', 'SG-1K', 'cat-tea', 'u-kg', 140, 165, 'sugar', 8, 'kwm'],
  ['drink15', 'Soft Drink 1.5L', 'DR-15', 'cat-tea', 'u-pcs', 165, 200, 'drink', 6, 'habib'],
  ['drinkcase', 'Soft Drink 345ml (Case of 24)', 'DR-C24', 'cat-tea', 'u-ctn', 1320, 1600, 'drink', 3, 'habib', { godown: true }],
  ['water', 'Mineral Water 1.5L (Pack of 6)', 'WT-6P', 'cat-tea', 'u-pack', 330, 410, 'drink', 4, 'habib'],
  ['juice', 'Fruit Juice 1L', 'JC-1L', 'cat-tea', 'u-pcs', 230, 285, 'drink', 1.5, 'habib'],
  ['biscuit', 'Family Pack Biscuits', 'BS-FP', 'cat-dairy', 'u-pack', 90, 115, 'biscuits', 5, 'sfd'],
  ['cream', 'Cream Biscuits (Box of 12)', 'BS-C12', 'cat-dairy', 'u-box', 480, 600, 'biscuits', 3, 'sfd', { end: 'low' }],
  ['milk', 'Fresh Milk 1L (Tetra Pack)', 'ML-1L', 'cat-dairy', 'u-pcs', 235, 275, 'milk', 8, 'dairy', { batched: 'soon' }],
  ['powder', 'Powder Milk 900g', 'ML-P9', 'cat-dairy', 'u-pack', 1480, 1740, 'milk', 3, 'dairy', { batched: true }],
  ['noodles', 'Instant Noodles (Pack of 5)', 'NO-5P', 'cat-dairy', 'u-pack', 190, 240, 'box', 3, 'sfd', { batched: 'soon' }],
  ['chilli', 'Red Chilli Powder 200g', 'SP-RC2', 'cat-spice', 'u-pack', 180, 225, 'spice', 3, 'sfd', { batched: true }],
  ['turmeric', 'Turmeric Powder 200g', 'SP-TU2', 'cat-spice', 'u-pack', 140, 180, 'spice', 2, 'sfd'],
  ['salt', 'Iodized Salt 800g', 'SP-SL8', 'cat-spice', 'u-pack', 45, 60, 'spice', 3, 'sfd'],
  ['masala', 'Garam Masala 100g', 'SP-GM1', 'cat-spice', 'u-pack', 120, 160, 'spice', 1.5, 'sfd', { batched: 'soon', end: 'low' }],
  ['soap', 'Bath Soap (3-Pack)', 'HM-SO3', 'cat-home', 'u-pack', 210, 265, 'soap', 4, 'clean'],
  ['detergent', 'Laundry Detergent 1kg', 'HM-DT1', 'cat-home', 'u-pack', 430, 520, 'detergent', 5, 'clean'],
  ['dishwash', 'Dishwash Liquid 500ml', 'HM-DW5', 'cat-home', 'u-pcs', 240, 300, 'detergent', 3, 'clean'],
  ['toothpaste', 'Toothpaste 150g', 'HM-TP1', 'cat-home', 'u-pcs', 210, 270, 'soap', 2, 'clean'],
  ['shampoo', 'Shampoo Sachets (Pack of 12)', 'HM-SH12', 'cat-home', 'u-pack', 130, 175, null, 1.5, 'clean'],
  ['handwash', 'Hand Wash 250ml', 'HM-HW2', 'cat-home', 'u-pcs', 165, 215, 'soap', 1.5, 'clean', { end: 'low' }],
  ['tissue', 'Tissue Box (150 pulls)', 'HM-TS1', 'cat-home', 'u-box', 140, 190, 'box', 1.5, 'clean', { end: 'out' }],
  ['bags', 'Garbage Bags (Pack of 30)', 'HM-GB3', 'cat-home', 'u-pack', 190, 250, 'box', 0, 'clean', { inactive: true }],
]);

type C = [string, string, string, string, CustomerSpec['cat'], number, number, number, number, Partial<CustomerSpec>?];
const cust = (rows: C[]): CustomerSpec[] =>
  rows.map(([key, name, contact, area, cat, limit, days, opening, weight, extra]) => ({
    key, name, contact, city: 'Karachi', cat, limit, days, opening, weight, address: area, ...extra,
  }));

const customers: CustomerSpec[] = cust([
  ['rubina', 'Mrs. Rubina Ashraf', 'Rubina Ashraf', 'Block 13-A, Gulshan-e-Iqbal', 'retail', 40000, 30, 6200, 3, { notes: 'Monthly ration khata.' }],
  ['faisal', 'Faisal Mehmood', 'Faisal Mehmood', 'Block 10, Gulshan-e-Iqbal', 'retail', 25000, 30, 0, 2],
  ['noman', 'Noman Ali Khan', 'Noman Ali Khan', 'Block 13-C, Gulshan-e-Iqbal', 'retail', 30000, 30, 3400, 2],
  ['zubaida', 'Zubaida Begum', 'Zubaida Begum', 'Block 12, Gulshan-e-Iqbal', 'retail', 20000, 30, 0, 1.5],
  ['madina', 'Al-Madina Tuck Shop', 'Jawad Hussain', 'University Road, Karachi', 'wholesale', 150000, 15, 12000, 3],
  ['bakers', 'Gulshan Bakers', 'Tariq Baig', 'Block 14, Gulshan-e-Iqbal', 'corporate', 200000, 30, 0, 2.5],
  ['shazia', 'Dr. Shazia Memon', 'Shazia Memon', 'Block 13-B, Gulshan-e-Iqbal', 'retail', 35000, 30, 0, 1.5],
  ['saleem', 'Saleem Ahmed', 'Saleem Ahmed', 'Block 7, Gulshan-e-Iqbal', 'retail', 25000, 30, 0, 1.5],
  ['hira', 'Hira Catering Services', 'Hira Naeem', 'Block 3, Gulshan-e-Iqbal', 'corporate', 250000, 30, 0, 2.5],
  ['sultan', 'Sultan Kiryana Store', 'Sultan Mirza', 'Johar Chowrangi, Karachi', 'wholesale', 120000, 15, 0, 2],
  ['nusrat', 'Nusrat Jehan', 'Nusrat Jehan', 'Block 13-D, Gulshan-e-Iqbal', 'retail', 20000, 30, 0, 1],
  ['adeel', 'Adeel Hussain', 'Adeel Hussain', 'Block 16, Gulshan-e-Iqbal', 'retail', 25000, 30, 0, 1],
  ['zainab', 'Zainab Arshad', 'Zainab Arshad', 'Block 5, Gulshan-e-Iqbal', 'retail', 15000, 30, 0, 1],
  ['bismillah', 'Bismillah Hotel & Tea', 'Ghulam Rasool', 'Block 2, Gulshan-e-Iqbal', 'corporate', 180000, 15, 0, 2],
]);

type S = [string, string, string, number, number, string];
const suppliers: SupplierSpec[] = (
  [
    ['kwm', 'Karachi Wholesale Mart', 'Haji Younus', 15, 45000, 'KW'],
    ['sfd', 'Sindh Foods Distribution', 'Murtaza Soomro', 21, 0, 'SF'],
    ['oil', 'Al-Karam Oil & Ghee Mills', 'Abdul Karim', 14, 0, 'AK'],
    ['habib', 'Habib Tea & Beverages Agency', 'Habib Rehman', 21, 0, 'HT'],
    ['clean', 'Clean Home Products Co.', 'Farah Naz', 21, 0, 'CH'],
    ['dairy', 'Fresh Dairy Depot', 'Waseem Akram', 7, 0, 'FD'],
  ] as S[]
).map(([key, name, contact, terms, opening, billPrefix]) => ({
  key, name, contact, city: 'Karachi', terms, opening, billPrefix, address: 'SITE Area, Karachi',
}));

const T = (t: ExpenseTemplate): ExpenseTemplate => t;
const expenses: ExpenseTemplate[] = [
  T({ title: 'Shop rent — Block 13-D', cat: 'ec-rent', payee: 'Mr. Anwar Ali (Landlord)', amount: [18000, 18000], step: 1000, perMonth: [1, 1], day: 1, method: 'bank', acct: 'acc-bank', recurring: true, receiptChance: 1 }),
  T({ title: 'Staff salaries', cat: 'ec-salary', payee: 'Store staff', amount: [19000, 20000], step: 1000, perMonth: [1, 1], day: 27, method: 'cash', acct: 'acc-cash', recurring: true, receiptChance: 0.2, notes: 'Two counter staff and one helper.' }),
  T({ title: 'Electricity bill (K-Electric)', cat: 'ec-utilities', payee: 'K-Electric', amount: [9000, 13000], step: 100, perMonth: [1, 1], day: 12, method: 'wallet', acct: 'acc-jazzcash', recurring: true, receiptChance: 1 }),
  T({ title: 'Phone & internet', cat: 'ec-utilities', payee: 'PTCL', amount: [2800, 2800], step: 100, perMonth: [1, 1], day: 8, method: 'wallet', acct: 'acc-jazzcash', recurring: true, receiptChance: 0.8 }),
  T({ title: 'Delivery rickshaw', cat: 'ec-transport', payee: 'Local rickshaw', amount: [600, 2000], step: 100, perMonth: [3, 4], method: 'cash', acct: 'acc-cash', receiptChance: 0.1 }),
  T({ title: 'Flyers & WhatsApp ads', cat: 'ec-marketing', payee: 'Print shop', amount: [1000, 2500], step: 100, perMonth: [1, 1], method: 'cash', acct: 'acc-cash', receiptChance: 0.4 }),
  T({ title: 'Fridge & shelf upkeep', cat: 'ec-maintenance', payee: 'Local mechanic', amount: [1500, 3500], step: 100, perMonth: [1, 1], method: 'cash', acct: 'acc-cash', receiptChance: 0.3 }),
  T({ title: 'Carry bags & packing', cat: 'ec-supplies', payee: 'Plastic Market', amount: [2000, 3500], step: 100, perMonth: [1, 1], method: 'cash', acct: 'acc-cash', receiptChance: 0.3 }),
  T({ title: 'Tea, water & misc.', cat: 'ec-other', payee: 'Various', amount: [1000, 2500], step: 100, perMonth: [1, 2], method: 'cash', acct: 'acc-cash', receiptChance: 0.1 }),
];

export const citySpec: SimSpec = {
  seed: 20261003,
  business: cityBusiness,
  categories,
  expenseCategories: defaultExpenseCategories(),
  warehouses,
  products,
  services: [],
  customers,
  suppliers,
  accounts: [
    { id: 'acc-cash', name: 'Cash in Drawer', type: 'cash', provider: 'Cash', masked: '', opening: 120000 },
    { id: 'acc-bank', name: 'Bank Alfalah — Current', type: 'bank', provider: 'Bank Alfalah', masked: '•••• 3316', opening: 450000 },
    { id: 'acc-jazzcash', name: 'JazzCash', type: 'wallet', provider: 'JazzCash', masked: '•••• 5590', opening: 25000 },
  ],
  methodAccounts: {
    cash: [{ id: 'acc-cash' }],
    bank: [{ id: 'acc-bank' }],
    card: [{ id: 'acc-bank' }],
    cheque: [{ id: 'acc-bank' }],
    wallet: [{ id: 'acc-jazzcash', label: 'JazzCash' }],
  },
  walkinMethods: { cash: 70, wallet: 18, card: 12 },
  customerMethods: {
    retail: { cash: 60, wallet: 30, bank: 10 },
    wholesale: { cash: 40, bank: 40, cheque: 20 },
    corporate: { bank: 60, cheque: 25, cash: 15 },
  },
  monthlySales: 800000,
  cogsRatio: 0.88,
  invoicesPerMonth: 9.8,
  growth: [0.98, 1.0, 1.02, 0.96, 1.02, 1.05, 1.07, 1.02, 1.06, 1.04, 1.02, 0.7],
  kinds: [
    { id: 'walkin', share: 68, value: [19000, 90000], lines: [2, 5], cats: [], posChance: 1, serviceChance: 0 },
    { id: 'retail', share: 22, value: [24000, 105000], lines: [3, 6], cats: ['retail'], posChance: 0.3, serviceChance: 0 },
    { id: 'wholesale', share: 10, value: [160000, 380000], lines: [3, 6], cats: ['wholesale', 'corporate'], posChance: 0.2, serviceChance: 0 },
  ],
  expenses,
  oneOffExpenses: [
    { date: '2026-10-12', title: 'Shop renovation & new shelving', cat: 'ec-maintenance', payee: 'Al-Falah Interiors', amount: 160000, method: 'bank', acct: 'acc-bank', notes: 'One-off refit: new racks, tiles and lighting.', hasReceipt: true },
    { date: '2026-10-21', title: 'Chiller compressor replacement', cat: 'ec-maintenance', payee: 'Cool Tech Services', amount: 38000, method: 'bank', acct: 'acc-bank', notes: 'Dairy chiller stopped working; compressor replaced.', hasReceipt: true },
  ],
  cancelledInvoiceIdx: [64],
  drafts: 2,
  saleReturns: [
    { daysAgo: 150, settlement: 'cash', reason: 'not_required' },
    { daysAgo: 75, settlement: 'balance', reason: 'other' },
    { daysAgo: 25, settlement: 'cash', reason: 'damaged_in_transit' },
  ],
  purchaseReturns: [{ daysAgo: 100, settlement: 'balance', reason: 'damaged_in_transit' }],
  adjustments: [
    { daysAgo: 280, reason: 'damaged', note: 'Packs crushed in storage.' },
    { daysAgo: 220, reason: 'expired', note: 'Past best-before date.' },
    { daysAgo: 170, reason: 'lost', note: 'Short after weekly count.' },
    { daysAgo: 110, reason: 'found', note: 'Found in store room.' },
    { daysAgo: 60, reason: 'count_correction', note: 'Cycle count correction.' },
    { daysAgo: 20, reason: 'internal_use', note: 'Used for staff tea.' },
  ],
  godownReceipts: [170, 70],
  quoteCount: 4,
  transferRoutes: [
    { from: 'acc-cash', to: 'acc-bank', keep: 80000 },
    { from: 'acc-jazzcash', to: 'acc-bank', keep: 10000 },
  ],
  ownerMoves: [
    { type: 'deposit', daysAgo: 300, acct: 'acc-bank', amount: 200000, note: 'Owner capital for festive stock.' },
    { type: 'withdrawal', daysAgo: 230, acct: 'acc-bank', amount: 60000, note: 'Owner drawings.' },
    { type: 'withdrawal', daysAgo: 90, acct: 'acc-bank', amount: 60000, note: 'Owner drawings.' },
  ],
  adjustUserId: 'emp-imran',
};
