/**
 * The Fastify modular monolith (ARCHITECTURE A2). `buildApp` only wires plugins: the caller
 * owns the dependencies (Mongo, Redis, email, logger) and closes them after `app.close()`.
 */
import { randomUUID } from 'node:crypto';
import { resolve } from 'node:path';

import cors from '@fastify/cors';
import rateLimit from '@fastify/rate-limit';
import websocket from '@fastify/websocket';
import Fastify, { type FastifyBaseLogger, type FastifyInstance } from 'fastify';
import { serializerCompiler, validatorCompiler } from 'fastify-type-provider-zod';
import type { JWTVerifyGetKey } from 'jose';
import type { Logger } from 'pino';

import type { ServerConfig } from '@pingdost/config';
import { limitsFor } from '@pingdost/protocol';
import { PAIRING_SECRET_HEADER, type PushProvider } from '@pingdost/shared-types';

import { systemClock, type Clock } from './infra/clock';
import { AppError, registerErrorHandling } from './infra/errors';
import { Metrics } from './infra/metrics';
import { ensureIndexes, type IndexSetup, type Mongo } from './infra/mongo';
import { DEFAULT_ROUTE_LIMITS, type RouteLimits } from './infra/rate-limits';
import type { RedisHandle } from './infra/redis';
import { schedulerIndexes } from './infra/scheduler';
import { Hasher } from './infra/secrets';
import { DEFAULT_THROTTLES, type ThrottleSettings } from './infra/throttles';
import { TtlCache } from './infra/ttl-cache';
import { AccountDeletion } from './modules/account/deletion';
import { accountRoutes } from './modules/account/routes';
import { UserSearch, userSearchIndexes } from './modules/account/search';
import { createAttachmentService } from './modules/attachments';
import { attachmentRoutes } from './modules/attachments/routes';
import { attachmentIndexes, type AttachmentSettings } from './modules/attachments/service';
import type { AttachmentStore } from './modules/attachments/store/types';
import { GoogleVerifier } from './modules/auth/google';
import { createAuthGuard } from './modules/auth/guard';
import { PasswordHasher } from './modules/auth/passwords';
import { authCollections, authIndexes } from './modules/auth/repo';
import { authRoutes } from './modules/auth/routes';
import { AuthService } from './modules/auth/service';
import { AccessTokens } from './modules/auth/tokens';
import { avatarRoutes } from './modules/avatars/routes';
import { AvatarService } from './modules/avatars/service';
import { FsAvatarStore, type AvatarStore } from './modules/avatars/store';
import { AvatarSigner } from './modules/avatars/visibility';
import { callRoutes } from './modules/calls/routes';
import { circleRoutes } from './modules/circles/routes';
import { circleIndexes, CircleService } from './modules/circles/service';
import {
  MongoMailbox,
  pendingEnvelopeIndexes,
  type MongoMailboxStore,
} from './modules/delivery/mongo-store';
import { MailboxQuota } from './modules/delivery/quota';
import { RedisMailbox } from './modules/delivery/redis-store';
import { DeliveryService } from './modules/delivery/service';
import { mailboxSettings, type MailboxSettings } from './modules/delivery/settings';
import {
  primaryTransferIndexes,
  primaryTransfers,
  PrimaryTransferService,
} from './modules/device/primary-transfer';
import { primaryTransferRoutes } from './modules/device/primary-transfer-routes';
import { deviceCollections, deviceIndexes } from './modules/device/repo';
import { deviceRoutes } from './modules/device/routes';
import { DeviceService, type DeviceRevokedHook } from './modules/device/service';
import type { EmailProvider } from './modules/email';
import {
  DEFAULT_GATEWAY_SETTINGS,
  type Connection,
  type GatewaySettings,
} from './modules/gateway/connection';
import { PresenceHub } from './modules/gateway/presence';
import { ConnectionRegistry } from './modules/gateway/registry';
import { gatewayRoutes } from './modules/gateway/routes';
import { groupRoutes } from './modules/groups/routes';
import { groupIndexes, GroupService } from './modules/groups/service';
import { metricsRoutes } from './modules/health/metrics-routes';
import { healthRoutes } from './modules/health/routes';
import { keyIndexes, oneTimeKeys } from './modules/keys/repo';
import { keyRoutes } from './modules/keys/routes';
import { KeyService } from './modules/keys/service';
import { pairingIndexes, pairingRequests } from './modules/pairing/repo';
import { pairingRoutes } from './modules/pairing/routes';
import { PairingService } from './modules/pairing/service';
import { createPushSenders } from './modules/push';
import { noopPushNotifier, type PushNotifier, type PushSender } from './modules/push/notifier';
import { pushTokenIndexes, PushTokens } from './modules/push/repo';
import { pushRoutes } from './modules/push/routes';
import { PushService } from './modules/push/service';
import { blockIndexes, BlockService } from './modules/security/blocks';
import { securityEventIndexes, SecurityEvents } from './modules/security/events';
import { reportIndexes, ReportService } from './modules/security/reports';
import { securityRoutes } from './modules/security/routes';

