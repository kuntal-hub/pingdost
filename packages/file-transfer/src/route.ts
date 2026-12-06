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

/** A device that may pull a file, with its user. */
export interface Recipient {
  userId: string;
  deviceId: string;
}

export type SendPlan =
  /** Over the nearby mesh (no Internet; ADR 0027). Phones only. */
  | { route: 'mesh' }
  | { route: 'staged' }
  /**
   * `original`: served from the picked file itself (100 MB and up; no copy). Otherwise from the
   * app's own ciphertext copy (the phone's vault, the browser's cache). `wifi`: the phones in
   * Bluetooth range that get a Wi-Fi Direct offer (ADR 0056 §8); the others pull over the
   * Internet.
   */
  | { route: 'direct'; original: boolean; wifi: Recipient[] }
  | { route: 'refused'; reason: RefusedReason };

export type RefusedReason = 'too_many_devices' | 'too_big' | 'offline';

/**
 * How a new file leaves this device (ADR 0056 §9; the same on the phone and the web): over the
 * nearby mesh, staged on the server, or pulled directly from here.
 */
export function planSend(input: {
  /** The file's size as sent (after compression). */
  size: number;
  /** The mesh can carry it now (no Internet, the contact in reach, under the nearby limit). */
  mesh: boolean;
  /** Every device that may pull it (this user's other devices included); null if unknown. */
  recipients: Recipient[] | null;
  selfUserId: string;
  /** Whether a user is online now (presence, where they share it). */
  online: (userId: string) => boolean;
  /**
   * Phones only: the recipients' phones in Bluetooth range, when this phone can host a Wi-Fi
   * Direct group (ADR 0056 §8). With no Internet they get the file that way; with the Internet
   * only when the user chose **Send nearby** (`preferNearby`).
   */
  wifi?: Recipient[];
  preferNearby?: boolean;
}): SendPlan {
  const big = input.size >= DIRECT_ONLY_BYTES;
  const wifi = input.wifi ?? [];
  if (input.size > DIRECT_FILE_MAX_BYTES) return { route: 'refused', reason: 'too_big' };
  // No Internet: Wi-Fi Direct to the phones in range is faster than the Bluetooth mesh.
  if (!input.recipients && wifi.length > 0) {
    if (wifi.length > DIRECT_MAX_RECIPIENT_DEVICES) {
      return { route: 'refused', reason: 'too_many_devices' };
    }
    return { route: 'direct', original: big, wifi };
  }
  if (!big && input.mesh) return { route: 'mesh' };
  // Who may pull it is unknown without the key directory (no Internet).
  if (!input.recipients) return big ? { route: 'refused', reason: 'offline' } : { route: 'staged' };
  const others = input.recipients.filter((r) => r.userId !== input.selfUserId);
  const users = [...new Set(others.map((r) => r.userId))];
  const nearby = input.preferNearby
    ? wifi.filter((w) => others.some((r) => r.deviceId === w.deviceId))
    : [];
  const route = chooseRoute({
    size: input.size,
    recipientDevices: others.length,
    // Send nearby: the phones in range pull at once, the others later over the Internet.
    othersOnline: nearby.length > 0 || (users.length > 0 && users.every(input.online)),
  });
  if (route.route === 'direct') return { route: 'direct', original: big, wifi: nearby };
  return route;
}

/**
 * Whether **Send nearby (faster, no data)** is worth offering next to Send: the Internet is up
 * (with none, nearby is automatic) and a recipient's phone is in Bluetooth range.
 */
export function offerSendNearby(input: { online: boolean; wifi: Recipient[] }): boolean {
  return input.online && input.wifi.length > 0;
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
