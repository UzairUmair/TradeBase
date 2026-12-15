'use dom';

import { useEffect, useRef, useState } from 'react';

export default function InvoicePreviewDocument({ html, height }: { html: string; height: number; dom?: import('expo/dom').DOMProps }) {
  const container = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(1);
  useEffect(() => {
    if (!container.current) return;
    const observer = new ResizeObserver(([entry]) => setScale(Math.min(1, (entry?.contentRect.width ?? 794) / 794)));
    observer.observe(container.current);
    return () => observer.disconnect();
  }, []);
  return <div ref={container} style={{ height, overflow: 'hidden', backgroundColor: '#edf0ed' }}>
    <iframe id="tradebase-invoice-preview" title="Invoice preview" sandbox="allow-modals allow-same-origin" srcDoc={html}
      style={{ border: 0, width: 794, height: height / scale, transform: 'scale(' + scale + ')', transformOrigin: 'top left' }} />
  </div>;
}
