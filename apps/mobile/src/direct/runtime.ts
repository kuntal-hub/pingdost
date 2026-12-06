// Direct files on this phone (ADR 0056): the shared `DirectTransfers` on react-native-webrtc data
// channels, signaled through the engine. It
// - serves the files this phone offers (`direct_offers`): from the vault copy, or from the
//   original re-encrypted chunk by chunk (100 MB and up; no copy);
// - pulls incoming direct files whose `attachments` rows (`via = 'direct'`) are queued, into the
//   vault like a staged download, resuming from the chunks already there;
// - keeps live progress (speed, route) for the bubbles and the Transfers screen;
// - runs the `dataSync` foreground service while anything moves, and keeps the socket open in the
//   background meanwhile (`directInProgress`);
// - asks offline senders again every minute while the app is open (their phone gets a `file`
//   push at most every 10 minutes);
// - nearby (Phase 52): serves pulls over this phone's Wi-Fi Direct group, and pulls a file over
//   Wi-Fi Direct first when its sender sent a NEARBY_OFFER (`nearby/wifi-direct.ts`).
import { File, Paths } from 'expo-file-system';
import * as Network from 'expo-network';
import { AppState } from 'react-native';
import { create } from 'zustand';

import { autoSave } from '@/attachments/auto-save';
import { maybeAttachmentContext, type AttachmentContext } from '@/attachments/context';
import { readRange, removeFile, vaultFile } from '@/attachments/files';
import type { AttachmentRow } from '@/attachments/repo';
import { setProgress, touched, useTransferStore } from '@/attachments/transfers';
import { useCallPrefs } from '@/calls/prefs';
import { nearbyReaches } from '@/nearby/service';
import {
  dropWifiOffer,
  pullWifi,
  shareOverWifi,
  startWifiDirect,
  stopWifiShare,
  wifiOfferFor,
  wifiUploads,
} from '@/nearby/wifi-direct';
import { ciphertextSizeFor } from '@pingdost/attachments';
import { directFailureOf, formatSpeed, type DirectFailure } from '@pingdost/chat-core';
import {
  ciphertextSource,
  DirectTransfers,
  plaintextSource,
  TransferError,
  type FileSource,
  type IceServer,
  type NearbyServeEvent,
  type OfferStore,
  type Recipient,
  type TransferProgress,
} from '@pingdost/file-transfer';
import type { AttachmentInfo, MessageRecord } from '@pingdost/message-engine';
import { fromBase64 } from '@pingdost/protocol';

import { PingdostFiles } from './native';
import { offerLive, type OfferRepo, type StoredOffer } from './offers';
import { nativeDirectPlatform } from './platform';
import { VaultSink } from './sink';
import { keptOriginalsDir } from './source';

/** A download's live state while it runs. */
export interface DownProgress {
  state: 'connecting' | 'transferring' | 'waiting';
  bytes: number;
  total: number;
  bytesPerSecond: number;
  /** `wifi_direct`: pulled over the sender's Wi-Fi Direct group (Phase 52). */
  route: 'direct' | 'relay' | 'wifi_direct' | undefined;
}

/** A pull this phone serves, while it runs. */
export interface UpProgress {
  id: string;
  attachmentId: string;
  messageId: string;
  peerUserId: string;
  peerDeviceId: string;
  state: TransferProgress['state'];
  bytes: number;
  total: number;
  bytesPerSecond: number;
  route: 'direct' | 'relay' | 'wifi_direct' | undefined;
}

interface DirectStore {
  down: Record<string, DownProgress>;
  up: Record<string, UpProgress>;
  /** Offers whose original went away (a pull failed with `file_changed`). */
  fileChanged: Record<string, true>;
  /** Bumped when offers change (done devices, Stop sharing). */
  offersRevision: number;
}

export const useDirectStore = create<DirectStore>()(() => ({
  down: {},
  up: {},
  fileChanged: {},
  offersRevision: 0,
}));

/** Room kept free on the phone beyond the file itself. */
const SPACE_MARGIN_BYTES = 200 * 1_048_576;
/** Downloads at once; thumbnails have their own lane so previews never wait. */
const SLOTS = { file: 2, thumbnail: 4 } as const;
const RETRY_OFFLINE_MS = 60_000;
/** Offline senders are asked again for this long after their message. */
const RETRY_FOR_MS = 7 * 86_400_000;

