/**
 * Profile pictures (ADR 0057): uploads, removal, who sees them, and serving them.
 * - The apps upload a square picture of at most 500×500 and its thumbnail of at most 100×100,
 *   both WebP (or JPEG). The server checks their headers, sizes and types, and never decodes
 *   or changes them.
 * - Each version is named by a hash of its bytes and kept on the store until a new one
 *   replaces it, the picture is removed or the account is deleted.
 * - Each viewer gets a path signed for them. The image route checks the owner's setting again
 *   on every fetch, so a narrowed setting also applies to links already handed out.
 * One API process (ADR 0013): changes for one account run one at a time, and the owner cache
 * is invalidated locally.
 */
import { createHash } from 'node:crypto';

import {
  AVATAR_MAX_BYTES,
  AVATAR_PEOPLE_MAX,
  AVATAR_SIZE,
  AVATAR_THUMB_MAX_BYTES,
  AVATAR_THUMB_SIZE,
  type AvatarPrivacy,
  type UploadAvatarRequest,
} from '@pingdost/shared-types';

import { inspectImage, type AvatarImageType, type ImageInfo } from './image';
import type { AvatarStore, AvatarVariant } from './store';
import {
  AVATAR_FIELDS,
  avatarUrlFor,
  avatarVisible,
  privacyOf,
  type AvatarOwner,
  type AvatarSigner,
} from './visibility';
import type { Clock } from '../../infra/clock';
import { AppError } from '../../infra/errors';
import { TtlCache } from '../../infra/ttl-cache';
import type { AuthCollections, UserDoc } from '../auth/repo';

export interface AvatarServiceDeps {
  users: AuthCollections['users'];
  store: AvatarStore;
  signer: AvatarSigner;
  inCircle: (a: string, b: string) => Promise<boolean>;
  eitherBlocked: (a: string, b: string) => Promise<boolean>;
  clock: Clock;
  /** The user's picture or who sees it changed: their circle refreshes its view of them. */
  onChanged?: (userId: string) => void;
}

export interface AvatarImage {
  bytes: Buffer;
  type: AvatarImageType;
  etag: string;
}

/** How long an owner's picture and setting are cached for the image route. */
const OWNER_TTL_MS = 60_000;

function invalid(detail: string): AppError {
  return new AppError('VALIDATION_FAILED', { detail });
}

function checkPicture(bytes: Buffer, label: string, maxSide: number, maxBytes: number): ImageInfo {
  if (bytes.length === 0 || bytes.length > maxBytes) {
    throw invalid(`The ${label} must be 1 to ${maxBytes} bytes.`);
  }
  const info = inspectImage(bytes);
  if (!info) throw invalid(`The ${label} must be a still WebP or a JPEG image.`);
  if (info.width !== info.height) throw invalid(`The ${label} must be square.`);
  if (info.width > maxSide) throw invalid(`The ${label} can be at most ${maxSide}×${maxSide}.`);
  return info;
}

/** The people lists: no duplicates, never the owner. */
function cleanPeople(ids: readonly string[], ownerId: string): string[] {
  return [...new Set(ids)].filter((id) => id !== ownerId).slice(0, AVATAR_PEOPLE_MAX);
}

export class AvatarService {
  readonly #owners: TtlCache<AvatarOwner | null>;
  readonly #queues = new Map<string, Promise<unknown>>();

  constructor(private readonly d: AvatarServiceDeps) {
    this.#owners = new TtlCache(OWNER_TTL_MS, d.clock, 10_000);
  }

  /** Runs `task` after the account's earlier changes (uploads and removals never interleave). */
  #serial<T>(userId: string, task: () => Promise<T>): Promise<T> {
    const previous = this.#queues.get(userId) ?? Promise.resolve();
    const next = previous.then(task, task);
    const settled = next.catch(() => undefined);
    this.#queues.set(userId, settled);
    void settled.then(() => {
      if (this.#queues.get(userId) === settled) this.#queues.delete(userId);
    });
    return next;
  }

  /** The owner's picture changed or who sees it: drop the cache, tell their circle. */
  changed(userId: string): void {
    this.#owners.delete(userId);
    this.d.onChanged?.(userId);
  }

  /** The path `viewerId` gets for one person's picture (profile lookups), or null. */
  async urlFor(owner: AvatarOwner, viewerId: string): Promise<string | null> {
    if (!owner.avatar) return null;
    if (owner._id === viewerId)
      return this.d.signer.path(owner._id, owner.avatar.version, viewerId);
    const [inCircle, blocked] = await Promise.all([
      this.d.inCircle(owner._id, viewerId),
      this.d.eitherBlocked(owner._id, viewerId),
    ]);
    return avatarUrlFor(this.d.signer, owner, viewerId, { inCircle, blocked });
  }

