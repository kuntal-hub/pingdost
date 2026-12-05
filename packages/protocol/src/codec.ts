/**
 * Codecs (ARCHITECTURE A4, ADR 0006). Every encode/decode enforces the size limits, the
 * protocol major version, expiry and required fields, and throws `ProtocolError`. Use these
 * instead of calling `toBinary`/`fromBinary` directly.
 *
 * Unknown enum values and unknown fields from newer peers are kept, not rejected, except a
 * oneof body this build does not know (`UNKNOWN_BODY`).
 */
import { fromBinary, toBinary, type DescMessage, type MessageShape } from '@bufbuild/protobuf';

import { ProtocolError } from './errors';
import {
  ContentSchema,
  SyncBatchSchema,
  SyncConversationSchema,
  SyncGroupSchema,
  SyncMessageSchema,
  type Content,
  type ContentHeader,
  type SyncBatch,
  type SyncConversation,
  type SyncGroup,
  type SyncMessage,
} from './gen/pingdost/v1/content_pb';
import { DirectFrameSchema, type DirectFrame } from './gen/pingdost/v1/direct_pb';
import { CryptoType, EnvelopeSchema, type Envelope } from './gen/pingdost/v1/envelope_pb';
import { GameSchema, type Game } from './gen/pingdost/v1/games_pb';
import {
  HelloSchema,
  MeshAckSchema,
  MeshChunkSchema,
  MeshEnvelopeSchema,
  MeshSummarySchema,
  type Hello,
  type MeshAck,
  type MeshChunk,
  type MeshEnvelope,
  type MeshSummary,
} from './gen/pingdost/v1/mesh_pb';
import {
  AckSchema,
  PacketKind,
  TransportPacketSchema,
  type Ack,
  type TransportPacket,
} from './gen/pingdost/v1/packet_pb';
import {
  ClientFrameSchema,
  ServerFrameSchema,
  type ClientFrame,
  type ServerFrame,
} from './gen/pingdost/v1/ws_pb';
import { UUID_BYTES } from './ids';
import {
  ATTACHMENT_CHUNK_CIPHERTEXT_BYTES,
  limitsFor,
  MAX_DST_BYTES,
  MESH_CHUNK_MAX_BYTES,
  PROTOCOL_VERSION,
  type CodecOptions,
} from './limits';
import { encodePaddedContent } from './padding';
import { HELLO_TOKEN_BYTES, KEY_BYTES, MESH_TOKEN_BYTES } from './signing';

/** Longest `ContentHeader.conversation_id` (a 16-byte ID, or a 32-byte hash). */
const MAX_CONVERSATION_ID_BYTES = 32;

/** Most users one socket may watch the presence of (`Presence.watch_user_ids`). */
export const MAX_PRESENCE_WATCH = 32;

function missing(field: string): ProtocolError {
  return new ProtocolError('MISSING_FIELD', `${field} is required`, field);
}

function invalid(field: string, rule: string): ProtocolError {
  return new ProtocolError('INVALID_FIELD', `${field} ${rule}`, field);
}

/** A oneof with no case set: unknown fields there mean a newer peer sent a body we do not know. */
function missingBody(message: { $unknown?: unknown[] }, field: string): ProtocolError {
  return message.$unknown?.length
    ? new ProtocolError('UNKNOWN_BODY', `${field} has a type this version does not know`, field)
    : missing(field);
}

function checkVersion(version: number, field: string): void {
  if (version === 0) throw missing(field);
  if (version !== PROTOCOL_VERSION) {
    throw new ProtocolError(
      'UNSUPPORTED_VERSION',
      `major version ${version} is not supported`,
      field,
    );
  }
}

/** Enum fields: the zero value means "not set". */
function checkEnumSet(value: number, field: string): void {
  if (value === 0) throw missing(field);
}

function checkId(value: Uint8Array | undefined, field: string): void {
  if (value === undefined || value.length === 0) throw missing(field);
  if (value.length !== UUID_BYTES) throw invalid(field, `must be ${UUID_BYTES} bytes`);
}

function checkOptionalId(value: Uint8Array | undefined, field: string): void {
  if (value !== undefined) checkId(value, field);
}

function checkIds(values: Uint8Array[], field: string): void {
  if (values.length === 0) throw missing(field);
  for (const value of values) checkId(value, field);
}

function checkText(value: string, field: string): void {
  if (value === '') throw missing(field);
}

function parse<Desc extends DescMessage>(
  schema: Desc,
  bytes: Uint8Array,
  max: number,
): MessageShape<Desc> {
  if (bytes.length > max) {
    throw new ProtocolError('OVERSIZED', `${schema.name} exceeds ${max} bytes`);
  }
  try {
    return fromBinary(schema, bytes);
  } catch {
    throw new ProtocolError('MALFORMED', `not a valid ${schema.name}`);
  }
}

