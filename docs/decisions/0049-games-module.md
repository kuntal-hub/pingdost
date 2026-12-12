# 0049 — Games module: games inside chats, E2EE moves, shared rules, fair dice, computer players only when alone

- **Status:** Accepted (Phase 41 builds the core and solo play; Phase 42 the wire, engine and friends)
- **Date:** 2026-11-21
- **Phase:** 41, 42 (43–47 add games on the same base)
- **Approved by user:** yes, the product choices (opponents, computer players, Ludo rules; CHANGES 2026-11-21). The technical choices need no approval.

## Context
The user asked for a games module: simple multiplayer games (Ludo first, then Tic-Tac-Toe, Chess, UNO, Call Bridge, Poker and more) played with friends inside a chat, a Games section (browse games, friends online, your games), and a play-with-computer mode with difficulty levels for every game. No game engines, nothing heavy, and no personal data shared. Rewards (coins, points) may come later.

Games are not in REQ. The rules that apply are the privacy promise (REQ §1, §5; ARCHITECTURE A10), Circles (ADR 0041: nobody can contact you without your consent), E2EE for everything users exchange (A5), and "no custom cryptography".

The user decided (2026-11-21):
1. **Opponents:** circle friends and group members only. No matchmaking with strangers.
2. **Computer players:** only when someone plays alone from the Games screen. They pick how many computer players (Ludo: 1–3) and the difficulty. Never in a game with friends. The rule holds for every game.
3. **Ludo defaults:** Ludo King-style classic. The host can change the toggles.

## Options considered
| Option | Pros | Cons | License | Cost |
|---|---|---|---|---|
| Server lobby and server-run games (authoritative state, matchmaking) | Easy fairness, timers, strangers | The server learns who plays whom and what; breaks Circles and the privacy promise | — | VPS load |
| **Moves as E2EE `Content` through the normal outbox (control fanout), rules checked by every client** | Same privacy as messages; works for offline players (mailbox) and over nearby/mesh; groups via Megolm; no server change | Old builds show placeholders; fairness needs care (dice) | — | none |
| Moves over the ephemeral channel (like call signals) | Nothing stored on the server even briefly | 1:1 only, online only, no nearby/mesh; a closed app loses the game | — | none |
| Dice rolled by the mover's own device | Simplest | A modified app picks its own rolls | — | — |
| **Hash commit-reveal dice (SHA-256 commitments)** | Neither the roller nor anyone else steers a roll; standard construction on an existing primitive | A player can stall after seeing a bad roll | — | — |
| Mental poker (commutative encryption) for cards | No trusted dealer | Custom cryptography (forbidden); slow | — | — |
| A game engine (Phaser, Unity, Godot, Skia game kits) | Effects, physics | Heavy bundles, native builds, nothing these board/card games need | various | — |
| **Plain views: react-native-svg + Reanimated on the phone, SVG/DOM on the web** | Already installed; light; themable through ui-tokens | More hand-written animation | MIT | none |

