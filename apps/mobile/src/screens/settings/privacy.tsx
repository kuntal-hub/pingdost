import { useRouter } from 'expo-router';

import { Toggle } from '@/components/controls';
import { ListRow, ListSection } from '@/components/list-row';
import { Notice } from '@/components/notice';
import { Screen } from '@/components/screen';
import { Text } from '@/components/text';
import { useBlocks } from '@/engine/blocks';
import { useAccount } from '@/settings/account';
import { usePrivacyToggle } from '@/settings/privacy-toggle';
import { avatarVisibilitySummary } from '@pingdost/chat-core';
import type { PrivacyPrefs } from '@pingdost/shared-types';

/** Also shown in Circle settings (the two "Find me" switches). */
export const PRIVACY_OPTIONS: { key: keyof PrivacyPrefs; title: string; subtitle: string }[] = [
  {
    key: 'readReceipts',
    title: 'Read receipts',
    subtitle:
      'Let people see when you have read their messages. When off, you do not see theirs either.',
  },
  {
    key: 'deliveryReceipts',
    title: 'Delivery receipts',
    subtitle:
      'Let people see when their messages reached your phone. When off, their messages to you show only as sent, and expire as undelivered after 14 days.',
  },
  {
    key: 'typingIndicators',
    title: 'Typing indicator',
    subtitle: 'Let people see when you are typing.',
  },
  { key: 'lastSeen', title: 'Last seen', subtitle: 'Let people see when you were last online.' },
  {
    key: 'findByName',
    title: 'Find me by name',
    subtitle:
      'People can find you by the start of your name or username. Your exact username always works.',
  },
  {
    key: 'findByEmail',
    title: 'Find me by email',
    subtitle: 'People who type your whole email address can find you. It is never shown to them.',
  },
];

export function PrivacyScreen() {
  const router = useRouter();
  const blockedCount = useBlocks((state) => state.ids.length);
  const avatarPrivacy = useAccount((state) => state.me?.avatarPrivacy);
  const { privacy, error, toggle } = usePrivacyToggle();

  return (
    <Screen offlineBanner>
      <ListSection>
        {PRIVACY_OPTIONS.map((option) => (
          <ListRow
            key={option.key}
            title={option.title}
            subtitle={option.subtitle}
            {...(privacy ? { onPress: () => void toggle(option.key, !privacy[option.key]) } : {})}
            accessory={
              <Toggle
                accessibilityLabel={option.title}
                value={privacy?.[option.key] ?? false}
                disabled={!privacy}
                onValueChange={(value) => void toggle(option.key, value)}
              />
            }
          />
        ))}
      </ListSection>
      <ListSection>
        <ListRow
          title="Profile picture"
          subtitle={avatarPrivacy ? avatarVisibilitySummary(avatarPrivacy) : 'Everyone'}
          onPress={() => router.push('/avatar-privacy')}
        />
        <ListRow
          title="Blocked contacts"
          subtitle={blockedCount === 0 ? 'None' : String(blockedCount)}
          onPress={() => router.push('/blocked')}
        />
      </ListSection>
      {error && <Notice tone="error" message={error} />}
      <Text className="text-muted">
        These choices are saved with your account and on this phone, and apply to all your chats.
        Receipts are end-to-end encrypted; typing and online status are only passed along, never
        stored.
      </Text>
    </Screen>
  );
}
