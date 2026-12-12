import { useRouter } from 'expo-router';
import { useEffect, useState } from 'react';
import { ActivityIndicator, View } from 'react-native';

import { describeError } from '@/api/errors';
import { ProfileFormSchema } from '@/auth/forms';
import { Avatar } from '@/components/avatar';
import { Button } from '@/components/button';
import { ListRow, ListSection } from '@/components/list-row';
import { Notice } from '@/components/notice';
import { Screen } from '@/components/screen';
import { TextField } from '@/components/text-field';
import { useForm } from '@/forms/use-form';
import { useAccount } from '@/settings/account';
import { AvatarError, pickAvatar } from '@/settings/avatar';
import { usePalette } from '@/theme/theme-root';
import { avatarVisibilitySummary } from '@pingdost/chat-core';

type Status = { tone: 'error' | 'success'; message: string } | null;

export function ProfileScreen() {
  const router = useRouter();
  const palette = usePalette();
  const me = useAccount((state) => state.me);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [avatarBusy, setAvatarBusy] = useState(false);
  const [status, setStatus] = useState<Status>(null);
  const form = useForm(ProfileFormSchema, { displayName: me?.displayName ?? '' });

  useEffect(() => {
    useAccount
      .getState()
      .load()
      .then(
        (loaded) => form.setValue('displayName', loaded.displayName ?? ''),
        (error: unknown) => setLoadError(describeError(error).message),
      );
    // Once, on arrival.
  }, []);

  const save = () =>
    form.submit(async ({ displayName }) => {
      await useAccount.getState().update({ displayName });
      setStatus({ tone: 'success', message: 'Saved.' });
    });

  async function changeAvatar(remove: boolean): Promise<void> {
    setAvatarBusy(true);
    setStatus(null);
    try {
      const pictures = remove ? null : await pickAvatar();
      if (pictures === null && !remove) return;
      await useAccount.getState().setAvatar(pictures);
      setStatus({ tone: 'success', message: remove ? 'Picture removed.' : 'Picture updated.' });
    } catch (error) {
      const message = error instanceof AvatarError ? error.message : describeError(error).message;
      setStatus({ tone: 'error', message });
    } finally {
      setAvatarBusy(false);
    }
  }

  if (!me) {
    return (
      <Screen offlineBanner>
        {loadError ? (
          <Notice tone="error" message={loadError} />
        ) : (
          <ActivityIndicator color={palette.accent} />
        )}
      </Screen>
    );
  }

  const name = me.displayName ?? (me.username ? `@${me.username}` : me.email);

  return (
    <Screen offlineBanner>
      <View className="items-center gap-3">
        <View
          accessible
          accessibilityLabel={me.avatarUrl ? 'Your profile picture' : 'Your initials'}
        >
          <Avatar url={me.avatarUrl} name={name} size={112} />
        </View>
        <View className="flex-row gap-3">
          <Button
            label={me.avatarUrl ? 'Change picture' : 'Add picture'}
            variant="secondary"
            loading={avatarBusy}
            onPress={() => void changeAvatar(false)}
          />
          {me.avatarUrl && (
            <Button
              label="Remove"
              variant="ghost"
              disabled={avatarBusy}
              onPress={() => void changeAvatar(true)}
            />
          )}
        </View>
      </View>
      <ListSection>
        <ListRow
          title="Who can see my picture"
          subtitle={avatarVisibilitySummary(me.avatarPrivacy)}
          onPress={() => router.push('/avatar-privacy')}
        />
      </ListSection>

      <TextField
        label="Display name"
        hint="Shown to people you chat with."
        autoComplete="name"
        returnKeyType="done"
        onSubmitEditing={() => void save()}
        {...form.field('displayName')}
      />
      {form.formError && <Notice tone="error" message={form.formError.message} />}
      <Button label="Save" loading={form.submitting} onPress={() => void save()} />
      {status && <Notice tone={status.tone} message={status.message} />}

      <ListSection title="Account">
        <ListRow title="Username" subtitle={me.username ? `@${me.username}` : 'Not set'} />
        <ListRow title="Email" subtitle={me.email} />
        <ListRow
          title="Sign-in methods"
          subtitle={me.authProviders
            .map((provider) => (provider === 'google' ? 'Google' : 'Password'))
            .join(', ')}
        />
      </ListSection>
    </Screen>
  );
}
