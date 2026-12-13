import { describe, expect, it } from 'vitest';

import type { CircleMember, CircleRequest } from '@pingdost/shared-types';

import {
  CIRCLE_ACTIVITY_MAX,
  CIRCLE_FILTERS,
  CIRCLE_SECTIONS,
  CIRCLE_SORTS,
  circleActivity,
  circleActivityText,
  daysLeft,
  expiringRequests,
  expiringText,
  filterCircleMembers,
  memberFacts,
  mergeCircleActivity,
  personName,
  requestAgeText,
  SCOPE_OFFLINE_NOTE,
  scopeNeedsServer,
  scopeResults,
  SEARCH_SCOPES,
  shareUsernameText,
  sortCircleMembers,
  unseenCircleActivity,
  type CircleActivityEntry,
  type CircleLists,
} from './circle';

const DAY = 86_400_000;
const NOW = 1_800_000_000_000;

function member(userId: string, displayName: string | null, since = NOW - DAY): CircleMember {
  return {
    userId,
    username: displayName ? displayName.toLowerCase() : null,
    displayName,
    avatarUrl: null,
    since,
  };
}

function request(userId: string, displayName: string, expiresAt = NOW + 20 * DAY): CircleRequest {
  return {
    userId,
    username: displayName.toLowerCase(),
    displayName,
    avatarUrl: null,
    createdAt: expiresAt - 30 * DAY,
    expiresAt,
  };
}

const EMPTY: CircleLists = { members: [], incoming: [], outgoing: [] };

function entry(id: string, at: number): CircleActivityEntry {
  return { id, kind: 'joined', userId: id, name: id, avatarUrl: null, at };
}

describe('personName', () => {
  it('uses the display name, else the @username, else Someone', () => {
    expect(personName({ displayName: 'Asha', username: 'asha' })).toBe('Asha');
    expect(personName({ displayName: null, username: 'asha' })).toBe('@asha');
    expect(personName({ displayName: null, username: null })).toBe('Someone');
  });
});

describe('circleActivity', () => {
  it('makes no entries without an earlier snapshot (a first load)', () => {
    const after = { ...EMPTY, members: [member('a', 'Asha'), member('b', 'Bo')] };
    expect(circleActivity(null, after, NOW)).toEqual([]);
  });

  it('records a new incoming request', () => {
    const after = { ...EMPTY, incoming: [request('r', 'Ravi')] };
    expect(circleActivity(EMPTY, after, NOW)).toEqual([
      {
        id: `request:r:${NOW - 10 * DAY}`,
        kind: 'request',
        userId: 'r',
        name: 'Ravi',
        avatarUrl: null,
        at: NOW,
      },
    ]);
  });

  it('records an accepted request when someone this user asked becomes a member', () => {
    const before = { ...EMPTY, outgoing: [request('m', 'Mia')] };
    const after = { ...EMPTY, members: [member('m', 'Mia')] };
    expect(circleActivity(before, after, NOW).map((e) => e.kind)).toEqual(['accepted']);
  });

  it('records any other new member as joined', () => {
    const before = { ...EMPTY, incoming: [request('j', 'Jo')] };
    const after = { ...EMPTY, members: [member('j', 'Jo')] };
    expect(circleActivity(before, after, NOW).map((e) => e.kind)).toEqual(['joined']);
  });

  it('records a member who is gone as left', () => {
    const before = { ...EMPTY, members: [member('l', 'Lee')] };
    const entries = circleActivity(before, EMPTY, NOW);
    expect(entries.map((e) => [e.kind, e.name])).toEqual([['left', 'Lee']]);
  });

  it('records nothing for a request that vanished (declined, withdrawn or expired)', () => {
    const before = { ...EMPTY, incoming: [request('d', 'Dee')], outgoing: [request('w', 'Wu')] };
    expect(circleActivity(before, EMPTY, NOW)).toEqual([]);
  });

  it('gives a change the same id whenever it is seen, so two loads record it once', () => {
    // Two overlapping refreshes (a CircleChanged frame and the action's own reply) both start
    // from the lists before the change.
    const before = {
      members: [member('l', 'Lee')],
      incoming: [request('j', 'Jo')],
      outgoing: [request('m', 'Mia')],
    };
    const after = {
      members: [member('j', 'Jo', NOW - 3), member('m', 'Mia', NOW - 2)],
      incoming: [request('r', 'Ravi')],
      outgoing: [],
    };
    const first = circleActivity(before, after, NOW);
    const merged = mergeCircleActivity(first, circleActivity(before, after, NOW + 5), NOW + 10);
    expect(first.map((e) => e.kind).sort()).toEqual(['accepted', 'joined', 'left', 'request']);
    expect(merged).toHaveLength(4);
    // The first sighting stays, so an entry already seen doesn't come back as new.
    expect(merged.every((e) => e.at === NOW)).toBe(true);
  });

  it('records someone who leaves and joins again as new entries', () => {
    const once = circleActivity(EMPTY, { ...EMPTY, members: [member('a', 'Asha', NOW - 9)] }, NOW);
    const again = circleActivity(
      EMPTY,
      { ...EMPTY, members: [member('a', 'Asha', NOW + 50)] },
      NOW + 60,
    );
    expect(mergeCircleActivity(once, again, NOW + 70)).toHaveLength(2);
  });
});

