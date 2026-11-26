import { Client } from "pg";
import { hashText, statePackSchema } from "../../lib/state-rules/model";
import { importStatePack } from "../../lib/state-rules/packs";
import { ingestSource } from "../../lib/state-rules/sources";
import { publicPack } from "../state-rules/storage-fixtures";
import { databaseUrl, dbPort } from "./env.mjs";

const quote = "Public evidence requires written notice.";
type Variant = "unique" | "absent" | "ambiguous";
async function seed() {
  const target = new URL(databaseUrl);
  if (process.env.E2E !== "1" || process.argv[2] !== "--apply" || process.env.DATABASE_URL !== databaseUrl ||
      target.hostname !== "127.0.0.1" || Number(target.port) !== dbPort || target.pathname !== "/postgres" || target.username !== "postgres") throw new Error("explicit local recrawl fixture required");
  const db = new Client({ connectionString: databaseUrl });
  await db.connect();
  try {
    const owner = (await db.query<{ id: string }>('SELECT id FROM public."user" WHERE email=$1', ["buyer@example.com"])).rows[0];
    if (!owner) throw new Error("local owner missing");
    const rows = [];
    for (const variant of ["unique", "absent", "ambiguous"] as Variant[]) {
      const latest = (await db.query<{ latest: string | null }>("SELECT max(started_at) AS latest FROM rule_jobs WHERE job_type='ingest'")).rows[0].latest;
      const now = new Date(Math.max(Date.now() - 24 * 60 * 60 * 1000, latest ? new Date(latest).getTime() + 61_000 : 0));
      if (now.getTime() >= Date.now()) throw new Error("fixture historical clock exhausted");
      const suffix = crypto.randomUUID(), sourceId = `recrawl-${variant}-${suffix}`, ruleId = `TX.recrawl.${variant}.${suffix}`;
      const canary = `PERMITTED_SNAPSHOT_${suffix}`;
      const oldText = `${quote}\n\nOld unquoted agency paragraph.\n\n${canary}`;
      const newText = variant === "unique" ? `${quote}\n\nNew unquoted agency paragraph.\n\n${canary}\n\n${"public-source-context-".repeat(12)}\n\n${Array.from({ length: 20 }, (_, i) => `Full permitted public context line ${i + 1}.`).join("\n")}`
        : variant === "absent" ? `The previously quoted requirement is absent.\n\nNew unquoted agency paragraph.\n\n${canary}`
        : `${quote}\n\n${quote}\n\nNew unquoted agency paragraph.\n\n${canary}`;
      const raw = publicPack();
      raw.rules[0].ruleId = ruleId;
      raw.sources[0].sourceId = sourceId;
      raw.sources[0].snapshots[0] = { ...raw.sources[0].snapshots[0], text: oldText, hash: hashText(oldText), pages: [] };
      raw.rules[0].citations = [{ ...raw.rules[0].citations[0], sourceId, quote, snapshotHash: hashText(oldText), locator: { section: "paragraphs 1-1", page: null } }];
      const pack = statePackSchema.parse({ ...raw, release: Math.floor(Math.random() * 2_000_000_000) + 1 });
      await importStatePack(pack, { apply: true, databaseUrl, importedBy: owner.id, connect: async () => db });
      await db.query("UPDATE rule_sources SET health='healthy',last_success_at=$2,next_due_at=$3 WHERE source_id=$1", [sourceId, new Date(now.getTime() - 60_000), new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000)]);
      await db.query("INSERT INTO rule_source_observations(source_id,snapshot_hash,status,attempted_at,retrieved_at,robots_decision) VALUES($1,$2,'success',$3,$3,'allowed')", [sourceId, hashText(oldText), new Date(now.getTime() - 60_000)]);
      const result = await ingestSource(db, sourceId, { env: {}, now, idempotencyKey: crypto.randomUUID(),
        preflight: async source => ({ finalUrl: source.canonicalUrl, kind: "html", crawlDelayMs: 0, robotsDecision: "allowed" }),
        ingestor: { kind: "memory", async fetch(source) { return { ok: true, evidence: { text: newText, finalUrl: source.canonicalUrl, retrievedAt: now.toISOString(), providerVersion: "local-fake", parserVersion: "local-fake", statusCode: 200, contentType: "text/html", numPages: null, totalPages: null, pages: [], credits: 1 } }; } },
      });
      if (result.status !== "success") throw new Error(`fake recrawl failed: ${result.code}`);
      const items = (await db.query<{ id: string; cause: string; context: { redraftRequired?: boolean } }>("SELECT id,cause,context FROM rule_review_items WHERE rule_id=$1 ORDER BY created_at,id", [ruleId])).rows;
      const root = items.find(item => item.cause === "source_changed"), candidate = items.find(item => item.cause === "candidate");
      if (!root || (variant === "unique" ? !candidate : candidate || !root.context.redraftRequired)) throw new Error("recrawl review fixture mismatch");
      rows.push({ variant, sourceId, ruleId, rootId: root.id, candidateId: candidate?.id ?? null, quote, oldText, newText, canary });
    }
    return rows;
  } finally { await db.end(); }
}
seed().then(value => process.stdout.write(JSON.stringify(value) + "\n")).catch(error => { process.stderr.write(`Local recrawl fixture failed: ${error instanceof Error ? error.message : "unknown"}\n`); process.exitCode = 1; });
