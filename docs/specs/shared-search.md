# Realti Shared Home Search

| | |
| --- | --- |
| **Author** | design-doc-writer |
| **Date** | 2026-10-10 |
| **Status** | Approved |
| **Spec path** | `docs/specs/shared-search.md` (lands in PR 1; not present in the repo today) |
| **Product** | realti |
| **Audience** | One engineer implementing from this document |
| **Superseded in part by** | `docs/specs/product-vision.md` lifts some v1 non-goals. Each lifted bullet below says so. |

This document is the spec. An engineer must be able to implement it without inventing behavior. Sections marked **Normative** are the contract. "Must" and "must not" are requirements. Test-vector tables are requirements, not examples to reinterpret.

The checkout at the time of writing contains only `AGENTS.md`, `CLAUDE.md`, and an empty `docs/specs/` directory. There is no `package.json`, no application code, and no framework. Nothing in the repo constrains the stack. The stack below is a choice.

Workflow constraints this spec obeys:

- Product code follows this approved spec. The user approved it on 2026-10-10.
- The main checkout stays on `main`. Feature work runs in a linked worktree under `.worktrees/`.
- Branch names use `feature/<slug>`, `fix/<slug>`, or `chore/<slug>`.
- A behavior change starts with a failing test whose `describe` block is `docs/specs/shared-search.md`. The change is done when that test passes.
- Commit messages use conventional commits.

## Overview

Realti is a mobile-first web app for one household's home search. The buyer pastes a public listing URL from Zillow, Redfin, Realtor.com, or anywhere else, types the facts the household actually compares, and shares that list with a partner and a realtor. Everyone who is a member sees the same homes. Must-haves and must-nots score each home as pass, fail, or unknown. Each member votes yes, maybe, or no. The household can keep notes the realtor cannot see, and can ask the realtor to write an offer without Realti becoming a transaction system.

Listing facts in v1 are bookmarks plus household-entered data. The server must not download listing pages. A licensed MLS feed is a later adapter with a defined interface and is not part of v1. Scraping, unofficial private APIs, credential harvesting, session replay, and anti-bot bypass are out of scope permanently, not a postponed feature.

v1 is shippable by one engineer: one Next.js app, one Postgres database, email magic links, and a handful of people per search.

## Background and Motivation

The buyer currently favorites homes on Zillow. Zillow can share favorites with one other person. It cannot put the buyer, a partner, and the realtor on one list with household-private notes, structured requirements, votes, and a request that the realtor write an offer.

The gap is coordination, not search. Zillow, Redfin, and Realtor.com remain the places the household browses. Realti is the shared record of what they decided to compare and what they want the realtor to do.

Today there is no product code. There is nothing to migrate. Users do not get an importer. They paste links and type facts. That is the product, not a temporary compromise to apologize for in the UI.

### What is painful now

- A second person beyond Zillow's single share has to be copied in by screenshots or a spreadsheet.
- Spreadsheet rows do not hide a note from the realtor while showing it to a partner.
- "Must be at least 3 beds and must not be on a busy street" lives in a chat thread and is not applied to the list.
- "We want to offer $900k with an inspection contingency" is a text message, with no acknowledgement and no separation from a legal offer.

## Goals and Non-Goals

### Goals (v1)

- A buyer creates one home search and invites partners and realtors by email, each with a role.
- A member saves a home from a pasted `https` URL. The app stores the URL, a parsed source and listing id when the host is known, and the facts the user types. It deep-links back to the source.
- Must-haves and must-nots are structured criteria. Each home scores pass, fail, or unknown per criterion, including when a field is missing.
- The shared list filters by criteria match, the current member's vote, listing status, minimum beds, and maximum price.
- Every member votes yes, maybe, or no, with an optional note. The tally is visible to every member.
- Notes the household marks private are visible to the buyer and partners and are not returned to the realtor.
- Each home has one chronological comment thread visible to every member, including the realtor.
- The buyer can ask the realtor to write an offer by recording a price, contingencies, and a note. The realtor can acknowledge it. This is not a legal offer.
- The list, the home detail, and vote and comment actions work at a 390px phone width.

### Non-goals (v1)

These must not be designed in passing, and must not ship behind a flag "just in case":

- Native iOS or Android apps. Superseded by `docs/specs/product-vision.md`: Expo apps in P4.
- Any fetch, scrape, headless browser, unofficial API, stored portal cookie, or credential for Zillow, Redfin, Realtor.com, Homes.com, or any other listing site.
- A licensed MLS / RESO feed implementation. The interface is specified so a later phase does not invent it. No feed client ships in v1. Superseded by `docs/specs/product-vision.md`: a licensed feed in P3.
- MLS write-back, e-sign, offer PDFs, wiring instructions, earnest money, or a transaction platform. Superseded by `docs/specs/product-vision.md`: realti becomes the household's deal workspace. E-sign, money movement, and MLS write-back stay out. Wiring becomes fraud prevention only.
- Mortgage pre-approval. Superseded by `docs/specs/product-vision.md`: a Plan step and a lender role. Realti does not underwrite.
- Tour scheduling or calendar sync. Superseded by `docs/specs/product-vision.md`: not decided; a later spec decides.
- Multi-search portfolios. A user owns at most one search. Superseded by `docs/specs/search-management.md`: a person may own up to 5 searches.
- A realtor CRM or a cross-search inbox. A realtor who belongs to two searches gets a search switcher, not an inbox product. Superseded by `docs/specs/product-vision.md`: the pro tier's cross-client dashboard in P4. Not a CRM.
- Payments, billing, and subscriptions. Superseded by `docs/specs/product-vision.md`: pro tier billing in P4.
- Live updates, websockets, push notifications, or presence. Superseded by `docs/specs/product-vision.md`: email in P1, web push in P3, text in P4. Presence stays out.
- Map view, school ratings, flood data, commute isochrones, automated valuations. Superseded by `docs/specs/product-vision.md`: flood data and assigned schools ship in P1. Ratings and automated valuations stay out. Map and commute wait for a later spec.
- Public share links, guest access without an account, SEO pages, or a listing directory.
- International address forms. Postal addresses are US states and DC. An arbitrary `https` URL may still be saved as the bookmark.
- Comment email notifications. Superseded by `docs/specs/product-vision.md`: covered by the weekly digest.
- Editing a comment after it is posted.
- Automated import of Zillow favorites.

### Permanently out of scope

Scraping and bypassing listing-site access controls are not a v2 candidate. A later phase may read listing facts only through a feed the realtor's brokerage is licensed to use, or from what a person types or uploads. See Security.

## Key Decisions

1. **Hosted web app, row-isolated, one owned search.** v1 is a multi-user deployment, not a single-household install on the buyer's laptop. The realtor has to open it on their own phone. Isolation is `search_id` plus an active membership on every read and write. There is no tenant-shard, no org tree, and no billing object. A user may own at most one search and may be a partner or realtor on other people's searches. Multi-search portfolios (several searches owned by one buyer) are out of scope. Superseded by `docs/specs/search-management.md`: a person may own up to 5 searches. A person who does not yet own a search always gets a create-search form on `/`, including when they already belong to someone else's search. Belonging to a client's search must not hide that form.
2. **The realtor joins the same search.** There is no separate realtor inbox. Offer intents live on the home and on a per-search Offers screen. Every active membership row on `/` uses the same fields: a link to `/s/<searchId>`, the role, the home count, and the count of `sent` intents. That badge is not a new product surface. The list is shown when the user owns no search, including a realtor who belongs to only one client search, and when the user owns a search and also belongs to another. A user who owns a search and has no other active membership is redirected to it. Removed memberships are omitted.
3. **Stack is locked.** Next.js 16 App Router, TypeScript, Tailwind CSS, Drizzle ORM, Postgres on Neon, Better Auth (Drizzle adapter, magic-link plugin, Resend), Vercel Blob, Zod, Vitest with PGlite, Playwright for one phone-width test. Node 24. Justification is in Proposed Design. Auth.js v5 is rejected: as of this writing `next-auth` stable is still 4.x and v5 is a long-running beta that had a fail-open authentication bug in July 2026.
4. **No server-side listing fetch, ever, in v1.** `parseListingUrl` is a synchronous pure function. Manual facts and "Open listing" are the feature. Provenance of every stored fact is `user`.
5. **Household notes are private from the realtor, not private between partners.** Buyer and partners read and write them. The realtor's payloads omit the field entirely. The phrase "buyer-only private notes" in the brief is resolved this way because the note exists so the household can coordinate without the realtor in the channel. A note the partner cannot see gets retyped into the realtor-visible thread.
6. **Vote notes are visible to the realtor.** They are part of the vote, not the household note. The vote control says so in normative copy. The private channel is the household note.
7. **Only the buyer sends offer intents.** Partners can read drafts before send. Realtors cannot see drafts. Acknowledging does not create a legal offer and has no integration beyond email and the in-app row.
8. **Evaluation is on read, not stored.** At the v1 cap (200 homes, 40 criteria) the score is recomputed in the app process. List filters on price and beds are exclusionary when the field is null. Criteria scoring is not: a null field is `unknown`.
9. **Better Auth's organization plugin is not used.** Roles live in `memberships` so the matrix can be tested without a second authorization system.
10. **US English only.** `lang="en"`. Money is USD integer cents in the API and the database.

## Proposed Design

### System context

```mermaid
flowchart LR
  browser["Phone browser"]
  app["Next.js app on Vercel"]
  db["Neon Postgres"]
  blob["Vercel Blob"]
  mail["Resend"]
  portal["Listing site"]
  browser --> app
  app --> db
  app --> blob
  app --> mail
  browser -.->|"Open listing in a new tab"| portal
```

There is no edge from the Next.js server to a listing site. The browser opens the canonical listing URL only because the person taps "Open listing". That link uses `rel="noopener noreferrer"`.

```mermaid
sequenceDiagram
  participant User
  participant Browser
  participant App
  participant DB
  participant Portal as Listing site
  User->>Browser: Paste URL and type facts
  Browser->>App: saveHome
  App->>App: parseListingUrl sync, no IO
  App->>DB: insert home, provenance user
  App-->>Browser: home id
  User->>Portal: Open listing, new tab
```

Scale target for the design, not a capacity plan: one search holds tens of homes in real use, hard-capped at 200 homes, 8 photos each, 40 criteria, 1 buyer, 6 partners, and 2 realtors. The list query loads that search's homes, criteria, votes, and one cover photo, then scores in process. Budget: 300ms server time for list and detail at 100 homes, same region as Neon. This budget is not a CI latency gate. No pagination in v1. No CDN design, no read replicas, no queue.

### Repository layout after the spec is approved

Product code is written only in a feature worktree, after this spec is on `main`.

```text
docs/specs/shared-search.md
app/
  layout.tsx
  page.tsx
  login/page.tsx
  invite/[token]/page.tsx
  api/auth/[...all]/route.ts
  api/photos/token/route.ts
  s/[searchId]/layout.tsx
  s/[searchId]/page.tsx
  s/[searchId]/criteria/page.tsx
  s/[searchId]/members/page.tsx
  s/[searchId]/offers/page.tsx
  s/[searchId]/homes/new/page.tsx
  s/[searchId]/homes/[homeId]/page.tsx
  s/[searchId]/homes/[homeId]/edit/page.tsx
lib/
  auth.ts
  authz.ts
  copy.ts
  db/schema.ts
  db/client.ts
  listings/parse-url.ts
  criteria/evaluate.ts
  criteria/format.ts
  criteria/fields.ts
  homes/dto.ts
  homes/commands.ts
  offers/transition.ts
  email/mailer.ts
  email/resend-mailer.ts
  email/memory-mailer.ts
  photos/blob-store.ts
  photos/complete.ts
middleware.ts
drizzle/
tests/
  searches/create-search.test.ts
  auth/callback-url.test.ts
  auth/magic-link-cap.test.ts
  authz/invites.test.ts
  listings/parse-url.test.ts
  homes/save-home.test.ts
  criteria/evaluate.test.ts
  criteria/list-filters.test.ts
  visibility/home-detail.test.ts
  offers/transition.test.ts
  offers/visibility.test.ts
  ui/session.ts
  ui/mobile-detail.spec.ts
```

Behavior lives in `lib/`. Server Actions and the two route handlers are thin wrappers. Tests call `lib/` against PGlite. They must not call Resend, Neon, or Vercel Blob.

`lib/listings/` must not perform network IO. Photo code may talk only to a `BlobStore` implementation, and only by a server-built key, never by a URL the browser supplies. Tests use an in-memory `BlobStore`. They must not call Vercel Blob.

There is no public REST API in v1. Clients are the Server Components and Server Actions in this app.

### Stack

| Piece | Choice | Why |
| --- | --- | --- |
| Runtime | Node 24 | Active LTS as of this date. `engines.node` is `24.x`. |
| App | Next.js 16 App Router, React 19, TypeScript strict | One deploy, server-rendered pages, Server Actions for mutations. Phone and laptop share one column layout. |
| CSS | Tailwind CSS | Mobile-first utilities. No second desktop information architecture. |
| DB | Postgres 16 on Neon, Drizzle ORM, `drizzle-kit` migrations in `drizzle/` | Relational access control and transactions. Neon PITR is the backup. |
| Auth | Better Auth 1.x, Drizzle adapter, `magicLink` plugin | Sessions in our database. Magic link matches email invites. Library is maintained; Auth.js v5 is still beta. |
| Email | Resend, behind `Mailer` | One transactional provider. Tests inject an in-memory mailer. |
| Files | Vercel Blob | Same account as the app host. Photos are re-encoded before they are kept. |
| Validation | Zod | Command schemas are the validation contract. |
| Tests | Vitest + PGlite; Playwright in PR 6 | No Docker requirement for unit and integration tests. |
| Host | Vercel | One engineer, preview deployments, rollback by redeploying the previous build. |

Rejected stack options, briefly: a separate SPA plus API doubles the surface a single engineer has to keep in sync with the role matrix. Supabase Auth plus RLS makes the matrix a SQL policy that is harder to unit test than `lib/authz.ts`. Prisma is acceptable but Drizzle's SQL migrations are easier to review as plain SQL. React Native or Expo is a second client and is out of scope.

Local development uses `DATABASE_URL`. Tests do not. They migrate a PGlite database. CI runs `npm test`, `npm run typecheck`, and `npm run lint`. Playwright starts in the PR that adds `tests/ui/mobile-detail.spec.ts`.

`.env.example` keys, no secrets:

