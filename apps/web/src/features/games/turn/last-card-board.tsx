// Last Card in the browser (Phase 45; the 3D table of CHANGES 2026-11-22): a wide cloth table
// with every player at their place (the user at the bottom), their cards face down by their name
// plate. In the middle: the draw pile, and the pile with the color in play glowing round it. A
// played card flies from its player to the pile; drawn cards fly from the draw pile to whoever drew
// them; the opening deal goes round the table. The user's hand fans along the bottom (playable
// cards stand up; keys 1–9 play them, D draws, P keeps and passes). A wild asks for a color; with
// two cards left, "Last card!" must be pressed before playing one. PingDost's own card design.
import { RotateCcw } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';

import { cn } from '@/lib/cn';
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

import type { TurnBoardProps } from './boards';
import { BacksFan, CardBack, CardShell } from '../cards/card-art';
import { HandFan, type HandItem, type HandOrigin } from '../cards/hand';
import { Confetti, Fly, Glow, Sweep } from '../cards/motion';
import { at, clampBox, FeltTable, SeatPlate, useBoxSize } from '../cards/table';

const RATIO = 1.45;
const COLOR_NAMES = ['Red', 'Yellow', 'Green', 'Blue'];
const QUARTERS = [
  'M10 10 L10 1 A9 9 0 0 1 19 10 Z',
  'M10 10 L19 10 A9 9 0 0 1 10 19 Z',
  'M10 10 L10 19 A9 9 0 0 1 1 10 Z',
  'M10 10 L1 10 A9 9 0 0 1 10 1 Z',
];

// Not `Symbol`: that name would hide the global `Symbol` in this file (see the phone's board).
function CardSymbol({ value, size, color }: { value: number; size: number; color: string }) {
  if (value === SKIP) {
    return (
      <svg aria-hidden width={size} height={size} viewBox="0 0 24 24">
        <circle cx={12} cy={12} r={8} stroke={color} strokeWidth={3} fill="none" />
        <line
          x1={6.5}
          y1={17.5}
          x2={17.5}
          y2={6.5}
          stroke={color}
          strokeWidth={3}
          strokeLinecap="round"
        />
      </svg>
    );
  }
  if (value === REVERSE) {
    return (
      <svg aria-hidden width={size} height={size} viewBox="0 0 24 24">
        <path
          d="M5 9 h11 l-3 -3.5 M19 15 H8 l3 3.5"
          stroke={color}
          strokeWidth={2.8}
          strokeLinecap="round"
          strokeLinejoin="round"
          fill="none"
        />
      </svg>
    );
  }
  return null;
}

export function CardFace({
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
      fill={look?.fill ?? colors.cards.wild}
      border={colors.cards.edge}
      borderWidth={Math.max(1.5, width * 0.04)}
      lift={lift}
      dim={dim}
      dark={dark}
    >
      <span className="absolute inset-0 flex items-center justify-center">
        <span
          className="relative flex items-center justify-center"
          style={{
            width: width * 0.7,
            height: width * 0.7,
            borderRadius: width,
            backgroundColor: colors.cards.shine,
          }}
        >
          {wild && (
            <svg aria-hidden width={width * 0.56} height={width * 0.56} viewBox="0 0 20 20">
              {LAST_CARD_COLORS.map((c, i) => (
                <path key={c} d={QUARTERS[i]} fill={colors.players[c].fill} />
              ))}
            </svg>
          )}
          {!wild && !label && <CardSymbol value={face.value} size={width * 0.5} color={ink} />}
          {label && (
            <span
              className={cn('font-extrabold', wild && 'absolute')}
              style={{ color: ink, fontSize: width * (label.length > 1 ? 0.3 : 0.42) }}
            >
              {label}
            </span>
          )}
        </span>
      </span>
      <span className="absolute" style={{ left: width * 0.08, top: width * 0.04 }}>
        {label ? (
          <span className="font-extrabold" style={{ color: ink, fontSize: width * 0.18 }}>
            {label}
          </span>
        ) : (
          <CardSymbol value={face.value} size={width * 0.22} color={ink} />
        )}
      </span>
    </CardShell>
  );
}

