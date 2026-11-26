import { Client } from "pg";
import { hashText, statePackSchema } from "../../lib/state-rules/model";
import { importStatePack } from "../../lib/state-rules/packs";
import { ingestSource } from "../../lib/state-rules/sources";
import { ruleReviewOverview } from "../../lib/state-rules/review-queue";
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
    const mode = process.argv[3];
    if (mode !== undefined && mode !== "--growth-start" && mode !== "--change-existing") throw new Error("invalid local fixture mode");
    const continuing = mode === "--change-existing", growthStart = mode === "--growth-start", large = continuing || growthStart;
    const supplied: unknown = continuing ? JSON.parse(process.argv[4] ?? "null") : null;
    const sourcePattern = /^recrawl-unique-([a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12})$/;
    if (continuing && (!Array.isArray(supplied) || supplied.length !== 9 || new Set(supplied).size !== 9 || supplied.some(value => typeof value !== "string" || !sourcePattern.test(value)))) throw new Error("nine existing local source IDs required");
    type Task = { variant: Variant; suffix: string; state: "TX" | "PA" | "MD"; register: boolean; change: boolean };
    const cohorts: Task[] = growthStart ? ["PA", "MD"].flatMap(state => Array.from({ length: 10 }, () => ({ variant: "unique" as const, suffix: crypto.randomUUID(), state: state as "PA" | "MD", register: true, change: false }))) : [];
    // Both cohorts' twenty old snapshots exist before either cohort changes.
    const tasks: Task[] = continuing
      ? (supplied as string[]).map(id => ({ variant: "unique", suffix: sourcePattern.exec(id)![1], state: "PA", register: false, change: true }))
      : growthStart ? [...cohorts, ...cohorts.filter((task, index) => task.state === "MD" || index === 0).map(task => ({ ...task, register: false, change: true }))]
      : (["unique", "absent", "ambiguous"] as Variant[]).map(variant => ({ variant, suffix: crypto.randomUUID(), state: "TX", register: true, change: true }));
    for (const { variant, suffix, state, register, change } of tasks) {
      const latest = (await db.query<{ latest: string | null }>("SELECT max(started_at) AS latest FROM rule_jobs WHERE job_type='ingest'")).rows[0].latest;
      const now = new Date(Math.max(Date.now() - 24 * 60 * 60 * 1000, latest ? new Date(latest).getTime() + 61_000 : 0));
      if (now.getTime() >= Date.now()) throw new Error("fixture historical clock exhausted");
      const sourceId = `recrawl-${variant}-${suffix}`, ruleId = `${state}.recrawl.${variant}.${suffix}`;
      const canary = `PERMITTED_SNAPSHOT_${suffix}`;
      const oldBase = `${quote}\n\nOld unquoted agency paragraph.\n\n${canary}`;
      const sourceBytes = state === "MD" ? 50_000 : 500_000;
      const oldText = large ? oldBase.padEnd(sourceBytes, ".") : oldBase;
      const newBase = variant === "unique" ? `${quote}\n\nNew unquoted agency paragraph.\n\n${canary}\n\n${"public-source-context-".repeat(12)}\n\n${Array.from({ length: 20 }, (_, i) => `Full permitted public context line ${i + 1}.`).join("\n")}`
        : variant === "absent" ? `The previously quoted requirement is absent.\n\nNew unquoted agency paragraph.\n\n${canary}`
        : `${quote}\n\n${quote}\n\nNew unquoted agency paragraph.\n\n${canary}`;
      const newText = large ? newBase.padEnd(sourceBytes + 1, ".") : newBase;
      if (register) {
      const raw = publicPack();
      raw.state = state;
      raw.rules[0].scope = { state };
      raw.rules[0].appliesWhen = { eq: ["home.state", state] };
      raw.rules[0].ruleId = ruleId;
      raw.sources[0].sourceId = sourceId;
      raw.sources[0].snapshots[0] = { ...raw.sources[0].snapshots[0], text: oldText, hash: hashText(oldText), pages: [] };
      raw.rules[0].citations = [{ ...raw.rules[0].citations[0], sourceId, quote, snapshotHash: hashText(oldText), locator: { section: "paragraphs 1-1", page: null } }];
      const pack = statePackSchema.parse({ ...raw, release: Math.floor(Math.random() * 2_000_000_000) + 1 });
      await importStatePack(pack, { apply: true, databaseUrl, importedBy: owner.id, connect: async () => db });
      await db.query("UPDATE rule_sources SET health='healthy',last_success_at=$2,next_due_at=$3 WHERE source_id=$1", [sourceId, new Date(now.getTime() - 60_000), new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000)]);
      await db.query("INSERT INTO rule_source_observations(source_id,snapshot_hash,status,attempted_at,retrieved_at,robots_decision) VALUES($1,$2,'success',$3,$3,'allowed')", [sourceId, hashText(oldText), new Date(now.getTime() - 60_000)]);
      }
      if (change) {
      const result = await ingestSource(db, sourceId, { env: {}, now, idempotencyKey: crypto.randomUUID(),
        preflight: async source => ({ finalUrl: source.canonicalUrl, kind: "html", crawlDelayMs: 0, robotsDecision: "allowed" }),
        ingestor: { kind: "memory", async fetch(source) { return { ok: true, evidence: { text: newText, finalUrl: source.canonicalUrl, retrievedAt: now.toISOString(), providerVersion: "local-fake", parserVersion: "local-fake", statusCode: 200, contentType: "text/html", numPages: null, totalPages: null, pages: [], credits: 1 } }; } },
      });
      if (result.status !== "success") throw new Error(`fake recrawl failed: ${result.code}`);
      }
      const items = (await db.query<{ id: string; cause: string; context: { redraftRequired?: boolean } }>("SELECT id,cause,context FROM rule_review_items WHERE rule_id=$1 ORDER BY created_at,id", [ruleId])).rows;
      const root = items.find(item => item.cause === "source_changed"), candidate = items.find(item => item.cause === "candidate");
      if (change && (!root || (variant === "unique" ? !candidate : candidate || !root.context.redraftRequired))) throw new Error("recrawl review fixture mismatch");
      if (!change && (root || candidate)) throw new Error("unchanged source has a review transition");
      const row = { variant, state, sourceId, ruleId, changed: change, rootId: root?.id ?? "", candidateId: candidate?.id ?? null, quote, oldText: large ? "" : oldText, newText: large ? "" : newText, canary, oldBytes: Buffer.byteLength(oldText), newBytes: Buffer.byteLength(newText), newHash: hashText(newText) };
      const existing: number = rows.findIndex(value => value.sourceId === sourceId);
      if (existing < 0) rows.push(row); else rows[existing] = row;
    }
    const overview = await ruleReviewOverview(db, { userId: owner.id, email: "buyer@example.com" }, { ...process.env, RULES_ADMIN_EMAIL: "buyer@example.com", RULES_LIVE_ENABLED: "false" });
    const overviewBytesByState: Record<string, number> = {}, reviewItemCountByState: Record<string, number> = {};
    for (const state of large ? ["PA", "MD"] : new Set(rows.map(row => row.state))) {
      const scoped = await ruleReviewOverview(db, { userId: owner.id, email: "buyer@example.com" }, { ...process.env, RULES_ADMIN_EMAIL: "buyer@example.com", RULES_LIVE_ENABLED: "false" }, new Date(), { state });
      overviewBytesByState[state] = Buffer.byteLength(JSON.stringify(scoped), "utf8");
      reviewItemCountByState[state] = Number((await db.query<{ count: string }>("SELECT count(*) FROM rule_review_items WHERE state='pending' AND rule_id=ANY($1::text[])", [rows.filter(row => row.state === state).map(row => row.ruleId)])).rows[0].count);
    }
    return { changes: rows, overviewBytes: Buffer.byteLength(JSON.stringify(overview), "utf8"), overviewBytesByState, reviewItemCountByState };
  } finally { await db.end(); }
}
seed().then(value => process.stdout.write(JSON.stringify(value) + "\n")).catch(error => { process.stderr.write(`Local recrawl fixture failed: ${error instanceof Error ? error.message : "unknown"}\n`); process.exitCode = 1; });
