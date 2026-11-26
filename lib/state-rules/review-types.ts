import type { Calendar, FactDeclaration, Rule, StatePack } from "./model";
import type { SourceDiffInput } from "./source-diff";

export type ReviewActor = { userId: string; email: string };
export type RuleStatus = Rule["status"];
export type ReviewResult<T extends object = Record<never, never>> = ({ ok: true } & T) | { ok: false; code: string };
export type RuleRecheckContext = {
  parentRuleId: string; parentVersion: number; parentRevision: number; parentContentHash: string;
  transitionKey: string; sourceId: string; oldHash: string; newHash: string; sourceReviewItemId: string;
};
export type RuleCandidateContext = {
  schemaVersion: 1;
  state: string;
  facts: FactDeclaration[];
  calendars: Calendar[];
  countyTimeZones: StatePack["countyTimeZones"];
  origin?: "recheck";
  recheck?: RuleRecheckContext;
};
export type ReviewFinding = {
  field: string;
  finding: string;
  spans: { sourceId: string; snapshotHash: string; start: number; end: number }[];
};
export type RuleEvidenceView = {
  sourceId: string; snapshotHash: string; sourceUrl: string; publisher: string;
  quote: string; locator: { section: string; page: number | null };
  retrievedAt: string; current: boolean;
};
export type RuleCheckView = {
  id: string; stage: "draft" | "check"; result: string; checkedAt: string;
  requestedModel: string | null; returnedModel: string | null; provider: string | null;
  inputTokens: number | null; outputTokens: number | null;
  contentHash: string; evidenceHash: string; findings: ReviewFinding[];
};
export type RuleStatusEventView = {
  id: string; previousStatus: RuleStatus | null; nextStatus: RuleStatus;
  revision: number; reason: string; createdAt: string; actor: string;
};
export type RuleReviewView = {
  ruleId: string; version: number; contentHash: string; rule: Rule;
  status: RuleStatus; verificationBadge: "AI-drafted" | "Confirmed"; revision: number;
  lastVerifiedAt: string | null; confirmedAt: string | null; reviewer: string | null; basis: string | null;
  eligibleToConfirm: boolean; blockedReasons: string[]; currentEvidenceHash: string | null;
  citations: RuleEvidenceView[]; checks: RuleCheckView[]; history: RuleStatusEventView[];
  affectedVersions: number; affectedSteps: number;
};
export type RuleReviewItemView = {
  id: string; ruleId: string; version: number; state: "pending" | "resolved" | "dismissed";
  kind: string; cause: string; revision: number; candidate: Rule | null; context: RuleCandidateContext | null;
  redraftRequired?: boolean;
  proposalItemId?: string | null;
  currentRule: Rule | null; contentHash: string | null; evidenceHash: string | null;
  findings: ReviewFinding[]; createdAt: string; updatedAt: string; dispositionReason: string | null;
  citations: RuleEvidenceView[]; checks: RuleCheckView[]; history: RuleStatusEventView[];
  affectedVersions: number; affectedSteps: number;
  sourceDiffs: SourceDiffInput[];
};
export type RuleCorrectionView = {
  id: string; ruleId: string; version: number; submitterRole: string | null;
  category: string; field: string | null; suggestedValue: unknown; sourceId: string | null; locator: unknown;
  state: string; revision: number; createdAt: string; dispositionReason: string | null;
};
export type RuleReviewOverview = {
  rules: RuleReviewRuleSummary[]; queue: RuleReviewSummary[]; corrections: RuleCorrectionView[];
  history?: RuleReviewSummary[];
  pagination?: { page: number; historyPage: number; hasMore: boolean; historyHasMore: boolean; rulePage?:number; rulesHasMore?:boolean };
  budgets: { initial: { capMicros: number; usedMicros: number; closedStates?:string[] }; monthly: { capMicros: number; usedMicros: number; period: string } };
  live: { enabled: boolean; path: string | null; disabledReasons: string[] };
  sources: RuleReviewSourceSummary[];
  jobs: { id: string; stage: string; state: string; attempts: number; code: string | null;
    createdAt: string; reservedCostMicros: number; actualCostMicros: number | null; settled: boolean }[];
};
export type RuleReviewSummary = Pick<RuleReviewItemView, "id" | "ruleId" | "version" | "state" | "kind" | "cause" | "revision" | "createdAt" | "updatedAt" | "dispositionReason" | "redraftRequired" | "proposalItemId"> & { regionState?: string };
export type RuleReviewRuleSummary = Pick<RuleReviewView, "ruleId" | "version" | "status" | "verificationBadge" | "revision" | "lastVerifiedAt">;
export type RuleReviewSourceSummary = { sourceId: string; snapshotHash: string; paragraphCount: number | null };
export type RuleReviewSourceDetail = RuleReviewSourceSummary & { paragraphCount:number; sourceUrl: string; publisher: string; retrievedAt: string; text: string; current: boolean; referenceOnly: boolean; paragraphs: { index: number; text: string }[] };
export type RuleReviewQuery = { state?: string; cause?: string; status?: "pending" | "resolved" | "dismissed"; page?: number; historyPage?: number; rulePage?:number };
