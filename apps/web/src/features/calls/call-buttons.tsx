// Voice and video call buttons for a direct chat's header (ADR 0028). Group chats have none
// (REQ §19.5). With a blocked contact, outside the circle or in a call they are disabled.
// Calls need the internet: offline they look dimmed but still answer a click, with the call
// overlay's notice saying why (a disabled button's tooltip never shows on a touch screen).
import { Phone, Video } from 'lucide-react';

import { useReach } from '@/chat/reach';
import { useChat, useCircleState } from '@/chat/store';
import { cn } from '@/lib/cn';
import { isLive } from '@pingdost/call-engine';
import { callBlockedReason } from '@pingdost/chat-core';

import { dial, useCalls } from './runtime';

export function CallButtons({ peerUserId }: { peerUserId: string }) {
  const unreachable = callBlockedReason(useReach());
  const blocked = useChat((state) => state.blocked.includes(peerUserId));
  const inCall = useCalls((state) => state.call !== null && isLive(state.call.state));
  // Calls only within the circle (Phase 37).
  const circleState = useCircleState(peerUserId);
  const outside = circleState !== undefined && circleState !== 'member';
  const disabled = blocked || inCall || outside;
  const title = blocked
    ? 'You blocked this contact'
    : outside
      ? 'Only people in your circle can call each other'
      : inCall
        ? 'You’re in a call'
        : (unreachable ?? undefined);
  const button = cn(
    'rounded p-2 hover:bg-surface disabled:opacity-50',
    unreachable !== null && 'opacity-50',
  );
  return (
    <>
      <button
        type="button"
        className={button}
        aria-label="Voice call"
        aria-description={unreachable ?? undefined}
        title={title ?? 'Voice call'}
        disabled={disabled}
        onClick={() => void dial(peerUserId, false)}
      >
        <Phone size={18} />
      </button>
      <button
        type="button"
        className={button}
        aria-label="Video call"
        aria-description={unreachable ?? undefined}
        title={title ?? 'Video call'}
        disabled={disabled}
        onClick={() => void dial(peerUserId, true)}
      >
        <Video size={18} />
      </button>
    </>
  );
}
