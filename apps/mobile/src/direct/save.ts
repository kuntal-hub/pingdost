// Saving a file out of the vault (ADR 0056; CHANGES 2026-12-06): decrypted straight into shared
// storage through MediaStore (Android 10+; no storage permission), about 1 MiB at a time, with no
// temporary plaintext copy. A failed check or a cancel removes the half-written file.
// - "Save to Downloads" (the message's menu): the Downloads folder;
// - Save to this phone (Settings → Storage): the PingDost folder, by itself as files arrive
//   (`@/attachments/auto-save`).
import { create } from 'zustand';

import { maybeAttachmentContext } from '@/attachments/context';
import { readChunks, vaultFile } from '@/attachments/files';
import { savePlaceOf } from '@/attachments/rules';
import { displayName } from '@/attachments/view';
import { decryptStream } from '@pingdost/attachments';
import { attachmentDecryptInput, type AttachmentInfo } from '@pingdost/message-engine';

import { PingdostFiles } from './native';

export type SaveTarget = 'downloads' | 'folder';

const WRITE_BYTES = 4 * 1_048_576;

/** Saves running now, per attachment: the fraction done and where to. */
export const useSaves = create<{ saving: Record<string, { fraction: number; to: SaveTarget }> }>()(
  () => ({ saving: {} }),
);

function setSaving(attachmentId: string, value: { fraction: number; to: SaveTarget } | undefined) {
  useSaves.setState((state) => {
    const saving = { ...state.saving };
    if (value === undefined) delete saving[attachmentId];
    else saving[attachmentId] = value;
    return { saving };
  });
}

export const canSaveToDownloads = () => PingdostFiles !== null;

/** Whether this build can write to the PingDost folder (a newer native module). */
export const canSaveToFolder = () => typeof PingdostFiles?.createSaved === 'function';

/** Decrypts the vault copy into shared storage; resolves with the saved file's URI. */
export async function saveDecrypted(info: AttachmentInfo, to: SaveTarget): Promise<string> {
  const files = PingdostFiles;
  const context = maybeAttachmentContext();
  if (!files || !context) throw new Error('Saving needs the running app.');
  if (useSaves.getState().saving[info.attachmentId] !== undefined) {
    throw new Error('Already saving.');
  }
  if (!vaultFile(info.attachmentId).exists) throw new Error('No copy on this phone.');
  setSaving(info.attachmentId, { fraction: 0, to });
  let id: string;
  try {
    id =
      to === 'folder' && files.createSaved
        ? await files.createSaved(displayName(info), info.mimeType, savePlaceOf(info.mimeType))
        : await files.createDownload(displayName(info), info.mimeType);
  } catch (error) {
    setSaving(info.attachmentId, undefined);
    throw error;
  }
  let finished = false;
  try {
    // Decrypted chunks (64 KiB) gathered into 4 MiB writes: one native call each, not one per
    // chunk (a 100 MB file was ~1,600 calls).
    let written = 0;
    let batch = new Uint8Array(WRITE_BYTES);
    let used = 0;
    const flush = async () => {
      if (used === 0) return;
      await files.writeDownload(id, used === batch.length ? batch : batch.slice(0, used));
      written += used;
      batch = new Uint8Array(WRITE_BYTES);
      used = 0;
      setSaving(info.attachmentId, {
        fraction: info.plaintextSize > 0 ? written / info.plaintextSize : 1,
        to,
      });
    };
    for await (const part of decryptStream(
      context.provider,
      attachmentDecryptInput(info),
      readChunks(vaultFile(info.attachmentId), { size: WRITE_BYTES }),
    )) {
      let offset = 0;
      while (offset < part.length) {
        const n = Math.min(part.length - offset, WRITE_BYTES - used);
        batch.set(part.subarray(offset, offset + n), used);
        used += n;
        offset += n;
        if (used === WRITE_BYTES) await flush();
      }
    }
    await flush();
    const uri = await files.finishDownload(id);
    finished = true;
    return uri;
  } finally {
    if (!finished) await files.abortDownload(id).catch(() => undefined);
    setSaving(info.attachmentId, undefined);
  }
}

/** "Save to Downloads". */
export const saveToDownloads = (info: AttachmentInfo) => saveDecrypted(info, 'downloads');

/**
 * The viewer's "Save to gallery": with the viewer's decrypted temporary copy, a native copy into
 * the PingDost folder (no second decryption, no bytes through JS); else a decrypting save.
 * Builds without the PingDost folder save to Downloads.
 */
export async function saveToGallery(info: AttachmentInfo, plaintextUri?: string): Promise<string> {
  const files = PingdostFiles;
  if (!plaintextUri || !files?.copyToSaved) {
    return saveDecrypted(info, canSaveToFolder() ? 'folder' : 'downloads');
  }
  if (useSaves.getState().saving[info.attachmentId] !== undefined) {
    throw new Error('Already saving.');
  }
  setSaving(info.attachmentId, { fraction: 0, to: 'folder' });
  try {
    return await files.copyToSaved(
      plaintextUri,
      displayName(info),
      info.mimeType,
      savePlaceOf(info.mimeType),
    );
  } finally {
    setSaving(info.attachmentId, undefined);
  }
}
