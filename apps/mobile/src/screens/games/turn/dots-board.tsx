// Dots and Boxes on the phone (Phase 43): dots, the lines drawn in each player's color, and
// closed boxes tinted with their owner's color and shape. Starting walls are drawn in the dots'
// neutral color: they belong to nobody. On the user's turn every open line is a faint dashed
// hint. The newest line draws itself; new boxes pop in.
//
// Boards go up to 25 by 25, so everything that repeats is one SVG path per color (a few elements
// whatever the size), not a view per line or box. Up to 8 by 8 each open line is its own button
// with a generous tap area (and a label for screen readers); bigger boards take taps on one layer
// and pick the nearest open line.
//
// Boards above 6 by 6 fit the square and zoom (CHANGES 2026-12-08): pinch, move with one finger,
// or the zoom buttons (`ZoomBoard`); a tap draws the nearest open line under it. With a screen
// reader on they keep the per-line buttons instead, and when the boxes would be smaller than
// `MIN_GAP` the board keeps that size and scrolls both ways inside a square window.
import { Pressable, ScrollView, View, type GestureResponderEvent } from 'react-native';
import Animated from 'react-native-reanimated';
import Svg, { Path } from 'react-native-svg';

import { Tap } from '@/components/tap';
import { CSS_EASE_OUT, CSS_POP, haptic } from '@/theme/motion';
import {
  DOTS_COLORS,
  DOTS_WALL,
  dotsGeometry,
  dotsLineAt,
  type DotsMove,
  type DotsState,
} from '@pingdost/games';
import { gameBoardColors, gamePlayerShapes } from '@pingdost/ui-tokens';

import { POP_IN, type TurnBoardProps } from './board-props';
import { useScreenReader, ZoomBoard } from './zoom-board';
import { ShapeGlyph } from '../shape';

/** The smallest box side that is still comfortable to tap between. */
const MIN_GAP = 28;
/** Up to this size each open line is its own button. */
const BUTTONS_UP_TO = 8;
/** Boards bigger than this zoom. */
const ZOOMS_ABOVE = 6;
/** Zooming in goes at least this far, and until a box's side reaches `ZOOM_GAP`. */
const MIN_ZOOM = 2.5;
const ZOOM_GAP = 64;

type Shape = (typeof gamePlayerShapes)[keyof typeof gamePlayerShapes];

/** A player's shape centered at (x, y), `s` wide, as path data (the shapes of `ShapeGlyph`). */
function shapePath(shape: Shape, x: number, y: number, s: number): string {
  const u = s / 10;
  const at = (px: number, py: number) => `${x + (px - 5) * u},${y + (py - 5) * u}`;
  switch (shape) {
    case 'circle': {
      const r = 3.4 * u;
      return `M${x - r},${y}a${r},${r} 0 1,0 ${2 * r},0a${r},${r} 0 1,0 ${-2 * r},0Z`;
    }
    case 'square':
      return `M${at(1.8, 1.8)}L${at(8.2, 1.8)}L${at(8.2, 8.2)}L${at(1.8, 8.2)}Z`;
    case 'triangle':
      return `M${at(5, 1.2)}L${at(9, 8.6)}L${at(1, 8.6)}Z`;
    case 'diamond':
      return `M${at(5, 0.8)}L${at(9.2, 5)}L${at(5, 9.2)}L${at(0.8, 5)}Z`;
  }
}

