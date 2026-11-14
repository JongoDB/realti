# Search management

| | |
| --- | --- |
| **Status** | Proposed; docs only. Product code follows approval. |
| **Spec path** | `docs/specs/search-management.md` |
| **Tracking** | [RLT-133](https://linear.app/jongodb/issue/RLT-133) (this spec), P1 SEARCHES. Outcomes [RLT-134](https://linear.app/jongodb/issue/RLT-134), [RLT-135](https://linear.app/jongodb/issue/RLT-135), [RLT-136](https://linear.app/jongodb/issue/RLT-136). |
| **Depends on** | [Vision](product-vision.md) Principles 1, 3, 5 and 12; [shared search](shared-search.md); [home list](home-list.md); [family role](family-role.md); [CORE](deal-model.md); [UI overhaul](ui-overhaul.md); [data rights](data-rights.md) (RLT-71); [private beta](private-beta.md) (RLT-126). |
| **Supersedes** | Shared search decision 1's one owned search and its "Multi-search portfolios" non-goal. UI facelift's press-and-hold panel (`popover="auto"`, not an ARIA menu). |
| **Amends** | Shared search decision 2, the Search switcher row under Screens, the role table's "Create a search, if they own none" row, invite rule 14 and the `owner_already_has_search` code. Data rights' account-deletion copy (see [Account deletion](#account-deletion)). Private beta's household grant, onboarding create race and household measure (see [Beta gate](#beta-gate)). State rules' private-use scope (see [Other code](#other-code-that-assumed-one-owned-search)). |

## Problem

A person owns at most one search. `createSearch` refuses a second with `owner_already_has_search`, and the unique constraint `searches_owner_user_id_unique` backs it. A household looking in two places has to pick one.

Homes leave a search one at a time, each through its own menu and dialog.

Shared search and UI facelift describe press and hold, and right-click, on a home card. The code has only a small More button, hidden on desktop until hover. Search cards on `/` have no actions at all.

## What the owner asked for (2026-11-14)

- Have several searches instead of one per person. Invite people to each, and create and remove searches at will.
- Select several homes and remove them from a search together.
- Press and hold a tile, such as a search, a home or another item, to get its create, edit and delete actions.

## Settled in review

Claude settled these in review on 2026-11-14, under the owner's standing instruction to work autonomously. The owner can reverse any of them.

- Removing a search you own uses RLT-71's Delete search (`docs/specs/data-rights.md` → "Search and account deletion"), with its confirmation, fresh-session rule and seven-day undo. There is no second way to erase a search. A member who doesn't own the search gets Leave search instead.
- Removing several homes keeps today's Remove home rules: buyer and partner only. A home with offer history is kept, and the result says so.
- Press and hold is never the only way to reach an action. Right-click, and a visible More button reachable by keyboard and screen readers, open the same menu. A menu shows only what the viewer's role allows; the server still authorizes every action.

## Decisions

| Decision | Reason |
| --- | --- |
| A person may own up to **5** searches. Every owned search counts until it is erased, including one scheduled for deletion. | An abuse limit, set above a household looking in a few places. It stays low enough that one account can't hold a client book as owner (Principle 1: professionals join households). Counting scheduled deletions keeps RLT-71's undo unconditional. |
| The cap is not a price. No plan or tier raises it. | Buyers use realti free (Principle 5). |
| `createSearch` takes a per-person transaction lock, then counts. | Without the unique constraint, two concurrent creates could both pass the cap. |
| Create search asks only for the name. | The Plan asks its own questions, and onboarding handles invitations. |
| Every entry point posts to one command, `createSearch`. | The beta gate, ROOM's live check and the cap run in one place. |
| New search is a page, `/searches/new`. | It links from the switcher on any screen, needs no nested dialog, and `/`'s redirect can't hide it. |
| `/` redirects only a person whose one active membership is a search they own. | Keeps decision 1's guarantee that someone who owns nothing sees Create search. |
| Owned searches list first, newest first, then shared ones, newest join first. | People open their own household most. Join time is the only stored order for shared ones. |
| The header switcher becomes a menu of the person's searches, plus New search. | Switch and create from any search screen without a trip to `/`. |
| Add a per-inviter invite rate: 20 per rolling 24 hours across all searches. | Keeps a person's daily invite mail where it is today, inside the shared mail allowance. |
| Leave search ends the membership exactly as Remove member does. | One removal path keeps CORE's Deal revocation trigger and the attribution rules. |
| Leave sends no mail and adds no column. | Removal works the same way today. People shows the change. |
| The menu reaches Delete search by linking to Search settings. | RLT-71's flow alone owns the confirmation, the fresh session and the undo. |
| RULES private use applies to the admin's earliest owned search only. | Keeps state rules' single-search scope now that the admin can own more. |
| Removing several homes is one Server Action and one transaction, up to 200 homes. | Next.js runs actions one at a time per client. 200 is the home cap, so Select all always fits. An unexpected failure removes nothing. |
| `deleteHome` becomes `deleteHomes` with one id. | Single and batch removal share one lock order and one photo-cleanup path. |
| Select all selects what the list shows. A filter change drops homes it hides. | Nobody removes a home they can't see. |
| On a home card, press and hold opens the menu, and Select in that menu enters select mode. | The owner asked for actions on hold. One gesture means one thing. |
| Every tile menu is the Radix `DropdownMenu` already in the repo, anchored to the tile's More button however it opens. | The items are written once. Radix supplies the menu roles, keys and focus return. |
| A hold fires at 500 ms if the pointer stays within 10 px. | UI facelift's half second and tolerance, close to Android's long-press timing. |
| The More button is always visible. | The settled rule asks for a visible button. Hover-only hides it from touch laptops and from people who don't hover. |
| Tile actions come from pure functions in `lib/tile-actions.ts`. | The native apps reuse the same actions. |
| The schema change drops the unique constraint and adds a plain index. | It is a constraint drop plus an additive index, and older code keeps working. |

Out of scope: transferring ownership, moving homes between searches, bulk actions other than remove, and select mode outside the homes list.

## Several owned searches (RLT-134)

### Create search

- **Who.** Any signed-in person whom RLT-126's gate admits and who owns fewer than 5 searches. Until RLT-126 ships, that means any signed-in person, as today. A role elsewhere doesn't matter.
- **What it asks.** Search name, trimmed, 1 to 80 characters (shared search rule 15). Nothing else.
- **Command.** `createSearch(actorUserId, name)` checks in this order: `unauthenticated`, `validation`, then RLT-126's gate and ROOM's live check while ROOM enables it. Then, in one transaction:
  1. `select pg_advisory_xact_lock(hashtextextended('realti:own-search:' || $actor, 0))`.
  2. Count `searches` rows where `owner_user_id = $actor`. At 5 or more, return `search_cap`.
  3. Insert the search and the buyer membership, and call `ensurePlan`, as today.

  On success it redirects to `/s/<newSearchId>`.
- **Codes.** Remove `owner_already_has_search` and the 23505 catch. Add `search_cap`. A unique violation is now a bug and surfaces as a 500.
- **Double submit.** The submit button stays disabled while pending, as `Button pending` does today. There is no idempotency key. Next.js dispatches one action at a time per client, and a second tab is a real second request.
- **Where.** On `/` (see below), at `/searches/new`, and as New search in the header switcher.
- **`/searches/new`.** With no session it redirects to `/login?callbackUrl=/searches/new`. Title `New search`, then today's one-field form (`switcherCopy.create`), then a `Cancel` link to `/`. At the cap, the page shows the cap sentence and no form. A person RLT-126's gate denies sees its denial there instead.
- **Cap sentence** (`search_cap`): `You own 5 searches, the most one person can own.` Where Delete search is on, add `A deleted search counts until it's erased, 7 days after you delete it.`

### `/`

The rules, in order:

1. No session: redirect to `/login`, as today.
2. Exactly one active membership, and the person owns that search: redirect to it.
3. Everyone else sees the list.

The list:

- Owned searches come first, newest search first (`searches.created_at`). Searches where the person is partner, family or realtor follow, newest join first (`memberships.created_at`). Ties go by search id.
- The headings `Searches you own` and `Shared with you` show only when both groups have cards.
- Cards keep today's fields: shared search's membership row, UI overhaul's switcher card, and family's rule of no sent count. A shared card adds `Shared by {buyer}`, named by `personName`.
- **Owns none:** today's create form above the list, unchanged.
- **Owns 1 to 4:** a `New search` button beside the page title, linking to `/searches/new`.
- **Owns 5:** the cap sentence in that place, and no button.
- `/?left=1` shows `You left the search.` once, as a status line.
- A search that RLT-71 has scheduled for deletion keeps its card. RLT-71 owns what that card shows.

`findOwnedSearch` goes away. A new `listSearchSwitcher(userId)` in `lib/searches/` returns each active membership with its search id, name, role and `owned` (role `buyer`), sorted as above, plus `ownedCount`. One exported predicate, `redirectsHome(rows)`, implements rule 2. `/`, the search layout and the homes list page use both, so `/` and the switcher can't disagree.

### Header switcher

- The search-name control becomes a menu button. That is the desktop nav's switcher, and the homes list header's switcher on phone. Its accessible name stays `frameCopy.switchSearch(name)`.
- Its items: the person's searches in `/`'s order, under the two headings when both groups exist. The current search is the checked radio item. Then `New search` (or the cap sentence as plain text), then `All searches`.
- `All searches` is left out when `redirectsHome` is true, because `/` would send the person straight back. The account menu's All searches uses the same predicate.
- The switcher shows on every search screen, including for a one-search owner, who needs New search.

### Invites

- Each search keeps its own members, invites, role caps (6 partners, 12 family, 2 realtors) and per-search invite rate. `inviteMember`, `acceptInvite`, the invite page and the invite mail read only the search, never ownership. A second owned search needs no change there.
- **New:** a person can create at most 20 invitations per rolling 24 hours across all their searches, counted from `invitations.invited_by_user_id` and `created_at`. `inviteMember` checks it right after the per-search rate. Over it, the result is `invite_rate`.
- The invite mail already names the search in its subject and body (`lib/invites.ts`). The invite page shows the search name and who invited them (shared search rule 8, UI overhaul). Both stay as they are.
- NOTIFY keys on search and user, so it needs no change. The realtor flow is unchanged: agents join by invite, and they may create their own searches within the cap.

### Leave search

- **Who.** An active partner, family or realtor member. The buyer gets `forbidden`, because the owner removes a search with Delete search. A stranger or a removed member gets `not_found`.
- **Where.** A `Leave this search` section on Search settings for non-owners (RLT-134a), and the search card's menu (RLT-136).
- **Confirmation.** Title `Leave {search name}?`. Body `You'll lose access to this search now. Your votes, comments and the homes you added stay. {buyer} can invite you again.` Confirm `Leave search`, destructive.
- **Command.** `leaveSearch(actorUserId, searchId)` in `lib/members.ts` runs the same transaction as `removeMember`, with the actor as the target. Share that body; don't copy it. It sets `removed_at`, revokes the leaver's still-pending invitations on that search, and clears their unfinished Step assignments. CORE's `memberships_deal_access_revoke` trigger revokes their Deal Participants. Load the Plan by search id, not through the leaver's access, which has already ended inside that transaction. Then redirect to `/?left=1`.
- **What they lose,** on the next request: everything that search gave them. That is its homes, votes and comments; household notes and draft offers for a partner; offer requests for a partner or realtor; the Plan; and every Deal for an agent. A new invite restores search access only. CORE never restores Deal participation.
- **What stays,** as for a removed member (shared search rule 13): their votes, comments, household notes and offer events, and the homes they added, shown `Added by {name}, former member`.
- **What the owner sees.** People no longer lists them. No mail, no notice.
- During RLT-71's grace period, Leave still works, and undo doesn't reverse it (data rights: undo never reverses an independent removal).
- Deal-only professionals have no membership, so they have no Leave here. ROOM owns their exit.

### Delete search

- Only RLT-71's Delete search erases a search, and Search settings holds it. The search card's `Delete search` item links to `/s/{id}/settings#delete-search`, and RLT-71 gives its section that id. That section owns the typed name, the 24-hour session rule and the undo. The menu opens no dialog of its own.
- The menu shows Delete search only where Search settings does, through one predicate that RLT-71 exports. If RLT-136 merges first, it leaves the item out and RLT-71's PR adds it. If RLT-71 merges first, RLT-136 includes it.

### Account deletion

This amends `docs/specs/data-rights.md` → "Search and account deletion", in this one place:

- The account copy's first sentence becomes: **Deleting your account also deletes every search you own and its household data.** The rest of that copy stays.
- "Show the owned search and affected scopes before confirmation" becomes "List every owned search by name, with the affected scopes, before confirmation." Each owned search gets its own search deletion request and deadline. "Erase the owned search before the user" means every owned search.

The rest of RLT-71 stands.

### Beta gate

- RLT-126's gate admits an account, not a count. Every Create search, the second or the fifth as much as the first, checks the same entitlement inside `createSearch`. A redeemed grant isn't used up by a search, and deleting a search doesn't need a new grant. The cap is the only count.
- This amends private beta's "permit one owned search" to "permit Create search, up to the cap in `search-management.md`."
- Onboarding (RLT-85) loses its constraint-based race rule. It locks its `beta_onboarding` row and returns the search recorded there.
- Success measures (RLT-89): each search and its Plan stays one household.

### Other code that assumed one owned search

| Place | Today | Change |
| --- | --- | --- |
| `searches.owner_user_id` | Unique constraint | Dropped. A plain index replaces it (see [Schema](#schema)). |
| `createSearch` | Refuses a second search; catches 23505 | Cap and lock as above |
| `findOwnedSearch` in `app/page.tsx`, `app/s/[searchId]/layout.tsx` and `page.tsx` | Reads the first owned row | Replaced by `listSearchSwitcher` and `redirectsHome` |
| `allSearches` and `switcher` flags | "Owns a search and has no other membership" | `redirectsHome` |
| `privateUseForSearch` (`lib/plans/generation.ts`) | Any search the admin owns | Only the admin's earliest owned search (oldest `created_at`, then id). Amends `state-rules.md`'s "single existing search … using the current one-owned-search-per-user constraint". |
| `lib/errors.ts` | `owner_already_has_search` | `search_cap` |
| `tests/searches/create-search.test.ts`, `switcher-screen.test.ts` | Assert one owner | Updated in RLT-134b |
| RLT-71, RLT-126, RLT-85, RLT-89 (none built yet) | "That search", "one owned search" | As amended above |
| The per-member listing read limit (Vision → Listing data; not built) | — | Keyed by user, not by search, so more searches add no reads |
| Invites, acceptance, NOTIFY, the realtor flow | Per search | No change |

## Several homes at once (RLT-135)

### Select mode

- **Buyer and partner only.** Family and realtor see no Select control, and the server refuses them.
- **Entering.** A `Select` button in the list toolbar beside Sort and Filters, shown while the list shows at least one home. Or `Select` in a home card's menu, which enters select mode with that home already selected. On touch, press and hold opens that menu (RLT-136), so the path is hold, then Select. This replaces RLT-135's criterion "pressing and holding a home tile enters select mode".
- **Each card** becomes one checkbox named `Select {street}`, with the whole card as its target and a 44 px box where the More button sits. The card's link, vote buttons, photo strip and More button are inert. A selected card gets the brand outline and a check.
- **The select bar** replaces the toolbar. It holds `{n} selected` (a polite status), `Select all {N}`, `Remove {n}` and `Cancel`. N is the number of homes shown. When every shown home is selected, `Select all` reads `Clear selection`. `Remove` is destructive and disabled at 0. On phone the bar replaces the tab bar; on desktop it sticks to the bottom of the list column as a floating surface.
- **Leaving.** Cancel, Escape when no menu or dialog is open, a successful removal, or leaving the page.
- Search text, the pile chips and the filters still work in select mode. A change drops selected homes the list no longer shows.

### Confirmation

The existing `ConfirmDialog`:

- Title `Remove {n} homes?`, or `Remove 1 home?`.
- Body `Votes, notes, and comments on them are deleted.` When the list knows that k of the selected homes have an offer request, add `{k} of them {has|have} an offer request and will stay.`
- Confirm `Remove {n} homes`, and `Cancel`, which returns focus to the bar's Remove button.

### Result

A toast. Each sentence appears only when its count is above 0, in this order:

1. `Removed {r} homes.` (`Removed 1 home.`), or `No homes were removed.` when r is 0.
2. `{k} homes stay. A request was already sent.` (`1 home stays.`)
3. `{m} were already removed.` (`1 was already removed.`)

Select mode ends. The list re-renders from the action's own response, and focus moves to the list heading. On an unexpected failure the toast says `Couldn't remove these homes. Nothing was removed.`, and select mode keeps its selection.

### Server contract

- `deleteHomes(actorUserId, searchId, homeIds)` in `lib/homes/commands.ts` returns `{ ok: true, removed, kept, missing }`, each a list of home ids. Its errors: `unauthenticated`; `not_found` for a non-member; `forbidden` for family and realtor; `validation` for an empty list, any malformed id, or more than 200 unique ids. Duplicate ids collapse.
- **One transaction.**
  1. Select the requested homes in this search.
  2. Lock their offer intents `FOR UPDATE`, in id order. This is the order `deleteHome` uses today.
  3. Lock the homes `FOR UPDATE`, in id order.
  4. A home with a sent, acknowledged or withdrawn intent is `kept`. Delete the rest.
  5. Ids that weren't found, or were gone by the time they were locked, are `missing`. Another search's id looks the same as a removed one.

  After commit, delete each removed home's photo and upload blobs with `deleteHome`'s existing loop. A blob failure is logged and never brings a home back. Log one `home.deleted` event per removed home.
- `deleteHome` becomes a wrapper over `deleteHomes([homeId])`. Removed maps to ok, kept to `offer_history_exists`, and missing to `not_found`. The wrapper keeps its own `not_found` for a malformed id. Existing callers and tests keep working.
- `removeHomesAction(searchId, homeIds)` is a single Server Action. It validates the ids, calls `deleteHomes`, calls `revalidatePath('/s/{id}')` so the same response carries the new list, and returns the counts. One call per home would run in series, because Next.js dispatches actions one at a time per client. At 200 ids the request body is about 7 KB, far under the 1 MB action limit.

### Concurrency

- Another member removed the home first: it is `missing`.
- Someone edits its facts at the same moment: `updateHome` locks the home row, and whichever commits first wins. An edit after removal gets `not_found`, as today.
- The buyer sends a request at the same moment: the intent lock orders them. If the send commits first, the home is `kept`. If the removal commits first, the send gets `not_found`.
- A home added meanwhile isn't selected, so it isn't touched.
- Two overlapping batches take their locks in the same order, so one waits for the other.

## Tile menus (RLT-136)

### Tiles in the app today

| Tile | Screen | Menu in this project | Reason |
| --- | --- | --- | --- |
| Search card | `/` | Yes, new | One of the owner's examples. |
| Home card | Homes list | Yes. The existing More menu gains hold, right-click, Edit facts and Select. | One of the owner's examples. |
| Member row, pending-invite row | People | Yes. The existing More menus gain hold and right-click, with no new actions. | They already carry delete actions. |
| Offer card | Offers | No | Its only action is Open home. Offer actions belong to the home's request screens. |
| Comment, household note | Home page | No | Press and hold on text selects text. They keep their More button. |
| Photo | Photo viewer | No | The viewer swipes, and holding an image is the platform's own save action. Delete photo stays in the viewer. |
| Passkey and device rows | Account | No | Account settings, not tiles. They keep their More button. |
| Home page hero | Home page | No | Not a tile. It keeps its More menu. |
| Brief rules | Brief | No | Steppers and checkboxes in sheets, with no per-rule actions. |
| Plan Steps, documents | — | No | No such tile ships today. When PLAN or DOCS adds one, it uses `TileMenu`. |

### Actions by role

**Search card on `/`**

| Action | Who | Goes to |
| --- | --- | --- |
| Open | Everyone | `/s/{id}` |
| Rename | Buyer | `/s/{id}/settings` |
| Invite people | Buyer | `/s/{id}/members?invite=partner`, the invite sheet |
| Leave search | Partner, family, realtor | The Leave confirmation, then `leaveSearch` |
| Delete search | Buyer, where RLT-71 is on | `/s/{id}/settings#delete-search` |

**Home card**

| Action | Who | Goes to |
| --- | --- | --- |
| Open home | Everyone | The home page |
| Open on {site} | Everyone | The listing, in a new tab |
| Copy address | Everyone, when an address is stored | The clipboard, then the existing Copied toast |
| Edit facts | Buyer, partner | `/s/{id}/homes/{homeId}/edit` |
| Select | Buyer, partner | Select mode, with this home selected |
| Remove home | Buyer, partner, unless a sent, acknowledged or withdrawn request exists | The existing confirmation, then `deleteHomeAction` |

**People rows** keep today's items. The buyer gets Remove from search on a member row, and Resend and Revoke on a pending invite. Others get no menu, and hold and right-click do nothing.

Create actions sit on the screen rather than in each tile: New search on `/` and in the switcher, and Add home on the list. A search's menu holds the create action that belongs to it, Invite people.

Item order: open actions, then edit, then select. Destructive actions come last, after a separator. Each destructive item opens the confirmation its screen already uses. The role filter is only a hint: each command still authorizes on the server.

### Opening the menu

- **More button.** Always visible, at the tile's top right, with a 44 px target. Accessible names: `More actions for {street}` on a home (today's copy), `More actions for {search name}` on a search, and People's existing `More for {name}`.
- **Right-click.** A `contextmenu` event on the tile prevents the browser's menu and opens this one. The keyboard's Menu key and Shift+F10 fire the same event. Android fires it on a long press too, and opening an already open menu does nothing.
- **Press and hold.** It starts on a `pointerdown` from a primary touch or pen pointer, anywhere on the tile except a button, an input or the More button. It fires after 500 ms if the pointer stays within 10 px of where it started. It cancels on:
  - a move of more than 10 px;
  - a release before 500 ms, which is an ordinary tap;
  - `pointercancel`;
  - any scroll of the page or the list;
  - a second pointer;
  - the tile unmounting.

  When it fires, it calls `haptics.hold()`, opens the menu, and swallows the click that follows the release, so the tile's link doesn't open.
- The release that ends a hold never picks an item. The menu ignores pointer-up until a new pointer-down inside it.
- On touch screens, tiles set `-webkit-touch-callout: none` and `user-select: none`, so iOS shows no link preview and selects no text. Copy address covers what selecting the address was for.
- In select mode, home cards turn off hold, right-click and More.
- **Focus.** Closing returns focus to the More button. If the keyboard opened the menu, focus returns to the element in the tile that had it. A dialog opened from the menu returns focus to the More button when it closes on the same page. Escape closes the menu.
- Under reduced motion, the menu opens without its animation.

### Primitive and native

- The menu is Radix `DropdownMenu`, through `components/ui/dropdown-menu.tsx` (`radix-ui` 1.8.1, MIT, already a dependency). It gives `role="menu"`, arrow keys, typeahead, Escape and focus return. All three ways of opening drive the same controlled menu, anchored to the More button, so each tile's items are written once.
- Not Radix `ContextMenu`: its hold is a fixed 700 ms that any movement cancels, it opens at the pointer, and it would need a second copy of the items. Not UI facelift's `popover="auto"` button group either: UI overhaul already moved menus to Radix.
- A new `components/realti/tile-menu.tsx` holds the More button, the hold and the context-menu wiring.
- `lib/tile-actions.ts` exports `searchTileActions` and `homeTileActions`. They are pure functions of the role and the tile's state that return the ordered action ids. The web renders them, and the native apps reuse them.
- `lib/haptics.ts` exports `haptics.hold()`, which does nothing in a browser. iOS Safari has no vibration API, so the web stays quiet on both platforms. The native shell (APPS) supplies a light impact.

## Schema

RLT-134b makes the only schema change. RLT-134a, RLT-135 and RLT-136 have none.

1. In `lib/db/schema.ts`, drop `.unique()` from `searches.ownerUserId`, and add `index("searches_owner_user_id_idx").on(table.ownerUserId)` to the table's extras.
2. Run `npm run db:generate`. It writes `drizzle/0019_<generated>.sql`, which must contain exactly these two statements:
   - `ALTER TABLE "searches" DROP CONSTRAINT "searches_owner_user_id_unique";`
   - `CREATE INDEX "searches_owner_user_id_idx" ON "searches" USING btree ("owner_user_id");`
3. Run `npm run db:check`.
4. Add `scripts/apply-search-owner-schema.ts`, modeled on `scripts/apply-plan-origins-schema.ts`, with `export const migration = "0019_<generated>.sql"`.
   - With no flag it is a dry run: it prints the statements and opens no connection.
   - `--apply` needs an explicit `DATABASE_URL` and loads no `.env`.
   - It runs one transaction with `lock_timeout` 2 s, `statement_timeout` 30 s and an advisory lock.
   - If the constraint is present and the index absent, it runs both statements, then verifies them. If the constraint is absent and the index present with the expected definition, it reports that the change is already applied. Any other state stops for owner review.
5. A PGlite test runs the script against a fresh database and one at `0018`. It applies once, a second run is a no-op, and a partial state stops it.

**What the owner runs, in order:** review the generated SQL and the dry run; run `--apply` against the shared Neon database; then deploy beta, then production. Never `npm run db:migrate`.

Older code runs safely on the new schema. It still refuses a second search in its own check, and an owner with two searches sees the list on `/`. So rolling back the app is safe. There is no schema rollback: once anyone owns two searches, the constraint can't come back.

## Principles check

| Principle | How this spec holds it |
| --- | --- |
| 1. The household owns the workspace | Each search stays its own household, with its own members, invites and Plan. Nothing crosses between searches. Leaving takes no data. Only the owner deletes, and ownership never transfers. The cap stops one account from owning many households. |
| 2. Agent-friendly, buyer-first | Agents still join by invite and can leave a client's search. |
| 3 and 5. Free | The cap is an abuse limit, not a price. |
| 4. No leads | `/` and the switcher show only the viewer's own memberships. |
| 12. Nothing silently missing | The batch result names the homes it kept and the ones already gone. |

Principles 6 to 11 are untouched.

## Superseded rules

- `product-vision.md` → "Superseded non-goals" gains one row for the one-owned-search rule. Its "Still out" line drops "Multi-search portfolios".
- `shared-search.md` decision 1's sentence, and the matching non-goal bullet, carry "Superseded by `docs/specs/search-management.md`".
- The rules this spec amends by reference are listed in the header's Amends row.

## PR plan

Each PR starts with a failing test inside `describe("docs/specs/search-management.md", ...)`. It runs unit tests, typecheck, lint and the Playwright lanes at 390 and 1280 px with axe, and ends with no open review findings. Race tests run on local Postgres in `tests/concurrency`, never on Neon.

| PR | Changes | First failing test, then required proof | Schema and owner |
| --- | --- | --- | --- |
| **RLT-134a: feat: leave a search** | `leaveSearch`, sharing `removeMember`'s transaction; the Search settings section; the confirmation; `/?left=1`; copy in `lib/copy/search-management.ts`. | `tests/members/leave-search.test.ts`: **"A partner who leaves loses access on the next request, and the buyer can't leave."** Then: family and realtor leave; an agent's Participant is revoked by the trigger; a new invite restores only search access; Leave works during a pending deletion when RLT-71 is present. Playwright covers the dialog by keyboard. | None. The owner deploys when ready. |
| **RLT-134b: feat: own several searches** | The schema step and apply script; `createSearch`'s cap and lock; `search_cap`; `/` order, sections and New search; `/searches/new`; the switcher menu; the per-inviter invite rate; the private-use scope; removing `findOwnedSearch`; updating the one-owner tests. | `tests/searches/several-searches.test.ts`: **"An owner creates a second search, sees both on /, and the sixth returns search_cap."** Then: two concurrent creates at 4 give one `search_cap`; the apply-script test; a second search's invite mail names that search; the per-inviter rate; private use only on the earliest search; Playwright for `/` and the switcher. | Migration `0019` and its apply script. The owner applies it before this code deploys anywhere. |
| **RLT-135: feat: select several homes and remove them** | `deleteHomes` and the `deleteHome` wrapper; `removeHomesAction`; select mode, the bar, the confirmation and the result; Select in the home card's existing More menu. | `tests/homes/remove-homes.test.ts`: **"Removing three homes removes two, keeps the one with a sent request, and reports one already removed."** Then: family and realtor get `forbidden`; the validation limits; a blob failure; a send racing a batch. Playwright `tests/ui/select-homes.spec.ts` covers select, select all, remove, the partial result, a refused role and the keyboard path. | None. |
| **RLT-136: feat: tile menus** | `TileMenu`, its hold logic, `lib/tile-actions.ts` and `lib/haptics.ts`; search cards, home cards and People rows; the always-visible More button. | `tests/ui/tile-menus.spec.ts`: **"Press and hold, right-click and More open the same home-card menu, and family sees no Remove home."** Then: each tile type by role; hold timing and every cancel rule with fake timers; a release never picks an item; focus return and Escape. | None. |

**Order.** RLT-135 and RLT-134a can start first, in parallel. Neither waits on schema, RLT-71 or RLT-126. RLT-134b can start any time, and its code deploys only after the owner applies its schema. RLT-136 starts after RLT-135 and RLT-134a merge, because its menus carry their Select and Leave actions. RLT-136 and RLT-134b both touch the search cards on `/`, so whichever merges second rebases.

RLT-134 is split in two because its schema half waits on the owner's database step and Leave doesn't.

**RLT-71 is soft for every row.** Delete search joins the search card's menu in whichever of RLT-71 and RLT-136 merges second. The account-deletion amendment applies when RLT-71 is built.

**RLT-126 is soft.** Its gate goes inside `createSearch`, and whichever of RLT-126 and RLT-134b merges second wires it.

## Open questions for the owner

None.
