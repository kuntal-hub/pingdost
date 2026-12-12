// Pass and play for a turn game (Tic-Tac-Toe, Connect Four, Dots and Boxes, Snakes and Ladders,
// Chess): several people share this phone and take turns. The solo board and pacing, with every
// seat played here (`passSeats`), names instead of "You", and no result kept. Leaving only
// pauses; every step is saved.
import { router, Stack } from 'expo-router';
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { useWindowDimensions, View } from 'react-native';

import { ActionSheet } from '@/components/action-sheet';
import { Button } from '@/components/button';
import { EmptyState } from '@/components/feedback';
import {
  ArrowLeftRightIcon,
  EllipsisVerticalIcon,
  FlagIcon,
  GAME_ICONS,
  InfoIcon,
  RotateCcwIcon,
  Volume2Icon,
} from '@/components/icon';
import { IconButton } from '@/components/icon-button';
import { Text } from '@/components/text';
import { releaseGameSounds } from '@/games/sounds';
import { flushGameSaves, useGames } from '@/games/store';
import { useMotion } from '@/theme/motion';
import { useTheme } from '@/theme/theme-root';
import {
  catalogEntry,
  chessInCheck,
  cryptoRandom,
  FAST_TURN_PACE,
  NORMAL_TURN_PACE,
  passName,
  passSeats,
  TurnController,
  turnPassStatus,
  turnRules,
  type AnyTurnRules,
  type ChessState,
  type PassGameId,
  type TurnCore,
  type TurnGameId,
  type TurnPassGame,
} from '@pingdost/games';

import { confirmAction } from '../confirm-quit';
import {
  ChessMoves,
  PlayersStrip,
  TurnBoard,
  turnBoardWidth,
  TurnDie,
  useTurnFeedback,
} from '../turn/turn-parts';
import { ResultPanel, RulesSheet } from '../turn/turn-solo-screen';

export function setUpPassGame(game: PassGameId): void {
  router.replace({ pathname: '/game/pass-setup', params: { game } });
}

/** No game of this kind to continue: offer to set one up. */
export function PassEmpty({ game, loaded }: { game: PassGameId; loaded: boolean }) {
  const entry = catalogEntry(game);
  return (
    <View className="flex-1 bg-background">
      <Stack.Screen options={{ title: entry.name }} />
      {loaded && (
        <EmptyState
          icon={GAME_ICONS[entry.icon]}
          title="No game in progress"
          message="Set up a game to play with people next to you."
        >
          <Button label="Set up a game" onPress={() => setUpPassGame(game)} />
        </EmptyState>
      )}
    </View>
  );
}

export function TurnPassScreen({ game: id }: { game: TurnGameId & PassGameId }) {
  const loaded = useGames((state) => state.loaded);
  const [game, setGame] = useState<TurnPassGame | null>(
    () => useGames.getState().turnPass[id] ?? null,
  );
  useEffect(() => {
    if (loaded) return;
    void useGames
      .getState()
      .load()
      .then(() => setGame(useGames.getState().turnPass[id] ?? null));
  }, [loaded, id]);

  if (!game) return <PassEmpty game={id} loaded={loaded} />;
  return (
    <TurnPassGameView
      key={game.startedAt}
      rules={turnRules(id)}
      game={game}
      onPlayAgain={() =>
        setGame(
          useGames
            .getState()
            .startTurnPass(id, game.options, (game.first + 1) % game.options.players),
        )
      }
    />
  );
}

/** The saved state of this game if it is the one in storage, else the state it started with. */
function newestState(game: TurnPassGame): TurnCore {
  const saved = useGames.getState().turnPass[game.game];
  return saved && saved.startedAt === game.startedAt ? saved.state : game.state;
}

function useTurnView(controller: TurnController<TurnCore, unknown, unknown> | null) {
  const subscribe = useCallback(
    (listener: () => void) => controller?.subscribe(listener) ?? (() => undefined),
    [controller],
  );
  return useSyncExternalStore(subscribe, () => controller?.getView() ?? null);
}

