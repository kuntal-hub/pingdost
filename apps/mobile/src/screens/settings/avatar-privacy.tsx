// Who sees the profile picture (ADR 0057): five choices, saved at once. "My circle except…" and
// "Only share with…" pick people from the circle; their lists are saved with the Save button.
import { useEffect, useState } from 'react';
import { Pressable, View } from 'react-native';

import { describeError } from '@/api/errors';
import { Button } from '@/components/button';
import { RadioMark } from '@/components/controls';
import { ListSection } from '@/components/list-row';
import { Notice } from '@/components/notice';
import { Screen } from '@/components/screen';
import { Text } from '@/components/text';
import { MemberPicker } from '@/screens/groups/member-picker';
import { useAccount } from '@/settings/account';
import { haptic } from '@/theme/motion';
import {
  AVATAR_PRIVACY_NOTE,
  AVATAR_VISIBILITY_CHOICES,
  avatarPeopleKey,
} from '@pingdost/chat-core';
import {
  DEFAULT_AVATAR_PRIVACY,
  type AvatarPrivacy,
  type AvatarVisibility,
} from '@pingdost/shared-types';

function sameIds(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((id) => b.includes(id));
}

export function AvatarPrivacyScreen() {
  const saved = useAccount((state) => state.me?.avatarPrivacy);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // Shown at once; put back if the server does not take it.
  const [shown, setShown] = useState<AvatarPrivacy | null>(null);
  const privacy = shown ?? saved ?? DEFAULT_AVATAR_PRIVACY;
  const listKey = avatarPeopleKey(privacy.visibility);
  const [draft, setDraft] = useState<string[] | null>(null);
  const people = draft ?? (listKey ? privacy[listKey] : []);

  useEffect(() => {
    void useAccount
      .getState()
      .load()
      .catch((caught: unknown) => setError(describeError(caught).message));
  }, []);

  async function save(change: Partial<AvatarPrivacy>): Promise<void> {
    setError(null);
    setBusy(true);
    setShown({ ...privacy, ...change });
    try {
      await useAccount.getState().update({ avatarPrivacy: change });
      setDraft(null);
    } catch (caught) {
      setError(describeError(caught).message);
    } finally {
      setShown(null);
      setBusy(false);
    }
  }

  function choose(visibility: AvatarVisibility): void {
    if (visibility === privacy.visibility) return;
    haptic('selection');
    setDraft(null);
    void save({ visibility });
  }

  const changed = listKey !== undefined && !sameIds(people, privacy[listKey]);

  return (
    <Screen offlineBanner>
      <ListSection title="Who can see my profile picture">
        {AVATAR_VISIBILITY_CHOICES.map(({ value, label, detail }) => {
          const checked = privacy.visibility === value;
          return (
            <Pressable
              key={value}
              accessibilityRole="radio"
              accessibilityState={{ selected: checked, disabled: !saved }}
              accessibilityLabel={`${label}. ${detail}`}
              disabled={!saved}
              onPress={() => choose(value)}
              className="min-h-[60px] flex-row items-center gap-3 px-4 py-3 active:bg-raised"
            >
              <RadioMark checked={checked} />
              <View className="flex-1 gap-1">
                <Text className="text-base font-semibold text-foreground">{label}</Text>
                <Text className="text-muted">{detail}</Text>
              </View>
            </Pressable>
          );
        })}
      </ListSection>
      {error && <Notice tone="error" message={error} />}
      {listKey && (
        <View className="gap-3">
          <Text className="font-display text-lg text-foreground">
            {listKey === 'only' ? 'Share with' : 'Hide from'}
          </Text>
          <MemberPicker
            selected={people}
            onChange={setDraft}
            emptyText="Your circle is empty. Add people to your circle from the + on the Chats tab."
          />
          <Button
            label={changed ? `Save (${people.length})` : 'Saved'}
            disabled={!changed}
            loading={busy && changed}
            onPress={() => void save({ [listKey]: people })}
          />
        </View>
      )}
      <Text className="text-muted">{AVATAR_PRIVACY_NOTE}</Text>
    </Screen>
  );
}
