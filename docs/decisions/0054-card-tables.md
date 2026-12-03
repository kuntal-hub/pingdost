# 0054 — Card tables in landscape and 3D, and Call Bridge for 2 to 4 players

- **Status:** Accepted
- **Date:** 2026-11-22
- **Phase:** 45–47 follow-up (no new phase, the user's request)
- **Approved by user:** yes (asked for in chat, 2026-11-22)

## Context
The user, testing the card games, asked for:
1. Call Bridge with 2 or 3 players ("me and my one friend can't play it"), using as many suits as players.
2. The card games in landscape.
3. Every player at their place round the table: the user at the bottom, the others at the top and sides; only the user's cards face up.
4. Animations for dealing, playing, cards moving, tricks being taken and winning.
5. A 3D look for the cards and the table instead of a flat 2D one.

All of it for every card game: Last Card (Phase 45), Call Bridge (46), Poker (47). It is a follow-up to those phases, not a new phase.

## Options considered
| Option | Pros | Cons | License | Cost |
|---|---|---|---|---|
| **Call Bridge:** keep 52 cards and deal fewer hands | Same deck | 2 players hold 26 of 52: half the deck is unknown, calls are guesses | — | — |
| **Call Bridge:** one suit per player (the user's suggestion) | 13 cards each as always; with 2 players each hand knows the other | Fewer suits change the strategy | — | — |
| **Phone landscape:** `expo-screen-orientation` | Full API | A new native module: a new dev build (EAS, 15 a month) | MIT | — |
| **Phone landscape:** the native stack's `orientation` option (react-native-screens, installed) | No native change; per screen | Leaving a screen without an orientation unlocks the activity | MIT | — |
| **3D:** a real 3D renderer (three.js, Skia) | True perspective | Large dependencies on both apps, new drawing code twice | MIT/BSD | — |
| **3D:** a table drawn in perspective (SVG), cards with thickness, shadow and light (CSS gradients, which React Native 0.88 draws natively) | No dependency, the same shapes on both apps, cheap to draw | A 3D look rather than a 3D scene | — | — |

## Decision
1. **Call Bridge seats 2 to 4 players, with one suit per player** (spades first, so spades are always trumps): two play spades and hearts (26 cards), three add diamonds (39), four the whole deck. The cards in play are 0 … 13·players − 1, so card codes, the wire and the four-player deal stay as they were (games under way keep checking). The dealer commits to 13·players cards. Calls stay 1–13. Computer players with fewer than four estimate their call by playing sampled deals out with the Medium player (`sampledTricks`); with two players the other hand is the rest of the deck, so one play-out is exact. Four players keep the old estimate. One-to-one chats and `!bridge [2-4]` can start it.
2. **Card games run in landscape on the phone.** `CardScreen` sets `orientation: 'landscape'`, hides the header and the status bar, and draws a slim bar (back, the game's name and status, reactions, chat, menu). The app stack's default is now `orientation: 'portrait'`, so leaving turns the phone back. The web can't turn a phone: card games fill a wide table, a button goes full screen and asks for landscape where the browser allows it, and narrow portrait screens get a hint.
3. **One table layout for both apps** (`@pingdost/games` `core/table.ts`): `tableSpots` seats the user (or seat 0 for a watcher) at the bottom and the others in play order clockwise from the left, over the top, to the right; `towardCentre` is where a seat's card lands; `fanLayout` fans the user's hand; `tableArt` draws the table (a rounded trapezoid in perspective, a wooden rail with its front edge, the cloth, a fine line). Other players show their cards as backs with a count (Poker: two backs, face up at the showdown).
4. **Motion** (only at the Full motion setting; Calm and Off on the web through `styles.css`): cards fly in from where they came from (a seat, the dealer, the draw pile), a full trick shows its winner outlined and then slides to them with "+1", deals go round the table, board cards and showdown hands turn over, bets slide in and into the pot, the pot slides to the winners, the player whose turn it is glows, a round's points pop up, and a winner gets confetti. Phone: Reanimated CSS animations (transform and opacity). Web: `pd-card-*` keyframes with distances in CSS variables. Call Bridge's `stepMs` leaves time for a trick (`bridgeTrickMs`) and a deal (`bridgeDealMs`).
5. **Playing a card on the phone is a swipe up** (the user's request, 2026-11-23; the web keeps the click): one `usePanGesture` over the whole hand finds the card under the finger from the fan's layout (a detector per card costs too much in dev builds, and detectors next to buttons have blocked their taps here before). A playable card follows the finger and is played past a third of its height or on an upward flick; a shorter pull springs back; a tap nudges a playable card and shows "Swipe up to play", and a card that can't be played shakes. Screen readers play a card with the usual double tap (`accessibilityActions` activate). On both apps the played card flies from where it left the hand (the swipe's end, or its place in the fan, at hand size and turn), not from the middle of the hand.
6. **3D look:** cards have a side strip (thickness), a shadow that grows when lifted and light across the top; the table has a lit cloth, a wooden rail in a gradient, a front edge and a shadow. New colors in ui-tokens (`felt.clothLight/clothDark/rail*/line/shadow/seat/glow`, `cards.side/gloss/shadow/backLight/win`), contrast-tested.

## Amendment 2026-12-03 (the user's request): tap to play, motion on the UI thread
The user found the phone's card games stuck: a swipe played a card, which then moved straight up, vanished and reappeared at its final spot. The web was smooth there. The user wanted the web's behaviour in every card game (CHANGES 2026-12-03). This replaces item 5's swipe-only play and the phone half of item 4.
1. **A tap plays a card** (a swipe up still works; an ask card such as Last Card's wild asks first; a card that can't be played shakes). The phone's hand (`cards/hand.tsx`, `HandFan`) throws the card itself on the UI thread: it lifts, flies to where it lands (`HandItem.target`: the pile or the player's trick spot, at that size and angle) while the hand closes the gap (`after`: the fan's next layout). Only when it lands does it call `onPress` with `landed: true`, and the board then skips its own flight for that card. A move the board doesn't take within 1.5 s flies the card back. `HandFanHandle.throwCard(id, then)` throws a card after a question (the wild's colour).
2. **Phone motion on shared values:** Reanimated CSS animations take their clock from JS render time, so a slow render (150–250 ms in dev builds) ate their start (the card appeared at its end). `Fly`, `Sweep` and `TurnOver` (`cards/motion.tsx`) run on `useProgress` (`theme/motion.ts`: a shared value animated from an effect as the element mounts). Glow and the confetti are loops or decorations and stay CSS; the glow pulses five times, not forever, so an idle table stops redrawing.
3. **Cheaper cards:** `CardShell` draws plain layers (two offset shadows, a side strip, the face, four gloss bands); `CardBack` uses two discs instead of a radial gradient. Blurred shadows and gradients cost about 8 ms per frame for a full table; a frame went from about 21 ms to 14 ms on the user's phone (vivo V2437).

## Consequences
- The card boards on both apps were rewritten on shared pieces: phone `src/screens/games/cards/*` (card art, motion, table, hand, the landscape screen), web `src/features/games/cards/*` (the same, plus the full-screen frame). The other turn games keep their portrait layout and players' strip.
- `TurnBoardProps` gained `height` (phone) and `timeLeft` (both); `turnSoloStatus` takes the seat names, so a table's status line matches its name plates.
- Leaving Call Bridge still ends the game for everyone, with any number of players.
- Follow-up checks for the user on a phone: rotation on entering and leaving, the hand's touch targets in landscape, animation smoothness in a release build.

## Evidence
- react-native-screens 4.30.0 Android: `ScreenWindowTraits.setOrientation` sets `SCREEN_ORIENTATION_UNSPECIFIED` when no screen has an orientation (read in `node_modules`, 2026-11-22), hence the portrait default.
- React Native 0.88 types `backgroundImage` (linear and radial gradients) as a plain style (`types_generated/Libraries/StyleSheet/StyleSheetTypes.d.ts`, 2026-11-22).
- Tests: two- and three-player solo games (five rounds, 13 tricks a round, restore), dealing of 26 and 39 cards with commitments, a two-player round over the dealer hooks, a two-player friend game over `TurnNetController` (every deal checked, no revokes), three-player Medium beats Easy; the four-player deal is unchanged.
