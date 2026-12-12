import { describe, expect, it } from 'vitest';

import {
  AVATAR_THUMB_MAX_DISPLAY,
  AvatarPrivacySchema,
  avatarImageUrl,
  avatarSizes,
  base64ByteLength,
  centredSquare,
  UpdateMeRequestSchema,
  UploadAvatarRequestSchema,
} from './profile';

const SIGNED = '/v1/avatars/0193a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b/AbCdEfGhIjKlMnOp?for=x&sig=y';

describe('avatarImageUrl', () => {
  it('sends small pictures to the thumbnail and big ones to the full picture', () => {
    const base = 'http://10.0.2.2:3000/';
    expect(avatarImageUrl(SIGNED, base, AVATAR_THUMB_MAX_DISPLAY)).toBe(
      'http://10.0.2.2:3000/v1/avatars/0193a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b/AbCdEfGhIjKlMnOp/thumb?for=x&sig=y',
    );
    expect(avatarImageUrl(SIGNED, base, AVATAR_THUMB_MAX_DISPLAY + 1)).toBe(
      'http://10.0.2.2:3000/v1/avatars/0193a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b/AbCdEfGhIjKlMnOp?for=x&sig=y',
    );
  });

  it('leaves group pictures (data: URIs) alone', () => {
    const data = 'data:image/jpeg;base64,AAAA';
    expect(avatarImageUrl(data, 'https://api.pingdost.com', 40)).toBe(data);
  });
});

describe('avatar sizes', () => {
  it('scales big pictures down to 500 and makes a 100 thumbnail from them', () => {
    expect(avatarSizes(4000)).toEqual({ full: 500, thumb: 100 });
    expect(avatarSizes(500)).toEqual({ full: 500, thumb: 100 });
  });

  it('never enlarges a small picture or its thumbnail', () => {
    expect(avatarSizes(320.7)).toEqual({ full: 320, thumb: 100 });
    expect(avatarSizes(64)).toEqual({ full: 64, thumb: 64 });
  });

  it('cuts the centred square', () => {
    expect(centredSquare(1200, 800)).toEqual({ originX: 200, originY: 0, side: 800 });
    expect(centredSquare(601, 1000)).toEqual({ originX: 0, originY: 199, side: 601 });
  });

  it('counts base64 bytes', () => {
    for (const [base64, bytes] of [
      ['', 0],
      ['AA==', 1],
      ['AAA=', 2],
      ['AAAA', 3],
      ['AAAAAA==', 4],
    ] as const) {
      expect(base64ByteLength(base64)).toBe(bytes);
    }
  });
});

describe('avatar schemas', () => {
  it('accepts the five choices and rejects others', () => {
    for (const visibility of ['everyone', 'circle', 'circle_except', 'only', 'nobody']) {
      expect(AvatarPrivacySchema.safeParse({ visibility, only: [], except: [] }).success).toBe(
        true,
      );
    }
    expect(
      AvatarPrivacySchema.safeParse({ visibility: 'friends', only: [], except: [] }).success,
    ).toBe(false);
  });

  it('no longer takes an avatar URL in PATCH /v1/me', () => {
    const parsed = UpdateMeRequestSchema.parse({ avatarUrl: 'https://example.com/x.jpg' });
    expect(parsed).not.toHaveProperty('avatarUrl');
  });

  it('caps the upload sizes', () => {
    const big = 'A'.repeat(400_000);
    expect(UploadAvatarRequestSchema.safeParse({ full: big, thumb: 'AAAA' }).success).toBe(false);
    expect(UploadAvatarRequestSchema.safeParse({ full: 'AAAA', thumb: 'AAAA' }).success).toBe(true);
  });
});
