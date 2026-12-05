// How a new file leaves this phone (ADR 0056), kept pure for tests: over the nearby mesh (no
// Internet; ADR 0027), staged on the server, or pulled directly from this phone.
import { chooseRoute, DIRECT_ONLY_BYTES } from '@pingdost/file-transfer';

import type { Recipient } from './offers';

export type SendPlan =
  | { route: 'mesh' }
  | { route: 'staged' }
  /** `original`: served from the picked file itself (100 MB and up; no copy). */
  | { route: 'direct'; original: boolean }
  | { route: 'refused'; reason: RefusedReason };

export type RefusedReason = 'too_many_devices' | 'too_big' | 'offline';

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
}): SendPlan {
  const big = input.size >= DIRECT_ONLY_BYTES;
  if (!big && input.mesh) return { route: 'mesh' };
  // Who may pull it is unknown without the key directory (no Internet).
  if (!input.recipients) return big ? { route: 'refused', reason: 'offline' } : { route: 'staged' };
  const others = input.recipients.filter((r) => r.userId !== input.selfUserId);
  const users = [...new Set(others.map((r) => r.userId))];
  const route = chooseRoute({
    size: input.size,
    recipientDevices: others.length,
    othersOnline: users.length > 0 && users.every(input.online),
  });
  if (route.route === 'direct') return { route: 'direct', original: big };
  return route;
}

export function refusalText(reason: RefusedReason): string {
  switch (reason) {
    case 'too_many_devices':
      return 'Files of 100 MB or more can go to at most 16 devices. This chat has more.';
    case 'too_big':
      return 'This file is too big to send.';
    case 'offline':
      return 'Files of 100 MB or more go straight to the other person. Connect to the Internet to send this one.';
  }
}
