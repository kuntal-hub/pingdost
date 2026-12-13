// The chat engine of the signed-in device (ADR 0012): one per process, started in the
// `ready` stage and stopped on sign-out. It owns the gateway socket:
// - foreground: connected, presence "online" (if the user shares it);
// - background: presence off at once, the socket closed after a grace period; after that a
//   push wake (`push/wake.ts`) connects it briefly, and received messages become local
//   notifications;
// - network back: reconnect now instead of waiting out the backoff;
// - 4001: token refresh through the auth store; revoked: chat data wiped and signed out.
// While the engine runs, every change to the Olm account goes through it. Receipts, typing
// and blocks follow the account's privacy settings and block list (Phase 11). It also serves
// linked browsers their history and, from the vault, files they ask for (ADR 0021). With
// "Nearby messaging" on, the router also reaches contacts' phones in Bluetooth range when the
// Internet is down (ADR 0024; `nearby/service.ts`).
import * as Network from 'expo-network';
import * as SecureStore from 'expo-secure-store';
import { AppState } from 'react-native';
import { z } from 'zod';
import { create } from 'zustand';

import { api, authStore } from '@/api';
import { clearFolder, workDir } from '@/attachments/files';
import { AttachmentRepo } from '@/attachments/repo';
import { startTransfers } from '@/attachments/transfers';
import { clearPlaintext, watchPlaintext } from '@/attachments/view';
import { callInProgress, startCalls } from '@/calls/runtime';
import { publicConfig } from '@/config';
import { getCryptoContext } from '@/crypto/bootstrap';
import { getOrCreateSecret, SECRET_ITEMS, SECURE_STORE_OPTIONS } from '@/crypto/secrets';
import { readSetting, SETTING_KEYS, writeSetting } from '@/db/settings';
import { syncSql } from '@/db/sync-sql';
import { OfferRepo } from '@/direct/offers';
import { directInProgress, startDirect } from '@/direct/runtime';
import { startMeshFiles } from '@/nearby/files';
import { createNearby, disposeNearby, startNearby } from '@/nearby/service';
import { installNotifier } from '@/push/notifications';
import { onPhoneRequested, refreshPhoneRequests } from '@/recovery/approvals';
import { wipeThisPhone } from '@/recovery/wipe';
import { cachedPrivacy, useAccount } from '@/settings/account';
import { vaultSyncFiles } from '@/sync/files';
import type { CryptoProvider } from '@pingdost/crypto/core';
import { createNearbyIdentity, MessageEngine } from '@pingdost/message-engine';
import { TransportRouter, WsTransport, type TransportStatus } from '@pingdost/transport';

import { isBlocked, useBlocks } from './blocks';
import { inCircle, useCircle } from './circle';
import { useCircleActivity } from './circle-activity';
import { SqliteEngineStore } from './sqlite-store';
import { StarRepo, startStars } from './starred';

/** How long the socket stays open after the app leaves the foreground. */
const BACKGROUND_GRACE_MS = 30_000;

export interface ChatRuntime {
  engine: MessageEngine;
  transport: WsTransport;
  userId: string;
  deviceId: string;
  /** This account's identity key (public), for safety numbers. */
  accountIdentityKey: string | undefined;
}

interface ChatState {
  runtime: ChatRuntime | null;
  /** The Internet (gateway socket) only; nearby has its own state (`useNearby`). */
  status: TransportStatus;
  /** Watched users' presence (the open chat's peer), when they share it. */
  presence: Record<string, boolean>;
  /** A newer socket of this device took over (e.g. a second app process). */
  replaced: boolean;
}

export const useChatStore = create<ChatState>()(() => ({
  runtime: null,
  status: 'offline',
  presence: {},
  replaced: false,
}));

let running: Promise<ChatRuntime> | undefined;
let teardown: (() => Promise<void>) | undefined;

/** Starts the engine once; later calls return the same runtime. */
export function startChat(): Promise<ChatRuntime> {
  running ??= boot().catch((error: unknown) => {
    running = undefined;
    throw error;
  });
  return running;
}

/** Stops the engine and closes the socket. Local data stays. */
export async function stopChat(): Promise<void> {
  const current = running;
  running = undefined;
  if (!current) return;
  await current.catch(() => undefined);
  const stop = teardown;
  teardown = undefined;
  await stop?.();
  useChatStore.setState({ runtime: null, status: 'offline', presence: {}, replaced: false });
}

const watched = new Map<string, readonly string[]>();

/**
 * Watches these users' presence for one part of the app (`key`: the open chat by default, or the
 * Games tab; pass [] when done). The socket watches every part's users together, the open
 * chat's first, at most 32 (the server's cap).
 */
export function watchPresence(userIds: readonly string[], key = 'chat'): void {
  watched.set(key, userIds);
  const chat = watched.get('chat') ?? [];
  const rest = [...watched].filter(([k]) => k !== 'chat').flatMap(([, ids]) => ids);
  const all = [...new Set([...chat, ...rest])].slice(0, 32);
  useChatStore.getState().runtime?.transport.watchPresence(all);
}

