import { notFound, redirect } from "next/navigation";
import { getSession } from "@/lib/auth";
import { requireMember } from "@/lib/authz";
import { acceptedCallbackUrl } from "@/lib/callback-url";
import {
  clearVoteLabel,
  duplicateHomeCopy,
  factsYouEntered,
  formatVoteLine,
  householdNoteHelper,
  offerEmailFailed,
  openListingLabel,
  summaryHelper,
  voteNoteHelper,
} from "@/lib/copy";
import { propertyPhrase, statusPhrase } from "@/lib/criteria/format";
import { getHome } from "@/lib/homes/commands";
import { roleLabel } from "@/lib/members";
import { formatMoney } from "@/lib/money";
import { deletePhotoAction } from "../actions";
import {
  addCommentAction,
  addHouseholdNoteAction,
  clearVoteAction,
  deleteCommentAction,
  deleteHouseholdNoteAction,
  setVoteAction,
  updateHouseholdNoteAction,
} from "./actions";
import { OfferPanel } from "./offer-form";

export const dynamic = "force-dynamic";

export default async function HomeDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ searchId: string; homeId: string }>;
  searchParams: Promise<{ duplicate?: string; error?: string; offerEmail?: string }>;
}) {
  const { searchId, homeId } = await params;
  const session = await getSession();
  if (!session) {
    const origin = process.env.BETTER_AUTH_URL || "http://localhost:3000";
    const callback = acceptedCallbackUrl(`/s/${searchId}/homes/${homeId}`, origin);
    redirect(callback === "/" ? "/login" : `/login?callbackUrl=${encodeURIComponent(callback)}`);
  }
  const access = await requireMember(session.user.id, searchId);
  if (!access.ok) notFound();
  const loaded = await getHome(session.user.id, searchId, homeId);
  if (!loaded.ok) notFound();
  const query = await searchParams;
  const { home } = loaded;
  const facts = home.facts;
  return (
    <main className="mx-auto flex min-h-0 w-full max-w-[40rem] flex-1 flex-col pb-0">
      <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto pb-3">
      {query.duplicate === "1" ? <p>{duplicateHomeCopy}</p> : null}
      {query.error ? <p>{query.error}</p> : null}
      {query.offerEmail === "failed" ? <p>{offerEmailFailed}</p> : null}
      <h1>{facts.addressLine ?? factsYouEntered}</h1>
      <h2>{factsYouEntered}</h2>
      {facts.addressLine ? <p>Address {facts.addressLine}</p> : null}
      {facts.city ? <p>City {facts.city}</p> : null}
      {facts.state ? <p>State {facts.state}</p> : null}
      {facts.zip ? <p>ZIP {facts.zip}</p> : null}
      <p>
        {facts.priceCents != null ? (
          <>
            Price <span className="price">{formatMoney(facts.priceCents)}</span>{" "}
          </>
        ) : null}
        <a href={home.canonicalUrl} target="_blank" rel="noopener noreferrer">
          {openListingLabel}
        </a>
      </p>
      {facts.beds != null ? <p>Beds {facts.beds}</p> : null}
      {facts.baths != null ? <p>Baths {facts.baths}</p> : null}
      {facts.sqft != null ? <p>Sqft {facts.sqft}</p> : null}
      {facts.lotSqft != null ? <p>Lot sqft {facts.lotSqft}</p> : null}
      {facts.hoaMonthlyCents != null ? <p>HOA monthly {formatMoney(facts.hoaMonthlyCents)}</p> : null}
      {facts.taxAnnualCents != null ? <p>Annual tax {formatMoney(facts.taxAnnualCents)}</p> : null}
      {facts.yearBuilt != null ? <p>Year built {facts.yearBuilt}</p> : null}
      {facts.daysOnMarket != null ? <p>Days on market {facts.daysOnMarket}</p> : null}
      {facts.propertyType ? <p>Property type {propertyPhrase(facts.propertyType)}</p> : null}
      {facts.status ? <p>Status {statusPhrase(facts.status)}</p> : null}
      {facts.parkingSpaces != null ? <p>Parking {facts.parkingSpaces}</p> : null}
      {facts.garage != null ? <p>Garage {facts.garage ? "Yes" : "No"}</p> : null}
      <p>{summaryHelper}</p>
      {facts.summary ? <p>{facts.summary}</p> : null}
      <p>
        {home.match.overall === "fail"
          ? (home.match.criteria.find((row) => row.result === "fail")?.label ?? "")
          : home.match.overall === "unknown"
            ? "Missing facts"
            : home.match.overall === "pass"
              ? "Meets criteria"
              : "No criteria set"}
      </p>
      <ul>
        {home.match.criteria.map((row) => (
          <li key={row.criterionId}>
            {row.label} {row.result}
            {row.result === "unknown" && home.can.editFacts ? (
              <a href={`/s/${searchId}/homes/${homeId}/edit`}>Enter this to score the home</a>
            ) : null}
          </li>
        ))}
      </ul>
      {home.brief ? (
        <ul>
          {home.brief.rules.map((rule) => (
            <li key={rule.key}>
              {rule.label}{" "}
              {rule.kind === "bonus"
                ? rule.result === "pass"
                  ? "Passes"
                  : ""
                : rule.result === "pass"
                  ? "Passes"
                  : rule.result === "fail"
                    ? "Rules it out"
                    : "Still unknown"}
            </li>
          ))}
        </ul>
      ) : null}
      {home.photos.length === 0 ? (
        <div data-placeholder="photo" />
      ) : (
        home.photos.map((photo) => (
          <div key={photo.id}>
            {/* Member-gated bytes. next/image would send the browser to the optimizer. */}
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img alt="" src={photo.url} />
            {photo.canDelete ? (
              <form action={deletePhotoAction}>
                <input type="hidden" name="searchId" value={searchId} />
                <input type="hidden" name="homeId" value={homeId} />
                <input type="hidden" name="photoId" value={photo.id} />
                <button className="danger" type="submit">
                  Delete
                </button>
              </form>
            ) : null}
          </div>
        ))
      )}
      {home.can.editFacts ? <a href={`/s/${searchId}/homes/${homeId}/edit`}>Edit</a> : null}
      {/* React text nodes escape the apostrophe in hasn't and haven't. */}
      <p dangerouslySetInnerHTML={{ __html: formatVoteLine(home.tally) }} />
      <ul>
        {home.votes.map((vote) => (
          <li key={vote.userId}>
            <p>
              {vote.displayName}
              {vote.formerMember ? " Former member" : null} {roleLabel(vote.role)}
            </p>
            <p>{vote.vote === "yes" ? "Yes" : vote.vote === "maybe" ? "Maybe" : "No"}</p>
            {vote.note ? <p>{vote.note}</p> : null}
          </li>
        ))}
      </ul>
      {home.householdNotes ? (
        <section>
          <h2>Household notes</h2>
          {home.can.addHouseholdNote ? (
            <form action={addHouseholdNoteAction} className="flex flex-col gap-1">
              <input type="hidden" name="searchId" value={searchId} />
              <input type="hidden" name="homeId" value={homeId} />
              <label htmlFor="household-note">{householdNoteHelper}</label>
              <textarea id="household-note" name="body" maxLength={2000} />
              <button type="submit" className="inline-flex h-11 min-h-11 min-w-11 items-center justify-center">
                Add note
              </button>
            </form>
          ) : null}
          <ul>
            {home.householdNotes.map((note) => (
              <li key={note.id}>
                <p>
                  {note.authorDisplayName}
                  {note.formerMember ? " Former member" : null} {roleLabel(note.authorRole)}
                </p>
                <p>{note.body}</p>
                {note.canEdit ? (
                  <form action={updateHouseholdNoteAction} className="flex flex-col gap-1">
                    <input type="hidden" name="searchId" value={searchId} />
                    <input type="hidden" name="homeId" value={homeId} />
                    <input type="hidden" name="noteId" value={note.id} />
                    <label htmlFor={`edit-note-${note.id}`}>Edit household note</label>
                    <textarea id={`edit-note-${note.id}`} name="body" maxLength={2000} defaultValue={note.body} />
                    <button type="submit" className="inline-flex h-11 min-h-11 min-w-11 items-center justify-center">
                      Save note
                    </button>
                  </form>
                ) : null}
                {note.canDelete ? (
                  <form action={deleteHouseholdNoteAction}>
                    <input type="hidden" name="searchId" value={searchId} />
                    <input type="hidden" name="homeId" value={homeId} />
                    <input type="hidden" name="noteId" value={note.id} />
                    <button type="submit" className="danger inline-flex h-11 min-h-11 min-w-11 items-center justify-center">
                      Delete note
                    </button>
                  </form>
                ) : null}
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      <section>
        <h2>Comments</h2>
        {home.can.comment ? (
          <form action={addCommentAction} className="flex flex-col gap-1">
            <input type="hidden" name="searchId" value={searchId} />
            <input type="hidden" name="homeId" value={homeId} />
            <label htmlFor="comment">Comment</label>
            <textarea id="comment" name="body" maxLength={2000} />
            <button type="submit" className="inline-flex h-11 min-h-11 min-w-11 items-center justify-center">
              Post comment
            </button>
          </form>
        ) : null}
        <ul>
          {home.comments.map((comment) => (
            <li key={comment.id}>
              <p>
                {comment.authorDisplayName}
                {comment.formerMember ? " Former member" : null} {roleLabel(comment.authorRole)}
              </p>
              <p>{comment.body}</p>
              {comment.canDelete ? (
                <form action={deleteCommentAction}>
                  <input type="hidden" name="searchId" value={searchId} />
                  <input type="hidden" name="homeId" value={homeId} />
                  <input type="hidden" name="commentId" value={comment.id} />
                  <button type="submit" className="danger inline-flex h-11 min-h-11 min-w-11 items-center justify-center">
                    Delete comment
                  </button>
                </form>
              ) : null}
            </li>
          ))}
        </ul>
      </section>
      <OfferPanel searchId={searchId} homeId={homeId} offer={home.offerIntent} can={home.can} />
      </div>
      <div className="vote-dock">
        <form action={setVoteAction} className="flex flex-col gap-2">
          <input type="hidden" name="searchId" value={searchId} />
          <input type="hidden" name="homeId" value={homeId} />
          <label htmlFor="vote-note">{voteNoteHelper}</label>
          {/* Return on a single-line input submits the first button and records Yes. */}
          <textarea id="vote-note" name="note" rows={1} maxLength={500} defaultValue={home.myVote?.note ?? ""} />
          <div className="flex flex-wrap gap-2">
            <button
              type="submit"
              name="vote"
              value="yes"
              aria-pressed={home.myVote?.vote === "yes"}
              className="inline-flex h-11 min-h-11 min-w-11 flex-1 items-center justify-center"
            >
              Yes
            </button>
            <button
              type="submit"
              name="vote"
              value="maybe"
              aria-pressed={home.myVote?.vote === "maybe"}
              className="inline-flex h-11 min-h-11 min-w-11 flex-1 items-center justify-center"
            >
              Maybe
            </button>
            <button
              type="submit"
              name="vote"
              value="no"
              aria-pressed={home.myVote?.vote === "no"}
              className="inline-flex h-11 min-h-11 min-w-11 flex-1 items-center justify-center"
            >
              No
            </button>
          </div>
        </form>
        {home.myVote ? (
          <form action={clearVoteAction}>
            <input type="hidden" name="searchId" value={searchId} />
            <input type="hidden" name="homeId" value={homeId} />
            <button type="submit" className="inline-flex h-11 min-h-11 min-w-11 items-center justify-center">
              {clearVoteLabel}
            </button>
          </form>
        ) : null}
      </div>
    </main>
  );
}
