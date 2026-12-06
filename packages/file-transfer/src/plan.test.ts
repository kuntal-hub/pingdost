import { describe, expect, it } from 'vitest';

import { offerSendNearby, planSend } from './route';

// Shared by the phone and the web (ADR 0056 §9); the web never has the mesh.

const MB = 1_048_576;
const bob = (n = 1) => Array.from({ length: n }, (_, i) => ({ userId: 'bob', deviceId: `b${i}` }));
const mine = [{ userId: 'me', deviceId: 'my-web' }];

describe('planSend', () => {
  const online = () => true;
  const offline = () => false;

  it('sends small files over the mesh when that is the only way', () => {
    expect(
      planSend({ size: 5 * MB, mesh: true, recipients: null, selfUserId: 'me', online }),
    ).toEqual({ route: 'mesh' });
  });

  it('pulls small files directly from the vault copy when everyone is online', () => {
    expect(
      planSend({
        size: 5 * MB,
        mesh: false,
        recipients: [...bob(), ...mine],
        selfUserId: 'me',
        online,
      }),
    ).toEqual({ route: 'direct', original: false, wifi: [] });
  });

  it('stages small files when someone is offline or presence is unknown', () => {
    expect(
      planSend({ size: 5 * MB, mesh: false, recipients: bob(), selfUserId: 'me', online: offline }),
    ).toEqual({ route: 'staged' });
    expect(
      planSend({ size: 5 * MB, mesh: false, recipients: null, selfUserId: 'me', online }),
    ).toEqual({ route: 'staged' });
    // Only this user's own devices: nobody else to be online.
    expect(
      planSend({ size: 5 * MB, mesh: false, recipients: mine, selfUserId: 'me', online }),
    ).toEqual({ route: 'staged' });
  });

  it('always sends 100 MB and up directly, from the original, never over the mesh', () => {
    for (const mesh of [false, true]) {
      expect(
        planSend({ size: 100 * MB, mesh, recipients: bob(2), selfUserId: 'me', online: offline }),
      ).toEqual({ route: 'direct', original: true, wifi: [] });
    }
  });

  it('refuses big files with no Internet or too many devices', () => {
    expect(
      planSend({ size: 200 * MB, mesh: false, recipients: null, selfUserId: 'me', online }),
    ).toEqual({ route: 'refused', reason: 'offline' });
    expect(
      planSend({ size: 200 * MB, mesh: false, recipients: bob(17), selfUserId: 'me', online }),
    ).toEqual({ route: 'refused', reason: 'too_many_devices' });
  });

  const phone = { userId: 'bob', deviceId: 'b0' };

  it('sends over Wi-Fi Direct with no Internet when a phone is in range, before the mesh', () => {
    for (const size of [5 * MB, 1_024 * MB]) {
      expect(
        planSend({ size, mesh: true, recipients: null, selfUserId: 'me', online, wifi: [phone] }),
      ).toEqual({ route: 'direct', original: size >= 100 * MB, wifi: [phone] });
    }
    // Wi-Fi Direct not possible (Android < 10, no hardware): the mesh, else nothing.
    expect(
      planSend({ size: 5 * MB, mesh: true, recipients: null, selfUserId: 'me', online, wifi: [] }),
    ).toEqual({ route: 'mesh' });
    expect(
      planSend({ size: 200 * MB, mesh: false, recipients: null, selfUserId: 'me', online }),
    ).toEqual({ route: 'refused', reason: 'offline' });
  });

  it('with the Internet, offers Wi-Fi Direct only when the user chose Send nearby', () => {
    const recipients = [...bob(2), { userId: 'carol', deviceId: 'c0' }];
    const base = { mesh: false, recipients, selfUserId: 'me', online: offline, wifi: [phone] };
    expect(planSend({ ...base, size: 5 * MB })).toEqual({ route: 'staged' });
    // Group: Bob's phone in range pulls nearby; Carol and Bob's other device over the Internet.
    expect(planSend({ ...base, size: 5 * MB, preferNearby: true })).toEqual({
      route: 'direct',
      original: false,
      wifi: [phone],
    });
    // A phone in range that is not a recipient gets nothing.
    expect(
      planSend({
        ...base,
        size: 5 * MB,
        preferNearby: true,
        wifi: [{ userId: 'x', deviceId: 'x0' }],
      }),
    ).toEqual({ route: 'staged' });
    expect(offerSendNearby({ online: true, wifi: [phone] })).toBe(true);
    expect(offerSendNearby({ online: false, wifi: [phone] })).toBe(false);
    expect(offerSendNearby({ online: true, wifi: [] })).toBe(false);
  });
});
