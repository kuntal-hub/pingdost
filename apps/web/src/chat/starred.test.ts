import { beforeAll, describe, expect, it, vi } from 'vitest';

import { messageRecord } from '@pingdost/message-engine/testing';

import type * as StarsModule from './starred';

type Stars = typeof StarsModule;

const stored = new Map<string, string>();
let listener: ((event: { key: string | null }) => void) | undefined;
let stars: Stars;

beforeAll(async () => {
  vi.stubGlobal('window', {
    localStorage: {
      getItem: (key: string) => stored.get(key) ?? null,
      setItem: (key: string, value: string) => stored.set(key, value),
      removeItem: (key: string) => stored.delete(key),
    },
    addEventListener: (_type: string, handler: typeof listener) => {
      listener = handler;
    },
  });
  stored.set(
    'pingdost.starred',
    JSON.stringify([{ messageId: 'old', conversationId: 'c1', starredAt: 1 }, { junk: true }]),
  );
  stars = await import('./starred');
});

describe('stars in this browser', () => {
  it('reads saved stars, stars and unstars, and follows other tabs', () => {
    expect(Object.keys(stars.useStars.getState().byId)).toEqual(['old']);
    const a = messageRecord({ messageId: 'a', conversationId: 'c1' });
    const notice = messageRecord({ messageId: 'n', conversationId: 'c1', kind: 'system' });
    stars.setStarred([a, notice], true, 5);
    expect(stars.starredIn('c1').sort()).toEqual(['a', 'old']);
    expect(JSON.parse(stored.get('pingdost.starred') ?? '[]')).toHaveLength(2);

    stars.setStarred([a], false);
    stars.dropStars(['old', 'unknown']);
    expect(stars.starredIn('c1')).toEqual([]);
    expect(stored.has('pingdost.starred')).toBe(false);

    // Another tab wrote.
    stored.set(
      'pingdost.starred',
      JSON.stringify([{ messageId: 'b', conversationId: 'c2', starredAt: 9 }]),
    );
    listener?.({ key: 'pingdost.starred' });
    expect(stars.starredIn('c2')).toEqual(['b']);
  });
});
