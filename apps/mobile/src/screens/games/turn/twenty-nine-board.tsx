// 29 on the phone (Phase 48, ADR 0055), at the card table of Call Bridge (ADR 0054): four players
// round a cloth table in landscape, partners opposite and sharing a color. Pills at the top left
// show the trumps (hidden until someone asks; the bidder sees its own suit) and the bid with each
// side's card points; the top right shows the game score and opens the score sheet. Pickers take
// the bid, the secret trump suit and the double; "Ask for trumps" and "Show pair" sit at the bottom
// right when they apply. Tricks fly in and go to their winner with their points; the trumps
// turning up, a pair and each round's result pop up; the winners get confetti.
import { useState, type ReactNode } from 'react';
import { ScrollView, View } from 'react-native';

import { Tap } from '@/components/tap';
import { Text } from '@/components/text';
import {
  bridgeCardName,
  cardTilt,
  fanLayout,
  isRedSuit,
  suitOf,
  tableSpots,
  TN_SUIT_NAMES,
  tnBidText,
  tnDealMs,
  tnForcedBid,
  tnMoment,
  tnPower,
  tnRoundLine,
  tnSeatLine,
  tnSigned,
  tnTeam,
  tnTrickMs,
  tnTrumpFor,
  towardCentre,
  turnSeatColor,
  TWENTY_NINE,
  type TnCard,
  type TnMove,
  type TnState,
} from '@pingdost/games';
import { gameBoardColors } from '@pingdost/ui-tokens';

import type { TurnBoardProps } from './board-props';
import { BacksFan, CARD_RATIO, CardBack, PlayingCard, SuitShape } from '../cards/card-art';
import { HandFan, type HandItem, type HandOrigin } from '../cards/hand';
import { Confetti, Flash, Fly, Sweep } from '../cards/motion';
import { at, clampBox, DealerChip, FeltTable, SeatPlate } from '../cards/table';

/** Hand order: spades, hearts, clubs, diamonds (colors alternate), strongest first. */
const SUIT_ORDER = [0, 1, 3, 2];
const SUIT_TITLES = ['Spades', 'Hearts', 'Diamonds', 'Clubs'];
/** Phases where the dealer (or the bidder) acts by itself: nobody's turn glows. */
const AUTOMATIC = new Set(['deal', 'more', 'reveal', 'done']);
const NOTED = new Set(['deal', 'more', 'show', 'reveal']);
const WAITED = new Set(['trump', 'double', 'redouble']);

const sortHand = (cards: readonly TnCard[]) =>
  [...cards].sort(
    (a, b) =>
      SUIT_ORDER.indexOf(suitOf(a.card)) - SUIT_ORDER.indexOf(suitOf(b.card)) ||
      tnPower(b.card) - tnPower(a.card),
  );

