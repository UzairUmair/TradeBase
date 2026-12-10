export function logoSource(bytes: Uint8Array, format: string) {
  const uri = URL.createObjectURL(new Blob([bytes.slice().buffer], { type: `image/${format === 'jpg' ? 'jpeg' : format}` }));
  return { uri, release: () => URL.revokeObjectURL(uri) };
}

export async function readRenderedLogo(uri: string): Promise<Uint8Array> {
  try {
    const response = await fetch(uri);
    if (!response.ok) throw new Error('Processed logo is unavailable.');
    return new Uint8Array(await response.arrayBuffer());
  } finally { if (uri.startsWith('blob:')) URL.revokeObjectURL(uri); }
}
