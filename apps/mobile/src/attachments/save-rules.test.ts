import { describe, expect, it } from 'vitest';

import { autoSaves, DEFAULT_SAVE_TO_DEVICE, saveKindOf, savePlaceOf } from './rules';

const MB = 1_048_576;

describe('Save to this phone', () => {
  it('sorts files by their sniffed type', () => {
    expect(saveKindOf('image/jpeg')).toBe('photo');
    expect(saveKindOf('image/heic')).toBe('photo');
    expect(saveKindOf('video/mp4')).toBe('video');
    expect(saveKindOf('application/pdf')).toBe('pdf');
    expect(saveKindOf('audio/mp4')).toBe('audio');
    expect(saveKindOf('application/zip')).toBe('other');
    expect(saveKindOf('text/plain')).toBe('other');
  });

  it('saves photos, videos and PDFs up to 100 MB by default', () => {
    expect(DEFAULT_SAVE_TO_DEVICE.enabled).toBe(true);
    const saves = (mimeType: string, size: number) =>
      autoSaves(DEFAULT_SAVE_TO_DEVICE, { mimeType, plaintextSize: size });
    expect(saves('image/png', 2 * MB)).toBe(true);
    expect(saves('video/mp4', 100 * MB)).toBe(true);
    expect(saves('application/pdf', 5 * MB)).toBe(true);
    expect(saves('video/mp4', 100 * MB + 1)).toBe(false);
    expect(saves('audio/mp4', 1 * MB)).toBe(false);
    expect(saves('application/zip', 1 * MB)).toBe(false);
  });

  it('follows the switch, the chosen kinds and the size limit', () => {
    const file = { mimeType: 'application/zip', plaintextSize: 3 * 1_024 * MB };
    expect(autoSaves({ enabled: true, kinds: ['other'], maxBytes: null }, file)).toBe(true);
    expect(autoSaves({ enabled: true, kinds: ['other'], maxBytes: 1_024 * MB }, file)).toBe(false);
    expect(autoSaves({ enabled: false, kinds: ['other'], maxBytes: null }, file)).toBe(false);
    expect(autoSaves({ enabled: true, kinds: [], maxBytes: null }, file)).toBe(false);
  });

  it('puts photos and videos where the gallery looks, the rest with downloads', () => {
    expect(savePlaceOf('image/webp')).toBe('media');
    expect(savePlaceOf('video/quicktime')).toBe('media');
    expect(savePlaceOf('application/pdf')).toBe('files');
    expect(savePlaceOf('audio/mpeg')).toBe('files');
  });
});
