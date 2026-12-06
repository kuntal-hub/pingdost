# Phase 51 — Direct files C: web

**Depends on:** 18, 25, 49 · **Platforms:** web

## Goal
The browser sends and receives direct files like the phone (ADR 0056): any size, nothing stored on the server, the same bubbles, Retry and a Transfers page. Two devices on the same Wi-Fi use the local path that WebRTC finds by itself.

## Read first
- ADR 0056, 0020 (web chat, leader tab), 0021 (web files, `FileCache`)
- ARCHITECTURE A7
- Code: `apps/web/src/attachments/transfers.ts`, `src/chat/leader.ts`, `src/features/calls/*` (browser WebRTC)

## From Phase 49 (handoff)
- The browser platform for `DirectTransfers` adapts `RTCPeerConnection`/`RTCDataChannel` to `DirectPeer`/`DataChannelLike` (`@pingdost/file-transfer` `webrtc.ts`). Set `binaryType = 'arraybuffer'`, map `bufferedamountlow` to `low()` and `bufferedAmountLowThreshold` to `setLowThreshold`. `route()` can read the selected candidate pair from `getStats()` (local candidate type `relay`). `tools/sim-client/src/direct.ts` is the werift version.
- `relayOnly` is Settings → Calls → Force relay and covers serving too. A big file is then neither pulled nor served.
- `plaintextSource` takes `read(offset, length)`, which maps to `File.slice(...).arrayBuffer()`. The crypto bindings copy each input (a Node `Buffer` view used to leak its whole backing store; fixed in Phase 49).

## From Phase 50 (handoff)
- Match the phone's rules (ADR 0056 §9):
  - `planSend` (`apps/mobile/src/direct/route.ts`) chooses mesh, staged, direct from the vault copy, or direct from the original. Move it to `@pingdost/chat-core` or `file-transfer` and share it; it is pure.
  - Big received files offer **Save** rather than opening (`SAVE_FIRST_BYTES`).
  - Retry `source_offline` every minute while open.
- The wording is ready in `@pingdost/chat-core` (`directDownStatus`, `directUpStatus`, `directFailureOf`, `formatSpeed`, `timeLeft`; tested). The phone maps rows to it in `apps/mobile/src/attachments/status.ts` `directStatus`.
- The service worker already shows the `file` push ("Someone is waiting for a file you shared", tag `pingdost-file`). Make a click on it open `/transfers`.
- The phone's Transfers screen has two sections, "Coming to this phone" and "Shared from this phone". Each row opens its chat. It is reached from the chat's attach sheet ("Transfers") and Settings → Storage → Direct files. Mirror that on the web.
- `PACKET_FLAG_FILE` is set by the engine on REQUEST signals (`files.ts`), so a browser's pulls nudge the phone too, with no extra code.

## Tasks
- [x] **Leader tab** runs `DirectTransfers` on browser `RTCPeerConnection` data channels; other tabs use it over the bus.
- [x] **Sending:** `File.slice` for on-demand encryption (no copy). Big files can be served only while the tab is open; the sender's bubble says so. Chrome/Edge can keep sharing after a reload when the file came from `showOpenFilePicker` (its handle stored in IndexedDB, permission asked again); other browsers stop sharing when the tab closes.
- [x] **Receiving:**
  - under 100 MB into `FileCache` as now;
  - 100 MB and up as STREAM ciphertext in OPFS (outside Dexie);
  - **Save** decrypts in chunks to `showSaveFilePicker` (Chrome/Edge), or to an OPFS plaintext temp file that is then downloaded and deleted (other browsers);
  - a storage-estimate check before starting.
- [x] **UI:** the same bubble states and wording as the phone (shared strings in `@pingdost/chat-core`); a Transfers page (`/transfers`) with speed, time left, pause, cancel, Retry and Stop sharing.
- [x] **Tests:** unit tests for the OPFS sink (Node: a fake), the save path, and the leader/bus calls.
- [~] **Browser run.** Done in one Chrome tab (`checkDirectInBrowser`, ADR 0056 Evidence): 200 MB, a cut, resume, OPFS, Save. **Open:** browser ↔ `sim-client peer` through the chat UI (the linked browser here is the user's own dev account; the run needs a test account or the user's go-ahead), 500 MB both ways.
- [x] **Device check:** phone ↔ browser on the same Wi-Fi: a big file goes over the LAN (check the candidate pair type is `host`). *Done 2026-12-06: 150 MB browser → phone in 315 s and phone → browser in 164 s. Both ran on the `direct` route, with TURN left out for files of 100 MB or more, and SHA-256 matched. It found the ack window (§3.5b) and the dropped opening `want` (§3.5c). Pause and Cancel now work during a download (they stayed disabled while the Download call ran).* Still open from Done when: 500 MB browser ↔ sim peer (it needs a sim contact in the signed-in account's Circle).

## Out of scope
Browser ↔ phone with no Internet at all (signaling needs the server); Bluetooth/Wi-Fi Direct (browsers can't).

## Done when
- A 500 MB file goes browser ↔ sim peer and browser ↔ phone with nothing stored on the server.
- `pnpm lint typecheck test` passes; the browser run is recorded.
