import { createHash } from "node:crypto";
import { canonicalJson, hashText, type Citation, type Rule, type StatePack } from "./model";
import type { RulesConnection } from "./persistence";
import { checkSourceUrl, validateSource } from "./source-rights";
import { pageNumbers } from "./source-text";
import type { SnapshotSection } from "./ai-types";
import type { RuleCandidateContext, RuleEvidenceView } from "./review-types";
import { sourceCheckWindow } from "./freshness";
import { validateComputedCommencement } from "./computed-commencement";

export const evidenceDigest = (value: unknown) => createHash("sha256").update(canonicalJson(value)).digest("hex");

export function sourceParagraphs(text: string) {
  const paragraphs: { index: number; text: string; start: number; end: number }[] = [];
  for (const match of text.matchAll(/[^\n]+(?:\n[^\n]+)*/g)) {
    if (!match[0].trim()) continue;
    paragraphs.push({ index: paragraphs.length + 1, text: match[0], start: match.index, end: match.index + match[0].length });
  }
  return paragraphs;
}

export function ruleCitations(rule: Rule, context?: Pick<StatePack, "calendars">): Citation[] {
  const citations = [...rule.citations];
  if (rule.effect.kind === "tax") for (const exemption of rule.effect.exemptions) citations.push(...exemption.citations);
  if (rule.effect.kind === "period" && rule.effect.calendarId) {
    const effect = rule.effect;
    const calendar = context?.calendars.find(c => c.calendarId === effect.calendarId && c.version === effect.calendarVersion);
    if (calendar) citations.push(...calendar.citations);
  }
  return [...new Map(citations.map(c => [canonicalJson(c), c])).values()];
}

type EvidenceRow = {
  source_id: string; canonical_url: string; publisher: string; permission_notes: string; rights: string;
  allowed_host: string; allowed_path: string; max_pdf_pages: number | null; interval_days: number;
  health: string; last_success_at: Date | string | null; next_due_at: Date | string;
  normalized_text: string; final_url: string | null; fetched_at: Date | string; page_map: unknown;
};
export async function snapshotEvidence(db: RulesConnection, sourceId: string, snapshotHash: string, now = new Date()) {
  const row = (await db.query<EvidenceRow>(`SELECT s.*,p.normalized_text,p.final_url,p.fetched_at,p.page_map
    FROM rule_sources s JOIN rule_source_snapshots p ON p.source_id=s.source_id
    WHERE s.source_id=$1 AND p.hash=$2`, [sourceId, snapshotHash])).rows[0];
  if (!row || hashText(row.normalized_text) !== snapshotHash) return { ok: false as const, code: "evidence_missing" };
  try {
    const source = validateSource({ sourceId: row.source_id, canonicalUrl: row.canonical_url, publisher: row.publisher,
      permissionNotes: row.permission_notes, rights: row.rights, allowedHost: row.allowed_host,
      allowedPath: row.allowed_path, maxPdfPages: row.max_pdf_pages, intervalDays: row.interval_days });
    checkSourceUrl(source, row.final_url ?? row.canonical_url);
  } catch { return { ok: false as const, code: "rights_denied" }; }
  const latest = (await db.query<{ snapshot_hash: string | null }>(`SELECT snapshot_hash FROM rule_source_observations
    WHERE source_id=$1 AND status='success' ORDER BY retrieved_at DESC,id DESC LIMIT 1`, [sourceId])).rows[0];
  const current = row.health === "healthy" && !!row.last_success_at && latest?.snapshot_hash === snapshotHash &&
    new Date(row.last_success_at).getTime() <= now.getTime() && !sourceCheckWindow({ intervalDays: row.interval_days, lastSuccessAt: row.last_success_at, nextDueAt: row.next_due_at }, now).overdue;
  return { ok: true as const, row, current };
}

