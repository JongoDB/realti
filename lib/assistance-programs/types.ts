import type { ReferenceSourceView } from "../../components/realti/rule-source";

export type CountyLimitValues = {
  purchasePriceLimitCents: number;
  incomeLimitOneTwoCents: number;
  incomeLimitThreePlusCents: number;
};
export type AssistanceCountyView = {
  countyFips: string; name: string; limits: CountyLimitValues | null;
  effectiveFrom: string | null; checkedAt: string;
  qualifications: string[]; sources: ReferenceSourceView[];
};
export type AssistanceProgramView = {
  id: string; name: string; kind: "mortgage" | "assistance" | "directory";
  url: string; fallbackUrl: string | null; summary: string | null;
  publicCriteria: string[]; stale: boolean; sources: ReferenceSourceView[];
};
// This DTO contains public reference material only. It accepts no applicant,
// financing, intake, price, membership-count or underwriting information.
export type AssistanceReferenceView = {
  state: string | null; noHome: boolean; eligibilityNotice: string | null;
  agencyLabel?: string | null;
  automation: "disabled" | "overdue" | "current" | null;
  county: AssistanceCountyView | null; programs: AssistanceProgramView[];
  notices: string[];
};
