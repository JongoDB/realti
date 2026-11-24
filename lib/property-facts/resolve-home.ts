import { searchAvailable } from "../data-rights/guards";
import "server-only";
import { randomUUID } from "node:crypto";
import { and, eq, sql } from "drizzle-orm";
import { getDb } from "../db/client";
import { propertyFactSources } from "../db/schema";
import { sourceResultSchema, type PropertyFactSource, type SourceId, type SourceResult } from "./model";
import { authorizedHome, factsContext, hasSourceContext, homeFence, sourceInputKey, validatedSourceFacts } from "./context";
import { CHAIN_TIMEOUT_MS, FAILURE_COOLDOWN_MS, LEASE_MS, SOURCE_TIMEOUT_MS, coverageMatches, registeredSources, sourceDisabled } from "./sources";
import { boundedFetch, requestLimiter, SourceFailure } from "./transport";
import { ChainBudget } from "./budget";
import { propertyFactsDataset } from "./datasets";

export type PropertyFactsDeps = {
  now?: () => number;
  fetchImpl?: typeof fetch;
  datasets?: (sourceId: string) => Promise<unknown>;
  sources?: readonly PropertyFactSource[];
};
export async function ensureHomeFacts(actor: string | null, searchId: string, homeId: string, deps: PropertyFactsDeps = {}): Promise<void> {
  const now = deps.now ?? Date.now;
  const budget = new ChainBudget(now, CHAIN_TIMEOUT_MS);
  const remaining = budget.remaining;
  try {
    const access = await budget.run(() => authorizedHome(actor, searchId, homeId));
    if (!access.ok) return;
    const context = factsContext(access.home, now());
    const db = getDb();
    const limited = requestLimiter();
    const sources = (deps.sources ?? registeredSources()).filter(s => coverageMatches(s.coverage, context));
    const cachedFacts = async (sourceId: SourceId) => {
      const source = sources.find(source => source.id === sourceId);
      if (!source || sourceDisabled(source)) return null;
      const [row] = await budget.run(() => db.select().from(propertyFactSources).where(and(eq(propertyFactSources.homeId, homeId), eq(propertyFactSources.sourceId, sourceId))));
      return row?.status === "ready" && row.schemaVersion === source.schemaVersion && row.inputKey === sourceInputKey(source, context) ? validatedSourceFacts(source, row.facts) : null;
    };
    // Sources run independently. The shared limiter also bounds each adapter's internal requests.
    const runSource = async (source: PropertyFactSource) => {
      const disabled = sourceDisabled(source);
      if (remaining() <= 100 || !disabled && context.censusPending && source.input !== "national" && source.input !== "address") return;
      const inputKey = sourceInputKey(source, context);
      const fence = homeFence(access.actor, access.home, source);
      const scope = and(eq(propertyFactSources.homeId, homeId), eq(propertyFactSources.sourceId, source.id));
      const [previous] = await budget.run(() => db.select().from(propertyFactSources).where(scope));
      const same = previous?.inputKey === inputKey && previous.schemaVersion === source.schemaVersion;
      // An already-cleared disabled source needs no new claim or completion write.
      if (same && disabled && previous.status === "disabled" && JSON.stringify(previous.facts) === "{}") return;
      const stamp = now();
      if (same && !disabled && (previous.leaseUntil && previous.leaseUntil.getTime() > stamp || previous.retryAfter && previous.retryAfter.getTime() > stamp || previous.expiresAt && previous.expiresAt.getTime() > stamp)) return;
      if (remaining() <= 100) return;
      const attemptId = randomUUID();
      const previousLocalGap = previous?.status === "disabled" || ["disabled", "no_context", "no_dataset"].includes(previous?.reason ?? "");
      const claim = { homeId, sourceId: source.id, schemaVersion: source.schemaVersion, inputKey, status: "pending" as const, attemptId, leaseUntil: new Date(stamp + LEASE_MS), attemptedAt: new Date(stamp), retryAfter: null, reason: null, facts: same && !disabled ? previous.facts : {}, checkedAt: same && !disabled && !previousLocalGap ? previous.checkedAt : null, expiresAt: same && !disabled ? previous.expiresAt : null };
      // INSERT SELECT guards the absent-row case against delete/member races too.
      const columns = ["home_id", "source_id", "schema_version", "input_key", "status", "attempt_id", "lease_until", "attempted_at", "retry_after", "reason", "facts", "checked_at", "expires_at"];
      const values = [claim.homeId, claim.sourceId, claim.schemaVersion, claim.inputKey, claim.status, claim.attemptId, claim.leaseUntil.toISOString(), claim.attemptedAt.toISOString(), null, null, JSON.stringify(claim.facts), claim.checkedAt?.toISOString() ?? null, claim.expiresAt?.toISOString() ?? null];
      const valueSql = values.map((v, i) => i === 10 ? sql`${v}::jsonb` : sql`${v}`);
      const eligible = previous
        ? sql`${propertyFactSources.inputKey} = ${previous.inputKey} and ${propertyFactSources.status} = ${previous.status} and ${propertyFactSources.attemptId} is not distinct from ${previous.attemptId}::uuid and ${propertyFactSources.leaseUntil} is not distinct from ${previous.leaseUntil?.toISOString() ?? null}::timestamptz and ${propertyFactSources.attemptedAt} is not distinct from ${previous.attemptedAt?.toISOString() ?? null}::timestamptz`
        : sql`false`;
      const admission = { actor: access.actor, searchId };
      const claimed = await budget.database(database => database.execute(sql`insert into property_fact_sources (${sql.join(columns.map(c => sql.identifier(c)), sql`, `)}) select ${sql.join(valueSql, sql`, `)} where ${fence} on conflict (home_id, source_id) do update set schema_version = excluded.schema_version, input_key = excluded.input_key, status = excluded.status, attempt_id = excluded.attempt_id, lease_until = excluded.lease_until, attempted_at = excluded.attempted_at, retry_after = null, reason = null, facts = excluded.facts, checked_at = excluded.checked_at, expires_at = excluded.expires_at where ${eligible} and ${fence} returning home_id`), admission);
      if (!claimed.rows.length || !await searchAvailable(db, searchId)) return;
      if (remaining() <= 100) return;
      const controller = new AbortController();
      let timer: ReturnType<typeof setTimeout> | undefined;
      let result: SourceResult;
      let loaded = false;
      const sourceStarted = now();
      const sourceBudget = Math.max(0, Math.min(SOURCE_TIMEOUT_MS, remaining() - 100));
      const deadline = sourceStarted + sourceBudget;
      try {
        const load = async (): Promise<SourceResult> => {
          if (disabled) return { status: "disabled", reason: "disabled", facts: {} };
          if (!hasSourceContext(source, context)) return { status: "missing", reason: "no_context", facts: {} };
          loaded = true;
          const result = sourceResultSchema.parse(await source.load(context, { now, deadline, fetchImpl: boundedFetch(source, deps.fetchImpl ?? fetch, now, controller.signal, limited), datasets: deps.datasets ?? propertyFactsDataset, cachedFacts }));
          if (now() >= deadline) throw new SourceFailure("timeout");
          if (!validatedSourceFacts(source, result.facts)) throw new SourceFailure("bad_response");
          return result;
        };
        result = await Promise.race([load(), new Promise<never>((_, reject) => { timer = setTimeout(() => { controller.abort(); reject(new SourceFailure("timeout")); }, sourceBudget); })]);
      } catch (error) {
        result = { status: "unavailable", reason: error instanceof SourceFailure ? error.reason : "bad_response", facts: {}, ...(error instanceof SourceFailure && error.retryAfter ? { retryAfter: new Date(error.retryAfter).toISOString() } : {}) };
      } finally { if (timer) clearTimeout(timer); controller.abort(); }
      if (remaining() <= 0 || now() >= stamp + LEASE_MS) return;
      const success = result.status === "ready" || result.status === "partial";
      const oldFacts = same ? validatedSourceFacts(source, previous.facts) : null;
      const retained = !success && result.status !== "disabled" && result.reason !== "disabled" && !!oldFacts && Object.values(oldFacts).some(fact => fact?.value !== null);
      const checked = loaded && result.status !== "disabled" && !["disabled", "no_context", "no_dataset"].includes(result.reason ?? "");
      const requestedRetry = result.retryAfter ? Date.parse(result.retryAfter) : NaN;
      const failedPart = result.status === "partial" && result.reason !== undefined;
      const retryAfter = success && !failedPart ? null : new Date(result.reason === "rate_limit" ? Math.max(now() + 15 * 60 * 1000, Number.isFinite(requestedRetry) ? requestedRetry : 0) : now() + FAILURE_COOLDOWN_MS);
      const completed = {
        status: result.status, attemptId: null, leaseUntil: null, reason: result.reason ?? (success ? null : "no_match" as const), retryAfter,
        facts: retained ? oldFacts : result.facts,
        checkedAt: retained ? previous.checkedAt : checked ? new Date(now()) : null,
        expiresAt: retained ? previous.expiresAt : success && !failedPart ? new Date(now() + source.refreshMs) : null,
      };
      await budget.database(database => database.update(propertyFactSources).set(completed).where(and(scope, eq(propertyFactSources.attemptId, attemptId), eq(propertyFactSources.inputKey, inputKey), sql`${propertyFactSources.leaseUntil} > ${new Date(now()).toISOString()}::timestamptz`, fence)), admission);
    };
    let index = 0;
    const worker = async () => {
      while (index < sources.length && remaining() > 100) {
        const source = sources[index++];
        try { await runSource(source); }
        catch { console.info(JSON.stringify({ homeId, sourceId: source.id, status: "unavailable", errorCode: "property_facts_internal" })); }
      }
    };
    await Promise.allSettled([worker(), worker()]);
  } catch {
    // Enrichment is best effort; no address/provider exception text crosses this boundary.
    console.info(JSON.stringify({ homeId, status: "unavailable", errorCode: "property_facts_internal" }));
  }
}
