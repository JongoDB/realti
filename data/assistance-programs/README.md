# Reviewed assistance references

These are public references, not an eligibility engine. The reader accepts only the strict catalog fields, a current CORE state/county and RULES source-check metadata. It takes no applicant attributes, financial inputs or program interests. Program order comes from the file and never from a viewer's finances. A missing catalog supplies a gap, without inventing an agency URL.

PA release 1 transcribes the July 2026 PHFA Appendix A, effective for reservations on or after July 1, 2026. All 67 county rows and 201 currency figures were independently compared with two PDF extractors; county names/FIPS were checked against the repository's reviewed Census crosswalk (`scripts/property-facts/radon-county-mapping.json`). The two published income columns are shown together. The displayed county limit is a reference, not an acquisition-cost or property-unit calculation. Both differing duplex footnotes remain explicit and require lender review. The linked Keystone Home criteria explain acquisition cost and the separately published targeted-area exceptions; the reader infers neither a tract nor a personal income band.

Sources collected by direct HTTPS GET on November 26, 2026 all returned 200:

- [Keystone Home](https://www.phfa.org/programs/purchase/khl.aspx)
- [Keystone Advantage](https://www.phfa.org/programs/assistance/keystone-advantage.aspx)
- [K-FIT](https://www.phfa.org/programs/assistance/kfit.aspx)
- [Assistance index](https://www.phfa.org/programs/assistance/)
- [Purchase overview](https://www.phfa.org/programs/purchase/)
- [Participating lenders](https://www.phfa.org/homebuyers/participatinglenders.aspx)
- [Appendix A primary](https://www.phfa.org/forms/sellersguide/appendices/a.pdf)
- [Appendix A pm copy](https://pm.phfa.org/forms/sellersguide/appendices/a.pdf)

Both PDF byte receipts have SHA-256 `2bb9fbeb0abd20ee4451464054374421c18f0a05e604ddb30bb717471764f867`. These are **byte hashes**, not RULES normalized-text snapshot hashes. PDFs and full HTML are not committed. Collection receipts and the independent comparison live in this PR's evidence folder. MD and NC are link-only references from the spec's November 12 research; this change fetched no additional agency sites.

Every initial PHFA `reviewedSnapshotHash` is null and its registration rights are `unknown`. This means **Automated source checks disabled**, without suppressing the transcribed numbers. A registered pending source gets no due/overdue obligation, including July 1, and no ingestion attempt, failure, reservation, retry or attention state. No full-text retention permission is claimed. Rights and source identity are immutable in RULES: later approval creates a **new approved source identity**, even when its URL is unchanged. After its first approved ingestion, a catalog PR pins that identity and the reviewed normalized snapshot hash. It never substitutes a byte receipt. The owner still decides whether PHFA full text may be retained.

Registration setup is separate from user reads. Preview without a database connection:

```sh
node --conditions=react-server --import tsx scripts/register-assistance-sources.ts --state PA
```

Only the owner applies the reviewed pending registrations to the shared database, with an explicit `DATABASE_URL` and the same command plus `--apply`. This is source metadata setup, not a migration; it writes no snapshots, observations or jobs and opens no provider connection. Matching existing registrations are retained unchanged; conflicting metadata stops setup atomically. Applying it does not authorize ingestion. This session exercised application only in local fixtures.

The human-review deadline is the next July 1, stored as `checkDueAt`. A successful unchanged automated observation advances RULES check timing, never the catalog's checked/effective dates or human-review deadline. Disabled or overdue automation alone does not hide numbers. An unreviewed normalized-hash change, conflicting mirror hashes, a failed attempted source check or a missed human review suppresses affected numbers/criteria, while retaining names, links and original dates. RULES owner health derives **Needs review** from the same ledger and reviewed baseline; there is no new health enum or review system. Checks never approve a catalog.

Publishing a file does not set RULES assistance readiness, confirm a rule, open a state or complete a household Step. The owner records actual readiness review through the existing reviewed pack process, linking the catalog release. No new readiness writer, funding allowance, scheduler, eligibility questionnaire, analytics or browser persistence is added.

Catalog source identities and canonical URLs are excluded from RULES AI drafting and checking, including approved aliases of the same URL. Approval to retain a snapshot does not authorize AI use of public eligibility criteria. Human source viewing and catalog review remain available.

Catalog storage keeps source metadata once in `sourceDefinitions`; program and county citations carry only `sourceId` and their exact `locator`. The strict reader resolves an expanded view, validates even unused definitions and rejects unresolved IDs or metadata overrides. The 67 county rows and their source hashes remain unchanged from the reviewed release. K-DATE links to the program URL listed by the official assistance index, verified again on November 26.

If catalog files are missing, unreadable or invalid, public reference views show one gap without an automation status. RULES AI fails closed until the complete catalog inventory is readable; an empty exclusion list is never treated as permission. Production build checks require the catalogs in every consuming route trace.
