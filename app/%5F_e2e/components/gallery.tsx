"use client";

import { MessageCircle, MoreHorizontal, X } from "lucide-react";
import { useState, type ReactNode } from "react";
import { CardPhotos } from "@/components/realti/card-photos";
import { ConfirmDialog } from "@/components/realti/confirm-dialog";
import { FitMeter } from "@/components/realti/fit-meter";
import { HomeImage } from "@/components/realti/home-image";
import { PriceText } from "@/components/realti/price-text";
import { StatGrid } from "@/components/realti/stat-grid";
import { StatLine } from "@/components/realti/stat-line";
import { StatusPill } from "@/components/realti/status-pill";
import { VoteButtons } from "@/components/realti/vote-buttons";
import { VoteStack } from "@/components/realti/vote-stack";
import { VoteSummary } from "@/components/realti/vote-summary";
import { AvatarStack } from "@/components/ui/avatar-stack";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { SwitchRow } from "@/components/ui/switch";
import { ToggleChip } from "@/components/ui/toggle-chip";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import type { Fit } from "@/lib/brief/score";
import { homeCopy } from "@/lib/copy";
import type { ListVoter, VoteValue } from "@/lib/homes/collaborate";
import { gallerySlides } from "@/lib/homes/gallery";
import type { Source } from "@/lib/listings/parse-url";

// Off-host images: Playwright routes these to local pictures (tests/ui/components-gallery.spec.ts).
const images = {
  dogwood: "https://photos.zillowstatic.com/fp/realti-seed-dogwood-cc_ft_960.jpg",
  saddle: "https://ssl.cdn-redfin.com/photo/realti-seed/saddle-creek.jpg",
  brantley: "https://photos.zillowstatic.com/fp/realti-seed-brantley-cc_ft_960.jpg",
  realtor: "https://ap.rdcpix.com/realti-gallery-ranch.jpg",
  missing: "https://photos.zillowstatic.com/fp/realti-gallery-missing-cc_ft_960.jpg",
  cover: "/api/photos/00000000-0000-4000-8000-000000000001",
};

// A seeded listing gallery: the cover, then ".../realti-seed-<home>-<n>-cc_ft_960.jpg".
const seeded = (home: string, count: number) =>
  Array.from({ length: count }, (_, index) =>
    index === 0
      ? `https://photos.zillowstatic.com/fp/realti-seed-${home}-cc_ft_960.jpg`
      : `https://photos.zillowstatic.com/fp/realti-seed-${home}-${index + 1}-cc_ft_960.jpg`,
  );

// docs/specs/listing-gallery.md § Homes list cards, one state each.
const cardGalleries = [
  { label: "13 photos: 12, then the See all panel", street: "2210 Brantley Rd", slides: gallerySlides(seeded("brantley", 12), []), total: 13 },
  {
    label: "listing photos, then a household photo",
    street: "118 Dogwood Hollow Rd",
    slides: gallerySlides(seeded("dogwood", 2), [{ id: "pat-porch", url: images.cover, addedBy: "Pat", mine: false }]),
    total: 3,
  },
  {
    label: "a photo that fails to load is skipped",
    street: "23 Loose Shingle Ln",
    slides: gallerySlides([seeded("dogwood", 1)[0] ?? "", images.missing, ...seeded("dogwood", 3).slice(1)], []),
    total: 4,
  },
  { label: "one photo: no dots or buttons", street: "42 Saddle Creek Ln", slides: gallerySlides([images.saddle], []), total: 1 },
  {
    label: "every photo fails: the placeholder",
    street: "40 Empty Lot Rd",
    slides: gallerySlides([images.missing, images.missing.replace("missing", "missing-2")], []),
    total: 2,
  },
];

// Ids chosen so the avatar tints match the mockup's Bea, Pat, and Rae.
const bea = { userId: "member-a", name: "Bea", role: "buyer" } as const;
const pat = { userId: "member-b", name: "Pat", role: "partner" } as const;
const rae = { userId: "member-c", name: "Rae", role: "realtor" } as const;

function voted(person: Omit<ListVoter, "vote">, vote: VoteValue): ListVoter {
  return { ...person, vote };
}