function serialize<Desc extends DescMessage>(
  schema: Desc,
  message: MessageShape<Desc>,
  max: number,
): Uint8Array {
  const bytes = toBinary(schema, message);
  if (bytes.length > max) {
    throw new ProtocolError('OVERSIZED', `${schema.name} exceeds ${max} bytes`);
  }
  return bytes;
}

// TransportPacket

function checkTransportPacket(
  packet: TransportPacket,
  options: CodecOptions,
  expectedKind?: PacketKind,
  path = '',
): void {
  checkVersion(packet.version, `${path}version`);
  checkId(packet.packetId, `${path}packet_id`);
  checkEnumSet(packet.kind, `${path}kind`);
  if (expectedKind !== undefined && packet.kind !== expectedKind) {
    throw invalid(`${path}kind`, `must be ${PacketKind[expectedKind]}`);
  }
  if (packet.dst.length === 0) throw missing(`${path}dst`);
  if (packet.dst.length > MAX_DST_BYTES) {
    throw invalid(`${path}dst`, `must be at most ${MAX_DST_BYTES} bytes`);
  }
  if (packet.createdAtMs <= 0n) throw missing(`${path}created_at_ms`);
  if (packet.expiresAtMs <= packet.createdAtMs) {
    throw invalid(`${path}expires_at_ms`, 'must be after created_at_ms');
  }
  const now = BigInt(Math.floor(options.nowMs ?? Date.now()));
  if (packet.expiresAtMs <= now) {
    throw new ProtocolError('EXPIRED', 'the packet has expired', `${path}expires_at_ms`);
  }
  const maxPayload =
    packet.kind === PacketKind.MESH_CHUNK
      ? MESH_CHUNK_MAX_BYTES
      : packet.kind === PacketKind.MESH_ENVELOPE
        ? limitsFor(options).envelope + MESH_ENVELOPE_OVERHEAD_BYTES
        : limitsFor(options).envelope;
  if (packet.payload.length > maxPayload) {
    throw new ProtocolError('OVERSIZED', `payload exceeds ${maxPayload} bytes`, `${path}payload`);
  }
}

function checkPacketField(
  packet: TransportPacket | undefined,
  kind: PacketKind,
  field: string,
  options: CodecOptions,
): void {
  if (packet === undefined) throw missing(field);
  checkTransportPacket(packet, options, kind, `${field}.`);
}

export function encodeTransportPacket(
  packet: TransportPacket,
  options: CodecOptions = {},
): Uint8Array {
  checkTransportPacket(packet, options);
  return serialize(TransportPacketSchema, packet, limitsFor(options).packet);
}

export function decodeTransportPacket(
  bytes: Uint8Array,
  options: CodecOptions = {},
): TransportPacket {
  const packet = parse(TransportPacketSchema, bytes, limitsFor(options).packet);
  checkTransportPacket(packet, options);
  return packet;
}

// Envelope

function checkEnvelope(envelope: Envelope): void {
  checkId(envelope.envelopeId, 'envelope_id');
  checkId(envelope.senderDeviceId, 'sender_device_id');
  checkId(envelope.recipientDeviceId, 'recipient_device_id');
  checkEnumSet(envelope.cryptoType, 'crypto_type');
  checkOptionalId(envelope.groupId, 'group_id');
  if (envelope.cryptoType === CryptoType.MEGOLM) {
    checkId(envelope.groupId, 'group_id');
    checkText(envelope.megolmSessionId, 'megolm_session_id');
  }
  if (envelope.ciphertext.length === 0) throw missing('ciphertext');
}

export function encodeEnvelope(envelope: Envelope, options: CodecOptions = {}): Uint8Array {
  checkEnvelope(envelope);
  return serialize(EnvelopeSchema, envelope, limitsFor(options).envelope);
}

export function decodeEnvelope(bytes: Uint8Array, options: CodecOptions = {}): Envelope {
  const envelope = parse(EnvelopeSchema, bytes, limitsFor(options).envelope);
  checkEnvelope(envelope);
  return envelope;
}

// Nearby handshake and transport ACKs (ADR 0024)

/** A `Hello` is a few dozen bytes; anything near this is not one. */
const HELLO_MAX_BYTES = 512;
/** Most envelope IDs in one `Ack` over a nearby link. */
export const MAX_ACK_IDS = 256;
const ED25519_SIGNATURE_BYTES = 64;

function checkHello(hello: Hello): void {
  // The peer's highest version: a newer peer may name a later one.
  if (hello.protocolVersion === 0) throw missing('protocol_version');
  if (hello.peerToken.length !== HELLO_TOKEN_BYTES) {
    throw invalid('peer_token', `must be ${HELLO_TOKEN_BYTES} bytes`);
  }
  const { proof } = hello;
  if (proof === undefined) return;
  if (proof.identityKey.length !== KEY_BYTES) {
    throw invalid('proof.identity_key', `must be ${KEY_BYTES} bytes`);
  }
  if (proof.signature.length !== ED25519_SIGNATURE_BYTES) {
    throw invalid('proof.signature', `must be ${ED25519_SIGNATURE_BYTES} bytes`);
  }
}

