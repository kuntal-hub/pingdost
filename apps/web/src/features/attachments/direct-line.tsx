// A direct file's status line and its buttons (ADR 0056, Phase 51), in the bubble and on the
// Transfers page: the shared wording, a progress bar, and Download, Pause, Resume, Cancel,
// Retry, Stop sharing, Allow access and Save. Save and Allow access run in this tab (they need
// the click); everything else is a call to the leader tab.
import {
  Download,
  KeyRound,
  Pause,
  Play,
  RotateCw,
  Save,
  Square,
  X,
  type LucideIcon,
} from 'lucide-react';
import { useEffect, useState } from 'react';
import { create } from 'zustand';

import type { ChatClient } from '@/chat/client';
import { useChatClient } from '@/chat/store';
import { cryptoProvider } from '@/crypto/provider';
import { askReadPermission } from '@/direct/fs-access';
import { fileHandles } from '@/direct/handles';
import type { DirectSnapshot } from '@/direct/runtime';
import { saveBigFile } from '@/direct/save';
import { bigStore } from '@/direct/stores';
import type { DirectAction, DirectStatus } from '@pingdost/chat-core';
import { attachmentDecryptInput, type AttachmentInfo } from '@pingdost/message-engine';

const useStore = create<{ snapshot: DirectSnapshot }>()(() => ({
  snapshot: { down: [], up: [] },
}));
let bound: { client: ChatClient; off: () => void } | undefined;

function bind(client: ChatClient): void {
  if (bound?.client === client) return;
  bound?.off();
  const off = client.onDirect((snapshot) => useStore.setState({ snapshot }));
  bound = { client, off };
  void client.directSnapshot().then(
    (snapshot) => useStore.setState({ snapshot }),
    () => undefined,
  );
}

/** The leader's direct-file state, kept current in this tab. */
export function useDirect(): DirectSnapshot {
  const client = useChatClient();
  useEffect(() => {
    if (client) bind(client);
  }, [client]);
  return useStore((state) => state.snapshot);
}

const ACTIONS: Record<DirectAction, { label: string; icon: LucideIcon }> = {
  download: { label: 'Download', icon: Download },
  pause: { label: 'Pause', icon: Pause },
  resume: { label: 'Resume', icon: Play },
  cancel: { label: 'Cancel', icon: X },
  retry: { label: 'Retry', icon: RotateCw },
  stop_sharing: { label: 'Stop sharing', icon: Square },
  allow_access: { label: 'Allow access', icon: KeyRound },
  save: { label: 'Save', icon: Save },
};

export interface DirectTarget {
  messageId: string;
  info: AttachmentInfo;
  /** The name to save under. */
  name: string;
}

/** Runs one of the line's actions. */
export async function runDirectAction(
  client: ChatClient,
  action: DirectAction,
  target: DirectTarget,
): Promise<void> {
  const id = target.info.attachmentId;
  switch (action) {
    case 'download':
    case 'resume':
    case 'retry':
      // Not awaited: the call lasts the whole download, and the line's Pause and Cancel must
      // work meanwhile. How it goes (or fails) shows in the line itself.
      void client.downloadAttachment(target.messageId).catch(() => undefined);
      return;
    case 'pause':
      await client.pauseDirect(id);
      return;
    case 'cancel':
      await client.cancelDirect(id);
      return;
    case 'stop_sharing':
      await client.stopSharing(id);
      return;
    case 'allow_access': {
      const handle = await fileHandles.get(id);
      if (handle && (await askReadPermission(handle))) await client.allowAccess(id);
      return;
    }
    case 'save':
      await saveBigFile(id, attachmentDecryptInput(target.info), target.name, {
        provider: await cryptoProvider(),
        store: bigStore(),
      });
      return;
  }
}

export function DirectLine({ status, target }: { status: DirectStatus; target: DirectTarget }) {
  const client = useChatClient();
  const [busy, setBusy] = useState<DirectAction>();
  const [error, setError] = useState<string>();
  if (!status.text && status.actions.length === 0) return null;
  const run = (action: DirectAction) => {
    if (!client) return;
    setBusy(action);
    setError(undefined);
    runDirectAction(client, action, target)
      .catch((e: unknown) =>
        setError(
          action === 'save'
            ? "The file couldn't be saved. Try again."
            : e instanceof Error
              ? e.message
              : 'That did not work. Try again.',
        ),
      )
      .finally(() => setBusy(undefined));
  };
  return (
    <span className="mt-1 block text-xs" role="status">
      {status.text && <span className="block opacity-80">{status.text}</span>}
      {status.progress !== undefined && (
        <progress
          className="mt-1 block h-1.5 w-full accent-accent"
          max={1}
          value={status.progress}
          aria-hidden
        />
      )}
      {status.actions.length > 0 && (
        <span className="mt-1 flex flex-wrap gap-2">
          {status.actions.map((action) => {
            const { label, icon: Icon } = ACTIONS[action];
            return (
              <button
                key={action}
                type="button"
                className="pd-press inline-flex cursor-pointer items-center gap-1 rounded-full bg-black/10 px-2 py-1 font-semibold hover:bg-black/20 disabled:opacity-50"
                disabled={busy !== undefined}
                onClick={() => run(action)}
              >
                <Icon aria-hidden size={12} />
                {busy === action && action === 'save' ? 'Saving…' : label}
              </button>
            );
          })}
        </span>
      )}
      {error && (
        <span className="mt-1 block text-danger" role="alert">
          {error}
        </span>
      )}
    </span>
  );
}
