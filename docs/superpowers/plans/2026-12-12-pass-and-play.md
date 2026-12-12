# Pass and play Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Several people play Ludo, Tic-Tac-Toe, Connect Four, Dots and Boxes, Snakes and Ladders or Chess on one phone or browser, passing it between turns, offline, on both apps.

**Architecture:** A new seat kind `player` (a person sharing this device) lets the existing solo controllers (`TurnController`, `LudoController`) wait for a tap on every such seat instead of thinking for it; `view.you` stays −1, so result lines name the winner and Chess keeps White at the bottom. Pass-and-play games get their own saves (`turn-pass.ts`, `ludo/pass.ts`), stores slices, routes and screens that reuse the solo boards. Boards accept taps from whoever's turn it is (`waiting` already implies the seat plays on this device in every mode).

**Tech Stack:** TypeScript, `@pingdost/games` (Vitest), Expo Router + NativeWind (phone), React 19 + React Router + Tailwind (web), zustand.

**Spec:** `docs/superpowers/specs/2026-12-12-pass-and-play-design.md`

## Global Constraints

- Pass-and-play games: `ludo`, `tic-tac-toe`, `connect-four`, `dots-and-boxes`, `snakes-and-ladders`, `chess`. Players: 2 to the catalog's `maxPlayers` (Ludo, Snakes and Ladders, Dots and Boxes 2–4; the others 2).
- No card games (Last Card, Call Bridge, Poker, 29); no computer players in pass and play; pass-and-play games never touch the stats book.
- Names: trimmed, at most 20 characters (code points, never a split emoji), blank → "Player N".
- The choice is labelled **Pass and play** everywhere.
- Leaving only pauses; a new game over an unfinished one asks first and replaces it; nobody loses.
- Every UI change on both apps, through the design system (ui-tokens, `@/components/text`, `@/components/icon`, primitives, `useMotion`/`haptic`; web `pd-*` classes). No hardcoded colours or sizes.
- Controllers are created inside an effect, from the newest saved state.
- No new dependencies; no server, wire or engine changes.
- ESLint: `console.*` only behind `__DEV__` / `import.meta.env.DEV`; never name anything after a JS built-in; fix import order with `eslint --fix`.
- Commit each task with a `pass and play: …` message ending in `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`. Do not push.

## Review Focus

1. A late save from a game that "New game" already replaced overwrites the new game → saves carry `startedAt` and are ignored when it differs (Task 4, web store test).
2. A double tap on the die or a piece fires two rolls/moves → the controller acts once (Task 1 test).
3. Leaving mid-move and coming back resumes the right player's step from the saved state (Task 1 Ludo restore test).
4. Names with emoji, only spaces, or > 20 characters → cut by code point, defaults shown (Task 2 test).
5. A garbled or older pass save (seat count or colours not matching its options) is dropped, never crashes the Games tab (Task 2 tests).

---

### Task 1: People sharing a device in the controllers

**Files:**
- Modify: `packages/games/src/core/types.ts`, `packages/games/src/core/turn-controller.ts`, `packages/games/src/ludo/controller.ts`
- Test: `packages/games/src/core/turn-controller.test.ts`, `packages/games/src/ludo/controller.test.ts`

**Interfaces:**
- Produces: `SeatKind = 'you' | 'computer' | 'friend' | 'player'`; `playsHere(kind: SeatKind | undefined): boolean` (true for `you` and `player`). Both controllers: a seat whose kind `playsHere` waits for input (`waiting` `'you'` / `'you-roll'` / `'you-move'`); `view.you = seats.indexOf('you')` (−1 in pass and play); the constructor throws `'a game on this device needs a person in it'` when no seat `playsHere`; `resign()` forfeits `you`, or the current seat when `you < 0`; `onOver` is called only when `you >= 0`.

- [ ] **Step 1: Write the failing tests** (in `turn-controller.test.ts`, a new `describe('pass and play')`; seats `['player','player']`, fake timers, `FAST_TURN_PACE`)

