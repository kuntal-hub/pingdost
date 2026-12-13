// The Circle tab's Activity (CHANGES 2026-12-13): requests about to expire, then what changed in
// the circle, newest first. Worked out and kept only on this phone, for 30 days. Opening it
// clears the tab's dot.
import { router } from 'expo-router';
import { useEffect, useMemo, useState } from 'react';
import { FlatList, View } from 'react-native';

import { Avatar } from '@/components/avatar';
import { EmptyState } from '@/components/feedback';
import { useTabBarInset } from '@/components/floating-tab-bar';
import { BellIcon, HourglassIcon, Icon } from '@/components/icon';
import { Tap } from '@/components/tap';
import { Text } from '@/components/text';
import { useCircle } from '@/engine/circle';
import { useCircleActivity } from '@/engine/circle-activity';
import {
  circleActivityText,
  expiringRequests,
  expiringText,
  type CircleActivityEntry,
  type ExpiringRequest,
} from '@pingdost/chat-core';

type Item =
  | { type: 'expiring'; key: string; item: ExpiringRequest }
  | { type: 'entry'; key: string; entry: CircleActivityEntry };

function Row({
  icon,
  title,
  detail,
  onPress,
}: {
  icon: React.ReactNode;
  title: string;
  detail: string;
  onPress: () => void;
}) {
  return (
    <Tap
      accessibilityLabel={`${title}. ${detail}`}
      scaleTo={0.99}
      onPress={onPress}
      className="flex-row items-center gap-3 px-4 py-3 active:bg-raised"
    >
      {icon}
      <View className="flex-1">
        <Text className="text-base text-foreground">{title}</Text>
        <Text className="text-sm text-muted">{detail}</Text>
      </View>
    </Tap>
  );
}

export function ActivitySection({ onShowRequests }: { onShowRequests: () => void }) {
  const entries = useCircleActivity((state) => state.entries);
  const incoming = useCircle((state) => state.incoming);
  const outgoing = useCircle((state) => state.outgoing);
  const tabInset = useTabBarInset();
  const [now] = useState(Date.now);

  // Seen while open, including entries that arrive meanwhile.
  useEffect(() => {
    void useCircleActivity.getState().markSeen();
  }, [entries]);

  const items = useMemo<Item[]>(
    () => [
      ...expiringRequests({ members: [], incoming, outgoing }, now).map((item) => ({
        type: 'expiring' as const,
        key: `expiring:${item.direction}:${item.person.userId}`,
        item,
      })),
      ...entries.map((entry) => ({ type: 'entry' as const, key: entry.id, entry })),
    ],
    [entries, incoming, outgoing, now],
  );

  return (
    <FlatList
      className="flex-1"
      data={items}
      keyExtractor={(item) => item.key}
      contentContainerStyle={{ paddingBottom: tabInset }}
      renderItem={({ item }) =>
        item.type === 'expiring' ? (
          <Row
            icon={
              <View className="h-[44px] w-[44px] items-center justify-center rounded-full bg-warning/15">
                <Icon icon={HourglassIcon} size={22} color="warning" />
              </View>
            }
            title={expiringText(item.item)}
            detail={item.item.direction === 'incoming' ? 'Waiting for you' : 'Sent by you'}
            onPress={onShowRequests}
          />
        ) : (
          <Row
            icon={<Avatar url={item.entry.avatarUrl} name={item.entry.name} size={44} />}
            title={circleActivityText(item.entry)}
            detail={new Date(item.entry.at).toLocaleString()}
            onPress={() =>
              item.entry.kind === 'request'
                ? onShowRequests()
                : router.push({
                    pathname: '/contact/[userId]',
                    params: { userId: item.entry.userId },
                  })
            }
          />
        )
      }
      ListEmptyComponent={
        <EmptyState
          icon={BellIcon}
          title="No changes yet"
          message="When someone asks to join your circle, accepts your request or leaves it, it shows here."
        />
      }
      ListFooterComponent={
        items.length > 0 ? (
          <Text className="px-5 pt-4 text-sm text-muted">
            Activity is kept only on this phone, for 30 days.
          </Text>
        ) : undefined
      }
    />
  );
}
