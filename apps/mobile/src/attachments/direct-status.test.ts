import { describe, expect, it } from 'vitest';

import type { AttachmentRow } from './repo';
import { directAutoFetch } from './rules';
import { transferStatus, type DirectLive } from './status';

const MB = 1_048_576;
const NOW = 1_800_000_000_000;

function row(patch: Partial<AttachmentRow>): AttachmentRow {
  return {
    attachmentId: 'a',
    messageId: 'm',
    conversationId: 'c',
    role: 'file',
    direction: 'down',
    state: 'pending',
    ciphertextSize: 200 * MB,
    transferred: 0,
    localPath: null,
    error: null,
    recipients: null,
    createdAt: NOW,
    updatedAt: NOW,
    via: 'direct',
    ...patch,
  };
}

const live = (patch: Partial<DirectLive> = {}): DirectLive => ({ now: NOW, ...patch });

describe('direct file bubbles (receiving)', () => {
  it('asks for a tap, then shows speed and time left', () => {
    expect(transferStatus(row({}), undefined, 200 * MB, undefined, live())).toMatchObject({
      available: false,
      text: 'Tap to download · 200.0 MB · sent directly',
      actions: ['download'],
    });
    const running = transferStatus(
      row({ state: 'transferring' }),
      50 * MB,
      200 * MB,
      undefined,
      live({ down: { state: 'transferring', bytes: 50 * MB, bytesPerSecond: 5 * MB } }),
    );
    expect(running.text).toBe('Downloading 25% · 5.0 MB/s · less than a minute left');
    expect(running.progress).toBe(0.25);
    expect(running.actions).toEqual(['pause', 'cancel']);
  });

  it('says it is connecting before the first byte', () => {
    expect(
      transferStatus(row({ state: 'transferring' }), undefined, 200 * MB, undefined, live()).text,
    ).toBe('Connecting to the sender…');
  });

  it('offers Retry where it may help, keeping what arrived', () => {
    const noRoute = transferStatus(
      row({ state: 'failed', error: 'no_route', transferred: 20 * MB }),
      undefined,
      200 * MB,
      undefined,
      live(),
    );
    expect(noRoute.text).toBe("Couldn't connect directly");
    expect(noRoute.actions).toEqual(['retry', 'cancel']);
    expect(noRoute.progress).toBeCloseTo(0.1);
    const stopped = transferStatus(
      row({ state: 'failed', error: 'stopped' }),
      undefined,
      200 * MB,
      undefined,
      live(),
    );
    expect(stopped).toMatchObject({ text: 'The sender stopped sharing this file', actions: [] });
  });

  it('saves big received files to Downloads instead of opening them', () => {
    expect(
      transferStatus(row({ state: 'done' }), undefined, 200 * MB, undefined, live()),
    ).toMatchObject({ available: true, actions: ['save'] });
    expect(
      transferStatus(
        row({ state: 'done', ciphertextSize: 5 * MB }),
        undefined,
        5 * MB,
        undefined,
        live(),
      ),
    ).toMatchObject({ available: true, actions: [] });
  });
});

describe('direct file bubbles (sending)', () => {
  const sent = row({ direction: 'up', state: 'done' });
  const offer = { allowed: 2, done: 0, stopped: false, expiresAt: NOW + 1_000 };

  it('waits, then counts devices that have it', () => {
    expect(transferStatus(sent, undefined, 200 * MB, undefined, live({ offer }))).toMatchObject({
      available: false,
      text: 'Waiting to be downloaded · keep PingDost open',
      actions: ['stop_sharing'],
    });
    expect(
      transferStatus(sent, undefined, 200 * MB, undefined, live({ offer: { ...offer, done: 2 } })),
    ).toMatchObject({ text: 'Downloaded by everyone', actions: [] });
  });

  it('shows pulls running now', () => {
    const status = transferStatus(
      sent,
      undefined,
      200 * MB,
      undefined,
      live({ offer, up: { count: 1, bytes: 100 * MB, total: 200 * MB, bytesPerSecond: 2 * MB } }),
    );
    expect(status.text).toBe('Sending 50% · 2.0 MB/s');
    expect(status.progress).toBe(0.5);
  });

  it('ends when stopped, expired or the original went away', () => {
    expect(
      transferStatus(sent, undefined, 1, undefined, live({ offer: { ...offer, stopped: true } }))
        .text,
    ).toBe('Sharing stopped · Downloaded by 0 of 2 devices');
    expect(
      transferStatus(sent, undefined, 1, undefined, live({ offer: { ...offer, expiresAt: NOW } }))
        .text,
    ).toBe('Sharing ended · Downloaded by 0 of 2 devices');
    expect(
      transferStatus(sent, undefined, 1, undefined, live({ offer, fileChanged: true })).actions,
    ).toEqual([]);
  });

  it('opens small sent files from the vault copy', () => {
    expect(
      transferStatus({ ...sent, localPath: 'a' }, undefined, 1, undefined, live({ offer }))
        .available,
    ).toBe(true);
  });
});

describe('directAutoFetch', () => {
  it('takes previews and small files by the setting, never 100 MB and up', () => {
    expect(directAutoFetch('thumbnail', 200 * MB, 'never', 'cellular')).toBe(true);
    expect(directAutoFetch('file', 5 * MB, 'wifi', 'wifi')).toBe(true);
    expect(directAutoFetch('file', 5 * MB, 'wifi', 'cellular')).toBe(false);
    expect(directAutoFetch('file', 100 * MB, 'always', 'wifi')).toBe(false);
    expect(directAutoFetch('file', 5 * MB, 'always', 'offline')).toBe(false);
  });
});
