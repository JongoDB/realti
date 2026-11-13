import {pageNumbers} from "./source-text";
import { RulesReviewError } from "./errors";
import { createHash } from "node:crypto";
import {
  assertImportablePack,
  canonicalJson,
  ruleContentHash,
  statePackSchema,
  type Citation,
  type Rule,
  type StatePack,
} from "./model";
import { createRuleEngine } from "./evaluate";
import { rulesTransaction, type RulesConnection } from "./persistence";

// Runtime authority is never loaded from a file, including an exported/replayed one.
export function importedEnvelope(rule: Rule): Rule {
  return {
    ...rule,
    status: "AI-drafted",
    reviewer: null,
    lastVerifiedAt: null,
  };
}
export function immutablePack(pack: StatePack): StatePack {
  return {
    ...pack,
    rules: pack.rules.map(importedEnvelope),
    readiness: pack.readiness.map((entry) => ({
      ...entry,
      status: "pending",
      reviewer: null,
      reviewedAt: null,
    })),
  };
}
const digest = (value: unknown) =>
  createHash("sha256").update(canonicalJson(value)).digest("hex");
const normalizedText = (text: string) =>
  text.replace(/\r\n/g, "\n").normalize("NFC");

type Release = { id: string; pack: StatePack; content_hash: string };
type Version = {
  rule_id: string;
  version: number;
  content_hash: string;
  envelope: Rule;
};
type Snapshot = {
  source_id: string;
  hash: string;
  normalized_text: string;
  page_map: number[];
};
type Source = {
  source_id: string;
  canonical_url: string;
  publisher: string;
  rights: string;
  permission_notes: string;
};
type Inventory = {
  releases: Release[];
  versions: Version[];
  snapshots: Snapshot[];
  sources: Source[];
};
async function inventory(db: RulesConnection): Promise<Inventory> {
  // Sequential on one connection so this also works inside a transaction.
  return {
    releases: (
      await db.query<Release>(
        "SELECT id,pack,content_hash FROM state_pack_releases ORDER BY state,release",
      )
    ).rows,
    versions: (
      await db.query<Version>(
        "SELECT rule_id,version,content_hash,envelope FROM state_rule_versions",
      )
    ).rows,
    snapshots: (
      await db.query<Snapshot>(
        "SELECT source_id,hash,normalized_text,page_map FROM rule_source_snapshots",
      )
    ).rows,
    sources: (
      await db.query<Source>(
        "SELECT source_id,canonical_url,publisher,rights,permission_notes FROM rule_sources",
      )
    ).rows,
  };
}
const emptyInventory = (): Inventory => ({
  releases: [],
  versions: [],
  snapshots: [],
  sources: [],
});
function citationsFor(rule: Rule, pack: StatePack): Citation[] {
  const effect = rule.effect;
  const calendar =
    effect.kind === "period" && effect.calendarId
      ? pack.calendars.find(
          (c) =>
            c.calendarId === effect.calendarId &&
            c.version === effect.calendarVersion,
        )
      : undefined;
  const citations = [
    ...rule.citations,
    ...(effect.kind === "tax"
      ? effect.exemptions.flatMap((e) => e.citations)
      : []),
    ...(calendar?.citations ?? []),
  ];
  return [...new Map(citations.map((c) => [canonicalJson(c), c])).values()];
}
function plan(pack: StatePack, existing: Inventory, checked: boolean) {
  const conflicts: string[] = [];
  const sameRelease = existing.releases.find(
    (r) => r.pack.state === pack.state && r.pack.release === pack.release,
  );
  if (sameRelease && sameRelease.content_hash !== digest(pack))
    conflicts.push(`Release content conflict: ${pack.state}/${pack.release}`);
  for (const rule of pack.rules) {
    const prior = existing.versions.find(
      (r) => r.rule_id === rule.ruleId && r.version === rule.version,
    );
    if (prior && prior.content_hash !== ruleContentHash(rule))
      conflicts.push(`Rule content conflict: ${rule.ruleId}/${rule.version}`);
    for (const other of existing.versions.filter(
      (r) => r.rule_id === rule.ruleId,
    )) {
      if (
        canonicalJson(other.envelope.effectiveAt) !==
        canonicalJson(rule.effectiveAt)
      )
        conflicts.push(`Stable rule ID changed effectiveAt: ${rule.ruleId}`);
      if (!prior && rule.version <= other.version)
        conflicts.push(
          `Rule versions must increase: ${rule.ruleId}/${rule.version}`,
        );
    }
  }
  for (const calendar of pack.calendars) {
    for (const release of existing.releases) {
      const prior = release.pack.calendars.find(
        (c) =>
          c.calendarId === calendar.calendarId &&
          c.version === calendar.version,
      );
      if (prior && canonicalJson(prior) !== canonicalJson(calendar))
        conflicts.push(
          `Calendar content conflict: ${calendar.calendarId}/${calendar.version}`,
        );
    }
  }
  for (const source of pack.sources) {
    const prior = existing.sources.find((s) => s.source_id === source.sourceId);
    if (
      prior &&
      canonicalJson([
        prior.canonical_url,
        prior.publisher,
        prior.rights,
        prior.permission_notes,
      ]) !==
        canonicalJson([
          source.url,
          source.publisher,
          source.rights,
          source.permissionNotes,
        ])
    )
      conflicts.push(`Registered source metadata conflict: ${source.sourceId}`);
    for (const snapshot of source.snapshots) {
      const old = existing.snapshots.find(
        (s) => s.source_id === source.sourceId && s.hash === snapshot.hash,
      );
      if (
        old &&
        (old.normalized_text !== normalizedText(snapshot.text) ||
          canonicalJson(pageNumbers(old.page_map)) !== canonicalJson(snapshot.pages))
      )
        conflicts.push(
          `Snapshot content conflict: ${source.sourceId}/${snapshot.hash}`,
        );
    }
  }
  // Reuse the pure engine's cross-release declaration/calendar/selector validation.
  try {
    createRuleEngine(
      [...existing.releases.map((r) => r.pack), ...(sameRelease ? [] : [pack])],
      [],
    );
  } catch {
    conflicts.push("Cross-release pack validation failed");
  }
  const newRules = pack.rules.filter(
    (rule) =>
      !existing.versions.some(
        (v) => v.rule_id === rule.ruleId && v.version === rule.version,
      ),
  );
  const inserts = {
    state_pack_releases: sameRelease ? 0 : 1,
    state_rules: new Set(
      newRules
        .filter((r) => !existing.versions.some((v) => v.rule_id === r.ruleId))
        .map((r) => r.ruleId),
    ).size,
    state_rule_versions: newRules.length,
    rule_sources: pack.sources.filter(
      (s) => !existing.sources.some((p) => p.source_id === s.sourceId),
    ).length,
    rule_source_snapshots: pack.sources.reduce(
      (count, s) =>
        count +
        s.snapshots.filter(
          (n) =>
            !existing.snapshots.some(
              (p) => p.source_id === s.sourceId && p.hash === n.hash,
            ),
        ).length,
      0,
    ),
    rule_source_observations: sameRelease
      ? 0
      : pack.sources.reduce((n, s) => n + s.snapshots.length, 0),
    rule_version_sources: newRules.reduce(
      (n, r) => n + citationsFor(r, pack).length,
      0,
    ),
    rule_version_calendars: newRules.filter(
      (r) => r.effect.kind === "period" && r.effect.calendarId !== null,
    ).length,
    rule_coverage: sameRelease
      ? 0
      : pack.coverage.topics.length + pack.coverage.taxes.length,
    state_readiness: sameRelease ? 0 : pack.readiness.length,
  };
  return {
    mode: "dry-run" as "dry-run" | "apply",
    databaseChecked: checked,
    rules: pack.rules.map((r) => ({
      ruleId: r.ruleId,
      version: r.version,
      contentHash: ruleContentHash(r),
    })),
    conflicts: [...new Set(conflicts)],
    inserts,
  };
}
export type ImportOptions = {
  apply?: boolean;
  databaseUrl?: string;
  importedBy?: string;
  connect?: () => Promise<RulesConnection>;
  // Optional read-only inventory check for local tests/tools. CLI dry-run is offline.
  inspect?: RulesConnection;
};
export async function importStatePack(
  raw: unknown,
  options: ImportOptions = {},
) {
  const parsed = statePackSchema.parse(raw);
  try {
    assertImportablePack(parsed);
  } catch (error) {
    throw new RulesReviewError(
      error instanceof Error ? error.message : "Pack is not importable",
    );
  }
  // Even unreferenced snapshots cross the shared evidence boundary.
  if (
    parsed.sources.some(
      (source) =>
        !["public_government", "permitted_public"].includes(source.rights),
    )
  ) {
    throw new RulesReviewError(
      "Only permitted public snapshots can be imported",
    );
  }
  for (const source of parsed.sources) {
    if (
      new Set(source.snapshots.map((snapshot) => snapshot.hash)).size !==
      source.snapshots.length
    )
      throw new RulesReviewError(
        `Duplicate source snapshot: ${source.sourceId}`,
      );
    // A quote validated against raw CRLF/NFD text may stop being an exact
    // substring after persistence normalization. Require reviewed canonical text
    // rather than silently changing a rule's quote or immutable content hash.
    if (
      source.snapshots.some(
        (snapshot) => snapshot.text !== normalizedText(snapshot.text),
      )
    )
      throw new RulesReviewError(
        `Import snapshots must use LF and Unicode NFC: ${source.sourceId}`,
      );
  }
  const pack = immutablePack(parsed);
  if (!options.apply)
    return plan(
      pack,
      options.inspect ? await inventory(options.inspect) : emptyInventory(),
      !!options.inspect,
    );
  if (!options.databaseUrl || !options.importedBy || !options.connect)
    throw new RulesReviewError(
      "--apply requires an explicit DATABASE_URL and importedBy account ID",
    );
  const db = await options.connect();
  return rulesTransaction(db, async () => {
    const existing = await inventory(db);
    const result = plan(pack, existing, true);
    if (result.conflicts.length)
      throw new RulesReviewError(result.conflicts.join("; "));
    result.mode = "apply";
    if (!result.inserts.state_pack_releases) return result;
    const { rows: actor } = await db.query(
      'SELECT id FROM public."user" WHERE id=$1',
      [options.importedBy],
    );
    if (!actor.length)
      throw new RulesReviewError("Importer account is not on file");
    const { rows: releases } = await db.query<{ id: string }>(
      `INSERT INTO state_pack_releases (state,release,schema_version,fixture_only,pack,content_hash,imported_by,attribution)
      VALUES ($1,$2,1,false,$3,$4,$5,'recorded') RETURNING id`,
      [
        pack.state,
        pack.release,
        JSON.stringify(pack),
        digest(pack),
        options.importedBy,
      ],
    );
    const packId = releases[0].id;
    for (const source of pack.sources) {
      const url = new URL(source.url);
      await db.query(
        `INSERT INTO rule_sources (source_id,canonical_url,publisher,rights,permission_notes,allowed_host,allowed_path)
        VALUES ($1,$2,$3,$4,$5,$6,$7) ON CONFLICT (source_id) DO NOTHING`,
        [
          source.sourceId,
          source.url,
          source.publisher,
          source.rights,
          source.permissionNotes,
          url.hostname,
          url.pathname,
        ],
      );
      for (const snapshot of source.snapshots) {
        await db.query(
          `INSERT INTO rule_source_snapshots (source_id,hash,normalized_text,final_url,fetched_at,provider_version,parser_version,page_map)
          VALUES ($1,$2,$3,NULL,$4,NULL,NULL,$5) ON CONFLICT (source_id,hash) DO NOTHING`,
          [
            source.sourceId,
            snapshot.hash,
            normalizedText(snapshot.text),
            snapshot.retrievedAt,
            JSON.stringify(snapshot.pages),
          ],
        );
        // Import is evidence provenance, never a successful robots/network freshness check.
        await db.query(
          `INSERT INTO rule_source_observations (source_id,snapshot_hash,pack_id,attempted_at,retrieved_at,status,robots_decision)
          VALUES ($1,$2,$3,now(),$4,'imported','not_checked')`,
          [source.sourceId, snapshot.hash, packId, snapshot.retrievedAt],
        );
      }
    }
    for (const rule of pack.rules) {
      if (
        existing.versions.some(
          (r) => r.rule_id === rule.ruleId && r.version === rule.version,
        )
      )
        continue;
      await db.query(
        "INSERT INTO state_rules (rule_id,effective_at) VALUES ($1,$2) ON CONFLICT (rule_id) DO NOTHING",
        [rule.ruleId, JSON.stringify(rule.effectiveAt)],
      );
      await db.query(
        `INSERT INTO state_rule_versions (rule_id,version,envelope,content_hash,pack_id,origin) VALUES ($1,$2,$3,$4,$5,'import')`,
        [
          rule.ruleId,
          rule.version,
          JSON.stringify(rule),
          ruleContentHash(rule),
          packId,
        ],
      );
      for (const citation of citationsFor(rule, pack))
        await db.query(
          `INSERT INTO rule_version_sources (rule_id,version,source_id,snapshot_hash,quote,locator) VALUES ($1,$2,$3,$4,$5,$6)`,
          [
            rule.ruleId,
            rule.version,
            citation.sourceId,
            citation.snapshotHash,
            citation.quote,
            JSON.stringify(citation.locator),
          ],
        );
      if (rule.effect.kind === "period" && rule.effect.calendarId) {
        const effect = rule.effect;
        // First imported definition is the durable location of this exact calendar.
        const prior = existing.releases.find((r) =>
          r.pack.calendars.some(
            (c) =>
              c.calendarId === effect.calendarId &&
              c.version === effect.calendarVersion,
          ),
        );
        await db.query(
          `INSERT INTO rule_version_calendars (rule_id,version,calendar_id,calendar_version,pack_id) VALUES ($1,$2,$3,$4,$5)`,
          [
            rule.ruleId,
            rule.version,
            effect.calendarId,
            effect.calendarVersion,
            prior?.id ?? packId,
          ],
        );
      }
    }
    for (const [kind, entries] of [
      ["topic", pack.coverage.topics],
      ["tax", pack.coverage.taxes],
    ] as const)
      for (const entry of entries)
        await db.query(
          "INSERT INTO rule_coverage (pack_id,kind,scope,evidence) VALUES ($1,$2,$3,$4)",
          [packId, kind, JSON.stringify(entry.scope), JSON.stringify(entry)],
        );
    for (const entry of pack.readiness)
      await db.query(
        "INSERT INTO state_readiness (pack_id,key,evidence) VALUES ($1,$2,$3)",
        [packId, entry.key, JSON.stringify(entry)],
      );
    return result;
  });
}

