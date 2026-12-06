# 0056 — Direct file transfer: files pulled from the sender's device, over WebRTC or Wi-Fi Direct

- **Status:** Accepted
- **Date:** 2026-12-05
- **Phase:** 49 (protocol and engine), 50 (Android), 51 (web), 52 (Wi-Fi Direct nearby)
- **Approved by user:** yes, 2026-12-05 (the options below were discussed in the session; the user chose each recommended one)

## Context
The user wants PingDost to work like a file-sharing app with a chat UI (CHANGES 2026-12-05):
- files of **any size** between people who are both online, **with nothing stored on the server**;
- **fast nearby transfer** without the Internet between two or more phones, started from the chat with a contact.

What exists:
- Every file is uploaded to the server's staging store first (ADR 0017), up to `attachmentMaxBytes` (100 MB).
- Without the Internet, files go over BLE (ADR 0027), at about 50–150 KB/s, in direct chats only. The default limit is 25 MB.
- Calls already run WebRTC with E2EE signaling over the ephemeral Olm channel (ADR 0028) and the dev/staging coturn (ADR 0047).
- The STREAM format (ADR 0004) decrypts any 64 KiB chunk by its index. The manifest commits to the ciphertext (`ciphertextSha256`, `chunkHashListSha256`).
- Google Nearby Connections is out (licence; CHANGES 2026-10-31). ADR 0027 evaluated Wi-Fi Direct and Wi-Fi Aware but built neither.

## Options considered
**Online path (no server storage)**
| Option | Pros | Cons | License | Cost |
|---|---|---|---|---|
| **WebRTC data channel, signaled like calls (chosen)** | Already in both apps (react-native-webrtc, browsers) and the sim client (werift). Peer to peer, DTLS, NAT traversal. The server relays only signals, never file bytes. | Both devices must be online with the app open. Strict NATs block direct paths. react-native-webrtc base64-encodes binary messages across the bridge (speed to measure). | BSD/MIT (in use) | free |
| The same, relayed through coturn | Works through any NAT | Every byte crosses the VPS twice (bandwidth) | in use | VPS bandwidth |
| Server streaming (bytes forwarded live) | Simple clients | Same bandwidth cost as TURN, new server code | own | VPS bandwidth |

**Who sends what (delivery model)**
| Option | Pros | Cons |
|---|---|---|
| **Receivers pull (chosen)** | The manifest message reaches every device as usual (mailbox, offline delivery). Each device downloads when it and the sender are online: by itself for small files, on tap for big ones. Works for several devices and groups; Retry is just another pull. | The sender's app must be open while someone downloads. |
| The sender pushes to the devices online at send time | No waiting state on the sender | Devices offline at that moment miss the file |

**Nearby fast path**
| Option | Pros | Cons |
|---|---|---|
| **Wi-Fi Direct; the group name and passphrase sent over the proved BLE link, inside E2EE (chosen)** | Android's own API, on nearly every phone; tens of MB/s; with `WifiP2pConfig.Builder` (API 29+) there is no invitation dialog. The sender is the group owner, so several receivers join one group. | Android only. Some phones drop their normal Wi-Fi meanwhile. Vendor quirks. Needs `NEARBY_WIFI_DEVICES` (13+) or location (10–12). |
| Wi-Fi Aware | iOS 26 too | Hardware support varies widely |
| Local-only hotspot | Android 8+ | The joining phone loses its Internet; a system "connect" dialog |
| Nearby Connections | Ready-made | Rejected (licence, Play services) |

**Sender's copy of a big file**
| Option | Pros | Cons |
|---|---|---|
| **No copy over 100 MB: encrypt chunks on demand from the original file (chosen)** | No extra space. STREAM encryption is deterministic per (key, nonce prefix, index), so a re-encrypted chunk equals the one the manifest committed to. | A file moved, deleted or edited before everyone has it can't be served ("The file changed or was moved"). Needs a by-index encrypt call in the Rust crate. |
| Always copy the ciphertext into the vault | Survives the original going away | A 3 GB file costs 3 GB more until everyone has it |

