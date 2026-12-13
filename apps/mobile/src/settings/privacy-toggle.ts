// One privacy switch (Settings → Privacy, Circle settings): shown at once, put back if PingDost
// doesn't take it. The values are account settings, the same on every device.
import { useEffect, useState } from 'react';

import { describeError } from '@/api/errors';
import type { PrivacyPrefs } from '@pingdost/shared-types';

import { useAccount } from './account';

export function usePrivacyToggle(): {
  privacy: PrivacyPrefs | null;
  error: string | null;
  toggle: (key: keyof PrivacyPrefs, value: boolean) => Promise<void>;
} {
  const privacy = useAccount((state) => state.privacy);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    void useAccount
      .getState()
      .load()
      .catch((caught: unknown) => setError(describeError(caught).message));
  }, []);

  async function toggle(key: keyof PrivacyPrefs, value: boolean): Promise<void> {
    const previous = useAccount.getState().privacy;
    if (!previous) return;
    setError(null);
    useAccount.setState({ privacy: { ...previous, [key]: value } });
    try {
      await useAccount.getState().update({ privacy: { [key]: value } });
    } catch (caught) {
      useAccount.setState({ privacy: previous });
      setError(describeError(caught).message);
    }
  }

  return { privacy: privacy ?? null, error, toggle };
}