const fit = (pass: number, fail: number, unknown: number): Fit => ({ pass, fail, unknown, total: pass + fail + unknown });

type PreviewHome = {
  street: string;
  address: string;
  source: Source;
  imageUrl: string | null;
  status: string;
  priceCents: number;
  beds: number;
  baths: number;
  sqft: number;
  lotSqft: number;
  fit: Fit;
  missLabel: string | null;
  voters: ListVoter[];
  myVote: VoteValue | null;
  comments: number;
};

// The four homes of docs/mockups/Main.dc.html, as listHomes returns them for Bea.
const mockupHomes: PreviewHome[] = [
  {
    street: "118 Dogwood Hollow Rd",
    address: "118 Dogwood Hollow Rd, Mooresville, NC 28115",
    source: "zillow",
    imageUrl: images.dogwood,
    status: "active",
    priceCents: 51_500_000,
    beds: 4,
    baths: 3,
    sqft: 3180,
    lotSqft: 91_476,
    fit: fit(7, 0, 0),
    missLabel: null,
    voters: [voted(bea, "yes"), voted(pat, "yes"), voted(rae, "maybe")],
    myVote: "yes",
    comments: 4,
  },
  {
    street: "42 Saddle Creek Ln",
    address: "42 Saddle Creek Ln, Salisbury, NC 28146",
    source: "redfin",
    imageUrl: images.saddle,
    status: "active",
    priceCents: 48_900_000,
    beds: 3,
    baths: 2.5,
    sqft: 2240,
    lotSqft: 60_984,
    fit: fit(6, 0, 1),
    missLabel: null,
    voters: [voted(pat, "maybe"), voted(rae, "yes")],
    myVote: null,
    comments: 1,
  },
  {
    street: "2210 Brantley Rd",
    address: "2210 Brantley Rd, China Grove, NC 28023",
    source: "zillow",
    imageUrl: images.brantley,
    status: "active",
    priceCents: 43_990_000,
    beds: 3,
    baths: 2,
    sqft: 1860,
    lotSqft: 52_272,
    fit: fit(7, 0, 0),
    missLabel: null,
    voters: [],
    myVote: null,
    comments: 0,
  },
  {
    street: "907 Old Mill Ct",
    address: "907 Old Mill Ct, Concord, NC 28025",
    source: "realtor",
    imageUrl: null,
    status: "pending",
    priceCents: 45_500_000,
    beds: 4,
    baths: 2.5,
    sqft: 2640,
    lotSqft: 26_136,
    fit: fit(5, 1, 1),
    missLabel: "Lot is under 1 acre",
    voters: [voted(bea, "no"), voted(pat, "maybe")],
    myVote: "no",
    comments: 2,
  },
];

function Section({ id, title, children }: { id: string; title: string; children: ReactNode }) {
  return (
    <section aria-labelledby={id} className="flex flex-col gap-4 rounded-card border border-line bg-surface p-4 lg:p-6">
      <h2 id={id} className="font-display text-[19px] font-bold tracking-[-0.02em]">
        {title}
      </h2>
      {children}
    </section>
  );
}

function State({ label, children, className }: { label: string; children: ReactNode; className?: string }) {
  return (
    <figure className={className}>
      <figcaption className="mb-2 text-[13px] text-muted">{label}</figcaption>
      {children}
    </figure>
  );
}

