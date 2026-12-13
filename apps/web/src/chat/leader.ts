// The leader tab's chat runtime (ADR 0020): the message engine on the Dexie store, the
// gateway socket, and this account's privacy settings and blocks. It answers the other tabs'
// calls and announces every change to them. Messages from this user's phone arrive here as
// copies from an own device and show as sent by "you". The history sync from the phone and
// attachment transfers run here too (ADR 0021).
import { fileCache } from '@/attachments/cache';
import { Transfers } from '@/attachments/transfers';
import { publicConfig } from '@/config';
import { cryptoProvider } from '@/crypto/provider';
import { browserDirectPlatform } from '@/direct/platform';
import { WebDirect } from '@/direct/runtime';
import { bigStore } from '@/direct/stores';
import { callPrefs } from '@/features/calls/prefs';
import {
  accessToken,
  api,
  loadAccount,
  loadPickleKey,
  refreshTokens,
  useSession,
} from '@/session/session';
import { syncWindow } from '@/sync/prefs';
import { circleActivity, mergeCircleActivity, type CircleActivityEntry } from '@pingdost/chat-core';
import {
  MessageEngine,
  type ConversationEvent,
  type EngineEvent,
  type MessageCursor,
} from '@pingdost/message-engine';
import { TransportRouter, WsTransport } from '@pingdost/transport';
import { database, DexieEngineStore, SealedRecords, vaultKey } from '@pingdost/web-store';

import type { BusMessage } from './bus';
import { ENGINE_METHODS, toWireError, type ChatClient } from './client';
import { syncContacts } from './contacts';
import { circlePeople, useChat, type CircleLists } from './store';

export interface LeaderRuntime {
  client: ChatClient;
  /** Answers a follower's message; true when it was for the leader. */
  handle(message: BusMessage): void;
  stop(): Promise<void>;
}

/** Privacy settings and blocks, fetched now and whenever a tab changes them. */
async function loadPrefs(): Promise<void> {
  const [me, blocked] = await Promise.all([api.account.me(), api.security.listBlocks()]);
  useChat.setState({ me, privacy: me.privacy, blocked });
}

/** The engine setting that keeps the circle for offline starts (Phase 37). */
const CIRCLE_SETTING = 'app.circle';

/** The Circle page's Activity (CHANGES 2026-12-13), sealed like the circle; this browser only. */
const ACTIVITY_SETTING = 'app.circle_activity';

async function cachedCircle(store: DexieEngineStore): Promise<CircleLists | null> {
  const cached = await store.getSetting(CIRCLE_SETTING).catch(() => undefined);
  return typeof cached === 'string' ? (JSON.parse(cached) as CircleLists) : null;
}

/** The Activity kept from earlier visits, read once as the leader starts. */
async function loadActivity(store: DexieEngineStore): Promise<void> {
  const cached = await store.getSetting(ACTIVITY_SETTING).catch(() => undefined);
  if (typeof cached !== 'string') return;
  const entries = JSON.parse(cached) as CircleActivityEntry[];
  useChat.setState({ circleActivity: mergeCircleActivity(entries, [], Date.now()) });
}

/**
 * The circle and requests from the server, cached in the sealed store; offline, the cache.
 * What changed since the lists this browser had goes into Activity (nothing on a first load).
 */
async function loadCircle(store: DexieEngineStore): Promise<void> {
  const before = useChat.getState().circle ?? (await cachedCircle(store));
  try {
    const [members, requests] = await Promise.all([api.circles.list(), api.circles.requests()]);
    const circle = { members, incoming: requests.incoming, outgoing: requests.outgoing };
    const now = Date.now();
    const added = circleActivity(before, circle, now);
    const activity =
      added.length > 0
        ? mergeCircleActivity(useChat.getState().circleActivity, added, now)
        : useChat.getState().circleActivity;
    useChat.setState({ circle, circleActivity: activity });
    syncContacts(circlePeople(circle));
    await store.apply({
      settings: {
        [CIRCLE_SETTING]: JSON.stringify(circle),
        ...(added.length > 0 ? { [ACTIVITY_SETTING]: JSON.stringify(activity) } : {}),
      },
    });
  } catch {
    if (useChat.getState().circle) return;
    if (before) useChat.setState({ circle: before });
  }
}