interface Running {
  role: AttachmentRow['role'];
  /** Set by `stopDirect` (or sign-out); a pull not started yet never starts. */
  stopped: boolean;
  cancel: () => void;
  settled: Promise<unknown>;
}

interface DirectRuntime {
  transfers: DirectTransfers;
  offers: OfferRepo;
  context: AttachmentContext;
}

let current: DirectRuntime | undefined;
const downloads = new Map<string, Running>();

/** Something moves right now (the socket and the foreground service stay up). */
export function directInProgress(): boolean {
  return downloads.size > 0 || (current?.transfers.activeUploads ?? 0) > 0 || wifiUploads() > 0;
}

export function directOffers(): OfferRepo | undefined {
  return current?.offers;
}

function bumpOffers(messageId?: string): void {
  useDirectStore.setState((state) => ({ offersRevision: state.offersRevision + 1 }));
  if (messageId) touched(messageId);
}

/**
 * A send stored new offers: bubbles that drew before them (the message goes out first, and a big
 * file's Preparing pass makes that gap long) read their offer again.
 */
export function offersChanged(messageId: string): void {
  bumpOffers(messageId);
}

function infoFor(message: MessageRecord | undefined, attachmentId: string): AttachmentInfo | null {
  const info = message?.kind === 'attachment' ? message.attachment : null;
  if (!info) return null;
  if (info.attachmentId === attachmentId) return info;
  return info.thumbnail?.attachmentId === attachmentId ? info.thumbnail : null;
}

/** Bytes of the picked original; `file_changed` when it can no longer be read. */
async function readOriginal(uri: string, offset: number, length: number): Promise<Uint8Array> {
  try {
    if (PingdostFiles) return await PingdostFiles.readAt(uri, offset, length);
    return await readRange(new File(uri), offset, offset + length);
  } catch {
    throw new TransferError('refused', 'file_changed');
  }
}

/** What a pull of this offered file reads: the vault copy, or the original re-encrypted. */
async function sourceFor(
  offers: OfferRepo,
  context: AttachmentContext,
  attachmentId: string,
): Promise<FileSource> {
  const stored = await offers.get(attachmentId);
  if (!stored) throw new TransferError('refused', 'not_found');
  if (stored.source === 'vault') {
    const file = vaultFile(stored.attachmentId);
    if (!file.exists) throw new TransferError('refused', 'file_changed');
    return ciphertextSource({
      ciphertextSize: ciphertextSizeFor(stored.plaintextSize),
      chunkHashes: stored.chunkHashes,
      read: (offset, length) => readRange(file, offset, offset + length),
    });
  }
  const info = infoFor(await context.engine.getMessage(stored.messageId), stored.attachmentId);
  if (!info || !stored.sourceUri) throw new TransferError('refused', 'file_changed');
  const uri = stored.sourceUri;
  return plaintextSource(context.provider, {
    key: fromBase64(info.key),
    noncePrefix: fromBase64(info.noncePrefix),
    plaintextSize: stored.plaintextSize,
    chunkHashes: stored.chunkHashes,
    read: (offset, length) => readOriginal(uri, offset, length),
  });
}

function offerStore(offers: OfferRepo, context: AttachmentContext): OfferStore {
  return {
    get: (attachmentId) => offers.get(attachmentId),
    source: (offer) => sourceFor(offers, context, offer.attachmentId),
    async markDone(attachmentId, deviceId) {
      const offer = await offers.markDone(attachmentId, deviceId);
      bumpOffers(offer?.messageId);
    },
  };
}

// Progress and the foreground service

let serviceOn = false;
let serviceText = '';
let serviceTimer: ReturnType<typeof setTimeout> | undefined;

function serviceLine(): string {
  const { down, up } = useDirectStore.getState();
  const receiving = Object.values(down);
  const sending = Object.values(up).filter((u) => u.state !== 'done' && u.state !== 'failed');
  const speed = [...receiving, ...sending].reduce((sum, p) => sum + p.bytesPerSecond, 0);
  const parts: string[] = [];
  if (receiving.length > 0)
    parts.push(`Receiving ${receiving.length === 1 ? 'a file' : `${receiving.length} files`}`);
  if (sending.length > 0)
    parts.push(`Sending ${sending.length === 1 ? 'a file' : `${sending.length} files`}`);
  if (speed > 0) parts.push(formatSpeed(speed));
  return parts.join(' · ') || 'Getting files ready';
}