describe('mergeCircleActivity', () => {
  it('keeps one copy of an entry seen twice', () => {
    const merged = mergeCircleActivity([entry('x', NOW)], [entry('x', NOW)], NOW);
    expect(merged).toHaveLength(1);
  });

  it('puts new entries first', () => {
    const merged = mergeCircleActivity([entry('old', NOW - 10)], [entry('new', NOW)], NOW);
    expect(merged.map((e) => e.id)).toEqual(['new', 'old']);
  });

  it('drops entries older than 30 days', () => {
    const merged = mergeCircleActivity([entry('stale', NOW - 31 * DAY)], [], NOW);
    expect(merged).toEqual([]);
  });

  it(`keeps the newest ${CIRCLE_ACTIVITY_MAX}`, () => {
    const many = Array.from({ length: 250 }, (_, i) => entry(`e${i}`, NOW - i));
    const merged = mergeCircleActivity([], many, NOW);
    expect(merged).toHaveLength(200);
    expect(merged[0]?.id).toBe('e0');
    expect(merged.at(-1)?.id).toBe('e199');
  });
});

describe('unseenCircleActivity', () => {
  it('counts entries newer than the last look', () => {
    expect(unseenCircleActivity([entry('a', 30), entry('b', 20), entry('c', 10)], 20)).toBe(1);
  });
});

describe('circleActivityText', () => {
  it('says what happened', () => {
    expect(circleActivityText({ kind: 'request', name: 'Ravi' })).toBe(
      'Ravi wants to join your circle',
    );
    expect(circleActivityText({ kind: 'accepted', name: 'Mia' })).toBe('Mia accepted your request');
    expect(circleActivityText({ kind: 'joined', name: 'Jo' })).toBe('Jo joined your circle');
    expect(circleActivityText({ kind: 'left', name: 'Lee' })).toBe(
      'Lee is no longer in your circle',
    );
  });
});

describe('daysLeft', () => {
  it('never goes below zero for a request past its expiry', () => {
    expect(daysLeft(NOW - 5_000, NOW)).toBe(0);
  });

  it('rounds a part of a day up', () => {
    expect(daysLeft(NOW + 1, NOW)).toBe(1);
    expect(daysLeft(NOW + 3 * DAY, NOW)).toBe(3);
  });
});

describe('expiringRequests', () => {
  it('lists requests expiring within 3 days, both ways', () => {
    const lists = {
      members: [],
      incoming: [request('soon', 'Sana', NOW + 2 * DAY), request('later', 'Lars', NOW + 10 * DAY)],
      outgoing: [request('mine', 'Mo', NOW + DAY - 1)],
    };
    expect(
      expiringRequests(lists, NOW).map((item) => [
        item.person.userId,
        item.direction,
        item.daysLeft,
      ]),
    ).toEqual([
      ['soon', 'incoming', 2],
      ['mine', 'outgoing', 1],
    ]);
  });

  it('words each one', () => {
    const today = { person: request('a', 'Ana'), direction: 'incoming' as const, daysLeft: 0 };
    const tomorrow = { person: request('b', 'Bo'), direction: 'outgoing' as const, daysLeft: 1 };
    const three = { person: request('c', 'Cy'), direction: 'incoming' as const, daysLeft: 3 };
    expect(expiringText(today)).toBe("Ana's request expires today");
    expect(expiringText(tomorrow)).toBe('Your request to Bo expires tomorrow');
    expect(expiringText(three)).toBe("Cy's request expires in 3 days");
  });
});

describe('requestAgeText', () => {
  it('says when a request expires', () => {
    expect(requestAgeText({ expiresAt: NOW - 1 }, NOW)).toBe('Expires today');
    expect(requestAgeText({ expiresAt: NOW + DAY }, NOW)).toBe('Expires tomorrow');
    expect(requestAgeText({ expiresAt: NOW + 12 * DAY }, NOW)).toBe('Expires in 12 days');
  });
});

