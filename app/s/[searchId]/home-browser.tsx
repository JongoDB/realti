"use client";

import { useState, type CSSProperties } from "react";
import { HoldMenu } from "@/app/hold-menu";
import { formatPostalAddress } from "@/lib/address";
import { formatAcres } from "@/lib/brief/format";
import { pileName } from "@/lib/brief/score";
import { emptyHomesList, formatVoteLine, noHomesMatch, removeHomeLabel, waitingOnRealtorLabel, yourVoteLine } from "@/lib/copy";
import { propertyPhrase, statusPhrase } from "@/lib/criteria/format";
import {
  filtersAreActive,
  liveDollarsToCents,
  matchesHomeFilters,
  type FilterView,
  type HomeNarrowing,
} from "@/lib/homes/filter-list";
import { addedLine, groupHomes } from "@/lib/homes/group-list";
import type { HomeListItem, HomeSaver } from "@/lib/homes/commands";
import { formatMoney } from "@/lib/money";
import type { Source } from "@/lib/listings/parse-url";
import { HomeFolds } from "./home-folds";
import { deleteHomeAction } from "./homes/actions";

const propertyTypeOptions = ["single_family", "condo", "townhouse", "multi_family", "manufactured", "land", "other"];

function portalName(source: Source, fallback: string) {
  if (source === "zillow") return "Zillow";
  if (source === "redfin") return "Redfin";
  if (source === "realtor") return "Realtor.com";
  return fallback;
}

function matchPhrase(overall: HomeListItem["matchOverall"]) {
  if (overall === "pass") return "Pass";
  if (overall === "fail") return "Fail";
  if (overall === "unknown") return "Unknown";
  return "Not scored";
}

function entered(label: string, value: string | number | null) {
  return value != null && value !== "" ? `${label} ${value}` : `${label} not entered`;
}

function fitRatio(label: string): number | null {
  const match = /^(\d+) of (\d+)$/.exec(label);
  if (!match) return null;
  const total = Number(match[2]);
  if (total <= 0) return null;
  return Math.min(1, Number(match[1]) / total);
}

function numberOrUndefined(raw: string): number | undefined {
  const text = raw.trim().replace(/\.+$/, "");
  if (!text || !/^\d+(\.\d+)?$/.test(text)) return undefined;
  const value = Number(text);
  return Number.isFinite(value) ? value : undefined;
}

function dateOrUndefined(raw: string): string | undefined {
  return /^\d{4}-\d{2}-\d{2}$/.test(raw) ? raw : undefined;
}

function narrowingFrom(state: FilterView): HomeNarrowing {
  return {
    q: state.q.trim() || undefined,
    match: state.match,
    myVote: state.myVote,
    status: state.status,
    addedBy: state.addedBy,
    propertyType: state.propertyType,
    site: state.site,
    minBeds: numberOrUndefined(state.minBeds),
    minBaths: numberOrUndefined(state.minBaths),
    maxPriceCents: liveDollarsToCents(state.maxPrice) ?? undefined,
    addedFrom: dateOrUndefined(state.addedFrom),
    addedThrough: dateOrUndefined(state.addedThrough),
  };
}

function writeUrl(searchId: string, state: FilterView) {
  if (typeof window === "undefined") return;
  const params = new URLSearchParams();
  const q = state.q.trim();
  if (q) params.set("q", q);
  if (state.group && state.group !== "pile") params.set("group", state.group);
  if (state.addedBy !== "any") params.set("addedBy", state.addedBy);
  if (state.status !== "any") params.set("status", state.status);
  if (state.propertyType !== "any") params.set("propertyType", state.propertyType);
  if (state.site !== "any") params.set("site", state.site);
  if (state.myVote !== "any") params.set("myVote", state.myVote);
  if (state.match !== "any") params.set("match", state.match);
  if (state.minBeds.trim()) params.set("minBeds", state.minBeds.trim());
  if (state.minBaths.trim()) params.set("minBaths", state.minBaths.trim());
  if (state.maxPrice.trim()) params.set("maxPrice", state.maxPrice.trim());
  if (state.addedFrom) params.set("addedFrom", state.addedFrom);
  if (state.addedThrough) params.set("addedThrough", state.addedThrough);
  const qs = params.toString();
  window.history.replaceState(null, "", `/s/${searchId}${qs ? `?${qs}` : ""}`);
}

