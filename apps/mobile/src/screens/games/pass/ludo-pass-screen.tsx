// Ludo in pass and play: 2–4 people share this phone. The solo board, panels and pacing, with
// every seat played here, each panel showing the player's name, and no result kept. Player 1's
// corner is bottom left; leaving only pauses and every roll and move is saved.
import { router, Stack } from 'expo-router';
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { useWindowDimensions, View } from 'react-native';

import { ActionSheet } from '@/components/action-sheet';
import { Button } from '@/components/button';
import {
  ArrowLeftRightIcon,
  EllipsisVerticalIcon,
  Icon,
  InfoIcon,
  RotateCcwIcon,
  TrophyIcon,
  Volume2Icon,
} from '@/components/icon';
import { IconButton } from '@/components/icon-button';
import { Text } from '@/components/text';
import { releaseGameSounds } from '@/games/sounds';
import { flushGameSaves, useGames } from '@/games/store';
import { useMotion } from '@/theme/motion';
import { useTheme } from '@/theme/theme-root';
import {
  cornerOf,
  cryptoRandom,
  FAST_PACE,
  LudoController,
  ludoPassName,
  ludoPassStatus,
  ludoRollNote,
  ludoRules,
  NORMAL_PACE,
  ordinal,
  passSeats,
  rotationFor,
  standings,
  type LudoPassGame,
  type LudoView,
} from '@pingdost/games';

import { PassEmpty, setUpPassGame } from './turn-pass-screen';
import { LudoBoard } from '../ludo/board';
import { useEventHaptics, useGameSounds, useLastDice } from '../ludo/ludo-screen';
import { PlayerPanel } from '../ludo/panels';
import { LudoPieces, YardGlow } from '../ludo/pieces';

export function LudoPassScreen() {
  const loaded = useGames((state) => state.loaded);
  // The game this screen plays: read once, then replaced only by "Play again".
  const [game, setGame] = useState<LudoPassGame | null>(() => useGames.getState().ludoPass);
  useEffect(() => {
    if (loaded) return;
    void useGames
      .getState()
      .load()
      .then(() => setGame(useGames.getState().ludoPass));
  }, [loaded]);

  if (!game) return <PassEmpty game="ludo" loaded={loaded} />;
  return (
    <LudoPassGameView
      key={game.startedAt}
      game={game}
      onPlayAgain={() =>
        setGame(
          useGames.getState().startLudoPass(game.options, (game.first + 1) % game.options.players),
        )
      }
    />
  );
}

/** The saved state of this game if it is the one in storage, else the state it started with. */
function newestState(game: LudoPassGame): LudoPassGame['state'] {
  const saved = useGames.getState().ludoPass;
  return saved && saved.startedAt === game.startedAt ? saved.state : game.state;
}

function useLudoView(controller: LudoController | null): LudoView | null {
  const subscribe = useCallback(
    (listener: () => void) => controller?.subscribe(listener) ?? (() => undefined),
    [controller],
  );
  return useSyncExternalStore(subscribe, () => controller?.getView() ?? null);
}

