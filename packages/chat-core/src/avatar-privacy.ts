// Who sees the profile picture (ADR 0057): the same choices and words on the phone and the web.
import type { AvatarPrivacy, AvatarVisibility } from '@pingdost/shared-types';

export interface AvatarVisibilityChoice {
  value: AvatarVisibility;
  label: string;
  detail: string;
}

export const AVATAR_VISIBILITY_CHOICES: readonly AvatarVisibilityChoice[] = [
  { value: 'everyone', label: 'Everyone', detail: 'Anyone who finds your account.' },
  { value: 'circle', label: 'My circle', detail: 'Only people in your circle.' },
  {
    value: 'circle_except',
    label: 'My circle except…',
    detail: 'Your circle, without the people you choose.',
  },
  {
    value: 'only',
    label: 'Only share with…',
    detail: 'Only the people you choose from your circle.',
  },
  { value: 'nobody', label: 'Only me', detail: 'No one else sees it.' },
];

/** Shown under every choice: what the others see instead. */
export const AVATAR_PRIVACY_NOTE =
  'People who cannot see your picture see your initials. People you block never see it. ' +
  'Changes apply right away, also to people who saw it before.';

/** The people list the choice uses, if any. */
export function avatarPeopleKey(visibility: AvatarVisibility): 'only' | 'except' | undefined {
  return visibility === 'only' ? 'only' : visibility === 'circle_except' ? 'except' : undefined;
}

function people(count: number): string {
  return `${count} ${count === 1 ? 'person' : 'people'}`;
}

/** One line for a settings row, e.g. "My circle except 2 people". */
export function avatarVisibilitySummary(privacy: AvatarPrivacy): string {
  switch (privacy.visibility) {
    case 'everyone':
      return 'Everyone';
    case 'circle':
      return 'My circle';
    case 'circle_except':
      return privacy.except.length === 0
        ? 'My circle'
        : `My circle except ${people(privacy.except.length)}`;
    case 'only':
      return privacy.only.length === 0 ? 'Only me' : `Only ${people(privacy.only.length)}`;
    case 'nobody':
      return 'Only me';
  }
}
