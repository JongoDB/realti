import { lockSearchFence } from "../data-rights/guards";
import { randomUUID } from "node:crypto";
import { captureBarrier, captureVoteSubjectKey, journalChange } from "../notifications/capture";
import { and, asc, count, eq, gt, inArray, isNull, sql } from "drizzle-orm";
import { isRole, requireMember, requireRenderMember, type Role } from "../authz";
import { getDb } from "../db/client";
import { comments, homes, householdNotes, searches, searchChanges, user, votes } from "../db/schema";
import { logEvent } from "../log";
import { personName } from "../names";
import { readRenderSearchPeople } from "../searches/people";

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const hourMs = 60 * 60 * 1000;
const commentCap = 30;

export type Tally = { yes: number; maybe: number; no: number; unvoted: number };
export type VoteValue = "yes" | "maybe" | "no";
export type VoteView = {
  userId: string;
  displayName: string;
  role: Role;
  formerMember: boolean;
  vote: VoteValue;
  note: string | null;
  updatedAt: string;
};
// A vote as the homes list shows it: an active member, their current role, and their vote.
export type ListVoter = { userId: string; name: string; role: Role; vote: VoteValue };
export type CommentView = {
  id: string;
  // The author's id keys their avatar color, the same on every screen.
  authorUserId: string;
  authorDisplayName: string;
  authorRole: Role;
  formerMember: boolean;
  body: string;
  createdAt: string;
  canDelete: boolean;
};
export type HouseholdNoteView = {
  id: string;
  authorUserId: string;
  authorDisplayName: string;
  authorRole: Role;
  formerMember: boolean;
  body: string;
  createdAt: string;
  canEdit: boolean;
  canDelete: boolean;
};

// Leaving note out keeps the stored note (a quick vote from the list); null clears it.
type VoteInput = { vote: string; note?: string | null };

function pgCode(error: unknown): string | null {
  if (typeof error !== "object" || !error) return null;
  const record = error as { code?: unknown; cause?: unknown; message?: unknown };
  if (typeof record.code === "string" && /^[0-9]{5}$/.test(record.code)) return record.code;
  if (record.cause) {
    const nested = pgCode(record.cause);
    if (nested) return nested;
  }
  const message = typeof record.message === "string" ? record.message : "";
  if (message.includes("violates check")) return "23514";
  if (message.includes("foreign key")) return "23503";
  return null;
}

function deny(
  access: { userId: string; searchId: string },
  homeId: string,
  code: "not_found" | "forbidden",
) {
  logEvent({
    msg: "collaboration denied",
    event: "authz.denied",
    code,
    userId: access.userId,
    searchId: access.searchId,
    homeId,
  });
  return { ok: false as const, code };
}

function voteValue(value: string): VoteValue | null {
  if (value === "yes" || value === "maybe" || value === "no") return value;
  return null;
}

function optionalNote(value: unknown): { ok: true; note: string | null } | { ok: false; code: "validation" } {
  if (value == null) return { ok: true, note: null };
  if (typeof value !== "string") return { ok: false, code: "validation" };
  const text = value.trim();
  if (text.length === 0) return { ok: true, note: null };
  if (text.length > 500) return { ok: false, code: "validation" };
  return { ok: true, note: text };
}

function requiredBody(value: unknown): { ok: true; body: string } | { ok: false; code: "validation" } {
  if (typeof value !== "string") return { ok: false, code: "validation" };
  const text = value.trim();
  if (text.length < 1 || text.length > 2000) return { ok: false, code: "validation" };
  return { ok: true, body: text };
}

async function loadHome(searchId: string, homeId: string, db: Pick<ReturnType<typeof getDb>, "select"> = getDb(), lock = false) {
  if (!uuidPattern.test(homeId)) return null;
  const query = db
    .select({ id: homes.id })
    .from(homes)
    .where(and(eq(homes.id, homeId), eq(homes.searchId, searchId)));
  const [row] = lock ? await query.for("update") : await query;
  return row ?? null;
}

function tallyFrom(rows: { userId: string; vote: string }[], active: Set<string>): Tally {
  let yes = 0;
  let maybe = 0;
  let no = 0;
  const votedActive = new Set<string>();
  for (const row of rows) {
    if (row.vote === "yes") yes += 1;
    else if (row.vote === "maybe") maybe += 1;
    else if (row.vote === "no") no += 1;
    if (active.has(row.userId)) votedActive.add(row.userId);
  }
  let unvoted = 0;
  for (const userId of active) if (!votedActive.has(userId)) unvoted += 1;
  return { yes, maybe, no, unvoted };
}

