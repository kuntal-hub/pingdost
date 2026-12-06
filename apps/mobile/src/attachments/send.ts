// Sending a file (REQ §10.1–10.2, ADR 0018): a picked file becomes a draft (its type from its
// bytes, its size rules and compression plan); sending it compresses when chosen, makes the
// preview, encrypts both into the vault, stores the message held, and queues the upload. The
// plaintext copies the app made (picker copies, compression output) are deleted afterwards.
import { File } from 'expo-file-system';

import { PingdostFiles } from '@/direct/native';
import { planSend, refusalText } from '@/direct/route';
import { directOffers, offersChanged, shareNearby } from '@/direct/runtime';
import {
  isContentUri,
  joinHashes,
  keptOriginalsDir,
  prepareDirect,
  PrepareCancelled,
  readSourceAt,
  sourceSize,
} from '@/direct/source';
import { useChatStore } from '@/engine/runtime';
import { meshRecipients, sendMeshRows } from '@/nearby/files';
import { useNearby } from '@/nearby/service';
import { prepareWifi, wifiRecipients } from '@/nearby/wifi-direct';
import {
  asRecordedAudio,
  buildManifest,
  canSend,
  ciphertextSizeFor,
  DIRECT_FILE_MAX_BYTES,
  formatSize,
  IMAGE_PRESETS,
  SNIFF_BYTES,
  sniffMime,
  THUMBNAIL_MAX_BYTES,
  type EncryptedAttachment,
  type ImageQuality,
  type MediaDetails,
  type SniffedType,
} from '@pingdost/attachments';
import { CANT_SEND_NEARBY } from '@pingdost/chat-core';
import { DEFAULT_LIMITS } from '@pingdost/config/public';
import { DIRECT_OFFER_TTL_MS, DIRECT_ONLY_BYTES } from '@pingdost/file-transfer';
import type { MessageRecord } from '@pingdost/message-engine';
import { uuidv7 } from '@pingdost/protocol';

import { attachmentContext } from './context';
import { removeFile } from './files';
import {
  compressImage,
  compressVideo,
  imageThumbnail,
  videoInfo,
  videoThumbnail,
  videoToolsAvailable,
  type ImageOutput,
} from './media';
import { encryptToVault, type VaultEntry } from './pipeline';
import type { AttachmentRow } from './repo';
import { planDraft, type DraftPlan } from './rules';
import { kick } from './transfers';

export interface Draft {
  uri: string;
  /** Shown for documents and sent as their file name; never for photos, videos or voice. */
  name: string | undefined;
  size: number;
  sniffed: SniffedType;
  width: number | undefined;
  height: number | undefined;
  durationMs: number | undefined;
  /** A voice note recorded in the app. */
  voice: { waveform: Uint8Array } | undefined;
  /**
   * The app made this copy (picker cache, recorder): delete it when done. A document picked in
   * place (`content://`) is the user's own file and never deleted.
   */
  temporary: boolean;
  plan: DraftPlan;
}

export class SendError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SendError';
  }
}

/** Reads a picked file's type from its bytes and works out how it may be sent. */
export async function makeDraft(input: {
  uri: string;
  name?: string | null;
  width?: number;
  height?: number;
  durationMs?: number | null;
  voice?: { waveform: Uint8Array; durationMs: number };
  temporary: boolean;
}): Promise<Draft> {
  // A picked document is read where it is (`content://`, no copy; ADR 0056).
  const size = await sourceSize(input.uri).catch(() => -1);
  if (size < 0) throw new SendError('The file could not be read.');
  let sniffed = sniffMime(await readSourceAt(input.uri, 0, Math.min(SNIFF_BYTES, size)));
  if (input.voice) sniffed = asRecordedAudio(sniffed);
  let { width, height } = input;
  let durationMs = input.voice?.durationMs ?? input.durationMs ?? undefined;
  if (sniffed.category === 'video') {
    const info = await videoInfo(input.uri).catch(() => undefined);
    if (info) {
      width = info.width || width;
      height = info.height || height;
      durationMs = info.durationMs || durationMs;
    }
  }
  const plan = planDraft(
    {
      category: sniffed.category,
      mimeType: sniffed.mimeType,
      size,
      ...(durationMs ? { durationMs } : {}),
      ...(width ? { width } : {}),
      ...(height ? { height } : {}),
    },
    // Any size where files can go straight to the other phone (ADR 0056); 100 MB otherwise.
    PingdostFiles ? DIRECT_FILE_MAX_BYTES : undefined,
    { videoCompression: videoToolsAvailable },
  );
  return {
    uri: input.uri,
    name: input.name ?? undefined,
    size,
    sniffed,
    width,
    height,
    durationMs,
    voice: input.voice ? { waveform: input.voice.waveform } : undefined,
    temporary: input.temporary,
    plan,
  };
}

