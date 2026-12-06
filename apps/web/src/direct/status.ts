// What a direct file's bubble and its Transfers row say and offer in this browser (ADR 0056,
// Phase 51): the shared wording of @pingdost/chat-core, from the leader's snapshot. Pure.
import {
  DIRECT_SAVE_FIRST_BYTES,
  directDownStatus,
  directUpStatus,
  type DirectStatus,
} from '@pingdost/chat-core';

import type { DirectDown, DirectUp } from './runtime';

/** The receiving side; `down` is undefined until the file is asked for. */
export function downStatus(
  down: DirectDown | undefined,
  file: { plaintextSize: number; ciphertextSize: number },
): DirectStatus {
  if (!down) {
    return directDownStatus({
      state: 'pending',
      bytes: 0,
      total: file.ciphertextSize,
      bytesPerSecond: 0,
      size: file.plaintextSize,
    });
  }
  const status = directDownStatus({
    state: down.state === 'queued' ? 'connecting' : down.state,
    failure: down.failure,
    bytes: down.bytes,
    total: down.total,
    bytesPerSecond: down.bytesPerSecond,
    size: down.plaintextSize,
  });
  if (down.state === 'done' && down.plaintextSize >= DIRECT_SAVE_FIRST_BYTES) {
    return { ...status, actions: ['save'] };
  }
  return status;
}

/** The sending side (this browser shares the file). */
export function upStatus(up: DirectUp, now: number): DirectStatus {
  return directUpStatus({
    allowed: up.allowed,
    done: up.done,
    stopped: up.stopped,
    expired: up.expiresAt <= now,
    fileChanged: up.fileChanged,
    active: up.active,
    device: 'browser',
    needsAccess: up.needsAccess,
  });
}
