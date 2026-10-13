import { notFound, redirect } from "next/navigation";
import { getSession } from "@/lib/auth";
import { requireMember } from "@/lib/authz";
import { acceptedCallbackUrl } from "@/lib/callback-url";
import { formatPostalAddress } from "@/lib/address";
import {
  clearVoteLabel,
  duplicateHomeCopy,
  factsYouEntered,
  formatVoteLine,
  homeStaysCopy,
  householdNoteHelper,
  offerEmailFailed,
  removeHomeLabel,
  summaryHelper,
  voteNoteHelper,
  yourVoteLine,
} from "@/lib/copy";
import { propertyPhrase, statusPhrase } from "@/lib/criteria/format";
import { pileName } from "@/lib/brief/score";
import { formatAcres } from "@/lib/brief/format";
import { getHome } from "@/lib/homes/commands";
import { addedLine } from "@/lib/homes/group-list";
import { roleLabel } from "@/lib/members";
import { formatMoney } from "@/lib/money";
import { HoldMenu } from "@/app/hold-menu";
import { deleteHomeAction, deletePhotoAction } from "../actions";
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
  const lead = [
    facts.beds != null ? `Beds ${facts.beds}` : null,
    facts.baths != null ? `Baths ${facts.baths}` : null,
    facts.sqft != null ? `Sqft ${facts.sqft}` : null,
    facts.lotSqft != null ? formatAcres(facts.lotSqft) : null,
  ].filter((part): part is string => part != null);
  const site = home.source === "zillow" ? "Zillow" : home.source === "redfin" ? "Redfin" : home.source === "realtor" ? "Realtor.com" : home.displayHost;
  const namedPile = pileName(home.brief?.pile ?? null);
  const postal = formatPostalAddress(facts);
  const keptForOffer = home.offerHistory.some(
    (item) => item.status === "sent" || item.status === "acknowledged" || item.status === "withdrawn",
  );
  const removeAction =
    home.can.deleteHome && !keptForOffer
      ? [
          {
            label: removeHomeLabel,
            danger: true as const,
            submit: { action: deleteHomeAction, fields: { searchId, homeId } },
          },
        ]
      : [];
  const factRows = [
    facts.addressLine ? ["Address", facts.addressLine] : null,
    facts.city ? ["City", facts.city] : null,
    facts.state ? ["State", facts.state] : null,
    facts.zip ? ["ZIP", facts.zip] : null,
    facts.priceCents != null ? ["Price", formatMoney(facts.priceCents)] : null,
    facts.beds != null ? ["Beds", String(facts.beds)] : null,
    facts.baths != null ? ["Baths", String(facts.baths)] : null,
    facts.sqft != null ? ["Sqft", String(facts.sqft)] : null,
    home.traits.stories != null ? ["Stories", String(home.traits.stories)] : null,
    facts.lotSqft != null ? ["Lot sqft", String(facts.lotSqft)] : null,
    facts.hoaMonthlyCents != null ? ["HOA monthly", formatMoney(facts.hoaMonthlyCents)] : null,
    facts.taxAnnualCents != null ? ["Annual tax", formatMoney(facts.taxAnnualCents)] : null,
    facts.yearBuilt != null ? ["Year built", String(facts.yearBuilt)] : null,
    facts.daysOnMarket != null ? ["Days on market", String(facts.daysOnMarket)] : null,
    facts.propertyType ? ["Property type", propertyPhrase(facts.propertyType)] : null,
    facts.status ? ["Status", statusPhrase(facts.status)] : null,
    facts.parkingSpaces != null ? ["Parking", String(facts.parkingSpaces)] : null,
    facts.garage != null ? ["Garage", facts.garage ? "Yes" : "No"] : null,
    facts.summary ? ["Summary", facts.summary] : null,
  ].filter((row): row is [string, string] => row != null);
  return (
    <main className="legacy mx-auto flex w-full max-w-[40rem] flex-col gap-3 pb-4">
      {query.duplicate === "1" ? <p>{duplicateHomeCopy}</p> : null}
      {query.error && query.error !== "offer_history_exists" ? <p>{query.error}</p> : null}
      {query.offerEmail === "failed" ? <p>{offerEmailFailed}</p> : null}
      <HoldMenu
        as="header"
        className="stage"
        label="Home actions"
        actions={[
          { label: `View on ${site}`, href: home.canonicalUrl, external: true },
          ...(postal ? [{ label: "Copy address", copy: postal }] : []),
          ...removeAction,
        ]}
      >
        <h1>{facts.addressLine ?? factsYouEntered}</h1>
        {facts.priceCents != null ? (
          <p className="ask">
            <span className="kicker sr-only">Price </span>
            <span className="price">{formatMoney(facts.priceCents)}</span>
          </p>
        ) : null}
        {lead.length > 0 ? (
          <p className="facts">
            {lead.map((part) => (
              <span key={part}>{part}</span>
            ))}
          </p>
        ) : null}
        <p>
          <a className="listing" href={home.canonicalUrl} target="_blank" rel="noopener noreferrer">
            {`View on ${site}`}
          </a>
        </p>
        <p>{addedLine(home.added.name, home.added.formerMember, home.added.createdAt)}</p>
      </HoldMenu>
      <p dangerouslySetInnerHTML={{ __html: yourVoteLine(home.myVote?.vote ?? null) }} />
      <p>{formatVoteLine(home.tally)}</p>
      {namedPile ? <p className="pile">{namedPile}</p> : null}
      {home.can.editFacts ? <a href={`/s/${searchId}/homes/${homeId}/edit`}>Edit</a> : null}
      {home.photos.length > 0 ? home.photos.map((photo) => (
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
        : null}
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
      <ul className="people">
        {home.votes.map((vote) => (
          <li key={vote.userId} className="person">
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
            <form action={addHouseholdNoteAction} className="sheet">
              <input type="hidden" name="searchId" value={searchId} />
              <input type="hidden" name="homeId" value={homeId} />
              <label htmlFor="household-note">{householdNoteHelper}</label>
              <textarea id="household-note" name="body" maxLength={2000} />
              <button type="submit" className="inline-flex h-11 min-h-11 min-w-11 items-center justify-center">
                Add note
              </button>
            </form>
          ) : null}
          <ul className="people">
            {home.householdNotes.map((note) => (
              <li key={note.id} className="person">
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
          <form action={addCommentAction} className="sheet">
            <input type="hidden" name="searchId" value={searchId} />
            <input type="hidden" name="homeId" value={homeId} />
            <label htmlFor="comment">Comment</label>
            <textarea id="comment" name="body" maxLength={2000} />
            <button type="submit" className="inline-flex h-11 min-h-11 min-w-11 items-center justify-center">
              Post comment
            </button>
          </form>
        ) : null}
        <ul className="people">
          {home.comments.map((comment) => (
            <li key={comment.id} className="person">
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
      {home.brief ? (
        <ul className="rules">
          {home.brief.rules.map((rule) => (
            <li
              key={rule.key}
              className={
                rule.kind === "required" && rule.result === "fail"
                  ? "miss"
                  : rule.result === "pass"
                    ? "pass"
                    : rule.kind === "required"
                      ? "unknown"
                      : "quiet"
              }
            >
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
      <section className="fact-sheet">
        <h2>{factsYouEntered}</h2>
        <dl>
          {factRows.map(([label, value]) => (
            <div className="fact-row" key={label}>
              <dt>{label}</dt>
              <dd>{value}</dd>
            </div>
          ))}
        </dl>
        <p className="hint">{summaryHelper}</p>
      </section>
      {home.match.criteria.length > 0 ? (
        <p className="person">
          {home.match.overall === "fail"
            ? (home.match.criteria.find((row) => row.result === "fail")?.label ?? "")
            : home.match.overall === "unknown"
              ? "Missing facts"
              : home.match.overall === "pass"
                ? "Meets criteria"
                : ""}
        </p>
      ) : null}
      <ul className="people">
        {home.match.criteria.map((row) => (
          <li key={row.criterionId} className="person">
            {row.label} {row.result}
            {row.result === "unknown" && home.can.editFacts ? (
              <a href={`/s/${searchId}/homes/${homeId}/edit`}>Enter this to score the home</a>
            ) : null}
          </li>
        ))}
      </ul>
      {home.can.deleteHome && (keptForOffer || query.error === "offer_history_exists") ? <p>{homeStaysCopy}</p> : null}
      {removeAction.length > 0 ? (
        <form className="remove-home" action={deleteHomeAction}>
          <input type="hidden" name="searchId" value={searchId} />
          <input type="hidden" name="homeId" value={homeId} />
          <button className="danger remove-home" type="submit">
            {removeHomeLabel}
          </button>
        </form>
      ) : null}
    </main>
  );
}
