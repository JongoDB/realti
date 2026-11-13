# Radon preparation (RLT-50a)

This preparation is local and offline. It does not read a database, call a service, or run during a home request. The application bundles only `data/property-facts/radon.json` on the server and projects the selected county row into the existing property-facts panel.

Download the two public federal inputs to the ignored `.property-facts-raw/` directory:

- EPA: https://www.epa.gov/system/files/other-files/2024-06/radon-zones-202406.json → `radon-zones-202406.json`
- Census: https://www2.census.gov/geo/docs/reference/codes2020/national_county2020.txt → `national_county2020.txt`

The EPA source is the 1993 model in a June 2024 JSON artifact. The input files and terms were checked on 2026-11-12. EPA's geospatial-data disclaimer places EPA-produced geospatial data in the public domain unless otherwise specified: https://www.epa.gov/web-policies-and-procedures/epa-disclaimers. Census county codes are public federal data. Retain attribution and the testing caveat; no endorsement is implied.

`radon-county-mapping.json` is the explicit, reviewable crosswalk, including both EPA name fields to distinguish Virginia counties from identically named independent cities. Most pairs have exactly matching EPA county labels and Census county names. The reviewed spelling/label pairs are District of Columbia; La Salle → LaSalle Parish, LA; Dona Ana → Doña Ana County, NM; Virginia independent-city labels → Census `city` names; and the explicitly reviewed, boundary-preserving renames Wade Hampton → Kusilvak Census Area (`02158`) and Shannon → Oglala Lakota County (`46102`), checked against the linked Census county codes. No fuzzy matching or successor-county assignment occurs in preparation or at runtime.

The 2026-11-12 reduction includes 3,128 county rows and omits 16 historical geographies listed in the crosswalk. The eight old Connecticut counties do not map to the nine current planning regions. Alaska's pre-split Valdez-Cordova does not map to Chugach or Copper River, and Skagway-Hoonah-Angoon does not map to successor Skagway. Other obsolete or renamed geographies stay gaps pending an explicitly reviewed mapping; they never inherit a guessed zone. The raw EPA input has 3,144 county entries plus 52 summary rows.

After reviewing the crosswalk against the input files, run from the repository root, supplying the actual UTC input-download time:

```sh
npx tsx scripts/property-facts/prepare-radon.ts \
  --input .property-facts-raw/radon-zones-202406.json \
  --counties .property-facts-raw/national_county2020.txt \
  --fetched-at '<YYYY-MM-DDTHH:mm:ss.sssZ>' \
  --mapping-commit '<reviewed 40-character commit SHA>'
```

The script validates all headers, zones, unique keys and reviewed mappings, writes the reduced file and its small `radon.manifest.json` catalog metadata only after validation, and deletes both raw inputs after success. On failure, correct the issue and rerun; remove abandoned raw downloads. The manifest records exact input-file SHA-256 hashes, an immutable reviewed-commit URL for the mapping, the reduced-rows hash, source/model periods, geography/schema versions, units, terms, tool version and fetch/verification time. The output must remain at most 256 KiB. Neither raw files nor the crosswalk enter Neon or the browser.

Check EPA annually or when a revision is announced. Revisions use an ordinary reviewed PR and owner deployment. The owner action for RLT-50a is to review the reduced radon data/crosswalk. No schema step, account, subscription, or spend is required.

## Wildfire preparation (RLT-109 / RLT-50b)

`prepare-wildfire.ts` is an offline owner-run reducer. It reads two files already downloaded and extracted by the owner; it never downloads, reads a database, or runs in tests/builds/home requests. Tests call the reducer with small recorded fixtures. Only the reduced bundle ships server-side; the browser receives the selected county fact through the existing adapter/panel.

Download [USFS RDS-2024-0030 Supplements](https://www.fs.usda.gov/rds/archive/products/RDS-2024-0030/RDS-2024-0030_Supplements.zip) locally, with one download in flight. For retries wait at least one second, use a 10-minute streamed-file deadline, allow one transient transport/502/503/504 retry, and stop on 429 or changed schemas. Extract just these files into ignored `.property-facts-raw/` (flattening their directory paths), then remove the archive:

- `Supplements/Summaries/CSV/2026/WRC_V2_County_Summary_2026.csv`
- `Supplements/Summaries/CSV/WRC_V2_SummaryTableFieldDescriptions.csv`

The 2026-11-12 local check matched the archive's published SHA-256 `e0410bd525dc73ccda984634cb230fe3c88a6fef57d01993c2288497e96e45c6`. The [USFS archive catalog](https://www.fs.usda.gov/rds/archive/catalog/RDS-2024-0030) permits these federally funded data to be used without additional permission or fees. Retain the citation and DOI in the manifest. These modeled data carry error and uncertainty, have no warranty of accuracy/reliability/completeness, and do not replace locally calibrated assessments. [Methods and metadata](https://www.fs.usda.gov/rds/archive/products/RDS-2024-0030/_metadata_RDS-2024-0030.html) describe the buffered county Direct, Indirect and Wildfire Transmission zones, excluding Minimal Exposure and unmapped pixels. This mean is not a home probability.

```sh
npx tsx scripts/property-facts/prepare-wildfire.ts \
  --input .property-facts-raw/WRC_V2_County_Summary_2026.csv \
  --fields .property-facts-raw/WRC_V2_SummaryTableFieldDescriptions.csv \
  --fetched-at '<YYYY-MM-DDTHH:mm:ss.sssZ>'
```

Supply the actual UTC download time. The primary CSV is decoded as Latin-1, including Doña Ana; the field-description CSV has a UTF-8 BOM. The reducer validates the exact county headers, description header, GEOID meaning and BP_MEAN fraction units/definition. It left-pads county FIPS, rejects normalized duplicates, malformed/truncated records and nonfinite/out-of-range/underflowing probabilities, and retains only `{countyFips,meanAnnualBurnProbability}`. Blank/whitespace probabilities remain null. No rank, RPS, housing or people metrics survive. Unknown current county IDs remain gaps; no predecessor/successor or nearest-county mapping is performed.

The committed reduction has 3,144 rows (all source counties), with DC `11001` as its sole null probability. The panel shows **As of 2020–2022** for the modeled landscape; the 2026-06-15 summary publication date stays in the note. The published 2024, 2025 and 2026 county files contain no numeric zeros; the smallest positive probability in each is `0.000000627` in Van Wert County, OH (`39161`). Under the review decision on 2026-11-12, the test fixture includes a clearly labeled synthetic zero row. It is never used to prepare the production bundle. Existing significant-digit percent formatting preserves tiny positive values: `0.000000627` becomes `0.0000627%`, while numeric zero becomes `0%`.

The reducer writes `data/property-facts/wildfire.json` (at most 1 MiB) and `wildfire.manifest.json`, then deletes the two raw inputs on success. Failed validation preserves inputs and existing outputs; delete abandoned downloads. Manifests follow the radon pattern: publisher, exact input URLs/filenames/byte hashes, model period 2020–2022, summary release 2026-06-15, fetch/verification times, fraction units, geography/schema versions, full citation/terms, tool version and reduced-rows SHA-256. Notes record the zero-fixture exception and model limitations. Inputs refer only to the public USFS archive, with extracted-member names and hashes; there is no repository-file reference requiring a tag.

Check quarterly or on a new USFS release. Re-verification changes the dataset cache version even if values do not change. Overdue checks appear on both values and gaps. Revisions use an ordinary reviewed PR and owner deployment. Owner action: review the reducer, reduced USFS data and coverage. No schema/migration, database import, paid hosting, account or BTS pipeline.
