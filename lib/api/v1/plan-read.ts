import "server-only";
import { and, eq, inArray, sql } from "drizzle-orm";
import type { RuleSourceView } from "../../../components/realti/rule-source";
import type { StepDateView } from "../../../components/realti/plan/step-detail";
import type { AssistanceReferenceView } from "../../assistance-programs/types";
import { getDb } from "../../db/client";
import { homes, user } from "../../db/schema";
import { readStepReminderNotice } from "../../notifications/reminder-view";
import type { CompletionView } from "../../plans/completion";
import { readPlanChanges, type PlanChange, type PlanChangesView } from "../../plans/review";
import { readPlanScreen, readPlanStepDetail, type PlanScreen, type PlanScreenRow, type PlanPreviewRow, type PlanScreenHome } from "../../plans/screen";
import { workspaceRoleLabels } from "../../roles";
import { searchNavItems } from "../../search-nav";
import { readSearchNativeNav } from "../../searches/native-nav";
import { listSearchSwitcher, redirectsHome } from "../../searches/switcher";
import { admitPlanSearch, admitPlanStep } from "./plan-admission";
import type { PlanData, PlanDateData, PlanPreviewRowData, PlanReviewData, PlanSourceData, PlanStepData, PlanStoredRow } from "./plan-view-schema";

const denied = () => ({ ok: false as const, code: "not_found" as const });
const firstName = (name: string | null | undefined, fallback = "Member") => name?.trim().split(/\s+/)[0] || fallback;
// These readers construct attribution from user.name, never personName/email.
// Preserve their fixed erasure and role fallbacks instead of shortening them.
const fixedLabels = new Set(["Member", "Former member", "Household member", "Participant", "Owner", ...Object.values(workspaceRoleLabels)]);
const attributionName = (name: string) => name === "Participant" ? "Member" : fixedLabels.has(name) ? name : firstName(name);
function publicUrl(value: string | null) {
  if (!value) return null;
  try { const url = new URL(value); return url.protocol === "https:" && !url.username && !url.password ? value : null; }
  catch { return null; }
}

