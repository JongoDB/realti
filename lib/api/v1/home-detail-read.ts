import "server-only";
import { and, eq, sql } from "drizzle-orm";
import { formatPostalAddress } from "../../address";
import { isRole, type Role } from "../../authz";
import { readBrief } from "../../brief/commands";
import { effectiveBrief } from "../../brief/model";
import { briefFit } from "../../brief/score";
import { listingSiteName } from "../../copy";
import { detailCopy } from "../../copy/detail";
import { jurisdictionsCopy } from "../../copy/jurisdictions";
import { offersCopy, realtorRef } from "../../copy/rest";
import { getDb } from "../../db/client";
import { homes, photos } from "../../db/schema";
import { getHome, type HomeDetail } from "../../homes/commands";
import { cityLine, extrasHits, factRows, fitRows, pricePerSqftCents, shortDate, verdictRows } from "../../homes/detail-view";
import { gallerySlides, listingPhotos } from "../../homes/gallery";
import { emptyFacts, type Jurisdictions } from "../../jurisdictions/model";
import { getSearchName } from "../../members";
import { noRealtor } from "../../names";
import { confirmedByName, offerChips, offerPill, offerSteps } from "../../offers/status-view";
import { readHomeFacts } from "../../property-facts/read";
import { readSearchNativeNav } from "../../searches/native-nav";
import { readRenderPeople } from "../../searches/people";
import { listSearchSwitcher, redirectsHome } from "../../searches/switcher";
import { admitHomeDetail } from "./home-detail-admission";
import type { HomeDetailData } from "./home-detail-view-schema";

const denied = () => ({ ok: false as const, code: "not_found" as const });
const safeName = (name: string | null | undefined) => name?.trim().split(/\s+/)[0] || "Member";
const roleOrder: Record<Role, number> = { buyer: 0, partner: 1, family: 2, realtor: 3 };
type StoredHome = typeof homes.$inferSelect;

// These values remain inside the server reader. Final admission checks the
// current role and fence together with the home, independently of render cache.
async function currentHome(actor: string, searchId: string, homeId: string, role: Role) {
  const [home] = await getDb().select().from(homes).where(and(eq(homes.id, homeId), eq(homes.searchId, searchId),
    sql`exists (select 1 from searches where id = ${searchId}::uuid and deletion_request_id is null)`,
    sql`exists (select 1 from memberships where user_id = ${actor} and search_id = ${searchId}::uuid and removed_at is null and role = ${role})`,
  ));
  return home;
}
function contextOf(home: StoredHome) {
  return JSON.stringify([home.addressLine, home.city, home.state, home.zip, home.jurisdictionAddressKey,
    home.jurisdictionLookup, ...Object.keys(emptyFacts).map(key => home[key as keyof typeof emptyFacts])]);
}
function jurisdictionView(value: Jurisdictions, includeSchools: boolean): HomeDetailData["jurisdictions"] {
  const copy = jurisdictionsCopy;
  const rows: HomeDetailData["jurisdictions"]["rows"] = [
    { label: copy.state, value: value.jurisdictionState }, { label: copy.county, value: value.countyName },
    { label: copy.subdivision, value: value.countySubdivisionName },
    { label: copy.place, value: value.placeName ?? (value.lookup?.placeStatus === "not_in_place" && ["resolved", "partial"].includes(value.lookup.status) ? copy.notInPlace : null) },
  ];
  if (includeSchools) {
    const unified = value.unifiedSchoolDistrictName, elementary = value.elementarySchoolDistrictName, secondary = value.secondarySchoolDistrictName;
    if (unified) rows.push({ label: copy.unified, value: unified });
    if (elementary) rows.push({ label: copy.elementary, value: elementary });
    if (secondary) rows.push({ label: copy.secondary, value: secondary });
    if (!unified && !elementary && !secondary) rows.push({ label: copy.school, value: null });
    if (!unified && elementary && !secondary) rows.push({ label: copy.secondary, value: null });
    if (!unified && secondary && !elementary) rows.push({ label: copy.elementary, value: null });
  }
  rows.push({ label: copy.tract, value: value.censusTractGeoid });
  const source = value.lookup?.resolvedAt && ["resolved", "partial"].includes(value.lookup.status)
    ? { label: copy.source, url: value.lookup.sourceUrl, asOf: value.lookup.resolvedAt } : null;
  return { rows, source };
}
function actionsFor(home: HomeDetail, role: Role, hasAddress: boolean): HomeDetailData["actions"] {
  const path = `/s/${home.searchId}/homes/${home.id}`, household = role === "buyer" || role === "partner";
  const actions: HomeDetailData["actions"] = [{ key: "vote" }, { key: "comment" }];
  if (household) actions.push({ key: "household-note" }, { key: "add-photo" }, { key: "edit", href: `${path}/edit` });
  if (role !== "family") actions.push({ key: "plan", href: `/s/${home.searchId}/plan?homeId=${home.id}` });
  if (role !== "family" && (home.offerIntent || home.can.createOffer)) actions.push({ key: "offer", href: path });
  actions.push({ key: "listing", href: home.canonicalUrl });
  if (hasAddress) actions.push({ key: "copy-address" });
  actions.push({ key: "share" });
  if (home.can.deleteHome && !home.offerHistory.some(offer => ["sent", "acknowledged", "withdrawn"].includes(offer.status))) actions.push({ key: "remove" });
  return actions;
}

