// Poker in the browser (Phase 47; the 3D table of CHANGES 2026-11-22): a wide cloth table with
// every player at their place (the user at the bottom), their two cards face down by their name
// plate and their bet in chips in front of them. In the middle: the pot and the five shared cards,
// which turn over as they are dealt. Hole cards fly out from the dealer, bets slide in and into the
// pot, the pot slides to the winners, and hands turn up at the showdown. The user's two cards and
// what they make are at the bottom, the betting buttons on the right (keys F, C and R). Play
// chips only.
import { useEffect, useRef, useState } from 'react';

import { cn } from '@/lib/cn';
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

import type { TurnBoardProps } from './boards';
import { CARD_RATIO, CardBack, PlayingCard } from '../cards/card-art';
import { Confetti, Flash, Fly, Sweep, TurnOver } from '../cards/motion';
import { at, clampBox, DealerChip, FeltTable, SeatPlate, useBoxSize } from '../cards/table';

/** The result the table shows between hands (null while a hand is played). */
function shownResult(state: PokerState): PokerResult | null {
  if (state.phase === 'reveal' || state.phase === 'done') return state.last;
  if (state.phase === 'deal' && state.last && state.last.hand === state.hand - 1) return state.last;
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

function Chips({ amount, dark, size = 16 }: { amount: number; dark: boolean; size?: number }) {
  const { felt, cards } = gameBoardColors(dark);
  const discs = Math.min(4, 1 + Math.floor(Math.log10(Math.max(1, amount))));
  return (
    <span
      aria-hidden
      className="relative block"
      style={{ width: size, height: size + (discs - 1) * 3 }}
    >
      {Array.from({ length: discs }, (_, i) => (
        <span
          key={i}
          className="absolute left-0 block rounded-full"
          style={{
            bottom: i * 3,
            width: size,
            height: size,
            backgroundColor: felt.chip,
            border: `2px dashed ${cards.edge}`,
            boxShadow: `0 1px 2px ${felt.shadow}`,
          }}
        />
      ))}
    </span>
  );
}

export function PokerBoard(props: TurnBoardProps<PokerState, PokerMove>) {
  const [ref, box] = useBoxSize<HTMLDivElement>();
  return (
    <div ref={ref} className="relative h-full w-full overflow-hidden">
      {box.width > 0 && <Table {...props} width={box.width} tall={box.height} />}
    </div>
  );
}

function Table({
  state,
  you,
  legal,
  onMove,
  dark,
  last,
  animate,
  pace,
  names,
  timeLeft = null,
  width,
  tall,
}: TurnBoardProps<PokerState, PokerMove> & { width: number; tall: number }) {
  const colors = gameBoardColors(dark);
  const { felt } = colors;
  const n = state.seats;
  const me = you >= 0 ? you : 0;
  const name = (seat: number) => names?.(seat) ?? (seat === you ? 'You' : `Seat ${seat + 1}`);
  // Seats as fractions of the table (for `towardCentre`) and in pixels.
  const places = tableSpots(n, you);
  const spots = places.map((s) => ({ ...s, ...at(s, width, tall) }));
  const result = shownResult(state);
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

  const boardCard = Math.round(Math.min(66, tall * 0.135, width / 12));
  const holeCard = Math.round(Math.min(36, tall * 0.08));
  const myCard = Math.round(Math.min(80, tall * 0.16));
  const plateWidth = Math.round(Math.min(180, width * 0.18));
  const plateHeight = 42;
  const centre = { x: width / 2, y: tall * 0.46 };
  const potAt = { x: width / 2, y: tall * 0.3 };

  const dealtNow = !!last && last.before.phase === 'deal' && last.state.phase !== 'deal';
  const newBoardFrom =
    last && last.state.board.length > last.before.board.length ? last.before.board.length : 5;
  const resultNow = !!last && !!shownResult(last.state) && !shownResult(last.before);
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
    <div className="absolute inset-0" style={{ color: felt.ink }}>
      <FeltTable width={width} height={tall} dark={dark} />

      <p
        className="absolute rounded-[10px] px-2 py-0.5 text-xs font-bold"
        style={{ left: width * 0.1, top: tall * 0.06, backgroundColor: felt.seat }}
      >
        Hand {state.hand + 1} · Blinds {formatChips(state.sb)}/{formatChips(state.bb)} · play chips
        only
      </p>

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
          <div key={seat}>
            {seat !== me && (inHand || faces) && (
              <div
                role="img"
                aria-label={
                  faces
                    ? `${name(seat)}: ${faces.map(bridgeCardName).join(' and ')}`
                    : `${name(seat)}: two cards`
                }
                className="absolute flex"
                style={holesBox}
              >
                {[0, 1].map((i) => (
                  <span
                    key={`${state.hand}-${i}`}
                    className="block"
                    style={{
                      marginLeft: i === 0 ? 0 : -holeCard * 0.3,
                      transform: `rotate(${i === 0 ? -6 : 6}deg)`,
                    }}
                  >
                    <Fly
                      from={{
                        x: button.x - holesBox.left,
                        y: button.y - holesBox.top,
                        rotate: -60,
                        scale: 0.6,
                      }}
                      run={animate && dealtNow}
                      duration={pace.step * 1.3}
                      delay={(i * n + spot.rel) * pace.step * 0.18}
                    >
                      {faces ? (
                        <TurnOver
                          run={animate && wasHidden}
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
                  </span>
                ))}
              </div>
            )}
            {bet > 0 && (
              <Fly
                key={`bet-${state.hand}-${bet}`}
                from={{
                  x: (seat === me ? width / 2 : spot.x) - betSpot.x,
                  y: (seat === me ? tall : spot.y) - betSpot.y,
                  scale: 0.8,
                }}
                run={animate && acted === seat}
                duration={pace.step}
                className="absolute flex w-[70px] items-center justify-center gap-1 text-xs font-bold"
                style={{ left: betSpot.x - 35, top: betSpot.y - 12 }}
              >
                <Chips amount={bet} dark={dark} size={15} />
                <span aria-label={`${name(seat)} bets ${formatChips(bet)}`}>
                  {formatChips(bet)}
                </span>
              </Fly>
            )}
            {betsIn && last.before.bets[seat]! > 0 && (
              <Sweep
                key={`in-${last.id}`}
                to={{ x: potAt.x - betSpot.x, y: potAt.y - betSpot.y }}
                run={animate}
                delay={0}
                duration={pace.step + 140}
                className="pointer-events-none absolute"
                style={{ left: betSpot.x - 7, top: betSpot.y - 10 }}
              >
                <Chips amount={last.before.bets[seat]!} dark={dark} size={15} />
              </Sweep>
            )}
            {resultNow && result && result.won[seat]! > 0 && (
              <Sweep
                key={`win-${last.id}`}
                to={{ x: spot.x - potAt.x, y: spot.y - potAt.y }}
                run={animate}
                delay={pace.step * 2}
                duration={pace.step * 2}
                className="pointer-events-none absolute"
                style={{ left: potAt.x - 9, top: potAt.y - 12 }}
              >
                <Chips amount={result.won[seat]!} dark={dark} size={18} />
              </Sweep>
            )}
            {acted === seat && action && animate && (
              <Flash
                key={`act-${last!.id}`}
                rise
                duration={1400}
                className="absolute flex justify-center"
                style={{ left: box.left, width: plateWidth, top: box.top - 24 }}
              >
                <span
                  className="rounded-[10px] px-2 py-0.5 text-xs font-bold"
                  style={{ backgroundColor: felt.chip, color: felt.seat }}
                >
                  {ACT_WORDS[action.act] ?? action.act}
                  {action.act === 'raise' || action.act === 'bet' || action.act === 'call'
                    ? ` ${formatChips(action.amount)}`
                    : ''}
                </span>
              </Flash>
            )}
            {resultNow && result && result.won[seat]! > 0 && animate && (
              <Flash
                key={`won-${last.id}`}
                rise
                delay={pace.step * 3}
                duration={1500}
                className="absolute text-center text-base font-bold"
                style={{ left: box.left, width: plateWidth, top: box.top - 26, color: felt.glow }}
              >
                +{formatChips(result.won[seat]!)}
              </Flash>
            )}
            <div className="absolute" style={box}>
              <SeatPlate
                name={name(seat)}
                detail={
                  state.left[seat] ? 'Left' : pokerSeatLine(state, seat).replace(/^Dealer · /, '')
                }
                color={turnSeatColor('poker', state, seat)}
                active={!state.ranks && state.current === seat && state.phase === 'bet'}
                gone={state.left[seat] || out || (state.dealt[seat] && state.folded[seat])}
                timeLeft={timeLeft}
                dark={dark}
                width={plateWidth}
                badge={
                  seat === state.button && !state.ranks ? <DealerChip dark={dark} /> : undefined
                }
              />
            </div>
          </div>
        );
      })}

      <p
        aria-label={`Pot ${formatChips(pot)} chips`}
        className="absolute flex w-[300px] items-center justify-center gap-1.5 text-sm font-bold"
        style={{ left: potAt.x - 150, top: potAt.y - 12 }}
      >
        {pot > 0 && <Chips amount={pot} dark={dark} size={18} />}
        {pot > 0 ? `Pot ${formatChips(pot)}` : ''}
        {pots.length > 1 &&
          ` · ${pots.map((p, i) => `${i === 0 ? 'main' : 'side'} ${formatChips(p.amount)}`).join(' · ')}`}
      </p>

      <div
        role="img"
        aria-label={
          board.length > 0
            ? `On the table: ${board.map(bridgeCardName).join(', ')}`
            : 'No shared cards yet'
        }
        className="absolute flex gap-1.5"
        style={{
          left: centre.x - (boardCard * 5 + 6 * 4) / 2,
          top: centre.y - (boardCard * CARD_RATIO) / 2,
        }}
      >
        {Array.from({ length: 5 }, (_, i) => {
          const value = board[i];
          if (value === undefined) {
            return (
              <span
                key={i}
                aria-hidden
                className="block border-2 border-dashed"
                style={{
                  width: boardCard,
                  height: Math.round(boardCard * CARD_RATIO),
                  borderRadius: boardCard * 0.12,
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
              run={animate && fresh}
              duration={pace.step}
              delay={(i - newBoardFrom) * pace.step * 0.5}
            >
              <TurnOver
                run={animate && fresh}
                duration={pace.step * 1.4}
                delay={(i - newBoardFrom) * pace.step * 0.5 + pace.step * 0.6}
                back={<CardBack width={boardCard} dark={dark} />}
              >
                <PlayingCard card={value} width={boardCard} dark={dark} lift={2} />
              </TurnOver>
            </Fly>
          );
        })}
      </div>

      {result && (
        <p
          aria-live="polite"
          className="absolute text-center text-sm font-bold"
          style={{
            left: width * 0.2,
            right: width * 0.2,
            top: centre.y + (boardCard * CARD_RATIO) / 2 + 8,
          }}
        >
          {pokerResultLine(result, name)}
        </p>
      )}

      {you >= 0 && state.dealt[you] && !result && (
        <div
          className="absolute flex flex-col items-center"
          style={{ left: width / 2 - myCard * 1.05, top: tall - myCard * CARD_RATIO * 0.92 }}
        >
          <p
            className="absolute w-[240px] text-center text-sm font-bold"
            style={{ top: -24, left: myCard * 1.05 - 120 }}
          >
            {folded ? 'You folded' : (made ?? (known ? '' : 'Waiting for your cards…'))}
          </p>
          <div
            role="img"
            aria-label={
              known
                ? `Your cards: ${mine.map(bridgeCardName).join(' and ')}`
                : 'Your cards are on the way'
            }
            className={cn('flex', folded && 'opacity-45')}
          >
            {(mine.length === 2 ? mine : [-1, -1]).map((c, i) => (
              <span
                key={`${state.hand}-${i}`}
                className="block"
                style={{
                  marginLeft: i === 0 ? 0 : -myCard * 0.1,
                  transform: `rotate(${i === 0 ? -5 : 5}deg) translateY(${i === 0 ? 0 : 2}px)`,
                }}
              >
                <Fly
                  from={{
                    x: button.x - width / 2,
                    y: button.y - (tall - myCard),
                    rotate: -60,
                    scale: 0.5,
                  }}
                  run={animate && dealtNow}
                  duration={pace.step * 1.3}
                  delay={i * n * pace.step * 0.18}
                >
                  <TurnOver
                    run={animate && dealtNow && c >= 0}
                    duration={pace.step * 1.4}
                    delay={pace.step * (1.3 + i * 0.4)}
                    back={<CardBack width={myCard} dark={dark} />}
                  >
                    <PlayingCard card={c} width={myCard} dark={dark} lift={4} />
                  </TurnOver>
                </Fly>
              </span>
            ))}
          </div>
        </div>
      )}

      {legal.length > 0 && <BettingBar state={state} legal={legal} onMove={onMove} dark={dark} />}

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

function BettingBar({
  state,
  legal,
  onMove,
  dark,
}: {
  state: PokerState;
  legal: readonly PokerMove[];
  onMove: (move: PokerMove) => void;
  dark: boolean;
}) {
  const { felt } = gameBoardColors(dark);
  const range = raiseRange(state);
  const [raising, setRaising] = useState(false);
  const [amount, setAmount] = useState(range?.min ?? 0);
  // A new decision starts with the raise closed at its smallest amount.
  useEffect(() => {
    setRaising(false);
    setAmount(raiseRange(state)?.min ?? 0);
    // Only a new step or hand resets it, not every redraw of the same state.
  }, [state.turns, state.hand]);
  const owe = toCall(state);
  const canFold = legal.some((m) => 'act' in m && m.act === 'fold');
  const presets = legal.flatMap((m) => ('act' in m && m.act === 'raise' ? [m.to] : []));
  const opening = state.bet === 0;
  const allIn = range ? amount >= range.max : false;
  const raiseWord = allIn ? 'All in' : opening ? 'Bet' : 'Raise to';
  const callLabel =
    owe > 0
      ? owe >= state.stacks[state.current]!
        ? `All in ${formatChips(owe)}`
        : `Call ${formatChips(owe)}`
      : 'Check';
  const presetLabel = (to: number, i: number) =>
    range && to >= range.max ? 'All in' : i === 0 ? 'Min' : formatChips(to);
  const plain = { backgroundColor: felt.seat, border: `1px solid ${felt.line}` };

  const latest = useRef({ owe, canFold, range, raising, amount, onMove });
  latest.current = { owe, canFold, range, raising, amount, onMove };
  useEffect(() => {
    const keys = (event: KeyboardEvent) => {
      const target = event.target instanceof Element ? event.target : null;
      if (target?.closest('input:not([type="range"]), textarea, [role="dialog"], [role="menu"]'))
        return;
      const now = latest.current;
      const key = event.key.toLowerCase();
      if (key === 'f' && now.canFold) now.onMove({ act: 'fold' });
      else if (key === 'c') now.onMove(now.owe > 0 ? { act: 'call' } : { act: 'check' });
      else if (key === 'r' && now.range) {
        if (now.raising) now.onMove({ act: 'raise', to: now.amount });
        else setRaising(true);
      } else if (key === 'escape') setRaising(false);
      else return;
      event.preventDefault();
    };
    window.addEventListener('keydown', keys);
    return () => window.removeEventListener('keydown', keys);
  }, []);

  return (
    <div className="absolute bottom-2 right-2.5 flex w-[170px] flex-col gap-1.5">
      {raising && range && (
        <div
          className="pd-pop absolute bottom-full right-0 mb-2 flex w-[280px] flex-col gap-2 rounded-2xl p-3"
          style={{
            backgroundColor: felt.seat,
            border: `1px solid ${felt.glow}`,
            boxShadow: `0 6px 16px ${felt.shadow}`,
          }}
        >
          <label className="flex items-center gap-3">
            <span className="sr-only">Raise amount</span>
            <input
              type="range"
              className="flex-1 accent-[rgb(var(--pd-accent))]"
              min={range.min}
              max={range.max}
              step={state.bb}
              value={amount}
              onChange={(event) =>
                setAmount(Math.min(range.max, Math.max(range.min, Number(event.target.value))))
              }
            />
            <output aria-live="polite" className="w-20 text-right text-xl font-bold">
              {formatChips(amount)}
            </output>
          </label>
          <div className="flex flex-wrap justify-center gap-1.5">
            {presets.map((to, i) => (
              <button
                key={to}
                type="button"
                aria-label={`${presetLabel(to, i)}: ${formatChips(to)} chips`}
                onClick={() => setAmount(to)}
                className={cn(
                  'pd-press cursor-pointer rounded-full px-3 py-1 text-xs font-bold',
                  to === amount && 'bg-primary text-on-primary',
                )}
                style={to === amount ? undefined : { backgroundColor: felt.cloth }}
              >
                {presetLabel(to, i)}
              </button>
            ))}
          </div>
        </div>
      )}
      {canFold && (
        <button
          type="button"
          aria-keyshortcuts="F"
          onClick={() => onMove({ act: 'fold' })}
          className="pd-press h-11 cursor-pointer rounded-full font-bold"
          style={plain}
        >
          Fold (F)
        </button>
      )}
      <button
        type="button"
        aria-keyshortcuts="C"
        onClick={() => onMove(owe > 0 ? { act: 'call' } : { act: 'check' })}
        className="pd-press h-11 cursor-pointer rounded-full font-bold"
        style={plain}
      >
        {callLabel} (C)
      </button>
      {range && (
        <button
          type="button"
          aria-keyshortcuts="R"
          onClick={() => {
            if (raising) onMove({ act: 'raise', to: amount });
            else setRaising(true);
          }}
          className="pd-press h-11 cursor-pointer truncate rounded-full bg-primary px-2 font-bold text-on-primary"
        >
          {raising ? `${raiseWord} ${formatChips(amount)}` : opening ? 'Bet (R)' : 'Raise (R)'}
        </button>
      )}
    </div>
  );
}
