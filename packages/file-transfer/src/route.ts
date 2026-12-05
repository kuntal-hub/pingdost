/**
 * When a file goes direct, and when a relay may carry it (ADR 0056 §1, §4).
 */
import { DIRECT_FILE_MAX_BYTES } from '@pingdost/attachments';
import { DEFAULT_LIMITS } from '@pingdost/config/public';

/** Files at or above this size always go direct and never through TURN (100 MB). */
export const DIRECT_ONLY_BYTES = DEFAULT_LIMITS.attachmentMaxBytes;
/** Most recipient devices one direct file may be served to. */
export const DIRECT_MAX_RECIPIENT_DEVICES = 16;
/** Downloads one source device serves at once; more get BUSY. */
export const DIRECT_MAX_UPLOADS = 3;
/** How long a source serves an offer. */
export const DIRECT_OFFER_TTL_MS = 7 * 86_400_000;

export type SendRoute =
  /** Pulled from this device (ADR 0056). */
  | { route: 'direct' }
  /** Uploaded to the server's staging store as before (ADR 0017). */
  | { route: 'staged' }
  | { route: 'refused'; reason: 'too_many_devices' | 'too_big' };

/**
 * How a new file goes out. `size` is the plaintext size; `recipientDevices` counts the other
 * people's devices (this user's own other devices pull later and don't block the choice);
 * `othersOnline` says whether every one of those devices is online now.
 */
export function chooseRoute(input: {
  size: number;
  recipientDevices: number;
  othersOnline: boolean;
}): SendRoute {
  if (input.size > DIRECT_FILE_MAX_BYTES) return { route: 'refused', reason: 'too_big' };
  const tooMany = input.recipientDevices > DIRECT_MAX_RECIPIENT_DEVICES;
  if (input.size >= DIRECT_ONLY_BYTES) {
    return tooMany ? { route: 'refused', reason: 'too_many_devices' } : { route: 'direct' };
  }
  if (!tooMany && input.recipientDevices > 0 && input.othersOnline) return { route: 'direct' };
  return { route: 'staged' };
}

/**
 * Whether a relay (TURN) may carry a file of this plaintext size: the same line as
 * `chooseRoute`, so every file that may be staged may also be relayed.
 */
export function relayAllowed(plaintextSize: number): boolean {
  return plaintextSize < DIRECT_ONLY_BYTES;
}

/** The ICE servers a pull of this (plaintext) size may use: TURN only under the limit. */
export function iceServersFor<T extends { urls: string | string[] }>(
  servers: T[],
  plaintextSize: number,
): T[] {
  if (relayAllowed(plaintextSize)) return servers;
  const stunOnly = (url: string) => /^stuns?:/i.test(url);
  return servers.flatMap((server) => {
    const urls = (Array.isArray(server.urls) ? server.urls : [server.urls]).filter(stunOnly);
    if (urls.length === 0) return [];
    // A STUN server needs no credentials.
    return [{ urls } as unknown as T];
  });
}
