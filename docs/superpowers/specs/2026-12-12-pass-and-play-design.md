# Pass and play (several people on one device) — design

Date: 2026-12-12. Status: waiting for the user's approval.

## Intent

Several people sitting together play a game on one phone or one browser, passing it from
player to player, with no computer player and no internet. It is the offline way to play
together: today the only offline mode is against the computer, and "Friends" needs a device each
and a connection.

## Goals

- A **Pass and play** mode for every game where nothing is hidden from the other players: Ludo
  (2–4 players), Snakes and Ladders (2–4), Dots and Boxes (2–4), Tic-Tac-Toe (2), Connect Four
  (2), Chess (2). On the phone and the web.
- Any number of players from 2 up to the game's maximum (the catalog's `minPlayers` /
  `maxPlayers`).
- Works fully offline, like games against the computer.
- Uses each game's existing board, rules settings, animations, sounds and Motion/Haptics
  settings; looks like the rest of the Games section (no new design language).

## Non-goals

- **No card games** (Last Card, Call Bridge, Poker, 29): every player's cards must stay hidden,
  which one shared screen can't do (the user's decision).
- No computer players mixed in: pass and play is people only (computer players exist only when
  one person plays alone, the user's standing rule).
- No network, no server or wire changes.

## Anti-goals (a failure even if it works)

- A pass-and-play game that changes "Your record" or the computer-level tallies: the device
  can't know which player is the owner.
- Leaving or starting over that counts as anyone's loss.
- Breaking or replacing an unfinished game against the computer.

## Constraints

- Every UI change goes into both apps (`apps/mobile`, `apps/web`), through the design system
  (ui-tokens, the shared components, `useMotion`, `pd-*` motion classes).
- Controllers are created inside an effect from the newest saved state (CLAUDE.md, Games).
- Rules stay pure in `@pingdost/games`; tests go there (the existing computer-strength runs must
  keep passing).
- Pinned versions, no new dependencies.

## Approaches

1. **Extend the solo controllers (picked).** `TurnController` and Ludo's controller accept seats
   that are all people on this device. The seat whose turn it is acts; nothing thinks for it.
   Separate saves and setup/play screens reuse the solo boards. Least new code; pacing,
   animations and sounds stay identical.
2. A new pass-and-play controller per kind of game: duplicates the pacing logic, two copies to
   keep in step.
3. The friends machinery with every seat local: dice hash chains, lobbies, away timers and event
   folds that mean nothing on one device.

Picked 1 (Claude's call; the user handed over the how).

## What the user meets

- **Games tab:** the six game cards get a third choice, **Pass and play**, next to Computer and
  Friends. Card games keep their two.
- **Setup** (from that choice):
  - **Players:** 2 up to the game's maximum (games for two skip this).
  - **Names:** one per player, optional, "Player 1", "Player 2", … by default (trimmed, at most
    20 characters). The last names and count are remembered for the next game.
  - The game's own rule settings, as in Computer mode, minus the computer count and level.
  - Ludo: Player 1 picks a colour; the others take the next corners clockwise, each player's row
    showing their colour. Chess: Player 1 plays White.
  - **Start game**.
- **Play:** the status line names whose turn it is ("Asha's turn", "Ravi rolls"). Only that
  player's pieces or moves respond. Dice games: the current player rolls. Ludo's corner panels
  and the Dots and Boxes scores show the names. Results name the winner and, where the game
  ranks everyone (Ludo, Snakes and Ladders, Dots and Boxes), the places.
- **The board stays one way round:** Player 1 at the bottom (Ludo: Player 1's corner bottom left;
  Chess: White at the bottom). No turning between turns.
- **Leaving** only pauses. An unfinished pass-and-play game shows a **Continue** card on the
  Games tab, next to the ones against the computer. Starting a new one over an unfinished one
  asks first, and just replaces it: nobody loses.
- **Chess:** Resign is for the player whose turn it is; the other player wins. Draws by the usual
  rules.
- **Play again** after a result: the same players and rules; the next player starts.
- **Offline:** the mode never needs the internet; the offline notes don't list it as limited.

## Data

- One unfinished pass-and-play game per game kind, saved apart from the game against the
  computer (phone: encrypted local settings; web: localStorage, like the solo saves).
- Pass-and-play games add nothing to the stats book.

## Left to the builder

- How the controllers mark people on this device (a new seat kind or a flag) and tell the boards
  whose turn it is; screen and file layout (including how three choices fit on a narrow game
  card); routes; the exact labels within the wording above; tests (whose move is accepted, every
  player count, saves and restores, no stats, Ludo colours, Chess resign, Play again rotation).
