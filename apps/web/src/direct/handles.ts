// File handles of big files this browser shares (Chrome/Edge, Phase 51): a handle from the
// open-file picker can be stored in IndexedDB and read again after a reload, once the tab has
// its permission back. Only the handle is stored (the browser keeps it as a reference to the
// file: no bytes are copied). It names the file, so it lives here only while the file is
// shared and goes with the offer and on sign-out. A database of its own: handles can't be
// sealed like the rest of the store, which is JSON.
const DB_NAME = 'pingdost-file-handles';
const STORE = 'handles';

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(STORE);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('IndexedDB failed'));
  });
}

async function run<T>(
  mode: IDBTransactionMode,
  work: (store: IDBObjectStore) => IDBRequest<T>,
): Promise<T> {
  const db = await open();
  try {
    return await new Promise<T>((resolve, reject) => {
      const tx = db.transaction(STORE, mode);
      const request = work(tx.objectStore(STORE));
      tx.oncomplete = () => resolve(request.result);
      tx.onerror = () => reject(tx.error ?? new Error('IndexedDB failed'));
      tx.onabort = () => reject(tx.error ?? new Error('IndexedDB aborted'));
    });
  } finally {
    db.close();
  }
}

export const fileHandles = {
  async get(attachmentId: string): Promise<FileSystemFileHandle | undefined> {
    return (await run('readonly', (s) => s.get(attachmentId))) as FileSystemFileHandle | undefined;
  },
  async put(attachmentId: string, handle: FileSystemFileHandle): Promise<void> {
    await run('readwrite', (s) => s.put(handle, attachmentId));
  },
  async delete(attachmentIds: readonly string[]): Promise<void> {
    if (attachmentIds.length === 0) return;
    await run('readwrite', (s) => {
      let last: IDBRequest<undefined> = s.delete(attachmentIds[0]!);
      for (const id of attachmentIds.slice(1)) last = s.delete(id);
      return last;
    });
  },
};

/** Deletes every stored handle (sign-out). */
export function wipeFileHandles(): Promise<void> {
  return new Promise((resolve) => {
    const request = indexedDB.deleteDatabase(DB_NAME);
    request.onsuccess = () => resolve();
    request.onerror = () => resolve();
    request.onblocked = () => resolve();
  });
}
