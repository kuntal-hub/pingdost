// A `{"t":"circle"}` push (Phase 37, ADR 0041): someone asked to join this user's circle, or
// accepted their request. The push says nothing more; the app fetches the lists itself and
// shows a local notification with the name from the public profile, if Circle settings allow
// that kind (CHANGES 2026-12-13).
import * as Notifications from 'expo-notifications';
import { AppState, Platform } from 'react-native';

import { authStore } from '@/api';
import { stageOf } from '@/auth/auth-store';
import { useCircle } from '@/engine/circle';

import { circleNotices } from './circle-notices';
import { CIRCLE_CHANNEL, ensureChannels } from './notifications';
import { useNotificationPrefs } from './prefs';

let running: Promise<void> | undefined;

/** Handles one circle push; concurrent ones share it. Never throws. */
export function handleCircleWake(): Promise<void> {
  running ??= notify()
    .catch((error: unknown) => {
      if (__DEV__) console.warn('[push] circle wake failed', error);
    })
    .finally(() => {
      running = undefined;
    });
  return running;
}

async function notify(): Promise<void> {
  await authStore.getState().hydrate();
  if (stageOf(authStore.getState()) !== 'ready') return;
  // The load compares with the cached lists and records the changes in Activity.
  const added = await useCircle.getState().load();
  // On screen, the Circle tab's badge and the chat list's Requests row show it.
  if (AppState.currentState === 'active') return;
  const notices = circleNotices(added, await useNotificationPrefs.getState().load());
  if (notices.length === 0) return;
  await ensureChannels();
  const trigger = Platform.OS === 'android' ? { channelId: CIRCLE_CHANNEL } : null;
  for (const { identifier, title, body, data } of notices) {
    await Notifications.scheduleNotificationAsync({
      identifier,
      content: { title, body, data },
      trigger,
    });
  }
}
