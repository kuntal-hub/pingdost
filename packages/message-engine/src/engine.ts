/**
 * The message engine (REQ §4.3, §8): platform- and transport-neutral. A UI talks only to
 * this class; storage comes in as an `EngineStore`, the network as a transport (router) and
 * the key directory API.
 *
 * - `sendText` stores the message (UUIDv7) and its outbox entry before any network call.
 * - States follow REQ §8.3: "delivered" only on an E2EE receipt from a recipient device.
 * - Messages without a receipt by createdAt + max retention become `expired_undelivered`.
 * - Typing is transient: relayed in memory, never stored, and off with the privacy toggle.
 * - Edits, deletes and reactions are applied here first, then sent to the peer's and this
 *   user's other devices as control Contents (`features/ops.ts`, ADR 0014).
 * - Read receipts go out when the user opens the chat, only while the toggle is on.
 */
import {
  bytesToUuid,
  create,
  directConversationIdFor,
  encodeGame,
  envelopeIdFor,
  GameSchema,
  toBase64,
  uuidToBytes,
  uuidv7,
  type AttachmentManifest,
  type CallSignalData,
  type FileSignalData,
  type IncomingCallSignal,
  type IncomingFileSignal,
  type MessageInitShape,
} from '@pingdost/protocol';
import { MessageState } from '@pingdost/shared-types';
import type { Route, SendResult } from '@pingdost/transport';

import { attachmentContentFor, readAttachment } from './attachments';
import { CallSignals, type CallHistoryEntry } from './calls';
import { buildContent, textContentFor } from './content';
import { EngineCore, type ConversationEvent, type EngineEvent, type EngineOptions } from './core';
import { MessageActionError } from './errors';
import {
  applyOp,
  canDeleteForEveryone,
  canEdit,
  canReact,
  isValidReaction,
  type Op,
} from './features/ops';
import { FileSignals } from './files';
import { gameCardBody, nextGameRecord } from './games';
import { GroupManager, type GroupInfo } from './groups/manager';
import { FALLBACK_KEY_MAX_AGE_MS, publishKeys, type PublishKeysResult } from './keys';
import { Outbox } from './outbox';
import { Receiver } from './receive';
import { advance, SETTLED_STATES } from './states';
import type {
  ConversationRecord,
  DeliveryRecord,
  DirectoryRecord,
  FanoutItem,
  GameEventRecord,
  GameRecord,
  GroupRecord,
  MessageCursor,
  MessageRecord,
  OutboxItem,
  ReceiptItem,
  WriteBatch,
} from './store';
import {
  HistorySync,
  type HistorySyncStatus,
  type SyncSendProgress,
  type SyncWindow,
} from './sync';

/** Who a conversation's messages go to: the peer, or the group's members. */
interface Audience {
  recipientUserIds: string[];
  /** Direct: the peer named in each Content header. */
  peerUserId?: string;
  groupId?: string;
}

export { MessageActionError };

/** Seen IDs outlive the longest an envelope can stay in a mailbox, plus a margin. */
const SEEN_MARGIN_MS = 86_400_000;
/** An outgoing typing "active" is refreshed at most this often. */
const TYPING_REFRESH_MS = 3_000;
const FALLBACK_ROTATED_AT = 'engine.fallbackKeyRotatedAt';

export interface ContactInfo {
  directory: DirectoryRecord | undefined;
  /** The user verified the current account identity key (QR or safety number). */
  verified: boolean;
}

/** What an op stores and sends for its target. */
type OpMaker = (targetMessageId: string) => {
  body: string;
  remove: boolean;
  content: Parameters<typeof buildContent>[1];
};

const deleteContent: OpMaker = (target) => ({
  body: '',
  remove: false,
  content: { case: 'delete', value: { targetMessageId: uuidToBytes(target) } },
});

/** Chats one forward may go to at once (Phase 39). */
export const MAX_FORWARD_TARGETS = 5;

export class MessageEngine {
  readonly #core: EngineCore;
  readonly #outbox: Outbox;
  readonly #receiver: Receiver;
  readonly #groups: GroupManager;
  readonly #sync: HistorySync;
  readonly #calls: CallSignals;
  readonly #files: FileSignals;
  readonly #unsubscribe: (() => void)[] = [];
  #sweepTimer: ReturnType<typeof setInterval> | undefined;
  readonly #typingTimers = new Map<string, ReturnType<typeof setTimeout>>();
  readonly #typingSentAt = new Map<string, number>();
  #started = false;

