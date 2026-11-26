import {rulePdfMaxPages} from "../limits";
import { z } from "zod";
import type { Source } from "./source-types";
import { IngestionError } from "./source-types";

const sourceSchema = z.strictObject({
  sourceId: z.string().regex(/^[A-Za-z0-9._-]{1,200}$/), canonicalUrl: z.url(),
  publisher: z.string().trim().min(1).max(200), rights: z.enum(["public_government", "permitted_public", "members_only", "unknown"]),
  permissionNotes: z.string().trim().min(1).max(2000), allowedHost: z.string().min(1).max(253),
  allowedPath: z.string().startsWith("/").max(2000), maxPdfPages: z.number().int().min(1).max(rulePdfMaxPages).nullable(),
  intervalDays: z.number().int().min(1).max(365),
});

// These associations' licensed forms are never ingested, even if mirrored under
// a public host. Public explanations still require explicit permission notes.
export function forbiddenForm(url: URL) {
  let path = url.pathname;
  let query = url.search.replace(/\+/g," ");
  for (let i = 0; i < 3; i++) {
    try { path = decodeURIComponent(path); query = decodeURIComponent(query).replace(/\+/g," "); } catch { throw new IngestionError("invalid_url"); }
  }
  path=path.replace(/\+/g," ").replace(/([a-z])([0-9])/gi,"$1 $2").replace(/([0-9])([a-z])/gi,"$1 $2");
  query=query.replace(/([a-z])([0-9])/gi,"$1 $2").replace(/([0-9])([a-z])/gi,"$1 $2");
  const association = /(^|\.)(parealtors\.org|mdrealtor\.org|marylandrealtors\.org|gcaar\.com)$/i.test(url.hostname);
  return (association && (/form|download|\.pdf$|contract|agreement/i.test(path)||/(?:^|[?&])attachment_id=/i.test(query))) ||
    /(?:^|[\/_ .?=&-])(?:par|parealtors|pennsylvania.realtors|mdrealtor|maryland.realtors|gcaar)(?:[\/_ .?=&-]|$)/i.test(`${path}?${query}`);
}
function checkSourceIdentityUrl(source: Source, input: string, robots = false): URL {
  let url: URL;
  try { url = new URL(input); } catch { throw new IngestionError("invalid_url"); }
  if (url.protocol !== "https:" || url.username || url.password || (url.port && url.port !== "443") || url.hash)
    throw new IngestionError("invalid_url");
  for (const key of url.searchParams.keys()) {
    if (/token|secret|password|passwd|key|auth|signature|credential|session|cookie|jwt|code/i.test(key)) throw new IngestionError("secret_query");
  }
  if (forbiddenForm(url)) throw new IngestionError("members_only");
  if (url.hostname !== source.allowedHost.toLowerCase() ||
    url.pathname !== (robots ? "/robots.txt" : source.allowedPath)) throw new IngestionError("unregistered_url");
  if (/[\x00-\x20\\]/.test(decodeURIComponent(url.pathname))) throw new IngestionError("invalid_url");
  return url;
}
export function checkSourceUrl(source: Source, input: string, robots = false): URL {
  const url = checkSourceIdentityUrl(source, input, robots);
  if (!robots && !["public_government", "permitted_public"].includes(source.rights)) throw new IngestionError("rights_denied");
  return url;
}
// Rights-pending registration records an official reference, never fetch authority.
export function validateSourceRegistration(input: unknown): Source {
  const source = sourceSchema.parse(input);
  if (source.rights === "members_only") throw new IngestionError("rights_denied");
  checkSourceIdentityUrl(source, source.canonicalUrl);
  return source;
}
export function validateSource(input: unknown): Source {
  const source = validateSourceRegistration(input);
  if (!["public_government", "permitted_public"].includes(source.rights)) throw new IngestionError("rights_denied");
  return source;
}