// A card composed from the shared components the way docs/mockups/Main.dc.html lays it out, to
// check them together. The real HomeCard ships with the homes list page.
function CardPreview({ home, layout }: { home: PreviewHome; layout: "phone" | "desktop" }) {
  const [vote, setVote] = useState(home.myVote);
  const voters = vote ? [voted(bea, vote), ...home.voters.filter((voter) => voter.userId !== bea.userId)] : home.voters;
  return (
    <article className="flex flex-col overflow-hidden rounded-card border border-line bg-surface">
      <HomeImage
        imageUrl={home.imageUrl}
        source={home.source}
        street={home.street}
        className="aspect-[16/10]"
      >
        <StatusPill status={home.status} className="absolute top-3 left-3" />
        {layout === "phone" ? (
          <button
            type="button"
            aria-label={`More actions for ${home.street}`}
            className="absolute top-[3px] right-[3px] flex size-11 items-center justify-center"
          >
            <span className="flex size-8 items-center justify-center rounded-full bg-surface/95 text-ink">
              <MoreHorizontal aria-hidden="true" className="size-[18px]" />
            </span>
          </button>
        ) : null}
      </HomeImage>
      <div className="px-4 pt-3.5 pb-4">
        <div className="flex items-start justify-between gap-3">
          <PriceText cents={home.priceCents} size="card" />
          <FitMeter fit={home.fit} />
        </div>
        <StatLine beds={home.beds} baths={home.baths} sqft={home.sqft} lotSqft={home.lotSqft} className="mt-1.5" />
        <p className="mt-1 truncate text-sm text-muted">{home.address}</p>
        {home.missLabel ? (
          <p className="mt-2 flex items-center gap-1.5 text-[13px] font-[550] text-no-text">
            {layout === "phone" ? <X aria-hidden="true" strokeWidth={2.4} className="size-3.5" /> : null}
            {layout === "phone" ? home.missLabel : homeCopy.ruledOut(home.missLabel)}
          </p>
        ) : null}
        <div className="my-3 h-px bg-chip" />
        {layout === "phone" && !vote ? (
          <div>
            <div className="mb-2.5 flex items-center justify-between">
              <span className="flex items-center gap-1.5 text-[13px] font-[650] text-brand">
                <span aria-hidden="true" className="size-[7px] rounded-full bg-brand" />
                Your turn to vote
              </span>
              <VoteSummary voters={voters} className="text-muted" />
            </div>
            <VoteButtons value={vote} onVote={setVote} variant="card" label={`Vote on ${home.street}`} />
          </div>
        ) : (
          <div className="flex items-center justify-between gap-2">
            <div className="flex min-w-0 items-center gap-3">
              <VoteStack voters={voters} />
              <VoteSummary voters={voters} className="whitespace-nowrap" />
            </div>
            {layout === "phone" ? (
              <span className="flex h-9 items-center gap-1.5 text-[13px] text-muted">
                <MessageCircle aria-hidden="true" className="size-4" />
                {home.comments}
                <span className="sr-only"> comments</span>
              </span>
            ) : !vote ? (
              <span className="flex h-7 items-center rounded-full bg-brand-tint px-2.5 text-xs font-[650] whitespace-nowrap text-brand">
                Your turn
              </span>
            ) : null}
          </div>
        )}
      </div>
    </article>
  );
}

function InteractiveVote() {
  const [vote, setVote] = useState<VoteValue | null>("yes");
  return (
    <State label="bar, interactive: press the chosen vote again to clear it">
      <VoteButtons value={vote} onVote={setVote} variant="bar" label="Interactive vote" />
      <p role="status" className="mt-2 text-sm text-muted">
        {vote ? `Voted ${vote}` : "No vote"}
      </p>
    </State>
  );
}

function ConfirmDemos() {
  const [outcome, setOutcome] = useState("Nothing confirmed yet");
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap gap-3">
        <ConfirmDialog
          title={homeCopy.removeTitle("118 Dogwood Hollow Rd")}
          body={homeCopy.removeBody}
          confirmLabel={homeCopy.removeConfirm}
          onConfirm={() =>
            new Promise<void>((resolve) => {
              window.setTimeout(() => {
                setOutcome("Removed 118 Dogwood Hollow Rd");
                resolve();
              }, 400);
            })
          }
          trigger={<Button variant="destructive">Remove this home</Button>}
        />
        <ConfirmDialog
          title={homeCopy.removeTitle("907 Old Mill Ct")}
          body={homeCopy.removeBody}
          confirmLabel={homeCopy.removeConfirm}
          formAction={async (formData) => {
            setOutcome(`Submitted home ${String(formData.get("homeId"))}`);
          }}
          fields={{ homeId: "old-mill" }}
          trigger={<Button variant="secondary">Remove with a form</Button>}
        />
        <ConfirmDialog
          title="Withdraw the request?"
          body="Rae stops seeing it as waiting on her."
          confirmLabel="Withdraw"
          onConfirm={() => Promise.reject(new Error("offline"))}
          trigger={<Button variant="secondary">Confirm that fails</Button>}
        />
      </div>
      <p role="status" className="text-sm text-muted">
        {outcome}
      </p>
    </div>
  );
}

