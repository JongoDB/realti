"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  startTransition,
  useActionState,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  useTransition,
  type FormEvent,
} from "react";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle, SheetTrigger } from "@/components/ui/sheet";
import { Textarea } from "@/components/ui/textarea";
import { toast } from "@/components/ui/toaster";
import { listingSiteName } from "@/lib/copy";
import { addCopy, listingLimitMessage } from "@/lib/copy/add";
import { errorMessage } from "@/lib/errors";
import { postalFromListingUrl } from "@/lib/listings/address-match";
import { parseListingUrl, type Source } from "@/lib/listings/parse-url";
import { cn } from "@/lib/utils";
import { importHomesAction, previewListingAction, saveHomeAction } from "../actions";
import { FactRows } from "../fact-fields";
import {
  applyRead,
  dropRead,
  emptyFacts,
  factsFromRead,
  noFields,
  uncertainFields,
  withTyped,
  type FactName,
  type Facts,
  type FactValues,
} from "../fact-values";
import type { HomeFormState, ImportFormState } from "../form-state";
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
} from "../listing-parts";

const receiptNames: Partial<Record<FactName, string>> = {
  price: "priceCents", hoa: "hoaMonthlyCents", tax: "taxAnnualCents",
  stories: "traits.stories", hvac: "traits.hvac", foundation: "traits.foundation",
  garageStalls: "traits.garageStalls", neighbors: "traits.neighbors", hoaPresence: "traits.hoa",
  subdivision: "traits.subdivision", jurisdiction: "traits.jurisdiction", carpet: "traits.carpet",
  road: "traits.road", outbuilding: "traits.outbuilding", fenced: "traits.fenced",
  finishedBasement: "traits.finishedBasement", appliances: "traits.appliances",
};

// Where the link stands: nothing yet, a link Realti can't use, a link it keeps without reading,
// a read running, a read that came back (with the refused-page notice when the address came
// from the link), a read the site refused, or a read the server turned down.
type Read =
  | { kind: "idle" }
  | { kind: "invalid"; code: string }
  | { kind: "linkOnly" }
  | { kind: "reading"; site: string }
  | { kind: "read"; site: string; notice?: string }
  | { kind: "refused"; message: string }
  | { kind: "failed"; code: string; retryAfter?: number };

const readDelayMs = 400;

const noSubscription = () => () => {};
function clipboardReadable() {
  return typeof navigator !== "undefined" && typeof navigator.clipboard?.readText === "function";
}

