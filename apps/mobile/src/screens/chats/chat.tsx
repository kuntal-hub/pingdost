import { requireOptionalNativeModule } from 'expo';
// The imperative router: useRouter() redraws its user whenever a navigation starts or ends
// (expo-router's routing-queue context), which redrew every chat row and bubble on each tap.
import { router, useFocusEffect } from 'expo-router';
import { memo, useCallback, useEffect, useMemo, useRef, useState, type ComponentRef } from 'react';
import {
  AccessibilityInfo,
  Alert,
  BackHandler,
  FlatList,
  Platform,
  Text as NativeText,
  type TextInput as NativeTextInput,
  Pressable,
  StyleSheet,
  ToastAndroid,
  useWindowDimensions,
  View,
  type TextStyle,
  type ViewStyle,
} from 'react-native';
import {
  KeyboardController,
  KeyboardEvents,
  useKeyboardHandler,
} from 'react-native-keyboard-controller';
import Animated, {
  FadeInDown,
  FadeOutDown,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
  type SharedValue,
} from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useSavableFile } from '@/attachments/hooks';
import { pick, PickError, usePendingSend, type PickSource } from '@/attachments/pick';
import { makeDraft, SendError, sendDraft } from '@/attachments/send';
import { callActionsFor } from '@/calls/logic';
import { dial, useCalls } from '@/calls/runtime';
import { ActionSheet, type SheetAction } from '@/components/action-sheet';
import { Avatar } from '@/components/avatar';
import { Button } from '@/components/button';
import { CheckMark } from '@/components/controls';
import { EmptyState, TypingDots } from '@/components/feedback';
import {
  ArrowDownIcon,
  ArrowLeftIcon,
  BadgeCheckIcon,
  BanIcon,
  CameraIcon,
  CopyIcon,
  DicesIcon,
  DownloadIcon,
  EllipsisVerticalIcon,
  EraserIcon,
  FileTextIcon,
  ForwardIcon,
  HeartIcon,
  Icon,
  ImageIcon,
  InfoIcon,
  KeyboardIcon,
  LockIcon,
  MicIcon,
  PencilIcon,
  PhoneIcon,
  PlusIcon,
  ReplyIcon,
  SearchIcon,
  SendIcon,
  ShieldCheckIcon,
  SmileIcon,
  StarIcon,
  StarOffIcon,
  Trash2Icon,
  VideoIcon,
  XIcon,
  type LucideIcon,
} from '@/components/icon';
import { IconButton } from '@/components/icon-button';
import { OfflineBanner } from '@/components/offline-banner';
import { StatusBarBand } from '@/components/screen';
import { StateTick } from '@/components/state-tick';
import { SwipeAction } from '@/components/swipe-action';
import { Tap } from '@/components/tap';
import { Text, TextInput, useTextStyles } from '@/components/text';
import { Wallpaper } from '@/components/wallpaper';
import { canSaveToDownloads } from '@/direct/save';
import { useBlocks, useIsBlocked } from '@/engine/blocks';
import { useCircleState } from '@/engine/circle';
import { contactName } from '@/engine/contacts';
import { groupPictureUri, useGroup, useNames } from '@/engine/groups';
import {
  openTiming,
  useChatRuntime,
  useConnectionStatus,
  useContact,
  useConversation,
  useConversationRecord,
  usePresence,
  useQuoted,
  useReadReceipts,
  takeJump,
} from '@/engine/hooks';
import {
  attachmentType,
  isBigEmoji,
  isSafetyNumberChange,
  previewText,
  shownState,
  startsRightToLeft,
  stateLabel,
  systemText,
  type Names,
} from '@/engine/labels';
import { watchPresence } from '@/engine/runtime';
import { setStarred, starredIn, useStars } from '@/engine/starred';
import { buildTimeline, timeLabel, type TimelineItem } from '@/engine/timeline';
import { useNearbyPeer } from '@/nearby/service';
import { dismissChatNotification } from '@/push/notifications';
import { CSS_EASE_OUT, CSS_POP, haptic, useMotion } from '@/theme/motion';
import { useTheme } from '@/theme/theme-root';
import { formatSize } from '@pingdost/attachments';
import {
  clearChatPrompt,
  copyable,
  copyText,
  deleteForEveryoneCheck,
  forwardable,
  gameCardText,
  newestMark,
  selectedMessages,
  starAction,
  starNotice,
  starrable,
  toggleSelected,
  unseenCount,
  unseenLabel,
  type SeenMark,
} from '@pingdost/chat-core';
import { deleteBefore, insertAt } from '@pingdost/chat-core/emoji';
import { DEFAULT_LIMITS } from '@pingdost/config/public';
import {
  canReact,
  MessageActionError,
  summarizeReactions,
  type MessageRecord,
} from '@pingdost/message-engine';
import {
  brandGradient,
  bubbleCorners,
  quickReactions,
  senderColor,
  spacing,
  withAlpha,
} from '@pingdost/ui-tokens';

import { AttachmentContent, saveToDownloadsAndTell } from './attachment-bubble';
import { EmojiPanel } from './emoji-panel';
import { takeForwardNotice } from './forward';
import { GameCard } from './game-card';
import { NearbyStrip } from './nearby-strip';
import { MicHold, useVoiceNote, VoiceBar, VoiceHint, type VoiceNote } from './voice-recorder';
import { CircleAction } from '../circle/circle-action';
import { BackToGamePill } from '../games/net-parts';

/** Longest message; far inside one envelope even in 4-byte UTF-8. */
const MAX_TEXT = 4_000;
/** A second tap this soon after the first is a double tap. */
const DOUBLE_TAP_MS = 280;
/** Messages this far apart start a new run, even from the same sender. */
const RUN_GAP_MS = 5 * 60_000;

/** What an attachment bubble reads as: what it is and how big, then its caption. */
function attachmentBody(message: MessageRecord): string {
  const { name } = attachmentType(message);
  const size = message.attachment ? ` · ${formatSize(message.attachment.plaintextSize)}` : '';
  return `${name}${size}${message.body ? `\n${message.body}` : ''}`;
}

const PICK_ACTIONS: { source: PickSource; label: string; detail: string; icon: LucideIcon }[] = [
  { source: 'library', label: 'Gallery', detail: 'Photo or video', icon: ImageIcon },
  { source: 'photo', label: 'Photo', detail: 'Take one now', icon: CameraIcon },
  { source: 'video', label: 'Video', detail: 'Record one now', icon: VideoIcon },
  // 100 MB and up go straight to the other person's phone (ADR 0056).
  { source: 'document', label: 'Document', detail: 'Any file, any size', icon: FileTextIcon },
];

/** Who may delete what for everyone, for the reasons shown (the engine checks again). */
const OP_RULES = {
  editWindowMs: DEFAULT_LIMITS.messageEditWindowSeconds * 1_000,
  deleteWindowMs: DEFAULT_LIMITS.messageDeleteWindowSeconds * 1_000,
};

/**
 * Leaves a chat for the chat list (CHANGES 2026-12-06): pops whatever is under the chat (a
 * contact, search, a game) back to the tabs, on the Chats tab.
 */
function backToChatList(): void {
  router.dismissTo('/chats');
}

/** A short confirmation at the bottom of the screen. */
function toast(text: string): void {
  if (Platform.OS === 'android') ToastAndroid.show(text, ToastAndroid.SHORT);
  else AccessibilityInfo.announceForAccessibility(text);
}

async function copyToClipboard(text: string): Promise<boolean> {
  // An older build has no clipboard module: loading expo-clipboard there would throw outside
  // this try (module evaluation), so look first (Phase 39).
  if (!requireOptionalNativeModule('ExpoClipboard')) return false;
  try {
    const Clipboard = await import('expo-clipboard');
    await Clipboard.setStringAsync(text);
    return true;
  } catch {
    return false;
  }
}

function failed(action: string, error: unknown): void {
  haptic('error');
  const reason =
    error instanceof MessageActionError && error.code === 'not_allowed'
      ? 'It can no longer be changed (only your own messages, within 24 hours of sending).'
      : 'Please try again.';
  Alert.alert(`Could not ${action}`, reason);
}

/** The identity part of the header: tap for contact info. */
function PeerIdentity({ peerUserId }: { peerUserId: string | undefined }) {
  const contact = useContact(peerUserId);
  const online = usePresence(peerUserId);
  const nearby = useNearbyPeer(peerUserId);
  const runtime = useChatRuntime();
  const [verified, setVerified] = useState(false);
  const name = contactName(contact);
  const circle = useCircleState(peerUserId);
  // The circle state when it stops them talking (Phase 37), else online and nearby.
  const circleNote =
    circle === 'none'
      ? 'Not in your circle'
      : circle === 'requested'
        ? 'Circle request sent'
        : circle === 'incoming'
          ? 'Wants to join your circle'
          : undefined;

  useFocusEffect(
    useCallback(() => {
      if (!runtime || !peerUserId) return;
      void runtime.engine.contact(peerUserId).then((info) => setVerified(info.verified));
    }, [runtime, peerUserId]),
  );

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${name}${verified ? ', verified' : ''}${circleNote ? `, ${circleNote.toLowerCase()}` : ''}${online ? ', online' : ''}${nearby ? ', nearby over Bluetooth' : ''}. Contact info`}
      disabled={!peerUserId}
      onPress={() =>
        peerUserId && router.push({ pathname: '/contact/[userId]', params: { userId: peerUserId } })
      }
      className="min-h-[44px] flex-1 flex-row items-center gap-2 active:opacity-70"
    >
      <Avatar url={contact?.avatarUrl} name={name} size={38} online={online} />
      <View className="flex-1">
        <View className="flex-row items-center gap-1">
          <Text numberOfLines={1} className="shrink font-bold text-foreground">
            {name}
          </Text>
          {verified && <Icon icon={BadgeCheckIcon} size={15} color="accent" />}
        </View>
        {circleNote ? (
          <Text numberOfLines={1} className="text-xs font-semibold text-muted">
            {circleNote}
          </Text>
        ) : (
          (online || nearby) && (
            <Text numberOfLines={1} className="text-xs font-semibold text-success">
              {[online ? 'online' : null, nearby ? 'nearby · Bluetooth' : null]
                .filter(Boolean)
                .join(' · ')}
            </Text>
          )
        )}
      </View>
    </Pressable>
  );
}

function GroupIdentity({ groupId }: { groupId: string }) {
  const group = useGroup(groupId);
  const name = group?.name || 'Group';
  const subtitle = !group
    ? ''
    : group.left
      ? "You're not a member"
      : `${group.members.length} member${group.members.length === 1 ? '' : 's'}`;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${name}, ${subtitle}. Group info`}
      onPress={() => router.push({ pathname: '/group/[groupId]', params: { groupId } })}
      className="min-h-[44px] flex-1 flex-row items-center gap-2 active:opacity-70"
    >
      <Avatar url={groupPictureUri(group?.avatar)} name={name} size={38} />
      <View className="flex-1">
        <Text numberOfLines={1} className="font-bold text-foreground">
          {name}
        </Text>
        {subtitle !== '' && (
          <Text numberOfLines={1} className="text-xs text-muted">
            {subtitle}
          </Text>
        )}
      </View>
    </Pressable>
  );
}

