// The Circle tab's Members (CHANGES 2026-12-13): everyone in the circle, filtered and sorted on
// the phone. Each row messages them; its ⋯ menu opens their profile, calls, removes or blocks.
import { router } from 'expo-router';
import { memo, useMemo, useState } from 'react';
import { Alert, FlatList, ScrollView, View } from 'react-native';

import { dial } from '@/calls/runtime';
import { ActionSheet, type SheetAction } from '@/components/action-sheet';
import { Button } from '@/components/button';
import { Chip } from '@/components/controls';
import { EmptyState } from '@/components/feedback';
import { useTabBarInset } from '@/components/floating-tab-bar';
import {
  BanIcon,
  CheckIcon,
  ChevronDownIcon,
  EllipsisVerticalIcon,
  Icon,
  PhoneIcon,
  UserPlusIcon,
  UserRoundIcon,
  UsersRoundIcon,
  XIcon,
} from '@/components/icon';
import { IconButton } from '@/components/icon-button';
import { Text } from '@/components/text';
import { useBlocks } from '@/engine/blocks';
import { useCircle } from '@/engine/circle';
import { personName } from '@/engine/circle-logic';
import {
  CIRCLE_FILTERS,
  CIRCLE_SORTS,
  filterCircleMembers,
  sortCircleMembers,
  type CircleFilter,
  type CircleSort,
} from '@pingdost/chat-core';
import type { CircleMember } from '@pingdost/shared-types';

import { useCircleChange } from './circle-action';
import { useMemberFacts } from './member-facts';
import { openChatWith } from './people-search';
import { PersonRow } from './person-row';

function openProfile(userId: string) {
  router.push({ pathname: '/contact/[userId]', params: { userId } });
}

const MemberRow = memo(function MemberRow({
  person,
  onMenu,
}: {
  person: CircleMember;
  onMenu: (person: CircleMember) => void;
}) {
  const [opening, setOpening] = useState(false);
  const name = personName(person);
  return (
    <PersonRow person={person} onPress={() => openProfile(person.userId)}>
      <Button
        label="Message"
        variant="secondary"
        loading={opening}
        accessibilityHint={`Opens your chat with ${name}`}
        onPress={() => {
          setOpening(true);
          openChatWith(person).then(
            () => setOpening(false),
            () => setOpening(false),
          );
        }}
      />
      <IconButton
        icon={EllipsisVerticalIcon}
        label={`More for ${name}`}
        size={40}
        onPress={() => onMenu(person)}
      />
    </PersonRow>
  );
});

export function MembersSection({ onInvite }: { onInvite: () => void }) {
  const members = useCircle((state) => state.members);
  const facts = useMemberFacts();
  const tabInset = useTabBarInset();
  const [, run] = useCircleChange();
  const [now] = useState(Date.now);
  const [filter, setFilter] = useState<CircleFilter>('all');
  const [sort, setSort] = useState<CircleSort>('name');
  const [sorting, setSorting] = useState(false);
  const [menu, setMenu] = useState<CircleMember | null>(null);

  const counts = useMemo(
    () =>
      new Map(
        CIRCLE_FILTERS.map(({ id }) => [id, filterCircleMembers(members, id, facts, now).length]),
      ),
    [members, facts, now],
  );
  const shown = useMemo(
    () => sortCircleMembers(filterCircleMembers(members, filter, facts, now), sort, facts),
    [members, filter, sort, facts, now],
  );

  const menuActions: SheetAction[] = menu
    ? (() => {
        const person = menu;
        const name = personName(person);
        return [
          { label: 'Profile', icon: UserRoundIcon, onPress: () => openProfile(person.userId) },
          {
            label: 'Voice call',
            icon: PhoneIcon,
            onPress: () =>
              void dial(person.userId, false).then((started) => {
                if (started) router.push('/call');
              }),
          },
          {
            label: 'Remove from circle',
            icon: XIcon,
            destructive: true,
            onPress: () =>
              Alert.alert(
                `Remove ${name}?`,
                'You can no longer message or call each other. They are not told, but they will see that you are no longer in their circle.',
                [
                  { text: 'Cancel', style: 'cancel' },
                  {
                    text: 'Remove',
                    style: 'destructive',
                    onPress: () =>
                      run('Could not remove', () => useCircle.getState().remove(person.userId)),
                  },
                ],
              ),
          },
          {
            label: `Block ${name}`,
            icon: BanIcon,
            destructive: true,
            onPress: () =>
              Alert.alert(
                `Block ${name}?`,
                'They are not told. They leave your circle and can no longer message or call you.',
                [
                  { text: 'Cancel', style: 'cancel' },
                  {
                    text: 'Block',
                    style: 'destructive',
                    onPress: () =>
                      run('Could not block', async () => {
                        await useBlocks.getState().block(person.userId);
                        await useCircle.getState().load();
                      }),
                  },
                ],
              ),
          },
        ];
      })()
    : [];

  const sortLabel = CIRCLE_SORTS.find((option) => option.id === sort)?.label ?? '';

  if (members.length === 0) {
    return (
      <EmptyState
        icon={UsersRoundIcon}
        title="Your circle is empty"
        message="Find people by their name, username or email and ask them to join. Once they accept, you can message and call each other."
      >
        <Button label="Invite people" icon={UserPlusIcon} onPress={onInvite} />
      </EmptyState>
    );
  }

  return (
    <>
      <FlatList
        className="flex-1"
        data={shown}
        keyExtractor={(person) => person.userId}
        renderItem={({ item }) => <MemberRow person={item} onMenu={setMenu} />}
        contentContainerStyle={{ paddingBottom: tabInset }}
        keyboardShouldPersistTaps="handled"
        ListHeaderComponent={
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerClassName="gap-2 px-4 py-2"
            accessibilityRole="radiogroup"
            accessibilityLabel="Show"
          >
            {CIRCLE_FILTERS.map((option) => (
              <Chip
                key={option.id}
                label={option.label}
                count={counts.get(option.id)}
                selected={filter === option.id}
                onPress={() => setFilter(option.id)}
              />
            ))}
            <Chip
              label={`Sort: ${sortLabel}`}
              icon={<Icon icon={ChevronDownIcon} size={16} color="muted" />}
              onPress={() => setSorting(true)}
            />
          </ScrollView>
        }
        ListEmptyComponent={
          <View className="px-5 py-8">
            <Text className="text-center text-muted">No one in your circle fits this filter.</Text>
          </View>
        }
      />
      <ActionSheet
        visible={sorting}
        onClose={() => setSorting(false)}
        title="Sort by"
        actions={CIRCLE_SORTS.map((option) => ({
          label: option.label,
          ...(option.id === sort ? { icon: CheckIcon } : {}),
          onPress: () => setSort(option.id),
        }))}
      />
      <ActionSheet
        visible={menu !== null}
        onClose={() => setMenu(null)}
        title={menu ? personName(menu) : undefined}
        actions={menuActions}
      />
    </>
  );
}
