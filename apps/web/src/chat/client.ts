// What the web UI talks to (ADR 0020): one interface whether this tab runs the engine (the
// leader) or another tab does (a follower, over BroadcastChannel). The methods are the
// engine's own, so both sides behave the same, plus the leader's attachment transfers
// (ADR 0021), which run next to the engine.
import type { SendFileOptions, TransferStatus } from '@/attachments/transfers';
import type { DirectSnapshot } from '@/direct/runtime';
import type {
  ConversationEvent,
  EngineEvent,
  GameEventRecord,
  HistorySyncStatus,
  MessageEngine,
} from '@pingdost/message-engine';
import type { IncomingCallSignal } from '@pingdost/protocol';

export const ENGINE_METHODS = [
  'listConversations',
  'getConversation',
  'getMessage',
  'listMessages',
  'messageInfo',
  'search',
  'getGroup',
  'contact',
  'openDirectConversation',
  'sendText',
  'retry',
  'markRead',
  'editMessage',
  'deleteForEveryone',
  'deleteManyForEveryone',
  'forwardText',
  'react',
  'deleteForMe',
  'deleteConversation',
  'setArchived',
  'setPinned',
  'setMuted',
  'createGroup',
  'addGroupMembers',
  'removeGroupMember',
  'leaveGroup',
  'setGroupRole',
  'updateGroupInfo',
  'refreshDevices',
  'markVerified',
  'setTyping',
  'attachmentRecipients',
  'sendAttachment',
  'releaseAttachment',
  'historySyncStatus',
  'syncHistory',
  'pauseHistorySync',
  'resumeHistorySync',
  'loadOlderFromPhone',
  'callDevices',
  'sendCallSignal',
  'callHistory',
  'recordCall',
  'clearCallHistory',
  // Games (ADR 0049).
  'sendGameEvent',
  'getGame',
  'listGames',
  'listGameEvents',
] as const satisfies readonly (keyof MessageEngine)[];

export type EngineMethod = (typeof ENGINE_METHODS)[number];

/** The leader tab's own calls, besides the engine's. */
export interface LeaderApi {
  /**
   * Watches these users' presence for one part of the app (key: the open chat by default, or
   * the Games page); the leader watches all parts' users together.
   */
  watchPresence(userIds: string[], key?: string): Promise<void>;
  /** Fetches a message's file (or preview) into this browser's cache. */
  downloadAttachment(messageId: string, role?: 'file' | 'thumbnail'): Promise<void>;
  /** Compresses (images), encrypts and sends a file; throws `SendFileError` with the reason. */
  sendFile(conversationId: string, file: File, options: SendFileOptions): Promise<void>;
  /**
   * Sends a cached file again as a new attachment to each chat (Phase 39); false when the file
   * is not in this browser.
   */
  forwardFile(messageId: string, conversationIds: string[], forwarded: boolean): Promise<boolean>;
  retryUpload(messageId: string): Promise<void>;
  transfers(): Promise<TransferStatus[]>;
  /** Trims the cache to its limit (after the limit changed); returns the bytes freed. */
  applyCacheLimit(): Promise<number>;
  clearCache(): Promise<number>;
  /**
   * Clears a chat in this browser (CHANGES 2026-12-06): every message but `keep`, and the cached
   * files of what goes; the chat stays. Returns the removed message IDs.
   */
  clearChat(conversationId: string, keep: string[]): Promise<string[]>;
  /** Direct files (ADR 0056, Phase 51): what comes in and what this browser shares. */
  directSnapshot(): Promise<DirectSnapshot>;
  pauseDirect(attachmentId: string): Promise<void>;
  /** Starts a paused or failed direct download again (Resume, Retry). */
  resumeDirect(attachmentId: string): Promise<void>;
  /** Stops a direct download and deletes what was stored. */
  cancelDirect(attachmentId: string): Promise<void>;
  stopSharing(attachmentId: string): Promise<void>;
  /** The user gave a tab access to a shared file's original again. */
  allowAccess(attachmentId: string): Promise<void>;
}

export const LEADER_METHODS = [
  'watchPresence',
  'downloadAttachment',
  'sendFile',
  'forwardFile',
  'retryUpload',
  'transfers',
  'applyCacheLimit',
  'clearCache',
  'clearChat',
  'directSnapshot',
  'pauseDirect',
  'resumeDirect',
  'cancelDirect',
  'stopSharing',
  'allowAccess',
] as const satisfies readonly (keyof LeaderApi)[];

export type ClientMethod = EngineMethod | (typeof LEADER_METHODS)[number];

export type ChatApi = Pick<MessageEngine, EngineMethod> & LeaderApi;

export interface ChatEvents {
  subscribe(conversationId: string, listener: (event: ConversationEvent) => void): () => void;
  onListChanged(listener: () => void): () => void;
  onEngineEvent(listener: (event: EngineEvent) => void): () => void;
  onHistorySync(listener: (status: HistorySyncStatus) => void): () => void;
  onTransfer(listener: (status: TransferStatus) => void): () => void;
  /** E2EE call signals for this device (ADR 0028), in every tab. */
  onCallSignal(listener: (signal: IncomingCallSignal) => void): () => void;
  /** Every game event stored here, sent or received (ADR 0049). */
  onGameEvent(listener: (event: GameEventRecord) => void): () => void;
  /** Direct files changed (progress, offers), as a whole snapshot. */
  onDirect(listener: (snapshot: DirectSnapshot) => void): () => void;
}

export type ChatClient = ChatApi & ChatEvents;

/** An error as it crosses between tabs (structured clone keeps only plain data). */
export interface WireError {
  name: string;
  message: string;
  code?: string;
}

export function toWireError(error: unknown): WireError {
  if (error instanceof Error) {
    const { code } = error as { code?: unknown };
    return {
      name: error.name,
      message: error.message,
      ...(typeof code === 'string' ? { code } : {}),
    };
  }
  return { name: 'Error', message: String(error) };
}

export class RemoteError extends Error {
  readonly code: string | undefined;

  constructor(wire: WireError) {
    super(wire.message);
    this.name = wire.name;
    this.code = wire.code;
  }
}
