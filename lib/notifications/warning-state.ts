import { createHash } from "node:crypto";
import { ruleContentHash, type Facts, type StatePack } from "../state-rules/model";
import { evaluateCondition, evaluateScope, factValue } from "../state-rules/conditions";
import { selectRuleVersion } from "../state-rules/selection";
import { propertyZone } from "../state-rules/periods";

export const notificationWarningKinds = ["needs_recheck", "rule_updated", "retired", "source_check_overdue"] as const;
export type NotificationWarningKind = typeof notificationWarningKinds[number];
export type NotificationWarningInput = {
  ruleId: string | null;
  ruleVersion: string | null;
  packs: readonly StatePack[];
  facts: Facts;
  now: Date;
  overduePins: ReadonlySet<string>;
};
export type NotificationWarningState = { onFile: boolean; warnings: NotificationWarningKind[]; evidenceRevision: string };

/** Public warning metadata only; no Plan facts or source content enter the hash. */
export function notificationWarningState(input: NotificationWarningInput): NotificationWarningState {
  const packs = [...input.packs].sort((a, b) => a.release - b.release);
  const pinned = packs.flatMap(pack => pack.rules).findLast(rule => rule.ruleId === input.ruleId && String(rule.version) === input.ruleVersion);
  if (!pinned) return { onFile: false, warnings: [], evidenceRevision: createHash("sha256")
    .update(JSON.stringify([input.ruleId, input.ruleVersion, "not_on_file"])).digest("hex") };
  const warnings: NotificationWarningKind[] = [];
  if (pinned?.status === "needs-re-check") warnings.push("needs_recheck");
  if (pinned?.status === "retired") warnings.push("retired");
  if (input.ruleId && input.ruleVersion && input.overduePins.has(`${input.ruleId}@${input.ruleVersion}`)) warnings.push("source_check_overdue");
  const currentPacks = packs.filter(pack => pack.state === factValue(input.facts, "home.state"));
  const declarations = [...new Map(currentPacks.flatMap(pack => pack.facts).map(fact => [fact.key, fact])).values()];
  const zone = propertyZone(currentPacks.at(-1) ?? { countyTimeZones: [] }, input.facts) ?? "UTC";
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit" }).format(input.now);
  const versions = pinned ? packs.flatMap(pack => pack.rules).filter(rule => rule.ruleId === pinned.ruleId) : [];
  const selected = selectRuleVersion(versions, input.facts, today)?.selected;
  if (pinned && selected && selected.version > pinned.version && evaluateScope(selected.scope, input.facts).value === true
    && evaluateCondition({ facts: declarations }, selected.appliesWhen, input.facts).value === true) warnings.push("rule_updated");
  warnings.sort((a, b) => notificationWarningKinds.indexOf(a) - notificationWarningKinds.indexOf(b));
  // Only public pinned-rule metadata, pack/calendar versions and derived warning
  // flags are retained. Facts, source text, user data and clock ticks are absent.
  const metadata = [input.ruleId, input.ruleVersion, pinned ? [ruleContentHash(pinned), pinned.status, pinned.lastVerifiedAt] : "not_on_file",
    packs.map(pack => [pack.state, pack.release, pack.calendars.map(calendar => [calendar.calendarId, calendar.version])]), warnings];
  return { onFile: !!pinned, warnings, evidenceRevision: createHash("sha256").update(JSON.stringify(metadata)).digest("hex") };
}
