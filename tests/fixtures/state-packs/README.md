# Fixture-only state packs

Every pack here has `fixtureOnly: true`, unverified AI-drafted rules, and eight pending readiness entries. None is guidance, an import candidate, or evidence of state readiness. `assertImportablePack` rejects both the fixture flag and synthetic evidence; the future importer must use that boundary. Application modules never import this tree.

TX, CA and MD contain only the short public-government excerpts required by their examples. Each snapshot records its source URL (on the enclosing source), retrieval timestamp, exact extracted text, and SHA-256 hash. PDF text was selected from `pdftotext -layout` output; HTML text was extracted from the public page. Quote matching preserves the selected excerpt's whitespace. Retrieval does not establish a legal effective date, a successful independent check, or owner confirmation. No members-only form text is included.

The MD public excerpts have unknown source effective dates, so direct descriptor/tax tests exercise arithmetic while proposal selection blocks operative publication. TX's form-page excerpt separately establishes the 2026-07-01 form effective date. The statutory MD example reduces the rate and changes liability together; its baseline customary split has a separate explicitly synthetic allocation citation. Both MD statute rules use law authority; unknown effective dates still block operative proposals.

Synthetic material is explicitly labeled through its source:

- CA's dry-funding label demonstrates the schema and makes no universal CA classification claim.
- County time-zone rows are controlled test data; no reviewed production county table is supplied.
- The narrow TX calendar exercises the §5A legal-holiday selection and a controlled November 11 closure. Its selection is cited to the public form; its dates are synthetic. The official statute URL returned a client-rendered shell rather than retrievable statute text. It is not a complete Texas holiday calendar.
- PA, AL and MS rules, all other calendars, allocation assumptions and synthetic tax examples demonstrate shapes and arithmetic only. They are not reviewed state guides.

`PA/1.json` declares inspection, mortgage commitment and appraisal days entirely in data. `builders.ts` supplies small isolated test inputs for mutation/boundary tests; it is not a pack loader or a production registry. Offline tests never fetch the source URLs. Source retrieval was a one-time implementation step; there is no retrieval/generation/import script in the repository.

PA disclosure-regime examples are mutually exclusive, gated on the declared `terms.disclosureRegime` enum; they never emit all three regimes for one confirmed input. Generic conflicting fact-effect detection is not implemented: the spec defines conflict handling for rule identity, tax exemptions and tax combinations, but does not prescribe fact-effect conflict semantics.
