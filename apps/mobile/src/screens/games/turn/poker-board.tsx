// Poker on the phone (Phase 47; the 3D table of CHANGES 2026-11-22): a cloth table in landscape
// with every player at their place (the user at the bottom), their two cards face down by their
// name plate and their bet in chips in front of them. In the middle: the pot and the five shared
// cards, which turn over as they are dealt. Hole cards fly out from the dealer, bets slide in from
// the seat and into the pot, the pot slides to the winners, and hands turn up at the showdown. The
// user's two cards and what they make are at the bottom, the betting buttons on the right. Play
// chips only.
import { useEffect, useState } from 'react';
import { View } from 'react-native';

import { Tap } from '@/components/tap';
import { Text } from '@/components/text';
import { useTheme } from '@/theme/theme-root';
import {
  bridgeCardName,
  buildPots,
  formatChips,
  handName,
  handScore,
  liveSeats,
  pokerResultLine,
  pokerSeatLine,
  potTotal,
  raiseRange,
  tableSpots,
  toCall,
  towardCentre,
  turnSeatColor,
  type PokerMove,
  type PokerResult,
  type PokerState,
} from '@pingdost/games';
import { gameBoardColors } from '@pingdost/ui-tokens';

import type { TurnBoardProps } from './board-props';
import { CARD_RATIO, CardBack, PlayingCard } from '../cards/card-art';
import { Confetti, Flash, Fly, Sweep, TurnOver } from '../cards/motion';
import { at, clampBox, DealerChip, FeltTable, SeatPlate } from '../cards/table';

/** The result the table shows between hands (null while a hand is played). */
export function pokerShownResult(state: PokerState): PokerResult | null {
  if (state.phase === 'reveal') return state.last;
  if (state.phase === 'deal' && state.last && state.last.hand === state.hand - 1) return state.last;
  if (state.phase === 'done') return state.last;
  return null;
}

const ACT_WORDS: Record<string, string> = {
  fold: 'Fold',
  check: 'Check',
  call: 'Call',
  bet: 'Bet',
  raise: 'Raise',
  'all-in': 'All in',
  'small blind': 'Small blind',
  'big blind': 'Big blind',
};

/** A small stack of play chips. */
function Chips({ amount, dark, size = 16 }: { amount: number; dark: boolean; size?: number }) {
  const { felt, cards } = gameBoardColors(dark);
  const discs = Math.min(4, 1 + Math.floor(Math.log10(Math.max(1, amount))));
  return (
    <View style={{ width: size, height: size + (discs - 1) * 3 }}>
      {Array.from({ length: discs }, (_, i) => (
        <View
          key={i}
          style={{
            position: 'absolute',
            left: 0,
            bottom: i * 3,
            width: size,
            height: size,
            borderRadius: size / 2,
            backgroundColor: felt.chip,
            borderWidth: 2,
            borderStyle: 'dashed',
            borderColor: cards.edge,
            boxShadow: `0 1px 2px ${felt.shadow}`,
          }}
        />
      ))}
    </View>
  );
}

