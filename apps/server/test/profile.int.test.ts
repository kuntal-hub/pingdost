/**
 * Profiles: PATCH /v1/me, exact username lookup (rate-limited), and profile pictures on the
 * server's disk with who-sees-it settings (ADR 0057).
 */
import { readFileSync } from 'node:fs';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import type {
  AvatarPrivacy,
  CircleResponse,
  MeResponse,
  UserLookupResponse,
} from '@pingdost/shared-types';

import {
  bearer,
  json,
  linkUsers,
  newUser,
  otpFor,
  registeredUser,
  startTestServer,
  type TestServer,
} from './helpers';

let server: TestServer;
let avatarRoot: string;

beforeAll(async () => {
  avatarRoot = await mkdtemp(join(tmpdir(), 'pingdost-avatars-'));
  server = await startTestServer({ env: { AVATAR_FS_ROOT: avatarRoot } });
});

afterAll(async () => {
  await server.close();
  await rm(avatarRoot, { recursive: true, force: true });
});

type Who = Awaited<ReturnType<typeof registeredUser>>;

const picture = (name: string) =>
  readFileSync(join(__dirname, 'fixtures/avatars', name)).toString('base64');

function patchMe(accessToken: string, payload: object, target = server) {
  return target.app.inject({
    method: 'PATCH',
    url: '/v1/me',
    headers: bearer(accessToken),
    payload,
  });
}

function lookup(accessToken: string, username: string, target = server) {
  return target.app.inject({
    method: 'GET',
    url: `/v1/users/by-username/${encodeURIComponent(username)}`,
    headers: bearer(accessToken),
  });
}

function upload(who: Who, full = 'full-500.webp', thumb = 'thumb-100.webp') {
  return server.app.inject({
    method: 'PUT',
    url: '/v1/me/avatar',
    headers: bearer(who.accessToken),
    payload: { full: picture(full), thumb: picture(thumb) },
  });
}

async function profileOf(owner: Who, viewer: Who): Promise<UserLookupResponse> {
  return json<UserLookupResponse>(
    await server.app.inject({
      method: 'GET',
      url: `/v1/users/${owner.userId}`,
      headers: bearer(viewer.accessToken),
    }),
  );
}

/** Fetches a signed path the way an `<img>` does: no session. */
function fetchImage(path: string, thumb = false, headers: Record<string, string> = {}) {
  const [route, query] = path.split('?');
  return server.app.inject({
    method: 'GET',
    url: `${route}${thumb ? '/thumb' : ''}?${query}`,
    headers,
  });
}

async function setVisibility(who: Who, avatarPrivacy: Partial<AvatarPrivacy>) {
  return json<MeResponse>(await patchMe(who.accessToken, { avatarPrivacy }));
}

describe('PATCH /v1/me', () => {
  it('updates the display name and privacy preferences', async () => {
    const { accessToken } = await registeredUser(server);
    const updated = json<MeResponse>(
      await patchMe(accessToken, { displayName: '  Asha  ', privacy: { readReceipts: false } }),
    );
    expect(updated.displayName).toBe('Asha');
    expect(updated.privacy).toEqual({
      readReceipts: false,
      deliveryReceipts: true,
      typingIndicators: true,
      lastSeen: true,
      findByName: true,
      findByEmail: true,
    });
    expect(
      json<MeResponse>(await patchMe(accessToken, { displayName: null })).displayName,
    ).toBeNull();
  });
});

