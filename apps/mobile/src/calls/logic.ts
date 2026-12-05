// Pure call helpers for the phone app (ADR 0029), kept apart from React Native so they run
// in unit tests: which call actions a chat offers, how a push is classified, what the screen
// and the missed-call notification say, and when the proximity sensor turns the screen off.
import type { CallOutcome, CallSnapshot } from '@pingdost/call-engine';
import type { ConversationRecord } from '@pingdost/message-engine';

import type { AudioRoute } from '../../modules/pingdost-calls/src';

export type CallKind = 'voice' | 'video';

/**
 * The call buttons of a chat. Group chats have none (REQ §19.5, §8.2): only direct chats with a
 * contact who is not blocked, and nothing while a call is live.
 */
export function callActionsFor(
  conversation: Pick<ConversationRecord, 'kind'> | undefined,
  options: { blocked: boolean; inCircle?: boolean | undefined },
): CallKind[] {
  // Calls only within the circle (Phase 37); unknown before the lists load.
  if (conversation?.kind !== 'direct' || options.blocked || options.inCircle === false) return [];
  return ['voice', 'video'];
}

/**
 * The kind of a push (`{"t":"wake"}`, `{"t":"call"}`, `{"t":"circle"}` or `{"t":"file"}`),
 * however the platform hands it over. Anything else is a wake.
 */
export type PushKind = 'wake' | 'call' | 'circle' | 'file';

const isKind = (t: unknown): t is Exclude<PushKind, 'wake'> =>
  t === 'call' || t === 'circle' || t === 'file';

export function pushKind(data: unknown, depth = 0): PushKind {
  if (!data || typeof data !== 'object') return 'wake';
  const record = data as Record<string, unknown>;
  if (isKind(record.t)) return record.t;
  if (typeof record.dataString === 'string') {
    try {
      const t = (JSON.parse(record.dataString) as { t?: unknown }).t;
      if (isKind(t)) return t;
    } catch {
      // Not JSON: a wake.
    }
  }
  // expo-notifications nests the FCM data under `data` on some paths.
  return depth < 2 ? pushKind(record.data, depth + 1) : 'wake';
}

export function duration(ms: number): string {
  const seconds = Math.max(0, Math.floor(ms / 1_000));
  const minutes = Math.floor(seconds / 60);
  return `${minutes}:${String(seconds % 60).padStart(2, '0')}`;
}

/** The line under the contact's name on the call screen. */
export function callStatus(call: CallSnapshot, now: number): string {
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
      return 'Reconnecting…';
    case 'connected':
      return duration(now - (call.connectedAt ?? now));
    case 'ended':
      return call.outcome ? OUTCOME_TEXT[call.outcome] : 'Call ended';
    default:
      return '';
  }
}

export const OUTCOME_TEXT: Record<CallOutcome, string> = {
  completed: 'Call ended',
  rejected: 'Call declined',
  busy: 'Busy: in another call',
  no_answer: 'No answer',
  missed: 'Missed call',
  cancelled: 'Call cancelled',
  failed: 'Call failed',
  answered_elsewhere: 'Answered on another device',
  declined_elsewhere: 'Declined on another device',
};

export const ERROR_TEXT: Record<NonNullable<CallSnapshot['error']>, string> = {
  media_denied: 'PingDost may not use the microphone or camera. Allow it in the phone’s settings.',
  media_unavailable: 'The microphone or camera is not available.',
  no_devices: 'This contact has no device that can take calls.',
  unreachable: 'Could not reach this contact.',
  connection: 'The connection could not be made or was lost.',
  no_route:
    'The two devices could not reach each other directly, and no relay server is set up to connect them (for example, when one phone is the other’s hotspot).',
  no_relay: 'Force relay is on, but no relay server is set up. Turn it off in the Calls tab.',
  signaling: 'The call could not be set up. Check your connection.',
};

/** The missed-call notification: the name only when previews show senders. */
export function missedCallContent(
  call: Pick<CallSnapshot, 'video'>,
  name: string | undefined,
): { title: string; body: string } {
  const kind = call.video ? 'video call' : 'voice call';
  return name
    ? { title: 'Missed call', body: `Missed ${kind} from ${name}` }
    : { title: 'PingDost', body: `Missed ${kind}` };
}

/** Screen off at the ear: a voice call that plays on the earpiece, with no screen to watch. */
export function wantsProximity(call: CallSnapshot | null, route: AudioRoute | null): boolean {
  if (!call || call.video || call.screenSharing || call.remoteScreenSharing) return false;
  const live = ['outgoing', 'ringing', 'connecting', 'connected', 'reconnecting'].includes(
    call.state,
  );
  return live && route === 'earpiece';
}

/** Answered and not over: in-call changes apply (ADR 0037). */
export function inCall(call: CallSnapshot | null): call is CallSnapshot {
  return call !== null && ['connecting', 'connected', 'reconnecting'].includes(call.state);
}

/** The other side's picture is worth showing: their camera in a video call, or their screen. */
export function showsRemoteVideo(call: CallSnapshot | null): boolean {
  if (!call) return false;
  return call.remoteScreenSharing || (call.video && !call.remoteCameraOff);
}

/**
 * Picture-in-picture when the user leaves the app: in a video call, or while the other side
 * shares their screen. A voice call keeps its notification instead.
 */
export function wantsPip(call: CallSnapshot | null): boolean {
  return inCall(call) && showsRemoteVideo(call);
}

/**
 * The camera pauses while nobody can see the app (another app, the lock screen, no
 * picture-in-picture): a phone in a pocket should not keep filming. It comes back on return.
 */
export function shouldPauseCamera(
  call: CallSnapshot | null,
  appActive: boolean,
  inPip: boolean,
): boolean {
  return inCall(call) && call.video && !call.cameraOff && !appActive && !inPip;
}

/**
 * The speaker after a switch: video moves the sound from the earpiece to the speaker, voice
 * moves it back. A headset or Bluetooth stays as it is. Null: no change.
 */
export function routeAfterSwitch(
  video: boolean,
  routes: { available: AudioRoute[]; current: AudioRoute | null } | null,
): AudioRoute | null {
  if (!routes) return null;
  if (video && routes.current === 'earpiece' && routes.available.includes('speaker')) {
    return 'speaker';
  }
  if (!video && routes.current === 'speaker' && routes.available.includes('earpiece')) {
    return 'earpiece';
  }
  return null;
}

/**
 * What the user may choose to share on this Android version: one app needs Android 14
 * (API 34), where the system dialog picks the app; before that only the whole screen.
 */
export function screenShareChoices(apiLevel: number): ('app' | 'screen')[] {
  return apiLevel >= 34 ? ['app', 'screen'] : ['screen'];
}
