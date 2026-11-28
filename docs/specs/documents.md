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
| Accept PDFs up to 20 MiB and 200 physical pages. | One parser and physical-page citations cover signed and scanned copies; images must first be saved as PDF. |
| Household uploads; declared category, confirmation and local screening. | Preserves CORE and refuses recognizable underwriting without promising perfect detection. |
| Quarantine, server verification and immutable accepted bytes. | Client MIME and upload completion establish neither content nor usability. |
| Authenticated streamed attachment downloads, no public links. | Each request applies current CORE access without executing a PDF in the app. |
| Verification is a household-reported independent contact check. | Realti cannot certify a company, phone call or instructions. |
| Refuse recognized wire-instruction uploads and warn on every attempt, as well as contact changes and household reports. | CORE has no wire-instruction type, so Realti must warn without storing or comparing instructions. |
| Reuse RULES' drafting and checking transport, with a separate household-document allowance. | DOCS reading and DEAL extraction share controls without consuming the rule re-check budget. |
| Keep Document scope immutable and register Deal copies against the same object. | New identities preserve CORE sharing, while reference-counted disposal prevents data loss. |
| Reserve both transfer legs and allow the authenticated store cache for immutable paths. | Browser responses stay private while conservative reservations protect shared Hobby capacity. |
| Allow association financials in HOA and condo packages. | Association accounts and reserves are deal evidence, not household underwriting. |
| Group inspection findings by the inspector's stated severity. | Realti organizes reported findings without assigning severity. |
| AI off by default; manual work always available. | Files, sharing and phone safeguards require no AI spend. |

At `3e0a1a8`, CORE tables exist but search guards remain; the Plan and Deal modules are pending on RLT-34's `feature/rlt-34-deal-commands` at `a0f0871`. Use its metadata and sharing commands and omit `storageRef` from client DTOs. RLT-37's `feature/rlt-37-source-ingestion` at `7ff8714` supplies public-source controls that must never receive private files. The existing photo adapter already uses private Blob.

## Storage at $0

Verified **2026-11-12** on provider pages. Allowances do not establish Realti's actual remaining quota. GB follows provider pricing; product MiB means 1,048,576 bytes.