export function TwentyNineBoard({
  state,
  you,
  legal,
  last,
  onMove,
  size,
  height,
  dark,
  moves,
  pace,
  names,
  timeLeft = null,
}: TurnBoardProps<TnState, TnMove>) {
  const width = size;
  const tall = height ?? Math.round(size * 0.62);
  const colors = gameBoardColors(dark);
  const { felt } = colors;
  const [scores, setScores] = useState(false);
  const me = you >= 0 ? you : 0;
  const name = (seat: number) => names?.(seat) ?? (seat === you ? 'You' : `Seat ${seat + 1}`);
  const places = tableSpots(4, you);
  const spots = places.map((s) => ({ ...s, ...at(s, width, tall) }));
  const plays = legal.filter((m): m is { play: number; card: number } => 'play' in m);
  const bids = legal.flatMap((m) => ('bid' in m ? [m.bid] : []));
  const picking = legal.some((m) => 'trump' in m);
  const doubling = legal.some((m) => 'double' in m);
  const canAsk = legal.some((m) => 'ask' in m);
  const canPair = legal.some((m) => 'pair' in m);
  const playable = new Set(plays.map((m) => m.play));
  // Sides from the user's seat ("Us", "Them"); compass pairs for a watcher.
  const ourTeam = tnTeam(me);
  const sideLabel = (team: number) =>
    you < 0 ? (team === 0 ? 'N–S' : 'E–W') : team === ourTeam ? 'Us' : 'Them';

  const handCard = Math.round(Math.min(68, tall * 0.17, width / 9));
  const trickCard = Math.round(Math.min(60, tall * 0.15));
  const backCard = Math.round(Math.min(28, tall * 0.075));
  const plateWidth = Math.round(Math.min(140, width * 0.17));
  const plateHeight = 40;

  const moment = tnMoment(state, last);
  const { trick, winner, closing, roundOver } = moment;
  const lastPlay = last?.move && 'play' in last.move ? last.move : null;
  const dealing = moves && moment.dealt > 0;
  const dealAfter = closing ? tnTrickMs(pace) : 0;
  const sweepDelay = pace.step + pace.read * 1.2;
  const sweepMs = tnTrickMs(pace) - sweepDelay;

  const spotOf = (seat: number) => spots[seat]!;
  const fromOf = (seat: number) =>
    seat === me ? { x: width / 2, y: tall - handCard * 0.7 } : spotOf(seat);
  const landing = (seat: number) => {
    const p = at(towardCentre(places[seat]!, seat === me ? 0.3 : 0.32), width, tall);
    return { left: p.x - trickCard / 2, top: p.y - (trickCard * CARD_RATIO) / 2 };
  };

  const hand = you >= 0 ? sortHand(state.hands[you]!) : [];
  const fanWidth = Math.min(width * 0.6, handCard * 7.4);
  const fanLeft = (width - fanWidth) / 2;
  const fanTop = tall - handCard * CARD_RATIO * 0.9;
  const dealer = fromOf(state.dealer);
  // The second deal brings only the four new cards (positions 16 and up).
  const arriving = hand.filter((c) => moment.dealt === 1 || c.p >= 16);
  const dealGap = tnDealMs(pace) / (arriving.length + 2 || 1);
  const fan = fanLayout(hand.length, fanWidth, handCard);
  const [launch, setLaunch] = useState<(HandOrigin & { id: string }) | null>(null);
  const handOrigin = (p: number): HandOrigin | null => {
    if (!last) return null;
    if (launch?.id === `${last.before.round}-${p}`) return launch;
    const before = sortHand(last.before.hands[me] ?? []);
    const i = before.findIndex((c) => c.p === p);
    if (i < 0) return null;
    const spot = fanLayout(before.length, fanWidth, handCard)[i]!;
    return {
      x: fanLeft + spot.left + handCard / 2,
      y: fanTop + spot.top - handCard * 0.24 + (handCard * CARD_RATIO) / 2,
      rotate: spot.rotate,
    };
  };
  const myLanding = landing(me);
  const items: HandItem[] = hand.map((c, i) => {
    const ok = playable.has(c.p);
    const slot = fan[i]!;
    const order = arriving.indexOf(c);
    return {
      id: `${state.round}-${c.p}`,
      label: c.card >= 0 ? `${bridgeCardName(c.card)}${ok ? '. Play it' : ''}` : 'A card',
      ok,
      disabled: !ok,
      // It lands at the user's place in the trick, turned as the trick shows it.
      target: {
        x: myLanding.left + trickCard / 2,
        y: myLanding.top + (trickCard * CARD_RATIO) / 2,
        rotate: cardTilt(c.card, me),
        scale: trickCard / handCard,
      },
      onPress: (from) => {
        setLaunch({ ...from, id: `${state.round}-${c.p}` });
        onMove({ play: c.p, card: c.card });
      },
      face: (
        <PlayingCard
          card={c.card}
          width={handCard}
          dark={dark}
          dim={plays.length > 0 && !ok}
          lift={ok ? 4 : 0}
        />
      ),
      enter:
        dealing && order >= 0
          ? {
              from: {
                x: dealer.x - (fanLeft + slot.left + handCard / 2),
                y: dealer.y - (fanTop + slot.top + (handCard * CARD_RATIO) / 2),
                rotate: -40,
                scale: 0.5,
              },
              delay: dealAfter + order * dealGap,
            }
          : null,
    };
  });

  // The trumps as the user knows them, once they are picked.
  const picked = state.bidder >= 0 && !['deal', 'bid', 'trump'].includes(state.phase);
  const trump = tnTrumpFor(state, you);
  const playing = state.phase === 'play' || state.phase === 'show' || state.phase === 'reveal';
  // A line in the middle while someone else picks, or an app deals or shows by itself.
  const note =
    NOTED.has(state.phase) || (WAITED.has(state.phase) && state.current !== you)
      ? (TWENTY_NINE.note?.(state, you, name) ?? null)
      : null;
  const won = you >= 0 && state.ranks?.[you] === 1 && !state.left[you];
  const asker = last?.state.asks[last.state.asks.length - 1]?.seat ?? -1;

  const pill = {
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    gap: 4,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 10,
    backgroundColor: felt.seat,
  };
  const panel = {
    alignItems: 'center' as const,
    gap: 8,
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: 18,
    backgroundColor: felt.seat,
    borderWidth: 1,
    borderColor: felt.glow,
    boxShadow: `0 6px 16px ${felt.shadow}`,
  };

  return (
    <View style={{ width, height: tall }}>
      <FeltTable width={width} height={tall} dark={dark} />

      {/* The trumps and the bid, top left. */}
      <View
        pointerEvents="none"
        style={{ position: 'absolute', left: width * 0.08, top: tall * 0.05, gap: 4 }}
      >
        {picked && (
          <View
            accessibilityLabel={
              state.shown
                ? `${SUIT_TITLES[trump]} are trumps`
                : trump >= 0
                  ? `You hid ${TN_SUIT_NAMES[trump]} as trumps`
                  : 'The trumps are hidden'
            }
            style={pill}
          >
            {trump >= 0 ? (
              <SuitShape suit={trump} size={13} color={felt.ink} />
            ) : (
              <CardBack width={11} dark={dark} />
            )}
            <Text style={{ color: felt.ink }} className="text-xs font-bold">
              {state.shown ? 'trumps' : trump >= 0 ? 'trumps · only you know' : 'Trumps hidden'}
            </Text>
          </View>
        )}
        {state.phase !== 'deal' && (
          <View style={pill}>
            <Text style={{ color: felt.ink }} className="text-xs font-bold">
              {state.phase === 'bid'
                ? state.bid > 0
                  ? `High bid ${state.bid} · ${name(state.bidder)}`
                  : 'No bids yet'
                : state.bidder >= 0
                  ? `Bid ${tnBidText(state)} · ${name(state.bidder)}`
                  : ''}
              {playing
                ? `  ·  ${sideLabel(ourTeam)} ${state.points[ourTeam]} · ${sideLabel(1 - ourTeam)} ${state.points[1 - ourTeam]}`
                : ''}
            </Text>
          </View>
        )}
      </View>

      {/* Game score, top right. */}
      <Tap
        accessibilityRole="button"
        accessibilityLabel={`Game score: ${sideLabel(ourTeam)} ${state.scores[ourTeam]}, ${sideLabel(1 - ourTeam)} ${state.scores[1 - ourTeam]}, playing to ${state.settings.target}. Scores`}
        onPress={() => setScores(!scores)}
        style={{
          position: 'absolute',
          right: width * 0.08,
          top: tall * 0.05,
          paddingHorizontal: 10,
          paddingVertical: 4,
          borderRadius: 12,
          backgroundColor: felt.seat,
          borderWidth: 1,
          borderColor: felt.line,
        }}
      >
        <Text style={{ color: felt.ink }} className="text-xs font-bold">
          {sideLabel(ourTeam)} {tnSigned(state.scores[ourTeam]!)} · {sideLabel(1 - ourTeam)}{' '}
          {tnSigned(state.scores[1 - ourTeam]!)} · to {state.settings.target}
        </Text>
      </Tap>

      {/* The other players: name plate and cards face down. */}
      {spots.map((spot) => {
        if (spot.rel === 0) return null;
        const seat = spot.seat;
        const box = clampBox(spot.x, spot.y, plateWidth, plateHeight, width, tall);
        const count = state.hands[seat]!.length;
        const vertical = spot.side !== 'top';
        const fanLength = backCard * CARD_RATIO + backCard * 0.22 * (Math.min(count, 7) - 1);
        const backs =
          spot.side === 'top'
            ? { left: spot.x - fanLength / 2, top: box.top + plateHeight + 4 }
            : spot.side === 'left'
              ? { left: box.left + plateWidth * 0.3, top: box.top + plateHeight + 4 }
              : { left: box.left + plateWidth * 0.7 - backCard, top: box.top + plateHeight + 4 };
        const half = ['bid', 'trump', 'more'].includes(state.phase) ? 1 : 2;
        return (
          <View key={seat} pointerEvents="none">
            {count > 0 && (
              <View
                accessibilityLabel={`${name(seat)}: ${count} cards`}
                style={{ position: 'absolute', ...backs }}
              >
                <Fly
                  key={`backs-${state.round}-${half}`}
                  from={{ x: dealer.x - backs.left, y: dealer.y - backs.top, scale: 0.6 }}
                  run={dealing}
                  duration={pace.step * 1.5}
                  delay={dealAfter + spot.rel * pace.step * 0.3}
                >
                  <BacksFan count={count} width={backCard} dark={dark} vertical={vertical} />
                </Fly>
              </View>
            )}
            <View style={{ position: 'absolute', ...box }}>
              <SeatPlate
                name={name(seat)}
                detail={tnSeatLine(state, seat, you) || null}
                color={turnSeatColor('twenty-nine', state, seat)}
                active={!state.ranks && state.current === seat && !AUTOMATIC.has(state.phase)}
                gone={state.left[seat]}
                timeLeft={timeLeft}
                moves={moves}
                dark={dark}
                width={plateWidth}
                badge={seat === state.dealer ? <DealerChip dark={dark} /> : undefined}
              />
            </View>
          </View>
        );
      })}

      {/* The user's plate, bottom left. */}
      <View
        pointerEvents="none"
        style={{ position: 'absolute', left: 6, top: tall - plateHeight - 6 }}
      >
        <SeatPlate
          name={name(me)}
          detail={tnSeatLine(state, me, you) || null}
          color={turnSeatColor('twenty-nine', state, me)}
          active={!state.ranks && state.current === me && !AUTOMATIC.has(state.phase)}
          gone={state.left[me]}
          timeLeft={timeLeft}
          moves={moves}
          dark={dark}
          width={plateWidth}
          badge={me === state.dealer ? <DealerChip dark={dark} /> : undefined}
        />
      </View>

      {/* The trick. */}
      {trick.map((p) => {
        const spot = landing(p.seat);
        const fresh = lastPlay?.play === p.p && last!.seat === p.seat;
        const mine = fresh && p.seat === me ? handOrigin(p.p) : null;
        const from = mine ?? fromOf(p.seat);
        const tilt = cardTilt(p.card, p.seat);
        const take = winner !== null ? spotOf(winner) : null;
        const isWinner = winner === p.seat;
        return (
          <Sweep
            key={`${state.round}-${p.p}-${closing ? last!.id : 'open'}`}
            to={
              take
                ? {
                    x: take.x - spot.left - trickCard / 2,
                    y: take.y - spot.top - (trickCard * CARD_RATIO) / 2,
                  }
                : { x: 0, y: 0 }
            }
            run={moves && closing}
            delay={sweepDelay}
            duration={sweepMs}
            style={{
              position: 'absolute',
              left: spot.left,
              top: spot.top,
              zIndex: isWinner ? 2 : 1,
            }}
          >
            <Fly
              from={{
                x: from.x - spot.left - trickCard / 2,
                y: from.y - spot.top - (trickCard * CARD_RATIO) / 2,
                rotate: mine ? mine.rotate - tilt : -25,
                scale: mine ? handCard / trickCard : 0.8,
              }}
              // The user's card already flew here from the hand.
              run={moves && fresh && !mine?.landed}
              duration={pace.step}
            >
              <View
                accessibilityLabel={`${name(p.seat)}: ${bridgeCardName(p.card)}${isWinner ? ', takes the trick' : ''}`}
                style={{ transform: [{ rotate: `${tilt}deg` }] }}
              >
                <PlayingCard card={p.card} width={trickCard} dark={dark} glow={isWinner} lift={2} />
              </View>
            </Fly>
          </Sweep>
        );
      })}

      {/* The trick's points rising off its winner. */}
      {closing && winner !== null && moves && moment.trickPoints > 0 && (
        <Flash
          key={`plus-${last!.id}`}
          run
          rise
          delay={tnTrickMs(pace) - pace.read * 0.6}
          duration={900}
          style={{
            position: 'absolute',
            left: spotOf(winner).x - 20,
            top: spotOf(winner).y - (winner === me ? 90 : 34),
            width: 40,
            alignItems: 'center',
          }}
        >
          <Text style={{ color: felt.glow }} className="text-lg font-bold">
            +{moment.trickPoints}
          </Text>
        </Flash>
      )}

      {note && (
        <View
          pointerEvents="none"
          style={{ position: 'absolute', left: 0, right: 0, top: tall * 0.4, alignItems: 'center' }}
        >
          <Text
            accessibilityLiveRegion="polite"
            style={{ color: felt.ink }}
            className="text-center text-sm font-bold"
          >
            {note}
          </Text>
        </View>
      )}

      {/* The trumps turning up. */}
      {moment.shown && state.shown && (
        <Flash
          key={`shown-${last!.id}`}
          run={moves}
          duration={2400}
          style={{
            position: 'absolute',
            left: 0,
            right: 0,
            top: tall * 0.24,
            alignItems: 'center',
          }}
        >
          <View accessibilityLiveRegion="polite" style={{ ...panel, flexDirection: 'row' }}>
            <SuitShape suit={state.trump} size={26} color={felt.glow} />
            <Text style={{ color: felt.ink }} className="text-sm font-bold">
              {asker >= 0 ? `${name(asker)} asked · ` : ''}
              {SUIT_TITLES[state.trump]} are trumps
            </Text>
          </View>
        </Flash>
      )}

      {moment.pair && state.pair >= 0 && (
        <Flash
          key={`pair-${last!.id}`}
          run={moves}
          duration={2400}
          style={{
            position: 'absolute',
            left: 0,
            right: 0,
            top: tall * 0.24,
            alignItems: 'center',
          }}
        >
          <View accessibilityLiveRegion="polite" style={panel}>
            <Text style={{ color: felt.glow }} className="text-sm font-bold">
              {name(state.pair)} {state.pair === you ? 'show' : 'shows'} the pair
            </Text>
            <Text style={{ color: felt.ink }} className="text-xs">
              King and queen of trumps: the bid is now {state.target}
            </Text>
          </View>
        </Flash>
      )}

      {roundOver && (
        <Flash
          key={`round-${last!.id}`}
          run={moves}
          delay={closing ? tnTrickMs(pace) : 0}
          duration={3200}
          style={{
            position: 'absolute',
            left: 0,
            right: 0,
            top: tall * 0.26,
            alignItems: 'center',
          }}
        >
          <View accessibilityLiveRegion="polite" style={{ ...panel, maxWidth: width * 0.7 }}>
            <Text style={{ color: felt.glow }} className="text-sm font-bold">
              Round {last!.state.history.length}
            </Text>
            <Text style={{ color: felt.ink }} className="text-center text-xs">
              {tnRoundLine(roundOver, you, name)}
            </Text>
          </View>
        </Flash>
      )}

      {/* The user's hand. */}
      {you >= 0 && hand.length > 0 && (
        <HandFan
          items={items}
          left={fanLeft}
          top={fanTop}
          width={fanWidth}
          cardWidth={handCard}
          cardHeight={Math.round(handCard * CARD_RATIO)}
          moves={moves}
          dark={dark}
          duration={pace.step * 1.2}
        />
      )}
      {you < 0 && state.hands[0]!.length > 0 && (
        <View
          pointerEvents="none"
          style={{
            position: 'absolute',
            left: width / 2 - backCard * 2,
            top: tall - backCard * 2.2,
          }}
        >
          <BacksFan count={state.hands[0]!.length} width={backCard} dark={dark} />
        </View>
      )}

      {/* Asking for the trumps, showing a pair: bottom right, clear of the hand. */}
      {(canAsk || canPair) && (
        <View style={{ position: 'absolute', right: 8, bottom: 8, gap: 6, zIndex: 5 }}>
          {canPair && (
            <ActionButton
              label="Show pair"
              hint="King and queen of trumps"
              onPress={() => onMove({ pair: true })}
            />
          )}
          {canAsk && (
            <ActionButton
              label="Ask for trumps"
              hint="Then play a trump if you have one"
              onPress={() => onMove({ ask: true })}
            />
          )}
        </View>
      )}

      {/* The bid. */}
      {bids.length > 0 && (
        <Overlay tall={tall} width={width}>
          <View style={panel}>
            <Text
              accessibilityLiveRegion="polite"
              style={{ color: felt.ink }}
              className="font-bold"
            >
              {tnForcedBid(state) ? 'Everyone passed: you must bid' : 'Your bid'}
            </Text>
            <Text style={{ color: felt.ink }} className="text-xs">
              {state.bid > 0
                ? `High bid ${state.bid} · ${name(state.bidder)}`
                : 'The card points your side will take (28 in all)'}
            </Text>
            <View className="flex-row flex-wrap justify-center gap-1.5">
              {bids
                .filter((b) => b > 0)
                .map((b) => (
                  <Tap
                    key={b}
                    accessibilityRole="button"
                    accessibilityLabel={`Bid ${b}`}
                    feedback="selection"
                    hitSlop={4}
                    onPress={() => onMove({ bid: b })}
                    className="h-10 w-10 items-center justify-center rounded-full bg-primary"
                  >
                    <Text className="text-base font-bold text-on-primary">{b}</Text>
                  </Tap>
                ))}
            </View>
            {bids.includes(0) && (
              <Tap
                accessibilityRole="button"
                accessibilityLabel="Pass"
                feedback="selection"
                onPress={() => onMove({ bid: 0 })}
                className="items-center rounded-full px-6 py-2"
                style={{ backgroundColor: felt.cloth }}
              >
                <Text style={{ color: felt.ink }} className="text-sm font-bold">
                  Pass
                </Text>
              </Tap>
            )}
          </View>
        </Overlay>
      )}

      {/* The trump suit, picked in secret. */}
      {picking && (
        <Overlay tall={tall} width={width}>
          <View style={panel}>
            <Text
              accessibilityLiveRegion="polite"
              style={{ color: felt.ink }}
              className="font-bold"
            >
              Pick the trump suit
            </Text>
            <Text style={{ color: felt.ink }} className="text-xs">
              Only you will see it, until someone who can’t follow suit asks.
            </Text>
            <View className="flex-row gap-3">
              {[0, 1, 2, 3].map((suit) => (
                <Tap
                  key={suit}
                  accessibilityRole="button"
                  accessibilityLabel={`${SUIT_TITLES[suit]} as trumps`}
                  feedback="selection"
                  onPress={() => onMove({ trump: suit })}
                  className="items-center gap-1"
                >
                  <View
                    style={{
                      width: 52,
                      height: 52,
                      borderRadius: 14,
                      alignItems: 'center',
                      justifyContent: 'center',
                      backgroundColor: colors.cards.face,
                      borderWidth: 1,
                      borderColor: colors.cards.pattern,
                    }}
                  >
                    <SuitShape
                      suit={suit}
                      size={28}
                      color={isRedSuit(suit) ? colors.cards.red : colors.cards.black}
                    />
                  </View>
                  <Text style={{ color: felt.ink }} className="text-xs font-bold">
                    {SUIT_TITLES[suit]}
                  </Text>
                </Tap>
              ))}
            </View>
          </View>
        </Overlay>
      )}

      {/* Double or redouble. */}
      {doubling && (
        <Overlay tall={tall} width={width}>
          <View style={panel}>
            <Text
              accessibilityLiveRegion="polite"
              style={{ color: felt.ink }}
              className="font-bold"
            >
              {state.phase === 'redouble'
                ? 'Your bid was doubled. Redouble?'
                : `Double ${name(state.bidder)}’s bid of ${state.bid}?`}
            </Text>
            <Text style={{ color: felt.ink }} className="text-xs">
              {state.phase === 'redouble'
                ? 'Redoubled, the round is worth 4 game points, won or lost.'
                : 'Doubled, the round is worth 2 game points, won or lost.'}
            </Text>
            <View className="flex-row gap-3">
              <Tap
                accessibilityRole="button"
                feedback="selection"
                onPress={() => onMove({ double: true })}
                className="items-center rounded-full bg-primary px-6 py-2"
              >
                <Text className="text-sm font-bold text-on-primary">
                  {state.phase === 'redouble' ? 'Redouble' : 'Double'}
                </Text>
              </Tap>
              <Tap
                accessibilityRole="button"
                feedback="selection"
                onPress={() => onMove({ double: false })}
                className="items-center rounded-full px-6 py-2"
                style={{ backgroundColor: felt.cloth }}
              >
                <Text style={{ color: felt.ink }} className="text-sm font-bold">
                  No
                </Text>
              </Tap>
            </View>
          </View>
        </Overlay>
      )}

      {scores && (
        <ScoreSheet
          state={state}
          you={you}
          name={name}
          dark={dark}
          sideLabel={sideLabel}
          onClose={() => setScores(false)}
        />
      )}

      <Confetti
        width={width}
        height={tall}
        run={won && moves}
        colors={[
          colors.players.red.fill,
          colors.players.yellow.fill,
          colors.players.green.fill,
          colors.players.blue.fill,
          felt.chip,
        ]}
      />
    </View>
  );
}

