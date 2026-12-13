// The Circle tab's Activity (CHANGES 2026-12-13): what changed in the circle, worked out on
// this phone by comparing the lists before and after each load (`useCircle.load`). Kept only
// here, in the encrypted settings, for 30 days; PingDost's server keeps no such record.
import { z } from 'zod';
import { create } from 'zustand';

import { authStore } from '@/api';
import { getCryptoContext } from '@/crypto/bootstrap';
import { readSetting, SETTING_KEYS, writeSetting } from '@/db/settings';
import {
  mergeCircleActivity,
  unseenCircleActivity,
  type CircleActivityEntry,
} from '@pingdost/chat-core';

const EntrySchema = z.object({
  id: z.string(),
  kind: z.enum(['request', 'accepted', 'joined', 'left']),
  userId: z.string(),
  name: z.string(),
  avatarUrl: z.string().nullable(),
  at: z.number(),
});

const StoredSchema = z.object({
  userId: z.string(),
  entries: z.array(EntrySchema),
  seenAt: z.number(),
});

interface ActivityState {
  entries: CircleActivityEntry[];
  /** When Activity was last opened on this phone. */
  seenAt: number;
  loaded: boolean;
  /** Activity is on screen: the Circle tab focused on it with the app in front. */
  watching: boolean;
  load(): Promise<void>;
  record(added: readonly CircleActivityEntry[]): Promise<void>;
  markSeen(): Promise<void>;
  /** Activity came on screen (everything so far is seen) or left it. */
  watch(on: boolean): Promise<void>;
}

async function save(entries: readonly CircleActivityEntry[], seenAt: number): Promise<void> {
  const userId = authStore.getState().session?.user.userId;
  if (!userId) return;
  const { db } = (await getCryptoContext()).database;
  await writeSetting(db, SETTING_KEYS.circleActivity, { userId, entries, seenAt });
}

export const useCircleActivity = create<ActivityState>()((set, get) => ({
  entries: [],
  seenAt: 0,
  loaded: false,
  watching: false,
  async load() {
    const userId = authStore.getState().session?.user.userId;
    if (get().loaded || !userId) return;
    const { db } = (await getCryptoContext()).database;
    const stored = await readSetting(db, SETTING_KEYS.circleActivity, StoredSchema).catch(
      () => null,
    );
    if (get().loaded) return;
    set({
      entries: stored?.userId === userId ? mergeCircleActivity(stored.entries, [], Date.now()) : [],
      seenAt: stored?.userId === userId ? stored.seenAt : 0,
      loaded: true,
    });
  },
  async record(added) {
    await get().load();
    const now = Date.now();
    const entries = mergeCircleActivity(get().entries, added, now);
    // Seen at once only if Activity is on screen; otherwise the tab shows its dot.
    const seenAt = get().watching ? Math.max(now, ...entries.map((e) => e.at)) : get().seenAt;
    set({ entries, seenAt });
    await save(entries, seenAt);
  },
  async markSeen() {
    await get().load();
    const seenAt = Math.max(Date.now(), ...get().entries.map((e) => e.at));
    set({ seenAt });
    await save(get().entries, seenAt);
  },
  async watch(on) {
    set({ watching: on });
    if (on) await get().markSeen();
  },
}));

/** Activity entries this phone hasn't shown yet (the Circle tab's dot). */
export function useUnseenActivity(): number {
  return useCircleActivity((state) => unseenCircleActivity(state.entries, state.seenAt));
}

// A different account must never inherit the previous one's activity.
authStore.subscribe((state, previous) => {
  if (state.session?.user.userId !== previous.session?.user.userId) {
    useCircleActivity.setState({ entries: [], seenAt: 0, loaded: false, watching: false });
  }
});