```text
DATABASE_URL=
AUTH_SECRET=
BETTER_AUTH_URL=
AUTH_RESEND_KEY=
EMAIL_FROM=
BLOB_READ_WRITE_TOKEN=
SIGNUP_ALLOWLIST=
```

`SIGNUP_ALLOWLIST` is optional, comma-separated, lowercased emails. See Rollout.

### Auth and invites

Better Auth owns the user, session, account, and verification tables. Generate them with its Drizzle integration. Do not create a second user table. Product foreign keys use the same id type the generated `user.id` column uses.

Configure:

- `drizzleAdapter(db, { provider: "pg" })`.
- `session.expiresIn` = 30 days. `session.updateAge` = 1 day.
- `magicLink({ expiresIn: 60 * 15, storeToken: "hashed", sendMagicLink })`. Fifteen minutes, not the plugin default of five, because people switch apps to open email. Tokens are stored hashed.
- Do not enable the organization plugin, the admin plugin, the username plugin, OAuth providers, or email-and-password.
- `sendMagicLink` sends through `Mailer`. It does not log `url` or `token`.

Sign-in UI is a single email field at `/login`. The server action lowercases the email, then calls Better Auth's magic-link sign-in. The action returns `{ ok: true, code: "check_email" }` for any syntactically valid email the allowlist admits, whether or not a message was sent. A suppressed send must not throw. The action still returns `check_email`. An address the allowlist blocks returns `{ ok: false, code: "no_access" }` (changed 2026-10-14; docs/specs/sign-in-and-account.md § Sign in).

`lib/auth.ts` exports `sessionCookieName`, the cookie name Better Auth actually sets. Playwright and any test session helper use that export. Do not hard-code a second name.

**Callback URLs.** `isSafeCallbackUrl(value, origin)` is the only acceptance check:

- `value` matches `^/[A-Za-z0-9/_?.=&%-]*$`.
- `new URL(value, origin)` has the same origin as `origin`.
- The parsed pathname starts with a single `/` and does not start with `//`.

Rejected examples, which the callback test must include: `//evil.example`, `/\evil.example`, `/\/evil.example`, and `https://evil.example/s`. A missing or rejected value becomes `/`. The login action passes the accepted relative path through as Better Auth's `callbackURL`. It must not pass an absolute external URL. A magic link requested from `/login?callbackUrl=/s/<id>/homes/<homeId>` must carry that relative path and no other origin. Redirects use Next.js `redirect()` with that relative path. Do not assign `window.location`.

`SIGNUP_ALLOWLIST` gates account creation, not later sign-in. `sendMagicLink` must not send when any of these hold:

- The address has 5 or more `email_dispatches` rows with kind `magic_link` and `created_at` inside the last hour.
- `SIGNUP_ALLOWLIST` is non-empty, the address is not on it, and the address has no `user` row, no active membership, and no pending invitation.

`sendMagicLink` still sends when the address already has a Better Auth `user` row for that lowercased email, or an active membership (`removed_at` is null) for that user, even when the address is not on the allowlist and no invitation is pending. The pending-invitation exception is only the first sign-in, before the user exists. A pending invitation is `accepted_at is null`, `revoked_at is null`, and `expires_at > now()`. PR 2 does not have an `invitations` table, so PR 2 enforces the allowlist with no exception. PR 3 replaces that check with this rule. A stranger who is not on the allowlist and has no `user` row, no active membership, and no pending invitation does not receive a link. The end-state rule is the one in this list.

Insert an `email_dispatches` row only after `Mailer.send` resolves. A suppressed send inserts nothing, so an allowlist block cannot lock the buyer out of the hourly cap. A thrown send inserts nothing. `email_dispatches` counts magic links only. It does not count invites.

The first visit creates the Better Auth user when the magic link is consumed. No password, no OAuth, no second email-verification step.

**Normative invite flow**

```mermaid
sequenceDiagram
  participant Buyer
  participant App
  participant Mail
  participant Guest
  Buyer->>App: invite(email, role)
  App->>App: store sha256 of token, role partner or realtor
  App->>Mail: link to /invite/token
  Guest->>App: open /invite/token
  Guest->>App: magic link, callbackURL /invite/token
  Guest->>App: acceptInvite
  App->>App: emails match, insert or restore membership
```

1. Only the buyer calls `inviteMember`. Role must be `partner` or `realtor`. Buyer is not an invitable role.
2. The server generates 32 cryptographically random bytes, hex-encodes them as the raw token, and stores `sha256` of the raw token in hex. The raw token appears only in the outbound email and in the invite path. It must not be stored in the database, and it must not be written to application logs. If a request path or query string contains an invite token, log redaction replaces that segment with `[invite]`. Do not copy the raw token into `callbackUrl`. Middleware must not redirect `/invite/*` through `/login`, which would put the token in a query string.
3. The invitation expires 14 days after creation.
4. `inviteMember` checks in this order: buyer authz, email and role validation, active membership, invite rate, role cap, then insert. If that email already has an active membership on the search, return `{ ok: true, code: "already_member", searchId }` and stop. Do not insert a row, do not send mail, and do not consume the invite rate cap.
5. Invite rate is a count of `invitations` rows for that `search_id` whose `created_at` is inside the rolling 24 hours. Count rows that were later revoked or accepted. Do not read this cap from `email_dispatches`. The cap is 20 (`invite_rate`). `already_member` does not add a row, so it does not consume the cap. A retry after a failed email does insert a new row and does consume another slot.
6. Role caps, counting active members of that role plus still-pending invites of that role: 6 partners, 2 realtors. Over the cap returns `role_cap`. A pending invite for the same email that this call is about to revoke does not count toward the cap. Creating an invite for an email that already has a pending invite on that search revokes that previous pending invite in the same transaction and inserts a new one. Only the newest still-pending link works. That does not apply to an invitation that already has `accepted_at` set, and that accepted token must not clear `removed_at`.
7. Commit the invitation, then send mail. Return `{ ok: true, invitationId, emailDelivered }`. Never return success without `invitationId`. If `Mailer.send` throws, keep the row, log `email.failed`, and return `emailDelivered: false`. The members page lists that pending invite either way. The buyer's retry is another `inviteMember` for the same address, which revokes the unmailed token and issues a new one. There is no separate resend command. The invite email contains the search name, the role, the accept URL, and the 14-day expiry. It contains no home facts, notes, or offer terms.
8. `GET /invite/[token]` does not require a session. It hashes the path segment and looks up the row. Missing, revoked, and expired tokens render `invite_revoked` or `invite_expired` and do not reveal whether the email exists. A revoked token and an unknown token both use `invite_revoked`. Expired-but-known uses `invite_expired`. The same two states are used whether or not a session exists. A valid token with no session renders the invited email in a read-only field, the role, the search name, and the expiry, plus the magic-link control. The magic-link `callbackURL` is the relative path `/invite/<rawToken>`. Absolute callback URLs are rejected. The token is in that path so the magic link still works when it is opened on a different device. That does not widen access beyond the mailbox that already received the invite.
9. `acceptInvite` requires a session whose email, lowercased, equals the invitation email. The success path runs only for a token that is still pending (`accepted_at is null`, `revoked_at is null`, and `expires_at > now()`). On that success, in one transaction: set `accepted_at`, and either insert a membership or, if a removed membership exists for that user and search, clear `removed_at` and set `role` to the invited role. An invitation that already has `accepted_at` set must not clear `removed_at` and must not insert a membership. Then `redirect()` to `/s/<searchId>` only on that pending-token success. Never redirect to a URL taken from the query string.
10. On `invite_email_mismatch`, do not accept. The page shows the invited email and the session email, both of which the visitor already has, plus the role and search name. It offers `Sign out`, which clears the session and `redirect()`s to this same `/invite/[token]` with no session. It must not say whether any other account exists. The test covers mismatch, sign-out, then accept on the invited address.
11. Accepting an invite that was already accepted, when the membership is active, returns `already_member` and redirects into the search. When that invitation already has `accepted_at` set and the membership is missing or removed, do not clear `removed_at`, do not insert a membership, do not redirect into the search, and return `invite_revoked`.
12. The buyer revokes a pending invite with `revokeInvite`. Revoked links fail as `invite_revoked`.
13. The buyer removes a partner or realtor by setting `memberships.removed_at`. The buyer membership cannot be removed. In that same transaction, `removeMember` revokes any still-pending invitations for that email on that search by setting `revoked_at`. It does not change an invitation that already has `accepted_at` set. Removal does not delete votes, comments, or offer events. The user loses access on the next request. The original accepted token must not restore that access. Only a new invite that is still pending restores the same membership row, and accepting it sets that new invitation's `accepted_at` and may change `role` to the newly invited role in the same transaction. Snapshotted author and voter roles on existing rows do not change. See votes and notes.
14. A signed-in user with no owned search may `createSearch` even if they are a realtor elsewhere. The transaction inserts `searches` and the buyer `memberships` row. `searches.owner_user_id` must equal that membership's `user_id`. A second owned search returns `owner_already_has_search`. On success, `redirect()` to `/s/<newSearchId>`.
15. Search names and `user.name` are trimmed. After trim, a search name must be 1 to 80 characters. A whitespace-only name is `validation`. `user.name` is 1 to 80 characters after trim. An empty display name is stored as null and shown as the email address.

Middleware:

- No session on `/` redirects to `/login` and does not render the create-search form.
- No session on `/s/*` redirects to `/login?callbackUrl=<the relative path and query>`. The `callbackUrl` value must pass `isSafeCallbackUrl`. A rejected value is omitted and the login callback falls back to `/`.
- `/invite/*` is not redirected to login. Unauthenticated `GET` renders the invite page.
- Do not log the raw invite token from the path or from a query string.

Session cookie flags: `HttpOnly`, `Secure` in production, `SameSite=Lax`. Better Auth's defaults are kept where they already match this, and overridden where they do not.

### Authorization

Every command in `lib/` takes `actorUserId: string | null` first. None of them trust a role sent by the client. `requireMember` loads the active membership.

```ts
type Role = "buyer" | "partner" | "realtor";

type MemberContext = {
  userId: string;
  searchId: string;
  role: Role;
  membershipId: string;
};

function requireMember(
  actorUserId: string | null,
  searchId: string,
  allowed?: readonly Role[],
): Promise<MemberContext>;
```

- `actorUserId` null returns `unauthenticated`.
- No active membership, or the search does not exist, returns `not_found`. Do not return `forbidden` for a missing membership. A stranger must not be able to tell a search id exists.
- A membership whose role is outside `allowed` returns `forbidden`.
- Commands that take both a route `searchId` and a `homeId` load the home first and require `home.search_id === searchId`. A mismatch is `not_found`.

UI `can` flags are hints for hiding controls. The server functions are the control. Tests target the server functions.

### Roles (normative)

`docs/specs/family-role.md` adds the `family` invite role. Partner and realtor stay as this table says.

| Action | Buyer | Partner | Realtor |
| --- | --- | --- | --- |
| Create a search, if they own none | yes | yes, as themselves | yes, as themselves |
| Rename the search | yes | no | no |
| Invite partner or realtor, revoke invite | yes | no | no |
| Remove a partner or realtor | yes | no | no |
| Remove the buyer | no | no | no |
| Read members | yes | yes | yes |
| Create or delete a criterion | yes | no | no |
| Read criteria | yes | yes | yes |
| Add a home | yes | yes | yes |
| Edit facts, upload a photo | yes | yes | no |
| Delete a photo they uploaded | yes | yes | no |
| Delete any photo | yes | no | no |
| Delete a home | yes | yes | no |
| Vote, edit own vote note, clear own vote | yes | yes | yes |
| Read all votes and vote notes | yes | yes | yes |
| Create a household note | yes | yes | no |
| Read household notes | yes | yes | omitted |
| Edit own household note | yes | yes | no |
| Edit another author's household note | no | no | no |
| Delete own household note | yes | yes | no |
| Delete any household note | yes | no | no |
| Comment | yes | yes | yes |
| Delete own comment | yes | yes | yes |
| Delete any comment | yes | no | no |
| Create, update, delete, send, or withdraw an offer intent | yes | no | no |
| Read a draft offer intent | yes | yes | no |
| Read a sent, acknowledged, or withdrawn intent | yes | yes | yes |
| Acknowledge a sent intent | no | no | yes |

A removed member matches none of the "yes" cells.

There is no billing role. Partners cannot change roles because only the buyer can invite, revoke, or remove, and the buyer cannot grant the buyer role.

### URL parsing (normative)

`lib/listings/parse-url.ts` exports a synchronous function:

```ts
type Source = "zillow" | "redfin" | "realtor" | "other";

type ParseResult =
  | {
      ok: true;
      source: Source;
      sourceListingId: string | null;
      canonicalUrl: string;
      displayHost: string;
    }
  | {
      ok: false;
      code: "invalid_url" | "https_required" | "host_not_allowed";
    };

function parseListingUrl(input: string): ParseResult;
```

The function must not return a Promise. It must not call `fetch`, `http`, `https`, `undici`, `axios`, or any other IO. A test replaces `globalThis.fetch` with a function that throws, calls `parseListingUrl`, and expects no throw. A second test reads the source of `lib/listings/parse-url.ts` and fails if the file contains `fetch(`.

Algorithm:

1. Trim input. Empty, or longer than 2000 characters, is `invalid_url`.
2. Parse with the WHATWG URL parser. Failure is `invalid_url`.
3. If `protocol` is `http:`, return `https_required`. Do not rewrite and do not fetch. Any other non-`https:` protocol is `invalid_url`.
4. If `username` or `password` is non-empty, return `invalid_url`.
5. If the hostname is an IPv4 or IPv6 literal, `localhost`, `localhost.localdomain`, or ends with `.local`, return `host_not_allowed`. This is not a fetch defense in depth of a fetcher. There is no fetcher. It stops a later change from treating stored URLs as safe to call.
6. Let `host` be the hostname lowercased with one leading `www.` removed.
7. Classify:
   - `host === "zillow.com"` or `host` ends with `.zillow.com` → `zillow`.
   - same pattern for `redfin.com` → `redfin`.
   - same pattern for `realtor.com` → `realtor`.
   - otherwise → `other`.
   - `zillow.com.evil.example` is `other`. It does not end with `.zillow.com`.