export function projectPlanSource(value: RuleSourceView): PlanSourceData {
  return { kind: value.kind, pin: value.pin ? { ruleId: value.pin.ruleId, ruleVersion: value.pin.ruleVersion } : null,
    originalStatus: value.originalStatus, status: value.status, authorityKind: value.authorityKind ?? null, checkStatus: value.checkStatus,
    effectiveOn: value.effectiveOn, verifiedAt: value.verifiedAt, inputAsOf: value.inputAsOf, inputAsOfZone: value.inputAsOfZone,
    templateVerifiedOn: value.templateVerifiedOn ?? null, available: value.available,
    url: value.available ? publicUrl(value.url) : null, quote: value.available ? value.quote : null, locator: value.available ? value.locator : null,
    warnings: [...value.warnings], askRole: value.askRole };
}
export function projectPlanDate(value: StepDateView): PlanDateData {
  return { kind: value.kind, on: value.on, zone: value.zone, cutoff: value.cutoff, computedUtc: value.computedUtc,
    attribution: value.attribution ? { actor: attributionName(value.attribution.actor), at: value.attribution.at } : null,
    missing: [...value.missing], derivation: value.derivation.map(row => ({ label: row.label, value: row.value })) };
}
function projectReference(value: AssistanceReferenceView): AssistanceReferenceView {
  const sources = (rows: NonNullable<AssistanceReferenceView["county"]>["sources"]) => rows.map(row => ({ kind: row.kind,
    url: row.available ? publicUrl(row.url) : null, publisher: row.publisher, locator: row.available ? row.locator : null,
    sourcePeriod: row.sourcePeriod, effectiveOn: row.effectiveOn, checkedAt: row.checkedAt, warnings: [...row.warnings], available: row.available, askRole: row.askRole }));
  return { state: value.state, noHome: value.noHome, eligibilityNotice: value.eligibilityNotice, agencyLabel: value.agencyLabel ?? null,
    automation: value.automation, notices: [...value.notices], county: value.county ? {
      countyFips: value.county.countyFips, name: value.county.name,
      limits: value.county.limits ? { purchasePriceLimitCents: value.county.limits.purchasePriceLimitCents,
        incomeLimitOneTwoCents: value.county.limits.incomeLimitOneTwoCents, incomeLimitThreePlusCents: value.county.limits.incomeLimitThreePlusCents } : null,
      effectiveFrom: value.county.effectiveFrom, checkedAt: value.county.checkedAt, qualifications: [...value.county.qualifications], sources: sources(value.county.sources),
    } : null, programs: value.programs.map(row => ({ id: row.id, name: row.name, kind: row.kind, url: row.url,
      fallbackUrl: row.fallbackUrl, summary: row.summary, publicCriteria: [...row.publicCriteria], stale: row.stale, sources: sources(row.sources) })) };
}
const homeView = (value: PlanScreenHome | null) => value ? { id: value.id, address: value.address } : null;
const selectionQuery = (home: PlanScreenHome | null, requestedHomeId?: string | null) => home ? `?homeId=${home.id}` : requestedHomeId === null ? "?homeId=" : "";
const pathFor = (searchId: string, home: PlanScreenHome | null, requestedHomeId?: string | null) => `/s/${searchId}/plan${selectionQuery(home, requestedHomeId)}`;
function previewRow(row: PlanPreviewRow, searchId: string, home: PlanScreenHome | null, reference: AssistanceReferenceView, requestedHomeId?: string | null): PlanPreviewRowData {
  return { title: row.title, fullText: row.fullText ?? null, reason: row.reason, phase: row.phase,
    ownerRole: row.ownerRole, ownerLabel: row.ownerLabel === null ? null : attributionName(row.ownerLabel), date: projectPlanDate(row.date), source: projectPlanSource(row.source), requiredDocumentRole: row.requiredDocumentRole,
    ...(row.guide ? { guide: { kind: "buyer-agreement" as const, href: pathFor(searchId, home, requestedHomeId) } } : {}),
    ...(row.reference ? { reference: projectReference(reference) } : {}) };
}
function stepActions(row: PlanScreenRow): PlanStoredRow["actions"] {
  const actions: PlanStoredRow["actions"] = [];
  if (row.canChange) {
    if (row.status === "todo") actions.push({ key: "start" }, { key: "complete" });
    else if (row.status === "in_progress") actions.push({ key: "complete" }, { key: "reset" });
    else if (row.status === "done") actions.push({ key: "reopen" });
  }
  if (row.canConfirmDate) actions.push({ key: "confirm-date" });
  if (row.canRemove) actions.push({ key: "remove" });
  return actions;
}
function storedRow(row: PlanScreenRow, names: Map<string, string>): PlanStoredRow {
  return { id: row.id, title: row.title, reason: row.reason, phase: row.origin?.phase ?? null, status: row.status,
    ownerRole: row.ownerRole, ownerLabel: row.assignedUserId ? names.get(row.assignedUserId) ?? workspaceRoleLabels[row.ownerRole as keyof typeof workspaceRoleLabels] ?? "Member" : row.ownerLabel,
    date: projectPlanDate(row.date), source: projectPlanSource(row.source), readOnlyReason: row.readOnlyReason,
    dueState: row.dueState, actions: stepActions(row) };
}
async function actualNames(ids: (string | null)[]) {
  const unique = [...new Set(ids.filter((id): id is string => !!id))];
  const rows = unique.length ? await getDb().select({ id: user.id, name: user.name }).from(user).where(inArray(user.id, unique)) : [];
  return new Map(rows.map(row => [row.id, firstName(row.name)]));
}
function publicCompletion(value: CompletionView, ownerLabel: string): PlanStepData["completion"] {
  return { stepId: value.stepId, title: value.title, status: value.status, version: value.version, ownerRole: value.ownerRole, ownerLabel,
    requiresNote: value.requiresNote, canChange: value.canChange, canReset: value.canReset, readOnlyReason: value.readOnlyReason ?? null,
    completed: value.completed ? { actor: attributionName(value.completed.actor), at: value.completed.at, ownerRole: value.completed.ownerRole } : null,
    history: value.history.map(row => ({ event: row.event, at: row.at, actor: attributionName(row.actor), ownerRole: row.ownerRole, note: row.note })) };
}
function comparisonDate(value: PlanChange["old"]["date"]): PlanDateData {
  const convention = value.derivation, period = convention?.period, rows: PlanDateData["derivation"] = [];
  if (convention && period) {
    const anchors = "anchorChoice" in period && period.anchorChoice ? period.anchorChoice.events : [period.anchor];
    for (const [i, key] of anchors.entries()) {
      const input = convention.inputs[key], event = input?.value;
      rows.push({ label: anchors.length > 1 ? `Anchor ${i + 1}` : "Anchor", value: event && typeof event === "object" && "on" in event ? String(event.on) : null },
        { label: `Input as of (${key})`, value: input?.asOf ?? null });
    }
    if ("anchorChoice" in period && period.anchorChoice) rows.push({ label: "Anchor selection", value: period.anchorChoice.operator === "earliest" ? "Earliest" : "Latest" });
    if ("offset" in period) {
      const days = typeof period.offset.days === "number" ? period.offset.days : convention.inputs[period.offset.days.fact]?.value;
      rows.push({ label: "Days", value: typeof days === "number" ? String(days) : null },
        { label: "Count", value: period.count === "business" ? "Business days" : "Calendar days" },
        { label: "Direction", value: period.offset.direction === "before" ? "Before anchor" : "After anchor" },
        { label: "Include anchor", value: period.includeAnchor ? "Yes" : "No" });
    } else rows.push({ label: "Annual date", value: `${period.annual.month}/${period.annual.day}` }, { label: "First occurrence", value: "On or after the anchor" });
    if (period.calendarId) rows.push({ label: "Calendar", value: `${period.calendarId} · ${period.calendarVersion}` });
    rows.push({ label: "Roll", value: period.roll === "next_business" ? "Next business day" : period.roll === "previous_business" ? "Previous business day" : "None" });
    if (convention.absoluteDate) rows.push({ label: "Absolute date", value: convention.absoluteDate.on }, { label: "Absolute date as of", value: convention.absoluteDate.asOf });
  }
  return { kind: value.kind, on: value.on ?? null, zone: value.zone ?? convention?.propertyZone ?? null,
    cutoff: value.cutoff ?? period?.cutoff ?? null, computedUtc: value.computedUtc ?? convention?.computedUtc ?? null,
    attribution: value.by && value.at ? { actor: attributionName(value.by), at: value.at } : null, missing: [], derivation: rows };
}
function comparisonFields(value: PlanChange["old"]) {
  const source = value.source;
  return { title: value.title, reason: value.reason, domain: value.domain, ownerRole: value.ownerRole, assigned: value.assignedUserId !== null,
    date: comparisonDate(value.date), source: projectPlanSource({ kind: source.kind === "document" ? "document" : source.kind === "state_rule" ? "state_rule" : "manual",
      pin: source.ruleId && source.ruleVersion ? { ruleId: source.ruleId, ruleVersion: source.ruleVersion } : null,
      originalStatus: null, status: null, checkStatus: null, effectiveOn: null, verifiedAt: null, inputAsOf: null, inputAsOfZone: null,
      available: source.available, url: source.url, quote: source.quote, locator: source.locator, askRole: null, warnings: source.notice ? [source.notice] : [] }) };
}
async function reviewView(actor: string, searchId: string): Promise<PlanReviewData> {
  const href = `/s/${searchId}/plan`;
  let result: PlanChangesView | Awaited<ReturnType<typeof readPlanChanges>>;
  try { result = await readPlanChanges(actor, searchId); }
  catch { return { state: "unavailable", code: "server_error", href }; }
  if (!result.ok) return { state: "unavailable", code: result.code, href };
  const item = (row: Pick<PlanChange, "old" | "proposed" | "causes" | "notices">) => ({ old: comparisonFields(row.old), proposed: row.proposed ? comparisonFields(row.proposed) : null,
    causes: [...row.causes], notices: [...row.notices] });
  return { state: "available", changes: result.changes.map(row => ({ stepId: row.stepId, ...item(row) })),
    proposals: result.proposals.map(item), gaps: result.gaps.map(gap => gap.text), warnings: [...result.warnings], href };
}
function webActions(view: Exclude<PlanScreen, { ok: false }>, searchId: string, requestedHomeId?: string | null): PlanData["actions"] {
  if (!view.household) return [];
  const href = pathFor(searchId, view.context, requestedHomeId), actions: PlanData["actions"] = [{ key: "intake", href: `/s/${searchId}/plan/intake${selectionQuery(view.context, requestedHomeId)}` }];
  if (view.canBuild) actions.push({ key: "build", href });
  if (view.canRefresh) actions.push({ key: "refresh", href });
  if (view.canUseHome) actions.push({ key: "use-home", href });
  return actions;
}
async function finalSearchScope(actor: string, searchId: string, role: string, home: PlanScreenHome | null) {
  const current = await admitPlanSearch(actor, searchId);
  if (!current.ok || current.role !== role) return false;
  if (!home) return true;
  const [target] = await getDb().select({ id: homes.id }).from(homes).where(and(eq(homes.id, home.id), eq(homes.searchId, searchId),
    sql`exists (select 1 from searches where id=${searchId}::uuid and deletion_request_id is null)`,
    sql`exists (select 1 from memberships where user_id=${actor} and search_id=${searchId}::uuid and role=${role} and removed_at is null)`));
  return !!target;
}

