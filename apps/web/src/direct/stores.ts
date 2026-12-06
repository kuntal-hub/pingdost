// This browser's direct-file storage, shared by every tab: big files in OPFS (the leader writes
// them, any tab may save one) and the stored file handles.
import { OpfsBigStore, wipeBigStore, type BigFileStore } from './big-store';
import { wipeFileHandles } from './handles';

let store: BigFileStore | undefined;

export function bigStore(): BigFileStore {
  store ??= new OpfsBigStore();
  return store;
}

/** Deletes big files and file handles (sign-out, unlink). */
export async function wipeDirectStorage(): Promise<void> {
  await Promise.all([wipeBigStore().catch(() => undefined), wipeFileHandles()]);
}