function HomeCard({ searchId, home, guide }: { searchId: string; home: HomeListItem; guide?: string }) {
  const pile = pileName(home.pile);
  const ratio = home.fitLabel ? fitRatio(home.fitLabel) : null;
  const homeHref = `/s/${searchId}/homes/${home.id}`;
  const site = portalName(home.source, home.displayHost);
  const postal = formatPostalAddress(home);
  const price = home.priceCents != null ? formatMoney(home.priceCents) : "Price not entered";
  const measures = [
    entered("Beds", home.beds),
    entered("Baths", home.baths),
    entered("Sqft", home.sqft),
    home.lotSqft != null ? formatAcres(home.lotSqft) : "Lot not entered",
  ];
  return (
    <HoldMenu
      as="li"
      className={home.pile === "ruled" ? "home ruled" : "home"}
      label="Home actions"
      guide={guide}
      actions={[
        { label: "Open home", href: homeHref },
        { label: `View on ${site}`, href: home.canonicalUrl, external: true },
        ...(postal ? [{ label: "Copy address", copy: postal }] : []),
        ...(home.canRemove
          ? [
              {
                label: removeHomeLabel,
                danger: true as const,
                submit: { action: deleteHomeAction, fields: { searchId, homeId: home.id } },
              },
            ]
          : []),
      ]}
    >
      <details className="home-fold">
        <summary>
          <span className="title">{postal || home.displayHost}</span>
          <span className="scan">{price}</span>
          <span className="meta">{addedLine(home.addedByName, home.formerMember, home.createdAt)}</span>
        </summary>
        <div className="home-body">
          {home.coverPhotoUrl ? (
            // Same-origin member route. next/image would leave this app.
            // eslint-disable-next-line @next/next/no-img-element
            <img className="cover" alt="" src={home.coverPhotoUrl} />
          ) : null}
          {home.priceCents != null ? (
            <p className="ask">
              <span className="kicker sr-only">Price </span>
              <span className="price">{price}</span>
            </p>
          ) : (
            <p>Price not entered</p>
          )}
          <p>{`Status ${home.status ? statusPhrase(home.status) : "not entered"}`}</p>
          <p>{`Type ${home.propertyType ? propertyPhrase(home.propertyType) : "not entered"}`}</p>
          <p>{`Site ${site}`}</p>
          <p>{entered("City", home.city)}</p>
          <p>{entered("State", home.state)}</p>
          <p>{entered("ZIP", home.zip)}</p>
          <p className="facts">
            {measures.map((part) => (
              <span key={part}>{part}</span>
            ))}
          </p>
          <p dangerouslySetInnerHTML={{ __html: yourVoteLine(home.myVote) }} />
          <p className="tally">{formatVoteLine(home.tally)}</p>
          <p>{`Match ${matchPhrase(home.matchOverall)}`}</p>
          {pile ? <p className="pile">{pile}</p> : null}
          {home.fitLabel ? (
            <p className="meta fit">
              <span className="fit-count">{home.fitLabel}</span>
              {ratio != null ? (
                <span className="meter" style={{ "--fit": String(ratio) } as CSSProperties} aria-hidden="true">
                  <span />
                </span>
              ) : null}
            </p>
          ) : null}
          {home.bonusLabel ? <p className="meta">{home.bonusLabel}</p> : null}
          {home.briefFailLabels.length > 0 ? (
            <div className="rules">
              {home.briefFailLabels.map((label) => (
                <p className="miss" key={label}>
                  {label}
                </p>
              ))}
            </div>
          ) : null}
          {home.waitingOnRealtor ? <p>{waitingOnRealtorLabel}</p> : null}
          <a className="open-home" href={homeHref}>
            Open home
          </a>
          <a className="listing" href={home.canonicalUrl} target="_blank" rel="noopener noreferrer">
            {`View on ${site}`}
          </a>
        </div>
      </details>
    </HoldMenu>
  );
}

function HomeSections({ searchId, homes, group }: { searchId: string; homes: HomeListItem[]; group: string }) {
  const piled = homes.some((home) => home.pile === "worth" || home.pile === "check" || home.pile === "ruled");
  const worth = homes.filter((home) => home.pile === "worth");
  const check = homes.filter((home) => home.pile === "check");
  const ruled = homes.filter((home) => home.pile === "ruled");
  const firstId = (group === "pile" && piled ? (worth[0] ?? check[0] ?? ruled[0]) : homes[0])?.id;
  const card = (home: HomeListItem) => (
    <HomeCard key={home.id} searchId={searchId} home={home} guide={home.id === firstId ? "home" : undefined} />
  );
  if (group !== "pile") {
    return (
      <>
        {groupHomes(homes, group).map((section) => (
          <section key={`${section.key}:${section.title}`}>
            <h2>{section.title}</h2>
            <ul>{section.homes.map(card)}</ul>
          </section>
        ))}
      </>
    );
  }
  if (!piled) return <ul>{homes.map(card)}</ul>;
  return (
    <>
      {worth.length > 0 ? (
        <section>
          <h2>Worth a look</h2>
          <ul>{worth.map(card)}</ul>
        </section>
      ) : null}
      {check.length > 0 ? (
        <section>
          <h2>Check these</h2>
          <ul>{check.map(card)}</ul>
        </section>
      ) : null}
      {ruled.length > 0 ? (
        <section>
          <h2>Ruled out</h2>
          <ul>{ruled.map(card)}</ul>
        </section>
      ) : null}
    </>
  );
}

