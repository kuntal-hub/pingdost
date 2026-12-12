/**
 * Where profile pictures live (ADR 0057). `fs` keeps them on the VPS disk under
 * `AVATAR_FS_ROOT/<2-char shard>/<userId>/`: `<version>.<ext>` and `<version>.thumb.<ext>`.
 * An S3-compatible store can implement the same interface later; the API keeps serving them,
 * so the visibility check stays in one place.
 */
import { randomUUID } from 'node:crypto';
import { mkdir, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import type { AvatarImageType } from './image';

export type AvatarVariant = 'full' | 'thumb';

export interface AvatarFiles {
  full: Uint8Array;
  thumb: Uint8Array;
  type: AvatarImageType;
}

export interface AvatarStore {
  /** Stores both pictures of a version (replacing an earlier copy of the same version). */
  put(userId: string, version: string, files: AvatarFiles): Promise<void>;
  /** One picture's bytes, or undefined if it is not there. */
  get(
    userId: string,
    version: string,
    variant: AvatarVariant,
    type: AvatarImageType,
  ): Promise<Buffer | undefined>;
  /** Deletes every version but `keep` (all of them when undefined). Idempotent. */
  prune(userId: string, keep: string | undefined): Promise<void>;
}

const EXTENSIONS: Record<AvatarImageType, string> = { 'image/webp': 'webp', 'image/jpeg': 'jpg' };

export class FsAvatarStore implements AvatarStore {
  constructor(private readonly root: string) {}

  #dir(userId: string): string {
    return join(this.root, userId.slice(-2), userId);
  }

  #name(version: string, variant: AvatarVariant, type: AvatarImageType): string {
    return `${version}${variant === 'thumb' ? '.thumb' : ''}.${EXTENSIONS[type]}`;
  }

  async put(userId: string, version: string, files: AvatarFiles): Promise<void> {
    const dir = this.#dir(userId);
    await mkdir(dir, { recursive: true });
    // Written under a temporary name, then renamed: a half-written file is never served.
    for (const variant of ['thumb', 'full'] as const) {
      const tmp = join(dir, `${randomUUID()}.tmp`);
      await writeFile(tmp, files[variant]);
      await rename(tmp, join(dir, this.#name(version, variant, files.type)));
    }
  }

  async get(userId: string, version: string, variant: AvatarVariant, type: AvatarImageType) {
    try {
      return await readFile(join(this.#dir(userId), this.#name(version, variant, type)));
    } catch {
      return undefined;
    }
  }

  async prune(userId: string, keep: string | undefined): Promise<void> {
    const dir = this.#dir(userId);
    if (keep === undefined) {
      await rm(dir, { recursive: true, force: true });
      return;
    }
    let names: string[];
    try {
      names = await readdir(dir);
    } catch {
      return;
    }
    for (const name of names) {
      if (name.split('.')[0] !== keep) await rm(join(dir, name), { force: true });
    }
  }
}
