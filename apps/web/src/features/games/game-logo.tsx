// A game's colorful logo (the tiles in `GAME_LOGOS`, ui-tokens): the same art as the phone app.
import { memo, useId } from 'react';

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
        <rect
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
        <circle
          cx={shape.cx}
          cy={shape.cy + (shadow ? 1.5 : 0)}
          r={shape.r}
          strokeDasharray={shape.dash}
          {...paint}
        />
      );
    case 'path':
      return <path d={shape.d} transform={`${move}${shape.transform ?? ''}`} {...paint} />;
  }
}

export const GameLogo = memo(function GameLogo({
  logo,
  size,
  className,
}: {
  logo: GameLogoKey;
  size: number;
  className?: string;
}) {
  const art = GAME_LOGOS[logo];
  const id = useId().replace(/[^a-zA-Z0-9]/g, '');
  return (
    <svg
      aria-hidden
      width={size}
      height={size}
      viewBox="0 0 48 48"
      className={className ?? 'shrink-0'}
    >
      <defs>
        <linearGradient id={`tile${id}`} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor={art.tile[0]} />
          <stop offset="1" stopColor={art.tile[1]} />
        </linearGradient>
        <clipPath id={`clip${id}`}>
          <rect width={48} height={48} rx={GAME_LOGO_RADIUS} />
        </clipPath>
      </defs>
      <g clipPath={`url(#clip${id})`}>
        <rect width={48} height={48} fill={`url(#tile${id})`} />
        {art.shapes.map((shape, i) => (
          <g key={i}>
            {shape.shadow && <Shape shape={shape} shadow />}
            <Shape shape={shape} shadow={false} />
          </g>
        ))}
        <path d={GAME_LOGO_SHEEN.d} fill={GAME_LOGO_SHEEN.fill} />
      </g>
    </svg>
  );
});
