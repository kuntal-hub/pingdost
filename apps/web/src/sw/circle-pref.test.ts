// The Circle notifications switch, kept where the service worker can read it (fake-indexeddb).
import { describe, expect, it } from 'vitest';

import { readCircleNotify, writeCircleNotify } from './circle-pref';

describe('circle notifications switch', () => {
  it('is on until turned off', async () => {
    expect(await readCircleNotify()).toBe(true);
  });

  it('remembers off and on', async () => {
    await writeCircleNotify(false);
    expect(await readCircleNotify()).toBe(false);
    await writeCircleNotify(true);
    expect(await readCircleNotify()).toBe(true);
  });
});
