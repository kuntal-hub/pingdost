# 0057 — Profile pictures on the VPS: made on the device, two sizes, who-can-see settings

- **Status:** Accepted
- **Date:** 2026-12-12
- **Phase:** follow-up to 06, 07, 17–20, 36, 37 (CHANGES 2026-12-12)
- **Approved by user:** yes (the user's requirements, 2026-12-12)

## Context
The user's requirements (CHANGES 2026-12-12):
1. Users upload a profile picture.
2. Pictures live on the VPS, not Cloudinary. Cloudinary and its code go completely. An S3-compatible store may come later.
3. Never upload the raw photo. Scale it to at most 500×500 (square, never up), compress it to a sensible size without visible loss, in a format browsers and phones show everywhere.
4. A thumbnail of at most 100×100, made from the scaled picture (not the original), compressed the same way.
5. Fast delivery that saves bandwidth (caching and similar).
6. Who sees the picture: everyone (default), circle members only, only selected people, the circle except selected people, only me. It applies to both sizes, is stored in the database and decides every view.
7. Without a picture, or when one is hidden from the viewer, show the initials.

Before this, ADR 0008 signed client uploads to Cloudinary, ADR 0020 allowed `res.cloudinary.com` in the web CSP, and ADR 0036 deleted the Cloudinary copy with the account. ARCHITECTURE A2 listed Cloudinary for avatars.

## Options considered
| Option | Pros | Cons | License | Cost |
|---|---|---|---|---|
| **Process on the device, the server only checks headers** (chosen) | No image decoder on the server (no native deps, no decoder attack surface); the photo never leaves the device; same rules on phone and web | Each client must resize and encode correctly; the server trusts the pixels | expo-image-manipulator (MIT, already a dep); Canvas (built in) | Free |
| Process on the server with sharp | One place to get it right | libvips is LGPL-3.0 (outside our license allow-list), native binaries in the image, the raw photo crosses the network | LGPL-3.0 | Free |
| Keep Cloudinary | Already built | The user decided against it; a third party sees every picture; per-viewer privacy impossible with public URLs | — | Free tier credits |
| Lossless WebP / PNG | No loss at all | A 500×500 photo is 5–10× larger (≈ 300–600 KB vs ≈ 30–60 KB), which works against requirement 5 | — | — |
| WebP at quality 0.85 (chosen) | Visually lossless for faces; ≈ 30–60 KB full, ≈ 3–6 KB thumbnail; shows everywhere (Android, Chrome, Firefox, Safari 14+) | Lossy in the strict sense | — | — |
| Public URLs with a hard-to-guess path | Simple CDN caching | Anyone who saw the URL keeps access: the "only me" or "except" settings could not take effect for people who saw it before | — | — |
| **Viewer-bound signed paths + a live check** (chosen) | Every load re-checks the current setting; a changed setting applies at once; long browser caching stays possible because a new picture has a new path | Every load reaches the API (no shared CDN cache), so the server answers 304s itself | — | VPS bandwidth only |

## Decision
1. **Making the picture (both apps).**
   - Phone (`apps/mobile/src/settings/avatar.ts`): the system picker crops a square (`allowsEditing`, `aspect [1, 1]`); expo-image-manipulator decodes at most 1000 px, evens the square (`centredSquare`), scales to `avatarSizes(side)` (full ≤ 500, never up), makes the thumbnail (≤ 100) **from the scaled picture**, and saves both as WebP.
   - Web (`apps/web/src/features/profile/`): a framing dialog (drag or arrow keys to move; slider, wheel or +/− to zoom; the mask follows the avatar-shape setting). The photo is decoded with its EXIF orientation and kept at most 2000 px on the short side. Canvas scales in steps of at most 2× (`scaleSteps`), then `toBlob('image/webp', 0.85)`. A browser that cannot write WebP (older Safari) sends **both** as JPEG at the same quality, on white.
   - Quality `AVATAR_QUALITY` 0.85, retried once at 0.7 if over the cap. Caps: `AVATAR_MAX_BYTES` 256 KiB, `AVATAR_THUMB_MAX_BYTES` 32 KiB. Re-encoding drops EXIF (location) data.
   - Shared rules in `@pingdost/shared-types` `profile.ts` (`AVATAR_SIZE`, `AVATAR_THUMB_SIZE`, `avatarSizes`, `centredSquare`, `base64ByteLength`, schemas).
2. **Upload.** `PUT /v1/me/avatar` with `{ full, thumb }` (base64 JSON; answers `MeResponse`), `DELETE /v1/me/avatar`. Rate limit `avatarChange` 20 per 15 min. The server (`apps/server/src/modules/avatars/`) reads only headers (`image.ts`: WebP VP8/VP8L/VP8X, animated refused; JPEG SOFn). It requires: WebP or JPEG, both the same type, both square, full ≤ 500 and thumb ≤ 100 px, thumb no bigger than full, byte caps. SVG, PNG, GIF and anything else are refused.
3. **Storage.** `AvatarStore` (`store.ts`) with `FsAvatarStore` at `AVATAR_FS_ROOT` (default `./.data/avatars`; staging `/data/avatars` on the `avatars` volume): `<last 2 chars of userId>/<userId>/<version>.<ext>` and `<version>.thumb.<ext>`, written to a temp file and renamed. `version` = first 16 base64url characters of SHA-256(full ‖ thumb). The user record keeps `avatar { version, type, size, updatedAt }`; older versions are deleted after the record changes. Uploads per user run one at a time. The interface is the seam for an S3-compatible store later.
4. **Who sees it.** `avatarPrivacy { visibility, only, except }` on the user record; visibility `everyone` (default) · `circle` · `circle_except` · `only` · `nobody`; lists of at most 1,000 user IDs, deduplicated, never the owner. `PATCH /v1/me` takes a partial `avatarPrivacy` (a list replaces the old one). The rule (`visibility.ts` `avatarVisible`): the owner always; anyone blocked either way never; `everyone` yes; `circle` in the circle; `circle_except` in the circle and not in `except`; `only` in the circle and in `only`; `nobody` no.
5. **Delivery.**
   - Every profile the API returns (`/v1/me`, lookups, search, circle lists and requests) carries `avatarUrl` only if this viewer may see it, as a **viewer-bound signed path**: `/v1/avatars/<owner>/<version>?for=<viewer>&sig=<HMAC>` (purpose `avatar` of the server's Hasher over `owner:version:viewer`; no expiry). The thumbnail is the same path plus `/thumb`. Otherwise `avatarUrl` is null and the apps show initials.
   - `GET /v1/avatars/:userId/:version[/thumb]` needs no sign-in (images load in `<img>` and expo-image without headers). It checks the signature, then the **current** setting, circle and blocks again (owner record cached 60 s and dropped on every change, so a new setting applies at once). Refusals answer 404 with `no-store`.
   - Success: `Cache-Control: private, max-age=31536000, immutable`, a strong `ETag` (`"<version>-<variant>"`), 304 on `If-None-Match`, `X-Content-Type-Options: nosniff`. A new picture has a new path, so cached copies never go stale; `private` keeps shared caches out because the answer depends on the viewer. Rate limit `avatarImage` 3,000 per 15 min per IP.
   - The apps pick the size (`avatarImageUrl`): the thumbnail for avatars up to 56 px (`AVATAR_THUMB_MAX_DISPLAY`, about 3× density headroom on 100 px), the full picture above. expo-image caches on disk; browsers cache by the headers; `loading="lazy"` and `decoding="async"` on the web.
6. **Changes reach others at once.** An upload, a removal or a changed setting sends `CircleChanged(owner)` (the existing frame; no protocol change) to the owner's devices and to every circle member's connections. Apps then refetch the circle lists and copy changed member profiles into their contacts (phone `syncProfiles`, web `syncContacts`); the owner's own devices reload `/v1/me`. A picture the server now refuses falls back to initials (`onError`).
7. **Account deletion** removes the files (best effort: a disk error is logged and does not keep the account; ADR 0036's step for Cloudinary now targets the store).
8. **Settings.** Phone: Settings → Profile (Add / Change / Remove picture, **Who can see my picture**) and Settings → Privacy → **Profile picture** (route `/avatar-privacy`, five choices, circle picker for the two lists). Web: Settings → **Profile picture** card with the same choices. Labels are shared (`@pingdost/chat-core` `avatar-privacy.ts`).
9. **Legacy pictures.** Mongo index setup unsets every old `avatarUrl` (Cloudinary URLs are not copied). Phone migration 016 clears cached Cloudinary URLs in `contacts` so they are fetched again. Users add their picture again.

## Consequences
- Cloudinary is gone: config group, secret check, `/v1/me/avatar/sign`, deletion call, client code, CSP entry and docs. `CLOUDINARY_*` variables are no longer read; leftover ones in a `.env` are ignored.
- The web CSP's `img-src` now names the API origin. Caddy's `Cross-Origin-Resource-Policy: same-site` allows `app.pingdost.com` to show pictures from `api.pingdost.com`; a web app on another site would need that header changed.
- Staging needs the `avatars` volume (in `deploy/compose.staging.yml`); it belongs in the VPS backups if pictures should survive a disk loss (they are not in Mongo).
- Pictures are not end-to-end encrypted (others must see them); the privacy policy and the in-app explainer say so.
- Supersedes the avatar parts of ADR 0008 (signing), 0020 §7 (CSP) and 0036 (Cloudinary deletion).
- Tests: `apps/server/src/modules/avatars/*.test.ts` (header parsing, visibility rule), `test/profile.int.test.ts` (both sizes, caching headers and 304, refusals, replace/remove, every visibility choice across circle lists and lookups, blocks, forged paths, account deletion), `packages/shared-types/src/profile.test.ts`, `packages/chat-core/src/avatar-privacy.test.ts`, `apps/web/src/features/profile/avatar-image.test.ts`.

## Evidence
- Fixtures made with libwebp `cwebp`/`img2webp` and libjpeg-turbo `cjpeg` (Alpine 3.22 in Docker), in `apps/server/test/fixtures/avatars/`.
- expo-image-manipulator SDK 58 API (`ImageManipulator.manipulate`, `crop`, `resize`, `renderAsync`, `saveAsync({ format: SaveFormat.WEBP, compress, base64 })`) checked in the installed package's types, 2026-12-12.
- sharp's libvips is LGPL-3.0-or-later (checked 2026-12-12): outside `pnpm licenses:check`'s allow list, one more reason for header-only checks.
