// Call Bridge on the phone (Phase 46; the 3D table of CHANGES 2026-11-22): a cloth table in
// landscape with every player at their place (the user at the bottom, the others clockwise from
// the left), their cards face down by their name plate. The trick lands in the middle, each card
// flying in from its player; a full trick goes to its winner. The user's cards fan along the
// bottom (playable ones stand up) and fly in from the dealer at each deal. A picker takes the
// call; notes show while the dealer deals or shows the deal; the round's points pop up at its end;
// the winner gets confetti. Suits are drawn shapes, not font glyphs.
import { useState } from 'react';
import { ScrollView, View } from 'react-native';

import { Tap } from '@/components/tap';
import { Text } from '@/components/text';
import {
  BRIDGE_ROUNDS,
  bridgeCardName,
  bridgeDealMs,
  bridgeSuits,
  bridgeTrickMs,
  cardTilt,
  fanLayout,
  rankOf,
  suitOf,
  tableSpots,
  towardCentre,
  trickWinner,
  turnSeatColor,
  type BridgeCard,
  type BridgeMove,
  type BridgePlay,
  type BridgeState,
} from '@pingdost/games';
import { gameBoardColors } from '@pingdost/ui-tokens';

import type { TurnBoardProps } from './board-props';
import { BacksFan, CARD_RATIO, PlayingCard, SuitShape } from '../cards/card-art';
import { HandFan, type HandItem, type HandOrigin } from '../cards/hand';
import { Confetti, Flash, Fly, Sweep } from '../cards/motion';
import { at, clampBox, DealerChip, FeltTable, SeatPlate } from '../cards/table';

/** Hand order: spades, hearts, clubs, diamonds (colors alternate), high to low. */
const SUIT_ORDER = [0, 1, 3, 2];
const SUIT_NAMES = ['Spades', 'hearts', 'diamonds', 'clubs'];

const sortHand = (cards: readonly BridgeCard[]) =>
  [...cards].sort(
    (a, b) =>
      SUIT_ORDER.indexOf(suitOf(a.card)) - SUIT_ORDER.indexOf(suitOf(b.card)) ||
      rankOf(b.card) - rankOf(a.card),
  );

const points = (tenths: number) => (tenths / 10).toFixed(1);

