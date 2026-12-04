import { deliverFile } from './fileTransport.web';
export const DOCUMENT_EXPORT_LABEL = 'Export printable HTML';
export async function deliverDocument(name: string, html: string): Promise<void> {
  await deliverFile(name.replace(/\.pdf$/i, '.html'), html, 'text/html');
}
