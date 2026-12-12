/**
 * `GET /v1/avatars/:userId/:version[/thumb]?for=&sig=` (ADR 0057): a profile picture for the
 * viewer its path was signed for, with no session (an `<img>` or expo-image sends none). The
 * owner's setting is checked on every fetch. A picture never changes under its path, so
 * clients keep it for a year; `private` keeps shared caches out, since the answer depends on
 * the viewer. Anything refused is a plain 404 that is not cached.
 */
import type { FastifyPluginCallback, FastifyReply } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';

import { IdSchema } from '@pingdost/shared-types';

import type { AvatarService } from './service';
import type { AvatarVariant } from './store';
import { AppError } from '../../infra/errors';
import type { RouteLimits } from '../../infra/rate-limits';

export interface AvatarRoutesOptions {
  avatars: AvatarService;
  limits: RouteLimits;
}

const VersionSchema = z.string().regex(/^[A-Za-z0-9_-]{16}$/);

export const avatarRoutes: FastifyPluginCallback<AvatarRoutesOptions> = (
  fastify,
  options,
  done,
) => {
  const app = fastify.withTypeProvider<ZodTypeProvider>();
  const { avatars, limits } = options;
  const query = z.object({ for: IdSchema, sig: z.string().min(1).max(64) });
  const params = z.object({ userId: IdSchema, version: VersionSchema });

  async function serve(
    variant: AvatarVariant,
    request: {
      params: z.infer<typeof params>;
      query: z.infer<typeof query>;
      headers: { 'if-none-match'?: string | undefined };
    },
    reply: FastifyReply,
  ) {
    const { userId, version } = request.params;
    const image = await avatars.image(
      userId,
      version,
      variant,
      request.query.for,
      request.query.sig,
    );
    if (!image) {
      void reply.header('cache-control', 'no-store');
      throw new AppError('NOT_FOUND');
    }
    void reply
      .header('cache-control', 'private, max-age=31536000, immutable')
      .header('etag', image.etag)
      .header('x-content-type-options', 'nosniff');
    if (request.headers['if-none-match'] === image.etag) return reply.code(304).send();
    return reply.type(image.type).header('content-length', image.bytes.length).send(image.bytes);
  }

  app.get(
    '/v1/avatars/:userId/:version',
    { config: { rateLimit: limits.avatarImage }, schema: { params, querystring: query } },
    (request, reply) => serve('full', request, reply),
  );

  app.get(
    '/v1/avatars/:userId/:version/thumb',
    { config: { rateLimit: limits.avatarImage }, schema: { params, querystring: query } },
    (request, reply) => serve('thumb', request, reply),
  );

  done();
};
