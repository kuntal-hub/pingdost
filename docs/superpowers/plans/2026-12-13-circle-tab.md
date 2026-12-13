# Circle tab Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Circle becomes a bottom-bar tab on the phone and the web: members (search, filter, sort, message, profile, call, remove, block), requests (accept, decline, block, withdraw, invite, share my username), device-only activity, and circle settings.

**Architecture:** The rules (activity diff, expiry, filters, sorts, search scopes, member facts, labels) are pure functions in `@pingdost/chat-core` `circle.ts`, unit-tested once. Each app keeps its existing circle store and adds an activity store fed by diffing the lists on every load; the screens are thin. No server change.

**Tech Stack:** TypeScript, React Native (Expo SDK 58, expo-router, NativeWind, zustand), React 19 + Vite + Tailwind 4 (web), Vitest.

**Spec:** `docs/superpowers/specs/2026-12-13-circle-tab-design.md`

## Global Constraints

- Every UI change goes into both `apps/mobile` and `apps/web` through the design system (ADR 0035): phone `Text`/`TextInput` from `@/components/text`, icons from `@/components/icon` (add new ones to its list), primitives `Tap`, `Button`, `IconButton`, `ListRow`, `ListSection`, `ActionSheet`, `Toggle`, `Segmented`, `Chip`, `EmptyState`; no hardcoded colours or sizes; web `pd-*` classes, `Segmented`/`Chip`/`EmptyState` from `@/components/ui/controls`.
- No new dependency. No server, protocol or engine change.
- No data leaves the device for *My circle* search, filters, sorts or Activity.
- Declines stay silent; removals never cause a push or pop-up (ADR 0041).
- Offline is decided only through `reachOf` (phone `useReach`, web `src/chat/reach.ts`); offline copy says "internet connection", never server/sync jargon.
- Activity: kept 30 days (`CIRCLE_ACTIVITY_DAYS = 30`), at most 200 entries (`CIRCLE_ACTIVITY_MAX = 200`); "Added recently" = last 30 days (`CIRCLE_RECENT_DAYS = 30`); "expiring" = within 3 days (`CIRCLE_EXPIRING_DAYS = 3`).
- Every `console.*` in app code sits behind `__DEV__` (phone) / `import.meta.env.DEV` (web) (`log-hygiene.test.ts`).
- The new phone tab renders its screen directly (`Slot`), like Chats/Calls/Games (CHANGES 2026-12-12), and reads only in-memory stores while rendering.
- Shell: PowerShell only (Git Bash cannot fork here). Edit files with Write/Edit, never `Set-Content`.

## Review Focus

1. **First load with no cache** (fresh install, new account, new browser): must not fill Activity with "joined" for every member → `circleActivity(null, …)` returns `[]` (Task 1 test).
2. **The same change seen twice** (several `CircleChanged` frames, the push handler and the app both loading): one entry per change → `mergeCircleActivity` drops duplicate ids (Task 1 test).
3. **People with no display name, or accented names**: sorting by name never throws and "Émile" sorts with "Emile" → `sortCircleMembers` test with `displayName: null` and accents (Task 1).
4. **A request past its expiry the server hasn't removed yet**: shows "expires today", never a negative number → `daysLeft` test (Task 1).
5. **A member who also comes back from the server search**: shown once in *Both*, never in *Others* → `scopeResults` test (Task 1).

---

### Task 1: Shared circle rules in chat-core

**Files:**
- Create: `packages/chat-core/src/circle.ts`
- Create: `packages/chat-core/src/circle.test.ts`
- Modify: `packages/chat-core/src/index.ts` (add `export * from './circle';`)

