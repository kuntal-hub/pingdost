# Phase 48 — Games H: 29 (Twenty-Nine)

**Goal:** the South Asian trick-taking game 29 (four players in two partnerships, bids on card points, a hidden trump suit), with friends in a group of four and solo with three computer players at Easy / Medium / Hard, on phone and web, at the card table of the other card games.

**Depends on:** 45 (dealing), 46 (Call Bridge's dealer and card table). ADR 0049, 0052, 0054.

**Read first:** ADR 0052 (dealing), 0054 (card tables); `packages/games/src/call-bridge`. Decisions: ADR 0055.

## Tasks
- [x] Rules (`packages/games/src/twenty-nine/rules.ts`, `cards.ts`): 32 cards ranked J 9 A 10 K Q 8 7, 28 card points; four cards each, bids 16–28 (dealer forced at 16), a secret trump suit, four more cards, double and redouble; follow suit, ask for the trumps when you can't (then trump if you can), trumps count from the trick they're shown in; pair ±4; ±1 game point (×2, ×4); unshown trumps don't count; game to 2, 4 or 6.
- [x] Computer players (`twenty-nine/bot.ts`): Medium rules of thumb; play-outs for bids, trumps, doubles and Hard's cards. Solo only (ADR 0049).
- [x] Friends (ADR 0055): two-half deal from the rotating dealer, trump commitment opened by the bidder's app when asked, proved cards and pairs, every play checked when the dealer shows its secret.
- [x] Wire (additive): `GameType.TWENTY_NINE`, `TwentyNineSettings`, `TwentyNineMove`; engine type name; chat-core label; catalog entry (diamond icon).
- [x] `TurnRules.team`: result lines for partnership games ("Your side won!").
- [x] Table UI on both apps (`twenty-nine-board.tsx`): bid, trump and double pickers, ask / pair buttons (web keys A, R, 1–8), trump and bid pills, score sheet, flashes. Setup option "Game to". The invitation hides the player count for fixed-size games.
- [x] Sim peer: `!29 [2|4|6]` (needs a group of four).
- [x] Web: a solo game at each level in the browser, and a friend game with three `sim-client peer`s in a group (2026-12-02: Easy, Medium and Hard to 2 played out; a friend game to 2 from the web's invitation, the browser dealing one round; every device folded the same game).
  - Fixed on the way: web dialogs taller than the window now scroll (the start-game dialog hid its Send button on a 639 px window); the turn-timer texts said "three missed turns" after the away rule replaced it (shared `TIMED_TURNS_TEXT`, `LUDO_TURNS_TEXT`, `UNTIMED_TURNS_TEXT`).
- [ ] Phone: the same on a device (landscape, swiping cards up, the pickers and buttons). The bundles compile in Metro; nothing was run on a device.

## Done when
- [x] Rule, scoring, dealing and wire tests; whole solo games; levels ordered; a friend game through the controllers and through the server.
  - `pnpm --filter @pingdost/games test`: `twenty-nine/twenty-nine.test.ts` (16 tests) and the 29 case in `core/turn-network.test.ts`.
  - `apps/server/test/games.int.test.ts`: two rounds among four sim clients through the real server.
- [x] Browser run (above).
- [ ] Phone run (above).