  /** The owner's own path (`/v1/me`). */
  ownUrl(owner: AvatarOwner): string | null {
    return avatarUrlFor(this.d.signer, owner, owner._id, { inCircle: true, blocked: false });
  }

  /** The `$set` for a change of who sees the picture (`PATCH /v1/me`). */
  privacyUpdate(owner: AvatarOwner, patch: Partial<AvatarPrivacy>): AvatarPrivacy {
    const current = privacyOf(owner);
    return {
      visibility: patch.visibility ?? current.visibility,
      only: cleanPeople(patch.only ?? current.only, owner._id),
      except: cleanPeople(patch.except ?? current.except, owner._id),
    };
  }

  upload(userId: string, request: UploadAvatarRequest): Promise<UserDoc> {
    const full = Buffer.from(request.full, 'base64');
    const thumb = Buffer.from(request.thumb, 'base64');
    const fullInfo = checkPicture(full, 'picture', AVATAR_SIZE, AVATAR_MAX_BYTES);
    const thumbInfo = checkPicture(thumb, 'thumbnail', AVATAR_THUMB_SIZE, AVATAR_THUMB_MAX_BYTES);
    if (thumbInfo.type !== fullInfo.type) throw invalid('Both pictures must be the same type.');
    if (thumbInfo.width > fullInfo.width)
      throw invalid('The thumbnail is bigger than the picture.');
    const version = createHash('sha256')
      .update(full)
      .update(thumb)
      .digest('base64url')
      .slice(0, 16);

    return this.#serial(userId, async () => {
      await this.d.store.put(userId, version, { full, thumb, type: fullInfo.type });
      const now = new Date(this.d.clock.now());
      const user = await this.d.users.findOneAndUpdate(
        { _id: userId, status: 'active' },
        {
          $set: {
            avatar: { version, type: fullInfo.type, size: fullInfo.width, updatedAt: now },
            updatedAt: now,
          },
        },
        { returnDocument: 'after' },
      );
      if (!user) {
        await this.d.store.prune(userId, undefined);
        throw new AppError('UNAUTHENTICATED');
      }
      await this.d.store.prune(userId, version);
      this.changed(userId);
      return user;
    });
  }

  remove(userId: string): Promise<UserDoc> {
    return this.#serial(userId, async () => {
      const user = await this.d.users.findOneAndUpdate(
        { _id: userId, status: 'active' },
        { $set: { avatar: null, updatedAt: new Date(this.d.clock.now()) } },
        { returnDocument: 'after' },
      );
      if (!user) throw new AppError('UNAUTHENTICATED');
      await this.d.store.prune(userId, undefined);
      this.changed(userId);
      return user;
    });
  }

  /** Deletes every picture of an account (account deletion, ADR 0036). */
  deleteAll(userId: string): Promise<void> {
    return this.#serial(userId, async () => {
      await this.d.store.prune(userId, undefined);
      this.#owners.delete(userId);
    });
  }

  async #owner(userId: string): Promise<AvatarOwner | null> {
    const cached = this.#owners.get(userId);
    if (cached !== undefined) return cached;
    const owner = await this.d.users.findOne(
      { _id: userId, status: 'active' },
      { projection: AVATAR_FIELDS },
    );
    this.#owners.set(userId, owner);
    return owner;
  }

  /**
   * One picture for a signed path, or undefined: a wrong signature, an old version, no
   * picture, or a viewer the owner's setting leaves out now.
   */
  async image(
    ownerId: string,
    version: string,
    variant: AvatarVariant,
    viewerId: string,
    sig: string,
  ): Promise<AvatarImage | undefined> {
    if (!this.d.signer.check(ownerId, version, viewerId, sig)) return undefined;
    const owner = await this.#owner(ownerId);
    if (owner?.avatar?.version !== version) return undefined;
    if (viewerId !== ownerId) {
      const [inCircle, blocked] = await Promise.all([
        this.d.inCircle(ownerId, viewerId),
        this.d.eitherBlocked(ownerId, viewerId),
      ]);
      if (!avatarVisible(owner, viewerId, { inCircle, blocked })) return undefined;
    }
    const bytes = await this.d.store.get(ownerId, version, variant, owner.avatar.type);
    if (!bytes) return undefined;
    return { bytes, type: owner.avatar.type, etag: `"${version}-${variant}"` };
  }
}
