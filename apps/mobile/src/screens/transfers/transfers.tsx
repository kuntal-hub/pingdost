// Transfers (ADR 0056): every direct file in one place, like a file-sharing app's queue. Files
// coming to this phone (downloading, waiting, failed, received) and files this phone shares
// (how many devices have them, pulls running now, Stop sharing). Each row opens its chat.
import { router, useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { Pressable, View } from 'react-native';

import { maybeAttachmentContext } from '@/attachments/context';
import type { AttachmentRow } from '@/attachments/repo';
import { transferStatus } from '@/attachments/status';
import { useTransferStore } from '@/attachments/transfers';
import { displayName } from '@/attachments/view';
import { EmptyState } from '@/components/feedback';
import { DownloadIcon, Icon, SendIcon } from '@/components/icon';
import { ListSection } from '@/components/list-row';
import { Screen } from '@/components/screen';
import { Text } from '@/components/text';
import { useDirectLive } from '@/direct/hooks';
import { useDirectStore } from '@/direct/runtime';
import { useSaves } from '@/direct/save';
import { Controls, ProgressBar } from '@/screens/chats/attachment-bubble';
import { formatSize } from '@pingdost/attachments';
import type { AttachmentInfo } from '@pingdost/message-engine';

interface Item {
  row: AttachmentRow;
  info: AttachmentInfo;
}

/** Direct files with their manifests, reloaded when any of them changes. */
function useItems(): Item[] | undefined {
  const revisions = useTransferStore((state) => state.revisions);
  const offers = useDirectStore((state) => state.offersRevision);
  const [focus, setFocus] = useState(0);
  const [items, setItems] = useState<Item[]>();
  useFocusEffect(useCallback(() => setFocus((n) => n + 1), []));
  useEffect(() => {
    const context = maybeAttachmentContext();
    if (!context) return;
    let alive = true;
    void (async () => {
      const next: Item[] = [];
      for (const row of await context.repo.directFiles()) {
        const message = await context.engine.getMessage(row.messageId);
        const info = message?.kind === 'attachment' ? message.attachment : null;
        if (info?.attachmentId === row.attachmentId) next.push({ row, info });
      }
      if (alive) setItems(next);
    })().catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [revisions, offers, focus]);
  return items;
}

function TransferItem({ row, info }: Item) {
  const live = useDirectLive(row);
  const progress = useTransferStore((state) => state.progress[row.attachmentId]);
  const saving = useSaves((state) => state.saving[row.attachmentId]);
  const status = transferStatus(row, progress, info.plaintextSize, undefined, live);
  const text =
    saving !== undefined
      ? `Saving to ${saving.to === 'folder' ? 'the PingDost folder' : 'Downloads'} ${Math.floor(saving.fraction * 100)}%`
      : status.text;
  const bar = saving?.fraction ?? status.progress;
  const up = row.direction === 'up';
  return (
    <View className="gap-2 px-4 py-3">
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${displayName(info)}, ${formatSize(info.plaintextSize)}. Open the chat`}
        onPress={() =>
          router.push({
            pathname: '/chat/[conversationId]',
            params: { conversationId: row.conversationId },
          })
        }
        className="flex-row items-center gap-3 active:opacity-70"
      >
        <View className="h-[38px] w-[38px] items-center justify-center rounded-md bg-accent/15">
          <Icon icon={up ? SendIcon : DownloadIcon} size={20} color="accent" />
        </View>
        <View className="flex-1 gap-1">
          <Text numberOfLines={1} className="text-base font-semibold text-foreground">
            {displayName(info)}
          </Text>
          <Text numberOfLines={2} className="text-muted">
            {[formatSize(info.plaintextSize), text || (up ? 'Sent' : 'Received')].join(' · ')}
          </Text>
        </View>
      </Pressable>
      {bar !== undefined && <ProgressBar value={bar} outgoing={false} />}
      {saving === undefined && (
        <Controls row={row} info={info} actions={status.actions} outgoing={false} />
      )}
    </View>
  );
}

export function TransfersScreen() {
  const items = useItems();
  if (items === undefined) return <Screen>{null}</Screen>;
  const receiving = items.filter((i) => i.row.direction === 'down');
  const sent = items.filter((i) => i.row.direction === 'up');
  if (items.length === 0) {
    return (
      <Screen>
        <EmptyState
          icon={SendIcon}
          title="No direct files yet"
          message="Files of 100 MB or more, and files sent while both of you are online, go straight from phone to phone. They show up here."
        />
      </Screen>
    );
  }
  return (
    <Screen>
      {receiving.length > 0 && (
        <ListSection title="Coming to this phone">
          {receiving.map((item) => (
            <TransferItem key={item.row.attachmentId} {...item} />
          ))}
        </ListSection>
      )}
      {sent.length > 0 && (
        <ListSection title="Shared from this phone">
          {sent.map((item) => (
            <TransferItem key={item.row.attachmentId} {...item} />
          ))}
        </ListSection>
      )}
    </Screen>
  );
}
