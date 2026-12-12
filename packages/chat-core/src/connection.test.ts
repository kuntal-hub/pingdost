import { describe, expect, it } from 'vitest';

import {
  CALL_CONNECTING,
  CALL_OFFLINE,
  callBlockedReason,
  connectionBanner,
  friendGameOfflineNote,
  friendInviteOfflinePrompt,
  gamesOfflineNotice,
  reachOf,
} from './connection';

describe('reachOf', () => {
  it('is offline whenever the device has no network, even before the link notices', () => {
    expect(reachOf({ connected: false }, 'online')).toBe('offline');
    expect(reachOf({ connected: false, internet: null }, 'connecting')).toBe('offline');
  });

  it('trusts a working link over a device check that says there is no internet', () => {
    expect(reachOf({ connected: true, internet: false }, 'online')).toBe('online');
    expect(reachOf({ connected: true, internet: false }, 'connecting')).toBe('offline');
  });

  it('is connecting while the device has (or may have) a network but PingDost is not reached', () => {
    expect(reachOf({ connected: true, internet: true }, 'connecting')).toBe('connecting');
    expect(reachOf({ connected: true }, 'offline')).toBe('connecting');
    expect(reachOf({ connected: null }, 'offline')).toBe('connecting');
    expect(reachOf({ connected: null }, 'online')).toBe('online');
  });
});

describe('what the apps say', () => {
  it('blocks calls with the exact offline message, and a separate one while connecting', () => {
    expect(callBlockedReason('online')).toBeNull();
    expect(callBlockedReason('offline')).toBe(
      'You’re offline. An internet connection is required to make calls.',
    );
    expect(callBlockedReason('offline')).toBe(CALL_OFFLINE);
    expect(callBlockedReason('connecting')).toBe(CALL_CONNECTING);
  });

  it('shows the banner only while not connected, naming where messages wait', () => {
    expect(connectionBanner('online', 'phone')).toBeNull();
    expect(connectionBanner('offline', 'browser')?.title).toBe('You’re offline');
    expect(connectionBanner('offline', 'browser')?.detail).toContain('wait in this browser');
    expect(connectionBanner('connecting', 'phone')?.detail).toContain('wait on this phone');
  });

  it('keeps games against the computer and explains friends while offline', () => {
    expect(gamesOfflineNotice('online')).toBeNull();
    // A moment of "connecting" is not worth a notice on the Games screen.
    expect(gamesOfflineNotice('connecting')).toBeNull();
    expect(gamesOfflineNotice('offline')?.detail).toBe(
      'Games against the computer and pass and play work as usual. Games with friends need an internet connection.',
    );
    expect(friendInviteOfflinePrompt('phone').detail).toContain('waits on this phone');
  });

  it('tells a player in a friend game that moves are kept, not lost', () => {
    expect(friendGameOfflineNote('online', 'phone')).toBeNull();
    expect(friendGameOfflineNote('offline', 'phone')).toBe(
      'You’re offline. Your moves are kept on this phone and sent when you’re back online.',
    );
    expect(friendGameOfflineNote('connecting', 'browser')).toContain('kept in this browser');
  });

  it('never uses technical words', () => {
    const texts = [
      CALL_OFFLINE,
      CALL_CONNECTING,
      ...(['offline', 'connecting'] as const).flatMap((reach) =>
        (['phone', 'browser'] as const).flatMap((surface) => [
          connectionBanner(reach, surface)?.detail ?? '',
          friendGameOfflineNote(reach, surface) ?? '',
          friendInviteOfflinePrompt(surface).detail,
        ]),
      ),
    ];
    for (const text of texts) expect(text).not.toMatch(/server|socket|network error|sync/i);
  });
});
