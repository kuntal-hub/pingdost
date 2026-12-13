// The Circle tab's Requests (Phase 37, ADR 0041; CHANGES 2026-12-13): requests waiting for this
// user (accept, decline, block) and the ones they sent (withdraw), each with the days left
// before it expires; Invite people and Share my username at the top.
import { useState } from 'react';
import { Alert, ScrollView, Share, View } from 'react-native';

import { useAuth } from '@/auth/use-auth';
import { Button } from '@/components/button';
import { EmptyState } from '@/components/feedback';
import { useTabBarInset } from '@/components/floating-tab-bar';
import {
  BanIcon,
  CheckIcon,
  ShareIcon,
  UserPlusIcon,
  UsersRoundIcon,
  XIcon,
} from '@/components/icon';
import { IconButton } from '@/components/icon-button';
import { ListSection } from '@/components/list-row';
import { Text } from '@/components/text';
import { useBlocks } from '@/engine/blocks';
import { useCircle } from '@/engine/circle';
import { personName } from '@/engine/circle-logic';
import { requestAgeText, shareUsernameText } from '@pingdost/chat-core';
import type { CircleRequest } from '@pingdost/shared-types';

import { useCircleChange } from './circle-action';
import { PersonRow } from './person-row';

function IncomingRow({ person, now }: { person: CircleRequest; now: number }) {
  const [busy, run] = useCircleChange();
  const circle = useCircle.getState();
  const name = personName(person);
  return (
    <PersonRow person={person} detail={`Wants to join · ${requestAgeText(person, now)}`}>
      <View className="flex-row gap-1">
        <IconButton
          icon={BanIcon}
          label={`Block ${name}`}
          size={40}
          disabled={busy}
          onPress={() =>
            Alert.alert(`Block ${name}?`, 'They are not told. Their request goes away.', [
              { text: 'Cancel', style: 'cancel' },
              {
                text: 'Block',
                style: 'destructive',
                onPress: () =>
                  run('Could not block', async () => {
                    await useBlocks.getState().block(person.userId);
                    await circle.load();
                  }),
              },
            ])
          }
        />
        <IconButton
          icon={XIcon}
          label={`Decline ${name}'s request`}
          variant="surface"
          size={40}
          disabled={busy}
          onPress={() => run('Could not decline', () => circle.decline(person.userId))}
        />
        <IconButton
          icon={CheckIcon}
          label={`Accept ${name}'s request`}
          variant="brand"
          size={40}
          disabled={busy}
          onPress={() => run('Could not accept', () => circle.accept(person.userId))}
        />
      </View>
    </PersonRow>
  );
}

function OutgoingRow({ person, now }: { person: CircleRequest; now: number }) {
  const [busy, run] = useCircleChange();
  return (
    <PersonRow person={person} detail={`Requested · ${requestAgeText(person, now)}`}>
      <Button
        label="Withdraw"
        variant="ghost"
        loading={busy}
        onPress={() =>
          run('Could not withdraw', () => useCircle.getState().withdraw(person.userId))
        }
      />
    </PersonRow>
  );
}

export function RequestsSection({ onInvite }: { onInvite: () => void }) {
  const incoming = useCircle((state) => state.incoming);
  const outgoing = useCircle((state) => state.outgoing);
  const username = useAuth((state) => state.session?.user.username ?? null);
  const tabInset = useTabBarInset();
  const [now] = useState(Date.now);

  return (
    <ScrollView
      className="flex-1"
      contentContainerClassName="gap-4 px-4 pt-2"
      contentContainerStyle={{ paddingBottom: tabInset }}
    >
      <View className="flex-row flex-wrap gap-2">
        <Button label="Invite people" icon={UserPlusIcon} onPress={onInvite} />
        {username && (
          <Button
            label="Share my username"
            icon={ShareIcon}
            variant="secondary"
            onPress={() => void Share.share({ message: shareUsernameText(username) })}
          />
        )}
      </View>
      {incoming.length === 0 && outgoing.length === 0 ? (
        <EmptyState
          icon={UsersRoundIcon}
          title="No requests"
          message="When someone asks to join your circle, it shows here."
        />
      ) : (
        <>
          {incoming.length > 0 && (
            <ListSection title="Waiting for you">
              {incoming.map((request) => (
                <IncomingRow key={request.userId} person={request} now={now} />
              ))}
            </ListSection>
          )}
          {outgoing.length > 0 && (
            <ListSection title="Sent by you">
              {outgoing.map((request) => (
                <OutgoingRow key={request.userId} person={request} now={now} />
              ))}
            </ListSection>
          )}
          <Text className="px-1 text-muted">
            Declining is silent: they keep seeing “Requested” until the request expires after 30
            days.
          </Text>
        </>
      )}
    </ScrollView>
  );
}
