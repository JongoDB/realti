import type { NotificationCounts, NotificationDigestCounts } from "../db/schema";
import type { OutboundMail } from "../email/mailer";
import { notificationCopy as copy } from "../copy/notifications";
import { signUnsubscribe } from "./unsubscribe";

export type EnvelopeTemplate = { id: string; searchId: string; preferenceId: string; batchOn: string; evaluatedAt: Date; issuedAt: Date; keyVersion: string; counts: NotificationCounts; reminders: boolean; digest: boolean; windowStart?: Date | null; windowEnd?: Date | null; origin: string; postalAddress?: string };
const escape = (value: string) => value.replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
export function renderEnvelope(input: EnvelopeTemplate): Pick<OutboundMail, "subject" | "text" | "html" | "headers" | "idempotencyKey"> {
  const kinds = input.reminders && input.digest ? "both" : input.reminders ? "reminders" : "digest";
  const link = (kind: "reminders" | "digest" | "both") => `${input.origin}/api/email/unsubscribe/${signUnsubscribe({ preferenceId: input.preferenceId, kinds: kind, issuedAt: input.issuedAt, version: input.keyVersion })}`;
  const oneClick = link(kinds);
  const sections: { title: string; lines: string[] }[] = [];
  const links: { label: string; url: string; all?: boolean }[] = [];
  if (input.reminders) {
    const c = input.counts;
    const lines = [c.threeDays && `3 days away: ${c.threeDays} steps`, c.tomorrow && `Tomorrow: ${c.tomorrow} steps`, c.today && `Due today in your Plan: ${c.today} steps`, c.coordinator && `${c.coordinator} steps need an owner`, c.warnings && "Verify sources and dates in your Plan with your professional"].filter((v): v is string => typeof v === "string");
    sections.push({ title: "Plan reminders", lines });
    links.push({ label: "Stop reminders for this search", url: link("reminders") });
  }
  if (input.digest) {
    if (!input.postalAddress || !input.windowStart || !input.windowEnd || !input.counts.digest) throw new Error("Digest footer or bounds unavailable");
    const c = input.counts.digest;
    const labels = { homes: "Homes", votes: "Votes", comments: "Comments", steps: "Plan Steps", dates: "Confirmed dates", warnings: "Rule warnings" };
    const earlier = input.counts.digestEarlier;
    const currentLines: string[] = [];
    const earlierLines: string[] = [];
    if (input.counts.digestPartial !== undefined && typeof input.counts.digestPartial !== "boolean") throw new Error("Digest counts unavailable");
    for (const [key, label] of Object.entries(labels)) {
      const category = key as keyof NotificationDigestCounts;
      const total = c[category];
      const previous = earlier === undefined ? 0 : earlier[category];
      if (!Number.isSafeInteger(total) || total < 0 || !Number.isSafeInteger(previous) || previous < 0 || previous > total)
        throw new Error("Digest counts unavailable");
      const current = total - previous;
      if (current) currentLines.push(`${label}: ${current}`);
      if (previous) earlierLines.push(`${label}: ${previous}`);
    }
    const lines = [`${input.windowStart.toISOString()} to ${input.windowEnd.toISOString()} (UTC)`,
      ...(input.counts.digestPartial ? ["Partial first window"] : []), ...currentLines];
    sections.push({ title: "Weekly updates", lines });
    if (earlierLines.length) sections.push({ title: "Earlier changes not yet reported", lines: earlierLines });
    links.push({ label: "Stop weekly digests for this search", url: link("digest") });
  }
  const fullDate = new Intl.DateTimeFormat("en-US", { year: "numeric", month: "long", day: "numeric", timeZone: "UTC" }).format(new Date(input.batchOn + "T12:00:00Z"));
  const checked = `Plan dates checked for ${fullDate}`;
  const provenance = `Source: your saved Plan · As of ${input.evaluatedAt.toISOString()}`;
  const reason = [input.reminders && copy.reminderFooter, input.digest && `Realti subscription update · You requested this weekly workspace update. ${input.postalAddress}.`].filter(Boolean).join(" ");
  const detail = { label: "Sign in to see what changed", url: `${input.origin}/notifications?searchId=${input.searchId}` };
  links.push({ label: copy.stopAll, url: oneClick, all: true });
  // The human global-stop form uses the same disable-only token. One-click on
  // this URL always disables exactly the kinds frozen into the envelope.
  const subject = input.reminders ? input.digest ? "Realti: Plan reminders and weekly updates" : "Realti: Plan reminders" : "Realti: weekly updates";
  const text = [checked, ...sections.flatMap(s => [s.title, ...s.lines]), `${detail.label}: ${detail.url}`, provenance, reason, ...links.map(l => `${l.label}: ${l.url}`), copy.separateMail].join("\n\n");
  const anchor = (l: { label: string; url: string }) => `<p><a style="display:inline-block;padding:12px 0;color:#075985" href="${escape(l.url)}">${escape(l.label)}</a></p>`;
  const html = `<!doctype html><html lang="en"><body style="font:16px/1.5 Arial,sans-serif;color:#222;background:#fff"><main><h1>${escape(subject)}</h1><p>${escape(checked)}</p>${sections.map(s => `<section><h2>${escape(s.title)}</h2><ul>${s.lines.map(line => `<li>${escape(line)}</li>`).join("")}</ul></section>`).join("")}${anchor(detail)}<p>${escape(provenance)}</p><p>${escape(reason)}</p>${links.map(anchor).join("")}<p>${escape(copy.separateMail)}</p></main></body></html>`;
  return { subject, text, html, idempotencyKey: input.id, headers: { "List-Unsubscribe": `<${oneClick}>`, "List-Unsubscribe-Post": "List-Unsubscribe=One-Click" } };
}