```ts
it('waits for every person in turn and never reports a result', async () => {
  // TIC_TAC_TOE.setup(2, TIC_TAC_TOE.defaultSettings, 0); onOver = vi.fn()
  expect(controller.getView().you).toBe(-1);
  expect(controller.getView().waiting).toBe('you');
  controller.move(controller.getView().legal[0]!);
  await vi.advanceTimersByTimeAsync(1_000);
  expect(controller.getView().state.current).toBe(1);
  expect(controller.getView().waiting).toBe('you');
  // play legal[0] until waiting === 'over' (rounds: 1 setting if the game has rounds)
  expect(onOver).not.toHaveBeenCalled();
});
it('rolls once for a double tap (Snakes and Ladders)', () => {
  controller.roll(); controller.roll();
  expect(controller.getView().waiting).toBe('rolling');
  // after the roll's step: exactly one 'roll' step was saved (onState called once per step)
});
it('resign hands Chess to the other player', () => {
  controller.resign(); // current seat 0
  expect(controller.getView().state.ranks).toEqual([2, 1]);
  expect(controller.getView().state.left[0]).toBe(true);
});
it('refuses a game with nobody on this device', () => {
  expect(() => new TurnController({ ..., seats: ['computer', 'computer'] })).toThrow('a person');
});
```

In `ludo/controller.test.ts`:

```ts
it('pass and play: four people roll and move in turn to the end', () => {
  // setupLudo(['red','green','yellow','blue']), seats ['player','player','player','player']
  // loop like finish(): roll on 'you-roll', move movable[0] on 'you-move'; record each seat seen at 'you-roll'
  expect(seenRolling).toEqual(new Set([0, 1, 2, 3]));
  expect(view.waiting).toBe('over');
  expect(onOver).not.toHaveBeenCalled();
});
it('pass and play: a game saved mid-move resumes on that player’s move', () => {
  // a state with phase 'move', current 2, die 6, a piece of seat 2 out
  expect(view.waiting).toBe('you-move');
  expect(view.state.current).toBe(2);
  expect(view.movable.length).toBeGreaterThan(0);
});
```

- [ ] **Step 2: Run them to see them fail**

Run: `pnpm --filter @pingdost/games exec vitest run src/core/turn-controller.test.ts src/ludo/controller.test.ts`
Expected: FAIL (`'player'` is not a `SeatKind`; the constructors throw "needs the user").

- [ ] **Step 3: Implement** `playsHere` in `core/types.ts` and the controller changes listed under Interfaces. `TurnController.move/roll` accept when `waiting === 'you'` and `playsHere(seats[state.current])`; `LudoController.#afterRoll` / `#settle` use `playsHere(seats[state.current])` in place of `state.current === you`, and the "only computer players" throw becomes `seats[state.current] !== 'computer'` after the `playsHere` branch.

- [ ] **Step 4: Run the two files, then the whole package**

Run: `pnpm --filter @pingdost/games exec vitest run src/core/turn-controller.test.ts src/ludo/controller.test.ts`, then `pnpm --filter @pingdost/games test`
Expected: PASS (solo and friends behaviour unchanged).

- [ ] **Step 5: Commit** `pass and play: people sharing a device in the game controllers`

### Task 2: Pass-and-play games, saves and wording

**Files:**
- Create: `packages/games/src/core/turn-pass.ts`, `packages/games/src/ludo/pass.ts`
- Modify: `packages/games/src/core/catalog.ts` (`passAndPlay: boolean` on every entry, true for the six), `core/turn-labels.ts`, `ludo/labels.ts`, `ludo/solo.ts` (extract `restoreLudoState(raw: unknown): LudoState | null` from `restoreLudoSolo`), `index.ts`; `packages/chat-core/src/connection.ts` + `connection.test.ts`
- Test: create `packages/games/src/core/turn-pass.test.ts`, `packages/games/src/ludo/pass.test.ts`

