import { createHash } from "node:crypto";
import { canonicalJson, hashText, type Citation, type Rule, type StatePack } from "./model";
import type { RulesConnection } from "./persistence";
import { checkSourceUrl, validateSource } from "./source-rights";
import { pageNumbers } from "./source-text";
import type { SnapshotSection } from "./ai-types";
import type { RuleCandidateContext, RuleEvidenceView } from "./review-types";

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
    new Date(row.last_success_at).getTime() <= now.getTime() && new Date(row.next_due_at).getTime() >= now.getTime();
  return { ok: true as const, row, current };
}

export async function evidenceForRule(db: RulesConnection, rule: Rule, context?: RuleCandidateContext, now = new Date()) {
  const citations: RuleEvidenceView[] = [];
  const sections: SnapshotSection[] = [];
  let lastVerifiedAt: string | null = null;
  for (const citation of ruleCitations(rule, context)) {
    const evidence = await snapshotEvidence(db, citation.sourceId, citation.snapshotHash, now);
    if (!evidence.ok) return evidence;
    const { row } = evidence;
    let start = row.normalized_text.indexOf(citation.quote);
    // v2 page maps prove a physical span. A page number merely existing does
    // not establish that this quote occurs on that page (or wholly within it).
    if(citation.locator.page!==null && Array.isArray(row.page_map) && row.page_map.some(p=>typeof p==="object" && p!==null)) {
      const page=row.page_map.find(p=>p && typeof p==="object" && p.page===citation.locator.page);
      if(!page || !Number.isInteger(page.start) || !Number.isInteger(page.end) || page.start<0 || page.end>row.normalized_text.length || page.end<page.start) start=-1;
      else {start=row.normalized_text.indexOf(citation.quote,page.start);if(start+ citation.quote.length>page.end)start=-1;}
    }
    if (start < 0 || !citation.quote || (citation.locator.page !== null && !pageNumbers(row.page_map).includes(citation.locator.page))) {
      return { ok: false as const, code: "quote_invalid" };
    }
    const paragraphs = sourceParagraphs(row.normalized_text);
    const covering = paragraphs.filter(p => p.start < start + citation.quote.length && p.end > start);
    if (!covering.length) return { ok: false as const, code: "quote_invalid" };
    const first = paragraphs[Math.max(0, covering[0].index - 2)];
    const last = paragraphs[Math.min(paragraphs.length - 1, covering.at(-1)!.index)];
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

// A model date must appear in permitted text. No date inferred from retrieval,
// paragraph order, a prompt, or a private transaction date is evidence of law.
export function validateRuleDateEvidence(rule: Rule, texts: string[]) {
  const text=texts.join("\n").normalize("NFC").toLowerCase().replace(/[,]/g,"");
  const months=["january","february","march","april","may","june","july","august","september","october","november","december"];
  return [rule.effectiveFrom,rule.effectiveTo].every(date=>{
    if(date===null)return true;
    const [year,month,day]=date.split("-").map(Number);
    const name=months[month-1];
    return new RegExp(`\\b${date}\\b`).test(text)||new RegExp(`\\b${name} ${day}(?:st|nd|rd|th)? ${year}\\b`).test(text)||new RegExp(`\\b${day}(?:st|nd|rd|th)? ${name} ${year}\\b`).test(text);
  });
}
