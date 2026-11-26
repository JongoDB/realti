import "server-only";
import { eq, sql } from "drizzle-orm";
import { z } from "zod";
import { searches, user } from "../db/schema";
import type { Context } from "../deals/context";
import { currentJurisdictions } from "../jurisdictions/model";
import type { RuleCheck } from "../state-rules/evaluate";
import { readImportedPacks, readImportedRuleChecks } from "../state-rules/packs";
import type { RulesConnection } from "../state-rules/persistence";
import type { DomainTx } from "./commands";
import { readPlanHome } from "./context-home";
import type { GenerationInput } from "./proposals";

// Imports and flags never manufacture a pass. Check authority is read from the
// exact loaded rule and current evidence, inside the generation transaction.
export async function loadGenerationEvidence(tx: DomainTx, state: string | null) {
  if (!state) return { packs: [], checks: [] as RuleCheck[] };
  const connection: RulesConnection = {
    async query<T>(statement: string, params?: unknown[]) {
      const chunks = statement.split(/(\$\d+)/).map(part => {
        if (!/^\$\d+$/.test(part)) return sql.raw(part);
        const index = Number(part.slice(1)) - 1;
        if (!params || index >= params.length) throw new Error("Missing generation evidence query parameter");
        return sql`${params[index]}`;
      });
      return { rows: (await tx.execute(sql.join(chunks, sql.raw("")))).rows as T[] };
    },
  };
  const packs = await readImportedPacks(connection);
  return { packs, checks: await readImportedRuleChecks(connection, packs) };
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