export function DotsBoard({
  state,
  legal,
  last,
  onMove,
  size,
  dark,
  moves,
  pace,
}: TurnBoardProps<DotsState, DotsMove>) {
  const colors = gameBoardColors(dark);
  const screenReader = useScreenReader();
  const n = state.settings.size;
  const geo = dotsGeometry(n);
  const fitPad = Math.max(16, size * 0.06);
  const fitGap = (size - fitPad * 2) / n;
  const zooms = n > ZOOMS_ABOVE && !screenReader;
  const scrolls = !zooms && fitGap < MIN_GAP;
  const pad = scrolls ? 16 : fitPad;
  const gap = scrolls ? MIN_GAP : fitGap;
  const full = scrolls ? pad * 2 + gap * n : size;
  // A zooming board is seen up close too: thinner lines, so they don't swell when it is.
  const stroke = Math.max(zooms ? 2 : 3, gap * 0.11);
  const open = new Set(legal.map((m) => m.line));
  const lastLine = last?.move?.line;
  const fresh = new Set(
    last?.move !== undefined && last.before
      ? state.boxes.flatMap((owner, box) =>
          owner >= 0 && last.before.boxes[box] === -1 ? [box] : [],
        )
      : [],
  );
  const ends = (line: number) => {
    const at = dotsLineAt(n, line);
    const x1 = pad + at.col * gap;
    const y1 = pad + at.row * gap;
    return at.horizontal ? { x1, y1, x2: x1 + gap, y2: y1 } : { x1, y1, x2: x1, y2: y1 + gap };
  };
  const segment = (line: number) => {
    const e = ends(line);
    return `M${e.x1},${e.y1}L${e.x2},${e.y2}`;
  };

  // One path per kind of line: open hints, walls, each seat's lines (the newest drawn apart).
  let hints = '';
  let walls = '';
  const drawn: string[] = DOTS_COLORS.map(() => '');
  state.lines.forEach((owner, line) => {
    if (owner === -1) {
      if (open.has(line)) hints += segment(line);
    } else if (owner === DOTS_WALL) {
      walls += segment(line);
    } else if (line !== lastLine && owner >= 0) {
      drawn[owner] += segment(line);
    }
  });
  // Closed boxes (all but the newest, which pop in as views): a tint and a shape per seat.
  const tints: string[] = DOTS_COLORS.map(() => '');
  const shapes: string[] = DOTS_COLORS.map(() => '');
  state.boxes.forEach((owner, box) => {
    if (owner < 0 || fresh.has(box)) return;
    const x = pad + (box % n) * gap + stroke / 2;
    const y = pad + Math.floor(box / n) * gap + stroke / 2;
    const w = gap - stroke;
    tints[owner] += `M${x},${y}h${w}v${w}h${-w}Z`;
    shapes[owner] += shapePath(
      gamePlayerShapes[DOTS_COLORS[owner] ?? 'red'],
      x + w / 2,
      y + w / 2,
      gap * 0.42,
    );
  });
  let dots = '';
  const r = stroke * 0.85;
  for (let row = 0; row <= n; row++) {
    for (let col = 0; col <= n; col++) {
      const cx = pad + col * gap;
      const cy = pad + row * gap;
      dots += `M${cx - r},${cy}a${r},${r} 0 1,0 ${2 * r},0a${r},${r} 0 1,0 ${-2 * r},0Z`;
    }
  }

  /** The open line nearest a touch on the board, or null if the touch is between lines. */
  const lineAt = (x: number, y: number): number | null => {
    const fx = (x - pad) / gap;
    const fy = (y - pad) / gap;
    const candidates: { line: number; off: number }[] = [];
    const hr = Math.round(fy);
    const hc = Math.floor(fx);
    if (hr >= 0 && hr <= n && hc >= 0 && hc < n) {
      candidates.push({ line: hr * n + hc, off: Math.abs(fy - hr) });
    }
    const vc = Math.round(fx);
    const vr = Math.floor(fy);
    if (vc >= 0 && vc <= n && vr >= 0 && vr < n) {
      candidates.push({ line: geo.horizontal + vr * (n + 1) + vc, off: Math.abs(fx - vc) });
    }
    const best = candidates
      .filter((c) => c.off < 0.4 && open.has(c.line))
      .sort((a, b) => a.off - b.off)[0];
    return best ? best.line : null;
  };
  const pressAt = (x: number, y: number) => {
    const line = lineAt(x, y);
    if (line === null) return;
    haptic('light');
    onMove({ line });
  };
  const onBoardPress = (event: GestureResponderEvent) =>
    pressAt(event.nativeEvent.locationX, event.nativeEvent.locationY);

  const board = (
    <View style={{ width: full, height: full, borderRadius: 20, backgroundColor: colors.board }}>
      <Svg width={full} height={full} style={{ position: 'absolute' }} pointerEvents="none">
        {DOTS_COLORS.map((color, seat) =>
          tints[seat] ? (
            <Path key={`t${color}`} d={tints[seat]} fill={colors.players[color].soft} />
          ) : null,
        )}
        {DOTS_COLORS.map((color, seat) =>
          shapes[seat] ? (
            <Path key={`s${color}`} d={shapes[seat]} fill={colors.players[color].fill} />
          ) : null,
        )}
        {hints !== '' && (
          <Path
            d={hints}
            stroke={colors.dot}
            strokeOpacity={0.28}
            strokeWidth={stroke * 0.5}
            strokeDasharray={`${stroke} ${stroke}`}
            strokeLinecap="round"
            fill="none"
          />
        )}
        {walls !== '' && (
          <Path
            d={walls}
            stroke={colors.dot}
            strokeOpacity={0.6}
            strokeWidth={stroke * 0.8}
            strokeLinecap="round"
            fill="none"
          />
        )}
        {DOTS_COLORS.map((color, seat) =>
          drawn[seat] ? (
            <Path
              key={`l${color}`}
              d={drawn[seat]}
              stroke={colors.players[color].fill}
              strokeWidth={stroke}
              strokeLinecap="round"
              fill="none"
            />
          ) : null,
        )}
      </Svg>
      {[...fresh].map((box) => {
        const owner = state.boxes[box]!;
        const color = DOTS_COLORS[owner] ?? 'red';
        const look = colors.players[color];
        return (
          <Animated.View
            key={`${box}-${last?.id}`}
            pointerEvents="none"
            style={[
              {
                position: 'absolute',
                left: pad + (box % n) * gap + stroke / 2,
                top: pad + Math.floor(box / n) * gap + stroke / 2,
                width: gap - stroke,
                height: gap - stroke,
                borderRadius: Math.min(6, gap * 0.15),
                backgroundColor: look.soft,
                alignItems: 'center',
                justifyContent: 'center',
              },
              moves
                ? {
                    animationName: POP_IN,
                    animationDuration: pace.step + 120,
                    animationTimingFunction: CSS_POP,
                  }
                : {},
            ]}
          >
            <ShapeGlyph color={color} size={gap * 0.42} fill={look.fill} />
          </Animated.View>
        );
      })}
      {lastLine !== undefined &&
        state.lines[lastLine]! >= 0 &&
        (() => {
          const e = ends(lastLine);
          const horizontal = e.y1 === e.y2;
          const look = colors.players[DOTS_COLORS[state.lines[lastLine]!] ?? 'red'];
          return (
            <Animated.View
              key={`line${last?.id}`}
              pointerEvents="none"
              style={[
                {
                  position: 'absolute',
                  left: Math.min(e.x1, e.x2) - stroke / 2,
                  top: Math.min(e.y1, e.y2) - stroke / 2,
                  width: horizontal ? gap + stroke : stroke,
                  height: horizontal ? stroke : gap + stroke,
                  borderRadius: stroke / 2,
                  backgroundColor: look.fill,
                  boxShadow: `0 0 0 2px ${look.ring}`,
                },
                moves
                  ? {
                      animationName: horizontal
                        ? {
                            from: { transform: [{ scaleX: 0 }] },
                            to: { transform: [{ scaleX: 1 }] },
                          }
                        : {
                            from: { transform: [{ scaleY: 0 }] },
                            to: { transform: [{ scaleY: 1 }] },
                          },
                      animationDuration: pace.step,
                      animationTimingFunction: CSS_EASE_OUT,
                    }
                  : {},
              ]}
            />
          );
        })()}
      <Svg width={full} height={full} style={{ position: 'absolute' }} pointerEvents="none">
        <Path d={dots} fill={colors.dot} />
      </Svg>
      {zooms ? null : n <= BUTTONS_UP_TO ? (
        Array.from({ length: geo.lineCount }, (_, line) => {
          if (!open.has(line)) return null;
          const at = dotsLineAt(n, line);
          const e = ends(line);
          const reach = Math.min(44, gap * 0.8);
          return (
            <Tap
              key={line}
              accessibilityRole="button"
              accessibilityLabel={`${at.horizontal ? 'Line across' : 'Line down'}, row ${at.row + 1}, column ${at.col + 1}`}
              feedback="light"
              onPress={() => onMove({ line })}
              style={{
                position: 'absolute',
                left: at.horizontal ? e.x1 + gap * 0.18 : e.x1 - reach / 2,
                top: at.horizontal ? e.y1 - reach / 2 : e.y1 + gap * 0.18,
                width: at.horizontal ? gap * 0.64 : reach,
                height: at.horizontal ? reach : gap * 0.64,
              }}
            />
          );
        })
      ) : (
        <Pressable
          accessibilityLabel={`Board, ${n} by ${n} boxes. ${open.size > 0 ? 'Tap between two dots to draw a line.' : ''}`}
          disabled={open.size === 0}
          onPress={onBoardPress}
          style={{ position: 'absolute', left: 0, top: 0, width: full, height: full }}
        />
      )}
    </View>
  );

  const left = state.boxes.filter((owner) => owner < 0).length;
  const summary = `${left} ${left === 1 ? 'box' : 'boxes'} open`;
  if (zooms) {
    return (
      <View
        accessibilityHint={`${summary}. Pinch or use the zoom buttons to zoom, drag to move the board.`}
      >
        <ZoomBoard
          size={size}
          maxScale={Math.max(MIN_ZOOM, ZOOM_GAP / fitGap)}
          resetKey={n}
          onTap={(x, y) => {
            if (open.size > 0) pressAt(x, y);
          }}
        >
          {board}
        </ZoomBoard>
      </View>
    );
  }
  if (!scrolls) {
    return (
      <View accessibilityHint={summary} style={{ width: size, height: size }}>
        {board}
      </View>
    );
  }
  // Too many boxes to fit: a square window onto the board, scrolling both ways.
  return (
    <View
      accessibilityHint={`${summary}. Scroll to see the whole board.`}
      style={{ width: size, height: size, borderRadius: 20, overflow: 'hidden' }}
    >
      <ScrollView nestedScrollEnabled showsVerticalScrollIndicator={false}>
        <ScrollView
          horizontal
          nestedScrollEnabled
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={{ width: full, height: full }}
        >
          {board}
        </ScrollView>
      </ScrollView>
    </View>
  );
}
