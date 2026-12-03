// The 3D chess set on the phone (CHANGES 2026-12-02): turned pieces lit from the upper left, the
// shadows they cast, and the wooden board (frame, front edge, grain, lacquer, coordinates), drawn
// by react-native-svg from `chess/drawing.ts`. The web draws the same shapes.
import { memo } from 'react';
import { View } from 'react-native';
import Svg, {
  Defs,
  Ellipse,
  G,
  LinearGradient,
  Path,
  RadialGradient,
  Rect,
  Stop,
} from 'react-native-svg';

import { Text } from '@/components/text';
import {
  CHESS_BOARD,
  CHESS_DARK_SQUARES,
  CHESS_GRAIN,
  PIECE_BOX,
  PIECE_EDGE_WIDTH,
  PIECE_FIT,
  PIECE_LINE_WIDTH,
  PIECE_SHADOW,
  PIECE_SHAPES,
  type PieceShape,
} from '@pingdost/games';
import type { ChessColors, ChessPieceLook } from '@pingdost/ui-tokens';

/** A piece's box on a square `cell` px wide (relative to the square's top left). */
export function pieceFit(cell: number) {
  return { left: PIECE_FIT.left * cell, top: PIECE_FIT.top * cell, size: PIECE_FIT.size * cell };
}

const sideOf = (piece: number) => (piece > 0 ? 'w' : 'b');

/** The gradients the pieces of one or both sides use, once per Svg. */
function PieceDefs({ colors, sides }: { colors: ChessColors; sides: readonly ('w' | 'b')[] }) {
  return (
    <Defs>
      {sides.map((side) => {
        const look = side === 'w' ? colors.white : colors.black;
        return [
          <LinearGradient key={`t${side}`} id={`pd-chess-t${side}`} x1="0" y1="0" x2="1" y2="0">
            <Stop offset="0" stopColor={look.fill} />
            <Stop offset="0.3" stopColor={look.light} />
            <Stop offset="0.62" stopColor={look.fill} />
            <Stop offset="1" stopColor={look.dark} />
          </LinearGradient>,
          <RadialGradient key={`b${side}`} id={`pd-chess-b${side}`} cx="38%" cy="32%" r="70%">
            <Stop offset="0" stopColor={look.light} />
            <Stop offset="0.55" stopColor={look.fill} />
            <Stop offset="1" stopColor={look.dark} />
          </RadialGradient>,
        ];
      })}
    </Defs>
  );
}

function ShapePath({
  shape,
  look,
  side,
}: {
  shape: PieceShape;
  look: ChessPieceLook;
  side: string;
}) {
  switch (shape.kind) {
    case 'body':
    case 'ball':
      return (
        <Path
          d={shape.d}
          fill={`url(#pd-chess-${shape.kind === 'body' ? 't' : 'b'}${side})`}
          stroke={look.edge}
          strokeWidth={PIECE_EDGE_WIDTH}
          strokeLinejoin="round"
        />
      );
    case 'top':
    case 'hollow':
      return (
        <Path
          d={shape.d}
          fill={shape.kind === 'top' ? look.top : look.dark}
          stroke={look.edge}
          strokeWidth={PIECE_EDGE_WIDTH * 0.7}
        />
      );
    case 'line':
      return (
        <Path
          d={shape.d}
          fill="none"
          stroke={look.detail}
          strokeWidth={PIECE_LINE_WIDTH}
          strokeLinecap="round"
        />
      );
    case 'dot':
      return <Path d={shape.d} fill={look.detail} />;
  }
}

/** One piece's shapes in its 100 × 100 box (inside an Svg that has `PieceDefs`). */
function PieceShapes({
  piece,
  colors,
  transform,
}: {
  piece: number;
  colors: ChessColors;
  transform?: string;
}) {
  const look = piece > 0 ? colors.white : colors.black;
  const side = sideOf(piece);
  return (
    <G transform={transform}>
      {PIECE_SHAPES[Math.abs(piece)]!.map((shape, i) => (
        <ShapePath key={i} shape={shape} look={look} side={side} />
      ))}
    </G>
  );
}

