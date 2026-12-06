// Nearby sharing over Wi-Fi Direct on this phone (Phase 52, ADR 0056 §8): the native module
// behind `WifiShare` / `WifiJoins` (wifi-share.ts), the phones in Bluetooth range a chat's file
// can go to, and the NEARBY_OFFERs this phone received. The direct runtime (direct/runtime.ts)
// starts it, serves the pulls and runs a download over Wi-Fi Direct when an offer is waiting.
import { AppState, PermissionsAndroid, Platform, type Permission } from 'react-native';

import type { AttachmentContext } from '@/attachments/context';
import type { FileSource, FrameSocket, NearbyServeEvent, Recipient } from '@pingdost/file-transfer';
import type { FileSignalData } from '@pingdost/protocol';

import { nearbyReaches } from './service';
import { encodeFrames, splitFrames } from './wifi-frames';
import { PingdostWifiDirect } from './wifi-native';
import {
  pullOverWifi,
  WIFI_OFFER_TTL_MS,
  WifiJoins,
  WifiShare,
  type ShareInput,
  type WifiPort,
} from './wifi-share';

export type WifiOffer = NonNullable<FileSignalData['nearby']>;

function nativeSocket(socketId: string): FrameSocket {
  const native = PingdostWifiDirect;
  if (!native) throw new Error('no Wi-Fi Direct module');
  return {
    write: (frames) => native.write(socketId, encodeFrames(frames)),
    async read() {
      const batch = await native.read(socketId);
      return batch ? splitFrames(batch) : null;
    },
    close: () => native.closeSocket(socketId),
  };
}

function nativePort(): WifiPort | undefined {
  const native = PingdostWifiDirect;
  if (!native) return undefined;
  return {
    createGroup: () => native.createGroup(),
    closeGroup: () => native.closeGroup(),
    joinGroup: (name, passphrase) => native.joinGroup(name, passphrase),
    leaveGroup: () => native.leaveGroup(),
    connect: async (host, port) => nativeSocket(await native.connect(host, port)),
    onSocket: (listener) => {
      const subscription = native.addListener('onSocket', ({ socketId }) =>
        listener(nativeSocket(socketId)),
      );
      return () => subscription.remove();
    },
  };
}

/** Android 10+ with Wi-Fi Direct, in a build with the module. */
export function wifiSupported(): boolean {
  if (Platform.OS !== 'android') return false;
  try {
    return PingdostWifiDirect?.isSupported() ?? false;
  } catch {
    return false;
  }
}

/**
 * Nearby Wi-Fi devices (13+) or location (10–12): asks only while the app is on screen, since
 * Android shows the prompt over an activity. False when not given.
 */
export async function wifiPermission(): Promise<boolean> {
  const native = PingdostWifiDirect;
  if (!native) return false;
  const wanted = native.requiredPermissions() as Permission[];
  const missing: Permission[] = [];
  for (const permission of wanted) {
    if (!(await PermissionsAndroid.check(permission))) missing.push(permission);
  }
  if (missing.length === 0) return true;
  if (AppState.currentState !== 'active') return false;
  const results = await PermissionsAndroid.requestMultiple(missing);
  return missing.every((permission) => results[permission] === 'granted');
}

interface Running {
  context: AttachmentContext;
  share: WifiShare;
  joins: WifiJoins;
  port: WifiPort;
}

let current: Running | undefined;
/** Offers received, by attachment: the newest from the file's source device wins. */
const offers = new Map<string, { offer: WifiOffer; fromDeviceId: string; until: number }>();

/**
 * The recipients' phones a file sent in this chat now could get over Wi-Fi Direct: those with a
 * proved nearby link, when this phone can host a group. Empty otherwise.
 */
export async function wifiRecipients(conversationId: string): Promise<Recipient[]> {
  const running = current;
  if (!running || !wifiSupported()) return [];
  const phones = await running.context.engine.cachedRecipientPhones(conversationId).catch(() => []);
  return phones.filter((phone) => nearbyReaches(phone.deviceId));
}

