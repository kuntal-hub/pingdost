// 29 in the browser (Phase 48, ADR 0055), at the card table of Call Bridge (ADR 0054): four
// players round a wide cloth table, partners opposite and sharing a color. Pills at the top left
// show the trumps (hidden until someone asks; the bidder sees its own suit) and the bid with each
// side's card points; the top right shows the game score and opens the score sheet. Pickers take
// the bid, the secret trump suit and the double; "Ask for trumps" (key A) and "Show pair" (key R)
// sit at the bottom right when they apply; keys 1–8 play the nth playable card. Tricks fly in and
// go to their winner with their points; the trumps turning up, a pair and each round's result pop
// up; the winners get confetti.
import { useEffect, useRef, useState, type ReactNode } from 'react';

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

import type { TurnBoardProps } from './boards';
import { BacksFan, CARD_RATIO, CardBack, PlayingCard, SuitShape } from '../cards/card-art';
import { HandFan, type HandItem, type HandOrigin } from '../cards/hand';
import { Confetti, Flash, Fly, Sweep } from '../cards/motion';
import { at, clampBox, DealerChip, FeltTable, SeatPlate, useBoxSize } from '../cards/table';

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

export function TwentyNineBoard(props: TurnBoardProps<TnState, TnMove>) {
  const [ref, box] = useBoxSize<HTMLDivElement>();
  const { state, legal, onMove } = props;
  const hand = props.you >= 0 ? sortHand(state.hands[props.you]!) : [];
  const plays = legal.filter((m): m is { play: number; card: number } => 'play' in m);

  // Keys: 1–8 play the nth playable card; A asks for the trumps; R shows a pair.
  const latest = useRef({ plays, legal, hand, onMove });
  latest.current = { plays, legal, hand, onMove };
  useEffect(() => {
    const keys = (event: KeyboardEvent) => {
      const target = event.target instanceof Element ? event.target : null;
      if (target?.closest('input, textarea, [role="dialog"], [role="menu"]')) return;
      if (event.ctrlKey || event.metaKey || event.altKey) return;
      const now = latest.current;
      const key = event.key.toLowerCase();
      if (key === 'a' && now.legal.some((m) => 'ask' in m)) now.onMove({ ask: true });
      else if (key === 'r' && now.legal.some((m) => 'pair' in m)) now.onMove({ pair: true });
      else if (/^[1-8]$/.test(key)) {
        const cards = now.hand.filter((c) => now.plays.some((m) => m.play === c.p));
        const card = cards[Number(key) - 1];
        if (card) now.onMove({ play: card.p, card: card.card });
      }
    };
    window.addEventListener('keydown', keys);
    return () => window.removeEventListener('keydown', keys);
  }, []);

  return (
    <div ref={ref} className="relative h-full w-full overflow-hidden">
      {box.width > 0 && (
        <Table {...props} width={box.width} tall={box.height} hand={hand} plays={plays} />
      )}
    </div>
  );
}