## Decision
**1. When a file goes direct** (phone and web, at send time; `@pingdost/file-transfer` `chooseRoute`):
- **≥ 100 MB** (`attachmentMaxBytes`): always direct, in any chat. Nothing is staged. If the other side is offline, the message is still delivered and the file waits ("Waiting for Alice to be online").
- **< 100 MB**:
  - every device of the *other* users in the chat is online now (presence) → direct;
  - otherwise → today's staged upload (ADR 0017), unchanged.
- **Nearby (Phase 52):** with no Internet, a contact in BLE range gets the file over Wi-Fi Direct, any size. With the Internet, the chat offers **Send nearby (faster, no data)** while the contact is in range. Wi-Fi Direct unavailable (Android < 10, unsupported, refused) → the BLE mesh path of ADR 0027 within its limit, else "Can't send this nearby".
- **Groups:** direct files go to at most **16 recipient devices** (`DIRECT_MAX_RECIPIENT_DEVICES`). A bigger group sends < 100 MB files by upload and refuses direct ones ("Too many people for a direct file; send it in smaller groups or 1:1").
- **Size:** no product limit. Technical cap 64 GiB (`DIRECT_FILE_MAX_BYTES`). Receivers check free space before they start.

**2. Wire (add-only, v1):**
- `AttachmentManifest.direct` (19): the file is served by the sending device, not staged. `AttachmentManifest.source_device_id` (20): that device. A direct file's thumbnail is direct too.
- `Content.file_transfer` (17) = `FileTransferSignal`, ephemeral over Olm like `CallSignal`, never stored. Fields: `transfer_id` (UUIDv7), `type` (REQUEST, ANSWER, ICE, REFUSE, CLOSE, NEARBY_OFFER), `message_id`, `conversation_id`, `attachment_id`, `requester_device_id`, `source_device_id`, `sdp`, `ice_candidates`, `reason` (NOT_FOUND, STOPPED, FILE_CHANGED, BUSY, NOT_ALLOWED, TOO_BIG_FOR_RELAY), `retry_after_ms`, and for NEARBY_OFFER the Wi-Fi Direct `network_name`, `passphrase`, `port`, `token` (32 random bytes).
- `DirectFrame` (new `direct.proto`), the bytes on a data channel or Wi-Fi Direct socket:
  - `hello{token}`: the first frame on a socket (Wi-Fi Direct only; a data channel is already bound by the DTLS fingerprints in the Olm-signed SDP);
  - `want{attachment_id, from_index}`: the receiver asks for chunks from `from_index` on;
  - `hashes{first_index, sha256s, last}`: the chunk-hash list, at most 1,000 hashes per frame, sent before the chunks;
  - `chunk{index, offset, data}`: part of one STREAM ciphertext chunk, at most 32,776 bytes (half a chunk), so a 65,552-byte chunk travels as two frames, in order;
  - every frame stays under 64 KiB, the SCTP message size a data channel may assume when the other side doesn't state one (RFC 8841). werift enforces exactly that limit (Phase 49 found it: whole-chunk frames failed `max-message-size exceeded: 65616 > 65536`);
  - `done{attachment_id}`: the receiver has the whole file and verified it;
  - `stop{reason}`.
- Signal authorization: the receiver of a REQUEST serves only an attachment it shares, for a device of a user who may see the message: the peer of a 1:1 chat, a current member of the group, or this user's own other device. Blocked users never. File signals from a group member outside the circle are accepted when they name a group both are in (calls stay circle-only).
- Server (Phase 49): the ephemeral relay lets group co-members outside each other's circle exchange ephemeral envelopes, as one-to-one envelopes already could. A packet with the RING flag still needs the circle, and apps drop other call signals from outside it (`delivery/service.ts`, `circles.int.test.ts`).