/** Opens the group (if needed) and sends the offers; the phones reached, or none on failure. */
export async function shareOverWifi(input: ShareInput): Promise<Recipient[]> {
  const running = current;
  if (!running || input.to.length === 0 || !(await wifiPermission())) return [];
  try {
    return await running.share.share(input);
  } catch {
    // Unsupported, Wi-Fi off, busy or no permission: the caller falls back.
    return [];
  }
}

/** Whether this phone can host a group now (asks for the permission, opens the group). */
export async function prepareWifi(): Promise<boolean> {
  const running = current;
  if (!running || !(await wifiPermission())) return false;
  try {
    await running.share.prepare();
    return true;
  } catch {
    return false;
  }
}

export function stopWifiShare(attachmentId: string): void {
  current?.share.stop(attachmentId);
}

/** Pulls served over Wi-Fi Direct right now. */
export function wifiUploads(): number {
  return current?.share.active ?? 0;
}

/** A live offer for this file from its source device, if one came. */
export function wifiOfferFor(attachmentId: string, sourceDeviceId: string): WifiOffer | undefined {
  const entry = offers.get(attachmentId);
  if (!entry) return undefined;
  if (entry.until <= Date.now()) {
    offers.delete(attachmentId);
    return undefined;
  }
  return entry.fromDeviceId === sourceDeviceId ? entry.offer : undefined;
}

export function dropWifiOffer(attachmentId: string): void {
  offers.delete(attachmentId);
}

/** One pull over a received offer (permission asked first). */
export async function pullWifi(
  offer: WifiOffer,
  options: Parameters<typeof pullOverWifi>[3],
): Promise<void> {
  const running = current;
  if (!running) throw new Error('Wi-Fi Direct is not running');
  if (!(await wifiPermission())) {
    throw Object.assign(new Error('no permission'), { code: 'ERR_PERMISSION' });
  }
  await pullOverWifi(running.port, running.joins, offer, options);
}

export interface StartWifiInput {
  context: AttachmentContext;
  source: (attachmentId: string) => Promise<FileSource>;
  onEvent: (event: NearbyServeEvent) => void;
  /** A NEARBY_OFFER for this file arrived (the download may start or switch over). */
  onOffer: (attachmentId: string) => void;
  /**
   * A phone in Bluetooth range asked for a file this phone serves (a REQUEST that came over
   * the nearby link, or with the Internet): it may get a new NEARBY_OFFER, since its old one
   * may be gone (this app restarted, the token ran out, the send was queued).
   */
  onNearbyRequest: (attachmentId: string, fromDeviceId: string) => void;
}

/** Starts Wi-Fi Direct with the direct runtime; returns its stop. */
export function startWifiDirect(input: StartWifiInput): () => void {
  const port = nativePort();
  if (!port) return () => undefined;
  const { context } = input;
  const share = new WifiShare({
    port,
    selfDeviceId: context.deviceId,
    send: (userId, deviceId, signal) => context.engine.sendFileSignal(userId, deviceId, signal),
    source: input.source,
    onEvent: input.onEvent,
  });
  const running: Running = { context, share, joins: new WifiJoins(port), port };
  current = running;
  const off = context.engine.onFileSignal(({ fromDeviceId, signal }) => {
    if (
      signal.type === 'request' &&
      signal.sourceDeviceId === context.deviceId &&
      signal.requesterDeviceId === fromDeviceId &&
      nearbyReaches(fromDeviceId) &&
      wifiSupported()
    ) {
      input.onNearbyRequest(signal.attachmentId, fromDeviceId);
      return;
    }
    if (signal.type !== 'nearby_offer' || !signal.nearby) return;
    // Only the device that serves the file may point this phone at a group.
    if (signal.sourceDeviceId !== fromDeviceId || signal.requesterDeviceId !== context.deviceId) {
      return;
    }
    offers.set(signal.attachmentId, {
      offer: signal.nearby,
      fromDeviceId,
      until: Date.now() + WIFI_OFFER_TTL_MS,
    });
    input.onOffer(signal.attachmentId);
  });
  return () => {
    off();
    offers.clear();
    void share.close();
    if (current === running) current = undefined;
  };
}
