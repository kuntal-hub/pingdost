/**
 * What a direct file's bubble and the Transfers screen say (ADR 0056), the same on the phone and
 * the web. Pure: the apps pass the transfer's state, these return the line and the actions.
 */
import { formatSize } from '@pingdost/attachments';

/** Received files this big are saved rather than opened (no temporary plaintext copy). */
export const DIRECT_SAVE_FIRST_BYTES = 100 * 1_048_576;

/** Why a direct download stopped, from `@pingdost/file-transfer`'s `TransferError`. */
export type DirectFailure =
  /** The sending device is offline (its app is closed). */
  | 'source_offline'
  /** No connection could be made (and no relay may carry this file). */
  | 'no_route'
  /** The connection dropped and the automatic resumes ran out. */
  | 'lost'
  /** The sender tapped Stop sharing, or the offer expired. */
  | 'stopped'
  /** The original was moved, deleted or edited on the sender's phone. */
  | 'file_changed'
  | 'not_allowed'
  /** Not enough free space on this device. */
  | 'no_space'
  /** The bytes did not match the sender's commitment. */
  | 'invalid'
  /** A browser that can't store files this big (no OPFS writable streams). */
  | 'unsupported'
  | 'error';

/** Maps a `TransferError` (or anything with its `code` and `reason`) to a failure. */
export function directFailureOf(
  error: { code?: string; reason?: string } | undefined,
): DirectFailure {
  switch (error?.code) {
    case 'source_offline':
    case 'no_route':
    case 'lost':
    case 'invalid':
      return error.code;
    case 'refused':
      switch (error.reason) {
        case 'stopped':
        case 'not_found':
          return 'stopped';
        case 'file_changed':
          return 'file_changed';
        case 'not_allowed':
          return 'not_allowed';
        // The sender's Force relay refuses big files: as good as no direct path.
        case 'too_big_for_relay':
          return 'no_route';
        case 'busy':
          return 'lost';
        default:
          return 'error';
      }
    default:
      return 'error';
  }
}

/** Failures a tap on Retry may cure. */
export function directRetryable(failure: DirectFailure): boolean {
  return !(['stopped', 'file_changed', 'not_allowed', 'unsupported'] as DirectFailure[]).includes(
    failure,
  );
}

/** How a nearby file moves (Phase 52): the bubbles and the Transfers screen name it. */
export type NearbyRoute = 'wifi_direct' | 'bluetooth';

export const NEARBY_ROUTE_LABELS: Record<NearbyRoute, string> = {
  wifi_direct: 'Nearby · Wi-Fi Direct',
  bluetooth: 'Nearby · Bluetooth',
};

/** When Send nearby was chosen but neither Wi-Fi Direct nor Bluetooth can carry the file. */
export const CANT_SEND_NEARBY = "Can't send this nearby";

/** "3.2 MB/s". */
export function formatSpeed(bytesPerSecond: number): string {
  return `${formatSize(Math.round(bytesPerSecond))}/s`;
}

/** "About 2 min left" from what remains and the current speed; empty when unknown. */
export function timeLeft(remainingBytes: number, bytesPerSecond: number): string {
  if (bytesPerSecond <= 0 || remainingBytes <= 0) return '';
  const seconds = remainingBytes / bytesPerSecond;
  if (seconds < 60) return 'Less than a minute left';
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `About ${minutes} min left`;
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return rest > 0 ? `About ${hours} h ${rest} min left` : `About ${hours} h left`;
}

export type DirectAction =
  | 'download'
  | 'pause'
  | 'resume'
  | 'cancel'
  | 'retry'
  | 'stop_sharing'
  /** The web: give the tab its permission to read the original again. */
  | 'allow_access'
  /** A received file of 100 MB or more is saved, not opened (`SAVE_FIRST_BYTES`). */
  | 'save';

export interface DirectStatus {
  /** One short line under the file. */
  text: string;
  /** 0–1 while bytes move or a partial copy exists. */
  progress: number | undefined;
  actions: DirectAction[];
}

export function directFailureText(failure: DirectFailure, size: number): string {
  switch (failure) {
    case 'source_offline':
      return "Waiting for the sender to open PingDost. It starts by itself when they're back.";
    case 'no_route':
      return "Couldn't connect directly";
    case 'lost':
      return 'The connection was lost';
    case 'stopped':
      return 'The sender stopped sharing this file';
    case 'file_changed':
      return "The file changed or was moved on the sender's device";
    case 'not_allowed':
      return "This file wasn't shared with this device";
    case 'no_space':
      return `Not enough space: ${formatSize(size)} needed`;
    case 'invalid':
      return "The file didn't match what was sent";
    case 'unsupported':
      return "This browser can't store files this big. Use Chrome, Edge or Firefox, or your phone.";
    case 'error':
      return "Couldn't download the file";
  }
}

export interface DirectDownInput {
  state: 'pending' | 'connecting' | 'transferring' | 'waiting' | 'paused' | 'failed' | 'done';
  failure?: DirectFailure | undefined;
  /** Ciphertext bytes held, of `total`. */
  bytes: number;
  total: number;
  bytesPerSecond: number;
  /** The file's own size (what the user knows it by). */
  size: number;
  /** Set while it comes over Wi-Fi Direct (Phase 52). */
  route?: NearbyRoute | undefined;
}

