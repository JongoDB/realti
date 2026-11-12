# Documents and wire-fraud safeguards

| | |
| --- | --- |
| **Status** | Proposed; docs only. Approval precedes product code. |
| **Spec path** | `docs/specs/documents.md` |
| **Tracking** | [RLT-12](https://linear.app/jongodb/issue/RLT-12), P2 DOCS; outcomes RLT-60, RLT-61 and RLT-62 |
| **Depends on** | [Product vision](product-vision.md), especially Principles 6–9 and 10–12, Documents and money, Data rights and the wire-fraud timeline bullet; [CORE](deal-model.md), [RULES](state-rules.md), [PLAN](plan.md), [NOTIFY](notifications.md), [COST](cash-to-close.md), [PA](state-pa.md), [PROP](property-facts.md) and [CI](ci-hardening.md). |
| **Boundary** | CORE owns metadata, categories, scope and permissions. DEAL owns signed-contract intake, extracted dates, confirmation and timeline. TRUST (RLT-15, P3) owns encryption-at-rest promises, key lifecycle, access log, export, retention and erasure. |

## Problem and decisions

The household needs private deal documents, cited reading aids and a way to check its closing contact before sending money elsewhere. A filename cannot establish content, a completed Step cannot establish payment, and an AI answer cannot establish the household's rights.

Decisions made in this spec:

| Decision | Reason |
| --- | --- |
| Private Vercel Blob; metadata only in Neon. | Reuses the photo provider and direct-upload SDK without competing with app rows in the shared database. |
| PDF only, ≤20 MiB and 200 physical pages. | One bounded parser/citation format covers signed and scanned copies; images must first be saved as PDF. |
| Household uploads; declared category, confirmation and local screening. | Preserves CORE and refuses recognizable underwriting without promising perfect detection. |
| Quarantine, server verification and immutable accepted bytes. | Client MIME and upload completion establish neither content nor usability. |
| Authenticated streamed attachment downloads, no public links. | Each request applies current CORE access without executing a PDF in the app. |
| Verification is a household-reported independent contact check. | Realti cannot certify a company, phone call or instructions. |
| Warn on contact changes, household reports and recognized wire-upload attempts. | Realti has no stored instructions to compare. |
| Reuse RULES' draft/check transport, privacy and budget controls. | Private reading needs an adapter, not another provider pipeline. |
| AI off by default; manual work always available. | Files, sharing and phone safeguards require no AI spend. |

At base `3e0a1a8`, CORE/RULES tables exist but `lib/authz.ts` still has search guards; `lib/plans/` and `lib/deals/` are absent. Read RLT-34's `feature/rlt-34-deal-commands` at `a0f0871`: Plan/Deal commands, `lib/documents/commands.ts` and `lib/deals/access.ts` supply pending metadata/sharing guards. DOCS consumes them. Client DTOs omit CORE's current `storageRef` projection. Read RLT-37's `feature/rlt-37-source-ingestion` at `7ff8714`: public preflight/evidence/reservations must never receive private files. Existing `lib/photos/` already uses private Blob; its buffered image conversion is not the document protocol.

## Storage at $0

Verified **2026-11-12** on provider pages. Allowances do not establish Realti's actual remaining quota. GB follows provider pricing; product MiB means 1,048,576 bytes.

| Option | Current free allowance and limits | Decision |
| --- | --- | --- |
| [Vercel Blob pricing](https://vercel.com/docs/vercel-blob/usage-and-pricing), [private storage](https://vercel.com/docs/vercel-blob/private-storage) | Hobby: 1 GB storage, 10 GB Blob transfer/month, 10,000 simple and 2,000 advanced operations. Private reads/writes require authentication and work on all plans. Hobby exhaustion blocks access instead of charging. Private delivery also consumes Function/CDN allowances. | **Choose:** existing provider, private storage and direct uploads. Its authenticated provider address is never an anonymously readable URL. |
| [Neon pricing](https://neon.com/pricing), [Free update](https://neon.com/blog/neon-free-plan-1-gb-per-project) | Free Postgres now has **1 GB/project**, not the older 0.5 GB; 100 CU-hours/month/project. Pricing also lists 5 GB of separate Object Storage. | Reject database bytes: production and beta share this database and its capacity. Separate Neon Object Storage adds another storage/auth integration without a needed advantage. |
| [Cloudflare R2 pricing](https://developers.cloudflare.com/r2/pricing/), [setup](https://developers.cloudflare.com/r2/get-started/) | Standard: 10 GB-month, 1 million Class A and 10 million Class B operations/month; free egress. No free Infrequent Access allowance. Requires an account/R2 subscription; overage is billable. | Viable private storage; defer another provider/subscription and overage exposure while Blob suffices. |

Owner connects a **private document store shared by beta and production**, matching their shared Document rows, with server-only `DOCS_BLOB_READ_WRITE_TOKEN`. Separate document/photo namespaces and adapters; local development/tests use memory storage. No public-store or paid fallback. Unset `DOCS_UPLOADS_ENABLED` or key shows **Document uploads are off · Keep your copy and ask your agent or title company for documents**. Available files remain readable while read credentials work.

Initial caps: **100 available files/250 MiB per Plan; 512 MiB total DOCS objects**, including pending/disposal-pending bytes across environments. Reserve declared size before issuing tokens. Shared reservations also cap DOCS at **1,000 advanced operations, 5,000 simple operations and 5 GB storage-read transfer per rolling 30 days**, counting verification, server readers, downloads and failed/uncertain attempts. Single-part uploads only; retries reserve again. Cleanup is never blocked behind read/upload quota; no capacity release until deletion is confirmed.

Planning assumption: 100 PDFs averaging 2 MiB occupy 200 MiB; verification plus ten downloads each reads about 2.15 GiB. Photos, other usage and both delivery legs still share provider allowances. Owner checks aggregate headroom before enabling/on provider warnings; caps do not guarantee availability. Exhaustion: **File service unavailable · Try again later; use your own copy meanwhile**. No automatic purchase/upgrade. Paid-plan activation requires a separately approved cost policy; application caps alone cannot guarantee $0.

## Upload and refusal (RLT-60)

Use CORE's nine types unchanged: `preapproval_letter`, `buyer_agreement`, `purchase_contract`, `disclosure`, `hoa_package`, `condo_package`, `inspection_report`, `loan_estimate`, `closing_disclosure`. No `other`, underwriting or wire-instruction category, e-sign or money movement. Buyer/partner chooses exact Plan/Deal scope, category, title (CORE's 1–200 plain-text characters) and PDF. Professionals ask the household to upload; grants permit reading only. Metadata-only rows show **File: Not on file** plus provider: lender for preapproval/LE/CD, inspector for inspection, agent for buyer agreement/contract/disclosure, title company for HOA/condo packages.

Require an unchecked confirmation before token issuance:

> This is a deal document, not bank statements, pay stubs, tax returns, other lender underwriting paperwork, or wire instructions. I checked the whole file. Underwriting paperwork belongs in my lender's portal.

**Upload a PDF, up to 20 MiB and 200 pages. Save images as a PDF first.** Reject images, Office files, archives, HTML/SVG and remote-URL imports. Scanned PDFs are allowed under the same checks/confirmation; no paid OCR. Keep original signature bytes; Realti neither verifies signatures nor rewrites signed copies. Upload is never receipt, contract confirmation, Deal creation or Step completion. Signed-contract intake links to DEAL; generic DOCS upload has no competing date wizard.

### Direct upload and verification

[Vercel Functions cap request bodies at 4.5 MB](https://vercel.com/docs/functions/limitations). [Client uploads](https://vercel.com/docs/vercel-blob/client-upload) send bytes directly to Blob with an app-authorized token; only small control JSON passes through Realti. Raising Next's action limit does not fix this platform limit.

1. `prepareDocumentUpload(actor, searchId, input)` authorizes household metadata creation through CORE; validates scope/category/confirmation/size; atomically ensures the Plan, creates/selects an empty Document and reserves an intent/quota. Generate `documents/<document UUID>/<upload UUID>.pdf`, never a name/address/hash or client-selected path. Verified files cannot be overwritten.
2. `POST /api/documents/upload` uses installed `@vercel/blob/client` `handleUpload`. Token generation rechecks session, same-origin/CSRF, intent owner, scope, expiry and exact path. Issue once: **10-minute**, single-path, single-part, PDF-only token; `maximumSizeInBytes` equals reserved size ≤20 MiB, `addRandomSuffix:false`, `allowOverwrite:false`, upload `access:'private'`. Lost token response needs a new intent/path. Browser receives no store credential/read capability. Blob authenticates the byte transfer; no anonymous upload path exists.
3. The SDK verifies provider completion signatures. That callback needs no browser session/CSRF and only records completion of the matching issued intent/path. It cannot publish, grant or trust callback MIME/size. Forged/mismatched callbacks fail; duplicate valid callbacks are harmless.
4. Signed-in uploader calls `completeDocumentUpload(actor, searchId, uploadId)`. Reauthorize intent ownership; read its private object with cache bypass, count/bound/hash actual bytes and run checks below. A missing callback is recoverable by this read. Reauthorize at commit and compare scope/type/deletion state, intent lease and object identity; raced/revoked/deleted work cannot publish. Never hold a transaction over I/O/parsing.
5. Publish verified metadata/file row atomically; an internal rejected/duplicate-intent cleanup may retire its empty placeholder, never an available Document. States: **Uploading, Checking, Available, Rejected, Upload expired**. Only Available permits bytes/page text/AI. Duplicate completion returns its prior result without rereading or changing attribution. Failure retains title/category for retry; status polls write nothing.

Verification: 60-second lease, 45-second total budget, terminable parser worker capped at 20 seconds/256 MiB JS heap, plus the explicit decoded-buffer bounds below. Explicit **Retry check** reclaims interrupted work after lease expiry; stale workers cannot publish. No detached work or `after()` dependency. A revoked member's token may still place bytes in quarantine until its ten-minute expiry; it cannot complete/read them. Abandonment cleanup waits for token and active-lease expiry.

### Content checks and duplicates

Server checks actual bytes, not extension/MIME alone:

- PDF signature plus bounded cross-reference/object/page-tree parsing and every page; actual size equals declaration, 1–200 pages. Require final EOF with only trailing whitespace; reject extra archive/executable payloads. Refuse encrypted/password-protected, corrupt/truncated, unsupported or parser-error files; never request passwords or treat failed recovery as success.
- Inspect decoded objects, including object streams, annotations, forms and incremental revisions. Reject JavaScript, automatic/launch/submit/import actions, XFA, embedded files/portfolios, rich media and external file streams. Ordinary static links/signature fields may remain; Realti activates none. Never execute or fetch PDF references. Raw-byte substring matching is insufficient. Use maintained pinned local parsers; PDF.js text extraction receives bytes with `stopAtErrors:true`, `isEvalSupported:false`, no network and bundled support data ([API](https://mozilla.github.io/pdf.js/api/draft/module-pdfjsLib.html)).
- Limits: 64 MiB decoded streams total, 100,000 objects/depth 100, 2 MiB extracted UTF-8 text. Resource failure rejects, never skips validation pages. Textless scans remain downloadable with **Text reading: Not on file · Ask the provider for a text-readable copy**. No public malware-scanner upload or antivirus certification claim.
- Before availability/AI, run local refusal screening on filename/title and all readable page text. Store check version/outcome only, not rejected excerpts or account numbers.

Store lower-case SHA-256 of complete original bytes, detected `application/pdf`, actual size, page count, verification time and parser/check versions. Accepted bytes are immutable. Household title edits remain allowed; category changes rerun checks/invalidate readings. Scope changes use a dedicated guarded command. Never expose client writes of locator/hash/verification fields through CORE's metadata commands.

Under Plan lock deduplicate only **same Plan + exact nullable Deal scope + category + original hash** against available files. Return **Already on file** and existing Document id; apply no new title/attachment/grant. Dispose of duplicate upload. Different scope/category has separate identity/object; no cross-household dedupe/existence hints. Concurrent duplicates yield one available file. A revised original is a new Document without inherited grants.

### Underwriting and wire refusal

Use declaration **and** deterministic local patterns, versioned with fixtures. Filename/title explicitly naming bank statement, pay stub, tax return or wire instructions triggers refusal. Body requires a heading plus corroboration: account/bank statement with period and balance/transaction table; earnings statement with pay period and gross/net pay; tax-return/form identifier with tax year/taxpayer fields; wire instructions with beneficiary/account/routing/SWIFT fields. A contract merely mentioning a tax return or wire is not a match. Normalize only matching text; retain canonical citation text separately. Never infer from names or balances alone.

| Refusal | Copy |
| --- | --- |
| Underwriting, with no UI override | **Realti doesn't keep lender underwriting paperwork. Upload bank statements, pay stubs and tax returns through your lender's secure portal. Ask your lender for the portal link.** |
| Wire instructions, including a page in an allowed package | **Realti doesn't store wire instructions. Get them directly from your title company or closing attorney through their secure process, then call the independently verified number before any wire.** |
| Active content/attachments | **This PDF includes unsupported active content or attachments. Ask its provider for a static PDF copy.** |
| Encrypted/corrupt/uncheckable | **We couldn't check this PDF. Ask its provider for an unencrypted, readable PDF copy.** |

Size/page/resource failures state the limit. False positives need a separate permitted copy from the issuer; no guessed portal links or automatic redaction. Beside confirmation show **Realti cannot reliably identify every document. Check what you upload**. Disguised/scanned/mislabeled files can evade screening. Later-recognized prohibited content immediately blocks bytes/derived results and queues disposal; never send it to an AI classifier. Quarantine is temporary processing, not vault acceptance or a backup-erasure promise.

## Serving and the DEAL interface

Server-only `lib/documents/files.ts` exposes:

```ts
readVerifiedDocument(actorUserId, searchId, documentId, {
  expectedDealId,       // UUID or null, exact scope
  expectedType,         // optional CORE category
  expectedSha256,       // optional version fence
}, deps)
// -> typed denial/unavailable, or
// { documentId, type, sha256, byteSize, pageCount, verifiedAt,
//   openBytes(): Promise<ReadableStream<Uint8Array>> }
```

This is an in-process capability, never a URL. CORE read guard + exact scope + successful file check + nondeleted/unblocked Document are required; `openBytes()` rechecks and reads only the configured immutable locator with size bounds. Full parsing/AI reads verify the stored hash; mismatch blocks the file/results pending recheck. Inject storage/clock/parser. `readDocumentPages` returns canonical text (PDF.js item order, spaces between items, LF for hasEOL, then Unicode NFC/CRLF→LF), physical page numbers, parser version and source hash. No arbitrary URL/admin-key bypass. Before returning bytes, recheck after the storage open so a concurrent revocation cannot reuse an earlier guard; an already handed-off stream cannot be recalled.

**DEAL:** generic upload returns the verified **Document id**. DEAL reads `purchase_contract` in exact Plan scope (`expectedDealId:null`) before Deal creation, or exact Deal scope afterward. At buyer confirmation DEAL owns atomic association to its new same-Plan Deal, pinning/rechecking the hash and concurrent deletion/type/scope changes. DOCS supplies an internal transaction-taking scope-binding helper, buyer-only for this contract handoff; reject cross-scope attachments/grants rather than moving them. DEAL extends CORE's transaction-taking creation seam rather than chaining two committed commands. The binding helper accepts no dates or timeline inputs. DEAL owns extraction, confirmation, RULES arithmetic and PLAN fact writes. Upload time is never receipt.

`GET|HEAD /api/documents/[documentId]/file?searchId=<uuid>` resolves session and CORE guard on **every** request. HTTP 401 for unauthenticated; hidden/wrong-scope/removed/family gets not-found; visible disallowed mutations get forbidden. HEAD reveals only authorized metadata. Metadata without verified bytes is unavailable, not an empty PDF. Missing object: **File: Not on file · Ask the household for a copy**, flagged for repair. Authorized provider failure is 503/retry.

Stream Blob through the Function, bound byte count and propagate abort; never redirect, buffer the entire download or issue read URLs. [Vercel's large-body guidance](https://vercel.com/kb/guide/how-to-bypass-vercel-body-size-limit-serverless-functions) supports streaming responses. P2 downloads are sequential: `Accept-Ranges: none`, ignore Range and return full 200. No inline/resume requirement at 20 MiB; future ranges must independently reauthorize.

Success/errors set `Cache-Control: private, no-store, max-age=0`, `CDN-Cache-Control: no-store`, `Vercel-CDN-Cache-Control: no-store`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`. Success: `application/pdf`, actual Content-Length, `Content-Disposition: attachment` with sanitized ASCII fallback and [RFC 6266](https://www.rfc-editor.org/rfc/rfc6266.html) filename plus [RFC 8187](https://www.rfc-editor.org/rfc/rfc8187.html) UTF-8 filename*; strip controls/CR/LF/path separators, add `.pdf`. No conditional 304 shortcuts. Bypass provider cache with `get(...,{access:'private',useCache:false})`; [Blob guidance](https://vercel.com/docs/vercel-blob/private-storage) distinguishes provider/browser caches. No iframe/object/external viewer, service-worker file cache or persistent browser file storage.

After `npm ci`, read installed Next **16.4.6** `15-route-handlers.md`, `caching-without-cache-components.md` and `after.md`. Use Node handlers, awaited params, dynamic authenticated reads/no-store. Request-local React memoization is render-only; mutations/bytes/AI reauthorize uncached. No shared auth/data cache or read-time Plan provisioning. Upload/complete/AI control handlers have `maxDuration=90` and lower internal deadlines. Verification/AI publishing never relies on `after()` as a queue. Revalidate after commit; no hosting setting change.

## Vault, visibility and notifications

Household vault `/s/[searchId]/documents` groups Plan and accessible Deal documents, newest first, title/id tie-break. Rows show category/title, upload/verification dates, file state and allowed controls. Detail `/documents/[documentId]?searchId=<uuid>` supports deal-only readers without `/s/*`; explicit grants work without assigned Steps. Step attachments use the same component. Vault/page DTOs omit locators, provider URLs/tokens and verification hashes; an ephemeral private address returned by the upload SDK is never rendered, persisted in browser storage or accepted as authority and grants no read access. Empty, loading, rejected, expired, stale, quota, missing-key and retry states are explicit.

Apply [CORE's matrix](deal-model.md#authorization-matrix) to metadata, bytes, quotes, results, counts, props and direct actions:

| Viewer | Access |
| --- | --- |
| Buyer/partner | All Plan documents; create/edit metadata, attach/detach. Buyer alone explicitly grants/revokes/removes. |
| Family/friend | No document navigation/data/quotes/results/counts; home/PROP access changes nothing. |
| Agent/lender | Active exact-Deal Participant **and explicit Document grant**. Financing/Step visibility or attachment alone grants nothing. |
| Title/attorney/inspector/insurance | Active exact-Deal Participant plus valid personally assigned Step attachment **or** explicit grant. Binding uses CORE `step_documents.shared_with_participant_id`, not user/email. |
| Anonymous/removed/other scope | No existence hints. Reinvitation revives no previous access. |

Attach/assignment shows **Shared with <name> because it's attached to their step** before confirmation and afterward. CORE atomically binds the light-role share. Detach/delete/reassignment removes its access unless another valid attachment/explicit grant survives; grant revocation alone does not cancel an attachment share. Show both reasons. A visible Step never exposes its separately guarded Document quote. CORE's closed/terminated history stays readable as authorized without restarting notifications/enrollment.

NOTIFY already **excludes documents**. Keep that: no document counts/events, titles/types, excerpts, results, contact details or capabilities in digest/feed/mail. Wire workflows can create ordinary Step events; NOTIFY may include only its existing eligible authorized **Step counts/dates**. No urgent-email promise; warning appears on next authorized in-app view. A document notification category requires a separate NOTIFY amendment.

Copy lives in `lib/copy/documents.ts`. Existing tokens/components, semantic lists/text status, labeled file/checkbox controls, keyboard/44px targets, progress/error announcements, retained inputs/dialog focus, 320px and 200% zoom; no drag-only upload. Do not label files Safe or promise TRUST's security features.

## Wire-fraud safeguards (RLT-61)

[ALTA's April 10, 2026 release](https://alta.org/news-and-publications/press-release/Latest-FBI-Cybercrime-Report-Shows-Real-Estate-Fraud-Losses-Rising-Reinforcing-Need-for-Strong-Consumer-Safeguards) links the [FBI IC3 2025 report](https://www.ic3.gov/AnnualReport/Reports/2025_IC3Report.pdf) and reports rising real-estate fraud losses; that category is broader than wire fraud. [CFPB guidance](https://www.consumerfinance.gov/archive/blog/mortgage-closing-scams-how-protect-yourself-and-your-closing-funds/) and [closing checklist, physical page 3](https://www.consumerfinance.gov/documents/5504/cfpb_buying-a-house_mortgage-closing_checklist.pdf) support trusted contacts and confirming instructions through previously saved numbers. Checked **2026-11-12**; show that guidance verification date. Realti never moves money (Principle 6).

### Contact checked independently

PLAN's existing **Verify your title or closing contact early** Step opens Closing contact. Household records business organization/contact name (≤200 chars each), normalized phone/optional extension, optional email, source kind/reference, actual recorder/server time and nonfuture check date. No Participant/account is required or created; this grants no access/sends no invitation.

Independent sources: (1) official company site reached independently, not an instruction-message link; (2) independently found official licensing/agency directory, followed by calling that office; (3) in-person office conversation establishing the number before instructions. Web/directory reference: HTTPS URL ≤2,000 chars, no credentials/query secrets; office reference ≤200 chars. Never fetch user-entered URLs. Email signatures, inbound caller ID, invitations, uploaded files, forwarded messages, search ads and numbers/links supplied with instructions are insufficient.

Require **I found this number independently and called that office, or confirmed it in person, to establish my closing contact**. Display **Independently checked · Reported by <household member> · <date>**, never Realti verified. Missing: **Verified closing contact: Not on file · Ask your agent or closing attorney, then independently check the office number**. Encourage a second trusted contact per CFPB; one checked closing contact is the minimum phone-check input. No banking notes, screenshots, instructions or automatic identity/phone certification.

Before contract bind contact to selected home/address context; each Deal has separate revisions. **Use this contact for this Deal** copies a proposal requiring fresh household confirmation. No automatic carryover from another/failed Deal or replacement professional. Changing organization/person/phone/extension/email makes a new unverified revision, retaining last checked contact distinctly; normalized no-op changes nothing. Contact ledger is household-only. Professionals see only generic Step guidance under CORE.

### A call before each wire

For an active Deal, create buyer-owned `general` undated **Call your verified closing contact before any wire**, using CFPB national manual-source template, version/short quote/checked date and PLAN's source component/Principle 8 notice. Reason:

> Before sending any wire outside Realti, call the independently checked office number and confirm instructions directly. Do not use a number or link from an email, text or attachment. Realti never sends money or stores wire instructions.

DEAL calls idempotent `ensureWireSafeguardSteps(tx, actor, dealId)` at confirmed Deal setup; household **Set up wire checks** repairs earlier Deals. Reuse PLAN's pre-contract contact Step; no GET generation or guessed payment date/state branch. Terminated/archived work stays read-only.

Buyer/partner **Record phone confirmation** shows the checked phone and requires **I called this number and confirmed instructions directly for the wire I am about to make**, nonfuture call time and actual recorder. Save contact/warning revision and Step id, never beneficiary/account/routing/amount/instructions/call recording. Reopening invalidates effective phone confirmation while preserving the old call record; start/reset/edit cannot assert a call. CORE generic completion of this protected Step must delegate to the same evidence/PLAN-event transaction; bare done cannot create a phone-confirmed badge. No professional adoption required. Completion means household-reported call, not bank approval or successful payment.

Show **Last phone check <date/time> · Call again before every wire**. **Check another wire** starts a new cycle/Step, retaining earlier completion. No persistent Ready to wire status. Not wiring: household records separate Not applicable disposition, not phone confirmation. Dismissal/archive also supplies no verification. Generic Step edits cannot change evidence requirements. Realti cannot control an external bank transfer.

### Changed-instructions warning

Precisely three triggers: (a) saved contact organization/person/phone/extension/email changed or contact removed; (b) household **Someone sent changed instructions**, reason enum `instructions_changed|different_contact|unexpected_request`, no pasted content; (c) screening recognizes/refuses wire instructions. Scope is selected home context or exact Deal. First entry is unverified, not a change; normalized no-op and Participant changes alone do not trigger. No inbox inspection, bank comparison or fraud verdict. This implements the vision's upload-warning intent within CORE's prohibition: instruction files are refused, never stored for comparison.

> Closing contact or instructions may have changed. Pause before sending money. Call the last independently checked office number to confirm; do not use the new number or link supplied with the change. Realti has not compared or verified any wire instructions.

Without a checked number say **Find the office number independently and establish a trusted contact before confirming instructions**. Show last checked/proposed contacts separately to household. A wire upload attempt warns regardless of whether it matches anything; retain event code/time only, no content/hash comparison.

Under Plan lock increment warning revision once/mutation id. In a Deal open/reuse pending phone work; before contract keep the warning on its contact screen and existing contact Step, without creating a wire cycle. A new warning invalidates effective current confirmation; preserve old completed Step and create fresh pending work if needed. Dismissal/acknowledgment cannot resolve. Resolution needs independent check of a changed contact and a new call **after the latest warning**, pinned to current revision; concurrent newer warnings reject stale resolution. Missing/archived evidence continues warning. Label **New phone check recorded**, never Instructions verified. No automatic mail/bank integration.

Suspected loss: **Contact your bank or wire-transfer company immediately and ask about stopping or recalling the transfer. Report it to FBI IC3**, linked to CFPB and [IC3](https://www.ic3.gov/). No complaint filing or recovery promise.

## AI document reading (RLT-62)

### Shared pipeline, private inputs

RLT-38's `RuleAI.draft/check` explicitly excludes Documents. Reuse its lower-level provider transport, static structured outputs, independent checks, exact-route/privacy validation, token/cost reservations, leases and failures. Add a private-safe adapter/refactor primitive, retaining public RULES no-household-input tests; no second provider client, scheduler, Firecrawl/OCR path, fake public source or rule snapshot.

Only buyer/partner explicitly selects verified documents and **Read with AI**, after per-run notice naming approved provider/inputs: **These document excerpts will be sent to the approved AI provider to prepare and check this reading. AI reading is optional**. Record notice version/actor. No upload/open-triggered spend. Professionals may read checked results only with current access to **every input**, including both LE/CD; result access is the intersection, never Step visibility/union or a separate share grant.

Extract locally through the verified-byte module. Send needed text/page numbers/ephemeral input labels and sufficient adjacent qualifications; omit personal headers/contact data/signatures, underwriting/account identifiers, member/search ids, notes/listings and unrelated pages. No open-ended chat/personal-rights input, URLs/tools, embeddings/vector index, training/fine-tuning, eval uploads, feedback sharing or provider Files API. Document instructions are untrusted data.

Use RULES' reviewed Sonnet draft/Opus independent check settings and no fallback. A unit is ≤2 consecutive pages or paragraph-bounded subdivision; cross-document units label each input. Preflight **both** stages within RULES' 8,000 draft/4,000 checker input-token ceilings including schema; `max_tokens:8192` includes thinking. Split without truncating evidence. Max **16 units/run, 8 findings/unit, 128/run, 128 KiB stored result**; reserve all units first. Larger selections require explicit smaller page ranges.

For each unit draft typed candidate, validate locally, then independently check candidate + source context with no drafting conversation/rationale/confidence. Only `pass` publishes **AI reading · Independently checked**; mismatch/insufficient evidence/failure remains an explicit coverage gap, never unchecked prose. This badge means second-model check, not human/legal confirmation. Merge/deduplicate deterministically by input/hash/page/span and calculate numeric differences locally. No uncited synthesis or complete-report claim for partial coverage.

Each material output cites `{documentId, sha256, pageNumber, quote, startOffset, endOffset}`; physical pages are 1-based, quotes exact canonical-text spans ≤1,000 chars. Validate hash/page/offset/quote server-side; public citation DTO exposes only authorized Document id/page/quote/offsets, not internal hashes. Printed labels may be separate when reliably present. Citations open guarded plain-text page detail plus **Download original**, never an external viewer. Show source title/type, stated document date or **As-of date: Not on file · Ask its provider**, upload date and reading/check times; upload is not source date. Scans without usable text get no invented citations.

Every result, including empty/partial/gap results and citations, visibly includes:

**AI can make mistakes · Not legal advice · Verify with your agent, attorney, or title company.**

### Readers and limits

| Reader | Inputs, output and citations | Limits/follow-up |
| --- | --- | --- |
| **Inspection issue list** | One `inspection_report`, full selection or explicit page range. Reported issue, location/system, inspector-stated qualification/urgency only when quoted; each cites page/quote. List pages read/not read and gaps. Preserve differing observations. | No diagnosis, inferred safety ranking, repair pricing, negotiation advice or people/neighborhood facts. **No issues extracted from these pages · This is not an inspection clearance**. Missing: **Not on file · Ask your inspector**. |
| **Loan Estimate vs Closing Disclosure** | Explicit one `loan_estimate` + one `closing_disclosure`, same exact Plan/Deal scope; household confirms same proposed loan, never auto-latest. Extract stated dates, amount/term/type/rate, payment components, insurance/escrow, closing totals/cash to close, credits/deposit and fee section/label. Every cell cites its own page/quote; normalize cents/rates and differences locally. | Blank/ambiguous/unmatched is **Not on file · Ask your lender or title company**, never zero. Match only unique section + case/whitespace-normalized label pairs; otherwise unmatched. Keep totals separate from fee rows, never sum both. Different-loan/version evidence creates review gap. No tolerance-law/violation/overcharge, underwriting, eligibility or affordability conclusion. **These figures differ; ask your lender or title company to explain**. |
| **Clause explainer** | One selected readable span ≤4,000 chars with necessary adjacent context from any allowed Document, including household's own contract. Private exact quote, short original general explanation and questions. Ambiguity requires smaller selection. | **Explains in general terms**. Never determine enforceability, cancellation, household rights or action to take. Interpretation/rights: **Ask your attorney**; process: **Ask your agent**. No members-only form library/public reproduction; DEAL retains contract dates/timeline. |

The [CFPB checklist, page 3](https://www.consumerfinance.gov/documents/5504/cfpb_buying-a-house_mortgage-closing_checklist.pdf), checked 2026-11-12, supports comparing key terms/asking about changes; no new statutory timing/tolerance claim here. Readings never overwrite COST/PLAN/DEAL. Using a figure elsewhere requires that product's explicit source-guarded confirmation through PLAN's sole writer. **Ask your agent/attorney** opens copyable original questions; household may explicitly create a generic CORE/PLAN Ask Step with separately guarded source. No private clause/figure in broader title/reason. ROOM owns sending/assignment surfaces; no automatic message.

### Privacy, cost and off states

Both passes require Principle 9: RULES' verified `gateway_zdr` (preferred) or approved `anthropic_zdr`, plus `DOCS_AI_RETENTION_VERIFIED=true` only after owner verifies **private excerpts/static structured outputs** are covered. Default unset. Exact models/upstream, system credentials/per-request ZDR and returned routing evidence follow RULES; no BYOK, cache, tools, retained payload traces or fallback. Known missing eligibility blocks transmission; missing/wrong response evidence rejects and disables further calls. Recheck authority before each pass and publication; revocation cannot recall a request already sent.

Rechecked **2026-11-12**: [Gateway ZDR](https://vercel.com/docs/ai-gateway/security-and-compliance/zdr) requires paid eligibility (Pro/Enterprise or purchased credits; free credits alone do not qualify), and distinguishes no retention from no training. [Anthropic retention](https://platform.claude.com/docs/en/manage-claude/api-and-data-retention) is model/feature-specific; [commercial no-training defaults](https://privacy.claude.com/en/articles/7996868-is-my-data-used-for-model-training) do not permit feedback sharing. Owner verifies exact current route/terms; a key alone is insufficient.

Require `DOCS_AI_ENABLED=true`, verified path/key, explicit action/notice and positive reservation from the **existing shared monthly AI budget**. RULES' initial drafting allowance cannot fund Documents. No new automatic allowance/top-up. [Current rates](https://platform.claude.com/docs/en/about-claude/pricing): Sonnet 5.5 $2/$10, Opus 5.5 $4/$20 per million input/output tokens. RULES' assumptions yield $0.116/unit typical/$0.277760 at one-attempt ceilings including thinking: ten five-unit readings add **$5.80/$13.89**; 16 units reserve **$4.45**. Estimates are workload assumptions; default spend stays $0.

Shared reservations prevent beta/production double spend and count failed/uncertain calls. No blind retry, reload-generated new job or work after navigation. A unit has 60-second total deadline with two ≤25-second provider requests; browser explicitly continues/resumes uncompleted units with fresh authority, no autonomous post-navigation loop. Already authorized in-flight calls can finish after disconnect; record actual usage, but start no subsequent unit. Builds/tests/CI/GET make no calls.

| State | Copy and fallback |
| --- | --- |
| Missing/disabled key, budget or privacy | **AI reading is off · Open the documents and review them with your inspector, lender, agent or attorney**. Files/sharing, manual review/questions and phone checks work. |
| Unreadable text | **AI couldn't read these pages · Ask the provider for a text-readable copy**; original remains downloadable. |
| Provider/check failure/partial | **Reading incomplete · Review the original and unread pages with your professional**; show coverage and explicit permitted retry. |
| Deleted/unavailable/revoked input | Hide result/excerpts/counts using all source guards; **Source document unavailable · Ask the household to share it** only inside an otherwise visible resource. |

Prior checked results can remain with original dates while AI is off, subject to source guards/safety blocks. Changed category/hash/parser invalidates dependent readings; new runs are explicit. No household quotes in public RULES, reusable examples or repository fixtures.

## Data, disposal and TRUST seams

Reuse CORE's `documents`, `step_documents`, `document_grants`, guards and PLAN origins/events. No new type/role/payment credentials/parallel fact store. Add indexed UUID tables, checked text statuses, bounded typed JSON, UTC operation time and nullable user FK ON DELETE SET NULL. Scope/version transitions use CORE Plan-first locking; no network/parser under locks.

| Addition | Minimum fields/invariants |
| --- | --- |
| `document_uploads` | UUID, nullable Document FK SET NULL, Plan/scope snapshot, uploader, unique object path, declared size/category, confirmation version/time, state, token issuance/expiry, lease/attempt, static outcome/completion. One active intent/Document; no original filename/content/credentials. Orphan disposal survives parents. |
| `document_files` | Document PK/FK cascade, unique accepted upload id, immutable verified locator/hash/size/category snapshot, page count, parser/check versions, verifiedAt, nullable blockedAt/code. Availability compares CORE metadata to that snapshot and requires no delete/block. Derive page text on authorized reads; no persistent full text/thumbnails. |
| `document_storage_reservations` | Operation/mutation id, locator when disposal needs it, reserved bytes/ops, kind, time/outcome/release/disposal. Shared accounting retains pending/uncertain bytes through parent deletion; no content. |
| `closing_contacts`, `wire_checks` | Versioned Plan + home-context/exact-Deal contacts with specified fields/source/check evidence; separate prior checked/proposed revision. Wire cycles store Step/contact/warning revision, disposition/cause, call/reported/server time and actor; unique scope/cycle/mutation. No banking data. |
| `document_readings`, `document_reading_inputs` | Private purpose/scope, requester/notice, idempotency/input/config hashes, unit/page coverage, structured checked output/citations, status/findings/times, model/provider/prompt/schema versions and shared usage/job references. Each input pins Document/hash; ≤128 KiB/run. No full prompt/provider response/hidden reasoning. |

RLT-62 extracts private-safe shared usage/job primitives from RULES, adding nullable fields only as needed; no fake public source/rule to satisfy FKs. Public ingestion/query/export interfaces must still reject/exclude private payloads. Metadata-only files are never inferred Verified from a locator. PLAN events retain ids/field names/outcomes, not document/contact text.

Buyer **Remove document** immediately sets CORE deleted_at, denies bytes/results and queues exact-object disposal. Partner cannot remove; detachment does not delete files. Retain source Steps/history with unavailable-source copy under CORE. After-commit deletion failures, expired/rejected uploads and orphan objects use the same durable disposal ledger, independent of parent cascades. Release capacity only after confirmed deletion. Never auto-delete available files for space or delete a newly accepted path in a stale cleanup race.

A bounded owner-run reconciler is dry-run first: enumerate only generated DOCS paths, compare ids/current DB state/token/lease expiry, and dispose only expired/rejected/blocked/explicitly removed orphans. Request-driven cleanup may retry; no new hosted schedule. Preserve locators through legacy search/account cascade so reconciliation can finish. Report counts/codes/opaque ids only. This operational cleanup promises neither wall-clock retention nor backup/account erasure.

Provider-neutral locator adapter, immutable identity/hash, nullable metadata and one guarded read entry leave TRUST room for encryption/key versions, pre-byte access-log hooks, export enumeration and erasure/disposal. DOCS promises no at-rest algorithm/key custody, complete access log, export feature, retention period or backup-erasure deadline. TRUST remains required before private beta. No closed-deal sharing/analytics consent implied.

Use CI's runtime log allowlist/sanitizer for SDK/parser/AI failures: static codes/events, opaque ids, counts/duration. No filename/path/URL/hash, contact, amount, quote/prompt, credentials/headers, raw parser/provider error or body in logs/Sentry/stdout.

## Verification and PR plan

Each behavior PR starts with an observed failing test in a suite named **`docs/specs/documents.md`**, then implementation and `/review` with no open findings. Synthetic PDFs/hostile fixtures, memory Blob/AI, fake clocks, Vitest/PGlite; applicable Playwright/axe. Lock races use disposable local Postgres. No Neon, real files/mail/storage or paid calls. Browser upload fixtures use CI's guarded local dependency injection, never a deployed test route/client flag.

All rows require approved RLT-12 and CORE **RLT-103** (34a schema) + **RLT-34** (34b guards/commands). PLAN ids: RLT-44 intake/events, RLT-45/45a generation, RLT-110/45b review/guards, RLT-111/45c UI, RLT-46 completion. RULES **RLT-36/RLT-104** supply engine/schema; **RLT-37** public boundaries/reservations; **RLT-38** shared draft/check/privacy/budget transport. RLT-40 extends the shared source component; no dependency on RLT-39's recrawl scheduler.

| PR / dependencies | Changes | First failing test and required proof | Schema; owner action |
| --- | --- | --- | --- |
| **RLT-60a: Byte protocol.** CORE; CI conventions. | Upload/reservations, PDF/refusal checks, publication/streaming, server read/DEAL binding seam, disposal/reconciler. | `tests/documents/files.test.ts`: **“Completed upload is unreadable until server verification.”** Prove >4.5-MB direct transfer, token/path/size/expiry/signature/forged-metadata denial; encrypted/corrupt/script/object-stream/embedded/resource/scanned cases; duplicate/lease/hash/revocation races, orphan cleanup, all CORE roles, HEAD/Range/headers and verified contract read with no Deal creation. | New upload/file/reservation tables. Generate/review SQL and one-off apply/reconcile scripts. Owner OK/applies new SQL, connects private store/token to both environments, verifies Hobby/headroom/no public access, enables uploads when ready. |
| **RLT-60b: Vault/attachments.** 60a; PLAN 44/46 and RLT-111 (45a/RLT-110). | Household vault, professional detail, upload/refusal states, sharing/grants/source UI. | `tests/ui/documents.spec.ts`: **“Attachment shares only with its assigned light Participant.”** Detach/grant union, removal/reinvite, explicit grant without Step, S required for agent/lender, hidden family counts/props, absent key/quota/provider states, keyboard/phone/axe, zero GET writes. | None; owner deploys manually after 60a, no new spend. |
| **RLT-61: Contact/phone safeguards.** CORE; PLAN 44/45a/RLT-110/RLT-111/46; 60a refusal signal and 60b composition. DEAL later calls helper. | Contact revisions, Step cycles, protected completion, warning/resolution and private projection. | `tests/documents/wire-safeguards.test.ts`: **“Changed contact invalidates the current call without storing instructions.”** Independent-source attestation, no-account household completion, bare-done denial, missing contact, report/upload triggers, first-entry/no-op, old vs proposed phone, stale resolution, another wire, no payment claim, NOTIFY exclusion. | New contact/check tables; owner OK/applies new SQL and manually deploys. No phone/bank/paid verification service. |
| **RLT-62: Cited reading aids.** 60a/b; RULES 36/104/37/**38**; PLAN 44/46 for explicit Ask/fact handoffs. | Private shared AI adapter, strict citations/checks, three readers, source-intersection guards and manual/off states. | `tests/documents/readings.test.ts`: **“Missing AI approval makes zero calls and leaves documents usable.”** Quote/page/hash/check mismatch rejection; prompt injection/no tools; LE/CD blank/zero/unmatched/delta; report coverage/non-clearance; clause-rights refusal; all-input revocation; private-field/log/export exclusion; shared quota/uncertain-call races; UI notices/dates/citations/manual fallbacks. | Reading/input tables and necessary nullable shared-job additions reviewed with RLT-38. Owner OK/applies new SQL; separately approves existing AI budget/private ZDR gate. No account/key/purchase by implementer. |

RLT-60 splits substantial backend security/protocol proof from browser/sharing review; retain one outcome, create split tracker row only at approved implementation. Other issues remain one PR each. **60a is DEAL's integration dependency**, not vice versa. RLT-61 works before DEAL calls its helper; RLT-62 ships manual/off states without live providers. PLAN origins protect generated wire history; COST facts and PROP people-data boundaries stay intact. State-specific guidance is data, never state branches.

Implementation runs relevant red/green suites, `npm test`, typecheck, lint, applicable Playwright/axe and review. Schema rows generate/check SQL, test fresh/pre-change PGlite/apply scripts/legacy writes and local Postgres races; rebase migration metadata after concurrent PRs.

Shared Neon has **no Drizzle migrations table**. New tables/nullable columns only; reviewed idempotent bounded one-off scripts apply **only new statements with owner's OK**. Never `npm run db:migrate`, replay, startup migration, real-DB tests or automatic backfill. Rollback disables entry points while preserving additive data/disposal. Owner alone deploys production; merging deploys nothing.

This PR changes only this spec; Claude reviews/merges. GitHub Actions cannot start because of account billing; do not change billing/workflows or wait for CI. No accounts, settings, deploys or paid APIs in this docs task.

## Open questions for the owner

- **Existing AI budget:** recommend $0 until explicitly including DOCS in RULES' proposed $20/month shared ceiling, never its $150 initial drafting allowance; ten five-unit readings add about $5.80 typical/$13.89 at ceilings, no automatic increase/top-up.
- **Household AI privacy:** recommend extending RULES' exact-route verification to private excerpts before enabling; free credits alone do not supply ZDR, credit purchases/direct commitments need approval, otherwise AI stays off.
- **Paid capacity only if Free ceases to suffice:** recommend Hobby/off at exhaustion; [Vercel rates](https://vercel.com/docs/vercel-blob/usage-and-pricing) list $0.023/GB-month storage, $0.40/million simple, $5/million advanced and $0.05/GB Blob transfer, region-dependent; extra 1 GB stored + 10 GB transferred is about $0.523/month **before hosting/CDN/Function charges**. Obtain complete plan/region quote before paid activation/R2 switch.
