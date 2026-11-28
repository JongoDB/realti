export const checkVersion: string;
export const limits: { decodedBytes: number; objects: number; depth: number };
export function scanPdf(bytes: Uint8Array): { ok: true; objects: number } | { ok: false; code: "not_pdf" | "trailing_data" | "encrypted" | "active_content" | "resource_limit" | "uncheckable" };
