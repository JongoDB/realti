// Caps the command layer enforces. This module imports nothing, so client code such as
// lib/errors.ts can quote the caps without pulling in sharp or the database.
// lib/photos/complete.ts and lib/homes/commands.ts enforce them and re-export them.

export const maxPhotoBytes = 4_000_000;

export const homeCap = 200;

// Public rule-source ingestion; source bytes are checked from response headers.
export const ruleSourceMaxBytes = 20_000_000;
export const ruleTextMaxBytes = 1_000_000;
export const rulePdfMaxPages = 50;
export const ruleMaxRedirects = 3;
export const ruleRobotsMaxBytes = 512_000;
export const ruleRequestTimeoutMs = 30_000;
