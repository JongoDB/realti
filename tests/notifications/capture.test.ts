import { randomUUID } from "node:crypto";
import { and, eq, sql } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getDb } from "../../lib/db/client";
import { comments, homes, notificationRuntime, plans, planEvents, steps, votes } from "../../lib/db/schema";
import { saveHome, updateHome, deleteHome } from "../../lib/homes/commands";
import { addComment, clearVote, deleteComment, setVote } from "../../lib/homes/collaborate";
import { generatePlan } from "../../lib/plans/generation";
import { createStep } from "../../lib/steps/commands";
import { readPlanChanges, reviewPlanChange } from "../../lib/plans/review";
import { createSearch } from "../../lib/searches/create-search";
import { insertUser, resetApp } from "../helpers/db";
import { changesFixture } from "../plans/changes-fixtures";

type Change = { id: string; search_id: string; kind: string; origin_id: string; actor_user_id: string | null; home_id: string | null; comment_id: string | null; step_id: string | null; vote_subject_key: string | null; capture_generation: number };
async function changes() {
  const result = await getDb().execute<Change>(sql`select * from search_changes order by occurred_at, id`);
  return result.rows;
}
async function activate() {
  await getDb().insert(notificationRuntime).values({ id: 1 }).onConflictDoNothing();
  await getDb().execute(sql`update notification_runtime set capture_protocol=1, capture_generation=1, capture_started_at=clock_timestamp() where id=1`);
}
const listing = { url: "https://www.zillow.com/homedetails/215-Valley-St/15067794_zpid/", facts: { addressLine: "PRIVATE-ADDRESS-CANARY", beds: 3, status: "active", summary: "PRIVATE-HOME-CANARY" } };
async function fixture() {
  const owner = await insertUser("capture-owner@example.com");
  const search = await createSearch(owner.id, "PRIVATE-SEARCH-CANARY");
  if (!search.ok) throw new Error("search fixture failed");
  return { db: getDb(), owner: owner.id, searchId: search.searchId };
}
async function saved(f: Awaited<ReturnType<typeof fixture>>) {
  const result = await saveHome(f.owner, f.searchId, listing);
  if (!result.ok) throw new Error("home fixture failed");
  return result.homeId;
}
async function rejectJournal() {
  await getDb().execute(sql`create function reject_capture_test() returns trigger language plpgsql as $$ begin raise exception 'capture_test_failure'; end $$`);
  await getDb().execute(sql`create trigger reject_capture_test before insert on search_changes for each row execute function reject_capture_test()`);
}

