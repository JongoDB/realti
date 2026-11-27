# COST customary-payer references

`PA.json` is a references-only map for the 25 non-tax service/prepaid categories in [the approved COST contract](../../docs/specs/cash-to-close.md#closed-cost-categories-and-payer-references-rlt-115). Every category is explicitly `[]`. The bounded RLT-115 review established **no cited PA residential customary payer yet**; this is not a claim that no custom exists elsewhere.

An empty array retains **Customary payer: Not on file · Ask your title company**. It supplies no amount, payer default, split, applicability, timing or legal liability. Actual entered buyer figures can support later arithmetic without proving custom. Taxes stay in RULES/RLT-42; price, down payment/cash purchase funds, deposits, credits and already-paid status remain separate inputs.

No PA release, RULES rule, fact, readiness, source snapshot, confirmation or PLAN Step is added or changed by this data. There is no content-identical PA release or gap task. A merge imports and deploys nothing. RLT-48 must use the shared client-safe category definitions and the normal authorized RULES reader; this PR builds no COST screen.

## Category results

The receipt IDs below identify reviewed context, not evidence supporting a customary payer. All rows retain the same fixed follow-up above. No association-specific or local convention is promoted to statewide practice.

| Category | References | Bounded-review gap reason | Context receipt IDs |
| --- | --- | --- | --- |
| `title_bundle` | `[]` | The manual and national definitions explain coverage and bundled services, not a PA residential customary payer for the combined quote. | title-03, county-06 |
| `owner_title_policy` | `[]` | Protection of an owner and optional coverage do not establish who customarily pays in a PA residential sale. | title-03, county-06, agency-09 |
| `lender_title_policy` | `[]` | A lender or PHFA requiring coverage is a requirement or program fact, not a PA residential customary buyer/seller allocation. | title-03, county-06, agency-03, agency-09 |
| `title_search` | `[]` | Search inclusion in some title procedures establishes neither a separate charge nor a customary payer. Verify the selected quote to avoid overlap. | title-03, county-06 |
| `title_add_ons` | `[]` | Additional coverage and service conditions do not establish a customary payer or what a particular quote includes. | title-03 |
| `recording_services` | `[]` | A recording office, collecting recipient or document presenter does not establish the ultimate customary buyer/seller allocation. | county-03 |
| `loan_origination` | `[]` | National disclosure definitions and program loan requirements do not establish PA residential customary allocation. | county-04, agency-03, agency-04 |
| `discount_points` | `[]` | The national definition of points is not evidence of a PA residential customary payer, elected points or actual loan terms. | county-04 |
| `appraisal` | `[]` | A lender requiring an appraisal does not by itself establish customary buyer/seller allocation in PA. | county-04, county-07 |
| `other_lender_services` | `[]` | Lender-required service categories and program facts do not establish a PA residential customary payer for each actual service. | county-04, agency-03, agency-04 |
| `prepaid_property_taxes` | `[]` | No reviewed source establishes a PA residential customary allocation or settlement tax period; tax collection or annual liability would not establish that convention. | county-05 |
| `property_tax_adjustments` | `[]` | National adjustment descriptions do not establish PA customary proration, reimbursement or household settlement figures. | county-05 |
| `prepaid_homeowners_insurance` | `[]` | Lender coverage requirements and insurance definitions do not establish customary closing allocation or a prepaid period. | agency-07, agency-09, county-04 |
| `prepaid_interest` | `[]` | The national prepaid-interest category does not establish PA residential customary allocation or the household loan period. | county-05 |
| `initial_escrow` | `[]` | The national initial-escrow definition establishes no PA customary allocation, assumed months or reserve cushion. | county-05 |
| `association_transfer` | `[]` | No reviewed source in this bounded pass establishes an association-specific or statewide residential transfer-charge convention. | agency-09, county-05 |
| `association_certificate` | `[]` | No reviewed source in this bounded pass establishes a residential customary payer for an association certificate or resale package. | agency-09, county-05 |
| `association_contribution` | `[]` | No reviewed source in this bounded pass establishes an association contribution or initiation-charge allocation; property type cannot supply one. | agency-09, county-05 |
| `association_prorated_dues` | `[]` | No reviewed source establishes an association dues-proration convention or period; national settlement adjustments are not PA custom. | county-05 |
| `inspections` | `[]` | National inspection guidance does not establish PA customary ultimate allocation; commissioning or requiring an inspection is not sufficient evidence. | county-07 |
| `agent_services` | `[]` | Compensation is agreement-specific, including changed practice after 2024. No reviewed PA government source states a residential custom; no PAR, broker material or commission default is used. | agency-06, county-06 |
| `attorney_services` | `[]` | No reviewed source establishes a residential customary payer or a universal attorney requirement; manual procedure charges are not allocation evidence. | title-03, county-06 |
| `survey` | `[]` | No reviewed source establishes a PA residential customary payer or universal survey requirement. | county-04, county-06 |
| `settlement_services` | `[]` | A title or closing-agent service and its possible bundle inclusion do not establish PA residential customary payer. | title-03, county-06 |
| `other_settlement_costs` | `[]` | No reviewed source establishes a catch-all customary allocation; missing information is neither zero nor evidence that no additional cost exists. | county-04, county-05, county-06 |

## Evidence classification and limitations

- PA Insurance Department material explains coverage and lender requirements. PHFA pages describe particular program requirements and processes. Neither establishes a statewide customary buyer/seller allocation. The title-companies filing page concerns insurer reporting, not residential payer practice.
- CFPB sources are national definitions only. A disclosed borrower amount, an insured beneficiary, a service requirement, a recipient, a document presenter or a check payee is not evidence of PA residential custom.
- TIRBOP is facts-only: service inclusions/exclusions, procedure-specific schedules, simultaneous-policy rating and coverage conditions. Its cover is amended through November 1, 2026; that is not a new effective date for every provision or for a payer custom. Search/bundle overlap must not be counted twice; requested wires and government recording charges are not automatically included. No rates or policy/endorsement text are reproduced.
- Agent services are agreement-specific, including buyer-agent compensation and changed practice after 2024. No PAR form, broker source, commercial chart or commission default is used.
- The county landing page supplies service context and a fee-schedule link. The linked PDF was **not requested**, not blocked. No filename, document update or retrieval date establishes a customary commencement. All 20 actual GETs returned 200; no blocked target or denied robots request is being claimed.
- Rights and reuse remain **pending owner review**. Only receipt metadata and original summaries are committed. Raw bytes, HTTP headers/cookies, PDFs and full extracted documents remain outside the repository. Raw response SHA-256 values are not RULES normalized snapshot hashes, source-currentness checks or independent AI passes.

## Bounded collection ledger

Twenty plain HTTPS GETs were made on November 26, 2026 UTC: PA agency/PHFA pass 10 of 12, county/CFPB pass 7 of 10, TIRBOP pass 3 of 6. Each count includes robots. No retry, redirect follow, changed user agent, mirror, API, provider or paid call was used. Remaining request slots were not spent. Network collection is stopped.

`PA.evidence.json` records every attempted URL, exact UTC, HTTP status, byte count, raw SHA-256, robots receipt/decision and referral. Each non-robots target was allowed by the saved wildcard rules. All redirects arrays are empty. No older capture was relabeled as fresh.

| Receipt | URL | Checked UTC | HTTP | Bytes | Raw SHA-256 |
| --- | --- | --- | --- | --- | --- |
| agency-01 | https://www.pa.gov/robots.txt | 2026-11-26T23:51:28.298711Z | 200 | 1208 | `6fe25adb562f53ebcd2d74445c21ea46fd8c895c812f20594b9223183a8a7174` |
| agency-02 | https://www.phfa.org/robots.txt | 2026-11-26T23:51:28.496571Z | 200 | 929 | `02eb74baa02a8c74a6bde00eae0ce2202440bfb620d29e0bd0cae5e3e088ff14` |
| agency-03 | https://www.phfa.org/programs/purchase/khl.aspx | 2026-11-26T23:51:57.003922Z | 200 | 53605 | `eda48c27b72e0af806e55d8854b8c7fd039c2aa21697531efe4dc942b4b8037a` |
| agency-04 | https://www.phfa.org/programs/purchase/ | 2026-11-26T23:51:57.139974Z | 200 | 72160 | `5b2d2265bd2daad088b7205d4345cefcf45aba2883b9dad77ae998c2f375431c` |
| agency-05 | https://www.pa.gov/agencies/insurance | 2026-11-26T23:52:22.730876Z | 200 | 270352 | `c4a22d69ad763b38a6898f0fd8da26048c187253d90c0656f6e095c0d80ca9d4` |
| agency-06 | https://www.phfa.org/homebuyers/ | 2026-11-26T23:52:43.549551Z | 200 | 55473 | `f5c17046ea9784e11cc6ccd4ccb2e898917ad5114cc41ad0c684de6d42c4528f` |
| agency-07 | https://www.pa.gov/agencies/insurance/consumer-help-center/learn-about-insurance/homeowners | 2026-11-26T23:52:43.687908Z | 200 | 234014 | `44dcba3c5eded93731bacb01daad2fdcc68c4c242db1ee820c541a3e5d005d38` |
| agency-08 | https://www.pa.gov/agencies/insurance/filing-reporting-requirements/financial-filing-requirements/title-companies-filing | 2026-11-26T23:54:06.114711Z | 200 | 215623 | `fc6d4444a854a72024de79677366c011846f4795847ce053b79e468d59d10701` |
| agency-09 | https://www.pa.gov/content/dam/copapwp-pagov/en/insurance/documents/coverage/homeowners/documents/homeowners%20insurance%20guide.pdf | 2026-11-26T23:54:06.713492Z | 200 | 1312241 | `1d9d6fd068d706c3c68c4740195d2517dad7b7b81309c4b4f24375d62292521c` |
| agency-10 | https://www.phfa.org/counseling/hce.aspx | 2026-11-26T23:54:07.069498Z | 200 | 57599 | `0c10891e455b58118705aaefee425e19ba1fc26e00506e2d3f1a952b3a613e83` |
| county-01 | https://www.alleghenycounty.us/robots.txt | 2026-11-26T23:51:50.792553Z | 200 | 122357 | `b387bbf181ed49e837c1672f4f8d2f453e34fbc61f5d643f50467c1c0f7fda92` |
| county-02 | https://www.consumerfinance.gov/robots.txt | 2026-11-26T23:51:51.101950Z | 200 | 589 | `82860737089392625ec580d390a73311c4d729799de2e3223fddc97d7e659fe3` |
| county-03 | https://www.alleghenycounty.us/Services/Property-Assessments-and-Real-Estate/Recording-Documents/Fee-Schedule | 2026-11-26T23:53:00.613230Z | 200 | 305105 | `be81c9edafaa4dbe5b1481f9b3a97fa0110f2f47500e1704e2c615aa9b81b0a0` |
| county-04 | https://www.consumerfinance.gov/owning-a-home/loan-estimate/ | 2026-11-26T23:53:02.327138Z | 200 | 196129 | `cc0618af0d5fc6d7aeff9763aaa815d3101e21e3b673dd0d648ca805f8868c11` |
| county-05 | https://www.consumerfinance.gov/owning-a-home/closing-disclosure/ | 2026-11-26T23:53:03.578998Z | 200 | 218737 | `974fb0f15083c4543dc371400727937d84dbf779608e9a089c1914ff602536ff` |
| county-06 | https://www.consumerfinance.gov/owning-a-home/close/shop-for-title-insurance-and-other-closing-services/ | 2026-11-26T23:53:03.952592Z | 200 | 151267 | `8e1ac9ab4635f2e7e4e0d6d56d141fed7b7b2968b579e4677f67619438c4e034` |
| county-07 | https://www.consumerfinance.gov/owning-a-home/close/schedule-a-home-inspection/ | 2026-11-26T23:53:04.112088Z | 200 | 149186 | `ee104258392e8313d5032e5fa5e0dcf1b3800567c77a53d5bc499f11fa1379f6` |
| title-01 | https://patitleratingbureau.org/robots.txt | 2026-11-26T23:51:36.212519Z | 200 | 37 | `80e0d8cb62c87bc051dc4d1dfd8b589f7b36149f4689d2448613a4b5a931a92c` |
| title-02 | https://patitleratingbureau.org/tirbop-rate-manual/ | 2026-11-26T23:51:58.551569Z | 200 | 38744 | `be5bb55cef2ce4b70e3604a587cd4be06608a6f1ff01edab6751b90154e281e4` |
| title-03 | https://patitleratingbureau.org/wp-content/uploads/2026/11/TIRBOP-Rate-Manual-FINAL-APPROVED-11-01-26-4932-5924-1403-v1.pdf | 2026-11-26T23:52:42.021509Z | 200 | 498433 | `d11a5572d912ee82e2b5241aecb2e8fc20a29f599ebf7c2ae92ef9f239f4ec0f` |

## Later evidence and owner action

A later separately authorized pass may review an official PA agency residential guide explicitly naming customary payer, or a county/municipal residential guide that actually states a local convention. These are possible evidence types, not permission to retry or expand collection now. Keep each convention within its evidenced residential and geographic scope. Missing dates remain unknown; no inferred split or legal liability follows.

When permissible evidence exists, the owner reviews rights and the proposed custom-authority closing task under the existing RULES contract. A separate reviewed immutable PA release and map references may then be proposed. Import remains dry-run-first and owner-executed; independent checks, currentness and owner confirmation are separate. No public or private readiness claim follows from this all-gap map.
