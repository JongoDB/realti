import "server-only";
import { and, eq } from "drizzle-orm";
import { notificationRuntime } from "../db/schema";
import { mailOrigin } from "../email/config";
import type { DomainTx } from "../plans/commands";

export type DigestFooterRuntime = Pick<typeof notificationRuntime.$inferSelect,
  "senderOrigin" | "projectId" | "generation" | "digestFooterReady" | "captureProtocol">;
export type DigestFooterIdentity = Pick<DigestFooterRuntime, "senderOrigin" | "projectId" | "generation">;

/** Optional and server-only. Invalid configuration disables digest admission;
 * it never becomes an application boot error or a source of inferred addresses. */
export function configuredDigestFooter(): string | null {
  const raw = process.env.NOTIFY_POSTAL_ADDRESS;
  if (!raw || /[\p{C}\p{Zl}\p{Zp}<>]/u.test(raw)) return null;
  const value = raw.trim();
  return value.length >= 1 && value.length <= 500 ? value : null;
}
function selectedProduction(identity: DigestFooterIdentity) {
  if (process.env.VERCEL_ENV !== "production" || !process.env.VERCEL_PROJECT_ID ||
    identity.projectId !== process.env.VERCEL_PROJECT_ID || !Number.isSafeInteger(identity.generation) || identity.generation < 0) return false;
  try { return identity.senderOrigin === mailOrigin(); } catch { return false; }
}

/** Preview reads the shared selected-production flag. Production additionally
 * uses its actual current configuration, including immediate address removal. */
export function digestFooterReady(runtime: DigestFooterRuntime | null | undefined): boolean {
  if (!runtime || runtime.captureProtocol !== 1 || !runtime.senderOrigin || !runtime.projectId) return false;
  if (process.env.VERCEL_ENV === "production") return selectedProduction(runtime) && configuredDigestFooter() !== null;
  return process.env.VERCEL_ENV === "preview" && runtime.digestFooterReady === true;
}

/** Caller owns its transaction/runtime authorization. Return whether the CAS
 * published; only readiness is written, never the configured address. */
export async function publishDigestFooterReadiness(tx: DomainTx, identity: DigestFooterIdentity): Promise<boolean> {
  if (!selectedProduction(identity)) return false;
  const rows = await tx.update(notificationRuntime).set({ digestFooterReady: configuredDigestFooter() !== null })
    .where(and(eq(notificationRuntime.id, 1), eq(notificationRuntime.senderOrigin, identity.senderOrigin!),
      eq(notificationRuntime.projectId, identity.projectId!), eq(notificationRuntime.generation, identity.generation)))
    .returning({ id: notificationRuntime.id });
  return rows.length === 1;
}
