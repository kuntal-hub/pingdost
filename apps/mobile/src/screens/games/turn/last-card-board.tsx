// Last Card on the phone (Phase 45; the 3D table of CHANGES 2026-11-22): a cloth table in
// landscape with every player at their place (the user at the bottom), their cards face down by
// their name plate. In the middle: the draw pile, and the pile with the color in play glowing
// round it. A played card flies from its player to the pile; drawn cards fly from the draw pile to
// whoever drew them; the opening deal goes round the table. The user's hand fans along the bottom
// (cards that can be played stand up). A wild asks for a color; with two cards left, "Last card!"
// must be tapped before playing one. Cards are PingDost's own design.
import { useRef, useState } from 'react';
import { View } from 'react-native';
import Svg, { Circle, Line, Path } from 'react-native-svg';

import { Icon, RotateCcwIcon } from '@/components/icon';
import { Tap } from '@/components/tap';
import { Text } from '@/components/text';
import { useTheme } from '@/theme/theme-root';
import {
  cardFace,
  cardName,
  cardTilt,
  DRAW_TWO,
  fanLayout,
  isWild,
  LAST_CARD_COLORS,
  REVERSE,
  SKIP,
  tableSpots,
  turnSeatColor,
  WILD_DRAW_FOUR,
  type LastCardMove,
  type LastCardState,
} from '@pingdost/games';
import { gameBoardColors } from '@pingdost/ui-tokens';

import type { TurnBoardProps } from './board-props';
import { BacksFan, CardBack, CardShell } from '../cards/card-art';
import { HandFan, type HandFanHandle, type HandItem, type HandOrigin } from '../cards/hand';
import { Confetti, Fly, Glow, Sweep } from '../cards/motion';
import { at, clampBox, FeltTable, SeatPlate } from '../cards/table';

const RATIO = 1.45;

// Not `Symbol`: a module-level name like that hides the global `Symbol`, and the React Compiler's
// output calls `Symbol.for(...)` in every component of the file (the board crashed on open).
function CardSymbol({ value, size, color }: { value: number; size: number; color: string }) {
  const s = size;
  if (value === SKIP) {
    return (
      <Svg width={s} height={s} viewBox="0 0 24 24">
        <Circle cx={12} cy={12} r={8} stroke={color} strokeWidth={3} fill="none" />
        <Line
          x1={6.5}
          y1={17.5}
          x2={17.5}
          y2={6.5}
          stroke={color}
          strokeWidth={3}
          strokeLinecap="round"
        />
      </Svg>
    );
  }
  if (value === REVERSE) {
    return (
      <Svg width={s} height={s} viewBox="0 0 24 24">
        <Path
          d="M5 9 h11 l-3 -3.5 M19 15 H8 l3 3.5"
          stroke={color}
          strokeWidth={2.8}
          strokeLinecap="round"
          strokeLinejoin="round"
          fill="none"
        />
      </Svg>
    );
  }
  return null;
}

