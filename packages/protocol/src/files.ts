/**
 * Direct file transfer signaling as plain data (ADR 0056): what `@pingdost/file-transfer` and
 * the apps pass around (and across browser tabs). The message engine turns it into the E2EE
 * `FileTransferSignal` Content and back.
 */
import { create } from '@bufbuild/protobuf';

import {
  FileTransferSignal_Reason,
  FileTransferSignal_Type,
  FileTransferSignalSchema,
  type FileTransferSignal,
} from './gen/pingdost/v1/content_pb';
import { bytesToUuid, uuidToBytes } from './ids';

export type FileSignalType = 'request' | 'answer' | 'ice' | 'refuse' | 'close' | 'nearby_offer';

export type FileTransferReason =
  | 'not_found'
  | 'stopped'
  | 'file_changed'
  | 'busy'
  | 'not_allowed'
  | 'too_big_for_relay'
  | 'cancelled'
  | 'failed';

export interface FileSignalData {
  /** UUIDv7: one pull attempt. */
  transferId: string;
  type: FileSignalType;
  messageId: string;
  conversationId: string;
  attachmentId: string;
  /** The pulling device. */
  requesterDeviceId: string;
  /** The device that serves the file (the manifest's `sourceDeviceId`). */
  sourceDeviceId: string;
  /** request, answer. */
  sdp?: string;
  /** ice: RTCIceCandidateInit JSON strings. */
  candidates?: string[];
  /** refuse, close. */
  reason?: FileTransferReason;
  /** refuse busy. */
  retryAfterMs?: number;
  /** nearby_offer: the Wi-Fi Direct group and the socket's token. */
  nearby?: { networkName: string; passphrase: string; port: number; token: Uint8Array };
}

/** A signal as received: the sender is authenticated by its Olm session. */
export interface IncomingFileSignal {
  fromUserId: string;
  fromDeviceId: string;
  signal: FileSignalData;
}

const TYPES: Record<FileSignalType, FileTransferSignal_Type> = {
  request: FileTransferSignal_Type.REQUEST,
  answer: FileTransferSignal_Type.ANSWER,
  ice: FileTransferSignal_Type.ICE,
  refuse: FileTransferSignal_Type.REFUSE,
  close: FileTransferSignal_Type.CLOSE,
  nearby_offer: FileTransferSignal_Type.NEARBY_OFFER,
};

/** Also the numbers in `DirectStop.reason`. */
export const FILE_TRANSFER_REASONS: Record<FileTransferReason, FileTransferSignal_Reason> = {
  not_found: FileTransferSignal_Reason.NOT_FOUND,
  stopped: FileTransferSignal_Reason.STOPPED,
  file_changed: FileTransferSignal_Reason.FILE_CHANGED,
  busy: FileTransferSignal_Reason.BUSY,
  not_allowed: FileTransferSignal_Reason.NOT_ALLOWED,
  too_big_for_relay: FileTransferSignal_Reason.TOO_BIG_FOR_RELAY,
  cancelled: FileTransferSignal_Reason.CANCELLED,
  failed: FileTransferSignal_Reason.FAILED,
};

function invert<K extends string, V extends number>(map: Record<K, V>): Map<V, K> {
  return new Map(Object.entries(map).map(([k, v]) => [v as V, k as K]));
}

const TYPE_NAMES = invert(TYPES);
const REASON_NAMES = invert(FILE_TRANSFER_REASONS);

/** The reason a `DirectStop.reason` number names, if this build knows it. */
export function fileTransferReasonName(value: number): FileTransferReason | undefined {
  return REASON_NAMES.get(value);
}

/** Limits on what a peer may make this device parse and keep (defence in depth). */
export const FILE_SIGNAL_LIMITS = {
  sdpChars: 32_768,
  candidates: 64,
  candidateChars: 1_024,
  networkNameChars: 32,
  passphraseChars: 63,
  tokenBytes: 32,
  /** A busy source never asks for more than 10 minutes. */
  retryAfterMs: 600_000,
} as const;

export function fileSignalToProto(data: FileSignalData): FileTransferSignal {
  return create(FileTransferSignalSchema, {
    transferId: uuidToBytes(data.transferId),
    type: TYPES[data.type],
    messageId: uuidToBytes(data.messageId),
    conversationId: uuidToBytes(data.conversationId),
    attachmentId: uuidToBytes(data.attachmentId),
    requesterDeviceId: uuidToBytes(data.requesterDeviceId),
    sourceDeviceId: uuidToBytes(data.sourceDeviceId),
    sdp: data.sdp ?? '',
    iceCandidates: data.candidates ?? [],
    reason: data.reason
      ? FILE_TRANSFER_REASONS[data.reason]
      : FileTransferSignal_Reason.UNSPECIFIED,
    retryAfterMs: data.retryAfterMs ?? 0,
    networkName: data.nearby?.networkName ?? '',
    passphrase: data.nearby?.passphrase ?? '',
    port: data.nearby?.port ?? 0,
    token: data.nearby?.token ?? new Uint8Array(0),
  });
}

/** The signal as plain data, or undefined when it is malformed or over the limits. */
export function fileSignalFromProto(signal: FileTransferSignal): FileSignalData | undefined {
  const type = TYPE_NAMES.get(signal.type);
  if (!type) return undefined;
  let ids: Pick<
    FileSignalData,
    | 'transferId'
    | 'messageId'
    | 'conversationId'
    | 'attachmentId'
    | 'requesterDeviceId'
    | 'sourceDeviceId'
  >;
  try {
    ids = {
      transferId: bytesToUuid(signal.transferId),
      messageId: bytesToUuid(signal.messageId),
      conversationId: bytesToUuid(signal.conversationId),
      attachmentId: bytesToUuid(signal.attachmentId),
      requesterDeviceId: bytesToUuid(signal.requesterDeviceId),
      sourceDeviceId: bytesToUuid(signal.sourceDeviceId),
    };
  } catch {
    return undefined;
  }
  const limits = FILE_SIGNAL_LIMITS;
  if (signal.sdp.length > limits.sdpChars) return undefined;
  if (signal.iceCandidates.length > limits.candidates) return undefined;
  if (signal.iceCandidates.some((c) => c.length > limits.candidateChars)) return undefined;
  if ((type === 'request' || type === 'answer') && signal.sdp === '') return undefined;
  if (type === 'ice' && signal.iceCandidates.length === 0) return undefined;
  const reason = REASON_NAMES.get(signal.reason);
  if ((type === 'refuse' || type === 'close') && !reason) return undefined;
  const data: FileSignalData = { ...ids, type };
  if (signal.sdp !== '') data.sdp = signal.sdp;
  if (signal.iceCandidates.length > 0) data.candidates = [...signal.iceCandidates];
  if (reason) data.reason = reason;
  if (signal.retryAfterMs > 0)
    data.retryAfterMs = Math.min(signal.retryAfterMs, limits.retryAfterMs);
  if (type === 'nearby_offer') {
    if (
      signal.networkName === '' ||
      signal.networkName.length > limits.networkNameChars ||
      signal.passphrase.length < 8 ||
      signal.passphrase.length > limits.passphraseChars ||
      signal.port === 0 ||
      signal.port > 65_535 ||
      signal.token.length !== limits.tokenBytes
    ) {
      return undefined;
    }
    data.nearby = {
      networkName: signal.networkName,
      passphrase: signal.passphrase,
      port: signal.port,
      token: signal.token.slice(),
    };
  }
  return data;
}
