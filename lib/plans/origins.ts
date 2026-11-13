import type { CountingConvention } from "../state-rules/periods";
import type { Rule } from "../state-rules/model";

export type Phase = Rule["phase"];
export type GeneratedFields = {
  title: string; reason: string; ownerRole: string; domain: string;
  source: { kind: "manual" | "state_rule"; url: string | null; quote: string | null; locator: string | null; ruleId: string | null; ruleVersion: string | null };
  fullText: string;
  inputReferences: string[];
  asOf: string;
  asOfZone: string;
  templateVerifiedOn: string | null;
  askRole: Rule["askRole"] | null;
  order: number;
  requiredDocumentCode: string | null;
};
// Reserved for RLT-45b. Generation never writes operative Step dates.
export type DateProposal = { on: string | null; convention: CountingConvention; inputHash: string; ruleVersion: string };
