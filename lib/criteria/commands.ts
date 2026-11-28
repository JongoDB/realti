import { lockSearchFence } from "../data-rights/guards";
import { and, asc, count, desc, eq, sql } from "drizzle-orm";
import { requireMember } from "../authz";
import { getDb } from "../db/client";
import { criteria, homes } from "../db/schema";
import { mapHomeFacts, maskListingFacts } from "../homes/dto";
import { listingDisplayOff } from "../listings/site-controls";
import { logEvent } from "../log";
import { evaluateCriterion, evaluateHome, type OverallMatch } from "./evaluate";
import { parseCriterion, type Criterion, type CriterionInput, type FieldKey, type HomeFacts, type Operator, type Polarity } from "./fields";
import { formatCriterion } from "./format";

const criterionCap = 40;
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type ListedCriterion = Criterion & {
  label: string;
  pass: number;
  fail: number;
  unknown: number;
};

function errorCode(error: unknown): string | null {
  if (typeof error === "object" && error && "code" in error && typeof (error as { code?: unknown }).code === "string") {
    return (error as { code: string }).code;
  }
  if (typeof error === "object" && error && "cause" in error) return errorCode((error as { cause?: unknown }).cause);
  return null;
}

function toCriterion(row: typeof criteria.$inferSelect): Criterion {
  return {
    id: row.id,
    searchId: row.searchId,
    polarity: row.polarity as Polarity,
    field: row.field as FieldKey,
    operator: row.operator as Operator,
    value: row.value,
    position: row.position,
  };
}

export async function readCriteria(searchId: string) {
  const rows = await getDb()
    .select()
    .from(criteria)
    .where(and(eq(criteria.searchId, searchId), sql`exists (select 1 from searches where id = ${searchId}::uuid and deletion_request_id is null)`))
    .orderBy(asc(criteria.position), asc(criteria.id));
  return rows.map(toCriterion);
}

export function scoreHome(rules: Criterion[], home: HomeFacts) {
  const ordered = [...rules].sort((a, b) => a.position - b.position || a.id.localeCompare(b.id));
  const rows = ordered.map((criterion) => ({
    criterionId: criterion.id,
    label: formatCriterion(criterion),
    polarity: criterion.polarity,
    result: evaluateCriterion(criterion, home),
  }));
  const overall: OverallMatch = evaluateHome(ordered, home);
  return {
    overall,
    firstFailLabel: rows.find((row) => row.result === "fail")?.label ?? null,
    criteria: rows,
  };
}

export async function createCriterion(actorUserId: string | null, searchId: string, input: CriterionInput) {
  const access = await requireMember(actorUserId, searchId, ["buyer"]);
  if (!access.ok) return access;
  const parsed = parseCriterion(input);
  if (!parsed.ok) return { ok: false as const, code: "validation" as const };
  try {
    const criterionId = await getDb().transaction(async (tx) => {
      if (!await lockSearchFence(tx, access.userId, searchId)) return null;
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext('criterion-cap'), hashtext(${searchId}))`);
      const [countRow] = await tx.select({ n: count() }).from(criteria).where(eq(criteria.searchId, searchId));
      if (Number(countRow?.n ?? 0) >= criterionCap) {
        const error = new Error("criterion_cap");
        (error as Error & { code: string }).code = "criterion_cap";
        throw error;
      }
      const [maxRow] = await tx
        .select({ position: criteria.position })
        .from(criteria)
        .where(eq(criteria.searchId, searchId))
        .orderBy(desc(criteria.position))
        .limit(1);
      const position = (maxRow?.position ?? -1) + 1;
      const [row] = await tx
        .insert(criteria)
        .values({
          searchId,
          polarity: parsed.polarity,
          field: parsed.field,
          operator: parsed.operator,
          value: parsed.value,
          position,
          createdByUserId: access.userId,
        })
        .returning({ id: criteria.id });
      if (!row) throw new Error("criterion insert failed");
      return row.id;
    });
    if (!criterionId) return { ok: false as const, code: "not_found" as const };
    logEvent({
      msg: "criterion created",
      event: "criterion.created",
      userId: access.userId,
      searchId,
    });
    return { ok: true as const, criterionId };
  } catch (error) {
    if (errorCode(error) === "criterion_cap") return { ok: false as const, code: "criterion_cap" as const };
    if (errorCode(error) === "23514") return { ok: false as const, code: "validation" as const };
    throw error;
  }
}

export async function deleteCriterion(actorUserId: string | null, searchId: string, criterionId: string) {
  const access = await requireMember(actorUserId, searchId, ["buyer"]);
  if (!access.ok) return access;
  if (!uuidPattern.test(criterionId)) return { ok: false as const, code: "not_found" as const };
  return getDb().transaction(async tx => {
    if (!await lockSearchFence(tx, access.userId, searchId)) return { ok: false as const, code: "not_found" as const };
    const removed = await tx
      .delete(criteria)
      .where(and(eq(criteria.id, criterionId), eq(criteria.searchId, searchId)))
      .returning({ id: criteria.id });
    if (removed.length === 0) return { ok: false as const, code: "not_found" as const };
    logEvent({
      msg: "criterion deleted",
      event: "criterion.deleted",
      userId: access.userId,
      searchId,
  });
  return { ok: true as const };
  });
}

export async function listCriteria(actorUserId: string | null, searchId: string) {
  const access = await requireMember(actorUserId, searchId);
  if (!access.ok) return access;
  const rules = await readCriteria(searchId);
  const homeRows = await getDb().select().from(homes).where(eq(homes.searchId, searchId));
  const displayOff = await listingDisplayOff();
  const facts = homeRows.map((row) => maskListingFacts(row, mapHomeFacts(row), {}, displayOff).facts);
  const listed: ListedCriterion[] = rules.map((criterion) => {
    let pass = 0;
    let fail = 0;
    let unknown = 0;
    for (const fact of facts) {
      const result = evaluateCriterion(criterion, fact);
      if (result === "pass") pass += 1;
      else if (result === "fail") fail += 1;
      else unknown += 1;
    }
    return { ...criterion, label: formatCriterion(criterion), pass, fail, unknown };
  });
  return { ok: true as const, criteria: listed };
}
