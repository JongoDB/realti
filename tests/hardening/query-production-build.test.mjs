import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import assert from "node:assert/strict";
import { assertAssistanceCatalogTraces } from "../../scripts/assert-assistance-catalog-traces.mts";

// Run after an ordinary `npm run build`: node --test tests/hardening/query-production-build.test.mjs
test("docs/specs/ci-hardening.md · RLT-31 ordinary production bundles contain no statement-count harness", async () => {
  const files = await readdir(".next", { recursive: true });
  assert.ok(files.includes("BUILD_ID"), "an ordinary production build must exist");
  const bundles = files.filter(file => /\.(?:js|json|map)$/.test(file) && /^(server|static)\//.test(file));
  assert.ok(bundles.length > 0);
  for (const file of bundles) {
    const body = await readFile(join(".next", file), "utf8");
    assert.doesNotMatch(body, /RLT31_E2E_QUERY_COUNTER|RLT31_E2E_REQUEST_POLICIES|realti\.e2e\.query-counter|query-counter\.mjs|HOUSEHOLD_EMAIL_CANARY|PRIVATE_DOCUMENT_CANARY|observability-ingest\.mjs|127\.0\.0\.1:55/, file);
  }
});

test("docs/specs/cash-to-close.md · RLT-169 every production assistance reader traces all current catalogs", async () => {
  const result = await assertAssistanceCatalogTraces();
  assert.ok(result.catalogs.length > 0);
  assert.ok(result.readerRoutes.length >= 3);
});
