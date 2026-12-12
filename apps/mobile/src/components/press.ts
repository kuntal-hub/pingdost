// Buttons start actions (send, save, invite, call). Most set themselves busy, but a quick double
// tap can land before that render and would start the action twice: `Button` drops a second
// press this soon after the first.

export const REPEAT_PRESS_MS = 500;

/** A press at `at` repeats the one at `last` (both in ms). */
export function isRepeatPress(last: number, at: number): boolean {
  return at - last < REPEAT_PRESS_MS;
}