function LudoPassGameView({ game, onPlayAgain }: { game: LudoPassGame; onPlayAgain: () => void }) {
  const { dark } = useTheme();
  const { moves, level: motion } = useMotion();
  const autoMove = useGames((state) => state.autoMove);
  const sounds = useGames((state) => state.sounds);
  const pace = motion === 'full' ? NORMAL_PACE : FAST_PACE;
  const { width, height } = useWindowDimensions();
  const size = Math.floor(Math.max(240, Math.min(width - 24, height - 330)));
  const rotation = rotationFor(game.options.color);
  const [controller, setController] = useState<LudoController | null>(null);
  const [menu, setMenu] = useState(false);
  const [rules, setRules] = useState(false);
  const latest = useRef(newestState(game));

  // Created in an effect so a discarded render never starts timers or saves.
  useEffect(() => {
    const created = new LudoController({
      state: latest.current,
      seats: passSeats(game.options.players),
      level: 'medium',
      random: cryptoRandom(),
      pace: motion === 'full' ? NORMAL_PACE : FAST_PACE,
      autoMove: useGames.getState().autoMove,
      onState: (state) => {
        latest.current = state;
        useGames.getState().saveLudoPassState(game.startedAt, state);
      },
    });
    setController(created);
    return () => created.dispose();
    // The controller lives as long as this game; pace and auto-move are updated below.
  }, [game]);
  useEffect(() => controller?.setPace(pace), [controller, pace]);
  useEffect(() => controller?.setAutoMove(autoMove), [controller, autoMove]);

  const view = useLudoView(controller);
  useEventHaptics(view, true);
  useGameSounds(view, pace, moves, true);
  const lastDice = useLastDice(view);
  useEffect(
    () => () => {
      releaseGameSounds();
      flushGameSaves();
    },
    [],
  );

  if (!view || !controller) return <View className="flex-1 bg-background" />;
  const nameOf = (seat: number) => ludoPassName(game, seat);
  const note = ludoRollNote(view, nameOf);
  const active = view.waiting === 'over' ? null : view.state.players[view.state.current]!;
  const panelWidth = Math.floor((size - 8) / 2);
  const newGame = () => setUpPassGame('ludo');
  const corner = (top: boolean, left: boolean) => {
    const seat = view.state.players.findIndex((player) => {
      const at = cornerOf(player.color, rotation);
      return at.top === top && at.left === left;
    });
    if (seat < 0) return <View style={{ width: panelWidth }} />;
    return (
      <PlayerPanel
        view={view}
        seat={seat}
        level="medium"
        left={left}
        dark={dark}
        moves={moves}
        rollMs={pace.roll}
        lastDie={lastDice[seat] ?? null}
        width={panelWidth}
        onRoll={controller.roll.bind(controller)}
        name={nameOf(seat)}
      />
    );
  };

  return (
    <View className="flex-1 bg-background">
      <Stack.Screen
        options={{
          title: 'Ludo',
          headerRight: () => (
            <IconButton
              icon={EllipsisVerticalIcon}
              label="Game menu"
              onPress={() => setMenu(true)}
            />
          ),
        }}
      />
      <View className="flex-1 items-center justify-center gap-2 px-3 pb-4">
        <View className="flex-row justify-between" style={{ width: size }}>
          {corner(true, true)}
          {corner(true, false)}
        </View>
        <View style={{ width: size, height: size }}>
          <LudoBoard size={size} rotation={rotation} dark={dark} />
          {active && (
            <YardGlow
              key={active.color}
              color={active.color}
              size={size}
              rotation={rotation}
              dark={dark}
              moves={moves}
            />
          )}
          <LudoPieces
            view={view}
            size={size}
            rotation={rotation}
            dark={dark}
            moves={moves}
            hopMs={pace.hop}
            captureMs={pace.capture}
            onMove={controller.move.bind(controller)}
          />
        </View>
        <View className="flex-row justify-between" style={{ width: size }}>
          {corner(false, true)}
          {corner(false, false)}
        </View>
        <View className="min-h-[48px] items-center gap-1 pt-1">
          <Text
            accessibilityLiveRegion="polite"
            className="text-center text-base font-bold text-foreground"
          >
            {ludoPassStatus(view, nameOf)}
          </Text>
          {note ? <Text className="text-center text-sm text-muted">{note}</Text> : null}
        </View>
      </View>

      {view.waiting === 'over' && (
        <PassResultCard
          view={view}
          nameOf={nameOf}
          onPlayAgain={onPlayAgain}
          onNewGame={newGame}
          onDone={() => router.back()}
        />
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
          { label: 'Rules', icon: InfoIcon, onPress: () => setRules(true) },
          {
            label: sounds ? 'Turn game sounds off' : 'Turn game sounds on',
            icon: Volume2Icon,
            onPress: () => useGames.getState().setSounds(!sounds),
          },
        ]}
      />
      <ActionSheet
        visible={rules}
        onClose={() => setRules(false)}
        title="Ludo rules"
        header={
          <View className="gap-2 px-5 pb-2">
            {ludoRules(view.state.settings).map((line) => (
              <Text key={line} className="text-sm text-foreground">
                • {line}
              </Text>
            ))}
          </View>
        }
        actions={[{ label: 'Close', onPress: () => setRules(false) }]}
      />
    </View>
  );
}

function PassResultCard({
  view,
  nameOf,
  onPlayAgain,
  onNewGame,
  onDone,
}: {
  view: LudoView;
  nameOf: (seat: number) => string;
  onPlayAgain: () => void;
  onNewGame: () => void;
  onDone: () => void;
}) {
  const { card } = useTheme();
  return (
    // Above the pieces: Fabric flattens the board's wrappers (see the solo screen).
    <View
      className="absolute inset-0 items-center justify-center px-6"
      style={{ backgroundColor: 'rgba(5, 5, 15, 0.55)', zIndex: 100 }}
    >
      <View
        accessibilityViewIsModal
        className="w-full max-w-[360px] gap-4 rounded-2xl bg-surface p-6"
        style={card}
      >
        <View className="items-center gap-2">
          <Icon icon={TrophyIcon} size={44} color="accent" />
          <Text className="text-center font-display text-2xl text-foreground">
            {ludoPassStatus(view, nameOf)}
          </Text>
        </View>
        <View className="gap-1">
          {standings(view.state).map((entry) => (
            <Text key={entry.color} className="text-base text-foreground">
              {entry.rank ? ordinal(entry.rank) : entry.left ? 'Left' : '–'} {nameOf(entry.seat)}
            </Text>
          ))}
        </View>
        <Button label="Play again" icon={RotateCcwIcon} onPress={onPlayAgain} />
        <Button
          label="New game"
          icon={ArrowLeftRightIcon}
          variant="secondary"
          onPress={onNewGame}
        />
        <Button label="Back to Games" variant="ghost" onPress={onDone} />
      </View>
    </View>
  );
}
