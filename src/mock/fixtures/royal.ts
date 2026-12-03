import type { Business, Category, Warehouse } from '@/types';
import { defaultExpenseCategories } from './shared';
import type { CustomerSpec, ExpenseTemplate, ProductSpec, ServiceSpec, SimSpec, SupplierSpec } from './types';

export const ROYAL_ID = 'biz-royal';

export const royalBusiness: Business = {
  id: ROYAL_ID,
  name: 'Royal Electronics',
  tagline: 'Quality electronics, trusted since 2008',
  ownerName: 'Ali Raza',
  type: 'electronics',
  phone: '+92 300 5550110',
  email: 'info@royalelectronics.example.pk',
  address: 'Shop 14, Hall Road Electronics Market',
  city: 'Lahore',
  currency: 'PKR',
  invoicePrefix: 'INV-',
  defaultTaxRate: 16,
  registrationNo: 'SAMPLE-REG-0001234',
  ntn: '1234567-8',
  strn: '12-34-5678-901-23',
  financialYearStart: '1 July',
  defaultNotes: 'Thank you for your business!',
  terms: 'Goods once sold are not returnable without the bill. Warranty as per manufacturer terms.',
  initials: 'RE',
};

const categories: Category[] = [
  { id: 'cat-lighting', name: 'Lighting', kind: 'product' },
  { id: 'cat-cables', name: 'Cables & Chargers', kind: 'product' },
  { id: 'cat-mobile', name: 'Mobile Accessories', kind: 'product' },
  { id: 'cat-appliances', name: 'Home Appliances', kind: 'product' },
  { id: 'cat-audio', name: 'Audio', kind: 'product' },
  { id: 'cat-power', name: 'Power & Batteries', kind: 'product' },
  { id: 'cat-svc-install', name: 'Installation & Setup', kind: 'service' },
  { id: 'cat-svc-repair', name: 'Repair & Support', kind: 'service' },
];

const warehouses: Warehouse[] = [
  { id: 'wh-main', name: 'Main Warehouse - Hall Road', address: 'Shop 14, Hall Road Electronics Market', city: 'Lahore', manager: 'Usman Tariq', phone: '+92 321 5550131', isDefault: true },
  { id: 'wh-godown', name: 'Township Godown', address: 'Plot 22, Sector A-2, Township', city: 'Lahore', manager: 'Rashid Mehmood', phone: '+92 333 5550152', isDefault: false },
];

type P = [string, string, string, string, number, number, ProductSpec['image'], number, string, Partial<ProductSpec>?];
const prod = (cat: string, rows: P[]): ProductSpec[] =>
  rows.map(([key, name, sku, unit, cost, retail, image, pop, sup, extra]) => ({ key, name, sku, cat, unit, cost, retail, image, pop, sup, ...extra }));

