/** Account and profile DTOs: `/v1/me`, `/v1/users/*` (Phases 5–6). */
import { z } from 'zod';

import {
  AuthProviderSchema,
  EmailSchema,
  OtpSchema,
  UsernameSchema,
  UserStatusSchema,
} from './auth';
import { EpochMsSchema, IdSchema } from './common';

export const DisplayNameSchema = z.string().trim().min(1).max(64);

/** Clients honour these; the server only stores them (it enforces only `lastSeen`). */
export const PrivacyPrefsSchema = z.object({
  /** Off: no read receipts are sent, and other people's are not shown (reciprocal). */
  readReceipts: z.boolean(),
  /** Off: this account's devices send no delivery receipts (Phase 11). */
  deliveryReceipts: z.boolean(),
  typingIndicators: z.boolean(),
  lastSeen: z.boolean(),
  /** People search (Phase 38) may find this account by username or name prefix. Exact
   *  usernames always work. */
  findByName: z.boolean().default(true),
  /** People search may find this account by its whole email address (never shown). */
  findByEmail: z.boolean().default(true),
});
export type PrivacyPrefs = z.infer<typeof PrivacyPrefsSchema>;

/*
 * Profile pictures (ADR 0057). The app crops a picture square, scales it down to at most
 * 500×500 (never up) and makes a thumbnail of at most 100×100 from that, both WebP (JPEG where a
 * browser cannot encode WebP). The server checks both and keeps them on its own disk.
 */
/** The largest side of a profile picture, in pixels. */
export const AVATAR_SIZE = 500;
/** The largest side of its thumbnail, in pixels. */
export const AVATAR_THUMB_SIZE = 100;
export const AVATAR_MAX_BYTES = 256 * 1_024;
export const AVATAR_THUMB_MAX_BYTES = 32 * 1_024;
/** Encoder quality (0–1): high enough that the eye sees no loss, far smaller than lossless. */
export const AVATAR_QUALITY = 0.85;
/** Pictures shown at most this big (dp or CSS px) use the thumbnail. */
export const AVATAR_THUMB_MAX_DISPLAY = 56;
/** People one "only" or "except" list can hold (a circle's size). */
export const AVATAR_PEOPLE_MAX = 1_000;

/**
 * Who sees the profile picture. Everyone else sees initials. Blocked people never see it.
 * - `everyone`: anyone who finds the account.
 * - `circle`: people in the circle.
 * - `circle_except`: people in the circle, except those in `except`.
 * - `only`: just the people in `only`, while they are in the circle.
 * - `nobody`: only the account's own devices.
 */
export const AvatarVisibilitySchema = z.enum([
  'everyone',
  'circle',
  'circle_except',
  'only',
  'nobody',
]);
export type AvatarVisibility = z.infer<typeof AvatarVisibilitySchema>;

export const AvatarPrivacySchema = z.object({
  visibility: AvatarVisibilitySchema,
  /** Used by `only`; kept while another choice is active. */
  only: z.array(IdSchema).max(AVATAR_PEOPLE_MAX),
  /** Used by `circle_except`; kept while another choice is active. */
  except: z.array(IdSchema).max(AVATAR_PEOPLE_MAX),
});
export type AvatarPrivacy = z.infer<typeof AvatarPrivacySchema>;

export const DEFAULT_AVATAR_PRIVACY: AvatarPrivacy = {
  visibility: 'everyone',
  only: [],
  except: [],
};

/**
 * The sides of a profile picture cut as a `side`×`side` square: at most `AVATAR_SIZE`, and its
 * thumbnail at most `AVATAR_THUMB_SIZE`, made from the picture. Smaller ones are never enlarged.
 */
export function avatarSizes(side: number): { full: number; thumb: number } {
  const full = Math.max(1, Math.min(Math.floor(side), AVATAR_SIZE));
  return { full, thumb: Math.min(full, AVATAR_THUMB_SIZE) };
}

/** The biggest centred square of a `width`×`height` picture. */
export function centredSquare(
  width: number,
  height: number,
): { originX: number; originY: number; side: number } {
  const side = Math.min(width, height);
  return {
    originX: Math.floor((width - side) / 2),
    originY: Math.floor((height - side) / 2),
    side,
  };
}

