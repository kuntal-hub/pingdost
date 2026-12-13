// New chat (Phase 38, ADR 0042): one field finds people by the start of their username or name,
// or by their whole email address. Circle members who match show at once (matched on this
// phone), then the server's results. Each row has one action: Message, Add to circle,
// Requested, or Accept. The search itself is shared with the Circle tab (`people-search.tsx`).
import { useRouter } from 'expo-router';
import { useState } from 'react';
import { ActivityIndicator, View } from 'react-native';

import { EmptyState } from '@/components/feedback';
import { Icon, SearchIcon } from '@/components/icon';
import { ListRow, ListSection } from '@/components/list-row';
import { Notice } from '@/components/notice';
import { Screen } from '@/components/screen';
import { Text, TextInput } from '@/components/text';
import { useChatRuntime } from '@/engine/hooks';
import { usePalette } from '@/theme/theme-root';
import { searchable } from '@pingdost/chat-core';

import { PersonResultRow, usePeopleSearch } from '../circle/people-search';

export function NewChatScreen() {
  const router = useRouter();
  const runtime = useChatRuntime();
  const palette = usePalette();
  const [query, setQuery] = useState('');
  const { results: shown, searching, error } = usePeopleSearch(query, 'both');

  return (
    <Screen offlineBanner>
      <ListSection>
        <ListRow
          title="New group"
          subtitle="Chat with several people from your circle"
          onPress={() => router.push('/new-group')}
        />
      </ListSection>
      <View className="h-[52px] flex-row items-center gap-2 rounded-xl bg-surface px-4">
        <Icon icon={SearchIcon} size={20} color="muted" />
        <TextInput
          accessibilityLabel="Find people"
          placeholder="Name, @username or email"
          value={query}
          onChangeText={setQuery}
          autoFocus
          autoCapitalize="none"
          autoCorrect={false}
          autoComplete="off"
          returnKeyType="search"
          className="flex-1 text-base text-foreground"
        />
        {searching && <ActivityIndicator color={palette.accent} />}
      </View>
      {error && <Notice tone="error" message={error} />}
      {query.trim() === '' ? (
        <Text className="text-muted">
          Type the start of a name or username, or someone's whole email address. Emails are never
          shown, and a part of one finds nothing.
        </Text>
      ) : shown.length > 0 ? (
        <ListSection>
          {shown.map((person) => (
            <PersonResultRow
              key={person.userId}
              person={person}
              self={runtime?.userId}
              navigation="replace"
            />
          ))}
        </ListSection>
      ) : (
        !searching &&
        searchable(query) && (
          <EmptyState
            icon={SearchIcon}
            title="No one found"
            message="Check the spelling, or ask them for their username. Some people turn off being found by name or email."
          />
        )
      )}
      {!runtime && <Notice message="Chats are starting. One moment…" />}
    </Screen>
  );
}
