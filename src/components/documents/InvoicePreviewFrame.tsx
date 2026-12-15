import { useWindowDimensions } from 'react-native';
import InvoicePreviewDocument from './InvoicePreviewDocument';

export function InvoicePreviewFrame({ html }: { html: string }) {
  const { width } = useWindowDimensions();
  const height = Math.min(Math.max(width * 1.25, 430), 720);
  return <InvoicePreviewDocument html={html} height={height} dom={{ style: { height } }} />;
}