/** Deletes the app's own plaintext copy of a draft that is not sent. */
export function discardDraft(draft: Draft): void {
  if (draft.temporary) removeFile(draft.uri);
}

export interface SendChoice {
  compress: boolean;
  imageQuality: ImageQuality;
  caption: string;
  replyTo?: string;
  /** Forwarded from someone else's message (Phase 39, ADR 0043). */
  forwarded?: boolean;
  /**
   * **Send nearby (faster, no data)** (Phase 52): the phones in Bluetooth range get it over
   * Wi-Fi Direct even with the Internet up. With no Internet that happens anyway.
   */
  nearby?: boolean;
}

export type SendStage =
  | { stage: 'compressing'; percent: number | undefined }
  /** A big direct file: one pass through the original to commit its chunk hashes. */
  | { stage: 'preparing'; percent: number }
  | { stage: 'encrypting' };

export interface SendJob {
  result: Promise<MessageRecord>;
  /** Stops a compression in progress. */
  cancel: () => void;
}

export function sendDraft(
  conversationId: string,
  draft: Draft,
  choice: SendChoice,
  onStage: (stage: SendStage) => void,
): SendJob {
  let cancelled = false;
  let cancelVideo: (() => void) | undefined;
  const result = (async () => {
    const { engine, provider, repo, userId, deviceId } = attachmentContext();
    const made: File[] = [];
    const vault: VaultEntry[] = [];
    /** A big app-made copy moved aside to be served from; cleared once the send succeeded. */
    let kept: string | undefined;
    let moved: string | undefined;
    try {
      const category = draft.sniffed.category;
      // What is sent: the picked file where it is, or the app's compressed copy.
      let source = draft.uri;
      let size = draft.size;
      let appCopy = draft.temporary;
      let mimeType = draft.sniffed.mimeType;
      let media: Partial<MediaDetails> = {
        ...(draft.width ? { width: draft.width } : {}),
        ...(draft.height ? { height: draft.height } : {}),
        ...(draft.durationMs ? { durationMs: draft.durationMs } : {}),
        ...(draft.voice ? { waveform: draft.voice.waveform } : {}),
      };

      if (choice.compress && category === 'image') {
        onStage({ stage: 'compressing', percent: undefined });
        const out = await compressImage(draft.uri, IMAGE_PRESETS[choice.imageQuality]);
        made.push(out.file);
        source = out.file.uri;
        size = out.file.size;
        appCopy = true;
        mimeType = 'image/jpeg';
        media = { width: out.width, height: out.height };
      } else if (choice.compress && category === 'video' && draft.plan.video) {
        onStage({ stage: 'compressing', percent: 0 });
        const job = compressVideo(draft.uri, draft.plan.video, (percent) =>
          onStage({ stage: 'compressing', percent }),
        );
        cancelVideo = job.cancel;
        const out = await job.result;
        made.push(out);
        source = out.uri;
        size = out.size;
        appCopy = true;
        mimeType = 'video/mp4';
        const info = await videoInfo(out.uri).catch(() => undefined);
        media = {
          ...(info?.width ? { width: info.width } : {}),
          ...(info?.height ? { height: info.height } : {}),
          ...(info?.durationMs || draft.durationMs
            ? { durationMs: info?.durationMs || draft.durationMs }
            : {}),
        };
      }
      if (cancelled) throw new SendError('Cancelled.');

      // How it goes (ADR 0056): over the mesh with no Internet (ADR 0027), straight from this
      // phone when it is big or everyone is online, else staged on the server.
      const meshDevices =
        size < DIRECT_ONLY_BYTES
          ? await meshRecipients(
              conversationId,
              ciphertextSizeFor(size),
              useNearby.getState().fileMaxMb * 1_048_576,
            ).catch(() => null)
          : null;
      const recipients =
        meshDevices === null
          ? await engine.directRecipients(conversationId).catch(() => null)
          : null;
      // Wi-Fi Direct (Phase 52): the recipients' phones in Bluetooth range.
      const wifi = await wifiRecipients(conversationId).catch(() => []);
      const presence = useChatStore.getState().presence;
      const planWith = (inRange: typeof wifi) =>
        planSend({
          size,
          mesh: meshDevices !== null,
          recipients,
          selfUserId: userId,
          online: (id) => presence[id] === true,
          wifi: inRange,
          ...(choice.nearby ? { preferNearby: true } : {}),
        });
      let plan = planWith(wifi);
      if (plan.route === 'direct' && plan.wifi.length > 0 && !(await prepareWifi())) {
        // No group (Wi-Fi off, busy, no permission): Bluetooth within its limit, else not nearby.
        if (choice.nearby) throw new SendError(CANT_SEND_NEARBY);
        plan = planWith([]);
      }
      if (choice.nearby && (plan.route !== 'direct' || plan.wifi.length === 0)) {
        throw new SendError(CANT_SEND_NEARBY);
      }
      if (plan.route === 'refused') throw new SendError(refusalText(plan.reason));
      const wifiTo = plan.route === 'direct' ? plan.wifi : [];
      if (plan.route !== 'direct' && canSend({ size, category: 'document' }).result !== 'ok') {
        throw new SendError(
          `Even compressed, this is ${formatSize(size)}, over the ${formatSize(DEFAULT_LIMITS.attachmentMaxBytes)} limit. It can't be sent.`,
        );
      }
      const direct = plan.route === 'direct';
      const mesh = plan.route === 'mesh';
      const offers = directOffers();
      if (direct && !offers) throw new SendError('PingDost is still starting. Try again.');

      // The preview, made here before encryption (REQ §10.2); a failed one is just left out.
      let preview: ImageOutput | undefined;
      try {
        if (category === 'image') preview = await imageThumbnail(source);
        else if (category === 'video') preview = await videoThumbnail(source);
      } catch {
        preview = undefined;
      }
      if (preview) {
        made.push(preview.file);
        if (preview.file.size > THUMBNAIL_MAX_BYTES) preview = undefined;
      }
      if (cancelled) throw new SendError('Cancelled.');

      onStage({ stage: 'encrypting' });
      const thumb = preview ? await encryptToVault(provider, preview.file) : undefined;
      if (thumb) vault.push(thumb);
      let main: { attachmentId: string; encrypted: EncryptedAttachment; inVault: boolean };
      if (plan.route === 'direct' && plan.original) {
        // 100 MB and up: no copy. One pass commits the chunk hashes; pulls re-encrypt each chunk
        // from the original with the same key.
        onStage({ stage: 'preparing', percent: 0 });
        const encrypted = await prepareDirect(
          provider,
          source,
          size,
          (fraction) => onStage({ stage: 'preparing', percent: Math.floor(fraction * 100) }),
          () => cancelled,
        );
        main = { attachmentId: uuidv7(), encrypted, inVault: false };
        if (appCopy) {
          // A picker or compression copy lives in the cache, which Android may clear: keep it
          // with the documents until sharing ends.
          const target = new File(keptOriginalsDir(), main.attachmentId);
          await new File(source).move(target);
          source = target.uri;
          kept = target.uri;
          moved = target.uri;
        } else if (isContentUri(source)) {
          // Readable after a restart too, where the picker's grant allows it.
          PingdostFiles?.keepAccess(source);
        }
      } else {
        const entry = await encryptToVault(provider, source);
        vault.push(entry);
        main = { ...entry, inVault: true };
      }
      if (cancelled) throw new SendError('Cancelled.');

      const isDocument = category === 'document' || (category === 'audio' && !draft.voice);
      const route = direct ? { sourceDeviceId: deviceId } : { mesh };
      const manifest = buildManifest({
        ...route,
        attachmentId: main.attachmentId,
        encrypted: main.encrypted,
        mimeType,
        ...(isDocument && draft.name ? { fileName: draft.name } : {}),
        ...(thumb && preview
          ? {
              thumbnail: buildManifest({
                ...route,
                attachmentId: thumb.attachmentId,
                encrypted: thumb.encrypted,
                mimeType: 'image/jpeg',
                media: { width: preview.width, height: preview.height },
              }),
            }
          : {}),
        ...(choice.caption.trim() ? { caption: choice.caption.trim() } : {}),
        media,
      });

      const message = await engine.sendAttachment(conversationId, manifest, {
        // Staged uploads hold the message until the file is on the server; the mesh and direct
        // files do not.
        held: plan.route === 'staged',
        ...(choice.replyTo ? { replyTo: choice.replyTo } : {}),
        ...(choice.forwarded ? { forwarded: true } : {}),
      });
      const now = Date.now();
      const row = (
        entry: { attachmentId: string; encrypted: EncryptedAttachment },
        role: AttachmentRow['role'],
        inVault: boolean,
      ): AttachmentRow => ({
        attachmentId: entry.attachmentId,
        messageId: message.messageId,
        conversationId,
        role,
        direction: 'up',
        // A direct file is sent once its message is: the devices pull it from here.
        state: direct ? 'done' : 'transferring',
        ciphertextSize: entry.encrypted.ciphertextSize,
        transferred: direct ? entry.encrypted.ciphertextSize : 0,
        localPath: inVault ? entry.attachmentId : null,
        error: null,
        recipients: meshDevices,
        createdAt: now,
        updatedAt: now,
        via: direct ? 'direct' : mesh ? 'mesh' : null,
      });
      const rows = [
        row(main, 'file', main.inVault),
        ...(thumb ? [row(thumb, 'thumbnail', true)] : []),
      ];
      await repo.insert(rows);
      // With no Internet only the phones in range are known to be allowed.
      const allowed = recipients ?? (wifiTo.length > 0 ? wifiTo : null);
      if (direct && offers && allowed) {
        const expiresAt = Math.min(now + DIRECT_OFFER_TTL_MS, message.expiresAt ?? Infinity);
        const offer = (
          entry: { attachmentId: string; encrypted: EncryptedAttachment },
          original: boolean,
        ) => ({
          attachmentId: entry.attachmentId,
          messageId: message.messageId,
          conversationId,
          plaintextSize: entry.encrypted.plaintextSize,
          source: original ? ('original' as const) : ('vault' as const),
          sourceUri: original ? source : null,
          chunkHashes: joinHashes(entry.encrypted.chunkHashes),
          allowed,
          doneDeviceIds: [],
          expiresAt,
          stopped: false,
          createdAt: now,
          nearby: wifiTo.length > 0,
        });
        await offers.insert(offer(main, !main.inVault));
        if (thumb) await offers.insert(offer(thumb, false));
        offersChanged(message.messageId);
        if (wifiTo.length > 0) {
          // The phones in range pull over this phone's Wi-Fi Direct group; the offer goes to them
          // inside E2EE (over Bluetooth with no Internet). Thumbnail first: it is small.
          const share = (attachmentId: string) =>
            shareNearby({
              attachmentId,
              messageId: message.messageId,
              conversationId,
              to: wifiTo,
            }).catch(() => []);
          void (async () => {
            if (thumb) await share(thumb.attachmentId);
            await share(main.attachmentId);
          })();
        }
      }
      if (mesh) await sendMeshRows(rows);
      vault.length = 0; // kept: the rows point at them now
      kept = undefined;
      discardDraft(draft);
      void kick();
      return message;
    } catch (error) {
      if (error instanceof PrepareCancelled) throw new SendError('Cancelled.');
      throw error;
    } finally {
      // `move` points the File at its new place: the kept copy is never in this sweep.
      for (const file of made) if (file.uri !== moved) removeFile(file);
      for (const entry of vault) removeFile(entry.file);
      // A kept copy whose send failed is not shared after all.
      if (kept) removeFile(kept);
    }
  })();
  return {
    result,
    cancel: () => {
      cancelled = true;
      cancelVideo?.();
    },
  };
}
