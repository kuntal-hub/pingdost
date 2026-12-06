// The local `PingdostFiles` Expo module (modules/pingdost-files, Kotlin; ADR 0056): reads of a
// picked file in place, saving to Downloads, and the transfer foreground service. Null where the
// module is not built (iOS, or an older dev build).
import { NativeModule, requireOptionalNativeModule } from 'expo';

type Events = {
  /** Android stopped the foreground service at its daily `dataSync` limit. */
  onServiceTimeout: () => void;
};

declare class PingdostFilesModule extends NativeModule<Events> {
  sizeOf(uri: string): Promise<number>;
  readAt(uri: string, offset: number, length: number): Promise<Uint8Array>;
  closeReader(uri: string): void;
  keepAccess(uri: string): boolean;
  releaseAccess(uri: string): void;
  createDownload(name: string, mimeType: string): Promise<string>;
  /** The PingDost folder (`media`: Pictures/PingDost, `files`: Download/PingDost). Absent before
   * the build that added it. */
  createSaved?(name: string, mimeType: string, place: 'media' | 'files'): Promise<string>;
  /** Copies a decrypted local file into the PingDost folder, natively; same build as above. */
  copyToSaved?(
    fileUri: string,
    name: string,
    mimeType: string,
    place: 'media' | 'files',
  ): Promise<string>;
  writeDownload(id: string, bytes: Uint8Array): Promise<void>;
  finishDownload(id: string): Promise<string>;
  abortDownload(id: string): Promise<void>;
  startService(title: string, text: string): void;
  updateService(title: string, text: string): void;
  stopService(): void;
}

export const PingdostFiles = requireOptionalNativeModule<PingdostFilesModule>('PingdostFiles');
