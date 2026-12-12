// Quitting an unfinished solo game counts as a loss and ends it (rules change 2026-11-22), so
// the solo screens ask first. Leaving the screen only pauses the game.
import { Alert } from 'react-native';

/** Asks before something that can't be undone; the other button keeps playing. */
export function confirmAction(
  title: string,
  message: string,
  confirm: string,
  onConfirm: () => void,
): void {
  Alert.alert(title, message, [
    { text: 'Keep playing', style: 'cancel' },
    { text: confirm, style: 'destructive', onPress: onConfirm },
  ]);
}

export function confirmQuit(title: string, confirm: string, onQuit: () => void): void {
  confirmAction(title, 'An unfinished game counts as a loss.', confirm, onQuit);
}