async function membershipSets(searchId: string) {
  const rows = await readRenderSearchPeople(searchId);
  const active = new Set<string>();
  const removed = new Set<string>();
  for (const row of rows) {
    if (row.removedAt) removed.add(row.userId);
    else active.add(row.userId);
  }
  return { active, removed };
}

const roleOrder: Record<Role, number> = { buyer: 0, partner: 1, family: 2, realtor: 3 };

function byRoleThenName(a: ListVoter, b: ListVoter) {
  return roleOrder[a.role] - roleOrder[b.role] || a.name.localeCompare(b.name) || a.userId.localeCompare(b.userId);
}

export async function readListVotes(searchId: string, homeIds: string[], actorUserId: string) {
  if (!(await requireRenderMember(actorUserId, searchId)).ok) return new Map<string, { tally: Tally; myVote: VoteValue | null; voters: ListVoter[] }>();
  const memberRows = await readRenderSearchPeople(searchId);
  const active = new Set<string>();
  const people = new Map<string, { name: string; role: Role }>();
  for (const row of memberRows) {
    if (row.removedAt) continue;
    active.add(row.userId);
    if (isRole(row.role)) people.set(row.userId, { name: personName({ name: row.name, email: row.email }), role: row.role });
  }
  const rows =
    homeIds.length === 0
      ? []
      : await getDb()
          .select({ homeId: votes.homeId, userId: votes.userId, vote: votes.vote })
          .from(votes)
          .innerJoin(homes, eq(homes.id, votes.homeId))
          .where(and(inArray(votes.homeId, homeIds), eq(homes.searchId, searchId), sql`exists (select 1 from searches where id = ${searchId}::uuid and deletion_request_id is null)`));
  const grouped = new Map<string, { userId: string; vote: string }[]>();
  for (const row of rows) {
    const list = grouped.get(row.homeId) ?? [];
    list.push(row);
    grouped.set(row.homeId, list);
  }
  const byHome = new Map<string, { tally: Tally; myVote: VoteValue | null; voters: ListVoter[] }>();
  for (const homeId of homeIds) {
    const homeVotes = grouped.get(homeId) ?? [];
    const mine = homeVotes.find((row) => row.userId === actorUserId);
    const voters = homeVotes.flatMap((row) => {
      const person = people.get(row.userId);
      const vote = voteValue(row.vote);
      return person && vote ? [{ userId: row.userId, name: person.name, role: person.role, vote }] : [];
    });
    byHome.set(homeId, {
      tally: tallyFrom(homeVotes, active),
      myVote: mine ? voteValue(mine.vote) : null,
      voters: voters.sort(byRoleThenName),
    });
  }
  return byHome;
}

// Comments everyone in the search can see, per home. Deleted comments and household notes don't count.
export async function readCommentCounts(homeIds: string[]) {
  const counts = new Map<string, number>();
  if (homeIds.length === 0) return counts;
  const rows = await getDb()
    .select({ homeId: comments.homeId, n: count() })
    .from(comments)
    .innerJoin(homes, eq(homes.id, comments.homeId))
    .innerJoin(searches, eq(searches.id, homes.searchId))
    .where(and(inArray(comments.homeId, homeIds), isNull(comments.deletedAt), isNull(searches.deletionRequestId)))
    .groupBy(comments.homeId);
  for (const row of rows) counts.set(row.homeId, Number(row.n));
  return counts;
}

