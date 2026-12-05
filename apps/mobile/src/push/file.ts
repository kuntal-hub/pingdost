// A `{"t":"file"}` push (ADR 0056): someone tried to pull a direct file this phone shares while
// PingDost was closed. The push names no file and no person, and the file is served only while
// the app runs, so this just asks the user to open it; a tap opens the Transfers screen.
import * as Notifications from 'expo-notifications';
import { AppState, Platform } from 'react-native';

import { FILES_CHANNEL, ensureChannels } from './notifications';

export const FILE_WAITING_TEXT = 'Someone is waiting for a file you shared';

/** Shows the "waiting for a file" notification unless the app is on screen. Never throws. */
export async function handleFileWake(): Promise<void> {
  try {
    if (AppState.currentState === 'active') return;
    await ensureChannels();
    await Notifications.scheduleNotificationAsync({
      // One notice at a time: a later push replaces it.
      identifier: 'direct-file-waiting',
      content: {
        title: 'PingDost',
        body: FILE_WAITING_TEXT,
        data: { transfers: true },
      },
      trigger: Platform.OS === 'android' ? { channelId: FILES_CHANNEL } : null,
    });
  } catch (error) {
    if (__DEV__) console.warn('[push] file wake failed', error);
  }
}
