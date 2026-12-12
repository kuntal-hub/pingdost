// The pass-and-play page (`/games/pass/:game`): Ludo or one of the turn games, several people at
// this computer taking turns.
import { Navigate, useParams } from 'react-router';

import { isPassGame } from '@pingdost/games';

import { LudoPass } from './ludo-pass-view';
import { TurnPass } from './turn-pass-view';

export function PassPage() {
  const { game = '' } = useParams();
  if (!isPassGame(game)) return <Navigate to="/games" replace />;
  if (game === 'ludo') return <LudoPass />;
  return <TurnPass key={game} id={game} />;
}