export function HomeBrowser({
  searchId,
  homes,
  savers,
  initial,
  invalidStart,
}: {
  searchId: string;
  homes: HomeListItem[];
  savers: HomeSaver[];
  initial: FilterView;
  invalidStart: boolean;
}) {
  const [state, setState] = useState(initial);
  const [invalid, setInvalid] = useState(invalidStart);
  const narrowing = narrowingFrom(state);
  const active = !invalid && filtersAreActive(narrowing);
  const shown = invalid ? [] : homes.filter((home) => matchesHomeFilters(home, narrowing));
  const group = state.group || "pile";

  function patch(next: Partial<FilterView>) {
    setInvalid(false);
    setState((current) => {
      const updated = { ...current, ...next };
      writeUrl(searchId, updated);
      return updated;
    });
  }

  const chips: { key: keyof FilterView; label: string; clear: Partial<FilterView> }[] = [];
  if (state.group !== "pile") {
    const names: Record<string, string> = {
      added: "Added by",
      city: "City",
      status: "Status",
      type: "Type",
      site: "Site",
    };
    chips.push({ key: "group", label: `Group ${names[state.group] ?? state.group}`, clear: { group: "pile" } });
  }
  if (state.addedBy !== "any") {
    const saver = savers.find((item) => item.userId === state.addedBy);
    chips.push({
      key: "addedBy",
      label: saver ? `Added by ${saver.name}` : "Added by",
      clear: { addedBy: "any" },
    });
  }
  if (state.status !== "any") {
    chips.push({
      key: "status",
      label: state.status === "not_entered" ? "Status not entered" : `Status ${statusPhrase(state.status)}`,
      clear: { status: "any" },
    });
  }
  if (state.propertyType !== "any") {
    chips.push({
      key: "propertyType",
      label: state.propertyType === "not_entered" ? "Type not entered" : `Type ${propertyPhrase(state.propertyType)}`,
      clear: { propertyType: "any" },
    });
  }
  if (state.site !== "any") {
    const siteLabel = state.site === "realtor" ? "Realtor.com" : state.site === "other" ? "Other" : state.site[0]?.toUpperCase() + state.site.slice(1);
    chips.push({ key: "site", label: `Site ${siteLabel}`, clear: { site: "any" } });
  }
  if (state.myVote !== "any") {
    const votes: Record<string, string> = { yes: "Yes", maybe: "Maybe", no: "No", unvoted: "Not voted" };
    chips.push({ key: "myVote", label: `Vote ${votes[state.myVote] ?? state.myVote}`, clear: { myVote: "any" } });
  }
  if (state.match !== "any") {
    const matches: Record<string, string> = { pass: "Pass", fail: "Fail", unknown: "Unknown", unevaluated: "Not scored" };
    chips.push({ key: "match", label: `Match ${matches[state.match] ?? state.match}`, clear: { match: "any" } });
  }
  if (state.minBeds.trim()) chips.push({ key: "minBeds", label: `Beds at least ${state.minBeds.trim()}`, clear: { minBeds: "" } });
  if (state.minBaths.trim()) chips.push({ key: "minBaths", label: `Baths at least ${state.minBaths.trim()}`, clear: { minBaths: "" } });
  if (state.maxPrice.trim()) chips.push({ key: "maxPrice", label: `Price at most ${state.maxPrice.trim()}`, clear: { maxPrice: "" } });
  if (state.addedFrom) chips.push({ key: "addedFrom", label: `Added from ${state.addedFrom}`, clear: { addedFrom: "" } });
  if (state.addedThrough) chips.push({ key: "addedThrough", label: `Added through ${state.addedThrough}`, clear: { addedThrough: "" } });

  return (
    <>
      <search className="home-search">
        <label htmlFor="find-q">Search homes</label>
        <input
          id="find-q"
          type="search"
          value={state.q}
          autoComplete="off"
          placeholder="Address, city, status, type, or site"
          onChange={(event) => patch({ q: event.target.value })}
        />
      </search>
      {chips.length > 0 ? (
        <div className="filter-chips">
          {chips.map((chip) => (
            <button key={chip.key} type="button" className="chip" aria-label={`Clear ${chip.label}`} onClick={() => patch(chip.clear)}>
              {chip.label}
            </button>
          ))}
        </div>
      ) : null}
      <details className="filter-menu">
        <summary>Filters</summary>
        <div className="filter-boxes">
          <div className="field">
            <label htmlFor="find-group">Group</label>
            <select id="find-group" value={state.group} onChange={(event) => patch({ group: event.target.value })}>
              <option value="pile">Brief</option>
              <option value="added">Added by</option>
              <option value="city">City</option>
              <option value="status">Status</option>
              <option value="type">Type</option>
              <option value="site">Site</option>
            </select>
          </div>
          <div className="field">
            <label htmlFor="find-added-by">Added by</label>
            <select id="find-added-by" value={state.addedBy} onChange={(event) => patch({ addedBy: event.target.value })}>
              <option value="any">Anyone</option>
              {savers.map((saver) => (
                <option key={saver.userId} value={saver.userId}>
                  {saver.formerMember ? `${saver.name}, former member` : saver.name}
                </option>
              ))}
            </select>
          </div>
          <div className="field">
            <label htmlFor="find-status">Status</label>
            <select id="find-status" value={state.status} onChange={(event) => patch({ status: event.target.value })}>
              <option value="any">Any</option>
              <option value="active">{statusPhrase("active")}</option>
              <option value="pending">{statusPhrase("pending")}</option>
              <option value="contingent">{statusPhrase("contingent")}</option>
              <option value="sold">{statusPhrase("sold")}</option>
              <option value="off_market">{statusPhrase("off_market")}</option>
              <option value="unsure">{statusPhrase("unsure")}</option>
              <option value="not_entered">Not entered</option>
            </select>
          </div>
          <div className="field">
            <label htmlFor="find-type">Type</label>
            <select id="find-type" value={state.propertyType} onChange={(event) => patch({ propertyType: event.target.value })}>
              <option value="any">Any</option>
              {propertyTypeOptions.map((type) => (
                <option key={type} value={type}>
                  {propertyPhrase(type)}
                </option>
              ))}
              <option value="not_entered">Not entered</option>
            </select>
          </div>
          <div className="field">
            <label htmlFor="find-site">Site</label>
            <select id="find-site" value={state.site} onChange={(event) => patch({ site: event.target.value })}>
              <option value="any">Any</option>
              <option value="zillow">Zillow</option>
              <option value="redfin">Redfin</option>
              <option value="realtor">Realtor.com</option>
              <option value="other">Other</option>
            </select>
          </div>
          <div className="field">
            <label htmlFor="find-vote">Vote</label>
            <select id="find-vote" value={state.myVote} onChange={(event) => patch({ myVote: event.target.value })}>
              <option value="any">Any</option>
              <option value="yes">Yes</option>
              <option value="maybe">Maybe</option>
              <option value="no">No</option>
              <option value="unvoted">Not voted</option>
            </select>
          </div>
          <div className="field">
            <label htmlFor="find-match">Match</label>
            <select id="find-match" value={state.match} onChange={(event) => patch({ match: event.target.value })}>
              <option value="any">Any</option>
              <option value="pass">Pass</option>
              <option value="fail">Fail</option>
              <option value="unknown">Unknown</option>
              <option value="unevaluated">Not scored</option>
            </select>
          </div>
          <div className="field">
            <label htmlFor="find-beds">Beds at least</label>
            <input id="find-beds" inputMode="numeric" value={state.minBeds} onChange={(event) => patch({ minBeds: event.target.value })} />
          </div>
          <div className="field">
            <label htmlFor="find-baths">Baths at least</label>
            <input id="find-baths" inputMode="decimal" value={state.minBaths} onChange={(event) => patch({ minBaths: event.target.value })} />
          </div>
          <div className="field">
            <label htmlFor="find-price">Price at most</label>
            <input id="find-price" inputMode="decimal" value={state.maxPrice} onChange={(event) => patch({ maxPrice: event.target.value })} />
          </div>
          <div className="field">
            <label htmlFor="find-from">Added from</label>
            <input id="find-from" type="date" value={state.addedFrom} onChange={(event) => patch({ addedFrom: event.target.value })} />
          </div>
          <div className="field">
            <label htmlFor="find-through">Added through</label>
            <input id="find-through" type="date" value={state.addedThrough} onChange={(event) => patch({ addedThrough: event.target.value })} />
          </div>
        </div>
      </details>
      {!invalid && shown.length > 0 ? <HomeFolds /> : null}
      {invalid ? null : homes.length === 0 && !active ? (
        <p>{emptyHomesList}</p>
      ) : shown.length === 0 ? (
        <p>{noHomesMatch}</p>
      ) : (
        <HomeSections searchId={searchId} homes={shown} group={group} />
      )}
    </>
  );
}