/** The message a reply quotes, or why it cannot be shown. */
function Quote({
  replyTo,
  conversationId,
  loaded,
  names,
  outgoing,
  onPress,
}: {
  replyTo: string;
  conversationId: string;
  loaded: ReadonlyMap<string, MessageRecord>;
  names: (message: MessageRecord) => string;
  outgoing: boolean;
  onPress: (messageId: string) => void;
}) {
  const quoted = useQuoted(replyTo, conversationId, loaded);
  const text = quoted ? previewText(quoted) : 'Original message not available';
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={quoted ? `Reply to ${names(quoted)}: ${text}` : text}
      disabled={!quoted}
      onPress={() => quoted && onPress(quoted.messageId)}
      className={`mb-1 rounded-md border-l-4 px-2 py-1 ${
        outgoing ? 'border-on-primary/60 bg-on-primary/10' : 'border-accent bg-accent/10'
      }`}
    >
      {quoted && (
        <Text
          numberOfLines={1}
          className={`font-bold ${outgoing ? 'text-on-primary' : 'text-accent'}`}
        >
          {names(quoted)}
        </Text>
      )}
      <Text
        numberOfLines={2}
        className={`${outgoing ? 'text-on-primary' : 'text-on-bubble-in'} ${quoted ? '' : 'italic'}`}
      >
        {text}
      </Text>
    </Pressable>
  );
}

const REACTION_POP = {
  from: { transform: [{ scale: 0.5 }], opacity: 0 },
  to: { transform: [{ scale: 1 }], opacity: 1 },
};

function Reactions({
  message,
  selfUserId,
  onToggle,
}: {
  message: MessageRecord;
  selfUserId: string;
  onToggle: (emoji: string, mine: boolean) => void;
}) {
  const { palette, card, prefs } = useTheme();
  const { moves } = useMotion();
  const summary = summarizeReactions(message.reactions, selfUserId);
  if (summary.length === 0) return null;
  return (
    <View
      className={`-mt-2 flex-row flex-wrap gap-1 px-2 ${message.direction === 'out' ? 'justify-end' : ''}`}
    >
      {summary.map((reaction) => (
        <Animated.View
          key={`${reaction.emoji}${reaction.count}`}
          style={
            moves
              ? {
                  animationName: REACTION_POP,
                  animationDuration: 240,
                  animationTimingFunction: CSS_POP,
                }
              : undefined
          }
        >
          <Tap
            accessibilityLabel={`${reaction.emoji} ${reaction.count}${reaction.mine ? ', yours. Double tap to remove' : ''}`}
            feedback="selection"
            scaleTo={0.85}
            onPress={() => onToggle(reaction.emoji, reaction.mine)}
            className="min-h-[30px] flex-row items-center gap-1 rounded-full px-2"
            style={
              reaction.mine
                ? {
                    backgroundColor: palette.raised,
                    borderWidth: prefs.look === 'sticker' ? 2 : 1.5,
                    borderColor: palette.accent,
                  }
                : { backgroundColor: palette.surface, ...card, boxShadow: 'none' }
            }
          >
            <Text className="text-base">{reaction.emoji}</Text>
            {reaction.count > 1 && (
              <Text className="text-xs font-bold text-muted">{reaction.count}</Text>
            )}
          </Tap>
        </Animated.View>
      ))}
    </View>
  );
}

const BUBBLE_IN = {
  from: { transform: [{ translateY: 14 }, { scale: 0.92 }], opacity: 0 },
  to: { transform: [{ translateY: 0 }, { scale: 1 }], opacity: 1 },
};

const HEART_BURST = {
  '0%': { transform: [{ scale: 0.4 }, { translateY: 0 }], opacity: 0 },
  '25%': { transform: [{ scale: 1.25 }, { translateY: -6 }], opacity: 1 },
  '60%': { transform: [{ scale: 1 }, { translateY: -14 }], opacity: 1 },
  '100%': { transform: [{ scale: 1.1 }, { translateY: -34 }], opacity: 0 },
};

/** A heart that jumps out of a double-tapped bubble. */
function HeartBurst({ outgoing }: { outgoing: boolean }) {
  return (
    <Animated.View
      pointerEvents="none"
      importantForAccessibility="no"
      className={`absolute top-0 ${outgoing ? 'left-0' : 'right-0'}`}
      style={{
        animationName: HEART_BURST,
        animationDuration: 650,
        animationFillMode: 'both',
        animationTimingFunction: CSS_EASE_OUT,
      }}
    >
      <Icon icon={HeartIcon} size={36} color="#FF3B6B" filled />
    </Animated.View>
  );
}

/** Room for the state tick (14 + the 4 gap) in no-break spaces at the time's size. */
const TICK_ROOM = '\u{00A0}'.repeat(6);
const INVISIBLE = '#FFFFFF01';

/**
 * What every bubble in a chat draws with, made once per screen. Bubbles use these plain styles
 * and React Native's own `Text` instead of class names and `@/components/text`, whose work per
 * view and text was most of a bubble's cost, and a chat opens with a screenful of bubbles
 * (ADR 0047). The fonts are still the user's (`useTextStyles`).
 */
interface BubbleLook {
  bodyIn: TextStyle;
  bodyOut: TextStyle;
  metaIn: TextStyle;
  metaOut: TextStyle;
  spacer: TextStyle;
  checked: ViewStyle;
}

function useBubbleLook(): BubbleLook {
  const { palette } = useTheme();
  // The time is one step under the app's smallest text, so it stays out of the message's way.
  const fonts = useTextStyles({ body: 'text-base', meta: 'text-2xs' });
  return useMemo(
    () => ({
      bodyIn: { ...fonts.body, color: palette['on-bubble-in'] },
      bodyOut: { ...fonts.body, color: palette['on-primary'] },
      metaIn: { ...fonts.meta, color: palette.muted },
      metaOut: { ...fonts.meta, color: withAlpha(palette['on-primary'], 0.8) },
      // Not 'transparent': on Android (Fabric) a nested span's colour 0 counts as unset and the
      // text shows in the default colour. Alpha 1/255 is invisible and non-zero.
      spacer: { fontSize: fonts.meta.fontSize, color: INVISIBLE },
      checked: { backgroundColor: withAlpha(palette.accent, 0.15) },
    }),
    [fonts, palette],
  );
}

const bubbleLayout = StyleSheet.create({
  // At most 80% of the screen wide (Phase 35); the margin is outside that.
  column: { maxWidth: '80%', gap: spacing[1] },
  columnCompact: { maxWidth: '80%', gap: 2 },
  out: { alignSelf: 'flex-end', marginHorizontal: spacing[3] },
  in: { alignSelf: 'flex-start', marginHorizontal: spacing[3] },
  // While selecting, incoming bubbles make room for the check mark.
  inSelecting: { alignSelf: 'flex-start', marginLeft: spacing[12], marginRight: spacing[3] },
  // A little room between messages, more where the sender changes.
  runStart: { marginTop: spacing[2.5] },
  runNext: { marginTop: spacing[1] },
  textPadding: { paddingHorizontal: spacing[3], paddingVertical: spacing[2] },
  mediaPadding: { padding: spacing[1] },
  caption: { paddingHorizontal: spacing[2], paddingVertical: spacing[1] },
  metaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'flex-end',
    gap: spacing[1],
  },
  metaOverlay: { position: 'absolute', bottom: 0, right: 0 },
  metaUnder: { marginTop: 2 },
  metaUnderMedia: { paddingHorizontal: spacing[2], paddingBottom: spacing[1], paddingTop: 2 },
  italic: { fontStyle: 'italic' },
});

/**
 * Invisible text at the end of a message, as wide as its time and tick (Phase 35). If it fits on
 * the last line, the time drawn over it sits beside the text; if not, it wraps to a line of its
 * own and the time sits under the text. No measuring needed. The leading normal space is the
 * only place it may break.
 */
function MetaSpacer({
  text,
  tick,
  star,
  look,
}: {
  text: string;
  tick: boolean;
  star: boolean;
  look: BubbleLook;
}) {
  return (
    <NativeText accessible={false} style={look.spacer}>
      {` \u{00A0}\u{00A0}${star ? TICK_ROOM : ''}${text.replace(/ /g, '\u{00A0}')}${tick ? TICK_ROOM : ''}`}
    </NativeText>
  );
}

/** A message's star, time, "edited", unusual states in words, and its state tick. */
function MessageMeta({
  text,
  status,
  starred,
  onBrand,
  overlay,
  look,
  style,
}: {
  text: string;
  status: ReturnType<typeof stateLabel> | undefined;
  starred: boolean;
  onBrand: boolean;
  /** Drawn over the spacer at the end of the last line. */
  overlay: boolean;
  look: BubbleLook;
  style?: ViewStyle | undefined;
}) {
  return (
    <View
      importantForAccessibility="no-hide-descendants"
      style={[bubbleLayout.metaRow, overlay && bubbleLayout.metaOverlay, style]}
    >
      {starred && (
        <Icon icon={StarIcon} size={12} color={onBrand ? 'on-primary' : 'muted'} filled />
      )}
      <NativeText style={onBrand ? look.metaOut : look.metaIn}>{text}</NativeText>
      {status && <StateTick icon={status.icon} size={14} onBrand={onBrand} />}
    </View>
  );
}

