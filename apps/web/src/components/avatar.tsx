import { useState } from 'react';

import { publicConfig } from '@/config';
import { cn } from '@/lib/cn';
import { useAppearance } from '@/theme';
import { avatarImageUrl } from '@pingdost/shared-types';
import { avatarColors, avatarRadius } from '@pingdost/ui-tokens';

function initials(name: string): string {
  const words = name.replace(/^@/, '').trim().split(/\s+/).filter(Boolean);
  const letters =
    words.length > 1 ? `${words[0]![0]}${words.at(-1)![0]}` : (words[0] ?? '?').slice(0, 2);
  return letters.toUpperCase();
}

/**
 * A picture, or colorful initials. A person keeps their color across schemes; the shape follows
 * the user's setting. Group pictures are inline bytes from the E2EE group info (`data:` URIs).
 * Profile pictures are signed paths on the API (ADR 0057): small sizes load the 100×100
 * thumbnail, and the browser caches each version for good (a new picture has a new path). A
 * picture the server refuses (the owner stopped showing it) falls back to the initials.
 */
export function Avatar({
  name,
  url,
  size = 40,
  online = false,
  className,
}: {
  name: string;
  url?: string | null | undefined;
  size?: number;
  /** A small "online" dot on the corner. */
  online?: boolean;
  className?: string;
}) {
  const shape = useAppearance((state) => state.prefs.avatar);
  const borderRadius = avatarRadius(shape, size);
  const colors = avatarColors(name);
  const source = url && publicConfig ? avatarImageUrl(url, publicConfig.apiUrl, size) : null;
  const [failed, setFailed] = useState<string | null>(null);
  const face =
    source && source !== failed ? (
      <img
        src={source}
        alt=""
        width={size}
        height={size}
        loading="lazy"
        decoding="async"
        referrerPolicy="no-referrer"
        onError={() => setFailed(source)}
        className={cn('shrink-0 object-cover', className)}
        style={{ width: size, height: size, borderRadius }}
      />
    ) : (
      <span
        aria-hidden
        className={cn(
          'flex shrink-0 items-center justify-center font-display font-extrabold',
          className,
        )}
        style={{
          width: size,
          height: size,
          borderRadius,
          fontSize: size * 0.38,
          color: colors.on,
          backgroundImage: `linear-gradient(135deg, ${colors.from}, ${colors.to})`,
        }}
      >
        {initials(name)}
      </span>
    );
  if (!online) return face;
  const dot = Math.max(10, Math.round(size * 0.26));
  return (
    <span className="relative inline-flex shrink-0">
      {face}
      <span
        aria-hidden
        className="absolute flex items-center justify-center"
        style={{ right: -dot * 0.15, bottom: -dot * 0.15, width: dot, height: dot }}
      >
        <span className="pd-ring absolute size-full rounded-full bg-success" />
        <span className="relative size-full rounded-full border-2 border-surface bg-success" />
      </span>
    </span>
  );
}