const products: ProductSpec[] = [
  ...prod('cat-lighting', [
    ['led12', 'LED Bulb 12W', 'LB-12W', 'u-pcs', 500, 650, 'bulb', 9, 'shaheen', {
      variants: [
        { name: 'Warm White', sku: 'LB-12W-WW', price: 650, share: 0.3 },
        { name: 'Cool White', sku: 'LB-12W-CW', price: 650, share: 0.4 },
        { name: 'Daylight', sku: 'LB-12W-DL', price: 680, share: 0.3 },
      ],
    }],
    ['led9', 'LED Bulb 9W', 'LB-09W', 'u-pcs', 390, 520, 'bulb', 6, 'shaheen'],
    ['tube', 'LED Tube Light 4ft 18W', 'LT-18W', 'u-pcs', 780, 1050, 'bulb', 3, 'shaheen'],
    ['panel', 'LED Panel Light 24W Round', 'LP-24W', 'u-pcs', 1250, 1650, 'bulb', 2, 'shaheen'],
    ['strip', 'LED Strip Light 5m RGB', 'LS-5M', 'u-pcs', 1150, 1550, 'bulb', 2, 'shaheen'],
    ['flood', 'LED Flood Light 50W', 'LF-50W', 'u-pcs', 1850, 2450, 'bulb', 1.5, 'shaheen', { end: 'low' }],
    ['cfl', 'CFL Energy Saver 25W', 'CF-25W', 'u-pcs', 280, 380, 'bulb', 0, 'shaheen', { inactive: true }],
  ]),
  ...prod('cat-cables', [
    ['usb1', 'USB Cable 1m', 'UC-1M', 'u-pcs', 190, 300, 'cable', 8, 'rafiq'],
    ['typec', 'Type-C Fast Charging Cable 1m', 'UC-C1', 'u-pcs', 340, 550, 'cable', 6, 'rafiq'],
    ['chg25', 'Mobile Charger 25W', 'MC-25W', 'u-pcs', 780, 1200, 'charger', 8, 'rafiq', {
      variants: [
        { name: 'Black', sku: 'MC-25W-BK', price: 1200, share: 0.6 },
        { name: 'White', sku: 'MC-25W-WH', price: 1200, share: 0.4 },
      ],
    }],
    ['chg65', 'Laptop Charger Universal 65W', 'LC-65W', 'u-pcs', 1650, 2400, 'charger', 2, 'rafiq'],
    ['hdmi', 'HDMI Cable 1.5m', 'HD-15', 'u-pcs', 360, 600, 'cable', 3, 'indus'],
    ['ext6', 'Extension Board 6-Socket 3m', 'EB-6S3', 'u-pcs', 1050, 1550, 'switch', 4, 'indus'],
    ['wire', 'Copper Wire 1.5mm 90m Coil', 'CW-15', 'u-pcs', 4300, 5600, 'cable', 4, 'indus'],
    ['aux', 'AUX Cable 3.5mm 1.5m', 'AX-15', 'u-pcs', 120, 220, 'cable', 2, 'rafiq'],
  ]),
  ...prod('cat-mobile', [
    ['earbuds', 'Wireless Earbuds Pro', 'WE-PRO', 'u-pcs', 2100, 3200, 'headphones', 2.5, 'noor', {
      end: 'out',
      variants: [
        { name: 'Black', sku: 'WE-PRO-BK', price: 3200, share: 0.55 },
        { name: 'White', sku: 'WE-PRO-WH', price: 3200, share: 0.45 },
      ],
    }],
    ['case', 'Phone Back Case (Assorted)', 'PC-AST', 'u-pcs', 110, 250, 'phone', 2, 'noor'],
    ['glass', 'Tempered Glass Protector', 'TG-PRT', 'u-pcs', 60, 150, 'phone', 4, 'noor'],
    ['holder', 'Car Phone Holder', 'CH-01', 'u-pcs', 240, 450, 'phone', 1, 'noor'],
    ['feature', 'Feature Phone 2.4in Dual SIM', 'FP-24', 'u-pcs', 3200, 4200, 'phone', 2, 'noor'],
    ['mic', 'Wireless Karaoke Microphone', 'KM-01', 'u-pcs', 1500, 2300, null, 1, 'sound', { end: 'out' }],
  ]),
  ...prod('cat-appliances', [
    ['fan', 'Ceiling Fan 56in Energy Saver', 'CF-56', 'u-pcs', 7800, 9800, 'fan', 5, 'pakfan', { godown: true }],
    ['pedestal', 'Pedestal Fan 18in', 'PF-18', 'u-pcs', 6100, 7800, 'fan', 3, 'pakfan', { godown: true }],
    ['iron', 'Dry Iron 1200W', 'DI-12', 'u-pcs', 1400, 2100, 'iron', 1.5, 'sapphire', { end: 'low' }],
    ['kettle', 'Electric Kettle 1.7L', 'EK-17', 'u-pcs', 1750, 2600, 'kettle', 1.5, 'sapphire', { end: 'out' }],
    ['plug', 'Smart Plug 16A', 'SP-16A', 'u-pcs', 1750, 2450, 'plug', 2, 'global', { end: 'low' }],
    ['blender', 'Hand Blender 300W', 'HB-300', 'u-pcs', 2100, 3100, 'kettle', 1.5, 'sapphire'],
    ['tv', 'LED TV 32in Smart', 'TV-32', 'u-pcs', 26000, 32500, 'tv', 3, 'global', { godown: true }],
    ['stb', 'Analog Set-Top Box', 'ST-AN', 'u-pcs', 2100, 2800, 'box', 0, 'global', { inactive: true }],
  ]),
  ...prod('cat-audio', [
    ['speaker', 'Bluetooth Speaker 10W', 'BS-10W', 'u-pcs', 1850, 2750, 'speaker', 2, 'sound', { end: 'low' }],
    ['wired', 'Wired Headphones with Mic', 'WH-MIC', 'u-pcs', 420, 750, 'headphones', 3, 'sound'],
    ['soundbar', 'Home Theatre Soundbar 2.1', 'SB-21', 'u-pcs', 8900, 12500, 'speaker', 1.5, 'sound'],
    ['bell', 'Wired Doorbell', 'DB-01', 'u-pcs', 480, 750, 'switch', 0, 'sound', { inactive: true }],
  ]),
  ...prod('cat-power', [
    ['pb10', 'Power Bank 10,000mAh', 'PB-10K', 'u-pcs', 2250, 3200, 'powerbank', 5, 'punjab'],
    ['pb20', 'Power Bank 20,000mAh', 'PB-20K', 'u-pcs', 3900, 5300, 'powerbank', 2, 'punjab'],
    ['aa', 'AA Cell Battery (Pack of 4)', 'AA-4P', 'u-pack', 140, 240, 'battery', 4, 'punjab', { batched: true }],
    ['ups', 'Mini UPS for Wi-Fi Router', 'UP-12V', 'u-pcs', 3300, 4500, 'battery', 2, 'punjab', { end: 'low' }],
    ['lantern', 'Solar Rechargeable Lantern', 'SL-01', 'u-pcs', 1650, 2400, 'bulb', 1.5, 'punjab', { end: 'low' }],
    ['switch', 'Modular Wall Switch 1-Gang', 'MS-1G', 'u-pcs', 160, 280, 'switch', 3, 'shaheen'],
    ['surge', 'Surge Protector 4-Way', 'SG-4W', 'u-pcs', 1200, 1800, null, 2, 'indus'],
  ]),
];