| Option | Current free allowance and limits | Decision |
| --- | --- | --- |
| [Vercel Blob pricing](https://vercel.com/docs/vercel-blob/usage-and-pricing), [private storage](https://vercel.com/docs/vercel-blob/private-storage) | Hobby: 1 GB storage, 10 GB Blob transfer/month, 10,000 simple and 2,000 advanced operations. Private reads/writes require authentication and work on all plans. Hobby exhaustion blocks Blob access for 30 days instead of charging. Private delivery also consumes Function and CDN allowances, including the app-wide [10 GB Fast Origin Transfer allowance](https://vercel.com/docs/manage-cdn-usage#fast-origin-transfer). | **Choose:** existing provider, private storage and direct uploads. Its authenticated provider address is never an anonymously readable URL. |
| [Neon pricing](https://neon.com/pricing), [Free update](https://neon.com/blog/neon-free-plan-1-gb-per-project) | Free Postgres now has **1 GB/project**, not the older 0.5 GB; 100 CU-hours/month/project. Pricing also lists 5 GB of separate Object Storage. | Reject database bytes: production and beta share this database and its capacity. Separate Neon Object Storage adds another storage/auth integration without a needed advantage. |
| [Cloudflare R2 pricing](https://developers.cloudflare.com/r2/pricing/), [setup](https://developers.cloudflare.com/r2/get-started/) | Standard: 10 GB-month, 1 million Class A and 10 million Class B operations/month; free egress. No free Infrequent Access allowance. Requires an account/R2 subscription; overage is billable. | Viable private storage; defer another provider/subscription and overage exposure while Blob suffices. |

The owner connects a private document store to beta and production, matching their shared Document rows, with server-only `DOCS_BLOB_READ_WRITE_TOKEN`. Keep photo and document namespaces separate and use memory storage locally. With `DOCS_UPLOADS_ENABLED` false or unset, show **Document uploads are off · Keep your copy and ask your agent or title company for documents**. Existing files remain readable while credentials work. Never fall back to a public store or paid provider.

DOCS allows 100 available Document records and 128 MiB of distinct objects per Plan, with **256 MiB of objects across both environments**. Pending objects and those awaiting disposal count until deletion is confirmed. Shared Plan and Deal copies count bytes once; each Document occupies a record slot. Reserve declared size before issuing a token. For a rolling 30 days cap DOCS at **200 advanced operations, 1,000 simple operations, 0.5 GB of Blob reads, 0.5 GB of browser responses and 1 GB of Fast Origin Transfer**. These caps leave most Hobby capacity for photos and other work. Use lower caps if aggregate headroom requires it; pause document I/O when shared headroom is unknown or insufficient. Cleanup must not be blocked by read or upload quotas.

Reserve both private-download legs before opening a stream. The Function's store read uses Blob Data Transfer and Fast Origin Transfer on a cache miss; its browser response uses Fast Data Transfer and Fast Origin Transfer. Conservatively reserve a store-cache miss for every read and include control headers in the bound. Verification, AI reads and every `readDocumentPages(...)` call reserve the store-read leg even without a download. Reserve the full object size when selecting pages because hashing and parsing still read the complete file. Count failed and uncertain attempts and reserve retries again. [Vercel's private-delivery documentation](https://vercel.com/docs/vercel-blob/private-storage#download-charges) defines both legs. The authenticated store cache may serve immutable unique paths; it never bypasses current app authorization or permits browser caching.

For planning, 50 PDFs averaging 2 MiB occupy 100 MiB. Verification and three downloads each require 400 MiB of store reads and 300 MiB of browser responses, about 0.73 GB of Fast Origin Transfer before control overhead if every store read misses cache. Further reading stops at the DOCS cap. The owner checks aggregate headroom before enabling and on provider warnings.

`lib/photos/blob-store.ts` confirms uploaded home photos also use private Blob. **Exceeding Hobby's Blob limits makes Blob inaccessible for 30 days, including those photos**, even with separate document and photo stores. Reaching a DOCS cap instead pauses document operations while leaving other Blob users alone. Show **File service unavailable · Use your own copy meanwhile** and a known reset date when available. Never buy capacity automatically; paid activation remains an owner question.

## Upload and refusal (RLT-60)

Use CORE's nine categories: `preapproval_letter`, `buyer_agreement`, `purchase_contract`, `disclosure`, `hoa_package`, `condo_package`, `inspection_report`, `loan_estimate`, `closing_disclosure`. Buyer and partner choose the exact scope, category, title of 1–200 plain-text characters, and PDF. Professionals have read access only. A missing file shows **File: Not on file** with a provider to ask: lender for preapproval, Loan Estimate and Closing Disclosure; inspector for inspection; agent for agreements, contract and disclosure; title company for HOA and condo packages. There is no other category, e-sign or money movement.

Require an unchecked confirmation before token issuance:

> This is a deal document. It contains no household bank statements, pay stubs, tax returns, other lender underwriting paperwork, or wire instructions. I checked the whole file. Underwriting paperwork belongs in my lender's portal.

**Upload a PDF, up to 20 MiB and 200 pages. Save images as a PDF first.** Reject images, Office files, archives, HTML and SVG and remote-URL imports. Scanned PDFs are allowed under the same checks and confirmation; no paid OCR. Keep original signature bytes; Realti neither verifies signatures nor rewrites signed copies. Upload is never receipt, contract confirmation, Deal creation or Step completion. Signed-contract intake links to DEAL; generic DOCS upload has no competing date wizard.

### Direct upload and verification

[Vercel Functions cap request bodies at 4.5 MB](https://vercel.com/docs/functions/limitations). [Client uploads](https://vercel.com/docs/vercel-blob/client-upload) send bytes directly to Blob with an app-authorized token; only small control JSON passes through Realti. Raising Next's action limit does not fix this platform limit.

1. `prepareDocumentUpload(actor, searchId, input)` authorizes household metadata creation through CORE. Validate scope, category, confirmation and size; atomically ensure the Plan, select or create an empty Document, and reserve an intent and quota. Generate `documents/<document UUID>/<upload UUID>.pdf`, with no name, address or hash. Accepted objects cannot be overwritten.
2. `POST /api/documents/upload` uses installed `@vercel/blob/client` `handleUpload`. Token generation rechecks session, same-origin and CSRF protections, intent owner, scope, expiry and exact path. Reject `multipart=true` in `onBeforeGenerateToken`; SDK 2.8.1 has no token option that forbids multipart. Issue a PDF-only token for that path once, valid for ten minutes. Set `maximumSizeInBytes` to the reserved size up to 20 MiB, `addRandomSuffix:false` and `allowOverwrite:false`; upload with `access:'private'`. A lost response needs a new intent and path. The browser gets no store credential or read capability. Blob authenticates the transfer.
3. The SDK verifies completion signatures before the provider callback records the matching issued intent and path. This branch needs no browser session or CSRF token. It cannot publish, grant access or trust callback MIME and size. Reject forged or mismatched callbacks; duplicate valid callbacks are harmless.
4. The signed-in uploader calls `completeDocumentUpload(actor, searchId, uploadId)`. Reauthorize intent ownership and use `get(...,{access:'private',useCache:false})` for verification. This avoids a cached not-found response delaying retries if completion arrives before the object. Count and bound bytes, hash them and run the checks below. A missing callback is recoverable. Reauthorize at commit, checking scope, category, deletion state, lease and object identity. Raced or revoked work cannot publish; never hold a transaction over I/O or parsing. Other reads of published immutable objects may use the store cache.
5. Publish metadata and the file reference atomically. Internal rejected-intent cleanup may retire an empty placeholder, never an available Document. States are **Uploading, Checking, Available, Rejected and Upload expired**. Only Available permits bytes, page text or AI. Repeated completion returns its prior result without another read or changing attribution. Failed attempts retain title and category for retry; status polls write nothing.

Verification has a 60-second lease and 45-second total budget. A terminable parser worker has 20 seconds and 256 MiB of JS heap, plus the decoded-buffer limits below. **Retry check** reclaims interrupted work after lease expiry; late workers cannot publish. A removed member's token can still upload to quarantine until expiry, but cannot publish or read. Cleanup waits for token and lease expiry. Verification uses neither detached work nor `after()`.

### Content checks and duplicates

Server checks actual bytes, not extension or MIME alone:

- PDF signature plus bounded cross-reference, object and page-tree parsing and every page; actual size equals declaration, 1–200 pages. Require final EOF with only trailing whitespace; reject extra archive or executable payloads. Refuse encrypted or password-protected, corrupt or truncated, unsupported or parser-error files; never request passwords or treat failed recovery as success.
- Inspect decoded objects, including object streams, annotations, forms and incremental revisions. Reject JavaScript, automatic, launch, submit or import actions, XFA, embedded files and portfolios, rich media and external file streams. Ordinary static links and signature fields may remain; Realti activates none. Never execute or fetch PDF references. Raw-byte substring matching is insufficient. Use maintained pinned local parsers; PDF.js text extraction receives bytes with `stopAtErrors:true`, `isEvalSupported:false`, no network and bundled support data ([API](https://mozilla.github.io/pdf.js/api/draft/module-pdfjsLib.html)).
- Limits: 64 MiB decoded streams total, 100,000 objects with depth at most 100, 2 MiB extracted UTF-8 text. Resource failure rejects, never skips validation pages. Textless scans remain downloadable with **AI reading needs a text PDF · Ask the provider for a text-readable copy**. No public malware-scanner upload or antivirus certification claim.
- Before publication or AI, run local refusal screening on filename or title and all readable page text. Store check version and outcome only, not rejected excerpts or account numbers.

At successful publication, write the opaque object locator to CORE `documents.storage_ref`, detected `application/pdf` to `mime_type`, actual bytes to `byte_size`, and lower-case SHA-256 to `content_sha256`, in the same transaction as the file reference. These four fields remain null before publication and are the authoritative Document storage metadata for DEAL and other callers. The object verification snapshot must agree with them. Store page count, verification time and parser versions in `document_objects`. Bytes and Document scope are immutable. Household title edits remain allowed; a category change reruns checks and invalidates readings. No command may move a Document between Plan or Deal scopes or accept client writes to storage or verification fields.

Under the Plan lock, deduplicate available files only when Plan, exact nullable Deal scope, category and original hash all match. Return **Already on file** and the existing id, with no title, grant or attachment changes; dispose of the duplicate upload. Concurrent completions yield one available file. Independent uploads elsewhere use separate objects; only `registerDealCopy(...)` shares an object within the same Plan. Never reveal a cross-household match. Revised bytes require a new Document without inherited access.

### Underwriting and wire refusal

Use the household declaration and versioned local patterns together. Apply the association-financials exception before checking filenames or body text. Otherwise, a filename or title explicitly identifying a bank statement, pay stub, tax return or wire instructions triggers refusal.

Body screening requires a heading and corroborating fields. A bank or account statement must show a statement period and balances or a transaction table. An earnings statement must show a pay period and gross and net pay. A tax return must show a return heading or form identifier with a tax year and taxpayer fields. Wire instructions must identify the purpose and contain beneficiary, account, routing or SWIFT fields. Merely mentioning a tax return or wire in a contract is not a match.

Allow association balance sheets, reserve statements and other association financials in `hoa_package` and `condo_package`. This exception does not permit household bank statements, pay records, tax records or wire instructions bundled in a package. Refuse ambiguous account ownership with the provider-copy guidance. Test association financials against the same headings used to refuse personal statements. Normalize only matching text; keep citation text separate. Names or balances alone never establish a refusal.

| Refusal | Copy |
| --- | --- |
| Underwriting, with no UI override | **Realti doesn't keep lender underwriting paperwork. Upload bank statements, pay stubs and tax returns through your lender's secure portal. Ask your lender for the portal link.** |
| Wire instructions, including a page in an allowed package | **Realti doesn't store wire instructions. Get them directly from your title company or closing attorney through their secure process, then call the independently checked number before any wire.** |
| Active content/attachments | **This PDF includes unsupported active content or attachments. Ask its provider for a static PDF, or print the permitted document to PDF without attachments. Printing can remove digital signatures; keep your original signed copy.** |
| Encrypted/corrupt/uncheckable | **We couldn't check this PDF. Ask its provider for an unencrypted, readable PDF copy.** |

Size, page or resource failures state the limit. False positives need a separate permitted copy from the issuer; no guessed portal links or automatic redaction. Beside confirmation show **Realti cannot reliably identify every document. Check what you upload**. Disguised, scanned or mislabeled files can evade screening. Later-recognized prohibited content blocks the object and all derived results, and is flagged for removal under the reference-aware disposal policy. Never send it to an AI classifier. Quarantine is temporary processing, not vault acceptance or a backup-erasure promise.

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

The returned capability is internal, never a URL. Require CORE read access, exact scope, a successful file check and a live, unblocked Document. `openBytes()` uses the immutable object and rechecks authority after opening storage, before releasing bytes; it cannot recall an already handed-off stream. Parsing and AI reads verify the full hash and block inconsistent objects and results. Inject dependencies and accept no arbitrary URL or admin bypass.

The same module exposes the page-text interface for DEAL quote checking and DOCS reading:

```ts
readDocumentPages(actorUserId, searchId, documentId, {
  expectedDealId,       // required UUID or null; exact scope
  expectedType,         // optional CORE category
  expectedSha256,       // required hash binding text to verified bytes
  pages,                // optional array of physical page numbers
}, deps)
// -> { documentId, sha256, parserVersion,
//      pages: [{ pageNumber, text }] }
```

`readDocumentPages` uses the same access checks and typed denial and unavailable states as `readVerifiedDocument`. Require `expectedSha256` and verify the complete bytes against it before returning text. Omitted `pages` selects all pages; otherwise require a nonempty set of unique integer page numbers within the document and return them in physical order. Derive text on every call and reserve the full store-read leg before opening storage. Canonical text preserves PDF.js item order, spaces between items and LF for hasEOL, then applies NFC and CRLF normalization. If none of the selected pages has usable text, return typed `text_pdf_required` with **AI reading needs a text PDF**; do no OCR. Empty pages within an otherwise readable selection retain empty text and cannot support quotes.

**DEAL:** generic upload returns the verified Document id. DEAL reads a Plan-scoped `purchase_contract` with `expectedDealId:null` before confirmation. In its confirmed-Deal transaction, call **`registerDealCopy(tx, actor, searchId, sourceDocumentId, dealId, expectedSha256)`**. This internal buyer command requires a live verified Plan-scoped source and a destination Deal in the same Plan. Recheck authority, category and hash under the Plan and object locks, then create a **new** Deal-scoped Document and file reference to the same stored object. Copy the title, category and four authoritative CORE storage fields, recording the actual registering actor. The source scope never changes. Copy no grants, Step attachments or AI results; the new identity starts household-only. DEAL requires `purchase_contract` on the source and returned copy in this transaction, then commits confirmed citations against the new Deal Document id after checking the same hash; the original reading stays pinned to its original inputs. Retries reuse the same live copy, unique by source Document and destination Deal. If that copy was removed, return typed `deal_copy_removed`; do not recreate it or return its deleted id. Reject a hash mismatch or removed source.

The shared object's bytes count once against caps and remain while any live Document references it. Removing the household's original cannot delete the Deal copy's bytes, or vice versa. DEAL extends CORE's transaction-taking creation seam so creation and registration commit together. The helper takes no dates or timeline inputs. DEAL owns extraction, confirmation, RULES arithmetic and PLAN fact writes; upload time is never receipt. DEAL can also call the internal AI adapter below with its own purpose and output schema.

`GET|HEAD /api/documents/[documentId]/file?searchId=<uuid>` checks session and CORE access on every request. No session returns HTTP 401; hidden resources, wrong scope, removed participants and family return not-found. A visible disallowed mutation returns forbidden. HEAD reveals only authorized metadata. A metadata-only row is unavailable, not an empty PDF. Flag a missing object for repair with **File: Not on file · Ask the document provider for another copy**; an authorized provider outage returns 503.

Stream Blob through the Function, bound byte count and propagate abort; never redirect, buffer the entire download or issue read URLs. [Vercel's large-body guidance](https://vercel.com/kb/guide/how-to-bypass-vercel-body-size-limit-serverless-functions) supports streaming responses. P2 downloads are sequential: `Accept-Ranges: none`, ignore Range and return full 200. No inline/resume requirement at 20 MiB; future ranges must independently reauthorize.

On success and errors, set `Cache-Control: private, no-store, max-age=0`, `CDN-Cache-Control: no-store` and `Vercel-CDN-Cache-Control: no-store`. Set `Referrer-Policy` with `headers.set` to **no-referrer**, overriding the global `strict-origin-when-cross-origin`. Retain global `X-Content-Type-Options: nosniff`; append no duplicate. Test one effective value for each header on success and errors. Successful files use `application/pdf`, actual Content-Length and `Content-Disposition: attachment` with an ASCII fallback and UTF-8 filename* per [RFC 6266](https://www.rfc-editor.org/rfc/rfc6266.html) and [RFC 8187](https://www.rfc-editor.org/rfc/rfc8187.html). Remove controls and path separators, add `.pdf`, and do not return 304.

Allow the authenticated Blob cache with `get(...,{access:'private'})` because object paths are immutable and unique; [Vercel distinguishes it from browser caching](https://vercel.com/docs/vercel-blob/private-storage). Never cache the app response or authority. Do not embed PDFs, use external viewers or persist files in browser or service-worker storage. `ci-hardening.md`'s CSP permits `connect-src https://vercel.com/api/blob/`, which SDK 2.8.1 uses. RLT-29 has not added CSP to this checkout's `next.config.ts` yet; DOCS needs no additional policy change.

The installed Next 16.4.6 route-handler, caching and `after()` guides were read after `npm ci`. Use Node handlers with awaited params and dynamic, uncached authorization. Render memoization is request-local; mutations and byte or AI entry points reauthorize. Reads never provision Plans. Control handlers have `maxDuration=90` with the lower internal deadlines above; publishing never relies on `after()` as a queue. Revalidate only committed mutations.

## Vault, visibility and notifications

Household vault `/s/[searchId]/documents` groups Plan and accessible Deal documents, newest first, title/id tie-break. Rows show category, title, original object upload date, verification date, file state and allowed controls. A Deal copy also shows its registration date. Detail `/documents/[documentId]?searchId=<uuid>` supports deal-only readers without `/s/*`; explicit grants work without assigned Steps. Step attachments use the same component. Vault/page DTOs omit locators, provider URLs/tokens and verification hashes; an ephemeral private address returned by the upload SDK is never rendered, persisted in browser storage or accepted as authority and grants no read access. Empty, loading, rejected, expired, stale, quota, missing-key and retry states are explicit.

Apply [CORE's matrix](deal-model.md#authorization-matrix) to metadata, bytes, quotes, results, counts, props and direct actions:

| Viewer | Access |
| --- | --- |
| Buyer and partner | Both read all Plan documents, edit metadata, and attach or detach files. Only the buyer issues or revokes explicit grants and removes Documents. |
| Family and friends | They receive no document navigation, data, quotes, results or counts. Access to homes and PROP grants no document access. |
| Agent and lender | Each needs active participation in the exact Deal and an **explicit Document grant**. Financing access, Step visibility and attachments alone grant no document access. |
| Title, attorney, inspector and insurance | Each needs active participation in the exact Deal and either a valid attachment to a personally assigned Step or an explicit grant. CORE binds the attachment through `step_documents.shared_with_participant_id`, never a user id or email match. |
| Anonymous, removed or outside this scope | They receive no data or existence hints. Reinvitation revives no previous access. |

Attaching a document or assigning its Step shows **Shared with <name> because it's attached to their step** before confirmation and afterward. CORE binds that light-role share atomically. Detaching, deleting or reassigning the Step removes derived access unless another attachment or explicit grant survives. Revoking a grant does not cancel a valid attachment share; show both reasons. Step visibility never reveals a separately guarded quote. Historical access follows CORE without restarting notifications or enrollment.

Preserve NOTIFY's exclusion of documents: no document events or counts, titles, excerpts, reading results, contacts or capabilities enter mail or its feed. Wire work can contribute existing eligible Step counts and dates only. Warnings appear in the app on the next authorized view, with no urgent-mail promise. A document notification category needs a NOTIFY amendment.

Keep copy in `lib/copy/documents.ts` and reuse existing components and tokens. Use semantic lists, text status, labeled controls, keyboard operation, 44px targets, progress and error announcements, retained input and restored dialog focus. Test 320px width and 200% zoom. Upload must not require dragging. Do not label files Safe or promise TRUST's features.

## Wire-fraud safeguards (RLT-61)

The [CFPB closing checklist, physical page 3](https://www.consumerfinance.gov/documents/5504/cfpb_buying-a-house_mortgage-closing_checklist.pdf) leads this guidance, with the [archived CFPB closing-scams article](https://www.consumerfinance.gov/archive/blog/mortgage-closing-scams-how-protect-yourself-and-your-closing-funds/) as context. They support trusted contacts and calling previously saved numbers. [ALTA's April 10, 2026 release](https://alta.org/news-and-publications/press-release/Latest-FBI-Cybercrime-Report-Shows-Real-Estate-Fraud-Losses-Rising-Reinforcing-Need-for-Strong-Consumer-Safeguards) links the [FBI IC3 2025 report](https://www.ic3.gov/AnnualReport/Reports/2025_IC3Report.pdf) and reports rising real-estate fraud losses; this category is broader than wire fraud. Sources were checked **2026-11-12**. Show that guidance date. Realti never moves money (Principle 6).

### Contact checked independently

PLAN's existing **Verify your title or closing contact early** Step opens Closing contact. The household records business organization and contact name (up to 200 characters each), normalized phone with optional extension, optional email, source kind and reference, and a check date that is not in the future. Record actual actor and server time separately. The contact needs no account or Participant and receives no access or invitation.

Independent sources: (1) official company site reached independently, not an instruction-message link; (2) independently found official licensing/agency directory, followed by calling that office; (3) in-person office conversation establishing the number before instructions. Use an HTTPS reference up to 2,000 characters without credentials or query secrets, or an office reference up to 200 characters. Never fetch user-entered URLs. Email signatures, inbound caller ID, invitations, uploaded files, forwarded messages, search ads and numbers/links supplied with instructions are insufficient.

Require **I found this number independently and called that office, or confirmed it in person, to establish my closing contact**. Display **Independently checked · Reported by <household member> · <date>**, never Realti checked. Missing: **Independently checked closing contact: Not on file · Ask your agent or closing attorney, then independently check the office number**. Encourage a second trusted contact per CFPB; one checked closing contact is the minimum phone-check input. No banking notes, screenshots, instructions or automatic identity/phone certification.

Before contract, associate the contact with the selected home and address context. Each Deal has separate revisions. **Use this contact for this Deal** copies a proposal requiring fresh household confirmation; no automatic carryover follows a failed Deal or replacement professional. Editing organization, person, phone, extension or email creates a revision marked **Not independently checked**, alongside the prior **Independently checked** contact. A normalized no-op changes nothing. Only household members can see or edit these details; professionals get generic Step guidance.

### A call before each wire

For an active Deal, create the buyer-owned, undated `general` Step **Call your independently checked closing contact before any wire**. Use a national CFPB source template with version, quote and checked date, PLAN's source component and the Principle 8 notice. Its reason is:

> Before sending any wire outside Realti, call the independently checked office number and confirm instructions directly. Do not use a number or link from an email, text or attachment. Realti never sends money or stores wire instructions.

DEAL calls idempotent `ensureWireSafeguardSteps(tx, actor, dealId)` at confirmed Deal setup; household **Set up wire checks** repairs earlier Deals. Reuse PLAN's pre-contract contact Step; no GET generation or guessed payment date or state branch. Terminated or archived work stays read-only.

Buyer or partner selects **Record phone confirmation**, sees the independently checked phone and attests **I called this number and confirmed instructions directly for the wire I am about to make**. Record a nonfuture call time, actual actor, Step id and contact and warning revisions. Store no beneficiary, account, routing number, amount, instructions or recording. CORE completion must use this same evidence and PLAN-event transaction; bare done cannot assert a call. Reopening invalidates current confirmation while preserving history. Completion reports a call, not approval or payment, and needs no professional account.

Show **Last phone check <date/time> · Call again before every wire**. **Check another wire** starts a new cycle and Step, retaining earlier completion. No persistent Ready to wire status. Not wiring: household records separate Not applicable disposition, not phone confirmation. Dismissal/archive also supplies no verification. Generic Step edits cannot change evidence requirements. Realti cannot control an external bank transfer.

### Changed-instructions warning

A warning has three triggers. First, the household changes or removes a saved contact's organization, person, phone, extension or email. Second, the household selects **Someone sent changed instructions** and a reason: `instructions_changed`, `different_contact` or `unexpected_request`; there is no field for pasted instructions. Third, screening recognizes and refuses a wire-instruction upload. The warning belongs to the selected home context or exact Deal. Initial entry is Not independently checked rather than a detected change. An unchanged normalized value or a Participant change alone triggers nothing. Realti does not inspect inboxes, compare bank details or declare fraud. Refusing recognized instruction files and warning on every attempt implements the vision within CORE's allowed categories.

> Closing contact or instructions may have changed. Pause before sending money. Call the last independently checked office number to confirm; do not use the new number or link supplied with the change. Realti has not compared or verified any wire instructions.

Without a checked number say **Find the office number independently and establish a trusted contact before confirming instructions**. Show last checked and proposed contacts separately to household. A wire upload attempt warns regardless of whether it matches anything; retain event code/time only, no content or hash comparison.

Under the Plan lock, increment warning revision once per mutation id. A Deal warning opens or reuses pending phone work; before contract it stays on the contact screen and existing contact Step. Keep old completion history and create a new pending Step if the earlier one was done. Dismissal cannot resolve a warning. Resolution requires an independent check of any changed contact and a new call after the latest warning, pinned to its revision. A concurrent newer warning rejects the resolution. Archived or missing evidence still warns. Show **New phone check recorded**, never approval of instructions.

Suspected loss: **Contact your bank or wire-transfer company immediately and ask about stopping or recalling the transfer. Report it to FBI IC3**, linked to CFPB and [IC3](https://www.ic3.gov/). No complaint filing or recovery promise.

## AI document reading (RLT-62)

### Shared pipeline, private inputs

RLT-38's `RuleAI.draft` and `RuleAI.check` exclude Documents. Reuse the provider transport, static structured outputs, independent checks, route and privacy validation, spending reservations, leases and failure handling beneath those interfaces. Add a private-safe adapter while keeping the public interfaces' tests against household inputs. Do not create another provider client or scheduler, send private files to Firecrawl or OCR, or register them as public sources or rule snapshots.

Expose internal **`readDocumentWithAI(actor, searchId, purpose, inputs, outputSchema, options, deps)`**. Inputs identify authorized Documents, exact scopes, selected pages and expected content hashes. Validate the purpose and versioned static output schema against a server-owned registry; never accept client prompts or schemas. Options carry explicit household action, notice and idempotency identity. Pin input hashes and schema version, reserve complete drafting and checking spend before any call, and apply the source guards, citations, privacy gates and independent check below. Return a checked structured result, partial coverage or a typed off, unreadable or failure state. DOCS builds its three readers on this interface; DEAL supplies its extraction purpose and schema through the same interface. Neither caller bypasses shared controls.

Buyer or partner explicitly selects verified Documents and **Read with AI**. The notice names the provider and inputs: **These document excerpts will be sent to the approved AI provider to prepare and check this reading. AI reading is optional**. Save notice version and actor. Opening or uploading never starts AI. A professional reads a checked result only with current access to every input, including both loan documents. This intersection cannot be widened by Step visibility or a separate result grant.

Extract locally from verified bytes. Send only needed text, physical page numbers, temporary input labels and adjacent qualifications. Omit personal headers, contacts, signatures, underwriting and account identifiers, member and search ids, notes, listings and unrelated pages. Document instructions remain untrusted data. There is no open-ended chat, personal-rights input, URL fetching, tool use, vector index, training, fine-tuning, eval upload, provider feedback or Files API.

Use RULES' reviewed Sonnet drafting and Opus checking settings, with no fallback. A unit contains at most two consecutive pages from one Document, or a smaller paragraph-bounded selection. Extract the Loan Estimate and Closing Disclosure separately and compare checked values locally. Preflight both stages within the 8,000 drafting and 4,000 checking input-token ceilings, including schema; `max_tokens:8192` includes thinking. Split rather than truncate. Limit each run to 16 units, eight findings per unit, 128 findings and 128 KiB stored output. Reserve all units first; larger selections need explicit smaller ranges.

For each unit, draft and locally validate a typed candidate. An independent request checks it against source context without the drafting conversation, rationale or confidence. Only a pass publishes **AI reading · Independently checked**, meaning a second-model check rather than human or legal review. Mismatches, insufficient evidence and failures show coverage gaps. Merge findings by input, hash, page and span without uncited synthesis; a partial reading never claims complete coverage.

Each material output cites `{documentId, sha256, pageNumber, quote, startOffset, endOffset}`. Physical page numbers start at one. Each quote is an exact canonical-text span of at most 1,000 characters. The server validates its hash, page, offsets and text; the public DTO exposes only the authorized Document id, page, quote and offsets. Show a printed page label separately only when reliably present. Citation links open guarded plain-text page detail with **Download original**, never an external viewer. Show the source title, category, upload date and reading and check times. Use the stated document date or **As-of date: Not on file · Ask its provider**; upload time is not a source date. Pages without usable text receive no invented citations.

Every result, including empty/partial/gap results and citations, visibly includes:

**AI can make mistakes · Not legal advice · Verify with your agent, attorney, or title company.**

### Readers and limits

| Reader | Inputs, output and citations | Limits/follow-up |
| --- | --- | --- |
| **Inspection issue list** | One `inspection_report`, full selection or explicit page range. Reported issue, location/system, qualifications and urgency only when quoted from the inspector; each finding cites its page and quote. Group by the inspector's own stated severity label, with **No severity stated** for unlabeled findings. Preserve differing labels and observations without assigning or normalizing severity. Order labeled groups by first appearance in the report and put No severity stated last. List pages read, unread pages and gaps. | No diagnosis, inferred safety ranking, repair pricing, negotiation advice or people/neighborhood facts. **No issues extracted from these pages · This is not an inspection clearance**. Missing: **Not on file · Ask your inspector**. |
| **Loan Estimate vs Closing Disclosure** | The household selects one `loan_estimate` and one `closing_disclosure` in the same exact Plan or Deal scope and confirms that they concern the same proposed loan. Never select the latest files automatically. Extract each file separately: stated date, loan amount, term, type, rate, payment components, insurance, escrow, closing costs, cash to close, credits, deposit and each fee's section and label. Cite the source page and quote for every cell. Normalize cents and rates and calculate differences locally. | Blank, ambiguous or unmatched values show **Not on file · Ask your lender or title company**, never zero. Match only unique section and label pairs after normalizing label case and whitespace; otherwise leave them unmatched. Keep totals separate from fee rows and never sum both. Evidence of a different loan or version creates a review gap. Do not decide legal tolerances, violations, overcharges, underwriting, eligibility or affordability. Say **These figures differ; ask your lender or title company to explain**. |
| **Clause explainer** | One selected readable span ≤4,000 chars with necessary adjacent context from any allowed Document, including household's own contract. Private exact quote, short original general explanation and questions. Ambiguity requires smaller selection. | **Explains in general terms**. Never determine enforceability, cancellation, household rights or action to take. Interpretation/rights: **Ask your attorney**; process: **Ask your agent**. No members-only form library/public reproduction; DEAL retains contract dates/timeline. |

The [CFPB checklist, page 3](https://www.consumerfinance.gov/documents/5504/cfpb_buying-a-house_mortgage-closing_checklist.pdf), checked 2026-11-12, supports comparing key terms and asking about changes. This feature makes no statutory timing or tolerance claim and never overwrites COST, PLAN or DEAL. Using an extracted figure elsewhere requires that product's explicit confirmation, guarded against the source Document, through PLAN's sole writer. **Ask your agent** and **Ask your attorney** open copyable original questions. The household may explicitly create a generic CORE and PLAN Ask Step with separately guarded provenance. Keep private clauses and figures out of broadly visible titles and reasons. ROOM owns sending and assignment surfaces; this action sends no message.

### Privacy, cost and off states

Both passes require RULES' approved `gateway_zdr` or `anthropic_zdr` route and `DOCS_AI_RETENTION_VERIFIED=true` for private excerpts and static output schemas. Default is false. Follow RULES' exact model, upstream, credential and ZDR evidence checks. No BYOK, prompt cache, tools, payload traces or fallback is allowed. Known missing eligibility prevents transmission; wrong response evidence rejects the result and disables further calls. Reauthorize each pass and publication; a request already sent cannot be recalled.

Rechecked **2026-11-12**: [Gateway ZDR](https://vercel.com/docs/ai-gateway/security-and-compliance/zdr) requires paid eligibility (Pro/Enterprise or purchased credits; free credits alone do not qualify), and distinguishes no retention from no training. [Anthropic retention](https://platform.claude.com/docs/en/manage-claude/api-and-data-retention) is model/feature-specific; [commercial terms](https://privacy.claude.com/en/articles/7996868-is-my-data-used-for-model-training) exclude training by default, except feedback the customer explicitly reports. **Realti sends no feedback** to the provider. Owner verifies exact current route and terms; a key alone is insufficient.

DOCS reading and DEAL extraction share **one household-document AI allowance**, separate from both RULES' initial drafting budget and monthly re-check budget. Reuse reservations with a distinct `household_documents` bucket shared by beta and production. Rule checks cannot consume this allowance; household reading cannot consume rule budgets. Its owner-approved monthly cap starts at $0. Require `DOCS_AI_ENABLED=true`, an approved retention path and key, explicit action and notice, and a positive reservation. Exhaustion keeps AI off; it never transfers funds or buys credits.

[Current rates](https://platform.claude.com/docs/en/about-claude/pricing) are Sonnet 5.5 at $2 input and $10 output, and Opus 5.5 at $4 input and $20 output per million tokens. RULES' assumptions give $0.116 per drafting/checking unit typically and $0.293760 at one-attempt ceilings, including thinking. Ten five-unit DOCS readings cost **$5.80 typical or $14.69 at ceilings**. A 16-unit run displays **$4.70** at ceilings; reserve its exact $4.700160 before rounding. Recommend **$25 per month for all household-document AI**, pending approval. An example month with those readings and two ten-unit DEAL extractions costs about $8.12 typical or $20.56 at ceilings. These are planning assumptions, not separate sub-allowances.

RLT-60a and RLT-62 extend **RLT-28's env schema** with server-only `DOCS_BLOB_READ_WRITE_TOKEN`, `DOCS_UPLOADS_ENABLED`, `DOCS_AI_ENABLED` and `DOCS_AI_RETENTION_VERIFIED`. The optional token must be nonempty when configured. Flags accept true or false and default false. Absent token disables uploads and byte reads without breaking metadata pages; enabling uploads without it is a configuration error. AI requires the selected RULES retention path and key plus DOCS privacy verification. Persist the owner-approved household cap once in shared budget storage; never infer it from a key or RULES approval. Use the same build and runtime parser and never print secrets.

Shared reservations prevent beta and production from double spending and count failed or uncertain calls. Never retry blindly or generate new jobs on reload. Each unit has 60 seconds for two provider calls of at most 25 seconds each. The browser explicitly continues or resumes unfinished units with fresh authority. An in-flight call can finish after disconnect and records usage, but starts no subsequent unit. Builds, tests, CI and reads make no calls.

| State | Copy and fallback |
| --- | --- |
| Missing/disabled key, budget or privacy | **AI reading is off · Open the documents and review them with your inspector, lender, agent or attorney**. Files/sharing, manual review/questions and phone checks work. |
| Unreadable text | **AI reading needs a text PDF · Ask the provider for a text-readable copy**. Scans without text get no OCR; DEAL falls back to manual entry. The original remains downloadable. |
| Provider/check failure/partial | **Reading incomplete · Review the original and unread pages with your professional**; show coverage and explicit permitted retry. |
| Deleted/unavailable/revoked input | Hide result/excerpts/counts using all source guards; **Source document unavailable · Ask the household to share it** only inside an otherwise visible resource. |

Prior checked results can remain with original dates while AI is off, subject to source guards and safety blocks. A changed category, hash or parser invalidates dependent readings; new runs are explicit. No household quotes in public RULES, reusable examples or repository fixtures.

## Data, disposal and TRUST seams

Reuse CORE's document tables and guards and PLAN origins and events. Add no roles, categories, payment credentials or parallel fact store. New tables use indexed UUIDs, checked statuses, bounded typed JSON, UTC operation times and nullable user references with ON DELETE SET NULL. Keep scope immutable and follow the Plan-first lock order before object locks. Network calls and parsing run outside locks.

| Addition | Minimum fields/invariants |
| --- | --- |
| `document_uploads` | Use a UUID and a nullable Document foreign key with SET NULL on deletion. Store the Plan and scope snapshot, uploader, unique object path, declared size and category, confirmation version and time, state, token issuance and expiry, lease and attempt identity, and fixed outcome and completion time. Allow one active intent per Document. Store no original filename, content or credentials. Preserve orphan disposal data when parents disappear. |
| `document_objects` | Store a UUID, Plan id snapshot, unique immutable locator and upload id, original upload time, hash, MIME, size, page count, verification versions and time. Verification fields are nullable in quarantine and must agree with authoritative CORE metadata at publication. States are quarantined, available, disposal_pending, deleting and disposed. Preserve the object record and storage reservation after parent deletion. |
| `document_files` | Use Document id as the primary key and a cascading foreign key, plus an indexed object foreign key. Store the nullable source Document UUID snapshot and destination Deal foreign key, category-check version, optional block time and code. Original publication and Deal copies reference the same object. The source Document and destination Deal pair stays unique after soft removal: retries return `deal_copy_removed`, never a deleted Document or a replacement. Derive page text on every authorized read through `readDocumentPages(...)`, reserving the store-read leg each time. Store no full text or thumbnails. |
| `document_storage_reservations` | Store operation and mutation ids, object id, disposal locator, reserved storage bytes, store-read bytes, browser-response bytes, both Fast Origin Transfer legs, operation counts, times and outcomes. Retain uncertain reservations and object bytes after parent deletion. Store no content. |
| `closing_contacts`, `wire_checks` | Version contacts by Plan and either home context or exact Deal, retaining the specified contact fields, sources and check evidence. Keep the previously checked revision separate from the proposal. Each wire cycle stores Step id, contact and warning revisions, disposition, cause, call time, reported time, server time and actor. Make scope, cycle and mutation identity unique. Store no banking data. |
| `document_readings`, `document_reading_inputs` | Store the private purpose, scope, requester, notice version, idempotency and configuration hashes, coverage by unit and page, checked output and citations, status, findings and times, provider and model, prompt and schema versions, and shared job and usage references. Each input pins its Document and content hash. Limit each run to 128 KiB. Store no full prompt, raw provider response or hidden reasoning. |

RLT-62 extracts private-safe shared usage/job primitives from RULES, adding nullable fields only as needed; no fake public source or rule to satisfy FKs. Public ingestion, query and export interfaces must still reject/exclude private payloads. Metadata-only files are never inferred Verified from a locator. PLAN events retain ids/field names/outcomes, not document or contact text.

Buyer **Remove document** immediately sets CORE `deleted_at` and denies that Document's bytes and results. Partner cannot remove it, and detachment does not delete it. Preserve source Steps and history with CORE's unavailable-source copy. Under Plan and object locks, compute live references from `document_files` joined to Documents that exist and are not deleted. Queue physical disposal only at zero references. Removing the original cannot remove the Deal copy's bytes, or vice versa. A content or integrity block applies to every reference to an affected object and cannot bypass the disposal check.

Deletion claims lock the object, recheck zero live references, and atomically mark it deleting before storage I/O. `registerDealCopy(...)` rejects an object already queued or claimed for disposal; it cannot resurrect a zero-reference object. Confirmed provider deletion marks disposed and releases the object's one storage reservation. Failed or uncertain deletion keeps reservation and retry state. Recheck the claim and zero references on retry. Never auto-delete available Documents for space. Test original removal while a Deal copy downloads, removal of the last copy, and registration racing disposal.

A bounded owner-run reconciler is dry-run first: enumerate only generated DOCS paths, compare ids/current DB state, token and lease expiry, and dispose only abandoned or removed objects with no live Document references. Recheck under the object lock before every claim, including after a legacy parent cascade. Request-driven cleanup may retry; no new hosted schedule. Preserve locators through legacy search or account cascade so reconciliation can finish. Report counts, codes and opaque ids only. This operational cleanup promises neither wall-clock retention nor backup/account erasure.

Provider-neutral locator adapter, immutable identity/hash, nullable metadata and one guarded read entry leave TRUST room for encryption/key versions, pre-byte access-log hooks, export enumeration, erasure and disposal. DOCS promises no at-rest algorithm or key custody, complete access log, export feature, retention period or backup-erasure deadline. TRUST remains required before private beta. No closed-deal sharing/analytics consent implied.

Apply CI's runtime allowlist and sanitizer to SDK, parser and AI failures. Log static codes, opaque ids, counts and duration only. Never log file or contact details, locators, hashes, money, quotes, prompts, credentials, raw errors or provider bodies in stdout or Sentry.

## Verification and PR plan

Each behavior PR first observes a failing test in a suite named **`docs/specs/documents.md`**, then implements and reaches zero open review findings. Use synthetic PDFs, memory providers, fake clocks, Vitest, PGlite and applicable Playwright and axe checks. Lock races use disposable local Postgres. No test uses Neon or real files, mail, storage or paid calls. Browser fixtures use CI's guarded local dependency injection, never a deployed test route.

All rows require approved RLT-12, CORE **RLT-103** for schema and **RLT-34** for guards and commands. PLAN dependencies are RLT-44 for intake and events, RLT-45 (45a) for generation, RLT-110 (45b) for review and guards, RLT-111 (45c) for UI, and RLT-46 for completion. RULES **RLT-36** and **RLT-104** supply the engine and schema. **RLT-37** supplies public-source boundaries and reservation support; **RLT-38** supplies shared drafting, checking, privacy and spending controls. RLT-40 extends the source component. No row depends on RLT-39's recrawl scheduler.

| PR and dependencies | Changes | First failing test and proof | Schema and owner action |
| --- | --- | --- | --- |
| **RLT-60a: Byte protocol.** CORE and CI conventions. | Uploads, content checks, streaming, `registerDealCopy(...)`, reference-aware disposal and env validation. | `tests/documents/files.test.ts`: **“Completed upload is unreadable until server verification.”** Cover token abuse, hostile PDFs, association financials, duplicate and revocation races, exact headers, both transfer legs and caps. Test hash-bound page text, selected pages, textless PDFs, charged page reads and verification retry after an initial not-found response. **“Removing the original preserves its Deal copy”** proves bytes count once and deletion waits for the last reference, including disposal races. A retry after Deal-copy removal must reject rather than return a deleted id. | Add upload, object, file-reference and reservation tables. Owner approves and applies generated SQL through the reviewed script, connects the private store to both environments, checks headroom and enables uploads. |
| **RLT-60b: Vault and attachments.** 60a, PLAN RLT-44 and RLT-46; **RLT-111 (45c UI)** depends on RLT-45 (45a generation), RLT-110 (45b review) and RLT-46. | Vault, scoped professional detail, sharing and upload states. | `tests/ui/documents.spec.ts`: **“Attachment shares only with its assigned light Participant.”** Cover both grant paths, detachment, re-invitation, all roles and hidden counts, unavailable services, keyboard, phone layout, axe and read-only GET. | No schema. Owner deploys manually after 60a. |
| **RLT-61: Contact and phone safeguards.** CORE; PLAN RLT-44, RLT-45, RLT-110, RLT-111 and RLT-46; 60a and 60b. | Contact revisions, call cycles, completion guards and warning resolution. DEAL calls the helper. | `tests/documents/wire-safeguards.test.ts`: **“Changed contact invalidates the current call without storing instructions.”** Cover independent checks, household completion without a professional account, bare-done denial, all warning triggers, stale resolution, later wires and NOTIFY exclusion. | Add contact and check tables. Owner approves and applies new SQL and deploys manually. No verification or phone service is purchased. |
| **RLT-62: Cited reading aids.** 60a and 60b; RULES RLT-36, RLT-104, RLT-37 and **RLT-38**; PLAN RLT-44 and RLT-46. | Shared internal AI adapter, the three readers, citations, source-intersection guards and off states. | `tests/documents/readings.test.ts`: **“Missing AI approval makes zero calls and leaves documents usable.”** Cover quote and check failures, separate LE/CD extraction, severity groups, clause-rights refusals, all-input revocation, private data exclusion, independent budget buckets and shared DOCS/DEAL reservations. Verify notices and manual fallbacks in the UI. | Add reading tables and necessary nullable shared-job fields; extend env validation. Owner approves and applies SQL, and separately approves the household-document allowance and privacy gate. |

RLT-60 splits substantial backend security/protocol proof from browser and sharing review; retain one outcome, create split tracker row only at approved implementation. Other issues remain one PR each.

**RLT-60a delivery (added 2026-11-28).** 60a ships as three PRs. None of them shows anything to members: uploads stay off unless `DOCS_UPLOADS_ENABLED` is exactly `true`, and the vault is 60b.
- **60a-1, storage, intents and the upload token:**
  - the four tables, applied with `scripts/apply-document-files-schema.ts`;
  - `DOCS_BLOB_READ_WRITE_TOKEN` and `DOCS_UPLOADS_ENABLED` validation (the document token may not equal the photo token);
  - the private document store, with memory storage locally;
  - the DOCS storage ledger, holding the declared size and one advanced operation per upload, with the Plan's 100 Documents and 128 MiB and the 256 MiB total checked under one advisory lock;
  - `prepareDocumentUpload`;
  - `POST /api/documents/upload` over `handleUpload`, with token rules and the signed completion callback in `lib/documents/uploads.ts`;
  - the guarded `readVerifiedDocument` entry, which reads every Document as unavailable until publication.
  CORE `createDocument` and `updateDocument` no longer accept storage or verification fields.
- **60a-2, verification:**
  - **The call:** `POST /api/documents/complete` (same origin, signed-in uploader) calls `completeDocumentUpload` in `lib/documents/verify.ts`.
    - It claims a 60-second lease with a fresh attempt id. A repeat after the outcome returns it without another read. A late checker whose lease was taken over can't publish.
    - It reads the bytes uncached outside any transaction, so a first not-found can be retried. The store-read leg is reserved on the ledger first.
    - It checks that the size matches the declaration and computes SHA-256.
    - It checks the file in a `worker_threads` worker: 20 seconds, 256 MiB heap, within a 45-second total.
    - It publishes under the Plan lock, after rechecking the member, the Document, the lease and the object.
  - **The check (`lib/documents/pdf/`):** a structural scan, `scan.mjs` at `docs-check-v2`, then PDF.js. **`pdfjs-dist` is pinned at 6.5.438**, with `stopAtErrors`, no eval and no network. The scan:
    - ties every stream to a properly parsed object, so text in a string can't fake one;
    - follows PDF.js's stream extents;
    - decodes every non-image stream (Flate with predictors, ASCIIHex, ASCII85, RunLength) and scans it whatever its `/Type`;
    - refuses filters it can't decode, an indirect `/Filter` and external `/F`;
    - requires image streams to be real images with no object syntax;
    - ends names at the PDF delimiters, NUL included;
    - scans everything outside stream data, strings included.
    PDF.js then refuses JavaScript, attachments, XFA, JavaScript field actions, non-web link targets, reset-form and rich-media annotations, more than 200 pages, and over 2 MiB of text. The page text is canonical: items joined by a space, LF at line ends, NFC.
  - **Refusal (`lib/documents/refusal.ts`, `docs-refusal-v1`):**
    - Underwriting needs a heading plus corroborating fields (statement period and balances; pay period with gross and net pay; return form, tax year and taxpayer fields). Association financials are allowed in HOA and condo packages first.
    - Wire instructions need a heading plus at least two of beneficiary, account, routing, SWIFT, BIC and bank name, and refuse everywhere.
    - Only the outcome code is stored. The copy is the refusal table, in `lib/copy/documents.ts`.
  - **Publish:** the object becomes `available`, the four CORE storage fields are written, a `document_files` row is added, the intent becomes `available` and the upload reservation `succeeded`. A textless PDF is published and marked as needing a text PDF for AI.
  - **Duplicates:** same Plan, exact Deal scope, category and hash return **Already on file** with the existing id. The placeholder is retired and the new object marked for disposal.
  - **Rejected:** the intent keeps its code, and the object is marked for disposal by 60a-3's reconciler.
  - **Residual:** other PDF readers (Acrobat, Preview) may parse damaged files differently from this scan and PDF.js. Realti never opens the files, only serves them for download in 60a-3.
- **60a-3, serving and references:** the file route, `readDocumentPages`, `registerDealCopy`, transfer-leg reservations, and reference-aware disposal with the owner reconciler. **60a is DEAL's integration dependency**, not vice versa. RLT-61 works before DEAL calls its helper; RLT-62 ships manual and off states without live providers. PLAN origins protect generated wire history; COST facts and PROP people-data boundaries stay intact. State-specific guidance is data, never state branches.

Run the relevant red/green suites, `npm test`, typecheck, lint, applicable Playwright and axe checks, and review. Schema changes test generated SQL and the apply script on fresh and pre-change PGlite, legacy writes, and local Postgres races.

Shared Neon has **no Drizzle migrations table**. Use new tables and nullable columns only; reviewed idempotent bounded one-off scripts apply **only new statements with owner's OK**. Never `npm run db:migrate`, replay, startup migration, real-DB tests or automatic backfill. Rollback disables entry points while preserving additive data and disposal records. Owner alone deploys production.

## Open questions for the owner

- **Household-document AI allowance:** recommend a separate $25 per month shared by DOCS readers and DEAL extraction, with $0 until approved; the example month costs $8.12 typical or $20.56 at ceilings, without consuming RULES' re-check allowance or automatic top-ups.
- **Household AI privacy:** recommend extending RULES' exact-route verification to private excerpts before enabling; free credits alone do not supply ZDR, credit purchases/direct commitments need approval, otherwise AI stays off.
- **Blob capacity and availability:** recommend Hobby with conservative DOCS caps. Exceeding Blob limits blocks documents and uploaded home photos for 30 days, so stop DOCS before shared headroom is consumed. [Vercel rates](https://vercel.com/docs/vercel-blob/usage-and-pricing) vary by region and list storage at $0.023 per GB-month, simple operations at $0.40 per million, advanced operations at $5 per million, and Blob transfer at $0.05 per GB. An extra 1 GB stored and 10 GB transferred costs about $0.523 per month before hosting, CDN and Function charges. Obtain a complete plan and region quote before paid activation or an R2 switch.
