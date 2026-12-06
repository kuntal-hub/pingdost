// Migration 014: where a received file was saved, decrypted, in the PingDost folder of the
// phone's storage (Settings → Storage → Save to this phone; CHANGES 2026-12-06). Set once, so a
// file is never saved twice. `''`: looked at and not saved (the setting was off, the kind or
// size not chosen, or saving failed). Files already on the phone are marked `''`: turning the
// setting on saves what arrives from now on, never the whole history.
export const SAVED_FILES_SCHEMA = `
  ALTER TABLE attachments ADD COLUMN saved_uri TEXT;
  UPDATE attachments SET saved_uri = '' WHERE state = 'done';
`;
