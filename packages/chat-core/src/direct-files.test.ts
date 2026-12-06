import { describe, expect, it } from 'vitest';

import {
  directDownStatus,
  directFailureOf,
  directRefusalText,
  directRetryable,
  directUpStatus,
  timeLeft,
} from './direct-files';

const MB = 1_048_576;

describe('directFailureOf', () => {
  it('maps transfer errors to what the user is told', () => {
    expect(directFailureOf({ code: 'source_offline' })).toBe('source_offline');
    expect(directFailureOf({ code: 'refused', reason: 'not_found' })).toBe('stopped');
    expect(directFailureOf({ code: 'refused', reason: 'too_big_for_relay' })).toBe('no_route');
    expect(directFailureOf({ code: 'refused', reason: 'busy' })).toBe('lost');
    expect(directFailureOf({ code: 'refused', reason: 'file_changed' })).toBe('file_changed');
    expect(directFailureOf({ code: 'cancelled' })).toBe('error');
    expect(directFailureOf(undefined)).toBe('error');
  });

  it('offers Retry only where it may help', () => {
    expect(directRetryable('no_route')).toBe(true);
    expect(directRetryable('source_offline')).toBe(true);
    expect(directRetryable('stopped')).toBe(false);
    expect(directRetryable('file_changed')).toBe(false);
  });
});

describe('timeLeft', () => {
  it('rounds to minutes and hours', () => {
    expect(timeLeft(10 * MB, 0)).toBe('');
    expect(timeLeft(10 * MB, MB)).toBe('Less than a minute left');
    expect(timeLeft(600 * MB, MB)).toBe('About 10 min left');
    expect(timeLeft(5400 * MB, MB)).toBe('About 1 h 30 min left');
    expect(timeLeft(7200 * MB, MB)).toBe('About 2 h left');
  });
});

describe('directDownStatus', () => {
  const base = { bytes: 0, total: 100 * MB, bytesPerSecond: 0, size: 100 * MB };
  it('words every state', () => {
    expect(directDownStatus({ ...base, state: 'waiting', bytes: 50 * MB }).text).toBe(
      'Reconnecting… 50% so far',
    );
    expect(directDownStatus({ ...base, state: 'paused', bytes: 50 * MB })).toMatchObject({
      text: 'Paused at 50%',
      progress: 0.5,
      actions: ['resume', 'cancel'],
    });
    expect(directDownStatus({ ...base, state: 'failed', failure: 'source_offline' })).toMatchObject(
      {
        actions: ['retry'],
      },
    );
    expect(directDownStatus({ ...base, state: 'failed', failure: 'no_space' }).text).toBe(
      'Not enough space: 100.0 MB needed',
    );
    expect(directDownStatus({ ...base, state: 'done' })).toEqual({
      text: '',
      progress: undefined,
      actions: [],
    });
  });
});

describe('directUpStatus', () => {
  const base = {
    allowed: 3,
    done: 1,
    stopped: false,
    expired: false,
    fileChanged: false,
    active: undefined,
  };
  it('counts devices and asks to keep the app open', () => {
    expect(directUpStatus(base).text).toBe(
      'Downloaded by 1 of 3 devices · keep PingDost open until everyone has it',
    );
    expect(directUpStatus({ ...base, allowed: 1, done: 1 }).text).toBe('Downloaded');
    expect(
      directUpStatus({ ...base, active: { count: 2, bytes: 10, total: 40, bytesPerSecond: 0 } })
        .text,
    ).toBe('Sending 25% · to 2 devices');
  });

  it('names Wi-Fi Direct on both sides while a nearby pull runs (Phase 52)', () => {
    const active = {
      count: 1,
      bytes: 10,
      total: 40,
      bytesPerSecond: 0,
      route: 'wifi_direct' as const,
    };
    expect(directUpStatus({ ...base, active }).text).toBe('Nearby · Wi-Fi Direct · Sending 25%');
    expect(
      directDownStatus({
        state: 'transferring',
        bytes: 50 * MB,
        total: 100 * MB,
        bytesPerSecond: 0,
        size: 100 * MB,
        route: 'wifi_direct',
      }).text,
    ).toBe('Nearby · Wi-Fi Direct · Downloading 50%');
  });

  it('words the browser: keep the tab open, allow access again, the computer', () => {
    const web = { ...base, device: 'browser' as const };
    expect(directUpStatus(web).text).toBe(
      'Downloaded by 1 of 3 devices · keep this tab open until everyone has it',
    );
    expect(directUpStatus({ ...web, needsAccess: true })).toMatchObject({
      text: 'Allow access to the file again to keep sharing it',
      actions: ['allow_access', 'stop_sharing'],
    });
    expect(directUpStatus({ ...web, fileChanged: true }).text).toContain('on this computer');
    expect(directUpStatus({ ...base, fileChanged: true }).text).toContain('on this phone');
  });
});

describe('directRefusalText', () => {
  it('explains each refusal', () => {
    expect(directRefusalText('too_many_devices')).toMatch(/16 devices/);
    expect(directRefusalText('offline')).toMatch(/Connect to the Internet/);
    expect(directRefusalText('too_big')).toMatch(/too big/);
  });

  it('never offers Retry where the browser cannot store the file', () => {
    expect(directRetryable('unsupported')).toBe(false);
    expect(
      directDownStatus({
        state: 'failed',
        failure: 'unsupported',
        bytes: 0,
        total: 200 * MB,
        bytesPerSecond: 0,
        size: 200 * MB,
      }),
    ).toMatchObject({ actions: [] });
  });
});