8. Listing id, only after classification:
   - Zillow: first pathname match of `/(\d+)_zpid/i`, else the `zpid` query parameter if it matches `/^\d+$/`. If both exist, the pathname match wins.
   - Redfin: pathname match of `/\/home\/(\d+)(?:\/|$)/`, group 1.
   - Realtor.com: pathname match of `/_(M[0-9A-Za-z-]{4,})\/?$/`, else the last non-empty path segment if it matches `/^M[0-9A-Za-z-]{4,}$/`.
   - `other`: always null.
   - If the captured id is longer than 64 characters, treat it as null.
   - A known host with no id is still that source, with a null id. Saving is allowed.
9. Canonical URL:
   - Authority is `host`. If the parsed `port` is non-empty and is not `443`, append `:` and that port. Port `443` is omitted. An empty port is omitted.
   - `https://` + authority + pathname.
   - Drop the fragment.
   - If the pathname length is greater than 1 and ends with `/`, remove that slash.
   - Drop query parameters whose names match `/^utm_/i` or whose names are `fbclid`, `gclid`, `gbraid`, `wbraid`, `mc_eid`, `mkt_tok`, `igshid`, or `cmp` (case-insensitive names).
   - Sort the remaining parameters by name, then by value. Append `?` only if at least one remains.
   - Do not lowercase the pathname.

`displayHost` is the classified portal name for known sources (`zillow.com`, `redfin.com`, `realtor.com`) and the canonical authority for `other`, including a non-default port.

`source_url` on the home is the trimmed original input, kept so the edit form can show "Pasted link". The visible "Open listing" href is `canonicalUrl`, not `source_url`, so stripped tracking parameters are not sent back to the portal.

**Fixtures the parser tests must use.**

| Input | Result |
| --- | --- |
| `https://www.zillow.com/homedetails/215-Valley-St-San-Francisco-CA-94131/15067794_zpid/?utm_source=ios#details` | zillow, `15067794`, canonical `https://zillow.com/homedetails/215-Valley-St-San-Francisco-CA-94131/15067794_zpid` |
| `https://www.zillow.com/homedetails/somewhere/123/?zpid=15067794` | zillow, `15067794` |
| `https://www.zillow.com/homedetails/215-Valley-St/15067794_ZPID/` | zillow, `15067794` |
| `https://www.redfin.com/CA/San-Francisco/215-Valley-St-94131/home/593239?utm_source=ios` | redfin, `593239`, canonical `https://redfin.com/CA/San-Francisco/215-Valley-St-94131/home/593239` |
| `https://www.redfin.com/CA/San-Francisco/94131` | redfin, id null |
| `https://www.realtor.com/realestateandhomes-detail/215-Valley-St_San-Francisco_CA_94131_M12345-67890` | realtor, `M12345-67890` |
| `https://www.example.com/listing/42` | other, id null, canonical `https://example.com/listing/42` |
| `https://example.com:8443/listing/42` | other, id null, canonical `https://example.com:8443/listing/42` |
| `https://example.com:443/listing/42` | other, id null, canonical `https://example.com/listing/42` |
| `https://zillow.com.evil.example/homedetails/1_zpid/` | other, id null |
| `http://www.zillow.com/homedetails/1_zpid/` | `https_required` |
| `https://user:pass@zillow.com/homedetails/1_zpid/` | `invalid_url` |
| `https://127.0.0.1/secret` | `host_not_allowed` |
| `https://localhost/homedetails/1_zpid/` | `host_not_allowed` |

Duplicate detection on save, in order:

1. If `sourceListingId` is non-null, an existing home in the same search with the same `source` and `source_listing_id` is a duplicate.
2. Otherwise an existing home with the same `canonical_url` is a duplicate.
3. A street number, street name, and city that match an existing home in the same search are the same duplicate. Street suffixes and case do not matter. A unit does not split them. Directionals stay on the street. When both ZIPs are present and the first five digits differ, it is not a duplicate. When either ZIP is missing, it is still a duplicate. Different street numbers are not duplicates. No parsed address means only rules 1 and 2 apply. The existing row is not patched.
4. Duplicate returns `duplicate_home` and the existing `homeId`. Do not insert. Do not patch the submitted facts onto the existing home. The add screen navigates to that home and shows the exact copy `This link is already saved. The facts on this form were not written.`
5. A unique-index violation on `(search_id, canonical_url)` or on `homes_source_listing_uidx`, including a race between two saves, is caught inside the save transaction and returned as `duplicate_home` plus the existing id. It must not surface as a 500.

The `_zpid` and `_ZPID` fixtures for id `15067794` are duplicates of each other under rule 1 even if their canonical paths differ in case.

No Open Graph fetch, no oEmbed, no image proxy, no HTML preview.

### Saving a home (normative)

`saveHome` requires an active member. `updateHome` requires buyer or partner. Required input is one successfully parsed URL. Every fact is optional.

Null means "not entered". The server must not coerce null to `0`, `false`, or empty string. `false` is a real garage value. `0` is a real HOA and a real days-on-market only when the user submitted 0.

On insert and on every patch of a non-null fact, `field_provenance[field]` is `"user"`. Clearing a fact removes that provenance key. v1 never writes `"feed"`. The detail UI labels user facts with the normative string "Facts you entered". There is no "imported" state and no spinner that waits on a listing site.

Edit is a partial patch of facts only. A key absent from the patch is unchanged. A key present and null is cleared. Realtor calls return `forbidden`. `source_url`, `canonical_url`, `source`, and `source_listing_id` are immutable after insert. `updateHome` does not accept them. Sending any of them is `validation`. The edit screen shows `sourceUrl` as read-only text under the label `Pasted link` and has no URL field. "Open listing" still uses `canonicalUrl`.

Delete home is buyer-only. It is `offer_history_exists` if any offer intent on that home has status `sent`, `acknowledged`, or `withdrawn`. Draft intents, votes, notes, comments, and photo rows cascade. Blob objects are deleted best-effort after the transaction commits; a failed blob delete is logged and does not restore the home.

Hard cap: 200 homes per search (`home_cap`).

Summary text is the household's own short note about the house, at most 500 characters. The label is the normative copy "Your summary. Do not paste the listing description." The server does not try to detect a pasted listing description.

Address rules when a value is present:

- `state` is one of the 50 USPS state codes plus `DC`. No territories.
- `zip` matches `/^\d{5}(-\d{4})?$/`.
- `address_line` at most 200 characters. `city` at most 80.

Numeric rules when a value is present:

- `price_cents` integer, greater than 0, at most `10_000_000_000` ($100,000,000.00).
- `beds` integer, 0 through 99.
- `baths` and `parking_spaces` a multiple of 0.5, 0 through 99.
- `sqft` and `lot_sqft` integers, 1 through 1,000,000.
- `hoa_monthly_cents` and `tax_annual_cents` integers, 0 through `10_000_000_000`. Both are `bigint` columns. Zero HOA means the household says there is no HOA.
- `year_built` integer, 1700 through 2100.
- `days_on_market` integer, 0 through 100000.
- `property_type` one of `single_family`, `condo`, `townhouse`, `multi_family`, `manufactured`, `land`, `other`.
- `status` one of `active`, `pending`, `contingent`, `sold`, `off_market`, `unsure`.
- `garage` boolean or null.

The API accepts money only as integer cents. The form may let the person type dollars and commas. The form converts to cents before the command. More than two decimal places in the form is a client validation error and must not round into a silent extra cent.

`node-postgres` returns `int8` as a string. The home mapper and the offer mapper convert `price_cents`, `hoa_monthly_cents`, `tax_annual_cents`, and `offer_price_cents` to JavaScript numbers before evaluation, DTOs, and mail. `10_000_000_000` is inside `Number.MAX_SAFE_INTEGER`. Evaluation and `formatCriterion` must not see numeric strings or int8 strings. A PGlite round-trip stores `price_cents = 90000000`, reads it back through the mapper, and vector 1 returns `pass` on a number. The same test stores `hoa_monthly_cents = 10000000000` and asserts the mapped value is the number `10000000000`, not a string.

### Photos (normative)

Up to 8 ready photos per home. Uploads may be `image/jpeg`, `image/png`, or `image/webp`. Every kept photo is `image/webp`. Maximum size 4,000,000 bytes, checked on the upload and again on the WebP bytes. Bytes go to blob storage, not through a Server Action body.

```ts
interface BlobStore {
  put(key: string, body: Uint8Array, contentType: string): Promise<void>;
  read(key: string): Promise<{ body: Uint8Array; byteSize: number } | null>;
  delete(key: string): Promise<void>;
}
```

Production `BlobStore` is Vercel Blob. Tests use an in-memory implementation. No test calls Vercel Blob.

`preparePhoto` inserts a `photo_uploads` row and returns `{ uploadId, storageKey }` where `storageKey` is exactly `homes/{homeId}/{uploadId}` and `uploadId` is a UUID. The browser uploads to that key through the blob client token issued for that key only.

An upload is incomplete when `completed_at` is null. A completed upload counts once, as its ready photo, and does not also count as an in-flight upload.

Before counting the cap, `preparePhoto` deletes incomplete `photo_uploads` for that home whose `created_at` is older than one hour, and best-effort deletes their blobs. There is no daily job. Fresh in-flight rows still count: `photo_cap` when ready photos plus incomplete uploads newer than one hour is already 8. That stops a caller from minting an unlimited number of 4 MB objects. Abandoned keys are not listed on the home. A stale in-flight row older than one hour does not hold a slot after the next `preparePhoto`.

`completePhoto(actor, homeId, storageKey)`:

- The actor must be an active buyer or partner on the home's search. Otherwise `not_found` for a non-member and `forbidden` for a realtor.
- `storageKey` must match `^homes/{homeId}/{uuid}$` and must equal an incomplete `photo_uploads` row for that home. Any other key, including a prefix with extra path segments, is `validation`.
- The actor must be that row's uploader or the buyer. Another partner gets `forbidden`.
- `BlobStore.read` returns null: `validation`. Do not throw a 500.
- Actual byte size over 4,000,000: `photo_too_large`. Delete the blob and the upload row so the slot is freed. Do not insert a ready row. Declared type or size outside the allow list is rejected at `preparePhoto` with `photo_type` or `photo_too_large` and no row is kept.
- `sharp` cannot decode the bytes: `photo_type`. Delete the blob and the upload row so the slot is freed. Do not insert a ready row.
- Otherwise re-encode with `sharp` to WebP. Every kept photo is WebP. Do not keep JPEG or PNG bytes. Re-encoding strips EXIF including GPS. SVG is never accepted. If the WebP byte length is over 4,000,000, return `photo_too_large`, delete the upload object and the `photo_uploads` row, and do not insert a ready row. Do not leave that upload incomplete.
- Otherwise `put` the WebP bytes at a new server-chosen key `homes/{homeId}/{photoId}` with content type `image/webp`. In the same transaction, insert the `photos` row and set `photo_uploads.completed_at` to the transaction time. `content_type` is `image/webp`. `byte_size` is the WebP byte length, not the uploaded length. `uploaded_by_user_id` is copied from that `photo_uploads` row. Do not substitute the completing actor, including when the buyer completes a partner's upload. `position` is the smallest unused integer in 0–7 among ready photos for that home, computed in that transaction. Do not append at the high end when a lower integer is free. After the transaction commits, delete the original upload object. If the transaction does not commit, delete the new WebP object, leave `completed_at` null, and do not leave a ready row.
- If the unique `(home_id, position)` constraint loses a race, recompute the smallest free integer once and retry that transaction. If no integer in 0–7 is free, return `photo_cap`, delete the new WebP object, and do not leave a ready row or set `completed_at`.

Unfinalized keys are not shown. Detail and the `photos` array on `HomeDetail` list ready photos in ascending `position`. The card cover is the ready photo with the lowest `position`. A second photo therefore does not become the cover while position 0 still exists. No photo means a plain placeholder block, not a stock photo and not a remote image.

Positions are integers 0 through 7, unique per home. `deletePhoto` removes that ready row and best-effort deletes the blob. It does not renumber the remaining rows. The new lowest remaining `position` becomes the cover. The next successful `completePhoto` receives the smallest free integer, which is 0 when 0 was the deleted position, and that new photo is then the cover. The buyer may delete any ready photo. A partner may delete only a photo whose `uploaded_by_user_id` is themselves. That column is the uploader copied from `photo_uploads` at completion, not the actor who called `completePhoto`. A partner deleting someone else's photo gets `forbidden`. A realtor gets `forbidden`. The DTO sets `canDelete` from that rule: true for the buyer on every ready photo, true for the uploading partner on their own, false otherwise. The client uses `canDelete` and does not infer it.

### Criteria model (normative)

A criterion is one predicate with a polarity. It is not free text. The buyer creates and deletes criteria. There is no edit and no reorder in v1. New criteria get `position = max(position) + 1`, starting at 0. Gaps from deletes are allowed. Cap 40 per search (`criterion_cap`).

```ts
type Polarity = "must_have" | "must_not";
type Operator = "eq" | "gte" | "lte" | "between" | "in" | "not_in";

type Criterion = {
  id: string;
  searchId: string;
  polarity: Polarity;
  field: FieldKey;
  operator: Operator;
  value: CriterionValue;
  position: number;
};
```

Stored `value` shapes:

- `eq`, `gte`, `lte` on a number field: `{ "value": <number> }`. Money fields store integer cents in `value`.
- `between`: `{ "min": <number>, "max": <number> }` with `min <= max`. Money uses cents.
- `eq` on an enum, city, state, or zip: `{ "value": "<string>" }`.
- `eq` on garage: `{ "value": true }` or `{ "value": false }`.
- `in` and `not_in`: `{ "values": ["..."] }` length 1 through 20.

Field and operator matrix. Any other pair is `validation` at write time.

| Field | Operators | Home type |
| --- | --- | --- |
| `price` | `gte`, `lte`, `between` | integer cents or null |
| `beds` | `eq`, `gte`, `lte` | number or null |
| `baths` | `eq`, `gte`, `lte` | number or null |
| `sqft` | `gte`, `lte`, `between` | integer or null |
| `lot_sqft` | `gte`, `lte`, `between` | integer or null |
| `hoa_monthly` | `eq`, `gte`, `lte` | integer cents or null |
| `tax_annual` | `gte`, `lte`, `between` | integer cents or null |
| `year_built` | `gte`, `lte`, `between` | integer or null |
| `days_on_market` | `gte`, `lte` | integer or null |
| `property_type` | `eq`, `in`, `not_in` | enum or null |
| `status` | `eq`, `in` | enum or null |
| `city` | `eq`, `in` | string or null |
| `state` | `eq`, `in` | string or null |
| `zip` | `eq`, `in` | string or null |
| `parking_spaces` | `eq`, `gte` | number or null |
| `garage` | `eq` | boolean or null |

