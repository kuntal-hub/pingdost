// The Circle page's Activity on the web (CHANGES 2026-12-13): requests about to expire, then what
// changed in the circle, newest first. Worked out and kept only in this browser, for 30 days.
// Opening it clears the Circle tab's dot.
import { Bell, Hourglass } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router';

import { useChat } from '@/chat/store';
import { Avatar } from '@/components/avatar';
import { Card } from '@/components/ui/card';
import { EmptyState } from '@/components/ui/controls';
import { circleActivityText, expiringRequests, expiringText } from '@pingdost/chat-core';

import { markActivitySeen } from './activity-seen';

export function ActivitySection({ onShowRequests }: { onShowRequests: () => void }) {
  const navigate = useNavigate();
  const entries = useChat((state) => state.circleActivity);
  const circle = useChat((state) => state.circle);
  const [now] = useState(Date.now);

  // Seen while open, including entries that arrive meanwhile.
  useEffect(() => {
    markActivitySeen();
  }, [entries]);

  const expiring = useMemo(
    () =>
      circle
        ? expiringRequests(
            { members: [], incoming: circle.incoming, outgoing: circle.outgoing },
            now,
          )
        : [],
    [circle, now],
  );

  if (expiring.length === 0 && entries.length === 0) {
    return (
      <EmptyState icon={Bell} title="No changes yet">
        When someone asks to join your circle, accepts your request or leaves it, it shows here.
      </EmptyState>
    );
  }

  const row =
    'pd-press flex w-full cursor-pointer items-center gap-3 rounded-xl px-2 py-2 text-left hover:bg-raised';
  return (
    <>
      <Card className="flex flex-col">
        <ul className="divide-y divide-border">
          {expiring.map((item) => (
            <li key={`expiring:${item.direction}:${item.person.userId}`}>
              <button type="button" className={row} onClick={onShowRequests}>
                <span className="flex size-10 shrink-0 items-center justify-center rounded-full bg-warning/15 text-warning">
                  <Hourglass aria-hidden size={20} />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block">{expiringText(item)}</span>
                  <span className="block text-sm text-muted">
                    {item.direction === 'incoming' ? 'Waiting for you' : 'Sent by you'}
                  </span>
                </span>
              </button>
            </li>
          ))}
          {entries.map((entry) => (
            <li key={entry.id}>
              <button
                type="button"
                className={row}
                onClick={() =>
                  entry.kind === 'request'
                    ? onShowRequests()
                    : void navigate(`/contact/${entry.userId}`)
                }
              >
                <Avatar url={entry.avatarUrl} name={entry.name} size={40} />
                <span className="min-w-0 flex-1">
                  <span className="block">{circleActivityText(entry)}</span>
                  <span className="block text-sm text-muted">
                    {new Date(entry.at).toLocaleString()}
                  </span>
                </span>
              </button>
            </li>
          ))}
        </ul>
      </Card>
      <p className="text-sm text-muted">Activity is kept only in this browser, for 30 days.</p>
    </>
  );
}