interface BubbleProps {
  message: MessageRecord;
  online: boolean;
  readReceipts: boolean;
  /** Group chats show who wrote each incoming message. */
  isGroup: boolean;
  people: Names;
  selfUserId: string;
  look: BubbleLook;
  loaded: ReadonlyMap<string, MessageRecord>;
  names: (message: MessageRecord) => string;
  highlighted: boolean;
  /** First and last of a run of messages from one sender. */
  first: boolean;
  last: boolean;
  /** Just arrived or just sent: it animates in. */
  fresh: boolean;
  /** Starred on this phone: a small star by its time. */
  starred: boolean;
  /** Replies are off for a blocked contact or a group this user left. */
  readOnly: boolean;
  /** Selection mode (Phase 39): a tap selects or unselects instead of acting. */
  selecting: boolean;
  checked: boolean;
  /** Selects or unselects the message (a long press starts selecting). */
  onSelect: (message: MessageRecord) => void;
  onQuotePress: (messageId: string) => void;
  onReact: (message: MessageRecord, emoji: string | null) => void;
  onReply: (message: MessageRecord) => void;
}

function SystemNotice({
  message,
  isGroup,
  people,
}: Pick<BubbleProps, 'message' | 'isGroup' | 'people'>) {
  // Group events and "moved to a new phone" are just told; a changed safety number links to
  // that person.
  const safety = isSafetyNumberChange(message);
  const userId = message.senderUserId;
  return (
    <Pressable
      accessibilityRole={safety ? 'button' : 'text'}
      disabled={!safety}
      onPress={() => router.push({ pathname: '/contact/[userId]', params: { userId } })}
      className="mx-6 my-2 flex-row items-center justify-center gap-2 self-center rounded-lg bg-surface/90 px-3 py-2"
    >
      {safety && <Icon icon={ShieldCheckIcon} size={16} color="accent" />}
      <Text className="shrink text-center text-xs font-semibold text-muted">
        {safety && !isGroup
          ? 'Your safety number with this contact changed. Tap to verify it again.'
          : systemText(message, people)}
        {safety && isGroup ? '. Tap to verify it.' : ''}
      </Text>
    </Pressable>
  );
}

/**
 * Bubbles re-render only when their own props change: a new message or a state tick then
 * redraws one bubble, not every one on screen. `loaded` changes with every message, so it
 * counts only through the message this one quotes. Names count only where a bubble shows them
 * (groups, notices, quotes): they arrive a moment after a chat opens.
 */
function sameBubble(before: BubbleProps, after: BubbleProps): boolean {
  const showsPeople = after.isGroup || after.message.kind === 'system';
  for (const key of Object.keys(after) as (keyof BubbleProps)[]) {
    if (key === 'loaded') continue;
    if (key === 'people' && !showsPeople) continue;
    if (key === 'names' && !after.message.replyTo) continue;
    if (!Object.is(before[key], after[key])) return false;
  }
  const quoted = after.message.replyTo;
  return !quoted || before.loaded.get(quoted) === after.loaded.get(quoted);
}

const Bubble = memo(function Bubble(props: BubbleProps) {
  const { message, online, readReceipts, isGroup, people, highlighted, first, last } = props;
  const runtime = useChatRuntime();
  const { palette, dark, prefs, card } = useTheme();
  const { moves } = useMotion();
  const lastTap = useRef(0);
  const [burst, setBurst] = useState(0);
  // Only a message that just arrived animates in; the others are plain views, which cost less
  // to draw. Fixed per bubble, so a redraw never swaps the view (and remounts what is in it).
  const [animateIn] = useState(() => props.fresh && moves);

  if (message.kind === 'system') {
    return <SystemNotice message={message} isGroup={isGroup} people={people} />;
  }

  const outgoing = message.direction === 'out';
  const deleted = message.kind === 'deleted';
  const status =
    outgoing && message.state && !deleted
      ? stateLabel(shownState(message.state, readReceipts), online)
      : undefined;
  const body =
    message.kind === 'unsupported'
      ? 'This message needs a newer version of PingDost. Update the app to read it.'
      : deleted
        ? outgoing
          ? 'You deleted this message'
          : 'This message was deleted'
        : message.kind === 'attachment'
          ? attachmentBody(message)
          : message.kind === 'game'
            ? gameCardText(message)
            : message.body;
  const retry =
    message.state === 'failed' && runtime && !deleted
      ? () => void runtime.engine.retry(message.messageId)
      : undefined;
  const edited = message.editedAt !== null && !deleted;
  const sender = outgoing ? 'You' : isGroup ? people.name(message.senderUserId) : 'They';
  const reactable = canReact(message) && !props.readOnly;
  const bigEmoji = message.kind === 'text' && !message.replyTo && isBigEmoji(message.body);
  const attachment = message.kind === 'attachment';
  const onBrand = outgoing && !deleted && !bigEmoji;
  // The state in words only when it is unusual; the usual ones are the ticks.
  const stateWords =
    status && !['sent', 'delivered', 'read'].includes(status.icon) ? status.short : undefined;
  // Every message shows its time and state (Phase 35).
  const metaText = `${timeLabel(message.sortAt)}${edited ? ' · edited' : ''}${
    stateWords ? ` · ${stateWords}` : ''
  }`;
  const game = message.kind === 'game' && !deleted;
  const starred = props.starred && !deleted;
  const textShown = attachment ? message.body : game ? '' : body;
  // Beside the last line of text when it fits; under media, a big emoji or right-to-left text.
  const inlineMeta = !bigEmoji && textShown !== '' && !startsRightToLeft(textShown);
  const { look } = props;
  const meta = (overlay: boolean, style?: ViewStyle) => (
    <MessageMeta
      text={metaText}
      status={status}
      starred={starred}
      onBrand={onBrand}
      overlay={overlay}
      look={look}
      style={style}
    />
  );
  const spacer = inlineMeta ? (
    <MetaSpacer text={metaText} tick={status !== undefined} star={starred} look={look} />
  ) : null;

  const corners = bubbleCorners(prefs.bubble, { outgoing, first, last });

  function onPress() {
    if (props.selecting) {
      haptic('light');
      props.onSelect(message);
      return;
    }
    if (retry) {
      retry();
      return;
    }
    if (!reactable) return;
    const now = Date.now();
    if (now - lastTap.current < DOUBLE_TAP_MS) {
      lastTap.current = 0;
      const mine = message.reactions.find((r) => r.userId === props.selfUserId)?.emoji;
      haptic('light');
      if (mine !== '❤️') setBurst((count) => count + 1);
      props.onReact(message, mine === '❤️' ? null : '❤️');
    } else {
      lastTap.current = now;
    }
  }

  const forwarded = message.forwarded === true && !deleted;
  const label = `${forwarded ? 'Forwarded. ' : ''}${starred ? 'Starred. ' : ''}${sender}: ${body}. ${timeLabel(message.sortAt)}`;

  const content = (
    <>
      <Pressable
        accessibilityRole="text"
        accessibilityLabel={`${label}${edited ? ', edited' : ''}${status ? `. ${status.long}` : ''}`}
        accessibilityHint={
          retry ? 'Double tap to send it again' : 'Swipe right to reply. Long press to select it'
        }
        delayLongPress={320}
        onLongPress={() => {
          haptic('medium');
          props.onSelect(message);
        }}
        onPress={onPress}
        style={
          bigEmoji
            ? undefined
            : [
                attachment ? bubbleLayout.mediaPadding : bubbleLayout.textPadding,
                {
                  borderTopLeftRadius: corners.topLeft,
                  borderTopRightRadius: corners.topRight,
                  borderBottomLeftRadius: corners.bottomLeft,
                  borderBottomRightRadius: corners.bottomRight,
                  ...(deleted
                    ? { borderWidth: 1, borderStyle: 'dashed', borderColor: palette.border }
                    : outgoing
                      ? {
                          backgroundImage: brandGradient(palette),
                          ...(prefs.look === 'sticker' ? card : {}),
                        }
                      : {
                          backgroundColor: palette['bubble-in'],
                          ...(prefs.look === 'soft' ? { boxShadow: card.boxShadow } : card),
                        }),
                  ...(highlighted ? { borderWidth: 2, borderColor: palette.accent } : {}),
                },
              ]
        }
      >
        {isGroup && !outgoing && first && (
          <Text
            numberOfLines={1}
            importantForAccessibility="no"
            className={`font-bold ${attachment ? 'px-2 pb-1' : ''}`}
            style={{ color: senderColor(message.senderUserId, dark) }}
          >
            {sender}
          </Text>
        )}
        {forwarded && (
          <View
            importantForAccessibility="no"
            className={`flex-row items-center gap-1 ${attachment ? 'px-2 pb-1 pt-1' : 'pb-[2px]'}`}
          >
            <Icon icon={ForwardIcon} size={14} color={onBrand ? 'on-primary' : 'muted'} />
            <Text
              className={`text-xs font-semibold italic ${onBrand ? 'text-on-primary' : 'text-muted'}`}
            >
              Forwarded
            </Text>
          </View>
        )}
        {message.replyTo && !deleted && (
          <Quote
            replyTo={message.replyTo}
            conversationId={message.conversationId}
            loaded={props.loaded}
            names={props.names}
            outgoing={outgoing}
            onPress={props.onQuotePress}
          />
        )}
        {attachment && (
          <AttachmentContent
            message={message}
            outgoing={outgoing}
            onLongPress={() => {
              haptic('medium');
              props.onSelect(message);
            }}
          />
        )}
        {game && <GameCard message={message} names={people} outgoing={outgoing} />}
        {bigEmoji ? (
          <>
            <Text selectable={false} className="text-5xl">
              {message.body.trim()}
            </Text>
            {meta(false)}
          </>
        ) : deleted ? (
          <View className="flex-row items-center gap-2">
            <Icon icon={BanIcon} size={14} color="muted" />
            <View className="shrink">
              <Text className="text-base italic text-muted">
                {body}
                {spacer}
              </Text>
              {meta(true)}
            </View>
          </View>
        ) : textShown === '' ? (
          // Media without a caption: the time goes under it.
          meta(false, bubbleLayout.metaUnderMedia)
        ) : (
          <View style={attachment ? bubbleLayout.caption : undefined}>
            <NativeText
              selectable={false}
              style={[
                onBrand ? look.bodyOut : look.bodyIn,
                message.kind === 'unsupported' && bubbleLayout.italic,
              ]}
            >
              {textShown}
              {spacer}
            </NativeText>
            {inlineMeta ? meta(true) : meta(false, bubbleLayout.metaUnder)}
          </View>
        )}
      </Pressable>
      {!deleted && (
        <Reactions
          message={message}
          selfUserId={props.selfUserId}
          onToggle={(emoji, mine) => props.onReact(message, mine ? null : emoji)}
        />
      )}
      {burst > 0 && moves && <HeartBurst key={burst} outgoing={outgoing} />}
    </>
  );
  const column = [
    prefs.density === 'compact' ? bubbleLayout.columnCompact : bubbleLayout.column,
    outgoing ? bubbleLayout.out : props.selecting ? bubbleLayout.inSelecting : bubbleLayout.in,
    first ? bubbleLayout.runStart : bubbleLayout.runNext,
  ];

  return (
    <View style={props.checked ? look.checked : undefined}>
      <SwipeAction
        enabled={reactable && !props.selecting}
        {...(reactable
          ? { left: { icon: ReplyIcon, onCommit: () => props.onReply(message) } }
          : {})}
      >
        {animateIn ? (
          <Animated.View
            style={{
              ...StyleSheet.flatten(column),
              animationName: BUBBLE_IN,
              animationDuration: 260,
              animationTimingFunction: CSS_POP,
            }}
          >
            {content}
          </Animated.View>
        ) : (
          <View style={column}>{content}</View>
        )}
      </SwipeAction>
      {props.selecting && (
        // Over the whole row, so taps on files, reactions or the margin select too.
        <Pressable
          accessibilityRole="checkbox"
          accessibilityState={{ checked: props.checked }}
          accessibilityLabel={label}
          onPress={onPress}
          onLongPress={onPress}
          className="absolute bottom-0 left-0 right-0 top-0 justify-center pl-3"
        >
          <CheckMark checked={props.checked} />
        </Pressable>
      )}
    </View>
  );
}, sameBubble);