const services: ServiceSpec[] = [
  { key: 'install', name: 'Installation Service', code: 'SV-INST', cat: 'cat-svc-install', rate: 1500, rateUnit: 'per job', desc: 'On-site installation of fans, lights and appliances.' },
  { key: 'visit', name: 'Home Visit & Inspection', code: 'SV-VISIT', cat: 'cat-svc-install', rate: 800, rateUnit: 'per visit', desc: 'Technician visit with fault inspection.' },
  { key: 'repair', name: 'Appliance Repair — Labour', code: 'SV-REPR', cat: 'cat-svc-repair', rate: 1200, rateUnit: 'per hour', desc: 'Workshop labour for small appliance repairs.' },
  { key: 'wiring', name: 'Wiring & Fitting Charges', code: 'SV-WIRE', cat: 'cat-svc-install', rate: 2500, rateUnit: 'per job', desc: 'Concealed and open wiring fitting.' },
  { key: 'warranty', name: 'Extended Warranty — 1 Year', code: 'SV-WARR', cat: 'cat-svc-repair', rate: 1800, rateUnit: 'per item', desc: 'One extra year of shop-backed warranty.' },
  { key: 'software', name: 'Mobile Software Support', code: 'SV-SOFT', cat: 'cat-svc-repair', rate: 600, rateUnit: 'per device', desc: 'Flashing, updates and data transfer.', inactive: true },
];

