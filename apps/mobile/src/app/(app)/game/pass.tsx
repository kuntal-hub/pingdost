import { useLocalSearchParams } from 'expo-router';

import { LudoPassScreen } from '@/screens/games/pass/ludo-pass-screen';
import { PassEmpty, TurnPassScreen } from '@/screens/games/pass/turn-pass-screen';
import { isPassGame } from '@pingdost/games';

export default function PassPlayRoute() {
  const { game = '' } = useLocalSearchParams<{ game: string }>();
  if (!isPassGame(game)) return <PassEmpty game="tic-tac-toe" loaded />;
  if (game === 'ludo') return <LudoPassScreen />;
  return <TurnPassScreen key={game} game={game} />;
}