export function encodeHello(hello: Hello): Uint8Array {
  checkHello(hello);
  return serialize(HelloSchema, hello, HELLO_MAX_BYTES);
}

export function decodeHello(bytes: Uint8Array): Hello {
  const hello = parse(HelloSchema, bytes, HELLO_MAX_BYTES);
  checkHello(hello);
  return hello;
}

function checkAck(ack: Ack): void {
  checkIds(ack.envelopeIds, 'envelope_ids');
  if (ack.envelopeIds.length > MAX_ACK_IDS) {
    throw invalid('envelope_ids', `must hold at most ${MAX_ACK_IDS} IDs`);
  }
}

/** The payload of a `PACKET_KIND_ACK` packet. */
export function encodeAck(ack: Ack): Uint8Array {
  checkAck(ack);
  return serialize(AckSchema, ack, MAX_ACK_IDS * (UUID_BYTES + 2) + 16);
}

export function decodeAck(bytes: Uint8Array): Ack {
  const ack = parse(AckSchema, bytes, MAX_ACK_IDS * (UUID_BYTES + 2) + 16);
  checkAck(ack);
  return ack;
}

// Mesh relay (ADR 0025)

/**
 * A MeshEnvelope is the Envelope less its two device IDs (32 bytes) plus an origin token (16)
 * and a signature (64), with their tags: it fits in the envelope limit plus this.
 */
export const MESH_ENVELOPE_OVERHEAD_BYTES = 128;
/** Most routing tokens in one summary (a 30-day TTL is 32 days of tokens). */
export const MAX_MESH_SUMMARY_TOKENS = 40;
/** Most delivered packet IDs in one summary. */
export const MAX_MESH_SUMMARY_DELIVERED = 256;
/** Most file transfers in one summary (ADR 0027). */
export const MAX_MESH_SUMMARY_TRANSFERS = 16;
/** Most chunks in one mesh transfer: a 100 MB file is 1,601 (ADR 0027). */
export const MAX_MESH_TRANSFER_CHUNKS = 4_096;
const MESH_ACK_MAX_BYTES = 128;
const MESH_SUMMARY_MAX_BYTES =
  MAX_MESH_SUMMARY_TOKENS * (MESH_TOKEN_BYTES + 2) +
  MAX_MESH_SUMMARY_DELIVERED * (UUID_BYTES + 2) +
  MAX_MESH_SUMMARY_TRANSFERS * (UUID_BYTES + MAX_MESH_TRANSFER_CHUNKS / 8 + 16) +
  16;

function checkMeshEnvelope(envelope: MeshEnvelope): void {
  if (envelope.originToken.length !== MESH_TOKEN_BYTES) {
    throw invalid('origin_token', `must be ${MESH_TOKEN_BYTES} bytes`);
  }
  checkId(envelope.envelopeId, 'envelope_id');
  checkEnumSet(envelope.cryptoType, 'crypto_type');
  checkOptionalId(envelope.groupId, 'group_id');
  if (envelope.cryptoType === CryptoType.MEGOLM) {
    checkId(envelope.groupId, 'group_id');
    checkText(envelope.megolmSessionId, 'megolm_session_id');
  }
  if (envelope.ciphertext.length === 0) throw missing('ciphertext');
  if (envelope.signature.length !== ED25519_SIGNATURE_BYTES) {
    throw invalid('signature', `must be ${ED25519_SIGNATURE_BYTES} bytes`);
  }
}

/** The payload of a `PACKET_KIND_MESH_ENVELOPE` packet. */
export function encodeMeshEnvelope(envelope: MeshEnvelope, options: CodecOptions = {}): Uint8Array {
  checkMeshEnvelope(envelope);
  return serialize(
    MeshEnvelopeSchema,
    envelope,
    limitsFor(options).envelope + MESH_ENVELOPE_OVERHEAD_BYTES,
  );
}

export function decodeMeshEnvelope(bytes: Uint8Array, options: CodecOptions = {}): MeshEnvelope {
  const envelope = parse(
    MeshEnvelopeSchema,
    bytes,
    limitsFor(options).envelope + MESH_ENVELOPE_OVERHEAD_BYTES,
  );
  checkMeshEnvelope(envelope);
  return envelope;
}

