// Where this device stands, and what the app says about it, the same on the phone and the web.
// Two signals decide it: the device's own network (expo-network on the phone,
// `navigator.onLine` in a browser) and the engine's link to PingDost (`TransportStatus`). The
// words stay everyday ones: "offline" and "internet connection", never socket or server.

/** The engine link's state (`TransportStatus` in `@pingdost/transport`). */
export type LinkStatus = 'offline' | 'connecting' | 'online';

/** What the device itself reports about its network. */
export interface DeviceNetwork {
  /** Wi-Fi or mobile data is on and connected; null when the device does not say. */
  connected: boolean | null;
  /** That network reaches the internet; null or absent when not known. */
  internet?: boolean | null;
}

/**
 * - `online`: connected to PingDost: everything works.
 * - `connecting`: the device has a network (or does not say) but PingDost is not reached yet:
 *   starting up, a weak signal, or PingDost is briefly down.
 * - `offline`: the device has no internet connection.
 */
export type Reach = 'online' | 'connecting' | 'offline';

export function reachOf(device: DeviceNetwork, link: LinkStatus): Reach {
  // No network at all: the link cannot be up, whatever it has not noticed yet.
  if (device.connected === false) return 'offline';
  // A working link proves the internet, even if the device's own check says otherwise.
  if (link === 'online') return 'online';
  if (device.internet === false) return 'offline';
  return 'connecting';
}

/**
 * How long "connecting" may last before the apps say so: the link takes a moment after start-up
 * and after every network change, and a banner that flashes for a second only worries people.
 */
export const CONNECTING_GRACE_MS = 6_000;

/** Which app is speaking: the words for "here" differ. */
export type Surface = 'phone' | 'browser';

const HERE: Record<Surface, string> = { phone: 'on this phone', browser: 'in this browser' };

export interface Notice {
  title: string;
  detail: string;
}

/** The app-wide banner while PingDost cannot be reached; null when connected. */
export function connectionBanner(reach: Reach, surface: Surface): Notice | null {
  switch (reach) {
    case 'online':
      return null;
    case 'offline':
      return {
        title: 'You’re offline',
        detail: `You can still read your chats and play against the computer. Messages you send wait ${HERE[surface]} and go out when you’re back online.`,
      };
    case 'connecting':
      return {
        title: 'Can’t reach PingDost right now',
        detail: `Trying again by itself. Messages you send wait ${HERE[surface]} and go out once it connects.`,
      };
  }
}

export const CALL_OFFLINE = 'You’re offline. An internet connection is required to make calls.';
export const CALL_CONNECTING =
  'Can’t reach PingDost right now, so the call can’t start. Check your internet connection, or try again in a moment.';

/** Why a call cannot start from here, or null when it can. Calls need the internet. */
export function callBlockedReason(reach: Reach): string | null {
  if (reach === 'offline') return CALL_OFFLINE;
  if (reach === 'connecting') return CALL_CONNECTING;
  return null;
}

/**
 * The Games screen while offline: what still works. Games against the computer run on the
 * device; games with friends travel as encrypted messages, so they wait for a connection.
 */
export function gamesOfflineNotice(reach: Reach): Notice | null {
  if (reach !== 'offline') return null;
  return {
    title: 'You’re offline',
    detail:
      'Games against the computer and pass and play work as usual. Games with friends need an internet connection.',
  };
}

/** Asked before an invitation to friends goes out while offline. */
export function friendInviteOfflinePrompt(surface: Surface): Notice {
  return {
    title: 'You’re offline',
    detail: `Games with friends need an internet connection. If you invite friends now, the invitation waits ${HERE[surface]} and is sent when you’re back online. Games against the computer work right away.`,
  };
}

/** In a game with friends while not connected: moves are not lost, only late. */
export function friendGameOfflineNote(reach: Reach, surface: Surface): string | null {
  switch (reach) {
    case 'online':
      return null;
    case 'offline':
      return `You’re offline. Your moves are kept ${HERE[surface]} and sent when you’re back online.`;
    case 'connecting':
      return `Connecting… Your moves are kept ${HERE[surface]} and sent once it connects.`;
  }
}