**Interfaces:**
- Consumes: `CircleMember`, `CircleRequest`, `CirclePerson`, `CircleState` from `@pingdost/shared-types`; `foldText`, `mergePeople`, `searchable` from `./people`.
- Produces (all exported from `@pingdost/chat-core`):
  ```ts
  export const CIRCLE_ACTIVITY_DAYS = 30, CIRCLE_ACTIVITY_MAX = 200, CIRCLE_RECENT_DAYS = 30, CIRCLE_EXPIRING_DAYS = 3;
  export interface CircleLists { members: readonly CircleMember[]; incoming: readonly CircleRequest[]; outgoing: readonly CircleRequest[] }
  export function personName(person: Pick<CirclePerson, 'displayName' | 'username'>): string; // displayName, else @username, else 'Someone'
  export type CircleActivityKind = 'request' | 'accepted' | 'joined' | 'left';
  export interface CircleActivityEntry { id: string; kind: CircleActivityKind; userId: string; name: string; avatarUrl: string | null; at: number }
  export function circleActivity(before: CircleLists | null, after: CircleLists, at: number): CircleActivityEntry[];
  export function mergeCircleActivity(existing: readonly CircleActivityEntry[], added: readonly CircleActivityEntry[], now: number): CircleActivityEntry[];
  export function unseenCircleActivity(entries: readonly CircleActivityEntry[], seenAt: number): number;
  export function circleActivityText(entry: Pick<CircleActivityEntry, 'kind' | 'name'>): string;
  export function daysLeft(expiresAt: number, now: number): number;
  export interface ExpiringRequest { person: CircleRequest; direction: 'incoming' | 'outgoing'; daysLeft: number }
  export function expiringRequests(lists: CircleLists, now: number): ExpiringRequest[];
  export function expiringText(item: ExpiringRequest): string;
  export function requestAgeText(request: Pick<CircleRequest, 'expiresAt'>, now: number): string; // "Expires today" | "Expires tomorrow" | "Expires in N days"
  export interface MemberFacts { chatAt: number | null; groups: number }
  export interface FactConversation { kind: 'direct' | 'group'; peerUserId: string; updatedAt: number }
  export interface FactGroup { members: readonly { userId: string }[]; left: boolean }
  export function memberFacts(conversations: readonly FactConversation[], groups: readonly FactGroup[], self: string): ReadonlyMap<string, MemberFacts>;
  export type CircleFilter = 'all' | 'recent' | 'no_chat' | 'groups';
  export type CircleSort = 'name' | 'added' | 'chats';
  export const CIRCLE_FILTERS: readonly { id: CircleFilter; label: string }[];
  export const CIRCLE_SORTS: readonly { id: CircleSort; label: string }[];
  export function filterCircleMembers(members: readonly CircleMember[], filter: CircleFilter, facts: ReadonlyMap<string, MemberFacts>, now: number): CircleMember[];
  export function sortCircleMembers(members: readonly CircleMember[], sort: CircleSort, facts: ReadonlyMap<string, MemberFacts>): CircleMember[];
  export type SearchScope = 'circle' | 'others' | 'both';
  export const SEARCH_SCOPES: readonly { id: SearchScope; label: string }[];
  export function scopeNeedsServer(scope: SearchScope, query: string): boolean;
  export function scopeResults<L extends { userId: string }, R extends { userId: string; circle: CircleState }>(scope: SearchScope, local: readonly L[], remote: readonly R[]): (L | R)[];
  export const SCOPE_OFFLINE_NOTE: string;
  export type CircleSection = 'members' | 'requests' | 'activity';
  export const CIRCLE_SECTIONS: readonly { id: CircleSection; label: string }[];
  export function shareUsernameText(username: string): string;
  ```