## Decision
1. **Games live in conversations.** A 1:1 chat or a group is the room; there are no other rooms. The server keeps no games, lobbies, results or stats, and cannot tell a game event from a message. Group members who don't take a seat can watch. Starting a game from the Games tab picks a chat (or opens the friend's 1:1 chat).
2. **Wire (Phase 42).** A new E2EE body `Content.game = 16` (`proto/pingdost/v1/games.proto`; padding keeps field 15):
   - `Game { game_id (16 B, the create event's message ID), seq, oneof event { create, join, start, turn, leave, end, emote } }`.
   - It is sent like a reaction: an engine **control fanout** through the normal outbox (Olm to the peer and one's own devices in 1:1; Megolm in groups). The mailbox delivers it to offline players, so a game can go on for hours or days. On phones it also travels over nearby and the mesh with no Internet (A4).
   - The receive path treats it as direct content: the circle drop (1:1) and the member check (Megolm) apply, as for text.
   - `create` also stores a chat row of the new message kind `game` (the invite card); every other event is stored only in the engine's game log (`GameRecord`, `GameEventRecord`), never as a bubble.
3. **Shared deterministic rules.** `@pingdost/games` is pure TypeScript with no React and no platform code. Each game is a `GameDefinition` (setup, current seat, legal moves, apply, result, bot). Every client checks every event and folds the log into the same state:
   - **Lobby:** `create` (host, game type, settings), then `join`s, then the host's `start`, which fixes the seats in order. A full table starts by itself; the host may start early with at least the minimum. Joins after `start` are ignored (the joiner watches).
   - **Turns:** `seq` = the number of turn events before it. Only the seat whose turn it is may send turn `seq`; events wait in a buffer until the gap fills, and duplicates are dropped by event ID.
   - **Leaving:** a leave takes effect at the leaver's next turn. Nobody can move past that turn without the leaver, so every client applies it at the same point. When fewer than the minimum remain, the game ends. The host can **End for everyone** at any time.
   - **Divergence:** every turn carries an 8-byte state hash (SHA-256 of the canonical state after the move). A mismatch or an illegal move marks the game *out of sync*; the UI offers End game. Nothing is ever repaired silently.
4. **A seat belongs to the device that joined** (the sender device ID, which Olm/Megolm authenticate). One's other devices (a linked browser) watch the game ("Playing on your phone"). There are no two-device races and no seat secrets to share between devices.
5. **Fair dice without a server** (Ludo, Snakes and Ladders, later dice games): a hash commitment scheme over `CryptoProvider.sha256` (sync on both platforms; no new primitive, no new dependency).
   - At `join` the seat device draws a 32-byte random seed and stores it with the join event in one engine-store write (sealed on the web). The seed never leaves the device.
   - The seat's i-th nonce is `SHA-256("pingdost/game/nonce/v1" ‖ seed ‖ i)`. Each of its events (join, turns) publishes `commit = SHA-256("pingdost/game/commit/v1" ‖ nonce)` for its next turn, and a fresh 16-byte random salt.
   - Roll j of turn k = an unbiased die (rejection sampling) from `SHA-256("pingdost/game/roll/v1" ‖ reveal_k ‖ salt_of_event_k−1 ‖ game_id ‖ k ‖ j)`, where `reveal_k` is the nonce behind the roller's last commitment. The roller committed before the previous salt existed, and the previous author chose the salt without knowing the reveal, so neither can steer the roll. Every client checks `SHA-256(ctx ‖ reveal) = commit` and recomputes the rolls.
   - Accepted limits: a player who dislikes a roll can stall (indistinguishable from someone who left the app); a modified app can see its own later rolls within the same turn. Both are fine for games among friends with nothing at stake.
   - Solo games roll with `crypto.getRandomValues`.
6. **Computer players only when alone.** Solo games run entirely on the device: the user's seat plus 1..max−1 computer seats at Easy, Medium or Hard. Friend games have only humans. Every game ships a bot with three levels, built in the rules package (heuristics and small searches; no engines or models).
7. **Rendering without a game engine.** Phone: `react-native-svg` for static boards (memoized), Reanimated for pieces and dice, `haptic()` and `useMotion()` so Motion and Haptics settings hold. Web: SVG attributes and React `style` (CSSOM; the CSP forbids only `<style>` elements and style attribute strings), `pd-*` motion classes in `styles.css` with Calm and Off. Colors come from `@pingdost/ui-tokens` `gameColors`. Each player color also has a shape so color-blind players can tell pieces apart.
8. **Stats stay on the device** (wins and games per game, in the encrypted settings). Rewards, coins or leaderboards would need a separate privacy decision: anything kept on the server would be a new record of who plays.
9. **Card games with hidden hands** (UNO, Call Bridge, Poker) need a way to deal cards nobody else can see. Mental poker is custom cryptography; the likely answer is a dealer device that shuffles and sends each hand over Olm one to one, with commitments revealed at the end. It is decided in Phase 45's ADR.
10. **Old builds** (before Phase 42) store each game event as an "Update PingDost" placeholder. That is accepted: there is no public release yet, and the phone change is JS-only.

## Amendment 2026-11-21: turn timers, two-part turns, where invites start (user's choices; CHANGES 2026-11-21)
Before Phase 42 is built, this replaces "no timers in friend games" (Consequences below).
1. **Timers, only in games with friends:** 30 s to roll, then 30 s to move; both shown as countdowns. Solo games have none.
2. **A turn is two events:** `roll` (the reveal, the new commitment and a salt; every client derives the die at once and shows it) and `move` (the piece, or none if no piece can move). Extra rolls inside a turn (6, capture, home) are further roll/move pairs. The roll inputs are unchanged: the reveal, plus the salt of the event before it.
3. **When time runs out:**
   - **The player's app is open:** it acts for them, rolling at the roll deadline and then making the move the Medium computer player would make, with a deterministic tie-break. Because that move is deterministic, any client can also send it for an absent player once the die is known (after a `roll` event).
   - **The player's app is closed or offline at the roll deadline:** nobody else can roll (no reveal). After the deadline plus 10 s of grace, any other player's app sends `skip` for that turn. Clients accept a `skip` only after their own clock has passed the deadline plus 5 s; the deadline is measured from the receive time of the event that started the turn. The first valid event for a turn wins, as for moves.
   - **After 3 skipped turns in a row** the player is removed (as a leave). A player who comes back in time plays on; one who returns after removal watches.
4. **Invites start from** a 1:1 chat or group ("Play a game"), the Games tab (friends online, chats), or the game screen ("Play with friends"). They are always a game in a chat; an invite card is a message, so it notifies like one. "Your turn" notifications stay local.

## Amendment 2026-11-21 (Phase 42 as built): hash-chain dice, slots, conflicts
Building Phase 42 replaced parts of items 3 and 5 and of the first amendment. Where they differ, this section holds.
1. **Dice: a hash chain fixed at join** (`packages/games/src/core/fair-dice.ts`). Per-turn commitments let a roller with several rolls in one turn learn its later secrets early and pick between them, so:
   - At `create`/`join` the seat device draws a 32-byte seed and builds `chain[0] = seed`, `chain[i+1] = SHA-256("pingdost/game/chain/v1" ‖ chain[i])` up to 1,024 steps. It publishes the end (`anchor`) and a 16-byte salt; the start copies both into the seat. The seed is stored with the event (`GameRecord.seatSeed`; sealed on the web) and never sent.
   - Roll *k* of a seat reveals `chain[1024 − k]`. Every client checks that it hashes to the seat's previous reveal (the anchor first). Secrets are never skipped: each of the seat's roll events, in event-ID order, must be the next link. A roll that lost a race still uses up its secret (a revealed secret is never used twice, so nobody can pick a salt against it).
   - The die = rejection-sampled from `SHA-256("pingdost/game/roll/v1" ‖ reveal ‖ salt ‖ game_id ‖ turn ‖ index)`, where `salt` is that of the latest applied event by **another device** (the seats' own salts, in seat order, come first). Neither the roller (its secrets were fixed at join) nor the salt's author (it never saw the secret) can steer it.
   - Who rolls first comes from all seats' salts (`firstSeat`); the last joiner could steer it, a small edge accepted.
   - Accepted limit, unchanged: a player who dislikes the coming roll can let the timer run out (losing the turn).
2. **Slots instead of `seq`.** Each step of a turn is a slot (`turn`, `index`): the turn number and the step within it (roll, move, roll after a 6, …). A roll that moves nothing ends the turn by itself (no move event). The fold (`ludo/network.ts`) is a pure function of the set of events: it starts again on every new event, so order of arrival and duplicates never matter.
3. **Conflicts:** if a slot has several valid candidates (the player's late roll and someone's skip), the **lowest event ID wins**. Receivers do not check anyone's clock (they cannot): an honest app sends a skip or a proxy move only after the deadline plus the grace period, measured from its own receive time. A modified app could skip others early; accepted among friends.
4. **Proxy moves** must be exactly the Medium computer player's move, seeded by the state hash, so every client checks them. Moves and skips carry the 8-byte hash of the resulting state; a mismatch marks the game out of sync (the move still counts).
5. **Leaving:** a `leave` takes effect at the leaver's next slot (before the start it takes them out of the lobby; the host leaving the lobby ends it). The host's `end` stops the game; events with a higher ID are ignored.

## Amendment 2026-11-22 (Phase 43 as built): one frame for the turn games
Phase 43 adds Tic-Tac-Toe, Connect Four, Dots and Boxes and Snakes and Ladders on one shared frame instead of a fold and controller per game. Ludo keeps its own (its turns have two parts).
1. **`TurnRules`** (`packages/games/src/core/turn.ts`): pure functions over an immutable JSON state (`setup`, `legal`, `apply`, `roll` for dice games, `skip`, `leave`), a computer player, the wire form of settings and moves, a canonical string for the state hash, and per-game timing for the screens. `TurnController` (solo), `foldTurnGame` + `TurnNetController` (friends), `turn-solo.ts` (saves), `turn-labels.ts` (text) work for every game. `any-game.ts` folds any type for chat cards and the Games tab.
2. **Wire (additive):** `GameType` 2–5; `GameCreate.settings` gains `tic_tac_toe`, `connect_four`, `dots` (size 3–6), `snakes` (six rolls again, bounce back); `GameMove.play` gains one move message per game (cell, column, line); `GameRoll.state_hash` lets dice games where the roll moves by itself check for a desync. Snakes and Ladders has no move message: a roll is the whole turn. `GameSeat.color` is the seat's place at the table for these games.
3. **Steps instead of Ludo's (turn, index) slots:** every move, roll or skip is one step (`Game.turn`; `index` 0); the lowest event ID wins a step. The lobby is shared with Ludo (`core/net.ts`). Who moves first is drawn from all seats' salts (`firstSeat`), as in Ludo; the first mover plays X / red.
4. **Timers per game:** `turnMs` is a property of the rules. The quick games use Ludo's 30 s (the user's choice for Ludo, applied to games that are meant to be quick). In games with choices, an absent player is not skipped but played for: after the deadline plus 10 s, another seated player sends the **proxy move** (the Medium computer's move, seeded by the state hash, so every client checks it; the searches have fixed depths, never a time budget). Dice games skip, as Ludo does. Three proxy moves or skips in a row take the player out. A player whose app is open plays the same move for themselves at their own deadline.
5. **Leaving:** a `leave` applies at the first step at or after the step the leaver had seen (`Game.turn`), ordered against that step's events by event ID; it is not a step itself, so events computed for the step stay valid. With one player left, that player wins; with more, play goes on (the leaver is ranked last).
6. **Results** are places per seat (`ranks`, ties share a place): a draw is everyone still in sharing first place.
7. **Follow-ups from Phase 42:** "Play with friends" on every game screen (pick a chat); the game screen's chat button shows the chat's unread count and new messages show as toasts; the chat shows a "Back to the game" pill while the game is live (phone: while its screen is open under the chat; web: the last game opened in the tab); Rematch after a game (same chat, table and rules).

## Amendment 2026-11-22 (the user's rules change): leaving
1. **With friends, the last player in wins at once.** The turn games already did this (point 5 above). Ludo now does too: when the leaves in hand (`Game.turn` ≤ the current turn) would leave exactly one player in, they all take effect at once, before that player's next slot. That player wins, or takes the best place still open if someone has already finished. Any other leave still waits for the leaver's next slot. The fold is still a pure function of the event set, and an ended game ignores later events. Call Bridge is unchanged: it needs four players, so the first leave ends it, placed by the totals so far.
2. **Solo: quitting counts as a loss.** "End this game" (Chess: "Resign"), "Play with friends" during a game, and starting a new game over an unfinished one all ask first, then count a loss. `LudoController.resign()` / `TurnController.resign()` end the game at once with the user last. `forfeitLudo` places the others by how far they came. `forfeitTurn` uses the rules' own leave, or else the players still in share first place. `onOver` runs before `resign` returns. The stores record a loss when `startSolo`/`startTurnSolo` replace an unfinished save. Leaving the screen, closing the app or a phone call only pause a solo game, as before.

## Amendment 2026-12-02 (the user's rule): away 15 minutes and you are out
Replaces "3 skipped turns in a row" (first amendment, 3) and "three proxy moves or skips in a row" (Phase 43 amendment, 4). It covers every game with friends, including the ones with no timer (Chess, Call Bridge, 29), which used to wait for an absent player for ever.
1. **The rule:** a player the game waits for who has been away `AWAY_MS` (15 minutes; `core/net.ts`) is out, exactly as if they had left (they lose; with one player left, that player wins). Quitting is unchanged: a `leave` takes effect as before.
2. **Away**, measured with `sentAt` (the sender's clock, carried in the E2EE content, so every device folds the same numbers): nothing from them in the shared log (moves, rolls, emotes, leaves; private deals don't count, since only their receiver stores them) for 15 minutes since their last event or the start. In games without a timer, also 15 minutes since the event that opened their turn, so a long wait for someone else's move never counts against them. The waited-for player is the dealer while one must deal or show (`hidden.dealer`), else the current seat.
3. **Wire (additive):** `GameSkip.away`. Another seated player's app sends it in the waited-for player's step, carrying the hash of the state with that player gone. The fold accepts it only if `sentAt` is at least 15 minutes after the player's last event (and, without a timer, the turn's opening) and the hash matches, so it can only take out the player it meant. In the turn games it counts as a step (`turns` + 1); in Ludo the leave ends the turn. Lowest event ID wins, as for every step.
4. **Until then**, games with a timer play the absent player's turns for them as before (proxy moves and skips), with no limit on how many. A player who comes back within the 15 minutes plays on. With the game screen open, the app plays for its own user at their deadline, so only a closed screen or app counts as away in timed games. In games without a timer, someone who thinks for 15 minutes with the screen open is out too; the last 5 minutes show a countdown ("Play within 4:12 or you're out").
5. **Shown** on the status line of both apps (`awayNote`): at once for a player whose last turn was played for them ("Bob is away: out in 12:40"), otherwise in the last 5 minutes ("Bob is out in 4:12 unless they play").
6. **Accepted limits:** clocks between devices can differ; at this scale (minutes) that only moves the moment slightly. A modified app could claim a later `sentAt` and remove someone early; accepted among friends, as for early skips. Devices on an older build still apply the old three-strikes rule and fold games with an absent player differently (no release yet, so no compatibility layer).

## Amendment 2026-12-12 (the user's request): pass and play
- Several people share one device and take turns (CHANGES 2026-12-12). A new seat kind `'player'`: a person playing on this device who is not "you". `playsHere(kind)` is true for `'you'` and `'player'`; `TurnController` and `LudoController` act for whoever's turn it is when that seat plays here, so the "you" waiting states mean "someone at this device acts". A game must have at least one seat played here.
- A pass-and-play game has no `'you'` (`view.you` is −1): no result is recorded (`onOver` only fires with a "you"), result lines name the winner, `resign()` resigns for the player whose turn it is, and Chess keeps White at the bottom.
- Only games without hidden information: `CatalogEntry.passAndPlay` (Ludo, Tic-Tac-Toe, Connect Four, Dots and Boxes, Snakes and Ladders, Chess). Card games are excluded because every hand would be visible on the shared screen.
- Saves (`core/turn-pass.ts`, `ludo/pass.ts`): version 1, mode `'pass'`, the options (players, names, settings; Ludo also Player 1's colour), the seat that started, the state. A save whose seat count or colours don't match its options is dropped.
- Computer players still exist only in solo games: pass and play never mixes them in.

## Consequences
- New package `packages/games`; new tab Games on both apps (order Chats, Calls, Games, Settings); `gameColors` in ui-tokens with contrast tests.
- Phase 42 adds the wire body, the engine API (`sendGameEvent`, `listGames`, `getGame`, `listGameEvents`, `onGameEvent`), a store migration on both apps, the web bus methods, a presence-watch registry (the open chat and the Games tab share the 32-user limit), "your turn" local notifications, and a sim-client player for device checks.
- History sync leaves game rows out: a browser linked after a game started shows it as playing on the phone. Backups (`.pdbk`) leave games out.
- ~~No timers in friend games.~~ Amended 2026-11-21: 30 s timers, auto-play, skips and removal after 3 missed turns (above). The host can still end a game for everyone.
- Phase files 41–47 were written with this ADR; ROADMAP, ARCHITECTURE A4 and CHANGES 2026-11-21 were updated.

## Evidence
- Code read 2026-11-21: `Content` oneof (`content.proto:35-53`; padding at 15), control fanout (`engine.ts` `#controlFanout`), receive allow-lists (`receive.ts:55-57`, circle drop at `:531`), the ephemeral channel (1:1 only, `sync/channel.ts`), `CryptoProvider.sha256` (sync), `watchPresence` (replaces the list, at most 32), web CSP (`style-src 'self'`; React `style` uses the CSSOM).
- Installed and reused: react-native-svg 15.16.0, react-native-reanimated 4.7.1, react-native-gesture-handler 3.3.0, expo-haptics 58.0.7, lucide-react 1.70 (web), Lucide per-icon imports (phone). No new dependency.
