// What the solo and friend screens of the turn games share (Phase 43): the board for each game,
// the players' strip (whose turn, scores, the timer), the die, and sounds and haptics per step.
import { memo, useEffect, useRef, type ComponentType } from 'react';
import { ScrollView, View, type ScrollViewInstance } from 'react-native';

import { Text } from '@/components/text';
import { playGameSound } from '@/games/sounds';
import { haptic } from '@/theme/motion';
import { useTheme } from '@/theme/theme-root';
import {
  chessSideOf,
  chessTaken,
  isDraw,
  KING,
  snakesPath,
  turnSeatColor,
  type AnyTurnRules,
  type BridgeState,
  type ChessState,
  type DotsState,
  type LastCardState,
  pokerSeatLine,
  type PokerState,
  type SnakesState,
  type TicTacToeState,
  tnSeatLine,
  type TnState,
  type TurnCore,
  type TurnGameId,
  type TurnLast,
  type TurnPace,
  type TurnWaiting,
} from '@pingdost/games';
import { gameBoardColors } from '@pingdost/ui-tokens';

import type { TurnBoardProps } from './board-props';
import { CallBridgeBoard } from './call-bridge-board';
import { PieceArt, PieceRow } from './chess-art';
import { ChessBoard } from './chess-board';
import { ConnectFourBoard } from './connect-four-board';
import { DotsBoard } from './dots-board';
import { LastCardBoard } from './last-card-board';
import { PokerBoard } from './poker-board';
import { SnakesBoard } from './snakes-board';
import { TicTacToeBoard } from './tic-tac-toe-board';
import { TwentyNineBoard } from './twenty-nine-board';
import { Dice } from '../ludo/dice';
import { ShapeGlyph } from '../shape';

// Each board takes its own game's state and moves; the screens pass the matching rules.
const BOARDS = {
  'tic-tac-toe': TicTacToeBoard,
  'connect-four': ConnectFourBoard,
  'dots-and-boxes': DotsBoard,
  'snakes-and-ladders': SnakesBoard,
  chess: ChessBoard,
  'last-card': LastCardBoard,
  'call-bridge': CallBridgeBoard,
  poker: PokerBoard,
  'twenty-nine': TwentyNineBoard,
} as unknown as Record<TurnGameId, ComponentType<TurnBoardProps>>;

export function TurnBoard({ rules, ...props }: TurnBoardProps & { rules: AnyTurnRules }) {
  const Board = BOARDS[rules.id];
  return <Board {...props} />;
}

/** The board's width for the space there is (Snakes and Ladders needs room for its start row). */
export function turnBoardWidth(rules: AnyTurnRules, width: number, height: number): number {
  const tall =
    rules.id === 'snakes-and-ladders'
      ? 1.11
      : rules.id === 'connect-four'
        ? 0.9
        : rules.id === 'last-card'
          ? 0.75
          : rules.id === 'call-bridge' || rules.id === 'twenty-nine'
            ? 0.95
            : rules.id === 'poker'
              ? 1.05
              : rules.id === 'chess'
                ? 1.03
                : 1;
  return Math.floor(Math.max(220, Math.min(width - 24, (height - 330) / tall, 520)));
}

/** A seat's score or square, if the game has one. */
function seatDetail(rules: AnyTurnRules, state: TurnCore, seat: number): string | null {
  if (rules.id === 'tic-tac-toe') {
    const s = state as TicTacToeState;
    if (s.settings.rounds <= 1) return null;
    const wins = s.wins[seat] ?? 0;
    return `${wins} ${wins === 1 ? 'round' : 'rounds'} won`;
  }
  if (rules.id === 'dots-and-boxes') {
    const score = (state as DotsState).scores[seat] ?? 0;
    return `${score} ${score === 1 ? 'box' : 'boxes'}`;
  }
  if (rules.id === 'call-bridge') {
    const s = state as BridgeState;
    const total = (s.scores[seat]! / 10).toFixed(1);
    const call = s.calls[seat]!;
    return call > 0 ? `${total} · took ${s.tricks[seat]}/${call}` : `${total} points`;
  }
  if (rules.id === 'poker') return pokerSeatLine(state as PokerState, seat);
  if (rules.id === 'twenty-nine') return tnSeatLine(state as TnState, seat, -1) || null;
  if (rules.id === 'last-card') {
    const count = (state as LastCardState).hands[seat]?.length ?? 0;
    return `${count} ${count === 1 ? 'card' : 'cards'}`;
  }
  if (rules.id === 'snakes-and-ladders') {
    const square = (state as SnakesState).positions[seat] ?? 0;
    return square === 0 ? 'Start' : `Square ${square}`;
  }
  return null;
}

