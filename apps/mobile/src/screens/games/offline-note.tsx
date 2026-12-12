// What games say while the phone is offline (wording in @pingdost/chat-core `connection.ts`).
// Games against the computer run on the phone and never need the internet. Games with friends
// travel as encrypted messages: an invitation or a move made offline is kept on the phone and
// sent once it connects, so nothing is blocked, only explained.
import { View } from 'react-native';

import { Icon, WifiOffIcon } from '@/components/icon';
import { Text } from '@/components/text';
import { useReach, useSettledReach } from '@/engine/reach';
import {
  friendGameOfflineNote,
  friendInviteOfflinePrompt,
  gamesOfflineNotice,
  type Notice,
} from '@pingdost/chat-core';

function Note({ notice, className = '' }: { notice: Notice; className?: string }) {
  return (
    <View
      accessibilityLiveRegion="polite"
      className={`flex-row gap-3 rounded-xl bg-warning/15 px-4 py-3 ${className}`}
    >
      <Icon icon={WifiOffIcon} size={20} color="warning" />
      <View className="flex-1 gap-1">
        <Text className="font-bold text-foreground">{notice.title}</Text>
        <Text className="text-sm text-foreground">{notice.detail}</Text>
      </View>
    </View>
  );
}

/** The Games tab: what still works offline. */
export function GamesOfflineNote() {
  const notice = gamesOfflineNotice(useReach());
  return notice ? <Note notice={notice} className="mx-5" /> : null;
}

/** Where an invitation to friends is made: it waits on the phone while offline. */
export function InviteOfflineNote({ className = '' }: { className?: string }) {
  if (useReach() !== 'offline') return null;
  return <Note notice={friendInviteOfflinePrompt('phone')} className={className} />;
}

/** In a game with friends: moves are kept and sent later, not lost. One line. */
export function NetOfflineNote() {
  const text = friendGameOfflineNote(useSettledReach(), 'phone');
  if (!text) return null;
  return (
    <View
      accessibilityLiveRegion="polite"
      className="mx-3 mt-2 flex-row items-center gap-2 rounded-xl bg-warning/15 px-3 py-2"
    >
      <Icon icon={WifiOffIcon} size={18} color="warning" />
      <Text className="flex-1 text-sm text-foreground">{text}</Text>
    </View>
  );
}
