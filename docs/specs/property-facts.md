# Property facts

| | |
| --- | --- |
| **Status** | Proposed; review decisions incorporated. This change authorizes no product implementation. |
| **Spec path** | `docs/specs/property-facts.md` |
| **Tracking** | RLT-9, P1 PROP; outcomes RLT-50–RLT-54 |
| **Depends on** | [Product vision](product-vision.md), especially Principles 8, 10, 11, 12; merged [Deal model](deal-model.md#jurisdictions-rlt-35) for RLT-35's Census context/point; merged [State rules](state-rules.md) for declarative packs and optional adapters, not a runtime dependency. |
| **Scope** | Hazards, water, area internet/cell, parcel/assessor gaps, schools and optional PA enrichment. Sale history/comps and commute are later work. Paid Regrid activation requires a later spec. |

## Problem and decisions

The existing Facts card (`lib/homes/detail-view.ts`) omits unknown listing/user fields. Enrichment needs its own provenance and visible gaps without overwriting those fields.

- **National first.** Each expected fact shows its source, area, vintage and retrieval date; missing facts say **Not on file** with an assessor, provider or professional follow-up. Removing every state adapter leaves the national panel working.
- **Live free services where available.** Query FEMA/EPA and optional Philadelphia/DEP; bundle small radon/wildfire county files and keep only requested FCC H3 summaries in Neon. Large national archives stay out of the shared database.
- **NRI building-loss rate only.** Show `ALR_VALB` per $100,000 of building value, not a tract's total loss; this is comparable across areas without importing FEMA's social-vulnerability-adjusted composite (Principle 10).
- **BTS link, no noise calculation.** Scripted BTS downloads return 403 and county area by noise band says nothing about the home; link to the official map and encourage visits at different times of day.
- **USFS burn probability only.** It has interpretable units; raw RPS and risk ranks add an unexplained index. Blank county data remain unknown.
- **FCC by H3.** Use the stored Census point and `h3-js` for FCC's fixed res-8/mobile res-9 keys; avoid national provider-polygon processing and address/Fabric licensing.
- **Regrid disabled.** Its minimum paid plan is disproportionate to household use. This project ships a local missing-data adapter, no paid transport, ledger or purge machinery.
- **Copy and free lookups are settled.** This spec chooses copy, as State rules does. Government endpoints receive only the property address/point or jurisdiction key they need; no household identity, notes or other listing content. Privacy-policy wording belongs to LEGAL (P3).

No AI. Models say **Modeled** and water says **Likely**. Facts never feed home fit/sorting, school or neighborhood scores, recommendations or underwriting.

## Panel behavior

Add **Property facts** after Facts and before Conversation on `/s/[searchId]/homes/[homeId]`, in the existing content column. Preserve the listing/user Facts card and its edit flow. Enrichment changes no `homes.tax_annual_cents`, listing provenance, brief input or household-confirmed well/septic fact.

| Group | Rows | Missing-data follow-up |
| --- | --- | --- |
| Hazards | Flood zone; Special Flood Hazard Area; FEMA building-loss rate in this tract; Wildfire in this county; Radon zone in this county; Transportation noise map | Flood/NRI/wildfire: ask your insurance agent; radon: ask your inspector; noise: visit at different times of day and ask your agent. |
| Water and connections | Water supply; Internet in this area; Cell coverage in this area | Ask the utility/seller about water; confirm internet/cell availability and speeds with the provider. |
| Parcel and costs | Parcel ID; Recorded parcel/building area; Year built; Assessor value/type; Annual property tax/year | Ask your county assessor or tax collector. No operator-contact instruction. |
| Schools | Census district names; Official state report card | Ask the school district to confirm assignment/attendance boundaries. |

Keep CORE's other jurisdiction rows, moving its school rows here rather than duplicating them. Follow the merged RLT-35 coverage rule **exactly**: valid Unified or a complete Elementary/Secondary pair meets coverage. Display all valid returned kinds. Without Unified, an incomplete pair shows the known district and a Not on file companion; Unified plus an extra single split district is complete and gets no false companion gap. No valid district gives one School district Not on file row. No invented Unified gap for a complete split pair. Districts retain Census source/date; they do not guarantee enrollment or a particular school.

PA registration adds **Mine subsidence**; Philadelphia adds **OPA assessment**, **L&I permits**, **L&I violations**. Applicable-but-disabled adapters show missing rows; outside coverage these rows do not apply. MD SDAT/iMAP, NC OneMap and MD attendance zones are future optional adapters. A missing state pack removes no national row.

Each fact, provider offer and L&I entry shows `Source: <linked publisher>`, `As of <source period>` and `Checked <retrieval date>`. Preserve year/month/day precision. Unknown source dates read **As-of date: Not on file**; Checked never substitutes for vintage. Missing values retain the intended source link, last attempt date if any and follow-up. The BTS link has data years and a link-verification date, not a fabricated noise measurement.

| State | Display |
| --- | --- |
| Scheduled first lookup | **Not on file · Checking public records…** plus follow-up. |
| Source failure | **Not on file · Source unavailable. <follow-up>** |
| No match | **Not on file · No matching record returned. <follow-up>**, except explicit water/L&I rules below. |
| Same-address refresh fails | Keep prior success/original dates; **Update unavailable; showing previously checked data**. |
| Refresh due | **Update due** with the last source/check dates. |

Use accessible definition lists, descriptive source links, text with any colors, phone wrapping and `lib/copy/property-facts.ts`. Existing `requireMember` home readers, including family, see the panel; deal-only participants gain no search access. End users always get a practical assessor/provider/professional follow-up, never a request to contact the operator.

## One Census point and one chained callback

RLT-35 owns `homes.geocode_latitude`/`geocode_longitude` from the unique Census match's `coordinates.y/x`, persisted with the other jurisdiction fields and filled by its backfill. This PR adds that row to the merged [RLT-35 stored-fields table](deal-model.md#stored-fields-and-meaning). PROP adds no coordinate columns, second geocoder, or point-only repair path.

Consume RLT-35's validated, address-key-aware context: point, resolved state, county FIPS, subdivision/place classification, districts, tract, benchmark/vintage and resolution date. Preserve its raw-address comparison, claims, cooldowns and optional-place semantics. Postal text, Regrid/Esri centroids and vendor jurisdiction fields never replace it. Missing point disables point/H3 adapters only; county/district data and source links still work. The Census point may be street-interpolated: point facts say **Address location from US Census Geocoder; confirm with the source.** Coordinates stay server-side.

**One flow for add/edit/import and authorized detail repair:**

1. RLT-35's authenticated boundary registers **one** `after()` callback after a successful committed save, or for authorized detail repair/due facts. Capture IDs/session and injected dependencies before registering. Rejected/duplicate writes and list reads schedule nothing.
2. Inside that callback, recheck membership/home scope and run RLT-35's resolver. It persists the current result first, or returns the already-current context without HTTP. The callback owning a Census lease continues the chain; another request finding that live lease does not start competing work against it.
3. After persistence, call RLT-54's `ensureHomeFacts(actor, searchId, homeId, context, deps)` **in that same callback**. It reads the resulting current context and claims due sources. A persisted Census failure still lets local/link adapters run and yields explicit context gaps elsewhere. RLT-54 supplies this continuation to the existing resolver/scheduler seam; CORE alone needs no PROP import. Never register a separate facts callback racing the Census callback.

This PROP integration also chains detail repair after the response; finite polling below reveals its result without a refresh. With current Census context but due facts, the same callback skips Census HTTP and continues to facts. Non-address edits may refresh due facts but never trigger fresh Census resolution. No transaction or row lock spans HTTP.

The installed Next **16.4** `after.md` and `maxDuration.md` were read. `after()` shares the platform's configured route lifetime, runs even after redirect/error, and is not a durable queue. Set **`export const maxDuration = 90`** on these page modules in RLT-54's implementation (page-level configuration governs their Server Actions):

- `app/s/[searchId]/homes/[homeId]/page.tsx` — detail/repair.
- `app/s/[searchId]/homes/new/page.tsx` — add and the current bulk-import form, which both post actions here.
- `app/s/[searchId]/homes/[homeId]/edit/page.tsx` — edit.
- `app/s/[searchId]/page.tsx` — import/list surface; any future dedicated import page must export the same limit.

Allow **30 seconds total post-response**: Census's existing 6-second cap, then at most 24 seconds for facts including final persistence. The route allowance also covers the current import path's container read plus up to three listing reads (4 × 8 seconds), with headroom for database/response work. Imports share that one 30-second callback budget, processing saved homes serially; unfinished homes stay missing for ordinary detail repair. Do not multiply the budget per imported home or change hosting settings. Earlier platform termination is recovered by the existing claims/detail-read pattern.

At most **two concurrent outbound requests per chain**, including requests inside flood/DEP adapters. Sources not started in time stay due. Facts claims have random attempt IDs and 30-second leases; expired leases are reclaimable. Before writing, recheck access/current home plus attempt, raw address tuple, Census address key and relevant point/geographic IDs. Mask old-address facts immediately, including old-production edits, and discard late results. Dataset/schema/context changes invalidate only affected facts. No throttle table.

Rows scheduled by the render count as Checking while Census runs. A read-only authenticated server action polls persisted DTOs at 3, 6, 10, 20, 30 and 35 seconds; it never schedules work. Stop when scheduled rows are terminal or on unmount. After 35 seconds unresolved rows show Not on file with **Check again** (page refresh), never an endless spinner. Preserve the dynamic authenticated detail page; outbound fetches use `cache: 'no-store'`. No cron/hosted queue; no archive downloads during a home request.

## Source contracts

Contracts checked 2026-11-12 against official metadata/public-address responses, including the review evidence. ArcGIS **point query** means `GET <layer>/query` with `f=json`, `where=1=1`, `geometry=<lon>,<lat>`, `geometryType=esriGeometryPoint`, `inSR=4326`, `spatialRel=esriSpatialRelIntersects`, explicit `outFields`, `returnGeometry=false`, `resultRecordCount=100`. HTTP-200 error envelopes, truncation flags or malformed fields are failures, not negative findings. Unknown response fields are discarded.

### Flood, NRI and water: national live services

| Source / request | Fields and meaning | Refresh / as-of |
| --- | --- | --- |
| **FEMA NFHL [layer 28, Flood Hazard Zones](https://hazards.fema.gov/arcgis/rest/services/public/NFHL/MapServer/28)**, point query | Keep `FLD_ZONE,SFHA_TF,ZONE_SUBTY,DFIRM_ID,VERSION_ID,SOURCE_CIT`. T/F → Yes/No; unknown flags stay unknown. Different intersecting zones are **Boundary overlap: confirm with FEMA**, retaining distinct `(DFIRM_ID,zone,flag)` records, not choosing the safest. Empty is Not on file, never Zone X; Zone X does not guarantee no flooding. | 30 days; obtain the map effective date from layer 3 as below. |
| **FEMA NFHL [layer 3, FIRM Panels](https://hazards.fema.gov/arcgis/rest/services/public/NFHL/MapServer/3)**, same point | Request/keep `DFIRM_ID,FIRM_PAN,EFF_DATE` and match panels to each zone's exact `DFIRM_ID`. Deduplicate identical panel/date records. Multiple intersecting panels with different DFIRM IDs are not ambiguous after this match. If matching panels still disagree on effective date, or are absent/invalid, retain the zone with **As-of date: Not on file** and ask FEMA/insurance agent to confirm. Do not choose the newest unrelated panel. | Part of the same flood refresh. Convert valid ArcGIS epoch milliseconds to a UTC calendar date; each zone's as-of is its matching panel's `EFF_DATE`, not retrieval time. |
| **FEMA [NRI tract layer 0](https://services.arcgis.com/XG15cJAlne2vxtgt/arcgis/rest/services/National_Risk_Index_Census_Tracts/FeatureServer/0)**, `/query?f=json&where=TRACTFIPS='<11-digit tract>'&outFields=TRACTFIPS,NRI_VER,ALR_VALB&returnGeometry=false` | Keep only `TRACTFIPS,NRI_VER,ALR_VALB`, one exact tract match. `ALR_VALB` is a dimensionless building expected-loss rate. Display **Modeled building loss in this tract: about $N per $100,000 of building value per year**, `N = round(ALR_VALB × 100000)`; a positive result below $1 says **less than $1**, known zero stays $0. Not a prediction for the home, a premium or a valuation. Reject blank/negative/sentinel/nonfinite values; no neighboring-tract fallback. | 90 days. `NRI_VER` is the source period (observed December 2025), Checked separate. No tract-total `EAL_VALB`, composite risk or social-vulnerability-adjusted rate stored/displayed. |
| **EPA [CWS layer 0](https://services.arcgis.com/cJ9YHowT8TU7DUyn/arcgis/rest/services/Water_System_Boundaries/FeatureServer/0)**, point query | Keep `PWSID,PWS_Name,Data_Provider_Type,Model_Method,Original_Data_Created_Date`. Any boundary → **Likely public water**, listing distinct systems. Complete successful empty response → **Likely private well**. A failure/truncation is not outside every boundary. Use CWS only, not non-community-system boundaries; infer no sewer/septic fact. | 90 days. CWS version 2.1, 2025-11-18; EPA 3.0 (2026-03-17) added non-community systems without changing CWS. Keep release and boundary creation dates where supplied. |

Public City Hall check: point −75.1636/39.9526 returned X/F and two intersecting FIRM Panels. The zone's `DFIRM_ID=420757` selects `FIRM_PAN=4207570183G`, effective **2007-01-17**, excluding the unrelated `42045C` panel. NRI tract `42101000500` returned `ALR_VALB≈0.0004263934`, displayed about **$43 per $100,000 per year**. Fixtures pin response shape, not permanent live results.

Both water outcomes include **Estimated from mapped service areas. Boundaries may be modeled or incomplete; an unmapped public system may serve this home. Confirm with the utility or seller.** See [EPA limitations](https://www.epa.gov/ground-water-and-drinking-water/public-water-system-service-areas). Keep no system population/connections or water-quality conclusions. [FEMA methods](https://www.fema.gov/sites/default/files/documents/fema_national-risk-index_technical-documentation.pdf) explain the NRI components; Principle 10 excludes the demographic-derived composite and adjusted fields.

### Radon and wildfire: small national files

Preparation scripts live in `scripts/property-facts/`. Raw downloads stay in an ignored local directory, deleted after preparation, never Git/Neon/deployment bundles. Reduced JSON ships server-side; only selected rows reach the browser. Each manifest retains publisher/input URLs and filenames, source period, fetch/verification times, SHA-256, units, geography/output schema versions, attribution/terms and tool versions. Changed headers/units, duplicate keys and invalid ranges fail validation. CI uses small fixtures, never downloads.

| Source / input | Retained output and area | Refresh / dates / location |
| --- | --- | --- |
| **EPA [radon JSON](https://www.epa.gov/system/files/other-files/2024-06/radon-zones-202406.json)** linked by [EPA radon zones](https://www.epa.gov/radon/epa-map-radon-zones-0) | `data[]` has `County,State`, `COUNTY LABEL`, `STATE`, `Region`, `Zone`. Drop summary/header rows and keep zones 1/2/3. Use an explicitly reviewed county-name/FIPS mapping from [Census county codes](https://www2.census.gov/geo/docs/reference/codes2020/national_county2020.txt), not runtime fuzzy matching or automatic successor-county assignment. Output `{countyFips,zone}`. **Modeled radon potential: Zone N in <county>.** | Check annually/on revision; model **1993**, JSON artifact **2024-06**, verified date separate. `data/property-facts/radon.json`, ≤256 KiB. Always **EPA recommends testing every home for radon, in every zone.** |
| **USFS [RDS-2024-0030 supplements](https://www.fs.usda.gov/rds/archive/products/RDS-2024-0030/RDS-2024-0030_Supplements.zip)**, `Supplements/Summaries/CSV/2026/WRC_V2_County_Summary_2026.csv` and its field-description CSV | Decode **latin-1**. Keep `GEOID` (five-digit left-padded) and `BP_MEAN` only; output `{countyFips,meanAnnualBurnProbability}`. Blank/whitespace is null, never `Number('')=0`; reject negative/sentinel/nonfinite/outside-[0,1] values. Display modeled annual percent (`BP_MEAN × 100`), explicitly the mean for USFS buffered county direct/indirect/transmission zones, excluding minimal-exposure/unmapped pixels, not a home probability. Discard `RPS_MEAN`, ranks and all housing/population/exposure counts. | Check quarterly/new release; **2026 summaries published 2026-06-15**, underlying landscape **2020–2022**. `data/property-facts/wildfire.json`, ≤1 MiB. [Methods/metadata](https://www.fs.usda.gov/rds/archive/products/RDS-2024-0030/_metadata_RDS-2024-0030.html). |

Unmatched current counties remain gaps; no geography resolution beyond RLT-35. Named fixtures: **Connecticut's nine planning regions vs EPA's old counties**, **Alaska Chugach/Copper River vs pre-split Valdez-Cordova**, and **USFS DC `11001` with blank BP_MEAN**. All show Not on file with inspector/insurance-agent follow-up, not zero or a guessed inherited zone. Include a real numeric-zero USFS fixture to distinguish it from blanks. Overdue source checks show **Source check overdue**. Dataset revisions require an ordinary PR and owner deployment, no automated schedule.

### Noise: official map link

A national **Transportation noise map** row links to [BTS National Transportation Noise Map](https://maps.dot.gov/BTS/NationalTransportationNoiseMap/), with [BTS source/methods](https://www.bts.gov/geospatial/national-transportation-noise-map), **aviation/rail data 2022, road data 2023; map release 2026**, and link verified 2026-11-12. Copy: **BTS models regional transportation noise. It does not measure noise at this home. Visit at different times of day.**

Store only the reviewed URL, data-year labels and `verifiedAt` in the source catalog. Check the link annually; no runtime query, tiles, raster download, county-band output, noise score or new dataset. If the official link is unavailable, retain the years/last check and show Not on file with the visit/agent follow-up. No substitute numeric noise fact from another source.

### FCC internet and cell: requested H3 areas

The supplied PDF URL returned 403; the official [reference index](https://help.bdc.fcc.gov/hc/en-us/articles/6789299021723-Key-Reference-Documents) links the [API spec](https://us-fcc.app.box.com/v/bdc-public-data-api-spec) (v1.7, 2026-06-08) and [download schema](https://us-fcc.app.box.com/v/bdc-data-downloads-output), both read. These are bulk-file APIs, not a licensed address lookup.

Add [h3-js](https://github.com/uber/h3-js) in RLT-51, **Apache-2.0**, same locked version for server/preparation, with license/NOTICE retained. From the current stored point compute `mobileCell = latLngToCell(geocode_latitude, geocode_longitude, 9)` and `fixedCell = cellToParent(mobileCell, 8)`. This follows FCC's `h3_res8_id` definition (parent of the location's res-9 cell), which can differ from directly calling `latLngToCell(...,8)` at a boundary. Validate lowercase cell strings with `isValidCell`/`getResolution`; never numeric-cast H3 IDs. Test a boundary fixture where direct res-8 differs. This indexes the point, not a second geography resolver.

On add/detail processing, `ensureHomeFacts` upserts missing/due `(sourceId,areaKey)` requests in `property_fact_area_data`: `fcc.fixed.hex8/<fixedCell>` and `fcc.mobile.hex9/<mobileCell>`, with first/last requested times. It does not call FCC. Missing point creates no area request. An owner-run dry-run-first export script reads that pending/due backlog and writes ignored JSON containing source ID, cell ID/resolution and request time only; no home/search/user IDs or addresses. The prep script takes this explicit `--requests <file>` manifest, making the next requested areas deterministic without uploads of household records.

The owner prepares data locally with the free FCC account/token:

1. `GET https://bdc.fcc.gov/api/public/map/listAsOfDates`, headers `username,hash_value`; choose latest `availability` date.
2. Fixed: `GET /api/public/map/downloads/listAvailabilityData/{date}?category=State&subcategory=Location%20Coverage&technology_type=Fixed%20Broadband`. Select source state files needed for requested cells. Download CSV via `/api/public/map/downloads/downloadFile/availability/{file_id}`; retain file ID/name/revision, never hard-code example IDs.
3. Stream fixed CSV fields **`h3_res8_id,provider_id,brand_name,technology,max_advertised_download_speed,max_advertised_upload_speed,business_residential_code`**. Match requested fixed cells exactly; include residential `R`/`X`, exclude `B`. Group by cell/provider/brand/technology and retain distinct **paired** down/up Mbps offers; no independent upload/download maxima. Codes 10 copper, 40 cable, 50 fiber, 60/61 satellite, 70/71/72 fixed wireless; unknown codes display Other (code N).
4. Mobile: list `category=State&subcategory=Hexagon%20Coverage&technology_type=Mobile%20Broadband` for the selected date. Download the listed hexagon files (GIS: `/api/public/map/downloads/downloadFile/availability/{file_id}/{file_type}`, 1 shapefile/2 GeoPackage). Read **`h3_res9_id,providerid,brandname,technology,mindown,minup,environmnt`**; match requested mobile cells exactly and discard geometry. Keep paired modeled minimum Mbps. Codes 300/400/500 = 3G/LTE/5G; environment 0 = outdoor stationary, 1 = outdoor stationary and in-vehicle. No raw provider-coverage polygon files or national provider intersections; this describes mobile broadband, not voice service.
5. Emit cell-keyed `{fixed:[{providerId,brandName,technology,speedPairsMbps}]}` or `{mobile:[{providerId,brandName,technology,minDownloadMbps,minUploadMbps,environment}]}` plus common provenance manifest. Discard location/Fabric IDs, FRN, block/tract keys, signal strength, coordinates, geometry, challenge/subscriber data and all unlisted fields.

Source state selection includes every state intersecting a requested cell, including border cells; use the small [Census state-boundary file](https://www2.census.gov/geo/tiger/TIGER2025/STATE/tl_2025_us_state.zip) solely to select download files, never to resolve the home. Require the complete selected file set before publishing a cell; no partial border result masquerades as complete coverage. No CostQuest Fabric or address join is required to aggregate these public H3 fields.

Display **Providers report these offers in this area (FCC H3 resolution 8/9). They may not serve this home. Confirm availability and speeds with the provider.** Fixed uses FCC's parent-cell grouping; mobile additionally says **Modeled outdoor coverage in this cell; indoor service may differ.** Never “at this address” or “available to you.”

Until the next owner preparation/import, first-time cells say **Not on file · Area data has not been loaded. Confirm service with the provider.** A complete successful empty cell says **Not on file · No offers returned for this area. Confirm with the provider**, not no service. Previously loaded cells keep source dates with Update due while waiting. Missing credentials/imports cause zero app-side FCC calls and do not block water or any other source. Do not promise a scheduled completion time or tell end users to contact the operator.

Operator checks filing dates/revisions **monthly**, processes exported requested cells, and imports reduced results with a reviewed dry-run-first script, owner OK required to apply. One active release/cell, ≤32 KiB/cell and **16 MiB total** under an import lock. Evict least-recently-used unreferenced areas before the cap; reject oversized provider lists instead of truncating. Pending records count against the cap; if full, preserve a visible gap and let the next export derive missing requests from current authorized home contexts. No national FCC import/blob bucket.

As-of is filing/revision date, not import time. The panel/read-only poll joins the current area payload by the current point's H3 keys, so a new import is visible on the next read without a home rewrite or waiting through a failed-source cooldown. Source expiration after 30 days marks the request due again; no page-triggered bulk fetch.

### Parcel, assessment and taxes: disabled national adapter

Regrid is registered nationally but **always disabled in this project**, including if a token happens to be present. It returns the expected Not on file rows locally with **Ask your county assessor or tax collector**. No token/env activation, paid HTTP, reservation ledger, usage table, license-state writer, purge command or paid-adapter tests ship here. This keeps the national panel useful with no account/spend; PA enrichment may add separate facts without hiding national gaps.

The source when activated later is [Regrid Standard](https://support.regrid.com/docs/schema-overview), which already includes parcel ID, recorded area/year, assessor value/type and annual tax/year. The reviewed [point-query parameters](https://support.regrid.com/docs/search-parcels) and caching/matching/deletion decisions belong to that later activation spec, not unused implementation machinery in PROP.

[Public prices](https://app.regrid.com/api/plans), checked 2026-11-12: **Standard $375/month**, 2,000 records then $0.10/record; Premium $500/month, 2,000 then $0.15/record. [Plan options](https://support.regrid.com/reference/plan-options) directs >10,000/month to enterprise. The [30-day sandbox](https://regrid.com/api) is evaluation, not a recurring free production tier; API terms describe card-backed trials/automatic renewal. Free consumer-map access grants no production API allowance.

For 100 active homes refreshed/month plus 20 new homes per household, one matched record/query, PA/MD/NC share one national subscription (no three-state multiplier):

| Use | Records/month | Hypothetical Standard cost/month |
| --- | --- | --- |
| Owner household across three states | 120 | $375 |
| 10-household beta | 1,200 | $375 |
| 50 households | 6,000 | $775 |

These estimates exclude tax, hosting and extra returned records. **Actual PROP spend remains $0.** Owner activation later requires a new spec covering paid matching/quotas, revised prices/order terms and record deletion. No account or paid API is used here.

### Optional PA adapters and registration data

Use **`data/property-facts/registrations/PA.json`** validated by the strict schema in `lib/property-facts/model.ts`:

- Root `{schemaVersion:1,state:"PA",sources:[...]}`.
- Each source `{id,adapterId,factKeys,coverage:{state,countyFips?:string[],placeGeoids?:string[]},sourceUrl,verifiedAt,program?:{coverageCents,annualPremiumCents,rateSourceUrl,verifiedAt}}`. IDs/keys/adapter IDs are enumerated, source IDs unique, program data allowed only for `pa.mine`; unknown fields fail. Coverage selectors are conjunctive, geographic IDs validated/padded. No SQL, JavaScript or executable conditions in JSON.
- Entries: `pa.opa`, `pa.permits`, `pa.violations` restricted to PA county `42101`; `pa.mine` covers PA, with insurance program data `coverageCents=15000000`, `annualPremiumCents=4125`. Mechanics live in `lib/property-facts/adapters/pa/` behind the national source interface.

Registration is optional data independent of RULES runtime. Future MD/NC sources use the same schema/interface; no PA branches in the panel and no enrichment writes to Census jurisdictions.

**Philadelphia OPA / L&I.** Use fixed SQL templates at [Carto](https://phl.carto.com/api/v2/sql), `q` query parameter, JSON output. Normalize situs by trim/uppercase/collapsed whitespace only, split a trailing APT/UNIT/# unit explicitly. SQL-escape string literals, validate ZIP/account digits and bounds; never accept client SQL/identifiers or fuzzy/nearest-address substitutions.

- OPA: `SELECT parcel_number,location,unit,zip_code,assessment_date,market_value,market_value_date,taxable_land,taxable_building,total_area,total_livable_area,year_built FROM opa_properties_public WHERE location='<street>' AND zip_code='<ZIP5>' AND COALESCE(unit,'')='<unit or empty>' LIMIT 2`. Require one exact situs match; discard situs after validation. OPA geometry is a point, not a containment polygon. Keep account string with leading zeros and the listed numeric/date fields (USD cents/square feet). Assessment/value dates qualify those values; unknown dates stay missing. Nightly upstream, **7-day** Realti refresh. No calculated tax, exemption or delinquency inference. OPA works with Regrid disabled.
- **Current permits**, not legacy `li_permits`: `SELECT permitnumber,permittype,permitissuedate,status,permitcompleteddate FROM permits WHERE opa_account_num='<OPA account>' ORDER BY permitissuedate DESC NULLS LAST,permitnumber ASC LIMIT 21`.
- **Current violations**, not legacy `li_violations`: `SELECT casenumber,violationnumber,violationcode,violationdate,violationstatus,violationresolutiondate,casecreateddate,casestatus FROM violations WHERE opa_account_num='<OPA account>' ORDER BY violationdate DESC NULLS LAST,violationnumber ASC LIMIT 21`.

The legacy L&I tables stop at 2020-03-12 and are not fallback sources. Current `permits` has no `permit_type_name`/`moddttm`; current `violations` has no `apfailkey`/`caseresolutiondate`. Keep the explicitly selected fields only, not `opa_owner`, contractors or free-text descriptions/titles/scope. Each L&I source refreshes **24 hours**, using a unique cached OPA account first; dates are event dates, Checked is retrieval (not a status-effective date).

Show 20 records plus **More records at Philadelphia Atlas** if a 21st exists. Complete empty results say **No permits returned by L&I** / **No violations returned by L&I**, plus **This is not a clearance; confirm with L&I.** Missing OPA match is missing, not zero records. Link [Atlas](https://atlas.phila.gov/) for full records. Keep OPA facts separate from national parcel gaps and any future conflicting source values.

**PA mine subsidence.** Use the Census point with [DEP MSI](https://gis.dep.pa.gov/msiRisk/)'s service `https://gis.dep.pa.gov/depgisprd/rest/services/MSI/MSI1/MapServer`: **layer 0 Underground Mining Area**, **layer 1 Coal Exists – Possibly Mined**. Point-query both with `outFields=OBJECTID,ID`; store only `mappedUndergroundMining,coalPossiblyMined` booleans and provenance, no polygons/nearby sites. Refresh **90 days**; no source survey date is exposed, so as-of Not on file and Checked query time.

Either match shows **DEP maps underground mining or coal in this area. PA Mine Subsidence Insurance lists residential coverage of $150,000 for $41.25 a year. Confirm current terms and your location with DEP.** Link [DEP insurance](https://www.pa.gov/services/dep/apply-for-department-of-environmental-protection-mine-subsidence-insurance); registration rate verified 2026-11-12, recheck annually. Complete empty matches say **No mapped mining/coal area returned; DEP's map may be incomplete. Confirm with DEP.** Failure/no point/disabled adapter: **Not on file · Ask DEP about mining conditions and coverage.** Never assert safe/unmined, eligibility or advice to purchase; no application/referral flow.

### Schools

Reuse the merged RLT-35 coverage rules above, district IDs/names and Census `resolvedAt`; no school API. Reviewed report-card catalog fields are only `state,label,url,verifiedAt`: [Future Ready PA Index](https://www.futurereadypa.org/), [Maryland Report Card](https://reportcard.msde.maryland.gov/), [NC School Report Cards](https://www.dpi.nc.gov/data-reports/school-report-cards). Label **Find this district on <site>**, with no invented district deep link/state-ID match. Check annually, initial 2026-11-12. Unknown link: **Not on file · Ask the school district for its official state report card.**

No report-card scraping/embedding, scores, student characteristics or GreatSchools data. The [2026-04-24 HUD letter](https://www.hud.gov/sites/default/files/hudclips/documents/AS-Trainor's-DCL-on-Neighborhood-Crime-Data-and-School-Quality.pdf) changes none of Principle 10: this is a product boundary, not a claim that every discussion of these topics is illegal.

## Adapter interface, storage and failure bounds

Server-only `lib/property-facts/`: `model.ts` (strict schemas/catalog), `sources.ts` (registration/policy), `resolve-home.ts` (claims/orchestration), `read.ts` (authorized DTO), one adapter/source. `PropertyFactSource` declares `id,schemaVersion,factKeys,coverage` and `load(context,deps) -> SourceResult`. Context is validated Census data; deps inject fetch, clock and dataset reader. Return typed facts/provenance or sanitized missing reasons, never raw JSON; partial success retains valid fields.

| New table | Fields / bounds |
| --- | --- |
| `property_fact_sources` | PK `(home_id,source_id)`; home FK cascade; `schema_version,input_key,status` (`pending,ready,partial,missing,unavailable,disabled`); nullable `attempt_id,lease_until,attempted_at,retry_after,checked_at,expires_at,reason` (enum `no_context,no_match,ambiguous,disabled,no_dataset,timeout,rate_limit,bad_response,source_error`); `facts` JSONB object default `{}`. Typed facts retain key/value, publisher/source URL, source record ID, area kind/ID/name, source period/precision or null, dataset version, modeled flag and retrieval timestamp. ≤32 KiB/source, list limits above. Input key hashes address key, relevant current point/geographic IDs and source/schema/dataset version. |
| `property_fact_area_data` | PK `(source_id,area_key)` for FCC fixed/mobile cells; `resolution,first_requested_at,last_requested_at,last_used_at`, nullable active `payload,manifest,checked_at`, explicit byte size. Null payload is a pending/unprepared area, not no service. ≤32 KiB/cell and 16 MiB total, including pending metadata. Source IDs distinguish res-8/res-9. No home/user/search IDs. Imports atomically replace active payload/manifest; read-time joins expose the new revision. |

Only these **two tables** belong to RLT-54. RLT-35 owns nullable coordinate columns; no paid-usage or throttle table. UTC timestamptz for operations; source periods retain original precision. Fixed source links never contain tokens/address queries. DTOs expose rows/values/provenance/follow-ups/stale flags, not coordinates, input keys, leases or credentials. Revalidate stored facts with the positive schema on reads; never spread provider JSON.

Live online adapters: **3 seconds/source** including body reading; flood's two queries and DEP's two queries share their respective source budget and the chain's two-request concurrency cap. ≤1 MiB combined response/source. No unregistered redirects or inline retries. Transport/schema/oversize/HTTP failure and missing/ambiguous results get a **24-hour cooldown**; address/source-version change is eligible immediately. HTTP 429 honors Retry-After with at least 15 minutes; invalid/absent uses 15 minutes. One source never blocks another or fails a home save. No guaranteed numeric quota/SLA was established for FEMA/EPA/Carto/DEP; household-scale two-request concurrency, source TTLs/leases and cooldowns suffice without a global pacing table.

Offline FCC: documented **10 calls/minute**, so one request every 7 seconds and one in flight; 30-second metadata/10-minute streamed-file deadline, one transient transport/502/503/504 retry, stop resumably on 429/schema mismatch. Offline EPA/USFS: one download in flight, ≥1 second between attempts, same deadlines/one transient retry. No background hosted scheduler or default paid source.

Logs contain only home ID/source/status/elapsed/sanitized code, never address, SQL, point/token query URL or body. Persist no raw snapshots. Public lookup payloads contain no household identity, notes or other listing content; LEGAL owns later privacy-policy wording.

## Privacy guardrail

`property-facts.md: panel exposes parcel facts and no people data` recursively validates stored facts, area datasets, the property-facts DTO/serialized-props subtree and rendered panel against the positive schemas and a case/punctuation-insensitive nested-key denylist:

`demographics`, `population`, `populationServedCount`, `race`, `ethnicity`, `income`, `medianIncome`, `ageDistribution`, `religion`, `disability`, `crime`, `crimeRate`, `crimeScore`, `safetyScore`, `neighborhoodScore`, `schoolRating`, `schoolRank`, `testScores`, `greatSchools`, `SOVI_*`, `RESL_*`, **`*_VRA_*`**, `RISK_SCORE`, `RISK_RATNG`, `RISK_VALUE`, `EAL_VALPE`, `EAL_VALT`, `EAL_VALB`, `RPS_MEAN`, `owner*`, `opa_owner`, `ownfrst`, `ownlast`, `previous_owner`, `mail*`, `careof`, `homestead_exemption`, `vacancy`, `renter*`, `tenant*`, `applicant*`, `contractor*`.

Explicit aliases include `POPULATION,Population_Served_Count,owner_1,owner_2,ownername,mailing_care_of,fema_nri_risk_rating`. Tract keys support NRI only, never demographic joins; FCC stores H3 keys. Provider/publisher organization names and required words such as school district are allowed. Fixtures add hostile extra fields, including `ALR_VRA_VALB`/other VRA variants, to prove they never persist/render. Strict positive schemas also reject unknown future fields.

## Terms

| Source | Storage/display boundary |
| --- | --- |
| FEMA NFHL/NRI | Public federal facts, with attribution/version and no endorsement or official flood determination. [NRI service terms](https://www.arcgis.com/sharing/rest/content/items/9da4eeb936544335a6db0cd7a8448a51?f=json). |
| USFS | [Archive terms](https://www.fs.usda.gov/rds/archive/catalog/RDS-2024-0030) permit use without fees/additional permission; retain requested citation/DOI/model limitations. |
| EPA | CWS [publisher item](https://www.arcgis.com/sharing/rest/content/items/80c6912ef14f46e480f5afd807767b4b?f=json) publishes MIT terms; retain notice with derived data. Radon is public federal data. Preserve caveats; no republishing third-party raw model inputs. |
| BTS / schools | Official links, publisher labels/years and verification dates only; no data/content scraping, raster redistribution or report-card storage. |
| FCC / h3-js | Public H3 availability aggregation under [FCC API terms](https://www.fcc.gov/reports-research/developers/api-terms-service) and token disclaimer accepted by the owner. Retain filing/revision attribution and h3-js Apache-2.0/NOTICE. No Fabric/restricted data or access-control bypass. |
| Philadelphia | [City terms](https://opendataphilly.org/datasets/philadelphia-properties-and-assessment-history/) permit use/display with City ownership/as-is/hold-harmless conditions, not CC0. Credit OPA/L&I, link records; no clearance/completeness assertion or database resale. |
| DEP | Paraphrase factual program details with verification dates, official links and the map's uncertainty; no applications/tiles copied. |
| Regrid, future only | [API/Tiles terms](https://regrid.com/terms/api) allow stored API parcel records during the license, requiring destruction on termination/notice; tiles have separate offline restrictions. Retention/export/backup deletion, attribution and actual order terms must be settled in the later activation spec. No paid adapter or purge command here. |

Recheck actual release terms in implementing PRs; incompatible changes disable only the affected source. This project spends $0 by default; no account creation or paid call is performed in this documentation task.

## Verification and PR plan

Implementation suites name `docs/specs/property-facts.md`. Use PGlite, fake clocks/fetch/datasets, never Neon/live sources. Follow `listingFetch` in `app/s/[searchId]/homes/actions.ts`: `propertyFactsDeps()` dynamically imports an E2E fixture transport when `E2E=1`. The **single Census→facts callback** on save/detail repair uses these same dependencies. Unknown fixture URLs throw, never fall back to the network. CI unchanged.

Shared proof: national-only PA/MD/NC/TX/CA/AK/HI; no state registration, point, credentials or area payload; partial and known-zero/null facts; source-vs-retrieval dates; independent failures; address edits by old code, late writes, expired leases, removed member/deleted home; no network on list/poll/rejected saves; malformed/oversize/truncated responses, HTTP-200 error envelopes and 429/cooldown. Scheduler tests flush **one callback**, prove Census persistence precedes facts, two concurrent reads make no competing Census claims, and polling reveals fresh facts without refresh. Assert every action-host page's maxDuration=90. UI covers family/cross-search access, finite polling, provenance, phone layout, keyboard and axe.

| PR / dependencies | Changes | Failing test first (suite names this spec) | Schema | Owner action |
| --- | --- | --- | --- | --- |
| **RLT-54 first:** approved RLT-9, integration after RLT-35. | Strict source/registration schemas, panel/copy, disabled Regrid/BTS links, chained scheduler/detail repair and polling; leases/denylist; maxDuration on detail/add/edit/import hosts. | “National-only panel shows every gap with source and who to ask”; “one callback persists Census before loading facts”; old-writer/address/lease tests, route budget assertions. | Two tables only. RLT-35 owns `geocode_latitude/geocode_longitude` and backfill. | Review/OK/apply new additive SQL before beta code. No copy/privacy approval or subscription gate. |
| **RLT-50a:** after 54/35. | Flood zones plus matching dated FIRM panels, **building-loss-only NRI rate**, radon preparation/data. | “Matched FIRM date, building-loss-only rate and county radon retain provenance”; City Hall DFIRM/date; ambiguous/missing panels, zero/rate units and VRA rejection; named CT/Alaska gaps, universal radon testing note. | None. | Review reduced radon data; no account/spend. |
| **RLT-50b:** after 54, parallel 50a. Separate review of USFS bulk preparation. | USFS latin-1 county BP-only extraction and manifest; **no BTS pipeline**. | “USFS burn probability distinguishes DC blank from true zero”; Latin-1 input, leading zeros, missing/range checks, no RPS/ranks/people metrics. | None; bundle file only. | Review reduced USFS data/coverage; no paid hosting. |
| **RLT-51:** after 54/35. | EPA water, h3-js indexing, FCC request backlog/export and local H3 preparation/reduced import/read join. | “Water failure is not well and FCC offers stay in the point's hex”; parent-res8 boundary/res9 keys, R/X paired speeds, mobile hex fields, cross-state cell files, pending/import/revision/cap states, no Fabric/address promise. | Reuse area table. | **Create free FCC account**, accept token disclaimer and supply local prep credentials; run reviewed export/prep/import with OK. Until then provider follow-ups, no operator contact. Water needs no account. |
| **RLT-52:** after 54/35. | Optional OPA and **current `permits`/`violations`**; retain disabled national Regrid placeholder. Paid Regrid work deferred to later activation spec. | “OPA works with Regrid disabled and current L&I records retain provenance”; exact situs/unique account, current field/order fixtures, zero/20+more/failure, exclusion of opa_owner/contractors/free text; disabled Regrid never fetches even with a key. | Reuse source table; no paid ledger/purge schema. | Review City terms; no paid account/activation. |
| **RLT-53:** after 54/35, independent of 50–52/RULES runtime. | PA JSON registration/DEP note; merged CORE school coverage and report-card catalog. | “Coal-region note and Census districts have dated official sources without ratings”; DEP both/empty/failure, schema/coverage matching, unified plus extra split is no gap, complete/incomplete split, PA/MD/NC/missing links. | None. | Review rate/link updates as data; no purchase or new approval gate. |

Implementation completion: relevant fixtures, `npm test`, `npm run typecheck`, `npm run lint`, existing Playwright and `/review` with no open issues. Schema PR runs `npm run db:generate`, `npm run db:check` and fresh/pre-change PGlite migration plus legacy-shaped INSERT/UPDATE/DELETE checks. RLT-51 installs h3-js only during approved implementation, not this docs change.

Production/beta share Neon with **no Drizzle migrations table**. Add tables/nullable columns only, rebase generated metadata and apply **only new statements through a reviewed idempotent one-off script with owner's OK**. Never `db:migrate`, startup migrations, automatic data backfill, Vercel settings or agent deployment. Roll back app code while retaining additive schema. Owner deploys production manually; merging deploys nothing.

This PR changes only this spec and the one coordinate row in the merged Deal model spec. It stays open for Claude to review/merge after the unchanged `test` workflow passes.

## Open questions for the owner

None.