Exact copy and rules the spec fixes:
- `CIRCLE_FILTERS` labels: `All`, `Added recently`, `No chat yet`, `In a group with you`. `CIRCLE_SORTS`: `Name`, `Recently added`, `Recent chats`. `SEARCH_SCOPES`: `My circle` (`circle`), `Others`, `Both`. `CIRCLE_SECTIONS`: `Members`, `Requests`, `Activity`.
- `circleActivityText`: request → `${name} wants to join your circle`; accepted → `${name} accepted your request`; joined → `${name} joined your circle`; left → `${name} is no longer in your circle`.
- `expiringText`: incoming → `${name}'s request expires ${when}`; outgoing → `Your request to ${name} expires ${when}`; `when` = `today` (0), `tomorrow` (1), `in ${n} days`.
- `SCOPE_OFFLINE_NOTE` = `Finding people outside your circle needs an internet connection. Your circle still shows.`
- `shareUsernameText(u)` = `I'm on PingDost. Add me to your circle: my username is @${u}. https://pingdost.com`
- `circleActivity` kinds: a userId newly in `incoming` → `request`; newly in `members` and in `before.outgoing` → `accepted`; newly in `members` otherwise → `joined`; in `before.members` and not in `after.members` → `left`. Requests that vanish (declined, withdrawn, expired) produce nothing. `id` = `${kind}:${userId}:${at}`. Name from `personName` at the time.
- `mergeCircleActivity`: added first, then existing; drop ids already present; drop `at < now - 30 days`; keep the newest 200.
- `daysLeft` = `Math.max(0, Math.ceil((expiresAt - now) / DAY))`.
- `filterCircleMembers`: `recent` = `since >= now - 30 days`; `no_chat` = `facts.get(id)?.chatAt == null`; `groups` = `(facts.get(id)?.groups ?? 0) > 0`.
- `sortCircleMembers`: `name` = `foldText(personName(m)).localeCompare(...)`; `added` = `since` newest first; `chats` = `chatAt` newest first, members without a chat last, ties by name.
- `memberFacts`: direct conversations give `chatAt = updatedAt` per `peerUserId` (the newest if several); each group with `left === false` adds 1 to every member except `self`.
- `scopeResults`: `circle` → local only; `others` → remote with `circle !== 'member'`; `both` → `mergePeople(local, remote)`. `scopeNeedsServer` = `scope !== 'circle' && searchable(query)`.

- [ ] **Step 1: Write the failing tests** in `circle.test.ts` (one `describe` per function). Must include:
  - `circleActivity(null, lists, 1)` → `[]`.
  - request/accepted/joined/left each detected from a before/after pair; a vanished incoming request → no entry.
  - `mergeCircleActivity(existing, [sameIdAsExisting], now)` keeps one copy; an entry 31 days old is dropped; 250 entries → 200, newest kept.
  - `daysLeft(now - 5_000, now) === 0`; `daysLeft(now + 1, now) === 1`; `daysLeft(now + 3 * DAY, now) === 3`.
  - `expiringRequests` returns a request 2 days out and skips one 10 days out; `expiringText` strings exactly as above.
  - `sortCircleMembers([{displayName: null, username: null}, {displayName: 'Zoë'}, {displayName: 'Émile'}, {displayName: 'adam'}], 'name', facts)` → order `adam, Émile, Someone, Zoë`; `chats` puts members without a chat last.
  - `filterCircleMembers` for each filter, with `memberFacts` built from one direct conversation and one group (`left: true` group ignored; `self` not counted).
  - `scopeResults('others', [member], [member-as-remote, stranger])` → `[stranger]`; `'both'` → `[member, stranger]` (member once); `'circle'` → `[member]`.
  - `personName({displayName: null, username: null}) === 'Someone'`.
- [ ] **Step 2: Run and see them fail.** `pnpm --filter @pingdost/chat-core test` → FAIL (module `./circle` not found).
- [ ] **Step 3: Implement `circle.ts`** with the signatures and rules above.
- [ ] **Step 4: Run the tests.** `pnpm --filter @pingdost/chat-core test` → all pass; `pnpm --filter @pingdost/chat-core typecheck` and `lint` clean.
- [ ] **Step 5: Commit.** `git add packages/chat-core/src/circle.ts packages/chat-core/src/circle.test.ts packages/chat-core/src/index.ts; git commit -m "circle tab: shared rules in chat-core"`

---

### Task 2: Phone data: activity store, notification switches, push handler

**Files:**
- Create: `apps/mobile/src/engine/circle-activity.ts`
- Create: `apps/mobile/src/push/circle-notices.ts`, `apps/mobile/src/push/circle-notices.test.ts`
- Modify: `apps/mobile/src/db/settings.ts` (`circleActivity: 'circle_activity'` in `SETTING_KEYS`)
- Modify: `apps/mobile/src/engine/circle.ts` (`load()` records activity)
- Modify: `apps/mobile/src/engine/circle-logic.ts` (drop `circleChanges` and `personName`; re-export `personName` from chat-core so existing imports keep working), `circle-logic.test.ts` (drop the `circleChanges` cases)
- Modify: `apps/mobile/src/push/content.ts` (`circleRequests`, `circleAccepted`)
- Modify: `apps/mobile/src/push/circle.ts` (use `circleNotices`)

