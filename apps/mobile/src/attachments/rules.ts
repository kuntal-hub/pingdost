// The decisions behind sending and fetching attachments (REQ §10.1, §14.3; ADR 0018), kept
// free of native modules so they are unit-tested: what may be sent and how, when a file is
// fetched on its own, how errors read, and a voice note's waveform.
import {
  canSend,
  compressByDefault,
  formatSize,
  planVideo,
  videoWorthCompressing,
  WAVEFORM_MAX,
  type AttachmentCategory,
  type VideoPlan,
} from '@pingdost/attachments';
import { DEFAULT_LIMITS } from '@pingdost/config/public';

import type { TransferError, TransferRole } from './repo';

/** Settings → Storage: when full files download without a tap. Previews always do. */
export type AutoDownload = 'wifi' | 'always' | 'never';
export const DEFAULT_AUTO_DOWNLOAD: AutoDownload = 'wifi';

export type NetworkKind = 'wifi' | 'cellular' | 'other' | 'offline';

export function autoFetch(role: TransferRole, policy: AutoDownload, network: NetworkKind): boolean {
  if (network === 'offline') return false;
  if (role === 'thumbnail') return true;
  if (policy === 'always') return true;
  return policy === 'wifi' && network === 'wifi';
}

/**
 * Whether a direct file (ADR 0056) downloads by itself: its preview always, the file by the
 * auto-download setting, but never 100 MB and up (those wait for a tap).
 */
export function directAutoFetch(
  role: TransferRole,
  plaintextSize: number,
  policy: AutoDownload,
  network: NetworkKind,
): boolean {
  if (role === 'file' && plaintextSize >= DEFAULT_LIMITS.attachmentMaxBytes) return false;
  return autoFetch(role, policy, network);
}

/**
 * Settings → Storage → Save to this phone (CHANGES 2026-12-06): received files of these kinds,
 * up to a size, are also decrypted into the PingDost folder, where the gallery and file apps
 * see them. On by default for photos, videos and PDFs up to 100 MB.
 */
export type SaveKind = 'photo' | 'video' | 'pdf' | 'audio' | 'other';
export const SAVE_KINDS: readonly SaveKind[] = ['photo', 'video', 'pdf', 'audio', 'other'];

export interface SaveToDevice {
  enabled: boolean;
  kinds: SaveKind[];
  /** Largest file saved by itself, in bytes; null for no limit. */
  maxBytes: number | null;
}

const MB = 1_048_576;
export const SAVE_SIZE_CHOICES: readonly (number | null)[] = [
  25 * MB,
  100 * MB,
  500 * MB,
  1_024 * MB,
  null,
];

export const DEFAULT_SAVE_TO_DEVICE: SaveToDevice = {
  enabled: true,
  kinds: ['photo', 'video', 'pdf'],
  maxBytes: 100 * MB,
};

/** The kind a file is saved as, from its sniffed type (never its name). */
export function saveKindOf(mimeType: string): SaveKind {
  if (mimeType.startsWith('image/')) return 'photo';
  if (mimeType.startsWith('video/')) return 'video';
  if (mimeType.startsWith('audio/')) return 'audio';
  if (mimeType === 'application/pdf') return 'pdf';
  return 'other';
}

/** Whether a received file goes into the PingDost folder by itself. */
export function autoSaves(
  prefs: SaveToDevice,
  file: { mimeType: string; plaintextSize: number },
): boolean {
  if (!prefs.enabled) return false;
  if (!prefs.kinds.includes(saveKindOf(file.mimeType))) return false;
  return prefs.maxBytes === null || file.plaintextSize <= prefs.maxBytes;
}

/** Photos and videos go to the gallery's folder; the rest to Download/PingDost. */
export function savePlaceOf(mimeType: string): 'media' | 'files' {
  const kind = saveKindOf(mimeType);
  return kind === 'photo' || kind === 'video' ? 'media' : 'files';
}

/** What is known about a picked file before anything is encoded. */
export interface DraftFacts {
  category: AttachmentCategory;
  mimeType: string;
  size: number;
  durationMs?: number;
  width?: number;
  height?: number;
}

export interface DraftPlan {
  /** Images and videos only. */
  compressible: boolean;
  /** The toggle's starting position. */
  compressByDefault: boolean;
  /** "Send original" is offered only when the original fits the limit. */
  originalAllowed: boolean;
  /** Videos: the encoder settings and the estimate shown. */
  video?: VideoPlan;
  /** Why it cannot be sent at all; shown instead of the Send button. */
  rejected?: string;
}

/**
 * The send options for a picked file (REQ §10.1). `videoCompression` is false where the
 * platform has no video encoder yet (iOS until Phase 28 adds one): videos are then sent as
 * they are, if they fit.
 */
