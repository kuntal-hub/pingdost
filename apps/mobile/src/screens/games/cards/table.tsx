// The card table on the phone (CHANGES 2026-11-22): a cloth table in perspective with a wooden
// rail (its front edge shows, and it casts a shadow), and a name plate for every player round
// it. The shapes come from `tableArt` / `tableSpots` in @pingdost/games, so the web draws the
// same table.
import { memo, type ReactNode } from 'react';
import { View } from 'react-native';
import Svg, { Defs, Ellipse, LinearGradient, Path, RadialGradient, Stop } from 'react-native-svg';

import { Text } from '@/components/text';
import { tableArt, type SeatColor, type TablePoint } from '@pingdost/games';
import { gameBoardColors } from '@pingdost/ui-tokens';

import { Glow } from './motion';
import { ShapeGlyph } from '../shape';

export const FeltTable = memo(function FeltTable({
  width,
  height,
  dark,
}: {
  width: number;
  height: number;
  dark: boolean;
}) {
  const { felt } = gameBoardColors(dark);
  const art = tableArt(width, height);
  return (
    <Svg
      width={width}
      height={height}
      style={{ position: 'absolute', left: 0, top: 0 }}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
    >
      <Defs>
        <LinearGradient id="pd-rail" x1="0" y1="0" x2="0" y2="1">
          <Stop offset="0" stopColor={felt.railLight} />
          <Stop offset="0.55" stopColor={felt.rail} />
          <Stop offset="1" stopColor={felt.railDark} />
        </LinearGradient>
        <RadialGradient id="pd-cloth" cx="50%" cy="42%" rx="62%" ry="70%">
          <Stop offset="0" stopColor={felt.clothLight} />
          <Stop offset="0.6" stopColor={felt.cloth} />
          <Stop offset="1" stopColor={felt.clothDark} />
        </RadialGradient>
      </Defs>
      <Ellipse {...art.shadow} fill={felt.shadow} />
      <Path d={art.edge} fill={felt.railDark} />
      <Path d={art.rail} fill="url(#pd-rail)" />
      <Path d={art.felt} fill="url(#pd-cloth)" />
      <Path d={art.line} fill="none" stroke={felt.line} strokeWidth={1.5} />
    </Svg>
  );
});

/** Where a fraction of the table's box is in pixels. */
export function at(p: TablePoint, width: number, height: number) {
  return { x: p.x * width, y: p.y * height };
}

/** A name plate: the player's color and shape, name and a line (cards, score, chips). */
export function SeatPlate({
  name,
  detail,
  color,
  active,
  gone = false,
  timeLeft = null,
  moves,
  dark,
  width,
  badge,
}: {
  name: string;
  detail: string | null;
  color: SeatColor;
  active: boolean;
  /** Left the game, or out of it. */
  gone?: boolean;
  timeLeft?: number | null;
  moves: boolean;
  dark: boolean;
  width: number;
  /** Something on the plate's corner (the dealer's button). */
  badge?: ReactNode;
}) {
  const { felt, players } = gameBoardColors(dark);
  const look = players[color];
  return (
    <View
      accessibilityLabel={`${name}${detail ? `, ${detail}` : ''}${active ? ', playing now' : ''}`}
      style={{
        width,
        flexDirection: 'row',
        alignItems: 'center',
        gap: 6,
        paddingHorizontal: 6,
        paddingVertical: 4,
        borderRadius: 14,
        backgroundColor: felt.seat,
        borderWidth: 1.5,
        borderColor: active ? felt.glow : 'transparent',
        opacity: gone ? 0.5 : 1,
        boxShadow: `0 2px 6px ${felt.shadow}`,
      }}
    >
      {active && <Glow run={moves} color={felt.glow} radius={14} />}
      <View
        style={{
          width: 24,
          height: 24,
          borderRadius: 12,
          backgroundColor: look.fill,
          borderWidth: 2,
          borderColor: look.ring,
          alignItems: 'center',
          justifyContent: 'center',
        }}
      >
        <ShapeGlyph color={color} size={12} fill={look.on} />
      </View>
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text numberOfLines={1} style={{ color: felt.ink }} className="text-xs font-bold">
          {name}
        </Text>
        {detail !== null && (
          <Text numberOfLines={1} style={{ color: felt.ink, opacity: 0.85, fontSize: 10.5 }}>
            {detail}
          </Text>
        )}
        {active && timeLeft !== null && (
          <View
            style={{
              marginTop: 2,
              height: 3,
              borderRadius: 2,
              overflow: 'hidden',
              backgroundColor: felt.line,
            }}
          >
            <View
              style={{
                width: `${Math.round(timeLeft * 100)}%`,
                height: '100%',
                backgroundColor: felt.glow,
              }}
            />
          </View>
        )}
      </View>
      {badge}
    </View>
  );
}

/** The dealer's button: a round gold chip with a D. */
export function DealerChip({ dark, size = 18 }: { dark: boolean; size?: number }) {
  const { felt } = gameBoardColors(dark);
  return (
    <View
      accessibilityLabel="Dealer"
      style={{
        width: size,
        height: size,
        borderRadius: size / 2,
        backgroundColor: felt.chip,
        alignItems: 'center',
        justifyContent: 'center',
        boxShadow: `0 1px 2px ${felt.shadow}`,
      }}
    >
      <Text style={{ color: felt.seat, fontSize: size * 0.58, fontWeight: '800' }}>D</Text>
    </View>
  );
}

/** Keeps a box of `w` × `h` centred on (x, y) inside the table. */
export function clampBox(
  x: number,
  y: number,
  w: number,
  h: number,
  width: number,
  height: number,
) {
  return {
    left: Math.min(Math.max(4, x - w / 2), width - w - 4),
    top: Math.min(Math.max(4, y - h / 2), height - h - 4),
  };
}