**Interfaces:**
- Consumes: Task 1's `circleActivity`, `mergeCircleActivity`, `unseenCircleActivity`, `personName`, `CircleActivityEntry`.
- Produces:
  ```ts
  // engine/circle-activity.ts
  export const useCircleActivity: UseBoundStore<{ entries: CircleActivityEntry[]; seenAt: number; loaded: boolean;
    load(): Promise<void>; record(added: CircleActivityEntry[]): Promise<void>; markSeen(): Promise<void> }>;
  export function useUnseenActivity(): number;
  // engine/circle.ts: load() now resolves to the entries this load added
  load(): Promise<CircleActivityEntry[]>;
  // push/circle-notices.ts
  export interface CircleNotice { identifier: string; title: string; body: string; data: Record<string, string> }
  export function circleNotices(entries: readonly CircleActivityEntry[], prefs: Pick<NotificationPrefs, 'circleRequests' | 'circleAccepted'>): CircleNotice[];
  ```

- [ ] **Step 1: Write the failing test** `circle-notices.test.ts`:
  - a `request` entry with both prefs on → `{ identifier: 'circle-request:<id>', title: 'Circle request', body: '<name> wants to join your circle', data: { circle: 'requests' } }`;
  - an `accepted` entry → `{ identifier: 'circle-accepted:<id>', title: 'Added to your circle', body: '<name> accepted your request. You can message each other now.', data: { circle: 'members', userId } }`;
  - `circleRequests: false` drops requests only; `circleAccepted: false` drops accepts only; `joined` and `left` entries never produce a notice.
- [ ] **Step 2: Run it.** `pnpm --filter @pingdost/mobile exec vitest run src/push/circle-notices.test.ts` → FAIL.
- [ ] **Step 3: Implement.**
  - `content.ts`: `circleRequests: z.boolean().default(true)`, `circleAccepted: z.boolean().default(true)` in `NotificationPrefsSchema` (default so prefs saved before this still parse); both `true` in `DEFAULT_NOTIFICATION_PREFS`.
  - `circle-notices.ts` as tested.
  - `circle-activity.ts`: persisted with `writeSetting(db, SETTING_KEYS.circleActivity, { userId, entries, seenAt })`; `load()` ignores a stored value whose `userId` differs; `record` merges with `mergeCircleActivity(entries, added, Date.now())` and saves; `markSeen` sets `seenAt = Date.now()` and saves; reset to empty on account change (same `authStore.subscribe` pattern as `circle.ts`). `useUnseenActivity` = `unseenCircleActivity(entries, seenAt)`.
  - `circle.ts` `load()`: after `loadCached()`, take `before = get().loaded ? { members, incoming, outgoing } : null`; after the fetch, `added = circleActivity(before, next, Date.now())`; when non-empty, `await useCircleActivity.getState().record(added)` (after `load()` of the activity store; errors swallowed like the cache write); resolve to `added`. A failed fetch still rejects, as today (every caller already catches).
  - `push/circle.ts`: drop the `before`/`circleChanges` diff; `const added = await circle.load()`; return when active; `circleNotices(added, await useNotificationPrefs.getState().load())` → schedule each with its `identifier`, `content: { title, body, data }`, the same `trigger`.
- [ ] **Step 4: Run.** `pnpm --filter @pingdost/mobile test` → all pass (including `circle-logic.test.ts` and `log-hygiene.test.ts`); `pnpm --filter @pingdost/mobile typecheck` clean.
- [ ] **Step 5: Commit.** `git commit -m "circle tab: phone activity and circle notification switches"` (stage the files above by path).

---

### Task 3: Phone: the Circle tab, search and the three sections

