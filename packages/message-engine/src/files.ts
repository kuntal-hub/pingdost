/**
 * Direct file transfer signaling (ADR 0056). Signals are `FileTransferSignal` Contents over
 * the ephemeral channel: Olm between the pulling device and the file's source device, relayed
 * in memory by the server and never stored there.
 *
 * - Every signal names the requesting and the source device; one whose pair is not the
 *   envelope's sender and this device is dropped, so it can't be replayed into another pull.
 * - A signal names its conversation. The other side must belong to it: this user's own
 *   device, the peer of a direct chat (in the circle), or a current member of the group.
 *   Blocked users never. Whether that device may have the particular file is the source's
 *   decision (`@pingdost/file-transfer` offers).
 */
import {
  fileSignalFromProto,
  fileSignalToProto,
  PacketFlag,
  type FileSignalData,
  type IncomingFileSignal,
} from '@pingdost/protocol';
import { Listeners, type SendResult } from '@pingdost/transport';

import type { EngineCore } from './core';
import { isMember } from './groups/state';
import type { EphemeralChannel, EphemeralContent } from './sync/channel';

const NOT_ALLOWED: SendResult = { ok: false, code: 'NOT_ALLOWED', retryable: false };

export class FileSignals {
  readonly #listeners = new Listeners<[IncomingFileSignal]>();

  constructor(
    private readonly core: EngineCore,
    private readonly channel: EphemeralChannel,
  ) {}

  /** Whether `userId` belongs to `conversationId` as this device knows it. */
  async mayShare(userId: string, conversationId: string): Promise<boolean> {
    const { core } = this;
    if (userId === core.self.userId) return true;
    if (core.isBlocked(userId)) return false;
    const conversation = await core.store.getConversation(conversationId);
    if (!conversation) return false;
    if (conversation.kind === 'direct') {
      return conversation.peerUserId === userId && !core.outsideCircle(userId);
    }
    const group = await core.store.getGroup(conversationId);
    return group !== undefined && !group.left && isMember(group, userId);
  }

  /** Encrypts one signal for one device of `userId` and relays it. Never throws. */
  async send(userId: string, deviceId: string, signal: FileSignalData): Promise<SendResult> {
    const { core } = this;
    const self = core.self.deviceId;
    if (deviceId === self) return NOT_ALLOWED;
    const bound =
      (signal.requesterDeviceId === self && signal.sourceDeviceId === deviceId) ||
      (signal.sourceDeviceId === self && signal.requesterDeviceId === deviceId);
    if (!bound) return { ok: false, code: 'INVALID', retryable: false };
    if (!(await this.mayShare(userId, signal.conversationId))) return NOT_ALLOWED;
    const lookup = await core.directoryFor(userId, core.settings.directoryMaxAgeMs);
    const device =
      lookup.status === 'ok'
        ? lookup.record.devices.find((d) => d.deviceId === deviceId)
        : undefined;
    if (!device) return { ok: false, code: 'UNKNOWN_DEVICE', retryable: false };
    // A request to an offline source gets its user a content-free `file` push.
    return this.channel.sendTo(
      userId,
      device,
      { case: 'fileTransfer', value: fileSignalToProto(signal) },
      signal.type === 'request' ? PacketFlag.FILE : 0,
    );
  }

  on(listener: (signal: IncomingFileSignal) => void): () => void {
    return this.#listeners.add(listener);
  }

  /** Ephemeral content that is not history sync. */
  async handle({ content, sender }: EphemeralContent): Promise<void> {
    const { core } = this;
    const body = content.body;
    if (body.case !== 'fileTransfer') return;
    const signal = fileSignalFromProto(body.value);
    if (!signal) return;
    const self = core.self.deviceId;
    const from = sender.deviceId;
    const bound =
      (signal.requesterDeviceId === from && signal.sourceDeviceId === self) ||
      (signal.sourceDeviceId === from && signal.requesterDeviceId === self);
    if (!bound) {
      core.log('warn', 'file signal for other devices dropped');
      return;
    }
    if (!(await this.mayShare(sender.userId, signal.conversationId))) {
      core.log('warn', 'file signal outside its conversation dropped');
      return;
    }
    this.#listeners.emit({ fromUserId: sender.userId, fromDeviceId: from, signal });
  }
}