export interface AppDeps {
  logger: Logger;
  mongo: Mongo;
  redis: RedisHandle;
  email: EmailProvider;
  clock?: Clock;
  /** Overrides for tests; production uses the defaults. */
  routeLimits?: Partial<RouteLimits>;
  throttles?: Partial<ThrottleSettings>;
  /** Google's signing keys; tests pass a local JWKS. */
  googleKeys?: JWTVerifyGetKey;
  /** Extra hooks after a revocation (the gateway's `Revoked` push is always registered). */
  onDeviceRevoked?: DeviceRevokedHook[];
  /** Shared with the in-process jobs (`createAppMetrics`); created here when absent. */
  metrics?: Metrics;
  /** Replaces the wake scheduler entirely (tests); otherwise `PushService` is used. */
  push?: PushNotifier;
  /** Replaces the configured FCM / Web Push senders (tests with fake providers). */
  pushSenders?: Partial<Record<PushProvider, PushSender>>;
  /** Test overrides: mailbox timings and a replacement Mongo store. */
  delivery?: { settings?: Partial<MailboxSettings>; mongoStore?: MongoMailboxStore };
  gateway?: Partial<GatewaySettings>;
  /** Test overrides: another staging store (e.g. a temp directory) and settings. */
  attachments?: { store?: AttachmentStore; settings?: Partial<AttachmentSettings> };
  /** Test override: another profile-picture store. */
  avatarStore?: AvatarStore;
}

/** Every module's indexes. `main.ts` and `worker.ts` create them at startup. */
export const INDEXES: readonly IndexSetup[] = [
  authIndexes,
  deviceIndexes,
  keyIndexes,
  pendingEnvelopeIndexes,
  securityEventIndexes,
  blockIndexes,
  circleIndexes,
  userSearchIndexes,
  reportIndexes,
  pushTokenIndexes,
  groupIndexes,
  attachmentIndexes,
  pairingIndexes,
  primaryTransferIndexes,
  schedulerIndexes,
];

export function setupIndexes(mongo: Mongo): Promise<void> {
  return ensureIndexes(mongo.db, INDEXES);
}

/** The metrics registry, reading Redis usage and the Mongo mailbox on each scrape. */
export function createAppMetrics(
  redis: RedisHandle,
  mongo: Mongo,
  clock: Clock = systemClock,
): Metrics {
  const mailbox = new MongoMailbox(mongo.db);
  return new Metrics({
    redisCommands: () => redis.commandCount(),
    mongoMailbox: () => mailbox.stats(clock.now()),
  });
}

