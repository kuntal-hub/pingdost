import type { LucideIcon } from 'lucide-react-native';
import type { ReactNode } from 'react';
import { View } from 'react-native';
import Animated, { FadeInUp, FadeOutUp } from 'react-native-reanimated';

import { useChatRuntime } from '@/engine/hooks';
import { useSettledReach } from '@/engine/reach';
import { useNearbyPeer, useNearbyStatus } from '@/nearby/service';
import { describeNearby } from '@/nearby/status';
import { useMotion } from '@/theme/motion';
import { connectionBanner } from '@pingdost/chat-core';

import { BluetoothIcon, CloudOffIcon, Icon, WifiOffIcon } from './icon';
import { Text } from './text';

export interface BannerPeer {
  userId: string;
  name: string;
  /** Whether a message to them can be encrypted offline (null: not known yet). */
  reachable: boolean | null;
}

const ENTER = FadeInUp.duration(220);
const EXIT = FadeOutUp.duration(180);

/**
 * "You're offline" while the phone reports no connection or no internet, and what nearby
 * messaging does meanwhile (ADR 0024): on, off, or why it cannot work. In a chat, `peer` says
 * whether this contact is in range, or cannot be reached offline at all. Signed in, with a
 * network but no link to PingDost for a while (a weak signal, PingDost briefly down), it says
 * that instead: messages wait on the phone either way.
 */
export function OfflineBanner({ peer }: { peer?: BannerPeer | undefined }) {
  const reach = useSettledReach();
  const signedIn = useChatRuntime() !== null;
  const status = useNearbyStatus();
  const near = useNearbyPeer(peer?.userId);
  const { fades } = useMotion();
  if (reach === 'online') return null;
  // Before sign-in there is no link to wait for.
  if (reach === 'connecting') {
    if (!signedIn) return null;
    const text = connectionBanner('connecting', 'phone');
    return (
      <BannerBox fades={fades} icon={CloudOffIcon} title={text?.title ?? ''}>
        <Text className="text-foreground">{text?.detail}</Text>
      </BannerBox>
    );
  }

  let title = 'You’re offline';
  // Signed in, chats and games against the computer still work: say so, not just "connect".
  let detail = signedIn
    ? (connectionBanner('offline', 'phone')?.detail ?? '')
    : 'Connect to the internet to continue.';
  if (status.kind === 'on') {
    title = 'No internet — nearby messaging is on';
    detail = peer
      ? near
        ? `${peer.name}’s phone is nearby: messages go directly over Bluetooth.`
        : `Messages wait on this phone until ${peer.name}’s phone is nearby or the internet is back.`
      : describeNearby(status).title;
  } else if (status.kind === 'off') {
    detail = signedIn
      ? 'Messages you send wait on this phone until you’re back online. To reach friends close by without the internet, turn on Nearby messaging in Settings.'
      : 'Connect to the internet, or turn on Nearby messaging in Settings to reach contacts close by.';
  } else if (status.kind !== 'unavailable') {
    const text = describeNearby(status);
    detail = `Nearby messaging: ${text.title}. ${text.detail}`;
  }
  const unreachable =
    peer?.reachable === false && status.kind !== 'off' && status.kind !== 'unavailable';

  return (
    <BannerBox
      fades={fades}
      icon={status.kind === 'on' ? BluetoothIcon : WifiOffIcon}
      title={title}
    >
      <Text className="text-foreground">{detail}</Text>
      {unreachable && (
        <Text className="font-semibold text-danger">
          Can&apos;t reach this contact offline until you&apos;ve connected once online.
        </Text>
      )}
    </BannerBox>
  );
}

function BannerBox({
  fades,
  icon,
  title,
  children,
}: {
  fades: boolean;
  icon: LucideIcon;
  title: string;
  children: ReactNode;
}) {
  return (
    <Animated.View
      accessibilityLiveRegion="polite"
      {...(fades ? { entering: ENTER, exiting: EXIT } : {})}
    >
      {/* Solid underneath: in a chat this floats over the messages, which must not show through. */}
      <View className="overflow-hidden rounded-lg bg-surface">
        <View className="flex-row gap-3 bg-warning/15 px-4 py-3">
          <Icon icon={icon} size={20} color="warning" />
          <View className="flex-1 gap-1">
            <Text className="font-bold text-foreground">{title}</Text>
            {children}
          </View>
        </View>
      </View>
    </Animated.View>
  );
}
