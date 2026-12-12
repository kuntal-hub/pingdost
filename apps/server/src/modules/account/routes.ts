/**
 * Account module: `GET/PATCH /v1/me`, the profile picture (`PUT/DELETE /v1/me/avatar`, ADR
 * 0057), exact username lookup and people search (Phases 5–6, 38). Group names and pictures are
 * not here: they are E2EE group content.
 */
import type { FastifyPluginCallback, preHandlerAsyncHookHandler } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';

import {
  DeleteAccountRequestSchema,
  MeResponseSchema,
  UpdateMeRequestSchema,
  UploadAvatarRequestSchema,
  UserLookupResponseSchema,
  UserSearchQuerySchema,
  UserSearchResponseSchema,
  IdSchema,
  UsernameSchema,
  type MeResponse,
  type UpdateMeRequest,
  type UserLookupResponse,
} from '@pingdost/shared-types';

import type { AccountDeletion } from './deletion';
import { searchWordsOf, type UserSearch } from './search';
import type { Clock } from '../../infra/clock';
import { WindowCounter } from '../../infra/counters';
import { AppError } from '../../infra/errors';
import type { RouteLimits } from '../../infra/rate-limits';
import type { Budget } from '../../infra/throttles';
import { authOf } from '../auth/guard';
import { DEFAULT_PRIVACY, type AuthCollections, type UserDoc } from '../auth/repo';
import { contextOf } from '../auth/routes';
import type { AvatarService } from '../avatars/service';
import { privacyOf } from '../avatars/visibility';

export interface AccountRoutesOptions {
  collections: AuthCollections;
  authenticate: preHandlerAsyncHookHandler;
  limits: RouteLimits;
  clock: Clock;
  lookupBudget: Budget;
  /** Profile pictures (ADR 0057). */
  avatars: AvatarService;
  /** After a user changed their privacy preferences (the presence cache). */
  onPrivacyChanged?: (userId: string) => void;
  /** Account deletion (ADR 0036). */
  deletion: AccountDeletion;
  /** People search (Phase 38). */
  search: UserSearch;
}

export function toMe(user: UserDoc, avatars: Pick<AvatarService, 'ownUrl'>): MeResponse {
  return {
    userId: user._id,
    username: user.username,
    email: user.email,
    status: user.status,
    authProviders: user.authProviders,
    displayName: user.displayName,
    avatarUrl: avatars.ownUrl(user),
    avatarPrivacy: privacyOf(user),
    // Accounts made before a preference existed get its default.
    privacy: { ...DEFAULT_PRIVACY, ...user.privacy },
    accountIdentityKey: user.accountIdentityKey,
    createdAt: user.createdAt.getTime(),
  };
}

