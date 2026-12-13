// When this browser last opened the Circle page's Activity (CHANGES 2026-12-13): entries newer
// than that light the dot on the Circle tab. Per browser, in localStorage; other tabs follow
// through the storage event.
import { create } from 'zustand';

import { useChat } from '@/chat/store';
import { unseenCircleActivity } from '@pingdost/chat-core';

const KEY = 'pingdost.circle-seen';

function stored(): number {
  try {
    const value = Number(localStorage.getItem(KEY));
    return Number.isFinite(value) ? value : 0;
  } catch {
    return 0;
  }
}

const useSeen = create<{ seenAt: number }>(() => ({ seenAt: stored() }));

if (typeof window !== 'undefined') {
  window.addEventListener('storage', (event) => {
    if (event.key === KEY) useSeen.setState({ seenAt: stored() });
  });
}

export function markActivitySeen(): void {
  const seenAt = Date.now();
  try {
    localStorage.setItem(KEY, String(seenAt));
  } catch {
    // Private mode without storage: the dot clears for this visit only.
  }
  useSeen.setState({ seenAt });
}

/** Activity entries this browser hasn't shown yet. */
export function useUnseenActivity(): number {
  const seenAt = useSeen((state) => state.seenAt);
  return useChat((state) => unseenCircleActivity(state.circleActivity, seenAt));
}