type C = [string, string, string, string, CustomerSpec['cat'], number, number, number, number, Partial<CustomerSpec>?];
const cust = (rows: C[]): CustomerSpec[] =>
  rows.map(([key, name, contact, city, cat, limit, days, opening, weight, extra]) => ({
    key, name, contact, city, cat, limit, days, opening, weight, address: `${city === 'Lahore' ? 'Main Boulevard, ' : 'Bazaar Road, '}${city}`, ...extra,
  }));

const customers: CustomerSpec[] = cust([
  ['alhassan', 'Al-Hassan Traders', 'Hassan Raza', 'Lahore', 'wholesale', 800000, 30, 120000, 5, { notes: 'Preferred wholesale buyer. Pays by cheque.' }],
  ['ahmed', 'Ahmed Distributors', 'Ahmed Mukhtar', 'Faisalabad', 'wholesale', 1000000, 45, 0, 5],
  ['metro', 'Metro Wholesale', 'Kamran Aslam', 'Lahore', 'wholesale', 1200000, 30, 250000, 4],
  ['crescent', 'Crescent Supplies', 'Tahir Mehmood', 'Gujranwala', 'wholesale', 600000, 30, 0, 3],
  ['bright', 'Bright Home Store', 'Saima Iqbal', 'Lahore', 'retail', 150000, 15, 0, 2],
  ['khan', 'Khan & Sons', 'Imran Khan', 'Multan', 'wholesale', 500000, 30, 85000, 3],
  ['naveed', 'Naveed Computers', 'Naveed Akhtar', 'Lahore', 'retail', 100000, 7, 0, 2],
  ['pakarab', 'Pak-Arab International Trading & Electrical Contractors (Pvt.) Limited', 'Engr. Zahid Hussain', 'Lahore', 'corporate', 5000000, 45, 0, 1.5, { notes: 'Contractor account — project-based supply.' }],
  ['zamzam', 'Zam Zam Electronics', 'Waqas Ahmad', 'Sialkot', 'wholesale', 400000, 21, 0, 2],
  ['shalimar', 'Shalimar Electric Mart', 'Rizwan Butt', 'Lahore', 'wholesale', 450000, 30, 0, 2],
  ['fazal', 'Fazal Brothers', 'Fazal Karim', 'Sargodha', 'retail', 120000, 15, 0, 1],
  ['gulberg', 'Gulberg Interiors', 'Hira Saeed', 'Lahore', 'corporate', 900000, 30, 0, 1.5],
  ['madina', 'Madina Mobile Center', 'Adnan Yousuf', 'Faisalabad', 'wholesale', 350000, 21, 45000, 2],
  ['techno', 'Techno Hub', 'Faizan Qureshi', 'Lahore', 'retail', 80000, 7, 0, 1],
  ['darussalam', 'Dar-ul-Salam Trading Co.', 'Farhan Dar', 'Rawalpindi', 'wholesale', 700000, 30, 0, 2],
  ['starlight', 'Star Light House', 'Moin Sheikh', 'Gujranwala', 'retail', 150000, 15, 0, 1],
  ['capital', 'Capital Builders & Developers', 'Ch. Anwar Elahi', 'Islamabad', 'corporate', 3000000, 60, 0, 1.5],
  ['telecom', 'Lahore Telecom Services', 'Shahid Nawaz', 'Lahore', 'corporate', 1500000, 30, 0, 1.5],
  ['mian', 'Mian Electric Store', 'Mian Saleem', 'Okara', 'retail', 100000, 15, 0, 1],
  ['alnoor', 'Al-Noor Medical Complex', 'Dr. Naila Shah', 'Lahore', 'corporate', 800000, 30, 0, 1],
  ['hamza', 'Hamza Mobile Zone', 'Hamza Tariq', 'Lahore', 'retail', 60000, 7, 0, 1],
  ['sunrise', 'Sunrise Electronics', 'Bilal Chaudhry', 'Multan', 'wholesale', 300000, 21, 0, 1.5],
  ['rehman', 'Rehman Hardware', 'Abdul Rehman', 'Gujranwala', 'retail', 90000, 15, 0, 1],
  ['elite', 'Elite Furnishers', 'Sana Javed', 'Faisalabad', 'retail', 120000, 15, 0, 1],
  ['kashif', 'Kashif Electric Works', 'Kashif Ali', 'Lahore', 'retail', 50000, 7, 0, 1, { inactive: true }],
  ['newera', 'New Era Traders', 'Zeeshan Haider', 'Multan', 'wholesale', 400000, 30, 0, 1.5],
]);