/** Starts, updates (at most once a second) or stops the foreground service. */
function syncService(): void {
  const files = PingdostFiles;
  if (!files) return;
  const busy = directInProgress();
  if (!busy) {
    clearTimeout(serviceTimer);
    serviceTimer = undefined;
    if (serviceOn) {
      serviceOn = false;
      files.stopService();
    }
    return;
  }
  if (!serviceOn) {
    // Android lets a foreground service start only while the app is on screen.
    if (AppState.currentState !== 'active') return;
    serviceOn = true;
    serviceText = serviceLine();
    files.startService('PingDost', serviceText);
    return;
  }
  if (serviceTimer) return;
  serviceTimer = setTimeout(() => {
    serviceTimer = undefined;
    if (!serviceOn) return;
    const next = serviceLine();
    if (next !== serviceText) {
      serviceText = next;
      files.updateService('PingDost', next);
    }
  }, 1_000);
}

/** Dev builds: when each transfer started moving bytes, for its end-of-transfer log line. */
const devStarted = new Map<string, number>();

/** Dev builds log each transfer's start and end (IDs, sizes, codes, timings; never bytes). */
function devLogProgress(p: TransferProgress): void {
  if (!__DEV__) return;
  const key = `${p.direction}:${p.id}`;
  if (p.state === 'transferring' && !devStarted.has(key)) {
    devStarted.set(key, Date.now());
    if (__DEV__) {
      console.log(`[direct] ${p.direction} moving`, { id: p.attachmentId, route: p.route ?? '' });
    }
  }
  if (p.state !== 'done' && p.state !== 'failed') return;
  const started = devStarted.get(key);
  devStarted.delete(key);
  const seconds = started ? (Date.now() - started) / 1_000 : 0;
  if (!__DEV__) return;
  console.log(`[direct] ${p.direction} ${p.state}`, {
    id: p.attachmentId,
    bytes: p.total,
    seconds: Math.round(seconds * 10) / 10,
    mbPerSecond: seconds > 0 ? Math.round((p.total / 1_048_576 / seconds) * 100) / 100 : 0,
    route: p.route ?? '',
    error: p.error ? `${p.error.code}${p.error.reason ? `/${p.error.reason}` : ''}` : '',
    // An unexpected exception's text (`lost` wraps it); protocol errors carry codes only.
    detail: p.error && p.error.message !== p.error.code ? p.error.message.slice(0, 200) : '',
  });
}

function onProgress(p: TransferProgress): void {
  devLogProgress(p);
  if (p.direction === 'down') {
    // Pause and the bubble's bar read the shared progress, as for staged downloads.
    if (p.state !== 'done' && p.state !== 'failed') setProgress(p.attachmentId, p.bytes);
    useDirectStore.setState((state) => {
      const down = { ...state.down };
      if (p.state === 'done' || p.state === 'failed') delete down[p.attachmentId];
      else {
        down[p.attachmentId] = {
          state: p.state,
          bytes: p.bytes,
          total: p.total,
          bytesPerSecond: p.bytesPerSecond,
          route: p.route,
        };
      }
      return { down };
    });
  } else {
    useDirectStore.setState((state) => {
      const up = { ...state.up };
      if (p.state === 'done' || p.state === 'failed') delete up[p.id];
      else {
        up[p.id] = {
          id: p.id,
          attachmentId: p.attachmentId,
          messageId: p.messageId,
          peerUserId: p.peerUserId,
          peerDeviceId: p.peerDeviceId,
          state: p.state,
          bytes: p.bytes,
          total: p.total,
          bytesPerSecond: p.bytesPerSecond,
          route: p.route,
        };
      }
      const changed = p.state === 'failed' && p.error?.reason === 'file_changed';
      return changed
        ? { up, fileChanged: { ...state.fileChanged, [p.attachmentId]: true as const } }
        : { up };
    });
    if (p.state === 'done' || p.state === 'failed') touched(p.messageId);
  }
  syncService();
}

// Wi-Fi Direct (Phase 52)

/** Each Wi-Fi Direct share's message and receivers, for the Transfers screen. */
const wifiShares = new Map<string, { messageId: string; users: Map<string, string> }>();
const wifiRates = new Map<string, { at: number; bytes: number; rate: number }>();