describe('profile pictures (ADR 0057)', () => {
  it('stores both sizes and serves them with long-lived private caching', async () => {
    const owner = await registeredUser(server);
    const me = json<MeResponse>(await upload(owner));
    expect(me.avatarPrivacy).toEqual({ visibility: 'everyone', only: [], except: [] });
    expect(me.avatarUrl).toMatch(
      new RegExp(`^/v1/avatars/${owner.userId}/[\\w-]{16}\\?for=${owner.userId}&sig=[\\w-]+$`),
    );
    const version = me.avatarUrl!.split('?')[0]!.split('/')[4]!;
    const files = await readdir(join(avatarRoot, owner.userId.slice(-2), owner.userId));
    expect(files.sort()).toEqual([`${version}.thumb.webp`, `${version}.webp`]);

    const full = await fetchImage(me.avatarUrl!);
    expect(full.statusCode).toBe(200);
    expect(full.headers['content-type']).toBe('image/webp');
    expect(full.headers['cache-control']).toBe('private, max-age=31536000, immutable');
    expect(full.headers['x-content-type-options']).toBe('nosniff');
    expect(full.rawPayload.toString('base64')).toBe(picture('full-500.webp'));

    const thumb = await fetchImage(me.avatarUrl!, true);
    expect(thumb.rawPayload.toString('base64')).toBe(picture('thumb-100.webp'));
    expect(thumb.headers.etag).not.toBe(full.headers.etag);

    const again = await fetchImage(me.avatarUrl!, true, {
      'if-none-match': String(thumb.headers.etag),
    });
    expect(again.statusCode).toBe(304);
    expect(again.rawPayload.length).toBe(0);
  });

  it('takes JPEG too, and refuses anything that is not a proper picture', async () => {
    const owner = await registeredUser(server);
    expect((await upload(owner, 'full-500.jpg', 'thumb-100.jpg')).statusCode).toBe(200);
    // A picture under 100×100 is its own thumbnail size: not scaled up.
    expect((await upload(owner, 'lossy-100.webp', 'thumb-100.webp')).statusCode).toBe(200);
    for (const [full, thumb] of [
      ['full-501.webp', 'thumb-100.webp'], // over 500×500
      ['rect-500x400.webp', 'thumb-100.webp'], // not square
      ['full-500.webp', 'thumb-101.webp'], // thumbnail over 100×100
      ['full-500.webp', 'thumb-100.jpg'], // two types
      ['anim-100.webp', 'thumb-100.webp'], // animated
      ['alpha-20.webp', 'thumb-100.webp'], // thumbnail bigger than the picture
    ] as const) {
      expect(json(await upload(owner, full, thumb))).toMatchObject({ code: 'VALIDATION_FAILED' });
    }
    const svg = await server.app.inject({
      method: 'PUT',
      url: '/v1/me/avatar',
      headers: bearer(owner.accessToken),
      payload: { full: Buffer.from('<svg/>').toString('base64'), thumb: picture('thumb-100.webp') },
    });
    expect(json(svg)).toMatchObject({ code: 'VALIDATION_FAILED' });
  });

  it('replaces the old version on disk, and removal deletes the files', async () => {
    const owner = await registeredUser(server);
    const first = json<MeResponse>(await upload(owner)).avatarUrl!;
    const second = json<MeResponse>(
      await upload(owner, 'full-500.jpg', 'thumb-100.jpg'),
    ).avatarUrl!;
    expect(second).not.toBe(first);
    expect((await fetchImage(first)).statusCode).toBe(404);
    expect((await fetchImage(second)).headers['content-type']).toBe('image/jpeg');
    const dir = join(avatarRoot, owner.userId.slice(-2), owner.userId);
    expect(await readdir(dir)).toHaveLength(2);

    const removed = json<MeResponse>(
      await server.app.inject({
        method: 'DELETE',
        url: '/v1/me/avatar',
        headers: bearer(owner.accessToken),
      }),
    );
    expect(removed.avatarUrl).toBeNull();
    expect((await fetchImage(second)).statusCode).toBe(404);
    await expect(readdir(dir)).rejects.toThrow();
  });

  it('shows the picture only to the people the setting allows, on every route', async () => {
    const owner = await registeredUser(server);
    const friend = await registeredUser(server);
    const leftOut = await registeredUser(server);
    const stranger = await registeredUser(server);
    await linkUsers(server, owner, friend);
    await linkUsers(server, owner, leftOut);
    await upload(owner);

    // Everyone (the default): even a stranger, by ID and by username.
    const strangersPath = (await profileOf(owner, stranger)).avatarUrl!;
    expect((await fetchImage(strangersPath)).statusCode).toBe(200);
    expect(
      json<UserLookupResponse>(await lookup(stranger.accessToken, owner.user.username)).avatarUrl,
    ).toBe(strangersPath);
    const friendsPath = (await profileOf(owner, friend)).avatarUrl!;
    const leftOutsPath = (await profileOf(owner, leftOut)).avatarUrl!;
    expect(friendsPath).not.toBe(strangersPath);

    // A path works only for the viewer it was signed for.
    expect((await fetchImage(friendsPath.replace(friend.userId, stranger.userId))).statusCode).toBe(
      404,
    );

    // My circle: the stranger's profile and old path stop working; the thumbnail too.
    await setVisibility(owner, { visibility: 'circle' });
    expect((await profileOf(owner, stranger)).avatarUrl).toBeNull();
    expect((await fetchImage(strangersPath)).statusCode).toBe(404);
    expect((await fetchImage(strangersPath, true)).statusCode).toBe(404);
    expect((await fetchImage(friendsPath, true)).statusCode).toBe(200);

    // My circle except: the left-out member loses it; the list ignores the owner.
    const except = await setVisibility(owner, {
      visibility: 'circle_except',
      except: [leftOut.userId, owner.userId, leftOut.userId],
    });
    expect(except.avatarPrivacy.except).toEqual([leftOut.userId]);
    expect((await profileOf(owner, leftOut)).avatarUrl).toBeNull();
    expect((await fetchImage(leftOutsPath)).statusCode).toBe(404);
    expect((await fetchImage(friendsPath)).statusCode).toBe(200);
    const circle = json<CircleResponse>(
      await server.app.inject({
        method: 'GET',
        url: '/v1/circle',
        headers: bearer(leftOut.accessToken),
      }),
    );
    expect(circle.members.find((m) => m.userId === owner.userId)?.avatarUrl).toBeNull();

    // Only these people: the lists are kept apart.
    const only = await setVisibility(owner, { visibility: 'only', only: [leftOut.userId] });
    expect(only.avatarPrivacy).toEqual({
      visibility: 'only',
      only: [leftOut.userId],
      except: [leftOut.userId],
    });
    expect((await fetchImage(leftOutsPath)).statusCode).toBe(200);
    expect((await fetchImage(friendsPath)).statusCode).toBe(404);

    // Only me: nobody else, while the owner still sees it.
    const nobody = await setVisibility(owner, { visibility: 'nobody' });
    expect(nobody.avatarUrl).not.toBeNull();
    expect((await fetchImage(nobody.avatarUrl!)).statusCode).toBe(200);
    for (const viewer of [friend, leftOut, stranger]) {
      expect((await profileOf(owner, viewer)).avatarUrl).toBeNull();
    }
    expect((await fetchImage(leftOutsPath)).statusCode).toBe(404);

    // Back to everyone: the same paths work again.
    await setVisibility(owner, { visibility: 'everyone' });
    expect((await fetchImage(strangersPath)).statusCode).toBe(200);
  });

  it('never shows it across a block', async () => {
    const owner = await registeredUser(server);
    const blocker = await registeredUser(server);
    await upload(owner);
    const path = (await profileOf(owner, blocker)).avatarUrl!;
    expect((await fetchImage(path)).statusCode).toBe(200);
    const blocked = await server.app.inject({
      method: 'PUT',
      url: `/v1/blocks/${owner.userId}`,
      headers: bearer(blocker.accessToken),
    });
    expect(blocked.statusCode).toBe(204);
    expect((await profileOf(owner, blocker)).avatarUrl).toBeNull();
    expect((await fetchImage(path)).statusCode).toBe(404);
  });

  it('refuses a forged or unsigned path', async () => {
    const owner = await registeredUser(server);
    const path = json<MeResponse>(await upload(owner)).avatarUrl!;
    expect((await fetchImage(path.replace(/sig=.*/, 'sig=forged'))).statusCode).toBe(404);
    const unsigned = await server.app.inject({ method: 'GET', url: path.split('?')[0]! });
    expect(unsigned.statusCode).toBe(400);
  });

  it('deletes the picture with the account', async () => {
    const owner = await registeredUser(server);
    await upload(owner);
    const dir = join(avatarRoot, owner.userId.slice(-2), owner.userId);
    expect(await readdir(dir)).toHaveLength(2);
    await server.app.inject({
      method: 'POST',
      url: '/v1/me/delete/code',
      headers: bearer(owner.accessToken),
    });
    const otp = await otpFor(owner.user.email, 2);
    const deleted = await server.app.inject({
      method: 'POST',
      url: '/v1/me/delete',
      headers: bearer(owner.accessToken),
      payload: { otp },
    });
    expect(deleted.statusCode).toBe(204);
    await expect(readdir(dir)).rejects.toThrow();
  });
});

