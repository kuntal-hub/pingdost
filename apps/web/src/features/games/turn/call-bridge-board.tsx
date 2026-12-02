// Call Bridge in the browser (Phase 46; the 3D table of CHANGES 2026-11-22): a wide cloth table
// with every player at their place (the user at the bottom, the others clockwise from the left),
// their cards face down by their name plate. The trick lands in the middle, each card flying in
// from its player; a full trick goes to its winner. The user's cards fan along the bottom
// (playable ones stand up; keys 1–9 play the nth playable card) and fly in from the dealer at each
// deal. A picker takes the call (keys 1–9, 0 for 10); the round's points pop up at its end; the
// winner gets confetti. Suits are drawn shapes, not font glyphs.
import { useEffect, useRef, useState } from 'react';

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

import type { TurnBoardProps } from './boards';
import { BacksFan, CARD_RATIO, PlayingCard, SuitShape } from '../cards/card-art';
import { HandFan, type HandItem, type HandOrigin } from '../cards/hand';
import { Confetti, Flash, Fly, Sweep } from '../cards/motion';
import { at, clampBox, DealerChip, FeltTable, SeatPlate, useBoxSize } from '../cards/table';

const SUIT_ORDER = [0, 1, 3, 2];
const SUIT_NAMES = ['Spades', 'hearts', 'diamonds', 'clubs'];
const points = (tenths: number) => (tenths / 10).toFixed(1);

const sortHand = (cards: readonly BridgeCard[]) =>
  [...cards].sort(
    (a, b) =>
      SUIT_ORDER.indexOf(suitOf(a.card)) - SUIT_ORDER.indexOf(suitOf(b.card)) ||
      rankOf(b.card) - rankOf(a.card),
  );