/** Bytes per second, smoothed, for a transfer reported by bytes so far. */
function rateOf(id: string, bytes: number): number {
  const now = Date.now();
  const last = wifiRates.get(id);
  if (!last || bytes < last.bytes) {
    wifiRates.set(id, { at: now, bytes, rate: 0 });
    return 0;
  }
  const elapsed = now - last.at;
  if (elapsed < 500) return last.rate;
  const instant = ((bytes - last.bytes) * 1_000) / elapsed;
  const rate = last.rate > 0 ? last.rate * 0.6 + instant * 0.4 : instant;
  wifiRates.set(id, { at: now, bytes, rate });
  return rate;
}

function onWifiEvent(event: NearbyServeEvent): void {
  const id = `wifi:${event.attachmentId}:${event.deviceId}`;
  const share = wifiShares.get(event.attachmentId);
  const finished = event.state !== 'transferring';
  const rate = finished ? 0 : rateOf(id, event.sentBytes);
  if (finished) wifiRates.delete(id);
  useDirectStore.setState((state) => {
    const up = { ...state.up };
    if (finished) delete up[id];
    else {
      up[id] = {
        id,
        attachmentId: event.attachmentId,
        messageId: share?.messageId ?? '',
        peerUserId: share?.users.get(event.deviceId) ?? '',
        peerDeviceId: event.deviceId,
        state: 'transferring',
        bytes: event.sentBytes,
        total: event.total,
        bytesPerSecond: rate,
        route: 'wifi_direct',
      };
    }
    const changed = event.state === 'failed' && event.error?.reason === 'file_changed';
    return changed
      ? { up, fileChanged: { ...state.fileChanged, [event.attachmentId]: true as const } }
      : { up };
  });
  if (event.state === 'done') {
    void current?.offers
      .markDone(event.attachmentId, event.deviceId)
      .then((offer) => bumpOffers(offer?.messageId))
      .catch(() => undefined);
  } else if (finished && share) {
    touched(share.messageId);
  }
  syncService();
}

/**
 * Sends Wi-Fi Direct offers for a direct file this phone just sent (its offer is stored): the
 * phones in range join this phone's group and pull there. Returns the phones the offer reached.
 */
export async function shareNearby(input: {
  attachmentId: string;
  messageId: string;
  conversationId: string;
  to: Recipient[];
}): Promise<Recipient[]> {
  wifiShares.set(input.attachmentId, {
    messageId: input.messageId,
    users: new Map(input.to.map((r) => [r.deviceId, r.userId])),
  });
  return shareOverWifi(input);
}

/**
 * A phone in Bluetooth range asked for a file this phone shared nearby: it gets its Wi-Fi
 * Direct offer again (the same token while that still works). Its offer may be gone: this app
 * restarted, the token ran out, the send waited in the queue for a nearby route, or the phone
 * dropped it after a join failed.
 */
async function offerAgainNearby(
  offers: OfferRepo,
  attachmentId: string,
  deviceId: string,
): Promise<void> {
  const offer = await offers.get(attachmentId);
  // Only a file shared nearby: one sent over the Internet stays on that route.
  if (!offer?.nearby || !offerLive(offer, Date.now()) || offer.doneDeviceIds.includes(deviceId)) {
    return;
  }
  const to = offer.allowed.find((r) => r.deviceId === deviceId);
  if (!to || !offer.allowedDeviceIds.includes(deviceId)) return;
  await shareNearby({
    attachmentId,
    messageId: offer.messageId,
    conversationId: offer.conversationId,
    to: [to],
  });
}

/** A NEARBY_OFFER came: a waiting or failed download starts, a running one switches over. */
async function wifiOffered(attachmentId: string): Promise<void> {
  const context = maybeAttachmentContext();
  const row = await context?.repo.get(attachmentId);
  if (!context || !row || row.via !== 'direct' || row.direction !== 'down') return;
  if (row.state === 'failed') {
    await update(row, { state: 'transferring', error: null });
  } else if (row.state === 'transferring' && downloads.has(attachmentId)) {
    // Resumes over Wi-Fi Direct from the chunks already stored.
    await stopDirect(attachmentId);
  } else if (row.state !== 'transferring') {
    // Not asked for yet (or paused): the offer waits for the tap.
    return;
  }
  void kickDirect();
}

type WifiOutcome = 'done' | 'stopped' | DirectFailure;

