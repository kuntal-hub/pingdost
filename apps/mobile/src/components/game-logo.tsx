// A game's colorful logo (the tiles in `GAME_LOGOS`, ui-tokens): the same art as the web app.
// `memo`: the Games tab draws one per game and they never change.
import { memo, useId } from 'react';
import Svg, { Circle, ClipPath, Defs, G, LinearGradient, Path, Rect, Stop } from 'react-native-svg';

import {
  GAME_LOGO_RADIUS,
  GAME_LOGO_SHADOW,
  GAME_LOGO_SHEEN,
  GAME_LOGOS,
  type GameLogoKey,
  type GameLogoShape,
} from '@pingdost/ui-tokens';

function Shape({ shape, shadow }: { shape: GameLogoShape; shadow: boolean }) {
  const paint = {
    fill: shadow ? (shape.fill ? GAME_LOGO_SHADOW : 'none') : (shape.fill ?? 'none'),
    stroke: shadow ? (shape.stroke ? GAME_LOGO_SHADOW : undefined) : shape.stroke,
    strokeWidth: shape.strokeWidth,
    strokeLinecap: 'round' as const,
    strokeLinejoin: 'round' as const,
  };
  const move = shadow ? 'translate(0 1.5) ' : '';
  switch (shape.kind) {
    case 'rect':
      return (
        <Rect
          x={shape.x}
          y={shape.y}
          width={shape.w}
          height={shape.h}
          rx={shape.r ?? 0}
          transform={`${move}${shape.transform ?? ''}`}
          {...paint}
        />
      );
    case 'circle':
      return (
        <Circle
          cx={shape.cx}
          cy={shape.cy + (shadow ? 1.5 : 0)}
          r={shape.r}
          strokeDasharray={shape.dash}
          {...paint}
        />
      );
    case 'path':
      return <Path d={shape.d} transform={`${move}${shape.transform ?? ''}`} {...paint} />;
  }
}

export const GameLogo = memo(function GameLogo({
  logo,
  size,
}: {
  logo: GameLogoKey;
  size: number;
}) {
  const art = GAME_LOGOS[logo];
  const id = useId().replace(/[^a-zA-Z0-9]/g, '');
  return (
    <Svg width={size} height={size} viewBox="0 0 48 48" accessible={false}>
      <Defs>
        <LinearGradient id={`tile${id}`} x1="0" y1="0" x2="1" y2="1">
          <Stop offset="0" stopColor={art.tile[0]} />
          <Stop offset="1" stopColor={art.tile[1]} />
        </LinearGradient>
        <ClipPath id={`clip${id}`}>
          <Rect width={48} height={48} rx={GAME_LOGO_RADIUS} />
        </ClipPath>
      </Defs>
      <G clipPath={`url(#clip${id})`}>
        <Rect width={48} height={48} fill={`url(#tile${id})`} />
        {art.shapes.map((shape, i) => (
          <G key={i}>
            {shape.shadow && <Shape shape={shape} shadow />}
            <Shape shape={shape} shadow={false} />
          </G>
        ))}
        <Path d={GAME_LOGO_SHEEN.d} fill={GAME_LOGO_SHEEN.fill} />
      </G>
    </Svg>
  );
});
