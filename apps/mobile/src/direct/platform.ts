// Direct files over react-native-webrtc data channels (ADR 0056): the `DirectPlatform` of
// `@pingdost/file-transfer`. No media: one ordered, reliable channel per pull.
//
// Flow control: react-native-webrtc's JS `bufferedAmount` comes from events that carry the size
// of the last message sent, not the amount still queued, and a message the channel refuses was
// dropped without a word. The app's patch (`patches/react-native-webrtc@155.0.1.patch`) adds
// `dataChannelGetBufferedAmount`, which runs on the WebRTC thread after every earlier send, and
// closes a channel that refuses a message. Here the amount is that answer plus what was sent
// since it was asked, so it never reads low while bytes pile up natively.
import { NativeModules } from 'react-native';
import { RTCPeerConnection } from 'react-native-webrtc';

import type {
  ChannelHandlers,
  DataChannelLike,
  DirectPeer,
  DirectPlatform,
  IceServer,
} from '@pingdost/file-transfer';

interface WebRtcNative {
  dataChannelGetBufferedAmount?: (peerConnectionId: number, reactTag: string) => Promise<number>;
}

const native = NativeModules.WebRTCModule as WebRtcNative | undefined;

/** The package's index does not export the class's type. */
type RTCDataChannel = ReturnType<RTCPeerConnection['createDataChannel']>;

/** How often the amount is asked while a sender waits for it to fall. */
const POLL_MS = 15;

export function nativeChannel(channel: RTCDataChannel): DataChannelLike {
  const query = native?.dataChannelGetBufferedAmount;
  let sent = 0;
  let known = 0;
  let sentAtKnown = 0;
  let threshold = 0;
  let polling = false;
  let handlers: ChannelHandlers | undefined;

  const estimate = () =>
    query ? known + (sent - sentAtKnown) : Math.max(channel.bufferedAmount, 0);
  const open = () => channel.readyState === 'open';

  const ask = async () => {
    if (!query) return;
    const before = sent;
    const amount = await query(channel._peerConnectionId, channel._reactTag);
    if (amount < 0) return;
    known = amount;
    sentAtKnown = before;
  };

  const poll = async () => {
    if (polling) return;
    polling = true;
    try {
      while (open() && estimate() > threshold) {
        await ask();
        if (estimate() <= threshold) break;
        await new Promise((resolve) => setTimeout(resolve, POLL_MS));
      }
    } catch {
      // The channel went away; its close event follows.
    } finally {
      polling = false;
    }
    if (open()) handlers?.low();
  };

  return {
    get readyState() {
      return channel.readyState as DataChannelLike['readyState'];
    },
    get bufferedAmount() {
      return estimate();
    },
    setLowThreshold(bytes) {
      threshold = bytes;
      void poll();
    },
    send(data) {
      sent += data.byteLength;
      channel.send(data);
    },
    close: () => channel.close(),
    handlers(next) {
      handlers = next;
      channel.addEventListener('open', () => next.open());
      channel.addEventListener('close', () => next.close());
      channel.addEventListener('message', (event) => {
        const data = event.data as unknown;
        if (data instanceof ArrayBuffer) next.message(new Uint8Array(data));
      });
    },
  };
}

/** Whether the selected candidate pair goes through TURN, from the connection's stats. */
async function routeOf(pc: RTCPeerConnection): Promise<'direct' | 'relay' | undefined> {
  const report = (await pc.getStats()) as Map<string, Record<string, unknown>>;
  const stats = [...report.values()];
  const transport = stats.find((s) => s.type === 'transport' && s.selectedCandidatePairId);
  const pair =
    stats.find((s) => s.id === transport?.selectedCandidatePairId) ??
    stats.find(
      (s) => s.type === 'candidate-pair' && s.state === 'succeeded' && (s.nominated || s.selected),
    );
  if (!pair) return undefined;
  const local = stats.find((s) => s.id === pair.localCandidateId);
  const remote = stats.find((s) => s.id === pair.remoteCandidateId);
  if (!local && !remote) return undefined;
  return local?.candidateType === 'relay' || remote?.candidateType === 'relay' ? 'relay' : 'direct';
}

export function nativeDirectPlatform(fetchIceServers: () => Promise<IceServer[]>): DirectPlatform {
  return {
    iceServers: fetchIceServers,
    createPeer: (options, events) => {
      const pc = new RTCPeerConnection({
        iceServers: options.iceServers,
        iceTransportPolicy: options.relayOnly ? 'relay' : 'all',
      });
      pc.addEventListener('icecandidate', (event) => {
        const candidate = event.candidate;
        events.onIceCandidate(
          candidate
            ? {
                candidate: candidate.candidate,
                sdpMid: candidate.sdpMid ?? null,
                sdpMLineIndex: candidate.sdpMLineIndex ?? null,
              }
            : null,
        );
      });
      pc.addEventListener('connectionstatechange', () =>
        events.onConnectionState(pc.connectionState),
      );
      pc.addEventListener('datachannel', (event) => events.onChannel(nativeChannel(event.channel)));
      const peer: DirectPeer = {
        createOffer: async () => {
          const offer = (await pc.createOffer({})) as { type: 'offer'; sdp?: string };
          return { type: 'offer', ...(offer.sdp !== undefined ? { sdp: offer.sdp } : {}) };
        },
        createAnswer: async () => {
          const answer = (await pc.createAnswer()) as { type: 'answer'; sdp?: string };
          return { type: 'answer', ...(answer.sdp !== undefined ? { sdp: answer.sdp } : {}) };
        },
        setLocalDescription: (description) => pc.setLocalDescription(description as never),
        setRemoteDescription: (description) => pc.setRemoteDescription(description as never),
        addIceCandidate: (candidate) => pc.addIceCandidate(candidate),
        createChannel: (label) => nativeChannel(pc.createDataChannel(label, { ordered: true })),
        route: () => routeOf(pc),
        close: () => pc.close(),
      };
      return Promise.resolve(peer);
    },
  };
}