/** One download over a received NEARBY_OFFER, resuming from what the vault holds. */
async function pullFromWifi(
  runtime: DirectRuntime,
  row: AttachmentRow,
  info: AttachmentInfo,
  sink: VaultSink,
  job: Running,
): Promise<WifiOutcome | undefined> {
  const offer = info.sourceDeviceId
    ? wifiOfferFor(row.attachmentId, info.sourceDeviceId)
    : undefined;
  if (!offer) return undefined;
  const abort = new AbortController();
  job.cancel = () => abort.abort();
  const id = row.attachmentId;
  const show = (state: DownProgress['state'], bytes: number) =>
    useDirectStore.setState((s) => ({
      down: {
        ...s.down,
        [id]: {
          state,
          bytes,
          total: info.ciphertextSize,
          bytesPerSecond: state === 'transferring' ? rateOf(`wifi-down:${id}`, bytes) : 0,
          route: 'wifi_direct',
        },
      },
    }));
  show('connecting', useTransferStore.getState().progress[id] ?? row.transferred);
  try {
    await pullWifi(offer, {
      attachmentId: info.attachmentId,
      chunkCount: info.chunkCount,
      ciphertextSize: info.ciphertextSize,
      chunkHashListSha256: fromBase64(info.chunkHashListSha256),
      sink,
      sha256: (data) => runtime.context.provider.sha256(data),
      signal: abort.signal,
      onProgress: (bytes) => {
        setProgress(id, bytes);
        show('transferring', bytes);
      },
    });
    dropWifiOffer(id);
    return 'done';
  } catch (error) {
    if (job.stopped || abort.signal.aborted) return 'stopped';
    const failure = directFailureOf(error instanceof TransferError ? error : undefined);
    // A cut keeps the offer (its token is spent only once the file is whole): Retry resumes
    // over Wi-Fi Direct. Anything else (refused, no group, no permission) does not try again.
    if (failure !== 'lost') dropWifiOffer(id);
    return failure === 'error' ? 'no_route' : failure;
  } finally {
    wifiRates.delete(`wifi-down:${id}`);
    useDirectStore.setState((s) => {
      const down = { ...s.down };
      delete down[id];
      return { down };
    });
  }
}

async function internetReachable(): Promise<boolean> {
  const state = await Network.getNetworkStateAsync().catch(() => undefined);
  return state?.isConnected === true && state.isInternetReachable !== false;
}

// Downloads

async function update(row: AttachmentRow, change: Partial<AttachmentRow>): Promise<void> {
  const context = maybeAttachmentContext();
  if (!context) return;
  await context.repo.update(row.attachmentId, change);
  touched(row.messageId);
}

async function fail(row: AttachmentRow, failure: DirectFailure): Promise<void> {
  const context = maybeAttachmentContext();
  const latest = context ? await context.repo.get(row.attachmentId) : undefined;
  // Paused or cancelled meanwhile: the user's choice stands.
  if (!latest || latest.state !== 'transferring') return;
  const held = useTransferStore.getState().progress[row.attachmentId] ?? latest.transferred;
  await update(latest, { state: 'failed', error: failure, transferred: held });
  setProgress(row.attachmentId, undefined);
}

