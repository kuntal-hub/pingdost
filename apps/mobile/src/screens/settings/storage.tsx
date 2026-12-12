// Settings → Storage (REQ §14.1, §14.3; ADR 0018): what PingDost keeps on this phone, automatic
// downloads, per-chat media, and "Clear temporary files", which removes previews and temporary files
// only and says so. The nearby relay cache (ADR 0025) is listed apart from chats, with its own
// clear action.
import { useFocusEffect, useRouter } from 'expo-router';
import { useCallback, useState } from 'react';
import { Alert, Pressable, View } from 'react-native';

import { useAttachmentPrefs } from '@/attachments/prefs';
import {
  SAVE_KINDS,
  SAVE_SIZE_CHOICES,
  type AutoDownload,
  type SaveKind,
  type SaveToDevice,
} from '@/attachments/rules';
import { clearCache, storageUsage, type StorageUsage } from '@/attachments/storage';
import { Button } from '@/components/button';
import { CheckMark, RadioMark, Toggle } from '@/components/controls';
import { ListRow, ListSection } from '@/components/list-row';
import { Notice } from '@/components/notice';
import { Screen } from '@/components/screen';
import { Text } from '@/components/text';
import { canSaveToFolder } from '@/direct/save';
import { useNames } from '@/engine/groups';
import { useChatRuntime } from '@/engine/hooks';
import { clearRelayCache, useRelay } from '@/nearby/service';
import { formatSize } from '@pingdost/attachments';

const AUTO: { value: AutoDownload; title: string }[] = [
  { value: 'wifi', title: 'On Wi-Fi only' },
  { value: 'always', title: 'On Wi-Fi and mobile data' },
  { value: 'never', title: 'Never (tap each file)' },
];

const KIND_LABELS: Record<SaveKind, string> = {
  photo: 'Photos',
  video: 'Videos',
  pdf: 'PDF documents',
  audio: 'Audio and voice notes',
  other: 'Other files',
};

function setSave(change: Partial<SaveToDevice>): void {
  void useAttachmentPrefs
    .getState()
    .setSaveToDevice(change)
    .catch(() => undefined);
}

/** Chat names for the usage list: the contact, or the group's name. */
function useChatNames(): (conversationId: string) => string {
  const runtime = useChatRuntime();
  const people = useNames();
  const [names, setNames] = useState<Record<string, string>>({});
  useFocusEffect(
    useCallback(() => {
      if (!runtime) return;
      void (async () => {
        const next: Record<string, string> = {};
        for (const conversation of await runtime.engine.listConversations()) {
          next[conversation.conversationId] =
            conversation.kind === 'group'
              ? (await runtime.engine.getGroup(conversation.conversationId))?.name || 'Group'
              : people.name(conversation.peerUserId);
        }
        setNames(next);
      })().catch(() => undefined);
    }, [runtime, people]),
  );
  return (id) => names[id] ?? 'Chat';
}

/** "Delete carried messages" (REQ §14.3): only other people's relayed messages; never chats. */
export function confirmClearRelay(): void {
  Alert.alert(
    'Delete carried messages?',
    'This deletes the encrypted messages this phone carries for others nearby. Your own chats and messages stay.',
    [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Delete',
        style: 'destructive',
        onPress: () => void clearRelayCache().catch(() => undefined),
      },
    ],
  );
}

