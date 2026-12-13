// One person on the Circle page: picture, name, @username and a detail, with room for actions.
// With `onOpen`, the name opens their contact page.
import type { ReactNode } from 'react';

import { Avatar } from '@/components/avatar';
import { personName } from '@pingdost/chat-core';
import type { CirclePerson } from '@pingdost/shared-types';

export function PersonRow({
  person,
  detail,
  onOpen,
  children,
}: {
  person: CirclePerson;
  detail?: string;
  onOpen?: () => void;
  children?: ReactNode;
}) {
  const name = personName(person);
  const handle = person.displayName && person.username ? `@${person.username}` : undefined;
  const who = (
    <>
      <Avatar url={person.avatarUrl} name={name} size={40} />
      <span className="min-w-0 flex-1">
        <span className="block truncate font-semibold">{name}</span>
        {(handle ?? detail) && (
          <span className="block truncate text-sm text-muted">
            {[handle, detail].filter(Boolean).join(' · ')}
          </span>
        )}
      </span>
    </>
  );
  return (
    <li className="flex items-center gap-3 py-2">
      {onOpen ? (
        <button
          type="button"
          onClick={onOpen}
          aria-label={`${name}${handle ? `, ${handle}` : ''}. Contact info`}
          className="pd-press flex min-w-0 flex-1 cursor-pointer items-center gap-3 rounded-xl text-left hover:bg-raised"
        >
          {who}
        </button>
      ) : (
        who
      )}
      {children}
    </li>
  );
}
