// The card games' screen on the phone (CHANGES 2026-11-22): Last Card, Call Bridge and Poker turn
// the phone to landscape and fill it with the table. A slim bar on top holds back, the game's
// name and status, and the screen's buttons; the status bar is hidden. Every other screen stays
// portrait (the app stack's default), so leaving turns the phone back.
import { router, Stack } from 'expo-router';
import type { ReactNode } from 'react';
import { useWindowDimensions, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { ArrowLeftIcon } from '@/components/icon';
import { IconButton } from '@/components/icon-button';
import { Text } from '@/components/text';
import type { TurnGameId } from '@pingdost/games';

const BAR = 46;

/** The games played at a card table in landscape. */
export function isCardTable(id: TurnGameId): boolean {
  return id === 'last-card' || id === 'call-bridge' || id === 'poker' || id === 'twenty-nine';
}

/** The table's size: the whole screen under the bar, inside the safe area. */
export function useCardTableSize(): { width: number; height: number } {
  const { width, height } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  return {
    width: Math.max(280, Math.floor(width - insets.left - insets.right - 12)),
    height: Math.max(220, Math.floor(height - insets.top - insets.bottom - BAR - 6)),
  };
}

/** Landscape, no header and no status bar; set by each card game screen. */
export const CARD_SCREEN_OPTIONS = {
  headerShown: false,
  orientation: 'landscape',
  statusBarHidden: true,
} as const;

export function CardScreen({
  title,
  status,
  actions,
  children,
}: {
  title: string;
  status: string;
  /** The bar's buttons on the right (chat, reactions, menu). */
  actions: ReactNode;
  children: ReactNode;
}) {
  const insets = useSafeAreaInsets();
  return (
    <View
      className="flex-1 bg-background"
      style={{
        paddingTop: insets.top,
        paddingBottom: insets.bottom + 4,
        paddingLeft: insets.left + 6,
        paddingRight: insets.right + 6,
      }}
    >
      <Stack.Screen options={CARD_SCREEN_OPTIONS} />
      <View style={{ height: BAR }} className="flex-row items-center gap-1">
        <IconButton
          icon={ArrowLeftIcon}
          label="Back"
          onPress={() => (router.canGoBack() ? router.back() : router.replace('/'))}
        />
        <View className="min-w-0 flex-1">
          <Text numberOfLines={1} className="font-display text-base text-foreground">
            {title}
          </Text>
          <Text
            accessibilityLiveRegion="polite"
            numberOfLines={1}
            className="text-xs font-bold text-muted"
          >
            {status}
          </Text>
        </View>
        {actions}
      </View>
      <View className="flex-1 items-center justify-center">{children}</View>
    </View>
  );
}
