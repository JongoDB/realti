// Shared by the env parser and browser startup; no server dependencies.
export function validSentryDsn(value: string): boolean {
  try {
    if (!/^https:\/\/[a-zA-Z0-9]+@[a-zA-Z0-9-]+\.ingest\.(?:(?:us|de)\.)?sentry\.io\/[0-9]+$/.test(value)) return false;
    const url = new URL(value);
    return url.protocol === "https:" && !!url.username && !url.password && !url.port && !url.search && !url.hash;
  } catch { return false; }
}
