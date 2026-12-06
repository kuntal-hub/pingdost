// A direct-file run inside one real browser tab (Phase 51), for the parts Node can't test: two
// `WebDirect` runtimes, one serving a generated `File` (re-encrypted per chunk), the other
// pulling it over real `RTCPeerConnection` data channels into OPFS segments, then Save through
// an OPFS scratch file. Signaling is the in-memory hub from @pingdost/file-transfer/testing, so
// no account, server or second device is involved. Nothing imports this module: on the dev
// page's console run
//   await (await import('/src/direct/dev-check.ts')).checkDirectInBrowser({ mb: 200, cutAt: 0.4 })
// It resolves to sizes, timings and whether the saved plaintext's SHA-256 matches.
import { cryptoProvider } from '@/crypto/provider';
import { encryptStream } from '@pingdost/attachments';
import type { DirectPeer, DirectPlatform } from '@pingdost/file-transfer';
import { FakeFileSignalingHub } from '@pingdost/file-transfer/testing';
import {
  attachmentDecryptInput,
  type AttachmentInfo,
  type MessageEngine,
  type MessageRecord,
} from '@pingdost/message-engine';
import { toBase64, uuidv7 } from '@pingdost/protocol';
import { FileCache, PingdostDb, type SealedRecords } from '@pingdost/web-store';

import { OpfsBigStore } from './big-store';
import { browserDirectPlatform, recentPaths } from './platform';
import { joinHashes, WebDirect } from './runtime';
import { blobChunks, saveBigFile } from './save';

const MB = 1_048_576;

function memoryRecords(): () => Promise<SealedRecords> {
  const map = new Map<string, unknown>();
  const records = {
    get: (id: string) => Promise.resolve(structuredClone(map.get(id))),
    put: (id: string, value: unknown) => {
      map.set(id, structuredClone(value));
      return Promise.resolve();
    },
    delete: (id: string) => {
      map.delete(id);
      return Promise.resolve();
    },
  } as unknown as SealedRecords;
  return () => Promise.resolve(records);
}

/** The browser platform, keeping its peers so the check can cut a connection. */
function tracked(platform: DirectPlatform): DirectPlatform & { peers: DirectPeer[] } {
  const peers: DirectPeer[] = [];
  return {
    peers,
    iceServers: () => platform.iceServers(),
    createPeer: async (options, events) => {
      const peer = await platform.createPeer(options, events);
      peers.push(peer);
      return peer;
    },
  };
}

async function sha256(blob: Blob): Promise<string> {
  // One pass in pieces would need a streaming hash; 200 MB fits in memory for a dev check.
  return toBase64(new Uint8Array(await crypto.subtle.digest('SHA-256', await blob.arrayBuffer())));
}

export interface DirectCheckResult {
  mb: number;
  encryptMs: number;
  pullMs: number;
  mbPerSecond: number;
  cut: boolean;
  segments: number;
  saveMs: number;
  savedMatches: boolean;
  paths: { local: string; remote: string }[];
}

export async function checkDirectInBrowser({
  mb = 200,
  cutAt = 0.4,
}: { mb?: number; cutAt?: number } = {}): Promise<DirectCheckResult> {
  const provider = await cryptoProvider();
  const plain = new Uint8Array(mb * MB);
  for (let i = 0; i < plain.length; i += 65_536) {
    crypto.getRandomValues(plain.subarray(i, Math.min(i + 65_536, plain.length)));
  }
  const file = new File([plain], 'check.bin');

  let started = performance.now();
  const stream = encryptStream(provider, blobChunks(file));
  let step = await stream.next();
  while (!step.done) step = await stream.next();
  const e = step.value;
  const encryptMs = performance.now() - started;
  const info: AttachmentInfo = {
    attachmentId: uuidv7(),
    key: toBase64(e.key),
    noncePrefix: toBase64(e.noncePrefix),
    plaintextSize: e.plaintextSize,
    chunkCount: e.chunkCount,
    ciphertextSize: e.ciphertextSize,
    mimeType: 'application/octet-stream',
    fileName: 'check.bin',
    ciphertextSha256: toBase64(e.ciphertextSha256),
    chunkHashListSha256: toBase64(e.chunkHashListSha256),
    sourceDeviceId: 'check-alice',
    thumbnail: null,
  };
  const message = {
    messageId: uuidv7(),
    conversationId: 'check',
    senderUserId: 'alice',
    senderDeviceId: 'check-alice',
    kind: 'attachment',
    attachment: info,
    expiresAt: null,
  } as unknown as MessageRecord;

  const hub = new FakeFileSignalingHub();
  const big = new OpfsBigStore();
  const runtime = (userId: string, deviceId: string) => {
    const signaling = hub.device(userId, deviceId);
    const platform = tracked(browserDirectPlatform(() => Promise.resolve([])));
    const engine = {
      getMessage: (id: string) => Promise.resolve(id === message.messageId ? message : undefined),
      sendFileSignal: (...args: Parameters<typeof signaling.send>) => signaling.send(...args),
      onFileSignal: (...args: Parameters<typeof signaling.onSignal>) => signaling.onSignal(...args),
    } as unknown as MessageEngine;
    const direct = new WebDirect({
      engine,
      provider,
      self: { userId, deviceId },
      records: memoryRecords(),
      cache: () => new FileCache(new PingdostDb(`pingdost-check-${deviceId}`)),
      big,
      platform,
      relayOnly: () => false,
      announce: () => undefined,
      announceMs: 0,
    });
    return { direct, platform };
  };
  const alice = runtime('alice', 'check-alice');
  const bob = runtime('bob', 'check-bob');
  await Promise.all([alice.direct.start(), bob.direct.start()]);

  try {
    await alice.direct.share({
      message,
      info,
      role: 'file',
      chunkHashes: joinHashes(e),
      allowed: [{ userId: 'bob', deviceId: 'check-bob' }],
      file,
    });
    started = performance.now();
    let cut = false;
    const watch = setInterval(() => {
      const down = bob.direct.snapshot().down[0];
      if (!cut && cutAt > 0 && down && down.bytes > info.ciphertextSize * cutAt) {
        cut = true;
        // The sender's connection goes away mid-pull: the receiver must resume by itself.
        for (const peer of alice.platform.peers) peer.close();
      }
    }, 50);
    try {
      await bob.direct.download(message, info, 'file');
    } finally {
      clearInterval(watch);
    }
    const pullMs = performance.now() - started;
    const segments = (await big.segments(info.attachmentId)).length;

    started = performance.now();
    let saved: File | undefined;
    await saveBigFile(info.attachmentId, attachmentDecryptInput(info), 'check.bin', {
      provider,
      store: big,
      dialog: false,
      download: (f) => (saved = f),
    });
    const saveMs = performance.now() - started;
    const savedMatches = saved ? (await sha256(saved)) === (await sha256(file)) : false;
    return {
      mb,
      encryptMs: Math.round(encryptMs),
      pullMs: Math.round(pullMs),
      mbPerSecond: Math.round((mb / (pullMs / 1000)) * 10) / 10,
      cut,
      segments,
      saveMs: Math.round(saveMs),
      savedMatches,
      paths: recentPaths.slice(-3).map(({ local, remote }) => ({ local, remote })),
    };
  } finally {
    alice.direct.stop();
    bob.direct.stop();
    await big.delete(info.attachmentId);
  }
}