**3. Protocol** (`@pingdost/file-transfer`, the same over every pipe):
1. The receiver sends REQUEST (with its SDP offer for WebRTC) to the manifest's `source_device_id`.
2. The source answers ANSWER, or REFUSE with a reason (BUSY carries `retry_after_ms`).
3. On the pipe: `want` → `hashes` (the receiver checks the list against `chunkHashListSha256`) → `chunk`s in order, each checked against its hash and written → `done`.
4. Resume: a new pull with `from_index` = the first chunk the receiver lacks. The hash list is resent (32 bytes per chunk).
5. Backpressure: the sender waits while the data channel's `bufferedAmount` is above 1 MiB (or the socket's queue is full).
5a. Last word: closing a data channel drops what is still in flight. So the side that sent the final frame (`done`, or a `stop`) waits up to 3 s for the other side to close first.
5b. **Ack window (device checks, 2026-12-06).** The receiver acks after every 16 stored chunks by sending `want{from_index}` again, with its next chunk. The sender never gets more than 128 chunks (8 MiB) ahead of the last ack (`ACK_WINDOW_CHUNKS`), and takes any later `want` as an ack. Why: a data channel can't be paused. Over a LAN a browser sent 157 MB in a minute, the phone queued it in memory and stored it at about 1.3 MB/s, and the browser gave up waiting for `done` minutes before it came. A socket pipe (Wi-Fi Direct) also stops reading while more than 4 MiB of frames wait to be stored (`READ_AHEAD_BYTES`). A `want` from `chunk_count` (every chunk stored, `done` lost) gets the hashes and no chunks.
5c. **Opening `want` repeated** every 2 s until the source answers (`WANT_REPEAT_MS`). On Android, react-native-webrtc registers its native observer for a channel the other side opened before it tells JS about the channel. libwebrtc then hands over the buffered first message, and JS drops it, because it doesn't know the channel yet. A phone serving a browser over a LAN lost the browser's `want` this way every time, and both sides waited for each other. `channelPipe` also keeps frames that arrive before its first listener.
5d. A Wi-Fi Direct socket whose write makes no progress for 30 s (`NEARBY_STALL_MS`) is closed: a receiver that vanished without a FIN otherwise held the sender's slot and its "Sending" line forever.
6. The receiver's stored file is the same STREAM ciphertext as any attachment (phone vault; web cache or OPFS), so viewing and saving work as they do now. The AEAD tag of each chunk is checked when it is decrypted.

