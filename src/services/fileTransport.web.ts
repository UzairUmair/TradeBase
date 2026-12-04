export async function deliverFile(name: string, content: string | Uint8Array, mimeType: string): Promise<void> {
  const blob = new Blob([typeof content === 'string' ? content : content.slice().buffer as ArrayBuffer], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url; anchor.download = name; document.body.appendChild(anchor);
  anchor.click(); anchor.remove();
  // Keep the URL alive until the browser has consumed the download request.
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}

export async function pickLocalFile(maxBytes: number): Promise<{ name: string; bytes: Uint8Array } | null> {
  return new Promise((resolve, reject) => {
    const input = document.createElement('input'); input.type = 'file';
    input.oncancel = () => { input.remove(); resolve(null); };
    input.onchange = async () => {
      try {
        const file = input.files?.[0];
        if (!file) { resolve(null); return; }
        if (file.size > maxBytes) throw new Error('Selected file is too large.');
        resolve({ name: file.name, bytes: new Uint8Array(await file.arrayBuffer()) });
      } catch (error) { reject(error); }
      finally { input.remove(); }
    };
    input.click();
  });
}
