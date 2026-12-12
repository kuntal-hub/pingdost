// "You're offline" (or "Can't reach PingDost right now") over every page but an open chat,
// which says it in its own pill. Shown on every screen size: the dock's status dot is only on
// wide screens. Chats, the history in this browser and games against the computer keep working.
import { CloudOff, WifiOff } from 'lucide-react';

import { useSettledReach } from '@/chat/reach';
import { connectionBanner } from '@pingdost/chat-core';

export function OfflineBanner() {
  const reach = useSettledReach();
  const text = connectionBanner(reach, 'browser');
  if (!text) return null;
  const Glyph = reach === 'offline' ? WifiOff : CloudOff;
  return (
    <div
      role="status"
      className="pd-rise mx-3 mt-3 flex gap-3 rounded-lg bg-warning/20 px-4 py-3 md:mx-0 md:mt-0 md:mb-3"
    >
      <Glyph aria-hidden size={20} className="mt-0.5 shrink-0 text-warning" />
      <div className="min-w-0">
        <p className="font-bold">{text.title}</p>
        <p className="text-sm">{text.detail}</p>
      </div>
    </div>
  );
}
