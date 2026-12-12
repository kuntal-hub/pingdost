import { describe, expect, it } from 'vitest';

import type { AvatarVisibility } from '@pingdost/shared-types';

import { AvatarSigner, avatarUrlFor, avatarVisible, type AvatarOwner } from './visibility';
import { Hasher } from '../../infra/secrets';

const OWNER = '0193a1b2-c3d4-7e5f-8a9b-000000000001';
const FRIEND = '0193a1b2-c3d4-7e5f-8a9b-000000000002';
const LEFT_OUT = '0193a1b2-c3d4-7e5f-8a9b-000000000003';
const STRANGER = '0193a1b2-c3d4-7e5f-8a9b-000000000004';

function owner(visibility: AvatarVisibility | undefined): AvatarOwner {
  return {
    _id: OWNER,
    avatar: { version: 'AbCdEfGhIjKlMnOp', type: 'image/webp', size: 500, updatedAt: new Date(0) },
    ...(visibility ? { avatarPrivacy: { visibility, only: [FRIEND], except: [LEFT_OUT] } } : {}),
  };
}

const circle = { inCircle: true, blocked: false };
const outside = { inCircle: false, blocked: false };

describe('avatarVisible', () => {
  it('shows it to everyone by default (accounts from before the setting)', () => {
    expect(avatarVisible(owner(undefined), STRANGER, outside)).toBe(true);
  });

  it.each([
    // visibility, friend (in the circle and both lists), left out (circle, except), stranger
    ['everyone', true, true, true],
    ['circle', true, true, false],
    ['circle_except', true, false, false],
    ['only', true, false, false],
    ['nobody', false, false, false],
  ] as const)('%s', (visibility, friend, leftOut, stranger) => {
    const o = owner(visibility);
    expect(avatarVisible(o, FRIEND, circle)).toBe(friend);
    expect(avatarVisible(o, LEFT_OUT, circle)).toBe(leftOut);
    expect(avatarVisible(o, STRANGER, outside)).toBe(stranger);
  });

  it('needs the circle for "only", even for people on the list', () => {
    expect(avatarVisible(owner('only'), FRIEND, outside)).toBe(false);
  });

  it('never shows it across a block, and always to the owner', () => {
    for (const visibility of ['everyone', 'circle', 'only'] as const) {
      expect(avatarVisible(owner(visibility), FRIEND, { inCircle: true, blocked: true })).toBe(
        false,
      );
    }
    expect(avatarVisible(owner('nobody'), OWNER, outside)).toBe(true);
  });
});

describe('avatar paths', () => {
  const signer = new AvatarSigner(new Hasher(Buffer.alloc(32, 7).toString('base64')));

  it('signs a path for one viewer that does not work for another', () => {
    const path = avatarUrlFor(signer, owner('everyone'), FRIEND, circle)!;
    expect(path).toMatch(
      new RegExp(`^/v1/avatars/${OWNER}/AbCdEfGhIjKlMnOp\\?for=${FRIEND}&sig=[\\w-]{43}$`),
    );
    const sig = new URL(path, 'http://x').searchParams.get('sig')!;
    expect(signer.check(OWNER, 'AbCdEfGhIjKlMnOp', FRIEND, sig)).toBe(true);
    expect(signer.check(OWNER, 'AbCdEfGhIjKlMnOp', STRANGER, sig)).toBe(false);
    expect(signer.check(OWNER, 'ZZZZEfGhIjKlMnOp', FRIEND, sig)).toBe(false);
  });

  it('gives no path without a picture or to someone left out', () => {
    expect(avatarUrlFor(signer, { _id: OWNER, avatar: null }, FRIEND, circle)).toBeNull();
    expect(avatarUrlFor(signer, owner('circle'), STRANGER, outside)).toBeNull();
  });
});
