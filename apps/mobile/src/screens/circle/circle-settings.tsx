// Circle settings (CHANGES 2026-12-13), from the gear on the Circle tab: which circle changes
// notify this phone, whether people can find this user by name or email, and who sees the
// profile picture. The notification switches are this phone's own; the rest are account
// settings (the same switches as in Settings → Privacy).
import { router } from 'expo-router';
import { useEffect } from 'react';

import { Toggle } from '@/components/controls';
import { ListRow, ListSection } from '@/components/list-row';
import { Notice } from '@/components/notice';
import { Screen } from '@/components/screen';
import { Text } from '@/components/text';
import type { NotificationPrefs } from '@/push/content';
import { useNotificationPrefs } from '@/push/prefs';
import { useAccount } from '@/settings/account';
import { usePrivacyToggle } from '@/settings/privacy-toggle';
import { avatarVisibilitySummary } from '@pingdost/chat-core';

import { PRIVACY_OPTIONS } from '../settings/privacy';

const NOTIFY: {
  key: keyof Pick<NotificationPrefs, 'circleRequests' | 'circleAccepted'>;
  title: string;
  subtitle: string;
}[] = [
  {
    key: 'circleRequests',
    title: 'New requests',
    subtitle: 'When someone asks to join your circle',
  },
  {
    key: 'circleAccepted',
    title: 'Accepted requests',
    subtitle: 'When someone accepts your request',
  },
];

const FIND_ME = PRIVACY_OPTIONS.filter(
  (option) => option.key === 'findByName' || option.key === 'findByEmail',
);

export function CircleSettingsScreen() {
  const prefs = useNotificationPrefs((state) => state.prefs);
  const avatarPrivacy = useAccount((state) => state.me?.avatarPrivacy);
  const { privacy, error, toggle } = usePrivacyToggle();

  useEffect(() => {
    void useNotificationPrefs
      .getState()
      .load()
      .catch(() => undefined);
  }, []);

  return (
    <Screen offlineBanner>
      <ListSection title="Notifications">
        {NOTIFY.map((option) => (
          <ListRow
            key={option.key}
            title={option.title}
            subtitle={option.subtitle}
            onPress={() =>
              void useNotificationPrefs.getState().update({ [option.key]: !prefs[option.key] })
            }
            accessory={
              <Toggle
                accessibilityLabel={option.title}
                value={prefs[option.key]}
                onValueChange={(value) =>
                  void useNotificationPrefs.getState().update({ [option.key]: value })
                }
              />
            }
          />
        ))}
      </ListSection>
      <ListSection title="Finding you">
        {FIND_ME.map((option) => (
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
        <ListRow
          title="Profile picture"
          subtitle={avatarPrivacy ? avatarVisibilitySummary(avatarPrivacy) : 'Everyone'}
          onPress={() => router.push('/circle-photo')}
        />
      </ListSection>
      {error && <Notice tone="error" message={error} />}
      <Text className="text-muted">
        Only people in your circle can message you, call you or add you to a group. PingDost’s
        server keeps the list of who is in whose circle until either of you removes the other or
        deletes the account. Activity is kept only on this phone, for 30 days.
      </Text>
    </Screen>
  );
}
