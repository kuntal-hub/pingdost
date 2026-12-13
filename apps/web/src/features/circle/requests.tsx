// The Circle page's Requests on the web (Phase 37, ADR 0041; CHANGES 2026-12-13): waiting for
// this user (accept, decline, block) and sent by them (withdraw), with the days left; Invite
// people and Share my username at the top.
import { Ban, Check, Share2, UserPlus, Users, X } from 'lucide-react';
import { useState } from 'react';

import { useChat } from '@/chat/store';
import { Button, IconButton } from '@/components/ui/button';
import { Alert, Card, CardTitle } from '@/components/ui/card';
import { EmptyState } from '@/components/ui/controls';
import { api, useSession } from '@/session/session';
import { personName, requestAgeText, shareUsernameText } from '@pingdost/chat-core';

import { useCircleChange } from './circle-action';
import { PersonRow } from './person-row';

/** The browser's share sheet when it has one, else the clipboard. */
async function shareText(text: string): Promise<'shared' | 'copied'> {
  if (typeof navigator.share === 'function') {
    await navigator.share({ text });
    return 'shared';
  }
  await navigator.clipboard.writeText(text);
  return 'copied';
}

export function RequestsSection({ onInvite }: { onInvite: () => void }) {
  const circle = useChat((state) => state.circle);
  const username = useSession((state) => state.device?.username ?? null);
  const { busy, error, run } = useCircleChange();
  const [now] = useState(Date.now);
  const [copied, setCopied] = useState(false);
  const incoming = circle?.incoming ?? [];
  const outgoing = circle?.outgoing ?? [];

  return (
    <>
      <div className="flex flex-wrap items-center gap-2">
        <Button onClick={onInvite}>
          <UserPlus aria-hidden size={18} />
          Invite people
        </Button>
        {username && (
          <Button
            variant="secondary"
            onClick={() =>
              void shareText(shareUsernameText(username)).then(
                (how) => setCopied(how === 'copied'),
                () => undefined,
              )
            }
          >
            <Share2 aria-hidden size={18} />
            Share my username
          </Button>
        )}
        {copied && (
          <span role="status" className="text-sm text-muted">
            Copied
          </span>
        )}
      </div>
      {incoming.length === 0 && outgoing.length === 0 ? (
        <EmptyState icon={Users} title="No requests">
          When someone asks to join your circle, it shows here.
        </EmptyState>
      ) : (
        <>
          {incoming.length > 0 && (
            <Card className="flex flex-col">
              <CardTitle className="mb-1">Waiting for you</CardTitle>
              <ul className="divide-y divide-border">
                {incoming.map((request) => {
                  const name = personName(request);
                  return (
                    <PersonRow
                      key={request.userId}
                      person={request}
                      detail={`Wants to join · ${requestAgeText(request, now)}`}
                    >
                      <IconButton
                        aria-label={`Block ${name}`}
                        title="Block"
                        disabled={busy}
                        onClick={() =>
                          run(async () => {
                            await api.security.block(request.userId);
                            useChat.setState((state) => ({
                              blocked: [...new Set([...state.blocked, request.userId])],
                            }));
                          })
                        }
                      >
                        <Ban size={18} />
                      </IconButton>
                      <IconButton
                        aria-label={`Decline ${name}'s request`}
                        title="Decline"
                        disabled={busy}
                        onClick={() => run(() => api.circles.decline(request.userId))}
                      >
                        <X size={18} />
                      </IconButton>
                      <IconButton
                        tone="brand"
                        aria-label={`Accept ${name}'s request`}
                        title="Accept"
                        disabled={busy}
                        onClick={() => run(() => api.circles.accept(request.userId))}
                      >
                        <Check size={18} />
                      </IconButton>
                    </PersonRow>
                  );
                })}
              </ul>
            </Card>
          )}
          {outgoing.length > 0 && (
            <Card className="flex flex-col">
              <CardTitle className="mb-1">Sent by you</CardTitle>
              <ul className="divide-y divide-border">
                {outgoing.map((request) => (
                  <PersonRow
                    key={request.userId}
                    person={request}
                    detail={`Requested · ${requestAgeText(request, now)}`}
                  >
                    <Button
                      variant="ghost"
                      disabled={busy}
                      onClick={() => run(() => api.circles.withdraw(request.userId))}
                    >
                      Withdraw
                    </Button>
                  </PersonRow>
                ))}
              </ul>
            </Card>
          )}
          <p className="text-sm text-muted">
            Declining is silent: they keep seeing “Requested” until the request expires after 30
            days.
          </p>
        </>
      )}
      {error && <Alert tone="error">{error}</Alert>}
    </>
  );
}