function checkMeshSummary(summary: MeshSummary): void {
  if (summary.routingTokens.length > MAX_MESH_SUMMARY_TOKENS) {
    throw invalid('routing_tokens', `must hold at most ${MAX_MESH_SUMMARY_TOKENS} tokens`);
  }
  for (const token of summary.routingTokens) {
    if (token.length !== MESH_TOKEN_BYTES) {
      throw invalid('routing_tokens', `must be ${MESH_TOKEN_BYTES} bytes each`);
    }
  }
  if (summary.delivered.length > MAX_MESH_SUMMARY_DELIVERED) {
    throw invalid('delivered', `must hold at most ${MAX_MESH_SUMMARY_DELIVERED} IDs`);
  }
  for (const id of summary.delivered) checkId(id, 'delivered');
  if (summary.transfers.length > MAX_MESH_SUMMARY_TRANSFERS) {
    throw invalid('transfers', `must hold at most ${MAX_MESH_SUMMARY_TRANSFERS} transfers`);
  }
  for (const transfer of summary.transfers) {
    checkId(transfer.transferId, 'transfers.transfer_id');
    if (transfer.have.length > MAX_MESH_TRANSFER_CHUNKS / 8) {
      throw invalid('transfers.have', `must be at most ${MAX_MESH_TRANSFER_CHUNKS / 8} bytes`);
    }
  }
}

function checkMeshChunk(chunk: MeshChunk): void {
  const { ref } = chunk;
  if (ref === undefined) throw missing('ref');
  checkId(ref.transferId, 'ref.transfer_id');
  if (ref.count < 1 || ref.count > MAX_MESH_TRANSFER_CHUNKS) {
    throw invalid('ref.count', `must be 1..${MAX_MESH_TRANSFER_CHUNKS}`);
  }
  if (ref.index >= ref.count) throw invalid('ref.index', 'must be below count');
  if (ref.chunkSha256.length !== 32) throw invalid('ref.chunk_sha256', 'must be 32 bytes');
  if (chunk.data.length === 0) throw missing('data');
  if (chunk.data.length > ATTACHMENT_CHUNK_CIPHERTEXT_BYTES) {
    throw new ProtocolError('OVERSIZED', 'a chunk is one ciphertext chunk at most', 'data');
  }
  if (chunk.originToken.length !== MESH_TOKEN_BYTES) {
    throw invalid('origin_token', `must be ${MESH_TOKEN_BYTES} bytes`);
  }
  if (chunk.signature.length !== ED25519_SIGNATURE_BYTES) {
    throw invalid('signature', `must be ${ED25519_SIGNATURE_BYTES} bytes`);
  }
}

/** The payload of a `PACKET_KIND_MESH_CHUNK` packet (ADR 0027). */
export function encodeMeshChunk(chunk: MeshChunk): Uint8Array {
  checkMeshChunk(chunk);
  return serialize(MeshChunkSchema, chunk, MESH_CHUNK_MAX_BYTES);
}

export function decodeMeshChunk(bytes: Uint8Array): MeshChunk {
  const chunk = parse(MeshChunkSchema, bytes, MESH_CHUNK_MAX_BYTES);
  checkMeshChunk(chunk);
  return chunk;
}

/** The payload of a `PACKET_KIND_MESH_SUMMARY` packet. */
export function encodeMeshSummary(summary: MeshSummary): Uint8Array {
  checkMeshSummary(summary);
  return serialize(MeshSummarySchema, summary, MESH_SUMMARY_MAX_BYTES);
}

export function decodeMeshSummary(bytes: Uint8Array): MeshSummary {
  const summary = parse(MeshSummarySchema, bytes, MESH_SUMMARY_MAX_BYTES);
  checkMeshSummary(summary);
  return summary;
}

function checkMeshAck(ack: MeshAck): void {
  checkId(ack.packetId, 'packet_id');
  // A status this build does not know is kept: the transport treats it as REFUSED.
  checkEnumSet(ack.status, 'status');
  if (ack.signature.length !== ED25519_SIGNATURE_BYTES) {
    throw invalid('signature', `must be ${ED25519_SIGNATURE_BYTES} bytes`);
  }
}

/** The payload of a `PACKET_KIND_MESH_ACK` packet. */
export function encodeMeshAck(ack: MeshAck): Uint8Array {
  checkMeshAck(ack);
  return serialize(MeshAckSchema, ack, MESH_ACK_MAX_BYTES);
}

export function decodeMeshAck(bytes: Uint8Array): MeshAck {
  const ack = parse(MeshAckSchema, bytes, MESH_ACK_MAX_BYTES);
  checkMeshAck(ack);
  return ack;
}

// Direct file pipes (ADR 0056)

/**
 * Most bytes of a chunk in one `DirectChunk` frame: half a ciphertext chunk, so a chunk is two
 * frames. Every frame stays well under 64 KiB, the SCTP message size a data channel may assume
 * when the other side does not say (RFC 8841; werift enforces it).
 */