function Table({
  state,
  you,
  legal,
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
}: TurnBoardProps<TnState, TnMove> & {
  width: number;
  tall: number;
  hand: TnCard[];
  plays: { play: number; card: number }[];
}) {
  const colors = gameBoardColors(dark);
  const { felt } = colors;
  const [scores, setScores] = useState(false);
  const me = you >= 0 ? you : 0;
  const name = (seat: number) => names?.(seat) ?? (seat === you ? 'You' : `Seat ${seat + 1}`);
  const places = tableSpots(4, you);
  const spots = places.map((s) => ({ ...s, ...at(s, width, tall) }));
  const bids = legal.flatMap((m) => ('bid' in m ? [m.bid] : []));
  const picking = legal.some((m) => 'trump' in m);
  const doubling = legal.some((m) => 'double' in m);
  const canAsk = legal.some((m) => 'ask' in m);
  const canPair = legal.some((m) => 'pair' in m);
  const playable = new Set(plays.map((m) => m.play));
  const ourTeam = tnTeam(me);
  const sideLabel = (team: number) =>
    you < 0 ? (team === 0 ? 'N–S' : 'E–W') : team === ourTeam ? 'Us' : 'Them';

  const handCard = Math.round(Math.min(84, tall * 0.17, width / 9));
  const trickCard = Math.round(Math.min(74, tall * 0.15));
  const backCard = Math.round(Math.min(34, tall * 0.075));
  const plateWidth = Math.round(Math.min(170, width * 0.17));
  const plateHeight = 42;

  const moment = tnMoment(state, last);
  const { trick, winner, closing, roundOver } = moment;
  const lastPlay = last?.move && 'play' in last.move ? last.move : null;
  const dealing = animate && moment.dealt > 0;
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

  const fanWidth = Math.min(width * 0.6, handCard * 7.4);
  const fanLeft = (width - fanWidth) / 2;
  const fanTop = tall - handCard * CARD_RATIO * 0.9;
  const dealer = fromOf(state.dealer);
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
  const items: HandItem[] = hand.map((c, i) => {
    const ok = playable.has(c.p);
    const slot = fan[i]!;
    const order = arriving.indexOf(c);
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

  const picked = state.bidder >= 0 && !['deal', 'bid', 'trump'].includes(state.phase);
  const trump = tnTrumpFor(state, you);
  const playing = state.phase === 'play' || state.phase === 'show' || state.phase === 'reveal';
  const note =
    NOTED.has(state.phase) || (WAITED.has(state.phase) && state.current !== you)
      ? (TWENTY_NINE.note?.(state, you, name) ?? null)
      : null;
  const won = you >= 0 && state.ranks?.[you] === 1 && !state.left[you];
  const asker = last?.state.asks[last.state.asks.length - 1]?.seat ?? -1;
  const panel = {
    backgroundColor: felt.seat,
    border: `1px solid ${felt.glow}`,
    boxShadow: `0 6px 16px ${felt.shadow}`,
  };

  return (
    <div className="absolute inset-0" style={{ color: felt.ink }}>
      <FeltTable width={width} height={tall} dark={dark} />

      <div
        className="absolute flex flex-col gap-1"
        style={{ left: width * 0.08, top: tall * 0.05 }}
      >
        {picked && (
          <p
            aria-label={
              state.shown
                ? `${SUIT_TITLES[trump]} are trumps`
                : trump >= 0
                  ? `You hid ${TN_SUIT_NAMES[trump]} as trumps`
                  : 'The trumps are hidden'
            }
            className="flex w-fit items-center gap-1 rounded-[10px] px-2 py-0.5 text-xs font-bold"
            style={{ backgroundColor: felt.seat }}
          >
            {trump >= 0 ? (
              <SuitShape suit={trump} size={13} color={felt.ink} />
            ) : (
              <CardBack width={11} dark={dark} />
            )}
            {state.shown ? 'trumps' : trump >= 0 ? 'trumps · only you know' : 'Trumps hidden'}
          </p>
        )}
        {state.phase !== 'deal' && (
          <p
            className="w-fit rounded-[10px] px-2 py-0.5 text-xs font-bold"
            style={{ backgroundColor: felt.seat }}
          >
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
          </p>
        )}
      </div>

      <button
        type="button"
        aria-label={`Game score: ${sideLabel(ourTeam)} ${state.scores[ourTeam]}, ${sideLabel(1 - ourTeam)} ${state.scores[1 - ourTeam]}, playing to ${state.settings.target}. Scores`}
        onClick={() => setScores(!scores)}
        className="pd-press absolute cursor-pointer rounded-xl px-2.5 py-1 text-xs font-bold"
        style={{
          right: width * 0.08,
          top: tall * 0.05,
          backgroundColor: felt.seat,
          border: `1px solid ${felt.line}`,
        }}
      >
        {sideLabel(ourTeam)} {tnSigned(state.scores[ourTeam]!)} · {sideLabel(1 - ourTeam)}{' '}
        {tnSigned(state.scores[1 - ourTeam]!)} · to {state.settings.target}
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
        const half = ['bid', 'trump', 'more'].includes(state.phase) ? 1 : 2;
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
                  key={`backs-${state.round}-${half}`}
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
                detail={tnSeatLine(state, seat, you) || null}
                color={turnSeatColor('twenty-nine', state, seat)}
                active={!state.ranks && state.current === seat && !AUTOMATIC.has(state.phase)}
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
          detail={tnSeatLine(state, me, you) || null}
          color={turnSeatColor('twenty-nine', state, me)}
          active={!state.ranks && state.current === me && !AUTOMATIC.has(state.phase)}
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

      {closing && winner !== null && animate && moment.trickPoints > 0 && (
        <Flash
          key={`plus-${last!.id}`}
          rise
          delay={tnTrickMs(pace) - pace.read * 0.6}
          duration={900}
          className="absolute w-10 text-center text-lg font-bold"
          style={{
            left: spotOf(winner).x - 20,
            top: spotOf(winner).y - (winner === me ? 100 : 38),
            color: felt.glow,
          }}
        >
          +{moment.trickPoints}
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

      {moment.shown && state.shown && (
        <Flash
          key={`shown-${last!.id}`}
          duration={2400}
          className="absolute inset-x-0 flex justify-center"
          style={{ top: tall * 0.24 }}
        >
          <span
            aria-live="polite"
            className="flex items-center gap-2 rounded-[18px] px-4 py-2.5 text-sm font-bold"
            style={panel}
          >
            <SuitShape suit={state.trump} size={26} color={felt.glow} />
            {asker >= 0 ? `${name(asker)} asked · ` : ''}
            {SUIT_TITLES[state.trump]} are trumps
          </span>
        </Flash>
      )}

      {moment.pair && state.pair >= 0 && (
        <Flash
          key={`pair-${last!.id}`}
          duration={2400}
          className="absolute inset-x-0 flex justify-center"
          style={{ top: tall * 0.24 }}
        >
          <span
            aria-live="polite"
            className="flex flex-col items-center gap-0.5 rounded-[18px] px-4 py-2.5"
            style={panel}
          >
            <span className="text-sm font-bold" style={{ color: felt.glow }}>
              {name(state.pair)} {state.pair === you ? 'show' : 'shows'} the pair
            </span>
            <span className="text-xs">King and queen of trumps: the bid is now {state.target}</span>
          </span>
        </Flash>
      )}

      {roundOver && (
        <Flash
          key={`round-${last!.id}`}
          delay={closing ? tnTrickMs(pace) : 0}
          duration={3200}
          className="absolute inset-x-0 flex justify-center"
          style={{ top: tall * 0.26 }}
        >
          <span
            aria-live="polite"
            className="flex max-w-[70%] flex-col items-center gap-0.5 rounded-[14px] px-3.5 py-2"
            style={{ backgroundColor: felt.seat, border: `1px solid ${felt.glow}` }}
          >
            <span className="text-sm font-bold" style={{ color: felt.glow }}>
              Round {last!.state.history.length}
            </span>
            <span className="text-center text-xs">{tnRoundLine(roundOver, you, name)}</span>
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

      {(canAsk || canPair) && (
        <div
          className="absolute z-[5] flex flex-col items-end gap-1.5"
          style={{ right: 10, bottom: 10 }}
        >
          {canPair && (
            <ActionButton
              label="Show pair (R)"
              hint="King and queen of trumps"
              onClick={() => onMove({ pair: true })}
            />
          )}
          {canAsk && (
            <ActionButton
              label="Ask for trumps (A)"
              hint="Then play a trump if you have one"
              onClick={() => onMove({ ask: true })}
            />
          )}
        </div>
      )}

      {bids.length > 0 && (
        <Overlay width={width} tall={tall} label="Your bid">
          <div
            className="pd-pop flex flex-col items-center gap-2 rounded-[18px] px-4 py-3"
            style={panel}
          >
            <p aria-live="polite" className="font-bold">
              {tnForcedBid(state) ? 'Everyone passed: you must bid' : 'Your bid'}
            </p>
            <p className="text-xs">
              {state.bid > 0
                ? `High bid ${state.bid} · ${name(state.bidder)}`
                : 'The card points your side will take (28 in all)'}
            </p>
            <div className="flex flex-wrap justify-center gap-1.5">
              {bids
                .filter((b) => b > 0)
                .map((b) => (
                  <button
                    key={b}
                    type="button"
                    aria-label={`Bid ${b}`}
                    onClick={() => onMove({ bid: b })}
                    className="pd-press size-10 cursor-pointer rounded-full bg-primary font-bold text-on-primary"
                  >
                    {b}
                  </button>
                ))}
            </div>
            {bids.includes(0) && (
              <button
                type="button"
                onClick={() => onMove({ bid: 0 })}
                className="pd-press cursor-pointer rounded-full px-6 py-1.5 text-sm font-bold"
                style={{ backgroundColor: felt.cloth }}
              >
                Pass
              </button>
            )}
          </div>
        </Overlay>
      )}

      {picking && (
        <Overlay width={width} tall={tall} label="Pick the trump suit">
          <div
            className="pd-pop flex flex-col items-center gap-2 rounded-[18px] px-4 py-3"
            style={panel}
          >
            <p aria-live="polite" className="font-bold">
              Pick the trump suit
            </p>
            <p className="text-xs">
              Only you will see it, until someone who can’t follow suit asks.
            </p>
            <div className="flex gap-3">
              {[0, 1, 2, 3].map((suit) => (
                <button
                  key={suit}
                  type="button"
                  aria-label={`${SUIT_TITLES[suit]} as trumps`}
                  onClick={() => onMove({ trump: suit })}
                  className="pd-press flex cursor-pointer flex-col items-center gap-1 text-xs font-bold"
                >
                  <span
                    className="flex size-14 items-center justify-center rounded-[14px]"
                    style={{
                      backgroundColor: colors.cards.face,
                      border: `1px solid ${colors.cards.pattern}`,
                    }}
                  >
                    <SuitShape
                      suit={suit}
                      size={30}
                      color={isRedSuit(suit) ? colors.cards.red : colors.cards.black}
                    />
                  </span>
                  {SUIT_TITLES[suit]}
                </button>
              ))}
            </div>
          </div>
        </Overlay>
      )}

      {doubling && (
        <Overlay
          width={width}
          tall={tall}
          label={state.phase === 'redouble' ? 'Redouble' : 'Double'}
        >
          <div
            className="pd-pop flex flex-col items-center gap-2 rounded-[18px] px-4 py-3"
            style={panel}
          >
            <p aria-live="polite" className="font-bold">
              {state.phase === 'redouble'
                ? 'Your bid was doubled. Redouble?'
                : `Double ${name(state.bidder)}’s bid of ${state.bid}?`}
            </p>
            <p className="text-xs">
              {state.phase === 'redouble'
                ? 'Redoubled, the round is worth 4 game points, won or lost.'
                : 'Doubled, the round is worth 2 game points, won or lost.'}
            </p>
            <div className="flex gap-3">
              <button
                type="button"
                onClick={() => onMove({ double: true })}
                className="pd-press cursor-pointer rounded-full bg-primary px-6 py-1.5 text-sm font-bold text-on-primary"
              >
                {state.phase === 'redouble' ? 'Redouble' : 'Double'}
              </button>
              <button
                type="button"
                onClick={() => onMove({ double: false })}
                className="pd-press cursor-pointer rounded-full px-6 py-1.5 text-sm font-bold"
                style={{ backgroundColor: felt.cloth }}
              >
                No
              </button>
            </div>
          </div>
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

function Overlay({
  width,
  tall,
  label,
  children,
}: {
  width: number;
  tall: number;
  label: string;
  children: ReactNode;
}) {
  return (
    <div
      role="group"
      aria-label={label}
      className="absolute z-10 flex justify-center"
      style={{ left: width * 0.12, right: width * 0.12, top: tall * 0.22 }}
    >
      {children}
    </div>
  );
}

function ActionButton({
  label,
  hint,
  onClick,
}: {
  label: string;
  hint: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      title={hint}
      onClick={onClick}
      className="pd-press cursor-pointer rounded-full bg-primary px-4 py-2 text-sm font-bold text-on-primary"
    >
      {label}
    </button>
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
              <th className="text-left">Round · bid</th>
              <th>Took</th>
              {teams.map((t) => (
                <th key={t}>{sideLabel(t)}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {state.history.map((round, r) => {
              const side = tnTeam(round.bidder);
              return (
                <tr key={r}>
                  <td className="truncate">
                    {r + 1}. {name(round.bidder)} {tnBidText(round)}
                    {round.pair >= 0 ? ' · pair' : ''}
                  </td>
                  <td className="text-center">{round.points[side]}</td>
                  {teams.map((t) => (
                    <td key={t} className="text-center">
                      {t === side ? (round.result === 0 ? '–' : tnSigned(round.result)) : ''}
                      {t === side && round.revoked >= 0 ? ' rule' : ''}
                    </td>
                  ))}
                </tr>
              );
            })}
            <tr className="font-bold" style={{ borderTop: `1px solid ${felt.line}` }}>
              <td>Total (to {state.settings.target})</td>
              <td />
              {teams.map((t) => (
                <td key={t} className="text-center" style={{ color: felt.glow }}>
                  {tnSigned(state.scores[t]!)}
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
