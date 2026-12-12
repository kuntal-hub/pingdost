// What the call screens say, the same on the phone and the web (ADR 0028, 0037): the status
// line, how a call ended and why it failed, the "Always use the relay" setting, and whether a
// failed call is worth trying again. Plain words: "relay", never TURN, ICE or server types.
import type { CallErrorReason, CallOutcome, CallSnapshot } from '@pingdost/call-engine';

import type { Reach, Surface } from './connection';

/** m:ss, for call lengths. */
export function callDuration(ms: number): string {
  const seconds = Math.max(0, Math.floor(ms / 1_000));
  const minutes = Math.floor(seconds / 60);
  return `${minutes}:${String(seconds % 60).padStart(2, '0')}`;
}

export const CALL_OUTCOME_TEXT: Record<CallOutcome, string> = {
  completed: 'Call ended',
  rejected: 'Call declined',
  busy: 'Busy: they’re in another call',
  no_answer: 'No answer',
  missed: 'Missed call',
  cancelled: 'Call cancelled',
  failed: 'Call failed',
  answered_elsewhere: 'Answered on another device',
  declined_elsewhere: 'Declined on another device',
};

/** Where the "Always use the relay" switch lives on each app. */
const RELAY_SETTING: Record<Surface, string> = {
  phone: 'the Calls tab',
  browser: 'Settings → Calls',
};

/** Why a call failed, in words that say what to do next. */
export function callErrorText(error: CallErrorReason, surface: Surface): string {
  switch (error) {
    case 'media_denied':
      return surface === 'phone'
        ? 'PingDost isn’t allowed to use the microphone or camera. Allow it in the phone’s settings.'
        : 'This browser isn’t letting PingDost use the microphone or camera. Allow it in the site settings (the icon next to the address).';
    case 'media_unavailable':
      return 'No microphone or camera was found, or another app is using it.';
    case 'no_devices':
      return 'This contact can’t take calls right now.';
    case 'unreachable':
      return 'Couldn’t reach this contact. Try again later.';
    case 'connection':
      return 'The connection was lost. Check your internet connection and try again.';
    case 'no_route':
      return 'The call couldn’t connect on this network (for example, when one phone is the other’s hotspot). Try again on another Wi-Fi or on mobile data.';
    case 'no_relay':
      return `“Always use the relay” is on, but the relay isn’t available right now. Turn it off in ${RELAY_SETTING[surface]}.`;
    case 'signaling':
      return 'The call couldn’t be set up. Check your internet connection and try again.';
  }
}

/**
 * The line under the contact's name. While the call reconnects it says when this device has
 * lost the internet, so people know the problem is on their side and that it waits.
 */
export function callStatusText(call: CallSnapshot, now: number, reach: Reach = 'online'): string {
  switch (call.state) {
    case 'incoming':
      return call.video ? 'Incoming video call' : 'Incoming voice call';
    case 'outgoing':
      return 'Calling…';
    case 'ringing':
      return 'Ringing…';
    case 'connecting':
      return 'Connecting…';
    case 'reconnecting':
      return reach === 'offline' ? 'You’re offline. Waiting for the internet…' : 'Reconnecting…';
    case 'connected':
      return callDuration(now - (call.connectedAt ?? now));
    case 'ended':
      return call.outcome ? CALL_OUTCOME_TEXT[call.outcome] : 'Call ended';
    default:
      return '';
  }
}

/** Errors that calling again cannot fix by itself (a setting or the other side must change). */
const STUCK: ReadonlySet<CallErrorReason> = new Set([
  'media_denied',
  'media_unavailable',
  'no_devices',
  'no_relay',
]);

/** An outgoing call that failed, went unanswered or found them busy: offer "Call again". */
export function canCallAgain(call: CallSnapshot): boolean {
  if (call.state !== 'ended' || call.direction !== 'out') return false;
  if (call.error && STUCK.has(call.error)) return false;
  return call.outcome === 'failed' || call.outcome === 'no_answer' || call.outcome === 'busy';
}

export const RELAY_SETTING_LABEL = 'Always use the relay';
export const RELAY_SETTING_DETAIL =
  'Calls go through PingDost’s relay instead of straight between the two devices. Try this if calls don’t connect on your network. The relay passes on encrypted sound and video that it can’t hear or see. If the relay isn’t available, calls fail.';

/** How the call's sound and video travel, for the small line on the call screen. */
export function callPathText(relayed: boolean, relayOnly: boolean): string {
  if (!relayed) return 'Direct connection';
  return relayOnly ? 'Through the relay (always on)' : 'Through the relay';
}
