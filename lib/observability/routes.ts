// Known application routes only. Never fall back to a raw path or URL.
const templates = ["/app/sign-in", "/api/native/handoff", "/api/native/sign-in/email", "/api/native/sign-in/link-error", "/api/v1/searches/[searchId]/homes", "/api/v1/searches/[searchId]/homes/[homeId]", "/api/v1/searches/[searchId]/homes/[homeId]/vote", "/", "/login", "/account", "/notifications", "/searches/new", "/admin/state-rules", "/invite/[token]", "/s/[searchId]", "/s/[searchId]/criteria", "/s/[searchId]/settings", "/s/[searchId]/members", "/s/[searchId]/offers", "/s/[searchId]/plan/intake", "/s/[searchId]/homes/new", "/s/[searchId]/homes/[homeId]", "/s/[searchId]/homes/[homeId]/edit", "/api/auth/[...all]", "/api/photos/token", "/api/photos/[photoId]", "/api/email/preferences", "/api/email/resend-webhook", "/api/email/unsubscribe/[token]", "/api/version"];
// Static controls take precedence over the generic home-ID slot.
templates.unshift("/api/v1/searches/[searchId]/homes/new", "/api/v1/searches/[searchId]/homes/preview", "/api/v1/searches/[searchId]/homes/import");
templates.push("/api/v1/searches", "/api/v1/searches/[searchId]", "/api/v1/searches/[searchId]/leave", "/api/v1/searches/[searchId]/deletion");
templates.push("/api/v1/searches/[searchId]/plan", "/api/v1/searches/[searchId]/plan/steps/[stepId]", "/api/v1/searches/[searchId]/plan/steps/[stepId]/transition", "/api/v1/searches/[searchId]/plan/steps/[stepId]/date-confirmation", "/api/v1/searches/[searchId]/plan/steps/[stepId]/removal");
templates.push("/api/v1/searches/[searchId]/homes/[homeId]/comments", "/api/v1/searches/[searchId]/homes/[homeId]/comments/[commentId]", "/api/v1/searches/[searchId]/homes/[homeId]/household-notes", "/api/v1/searches/[searchId]/homes/[homeId]/household-notes/[noteId]", "/api/v1/searches/[searchId]/homes/[homeId]/photos/complete", "/api/v1/searches/[searchId]/homes/[homeId]/photos/[photoId]", "/api/v1/searches/[searchId]/homes/[homeId]/facts/check");
export function normalizeRoute(route: unknown): string | undefined {
  if (typeof route !== "string") return undefined;
  let path: string;
  try { path = route.startsWith("/") ? route.split(/[?#]/, 1)[0] : new URL(route).pathname; } catch { return undefined; }
  if (templates.includes(path)) return path;
  for (const template of templates) {
    const pattern = template.split("/").map(part => part.startsWith("[...") ? ".+" : part.startsWith("[") ? "[^/]+" : part).join("/");
    if (new RegExp(`^${pattern}$`).test(path)) return template;
  }
  return undefined;
}