/** The receiving side. */
export function directDownStatus(input: DirectDownInput): DirectStatus {
  const fraction = input.total > 0 ? Math.min(1, input.bytes / input.total) : 0;
  const percent = `${Math.floor(fraction * 100)}%`;
  const partial = input.bytes > 0 ? fraction : undefined;
  switch (input.state) {
    case 'done':
      return { text: '', progress: undefined, actions: [] };
    case 'pending':
      return {
        text: `Tap to download · ${formatSize(input.size)} · sent directly`,
        progress: partial,
        actions: ['download'],
      };
    case 'connecting':
      return {
        text: 'Connecting to the sender…',
        progress: partial,
        actions: ['pause', 'cancel'],
      };
    case 'waiting':
      return {
        text: `Reconnecting… ${percent} so far`,
        progress: partial,
        actions: ['pause', 'cancel'],
      };
    case 'transferring': {
      const parts = [`Downloading ${percent}`];
      if (input.route) parts.unshift(NEARBY_ROUTE_LABELS[input.route]);
      if (input.bytesPerSecond > 0) parts.push(formatSpeed(input.bytesPerSecond));
      const left = timeLeft(input.total - input.bytes, input.bytesPerSecond);
      if (left) parts.push(left.charAt(0).toLowerCase() + left.slice(1));
      return { text: parts.join(' · '), progress: fraction, actions: ['pause', 'cancel'] };
    }
    case 'paused':
      return { text: `Paused at ${percent}`, progress: partial, actions: ['resume', 'cancel'] };
    case 'failed': {
      const failure = input.failure ?? 'error';
      return {
        text: directFailureText(failure, input.size),
        progress: partial,
        actions: directRetryable(failure)
          ? input.bytes > 0
            ? ['retry', 'cancel']
            : ['retry']
          : input.bytes > 0
            ? ['cancel']
            : [],
      };
    }
  }
}

export interface DirectUpInput {
  /** Devices that may pull it, and those that have it. */
  allowed: number;
  done: number;
  stopped: boolean;
  expired: boolean;
  /** The original went away or changed (a pull failed with `file_changed`). */
  fileChanged: boolean;
  /** "phone" or "browser": where the original lives (the web serves only while it is open). */
  device?: 'phone' | 'browser';
  /**
   * The browser lost its access to the original (a reload, without a stored file handle or
   * with the permission not given again).
   */
  needsAccess?: boolean;
  /** Pulls running now, summed. */
  active:
    | {
        count: number;
        bytes: number;
        total: number;
        bytesPerSecond: number;
        /** Set when the pulls run over Wi-Fi Direct (Phase 52). */
        route?: NearbyRoute | undefined;
      }
    | undefined;
}

function downloadedBy(done: number, allowed: number): string {
  if (allowed <= 0) return '';
  if (done >= allowed) return allowed === 1 ? 'Downloaded' : 'Downloaded by everyone';
  if (done === 0) return 'Not downloaded';
  return `Downloaded by ${done} of ${allowed} devices`;
}

/** The sending side. */
export function directUpStatus(input: DirectUpInput): DirectStatus {
  const tally = downloadedBy(input.done, input.allowed);
  const everyone = input.allowed > 0 && input.done >= input.allowed;
  const device = input.device ?? 'phone';
  const keepOpen = device === 'browser' ? 'keep this tab open' : 'keep PingDost open';
  if (input.fileChanged) {
    return {
      text: `The file was moved or changed on this ${device === 'browser' ? 'computer' : 'phone'}. It can no longer be downloaded.`,
      progress: undefined,
      actions: [],
    };
  }
  if (input.stopped || input.expired) {
    const ended = input.stopped ? 'Sharing stopped' : 'Sharing ended';
    return {
      text: everyone ? tally : [ended, tally].filter(Boolean).join(' · '),
      progress: undefined,
      actions: [],
    };
  }
  if (input.active && input.active.count > 0) {
    const { bytes, total, bytesPerSecond, count } = input.active;
    const fraction = total > 0 ? Math.min(1, bytes / total) : 0;
    const parts = [`Sending ${Math.floor(fraction * 100)}%`];
    if (input.active.route) parts.unshift(NEARBY_ROUTE_LABELS[input.active.route]);
    if (bytesPerSecond > 0) parts.push(formatSpeed(bytesPerSecond));
    if (count > 1) parts.push(`to ${count} devices`);
    return { text: parts.join(' · '), progress: fraction, actions: ['stop_sharing'] };
  }
  if (everyone) return { text: tally, progress: undefined, actions: [] };
  if (input.needsAccess) {
    return {
      text: 'Allow access to the file again to keep sharing it',
      progress: undefined,
      actions: ['allow_access', 'stop_sharing'],
    };
  }
  return {
    text:
      input.done > 0
        ? `${tally} · ${keepOpen} until everyone has it`
        : `Waiting to be downloaded · ${keepOpen}`,
    progress: undefined,
    actions: ['stop_sharing'],
  };
}

/** Why a file can't go (from `planSend`'s refusal). */
export function directRefusalText(reason: 'too_many_devices' | 'too_big' | 'offline'): string {
  switch (reason) {
    case 'too_many_devices':
      return 'Files of 100 MB or more can go to at most 16 devices. This chat has more.';
    case 'too_big':
      return 'This file is too big to send.';
    case 'offline':
      return 'Files of 100 MB or more go straight to the other person. Connect to the Internet, or come within Bluetooth range with Nearby messaging on, to send this one.';
  }
}
