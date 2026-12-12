# Two players on one device ("2 players" mode) — design

Date: 2026-12-12. Status: waiting for the user's approval.

## Intent

Two people sitting together play a game on one phone or one browser, passing it between turns,
with no computer player and no internet. It is the offline way to play with a friend; today the
only offline mode is against the computer, and "Friends" needs a second device and a connection.

## Goals

- A **2 players** mode for the six board games: Ludo, Tic-Tac-Toe, Connect Four, Dots and
  Boxes, Snakes and Ladders, Chess. On the phone and the web.
- Works fully offline, like games against the computer.
- Uses each game's existing board, rules settings, animations, sounds and Motion/Haptics
  settings; looks like the rest of the Games section (no new design language).

## Non-goals

- **No card games** (Last Card, Call Bridge, Poker): the user's decision. Their hidden hands would
  need a hand-over screen; not now.
- **No 29**: it needs four players in two teams, and computer players exist only when one
  person plays alone (the user's standing rule).
- No more than two people, even where a game allows 3–4 (the request is two players).
- No computer players, no network, no new server or wire changes.

## Anti-goals (a failure even if it works)

- A two-player game that changes "Your record" or the computer-level tallies: the device can't
  know which player is the owner.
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

1. **Extend the solo controllers (picked).** `TurnController` and Ludo's controller accept two
   seats that are both people on this device. The seat whose turn it is acts; nothing thinks for
   it. Separate saves and setup/play screens reuse the solo boards. Least new code; pacing,
   animations and sounds stay identical.
2. A new two-player controller per kind of game: duplicates the pacing logic, two copies to
   keep in step.
3. The friends machinery with both seats local: dice hash chains, lobbies, away timers and
   event folds that mean nothing on one device.

Picked 1 (Claude's call; the user handed over the how).

## What the user meets

- **Games tab:** each of the six game cards gets a third button, **2 players**, between
  Computer and Friends. Card games and 29 keep two buttons.
- **Setup** (from that button): the game's own rule settings, as in Computer mode, minus the
  computer count and level; two optional names, "Player 1" and "Player 2" by default (trimmed,
  at most 20 characters, the last names remembered for the next game).
  - Ludo: Player 1 picks a colour; Player 2 gets the facing corner.
  - Chess: Player 1 plays White.
  - **Start game**.
- **Play:** the status line names whose turn it is ("Asha's turn", "Player 2 rolls"). Only that
  player's pieces or moves respond. Dice games: the current player rolls. Results say who won
  by name ("Asha won!", "It's a draw").
- **Board stays one way round:** Player 1 at the bottom (Ludo: Player 1's corner bottom left;
  Chess: White at the bottom). No flipping between turns.
- **Leaving** only pauses. An unfinished two-player game shows a **Continue** card on the Games
  tab, next to the ones against the computer. **New game** over an unfinished one asks first, and
  just replaces it: nobody loses.
- **Chess:** Resign is for the player whose turn it is; the other player wins. Draws by the
  usual rules.
- **Play again** after a result: the same names and rules, the other player starts.
- **Offline:** the mode never needs the internet; the offline notes don't mention it as limited.

## Data

- One unfinished two-player game per game kind, saved apart from the game against the computer
  (phone: encrypted local settings; web: localStorage, like the solo saves).
- Two-player games add nothing to the stats book.

## Left to the builder

- How the controllers mark the second person (a new seat kind or a flag) and expose whose turn
  it is to the boards; screen and file layout; the exact labels within the wording above;
  routes; tests (rules for whose move is accepted, saves, no stats, Ludo colours, Chess resign).