export async function startLeader(
  post: (message: BusMessage) => void,
  onRevoked: () => void,
): Promise<LeaderRuntime> {
  const device = useSession.getState().device;
  if (!device || !publicConfig) throw new Error('this browser is not linked');
  const provider = await cryptoProvider();
  const account = await loadAccount(provider);
  const pickleKey = await loadPickleKey();
  if (!account || !pickleKey) throw new Error('the browser keys are missing');
  const db = database();
  const store = new DexieEngineStore(db, await vaultKey(db));

  await loadPrefs().catch(() => undefined);
  await loadActivity(store).catch(() => undefined);
  await loadCircle(store);
  const transport = new WsTransport({
    url: publicConfig.wsUrl,
    getAccessToken: accessToken,
    refreshToken: refreshTokens,
  });
  const router = new TransportRouter([transport]);
  const engine = new MessageEngine({
    self: {
      userId: device.userId,
      deviceId: device.deviceId,
      ...(device.accountIdentityKey ? { accountIdentityKey: device.accountIdentityKey } : {}),
    },
    crypto: provider,
    account,
    pickleKey,
    store,
    transport: router,
    api: { ...api.keys, keys: api.keys, groups: api.groups },
    receipts: (type) => {
      const privacy = useChat.getState().privacy;
      return type === 'read'
        ? (privacy?.readReceipts ?? false)
        : (privacy?.deliveryReceipts ?? true);
    },
    typingIndicators: () => useChat.getState().privacy?.typingIndicators ?? true,
    blocked: (userId) => useChat.getState().blocked.includes(userId),
    // One-to-one content only from the circle (Phase 37); unknown before the first load.
    circle: (userId) => {
      const circle = useChat.getState().circle;
      return circle ? circle.members.some((m) => m.userId === userId) : undefined;
    },
    // After pairing, the recent history comes from the phone by itself.
    historySync: { autoStart: true, window: syncWindow() },
    ...(import.meta.env.DEV
      ? {
          log: (level, message, fields) =>
            console.debug(`[engine] ${level}: ${message}`, fields ?? ''),
        }
      : {}),
  });

  // Direct files (ADR 0056, Phase 51): pulled from and served to other devices over WebRTC.
  const directListeners = new Set<Parameters<ChatClient['onDirect']>[0]>();
  const direct = new WebDirect({
    engine,
    provider,
    self: { userId: device.userId, deviceId: device.deviceId },
    records: async () => new SealedRecords(db, await vaultKey(db)),
    cache: fileCache,
    big: bigStore(),
    platform: browserDirectPlatform(async () => (await api.calls.turnCredentials()).iceServers),
    relayOnly: () => callPrefs.forceRelay(),
    announce: (snapshot) => {
      for (const listener of directListeners) listener(snapshot);
      post({ type: 'direct', snapshot });
    },
    estimate: () => navigator.storage?.estimate?.() ?? Promise.resolve(undefined),
    ...(import.meta.env.DEV
      ? {
          log: (level: 'info' | 'warn', message: string, fields?: Record<string, unknown>) =>
            console.debug(`[direct] ${level}: ${message}`, fields ?? ''),
        }
      : {}),
  });
  const transfers = new Transfers(
    engine,
    provider,
    (status) => {
      for (const listener of transferListeners) listener(status);
      post({ type: 'transfer', status });
    },
    {
      runtime: direct,
      self: { userId: device.userId, deviceId: device.deviceId },
      online: (userId) => useChat.getState().presence[userId] === true,
    },
  );
  const transferListeners = new Set<Parameters<ChatClient['onTransfer']>[0]>();

  const cleanup: (() => void)[] = [];
  const sharePrefs = () => {
    const { me, privacy, blocked, circle, circleActivity: activity } = useChat.getState();
    post({ type: 'prefs', me, privacy, blocked, circle, activity });
  };
  cleanup.push(
    engine.subscribeAll((conversationId: string, event: ConversationEvent) =>
      post({ type: 'conversation', conversationId, event }),
    ),
    engine.onConversationListChanged(() => post({ type: 'list' })),
    engine.onEvent((event: EngineEvent) => post({ type: 'engine', event })),
    engine.onHistorySync((status) => post({ type: 'sync', status })),
    // Calls run in whichever tab the user uses (ADR 0028): every tab gets the signals.
    engine.onCallSignal((signal) => post({ type: 'call_signal', signal })),
    engine.onGameEvent((event) => post({ type: 'game', event })),
    router.status$.subscribe(
      (status) => {
        useChat.setState({ status });
        post({ type: 'status', status });
        // Uploads cut off by a lost connection go on, and direct pulls that could not connect.
        if (status === 'online') {
          void transfers.resumeUploads().catch(() => undefined);
          void direct.retryFailures(['source_offline', 'lost']).catch(() => undefined);
        }
      },
      { emitCurrent: true },
    ),
    transport.onEvent((event) => {
      switch (event.type) {
        case 'otk_low':
          void engine.replenishKeys().catch(() => undefined);
          break;
        case 'presence':
          useChat.setState((state) => ({
            presence: { ...state.presence, [event.userId]: event.online },
          }));
          post({ type: 'presence', userId: event.userId, online: event.online });
          // A sender who was away is back: their direct files can come now.
          if (event.online) {
            void direct.retryFailures(['source_offline'], event.userId).catch(() => undefined);
          }
          break;
        case 'group_changed':
          void engine.syncGroup(event.groupId).catch(() => undefined);
          break;
        case 'circle_changed':
          // A request, an accept, a removal, or someone's new picture or setting (ADR 0057);
          // this account's own picture changed elsewhere when it names this user.
          void Promise.all([
            loadCircle(store),
            event.userId === device.userId ? loadPrefs() : undefined,
          ]).then(sharePrefs, () => undefined);
          break;
        case 'revoked':
          onRevoked();
          break;
        case 'auth_failed':
          if (event.code === 'DEVICE_REVOKED') onRevoked();
          break;
        default:
          break;
      }
    }),
  );
  // Online while a PingDost tab is visible (the peer sees it only if this user shares it).
  const visibility = () => transport.setPresence(document.visibilityState === 'visible');
  document.addEventListener('visibilitychange', visibility);
  cleanup.push(() => document.removeEventListener('visibilitychange', visibility));
  // The network is back: reconnect now instead of waiting out the backoff (up to a minute), so
  // messages queued meanwhile go at once.
  const reconnect = () => transport.reconnectNow();
  window.addEventListener('online', reconnect);
  cleanup.push(() => window.removeEventListener('online', reconnect));
  // Offline senders are asked again every minute while PingDost is open (their devices get a
  // `file` push at most every 10 minutes).
  const retryTimer = setInterval(() => {
    void direct.retryFailures(['source_offline']).catch(() => undefined);
  }, 60_000);
  cleanup.push(
    () => clearInterval(retryTimer),
    () => direct.stop(),
  );

  // Presence watched per part of the app (the open chat, the Games page), merged.
  const watched = new Map<string, string[]>();
  const local = Object.fromEntries(
    ENGINE_METHODS.map((name) => [
      name,
      (...args: unknown[]) =>
        (engine[name] as (...a: unknown[]) => Promise<unknown>).apply(engine, args),
    ]),
  );
  const client = {
    ...local,
    watchPresence: (userIds: string[], key = 'chat') => {
      watched.set(key, userIds);
      transport.watchPresence(mergedWatch(watched));
      return Promise.resolve();
    },
    downloadAttachment: (messageId, role) => transfers.download(messageId, role),
    sendFile: (conversationId, file, options) => transfers.sendFile(conversationId, file, options),
    forwardFile: (messageId, conversationIds, forwarded) =>
      transfers.forwardFile(messageId, conversationIds, forwarded),
    retryUpload: (messageId) => transfers.retryUpload(messageId),
    transfers: () => Promise.resolve(transfers.snapshot()),
    applyCacheLimit: () => transfers.applyCacheLimit(),
    clearCache: () => transfers.clearCache(),
    clearChat: async (conversationId, keep) => {
      // The cached files of what goes, found before the messages are gone.
      const kept = new Set(keep);
      const files: string[] = [];
      let before: MessageCursor | undefined;
      for (;;) {
        const page = await engine.listMessages(conversationId, {
          limit: 500,
          ...(before ? { before } : {}),
        });
        for (const m of page) {
          if (kept.has(m.messageId) || !m.attachment) continue;
          files.push(m.attachment.attachmentId);
          if (m.attachment.thumbnail) files.push(m.attachment.thumbnail.attachmentId);
        }
        const oldest = page.at(-1);
        if (!oldest || page.length < 500) break;
        before = { sortAt: oldest.sortAt, messageId: oldest.messageId };
      }
      const removed = await engine.clearConversation(conversationId, { keep });
      await fileCache()
        .delete(files)
        .catch(() => undefined);
      // Direct downloads and offers of the cleared messages.
      void direct.collect().catch(() => undefined);
      return removed;
    },
    directSnapshot: async () => {
      await direct.start();
      return direct.snapshot();
    },
    pauseDirect: (attachmentId) => direct.pause(attachmentId),
    resumeDirect: (attachmentId) => direct.resume(attachmentId),
    cancelDirect: (attachmentId) => direct.cancel(attachmentId),
    stopSharing: (attachmentId) => direct.stopSharing(attachmentId),
    allowAccess: (attachmentId) => {
      direct.allowAccess(attachmentId);
      return Promise.resolve();
    },
    onDirect: (listener) => {
      directListeners.add(listener);
      return () => {
        directListeners.delete(listener);
      };
    },
    subscribe: (conversationId, listener) => engine.subscribe(conversationId, listener),
    onListChanged: (listener) => engine.onConversationListChanged(listener),
    onEngineEvent: (listener) => engine.onEvent(listener),
    onHistorySync: (listener) => engine.onHistorySync(listener),
    onCallSignal: (listener) => engine.onCallSignal(listener),
    onGameEvent: (listener) => engine.onGameEvent(listener),
    onTransfer: (listener) => {
      transferListeners.add(listener);
      return () => {
        transferListeners.delete(listener);
      };
    },
  } as ChatClient;

  await engine.start();
  transport.start();
  visibility();
  void direct.start().catch(() => undefined);
  // Heals an interrupted first key upload and tops up one-time keys (ADR 0011).
  void engine.replenishKeys({ ensureFallback: true }).catch(() => undefined);

  const handle = (message: BusMessage) => {
    switch (message.type) {
      case 'call': {
        const { id, from, method, args } = message;
        // Called on the client, so the engine method keeps its `this`.
        const methods = client as unknown as Record<string, (...a: unknown[]) => Promise<unknown>>;
        void methods[method]!(...args).then(
          (value) => post({ type: 'result', id, to: from, ok: true, value }),
          (error: unknown) =>
            post({ type: 'result', id, to: from, ok: false, error: toWireError(error) }),
        );
        break;
      }
      case 'hello':
        sharePrefs();
        post({ type: 'status', status: router.status$.value });
        void engine.historySyncStatus().then((status) => post({ type: 'sync', status }));
        break;
      case 'prefs_changed':
        void Promise.all([loadPrefs(), loadCircle(store)]).then(sharePrefs, () => undefined);
        break;
      default:
        break;
    }
  };

  return {
    client,
    handle,
    async stop() {
      for (const remove of cleanup.splice(0)) remove();
      transport.stop();
      await engine.stop();
      router.dispose();
    },
  };
}

/** The users every part of the app watches, the open chat's first, at most 32 (the server's cap). */
export function mergedWatch(watched: ReadonlyMap<string, readonly string[]>): string[] {
  const chat = watched.get('chat') ?? [];
  const rest = [...watched].filter(([key]) => key !== 'chat').flatMap(([, ids]) => ids);
  return [...new Set([...chat, ...rest])].slice(0, 32);
}