  constructor(options: EngineOptions) {
    this.#core = new EngineCore(options);
    this.#outbox = new Outbox(this.#core);
    this.#receiver = new Receiver(this.#core, this.#outbox);
    this.#groups = new GroupManager(this.#core, this.#outbox);
    this.#core.groupSync = (groupId) => this.#groups.sync(groupId);
    this.#sync = new HistorySync(this.#core, options.historySync ?? {}, {
      undecryptable: (sender, sessionId) => this.#receiver.undecryptable(sender, sessionId),
      groupsArrived: (groupIds) => {
        for (const groupId of groupIds)
          void this.#receiver.retryHeld(groupId).catch(() => undefined);
      },
    });
    this.#calls = new CallSignals(this.#core, this.#sync.channel);
    this.#files = new FileSignals(this.#core, this.#sync.channel);
  }

  get self(): EngineOptions['self'] {
    return this.#core.self;
  }

  /** Recovers from a crash mid-send, then listens to the transport and drains the outbox. */
  async start(): Promise<void> {
    if (this.#started) return;
    this.#started = true;
    const core = this.#core;
    await this.#recover();
    const { transport } = core.options;
    this.#unsubscribe.push(
      transport.onPacket((packet, ack) => this.#receiver.handle(packet, ack)),
      transport.status$.subscribe((status) => {
        // Connected: a route appeared, so what waited for one goes now, backoff or not.
        if (status === 'online') this.#outbox.routesChanged();
        if (status !== 'connecting') this.#sync.sink.connection(status === 'online');
      }),
    );
    if (transport.onTyping) {
      this.#unsubscribe.push(transport.onTyping((typing) => void this.#onTyping(typing)));
    }
    if (transport.onEphemeral) {
      this.#unsubscribe.push(
        transport.onEphemeral((packet) =>
          this.#sync.receive(packet, async (received) => {
            if (received.content.body.case === 'fileTransfer') await this.#files.handle(received);
            else await this.#calls.handle(received);
          }),
        ),
      );
    }
    if (transport.onRoutesChanged) {
      // The Internet came back or a nearby contact proved its key (ADR 0024).
      this.#unsubscribe.push(transport.onRoutesChanged(() => this.#outbox.routesChanged()));
    }
    if (transport.onRelayed) {
      // Mesh relays accepted an envelope this phone holds (ADR 0025): `relayed`.
      this.#unsubscribe.push(
        transport.onRelayed(({ envelopeId, relays }) => {
          this.#outbox.relayed(envelopeId, relays).catch((error: unknown) => {
            core.log('error', 'relayed update failed', { error: String(error) });
          });
        }),
      );
    }
    this.#sweepTimer = setInterval(() => void this.#sweep(), core.settings.expirySweepMs);
    await this.#sweep();
    this.#outbox.start();
    // A browser resumes (or starts) its history sync (ADR 0021).
    void this.#sync.sink
      .start()
      .catch((error: unknown) =>
        core.log('warn', 'history sync did not start', { error: String(error) }),
      );
    // Removals the server knows of (e.g. while this device was off), in the background.
    if (core.options.api.groups) void this.#groups.syncAll().catch(() => undefined);
  }

  /** Stops listening and waits for in-flight work. The store keeps the outbox for next time. */
  async stop(): Promise<void> {
    if (!this.#started) return;
    this.#started = false;
    for (const unsubscribe of this.#unsubscribe.splice(0)) unsubscribe();
    clearInterval(this.#sweepTimer);
    for (const timer of this.#typingTimers.values()) clearTimeout(timer);
    this.#typingTimers.clear();
    this.#receiver.dispose();
    this.#sync.sink.stop();
    await this.#outbox.stop();
    await this.#receiver.idle();
    await this.#sync.idle();
    await this.#core.mutex.run(() => undefined);
    this.#core.dispose();
  }

  /** Resolves when queued incoming packets are handled (tests and the sim client). */
  async idle(): Promise<void> {
    await this.#receiver.idle();
    await this.#sync.idle();
  }

  // History sync (ADR 0021)

  /** This browser's history sync from the phone. */
  historySyncStatus(): Promise<HistorySyncStatus> {
    return Promise.resolve(this.#sync.sink.status);
  }

  onHistorySync(listener: (status: HistorySyncStatus) => void): () => void {
    return this.#sync.sink.onStatus(listener);
  }

  /** Asks the phone for the recent window again (a new sync). */
  syncHistory(window?: SyncWindow): Promise<void> {
    return this.#sync.sink.syncRecent(window);
  }

  pauseHistorySync(): Promise<void> {
    return this.#sync.sink.pause();
  }

  resumeHistorySync(): Promise<void> {
    return this.#sync.sink.resume();
  }

  /** "Load older messages from phone": one conversation, older than `before`. */
  loadOlderFromPhone(conversationId: string, before: MessageCursor | null): Promise<void> {
    return this.#sync.sink.loadOlder(conversationId, before);
  }

  /** Part of an attachment's ciphertext, from the phone's copy (throws `SyncError`). */
  fetchFromPhone(
    attachmentId: string,
    offset: number,
    length?: number,
  ): Promise<{ data: Uint8Array; totalSize: number }> {
    return this.#sync.sink.fetchFilePart(attachmentId, offset, length);
  }

  /** The phone's syncs to linked browsers (Linked devices). */
  async historySendProgress(): Promise<SyncSendProgress[]> {
    const devices = await this.#sync.channel.ownDevices();
    return this.#sync.source.progress(devices.map((d) => d.deviceId));
  }

  onHistorySendProgress(listener: () => void): () => void {
    return this.#sync.source.onProgress(listener);
  }

  // Calls (ADR 0028)

  /** The devices a call to `userId` rings (all of them; the first to answer takes it). */
  callDevices(userId: string): Promise<string[]> {
    return this.#calls.devices(userId);
  }

  /** E2EE call signaling to one device of a direct contact, relayed in memory only. */
  sendCallSignal(userId: string, deviceId: string, signal: CallSignalData): Promise<SendResult> {
    return this.#calls.send(userId, deviceId, signal);
  }

  /** Signals from contacts' devices, already bound to this device and the sender's. */
  onCallSignal(listener: (signal: IncomingCallSignal) => void): () => void {
    return this.#calls.on(listener);
  }

  /** This device's call history, newest first (it never leaves the device). */
  callHistory(): Promise<CallHistoryEntry[]> {
    return this.#calls.history();
  }

  recordCall(entry: CallHistoryEntry): Promise<void> {
    return this.#calls.record(entry);
  }

  clearCallHistory(): Promise<void> {
    return this.#calls.clearHistory();
  }

  // Direct files (ADR 0056)

  /** E2EE file signaling to one device of a user in the signal's conversation, relayed only. */
  sendFileSignal(userId: string, deviceId: string, signal: FileSignalData): Promise<SendResult> {
    return this.#files.send(userId, deviceId, signal);
  }

  /** Signals bound to this device, from a member of the conversation they name. */
  onFileSignal(listener: (signal: IncomingFileSignal) => void): () => void {
    return this.#files.on(listener);
  }

  /** Whether `userId` belongs to `conversationId` (own user, the direct peer, a member). */
  mayShareFile(userId: string, conversationId: string): Promise<boolean> {
    return this.#files.mayShare(userId, conversationId);
  }

  /**
   * The users and their verified devices that may pull a direct file sent in this chat now
   * (this user's other devices included), for the source's offer.
   */
  async directRecipients(conversationId: string): Promise<{ userId: string; deviceId: string }[]> {
    const core = this.#core;
    const conversation = await core.store.getConversation(conversationId);
    if (!conversation) throw new MessageActionError('not_found', 'unknown conversation');
    const audience = await this.#audience(conversation);
    const out: { userId: string; deviceId: string }[] = [];
    for (const userId of audience.recipientUserIds) {
      const lookup = await core.directoryFor(userId, core.settings.directoryMaxAgeMs);
      if (lookup.status === 'unavailable') throw new Error('key directory unavailable');
      if (lookup.status === 'not_found') continue;
      for (const device of lookup.record.devices) {
        if (device.deviceId !== core.self.deviceId) out.push({ userId, deviceId: device.deviceId });
      }
    }
    return out;
  }

  /**
   * The other phones this chat's messages go to, from the cached key directory only (no network,
   * so it works with no Internet): the app keeps those in Bluetooth range for Wi-Fi Direct
   * (ADR 0056 §8). This user's own other phones are included; browsers are not.
   */
  async cachedRecipientPhones(
    conversationId: string,
  ): Promise<{ userId: string; deviceId: string }[]> {
    const core = this.#core;
    const conversation = await core.store.getConversation(conversationId);
    if (!conversation) throw new MessageActionError('not_found', 'unknown conversation');
    const audience = await this.#audience(conversation);
    const out: { userId: string; deviceId: string }[] = [];
    for (const userId of new Set(audience.recipientUserIds)) {
      const directory = await core.store.getDirectory(userId);
      for (const device of directory?.devices ?? []) {
        if (device.platform === 'web' || device.deviceId === core.self.deviceId) continue;
        out.push({ userId, deviceId: device.deviceId });
      }
    }
    return out;
  }

  // Games (ADR 0049)

  /**
   * Sends a game event to everyone in the conversation and this user's other devices, as a
   * control item like a reaction, and stores it here. A `create` takes its own message ID as
   * the game ID and files the invitation card. `seatSeed` (this device's seat secret, base64)
   * is kept with the game in the same write and never sent.
   */
  async sendGameEvent(
    conversationId: string,
    game: MessageInitShape<typeof GameSchema>,
    options: { seatSeed?: string; to?: { userId: string; deviceId: string } } = {},
  ): Promise<GameEventRecord> {
    if (options.to) return this.#sendPrivateGameEvent(conversationId, game, options.to);
    const core = this.#core;
    const sent = await core.mutex.run(async () => {
      const conversation = await core.store.getConversation(conversationId);
      if (!conversation) throw new MessageActionError('not_found', 'unknown conversation');
      const audience = await this.#audience(conversation);
      const now = core.now();
      const eventId = uuidv7();
      const value = create(GameSchema, game);
      if (value.event.case === 'create') value.gameId = uuidToBytes(eventId);
      const gameId = bytesToUuid(value.gameId);
      const existing = await core.store.getGame(gameId);
      if (existing && existing.conversationId !== conversationId) {
        throw new MessageActionError('invalid', 'the game belongs to another chat');
      }
      // Throws on an event that breaks the wire rules: nothing is stored then.
      const content = buildContent(
        {
          messageId: eventId,
          conversationId,
          senderUserId: core.self.userId,
          ...(audience.peerUserId ? { recipientUserId: audience.peerUserId } : {}),
          sentAt: now,
        },
        { case: 'game', value },
        core.settings.envelopeMaxBytes,
      );
      const record = nextGameRecord(
        existing,
        value,
        { gameId, conversationId, senderUserId: core.self.userId, sentAt: now },
        now,
      );
      if (options.seatSeed) record.seatSeed = options.seatSeed;
      const event: GameEventRecord = {
        eventId,
        gameId,
        conversationId,
        senderUserId: core.self.userId,
        senderDeviceId: core.self.deviceId,
        sentAt: now,
        receivedAt: now,
        payload: toBase64(encodeGame(value)),
      };
      const batch: WriteBatch = {
        games: [record],
        gameEvents: [event],
        outbox: [this.#controlFanout(eventId, conversation, audience, content, now)],
      };
      if (value.event.case === 'create') {
        // The invitation card: no delivery ticks (control items carry no delivery state).
        batch.messages = [
          {
            messageId: eventId,
            conversationId,
            senderUserId: core.self.userId,
            senderDeviceId: core.self.deviceId,
            direction: 'out',
            kind: 'game',
            body: gameCardBody(gameId, record.gameType),
            attachment: null,
            replyTo: null,
            sentAt: now,
            sortAt: now,
            createdAt: now,
            state: null,
            expiresAt: null,
            editedAt: null,
            editId: null,
            deletedAt: null,
            readAt: now,
            reactions: [],
          },
        ];
        batch.conversations = [
          {
            ...conversation,
            updatedAt: Math.max(conversation.updatedAt, now),
            lastMessageId: eventId,
          },
        ];
      }
      await core.commit(batch);
      return event;
    });
    this.#outbox.kick();
    return sent;
  }

  /**
   * A private game event (ADR 0052: a hand dealt to one seat) to one device only, over Olm with
   * a direct header, like a receipt. It is not stored here: the dealer can work it out again.
   */
  async #sendPrivateGameEvent(
    conversationId: string,
    game: MessageInitShape<typeof GameSchema>,
    to: { userId: string; deviceId: string },
  ): Promise<GameEventRecord> {
    const core = this.#core;
    const value = create(GameSchema, game);
    if (value.event.case !== 'deal') {
      throw new MessageActionError('invalid', 'only a deal goes to one device');
    }
    if (to.userId === core.self.userId) {
      throw new MessageActionError('invalid', 'a deal goes to another person');
    }
    const gameId = bytesToUuid(value.gameId);
    const sent = await core.mutex.run(async () => {
      const record = await core.store.getGame(gameId);
      if (!record || record.conversationId !== conversationId) {
        throw new MessageActionError('not_found', 'unknown game');
      }
      const now = core.now();
      const eventId = uuidv7();
      const content = buildContent(
        {
          messageId: eventId,
          conversationId: directConversationIdFor(core.self.userId, to.userId),
          senderUserId: core.self.userId,
          recipientUserId: to.userId,
          sentAt: now,
        },
        { case: 'game', value },
        core.settings.envelopeMaxBytes,
      );
      await core.commit({
        outbox: [
          {
            type: 'device',
            purpose: 'control',
            id: bytesToUuid(envelopeIdFor(eventId, to.deviceId)),
            messageId: eventId,
            recipientUserId: to.userId,
            recipientDeviceId: to.deviceId,
            content,
            packet: null,
            newSession: false,
            createdAt: now,
            expiresAt: now + core.settings.maxRetentionMs,
            attempts: 0,
            nextAttemptAt: now,
          },
        ],
      });
      return {
        eventId,
        gameId,
        conversationId,
        senderUserId: core.self.userId,
        senderDeviceId: core.self.deviceId,
        sentAt: now,
        receivedAt: now,
        payload: toBase64(encodeGame(value)),
      } satisfies GameEventRecord;
    });
    this.#outbox.kick();
    return sent;
  }

  getGame(gameId: string): Promise<GameRecord | undefined> {
    return this.#core.store.getGame(gameId);
  }

  /** Most recently active first. */
  listGames(): Promise<GameRecord[]> {
    return this.#core.store.listGames();
  }

  /** A game's events, in event ID (UUIDv7) order. */
  listGameEvents(gameId: string): Promise<GameEventRecord[]> {
    return this.#core.store.listGameEvents(gameId);
  }

  /** Every game event stored here, sent or received, once committed. */
  onGameEvent(listener: (event: GameEventRecord) => void): () => void {
    return this.#core.gameEvents.add(listener);
  }

  // Events

  /** Messages added or changed in one conversation, and its typing indicator. */
  subscribe(conversationId: string, listener: (event: ConversationEvent) => void): () => void {
    return this.#core.subscribe(conversationId, listener);
  }

  /** Every conversation's events, e.g. to relay them to other browser tabs (ADR 0020). */
  subscribeAll(listener: (conversationId: string, event: ConversationEvent) => void): () => void {
    return this.#core.subscribeAll(listener);
  }

  /** Something in the chat list changed (new message, state, unread count, a group). */
  onConversationListChanged(listener: () => void): () => void {
    return this.#core.onConversationListChanged(listener);
  }

  onEvent(listener: (event: EngineEvent) => void): () => void {
    return this.#core.events.add(listener);
  }

  // Reads

  listConversations(): Promise<ConversationRecord[]> {
    return this.#core.store.listConversations();
  }

  getConversation(conversationId: string): Promise<ConversationRecord | undefined> {
    return this.#core.store.getConversation(conversationId);
  }

  getMessage(messageId: string): Promise<MessageRecord | undefined> {
    return this.#core.store.getMessage(messageId);
  }

  /** Newest first; pass the last message's `{ sortAt, messageId }` for the next page. */
  listMessages(
    conversationId: string,
    options: { before?: MessageCursor; limit?: number } = {},
  ): Promise<MessageRecord[]> {
    return this.#core.store.listMessages(conversationId, {
      limit: options.limit ?? 50,
      ...(options.before ? { before: options.before } : {}),
    });
  }

  /** "Message info": the state at each device (own devices flagged; they never count). */
  async messageInfo(
    messageId: string,
  ): Promise<{ message: MessageRecord; deliveries: DeliveryRecord[] } | undefined> {
    const message = await this.#core.store.getMessage(messageId);
    if (!message) return undefined;
    return { message, deliveries: await this.#core.store.listDeliveries(messageId) };
  }

  // Conversations and messages

  /** The direct conversation with `peerUserId`, created locally if new. */
  async openDirectConversation(peerUserId: string): Promise<ConversationRecord> {
    const core = this.#core;
    if (peerUserId === core.self.userId)
      throw new Error('cannot open a conversation with yourself');
    return core.mutex.run(async () => {
      const existing = await core.store.getConversation(core.directConversationId(peerUserId));
      if (existing) return existing;
      const conversation = core.newConversation(peerUserId, core.now());
      await core.commit({ conversations: [conversation] });
      return conversation;
    });
  }

  /**
   * Stores the message and queues it; the returned record is `local_queued`. A `replyTo`
   * outside this conversation is dropped.
   */
  sendText(
    conversationId: string,
    text: string,
    options: { replyTo?: string; forwarded?: boolean } = {},
  ): Promise<MessageRecord> {
    return this.#send(conversationId, { kind: 'text', body: text, attachment: null }, options);
  }

  /**
   * Sends a staged attachment: `manifest` (`buildManifest`, caption included) describes a
   * file already encrypted and uploaded for `attachmentRecipients` (ADR 0017). The manifest is
   * checked like a received one; an invalid one is refused and nothing is stored.
   *
   * With `held` (ADR 0018) the message is stored (`local_queued`) but not sent yet: the app
   * uploads the file meanwhile, so the chat shows it with its progress, also after a restart,
   * and calls `releaseAttachment` once the upload is complete.
   */
  async sendAttachment(
    conversationId: string,
    manifest: AttachmentManifest,
    options: { replyTo?: string; held?: boolean; forwarded?: boolean } = {},
  ): Promise<MessageRecord> {
    const read = readAttachment(manifest);
    if (!read) throw new MessageActionError('invalid', 'invalid attachment manifest');
    // A direct file is served by this device and never waits for an upload (ADR 0056).
    const source = read.info.sourceDeviceId;
    if (source !== undefined && (source !== this.#core.self.deviceId || options.held)) {
      throw new MessageActionError('invalid', 'a direct file is served by this device, unheld');
    }
    return this.#send(
      conversationId,
      { kind: 'attachment', body: read.caption, attachment: read.info },
      options,
    );
  }

  /**
   * Sends a held attachment message whose upload is complete. False when there is nothing to
   * send: the message was deleted, or it was released before.
   */
  async releaseAttachment(messageId: string): Promise<boolean> {
    const core = this.#core;
    const released = await core.mutex.run(async () => {
      const message = await core.store.getMessage(messageId);
      if (message?.kind !== 'attachment' || message.direction !== 'out') return false;
      if (message.senderDeviceId !== core.self.deviceId || message.state !== 'local_queued') {
        return false;
      }
      const queued = (await core.store.listOutbox()).some((item) => item.messageId === messageId);
      if (queued || (await core.store.listDeliveries(messageId)).length > 0) return false;
      const conversation = await core.store.getConversation(message.conversationId);
      if (!conversation) return false;
      const audience = await this.#audience(conversation);
      const now = core.now();
      await core.commit({
        outbox: [this.#fanout(message, audience, this.#contentFor(message, audience), now)],
      });
      return true;
    });
    if (released) this.#outbox.kick();
    return released;
  }

  /**
   * The devices a conversation's next message goes to (the recipients' and this user's other
   * devices): an attachment is staged for exactly these. Throws when a directory cannot be
   * fetched (offline).
   */
  async attachmentRecipients(conversationId: string): Promise<string[]> {
    const core = this.#core;
    const conversation = await core.store.getConversation(conversationId);
    if (!conversation) throw new MessageActionError('not_found', 'unknown conversation');
    const audience = await this.#audience(conversation);
    const devices: string[] = [];
    for (const userId of audience.recipientUserIds) {
      const lookup = await core.directoryFor(userId, core.settings.directoryMaxAgeMs);
      if (lookup.status === 'unavailable') throw new Error('key directory unavailable');
      if (lookup.status === 'not_found') continue;
      for (const device of lookup.record.devices) {
        if (device.deviceId !== core.self.deviceId) devices.push(device.deviceId);
      }
    }
    return devices;
  }

  async #send(
    conversationId: string,
    fields: Pick<MessageRecord, 'kind' | 'body' | 'attachment'>,
    options: { replyTo?: string; held?: boolean; forwarded?: boolean },
  ): Promise<MessageRecord> {
    const core = this.#core;
    const message = await core.mutex.run(async () => {
      const conversation = await core.store.getConversation(conversationId);
      if (!conversation) throw new Error('unknown conversation');
      const audience = await this.#audience(conversation);
      const quoted = options.replyTo ? await core.store.getMessage(options.replyTo) : undefined;
      const now = core.now();
      const record: MessageRecord = {
        messageId: uuidv7(),
        conversationId,
        senderUserId: core.self.userId,
        senderDeviceId: core.self.deviceId,
        direction: 'out',
        ...fields,
        replyTo: quoted?.conversationId === conversationId ? quoted.messageId : null,
        sentAt: now,
        sortAt: now,
        createdAt: now,
        state: MessageState.local_queued,
        expiresAt: now + core.settings.maxRetentionMs,
        editedAt: null,
        editId: null,
        deletedAt: null,
        readAt: now,
        reactions: [],
        ...(options.forwarded ? { forwarded: true } : {}),
      };
      // Throws OVERSIZED for text that cannot fit in an envelope: nothing is stored then.
      const content = this.#contentFor(record, audience);
      await core.commit({
        messages: [record],
        conversations: [
          {
            ...conversation,
            updatedAt: Math.max(conversation.updatedAt, now),
            lastMessageId: record.messageId,
          },
        ],
        outbox: options.held ? [] : [this.#fanout(record, audience, content, now)],
      });
      return record;
    });
    if (!options.held) this.#outbox.kick();
    return message;
  }

  /**
   * Forwards a text message to up to `MAX_FORWARD_TARGETS` conversations (Phase 39): a new
   * message in each, marked forwarded when someone else wrote it (one's own goes as new).
   * Attachments are forwarded by the app, which re-encrypts its local copy.
   */
  async forwardText(
    messageId: string,
    conversationIds: readonly string[],
  ): Promise<MessageRecord[]> {
    const core = this.#core;
    if (conversationIds.length > MAX_FORWARD_TARGETS) {
      throw new MessageActionError('invalid', `at most ${MAX_FORWARD_TARGETS} chats`);
    }
    const source = await core.store.getMessage(messageId);
    if (source?.kind !== 'text') throw new MessageActionError('invalid', 'not a text message');
    const forwarded = source.senderUserId !== core.self.userId;
    const sent: MessageRecord[] = [];
    for (const conversationId of conversationIds) {
      sent.push(await this.sendText(conversationId, source.body, forwarded ? { forwarded } : {}));
    }
    return sent;
  }

  /** Sends a `failed` message again to the recipient's current devices. */
  async retry(messageId: string): Promise<void> {
    const core = this.#core;
    await core.mutex.run(async () => {
      const message = await core.store.getMessage(messageId);
      if (message?.state !== 'failed') return;
      if (message.kind !== 'text' && message.kind !== 'attachment') return;
      const conversation = await core.store.getConversation(message.conversationId);
      if (!conversation) return;
      const audience = await this.#audience(conversation);
      const now = core.now();
      const deliveries = await core.store.listDeliveries(messageId);
      const queued = (await core.store.listOutbox()).filter((item) => item.messageId === messageId);
      const expiresAt = now + core.settings.maxRetentionMs;
      const retried: MessageRecord = {
        ...message,
        state: advance(message.state, 'local_queued'),
        expiresAt,
      };
      await core.commit({
        messages: [retried],
        deleteDeliveries: deliveries.map((d) => ({ messageId, deviceId: d.deviceId })),
        deleteOutbox: queued.map((item) => item.id),
        outbox: [this.#fanout(retried, audience, this.#contentFor(message, audience), now)],
      });
    });
    this.#outbox.kick();
  }

  /**
   * An incoming file sent over the mesh is assembled and fully verified (REQ §19.3, ADR 0027):
   * only now does its sender get the delivery receipt (and a read receipt, if it was read and
   * read receipts are on). Idempotent.
   */
  async confirmMeshFile(messageId: string): Promise<void> {
    const core = this.#core;
    const queued = await core.mutex.run(async () => {
      const message = await core.store.getMessage(messageId);
      const info = message?.attachment;
      if (!message || message.direction !== 'in' || !info?.mesh || info.meshConfirmed) return false;
      const now = core.now();
      const outbox: ReceiptItem[] = [];
      const receipt = (type: 'delivered' | 'read'): ReceiptItem => ({
        type: 'receipt',
        receipt: type,
        id: `receipt:${type}:${message.messageId}:${message.senderDeviceId}`,
        messageId: message.messageId,
        recipientUserId: message.senderUserId,
        recipientDeviceId: message.senderDeviceId,
        createdAt: now,
        expiresAt: now + core.settings.maxRetentionMs,
        attempts: 0,
        nextAttemptAt: now,
      });
      if (message.senderDeviceId !== '') {
        if (core.options.receipts?.('delivered') ?? true) outbox.push(receipt('delivered'));
        if (message.readAt !== null && (core.options.receipts?.('read') ?? false)) {
          outbox.push(receipt('read'));
        }
      }
      await core.commit({
        messages: [{ ...message, attachment: { ...info, meshConfirmed: true } }],
        outbox,
      });
      return outbox.length > 0;
    });
    if (queued) this.#outbox.kick();
  }

  /**
   * How a packet to each of `userId`'s cached devices would go now (ADR 0024, 0025): the app
   * sends a file over the mesh only when none is reachable over the Internet. Browsers are left
   * out: they are never in Bluetooth range.
   */
  async routesTo(userId: string): Promise<{ deviceId: string; route: Route }[]> {
    const core = this.#core;
    const directory = await core.store.getDirectory(userId);
    if (!directory) return [];
    return directory.devices
      .filter((device) => device.platform !== 'web' && device.deviceId !== core.self.deviceId)
      .map((device) => ({
        deviceId: device.deviceId,
        route: core.options.transport.route?.(device.deviceId) ?? 'internet',
      }));
  }

  /**
   * The user has the conversation open: its messages are read, the unread count resets and,
   * with read receipts on, each sending device gets a (coalesced) read receipt.
   */
  async markRead(conversationId: string): Promise<void> {
    const core = this.#core;
    const queued = await core.mutex.run(async () => {
      const conversation = await core.store.getConversation(conversationId);
      if (!conversation) return false;
      const unread = await core.store.listUnread(conversationId);
      if (conversation.unreadCount === 0 && unread.length === 0) return false;
      const now = core.now();
      const sendReceipts = core.options.receipts?.('read') ?? false;
      const outbox: ReceiptItem[] = [];
      for (const message of unread) {
        if (!sendReceipts || message.senderDeviceId === '' || message.kind === 'deleted') continue;
        // A mesh file not yet assembled: its read receipt waits for `confirmMeshFile`.
        if (message.attachment?.mesh && !message.attachment.meshConfirmed) continue;
        outbox.push({
          type: 'receipt',
          receipt: 'read',
          id: `receipt:read:${message.messageId}:${message.senderDeviceId}`,
          messageId: message.messageId,
          recipientUserId: message.senderUserId,
          recipientDeviceId: message.senderDeviceId,
          createdAt: now,
          expiresAt: now + core.settings.maxRetentionMs,
          attempts: 0,
          nextAttemptAt: now,
        });
      }
      await core.commit({
        conversations: [{ ...conversation, unreadCount: 0 }],
        messages: unread.map((message) => ({ ...message, readAt: now })),
        outbox,
      });
      return outbox.length > 0;
    });
    if (queued) this.#outbox.kick();
  }

  // Edits, deletes and reactions (ADR 0014)

  /** Whether this user may still edit `message` (their own text, inside the window). */
  canEdit(message: MessageRecord): boolean {
    const core = this.#core;
    return canEdit(message, core.self.userId, core.opRules, core.now());
  }

  /** Whether this user may still delete `message` for everyone. */
  canDeleteForEveryone(message: MessageRecord): boolean {
    const core = this.#core;
    return canDeleteForEveryone(message, core.self.userId, core.opRules, core.now());
  }

  /** Replaces the text of this user's message, here and on the other devices. */
  editMessage(messageId: string, text: string): Promise<MessageRecord> {
    if (text.trim() === '') return Promise.reject(new MessageActionError('invalid', 'empty text'));
    return this.#op(messageId, 'edit', (target) => ({
      body: text,
      remove: false,
      content: { case: 'edit', value: { targetMessageId: uuidToBytes(target), body: text } },
    }));
  }

  /**
   * Deletes this user's message for everyone: a tombstone here, and a request to every other
   * copy. Best-effort: it cannot erase copies, screenshots, exports or notifications.
   */
  deleteForEveryone(messageId: string): Promise<MessageRecord> {
    return this.#op(messageId, 'delete', deleteContent);
  }

  /** Sets this user's reaction to `message` (one per user), or withdraws it with `null`. */
  react(messageId: string, emoji: string | null): Promise<MessageRecord> {
    if (emoji !== null && !isValidReaction(emoji)) {
      return Promise.reject(new MessageActionError('invalid', 'not a reaction'));
    }
    return this.#op(messageId, 'reaction', (target) => ({
      body: emoji ?? '',
      remove: emoji === null,
      content: {
        case: 'reaction',
        value: { targetMessageId: uuidToBytes(target), emoji: emoji ?? '', remove: emoji === null },
      },
    }));
  }

  /**
   * Deletes several of this user's messages for everyone at once (Phase 39 selection): one
   * batch of ops, all or nothing. Refused (and nothing changes) when any of them is not this
   * user's or is past the delete window.
   */
  async deleteManyForEveryone(messageIds: readonly string[]): Promise<MessageRecord[]> {
    const core = this.#core;
    const changed = await core.mutex.run(async () => {
      const now = core.now();
      const outbox = await core.store.listOutbox();
      const batch: WriteBatch = { messages: [], outbox: [], deleteOutbox: [] };
      for (const messageId of new Set(messageIds)) {
        const built = await this.#buildOp(messageId, 'delete', deleteContent, now, outbox);
        batch.messages!.push(built.next);
        batch.outbox!.push(built.item);
        batch.deleteOutbox!.push(...built.dropped);
      }
      await core.commit(batch);
      return batch.messages!;
    });
    this.#outbox.kick();
    return changed;
  }

  /** Applies an op locally and queues it for the peer's and this user's other devices. */
  async #op(messageId: string, type: Op['type'], make: OpMaker): Promise<MessageRecord> {
    const core = this.#core;
    const changed = await core.mutex.run(async () => {
      const now = core.now();
      const outbox = type === 'delete' ? await core.store.listOutbox() : [];
      const built = await this.#buildOp(messageId, type, make, now, outbox);
      const batch: WriteBatch = { messages: [built.next], outbox: [built.item] };
      if (built.dropped.length > 0) batch.deleteOutbox = built.dropped;
      await core.commit(batch);
      return built.next;
    });
    this.#outbox.kick();
    return changed;
  }

  /** One op, checked and encoded: the changed message, its fan-out, and outbox items to drop. */
  async #buildOp(
    messageId: string,
    type: Op['type'],
    make: OpMaker,
    now: number,
    outbox: readonly OutboxItem[],
  ): Promise<{ next: MessageRecord; item: FanoutItem; dropped: string[] }> {
    const core = this.#core;
    const target = await core.store.getMessage(messageId);
    const conversation = target && (await core.store.getConversation(target.conversationId));
    if (!target || !conversation) throw new MessageActionError('not_found', 'no such message');
    const audience = await this.#audience(conversation);
    if (type === 'reaction' && !canReact(target)) {
      throw new MessageActionError('not_allowed', 'cannot react to this message');
    }
    const { body, remove, content } = make(target.messageId);
    const op: Op = {
      opId: uuidv7(),
      type,
      targetMessageId: target.messageId,
      conversationId: target.conversationId,
      senderUserId: core.self.userId,
      sentAt: now,
      body,
      remove,
    };
    const next = applyOp(target, op, core.opRules);
    if (!next) throw new MessageActionError('not_allowed', `${type} is not allowed`);
    // Throws OVERSIZED for an edit that cannot fit in an envelope: nothing is stored then.
    const encoded = buildContent(
      {
        messageId: op.opId,
        conversationId: target.conversationId,
        senderUserId: core.self.userId,
        ...(audience.peerUserId ? { recipientUserId: audience.peerUserId } : {}),
        sentAt: now,
      },
      content,
      core.settings.envelopeMaxBytes,
    );
    // A deleted message not sent yet to anyone need not go out any more.
    const dropped =
      type === 'delete'
        ? outbox
            .filter((item) => item.messageId === messageId && item.type !== 'receipt')
            .map((item) => item.id)
        : [];
    return {
      next,
      item: this.#controlFanout(op.opId, conversation, audience, encoded, now),
      dropped,
    };
  }

  /**
   * Deletes messages from this device only ("delete for me"). Others keep their copies; a
   * message still waiting in the outbox is not sent.
   */
  async deleteForMe(messageIds: readonly string[]): Promise<void> {
    const core = this.#core;
    await core.mutex.run(async () => {
      const found = (await Promise.all(messageIds.map((id) => core.store.getMessage(id)))).filter(
        (m): m is MessageRecord => m !== undefined,
      );
      if (found.length === 0) return;
      const ids = new Set(found.map((m) => m.messageId));
      const batch: WriteBatch = {
        deleteMessages: [...ids],
        deleteOutbox: (await core.store.listOutbox())
          .filter((item) => ids.has(item.messageId) && item.type !== 'receipt')
          .map((item) => item.id),
        conversations: [],
      };
      for (const conversationId of new Set(found.map((m) => m.conversationId))) {
        const conversation = await core.store.getConversation(conversationId);
        if (!conversation) continue;
        const removedUnread = found.filter(
          (m) => m.conversationId === conversationId && m.direction === 'in' && m.readAt === null,
        ).length;
        let { lastMessageId } = conversation;
        if (lastMessageId && ids.has(lastMessageId)) {
          const recent = await core.store.listMessages(conversationId, { limit: ids.size + 1 });
          lastMessageId = recent.find((m) => !ids.has(m.messageId))?.messageId ?? null;
        }
        batch.conversations!.push({
          ...conversation,
          lastMessageId,
          unreadCount: Math.max(0, conversation.unreadCount - removedUnread),
        });
      }
      await core.commit(batch);
      for (const conversationId of new Set(found.map((m) => m.conversationId))) {
        core.emitConversation(conversationId, {
          type: 'removed',
          messageIds: found
            .filter((m) => m.conversationId === conversationId)
            .map((m) => m.messageId),
        });
      }
    });
  }

  // Conversations (local only)

  /**
   * Clears a chat on this device: "delete for me" of every message in it, except those in
   * `keep` (the starred ones the user chose to keep). The chat itself stays, empty or with what
   * was kept. Other devices and the other people keep their copies. Returns the removed IDs.
   */
  async clearConversation(
    conversationId: string,
    options: { keep?: readonly string[] } = {},
  ): Promise<string[]> {
    const core = this.#core;
    const page = 500;
    return core.mutex.run(async () => {
      const conversation = await core.store.getConversation(conversationId);
      if (!conversation) return [];
      const keep = new Set(options.keep ?? []);
      const removed: MessageRecord[] = [];
      // Newest first, so the first one kept is the chat's new last message.
      let newestKept: string | null = null;
      let before: MessageCursor | undefined;
      for (;;) {
        const messages = await core.store.listMessages(conversationId, {
          limit: page,
          ...(before ? { before } : {}),
        });
        for (const m of messages) {
          if (keep.has(m.messageId)) newestKept ??= m.messageId;
          else removed.push(m);
        }
        const oldest = messages.at(-1);
        if (!oldest || messages.length < page) break;
        before = { sortAt: oldest.sortAt, messageId: oldest.messageId };
      }
      if (removed.length === 0) return [];
      const ids = removed.map((m) => m.messageId);
      const gone = new Set(ids);
      const removedUnread = removed.filter((m) => m.direction === 'in' && m.readAt === null).length;
      await core.commit({
        deleteMessages: ids,
        deleteOutbox: (await core.store.listOutbox())
          .filter((item) => gone.has(item.messageId) && item.type !== 'receipt')
          .map((item) => item.id),
        conversations: [
          {
            ...conversation,
            lastMessageId: newestKept,
            unreadCount: Math.max(0, conversation.unreadCount - removedUnread),
          },
        ],
      });
      core.emitConversation(conversationId, { type: 'removed', messageIds: ids });
      return ids;
    });
  }

  /**
   * Deletes the conversation from this device: its messages, their states and anything of
   * it still queued. Other devices and the peer keep their copies.
   */
  async deleteConversation(conversationId: string): Promise<void> {
    const core = this.#core;
    await core.mutex.run(async () => {
      const conversation = await core.store.getConversation(conversationId);
      if (!conversation) return;
      const group =
        conversation.kind === 'group' ? await core.store.getGroup(conversationId) : undefined;
      if (group && !group.left) {
        throw new MessageActionError('not_allowed', 'leave the group before deleting its chat');
      }
      const queued: OutboxItem[] = [];
      for (const item of await core.store.listOutbox()) {
        if (item.type === 'fanout') {
          if (item.conversationId === conversationId) queued.push(item);
        } else if (item.type === 'device' && item.purpose === 'message') {
          const message = await core.store.getMessage(item.messageId);
          if (message?.conversationId === conversationId) queued.push(item);
        }
      }
      await core.commit({
        deleteConversations: [conversationId],
        deleteOutbox: queued.map((item) => item.id),
        ...(group ? { deleteGroups: [conversationId] } : {}),
      });
    });
  }

  setArchived(conversationId: string, archived: boolean): Promise<void> {
    return this.#updateConversation(conversationId, () => ({ archived }));
  }

  setPinned(conversationId: string, pinned: boolean): Promise<void> {
    return this.#updateConversation(conversationId, (now) => ({ pinnedAt: pinned ? now : null }));
  }

  /** Mutes until `until` (`MUTED_FOREVER` for always), or unmutes with null. */
  setMuted(conversationId: string, until: number | null): Promise<void> {
    return this.#updateConversation(conversationId, () => ({ mutedUntil: until }));
  }

  async #updateConversation(
    conversationId: string,
    change: (now: number) => Partial<ConversationRecord>,
  ): Promise<void> {
    const core = this.#core;
    await core.mutex.run(async () => {
      const conversation = await core.store.getConversation(conversationId);
      if (!conversation) return;
      await core.commit({ conversations: [{ ...conversation, ...change(core.now()) }] });
    });
  }

  // Search

  /**
   * Text messages and attachment captions matching every term as a word prefix, newest first
   * (ADR 0014, 0018).
   */
  search(
    query: string,
    options: { conversationId?: string; limit?: number } = {},
  ): Promise<MessageRecord[]> {
    return this.#core.store.searchMessages(query, {
      limit: options.limit ?? 50,
      ...(options.conversationId ? { conversationId: options.conversationId } : {}),
    });
  }

  /** The recipients of a conversation's messages; a group this user left takes none. */
  async #audience(conversation: ConversationRecord): Promise<Audience> {
    const core = this.#core;
    if (conversation.kind === 'direct') {
      return {
        recipientUserIds: [conversation.peerUserId, core.self.userId],
        peerUserId: conversation.peerUserId,
      };
    }
    const group = await core.store.getGroup(conversation.conversationId);
    if (!group || group.left) {
      throw new MessageActionError('not_allowed', 'not a member of this group');
    }
    return { recipientUserIds: group.members.map((m) => m.userId), groupId: group.groupId };
  }

  /** The Content of an outgoing text or attachment message. */
  #contentFor(message: MessageRecord, audience: Audience): Uint8Array {
    const max = this.#core.settings.envelopeMaxBytes;
    return message.kind === 'attachment'
      ? attachmentContentFor(message, audience.peerUserId, max)
      : textContentFor(message, audience.peerUserId, max);
  }

  #controlFanout(
    opId: string,
    conversation: ConversationRecord,
    audience: Audience,
    content: Uint8Array,
    now: number,
  ): FanoutItem {
    return {
      type: 'fanout',
      purpose: 'control',
      id: opId,
      messageId: opId,
      conversationId: conversation.conversationId,
      recipientUserIds: audience.recipientUserIds,
      ...(audience.groupId ? { groupId: audience.groupId } : {}),
      content,
      createdAt: now,
      expiresAt: now + this.#core.settings.maxRetentionMs,
      attempts: 0,
      nextAttemptAt: now,
    };
  }

  #fanout(
    message: MessageRecord,
    audience: Audience,
    content: Uint8Array,
    now: number,
  ): FanoutItem {
    return {
      type: 'fanout',
      id: message.messageId,
      messageId: message.messageId,
      conversationId: message.conversationId,
      recipientUserIds: audience.recipientUserIds,
      ...(audience.groupId ? { groupId: audience.groupId } : {}),
      content,
      createdAt: now,
      expiresAt: message.expiresAt ?? now + this.#core.settings.maxRetentionMs,
      attempts: 0,
      nextAttemptAt: now,
    };
  }

  // Groups (ADR 0016)

  /** Creates a group on the server and tells the members; this user is the owner. */
  createGroup(input: GroupInfo & { memberUserIds: string[] }): Promise<ConversationRecord> {
    return this.#groups.create(input);
  }

  getGroup(groupId: string): Promise<GroupRecord | undefined> {
    return this.#core.store.getGroup(groupId);
  }

  /** Admins and the owner. */
  addGroupMembers(groupId: string, userIds: string[]): Promise<void> {
    return this.#groups.addMembers(groupId, userIds);
  }

  /** Admins remove plain members, the owner anyone; removing oneself is leaving. */
  removeGroupMember(groupId: string, userId: string): Promise<void> {
    return this.#groups.removeMember(groupId, userId);
  }

  /** The chat stays on this device, read-only. */
  leaveGroup(groupId: string): Promise<void> {
    return this.#groups.leave(groupId);
  }

  /** The owner only. */
  setGroupRole(groupId: string, userId: string, role: 'admin' | 'member'): Promise<void> {
    return this.#groups.setRole(groupId, userId, role);
  }

  /** Name, description and picture (E2EE only); admins and the owner. */
  updateGroupInfo(groupId: string, info: GroupInfo): Promise<void> {
    return this.#groups.updateInfo(groupId, info);
  }

  /** Applies the server's view of a group (call it on the transport's `group_changed`). */
  syncGroup(groupId: string): Promise<void> {
    return this.#groups.sync(groupId);
  }

  // Contacts and keys

  /**
   * Refreshes these users' cached device lists that are past half their age limit, so the next
   * send to them does not first wait for the lookups (a fan-out refetches lists older than
   * `directoryMaxAgeMs`). Call it when a chat opens; failures are left to the send.
   */
  async warmDirectories(userIds: readonly string[]): Promise<void> {
    const core = this.#core;
    const maxAgeMs = core.settings.directoryMaxAgeMs / 2;
    const users = [...new Set(userIds)];
    // A few at a time: a large group must not fire a burst of lookups.
    for (let start = 0; start < users.length; start += 8) {
      await Promise.all(
        users
          .slice(start, start + 8)
          .map((userId) => core.directoryFor(userId, maxAgeMs).catch(() => undefined)),
      );
    }
  }

  /** Fetches and verifies a user's devices now (new devices get new messages from now on). */
  async refreshDevices(userId: string): Promise<DirectoryRecord | undefined> {
    const lookup = await this.#core.refreshDirectory(userId);
    return lookup.status === 'ok' ? lookup.record : undefined;
  }

  /**
   * After a restore or a phone change (ADR 0022): asks every device of each user for a new
   * Olm session (`SessionReset`). Each device then learns about this one, shows "moved to a
   * new phone" where the safety number stayed, and resends what the old phone never
   * confirmed. Returns how many devices were asked; users who cannot be looked up now are
   * skipped (they find this device when they next write).
   */
  async announceNewDevice(userIds: readonly string[]): Promise<number> {
    let asked = 0;
    for (const userId of new Set(userIds)) {
      if (userId === this.#core.self.userId) continue;
      const lookup = await this.#core.refreshDirectory(userId);
      if (lookup.status !== 'ok') continue;
      for (const device of lookup.record.devices) {
        await this.#outbox.requestReset(userId, device.deviceId);
        asked++;
      }
    }
    return asked;
  }

  async contact(userId: string): Promise<ContactInfo> {
    const directory = await this.#core.store.getDirectory(userId);
    return {
      directory,
      verified:
        directory?.accountIdentityKey != null &&
        directory.verifiedIdentityKey === directory.accountIdentityKey,
    };
  }

  /**
   * Whether a message to this user can be encrypted with no Internet (ADR 0024): one of their
   * phones is in the cached directory with a session or a cached fallback key. When false the
   * app says "Can't reach this contact offline until you've connected once online".
   */
  async canReachOffline(userId: string): Promise<boolean> {
    const store = this.#core.store;
    const directory = await store.getDirectory(userId);
    for (const device of directory?.devices ?? []) {
      if (device.platform === 'web') continue; // browsers have no nearby radio
      if (device.fallbackKey || (await store.listSessions(device.deviceId)).length > 0) {
        return true;
      }
    }
    return false;
  }

  /**
   * Marks the contact verified, if `accountIdentityKey` (from their QR code) is the key the
   * directory vouches for. False when it is not: the safety numbers do not match.
   */
  async markVerified(userId: string, accountIdentityKey: string): Promise<boolean> {
    const core = this.#core;
    return core.mutex.run(async () => {
      const directory = await core.store.getDirectory(userId);
      if (!directory?.accountIdentityKey || directory.accountIdentityKey !== accountIdentityKey) {
        return false;
      }
      await core.commit({ directory: [{ ...directory, verifiedIdentityKey: accountIdentityKey }] });
      return true;
    });
  }

  /**
   * Tops up this device's one-time keys (on `OtkLow` and at start) and rotates the fallback
   * key weekly. With `ensureFallback` (at start) it first asks the directory whether this
   * device's fallback key is published, so an interrupted first upload heals. Run every
   * account change through the engine while it runs: it serializes them with decryption.
   */
  async replenishKeys(
    options: { ensureFallback?: boolean } = {},
  ): Promise<PublishKeysResult | undefined> {
    const core = this.#core;
    const keys = core.options.api.keys;
    if (!keys) return undefined;
    return core.mutex.run(async () => {
      const now = core.now();
      const rotatedAt = await core.store.getSetting(FALLBACK_ROTATED_AT);
      const rotate = typeof rotatedAt === 'number' && now - rotatedAt > FALLBACK_KEY_MAX_AGE_MS;
      const needsFallbackKey = options.ensureFallback
        ? !(await core.options.api.directory(core.self.userId)).devices.find(
            (d) => d.deviceId === core.self.deviceId,
          )?.fallbackKey
        : false;
      const result = await publishKeys({
        account: core.options.account,
        deviceId: core.self.deviceId,
        keys,
        saveAccount: () => core.store.apply({ account: core.accountPickle() }),
        rotateFallbackKey: rotate,
        needsFallbackKey,
      });
      if (rotate || typeof rotatedAt !== 'number') {
        await core.store.apply({ settings: { [FALLBACK_ROTATED_AT]: now } });
      }
      return result;
    });
  }

  // Typing

  /** Tells the peer's devices this user is (no longer) typing; nothing when the toggle is off. */
  async setTyping(conversationId: string, active: boolean): Promise<void> {
    const core = this.#core;
    if (!(core.options.typingIndicators?.() ?? true)) return;
    const now = core.now();
    const last = this.#typingSentAt.get(conversationId) ?? 0;
    if (active && now - last < TYPING_REFRESH_MS) return;
    const conversation = await core.store.getConversation(conversationId);
    // Typing in groups is not relayed (ADR 0016).
    if (conversation?.kind !== 'direct') return;
    const directory = await core.store.getDirectory(conversation.peerUserId);
    const recipientDeviceIds = directory?.devices.map((d) => d.deviceId) ?? [];
    if (recipientDeviceIds.length === 0) return;
    const sent =
      core.options.transport.sendTyping?.({ recipientDeviceIds, senderDeviceId: '', active }) ??
      false;
    if (sent && active) this.#typingSentAt.set(conversationId, now);
    if (!active) this.#typingSentAt.delete(conversationId);
  }

  async #onTyping(typing: { senderDeviceId: string; active: boolean; groupId?: string }) {
    const core = this.#core;
    if (!(core.options.typingIndicators?.() ?? true) || typing.groupId) return;
    const userId = await core.store.findDeviceOwner(typing.senderDeviceId);
    if (!userId || userId === core.self.userId || core.isBlocked(userId)) return;
    const conversationId = core.directConversationId(userId);
    clearTimeout(this.#typingTimers.get(conversationId));
    this.#typingTimers.delete(conversationId);
    core.emitConversation(conversationId, { type: 'typing', userId, active: typing.active });
    if (!typing.active) return;
    // A lost "stopped typing" must not leave the indicator on.
    this.#typingTimers.set(
      conversationId,
      setTimeout(() => {
        this.#typingTimers.delete(conversationId);
        core.emitConversation(conversationId, { type: 'typing', userId, active: false });
      }, core.settings.typingTimeoutMs),
    );
  }

  // Housekeeping

  /** A crash mid-send leaves deliveries `sending`: they are queued again. */
  async #recover(): Promise<void> {
    const core = this.#core;
    await core.mutex.run(async () => {
      const now = core.now();
      const batch: WriteBatch = { deliveries: [], messages: [] };
      for (const item of await core.store.listOutbox()) {
        if (item.type !== 'device' || item.purpose !== 'message') continue;
        const row = (await core.store.listDeliveries(item.messageId)).find(
          (d) => d.deviceId === item.recipientDeviceId,
        );
        if (row?.state !== 'sending') continue;
        const moved = EngineCore.moved(row, 'local_queued', now);
        if (!moved) continue;
        batch.deliveries!.push(moved);
        const message = await core.restate(item.messageId, [moved]);
        if (message) batch.messages!.push(message);
      }
      if (batch.deliveries!.length > 0) await core.commit(batch);
    });
  }

  /**
   * Expires undelivered messages past their deadline, and prunes old seen IDs and pending
   * ops (no target can arrive after its envelope would have expired).
   */
  async #sweep(): Promise<void> {
    const core = this.#core;
    try {
      await core.mutex.run(async () => {
        const now = core.now();
        const expiring = await core.store.listExpiring(now);
        const horizon = now - core.settings.maxRetentionMs - SEEN_MARGIN_MS;
        const batch: WriteBatch = {
          messages: [],
          deliveries: [],
          deleteOutbox: [],
          pruneSeenBefore: horizon,
          pruneOpsBefore: horizon,
          pruneHeldBefore: horizon,
        };
        if (expiring.length > 0) {
          const outbox = await core.store.listOutbox();
          for (const message of expiring) {
            const state = advance(message.state!, 'expired_undelivered');
            if (state !== message.state) batch.messages!.push({ ...message, state });
            for (const row of await core.store.listDeliveries(message.messageId)) {
              if (SETTLED_STATES.includes(row.state)) continue;
              const moved = EngineCore.moved(row, 'expired_undelivered', now);
              if (moved) batch.deliveries!.push(moved);
            }
            for (const item of outbox) {
              if (item.messageId === message.messageId && item.type !== 'receipt') {
                batch.deleteOutbox!.push(item.id);
              }
            }
          }
        }
        await core.commit(batch);
      });
      await this.#receiver.requestMissingKeys();
    } catch (error) {
      core.log('error', 'expiry sweep failed', { error: String(error) });
    }
  }
}
