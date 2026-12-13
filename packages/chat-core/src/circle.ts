// The Circle tab's rules, the same on the phone and the web (CHANGES 2026-12-13, ADR 0041
// amendment): what changed between two snapshots of the lists (Activity, kept only on the
// device), requests about to expire, the members' filters and sorts, and where a search looks.
import type {
  CircleMember,
  CirclePerson,
  CircleRequest,
  CircleState,
} from '@pingdost/shared-types';

import { foldText, mergePeople, searchable } from './people';

const DAY = 86_400_000;

/** Activity entries older than this are dropped. */
export const CIRCLE_ACTIVITY_DAYS = 30;
/** At most this many Activity entries are kept. */
export const CIRCLE_ACTIVITY_MAX = 200;
/** "Added recently": joined the circle within this many days. */
export const CIRCLE_RECENT_DAYS = 30;
/** Requests expiring within this many days show in Activity. */
export const CIRCLE_EXPIRING_DAYS = 3;

export interface CircleLists {
  members: readonly CircleMember[];
  incoming: readonly CircleRequest[];
  outgoing: readonly CircleRequest[];
}

/** The display name, else the @username, else "Someone". */
export function personName(person: Pick<CirclePerson, 'displayName' | 'username'>): string {
  return person.displayName ?? (person.username ? `@${person.username}` : 'Someone');
}

// ── Activity ────────────────────────────────────────────────────────────────

export type CircleActivityKind = 'request' | 'accepted' | 'joined' | 'left';

export interface CircleActivityEntry {
  id: string;
  kind: CircleActivityKind;
  userId: string;
  /** The name when it happened (the person may have left since). */
  name: string;
  avatarUrl: string | null;
  at: number;
}

/**
 * `id` names the change itself, not the load that saw it (the request's `createdAt`, the link's
 * `since`), so overlapping refreshes and other tabs record each change once.
 */
function activityEntry(
  kind: CircleActivityKind,
  person: CirclePerson,
  stamp: number,
  at: number,
): CircleActivityEntry {
  const change = kind === 'accepted' || kind === 'joined' ? 'member' : kind;
  return {
    id: `${change}:${person.userId}:${stamp}`,
    kind,
    userId: person.userId,
    name: personName(person),
    avatarUrl: person.avatarUrl,
    at,
  };
}

/**
 * What changed from `before` to `after`. Requests that vanish (declined, withdrawn, expired)
 * make no entry: declines stay silent (ADR 0041). With no earlier snapshot (a first load)
 * nothing is new.
 */
export function circleActivity(
  before: CircleLists | null,
  after: CircleLists,
  at: number,
): CircleActivityEntry[] {
  if (!before) return [];
  const ids = (people: readonly CirclePerson[]) => new Set(people.map((p) => p.userId));
  const members = ids(before.members);
  const incoming = ids(before.incoming);
  const asked = ids(before.outgoing);
  const stillMembers = ids(after.members);
  return [
    ...after.incoming
      .filter((r) => !incoming.has(r.userId))
      .map((r) => activityEntry('request', r, r.createdAt, at)),
    ...after.members
      .filter((m) => !members.has(m.userId))
      .map((m) => activityEntry(asked.has(m.userId) ? 'accepted' : 'joined', m, m.since, at)),
    ...before.members
      .filter((m) => !stillMembers.has(m.userId))
      .map((m) => activityEntry('left', m, m.since, at)),
  ];
}

/**
 * Newest first, each id once (its first sighting, so a seen entry never comes back as new),
 * nothing older than 30 days, at most 200.
 */
export function mergeCircleActivity(
  existing: readonly CircleActivityEntry[],
  added: readonly CircleActivityEntry[],
  now: number,
): CircleActivityEntry[] {
  const oldest = now - CIRCLE_ACTIVITY_DAYS * DAY;
  const seen = new Set<string>();
  const merged: CircleActivityEntry[] = [];
  for (const entry of [...existing, ...added]) {
    if (seen.has(entry.id) || entry.at < oldest) continue;
    seen.add(entry.id);
    merged.push(entry);
  }
  return merged.sort((a, b) => b.at - a.at).slice(0, CIRCLE_ACTIVITY_MAX);
}

