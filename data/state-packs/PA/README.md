# Pennsylvania release 1: owner review candidate

This is the RLT-41 statewide data candidate for [the PA spec](../../../docs/specs/state-pa.md). It contains 25 manually authored rule versions, 47 declarations, nine topic records and 67 county time-zone mappings. Drafting and checking stayed off, with no model, Gateway, Anthropic or Firecrawl calls and $0 provider spend. It adds no evaluator, application behavior, schema or dependency.

`1.json` is the strict schemaVersion 1 import envelope. `evidence.json` is a research sidecar, **not** an import file or authority projection. Every rule is AI-drafted, with null reviewer/last verification; all eight readiness entries remain pending. A file, merge, dry-run or import cannot confirm a rule. The separate independent check and explicit owner confirmation remain required.

## Evidence and limits

Research used plain HTTPS GETs of official public sources on November 26, 2026. The sidecar records each response URL, UTC check time, status, bytes, content type and raw SHA-256, including denied requests and soft errors. It joins every pack source to its successful response and excerpt hash. A 403 body, challenge page or HTML soft-404 is never cited as legal text. The official Pennsylvania public statute viewer supplied the laws when the old Legis links were denied; its published iframe document URLs are recorded. No authentication, challenge bypass, mirror, browser execution or paid retrieval was used.

Pack snapshots contain manually selected, short actual-text excerpts only. Each citation is an exact substring of its pinned excerpt; its hash is the canonical excerpt SHA-256. **That hash differs from the raw HTTP response hash.** This is not a claim of full-page ingestion, robots clearance, a successful independent check or current-law verification. No editorial cross-reference, source note, authority note, private form clause, PAR article or household data is stored. Raw research pages stay outside the repository. No sales dataset, owner records or comps were downloaded.

Source rights remain **pending owner review before import**. The `public_government` classification is not a completed legal attestation. The source permission notes retain that pending review. Actual regulatory text is distinguished from editorial material by 1 Pa. Code 3.44; its raw text hash is `162ba1dd08f4cec5fe61e29bf27bab09a4688f3e5d138a9c90b9d89122211c28`. Its express consent conflicts with the site's generic for-profit reproduction footer; the sidecar records the consent excerpt, source and hash, disclaimer hash and conflict for the owner. Government-edicts treatment supplies the statutory-text basis. No editorial/source/authority notes are quoted.

Claude settled these in review on 2026-11-26, under the owner's standing instruction to work autonomously; the owner can reverse them. This was Claude **(coordinator)**, not an owner rights attestation.

| Evidence limit | Candidate treatment |
| --- | --- |
| Act 74 was approved October 22, 2026, with a 60-day commencement, December 21. The Insurance Department's retrieved flood page did not establish a posting in accordance with 7305.1 or its date. | `PA.disclosure.flood-notice` remains unchecked with null `effectiveFrom`. A future version needs the later of December 21 and the evidenced posting date. A page timestamp, generic flood guidance, enactment or the separate form-revision provision is not posting proof. Tests of known posting dates use explicitly synthetic, non-importable evidence. Review this gap before December 21; it is not a finding that no posting exists. |
| Philadelphia's official homestead page and application returned 403; the statute permits a City-set date but does not establish that actual selection. | `PA.homestead.philadelphia` is the coordinator-approved gap task, **Ask the City of Philadelphia**, with no annual descriptor or invented effective date. This deliberately replaces the spec inventory's December reminder until official evidence is available. |
| Section 8584 establishes March 1 outside the first-class-city exception, but its historical effective date was not established by this research. | The March annual descriptor uses actual closing and the property zone, but null `effectiveFrom` permits explanation only. No eligibility, tax-year or automatic reapplication conclusion is supplied. |
| Govinfo's actual 2025 CFR publication was available; attempted 2026 URLs returned errors, which do not prove publication status or absence of later amendments. | The 2025 edition of 49 CFR 71.4/71.5 supports the geographic inference that PA lies in Eastern time. The 67 county FIPS rows use the approved IANA mapping `America/New_York`, not a quoted CFR county list or fixed offset. Edition date October 1, 2025 is not a commencement date or a current independent check. Unknown counties/zones remain unknown. |
| Effective dates are provision-specific, not dates for an entire compiled page. | Agency/regulatory and resale dates follow the approved evidence register and retrieved amendment metadata. No source-note text is reproduced. Act 52 sections 25 and 44 establish January 1, 2014 for the state tax wording, not the origin of the 1% rate. Acts 133/93 and the underlying amended Act 99 support the resale-certificate context; they do not prove every municipal requirement or grant occupancy permission. |
| Contracts and municipal coverage remain outside this shared statewide candidate. | P1 contract Steps stay undated, even if reserved day counts are supplied. Escrow and resale review remain tasks. No 10/5/7 defaults, synthetic calendar, fee, waiver, wet/dry assertion or automatic attorney-review/option window is supplied. `localTopics` retains municipal disclosure gaps. |

Only the 1% **state** transfer component is supplied, rate-only, with a separately confirmed taxable base and estimated settlement-date selector. Joint liability remains explanatory; it is not encoded as statutory 50/50 liability. Bulletin IV.C supports the separate customary estimate allocation. Local components, zero decisions, exclusions and household in-use coverage remain RLT-42/43 work. The public sales context covers Allegheny County only; it is not a complete comps or statewide availability claim.

## Owner sequence — nothing is applied by this PR

1. Review the rights note, actual evidence, provision-specific dates and gaps above. Resolve rights before ingestion/import and confirm the deployment has the already-merged RULES readers and prerequisite schema. This PR has **no new SQL or deployment-order schema step**.
2. Before importing, use the existing **Sources** form at `/admin/state-rules` to pre-register each exact new `PA.public.*` source ID and URL from `1.json`, with the reviewed publisher, rights and permission notes. Set **90 days** for law/regulation and homestead sources; the CFPB guidance and sales catalog use the existing 30-day default. Later local sources use 30 days. The import format intentionally has no `intervalDays` field. Pre-registration matters: import preserves existing IDs but otherwise inserts at the database's 30-day default. Existing registration is insert-only; if one of these IDs is already present with the wrong interval, stop for a separately reviewed owner recovery rather than inventing an update command.
3. Inspect the offline dry-run, which loads no `.env`, connects to no database and calls no provider:

   ```sh
   env -u NODE_USE_SYSTEM_CA -u NODE_ENV -u DATABASE_URL \
     AI_GATEWAY_API_KEY= ANTHROPIC_API_KEY= FIRECRAWL_API_KEY= \
     RULES_LIVE_ENABLED=false RULES_AI_INITIAL_BUDGET_USD=0 RULES_AI_MONTHLY_BUDGET_USD=0 \
     npx tsx scripts/import-state-pack.ts data/state-packs/PA/1.json
   ```

4. The owner separately uses the existing read-only `--check-db` inspection and explicit `--apply --imported-by <account-id>` import with their explicit target, after rights/schema review. This task has not run either against a shared database. Do not run migrations, register sources or import automatically on deployment.
5. The owner independently checks exact candidate/evidence hashes under the existing approved checking/privacy/budget path, then explicitly confirms each eligible version. Checking remained off here; no passing result is manufactured for real rows. Source gaps and missing effective dates must be resolved before operative guidance. Re-review the Act 74 posting date before December 21. Keep all readiness entries pending until their separate evidence gates are met; PA readiness cannot open public signup or bypass other states or LAUNCH.

Normal source rechecks use the existing single scheduler. This candidate adds no cron, provider, budget, account, key, purchase or deployment.
