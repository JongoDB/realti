import type { RulesConnection } from "./persistence";

export type Source = {
  sourceId: string; canonicalUrl: string; publisher: string;
  rights: "public_government" | "permitted_public" | "members_only" | "unknown";
  permissionNotes: string; allowedHost: string; allowedPath: string;
  maxPdfPages: number | null; intervalDays: number;
};
export type SourceLimits = { maxBytes: number; maxTextBytes: number; maxPages: number; timeoutMs: number; kind?: SourceKind };
export type SourceKind = "pdf" | "html";
export type FetchEvidence = {
  text: string; finalUrl: string; retrievedAt: string; providerVersion: string; parserVersion: string;
  statusCode: number; contentType: string; numPages: number | null; totalPages: number | null;
  pages: Array<{ pageNumber: number; markdown: string }>;
  credits: number | null; truncated?: boolean; warning?: boolean;
};
export type FetchResult = { ok: true; evidence: FetchEvidence } | { ok: false; code: string; credits: number | null };
export interface SourceIngestor {
  readonly kind: "memory" | "firecrawl";
  fetch(source: Source, limits: SourceLimits): Promise<FetchResult>;
}
export type PreflightResult = { finalUrl: string; kind: SourceKind; crawlDelayMs: number; robotsDecision: "allowed" };
export type Preflight = (source: Source) => Promise<PreflightResult>;
export class IngestionError extends Error {
  constructor(public readonly code: string, public readonly robotsDecision: "not_checked" | "denied" | "unavailable" = "not_checked") { super(code); }
}
export type IngestionOptions = {
  ingestor: SourceIngestor; preflight: Preflight; now: Date;
  env: Readonly<Record<string, string | undefined>>; idempotencyKey: string; expectedLastAttemptAt?: string | null;
};
export type IngestionResult = { status: "success" | "failure" | "disabled" | "postponed"; code?: string; hash?: string; jobId?: string };
export type SourceDb = RulesConnection;
