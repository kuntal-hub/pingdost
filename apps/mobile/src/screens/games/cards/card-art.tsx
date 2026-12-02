// Playing cards in 3D on the phone (CHANGES 2026-11-22): every card stands on its side (a strip
// of its edge shows under it), casts a shadow on the table and catches light across its top.
// French-suited faces (Call Bridge, Poker) draw suits as shapes, never font glyphs (they fall back
// to emoji on some phones); the back is PingDost's own design. Last Card's faces use `CardShell`.
import { memo, type ReactNode } from 'react';
import { View } from 'react-native';
import Svg, { G, Path } from 'react-native-svg';

import { Text } from '@/components/text';
import { isRedSuit, rankLabel, SUIT_BOX, SUIT_PATHS, suitOf } from '@pingdost/games';
import { gameBoardColors } from '@pingdost/ui-tokens';

/** Height over width of a playing card. */
export const CARD_RATIO = 1.42;

/** The body every card shares: its side under it, a shadow, light across the top. */
export function CardShell({
  width,
  height,
  fill,
  border,
  borderWidth = 1,
  lift = 0,
  dim = false,
  dark,
  children,
}: {
  width: number;
  height: number;
  fill: string;
  border: string;
  borderWidth?: number;
  /** How far the card is raised off the table (its shadow grows). */
  lift?: number;
  dim?: boolean;
  dark: boolean;
  children?: ReactNode;
}) {
  const { cards } = gameBoardColors(dark);
  const radius = width * 0.12;
  const side = Math.max(1.5, width * 0.035);
  return (
    <View
      style={{
        width,
        height,
        borderRadius: radius,
        backgroundColor: cards.side,
        opacity: dim ? 0.55 : 1,
        boxShadow: `0 ${2 + lift}px ${3 + lift * 2}px ${cards.shadow}`,
      }}
    >
      <View
        style={{
          position: 'absolute',
          left: 0,
          right: 0,
          top: 0,
          bottom: side,
          borderRadius: radius,
          backgroundColor: fill,
          borderWidth,
          borderColor: border,
          overflow: 'hidden',
          backgroundImage: `linear-gradient(170deg, ${cards.gloss} 0%, transparent 38%)`,
        }}
      >
        {children}
      </View>
    </View>
  );
}

/** A suit drawn as a shape (for labels on the table too). */
export function SuitShape({ suit, size, color }: { suit: number; size: number; color: string }) {
  return (
    <Svg width={size} height={size} viewBox={`0 0 ${SUIT_BOX} ${SUIT_BOX}`}>
      <Path d={SUIT_PATHS[suit]} fill={color} />
    </Svg>
  );
}

/** The back: the same for every card, a framed diamond on a lit navy ground. */
export const CardBack = memo(function CardBack({
  width,
  dark,
  lift = 0,
}: {
  width: number;
  dark: boolean;
  lift?: number;
}) {
  const { cards } = gameBoardColors(dark);
  const height = Math.round(width * CARD_RATIO);
  const inset = width * 0.09;
  const diamond = width * 0.36;
  return (
    <CardShell
      width={width}
      height={height}
      fill={cards.back}
      border={cards.edge}
      borderWidth={Math.max(1.5, width * 0.04)}
      lift={lift}
      dark={dark}
    >
      <View
        style={{
          position: 'absolute',
          left: inset,
          right: inset,
          top: inset,
          bottom: inset,
          borderRadius: width * 0.07,
          borderWidth: Math.max(1, width * 0.025),
          borderColor: cards.pattern,
          alignItems: 'center',
          justifyContent: 'center',
          backgroundImage: `radial-gradient(circle at 50% 40%, ${cards.backLight} 0%, ${cards.back} 75%)`,
        }}
      >
        <View
          style={{
            width: diamond,
            height: diamond,
            borderWidth: Math.max(1, width * 0.03),
            borderColor: cards.pattern,
            transform: [{ rotate: '45deg' }],
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          <View
            style={{
              width: diamond * 0.45,
              height: diamond * 0.45,
              backgroundColor: cards.pattern,
            }}
          />
        </View>
      </View>
    </CardShell>
  );
});

/** A French-suited card (null or −1: its back). `glow` outlines the card that takes the trick. */
export const PlayingCard = memo(function PlayingCard({
  card,
  width,
  dark,
  dim = false,
  glow = false,
  lift = 0,
}: {
  card: number | null;
  width: number;
  dark: boolean;
  dim?: boolean;
  glow?: boolean;
  lift?: number;
}) {
  const { cards } = gameBoardColors(dark);
  if (card === null || card < 0) return <CardBack width={width} dark={dark} lift={lift} />;
  const height = Math.round(width * CARD_RATIO);
  const suit = suitOf(card);
  const ink = isRedSuit(suit) ? cards.red : cards.black;
  const small = (width * 0.2) / SUIT_BOX;
  const big = (width * 0.48) / SUIT_BOX;
  return (
    <CardShell
      width={width}
      height={height}
      fill={cards.face}
      border={glow ? cards.win : cards.pattern}
      borderWidth={glow ? Math.max(2, width * 0.05) : 1}
      lift={lift}
      dim={dim}
      dark={dark}
    >
      <Text
        style={{
          position: 'absolute',
          left: width * 0.07,
          top: width * 0.03,
          color: ink,
          fontSize: width * 0.27,
          fontWeight: '800',
          lineHeight: width * 0.31,
        }}
      >
        {rankLabel(card)}
      </Text>
      {/* One drawing per card for both suit marks (each SVG costs a few ms in dev builds). */}
      <Svg width={width} height={height} style={{ position: 'absolute', left: 0, top: 0 }}>
        <G transform={`translate(${width * 0.08} ${width * 0.33}) scale(${small})`}>
          <Path d={SUIT_PATHS[suit]} fill={ink} />
        </G>
        <G transform={`translate(${width * 0.44} ${height - width * 0.6}) scale(${big})`}>
          <Path d={SUIT_PATHS[suit]} fill={ink} />
        </G>
      </Svg>
    </CardShell>
  );
});

/** A small stack of backs: a player's hand seen from across the table, with its count. */
export function BacksFan({
  count,
  width,
  dark,
  vertical = false,
  max = 7,
}: {
  count: number;
  width: number;
  dark: boolean;
  /** Lay the fan down the table's side (players on the left and right). */
  vertical?: boolean;
  max?: number;
}) {
  const shown = Math.min(count, max);
  const step = width * 0.22;
  const height = Math.round(width * CARD_RATIO);
  if (shown === 0) return null;
  return (
    <View
      style={{
        width: vertical ? width : width + step * (shown - 1),
        height: vertical ? height + step * (shown - 1) : height,
      }}
    >
      {Array.from({ length: shown }, (_, i) => (
        <View
          key={i}
          style={{
            position: 'absolute',
            left: vertical ? 0 : i * step,
            top: vertical ? i * step : 0,
            transform: [{ rotate: `${(i - (shown - 1) / 2) * (vertical ? -4 : 4)}deg` }],
          }}
        >
          <CardBack width={width} dark={dark} />
        </View>
      ))}
    </View>
  );
}