export async function readHomeCollaboration(input: {
  searchId: string;
  homeId: string;
  actorUserId: string;
  role: Role;
}) {
  if (!(await requireRenderMember(input.actorUserId, input.searchId)).ok) return { tally: { yes: 0, maybe: 0, no: 0, unvoted: 0 }, votes: [] as VoteView[], myVote: null, comments: [] as CommentView[] };
  const scope = sql`exists (select 1 from homes h join searches s on s.id = h.search_id where h.id = ${input.homeId}::uuid and s.id = ${input.searchId}::uuid and s.deletion_request_id is null)`;
  const { active, removed } = await membershipSets(input.searchId);
  const voteRows = await getDb()
    .select({
      userId: votes.userId,
      vote: votes.vote,
      note: votes.note,
      voterRole: votes.voterRole,
      updatedAt: votes.updatedAt,
      name: user.name,
      email: user.email,
    })
    .from(votes)
    .innerJoin(user, eq(user.id, votes.userId))
    .where(and(eq(votes.homeId, input.homeId), scope))
    .orderBy(asc(votes.updatedAt), asc(votes.userId));
  const commentRows = await getDb()
    .select({
      id: comments.id,
      body: comments.body,
      authorUserId: comments.authorUserId,
      authorRole: comments.authorRole,
      createdAt: comments.createdAt,
      name: user.name,
      email: user.email,
    })
    .from(comments)
    .innerJoin(user, eq(user.id, comments.authorUserId))
    .where(and(eq(comments.homeId, input.homeId), isNull(comments.deletedAt), scope))
    .orderBy(asc(comments.createdAt), asc(comments.id));
  const mine = voteRows.find((row) => row.userId === input.actorUserId);
  const myVoteValue = mine ? voteValue(mine.vote) : null;
  const collaboration: {
    tally: Tally;
    votes: VoteView[];
    myVote: { vote: VoteValue; note: string | null } | null;
    comments: CommentView[];
    householdNotes?: HouseholdNoteView[];
  } = {
    tally: tallyFrom(voteRows, active),
    votes: voteRows.flatMap((row) => {
      const vote = voteValue(row.vote);
      const role = isRole(row.voterRole) ? row.voterRole : null;
      if (!vote || !role) return [];
      return [
        {
          userId: row.userId,
          displayName: personName({ name: row.name, email: row.email }),
          role,
          formerMember: removed.has(row.userId),
          vote,
          note: row.note,
          updatedAt: row.updatedAt.toISOString(),
        },
      ];
    }),
    myVote: mine && myVoteValue ? { vote: myVoteValue, note: mine.note } : null,
    comments: commentRows.flatMap((row) => {
      const authorRole = isRole(row.authorRole) ? row.authorRole : null;
      if (!authorRole) return [];
      return [
        {
          id: row.id,
          authorUserId: row.authorUserId,
          authorDisplayName: personName({ name: row.name, email: row.email }),
          authorRole,
          formerMember: removed.has(row.authorUserId),
          body: row.body,
          createdAt: row.createdAt.toISOString(),
          canDelete: row.authorUserId === input.actorUserId || input.role === "buyer",
        },
      ];
    }),
  };
  if (input.role === "realtor" || input.role === "family") return collaboration;
  const noteRows = await getDb()
    .select({
      id: householdNotes.id,
      body: householdNotes.body,
      authorUserId: householdNotes.authorUserId,
      authorRole: householdNotes.authorRole,
      createdAt: householdNotes.createdAt,
      name: user.name,
      email: user.email,
    })
    .from(householdNotes)
    .innerJoin(user, eq(user.id, householdNotes.authorUserId))
    .where(and(eq(householdNotes.homeId, input.homeId), scope))
    .orderBy(asc(householdNotes.createdAt), asc(householdNotes.id));
  collaboration.householdNotes = noteRows.flatMap((row) => {
    const authorRole =
      row.authorRole === "buyer" || row.authorRole === "partner" || row.authorRole === "realtor" ? row.authorRole : null;
    if (!authorRole) return [];
    return [
      {
        id: row.id,
        authorUserId: row.authorUserId,
        authorDisplayName: personName({ name: row.name, email: row.email }),
        authorRole,
        formerMember: removed.has(row.authorUserId),
        body: row.body,
        createdAt: row.createdAt.toISOString(),
        canEdit: row.authorUserId === input.actorUserId,
        canDelete: row.authorUserId === input.actorUserId || input.role === "buyer",
      },
    ];
  });
  return collaboration;
}

export async function setVote(actorUserId: string | null, searchId: string, homeId: string, input: VoteInput) {
  const access = await requireMember(actorUserId, searchId);
  if (!access.ok) return access;
  return getDb().transaction(async tx => {
    const capture = await captureBarrier(tx);
    if (!await lockSearchFence(tx, access.userId, searchId)) return { ok: false as const, code: "not_found" as const };
    const home = await loadHome(searchId, homeId, tx, true);
    if (!home) return { ok: false as const, code: "not_found" as const };
    const vote = voteValue(input.vote);
    if (!vote) return { ok: false as const, code: "validation" as const };
    const note = optionalNote(input.note);
    if (!note.ok) return note;
    const [previous] = await tx.select({ vote: votes.vote }).from(votes)
      .where(and(eq(votes.homeId, home.id), eq(votes.userId, access.userId)));
    await tx
      .insert(votes)
      .values({
        homeId: home.id,
        userId: access.userId,
        vote,
        note: note.note,
        voterRole: access.role,
        updatedAt: new Date(),
      })
      .onConflictDoUpdate({
        target: [votes.homeId, votes.userId],
        set: {
          vote,
          ...(input.note === undefined ? {} : { note: note.note }),
          voterRole: access.role,
          updatedAt: new Date(),
        },
      });
    if (previous?.vote !== vote && capture) await journalChange(tx, capture, { searchId, kind: "vote.changed", originId: randomUUID(), actorUserId: access.userId, homeId: home.id, voteSubjectKey: await captureVoteSubjectKey(tx, home.id, access.userId) });
    logEvent({
      msg: "vote upserted",
      event: "vote.upserted",
      userId: access.userId,
      searchId,
      homeId: home.id,
    });
    return { ok: true as const };
  });
}