Enum values in `eq`, `in`, and `not_in` must be members of that field's enum. State values must be in the USPS+DC set. City values are trimmed, stored as the buyer typed them aside from trim, and compared case-insensitively. Zip values are trimmed strings, not integers.

### Criteria evaluation (normative)

Evaluation is a pure function in `lib/criteria/evaluate.ts`. Drizzle `numeric` columns may come back as strings, and `int8` money columns come back as strings. The home mapper converts beds, baths, parking, and every money field to numbers before evaluation. Evaluation must not see numeric strings.

```ts
type MatchResult = "pass" | "fail" | "unknown";
type OverallMatch = MatchResult | "unevaluated";

function evaluateCriterion(criterion: Criterion, home: HomeFacts): MatchResult;
function evaluateHome(criteria: Criterion[], home: HomeFacts): OverallMatch;
```

Missing values:

- `null` or `undefined` is missing.
- A string that is empty after trim is missing.
- `status === "unsure"` is missing for criteria. It is still a stored status for the status filter.
- `0` is not missing. `false` is not missing.

When the field is missing, the criterion result is `unknown` for both polarities. The predicate is not evaluated.

When the field is present, compute the predicate:

- `eq`: numeric equality for numbers. `2` equals `2.0`. City: both sides `trim().toLocaleLowerCase("en-US")`. State, zip, and enums: exact equality against the normalized stored value.
- `gte`: `field >= value`. `lte`: `field <= value`.
- `between`: `min <= field <= max`, inclusive.
- `in`: field is in `values`, using the same equality as `eq`.
- `not_in`: field is not in `values`.

Polarity:

- `must_have` and predicate true → `pass`.
- `must_have` and predicate false → `fail`.
- `must_not` and predicate true → `fail`.
- `must_not` and predicate false → `pass`.

Overall, evaluated in position order only for display; the fold is order-independent:

- Zero criteria → `unevaluated`. Not `pass`. An empty rule list must not look like the home qualified.
- Any `fail` → `fail`, even if another criterion is `unknown`.
- Else any `unknown` → `unknown`.
- Else `pass`.

`must_not` plus a true predicate fails the home. A manufactured home fails "must not be manufactured". A single-family home passes it. A home with a null property type does not pass it and does not fail it.

HOA example: "must not: HOA ≥ $400/mo". Stored operator `gte`, value `40000` cents, polarity `must_not`.

- HOA $0 → predicate false → `pass`.
- HOA $400 → predicate true → `fail`.
- HOA null → `unknown`.

**Minimum evaluation vectors.** Amounts in the value column are the stored JSON numbers (cents for money).

| # | Polarity | Field | Op | Value | Home | Expected |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | must_have | price | lte | 90000000 | 90000000 | pass |
| 2 | must_have | price | lte | 90000000 | 90000001 | fail |
| 3 | must_have | price | lte | 90000000 | null | unknown |
| 4 | must_have | price | between | 80000000–90000000 | 80000000 | pass |
| 5 | must_have | price | between | 80000000–90000000 | 79999999 | fail |
| 6 | must_not | property_type | eq | manufactured | single_family | pass |
| 7 | must_not | property_type | eq | manufactured | manufactured | fail |
| 8 | must_not | property_type | eq | manufactured | null | unknown |
| 9 | must_have | property_type | not_in | manufactured, land | condo | pass |
| 10 | must_have | property_type | not_in | manufactured, land | land | fail |
| 11 | must_have | beds | gte | 3 | 3 | pass |
| 12 | must_have | beds | gte | 3 | 2 | fail |
| 13 | must_have | baths | gte | 2 | 2.5 | pass |
| 14 | must_not | hoa_monthly | gte | 40000 | 0 | pass |
| 15 | must_not | hoa_monthly | gte | 40000 | 40000 | fail |
| 16 | must_not | hoa_monthly | gte | 40000 | null | unknown |
| 17 | must_have | status | in | active | null | unknown |
| 18 | must_have | status | in | active | unsure | unknown |
| 19 | must_have | status | in | active | pending | fail |
| 20 | must_have | status | in | active | active | pass |
| 21 | must_have | city | eq | Oakland | ` oakland ` | pass |
| 22 | must_have | city | eq | Oakland | Berkeley | fail |
| 23 | must_have | garage | eq | true | false | fail |
| 24 | must_have | garage | eq | true | null | unknown |
| 25 | must_have | garage | eq | true | true | pass |
| 26 | overall | — | — | no criteria | any | unevaluated |
| 27 | overall | — | — | one pass, one unknown | — | unknown |
| 28 | overall | — | — | one pass, one fail, one unknown | — | fail |
| 29 | overall | — | — | all pass | — | pass |

Detail breakdown order: all criteria in `position` order, must-haves and must-nots together. Each row shows `formatCriterion` plus the result word. The card subtitle for a `fail` home is the label of the first failing criterion in position order. For `unknown`, the subtitle is "Missing facts". For `unevaluated`, "No criteria set". For `pass`, "Meets criteria".

`formatCriterion` must produce these strings exactly:

| Criterion | Label |
| --- | --- |
| must_have, price, lte, 90000000 | `Must have: price ≤ $900,000` |
| must_have, price, between, 80000000 to 90000000 | `Must have: price is $800,000–$900,000` |
| must_not, hoa_monthly, gte, 40000 | `Must not: HOA ≥ $400/mo` |
| must_have, tax_annual, lte, 1200000 | `Must have: taxes ≤ $12,000/yr` |
| must_have, beds, gte, 3 | `Must have: beds ≥ 3` |
| must_have, baths, gte, 2.5 | `Must have: baths ≥ 2.5` |
| must_have, sqft, gte, 1200 | `Must have: sqft ≥ 1,200` |
| must_have, lot_sqft, gte, 5000 | `Must have: lot ≥ 5,000 sqft` |
| must_have, year_built, gte, 1990 | `Must have: year built ≥ 1990` |
| must_have, days_on_market, lte, 14 | `Must have: days on market ≤ 14` |
| must_not, property_type, eq, manufactured | `Must not: property type is manufactured` |
| must_have, property_type, not_in, manufactured and land | `Must have: property type is not manufactured or land` |
| must_have, city, eq, Oakland | `Must have: city is Oakland` |
| must_have, city, in, Oakland and Berkeley | `Must have: city is Oakland or Berkeley` |
| must_have, state, eq, CA | `Must have: state is CA` |
| must_have, zip, eq, 94611 | `Must have: ZIP is 94611` |
| must_have, status, in, active and pending | `Must have: status is active or pending` |
| must_have, parking_spaces, gte, 2 | `Must have: parking spaces ≥ 2` |
| must_have, garage, eq, true | `Must have: a garage` |
| must_have, garage, eq, false | `Must have: no garage` |
| must_not, garage, eq, true | `Must not: a garage` |
| must_not, garage, eq, false | `Must not: no garage` |

`formatCriterion` is this algorithm, not a sample. The table above is the required fixture set. The test also asserts one `must_have` label for every other field and operator cell in the matrix, using the rows in the second table. Polarity other than garage only changes the prefix: `Must have` or `Must not`. Garage does not use the general phrase.

Garage, all four combinations, exact strings as in the table. No other garage wording is allowed.

For every other field, the label is `{Must have|Must not}: {phrase}`.

Field phrases: `price`, `beds`, `baths`, `sqft`, `lot`, `HOA`, `taxes`, `year built`, `days on market`, `property type`, `status`, `city`, `state`, `ZIP`, `parking spaces`.

Number text:

- Money is `en-US` USD. Whole dollars omit cents. Otherwise two decimal places. `price` has no suffix. `hoa_monthly` appends `/mo`. `tax_annual` appends `/yr`.
- `sqft` and the number inside a lot comparison use `en-US` grouping.
- `year_built` and `days_on_market` are ungrouped integers.
- `beds` is an ungrouped integer. `baths` and `parking_spaces` drop a trailing `.0` and otherwise show one decimal.
- Enum and string words: property types are `single family`, `condo`, `townhouse`, `multi-family`, `manufactured`, `land`, `other`. Status words are `active`, `pending`, `contingent`, `sold`, `off market`, `not sure`. City, state, and ZIP use the stored criterion text after trim.

Phrase by operator:

- `gte`: `{field} ≥ {value}`. Lot appends ` sqft` after the value: `lot ≥ 5,000 sqft`.
- `lte`: `{field} ≤ {value}`, with the same lot suffix.
- `eq` on a number, including HOA and parking: `{field} = {value}`, with that field's money suffix or lot suffix.
- `eq` on an enum or string: `{field} is {word}`.
- `between`: `{field} is {min}–{max}`. Put `$` on both money ends. Put `/mo` or `/yr` once, after the max. Lot is `lot is {min}–{max} sqft`.
- `in`: `{field} is {joined}`.
- `not_in`: `{field} is not {joined}`.

Joining two list values uses ` or `. Joining three or more uses commas plus `, or ` before the last.

**One `must_have` fixture per matrix cell not already fixed by the first table.** The test must include these exact strings too.

| Criterion | Label |
| --- | --- |
| price, gte, 90000000 | `Must have: price ≥ $900,000` |
| beds, eq, 3 | `Must have: beds = 3` |
| beds, lte, 4 | `Must have: beds ≤ 4` |
| baths, eq, 2 | `Must have: baths = 2` |
| baths, lte, 3 | `Must have: baths ≤ 3` |
| sqft, lte, 2000 | `Must have: sqft ≤ 2,000` |
| sqft, between, 1000 to 2000 | `Must have: sqft is 1,000–2,000` |
| lot_sqft, lte, 5000 | `Must have: lot ≤ 5,000 sqft` |
| lot_sqft, between, 1000 to 5000 | `Must have: lot is 1,000–5,000 sqft` |
| hoa_monthly, eq, 0 | `Must have: HOA = $0/mo` |
| hoa_monthly, gte, 40000 | `Must have: HOA ≥ $400/mo` |
| hoa_monthly, lte, 40000 | `Must have: HOA ≤ $400/mo` |
| tax_annual, gte, 1200000 | `Must have: taxes ≥ $12,000/yr` |
| tax_annual, between, 100000 to 1200000 | `Must have: taxes is $1,000–$12,000/yr` |
| year_built, lte, 1990 | `Must have: year built ≤ 1990` |
| year_built, between, 1900 to 1990 | `Must have: year built is 1900–1990` |
| days_on_market, gte, 14 | `Must have: days on market ≥ 14` |
| property_type, eq, condo | `Must have: property type is condo` |
| property_type, in, condo and townhouse | `Must have: property type is condo or townhouse` |
| status, eq, active | `Must have: status is active` |
| state, in, CA and NY | `Must have: state is CA or NY` |
| zip, in, 94611 and 94610 | `Must have: ZIP is 94611 or 94610` |
| parking_spaces, eq, 2 | `Must have: parking spaces = 2` |

On an `unknown` row, roles that can edit facts also see "Enter this to score the home", linking to the edit form. The realtor sees the result word and no edit link.

### List filters (normative)

`listHomes(actor, searchId, filters)` loads every home in the search (at most 200) and filters in process after scoring.

| Param | Values | Default | Rule |
| --- | --- | --- | --- |
| `match` | `any`, `pass`, `fail`, `unknown`, `unevaluated` | `any` | Keep homes whose overall match equals the value. |
| `myVote` | `any`, `yes`, `maybe`, `no`, `unvoted` | `any` | Compare to the actor's vote row. `unvoted` means the actor has no row. |
| `status` | `any`, `active`, `pending`, `contingent`, `sold`, `off_market`, `unsure`, `not_entered` | `any` | `not_entered` means `status` is null. Other values are exact. `unsure` does not match null. |
| `minBeds` | number, optional | unset | If set, drop homes whose `beds` is null or `< minBeds`. |
| `maxPriceCents` | integer cents, optional | unset | If set, drop homes whose `price_cents` is null or `> maxPriceCents`. |

The null rule is intentional and different from criteria. A max-price chip hides homes the household has not priced. The criteria badge on those homes stays `unknown` when they are visible under `match=any` or `match=unknown`.

Filters AND together. Sort is `created_at` descending. There is no other sort in v1. An unknown query value is `validation`.

**Minimum filter vectors:**

| Filter | Home | Kept |
| --- | --- | --- |
| `maxPriceCents=90000000` | price null | no |
| `maxPriceCents=90000000` | price 90000000 | yes |
| `minBeds=3` | beds null | no |
| `minBeds=3` | beds 3 | yes |
| `myVote=unvoted` | actor has no vote | yes |
| `myVote=yes` | actor voted yes | yes |
| `status=not_entered` | status null | yes |
| `status=unsure` | status unsure | yes |
| `status=active` | status null | no |

Chip labels, in order, in a horizontally scrolling row: Match (Any, Meets criteria, Does not match, Missing facts, No criteria), My vote (Any, Yes, Maybe, No, Not voted), Status (Any, Active, Pending, Contingent, Sold, Off market, Not sure, Not entered), Min beds, Max price. The page itself must not scroll horizontally at 390px. Only the chip row may.

Card fact line, with an em dash for a missing number: `3 bd · — ba · 1,400 sf`. Integer-valued baths render without a decimal (`2`, not `2.0`). Half baths render as `2.5`. A missing price renders `Price not entered`, never `$0`.

The list criteria summary shows the first three `formatCriterion` labels in `position` order. When more than three criteria exist, it appends `and N more`, where N is the number of remaining criteria. Three or fewer show no suffix.

The card shows the match text, the tally, and `You: Yes` / `Maybe` / `No` when the actor has voted. Vote buttons are not on the card. The card navigates to the detail. A card may show `Waiting on realtor` when, for that viewer, the home has an open intent in `sent`.

### Votes, notes, and the thread (normative)

One vote row per `(home_id, user_id)`. Value is `yes`, `maybe`, or `no`. Note is optional, at most 500 characters, stored null when blank. `setVote` upserts the vote, the note, and `voter_role`. `voter_role` is the actor's membership role at the time of that `setVote`. Submitting the same vote again does not clear it. It saves the current note. `clearVote` is the only command that deletes the row and the note.

