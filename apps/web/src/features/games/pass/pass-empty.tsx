// What the pass-and-play pages show when no game of that kind is saved, and where setup lives.
import { Link } from 'react-router';

import { Button } from '@/components/ui/button';
import { EmptyState } from '@/components/ui/controls';
import { catalogEntry, type PassGameId } from '@pingdost/games';

import { GAME_ICONS } from '../game-icons';

export function passSetupPath(game: PassGameId): string {
  return `/games/pass/${game}/setup`;
}

export function passPlayPath(game: PassGameId): string {
  return `/games/pass/${game}`;
}

export function PassEmpty({ game }: { game: PassGameId }) {
  const Glyph = GAME_ICONS[catalogEntry(game).icon];
  return (
    <div className="mx-auto max-w-2xl p-6">
      <EmptyState icon={Glyph} title="No game in progress">
        <p className="text-muted">Set up a game to play with people next to you.</p>
        <Button asChild>
          <Link to={passSetupPath(game)} replace>
            Set up a game
          </Link>
        </Button>
      </EmptyState>
    </div>
  );
}