export async function buildApp(config: ServerConfig, deps: AppDeps): Promise<FastifyInstance> {
  const clock = deps.clock ?? systemClock;
  const limits: RouteLimits = { ...DEFAULT_ROUTE_LIMITS, ...deps.routeLimits };
  const throttles: ThrottleSettings = { ...DEFAULT_THROTTLES, ...deps.throttles };
  // Typed as Fastify's base logger so the instance type matches plugin signatures.
  const baseLogger: FastifyBaseLogger = deps.logger;

  const app = Fastify({
    loggerInstance: baseLogger,
    trustProxy: config.TRUST_PROXY,
    genReqId: () => randomUUID(),
    bodyLimit: 1_048_576,
  });
  app.setValidatorCompiler(validatorCompiler);
  app.setSerializerCompiler(serializerCompiler);
  registerErrorHandling(app);
  app.addHook('onRequest', async (request, reply) => {
    void reply.header('x-request-id', request.id);
  });

  // The web app is the only browser origin allowed to call the API (ADR 0019).
  await app.register(cors, {
    origin: [config.WEB_ORIGIN],
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'],
    allowedHeaders: ['authorization', 'content-type', PAIRING_SECRET_HEADER],
    exposedHeaders: ['x-request-id', 'retry-after'],
    maxAge: 600,
  });
  await app.register(rateLimit, {
    global: false,
    errorResponseBuilder: (_request, context) =>
      new AppError('RATE_LIMITED', {
        retryAfterSeconds: Math.max(1, Math.ceil(context.ttl / 1000)),
      }),
  });

  const mailbox: MailboxSettings = { ...mailboxSettings(config), ...deps.delivery?.settings };
  await app.register(websocket, {
    options: { maxPayload: limitsFor({ envelopeMaxBytes: mailbox.envelopeMaxBytes }).frame },
  });

  const { db } = deps.mongo;
  const metrics = deps.metrics ?? createAppMetrics(deps.redis, deps.mongo, clock);
  const registry = new ConnectionRegistry<Connection>();
  const hasher = new Hasher(config.SERVER_HMAC_PEPPER);
  const collections = authCollections(db);
  const devices = deviceCollections(db);
  const otks = oneTimeKeys(db);
  const tokens = new AccessTokens(
    config.ACCESS_TOKEN_SIGNING_KEY,
    config.ACCESS_TOKEN_TTL_SECONDS,
    clock,
  );
  const events = new SecurityEvents(
    db,
    hasher,
    config.SECURITY_EVENT_RETENTION_SECONDS,
    clock,
    deps.logger,
  );
  const authService = new AuthService({
    config,
    collections,
    passwords: new PasswordHasher({
      memoryKib: config.ARGON2_MEMORY_KIB,
      iterations: config.ARGON2_ITERATIONS,
      parallelism: config.ARGON2_PARALLELISM,
    }),
    tokens,
    hasher,
    email: deps.email,
    events,
    clock,
    log: deps.logger,
    throttles,
    google: config.google
      ? new GoogleVerifier(config.google.clientIds, clock, deps.googleKeys)
      : undefined,
  });
  const pushTokens = new PushTokens(db, clock);
  const pushService = deps.push
    ? undefined
    : new PushService({
        tokens: pushTokens,
        senders: deps.pushSenders ?? createPushSenders(config, clock),
        throttleMs: config.PUSH_WAKE_THROTTLE_SECONDS * 1_000,
        clock,
        metrics,
        log: deps.logger,
        isConnected: (deviceId) => registry.get(deviceId) !== undefined,
      });
  if (pushService) app.addHook('onClose', () => pushService.close());
  // Device → owner, read for every envelope and relayed packet (Phase 18 handoff; Phase 27:
  // Atlas Free allows 100 operations per second). A device never changes owner, and
  // revocation drops the entry, so only active devices are ever cached.
  const deviceOwners = new TtlCache<string>(60_000, clock);
  const deviceService = new DeviceService({
    devices,
    auth: collections,
    oneTimeKeys: otks,
    authService,
    events,
    clock,
    onRevoked: [
      (deviceId) => deviceOwners.delete(deviceId),
      (deviceId) => registry.get(deviceId)?.revoke(clock.now()),
      (deviceId) =>
        void pushTokens
          .delete(deviceId)
          .catch((error: unknown) => deps.logger.warn({ err: error }, 'push token delete failed')),
      ...(deps.onDeviceRevoked ?? []),
    ],
  });
  const keyService = new KeyService({
    auth: collections,
    devices,
    oneTimeKeys: otks,
    clock,
    claimBudget: throttles.keyClaims,
    mayClaim: async (userId, owner) =>
      (await circles.inCircle(userId, owner)) || groups.sharesGroup(userId, owner),
    onClaimed: (deviceIds) => {
      for (const deviceId of deviceIds) {
        void registry
          .get(deviceId)
          ?.checkKeys()
          .catch((error: unknown) => deps.logger.warn({ err: error }, 'key check failed'));
      }
    },
  });
  const blocks = new BlockService(db, clock);
  const avatarSigner = new AvatarSigner(hasher);
  // A content-free `circle` push to the user's devices that are not connected (Phase 37).
  const pushCircle = (userId: string): void => {
    void devices.devices
      .find({ userId, status: 'active' }, { projection: { _id: 1 } })
      .toArray()
      .then((owned) => {
        for (const device of owned) {
          if (!registry.get(device._id)) wakes.circle(device._id);
        }
      })
      .catch((error: unknown) => deps.logger.warn({ err: error }, 'circle push failed'));
  };
  const circles = new CircleService({
    db,
    users: collections.users,
    clock,
    requestBudget: throttles.circleRequests,
    avatars: avatarSigner,
    blockedBetween: (userId, others) => blocks.blockedBetween(userId, others),
    isBlocked: (blocker, userId) => blocks.isBlocked(blocker, userId),
    onChanged: (userId, other) => {
      for (const connection of registry.forUser(userId)) connection.notifyCircleChanged(other);
      void presence.blocksChanged(userId, other).catch(() => undefined);
    },
    onRequested: (to) => pushCircle(to),
    onAccepted: (requester) => pushCircle(requester),
  });
  const groups = new GroupService({
    db,
    users: collections.users,
    clock,
    maxMembers: config.GROUP_MAX_MEMBERS,
    inCircle: (a, b) => circles.inCircle(a, b),
    onChanged: (groupId, version, userIds) => {
      for (const userId of userIds) {
        for (const connection of registry.forUser(userId)) {
          connection.notifyGroupChanged(groupId, version);
        }
      }
    },
  });
  const reports = new ReportService(
    db,
    collections.users,
    config.ABUSE_REPORT_RETENTION_SECONDS,
    clock,
  );
  const delivery = new DeliveryService({
    settings: mailbox,
    clock,
    metrics,
    log: deps.logger,
    redis: new RedisMailbox(deps.redis, mailbox.redisKeyPrefix),
    mongo: deps.delivery?.mongoStore ?? new MongoMailbox(db),
    activeDeviceOwner: async (deviceId) => {
      const cached = deviceOwners.get(deviceId);
      if (cached !== undefined) return cached;
      const owner = (
        await devices.devices.findOne(
          { _id: deviceId, status: 'active' },
          { projection: { userId: 1 } },
        )
      )?.userId;
      if (owner !== undefined) deviceOwners.set(deviceId, owner);
      return owner;
    },
    isBlocked: (blockerUserId, userId) => blocks.isBlocked(blockerUserId, userId),
    isGroupMember: (groupId, userId) => groups.isMember(groupId, userId),
    inCircle: (a, b) => circles.inCircle(a, b),
    sharesGroup: (a, b) => groups.sharesGroup(a, b),
    quota: new MailboxQuota(throttles, clock),
  });
  const presence = new PresenceHub<Connection>({
    sharesPresence: async (userId) =>
      (await collections.users.findOne({ _id: userId }, { projection: { privacy: 1 } }))?.privacy
        .lastSeen ?? false,
    // Hidden both ways: a block, or no circle link (Phase 37).
    blocked: async (a, b) => (await blocks.eitherBlocked(a, b)) || !(await circles.inCircle(a, b)),
    now: () => clock.now(),
  });
  const authenticate = createAuthGuard(tokens, collections, clock, (deviceId) =>
    deviceService.touch(deviceId),
  );

  await app.register(healthRoutes, { mongo: deps.mongo, redis: deps.redis });
  await app.register(authRoutes, { service: authService, authenticate, limits });
  // Profile pictures (ADR 0057): on change, the owner's circle and own devices refresh them.
  const avatars = new AvatarService({
    users: collections.users,
    store: deps.avatarStore ?? new FsAvatarStore(resolve(config.AVATAR_FS_ROOT)),
    signer: avatarSigner,
    inCircle: (a, b) => circles.inCircle(a, b),
    eitherBlocked: (a, b) => blocks.eitherBlocked(a, b),
    clock,
    onChanged: (userId) => {
      void circles
        .memberIds(userId)
        .then((members) => {
          for (const viewer of [userId, ...members]) {
            for (const connection of registry.forUser(viewer)) {
              connection.notifyCircleChanged(userId);
            }
          }
        })
        .catch((error: unknown) => deps.logger.warn({ err: error }, 'avatar notice failed'));
    },
  });
  const deletion = new AccountDeletion({
    auth: collections,
    authService,
    devices,
    deviceService,
    groups,
    blocks,
    circles,
    delivery,
    pairingRequests: pairingRequests(db),
    primaryTransfers: primaryTransfers(db),
    events,
    clock,
    deleteAvatar: (userId) => avatars.deleteAll(userId),
    log: deps.logger,
  });
  await app.register(accountRoutes, {
    collections,
    authenticate,
    limits,
    clock,
    lookupBudget: throttles.usernameLookups,
    avatars,
    onPrivacyChanged: (userId) => presence.invalidate(userId),
    deletion,
    search: new UserSearch({
      users: collections.users,
      blocks,
      circles,
      avatars: avatarSigner,
      clock,
      budget: throttles.peopleSearches,
    }),
  });
  await app.register(avatarRoutes, { avatars, limits });
  await app.register(deviceRoutes, { service: deviceService, authenticate, limits });
  const pairing = new PairingService({
    requests: pairingRequests(db),
    devices,
    auth: collections,
    authService,
    events,
    hasher,
    clock,
    ttlSeconds: config.WEB_PAIRING_TTL_SECONDS,
  });
  await app.register(pairingRoutes, { service: pairing, authenticate, limits });
  const wakes = deps.push ?? pushService ?? noopPushNotifier;
  const transfers = new PrimaryTransferService({
    requests: primaryTransfers(db),
    devices,
    auth: collections,
    authService,
    deviceService,
    events,
    clock,
    budget: throttles.phoneReplacements,
    onRequested: (userId, requestId, expiresAt) => {
      for (const connection of registry.forUser(userId)) {
        connection.notifyPrimaryTransfer(requestId, expiresAt);
      }
      // A phone that is not connected wakes, connects and asks for the pending requests.
      void devices.devices
        .find({ userId, status: 'active', platform: { $ne: 'web' } }, { projection: { _id: 1 } })
        .toArray()
        .then((phones) => {
          for (const phone of phones) wakes.wake(phone._id, true);
        })
        .catch((error: unknown) => deps.logger.warn({ err: error }, 'transfer wake failed'));
    },
  });
  await app.register(primaryTransferRoutes, { service: transfers, authenticate, limits });
  await app.register(keyRoutes, { service: keyService, authenticate, limits });
  await app.register(securityRoutes, {
    blocks,
    reports,
    users: collections.users,
    authenticate,
    limits,
    onBlocked: (a, b) => circles.sever(a, b),
    onBlocksChanged: (a, b) => void presence.blocksChanged(a, b).catch(() => undefined),
  });
  await app.register(circleRoutes, { circles, authenticate, limits });
  await app.register(pushRoutes, { tokens: pushTokens, authenticate, limits });
  await app.register(groupRoutes, { groups, authenticate, limits });
  await app.register(callRoutes, {
    settings: {
      stunUrls: config.STUN_URLS ?? [],
      ...(config.turn ? { turn: config.turn } : {}),
      ttlSeconds: config.TURN_CREDENTIAL_TTL_SECONDS,
    },
    authenticate,
    limits,
    clock,
  });
  const attachments = createAttachmentService(config, {
    db,
    clock,
    metrics,
    log: deps.logger,
    ...(deps.attachments?.store ? { store: deps.attachments.store } : {}),
    ...(deps.attachments?.settings ? { settings: deps.attachments.settings } : {}),
  });
  metrics.attachmentStats = () => attachments.service.stats();
  await app.register(attachmentRoutes, {
    attachments: attachments.service,
    signer: attachments.signer,
    authenticate,
    limits,
    clock,
  });
  await app.register(gatewayRoutes, {
    limits,
    deps: {
      settings: { ...DEFAULT_GATEWAY_SETTINGS, ...deps.gateway },
      mailbox,
      clock,
      metrics,
      log: deps.logger,
      tokens,
      sessions: collections.sessions,
      devices: devices.devices,
      oneTimeKeys: otks,
      delivery,
      push: wakes,
      registry,
      presence,
      blocks,
      circles,
      groups,
    },
  });
  await app.register(metricsRoutes, { metrics, token: config.METRICS_TOKEN, limits });

  return app;
}
