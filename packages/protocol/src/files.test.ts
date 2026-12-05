import { create, type MessageInitShape } from '@bufbuild/protobuf';
import { describe, expect, it } from 'vitest';

import {
  decodeDirectFrame,
  DIRECT_HASHES_PER_FRAME,
  DIRECT_PART_BYTES,
  encodeDirectFrame,
} from './codec';
import {
  FILE_SIGNAL_LIMITS,
  fileSignalFromProto,
  fileSignalToProto,
  fileTransferReasonName,
  type FileSignalData,
} from './files';
import { FileTransferSignal_Type } from './gen/pingdost/v1/content_pb';
import { DirectFrameSchema } from './gen/pingdost/v1/direct_pb';
import { uuidv7 } from './ids';
import { ATTACHMENT_CHUNK_CIPHERTEXT_BYTES } from './limits';

const ids = (): Omit<FileSignalData, 'type'> => ({
  transferId: uuidv7(),
  messageId: uuidv7(),
  conversationId: uuidv7(),
  attachmentId: uuidv7(),
  requesterDeviceId: uuidv7(),
  sourceDeviceId: uuidv7(),
});

describe('file transfer signals', () => {
  it('round-trips every type', () => {
    const signals: FileSignalData[] = [
      { ...ids(), type: 'request', sdp: 'v=0 offer' },
      { ...ids(), type: 'answer', sdp: 'v=0 answer' },
      { ...ids(), type: 'ice', candidates: ['{"candidate":"a"}', '{"candidate":"b"}'] },
      { ...ids(), type: 'refuse', reason: 'busy', retryAfterMs: 5_000 },
      { ...ids(), type: 'close', reason: 'cancelled' },
      {
        ...ids(),
        type: 'nearby_offer',
        nearby: {
          networkName: 'DIRECT-PD-a1b2c3',
          passphrase: 'abcdefgh12345678',
          port: 48_123,
          token: new Uint8Array(32).fill(7),
        },
      },
    ];
    for (const signal of signals) {
      expect(fileSignalFromProto(fileSignalToProto(signal))).toEqual(signal);
    }
  });

  it('rejects malformed or oversized signals', () => {
    const request = fileSignalToProto({ ...ids(), type: 'request', sdp: 'v=0' });
    expect(fileSignalFromProto({ ...request, sdp: '' })).toBeUndefined();
    expect(
      fileSignalFromProto({ ...request, type: FileTransferSignal_Type.UNSPECIFIED }),
    ).toBeUndefined();
    expect(fileSignalFromProto({ ...request, attachmentId: new Uint8Array(3) })).toBeUndefined();
    expect(
      fileSignalFromProto({ ...request, sdp: 'x'.repeat(FILE_SIGNAL_LIMITS.sdpChars + 1) }),
    ).toBeUndefined();
    const refuse = fileSignalToProto({ ...ids(), type: 'refuse', reason: 'stopped' });
    expect(fileSignalFromProto({ ...refuse, reason: 0 })).toBeUndefined();
    // A busy source can't park a requester for hours.
    expect(fileSignalFromProto({ ...refuse, retryAfterMs: 99_999_999 })?.retryAfterMs).toBe(
      FILE_SIGNAL_LIMITS.retryAfterMs,
    );
    const offer = fileSignalToProto({
      ...ids(),
      type: 'nearby_offer',
      nearby: {
        networkName: 'DIRECT-PD-x',
        passphrase: 'short',
        port: 1,
        token: new Uint8Array(32),
      },
    });
    expect(fileSignalFromProto(offer)).toBeUndefined();
    expect(
      fileSignalFromProto({ ...offer, passphrase: 'long enough', token: new Uint8Array(4) }),
    ).toBeUndefined();
  });

  it('names stop reasons by number', () => {
    expect(fileTransferReasonName(4)).toBe('busy');
    expect(fileTransferReasonName(0)).toBeUndefined();
  });
});

describe('direct frames', () => {
  const frame = (value: MessageInitShape<typeof DirectFrameSchema>['frame']) =>
    create(DirectFrameSchema, { frame: value });

  it('round-trips each frame', () => {
    const id = new Uint8Array(16).fill(1);
    const frames = [
      frame({ case: 'hello', value: { token: new Uint8Array(32).fill(2) } }),
      frame({ case: 'want', value: { attachmentId: id, fromIndex: 7 } }),
      frame({ case: 'hashes', value: { firstIndex: 0, sha256s: new Uint8Array(64), last: true } }),
      frame({
        case: 'chunk',
        value: { index: 3, offset: DIRECT_PART_BYTES, data: new Uint8Array(DIRECT_PART_BYTES) },
      }),
      frame({
        case: 'hashes',
        value: {
          firstIndex: 0,
          sha256s: new Uint8Array(DIRECT_HASHES_PER_FRAME * 32),
          last: false,
        },
      }),
      frame({ case: 'done', value: { attachmentId: id } }),
      frame({ case: 'stop', value: { reason: 2 } }),
    ];
    for (const f of frames) {
      const encoded = encodeDirectFrame(f);
      // Every frame fits the 64 KiB data channel message any peer accepts (RFC 8841).
      expect(encoded.length).toBeLessThan(65_536);
      const decoded = decodeDirectFrame(encoded);
      expect(decoded.frame.case).toBe(f.frame.case);
    }
  });

  it('enforces sizes', () => {
    expect(() =>
      encodeDirectFrame(
        frame({
          case: 'chunk',
          value: { index: 0, data: new Uint8Array(DIRECT_PART_BYTES + 1) },
        }),
      ),
    ).toThrow();
    // A part that runs past the end of its chunk.
    expect(() =>
      encodeDirectFrame(
        frame({
          case: 'chunk',
          value: {
            index: 0,
            offset: DIRECT_PART_BYTES + 1,
            data: new Uint8Array(DIRECT_PART_BYTES),
          },
        }),
      ),
    ).toThrow();
    expect(ATTACHMENT_CHUNK_CIPHERTEXT_BYTES).toBe(2 * DIRECT_PART_BYTES);
    expect(() =>
      encodeDirectFrame(
        frame({
          case: 'hashes',
          value: {
            firstIndex: 0,
            sha256s: new Uint8Array((DIRECT_HASHES_PER_FRAME + 1) * 32),
            last: false,
          },
        }),
      ),
    ).toThrow();
    expect(() =>
      encodeDirectFrame(
        frame({
          case: 'hashes',
          value: { firstIndex: 0, sha256s: new Uint8Array(33), last: true },
        }),
      ),
    ).toThrow();
    expect(() =>
      encodeDirectFrame(frame({ case: 'hello', value: { token: new Uint8Array(8) } })),
    ).toThrow();
    expect(() => decodeDirectFrame(new Uint8Array(0))).toThrow();
  });
});