/** Entries newer than the last time Activity was opened. */
export function unseenCircleActivity(
  entries: readonly CircleActivityEntry[],
  seenAt: number,
): number {
  return entries.filter((entry) => entry.at > seenAt).length;
}

export function circleActivityText(entry: Pick<CircleActivityEntry, 'kind' | 'name'>): string {
  switch (entry.kind) {
    case 'request':
      return `${entry.name} wants to join your circle`;
    case 'accepted':
      return `${entry.name} accepted your request`;
    case 'joined':
      return `${entry.name} joined your circle`;
    case 'left':
      return `${entry.name} is no longer in your circle`;
  }
}

// ── Expiry ──────────────────────────────────────────────────────────────────

/** Whole days left, rounded up; 0 once due (the server may not have removed it yet). */
export function daysLeft(expiresAt: number, now: number): number {
  return Math.max(0, Math.ceil((expiresAt - now) / DAY));
}

export interface ExpiringRequest {
  person: CircleRequest;
  direction: 'incoming' | 'outgoing';
  daysLeft: number;
}

/** Requests both ways that expire within 3 days. */
export function expiringRequests(lists: CircleLists, now: number): ExpiringRequest[] {
  const soon = (direction: ExpiringRequest['direction'], requests: readonly CircleRequest[]) =>
    requests
      .map((person) => ({ person, direction, daysLeft: daysLeft(person.expiresAt, now) }))
      .filter((item) => item.daysLeft <= CIRCLE_EXPIRING_DAYS);
  return [...soon('incoming', lists.incoming), ...soon('outgoing', lists.outgoing)];
}

function whenText(days: number): string {
  if (days === 0) return 'today';
  if (days === 1) return 'tomorrow';
  return `in ${days} days`;
}

export function expiringText(item: ExpiringRequest): string {
  const name = personName(item.person);
  const when = whenText(item.daysLeft);
  return item.direction === 'incoming'
    ? `${name}'s request expires ${when}`
    : `Your request to ${name} expires ${when}`;
}

/** A request row's detail: "Expires today", "Expires tomorrow", "Expires in 12 days". */
export function requestAgeText(request: Pick<CircleRequest, 'expiresAt'>, now: number): string {
  return `Expires ${whenText(daysLeft(request.expiresAt, now))}`;
}

// ── Members ─────────────────────────────────────────────────────────────────

/** What the device knows about a member besides the list itself. */
export interface MemberFacts {
  /** The direct chat's last activity; null when there is no chat. */
  chatAt: number | null;
  /** Groups this user is still in with them. */
  groups: number;
}

export interface FactConversation {
  kind: 'direct' | 'group';
  peerUserId: string;
  updatedAt: number;
}

export interface FactGroup {
  members: readonly { userId: string }[];
  left: boolean;
}

export function memberFacts(
  conversations: readonly FactConversation[],
  groups: readonly FactGroup[],
  self: string,
): ReadonlyMap<string, MemberFacts> {
  const facts = new Map<string, MemberFacts>();
  const of = (userId: string) => {
    let fact = facts.get(userId);
    if (!fact) {
      fact = { chatAt: null, groups: 0 };
      facts.set(userId, fact);
    }
    return fact;
  };
  for (const conversation of conversations) {
    if (conversation.kind !== 'direct' || conversation.peerUserId === '') continue;
    const fact = of(conversation.peerUserId);
    fact.chatAt = Math.max(fact.chatAt ?? conversation.updatedAt, conversation.updatedAt);
  }
  for (const group of groups) {
    if (group.left) continue;
    for (const { userId } of group.members) if (userId !== self) of(userId).groups += 1;
  }
  return facts;
}

