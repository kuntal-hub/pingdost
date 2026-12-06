// Save to this phone (Settings → Storage; CHANGES 2026-12-06): a received file of a chosen kind
// and size is decrypted into the PingDost folder once it is complete and checked, so gallery
// and file apps see it. One save at a time; each file is looked at once (`saved_uri`, migration
// 014), and files that finished while the app was not running are picked up when it starts.
// Only received files: nothing this phone sent, restored or got before the setting existed.
import { canSaveToFolder, saveDecrypted, useSaves } from '@/direct/save';

import { maybeAttachmentContext } from './context';
import { vaultFile } from './files';
import { useAttachmentPrefs } from './prefs';
import { autoSaves } from './rules';

let queue: Promise<void> = Promise.resolve();
const queued = new Set<string>();

/** Looks at a received file that just became complete (not awaited by the caller). */
export function autoSave(attachmentId: string): void {
  if (queued.has(attachmentId)) return;
  queued.add(attachmentId);
  queue = queue
    .then(() => saveOne(attachmentId))
    .catch(() => undefined)
    .finally(() => queued.delete(attachmentId));
}

/** Files that finished while the app was closed, or before a crash. */
export async function autoSaveMissed(): Promise<void> {
  const context = maybeAttachmentContext();
  if (!context) return;
  for (const row of await context.repo.notYetSaved()) autoSave(row.attachmentId);
}

async function saveOne(attachmentId: string): Promise<void> {
  const context = maybeAttachmentContext();
  // An older build without the PingDost folder: leave the file unmarked for the next build.
  if (!context || !canSaveToFolder()) return;
  const { repo, engine } = context;
  const row = await repo.get(attachmentId);
  if (!row || row.direction !== 'down' || row.role !== 'file' || row.state !== 'done') return;
  if (row.savedUri !== null && row.savedUri !== undefined) return;
  const message = await engine.getMessage(row.messageId);
  const info = message?.kind === 'attachment' ? message.attachment : null;
  if (!message || !info || info.attachmentId !== attachmentId) return;
  const prefs = (await useAttachmentPrefs.getState().load()).saveToDevice;
  // Received from someone else; a file from this user's own browser is theirs already.
  const wanted = message.direction === 'in' && autoSaves(prefs, info);
  if (!wanted || !vaultFile(attachmentId).exists) {
    await repo.update(attachmentId, { savedUri: '' });
    return;
  }
  // Being saved to Downloads by hand right now: look again later.
  if (useSaves.getState().saving[attachmentId] !== undefined) return;
  try {
    const uri = await saveDecrypted(info, 'folder');
    await repo.update(attachmentId, { savedUri: uri });
  } catch {
    // Full storage or a refused file: not tried again by itself; Save to Downloads still works.
    await repo.update(attachmentId, { savedUri: '' });
  }
}
