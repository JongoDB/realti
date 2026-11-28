"use client";

import Link from "next/link";
import { startTransition, useEffect, useOptimistic, useRef, useState, type ReactNode } from "react";
import { SearchSwitcher } from "@/components/realti/search-switcher";
import type { SearchSwitcherData } from "@/lib/searches/switcher-types";
import { EmptyState } from "@/components/realti/empty-state";
import { HomeCard, pendingRemoval, type CardHome } from "@/components/realti/home-card";
import { Button } from "@/components/ui/button";
import { toast } from "@/components/ui/toaster";
import { selectHomesCopy } from "@/lib/copy/select-homes";
import { HomeSelectionBar, useHomeSelection } from "./home-selection";
import { listCopy, type ListPile } from "@/lib/copy/list";
import { errorMessage } from "@/lib/errors";
import type { VoteValue } from "@/lib/homes/collaborate";
import type { HomeListItem, HomeSaver } from "@/lib/homes/commands";
import { groupHomes } from "@/lib/homes/group-list";
import { cn } from "@/lib/utils";
import { quickVoteAction } from "./homes/[homeId]/actions";
import { FiltersSheet, type FilterDraft } from "./filters-sheet";
import { GetStarted, type GetStartedSteps } from "./get-started";
import { HouseholdRail, type RailMember } from "./household-rail";
import { ListingPhotosNotice } from "./listing-photos-notice";
import {
  emptyFilters,
  listCounts,
  listPiles,
  serializeListState,
  shownPile,
  toVoteCounts,
  visibleHomes,
  withVote,
  type ListState,
  type Viewer,
} from "./list-view";
import { SortMenu } from "./sort-menu";

// Replaces the list's query string without a navigation. While a sheet's own history entry is
// current (components/ui/sheet.tsx), its close is about to go Back, so wait for that first;
// replacing now would rewrite the sheet's entry and Back would restore the old URL.
function replaceQuery(path: string, query: string) {
  const url = query ? `${path}?${query}` : path;
  const write = () => {
    if (`${window.location.pathname}${window.location.search}` !== url) window.history.replaceState(null, "", url);
  };
  const state = window.history.state as { realtiSheet?: unknown } | null;
  if (state?.realtiSheet) {
    window.addEventListener("popstate", () => window.setTimeout(write, 0), { once: true });
    return;
  }
  write();
}

function SearchIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className="size-[18px] shrink-0 text-muted">
      <circle cx="11" cy="11" r="7.5" />
      <path d="m20.5 20.5-4.2-4.2" />
    </svg>
  );
}

// The bulk import's counts sentence (app/s/[searchId]/page.tsx reads it as the notice).
const noticeParam = "list";

const gridClass = "grid gap-3.5 sm:grid-cols-[repeat(auto-fill,minmax(min(100%,340px),1fr))] lg:gap-5";

export type HomesListProps = {
  searchId: string;
  searchName: string;
  switcher: SearchSwitcherData;
  homes: HomeListItem[];
  savers: HomeSaver[];
  viewer: Viewer;
  // Listing-site homes whose gallery Get listing photos can still read; 0 hides the notice.
  missingPhotos: number;
  briefActive: boolean;
  briefChips: string[];
  // False while the starter brief stands in for one the buyer hasn't saved.
  briefSaved: boolean;
  buyerName: string | null;
  members: RailMember[];
  getStarted: GetStartedSteps | null;
  initial: ListState;
  notice: string | null;
};