export const DIRECT_PART_BYTES = ATTACHMENT_CHUNK_CIPHERTEXT_BYTES / 2;
/** Most chunk hashes in one `DirectHashes` frame (32,000 bytes of hashes). */
export const DIRECT_HASHES_PER_FRAME = 1_000;
/** Bytes of a token in `DirectHello` and `FileTransferSignal.token`. */
export const DIRECT_TOKEN_BYTES = 32;
/** The largest encoded `DirectFrame`: one chunk part plus its framing. */
export const DIRECT_FRAME_MAX_BYTES = DIRECT_PART_BYTES + 64;

function checkDirectFrame(frame: DirectFrame): void {
  const { frame: body } = frame;
  switch (body.case) {
    case undefined:
      throw missingBody(frame, 'frame');
    case 'hello':
      if (body.value.token.length !== DIRECT_TOKEN_BYTES) {
        throw invalid('hello.token', `must be ${DIRECT_TOKEN_BYTES} bytes`);
      }
      break;
    case 'want':
      checkId(body.value.attachmentId, 'want.attachment_id');
      break;
    case 'hashes': {
      const length = body.value.sha256s.length;
      if (length === 0 && !body.value.last) throw missing('hashes.sha256s');
      if (length % 32 !== 0) throw invalid('hashes.sha256s', 'must be whole 32-byte hashes');
      if (length / 32 > DIRECT_HASHES_PER_FRAME) {
        throw invalid('hashes.sha256s', `must hold at most ${DIRECT_HASHES_PER_FRAME} hashes`);
      }
      break;
    }
    case 'chunk':
      if (body.value.data.length === 0) throw missing('chunk.data');
      if (body.value.data.length > DIRECT_PART_BYTES) {
        throw new ProtocolError(
          'OVERSIZED',
          'a chunk part is half a ciphertext chunk at most',
          'data',
        );
      }
      if (body.value.offset + body.value.data.length > ATTACHMENT_CHUNK_CIPHERTEXT_BYTES) {
        throw invalid('chunk.offset', 'the part must lie inside one ciphertext chunk');
      }
      break;
    case 'done':
      checkId(body.value.attachmentId, 'done.attachment_id');
      break;
    case 'stop':
      break;
  }
}

/** One frame on a direct file pipe. */
export function encodeDirectFrame(frame: DirectFrame): Uint8Array {
  checkDirectFrame(frame);
  return serialize(DirectFrameSchema, frame, DIRECT_FRAME_MAX_BYTES);
}

export function decodeDirectFrame(bytes: Uint8Array): DirectFrame {
  const frame = parse(DirectFrameSchema, bytes, DIRECT_FRAME_MAX_BYTES);
  checkDirectFrame(frame);
  return frame;
}

// Content

function checkHeader(header: ContentHeader | undefined): void {
  if (header === undefined) throw missing('header');
  checkVersion(header.version, 'header.version');
  checkId(header.messageId, 'header.message_id');
  if (header.conversationId.length === 0) throw missing('header.conversation_id');
  if (header.conversationId.length > MAX_CONVERSATION_ID_BYTES) {
    throw invalid('header.conversation_id', `must be at most ${MAX_CONVERSATION_ID_BYTES} bytes`);
  }
  checkId(header.senderUserId, 'header.sender_user_id');
  if (header.sentAtMs <= 0n) throw missing('header.sent_at_ms');
  checkOptionalId(header.replyTo, 'header.reply_to');
  checkOptionalId(header.recipientUserId, 'header.recipient_user_id');
}