describe('profile by user ID', () => {
  it('returns the public profile of an active user, NOT_FOUND otherwise', async () => {
    const owner = await registeredUser(server);
    await patchMe(owner.accessToken, { displayName: 'Mira' });
    const reader = await registeredUser(server);
    const response = await server.app.inject({
      method: 'GET',
      url: `/v1/users/${owner.userId}`,
      headers: bearer(reader.accessToken),
    });
    expect(json(response)).toEqual({
      userId: owner.userId,
      username: owner.user.username,
      displayName: 'Mira',
      avatarUrl: null,
    });
    const missing = await server.app.inject({
      method: 'GET',
      url: '/v1/users/0192f1a0-0000-7000-8000-000000000001',
      headers: bearer(reader.accessToken),
    });
    expect(json(missing)).toMatchObject({ code: 'NOT_FOUND' });
  });
});

describe('username lookup', () => {
  it('finds active users by exact username only', async () => {
    const reader = await registeredUser(server);
    const target = await registeredUser(server);
    await patchMe(target.accessToken, { displayName: 'Target' });

    const found = await lookup(reader.accessToken, target.user.username.toUpperCase());
    expect(json(found)).toEqual({
      userId: target.userId,
      username: target.user.username,
      displayName: 'Target',
      avatarUrl: null,
    });
    expect(found.body).not.toContain(target.user.email);
    expect(json(await lookup(reader.accessToken, target.user.username.slice(0, -1)))).toMatchObject(
      {
        code: 'NOT_FOUND',
      },
    );

    const pending = newUser();
    await server.app.inject({ method: 'POST', url: '/v1/auth/register', payload: pending });
    expect(json(await lookup(reader.accessToken, pending.username))).toMatchObject({
      code: 'NOT_FOUND',
    });
  });

  it('is rate-limited per account and per IP', async () => {
    const perAccount = await startTestServer({
      throttles: { usernameLookups: { limit: 2, windowMs: 60_000 } },
    });
    const perIp = await startTestServer({
      routeLimits: { userLookup: { max: 2, timeWindow: 60_000 } },
    });
    try {
      const reader = await registeredUser(perAccount);
      await lookup(reader.accessToken, 'someone', perAccount);
      await lookup(reader.accessToken, 'someone', perAccount);
      expect(json(await lookup(reader.accessToken, 'someone', perAccount))).toMatchObject({
        code: 'RATE_LIMITED',
      });
      // Another account from the same IP still has its own budget.
      const other = await registeredUser(perAccount);
      expect((await lookup(other.accessToken, 'someone', perAccount)).statusCode).toBe(404);

      const ipReader = await registeredUser(perIp);
      await lookup(ipReader.accessToken, 'someone', perIp);
      await lookup(ipReader.accessToken, 'someone', perIp);
      const third = await lookup(ipReader.accessToken, 'someone', perIp);
      expect(third.statusCode).toBe(429);
    } finally {
      await perAccount.close();
      await perIp.close();
    }
  });
});
