export const MAX_BUSINESS_LOGO_BYTES = 1_000_000;
export const MAX_LOGO_SOURCE_BYTES = 10 * 1024 * 1024;
export const BUSINESS_LOGO_SETTING = 'business_logo_attachment.v1';
const MAX_SOURCE_PIXELS = 24_000_000;
const LOGO_EDGE = 512;
const PNG = [137, 80, 78, 71, 13, 10, 26, 10];
const jpegFrames = new Set([0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf]);

export class BusinessLogoError extends Error {
  constructor(public code: 'invalid' | 'tooLarge') { super(code); }
}

export function inspectBusinessLogo(bytes: Uint8Array) {
  if (bytes.length > MAX_LOGO_SOURCE_BYTES) throw new BusinessLogoError('tooLarge');
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const chunk = (at: number) => String.fromCharCode(...bytes.subarray(at, at + 4));
  const invalid = () => new BusinessLogoError('invalid');
  const dimensions = (format: 'png' | 'jpg' | 'webp', width: number, height: number) => {
    if (width < 1 || height < 1 || width > 8192 || height > 8192 || width * height > MAX_SOURCE_PIXELS) {
      throw new BusinessLogoError('tooLarge');
    }
    return { format, width, height } as const;
  };
  if (bytes.length >= 33 && PNG.every((byte, index) => bytes[index] === byte)) {
    if (view.getUint32(8) !== 13 || chunk(12) !== 'IHDR') throw invalid();
    const image = dimensions('png', view.getUint32(16), view.getUint32(20));
    let imageData = false;
    for (let offset = 33; offset + 12 <= bytes.length;) {
      const length = view.getUint32(offset);
      const name = chunk(offset + 4);
      const end = offset + 12 + length;
      if (end > bytes.length || name === 'acTL') throw invalid();
      if (name === 'IDAT' && length) imageData = true;
      if (name === 'IEND') {
        if (!imageData || length || end !== bytes.length) throw invalid();
        return image;
      }
      offset = end;
    }
    throw invalid();
  }
  if (bytes[0] === 255 && bytes[1] === 216) {
    for (let offset = 2; offset + 4 <= bytes.length;) {
      if (bytes[offset++] !== 255) throw invalid();
      while (bytes[offset] === 255) offset++;
      const marker = bytes[offset++];
      if (marker === 0xda || marker === 0xd9 || offset + 2 > bytes.length) throw invalid();
      const length = view.getUint16(offset);
      if (length < 2 || offset + length > bytes.length) throw invalid();
      if (jpegFrames.has(marker)) {
        if (length < 8) throw invalid();
        return dimensions('jpg', view.getUint16(offset + 5), view.getUint16(offset + 3));
      }
      offset += length;
    }
  }
  if (bytes.length >= 25 && chunk(0) === 'RIFF' && chunk(8) === 'WEBP' &&
      view.getUint32(4, true) === bytes.length - 8) {
    const header = chunk(12);
    const length = view.getUint32(16, true);
    if (length > bytes.length - 20) throw invalid();
    if (header === 'VP8X' && length === 10 && bytes.length >= 30) {
      if (bytes[20] & 2) throw invalid();
      const read24 = (at: number) => bytes[at] | bytes[at + 1] << 8 | bytes[at + 2] << 16;
      return dimensions('webp', 1 + read24(24), 1 + read24(27));
    }
    if (header === 'VP8L' && length >= 5 && bytes[20] === 47) {
      const packed = view.getUint32(21, true);
      return dimensions('webp', 1 + (packed & 0x3fff), 1 + ((packed >>> 14) & 0x3fff));
    }
    if (header === 'VP8 ' && length >= 10 && bytes[23] === 157 && bytes[24] === 1 && bytes[25] === 42) {
      return dimensions('webp', view.getUint16(26, true) & 0x3fff, view.getUint16(28, true) & 0x3fff);
    }
  }
  throw invalid();
}

export function validateOptimizedBusinessLogo(bytes: Uint8Array) {
  if (bytes.length > MAX_BUSINESS_LOGO_BYTES) throw new BusinessLogoError('tooLarge');
  const image = inspectBusinessLogo(bytes);
  if (Math.max(image.width, image.height) > LOGO_EDGE) throw new BusinessLogoError('tooLarge');
  return image;
}