export function PlayersStrip({
  rules,
  state,
  names,
  over,
  timeLeft,
}: {
  rules: AnyTurnRules;
  state: TurnCore;
  /** Each seat's name ("You", a friend's name, the computer's side). */
  names: (seat: number) => string;
  over: boolean;
  /** The open step's time left (0–1) in games with a timer. */
  timeLeft: number | null;
}) {
  const { dark } = useTheme();
  const colors = gameBoardColors(dark);
  return (
    <View className="flex-row flex-wrap justify-center gap-2 px-2">
      {Array.from({ length: state.seats }, (_, seat) => {
        const color = turnSeatColor(rules.id, state, seat);
        const look = colors.players[color];
        const active = !over && state.current === seat;
        const left = state.left[seat];
        const detail = left ? 'Left' : seatDetail(rules, state, seat);
        const side = rules.sideName(state, seat);
        return (
          <View
            key={seat}
            accessibilityLabel={`${names(seat)}, ${side}${detail ? `, ${detail}` : ''}${active ? ', playing now' : ''}`}
            className={`min-w-[132px] flex-row items-center gap-2 rounded-2xl px-3 py-2 ${active ? 'bg-surface' : ''}`}
            style={{
              opacity: left ? 0.5 : 1,
              borderWidth: 2,
              borderColor: active ? look.ring : 'transparent',
            }}
          >
            {rules.id === 'chess' ? (
              <PieceArt piece={side === 'White' ? KING : -KING} size={32} colors={colors.chess} />
            ) : (
              <View
                className="items-center justify-center rounded-full"
                style={{
                  width: 28,
                  height: 28,
                  backgroundColor: look.fill,
                  borderWidth: 2,
                  borderColor: look.ring,
                }}
              >
                {rules.id === 'tic-tac-toe' ? (
                  <Text className="text-sm font-bold" style={{ color: look.on }}>
                    {side}
                  </Text>
                ) : (
                  <ShapeGlyph color={color} size={14} fill={look.on} />
                )}
              </View>
            )}
            <View className="min-w-0 flex-1">
              <Text numberOfLines={1} className="text-sm font-bold text-foreground">
                {names(seat)}
              </Text>
              {detail && <Text className="text-xs text-muted">{detail}</Text>}
              {rules.id === 'chess' && <ChessTakenLine state={state as ChessState} seat={seat} />}
              {active && timeLeft !== null && (
                <View className="mt-1 h-1 overflow-hidden rounded-full bg-raised">
                  <View
                    style={{
                      width: `${Math.round(timeLeft * 100)}%`,
                      height: '100%',
                      backgroundColor: look.fill,
                    }}
                  />
                </View>
              )}
            </View>
          </View>
        );
      })}
    </View>
  );
}

/** Chess: the pieces a seat's side has taken, and its lead in material ("+3"). */
function ChessTakenLine({ state, seat }: { state: ChessState; seat: number }) {
  const { dark } = useTheme();
  const taken = chessTaken(state);
  const white = chessSideOf(state, seat) === 'white';
  // White has taken black pieces (negative values) and Black white ones.
  const pieces = (white ? taken.white : taken.black).map((type) => (white ? -type : type));
  const lead = white ? taken.lead : -taken.lead;
  if (pieces.length === 0 && lead <= 0) return null;
  return (
    <View
      accessibilityLabel={lead > 0 ? `Ahead by ${lead}` : undefined}
      className="flex-row items-center"
      style={{ gap: 4, marginTop: 2 }}
    >
      {pieces.length > 0 && (
        <PieceRow pieces={pieces} size={16} maxWidth={72} colors={gameBoardColors(dark).chess} />
      )}
      {lead > 0 && <Text className="text-xs font-bold text-muted">+{lead}</Text>}
    </View>
  );
}

/** One move pair in the list; the newest move is marked. */
const MoveChip = memo(function MoveChip({
  number,
  white,
  black,
  newest,
}: {
  number: number;
  white: string;
  black: string | undefined;
  /** Which of the two is the newest move (0: neither). */
  newest: 0 | 1 | 2;
}) {
  return (
    <View
      className="flex-row items-center rounded-full bg-surface"
      style={{ gap: 5, paddingHorizontal: 10, paddingVertical: 4 }}
    >
      <Text className="text-xs text-muted">{number}.</Text>
      <Text className={newest === 1 ? 'text-sm font-bold text-accent' : 'text-sm text-foreground'}>
        {white}
      </Text>
      {black !== undefined && (
        <Text
          className={newest === 2 ? 'text-sm font-bold text-accent' : 'text-sm text-foreground'}
        >
          {black}
        </Text>
      )}
    </View>
  );
});