/** One piece, `size` px square. Static: its parent moves it. */
export const PieceArt = memo(function PieceArt({
  piece,
  size,
  colors,
}: {
  piece: number;
  size: number;
  colors: ChessColors;
}) {
  return (
    <Svg width={size} height={size} viewBox={`0 0 ${PIECE_BOX} ${PIECE_BOX}`}>
      <PieceDefs colors={colors} sides={[sideOf(piece)]} />
      <PieceShapes piece={piece} colors={colors} />
    </Svg>
  );
});

/** A row of small pieces in one Svg (the pieces a player has taken). */
export const PieceRow = memo(function PieceRow({
  pieces,
  size: largest,
  maxWidth = Infinity,
  colors,
}: {
  pieces: readonly number[];
  size: number;
  /** A long row draws its pieces smaller to stay within this. */
  maxWidth?: number;
  colors: ChessColors;
}) {
  // Like pieces overlap; a new kind starts a little further on.
  let x = 0;
  const spots = pieces.map((piece, i) => {
    if (i > 0) x += piece === pieces[i - 1] ? 0.42 : 0.78;
    return { piece, x };
  });
  const size = Math.min(largest, maxWidth / (x + 1));
  const width = (x + 1) * size;
  return (
    <Svg width={width} height={size} viewBox={`0 0 ${(x + 1) * PIECE_BOX} ${PIECE_BOX}`}>
      <PieceDefs colors={colors} sides={[...new Set(pieces.map(sideOf))]} />
      {spots.map((spot, i) => (
        <PieceShapes
          key={i}
          piece={spot.piece}
          colors={colors}
          transform={`translate(${spot.x * PIECE_BOX} 0)`}
        />
      ))}
    </Svg>
  );
});

/** The soft shadow under one piece, for a piece that moves on its own. */
export const ShadowArt = memo(function ShadowArt({
  size,
  colors,
}: {
  size: number;
  colors: ChessColors;
}) {
  return (
    <Svg width={size} height={size} viewBox={`0 0 ${PIECE_BOX} ${PIECE_BOX}`}>
      <Defs>
        <RadialGradient id="pd-chess-shadow">
          <Stop offset="0" stopColor={colors.shadow} />
          <Stop offset="1" stopColor={colors.shadow} stopOpacity={0} />
        </RadialGradient>
      </Defs>
      <Ellipse
        cx={PIECE_SHADOW.cx}
        cy={PIECE_SHADOW.cy}
        rx={PIECE_SHADOW.rx}
        ry={PIECE_SHADOW.ry}
        fill="url(#pd-chess-shadow)"
      />
    </Svg>
  );
});

/** The shadows of every piece that stands still, in one Svg over the 8 × 8 squares. */
export const ShadowLayer = memo(function ShadowLayer({
  spots,
  area,
  colors,
}: {
  /** Screen columns and rows, as "col,row;col,row". */
  spots: string;
  area: number;
  colors: ChessColors;
}) {
  const scale = PIECE_FIT.size;
  return (
    <Svg
      pointerEvents="none"
      width={area}
      height={area}
      viewBox="0 0 800 800"
      style={{ position: 'absolute', left: 0, top: 0 }}
    >
      <Defs>
        <RadialGradient id="pd-chess-shadow">
          <Stop offset="0" stopColor={colors.shadow} />
          <Stop offset="1" stopColor={colors.shadow} stopOpacity={0} />
        </RadialGradient>
      </Defs>
      {spots
        .split(';')
        .filter(Boolean)
        .map((spot) => {
          const [col, row] = spot.split(',').map(Number) as [number, number];
          return (
            <Ellipse
              key={spot}
              cx={col * 100 + (PIECE_FIT.left + (PIECE_SHADOW.cx / PIECE_BOX) * scale) * 100}
              cy={row * 100 + (PIECE_FIT.top + (PIECE_SHADOW.cy / PIECE_BOX) * scale) * 100}
              rx={PIECE_SHADOW.rx * scale}
              ry={PIECE_SHADOW.ry * scale}
              fill="url(#pd-chess-shadow)"
            />
          );
        })}
    </Svg>
  );
});

const B = CHESS_BOARD;

/**
 * The wooden board: its shadow, the front edge that gives it thickness, the frame (lit at the
 * top), a bevel, the squares with their grain and lacquer, and the coordinates on the frame.
 */