**Files:**
- Create: `apps/mobile/src/app/(app)/(tabs)/(circle)/_layout.tsx` (`Slot`, same comment as `(games)/_layout.tsx`), `apps/mobile/src/app/(app)/(tabs)/(circle)/circle.tsx` (renders `CircleTabScreen`)
- Delete: `apps/mobile/src/app/(app)/circle.tsx`; its `<Stack.Screen name="circle" …>` line in `apps/mobile/src/app/(app)/_layout.tsx`
- Modify: `apps/mobile/src/app/(app)/(tabs)/_layout.tsx` (`<Tabs.Screen name="(circle)" options={{ title: 'Circle' }} />` second, after Chats)
- Modify: `apps/mobile/src/components/floating-tab-bar.tsx` (`TABS['(circle)'] = { label: 'Circle', icon: UsersRoundIcon }`, `'circle'` in `ROOT_SCREENS`, badge)
- Create: `apps/mobile/src/screens/circle/person-row.tsx` (`PersonRow` moved out of `circle.tsx`)
- Create: `apps/mobile/src/screens/circle/people-search.tsx` (`usePeopleSearch`, `PersonResultRow` moved out of `screens/chats/new-chat.tsx`)
- Create: `apps/mobile/src/screens/circle/member-facts.ts`
- Create: `apps/mobile/src/screens/circle/members.tsx`, `requests.tsx`, `activity.tsx`, `circle-tab.tsx`
- Delete: `apps/mobile/src/screens/circle/circle.tsx`
- Modify: `apps/mobile/src/screens/chats/new-chat.tsx` (use `usePeopleSearch(query, 'both')` and `PersonResultRow`)
- Modify: `apps/mobile/src/screens/settings/settings.tsx` (remove the Circle `ListRow` and the now-unused `useIncomingCount` import)

**Interfaces:**
- Consumes: Task 1 (filters, sorts, scopes, sections, texts, `memberFacts`, `shareUsernameText`), Task 2 (`useCircleActivity`, `useUnseenActivity`), existing `useCircle`, `useIncomingCount`, `useCircleChange` (`screens/circle/circle-action.tsx`), `useBlocks`, `dial` (`@/calls/runtime`), `useChatData` (`@/engine/chat-store`), `useChatRuntime`, `useReach` (`@/engine/reach`).
- Produces:
  ```ts
  // people-search.tsx
  export interface Found extends CirclePerson { circle: CircleState }
  export function usePeopleSearch(query: string, scope: SearchScope): { results: Found[]; searching: boolean; error: string | undefined };
  export function PersonResultRow(props: { person: Found; self: string | undefined; navigation?: 'push' | 'replace' }): ReactNode; // how Message opens the chat; default 'push'
  // member-facts.ts
  export function useMemberFacts(): ReadonlyMap<string, MemberFacts>;
  // circle-tab.tsx
  export function CircleTabScreen(): ReactNode; // reads ?section=members|requests|activity (also accepts the old ?tab=requests)
  ```

Behaviour:
- Header: `TabHeader title="Circle"` with a gear `IconButton` (label `Circle settings`) → `router.push('/circle-settings')` (route added in Task 4).
- Search field (`Name, @username or email`) under the header. While it has text: the scope `Segmented` (`SEARCH_SCOPES`, default `both`) and the results (`PersonResultRow`, which opens a chat with `push` from the tab, `replace` from New chat) replace the sections. `SCOPE_OFFLINE_NOTE` shows when the scope needs the server and `useReach()` is not online.
- Without text: the sections `Segmented` (`CIRCLE_SECTIONS`; the Requests label carries `· N` when there are incoming requests; Activity carries `·` dot count when unseen).
- **Members** (`FlatList`, up to 1,000 rows): filter `Chip`s (`CIRCLE_FILTERS`, each with its count) and a sort `Chip` that opens an `ActionSheet` of `CIRCLE_SORTS`. Row = `PersonRow` (tap → `/contact/[userId]`) with a `Message` `Button` (`openDirectConversation` then push `/chat/[conversationId]`) and a ⋯ `IconButton` opening an `ActionSheet`: `Profile`, `Voice call` (`dial(userId, false)` then push `/call`), `Remove from circle` (the existing confirmation `Alert` text), `Block` (the existing confirmation). Empty circle → today's `EmptyState` with an `Invite people` button that fills the search scope `others` and focuses the field.
- **Requests**: today's *Waiting for you* and *Sent by you* lists (moved), each request row's detail adds `requestAgeText`. At the top: `Invite people` (same as above) and `Share my username` (`Share.share({ message: shareUsernameText(username) })` from `react-native`; hidden when the account has no username).
- **Activity**: `expiringRequests` first (derived, not stored), then `entries` (avatar, `circleActivityText`, relative time). Tapping an entry: `request` → Requests section; others → `/contact/[userId]`. Opening this section calls `markSeen()`. Empty → `EmptyState` `No changes yet` / `When someone asks to join your circle, accepts your request or leaves it, it shows here.`
- Tab badge in `FloatingTabBar`: a small count bubble on the Circle icon = `useIncomingCount()`; when that is 0 and `useUnseenActivity() > 0`, a dot. Accessibility label `Circle, N requests` / `Circle, new activity`.
- `useMemberFacts`: conversations from `useChatData((s) => s.entries)`; groups from `runtime.engine.getGroup(conversationId)` for each `kind === 'group'` conversation, read in an effect when the list of group IDs changes (not during render), kept in state.

