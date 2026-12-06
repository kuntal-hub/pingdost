// Starred messages (CHANGES 2026-12-06): every chat's (the chat list's Starred tab) or one chat's
// (the chat's menu). A click opens the chat at the message; the star at the end removes it.
import { File, Image, Mic, Star, Video, type LucideIcon } from 'lucide-react';
import { useEffect, useState } from 'react';

import { contactName, useContact } from '@/chat/contacts';
import { useNames, type ChatListEntry } from '@/chat/hooks';
import { dropStars, setStarred, useStarred } from '@/chat/starred';
import { useChatClient } from '@/chat/store';
import { Avatar } from '@/components/avatar';
import { EmptyState } from '@/components/ui/controls';
import {
  attachmentType,
  previewText,
  staleStars,
  starredList,
  type AttachmentKind,
} from '@pingdost/chat-core';
import type { MessageRecord } from '@pingdost/message-engine';

import { groupName, groupPictureUri, listTime } from './format';

const ATTACHMENT_ICONS: Record<AttachmentKind, LucideIcon> = {
  image: Image,
  video: Video,
  audio: Mic,
  file: File,
};

function Row({
  message,
  entry,
  showChat,
  onOpen,
}: {
  message: MessageRecord;
  entry: ChatListEntry | undefined;
  showChat: boolean;
  onOpen: (message: MessageRecord) => void;
}) {
  const names = useNames();
  const isGroup = entry?.conversation.kind === 'group';
  const peer = useContact(
    entry?.conversation.kind === 'direct' ? entry.conversation.peerUserId : undefined,
  );
  const chat = isGroup ? groupName(entry.group) : contactName(peer);
  const from =
    message.direction === 'out'
      ? 'You'
      : isGroup || !showChat
        ? names.name(message.senderUserId)
        : chat;
  const text = previewText(message, names);
  const AttachmentIcon =
    message.kind === 'attachment' ? ATTACHMENT_ICONS[attachmentType(message).kind] : undefined;
  const line = showChat && (isGroup || message.direction === 'out') ? `${from}: ${text}` : text;
  return (
    <li className="group relative">
      <button
        type="button"
        onClick={() => onOpen(message)}
        className="pd-row flex w-full cursor-pointer items-center gap-3 rounded-xl px-2 py-2 pr-12 text-left transition-colors duration-150 hover:bg-raised"
      >
        {showChat && (
          <Avatar
            name={chat}
            url={isGroup ? groupPictureUri(entry.group?.avatar) : peer?.avatarUrl}
            size={44}
          />
        )}
        <span className="min-w-0 flex-1">
          <span className="flex items-center gap-2">
            <span className="truncate font-bold">{showChat ? chat : from}</span>
            <span className="ml-auto shrink-0 text-xs text-muted">{listTime(message.sortAt)}</span>
          </span>
          <span className="flex items-center gap-1">
            {AttachmentIcon && (
              <AttachmentIcon aria-hidden size={14} className="shrink-0 text-muted" />
            )}
            <span className="line-clamp-2 text-sm text-muted">{line}</span>
          </span>
        </span>
      </button>
      <button
        type="button"
        aria-label="Remove the star"
        title="Remove the star"
        onClick={() => setStarred([message], false)}
        className="pd-press absolute top-1/2 right-1 -translate-y-1/2 cursor-pointer rounded-full p-2 text-accent hover:bg-border"
      >
        <Star aria-hidden size={18} className="fill-current" />
      </button>
    </li>
  );
}

/**
 * The starred messages, newest first: one chat's (`conversationId`) or every chat's, with each
 * chat's name from `entries`.
 */
export function StarredList({
  conversationId,
  entries = [],
  onOpen,
}: {
  conversationId?: string;
  entries?: readonly ChatListEntry[];
  onOpen: (message: MessageRecord) => void;
}) {
  const client = useChatClient();
  const stars = useStarred(conversationId);
  const [messages, setMessages] = useState<MessageRecord[]>();
  // Read again when chats change: a starred message may have been edited or deleted.
  const [round, setRound] = useState(0);
  useEffect(() => client?.onListChanged(() => setRound((n) => n + 1)), [client]);

  useEffect(() => {
    if (!client) return;
    let live = true;
    void Promise.all(stars.map((e) => client.getMessage(e.messageId))).then(
      (found) => {
        if (!live) return;
        const stale = staleStars(stars, found);
        if (stale.length > 0) dropStars(stale);
        setMessages(starredList(found));
      },
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, [client, stars, round]);

  if (!messages) return null;
  if (messages.length === 0) {
    return (
      <EmptyState icon={Star} title="No starred messages">
        {conversationId
          ? 'Star a message from its menu to keep it here.'
          : 'Star a message from its menu in any chat to find it here quickly.'}
      </EmptyState>
    );
  }
  const byId = new Map(entries.map((e) => [e.conversation.conversationId, e]));
  return (
    <ul aria-label="Starred messages" className="flex flex-col">
      {messages.map((message) => (
        <Row
          key={message.messageId}
          message={message}
          entry={byId.get(message.conversationId)}
          showChat={!conversationId}
          onOpen={onOpen}
        />
      ))}
    </ul>
  );
}