The sticky bar on the detail screen contains three buttons, `Yes`, `Maybe`, and `No`, each with `aria-pressed` and a target at least 44 by 44 CSS pixels; one note input of at most 500 characters, labeled with the helper below; and a `Clear vote` button. `Clear vote` is the `lib/copy.ts` constant `clearVoteLabel`. It is rendered only when `myVote` is non-null. Choosing a vote calls `setVote` with that vote and the current note text. Blank becomes null. It does not toggle off. Clear calls `clearVote` and nothing else.

Vote notes are visible to every member, including the realtor. The control's helper is the normative string "Vote note · visible to everyone in this search, including your realtor".

Tally:

- `yes`, `maybe`, and `no` count every vote row, including votes by removed members.
- `unvoted` is the count of active members who have no vote row.
- Removed members are not unvoted and are not in the active-member count.
- The detail list shows each voter. When `formerMember` is true, the name is followed by `Former member`.
- The vote line is always `Yes {n} · Maybe {n} · No {n}`. Append ` 1 hasn't voted` when `unvoted` is 1. Append ` {n} haven't voted` when `unvoted` is greater than 1. When `unvoted` is 0, omit the unvoted clause. The vote test must include all three strings: zero unvoted, one unvoted, and more than one.

`formerMember` is true when that user's membership on this search has `removed_at` set at read time. After a re-invite clears `removed_at`, `formerMember` becomes false. The displayed role is the snapshotted `voter_role`, `author_role` on a comment, or `author_role` on a household note. It is not the membership's role after a later re-invite. A re-invite that changes `memberships.role` must not relabel old votes, comments, or notes. `setVote` is the only write that refreshes `voter_role`, and only for that voter's current row.

Household notes are a list on the home, chronological, oldest first. Body 1 to 2000 characters. Buyer and partner create them. `author_role` is set to the author's membership role on insert and is not changed by a later edit or re-invite. The author may edit their own body. A buyer or partner editing another author's note gets `forbidden`. A realtor edit, like every realtor read or write of household notes, gets `not_found`. Buyer deletes any. Partner deletes their own. Realtor:

- `getHome` does not include a `householdNotes` property. Not null. Not an empty array. The key is absent.
- A direct read or write command returns `not_found`, not `forbidden`.
- Tests plant a unique body and assert `JSON.stringify(dto)` does not contain it, and that `Object.hasOwn` on `householdNotes` is false.

The household-note helper is "Household note · hidden from your realtor".

Comments are one thread per home, chronological, oldest first, no replies, no edits. Body 1 to 2000 characters. Every role may post. `author_role` is snapshotted on insert the same way as household notes. Author or buyer may delete. Delete sets `deleted_at` and the DTO omits the row. Cap 30 comments per user per search per rolling hour (`comment_rate`). v1 does not email on comment. The thread is how a member asks the realtor a question. There is no second questions table. Comment and household-note DTOs include `formerMember` and use the same `Former member` suffix as votes.

### Offer intent state machine (normative)

An offer intent asks the realtor to write an offer. It is not an offer. It is not sent to a listing agent. It does not collect a signature and it does not move money. The product has no document, no PDF, no e-sign, and no payment object.

```mermaid
stateDiagram-v2
  [*] --> draft: buyer creates
  draft --> draft: buyer updates
  draft --> sent: buyer sends
  sent --> acknowledged: realtor acknowledges
  sent --> withdrawn: buyer withdraws
  acknowledged --> withdrawn: buyer withdraws
```

Deleting a `draft` removes the row. `withdrawn` is terminal and the row stays. `acknowledged` is not an offer submitted anywhere outside Realti.

Fields:

- `offer_price_cents` integer, required, greater than 0, at most `10_000_000_000`.
- Contingencies, all required booleans, default false: `inspection`, `financing`, `appraisal`, `sale_of_current_home`.
- `contingency_other` optional string, at most 500 characters.
- `note` optional string, at most 2000 characters. This note is for the realtor. It is not a household note.
- `ack_note` optional string, at most 2000 characters, set only by acknowledge.

All-false contingencies are valid. A request with no contingencies checked is an allowed combination of these fields. The app does not add a contingency the buyer did not check. The request is still not an offer.

Transitions live only in `lib/offers/transition.ts`. No other module updates `offer_intents.status`. `applyOfferAction` is a closed function. Unlisted triples are not gaps. They fall through the precedence below.

**Precedence.** Apply the first match. Do not return a later code when an earlier step matches.

1. **Membership.** The actor is not an active member of the home's search: `not_found`.
2. **Draft visibility.** The open row is `draft` and the actor is a realtor: `not_found` for every action on that row, including `acknowledge`, `update`, `delete`, `send`, and `withdraw`. A realtor does not learn that a draft exists. This step wins over `illegal_transition` and over `forbidden`.
3. **Who may attempt the action,** ignoring the current status. Anyone else gets `forbidden`, even when a later step would have been `immutable` or `illegal_transition`.
   - `create`, `update`, `delete`, `send`, `withdraw`: buyer only.
   - `acknowledge`: realtor only.
   - A partner attempting any offer action, including `acknowledge` on a draft they can read, is `forbidden`.
   - A buyer attempting `acknowledge` is `forbidden`.
   - A realtor attempting `create`, `update`, `delete`, `send`, or `withdraw` on a row they are allowed to see is `forbidden`.
4. **Create collisions.** Buyer `create` while a row for that home is `draft`, `sent`, or `acknowledged`: `offer_open_exists`. Do not use this code for a non-buyer. Step 3 already returned `forbidden`, so a partner cannot probe for a draft by comparing `offer_open_exists` with `forbidden`. Withdrawn rows do not block create.
5. **Immutable terms.** Buyer `update` or `delete` when status is `sent`, `acknowledged`, or `withdrawn`: `immutable`. Only the buyer reaches this step.
6. **Success edges,** and only these:
   - Buyer `create` with a price, no open row: insert `draft`, event `create`.
   - Buyer `update` on `draft`: edit price, contingencies, and note. Stay `draft`.
   - Buyer `delete` on `draft`: delete the row. No event.
   - Buyer `send` on `draft`: status `sent`, set `sent_at`, event `send`, then email realtors.
   - Realtor `acknowledge` on `sent`: status `acknowledged`, set `acknowledged_at`, `acknowledged_by`, and optional `ack_note`. Event `acknowledge`, then email the buyer and partners.
   - Buyer `withdraw` on `sent` or `acknowledged`: status `withdrawn`, set `withdrawn_at` and `withdrawn_by`. Acknowledgement columns stay. Event `withdraw`, then email realtors.
7. **Everything else** the buyer or realtor is allowed to attempt: `illegal_transition`. That includes buyer `withdraw` on `draft`, buyer `send` on `sent`, buyer `withdraw` on `withdrawn`, and a realtor `acknowledge` when the row is already `acknowledged` or `withdrawn`.

Each success edge that changes an existing row is one conditional update, `UPDATE ... WHERE id = :id AND status = :expected`. If zero rows change, return `illegal_transition` and do not send email. Two concurrent sends that both read `draft` produce one `sent` row and one `illegal_transition`. Two concurrent acknowledges that both read `sent` produce one `acknowledged` row, one email, and one `illegal_transition`. The transition test must include those races, plus buyer `acknowledge` on `draft` (`forbidden`), partner `acknowledge` on `draft` and on `sent` (`forbidden`), buyer `withdraw` on `draft` (`illegal_transition`), realtor `acknowledge` on `acknowledged` (`illegal_transition`), realtor any action on `draft` (`not_found`), buyer `update` on `sent` (`immutable`), and partner `update` on `sent` (`forbidden`).

Partial unique index: at most one row per home with status in `draft`, `sent`, `acknowledged`. A second open insert that loses that race returns `offer_open_exists`, not a 500. The buyer withdraws, then creates a new draft, to change terms after send. Sent and later rows are immutable so the realtor cannot be shown one price while the row silently becomes another.

History is `offer_intent_events` plus the intent rows. `getHome` includes:

- `offerIntent`: the open row (`draft`, `sent`, or `acknowledged`), or null. Null when the only rows are `withdrawn`, and null for a realtor when the only open row is `draft`.
- `offerHistory`: every intent that role may see, including the open row already returned as `offerIntent`. Drafts are omitted for a realtor. A realtor `get` of a draft id is `not_found`. Partners and the buyer see drafts, and the partner's draft view is read-only.

Sort `offerHistory` and the Offers screen by activity time, newest first. Activity time is the latest non-null value among `created_at`, `sent_at`, `acknowledged_at`, and `withdrawn_at`. Tie-break by `id` descending. There is no separate "newest activity" definition.

`can` is computed on the server from role and status only:

| Flag | True only when |
| --- | --- |
| `createOffer` | buyer, and there is no open row |
| `editOffer` | buyer, and status is `draft` |
| `deleteOffer` | buyer, and status is `draft` |
| `sendOffer` | buyer, and status is `draft` |
| `withdrawOffer` | buyer, and status is `sent` or `acknowledged` |
| `acknowledgeOffer` | realtor, and status is `sent` |

Every other combination is false, including all six flags for a partner. The partner sees draft price, contingencies, and note as text, with no inputs. The buyer sees inputs only when `editOffer` is true. After send, the buyer sees read-only terms and Withdraw only when `withdrawOffer` is true.

Before send, the form shows "The price, contingencies, and note will be visible to your realtor." The send button label is "Send to realtor". This disclaimer is rendered from `lib/copy.ts` on every offer detail the viewer is allowed to see: draft, sent, acknowledged, and withdrawn. It is not only on the editable form.

`This asks your realtor to write an offer. It is not an offer. It is not sent to the listing agent. It does not sign anything or move money.`

The acknowledge button label is "Acknowledge". Next to it, only when `acknowledgeOffer` is true:

`Acknowledging means you saw the request. It does not send an offer to the listing agent.`

Email after commit, never before. If Resend fails, the transition stays, the function returns the new status with `emailDelivered: false`, and the server logs `email.failed`. The UI says the in-app request is saved and the email did not send. There is no automatic retry. The Offers screen is the source of truth.

Offer email to each active realtor on send and on withdraw includes the search name, a home label, the price, each contingency that is true, `contingency_other` if set, the note, and a link to the home. The home label is `address_line` when that is non-empty after trim. Otherwise it is the non-null city and state joined with `, `. If both are null, the label is the literal `a saved home`. Withdrawn email says the buyer withdrew the request. Acknowledge email to the buyer and each active partner includes the acknowledgement, `ack_note` if set, and the link. No household-note body may be passed into `Mailer.send` for these messages. A test plants a household note and asserts the recorded mail text does not contain it.

### Home detail DTO (normative)

`getHome` returns this shape. Money is integer cents as numbers, not strings. Timestamps are ISO-8601 UTC. `sourceUrl` is included for every member. It is the pasted link. It is not the "Open listing" href.

```ts
type OfferIntentView = {
  id: string;
  homeId: string;
  status: "draft" | "sent" | "acknowledged" | "withdrawn";
  offerPriceCents: number;
  inspection: boolean;
  financing: boolean;
  appraisal: boolean;
  saleOfCurrentHome: boolean;
  contingencyOther: string | null;
  note: string | null;
  ackNote: string | null;
  sentAt: string | null;
  acknowledgedAt: string | null;
  acknowledgedByDisplayName: string | null;
  withdrawnAt: string | null;
  createdAt: string;
};

type HomeDetail = {
  id: string;
  searchId: string;
  source: "zillow" | "redfin" | "realtor" | "other";
  sourceListingId: string | null;
  sourceUrl: string;
  canonicalUrl: string;
  displayHost: string;
  facts: {
    addressLine: string | null;
    city: string | null;
    state: string | null;
    zip: string | null;
    priceCents: number | null;
    beds: number | null;
    baths: number | null;
    sqft: number | null;
    lotSqft: number | null;
    hoaMonthlyCents: number | null;
    taxAnnualCents: number | null;
    yearBuilt: number | null;
    daysOnMarket: number | null;
    propertyType: string | null;
    status: string | null;
    parkingSpaces: number | null;
    garage: boolean | null;
    summary: string | null;
  };
  provenance: Record<string, "user">;
  attribution: null;
  photos: { id: string; url: string; position: number; canDelete: boolean }[];
  match: {
    overall: "pass" | "fail" | "unknown" | "unevaluated";
    criteria: {
      criterionId: string;
      label: string;
      polarity: "must_have" | "must_not";
      result: "pass" | "fail" | "unknown";
    }[];
  };
  tally: { yes: number; maybe: number; no: number; unvoted: number };
  votes: {
    userId: string;
    displayName: string;
    role: Role;
    formerMember: boolean;
    vote: "yes" | "maybe" | "no";
    note: string | null;
    updatedAt: string;
  }[];
  myVote: { vote: "yes" | "maybe" | "no"; note: string | null } | null;
  comments: {
    id: string;
    authorDisplayName: string;
    authorRole: Role;
    formerMember: boolean;
    body: string;
    createdAt: string;
    canDelete: boolean;
  }[];
  offerIntent: OfferIntentView | null;
  offerHistory: OfferIntentView[];
  can: {
    editFacts: boolean;
    deleteHome: boolean;
    vote: boolean;
    comment: boolean;
    addHouseholdNote: boolean;
    createOffer: boolean;
    editOffer: boolean;
    deleteOffer: boolean;
    sendOffer: boolean;
    withdrawOffer: boolean;
    acknowledgeOffer: boolean;
  };
  householdNotes?: {
    id: string;
    authorDisplayName: string;
    authorRole: Role;
    formerMember: boolean;
    body: string;
    createdAt: string;
    canEdit: boolean;
    canDelete: boolean;
  }[];
};
```

`ackNote`, `sentAt`, `acknowledgedAt`, `acknowledgedByDisplayName`, and `withdrawnAt` are null until that transition has happened. After acknowledge, `ackNote` remains, including after a later withdraw. It is null when the realtor acknowledged without a note. `createdAt` is always set.

`attribution` is always `null` in v1. The key stays so a feed phase cannot ship a DTO that forgets the field. `householdNotes` is omitted for realtors, as specified above. `canEdit` on a household note is true only for the author. `canDelete` on a household note is true for the author and for the buyer.

List cards are a subset: id, address, city, state, price, beds, baths, sqft, status, source, `canonicalUrl`, `displayHost`, `coverPhotoUrl`, `matchOverall`, `firstFailLabel`, tally, `myVote`, and `waitingOnRealtor`. Cards do not include notes, comments, or offer terms.

### Screens (normative)