function Overlay({ tall, width, children }: { tall: number; width: number; children: ReactNode }) {
  return (
    <View
      style={{
        position: 'absolute',
        left: width * 0.12,
        right: width * 0.12,
        top: tall * 0.22,
        alignItems: 'center',
        zIndex: 10,
      }}
    >
      {children}
    </View>
  );
}

function ActionButton({
  label,
  hint,
  onPress,
}: {
  label: string;
  hint: string;
  onPress: () => void;
}) {
  return (
    <Tap
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityHint={hint}
      feedback="medium"
      onPress={onPress}
      className="items-center rounded-full bg-primary px-4 py-2"
    >
      <Text className="text-sm font-bold text-on-primary">{label}</Text>
    </Tap>
  );
}

function ScoreSheet({
  state,
  you,
  name,
  dark,
  sideLabel,
  onClose,
}: {
  state: TnState;
  you: number;
  name: (seat: number) => string;
  dark: boolean;
  sideLabel: (team: number) => string;
  onClose: () => void;
}) {
  const { felt } = gameBoardColors(dark);
  const ours = tnTeam(you >= 0 ? you : 0);
  const teams = [ours, 1 - ours];
  const cell = { width: '18%' as const };
  return (
    <View
      style={{
        position: 'absolute',
        left: 0,
        right: 0,
        top: 0,
        bottom: 0,
        alignItems: 'center',
        justifyContent: 'center',
        zIndex: 20,
      }}
    >
      <View
        accessibilityViewIsModal
        style={{
          width: '72%',
          maxHeight: '86%',
          borderRadius: 18,
          backgroundColor: felt.seat,
          borderWidth: 1,
          borderColor: felt.line,
          padding: 12,
          boxShadow: `0 8px 24px ${felt.shadow}`,
        }}
      >
        <ScrollView contentContainerStyle={{ gap: 4 }}>
          <View className="flex-row">
            <Text style={{ color: felt.ink }} className="flex-1 text-xs font-bold">
              Round · bid
            </Text>
            <Text style={[{ color: felt.ink }, cell]} className="text-center text-xs font-bold">
              Took
            </Text>
            {teams.map((t) => (
              <Text
                key={t}
                style={[{ color: felt.ink }, cell]}
                className="text-center text-xs font-bold"
              >
                {sideLabel(t)}
              </Text>
            ))}
          </View>
          {state.history.map((round, r) => {
            const side = tnTeam(round.bidder);
            return (
              <View key={r} className="flex-row">
                <Text style={{ color: felt.ink }} numberOfLines={1} className="flex-1 text-xs">
                  {r + 1}. {name(round.bidder)} {tnBidText(round)}
                  {round.pair >= 0 ? ' · pair' : ''}
                </Text>
                <Text style={[{ color: felt.ink }, cell]} className="text-center text-xs">
                  {round.points[side]}
                </Text>
                {teams.map((t) => (
                  <Text key={t} style={[{ color: felt.ink }, cell]} className="text-center text-xs">
                    {t === side ? (round.result === 0 ? '–' : tnSigned(round.result)) : ''}
                    {t === side && round.revoked >= 0 ? ' rule' : ''}
                  </Text>
                ))}
              </View>
            );
          })}
          <View className="flex-row pt-1" style={{ borderTopWidth: 1, borderColor: felt.line }}>
            <Text style={{ color: felt.ink }} className="flex-1 text-xs font-bold">
              Total (to {state.settings.target})
            </Text>
            <Text style={cell} />
            {teams.map((t) => (
              <Text
                key={t}
                style={[{ color: felt.glow }, cell]}
                className="text-center text-xs font-bold"
              >
                {tnSigned(state.scores[t]!)}
              </Text>
            ))}
          </View>
          {state.badDeal && (
            <Text className="text-xs text-danger">
              A dealer's cards didn't match the deal it promised.
            </Text>
          )}
        </ScrollView>
        <Tap
          accessibilityRole="button"
          accessibilityLabel="Close the scores"
          onPress={onClose}
          className="mt-2 items-center rounded-full py-2"
          style={{ backgroundColor: felt.cloth }}
        >
          <Text style={{ color: felt.ink }} className="text-sm font-bold">
            Close
          </Text>
        </Tap>
      </View>
    </View>
  );
}
