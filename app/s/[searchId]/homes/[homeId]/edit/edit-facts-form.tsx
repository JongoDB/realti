"use client";

import { RefreshCw } from "lucide-react";
import { useRouter } from "next/navigation";
import { startTransition, useActionState, useEffect, useMemo, useRef, useState, useTransition, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { toast } from "@/components/ui/toaster";
import { listingSiteName } from "@/lib/copy";
import { addCopy, listingLimitMessage } from "@/lib/copy/add";
import { errorMessage } from "@/lib/errors";
import type { Source } from "@/lib/listings/parse-url";
import { cn } from "@/lib/utils";
import { previewListingAction, updateHomeAction } from "../../actions";
import { FactRows } from "../../fact-fields";
import {
  factNames,
  factsFromRead,
  noFields,
  replaceWithRead,
  uncertainFields,
  withTyped,
  type FactName,
  type Facts,
  type FactValues,
} from "../../fact-values";
import {
  ActionBar,
  BarAlert,
  LinkGlyph,
  LinkStatus,
  ListingPreview,
  pageColumn,
  ReadingCard,
  SubPageHeader,
  type LinkLine,
} from "../../listing-parts";

const receiptNames: Partial<Record<FactName, string>> = {
  price: "priceCents", hoa: "hoaMonthlyCents", tax: "taxAnnualCents",
  stories: "traits.stories", hvac: "traits.hvac", foundation: "traits.foundation",
  garageStalls: "traits.garageStalls", neighbors: "traits.neighbors", hoaPresence: "traits.hoa",
  subdivision: "traits.subdivision", jurisdiction: "traits.jurisdiction", carpet: "traits.carpet",
  road: "traits.road", outbuilding: "traits.outbuilding", fenced: "traits.fenced",
  finishedBasement: "traits.finishedBasement", appliances: "traits.appliances",
};

type Read =
  | { kind: "idle" }
  | { kind: "reading"; site: string }
  | { kind: "read"; site: string; notice?: string }
  | { kind: "refused"; message: string }
  | { kind: "failed"; code: string; retryAfter?: number };

// Edit facts (docs/specs/ui-overhaul.md § Sub-pages): the add page's rows for a saved home, the
// pasted link read-only, Read this listing again, and Save home.
export function EditFactsForm({
  searchId,
  homeId,
  link,
  source,
  initial,
  imageUrl,
  cover,
  focus = null,
  priceHidden: initialPriceHidden = false,
}: {
  searchId: string;
  homeId: string;
  link: string;
  source: Source;
  initial: FactValues;
  imageUrl: string | null;
  cover: string | null;
  // The fact to open and put the cursor in, from the home page's "Add" link on a fit row.
  focus?: FactName | null;
  // The stored listing price is withheld by its site's display switch (RLT-82a-2c).
  priceHidden?: boolean;
}) {
  const router = useRouter();
  const [priceHidden, setPriceHidden] = useState(initialPriceHidden);
  const [state, dispatch, saving] = useActionState(updateHomeAction, null);
  const [navigating, startNavigation] = useTransition();
  const [facts, setFacts] = useState<Facts>({ values: initial, read: noFields, uncertain: noFields });
  const initialValues = useRef({ ...initial });
  const rereadFields = useRef<ReadonlySet<FactName>>(noFields);
  const [patchFields, setPatchFields] = useState<ReadonlySet<FactName>>(new Set());
  const [receiptProofs, setReceiptProofs] = useState<ReadonlyMap<FactName, string>>(new Map());
  // At most one proof per form field: successive reads cannot grow an unbounded history.
  const receiptTokens = [...new Set(receiptProofs.values())];
  const readReceipt = receiptTokens.length === 1 ? receiptTokens[0] : receiptTokens.length ? JSON.stringify(receiptTokens) : null;
  const [revisedFields, setRevisedFields] = useState<ReadonlySet<string>>(new Set());
  const [read, setRead] = useState<Read>({ kind: "idle" });
  // null until the listing is read again. Only a re-read posts the image and gallery
  // (updateHomeAction), so a plain save keeps the stored ones. A refused page whose address came
  // from the link has no gallery to post.
  const [rereadImage, setRereadImage] = useState<string | null>(null);
  const [rereadPhotos, setRereadPhotos] = useState<string[] | null>(null);
  const readSeq = useRef(0);
  const site = listingSiteName(source);
  const home = `/s/${searchId}/homes/${homeId}`;

  useEffect(() => {
    if (!state?.ok) return;
    toast.success(addCopy.saved);
    startNavigation(() => router.push(`/s/${searchId}/homes/${state.homeId}`));
  }, [state, router, searchId]);

  const submitError = state && !state.ok ? state : null;
  const factError = useMemo(
    () => (submitError?.field ? { field: submitError.field, message: errorMessage(submitError.code) } : null),
    [submitError],
  );
  const busy = saving || navigating || Boolean(state?.ok);

  async function readAgain() {
    if (!site || read.kind === "reading") return;
    const seq = (readSeq.current += 1);
    setRead({ kind: "reading", site });
    let result: Awaited<ReturnType<typeof previewListingAction>>;
    try {
      result = await previewListingAction(searchId, link);
    } catch {
      if (seq === readSeq.current) setRead({ kind: "failed", code: "" });
      return;
    }
    if (seq !== readSeq.current) return;
    if (!result.ok) {
      setRead({ kind: "failed", code: result.code, ...("retryAfter" in result ? { retryAfter: result.retryAfter } : {}) });
      return;
    }
    if (!result.fetched) {
      setRead({ kind: "refused", message: result.message });
      return;
    }
    setRereadImage(result.imageUrl ?? "");
    setRereadPhotos(result.notice ? null : result.photoUrls);
    setPriceHidden(result.priceHidden === true);
    const incoming = factsFromRead(result.facts, result.traits);
    const uncertain = uncertainFields(result.uncertain);
    setFacts((current) => replaceWithRead(current, incoming, uncertain));
    const supplied = Object.keys(incoming) as FactName[];
    const receipt = "readReceipt" in result ? result.readReceipt : undefined;
    setReceiptProofs(proofs => {
      const next = new Map(proofs);
      for (const name of supplied) {
        if (typeof receipt === "string") next.set(name, receipt);
        else next.delete(name);
      }
      return next;
    });
    rereadFields.current = new Set([...rereadFields.current, ...supplied]);
    setPatchFields(current => new Set([...current, ...supplied]));
    setRevisedFields(current => {
      const next = new Set(current);
      for (const name of supplied) next.delete(receiptNames[name] ?? name);
      return next;
    });
    setRead({ kind: "read", site, notice: result.notice });
  }

  function changeFact(name: FactName, value: string) {
    setFacts(current => withTyped(current, name, value));
    setPatchFields(current => {
      const next = new Set(current);
      if (value === initialValues.current[name]) next.delete(name);
      else next.add(name);
      return next;
    });
    setRevisedFields(current => new Set([...current, receiptNames[name] ?? name]));
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const data = new FormData(event.currentTarget);
    // Compare with this form's initial snapshot, never the latest server row.
    for (const name of factNames) {
      if (!patchFields.has(name) && !rereadFields.current.has(name)) data.delete(name);
    }
    startTransition(() => dispatch(data));
  }

  let line: LinkLine = null;
  if (read.kind === "failed") {
    line = {
      kind: "error",
      text: read.code === "listing_read_rate" || read.code === "limit_unavailable"
        ? listingLimitMessage({ code: read.code, retryAfter: read.retryAfter })
        : errorMessage(read.code),
    };
  } else if (read.kind === "refused") line = { kind: "notice", text: read.message };
  else if (read.kind === "read") {
    line = read.notice ? { kind: "notice", text: read.notice } : { kind: "read", text: addCopy.read(read.site) };
  }
  const barError = submitError && !submitError.field ? submitError : null;
  const shownImage = rereadImage || imageUrl;

  return (
    <main className="flex min-h-dvh flex-col lg:min-h-[calc(100dvh-4rem)]">
      <form onSubmit={submit} className="flex flex-1 flex-col" noValidate>
        <input type="hidden" name="searchId" value={searchId} />
        <input type="hidden" name="homeId" value={homeId} />
        {readReceipt ? <input type="hidden" name="readReceipt" value={readReceipt} /> : null}
        <input type="hidden" name="revisedFields" value={JSON.stringify([...revisedFields])} />
        {rereadImage !== null ? <input type="hidden" name="imageUrl" value={rereadImage} /> : null}
        {rereadPhotos !== null ? <input type="hidden" name="photoUrls" value={JSON.stringify(rereadPhotos)} /> : null}
        <div className={cn(pageColumn, "flex-1")}>
          <SubPageHeader title={addCopy.editTitle} closeHref={home} />
          <div className="flex flex-col gap-3.5 px-4 pt-2.5 pb-2">
            <div>
              <p className="mb-1.5 text-sm leading-[18px] font-semibold">{addCopy.pastedLink}</p>
              <div className="flex h-[52px] items-center gap-2 rounded-[14px] border-[1.5px] border-line-strong bg-surface px-3">
                <LinkGlyph />
                <span className="min-w-0 flex-1 truncate text-base text-ink">{link}</span>
              </div>
              <LinkStatus id="pasted-link-status" line={line} />
              {site ? (
                <Button
                  type="button"
                  variant="secondary"
                  pending={read.kind === "reading"}
                  onClick={readAgain}
                  className="mt-2.5 w-full"
                >
                  {read.kind === "reading" ? null : <RefreshCw aria-hidden="true" className="size-4" />}
                  {addCopy.readAgain}
                </Button>
              ) : null}
            </div>

            {read.kind === "reading" ? (
              <ReadingCard site={read.site} />
            ) : (
              <ListingPreview values={facts.values} imageUrl={shownImage} cover={cover} source={source} priceHidden={priceHidden} />
            )}

            <FactRows
              values={facts.values}
              onChange={changeFact}
              readFrom={
                read.kind === "read" && !read.notice
                  ? { site: read.site, fields: facts.read, uncertain: facts.uncertain }
                  : undefined
              }
              error={factError}
              focus={focus}
            />
          </div>
        </div>

        <ActionBar>
          {barError ? <BarAlert>{errorMessage(barError.code)}</BarAlert> : null}
          <Button type="submit" pending={busy} className="h-[52px] w-full rounded-[14px] text-base font-[650]">
            {addCopy.save}
          </Button>
        </ActionBar>
      </form>
    </main>
  );
}