export function LastCardBoard(props: TurnBoardProps<LastCardState, LastCardMove>) {
  const [ref, box] = useBoxSize<HTMLDivElement>();
  const { state, you, legal, onMove } = props;
  const [wildFor, setWildFor] = useState<{ play: number; card: number } | null>(null);
  const [armed, setArmed] = useState(false);
  const plays = legal.filter((m): m is Extract<LastCardMove, { play: number }> => 'play' in m);
  const canDraw = legal.some((m) => 'draw' in m);
  const canPass = legal.some((m) => 'pass' in m && !('draw' in m));
  const mine = you >= 0 ? state.hands[you]! : [];

  const playCard = (k: number, card: number) => {
    if (isWild(card)) {
      setWildFor({ play: k, card });
      return;
    }
    onMove({ play: k, card, call: armed });
    setArmed(false);
  };

  // Keys: 1–9 play the nth card that can be played, D draws, P keeps and passes.
  const latest = useRef({ plays, mine, canDraw, canPass, playCard, onMove });
  latest.current = { plays, mine, canDraw, canPass, playCard, onMove };
  useEffect(() => {
    const keys = (event: KeyboardEvent) => {
      const target = event.target instanceof Element ? event.target : null;
      if (target?.closest('input, textarea, [role="dialog"], [role="menu"]')) return;
      const now = latest.current;
      const key = event.key.toLowerCase();
      if (key === 'd' && now.canDraw) now.onMove({ draw: true });
      else if (key === 'p' && now.canPass) now.onMove({ pass: true });
      else if (/^[1-9]$/.test(key)) {
        const cards = now.mine.filter((c) => now.plays.some((m) => m.play === c.k));
        const card = cards[Number(key) - 1];
        if (card) now.playCard(card.k, card.card);
      }
    };
    window.addEventListener('keydown', keys);
    return () => window.removeEventListener('keydown', keys);
  }, []);

  return (
    <div ref={ref} className="relative h-full w-full overflow-hidden">
      {box.width > 0 && (
        <Table
          {...props}
          width={box.width}
          tall={box.height}
          plays={plays}
          canDraw={canDraw}
          canPass={canPass}
          armed={armed}
          onArm={setArmed}
          onPlay={playCard}
          wildFor={wildFor}
          onWild={(color) => {
            if (!wildFor) return;
            onMove({ ...wildFor, color, call: armed });
            setArmed(false);
            setWildFor(null);
          }}
          onCancelWild={() => setWildFor(null)}
        />
      )}
    </div>
  );
}

