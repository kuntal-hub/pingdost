// Setting up pass and play in the browser (`/games/pass/:game/setup`): how many players, their
// names, Ludo's first colour and the game's own rules. No computer players and no difficulty:
// everyone here is a person. The last count and names are remembered for the next game.
import { Play } from 'lucide-react';
import { useState } from 'react';
import { Navigate, useNavigate, useParams } from 'react-router';

import { Button } from '@/components/ui/button';
import { Segmented } from '@/components/ui/controls';
import { Input, Toggle } from '@/components/ui/input';
import {
  catalogEntry,
  isPassGame,
  PASS_NAME_MAX,
  turnRules,
  type LudoPassOptions,
  type LudoSettings,
  type PassGameId,
  type TurnGameId,
  type TurnPassOptions,
} from '@pingdost/games';

import { LudoColorPicker, LudoRulesSection } from '../ludo/ludo-setup';
import { QuitDialog, type QuitAsk } from '../quit-dialog';
import { ludoPassSetupOf, turnPassSetupOf, useGames } from '../store';
import { passPlayPath } from './pass-empty';
import { TurnSettingsEditor } from '../turn/turn-settings';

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

export function PassSetupPage() {
  const { game = '' } = useParams();
  if (!isPassGame(game)) return <Navigate to="/games" replace />;
  return <PassSetup key={game} game={game} />;
}

function PassSetup({ game }: { game: PassGameId }) {
  const navigate = useNavigate();
  const entry = catalogEntry(game);
  const autoMove = useGames((state) => state.autoMove);
  const sounds = useGames((state) => state.sounds);
  const [setup, setSetup] = useState<Setup>(() => setupOf(game));
  const [ask, setAsk] = useState<QuitAsk | null>(null);
  const { options } = setup;
  const update = (change: Partial<LudoPassOptions> | Partial<TurnPassOptions>) =>
    setSetup((current) => ({ ...current, options: { ...current.options, ...change } }) as Setup);
  const setName = (index: number, name: string) =>
    update({ names: options.names.map((old, i) => (i === index ? name : old)) });

  const begin = () => {
    if (setup.kind === 'ludo') useGames.getState().startLudoPass(setup.options);
    else useGames.getState().startTurnPass(game as TurnGameId, setup.options);
    void navigate(passPlayPath(game), { replace: true });
  };
  const start = () => {
    if (unfinishedOf(game)) {
      setAsk({
        title: 'Start a new game?',
        message: 'Your unfinished game will be replaced.',
        confirm: 'Start new game',
        run: begin,
      });
    } else begin();
  };

  return (
    <div className="mx-auto flex max-w-xl flex-col gap-6 p-4 md:p-6">
      <h1 className="font-display text-2xl font-extrabold">{entry.name}: pass and play</h1>

      {entry.maxPlayers > entry.minPlayers && (
        <section className="flex flex-col gap-2">
          <h2 className="font-bold text-muted">Players</h2>
          <Segmented
            label="Players"
            options={Array.from({ length: entry.maxPlayers - entry.minPlayers + 1 }, (_, i) => ({
              id: String(i + entry.minPlayers),
              label: String(i + entry.minPlayers),
            }))}
            value={String(options.players)}
            onChange={(id) => update({ players: Number(id) })}
          />
        </section>
      )}

      <section className="flex flex-col gap-2">
        <h2 className="font-bold text-muted">Names</h2>
        {Array.from({ length: options.players }, (_, i) => (
          <Input
            key={i}
            aria-label={`Player ${i + 1}'s name`}
            placeholder={`Player ${i + 1}`}
            value={options.names[i] ?? ''}
            maxLength={PASS_NAME_MAX}
            autoComplete="off"
            onChange={(event) => setName(i, event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter') start();
            }}
          />
        ))}
        <p className="text-sm text-muted">
          Optional. Player 1 starts; hand over to whoever's turn it is.
        </p>
      </section>

      {setup.kind === 'ludo' ? (
        <>
          <div className="flex flex-col gap-2">
            <LudoColorPicker
              title="Player 1's color"
              value={setup.options.color}
              onChange={(color) => update({ color })}
            />
            <p className="text-sm text-muted">The others take the next corners.</p>
          </div>
          <LudoRulesSection
            settings={setup.options.settings}
            onChange={(change: Partial<LudoSettings>) =>
              update({ settings: { ...setup.options.settings, ...change } })
            }
          />
        </>
      ) : game === 'chess' ? (
        <p className="text-sm text-muted">Player 1 plays White. White moves first.</p>
      ) : (
        <TurnSettingsEditor
          rules={turnRules(game as TurnGameId)}
          settings={setup.options.settings}
          onChange={(settings) => update({ settings })}
        />
      )}

      <section className="pd-card flex flex-col divide-y divide-border rounded-xl px-4">
        <h2 className="sr-only">While playing</h2>
        {game === 'ludo' && (
          <Toggle
            label="Move by itself"
            description="When only one piece can move, move it."
            checked={autoMove}
            onChange={(value) => useGames.getState().setAutoMove(value)}
          />
        )}
        <Toggle
          label="Game sounds"
          description="Moves, dice and wins."
          checked={sounds}
          onChange={(value) => useGames.getState().setSounds(value)}
        />
      </section>

      <Button onClick={start}>
        <Play aria-hidden size={18} />
        Start game
      </Button>
      <p className="text-xs text-muted">
        Pass and play runs only in this browser and needs no internet connection. PingDost keeps no
        record of the games you play.
      </p>
      <QuitDialog ask={ask} onClose={() => setAsk(null)} />
    </div>
  );
}
