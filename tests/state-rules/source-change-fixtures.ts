import type { PGlite } from "@electric-sql/pglite";
import { importStatePack } from "../../lib/state-rules/packs";
import { ingestSource, sourceById } from "../../lib/state-rules/sources";
import { hashText } from "../../lib/state-rules/model";
import { actorId, publicPack } from "./storage-fixtures";

export const retainedQuote = "Public evidence requires written notice.";
export const oldSourceText = `${retainedQuote}\n\nThe agency provides additional public context.`;
export async function sourceChangeFixture(db: PGlite, secondSource = false) {
  const pack = publicPack(), rule = pack.rules[0], sourceId = rule.citations[0].sourceId;
  pack.sources[0].snapshots[0] = { ...pack.sources[0].snapshots[0], text: oldSourceText, hash: hashText(oldSourceText), pages: [] };
  rule.citations = [{ ...rule.citations[0], quote: retainedQuote, snapshotHash: hashText(oldSourceText), locator: { section: "paragraphs 1-1", page: null } }];
  if (secondSource) {
    const source = structuredClone(pack.sources[0]); source.sourceId = "other-public-source";
    source.url = "https://agency.example.gov/other-public-source";
    pack.sources.push(source);
    rule.citations.push({ ...rule.citations[0], sourceId: source.sourceId });
  }
  await importStatePack(pack, { apply: true, databaseUrl: "postgresql://fixture@localhost/test", importedBy: actorId, connect: async () => db });
  await db.query("UPDATE rule_sources SET health='healthy',last_success_at=now()-interval '1 minute',next_due_at=now()+interval '1 day'");
  await db.query("INSERT INTO rule_source_observations(source_id,snapshot_hash,status,attempted_at,retrieved_at,robots_decision) SELECT source_id,hash,'success',now()-interval '1 minute',now()-interval '1 minute','allowed' FROM rule_source_snapshots");
  return { pack, rule, sourceId, source: await sourceById(db, sourceId) };
}
export async function changeSource(db: Parameters<typeof ingestSource>[0], fixture: Awaited<ReturnType<typeof sourceChangeFixture>>, text = oldSourceText + "\n\nA changed unquoted public paragraph.") {
  const now = new Date();
  const result = await ingestSource(db, fixture.sourceId, { env: {}, now, idempotencyKey: crypto.randomUUID(),
    preflight: async () => ({ finalUrl: fixture.source.canonicalUrl, kind: "html", crawlDelayMs: 0, robotsDecision: "allowed" }),
    ingestor: { kind: "memory", async fetch() { return { ok: true, evidence: { text, finalUrl: fixture.source.canonicalUrl, retrievedAt: now.toISOString(), providerVersion: "fixture", parserVersion: "fixture", statusCode: 200, contentType: "text/html", numPages: null, totalPages: null, pages: [], credits: 1 } }; } },
  });
  return { result, text, now };
}