**Interfaces:**
- Consumes: Task 1's `'player'` seat kind.
- Produces (`core/turn-pass.ts`):
  - `PASS_NAME_MAX = 20`, `PASS_MAX_PLAYERS = 4`; `type PassGameId = 'ludo' | 'tic-tac-toe' | 'connect-four' | 'dots-and-boxes' | 'snakes-and-ladders' | 'chess'`; `isPassGame(id: string): id is PassGameId` (from `catalogEntry(id).passAndPlay`); `PASS_GAME_IDS: readonly PassGameId[]` (catalog order).
  - `cleanPassName(raw: unknown): string` (trim, first 20 code points, non-string → `''`); `normalizePassNames(raw: unknown): string[]` (always length 4); `passName(names: readonly string[], index: number): string` (`names[index]` if non-blank, else `Player ${index + 1}`); `passSeats(count: number): SeatKind[]`.
  - `passSummary(names: readonly string[], players: number, current: number): string` → `Pass and play with Asha and Ravi · Ravi's turn` (three or four: `Asha, Ravi and Mo`).
  - `interface TurnPassOptions { players: number; names: string[]; settings: unknown }`; `interface TurnPassGame { version: 1; game: TurnGameId; mode: 'pass'; options: TurnPassOptions; first: number; state: TurnCore; startedAt: number }`.
  - `defaultTurnPassOptions(rules)`, `normalizeTurnPassOptions(rules, raw)` (players: integer clamped to `rules.minPlayers..rules.maxPlayers`, else min; names via `normalizePassNames`), `createTurnPass(rules, options, now, first = 0, random = cryptoRandom()): TurnPassGame` (throws for a game that is not `isPassGame`; starter `first % players`, no `firstSeat`; applies `rules.soloSetup`), `restoreTurnPass(rules, raw): TurnPassGame | null`.
