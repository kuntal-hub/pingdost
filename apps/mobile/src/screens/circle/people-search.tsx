// Finding people (Phase 38, ADR 0042; scopes CHANGES 2026-12-13), shared by New chat and the
// Circle tab. Circle members match on the phone as the user types (nothing leaves it); everyone
// else comes from PingDost's people search after a pause in typing. Each result has one action:
// Message, Add, Requested or Accept.
import { router } from 'expo-router';
import { useEffect, useMemo, useRef, useState } from 'react';
import { View } from 'react-native';

import { api } from '@/api';
import { Avatar } from '@/components/avatar';
import { Button } from '@/components/button';
import { UserPlusIcon } from '@/components/icon';
import { Text } from '@/components/text';
import { circleStateOf, useCircle, type CircleState } from '@/engine/circle';
import { personName } from '@/engine/circle-logic';
import { saveProfile } from '@/engine/contacts';
import { useChatStore } from '@/engine/runtime';
import { ApiError } from '@pingdost/api-client';
import {
  matchesPerson,
  scopeNeedsServer,
  scopeResults,
  type SearchScope,
} from '@pingdost/chat-core';
import type { CirclePerson } from '@pingdost/shared-types';

import { useCircleChange } from './circle-action';

/** How long typing must pause before the server is asked. */
const DEBOUNCE_MS = 300;

export interface Found extends CirclePerson {
  /** The server's view; the phone's own lists win once loaded. */
  circle: CircleState;
}

function searchError(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.code === 'RATE_LIMITED') return 'Too many searches for now. Wait a moment.';
    if (error.kind !== 'http') return 'You seem to be offline. Circle members still show.';
  }
  return 'The search did not work. Try again.';
}

/** People matching `query` in `scope`: circle members first, then the server's results. */
export function usePeopleSearch(
  query: string,
  scope: SearchScope,
): { results: Found[]; searching: boolean; error: string | undefined } {
  const lists = useCircle();
  const members = lists.members;
  const [remote, setRemote] = useState<Found[]>([]);
  const [searching, setSearching] = useState(false);
  const [error, setError] = useState<string>();
  const latest = useRef(0);
  const asksServer = scopeNeedsServer(scope, query);

  // Circle members match on the phone at once; nothing leaves it.
  const local = useMemo<Found[]>(
    () =>
      query.trim() === '' || scope === 'others'
        ? []
        : members
            .filter((member) => matchesPerson(member, query))
            .map((member) => ({ ...member, circle: 'member' as const })),
    [members, query, scope],
  );

  // The server's results after a pause in typing; an older answer never replaces a newer one.
  useEffect(() => {
    setError(undefined);
    if (!asksServer) {
      setRemote([]);
      setSearching(false);
      return;
    }
    const ticket = ++latest.current;
    const controller = new AbortController();
    setSearching(true);
    const timer = setTimeout(() => {
      api.account
        .searchUsers(query.trim(), controller.signal)
        .then((results) => {
          if (ticket === latest.current) setRemote(results);
        })
        .catch((caught: unknown) => {
          if (ticket === latest.current && !controller.signal.aborted)
            setError(searchError(caught));
        })
        .finally(() => {
          if (ticket === latest.current) setSearching(false);
        });
    }, DEBOUNCE_MS);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [query, asksServer]);

  // The phone's own lists are newer than the server's answer.
  const fresh = remote.map((person) => ({
    ...person,
    circle: circleStateOf(lists, person.userId) ?? person.circle,
  }));
  return { results: scopeResults(scope, local, fresh), searching, error };
}

/** Opens (or starts) the one-to-one chat with `person`. */
export async function openChatWith(
  person: CirclePerson,
  navigation: 'push' | 'replace' = 'push',
): Promise<void> {
  const runtime = useChatStore.getState().runtime;
  if (!runtime) return;
  if (person.username) {
    await saveProfile({
      userId: person.userId,
      username: person.username,
      displayName: person.displayName,
      avatarUrl: person.avatarUrl,
    });
  }
  const conversation = await runtime.engine.openDirectConversation(person.userId);
  router[navigation]({
    pathname: '/chat/[conversationId]',
    params: { conversationId: conversation.conversationId },
  });
}

export function PersonResultRow({
  person,
  self,
  navigation = 'push',
}: {
  person: Found;
  self: string | undefined;
  /** How Message opens the chat: New chat replaces itself, the Circle tab pushes. */
  navigation?: 'push' | 'replace';
}) {
  const local = useCircle((state) => circleStateOf(state, person.userId));
  const state = local ?? person.circle;
  const [busy, run] = useCircleChange();
  const [opening, setOpening] = useState(false);
  const circle = useCircle.getState();
  const name = personName(person);
  const handle = person.username ? `@${person.username}` : undefined;

  if (person.userId === self) return null;
  return (
    <View className="flex-row items-center gap-3 px-4 py-3">
      <Avatar url={person.avatarUrl} name={name} size={44} />
      <View className="flex-1">
        <Text numberOfLines={1} className="text-base font-semibold text-foreground">
          {name}
        </Text>
        {person.displayName && handle && (
          <Text numberOfLines={1} className="text-muted">
            {handle}
          </Text>
        )}
      </View>
      {state === 'member' ? (
        <Button
          label="Message"
          loading={opening}
          onPress={() => {
            setOpening(true);
            openChatWith(person, navigation).then(
              () => setOpening(false),
              () => setOpening(false),
            );
          }}
        />
      ) : state === 'incoming' ? (
        <Button
          label="Accept"
          loading={busy}
          onPress={() => run('Could not accept', () => circle.accept(person.userId))}
        />
      ) : state === 'requested' ? (
        <Button
          label="Requested"
          variant="ghost"
          loading={busy}
          accessibilityHint="Withdraws the request"
          onPress={() => run('Could not withdraw', () => circle.withdraw(person.userId))}
        />
      ) : (
        <Button
          label="Add"
          icon={UserPlusIcon}
          variant="secondary"
          loading={busy}
          accessibilityHint={`Asks ${name} to join your circle`}
          onPress={() => run('Could not send the request', () => circle.request(person.userId))}
        />
      )}
    </View>
  );
}
