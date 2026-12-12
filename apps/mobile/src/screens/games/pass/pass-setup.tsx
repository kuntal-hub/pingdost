// Setting up pass and play (several people on this phone): how many players, their names, Ludo's
// first colour and the game's own rules. No computer players and no difficulty: everyone here is
// a person. The last count and names are remembered for the next game.
import { router } from 'expo-router';
import { useEffect, useRef, useState, type ComponentRef } from 'react';
import { View, type TextInput as NativeTextInput } from 'react-native';

import { Button } from '@/components/button';
import { Segmented } from '@/components/controls';
import { PlayIcon } from '@/components/icon';
import { ListSection } from '@/components/list-row';
import { Screen } from '@/components/screen';
import { Text, TextInput } from '@/components/text';
import { ludoPassSetupOf, turnPassSetupOf, useGames } from '@/games/store';
import {
  catalogEntry,
  PASS_NAME_MAX,
  turnRules,
  type LudoPassOptions,
  type LudoSettings,
  type PassGameId,
  type TurnGameId,
  type TurnPassOptions,
} from '@pingdost/games';

import { confirmAction } from '../confirm-quit';
import { LudoColorPicker, LudoRulesSection, ToggleRow } from '../ludo/ludo-setup';
import { TurnSettingsEditor } from '../turn/turn-setup';

type Setup =
  { kind: 'ludo'; options: LudoPassOptions } | { kind: 'turn'; options: TurnPassOptions };

function setupOf(game: PassGameId): Setup {
  const state = useGames.getState();
  return game === 'ludo'
    ? { kind: 'ludo', options: ludoPassSetupOf(state) }
    : { kind: 'turn', options: turnPassSetupOf(state, game) };
}

function unfinishedOf(game: PassGameId): boolean {
  const state = useGames.getState();
  if (game === 'ludo') return state.ludoPass !== null && state.ludoPass.state.phase !== 'over';
  const saved = state.turnPass[game];
  return saved !== undefined && saved.state.ranks === null;
}

export function PassSetupScreen({ game }: { game: PassGameId }) {
  const entry = catalogEntry(game);
  const loaded = useGames((state) => state.loaded);
  const sounds = useGames((state) => state.sounds);
  const autoMove = useGames((state) => state.autoMove);
  const [setup, setSetup] = useState<Setup>(() => setupOf(game));
  const fields = useRef<(ComponentRef<typeof NativeTextInput> | null)[]>([]);
  useEffect(() => {
    if (loaded) return;
    void useGames
      .getState()
      .load()
      .then(() => setSetup(setupOf(game)));
  }, [loaded, game]);

  const { options } = setup;
  const update = (change: Partial<LudoPassOptions> | Partial<TurnPassOptions>) =>
    setSetup((current) => ({ ...current, options: { ...current.options, ...change } }) as Setup);
  const setName = (index: number, name: string) =>
    update({ names: options.names.map((old, i) => (i === index ? name : old)) });

  const start = () => {
    const begin = () => {
      if (setup.kind === 'ludo') useGames.getState().startLudoPass(setup.options);
      else useGames.getState().startTurnPass(game as TurnGameId, setup.options);
      router.replace({ pathname: '/game/pass', params: { game } });
    };
    if (unfinishedOf(game)) {
      confirmAction(
        'Start a new game?',
        'Your unfinished game will be replaced.',
        'Start new game',
        begin,
      );
    } else begin();
  };

  return (
    <Screen>
      <View className="gap-6">
        {entry.maxPlayers > entry.minPlayers && (
          <View className="gap-2">
            <Text accessibilityRole="header" className="px-2 font-bold text-muted">
              Players
            </Text>
            <Segmented
              accessibilityLabel="Players"
              options={Array.from({ length: entry.maxPlayers - entry.minPlayers + 1 }, (_, i) => ({
                id: String(i + entry.minPlayers),
                label: String(i + entry.minPlayers),
              }))}
              value={String(options.players)}
              onChange={(id) => update({ players: Number(id) })}
            />
          </View>
        )}

        <View className="gap-2">
          <Text accessibilityRole="header" className="px-2 font-bold text-muted">
            Names
          </Text>
          {Array.from({ length: options.players }, (_, i) => (
            <TextInput
              key={i}
              ref={(field) => {
                fields.current[i] = field;
              }}
              accessibilityLabel={`Player ${i + 1}'s name`}
              placeholder={`Player ${i + 1}`}
              value={options.names[i] ?? ''}
              maxLength={PASS_NAME_MAX}
              autoCorrect={false}
              autoCapitalize="words"
              returnKeyType={i < options.players - 1 ? 'next' : 'done'}
              submitBehavior={i < options.players - 1 ? 'submit' : 'blurAndSubmit'}
              onSubmitEditing={() => fields.current[i + 1]?.focus()}
              onChangeText={(name) => setName(i, name)}
              className="h-[48px] rounded-xl bg-surface px-4 text-base text-foreground"
            />
          ))}
          <Text className="px-2 text-sm text-muted">
            Optional. Player 1 starts; hand the phone to whoever's turn it is.
          </Text>
        </View>

        {setup.kind === 'ludo' ? (
          <>
            <View className="gap-2">
              <LudoColorPicker
                title="Player 1's color"
                value={setup.options.color}
                onChange={(color) => update({ color })}
              />
              <Text className="px-2 text-sm text-muted">The others take the next corners.</Text>
            </View>
            <LudoRulesSection
              settings={setup.options.settings}
              onChange={(change: Partial<LudoSettings>) =>
                update({ settings: { ...setup.options.settings, ...change } })
              }
            />
          </>
        ) : game === 'chess' ? (
          <Text className="px-2 text-sm text-muted">Player 1 plays White. White moves first.</Text>
        ) : (
          <TurnSettingsEditor
            rules={turnRules(game as TurnGameId)}
            settings={setup.options.settings}
            onChange={(settings) => update({ settings })}
          />
        )}

        <ListSection title="While playing">
          {game === 'ludo' && (
            <ToggleRow
              title="Move by itself"
              subtitle="When only one piece can move, move it."
              value={autoMove}
              onChange={(value) => useGames.getState().setAutoMove(value)}
            />
          )}
          <ToggleRow
            title="Game sounds"
            subtitle="Moves, dice and wins."
            value={sounds}
            onChange={(value) => useGames.getState().setSounds(value)}
          />
        </ListSection>

        <Button label="Start game" icon={PlayIcon} feedback="medium" onPress={start} />
        <Text className="px-2 text-xs text-muted">
          Pass and play runs only on this phone and needs no internet connection. PingDost keeps no
          record of the games you play.
        </Text>
      </View>
    </Screen>
  );
}