function Table({
  state,
  you,
  last,
  onMove,
  dark,
  animate,
  pace,
  names,
  timeLeft = null,
  width,
  tall,
  plays,
  canDraw,
  canPass,
  armed,
  onArm,
  onPlay,
  wildFor,
  onWild,
  onCancelWild,
}: TurnBoardProps<LastCardState, LastCardMove> & {
  width: number;
  tall: number;
  plays: Extract<LastCardMove, { play: number }>[];
  canDraw: boolean;
  canPass: boolean;
  armed: boolean;
  onArm: (armed: boolean) => void;
  onPlay: (k: number, card: number) => void;
  wildFor: { play: number; card: number } | null;
  onWild: (color: number) => void;
  onCancelWild: () => void;
}) {
  const colors = gameBoardColors(dark);
  const { felt } = colors;
  // The last few cards on the pile, drawn under the top one. Kept as the render sees a new top
  // (not in an effect, which drew the whole table a second time after every move).
  const [pile, setPile] = useState<number[]>([state.top]);
  if (pile[pile.length - 1] !== state.top) setPile([...pile.slice(-2), state.top]);
  const n = state.seats;
  const me = you >= 0 ? you : 0;
  const name = (seat: number) => names?.(seat) ?? (seat === you ? 'You' : `Player ${seat + 1}`);
  const spots = tableSpots(n, you).map((s) => ({ ...s, ...at(s, width, tall) }));
  const playable = new Set(plays.map((m) => m.play));
  const mine = you >= 0 ? state.hands[you]! : [];
  const needsCall = mine.length === 2 && plays.length > 0;
  const colorLook = colors.players[LAST_CARD_COLORS[state.color]!];

  const handCard = Math.round(Math.min(80, tall * 0.16, width / 9));
  const pileCard = Math.round(Math.min(80, tall * 0.17));
  const backCard = Math.round(Math.min(34, tall * 0.075));
  const plateWidth = Math.round(Math.min(170, width * 0.17));
  const plateHeight = 42;
  const deck = { x: width * 0.41, y: tall * 0.42 };
  const discard = { x: width * 0.56, y: tall * 0.42 };
  const pileHeight = pileCard * RATIO;

  const lastPlay = last?.move && 'play' in last.move ? last.move : null;
  const opening = !last && state.turns === 0;
  const fromOf = (seat: number) =>
    seat === me ? { x: width / 2, y: tall - handCard * 0.7 } : spots[seat]!;
  const grew = (seat: number) =>
    last && animate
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

  const fanWidthFor = (count: number) => Math.min(width * 0.6, handCard * (count > 9 ? 10 : 8));
  const fanWidth = fanWidthFor(mine.length);
  const fanLeft = (width - fanWidth) / 2;
  const fanTop = tall - handCard * RATIO * 0.9;
  const fan = fanLayout(mine.length, fanWidth, handCard);
  // Where the user's card left the hand: the click, else its place in the hand before (keys).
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
    const arriving = animate && (opening || newKeys.has(c.k));
    return {
      id: c.k,
      label: `${cardName(c.card)}${ok ? '. Play it' : ''}`,
      ok,
      disabled: !ok,
      onPress: (from) => {
        setLaunch({ ...from, id: c.k });
        onPlay(c.k, c.card);
      },
      face: (
        <CardFace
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
  const from = topOrigin ?? fromOf(last?.seat ?? me);
  const topTilt = cardTilt(state.top, 1);

  return (
    <div className="absolute inset-0" style={{ color: felt.ink }}>
      <FeltTable width={width} height={tall} dark={dark} />

      {spots.map((spot) => {
        if (spot.rel === 0) return null;
        const seat = spot.seat;
        const count = state.hands[seat]!.length;
        const { box, left, top } = backsAt(seat);
        return (
          <div key={seat}>
            {count > 0 && (
              <div
                role="img"
                aria-label={`${name(seat)}: ${count} ${count === 1 ? 'card' : 'cards'}`}
                className="absolute"
                style={{ left, top }}
              >
                <Fly
                  key={opening ? 'deal' : 'still'}
                  from={{ x: deck.x - left, y: deck.y - top, scale: 0.6 }}
                  run={animate && opening}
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
              </div>
            )}
            <div className="absolute" style={box}>
              <SeatPlate
                name={name(seat)}
                detail={state.left[seat] ? 'Left' : `${count} ${count === 1 ? 'card' : 'cards'}`}
                color={turnSeatColor('last-card', state, seat)}
                active={!state.ranks && state.current === seat}
                gone={state.left[seat]}
                timeLeft={timeLeft}
                dark={dark}
                width={plateWidth}
              />
            </div>
          </div>
        );
      })}

      <div className="absolute" style={{ left: 6, top: tall - plateHeight - 6 }}>
        <SeatPlate
          name={name(me)}
          detail={`${state.hands[me]!.length} ${state.hands[me]!.length === 1 ? 'card' : 'cards'}`}
          color={turnSeatColor('last-card', state, me)}
          active={!state.ranks && state.current === me}
          gone={state.left[me]}
          timeLeft={timeLeft}
          dark={dark}
          width={plateWidth}
        />
      </div>

      <button
        type="button"
        disabled={!canDraw}
        aria-label={canDraw ? 'Draw a card (D)' : 'Draw pile'}
        onClick={() => onMove({ draw: true })}
        className="pd-press absolute cursor-pointer disabled:cursor-default"
        style={{
          left: deck.x - pileCard / 2,
          top: deck.y - pileHeight / 2,
          width: pileCard,
          height: pileHeight + 6,
        }}
      >
        {[2, 1, 0].map((k) => (
          <span key={k} className="absolute" style={{ left: k * 1.5, top: k * -2.5 + 5 }}>
            <CardBack width={pileCard} dark={dark} lift={k === 0 ? 2 : 0} />
          </span>
        ))}
        {canDraw && animate && <Glow color={felt.glow} radius={pileCard * 0.12} />}
      </button>
      {canDraw && (
        <span
          className="pointer-events-none absolute w-20 text-center text-xs font-bold"
          style={{ left: deck.x - 40, top: deck.y + pileHeight / 2 + 8 }}
        >
          Draw
        </span>
      )}

      <div
        role="img"
        aria-label={`On the pile: ${cardName(state.top)}, ${COLOR_NAMES[state.color]} in play. ${state.direction === 1 ? 'Play goes clockwise' : 'Play goes counterclockwise'}`}
        className="absolute"
        style={{
          left: discard.x - pileCard / 2,
          top: discard.y - pileHeight / 2,
          width: pileCard,
          height: pileHeight,
        }}
      >
        <span
          aria-hidden
          className="absolute block"
          style={{
            left: -pileCard * 0.32,
            top: -pileCard * 0.22,
            width: pileCard * 1.64,
            height: pileHeight + pileCard * 0.44,
            borderRadius: pileCard,
            border: `3px solid ${colorLook.fill}`,
            boxShadow: `0 0 18px 4px ${colorLook.fill}`,
            opacity: 0.85,
          }}
        />
        {pile.slice(0, -1).map((code, i) => (
          <span
            key={`${code}-${i}`}
            className="absolute"
            // The turn it had on top, so nothing jumps as the next card lands.
            style={{ transform: `rotate(${cardTilt(code, 1)}deg)` }}
          >
            <CardFace card={code} width={pileCard} dark={dark} />
          </span>
        ))}
        <Fly
          key={`top-${lastPlay ? last!.id : 'still'}`}
          from={{
            x: from.x - discard.x,
            y: from.y - discard.y,
            rotate: topOrigin ? topOrigin.rotate - topTilt : -50,
            scale: topOrigin ? handCard / pileCard : 0.7,
          }}
          run={animate && !!lastPlay}
          duration={pace.step + 80}
          className="absolute"
        >
          <span className="block" style={{ transform: `rotate(${topTilt}deg)` }}>
            <CardFace card={state.top} width={pileCard} dark={dark} lift={3} />
          </span>
        </Fly>
      </div>
      <span
        className="pointer-events-none absolute flex flex-col items-center gap-1"
        style={{ left: discard.x + pileCard * 0.85, top: discard.y - 26 }}
      >
        <span
          className="block size-5 rounded-full border-2"
          style={{ backgroundColor: colorLook.fill, borderColor: colorLook.ring }}
        />
        <RotateCcw
          aria-hidden
          size={20}
          style={{ transform: state.direction === 1 ? 'scaleX(-1)' : undefined }}
        />
      </span>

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
            className="pointer-events-none absolute"
            style={{ left: deck.x - backCard / 2, top: deck.y - (backCard * 1.42) / 2 }}
          >
            <CardBack width={backCard} dark={dark} />
          </Sweep>
        ));
      })}

      {you >= 0 && (
        <>
          <HandFan
            items={items}
            left={fanLeft}
            top={fanTop}
            width={fanWidth}
            cardWidth={handCard}
            animate={animate}
            duration={pace.step * 1.2}
          />
          <div className="absolute bottom-2.5 right-2.5 flex flex-col items-end gap-1.5">
            {needsCall && (
              <button
                type="button"
                role="switch"
                aria-checked={armed}
                onClick={() => onArm(!armed)}
                className={cn(
                  'pd-press cursor-pointer rounded-full px-4 py-2 font-bold',
                  armed && 'bg-primary text-on-primary',
                )}
                style={armed ? undefined : { backgroundColor: felt.seat }}
              >
                {armed ? 'Last card! (called)' : 'Last card!'}
              </button>
            )}
            {canPass && (
              <button
                type="button"
                onClick={() => onMove({ pass: true })}
                className="pd-press cursor-pointer rounded-full px-4 py-2 font-bold"
                style={{ backgroundColor: felt.seat }}
              >
                Keep and pass (P)
              </button>
            )}
          </div>
        </>
      )}

      {wildFor && (
        <div className="absolute inset-0 z-10 flex items-center justify-center">
          <div
            role="dialog"
            aria-label="Pick the next color"
            className="pd-pop flex flex-col gap-3 rounded-2xl p-4"
            style={{ backgroundColor: felt.seat, boxShadow: `0 8px 24px ${felt.shadow}` }}
          >
            <p className="text-center font-bold">Pick the next color</p>
            <div className="flex gap-3">
              {LAST_CARD_COLORS.map((c, color) => (
                <button
                  key={c}
                  type="button"
                  aria-label={COLOR_NAMES[color]}
                  onClick={() => onWild(color)}
                  className="pd-press size-12 cursor-pointer rounded-full border-[3px]"
                  style={{
                    backgroundColor: colors.players[c].fill,
                    borderColor: colors.players[c].ring,
                  }}
                />
              ))}
            </div>
            <button type="button" onClick={onCancelWild} className="cursor-pointer text-sm">
              Cancel
            </button>
          </div>
        </div>
      )}

      <Confetti
        height={tall}
        run={won && animate}
        colors={[
          colors.players.red.fill,
          colors.players.yellow.fill,
          colors.players.green.fill,
          colors.players.blue.fill,
          felt.chip,
        ]}
      />
    </div>
  );
}
