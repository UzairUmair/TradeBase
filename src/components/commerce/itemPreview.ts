import { parseMinorUnits } from '@/domain/money';
import { priceDocumentEntry } from '@/domain/money/documentEntry';

/** Preview only. The composer revalidates the entire merged cart before posting. */
export function itemPreview(item: {id:string; price:number}, input:string) {
  try {
    const milli = parseMinorUnits(input, 3);
    const qty = milli / 1000;
    if (milli <= 0 || parseMinorUnits(String(qty), 3) !== milli) return;
    const { totals } = priceDocumentEntry({
      items: [{ refId:item.id, qty, unitPrice:item.price, discountPct:0 }],
      discount:'0', tax:'0',
    });
    return { qty, milli, subtotal:totals.totalMinor / 100 };
  } catch {
    // Incomplete input must remain editable without creating a line.
    return;
  }
}