export async function clearVote(actorUserId: string | null, searchId: string, homeId: string) {
  const access = await requireMember(actorUserId, searchId);
  if (!access.ok) return access;
  return getDb().transaction(async tx => {
    const capture = await captureBarrier(tx);
    if (!await lockSearchFence(tx, access.userId, searchId)) return { ok: false as const, code: "not_found" as const };
    const home = await loadHome(searchId, homeId, tx, true);
    if (!home) return { ok: false as const, code: "not_found" as const };
    const removed = await tx.delete(votes).where(and(eq(votes.homeId, home.id), eq(votes.userId, access.userId))).returning({ userId: votes.userId });
    if (removed.length && capture) await journalChange(tx, capture, { searchId, kind: "vote.changed", originId: randomUUID(), actorUserId: access.userId, homeId: home.id, voteSubjectKey: await captureVoteSubjectKey(tx, home.id, access.userId) });
    return { ok: true as const };
  });
}

async function householdActor(actorUserId: string | null, searchId: string, homeId: string) {
  const access = await requireMember(actorUserId, searchId);
  if (!access.ok) return access;
  // requireMember would answer forbidden for an allowlist. This boundary is not_found.
  if (access.role === "realtor" || access.role === "family") return deny(access, homeId, "not_found");
  const home = await loadHome(searchId, homeId);
  if (!home) return { ok: false as const, code: "not_found" as const };
  return { ok: true as const, access, homeId: home.id };
}

export async function addHouseholdNote(actorUserId: string | null, searchId: string, homeId: string, body: unknown) {
  const access = await householdActor(actorUserId, searchId, homeId);
  if (!access.ok) return access;
  return getDb().transaction(async tx => {
    if (!await lockSearchFence(tx, access.access.userId, searchId)) return { ok: false as const, code: "not_found" as const };
    const parsed = requiredBody(body);
    if (!parsed.ok) return parsed;
    try {
      const [inserted] = await tx
        .insert(householdNotes)
        .values({
          homeId: access.homeId,
          authorUserId: access.access.userId,
          authorRole: access.access.role,
          body: parsed.body,
        })
        .returning({ id: householdNotes.id });
      if (!inserted) throw new Error("household note insert failed");
      return { ok: true as const, noteId: inserted.id };
    } catch (error) {
      if (pgCode(error) === "23514") return { ok: false as const, code: "validation" as const };
      throw error;
    }
  });
}

export async function updateHouseholdNote(
  actorUserId: string | null,
  searchId: string,
  homeId: string,
  noteId: string,
  body: unknown,
) {
  const access = await householdActor(actorUserId, searchId, homeId);
  if (!access.ok) return access;
  return getDb().transaction(async tx => {
    if (!await lockSearchFence(tx, access.access.userId, searchId)) return { ok: false as const, code: "not_found" as const };
    if (!uuidPattern.test(noteId)) return { ok: false as const, code: "not_found" as const };
    const [note] = await tx
      .select()
      .from(householdNotes)
      .where(and(eq(householdNotes.id, noteId), eq(householdNotes.homeId, access.homeId)));
    if (!note) return { ok: false as const, code: "not_found" as const };
    if (note.authorUserId !== access.access.userId) return deny(access.access, access.homeId, "forbidden");
    const parsed = requiredBody(body);
    if (!parsed.ok) return parsed;
    const updated = await tx
      .update(householdNotes)
      .set({ body: parsed.body, updatedAt: new Date() })
      .where(eq(householdNotes.id, note.id))
      .returning({ id: householdNotes.id });
    if (updated.length === 0) return { ok: false as const, code: "not_found" as const };
    return { ok: true as const, noteId: note.id };
  });
}

