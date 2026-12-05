// Tic-Tac-Toe on the phone (Phase 43): a 3 by 3 grid; X is drawn in red, O in blue. The newest
// mark pops in; three in a row get a line through them. A match of several rounds shows the
// round and the score above the grid; a finished round's board stays up, dimmed, with a button
// for the next round's starter (others see the status line say who starts it).
import { View } from 'react-native';
import Animated from 'react-native-reanimated';
import Svg, { Circle, Line } from 'react-native-svg';

import { Button } from '@/components/button';
import { PlayIcon } from '@/components/icon';
import { Tap } from '@/components/tap';
import { Text } from '@/components/text';
import { CSS_POP } from '@/theme/motion';
import {
  ticTacToeMark,
  ticTacToeRoundLabel,
  type TicTacToeMove,
  type TicTacToeState,
} from '@pingdost/games';
import { gameBoardColors } from '@pingdost/ui-tokens';

import { POP_IN, type TurnBoardProps } from './board-props';

const ROWS = ['top', 'middle', 'bottom'];
const COLS = ['left', 'centre', 'right'];

function Mark({ mark, size, color }: { mark: 'X' | 'O'; size: number; color: string }) {
  const w = size * 0.11;
  return (
    <Svg width={size} height={size} viewBox={`0 0 ${size} ${size}`}>
      {mark === 'X' ? (
        <>
          <Line
            x1={size * 0.22}
            y1={size * 0.22}
            x2={size * 0.78}
            y2={size * 0.78}
            stroke={color}
            strokeWidth={w}
            strokeLinecap="round"
          />
          <Line
            x1={size * 0.78}
            y1={size * 0.22}
            x2={size * 0.22}
            y2={size * 0.78}
            stroke={color}
            strokeWidth={w}
            strokeLinecap="round"
          />
        </>
      ) : (
        <Circle
          cx={size / 2}
          cy={size / 2}
          r={size * 0.29}
          stroke={color}
          strokeWidth={w}
          fill="none"
        />
      )}
    </Svg>
  );
}

/** "Round 2 of 5" and the score, X first, in the marks' colors. */
function RoundBar({ state, label, dark }: { state: TicTacToeState; label: string; dark: boolean }) {
  const colors = gameBoardColors(dark);
  const x = state.wins[state.first] ?? 0;
  const o = state.wins[1 - state.first] ?? 0;
  return (
    <View
      accessible
      accessibilityLabel={`${label}. Rounds won: X ${x}, O ${o}`}
      className="flex-row items-center justify-between px-1"
    >
      <Text className="text-sm font-bold text-muted">{label}</Text>
      <View className="flex-row items-center gap-2">
        <Text className="text-base font-bold" style={{ color: colors.players.red.fill }}>
          {`X ${x}`}
        </Text>
        <Text className="text-sm text-muted">–</Text>
        <Text className="text-base font-bold" style={{ color: colors.players.blue.fill }}>
          {`${o} O`}
        </Text>
      </View>
    </View>
  );
}

export function TicTacToeBoard({
  state,
  legal,
  last,
  onMove,
  size,
  dark,
  moves,
  pace,
}: TurnBoardProps<TicTacToeState, TicTacToeMove>) {
  const colors = gameBoardColors(dark);
  const cell = size / 3;
  const open = new Set(legal.flatMap((m) => (m.next ? [] : [m.cell])));
  const next = legal.find((m) => m.next);
  const markColor = (seat: number) =>
    ticTacToeMark(state, seat) === 'X' ? colors.players.red.fill : colors.players.blue.fill;
  const line = state.line;
  const round = ticTacToeRoundLabel(state);
  const center = (i: number) => ({
    x: (i % 3) * cell + cell / 2,
    y: Math.floor(i / 3) * cell + cell / 2,
  });
  return (
    <View style={{ width: size, gap: 8 }}>
      {round && <RoundBar state={state} label={round} dark={dark} />}
      <View style={{ width: size, height: size, borderRadius: 20, backgroundColor: colors.cell }}>
        <Svg width={size} height={size} style={{ position: 'absolute' }}>
          {[1, 2].map((k) => (
            <Line
              key={`v${k}`}
              x1={k * cell}
              y1={cell * 0.12}
              x2={k * cell}
              y2={size - cell * 0.12}
              stroke={colors.line}
              strokeWidth={4}
              strokeLinecap="round"
            />
          ))}
          {[1, 2].map((k) => (
            <Line
              key={`h${k}`}
              x1={cell * 0.12}
              y1={k * cell}
              x2={size - cell * 0.12}
              y2={k * cell}
              stroke={colors.line}
              strokeWidth={4}
              strokeLinecap="round"
            />
          ))}
        </Svg>
        {state.cells.map((owner, i) => {
          const fresh = !last?.move?.next && last?.move?.cell === i;
          const label = `${ROWS[Math.floor(i / 3)]} ${COLS[i % 3]}`;
          const style = {
            position: 'absolute' as const,
            left: (i % 3) * cell,
            top: Math.floor(i / 3) * cell,
            width: cell,
            height: cell,
          };
          if (owner < 0) {
            return open.has(i) ? (
              <Tap
                key={i}
                accessibilityRole="button"
                accessibilityLabel={`${label}, empty. Play here`}
                feedback="light"
                onPress={() => onMove({ cell: i })}
                style={style}
              />
            ) : (
              <View key={i} accessibilityLabel={`${label}, empty`} style={style} />
            );
          }
          return (
            <Animated.View
              key={`${i}-${fresh ? last?.id : 'old'}`}
              accessibilityLabel={`${label}, ${ticTacToeMark(state, owner)}`}
              style={[
                style,
                fresh && moves
                  ? {
                      animationName: POP_IN,
                      animationDuration: pace.step,
                      animationTimingFunction: CSS_POP,
                    }
                  : {},
              ]}
            >
              <Mark mark={ticTacToeMark(state, owner)} size={cell} color={markColor(owner)} />
            </Animated.View>
          );
        })}
        {line && (
          <Svg width={size} height={size} style={{ position: 'absolute' }} pointerEvents="none">
            <Line
              x1={center(line[0]!).x}
              y1={center(line[0]!).y}
              x2={center(line[2]!).x}
              y2={center(line[2]!).y}
              stroke={markColor(state.cells[line[0]!]!)}
              strokeOpacity={0.55}
              strokeWidth={cell * 0.16}
              strokeLinecap="round"
            />
          </Svg>
        )}
        {next && (
          // The finished round stays visible under a light veil until its next starter goes on.
          <View
            className="absolute inset-0 items-center justify-center px-8"
            style={{ borderRadius: 20, backgroundColor: `${colors.cell}B3` }}
          >
            <Button
              label={`Start round ${state.round + 1}`}
              icon={PlayIcon}
              feedback="medium"
              onPress={() => onMove(next)}
            />
          </View>
        )}
      </View>
    </View>
  );
}