// Persisted immutable dependencies expose warnings immediately. RLT-38 adds the
// append-only status projection; it must preserve these invalidations on replay.
export async function importedRuleWarnings(db: RulesConnection, importedPacks?: Pick<StatePack, "calendars">[]) {
  const packs = importedPacks ?? (await db.query<Release>(
    "SELECT id,pack,content_hash FROM state_pack_releases",
  )).rows.map(release => release.pack);
  const dependencies = (
    await db.query<{
      rule_id: string;
      version: number;
      calendar_id: string;
      calendar_version: number;
    }>(
      "SELECT rule_id,version,calendar_id,calendar_version FROM rule_version_calendars",
    )
  ).rows;
  return dependencies
    .filter((d) =>
      packs.some((pack) =>
        pack.calendars.some(
          (c) =>
            c.calendarId === d.calendar_id && c.version > d.calendar_version,
        ),
      ),
    )
    .map((d) => ({
      ruleId: d.rule_id,
      version: d.version,
      status: "needs-re-check" as const,
      cause: "calendar_changed" as const,
      calendarId: d.calendar_id,
      calendarVersion: d.calendar_version,
    }));
}

// This is the read boundary for imported guidance before RLT-38's independent
// checks/status events exist. Callers still supply checks to the pure engine.
export async function readImportedPacks(
  db: RulesConnection,
): Promise<StatePack[]> {
  const releases = (
    await db.query<Release>(
      "SELECT id,pack,content_hash FROM state_pack_releases ORDER BY state,release",
    )
  ).rows;
  const packs = releases.map(release => immutablePack(statePackSchema.parse(release.pack)));
  const warnings = await importedRuleWarnings(db, packs);
  return packs.map((pack) => {
    return {
      ...pack,
      rules: pack.rules.map((rule) =>
        warnings.some(
          (w) => w.ruleId === rule.ruleId && w.version === rule.version,
        )
          ? { ...rule, status: "needs-re-check" as const }
          : rule,
      ),
    };
  });
}
