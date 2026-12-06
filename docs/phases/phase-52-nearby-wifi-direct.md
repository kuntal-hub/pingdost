# Phase 52 — Nearby sharing over Wi-Fi Direct (two or more phones, no Internet)

**Depends on:** 22, 24, 50 · **Platforms:** Android

## Goal
Contacts in Bluetooth range share files at Wi-Fi speed with no Internet: Bluetooth finds them and carries the Wi-Fi Direct name and password inside E2EE; the sender's phone is the group owner, so several receivers download at once. Bluetooth stays the slow fallback. Started from the chat.

## Read first
- ADR 0056 §8, 0023 (BLE transport), 0024 (nearby messaging), 0027 (files over the mesh, Wi-Fi evaluation)
- Code: `apps/mobile/modules/nearby/*`, `packages/transport/src/nearby.ts`, `apps/mobile/src/nearby/{service,files}.ts`
- **Load the `expo:expo-overview` skill first.** Check Android's Wi-Fi P2P documentation for API levels, permissions and current limits before coding (do not trust memory).

## Tasks
- [x] **Native module** (`modules/wifi-direct`, Kotlin, Android's `WifiP2pManager`; no library):
  - group owner: `createGroup(WifiP2pConfig.Builder…)` with a random `DIRECT-PD-xxxxxx` name and passphrase (API 29+), a TCP server, and a group that closes 60 s after the last transfer;
  - receiver: `connect` with the same config, then a socket to the group owner;
  - permissions: `NEARBY_WIFI_DEVICES` (13+, `neverForLocation`) or location (10–12); errors `unsupported`, `wifi_off`, `busy`, `permission`;
  - [~] the socket data path: JS frames, batched per bridge call, with no base64 (ADR 0056 §11). Whether a native file pump is needed waits for the device throughput.
- [x] **Credentials over BLE:** NEARBY_OFFER `FileTransferSignal` over the proved nearby link inside Olm. `NearbyPeerTransport` did not carry EPHEMERAL packets, so it does now, and the router's `sendEphemeral` falls back to nearby. `hello{token}` binds each socket to the offer.
- [x] **Several receivers:** one group for the sender's open offers; each receiver gets its own token; up to 3 downloads at once (ADR 0056 §5).
- [x] **Choice in the chat:** no Internet → automatic. With the Internet and the contact in BLE range → **Send nearby (faster, no data)** next to the normal send. Groups: members in range pull over Wi-Fi Direct, the others over the Internet.
- [x] **Fallback:** Android < 10, unsupported phones, or a failed join → the BLE mesh path (ADR 0027) within its limit, else "Can't send this nearby".
- [x] **UI:** the route on bubbles and the Transfers screen ("Nearby · Wi-Fi Direct", "Nearby · Bluetooth"); a nearby-contacts strip in the chat's attach sheet.
- [x] **Tests:** JVM tests for config and permission choice and socket framing (`:wifi-direct:testDebugUnitTest`); TS tests for routing and the BLE offer.
- [ ] **Device checks** (two phones; the user arranges them): airplane mode with Wi-Fi on, a 1 GB file A → B, then A → B and C at once (if a third phone is there); a cut and resume; speed recorded in ADR 0056.
  - *Done 2026-12-06, with the Internet on and Send nearby:*
    - 1 GB A → B, with A's app restarted at 409 MB and B's Wi-Fi off for 25 s at 705 MB; both resumed, and the saved file's SHA-256 matches A's original;
    - 300 MB in 274 s with B's screen off; 300 MB resumed after A's app was killed, SHA-256 matches;
    - join takes about 12 s, and B stores about 1.1 MB/s;
    - each phone keeps its normal Wi-Fi while in the group.
    - Recorded in ADR 0056 Evidence.
  - *Fixed on the devices:* backpressure on the socket, the stall watchdog, token renewal, and the re-offer when a phone in range asks (migration 013).
  - *Still open (they need the user):*
    - no Internet at all: airplane mode with Wi-Fi on, but not joined to the router (the phones rejoined the home Wi-Fi);
    - the Bluetooth fallback when Wi-Fi Direct is unavailable;
    - A → B and C (a third phone).

## Out of scope
Wi-Fi Aware and iOS (30); browsers.

## Done when
- Two phones in airplane mode move a 1 GB file over Wi-Fi Direct, resuming after a cut, and fall back to Bluetooth when Wi-Fi Direct is unavailable.
- The JVM and TS tests pass; the device checks are recorded (or listed as pending for the user).
