// The chat's recipients in Bluetooth range for Wi-Fi Direct (Phase 52), for the attach sheet's
// nearby strip and the Send nearby button. Read again as nearby links come and go.
import { useNetworkState } from 'expo-network';
import { useEffect, useState } from 'react';

import type { Recipient } from '@pingdost/file-transfer';

import { useNearby } from './service';
import { wifiRecipients } from './wifi-direct';

export function useWifiRecipients(conversationId: string | undefined): Recipient[] {
  const peers = useNearby((state) => state.summary.peers);
  const [list, setList] = useState<Recipient[]>([]);
  useEffect(() => {
    if (!conversationId) return;
    let alive = true;
    void wifiRecipients(conversationId)
      .then((next) => alive && setList(next))
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [conversationId, peers]);
  return conversationId ? list : [];
}

/** Whether the Internet is up, as the offline banner sees it. */
export function useOnline(): boolean {
  const network = useNetworkState();
  return network.isConnected !== false && network.isInternetReachable !== false;
}
