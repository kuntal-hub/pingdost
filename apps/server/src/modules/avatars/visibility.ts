/**
 * Who may see a profile picture, and the signed path each viewer gets (ADR 0057). The same
 * rule decides whether a profile shows the picture and whether the image route serves it, for
 * the full picture and the thumbnail alike.
 */
import { DEFAULT_AVATAR_PRIVACY, type AvatarPrivacy } from '@pingdost/shared-types';

import type { AvatarImageType } from './image';
import { safeEqual, type Hasher } from '../../infra/secrets';

/** A stored picture (the `avatar` field of a user). */
export interface AvatarDoc {
  /** Changes with the content: part of every URL, so caches never serve an old picture. */
  version: string;
  type: AvatarImageType;
  /** The full picture's side, in pixels. */
  size: number;
  updatedAt: Date;
}

/** The user fields the rule reads (project them with `AVATAR_FIELDS`). */
export interface AvatarOwner {
  _id: string;
  avatar?: AvatarDoc | null;
  avatarPrivacy?: AvatarPrivacy;
}

export const AVATAR_FIELDS = { avatar: 1, avatarPrivacy: 1 } as const;

/** How the viewer stands with the owner. */
export interface ViewerRelation {
  /** Linked in each other's circle. */
  inCircle: boolean;
  /** Either of them blocked the other. */
  blocked: boolean;
}

export function privacyOf(owner: AvatarOwner): AvatarPrivacy {
  return { ...DEFAULT_AVATAR_PRIVACY, ...owner.avatarPrivacy };
}

/** Whether `viewerId` may see `owner`'s picture (whether or not one is set). */
export function avatarVisible(
  owner: AvatarOwner,
  viewerId: string,
  relation: ViewerRelation,
): boolean {
  if (viewerId === owner._id) return true;
  if (relation.blocked) return false;
  const privacy = privacyOf(owner);
  switch (privacy.visibility) {
    case 'everyone':
      return true;
    case 'circle':
      return relation.inCircle;
    case 'circle_except':
      return relation.inCircle && !privacy.except.includes(viewerId);
    case 'only':
      return relation.inCircle && privacy.only.includes(viewerId);
    case 'nobody':
      return false;
  }
}

/**
 * Signed avatar paths: HMAC-SHA256 with the server pepper over the owner, the version and the
 * viewer. The path names the viewer, so the image route can check the rule again on every
 * fetch: a changed setting applies to links already handed out. No expiry: the picture's
 * version and the live check bound it.
 */
export class AvatarSigner {
  constructor(private readonly hasher: Hasher) {}

  #sig(ownerId: string, version: string, viewerId: string): string {
    return this.hasher.hash('avatar', `${ownerId}:${version}:${viewerId}`);
  }

  path(ownerId: string, version: string, viewerId: string): string {
    const sig = this.#sig(ownerId, version, viewerId);
    return `/v1/avatars/${ownerId}/${version}?for=${viewerId}&sig=${sig}`;
  }

  check(ownerId: string, version: string, viewerId: string, sig: string): boolean {
    return safeEqual(sig, this.#sig(ownerId, version, viewerId));
  }
}

/** The path `viewerId` loads `owner`'s picture from, or null (none, or not for them). */
export function avatarUrlFor(
  signer: AvatarSigner,
  owner: AvatarOwner,
  viewerId: string,
  relation: ViewerRelation,
): string | null {
  if (!owner.avatar || !avatarVisible(owner, viewerId, relation)) return null;
  return signer.path(owner._id, owner.avatar.version, viewerId);
}
