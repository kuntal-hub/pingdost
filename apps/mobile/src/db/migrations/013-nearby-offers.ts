// Migration 013: whether a direct offer was shared over Wi-Fi Direct (Phase 52, ADR 0056 §11).
// Only such an offer is offered again when a phone in range asks for it (after this app
// restarted or the token ran out); a file sent over the Internet stays on its route.
export const NEARBY_OFFERS_SCHEMA = `
  ALTER TABLE direct_offers ADD COLUMN nearby INTEGER NOT NULL DEFAULT 0;
`;