- [ ] **Step 1: Load the Expo skill.** Invoke `expo:expo-overview` (CLAUDE.md: before touching `apps/mobile`).
- [ ] **Step 2: Move without changing behaviour.** Extract `PersonRow` and `usePeopleSearch`/`PersonResultRow`; switch New chat to them. Run `pnpm --filter @pingdost/mobile typecheck` → clean.
- [ ] **Step 3: Build the tab** (routes, tab bar, badge, `CircleTabScreen`, sections, `useMemberFacts`), delete the old screen and route, remove the Settings row.
- [ ] **Step 4: Check.** `pnpm --filter @pingdost/mobile typecheck`, `lint`, `test` → clean. With Metro running (`pnpm --filter @pingdost/mobile start`), fetch `http://127.0.0.1:8081/apps/mobile/src/app/(app)/(tabs)/(circle)/circle.bundle?platform=android&dev=true` (URL-encode the parentheses) → HTTP 200, no `SyntaxError`/`UnableToResolveError`. Grep the repo for `'/circle'` pushes and confirm each still lands on the tab (`?tab=requests` → Requests section).
- [ ] **Step 5: Commit.** `git commit -m "circle tab: phone tab with search, members, requests and activity"`

---

### Task 4: Phone: Circle settings

**Files:**
- Create: `apps/mobile/src/settings/privacy-toggle.ts` (the optimistic toggle lifted out of `screens/settings/privacy.tsx`)
- Modify: `apps/mobile/src/screens/settings/privacy.tsx` (use it)
- Create: `apps/mobile/src/screens/circle/circle-settings.tsx`
- Create: `apps/mobile/src/app/(app)/circle-settings.tsx`, `apps/mobile/src/app/(app)/circle-photo.tsx` (renders `AvatarPrivacyScreen`)
- Modify: `apps/mobile/src/app/(app)/_layout.tsx` (`circle-settings` title `Circle settings`; `circle-photo` title `Profile picture`)

**Interfaces:**
- Consumes: Task 2 prefs fields; `useNotificationPrefs`; `useAccount`; `avatarVisibilitySummary`.
- Produces: `export function usePrivacyToggle(): { privacy: PrivacyPrefs | null; error: string | null; toggle(key: keyof PrivacyPrefs, value: boolean): Promise<void> }`; `export function CircleSettingsScreen(): ReactNode`.

Content (`Screen`, `ListSection`s with `ListRow` + `Toggle` accessory):
- **Notifications**: `New requests` / `When someone asks to join your circle` (`circleRequests`); `Accepted requests` / `When someone accepts your request` (`circleAccepted`).
- **Privacy**: `Find me by name`, `Find me by email` (same titles and subtitles as `privacy.tsx`, through `usePrivacyToggle`); `Profile picture` with `avatarVisibilitySummary(...)` → `/circle-photo`.
- Footer text: today's circle explainer from the old screen ("Only people in your circle can message you, … deletes the account.") plus `Activity is kept only on this phone, for 30 days.`

