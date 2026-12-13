// The Circle tab (CHANGES 2026-12-13; Phase 37, ADR 0041): everyone in this user's circle and
// the way in for new people. One search field looks in the circle (on the phone), among
// everyone else (PingDost's people search) or both; without a search, Members, Requests and
// Activity. The gear opens Circle settings.
import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useRef, useState, type ComponentRef } from 'react';
import type { TextInput as NativeTextInput } from 'react-native';
import { ActivityIndicator, FlatList, View } from 'react-native';

import { Button } from '@/components/button';
import { Segmented } from '@/components/controls';
import { EmptyState } from '@/components/feedback';
import { useTabBarInset } from '@/components/floating-tab-bar';
import { Icon, SearchIcon, SettingsIcon, XIcon } from '@/components/icon';
import { IconButton } from '@/components/icon-button';
import { Notice } from '@/components/notice';
import { TabHeader } from '@/components/screen';
import { Text, TextInput } from '@/components/text';
import { useCircle, useIncomingCount } from '@/engine/circle';
import { useCircleActivity, useUnseenActivity } from '@/engine/circle-activity';
import { useChatRuntime } from '@/engine/hooks';
import { useReach } from '@/engine/reach';
import { usePalette } from '@/theme/theme-root';
import {
  CIRCLE_SECTIONS,
  SCOPE_OFFLINE_NOTE,
  scopeNeedsServer,
  searchable,
  SEARCH_SCOPES,
  type CircleSection,
  type SearchScope,
} from '@pingdost/chat-core';

import { ActivitySection } from './activity';
import { MembersSection } from './members';
import { PersonResultRow, usePeopleSearch } from './people-search';
import { RequestsSection } from './requests';

function sectionOf(params: { section?: string; tab?: string }): CircleSection | undefined {
  const named = CIRCLE_SECTIONS.find((option) => option.id === params.section);
  if (named) return named.id;
  // The old Circle screen's link from the chat list's Requests row and notifications.
  if (params.tab === 'requests') return 'requests';
  return undefined;
}

function SearchResults({ query, scope }: { query: string; scope: SearchScope }) {
  const runtime = useChatRuntime();
  const palette = usePalette();
  const reach = useReach();
  const tabInset = useTabBarInset();
  const { results, searching, error } = usePeopleSearch(query, scope);
  const needsServer = scopeNeedsServer(scope, query);
  const offline = needsServer && reach === 'offline';
  return (
    <FlatList
      className="flex-1"
      data={results}
      keyExtractor={(person) => person.userId}
      keyboardShouldPersistTaps="handled"
      contentContainerStyle={{ paddingBottom: tabInset }}
      renderItem={({ item }) => <PersonResultRow person={item} self={runtime?.userId} />}
      ListHeaderComponent={
        <View className="gap-2 px-4">
          {searching && <ActivityIndicator color={palette.accent} />}
          {offline && <Notice message={SCOPE_OFFLINE_NOTE} />}
          {!offline && error && <Notice tone="error" message={error} />}
          {scope !== 'circle' && !searchable(query) && (
            <Text className="text-muted">
              Type at least 2 letters of a name or username, or someone's whole email address.
            </Text>
          )}
        </View>
      }
      ListEmptyComponent={
        searching ? undefined : scope === 'circle' || searchable(query) ? (
          <EmptyState
            icon={SearchIcon}
            title="No one found"
            message={
              scope === 'circle'
                ? 'No one in your circle has that name or username.'
                : 'Check the spelling, or ask them for their username. Some people turn off being found by name or email.'
            }
          />
        ) : undefined
      }
    />
  );
}

export function CircleTabScreen() {
  const params = useLocalSearchParams<{ section?: string; tab?: string }>();
  const incoming = useIncomingCount();
  const unseen = useUnseenActivity();
  const [section, setSection] = useState<CircleSection>(() => sectionOf(params) ?? 'members');
  const [query, setQuery] = useState('');
  const [scope, setScope] = useState<SearchScope>('both');
  const input = useRef<ComponentRef<typeof NativeTextInput>>(null);

  // A link to /circle?tab=requests (or ?section=…) while the tab is already open. The param is
  // cleared once applied, so the same link opens that section again after the user moved on.
  const linked = sectionOf(params);
  useEffect(() => {
    if (!linked) return;
    setSection(linked);
    router.setParams({ section: undefined, tab: undefined });
  }, [linked]);

  useEffect(() => {
    void useCircle
      .getState()
      .load()
      .catch(() => undefined);
    void useCircleActivity.getState().load();
  }, []);

  const invite = () => {
    setScope('others');
    input.current?.focus();
  };

  const sections = CIRCLE_SECTIONS.map((option) => ({
    id: option.id,
    label:
      option.id === 'requests' && incoming > 0
        ? `${option.label} · ${incoming}`
        : option.id === 'activity' && unseen > 0
          ? `${option.label} · ${unseen}`
          : option.label,
  }));

  return (
    <View className="flex-1 bg-background">
      <TabHeader title="Circle">
        <IconButton
          icon={SettingsIcon}
          label="Circle settings"
          onPress={() => router.push('/circle-settings')}
        />
      </TabHeader>
      <View className="gap-3 px-4 pb-2">
        <View className="h-[52px] flex-row items-center gap-2 rounded-xl bg-surface px-4">
          <Icon icon={SearchIcon} size={20} color="muted" />
          <TextInput
            ref={input}
            accessibilityLabel={
              scope === 'circle' ? 'Search your circle' : 'Find people by name, username or email'
            }
            placeholder={scope === 'circle' ? 'Search your circle' : 'Name, @username or email'}
            value={query}
            onChangeText={setQuery}
            autoCapitalize="none"
            autoCorrect={false}
            autoComplete="off"
            returnKeyType="search"
            className="flex-1 text-base text-foreground"
          />
          {query !== '' && (
            <IconButton icon={XIcon} label="Clear search" size={36} onPress={() => setQuery('')} />
          )}
        </View>
        {query.trim() !== '' || scope === 'others' ? (
          <Segmented
            accessibilityLabel="Search in"
            value={scope}
            onChange={setScope}
            options={SEARCH_SCOPES}
          />
        ) : (
          <Segmented
            accessibilityLabel="Members, requests or activity"
            value={section}
            onChange={setSection}
            options={sections}
          />
        )}
      </View>
      {query.trim() !== '' ? (
        <SearchResults query={query} scope={scope} />
      ) : scope === 'others' ? (
        <View className="px-5 pt-2">
          <Text className="text-muted">
            Type the start of someone's name or username, or their whole email address, then tap
            Add. Once they accept, you can message and call each other.
          </Text>
          <View className="items-start pt-2">
            <Button label="Back to your circle" variant="ghost" onPress={() => setScope('both')} />
          </View>
        </View>
      ) : section === 'members' ? (
        <MembersSection onInvite={invite} />
      ) : section === 'requests' ? (
        <RequestsSection onInvite={invite} />
      ) : (
        <ActivitySection onShowRequests={() => setSection('requests')} />
      )}
    </View>
  );
}
