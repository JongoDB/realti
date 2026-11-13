import { createHash } from "node:crypto";

export const sha256 = (data: string | Uint8Array) => createHash("sha256").update(data).digest("hex");
// Re-verifying an unchanged model must refresh stored Checked dates too.
export const preparedDatasetVersion = (manifest: { sha256: string; verifiedAt: string }) => sha256(JSON.stringify([manifest.sha256, manifest.verifiedAt]));