describe('members: facts, filters and sorts', () => {
  const asha = member('asha', 'Asha', NOW - 2 * DAY);
  const bo = member('bo', 'Bo', NOW - 40 * DAY);
  const cy = member('cy', 'Cy', NOW - 60 * DAY);
  const facts = memberFacts(
    [
      { kind: 'direct', peerUserId: 'asha', updatedAt: 100 },
      { kind: 'direct', peerUserId: 'asha', updatedAt: 300 },
      { kind: 'direct', peerUserId: 'bo', updatedAt: 200 },
      { kind: 'group', peerUserId: '', updatedAt: 999 },
    ],
    [
      { members: [{ userId: 'me' }, { userId: 'cy' }], left: false },
      { members: [{ userId: 'me' }, { userId: 'bo' }], left: true },
    ],
    'me',
  );

  it('takes each direct chat’s newest activity and counts shared groups still joined', () => {
    expect(facts.get('asha')).toEqual({ chatAt: 300, groups: 0 });
    expect(facts.get('bo')).toEqual({ chatAt: 200, groups: 0 });
    expect(facts.get('cy')).toEqual({ chatAt: null, groups: 1 });
    expect(facts.has('me')).toBe(false);
  });

  it('filters', () => {
    const all = [asha, bo, cy];
    const ids = (filter: Parameters<typeof filterCircleMembers>[1]) =>
      filterCircleMembers(all, filter, facts, NOW).map((m) => m.userId);
    expect(ids('all')).toEqual(['asha', 'bo', 'cy']);
    expect(ids('recent')).toEqual(['asha']);
    expect(ids('no_chat')).toEqual(['cy']);
    expect(ids('groups')).toEqual(['cy']);
  });

  it('sorts by name with accents folded and nameless people as Someone', () => {
    const people = [
      member('z', 'Zoë'),
      member('n', null),
      member('e', 'Émile'),
      member('a', 'adam'),
    ];
    expect(sortCircleMembers(people, 'name', facts).map((m) => personName(m))).toEqual([
      'adam',
      'Émile',
      'Someone',
      'Zoë',
    ]);
  });

  it('sorts by date added, newest first', () => {
    expect(sortCircleMembers([cy, asha, bo], 'added', facts).map((m) => m.userId)).toEqual([
      'asha',
      'bo',
      'cy',
    ]);
  });

  it('sorts by recent chats, members without a chat last', () => {
    expect(sortCircleMembers([cy, bo, asha], 'chats', facts).map((m) => m.userId)).toEqual([
      'asha',
      'bo',
      'cy',
    ]);
  });
});

describe('search scopes', () => {
  const mine = { userId: 'm', username: 'mia', displayName: 'Mia' };
  const mineRemote = { ...mine, circle: 'member' as const };
  const stranger = { userId: 's', username: 'sam', displayName: 'Sam', circle: 'none' as const };

  it('shows only the circle for My circle', () => {
    expect(scopeResults('circle', [mine], [mineRemote, stranger])).toEqual([mine]);
  });

  it('never shows a member under Others', () => {
    expect(scopeResults('others', [mine], [mineRemote, stranger])).toEqual([stranger]);
  });

  it('shows a member once under Both, circle first', () => {
    expect(scopeResults('both', [mine], [mineRemote, stranger])).toEqual([mine, stranger]);
  });

  it('asks the server only outside My circle and from 2 characters', () => {
    expect(scopeNeedsServer('circle', 'mia')).toBe(false);
    expect(scopeNeedsServer('others', 'm')).toBe(false);
    expect(scopeNeedsServer('others', 'mi')).toBe(true);
    expect(scopeNeedsServer('both', '@mi')).toBe(true);
  });
});

describe('labels', () => {
  it('names the choices', () => {
    expect(CIRCLE_FILTERS.map((f) => f.label)).toEqual([
      'All',
      'Added recently',
      'No chat yet',
      'In a group with you',
    ]);
    expect(CIRCLE_SORTS.map((s) => s.label)).toEqual(['Name', 'Recently added', 'Recent chats']);
    expect(SEARCH_SCOPES).toEqual([
      { id: 'circle', label: 'My circle' },
      { id: 'others', label: 'Others' },
      { id: 'both', label: 'Both' },
    ]);
    expect(CIRCLE_SECTIONS.map((s) => s.label)).toEqual(['Members', 'Requests', 'Activity']);
    expect(SCOPE_OFFLINE_NOTE).toBe(
      'Finding people outside your circle needs an internet connection. Your circle still shows.',
    );
  });

  it('writes the username to share', () => {
    expect(shareUsernameText('asha_k')).toBe(
      "I'm on PingDost. Add me to your circle: my username is @asha_k. https://pingdost.com",
    );
  });
});