type S = [string, string, string, string, number, number, string, Partial<SupplierSpec>?];
const supp = (rows: S[]): SupplierSpec[] =>
  rows.map(([key, name, contact, city, terms, opening, billPrefix, extra]) => ({
    key, name, contact, city, terms, opening, billPrefix, address: `Industrial Estate, ${city}`, ...extra,
  }));

const suppliers: SupplierSpec[] = supp([
  ['rafiq', 'Rafiq Electronics', 'Rafiq Ahmad', 'Lahore', 21, 0, 'RE'],
  ['global', 'Global Supplies Co.', 'Danish Siddiqui', 'Karachi', 30, 180000, 'GS'],
  ['shaheen', 'Shaheen Lighting Industries', 'Shaheen Akhtar', 'Gujranwala', 30, 0, 'SL'],
  ['indus', 'Indus Cable Works', 'Munir Hussain', 'Lahore', 21, 95000, 'IC'],
  ['punjab', 'Punjab Power Systems', 'Irfan Malik', 'Lahore', 30, 0, 'PP'],
  ['sapphire', 'Sapphire Home Appliances Distribution', 'Yasir Bashir', 'Faisalabad', 30, 0, 'SH'],
  ['noor', 'Noor Mobile Accessories Traders', 'Noor Elahi', 'Lahore', 14, 0, 'NM'],
  ['sound', 'SoundWave Imports', 'Khurram Shahzad', 'Karachi', 21, 0, 'SW'],
  ['pakfan', 'Pak Fan Industries (Pvt.) Ltd.', 'Aslam Cheema', 'Gujrat', 45, 0, 'PF'],
]);

const T = (t: ExpenseTemplate): ExpenseTemplate => t;
const expenses: ExpenseTemplate[] = [
  T({ title: 'Shop rent — Hall Road', cat: 'ec-rent', payee: 'Haji Abdul Latif (Landlord)', amount: [72000, 72000], step: 1000, perMonth: [1, 1], day: 3, method: 'bank', acct: 'acc-meezan', recurring: true, receiptChance: 1, notes: 'Monthly rent, paid by transfer.' }),
  T({ title: 'Township godown rent', cat: 'ec-rent', payee: 'M. Saleem Estate', amount: [16000, 16000], step: 1000, perMonth: [1, 1], day: 5, method: 'bank', acct: 'acc-hbl', recurring: true, receiptChance: 0.9 }),
  T({ title: 'Staff salaries', cat: 'ec-salary', payee: 'Shop staff', amount: [112000, 118000], step: 1000, perMonth: [1, 1], day: 27, method: 'bank', acct: 'acc-meezan', recurring: true, receiptChance: 0.5, notes: 'Three sales staff and one helper.' }),
  T({ title: 'Electricity bill (LESCO)', cat: 'ec-utilities', payee: 'LESCO', amount: [24000, 36000], step: 100, perMonth: [1, 1], day: 14, method: 'bank', acct: 'acc-hbl', recurring: true, receiptChance: 1 }),
  T({ title: 'Internet — fibre connection', cat: 'ec-utilities', payee: 'Nayatel Business', amount: [4500, 4500], step: 100, perMonth: [1, 1], day: 9, method: 'wallet', acct: 'acc-easypaisa', recurring: true, receiptChance: 0.8 }),
  T({ title: 'Delivery transport', cat: 'ec-transport', payee: 'Rizwan Loader Service', amount: [1500, 6500], step: 100, perMonth: [3, 4], method: 'cash', acct: 'acc-cash', receiptChance: 0.2 }),
  T({ title: 'Fuel — delivery van', cat: 'ec-transport', payee: 'PSO Fuel Station', amount: [4000, 7500], step: 100, perMonth: [1, 2], method: 'cash', acct: 'acc-cash', receiptChance: 0.6 }),
  T({ title: 'Facebook & Google ads', cat: 'ec-marketing', payee: 'Meta / Google', amount: [9000, 16000], step: 500, perMonth: [1, 1], method: 'card', acct: 'acc-hbl', receiptChance: 1 }),
  T({ title: 'Shop maintenance', cat: 'ec-maintenance', payee: 'Local contractor', amount: [3000, 9000], step: 500, perMonth: [1, 1], method: 'cash', acct: 'acc-cash', receiptChance: 0.3 }),
  T({ title: 'Tea, water & misc.', cat: 'ec-other', payee: 'Various', amount: [2500, 7000], step: 100, perMonth: [1, 2], method: 'cash', acct: 'acc-cash', receiptChance: 0.1 }),
  T({ title: 'Packing material', cat: 'ec-supplies', payee: 'Hall Road Packaging', amount: [3000, 8000], step: 100, perMonth: [1, 1], method: 'cash', acct: 'acc-cash', receiptChance: 0.4 }),
];