function checkContent(content: Content): void {
  const { header, body } = content;
  checkHeader(header);

  switch (body.case) {
    case undefined:
      throw missingBody(content, 'body');
    case 'reaction':
    case 'edit':
    case 'delete':
      checkId(body.value.targetMessageId, `${body.case}.target_message_id`);
      break;
    case 'receipt':
      checkEnumSet(body.value.type, 'receipt.type');
      checkIds(body.value.messageIds, 'receipt.message_ids');
      break;
    case 'attachmentManifest':
      checkId(body.value.attachmentId, 'attachment_manifest.attachment_id');
      break;
    case 'groupControl':
      checkId(body.value.groupId, 'group_control.group_id');
      checkEnumSet(body.value.action, 'group_control.action');
      // Empty for UPDATE_INFO.
      for (const id of body.value.memberUserIds) checkId(id, 'group_control.member_user_ids');
      for (const member of body.value.members) {
        checkId(member.userId, 'group_control.members.user_id');
        checkEnumSet(member.role, 'group_control.members.role');
      }
      break;
    case 'roomKey':
      checkId(body.value.groupId, 'room_key.group_id');
      checkText(body.value.sessionId, 'room_key.session_id');
      checkText(body.value.sessionKey, 'room_key.session_key');
      break;
    case 'roomKeyRequest':
      checkId(body.value.groupId, 'room_key_request.group_id');
      checkText(body.value.sessionId, 'room_key_request.session_id');
      break;
    case 'syncChunk': {
      const chunk = body.value;
      checkId(chunk.syncId, 'sync_chunk.sync_id');
      switch (chunk.op.case) {
        case undefined:
          if (chunk.sequence === 0) throw missing('sync_chunk.sequence');
          if (chunk.dataSha256.length !== 32)
            throw invalid('sync_chunk.data_sha256', 'must be 32 bytes');
          break;
        case 'ack':
          // A pause before the first batch names batch 0.
          if (chunk.sequence === 0 && !chunk.op.value.pause) throw missing('sync_chunk.sequence');
          break;
        case 'request':
          if (chunk.op.value.conversationId.length > 0) {
            checkId(chunk.op.value.conversationId, 'sync_request.conversation_id');
          }
          if (chunk.op.value.beforeMessageId.length > 0) {
            checkId(chunk.op.value.beforeMessageId, 'sync_request.before_message_id');
          }
          break;
        case 'manifest':
          for (const count of chunk.op.value.counts) {
            checkId(count.conversationId, 'sync_manifest.counts.conversation_id');
          }
          break;
        case 'stop':
          checkEnumSet(chunk.op.value.reason, 'sync_stop.reason');
          break;
        case 'fileRequest':
          checkId(chunk.op.value.attachmentId, 'sync_file_request.attachment_id');
          if (chunk.op.value.length === 0) throw missing('sync_file_request.length');
          break;
        case 'filePart':
          checkId(chunk.op.value.attachmentId, 'sync_file_part.attachment_id');
          break;
      }
      break;
    }
    case 'callSignal':
      checkId(body.value.callId, 'call_signal.call_id');
      checkEnumSet(body.value.type, 'call_signal.type');
      break;
    case 'game':
      checkGame(body.value);
      break;
    case 'fileTransfer':
      checkId(body.value.transferId, 'file_transfer.transfer_id');
      checkEnumSet(body.value.type, 'file_transfer.type');
      checkId(body.value.attachmentId, 'file_transfer.attachment_id');
      checkId(body.value.requesterDeviceId, 'file_transfer.requester_device_id');
      checkId(body.value.sourceDeviceId, 'file_transfer.source_device_id');
      break;
    case 'text':
    case 'sessionReset':
    case 'keyChange':
      break;
  }
}

// Games (ADR 0049): sizes the rules rely on. The die and the state hash are SHA-256 based.
export const GAME_SECRET_BYTES = 32;
export const GAME_SALT_BYTES = 16;
export const GAME_STATE_HASH_BYTES = 8;
export const GAME_MAX_SEATS = 4;
/**
 * A game's whole encoded event, below a Content's limit: a four-seat `start` with hidden-hand
 * commitments (ADR 0052) is about 8.5 KiB.
 */
const GAME_MAX_BYTES = 16 * 1024;
/** Hidden-hand commitments a seat publishes (ADR 0052): up to 128 of 16 bytes. */
export const GAME_SEAT_DATA_MAX_BYTES = 2048;
const GAME_DEAL_MAX_BYTES = 1024;

function checkSeatData(value: Uint8Array, field: string): void {
  if (value.length > GAME_SEAT_DATA_MAX_BYTES || value.length % 16 !== 0) {
    throw invalid(field, `must be up to ${GAME_SEAT_DATA_MAX_BYTES} bytes, in 16-byte steps`);
  }
}

function checkBytes(value: Uint8Array, length: number, field: string): void {
  if (value.length === 0) throw missing(field);
  if (value.length !== length) throw invalid(field, `must be ${length} bytes`);
}

