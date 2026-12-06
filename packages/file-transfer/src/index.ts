// @pingdost/file-transfer: direct file transfer (ADR 0056). Receivers pull a file from the
// sending device over a pipe (a WebRTC data channel, or a Wi-Fi Direct socket in Phase 52):
// the chunk-hash list first, then the STREAM ciphertext chunks in order, each checked. Nothing
// is stored on the server. Platforms bring WebRTC, file IO and the offer store.
export { bytesEqual } from './bytes';
export { DirectTransfers } from './manager';
export type {
  DirectSignaling,
  DirectTransfersOptions,
  DownloadHandle,
  DownloadInput,
  Offer,
  OfferStore,
  SignalResult,
  TransferProgress,
} from './manager';
export {
  NEARBY_HELLO_TIMEOUT_MS,
  NEARBY_TOKEN_BYTES,
  NearbyShareHost,
  pullNearby,
  readHello,
  sendHello,
  socketPipe,
} from './nearby';
export type { FrameSocket, NearbyOffer, NearbyServeEvent, NearbyShareHostOptions } from './nearby';
export {
  fetchFile,
  FRAME_TIMEOUT_MS,
  PIPE_HIGH_WATER,
  sendStop,
  serveFile,
  storedBytes,
} from './protocol';
export type { FetchOptions, ServeOptions } from './protocol';
export {
  chooseRoute,
  DIRECT_MAX_RECIPIENT_DEVICES,
  DIRECT_MAX_UPLOADS,
  DIRECT_OFFER_TTL_MS,
  DIRECT_ONLY_BYTES,
  iceServersFor,
  offerSendNearby,
  planSend,
  relayAllowed,
} from './route';
export type { Recipient, RefusedReason, SendPlan, SendRoute } from './route';
export { ciphertextSource, plaintextSource } from './sources';
export type { ReadAt } from './sources';
export { TransferError } from './types';
export type { FileSink, FileSource, Pipe, Sha256, TransferFailure } from './types';
export { channelPipe, DIRECT_CHANNEL_LABEL } from './webrtc';
export type {
  ChannelHandlers,
  DataChannelLike,
  DirectPeer,
  DirectPeerEvents,
  DirectPeerOptions,
  DirectPlatform,
  IceCandidate,
  IceServer,
  PeerConnectionState,
  SessionDescription,
} from './webrtc';
