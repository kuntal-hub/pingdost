// What games with friends say while this browser is offline (wording in @pingdost/chat-core
// `connection.ts`). They travel as encrypted messages: an invitation or a move made offline is
// kept in this browser and sent once it connects, so nothing is blocked, only explained. Games
// against the computer never need the internet; the app's banner says so on the other pages.
import { WifiOff } from 'lucide-react';

import { useReach, useSettledReach } from '@/chat/reach';
import { friendGameOfflineNote, friendInviteOfflinePrompt } from '@pingdost/chat-core';

/** Where an invitation to friends is made. */
export function InviteOfflineNote() {
  if (useReach() !== 'offline') return null;
  const notice = friendInviteOfflinePrompt('browser');
  return (
    <div role="status" className="flex gap-3 rounded-lg bg-warning/20 px-4 py-3">
      <WifiOff aria-hidden size={20} className="mt-0.5 shrink-0 text-warning" />
      <div className="min-w-0">
        <p className="font-bold">{notice.title}</p>
        <p className="text-sm">{notice.detail}</p>
      </div>
    </div>
  );
}

/** In a game with friends: moves are kept and sent later, not lost. One line. */
export function NetOfflineNote() {
  const text = friendGameOfflineNote(useSettledReach(), 'browser');
  if (!text) return null;
  return (
    <p
      role="status"
      className="flex w-full items-center gap-2 rounded-xl bg-warning/20 px-3 py-2 text-sm"
    >
      <WifiOff aria-hidden size={18} className="shrink-0 text-warning" />
      {text}
    </p>
  );
}
