import { describe, expect, it } from 'vitest';

import { isRepeatPress, REPEAT_PRESS_MS } from './press';

describe('isRepeatPress', () => {
  it('lets the first press through', () => {
    expect(isRepeatPress(-Infinity, 0)).toBe(false);
  });

  it('drops a double tap and allows a deliberate second press', () => {
    expect(isRepeatPress(1_000, 1_000 + 80)).toBe(true);
    expect(isRepeatPress(1_000, 1_000 + REPEAT_PRESS_MS - 1)).toBe(true);
    expect(isRepeatPress(1_000, 1_000 + REPEAT_PRESS_MS)).toBe(false);
  });
});