- Produces (`ludo/pass.ts`):
  - `interface LudoPassOptions { players: number; color: LudoColor; names: string[]; settings: LudoSettings }`, `DEFAULT_LUDO_PASS` (2 players, red), `interface LudoPassGame { version: 1; game: 'ludo'; mode: 'pass'; options: LudoPassOptions; first: number; state: LudoState; startedAt: number }`.
  - `ludoPassColors(options): LudoColor[]` (= `colorsFor(players, color)`; index = player number), `normalizeLudoPassOptions(raw)`, `createLudoPass(options, now, first = 0)` (first roller: player `first % players`), `restoreLudoPass(raw)` (null unless the state's colours are exactly `ludoPassColors(options)`), `ludoPassPlayer(game, seat): number` (player number of a seat), `ludoPassName(game, seat): string`.
- Produces (labels): `turnPassStatus(rules, view, names): string`; `ludoPassStatus(view, names): string`; `ludoRollNote(view, names?)` (names override "You"/colour).
- Produces (chat-core): `gamesOfflineNotice('offline').detail` = `Games against the computer and pass and play work as usual. Games with friends need an internet connection.`

- [ ] **Step 1: Write the failing tests**

```ts
// turn-pass.test.ts
expect(isPassGame('chess')).toBe(true); expect(isPassGame('poker')).toBe(false);
expect(PASS_GAME_IDS).toEqual(['ludo','tic-tac-toe','connect-four','dots-and-boxes','snakes-and-ladders','chess']);
expect(cleanPassName('  Asha  ')).toBe('Asha');
expect(cleanPassName('x'.repeat(25))).toHaveLength(20);
expect(Array.from(cleanPassName('😀'.repeat(21)))).toHaveLength(20);   // no split emoji
expect(passName(['', '   '], 1)).toBe('Player 2');
expect(normalizePassNames(['A', 7])).toEqual(['A', '', '', '']);
expect(normalizeTurnPassOptions(SNAKES_AND_LADDERS, { players: 9 }).players).toBe(4);
expect(normalizeTurnPassOptions(SNAKES_AND_LADDERS, { players: 2.5 }).players).toBe(2);
// every pass turn game × every count: seats = players, current = first % players
expect(createTurnPass(SNAKES_AND_LADDERS, opts(3), 0, 3).state.current).toBe(0);
expect(chessSideOf(createTurnPass(CHESS, opts(2), 0, 0).state as ChessState, 0)).toBe('white');
expect(chessSideOf(createTurnPass(CHESS, opts(2), 0, 1).state as ChessState, 1)).toBe('white');
expect((createTurnPass(DOTS_AND_BOXES, { ...opts(2), settings: { size: 5, walls: 'lots' } }, 0).state as DotsState).lines).toContain(DOTS_WALL);
expect(() => createTurnPass(LAST_CARD, opts(2), 0)).toThrow();
expect(restoreTurnPass(TIC_TAC_TOE, JSON.parse(JSON.stringify(game)))).toEqual(game);
expect(restoreTurnPass(TIC_TAC_TOE, { ...game, mode: undefined })).toBeNull();
expect(restoreTurnPass(SNAKES_AND_LADDERS, { ...snakes, options: { ...snakes.options, players: 4 } })).toBeNull(); // state has 3
expect(passSummary(['Asha', 'Ravi'], 2, 1)).toBe("Pass and play with Asha and Ravi · Ravi's turn");
expect(passSummary(['Asha', '', 'Mo'], 3, 1)).toBe("Pass and play with Asha, Player 2 and Mo · Player 2's turn");
// turnPassStatus on fresh TurnControllers with seats passSeats(n), names ['Asha','Ravi']
expect(turnPassStatus(TIC_TAC_TOE, view, names)).toBe("Asha's turn");
expect(turnPassStatus(SNAKES_AND_LADDERS, view, names)).toBe("Asha's turn: roll the die");
// a finished draw → "It's a draw"; a Chess resign by seat 0 → "Ravi won"

// ludo/pass.test.ts
expect(ludoPassColors({ ...DEFAULT_LUDO_PASS, players: 2, color: 'green' })).toEqual(colorsFor(2, 'green'));
const game = createLudoPass({ players: 3, color: 'yellow', names: ['A', 'B', 'C', ''], settings }, 0, 1);
expect(game.state.players[game.state.current]!.color).toBe(ludoPassColors(game.options)[1]);
expect(ludoPassName(game, seatOf(game.state, 'yellow'))).toBe('A');
expect(restoreLudoPass(JSON.parse(JSON.stringify(game)))).toEqual(game);
expect(restoreLudoPass({ ...game, options: { ...game.options, color: 'red' } })).toBeNull();
expect(ludoPassStatus(controllerView, (s) => ludoPassName(game, s))).toBe("B's turn: roll the dice");
```

- [ ] **Step 2: Run to see them fail**

Run: `pnpm --filter @pingdost/games exec vitest run src/core/turn-pass.test.ts src/ludo/pass.test.ts`
Expected: FAIL (modules missing).

- [ ] **Step 3: Implement** the two modules, the catalog flag and the labels. `turnPassStatus`: over → `turnResultLine(state, -1, names, rules)`; else `rules.note?.(state, -1, names)` if any; `you` → `${name}'s turn` (dice: `${name}'s turn: roll the die`); `rolling` → `${name} is rolling…`; `moving` → `${names(last?.seat ?? current)} played`; otherwise `${name}'s turn`. `ludoPassStatus`: over → `${name of standings[0]} won` (`Game over` if none); `you-roll` → `${name}'s turn: roll the dice`; `you-move` → `${name}: pick a piece to move`; `rolling`/`moving` → `${name} is rolling…`/`is moving…`; `computer` → `${name}'s turn`. Export all from `index.ts`. Update the chat-core notice and its test (`toContain('pass and play work as usual')`).

- [ ] **Step 4: Run** the two files, `pnpm --filter @pingdost/games test`, `pnpm --filter @pingdost/chat-core test`, `pnpm turbo run typecheck lint --filter=@pingdost/games --filter=@pingdost/chat-core`
Expected: PASS.

- [ ] **Step 5: Commit** `pass and play: games, saves and wording`

### Task 3: Boards take the current player's taps (both apps)

**Files:**
- Modify: phone `apps/mobile/src/screens/games/ludo/pieces.tsx`, `ludo/ludo-screen.tsx` (hooks), `turn/turn-parts.tsx`; web `apps/web/src/features/games/ludo/board.tsx`, `ludo/ludo-page.tsx` (hooks), `turn/turn-parts.tsx`

**Interfaces:**
- Produces: phone `useEventHaptics(view, everyone = false)`, `useGameSounds(view, pace, moves, everyone = false)` (exported from `ludo-screen.tsx`), `useTurnFeedback(rules, view, pace, moves, everyone = false)`; web the same hook names in `ludo-page.tsx` / `turn/turn-parts.tsx` with an `everyone = false` last parameter. `everyone`: captures/home/closed boxes buzz for any player, and the end plays the win sound (not for a draw) with a `success` haptic.

- [ ] **Step 1: Change the tap gates.** Ludo piece `movable` = `piece.seat === state.current && movable.includes(piece.token)` (drop `you`); `TurnDie` `ready={waiting === 'you'}`. (`waiting` is `you*` only when the current seat plays on this device, in solo, friends and pass and play: `turn-net-controller.ts` / `ludo/network-controller.ts` `#settledWaiting`.)
- [ ] **Step 2: Add the `everyone` parameter** to the hooks above.
- [ ] **Step 3: Verify**

Run: `pnpm turbo run typecheck lint --filter=@pingdost/mobile --filter=@pingdost/web` and `pnpm --filter @pingdost/mobile test`, `pnpm --filter @pingdost/web test`
Expected: PASS.

- [ ] **Step 4: Commit** `pass and play: boards take the current player's taps`

### Task 4: Stores and routes with play screens (phone and web)

**Files:**
- Modify: phone `apps/mobile/src/db/settings.ts` (`gamePass: 'game_pass'`), `apps/mobile/src/games/store.ts`, `apps/mobile/src/app/(app)/_layout.tsx`; web `apps/web/src/features/games/store.ts`, `apps/web/src/app.tsx`
- Create: phone `apps/mobile/src/app/(app)/game/pass.tsx`, `apps/mobile/src/screens/games/pass/turn-pass-screen.tsx`, `pass/ludo-pass-screen.tsx`; web `apps/web/src/features/games/pass/pass-page.tsx`, `pass/turn-pass-view.tsx`, `pass/ludo-pass-view.tsx`
- Modify: phone `screens/games/confirm-quit.ts` (add `confirmAction(title, message, confirm, run)`; `confirmQuit` calls it)
- Test: create `apps/web/src/features/games/store.test.ts`

**Interfaces:**
- Consumes: Task 2's pass modules, Task 3's hooks, the solo screens' `ResultPanel`/`RulesSheet` (phone `turn-solo-screen.tsx`) and `ResultDialog`/`RulesDialog` (web `turn-page.tsx`), boards, `PlayerPanel`, `LudoPieces`, `YardGlow`.
- Produces (both stores): state `ludoPassSetup: LudoPassOptions`, `turnPassSetups: Partial<Record<TurnGameId, TurnPassOptions>>`, `passNames: string[]` (in the prefs save), `ludoPass: LudoPassGame | null`, `turnPass: Partial<Record<TurnGameId, TurnPassGame>>` (phone key `game_pass`, web `pingdost.game-pass`, value `{ ludo, turn }`); actions `startLudoPass(options, first?)`, `saveLudoPassState(startedAt, state)`, `startTurnPass(game, options, first?)`, `saveTurnPassState(game, startedAt, state)` (both saves ignore a different `startedAt`; phone saves through `persistSoon`); helpers `ludoPassSetupOf(state)` / `turnPassSetupOf(state, game)` returning the remembered setup with `names: passNames`. Starting copies the names into `passNames` and never calls `record`.
- Produces (routes): phone `/game/pass?game=<id>` (Stack title "Game"); web `/games/pass/:game` (before `games/:game/setup`). Both pick the Ludo or turn screen by id; an id that is not `isPassGame` shows the same empty state as a missing game.

- [ ] **Step 1: Write the failing web store test**

```ts
it('starts, saves and replaces pass games without touching the record', () => {
  const g = useGames.getState().startTurnPass('tic-tac-toe', { players: 2, names: ['Asha', 'Ravi'], settings: {} });
  const old = g.startedAt;
  vi.setSystemTime(old + 10);
  const next = useGames.getState().startTurnPass('tic-tac-toe', g.options, 1);
  useGames.getState().saveTurnPassState('tic-tac-toe', old, { ...g.state, turns: 99 });
  expect(useGames.getState().turnPass['tic-tac-toe']).toEqual(next);
  expect(next.state.current).toBe(1);
  expect(useGames.getState().stats).toEqual({});
  expect(useGames.getState().passNames.slice(0, 2)).toEqual(['Asha', 'Ravi']);
});
```

- [ ] **Step 2: Run it to see it fail**: `pnpm --filter @pingdost/web exec vitest run src/features/games/store.test.ts` → FAIL.
- [ ] **Step 3: Implement both stores** as listed (mirror the solo slices; restore with `restoreTurnPass` / `restoreLudoPass` for every id in `PASS_GAME_IDS`).
- [ ] **Step 4: Implement the play screens.** Turn screen = the solo screen's structure with: seats `passSeats(players)`, `you` −1 everywhere, names `passName(options.names, seat)` into `PlayersStrip`/boards/result, status `turnPassStatus`, no `onOver`, hooks with `everyone`. Ludo screen: rotation `rotationFor(options.color)`, panels get `name={ludoPassName(game, seat)}`, status `ludoPassStatus`, note `ludoRollNote(view, name)`, result lists `standings` with names. Result actions: **Play again** (`start…Pass(game, options, (first + 1) % players)`), **New game** (to the setup), **See the board** (turn) / **Back to Games** (Ludo). Menu: New game, Rules, game sounds, and for Chess while unfinished **Resign** (`${current} resigns, and ${other} wins.` via `confirmAction` / the web confirm dialog). Empty state: title "No game in progress", message "Set up a game to play with people next to you.", button "Set up a game" → pass setup.
- [ ] **Step 5: Verify**: the store test, `pnpm turbo run typecheck lint --filter=@pingdost/mobile --filter=@pingdost/web` (start Metro once with file watching if typed routes are stale) → PASS.
- [ ] **Step 6: Commit** `pass and play: saves and play screens`

### Task 5: Setup screens and the Games tab (phone and web)

**Files:**
- Create: phone `apps/mobile/src/app/(app)/game/pass-setup.tsx`, `apps/mobile/src/screens/games/pass/pass-setup.tsx`; web `apps/web/src/features/games/pass/pass-setup-page.tsx`
- Modify: phone `screens/games/ludo/ludo-setup.tsx` (export `LudoColorPicker({ value, onChange, title })` and `LudoRulesSection({ settings, onChange })` from the existing markup), `screens/games/games-home.tsx`, `components/icon.tsx` (`ArrowLeftRightIcon`), `app/(app)/_layout.tsx` (`game/pass-setup`, title "Pass and play"); web `ludo/ludo-setup.tsx` (same two exports), `games-page.tsx`, `app.tsx` (`games/pass/:game/setup`)

**Interfaces:**
- Consumes: Task 4's store actions and routes; `TurnSettingsEditor` (phone `turn/turn-setup.tsx`, web `turn/turn-settings.tsx`).
- Produces: routes phone `/game/pass-setup?game=<id>`, web `/games/pass/:game/setup`.

- [ ] **Step 1: Setup screen** (one for all six games): **Players** `Segmented` 2…max (hidden when min = max); **Names**, one text field per player (placeholder `Player N`, max length 20, returns to the next field); Ludo: `LudoColorPicker` titled "Player 1's color" and a line "The others take the next corners."; the game's settings (`TurnSettingsEditor`, except Chess, which shows "Player 1 plays White. White moves first." instead of the side picker; Ludo `LudoRulesSection`); **While playing** (Game sounds; Ludo also Move by itself); **Start game**: when an unfinished pass game of this kind exists, confirm first ("Start a new game?", "Your unfinished game will be replaced.", "Start new game"), then start and replace the route with the play screen. Footer: "Pass and play runs only on this phone and needs no internet connection. Hand the phone to whoever's turn it is." (web: "this browser" / "the computer").
- [ ] **Step 2: Games tab**: game cards whose entry has `passAndPlay` get a full-width third button **Pass and play** (secondary, `ArrowLeftRight` icon) under Computer and Friends; Continue cards for unfinished pass games with `passSummary(...)` and a link to the play screen; the footer line becomes "Games against the computer and pass and play run only on this phone (web: in this browser), and your results stay here. PingDost keeps no record of the games you play."
- [ ] **Step 3: Verify**: `pnpm turbo run typecheck lint test --filter=@pingdost/mobile --filter=@pingdost/web`, `pnpm --filter @pingdost/web build` → PASS.
- [ ] **Step 4: Commit** `pass and play: setup screens and the Games tab`

### Task 6: Docs, full checks, device and browser checks

**Files:** `docs/CHANGES.md` (new top entry 2026-12-12 "Pass and play"), `docs/PROGRESS.md` (top entry), `docs/decisions/0049-*.md` (amendment: the `player` seat kind; computer players still only alone), `CLAUDE.md` (Games: one bullet on pass and play: files, routes, the `player` seat, no stats).

- [ ] **Step 1:** Write the docs.
- [ ] **Step 2:** `pnpm turbo run typecheck lint test --filter=@pingdost/games --filter=@pingdost/chat-core --filter=@pingdost/mobile --filter=@pingdost/web` and Prettier on changed files → PASS.
- [ ] **Step 3:** Web in Chrome (dev server): start each game in pass and play with 2 and with the most players, play several turns, leave and Continue, Play again, Chess resign, offline banner text.
- [ ] **Step 4:** Phone over USB (when authorized): the same on the device; record results honestly.
- [ ] **Step 5: Commit** `change: pass and play (several people on one device)`