One column, max-width `40rem`, centered when the viewport is wider. Design width is 390 CSS pixels. Touch targets for vote, send, acknowledge, and the primary save button are at least 44 by 44 CSS pixels. Vote buttons expose `aria-pressed`. Inputs have visible labels. Match state is a word, not a color alone. `noindex, nofollow` on every page. No third-party scripts. Fonts through `next/font` only.

Bottom navigation on search screens: Homes, Offers, Criteria, Members. On the home detail the bottom nav stays, and the vote bar specified under votes sits directly above it.

| Screen | Route | What a member can do |
| --- | --- | --- |
| Sign in | `/login` | Enter email. Ends on "Check your email" for a valid address the allowlist admits, and says `no_access` for one it blocks. Reads `callbackUrl` only through `isSafeCallbackUrl`. |
| Accept invite | `/invite/[token]` | No session required to render. Valid token: invited email, role, search name, expiry, and a magic link. Matching session: Accept. Mismatched session: both emails and Sign out back to this path. Revoked and expired states match the auth section. |
| Search switcher | `/` | No session: redirect to `/login`. This page does not render that case. Otherwise use the membership-row rule under this table. Owns no search: create-search form above the list, and do not redirect. Owns a search and has no other active membership: redirect to that search. Owns a search and has another active membership: the list only, no create form. After create, redirect to the new search. Name is trimmed, then 1 to 80 characters; whitespace-only is `validation`. |
| List | `/s/[searchId]` | Filters, criteria summary (first three labels in position order, then `and N more`), cards, add-home button for buyer and partner. The buyer and a partner see `Remove home` in the press-and-hold and right-click menu on a card unless a sent, acknowledged, or withdrawn request exists. |
| Add home | `/s/[searchId]/homes/new` | URL field, then fact fields. On `duplicate_home`, leave the existing facts unchanged and show the duplicate copy. |
| Edit home | `/s/[searchId]/homes/[homeId]/edit` | Fact fields only. Read-only `Pasted link` shows `sourceUrl`. No URL input. Buyer and partner only. |
| Detail | `/s/[searchId]/homes/[homeId]` | Photos with `canDelete`, facts, provenance, match breakdown, open-listing link, household notes, thread, offer action, sticky vote bar including the note field and `Clear vote`. The buyer and a partner see a red `Remove home` button at the bottom of the page, and the same control last in the right-click and press-and-hold menu, unless a sent, acknowledged, or withdrawn request exists. That case hides both controls and shows the stay sentence at the bottom of the page. Family and the realtor see neither. A successful remove returns to the homes list. A draft does not block removal. |
| Criteria | `/s/[searchId]/criteria` | Buyer: add and delete. Others: read only. Each criterion shows its label and how many homes `evaluateCriterion` marks `pass`, `fail`, and `unknown`. Do not show an unevaluated count on a criterion row. When the search has no criteria, show `No must-haves or must-nots yet.` and no fake per-rule counts. The list still uses overall `unevaluated`. |
| Members | `/s/[searchId]/members` | Roster, pending invites (including invites whose email did not send), own display name, sign out. Buyer: invite, remove, and rename. Rename uses the same trim and 1–80 rule as create. Partners and realtors see the search name as text and no rename input. `validation` renders next to the rename field. |
| Offers | `/s/[searchId]/offers` | Visible intents for this search, sorted by the activity time defined on the offer. Drafts included for buyer and partner only. Partner draft rows are read-only. The non-offer disclaimer is on every visible status. |

**Membership row on `/`.** Both branches that list searches use this row. Each active membership is a link to `/s/<searchId>`. The row shows the role (`Buyer`, `Partner`, or `Realtor`), the number of homes in that search, and the number of offer intents in that search whose status is `sent`. The sent count uses the label `Waiting on realtor`. It is the same count for every role. Removed memberships are omitted. The owns-no-search branch places the create-search form above this list and does not redirect, even when the list has one row. The owns-a-search and no-other-active-membership branch still redirects and does not render the list.

Empty list copy, exact:

`Paste a listing link and enter the facts you want to compare. Realti does not download listings from Zillow, Redfin, or Realtor.com.`

URL field helper, exact:

`We only read the link text to tell which site it is. We don't open the page.`

After a successful parse the form shows the source and id, for example `Zillow · 15067794`, or `Zillow · listing id not recognized`, or `Link only · example.com`. It does not show a loading state tied to the network.

Open-listing control, exact label `Open listing`, element:

```tsx
<a href={canonicalUrl} target="_blank" rel="noopener noreferrer">
  Open listing
</a>
```

Photo helper, exact:

`Upload photos you took or have rights to use. Don't upload the listing site's photos.`

The homes list control label is `Add home`. The add-home heading and submit label are `Add home`. The edit-home submit label stays `Save home`, not `Import`. The buyer and partner remove control label is `Remove home`. It is a red button at the bottom of the home, and the last action in their right-click and press-and-hold menu on the card and on the home. When a sent, acknowledged, or withdrawn request exists, that control is absent and the bottom of the page says `This home stays. A request was already sent.`

Duplicate save copy, exact: `This link is already saved. The facts on this form were not written.` The same sentence is used when the street number, street name, and city match an existing home. `docs/specs/home-list.md` says when that match applies.

Clear control label, exact: `Clear vote`.

Criteria empty state, exact: `No must-haves or must-nots yet.`

Invite mismatch sign-out label, exact: `Sign out`.

All of these strings are constants in `lib/copy.ts`. Components and emails import that module. Tests assert the constants.

### Commands

Server Actions call these and map results to the UI. Return values are `{ ok: true, ... }` or `{ ok: false, code }`. Unexpected throws are 500s. Codes:

`unauthenticated`, `not_found`, `forbidden`, `validation`, `owner_already_has_search`, `role_cap`, `invite_rate`, `duplicate_home`, `invalid_url`, `https_required`, `host_not_allowed`, `illegal_transition`, `immutable`, `already_member`, `invite_expired`, `invite_email_mismatch`, `invite_revoked`, `offer_history_exists`, `offer_open_exists`, `home_cap`, `photo_cap`, `photo_type`, `photo_too_large`, `criterion_cap`, `comment_rate`.

| Function | Who | Effect |
| --- | --- | --- |
| `createSearch(actor, name)` | signed-in, owns none | search + buyer membership |
| `renameSearch(actor, searchId, name)` | buyer | name |
| `inviteMember(actor, searchId, email, role)` | buyer | commits the invitation, then mail. Returns `invitationId` and `emailDelivered` |
| `revokeInvite(actor, searchId, invitationId)` | buyer | `revoked_at` |
| `acceptInvite(actor, rawToken)` | session email matches a still-pending invite | membership. An already-accepted token does not clear `removed_at` |
| `removeMember(actor, searchId, userId)` | buyer, not self | `removed_at`, and revoke still-pending invitations for that email on that search |
| `setDisplayName(actor, name)` | self | `user.name` |
| `createCriterion` / `deleteCriterion` | buyer | criteria |
| `saveHome` | buyer, partner, family, realtor | homes |
| `updateHome` | buyer, partner | homes |
| `deleteHome` | buyer, partner | blocked when offer history exists |
| `preparePhoto` / `completePhoto` / `deletePhoto` | as in the role matrix | blobs |
| `listHomes` / `getHome` | member | role-specific DTO |
| `setVote` / `clearVote` | member | votes |
| `addHouseholdNote` / `updateHouseholdNote` / `deleteHouseholdNote` | buyer, partner | author-only edit. Another member's edit is `forbidden`. Realtor is `not_found`. Omitted from the realtor DTO |
| `addComment` / `deleteComment` | member / author or buyer | thread |
| `applyOfferAction(actor, homeId, action, payload)` | precedence in the offer section | intents and events |

`applyOfferAction` is the only offer write path. `action` is `create`, `update`, `delete`, `send`, `acknowledge`, or `withdraw`.

### Phase 2 feed adapter (do not implement in v1)

v1 ships no file under `lib/feed/`, no feed credentials, and no sync button. This section is binding on a future spec so that work does not turn into a portal scraper.

```ts
type FeedListing = {
  providerId: string;
  listingKey: string;
  facts: Partial<HomeFacts>;
  photos: { mediaUrl: string; category: string | null }[];
  attribution: {
    listOfficeName: string;
    listAgentName: string | null;
    modificationTimestamp: string;
  };
};

interface ListingFeedAdapter {
  readonly providerId: "bridge" | "reso";
  getByListingKey(listingKey: string): Promise<FeedListing | null>;
}
```

`getByListingKey` may call only `FEED_BASE_URL`, an environment base URL the brokerage provisioned. It must not accept a Zillow, Redfin, or Realtor.com URL. It must not use a URL the household pasted as a request target. `null` means the feed has no displayable record, not a cue to fall back to the public page.

A future mapper may copy RESO Data Dictionary facts the license includes: `ListPrice`, `BedroomsTotal`, `BathroomsTotalInteger` (or full plus half baths when the integer is absent), `LivingArea`, `LotSizeSquareFeet`, `AssociationFee` with `AssociationFeeFrequency`, `TaxAnnualAmount`, `YearBuilt`, `DaysOnMarket`, `PropertyType` / `PropertySubType` through an explicit map, `StandardStatus`, address components (`UnparsedAddress`, `City`, `StateOrProvince`, `PostalCode`), `ListingId`, `ListingKey`, and `Media` URLs the license allows the app to show.

Status map: `Active` → `active`, `Pending` → `pending`, `ActiveUnderContract` → `contingent`, `Closed` → `sold`, `Withdrawn`, `Canceled`, `Expired`, and `Hold` → `off_market`. `ComingSoon` stays unmapped and the fact stays unknown. HOA: use `AssociationFee` when frequency is monthly; divide an annual fee by 12 and round to the nearest cent; if frequency is anything else or missing, leave `hoa_monthly` unknown. Do not invent a monthly number.

The mapper must not copy `PublicRemarks` or any other remarks field into `summary`. The mapper must not store `PrivateRemarks` at all. Those are not comparison facts, and private remarks are often confidential to cooperating brokers.

`StandardStatus` and the other field names follow the RESO Web API Property resource. Bridge Interactive is one licensed provider that serves that API under its own contract. Bridge being associated with Zillow Group does not make a Bridge credential a license to call `zillow.com`. The legal basis is the feed contract.

Provenance `feed` is sticky only until a person edits that field. A user edit sets provenance to `user` and a future sync must not overwrite `user` fields. v1 does not add these columns. The later migration adds nullable `feed_provider`, `feed_listing_key`, and an attribution string. A feed-sourced home must not render without a non-empty attribution that includes the listing office and the modification timestamp. A DTO test in that future spec fails when provenance is `feed` and `attribution` is null.

What a feed still cannot do: cover listings outside the MLS dataset on the token; reproduce a portal's estimate, tour widget, or "hot home" score; authorize a public SEO page; or waive display rules in that MLS's IDX or VOW agreement. Some MLSs restrict commingling feed listings with non-feed listings. v1 has no feed data, so it does not commingle. The later spec must keep the provenance badge on every card before any feed write ships.

What the paste path will still be for, even then: homes the feed cannot show, and any fact the household wants to override.

### Error and copy module

`lib/copy.ts` exports the exact UI and email disclaimer strings in this document. `lib/criteria/format.ts` exports `formatCriterion`. Neither module reads the database.

## API and Interface Changes

Greenfield. There is no previous API. The interface is the `lib/` commands, the Better Auth routes mounted at `app/api/auth/[...all]/route.ts`, and `app/api/photos/token/route.ts`.

Photo token is a route handler because the blob client upload expects an HTTP endpoint. It calls the same `preparePhoto` authz as a Server Action. Completion is a Server Action that accepts a storage key.

Auth.js routes are not used. Do not mount `/api/auth/[...nextauth]`.

Outbound mail:

```ts
type OutboundMail = {
  to: string;
  subject: string;
  text: string;
};

interface Mailer {
  send(mail: OutboundMail): Promise<void>;
}
```

Production implementation uses Resend. `AUTH_RESEND_KEY` is the Better Auth / Resend key. `EMAIL_FROM` is a verified sender. Tests pass a `MemoryMailer` that records messages. No test hits the network.

Response headers, set in `next.config`:

- `X-Content-Type-Options: nosniff`
- `X-Frame-Options: DENY`
- `Referrer-Policy: strict-origin-when-cross-origin`

The listing anchor also sets `noreferrer`, so the listing site does not receive the Realti path.

## Data Model Changes

Greenfield migration. Postgres names are snake_case. There is no production data to backfill. Migrations are additive across PRs. Do not squash them after the first production use. Before anyone but the developer has data, squashing is allowed only inside an unreleased PR branch.

Better Auth's generated tables (`user`, `session`, `account`, `verification`, and any table the magic-link plugin adds) are the identity schema. Product tables:

### `searches`

| Column | Type | Notes |
| --- | --- | --- |
| `id` | uuid pk | `gen_random_uuid()` |
| `owner_user_id` | same type as `user.id`, not null, unique | the buyer |
| `name` | text not null | length 1–80 |
| `created_at` | timestamptz not null | default `now()` |

### `memberships`

| Column | Type | Notes |
| --- | --- | --- |
| `id` | uuid pk | |
| `search_id` | uuid not null | fk searches, on delete cascade |
| `user_id` | user id, not null | fk user |
| `role` | text not null | `buyer`, `partner`, `realtor` |
| `created_at` | timestamptz not null | |
| `removed_at` | timestamptz null | null means active |

Unique `(search_id, user_id)`. Partial unique index `memberships_one_buyer_uidx` on `(search_id)` where `role = 'buyer' and removed_at is null`.

### `invitations`

| Column | Type | Notes |
| --- | --- | --- |
| `id` | uuid pk | |
| `search_id` | uuid not null | fk |
| `email` | text not null | stored lowercased |
| `role` | text not null | `partner` or `realtor` only |
| `token_hash` | text not null, unique | hex sha256 |
| `invited_by_user_id` | user id not null | |
| `expires_at` | timestamptz not null | |
| `accepted_at` | timestamptz null | |
| `revoked_at` | timestamptz null | |
| `created_at` | timestamptz not null | |

### `homes`

