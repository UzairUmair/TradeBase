export function variantEditorCopy(language: string) {
  const urdu = language.startsWith('ur');
  const text = (en: string, ur: string) => urdu ? ur : en;
  return {
    title: text('Product variants', 'مصنوعات کی اقسام'),
    missing: text('Product unavailable. Reopen it from Products.', 'مصنوعہ دستیاب نہیں۔ مصنوعات کی فہرست سے دوبارہ کھولیں۔'),
    description: text('Each variant has its own SKU, prices and stock. Receive and sell it separately. Existing stock stays with the original product.', 'ہر قسم کا الگ کوڈ، قیمتیں اور اسٹاک ہیں۔ ہر قسم الگ وصول اور فروخت کریں۔ موجودہ اسٹاک اصل مصنوعے کے ساتھ رہے گا۔'),
    loading: text('Loading variants…', 'اقسام لوڈ ہو رہی ہیں…'),
    failed: text('Could not load variants. Try again.', 'اقسام لوڈ نہیں ہو سکیں۔ دوبارہ کوشش کریں۔'),
    saved: text('Variant saved on this device. Reload to see it and continue.', 'قسم اس آلے پر محفوظ ہو گئی ہے۔ اسے دیکھنے اور جاری رکھنے کے لیے دوبارہ لوڈ کریں۔'),
    saveFailed: text('Could not save the variant. Check the label, unique SKU and prices, then try again.', 'قسم محفوظ نہیں ہو سکی۔ نام، منفرد کوڈ اور قیمتیں جانچ کر دوبارہ کوشش کریں۔'),
    recover: text('Reload saved variant', 'محفوظ قسم دوبارہ لوڈ کریں'),
    retry: text('Try again', 'دوبارہ کوشش کریں'),
    reload: text('Reload variants', 'اقسام دوبارہ لوڈ کریں'),
    unavailable: text('Variants aren’t available on this device yet. Update the app and try again.', 'اس آلے پر ابھی اقسام دستیاب نہیں۔ ایپ اپ ڈیٹ کر کے دوبارہ کوشش کریں۔'),
    add: text('Add variant', 'قسم شامل کریں'),
    label: text('Variant label (for example Blue / Large)', 'قسم کا نام (مثلاً نیلا / بڑا)'),
    sku: text('Separate SKU', 'الگ کوڈ (SKU)'),
    barcode: text('Barcode (optional)', 'بارکوڈ (اختیاری)'),
    purchase: text('Purchase price', 'قیمت خرید'),
    retail: text('Retail price', 'پرچون قیمت'),
    wholesale: text('Wholesale price (optional)', 'تھوک قیمت (اختیاری)'),
    saving: text('Saving variant…', 'قسم محفوظ ہو رہی ہے…'),
    create: text('Create variant', 'قسم بنائیں'),
    archived: text('Archived', 'غیر فعال'),
    active: text('Active', 'فعال'),
    stock: text('Stock', 'اسٹاک'),
    edit: (label: string) => text(`Edit ${label}`, `${label} میں ترمیم کریں`),
    empty: text('No variants for this product.', 'اس مصنوعے کی کوئی قسم نہیں۔'),
  };
}
