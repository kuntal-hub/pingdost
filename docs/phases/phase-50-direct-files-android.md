# Phase 50 — Direct files B: Android (any size, chat bubbles, Transfers screen)

**Depends on:** 15, 26, 49 · **Platforms:** Android (+ one server push kind)

## Goal
On the phone, a file of any size goes straight to the other person's devices while both are online, with nothing stored on the server. Small files fall back to TURN, big ones show "Couldn't connect directly" with Retry. Chat bubbles and a Transfers screen show every transfer like a file-sharing app.

## Read first
- ADR 0056, 0018 (Android attachments), 0029 (Android calls), 0045/0047 (speed)
- ARCHITECTURE A6 (files, background)
- Code: `apps/mobile/src/attachments/{send,transfers,repo,view}.ts`, `src/calls/*` (react-native-webrtc platform), `modules/pingdost-calls` (foreground service pattern)
- **Load the `expo:expo-overview` skill first.**

## From Phase 49 (handoff)
- **The installed dev build is stale.** Phase 49 rebuilt `libpingdost_crypto.so` and regenerated `packages/crypto-native/src/generated/`, so the old build fails uniffi's checksum check against the new JS. Make a new dev build before anything runs on the phone (the EAS quota or a local Gradle build: ask the user first).
- What to build on: `@pingdost/file-transfer`:
  - `DirectTransfers({ self, signaling, platform, offers, sha256, relayOnly })`. Signaling is the engine's `sendFileSignal`/`onFileSignal`; `relayOnly` reads Settings → Calls → Force relay.
  - The platform is `DirectPlatform`/`DirectPeer`/`DataChannelLike` in `webrtc.ts`. Copy `tools/sim-client/src/direct.ts` (werift), which implements all three.
  - Sources: `ciphertextSource` (vault copy) and `plaintextSource` (the original, re-encrypted per chunk).
  - `OfferStore` keeps offers (migration 012). `chooseRoute` picks direct or staged.
- Frames are at most 32,840 bytes (`DIRECT_FRAME_MAX_BYTES`), so the data channel needs no larger `max-message-size`. Base64 over the bridge is still the open speed question.

## Tasks
- [x] **WebRTC data channel platform** on react-native-webrtc (the `Pipe` of 49). *Done. Measured on 2026-12-06: 0.43 MB/s phone ↔ phone over relay, 0.48 MB/s browser → phone and 0.92 MB/s phone → browser on the LAN, all below 5 MB/s. Numbers and the native-path option are in ADR 0056 Evidence. Fixed on the devices: an ack window (§3.5b) and a repeated opening `want` (§3.5c, react-native-webrtc drops the first message on a channel the other side opened).* Measure throughput phone ↔ sim peer on Wi-Fi. If base64 over the bridge caps it badly (< 5 MB/s), record the numbers and options (larger messages, a native data path) in ADR 0056.
- [x] **Sending:**
  - `chooseRoute` in `send.ts` (presence of the recipients; the 16-device cap);
  - big files read in place (`content://` with random access; the picker without copying to the cache). Confirm random access on a device (pending);
  - the "Preparing…" pass for the manifest's hashes, with progress and cancel;
  - the chunk-hash list kept with the offer;
  - migration 012: `direct_offers` (source, allowed and done devices, expiry), `attachments.via = 'direct'`.
- [x] **Receiving:** auto-download under 100 MB by the existing preferences; a tap for 100 MB and up; a free-space check; the vault copy; **Save to device** (decrypt to Downloads via MediaStore) for files too big to preview.
- [x] **Bubbles** (ui-tokens, primitives, no hardcoded colors):
  - sender: waiting, sending with % and speed, "Downloaded by N of M", **Stop sharing**;
  - receiver: waiting for the sender, downloading with % / speed / time left, pause, cancel, "Couldn't connect directly" + **Retry**, stopped, file changed.
- [x] **Transfers screen** (from the chat menu and Settings → Storage): every direct transfer in and out, grouped by state, with speed, time left and the same actions. It reads like a file-sharing app.
- [x] **Background:** a foreground service while a transfer runs (pick the type under Android 14/15 rules, e.g. `dataSync`'s daily limit vs `connectedDevice`; record it in ADR 0056), with wake and Wi-Fi locks; it stops when idle.
- [x] **Nudge:** server push kind `file` (content-free, "Someone is waiting for a file you shared"), sent when a REQUEST gets `RECIPIENT_OFFLINE`, at most once per file per 10 min. `push.int.test.ts` case.
- [x] **Native build:** *Done: the dev build with the new modules runs on two phones (2026-12-06).* the Rust function (49) and any new service: `build:android`, then a dev build (local Gradle, or EAS: ask the user first, it uses the monthly quota).
- [x] **Tests:** unit tests for routing, offer storage (migration 012), bubble wording and the receiver state machine; the log-hygiene test stays green.
- [ ] **Device checks** (one phone is enough):
  - phone ↔ `sim-client peer`: a 20 MB direct file both ways, a 1 GB file with Wi-Fi off and back on mid-way, Retry after "Couldn't connect directly" (peer with `--relay`, no coturn), and Stop sharing;
  - phone ↔ web after Phase 51.
  - *Done 2026-12-06 with two phones instead of the sim peer:*
    - 20 MB both ways, plus Retry, Stop sharing and an offline recipient;
    - Save to Downloads, and random-access reads of a `content://` original of 300 MB (SHA-256 matches);
    - Cancel removes the partial copy; the screen off doesn't stop a transfer;
    - phone ↔ browser, 150 MB each way.
  - *Still open: the 1 GB WebRTC pull with Wi-Fi off and on. The 1 GB cut-and-resume ran over Wi-Fi Direct (Phase 52). Phone B has under 1 GB free.*

## Out of scope
Wi-Fi Direct (52), web (51), iOS.

## Done when
- A 1 GB file goes phone → sim peer and back with nothing on the server, resuming after a cut, with the screen off.
- The bubbles and the Transfers screen show every state.
- `pnpm lint typecheck test` passes; the device checks are recorded.