function checkGame(game: Game): void {
  checkId(game.gameId, 'game.game_id');
  const event = game.event;
  switch (event.case) {
    case undefined:
      throw missingBody(game, 'game.event');
    case 'create': {
      checkEnumSet(event.value.type, 'game.create.type');
      const max = event.value.maxPlayers;
      if (max < 2 || max > GAME_MAX_SEATS) {
        throw invalid('game.create.max_players', `must be 2 to ${GAME_MAX_SEATS}`);
      }
      checkBytes(event.value.anchor, GAME_SECRET_BYTES, 'game.create.anchor');
      checkBytes(event.value.salt, GAME_SALT_BYTES, 'game.create.salt');
      checkSeatData(event.value.seatData, 'game.create.seat_data');
      break;
    }
    case 'join':
      checkBytes(event.value.anchor, GAME_SECRET_BYTES, 'game.join.anchor');
      checkBytes(event.value.salt, GAME_SALT_BYTES, 'game.join.salt');
      checkSeatData(event.value.seatData, 'game.join.seat_data');
      break;
    case 'start': {
      const seats = event.value.seats;
      if (seats.length < 2 || seats.length > GAME_MAX_SEATS) {
        throw invalid('game.start.seats', `must hold 2 to ${GAME_MAX_SEATS} seats`);
      }
      for (const seat of seats) {
        checkId(seat.userId, 'game.start.seats.user_id');
        checkId(seat.deviceId, 'game.start.seats.device_id');
        if (seat.color > 3) throw invalid('game.start.seats.color', 'must be 0 to 3');
        checkBytes(seat.anchor, GAME_SECRET_BYTES, 'game.start.seats.anchor');
        checkBytes(seat.salt, GAME_SALT_BYTES, 'game.start.seats.salt');
        checkSeatData(seat.seatData, 'game.start.seats.seat_data');
      }
      // Older starts have no salt; newer ones carry exactly one.
      if (event.value.salt.length !== 0 && event.value.salt.length !== GAME_SALT_BYTES) {
        throw invalid('game.start.salt', `must be ${GAME_SALT_BYTES} bytes`);
      }
      break;
    }
    case 'deal': {
      if (event.value.data.length === 0) throw missing('game.deal.data');
      if (event.value.data.length > GAME_DEAL_MAX_BYTES) {
        throw invalid('game.deal.data', `must be up to ${GAME_DEAL_MAX_BYTES} bytes`);
      }
      if (event.value.round > 1000) throw invalid('game.deal.round', 'must be up to 1000');
      break;
    }
    case 'roll':
      checkBytes(event.value.reveal, GAME_SECRET_BYTES, 'game.roll.reveal');
      checkBytes(event.value.salt, GAME_SALT_BYTES, 'game.roll.salt');
      break;
    case 'move':
      if (event.value.token > 3) throw invalid('game.move.token', 'must be 0 to 3');
      checkBytes(event.value.salt, GAME_SALT_BYTES, 'game.move.salt');
      checkBytes(event.value.stateHash, GAME_STATE_HASH_BYTES, 'game.move.state_hash');
      break;
    case 'skip':
      checkBytes(event.value.salt, GAME_SALT_BYTES, 'game.skip.salt');
      checkBytes(event.value.stateHash, GAME_STATE_HASH_BYTES, 'game.skip.state_hash');
      break;
    case 'emote': {
      const emoji = event.value.emoji;
      // One emoji, perhaps with modifiers: a few UTF-16 units at most.
      if (emoji === '') throw missing('game.emote.emoji');
      if (emoji.length > 16) throw invalid('game.emote.emoji', 'must be one emoji');
      break;
    }
    case 'leave':
    case 'end':
      break;
  }
}

/** A game event as stored by the engine (ADR 0049): checked protobuf bytes. */
export function encodeGame(game: Game): Uint8Array {
  checkGame(game);
  return serialize(GameSchema, game, GAME_MAX_BYTES);
}

/** Reads a stored or received game event; throws `ProtocolError` if it breaks a rule. */
export function decodeGame(bytes: Uint8Array): Game {
  const game = parse(GameSchema, bytes, GAME_MAX_BYTES);
  checkGame(game);
  return game;
}

/** Encodes `content` padded to its size bucket (ADR 0006), ready to encrypt. */
export function encodeContent(content: Content, options: CodecOptions = {}): Uint8Array {
  checkContent(content);
  return encodePaddedContent(content, limitsFor(options).content);
}

/** Decodes a decrypted Content. Padding is ignored. */
export function decodeContent(bytes: Uint8Array, options: CodecOptions = {}): Content {
  const content = parse(ContentSchema, bytes, limitsFor(options).content);
  checkContent(content);
  return content;
}

// History sync batches (ADR 0021)

function checkSyncBatch(batch: SyncBatch): void {
  for (const conversation of batch.conversations) {
    if (conversation.conversationId.length === 0)
      throw missing('sync_conversation.conversation_id');
    if (!conversation.group) checkId(conversation.peerUserId, 'sync_conversation.peer_user_id');
  }
  for (const group of batch.groups) checkId(group.groupId, 'sync_group.group_id');
  for (const message of batch.messages) {
    checkId(message.messageId, 'sync_message.message_id');
    if (message.conversationId.length === 0) throw missing('sync_message.conversation_id');
    checkId(message.senderUserId, 'sync_message.sender_user_id');
    checkEnumSet(message.kind, 'sync_message.kind');
    checkOptionalId(message.replyTo, 'sync_message.reply_to');
  }
}

/** Encodes one batch's records (`SyncChunk.data`), at most `max` bytes. */
export function encodeSyncBatch(batch: SyncBatch, max: number): Uint8Array {
  checkSyncBatch(batch);
  return serialize(SyncBatchSchema, batch, max);
}

export function decodeSyncBatch(bytes: Uint8Array, max: number): SyncBatch {
  const batch = parse(SyncBatchSchema, bytes, max);
  checkSyncBatch(batch);
  return batch;
}