/** One card face (or its back), standing on the table in 3D. */
export function CardView({
  card,
  width,
  dark,
  dim = false,
  lift = 0,
}: {
  card: number | null;
  width: number;
  dark: boolean;
  dim?: boolean;
  lift?: number;
}) {
  const colors = gameBoardColors(dark);
  const height = Math.round(width * RATIO);
  if (card === null || card === 0) return <CardBack width={width} dark={dark} lift={lift} />;
  const face = cardFace(card);
  const wild = isWild(card);
  const look = wild ? null : colors.players[LAST_CARD_COLORS[face.color]!];
  const fill = look?.fill ?? colors.cards.wild;
  const ink = look?.on ?? colors.cards.edge;
  const label =
    face.value <= 9
      ? String(face.value)
      : face.value === DRAW_TWO
        ? '+2'
        : face.value === WILD_DRAW_FOUR
          ? '+4'
          : '';
  return (
    <CardShell
      width={width}
      height={height}
      fill={fill}
      border={colors.cards.edge}
      borderWidth={Math.max(1.5, width * 0.04)}
      lift={lift}
      dim={dim}
      dark={dark}
    >
      <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}>
        <View
          style={{
            width: width * 0.7,
            height: width * 0.7,
            borderRadius: width,
            backgroundColor: colors.cards.shine,
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          <View>
            {wild ? (
              <Svg width={width * 0.56} height={width * 0.56} viewBox="0 0 20 20">
                {LAST_CARD_COLORS.map((c, i) => (
                  <Path
                    key={c}
                    d={
                      [
                        'M10 10 L10 1 A9 9 0 0 1 19 10 Z',
                        'M10 10 L19 10 A9 9 0 0 1 10 19 Z',
                        'M10 10 L10 19 A9 9 0 0 1 1 10 Z',
                        'M10 10 L1 10 A9 9 0 0 1 10 1 Z',
                      ][i]
                    }
                    fill={colors.players[c].fill}
                  />
                ))}
              </Svg>
            ) : label ? null : (
              <CardSymbol value={face.value} size={width * 0.5} color={ink} />
            )}
            {label !== '' && (
              <Text
                style={{
                  position: wild ? 'absolute' : 'relative',
                  alignSelf: 'center',
                  top: wild ? width * 0.12 : 0,
                  color: ink,
                  fontSize: width * (label.length > 1 ? 0.3 : 0.42),
                  fontWeight: '800',
                }}
              >
                {label}
              </Text>
            )}
          </View>
        </View>
      </View>
      <View style={{ position: 'absolute', left: width * 0.08, top: width * 0.03 }}>
        {label ? (
          <Text style={{ color: ink, fontSize: width * 0.18, fontWeight: '800' }}>{label}</Text>
        ) : (
          <CardSymbol value={face.value} size={width * 0.22} color={ink} />
        )}
      </View>
    </CardShell>
  );
}

const COLOR_NAMES = ['Red', 'Yellow', 'Green', 'Blue'];

export function LastCardBoard({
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
}: TurnBoardProps<LastCardState, LastCardMove>) {
  const width = size;
  const tall = height ?? Math.round(size * 0.62);
  const { palette } = useTheme();
  const colors = gameBoardColors(dark);
  const { felt } = colors;
  const [wildFor, setWildFor] = useState<{ play: number; card: number } | null>(null);
  const [armed, setArmed] = useState(false);
  // The last few cards on the pile, drawn under the top one. Kept as the render sees a new top
  // (not in an effect, which drew the whole table a second time after every move).
  const [pile, setPile] = useState<number[]>([state.top]);
  if (pile[pile.length - 1] !== state.top) setPile([...pile.slice(-2), state.top]);
  const hand = useRef<HandFanHandle>(null);

  const n = state.seats;
  const me = you >= 0 ? you : 0;
  const name = (seat: number) => names?.(seat) ?? (seat === you ? 'You' : `Player ${seat + 1}`);
  const spots = tableSpots(n, you).map((s) => ({ ...s, ...at(s, width, tall) }));
  const plays = legal.filter((m): m is Extract<LastCardMove, { play: number }> => 'play' in m);
  const canDraw = legal.some((m) => 'draw' in m);
  const canPass = legal.some((m) => 'pass' in m && !('draw' in m));
  const playable = new Set(plays.map((m) => m.play));
  const mine = you >= 0 ? state.hands[you]! : [];
  const needsCall = mine.length === 2 && plays.length > 0;
  const colorLook = colors.players[LAST_CARD_COLORS[state.color]!];

  const handCard = Math.round(Math.min(64, tall * 0.16, width / 9));
  const pileCard = Math.round(Math.min(64, tall * 0.17));
  const backCard = Math.round(Math.min(28, tall * 0.075));
  const plateWidth = Math.round(Math.min(140, width * 0.17));
  const plateHeight = 40;
  const deck = { x: width * 0.41, y: tall * 0.42 };
  const discard = { x: width * 0.56, y: tall * 0.42 };
  const pileHeight = pileCard * RATIO;

  const lastPlay = last?.move && 'play' in last.move ? last.move : null;
  const opening = !last && state.turns === 0;
  const fromOf = (seat: number) =>
    seat === me ? { x: width / 2, y: tall - handCard * 0.7 } : spots[seat]!;
  // Cards that came into hands with the last step (draws, and a +2 or +4 landing on someone).
  const grew = (seat: number) =>
    last && moves
      ? Math.max(0, last.state.hands[seat]!.length - last.before.hands[seat]!.length)
      : 0;
  const newKeys = new Set(
    last && you >= 0
      ? state.hands[you]!.filter((c) => !last.before.hands[you]!.some((b) => b.k === c.k)).map(
          (c) => c.k,
        )
      : [],
  );
  const backsAt = (seat: number) => {
    const spot = spots[seat]!;
    const box = clampBox(spot.x, spot.y, plateWidth, plateHeight, width, tall);
    const count = state.hands[seat]!.length;
    const fanLength = backCard * 1.42 + backCard * 0.22 * (Math.min(count, 7) - 1);
    if (spot.side === 'top')
      return { box, left: spot.x - fanLength / 2, top: box.top + plateHeight + 4 };
    if (spot.side === 'left')
      return { box, left: box.left + plateWidth * 0.3, top: box.top + plateHeight + 4 };
    return { box, left: box.left + plateWidth * 0.7 - backCard, top: box.top + plateHeight + 4 };
  };

  const playCard = (k: number, card: number) => {
    if (isWild(card)) {
      setWildFor({ play: k, card });
      return;
    }
    onMove({ play: k, card, call: armed });
    setArmed(false);
  };

  // The hand.
  const fanWidthFor = (count: number) => Math.min(width * 0.6, handCard * (count > 9 ? 10 : 8));
  const fanWidth = fanWidthFor(mine.length);
  const fanLeft = (width - fanWidth) / 2;
  const fanTop = tall - handCard * RATIO * 0.9;
  const fan = fanLayout(mine.length, fanWidth, handCard);
  // Where the user's card left the hand: the swipe's end, else its place in the hand before.
  const [launch, setLaunch] = useState<(HandOrigin & { id: number }) | null>(null);
  const handOrigin = (k: number): HandOrigin | null => {
    if (launch?.id === k) return launch;
    if (!last) return null;
    const before = last.before.hands[me] ?? [];
    const i = before.findIndex((c) => c.k === k);
    if (i < 0) return null;
    const w = fanWidthFor(before.length);
    const spot = fanLayout(before.length, w, handCard)[i]!;
    return {
      x: (width - w) / 2 + spot.left + handCard / 2,
      y: fanTop + spot.top - handCard * 0.24 + (handCard * RATIO) / 2,
      rotate: spot.rotate,
    };
  };
  const items: HandItem[] = mine.map((c, i) => {
    const ok = playable.has(c.k);
    const slot = fan[i]!;
    const arriving = moves && (opening || newKeys.has(c.k));
    return {
      id: c.k,
      label: `${cardName(c.card)}${ok ? '. Play it' : ''}`,
      ok,
      disabled: !ok,
      // It lands on the pile, turned as the pile shows it.
      target: {
        x: discard.x,
        y: discard.y,
        rotate: cardTilt(c.card, 1),
        scale: pileCard / handCard,
      },
      ask: isWild(c.card),
      onPress: (from) => {
        setLaunch({ ...from, id: c.k });
        playCard(c.k, c.card);
      },
      face: (
        <CardView
          card={c.card}
          width={handCard}
          dark={dark}
          dim={plays.length > 0 && !ok}
          lift={ok ? 4 : 0}
        />
      ),
      enter: arriving
        ? {
            from: {
              x: deck.x - (fanLeft + slot.left + handCard / 2),
              y: deck.y - (fanTop + slot.top + (handCard * RATIO) / 2),
              rotate: -30,
              scale: 0.6,
            },
            delay: opening ? i * pace.step * 0.35 : 0,
          }
        : null,
    };
  });
  const won = you >= 0 && state.ranks?.[you] === 1 && !state.left[you];
  // The card on the pile came from the user's hand (where it was) or another player's seat.
  const topOrigin = lastPlay && last!.seat === me ? handOrigin(lastPlay.play) : null;
  const topFrom = topOrigin ?? fromOf(last?.seat ?? me);
  const topTilt = cardTilt(state.top, 1);

  return (
    <View style={{ width, height: tall }}>
      <FeltTable width={width} height={tall} dark={dark} />

      {/* The other players. */}
      {spots.map((spot) => {
        if (spot.rel === 0) return null;
        const seat = spot.seat;
        const count = state.hands[seat]!.length;
        const { box, left, top } = backsAt(seat);
        return (
          <View key={seat} pointerEvents="none">
            {count > 0 && (
              <View
                accessibilityLabel={`${name(seat)}: ${count} ${count === 1 ? 'card' : 'cards'}`}
                style={{ position: 'absolute', left, top }}
              >
                <Fly
                  key={opening ? 'deal' : 'still'}
                  from={{ x: deck.x - left, y: deck.y - top, scale: 0.6 }}
                  run={moves && opening}
                  duration={pace.step * 1.5}
                  delay={spot.rel * pace.step * 0.3}
                >
                  <BacksFan
                    count={count}
                    width={backCard}
                    dark={dark}
                    vertical={spot.side !== 'top'}
                  />
                </Fly>
              </View>
            )}
            <View style={{ position: 'absolute', ...box }}>
              <SeatPlate
                name={name(seat)}
                detail={state.left[seat] ? 'Left' : `${count} ${count === 1 ? 'card' : 'cards'}`}
                color={turnSeatColor('last-card', state, seat)}
                active={!state.ranks && state.current === seat}
                gone={state.left[seat]}
                timeLeft={timeLeft}
                moves={moves}
                dark={dark}
                width={plateWidth}
              />
            </View>
          </View>
        );
      })}

      {/* The user's plate. */}
      <View
        pointerEvents="none"
        style={{ position: 'absolute', left: 6, top: tall - plateHeight - 6 }}
      >
        <SeatPlate
          name={name(me)}
          detail={`${state.hands[me]!.length} ${state.hands[me]!.length === 1 ? 'card' : 'cards'}`}
          color={turnSeatColor('last-card', state, me)}
          active={!state.ranks && state.current === me}
          gone={state.left[me]}
          timeLeft={timeLeft}
          moves={moves}
          dark={dark}
          width={plateWidth}
        />
      </View>

      {/* The draw pile: a few backs stacked (its thickness), glowing when you may draw. */}
      <Tap
        accessibilityRole="button"
        accessibilityLabel={canDraw ? 'Draw a card' : 'Draw pile'}
        accessibilityState={{ disabled: !canDraw }}
        disabled={!canDraw}
        feedback="light"
        onPress={() => onMove({ draw: true })}
        style={{
          position: 'absolute',
          left: deck.x - pileCard / 2,
          top: deck.y - pileHeight / 2,
          width: pileCard,
          height: pileHeight + 6,
        }}
      >
        {[2, 1, 0].map((k) => (
          <View key={k} style={{ position: 'absolute', left: k * 1.5, top: k * -2.5 + 5 }}>
            <CardBack width={pileCard} dark={dark} lift={k === 0 ? 2 : 0} />
          </View>
        ))}
        {canDraw && <Glow run={moves} color={felt.glow} radius={pileCard * 0.12} />}
      </Tap>
      {canDraw && (
        <View
          pointerEvents="none"
          style={{
            position: 'absolute',
            left: deck.x - 40,
            width: 80,
            top: deck.y + pileHeight / 2 + 6,
          }}
        >
          <Text style={{ color: felt.ink }} className="text-center text-xs font-bold">
            Draw
          </Text>
        </View>
      )}

      {/* The pile, the color in play round it, and which way play goes. */}
      <View
        pointerEvents="none"
        accessibilityLabel={`On the pile: ${cardName(state.top)}, ${COLOR_NAMES[state.color]} in play. ${state.direction === 1 ? 'Play goes clockwise' : 'Play goes counterclockwise'}`}
        style={{
          position: 'absolute',
          left: discard.x - pileCard / 2,
          top: discard.y - pileHeight / 2,
          width: pileCard,
          height: pileHeight,
        }}
      >
        <View
          style={{
            position: 'absolute',
            left: -pileCard * 0.32,
            top: -pileCard * 0.22,
            width: pileCard * 1.64,
            height: pileHeight + pileCard * 0.44,
            borderRadius: pileCard,
            borderWidth: 3,
            borderColor: colorLook.fill,
            boxShadow: `0 0 18px 4px ${colorLook.fill}`,
            opacity: 0.85,
          }}
        />
        {/* Cards under the top keep the turn they had on top, so nothing jumps as one lands. */}
        {pile.slice(0, -1).map((code, i) => (
          <View
            key={`${code}-${i}`}
            style={{
              position: 'absolute',
              transform: [{ rotate: `${cardTilt(code, 1)}deg` }],
            }}
          >
            <CardView card={code} width={pileCard} dark={dark} />
          </View>
        ))}
        <Fly
          key={`top-${lastPlay ? last!.id : 'still'}`}
          from={{
            x: topFrom.x - discard.x,
            y: topFrom.y - discard.y,
            rotate: topOrigin ? topOrigin.rotate - topTilt : -50,
            scale: topOrigin ? handCard / pileCard : 0.7,
          }}
          // The user's card already flew here from the hand.
          run={moves && !!lastPlay && !topOrigin?.landed}
          duration={pace.step + 80}
          style={{ position: 'absolute' }}
        >
          <View style={{ transform: [{ rotate: `${topTilt}deg` }] }}>
            <CardView card={state.top} width={pileCard} dark={dark} lift={3} />
          </View>
        </Fly>
      </View>
      <View
        pointerEvents="none"
        style={{
          position: 'absolute',
          left: discard.x + pileCard * 0.85,
          top: discard.y - 26,
          alignItems: 'center',
          gap: 4,
        }}
      >
        <View
          style={{
            width: 20,
            height: 20,
            borderRadius: 10,
            backgroundColor: colorLook.fill,
            borderWidth: 2,
            borderColor: colorLook.ring,
          }}
        />
        <View style={{ transform: [{ scaleX: state.direction === 1 ? -1 : 1 }] }}>
          <Icon icon={RotateCcwIcon} size={20} color={felt.ink} />
        </View>
      </View>

      {/* Cards on their way from the draw pile to the other players. */}
      {spots.map((spot) => {
        if (spot.rel === 0) return null;
        const count = grew(spot.seat);
        if (count === 0) return null;
        const target = backsAt(spot.seat);
        return Array.from({ length: Math.min(count, 4) }, (_, i) => (
          <Sweep
            key={`draw-${last!.id}-${spot.seat}-${i}`}
            to={{ x: target.left - deck.x + backCard / 2, y: target.top - deck.y }}
            run
            delay={i * 110}
            duration={pace.step + 160}
            style={{
              position: 'absolute',
              left: deck.x - backCard / 2,
              top: deck.y - (backCard * 1.42) / 2,
            }}
          >
            <CardBack width={backCard} dark={dark} />
          </Sweep>
        ));
      })}

      {/* The user's hand and its buttons. */}
      {you >= 0 && (
        <>
          <HandFan
            ref={hand}
            items={items}
            left={fanLeft}
            top={fanTop}
            width={fanWidth}
            cardWidth={handCard}
            cardHeight={Math.round(handCard * RATIO)}
            moves={moves}
            dark={dark}
            duration={pace.step * 1.2}
            after={{
              left: (width - fanWidthFor(mine.length - 1)) / 2,
              width: fanWidthFor(mine.length - 1),
            }}
          />
          <View
            style={{
              position: 'absolute',
              right: 10,
              bottom: 10,
              alignItems: 'flex-end',
              gap: 6,
            }}
          >
            {needsCall && (
              <Tap
                accessibilityRole="switch"
                accessibilityState={{ checked: armed }}
                accessibilityLabel="Last card!"
                feedback="medium"
                onPress={() => setArmed(!armed)}
                className="rounded-full px-4 py-2"
                style={{ backgroundColor: armed ? palette.primary : felt.seat }}
              >
                <Text
                  className="font-bold"
                  style={{ color: armed ? palette['on-primary'] : felt.ink }}
                >
                  {armed ? 'Last card! (called)' : 'Last card!'}
                </Text>
              </Tap>
            )}
            {canPass && (
              <Tap
                accessibilityRole="button"
                accessibilityLabel="Keep the card and pass"
                feedback="light"
                onPress={() => onMove({ pass: true })}
                className="rounded-full px-4 py-2"
                style={{ backgroundColor: felt.seat }}
              >
                <Text className="font-bold" style={{ color: felt.ink }}>
                  Keep and pass
                </Text>
              </Tap>
            )}
          </View>
        </>
      )}

      {wildFor && (
        <View className="absolute inset-0 items-center justify-center" style={{ zIndex: 10 }}>
          <View
            accessibilityViewIsModal
            className="gap-3 rounded-2xl p-4"
            style={{ backgroundColor: felt.seat, boxShadow: `0 8px 24px ${felt.shadow}` }}
          >
            <Text className="text-center font-bold" style={{ color: felt.ink }}>
              Pick the next color
            </Text>
            <View className="flex-row gap-3">
              {LAST_CARD_COLORS.map((c, color) => (
                <Tap
                  key={c}
                  accessibilityRole="button"
                  accessibilityLabel={COLOR_NAMES[color]}
                  feedback="selection"
                  onPress={() => {
                    // The wild flies to the pile now that its color is known; the move follows.
                    const move = { ...wildFor, color, call: armed };
                    const play = () => {
                      onMove(move);
                      setArmed(false);
                    };
                    if (hand.current) hand.current.throwCard(wildFor.play, play);
                    else play();
                    setWildFor(null);
                  }}
                  style={{
                    width: 52,
                    height: 52,
                    borderRadius: 26,
                    backgroundColor: colors.players[c].fill,
                    borderWidth: 3,
                    borderColor: colors.players[c].ring,
                  }}
                />
              ))}
            </View>
            <Tap
              accessibilityRole="button"
              accessibilityLabel="Cancel"
              onPress={() => setWildFor(null)}
              className="items-center py-1"
            >
              <Text className="text-sm" style={{ color: felt.ink }}>
                Cancel
              </Text>
            </Tap>
          </View>
        </View>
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