/** Chess: the moves so far in SAN as a row that scrolls, keeping the newest in view. */
export function ChessMoves({ state }: { state: ChessState }) {
  const scroll = useRef<ScrollViewInstance>(null);
  const shown = useRef(false);
  const count = state.san.length;
  // Keep the newest move in view: straight to the end when the list first lays out (a restored
  // game), smoothly as moves are added.
  const toEnd = () => {
    scroll.current?.scrollToEnd({ animated: shown.current });
    shown.current = true;
  };
  if (count === 0) return null;
  const chips = [];
  for (let i = 0; i < count; i += 2) {
    chips.push(
      <MoveChip
        key={i}
        number={i / 2 + 1}
        white={state.san[i]!}
        black={state.san[i + 1]}
        newest={i === count - 1 ? 1 : i + 1 === count - 1 ? 2 : 0}
      />,
    );
  }
  return (
    <ScrollView
      ref={scroll}
      horizontal
      onContentSizeChange={toEnd}
      showsHorizontalScrollIndicator={false}
      accessibilityLabel={`Moves: ${state.san.join(', ')}`}
      style={{ flexGrow: 0, alignSelf: 'stretch' }}
      contentContainerStyle={{ gap: 6, paddingHorizontal: 12 }}
    >
      {chips}
    </ScrollView>
  );
}

/** The die of a dice game: the roll button on the user's turn, in the roller's color. */
export function TurnDie({
  rules,
  state,
  waiting,
  last,
  moves,
  pace,
  onRoll,
}: {
  rules: AnyTurnRules;
  state: TurnCore;
  waiting: TurnWaiting;
  last: TurnLast<TurnCore, unknown> | null;
  moves: boolean;
  pace: TurnPace;
  onRoll: () => void;
}) {
  const { dark } = useTheme();
  if (!rules.dice) return null;
  const colors = gameBoardColors(dark);
  const rolling = waiting === 'rolling';
  const seat = rolling || !last ? state.current : last.seat;
  const look = colors.players[turnSeatColor(rules.id, state, seat)];
  return (
    <View className="items-center">
      <Dice
        value={last?.die ?? null}
        rolling={rolling}
        rollId={last?.id ?? 0}
        look={look}
        // `you` waiting means someone at this device rolls now (pass and play: whoever's turn).
        ready={waiting === 'you'}
        onRoll={onRoll}
        size={56}
        moves={moves}
        duration={pace.roll}
      />
    </View>
  );
}

interface StepView {
  state: TurnCore;
  you: number;
  waiting: TurnWaiting;
  last: TurnLast<TurnCore, unknown> | null;
}

/**
 * Sounds per step (ADR 0050's set) and a haptic for the result; a restored game is silent.
 * `everyone` (pass and play): every player's closed box buzzes, and any win plays the fanfare.
 */
export function useTurnFeedback(
  rules: AnyTurnRules,
  view: StepView | null,
  pace: TurnPace,
  moves: boolean,
  everyone = false,
): void {
  const timers = useRef<ReturnType<typeof setTimeout>[]>([]);
  const seen = useRef<{ step: number; rolling: boolean; over: boolean } | null>(null);
  useEffect(() => () => timers.current.forEach(clearTimeout), []);
  useEffect(() => {
    if (!view) return;
    if (!seen.current) {
      seen.current = {
        step: view.last?.id ?? 0,
        rolling: view.waiting === 'rolling',
        over: view.waiting === 'over',
      };
      return;
    }
    const at = (ms: number, kind: Parameters<typeof playGameSound>[0]) =>
      timers.current.push(setTimeout(() => playGameSound(kind), ms));
    const rolling = view.waiting === 'rolling';
    if (rolling && !seen.current.rolling) playGameSound('roll');
    seen.current.rolling = rolling;
    const last = view.last;
    if (last && last.id !== seen.current.step) {
      seen.current.step = last.id;
      if (last.kind === 'roll' && last.die !== undefined) {
        const before = last.before as SnakesState;
        const path = snakesPath(before.positions[last.seat]!, last.die, before.settings);
        const hop = moves ? pace.hop : 0;
        path.walk.forEach((_, i) => at((i + 0.85) * hop, 'hop'));
        if (path.jump)
          at(
            path.walk.length * hop + (moves ? pace.slide : 0),
            path.jump.kind === 'ladder' ? 'home' : 'capture',
          );
      } else if ((last.kind === 'move' || last.kind === 'proxy') && rules.id !== 'chess') {
        // Chess boards play their own wooden sounds as pieces land.
        const closed =
          rules.id === 'dots-and-boxes' &&
          (last.state as DotsState).scores.some(
            (s, i) => s > (last.before as DotsState).scores[i]!,
          );
        playGameSound(closed ? 'capture' : 'hop');
        if (closed && (everyone || last.seat === view.you)) haptic('light');
      }
    }
    if (view.waiting === 'over' && !seen.current.over) {
      seen.current.over = true;
      if (everyone) {
        if (!isDraw(view.state)) at(400, 'win');
        haptic('success');
      } else {
        const place = view.you >= 0 ? view.state.ranks?.[view.you] : undefined;
        const won = place === 1 && !view.state.left[view.you] && !isDraw(view.state);
        if (won) at(400, 'win');
        if (view.you >= 0) haptic(won ? 'success' : 'warning');
      }
    }
  }, [rules, view, pace, moves, everyone]);
}