- [ ] **Step 1: Lift `usePrivacyToggle`**, switch `privacy.tsx` to it; `pnpm --filter @pingdost/mobile typecheck` → clean.
- [ ] **Step 2: Build the screen and routes.**
- [ ] **Step 3: Check.** `typecheck`, `lint`, `test` clean; the Metro bundle URL for `(app)/circle-settings` → 200.
- [ ] **Step 4: Commit.** `git commit -m "circle tab: phone circle settings"`

---

### Task 5: Web data: activity in the leader, the notification switch

**Files:**
- Modify: `apps/web/src/chat/store.ts` (`circleActivity: CircleActivityEntry[]`, default `[]`; reuse chat-core `CircleLists`/`personName` where the local copies duplicate them)
- Modify: `apps/web/src/chat/leader.ts` (`loadCircle` diffs and stores activity; `sharePrefs` sends it)
- Modify: `apps/web/src/chat/bus.ts` (`activity: CircleActivityEntry[]` on the `prefs` message), `apps/web/src/chat/start.ts` (followers set it)
- Create: `apps/web/src/sw/circle-pref.ts`, `apps/web/src/sw/circle-pref.test.ts`
- Modify: `apps/web/src/sw/sw.ts` (gate the `circle` notification)
- Create: `apps/web/src/features/circle/activity-seen.ts`

**Interfaces:**
- Consumes: Task 1 `circleActivity`, `mergeCircleActivity`, `unseenCircleActivity`.
- Produces:
  ```ts
  // sw/circle-pref.ts (uses only the indexedDB global: valid in the page and the worker)
  export function readCircleNotify(): Promise<boolean>; // default true
  export function writeCircleNotify(on: boolean): Promise<void>; // DB 'pingdost-sw', store 'prefs', key 'circleNotify'
  // features/circle/activity-seen.ts (localStorage 'pingdost.circle-seen', per browser)
  export function useUnseenActivity(): number;
  export function markActivitySeen(): void;
  ```

Rules:
- `loadCircle`: `before` = `useChat.getState().circle`, else the cached `app.circle` setting, else `null`; after a successful fetch, `added = circleActivity(before, circle, Date.now())`; `next = mergeCircleActivity(current, added, now)`; set `useChat.circleActivity`, save it as the sealed setting `app.circle_activity` (JSON), and on start read that setting once before the first fetch. Offline: keep the cached activity.
- `sw.ts`: for `kind === 'circle'`, `if (!(await readCircleNotify())) return;` before `showNotification`.

- [ ] **Step 1: Write the failing test** `circle-pref.test.ts` (`import 'fake-indexeddb/auto'`): default `true`; `writeCircleNotify(false)` then `readCircleNotify()` → `false`; back to `true`.
- [ ] **Step 2: Run.** `pnpm --filter @pingdost/web exec vitest run src/sw/circle-pref.test.ts` → FAIL.
- [ ] **Step 3: Implement** `circle-pref.ts`, the SW gate, the store/leader/bus/start changes, `activity-seen.ts`.
- [ ] **Step 4: Run.** `pnpm --filter @pingdost/web test`, `typecheck`, `lint` → clean (the SW is checked by its own tsconfig in `typecheck`).
- [ ] **Step 5: Commit.** `git commit -m "circle tab: web activity and circle notification switch"`

---

### Task 6: Web: Circle in the dock, the page and its settings

