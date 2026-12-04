import * as Print from 'expo-print';
import * as Sharing from 'expo-sharing';
import { File } from 'expo-file-system';

export const DOCUMENT_EXPORT_LABEL = 'Export PDF';
export async function deliverDocument(_name: string, html: string): Promise<void> {
  if (!await Sharing.isAvailableAsync()) throw new Error('File sharing is unavailable on this device.');
  const { uri } = await Print.printToFileAsync({ html });
  try { await Sharing.shareAsync(uri, { mimeType: 'application/pdf', UTI: 'com.adobe.pdf', dialogTitle: 'Save or share document' }); }
  finally { const file = new File(uri); if (file.exists) file.delete(); }
}