// The homes list (docs/specs/ui-overhaul.md § Homes list; docs/mockups/Main.dc.html below lg,
// DesktopHomes.dc.html from lg). The search, piles, sort, and filters run here against the
// whole list, and stay in the URL. Votes from a card show at once and roll back on failure.
export function HomesList(props: HomesListProps) {
  const { searchId, viewer, briefActive } = props;
  const agentHref = viewer.role !== "realtor" && props.members.some((member) => member.role === "realtor") ? `/s/${searchId}/members` : null;
  const [state, setState] = useState(props.initial);
  // A navigation to this list with other params (a tab, a link) resets what it shows.
  const initialQuery = serializeListState(props.initial);
  const [appliedQuery, setAppliedQuery] = useState(initialQuery);
  if (initialQuery !== appliedQuery) {
    setAppliedQuery(initialQuery);
    setState(props.initial);
  }

  const [homes, applyVote] = useOptimistic(
    props.homes,
    (current: HomeListItem[], change: { homeId: string; vote: VoteValue | null }) =>
      withVote(current, change.homeId, viewer, change.vote),
  );

  const query = serializeListState(state);
  const written = useRef(initialQuery);
  useEffect(() => {
    if (written.current === query) return;
    written.current = query;
    replaceQuery(window.location.pathname, query);
  }, [query]);

  // A bulk import lands here as ?list=<counts sentence> (importHomesAction). The sentence shows
  // until the person leaves the list, and leaves the URL at once, so a reload or a copied link
  // doesn't repeat it. A later import's sentence replaces it.
  const [notice, setNotice] = useState(props.notice);
  const [seenNotice, setSeenNotice] = useState(props.notice);
  if (props.notice !== seenNotice) {
    setSeenNotice(props.notice);
    if (props.notice) setNotice(props.notice);
  }
  useEffect(() => {
    if (!props.notice) return;
    const url = new URL(window.location.href);
    if (!url.searchParams.has(noticeParam)) return;
    url.searchParams.delete(noticeParam);
    replaceQuery(url.pathname, url.searchParams.toString());
  }, [props.notice]);

  useEffect(() => {
    const removed = pendingRemoval.current;
    if (removed && !props.homes.some((home) => home.id === removed.id)) {
      pendingRemoval.current = null;
      toast(listCopy.card.removed(removed.street));
    }
  }, [props.homes]);

  function update(patch: Partial<ListState>) {
    setState((current) => ({ ...current, ...patch }));
  }

  function vote(home: CardHome, next: VoteValue | null, undoing = false) {
    const previous = home.myVote;
    startTransition(async () => {
      applyVote({ homeId: home.id, vote: next });
      // A failure rolls the card back: the optimistic vote ends with this transition.
      const result = await quickVoteAction(searchId, home.id, next).catch(() => ({ ok: false as const, code: null }));
      if (!result.ok) {
        toast.error(errorMessage(result.code));
        return;
      }
      if (undoing) return;
      toast(next ? listCopy.card.voted(next) : listCopy.card.cleared, {
        action: { label: listCopy.card.undo, onClick: () => vote({ ...home, myVote: next }, previous, true) },
      });
    });
  }

  const pile = shownPile(state.view, briefActive);
  // On phone the chips scroll sideways: keep the chosen one in view, from a link too.
  const chipRow = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const row = chipRow.current;
    const chosen = row?.querySelector<HTMLElement>('[aria-pressed="true"]');
    if (!row || !chosen) return;
    const left = chosen.offsetLeft - row.offsetLeft;
    if (left < row.scrollLeft || left + chosen.offsetWidth > row.scrollLeft + row.clientWidth) {
      row.scrollTo({ left: Math.max(0, left - 16) });
    }
  }, [pile]);
  const shown = visibleHomes(homes, state, briefActive);
  const groups = state.group ? groupHomes(shown, state.group) : null;
  const selectButton = useRef<HTMLButtonElement>(null);
  const selection = useHomeSelection(groups ? groups.flatMap((group) => group.homes) : shown, selectButton);
  const canSelect = viewer.role === "buyer" || viewer.role === "partner";
  const counts = listCounts(homes, state, briefActive);
  const waiting = homes.filter((home) => home.myVote == null).length;
  const hasHomes = homes.length > 0;
  const piles = listPiles.filter((key) => briefActive || key === "all" || key === "turn");
  const narrowed = state.q.trim() !== "" || JSON.stringify(state.filters) !== JSON.stringify(emptyFilters);
  // The first two cards on screen load their cover at once (docs/specs/listing-gallery.md § Homes
  // list cards, Loading).
  const first = new Set((groups ? groups.flatMap((group) => group.homes) : shown).slice(0, 2).map((home) => home.id));

  function countFor(draft: FilterDraft) {
    return visibleHomes(homes, { ...state, filters: draft.filters }, briefActive).length;
  }

  function clearAll() {
    update({ q: "", view: "all", filters: emptyFilters });
  }

  const cards = (list: HomeListItem[]) => (
    <div className={gridClass}>
      {list.map((home) => (
        <HomeCard
          key={home.id}
          home={home}
          searchId={searchId}
          role={viewer.role}
          agentHref={agentHref}
          onVote={vote}
          onSelect={canSelect ? () => selection.enter(home.id) : undefined}
          selection={selection.active ? {
            checked: selection.selected.includes(home.id),
            focus: selection.focusId === home.id,
            focused: selection.focused,
            toggle: () => selection.toggle(home.id),
          } : undefined}
          priority={first.has(home.id)}
          // A re-sort or a filter shows each card from its cover again.
          resetKey={query}
        />
      ))}
    </div>
  );

  let results: ReactNode;
  if (!hasHomes) {
    // Every role can add a home, family included (docs/specs/family-role.md).
    results = (
      <EmptyState
        title={listCopy.empty.title}
        variant="card"
        action={
          <Button asChild>
            <Link href={`/s/${searchId}/homes/new`}>{listCopy.empty.add}</Link>
          </Button>
        }
      >
        {listCopy.empty.body}
      </EmptyState>
    );
  } else if (shown.length === 0 && pile === "turn" && !narrowed) {
    results = (
      <EmptyState title={listCopy.empty.caughtUpTitle} variant="card">
        {listCopy.empty.caughtUpBody}
      </EmptyState>
    );
  } else if (shown.length === 0) {
    results = (
      <EmptyState
        title={listCopy.empty.filteredTitle}
        variant="card"
        action={
          <Button variant="secondary" onClick={clearAll}>
            {listCopy.empty.clear}
          </Button>
        }
      >
        {listCopy.empty.filteredBody}
      </EmptyState>
    );
  } else if (groups) {
    results = (
      <div className="flex flex-col gap-6">
        {groups.map((group) => (
          <section key={`${group.key}:${group.title}`} aria-label={group.title}>
            <h2 className="mb-3 font-display text-[19px] leading-tight font-bold tracking-[-0.02em] text-ink">{group.title}</h2>
            {cards(group.homes)}
          </section>
        ))}
      </div>
    );
  } else {
    results = cards(shown);
  }

  return (
    <div data-home-selecting={selection.active ? "true" : undefined}>
      <div className="px-4 lg:flex lg:flex-wrap lg:items-end lg:justify-between lg:gap-4 lg:px-0">
        <div>
          <SearchSwitcher searchId={props.searchId} searchName={props.searchName} data={props.switcher}
            label={listCopy.switchSearch(props.searchName)} className="mb-1 max-w-full lg:hidden" />
          <div className="flex items-baseline justify-between gap-3">
            <h1
              id="homes-title"
              tabIndex={-1}
              className="font-display text-[34px] leading-[1.05] font-bold tracking-[-0.035em] text-ink focus:outline-none lg:text-[40px]"
            >
              {listCopy.title}
            </h1>
            <span className="text-sm text-muted tabular-nums lg:hidden">{listCopy.saved(homes.length)}</span>
          </div>
          <p className="mt-1.5 hidden text-[15px] text-muted lg:block">{listCopy.summary(homes.length, waiting)}</p>
        </div>
        {hasHomes ? (
          <search className="flex gap-2 pt-4 lg:flex-wrap lg:pt-0">
            <label className="flex h-11 min-w-0 flex-1 items-center gap-2 rounded-control border border-line-strong bg-surface px-3 focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-brand lg:w-[300px] lg:flex-none">
              <SearchIcon />
              <span className="sr-only">{listCopy.search.label}</span>
              <input
                type="search"
                name="q"
                value={state.q}
                autoComplete="off"
                placeholder={listCopy.search.placeholder}
                onChange={(event) => update({ q: event.target.value })}
                onKeyDown={(event) => {
                  if (selection.active && event.key === "Escape") {
                    event.preventDefault();
                    event.stopPropagation();
                    update({ q: "" });
                  }
                }}
                className="min-w-0 flex-1 bg-transparent text-base text-ink outline-none placeholder:text-muted lg:text-[15px]"
              />
            </label>
            <FiltersSheet
              filters={state.filters}
              group={state.group}
              savers={props.savers}
              countFor={countFor}
              onApply={(draft) => update({ filters: draft.filters, group: draft.group })}
            />
            {canSelect && shown.length > 0 && !selection.active ? (
              <Button ref={selectButton} variant="secondary" onClick={() => selection.enter()}>{selectHomesCopy.select}</Button>
            ) : null}
            {!selection.active ? <SortMenu sort={state.sort} onSort={(sort) => update({ sort })} variant="button" className="hidden lg:flex" /> : null}
          </search>
        ) : null}
      </div>

      {notice ? (
        <p role="status" className="mx-4 mt-3 rounded-control bg-brand-tint px-3 py-2 text-sm text-brand lg:mx-0 lg:mt-5">
          {notice}
        </p>
      ) : null}

      {props.missingPhotos > 0 ? (
        <div className="mx-4 mt-3 lg:mx-0 lg:mt-5">
          <ListingPhotosNotice searchId={searchId} count={props.missingPhotos} />
        </div>
      ) : null}

      {props.getStarted ? (
        <div className="mt-4 px-4 lg:mt-5 lg:px-0">
          <GetStarted searchId={searchId} steps={props.getStarted} />
        </div>
      ) : null}

      {hasHomes ? (
        <>
          <div
            ref={chipRow}
            role="group"
            aria-label={listCopy.pilesLabel}
            className="mt-2 flex gap-2 overflow-x-auto px-4 py-1 [scrollbar-width:none] lg:mt-4 lg:flex-wrap lg:overflow-visible lg:px-0 [&::-webkit-scrollbar]:hidden"
          >
            {piles.map((key: ListPile) => {
              const pressed = pile === key;
              return (
                <button
                  key={key}
                  type="button"
                  data-slot="pile-chip"
                  aria-pressed={pressed}
                  onClick={() => update({ view: pressed && key !== "all" ? "all" : key })}
                  className={cn(
                    "flex h-10 flex-none items-center gap-[7px] rounded-full border px-3.5 text-sm whitespace-nowrap transition-colors duration-150 lg:px-4",
                    pressed
                      ? "border-ink bg-ink font-semibold text-white"
                      : "border-line-strong bg-surface font-[550] text-ink hover:bg-ground",
                  )}
                >
                  {listCopy.piles[key]}
                  <span className="tabular-nums opacity-70">{counts[key]}</span>
                </button>
              );
            })}
          </div>
          <div className="flex items-center justify-between px-4 py-1.5 text-[13px] text-muted lg:block lg:p-0">
            <p role="status" className="lg:sr-only">
              {listCopy.results(shown.length)}
            </p>
            {!selection.active ? <SortMenu sort={state.sort} onSort={(sort) => update({ sort })} variant="text" className="lg:hidden" /> : null}
          </div>
        </>
      ) : null}

      <div className={cn("lg:grid lg:grid-cols-[minmax(0,1fr)_300px] lg:items-start lg:gap-7", hasHomes ? "lg:mt-4" : "mt-4 lg:mt-5")}>
        <div data-slot="home-list-column" className="min-w-0 px-4 pb-6 lg:px-0 lg:pb-0">
          {results}
          {selection.active ? <HomeSelectionBar searchId={searchId} shown={shown} selection={selection} /> : null}
        </div>
        <HouseholdRail
          className="hidden lg:flex"
          searchId={searchId}
          viewerRole={viewer.role}
          briefChips={props.briefChips}
          briefSaved={props.briefSaved}
          buyerName={props.buyerName}
          members={props.members}
          toVote={toVoteCounts(homes, props.members.map((member) => member.userId))}
          homeCount={homes.length}
        />
      </div>
    </div>
  );
}