const CONTEXT_IN = FadeInDown.duration(180);
const CONTEXT_OUT = FadeOutDown.duration(140);

/** The round button at the end of the composer: microphone, or send once there is text. */
function SendButton({
  mode,
  label,
  disabled,
  onPress,
}: {
  mode: 'voice' | 'send' | 'save';
  /** Instead of the mode's own label. */
  label?: string;
  disabled: boolean;
  onPress: () => void;
}) {
  const { palette, floating, prefs } = useTheme();
  const { moves } = useMotion();
  const voice = mode === 'voice';
  const transition = moves
    ? {
        transitionProperty: 'all' as const,
        transitionDuration: 200,
        transitionTimingFunction: CSS_POP,
      }
    : {};
  return (
    <Tap
      accessibilityLabel={
        label ?? (voice ? 'Record a voice message' : mode === 'save' ? 'Save' : 'Send')
      }
      accessibilityState={{ disabled }}
      disabled={disabled}
      feedback={voice ? 'selection' : 'light'}
      scaleTo={0.88}
      onPress={onPress}
      className={`h-[52px] w-[52px] items-center justify-center rounded-full ${disabled ? 'opacity-50' : ''}`}
      style={{
        backgroundImage: brandGradient(palette),
        ...(prefs.look === 'sticker' ? floating : {}),
      }}
    >
      <Animated.View
        className="absolute"
        style={{
          opacity: voice ? 1 : 0,
          transform: [{ scale: voice ? 1 : 0.4 }, { rotate: voice ? '0deg' : '-60deg' }],
          ...transition,
        }}
      >
        <Icon icon={MicIcon} size={24} color="on-primary" strokeWidth={2.4} />
      </Animated.View>
      <Animated.View
        className="absolute"
        style={{
          opacity: voice ? 0 : 1,
          transform: [{ scale: voice ? 0.4 : 1 }, { rotate: voice ? '60deg' : '0deg' }],
          ...transition,
        }}
      >
        <Icon
          icon={mode === 'save' ? BadgeCheckIcon : SendIcon}
          size={24}
          color="on-primary"
          strokeWidth={2.4}
        />
      </Animated.View>
    </Tap>
  );
}

/** The keyboard's height frame by frame (from the screen's bottom edge: it includes the
 * navigation bar, since the app draws edge to edge). */
function useKeyboardHeight(): SharedValue<number> {
  const height = useSharedValue(0);
  useKeyboardHandler(
    {
      onMove: (event) => {
        'worklet';
        height.value = event.height;
      },
      onInteractive: (event) => {
        'worklet';
        height.value = event.height;
      },
      onEnd: (event) => {
        'worklet';
        height.value = event.height;
      },
    },
    [],
  );
  return height;
}

/**
 * The space under the composer (Phase 36): the keyboard's height while it is up, the emoji
 * panel's while that is open (`reserve`), else the navigation bar's. One measure, so the
 * composer sits right on the keyboard, with no second inset added on top of it.
 */
function BottomSpace({
  reserve,
  children,
}: {
  reserve?: SharedValue<number>;
  children?: React.ReactNode;
}) {
  const insets = useSafeAreaInsets();
  const keyboard = useKeyboardHeight();
  const rest = Math.max(insets.bottom, 4);
  const style = useAnimatedStyle(() => ({
    height: Math.max(rest, keyboard.value, reserve?.value ?? 0),
  }));
  return <Animated.View style={style}>{children}</Animated.View>;
}

/** The last keyboard height seen this session: the emoji panel takes its place at that size. */
let lastKeyboardHeight = 0;

function panelHeight(windowHeight: number, bottomInset: number): number {
  if (lastKeyboardHeight > 120) return lastKeyboardHeight;
  return Math.round(Math.min(Math.max(windowHeight * 0.36, 260), 380)) + bottomInset;
}

type Panel = 'none' | 'emoji' | 'search';

