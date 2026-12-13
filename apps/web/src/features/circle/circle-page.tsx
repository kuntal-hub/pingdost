// The Circle page on the web (CHANGES 2026-12-13; Phase 37, ADR 0041), a tab of its own in the
// dock: everyone in this user's circle and the way in for new people. One search field looks in
// the circle (in this browser), among everyone else (PingDost's people search) or both; without
// a search, Members, Requests and Activity (`?section=`; the old `?tab=requests` still works).
import { Search, Settings, X } from 'lucide-react';
import { useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router';

import { useReach } from '@/chat/reach';
import { useChat } from '@/chat/store';
import { Button, IconButton } from '@/components/ui/button';
import { Alert, Card } from '@/components/ui/card';
import { EmptyState, Segmented } from '@/components/ui/controls';
import { useSession } from '@/session/session';
import {
  CIRCLE_SECTIONS,
  SCOPE_OFFLINE_NOTE,
  scopeNeedsServer,
  searchable,
  SEARCH_SCOPES,
  type CircleSection,
  type SearchScope,
} from '@pingdost/chat-core';

import { ActivitySection } from './activity';
import { useUnseenActivity } from './activity-seen';
import { MembersSection } from './members';
import { PersonResultRow, usePeopleSearch } from './people-search';
import { RequestsSection } from './requests';

function sectionOf(params: URLSearchParams): CircleSection {
  const named = CIRCLE_SECTIONS.find((option) => option.id === params.get('section'));
  if (named) return named.id;
  return params.get('tab') === 'requests' ? 'requests' : 'members';
}

function SearchResults({ query, scope }: { query: string; scope: SearchScope }) {
  const self = useSession((state) => state.device?.userId);
  const reach = useReach();
  const { results, searching, error } = usePeopleSearch(query, scope);
  const shown = results.filter((person) => person.userId !== self);
  const offline = scopeNeedsServer(scope, query) && reach === 'offline';
  return (
    <Card className="flex flex-col gap-2">
      {searching && <span className="pd-skeleton text-sm text-muted">Searching…</span>}
      {offline && <Alert>{SCOPE_OFFLINE_NOTE}</Alert>}
      {!offline && error && <Alert tone="error">{error}</Alert>}
      {scope !== 'circle' && !searchable(query) && (
        <p className="text-sm text-muted">
          Type at least 2 letters of a name or username, or someone&apos;s whole email address.
        </p>
      )}
      {shown.length > 0 ? (
        <ul className="divide-y divide-border">
          {shown.map((person) => (
            <PersonResultRow key={person.userId} person={person} />
          ))}
        </ul>
      ) : (
        !searching &&
        (scope === 'circle' || searchable(query)) && (
          <EmptyState icon={Search} title="No one found">
            {scope === 'circle'
              ? 'No one in your circle has that name or username.'
              : 'Check the spelling, or ask them for their username. Some people turn off being found by name or email.'}
          </EmptyState>
        )
      )}
    </Card>
  );
}

export function CirclePage() {
  const [params, setParams] = useSearchParams();
  const circle = useChat((state) => state.circle);
  const incoming = circle?.incoming.length ?? 0;
  const unseen = useUnseenActivity();
  const section = sectionOf(params);
  const [query, setQuery] = useState('');
  const [scope, setScope] = useState<SearchScope>('both');
  const input = useRef<HTMLInputElement>(null);

  const setSection = (next: CircleSection) =>
    setParams(next === 'members' ? {} : { section: next });
  const invite = () => {
    setScope('others');
    input.current?.focus();
  };

  const sections = CIRCLE_SECTIONS.map((option) => ({
    id: option.id,
    label:
      option.id === 'requests' && incoming > 0
        ? `${option.label} · ${incoming}`
        : option.id === 'activity' && unseen > 0
          ? `${option.label} · ${unseen}`
          : option.label,
  }));
  const searchingNow = query.trim() !== '';

  return (
    <div className="mx-auto flex max-w-2xl flex-col gap-4 p-6">
      <div className="flex items-center gap-2">
        <h1 className="flex-1 font-display text-4xl font-extrabold">Circle</h1>
        <IconButton asChild aria-label="Circle settings" title="Circle settings">
          <Link to="/circle/settings">
            <Settings aria-hidden size={20} />
          </Link>
        </IconButton>
      </div>
      <label className="pd-card flex h-12 items-center gap-2 rounded-2xl px-4">
        <Search aria-hidden size={18} className="text-muted" />
        <input
          ref={input}
          aria-label={
            scope === 'circle' ? 'Search your circle' : 'Find people by name, username or email'
          }
          placeholder={scope === 'circle' ? 'Search your circle' : 'Name, @username or email'}
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          autoComplete="off"
          className="min-w-0 flex-1 bg-transparent focus:outline-none"
        />
        {query !== '' && (
          <IconButton aria-label="Clear search" onClick={() => setQuery('')}>
            <X aria-hidden size={18} />
          </IconButton>
        )}
      </label>
      {searchingNow || scope === 'others' ? (
        <Segmented label="Search in" value={scope} onChange={setScope} options={SEARCH_SCOPES} />
      ) : (
        <Segmented
          label="Members, requests or activity"
          value={section}
          onChange={setSection}
          options={sections}
        />
      )}

      {searchingNow ? (
        <SearchResults query={query} scope={scope} />
      ) : scope === 'others' ? (
        <div className="flex flex-col items-start gap-2">
          <p className="text-muted">
            Type the start of someone&apos;s name or username, or their whole email address, then
            choose Add. Once they accept, you can message and call each other.
          </p>
          <Button variant="ghost" onClick={() => setScope('both')}>
            Back to your circle
          </Button>
        </div>
      ) : !circle ? (
        <p className="pd-skeleton text-muted">Loading your circle…</p>
      ) : section === 'members' ? (
        <MembersSection onInvite={invite} />
      ) : section === 'requests' ? (
        <RequestsSection onInvite={invite} />
      ) : (
        <ActivitySection onShowRequests={() => setSection('requests')} />
      )}
    </div>
  );
}
