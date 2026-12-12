// Settings → Calls (ADR 0028): "Always use the relay" (for networks that block direct calls),
// and in dev builds the generated test media.
import { useState } from 'react';

import { Card, CardTitle } from '@/components/ui/card';
import { Toggle } from '@/components/ui/input';
import { RELAY_SETTING_DETAIL, RELAY_SETTING_LABEL } from '@pingdost/chat-core';

import { callPrefs } from './prefs';

export function CallsCard() {
  const [relay, setRelay] = useState(callPrefs.forceRelay);
  const [test, setTest] = useState(callPrefs.testMedia);
  return (
    <Card className="flex flex-col">
      <CardTitle className="mb-2">Calls</CardTitle>
      <p className="mb-2 text-sm text-muted">
        Calls are end-to-end encrypted and go straight between the two devices when they can. When
        they can&apos;t, PingDost&apos;s relay passes on the encrypted sound and video, which it
        can&apos;t hear or see. No call is recorded or logged.
      </p>
      <Toggle
        label={RELAY_SETTING_LABEL}
        description={RELAY_SETTING_DETAIL}
        checked={relay}
        onChange={(value) => {
          callPrefs.setForceRelay(value);
          setRelay(value);
        }}
      />
      {import.meta.env.DEV && (
        <Toggle
          label="Test media (dev)"
          description="Use a generated tone and picture instead of the microphone and camera."
          checked={test}
          onChange={(value) => {
            callPrefs.setTestMedia(value);
            setTest(value);
          }}
        />
      )}
    </Card>
  );
}
