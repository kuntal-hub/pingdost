# Phase 49 — Direct files A: protocol, transfer engine, sim clients

**Depends on:** 14, 25, 37 · **Platforms:** shared TS, Rust, server tests (no app UI)

## Goal
A file can go from one device to another **without being stored on the server**: the receiver pulls it from the sender's device over a WebRTC data channel, resumes after a cut, and verifies every chunk. Groups work up to 16 recipient devices. TURN is used only for files under 100 MB. Everything is proved with sim clients against the real server, with no app UI yet.

## Read first
- ADR 0056 (this feature), 0004 (STREAM format), 0017 (staged attachments), 0028 (call signaling), 0041 (circles)
- ARCHITECTURE A4 (ephemeral relay, call signaling), A5 (attachments)
- Code: `packages/message-engine/src/calls.ts`, `sync/channel.ts`; `packages/call-engine/src/types.ts`; `packages/attachments/src/{manifest,stream,mesh-receiver}.ts`; `tools/sim-client`

## Tasks
- [x] **Rust:** `attachment_encrypt_chunk(key, nonce_prefix, index, last, plaintext)` in `crates/pingdost-crypto` (same STREAM, by index), with Rust tests: equal to `AttachmentEncryptor`'s output for every index, and `last` enforced.
  - Rebuild WASM (`build:wasm`) and the native bindings (`build:android`). Add `encryptAttachmentChunk` to `CryptoProvider` in both providers, and cases to the attachment vectors (the format is unchanged).
- [x] **Protocol:** `AttachmentManifest.direct` (19) and `source_device_id` (20); `Content.file_transfer` (17) `FileTransferSignal`; new `direct.proto` with `DirectFrame` (hello, want, hashes, chunk, done, stop). Codecs with size checks in `@pingdost/protocol`, `buf lint`, regenerated `src/gen/`, new vectors (`make-vectors`).
- [x] **Attachments package:** `readManifest`/`buildManifest` carry `direct` and `sourceDeviceId`. A direct manifest must name its source device and never sets `mesh` too.
- [x] **Engine:**
  - `sendFileSignal(userId, deviceId, signal)` / `onFileSignal(listener)` on the ephemeral channel;
  - authorization (ADR 0056 §2): own devices, the 1:1 peer in the circle, or members of the named group. Never blocked users. The signal's devices must match the envelope's;
  - `sendAttachment` with a direct manifest is never held;
  - `directRecipients(conversationId)`: the devices allowed to pull (the attachment recipients, capped at 16);
  - the sender device of a message is available to the receiver (check `MessageRecord`).
- [x] **`packages/file-transfer`** (new, platform-neutral):
  - `Pipe` interface (send, backpressure, messages, close);
  - `FileSource`: vault ciphertext, or plaintext with on-demand encryption plus a hash-list check (FILE_CHANGED);
  - `FileSink`: contiguous `have()`, `write(index, data)`, `finish()`;
  - `serve` and `fetch` (want → hashes → chunks → done; the list checked against the manifest, each chunk against the list);
  - `chooseRoute` (ADR 0056 §1: size, online recipients, group cap);
  - `DirectTransfers` manager (signals, WebRTC on the W3C subset shared with calls, the ICE rule "TURN only under 100 MB", 20 s ICE timeout → `no_route`, three automatic resumes, 3 uploads at once + BUSY, offers with allowed and done devices, 7-day expiry, stop sharing, progress events with speed);
  - `testing.ts`: an in-memory pipe and a fake WebRTC network (copy the call-engine pattern).
- [x] **Unit tests:**
  - frames and codecs; whole files of 0 B, 1 B, 64 KiB, 64 KiB + 1 B and 10 MB through `serve`/`fetch`;
  - resume after a cut at random chunks; a tampered chunk or hash list refused;
  - FILE_CHANGED when the original changes; BUSY and the 3-at-once cap; STOPPED after stop sharing; NOT_ALLOWED for a stranger and for a removed group member;
  - the relay rule (TURN offered only under 100 MB); `no_route` and Retry.
- [x] **Sim client:**
  - `simDirect(client, crypto)`: serves direct files it sent, and downloads every direct file it receives, then replies with "got <name>, <size>, SHA-256 <hex8>";
  - `sim-client peer` gets `!direct <MB>` (sends a generated direct file of that size, default 150 MB) and `--direct false`;
  - werift data channels.
- [x] **Integration test** `apps/server/test/direct-files.int.test.ts` (werift):
  - 1:1 small and 150 MB direct; a cut mid-file and resume; a group of three with one member offline who pulls later; a big file with no direct route gives `no_route` (never TURN); a small file with Force relay goes through coturn (skips when coturn is down);
  - a frame scan: no plaintext marker, nothing about the file in any server frame;
  - `monitorMongo` and the Redis budget: nothing stored for the file.
- [x] **Docs:** CLAUDE.md commands (file-transfer tests, sim `!direct`), ARCHITECTURE A4 checked, and handoff notes for 50 and 51.

## Outcome (2026-12-05)
- Done as planned, with these differences:
  - **Wire:** `DirectChunk` gained `offset` (3). A chunk travels as two parts of at most 32,776 bytes, and hash frames carry at most 1,000 hashes, so every frame stays under 64 KiB (werift refused 65,616-byte frames).
  - **Server:** the ephemeral relay now lets group co-members outside each other's circle exchange ephemeral envelopes, except RINGs. Groups could not signal files without it (`NOT_IN_CIRCLE`).
  - **Force relay** is a device setting in `DirectTransfers`. It covers serving too, and with it on a big file is refused (`too_big_for_relay`).
  - **Bug fixed:** the crypto bindings' `toBuffer` used `data.slice().buffer`, which hands Rust a Node `Buffer`'s whole backing store.
- **Not covered at the integration level:**
  - a cut mid-file and resume: the unit tests cover it on the fake network, and Phase 50 checks it on a device;
  - the Redis budget for files: the signals are ephemeral relays with no mailbox writes, and that was not measured;
  - a removed group member: the engine's `mayShare` checks current membership, but no test removes a member first.
- The 150 MB pull is gated behind `PINGDOST_SLOW`. It took 60.6 s with werift on both ends.

## Key files
`crates/pingdost-crypto/src/attachment.rs`, `packages/protocol/proto/pingdost/v1/{content,direct}.proto`, `packages/file-transfer/src/*`, `packages/message-engine/src/files.ts` (new), `tools/sim-client/src/direct.ts`, `apps/server/test/direct-files.int.test.ts`

## Out of scope
App UI (50, 51), Wi-Fi Direct (52), the `file` push (50).

## Done when
- `pnpm --filter @pingdost/file-transfer test`, the engine, protocol, attachments and crypto tests, `cargo test --workspace` and clippy pass.
- `direct-files.int.test.ts` passes, and the frame scan and storage checks show nothing stored.
- `pnpm lint typecheck test` passes.
