// The File System Access calls this app uses that TypeScript's DOM library leaves out
// (WICG; Chrome and Edge only): the open and save pickers, and a stored handle's permission.
export interface PermissionCapableHandle extends FileSystemFileHandle {
  queryPermission?: (
    this: FileSystemFileHandle,
    descriptor: { mode: 'read' | 'readwrite' },
  ) => Promise<PermissionState>;
  requestPermission?: (
    this: FileSystemFileHandle,
    descriptor: { mode: 'read' | 'readwrite' },
  ) => Promise<PermissionState>;
}

interface PickerWindow {
  showOpenFilePicker?: (
    this: Window,
    options?: { multiple?: boolean },
  ) => Promise<FileSystemFileHandle[]>;
  showSaveFilePicker?: (
    this: Window,
    options?: { suggestedName?: string },
  ) => Promise<FileSystemFileHandle>;
}

const pickerWindow = (): PickerWindow =>
  typeof window === 'undefined' ? {} : (window as unknown as PickerWindow);

/** Chrome/Edge: a picked file comes with a handle that can be stored and read after a reload. */
export function canPickWithHandle(): boolean {
  return typeof pickerWindow().showOpenFilePicker === 'function';
}

/** Opens the system's file picker; undefined when the user closed it. */
export async function pickFileWithHandle(): Promise<
  { file: File; handle: FileSystemFileHandle } | undefined
> {
  const picker = pickerWindow().showOpenFilePicker;
  if (!picker) return undefined;
  try {
    const [handle] = await picker.call(window, { multiple: false });
    if (!handle) return undefined;
    return { file: await handle.getFile(), handle };
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') return undefined;
    throw error;
  }
}

/** Chrome/Edge's save dialog; undefined where the browser has none. */
export function saveFilePicker():
  ((options?: { suggestedName?: string }) => Promise<FileSystemFileHandle>) | undefined {
  const picker = pickerWindow().showSaveFilePicker;
  return picker ? (options) => picker.call(window, options) : undefined;
}

/** Whether this tab may read the stored handle now ('prompt': a click must ask again). */
export async function readPermission(handle: FileSystemFileHandle): Promise<PermissionState> {
  const query = (handle as PermissionCapableHandle).queryPermission;
  if (!query) return 'granted';
  return query.call(handle, { mode: 'read' });
}

/** Asks again (needs a click in this tab). */
export async function askReadPermission(handle: FileSystemFileHandle): Promise<boolean> {
  const request = (handle as PermissionCapableHandle).requestPermission;
  if (!request) return true;
  return (await request.call(handle, { mode: 'read' })) === 'granted';
}