async function runDownload(
  runtime: DirectRuntime,
  row: AttachmentRow,
  job: Running,
): Promise<void> {
  const { engine, repo } = runtime.context;
  const message = await engine.getMessage(row.messageId);
  const info = infoFor(message, row.attachmentId);
  if (!message || !info?.sourceDeviceId || job.stopped) return;
  const file = vaultFile(row.attachmentId);
  const have = file.exists ? file.size : 0;
  if (Paths.availableDiskSpace < info.ciphertextSize - have + SPACE_MARGIN_BYTES) {
    await fail(row, 'no_space');
    return;
  }
  if (row.localPath !== row.attachmentId) {
    await repo.update(row.attachmentId, { localPath: row.attachmentId });
  }
  if (job.stopped) return;
  const sink = new VaultSink(file, info.ciphertextSize, info.chunkCount);
  // Over the sender's Wi-Fi Direct group first, when it offered one (Phase 52).
  const wifi = await pullFromWifi(runtime, row, info, sink, job);
  if (wifi === 'done') {
    sink.close();
    await update(row, { state: 'done', transferred: info.ciphertextSize, error: null });
    setProgress(row.attachmentId, undefined);
    if (row.role === 'file') autoSave(row.attachmentId);
    return;
  }
  if (wifi === 'stopped' || job.stopped) {
    sink.close();
    return;
  }
  const askNearby = nearbyReaches(info.sourceDeviceId);
  if (wifi !== undefined && (wifi === 'lost' || (!askNearby && !(await internetReachable())))) {
    // No Internet to fall back on (or a cut that Retry resumes over Wi-Fi Direct). With the
    // sender in Bluetooth range the REQUEST below goes there and it answers with a new offer.
    sink.close();
    await fail(row, wifi);
    return;
  }
  const handle = runtime.transfers.download({
    peerUserId: message.senderUserId,
    messageId: message.messageId,
    conversationId: message.conversationId,
    attachmentId: info.attachmentId,
    sourceDeviceId: info.sourceDeviceId,
    plaintextSize: info.plaintextSize,
    ciphertextSize: info.ciphertextSize,
    chunkCount: info.chunkCount,
    chunkHashListSha256: fromBase64(info.chunkHashListSha256),
    sink,
  });
  job.cancel = () => handle.cancel();
  try {
    await handle.result;
  } catch (error) {
    if (error instanceof TransferError && error.code === 'cancelled') return;
    await fail(row, directFailureOf(error instanceof TransferError ? error : undefined));
    return;
  } finally {
    sink.close();
  }
  await update(row, { state: 'done', transferred: info.ciphertextSize, error: null });
  setProgress(row.attachmentId, undefined);
  if (row.role === 'file') autoSave(row.attachmentId);
}

function slotFree(role: AttachmentRow['role']): boolean {
  let used = 0;
  for (const job of downloads.values()) if (job.role === role) used++;
  return used < SLOTS[role];
}

let filling: Promise<void> | undefined;
let fillAgain = false;

/** Starts queued direct downloads that fit the free slots. */
export function kickDirect(): Promise<void> {
  if (filling) {
    fillAgain = true;
    return filling;
  }
  filling = (async () => {
    try {
      do {
        fillAgain = false;
        const runtime = current;
        if (!runtime) return;
        const rows = await runtime.context.repo.inStates(['transferring']);
        for (const row of rows) {
          if (row.via !== 'direct' || row.direction !== 'down') continue;
          if (downloads.has(row.attachmentId) || !slotFree(row.role)) continue;
          const job: Running = {
            role: row.role,
            stopped: false,
            cancel: () => undefined,
            settled: Promise.resolve(),
          };
          downloads.set(row.attachmentId, job);
          job.settled = runDownload(runtime, row, job)
            .catch(() => fail(row, 'error'))
            .catch(() => undefined)
            .finally(() => {
              if (downloads.get(row.attachmentId) === job) downloads.delete(row.attachmentId);
              syncService();
              void kickDirect();
            });
          syncService();
        }
      } while (fillAgain);
    } catch {
      // The database is closing (sign-out).
    } finally {
      filling = undefined;
    }
  })();
  return filling;
}

/** Stops a running direct download (pause, cancel, deletion); resolves once it let go. */
export async function stopDirect(attachmentId: string): Promise<void> {
  const job = downloads.get(attachmentId);
  if (!job) return;
  job.stopped = true;
  job.cancel();
  await job.settled;
}

// Sending side

/** Stop sharing: later pulls are refused and running ones end. */
export async function stopSharing(attachmentId: string): Promise<void> {
  const runtime = current;
  if (!runtime) return;
  const offer = await runtime.offers.get(attachmentId);
  await runtime.offers.stop(attachmentId);
  if (offer) releaseOffer(runtime, offer);
  bumpOffers(offer?.messageId);
}

/**
 * Offers of deleted messages go, with their running pulls and the right to read originals; an
 * app-kept copy goes as soon as its offer no longer serves (stopped, expired, everyone has it).
 */
export async function collectOffers(): Promise<void> {
  const runtime = current;
  if (!runtime) return;
  const orphans = await runtime.offers.orphans();
  for (const offer of orphans) releaseOffer(runtime, offer);
  await runtime.offers.delete(orphans.map((o) => o.attachmentId));
  const now = Date.now();
  for (const offer of await runtime.offers.all()) {
    if (!offerLive(offer, now) && isKept(offer.sourceUri)) releaseOffer(runtime, offer);
  }
  if (orphans.length > 0) bumpOffers();
}

/** An app-made copy kept only to be served (`keptOriginalsDir`). */
function isKept(uri: string | null): uri is string {
  return uri !== null && uri.startsWith(keptOriginalsDir().uri);
}

