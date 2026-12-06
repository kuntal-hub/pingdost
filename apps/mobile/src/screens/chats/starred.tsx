// Starred messages (CHANGES 2026-12-06): every chat's (the chat list's Starred tab) or one chat's
// (`/starred?conversationId=`, from the chat's menu). A tap opens the chat at the message and
// highlights it; the star at the end removes the star.
import { FlashList } from '@shopify/flash-list';
// Not useRouter(): it redraws its user whenever a navigation starts or ends (ADR 0047).
import { router, useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useState, type ReactElement } from 'react';
import { Pressable, View } from 'react-native';

import { Avatar } from '@/components/avatar';
import { EmptyState } from '@/components/feedback';
import { FileIcon, Icon, ImageIcon, MicIcon, StarIcon, VideoIcon } from '@/components/icon';
import { IconButton } from '@/components/icon-button';
import { Text } from '@/components/text';
import { contactName } from '@/engine/contacts';
import { groupPictureUri, useGroup, useNames } from '@/engine/groups';
import { requestJump, useChatRuntime, useContact, useConversationRecord } from '@/engine/hooks';
import { attachmentType, previewText } from '@/engine/labels';
import { dropStars, setStarred, useStarred } from '@/engine/starred';
import { dayLabel, timeLabel } from '@/engine/timeline';
import { staleStars, starredList } from '@pingdost/chat-core';
import type { MessageRecord } from '@pingdost/message-engine';

const ATTACHMENT_ICONS = { image: ImageIcon, video: VideoIcon, audio: MicIcon, file: FileIcon };

function when(ms: number): string {
  const label = dayLabel(ms);
  return label === 'Today' ? timeLabel(ms) : label;
}

/** Calls `effect` on focus; small, so the focus settling redraws only this. */
function OnFocus({ effect }: { effect: () => void }) {
  useFocusEffect(effect);
  return null;
}

function StarredRow({
  message,
  showChat,
  onPress,
}: {
  message: MessageRecord;
  showChat: boolean;
  onPress: () => void;
}) {
  const names = useNames();
  const conversation = useConversationRecord(message.conversationId);
  const isGroup = conversation?.kind === 'group';
  const contact = useContact(isGroup ? undefined : conversation?.peerUserId);
  const group = useGroup(isGroup ? message.conversationId : undefined);
  const chat = isGroup ? group?.name || 'Group' : contactName(contact);
  const from =
    message.direction === 'out'
      ? 'You'
      : isGroup
        ? names.name(message.senderUserId)
        : contactName(contact);
  const text = previewText(message, names);
  const attachmentIcon =
    message.kind === 'attachment' ? ATTACHMENT_ICONS[attachmentType(message).kind] : undefined;
  const title = showChat ? chat : from;
  const line = showChat && (isGroup || message.direction === 'out') ? `${from}: ${text}` : text;
  return (
    <View className="mx-3 flex-row items-center gap-2">
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${showChat ? `${chat}. ` : ''}${from}: ${text}. ${when(message.sortAt)}`}
        accessibilityHint="Opens the chat at this message"
        onPress={onPress}
        className="flex-1 flex-row items-center gap-3 rounded-xl px-2 py-3 active:bg-raised"
      >
        {showChat && (
          <Avatar
            url={isGroup ? groupPictureUri(group?.avatar) : contact?.avatarUrl}
            name={chat}
            size={44}
          />
        )}
        <View className="flex-1 gap-1">
          <View className="flex-row items-center gap-2">
            <Text numberOfLines={1} className="flex-1 font-bold text-foreground">
              {title}
            </Text>
            <Text className="text-xs text-muted">{when(message.sortAt)}</Text>
          </View>
          <View className="flex-row items-center gap-1">
            {attachmentIcon && <Icon icon={attachmentIcon} size={14} color="muted" />}
            <Text numberOfLines={2} className="flex-1 text-muted">
              {line}
            </Text>
          </View>
        </View>
      </Pressable>
      <IconButton
        icon={StarIcon}
        filled
        label="Remove the star"
        size={40}
        feedback="selection"
        onPress={() => setStarred([message], false)}
      />
    </View>
  );
}

/**
 * The starred messages, newest first. `conversationId`: one chat's, shown over that chat (a tap
 * goes back to it and jumps); without it, every chat's (a tap opens the chat).
 */
export function StarredMessages({
  conversationId,
  header,
  bottomInset = 0,
}: {
  conversationId?: string | undefined;
  header?: ReactElement | null;
  bottomInset?: number;
}) {
  const runtime = useChatRuntime();
  const entries = useStarred(conversationId);
  const [messages, setMessages] = useState<MessageRecord[]>();
  // Read again on focus: a starred message may have been edited or deleted meanwhile.
  const [round, setRound] = useState(0);
  const refresh = useCallback(() => setRound((n) => n + 1), []);

  useEffect(() => {
    if (!runtime) return;
    let live = true;
    void Promise.all(entries.map((e) => runtime.engine.getMessage(e.messageId))).then(
      (found) => {
        if (!live) return;
        const stale = staleStars(entries, found);
        if (stale.length > 0) dropStars(stale);
        setMessages(starredList(found));
      },
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, [runtime, entries, round]);

  function open(message: MessageRecord) {
    if (conversationId) {
      // Over the chat itself: back to it, and it jumps on focus.
      requestJump(conversationId, message.messageId);
      router.back();
      return;
    }
    router.push({
      pathname: '/chat/[conversationId]',
      params: { conversationId: message.conversationId, messageId: message.messageId },
    });
  }

  return (
    <>
      <OnFocus effect={refresh} />
      <FlashList
        data={messages ?? []}
        keyExtractor={(message) => message.messageId}
        renderItem={({ item }) => (
          <StarredRow message={item} showChat={!conversationId} onPress={() => open(item)} />
        )}
        ListHeaderComponent={header ?? null}
        ListEmptyComponent={
          messages ? (
            <EmptyState
              icon={StarIcon}
              title="No starred messages"
              message={
                conversationId
                  ? 'Long press a message in this chat and tap the star to keep it here.'
                  : 'Long press a message in any chat and tap the star to find it here quickly.'
              }
            />
          ) : null
        }
        contentContainerStyle={{ paddingBottom: bottomInset }}
      />
    </>
  );
}
