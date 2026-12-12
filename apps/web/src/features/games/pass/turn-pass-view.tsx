// Pass and play for a turn game in the browser: several people share this computer and take
// turns. The solo board and pacing with every seat played here (`passSeats`), names instead of
// "You", and no result kept. Leaving only pauses; every step is saved to localStorage.
import {
  ArrowLeftRight,
  EllipsisVertical,
  Flag,
  Info,
  RotateCcw,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { useNavigate } from 'react-router';

import { Button, IconButton } from '@/components/ui/button';
import { Menu } from '@/components/ui/menu';
import { useAppearance } from '@/theme';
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

import { QuitDialog, type QuitAsk } from '../quit-dialog';
import { useGames } from '../store';
import { PassEmpty, passSetupPath } from './pass-empty';
import { TurnBoard } from '../turn/boards';
import { ResultDialog, RulesDialog } from '../turn/turn-page';
import {
  ChessMoves,
  PlayersStrip,
  TurnDie,
  useMotionLevel,
  useTurnKeys,
  useTurnSounds,
} from '../turn/turn-parts';

export function TurnPass({ id }: { id: TurnGameId & PassGameId }) {
  const [game, setGame] = useState<TurnPassGame | null>(
    () => useGames.getState().turnPass[id] ?? null,
  );
  if (!game) return <PassEmpty game={id} />;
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

function newestState(game: TurnPassGame): TurnCore {
  const saved = useGames.getState().turnPass[game.game];
  return saved && saved.startedAt === game.startedAt ? saved.state : game.state;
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
  const navigate = useNavigate();
  const dark = useAppearance((state) => state.dark);
  const motion = useMotionLevel();
  const pace = motion === 'full' ? NORMAL_TURN_PACE : FAST_TURN_PACE;
  const sounds = useGames((state) => state.sounds);
  const [controller, setController] = useState<TurnController<TurnCore, unknown, unknown> | null>(
    null,
  );
  const [rulesOpen, setRulesOpen] = useState(false);
  const [resultSeen, setResultSeen] = useState(false);
  const [quit, setQuit] = useState<QuitAsk | null>(null);
  const latest = useRef(newestState(game));
  const name = catalogEntry(rules.id).name;

  // Created in an effect (a discarded render never saves), from the newest save.
  useEffect(() => {
    const created = new TurnController<TurnCore, unknown, unknown>({
      rules,
      state: latest.current,
      seats: passSeats(game.options.players),
      level: 'medium',
      random: cryptoRandom(),
      pace,
      onState: (state) => {
        latest.current = state;
        useGames.getState().saveTurnPassState(rules.id, game.startedAt, state);
      },
    });
    setController(created);
    return () => created.dispose();
    // The pace is applied below without a new controller.
  }, [game, rules]);
  useEffect(() => controller?.setPace(pace), [controller, pace]);

  const subscribe = useCallback(
    (listener: () => void) => controller?.subscribe(listener) ?? (() => undefined),
    [controller],
  );
  const view = useSyncExternalStore(subscribe, () => controller?.getView() ?? null);
  useTurnSounds(rules, view, pace, motion === 'full', true);
  useTurnKeys(rules, controller);
  if (!view || !controller) return null;
  const seatName = (seat: number) => passName(game.options.names, seat);
  const over = view.waiting === 'over';
  const chess = rules.id === 'chess';
  const current = view.state.current;
  const setup = passSetupPath(game.game as PassGameId);

  return (
    <div className="mx-auto flex max-w-2xl flex-col items-center gap-3 p-4 md:p-5">
      <div className="flex w-full items-center gap-2">
        <h1 className="flex-1 font-display text-2xl font-extrabold">{name}</h1>
        <Menu
          label="Game menu"
          trigger={
            <IconButton aria-label="Game menu">
              <EllipsisVertical aria-hidden size={20} />
            </IconButton>
          }
          items={[
            { label: 'New game', icon: RotateCcw, onSelect: () => void navigate(setup) },
            { label: 'Rules', icon: Info, onSelect: () => setRulesOpen(true) },
            {
              label: sounds ? 'Turn game sounds off' : 'Turn game sounds on',
              icon: sounds ? VolumeX : Volume2,
              onSelect: () => useGames.getState().setSounds(!sounds),
            },
            ...(chess && !over
              ? [
                  {
                    label: `Resign for ${seatName(current)}`,
                    icon: Flag,
                    destructive: true,
                    onSelect: () =>
                      setQuit({
                        title: 'Resign?',
                        message: `${seatName(current)} resigns, and ${seatName(1 - current)} wins.`,
                        confirm: 'Resign',
                        run: () => controller.resign(),
                      }),
                  },
                ]
              : []),
          ]}
        />
      </div>
      <PlayersStrip rules={rules} state={view.state} names={seatName} over={over} timeLeft={null} />
      <div className="w-[min(100%,calc(100dvh-320px))] min-w-[300px]">
        <TurnBoard
          rules={rules}
          state={view.state}
          you={view.you}
          legal={view.legal}
          last={view.last}
          onMove={(move) => controller.move(move)}
          dark={dark}
          animate={motion === 'full'}
          pace={pace}
          names={seatName}
        />
      </div>
      <TurnDie
        rules={rules}
        state={view.state}
        waiting={view.waiting}
        last={view.last}
        animate={motion === 'full'}
        pace={pace}
        onRoll={() => controller.roll()}
      />
      <p aria-live="polite" className="min-h-6 text-center font-bold">
        {turnPassStatus(rules, view, seatName)}
        {chess && !over && chessInCheck(view.state as ChessState) ? ' · Check' : ''}
      </p>
      {chess && <ChessMoves state={view.state as ChessState} />}

      <ResultDialog
        open={over && !resultSeen}
        onClose={() => setResultSeen(true)}
        rules={rules}
        state={view.state}
        you={-1}
        names={seatName}
      >
        <Button onClick={onPlayAgain}>
          <RotateCcw aria-hidden size={18} />
          Play again
        </Button>
        <Button variant="secondary" onClick={() => void navigate(setup)}>
          <ArrowLeftRight aria-hidden size={18} />
          New game
        </Button>
        <Button variant="ghost" onClick={() => setResultSeen(true)}>
          See the board
        </Button>
      </ResultDialog>
      <QuitDialog ask={quit} onClose={() => setQuit(null)} />
      <RulesDialog
        rules={rules}
        settings={game.options.settings}
        open={rulesOpen}
        onOpenChange={setRulesOpen}
      />
    </div>
  );
}