/** The encoded size of one batch record, to fill batches up to a size. */
export function syncRecordSize(
  record:
    | { case: 'conversation'; value: SyncConversation }
    | { case: 'group'; value: SyncGroup }
    | { case: 'message'; value: SyncMessage },
): number {
  // The repeated field's tag and length prefix: at most 1 + 3 bytes for these sizes.
  const overhead = 4;
  switch (record.case) {
    case 'conversation':
      return toBinary(SyncConversationSchema, record.value).length + overhead;
    case 'group':
      return toBinary(SyncGroupSchema, record.value).length + overhead;
    case 'message':
      return toBinary(SyncMessageSchema, record.value).length + overhead;
  }
}

/**
 * Only the checked header of a decrypted Content, for one `decodeContent` rejected with
 * `UNKNOWN_BODY`: the receiver can still file an "update needed" placeholder (ADR 0006).
 */
export function decodeContentHeader(bytes: Uint8Array, options: CodecOptions = {}): ContentHeader {
  const { header } = parse(ContentSchema, bytes, limitsFor(options).content);
  checkHeader(header);
  return header as ContentHeader;
}

// WebSocket frames

function checkClientFrame(frame: ClientFrame, options: CodecOptions): void {
  const { body } = frame;
  switch (body.case) {
    case undefined:
      throw missingBody(frame, 'body');
    case 'auth':
      checkText(body.value.accessToken, 'auth.access_token');
      checkVersion(body.value.protocolVersion, 'auth.protocol_version');
      break;
    case 'send':
      checkPacketField(body.value.packet, PacketKind.ENVELOPE, 'send.packet', options);
      break;
    case 'ephemeral':
      checkPacketField(body.value.packet, PacketKind.EPHEMERAL, 'ephemeral.packet', options);
      break;
    case 'ack':
      checkIds(body.value.envelopeIds, 'ack.envelope_ids');
      break;
    case 'typing':
      checkIds(body.value.recipientDeviceIds, 'typing.recipient_device_ids');
      checkOptionalId(body.value.groupId, 'typing.group_id');
      break;
    case 'presence':
      for (const id of body.value.watchUserIds) checkId(id, 'presence.watch_user_ids');
      if (body.value.watchUserIds.length > MAX_PRESENCE_WATCH) {
        throw invalid('presence.watch_user_ids', `must list at most ${MAX_PRESENCE_WATCH} users`);
      }
      break;
    case 'ping':
      break;
  }
}

function checkServerFrame(frame: ServerFrame, options: CodecOptions): void {
  const { body } = frame;
  switch (body.case) {
    case undefined:
      throw missingBody(frame, 'body');
    case 'authOk':
      checkId(body.value.userId, 'auth_ok.user_id');
      checkId(body.value.deviceId, 'auth_ok.device_id');
      break;
    case 'accepted':
      checkId(body.value.packetId, 'accepted.packet_id');
      checkId(body.value.envelopeId, 'accepted.envelope_id');
      checkEnumSet(body.value.status, 'accepted.status');
      break;
    case 'deliver':
      checkPacketField(body.value.packet, PacketKind.ENVELOPE, 'deliver.packet', options);
      break;
    case 'ephemeral':
      checkPacketField(body.value.packet, PacketKind.EPHEMERAL, 'ephemeral.packet', options);
      break;
    case 'presence':
      checkId(body.value.userId, 'presence.user_id');
      break;
    case 'typing':
      checkId(body.value.senderDeviceId, 'typing.sender_device_id');
      checkOptionalId(body.value.groupId, 'typing.group_id');
      break;
    case 'error':
      checkText(body.value.code, 'error.code');
      break;
    case 'groupChanged':
      checkId(body.value.groupId, 'group_changed.group_id');
      break;
    case 'primaryTransferRequested':
      checkId(body.value.requestId, 'primary_transfer_requested.request_id');
      break;
    case 'circleChanged':
      checkId(body.value.userId, 'circle_changed.user_id');
      break;
    case 'otkLow':
    case 'revoked':
    case 'pong':
      break;
  }
}

export function encodeClientFrame(frame: ClientFrame, options: CodecOptions = {}): Uint8Array {
  checkClientFrame(frame, options);
  return serialize(ClientFrameSchema, frame, limitsFor(options).frame);
}

export function decodeClientFrame(bytes: Uint8Array, options: CodecOptions = {}): ClientFrame {
  const frame = parse(ClientFrameSchema, bytes, limitsFor(options).frame);
  checkClientFrame(frame, options);
  return frame;
}

export function encodeServerFrame(frame: ServerFrame, options: CodecOptions = {}): Uint8Array {
  checkServerFrame(frame, options);
  return serialize(ServerFrameSchema, frame, limitsFor(options).frame);
}

export function decodeServerFrame(bytes: Uint8Array, options: CodecOptions = {}): ServerFrame {
  const frame = parse(ServerFrameSchema, bytes, limitsFor(options).frame);
  checkServerFrame(frame, options);
  return frame;
}
