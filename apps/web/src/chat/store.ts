// Chat state the UI reads (ADR 0020): the client of this tab (the engine itself in the leader
// tab, a relay to it elsewhere), the connection, watched presence, and this account's privacy
// settings and blocks.
import { create } from 'zustand';

import type { CircleActivityEntry } from '@pingdost/chat-core';
import type {
  CircleMember,
  CirclePerson,
  CircleRequest,
  MeResponse,
  PrivacyPrefs,
} from '@pingdost/shared-types';
import type { TransportStatus } from '@pingdost/transport';

import type { ChatClient } from './client';

export type ChatRole = 'waiting' | 'starting' | 'leader' | 'follower';

export interface CircleLists {
  members: CircleMember[];
  incoming: CircleRequest[];
  outgoing: CircleRequest[];
}

/** Everyone in the lists, members and requests. */
export function circlePeople(circle: CircleLists): CirclePerson[] {
  return [...circle.members, ...circle.incoming, ...circle.outgoing];
}

/** How a person relates to this user's circle. */
export type CircleState = 'member' | 'requested' | 'incoming' | 'none';

/** Where `userId` stands; `undefined` until the lists were loaded. */
export function circleStateOf(circle: CircleLists | null, userId: string): CircleState | undefined {
  if (!circle) return undefined;
  if (circle.members.some((m) => m.userId === userId)) return 'member';
  if (circle.incoming.some((r) => r.userId === userId)) return 'incoming';
  if (circle.outgoing.some((r) => r.userId === userId)) return 'requested';
  return 'none';
}

interface ChatState {
  client: ChatClient | null;
  role: ChatRole;
  status: TransportStatus;
  presence: Record<string, boolean>;
  /** This account's profile (picture and who sees it, ADR 0057); null until loaded. */
  me: MeResponse | null;
  privacy: PrivacyPrefs | null;
  blocked: string[];
  /** The circle and its requests (Phase 37); null until loaded. */
  circle: CircleLists | null;
  /** The Circle page's Activity, newest first; kept only in this browser (CHANGES 2026-12-13). */
  circleActivity: CircleActivityEntry[];
  /** Why the engine could not start in this tab. */
  error: string | undefined;
}

export const useChat = create<ChatState>()(() => ({
  client: null,
  role: 'waiting',
  status: 'connecting',
  presence: {},
  me: null,
  privacy: null,
  blocked: [],
  circle: null,
  circleActivity: [],
  error: undefined,
}));

export function useCircleState(userId: string | undefined): CircleState | undefined {
  return useChat((state) => (userId ? circleStateOf(state.circle, userId) : undefined));
}

export function useChatClient(): ChatClient | null {
  return useChat((state) => state.client);
}
