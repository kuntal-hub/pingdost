// Direct-file state for the UI (ADR 0056): a bubble's live transfer and offer, and the lists the
// Transfers screen shows.
import { useEffect, useMemo, useState } from 'react';

import type { AttachmentRow } from '@/attachments/repo';
import type { DirectLive } from '@/attachments/status';

import type { StoredOffer } from './offers';
import { directOffers, useDirectStore, type UpProgress } from './runtime';

/** Pulls of one file running now, summed. */
export function sumUploads(up: Record<string, UpProgress>, attachmentId: string): DirectLive['up'] {
  let count = 0;
  let bytes = 0;
  let total = 0;
  let bytesPerSecond = 0;
  let wifi = false;
  for (const pull of Object.values(up)) {
    if (pull.attachmentId !== attachmentId) continue;
    count++;
    bytes += pull.bytes;
    total += pull.total;
    bytesPerSecond += pull.bytesPerSecond;
    if (pull.route === 'wifi_direct') wifi = true;
  }
  if (count === 0) return undefined;
  return {
    count,
    bytes,
    total,
    bytesPerSecond,
    ...(wifi ? { route: 'wifi_direct' as const } : {}),
  };
}

/** This phone's offer for a file it sent, kept current. */
export function useOffer(attachmentId: string | undefined): StoredOffer | undefined {
  const revision = useDirectStore((state) => state.offersRevision);
  const [offer, setOffer] = useState<StoredOffer>();
  useEffect(() => {
    const offers = directOffers();
    if (!attachmentId || !offers) return;
    let alive = true;
    void offers
      .get(attachmentId)
      .then((next) => alive && setOffer(next))
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [attachmentId, revision]);
  return offer;
}

export function useDirectLive(row: AttachmentRow | undefined): DirectLive | undefined {
  const direct = row?.via === 'direct';
  const id = direct ? row.attachmentId : undefined;
  const down = useDirectStore((state) => (id ? state.down[id] : undefined));
  const up = useDirectStore((state) => state.up);
  const fileChanged = useDirectStore((state) => (id ? state.fileChanged[id] === true : false));
  const offer = useOffer(direct && row.direction === 'up' ? id : undefined);
  return useMemo(() => {
    if (!id) return undefined;
    const pulls = sumUploads(up, id);
    return {
      ...(down
        ? {
            down: {
              state: down.state,
              bytes: down.bytes,
              bytesPerSecond: down.bytesPerSecond,
              ...(down.route === 'wifi_direct' ? { route: 'wifi_direct' as const } : {}),
            },
          }
        : {}),
      ...(pulls ? { up: pulls } : {}),
      ...(offer
        ? {
            offer: {
              allowed: offer.allowedDeviceIds.length,
              done: offer.doneDeviceIds.length,
              stopped: offer.stopped,
              expiresAt: offer.expiresAt,
            },
          }
        : {}),
      fileChanged,
      now: Date.now(),
    };
  }, [id, down, up, offer, fileChanged]);
}
