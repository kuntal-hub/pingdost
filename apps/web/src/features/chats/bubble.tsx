// One message in the web chat (REQ §8.1–8.3), like the phone's: the quoted message, the text
// or attachment, reactions, edited/deleted marks and the delivery state. Hovering shows a small
// toolbar (reply, react, more); double-clicking gives a heart. Messages this user sent from the
// phone are copies here: they show who sent them, not a delivery state this browser cannot see.
import {
  Ban,
  Check,
  CheckCheck,
  CircleAlert,
  Clock,
  Copy,
  Download,
  FileText,
  Forward,
  Heart,
  Hourglass,
  Image,
  Info,
  Mic,
  MoreHorizontal,
  Pencil,
  Reply,
  ShieldCheck,
  SmilePlus,
  SquareCheck,
  Star,
  StarOff,
  Trash2,
  Video,
  type LucideIcon,
} from 'lucide-react';
import { DropdownMenu } from 'radix-ui';
import { useState, type ComponentProps, type ReactNode } from 'react';

import { Menu, type MenuItem } from '@/components/ui/menu';
import { saveAttachment } from '@/features/attachments/attachment-view';
import { GameCard } from '@/features/games/game-card';
import { cn } from '@/lib/cn';
import { useSession } from '@/session/session';
import { useAppearance } from '@/theme';
import { formatSize } from '@pingdost/attachments';
import {
  attachmentType,
  DIRECT_SAVE_FIRST_BYTES,
  isBigEmoji,
  isSafetyNumberChange,
  previewText,
  shownState,
  starrable,
  startsRightToLeft,
  stateLabel,
  systemText,
  timeLabel,
  type AttachmentKind,
  type Names,
  type StateIcon,
} from '@pingdost/chat-core';
import { canReact, summarizeReactions, type MessageRecord } from '@pingdost/message-engine';
import { bubbleCorners, quickReactions, senderColor } from '@pingdost/ui-tokens';

const STATE_ICONS: Record<StateIcon, LucideIcon> = {
  pending: Clock,
  sent: Check,
  delivered: CheckCheck,
  read: CheckCheck,
  expired: Hourglass,
  failed: CircleAlert,
};

const ATTACHMENT_ICONS: Record<AttachmentKind, LucideIcon> = {
  image: Image,
  video: Video,
  audio: Mic,
  file: FileText,
};

const HEART = '❤️';

export interface BubbleActions {
  reply(message: MessageRecord): void;
  edit(message: MessageRecord): void;
  react(message: MessageRecord, emoji: string | null): void;
  info(message: MessageRecord): void;
  remove(message: MessageRecord): void;
  retry(message: MessageRecord): void;
  jumpTo(messageId: string): void;
  canEdit(message: MessageRecord): boolean;
  /** Selects or unselects it (Phase 39); the first one starts selecting. */
  select(message: MessageRecord): void;
  /** Stars or unstars it, in this browser only (CHANGES 2026-12-06). */
  star(message: MessageRecord, on: boolean): void;
}

function ToolbarButton({
  label,
  children,
  ...props
}: { label: string; children: ReactNode } & ComponentProps<'button'>) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      className="pd-press flex size-8 cursor-pointer items-center justify-center rounded-full text-muted hover:bg-raised hover:text-foreground"
      {...props}
    >
      {children}
    </button>
  );
}

