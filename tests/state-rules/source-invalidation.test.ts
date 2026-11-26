import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { importStatePack } from "../../lib/state-rules/packs";
import { ingestSource, sourceById } from "../../lib/state-rules/sources";
import { hashText } from "../../lib/state-rules/model";
import { actorId, publicPack, resetStorage } from "./storage-fixtures";

describe("docs/specs/state-rules.md: changed-source invalidation", () => {
  let db: PGlite;
  beforeEach(async () => { db = await resetStorage(); });
  afterEach(async () => { await db?.close(); });

  it("invalidates every dependent version when an unquoted paragraph changes, retaining retired status and original verification", async () => {
    const pack = publicPack(), original = pack.rules[0];
    pack.rules = [1, 2, 3].map(version => ({ ...structuredClone(original), version }));
    await importStatePack(pack, { apply: true, databaseUrl: "postgresql://fixture@localhost/test", importedBy: actorId, connect: async () => db });
    await db.query("UPDATE rule_sources SET health='healthy',last_success_at=now()-interval '1 minute',next_due_at=now()+interval '1 day'");
    await db.query("INSERT INTO rule_source_observations(source_id,snapshot_hash,status,attempted_at,retrieved_at,robots_decision) SELECT source_id,hash,'success',now()-interval '1 minute',now()-interval '1 minute','allowed' FROM rule_source_snapshots");
    await db.query("UPDATE rule_status_projection SET status=CASE WHEN version=3 THEN 'retired' ELSE 'Confirmed' END,verification_badge='Confirmed',last_verified_at=$1", [new Date("2026-11-01T00:00:00Z")]);
    const citation = original.citations[0], source = await sourceById(db, citation.sourceId);
    const previous = (await db.query<{ normalized_text: string }>("SELECT normalized_text FROM rule_source_snapshots WHERE source_id=$1 AND hash=$2", [citation.sourceId, citation.snapshotHash])).rows[0];
    const text = previous.normalized_text + "\n\nAn unrelated public paragraph changed.";
    const now = new Date(), key = crypto.randomUUID();
    const result = await ingestSource(db, citation.sourceId, { env: {}, now, idempotencyKey: key,
      preflight: async () => ({ finalUrl: source.canonicalUrl, kind: "html", crawlDelayMs: 0, robotsDecision: "allowed" }),
      ingestor: { kind: "memory", async fetch() { return { ok: true, evidence: { text, finalUrl: source.canonicalUrl, retrievedAt: now.toISOString(), providerVersion: "fixture", parserVersion: "fixture", statusCode: 200, contentType: "text/html", numPages: null, totalPages: null, pages: [], credits: 1 } }; } },
    });
    expect(result).toMatchObject({ status: "success", hash: hashText(text) });
    expect((await db.query("SELECT version,status,verification_badge,last_verified_at FROM rule_status_projection ORDER BY version")).rows).toEqual([
      { version: 1, status: "needs-re-check", verification_badge: "Confirmed", last_verified_at: new Date("2026-11-01T00:00:00Z") },
      { version: 2, status: "needs-re-check", verification_badge: "Confirmed", last_verified_at: new Date("2026-11-01T00:00:00Z") },
      { version: 3, status: "retired", verification_badge: "Confirmed", last_verified_at: new Date("2026-11-01T00:00:00Z") },
    ]);
    expect((await db.query("SELECT version,actor_kind,actor_id FROM rule_status_events WHERE next_status='needs-re-check' ORDER BY version")).rows).toEqual([
      { version: 1, actor_kind: "system", actor_id: null }, { version: 2, actor_kind: "system", actor_id: null },
    ]);
    expect((await db.query("SELECT version FROM rule_review_items WHERE cause='source_changed' ORDER BY version")).rows).toEqual([{ version: 1 }, { version: 2 }, { version: 3 }]);
    expect((await db.query("SELECT version FROM state_rule_versions ORDER BY version")).rows).toEqual([{ version: 1 }, { version: 2 }, { version: 3 }]);
  });
});
