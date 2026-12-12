// Migration 016: profile pictures moved from Cloudinary to PingDost's server (ADR 0057). Cached
// contacts still holding a Cloudinary URL lose it and are asked for again at once, so they get
// the new signed path (or none, if the owner does not show the picture to this user).
export const AVATARS_ON_SERVER_SCHEMA = `
  UPDATE contacts SET avatar_url = NULL, fetched_at = 0
    WHERE avatar_url IS NOT NULL AND avatar_url NOT LIKE '/v1/avatars/%';
`;
