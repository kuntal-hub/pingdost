# Circle tab (manage your circle from one place) — design

Date: 2026-12-13. Status: approved by the user in conversation (2026-12-13).

## Intent

The circle decides who can message, call or add the user to a group (Phase 37, ADR 0041), but
managing it is buried in Settings → Circle, and finding new people lives in New chat. The user
wants one dedicated page, in the main bottom bar, where they see everyone in their circle and
manage it easily: add, remove, view profiles, message, handle requests, see what changed, and
set circle preferences. On the phone and the web.

## Goals

- **Circle in the bottom bar** on both apps: Chats · Circle · Calls · Games · Settings, with a
  badge counting requests waiting for the user (plus a dot for unseen activity).
- **Search with a scope switch:** *My circle* (instant, on the device), *Others* (the Phase 38
  people search on the server: name/username prefix or whole email, at most 10, respecting the
  other person's "Find me" settings) or *Both* (circle matches first, then the server's). Each
  result shows one action: Message, Add, Requested or Accept.
- **Members section:** filters All · Added recently (last 30 days) · No chat yet · In a group
  with you; sort by Name A–Z · Recently added · Recent chats. Each row: picture, name,
  @username, a **Message** button (opens or starts the chat) and a ⋯ menu (Profile, Call,
  Remove, Block). Tapping the row opens their profile (the existing contact screen).
- **Requests section:** *Waiting for you* (Accept · Decline · Block) and *Sent by you*
  (Withdraw, with days left before it expires). An **Invite** button opens the search set to
  *Others*, plus **Share my username** (a plain text through the phone's share menu or the
  browser's share / copy; no link handling).
- **Activity section:** new requests, accepted requests, people who joined or left the circle,
  and requests expiring within 3 days. Kept on the device only, for 30 days. An unread dot on
  the tab until the user opens Activity.
- **Circle settings (gear on the page):** notification switches; Find me by name / Find me by
  email (the same values as in Privacy); who sees my photo (the existing setting).
- The Circle row in Settings goes away; every link that opened `/circle` still lands on the tab.

## Non-goals

- **No invite links for people not on PingDost** (no `pingdost.com/add/…`, no app links): the
  user chose in-app requests plus "Share my username".
- **No new server data or endpoints.** Activity is built on the device; notification switches
  are device settings.
- No new privacy options beyond gathering the existing ones (e.g. no "who can send me requests").
- No change to the limits (1,000 members, 20 requests a day, 100 pending, 30-day expiry).

## Anti-goals (a failure even if it works)

- Telling someone their request was **declined**: declines stay silent (ADR 0041); a vanished
  request makes no Activity entry on either side.
- A **push or pop-up** for a removal: removals appear only in the in-app Activity list (the other
  side's list already updates, so this reveals nothing new).
- Anything leaving the device for the *My circle* search, filters or sorting.
- A slower Chats tab or tab switch (CHANGES 2026-12-12/13 speed work): the new tab renders its
  screen directly like Chats/Calls/Games and reads only in-memory stores.

## Constraints

- Every UI change goes into both apps, through the design system (ADR 0035): tokens, `Text`,
  `Icon`, the shared primitives (`Segmented`, `Chip`, `ListRow`, `ActionSheet`, `Toggle`,
  `EmptyState`), `useMotion()` / `haptic()`; web `pd-*` classes.
- Shared rules and wording live in `@pingdost/chat-core` (filters, sort, search scopes, activity
  diff, expiry, labels) with unit tests; apps stay thin.
- Offline (CHANGES 2026-12-12): *My circle* search, filters, sorts, Activity and Message work
  offline from the cache; server actions (add, accept, remove, *Others* search) say "needs an
  internet connection" via `reachOf`, never block silently.
- Privacy wording: user-facing text says "PingDost", never server or sync jargon.
- No new dependency.

## Approaches considered

| Approach | Trade-off | Picked |
|---|---|---|
| **Grow the existing Circle page into a tab**, shared logic in chat-core | Reuses tested store, actions, contact screen and people search; smallest change | **Yes** |
| A new page from scratch | Duplicates the circle store and actions; no gain | No |
| Invite links for people not on PingDost | Needs Android app links, a web landing route, domain verification: sizeable | No (user's pick: in-app requests + Share my username) |
| Activity from a server event log | New server data about who did what: against the privacy design | No: diff the lists on the device |

## Decided details

- **Activity** = the difference between the cached lists and fresh ones, computed by a pure
  function (replaces today's `circleChanges`): `request` (new incoming), `accepted` (someone I
  asked is now a member), `joined` (any other new member, e.g. a request I accepted on any
  device), `left` (a member no longer there, whoever removed whom: "X is no longer in your
  circle"), plus derived `expiring` (incoming or outgoing request expiring within 3 days; not
  stored). Requests that vanish (declined, withdrawn, expired) make no entry. The first load
  with no cached lists makes no entries. Stored per
  account, newest first, entries older than 30 days dropped, at most 200. Phone: the encrypted
  settings DB. Web: the sealed Dexie engine store in the leader tab, shared over the bus.
- **Notifications:** phone switches **New requests** and **Accepted requests** (both on by
  default) gate the local notifications the circle push handler shows. Web: one switch
  **Circle updates** (the push is content-free, so the browser can't tell the kinds apart); the
  service worker reads it from IndexedDB before showing "Circle update".
- **"No chat yet"** = no one-to-one conversation with that member in the chat list. **"Recent
  chats"** sorts by that conversation's last activity (members without one last, by name).
  **"In a group with you"** = shares at least one group in the local group records.
- **Tab badge** = incoming requests; an unread dot when Activity has entries newer than the
  last time it was opened (stored per device).

## Left to the builder

- Exact layout, icons and copy within the design system; whether the three sections are a
  `Segmented` or chips; how the scope switch looks.
- Where the shared code splits between chat-core and each app's store.
- Recording the change: a CHANGES entry (follow-up to Phases 37/38, not a new phase) and an
  ADR 0041 amendment for the device-only Activity and the notification switches.