export async function evidenceForRule(db: RulesConnection, rule: Rule, context?: RuleCandidateContext, now = new Date(), options: { rejectAmbiguousQuote?: boolean } = {}) {
  const citations: RuleEvidenceView[] = [];
  const sections: SnapshotSection[] = [];
  let lastVerifiedAt: string | null = null;
  for (const citation of ruleCitations(rule, context)) {
    const evidence = await snapshotEvidence(db, citation.sourceId, citation.snapshotHash, now);
    if (!evidence.ok) return evidence;
    const { row } = evidence;
    const paragraphs = sourceParagraphs(row.normalized_text);
    // Only the exact format emitted by draftEvidence selects paragraph offsets.
    // Legal section names such as "Paragraph 2" are not synthetic locators.
    const claimed = /^paragraphs ([1-9]\d*)-([1-9]\d*)$/.exec(citation.locator.section);
    const range = claimed ? {first:Number(claimed[1]),last:Number(claimed[2]??claimed[1])} : null;
    if(range && (range.first<1 || range.last<range.first || !paragraphs[range.first-1] || !paragraphs[range.last-1])) return {ok:false as const,code:"quote_invalid"};
    let lower=range?paragraphs[range.first-1].start:0;
    let upper=range?paragraphs[range.last-1].end:row.normalized_text.length;
    if(citation.locator.page!==null) {
      if(!pageNumbers(row.page_map).includes(citation.locator.page))return {ok:false as const,code:"quote_invalid"};
      if(Array.isArray(row.page_map)&&row.page_map.some(p=>typeof p==="object"&&p!==null)){
        const page=row.page_map.find(p=>p&&typeof p==="object"&&p.page===citation.locator.page);
        if(!page||!Number.isInteger(page.start)||!Number.isInteger(page.end)||page.start<0||page.end>row.normalized_text.length||page.end<page.start)return {ok:false as const,code:"quote_invalid"};
        lower=Math.max(lower,page.start);upper=Math.min(upper,page.end);
      }
    }
    const start=row.normalized_text.indexOf(citation.quote,lower);
    if(!citation.quote || start<lower || start+citation.quote.length>upper)return {ok:false as const,code:"quote_invalid"};
    if (options.rejectAmbiguousQuote && !range) {
      const first = row.normalized_text.indexOf(citation.quote);
      if (row.normalized_text.indexOf(citation.quote, first + 1) !== -1) return { ok: false as const, code: "ambiguous_quote" };
    }
    const covering=range?paragraphs.slice(range.first-1,range.last):paragraphs.filter(p=>p.start<start+citation.quote.length&&p.end>start);
    if(!covering.length)return {ok:false as const,code:"quote_invalid"};
    // The locator selects the public section, not the first same-text occurrence.
    // Include the whole selected range and one adjacent paragraph on each side.
    const first=paragraphs[Math.max(0,covering[0].index-2)];
    const last=paragraphs[Math.min(paragraphs.length-1,covering.at(-1)!.index)];
    sections.push({ sourceId: citation.sourceId, snapshotHash: citation.snapshotHash,
      text: row.normalized_text.slice(first.start, last.end), start: first.start, end: last.end,
      locator: citation.locator, rights: row.rights as "public_government" | "permitted_public" });
    citations.push({ sourceId: citation.sourceId, snapshotHash: citation.snapshotHash, sourceUrl: row.canonical_url,
      publisher: row.publisher, quote: citation.quote, locator: citation.locator,
      retrievedAt: new Date(row.fetched_at).toISOString(), current: evidence.current });
    if (!evidence.current) return { ok: false as const, code: "evidence_stale" };
    const verified = new Date(row.last_success_at!).toISOString();
    if (lastVerifiedAt === null || verified < lastVerifiedAt) lastVerifiedAt = verified;
  }
  const unique = [...new Map(sections.map(s => [canonicalJson(s), s])).values()];
  return { ok: true as const, sections: unique, citations, evidenceHash: evidenceDigest(unique), lastVerifiedAt };
}

// A model date must be literal or explicitly computed from cited permitted text.
// No date inferred from retrieval,
// paragraph order, a prompt, or a private transaction date is evidence of law.
export function validateRuleDateEvidence(rule: Rule, texts: string[]) {
  const text=texts.join("\n").normalize("NFC").toLowerCase().replace(/[,]/g,"");
  const months=["january","february","march","april","may","june","july","august","september","october","november","december"];
  const literalDate = (date: string | null) => {
    if(date===null)return true;
    const [year,month,day]=date.split("-").map(Number);
    const name=months[month-1];
    return new RegExp(`\\b${date}\\b`).test(text)||new RegExp(`\\b${name} ${day}(?:st|nd|rd|th)? ${year}\\b`).test(text)||new RegExp(`\\b${day}(?:st|nd|rd|th)? ${name} ${year}\\b`).test(text);
  };
  const startValid = rule.computedCommencement === undefined ? literalDate(rule.effectiveFrom) : validateComputedCommencement(rule, texts);
  if(!startValid || !literalDate(rule.effectiveTo))return false;
  if(rule.effect.kind!=="period" || !("annual" in rule.effect))return true;
  const {month,day}=rule.effect.annual;
  const name=months[month-1],short=name.slice(0,3);
  const named=new RegExp(`\\b(?:${name}|${short}\\.?)\\s+${day}(?:st|nd|rd|th)?\\b`);
  const reverse=new RegExp(`\\b${day}(?:st|nd|rd|th)?\\s+(?:${name}|${short}\\.?)\\b`);
  const numeric=new RegExp(`\\b0?${month}[/-]0?${day}\\b`);
  return named.test(text)||reverse.test(text)||numeric.test(text);
}
