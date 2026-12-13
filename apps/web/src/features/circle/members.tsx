// The Circle page's Members on the web (CHANGES 2026-12-13): everyone in the circle, filtered and
// sorted in this browser. Each row messages them; its ⋯ menu opens their profile, calls, removes
// or blocks (both asked first).
import { Ban, MoreVertical, Phone, UserPlus, UserRound, Users, X } from 'lucide-react';
import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router';

import { rememberContact } from '@/chat/contacts';
import { useChat, useChatClient } from '@/chat/store';
import { Button } from '@/components/ui/button';
import { Alert, Card } from '@/components/ui/card';
import { Chip, EmptyState } from '@/components/ui/controls';
import { Dialog, Menu } from '@/components/ui/menu';
import { dial } from '@/features/calls/runtime';
import { api } from '@/session/session';
import {
  CIRCLE_FILTERS,
  CIRCLE_SORTS,
  filterCircleMembers,
  personName,
  sortCircleMembers,
  type CircleFilter,
  type CircleSort,
} from '@pingdost/chat-core';
import type { CircleMember } from '@pingdost/shared-types';

import { useCircleChange } from './circle-action';
import { useMemberFacts } from './member-facts';
import { PersonRow } from './person-row';

type Confirm = { kind: 'remove' | 'block'; person: CircleMember };

export function MembersSection({ onInvite }: { onInvite: () => void }) {
  const navigate = useNavigate();
  const client = useChatClient();
  const circle = useChat((state) => state.circle);
  const members = useMemo(() => circle?.members ?? [], [circle]);
  const facts = useMemberFacts();
  const { busy, error, run } = useCircleChange();
  const [now] = useState(Date.now);
  const [filter, setFilter] = useState<CircleFilter>('all');
  const [sort, setSort] = useState<CircleSort>('name');
  const [confirm, setConfirm] = useState<Confirm>();

  const counts = useMemo(
    () =>
      new Map(
        CIRCLE_FILTERS.map(({ id }) => [id, filterCircleMembers(members, id, facts, now).length]),
      ),
    [members, facts, now],
  );
  const shown = useMemo(
    () => sortCircleMembers(filterCircleMembers(members, filter, facts, now), sort, facts),
    [members, filter, sort, facts, now],
  );

  async function message(person: CircleMember) {
    if (!client) return;
    rememberContact({
      userId: person.userId,
      username: person.username ?? '',
      displayName: person.displayName,
      avatarUrl: person.avatarUrl,
    });
    const conversation = await client.openDirectConversation(person.userId);
    void navigate(`/chat/${conversation.conversationId}`);
  }

  if (members.length === 0) {
    return (
      <EmptyState icon={Users} title="Your circle is empty">
        <p>
          Find people by their name, username or email and ask them to join. Once they accept, you
          can message and call each other.
        </p>
        <Button className="mt-3" onClick={onInvite}>
          <UserPlus aria-hidden size={18} />
          Invite people
        </Button>
      </EmptyState>
    );
  }

  return (
    <>
      <div className="flex flex-wrap items-center gap-2">
        <div role="group" aria-label="Show" className="flex flex-wrap gap-2">
          {CIRCLE_FILTERS.map((option) => (
            <Chip
              key={option.id}
              label={option.label}
              count={counts.get(option.id) ?? 0}
              selected={filter === option.id}
              onClick={() => setFilter(option.id)}
            />
          ))}
        </div>
        <label className="ml-auto flex items-center gap-2 text-sm text-muted">
          Sort
          <select
            value={sort}
            onChange={(event) => setSort(event.target.value as CircleSort)}
            className="rounded-full bg-raised px-3 py-2 font-bold text-foreground"
          >
            {CIRCLE_SORTS.map((option) => (
              <option key={option.id} value={option.id}>
                {option.label}
              </option>
            ))}
          </select>
        </label>
      </div>
      <Card className="flex flex-col">
        {shown.length === 0 ? (
          <p className="py-4 text-center text-muted">No one in your circle fits this filter.</p>
        ) : (
          <ul className="divide-y divide-border">
            {shown.map((person) => {
              const name = personName(person);
              return (
                <PersonRow
                  key={person.userId}
                  person={person}
                  onOpen={() => void navigate(`/contact/${person.userId}`)}
                >
                  <Button
                    variant="secondary"
                    disabled={!client}
                    aria-label={`Message ${name}`}
                    onClick={() => void message(person)}
                  >
                    Message
                  </Button>
                  <Menu
                    label={`More for ${name}`}
                    trigger={
                      <button
                        type="button"
                        className="pd-press cursor-pointer rounded-full p-2 text-muted hover:bg-border"
                      >
                        <MoreVertical aria-hidden size={18} />
                      </button>
                    }
                    items={[
                      {
                        label: 'Profile',
                        icon: UserRound,
                        onSelect: () => void navigate(`/contact/${person.userId}`),
                      },
                      {
                        label: 'Voice call',
                        icon: Phone,
                        onSelect: () => void dial(person.userId, false),
                      },
                      {
                        label: 'Remove from circle',
                        icon: X,
                        destructive: true,
                        onSelect: () => setConfirm({ kind: 'remove', person }),
                      },
                      {
                        label: `Block ${name}`,
                        icon: Ban,
                        destructive: true,
                        onSelect: () => setConfirm({ kind: 'block', person }),
                      },
                    ]}
                  />
                </PersonRow>
              );
            })}
          </ul>
        )}
      </Card>
      {error && <Alert tone="error">{error}</Alert>}

      <Dialog
        open={confirm !== undefined}
        onOpenChange={(open) => !open && setConfirm(undefined)}
        title={
          confirm
            ? `${confirm.kind === 'remove' ? 'Remove' : 'Block'} ${personName(confirm.person)}?`
            : 'Remove'
        }
      >
        <div className="flex flex-col gap-3">
          <p className="text-muted">
            {confirm?.kind === 'block'
              ? 'They are not told. They leave your circle and can no longer message or call you.'
              : 'You can no longer message or call each other. They are not told, but they will see that you are no longer in their circle.'}
          </p>
          <Button
            variant="danger"
            disabled={busy}
            onClick={() => {
              const chosen = confirm;
              setConfirm(undefined);
              if (!chosen) return;
              const { userId } = chosen.person;
              run(
                chosen.kind === 'remove'
                  ? () => api.circles.remove(userId)
                  : async () => {
                      await api.security.block(userId);
                      useChat.setState((state) => ({
                        blocked: [...new Set([...state.blocked, userId])],
                      }));
                    },
              );
            }}
          >
            {confirm?.kind === 'block' ? 'Block' : 'Remove'}
          </Button>
          <Button variant="secondary" onClick={() => setConfirm(undefined)}>
            Cancel
          </Button>
        </div>
      </Dialog>
    </>
  );
}
