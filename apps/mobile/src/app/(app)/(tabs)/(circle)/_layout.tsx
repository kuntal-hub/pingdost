import { Slot } from 'expo-router';

/**
 * The Circle tab holds one screen, so it renders it directly, like Chats, Calls and Games: a
 * nested native stack here would be rebuilt (fragment, app bar) every time the tab came back
 * into view (CHANGES 2026-12-12). Circle settings and contact info push over the tabs.
 */
export default function CircleTab() {
  return <Slot />;
}
