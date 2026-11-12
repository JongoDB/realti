import type { FetchResult, Preflight, Source } from "../../lib/state-rules/source-types";
export const publicPdf: Source = {
  sourceId: "public-pdf", canonicalUrl: "https://agency.example.gov/law.pdf", publisher: "Synthetic public agency",
  rights: "public_government", permissionNotes: "Synthetic local test evidence; no licensed text.",
  allowedHost: "agency.example.gov", allowedPath: "/law.pdf", maxPdfPages: null, intervalDays: 30,
};
export const pdfResult: FetchResult = { ok: true, evidence: {
  text: "# Public example\r\nCafe\u0301 notice.\r\n", finalUrl: publicPdf.canonicalUrl,
  retrievedAt: "2026-11-12T12:00:00Z", providerVersion: "fixture-v1", parserVersion: "fixture-pdf-v1",
  statusCode: 200, contentType: "application/pdf", numPages: 1, totalPages: 1, pages: [], credits: 2,
} };
export const fixturePreflight: Preflight = async (source) => ({ finalUrl: source.canonicalUrl, kind: "pdf", crawlDelayMs: 0, robotsDecision: "allowed" });
