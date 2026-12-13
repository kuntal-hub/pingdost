// Circle settings on the web (CHANGES 2026-12-13), from the gear on the Circle page: whether
// circle changes notify this browser, whether people can find this user by name or email (the
// same account switches as in Settings), and who sees the profile picture (set in Settings).
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Link } from 'react-router';

import { useChat } from '@/chat/store';
import { Alert, Card, CardTitle } from '@/components/ui/card';
import { Toggle } from '@/components/ui/input';
import { pushState, type PushState } from '@/push/push';
import { PRIVACY, savePrivacy } from '@/shell/privacy-toggle';
import { readCircleNotify, writeCircleNotify } from '@/sw/circle-pref';
import { avatarVisibilitySummary } from '@pingdost/chat-core';

const FIND_ME = PRIVACY.filter(({ key }) => key === 'findByName' || key === 'findByEmail');

export function CircleSettingsPage() {
  const privacy = useChat((state) => state.privacy);
  const avatarPrivacy = useChat((state) => state.me?.avatarPrivacy);
  const [push, setPush] = useState<PushState>();
  const [notify, setNotify] = useState<boolean>();
  const [error, setError] = useState<string>();

  useEffect(() => {
    void pushState().then(setPush, () => setPush('unsupported'));
    void readCircleNotify().then(setNotify);
  }, []);

  return (
    <div className="mx-auto flex max-w-2xl flex-col gap-4 p-6">
      <Link
        to="/circle"
        className="pd-press flex w-fit items-center gap-1 rounded-full py-1 pr-3 font-bold text-accent"
      >
        <ChevronLeft aria-hidden size={20} />
        Circle
      </Link>
      <h1 className="font-display text-4xl font-extrabold">Circle settings</h1>

      {push !== undefined && push !== 'unsupported' && (
        <Card className="flex flex-col">
          <CardTitle className="mb-2">Notifications</CardTitle>
          <Toggle
            label="Circle notifications"
            description="New and accepted requests while PingDost isn't open in a tab."
            checked={notify ?? true}
            disabled={notify === undefined}
            onChange={(value) => {
              setNotify(value);
              void writeCircleNotify(value).catch(() => setNotify(!value));
            }}
          />
          {push !== 'on' && (
            <p className="text-sm text-muted">
              Notifications are off for this browser. Turn them on in Settings.
            </p>
          )}
        </Card>
      )}

      <Card className="flex flex-col">
        <CardTitle className="mb-2">Finding you</CardTitle>
        {FIND_ME.map(({ key, label, description }) => (
          <Toggle
            key={key}
            label={label}
            description={description}
            checked={privacy?.[key] ?? false}
            disabled={!privacy}
            onChange={(value) => {
              setError(undefined);
              void savePrivacy(key, value).then(setError);
            }}
          />
        ))}
        <Link
          to="/settings"
          className="pd-press flex min-h-14 items-center gap-4 rounded-xl py-2 hover:bg-raised"
        >
          <span className="flex-1">
            <span className="block font-semibold">Profile picture</span>
            <span className="block text-sm text-muted">
              {avatarPrivacy ? avatarVisibilitySummary(avatarPrivacy) : 'Everyone'} · change it in
              Settings
            </span>
          </span>
          <ChevronRight aria-hidden size={20} />
        </Link>
        {error && <Alert tone="error">{error}</Alert>}
      </Card>

      <p className="text-sm text-muted">
        Only people in your circle can message you, call you or add you to a group. PingDost’s
        server keeps the list of who is in whose circle until either of you removes the other or
        deletes the account. Activity is kept only in this browser, for 30 days.
      </p>
    </div>
  );
}