export function Bubble({
  message,
  quoted,
  names,
  isGroup,
  online,
  readReceipts,
  highlighted,
  readOnly,
  actions,
  attachment,
  first,
  last,
  fresh,
  selecting,
  checked,
  starred,
}: {
  message: MessageRecord;
  quoted: MessageRecord | undefined;
  names: Names;
  isGroup: boolean;
  online: boolean;
  readReceipts: boolean;
  highlighted: boolean;
  /** Blocked contact or a group this user left: no replies or reactions. */
  readOnly: boolean;
  actions: BubbleActions;
  /** The attachment's own view (Phase 18); a description otherwise. */
  attachment?: ReactNode;
  /** First and last of a run of messages from one sender. */
  first: boolean;
  last: boolean;
  /** Just arrived or just sent: it animates in. */
  fresh: boolean;
  /** Selection mode (Phase 39): a click selects or unselects instead of acting. */
  selecting: boolean;
  checked: boolean;
  /** Starred in this browser: a small star by its time. */
  starred: boolean;
}) {
  const deviceId = useSession((state) => state.device?.deviceId);
  const bubbleShape = useAppearance((state) => state.prefs.bubble);
  const dark = useAppearance((state) => state.dark);
  const compact = useAppearance((state) => state.prefs.density === 'compact');
  const [burst, setBurst] = useState(0);

  if (message.kind === 'system') {
    // "Moved to a new phone" keeps the same number: only a real change asks to verify again.
    const safety = isSafetyNumberChange(message);
    return (
      <div className="mx-auto my-2 flex w-fit max-w-md items-center gap-2 rounded-lg bg-surface/90 px-3 py-2 text-center text-sm font-medium text-muted">
        {safety && <ShieldCheck aria-hidden size={16} className="shrink-0 text-accent" />}
        <span>
          {safety && !isGroup
            ? 'Your safety number with this contact changed. Check it again in their contact info.'
            : systemText(message, names)}
        </span>
      </div>
    );
  }

  const outgoing = message.direction === 'out';
  const deleted = message.kind === 'deleted';
  const fromOtherDevice =
    outgoing && message.senderDeviceId !== '' && message.senderDeviceId !== deviceId;
  const status =
    outgoing && !fromOtherDevice && message.state && !deleted
      ? stateLabel(shownState(message.state, readReceipts), online)
      : undefined;
  const edited = message.editedAt !== null && !deleted;
  const reactions = deleted ? [] : summarizeReactions(message.reactions, names.selfUserId);
  const mine = message.reactions.find((r) => r.userId === names.selfUserId)?.emoji ?? null;
  const sender = outgoing ? 'You' : isGroup ? names.name(message.senderUserId) : undefined;
  const reactable = canReact(message) && !readOnly;
  const bigEmoji = message.kind === 'text' && !message.replyTo && isBigEmoji(message.body);
  const onBrand = outgoing && !deleted && !bigEmoji;
  const stateWords =
    status && !['sent', 'delivered', 'read'].includes(status.icon) ? status.short : undefined;

  const items: MenuItem[] = [];
  if (actions.canEdit(message) && !readOnly) {
    items.push({
      label: 'Edit',
      icon: Pencil,
      onSelect: () => actions.edit(message),
      shortcut: '↑',
    });
  }
  if (message.kind === 'text') {
    items.push({
      label: 'Copy text',
      icon: Copy,
      onSelect: () => void navigator.clipboard.writeText(message.body),
    });
  }
  // A big file sent from this browser has no copy here to save.
  const file = message.kind === 'attachment' && !deleted ? message.attachment : null;
  if (
    file &&
    !(file.sourceDeviceId === deviceId && file.plaintextSize >= DIRECT_SAVE_FIRST_BYTES)
  ) {
    items.push({
      label: 'Save to this computer',
      icon: Download,
      onSelect: () => void saveAttachment(message.messageId),
    });
  }
  if (starrable(message)) {
    items.push({
      label: starred ? 'Unstar' : 'Star',
      icon: starred ? StarOff : Star,
      onSelect: () => actions.star(message, !starred),
    });
  }
  if (outgoing && !deleted)
    items.push({ label: 'Message info', icon: Info, onSelect: () => actions.info(message) });
  items.push({
    label: 'Delete…',
    icon: Trash2,
    destructive: true,
    onSelect: () => actions.remove(message),
  });

  const body =
    message.kind === 'unsupported'
      ? 'This message needs a newer version of PingDost.'
      : deleted
        ? outgoing
          ? 'You deleted this message'
          : 'This message was deleted'
        : message.body;
  const { kind, name } = attachmentType(message);
  const AttachmentIcon = ATTACHMENT_ICONS[kind];
  const corners = bubbleCorners(bubbleShape, { outgoing, first, last });
  const StatusIcon = status ? STATE_ICONS[status.icon] : undefined;
  const shownText =
    message.kind === 'attachment' && !deleted
      ? message.body
      : message.kind === 'game' && !deleted
        ? ''
        : body;
  // Every message shows its time and state (Phase 35): beside the last line of text when it
  // fits, under media, a big emoji or right-to-left text.
  const inlineMeta = !bigEmoji && shownText !== '' && !startsRightToLeft(shownText);

  /**
   * `overlay` sits at the end of the last line, over `spacer`: the same content, invisible, at
   * the end of the text. If the spacer fits on the last line the time is beside the text; if
   * not, it wraps to a line of its own and the time is under the text.
   */
  const meta = (variant: 'overlay' | 'spacer' | 'block') => (
    <span
      {...(variant === 'spacer' ? { 'aria-hidden': true } : {})}
      className={cn(
        // One step under the smallest text (`2xs`, as on the phone; ADR 0047). Ticks keep 14 px.
        'items-center justify-end gap-1 text-2xs whitespace-nowrap not-italic',
        onBrand ? 'text-on-primary/80' : 'text-muted',
        variant === 'overlay' && 'absolute right-0 bottom-0 flex',
        variant === 'spacer' && 'invisible ml-2 inline-flex',
        variant === 'block' && 'mt-0.5 flex flex-wrap whitespace-normal',
      )}
    >
      {starred && !deleted && (
        <Star aria-label="Starred" size={12} className="shrink-0 fill-current" />
      )}
      <span>{timeLabel(message.sortAt)}</span>
      {edited && <span>· edited</span>}
      {fromOtherDevice && <span>· sent from your other device</span>}
      {status &&
        StatusIcon &&
        (message.state === 'failed' && variant !== 'spacer' ? (
          <button
            type="button"
            className="flex cursor-pointer items-center gap-1 font-bold text-danger underline"
            onClick={() => actions.retry(message)}
          >
            <StatusIcon aria-hidden size={14} /> {status.short}
          </button>
        ) : (
          <span
            title={status.long}
            aria-label={status.short}
            className={cn(
              'flex items-center gap-1',
              status.tone === 'danger' && 'font-bold text-danger',
              message.state === 'failed' && 'underline',
            )}
          >
            {stateWords && <span>· {stateWords}</span>}
            {/* "Read" has its own color, so it never looks like a darker "delivered"; the other
                ticks are faded on the bubble (ui-tokens DELIVERED_TICK_ALPHA) or gray. */}
            <StatusIcon
              aria-hidden
              size={14}
              strokeWidth={status.icon === 'read' ? 3 : 2.5}
              className={cn(
                status.icon === 'read' && (onBrand ? 'text-on-primary-read' : 'text-read'),
                status.icon !== 'read' &&
                  status.tone !== 'danger' &&
                  onBrand &&
                  'text-on-primary/55',
              )}
            />
          </span>
        ))}
    </span>
  );

  const forwarded = message.forwarded === true && !deleted;
  const who = sender ?? names.name(message.senderUserId);

  return (
    // While selecting, a click anywhere on the row (a file, a quote, the margin) selects it;
    // the hover toolbar and its menus still work.
    <div
      className={cn('relative', checked && 'bg-accent/10')}
      onClickCapture={
        selecting
          ? (event) => {
              const target = event.target as HTMLElement;
              if (!event.currentTarget.contains(target) || target.closest('[data-toolbar]')) {
                return;
              }
              event.preventDefault();
              event.stopPropagation();
              actions.select(message);
            }
          : undefined
      }
    >
      {selecting && (
        <button
          type="button"
          role="checkbox"
          aria-checked={checked}
          aria-label={`${who}: ${previewText(message, names)}`}
          className={cn(
            'absolute top-1/2 left-3 z-10 flex size-5 -translate-y-1/2 cursor-pointer items-center justify-center rounded-sm border-2 focus-visible:outline-2 focus-visible:outline-accent',
            checked ? 'border-accent bg-accent text-on-primary' : 'border-muted bg-surface',
          )}
        >
          {checked && <Check aria-hidden size={14} strokeWidth={3} />}
        </button>
      )}
      <div
        className={cn(
          // At most 80% of the message column wide (Phase 35); the margin is outside that.
          'group relative flex w-fit max-w-[80%] flex-col gap-1',
          outgoing
            ? 'mr-4 ml-auto items-end'
            : selecting
              ? 'ml-12 items-start'
              : 'ml-4 items-start',
          // A little room between messages in a run, more where the sender changes.
          first ? 'mt-3' : compact ? 'mt-0.5' : 'mt-1',
          fresh && (outgoing ? 'pd-bubble-new-out' : 'pd-bubble-new-in'),
          selecting && 'cursor-pointer',
        )}
      >
        <div
          onDoubleClick={() => {
            if (!reactable || selecting) return;
            if (mine !== HEART) setBurst((count) => count + 1);
            actions.react(message, mine === HEART ? null : HEART);
          }}
          className={cn(
            'relative break-words whitespace-pre-wrap',
            !bigEmoji && 'px-3 py-2',
            deleted && 'border border-dashed border-border text-muted italic',
            !deleted &&
              !bigEmoji &&
              (outgoing
                ? 'bg-brand text-on-primary'
                : 'bg-bubble-in text-on-bubble-in shadow-(--pd-card-shadow)'),
            highlighted && 'pd-highlight',
          )}
          style={
            bigEmoji
              ? undefined
              : {
                  borderTopLeftRadius: corners.topLeft,
                  borderTopRightRadius: corners.topRight,
                  borderBottomLeftRadius: corners.bottomLeft,
                  borderBottomRightRadius: corners.bottomRight,
                }
          }
        >
          {isGroup && !outgoing && first && (
            <div
              className="text-sm font-bold"
              style={{ color: senderColor(message.senderUserId, dark) }}
            >
              {sender}
            </div>
          )}
          {forwarded && (
            <div
              className={cn(
                'mb-0.5 flex items-center gap-1 text-xs font-semibold italic',
                onBrand ? 'text-on-primary/80' : 'text-muted',
              )}
            >
              <Forward aria-hidden size={14} />
              Forwarded
            </div>
          )}
          {message.replyTo && !deleted && (
            <button
              type="button"
              onClick={() => quoted && actions.jumpTo(quoted.messageId)}
              disabled={!quoted}
              className={cn(
                'mb-1 block w-full cursor-pointer rounded-md border-l-4 px-2 py-1 text-left text-sm',
                outgoing ? 'border-on-primary/60 bg-on-primary/10' : 'border-accent bg-accent/10',
              )}
            >
              {quoted ? (
                <>
                  <span className="block font-bold">
                    {quoted.senderUserId === names.selfUserId
                      ? 'You'
                      : names.name(quoted.senderUserId)}
                  </span>
                  <span className="line-clamp-2">{previewText(quoted, names)}</span>
                </>
              ) : (
                <span className="italic">Original message not available</span>
              )}
            </button>
          )}
          {message.kind === 'attachment' && !deleted && (
            <div className="mb-1">
              {attachment ?? (
                <span className="flex items-center gap-2">
                  <AttachmentIcon aria-hidden size={18} />
                  {name}
                  {message.attachment ? ` · ${formatSize(message.attachment.plaintextSize)}` : ''}
                </span>
              )}
            </div>
          )}
          {message.kind === 'game' && !deleted && (
            <GameCard message={message} names={names} outgoing={outgoing} />
          )}
          {bigEmoji ? (
            <>
              <span className="text-5xl leading-tight">{message.body.trim()}</span>
              {meta('block')}
            </>
          ) : shownText === '' ? (
            // Media without a caption: the time goes under it.
            meta('block')
          ) : (
            <div className="relative">
              <span>
                {deleted && (
                  <Ban aria-hidden size={14} className="mr-2 inline shrink-0 align-[-2px]" />
                )}
                {shownText}
                {inlineMeta && meta('spacer')}
              </span>
              {meta(inlineMeta ? 'overlay' : 'block')}
            </div>
          )}
          {burst > 0 && (
            <Heart
              key={burst}
              aria-hidden
              size={36}
              fill="#FF3B6B"
              color="#FF3B6B"
              className={cn(
                'pd-heart pointer-events-none absolute top-0',
                outgoing ? '-left-3' : '-right-3',
              )}
            />
          )}
          {!deleted && (
            <div
              className={cn(
                'pd-floating absolute top-1/2 flex -translate-y-1/2 items-center rounded-full p-0.5 opacity-0 transition-opacity group-hover:opacity-100 focus-within:opacity-100 has-[[data-state=open]]:opacity-100',
                outgoing ? 'right-full mr-2' : 'left-full ml-2',
              )}
              onDoubleClick={(event) => event.stopPropagation()}
              data-toolbar
            >
              {!selecting && (
                <ToolbarButton label="Select" onClick={() => actions.select(message)}>
                  <SquareCheck size={16} />
                </ToolbarButton>
              )}
              {reactable && (
                <ToolbarButton label="Reply" onClick={() => actions.reply(message)}>
                  <Reply size={16} />
                </ToolbarButton>
              )}
              {reactable && (
                <DropdownMenu.Root>
                  <DropdownMenu.Trigger asChild aria-label="React">
                    <ToolbarButton label="React">
                      <SmilePlus size={16} />
                    </ToolbarButton>
                  </DropdownMenu.Trigger>
                  <DropdownMenu.Portal>
                    <DropdownMenu.Content
                      sideOffset={6}
                      className="pd-menu pd-floating z-50 flex gap-0.5 rounded-full p-1"
                    >
                      {quickReactions.map((emoji, index) => (
                        <DropdownMenu.Item
                          key={emoji}
                          onSelect={() => {
                            if (emoji === HEART && mine !== HEART) setBurst((count) => count + 1);
                            actions.react(message, mine === emoji ? null : emoji);
                          }}
                          aria-label={mine === emoji ? `Remove ${emoji}` : `React ${emoji}`}
                          className={cn(
                            'pd-pop flex size-10 cursor-pointer items-center justify-center rounded-full text-2xl transition-transform outline-none hover:scale-125 data-[highlighted]:bg-raised',
                            mine === emoji && 'bg-accent/20',
                          )}
                          style={{ animationDelay: `${index * 25}ms` }}
                        >
                          {emoji}
                        </DropdownMenu.Item>
                      ))}
                    </DropdownMenu.Content>
                  </DropdownMenu.Portal>
                </DropdownMenu.Root>
              )}
              <Menu
                label="Message actions"
                trigger={
                  <ToolbarButton label="More">
                    <MoreHorizontal size={16} />
                  </ToolbarButton>
                }
                items={items}
              />
            </div>
          )}
        </div>
        {reactions.length > 0 && (
          <div className="-mt-2 flex flex-wrap gap-1 px-1">
            {reactions.map((r) => (
              <button
                key={r.emoji}
                type="button"
                disabled={readOnly}
                onClick={() => actions.react(message, r.mine ? null : r.emoji)}
                aria-label={`${r.emoji} ${r.count}${r.mine ? ', yours: remove' : ''}`}
                className={cn(
                  'pd-pop pd-press flex cursor-pointer items-center gap-1 rounded-full border-2 bg-surface px-2 text-sm',
                  r.mine ? 'border-accent' : 'border-transparent',
                )}
              >
                {r.emoji}
                {r.count > 1 && <span className="text-xs font-bold text-muted">{r.count}</span>}
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
