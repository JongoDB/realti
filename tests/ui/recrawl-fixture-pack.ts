// Test-only pack/import seam shared by the local recrawl CLI and order regressions.
import { hashText, statePackSchema } from "../../lib/state-rules/model";
import { importStatePack } from "../../lib/state-rules/packs";
import type { RulesConnection } from "../../lib/state-rules/persistence";
import { publicPack } from "../state-rules/storage-fixtures";

type RecrawlFixtureOptions = {
  state: "TX" | "PA" | "MD";
  ruleId: string;
  sourceId: string;
  oldText: string;
  quote: string;
  databaseUrl: string;
  release?: number;
};

export function recrawlFixturePack(options: RecrawlFixtureOptions) {
  const { state, ruleId, sourceId, oldText, quote } = options;
  const raw = publicPack();
  // The notice task uses only national home.state, not TX transaction facts.
  raw.facts = [];
  raw.state = state;
  raw.rules[0].scope = { state };
  raw.rules[0].appliesWhen = { eq: ["home.state", state] };
  raw.rules[0].ruleId = ruleId;
  raw.sources[0].sourceId = sourceId;
  raw.sources[0].snapshots[0] = { ...raw.sources[0].snapshots[0], text: oldText, hash: hashText(oldText), pages: [] };
  raw.rules[0].citations = [{ ...raw.rules[0].citations[0], sourceId, quote, snapshotHash: hashText(oldText), locator: { section: "paragraphs 1-1", page: null } }];
  return statePackSchema.parse({ ...raw, release: options.release ?? Math.floor(Math.random() * 2_000_000_000) + 1 });
}

export async function importRecrawlFixture(db: RulesConnection, actorId: string, options: RecrawlFixtureOptions) {
  const pack = recrawlFixturePack(options);
  const result = await importStatePack(pack, { apply: true, databaseUrl: options.databaseUrl, importedBy: actorId, connect: async () => db });
  return { pack, result };
}
