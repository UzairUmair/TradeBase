const en = {
  edit: 'Edit service', add: 'New service', loading: 'Loading service…', retry: 'Reload service',
  loadError: 'Could not load this service. Try again or go back to the service list.',
  changed: 'The active business changed. Reopen this form before saving.',
  required: 'Enter a service name, select a unit and enter a non-negative rate.',
  numbers: 'Enter valid numbers for rate and tax, with up to two decimal places.',
  taxRange: 'Enter a tax rate between 0% and 100%.',
  unavailable: 'The service, unit or category is no longer available. Check the selections or reopen the service list.',
  saveError: 'Could not save this service. Check the details and try again.',
  refreshError: 'Service saved on this device. Reload to update the list.',
  saved: 'Service saved on this device', save: 'Save service', reload: 'Reload saved service',
  name: 'Service name', unit: 'Unit', rate: 'Rate', tax: 'Tax (%)', optional: 'Optional details',
  code: 'Code', category: 'Category', none: 'Uncategorized', description: 'Description',
};

const ur: typeof en = {
  edit: 'سروس میں ترمیم', add: 'نئی سروس', loading: 'سروس لوڈ ہو رہی ہے…', retry: 'سروس دوبارہ لوڈ کریں',
  loadError: 'سروس لوڈ نہیں ہو سکی۔ دوبارہ کوشش کریں یا سروسز کی فہرست پر واپس جائیں۔',
  changed: 'فعال کاروبار بدل گیا ہے۔ محفوظ کرنے سے پہلے فارم دوبارہ کھولیں۔',
  required: 'سروس کا نام درج کریں، اکائی منتخب کریں اور صفر یا اس سے زیادہ ریٹ درج کریں۔',
  numbers: 'ریٹ اور ٹیکس کے لیے درست اعداد درج کریں۔ اعشاریے کے بعد زیادہ سے زیادہ دو ہندسے لکھیں۔',
  taxRange: 'ٹیکس کی شرح ۰٪ سے ۱۰۰٪ کے درمیان درج کریں۔',
  unavailable: 'سروس، اکائی یا زمرہ اب دستیاب نہیں ہے۔ اپنا انتخاب چیک کریں یا سروسز کی فہرست دوبارہ کھولیں۔',
  saveError: 'سروس محفوظ نہیں ہو سکی۔ تفصیلات چیک کر کے دوبارہ کوشش کریں۔',
  refreshError: 'سروس اس ڈیوائس پر محفوظ ہو گئی ہے۔ فہرست تازہ کرنے کے لیے دوبارہ لوڈ کریں۔',
  saved: 'سروس اس ڈیوائس پر محفوظ ہو گئی ہے', save: 'سروس محفوظ کریں', reload: 'محفوظ شدہ سروس دوبارہ لوڈ کریں',
  name: 'سروس کا نام', unit: 'اکائی', rate: 'ریٹ', tax: 'ٹیکس (٪)', optional: 'اختیاری تفصیلات',
  code: 'کوڈ', category: 'زمرہ', none: 'بغیر زمرے کے', description: 'تفصیل',
};

export const serviceEditorCopy = (language: string) => language.startsWith('ur') ? ur : en;
