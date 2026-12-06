import { useLocalSearchParams } from 'expo-router';
import { View } from 'react-native';

import { StarredMessages } from '@/screens/chats/starred';

export default function StarredRoute() {
  // `conversationId`: one chat's starred messages (from the chat's menu); without it, every chat's.
  const { conversationId } = useLocalSearchParams<{ conversationId?: string }>();
  return (
    <View className="flex-1 bg-background">
      <StarredMessages conversationId={conversationId} />
    </View>
  );
}
