// What the phone shows after a circle push (Phase 37, ADR 0041; switches CHANGES 2026-12-13):
// a new request or an accepted one, each behind its own switch in Circle settings. People who
// join or leave only show in the Circle tab's Activity, never as a pop-up. Pure, so it is
// unit-tested in Node.
import type { CircleActivityEntry } from '@pingdost/chat-core';

import type { NotificationPrefs } from './content';

export interface CircleNotice {
  identifier: string;
  title: string;
  body: string;
  data: Record<string, string>;
}

export function circleNotices(
  entries: readonly CircleActivityEntry[],
  prefs: Pick<NotificationPrefs, 'circleRequests' | 'circleAccepted'>,
): CircleNotice[] {
  const notices: CircleNotice[] = [];
  for (const entry of entries) {
    if (entry.kind === 'request' && prefs.circleRequests) {
      notices.push({
        identifier: `circle-request:${entry.userId}`,
        title: 'Circle request',
        body: `${entry.name} wants to join your circle`,
        data: { circle: 'requests' },
      });
    } else if (entry.kind === 'accepted' && prefs.circleAccepted) {
      notices.push({
        identifier: `circle-accepted:${entry.userId}`,
        title: 'Added to your circle',
        body: `${entry.name} accepted your request. You can message each other now.`,
        data: { circle: 'members', userId: entry.userId },
      });
    }
  }
  return notices;
}
