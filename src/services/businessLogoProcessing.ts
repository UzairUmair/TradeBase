import { pickLocalFile } from './fileTransport';
import { logoSource, readRenderedLogo } from './businessLogoSource';
import {
  BusinessLogoError, inspectBusinessLogo, MAX_BUSINESS_LOGO_BYTES, MAX_LOGO_SOURCE_BYTES, validateOptimizedBusinessLogo,
} from './businessLogoPolicy';

export async function chooseBusinessLogo() {
  const selected = await pickLocalFile(MAX_LOGO_SOURCE_BYTES, ['image/jpeg', 'image/png', 'image/webp']).catch(error => {
    // Both file transports reject oversized sources before header inspection.
    if (error instanceof Error && error.message === 'Selected file is too large.') {
      throw new BusinessLogoError('tooLarge');
    }
    throw error;
  });
  if (!selected) return null;
  const { format } = inspectBusinessLogo(selected.bytes);
  // Android content providers may return opaque display names. Trust validated bytes.
  const { ImageManipulator, SaveFormat } = await import('expo-image-manipulator');
  const input = await logoSource(selected.bytes, format);
  try {
    for (const edge of [512, 384]) {
      const context = ImageManipulator.manipulate(input.uri, { maxWidth: edge, maxHeight: edge });
      try {
        const image = await context.renderAsync();
        try {
          const source = await image.saveAsync({
            format: format === 'jpg' ? SaveFormat.JPEG : SaveFormat.PNG,
            compress: 0.85,
          });
          const bytes = await readRenderedLogo(source.uri);
          if (bytes.length > MAX_BUSINESS_LOGO_BYTES) continue;
          validateOptimizedBusinessLogo(bytes);
          return { bytes, optimized: selected.bytes.length > bytes.length };
        } finally { image.release?.(); }
      } finally { context.release?.(); }
    }
    throw new BusinessLogoError('tooLarge');
  } finally { input.release(); }
}