export type CircleFilter = 'all' | 'recent' | 'no_chat' | 'groups';
export type CircleSort = 'name' | 'added' | 'chats';

export const CIRCLE_FILTERS: readonly { id: CircleFilter; label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'recent', label: 'Added recently' },
  { id: 'no_chat', label: 'No chat yet' },
  { id: 'groups', label: 'In a group with you' },
];

export const CIRCLE_SORTS: readonly { id: CircleSort; label: string }[] = [
  { id: 'name', label: 'Name' },
  { id: 'added', label: 'Recently added' },
  { id: 'chats', label: 'Recent chats' },
];

export function filterCircleMembers(
  members: readonly CircleMember[],
  filter: CircleFilter,
  facts: ReadonlyMap<string, MemberFacts>,
  now: number,
): CircleMember[] {
  switch (filter) {
    case 'all':
      return [...members];
    case 'recent':
      return members.filter((m) => m.since >= now - CIRCLE_RECENT_DAYS * DAY);
    case 'no_chat':
      return members.filter((m) => (facts.get(m.userId)?.chatAt ?? null) === null);
    case 'groups':
      return members.filter((m) => (facts.get(m.userId)?.groups ?? 0) > 0);
  }
}

function byName(a: CircleMember, b: CircleMember): number {
  return foldText(personName(a)).localeCompare(foldText(personName(b)));
}

export function sortCircleMembers(
  members: readonly CircleMember[],
  sort: CircleSort,
  facts: ReadonlyMap<string, MemberFacts>,
): CircleMember[] {
  const sorted = [...members];
  switch (sort) {
    case 'name':
      return sorted.sort(byName);
    case 'added':
      return sorted.sort((a, b) => b.since - a.since || byName(a, b));
    case 'chats':
      return sorted.sort((a, b) => {
        const at = facts.get(a.userId)?.chatAt ?? null;
        const bt = facts.get(b.userId)?.chatAt ?? null;
        if (at !== bt) {
          if (at === null) return 1;
          if (bt === null) return -1;
          return bt - at;
        }
        return byName(a, b);
      });
  }
}

// ── Search ──────────────────────────────────────────────────────────────────

/** Where the Circle tab's search looks. */
export type SearchScope = 'circle' | 'others' | 'both';

export const SEARCH_SCOPES: readonly { id: SearchScope; label: string }[] = [
  { id: 'circle', label: 'My circle' },
  { id: 'others', label: 'Others' },
  { id: 'both', label: 'Both' },
];

export const SCOPE_OFFLINE_NOTE =
  'Finding people outside your circle needs an internet connection. Your circle still shows.';

/** The circle is searched on the device; everyone else needs PingDost's people search. */
export function scopeNeedsServer(scope: SearchScope, query: string): boolean {
  return scope !== 'circle' && searchable(query);
}

/** `local`: circle members matched on the device; `remote`: the people search's results. */
export function scopeResults<
  L extends { userId: string },
  R extends { userId: string; circle: CircleState },
>(scope: SearchScope, local: readonly L[], remote: readonly R[]): (L | R)[] {
  switch (scope) {
    case 'circle':
      return [...local];
    case 'others':
      return remote.filter((person) => person.circle !== 'member');
    case 'both':
      return mergePeople(local, remote);
  }
}

// ── The page ────────────────────────────────────────────────────────────────

export type CircleSection = 'members' | 'requests' | 'activity';

export const CIRCLE_SECTIONS: readonly { id: CircleSection; label: string }[] = [
  { id: 'members', label: 'Members' },
  { id: 'requests', label: 'Requests' },
  { id: 'activity', label: 'Activity' },
];

/** "Share my username": plain text, no link handling. */
export function shareUsernameText(username: string): string {
  return `I'm on PingDost. Add me to your circle: my username is @${username}. https://pingdost.com`;
}
