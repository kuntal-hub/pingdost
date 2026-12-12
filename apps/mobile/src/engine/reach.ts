// Where this phone stands (`reachOf` in @pingdost/chat-core): the phone's own network
// (expo-network) and the engine's link to PingDost. Screens use `useReach`; banners use
// `useSettledReach`, which waits a moment before calling a slow start "can't reach"; actions
// such as dialing ask `currentReach` at the moment they run.
import { getNetworkStateAsync, useNetworkState, type NetworkState } from 'expo-network';
import { useEffect, useState } from 'react';

import { CONNECTING_GRACE_MS, reachOf, type DeviceNetwork, type Reach } from '@pingdost/chat-core';

import { useChatStore } from './runtime';

export function deviceNetwork(state: NetworkState): DeviceNetwork {
  return { connected: state.isConnected ?? null, internet: state.isInternetReachable ?? null };
}

export function useReach(): Reach {
  const network = useNetworkState();
  const link = useChatStore((state) => state.status);
  return reachOf(deviceNetwork(network), link);
}

/**
 * `useReach`, except that "connecting" shows only once it has lasted `CONNECTING_GRACE_MS`
 * (until then it reads as online): the link takes a moment after start-up and after every
 * network change. "Offline" shows at once.
 */
export function useSettledReach(): Reach {
  const reach = useReach();
  const [late, setLate] = useState(false);
  useEffect(() => {
    if (reach !== 'connecting') {
      setLate(false);
      return;
    }
    const timer = setTimeout(() => setLate(true), CONNECTING_GRACE_MS);
    return () => clearTimeout(timer);
  }, [reach]);
  return reach === 'connecting' && !late ? 'online' : reach;
}

/** The reach right now, for an action about to start (the hook's value may be a render old). */
export async function currentReach(): Promise<Reach> {
  const link = useChatStore.getState().status;
  let network: NetworkState = {};
  try {
    network = await getNetworkStateAsync();
  } catch {
    // The phone did not say: the link decides.
  }
  return reachOf(deviceNetwork(network), link);
}