**Files:**
- Modify: `apps/web/src/shell/app-shell.tsx` (Circle second in `TABS`: `{ to: '/circle', label: 'Circle', icon: UsersRound, match: (p) => p.startsWith('/circle') }`; badge like the phone's)
- Create: `apps/web/src/features/circle/people-search.tsx` (`usePeopleSearch`, `PersonResultRow` moved out of `features/chats/new-chat.tsx`; New chat uses them)
- Create: `apps/web/src/features/circle/member-facts.ts` (`useMemberFacts` from `useConversations` + `client.getGroup`)
- Create: `apps/web/src/features/circle/members.tsx`, `requests.tsx`, `activity.tsx`, `circle-settings-page.tsx`
- Rewrite: `apps/web/src/features/circle/circle-page.tsx`
- Create: `apps/web/src/shell/privacy-toggle.ts` (`savePrivacy` lifted from `settings-page.tsx`)
- Modify: `apps/web/src/shell/settings-page.tsx` (remove the Circle card; use `savePrivacy`)
- Modify: `apps/web/src/app.tsx` (route `circle/settings` → `CircleSettingsPage`)

**Interfaces:**
- Consumes: Tasks 1 and 5; `useCircleChange`/`CircleAction` (`circle-action.tsx`), `useChatClient`, `useConversations`, the calls runtime's dial (as `call-buttons.tsx` uses it), `reach.ts`.
- Produces: `export function usePeopleSearch(query: string, scope: SearchScope): { results: Found[]; searching: boolean; error: string | undefined }`; `export function savePrivacy(key: keyof PrivacyPrefs, value: boolean): Promise<string | undefined>` (error text or undefined); `export function CircleSettingsPage(): ReactNode`.

Same content and copy as Tasks 3–4, web-style: an `h1` `Circle` with a settings link (`aria-label="Circle settings"`) to `/circle/settings`; search with the scope `Segmented` while typing; sections `Segmented` (`?section=` in the URL, `?tab=requests` still works); members with filter `Chip`s, a sort `<select>` or `Menu`, row buttons `Message` and a ⋯ `Menu` (Profile → `/contact/:userId`, Voice call, Remove, Block, with the existing `Dialog` confirmation); requests with `Invite people` and `Share my username` (`navigator.share` when present, else copy to the clipboard and say `Copied`). Circle settings page: one switch `Circle notifications` / `New and accepted requests while PingDost isn't open in a tab` (`writeCircleNotify`; hidden when `pushState()` is `unsupported`), `Find me by name` / `Find me by email` via `savePrivacy`, and `Profile picture: <summary>` linking to `/settings`. The `/circle/settings` path keeps the Circle tab active.

- [ ] **Step 1: Move without changing behaviour** (`usePeopleSearch`, `PersonResultRow`, `savePrivacy`); `pnpm --filter @pingdost/web typecheck` → clean.
- [ ] **Step 2: Build the dock entry, page, sections, settings page and route; remove the Settings card.**
- [ ] **Step 3: Check.** `pnpm --filter @pingdost/web test`, `typecheck`, `lint`, `build` → clean. In Chrome on `pnpm --filter @pingdost/web dev` (paired with `sim-client phone`, `sim-client peer` in the circle): the dock shows five tabs with the badge; search *My circle*/*Others*/*Both*; each filter and sort; Message opens the chat; Remove asks first; a peer request appears in Requests and Activity; settings switches persist across a reload. Light and dark scheme, narrow and wide window.
- [ ] **Step 4: Commit.** `git commit -m "circle tab: web dock entry, page and settings"`

---

### Task 7: Records and final checks

**Files:**
- Modify: `docs/CHANGES.md` (new top entry `2026-12-13 — Circle tab`: what changed, follow-up to Phases 37/38, not a new phase; no REQ deviation; affects 37, 38; phone needs no new native build)
- Modify: `docs/decisions/0041-circles.md` (amendment 2026-12-13: Circle tab, device-only Activity, notification switches, the web limitation below)
- Modify: `docs/phases/phase-37-circles.md` (handoff note pointing at the CHANGES entry)
- Modify: `CLAUDE.md` (one line under Design system or a Circle bullet: rules in `chat-core` `circle.ts`, phone `screens/circle/*` + `(tabs)/(circle)`, web `features/circle/*`, activity settings `circle_activity` / `app.circle_activity`)
- Modify: `docs/PROGRESS.md` (new top entry)

- [ ] **Step 1: Write the records.** Note the web limitation honestly: with **Circle notifications** off and no PingDost tab visible, Chrome may show its own generic "updated in the background" notice for a circle push, because the push itself can't be skipped without a server setting.
- [ ] **Step 2: Full checks.** `pnpm lint`, `pnpm typecheck`, `pnpm test` → clean (report any failure with its output).
- [ ] **Step 3: Commit.** `git commit -m "circle tab: records"`
- [ ] **Step 4: Tell the user the device checks** they must do on the phone (tab bar fits five labels on their screen, badge, Share my username opens the share menu, notification switches silence a request from `sim-client peer --dial-user`).