function releaseOffer(runtime: DirectRuntime, offer: StoredOffer): void {
  runtime.transfers.stopServing(offer.attachmentId);
  stopWifiShare(offer.attachmentId);
  wifiShares.delete(offer.attachmentId);
  if (offer.source !== 'original' || !offer.sourceUri) return;
  PingdostFiles?.closeReader(offer.sourceUri);
  if (isKept(offer.sourceUri)) removeFile(offer.sourceUri);
  else PingdostFiles?.releaseAccess(offer.sourceUri);
}

// Retries

/** Downloads that failed because the sender was away or the link broke start again. */
export async function retryDirect(failures: readonly DirectFailure[]): Promise<void> {
  const context = maybeAttachmentContext();
  if (!context || !current) return;
  const since = Date.now() - RETRY_FOR_MS;
  for (const failure of failures) {
    for (const row of await context.repo.withError(failure)) {
      if (row.via !== 'direct' || row.state !== 'failed' || row.createdAt < since) continue;
      await update(row, { state: 'transferring', error: null });
    }
  }
  void kickDirect();
}

/** Drops a partial copy (Cancel). */
export function dropPartial(attachmentId: string): void {
  removeFile(vaultFile(attachmentId));
}

export interface StartDirectInput {
  context: AttachmentContext;
  offers: OfferRepo;
  userId: string;
  iceServers: () => Promise<IceServer[]>;
}

/** Starts direct files with the chat; returns its stop. */
export function startDirect(input: StartDirectInput): () => void {
  const { context, offers } = input;
  const transfers = new DirectTransfers({
    self: { userId: input.userId, deviceId: context.deviceId },
    signaling: {
      send: (userId, deviceId, signal) => context.engine.sendFileSignal(userId, deviceId, signal),
      onSignal: (listener) => context.engine.onFileSignal(listener),
    },
    platform: nativeDirectPlatform(input.iceServers),
    offers: offerStore(offers, context),
    sha256: (data) => context.provider.sha256(data),
    relayOnly: () => useCallPrefs.getState().prefs.forceRelay,
    // Fields are IDs, sizes and codes only (never keys or bytes).
    ...(__DEV__
      ? {
          log: (level: 'info' | 'warn', message: string, fields?: Record<string, unknown>) => {
            if (__DEV__) console.log(`[direct] ${level}: ${message}`, fields ?? '');
          },
        }
      : {}),
  });
  const runtime: DirectRuntime = { transfers, offers, context };
  current = runtime;
  void useCallPrefs
    .getState()
    .load()
    .catch(() => undefined);
  const offProgress = transfers.onProgress(onProgress);
  const stopWifi = startWifiDirect({
    context,
    source: (attachmentId) => sourceFor(offers, context, attachmentId),
    onEvent: onWifiEvent,
    onOffer: (attachmentId) => void wifiOffered(attachmentId).catch(() => undefined),
    onNearbyRequest: (attachmentId, deviceId) =>
      void offerAgainNearby(offers, attachmentId, deviceId).catch(() => undefined),
  });
  void collectOffers().catch(() => undefined);
  void kickDirect();

  // Offline senders are asked again while the app is open.
  const timer = setInterval(() => {
    if (AppState.currentState === 'active') {
      void retryDirect(['source_offline']).catch(() => undefined);
    }
  }, RETRY_OFFLINE_MS);
  const network = Network.addNetworkStateListener((state) => {
    if (state.isConnected && state.isInternetReachable !== false) {
      void retryDirect(['source_offline', 'lost']).catch(() => undefined);
    }
  });
  const appState = AppState.addEventListener('change', (state) => {
    // Back on screen: a service that could not start in the background starts now.
    if (state === 'active') syncService();
  });
  const timeout = PingdostFiles?.addListener('onServiceTimeout', () => {
    serviceOn = false;
  });

  return () => {
    clearInterval(timer);
    network.remove();
    appState.remove();
    timeout?.remove();
    offProgress();
    stopWifi();
    wifiShares.clear();
    wifiRates.clear();
    for (const job of downloads.values()) {
      job.stopped = true;
      job.cancel();
    }
    downloads.clear();
    transfers.dispose();
    if (current === runtime) current = undefined;
    useDirectStore.setState({ down: {}, up: {}, fileChanged: {} });
    syncService();
  };
}
