# Property facts

| | |
| --- | --- |
| **Status** | Proposed; owner approval required before product code. |
| **Spec path** | `docs/specs/property-facts.md` |
| **Tracking** | RLT-9, P1 PROP; outcomes RLT-50–RLT-54 |
| **Depends on** | [Product vision](product-vision.md), especially Principles 8, 10, 11, 12; RLT-35 in `docs/specs/deal-model.md` for address-key-aware Census jurisdictions; the coordinate extension is specified below. `docs/specs/state-rules.md` supplies the state-pack boundary, not a runtime requirement. |
| **Scope** | Hazard, water, internet/cell, parcel/assessor/tax, district and official school links, optional PA enrichment. Sale history/comps and commute belong to later work. |

## Problem and decisions

The current Facts card (`lib/homes/detail-view.ts`) omits unknown listing/user fields. Enrichment needs separate provenance and explicit gaps without overwriting those values.

- Add **Property facts** beside the existing Facts card. Every expected fact has its source, area, data vintage and retrieval date; missing values say **Not on file** and who to ask.
- Prefer live free services; load only small reduced county datasets and requested FCC tract summaries. No national archives, parcel database, Fabric or raw provider responses in Neon.
- National adapters work across 50 states/DC, with source coverage gaps explicit. PA adapters only add facts; removing every state adapter leaves the feature working.
- No AI. Estimates say **Modeled** or **Likely**. Facts never feed fit, sorting, school/neighborhood rankings or recommendations.
- **NRI uses building loss, not its composite score.** The composite includes social vulnerability/community resilience, contrary to Principle 10. Keep only building-loss data by tract, excluding composite scores and demographic inputs. See [FEMA methodology](https://www.fema.gov/sites/default/files/documents/fema_national-risk-index_technical-documentation.pdf). RLT-50's acceptance wording needs the owner clarification below.

## Panel behavior

On `/s/[searchId]/homes/[homeId]`, place Property facts after Facts and before Conversation in the existing content column, in this order:

| Group | Required rows | Missing-data follow-up |
| --- | --- | --- |
| Hazards | Flood zone; Special Flood Hazard Area; FEMA NRI building loss in this tract; Wildfire in this county; Radon zone in this county; Transportation noise in this county | Flood/NRI/wildfire: ask your insurance agent; radon: ask your inspector; noise: visit at different times and ask your agent. |
| Water and connections | Water supply; Internet in this area; Cell coverage in this area | Water: ask the water utility or seller; internet/cell: confirm service with the provider. |
| Parcel and costs | Parcel ID; Recorded parcel area; Recorded building area; Year built; Assessor value and value type; Annual property tax and tax year | Ask your county assessor or tax collector. No key: also “Ask the Realti owner about parcel-data access.” |
| Schools | Unified district, or elementary and secondary districts; Official state report card | Ask the school district to confirm assignment and attendance boundaries. |

Retain CORE's jurisdiction section, moving its district rows into Schools rather than duplicating them. Districts retain Census provenance. A district is not a guarantee of enrollment, school assignment or attendance boundaries.

PA registration adds **Mine subsidence**; Philadelphia registration adds **OPA assessment**, **L&I permits**, **L&I violations**. Applicable-but-disabled adapters show Not on file; outside their coverage these rows do not apply. MD SDAT/iMAP, NC OneMap and MD attendance zones are future adapters. A state pack is never required for national rows.

Each fact, provider offer and L&I entry shows `Source: <linked publisher>`, `As of <source period>` and `Checked <retrieved date>`. Preserve year/month/day precision. Unknown source dates say **As-of date: Not on file**; Checked is never substituted for vintage. Missing values retain the intended source link, last attempt date if any and follow-up.

| State | Display |
| --- | --- |
| Initial lookup | **Not on file · Checking public records…** plus follow-up; no page-wide spinner. |
| Failure | **Not on file · Source unavailable. <follow-up>** |
| No match | **Not on file · No matching record returned. <follow-up>**, except explicit water/L&I rules below. |
| Failed refresh of same address | Keep previous success and original dates; **Update unavailable; showing previously checked data**. |
| Past refresh interval | **Update due**; refresh on the loading path below. |

Use accessible definition lists/links, words with colors, and wrapping on phones. Copy belongs in `lib/copy/property-facts.ts`. Existing `requireMember` home readers, including family, see the panel; deal-only participants gain no access. Enrichment changes no listing/user field, edit form, brief score, tax input or household-confirmed well/septic fact.

## One address context and one loading path

Reuse RLT-35's normalized four-component address tuple, SHA-256 key, resolver, claims and stale-reader checks. Consume only its validated jurisdiction DTO: resolved state, county FIPS, subdivision/place classifications, unified or split district IDs/names, tract GEOID, benchmark/vintage, resolution time. Never derive state from postal text, geocode with Regrid/Esri, or resolve jurisdiction with another provider.

RLT-35's fetched draft at `4a595ae` retains no point and awaits its post-commit lookup. **Required coordination before implementation:** retain `addressMatches[0].coordinates.x/y` from that same unique Census response as nullable `homes.jurisdiction_longitude`/`jurisdiction_latitude` (finite WGS84, paired nullability, longitude −180…180, latitude −90…90), protected by the same address key/attempt. Adopt the task's `after()` orchestration for both jurisdictions and facts. RLT-54 owns this small extension if RLT-35 has already merged; otherwise RLT-35 supplies it. This spec does not silently claim its current draft already does either. Existing jurisdiction-only rows lacking a point are repaired once through the same bounded Census helper. Do not refresh a resolved jurisdiction on every facts TTL expiry. Missing point disables only point adapters; area-keyed adapters still run.

The Census point may be street-interpolated, not surveyed. Point facts say **Address location from US Census Geocoder; confirm with the source.** Coordinates stay server-side; vendor centroids never replace them.

After successful add/address-edit/import commit, register `after(() => ensureHomeFacts(actor, searchId, homeId, deps))`. Rejected/duplicate writes schedule nothing. The helper rechecks membership/home scope, ensures current Census context, then claims due adapters. Authorized detail rendering schedules the same helper to repair legacy/missed work. Lists never do. Imports process serially within the budget, leaving unfinished homes for detail repair; no transaction spans HTTP.

Installed Next 16.4 guides read after `npm ci`: `01-app/03-api-reference/04-functions/{after,fetch}.md` and `01-app/01-getting-started/15-route-handlers.md` under `node_modules/next/dist/docs/`. `after()` runs even after redirect/error, shares route duration and is not durable. In Server Components read session/request APIs before the callback. Preserve the dynamic authenticated detail page; outbound requests use `cache: 'no-store'`, with persisted facts as cache.

Helper budget: **25 seconds including Census**, at most two concurrent HTTP requests, final second reserved for persistence. Unstarted sources stay due. Each source has a **30-second lease/random attempt ID**. Writes recheck current membership/home scope and compare attempt, raw address tuple, Census key and relevant geography IDs; discard late results. Expired leases are reclaimable. Mask old-address facts immediately, including old-production edits. Dataset/schema/context changes invalidate only affected facts.

Rows scheduled by this render count as Checking, including while Census resolves before source claims exist. An authenticated read-only server action polls persisted DTOs after 3, 6, 10 and 20 seconds; it schedules no work. Stop when all scheduled rows are terminal or on unmount; at 20 seconds unresolved rows say Not on file with **Check again** (page refresh). No endless polling, cron or hosted queue. A home request never downloads archives.

## Source contracts

Endpoints, metadata and public response shapes checked **2026-11-12**. Requests below are server-only. ArcGIS query shorthand **point query** means `GET <layer>/query` with `f=json`, `where=1=1`, `geometry=<lon>,<lat>`, `geometryType=esriGeometryPoint`, `inSR=4326`, `spatialRel=esriSpatialRelIntersects`, explicit `outFields`, `returnGeometry=false`, `resultRecordCount=100`. An ArcGIS error envelope is a failure even with HTTP 200. Transfer-limit flags, malformed/missing fields and ambiguous matches never become a negative finding. Unknown fields are discarded at the parser boundary.

### National live sources

| Fact / exact request | Fields retained and interpretation | Refresh / as-of |
| --- | --- | --- |
| **Flood**: [FEMA NFHL MapServer layer **28**, Flood Hazard Zones](https://hazards.fema.gov/arcgis/rest/services/public/NFHL/MapServer/28), point query | `FLD_ZONE`, `SFHA_TF`, `ZONE_SUBTY`, `DFIRM_ID`, `VERSION_ID`, `SOURCE_CIT`. Display zone and T/F as Yes/No; unknown codes stay unknown. Multiple different intersecting zones are “Boundary overlap: confirm with FEMA,” listing each distinct zone/flag pair, not the safest result. An empty query is Not on file, never Zone X. X is not a guarantee of no flooding. | 30 days. Layer 28 has no effective-date field: source vintage is Not on file, Checked is retrieval time; keep version/citation identifiers for traceability. Do not invent `EFF_DATE` on this layer. |
| **NRI building loss**: [FEMA-owned tract layer 0, `NRI_CensusTracts_Prod`](https://services.arcgis.com/XG15cJAlne2vxtgt/arcgis/rest/services/National_Risk_Index_Census_Tracts/FeatureServer/0), `/query?f=json&where=TRACTFIPS='<11-digit Census tract>'&outFields=TRACTFIPS,NRI_VER,EAL_VALB&returnGeometry=false` | Exactly `TRACTFIPS`, `NRI_VER`, `EAL_VALB`; unique exact GEOID match only. “Modeled annual building loss in this tract: $…”, whole USD, not the home's loss or insurance premium. Reject negative/sentinel/nonfinite values; known zero remains zero. No composite risk or total loss including people. | 90 days. `NRI_VER` is the source period (observed `December 2025`), retrieval is separate. No closest-tract or county fallback. |
| **Water**: [EPA Community Water System service, `Water_System_Boundaries/FeatureServer/0`](https://services.arcgis.com/cJ9YHowT8TU7DUyn/arcgis/rest/services/Water_System_Boundaries/FeatureServer/0), point query | `PWSID`, `PWS_Name`, `Data_Provider_Type`, `Model_Method`, `Original_Data_Created_Date`. One or more boundaries → “Likely public water,” list distinct systems. Successful complete empty response → “Likely private well.” This is an inference from the CWS layer; do not use non-community-system boundaries, treat a failure as outside, or infer sewer/septic. | 90 days. Published CWS version 2.1 (2025-11-18); EPA's 3.0 (2026-03-17) added non-community systems without changing CWS boundaries. Store dataset release plus boundary creation dates where supplied, not a claimed verification date. |

The [EPA overview](https://www.epa.gov/ground-water-and-drinking-water/public-water-system-service-areas) explains gaps and modeled boundaries. Both water outcomes always add: **“Estimated from mapped service areas. Boundaries may be modeled or incomplete; an unmapped public system may serve this home. Confirm with the utility or seller.”** An HTTP success truncated at 100 results is unavailable, not outside all boundaries. Store no water-system population, demographics, service-connection counts or water-quality conclusions.

Observed public check: Philadelphia City Hall area, −75.1636/39.9526, returned NFHL `X`/`F`; querying Census tract `42101000500` returned NRI `December 2025` and numeric `EAL_VALB`. These observations establish response shape, not permanent live expectations. No private home or paid service was queried.

### Small national datasets

Preparation scripts live in `scripts/property-facts/`. Raw downloads stay in an ignored local directory and are deleted after preparation; never Git, Neon, deployment bundles or request handling. Checked-in reduced JSON ships server-side; only selected facts reach the browser. Manifests retain input URLs/filenames, release period, fetched/verified dates, SHA-256, units, geography/output schema versions, attribution/terms and tool versions. Changed headers/units, duplicate keys or incompatible geographies fail validation. CI uses tiny fixtures, no downloads.

| Fact / source request | Retained output and area | Refresh / source date / storage |
| --- | --- | --- |
| **Radon**: [EPA JSON text table](https://www.epa.gov/system/files/other-files/2024-06/radon-zones-202406.json), linked from [EPA radon zones](https://www.epa.gov/radon/epa-map-radon-zones-0) | Input `data[]` has `County,State`, `COUNTY LABEL`, `STATE`, `Region`, `Zone`; discard header/summary rows and keep only zones 1/2/3. Prepare an explicitly reviewed county-name-to-FIPS map using Census county identifiers; no runtime fuzzy names or automatic successor-county guesses. Output `{countyFips, zone}` only. Unmatched or changed counties stay missing. “Modeled radon potential: Zone N in <county>.” | Check annually and on EPA revision; model **1993**, JSON artifact **2024-06**, verification date separate. `data/property-facts/radon.json`, maximum 256 KiB. Always “EPA recommends testing every home for radon, in every zone.” No parcel radon concentration inferred. |
| **Wildfire**: [USFS RDS-2024-0030 supplements ZIP](https://www.fs.usda.gov/rds/archive/products/RDS-2024-0030/RDS-2024-0030_Supplements.zip), `Supplements/Summaries/CSV/2026/WRC_V2_County_Summary_2026.csv`, definitions in `WRC_V2_SummaryTableFieldDescriptions.csv` | Read `GEOID` (left-pad to five digits), `BP_MEAN`, `RPS_MEAN`; keep `{countyFips, meanAnnualBurnProbability, meanRiskToPotentialStructures}`. No housing/population/exposure counts or risk ranks. These are means over USFS buffered county risk-reduction zones (direct/indirect/transmission), excluding minimal-exposure/unmapped pixels, not the entire county or home. Display BP as modeled annual percent and RPS as a relative physical-risk index, not dollars/probability. | Check quarterly, replace only for a new release. **2026 county summaries, published 2026-06-15**, with underlying landscape conditions **2020–2022** shown in detail. `data/property-facts/wildfire.json`, ≤1 MiB. [Archive metadata](https://www.fs.usda.gov/rds/archive/products/RDS-2024-0030/_metadata_RDS-2024-0030.html) defines geography/methods. |
| **Noise**: [BTS downloads](https://www.bts.gov/geospatial/national-transportation-noise-map), `CONUS_rail_road_and_aviation_noise_2022.zip`, `Alaska_rail_road_and_aviation_noise_2022.zip`, `Hawaii_road_and_aviation_noise_2022.zip` (all under `https://www.bts.gov/bts-net-storage/`) | Prepare county summaries from the native numeric combined raster/geodatabase grid and Census county polygons, using its published dB(A) LAeq,24 units, not RGB map tiles. For each county, sum intersection area of valid native cells into `[45,50)`, `[50,55)`, `[55,60)`, `[60,65)`, `[65,70)`, `[70,+∞)` bands. Keep `{countyFips, areaKm2ByBand}` only. Display “Modeled transportation noise in <county>,” with km² by band. No population weighting, affected people count, parcel sample, or arithmetic average of decibels. | Check annually; data **aviation/rail 2022, road 2023**, published map **2026**. `data/property-facts/noise.json`, ≤1 MiB. [BTS Version 3 methods](https://rosap.ntl.bts.gov/view/dot/90910/dot_90910_DS1.pdf). Native data omit levels below 45 dB(A); NoData is not silence/zero, nor a denominator for a “quiet area” percentage. |

Use the release's linked URLs including Alaska/Hawaii. Geometry/key sources: [TIGER2025 counties](https://www2.census.gov/geo/tiger/TIGER2025/COUNTY/tl_2025_us_county.zip), [tracts by state](https://www2.census.gov/geo/tiger/TIGER2025/TRACT/) (`tl_2025_<stateFips>_tract.zip`), and [Census county code table](https://www2.census.gov/geo/docs/reference/codes2020/national_county2020.txt) for reviewed radon name mappings. Retain only GEOIDs/names/geometries transiently, no Census demographic tables. Record county gaps explicitly; never guess across county vintages. Polygons aggregate source data; they do not resolve home jurisdictions. Overdue checks show **Source check overdue**. Reduced-file updates require a PR and owner deployment; no schedule here.

BTS exposes cached map tiles rather than a supported numeric point query. Offline processing avoids paid hosting. Always display **A county model for regional trends. It does not evaluate noise at this home or at a particular time. Visit at different times.**

### FCC internet and cell: bulk, by tract

The supplied PDF URL returned 403; the official [reference index](https://help.bdc.fcc.gov/hc/en-us/articles/6789299021723-Key-Reference-Documents) links the [API spec](https://us-fcc.app.box.com/v/bdc-public-data-api-spec) (v1.7, 2026-06-08) and [download schema](https://us-fcc.app.box.com/v/bdc-data-downloads-output), both downloaded/read. These specify bulk files, not fixed-service lookups by home/hex.

An owner-run preparation command uses the free FCC account/token, **never household request handling**:

1. `GET https://bdc.fcc.gov/api/public/map/listAsOfDates`, headers `username`, `hash_value`; choose the latest `availability` date.
2. `GET /api/public/map/downloads/listAvailabilityData/{as_of_date}?category=State&subcategory=Location%20Coverage&technology_type=Fixed%20Broadband`; select files by state FIPS for requested Census tracts. Use `GET /api/public/map/downloads/downloadFile/availability/{file_id}` for CSV downloads. Keep returned file ID/name and revision in the manifest. Do not hard-code an example file ID.
3. Stream the public fixed-availability CSV. Project only `block_geoid`, `provider_id`, `brand_name`, `technology`, `max_advertised_download_speed`, `max_advertised_upload_speed`, `business_residential_code`. Validate a 15-digit block; its first 11 digits join the existing Census tract. Include `R`/`X`, exclude business-only `B`. Group by tract/provider/brand/technology and retain distinct **paired** down/up speed offers. Never independently maximize upload/download into a fictitious offer. Known technology codes include 10 copper, 40 cable, 50 fiber, 60/61 satellite and 70/71/72 fixed wireless; preserve unknown numeric codes as “Other (code N)”.
4. For cell broadband, list `category=Provider&subcategory=Raw%20Coverage&technology_type=Mobile%20Broadband`; download GIS via `/downloadFile/availability/{file_id}/{file_type}` (1 shapefile, 2 GeoPackage). Intersect polygons with the Census tract, not the home point. Retain only `providerid,brandname,technology,mindown,minup,environmnt` for nonzero-area intersections: technology 300/400/500 = 3G/LTE/5G; environment 0 = outdoor stationary, 1 = outdoor stationary and in-vehicle. Keep paired minimum modeled Mbps; discard signal-strength/FRN/geometry. This describes mobile broadband, not voice service or subscriber/challenge data.
5. Output `{tractGeoid, fixed:[{providerId, brandName, technology, speedPairsMbps}], mobile:[{providerId, brandName, technology, minDownloadMbps, minUploadMbps, environment}]}` plus common manifest. Discard `location_id`, FRN, coordinates, Fabric attributes, block IDs after grouping, geometry after intersection, and every unlisted field. No Fabric download/license or address join. Public availability CSVs have their own block identifiers; they do not require licensing Fabric to aggregate by tract.

**Area = Census tract**, not home; a provider may cover only part. Say **Providers report these offers in this area (Census tract). They may not serve this home. Confirm availability and speeds with the provider.** Cell adds **Modeled outdoor coverage in part of this tract; indoor service may differ.** Never “at this address”/“available to you.” Empty, incomplete or unprepared datasets are Not on file, not no service.

Store only requested tract summaries in `property_fact_area_data`: ≤32 KiB/tract, **16 MiB total**, one active release/tract. Import atomically under a lock; evict least-recently-used unreferenced tracts before the cap. Reject oversized summaries rather than truncate providers. No national FCC import/blob bucket. The reduced-data import is dry-run by default, owner-OK-only to apply, with validated manifest/keys and no user/home IDs. Home requests never download FCC data.

Operator checks **monthly**, including filing revisions; rebuild affected tracts only for new file revisions. As-of = filing/revision dates, not import. Home rereads due after 30 days/new import. Without token/account/dataset: **Not on file · Ask the Realti owner about FCC area data; confirm service with the provider.** Other facts load. No account created here.

### Parcel, assessment and taxes

[Regrid Standard](https://support.regrid.com/docs/schema-overview) includes the required fields. When separately activated, use [`GET https://app.regrid.com/api/v2/parcels/point`](https://support.regrid.com/docs/search-parcels) with `lat,lon,radius=0,limit=2,return_count=true,return_stacked=true,token`; disable matched-building/address/enhanced-ownership/zoning add-ons. No address geocoding, radius fallback, tiles or ownership search.

Parse `parcels.features[].properties`; retain `ll_uuid` and these `fields` only:

`parcelnumb`, `account_number`, `recrdareano`, `gisacre`, `yearbuilt`, `parval`, `parvaltype`, `landval`, `improvval`, `taxamt`, `taxyear`, `ll_last_refresh`.

Exactly one containing parcel is required, including the returned count. Check situs `address,sunit,scity,state2,szip5` transiently against the saved street/unit; discard afterward. Normalize by trim, uppercase, collapsed whitespace only; split trailing `APT`, `UNIT` or `#` plus unit explicitly, without fuzzy street/address substitution. Missing/mismatched situs or ambiguous condo/stacked parcels are Not on file. Geometry is transient match evidence, never stored. An interpolated Census point may therefore yield a gap rather than a guessed parcel.

`gisacre` is GIS-derived parcel acres; `recrdareano` recorded building square feet. Label `parval` by `parvaltype`, not automatically market value; retain land/improvement values. Convert finite nonnegative USD to integer cents, null distinct from zero. `taxamt` is the recorded bill for `taxyear`, not a future bill. Source vintage is `ll_last_refresh` (county refresh), tax period is `taxyear`; Checked is retrieval. Unknown fields/dates remain independently missing. Refresh **30 days**.

No key, activation, budget or current license means zero calls and Not on file with the assessor/owner follow-up. National parcel facts require no state adapter; disabling them never blocks other sources.

### Optional PA adapters

Registration data supplies state/county/place GEOIDs, adapter ID, keys and sources. `lib/property-facts/adapters/pa/` implements mechanics behind the national interface. No executable pack content or PA branches in the panel; no RULES/AI key dependency. Future SDAT/iMAP/NC OneMap use this contract. Enrichment never rewrites jurisdictions.

**Philadelphia OPA / L&I.** Register separate `pa.opa`, `pa.permits`, `pa.violations` sources so their TTLs/timeouts are independent. Apply only to resolved PA county `42101`. Use the [Carto SQL endpoint](https://phl.carto.com/api/v2/sql) with a fixed server-built `q`, JSON output; these tables/fields were inspected with public `SELECT … LIMIT 0` metadata queries:

- OPA: `SELECT parcel_number, location, unit, zip_code, assessment_date, market_value, market_value_date, taxable_land, taxable_building, total_area, total_livable_area, year_built FROM opa_properties_public WHERE location='<normalized street>' AND zip_code='<ZIP5>' AND COALESCE(unit,'')='<unit or empty>' LIMIT 2`. Use the same conservative street/unit normalization as Regrid and SQL-escape string literals; no fuzzy/nearest-address fallback. OPA geometry is a **point**, so containment against Census coordinates is invalid. A public City Hall query confirmed `location='1400 JOHN F KENNEDY BLVD'`, ZIP `19107`, account `782273400`. Require one exact match; discard situs after verification. Keep the listed dates/numeric fields and account (string, leading zeros retained), USD cents/square feet. OPA works with Regrid off. Use assessment/value dates, unknown if absent. Nightly upstream, **7-day** Realti refresh. No calculated tax or exemption/delinquency inference.
- Permits: `SELECT permitnumber, permittype, permit_type_name, permitissuedate, status, moddttm FROM li_permits WHERE opa_account_num='<validated OPA account>' ORDER BY permitissuedate DESC NULLS LAST, permitnumber ASC LIMIT 21`.
- Violations: `SELECT casenumber, violationtype, violationdate, status, casestatus, caseresolutiondate, apfailkey FROM li_violations WHERE opa_account_num='<validated OPA account>' ORDER BY violationdate DESC NULLS LAST, apfailkey DESC LIMIT 21`.

L&I refreshes **24 hours**, after a unique OPA match. Keep event dates/status and Checked (not a status-effective date). Show 20 records and **More records at Philadelphia Atlas** if a 21st exists. Complete empty results say **No permits returned by L&I** / **No violations returned by L&I**, plus **This is not a clearance; confirm with L&I.** No OPA match is missing, not zero. OPA/Regrid conflicts stay separately attributed.

Fixed SQL templates only: escape situs literals; validate bounded digits-only ZIP/account values. No client SQL/identifiers. Exclude free-text work/violation descriptions and all owner/applicant/contractor/mail fields. Link [Atlas](https://atlas.phila.gov/) for full records instead.

**PA mine subsidence.** Apply only to resolved PA; reuse Census point. The official [DEP MSI map](https://gis.dep.pa.gov/msiRisk/) points to `https://gis.dep.pa.gov/depgisprd/rest/services/MSI/MSI1/MapServer`. Verified live metadata identifies **layer 0 Underground Mining Area** and **layer 1 Coal Exists – Possibly Mined** (the older viewer's variable names are not authoritative). Point-query each with `outFields=OBJECTID,ID`; reduce to booleans `mappedUndergroundMining`, `coalPossiblyMined`. Keep neither polygons nor nearby-site lists. Refresh **90 days**. These layers expose no dated mining survey: as-of date Not on file, Checked is query time.

Either match displays **“DEP maps underground mining or coal in this area. PA Mine Subsidence Insurance lists residential coverage of $150,000 for $41.25 a year. Confirm current terms and your location with DEP.”** Link to [DEP's insurance service](https://www.pa.gov/services/dep/apply-for-department-of-environmental-protection-mine-subsidence-insurance), rate checked **2026-11-12**, recheck at least annually. An empty successful match says **No mapped mining/coal area returned; DEP's map may be incomplete. Confirm with DEP.** Failure/no point/adapter absent says **Not on file · Ask DEP about mining conditions and coverage.** Never assert the parcel is unmined, safe, eligible or should buy coverage. No application, referral or purchase flow. The price/link is reviewed PA registration data with `coverageCents=15000000`, `annualPremiumCents=4125`, `verifiedAt` and source URL. The condition booleans record only layer hits, with source IDs/dates.

### Schools

Use only RLT-35's district identifiers/names and Census `resolvedAt`; unified district takes its own row, otherwise show both elementary and secondary with independent missing states. No school lookup API. A national district works without a pack; an unknown report-card link says **Not on file · Ask the school district for its official state report card.**

The report-card catalog is reviewed data, initially [Future Ready PA Index](https://www.futurereadypa.org/), [Maryland Report Card](https://reportcard.msde.maryland.gov/), [NC School Report Cards](https://www.dpi.nc.gov/data-reports/school-report-cards). Link to the official landing page, labeled **Find this district on <site>**, without invented district deep links or matching Census IDs to state education IDs. Check links annually, initial verified **2026-11-12**; store `state,label,url,verifiedAt` only. Do not fetch, embed, scrape, rank, or store report-card contents. Ratings, test scores, student characteristics and GreatSchools data never enter Realti. The [2026-04-24 HUD letter](https://www.hud.gov/sites/default/files/hudclips/documents/AS-Trainor's-DCL-on-Neighborhood-Crime-Data-and-School-Quality.pdf) does not change Principle 10; this is a product boundary, not a claim that all discussion of those topics is illegal.

## Storage, adapter interface and bounds

Server-only modules under `lib/property-facts/`: `model.ts` (strict schemas/catalog), `sources.ts` (registration/policy), `resolve-home.ts` (claims/orchestration), `read.ts` (authorized DTO), one adapter/source. `PropertyFactSource` declares `id,schemaVersion,factKeys,coverage` and `load(context,deps) -> SourceResult`. Context is validated Census data; deps inject fetch, clock and dataset reader. Return typed facts/provenance or sanitized missing reasons, never raw JSON. Sources may partially succeed.

| New table / columns | Exact retained data |
| --- | --- |
| `property_fact_sources` | PK `(home_id, source_id)`; home FK cascade; `schema_version`, `input_key`, `status` (`pending`, `ready`, `partial`, `missing`, `unavailable`, `disabled`), nullable `attempt_id`, `lease_until`, `attempted_at`, `retry_after`, `checked_at`, `expires_at`, sanitized `reason` enum (`no_context`, `no_match`, `ambiguous`, `no_key`, `budget`, `license`, `no_dataset`, `timeout`, `rate_limit`, `bad_response`, `source_error`); `facts` JSONB object default `{}`. Each typed fact has key/value, publisher/source URL, source record ID, area kind/ID/name, source period and its precision or null, dataset version, modeled flag, and retrieved timestamp. ≤32 KiB per source, bounded lists as specified. No raw payload/error text. Input key hashes address key + relevant Census IDs/point + source/schema/dataset version. |
| `property_fact_area_data` | PK `(source_id, area_key)`; active FCC tract payload and manifest, `checked_at`, `last_used_at`, explicit data size; ≤32 KiB each and 16 MiB total under an import advisory lock. No home/account/search association. No other national datasets in this table. |
| `property_fact_usage` | PK `(provider_id, month)` for paid record reservations; counts reserved/settled, hard record/spend caps, license expiry/activation version; no address or response. Reservations settle conservatively as described below. |
| `property_fact_throttle` | PK source ID, `next_allowed_at`, optional provider cooldown; short atomic updates coordinate application/script limits across beta/prod. No long transaction or lock around a request. |
| `homes` extension | Only the two nullable Census coordinate columns described above; no existing column or check is changed. |

UTC timestamptz for operations; source periods retain precision (`YYYY`, `YYYY-MM`, date or release label). Source URLs are fixed publisher links, never token/address queries. DTOs expose groups/rows, values, provenance, follow-ups and stale flags; no coordinates, input keys, leases or credentials. Revalidate stored facts through the positive schema on reads; no provider-object spreads. Home deletion cascades facts.

All live online adapters: **3 seconds total per source**, including body reading (DEP two queries share that budget), ≤1 MiB response, no redirects to unregistered origins, no inline retries. Fail independently on transport, schema, oversize and HTTP errors; persist a 24-hour retry cooldown (missing/ambiguous too), with address/source version changes eligible immediately. HTTP 429 honors `Retry-After`, at least 15 minutes; 401/403 disables keyed sources until configuration changes. Lease scheduling and throttling may defer a source, not block the page. Regrid is the exception to automatic retry eligibility: a failed/uncertain paid attempt requires owner-authorized retry; ordinary detail reads cannot retry it after 24 hours. A new address or the next 30-day refresh is a separately budgeted lookup. No quota use from forbidden requests. Logs contain home ID/source/status/elapsed only, never addresses, source URLs with coordinates/tokens, SQL or bodies.

| Source | Provider limit known / Realti's stricter policy |
| --- | --- |
| FEMA NFHL, NRI, EPA CWS | No numeric SLA/quota established from metadata. At most one request/second/source across both deployments; no burst beyond two overall. These are our limits, not publisher guarantees. |
| Philadelphia Carto | No guaranteed public rate established. One request/second for the entire OPA/L&I adapter family, ≤3 requests per home refresh. |
| DEP | No guaranteed public rate established. One request/second; ≤2 requests per home refresh. |
| Regrid | [Documentation](https://support.regrid.com/api/using-the-parcel-api) describes about 200 requests/minute and 10 simultaneous; use one/second and one in flight. Reserve **two returned-record credits** before the point query; a timeout/uncertain billing consumes both, no automatic retry. Provider hard monthly maximum plus DB reservations must cover both deployments and manual uses. |
| Offline FCC | Documented **10 calls/minute** for public APIs; use one request every 7 seconds, one in flight, 30-second metadata / 10-minute streamed file timeout, one retry for transport/502/503/504 only, still respecting 429. Stop resumably on 429 or schema mismatch. Keys stay in operator environment. |
| Offline EPA radon, USFS, BTS | One download in flight, ≥1 second between requests; 30-second small-file/10-minute archive timeout, one resumable transient retry. No documented rate guarantee. Never run from a home request. |

## Privacy guardrail

Project only the declared allowlist before persistence; no raw snapshots/logging. Use synthetic/public-address fixtures with hostile extra fields.

`property-facts.md: panel exposes parcel facts and no people data` recursively checks **stored facts, area datasets, the property-facts DTO/serialized-props subtree and rendered panel** against the allowlist and this denylist (case/punctuation-insensitive keys, including nested aliases):

`demographics`, `population`, `populationServedCount`, `race`, `ethnicity`, `income`, `medianIncome`, `ageDistribution`, `religion`, `disability`, `crime`, `crimeRate`, `crimeScore`, `safetyScore`, `neighborhoodScore`, `schoolRating`, `schoolRank`, `testScores`, `greatSchools`, `SOVI_*`, `RESL_*`, `RISK_SCORE`, `RISK_RATNG`, `RISK_VALUE`, `EAL_VALPE`, `EAL_VALT`, `owner*`, `ownfrst`, `ownlast`, `previous_owner`, `mail*`, `careof`, `homestead_exemption`, `vacancy`, `renter*`, `tenant*`, `applicant*`, `contractor*`.

Include aliases `POPULATION`, `Population_Served_Count`, `owner_1`, `owner_2`, `ownername`, `mailing_care_of`, `fema_nri_risk_rating`. Tract/block keys support geographic joins only. Provider/publisher organization names are allowed. Assert forbidden keys/content markers, without banning required words such as “school district.” Positive schemas also exclude unknown future fields.

## Terms and costs

| Source | Permitted use / conditions |
| --- | --- |
| FEMA NFHL/NRI | Public federal data; store/display reduced facts with FEMA/version attribution, no endorsement or official flood determination. [NRI publisher/service terms](https://www.arcgis.com/sharing/rest/content/items/9da4eeb936544335a6db0cd7a8448a51?f=json) apply. |
| USFS | [Archive terms](https://www.fs.usda.gov/rds/archive/catalog/RDS-2024-0030) permit use without fees/additional permission. Preserve requested citation/DOI and model limitations. |
| EPA | CWS [publisher item](https://www.arcgis.com/sharing/rest/content/items/80c6912ef14f46e480f5afd807767b4b?f=json) publishes MIT terms; retain copyright/notice with derived data. Radon is public federal data. Preserve attribution/caveats; no republishing third-party raw model inputs. |
| BTS | Public federal model data; reduced summaries retain BTS/Volpe credit and scale limitations. [Methods record](https://rosap.ntl.bts.gov/view/dot/90910) marks documentation public domain. No population overlays/raw-raster redistribution. |
| FCC | Public availability aggregation under [API terms](https://www.fcc.gov/reports-research/developers/api-terms-service) and owner-accepted token disclaimer. Retain filing/revision attribution. No restricted Fabric, challenges, scraping or access-control bypass. |
| Philadelphia | [City dataset terms](https://opendataphilly.org/datasets/philadelphia-properties-and-assessment-history/) permit use/display with City ownership, as-is/hold-harmless terms; not CC0. Credit OPA/L&I and link records. No clearance/completeness claim or database resale. |
| DEP / schools | Link official pages; paraphrase program facts with verification dates. Reduce spatial results to condition booleans, preserving map accuracy disclaimer. No applications, tiles or report-card contents copied. |
| Regrid | [API/Tiles terms](https://regrid.com/terms/api) permit storing **API parcel records** during the license; destroy on termination/Company notice. Tiles have separate offline restrictions: no tiles. Retain Regrid attribution; no resale/bulk export/model training. Owner must accept order/deletion terms, including backups/exports, before activation. On expiry/revocation immediately hide all Regrid facts and supply a reviewed purge command for every Regrid cache/export; no perpetual storage promise. |

Recheck terms against actual releases/orders during implementation; incompatible changes disable that source for owner review. Research used no account or paid API.

[Regrid's public plan page](https://app.regrid.com/api/plans) embeds prices even where its text view shows sign-in. Checked 2026-11-12: **Standard $375/month**, 2,000 records then $0.10/record; Premium $500/month, 2,000 then $0.15/record. Standard suffices. [Plan options](https://support.regrid.com/reference/plan-options) places >10,000/month in enterprise. The [30-day sandbox](https://regrid.com/api) is evaluation, not recurring free production access; trial terms describe card-backed automatic renewal. The free consumer map supplies no production API allowance.

Assume 100 active homes refreshed/month plus 20 new homes/household, one matched parcel/query. **PA/MD/NC share one national subscription**, no per-state fee:

| Use | Records/month | Standard cost/month |
| --- | --- | --- |
| Owner household across three states | 120 | $375 |
| 10-household beta | 1,200 | $375 |
| 50 households | 6,000 | $775 |

Excludes tax/hosting. Two-record reservations for ambiguous/time-out requests raise maxima to 240/$375, 2,400/$415, 12,000/enterprise quote (published arithmetic $1,375, not a binding quote). **Recommend $0: leave Regrid off.** Later activation requires accepted order/license expiry, approved hard record/spend caps in DB and provider dashboard, `REGRID_API_TOKEN` and `PROPERTY_FACTS_REGRID_ENABLED`. A key alone cannot spend. No top-ups/upgrades/paid retries. Other providers are free/public; local offline processing needs no paid hosted service.

## Verification and PR plan

All implementation suites name `docs/specs/property-facts.md`. Use PGlite, fake clock/fetch/datasets; never Neon or live providers. Follow `listingFetch` in `app/s/[searchId]/homes/actions.ts`: an async `propertyFactsDeps()` dynamically imports the E2E transport when `E2E=1`. Both after-save and detail repair, including coordinated Census work, use it. Unknown fixture URLs throw, never fall back to the network. CI unchanged.

Shared proof: national-only PA/MD/NC/TX/CA/AK/HI; no credentials/data; partial and zero/null; source-vs-retrieval dates; independent failures; expired cache vs changed address; old-code edits, duplicate/crashed leases, late/deleted/unauthorized writes; no calls on lists/polls/rejected saves; shared budgets/uncertain billing; expiry/purge; HTTP-200 errors, malformed/oversize/truncated responses, 429/cooldown and schema changes. Browser proof: family/cross-search access, finite polling, provenance, mobile layout, keyboard and axe.

| PR / dependencies | Changes | Failing test first (suite names this spec) | Schema | Owner action |
| --- | --- | --- | --- | --- |
| **RLT-54 first:** approved RLT-9; integration waits for RLT-35. | Strict source contract/catalog, panel/copy, after-save/detail repair, claims, finite polling, denylist; coordinate Census points/after(). | “National-only panel shows every gap with source and who to ask”; privacy guardrail; old-writer/address race and missing-key fixtures. | Four tables plus paired nullable Census coordinates. | Review/OK/apply new SQL before beta; approve public wording/disclosure. No subscription. |
| **RLT-50a:** after 54/35. | NFHL/NRI live adapters, radon preparation/data. | “FEMA zone, building-only tract loss and county radon retain provenance”; layer/field contracts, overlap/missing-vs-X, no composite/people fields, radon testing note. | None. | Review radon data; clarify NRI acceptance. |
| **RLT-50b:** after 54, parallel 50a. Split for separate review of offline geospatial units/coverage. | USFS county extraction and BTS raster preparation, reduced datasets/manifests. | “Modeled county hazards never become a home measurement”; known-area raster bands/NoData, county leading zeros, AK/HI/DC coverage, no people metrics. | None; bundle files only. | Review reproducible preparation/coverage; no paid hosting. |
| **RLT-51:** after 54/35. | EPA water; FCC local preparation/reduced import/cache; provider offers/caveats. | “Complete empty water is likely well and FCC offers stay in this tract”; failures/truncation, R/X paired speeds, partial mobile coverage, missing credentials/data, cap/Fabric/wording checks. | Reuse area table. | Approve free FCC account/disclaimer and reduced imports. Water needs neither. |
| **RLT-52:** after 54/35. | Regrid zero-spend adapter/reservations/purge; optional OPA/L&I matching and conflicts. | “National parcel works without PA enrichment and absent key spends zero”; shared budget races, expiry/purge, ambiguous condos, zero tax, OPA without Regrid, L&I zero/20+more, no people/free text. | Reuse tables. | Default Regrid off; owner alone may accept/activate capped order later. Review City terms. |
| **RLT-53:** after 54/35, independent of 50–52/RULES runtime. | DEP adapter/registration, dated price/link, Census school rows and report-card catalog. | “Coal-region note and Census districts have dated official sources without ratings”; DEP layer/both/empty/failure, missing point/pack, unified/split districts, PA/MD/NC and missing-link cases. | None. | Approve insurance example/link wording; no account/purchase. |

Implementation completion: relevant unit/UI proof, `npm test`, `npm run typecheck`, `npm run lint`, existing Playwright suite and `/review` with no open issues. Schema PR also runs `npm run db:generate`, `npm run db:check` and fresh/pre-change PGlite migration plus legacy-shaped INSERT/UPDATE/DELETE checks.

Production/beta share Neon with **no Drizzle migrations table**. Add tables/nullable columns only, rebase generated migration metadata, review an idempotent one-off script and apply **only new statements with owner's OK** before app rollout. Never `db:migrate`, startup migration, automatic backfill, Vercel settings or agent deployment. Roll back app code while retaining additive schema. Owner deploys production manually; merging deploys nothing. This documentation PR changes only this file; done means an open PR with green `test`, for Claude to review/merge.

## Open questions for the owner

- **Regrid account/spend:** recommend no purchase and $0 default; Standard is $375/month even for one household, and later activation needs an accepted order, deletion terms and explicit hard cap.
- **FCC account:** recommend the owner approve a free FCC account/token disclaimer and occasional local dataset preparation; until then internet/cell rows remain Not on file.
- **Public promise:** recommend approve the stated model/coverage caveats and RLT-50's NRI building-loss-only wording; no composite demographic-derived index, property-level noise guarantee or school-quality claim.
- **Data disclosure/terms:** recommend approve property street/ZIP/unit sent to Philadelphia Carto, Census-derived points/keys sent to the other named providers (Regrid only if separately enabled), and cited terms; no user identity, notes or other listing content is sent.

Related drafts read from `origin/chore/rlt-4-deal-model-spec` at `4a595ae` and `origin/chore/rlt-5-state-rules-spec` at `d1064c1`. Neither branch was edited. Reconcile the explicit Census point/`after()` change before RLT-54 implementation; preserve RLT-35's address-race/cooldown rules and RULES's declarative packs and optional-adapter principle.