export const BoardSurface = memo(function BoardSurface({
  width,
  whiteBottom,
  colors,
}: {
  width: number;
  whiteBottom: boolean;
  colors: ChessColors;
}) {
  const unit = width / B.width;
  const height = B.height * unit;
  const font = 21 * unit;
  const files = whiteBottom ? 'abcdefgh' : 'hgfedcba';
  return (
    <View
      pointerEvents="none"
      style={{
        position: 'absolute',
        left: 0,
        top: 0,
        width,
        height,
        borderRadius: B.radius * unit,
        boxShadow: `0 ${Math.round(8 * unit + 4)}px ${Math.round(14 * unit + 8)}px rgba(0, 0, 0, 0.35)`,
      }}
    >
      <Svg width={width} height={height} viewBox={`0 0 ${B.width} ${B.height}`}>
        <Defs>
          <LinearGradient id="pd-chess-frame" x1="0" y1="0" x2="0" y2="1">
            <Stop offset="0" stopColor={colors.frameLight} />
            <Stop offset="0.5" stopColor={colors.frame} />
            <Stop offset="1" stopColor={colors.frameDark} />
          </LinearGradient>
          <LinearGradient id="pd-chess-bevel" x1="0" y1="0" x2="0" y2="1">
            <Stop offset="0" stopColor="#FFFFFF" stopOpacity={0.35} />
            <Stop offset="0.5" stopColor="#FFFFFF" stopOpacity={0} />
            <Stop offset="1" stopColor="#000000" stopOpacity={0.35} />
          </LinearGradient>
          <LinearGradient id="pd-chess-sheen" x1="0" y1="0" x2="1" y2="1">
            <Stop offset="0" stopColor={colors.sheen} />
            <Stop offset="0.45" stopColor="#FFFFFF" stopOpacity={0} />
            <Stop offset="1" stopColor="#000000" stopOpacity={0.12} />
          </LinearGradient>
        </Defs>
        <Rect
          x={0}
          y={B.frame}
          width={B.width}
          height={B.height - B.frame}
          rx={B.radius}
          fill={colors.frameEdge}
        />
        <Rect
          x={0}
          y={0}
          width={B.width}
          height={B.width}
          rx={B.radius}
          fill="url(#pd-chess-frame)"
        />
        <Rect
          x={1.5}
          y={1.5}
          width={B.width - 3}
          height={B.width - 3}
          rx={B.radius - 1.5}
          fill="none"
          stroke="url(#pd-chess-bevel)"
          strokeWidth={3}
        />
        <Rect
          x={B.frame - 5}
          y={B.frame - 5}
          width={810}
          height={810}
          rx={3}
          fill={colors.frameDark}
        />
        <G transform={`translate(${B.frame} ${B.frame})`}>
          <Rect width={800} height={800} fill={colors.light} />
          <Path d={CHESS_DARK_SQUARES} fill={colors.dark} />
          <Path d={CHESS_GRAIN.light} fill="none" stroke={colors.grain} strokeWidth={1.6} />
          <Path d={CHESS_GRAIN.dark} fill="none" stroke={colors.grain} strokeWidth={1.6} />
          <Rect width={800} height={800} fill="url(#pd-chess-sheen)" />
          <Rect
            x={-2}
            y={-2}
            width={804}
            height={804}
            fill="none"
            stroke={colors.inlay}
            strokeWidth={2}
          />
        </G>
      </Svg>
      {Array.from({ length: 8 }, (_, i) => (
        <View key={i} style={{ position: 'absolute', left: 0, top: 0 }}>
          <Text
            allowFontScaling={false}
            className="font-bold"
            style={{
              position: 'absolute',
              left: 0,
              width: B.frame * unit,
              top: (B.frame + i * 100 + 50) * unit - font * 0.7,
              fontSize: font,
              lineHeight: font * 1.4,
              textAlign: 'center',
              color: colors.coord,
            }}
          >
            {whiteBottom ? 8 - i : i + 1}
          </Text>
          <Text
            allowFontScaling={false}
            className="font-bold"
            style={{
              position: 'absolute',
              left: (B.frame + i * 100) * unit,
              width: 100 * unit,
              top: (B.frame + 800 + B.frame / 2) * unit - font * 0.7,
              fontSize: font,
              lineHeight: font * 1.4,
              textAlign: 'center',
              color: colors.coord,
            }}
          >
            {files[i]}
          </Text>
        </View>
      ))}
    </View>
  );
});