export function StorageScreen() {
  const router = useRouter();
  const runtime = useChatRuntime();
  const relay = useRelay();
  const prefs = useAttachmentPrefs((state) => state.prefs);
  const save = prefs.saveToDevice;
  const [usage, setUsage] = useState<StorageUsage>();
  const [cleared, setCleared] = useState<string>();
  const [busy, setBusy] = useState(false);
  const chatName = useChatNames();

  const load = useCallback(() => {
    void useAttachmentPrefs
      .getState()
      .load()
      .catch(() => undefined);
    if (!runtime) return;
    void storageUsage()
      .then(setUsage)
      .catch(() => undefined);
  }, [runtime]);
  useFocusEffect(load);

  function confirmClear() {
    const cache = usage ? usage.cacheBytes + usage.thumbnailBytes : 0;
    Alert.alert(
      'Clear temporary files?',
      `Removes previews and temporary files${cache > 0 ? ` (${formatSize(cache)})` : ''}. Your messages and downloaded files stay. Previews you clear can't be downloaded again.`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Clear',
          onPress: () => {
            setBusy(true);
            void clearCache()
              .then((freed) =>
                setCleared(
                  `Freed ${formatSize(freed)}. Your messages and downloaded files were kept.`,
                ),
              )
              .catch(() => setCleared('Could not clear everything. Try again.'))
              .finally(() => {
                setBusy(false);
                load();
              });
          },
        },
      ],
    );
  }

  const total = usage
    ? usage.mediaBytes + usage.thumbnailBytes + usage.cacheBytes + usage.databaseBytes
    : undefined;

  return (
    <Screen>
      <ListSection title="On this phone">
        <ListRow
          title="PingDost uses"
          subtitle={total === undefined ? 'Working it out…' : formatSize(total)}
        />
        <ListRow
          title="Photos, videos and files"
          subtitle={usage ? `${formatSize(usage.mediaBytes)}, kept encrypted` : '…'}
        />
        <ListRow title="Previews" subtitle={usage ? formatSize(usage.thumbnailBytes) : '…'} />
        <ListRow
          title="Temporary files"
          subtitle={usage ? `${formatSize(usage.cacheBytes)} (files being viewed or sent)` : '…'}
        />
        <ListRow
          title="Messages"
          subtitle={usage ? `${formatSize(usage.databaseBytes)}, encrypted database` : '…'}
        />
        {usage && <ListRow title="Free on this phone" subtitle={formatSize(usage.freeBytes)} />}
      </ListSection>

      <ListSection title="Download photos, videos and files">
        {AUTO.map(({ value, title }) => (
          <Pressable
            key={value}
            accessibilityRole="radio"
            accessibilityState={{ selected: prefs.autoDownload === value }}
            accessibilityLabel={title}
            onPress={() =>
              void useAttachmentPrefs
                .getState()
                .setAutoDownload(value)
                .catch(() => undefined)
            }
            className="min-h-[52px] flex-row items-center gap-3 px-4 py-3 active:opacity-70"
          >
            <View
              className={`h-5 w-5 items-center justify-center rounded-full border-2 ${
                prefs.autoDownload === value ? 'border-primary' : 'border-muted'
              }`}
            >
              {prefs.autoDownload === value && (
                <View className="h-2.5 w-2.5 rounded-full bg-primary" />
              )}
            </View>
            <Text className="flex-1 text-base text-foreground">{title}</Text>
          </Pressable>
        ))}
        <Text className="px-4 pb-3 text-muted">
          Previews always download. Files wait on the server only until every device has them, or
          until they expire.
        </Text>
      </ListSection>

      <ListSection title="Save to this phone">
        <ListRow
          title="Save received files automatically"
          subtitle={
            canSaveToFolder()
              ? 'Decrypted copies go to the PingDost folder, where your gallery and file apps can open them. They stay there if you delete the chat or PingDost.'
              : 'Needs the latest app build.'
          }
          onPress={() => setSave({ enabled: !save.enabled })}
          accessory={
            <Toggle
              accessibilityLabel="Save received files automatically"
              value={save.enabled}
              onValueChange={(enabled) => setSave({ enabled })}
            />
          }
        />
        {save.enabled && (
          <>
            <Text className="px-4 pt-2 text-muted">Which files</Text>
            {SAVE_KINDS.map((kind) => {
              const on = save.kinds.includes(kind);
              return (
                <Pressable
                  key={kind}
                  accessibilityRole="checkbox"
                  accessibilityState={{ checked: on }}
                  accessibilityLabel={KIND_LABELS[kind]}
                  onPress={() =>
                    setSave({
                      kinds: on
                        ? save.kinds.filter((k) => k !== kind)
                        : SAVE_KINDS.filter((k) => k === kind || save.kinds.includes(k)),
                    })
                  }
                  className="min-h-[52px] flex-row items-center gap-3 px-4 py-3 active:opacity-70"
                >
                  <CheckMark checked={on} />
                  <Text className="flex-1 text-base text-foreground">{KIND_LABELS[kind]}</Text>
                </Pressable>
              );
            })}
            <Text className="px-4 pt-2 text-muted">Largest file saved by itself</Text>
            {SAVE_SIZE_CHOICES.map((maxBytes) => {
              const title = maxBytes === null ? 'No limit' : `Up to ${formatSize(maxBytes)}`;
              const on = save.maxBytes === maxBytes;
              return (
                <Pressable
                  key={title}
                  accessibilityRole="radio"
                  accessibilityState={{ selected: on }}
                  accessibilityLabel={title}
                  onPress={() => setSave({ maxBytes })}
                  className="min-h-[52px] flex-row items-center gap-3 px-4 py-3 active:opacity-70"
                >
                  <RadioMark checked={on} />
                  <Text className="flex-1 text-base text-foreground">{title}</Text>
                </Pressable>
              );
            })}
            <Text className="px-4 pb-3 text-muted">
              Photos and videos go to Pictures/PingDost, other files to Download/PingDost. Only
              files that arrive from now on are saved, once they have downloaded. Bigger files stay
              in the chat: long-press one and choose Save to Downloads.
            </Text>
          </>
        )}
      </ListSection>

      {usage && usage.chats.length > 0 && (
        <ListSection title="Media by chat">
          {usage.chats.map((chat) => (
            <ListRow
              key={chat.conversationId}
              title={chatName(chat.conversationId)}
              subtitle={`${chat.files} file${chat.files === 1 ? '' : 's'} · ${formatSize(chat.fileBytes)}`}
              onPress={() =>
                router.push({
                  pathname: '/storage-chat',
                  params: {
                    conversationId: chat.conversationId,
                    name: chatName(chat.conversationId),
                  },
                })
              }
            />
          ))}
        </ListSection>
      )}

      <ListSection title="Direct files">
        <ListRow
          title="Transfers"
          subtitle="Files sent straight from phone to phone: progress, retries and what you share"
          onPress={() => router.push('/transfers')}
        />
      </ListSection>

      <ListSection title="Messages carried for others">
        <ListRow
          title={
            relay.mesh.stored.packets === 0
              ? 'Empty'
              : `${relay.mesh.stored.packets} ${relay.mesh.stored.packets === 1 ? 'message' : 'messages'} · ${formatSize(relay.mesh.stored.bytes)}`
          }
          subtitle="Encrypted messages this phone passes on for people nearby, kept apart from your chats. Deleting them never touches your chats."
          onPress={() => router.push('/nearby-relay')}
        />
        <ListRow
          title="Delete carried messages"
          subtitle="Deletes only the messages carried for others. Your chats stay."
          {...(relay.mesh.stored.packets > 0 ? { onPress: confirmClearRelay } : {})}
        />
      </ListSection>

      {cleared && <Notice tone="success" message={cleared} />}
      <Button
        label="Clear temporary files"
        variant="secondary"
        loading={busy}
        disabled={!runtime}
        onPress={confirmClear}
        accessibilityHint="Removes previews and temporary files. Messages and downloaded files stay."
      />
      <Text className="text-muted">
        Clearing temporary files never deletes messages. To delete a chat&apos;s files, open it
        above; to delete a chat, long-press it in Chats.
      </Text>
    </Screen>
  );
}
