import { describe, expect, it } from 'vitest';

import { circleStateOf, personName } from './circle-logic';

const person = (userId: string, extra: object = {}) => ({
  userId,
  username: `u_${userId}`,
  displayName: null,
  avatarUrl: null,
  ...extra,
});
const member = (userId: string) => ({ ...person(userId), since: 1 });
const request = (userId: string) => ({ ...person(userId), createdAt: 1, expiresAt: 2 });

describe('circleStateOf', () => {
  const lists = {
    loaded: true,
    members: [member('a')],
    incoming: [request('b')],
    outgoing: [request('c')],
  };

  it('tells members, incoming and outgoing requests and strangers apart', () => {
    expect(circleStateOf(lists, 'a')).toBe('member');
    expect(circleStateOf(lists, 'b')).toBe('incoming');
    expect(circleStateOf(lists, 'c')).toBe('requested');
    expect(circleStateOf(lists, 'd')).toBe('none');
  });

  it('knows nothing before the first load', () => {
    expect(circleStateOf({ ...lists, loaded: false }, 'a')).toBeUndefined();
  });
});

describe('personName', () => {
  it('prefers the display name, then the username', () => {
    expect(personName({ displayName: 'Asha', username: 'asha_k' })).toBe('Asha');
    expect(personName({ displayName: null, username: 'asha_k' })).toBe('@asha_k');
    expect(personName({ displayName: null, username: null })).toBe('Someone');
  });
});
