// Profile pictures (ADR 0057). The user picks a photo and crops a square in the system editor.
// The app scales the square to at most 500×500 (never up), makes a thumbnail of at most
// 100×100 from that, and saves both as WebP. Re-encoding also drops EXIF data such as the
// location. Both go to PingDost's own server (`PUT /v1/me/avatar`), which keeps them on its disk.
import { ImageManipulator, SaveFormat, type ImageRef } from 'expo-image-manipulator';
import * as ImagePicker from 'expo-image-picker';

import {
  AVATAR_MAX_BYTES,
  AVATAR_QUALITY,
  AVATAR_SIZE,
  AVATAR_THUMB_MAX_BYTES,
  avatarSizes,
  base64ByteLength,
  centredSquare,
  type UploadAvatarRequest,
} from '@pingdost/shared-types';

export class AvatarError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'AvatarError';
  }
}

/** WebP at the usual quality; a busier picture gets one lower step to fit its limit. */
async function encode(image: ImageRef, maxBytes: number): Promise<string> {
  for (const compress of [AVATAR_QUALITY, 0.7]) {
    const saved = await image.saveAsync({ format: SaveFormat.WEBP, compress, base64: true });
    if (saved.base64 && base64ByteLength(saved.base64) <= maxBytes) return saved.base64;
  }
  throw new AvatarError('That picture is too detailed to use. Try another one.');
}

/** The picture and its thumbnail, ready to upload, from a local image. */
export async function makeAvatar(uri: string): Promise<UploadAvatarRequest> {
  // Decoded at most twice the final size, so a 50-megapixel photo never fills the memory.
  const loaded = await ImageManipulator.manipulate(uri, {
    maxWidth: AVATAR_SIZE * 2,
    maxHeight: AVATAR_SIZE * 2,
  }).renderAsync();
  // The editor's crop is square already; this evens out a pixel or two either way.
  const { originX, originY, side } = centredSquare(loaded.width, loaded.height);
  const { full, thumb } = avatarSizes(side);
  let square = ImageManipulator.manipulate(loaded);
  if (loaded.width !== loaded.height) {
    square = square.crop({ originX, originY, width: side, height: side });
  }
  if (full < side) square = square.resize({ width: full, height: full });
  const fullImage = await square.renderAsync();
  // The thumbnail comes from the scaled picture, not the original.
  const thumbImage =
    thumb < full
      ? await ImageManipulator.manipulate(fullImage)
          .resize({ width: thumb, height: thumb })
          .renderAsync()
      : fullImage;
  return {
    full: await encode(fullImage, AVATAR_MAX_BYTES),
    thumb: await encode(thumbImage, AVATAR_THUMB_MAX_BYTES),
  };
}

/** Lets the user pick and crop a square photo; null if they cancelled. */
export async function pickAvatar(): Promise<UploadAvatarRequest | null> {
  const picked = await ImagePicker.launchImageLibraryAsync({
    mediaTypes: ['images'],
    allowsEditing: true,
    aspect: [1, 1],
    quality: 1,
  });
  const asset = picked.canceled ? undefined : picked.assets[0];
  if (!asset) return null;
  return makeAvatar(asset.uri);
}