export function planDraft(
  facts: DraftFacts,
  maxBytes: number = DEFAULT_LIMITS.attachmentMaxBytes,
  options: { videoCompression?: boolean } = {},
): DraftPlan {
  const limit = formatSize(maxBytes);
  const check = canSend(facts, { maxBytes });
  if (check.result === 'rejected') {
    return {
      compressible: false,
      compressByDefault: false,
      originalAllowed: false,
      rejected:
        check.reason === 'empty'
          ? 'This file is empty.'
          : `This file is ${formatSize(facts.size)}. Files over ${limit} can't be sent, and only photos and videos can be made smaller.`,
    };
  }
  const fits = check.result === 'ok';
  if (facts.category === 'image') {
    return {
      compressible: true,
      compressByDefault: !fits || compressByDefault(facts.mimeType),
      originalAllowed: fits,
    };
  }
  if (facts.category === 'video' && options.videoCompression === false) {
    return {
      compressible: false,
      compressByDefault: false,
      originalAllowed: fits,
      ...(fits
        ? {}
        : {
            rejected: `This video is ${formatSize(facts.size)}. Videos over ${limit} can't be made smaller on this device yet.`,
          }),
    };
  }
  if (facts.category === 'video') {
    const video = planVideo(
      {
        size: facts.size,
        durationMs: facts.durationMs ?? 0,
        width: facts.width ?? 0,
        height: facts.height ?? 0,
      },
      maxBytes,
    );
    if (!video) {
      return {
        compressible: false,
        compressByDefault: false,
        originalAllowed: fits,
        ...(fits
          ? {}
          : {
              rejected: `This video is ${formatSize(facts.size)} and too long to fit in ${limit}, even compressed. Trim it and send a shorter part.`,
            }),
      };
    }
    const worth = videoWorthCompressing(
      { size: facts.size, durationMs: facts.durationMs ?? 0, width: 0, height: 0 },
      video,
    );
    return {
      compressible: worth || !fits,
      compressByDefault: !fits || worth,
      originalAllowed: fits,
      video,
    };
  }
  return { compressible: false, compressByDefault: false, originalAllowed: true };
}

/** The status line for a failed or waiting transfer. */
export function transferErrorText(error: TransferError | null, direction: 'up' | 'down'): string {
  switch (error) {
    case 'network':
      return 'Waiting for a connection';
    case 'too_large':
      return 'Too large to send (over 100 MB)';
    case 'quota':
      return 'You have 1 GB waiting to be delivered. Space frees up as files are downloaded or expire.';
    case 'staging_full':
      return 'The server has no room right now. Try again later.';
    case 'integrity':
      return direction === 'down'
        ? "The file didn't arrive intact. Tap to try again."
        : 'Upload failed. Tap to try again.';
    case 'not_allowed':
      return 'Not available on this device';
    case 'ack':
      return '';
    // Direct files word their failures with `directDownStatus` (@pingdost/chat-core).
    case 'source_offline':
    case 'no_route':
    case 'lost':
    case 'stopped':
    case 'file_changed':
    case 'no_space':
    case 'invalid':
    case 'unsupported':
    case 'error':
    case null:
      return direction === 'down'
        ? 'Download failed. Tap to try again.'
        : 'Upload failed. Tap to try again.';
  }
}

/** Server error codes as transfer errors. */
export function transferErrorFor(code: string | undefined): TransferError {
  switch (code) {
    case 'ATTACHMENT_TOO_LARGE':
      return 'too_large';
    case 'ATTACHMENT_QUOTA_EXCEEDED':
      return 'quota';
    case 'ATTACHMENT_STAGING_FULL':
      return 'staging_full';
    case 'FORBIDDEN':
    case 'NOT_A_MEMBER':
      return 'not_allowed';
    case 'UNAVAILABLE':
    case 'network':
      return 'network';
    case 'integrity':
    case 'invalid':
      return 'integrity';
    default:
      return 'error';
  }
}

/** Metering levels (dBFS, about −60…0) as up to 64 loudness samples, 0–255. */
export function waveformFrom(
  levels: readonly number[],
  buckets: number = WAVEFORM_MAX,
): Uint8Array {
  if (levels.length === 0) return new Uint8Array(0);
  const count = Math.min(buckets, levels.length);
  const out = new Uint8Array(count);
  for (let i = 0; i < count; i++) {
    const from = Math.floor((i * levels.length) / count);
    const to = Math.max(from + 1, Math.floor(((i + 1) * levels.length) / count));
    let peak = -Infinity;
    for (let j = from; j < to; j++) peak = Math.max(peak, levels[j] ?? -160);
    const scaled = ((Math.max(-50, Math.min(0, peak)) + 50) / 50) * 255;
    out[i] = Math.round(scaled);
  }
  return out;
}

/** "0:42", "12:05". */
export function durationLabel(ms: number): string {
  const total = Math.max(0, Math.round(ms / 1_000));
  const minutes = Math.floor(total / 60);
  return `${minutes}:${String(total % 60).padStart(2, '0')}`;
}