export function AddHomeForm({ searchId, names }: { searchId: string; names: string[] }) {
  const router = useRouter();
  const [state, dispatch, saving] = useActionState(saveHomeAction, null);
  const [bulkState, dispatchBulk, importing] = useActionState(importHomesAction, null);
  const [navigating, startNavigation] = useTransition();

  const [link, setLink] = useState("");
  const [facts, setFacts] = useState<Facts>({ values: emptyFacts, read: noFields, uncertain: noFields });
  const factsNow = useRef(facts);
  const [receiptProofs, setReceiptProofs] = useState<ReadonlyMap<FactName, string>>(new Map());
  // At most one proof per form field: successive reads cannot grow an unbounded history.
  const receiptTokens = [...new Set(receiptProofs.values())];
  const readReceipt = receiptTokens.length === 1 ? receiptTokens[0] : receiptTokens.length ? JSON.stringify(receiptTokens) : null;
  const [revisedFields, setRevisedFields] = useState<ReadonlySet<string>>(new Set());
  const [read, setRead] = useState<Read>({ kind: "idle" });
  const [source, setSource] = useState<Source>("other");
  // The listing image and gallery from the last read. Editing the link drops them, so they never land
  // on another home. The gallery stays null unless the page itself was read (a refused page whose
  // address came from the link has none), so the home stays a Get listing photos candidate.
  const [imageUrl, setImageUrl] = useState("");
  const [photoUrls, setPhotoUrls] = useState<string[] | null>(null);
  // The read found a price its site's display switch withholds (RLT-82a-2c).
  const [priceHidden, setPriceHidden] = useState(false);
  const [revealed, setRevealed] = useState(false);
  // A save result stops showing once the link it was about changes.
  const [dismissed, setDismissed] = useState<HomeFormState>(null);
  const [bulkText, setBulkText] = useState("");
  const [bulkDismissed, setBulkDismissed] = useState<ImportFormState>(null);

  const linkNow = useRef("");
  const readSeq = useRef(0);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pasted = useRef(false);
  const linkInput = useRef<HTMLInputElement>(null);
  const focusFirstRow = useRef(false);
  const canPaste = useSyncExternalStore(noSubscription, clipboardReadable, () => false);

  useEffect(() => {
    return () => {
      if (timer.current) clearTimeout(timer.current);
    };
  }, []);

  useEffect(() => {
    if (!state) return;
    if (state.ok) {
      toast.success(addCopy.added);
      startNavigation(() => router.push(`/s/${searchId}/homes/${state.homeId}`));
    } else if (state.field === "url") {
      linkInput.current?.focus();
    }
  }, [state, router, searchId]);

  useEffect(() => {
    // The list shows the counts sentence, as before. Replace drops the sheet's history entry.
    if (bulkState?.ok) startNavigation(() => router.replace(bulkState.href));
  }, [bulkState, router]);

  const submitError = state && !state.ok && state !== dismissed ? state : null;
  const factError = useMemo(
    () =>
      submitError?.field && submitError.field !== "url"
        ? { field: submitError.field, message: errorMessage(submitError.code) }
        : null,
    [submitError],
  );
  const busy = saving || navigating || Boolean(state?.ok);

  function cancelPending() {
    // Any read still running answers for an older link now, and is dropped when it lands.
    readSeq.current += 1;
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
  }

  function applyIncoming(incoming: Partial<FactValues>, uncertain: ReadonlySet<FactName>, receipt: unknown) {
    const current = factsNow.current;
    const adopted = (Object.keys(incoming) as FactName[]).filter(name => !current.values[name].trim());
    const supplied = new Set(adopted.map(name => receiptNames[name] ?? name));
    setReceiptProofs(proofs => {
      const next = new Map(proofs);
      for (const name of adopted) {
        if (typeof receipt === "string") next.set(name, receipt);
        else next.delete(name);
      }
      return next;
    });
    // A fresh read may fill a value the person previously cleared. Values already
    // typed remain theirs, including values equal to this read's extraction.
    setRevisedFields(revisions => new Set([...revisions].filter(name => !supplied.has(name))));
    const next = applyRead(current, incoming, uncertain);
    factsNow.current = next;
    setFacts(next);
  }

  async function readLink(url: string, site: string, seq: number) {
    setRead({ kind: "reading", site });
    let result: Awaited<ReturnType<typeof previewListingAction>>;
    try {
      result = await previewListingAction(searchId, url);
    } catch {
      if (seq !== readSeq.current) return;
      setRevealed(true);
      setRead({ kind: "failed", code: "" });
      return;
    }
    // The race guard: a read lands only if the link is still the one it read. Otherwise its facts
    // and image belong to another link and are dropped.
    if (seq !== readSeq.current || linkNow.current.trim() !== url) return;
    setRevealed(true);
    if (!result.ok) {
      setRead({ kind: "failed", code: result.code, ...("retryAfter" in result ? { retryAfter: result.retryAfter } : {}) });
      return;
    }
    if (!result.fetched) {
      // A page for a different home fills nothing from the page. The address still comes from
      // the link when it has one (docs/specs/ui-overhaul.md § Add home), as for a refused page.
      const postal = postalFromListingUrl(url);
      if (!postal) {
        setRead({ kind: "refused", message: result.message });
        return;
      }
      const address = factsFromRead({ ...postal, state: postal.state ?? undefined, zip: postal.zip ?? undefined }, {});
      applyIncoming(address, noFields, "readReceipt" in result ? result.readReceipt : undefined);
      setRead({ kind: "read", site, notice: `${result.message} ${addCopy.addressFromLink}` });
      return;
    }
    setImageUrl(result.imageUrl ?? "");
    setPhotoUrls(result.notice ? null : result.photoUrls);
    setPriceHidden(result.priceHidden === true);
    const incoming = factsFromRead(result.facts, result.traits);
    const uncertain = uncertainFields(result.uncertain);
    applyIncoming(incoming, uncertain, "readReceipt" in result ? result.readReceipt : undefined);
    setRead({ kind: "read", site, notice: result.notice });
  }

  function evaluate(value: string) {
    cancelPending();
    const url = value.trim();
    if (!url) {
      setRead({ kind: "idle" });
      return;
    }
    const parsed = parseListingUrl(url);
    if (!parsed.ok) {
      setRead({ kind: "invalid", code: parsed.code });
      return;
    }
    setSource(parsed.source);
    const site = listingSiteName(parsed.source);
    if (!site) {
      setRevealed(true);
      setRead({ kind: "linkOnly" });
      return;
    }
    void readLink(url, site, readSeq.current);
  }

  // A paste reads at once; typing waits until it stops for 400ms.
  function changeLink(value: string, now: boolean) {
    const changed = value.trim() !== linkNow.current.trim();
    setLink(value);
    linkNow.current = value;
    // Repeating the same link may be refused by the member budget. Keep its
    // existing facts and gallery; only a different link invalidates the read.
    if (changed) {
      setReceiptProofs(new Map());
      setImageUrl("");
      setPhotoUrls(null);
      setPriceHidden(false);
      factsNow.current = dropRead(factsNow.current);
      setFacts(factsNow.current);
    }
    setDismissed(state);
    cancelPending();
    if (now || !value.trim()) {
      evaluate(value);
      return;
    }
    setRead({ kind: "idle" });
    timer.current = setTimeout(() => evaluate(value), readDelayMs);
  }

  async function pasteLink() {
    try {
      const text = (await navigator.clipboard.readText()).trim();
      if (text) changeLink(text, true);
      else linkInput.current?.focus();
    } catch {
      // Not allowed: the person can still paste into the field.
      linkInput.current?.focus();
    }
  }

  function clearLink() {
    changeLink("", true);
    linkInput.current?.focus();
  }

  function changeFact(name: FactName, value: string) {
    factsNow.current = withTyped(factsNow.current, name, value);
    setFacts(factsNow.current);
    setRevisedFields(current => new Set([...current, receiptNames[name] ?? name]));
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || !ready) return;
    const data = new FormData(event.currentTarget);
    startTransition(() => dispatch(data));
  }

  function submitBulk(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (importing || navigating) return;
    const data = new FormData(event.currentTarget);
    startTransition(() => dispatchBulk(data));
  }

  const linkError = submitError?.field === "url" ? errorMessage(submitError.code) : null;
  let line: LinkLine = { kind: "helper", text: addCopy.linkHelper };
  if (linkError) line = { kind: "error", text: linkError };
  else if (read.kind === "invalid") line = { kind: "error", text: errorMessage(read.code) };
  else if (read.kind === "failed") {
    line = {
      kind: "error",
      text: read.code === "listing_read_rate" || read.code === "limit_unavailable"
        ? listingLimitMessage({ code: read.code, retryAfter: read.retryAfter })
        : errorMessage(read.code),
    };
  } else if (read.kind === "reading") line = null;
  else if (read.kind === "linkOnly") line = { kind: "link", text: addCopy.linkOnly };
  else if (read.kind === "refused") line = { kind: "notice", text: read.message };
  else if (read.kind === "read") {
    line = read.notice ? { kind: "notice", text: read.notice } : { kind: "read", text: addCopy.read(read.site) };
  }

  const showFacts = revealed || factError !== null;
  // Once a usable link is in, its read (or "saved as a link") brings the rows up by itself.
  const offerByHand = !link.trim() || read.kind === "invalid";
  const barError = submitError && !submitError.field ? submitError : null;
  const bulkError = bulkState && !bulkState.ok && bulkState !== bulkDismissed ? errorMessage(bulkState.code) : null;
  const filled = link.length > 0;
  // A link is required even when facts are entered by hand. Keep the unavailable
  // button focusable and explain what is missing.
  const ready = link.trim() !== "";

  return (
    <Sheet>
      <main className="flex min-h-dvh flex-col lg:min-h-[calc(100dvh-4rem)]">
        <form onSubmit={submit} className="flex flex-1 flex-col" noValidate>
          <input type="hidden" name="searchId" value={searchId} />
          <input type="hidden" name="url" value={link.trim()} />
          <input type="hidden" name="imageUrl" value={imageUrl} />
          {readReceipt ? <input type="hidden" name="readReceipt" value={readReceipt} /> : null}
          <input type="hidden" name="revisedFields" value={JSON.stringify([...revisedFields])} />
          {photoUrls ? <input type="hidden" name="photoUrls" value={JSON.stringify(photoUrls)} /> : null}
          <div className={cn(pageColumn, "flex-1")}>
            <SubPageHeader title={addCopy.title} closeHref={`/s/${searchId}`} />
            <div className="flex flex-col gap-3.5 px-4 pt-2.5 pb-2">
              <div>
                <label htmlFor="listing-link" className="mb-1.5 block text-sm leading-[18px] font-semibold">
                  {addCopy.linkLabel}
                </label>
                <div
                  className={cn(
                    "flex h-[52px] items-center gap-2 rounded-[14px] border-[1.5px] bg-surface pr-1.5 pl-3 transition-colors duration-150 focus-within:border-brand",
                    filled ? "border-brand" : "border-line-strong",
                    (linkError || read.kind === "invalid") && "border-no focus-within:border-no",
                  )}
                >
                  <LinkGlyph />
                  <input
                    id="listing-link"
                    ref={linkInput}
                    value={link}
                    type="url"
                    inputMode="url"
                    autoCapitalize="off"
                    autoCorrect="off"
                    autoComplete="off"
                    spellCheck={false}
                    aria-describedby="listing-link-status"
                    aria-invalid={Boolean(linkError) || read.kind === "invalid" || undefined}
                    onPaste={() => {
                      pasted.current = true;
                    }}
                    onChange={(event) => {
                      const now = pasted.current;
                      pasted.current = false;
                      changeLink(event.target.value, now);
                    }}
                    // Show the start of a long link once the field is left, as the mockup does.
                    onBlur={(event) => {
                      event.currentTarget.scrollLeft = 0;
                    }}
                    onKeyDown={(event) => {
                      // Enter reads the link now instead of adding the home.
                      if (event.key !== "Enter") return;
                      event.preventDefault();
                      if (timer.current) evaluate(link);
                    }}
                    className="h-full min-w-0 flex-1 bg-transparent text-base text-ink outline-none focus-visible:outline-none"
                  />
                  {filled || canPaste ? (
                    <button
                      type="button"
                      onClick={filled ? clearLink : pasteLink}
                      className="relative h-10 shrink-0 rounded-[10px] bg-chip px-3 text-sm font-semibold text-ink transition-colors duration-150 after:absolute after:inset-x-0 after:-inset-y-0.5 hover:bg-line"
                    >
                      {filled ? addCopy.clear : addCopy.paste}
                    </button>
                  ) : null}
                </div>
                <LinkStatus id="listing-link-status" line={line} />
              </div>

              {read.kind === "reading" ? <ReadingCard site={read.site} /> : null}
              {read.kind === "read" || (read.kind === "failed" && photoUrls !== null) ? (
                <ListingPreview values={facts.values} imageUrl={imageUrl || null} source={source} priceHidden={priceHidden} />
              ) : null}

              {showFacts ? (
                <FactRows
                  values={facts.values}
                  onChange={changeFact}
                  // An address from the link was not read from the page, so it carries no site tag.
                  readFrom={
                    read.kind === "read" && !read.notice
                      ? { site: read.site, fields: facts.read, uncertain: facts.uncertain }
                      : undefined
                  }
                  error={factError}
                  firstRowRef={(element) => {
                    if (element && focusFirstRow.current) {
                      focusFirstRow.current = false;
                      element.focus();
                    }
                  }}
                />
              ) : offerByHand ? (
                <button
                  type="button"
                  onClick={() => {
                    focusFirstRow.current = true;
                    setRevealed(true);
                  }}
                  className="-my-1 inline-flex min-h-11 items-center self-start px-1 text-sm font-semibold text-brand hover:text-brand-strong"
                >
                  {addCopy.byHand}
                </button>
              ) : null}

              <p className="mx-1 mb-2 text-[13px] leading-[1.45] text-muted">
                {addCopy.severalLead}{" "}
                <SheetTrigger asChild>
                  <button
                    type="button"
                    className="relative font-semibold text-brand underline underline-offset-2 after:absolute after:-inset-x-1 after:-inset-y-3.5 hover:text-brand-strong"
                  >
                    {addCopy.severalLink}
                  </button>
                </SheetTrigger>
              </p>
            </div>
          </div>

          <ActionBar>
            {barError ? (
              <BarAlert>
                {barError.code === "duplicate_home" && barError.homeId ? (
                  <>
                    {addCopy.duplicate}{" "}
                    <Link href={`/s/${searchId}/homes/${barError.homeId}`} className="font-semibold text-no-text underline">
                      {addCopy.openIt}
                    </Link>
                  </>
                ) : (
                  errorMessage(barError.code)
                )}
              </BarAlert>
            ) : null}
            <Button
              type="submit"
              pending={busy}
              aria-disabled={busy || !ready || undefined}
              aria-describedby={ready ? undefined : "add-home-needs"}
              onClick={ready ? undefined : (event) => event.preventDefault()}
              className="h-[52px] w-full rounded-[14px] text-base font-[650]"
            >
              {addCopy.submit}
            </Button>
            {ready ? null : (
              <p id="add-home-needs" className="mt-2 text-center text-xs text-muted">
                {addCopy.needsSomething}
              </p>
            )}
            {names.length > 0 ? (
              <p className="mt-2 text-center text-xs text-muted">{addCopy.willSee(names)}</p>
            ) : null}
          </ActionBar>
        </form>
      </main>

      <SheetContent>
        <SheetHeader>
          <SheetTitle>{addCopy.bulkTitle}</SheetTitle>
          <SheetDescription>{addCopy.bulkHelper}</SheetDescription>
        </SheetHeader>
        <form onSubmit={submitBulk} className="flex flex-col gap-2 px-5 pb-5 md:p-0" noValidate>
          <input type="hidden" name="searchId" value={searchId} />
          <Label htmlFor="links" className="mt-2 md:mt-0">
            {addCopy.bulkLabel}
          </Label>
          <Textarea
            id="links"
            name="links"
            rows={8}
            value={bulkText}
            placeholder={addCopy.bulkPlaceholder}
            autoCapitalize="off"
            autoCorrect="off"
            spellCheck={false}
            aria-invalid={Boolean(bulkError) || undefined}
            aria-describedby={bulkError ? "links-error" : undefined}
            onChange={(event) => {
              setBulkText(event.target.value);
              setBulkDismissed(bulkState);
            }}
            className="min-h-40"
          />
          {bulkError ? (
            <p id="links-error" role="alert" className="text-[13px] font-[550] text-no-text">
              {bulkError}
            </p>
          ) : null}
          <Button type="submit" pending={importing || navigating} className="mt-2 h-12 w-full">
            {addCopy.bulkSubmit}
          </Button>
        </form>
      </SheetContent>
    </Sheet>
  );
}
