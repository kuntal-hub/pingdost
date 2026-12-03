# 0051 — Chess: own move generator, in-house pieces, slow play, draw offers with a move

- **Status:** Accepted
- **Date:** 2026-11-22
- **Phase:** 44
- **Approved by user:** n.a. (technical choices inside the plan of ADR 0049; no new dependency)

## Context
Phase 44 adds Chess on the turn-game frame (ADR 0049 third amendment): full rules, a computer player at three levels, games with friends in chats (two seats; group members watch), on phone and web. The phase file left open whether to write a move generator or use a permissive library, and where the piece art comes from. ADR 0049 says friend games of this kind are slow play (no clocks).

## Options considered
| Option | Pros | Cons | License | Cost |
|---|---|---|---|---|
| **Own move generator (0x88 board, make/unmake, perft-tested)** | No dependency; the search uses the same board; small | Must be proven correct | ours (AGPL) | none |
| A JS chess rules library | Proven | A dependency in both apps and the rules package; its board is not built for a search; version and license checks for every update | varies (some GPL, some BSD/MIT) | none |
| A chess engine binary or WASM build | Strong play | Heavy, native/WASM build work, nothing a casual game needs; ADR 0049 rules out engines | varies | none |
| Piece sets from the web (CC BY-SA, GPL, …) | Polished | Attribution and share-alike terms; mixed licenses | various | none |
| **Pieces drawn in-house as shapes both apps draw** | No license question; themable from ui-tokens | Simpler look | ours | none |

## Decision
1. **Rules** (`packages/games/src/chess/`): `position.ts` is a 0x88 board with pseudo-legal generation filtered by make/unmake, castling rights by square masks, en passant, promotion, FEN in and out, and perft. `rules.ts` keeps the game state as JSON (FEN, the seat playing White, repetition keys since the last pawn move or capture, the moves in SAN, the last move, a standing draw offer, how it ended). Threefold repetition, the fifty-move rule and insufficient material end the game **automatically** (no claim step), as in most apps.
2. **Correctness:** perft on five standard positions (start to depth 4, Kiwipete to 3, positions 3, 4 and 5) matches the published counts; rules tests cover castling through check, en passant, promotion, SAN disambiguation, mate, stalemate and each draw.
3. **Computer player** (`bot.ts`): iterative-deepening negamax with alpha-beta, a capture search at the leaves, killer moves, and an evaluation worked out by formula (material, centralisation, pawn advance, bishop pair, king shelter then king activity). Easy searches 1 ply and picks among moves within 1.5 pawns of the best (15% of moves at random); Medium about 3 plies (0.7 s budget); Hard up to 6 plies (1.6 s). The search **yields to the event loop between root moves** (about every 12 ms), so the phone and the web keep drawing and taking taps; no worker is needed. Chess has no proxy moves, so its bot may use a time budget (the deterministic fixed-depth rule only applies to games with timers).
4. **Wire (additive):** `GameType.CHESS = 6`; `ChessSettings { host_side }` (drawn, White, Black); `ChessMove { from, to, promotion, offer_draw, accept_draw }` with squares 0–63. A draw is offered **with a move** and stands for one reply: the other player accepts on their turn (`accept_draw` instead of a move) or declines by playing on.
5. **Slow play:** `turnMs` is null: no timers, no proxy moves, no skips. Resigning is a `leave`, which applies at once (ADR 0049 third amendment, item 5).
6. **Pieces** (replaced 2026-12-02, see the amendment): six silhouettes on a 45×45 grid in `chess/drawing.ts`, drawn by react-native-svg on the phone and SVG on the web. Board, piece and highlight colors are `gameBoardColors().chess` in ui-tokens (contrast-tested: outlines on both squares, black pieces on dark squares, coordinates as text).
7. **Boards** (extended 2026-12-02): tap a piece then a square, or drag it; dots for moves, rings for captures; the last move and a king in check tinted; a picker for promotion; the board turned for Black; the moved piece slides in. On the phone a screen reader turns every relevant square into a button; on the web the movable pieces and their targets are focusable.

