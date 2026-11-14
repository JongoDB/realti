# Search management

| | |
| --- | --- |
| **Status** | Proposed; docs only. Product code follows approval. |
| **Spec path** | `docs/specs/search-management.md` |
| **Tracking** | [RLT-133](https://linear.app/jongodb/issue/RLT-133) (this spec), P1 SEARCHES. Outcomes [RLT-134](https://linear.app/jongodb/issue/RLT-134), [RLT-135](https://linear.app/jongodb/issue/RLT-135), [RLT-136](https://linear.app/jongodb/issue/RLT-136), and the search half of [RLT-71](https://linear.app/jongodb/issue/RLT-71). |
| **Depends on** | [Vision](product-vision.md) Principles 1, 3, 5 and 12; [shared search](shared-search.md); [home list](home-list.md); [family role](family-role.md); [CORE](deal-model.md); [UI overhaul](ui-overhaul.md); [data rights](data-rights.md); [private beta](private-beta.md) (RLT-126). |
| **Supersedes and amends** | See [Amends](#amends). |

## Problem

A person owns at most one search. `createSearch` refuses a second with `owner_already_has_search`, and the unique constraint `searches_owner_user_id_unique` backs it. A household looking in two places has to pick one.

Nobody can remove a search, because Delete search waits for P3 TRUST. Homes leave a search one at a time.

Shared search and UI facelift describe press and hold, and right-click, on a home card. The code has only a More button, hidden on desktop until hover. Search cards on `/` have no actions.

## What the owner asked for (2026-11-14)

- Have several searches instead of one per person. Invite people to each, and create and remove searches at will.
- Select several homes and remove them from a search together.
- Press and hold a tile, such as a search, a home or another item, to get its create, edit and delete actions.

## Settled in review

Claude settled these in review on 2026-11-14, under the owner's standing instruction to work autonomously; the owner can reverse any of them.

- Removing a search you own uses RLT-71's Delete search (`docs/specs/data-rights.md` → "Search and account deletion"), with its confirmation, fresh-session rule and seven-day undo. There is no second way to erase a search. A member who doesn't own the search gets Leave search instead.
- Removing several homes keeps today's Remove home rules: buyer and partner only. A home with offer history is kept, and the result says so.
- Press and hold is never the only way to reach an action. Right-click, and a visible More button reachable by keyboard and screen readers, open the same menu. A menu shows only what the viewer's role allows; the server still authorizes every action.
- Search deletion moves into P1 with this project, so owners can remove searches at will. It lifts RLT-69's hard dependency, and follows an interim restore rule until RLT-122's receipts ship. Account deletion and RLT-122's external disposal stay in TRUST.
- Leave doesn't work during a search's deletion grace period. Members of a scheduled search see only the deletion notice.
- An agent who leaves during a deal is warned first. Leave logs `member.left`. Telling the household waits for NOTIFY.
- RULES private use names its search with a server-only `RULES_PRIVATE_USE_SEARCH_ID`. Unset means no private use.

## Decisions

| Decision | Reason |
| --- | --- |
| A person may own up to **5** searches. Every owned search counts until it is erased, including one scheduled for deletion. | An abuse limit, set above a household looking in a few places. It stays low enough that one account can't hold a client book as owner (Principle 1: professionals join households). Counting scheduled deletions keeps undo unconditional. |
| Every entry point posts to `createSearch`. | The beta gate, ROOM's check and the cap run in one place. |
| New search is a page, `/searches/new`. | It links from the switcher on any screen, and `/`'s redirect can't hide it. |
| `/` redirects only a person whose one active membership is a search they own. | Keeps decision 1's guarantee that someone who owns nothing sees Create search. |
| Removing several homes is one Server Action and one transaction, up to 200 homes. | Next.js runs actions one at a time per client. 200 is the home cap. A failed transaction removes nothing. |
| Lock the homes first, then their intents. | The same order as `createDeal`, so the two can't form a cycle. |
| Delete photo files after the response, with `after()`, in batched `del()` calls. | Thousands of single deletes could outlive the function, and the client would report failure for homes already gone. |
| On a home card, press and hold opens the menu, and Select in that menu enters select mode. | The owner asked for actions on hold. One gesture means one thing. |
| A hold fires at 500 ms if the pointer stays within 10 px. | UI facelift's half second and tolerance, close to Android's long-press timing. |
| The More button is always visible. | The settled rule asks for a visible button. Hover-only hides it from touch laptops. |

Out of scope: transferring ownership, moving homes between searches, bulk actions other than remove, and select mode outside the homes list.

## Several owned searches (RLT-134)

### Create search

- **Who.** Any signed-in person whom RLT-126's gate admits and who owns fewer than 5 searches. Until RLT-126 ships, that means any signed-in person, as today. A role elsewhere doesn't matter.
- **What it asks.** Search name, trimmed, 1 to 80 characters (shared search rule 15). Nothing else; the Plan asks its own questions.
- **Command.** `createSearch(actorUserId, name, tx?)` checks `unauthenticated`, then `validation`, then RLT-126's gate and ROOM's live check while ROOM enables it. Then, in the given transaction or a new one:
  1. `select pg_advisory_xact_lock(hashtextextended('realti:own-search:' || $actor, 0))`.
  2. Once account deletion exists: if the account is fenced, refuse as data rights says.
  3. Count `searches` rows where `owner_user_id = $actor`. At 5 or more, return `search_cap`.
  4. Insert the search and the buyer membership, and call `ensurePlan`, as today.

  On success the action redirects to `/s/<newSearchId>`. Account-deletion scheduling takes the same lock.
- **Codes.** Remove `owner_already_has_search` and the 23505 catch, and add `search_cap`. A unique violation is now a bug and surfaces as a 500.
- **Double submit.** The submit button stays disabled while pending, with no idempotency key. Next.js dispatches one action at a time per client, and a second tab is a real second request.
- **`/searches/new`.** With no session it redirects to `/login?callbackUrl=/searches/new`. Title `New search`, then `CreateSearchForm titled={false}`, then a `Cancel` link to `/`. At the cap it shows the cap sentence and no form. A person RLT-126's gate denies sees that denial instead.
- **Cap sentence** (`search_cap`):
  - Where Delete search is on: `You own 5 searches, the most one person can own. Delete or rename one you no longer use. A deleted search counts until it's erased, about a week later.`
  - Otherwise: `You own 5 searches, the most one person can own. Rename one you no longer use.`

### `/`

The rules, in order:

1. No session: redirect to `/login`, as today.
2. Exactly one active membership, the person owns that search, and the URL has no `left=1`: redirect to it.
3. Everyone else sees the list.

The list:

- Owned searches come first, newest search first (`searches.created_at`). Searches where the person is partner, family or realtor follow, ordered by first join, newest first (`memberships.created_at`; a re-invite restores the original row). Ties go by search id.
- The headings `Searches you own` and `Shared with you` show only when both groups have cards.
- Cards keep today's fields: shared search's membership row, UI overhaul's switcher card, and family's rule of no sent count. A shared card adds `Shared by {buyer}`, named by `personName`.
- **Owns none:** today's create form above the list, unchanged.
- **Owns 1 to 4:** a `New search` button beside the page title, linking to `/searches/new`.
- **Owns 5:** the cap sentence in that place, and no button.
- `/?left=1` shows `You left the search.` once, as a status line.

`findOwnedSearch` goes away. A new `listSearchSwitcher(userId)` in `lib/searches/` returns each active membership with its search id, name, role and `owned` (role `buyer`), sorted as above, plus `ownedCount`. One exported predicate, `redirectsHome(rows)`, implements rule 2. `/`, the search layout and the homes list page use both.

### Header switcher

- The search-name control becomes a menu button. On desktop it's the nav's switcher (`frameCopy.switchSearch`). On phone it exists only in the homes list header (`listCopy.switchSearch`). Both keep their accessible names.
- Its items are links: the person's searches in `/`'s order, under the two headings when both groups exist. The current one carries `aria-current="page"`. Then `New search`, or the cap sentence as a disabled item so it's announced. Then `All searches`.
- `All searches` is left out when `redirectsHome` is true. The account menu's All searches uses the same predicate.
- The switcher shows on every screen that has one, including for a one-search owner, who needs New search.

### Invites

- Each search keeps its own members, invites, role caps (6 partners, 12 family, 2 realtors) and per-search invite rate. `inviteMember`, `acceptInvite`, the invite page and the invite mail read only the search, never ownership.
- **New:** a person can create at most 20 invitations per rolling 24 hours across all their searches, which keeps their daily invite mail where it is today. `inviteMember` takes `pg_advisory_xact_lock(hashtext('invite-by'), hashtext($actor))` before its existing search lock, then counts by `invited_by_user_id` and `created_at` right after the per-search rate. Over it, the result is `invite_rate`. A new index, `invitations_inviter_created_idx`, serves that count, as `invitations_search_created_idx` serves the per-search one.
- The invite mail and the invite page already name the search (`lib/invites.ts`), and stay as they are.
- NOTIFY keys on search and user, so it needs no change. Agents still join by invite, and may create their own searches within the cap.

### Leave search

- **Who.** An active partner, family or realtor member, outside a deletion grace period. The buyer gets `forbidden`. A stranger or a removed member gets `not_found`. During grace the data-rights fence refuses it.
- **Where.** A `Leave this search` section on Search settings for non-owners (RLT-134a), and the search card's menu (RLT-136).
- **Confirmation.**
  - Title `Leave {search name}?`.
  - Body `You'll lose access to this search now. Your votes, comments and the homes you added stay. {buyer} can invite you again.`
  - When the leaver has an active Deal Participant in this search, add `You're on this home's deal. Leaving removes you from it and unassigns your open steps.`
  - Confirm `Leave search`, destructive.
- **Command.** `leaveSearch(actorUserId, searchId)` in `lib/members.ts` runs the same transaction as `removeMember`, with the actor as the target. Share that body; don't copy it.
  - It sets `removed_at`, revokes the leaver's still-pending invitations on that search, and clears their unfinished Step assignments.
  - CORE's `memberships_deal_access_revoke` trigger revokes their Deal Participants.
  - Load the Plan by search id, not through the leaver's access, which has already ended inside that transaction.
  - Log `member.left` with the actor as the subject, then redirect to `/?left=1`.
- **What they lose,** on the next request: everything that search gave them, including the Plan and, for an agent, every Deal. A new invite restores search access only. CORE never restores Deal participation.
- **What stays,** as for a removed member (shared search rule 13): their votes, comments, household notes and offer events, and the homes they added, shown `Added by {name}, former member`.
- **What the owner sees.** People no longer lists them. No mail and no notice until NOTIFY adds one.
- Deal-only professionals have no membership, so they have no Leave here. ROOM owns their exit.

### Delete search (search half of RLT-71, now in P1)

- Only Delete search erases a search. This project builds the search half of data-rights' "Search and account deletion", exactly as it specifies:
  - Delete search in Search settings, in a section with id `delete-search`;
  - the dialog, the typed search name and the 24-hour session rule;
  - the request and the fence, and undo;
  - the daily `/api/cron/data-rights` worker's database erasure of one search after grace, with its Blob locators saved in the cleanup manifest. This comes forward from RLT-71b.

  Account deletion, the security notice, the Better Auth wrapper, and RLT-122's external disposal, receipts and restore replay stay in TRUST. The flags turn on only what's built: no account-deletion request can be created until TRUST ships its UI.
- It doesn't wait on RLT-69 or RLT-70. From RLT-69 it adds only the search `deletion_request_id` fence and the common guard. It adds `data_deletion_requests`, `data_rights_cleanup_objects` and the `data_rights_runtime` worker fields if they don't exist yet. Data rights defines each one.
- **Interim restore rule,** until RLT-122's receipts and replay ship. Those receipts stop a Neon point-in-time restore from bringing back an erased search, so:
  - Before any Neon restore, the owner runs `scripts/export-deletion-ledger.ts`. It writes the completed and pending search deletion requests outside Neon: opaque ids, cutoffs and states, never names or content.
  - After the restore, before traffic returns, the owner runs `scripts/replay-search-erasures.ts`. It is a dry run by default, and `--apply` needs an explicit `DATABASE_URL`. It re-erases those searches through the worker's own stages.
  - Without that export, traffic stays off after a restore, as data rights says.
- Until RLT-70's export ships, the search copy leaves out `Download an export first if you need a copy.`
- An erased search's photo files stay in private Blob as denied `cleanup_pending` objects, served to nobody, until RLT-122 disposes of them. Until then the request isn't **Deletion complete**.
- The search card's `Delete search` item links to `/s/{id}/settings#delete-search`. It shows only where Search settings shows Delete search, through one exported predicate.
- **A scheduled search** shows its members only data rights' deletion notice. Its card's menu holds `Open` for the owner, which leads to the status and Undo, and nothing for anyone else.

### Account deletion

This amends `docs/specs/data-rights.md` → "Search and account deletion" for when TRUST builds account deletion:

- The account copy's first sentence becomes: **If you own searches, deleting your account also deletes each of them and its household data.** The rest stays.
- Confirmation lists every owned search by name, with the affected scopes. Each gets its own search deletion request and deadline, and each is erased before the user.
- Scheduling takes the `realti:own-search:<user>` lock before it fences the account.

### Beta gate

- RLT-126's gate admits an account, not a count. Every Create search checks the same entitlement inside `createSearch`, a grant isn't used up by a search, and the cap is the only count.
- Onboarding (RLT-85) calls `createSearch` with its own transaction, while holding its `beta_onboarding` row lock. If the row already records a live search, onboarding returns it. If that search is scheduled for deletion or erased, onboarding clears the record and creates a new one.
- Success measures (RLT-89): each search and its Plan stays one household.

### Other code that assumed one owned search

| Place | Today | Change |
| --- | --- | --- |
| `searches.owner_user_id` | Unique constraint | Dropped. A plain index replaces it (see [Schema](#schema)). |
| `findOwnedSearch` in `app/page.tsx`, `app/s/[searchId]/layout.tsx` and `page.tsx` | Reads the first owned row | `listSearchSwitcher` and `redirectsHome` |
| `allSearches` and `switcher` flags | "Owns a search and has no other membership" | `redirectsHome` |
| `privateUseForSearch` (`lib/plans/generation.ts`) | Any search the admin owns | Only when `RULES_PRIVATE_USE_ENABLED=true`, the search id equals `RULES_PRIVATE_USE_SEARCH_ID`, and its owner matches `RULES_ADMIN_EMAIL`. Unset means off. The new variable joins RLT-28's env schema as an optional server-only UUID. |
| `lib/errors.ts` | `owner_already_has_search` | `search_cap`, plus `remove_failed` (below) |
| `tests/searches/create-search.test.ts`, `switcher-screen.test.ts` | Assert one owner | Updated in RLT-134b |
| The per-member listing read limit (Vision → Listing data; not built) | — | Keyed by user, not by search |

## Several homes at once (RLT-135)

### Select mode

- **Buyer and partner only.** Family and realtor see no Select control, and the server refuses them.
- **Entering.** A `Select` button in the list toolbar beside Sort and Filters, shown while the list shows at least one home. Or `Select` in a home card's menu, which enters select mode with that home selected. On touch, press and hold opens that menu (RLT-136), so the path is hold, then Select.
- **Focus.** Entering from the menu moves focus to that card's checkbox; entering from the toolbar moves it to the first card's. Cancel and Escape return focus to the Select button, which comes back with the toolbar.
- **Each card** becomes one checkbox named `Select {street}`, with the whole card as its target and a 44 px box where the More button sits. The card's link, vote buttons, photo strip and More button are inert. A selected card gets the brand outline and a check.
- **The select bar** replaces the toolbar. It holds `{n} selected` (a polite status), `Select all`, `Remove` and `Cancel`. When every shown home is selected, `Select all` reads `Clear selection`. `Remove` is destructive and disabled at 0. On phone the bar replaces the tab bar; on desktop it floats at the bottom of the list column.
- **Leaving.** Cancel, Escape when no menu or dialog is open, a successful removal, or leaving the page.
- Search text, the pile chips and the filters still work in select mode. A change drops selected homes the list no longer shows.

### Confirmation

The existing `ConfirmDialog`. Of the n selected homes, k carry the card's offer-history hint, so r = n − k can be removed.

| Part | r = 1 | r > 1 | r = 0 |
| --- | --- | --- | --- |
| Title | `Remove 1 home?` | `Remove {r} homes?` | `Nothing to remove` |
| Body | `Votes, notes, and comments on it are deleted.` | `Votes, notes, and comments on them are deleted.` | — |
| Kept line, k = 1 | `1 selected home has an offer request and will stay.` | same | `The selected home has an offer request, so it stays.` |
| Kept line, k > 1 | `{k} selected homes have an offer request and will stay.` | same | `Each selected home has an offer request, so they stay.` |
| Confirm | `Remove 1 home` | `Remove {r} homes` | Disabled |

`Cancel` returns focus to the bar's Remove button.

### Result

A toast. Each sentence appears only when its count is above 0, in this order:

| Count | One | More than one | Zero |
| --- | --- | --- | --- |
| Removed | `Removed 1 home.` | `Removed {r} homes.` | `No homes were removed.` |
| Kept | `1 home stays. A request was already sent.` | `{k} homes stay. Requests were already sent.` | — |
| Already gone | `1 home was already removed.` | `{m} homes were already removed.` | — |

Select mode ends, the list re-renders from the action's own response, and focus moves to the list heading.

Failures keep select mode and its selection:

- `remove_failed` (the transaction rolled back): `Couldn't remove these homes. Nothing was removed.`, or `Couldn't remove this home. Nothing was removed.` for one.
- A transport error or timeout: `Couldn't confirm the result. Reload to see the list.`

### Server contract

- `deleteHomes(actorUserId, searchId, homeIds, after?)` in `lib/homes/commands.ts` returns `{ ok: true, removed, kept, missing }`, each a list of home ids. Its errors:
  - `unauthenticated`;
  - `not_found` for a non-member;
  - `forbidden` for family and realtor;
  - `validation` for an empty list, any malformed id, or more than 200 unique ids (duplicates collapse);
  - `remove_failed` when its transaction throws and rolls back.
- **One transaction.**
  1. Lock the requested homes in this search `FOR UPDATE`, in id order. The lock also blocks new drafts, which need the home through their foreign key.
  2. Lock and read their offer intents `FOR UPDATE`, in id order.
  3. From that read, a home with a sent, acknowledged or withdrawn intent is `kept`. Delete the rest. A draft sent before step 2 is seen as sent and keeps its home.
  4. Requested ids not locked in step 1 are `missing`. Another search's id looks the same as a removed one.

  `deleteHome` switches to this order, homes then intents; today it locks intents first. Log one `home.deleted` event per removed home.
- `deleteHome(actorUserId, searchId, homeId, after?)` becomes a wrapper over `deleteHomes` with one id. Removed maps to `{ ok: true, homeId }`, kept to `offer_history_exists`, and missing to `not_found`. The wrapper keeps its own `not_found` for a malformed id. Its return value doesn't change, so existing callers and tests keep working.
- `removeHomesAction(searchId, homeIds)` is a single Server Action. It validates the ids and calls `deleteHomes` with Next's `after`. It calls `revalidatePath('/s/{id}')`, so the same response carries the new list, and returns the counts as soon as the transaction commits. At 200 ids the request body is about 7 KB, far under the 1 MB action limit.
- **Photo files.** Both commands take `after` the way `scheduleHomeResolution` does. The actions pass Next's; without it, cleanup runs before returning, as today.
  - Cleanup collects each storage key once: every photo's key, plus upload rows with no `completed_at`. Completion already deleted the others' originals.
  - `BlobStore` gains `deleteMany(keys)`, which calls `@vercel/blob`'s `del()` with an array. Cleanup sends chunks of 100 keys, at most 4 calls in flight.
  - It starts no chunk within 15 seconds of the page's `maxDuration` of 90.
  - A failed chunk, and the chunks left at the deadline, log one fixed `blob.failed` line with the count of keys not deleted, never keys or URLs. A failure never brings a home back.

### Concurrency

- Another member removed the home first: it is `missing`.
- Someone edits its facts at the same moment: `updateHome` locks the home row, and whichever commits first wins. An edit after removal gets `not_found`, as today.
- A send at the same moment: if it commits first, the home is `kept`. If the removal commits first, a send that was waiting on the intent lock gets `illegal_transition`.
- `createDeal` takes the home `FOR KEY SHARE`, then the intent, so it and a batch queue on the home row without a cycle.
- `completePhoto` claims its `photo_uploads` row, then inserts the photo, whose foreign key takes KEY SHARE on the home. Against a batch holding the home, that's a cycle. RLT-135 makes `completePhoto` lock the home `FOR KEY SHARE` before claiming its upload row.
- A home added meanwhile isn't selected, so it isn't touched. Two overlapping batches take their locks in the same order.

## Tile menus (RLT-136)

### Tiles in the app today

| Tile | Screen | Menu in this project | Reason |
| --- | --- | --- | --- |
| Search card | `/` | Yes, new | One of the owner's examples. |
| Home card | Homes list | Yes. The existing More menu gains hold, right-click, Open in new tab, Edit facts and Select. | One of the owner's examples. |
| Member row, pending-invite row | People | Yes. The existing More menus gain hold and right-click, with no new actions. | They already carry delete actions. |

No hold or right-click menu for: offer cards (their one action is Open home); comments and household notes (holding text selects it); photos (the viewer swipes, and holding an image is the platform's save); passkey and device rows, and the home page hero (not tiles; each keeps its More); brief rules (no per-rule actions). No Plan Step or document tile ships yet; one added later uses `TileMenu`.

### Actions by role

**Search card on `/`.** A scheduled search follows [Delete search](#delete-search-search-half-of-rlt-71-now-in-p1) instead.

| Action | Who | Goes to |
| --- | --- | --- |
| Open | Everyone | `/s/{id}` |
| Open in new tab | Everyone | `/s/{id}`, in a new tab |
| Rename | Buyer | `/s/{id}/settings` |
| Invite people | Buyer | `/s/{id}/members?invite=partner`, the invite sheet |
| Leave search | Partner, family, realtor | The Leave confirmation, then `leaveSearch` |
| Delete search | Buyer, where Delete search is on | `/s/{id}/settings#delete-search` |

**Home card**

| Action | Who | Goes to |
| --- | --- | --- |
| Open home | Everyone | The home page |
| Open in new tab | Everyone | The home page, in a new tab |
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
- **Markup.** The search card takes the home card's structure: an `article` whose title link stretches over the card, with More and the other controls above it. The More button is never inside a link. The card places its `TileMenuTrigger` in visual and keyboard order: after the home photo strip, before the address and votes; on a search card, before the image and title. The article owns the title link's focus outline, so truncation cannot clip it.
- **Right-click.** A `contextmenu` event on the tile prevents the browser's menu and opens this one, unless Shift is held, which leaves the browser's own menu. Android also fires `contextmenu` on a long press; opening an already open menu does nothing.
- **Press and hold.** It starts on a `pointerdown` from a primary touch or pen pointer, anywhere on the tile except a button, an input or the More button. It fires after 500 ms if the pointer stays within 10 px of where it started. It cancels on a move of more than 10 px, a release before 500 ms (an ordinary tap), `pointercancel`, any scroll, a second pointer, or the tile unmounting. When it fires, it opens the menu and swallows only a physical click (`detail > 0`) arriving less than 700 ms after firing, so the release doesn't open the tile's link. Keyboard activation is never swallowed. The fire handler is the single place the native shell (APPS) later adds a haptic.
- The release that ends a hold never picks an item. The menu ignores pointer-up until a new pointer-down inside it.
- On touch screens, tiles set `-webkit-touch-callout: none` and `user-select: none`, so iOS shows no link preview and selects no text.
- In select mode, home cards turn off hold, right-click and More.
- **Focus.** Escape closes the menu. Closing it, or closing a dialog opened from it on the same page, returns focus to the More button. Select is the exception: it moves focus into select mode.
- Under reduced motion, the menu opens without its animation.

### Primitive and native

- The menu is Radix `DropdownMenu`, through `components/ui/dropdown-menu.tsx` (`radix-ui` 1.8.1, MIT, already a dependency). It gives `role="menu"`, arrow keys, typeahead, Escape and focus return. All three ways of opening drive the same controlled menu, anchored to the More button, so each tile's items are written once. Use its modal default: an outside press dismisses the menu without navigating or voting underneath. The hidden background is inert while open.
- Not Radix `ContextMenu`: its hold is a fixed 700 ms that any movement cancels, it opens at the pointer, and it would need a second copy of the items.
- A new `components/realti/tile-menu.tsx` holds the More button, the hold and the context-menu wiring. The hold logic is a pure state machine in its own module, so tests can drive it with fake timers.
- `lib/tile-actions.ts` exports `searchTileActions` and `homeTileActions`. They are pure functions of the role and the tile's state that return the ordered action ids. The web renders them, and the native apps reuse them.

The trigger order, article focus outline, modal dismissal and 700 ms physical-click limit were settled in RLT-136 review on 2026-11-14 under the owner's standing instruction; the owner can reverse them.

## Schema

RLT-134b's change:

1. In `lib/db/schema.ts`:
   - drop `.unique()` from `searches.ownerUserId`;
   - add `index("searches_owner_user_id_idx").on(table.ownerUserId)` to `searches`;
   - add `index("invitations_inviter_created_idx").on(table.invitedByUserId, table.createdAt)` to `invitations`.
2. `npm run db:generate` writes the next migration number (0019 on today's main). It must contain exactly:
   - `ALTER TABLE "searches" DROP CONSTRAINT "searches_owner_user_id_unique";`
   - `CREATE INDEX "invitations_inviter_created_idx" ON "invitations" USING btree ("invited_by_user_id","created_at");`
   - `CREATE INDEX "searches_owner_user_id_idx" ON "searches" USING btree ("owner_user_id");`

   Then run `npm run db:check`. RLT-118 and the search half of RLT-71 also add migrations. Whichever PR merges second regenerates its number, and its apply script's export follows.
3. Add `scripts/apply-search-owner-schema.ts`, modeled on `scripts/apply-plan-origins-schema.ts`, with `export const migration = "<the generated file>.sql"`.
   - With no flag it is a dry run: it prints the statements and opens no connection.
   - `--apply` needs an explicit `DATABASE_URL` and loads no `.env`.
   - It runs one transaction with `lock_timeout` 2 s, `statement_timeout` 30 s and an advisory lock.
   - If the constraint is present and both indexes are absent, it runs the statements, then verifies them. If the constraint is absent and both indexes are present with the expected definitions, it reports that the change is already applied. Any other state stops for owner review.
4. A PGlite test runs the script against a fresh database and one at the previous migration. It applies once, a second run is a no-op, and a partial state stops it.

**What the owner runs, in order:** review the generated SQL and the dry run; run `--apply` against the shared Neon database; then deploy beta, then production. Never `npm run db:migrate`.

Older code runs safely on the new schema: it still refuses a second search, and shows an owner of two the list on `/`. So an app rollback is safe. The schema can't roll back once anyone owns two searches.

The search half of RLT-71 has its own additive migration and apply script, under data rights' rules. RLT-134a, RLT-135 and RLT-136 change no schema.

## Principles check

| Principle | How this spec holds it |
| --- | --- |
| 1. The household owns the workspace | Each search stays its own household, with its own members, invites and Plan. Leaving takes no data, only the owner deletes, and the cap stops one account from owning many households. |
| 2. Agent-friendly, buyer-first | Agents still join by invite. They can leave a client's search, and are warned when that ends a deal role. |
| 3 and 5. Free | The cap is an abuse limit, not a price. Deletion uses free daily Cron, with nothing paid. |
| 4. No leads | `/` and the switcher show only the viewer's own memberships. |
| 12. Nothing silently missing | The batch result names the homes it kept and the ones already gone. |

Principles 6 to 11 are untouched.

## Amends

- **`shared-search.md`.** Decision 1 and the "Multi-search portfolios" non-goal are superseded and marked. This spec also amends, by reference:
  - decision 2: rows on `/` split into `Searches you own` and `Shared with you`, and a shared row adds `Shared by {buyer}`;
  - the Search switcher row: owns none, the create form; owns 1 to 4, the list plus New search; owns 5, the cap sentence; redirect only by `/` rule 2;
  - the Detail row: Remove home sits in the page's More menu, with no hold or right-click;
  - the `searches` table's `owner_user_id`: not unique, indexed by `searches_owner_user_id_idx`;
  - the role table's row becomes "Create a search, while owning fewer than 5";
  - invite rule 14: a user owning fewer than 5 searches may `createSearch`; the sixth returns `search_cap`;
  - the Commands code list: `owner_already_has_search` out; `search_cap` and `remove_failed` in;
  - PR 2's test text: `search_cap` at the sixth, in place of `owner_already_has_search`.
- **`ui-overhaul.md`.** The card's More menu, "a popover on desktop and a sheet on phone", becomes one dropdown at every width, always visible.
- **`ui-facelift.md`.** Its press-and-hold panel (`popover="auto"`, not an ARIA menu) is superseded by [Tile menus](#tile-menus-rlt-136).
- **`data-rights.md`.**
  - The search half of RLT-71 moves to P1 SEARCHES, as described above. It doesn't wait on RLT-69 or RLT-70, and takes from RLT-69 only the search fence and the common guard.
  - The worker's search-target erasure comes forward from RLT-71b. RLT-71a's "activation off" now applies to account deletion only.
  - The interim restore rule applies until RLT-122's receipts and replay ship.
  - The search copy leaves out the export sentence until RLT-70 ships.
  - The account copy, the owned-search rule and the scheduling lock change as in [Account deletion](#account-deletion).
- **`private-beta.md`.** "Permit one owned search" becomes "permit Create search, up to the cap in `search-management.md`". The onboarding create race and the household measure change as in [Beta gate](#beta-gate).
- **`state-rules.md` (private use) and `plan.md` (the Private use row).** Private use applies to the search named by `RULES_PRIVATE_USE_SEARCH_ID`, not to "the single existing search … using the current one-owned-search-per-user constraint".
- **`product-vision.md`, edited here.** A SEARCHES row in P1, and a Superseded non-goals row. The "Still out" line drops "Multi-search portfolios".
- **Tickets.** RLT-134's "a person with exactly one search still goes straight to it" means an owned search only, per decision 1. RLT-135's "pressing and holding a home tile enters select mode" becomes hold, then Select.

## PR plan

Each PR starts with a failing test inside `describe("docs/specs/search-management.md", ...)`, except the RLT-71 row, which follows data rights' suite. Each runs unit tests, typecheck, lint and the Playwright lanes at 390 and 1280 px with axe, and ends with no open review findings.

Race tests live in `tests/concurrency/` and run on local Postgres, never on Neon. Playwright drives a hold in a `hasTouch` Chromium context through CDP `Input.dispatchTouchEvent`: touchStart, a 600 ms wait, then touchEnd. A touchMove of more than 10 px tests the cancel.

| PR | Changes | First failing test, then required proof | Schema and owner |
| --- | --- | --- | --- |
| **RLT-134a: feat: leave a search** | `leaveSearch`, sharing `removeMember`'s transaction; `member.left`; the Search settings section and confirmation; `/?left=1`; copy in `lib/copy/search-management.ts`. | `tests/members/leave-search.test.ts`: **"A partner who leaves loses access on the next request, and the buyer can't leave."** Then: family and realtor leave; an agent with a Deal sees the warning and loses the Participant; a new invite restores only search access; `?left=1` isn't redirected. | None. The owner deploys when ready. |
| **RLT-134b: feat: own several searches** | The schema step and apply script; `createSearch`'s lock, cap and `tx`; `search_cap`; `/` and `/searches/new`; the switcher menu; the per-inviter rate; `RULES_PRIVATE_USE_SEARCH_ID`; removing `findOwnedSearch`; updating the one-owner tests. | `tests/searches/several-searches.test.ts`: **"An owner creates a second search, sees both on /, and the sixth returns search_cap."** Then: `tests/concurrency/create-search.test.ts`, where two creates at 4 give one `search_cap` (whichever of this row and TRUST's account deletion lands second adds the scheduling-versus-create case); the apply-script test; the per-inviter rate; private use only for the named search. | The generated migration and its apply script. The owner applies it before this code deploys anywhere. If they use RULES private use, they set `RULES_PRIVATE_USE_SEARCH_ID`; until then it is off. |
| **RLT-71, search half: feat: delete a search** | Data rights' search scheduling, fence, undo and daily worker database erasure, plus whichever of its tables don't exist yet and RLT-69's search fence; Delete search in Search settings; the scheduled card; the ledger export and replay scripts. | `tests/data-rights/deletion.test.ts`: **"Buyer schedules a search's deletion, members are fenced, undo restores access, and erasure after grace removes its rows."** Then: every role in data rights' fence table; Leave refused during grace; the export sentence absent without RLT-70; no account-deletion request can be created; the worker's lease, duplicate delivery and cursor restart; photo locators kept in the manifest; on local fixtures, a restored erased search that the export and replay erase again. | Its additive migration and apply script, under data rights' rules. The owner applies the SQL, sets `CRON_SECRET`, deploys both apps, rehearses the worker and the export and replay scripts locally, then turns on `TRUST_DELETION_ENABLED` and `TRUST_CLEANUP_ENABLED`. |
| **RLT-135: feat: select several homes and remove them** | `deleteHomes` and the `deleteHome` wrapper; `removeHomesAction` with batched `after()` cleanup; `completePhoto`'s home lock; select mode, the bar, the confirmation and the result; Select in the home card's More menu. | `tests/homes/remove-homes.test.ts`: **"Removing three homes removes two, keeps the one with a sent request, and reports one already removed."** Then: family and realtor get `forbidden`; the validation limits; `remove_failed` on rollback; chunked blob cleanup after the response, and its deadline stop. `tests/concurrency/remove-homes.test.ts` covers a send, `createDeal` and photo completion, each against a batch. Playwright `tests/ui/select-homes.spec.ts` covers select, select all, focus, the r = 0 dialog, the partial result, a refused role and the keyboard path. | None. |
| **RLT-136: feat: tile menus** | `TileMenu` and its hold state machine; `lib/tile-actions.ts`; search cards (new structure), home cards and People rows; the always-visible More button. | `tests/ui/tile-menus.spec.ts`: **"Press and hold, right-click and More open the same home-card menu, and family sees no Remove home."** Then: each tile type by role; Shift+right-click; a release never picks an item; focus return and Escape. A Vitest suite drives the hold state machine through every cancel rule with fake timers. | None. |

**Order.** RLT-135, RLT-134a and RLT-136 can start now, in parallel. None waits on schema, RLT-126 or TRUST. RLT-134b and the search half of RLT-71 can start any time; each deploys only after the owner's database step.

Menu items follow their features: Select (RLT-135), Leave (RLT-134a) and Delete search (RLT-71's search half) each join the tile menu in whichever of that PR and RLT-136 merges second. RLT-136 and RLT-134b both touch the search cards on `/`, so whichever merges second rebases.

RLT-134 is split in two because its schema half waits on the owner's database step and Leave doesn't. RLT-126 is soft: its gate goes inside `createSearch`, and whichever of it and RLT-134b merges second wires it.

## Open questions for the owner

None.