function ComposerView({
  conversationId,
  replyTo,
  editing,
  names,
  onDone,
  onSent,
  onKeyboardShown,
}: {
  conversationId: string;
  replyTo: MessageRecord | undefined;
  editing: MessageRecord | undefined;
  names: (message: MessageRecord) => string;
  onDone: () => void;
  /** A message went out: the chat jumps to the newest message. */
  onSent: () => void;
  /** The keyboard or the emoji panel came up. */
  onKeyboardShown: () => void;
}) {
  const runtime = useChatRuntime();
  const { palette, floating } = useTheme();
  const { fades, moves } = useMotion();
  const insets = useSafeAreaInsets();
  const { height: windowHeight } = useWindowDimensions();
  const [text, setText] = useState('');
  const [attaching, setAttaching] = useState(false);
  const [panel, setPanelState] = useState<Panel>('none');
  const panelRef = useRef<Panel>('none');
  const reserve = useSharedValue(0);
  const input = useRef<ComponentRef<typeof NativeTextInput>>(null);
  const selection = useRef({ start: 0, end: 0 });
  const trimmed = text.trim();
  // Voice notes (Phase 40): the bar covers the field while recording, locked or in review; the
  // field stays mounted underneath, so a keyboard that was up stays up while the finger holds.
  const voice = useVoiceNote(sendVoice);
  const voiceShown = voice.phase !== 'idle' || voice.binning;
  const voiceDone = voice.phase === 'locked' || voice.phase === 'review';

  function setPanel(next: Panel) {
    panelRef.current = next;
    setPanelState(next);
  }

  useEffect(() => {
    if (editing) setText(editing.body);
  }, [editing]);

  // Once locked the finger is free: the keyboard or the emoji panel only takes room.
  useEffect(() => {
    if (!voiceDone) return;
    if (panelRef.current !== 'none') closePanel();
    if (KeyboardController.isVisible()) void KeyboardController.dismiss();
  }, [voiceDone]);

  // Once the keyboard is up, the space kept for the panel is no longer needed.
  useEffect(() => {
    const shown = KeyboardEvents.addListener('keyboardDidShow', (event) => {
      if (event.height > 120) lastKeyboardHeight = event.height;
      if (panelRef.current !== 'emoji') reserve.value = 0;
      onKeyboardShown();
    });
    return () => shown.remove();
  }, [reserve, onKeyboardShown]);

  // Back closes the search, then the panel.
  useEffect(() => {
    if (panel === 'none') return;
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      if (panelRef.current === 'search') openEmoji();
      else closePanel();
      return true;
    });
    return () => subscription.remove();
  });

  function openEmoji() {
    const height = panelHeight(windowHeight, insets.bottom);
    // With the keyboard up the panel takes its place at once; from nothing it slides up.
    reserve.value =
      KeyboardController.isVisible() || !moves ? height : withTiming(height, { duration: 220 });
    setPanel('emoji');
    void KeyboardController.dismiss({ keepFocus: true });
    setTimeout(onKeyboardShown, 260);
  }

  function openKeyboard() {
    // The panel's space stays until the keyboard is up, so nothing jumps.
    setPanel('none');
    // The field kept its focus while the panel was open, and focusing a focused field does not
    // bring the keyboard back (seen on Android 15): let go of it first.
    const field = input.current;
    field?.blur();
    requestAnimationFrame(() => field?.focus());
    setTimeout(() => {
      if (panelRef.current === 'none' && !KeyboardController.isVisible()) {
        reserve.value = moves ? withTiming(0, { duration: 200 }) : 0;
      }
    }, 700);
  }

  function closePanel() {
    setPanel('none');
    reserve.value = moves ? withTiming(0, { duration: 200 }) : 0;
  }

  function insertEmoji(emoji: string) {
    const next = insertAt(text, selection.current, emoji);
    if (next.text.length > MAX_TEXT) return;
    changeText(next.text);
    moveCaret(next.caret);
  }

  function backspace() {
    const next = deleteBefore(text, selection.current);
    changeText(next.text);
    moveCaret(next.caret);
  }

  function moveCaret(caret: number) {
    selection.current = { start: caret, end: caret };
    // After the new text reached the native field.
    requestAnimationFrame(() => input.current?.setSelection(caret, caret));
  }

  function changeText(next: string) {
    setText(next);
    if (runtime && !editing) void runtime.engine.setTyping(conversationId, next.trim() !== '');
  }

  async function attach(source: PickSource) {
    try {
      const draft = await pick(source);
      if (!draft) return;
      usePendingSend.setState({ conversationId, draft, replyTo: replyTo?.messageId });
      onDone();
      router.push('/send-attachment');
    } catch (error) {
      Alert.alert(
        'Could not attach that',
        error instanceof PickError || error instanceof SendError
          ? error.message
          : 'Try another file.',
      );
    }
  }

  function sendVoice(note: VoiceNote) {
    const reply = replyTo?.messageId;
    onDone();
    onSent();
    void (async () => {
      try {
        const draft = await makeDraft({
          uri: note.uri,
          voice: { waveform: note.waveform, durationMs: note.durationMs },
          temporary: true,
        });
        await sendDraft(
          conversationId,
          draft,
          {
            compress: false,
            imageQuality: 'standard',
            caption: '',
            ...(reply ? { replyTo: reply } : {}),
          },
          () => undefined,
        ).result;
      } catch (error) {
        Alert.alert(
          'Could not send the voice message',
          error instanceof SendError ? error.message : 'Please try again.',
        );
      }
    })();
  }

  function send() {
    if (!runtime || trimmed === '') return;
    setText('');
    selection.current = { start: 0, end: 0 };
    onDone();
    void runtime.engine.setTyping(conversationId, false);
    if (editing) {
      if (trimmed !== editing.body.trim()) {
        runtime.engine.editMessage(editing.messageId, trimmed).catch((error: unknown) => {
          failed('edit the message', error);
        });
      }
      return;
    }
    // Shown at once, even when reading older messages (Phase 36).
    onSent();
    void runtime.engine.sendText(conversationId, trimmed, {
      ...(replyTo ? { replyTo: replyTo.messageId } : {}),
    });
  }

  const context = editing ?? replyTo;
  return (
    <View>
      <View className="px-3 pb-[6px] pt-1">
        {context && (
          <Animated.View
            {...(fades ? { entering: CONTEXT_IN, exiting: CONTEXT_OUT } : {})}
            className="mb-2 flex-row items-center gap-3 rounded-xl border-l-4 border-accent bg-surface py-2 pl-3 pr-1"
          >
            <Icon icon={editing ? PencilIcon : ReplyIcon} size={18} color="accent" />
            <View className="flex-1">
              <Text className="font-bold text-accent">
                {editing ? 'Editing message' : `Replying to ${names(context)}`}
              </Text>
              <Text numberOfLines={editing ? 2 : 1} className="text-muted">
                {editing
                  ? 'Shown as “edited” on every device. The earlier text is not kept.'
                  : previewText(context)}
              </Text>
            </View>
            <IconButton
              icon={XIcon}
              label={editing ? 'Cancel editing' : 'Cancel reply'}
              size={40}
              onPress={() => {
                if (editing) setText('');
                onDone();
              }}
            />
          </Animated.View>
        )}
        <View className="flex-row items-end gap-2">
          <View
            className="min-h-[52px] flex-1 flex-row items-end rounded-2xl bg-surface pl-1 pr-1"
            importantForAccessibility={voiceShown ? 'no-hide-descendants' : 'auto'}
            style={{
              ...floating,
              backgroundColor: palette.surface,
              ...(voiceShown ? { opacity: 0, pointerEvents: 'none' as const } : {}),
            }}
          >
            {!editing && (
              <View className="h-[48px] justify-center">
                <IconButton
                  icon={PlusIcon}
                  label="Attach a photo, video or file"
                  variant="soft"
                  size={40}
                  feedback="selection"
                  disabled={!runtime}
                  onPress={() => setAttaching(true)}
                />
              </View>
            )}
            <TextInput
              ref={input}
              accessibilityLabel={editing ? 'Edited message' : 'Message'}
              placeholder="Message"
              value={text}
              maxLength={MAX_TEXT}
              multiline
              autoFocus={editing !== undefined}
              onChangeText={changeText}
              onSelectionChange={({ nativeEvent }) => {
                selection.current = nativeEvent.selection;
              }}
              // A tap on the field while the emoji panel is open brings the keyboard back.
              onPressIn={() => panelRef.current !== 'none' && openKeyboard()}
              onBlur={() => runtime && void runtime.engine.setTyping(conversationId, false)}
              className={`max-h-[140px] min-h-[48px] flex-1 py-3 text-base text-foreground ${editing ? 'pl-4' : 'pl-2'}`}
            />
            <View className="h-[48px] justify-center">
              <IconButton
                icon={panel === 'none' ? SmileIcon : KeyboardIcon}
                label={panel === 'none' ? 'Emoji' : 'Keyboard'}
                size={40}
                feedback="selection"
                onPress={() => (panel === 'none' ? openEmoji() : openKeyboard())}
              />
            </View>
          </View>
          {voiceShown && <VoiceBar voice={voice} />}
          <MicHold
            voice={voice}
            enabled={!voiceDone && !editing && trimmed === '' && !voice.screenReader && !!runtime}
          >
            <SendButton
              mode={voiceDone ? 'send' : editing ? 'save' : trimmed === '' ? 'voice' : 'send'}
              {...(voiceDone ? { label: 'Send voice message' } : {})}
              disabled={
                !runtime ||
                (editing !== undefined && trimmed === '') ||
                (voice.phase === 'review' && !voice.review)
              }
              onPress={() => {
                if (voiceDone) voice.dispatch({ type: 'send' });
                else if (trimmed === '' && !editing) {
                  // Holding records; only a screen reader's tap starts a hands-free recording.
                  if (!voice.screenReader) return;
                  if (panelRef.current !== 'none') closePanel();
                  voice.dispatch({ type: 'tap' });
                } else send();
              }}
            />
          </MicHold>
          {voice.hint && <VoiceHint text={voice.hint} />}
        </View>
        <ActionSheet
          visible={attaching}
          onClose={() => setAttaching(false)}
          title="Send or play"
          layout="tiles"
          header={attaching ? <NearbyStrip conversationId={conversationId} /> : undefined}
          actions={[
            ...PICK_ACTIONS.map(({ source, label, detail, icon }) => ({
              label,
              detail,
              icon,
              onPress: () => void attach(source),
            })),
            {
              label: 'Game',
              detail: 'Ludo, Tic-Tac-Toe, Connect Four and more',
              icon: DicesIcon,
              onPress: () => router.push({ pathname: '/game/start', params: { conversationId } }),
            },
            {
              label: 'Transfers',
              detail: 'Files going straight between phones',
              icon: ArrowDownIcon,
              onPress: () => router.push('/transfers'),
            },
          ]}
        />
      </View>
      {panel === 'search' && (
        <EmojiPanel
          height={0}
          bottomInset={0}
          searching
          onSearchingChange={(searching) => (searching ? setPanel('search') : openEmoji())}
          onPick={insertEmoji}
          onBackspace={backspace}
        />
      )}
      <BottomSpace reserve={reserve}>
        {panel === 'emoji' && (
          <View className="absolute left-0 right-0 top-0">
            <EmojiPanel
              height={panelHeight(windowHeight, insets.bottom)}
              bottomInset={insets.bottom}
              searching={false}
              onSearchingChange={(searching) => {
                if (!searching) return;
                // The search words need the keyboard; the strip sits on it.
                setPanel('search');
              }}
              onPick={insertEmoji}
              onBackspace={backspace}
            />
          </View>
        )}
      </BottomSpace>
    </View>
  );
}

/** Redraws only when its own props change, not with every change on the chat screen. */
const Composer = memo(ComposerView);

/** In place of the composer once this user left (or was removed from) a group. */
function LeftGroupNotice() {
  return (
    <View className="px-3 pb-2 pt-1">
      <View className="rounded-xl bg-surface px-4 py-3">
        <Text className="text-center text-muted">
          You&apos;re no longer a member of this group. You can read what is here, but you
          can&apos;t send or receive new messages.
        </Text>
      </View>
    </View>
  );
}

function BlockedNotice({ peerUserId, name }: { peerUserId: string; name: string }) {
  const [busy, setBusy] = useState(false);
  return (
    <View className="px-3 pb-2 pt-1">
      <View className="gap-2 rounded-xl bg-surface p-4">
        <Text className="text-center text-muted">
          You blocked {name}. You can&apos;t message each other until you unblock them.
        </Text>
        <Button
          label="Unblock"
          variant="secondary"
          loading={busy}
          onPress={() => {
            setBusy(true);
            useBlocks
              .getState()
              .unblock(peerUserId)
              .catch(() => Alert.alert('Could not unblock', 'Check your connection and try again.'))
              .finally(() => setBusy(false));
          }}
        />
      </View>
    </View>
  );
}

/** In place of the composer with someone outside the circle (Phase 37): the history stays. */
function OutsideCircleNotice({ peerUserId, name }: { peerUserId: string; name: string }) {
  const state = useCircleState(peerUserId);
  return (
    <View className="px-3 pb-2 pt-1">
      <View className="gap-3 rounded-xl bg-surface p-4">
        {state === 'none' && (
          <Text className="text-center text-muted">Add {name} to your circle to message them.</Text>
        )}
        <CircleAction userId={peerUserId} name={name} />
      </View>
    </View>
  );
}

/** Whether a neighbor continues the same sender's run of messages. */
function continuesRun(me: MessageRecord, other: TimelineItem | undefined): boolean {
  if (other?.type !== 'message' || other.message.kind === 'system') return false;
  return (
    other.message.senderUserId === me.senderUserId &&
    other.message.direction === me.direction &&
    Math.abs(other.message.sortAt - me.sortAt) < RUN_GAP_MS
  );
}