export const royalSpec: SimSpec = {
  seed: 20260528,
  business: royalBusiness,
  categories,
  expenseCategories: defaultExpenseCategories(),
  warehouses,
  products,
  services,
  customers,
  suppliers,
  accounts: [
    { id: 'acc-cash', name: 'Cash in Hand', type: 'cash', provider: 'Cash', masked: '', opening: 250000 },
    { id: 'acc-meezan', name: 'Meezan Bank — Current', type: 'bank', provider: 'Meezan Bank', masked: '•••• 4821', opening: 1200000 },
    { id: 'acc-hbl', name: 'HBL — Business', type: 'bank', provider: 'HBL', masked: '•••• 7709', opening: 700000 },
    { id: 'acc-easypaisa', name: 'Easypaisa', type: 'wallet', provider: 'Easypaisa', masked: '•••• 1042', opening: 85000 },
    { id: 'acc-jazzcash', name: 'JazzCash', type: 'wallet', provider: 'JazzCash', masked: '•••• 7731', opening: 60000 },
  ],
  methodAccounts: {
    cash: [{ id: 'acc-cash' }],
    bank: [{ id: 'acc-meezan' }, { id: 'acc-hbl' }],
    card: [{ id: 'acc-hbl' }],
    cheque: [{ id: 'acc-meezan' }, { id: 'acc-hbl' }],
    wallet: [{ id: 'acc-easypaisa', label: 'Easypaisa' }, { id: 'acc-jazzcash', label: 'JazzCash' }],
  },
  walkinMethods: { cash: 55, card: 20, wallet: 25 },
  customerMethods: {
    wholesale: { bank: 45, cheque: 40, cash: 10, wallet: 5 },
    corporate: { bank: 60, cheque: 40 },
    retail: { cash: 50, wallet: 30, bank: 20 },
  },
  monthlySales: 2800000,
  cogsRatio: 0.83,
  invoicesPerMonth: 15.5,
  growth: [1.05, 1.05, 1.0, 1.08, 1.1, 1.2, 1.05, 1.1, 0.42, 1.05, 1.0, 0.6],
  kinds: [
    { id: 'walkin', share: 40, value: [6000, 45000], lines: [1, 3], cats: [], posChance: 0.7, serviceChance: 0.05 },
    { id: 'retail', share: 22, value: [25000, 110000], lines: [2, 4], cats: ['retail'], posChance: 0.15, serviceChance: 0.15 },
    { id: 'wholesale', share: 38, value: [340000, 720000], lines: [3, 6], cats: ['wholesale', 'corporate'], posChance: 0, serviceChance: 0.05 },
  ],
  expenses,
  oneOffExpenses: [
    { date: '2026-03-18', title: 'Staff Eid bonus', cat: 'ec-salary', payee: 'Shop staff', amount: 60000, method: 'bank', acct: 'acc-meezan', notes: 'One-off festive bonus.', hasReceipt: false },
    { date: '2026-04-20', title: 'Shop signage replacement', cat: 'ec-maintenance', payee: 'Neon Arts Hall Road', amount: 55000, method: 'bank', acct: 'acc-hbl', notes: 'New LED signboard.', hasReceipt: true },
    { date: '2026-05-24', title: 'Staff Eid-ul-Adha bonus', cat: 'ec-salary', payee: 'Shop staff', amount: 60000, method: 'bank', acct: 'acc-meezan', notes: 'One-off festive bonus.', hasReceipt: false },
  ],
  cancelledInvoiceIdx: [58, 171],
  drafts: 3,
  bigInvoice: { customer: 'pakarab', value: 2560000, daysAgo: 96 },
  saleReturns: [
    { daysAgo: 190, settlement: 'balance', reason: 'defective' },
    { daysAgo: 150, settlement: 'cash', reason: 'wrong_item' },
    { daysAgo: 96 - 30, settlement: 'balance', reason: 'damaged_in_transit' },
    { daysAgo: 52, settlement: 'cash', reason: 'not_required' },
    { daysAgo: 17, settlement: 'balance', reason: 'defective' },
  ],
  purchaseReturns: [
    { daysAgo: 170, settlement: 'balance', reason: 'defective' },
    { daysAgo: 104, settlement: 'cash', reason: 'damaged_in_transit' },
    { daysAgo: 34, settlement: 'balance', reason: 'wrong_item' },
  ],
  adjustments: [
    { daysAgo: 310, reason: 'damaged', note: 'Dropped during unloading.' },
    { daysAgo: 265, reason: 'lost', note: 'Missing after stock count.' },
    { daysAgo: 230, reason: 'found', note: 'Found behind shelf during cleaning.' },
    { daysAgo: 190, reason: 'count_correction', note: 'Cycle count correction.' },
    { daysAgo: 150, reason: 'internal_use', note: 'Used as shop display.' },
    { daysAgo: 120, reason: 'expired', note: 'Batteries past shelf life.' },
    { daysAgo: 85, reason: 'damaged', note: 'Water damage in godown.' },
    { daysAgo: 55, reason: 'count_correction', note: 'Cycle count correction.' },
    { daysAgo: 30, reason: 'lost', note: 'Unaccounted units after audit.' },
    { daysAgo: 12, reason: 'internal_use', note: 'Used for shop demo counter.' },
  ],
  godownReceipts: [215, 130, 55],
  quoteCount: 12,
  transferRoutes: [
    { from: 'acc-cash', to: 'acc-meezan', keep: 150000 },
    { from: 'acc-easypaisa', to: 'acc-hbl', keep: 20000 },
    { from: 'acc-hbl', to: 'acc-meezan', keep: 1500000 },
    { from: 'acc-jazzcash', to: 'acc-meezan', keep: 15000 },
  ],
  ownerMoves: [
    { type: 'deposit', daysAgo: 320, acct: 'acc-meezan', amount: 500000, note: 'Additional capital for festive stock.' },
    { type: 'withdrawal', daysAgo: 262, acct: 'acc-meezan', amount: 500000, note: 'Owner drawings.' },
    { type: 'withdrawal', daysAgo: 190, acct: 'acc-meezan', amount: 700000, note: 'Owner drawings — Eid-ul-Adha.' },
    { type: 'withdrawal', daysAgo: 70, acct: 'acc-hbl', amount: 600000, note: 'Owner drawings.' },
  ],
  adjustUserId: 'emp-usman',
};
