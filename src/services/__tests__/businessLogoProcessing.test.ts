import { chooseBusinessLogo } from '../businessLogoProcessing';
import { BusinessLogoError, MAX_LOGO_SOURCE_BYTES } from '../businessLogoPolicy';
import { pickLocalFile } from '../fileTransport';

jest.mock('../fileTransport', () => ({ pickLocalFile: jest.fn() }));
jest.mock('../businessLogoSource', () => ({}));

const pick = jest.mocked(pickLocalFile);

it('gives smaller-image guidance for files rejected before decoding', async () => {
  pick.mockRejectedValueOnce(new Error('Selected file is too large.'));
  const result = chooseBusinessLogo();
  await expect(result).rejects.toBeInstanceOf(BusinessLogoError);
  await expect(result).rejects.toMatchObject({ code: 'tooLarge' });
  expect(pick).toHaveBeenCalledWith(MAX_LOGO_SOURCE_BYTES, ['image/jpeg', 'image/png', 'image/webp']);
});

it('does not mistake an unreadable file for an oversized one', async () => {
  const error = new Error('Unavailable');
  pick.mockRejectedValueOnce(error);
  await expect(chooseBusinessLogo()).rejects.toBe(error);
});

it('leaves the current logo alone on cancellation', async () => {
  pick.mockResolvedValueOnce(null);
  await expect(chooseBusinessLogo()).resolves.toBeNull();
});
