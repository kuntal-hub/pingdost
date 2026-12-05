// Save to Downloads (ADR 0056): a received file decrypted straight into the phone's Downloads
// folder through MediaStore (Android 10+; no storage permission), about 1 MiB at a time, with no
// temporary plaintext copy. A failed check or a cancel removes the half-written file.
import { create } from 'zustand';

import { maybeAttachmentContext } from '@/attachments/context';
import { readChunks, vaultFile } from '@/attachments/files';
import { displayName } from '@/attachments/view';
import { decryptStream } from '@pingdost/attachments';
import { attachmentDecryptInput, type AttachmentInfo } from '@pingdost/message-engine';

import { PingdostFiles } from './native';

/** Saves running now: the fraction done per attachment. */
export const useSaves = create<{ saving: Record<string, number> }>()(() => ({ saving: {} }));

function setSaving(attachmentId: string, fraction: number | undefined): void {
  useSaves.setState((state) => {
    const saving = { ...state.saving };
    if (fraction === undefined) delete saving[attachmentId];
    else saving[attachmentId] = fraction;
    return { saving };
  });
}

export const canSaveToDownloads = () => PingdostFiles !== null;

/** Decrypts the vault copy into Downloads; resolves with the saved file's URI. */
export async function saveToDownloads(info: AttachmentInfo): Promise<string> {
  const files = PingdostFiles;
  const context = maybeAttachmentContext();
  if (!files || !context) throw new Error('Saving needs the running app.');
  if (useSaves.getState().saving[info.attachmentId] !== undefined) {
    throw new Error('Already saving.');
  }
  setSaving(info.attachmentId, 0);
  const id = await files.createDownload(displayName(info), info.mimeType);
  let finished = false;
  try {
    let written = 0;
    for await (const part of decryptStream(
      context.provider,
      attachmentDecryptInput(info),
      readChunks(vaultFile(info.attachmentId)),
    )) {
      await files.writeDownload(id, part);
      written += part.length;
      setSaving(info.attachmentId, info.plaintextSize > 0 ? written / info.plaintextSize : 1);
    }
    const uri = await files.finishDownload(id);
    finished = true;
    return uri;
  } finally {
    if (!finished) await files.abortDownload(id).catch(() => undefined);
    setSaving(info.attachmentId, undefined);
  }
}
