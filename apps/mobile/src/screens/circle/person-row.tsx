// One person in the Circle tab's lists: picture, name, @username and a detail, with room for
// actions on the right. Tapping it (when it can) opens their contact info.
import type { ReactNode } from 'react';
import { View } from 'react-native';

import { Avatar } from '@/components/avatar';
import { Tap } from '@/components/tap';
import { Text } from '@/components/text';
import { personName } from '@/engine/circle-logic';
import type { CirclePerson } from '@pingdost/shared-types';

export function PersonRow({
  person,
  detail,
  onPress,
  children,
}: {
  person: CirclePerson;
  detail?: string;
  onPress?: () => void;
  children?: ReactNode;
}) {
  const name = personName(person);
  const handle = person.displayName && person.username ? `@${person.username}` : undefined;
  const body = (
    <View className="flex-row items-center gap-3 px-4 py-3">
      <Avatar url={person.avatarUrl} name={name} size={44} />
      <View className="flex-1">
        <Text numberOfLines={1} className="text-base font-semibold text-foreground">
          {name}
        </Text>
        {(handle ?? detail) && (
          <Text numberOfLines={1} className="text-muted">
            {[handle, detail].filter(Boolean).join(' · ')}
          </Text>
        )}
      </View>
      {children}
    </View>
  );
  if (!onPress) return body;
  return (
    <Tap
      accessibilityLabel={`${name}${handle ? `, ${handle}` : ''}. Contact info`}
      scaleTo={0.99}
      onPress={onPress}
      className="active:bg-raised"
    >
      {body}
    </Tap>
  );
}
