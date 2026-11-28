// docs/specs/documents.md § Underwriting and wire refusal, § Upload and refusal (RLT-60a-2).
// The refusal copy is the spec's table, word for word.
export const documentsCopy = {
  refusal: {
    underwriting: "Realti doesn't keep lender underwriting paperwork. Upload bank statements, pay stubs and tax returns through your lender's secure portal. Ask your lender for the portal link.",
    wire_instructions: "Realti doesn't store wire instructions. Get them directly from your title company or closing attorney through their secure process, then call the independently checked number before any wire.",
    active_content: "This PDF includes unsupported active content or attachments. Ask its provider for a static PDF, or print the permitted document to PDF without attachments. Printing can remove digital signatures; keep your original signed copy.",
    uncheckable: "We couldn't check this PDF. Ask its provider for an unencrypted, readable PDF copy.",
    limit: "Upload a PDF, up to 20 MiB and 200 pages. Save images as a PDF first.",
  },
  alreadyOnFile: "Already on file",
  textPdfRequired: "AI reading needs a text PDF · Ask the provider for a text-readable copy",
  fileServiceUnavailable: "File service unavailable · Use your own copy meanwhile",
  cannotIdentifyEverything: "Realti cannot reliably identify every document. Check what you upload",
} as const;

export type RejectionCode = "underwriting" | "wire_instructions" | "active_content" | "encrypted" | "uncheckable" | "not_pdf" | "trailing_data" | "page_limit" | "resource_limit" | "size_mismatch";

export function rejectionCopy(code: RejectionCode): string {
  switch (code) {
    case "underwriting": return documentsCopy.refusal.underwriting;
    case "wire_instructions": return documentsCopy.refusal.wire_instructions;
    case "active_content": case "trailing_data": return documentsCopy.refusal.active_content;
    case "page_limit": case "resource_limit": case "size_mismatch": return documentsCopy.refusal.limit;
    default: return documentsCopy.refusal.uncheckable;
  }
}
