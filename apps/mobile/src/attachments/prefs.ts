// Storage settings (Settings → Storage), kept in the encrypted local DB and local to this phone:
// when full files download on their own, and which received files are also saved, decrypted,
// to the PingDost folder of the phone's storage. Previews always download.
import * as Network from 'expo-network';
import { z } from 'zod';
import { create } from 'zustand';

import { getCryptoContext } from '@/crypto/bootstrap';
import { readSetting, SETTING_KEYS, writeSetting } from '@/db/settings';

import {
  DEFAULT_AUTO_DOWNLOAD,
  DEFAULT_SAVE_TO_DEVICE,
  SAVE_KINDS,
  type AutoDownload,
  type NetworkKind,
  type SaveToDevice,
} from './rules';

const SaveToDeviceSchema = z.object({
  enabled: z.boolean(),
  kinds: z.array(z.enum(SAVE_KINDS as [string, ...string[]])),
  maxBytes: z.number().int().positive().nullable(),
});

// `saveToDevice` came later: settings stored before it get the default.
const AttachmentPrefsSchema = z.object({
  autoDownload: z.enum(['wifi', 'always', 'never']),
  saveToDevice: SaveToDeviceSchema.optional(),
});

export interface AttachmentPrefs {
  autoDownload: AutoDownload;
  saveToDevice: SaveToDevice;
}

interface PrefsState {
  prefs: AttachmentPrefs;
  loaded: boolean;
  load(): Promise<AttachmentPrefs>;
  setAutoDownload(autoDownload: AutoDownload): Promise<void>;
  setSaveToDevice(change: Partial<SaveToDevice>): Promise<void>;
}

export const useAttachmentPrefs = create<PrefsState>()((set, get) => {
  async function save(change: Partial<AttachmentPrefs>): Promise<void> {
    const prefs = { ...(await get().load()), ...change };
    set({ prefs });
    const { db } = (await getCryptoContext()).database;
    await writeSetting(db, SETTING_KEYS.attachments, prefs);
  }
  return {
    prefs: { autoDownload: DEFAULT_AUTO_DOWNLOAD, saveToDevice: DEFAULT_SAVE_TO_DEVICE },
    loaded: false,
    async load() {
      if (get().loaded) return get().prefs;
      const { db } = (await getCryptoContext()).database;
      const stored = await readSetting(db, SETTING_KEYS.attachments, AttachmentPrefsSchema);
      const prefs: AttachmentPrefs = stored
        ? {
            autoDownload: stored.autoDownload,
            saveToDevice:
              (stored.saveToDevice as SaveToDevice | undefined) ?? DEFAULT_SAVE_TO_DEVICE,
          }
        : get().prefs;
      set({ prefs, loaded: true });
      return prefs;
    },
    setAutoDownload: (autoDownload) => save({ autoDownload }),
    async setSaveToDevice(change) {
      const current = (await get().load()).saveToDevice;
      await save({ saveToDevice: { ...current, ...change } });
    },
  };
});

export function networkKindOf(state: Network.NetworkState): NetworkKind {
  if (!state.isConnected || state.isInternetReachable === false) return 'offline';
  if (
    state.type === Network.NetworkStateType.WIFI ||
    state.type === Network.NetworkStateType.ETHERNET
  ) {
    return 'wifi';
  }
  return state.type === Network.NetworkStateType.CELLULAR ? 'cellular' : 'other';
}

export async function currentNetwork(): Promise<NetworkKind> {
  try {
    return networkKindOf(await Network.getNetworkStateAsync());
  } catch {
    return 'other';
  }
}
