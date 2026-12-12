// Ludo in pass and play in the browser: 2–4 people share this computer. The solo board, panels
// and pacing with every seat played here, each panel showing the player's name, and no result
// kept. Player 1's corner is bottom left. Keys: Space or R rolls, 1–4 move a piece.
import {
  ArrowLeftRight,
  EllipsisVertical,
  Info,
  RotateCcw,
  Trophy,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { useNavigate } from 'react-router';

import { Button, IconButton } from '@/components/ui/button';
import { Dialog, Menu } from '@/components/ui/menu';
import { useAppearance } from '@/theme';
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

import { PassEmpty, passSetupPath } from './pass-empty';
import { LudoBoard } from '../ludo/board';
import { useGameSounds, useLastDice } from '../ludo/ludo-page';
import { PlayerPanel } from '../ludo/panels';
import { useGames } from '../store';
import { useMotionLevel } from '../turn/turn-parts';

export function LudoPass() {
  const [game, setGame] = useState<LudoPassGame | null>(() => useGames.getState().ludoPass);
  if (!game) return <PassEmpty game="ludo" />;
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

/** The saved state of this game if it is the one in storage, else the state it came with. */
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
  const navigate = useNavigate();
  const dark = useAppearance((state) => state.dark);
  const motion = useMotionLevel();
  const autoMove = useGames((state) => state.autoMove);
  const sounds = useGames((state) => state.sounds);
  const pace = motion === 'full' ? NORMAL_PACE : FAST_PACE;
  const [controller, setController] = useState<LudoController | null>(null);
  const [rules, setRules] = useState(false);
  const latest = useRef(newestState(game));

  // Created in an effect so a discarded render never starts timers or saves.
  useEffect(() => {
    const created = new LudoController({
      state: latest.current,
      seats: passSeats(game.options.players),
      level: 'medium',
      random: cryptoRandom(),
      pace: NORMAL_PACE,
      autoMove: useGames.getState().autoMove,
      onState: (state) => {
        latest.current = state;
        useGames.getState().saveLudoPassState(game.startedAt, state);
      },
    });
    setController(created);
    return () => created.dispose();
  }, [game]);
  useEffect(() => controller?.setPace(pace), [controller, pace]);
  useEffect(() => controller?.setAutoMove(autoMove), [controller, autoMove]);

  const view = useLudoView(controller);
  useGameSounds(view, pace, motion === 'full', true);
  const lastDice = useLastDice(view);

  // Space or R rolls; 1–4 move that piece.
  useEffect(() => {
    if (!controller) return;
    const keys = (event: KeyboardEvent) => {
      const target = event.target instanceof Element ? event.target : null;
      if (target?.closest('input, textarea, [role="dialog"], [role="menu"]')) return;
      if (event.key === ' ' || event.key.toLowerCase() === 'r') {
        if (target?.closest('button, [role="button"]') && event.key === ' ') return;
        event.preventDefault();
        controller.roll();
      } else if (/^[1-4]$/.test(event.key)) {
        controller.move(Number(event.key) - 1);
      }
    };
    window.addEventListener('keydown', keys);
    return () => window.removeEventListener('keydown', keys);
  }, [controller]);

  if (!view || !controller) return null;
  const nameOf = (seat: number) => ludoPassName(game, seat);
  const note = ludoRollNote(view, nameOf);
  const over = view.waiting === 'over';
  const rotation = rotationFor(game.options.color);
  const setup = passSetupPath('ludo');
  const corner = (top: boolean, left: boolean) => {
    const seat = view.state.players.findIndex((player) => {
      const at = cornerOf(player.color, rotation);
      return at.top === top && at.left === left;
    });
    if (seat < 0) return <div className="min-w-0 flex-1" />;
    return (
      <PlayerPanel
        view={view}
        seat={seat}
        level="medium"
        left={left}
        dark={dark}
        animate={motion === 'full'}
        rollMs={pace.roll}
        lastDie={lastDice[seat] ?? null}
        onRoll={() => controller.roll()}
        name={nameOf(seat)}
      />
    );
  };

  return (
    <div className="mx-auto flex max-w-3xl flex-col items-center gap-2 p-4 md:p-5">
      <div className="flex w-full items-center gap-2">
        <h1 className="flex-1 font-display text-2xl font-extrabold">Ludo</h1>
        <Menu
          label="Game menu"
          trigger={
            <IconButton aria-label="Game menu">
              <EllipsisVertical aria-hidden size={20} />
            </IconButton>
          }
          items={[
            { label: 'New game', icon: RotateCcw, onSelect: () => void navigate(setup) },
            { label: 'Rules', icon: Info, onSelect: () => setRules(true) },
            {
              label: sounds ? 'Turn game sounds off' : 'Turn game sounds on',
              icon: sounds ? VolumeX : Volume2,
              onSelect: () => useGames.getState().setSounds(!sounds),
            },
          ]}
        />
      </div>
      <div className="flex w-[min(100%,calc(100dvh-270px))] min-w-[340px] flex-col gap-2">
        <div className="flex gap-2">
          {corner(true, true)}
          {corner(true, false)}
        </div>
        <LudoBoard
          view={view}
          rotation={rotation}
          dark={dark}
          animate={motion === 'full'}
          hopMs={pace.hop}
          captureMs={pace.capture}
          onMove={(token) => controller.move(token)}
        />
        <div className="flex gap-2">
          {corner(false, true)}
          {corner(false, false)}
        </div>
      </div>
      <div className="flex min-h-14 flex-col items-center gap-1">
        <p aria-live="polite" className="text-center font-bold">
          {ludoPassStatus(view, nameOf)}
        </p>
        {note && <p className="text-center text-sm text-muted">{note}</p>}
        {view.waiting === 'you-move' && (
          <p className="text-center text-xs text-muted">Click a highlighted piece, or press 1–4.</p>
        )}
      </div>

      <Dialog
        open={over}
        onOpenChange={() => undefined}
        title={over ? ludoPassStatus(view, nameOf) : 'Ludo'}
      >
        <Trophy aria-hidden size={44} className="mx-auto text-accent" />
        <ol className="space-y-1">
          {standings(view.state).map((entry) => (
            <li key={entry.color}>
              {entry.rank ? ordinal(entry.rank) : entry.left ? 'Left' : '–'} · {nameOf(entry.seat)}
            </li>
          ))}
        </ol>
        <Button onClick={onPlayAgain}>
          <RotateCcw aria-hidden size={18} />
          Play again
        </Button>
        <Button variant="secondary" onClick={() => void navigate(setup)}>
          <ArrowLeftRight aria-hidden size={18} />
          New game
        </Button>
        <Button variant="ghost" onClick={() => void navigate('/games')}>
          Back to Games
        </Button>
      </Dialog>
      <Dialog open={rules} onOpenChange={setRules} title="Ludo rules">
        <ul className="list-disc space-y-1 pl-5 text-sm">
          {ludoRules(view.state.settings).map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ul>
        <Button variant="secondary" onClick={() => setRules(false)}>
          Close
        </Button>
      </Dialog>
    </div>
  );
}
