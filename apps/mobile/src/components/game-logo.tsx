// A game's colorful logo (the tiles in `GAME_LOGOS`, ui-tokens): the same art as the web app.
//
// Drawn by the image loader from the logo's SVG text (`gameLogoSvg`), not by react-native-svg:
// react-native-svg paints each drawing into a new bitmap on the UI thread every time its view is
// shown again, and a logo is some twenty shapes, so the Games tab took a 270 ms frame on every
// visit (CHANGES 2026-12-12). The loader reads the SVG on a background thread and keeps the
// result in memory, so a logo seen once comes back at once.
import { Image } from 'expo-image';
import { memo } from 'react';

import { encodeUtf8, toBase64 } from '@/utils/bytes';
import { gameLogoSvg, type GameLogoKey } from '@pingdost/ui-tokens';

const sources = new Map<GameLogoKey, { uri: string }>();

/** The logo as a data URI, built once per logo (the loader accepts only base64 data URIs). */
function sourceOf(logo: GameLogoKey): { uri: string } {
  let source = sources.get(logo);
  if (!source) {
    source = { uri: `data:image/svg+xml;base64,${toBase64(encodeUtf8(gameLogoSvg(logo)))}` };
    sources.set(logo, source);
  }
  return source;
}

export const GameLogo = memo(function GameLogo({
  logo,
  size,
}: {
  logo: GameLogoKey;
  size: number;
}) {
  return (
    <Image
      source={sourceOf(logo)}
      style={{ width: size, height: size }}
      contentFit="contain"
      cachePolicy="memory"
      accessible={false}
      accessibilityIgnoresInvertColors
    />
  );
});