| Column | Type | Notes |
| --- | --- | --- |
| `id` | uuid pk | |
| `search_id` | uuid not null | fk, cascade |
| `source` | text not null | `zillow`, `redfin`, `realtor`, `other` |
| `source_listing_id` | text null | max 64 |
| `source_url` | text not null | original paste, max 2000 |
| `canonical_url` | text not null | max 2000 |
| `address_line` | text null | |
| `city` | text null | |
| `state` | text null | |
| `zip` | text null | |
| `price_cents` | bigint null | `> 0` |
| `beds` | numeric(4,1) null | |
| `baths` | numeric(4,1) null | |
| `sqft` | integer null | |
| `lot_sqft` | integer null | |
| `hoa_monthly_cents` | bigint null | `>= 0` and `<= 10000000000`. Not int4. |
| `tax_annual_cents` | bigint null | `>= 0` |
| `year_built` | integer null | 1700–2100 |
| `days_on_market` | integer null | `>= 0` |
| `property_type` | text null | enum |
| `status` | text null | enum |
| `parking_spaces` | numeric(4,1) null | |
| `garage` | boolean null | |
| `summary` | text null | max 500 |
| `field_provenance` | jsonb not null | default `{}` |
| `saved_by_user_id` | user id not null | |
| `created_at` | timestamptz not null | |
| `updated_at` | timestamptz not null | |

Unique `(search_id, canonical_url)`. Partial unique index `homes_source_listing_uidx` on `(search_id, source, source_listing_id)` where `source_listing_id is not null`. Index `(search_id, created_at desc)`.

Check constraints enforce the numeric ranges in Saving a home. Application Zod schemas repeat them so the error code is `validation` rather than a raw database error.

### `photos`

`id` uuid pk, `home_id` fk cascade, `storage_key` text not null, `content_type` text not null, `byte_size` integer not null, `position` smallint not null check 0–7, `uploaded_by_user_id` not null, `created_at`. Unique `(home_id, position)`. Ready rows only. `content_type` is always `image/webp`. `byte_size` is the stored WebP length. `uploaded_by_user_id` is copied from the `photo_uploads` row in the completion transaction. It is not rewritten to the completing actor. In-flight uploads are not in this table.

### `photo_uploads`

`id` uuid pk, `home_id` fk cascade, `uploaded_by_user_id` not null, `storage_key` text not null unique, `declared_content_type` text not null, `declared_byte_size` integer not null, `created_at` timestamptz not null, `completed_at` timestamptz null. `storage_key` equals `homes/{home_id}/{id}`. `completed_at` stays null until the completion transaction sets it. Incomplete means `completed_at` is null. The cap and the one-hour delete use that definition. A size or decode rejection deletes the row instead of leaving it incomplete. A `photo_cap` from a lost position race leaves `completed_at` null and inserts no ready row.

### `criteria`

`id` uuid pk, `search_id` fk cascade, `polarity` text, `field` text, `operator` text, `value` jsonb not null, `position` integer not null, `created_by_user_id` not null, `created_at`. Index `(search_id, position)`.

### `votes`

Primary key `(home_id, user_id)`. `vote` text check in `yes`, `maybe`, `no`. `note` text null, max 500. `voter_role` text not null, one of the three roles, set on each `setVote`. `updated_at` not null. `home_id` cascades.

### `household_notes`

`id` uuid pk, `home_id` fk cascade, `author_user_id` not null, `author_role` text not null, `body` text not null max 2000, `created_at`, `updated_at`. `author_role` is written on insert only.

### `comments`

`id` uuid pk, `home_id` fk cascade, `author_user_id` not null, `author_role` text not null, `body` text not null max 2000, `created_at`, `deleted_at` null. `author_role` is written on insert only.

### `offer_intents`

| Column | Type | Notes |
| --- | --- | --- |
| `id` | uuid pk | |
| `home_id` | uuid not null | fk cascade |
| `search_id` | uuid not null | denormalized, fk, must equal the home's search |
| `created_by_user_id` | user id not null | |
| `offer_price_cents` | bigint not null | `> 0` |
| `inspection` | boolean not null | |
| `financing` | boolean not null | |
| `appraisal` | boolean not null | |
| `sale_of_current_home` | boolean not null | |
| `contingency_other` | text null | max 500 |
| `note` | text null | max 2000 |
| `ack_note` | text null | max 2000 |
| `status` | text not null | `draft`, `sent`, `acknowledged`, `withdrawn` |
| `sent_at` | timestamptz null | |
| `acknowledged_at` | timestamptz null | |
| `acknowledged_by_user_id` | user id null | |
| `withdrawn_at` | timestamptz null | |
| `withdrawn_by_user_id` | user id null | |
| `created_at`, `updated_at` | timestamptz not null | |

Partial unique index `offer_intents_one_open_uidx` on `(home_id)` where `status in ('draft', 'sent', 'acknowledged')`.

A database trigger or a single command transaction must reject a row whose `search_id` does not equal the home's `search_id`. The application command copies `search_id` from the loaded home and ignores a client-supplied search id for the insert.

### `offer_intent_events`

`id` uuid pk, `offer_intent_id` fk cascade, `from_status` text null, `to_status` text not null, `action` text not null, `actor_user_id` not null, `created_at`. Append-only. No update command.

### `email_dispatches`

`id` uuid pk, `kind` text not null, `email` text not null, `created_at` timestamptz not null. Magic-link cap only (`kind = magic_link`). A row is inserted only after `Mailer.send` resolves. Invite rate is not stored here. It is a count of `invitations`. Not an outbox. Index `(kind, email, created_at)`. This table is created in PR 2, with the magic-link cap. Invitations are created in PR 3.

```mermaid
erDiagram
  user ||--o{ memberships : has
  searches ||--|{ memberships : includes
  user ||--o| searches : owns
  searches ||--o{ invitations : has
  searches ||--o{ criteria : has
  searches ||--o{ homes : contains
  homes ||--o{ photos : has
  homes ||--o{ photo_uploads : stages
  homes ||--o{ votes : has
  homes ||--o{ household_notes : has
  homes ||--o{ comments : has
  homes ||--o{ offer_intents : has
  offer_intents ||--o{ offer_intent_events : records
  user ||--o{ votes : casts
```

Storage, worst case, one search: 200 homes × 8 photos × 4 MB is about 6.4 GB. Expected use is tens of homes and a few photos, on the order of 100 MB. The caps are the control. Offer text and notes are negligible.

## Alternatives Considered

### Shared spreadsheet or Notion board

A sheet or a Notion database can hold URLs, prices, and a vote column today, with no engineering.

It loses the requirements that caused the project. Notion and a sheet do not have a per-record visibility split where the partner sees a note and the realtor on the same board does not, without a second page people forget to use. Criteria are not scored as pass, fail, and unknown when a cell is blank. An offer request has no state machine and no disclaimer boundary. Notion unfurls pasted URLs by fetching them, which is the opposite of the data rule this product is willing to defend. Mobile editing of a wide sheet is a poor fit for a vote-and-comment loop on a phone.

Use a sheet only if this spec is rejected. Do not build Realti as a sheet export.

### Browser extension that overlays Zillow

An extension could read the tab the buyer is already looking at and skip retyping.

It fails the product and the legal constraint together. The partner and the realtor are not in the buyer's browser. A shared portal cannot be an overlay on one person's session. Reading the listing DOM and storing the extracted copy is copying the portal's pages. Those terms prohibit automated collection and reuse, and the DOM breaks whenever the site ships a redesign. Mobile Safari, where this buyer will actually work, is a weak extension host. The extension would also need a backend for votes and private notes, so it does not avoid the portal. It only adds a prohibited ingestion path.

### Unofficial portal APIs, saved cookies, or a "user-authorized" scraper

Rejected, not deferred. A cookie the user pastes from Zillow is credential harvesting relative to that site's session. A private JSON endpoint the website uses is still their service, and calling it from our server is not a licensed feed. Putting that code behind a feature flag would still ship the capability. It must not be written.

### Recommended: this portal, paste now, licensed adapter later

The household retypes the facts they care about, on the order of a dozen fields for a few dozen homes. That cost is visible and honest. In return the server can enforce the role matrix, the score does not depend on a portal's markup, and the offer intent cannot be confused with a filing. When a realtor later has a RESO Web API credential through their MLS or a provider such as Bridge Interactive, the adapter in Phase 2 fills facts under that contract, with attribution, without fetching portal HTML.

The paste path remains first-class after a feed exists, because the feed will not cover every home and must not be treated as a Zillow mirror.

## Security and Privacy

### Threat model

Members are a buyer, a few partners, and a realtor who were invited. The attacker to design against is a signed-in user who is not a member of a search, a realtor who is a member and should not see household notes, and a later code change that starts downloading listing pages. This is not a design against a compromised database host. Disk encryption is the provider's. Application-level encryption of notes is out of scope. A database backup contains household notes in the clear. That is an accepted v1 risk.

| Threat | Severity | Mitigation |
| --- | --- | --- |
| Server starts fetching listing pages or portal APIs | High | Non-goal. Pure parser. No feed client in v1. No disabled scraper behind a flag. Test that the parser cannot call `fetch`. `lib/listings/` stays free of IO. |
| Terms-of-use and copyright exposure from storing portal content | High if scraped, otherwise Low | v1 stores a URL the user pasted and facts the user typed. Photographs and listing remarks on those sites are not licensed to us by a public URL. The summary field is capped and labeled. Photo helper forbids uploading the portal's photos. Residual risk remains if a user uploads a screenshot anyway. Severity of that residual is Medium. There is no scanner in v1. |
| IDOR across searches | High | `requireMember` on every command. Mismatched `searchId` and `homeId` is `not_found`. Integration tests for a member of search A reading search B. |
| Realtor reads household notes or drafts | High | Key omitted from the DTO. Direct commands return `not_found`. Mailer payloads are built from an allowlist of offer fields. Tests plant a unique note body. |
| Household treats an intent as a filed offer | High | Normative disclaimer on the control. Acknowledge copy says it does not contact the listing agent. No other side effect exists to remove. |
| Invite token theft | Medium | 32 random bytes, stored as sha256, 14-day expiry, single pending token per email, accept requires the same email, revocation. An already-accepted token does not clear `removed_at`. `removeMember` revokes still-pending invitations for that email on that search. |
| Magic-link leak through logs | Medium | `storeToken: "hashed"`. Logs must not include `url` or `token`. 15-minute expiry. |
| Open redirect after login or accept | Medium | `isSafeCallbackUrl` rejects scheme-relative URLs, backslash variants (`/\evil.example`, `/\/evil.example`), and other origins. Redirects go through Next.js `redirect()`, not `window.location`. Accept redirects to `/s/{id}` from the database row. |
| SSRF via photo completion or a future fetcher | High if a client URL is fetched | Completion accepts only `^homes/{homeId}/{uuid}$` for a uuid `preparePhoto` issued. Parser rejects IP literals and `.local`. The only future outbound host is `FEED_BASE_URL`. |
| EXIF GPS in an uploaded photo | Medium | `sharp` re-encode before the kept object is written. The original is deleted. |
| XSS in notes and comments | Medium | React escaping. No `dangerouslySetInnerHTML`. No rendered Markdown in v1. |
| CSRF on mutations | Medium | `SameSite=Lax` session cookie. Server Actions use the framework origin check. The photo token route rejects cross-origin requests. |
| Email enumeration | Low | Sign-in returns `no_access` for an address the allowlist blocks, so whether an address has access is visible (accepted 2026-10-14). A capped or failed send still returns `check_email`. Unknown invite tokens use `invite_revoked`. |
| Removed realtor loses the offer they already saw | Low | Rows remain for the household. Access ends. That is the correct outcome of removal. Events are not rewritten. |
| Privilege escalation to buyer | Medium | Invite role check constraint. One-buyer partial unique index. `requireMember` allowed-role list. Tests that a partner invite call returns `forbidden`. |
| Public indexing of saved listings | Medium | `noindex, nofollow`. No sitemap. No anonymous read. No public bucket listing. Blob keys are UUIDs. A leaked blob URL is a capability URL. Do not put secrets in images. |
| Session replay analytics capturing notes | High if added | No analytics SDK and no session replay in v1. |
| Feed phase shows MLS data without attribution, or stores private remarks | High if that phase ignores this spec | Attribution required. `PrivateRemarks` forbidden. Not built now. |

Listing-site terms: Zillow, Redfin, and Realtor.com publish terms that prohibit scraping, crawling, automated access, and copying their content into another database. Separate from contract, listing photographs and descriptive remarks are copyrighted works. A URL the buyer can open in a browser is not a license for Realti to republish that page. The v1 design does not do that. The severity of violating this is High: contract claims, takedown exposure, and a product that would have to be unwound. The mitigation is the non-goal, the pure parser, and review that rejects a fetcher. This question is closed.

### Data handling

Data retained: email, display name, membership, invitations (hash only), homes the user typed, photos they uploaded, votes, notes, comments, offer intents. Retention is the life of the search. Deleting a home deletes its cascaded rows except when offer history blocks the delete. There is no account-deletion flow in v1 beyond removing a member from a search. A future request to delete a user is an operational SQL task, not a screen.

Emails sent are magic links, invitations, and offer notifications. Comment bodies are not emailed. Household note bodies are not emailed.

HTTPS only in production. `BETTER_AUTH_URL` is the `https` origin.

## Observability

Structured JSON logs from the server: `level`, `msg`, `event`, `userId`, `searchId`, `homeId`, `offerIntentId`, `code`. Do not log tokens, magic-link URLs, cookies, `Authorization` headers, household note bodies, vote notes, comment bodies, or offer notes. Redact a path segment under `/invite/` and any query value that would have been an invite token to `[invite]`, including if it arrived on `callbackUrl`.

Event names:

`search.created`, `invite.created`, `invite.accepted`, `invite.revoked`, `member.removed`, `home.created`, `home.updated`, `home.deleted`, `vote.upserted`, `offer.sent`, `offer.acknowledged`, `offer.withdrawn`, `authz.denied`, `auth.signup_blocked`, `email.failed`.

`auth.signup_blocked` may include the email, because the owner needs to see an allowlist mistake. It must not include a token.

v1 metrics are these log lines in the host log viewer. No Prometheus, no APM product, and no session-replay vendor. Alerting is the host's 5xx notification to the owner. `email.failed` is not a page. The offer row is already saved. `authz.denied` is expected when tests or a curious member hit a boundary and is not an alert.

Offer forensics are the `offer_intent_events` rows, not the logs. Logs carry ids and the new status only.

## Rollout Plan

No feature-flag service. Code that must not run is not in the tree.

