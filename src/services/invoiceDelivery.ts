import { Asset } from 'expo-asset';
import { File, Directory, Paths } from 'expo-file-system';
import { requireOptionalNativeModule } from 'expo-modules-core';
import * as Print from 'expo-print';
import * as Sharing from 'expo-sharing';
import { Platform } from 'react-native';
import { assertAccountAccess } from './accountAccessEpoch';

interface InvoicePages {
  render(pdf: string, name: string, pages: number): Promise<string[]>;
  share(files: string[]): Promise<void>;
  save(files: string[]): Promise<number>;
}

const nativePages = Platform.OS === 'android' ? requireOptionalNativeModule<InvoicePages>('TradeBaseInvoicePages') : null;
export const invoiceImagesAvailable = Boolean(nativePages);
export const invoiceGallerySaveAvailable = Boolean(nativePages && Number(Platform.Version) >= 29);
let fontPromise: Promise<string> | undefined;

export function bundledInvoiceFont() {
  fontPromise ??= (async () => {
    const [asset] = await Asset.loadAsync(require('@expo-google-fonts/noto-naskh-arabic/400Regular/NotoNaskhArabic_400Regular.ttf'));
    if (!asset) throw new Error('The bundled Urdu font is unavailable.');
    if (Platform.OS !== 'web') {
      if (!asset.localUri) throw new Error('The bundled Urdu font is unavailable.');
      return new File(asset.localUri).base64();
    }
    const response = await fetch(asset.uri);
    if (!response.ok) throw new Error('The bundled Urdu font is unavailable.');
    const data = new Uint8Array(await response.arrayBuffer());
    let binary = '';
    for (let offset = 0; offset < data.length; offset += 8192) binary += String.fromCharCode(...data.subarray(offset, offset + 8192));
    return btoa(binary);
  })().catch(error => { fontPromise = undefined; throw error; });
  return fontPromise;
}

const printOptions = (html: string) => ({ html, width: 596, height: 842, textZoom: 100, margins: { top: 0, bottom: 0, left: 0, right: 0 } });

export type InvoiceDelivery = 'pdf' | 'print' | 'images' | 'whatsapp' | 'save';

export async function deliverInvoice(action: InvoiceDelivery, doc: { html: string; pageCount: number }, number: string, epoch: number) {
  assertAccountAccess(epoch);
  if (Platform.OS === 'web') {
    if (action !== 'print' && action !== 'pdf') throw new Error('Image export is available in the TradeBase Android app.');
    const frame = document.querySelector<HTMLIFrameElement>('#tradebase-invoice-preview');
    if (!frame?.contentWindow) throw new Error('Open the invoice preview first.');
    await frame.contentDocument?.fonts.ready;
    assertAccountAccess(epoch);
    frame.contentWindow.print();
    return;
  }
  if (action === 'print') return Print.printAsync(printOptions(doc.html));
  const name = number.replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 80) || 'invoice';
  const { uri } = await Print.printToFileAsync(printOptions(doc.html));
  const printed = new File(uri);
  try {
    assertAccountAccess(epoch);
    if (action === 'pdf') {
      if (!await Sharing.isAvailableAsync()) throw new Error('File sharing is unavailable on this device.');
      assertAccountAccess(epoch);
      const root = new Directory(Paths.cache, 'invoice-pdfs');
      root.create({ idempotent: true, intermediates: true });
      for (const entry of root.list()) {
        if (entry instanceof Directory && (entry.info().modificationTime ?? Infinity) < Date.now() - 172800000) entry.delete();
      }
      const job = new Directory(root, printed.name.replace(/[^A-Za-z0-9_-]/g, '_'));
      job.create({ idempotent: true });
      const output = new File(job, name + '.pdf');
      printed.copy(output);
      await Sharing.shareAsync(output.uri, { mimeType: 'application/pdf', UTI: 'com.adobe.pdf', dialogTitle: 'Save or share invoice PDF' });
      return;
    }
    if (!nativePages) throw new Error('Image export requires a TradeBase Android build with invoice image support.');
    const files = await nativePages.render(uri, name, doc.pageCount);
    assertAccountAccess(epoch);
    if (action === 'save') return nativePages.save(files);
    await nativePages.share(files);
  } finally {
    if (printed.exists) printed.delete();
  }
}