function TurnPassGameView({
  rules,
  game,
  onPlayAgain,
}: {
  rules: AnyTurnRules;
  game: TurnPassGame;
  onPlayAgain: () => void;
}) {
  const { dark } = useTheme();
  const { moves, level: motion } = useMotion();
  const pace = motion === 'full' ? NORMAL_TURN_PACE : FAST_TURN_PACE;
  const { width, height } = useWindowDimensions();
  const size = turnBoardWidth(rules, width, height);
  const [controller, setController] = useState<TurnController<TurnCore, unknown, unknown> | null>(
    null,
  );
  const [menu, setMenu] = useState(false);
  const [rulesOpen, setRulesOpen] = useState(false);
  const [resultSeen, setResultSeen] = useState(false);
  const sounds = useGames((state) => state.sounds);
  const latest = useRef(newestState(game));
  const name = catalogEntry(rules.id).name;

  // Created in an effect so a discarded render never saves; it starts from the newest saved
  // state (Fast Refresh runs this again).
  useEffect(() => {
    const created = new TurnController<TurnCore, unknown, unknown>({
      rules,
      state: latest.current,
      seats: passSeats(game.options.players),
      level: 'medium',
      random: cryptoRandom(),
      pace: motion === 'full' ? NORMAL_TURN_PACE : FAST_TURN_PACE,
      onState: (state) => {
        latest.current = state;
        useGames.getState().saveTurnPassState(rules.id, game.startedAt, state);
      },
    });
    setController(created);
    return () => created.dispose();
    // The controller lives as long as this game; the pace is updated below.
  }, [game, rules]);
  useEffect(() => controller?.setPace(pace), [controller, pace]);
  useEffect(
    () => () => {
      releaseGameSounds();
      flushGameSaves();
    },
    [],
  );

  const view = useTurnView(controller);
  useTurnFeedback(rules, view, pace, moves, true);
  if (!view || !controller) return <View className="flex-1 bg-background" />;
  const seatName = (seat: number) => passName(game.options.names, seat);
  const over = view.waiting === 'over';
  const chess = rules.id === 'chess';
  const current = view.state.current;
  const newGame = () => setUpPassGame(game.game as PassGameId);

  return (
    <View className="flex-1 bg-background">
      <Stack.Screen
        options={{
          title: name,
          headerRight: () => (
            <IconButton
              icon={EllipsisVerticalIcon}
              label="Game menu"
              onPress={() => setMenu(true)}
            />
          ),
        }}
      />
      <View className="flex-1 items-center justify-center gap-3 px-3 pb-4">
        <PlayersStrip
          rules={rules}
          state={view.state}
          names={seatName}
          over={over}
          timeLeft={null}
        />
        <TurnBoard
          rules={rules}
          state={view.state}
          you={view.you}
          legal={view.legal}
          last={view.last}
          onMove={(move) => controller.move(move)}
          size={size}
          dark={dark}
          moves={moves}
          pace={pace}
          names={seatName}
        />
        <TurnDie
          rules={rules}
          state={view.state}
          waiting={view.waiting}
          last={view.last}
          moves={moves}
          pace={pace}
          onRoll={() => controller.roll()}
        />
        <Text
          accessibilityLiveRegion="polite"
          className="min-h-[24px] text-center text-base font-bold text-foreground"
        >
          {turnPassStatus(rules, view, seatName)}
          {chess && !over && chessInCheck(view.state as ChessState) ? ' · Check' : ''}
        </Text>
        {chess && <ChessMoves state={view.state as ChessState} />}
      </View>

      {over && !resultSeen && (
        <ResultPanel rules={rules} state={view.state} you={-1} names={seatName}>
          <Button label="Play again" icon={RotateCcwIcon} onPress={onPlayAgain} />
          <Button
            label="New game"
            icon={ArrowLeftRightIcon}
            variant="secondary"
            onPress={newGame}
          />
          <Button label="See the board" variant="ghost" onPress={() => setResultSeen(true)} />
        </ResultPanel>
      )}

      <ActionSheet
        visible={menu}
        onClose={() => setMenu(false)}
        actions={[
          {
            label: 'New game',
            detail: 'Change the players, names or rules',
            icon: RotateCcwIcon,
            onPress: newGame,
          },
          { label: 'Rules', icon: InfoIcon, onPress: () => setRulesOpen(true) },
          {
            label: sounds ? 'Turn game sounds off' : 'Turn game sounds on',
            icon: Volume2Icon,
            onPress: () => useGames.getState().setSounds(!sounds),
          },
          ...(chess && !over
            ? [
                {
                  label: `Resign for ${seatName(current)}`,
                  detail: `${seatName(1 - current)} wins this game`,
                  icon: FlagIcon,
                  destructive: true,
                  onPress: () =>
                    confirmAction(
                      'Resign?',
                      `${seatName(current)} resigns, and ${seatName(1 - current)} wins.`,
                      'Resign',
                      () => controller.resign(),
                    ),
                },
              ]
            : []),
        ]}
      />
      <RulesSheet
        rules={rules}
        settings={game.options.settings}
        visible={rulesOpen}
        onClose={() => setRulesOpen(false)}
      />
    </View>
  );
}
