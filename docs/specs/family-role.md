# Family and friend

| | |
| --- | --- |
| **Status** | Requested in chat on 2026-10-11 |
| **Spec path** | `docs/specs/family-role.md` |
| **Product** | realti |
| **Depends on** | `docs/specs/shared-search.md` |
| **Supersedes** | The invite-role list and the role table, for this role only |

## Problem

A search can invite a partner and a realtor. Family and friends who should see the homes and say what they think have no role. Giving them partner access would show household notes and offer drafts. Giving them realtor access would show sent offers and the acknowledge control.

## Decisions

The buyer still owns the search. Buyer is not an invite role. The three invite roles are partner, realtor, and family. The stored value is `family`. The label is `Family/friend`.

Partner and realtor keep the access in `docs/specs/shared-search.md`. Where this spec and that one disagree about `family`, this spec wins. `docs/specs/home-list.md` wins on who may add a home.

## Observable behavior

A buyer invites `family` from Members. The role menu order is Partner, Family/friend, Realtor. The default stays Partner. The invite mail uses the label `Family/friend` and still contains the search name, the accept URL, and the 14-day expiry. It contains no home facts, notes, or offer terms.

The cap is 12. It counts active `family` members plus still-pending `family` invites, the same way the partner cap of 6 and the realtor cap of 2 already work. Over the cap returns `role_cap`. A `family` member cannot invite, revoke, rename, or remove.

Accepting the invite inserts or restores a membership with role `family`.

A family member can open the search, the home list, a home, the brief, and the member list. They see facts, brief scores, votes, vote notes, and comments. They can vote, change their own vote note, clear their own vote, comment, and delete their own comment. The buyer can still delete that comment.

A family member can add a home. They cannot edit facts, upload a photo, delete a photo, or delete a home. Those commands return `forbidden`. The Add home link is on the homes list. The Remove home control is absent from the bottom of the home and from the press-and-hold menu. The edit-home route renders not found. The add-home route is open. The form that stores a new home says Add home. The edit form still says Save home.

Household notes stay buyer and partner only. For `family`, read omits the notes, and add, edit, and delete return `not_found`. The household-notes section is absent. This is the same boundary as realtor, not `forbidden`. The household-note author check stays `buyer`, `partner`, and `realtor`. Votes and comments accept `family`.

Offers stay hidden. A draft, sent, acknowledged, or withdrawn intent is omitted from the home and from the offers list. `getOfferIntent` returns `not_found`. The Offers dock item is absent. `/offers` renders not found. Create, update, delete, send, withdraw, and acknowledge stay denied. Send and withdraw mail still go only to realtors. Acknowledge mail still goes only to the buyer and partners. Family is not a recipient.

`Waiting on realtor` and the sent-intent count are omitted on the search switcher row and on home cards when the viewer is `family`. Partner and realtor rows keep both.

## PR plan

One change: the check constraints, the invite role, the read and write boundaries, the members menu, the buyer guide lines that name who can be invited, and a test that names this spec. The static how-to is gone. The in-search guide tells a buyer who can be invited, and tells family that household notes and offer requests stay with the buyer, a partner, and the realtor.