## Amendment 2026-12-02 (the user's request): a 3D set, a wooden board, motion
The user found Chess plain next to the other games ("a simple 2d game with no animation") and asked for a premium board, 3D pieces, movement animations and other chess UI/UX improvements, without a game engine, smooth and easy to play. This replaces the flat silhouettes (6) and extends the boards (7). No wire change and no new dependency.
1. **Pieces** (`chess/drawing.ts`): a turned Staunton set seen slightly from above, generated in code. Each part is a solid of revolution (faces as ellipses squashed to 0.3, straight or bulging sides); the knight's head, the bishop's mitre and the king's cross are paths. Every shape has a kind (body, ball, top, hollow, line, dot) that the apps paint: a side-lit gradient, a sphere gradient, a top face, detail strokes. A soft contact shadow sits under each piece. The phone draws with react-native-svg (`chess-art.tsx`); the web draws one SVG with each piece defined once and `<use>`d. Still no images, fonts or 3D engine.
2. **Board:** wood with a front edge, a beveled frame carrying the coordinates (turned for Black), grain on the squares (seeded; light squares across, dark along), a lacquer sheen and an inlay line. One color set for light and dark mode (`ChessColors`), contrast-tested: piece edges on both squares, detail strokes on every piece tone, coordinates on the frame.
3. **Motion** (`chess/motion.ts`, shared): `chessMotion(before, after, hop)` gives the pieces that glide (the mover, then a castling rook a little later), whether the mover hops (a knight), what is taken and where (en passant: beside the target), a promotion and a check. `chessGlideMs` times a glide by distance (since 2026-12-03 by hops: see the second amendment). The mover lifts, glides and lands while its shadow shrinks under it. A taken piece topples as the mover arrives and a gold ring spreads. A pawn turns into its new piece as it lands. A king in check glows red and pulses three times. A mated or resigning king falls over. All of this runs only at Motion Full; Calm and Off show the pieces where they belong (the web's `pd-chess-*` classes also carry Calm and Off rules).
4. **Playing:**
   - Touch a piece and it lifts, with dots for its moves and rings round pieces it can take; then touch a square, or drag.
   - The phone's drag runs on the UI thread: one gesture-handler pan for the whole board, shared values, no React render per frame. The web moves the dragged piece through its element.
   - The dragged piece rises above the finger and grows, and the square under it is outlined. A drop on an illegal square springs home; a legal drop settles where it was let go (its glide is not replayed).
   - Promotion opens a column of the four pieces at the square; anywhere else cancels.
5. **Sounds:** new generated sounds `place`, `take` and `check` (`core/sounds.ts`). The boards play them as pieces land (the castling rook too); the turn screens no longer play their generic move sound for chess.
6. **Players' strip and move list:** each player's card shows the pieces their side has taken (`chessTaken`: a piece beyond the starting set stands for the pawn that promoted) and a material lead ("+3"). The move list is a row of move pairs that scrolls to the newest move, which is highlighted.

## Second amendment 2026-12-03 (the user's request): pieces bounce like Ludo pieces
The user asked for a bouncing animation while pieces move, like Ludo (CHANGES 2026-12-03).
1. **Hops** (`chess/glide.ts`, no imports so `rules.ts` can time steps without a cycle): a piece makes one hop per square crossed (`chessHops`: the larger of the file and rank distance); a knight makes one high jump. The travel is linear, so each hop covers one square. Each hop rises easing out and falls easing in, and the piece squashes as it lands. Its shadow shrinks while it is in the air.
2. **Timing** (`chessGlideMs(from, to, knight, hop)` at the pace's `hop`): a hop takes 0.85 × `hop`. Moves of more than four squares share four hops' time, but a hop never gets faster than 60% of that. A knight's jump is 2.2 hops. At the normal pace that is 145 ms for one square, 289 ms for two, 578 ms for four to seven, 607 for eight, and 318 for a knight. `chessMoveMs` adds the castling rook. `chessTakeAt` / `chessBurstAt` time the toppling and the ring to the last hop's descent and landing.
3. **Turns wait for the landing:** `stepMs` is the move's time plus 120 ms when that is longer than the usual step (× 1.15), so the computer's reply never starts while a piece is still hopping.
4. **Phone:** the piece's travel, the settle after a drop, the promotion turn, the toppled piece and the ring run on shared values started as they mount (`useProgress`; CSS animations started late after a slow render). **Web:** the `pd-chess-lift` / `pd-chess-hop` keyframes repeat `--pd-hops` times over `--pd-ms / --pd-hops`, with easing per keyframe; the glide is linear.

## Consequences
- No new dependency; nothing to license-check. The chess search and rules are the only code that knows chess.
- Solo games have Resign; friend games have Resign, Offer a draw (with the next move) and Accept. Solo games have no draw offers.
- The sim peer starts a game on `!chess` and plays Medium; `games.int.test.ts` plays a few moves and a resignation through the real server.
- Phase 44's file, ROADMAP, CHANGES 2026-11-22, CLAUDE.md and ARCHITECTURE A4 (through ADR 0049) were updated.

## Evidence
- 2026-11-22: perft counts (start 20/400/8902/197281; Kiwipete 48/2039/97862; position 3 14/191/2812/43238; position 4 6/264/9467; position 5 44/1486/62379) all match in `chess.test.ts` (16 tests, about 2–3.5 s).
- A 150 ms budget on Kiwipete returned within the bound and left the position unchanged (`chess.test.ts`).
- 2026-12-02 (amendment): `chess.test.ts` motion tests (glide times, a plain move, a knight's hop, a capture, en passant, both castlings for both sides, promotion with a capture and check, nothing for an accepted draw, taken pieces and the lead); ui-tokens contrast tests for the new colors. The web board was checked in headless Edge at paused animation moments (capture, castling, hop, promotion, mate, pick, drop, the board turned for Black).
