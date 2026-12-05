import { describe, expect, it } from 'vitest';

import { DIRECT_FILE_MAX_BYTES } from '@pingdost/attachments';

import {
  chooseRoute,
  DIRECT_MAX_RECIPIENT_DEVICES,
  DIRECT_ONLY_BYTES,
  iceServersFor,
  relayAllowed,
} from './route';

describe('chooseRoute (ADR 0056 §1)', () => {
  const MB = 1_048_576;

  it('sends small files direct only when every other device is online', () => {
    expect(chooseRoute({ size: 5 * MB, recipientDevices: 2, othersOnline: true })).toEqual({
      route: 'direct',
    });
    expect(chooseRoute({ size: 5 * MB, recipientDevices: 2, othersOnline: false })).toEqual({
      route: 'staged',
    });
    // A note to self (no other people's devices) is staged as before.
    expect(chooseRoute({ size: 5 * MB, recipientDevices: 0, othersOnline: true })).toEqual({
      route: 'staged',
    });
    // A big group falls back to the server copy.
    expect(
      chooseRoute({
        size: 5 * MB,
        recipientDevices: DIRECT_MAX_RECIPIENT_DEVICES + 1,
        othersOnline: true,
      }),
    ).toEqual({ route: 'staged' });
  });

  it('always sends 100 MB and more direct, up to the device and size caps', () => {
    expect(
      chooseRoute({ size: DIRECT_ONLY_BYTES, recipientDevices: 1, othersOnline: false }),
    ).toEqual({
      route: 'direct',
    });
    expect(
      chooseRoute({
        size: DIRECT_ONLY_BYTES,
        recipientDevices: DIRECT_MAX_RECIPIENT_DEVICES + 1,
        othersOnline: true,
      }),
    ).toEqual({ route: 'refused', reason: 'too_many_devices' });
    expect(
      chooseRoute({ size: DIRECT_FILE_MAX_BYTES + 1, recipientDevices: 1, othersOnline: true }),
    ).toEqual({
      route: 'refused',
      reason: 'too_big',
    });
  });
});

describe('relay rule', () => {
  const servers = [
    { urls: ['stun:stun.example:3478', 'turn:turn.example:3478'], username: 'u', credential: 'c' },
    { urls: 'turns:turn.example:5349', username: 'u', credential: 'c' },
  ];

  it('keeps TURN under 100 MB and strips it (and its credentials) above', () => {
    expect(relayAllowed(DIRECT_ONLY_BYTES - 1)).toBe(true);
    expect(relayAllowed(DIRECT_ONLY_BYTES)).toBe(false);
    expect(iceServersFor(servers, 10)).toEqual(servers);
    expect(iceServersFor(servers, DIRECT_ONLY_BYTES)).toEqual([
      { urls: ['stun:stun.example:3478'] },
    ]);
  });
});
