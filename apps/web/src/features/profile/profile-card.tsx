// The profile picture in Settings (ADR 0057): add, change or remove it, and choose who sees it.
// The choices and words are shared with the phone (`@pingdost/chat-core` avatar-privacy).
import { ImagePlus, Trash2 } from 'lucide-react';
import { useRef, useState } from 'react';

import type { Contact } from '@/chat/contacts';
import { prefsChanged } from '@/chat/start';
import { useChat } from '@/chat/store';
import { Avatar } from '@/components/avatar';
import { Button } from '@/components/ui/button';
import { Alert, Card, CardTitle } from '@/components/ui/card';
import { MemberPicker, useCircleMembers } from '@/features/chats/new-chat';
import { api } from '@/session/session';
import {
  AVATAR_PRIVACY_NOTE,
  AVATAR_VISIBILITY_CHOICES,
  avatarPeopleKey,
} from '@pingdost/chat-core';
import {
  DEFAULT_AVATAR_PRIVACY,
  type AvatarPrivacy,
  type AvatarVisibility,
  type MeResponse,
} from '@pingdost/shared-types';

import { AvatarCropDialog } from './avatar-crop-dialog';

function sameIds(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((id) => b.includes(id));
}

function took(me: MeResponse) {
  useChat.setState({ me, privacy: me.privacy });
  prefsChanged();
}

export function ProfileCard() {
  const me = useChat((state) => state.me);
  const circle = useCircleMembers();
  const input = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  /** Shown at once; put back if the server does not take it. */
  const [shown, setShown] = useState<AvatarPrivacy | null>(null);
  const [draft, setDraft] = useState<string[] | null>(null);

  const privacy = shown ?? me?.avatarPrivacy ?? DEFAULT_AVATAR_PRIVACY;
  const listKey = avatarPeopleKey(privacy.visibility);
  const savedList = listKey ? privacy[listKey] : [];
  const ids = draft ?? savedList;
  const picked = circle.filter((person) => ids.includes(person.userId));
  const changed = listKey !== undefined && !sameIds(ids, savedList);
  const name = me?.displayName ?? (me?.username ? `@${me.username}` : 'You');

  async function upload(pictures: Parameters<typeof api.account.uploadAvatar>[0]) {
    took(await api.account.uploadAvatar(pictures));
    setFile(null);
  }

  async function remove() {
    setBusy(true);
    setError(undefined);
    try {
      took(await api.account.removeAvatar());
    } catch {
      setError('The picture could not be removed. Check your internet connection.');
    } finally {
      setBusy(false);
    }
  }

  async function savePrivacy(change: Partial<AvatarPrivacy>) {
    setBusy(true);
    setError(undefined);
    setShown({ ...privacy, ...change });
    try {
      took(await api.account.updateMe({ avatarPrivacy: change }));
      setDraft(null);
    } catch {
      setError('Could not save that. Check your internet connection.');
    } finally {
      setShown(null);
      setBusy(false);
    }
  }

  function choose(visibility: AvatarVisibility) {
    if (visibility === privacy.visibility) return;
    setDraft(null);
    void savePrivacy({ visibility });
  }

  /** Keeps people who left the circle in the list: they stay hidden if they come back. */
  function pick(people: Contact[]) {
    const inCircle = new Set(circle.map((person) => person.userId));
    setDraft([...ids.filter((id) => !inCircle.has(id)), ...people.map((p) => p.userId)]);
  }

  return (
    <Card className="flex flex-col gap-4">
      <CardTitle>Profile picture</CardTitle>
      <div className="flex flex-wrap items-center gap-4">
        <Avatar url={me?.avatarUrl} name={name} size={96} />
        <div className="flex flex-col gap-2">
          <p className="font-display text-xl font-extrabold">{name}</p>
          <div className="flex flex-wrap gap-2">
            <Button
              variant="secondary"
              disabled={!me || busy}
              onClick={() => input.current?.click()}
            >
              <ImagePlus aria-hidden size={18} />
              {me?.avatarUrl ? 'Change picture' : 'Add picture'}
            </Button>
            {me?.avatarUrl && (
              <Button variant="danger" disabled={busy} onClick={() => void remove()}>
                <Trash2 aria-hidden size={18} />
                Remove
              </Button>
            )}
          </div>
        </div>
        <input
          ref={input}
          type="file"
          accept="image/*"
          className="sr-only"
          tabIndex={-1}
          aria-hidden
          onChange={(event) => {
            setFile(event.target.files?.[0] ?? null);
            event.target.value = '';
          }}
        />
      </div>

      <fieldset className="flex flex-col gap-1" disabled={!me}>
        <legend className="mb-1 font-semibold">Who can see my picture</legend>
        {AVATAR_VISIBILITY_CHOICES.map(({ value, label, detail }) => (
          <label
            key={value}
            className="flex cursor-pointer items-center gap-3 rounded-md px-2 py-1.5 hover:bg-raised"
          >
            <input
              type="radio"
              name="avatar-visibility"
              checked={privacy.visibility === value}
              onChange={() => choose(value)}
              className="size-4 accent-[rgb(var(--pd-accent))]"
            />
            <span className="flex flex-col">
              <span className="font-semibold">{label}</span>
              <span className="text-sm text-muted">{detail}</span>
            </span>
          </label>
        ))}
      </fieldset>

      {listKey && (
        <div className="flex flex-col gap-2">
          <h3 className="font-semibold">{listKey === 'only' ? 'Share with' : 'Hide from'}</h3>
          <MemberPicker
            members={picked}
            onChange={pick}
            emptyText="Your circle is empty. Add people from New chat first."
          />
          <Button
            className="self-start"
            disabled={!changed || busy}
            onClick={() => void savePrivacy({ [listKey]: ids })}
          >
            {changed ? `Save (${picked.length})` : 'Saved'}
          </Button>
        </div>
      )}

      {error && <Alert tone="error">{error}</Alert>}
      <p className="text-sm text-muted">{AVATAR_PRIVACY_NOTE}</p>

      <AvatarCropDialog file={file} onClose={() => setFile(null)} onSave={upload} />
    </Card>
  );
}
