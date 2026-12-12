import { Stack, useLocalSearchParams } from 'expo-router';

import { PassSetupScreen } from '@/screens/games/pass/pass-setup';
import { catalogEntry, isPassGame } from '@pingdost/games';

export default function PassSetupRoute() {
  const { game = '' } = useLocalSearchParams<{ game: string }>();
  const id = isPassGame(game) ? game : 'tic-tac-toe';
  return (
    <>
      <Stack.Screen options={{ title: `${catalogEntry(id).name}: pass and play` }} />
      <PassSetupScreen key={id} game={id} />
    </>
  );
}
