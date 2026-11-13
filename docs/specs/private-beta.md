# Private beta

| | |
| --- | --- |
| **Status** | Proposed; implementation needs approval. |
| **Spec path** | `docs/specs/private-beta.md` |
| **Tracking** | [RLT-20](https://linear.app/jongodb/issue/RLT-20), P3 BETA; RLT-85–89. |
| **Depends on** | [Vision](product-vision.md), [CORE](deal-model.md), [RULES](state-rules.md), [PLAN](plan.md), [NOTIFY](notifications.md), [TRUST](data-rights.md), and the gate's state and purchase specs. |
| **Amends** | CI's required allowlist and Vision's P4 retirement timing: replace `SIGNUP_ALLOWLIST` in P3, while public signup stays P4. Shared search's unconditional Create search form and ROOM's live ordinary-signup check become admission-aware. NOTIFY gains push, cancellation per channel and the parent status rules below. **RLT-86b** edits `ci-hardening.md`'s env contract and `product-vision.md`'s LAUNCH row when implementing this replacement. |

## Problem and decisions

This spec prepares outside households for beta. Decisions made in this spec:

| Decision | Reason |
| --- | --- |
| Use owner grants, a waitlist and a reviewed script. | Control growth without paid services or scoring. |
| Compose existing setup flows and grandfather accounts without `room_invite_only`. | Preserve one facts model and existing Create search rights. |
| Adopt the new RP ID before outside invites. | Only existing users need new keys; avoid old-domain auth dependency. |
| Use 307 for 14 days, then 308. | Preserve rollback while proving the move. |
| Push uses NOTIFY and member devices refreshed on signed-in loads. | Preserve idle reminders and lost-device revocation. |
| Cap TTL at expiry or 12 hours. | Reach temporarily offline phones. |
| Measure household days without actors or categories. | Minimize personal data. |
| Admit states separately; payer gaps do not block. | Principle 12 already names the gap and who to ask. |

Spend defaults to **$0**. Preserve upstream sources, dates, notices and gaps. No lead sales, referral fees, demographics, scores, money movement, AI training or members-only forms.

Auth gates request and delivery, with empty-list-open behavior and account, membership and invite exceptions. `ed51f66` adds rejection. Gate raw endpoints and redemption too. Production and beta share data but pin RP and origin through `BETTER_AUTH_URL`, with host-only cookies. Homes stays landing; the manifest has no worker.

## Gate before the first outside household

Record issue, PR, deployed release, date and evidence. **All** blocks every outside grant; state rows block that state only.

| Required check | Owning Linear issues | Blocks |
| --- | --- | --- |
| [ ] CORE authorization, revocation, Plan and jurisdictions work. | **RLT-34, RLT-35, RLT-103** | All |
| [ ] Manual Plan-to-keys path works without AI or professional adoption. | **RLT-44–46, RLT-110, RLT-111, RLT-57–59, RLT-60, RLT-117, RLT-61**; enabled ROOM scopes **RLT-63, RLT-119, RLT-64** | All |
| [ ] Encryption, guarded access, log and export are verified. | **RLT-69, RLT-70, RLT-60, RLT-117** | All |
| [ ] Deletion, undo, disposal, restore and BETA inventory are verified. | **RLT-71, RLT-122** | All |
| [ ] Env, private diagnostics, headers and limits cover all live builds. | **RLT-28–30, RLT-106** | All |
| [ ] Reviewed policies, notices and brokerage decision are published. | **RLT-18, RLT-78, RLT-80, RLT-122** | All |
| [ ] Counsel clears Hobby for this free invite-only beta. | **RLT-18** | All |
| [ ] Listing limits, kill switches, no stored photos, takedown and licensed replacement work. | **RLT-30, RLT-79, RLT-19, RLT-82**; RLT-19 owns details | All |
| [ ] All eight RULES readiness entries have current evidence. | **RLT-36, RLT-104, RLT-37–40** and state owners | State |
| [ ] PA rules, in-use costs, resale coverage, assistance and Bright route are ready. | **RLT-41–43, RLT-114, RLT-48, RLT-49, RLT-81** | PA |
| [ ] MD guide, 24-jurisdiction costs, Maryland Mortgage Program and Bright route are ready. | **RLT-72, RLT-73, RLT-81** | MD |
| [ ] NC guide, county costs, NCHFA, form rights and Canopy route are ready. | **RLT-75, RLT-76, RLT-83, RLT-18** | NC |
| [ ] Enabled recorded-sales and offer features have legal clearance. | **RLT-18, RLT-80, RLT-66–68, RLT-120** | Capability in state |
| [ ] Admission and owner recovery are rehearsed. | **RLT-86** | All |
| [ ] Setup and resume work. | **RLT-85** | All |
| [ ] Domain, passkeys and redirects are rehearsed. | **RLT-87** | All |
| [ ] Push passes, including real iPhone proof. | **RLT-88, RLT-118, RLT-55, RLT-56** | All |
| [ ] Metrics, baseline, owner access and adapters pass. | **RLT-89** | All |

Apply RULES' eight-entry contract and permitted MLS routes, not state-specific code. Record actual retention, copies and absent feed coverage. Optional enrichment **RLT-74** and **RLT-77**, aggregator work **RLT-84**, and customary payers **RLT-115** (PA), **RLT-125** (MD) and **RLT-121** (NC) are non-blocking. Missing payer: **Customary payer: Not on file · Ask your title company**. Only enrichment may be not applicable.

RULES' owner exception cannot admit outsiders. Pauses stop new grants, not existing access; changed sources follow upstream restrictions without rewriting history. State changes retain national work and explicit gaps. Unknown state waits for clarification. P4 signup requires all three states. Optional AI, paid enrichment, unapproved MLS purchases, professional adoption and personal consent are not blanket prerequisites. Unavailable scopes and uncleared offer outputs stay off. Push need not enable an email digest lacking NOTIFY's postal footer.

## Waitlist and access (RLT-86)

### Public waitlist

Add `/waitlist`, linked from `/login`; retain the authenticated switcher at `/`. Title: **Join the private beta**. Body: **Realti is inviting a few households at a time. Tell us where you plan to buy.**

| Field | Contract |
| --- | --- |
| **Email** | Require at most 254 characters. Reuse auth normalization and validation, without rewriting plus tags or dots. Use `autocomplete=email`. Error: **Enter a valid email address.** |
| **State where you're buying** | Require a selection without a default. Use the US state and DC catalog plus **Not sure yet**, stored null. Error: **Choose a state or Not sure yet.** Never use it as a property or PLAN fact. |
| Contact acknowledgement | Require unchecked **Use this email to contact me about private-beta access. No marketing or referrals.** Save notice version and time; link policy and owner-approved policy contact. |

Button: **Join waitlist**. New, duplicate and honeypot requests all show **Thanks. If we can offer your household a place, we'll email you. Joining the list does not create an account or guarantee an invite.** Send no confirmation mail. Database failure shows **We couldn't save your request. Try again.** Preserve input and announce errors.

Keep one active row per normalized email. Public duplicates change nothing, including consent, state, expiry and position. Corrections require mailbox verification. Order by creation; admit by readiness and capacity, never demographics, financial value or conversion scoring. Promise no rank or invitation date.

Require same-origin POST, validated input under 4 KiB and an accessible form with a hidden honeypot. Use CI's persistent transactional limit pattern: five submissions per IP per rolling hour, 20 per IP per rolling day, one new entry per email per rolling day and 100 new entries globally per rolling day. IP or global exhaustion returns 429: **Too many requests. Try again later.** Address limits retain the generic acknowledgement. Use shared `BETA_ABUSE_KEY` for domain-separated HMAC keys; never store raw IP or log hashes. Missing key or storage fails closed. Expired buckets stop counting immediately and are pruned on access and TRUST cleanup. Rotation pauses intake until old buckets age out. No paid CAPTCHA, address or state in URLs, diagnostics or analytics.

Expire entries 90 days after first submission. Notice: **We use your waitlist request for 90 days, then queue it for deletion. Contact <owner-approved policy contact> to remove it sooner.** Exclude expired entries immediately; TRUST cleans them daily. A later deliberate request may join anew. Pre-account access and withdrawal use that contact with mailbox verification, never public lookup or forced signup.

### Owner invitations and admission

Provide reviewed, dry-run-first `scripts/beta-access.ts` for listing, seed, invite, reissue, revoke and readiness approval or pause. Require target origin, verified owner and operation UUID. Always check schema and erasure fences. Readiness and state checks apply only to new outside grants and reissues; seed, revoke and pause remain available during failures. Store reviewer, date, states and issue and PR evidence; Linear is not a runtime dependency. Output counts unless the owner explicitly requests a private queue listing; never log its emails or states.

Email-bound grants last 14 elapsed days and need no waitlist entry. Use NOTIFY's transactional mail controls. Subject: **You're invited to Realti**. Body: **Your household has a place in Realti's private beta. Sign in with this email within 14 days to get started: <canonical login link>. You can skip setup steps and return later.** No bearer capability or property detail. Failure or absent key means **Not sent**; owner may share the ordinary URL. Reissue replaces an unredeemed grant and expiry; retry does not. Redeemed admission outlives invitation expiry. CORE and ROOM retain scoped removal.

Gate mail request, delivery, account creation and session issuance for magic link and OTP, including raw endpoints. Serialize verified admission with revocation and TRUST fences. Commit a positive `beta_account_admissions` receipt and redemption together. An orphan account without a receipt gains no existing-account bypass. If session creation then fails, retry uses the committed admission; rolled-back verification commits neither. Earlier codes cannot redeem revoked or expired grants. Preserve auth caps and disabled OTP paths; unknown passkeys create no account.

| Authority | Result |
| --- | --- |
| Existing admitted account outside erasure | Receipt preserves authentication, not new scope. |
| Live household grant | Verify email, redeem and permit one owned search. |
| Legacy invitation | Verify email; existing Accept creates membership. |
| ROOM invitation | Reuse its scope checks, opaque return, explicit Join and invite-only marker. |
| Waitlist only or no valid authority | Send nothing. **This email doesn't have access yet. Join the waitlist, or ask someone in your household to invite you.** Link to `/waitlist`. |

Retain `ed51f66` feedback and Check your email for eligible capped or failed sends. Allow TRUST recovery at `/account/deletion` regardless of grant expiry, without workspace access. Waitlist reveals no admission status.

An **ordinary-entitled** or **grandfathered ordinary** account exists at seed time without `room_invite_only`. Legacy partners and agents retain Create search. ROOM-only accounts retain sign-in but need a separate grant to create a household. New collaboration-only accounts cannot bootstrap one. Amend ROOM's live predicate and every create-search entry point; metadata is server-controlled, `input:false`, and never returned. Denial: **To start your own household, join the waitlist. You can keep using households that invited you.** Grants do not replace CORE authorization.

### Allowlist retirement

1. Apply additive schema. **Set `BETA_ACCESS_MODE=legacy` in both environments before deploying RLT-86b.** Deploy dual-read auth and validation with nonempty lists; deployed mode must be `legacy` or `invites`.
2. Seed receipts for every existing verified account, including ROOM-only accounts. Seed household eligibility only for ordinary-entitled accounts and allowlist addresses. Respect TRUST exclusions and recovery. Require verified owner match and durable redeemed owner grant. Record counts; repeat after old requests drain.
3. Prove owner code and passkey login, redemption, raw HTTP denial and both invitation families. Retire incompatible builds, drain requests and challenges, and verify rollback builds before switching both environments to invites mode.
4. Prove owner recovery on both origins. RLT-86b edits CI and Vision, **deploying removal of required-list validation before deleting the environment variable**. Invites mode has no allowlist fallback. Missing storage or entitlement denies new admission.
5. Use a compatible invites-mode build for rollback. Emergency legacy rollback requires a nonempty current entitlement list, TRUST exclusions and owner recovery proof. Never restore old code with an empty list.

## Onboarding (RLT-85)

After first owner-grant sign-in offer `/onboarding`, preserving explicit callbacks. Invitees use Accept or Join instead. Title: **Set up your household**. Intro: **Start a search, invite your people and tell your Plan what you know. Every step is optional.**

| Step | Copy and existing action |
| --- | --- |
| 1 | **Create your search** · **Give your household's workspace a name.** Label **Search name**, blank value, placeholder **Our home search**. **Create search and continue** uses existing validation and atomic `createSearch` and `ensurePlan`. |
| 2 | **Invite your partner** · **A partner can see your household's notes, offers, Plan and documents. Invite only someone you want to share these with.** **Invite partner** opens its existing form. |
| 3 | **Invite your agent** · **Work with your buyer's agent here. You can keep going without one.** **Invite agent** opens the `realtor` form, displayed **Buyer's agent**. |
| 4 | **About your purchase**, PLAN intro and privacy notice. **Open purchase questions** links to `/s/<id>/plan/intake` with a fixed validated return. **Continue setup** follows existing Save facts without requiring answers. |

Every step offers **Back**, **Skip for now**, **Finish later**. Skipping creation creates nothing; later steps show **Create a search to finish this step** with Create search and Skip. Skip never submits typed values. Back reads saved data. Retain invite caps, 14-day expiry and errors; **Invitation sent** requires send handoff, and Continue never resends. No automatic Deal enrollment or adoption requirement.

Reuse RLT-44 readers, sole writer, provenance, mutation and revision checks, events and errors. Do not fork fields or professional confirmation. No home is required; property questions wait for one. Location remains Census-derived, never waitlist state. Not sure is unknown.

Final action **Go to homes**, exit and completion land at `/s/<id>` or `/` without a search. Show **Setup saved. You can finish any step later.** Without search: **Setup saved. Create a search whenever you're ready.**

Store only user, version, cursor, skips, owned search and exit time in `beta_onboarding`. Actions write progress; reads and prefetch do not. Cross-device resume chooses earliest unfinished unskipped step, or last skipped if all visited, after checking actual data. Create races return the existing search. Show pending, accepted and facts separately; revoked or expired work may reopen without sending. Keep **Finish household setup** in Homes and the account menu after card dismissal, alongside home and brief links. Partners use PLAN but cannot edit buyer setup or invite. Existing households get no forced wizard.

Use one column, existing tokens, **Step N of 4**, 44px actions, 320px width and 200% zoom. Preserve labels, focus, announced errors and saves, input and reduced motion; keyboard must not cover controls. Wrapper copy lives in `lib/copy/private-beta.ts`. Defer passkey and push offers until exit or Account.

## Domain and owner cutover (RLT-87)

`NEW_ORIGIN` means one owner-selected HTTPS host on Realti's own domain, not an available-name claim. Redirect apex and www alternatives there. Production leaves `https://realti.jondevs.com`; beta keeps `https://realti-beta.jondevs.com` and separate RP ID, cookies and links. Identity and data remain shared.

### Passkeys

Primary evidence checked **2026-11-12**:

| Source | Finding |
| --- | --- |
| [WebAuthn Level 3](https://www.w3.org/TR/2026/REC-webauthn-3-20260825/#sctn-related-origins), Recommendation **2026-08-25** | Related Origin Requests (ROR) authorizes exact additional origins through `https://<RP ID>/.well-known/webauthn`, retaining the same RP ID. It cannot rewrite a credential's binding. |
| [Chrome announcement](https://developer.chrome.com/blog/passkeys-updates-chrome-129) | Chrome **128+**, **August 2024**. |
| [WebKit announcement](https://webkit.org/blog/15865/webkit-features-in-safari-18-0/#passkeys) | Safari **18**, **2024-09-16**. |
| [Firefox release](https://www.firefox.com/en-US/firefox/152.0/releasenotes/) and [implementation](https://bugzilla.mozilla.org/show_bug.cgi?id=2010193) | Firefox **152+**, **2026-06-16**; earlier unsupported claims are outdated. |
| [Google ROR guide](https://web.dev/articles/webauthn-related-origin-requests); installed plugin **1.7.7** | Unsupported clients fail relation checks. The plugin uses one RP ID for creation and verification; not every credential manager or embedded browser is guaranteed. |

Adopt the new production RP ID and expected origin from `BETTER_AUTH_URL`. ROR would retain the old identity or need multiple ceremony paths; DNS cannot transfer keys. Use email recovery, without federation or token bridges. Retain old keys for beta and rollback. No RP metadata exists; never infer host or label them migrated. Cut over before outside invites so only existing accounts need new passkeys.

Login copy: **Realti has a new address** · **Passkeys saved for our old address won't work here. Use an email link or code, then add a passkey for this address. Your household is still here.** Email resolves the same account. After fresh email sign-in: **Add a passkey for Realti's new address** · **Save a new passkey to sign in here next time. You can still use email.** Buttons: **Add passkey**, **Not now**. Reuse Sign-in's ceremony and 24-hour freshness. Success: **Passkey added for this address**. Failure: **Couldn't add a passkey. Try again from your Account page.** Cancel remains recoverable. Keep origin-local offer state, 30-day dismissal and Account Add. Old-key removal remains optional after testing, with its device-copy warning.

### Configuration and redirects

Use validated configured origins, never Host or forwarded headers. Trusted origins are exact and deployment-specific; pin WebAuthn origin separately. Keep host-only Secure, HttpOnly, SameSite=Lax cookies, auth rows, durations and `AUTH_SECRET`. Sign in anew; no cookie bridge, preview wildcard, parent-domain trust, cross-environment ceremony or old-origin action exception. Follow [Better Auth security](https://better-auth.com/docs/reference/security) and [cookies](https://better-auth.com/docs/concepts/cookies).

Inventory auth, invitation, offer, NOTIFY, TRUST and policy URLs. Also replace the hardcoded listing-read User-Agent origin in `lib/listings/fetch-listing.ts` and its `docs/specs/decision-room.md` contract with the canonical origin. Preserve identification format. Keep invitation tokens in protected paths, ROOM returns opaque and destination authorization current. Reuse `acceptedCallbackUrl`: reject absolute URLs, scheme-relative paths, encoded separators, backslashes and double-encoding bypasses; invalid input goes to `/`.

| Old-host request | Policy |
| --- | --- |
| Ordinary GET or HEAD | Fixed new-origin **307 for 14 days, then 308**. Forward only tested paths and benign query keys, never supplied target hosts or arbitrary callbacks. Unknown input goes to `/`. Use no-referrer and capability-path log redaction. |
| Magic-link verification | Never redeem or forward the token, even unexpired. Return **303** to fixed new `/login?notice=old-link`: **This sign-in link is for Realti's old address. Request a new email here, or enter your code.** Code retains its original expiry and current admission checks. |
| POST or auth ceremony | Return 409: **Realti moved. Reload at the new address and try again.** Never replay bodies or mint transferable sessions. |
| Unsubscribe POST or webhook | Keep narrow signed compatibility handlers without redirects, using NOTIFY keys and receipt reconciliation. Keep unsubscribe POST working for 90 days after last old-origin send. Human confirmation GET may redirect safely. |

Test every route family. Do not forward signed document or export capabilities; request fresh ones under TRUST. Retain old DNS and TLS through compatibility and rollback.

### Owner runbook

1. Approve domain, costs and owner-approved policy contact. Prepare code before owner DNS, TLS and sender setup.
2. Inventory env names, sender, Reply-To and compatibility duties; preserve private settings and rollback release. Rehearse locally.
3. Deploy compatibility while the old origin remains canonical. Check all writers, recovery, invitations, TRUST links and beta isolation. Pause grants and NOTIFY; drain workers and in-flight attempts using NOTIFY's switch procedure. Preserve keys, identities and budgets.
4. Owner sets new production configuration, leaving beta unchanged, deploys and activates redirects. Reselect NOTIFY origin and generation after drain. Update webhooks while honoring old receipts.
5. Fresh-browser proof covers link and code sign-in, new passkey, existing work, invite, hostile origin, deep links, old-link recovery and unsubscribe POST. For old Home Screen apps: **Add Realti at its new address to your Home Screen. Enable notifications again there.** Permissions do not transfer. Revoke obsolete-origin devices explicitly after drain.
6. Resume sender, then grants after gate approval. Observe sanitized counts and errors; failure stays paused. Use 308 at day 14.
7. Rollback pauses and drains, restores compatible release and settings, reverses redirects and reselects NOTIFY. Keep rows and keys; email recovers new keys on the old host. Prove recovery; never restore empty-list-open code.

## Web push inside NOTIFY (RLT-88)

Use [RFC 8030](https://www.rfc-editor.org/rfc/rfc8030), [RFC 8291](https://www.rfc-editor.org/rfc/rfc8291) encryption, [VAPID](https://www.rfc-editor.org/rfc/rfc8292) and [web-push](https://github.com/web-push-libs/web-push). Generate keys locally; expose only the public key. `VAPID_SUBJECT` uses the owner-approved policy contact URI. Only selected production enrolls and sends; isolate rehearsal keys. Missing config: **Push is unavailable. Check your Plan for dates.** Relays handle transport metadata; no paid push service, Firebase project or new scheduler.

[WebKit](https://webkit.org/blog/13878/web-push-for-web-apps-on-ios-and-ipados/) and [Apple](https://developer.apple.com/documentation/usernotifications/sending-web-push-notifications-in-web-apps-and-browsers), checked **2026-11-12**, require **iOS and iPadOS 16.4+**, Home Screen installation and a permission-requesting tap. Ordinary iPhone tabs are insufficient. Safari requires visible notifications, not silent pushes; no Developer Program enrollment is needed.

### Worker and consent

Keep existing manifest display and icons; set stable same-origin `id` and `scope` to `/`. Serve HTTPS `/sw.js` with JavaScript MIME, no-cache and no-store headers; register with `updateViaCache:none`. Handle push and click using `event.waitUntil`. Always display fixed content, including for malformed payloads; click opens or focuses only same-origin `/notifications`. Never execute supplied content, intercept fetches, cache private data or documents, sync in background or track.

Use NOTIFY settings. Device and per-search consent are separate and initially off:

| Control or state | Copy and behavior |
| --- | --- |
| **Enable push on this device** | **Get generic notices on this device. Details stay behind sign-in. Your browser's push service handles delivery.** Prepare worker before tap; then request permission and subscribe with `userVisibleOnly:true` and VAPID key. Claim enabled only after authenticated save. |
| **Push reminders for dated steps** | **Reminders run once a day, 3 days before, 1 day before and on the due date. They may arrive late or not arrive. Check your Plan for current dates.** |
| **Weekly push digest** | **Get a weekly notice when there are changes you can see.** ROOM's Plan lenders and light roles remain excluded. |
| **Copy me on other Plan reminders** | Require reminders and Step access for this separate household-only switch. |
| iPhone not installed | **On iPhone or iPad, add Realti to your Home Screen, open it there, then enable push. Requires iOS or iPadOS 16.4 or later.** Explain Share, then Add to Home Screen. |
| Permission denied | **Push is blocked for Realti. Change notification permission in your device or browser settings, then return here.** Never reprompt automatically. |
| Unsupported | **This browser can't receive push. You can use email reminders or check your Plan.** |
| No live subscription | **Push is off on this device**. |
| Disable | **Stop push on this device** revokes enrollment and best-effort unsubscribes. **Stop all push** removes own devices and switches, leaving email independent. |

Apply NOTIFY consent timestamps, copy versions, access epochs and user locks. Email unsubscribe remains email-only; signed-in **Stop all optional notifications** disables both channels. Resume restores nothing. Rejoin requires fresh consent; adding a device enables no kind. Nobody subscribes another member, and prompts wait until onboarding ends.

### Durable devices

Store `push_subscriptions` with UUID, cascading member and opaque device references, origin, private endpoint and unique endpoint hash, encryption keys, VAPID version, creation and confirmation times. **Do not use a session foreign key.** Allow five live subscriptions per member and origin; require removal when full. Registration must be authenticated, same-origin and at most 8 KiB with positive key validation. Derive identity server-side. Endpoint transfer requires unsubscribe and a new subscription. Device lists expose labels and IDs, never capabilities.

On **every signed-in page load**, call `getSubscription()` without prompting and synchronize through an authenticated action. Refresh confirmation or show the off state. Never delete by age, settings inactivity or natural session expiry.

Revocation bindings survive session renewal. Explicit sign-out or remote revocation removes the device; expiry or pruning does not. Remove enrollment before clearing auth, then best-effort unsubscribe and close notices. Lost devices remain revocable after expiry. Other removals are Stop push, account erasure, cutover revocation or provider **404 or 410**, never 90-day inactivity. Membership fences suppress scoped work without changing consent.

RLT-122's daily **`/api/cron/data-rights`** worker clears revoked capabilities, obsolete bindings and expired attempt details; it never treats session expiry as revocation. VAPID changes require explicit re-enrollment. Retain old versions while subscriptions remain live.

At registration and send, enforce public HTTPS on port 443, bounded DNS, connection, body and time, and no redirects. Reject credentials, fragments, IP literals and private or reserved destinations. Accept only `fcm.googleapis.com`, `updates.push.services.mozilla.com`, proper subdomains of `push.apple.com` and **`*.notify.windows.com`**, with suffix boundaries. Unknown providers require review. Preserve opaque paths; never use obsolete Firebase API-key auth. Sources checked **2026-11-12**: [Web Push Protocol](https://web.dev/articles/push-notifications-web-push-protocol), [Mozilla](https://mozilla-services.github.io/autopush-rs/), Apple and [Microsoft WNS](https://learn.microsoft.com/en-us/windows/apps/develop/notifications/push-notifications/wns-overview). Microsoft specifies variable subdomains under `notify.windows.com`.

### Delivery differences from email

Reuse NOTIFY's eligibility, digest, single-sender and [delivery contract](notifications.md#durable-state-and-idempotency), including schedule, leases, budgets and tombstones. Pending invitees and unassigned contacts remain ineligible. Add no evaluator or journal.

Freeze channels and device targets before first attempt. Opportunity and envelope identities ignore channel, origin and deployment. Later consent cannot replay them.

Add nullable versioned `channel_plan` to `notification_deliveries`: null retains legacy email; otherwise store consent revisions, **per-opportunity channel masks**, independent copy eligibility and targets. Add `notification_channel_deliveries`, unique by envelope, channel and subscription identity, with an email uniqueness index and NOTIFY attempt fields. Retain dedupe after capability removal. Retire old dispatchers before channel plans, especially push-only batches.

Each child uses its masked opportunities for fingerprint and payload; push copies never enter email. Channel-only consent or device changes cancel affected children; shared authorization, context or deletion changes cancel the parent. This amends NOTIFY's whole-envelope preference cancellation. Email retains its existing retry and idempotency contract; map new receipts to email children while supporting historical parent receipts.

Parent stays pending or claimed until settled: unknown if any child is uncertain, otherwise accepted if any succeeded, failed if all attempts failed, skipped if none attempted. Email delivery proves no push display.

Apply NOTIFY's logical ceilings once across channels. Email attempt budgets and suppression stay email-only. Add push caps of **300 endpoint attempts per rolling 24 hours and 9,000 per rolling 31 days**, allowing five devices. Failure never enables another channel or fallback email.

Unlike email, push gets **one HTTP attempt per envelope and subscription**, durably marked before HTTP. Crash or timeout becomes unknown without retry. A 429 or 5xx fails this notice and backs off future unsent work using Retry-After; 401 or 403 pauses that key version. Sibling devices and email may attempt the frozen batch within NOTIFY's budget, never regrouping or catching up. Do not dispatch with `after()`.

Always show title **Realti**, body **You have a Plan update. Open Realti to see it.**, static icon and opaque tag. Payload is encrypted, under 1 KiB: version, envelope ID, fixed type and `/notifications`. Include no names, counts, addresses, Step titles, dates, money, document content or auth tokens. Use normal urgency and **TTL equal to remaining opportunity lifetime, capped at 12 hours**; combined notices use earliest expiry. Never send expired work. Display without private fetch; clicks create no analytics or access grant and reauthorize at destination. Status: **Accepted by push service**, never Delivered or read. NOTIFY retention applies, with no endpoints in tombstones.

## First-party Success measures (RLT-89)

Use first-party database rows, not an analytics SDK, tracking cookie, fingerprint, ad pixel, cross-site ID, replay or open tracking. Auth and device state retain their own purpose; TRUST and NOTIFY retain theirs.

One owned search and Plan is a household. Server-controlled `beta_households` includes newly created owner-admitted households after capture starts, excluding owner, demo and test searches. Legacy history says **Measurement history: Not on file**. Skipped setup remains in denominators. Use elapsed UTC time from search creation, `t0`.

| Measure | Computation |
| --- | --- |
| **Activation** | First instant before `t0 + 7 days` when an accepted active nonbuyer member, an active agent or valid pending agent invite, and three sourced PLAN facts coexist: financing, first-time buyer and home to sell. RLT-44 provenance and as-of are required. False counts; unknown and bare legacy values do not. An accepted agent may meet both membership conditions. |
| **Activation rate** | Qualified households divided by households with complete seven-day windows. Younger cohorts say **Still within 7 days**. Save only qualification time and definition. Activation never gates use. |
| **Week-4 retention** | Households with a qualifying buyer or partner change in `[t0 + 21 days, t0 + 28 days)`, divided by households with complete 28-day windows. Active means saved change, not reading. |
| **Participants per Deal** | Average distinct effective buyers, partners and exact-Deal professionals across retained Deals, including closed and terminated attempts. CORE effective joins and invite epochs exclude family, invitations, removed or suspended users, tombstones, Plan-only lenders and duplicates. Label the population. |
| **Loop closure** | Fraction of those Deals with effective exact-Deal lender or title participation. Attorney-only is separate; contacts, assignments and invitations do not count. Vision owns any definition change. |
| **North star** | Buyer-confirmed CORE closed Deals. Do not infer closing from listing sold, acknowledgement or Steps. |

Require authorized buyer or partner at write time. Qualifying commits include search and brief edits, home additions or material edits, votes, comments, notes, invitations or acceptance, intake and Plan changes, Step states, dates or assignments, offers, confirmed Deal lifecycle, published or shared Documents and ROOM questions or answers. Exclude reads, prefetch, session renewal, setup progress, skips, no-ops, retries, workers, source refreshes, notifications, AI-only changes, unpublished uploads and professional-only work.

`beta_activity_days` has **`(plan_id, UTC day)`**, first time and last time only: **no actor or category**. Write transactionally with existing command idempotency, never rendering or `after()`. First and last preserve partial-day boundaries. Instrument both deployments; `updated_at` is not history.

Under the Plan lock, evaluate activation on membership acceptance or removal, agent invitation issue or revoke and intake save. Never backfill. Earned qualification survives later edits. Keep daily markers 90 days and milestones for search lifetime. Show the latest 12 complete weekly creation cohorts with incomplete observations labeled. Store capture start and definition; recompute after exclusions or deletion, without a permanent aggregate archive.

`/admin/beta` uses the verified `RULES_ADMIN_EMAIL` predicate; others receive not-found without props. Serve fixed cohorts and overall last-12-weeks results privately with no-store, no drilldown or roster export. Show **Source: Realti's saved activity and participation records**, definition, capture start and **As of <UTC timestamp>**.

Counts below ten show **Fewer than 10**. Rates and averages require ten denominator records; rates also suppress nonzero numerator or complement below ten. Show **Not enough households or deals yet**; zero denominator says **No eligible households or deals yet**, never 0%. Suppress after cohort and deletion filtering, including API and RSC output. No exact-value escape or arbitrary filters. P4 DATA alone owns public benchmarks and consent.

## Data rights and request contract

Every enabling PR registers BETA tables and typed references with [TRUST's export, erasure and restore inventory](data-rights.md#ownership-and-handoffs). RLT-122 owns cleanup and policy, LEGAL disclosure. Preserve TRUST grace, access log, export limits, receipts, backup and delayed-cleanup contracts.

| Data | BETA retention and adapter inputs |
| --- | --- |
| `beta_waitlist` | Email, state, notice version and times last 90 days or until withdrawal or redemption. Export buyer's retained entry. Purge by normalized email before auth deletion, including unlinked entries. Pre-account requests use the owner-approved policy contact. |
| `beta_access_grants` and `beta_account_admissions` | Store kind, email, lifecycle, user and grant references, readiness and operation UUID. Receipt has unique cascading user and verification time. Terminal unredeemed grants last 31 days; admission lasts for the account. Erase identity; null never grants access. Search deletion retains account admission. Export own kind and times. Readiness excludes applicant data. |
| Onboarding | Keep progress with cascading user until account deletion; clear search-bound progress on search purge. Export own state. |
| Push | Apply device removal above and NOTIFY delivery retention. Export own settings, safe labels, origin and times, never capabilities, session references or others' preferences. |
| Metrics | Cascade with Plan. Export cohort, milestone and 90-day household markers without people. Another member's erasure preserves shared days; search purge deletes them. Recompute reports and invalidate affected exports. |

TRUST fences cover admission, setup, capture and sending. Expired records deny use immediately. Waitlist withdrawal has no account grace. Limiter HMACs expire within 24 hours, outside metrics and exports.

Use CORE schema conventions and NOTIFY preference IDs. Add tables or nullable columns only. Generate with `npm run db:generate` and check with `npm run db:check`; owner approves reviewed new statements applied by bounded, shape-checked scripts. Shared Neon has no migration table: never `db:migrate`, replay or startup migration. Rebase metadata; retain rollback data.

Reads stay private and no-store without shared auth caches. Actions reauthorize and revalidate with async params and headers. Rendering writes no setup or metrics. Await NOTIFY dispatch; `after()` is not durable. Layout checks are insufficient authorization.

## Verification and PR plan

Tests name `docs/specs/private-beta.md`. Use fakes, PGlite, local Postgres races, Playwright and axe. Prove section boundaries, typecheck, lint and `/review` without open issues. Never call real services.

All rows depend on RLT-20 approval, CORE **RLT-34, RLT-103**, home context **RLT-35**, and RULES **RLT-36, RLT-104, RLT-37**. Enablement also needs TRUST **RLT-69–71, RLT-122**, LEGAL **RLT-18, RLT-78** and the gate.

| PR and dependencies | Change and first failing test | Schema and owner action |
| --- | --- | --- |
| **RLT-86a**, CI RLT-28 and RLT-30 | Add admission foundations. `tests/beta/waitlist.test.ts`: **“Duplicates change nothing and cannot extend retention.”** | Add admission tables and nullable metadata. Owner approves SQL, policy, contact and key; dry-runs seed with grants off. |
| **RLT-86b**, 86a and enabled ROOM RLT-119 | Gate auth and Create search; amend CI, Vision, shared-search and ROOM. `tests/beta/access.test.ts`: **“Revocation defeats an issued code; seeded users keep access.”** | Reuse schema. Set `BETA_ACCESS_MODE=legacy` before deploy; seed, drain, switch and prove recovery. Deploy removed list validation before deleting the variable. |
| **RLT-85**, 86b and PLAN RLT-44 | Compose setup and resume. `tests/ui/private-beta-onboarding.spec.ts`: **“Skip and resume without duplicate search, invitation or facts.”** | Add onboarding table. Owner approves SQL and deploys after intake. |
| **RLT-87**, 86b and enabled auth and link seams | Move canonical identity and User-Agent; amend decision-room. `tests/auth/private-beta-domain.test.ts`: **“Email recovery replaces an old RP key safely.”** | No schema. Owner purchases only after approval and runs configuration, cutover, 14-day redirect and rollback proof. |
| **RLT-88a**, NOTIFY RLT-118; domain before enrollment | Add worker, consent and durable devices. `tests/beta/push-subscriptions.test.ts`: **“Idle devices survive expiry; explicit revocation stops push.”** | Add push tables and nullable channel plan. Owner approves SQL, keys, contact and compatibility. |
| **RLT-88b**, 88a, NOTIFY RLT-118, RLT-55 and RLT-56; enabled ROOM RLT-119 and RLT-64 | Add channel delivery amendments. `tests/notifications/private-beta-push.test.ts`: **“Three Steps share one batch; crash never repeats push.”** | Add channel table. Owner approves SQL, drains dispatchers and selects production; proves actual iPhone Home Screen and desktop delivery, distinct from fakes. |
| **RLT-89**, PLAN RLT-44 and current domain writers | Capture household metrics. `tests/beta/success.test.ts`: **“Days 7, 21 and 28 exclude retries and professional activity.”** | Add metric tables. Owner approves SQL and disclosure; verifies baseline, exclusions and all writers before capture. |

Each row includes TRUST adapters. Split 86 and 88 for reviewable foundations; create tracker rows after approval without duplicate outcomes.

## Open questions for the owner

- **Domain:** Recommend an available nonpremium `.com` and canonical host; [Porkbun](https://porkbun.com/products/domains), checked **2026-11-12**, lists **$11.81 yearly** registration and renewal, with no free tier. Budget **$12–20 yearly**, subject to quote and approval.
- **Hosting:** Recommend **Hobby at $0** while beta is free and earns no revenue, subject to RLT-18 clearance; move to Pro before a paid tier. [Terms](https://vercel.com/legal/terms#4-hobby-plan) restrict Hobby to personal or non-commercial use; [fair-use rules](https://vercel.com/docs/limits/fair-use-guidelines) apply. [Developer seats](https://vercel.com/docs/plans/hobby), checked **2026-11-12**, cost **$20 monthly**. Having no revenue does not establish eligibility; counsel clearance and upgrade approval remain required.
- **Privacy:** Recommend first-party metrics, generic relay push, 90-day waitlist and activity retention and an owner-approved policy contact at **$0**. LEGAL and TRUST approve purposes and processors before enablement.
- **Legal promises:** Recommend reviewed terms and access, recovery and retention disclosures through **RLT-18, RLT-78, RLT-122**. Promise no availability, invite date or delivery. Counsel has no assumed free tier; obtain an approved quote.
