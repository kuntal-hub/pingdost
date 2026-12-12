import { Slot } from 'expo-router';

/**
 * The Chats tab holds one screen, so it renders it directly: a nested native stack here was
 * rebuilt (fragment, app bar) every time the tab came back into view, which cost a long
 * frame on each tab switch and on Back from a chat (CHANGES 2026-12-12).
 */
export default function ChatsTab() {
  return <Slot />;
}
