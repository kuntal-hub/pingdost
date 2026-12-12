// The attach sheet's nearby strip (Phase 52): who in this chat is in Bluetooth range now, so a
// file picked here can go to them over Wi-Fi Direct. Nothing shows when no one is.
import { View } from 'react-native';

import { BluetoothIcon, Icon } from '@/components/icon';
import { Text } from '@/components/text';
import { useNames } from '@/engine/groups';
import { useOnline, useWifiRecipients } from '@/nearby/wifi-hooks';

export function NearbyStrip({ conversationId }: { conversationId: string }) {
  const inRange = useWifiRecipients(conversationId);
  const online = useOnline();
  const names = useNames();
  const people = [...new Set(inRange.map((r) => r.userId))].map((userId) =>
    userId === names.selfUserId ? 'Your other phone' : names.name(userId),
  );
  if (people.length === 0) return null;
  return (
    <View
      accessibilityLiveRegion="polite"
      className="mx-1 mb-2 flex-row items-center gap-2 rounded-lg bg-accent/10 px-3 py-2"
    >
      <Icon icon={BluetoothIcon} size={18} color="accent" />
      <Text className="flex-1 text-foreground" numberOfLines={2}>
        Nearby: {people.join(', ')}.{' '}
        <Text className="text-muted">
          {online
            ? 'Files can go phone to phone over Wi-Fi (Send nearby).'
            : 'Files go phone to phone over Wi-Fi, no internet needed.'}
        </Text>
      </Text>
    </View>
  );
}
