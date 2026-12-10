/// <reference types="node" />
import { MAX_BUSINESS_LOGO_BYTES, inspectBusinessLogo, validateOptimizedBusinessLogo } from '../businessLogoPolicy';
import { encodeBase64 } from '../businessLogoBase64';
import { tableDocument } from '../documentBuilder';

const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aPeUAAAAASUVORK5CYII=', 'base64');

function withAncillaryChunk(size: number) {
  const padding = Buffer.alloc(size - png.length);
  padding.writeUInt32BE(padding.length - 12);
  padding.write('tEXt', 4);
  return Buffer.concat([png.subarray(0, -12), padding, png.subarray(-12)]);
}

test('uses the decimal byte limit and keeps image headers bounded before decoding', () => {
  expect(validateOptimizedBusinessLogo(withAncillaryChunk(MAX_BUSINESS_LOGO_BYTES))).toEqual({ width: 1, height: 1, format: 'png' });
  expect(() => validateOptimizedBusinessLogo(withAncillaryChunk(MAX_BUSINESS_LOGO_BYTES + 1))).toThrow('tooLarge');
  const excessive = Buffer.from(png);
  excessive.writeUInt32BE(60_000, 16);
  expect(() => inspectBusinessLogo(excessive)).toThrow('tooLarge');
  expect(() => inspectBusinessLogo(png.subarray(0, -3))).toThrow('invalid');
  expect(() => inspectBusinessLogo(Buffer.from('%PDF-1.7'))).toThrow('invalid');
  expect(() => inspectBusinessLogo(Buffer.from('<svg/>'))).toThrow('invalid');
});

test('recognizes JPEG frame and WebP bitstream dimensions from bytes', () => {
  const jpeg = Uint8Array.of(255,216,255,192,0,8,8,0,3,0,7,1);
  expect(inspectBusinessLogo(jpeg)).toEqual({ width: 7, height: 3, format: 'jpg' });
  const webp = Buffer.alloc(26);
  webp.write('RIFF'); webp.writeUInt32LE(18, 4); webp.write('WEBPVP8L', 8); webp.writeUInt32LE(5, 16);
  webp[20] = 47; webp.writeUInt32LE(63 + (31 << 14), 21);
  expect(inspectBusinessLogo(webp)).toEqual({ width: 64, height: 32, format: 'webp' });
  webp.writeUInt32LE(50, 16);
  expect(() => inspectBusinessLogo(webp)).toThrow('invalid');
});

test('embeds a raster image in PDF markup without allowing a remote or script source', () => {
  expect(encodeBase64(png)).toBe(png.toString('base64'));
  const logo = `data:image/png;base64,${encodeBase64(png)}`;
  expect(tableDocument('Invoice', 'Business', [], [], '', logo)).toContain(`src="${logo}"`);
  expect(tableDocument('Invoice', 'Business', [], [], '', 'https://external.invalid/logo.svg')).not.toContain('<img');
  expect(tableDocument('Invoice', 'Business', [], [], '', 'data:image/png;base64,AAAA" onerror="alert(1)')).not.toContain('<img');
});