async function ownIdentityKey(provider: CryptoProvider): Promise<string | undefined> {
  const secret = await SecureStore.getItemAsync(
    SECRET_ITEMS.accountIdentityKey,
    SECURE_STORE_OPTIONS,
  );
  if (!secret) return undefined;
  const key = provider.restoreSigningKey(secret);
  try {
    return key.publicKey();
  } finally {
    key.dispose();
  }
}

/** The contacts a restore left to tell (ackup/restore.ts), asked once. */
async function announceRestore(
  db: Parameters<typeof readSetting>[0],
  engine: MessageEngine,
): Promise<void> {
  const peers = await readSetting(db, SETTING_KEYS.announce, z.array(z.string()));
  if (!peers?.length) return;
  await engine.announceNewDevice(peers);
  await writeSetting(db, SETTING_KEYS.announce, []);
}

async function boot(): Promise<ChatRuntime> {
  const session = authStore.getState().session;
  if (!session?.deviceId || !publicConfig) throw new Error('chat needs a registered device');
  const userId = session.user.userId;
  const deviceId = session.deviceId;
  const context = await getCryptoContext();
  const { db } = context.database;
  const pickleKey = await getOrCreateSecret(SECRET_ITEMS.pickleKey);
  const accountIdentityKey = await ownIdentityKey(context.provider);

  const transport = new WsTransport({
    url: publicConfig.wsUrl,
    getAccessToken: () => authStore.getState().accessToken(),
    refreshToken: () => authStore.getState().refresh(),
  });
  // The engine and the attachment rows run on the sync calls (`db/sync-sql.ts`): a send or a
  // receive is dozens of small statements, and the async calls cost a native round trip each.
  const fastDb = syncSql(db);
  const store = new SqliteEngineStore(fastDb);
  // The Internet first; nearby reaches contacts' phones in range (null without the module).
  const nearby = createNearby(
    createNearbyIdentity({
      self: { userId, deviceId },
      crypto: context.provider,
      account: context.store.account,
      store,
      blocked: isBlocked,
    }),
    db,
  );
  const router = new TransportRouter(nearby ? [transport, nearby] : [transport]);
  const repo = new AttachmentRepo(fastDb, (work) => store.exclusive(work));
  const engine = new MessageEngine({
    self: { userId, deviceId, ...(accountIdentityKey ? { accountIdentityKey } : {}) },
    crypto: context.provider,
    account: context.store.account,
    pickleKey,
    store,
    transport: router,
    api: { ...api.keys, keys: api.keys, groups: api.groups },
    // The privacy toggles (Settings → Privacy); read receipts are reciprocal (ADR 0014).
    receipts: (type) => {
      const privacy = useAccount.getState().privacy;
      return type === 'read'
        ? (privacy?.readReceipts ?? false)
        : (privacy?.deliveryReceipts ?? true);
    },
    typingIndicators: () => useAccount.getState().privacy?.typingIndicators ?? true,
    blocked: isBlocked,
    // One-to-one content only from the circle (Phase 37); the only check over nearby and mesh.
    circle: inCircle,
    historySync: { files: vaultSyncFiles(repo) },
    ...(__DEV__
      ? {
          log: (level: string, message: string, fields?: object) =>
            console.log(`[engine] ${level}: ${message}`, fields ?? ''),
        }
      : {}),
  });

  const cleanup: (() => void)[] = [];
  let backgroundTimer: ReturnType<typeof setTimeout> | undefined;

  const foreground = () => {
    clearTimeout(backgroundTimer);
    transport.start();
    transport.reconnectNow();
    transport.setPresence(true);
    void refreshPhoneRequests().catch(() => undefined);
    void useCircle
      .getState()
      .load()
      .catch(() => undefined);
    // Permissions or Bluetooth may have changed meanwhile; the foreground service starts only
    // from here.
    void startNearby().catch(() => undefined);
  };
  const background = () => {
    transport.setPresence(false);
    clearTimeout(backgroundTimer);
    // A ringing or live call keeps the socket (signaling, ICE restarts; ADR 0029), and so does a
    // direct file on the move (resumes and new pulls need the signaling; ADR 0056).
    const stopUnlessInCall = () => {
      if (callInProgress() || directInProgress()) {
        backgroundTimer = setTimeout(stopUnlessInCall, BACKGROUND_GRACE_MS);
        return;
      }
      transport.stop();
    };
    backgroundTimer = setTimeout(stopUnlessInCall, BACKGROUND_GRACE_MS);
  };

  cleanup.push(
    // Local notifications for messages that arrive while the app is not on screen (Phase 12).
    installNotifier(engine),
    transport.status$.subscribe(
      (status) =>
        // Presence comes only over this socket: without it, "online" would stay on screen. A new
        // socket asks again for the open chat's peer.
        useChatStore.setState((state) => ({
          status,
          presence: status === 'online' ? state.presence : {},
        })),
      { emitCurrent: true },
    ),
    transport.onEvent((event) => {
      switch (event.type) {
        case 'otk_low':
          void engine.replenishKeys().catch(() => undefined);
          break;
        case 'presence':
          useChatStore.setState((state) => ({
            presence: { ...state.presence, [event.userId]: event.online },
          }));
          break;
        case 'replaced':
          useChatStore.setState({ replaced: true });
          break;
        case 'group_changed':
          // Membership changed on the server: apply its removals now (ADR 0016).
          void engine.syncGroup(event.groupId).catch(() => undefined);
          break;
        case 'circle_changed':
          // A request, an accept, a removal (Phase 37), or someone's new picture or setting
          // (ADR 0057): refetch the lists, which refresh the cached profiles.
          void useCircle
            .getState()
            .load()
            .catch(() => undefined);
          // This account's own picture changed on another device.
          if (event.userId === userId) {
            void useAccount
              .getState()
              .load()
              .catch(() => undefined);
          }
          break;
        case 'primary_transfer':
          // A new phone wants this account (ADR 0022): ask the user here.
          void onPhoneRequested().catch(() => undefined);
          break;
        case 'revoked':
          void revoked();
          break;
        default:
          break;
      }
    }),
  );
  const appState = AppState.addEventListener('change', (state) => {
    if (state === 'active') foreground();
    else background();
  });
  cleanup.push(() => appState.remove());
  const network = Network.addNetworkStateListener((state) => {
    if (state.isConnected && state.isInternetReachable !== false) transport.reconnectNow();
  });
  cleanup.push(() => network.remove());

  /**
   * This device was revoked: its identity is burned, so everything goes, as with "Remove data"
   * (a new phone holds the account now; ADR 0022). Clearing only the chats left this device's
   * own record behind, so no other account could set the phone up afterwards.
   */
  async function revoked() {
    await stopChat();
    await wipeThisPhone();
  }

  teardown = async () => {
    clearTimeout(backgroundTimer);
    for (const remove of cleanup.splice(0)) remove();
    transport.stop();
    await disposeNearby();
    await engine.stop();
    router.dispose();
  };

  // The toggles and block list the engine consults: the cached copies before any message is
  // handled, then the server's in the background.
  const privacy = await cachedPrivacy().catch(() => null);
  if (privacy && !useAccount.getState().privacy) useAccount.setState({ privacy });
  await useBlocks
    .getState()
    .loadCached()
    .catch(() => undefined);
  await useCircle
    .getState()
    .loadCached()
    .catch(() => undefined);
  // The Circle tab's dot for entries recorded before the app last closed (CHANGES 2026-12-13).
  void useCircleActivity
    .getState()
    .load()
    .catch(() => undefined);
  void useAccount
    .getState()
    .load()
    .catch(() => undefined);
  void useBlocks
    .getState()
    .load()
    .catch(() => undefined);
  void useCircle
    .getState()
    .load()
    .catch(() => undefined);
  await engine.start();
  // Attachments (ADR 0018): leftover plaintext from an earlier run goes first; then queued
  // transfers resume and new messages' previews download.
  clearPlaintext();
  clearFolder(workDir());
  const attachments = {
    engine,
    provider: context.provider,
    repo,
    api: api.attachments,
    userId,
    deviceId,
  };
  cleanup.push(
    watchPlaintext(),
    startTransfers(attachments),
    // Direct files (ADR 0056): pulled from and served by devices over data channels.
    startDirect({
      context: attachments,
      offers: new OfferRepo(fastDb, (work) => store.exclusive(work)),
      userId,
      iceServers: async () => (await api.calls.turnCredentials()).iceServers,
    }),
    // Files over the nearby mesh (ADR 0027), after the attachment context exists.
    startMeshFiles(db, nearby),
    // Calls (ADR 0029): invites arrive as soon as the engine runs, also in a push wake.
    startCalls({ engine, userId, deviceId }),
    // Starred messages (CHANGES 2026-12-06), on this phone only.
    startStars(new StarRepo(fastDb, (work) => store.exclusive(work)), engine),
  );
  // Nearby starts with the app on screen (`foreground`), not in a push wake: the foreground
  // service it needs can only start from there.
  if (AppState.currentState === 'active') foreground();
  // Heals an interrupted first key upload and tops up one-time keys (ADR 0011).
  void engine
    .replenishKeys({ ensureFallback: true })
    // After a restore: contacts' devices learn about this phone and resend what the old one
    // missed (ADR 0022). Done once the keys they need are published.
    .then(() => announceRestore(db, engine))
    .catch(() => undefined);

  const runtime: ChatRuntime = { engine, transport, userId, deviceId, accountIdentityKey };
  useChatStore.setState({ runtime });
  return runtime;
}
