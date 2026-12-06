// Nearby sharing over Wi-Fi Direct (Phase 52, ADR 0056 §8), without React Native so it runs in
// unit tests over a fake radio:
// - `WifiShare` (the sender): one group for this phone's open offers, a token per receiving
//   phone sent in a NEARBY_OFFER over E2EE (over Bluetooth with no Internet), up to 3 pulls at
//   once, and the group closed once it has been idle for a minute;
// - `WifiJoins` + `pullOverWifi` (a receiver): join the named group (shared by pulls from the
//   same sender), connect to the owner, open with the token, pull like any direct file.
import {
  NEARBY_TOKEN_BYTES,
  NearbyShareHost,
  pullNearby,
  socketPipe,
  type FetchOptions,
  type FileSource,
  type FrameSocket,
  type NearbyServeEvent,
  type Recipient,
} from '@pingdost/file-transfer';
import { uuidv7, type FileSignalData } from '@pingdost/protocol';

export interface WifiGroup {
  networkName: string;
  passphrase: string;
  port: number;
}

/** What the Wi-Fi Direct module offers (the real one, or a fake in tests). */
export interface WifiPort {
  createGroup(): Promise<WifiGroup>;
  closeGroup(): Promise<void>;
  /** The group owner's address once joined. */
  joinGroup(networkName: string, passphrase: string): Promise<string>;
  leaveGroup(): Promise<void>;
  connect(host: string, port: number): Promise<FrameSocket>;
  onSocket(listener: (socket: FrameSocket) => void): () => void;
}

/** A NEARBY_OFFER's token works this long, counted again from each step of a pull with it. */
export const WIFI_OFFER_TTL_MS = 10 * 60_000;
/** The group closes after this long with nothing moving and no live offer. */
export const WIFI_GROUP_IDLE_MS = 60_000;
const IDLE_CHECK_MS = 15_000;

export interface WifiShareOptions {
  port: WifiPort;
  selfDeviceId: string;
  /** E2EE file signaling (the engine's `sendFileSignal`). */
  send: (userId: string, deviceId: string, signal: FileSignalData) => Promise<{ ok: boolean }>;
  source: (attachmentId: string) => Promise<FileSource>;
  onEvent?: (event: NearbyServeEvent) => void;
  random?: (length: number) => Uint8Array;
  now?: () => number;
}

export interface ShareInput {
  attachmentId: string;
  messageId: string;
  conversationId: string;
  to: readonly Recipient[];
}

export class WifiShare {
  readonly #options: WifiShareOptions;
  readonly #host: NearbyShareHost;
  readonly #now: () => number;
  #group: Promise<WifiGroup> | undefined;
  #offSocket: (() => void) | undefined;
  #timer: ReturnType<typeof setInterval> | undefined;
  #lastUse = 0;
  #liveUntil = 0;
  /** The token each phone was sent, by `attachmentId:deviceId`. */
  readonly #tokens = new Map<string, Uint8Array>();