/** Bytes in a base64 string (padding counted off). */
export function base64ByteLength(base64: string): number {
  const padding = base64.endsWith('==') ? 2 : base64.endsWith('=') ? 1 : 0;
  return Math.floor((base64.length * 3) / 4) - padding;
}

/**
 * A profile picture as one viewer may load it: a path on the API, signed for that viewer
 * (`/v1/avatars/<user>/<version>?for=<viewer>&sig=<sig>`). Resolve it with `avatarImageUrl`.
 * Null when there is no picture or the viewer may not see it.
 */
export const AvatarUrlSchema = z.string().startsWith('/v1/avatars/').max(512);

// GET /v1/me
export const MeResponseSchema = z.object({
  userId: IdSchema,
  username: UsernameSchema.nullable(),
  email: EmailSchema,
  status: UserStatusSchema,
  authProviders: z.array(AuthProviderSchema),
  displayName: DisplayNameSchema.nullable(),
  avatarUrl: AvatarUrlSchema.nullable(),
  avatarPrivacy: AvatarPrivacySchema,
  privacy: PrivacyPrefsSchema,
  /** Public Ed25519 account identity key (ADR 0003), once the primary device set it. */
  accountIdentityKey: z.string().nullable(),
  createdAt: EpochMsSchema,
});
export type MeResponse = z.infer<typeof MeResponseSchema>;

// PATCH /v1/me → MeResponse
export const UpdateMeRequestSchema = z.object({
  displayName: DisplayNameSchema.nullable().optional(),
  /** Who sees the profile picture; the lists replace the stored ones when given. */
  avatarPrivacy: AvatarPrivacySchema.partial().optional(),
  privacy: PrivacyPrefsSchema.partial().optional(),
});
export type UpdateMeRequest = z.infer<typeof UpdateMeRequestSchema>;

// PUT /v1/me/avatar → MeResponse; DELETE /v1/me/avatar → MeResponse (ADR 0057)
export const UploadAvatarRequestSchema = z.object({
  /** The picture: square, at most `AVATAR_SIZE` a side, WebP or JPEG, base64. */
  full: z.base64().max(Math.ceil(AVATAR_MAX_BYTES / 3) * 4),
  /** Its thumbnail, made from `full`: square, at most `AVATAR_THUMB_SIZE` a side, same type. */
  thumb: z.base64().max(Math.ceil(AVATAR_THUMB_MAX_BYTES / 3) * 4),
});
export type UploadAvatarRequest = z.infer<typeof UploadAvatarRequestSchema>;

// POST /v1/me/delete/code → 204 (emails a code); POST /v1/me/delete → 204 (ADR 0036)
export const DeleteAccountRequestSchema = z.object({ otp: OtpSchema });
export type DeleteAccountRequest = z.infer<typeof DeleteAccountRequestSchema>;

// GET /v1/users/by-username/:username (exact match only)
export const UserLookupResponseSchema = z.object({
  userId: IdSchema,
  username: UsernameSchema,
  displayName: DisplayNameSchema.nullable(),
  avatarUrl: AvatarUrlSchema.nullable(),
});
export type UserLookupResponse = z.infer<typeof UserLookupResponseSchema>;

/**
 * Where to load a picture from. A profile picture's signed path (`AvatarUrlSchema`) goes to the
 * API this app talks to, as the full picture or, for small sizes, its thumbnail; anything else
 * (a group picture's `data:` URI) is returned as it is.
 */
export function avatarImageUrl(url: string, apiBaseUrl: string, displaySize: number): string {
  if (!url.startsWith('/v1/avatars/')) return url;
  const query = url.indexOf('?');
  const path = query < 0 ? url : url.slice(0, query);
  const search = query < 0 ? '' : url.slice(query);
  const variant = displaySize <= AVATAR_THUMB_MAX_DISPLAY ? '/thumb' : '';
  return `${apiBaseUrl.replace(/\/+$/, '')}${path}${variant}${search}`;
}
