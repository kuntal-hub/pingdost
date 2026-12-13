// The web's Circle notifications switch (CHANGES 2026-12-13), in a tiny IndexedDB database of its
// own so the service worker can read it before showing "Circle update". Uses only the
// `indexedDB` global, which pages and workers both have. Local to this browser.
const DB_NAME = 'pingdost-sw';
const STORE = 'prefs';
const KEY = 'circleNotify';

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(STORE);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('IndexedDB open failed'));
  });
}

async function run<T>(
  mode: IDBTransactionMode,
  action: (store: IDBObjectStore) => IDBRequest<T>,
): Promise<T> {
  const db = await open();
  try {
    return await new Promise<T>((resolve, reject) => {
      const request = action(db.transaction(STORE, mode).objectStore(STORE));
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error ?? new Error('IndexedDB request failed'));
    });
  } finally {
    db.close();
  }
}

/** On unless turned off; also on when the database can't be read. */
export async function readCircleNotify(): Promise<boolean> {
  try {
    return (await run<unknown>('readonly', (store) => store.get(KEY))) !== false;
  } catch {
    return true;
  }
}

export async function writeCircleNotify(on: boolean): Promise<void> {
  await run('readwrite', (store) => store.put(on, KEY));
}
