import "server-only";
import { eq, sql } from "drizzle-orm";
import { z } from "zod";
import { searches, user } from "../db/schema";
import type { Context } from "../deals/context";
import { currentJurisdictions } from "../jurisdictions/model";
import type { RuleCheck } from "../state-rules/evaluate";
import { readImportedPacks } from "../state-rules/packs";
import type { RulesConnection } from "../state-rules/persistence";
import type { DomainTx } from "./commands";
import { readPlanHome } from "./context-home";
import type { GenerationInput } from "./proposals";

// RLT-38 supplies independent checks. Imports and flags never manufacture a pass.
export async function loadGenerationEvidence(tx: DomainTx, state: string | null) {
  if (!state) return { packs: [], checks: [] as RuleCheck[] };
  const connection: RulesConnection = {
    async query<T>(statement: string, params?: unknown[]) {
      if (params?.length) throw new Error("Generation evidence reader accepts static queries only");
      return { rows: (await tx.execute(sql.raw(statement))).rows as T[] };
    },
  };
  return { packs: await readImportedPacks(connection), checks: [] as RuleCheck[] };
}
// Server-only evidence seam. Neither commands nor actions accept client checks.
export const generationEvidence = { load: loadGenerationEvidence };
export async function privateUseForSearch(tx: DomainTx, searchId: string) {
  const email = process.env.RULES_ADMIN_EMAIL?.trim().toLowerCase();
  const selected = process.env.RULES_PRIVATE_USE_SEARCH_ID?.trim().toLowerCase();
  if (process.env.RULES_PRIVATE_USE_ENABLED !== "true" || selected !== searchId || !email || !z.email().safeParse(email).success) return false;
  const [owner] = await tx.select({ email: user.email }).from(searches).innerJoin(user, eq(user.id, searches.ownerUserId)).where(eq(searches.id, searchId));
  return owner?.email.trim().toLowerCase() === email;
}
export async function readGenerationInput(tx: DomainTx, ctx: Context): Promise<GenerationInput> {
  const home = await readPlanHome(tx, ctx);
  const state = home ? currentJurisdictions(home).jurisdictionState : null;
  const evidence = await generationEvidence.load(tx, state);
  return { facts: ctx.plan.facts, home, packs: evidence.packs.filter(pack => pack.state === state), checks: evidence.checks,
    privateUse: await privateUseForSearch(tx, ctx.searchId), now: new Date(),
  };
}