export async function readHomeDetail(actor: string | null, searchId: string, homeId: string) {
  const access = await admitHomeDetail(actor, searchId, homeId);
  if (!access.ok) return access;
  for (let attempt = 0; attempt < 2; attempt++) {
    const before = await currentHome(access.userId, searchId, homeId, access.role);
    if (!before) return denied();
    const [loaded, savedBrief, searchName, navigation, switcher, properties] = await Promise.all([
      getHome(access.userId, searchId, homeId), readBrief(searchId), getSearchName(searchId),
      readSearchNativeNav(searchId, access.role), listSearchSwitcher(access.userId),
      readHomeFacts(access.userId, searchId, homeId, { scheduled: false }).catch(() => null),
    ]);
    if (!loaded.ok) return loaded;
    if (searchName === null) return denied();
    const home = loaded.home;
    const uploaders = await getDb().select({ id: photos.id, userId: photos.uploadedByUserId }).from(photos)
      .where(eq(photos.homeId, homeId));
    const referenced = [access.userId, home.added.userId, ...home.votes.map(vote => vote.userId), ...home.comments.map(comment => comment.authorUserId),
      ...(home.householdNotes ?? []).map(note => note.authorUserId), ...uploaders.map(photo => photo.userId), ...(home.offerIntent?.acknowledgedByUserId ? [home.offerIntent.acknowledgedByUserId] : [])];
    const { people, members } = await readRenderPeople(searchId, referenced);
    const name = (userId: string) => safeName(people.get(userId)?.name);
    const current = await currentHome(access.userId, searchId, homeId, access.role);
    if (!current) return denied();
    const changedContext = contextOf(before) !== contextOf(current);
    if (changedContext && attempt === 0) continue;
    const propertyFacts = changedContext || !properties?.ok ? null : properties.value;
    const geography = changedContext ? { ...emptyFacts, lookup: null } : home.jurisdictions;
    const membersInOrder = [...members.values()].filter(member => !member.removedAt && isRole(member.role))
      .map(member => ({ userId: member.userId, role: member.role as Role, name: name(member.userId) }))
      .sort((a, b) => roleOrder[a.role] - roleOrder[b.role] || a.name.localeCompare(b.name));
    const realtorNames = membersInOrder.filter(member => member.role === "realtor").map(member => member.name).sort((a, b) => a.localeCompare(b));
    const waitingOn = realtorRef(realtorNames[0] ?? noRealtor, access.role === "realtor");
    const offer = home.offerIntent;
    const acknowledgedBy = offer?.acknowledgedByUserId ? name(offer.acknowledgedByUserId) : null;
    const confirmedBy = offer ? confirmedByName({ acknowledgedByUserId: offer.acknowledgedByUserId, acknowledgedByDisplayName: acknowledgedBy }, waitingOn, access.userId) : null;
    const offerView: HomeDetailData["offer"] = !offer ? null : {
      status: offer.status, priceCents: offer.offerPriceCents, chips: offerChips(offer), note: offer.note, ackNote: offer.ackNote,
      ackBy: offer.acknowledgedAt ? confirmedBy : null, pill: offerPill(offer, waitingOn, confirmedBy!),
      steps: offerSteps({ ...offer, acknowledgedByDisplayName: acknowledgedBy }, waitingOn, confirmedBy!, iso => iso ? shortDate(iso) : null),
      draftNote: offer.status === "draft" ? offersCopy.draftNote([
        "you", ...membersInOrder.filter(member => member.userId !== access.userId && (member.role === "buyer" || member.role === "partner")).map(member => member.name),
      ]) : null,
      disclaimer: detailCopy.offerDisclaimer(waitingOn.name),
    };
    const uploaderByPhoto = new Map(uploaders.map(photo => [photo.id, photo.userId]));
    const facts = home.facts, city = cityLine(facts), formattedAddress = formatPostalAddress(facts) || null;
    const brief = effectiveBrief(savedBrief), fit = home.brief ? briefFit(home.brief) : null;
    const site = listingSiteName(home.source);
    const thread = (items: typeof home.comments | NonNullable<typeof home.householdNotes>) => items.map(item => ({
      id: item.id, author: name(item.authorUserId), formerMember: item.formerMember, createdAt: item.createdAt, body: item.body,
      canDelete: item.canDelete, ...("canEdit" in item ? { canEdit: item.canEdit } : {}),
    }));
    return { ok: true as const,
      searchId, searchName, viewer: { userId: access.userId, name: name(access.userId), role: access.role }, nav: navigation.nav, allSearches: !redirectsHome(switcher.rows),
      home: { id: home.id, source: home.source, sourceUrl: home.sourceUrl, canonicalUrl: home.canonicalUrl, displayHost: home.displayHost,
        street: facts.addressLine?.trim() || city || detailCopy.untitledHome, cityLine: city, formattedAddress,
        priceCents: facts.priceCents, status: facts.status,
        stats: { beds: facts.beds, baths: facts.baths, sqft: facts.sqft, lotSqft: facts.lotSqft, yearBuilt: facts.yearBuilt, pricePerSqftCents: pricePerSqftCents(facts.priceCents, facts.sqft) },
        added: { name: home.added.userId === access.userId ? "you" : name(home.added.userId), formerMember: home.added.formerMember, createdAt: home.added.createdAt } },
      gallery: gallerySlides(listingPhotos(home), home.photos.map(photo => ({ ...photo, addedBy: name(uploaderByPhoto.get(photo.id) ?? "") }))),
      verdict: { rows: verdictRows({ members: membersInOrder, votes: home.votes.map(vote => ({ ...vote, displayName: name(vote.userId) })), viewerId: access.userId }), tally: home.tally, myVote: home.myVote },
      fit: fit && home.brief ? { summary: fit, rows: fitRows(brief, home.brief, { ...facts, traits: home.traits }), extras: extrasHits(home.brief) } : null,
      facts: { rows: factRows(facts, home.traits), readFrom: site ? detailCopy.readFrom(site, shortDate(home.added.createdAt)) : null },
      jurisdictions: jurisdictionView(geography, propertyFacts === null), propertyFacts, comments: thread(home.comments),
      ...((access.role === "buyer" || access.role === "partner") ? { householdNotes: thread(home.householdNotes ?? []) } : {}),
      ...(access.role !== "family" ? { offer: offerView } : {}), actions: actionsFor(home, access.role, formattedAddress !== null),
    } satisfies { ok: true } & HomeDetailData;
  }
  return denied();
}
