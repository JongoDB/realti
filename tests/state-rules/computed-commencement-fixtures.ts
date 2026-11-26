import { hashText } from "../../lib/state-rules/model";
import { publicPack } from "./storage-fixtures";

// Entirely synthetic authority: this fixture never claims to quote §1908.
// It cannot be imported into a shared database or promoted to the PA pack.
export function computedFixture() {
  const approvalText = "The 2nd day of October, A.D. 2024.";
  const delayText = "This act shall take effect in 60 days.";
  const authorityText = "In computing this period, exclude the first day and include the last day.";
  const enactmentText = `${approvalText}\n\n${delayText}`;
  const pin = (sourceId: string, text: string, section: string, quote: string) => ({ sourceId, snapshotHash: hashText(text), locator: { section, page: null }, quote });
  const approval = pin("synthetic-enactment", enactmentText, "approval", approvalText);
  const delay = pin("synthetic-enactment", enactmentText, "commencement", delayText);
  const authority = pin("synthetic-counting", authorityText, "counting", authorityText);
  const rule = {
    ...publicPack().rules[0], ruleId: "PA.synthetic.computed", scope: { state: "PA" },
    appliesWhen: { eq: ["home.state", "PA"] as [string, string] },
    effectiveFrom: "2024-12-01", citations: [approval, delay, authority],
    computedCommencement: { approval, delay, days: 60,
      countingRule: { state: "PA", authority, mode: "calendar_exclude_first_include_last" as const } },
  };
  const source = (sourceId: string, text: string) => ({ sourceId, url: `https://example.invalid/${sourceId}`, publisher: "Synthetic test authority", rights: "public_government" as const,
    permissionNotes: "Synthetic fixture only; no real law or public authority claimed.", synthetic: true,
    snapshots: [{ text, hash: hashText(text), retrievedAt: "2026-11-01T00:00:00Z", pages: [] }] });
  const pack = { ...publicPack(), state: "PA", fixtureOnly: true, facts: [], rules: [rule],
    sources: [source("synthetic-enactment", enactmentText), source("synthetic-counting", authorityText)] };
  return { pack, rule, texts: [enactmentText, authorityText], approval, delay, authority };
}
