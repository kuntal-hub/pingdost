// Where this browser stands (`reachOf` in @pingdost/chat-core): `navigator.onLine` and the
// engine's link to PingDost. Screens use `useReach`; banners use `useSettledReach`, which waits a
// moment before calling a slow start "can't reach"; actions such as dialing use `currentReach`.
import { useEffect, useState, useSyncExternalStore } from 'react';

import { CONNECTING_GRACE_MS, reachOf, type Reach } from '@pingdost/chat-core';

import { useChat } from './store';

function subscribe(onChange: () => void): () => void {
  window.addEventListener('online', onChange);
  window.addEventListener('offline', onChange);
  return () => {
    window.removeEventListener('online', onChange);
    window.removeEventListener('offline', onChange);
  };
}

/** `navigator.onLine` is only sure when false: true means "a network", not "the internet". */
function browserOnline(): boolean {
  return typeof navigator === 'undefined' ? true : navigator.onLine;
}

export function useReach(): Reach {
  const online = useSyncExternalStore(subscribe, browserOnline, () => true);
  const link = useChat((state) => state.status);
  return reachOf({ connected: online ? null : false }, link);
}

/**
 * `useReach`, except that "connecting" shows only once it has lasted `CONNECTING_GRACE_MS`
 * (until then it reads as online). "Offline" shows at once.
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

/** The reach right now, for an action about to start. */
export function currentReach(): Reach {
  return reachOf({ connected: browserOnline() ? null : false }, useChat.getState().status);
}
