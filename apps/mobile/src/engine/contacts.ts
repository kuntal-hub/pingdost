// Public profiles of the people this user chats with (username, display name, picture path),
// cached in the encrypted `contacts` table. The server is asked again once a day; circle members
// are refreshed with every circle list (`syncProfiles`), which the server sends again when one of
// them changes their picture or who sees it (ADR 0057).
import { create } from 'zustand';

import { api } from '@/api';
import { getCryptoContext } from '@/crypto/bootstrap';
import type { CirclePerson } from '@pingdost/shared-types';

const PROFILE_MAX_AGE_MS = 86_400_000;

export interface Contact {
  userId: string;
  username: string | null;
  displayName: string | null;
  avatarUrl: string | null;
  fetchedAt: number;
}

interface ContactRow {
  user_id: string;
  username: string | null;
  display_name: string | null;
  avatar_url: string | null;
  fetched_at: number;
}

export const useContacts = create<{ byId: Record<string, Contact> }>()(() => ({ byId: {} }));

const pending = new Map<string, Promise<Contact | undefined>>();

function remember(contact: Contact): void {
  useContacts.setState((state) => ({ byId: { ...state.byId, [contact.userId]: contact } }));
}

/** The name to show: display name, else @username, else a placeholder. */
export function contactName(contact: Contact | undefined): string {
  if (contact?.displayName) return contact.displayName;
  if (contact?.username) return `@${contact.username}`;
  return 'PingDost user';
}

function contactOf(profile: CirclePerson): Contact {
  return {
    userId: profile.userId,
    username: profile.username,
    displayName: profile.displayName,
    avatarUrl: profile.avatarUrl,
    fetchedAt: Date.now(),
  };
}

const UPSERT = `INSERT OR REPLACE INTO contacts (user_id, username, display_name, avatar_url, fetched_at)
  VALUES (?, ?, ?, ?, ?)`;

/** Stores a profile the server just returned (e.g. a username lookup). */
export async function saveProfile(profile: CirclePerson): Promise<Contact> {
  const contact = contactOf(profile);
  const { db } = (await getCryptoContext()).database;
  await db.runAsync(UPSERT, [
    contact.userId,
    contact.username,
    contact.displayName,
    contact.avatarUrl,
    contact.fetchedAt,
  ]);
  remember(contact);
  return contact;
}

/**
 * Stores the profiles in a fresh circle list (members and requests) that differ from the cache,
 * in one transaction, so a new picture or a narrowed setting shows without waiting a day.
 */
export async function syncProfiles(people: readonly CirclePerson[]): Promise<void> {
  if (people.length === 0) return;
  const { db } = (await getCryptoContext()).database;
  const rows = await db.getAllAsync<ContactRow>('SELECT * FROM contacts');
  const cached = new Map(rows.map((row) => [row.user_id, row]));
  const changed = people.filter((person) => {
    const row = cached.get(person.userId);
    return (
      !row ||
      row.username !== person.username ||
      row.display_name !== person.displayName ||
      row.avatar_url !== person.avatarUrl
    );
  });
  if (changed.length === 0) return;
  const contacts = changed.map(contactOf);
  await db.withTransactionAsync(async () => {
    for (const c of contacts) {
      await db.runAsync(UPSERT, [c.userId, c.username, c.displayName, c.avatarUrl, c.fetchedAt]);
    }
  });
  useContacts.setState((state) => {
    const byId = { ...state.byId };
    for (const contact of contacts) byId[contact.userId] = contact;
    return { byId };
  });
}

/** The cached profile, refreshed from the server when missing or a day old (best effort). */
export function loadContact(userId: string): Promise<Contact | undefined> {
  let loading = pending.get(userId);
  if (!loading) {
    loading = (async () => {
      const { db } = (await getCryptoContext()).database;
      const row = await db.getFirstAsync<ContactRow>('SELECT * FROM contacts WHERE user_id = ?', [
        userId,
      ]);
      const cached: Contact | undefined = row
        ? {
            userId: row.user_id,
            username: row.username,
            displayName: row.display_name,
            avatarUrl: row.avatar_url,
            fetchedAt: row.fetched_at,
          }
        : undefined;
      if (cached) remember(cached);
      if (cached && Date.now() - cached.fetchedAt < PROFILE_MAX_AGE_MS) return cached;
      try {
        return await saveProfile(await api.account.profile(userId));
      } catch {
        return cached; // offline, or the account is gone
      }
    })().finally(() => pending.delete(userId));
    pending.set(userId, loading);
  }
  return loading;
}
