import { describe, expect, it } from 'vitest';

import type { CallSnapshot } from '@pingdost/call-engine';

import {
  CALL_OUTCOME_TEXT,
  callDuration,
  callErrorText,
  callPathText,
  callStatusText,
  canCallAgain,
} from './calls';

function call(overrides: Partial<CallSnapshot> = {}): CallSnapshot {
  return {
    callId: 'c1',
    peerUserId: 'u2',
    peerDeviceId: null,
    direction: 'out',
    video: false,
    state: 'connected',
    outcome: null,
    error: null,
    startedAt: 0,
    answeredAt: null,
    connectedAt: null,
    endedAt: null,
    muted: false,
    cameraOff: false,
    remoteMuted: false,
    remoteCameraOff: false,
    relayOnly: false,
    videoRequest: null,
    videoDeclinedAt: null,
    screenSharing: false,
    remoteScreenSharing: false,
    canVideo: true,
    ...overrides,
  };
}

describe('call wording', () => {
  it('formats lengths as m:ss', () => {
    expect(callDuration(0)).toBe('0:00');
    expect(callDuration(65_400)).toBe('1:05');
    expect(callDuration(-5)).toBe('0:00');
  });

  it('says when a reconnect waits for this device’s internet', () => {
    const reconnecting = call({ state: 'reconnecting' });
    expect(callStatusText(reconnecting, 0)).toBe('Reconnecting…');
    expect(callStatusText(reconnecting, 0, 'connecting')).toBe('Reconnecting…');
    expect(callStatusText(reconnecting, 0, 'offline')).toBe(
      'You’re offline. Waiting for the internet…',
    );
    expect(callStatusText(call({ connectedAt: 1_000 }), 66_000)).toBe('1:05');
    expect(callStatusText(call({ state: 'ended', outcome: 'busy' }), 0)).toBe(
      CALL_OUTCOME_TEXT.busy,
    );
    expect(callStatusText(call({ state: 'incoming', video: true }), 0)).toBe('Incoming video call');
  });

  it('names the right place for the relay setting and avoids technical words', () => {
    expect(callErrorText('no_relay', 'phone')).toContain('the Calls tab');
    expect(callErrorText('no_relay', 'browser')).toContain('Settings → Calls');
    const reasons = [
      'media_denied',
      'media_unavailable',
      'no_devices',
      'unreachable',
      'connection',
      'no_route',
      'no_relay',
      'signaling',
    ] as const;
    for (const surface of ['phone', 'browser'] as const) {
      for (const reason of reasons) {
        expect(callErrorText(reason, surface)).not.toMatch(/TURN|ICE|server|signal/);
      }
    }
    expect(callPathText(false, false)).toBe('Direct connection');
    expect(callPathText(true, true)).toBe('Through the relay (always on)');
  });

  it('offers Call again only for outgoing calls that a retry may fix', () => {
    const ended = (overrides: Partial<CallSnapshot>) => call({ state: 'ended', ...overrides });
    expect(canCallAgain(ended({ outcome: 'failed', error: 'connection' }))).toBe(true);
    expect(canCallAgain(ended({ outcome: 'failed', error: 'no_route' }))).toBe(true);
    expect(canCallAgain(ended({ outcome: 'no_answer' }))).toBe(true);
    expect(canCallAgain(ended({ outcome: 'busy' }))).toBe(true);
    // A setting or the other side has to change first.
    expect(canCallAgain(ended({ outcome: 'failed', error: 'media_denied' }))).toBe(false);
    expect(canCallAgain(ended({ outcome: 'failed', error: 'no_relay' }))).toBe(false);
    expect(canCallAgain(ended({ outcome: 'failed', error: 'no_devices' }))).toBe(false);
    // Nothing to retry.
    expect(canCallAgain(ended({ outcome: 'completed' }))).toBe(false);
    expect(canCallAgain(ended({ outcome: 'rejected' }))).toBe(false);
    expect(canCallAgain(ended({ outcome: 'failed', direction: 'in' }))).toBe(false);
    expect(canCallAgain(call({ state: 'reconnecting' }))).toBe(false);
  });
});
