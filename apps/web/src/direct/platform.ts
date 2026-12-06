// Direct files over the browser's own WebRTC (ADR 0056, Phase 51): the `DirectPlatform` of
// `@pingdost/file-transfer`. No media: one ordered, reliable data channel per pull. Browsers
// keep `bufferedAmount` exact and fire `bufferedamountlow`, so flow control needs no polling.
// On the same Wi-Fi, ICE picks the local (host) pair by itself.
import type {
  DataChannelLike,
  DirectPeer,
  DirectPlatform,
  IceServer,
} from '@pingdost/file-transfer';

export function browserChannel(channel: RTCDataChannel): DataChannelLike {
  channel.binaryType = 'arraybuffer';
  return {
    get readyState() {
      return channel.readyState;
    },
    get bufferedAmount() {
      return channel.bufferedAmount;
    },
    setLowThreshold(bytes) {
      channel.bufferedAmountLowThreshold = bytes;
    },
    send(data) {
      channel.send(data as Uint8Array<ArrayBuffer>);
    },
    close: () => channel.close(),
    handlers(next) {
      channel.onopen = () => next.open();
      channel.onclose = () => next.close();
      channel.onerror = () => next.close();
      channel.onbufferedamountlow = () => next.low();
      channel.onmessage = (event: MessageEvent) => {
        const data = event.data as unknown;
        if (data instanceof ArrayBuffer) next.message(new Uint8Array(data));
      };
    },
  };
}

type Stats = { type: string; id: string; [key: string]: unknown };

/** The selected pair's local and remote candidate types ('host', 'srflx', 'relay'). */
export async function selectedPair(
  pc: RTCPeerConnection,
): Promise<{ local: string; remote: string } | undefined> {
  const report = await pc.getStats();
  const all: Stats[] = [];
  report.forEach((s: Stats) => all.push(s));
  const transport = all.find((s) => s.type === 'transport' && s.selectedCandidatePairId);
  // Chrome names it on the transport; Firefox marks the pair itself.
  const pair =
    all.find((s) => s.id === transport?.selectedCandidatePairId) ??
    all.find((s) => s.type === 'candidate-pair' && s.selected === true);
  if (!pair) return undefined;
  const local = report.get(pair.localCandidateId as string) as Stats | undefined;
  const remote = report.get(pair.remoteCandidateId as string) as Stats | undefined;
  return {
    local: (local?.candidateType as string | undefined) ?? 'unknown',
    remote: (remote?.candidateType as string | undefined) ?? 'unknown',
  };
}

/** The last transfers' paths (dev check: on one Wi-Fi a big file goes over `host`). */
export const recentPaths: { local: string; remote: string; at: number }[] = [];

export function browserDirectPlatform(fetchIceServers: () => Promise<IceServer[]>): DirectPlatform {
  return {
    iceServers: fetchIceServers,
    createPeer: (options, events) => {
      const pc = new RTCPeerConnection({
        iceServers: options.iceServers,
        iceTransportPolicy: options.relayOnly ? 'relay' : 'all',
      });
      pc.onicecandidate = (event) => events.onIceCandidate(event.candidate?.toJSON() ?? null);
      pc.onconnectionstatechange = () => events.onConnectionState(pc.connectionState);
      pc.ondatachannel = (event) => events.onChannel(browserChannel(event.channel));
      const peer: DirectPeer = {
        createOffer: () => pc.createOffer(),
        createAnswer: () => pc.createAnswer(),
        setLocalDescription: (description) => pc.setLocalDescription(description),
        setRemoteDescription: (description) => pc.setRemoteDescription(description),
        addIceCandidate: (candidate) => pc.addIceCandidate(candidate),
        createChannel: (label) => browserChannel(pc.createDataChannel(label, { ordered: true })),
        route: async () => {
          const pair = await selectedPair(pc);
          if (!pair) return undefined;
          recentPaths.unshift({ ...pair, at: Date.now() });
          recentPaths.length = Math.min(recentPaths.length, 10);
          return pair.local === 'relay' || pair.remote === 'relay' ? 'relay' : 'direct';
        },
        close: () => pc.close(),
      };
      return Promise.resolve(peer);
    },
  };
}
