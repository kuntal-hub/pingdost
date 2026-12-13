// One privacy setting from the web (Settings, Circle settings): saved with the account, then
// shared with this browser's other tabs. Resolves to the error text, or undefined when saved.
import { prefsChanged } from '@/chat/start';
import { useChat } from '@/chat/store';
import { api } from '@/session/session';
import type { PrivacyPrefs } from '@pingdost/shared-types';

export async function savePrivacy(
  key: keyof PrivacyPrefs,
  value: boolean,
): Promise<string | undefined> {
  try {
    const me = await api.account.updateMe({ privacy: { [key]: value } });
    useChat.setState({ privacy: me.privacy });
    prefsChanged();
    return undefined;
  } catch {
    return 'Could not save that. Check your internet connection.';
  }
}

/** Also shown in Circle settings (the two "Find me" switches). */
export const PRIVACY: { key: keyof PrivacyPrefs; label: string; description: string }[] = [
  {
    key: 'readReceipts',
    label: 'Read receipts',
    description: "Off: others don't see when you read, and you don't see theirs.",
  },
  {
    key: 'deliveryReceipts',
    label: 'Delivery receipts',
    description: 'Off: your devices do not confirm delivery to senders.',
  },
  { key: 'typingIndicators', label: 'Typing indicators', description: 'Show and see typing.' },
  {
    key: 'lastSeen',
    label: 'Online status',
    description: 'Contacts you chat with see when you are online.',
  },
  {
    key: 'findByName',
    label: 'Find me by name',
    description:
      'People can find you by the start of your name or username. Your exact username always works.',
  },
  {
    key: 'findByEmail',
    label: 'Find me by email',
    description: 'People who type your whole email address can find you. It is never shown.',
  },
];