export function CallBridgeBoard({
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
}: TurnBoardProps<BridgeState, BridgeMove>) {
  const width = size;
  const tall = height ?? Math.round(size * 0.62);
  const colors = gameBoardColors(dark);
  const { felt } = colors;
  const [scores, setScores] = useState(false);
  const n = state.seats;
  const me = you >= 0 ? you : 0;
  const name = (seat: number) => names?.(seat) ?? (seat === you ? 'You' : `Seat ${seat + 1}`);
  // Seats as fractions of the table (for `towardCentre`) and in pixels.
  const places = tableSpots(n, you);
  const spots = places.map((s) => ({ ...s, ...at(s, width, tall) }));
  const plays = legal.filter((m): m is { play: number; card: number } => 'play' in m);
  const calls = legal.filter((m): m is { call: number } => 'call' in m);
  const playable = new Set(plays.map((m) => m.play));

  const handCard = Math.round(Math.min(68, tall * 0.17, width / 9));
  const trickCard = Math.round(Math.min(60, tall * 0.15));
  const backCard = Math.round(Math.min(28, tall * 0.075));
  const plateWidth = Math.round(Math.min(140, width * 0.17));
  const plateHeight = 40;

  // The step just shown: a card played, a trick completed, a deal, a round's end.
  const lastPlay = last?.move && 'play' in last.move ? last.move : null;
  const closing =
    !!lastPlay && last!.before.phase === 'play' && last!.before.trick.length === n - 1;
  const trick: BridgePlay[] =
    state.trick.length > 0
      ? state.trick
      : closing
        ? [...last!.before.trick, { seat: last!.seat, card: lastPlay.card, p: lastPlay.play }]
        : [];
  const winner = trick.length === n ? trickWinner(trick) : null;
  const dealt =
    !!last &&
    last.state.round === state.round &&
    state.phase === 'call' &&
    (last.before.phase === 'deal' || last.before.round !== state.round);
  const opening = !last && state.turns === 0 && state.phase === 'call';
  const dealing = moves && (dealt || opening);
  const dealAfter = closing ? bridgeTrickMs(pace) : 0;
  const roundOver =
    !!last && last.state.history.length > last.before.history.length
      ? last.state.history[last.state.history.length - 1]!
      : null;
  const sweepDelay = pace.step + pace.read * 1.2;
  const sweepMs = bridgeTrickMs(pace) - sweepDelay;

  const spotOf = (seat: number) => spots[seat]!;
  // Your cards leave from the middle of your hand; everyone else's from their seat.
  const fromOf = (seat: number) =>
    seat === me ? { x: width / 2, y: tall - handCard * 0.7 } : spotOf(seat);
  const landing = (seat: number) => {
    const p = at(towardCentre(places[seat]!, seat === me ? 0.3 : 0.32), width, tall);
    return { left: p.x - trickCard / 2, top: p.y - (trickCard * CARD_RATIO) / 2 };
  };

  // The hand, sorted by suit then rank.
  const hand = you >= 0 ? sortHand(state.hands[you]!) : [];
  const fanWidth = Math.min(width * 0.62, handCard * 9.6);
  const fanLeft = (width - fanWidth) / 2;
  const fanTop = tall - handCard * CARD_RATIO * 0.9;
  const dealer = fromOf(state.dealer);
  const dealGap = bridgeDealMs(pace) / (hand.length + 2 || 1);
  const fan = fanLayout(hand.length, fanWidth, handCard);
  // Where the user's card left the hand: the swipe's end, else its place in the hand before.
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
      enter: dealing
        ? {
            from: {
              x: dealer.x - (fanLeft + slot.left + handCard / 2),
              y: dealer.y - (fanTop + slot.top + (handCard * CARD_RATIO) / 2),
              rotate: -40,
              scale: 0.5,
            },
            delay: dealAfter + i * dealGap,
          }
        : null,
    };
  });

  const dealerName = state.dealer === you ? 'You' : name(state.dealer);
  const note =
    state.phase === 'deal'
      ? dealerName === 'You'
        ? 'You are dealing…'
        : `${dealerName} is dealing…`
      : state.phase === 'reveal'
        ? 'The dealer shows the deal so everyone can check it…'
        : null;
  const round = Math.min(state.round + 1, BRIDGE_ROUNDS);
  const won = you >= 0 && state.ranks?.[you] === 1 && !state.left[you];

  return (
    <View style={{ width, height: tall }}>
      <FeltTable width={width} height={tall} dark={dark} />

      {/* Trumps and the suits in play, top left. */}
      <View
        accessibilityLabel={`Spades are trumps. ${
          n < 4
            ? `Suits in play: ${bridgeSuits(n)
                .map((s) => SUIT_NAMES[s])
                .join(', ')}`
            : 'All four suits'
        }`}
        style={{
          position: 'absolute',
          left: width * 0.1,
          top: tall * 0.06,
          flexDirection: 'row',
          alignItems: 'center',
          gap: 4,
          paddingHorizontal: 8,
          paddingVertical: 3,
          borderRadius: 10,
          backgroundColor: felt.seat,
        }}
      >
        <SuitShape suit={0} size={13} color={felt.ink} />
        <Text style={{ color: felt.ink }} className="text-xs font-bold">
          trumps
        </Text>
        {n < 4 && (
          <View style={{ flexDirection: 'row', gap: 2, marginLeft: 4 }}>
            {bridgeSuits(n).map((s) => (
              <SuitShape key={s} suit={s} size={11} color={felt.ink} />
            ))}
          </View>
        )}
      </View>

      {/* Round and scores, top right. */}
      <Tap
        accessibilityRole="button"
        accessibilityLabel={`Round ${round} of ${BRIDGE_ROUNDS}. Scores`}
        onPress={() => setScores(!scores)}
        style={{
          position: 'absolute',
          right: width * 0.1,
          top: tall * 0.06,
          paddingHorizontal: 10,
          paddingVertical: 4,
          borderRadius: 12,
          backgroundColor: felt.seat,
          borderWidth: 1,
          borderColor: felt.line,
        }}
      >
        <Text style={{ color: felt.ink }} className="text-xs font-bold">
          Round {round}/{BRIDGE_ROUNDS} · Scores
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
        return (
          <View key={seat} pointerEvents="none">
            {count > 0 && (
              <View
                accessibilityLabel={`${name(seat)}: ${count} cards`}
                style={{ position: 'absolute', ...backs }}
              >
                <Fly
                  key={`backs-${state.round}`}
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
                detail={seatLine(state, seat)}
                color={turnSeatColor('call-bridge', state, seat)}
                active={!state.ranks && state.current === seat && state.phase !== 'deal'}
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
          detail={seatLine(state, me)}
          color={turnSeatColor('call-bridge', state, me)}
          active={!state.ranks && state.current === me && state.phase !== 'deal'}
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
        // The user's card starts where it left the hand, at hand size; others from their seat.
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

      {/* +1 rising off the trick's winner. */}
      {closing && winner !== null && moves && (
        <Flash
          key={`plus-${last!.id}`}
          run
          rise
          delay={bridgeTrickMs(pace) - pace.read * 0.6}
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
            +1
          </Text>
        </Flash>
      )}

      {/* Notes in the middle of the cloth. */}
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

      {/* The round's points. */}
      {roundOver && (
        <Flash
          key={`round-${last!.id}`}
          run={moves}
          delay={closing ? bridgeTrickMs(pace) : 0}
          duration={2800}
          style={{
            position: 'absolute',
            left: 0,
            right: 0,
            top: tall * 0.26,
            alignItems: 'center',
          }}
        >
          <View
            accessibilityLiveRegion="polite"
            style={{
              paddingHorizontal: 14,
              paddingVertical: 8,
              borderRadius: 14,
              backgroundColor: felt.seat,
              borderWidth: 1,
              borderColor: felt.glow,
              alignItems: 'center',
              gap: 2,
            }}
          >
            <Text style={{ color: felt.glow }} className="text-sm font-bold">
              Round {last!.state.history.length} scores
            </Text>
            <Text style={{ color: felt.ink }} className="text-xs">
              {roundOver.points
                .map(
                  (p, s) =>
                    `${name(s)} ${p >= 0 ? '+' : ''}${points(p)} (${roundOver.tricks[s]}/${roundOver.calls[s]})`,
                )
                .join('  ·  ')}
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

      {/* The call. */}
      {calls.length > 0 && (
        <View
          style={{
            position: 'absolute',
            left: width * 0.12,
            right: width * 0.12,
            top: tall * 0.3,
            alignItems: 'center',
            zIndex: 10,
          }}
        >
          <View
            style={{
              alignItems: 'center',
              gap: 8,
              paddingHorizontal: 12,
              paddingVertical: 10,
              borderRadius: 18,
              backgroundColor: felt.seat,
              borderWidth: 1,
              borderColor: felt.glow,
              boxShadow: `0 6px 16px ${felt.shadow}`,
            }}
          >
            <Text
              accessibilityLiveRegion="polite"
              style={{ color: felt.ink }}
              className="font-bold"
            >
              How many tricks will you take?
            </Text>
            <View className="flex-row flex-wrap justify-center gap-1.5">
              {calls.map((m) => (
                <Tap
                  key={m.call}
                  accessibilityRole="button"
                  accessibilityLabel={`Call ${m.call}`}
                  feedback="selection"
                  hitSlop={4}
                  onPress={() => onMove(m)}
                  className="h-10 w-10 items-center justify-center rounded-full bg-primary"
                >
                  <Text className="text-base font-bold text-on-primary">{m.call}</Text>
                </Tap>
              ))}
            </View>
          </View>
        </View>
      )}

      {scores && (
        <ScoreSheet state={state} name={name} dark={dark} onClose={() => setScores(false)} />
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

/** A seat's line on its plate: total, and this round's call and tricks. */
function seatLine(state: BridgeState, seat: number): string {
  if (state.left[seat]) return 'Left';
  const total = points(state.scores[seat]!);
  const call = state.calls[seat]!;
  return call > 0 ? `${total} · took ${state.tricks[seat]}/${call}` : `${total} points`;
}

function ScoreSheet({
  state,
  name,
  dark,
  onClose,
}: {
  state: BridgeState;
  name: (seat: number) => string;
  dark: boolean;
  onClose: () => void;
}) {
  const { felt } = gameBoardColors(dark);
  const column = { width: `${Math.floor(70 / state.seats)}%` as const };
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
          width: '70%',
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
              Round
            </Text>
            {state.scores.map((_, s) => (
              <Text
                key={s}
                numberOfLines={1}
                style={[{ color: felt.ink }, column]}
                className="text-center text-xs font-bold"
              >
                {name(s)}
              </Text>
            ))}
          </View>
          {state.history.map((round, r) => (
            <View key={r} className="flex-row">
              <Text style={{ color: felt.ink }} className="flex-1 text-xs">
                {r + 1}
              </Text>
              {round.points.map((p, s) => (
                <Text key={s} style={[{ color: felt.ink }, column]} className="text-center text-xs">
                  {points(p)} ({round.tricks[s]}/{round.calls[s]})
                  {round.revoked.includes(s) ? ' revoke' : ''}
                </Text>
              ))}
            </View>
          ))}
          <View className="flex-row pt-1" style={{ borderTopWidth: 1, borderColor: felt.line }}>
            <Text style={{ color: felt.ink }} className="flex-1 text-xs font-bold">
              Total
            </Text>
            {state.scores.map((v, s) => (
              <Text
                key={s}
                style={[{ color: felt.glow }, column]}
                className="text-center text-xs font-bold"
              >
                {points(v)}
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
