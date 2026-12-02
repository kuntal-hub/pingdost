# 0055 — 29: partnership rules, a deal in two halves, a committed trump suit

- **Status:** Accepted
- **Date:** 2026-11-23
- **Phase:** 48
- **Approved by user:** yes for the game (asked for in chat, 2026-11-23); the rule choices below are ours, since the user didn't know the rules

## Context
The user asked for the South Asian card game 29 ("Twenty-Nine") in the Games section, with the same table and UI as the other card games (ADR 0054). Descriptions of 29 disagree in many details; the reference used is John McLeod's survey at pagat.com (`/jass/29.html`, read 2026-11-23), whose main text is the usual version, plus the variants online 29 apps commonly use.

29 needs things the other card games don't: fixed partnerships, a hand dealt in two halves around the auction, and a trump suit that only the bidder knows until someone asks for it. With friends every rule has to be checked by every device (ADR 0049, 0052), and nobody but the bidder may learn the trumps early.

## Options considered
| Question | Options | Chosen |
|---|---|---|
| Lowest bid | 15 (pagat's main text) · 16 (common, and what the apps use) | **16**; the dealer must bid 16 when the other three pass; a bidding-side pair can't go below 16 |
| Auction | Rounds of raises (pagat) · first-two duels with "hold" (Bangladesh) · "ditto" (Lucknow) | **Rounds of raises**; a pass is final; three passes end it |
| Hiding the trumps | A card from the bidder's hand laid face down · a suit from the spare 2–5 pile (pagat) | **A suit, like the spare pile**: the hand keeps its 8 cards, and with friends a suit is one commitment, not a hidden card |
| Asking for the trumps | Must ask when unable to follow, then play anything (pagat) · may ask, then must trump if able (common variant) | **May ask, then must trump**: a real choice for the player, and the board offers it as a button |
| When trumps count | From the trick they are shown in, a trump played earlier in that trick included (pagat) | As pagat |
| Pair (K+Q of trumps) | After the trumps are shown, once the holder's side has taken a trick from then on | As pagat; shown on the holder's turn; ±4, within 16–28 |
| Double / redouble | Before the second half (pagat) · after all 8 cards (common in apps) | **After all 8 cards**: opponents in turn, then the bidder |
| Last trick worth 1 (total 29) | Optional in pagat, rarely used | **Not counted** (28 points); the rules sheet says so |
| Unshown trumps | The round doesn't count (pagat) | As pagat |
| Game length | ±6 game points (pagat) | **Setting: 2, 4 or 6** (default 6); a side at +target wins, at −target loses |
| Single hand, seventh card, no-trump, reverse | Regional variants | **Left out** |

## Decision
**Rules** (`packages/games/src/twenty-nine/`):
- Four seats, partners opposite (seats 0+2 against 1+3). Cards keep the 52-card numbers of Call Bridge and Poker (7 up to ace only), so both apps draw them with the existing card art. Rank J 9 A 10 K Q 8 7; points J 3, 9 2, A 1, 10 1.
- Phases: `deal` (friends) → `bid` → `trump` → `more` (friends) → `double` → `redouble` (only after a double) → `play` (↔ `show`, friends) → `reveal` (friends) → next round or `done`. Solo games deal from the state (`stock` holds each seat's second four), and asking shows the trumps at once.
- A made bid wins 1 game point for the bidding side (2 doubled, 4 redoubled); a failed one loses as much; the other side's score doesn't move. With friends at most 64 rounds (each seat commits to 16 deals); after that the higher score wins. Leaving ends the game and the leaver's side loses. The new `TurnRules.team` hook makes the result lines say "Your side won!" / "Your side lost".

**With friends** (extends ADR 0052's rotating dealer):
- `seat_data`: 16 dealer commitments per seat. A seat's nth deal (round `r`, n = ⌊r/4⌋) uses its nth secret.
- The dealer commits to all 32 positions at once (`commitments`, 512 bytes) but sends each seat its first four cards (private deal `round·2`) before the auction and the other four (`round·2+1`, public step `second_half`) once the trumps are hidden. Each seat's own view shows only the cards sent so far; the dealer's view is cut the same way.
- The bidder sends a 16-byte commitment to its suit, with a nonce from its seat secret and the round (`trump_commitment`). Its own app recovers the suit by trying the four suits. When someone asks (`ask`), the game waits in `show` with the bidder as the current seat, and the bidder's app opens the commitment by itself (`trump` + `trump_nonce`, through the `dealer`/`deal` hooks); every device checks it.
- Every card played carries its nonce. A pair shows both cards with their nonces, and they become public in the shared state.
- Whether a player could follow suit, or had a trump after asking, can't be checked during play (hands are hidden). At the round's end the dealer shows its secret, every device replays the round with all hands, and the first broken rule (not following, asking while able to follow, not trumping after asking) decides the round against the breaker's side.
- No timers (slow play, like Call Bridge): an absent dealer or bidder holds the game up until their app opens.

**Computer players** (solo only): Medium plays by rules of thumb (sure winners lead, points fed to a partner's sure trick, cheap discards, asking when the trick is worth it). Bids, the trump suit, doubles and redoubles come from play-outs: sample deals of the unseen cards played to the end with Medium in every seat (opponents assume the bidder chose its strongest suit). Hard picks each card the same way. Easy plays any legal card, bids on its card points and never doubles. Measured (20 seeded games each): Medium beat Easy 20–0; Hard beat Medium 7–3 over 10 games; in Medium-only games 57% of bids were made and 17.5% of rounds doubled (65% of doubles beat the bid).

**Wire** (additive): `GameType.TWENTY_NINE = 10`, `TwentyNineSettings { target }`, `TwentyNineMove` (bid/pass, trump commitment, trump + nonce, doubling, ask, pair, cards with positions and nonces, dealer commitments, second half, reveal).

**UI**: the card table of ADR 0054 on both apps (`twenty-nine-board.tsx`): bid picker, secret trump picker, double/redouble prompt, "Ask for trumps" and "Show pair" buttons (web keys A and R; 1–8 play), pills for the trumps (hidden / your hidden suit / shown) and the bid with each side's card points, game score and a score sheet, flashes for the trumps turning up, a pair and each round's result. Partners share a plate color (blue/red). The invitation's player picker is hidden for fixed-size games (29 is always four, so it needs a group).

## Consequences
- Accepted limits, as in ADR 0052: the dealer's app knows every hand it deals, and the bidder's app knows the trumps (it chose them). A modified app could see its second four cards early only if it is the dealer.
- A broken rule is found at the round's end, not when it happens. The honest apps never offer an illegal play.
- A game of 29 with friends needs four people in a group chat, all of whom open the app when it is their turn (or their deal, or their show).
- Phase 48 added; ROADMAP, CHANGES, CLAUDE.md updated.

## Evidence
- pagat.com/jass/29.html, read 2026-11-23 (rules and variants above).
- `pnpm --filter @pingdost/games test`: `twenty-nine/twenty-nine.test.ts` (16 tests) and the 29 case in `core/turn-network.test.ts` (four devices through `TurnNetController`, a whole game to 2).
- `apps/server/test/games.int.test.ts`: two rounds of 29 among four sim clients through the real server.
