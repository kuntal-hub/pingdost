// What this phone knows about each circle member besides the list (CHANGES 2026-12-13): when
// the one-to-one chat last moved and how many groups this user shares with them. Read from the
// in-memory chat list and the local group records; nothing leaves the phone.
import { useEffect, useMemo, useState } from 'react';

import { useChatData } from '@/engine/chat-store';
import { useChatStore } from '@/engine/runtime';
import { memberFacts, type FactGroup, type MemberFacts } from '@pingdost/chat-core';

export function useMemberFacts(): ReadonlyMap<string, MemberFacts> {
  const entries = useChatData((state) => state.entries);
  const runtime = useChatStore((state) => state.runtime);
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

  // Group records are read once per change of the group list, never while rendering.
  useEffect(() => {
    if (!runtime || groupIds === '') {
      setGroups([]);
      return;
    }
    let current = true;
    void Promise.all(groupIds.split(',').map((id) => runtime.engine.getGroup(id))).then(
      (records) => {
        if (current) setGroups(records.filter((record) => record !== undefined));
      },
      () => undefined,
    );
    return () => {
      current = false;
    };
  }, [runtime, groupIds]);

  return useMemo(
    () => memberFacts(conversations, groups, runtime?.userId ?? ''),
    [conversations, groups, runtime],
  );
}
