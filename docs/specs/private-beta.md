# Private beta

| | |
| --- | --- |
| **Status** | Proposed; docs only. Product implementation follows approval. |
| **Spec path** | `docs/specs/private-beta.md` |
| **Tracking** | [RLT-20](https://linear.app/jongodb/issue/RLT-20), P3 BETA; RLT-85–RLT-89 |
| **Depends on** | [Vision](product-vision.md), Success, Notifications and Principles; [CORE](deal-model.md), [RULES](state-rules.md), [PLAN](plan.md), [NOTIFY](notifications.md), [TRUST](data-rights.md), [CI](ci-hardening.md), [Sign-in](sign-in-and-account.md), [Shared search](shared-search.md), [Family](family-role.md), [ROOM](deal-room.md). State and purchase gates reference [PA](state-pa.md), [MD](state-md.md), [NC](state-nc.md), [COST](cash-to-close.md), [PROP](property-facts.md), [DEAL](deal-timeline.md), [DOCS](documents.md) and [OFFER](offer-options.md). |
| **Amends** | CI's required `SIGNUP_ALLOWLIST` and Vision's P4 retirement timing: retire that variable in P3 only after the database invitation gate replaces it. Public signup remains P4. Extends NOTIFY with a push channel; changes no reminder, role or state-rule policy. |

## Problem and decisions

Outside households need controlled access, useful setup and durable sign-in; the owner needs privacy-friendly evidence of collaboration and return. Decisions made in this spec:

| Decision | Reason |
| --- | --- |
| Owner-issued email grants, separate from collaboration invitations. | Control household growth without requiring owner approval for professionals. |
| Reviewed admission script; owner-only metrics page. | Keep beta operations small. |
| Email/state waitlist with on-screen acknowledgement. | No unsolicited mail, CAPTCHA spending or buyer scoring. |
| Compose existing search/invitation/RLT-44 intake flows. | One facts/roles model. |
| New RP ID with guided email recovery/passkey re-add. | Avoid permanent old-domain authentication dependency. |
| Push under NOTIFY's batches/limits. | One reminder engine. |
| First-party database measures. | No tracking SDK, ad cookies or paid analytics. |
| Per-state readiness. | Unready MD/NC does not block ready PA. |

Spend **$0** by default. Upstream property/legal facts keep sources/as-of/notices and **Not on file** follow-ups. No referral fees, demographics, people scores, money movement, AI training or members-only form reproduction.

At `9f090e8`, `lib/auth.ts` and `lib/email/send-magic-link.ts` gate mail; empty allowlist means open, existing accounts/memberships/pending invites bypass it. `ed51f66` supplies no-access copy. Code redemption/raw auth routes also need the new gate. Production/beta share identity/data; their different `BETTER_AUTH_URL` values pin RP/origin/links and host-only cookies. Existing manifest is standalone, without a worker. `/` is the switcher; search landing is Homes.

RLT-44 was read at `feature/rlt-44-household-intake` (`419d96c`): reuse `readIntakeView`, `saveIntake`, revision/mutation checks, `plan.facts_saved` and `/s/[searchId]/plan/intake`. Source specs' historical inventories do not prove deployment.

## Gate before the first outside household

**All invites** rows block issuing any outside-household grant; **State** rows block that state only. Owner records issue/PR, deployed release, verification date and evidence in the admission-readiness record. Merge alone is insufficient; this spec asserts no gate complete.

| Check | Owning Linear issue(s) | Blocks |
| --- | --- | --- |
| [ ] CORE authorization/revocation, one Plan and jurisdictions work. | **RLT-34, RLT-35**, schema **RLT-103**. | All invites |
| [ ] Manual Plan-to-keys path, guarded documents and household completion work without AI or professional adoption. | PLAN **RLT-44–46/RLT-110/RLT-111**; DEAL **RLT-57–59**; DOCS **RLT-60/RLT-117/RLT-61**. ROOM **RLT-63/RLT-119/RLT-64** gates its enabled scopes. | All invites; optional professional scopes may stay disabled. |
| [ ] Private encryption, fail-closed access/logging and buyer export are verified. | TRUST **RLT-69, RLT-70**, DOCS **RLT-60/RLT-117**. | All invites |
| [ ] Deletion, seven-day undo, disposal, independent receipts and restore rehearsal work; actual retention/copies and every BETA adapter are inventoried. | TRUST **RLT-71, RLT-122**. | All invites |
| [ ] Env validation, private diagnostics, headers and durable limits protect every live entry point; incompatible deployments are retired. | CI **RLT-28–30**. | All invites |
| [ ] Counsel-reviewed terms/privacy/notices are published at sign-in/footer, covering BETA processing and Principles 4/9. | LEGAL **RLT-18/RLT-78**, TRUST **RLT-122**. | All invites |
| [ ] Persistent listing limits, per-site kill switches, no copied/stored listing photos, published takedown process and licensed replacement wherever covered. | **RLT-30/RLT-79**, MLS **RLT-19/RLT-82**. RLT-19's listing-feed spec owns details. | All invites; absent feed coverage must be recorded. |
| [ ] RULES readiness's eight entries have current reviewed evidence: rules, local costs, assistance, enrichment, MLS, comps, legal and buyer agreement. Only enrichment may be not-applicable. | **RLT-36/RLT-104/RLT-37–40**, state/MLS owners. | State |
| [ ] PA rules, in-use local costs/resale coverage and assistance are ready. | **RLT-41–43/RLT-114/RLT-115**, COST **RLT-48/49**. | PA only |
| [ ] MD guide, current 24-jurisdiction costs and Maryland Mortgage Program links are ready. | **RLT-72/73**; **RLT-74** enrichment optional. | MD only |
| [ ] NC guide, reviewed county costs and NCHFA links are ready; unresolved levies/form rights remain gaps. | **RLT-75/76**, **RLT-18** legal/form permission; **RLT-77** enrichment optional. | NC only |
| [ ] Enabled recorded-sales/options have per-state legal clearance; otherwise generation, DTOs, snapshots and draft fill stay off. | **RLT-18**, OFFER **RLT-66–68**. | Capability/state only |
| [ ] Private admission and owner recovery/rollback are rehearsed. | **RLT-86**. | All invites |
| [ ] Skippable setup/resume uses real intake and invitations. | **RLT-85**. | All invites |
| [ ] Owned-domain cutover, email recovery, passkey re-add and safe links/redirects are rehearsed. | **RLT-87**. | All invites |
| [ ] Push consent, privacy, cleanup and NOTIFY integration pass, including actual iPhone Home Screen proof. | **RLT-88**; **RLT-118/RLT-55/RLT-56**. | All invites; members may decline push. |
| [ ] Measures, capture start, owner access and TRUST adapters are verified. | **RLT-89**. | All invites |

Reuse RULES readiness data, never state-specific code branches. Its admin-owned-search private-use exception grants no outside-household/signup bypass. A paused state stops new grants, not existing workspace access. Source changes follow RULES/PLAN warnings and restrictions without rewriting dates/history. Changing states keeps national work/explicit gaps, never enables unready guidance; unknown state waits for clarification before admission.

P4 public signup still requires PA, MD and NC readiness. Paid enrichment, optional AI, an MLS purchase and personal notification consent are not blanket beta prerequisites. Push integration does not require enabling a digest without NOTIFY's postal footer. GitHub's billing block stays untouched; local proof and owner rehearsals are still required.

## Waitlist and access (RLT-86)

### Public waitlist

Public `/waitlist`, linked from `/login`; retain `/`'s signed-in behavior. Title **Join the private beta**. Body **Realti is inviting a few households at a time. Tell us where you plan to buy.**

| Field | Contract |
| --- | --- |
| **Email** | Required, ≤254 characters; existing auth trim/lowercase/email validation, no plus-tag/dot rewriting; `autocomplete=email`. Error **Enter a valid email address.** |
| **State where you're buying** | Required selection, no default; US state/DC data catalog plus **Not sure yet** stored null. Error **Choose a state or Not sure yet.** A contact declaration, never a property/Plan fact. |
| Contact acknowledgement | Required, unchecked: **Use this email to contact me about private-beta access. No marketing or referrals.** Store notice version/time; link policy/contact. |

Button **Join waitlist**. Same on-screen acknowledgement for valid new, duplicate and honeypot requests: **Thanks. If we can offer your household a place, we'll email you. Joining the list does not create an account or guarantee an invite.** No confirmation email or marketing subscription. Database failure: **We couldn't save your request. Try again.** Preserve input/announce errors.

One active row per normalized email. Public duplicates change no state, consent, expiry or position and reveal no existence. Owner corrections require verified mailbox requests. Queue order is creation time; admission uses readiness/capacity, never demographics, financial value or conversion scoring. Promise no rank/date.

Same-origin POST, ≤4 KiB body, hidden honeypot outside accessibility tree; no paid CAPTCHA. CI's persistent transactional limiter pattern enforces **5/IP/rolling hour, 20/IP/day, one new entry/email/day and 100 new entries/day globally**. IP/global exhaustion: 429 **Too many requests. Try again later.** Address/duplicate limits use the generic acknowledgement. Store only domain-separated HMAC limiter keys under shared **BETA_ABUSE_KEY**; no raw IP/logged hashes. Missing key/storage fails closed. Expired buckets stop counting immediately; prune on access and TRUST cleanup. Rotation pauses intake until old live buckets age out. Never put addresses/state in URLs, diagnostics or analytics.

Expire pending entries **90 days after first submission**, not duplicate contact. Notice: **We use your waitlist request for 90 days, then queue it for deletion. Contact <approved privacy contact> to remove it sooner.** Exclude expired entries immediately; daily TRUST cleanup deletes them. A later deliberate submission may join anew. Pre-account access/withdrawal uses that monitored contact with mailbox verification, not a public lookup or forced signup. Policy approval is required below.

### Owner invitation and authentication

Reviewed dry-run-first **scripts/beta-access.ts** lists requests, seeds access, invites/reissues, revokes unredeemed grants and approves/pauses readiness. No write-admin page. Require target origin, verified owner identity and operation UUID. Schema/identity/erasure checks always apply; readiness/state checks apply only to new outside-household invite/reissue. Entitlement-preserving seed, revoke and pause remain available when readiness fails. Readiness stores issue/PR evidence, reviewer/date and admitted state codes; no runtime Linear dependency. Normal output is counts; explicit private queue listings may show email/state, never logs.

An owner-issued email-bound household grant expires after **14 elapsed days** and need not originate on the waitlist. Meter invitation email through NOTIFY's transactional seam, suppression/budgets/idempotency: subject **You're invited to Realti**; body **Your household has a place in Realti's private beta. Sign in with this email within 14 days to get started: <canonical /login link>. You can skip setup steps and return later.** No bearer capability or property details. Missing key/failure means **Not sent**; owner may share the ordinary login URL manually. Explicit reissue replaces the unredeemed grant and expiry; retry does neither. Revoked/expired grants cannot redeem an earlier auth code. Verified redemption preserves access beyond invitation expiry; scoped removal remains CORE/ROOM's flow.

Check admission at mail request/delivery, first-account creation and session issuance for magic-link **and** OTP, including raw Better Auth HTTP/API calls. Serialize redemption with revocation, preserving deletion fences and single-account identity. Use a positive `beta_account_admissions` receipt per verified account (household or collaboration). An orphan user row from failed first-signup has no receipt and cannot use the existing-account exception. Commit receipt/redemption at verified admission under the same locks as revocation; if subsequent session creation fails, retry uses that committed admission, never a second identity/grant. Rolled-back verification commits neither. A valid code proves mailbox control, not current admission. Unknown passkeys create no account; disabled OTP endpoints and auth caps remain.

| Current authority | Result |
| --- | --- |
| Existing admitted, non-erasing account | Positive admission receipt preserves sign-in, including owner recovery; it grants no new scope. |
| Live owner household grant | Verify mailbox, redeem grant and permit one owned search. |
| Live legacy search invitation | Verify mailbox; existing Accept grants only its membership. |
| Live ROOM invitation | ROOM status/scope checks, opaque return reference and explicit Join; retain server-controlled invite-only marker. |
| Waitlist only, expired/revoked grant, none | Send no email/code. **This email doesn't have access yet. Join the waitlist, or ask someone in your household to invite you.** Link **Join the waitlist** to `/waitlist`. |

Keep `ed51f66`'s truthful rejection; eligible capped/failed sends retain Check your email. TRUST pending-account deletion recovery remains allowed at `/account/deletion` regardless of grant expiry, without workspace access. Waitlist reveals no status.

**Create search** separately requires a redeemed household grant or grandfathered ordinary account. Collaboration-only accounts cannot bootstrap households. Extend ROOM's live ordinary-signup predicate to this database policy, including newly created legacy-invitation accounts; admission metadata is server-controlled, `input:false`, not returned. Existing ROOM-only accounts stay restricted until granted. Check all create-search entry points. Copy **To start your own household, join the waitlist. You can keep using households that invited you.** Beta grants never supply CORE/ROOM data permissions.

### Retiring `SIGNUP_ALLOWLIST`

1. Owner-approved additive schema first; deploy dual-read auth/env validation to beta/production with existing nonempty lists. Require deployed **BETA_ACCESS_MODE=legacy|invites**; invalid/missing mode fails readiness.
2. Reviewed idempotent seed has two sets: **authentication receipts for every existing verified account, including ROOM/collaboration-only accounts**; **household eligibility/grants only for ordinary-entitled accounts and normalized allowlist addresses**. Collaboration-only receipts permit sign-in, never Create search. Check TRUST exclusions/recovery before copying identities; do not resurrect deleted accounts. Require verified owner match and durable redeemed owner grant. Record counts/completion only; repeat after old requests drain.
3. Rehearse fresh owner code/passkey sign-in, new redemption, direct-HTTP denial and both invite families. Retire incompatible deployments; drain requests/challenges and verify compatible rollback builds. Switch both deployments to invites mode.
4. Prove owner email recovery on both origins, then remove the lists and CI's required-list env rule. Invites mode has no empty-list fallback: unavailable/empty grant storage denies new admission, never opens signup.
5. Roll back with a compatible invites-mode build and retained grants. Any emergency legacy-mode rollback first requires a regenerated nonempty private list of current ordinary entitlements, TRUST exclusions and owner recovery proof. Never restore old code with an unset list.

This explicitly replaces CI/Vision's retirement timing; public registration remains P4. Owner alone changes production settings/deployments.

## Onboarding (RLT-85)

Offer `/onboarding` after first owner-grant sign-in, preserving explicit invite/document/notification callbacks. Invitees use existing Accept/Join, never buyer setup. Title **Set up your household**; intro **Start a search, invite your people and tell your Plan what you know. Every step is optional.**

| Step | Copy/action | Skip/result |
| --- | --- | --- |
| 1 | **Create your search** · **Give your household's workspace a name.** Label **Search name**, blank, placeholder **Our home search**. **Create search and continue** uses existing validation/one-search constraint and atomic `createSearch`/`ensurePlan`. | **Skip for now** creates nothing. Later scoped steps show **Create a search to finish this step**, **Create search** and Skip. |
| 2 | **Invite your partner** · **A partner can see your household's notes, offers, Plan and documents. Invite only someone you want to share these with.** **Invite partner** opens existing form. | Skip; existing caps/14-day expiry/send failures. **Invitation sent** only after send; Continue never resends. |
| 3 | **Invite your agent** · **Work with your buyer's agent here. You can keep going without one.** **Invite agent** opens existing `realtor` form, labeled **Buyer's agent**. | Skip; no automatic Deal enrollment/adoption requirement. |
| 4 | **About your purchase**, PLAN intro/privacy notice. **Open purchase questions** links to RLT-44 intake with fixed validated onboarding return. | Skip writes no facts. **Continue setup** returns after existing Save facts; answers not required. |

Reuse intake fields, `saveIntake`, errors/conflict preservation, provenance and professional-confirmation handling; no fork. No home needed; property questions wait for saved-home context. Location stays Census-derived, never waitlist state; Not sure stays unknown.

Each step has **Back**, **Skip for now**, **Finish later**; final primary **Go to homes**. Back reads saved state. Skip records progress without submitting typed values. Exit/completion → `/s/<id>` if created, otherwise `/`. Toast **Setup saved. You can finish any step later.** Without search: **Setup saved. Create a search whenever you're ready.**

`beta_onboarding` stores user/version/cursor/skips/owned-search/exit time only, written by actions, never render/prefetch. Resume cross-device at earliest unfinished unskipped step, or last skipped if all visited; recheck actual data. Retry/race uses existing owned search, never duplicates it. Pending invites, accepted members and facts show distinct status; expiry/revocation reopens work without auto-send. Buyer Homes/menu **Finish household setup** survives card dismissal; retain existing home/brief links. Partners use PLAN, not buyer-only invitations/progress. Established households get no forced wizard.

Phone: single column, existing tokens, **Step N of 4**, 44px controls, keyboard-safe wrapping without covering inputs; 320px/200% zoom, labels/focus/errors/announcements, preserved input and reduced motion. Copy `lib/copy/private-beta.ts`; upstream copy remains there. Passkey/push offers wait until exit or Account/settings, never stacked over setup.

## Domain and owner cutover (RLT-87)

`NEW_ORIGIN` is the owner-chosen HTTPS canonical host on Realti's own domain, not an asserted available name. Alternate apex/www hosts redirect there. Beta retains `https://realti-beta.jondevs.com`, separate RP ID/cookies/links; identity and data remain shared.

### Passkeys: research and migration

Primary evidence checked **2026-11-12**:

| Evidence | Finding |
| --- | --- |
| [WebAuthn Level 3](https://www.w3.org/TR/2026/REC-webauthn-3-20260825/#sctn-related-origins), Recommendation **2026-08-25** | Related Origin Requests (ROR) lets `https://<RP ID>/.well-known/webauthn` authorize exact other origins to request that **same RP ID**. It cannot rewrite a credential's RP binding. |
| [Chrome WebAuthn announcement](https://developer.chrome.com/blog/passkeys-updates-chrome-129) and [128 release notes](https://developer.chrome.com/release-notes/128) | Chrome **128+**, stable **2024-08-20**. |
| [WebKit Safari 18 announcement](https://webkit.org/blog/15865/webkit-features-in-safari-18-0/#passkeys) | Related-origin support in **Safari 18**, **2024-09-16**. |
| [Firefox 152 release notes](https://www.firefox.com/en-US/firefox/152.0/releasenotes/), [Mozilla implementation bug](https://bugzilla.mozilla.org/show_bug.cgi?id=2010193) | Firefox **152+**, **2026-06-16**. January 2026 “not supported” guides are outdated. |
| [Google ROR guide](https://web.dev/articles/webauthn-related-origin-requests); installed passkey plugin **1.7.7** | Unsupported browsers fail relation checks. The plugin uses one configured RP ID for creation/verification; browser support does not guarantee every credential manager/webview. |

**Chosen:** update production `BETTER_AUTH_URL`, expected origin and RP ID to the new host; guide email recovery/re-add. ROR could retain old keys only by retaining the old RP identity/host, or adding multiple ceremony paths. A redirect/DNS change does not transfer them. No federation, cross-domain session bridge or portability promise. Keep existing passkey rows for rollback/beta; their shared table has no RP metadata, so do not infer host or relabel them migrated.

New-origin login: **Realti has a new address** · **Passkeys saved for our old address won't work here. Use an email link or code, then add a passkey for this address. Your household is still here.** Email resolves the same account. After fresh email authentication: **Add a passkey for Realti's new address** · **Save a new passkey to sign in here next time. You can still use email.** Buttons **Add passkey** / **Not now** reuse Sign-in's ceremony and 24-hour freshness rule. Success **Passkey added for this address**; failure **Couldn't add a passkey. Try again from your Account page.** Cancel is recoverable. Scope offer dismissal/success to the current origin; keep the 30-day Not now rule. Account always offers Add. Removal is optional, after testing the new key, with the existing device-copy warning. No schema change.

### Origins, cookies and redirects

Generate links/redirects from validated configured origins, never Host/forwarded headers. Better Auth `trustedOrigins` is an exact deployment-specific list, normally canonical origin only: no preview wildcard, parent-domain trust or beta/production cross-origin ceremony. Pin WebAuthn expected origin separately. Verify installed behavior against [Better Auth security](https://better-auth.com/docs/reference/security) and [cookies](https://better-auth.com/docs/concepts/cookies).

Keep Secure/HttpOnly/SameSite=Lax **host-only** cookies, durations, `AUTH_SECRET` and auth rows. Sign in anew; no token/cookie/Domain bridge or old-origin action exception. Preserve CI guards. Update auth/invite/offer/NOTIFY/TRUST/policy links per environment; invite tokens stay in paths, ROOM returns opaque, destinations reauthorize.

Keep `acceptedCallbackUrl`'s relative same-origin checks, including rejection of absolute/scheme-relative URLs, encoded separators, backslashes and double-encoding bypasses; invalid input → `/`.

| Old-host request | Policy |
| --- | --- |
| Ordinary app/login/invitation GET/HEAD | Fixed-destination **307** to new origin, preserving only explicitly allowed safe paths/benign query keys. No posted target/host or arbitrary nested callback. Unsafe/unknown → `/`; no-referrer and capability-path log redaction. Owner may choose **308** after seven days of clean checks. |
| Magic-link verification, even unexpired | Never redeem/forward the token. **303** to fixed new `/login?notice=old-link` (allowlisted notice, no token) with **This sign-in link is for Realti's old address. Request a new email here, or enter your code.** A code retains its original expiry/current admission checks. |
| POST/auth ceremony/Server Action | 409 **Realti moved. Reload at the new address and try again.** Never replay bodies or mint transferable sessions. |
| Existing NOTIFY unsubscribe POST/webhook | Narrow compatibility handlers, **no redirect**, original signature checks. Preserve unsubscribe keys/POST origin **90 days after last old-origin send**; reconcile outstanding signed provider receipts. Human unsubscribe GET may redirect to validated confirmation. |

Test each route family: protected invite paths/ROOM returns redirect; auth verification and signed document/export capabilities do not. TRUST expiry requires fresh capabilities. Retain old DNS/TLS for compatibility/rollback, without unapproved purchase.

### Owner-run runbook

1. Approve/acquire domain/canonical host and record actual costs/contact. Engineer prepares config, redirects and recovery code; owner operates DNS/TLS, sender verification and deployment.
2. Inventory beta/production env **names**, prior private settings, verified sender/Reply-To, compatibility obligations and rollback release. Rehearse with nonproduction origins/local data; no real database tests.
3. Deploy compatibility while old origin is canonical; check link writers, recovery, invites, TRUST URLs and beta isolation. Pause household grants/NOTIFY, stop workers and drain leases/in-flight attempts, retaining identities/keys.
4. Set production auth/link/trust/RP configuration to `NEW_ORIGIN`, leaving beta unchanged; manually deploy and activate old-host policy. After drain, update NOTIFY selected origin/generation through its existing script; never reset budgets/dedupe. Update webhook destination while honoring old signed receipts.
5. Fresh-browser proof: email link/code, add/test new passkey, existing work, pending invite, hostile callback/origin denial, old-link recovery/deep links and unsubscribe POST. Old Home Screen apps require reinstall: **Add Realti at its new address to your Home Screen. Enable notifications again there.** Permissions/subscriptions do not transfer; move before outside push enrollment.
6. Resume selected NOTIFY sender, then grants only after the gate is signed. Observe sanitized errors/counts, not opens/clicks. Failed checks keep admissions/sending paused.
7. Rollback: pause/drain, restore compatible release/prior canonical configuration, reverse redirect direction safely and reselect NOTIFY origin/generation. Keep additive rows/old keys. New-origin keys require email recovery on the old origin too. Prove owner recovery before resuming; never roll back to empty-list-open code.

## Web push as a NOTIFY channel (RLT-88)

Use [RFC 8030](https://www.rfc-editor.org/rfc/rfc8030), encrypted payloads [RFC 8291](https://www.rfc-editor.org/rfc/rfc8291) and VAPID [RFC 8292](https://www.rfc-editor.org/rfc/rfc8292) with Node [web-push](https://github.com/web-push-libs/web-push). No paid push service, Firebase project or new scheduler. Relays still process transport metadata. Generate production VAPID locally: private key server-only, public exposed, `VAPID_SUBJECT` approved contact URI. Live enrollment/selection requires the selected production sender identity/origin and VAPID configuration; beta/Preview shows unavailable and never registers real subscriptions. Isolated rehearsal uses separate test keys; production holds no beta key. Missing keys: **Push is unavailable. Check your Plan for dates.** Other channels/Plan remain usable.

Checked **2026-11-12**: [WebKit introduction](https://webkit.org/blog/13878/web-push-for-web-apps-on-ios-and-ipados/) and [Apple guide](https://developer.apple.com/documentation/usernotifications/sending-web-push-notifications-in-web-apps-and-browsers) require **iOS/iPadOS 16.4+**, Home Screen installation and a direct permission-requesting tap. An ordinary iPhone tab is insufficient; notifications must be visible, not silent. No Apple Developer Program enrollment required.

### Worker and consent

Extend the existing manifest with stable same-origin `id`/`scope` `/`; retain standalone/icons. One HTTPS root worker `/sw.js`, JavaScript MIME, no-cache/no-store update headers, `updateViaCache:none`. Handle `push`/`notificationclick` with `event.waitUntil`; immediately show fixed text/icon, then focus/open only same-origin `/notifications`. No fetch interception, private offline cache, document persistence, background sync or tracking. Invalid payload → generic visible notice, never supplied HTML/URL execution.

Reuse NOTIFY's personal settings; device enrollment and per-search/kind consent are distinct, initially off:

| Control/state | Behavior/copy |
| --- | --- |
| **Enable push on this device** | **Get generic notices on this device. Details stay behind sign-in. Your browser's push service handles delivery.** Prepare worker first; tap immediately requests permission/subscription with `userVisibleOnly:true` and VAPID key. Authenticated save must succeed before claiming enabled. |
| **Push reminders for dated steps** | **Reminders run once a day, 3 days before, 1 day before and on the due date. They may arrive late or not arrive. Check your Plan for current dates.** |
| **Weekly push digest** | **Get a weekly notice when there are changes you can see.** Hide/deny for ROOM Plan-lender/light scopes excluded from digest. |
| **Copy me on other Plan reminders** | Independent push copy switch, household-only, dependent on push reminders; same NOTIFY scope rules. |
| iPhone not installed | **On iPhone or iPad, add Realti to your Home Screen, open it there, then enable push. Requires iOS or iPadOS 16.4 or later.** Show Share → Add to Home Screen, no fake install API. |
| Denied | **Push is blocked for Realti. Change notification permission in your device or browser settings, then return here.** Never prompt repeatedly. |
| Unsupported | **This browser can't receive push. You can use email reminders or check your Plan.** |
| Disable | **Stop push on this device** deletes server association immediately, best-effort unsubscribes locally. **Stop all push** deletes all own subscriptions/switches, leaving email independent. |

Record enable time, copy version and access epoch per kind/channel. NOTIFY email unsubscribe/stop-all remain email-only as promised; add signed-in **Stop all optional notifications** for both channels under the same user lock. Resume restores nothing. Removal/suspension/rejoin follow NOTIFY fresh-consent rules; a new device enables no kind automatically. Ordinary sign-out removes that session's device association before auth clearing, best-effort unsubscribes/closes notices: **Push is off on this device**. Pre-send session/user fences also cover remote sign-out. Nobody subscribes someone else; no prompt during onboarding.

### Storage, safety and cleanup

`push_subscriptions`: UUID, user/session FKs, origin, private opaque endpoint/hash, `p256dh`, `auth`, VAPID version, created/last-browser-confirmed times, optional expiry. Unique endpoint hash, **5 live/user/origin** maximum; require removal at capacity. Register same-origin with session-derived identity, ≤8 KiB positive JSON/key validation. Never transfer an existing endpoint to another account: unsubscribe and create a new one. Personal list/remove uses opaque IDs/safe labels; capabilities never enter logs/analytics.

SSRF protection at registration **and send**: public HTTPS/443, no credentials/fragments/IP literals/private or reserved destinations, no redirects, bounded DNS/connect/body/time. Initial reviewed hosts: `fcm.googleapis.com`, `updates.push.services.mozilla.com`, proper subdomains of `push.apple.com`. Evidence: [Google browser Push docs](https://developer.chrome.com/blog/push-notifications-on-the-open-web), [Mozilla production endpoint](https://mozilla-services.github.io/autopush-rs/), Apple guide. Unknown provider fails closed pending review. Preserve opaque paths; do not use obsolete Firebase API-key protocol.

Reconcile browser subscription in authenticated settings, without permission prompts. Delete on 404/410, disable, expiry or erasure; daily cleanup removes expired sessions and **90-day** browser-inactive subscriptions. VAPID change requires explicit re-enrollment; retain old versions only for live subscriptions. Drain before removing old-origin registrations; new origin asks permission anew.

### Same opportunities, batches and ceilings

Extend NOTIFY selection/dispatch, not date arithmetic, journal, recipient resolution or schedule. Keep actionable-context/current-scope/deletion checks at queue and each attempt; add channel consent/session fences. Pending invitees and unassigned role contacts never receive push.

Unchanged keys: `(Step,user,due_on,lead)`, `(search,user,window_end)` and daily `(search,user,batch_on)`, independent of channel/environment. Select email, push or both per opted-in kind; freeze kinds/channels/subscriptions before first attempt. Changing opt-in cannot replay an attempted opportunity.

Add nullable versioned `channel_plan` to `notification_deliveries`: null = historical email-only; otherwise consent revisions, a channel mask **per opportunity** (including independent copy eligibility) and fixed subscription IDs. Add `notification_channel_deliveries`, unique envelope/channel/subscription, separate unique email-child index, attempt state/lease/generation/time and immutable opaque subscription identity. Deleting an endpoint clears capability references, not tombstones. Older dispatchers must be retired before enabling channel plans, including push-only batches.

Children share parent lease and shared authorization evidence; derive each child's fingerprint/payload only from its masked opportunity subset, never counts from another channel. Channel-only consent/device changes cancel affected children; shared authorization/context/deletion invalidation cancels the parent. This narrowly extends NOTIFY's whole-envelope preference cancellation for mixed channels. Email keeps metering, envelope-UUID idempotency, retries and webhook handling. Map new receipts to email children, retain historical parent-only correlation. Parent stays pending/claimed until settled, then unknown if any child uncertain; otherwise accepted if any accepted, failed if attempted/all failed, skipped if none attempted. Channel results are authoritative; email Delivered never claims push display. Preserve opportunities/digest-selection/uniqueness tombstones across disable/deploy/domain moves.

NOTIFY's **one daily recipient/search batch**, **6 recipient/24h**, **60 global/24h**, **1,800 global/31d**, all rolling, apply across channels; dual choice costs one logical batch. Email's **100/3,000** provider-attempt budgets and suppressions stay email-only. Add reserved push caps **300 endpoint attempts/24h, 9,000/31d** (five devices × logical caps). Email bounce/quota does not disable independently consented push; push failure triggers no extra email or consent change.

Push lacks equivalent provider idempotency: **one HTTP attempt per envelope/subscription**, attempted durably before HTTP. Timeout/crash → unknown, no retry; 429/5xx fails this notice and backs off future unsent work using Retry-After; 401/403 pauses that key version. Sibling devices/email may still attempt the same frozen batch; they cannot regroup it. Keep NOTIFY's worker budget/leases/expiry and email retries; resume only unattempted, unexpired work, no catch-up or `after()` dispatch.

Lock screen always: title **Realti**, body **You have a Plan update. Open Realti to see it.**, static icon, opaque envelope tag. Encrypted payload <1 KiB: version, opaque envelope ID, fixed type and `/notifications` only. No names/counts/addresses/titles/dates/money/documents/tokens. Normal urgency; TTL ≤**one hour** and earliest included opportunity expiry. Worker displays without fetching private data. Click is no auth grant/read proof/analytics event; destination reauthorizes. Status **Accepted by push service**, never Delivered/read. Clear attempt details after **31 days**, retaining endpoint-free lifetime uniqueness keys under NOTIFY.

## First-party Success measures (RLT-89)

First-party database only: no analytics SDK/script/cookies, fingerprint, ad pixels, cross-site IDs, replay or open/click tracking. Auth cookies retain their own purpose; NOTIFY journal/TRUST access log do not become analytics archives.

One household = owned search/Plan. Measure newly created owner-admitted outside households after capture starts; server-controlled `beta_households` rows exclude owner/demo/test searches. Legacy coverage: **Measurement history: Not on file**, never fabricated timestamps. Skipped setup remains in the denominator. Use DB time and elapsed UTC intervals from search creation `t0`.

| Vision measure | Computation |
| --- | --- |
| **Activation within 7 days** | First instant `< t0+7 days` when all coexist: a distinct accepted active nonbuyer search member; active agent or unexpired/unrevoked agent invitation; PLAN's original three starting facts (financing, first-time buyer, home to sell) known with RLT-44 provenance/as-of. False counts; unknown/bare legacy values do not. An accepted agent can satisfy member and agent conditions—Vision adds no partner requirement. No property answers, primary residence or move target requirement. |
| **Activation rate** | First-qualified households / eligible households with completed seven-day window. Younger cohorts: **Still within 7 days**, outside rate. Save first-qualified time/definition only, not people/answers. Qualification never gates product access. |
| **Week-4 retention** | Households with buyer/partner qualifying saved change in `[t0+21 days,t0+28 days)` / eligible households with completed 28-day window. **Active means a saved household change** in this spec; reads are unmeasured, not page-view retention. |
| **Participants per Deal** | Sum distinct currently effective buyer, partners and exact-Deal professionals / retained included Deals at report time. Exclude family, pending/revoked invites, removed/suspended/tombstone accounts, Plan-only lenders and duplicate identities; use CORE effective joins/invite epochs. Include closed/terminated attempts and label that scope. |
| **Loop closure** | Same Deal population with effective exact-Deal **lender or title** Participant / included Deals. Attorney-only is separate, not silently title; changing that definition belongs to Vision. Assignments/contacts/invites alone do not count. |
| **North star** | Included buyer-confirmed CORE `closed` Deals. Never infer from offer acknowledgement, listing sold or Step completion. No P4 benchmarking. |

Qualifying buyer/partner activity: committed search/brief changes; home add/material edit; vote/comment/note changes; buyer invitation/partner acceptance; sourced intake/context/Plan changes; Step state/date/assignment; offer transitions; Deal confirmation/lifecycle; Document publication/sharing; ROOM question/answer. Exclude reads/prefetch, auth renewal, setup cursor/skip, no-ops/retries, workers/source refresh, notifications/clicks, AI-only work, unpublished uploads and professional-only activity.

`beta_activity_days` has one `(plan,actor,UTC day)` row, coarse allowlisted category and first/last activity times. Update only on qualifying commits, within the command transaction, reusing existing mutation idempotency; no second detailed journal, render write or `after()`. First/last times preserve elapsed-window boundaries on partial UTC days. Ship all capture writers in both deployments before enablement. Never treat mutable `updated_at` or session renewal as history.

Activation evaluates authoritative current inputs under the Plan lock on membership acceptance/removal, agent issue/revoke and intake save. No backfill activation. Earned qualification is historical despite later edits/removal. Erasure still clears attributable data. Capture start/definition is stored; daily markers expire at **90 days**. Report only latest **12 complete weekly creation cohorts**, distinguishing incomplete observation. Milestones last with the search; no permanent aggregate archive. Deletion/exclusion recomputes denominators.

Owner-only `/admin/beta` uses `RULES_ADMIN_EMAIL`'s verified-identity predicate; others get not-found/no props. Private/no-store, fixed cohort/last-12-weeks reports only, no drilldown/roster. Show **Source: Realti's saved activity and participation records**, definition/capture start and **As of <UTC timestamp>**.

Counts `<10` show **Fewer than 10**; rates/averages require denominator ≥10, otherwise **Not enough households/deals yet**. Rates also suppress nonzero numerator/complement <10. Zero denominator: **No eligible households/deals yet**, never 0%. Suppression happens server-side after cohort/deletion filtering; no hidden exact props/API, arbitrary filters or differencing export. These are not customer scores or public aggregates; P4 DATA opt-in/withdrawal and county thresholds remain separate.

## Data rights, schema and request contract

Each private addition ships TRUST inventory/export/erasure adapters in its **enabling PR**. RLT-122 owns worker/policy; LEGAL approves disclosures. Preserve TRUST's access log, seven-day account/search grace, export limits, restore receipts and backup promises.

| Data | BETA retention and TRUST integration |
| --- | --- |
| `beta_waitlist` | UUID, normalized email, state/null, notice version/time, created/expiry. 90 days, earlier verified withdrawal/redemption; no duplicate extension. Buyer export includes only their own retained entry. Pre-account verification through privacy contact; account purge matches email **before** auth deletion, including unlinked entries. |
| `beta_access_grants`, `beta_account_admissions` | Grants: email/kind, issue/expiry/redemption/revocation, nullable redeemed-user FK, readiness/operation UUID. Admission: unique cascading user FK, kind, verified time and nullable grant reference; absence never permits login. Unredeemed expired/revoked grants: 31 days after terminal state; redeemed eligibility: account lifetime. Erasure removes email/identity; SET NULL never grants eligibility. Search deletion alone retains independent account admission. Export only buyer-owned admission kind/times, no capabilities; verified personal-access requests use TRUST's privacy contact. Readiness retains issue/release/date evidence, no applicants. |
| `beta_onboarding` | User cascading PK/FK, linked owned search, version/cursor/skips/times; account lifetime, clear search-bound progress on search purge. Export buyer's own state only. |
| Push preferences/subscriptions | Per-kind/channel consent plus capabilities/session/user FKs; cleanup above. Export only buyer-owned settings, safe labels/origin/times, no endpoints/keys/session IDs/others' preferences. |
| Channel deliveries | Cascade with envelope/search/user; details 31 days, capability-free NOTIFY dedupe tombstones for scope lifetime. Export safe buyer-visible outcomes only. |
| `beta_households`, `beta_activity_days` | Cascading Plan FK; cohort/capture/definition/activation plus 90-day actor/day markers. Export household milestones/activity using export-local attribution, no auth IDs. Account purge removes attributable daily rows; buyer/search purge removes cohort/milestones. Recompute reports/invalidate exports, no independent cached archive. |

Pending deletion immediately fences redemption, setup, capture, enrollment and sending. Verified waitlist withdrawal removes its live entry without account-deletion grace. TRUST restore replay must cover these records before traffic resumes, including restored endpoints/expired grants. Limiter HMACs expire within 24 hours, are pseudonymous abuse records, not export/analytics content. Expired records deny use immediately; physical cleanup follows TRUST's worker/delayed-state contract, never a new 24-hour erasure promise. Exclude other people's identities and capabilities from exports.

Use CORE UUID/checked-text/indexed-FK conventions, UTC times, mutation UUIDs and positive JSON schemas. New push preferences reference NOTIFY preference IDs with cascade; preserve email columns/token meanings. **New tables and nullable additions only.** Generate/check SQL; reviewed idempotent shape-checked/time-bounded scripts apply only new statements with owner OK. Rebase metadata. Shared Neon has **no migrations table: never db:migrate**, replay, startup migration or real-DB tests; rollback retains data.

After `npm ci`, installed **Next 16.4.6** Route Handler, caching/non-Cache-Components, Server Action, `after` and PWA guides were read. Reads are private/request-time/no-store, no shared auth cache. Actions reauthorize/revalidate and preserve async params/headers. No render/prefetch progress or analytics writes; await bounded NOTIFY dispatch, not `after()`. Layout checks are not authorization. Local fakes require no live keys/network.

## Verification and PR plan

First tests use `describe("docs/specs/private-beta.md", ...)`; push also proves NOTIFY, intake retains PLAN. Use fake clock/mail/push, isolated PGlite, local Postgres races, guarded Playwright/axe. No real DB/email/push/paid API. Implementations require relevant local test/typecheck/lint/browser proof, `/review` with no open issues and owner rehearsals; leave GitHub billing alone.

All rows require approved RLT-20, CORE **RLT-34/RLT-103**, and **RLT-35** for home context. Consume RULES **RLT-36/RLT-104** and merged **RLT-37**, without new ingestion/checking/calculation. State opening additionally needs its gate evidence. Enablement requires TRUST **RLT-69–71/RLT-122**, LEGAL **RLT-18/RLT-78** and the checklist; code order below is not live approval.

| PR / dependencies | Changes | First failing test | Schema; owner action |
| --- | --- | --- | --- |
| **RLT-86a**; CI 28/30. | Waitlist, limits, readiness/grants/script, TRUST adapters; legacy auth active. | `tests/beta/waitlist.test.ts`: **“Duplicates reveal/change nothing and cannot extend retention.”** Parallel caps, expiry/withdrawal and erasure inventory. | New waitlist/grant/account-admission/readiness/limiter tables, nullable server-controlled metadata. Owner OK/apply new SQL, BETA_ABUSE_KEY, policy/contact, seed dry-run; grants off. |
| **RLT-86b**; 86a, ROOM RLT-119 integration when present. | Auth/session hooks, metered grant mail, create-search guards, env rule replacement and recovery. | `tests/beta/access.test.ts`: **“Revocation defeats an issued code; seeded owner still signs in.”** Raw API/HTTP, both invite families, orphan account/undo recovery, concurrency, metadata injection, no household bootstrap. | Reuse schema. Owner seeds current entitlements, retires/drains old builds/challenges, switches both deployments, verifies recovery/rollback, removes allowlist last. |
| **RLT-85**; 86b, PLAN **44**, existing invitations. | Four-step setup, intake return, resume/Homes entry and TRUST adapters. | `tests/ui/private-beta-onboarding.spec.ts`: **“Skip every step and resume on another device without duplicate search, invitation or facts.”** No-search exit, stale intake, role denial, phone/axe. | New onboarding table; owner OK/apply/deploy after intake. |
| **RLT-87**; 86b, Sign-in; enabled NOTIFY/TRUST URL seams. | Canonical domain/config, cookies/trust, redirects/recovery and runbook. | `tests/auth/private-beta-domain.test.ts`: **“Old RP fails safely; email recovery adds a working new passkey.”** Virtual authenticator, hostile Host/callback, old tokens, compatibility POSTs and beta isolation. | None. Owner purchase approval, DNS/TLS/sender setup, manual cutover/recovery/rollback. |
| **RLT-88a**; NOTIFY **118**, domain before outside enrollment. | Worker/manifest, devices/channel consent and TRUST cleanup; dispatch off. | `tests/beta/push-subscriptions.test.ts`: **“Consent enrolls only this session and rejects endpoint takeover.”** SSRF, per-kind off, denial, sign-out/erase, expiry. | Push tables/nullable channel plan. Owner OK/apply, locally generated VAPID/contact, compatible senders; no account purchase. |
| **RLT-88b**; 88a; NOTIFY **118/55/56**; enabled ROOM **119/64**. | Shared opportunities/batches/caps, child dispatch/email receipts, safe payload/no uncertain retry. | `tests/notifications/private-beta-push.test.ts`: **“Three Steps use one batch; email/push share limits and never repeat push after crash.”** Push-only/dual, independent copies/child opt-out, revocation, digest exclusion, origin/dedupe. | Channel delivery table; owner OK/apply, drain old dispatchers/select production. Rehearse actual iPhone Home Screen/desktop delivery and disable; label fake vs manual proof. |
| **RLT-89**; PLAN **44**, current CORE/ROOM/DEAL writers. | Milestone/day hooks, owner report/privacy suppression and TRUST adapters. | `tests/beta/success.test.ts`: **“Saved evidence honors day-7/day-21/day-28 boundaries, excluding retries and professional-only work.”** All metrics, false/unknown, 9/10, maturity, title/attorney, erasure/private props. | Cohort/activity tables; owner OK/apply, approve disclosure, capture baseline/exclusions and all live writers before enabling. |

Split 86/88 for reviewable storage/consent foundations before coordinated auth/delivery. Keep existing outcomes; create split tracker rows only after approval. Each enabling row includes its export/erasure/restore proof, never an unnamed follow-up. This PR changes only this file; Claude reviews/merges. No agent merge/deploy or claim that a live gate passed.

## Open questions for the owner

- **Domain purchase:** Recommend an available nonpremium `.com` and one canonical host; [Porkbun's public table](https://porkbun.com/products/domains), checked **2026-11-12**, lists `.com` registration/renewal at **$11.81/year** (availability/premium names extra), with no free registration tier; budget **$12–20/year** pending the exact quote and approval, buying nothing meanwhile.
- **Privacy:** Recommend first-party operational measurement, generic browser-relay push and a **90-day** pending-waitlist/activity limit at **$0**; approve the disclosed purposes, processors and monitored privacy contact through LEGAL/TRUST before collection or enrollment is enabled.
- **Legal/public promise:** Recommend counsel-approved private-beta terms and the exact access/recovery/retention disclosures through **RLT-18/RLT-78/RLT-122**; retain missing legal clearance as a gate and make no availability, invitation-date or notification-delivery guarantee. Counsel cost has no assumed free tier or authorized spend; obtain an owner-approved quote.