**4. Routes and relay** (the user's rule):
- Direct first. ICE gets STUN, plus TURN **only when the ciphertext is under 100 MB**. Both sides apply the rule, the source checks the size again, and REFUSE `TOO_BIG_FOR_RELAY` answers a relayed big pull.
- A big file whose direct path fails shows **"Couldn't connect directly"** with a **Retry** button. Retry fetches fresh ICE and pulls again.
- The ICE timeout is 20 s, then `no_route`. A data channel that drops mid-file resumes automatically up to three times (backoff 2 s, 5 s, 15 s), then waits for Retry. A pull that stored new chunks before it dropped earns three fresh resumes.
- Force relay (Settings → Calls) applies to both pulling and serving. With it on, a device neither pulls nor serves a file of 100 MB or more: pulls fail at once as `no_route`, and serving answers REFUSE `TOO_BIG_FOR_RELAY`, since a direct path would reveal the address the setting hides. A TURN server refuses to relay to private addresses, so on a LAN both ends must relay for a relayed path to exist (Phase 49, coturn's `denied-peer-ip`).

**5. Sender's side:**
- An **offer** per direct attachment: the source (vault ciphertext under 100 MB, or the original file's URI or handle with its chunk-hash list for on-demand encryption), the devices allowed when it was sent, the devices that finished, and the expiry.
- The offer ends when every allowed device is done, after **7 days** (`DIRECT_OFFER_TTL_DAYS`), or on **Stop sharing**. Later pulls get REFUSE `STOPPED`.
- At most **3 downloads at once** per sending device; more get BUSY with a retry time.
- On-demand encryption: `attachment_encrypt_chunk(key, prefix, index, last, plaintext)` is added to the Rust crate (same STREAM, by index). Each re-encrypted chunk is compared with the stored hash before it is sent; a mismatch ends the offer as FILE_CHANGED. So no nonce ever covers two different plaintexts on the wire.
- Bubble line for the sender: "Waiting for Bob to download · keep PingDost open", "Sending to Bob · 42% · 3.1 MB/s", "Downloaded by 2 of 3".

**6. Receiver's side:**
- Under 100 MB, auto-download follows the existing per-network preferences. 100 MB and up waits for a tap.
- Waiting states: "Waiting for Alice to be online" (retries by itself when her presence comes back), "Couldn't connect directly · Retry", "Alice stopped sharing", "The file changed or was moved on Alice's phone".
- The engine's normal delivery and read receipts are unchanged (they track the message). The file's own completion goes back to the sender as `done` on the pipe.

**7. Background (Android):** a running transfer keeps going with the screen off through a foreground service (type picked in Phase 50 under Android 14/15 rules), with wake and Wi-Fi locks. An idle offer does not keep the app alive. A receiver that wants a file from an offline sender can nudge them with a content-free push (`{"t":"file"}`: "Someone is waiting for a file you shared"; Phase 50).

**8. Nearby Wi-Fi Direct (Phase 52):**
- The sender's phone creates a group with a random `DIRECT-PD-xxxxxx` name and a 16-character passphrase (API 29+), listens on a TCP port, and sends each receiver a NEARBY_OFFER over the proved BLE link, inside Olm.
- Each receiver joins the group, connects to the group owner, sends `hello{token}`, and pulls with the same frames. Several receivers share one group.
- The group closes 60 s after the last transfer.

**9. Android (Phase 50 amendment, 2026-12-06):**
- **Data channel on react-native-webrtc 155.0.1.** Its JS `bufferedAmount` only counts what the bridge reported, so a sender could flood the native queue, and a native `send()` that returns false was dropped silently. The app patches it (`patches/react-native-webrtc@155.0.1.patch`, pnpm `patchedDependencies`): a refused send now closes the channel (the pull resumes), and `dataChannelGetBufferedAmount` reads the real amount on the WebRTC thread. `src/direct/platform.ts` takes that amount plus what was sent since it was asked, and polls every 15 ms while a sender waits for it to fall. Bytes still cross the bridge as base64; the throughput is measured on a device (Evidence).
- **Foreground service type `dataSync`** (module `modules/pingdost-files`, `TransferService`), not `connectedDevice`: a direct transfer is a user-started data transfer, and `connectedDevice` requires a Bluetooth/USB/network-device permission Play would expect us to justify. Android 15 limits `dataSync` to 6 hours per 24 hours. At the limit `onTimeout` stops the service and the transfers carry on while the app is on screen. The service holds a partial wake lock and a Wi-Fi lock, starts only while the app is on screen (Android's rule), and stops when nothing moves. While a transfer runs, the socket stays open in the background (`directInProgress()`, like calls).
- **Nudge.** A REQUEST signal is sent with the new packet flag `PACKET_FLAG_FILE`. When it reaches an offline device, the server sends that device a content-free `file` push ("Someone is waiting for a file you shared") at most once per 10 minutes. The server can't tell files apart, so the limit is per device, not per file. Blocked senders get no push.
- **Sending.** `src/direct/route.ts` `planSend`:
  - Over 100 MB: always direct, from the original. The picker reads documents in place (`copyToCacheDirectory: false`; `PingdostFiles.readAt` over a cached `FileChannel`), and the persistable grant is kept where offered. One "Preparing…" pass commits the chunk hashes and discards the ciphertext.
  - Gallery picks and compressed videos are app copies in the cache. They move to `<documents>/direct-originals/` while shared and are deleted when the offer stops serving.
  - Under 100 MB: direct from the vault copy only when every other person in the chat shows online (presence), otherwise staged as before; over the mesh when there is no Internet.
  - Refused: over 16 devices, or over 100 MB with no Internet (the key directory is needed to know who may pull).
  - Group members are not presence-watched, so small files in groups stay staged.
- **Receiving.** Rows with `via = 'direct'`. Previews always download; files under 100 MB follow the auto-download setting, and bigger ones wait for a tap. There is a free-space check (the file plus 200 MB), 2 downloads at a time (previews 4), and pulls resume from the chunks already in the vault. A `source_offline` failure is retried every minute while the app is open, and on reconnect. Received files of 100 MB or more are not opened through a temporary copy: they offer **Save to Downloads** (MediaStore, Android 10+, decrypted 1 MiB at a time).
- **UI.** Bubbles use the shared `directDownStatus` / `directUpStatus` (@pingdost/chat-core) with Stop sharing, Retry, Pause and Cancel. The **Transfers** screen (`/transfers`, from the chat's attach sheet and Settings → Storage) lists files coming in and files shared out. A sender can't open a big file it sent: there is no copy to open.

**10. Web (Phase 51 amendment, 2026-12-06):**
- **Shared rules.** `planSend`, `Recipient` and `SendPlan` moved from the phone to `@pingdost/file-transfer` (pure; the phone re-exports them). Refusal text is `directRefusalText` in chat-core, and the browser's wording comes from `directUpStatus({ device: 'browser', needsAccess })`: "keep this tab open", "on this computer", "Allow access to the file again".
- **Leader tab.** `src/direct/runtime.ts` `WebDirect` runs `DirectTransfers` in the tab holding the Web Lock, on `RTCPeerConnection` data channels (`platform.ts`). Other tabs call `directSnapshot`, `pauseDirect`, `resumeDirect`, `cancelDirect`, `stopSharing` and `allowAccess` over the bus and get `direct` snapshots. Downloads and offers are sealed records (`direct-downloads`; `direct-offers` plus one `direct-offer-hashes:<id>` per offer).
- **Sending.** Files under 100 MB are encrypted into the `FileCache` and served from there; bigger ones get one Preparing pass (hashes only) and are served from the picked `File` (`File.slice`, re-encrypted per chunk). In Chrome and Edge the picker is `showOpenFilePicker`, and the handle is kept in its own IndexedDB database (`pingdost-file-handles`). After a reload, `queryPermission` decides: while it says `prompt`, a pull is refused with BUSY and a 60 s retry, and the sender's bubble asks for a click (Allow access). Other browsers stop serving a big file when the tab closes.
- **Receiving.** Under 100 MB into `FileCache` (resume appends only the part of a chunk past what is stored). From 100 MB, the ciphertext goes to OPFS as segment files of 256 chunks (16 MiB, `big-store.ts`). `createWritable` commits only on `close()`, so a crash loses at most the open segment, and a resume reopens it with `keepExistingData`. There is a `navigator.storage.estimate()` check (the file plus 200 MB), and browsers without OPFS writable streams fail as `unsupported`. **Save** decrypts 64 KiB at a time to `showSaveFilePicker` (the dialog opens first, while the click still counts) or to an OPFS scratch file that is downloaded and deleted after 60 s.
- **Manager.** `#serve` sends any refusal raised before the pipe exists as REFUSE (it was BUSY only), so a browser's "no access yet" reaches the puller as BUSY with its wait.
- **Notifications.** A click on a notification posts `{ type: 'navigate' }` to an open tab, which routes inside the app. The tab is no longer reloaded, which would cut the leader's transfers. The file push opens `/transfers`.
- **Crypto speed.** In Chrome the WASM crate built at `opt-level = "z"` managed SHA-256 at 18 MB/s and a 64 KiB chunk encryption at 6.6 ms, slower than a home network. The release profile now builds the hash, cipher and KDF crates and `pingdost-crypto` at `opt-level = 3`; everything else stays `"z"`. The result is 2.4–2.5 ms per chunk and 1.4 ms per 64 KiB SHA-256, and the WASM shrank from 1.13 MB to 1.04 MB. The Android `.so` gets the same profile at its next `build:android`.
- **uniffi WASM bug.** In `@ubjs/wasm` 0.31.0-6, when lowering a later argument grows wasm memory, the views made for earlier arguments are detached. A detached view reports length 0, so the runtime's own check misses it, and Rust receives an empty argument ("Failed to convert arg 'key'"). In a fresh tab that was the first `encryptAttachmentChunk`, which a sender would report as `file_changed`. `createBindingsProvider`'s `call` retries once, only for that error: Rust refuses the argument before running anything, and memory has grown by the retry. Remove the retry when the runtime is fixed upstream.

**11. Wi-Fi Direct (Phase 52 amendment, 2026-12-06):**
- **Native module** `modules/wifi-direct` (Kotlin, `WifiP2pManager` only; JS name `PingdostWifiDirect`, loaded with `requireOptionalNativeModule`). It covers `createGroup` / `closeGroup` (owner: `WifiP2pConfig.Builder` with `DIRECT-PD-` and 6 random characters, a 16-character passphrase, a `ServerSocket` on a free port, an `onSocket` event per connection) and `joinGroup` (`connect` with the same config, then `requestConnectionInfo` every 500 ms for up to 30 s until the group has formed; Android 10+ does not repeat the connection broadcast) / `leaveGroup` / `connect` (TCP to the owner's address). The data path is `read` / `write`. Error codes: `ERR_UNSUPPORTED` (Android < 10 or no `FEATURE_WIFI_DIRECT`), `ERR_WIFI_OFF`, `ERR_BUSY`, `ERR_PERMISSION`, `ERR_JOIN`, `ERR_SOCKET`. Permissions: `NEARBY_WIFI_DEVICES` with `neverForLocation` on 13+, fine location on 10–12 (the BLE module's location entry now also stops at API 32, because the merged manifest keeps one), plus `ACCESS_WIFI_STATE`, `CHANGE_WIFI_STATE` and `INTERNET`.
- **Data path: JS frames, batched.** On the socket each `DirectFrame` is a 4-byte length plus its bytes (`FrameCodec.kt` = `wifi-frames.ts`, one shared test vector). JS writes the frames queued in one microtask as a single byte array. `read` returns every whole frame already buffered (up to 1 MiB, at least one), so the bridge is crossed once per batch, not once per frame. Expo passes `Uint8Array` ↔ `ByteArray` without base64, unlike react-native-webrtc's data channel (§9). A native file pump was not built: decide from the device throughput (Evidence).
- **Offer over BLE.** `NearbyPeerTransport` now carries EPHEMERAL packets on a proved link (they went only to the server before). `TransportRouter.sendEphemeral` uses the Internet when it is up, otherwise a nearby transport that `reaches` the device. So the engine's existing `sendFileSignal` delivers the NEARBY_OFFER inside Olm with or without the Internet, and nothing changed in the engine's file signaling.
- **Sharing** (`@pingdost/file-transfer` `NearbyShareHost`, `socketPipe`, `pullNearby`; the app's `WifiShare` in `src/nearby/wifi-share.ts`):
  - One group per phone for all its open offers, with a token per receiving phone (32 random bytes, valid 10 minutes, spent when that phone's pull finishes). A socket whose first frame is not `hello` with a live token gets `stop{not_allowed}` and is closed.
  - At most 3 pulls at once (`DIRECT_MAX_UPLOADS`); a fourth gets `stop{busy}`. `#find` compares every token without stopping at the first match.
  - The group closes once nothing moves, no token is live, and 60 s have passed since the last activity (checked every 15 s).
  - A receiver's pulls from the same group share one join (`WifiJoins`); a pull from another group meanwhile is BUSY. A cut resumes from the stored chunks, like any pull.
- **Choosing the route** (`planSend` input `wifi`, from `engine.cachedRecipientPhones` filtered by `nearbyReaches`, empty when `isSupported()` is false):
  - With no Internet and a recipient phone in range, the file goes direct with `wifi` = the phones in range, at any size, before the mesh. The offer's `allowed` is those phones, because the key directory is out of reach.
  - With the Internet, **Send nearby (faster, no data)** appears next to Send while a recipient phone is in range (`offerSendNearby`). It sends direct with `wifi` = the recipient phones in range; everyone else pulls over the Internet as usual (groups included).
  - The group is opened before the message is sent (`prepareWifi`). If that fails, the plan is made again without Wi-Fi Direct: the mesh within its limit, otherwise the usual refusal. When the user chose Send nearby, the send fails with "Can't send this nearby" instead of quietly using data.
- **Offering again (device checks, 2026-12-06).**
  - A token is renewed for another 10 minutes at every step of a pull with it, so a long pull that is cut can still resume (a 1 GB pull outlived its first 10 minutes).
  - The offer row records whether the file was shared nearby (phone migration 013, `direct_offers.nearby`).
  - When a phone in Bluetooth range sends a REQUEST for such a file (over BLE or the Internet), the sender sends its NEARBY_OFFER again. It reuses that phone's token while the token still works, and otherwise makes a new one and reopens the group if needed. This covers an app restart on the sender, a closed group, an expired token, and a receiver that dropped its offer after a failed join.
  - A file sent over the Internet is never moved to Wi-Fi Direct this way: Send nearby stays the user's choice.
- **Receiving.** A NEARBY_OFFER is kept only when it comes from the manifest's source device and names this device. The download runner tries Wi-Fi Direct first while an offer is waiting. It falls back to the WebRTC pull when the Internet is up. With no Internet, it fails, except that a cut (`lost`) keeps the offer, so Retry resumes over Wi-Fi Direct. An offer that arrives during a WebRTC pull switches it over (it resumes from the stored chunks).
- **UI.** Bubbles and the Transfers screen say "Nearby · Wi-Fi Direct · …" while a Wi-Fi Direct pull runs (chat-core `NEARBY_ROUTE_LABELS`). The mesh lines now start "Nearby · Bluetooth · …". The chat's attach sheet shows a nearby strip with the people in range.
- **Limits.**
  - A phone that is itself a group owner can't join another phone's group; the native `connect` answers BUSY and the pull falls back.
  - Whether a phone keeps its normal Wi-Fi connection while in a P2P group depends on the device (a device check).
  - Browsers are not involved (§Consequences).

## Consequences
- Four phases (49–52, ROADMAP). 49 is shared code plus server integration tests, with no UI. 50 needs a new Android build: the Rust function, react-native-webrtc data channels and a foreground service type. 52 needs two phones.
- The Rust crate gains one function. WASM and native bindings are regenerated, and the attachment test vectors gain by-index encryption cases (the format is unchanged).
- For 49 the server only widens the ephemeral relay to group co-members (rings excepted; §2). Phase 50 adds the `file` push kind. TURN use for small files is bounded by the 100 MB rule (clients enforce it; a modified client could already abuse TURN through calls).
- Old app versions see a direct manifest as an attachment they can't download (the staged download answers `ATTACHMENT_NOT_FOUND`). Both sides need the update.
- Browsers can't use Bluetooth or Wi-Fi Direct. On the same Wi-Fi, WebRTC finds the local path by itself, but signaling still needs the Internet. A browser ↔ phone path with no Internet at all is out of scope.
- iOS (deferred) would need Wi-Fi Aware for the nearby path. The online path is cross-platform.
- Updated: CHANGES 2026-12-05, ROADMAP (49–52), ARCHITECTURE A4/A6/A7, phase files 49–52.

## Evidence
- `expo-file-system` 58.0.10 reads `content://` URIs through `ContentProviderFile` (`node_modules/expo-file-system/android/.../unifiedfile/ContentProviderFile.kt`, checked 2026-12-05). Random-access reads from a content URI are to be confirmed in Phase 50.
- react-native-webrtc 155.0.1 `RTCDataChannel.send` base64-encodes binary data for the native module (`src/RTCDataChannel.ts` lines 151–162, checked 2026-12-05). Throughput is measured in Phase 50.
- `crates/pingdost-crypto/src/attachment.rs`: `AttachmentEncryptor` encrypts only in order; `attachment_decrypt_chunk` is already by index (checked 2026-12-05).
- Wi-Fi Direct API levels (`WifiP2pConfig.Builder`, API 29; `NEARBY_WIFI_DEVICES`, API 33) are as recorded in ADR 0023/0027. Phase 52 checked the Android reference pages (2026-12-06). They confirm the builder's rules ("DIRECT-xy" name prefix, an 8–63 character ASCII passphrase), `createGroup(channel, config, listener)`, the failure codes (ERROR 0, P2P_UNSUPPORTED 1, BUSY 2, NO_SERVICE_REQUESTS 3, NO_PERMISSION 4) and that `NEARBY_WIFI_DEVICES` (with `neverForLocation`) or fine location gates `connect` and `createGroup`. The pages fetched did not state the API levels themselves or the owner's 192.168.49.1 address, so the code reads the owner's address from `WifiP2pInfo` and never assumes it.
- Phase 52 (2026-12-06):
  - `:wifi-direct:testDebugUnitTest` passed 10 JVM tests (group names and passphrases, the permission per Android version, framing with partial reads, the size limit and truncation), and `:wifi-direct:compileDebugKotlin` builds.
  - `@pingdost/file-transfer` `nearby.test.ts` runs real STREAM ciphertext over in-memory sockets: a spent token, a wrong token, an expired offer, 2 receivers at once with a third refused BUSY, resume after a cut at 900 KB of 2 MB, and close.
  - The app's `wifi-share.test.ts` covers the offer contents (one group, a different token per phone), two phones pulling at once, a shared join, a failed join, and the idle close.
  - **Not yet measured on phones:** join time, throughput (and whether the JS framing needs a native file pump), screen off, and two receivers at once.
- Phase 49 (`apps/server/test/direct-files.int.test.ts`, werift 0.25.2 on both ends in one Node process on this PC):
  - 150 MB direct in 60.6 s (2.4 MiB/s, `DIRECT_SPIKE`). That is werift's pure-TypeScript SCTP, not a target: phones and browsers use libwebrtc (measured in Phases 50 and 51).
  - The frame scan found no SDP, ICE or file plaintext on the WebSocket, and Mongo saw no attachment write.
- Phase 50: the patched react-native-webrtc Java and the `pingdost-files` Kotlin module compile (`:react-native-webrtc:compileDebugJavaWithJavac`, `:pingdost-files:compileDebugKotlin`, 2026-12-06). **Not yet measured on a device:** phone throughput over base64 (the < 5 MB/s question), random-access reads from a `content://` document, the service with the screen off. Record them here after the device checks.
- Phase 51, Chrome on this PC (2026-12-06). `src/direct/dev-check.ts` `checkDirectInBrowser`: two `WebDirect`s in one tab, real `RTCPeerConnection`s, OPFS, the in-memory signaling hub.
  - 200 MB from a picked `File`, with the sender's connections closed at 40%: the pull resumed by itself, landed as 13 segments, and Save (scratch path) produced plaintext whose SHA-256 matches. ICE chose `host`/`host`. Encryption took 13.7 s, Save 21.1 s.
  - The pull ran at 0.7–0.9 MB/s. A bare loopback `RTCDataChannel` in the same tab, with none of our code, managed 1.14 MB/s, so this setup measures Chrome's in-tab loopback. Browser ↔ phone and browser ↔ browser throughput is a device check (phase 51).
- **Device checks, 2026-12-06** (dev builds with dev JS over Metro):
  - Setup: phone A is a vivo V2437 (Android 16; the test account runs in its App clone, user 999), phone B a vivo V2069 (Android 11). Chrome is on the PC. All three share one home Wi-Fi, with the phones on USB.
  - Phone ↔ phone over WebRTC (20 MB, relay through the dev coturn over `adb reverse`): 0.43–0.44 MB/s. Retry after "Couldn't connect directly", Stop sharing, and a recipient offline (the file is staged) work.
  - Phone B serving phone A, 20 MB: delivered (A switched to a Wi-Fi Direct offer that B sent while A was in Bluetooth range; that re-offer for an Internet send was then removed, §11).
  - **Browser → phone B, 150 MB, direct on the LAN:**
    - the first try stalled at 1% and failed after 324 s (the missing ack window, §3.5b);
    - with the window it took 315 s (0.48 MB/s) and saved with a SHA-256 match;
    - a pull whose chunks were all stored but whose `done` was lost finishes at once on Retry.
  - **Phone B → browser, 150 MB, direct:** every try failed with "the other side went quiet" (§3.5c). After the fix it took 164 s (0.92 MB/s), and every chunk was checked.
  - **Wi-Fi Direct A → B:**
    - joining takes about 12 s;
    - B stores 1.0–1.15 MB/s, while A's socket writes run at 2–3 MB/s, so the Android 11 receiver (JS hashing and vault writes) sets the pace;
    - 300 MB took about 274 s, and B's screen off didn't stop it;
    - each phone keeps its normal Wi-Fi (`wlan0`) next to the P2P group (`p2p0`, 192.168.49.x);
    - **1 GB:** before the fixes, the 1 GB pull failed at 98% (§3.5b) and B's Retry had nothing to join once the group closed (§11).
  - **1 GB, after the fixes:**
    - A's app was killed and restarted at 409 MB, and B's Retry resumed through the re-offer;
    - at 705 MB B's Wi-Fi was off for 25 s, and B resumed by itself 25 s after it came back;
    - 1,074,003,984 bytes arrived, every chunk checked against the manifest's hash list, and the file saved to Downloads has the same SHA-256 as A's original.
  - **300 MB with A killed at 142 MB:** resumed through the re-offer, and the saved copy's SHA-256 matches A's original.
  - Throughput everywhere stays far below the 5 MB/s question of §9. Phones on WebRTC (base64 over the bridge) manage 0.4–0.9 MB/s, and Wi-Fi Direct (no base64) about 1.1 MB/s, bound by the receiver. A native data path (chunk hashing and vault writes in Kotlin) is the next step if speed matters; see the Phase 52 handoff.
  - Not run: no-Internet (airplane) Wi-Fi Direct, since the phones rejoin the router; three phones; dev JS vs release speed.
