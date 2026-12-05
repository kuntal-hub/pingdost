// A turn game's own options in the browser (solo setup and invitations).
import { Minus, Plus } from 'lucide-react';
import { useState } from 'react';

import { IconButton } from '@/components/ui/button';
import { Segmented } from '@/components/ui/controls';
import { Toggle } from '@/components/ui/input';
import {
  BLINDS_EVERY,
  DOTS_MAX_SIZE,
  DOTS_MIN_SIZE,
  DOTS_SIZES,
  DOTS_WALL_NAMES,
  DOTS_WALLS,
  formatChips,
  POKER_CHIPS,
  type AnyTurnRules,
  type ChessSettings,
  type DotsSettings,
  type PokerSettings,
  type SnakesSettings,
  TIC_TAC_TOE_ROUNDS,
  type TicTacToeSettings,
  TN_TARGETS,
  type TnSettings,
} from '@pingdost/games';

const CUSTOM = 'custom';

/**
 * Dots and Boxes' board: the usual sizes, or Custom with a stepper up to 25 by 25; and the
 * starting walls. Custom stays picked while the stepper passes through a usual size.
 */
function DotsSettingsEditor({
  value,
  onChange,
}: {
  value: DotsSettings;
  onChange: (settings: DotsSettings) => void;
}) {
  const usual = (DOTS_SIZES as readonly number[]).includes(value.size);
  const [custom, setCustom] = useState(!usual);
  const showCustom = custom || !usual;
  const setSize = (size: number) =>
    onChange({ ...value, size: Math.min(DOTS_MAX_SIZE, Math.max(DOTS_MIN_SIZE, size)) });
  return (
    <section className="flex flex-col gap-2">
      <h3 className="font-bold text-muted">Board</h3>
      <Segmented
        label="Board size"
        options={[
          ...DOTS_SIZES.map((size) => ({ id: String(size), label: `${size}×${size}` })),
          { id: CUSTOM, label: 'Custom' },
        ]}
        value={showCustom ? CUSTOM : String(value.size)}
        onChange={(id) => {
          if (id === CUSTOM) {
            setCustom(true);
            if (usual) setSize(Math.max(8, value.size));
            return;
          }
          setCustom(false);
          setSize(Number(id));
        }}
      />
      {showCustom && (
        <div className="flex items-center justify-center gap-4 py-1">
          <IconButton
            tone="soft"
            aria-label="Smaller board"
            disabled={value.size <= DOTS_MIN_SIZE}
            onClick={() => setSize(value.size - 1)}
          >
            <Minus aria-hidden size={18} />
          </IconButton>
          <output aria-live="polite" className="min-w-24 text-center text-xl font-bold">
            {value.size}×{value.size}
          </output>
          <IconButton
            tone="soft"
            aria-label="Bigger board"
            disabled={value.size >= DOTS_MAX_SIZE}
            onClick={() => setSize(value.size + 1)}
          >
            <Plus aria-hidden size={18} />
          </IconButton>
        </div>
      )}
      <p className="text-sm text-muted">
        {showCustom
          ? `Boxes per side, ${DOTS_MIN_SIZE} to ${DOTS_MAX_SIZE}. Big boards take a long time.`
          : 'Boxes per side. Bigger boards take longer.'}
      </p>
      <h3 className="mt-2 font-bold text-muted">Starting walls</h3>
      <Segmented
        label="Starting walls"
        options={DOTS_WALLS.map((walls) => ({ id: walls, label: DOTS_WALL_NAMES[walls] }))}
        value={value.walls}
        onChange={(walls) => onChange({ ...value, walls })}
      />
      <p className="text-sm text-muted">
        Short chains of lines drawn before the game starts. They belong to nobody and never give a
        box away, but they turn the board into corridors.
      </p>
    </section>
  );
}

export function TurnSettingsEditor({
  rules,
  settings,
  onChange,
}: {
  rules: AnyTurnRules;
  settings: unknown;
  onChange: (settings: unknown) => void;
}) {
  if (rules.id === 'dots-and-boxes') {
    return <DotsSettingsEditor value={settings as DotsSettings} onChange={onChange} />;
  }
  if (rules.id === 'tic-tac-toe') {
    const value = settings as TicTacToeSettings;
    return (
      <section className="flex flex-col gap-2">
        <h3 className="font-bold text-muted">Rounds</h3>
        <Segmented
          label="Rounds in the match"
          options={TIC_TAC_TOE_ROUNDS.map((rounds) => ({
            id: String(rounds),
            label: String(rounds),
          }))}
          value={String(value.rounds)}
          onChange={(rounds) => onChange({ ...value, rounds: Number(rounds) })}
        />
        <p className="text-sm text-muted">
          You take turns to start a round. Whoever wins the most rounds wins the match.
        </p>
      </section>
    );
  }
  if (rules.id === 'chess') {
    const value = settings as ChessSettings;
    return (
      <section className="flex flex-col gap-2">
        <h3 className="font-bold text-muted">Your side</h3>
        <Segmented
          label="Your side"
          options={[
            { id: 'white', label: 'White' },
            { id: 'random', label: 'Random' },
            { id: 'black', label: 'Black' },
          ]}
          value={value.hostSide}
          onChange={(hostSide) => onChange({ ...value, hostSide })}
        />
        <p className="text-sm text-muted">White moves first.</p>
      </section>
    );
  }
  if (rules.id === 'poker') {
    const value = settings as PokerSettings;
    return (
      <section className="flex flex-col gap-2">
        <h3 className="font-bold text-muted">Starting chips</h3>
        <Segmented
          label="Starting chips"
          options={POKER_CHIPS.map((chips) => ({ id: String(chips), label: formatChips(chips) }))}
          value={String(value.chips)}
          onChange={(chips) => onChange({ ...value, chips: Number(chips) })}
        />
        <div className="pd-card rounded-xl px-4">
          <Toggle
            label="Blinds go up"
            description={`Double every ${BLINDS_EVERY} hands, so the game ends in good time. Off: always 10 and 20.`}
            checked={value.risingBlinds}
            onChange={(risingBlinds) => onChange({ ...value, risingBlinds })}
          />
        </div>
        <p className="text-sm text-muted">
          Play chips only: no real money, nothing to buy and nothing to win.
        </p>
      </section>
    );
  }
  if (rules.id === 'twenty-nine') {
    const value = settings as TnSettings;
    return (
      <section className="flex flex-col gap-2">
        <h3 className="font-bold text-muted">Game to</h3>
        <Segmented
          label="Game points to win"
          options={TN_TARGETS.map((target) => ({ id: String(target), label: String(target) }))}
          value={String(value.target)}
          onChange={(target) => onChange({ ...value, target: Number(target) })}
        />
        <p className="text-sm text-muted">
          Game points a side needs to win (a side at minus this loses). 6 is the classic game.
        </p>
      </section>
    );
  }
  if (rules.id === 'snakes-and-ladders') {
    const value = settings as SnakesSettings;
    return (
      <section className="pd-card flex flex-col divide-y divide-border rounded-xl px-4">
        <h3 className="sr-only">Rules</h3>
        <Toggle
          label="A 6 rolls again"
          description="Up to two extra rolls in a row."
          checked={value.sixRollsAgain}
          onChange={(sixRollsAgain) => onChange({ ...value, sixRollsAgain })}
        />
        <Toggle
          label="Bounce back from 100"
          description="Off: a roll past 100 doesn't move."
          checked={value.bounceBack}
          onChange={(bounceBack) => onChange({ ...value, bounceBack })}
        />
      </section>
    );
  }
  return null;
}