1. PR 1 merges the spec to `main`. No product code.
2. Later PRs merge in order, each from `.worktrees/<branch>` created with `git worktree add .worktrees/<branch> -b <branch>`.
3. First deploy uses `SIGNUP_ALLOWLIST` set to the buyer's email. The buyer signs in, creates the search, and invites the partner and the realtor. Their first sign-in works even though they are not on the allowlist, because `sendMagicLink` allows a pending invitation before the user exists. After they accept, a later sign-in (sign-out, a new device, or session expiry) still sends a magic link, because the address has a `user` row or an active membership. The allowlist does not apply to that later sign-in. A stranger with no `user` row, no active membership, and no pending invitation does not receive a link. Leaving the allowlist unset opens sign-up to anyone, which is acceptable only for local development. Anyone who can sign up still cannot read a search they were not invited to.
4. The household pastes the homes they were already comparing. There is no import.
5. Rollback of a bad deploy is a Vercel rollback to the previous deployment. Migrations in this plan only add tables and nullable constraints. Do not ship a migration that drops a column in the same release that stops writing it, once the household has data.

Feed work is a new spec, not a flag in this one.

Backup: enable Neon point-in-time recovery. That is the restore path. Photos live in the blob store and can be re-uploaded. Offer rows must come back with the database. RPO is the provider's PITR window, which is minutes when PITR is on, and the accepted bound is 24 hours. RTO is best effort for one household. Do not design a second region.

## Open Questions

The three forks the brief allowed are decided in Key Decisions: hosted row-isolated app with one owned search, realtor inside that search, stack locked. The legality of listing data is also decided. Scraping is a non-goal.

One operational choice is not a product decision and does not block implementation:

- Which production hostname to put in `BETTER_AUTH_URL`, and which Vercel, Neon, and Resend accounts the owner will use. `.env.example` is the interface. Behavior does not depend on the hostname.

No other behavior is left open.

## References

- `AGENTS.md` and `CLAUDE.md` in this repo. Specs live in `docs/specs/`. Product code waits for an approved spec. Worktrees live under `.worktrees/`.
- RESO Web API, Property resource. Field names used for the later adapter include `ListPrice`, `BedroomsTotal`, `BathroomsTotalInteger`, `LivingArea`, `LotSizeSquareFeet`, `AssociationFee`, `AssociationFeeFrequency`, `TaxAnnualAmount`, `YearBuilt`, `DaysOnMarket`, `StandardStatus`, `PropertyType`, `PublicRemarks`, `PrivateRemarks`, `ListingKey`, `Media`, `ListOfficeName`, `ListAgentFullName`, `ModificationTimestamp`.
- Bridge Interactive as an example of a licensed RESO Web API provider a brokerage can provision. Not a v1 dependency, and not a Zillow.com integration.
- Better Auth docs: Drizzle adapter, magic-link plugin (`sendMagicLink`, `expiresIn`, `storeToken`), session `expiresIn` and `updateAge`.
- Next.js 16 App Router, Server Actions, and route handlers.

## PR Plan

Each behavior PR starts with a commit that adds a failing test, then commits that make the test pass. The test file's `describe` block is `docs/specs/shared-search.md`. Branches are cut from `main` after PR 1 has merged, in a worktree at `.worktrees/<branch>`. Do not implement product code on the main checkout.

### PR 1 — docs: add shared home search spec

- **Branch:** `chore/shared-search-spec`
- **Files:** `docs/specs/shared-search.md` only. The file is this document.
- **Depends on:** none.
- **Description:** Land the approved spec. No package, no runtime, no test runner. Review is for behavior the later PRs must not reinterpret: the parser non-goals, the evaluation vectors, the role matrix, and the offer state machine.

### PR 2 — feat: add auth, search ownership, and app shell

- **Branch:** `feature/auth-shell`
- **Files:** `package.json`, lockfile, `tsconfig`, Next.js config including the security headers in `next.config`, Tailwind config, `middleware.ts`, `drizzle/` identity, `email_dispatches`, `searches`, and `memberships` migrations, `lib/auth.ts` (exports `sessionCookieName`), `lib/authz.ts`, `lib/copy.ts`, `lib/db/*`, `lib/email/mailer.ts`, `lib/email/resend-mailer.ts`, `lib/email/memory-mailer.ts`, `app/layout.tsx`, `app/page.tsx`, `app/login/page.tsx`, `app/s/[searchId]/layout.tsx`, `app/s/[searchId]/page.tsx`, `app/api/auth/[...all]/route.ts`, `.env.example`, `.github/workflows/test.yml`, `tests/searches/create-search.test.ts`, `tests/auth/callback-url.test.ts`, `tests/auth/magic-link-cap.test.ts`.
- **Depends on:** PR 1.
- **Test first:** `tests/searches/create-search.test.ts` renders the list route for a signed-in buyer with zero homes and asserts the empty-list sentence is in that render, not only that `lib/copy.ts` equals itself. It also covers create plus the buyer membership, trim, whitespace-only `validation`, `owner_already_has_search`, and `unauthenticated` from `requireMember`. `tests/auth/callback-url.test.ts` accepts `/s/<id>/homes/<homeId>`, rejects `//evil.example`, `/\evil.example`, `/\/evil.example`, and `https://evil.example/s`, and asserts a magic link requested with that home path stores the relative path and no external origin. `tests/auth/magic-link-cap.test.ts` asserts the sixth send in an hour is suppressed, a suppressed allowlist send inserts no `email_dispatches` row and returns `no_access`, and a capped send still returns `check_email`.
- **Description:** App boots. Magic-link auth works against Resend in production and `MemoryMailer` in tests. A non-empty allowlist blocks addresses that are not on it. The pending-invite, existing-user, and active-membership exceptions are not implemented yet, because `invitations` does not exist and this PR has no accepted partner. The finished rule is in Auth and invites. Signed-out `/` redirects to `/login`. Signed-out `/s/*` redirects to login with a safe `callbackUrl`. A signed-in user who owns no search sees the create-search form. The homes list route renders the empty state. CI runs Vitest, typecheck, and lint on PGlite. No invites, homes, or criteria yet.

### PR 3 — feat: invite members by email with roles

- **Branch:** `feature/invites`
- **Files:** `invitations` migration, `removed_at` on memberships if not already added, `lib` invite commands, `app/page.tsx`, `app/invite/[token]/page.tsx`, `app/s/[searchId]/members/page.tsx`, `tests/authz/invites.test.ts`, `tests/authz/switcher.test.ts`.
- **Depends on:** PR 2.
- **Test first:** `tests/authz/invites.test.ts`. Covers token stored as sha256, unauthenticated render of the invited email without a login redirect, email mismatch then sign-out then accept, expiry, revoked and unknown tokens, partner `forbidden` on invite, role cap, invite rate counted from `invitations` including revoked rows, `already_member` not consuming that cap, `MemoryMailer` throwing after commit so the row remains and the result carries `invitationId` with `emailDelivered: false`, a retry revoking that token, cross-search `not_found`, removal, re-invite, a pending invite letting an address not on `SIGNUP_ALLOWLIST` receive a magic link before the user exists, an accepted partner who is not on `SIGNUP_ALLOWLIST` receiving a magic link after sign-out, a stranger with no `user` row, no active membership, and no pending invitation not receiving one, and, after removal, the original token not restoring access while a new invite does. `tests/authz/switcher.test.ts` signs in a user whose only membership is `realtor` on one search and who owns no search. `/` does not redirect. It shows the create-search form and one membership row linking to `/s/<that search id>`, with role Realtor, home count 0, and Waiting on realtor 0. A removed membership is not listed.
- **Description:** Buyer invites a partner and a realtor. The invite page renders without a session. Accept uses a magic link back to the invite path. Members page supports display name, rename, revoke, remove, and sign out. Pending invites stay visible when the first email fails. Non-members get the same not-found result as a missing search. An accepted member who is not on `SIGNUP_ALLOWLIST` still receives a magic link after sign-out. A stranger does not. After removal, the original token does not restore access. A new invite does, and `removeMember` revokes still-pending invitations for that email on that search. The switcher row is the same component for a non-owner and for an owner who also belongs elsewhere. Home count and the sent-intent count are queries, not literals in the template. In this PR both queries return 0 because those tables are empty or not yet migrated; PR 4 and PR 7 must change the counts when rows exist, and their tests must fail if the zeros stay hardcoded.

### PR 4 — feat: save a home from a pasted listing URL

- **Branch:** `feature/save-home`
- **Files:** `homes`, `photos`, and `photo_uploads` migrations (`hoa_monthly_cents` is `bigint`), `lib/listings/parse-url.ts`, `lib/homes/commands.ts`, `lib/homes/dto.ts` money mapping, `lib/photos/blob-store.ts`, `lib/photos/complete.ts`, add, edit, and detail pages, photo token route, `tests/listings/parse-url.test.ts`, `tests/homes/save-home.test.ts`.
- **Depends on:** PR 3.
- **Test first:** `tests/listings/parse-url.test.ts` with every fixture in the URL parsing section, including the non-default port and port 443, the `fetch` tripwire, and the source-text assertion. Then `tests/homes/save-home.test.ts` for null facts staying null, provenance `user`, duplicate zpid not overwriting facts, both unique-index races returning `duplicate_home`, URL fields rejected on update, a realtor and a partner allowed to save, a realtor `forbidden` to update, `home_cap`, `canDelete`, partner delete of someone else's photo as `forbidden`, and the in-memory blob port. No test calls Vercel Blob. The photo cases also assert: the kept object is WebP (`content_type` `image/webp` and `byte_size` equal to those bytes); the second ready photo gets position 1 and does not replace the cover while position 0 exists; after position 0 is deleted, the next completion receives position 0 and becomes the cover; delete does not renumber the survivor. When the buyer completes a partner's upload, `photos.uploaded_by_user_id` is the partner and `photo_uploads.completed_at` is set. An oversize WebP returns `photo_too_large`, deletes the upload row and the blob, and inserts no ready row. A non-owner switcher row for that search shows home count 1 after the save.
- **Description:** Paste path and manual facts are usable on a phone-width form. The pasted URL is immutable after insert. Photos upload through `BlobStore`, are re-encoded to WebP, and strip metadata. Position is the smallest free integer in 0–7. The completion transaction copies `photo_uploads.uploaded_by_user_id` onto the photo and sets `completed_at`. In-flight uploads are rows whose `completed_at` is null. They count toward the cap and expire on the next `preparePhoto` after one hour. A size or decode rejection deletes that row. A lost position race that returns `photo_cap` leaves it incomplete. No code path requests the listing host. Detail page shows facts and "Open listing" but not yet votes, notes, or criteria. The switcher home count reads the `homes` table.

### PR 5 — feat: score homes against must-haves and must-nots

- **Branch:** `feature/criteria`
- **Files:** `criteria` migration, `lib/criteria/fields.ts`, `evaluate.ts`, `format.ts`, criteria page, list filters and match text on cards, `tests/criteria/evaluate.test.ts`, `tests/criteria/list-filters.test.ts`.
- **Depends on:** PR 4.
- **Test first:** `tests/criteria/evaluate.test.ts` with vectors 1–29, both `formatCriterion` tables, and the PGlite round-trip that a stored `price_cents` of `90000000` evaluates as `pass` for vector 1 as a number, plus `hoa_monthly_cents` of `10000000000` mapping to that number. `tests/criteria/list-filters.test.ts` with the filter vectors. Partner and realtor creating a criterion returns `forbidden`. The criteria page test counts pass, fail, and unknown per criterion and does not render an unevaluated count on a criterion row.
- **Description:** Buyer edits criteria. The list summary uses position order. The list shows pass, fail, unknown, and unevaluated, and the filters AND together. Scores are computed on read.

### PR 6 — feat: add votes, household notes, and per-home threads

- **Branch:** `feature/collaborate`
- **Files:** `votes` (including `voter_role`), `household_notes` (including `author_role`), and `comments` (including `author_role`) migrations, DTO builder, detail UI for tally, sticky vote bar, household notes, and thread, Playwright config, `tests/ui/session.ts`, `tests/visibility/home-detail.test.ts`, `tests/ui/mobile-detail.spec.ts`, and an update to `.github/workflows/test.yml` that installs Playwright's browser and runs the spec.
- **Depends on:** PR 5.
- **Test first:** `tests/visibility/home-detail.test.ts`. Plants a household note and a vote note. Asserts buyer and partner receive the household note, realtor JSON omits the key and the body, a partner editing another author's note is `forbidden`, a realtor edit is `not_found`, realtor does receive the vote note, tally text for 0, 1, and more than one unvoted member, a removed member's vote still counts, `formerMember` on votes, comments, and notes, and a re-invite does not change a snapshotted `author_role`. A non-member is `not_found`.
- **Playwright:** `tests/ui/session.ts` inserts Better Auth `user` and `session` rows for a buyer, a partner, and a realtor, one search, and one home. It sets the cookie named by `sessionCookieName` to the session `token`. The spec drives the real detail route with that cookie. No Resend, no network. At 390×844 it checks three vote buttons at least 44px tall, the note field, `Clear vote` after a vote is set and its absence after clear, and a comment box.
- **Description:** The shared decision loop works on a phone. Role visibility is enforced in the DTO, not only by hiding a React node.

### PR 7 — feat: ask the realtor to write an offer

- **Branch:** `feature/offer-intent`
- **Files:** `offer_intents` and `offer_intent_events` migrations, `lib/offers/transition.ts`, offer form, Offers page, search-switcher badge, offer mail text, `tests/offers/transition.test.ts`, `tests/offers/visibility.test.ts`, extension of the Playwright spec using `tests/ui/session.ts`.
- **Depends on:** PR 6.
- **Test first:** `tests/offers/transition.test.ts` for every success edge and the extra triples named in the offer precedence, including the two concurrent sends and the two concurrent acknowledges. `tests/offers/visibility.test.ts` for realtor `not_found` on a draft, partner able to read a draft but not send it, `can` flags, and `MemoryMailer` output that uses city and state when `address_line` is null, contains the price, and does not contain a planted household-note body. The non-owner switcher row shows Waiting on realtor 1 after one intent is `sent`, and 0 when that intent is no longer `sent`. Playwright reuses the session helper and asserts the disclaimer string on the draft view and a "Send to realtor" button.
- **Description:** Buyer sends an intent, realtor acknowledges it, buyer can withdraw and send a revised intent as a new row. Email failure does not roll back the row. The disclaimer stays visible after send. Delete home is rejected when non-draft history exists. No PDF, no e-sign, no listing-agent delivery.

After PR 7, v1 behavior in this spec is complete. A feed adapter is not a follow-up PR on this plan. It needs its own spec.
