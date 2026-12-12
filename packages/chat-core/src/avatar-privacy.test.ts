import { describe, expect, it } from 'vitest';

import {
  AVATAR_VISIBILITY_CHOICES,
  avatarPeopleKey,
  avatarVisibilitySummary,
} from './avatar-privacy';

const ID = '0193a1b2-c3d4-7e5f-8a9b-000000000001';

describe('avatar privacy labels', () => {
  it('offers the five choices, everyone first (the default)', () => {
    expect(AVATAR_VISIBILITY_CHOICES.map((c) => c.value)).toEqual([
      'everyone',
      'circle',
      'circle_except',
      'only',
      'nobody',
    ]);
  });

  it('summarises a choice with its list', () => {
    const base = { only: [ID], except: [ID, ID.replace('1', '2')] };
    expect(avatarVisibilitySummary({ visibility: 'everyone', ...base })).toBe('Everyone');
    expect(avatarVisibilitySummary({ visibility: 'circle_except', ...base })).toBe(
      'My circle except 2 people',
    );
    expect(avatarVisibilitySummary({ visibility: 'only', ...base })).toBe('Only 1 person');
    expect(avatarVisibilitySummary({ visibility: 'only', only: [], except: [] })).toBe('Only me');
    expect(avatarVisibilitySummary({ visibility: 'circle_except', only: [], except: [] })).toBe(
      'My circle',
    );
  });

  it('names the list each choice uses', () => {
    expect(avatarPeopleKey('only')).toBe('only');
    expect(avatarPeopleKey('circle_except')).toBe('except');
    expect(avatarPeopleKey('circle')).toBeUndefined();
  });
});
