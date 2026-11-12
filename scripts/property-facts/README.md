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