export function PokerBoard({
  state,
  you,
  legal,
  onMove,
  size,
  height,
  dark,
  moves,
  pace,
  last,
  names,
  timeLeft = null,
}: TurnBoardProps<PokerState, PokerMove>) {
  const width = size;
  const tall = height ?? Math.round(size * 0.62);
  const colors = gameBoardColors(dark);
  const { felt } = colors;
  const n = state.seats;
  const me = you >= 0 ? you : 0;
  const name = (seat: number) => names?.(seat) ?? (seat === you ? 'You' : `Seat ${seat + 1}`);
  // Seats as fractions of the table (for `towardCentre`) and in pixels.
  const places = tableSpots(n, you);
  const spots = places.map((s) => ({ ...s, ...at(s, width, tall) }));
  const result = pokerShownResult(state);
  const board = result ? result.board : state.board;
  const pot = potTotal(state);
  const pots = pot > 0 ? buildPots(state.contrib, liveSeats(state)) : [];
  const mine = you >= 0 ? (state.holes[you] ?? []) : [];
  const known = mine.length === 2 && mine[0]! >= 0;
  const folded = you >= 0 && state.dealt[you] && state.folded[you];
  const made =
    known && state.board.length >= 3 && !result
      ? handName(handScore([...mine, ...state.board]))
      : null;

  const boardCard = Math.round(Math.min(52, tall * 0.135, width / 12));
  const holeCard = Math.round(Math.min(30, tall * 0.08));
  const myCard = Math.round(Math.min(64, tall * 0.16));
  const plateWidth = Math.round(Math.min(150, width * 0.18));
  const plateHeight = 40;
  const centre = { x: width / 2, y: tall * 0.46 };
  const potAt = { x: width / 2, y: tall * 0.3 };

  // What the last step did.
  const dealtNow = !!last && last.before.phase === 'deal' && last.state.phase !== 'deal';
  const newBoardFrom =
    last && last.state.board.length > last.before.board.length ? last.before.board.length : 5;
  const resultNow = !!last && !!pokerShownResult(last.state) && !pokerShownResult(last.before);
  const betsIn =
    !!last &&
    last.before.bets.some((b) => b > 0) &&
    last.state.bets.every((b) => b === 0) &&
    last.state.hand === last.before.hand;
  const acted = last && last.kind !== 'leave' && last.move && 'act' in last.move ? last.seat : -1;

  const button = spots[state.button]!;
  const plateOf = (seat: number) => {
    const spot = spots[seat]!;
    if (spot.rel === 0) return { left: 6, top: tall - plateHeight - 6 };
    return clampBox(spot.x, spot.y, plateWidth, plateHeight, width, tall);
  };
  const holesAt = (seat: number) => {
    const spot = spots[seat]!;
    const box = plateOf(seat);
    const w = holeCard * 1.7;
    if (spot.side === 'top') return { left: spot.x - w / 2, top: box.top + plateHeight + 4 };
    if (spot.side === 'left')
      return { left: box.left + plateWidth * 0.25, top: box.top + plateHeight + 4 };
    return { left: box.left + plateWidth * 0.75 - w, top: box.top + plateHeight + 4 };
  };
  const betAt = (seat: number) =>
    seat === me
      ? { x: width / 2 + myCard * 1.6, y: tall * 0.66 }
      : at(towardCentre(places[seat]!, 0.55), width, tall);
  const won = you >= 0 && state.ranks?.[you] === 1 && !state.left[you];

  return (
    <View style={{ width, height: tall }}>
      <FeltTable width={width} height={tall} dark={dark} />

      {/* Hand number and blinds, top left. */}
      <View
        pointerEvents="none"
        style={{
          position: 'absolute',
          left: width * 0.1,
          top: tall * 0.06,
          paddingHorizontal: 8,
          paddingVertical: 3,
          borderRadius: 10,
          backgroundColor: felt.seat,
        }}
      >
        <Text style={{ color: felt.ink }} className="text-xs font-bold">
          Hand {state.hand + 1} · Blinds {formatChips(state.sb)}/{formatChips(state.bb)} · play
          chips only
        </Text>
      </View>

      {/* Every player: plate, cards, bet. */}
      {spots.map((spot) => {
        const seat = spot.seat;
        const box = plateOf(seat);
        const holes = state.holes[seat] ?? [];
        const out = state.busted.flat().includes(seat);
        const inHand = state.dealt[seat] && !state.folded[seat] && holes.length === 2;
        const shownCards = result?.shown[seat] ?? (state.shown[seat] ? holes : null);
        const faces = seat !== me && shownCards && shownCards[0]! >= 0 ? shownCards : null;
        const wasHidden = !!last && (last.before.holes[seat]?.[0] ?? -1) < 0;
        const bet = state.bets[seat] ?? 0;
        const action = state.actions[seat];
        const holesBox = holesAt(seat);
        const betSpot = betAt(seat);
        return (
          <View key={seat} pointerEvents="none">
            {seat !== me && (inHand || faces) && (
              <View style={{ position: 'absolute', ...holesBox, flexDirection: 'row' }}>
                {[0, 1].map((i) => (
                  <View
                    key={`${state.hand}-${i}`}
                    style={{
                      marginLeft: i === 0 ? 0 : -holeCard * 0.3,
                      transform: [{ rotate: `${i === 0 ? -6 : 6}deg` }],
                    }}
                  >
                    <Fly
                      from={{
                        x: button.x - holesBox.left,
                        y: button.y - holesBox.top,
                        rotate: -60,
                        scale: 0.6,
                      }}
                      run={moves && dealtNow}
                      duration={pace.step * 1.3}
                      delay={(i * n + spot.rel) * pace.step * 0.18}
                    >
                      {faces ? (
                        <TurnOver
                          run={moves && wasHidden}
                          duration={pace.step * 1.6}
                          back={<CardBack width={holeCard * 1.25} dark={dark} />}
                        >
                          <PlayingCard
                            card={faces[i]!}
                            width={holeCard * 1.25}
                            dark={dark}
                            glow={!!result && result.won[seat]! > 0}
                          />
                        </TurnOver>
                      ) : (
                        <CardBack width={holeCard} dark={dark} />
                      )}
                    </Fly>
                  </View>
                ))}
              </View>
            )}
            {bet > 0 && (
              <Fly
                key={`bet-${state.hand}-${bet}`}
                from={{
                  x: (seat === me ? width / 2 : spot.x) - betSpot.x,
                  y: (seat === me ? tall : spot.y) - betSpot.y,
                  scale: 0.8,
                }}
                run={moves && acted === seat}
                duration={pace.step}
                style={{
                  position: 'absolute',
                  left: betSpot.x - 30,
                  top: betSpot.y - 12,
                  width: 60,
                  alignItems: 'center',
                  flexDirection: 'row',
                  justifyContent: 'center',
                  gap: 3,
                }}
              >
                <Chips amount={bet} dark={dark} size={14} />
                <Text style={{ color: felt.ink }} className="text-xs font-bold">
                  {formatChips(bet)}
                </Text>
              </Fly>
            )}
            {/* Bets going into the pot when a round of betting ends. */}
            {betsIn && last.before.bets[seat]! > 0 && (
              <Sweep
                key={`in-${last.id}`}
                to={{ x: potAt.x - betSpot.x, y: potAt.y - betSpot.y }}
                run={moves}
                delay={0}
                duration={pace.step + 140}
                style={{ position: 'absolute', left: betSpot.x - 7, top: betSpot.y - 10 }}
              >
                <Chips amount={last.before.bets[seat]!} dark={dark} size={14} />
              </Sweep>
            )}
            {/* The pot going to a winner. */}
            {resultNow && result && result.won[seat]! > 0 && (
              <Sweep
                key={`win-${last.id}`}
                to={{ x: spot.x - potAt.x, y: spot.y - potAt.y }}
                run={moves}
                delay={pace.step * 2}
                duration={pace.step * 2}
                style={{ position: 'absolute', left: potAt.x - 9, top: potAt.y - 12 }}
              >
                <Chips amount={result.won[seat]!} dark={dark} size={18} />
              </Sweep>
            )}
            {acted === seat && action && moves && (
              <Flash
                key={`act-${last!.id}`}
                run
                rise
                duration={1400}
                style={{
                  position: 'absolute',
                  left: box.left,
                  width: plateWidth,
                  top: box.top - 22,
                  alignItems: 'center',
                }}
              >
                <View
                  style={{
                    paddingHorizontal: 8,
                    paddingVertical: 2,
                    borderRadius: 10,
                    backgroundColor: felt.chip,
                  }}
                >
                  <Text style={{ color: felt.seat }} className="text-xs font-bold">
                    {ACT_WORDS[action.act] ?? action.act}
                    {action.act === 'raise' || action.act === 'bet' || action.act === 'call'
                      ? ` ${formatChips(action.amount)}`
                      : ''}
                  </Text>
                </View>
              </Flash>
            )}
            {resultNow && result && result.won[seat]! > 0 && moves && (
              <Flash
                key={`won-${last.id}`}
                run
                rise
                delay={pace.step * 3}
                duration={1500}
                style={{
                  position: 'absolute',
                  left: box.left,
                  width: plateWidth,
                  top: box.top - 24,
                  alignItems: 'center',
                }}
              >
                <Text style={{ color: felt.glow }} className="text-base font-bold">
                  +{formatChips(result.won[seat]!)}
                </Text>
              </Flash>
            )}
            <View style={{ position: 'absolute', ...box }}>
              <SeatPlate
                name={name(seat)}
                detail={
                  state.left[seat] ? 'Left' : pokerSeatLine(state, seat).replace(/^Dealer · /, '')
                }
                color={turnSeatColor('poker', state, seat)}
                active={!state.ranks && state.current === seat && state.phase === 'bet'}
                gone={state.left[seat] || out || (state.dealt[seat] && state.folded[seat])}
                timeLeft={timeLeft}
                moves={moves}
                dark={dark}
                width={plateWidth}
                badge={
                  seat === state.button && !state.ranks ? <DealerChip dark={dark} /> : undefined
                }
              />
            </View>
          </View>
        );
      })}

      {/* The pot. */}
      <View
        pointerEvents="none"
        accessibilityLabel={`Pot ${formatChips(pot)} chips`}
        style={{
          position: 'absolute',
          left: potAt.x - 120,
          width: 240,
          top: potAt.y - 12,
          flexDirection: 'row',
          justifyContent: 'center',
          alignItems: 'center',
          gap: 6,
        }}
      >
        {pot > 0 && <Chips amount={pot} dark={dark} size={18} />}
        <Text style={{ color: felt.ink }} className="text-sm font-bold">
          {pot > 0 ? `Pot ${formatChips(pot)}` : ' '}
          {pots.length > 1 &&
            ` · ${pots.map((p, i) => `${i === 0 ? 'main' : 'side'} ${formatChips(p.amount)}`).join(' · ')}`}
        </Text>
      </View>

      {/* The shared cards. */}
      <View
        pointerEvents="none"
        accessibilityLabel={
          board.length > 0
            ? `On the table: ${board.map(bridgeCardName).join(', ')}`
            : 'No shared cards yet'
        }
        style={{
          position: 'absolute',
          left: centre.x - (boardCard * 5 + 6 * 4) / 2,
          top: centre.y - (boardCard * CARD_RATIO) / 2,
          flexDirection: 'row',
          gap: 6,
        }}
      >
        {Array.from({ length: 5 }, (_, i) => {
          const value = board[i];
          if (value === undefined) {
            return (
              <View
                key={i}
                style={{
                  width: boardCard,
                  height: Math.round(boardCard * CARD_RATIO),
                  borderRadius: boardCard * 0.12,
                  borderWidth: 2,
                  borderStyle: 'dashed',
                  borderColor: felt.slot,
                }}
              />
            );
          }
          const fresh = i >= newBoardFrom;
          return (
            <Fly
              key={`${state.hand}-${i}-${fresh ? last?.id : 'still'}`}
              from={{ x: button.x - centre.x, y: button.y - centre.y, rotate: -30, scale: 0.6 }}
              run={moves && fresh}
              duration={pace.step}
              delay={(i - newBoardFrom) * pace.step * 0.5}
            >
              <TurnOver
                run={moves && fresh}
                duration={pace.step * 1.4}
                delay={(i - newBoardFrom) * pace.step * 0.5 + pace.step * 0.6}
                back={<CardBack width={boardCard} dark={dark} />}
              >
                <PlayingCard card={value} width={boardCard} dark={dark} lift={2} />
              </TurnOver>
            </Fly>
          );
        })}
      </View>

      {result && (
        <View
          pointerEvents="none"
          style={{
            position: 'absolute',
            left: width * 0.2,
            right: width * 0.2,
            top: centre.y + (boardCard * CARD_RATIO) / 2 + 8,
            alignItems: 'center',
          }}
        >
          <Text
            accessibilityLiveRegion="polite"
            style={{ color: felt.ink }}
            className="text-center text-sm font-bold"
          >
            {pokerResultLine(result, name)}
          </Text>
        </View>
      )}

      {/* The user's cards. */}
      {you >= 0 && state.dealt[you] && !result && (
        <View
          pointerEvents="none"
          style={{
            position: 'absolute',
            left: width / 2 - myCard * 1.05,
            top: tall - myCard * CARD_RATIO * 0.92,
            alignItems: 'center',
          }}
        >
          <Text
            style={{
              color: felt.ink,
              position: 'absolute',
              top: -22,
              width: 220,
              left: myCard * 1.05 - 110,
            }}
            className="text-center text-sm font-bold"
          >
            {folded ? 'You folded' : (made ?? (known ? ' ' : 'Waiting for your cards…'))}
          </Text>
          <View
            accessibilityLabel={
              known
                ? `Your cards: ${mine.map(bridgeCardName).join(' and ')}`
                : 'Your cards are on the way'
            }
            style={{ flexDirection: 'row', opacity: folded ? 0.45 : 1 }}
          >
            {(mine.length === 2 ? mine : [-1, -1]).map((c, i) => (
              <View
                key={`${state.hand}-${i}`}
                style={{
                  marginLeft: i === 0 ? 0 : -myCard * 0.1,
                  transform: [
                    { rotate: `${i === 0 ? -5 : 5}deg` },
                    { translateY: i === 0 ? 0 : 2 },
                  ],
                }}
              >
                <Fly
                  from={{
                    x: button.x - width / 2,
                    y: button.y - (tall - myCard),
                    rotate: -60,
                    scale: 0.5,
                  }}
                  run={moves && dealtNow}
                  duration={pace.step * 1.3}
                  delay={i * n * pace.step * 0.18}
                >
                  <TurnOver
                    run={moves && dealtNow && c >= 0}
                    duration={pace.step * 1.4}
                    delay={pace.step * (1.3 + i * 0.4)}
                    back={<CardBack width={myCard} dark={dark} />}
                  >
                    <PlayingCard card={c} width={myCard} dark={dark} lift={4} />
                  </TurnOver>
                </Fly>
              </View>
            ))}
          </View>
        </View>
      )}

      {legal.length > 0 && (
        <BettingBar state={state} legal={legal} onMove={onMove} dark={dark} tall={tall} />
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

function BettingBar({
  state,
  legal,
  onMove,
  dark,
  tall,
}: {
  state: PokerState;
  legal: readonly PokerMove[];
  onMove: (move: PokerMove) => void;
  dark: boolean;
  tall: number;
}) {
  const { palette } = useTheme();
  const { felt } = gameBoardColors(dark);
  const range = raiseRange(state);
  const [raising, setRaising] = useState(false);
  const [amount, setAmount] = useState(range?.min ?? 0);
  // A new decision starts with the raise closed at its smallest amount.
  useEffect(() => {
    setRaising(false);
    setAmount(raiseRange(state)?.min ?? 0);
  }, [state.turns, state.hand]);
  const owe = toCall(state);
  const canFold = legal.some((m) => 'act' in m && m.act === 'fold');
  const presets = legal.flatMap((m) => ('act' in m && m.act === 'raise' ? [m.to] : []));
  const opening = state.bet === 0;
  const allIn = range ? amount >= range.max : false;
  const raiseWord = allIn ? 'All in' : opening ? 'Bet' : 'Raise to';
  const clamp = (v: number) => (range ? Math.min(range.max, Math.max(range.min, v)) : v);
  const presetLabel = (to: number, i: number) =>
    range && to >= range.max ? 'All in' : i === 0 ? 'Min' : formatChips(to);
  const plain = { backgroundColor: felt.seat, borderWidth: 1, borderColor: felt.line };
  const buttonHeight = Math.min(44, Math.max(36, tall * 0.11));

  return (
    <View style={{ position: 'absolute', right: 10, bottom: 8, width: 150, gap: 6 }}>
      {raising && range && (
        <View
          style={{
            position: 'absolute',
            right: 0,
            bottom: buttonHeight * 3 + 18,
            width: 250,
            gap: 8,
            padding: 10,
            borderRadius: 16,
            backgroundColor: felt.seat,
            borderWidth: 1,
            borderColor: felt.glow,
            boxShadow: `0 6px 16px ${felt.shadow}`,
          }}
        >
          <View className="flex-row items-center justify-between">
            <Tap
              accessibilityRole="button"
              accessibilityLabel={`Less, ${formatChips(state.bb)} chips`}
              feedback="selection"
              onPress={() => setAmount(clamp(amount - state.bb))}
              className="h-10 w-10 items-center justify-center rounded-full"
              style={{ backgroundColor: felt.cloth }}
            >
              <Text style={{ color: felt.ink }} className="text-xl font-bold">
                −
              </Text>
            </Tap>
            <Text
              accessibilityLiveRegion="polite"
              style={{ color: felt.ink }}
              className="text-xl font-bold"
            >
              {formatChips(amount)}
            </Text>
            <Tap
              accessibilityRole="button"
              accessibilityLabel={`More, ${formatChips(state.bb)} chips`}
              feedback="selection"
              onPress={() => setAmount(clamp(amount + state.bb))}
              className="h-10 w-10 items-center justify-center rounded-full"
              style={{ backgroundColor: felt.cloth }}
            >
              <Text style={{ color: felt.ink }} className="text-xl font-bold">
                +
              </Text>
            </Tap>
          </View>
          <View className="flex-row flex-wrap justify-center gap-1.5">
            {presets.map((to, i) => (
              <Tap
                key={to}
                accessibilityRole="button"
                accessibilityLabel={`${presetLabel(to, i)}: ${formatChips(to)} chips`}
                feedback="selection"
                onPress={() => setAmount(to)}
                className="rounded-full px-3 py-1"
                style={{ backgroundColor: to === amount ? palette.primary : felt.cloth }}
              >
                <Text
                  className="text-xs font-bold"
                  style={{ color: to === amount ? palette['on-primary'] : felt.ink }}
                >
                  {presetLabel(to, i)}
                </Text>
              </Tap>
            ))}
          </View>
        </View>
      )}
      {canFold && (
        <Tap
          accessibilityRole="button"
          accessibilityLabel="Fold"
          feedback="light"
          onPress={() => onMove({ act: 'fold' })}
          className="items-center justify-center rounded-full"
          style={[plain, { height: buttonHeight }]}
        >
          <Text style={{ color: felt.ink }} className="font-bold">
            Fold
          </Text>
        </Tap>
      )}
      <Tap
        accessibilityRole="button"
        accessibilityLabel={owe > 0 ? `Call ${formatChips(owe)} chips` : 'Check'}
        feedback="light"
        onPress={() => onMove(owe > 0 ? { act: 'call' } : { act: 'check' })}
        className="items-center justify-center rounded-full"
        style={[plain, { height: buttonHeight }]}
      >
        <Text style={{ color: felt.ink }} className="font-bold">
          {owe > 0
            ? owe >= state.stacks[state.current]!
              ? `All in ${formatChips(owe)}`
              : `Call ${formatChips(owe)}`
            : 'Check'}
        </Text>
      </Tap>
      {range && (
        <Tap
          accessibilityRole="button"
          accessibilityLabel={
            raising ? `${raiseWord} ${formatChips(amount)} chips` : opening ? 'Bet' : 'Raise'
          }
          feedback="medium"
          onPress={() => {
            if (raising) onMove({ act: 'raise', to: amount });
            else setRaising(true);
          }}
          className="items-center justify-center rounded-full bg-primary px-2"
          style={{ height: buttonHeight }}
        >
          <Text numberOfLines={1} className="font-bold text-on-primary">
            {raising ? `${raiseWord} ${formatChips(amount)}` : opening ? 'Bet' : 'Raise'}
          </Text>
        </Tap>
      )}
    </View>
  );
}
