// The local `PingdostWifiDirect` Expo module (modules/wifi-direct, Kotlin; Phase 52, ADR 0056
// §8). Null where the module is not built (iOS, or an older dev build).
import { NativeModule, requireOptionalNativeModule } from 'expo';

type Events = {
  /** A receiver connected to this phone's group. */
  onSocket: (event: { socketId: string }) => void;
};

export interface WifiGroup {
  networkName: string;
  passphrase: string;
  port: number;
}

declare class PingdostWifiDirectModule extends NativeModule<Events> {
  isSupported(): boolean;
  requiredPermissions(): string[];
  createGroup(): Promise<WifiGroup>;
  closeGroup(): Promise<void>;
  /** Resolves with the group owner's address once joined. */
  joinGroup(networkName: string, passphrase: string): Promise<string>;
  leaveGroup(): Promise<void>;
  connect(host: string, port: number): Promise<string>;
  /** Whole frames, each with its length; null once the connection closed. */
  read(socketId: string): Promise<Uint8Array | null>;
  write(socketId: string, bytes: Uint8Array): Promise<void>;
  closeSocket(socketId: string): void;
}

export const PingdostWifiDirect =
  requireOptionalNativeModule<PingdostWifiDirectModule>('PingdostWifiDirect');

/** The `CodedException` code of a module error (`ERR_BUSY`, …), if any. */
export function wifiErrorCode(error: unknown): string | undefined {
  const code = (error as { code?: unknown } | null)?.code;
  return typeof code === 'string' ? code : undefined;
}
