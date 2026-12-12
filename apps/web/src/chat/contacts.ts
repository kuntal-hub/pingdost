// Contacts' public profiles (username, display name, picture path), fetched once per session and
// kept in memory; profiles are public directory data, not chat content. Circle members are
// refreshed with every circle list, which the server sends again when one of them changes their
// picture or who sees it (ADR 0057).
import { create } from 'zustand';

import { api } from '@/session/session';
import type { CirclePerson, UserLookupResponse } from '@pingdost/shared-types';

export type Contact = UserLookupResponse;

interface ContactsState {
  byId: Record<string, Contact>;
}

export const useContacts = create<ContactsState>()(() => ({ byId: {} }));

const loading = new Map<string, Promise<Contact | undefined>>();

export function rememberContact(contact: Contact): void {
  useContacts.setState((state) => ({ byId: { ...state.byId, [contact.userId]: contact } }));
}

/** Takes the profiles in a fresh circle list that differ from the ones in memory. */
export function syncContacts(people: readonly CirclePerson[]): void {
  const { byId } = useContacts.getState();
  const changed: Contact[] = [];
  for (const person of people) {
    if (person.username === null) continue;
    const known = byId[person.userId];
    if (
      known?.username === person.username &&
      known.displayName === person.displayName &&
      known.avatarUrl === person.avatarUrl
    ) {
      continue;
    }
    changed.push({
      userId: person.userId,
      username: person.username,
      displayName: person.displayName,
      avatarUrl: person.avatarUrl,
    });
  }
  if (changed.length === 0) return;
  useContacts.setState((state) => {
    const next = { ...state.byId };
    for (const contact of changed) next[contact.userId] = contact;
    return { byId: next };
  });
}

export function loadContact(userId: string): Promise<Contact | undefined> {
  const known = useContacts.getState().byId[userId];
  if (known) return Promise.resolve(known);
  let pending = loading.get(userId);
  if (!pending) {
    pending = api.account
      .profile(userId)
      .then((contact) => {
        rememberContact(contact);
        return contact;
      })
      .catch(() => undefined)
      .finally(() => loading.delete(userId));
    loading.set(userId, pending);
  }
  return pending;
}

export function contactName(contact: Contact | undefined): string {
  if (contact?.displayName) return contact.displayName;
  if (contact?.username) return `@${contact.username}`;
  return 'PingDost user';
}

export function useContact(userId: string | undefined): Contact | undefined {
  const contact = useContacts((state) => (userId ? state.byId[userId] : undefined));
  if (userId && !contact) void loadContact(userId);
  return contact;
}
