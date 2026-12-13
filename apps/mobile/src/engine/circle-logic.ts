// Pure helpers for the circle (Phase 37): where someone stands, and names. What changed between
// two loads is `circleActivity` in @pingdost/chat-core (the Circle tab's Activity).
import type { CircleMember, CircleRequest } from '@pingdost/shared-types';

export { personName } from '@pingdost/chat-core';

/** How a person relates to this user's circle. */
export type CircleState = 'member' | 'requested' | 'incoming' | 'none';

export interface CircleLists {
  members: readonly CircleMember[];
  incoming: readonly CircleRequest[];
  outgoing: readonly CircleRequest[];
}

/** Where `userId` stands; `undefined` until the lists were loaded once. */
export function circleStateOf(
  state: CircleLists & { loaded: boolean },
  userId: string,
): CircleState | undefined {
  if (!state.loaded) return undefined;
  if (state.members.some((m) => m.userId === userId)) return 'member';
  if (state.incoming.some((r) => r.userId === userId)) return 'incoming';
  if (state.outgoing.some((r) => r.userId === userId)) return 'requested';
  return 'none';
}