export async function deleteHouseholdNote(actorUserId: string | null, searchId: string, homeId: string, noteId: string) {
  const access = await householdActor(actorUserId, searchId, homeId);
  if (!access.ok) return access;
  return getDb().transaction(async tx => {
    if (!await lockSearchFence(tx, access.access.userId, searchId)) return { ok: false as const, code: "not_found" as const };
    if (!uuidPattern.test(noteId)) return { ok: false as const, code: "not_found" as const };
    const [note] = await tx
      .select()
      .from(householdNotes)
      .where(and(eq(householdNotes.id, noteId), eq(householdNotes.homeId, access.homeId)));
    if (!note) return { ok: false as const, code: "not_found" as const };
    if (note.authorUserId !== access.access.userId && access.access.role !== "buyer") {
      return deny(access.access, access.homeId, "forbidden");
    }
    const deleted = await tx
      .delete(householdNotes)
      .where(eq(householdNotes.id, note.id))
      .returning({ id: householdNotes.id });
    if (deleted.length === 0) return { ok: false as const, code: "not_found" as const };
    return { ok: true as const, noteId: note.id };
  });
}

export async function addComment(actorUserId: string | null, searchId: string, homeId: string, body: unknown) {
  const access = await requireMember(actorUserId, searchId);
  if (!access.ok) return access;
  if (!uuidPattern.test(homeId)) return { ok: false as const, code: "not_found" as const };
  const parsed = requiredBody(body);
  if (!parsed.ok) return parsed;
  try {
    return await getDb().transaction(async (tx) => {
      const capture = await captureBarrier(tx);
      if (!await lockSearchFence(tx, access.userId, searchId)) return { ok: false as const, code: "not_found" as const };
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext('comment-rate'), hashtext(${access.userId}))`);
      const [home] = await tx
        .select({ id: homes.id })
        .from(homes)
        .where(and(eq(homes.id, homeId), eq(homes.searchId, searchId))).for("update");
      if (!home) return { ok: false as const, code: "not_found" as const };
      const since = new Date(Date.now() - hourMs);
      const [rate] = await tx
        .select({ n: count() })
        .from(comments)
        .innerJoin(homes, eq(homes.id, comments.homeId))
        .where(
          and(eq(comments.authorUserId, access.userId), eq(homes.searchId, searchId), gt(comments.createdAt, since)),
        );
      if (Number(rate?.n ?? 0) >= commentCap) return { ok: false as const, code: "comment_rate" as const };
      const [inserted] = await tx
        .insert(comments)
        .values({
          homeId: home.id,
          authorUserId: access.userId,
          authorRole: access.role,
          body: parsed.body,
        })
        .returning({ id: comments.id });
      if (!inserted) throw new Error("comment insert failed");
      await journalChange(tx, capture, { searchId, kind: "comment.added", originId: inserted.id, actorUserId: access.userId, homeId: home.id, commentId: inserted.id });
      return { ok: true as const, commentId: inserted.id };
    });
  } catch (error) {
    if (pgCode(error) === "23514") return { ok: false as const, code: "validation" as const };
    if (pgCode(error) === "23503") return { ok: false as const, code: "not_found" as const };
    throw error;
  }
}

export async function deleteComment(actorUserId: string | null, searchId: string, homeId: string, commentId: string) {
  const access = await requireMember(actorUserId, searchId);
  if (!access.ok) return access;
  return getDb().transaction(async tx => {
    await captureBarrier(tx);
    if (!await lockSearchFence(tx, access.userId, searchId)) return { ok: false as const, code: "not_found" as const };
    const home = await loadHome(searchId, homeId, tx, true);
    if (!home) return { ok: false as const, code: "not_found" as const };
    if (!uuidPattern.test(commentId)) return { ok: false as const, code: "not_found" as const };
    const [comment] = await tx
      .select()
      .from(comments)
      .where(and(eq(comments.id, commentId), eq(comments.homeId, home.id), isNull(comments.deletedAt)));
    if (!comment) return { ok: false as const, code: "not_found" as const };
    if (comment.authorUserId !== access.userId && access.role !== "buyer") return deny(access, home.id, "forbidden");
    const updated = await tx
      .update(comments)
      .set({ deletedAt: new Date() })
      .where(and(eq(comments.id, comment.id), isNull(comments.deletedAt)))
      .returning({ id: comments.id });
    if (updated.length === 0) return { ok: false as const, code: "not_found" as const };
    await tx.delete(searchChanges).where(and(eq(searchChanges.searchId, searchId), eq(searchChanges.commentId, comment.id)));
    return { ok: true as const, commentId: comment.id };
  });
}