export const accountRoutes: FastifyPluginCallback<AccountRoutesOptions> = (
  fastify,
  options,
  done,
) => {
  const app = fastify.withTypeProvider<ZodTypeProvider>();
  const { collections, authenticate, limits, clock, avatars } = options;
  const lookups = new WindowCounter(
    options.lookupBudget.limit,
    options.lookupBudget.windowMs,
    clock,
  );

  async function currentUser(userId: string): Promise<UserDoc> {
    const user = await collections.users.findOne({ _id: userId });
    if (!user) throw new AppError('UNAUTHENTICATED');
    return user;
  }

  function changes(user: UserDoc, input: UpdateMeRequest): Record<string, unknown> {
    const set: Record<string, unknown> = {};
    if (input.displayName !== undefined) {
      set.displayName = input.displayName;
      set.searchWords = searchWordsOf(input.displayName);
    }
    if (input.avatarPrivacy) set.avatarPrivacy = avatars.privacyUpdate(user, input.avatarPrivacy);
    for (const [name, value] of Object.entries(input.privacy ?? {})) {
      if (value !== undefined) set[`privacy.${name}`] = value;
    }
    return set;
  }

  /** Someone's public profile as `viewerId` sees it. */
  async function profileFor(user: UserDoc, viewerId: string): Promise<UserLookupResponse> {
    return {
      userId: user._id,
      username: user.username!,
      displayName: user.displayName,
      avatarUrl: await avatars.urlFor(user, viewerId),
    };
  }

  app.get(
    '/v1/me',
    {
      config: { rateLimit: limits.me },
      preHandler: authenticate,
      schema: { response: { 200: MeResponseSchema } },
    },
    async (request) => toMe(await currentUser(authOf(request).userId), avatars),
  );

  app.patch(
    '/v1/me',
    {
      config: { rateLimit: limits.meUpdate },
      preHandler: authenticate,
      schema: { body: UpdateMeRequestSchema, response: { 200: MeResponseSchema } },
    },
    async (request) => {
      const { userId } = authOf(request);
      const user = await collections.users.findOneAndUpdate(
        { _id: userId },
        {
          $set: {
            ...changes(await currentUser(userId), request.body),
            updatedAt: new Date(clock.now()),
          },
        },
        { returnDocument: 'after' },
      );
      if (!user) throw new AppError('UNAUTHENTICATED');
      if (request.body.privacy) options.onPrivacyChanged?.(userId);
      if (request.body.avatarPrivacy) avatars.changed(userId);
      return toMe(user, avatars);
    },
  );

  // The profile picture (ADR 0057): both sizes in one request, made by the app.
  app.put(
    '/v1/me/avatar',
    {
      config: { rateLimit: limits.avatarChange },
      preHandler: authenticate,
      schema: { body: UploadAvatarRequestSchema, response: { 200: MeResponseSchema } },
    },
    async (request) => {
      const { userId } = authOf(request);
      return toMe(await avatars.upload(userId, request.body), avatars);
    },
  );

  app.delete(
    '/v1/me/avatar',
    {
      config: { rateLimit: limits.avatarChange },
      preHandler: authenticate,
      schema: { response: { 200: MeResponseSchema } },
    },
    async (request) => toMe(await avatars.remove(authOf(request).userId), avatars),
  );

  app.get(
    '/v1/users/by-username/:username',
    {
      config: { rateLimit: limits.userLookup },
      preHandler: authenticate,
      schema: {
        params: z.object({ username: UsernameSchema }),
        response: { 200: UserLookupResponseSchema },
      },
    },
    async (request) => {
      const viewerId = authOf(request).userId;
      const budget = lookups.hit(viewerId);
      if (!budget.allowed) {
        throw new AppError('RATE_LIMITED', { retryAfterSeconds: budget.retryAfterSeconds });
      }
      // Exact match only (ARCHITECTURE A2): no prefix or fuzzy search.
      const user = await collections.users.findOne({
        username: request.params.username,
        status: 'active',
      });
      if (!user?.username) throw new AppError('NOT_FOUND');
      return profileFor(user, viewerId);
    },
  );

  // People search (Phase 38, ADR 0042): name and username prefixes, whole emails only.
  app.get(
    '/v1/users/search',
    {
      config: { rateLimit: limits.userSearch },
      preHandler: authenticate,
      schema: { querystring: UserSearchQuerySchema, response: { 200: UserSearchResponseSchema } },
    },
    async (request) => ({
      results: await options.search.search(authOf(request).userId, request.query.q),
    }),
  );

  // The profile behind a user ID, e.g. of someone who started a chat (ADR 0012). IDs are
  // random UUIDv7s learned only from messages, so this cannot enumerate accounts.
  app.get(
    '/v1/users/:userId',
    {
      config: { rateLimit: limits.userProfile },
      preHandler: authenticate,
      schema: {
        params: z.object({ userId: IdSchema }),
        response: { 200: UserLookupResponseSchema },
      },
    },
    async (request) => {
      const user = await collections.users.findOne({
        _id: request.params.userId,
        status: 'active',
      });
      if (!user?.username) throw new AppError('NOT_FOUND');
      return profileFor(user, authOf(request).userId);
    },
  );

  // Deleting the account (ADR 0036): a code to the account's email, then the deletion.
  app.post(
    '/v1/me/delete/code',
    { config: { rateLimit: limits.accountDelete }, preHandler: authenticate },
    async (request, reply) => {
      await options.deletion.sendCode(authOf(request).userId);
      return reply.code(204).send();
    },
  );

  app.post(
    '/v1/me/delete',
    {
      config: { rateLimit: limits.accountDelete },
      preHandler: authenticate,
      schema: { body: DeleteAccountRequestSchema },
    },
    async (request, reply) => {
      await options.deletion.delete(authOf(request).userId, request.body.otp, contextOf(request));
      return reply.code(204).send();
    },
  );

  done();
};
