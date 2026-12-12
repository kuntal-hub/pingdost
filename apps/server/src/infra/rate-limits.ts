/**
 * Per-route budgets for `@fastify/rate-limit` (in-memory store, keyed by client IP). Per-account
 * and per-email throttles live in the services (`AuthThrottleSettings`).
 */
const MINUTE = 60_000;
const HOUR = 3_600_000;

export interface RouteLimit {
  max: number;
  /** Milliseconds. */
  timeWindow: number;
}

export const DEFAULT_ROUTE_LIMITS = {
  register: { max: 10, timeWindow: HOUR },
  verifyEmail: { max: 30, timeWindow: 15 * MINUTE },
  resendOtp: { max: 10, timeWindow: HOUR },
  login: { max: 30, timeWindow: 15 * MINUTE },
  refresh: { max: 60, timeWindow: 15 * MINUTE },
  logout: { max: 60, timeWindow: 15 * MINUTE },
  forgotPassword: { max: 10, timeWindow: HOUR },
  resetPassword: { max: 30, timeWindow: 15 * MINUTE },
  changePassword: { max: 10, timeWindow: 15 * MINUTE },
  google: { max: 30, timeWindow: 15 * MINUTE },
  googleComplete: { max: 10, timeWindow: 15 * MINUTE },
  /** Checked while typing a new username, after a short pause (Phase 34). */
  usernameAvailability: { max: 120, timeWindow: 15 * MINUTE },
  me: { max: 300, timeWindow: 15 * MINUTE },
  meUpdate: { max: 60, timeWindow: 15 * MINUTE },
  userLookup: { max: 60, timeWindow: 15 * MINUTE },
  userProfile: { max: 300, timeWindow: 15 * MINUTE },
  /** Uploading or removing the profile picture (ADR 0057). */
  avatarChange: { max: 20, timeWindow: 15 * MINUTE },
  /** Profile pictures; clients cache each one, so a busy chat list costs one fetch per face. */
  avatarImage: { max: 3_000, timeWindow: 15 * MINUTE },
  /** Deleting the account: the code email and the confirmation (ADR 0036). */
  accountDelete: { max: 10, timeWindow: HOUR },
  deviceChallenge: { max: 30, timeWindow: 15 * MINUTE },
  deviceRegister: { max: 10, timeWindow: 15 * MINUTE },
  devicesList: { max: 120, timeWindow: 15 * MINUTE },
  deviceRevoke: { max: 30, timeWindow: 15 * MINUTE },
  keysUpload: { max: 60, timeWindow: 15 * MINUTE },
  keysCount: { max: 120, timeWindow: 15 * MINUTE },
  keysDirectory: { max: 300, timeWindow: 15 * MINUTE },
  keysClaim: { max: 120, timeWindow: 15 * MINUTE },
  blocksList: { max: 120, timeWindow: 15 * MINUTE },
  blocksChange: { max: 60, timeWindow: 15 * MINUTE },
  circleRead: { max: 300, timeWindow: 15 * MINUTE },
  userSearch: { max: 600, timeWindow: 15 * MINUTE },
  circleChange: { max: 120, timeWindow: 15 * MINUTE },
  reports: { max: 10, timeWindow: HOUR },
  pushToken: { max: 30, timeWindow: 15 * MINUTE },
  groupsCreate: { max: 20, timeWindow: HOUR },
  groupsRead: { max: 300, timeWindow: 15 * MINUTE },
  groupsChange: { max: 120, timeWindow: 15 * MINUTE },
  attachmentsCreate: { max: 60, timeWindow: 15 * MINUTE },
  attachmentsRead: { max: 600, timeWindow: 15 * MINUTE },
  attachmentsAck: { max: 600, timeWindow: 15 * MINUTE },
  /** Part uploads (about 1 MiB each): a 100 MB file is about 100 parts. */
  attachmentParts: { max: 3_000, timeWindow: 15 * MINUTE },
  attachmentBlob: { max: 600, timeWindow: 15 * MINUTE },
  /** WebSocket upgrades; frames on an open socket have their own per-socket limits. */
  wsConnect: { max: 60, timeWindow: 15 * MINUTE },
  /** Web pairing (ADR 0019): a QR lives 2 minutes and is refreshed before it expires. */
  pairingCreate: { max: 30, timeWindow: 15 * MINUTE },
  /** About one poll every 2 s per open pairing screen. */
  pairingPoll: { max: 900, timeWindow: 15 * MINUTE },
  pairingComplete: { max: 30, timeWindow: 15 * MINUTE },
  pairingInspect: { max: 60, timeWindow: 15 * MINUTE },
  pairingApprove: { max: 30, timeWindow: 15 * MINUTE },
  /** Replacing the primary phone (ADR 0022). The new phone polls about every 2 s. */
  transferStart: { max: 10, timeWindow: HOUR },
  transferPoll: { max: 900, timeWindow: 15 * MINUTE },
  transferList: { max: 120, timeWindow: 15 * MINUTE },
  transferDecide: { max: 30, timeWindow: 15 * MINUTE },
  transferComplete: { max: 30, timeWindow: 15 * MINUTE },
  replaceOtp: { max: 10, timeWindow: HOUR },
  replace: { max: 20, timeWindow: HOUR },
  metrics: { max: 120, timeWindow: 15 * MINUTE },
  /** One fetch per call (ADR 0028), plus retries. */
  turnCredentials: { max: 60, timeWindow: 15 * MINUTE },
} satisfies Record<string, RouteLimit>;

export type RouteLimitName = keyof typeof DEFAULT_ROUTE_LIMITS;
export type RouteLimits = Record<RouteLimitName, RouteLimit>;