describe("docs/specs/notifications.md — transactional capture writers", () => {
  beforeEach(resetApp);
  afterEach(async () => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
    await getDb().execute(sql`drop function if exists reject_capture_test() cascade`);
  });

  it("journals a saved home inside its domain transaction", async () => {
    const f = await fixture(); await activate();
    const homeId = await saved(f);
    expect(await changes()).toEqual([expect.objectContaining({ kind: "home.added", search_id: f.searchId, actor_user_id: f.owner, home_id: homeId, origin_id: homeId, capture_generation: 1 })]);
    expect(await saveHome(f.owner, f.searchId, listing)).toMatchObject({ ok: false, code: "duplicate_home", homeId });
    expect(await changes()).toHaveLength(1);
    const privateData = JSON.stringify(await changes());
    for (const value of ["PRIVATE-ADDRESS-CANARY", "PRIVATE-HOME-CANARY", listing.url, "capture-owner@example.com"]) expect(privateData).not.toContain(value);
  });

  it("rolls back a saved home when its journal insert fails", async () => {
    const f = await fixture(); await activate(); await rejectJournal();
    await expect(saveHome(f.owner, f.searchId, listing)).rejects.toThrow();
    expect(await f.db.select().from(homes)).toEqual([]);
    expect(await changes()).toEqual([]);
  });

  it("leaves capture off until the explicit baseline is active", async () => {
    const f = await fixture(); await saved(f);
    expect(await changes()).toEqual([]);
    await f.db.insert(notificationRuntime).values({ id: 1 }).onConflictDoNothing();
    await f.db.execute(sql`update notification_runtime set capture_generation=1, capture_started_at=clock_timestamp() where id=1`);
    expect(await updateHome(f.owner, f.searchId, (await f.db.select().from(homes))[0].id, { beds: 4 })).toMatchObject({ ok: true });
    expect(await changes()).toEqual([]);
  });

  it("captures material facts and status but excludes no-ops and photo/provenance-only updates", async () => {
    const f = await fixture(); await activate(); const homeId = await saved(f);
    await updateHome(f.owner, f.searchId, homeId, { beds: 3, status: "active" });
    await updateHome(f.owner, f.searchId, homeId, {}, { imageUrl: "https://photos.zillowstatic.com/fp/capture-test-cc_ft_960.jpg" });
    expect((await f.db.select().from(homes).where(eq(homes.id, homeId)))[0].imageUrl).toBe("https://photos.zillowstatic.com/fp/capture-test-cc_ft_960.jpg");
    await f.db.update(homes).set({ fieldProvenance: {} }).where(eq(homes.id, homeId));
    await updateHome(f.owner, f.searchId, homeId, { beds: 3 });
    expect((await changes()).map(row => row.kind)).toEqual(["home.added"]);
    await updateHome(f.owner, f.searchId, homeId, { beds: 4 });
    await updateHome(f.owner, f.searchId, homeId, { status: "pending" });
    expect(await updateHome(f.owner, f.searchId, homeId, { traits: { fenced: true } })).toMatchObject({ ok: true });
    expect((await changes()).map(row => row.kind)).toEqual(["home.added", "home.updated", "home.updated", "home.updated"]);
  });

  it("rolls back a material home update when capture fails", async () => {
    const f = await fixture(); await activate(); const homeId = await saved(f); await rejectJournal();
    await expect(updateHome(f.owner, f.searchId, homeId, { beds: 4 })).rejects.toThrow();
    expect((await f.db.select().from(homes))[0].beds).toBe(3);
    expect(await changes()).toHaveLength(1);
  });

  it("captures vote changes and clearing once, excluding repeated values and note-only edits", async () => {
    const f = await fixture(); await activate(); const homeId = await saved(f);
    for (const input of [{ vote: "yes", note: "PRIVATE-VOTE-CANARY" }, { vote: "yes" }, { vote: "yes", note: "another private note" }, { vote: "no" }]) {
      expect(await setVote(f.owner, f.searchId, homeId, input)).toEqual({ ok: true });
    }
    expect(await clearVote(f.owner, f.searchId, homeId)).toEqual({ ok: true });
    expect(await clearVote(f.owner, f.searchId, homeId)).toEqual({ ok: true });
    const rows = (await changes()).filter(row => row.kind === "vote.changed");
    expect(rows).toHaveLength(3);
    expect(new Set(rows.map(row => row.vote_subject_key)).size).toBe(1);
    expect(rows[0].vote_subject_key).toMatch(/^[0-9a-f-]{36}$/);
    expect(new Set(rows.map(row => row.origin_id)).size).toBe(3);
    expect(JSON.stringify(rows)).not.toContain("PRIVATE-VOTE-CANARY");
    expect(JSON.stringify(rows)).not.toContain('"vote":');
    expect(await f.db.select().from(votes)).toEqual([]);
  });

  it("rolls back vote creation, changes and removal when capture fails", async () => {
    const f = await fixture(); await activate(); const homeId = await saved(f);
    await setVote(f.owner, f.searchId, homeId, { vote: "yes" }); await rejectJournal();
    await expect(setVote(f.owner, f.searchId, homeId, { vote: "no" })).rejects.toThrow();
    await expect(clearVote(f.owner, f.searchId, homeId)).rejects.toThrow();
    expect((await f.db.select().from(votes))[0].vote).toBe("yes");
    const other = await insertUser("capture-other@example.com");
    const { memberships } = await import("../../lib/db/schema");
    await f.db.insert(memberships).values({ searchId: f.searchId, userId: other.id, role: "partner" });
    await expect(setVote(other.id, f.searchId, homeId, { vote: "yes" })).rejects.toThrow();
    expect(await f.db.select().from(votes)).toHaveLength(1);
  });

  it("journals a comment by its ID and removes the journal entry on soft deletion", async () => {
    const f = await fixture(); await activate(); const homeId = await saved(f);
    const result = await addComment(f.owner, f.searchId, homeId, "PRIVATE-COMMENT-CANARY");
    expect(result.ok).toBe(true); if (!result.ok) throw new Error("comment fixture failed");
    expect((await changes()).filter(row => row.kind === "comment.added")).toEqual([expect.objectContaining({ comment_id: result.commentId, origin_id: result.commentId, home_id: homeId })]);
    expect(JSON.stringify(await changes())).not.toContain("PRIVATE-COMMENT-CANARY");
    expect(await deleteComment(f.owner, f.searchId, homeId, result.commentId)).toMatchObject({ ok: true });
    expect((await f.db.select().from(comments))[0].deletedAt).not.toBeNull();
    expect((await changes()).filter(row => row.kind === "comment.added")).toEqual([]);
  });

  it("rolls back comment creation when its journal insert fails", async () => {
    const f = await fixture(); await activate(); const homeId = await saved(f); await rejectJournal();
    await expect(addComment(f.owner, f.searchId, homeId, "PRIVATE-COMMENT-CANARY")).rejects.toThrow();
    expect(await f.db.select().from(comments)).toEqual([]);
  });

  it("rolls back soft deletion if removing the comment's journal fails", async () => {
    const f = await fixture(); await activate(); const homeId = await saved(f);
    const added = await addComment(f.owner, f.searchId, homeId, "PRIVATE-COMMENT-CANARY");
    if (!added.ok) throw new Error("comment fixture failed");
    await f.db.execute(sql`create function reject_capture_test() returns trigger language plpgsql as $$ begin raise exception 'capture_test_failure'; end $$`);
    await f.db.execute(sql`create trigger reject_capture_test before delete on search_changes for each row execute function reject_capture_test()`);
    await expect(deleteComment(f.owner, f.searchId, homeId, added.commentId)).rejects.toThrow();
    expect((await f.db.select().from(comments))[0].deletedAt).toBeNull();
    expect((await changes()).filter(row => row.kind === "comment.added")).toHaveLength(1);
  });

  it("cascades home journal entries without inventing a removal event", async () => {
    const f = await fixture(); await activate(); const homeId = await saved(f);
    await setVote(f.owner, f.searchId, homeId, { vote: "yes" });
    await addComment(f.owner, f.searchId, homeId, "PRIVATE-COMMENT-CANARY");
    expect(await changes()).toHaveLength(3);
    expect(await deleteHome(f.owner, f.searchId, homeId)).toMatchObject({ ok: true });
    expect(await changes()).toEqual([]);
  });

  it("journals each manual Step by its own stable ID", async () => {
    const f = await fixture(); await activate();
    const result = await createStep(f.owner, f.searchId, { title: "PRIVATE-STEP-CANARY", reason: "PRIVATE-REASON-CANARY", domain: "general", ownerRole: "buyer" });
    expect(result.ok).toBe(true); if (!result.ok) throw new Error("Step fixture failed");
    expect(await changes()).toEqual([expect.objectContaining({ kind: "step.created", origin_id: result.stepId, step_id: result.stepId, search_id: f.searchId, actor_user_id: f.owner })]);
    expect(JSON.stringify(await changes())).not.toContain("PRIVATE-STEP-CANARY");
    expect(await f.db.select().from(planEvents)).toEqual([]);
  });

  it("rolls back manual Step creation when capture fails", async () => {
    const f = await fixture(); await activate(); await rejectJournal();
    await expect(createStep(f.owner, f.searchId, { title: "Manual task", reason: "Ask your professional", domain: "general", ownerRole: "buyer" })).rejects.toThrow();
    expect(await f.db.select().from(steps)).toEqual([]);
  });

  it("journals actual generated Steps once without duplicating the bulk parent or refresh", async () => {
    const f = await fixture(); await activate(); const input = { mutationId: randomUUID() };
    expect(await generatePlan(f.owner, f.searchId, input)).toMatchObject({ ok: true });
    const [plan] = await f.db.select().from(plans).where(eq(plans.searchId, f.searchId));
    const generated = await f.db.select().from(steps).where(eq(steps.planId, plan.id));
    expect(generated.length).toBeGreaterThan(0);
    const rows = await changes();
    expect(rows).toHaveLength(generated.length);
    expect(rows.map(row => row.step_id).sort()).toEqual(generated.map(row => row.id).sort());
    expect(rows.every(row => row.kind === "step.created" && row.origin_id === row.step_id)).toBe(true);
    expect(await generatePlan(f.owner, f.searchId, input)).toMatchObject({ ok: true });
    expect(await generatePlan(f.owner, f.searchId, { mutationId: randomUUID() }, "refresh")).toMatchObject({ ok: true });
    expect(await changes()).toEqual(rows);
  });

  it("rolls back generation Steps, origins and parent events when capture fails", async () => {
    const f = await fixture(); await activate(); await rejectJournal();
    await expect(generatePlan(f.owner, f.searchId, { mutationId: randomUUID() })).rejects.toThrow();
    expect(await f.db.select().from(steps)).toEqual([]);
    expect(await f.db.select().from(planEvents)).toEqual([]);
    const result = await f.db.execute(sql`select * from plan_step_origins`);
    expect(result.rows).toEqual([]);
  });

  it("journals a real replacement once and preserves its original Plan event/replay behavior", async () => {
    const f = await changesFixture(); await activate();
    const old = f.pack();
    f.setPack({ ...old, release: 2, rules: [...old.rules, { ...old.rules[0], version: 2, statement: "Updated proposed wording", reason: "Updated evidence" }] });
    const view = await readPlanChanges(f.people.buyer, f.search.id);
    if (!view.ok) throw new Error(view.code);
    const change = view.changes.find(row => row.stepId === f.step.id)!;
    const input = { mutationId: randomUUID(), choice: "replace", expectedReviewHash: change.expectedReviewHash };
    const before = (await f.db.select().from(steps)).find(row => row.id === f.step.id);
    const result = await reviewPlanChange(f.people.buyer, f.search.id, f.step.id, input);
    expect(result.ok).toBe(true); if (!result.ok || !result.successorStepId) throw new Error("replacement fixture failed");
    const journal = await changes();
    expect(journal).toEqual([expect.objectContaining({ kind: "step.created", origin_id: result.successorStepId, step_id: result.successorStepId, actor_user_id: f.people.buyer, search_id: f.search.id })]);
    expect(await reviewPlanChange(f.people.buyer, f.search.id, f.step.id, input)).toEqual(result);
    expect(await changes()).toEqual(journal);
    expect((await f.db.select().from(steps)).find(row => row.id === f.step.id)).toEqual(before);
    expect((await f.db.select().from(planEvents)).filter(row => row.mutationId === input.mutationId)).toHaveLength(1);
  });

  it("rolls back a replacement and its predecessor origin/event changes when capture fails", async () => {
    const f = await changesFixture(); await activate();
    const old = f.pack();
    f.setPack({ ...old, release: 2, rules: [...old.rules, { ...old.rules[0], version: 2, statement: "Updated proposed wording", reason: "Updated evidence" }] });
    const view = await readPlanChanges(f.people.buyer, f.search.id);
    if (!view.ok) throw new Error(view.code);
    const change = view.changes.find(row => row.stepId === f.step.id)!;
    const beforeSteps = await f.db.select().from(steps), beforeEvents = await f.db.select().from(planEvents);
    const origins = await f.db.execute(sql`select * from plan_step_origins order by step_id`);
    await rejectJournal();
    await expect(reviewPlanChange(f.people.buyer, f.search.id, f.step.id, { mutationId: randomUUID(), choice: "replace", expectedReviewHash: change.expectedReviewHash })).rejects.toThrow();
    expect(await f.db.select().from(steps)).toEqual(beforeSteps);
    expect(await f.db.select().from(planEvents)).toEqual(beforeEvents);
    expect(await f.db.execute(sql`select * from plan_step_origins order by step_id`)).toEqual(origins);
    expect(await changes()).toEqual([]);
  });

  it("does not journal denied cross-search writes", async () => {
    const f = await fixture(); await activate(); const homeId = await saved(f);
    const other = await insertUser("capture-stranger@example.com");
    expect((await updateHome(other.id, f.searchId, homeId, { beds: 8 })).ok).toBe(false);
    expect((await setVote(other.id, f.searchId, homeId, { vote: "yes" })).ok).toBe(false);
    expect((await addComment(other.id, f.searchId, homeId, "Hidden" )).ok).toBe(false);
    expect(await f.db.select().from(homes).where(and(eq(homes.id, homeId), eq(homes.searchId, f.searchId)))).toHaveLength(1);
    expect(await changes()).toHaveLength(1);
  });
});
