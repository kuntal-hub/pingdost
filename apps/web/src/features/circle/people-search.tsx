// Finding people on the web (Phase 38, ADR 0042; scopes CHANGES 2026-12-13), shared by New chat,
// the group member picker and the Circle page. Circle members match in this browser as the user
// types (nothing leaves it); everyone else comes from PingDost's people search after a pause.
import { Check, UserPlus } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router';

import { rememberContact, type Contact } from '@/chat/contacts';
import { prefsChanged } from '@/chat/start';
import { circleStateOf, useChat, useChatClient, type CircleState } from '@/chat/store';
import { Avatar } from '@/components/avatar';
import { Button } from '@/components/ui/button';
import { Alert } from '@/components/ui/card';
import { api } from '@/session/session';
import {
  matchesPerson,
  personName,
  scopeNeedsServer,
  scopeResults,
  type SearchScope,
} from '@pingdost/chat-core';

import { circleError } from './circle-action';

const DEBOUNCE_MS = 300;

export interface Found extends Contact {
  circle: CircleState;
}

/** Circle members as contacts. */
export function useCircleMembers(): Contact[] {
  const circle = useChat((state) => state.circle);
  return useMemo(
    () =>
      (circle?.members ?? []).map((m) => ({
        userId: m.userId,
        username: m.username ?? '',
        displayName: m.displayName,
        avatarUrl: m.avatarUrl,
      })),
    [circle],
  );
}

/** The server's search after a pause in typing; an older answer never replaces a newer one. */
export function useServerSearch(query: string, enabled: (q: string) => boolean) {
  const [results, setResults] = useState<Found[]>([]);
  const [searching, setSearching] = useState(false);
  const [error, setError] = useState<string>();
  const latest = useRef(0);
  useEffect(() => {
    setError(undefined);
    if (!enabled(query)) {
      setResults([]);
      setSearching(false);
      return;
    }
    const ticket = ++latest.current;
    const controller = new AbortController();
    setSearching(true);
    const timer = setTimeout(() => {
      api.account
        .searchUsers(query.trim(), controller.signal)
        .then((found) => {
          if (ticket === latest.current) setResults(found);
        })
        .catch((caught: unknown) => {
          if (ticket !== latest.current || controller.signal.aborted) return;
          setError(
            (caught as { code?: string }).code === 'RATE_LIMITED'
              ? 'Too many searches for now. Wait a moment.'
              : 'The search did not work. Check your internet connection.',
          );
        })
        .finally(() => {
          if (ticket === latest.current) setSearching(false);
        });
    }, DEBOUNCE_MS);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [query, enabled]);
  return { results, searching, error };
}

/** People matching `query` in `scope`: circle members first, then the server's results. */
export function usePeopleSearch(
  query: string,
  scope: SearchScope,
): { results: Found[]; searching: boolean; error: string | undefined } {
  const members = useCircleMembers();
  const circle = useChat((state) => state.circle);
  const enabled = useMemo(() => (q: string) => scopeNeedsServer(scope, q), [scope]);
  const { results: remote, searching, error } = useServerSearch(query, enabled);
  const local = useMemo<Found[]>(
    () =>
      query.trim() === '' || scope === 'others'
        ? []
        : members
            .filter((member) => matchesPerson(member, query))
            .map((member) => ({ ...member, circle: 'member' as const })),
    [members, query, scope],
  );
  // This browser's lists are newer than the server's answer.
  const fresh = remote.map((person) => ({
    ...person,
    circle: circleStateOf(circle, person.userId) ?? person.circle,
  }));
  return { results: scopeResults(scope, local, fresh), searching, error };
}

export function PersonResultRow({ person }: { person: Found }) {
  const navigate = useNavigate();
  const client = useChatClient();
  const local = useChat((state) => circleStateOf(state.circle, person.userId));
  const state = local ?? person.circle;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const name = personName(person);

  function run(change: () => Promise<unknown>) {
    setBusy(true);
    setError(undefined);
    change()
      .then(() => prefsChanged())
      .catch((caught: unknown) => setError(circleError(caught)))
      .finally(() => setBusy(false));
  }

  async function message() {
    if (!client) return;
    rememberContact(person);
    const conversation = await client.openDirectConversation(person.userId);
    void navigate(`/chat/${conversation.conversationId}`);
  }

  return (
    <li className="flex flex-col gap-1 py-2">
      <div className="flex items-center gap-3">
        <Avatar url={person.avatarUrl} name={name} size={40} />
        <span className="min-w-0 flex-1">
          <span className="block truncate font-semibold">{name}</span>
          {person.displayName && person.username && (
            <span className="block truncate text-sm text-muted">@{person.username}</span>
          )}
        </span>
        {state === 'member' ? (
          <Button disabled={!client} onClick={() => void message()}>
            Message
          </Button>
        ) : state === 'incoming' ? (
          <Button disabled={busy} onClick={() => run(() => api.circles.accept(person.userId))}>
            <Check aria-hidden size={18} />
            Accept
          </Button>
        ) : state === 'requested' ? (
          <Button
            variant="ghost"
            disabled={busy}
            title="Withdraw the request"
            onClick={() => run(() => api.circles.withdraw(person.userId))}
          >
            Requested
          </Button>
        ) : (
          <Button
            variant="secondary"
            disabled={busy}
            aria-label={`Add ${name} to your circle`}
            onClick={() => run(() => api.circles.request(person.userId))}
          >
            <UserPlus aria-hidden size={18} />
            Add
          </Button>
        )}
      </div>
      {error && <Alert tone="error">{error}</Alert>}
    </li>
  );
}