/** Timeline items (messages and day labels) in a chat's first frame: a screenful of the newest. */
const FIRST_ITEMS = 14;
/** Within this of the newest message, a new one scrolls into view. */
const AUTOSCROLL_PX = 160;
/** The floating header below the status bar: 6 px above its 58 px bar. */
const HEADER_BAR = 64;
/** Room between the newest message and the composer. */
const LIST_END_SPACE = spacing[4];
const keyOf = (item: TimelineItem) => item.key;

const DOWN_IN = {
  from: { transform: [{ scale: 0.6 }], opacity: 0 },
  to: { transform: [{ scale: 1 }], opacity: 1 },
};

/**
 * Runs `effect` whenever the screen comes into focus. A component of its own because
 * `useFocusEffect` redraws whatever calls it once navigation settles after the push: in the
 * chat itself, that drew the whole screen a second time before its first frame (ADR 0047).
 */
function FocusEffect({ effect }: { effect: () => void | (() => void) }) {
  useFocusEffect(effect);
  return null;
}

/** Memoized: the route renders again with the same params as navigation settles. */
export const ChatScreen = memo(ChatScreenView);

function ChatScreenView({
  conversationId,
  focusMessageId,
}: {
  conversationId: string;
  /** A search result to scroll to. */
  focusMessageId?: string | undefined;
}) {
  const runtime = useChatRuntime();
  const status = useConnectionStatus();
  const readReceipts = useReadReceipts();
  const { floating, palette } = useTheme();
  const { moves } = useMotion();
  const insets = useSafeAreaInsets();
  const look = useBubbleLook();
  // Both from memory (ADR 0047): the header and the messages are there on the first frame.
  const conversation = useConversationRecord(conversationId);
  const { messages, loaded, loadOlder, loadUntil, typing, ready } = useConversation(conversationId);
  // Oldest first (day labels, the unseen count), and newest first for the inverted list.
  const timeline = useMemo(() => buildTimeline(messages), [messages]);
  const items = useMemo(() => [...timeline].reverse(), [timeline]);
  if (__DEV__) openTiming.mark(conversationId, 'render', `items=${items.length}`);
  const focused = useRef(false);
  const list = useRef<FlatList<TimelineItem>>(null);
  const isGroup = conversation?.kind === 'group';
  const peerUserId = isGroup ? undefined : conversation?.peerUserId;
  const contact = useContact(peerUserId);
  const group = useGroup(isGroup ? conversationId : undefined);
  const blocked = useIsBlocked(peerUserId);
  const people = useNames();
  const name = isGroup ? group?.name || 'this group' : contactName(contact);
  // The single-message sheet (react, reply, edit, info), and the selected messages (Phase 39).
  const [selected, setSelected] = useState<MessageRecord>();
  const [selection, setSelection] = useState<string[]>([]);
  const [deleting, setDeleting] = useState<MessageRecord[]>();
  const [replyTo, setReplyTo] = useState<MessageRecord>();
  const [editing, setEditing] = useState<MessageRecord>();
  const [highlight, setHighlight] = useState<string>();
  // The header's ⋮ menu: starred messages, Clear chat (CHANGES 2026-12-06).
  const [chatMenu, setChatMenu] = useState(false);
  const stars = useStars((state) => state.byId);
  // What the header measures without a banner (its padding + the 58 px bar), so measuring it
  // does not draw the whole screen a second time before its first frame.
  const [headerHeight, setHeaderHeight] = useState(() => Math.round(insets.top + HEADER_BAR));
  const [awayFromEnd, setAwayFromEnd] = useState(false);
  // Reading the newest message, and what was newest when the reader scrolled away (Phase 36).
  const [atEnd, setAtEnd] = useState(true);
  const [seen, setSeen] = useState<SeenMark>();
  const selfUserId = runtime?.userId ?? '';

  const names = useCallback(
    (message: MessageRecord) =>
      message.senderUserId === selfUserId
        ? 'You'
        : isGroup
          ? people.name(message.senderUserId)
          : name,
    [selfUserId, name, isGroup, people],
  );

  // Whether a message could start offline (cached keys), for the offline banner (ADR 0024).
  const [offlineReachable, setOfflineReachable] = useState<boolean | null>(null);
  useEffect(() => {
    if (!runtime || !peerUserId || status === 'online') return;
    let live = true;
    void runtime.engine
      .canReachOffline(peerUserId)
      .then((reachable) => live && setOfflineReachable(reachable))
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [runtime, peerUserId, status]);

  // The recipients' device lists, fresh before the first send instead of fetched by it.
  const online = status === 'online';
  const memberIds = isGroup ? group?.members.map((m) => m.userId).join(',') : peerUserId;
  useEffect(() => {
    if (!runtime || !online || !memberIds) return;
    const warm = () =>
      void runtime.engine
        .warmDirectories([...memberIds.split(','), runtime.userId])
        .catch(() => undefined);
    warm();
    // Kept fresh while the chat stays open (lists count as stale after 5 minutes).
    const timer = setInterval(warm, 120_000);
    return () => clearInterval(timer);
  }, [runtime, online, memberIds]);

  // Reading the conversation clears its unread count (and sends read receipts if on) and its
  // notification: when the chat comes into view, and for each new message while it is.
  const markSeen = useCallback(() => {
    if (!runtime) return;
    void runtime.engine.markRead(conversationId);
    dismissChatNotification(conversationId);
  }, [runtime, conversationId]);

  // On focus (drawn by `FocusEffect`, below).
  const onFocusSeen = useCallback(() => {
    focused.current = true;
    // A chat opened from memory has its messages from the first frame, so the message count
    // below never changes on opening: focus is what marks it read.
    markSeen();
    if (peerUserId) watchPresence([peerUserId]);
    return () => {
      focused.current = false;
      watchPresence([]);
      if (runtime) void runtime.engine.setTyping(conversationId, false);
    };
  }, [runtime, conversationId, peerUserId, markSeen]);

  // A message arriving while the chat is in view is read at once.
  useEffect(() => {
    if (focused.current) markSeen();
  }, [markSeen, items.length]);

  // What the list shows, newest first (indices for scrolling to a message refer to it).
  const itemsRef = useRef(items);
  itemsRef.current = items;
  const timelineRef = useRef(timeline);
  timelineRef.current = timeline;

  useEffect(() => {
    if (atEnd) setSeen(undefined);
    else setSeen((current) => current ?? newestMark(timelineRef.current));
  }, [atEnd]);
  const unseen = atEnd ? 0 : unseenCount(timeline, seen);
  const announced = useRef(0);
  useEffect(() => {
    if (unseen > announced.current) AccessibilityInfo.announceForAccessibility(unseenLabel(unseen));
    announced.current = unseen;
  }, [unseen]);

  // Sending jumps to the newest message: now, and again once the sent one is in the list.
  const pendingJump = useRef(false);
  // The list is inverted: offset 0 is the newest message.
  const scrollToNewest = useCallback(() => {
    list.current?.scrollToOffset({ offset: 0, animated: true });
  }, []);
  const jumpToEnd = useCallback(() => {
    pendingJump.current = true;
    setSeen(newestMark(timelineRef.current));
    scrollToNewest();
  }, [scrollToNewest]);
  useEffect(() => {
    if (!pendingJump.current) return;
    pendingJump.current = false;
    requestAnimationFrame(scrollToNewest);
  }, [items.length, scrollToNewest]);
  // The keyboard or the emoji panel took space: keep the newest message in view.
  const atEndRef = useRef(atEnd);
  atEndRef.current = atEnd;
  const keepEndInView = useCallback(() => {
    if (atEndRef.current) scrollToNewest();
  }, [scrollToNewest]);
  // A message not drawn yet: scroll near it (by the average height), then to it.
  const indexRetries = useRef(0);
  const scrollToIndexFailed = useCallback(
    ({ index, averageItemLength }: { index: number; averageItemLength: number }) => {
      list.current?.scrollToOffset({ offset: averageItemLength * index, animated: false });
      if (indexRetries.current++ > 3) return;
      setTimeout(() => {
        list.current?.scrollToIndex({ index, animated: true, viewPosition: 0.5 });
      }, 120);
    },
    [],
  );
  const jumpTo = useCallback(
    async (messageId: string) => {
      if (!(await loadUntil(messageId))) return;
      // Wait a frame so the list has the loaded page.
      await new Promise((resolve) => setTimeout(resolve, 50));
      const index = itemsRef.current.findIndex((item) => item.key === messageId);
      if (index < 0) return;
      indexRetries.current = 0;
      list.current?.scrollToIndex({ index, animated: true, viewPosition: 0.5 });
      setHighlight(messageId);
      setTimeout(
        () => setHighlight((current) => (current === messageId ? undefined : current)),
        1_500,
      );
    },
    [loadUntil],
  );

  // A search result: jump once, after the first page arrived.
  const jumped = useRef<string>(undefined);
  useEffect(() => {
    if (!focusMessageId || items.length === 0 || jumped.current === focusMessageId) return;
    jumped.current = focusMessageId;
    void jumpTo(focusMessageId);
  }, [focusMessageId, items.length, jumpTo]);
  // A result picked in this chat's own search, on coming back.
  const onFocusJump = useCallback(() => {
    const target = takeJump(conversationId);
    if (target) void jumpTo(target);
  }, [conversationId, jumpTo]);

  const react = useCallback(
    (message: MessageRecord, emoji: string | null) => {
      runtime?.engine.react(message.messageId, emoji).catch((error: unknown) => {
        failed('react', error);
      });
    },
    [runtime],
  );
  // Stable, so the memoized bubbles do not redraw when the screen does.
  const quotePress = useCallback((messageId: string) => void jumpTo(messageId), [jumpTo]);
  const reply = useCallback((message: MessageRecord) => {
    setEditing(undefined);
    setReplyTo(message);
  }, []);
  // Stable, so the composer does not redraw with the screen.
  const doneComposing = useCallback(() => {
    setReplyTo(undefined);
    setEditing(undefined);
  }, []);

  const left = isGroup && group?.left === true;
  // One to one only within the circle (Phase 37); unknown until the lists load.
  const circleState = useCircleState(peerUserId);
  const outside = !isGroup && circleState !== undefined && circleState !== 'member';
  const readOnly = blocked || left || outside;

  // Selecting several messages (Phase 39): a long press starts, taps add or remove, and Back, ✕
  // or unselecting the last one stops. A message deleted meanwhile drops out.
  const picked = useMemo(() => selectedMessages(selection, loaded), [selection, loaded]);
  const selecting = picked.length > 0;
  const checkedIds = useMemo(() => new Set(picked.map((m) => m.messageId)), [picked]);
  const select = useCallback((message: MessageRecord) => {
    if (message.kind === 'system') return;
    setSelection((current) => toggleSelected(current, message.messageId));
  }, []);
  useEffect(() => {
    if (!selecting) return;
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      setSelection([]);
      return true;
    });
    return () => subscription.remove();
  }, [selecting]);
  // Back from Forward: say what went.
  const onFocusForwarded = useCallback(() => {
    const notice = takeForwardNotice();
    if (notice) toast(notice);
  }, []);

  const one = picked.length === 1 ? picked[0] : undefined;
  // Save to Downloads: in the bar while one message is selected, and in its More sheet.
  const savable = useSavableFile(one ?? selected);
  const canSave = savable !== undefined && canSaveToDownloads();
  const copyCount = picked.filter(copyable).length;
  const canForward = selecting && picked.every(forwardable) && !blocked;
  async function copySelection() {
    const copied = await copyToClipboard(copyText(picked, people));
    if (!copied) {
      toast('Copying needs the latest app build');
      return;
    }
    toast(copyCount === 1 ? 'Copied' : `${copyCount} messages copied`);
    setSelection([]);
  }
  function forwardSelection() {
    router.push({
      pathname: '/forward',
      params: { messageIds: picked.map((m) => m.messageId).join(',') },
    });
    setSelection([]);
  }

  // Stars (CHANGES 2026-12-06): the bar's star stars the selection, or unstars it when every one
  // is starred already. Kept on this phone only.
  const isStarredHere = useCallback((id: string) => stars[id] !== undefined, [stars]);
  const starring = starAction(picked, isStarredHere);
  function star(messages: readonly MessageRecord[], action: 'star' | 'unstar') {
    setStarred(messages, action === 'star');
    haptic('light');
    toast(starNotice(action, messages.filter(starrable).length));
    setSelection([]);
  }

  // Clear chat (CHANGES 2026-12-06): "delete for me" of every message and its files; the chat
  // stays in the list. Starred messages stay too unless the user says to delete them.
  function clearChat() {
    if (!runtime) return;
    const starredHere = starredIn(conversationId);
    const prompt = clearChatPrompt(starredHere.length, 'phone');
    const clear = (keep: readonly string[]) => {
      setSelection([]);
      setReplyTo(undefined);
      setEditing(undefined);
      runtime.engine.clearConversation(conversationId, { keep }).then(
        (removed) => toast(removed.length === 0 ? 'Nothing to clear' : 'Chat cleared'),
        (error: unknown) => failed('clear the chat', error),
      );
    };
    // Android shows three buttons as neutral, negative, positive (left to right).
    Alert.alert(
      prompt.title,
      prompt.message,
      prompt.askKeep
        ? [
            { text: 'Cancel', style: 'cancel' },
            { text: 'No, keep them', onPress: () => clear(starredHere) },
            { text: 'Yes, delete', style: 'destructive', onPress: () => clear([]) },
          ]
        : [
            { text: 'Cancel', style: 'cancel' },
            { text: 'Clear chat', style: 'destructive', onPress: () => clear([]) },
          ],
    );
  }

  // Back always lands on the chat list (CHANGES 2026-12-06), whatever opened the chat: a
  // notification, a contact, search, a game. Selecting messages takes Back first.
  const selectingRef = useRef(selecting);
  selectingRef.current = selecting;
  const onFocusBack = useCallback(() => {
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      if (selectingRef.current) setSelection([]);
      else backToChatList();
      return true;
    });
    return () => subscription.remove();
  }, []);

  const renderItem = useCallback(
    ({ item, index }: { item: TimelineItem; index: number }) =>
      item.type === 'day' ? (
        <View className="my-3 self-center rounded-full bg-surface/90 px-3 py-1">
          <Text className="text-xs font-bold text-muted">{item.label}</Text>
        </View>
      ) : (
        <Bubble
          message={item.message}
          online={status === 'online'}
          readReceipts={readReceipts}
          isGroup={isGroup}
          people={people}
          selfUserId={selfUserId}
          look={look}
          loaded={loaded}
          names={names}
          highlighted={highlight === item.message.messageId}
          // Newest first: the message above is the next item, the one below the previous.
          first={!continuesRun(item.message, items[index + 1])}
          last={!continuesRun(item.message, items[index - 1])}
          // Scrolling back to it later must not replay the entrance.
          fresh={Date.now() - item.message.sortAt < 1_200}
          starred={stars[item.message.messageId] !== undefined}
          readOnly={readOnly}
          selecting={selecting}
          checked={checkedIds.has(item.message.messageId)}
          onSelect={select}
          onQuotePress={quotePress}
          onReact={react}
          onReply={reply}
        />
      ),
    [
      items,
      status,
      readReceipts,
      isGroup,
      people,
      selfUserId,
      look,
      loaded,
      names,
      highlight,
      stars,
      readOnly,
      quotePress,
      react,
      reply,
      selecting,
      checkedIds,
      select,
    ],
  );

  // The single message's sheet ("More" while one is selected): acting on it stops selecting.
  const actions: SheetAction[] = [];
  if (selected && runtime) {
    const message = selected;
    if (canReact(message) && !readOnly) {
      actions.push({
        label: 'Reply',
        icon: ReplyIcon,
        onPress: () => {
          setSelection([]);
          setEditing(undefined);
          setReplyTo(message);
        },
      });
    }
    if (runtime.engine.canEdit(message) && !left && !outside) {
      actions.push({
        label: 'Edit',
        icon: PencilIcon,
        onPress: () => {
          setSelection([]);
          setReplyTo(undefined);
          setEditing(message);
        },
      });
    }
    if (message.direction === 'out' && message.kind !== 'deleted') {
      actions.push({
        label: 'Message info',
        icon: InfoIcon,
        onPress: () => {
          setSelection([]);
          router.push({
            pathname: '/message-info/[messageId]',
            params: { messageId: message.messageId },
          });
        },
      });
    }
    if (savable && canSave) {
      actions.push({
        label: 'Save to Downloads',
        icon: DownloadIcon,
        onPress: () => {
          setSelection([]);
          void saveToDownloadsAndTell(savable);
        },
      });
    }
    if (starrable(message)) {
      const on = stars[message.messageId] !== undefined;
      actions.push({
        label: on ? 'Unstar' : 'Star',
        icon: on ? StarOffIcon : StarIcon,
        onPress: () => star([message], on ? 'unstar' : 'star'),
      });
    }
    actions.push({
      label: 'Delete…',
      icon: Trash2Icon,
      destructive: true,
      onPress: () => setDeleting([message]),
    });
  }

  // The header's ⋮ menu.
  const starredHereCount = useMemo(
    () => Object.values(stars).filter((e) => e.conversationId === conversationId).length,
    [stars, conversationId],
  );
  const chatActions: SheetAction[] = [
    {
      label: 'Starred messages',
      icon: StarIcon,
      detail:
        starredHereCount === 0
          ? 'None yet. Long press a message and tap the star.'
          : `${starredHereCount} in this chat`,
      onPress: () => router.push({ pathname: '/starred', params: { conversationId } }),
    },
    {
      label: 'Clear chat…',
      icon: EraserIcon,
      detail: 'Deletes every message and file here from this phone. The chat stays.',
      destructive: true,
      onPress: clearChat,
    },
  ];
  const mine = selected?.reactions.find((r) => r.userId === selfUserId)?.emoji ?? null;

  const deleteActions: SheetAction[] = [];
  let deleteNote: string | undefined;
  if (deleting && deleting.length > 0 && runtime) {
    const many = deleting.length > 1;
    const ids = deleting.map((m) => m.messageId);
    const it = many ? 'them' : 'it';
    deleteActions.push({
      label: 'Delete for me',
      detail: isGroup
        ? `Removes ${it} from this phone only. The other members keep their copies.`
        : `Removes ${it} from this phone only. ${name} keeps ${many ? 'their copies' : 'their copy'}.`,
      destructive: true,
      onPress: () => {
        setSelection([]);
        void runtime.engine.deleteForMe(ids);
      },
    });
    // Every one must be this user's own and inside the window; otherwise say why (Phase 39).
    const check = deleteForEveryoneCheck(deleting, selfUserId, OP_RULES, Date.now());
    if (left || outside) {
      // Nothing can reach the others from here.
    } else if (check.allowed && deleting.every((m) => runtime.engine.canDeleteForEveryone(m))) {
      deleteActions.push({
        label: 'Delete for everyone',
        detail: `Asks every copy to be removed. It can't erase screenshots, exports, notifications or copies already saved elsewhere.`,
        destructive: true,
        onPress: () => {
          setSelection([]);
          const done = many
            ? runtime.engine.deleteManyForEveryone(ids)
            : runtime.engine.deleteForEveryone(ids[0] ?? '');
          done.catch((error: unknown) => {
            failed(
              many ? 'delete the messages for everyone' : 'delete the message for everyone',
              error,
            );
          });
        },
      });
    } else if (!check.allowed) {
      deleteNote = check.reason;
    }
  }

  return (
    <View className="flex-1 bg-background">
      <Wallpaper />
      <View className="flex-1">
        <View className="flex-1">
          {/* Inverted, as chats are: it starts at the newest message, and its first frame
              already holds the newest screenful, drawn with the screen itself (ADR 0047). */}
          <FlatList
            ref={list}
            inverted
            data={items}
            keyExtractor={keyOf}
            renderItem={renderItem}
            initialNumToRender={FIRST_ITEMS}
            maxToRenderPerBatch={8}
            windowSize={9}
            // New messages come into view at the end; a reader further up keeps their place.
            maintainVisibleContentPosition={{
              minIndexForVisible: 0,
              autoscrollToTopThreshold: AUTOSCROLL_PX,
            }}
            onEndReached={() => void loadOlder()}
            onEndReachedThreshold={0.5}
            onScrollToIndexFailed={scrollToIndexFailed}
            onLayout={() => {
              openTiming.mark(conversationId, 'list drawn', `items=${items.length}`);
              openTiming.done(conversationId);
            }}
            scrollEventThrottle={32}
            onScroll={({ nativeEvent: { contentOffset, layoutMeasurement } }) => {
              // Set only when they flip, so scrolling does not re-render the screen. "At the
              // end" is where the list itself scrolls new messages into view.
              setAwayFromEnd(contentOffset.y > 480);
              setAtEnd(contentOffset.y <= Math.max(AUTOSCROLL_PX, layoutMeasurement.height * 0.2));
            }}
            // Inverted: the top padding is drawn at the bottom, the bottom one under the header.
            contentContainerStyle={{ paddingTop: LIST_END_SPACE, paddingBottom: headerHeight + 8 }}
          />
          {/* Only once the store was read: an unread chat must not flash "Just you two". */}
          {ready && items.length === 0 && (
            <View
              className="absolute bottom-0 left-0 right-0 justify-center"
              style={{ top: headerHeight }}
            >
              <EmptyState
                icon={LockIcon}
                title="Just you two"
                message={
                  isGroup
                    ? `Messages in ${name} are end-to-end encrypted for its members. No one else, not even PingDost, can read them.`
                    : `Messages with ${name} are end-to-end encrypted. No one else, not even PingDost, can read them.`
                }
              />
            </View>
          )}
          {unseen > 0 ? (
            <Animated.View
              className="absolute bottom-3 self-center"
              accessibilityLiveRegion="polite"
              style={
                moves
                  ? {
                      animationName: DOWN_IN,
                      animationDuration: 200,
                      animationTimingFunction: CSS_POP,
                    }
                  : undefined
              }
            >
              <Tap
                accessibilityLabel={`${unseenLabel(unseen)}. Show them`}
                feedback="selection"
                onPress={jumpToEnd}
                className="h-[40px] flex-row items-center gap-2 rounded-full px-4"
                style={{ backgroundImage: brandGradient(palette), ...floating }}
              >
                <Icon icon={ArrowDownIcon} size={18} color="on-primary" strokeWidth={2.6} />
                <Text className="font-bold text-on-primary">{unseenLabel(unseen)}</Text>
              </Tap>
            </Animated.View>
          ) : (
            awayFromEnd && (
              <Animated.View
                className="absolute bottom-3 right-3"
                style={
                  moves
                    ? {
                        animationName: DOWN_IN,
                        animationDuration: 200,
                        animationTimingFunction: CSS_POP,
                      }
                    : undefined
                }
              >
                <IconButton
                  icon={ArrowDownIcon}
                  label="Jump to the latest message"
                  variant="surface"
                  feedback="selection"
                  onPress={jumpToEnd}
                />
              </Animated.View>
            )
          )}
        </View>
        {typing && !blocked && (
          <View
            accessibilityLiveRegion="polite"
            accessibilityLabel={`${name} is typing`}
            className="ml-3 mt-1 self-start rounded-xl px-4 py-3"
            style={{ backgroundColor: palette['bubble-in'] }}
          >
            <TypingDots />
          </View>
        )}
        {left ? (
          <>
            <LeftGroupNotice />
            <BottomSpace />
          </>
        ) : blocked && peerUserId ? (
          <>
            <BlockedNotice peerUserId={peerUserId} name={name} />
            <BottomSpace />
          </>
        ) : outside && peerUserId ? (
          <>
            <OutsideCircleNotice peerUserId={peerUserId} name={name} />
            <BottomSpace />
          </>
        ) : (
          <Composer
            conversationId={conversationId}
            replyTo={replyTo}
            editing={editing}
            names={names}
            onDone={doneComposing}
            onSent={jumpToEnd}
            onKeyboardShown={keepEndInView}
          />
        )}
      </View>

      <StatusBarBand />
      <FocusEffect effect={onFocusSeen} />
      <FocusEffect effect={onFocusJump} />
      <FocusEffect effect={onFocusForwarded} />
      <FocusEffect effect={onFocusBack} />

      {/* Floats over the messages, which scroll under it. */}
      <View
        className="absolute left-3 right-3 top-0 gap-2"
        pointerEvents="box-none"
        style={{ paddingTop: insets.top + 6 }}
        onLayout={(event) => setHeaderHeight(Math.round(event.nativeEvent.layout.height))}
      >
        <View
          className="min-h-[58px] flex-row items-center gap-1 rounded-2xl bg-surface px-1 py-1"
          style={floating}
        >
          {selecting ? (
            // Selection mode (Phase 39): the count and what can be done with the selection.
            <>
              <IconButton
                icon={XIcon}
                label="Stop selecting"
                size={40}
                onPress={() => setSelection([])}
              />
              <Text
                accessibilityLabel={`${picked.length} selected`}
                accessibilityLiveRegion="polite"
                className="flex-1 pl-1 text-lg font-bold text-foreground"
              >
                {picked.length}
              </Text>
              {one && canReact(one) && !readOnly && (
                <IconButton
                  icon={ReplyIcon}
                  label="Reply"
                  size={40}
                  onPress={() => {
                    setSelection([]);
                    setEditing(undefined);
                    setReplyTo(one);
                  }}
                />
              )}
              {starring && (
                <IconButton
                  icon={starring === 'unstar' ? StarOffIcon : StarIcon}
                  label={starring === 'unstar' ? 'Unstar' : 'Star'}
                  size={40}
                  onPress={() => star(picked, starring)}
                />
              )}
              {copyCount > 0 && (
                <IconButton
                  icon={CopyIcon}
                  label="Copy"
                  size={40}
                  onPress={() => void copySelection()}
                />
              )}
              {canForward && (
                <IconButton
                  icon={ForwardIcon}
                  label="Forward"
                  size={40}
                  onPress={forwardSelection}
                />
              )}
              {one && canSave && (
                <IconButton
                  icon={DownloadIcon}
                  label="Save to Downloads"
                  size={40}
                  onPress={() => {
                    setSelection([]);
                    void saveToDownloadsAndTell(savable);
                  }}
                />
              )}
              <IconButton
                icon={Trash2Icon}
                label="Delete"
                size={40}
                onPress={() => setDeleting(picked)}
              />
              {one && (
                <IconButton
                  icon={EllipsisVerticalIcon}
                  label="More actions"
                  size={40}
                  onPress={() => setSelected(one)}
                />
              )}
            </>
          ) : (
            <>
              <IconButton
                icon={ArrowLeftIcon}
                label="Back to chats"
                size={40}
                onPress={backToChatList}
              />
              {isGroup ? (
                <GroupIdentity groupId={conversationId} />
              ) : (
                <PeerIdentity peerUserId={peerUserId} />
              )}
              {/* Direct chats only: groups have no call actions (REQ §19.5). */}
              {callActionsFor(conversation, {
                blocked,
                inCircle: circleState === undefined ? undefined : circleState === 'member',
              }).map((kind) => (
                <IconButton
                  key={kind}
                  icon={kind === 'video' ? VideoIcon : PhoneIcon}
                  label={kind === 'video' ? 'Video call' : 'Voice call'}
                  size={40}
                  disabled={!peerUserId}
                  feedback="selection"
                  onPress={() => {
                    if (!peerUserId) return;
                    void dial(peerUserId, kind === 'video').then((started) => {
                      if (started) router.push('/call');
                      else if (useCalls.getState().notice) {
                        Alert.alert('Call', useCalls.getState().notice ?? '');
                      }
                    });
                  }}
                />
              ))}
              <IconButton
                icon={SearchIcon}
                label="Search this chat"
                size={40}
                onPress={() => router.push({ pathname: '/search', params: { conversationId } })}
              />
              <IconButton
                icon={EllipsisVerticalIcon}
                label="More chat options"
                size={40}
                onPress={() => setChatMenu(true)}
              />
            </>
          )}
        </View>
        <OfflineBanner
          peer={peerUserId ? { userId: peerUserId, name, reachable: offlineReachable } : undefined}
        />
        {!selecting && <BackToGamePill conversationId={conversationId} />}
      </View>

      <ActionSheet
        visible={selected !== undefined}
        onClose={() => setSelected(undefined)}
        {...(selected ? { title: previewText(selected, people) } : {})}
        header={
          selected && canReact(selected) && !readOnly ? (
            <View className="flex-row justify-around px-1 pb-2">
              {quickReactions.map((emoji, index) => (
                <Animated.View
                  key={emoji}
                  style={
                    moves
                      ? {
                          animationName: REACTION_POP,
                          animationDuration: 260,
                          animationDelay: index * 30,
                          animationFillMode: 'both',
                          animationTimingFunction: CSS_POP,
                        }
                      : undefined
                  }
                >
                  <Tap
                    accessibilityLabel={mine === emoji ? `Remove ${emoji}` : `React ${emoji}`}
                    feedback="selection"
                    scaleTo={0.8}
                    onPress={() => {
                      const message = selected;
                      setSelected(undefined);
                      setSelection([]);
                      react(message, mine === emoji ? null : emoji);
                    }}
                    className={`h-12 w-12 items-center justify-center rounded-full ${
                      mine === emoji ? 'bg-accent/20' : ''
                    }`}
                  >
                    <Text className="text-2xl">{emoji}</Text>
                  </Tap>
                </Animated.View>
              ))}
            </View>
          ) : undefined
        }
        actions={actions}
      />
      <ActionSheet
        visible={deleting !== undefined}
        onClose={() => setDeleting(undefined)}
        title={
          deleting && deleting.length > 1
            ? `Delete ${deleting.length} messages?`
            : 'Delete this message?'
        }
        header={
          deleteNote ? (
            <Text className="px-2 pb-2 text-muted" accessibilityLiveRegion="polite">
              {deleteNote}
            </Text>
          ) : undefined
        }
        actions={deleteActions}
      />
      <ActionSheet
        visible={chatMenu}
        onClose={() => setChatMenu(false)}
        title={name}
        actions={chatActions}
      />
    </View>
  );
}