export async function readPlanApi(actor: string | null, searchId: string, homeId?: string | null) {
  const access = await admitPlanSearch(actor, searchId);
  if (!access.ok) return access;
  const view = await readPlanScreen(access.userId, searchId, homeId);
  if (!view.ok) return view;
  const rows = view.mode === "stored" ? [...view.groups.open, ...view.groups.afterClosing, ...view.groups.completed, ...view.groups.earlier] : [];
  const [names, navigation, switcher, review] = await Promise.all([
    actualNames([access.userId, ...rows.map(row => row.assignedUserId)]), readSearchNativeNav(searchId, access.role), listSearchSwitcher(access.userId),
    view.mode === "stored" ? reviewView(access.userId, searchId) : null,
  ]);
  if (!await finalSearchScope(access.userId, searchId, access.role, view.context)) return denied();
  const display = view.mode === "preview" ? view.preview : view;
  const base = { searchId, searchName: view.searchName, viewer: { userId: access.userId, name: names.get(access.userId) ?? "Member", role: access.role },
    nav: searchNavItems(searchId, `/s/${searchId}/plan`, { ...navigation.options, surface: "phone" }), allSearches: !redirectsHome(switcher.rows), phase: view.phase, context: homeView(view.context),
    notice: display.notice, guidance: display.guidance, reviewGaps: [...display.reviewGaps], actions: webActions(view, searchId, homeId) };
  if (view.mode === "preview") return { ok: true as const, ...base, mode: "preview" as const,
    preview: { steps: view.preview.steps.map(row => previewRow(row, searchId, view.context, view.assistanceReference, homeId)),
      later: view.preview.later.map(row => previewRow(row, searchId, view.context, view.assistanceReference, homeId)) } } satisfies { ok: true } & PlanData;
  return { ok: true as const, ...base, mode: "stored" as const,
    groups: { open: view.groups.open.map(row => storedRow(row, names)), afterClosing: view.groups.afterClosing.map(row => storedRow(row, names)),
      later: view.groups.later.map(row => previewRow(row, searchId, view.context, view.assistanceReference, homeId)),
      completed: view.groups.completed.map(row => storedRow(row, names)), earlier: view.groups.earlier.map(row => storedRow(row, names)) },
    counts: { open: view.counts.open, afterClosing: view.counts.afterClosing, later: view.counts.later, completed: view.counts.completed, earlier: view.counts.earlier },
    nextUp: view.nextUp ? { id: view.nextUp.id, title: view.nextUp.title } : null, review: review! } satisfies { ok: true } & PlanData;
}
export async function readPlanStepApi(actor: string | null, searchId: string, stepId: string) {
  const access = await admitPlanStep(actor, searchId, stepId);
  if (!access.ok) return access;
  const detail = await readPlanStepDetail(access.userId, searchId, stepId);
  if (!detail.ok) return detail;
  const [names, reminder] = await Promise.all([actualNames([access.userId, detail.row.assignedUserId]),
    readStepReminderNotice(access.userId, searchId, detail.row).catch(() => null)]);
  const current = await admitPlanStep(access.userId, searchId, stepId);
  if (!current.ok || current.role !== access.role) return denied();
  const row = storedRow(detail.row, names);
  return { ok: true as const, searchId, searchName: detail.searchName,
    viewer: { userId: access.userId, name: names.get(access.userId) ?? "Member", role: access.role }, phase: detail.phase, context: homeView(detail.context),
    row: { ...row, fullText: detail.row.origin?.fullText ?? null }, completion: publicCompletion(detail.completion, row.ownerLabel),
    documents: detail.documents.map(document => ({ title: document.available ? document.title : null, available: document.available, metadataOnly: document.metadataOnly })),
    requiredDocumentRole: detail.requiredDocumentRole,
    ...(detail.buyerAgreement ? { guide: { kind: "buyer-agreement" as const, href: `/s/${searchId}/plan/steps/${stepId}` } } : {}),
    ...(detail.assistanceReference ? { reference: projectReference(detail.assistanceReference) } : {}),
    ...(reminder ? { reminder: { reminders: reminder.reminders, service: reminder.service, needsOwner: reminder.needsOwner, canEnable: reminder.canEnable,
      outcome: reminder.outcome, href: `/notifications?searchId=${searchId}` } } : {}) } satisfies { ok: true } & PlanStepData;
}
