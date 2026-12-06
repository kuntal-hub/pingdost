// Transfers (ADR 0056, Phase 51): direct files coming to this browser and those it shares, with
// speed, time left and the same actions as the bubbles (Pause, Cancel, Retry, Stop sharing,
// Save). Mirrors the phone's Transfers screen; each row opens its chat. Reached from a chat's
// attach menu, Settings → Storage and the "waiting for a file you shared" notification.
import { ArrowDownToLine, ArrowUpFromLine } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Link } from 'react-router';

import { contactName, useContact } from '@/chat/contacts';
import { useChatClient } from '@/chat/store';
import type { DirectDown, DirectUp } from '@/direct/runtime';
import { downStatus, upStatus } from '@/direct/status';
import { formatSize } from '@pingdost/attachments';
import type { AttachmentInfo } from '@pingdost/message-engine';

import { DirectLine, useDirect } from './direct-line';

/** The message's file, for Save (its key) and the name. */
function useFileInfo(messageId: string, attachmentId: string): AttachmentInfo | undefined {
  const client = useChatClient();
  const [info, setInfo] = useState<AttachmentInfo>();
  useEffect(() => {
    if (!client) return;
    let live = true;
    void client.getMessage(messageId).then(
      (message) => {
        const found = message?.attachment;
        if (live && found?.attachmentId === attachmentId) setInfo(found);
      },
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, [client, messageId, attachmentId]);
  return info;
}

function fileLabel(name: string | null, mimeType?: string): string {
  if (name) return name;
  const kind = mimeType?.split('/')[0];
  return kind === 'image'
    ? 'Photo'
    : kind === 'video'
      ? 'Video'
      : kind === 'audio'
        ? 'Audio'
        : 'File';
}

function Row({
  icon: Icon,
  title,
  detail,
  conversationId,
  children,
}: {
  icon: typeof ArrowDownToLine;
  title: string;
  detail: string;
  conversationId: string;
  children: React.ReactNode;
}) {
  return (
    <li className="flex gap-3 py-3">
      <span className="flex size-10 shrink-0 items-center justify-center rounded-full bg-surface text-accent">
        <Icon aria-hidden size={20} />
      </span>
      <div className="min-w-0 flex-1">
        <Link
          to={`/chat/${conversationId}`}
          className="block truncate font-semibold hover:underline"
        >
          {title}
        </Link>
        <p className="text-sm text-muted">{detail}</p>
        {children}
      </div>
    </li>
  );
}

function DownRow({ down }: { down: DirectDown }) {
  const info = useFileInfo(down.messageId, down.attachmentId);
  const peer = useContact(down.peerUserId);
  const name = fileLabel(down.fileName, down.mimeType);
  const route = down.route === 'relay' ? ' · through the relay' : '';
  return (
    <Row
      icon={ArrowDownToLine}
      title={name}
      detail={`${formatSize(down.plaintextSize)} · from ${contactName(peer)}${route}`}
      conversationId={down.conversationId}
    >
      {info ? (
        <DirectLine
          status={
            down.state === 'done' && !down.big
              ? { text: 'Downloaded · open it in the chat', progress: undefined, actions: [] }
              : downStatus(down, info)
          }
          target={{ messageId: down.messageId, info, name }}
        />
      ) : (
        <p className="text-xs text-muted">The message is no longer here.</p>
      )}
    </Row>
  );
}

function UpRow({ up, now }: { up: DirectUp; now: number }) {
  const info = useFileInfo(up.messageId, up.attachmentId);
  const name = fileLabel(up.fileName, info?.mimeType);
  return (
    <Row
      icon={ArrowUpFromLine}
      title={name}
      detail={`${formatSize(up.plaintextSize)} · shared from this browser`}
      conversationId={up.conversationId}
    >
      {info && (
        <DirectLine status={upStatus(up, now)} target={{ messageId: up.messageId, info, name }} />
      )}
    </Row>
  );
}

export function TransfersPage() {
  const { down, up } = useDirect();
  const now = Date.now();
  const coming = down.filter((d) => d.role === 'file');
  const shared = up.filter((u) => u.role === 'file');
  return (
    <div className="mx-auto flex max-w-2xl flex-col gap-4 p-6">
      <h1 className="text-2xl font-bold">Transfers</h1>
      <p className="text-sm text-muted">
        Files sent directly between devices, with nothing stored on the server. Files you share are
        downloaded from this browser: keep a PingDost tab open until everyone has them.
      </p>
      <section aria-labelledby="coming">
        <h2 id="coming" className="font-display text-lg font-bold">
          Coming to this browser
        </h2>
        {coming.length === 0 ? (
          <p className="py-2 text-muted">Nothing yet.</p>
        ) : (
          <ul className="divide-y divide-border">
            {coming.map((d) => (
              <DownRow key={d.attachmentId} down={d} />
            ))}
          </ul>
        )}
      </section>
      <section aria-labelledby="shared">
        <h2 id="shared" className="font-display text-lg font-bold">
          Shared from this browser
        </h2>
        {shared.length === 0 ? (
          <p className="py-2 text-muted">Nothing shared directly yet.</p>
        ) : (
          <ul className="divide-y divide-border">
            {shared.map((u) => (
              <UpRow key={u.attachmentId} up={u} now={now} />
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