  constructor(options: WifiShareOptions) {
    this.#options = options;
    this.#now = options.now ?? Date.now;
    this.#host = new NearbyShareHost({
      now: this.#now,
      onEvent: (event) => {
        const now = this.#now();
        this.#lastUse = now;
        if (event.state !== 'done') {
          // A pull that moved (or was cut) can come back for TTL more: Retry resumes it here.
          const until = now + WIFI_OFFER_TTL_MS;
          this.#host.renew(event.attachmentId, event.deviceId, until);
          this.#liveUntil = Math.max(this.#liveUntil, until);
        }
        options.onEvent?.(event);
      },
    });
  }

  /** Pulls running now. */
  get active(): number {
    return this.#host.active;
  }

  get open(): boolean {
    return this.#group !== undefined;
  }

  /**
   * Opens the group if needed and sends each phone its own offer; returns the phones the offer
   * went to. Module errors (`ERR_UNSUPPORTED`, `ERR_BUSY`, …) reject: the caller falls back.
   */
  async share(input: ShareInput): Promise<Recipient[]> {
    const group = await this.#ensureGroup();
    const now = this.#now();
    const expiresAt = now + WIFI_OFFER_TTL_MS;
    this.#liveUntil = Math.max(this.#liveUntil, expiresAt);
    this.#lastUse = now;
    const random = this.#options.random ?? ((n) => crypto.getRandomValues(new Uint8Array(n)));
    const reached: Recipient[] = [];
    for (const to of input.to) {
      const key = `${input.attachmentId}:${to.deviceId}`;
      // A phone that asks again gets its working token again (a new one would refuse a pull it
      // may be starting with the old): found when a retry right after a Wi-Fi cut failed to
      // join, dropped the offer, and the sender, still holding a live token, sent nothing.
      const kept = this.#host.offering(input.attachmentId, to.deviceId)
        ? this.#tokens.get(key)
        : undefined;
      const token = kept ?? random(NEARBY_TOKEN_BYTES);
      if (kept) {
        this.#host.renew(input.attachmentId, to.deviceId, expiresAt);
      } else {
        this.#host.remove(input.attachmentId, to.deviceId);
        this.#host.add({
          token,
          attachmentId: input.attachmentId,
          deviceId: to.deviceId,
          expiresAt,
          source: () => this.#options.source(input.attachmentId),
        });
      }
      this.#tokens.set(key, token);
      const result = await this.#options
        .send(to.userId, to.deviceId, {
          transferId: uuidv7(),
          type: 'nearby_offer',
          messageId: input.messageId,
          conversationId: input.conversationId,
          attachmentId: input.attachmentId,
          requesterDeviceId: to.deviceId,
          sourceDeviceId: this.#options.selfDeviceId,
          nearby: { ...group, token },
        })
        .catch(() => ({ ok: false }));
      if (result.ok) {
        reached.push(to);
      } else if (!kept) {
        this.#host.remove(input.attachmentId, to.deviceId);
        this.#tokens.delete(key);
      }
    }
    if (reached.length === 0) await this.checkIdle();
    return reached;
  }

  /** Opens the group now (before a file is sent), so a failure can still change the route. */
  async prepare(): Promise<void> {
    await this.#ensureGroup();
    this.#lastUse = this.#now();
  }

  /** Whether the group is open and this phone holds a working token for this file. */
  offering(attachmentId: string, deviceId: string): boolean {
    return this.#group !== undefined && this.#host.offering(attachmentId, deviceId);
  }

  /** Stop sharing: later sockets for it are refused. */
  stop(attachmentId: string): void {
    this.#host.remove(attachmentId);
    for (const key of [...this.#tokens.keys()]) {
      if (key.startsWith(`${attachmentId}:`)) this.#tokens.delete(key);
    }
  }

  /** Closes the group once nothing moves, no offer is live, and a minute passed. */
  async checkIdle(): Promise<void> {
    if (!this.#group || this.#host.active > 0) return;
    const now = this.#now();
    const live = this.#host.size > 0 && now < this.#liveUntil;
    if (live || now - this.#lastUse < WIFI_GROUP_IDLE_MS) return;
    await this.close();
  }

  async close(): Promise<void> {
    const group = this.#group;
    this.#group = undefined;
    clearInterval(this.#timer);
    this.#timer = undefined;
    this.#offSocket?.();
    this.#offSocket = undefined;
    this.#host.close();
    this.#tokens.clear();
    this.#liveUntil = 0;
    if (group) await this.#options.port.closeGroup().catch(() => undefined);
  }

  #ensureGroup(): Promise<WifiGroup> {
    if (this.#group) return this.#group;
    const { port } = this.#options;
    this.#offSocket = port.onSocket((socket) => {
      this.#lastUse = this.#now();
      void this.#host.accept(socketPipe(socket));
    });
    const group = port.createGroup();
    this.#group = group;
    group.catch(() => {
      if (this.#group === group) {
        this.#group = undefined;
        this.#offSocket?.();
        this.#offSocket = undefined;
      }
    });
    this.#timer ??= setInterval(() => void this.checkIdle(), IDLE_CHECK_MS);
    return group;
  }
}

/**
 * The group this phone joined, shared by every pull from that sender; left when the last one
 * ends. A pull from another sender's group while one is in use is BUSY (the caller falls back).
 */
export class WifiJoins {
  #joined: { name: string; host: Promise<string>; users: number } | undefined;

  constructor(private readonly port: WifiPort) {}

  async join(networkName: string, passphrase: string): Promise<string> {
    const joined = this.#joined;
    if (joined && joined.name !== networkName) {
      throw Object.assign(new Error('joined to another group'), { code: 'ERR_BUSY' });
    }
    if (joined) {
      joined.users++;
      return joined.host;
    }
    const entry = {
      name: networkName,
      host: this.port.joinGroup(networkName, passphrase),
      users: 1,
    };
    this.#joined = entry;
    try {
      return await entry.host;
    } catch (error) {
      if (this.#joined === entry) this.#joined = undefined;
      throw error;
    }
  }

  async release(networkName: string): Promise<void> {
    const joined = this.#joined;
    if (!joined || joined.name !== networkName) return;
    joined.users--;
    if (joined.users > 0) return;
    this.#joined = undefined;
    await this.port.leaveGroup().catch(() => undefined);
  }
}

/** One pull over a NEARBY_OFFER: join, connect, hello with the token, then the pull itself. */
export async function pullOverWifi(
  port: WifiPort,
  joins: WifiJoins,
  offer: NonNullable<FileSignalData['nearby']>,
  options: FetchOptions,
): Promise<void> {
  const host = await joins.join(offer.networkName, offer.passphrase);
  try {
    const socket = await port.connect(host, offer.port);
    const pipe = socketPipe(socket);
    try {
      await pullNearby(pipe, offer.token, options);
    } finally {
      pipe.close();
    }
  } finally {
    await joins.release(offer.networkName);
  }
}