export function CallBridgeBoard(props: TurnBoardProps<BridgeState, BridgeMove>) {
  const [ref, box] = useBoxSize<HTMLDivElement>();
  const { state, legal, onMove } = props;
  const hand = props.you >= 0 ? sortHand(state.hands[props.you]!) : [];
  const plays = legal.filter((m): m is { play: number; card: number } => 'play' in m);
  const calls = legal.filter((m): m is { call: number } => 'call' in m);

  // Keys: during the call 1–9 (0 for 10) call; while playing, 1–9 play the nth playable card.
  const latest = useRef({ plays, calls, hand, onMove });
  latest.current = { plays, calls, hand, onMove };
  useEffect(() => {
    const keys = (event: KeyboardEvent) => {
      const target = event.target instanceof Element ? event.target : null;
      if (target?.closest('input, textarea, [role="dialog"], [role="menu"]')) return;
      if (!/^[0-9]$/.test(event.key)) return;
      const now = latest.current;
      const n = event.key === '0' ? 10 : Number(event.key);
      if (now.calls.length > 0) {
        const call = now.calls.find((m) => m.call === n);
        if (call) now.onMove(call);
        return;
      }
      const cards = now.hand.filter((c) => now.plays.some((m) => m.play === c.p));
      const card = cards[n - 1];
      if (card) now.onMove({ play: card.p, card: card.card });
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
          hand={hand}
          plays={plays}
          calls={calls}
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
  hand,
  plays,
  calls,
}: TurnBoardProps<BridgeState, BridgeMove> & {
  width: number;
  tall: number;
  hand: BridgeState['hands'][number];
  plays: { play: number; card: number }[];
  calls: { call: number }[];
}) {
  const colors = gameBoardColors(dark);
  const { felt } = colors;
  const [scores, setScores] = useState(false);
  const n = state.seats;
  const me = you >= 0 ? you : 0;
  const name = (seat: number) => names?.(seat) ?? (seat === you ? 'You' : `Seat ${seat + 1}`);
  // Seats as fractions of the table (for `towardCentre`) and in pixels.
  const places = tableSpots(n, you);
  const spots = places.map((s) => ({ ...s, ...at(s, width, tall) }));
  const playable = new Set(plays.map((m) => m.play));

  const handCard = Math.round(Math.min(84, tall * 0.17, width / 9));
  const trickCard = Math.round(Math.min(74, tall * 0.15));
  const backCard = Math.round(Math.min(34, tall * 0.075));
  const plateWidth = Math.round(Math.min(170, width * 0.17));
  const plateHeight = 42;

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
  const dealing = animate && (dealt || opening);
  const dealAfter = closing ? bridgeTrickMs(pace) : 0;
  const roundOver =
    !!last && last.state.history.length > last.before.history.length
      ? last.state.history[last.state.history.length - 1]!
      : null;
  const sweepDelay = pace.step + pace.read * 1.2;
  const sweepMs = bridgeTrickMs(pace) - sweepDelay;

  const spotOf = (seat: number) => spots[seat]!;
  const fromOf = (seat: number) =>
    seat === me ? { x: width / 2, y: tall - handCard * 0.7 } : spotOf(seat);
  const landing = (seat: number) => {
    const p = at(towardCentre(places[seat]!, seat === me ? 0.3 : 0.32), width, tall);
    return { left: p.x - trickCard / 2, top: p.y - (trickCard * CARD_RATIO) / 2 };
  };

  const fanWidth = Math.min(width * 0.62, handCard * 9.6);
  const fanLeft = (width - fanWidth) / 2;
  const fanTop = tall - handCard * CARD_RATIO * 0.9;
  const dealer = fromOf(state.dealer);
  const dealGap = bridgeDealMs(pace) / (hand.length + 2 || 1);
  const fan = fanLayout(hand.length, fanWidth, handCard);
  // Where the user's card left the hand: the click, else its place in the hand before (keys).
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
  const items: HandItem[] = hand.map((c, i) => {
    const ok = playable.has(c.p);
    const slot = fan[i]!;
    return {
      id: `${state.round}-${c.p}`,
      label: c.card >= 0 ? `${bridgeCardName(c.card)}${ok ? '. Play it' : ''}` : 'A card',
      ok,
      disabled: !ok,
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
    <div className="absolute inset-0" style={{ color: felt.ink }}>
      <FeltTable width={width} height={tall} dark={dark} />

      <p
        aria-label={`Spades are trumps. ${
          n < 4
            ? `Suits in play: ${bridgeSuits(n)
                .map((s) => SUIT_NAMES[s])
                .join(', ')}`
            : 'All four suits'
        }`}
        className="absolute flex items-center gap-1 rounded-[10px] px-2 py-0.5 text-xs font-bold"
        style={{ left: width * 0.1, top: tall * 0.06, backgroundColor: felt.seat }}
      >
        <SuitShape suit={0} size={13} color={felt.ink} />
        trumps
        {n < 4 && (
          <span className="ml-1 flex gap-0.5">
            {bridgeSuits(n).map((s) => (
              <SuitShape key={s} suit={s} size={11} color={felt.ink} />
            ))}
          </span>
        )}
      </p>

      <button
        type="button"
        onClick={() => setScores(!scores)}
        className="pd-press absolute cursor-pointer rounded-xl px-2.5 py-1 text-xs font-bold"
        style={{
          right: width * 0.1,
          top: tall * 0.06,
          backgroundColor: felt.seat,
          border: `1px solid ${felt.line}`,
        }}
      >
        Round {round}/{BRIDGE_ROUNDS} · Scores
      </button>

      {spots.map((spot) => {
        if (spot.rel === 0) return null;
        const seat = spot.seat;
        const plate = clampBox(spot.x, spot.y, plateWidth, plateHeight, width, tall);
        const count = state.hands[seat]!.length;
        const vertical = spot.side !== 'top';
        const fanLength = backCard * CARD_RATIO + backCard * 0.22 * (Math.min(count, 7) - 1);
        const backs =
          spot.side === 'top'
            ? { left: spot.x - fanLength / 2, top: plate.top + plateHeight + 4 }
            : spot.side === 'left'
              ? { left: plate.left + plateWidth * 0.3, top: plate.top + plateHeight + 4 }
              : {
                  left: plate.left + plateWidth * 0.7 - backCard,
                  top: plate.top + plateHeight + 4,
                };
        return (
          <div key={seat}>
            {count > 0 && (
              <div
                role="img"
                aria-label={`${name(seat)}: ${count} cards`}
                className="absolute"
                style={backs}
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
              </div>
            )}
            <div className="absolute" style={plate}>
              <SeatPlate
                name={name(seat)}
                detail={seatLine(state, seat)}
                color={turnSeatColor('call-bridge', state, seat)}
                active={!state.ranks && state.current === seat && state.phase !== 'deal'}
                gone={state.left[seat]}
                timeLeft={timeLeft}
                dark={dark}
                width={plateWidth}
                badge={seat === state.dealer ? <DealerChip dark={dark} /> : undefined}
              />
            </div>
          </div>
        );
      })}

      <div className="absolute" style={{ left: 6, top: tall - plateHeight - 6 }}>
        <SeatPlate
          name={name(me)}
          detail={seatLine(state, me)}
          color={turnSeatColor('call-bridge', state, me)}
          active={!state.ranks && state.current === me && state.phase !== 'deal'}
          gone={state.left[me]}
          timeLeft={timeLeft}
          dark={dark}
          width={plateWidth}
          badge={me === state.dealer ? <DealerChip dark={dark} /> : undefined}
        />
      </div>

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
            run={animate && closing}
            delay={sweepDelay}
            duration={sweepMs}
            className="absolute"
            style={{ left: spot.left, top: spot.top, zIndex: isWinner ? 2 : 1 }}
          >
            <Fly
              from={{
                x: from.x - spot.left - trickCard / 2,
                y: from.y - spot.top - (trickCard * CARD_RATIO) / 2,
                rotate: mine ? mine.rotate - tilt : -25,
                scale: mine ? handCard / trickCard : 0.8,
              }}
              run={animate && fresh}
              duration={pace.step}
            >
              <span
                role="img"
                aria-label={`${name(p.seat)}: ${bridgeCardName(p.card)}${isWinner ? ', takes the trick' : ''}`}
                className="block"
                style={{ transform: `rotate(${tilt}deg)` }}
              >
                <PlayingCard card={p.card} width={trickCard} dark={dark} glow={isWinner} lift={2} />
              </span>
            </Fly>
          </Sweep>
        );
      })}

      {closing && winner !== null && animate && (
        <Flash
          key={`plus-${last!.id}`}
          rise
          delay={bridgeTrickMs(pace) - pace.read * 0.6}
          duration={900}
          className="absolute w-10 text-center text-lg font-bold"
          style={{
            left: spotOf(winner).x - 20,
            top: spotOf(winner).y - (winner === me ? 100 : 38),
            color: felt.glow,
          }}
        >
          +1
        </Flash>
      )}

      {note && (
        <p
          aria-live="polite"
          className="absolute inset-x-0 text-center text-sm font-bold"
          style={{ top: tall * 0.4 }}
        >
          {note}
        </p>
      )}

      {roundOver && (
        <Flash
          key={`round-${last!.id}`}
          delay={closing ? bridgeTrickMs(pace) : 0}
          duration={2800}
          className="absolute inset-x-0 flex justify-center"
          style={{ top: tall * 0.26 }}
        >
          <span
            aria-live="polite"
            className="flex flex-col items-center gap-0.5 rounded-[14px] px-3.5 py-2"
            style={{ backgroundColor: felt.seat, border: `1px solid ${felt.glow}` }}
          >
            <span className="text-sm font-bold" style={{ color: felt.glow }}>
              Round {last!.state.history.length} scores
            </span>
            <span className="text-xs">
              {roundOver.points
                .map(
                  (p, s) =>
                    `${name(s)} ${p >= 0 ? '+' : ''}${points(p)} (${roundOver.tricks[s]}/${roundOver.calls[s]})`,
                )
                .join('  ·  ')}
            </span>
          </span>
        </Flash>
      )}

      {you >= 0 && hand.length > 0 && (
        <HandFan
          items={items}
          left={fanLeft}
          top={fanTop}
          width={fanWidth}
          cardWidth={handCard}
          animate={animate}
          duration={pace.step * 1.2}
        />
      )}
      {you < 0 && state.hands[0]!.length > 0 && (
        <div
          className="absolute"
          style={{ left: width / 2 - backCard * 2, top: tall - backCard * 2.2 }}
        >
          <BacksFan count={state.hands[0]!.length} width={backCard} dark={dark} />
        </div>
      )}

      {calls.length > 0 && (
        <div
          className="absolute z-10 flex justify-center"
          style={{ left: width * 0.12, right: width * 0.12, top: tall * 0.3 }}
        >
          <div
            role="group"
            aria-label="Your call"
            className="pd-pop flex flex-col items-center gap-2 rounded-[18px] px-3 py-2.5"
            style={{
              backgroundColor: felt.seat,
              border: `1px solid ${felt.glow}`,
              boxShadow: `0 6px 16px ${felt.shadow}`,
            }}
          >
            <p aria-live="polite" className="font-bold">
              How many tricks will you take? (keys 1–9, 0 for 10)
            </p>
            <div className="flex flex-wrap justify-center gap-1.5">
              {calls.map((m) => (
                <button
                  key={m.call}
                  type="button"
                  aria-label={`Call ${m.call}`}
                  onClick={() => onMove(m)}
                  className="pd-press size-10 cursor-pointer rounded-full bg-primary font-bold text-on-primary"
                >
                  {m.call}
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      {scores && (
        <ScoreSheet state={state} name={name} dark={dark} onClose={() => setScores(false)} />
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
  return (
    <div className="absolute inset-0 z-20 flex items-center justify-center">
      <div
        role="dialog"
        aria-label="Scores"
        className="pd-pop flex max-h-[86%] w-[min(90%,560px)] flex-col gap-2 overflow-auto rounded-[18px] p-3"
        style={{
          backgroundColor: felt.seat,
          border: `1px solid ${felt.line}`,
          boxShadow: `0 8px 24px ${felt.shadow}`,
        }}
      >
        <table className="w-full text-xs">
          <thead>
            <tr>
              <th className="text-left">Round</th>
              {state.scores.map((_, s) => (
                <th key={s} className="truncate">
                  {name(s)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {state.history.map((round, r) => (
              <tr key={r}>
                <td>{r + 1}</td>
                {round.points.map((p, s) => (
                  <td key={s} className="text-center">
                    {points(p)} ({round.tricks[s]}/{round.calls[s]})
                    {round.revoked.includes(s) ? ' revoke' : ''}
                  </td>
                ))}
              </tr>
            ))}
            <tr className="font-bold" style={{ borderTop: `1px solid ${felt.line}` }}>
              <td>Total</td>
              {state.scores.map((v, s) => (
                <td key={s} className="text-center" style={{ color: felt.glow }}>
                  {points(v)}
                </td>
              ))}
            </tr>
          </tbody>
          {state.badDeal && (
            <caption className="caption-bottom text-danger">
              A dealer's cards didn't match the deal it promised.
            </caption>
          )}
        </table>
        <button
          type="button"
          onClick={onClose}
          className="pd-press cursor-pointer rounded-full py-1.5 text-sm font-bold"
          style={{ backgroundColor: felt.cloth }}
        >
          Close
        </button>
      </div>
    </div>
  );
}
