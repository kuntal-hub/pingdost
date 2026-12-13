import { beforeEach, describe, expect, it, vi } from 'vitest';

import { unseenCircleActivity, type CircleActivityEntry } from '@pingdost/chat-core';

import { useCircleActivity } from './circle-activity';

const saved = vi.hoisted((): { value: unknown } => ({ value: null }));

vi.mock('@/api', async () => {
  const { create } = await import('zustand');
  return { authStore: create(() => ({ session: { user: { userId: 'me' } } })) };
});
vi.mock('@/crypto/bootstrap', () => ({
  getCryptoContext: () => Promise.resolve({ database: { db: {} } }),
}));
vi.mock('@/db/settings', () => ({
  SETTING_KEYS: { circleActivity: 'circle_activity' },
  readSetting: () => Promise.resolve(saved.value),
  writeSetting: (_db: unknown, _key: string, value: unknown) => {
    saved.value = value;
    return Promise.resolve();
  },
}));

function entry(id: string): CircleActivityEntry {
  return { id, kind: 'accepted', userId: id, name: id, avatarUrl: null, at: Date.now() + 1 };
}

const unseen = () => {
  const { entries, seenAt } = useCircleActivity.getState();
  return unseenCircleActivity(entries, seenAt);
};

describe('circle activity seen state', () => {
  beforeEach(() => {
    saved.value = null;
    useCircleActivity.setState({ entries: [], seenAt: 0, loaded: false, watching: false });
  });

  it('keeps an entry unseen when Activity is mounted but not on screen', async () => {
    // The Circle tab stays mounted under another tab or with the app in the background.
    await useCircleActivity.getState().watch(false);
    await useCircleActivity.getState().record([entry('a')]);
    expect(unseen()).toBe(1);
  });

  it('counts an entry as seen when it arrives while Activity is on screen', async () => {
    await useCircleActivity.getState().watch(true);
    await useCircleActivity.getState().record([entry('b')]);
    expect(unseen()).toBe(0);
  });

  it('marks what arrived meanwhile as seen when Activity comes back on screen', async () => {
    await useCircleActivity.getState().record([entry('c')]);
    expect(unseen()).toBe(1);
    await useCircleActivity.getState().watch(true);
    expect(unseen()).toBe(0);
  });
});
