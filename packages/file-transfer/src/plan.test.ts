import { describe, expect, it } from 'vitest';

import { planSend } from './route';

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
    ).toEqual({ route: 'direct', original: false });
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
      ).toEqual({ route: 'direct', original: true });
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
});