function PrimitiveDemos() {
  const [types, setTypes] = useState<string[]>(["Single family"]);
  return (
    <div className="grid gap-6 lg:grid-cols-2">
      <State label="Select: a set value, then the placeholder">
        <div className="grid grid-cols-2 gap-2">
          <Select defaultValue="600000">
            <SelectTrigger aria-label="Maximum price">
              <SelectValue placeholder="No max" />
            </SelectTrigger>
            <SelectContent>
              {["400000", "500000", "600000", "700000"].map((value) => (
                <SelectItem key={value} value={value}>
                  ${Number(value).toLocaleString("en-US")}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Select>
            <SelectTrigger aria-label="Minimum price">
              <SelectValue placeholder="No min" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="100000">$100,000</SelectItem>
              <SelectItem value="200000">$200,000</SelectItem>
            </SelectContent>
          </Select>
        </div>
      </State>
      <State label="ToggleChip: on, then off">
        <div className="flex flex-wrap gap-2">
          {["Single family", "Townhouse", "Condo", "Multi-family", "Manufactured", "Land"].map((type) => (
            <ToggleChip
              key={type}
              pressed={types.includes(type)}
              onPressedChange={(on) => setTypes((list) => (on ? [...list, type] : list.filter((item) => item !== type)))}
            >
              {type}
            </ToggleChip>
          ))}
        </div>
      </State>
      <State label="SwitchRow: on with a description, then off">
        <div className="flex flex-col divide-y divide-line">
          <SwitchRow label="No HOA" description="Homes with an HOA are ruled out." defaultChecked />
          <SwitchRow label="Quiet road" />
        </div>
      </State>
      <State label="Tooltip and AvatarStack (hover an avatar)">
        <div className="flex items-center gap-6">
          <Tooltip>
            <TooltipTrigger asChild>
              <Button variant="secondary" size="sm">
                Hover me
              </Button>
            </TooltipTrigger>
            <TooltipContent>A tooltip repeats a fact</TooltipContent>
          </Tooltip>
          <AvatarStack
            items={[
              { id: bea.userId, name: bea.name, ring: "var(--color-yes)", label: "Bea voted yes" },
              { id: pat.userId, name: pat.name },
              { id: rae.userId, name: rae.name, ring: "var(--color-maybe)", label: "Rae voted maybe" },
            ]}
          />
          <AvatarStack size="md" items={[{ id: bea.userId, name: bea.name }, { id: pat.userId, name: pat.name }]} />
        </div>
      </State>
    </div>
  );
}

const statuses = ["active", "pending", "contingent", "sold", "off_market", "unsure"];

// Every shared home component (components/realti) and the new primitives, in every state.
// Not linked anywhere. Screenshot it at 390 and 1280 wide.
export function ComponentsGallery() {
  return (
    <main className="mx-auto flex w-full max-w-[1280px] flex-col gap-6 px-4 py-6 lg:px-8">
      <h1 className="font-display text-[34px] leading-[1.05] font-bold tracking-[-0.035em] lg:text-[40px]">
        Components gallery
      </h1>

      <Section id="cards" title="Cards (composed as in the mockups)">
        {/* Bleeds through the section's padding so each card is 358px wide at 390, as in the mockup. */}
        <div className="-mx-[17px] grid gap-[14px] lg:hidden">
          {mockupHomes.map((home) => (
            <CardPreview key={home.street} home={home} layout="phone" />
          ))}
        </div>
        <div className="hidden max-w-[908px] grid-cols-2 gap-5 lg:grid">
          {mockupHomes.map((home) => (
            <CardPreview key={home.street} home={home} layout="desktop" />
          ))}
        </div>
      </Section>

      <Section id="home-image" title="HomeImage">
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <State label="listing photo wins over the uploaded cover, credited">
            <HomeImage cover={images.cover} imageUrl={images.dogwood} source="zillow" street="118 Dogwood Hollow Rd" className="aspect-[16/10] rounded-control" />
          </State>
          <State label="uploaded cover, no listing photo: no credit">
            <HomeImage cover={images.cover} source="zillow" street="118 Dogwood Hollow Rd" className="aspect-[16/10] rounded-control" />
          </State>
          <State label="listing image, Image via Zillow">
            <HomeImage imageUrl={images.dogwood} source="zillow" street="118 Dogwood Hollow Rd" className="aspect-[16/10] rounded-control" />
          </State>
          <State label="listing image, Image via Redfin">
            <HomeImage imageUrl={images.saddle} source="redfin" street="42 Saddle Creek Ln" className="aspect-[16/10] rounded-control" />
          </State>
          <State label="listing image, Image via Realtor.com">
            <HomeImage imageUrl={images.realtor} source="realtor" street="2210 Brantley Rd" className="aspect-[16/10] rounded-control" />
          </State>
          <State label="listing image, credit off">
            <HomeImage imageUrl={images.brantley} source="zillow" street="2210 Brantley Rd" showCredit={false} className="aspect-[16/10] rounded-control" />
          </State>
          <State label="no image, family or realtor">
            <HomeImage source="realtor" street="907 Old Mill Ct" className="aspect-[16/10] rounded-control" />
          </State>
          <State label="no image, buyer or partner">
            <HomeImage source="realtor" street="907 Old Mill Ct" canAddPhoto className="aspect-[16/10] rounded-control" />
          </State>
          <State label="listing image fails to load: the placeholder">
            <HomeImage imageUrl={images.missing} source="zillow" street="15 Broken Link Way" canAddPhoto className="aspect-[16/10] rounded-control" />
          </State>
          <State label="a 96px thumbnail: image, then placeholder">
            <div className="flex gap-3">
              <HomeImage imageUrl={images.dogwood} source="zillow" street="118 Dogwood Hollow Rd" showCredit={false} className="size-24 rounded-control" />
              <HomeImage source="other" street="907 Old Mill Ct" className="size-24 rounded-control" />
            </div>
          </State>
        </div>
      </Section>

      <Section id="card-photos" title="CardPhotos">
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {cardGalleries.map((state) => (
            <State key={state.label} label={state.label}>
              <article aria-label={state.street} className="group/card overflow-hidden rounded-card border border-line bg-surface">
                <CardPhotos
                  slides={state.slides}
                  total={state.total}
                  street={state.street}
                  source="zillow"
                  href="#card-photos"
                  onOpen={() => undefined}
                  className="aspect-[16/10]"
                >
                  <StatusPill status="active" className="absolute top-3 left-3" />
                </CardPhotos>
                <p className="px-4 py-3 text-sm text-muted">{state.street}</p>
              </article>
            </State>
          ))}
        </div>
      </Section>

      <Section id="status-pill" title="StatusPill">
        <State label="overlay, on an image">
          <HomeImage imageUrl={images.brantley} source="zillow" street="2210 Brantley Rd" showCredit={false} className="h-24 rounded-control">
            <div className="absolute inset-0 flex flex-wrap content-start gap-2 bg-ink/20 p-3">
              {statuses.map((status) => (
                <StatusPill key={status} status={status} />
              ))}
            </div>
          </HomeImage>
        </State>
        <State label="tinted, on the home page">
          <div className="flex flex-wrap gap-2">
            {statuses.map((status) => (
              <StatusPill key={status} status={status} variant="tinted" />
            ))}
          </div>
        </State>
        <State label="no status: nothing">
          <div className="flex h-[26px] items-center text-sm text-muted">
            <StatusPill status={null} />
            (renders nothing)
          </div>
        </State>
      </Section>

      <Section id="price-text" title="PriceText">
        <div className="grid gap-4 sm:grid-cols-3">
          {(["card", "detail", "panel"] as const).map((size) => (
            <State key={size} label={size}>
              <div className="flex flex-col gap-2">
                <PriceText cents={51_500_000} size={size} />
                <PriceText cents={null} size={size} />
              </div>
            </State>
          ))}
        </div>
      </Section>

      <Section id="stat-line" title="StatLine">
        <State label="all four">
          <StatLine beds={4} baths={3} sqft={3180} lotSqft={91_476} />
        </State>
        <State label="half baths, no beds or lot">
          <StatLine beds={null} baths={2.5} sqft={2240} lotSqft={null} />
        </State>
        <State label="nothing entered: nothing">
          <div className="text-sm text-muted">
            <StatLine beds={null} baths={null} sqft={null} lotSqft={null} />
            (renders nothing)
          </div>
        </State>
      </Section>

      <Section id="stat-grid" title="StatGrid">
        <State label="all five (year built shows on desktop only)">
          <StatGrid beds={4} baths={3} sqft={3180} lotSqft={91_476} yearBuilt={1962} />
        </State>
        <State label="one of each, no sqft">
          <StatGrid beds={1} baths={1} sqft={null} lotSqft={43_560} />
        </State>
      </Section>

      <Section id="fit-meter" title="FitMeter">
        <div className="flex flex-wrap gap-8">
          <State label="all pass">
            <FitMeter fit={fit(7, 0, 0)} />
          </State>
          <State label="one unknown">
            <FitMeter fit={fit(6, 0, 1)} />
          </State>
          <State label="one fails">
            <FitMeter fit={fit(5, 1, 1)} />
          </State>
          <State label="many rules">
            <FitMeter fit={fit(16, 2, 4)} />
          </State>
          <State label="no brief: nothing">
            <div className="text-sm text-muted">
              <FitMeter fit={null} />
              (renders nothing)
            </div>
          </State>
        </div>
      </Section>

      <Section id="votes" title="VoteStack and VoteSummary">
        <div className="flex flex-col gap-3">
          {[
            [voted(bea, "yes"), voted(pat, "yes"), voted(rae, "maybe")],
            [voted(pat, "maybe"), voted(rae, "yes")],
            [voted(bea, "no"), voted(pat, "maybe")],
            [],
          ].map((voters, index) => (
            <div key={index} className="flex items-center gap-3">
              <VoteStack voters={voters} />
              <VoteSummary voters={voters} />
            </div>
          ))}
        </div>
      </Section>

      <Section id="vote-buttons" title="VoteButtons">
        <div className="grid gap-6 lg:grid-cols-2">
          {(["card", "bar"] as const).map((variant) => (
            <div key={variant} className="flex flex-col gap-4">
              {([null, "yes", "maybe", "no"] as const).map((value) => (
                <State key={String(value)} label={`${variant}, ${value ?? "no vote"}`}>
                  <VoteButtons value={value} onVote={() => {}} variant={variant} label={`${variant} ${value ?? "none"}`} />
                </State>
              ))}
              <State label={`${variant}, pending`}>
                <VoteButtons value="yes" onVote={() => {}} variant={variant} pending label={`${variant} pending`} />
              </State>
            </div>
          ))}
          <InteractiveVote />
        </div>
      </Section>

      <Section id="detail-header" title="Home page header (composed as in Detail)">
        <div className="flex flex-col">
          <div className="flex items-center gap-2.5 text-[13px] text-muted">
            <StatusPill status="active" variant="tinted" />
            <span>Added by Pat on Oct 11</span>
          </div>
          <PriceText cents={51_500_000} size="detail" className="mt-2.5" />
          <StatGrid beds={4} baths={3} sqft={3180} lotSqft={91_476} yearBuilt={1962} className="mt-3.5" />
          <p className="mt-3.5 text-base font-[550]">118 Dogwood Hollow Rd</p>
          <p className="text-[15px] text-muted">Mooresville, NC 28115</p>
          <div className="mt-6 border-t border-line pt-2.5">
            <p className="mb-2 text-[13px] font-semibold">{homeCopy.yourVote}</p>
            <VoteButtons value="yes" onVote={() => {}} variant="bar" label="Vote bar preview" />
          </div>
        </div>
      </Section>

      <Section id="confirm-dialog" title="ConfirmDialog">
        <ConfirmDemos />
      </Section>

      <Section id="primitives" title="Primitives">
        <PrimitiveDemos />
      </Section>
    </main>
  );
}
