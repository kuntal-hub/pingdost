// What this browser knows about each circle member besides the list (CHANGES 2026-12-13): when
// the one-to-one chat last moved and how many groups this user shares with them. Nothing leaves
// the browser.
import { useEffect, useMemo, useState } from 'react';

import { useConversations } from '@/chat/hooks';
import { useChatClient } from '@/chat/store';
import { useSession } from '@/session/session';
import { memberFacts, type FactGroup, type MemberFacts } from '@pingdost/chat-core';

export function useMemberFacts(): ReadonlyMap<string, MemberFacts> {
  const { entries } = useConversations();
  const client = useChatClient();
  const self = useSession((state) => state.device?.userId ?? '');
  const [groups, setGroups] = useState<FactGroup[]>([]);

  const conversations = useMemo(() => entries.map((entry) => entry.conversation), [entries]);
  const groupIds = useMemo(
    () =>
      conversations
        .filter((conversation) => conversation.kind === 'group')
        .map((conversation) => conversation.conversationId)
        .join(','),
    [conversations],
  );

  useEffect(() => {
    if (!client || groupIds === '') {
      setGroups([]);
      return;
    }
    let current = true;
    void Promise.all(groupIds.split(',').map((id) => client.getGroup(id))).then(
      (records) => {
        if (current) setGroups(records.filter((record) => record !== undefined));
      },
      () => undefined,
    );
    return () => {
      current = false;
    };
  }, [client, groupIds]);

  return useMemo(() => memberFacts(conversations, groups, self), [conversations, groups, self]);
}
