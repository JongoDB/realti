import { canonicalJson, computedCommencementSchema, dateSchema, type Rule } from "./model";

const months = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];
const monthPattern = months.join("|");
const monthFirst = new RegExp(`^(${monthPattern}) (\\d{1,2})(st|nd|rd|th)?(?:,)? (\\d{4})$`, "i");
const dayFirst = new RegExp(`^(?:the )?(\\d{1,2})(st|nd|rd|th)?(?: day of)? (${monthPattern})(?:,)? (?:a\\.d\\. )?(\\d{4})$`, "i");

function quotedDate(quote: string): string | null {
  const text = quote.normalize("NFC").trim().replace(/\s+/g, " ").replace(/\.$/, "");
  if (dateSchema.safeParse(text).success) return text;
  const forward = monthFirst.exec(text);
  const reverse = dayFirst.exec(text);
  if (!forward && !reverse) return null;
  const day = Number(forward ? forward[2] : reverse![1]);
  const suffix = forward ? forward[3] : reverse![2];
  const expectedSuffix = day % 100 >= 11 && day % 100 <= 13 ? "th" : (["th", "st", "nd", "rd"][day % 10] ?? "th");
  if (suffix && suffix.toLowerCase() !== expectedSuffix) return null;
  const month = months.indexOf((forward ? forward[1] : reverse![3]).toLowerCase()) + 1;
  const year = forward ? forward[4] : reverse![4];
  const iso = `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
  return dateSchema.safeParse(iso).success ? iso : null;
}

// Only an explicit, fully cited declaration opts into this calculation. The
// independent checker/owner still decide whether its legal authority applies.
export function validateComputedCommencement(rule: Rule, texts: string[]): boolean {
  const parsed = computedCommencementSchema.safeParse(rule.computedCommencement);
  if (!parsed.success || !rule.effectiveFrom) return false;
  const basis = parsed.data;
  if (basis.countingRule.state !== rule.scope.state || basis.approval.sourceId !== basis.delay.sourceId || basis.approval.snapshotHash !== basis.delay.snapshotHash) return false;
  for (const citation of [basis.approval, basis.delay, basis.countingRule.authority]) {
    if (!rule.citations.some(item => canonicalJson(item) === canonicalJson(citation))) return false;
    if (!texts.some(text => text.includes(citation.quote))) return false;
  }
  const approval = quotedDate(basis.approval.quote);
  const clause = /^(?:this act|this section) shall take effect in ([1-9]\d*) days\.?$/i.exec(basis.delay.quote.trim().replace(/\s+/g, " "));
  if (!approval || !clause || Number(clause[1]) !== basis.days) return false;
  // UTC is used only for date arithmetic, never as a fabricated legal cutoff.
  const computed = new Date(Date.parse(`${approval}T00:00:00Z`) + basis.days * 86_400_000).toISOString().slice(0, 10);
  return dateSchema.safeParse(computed).success && computed === rule.effectiveFrom;
}
